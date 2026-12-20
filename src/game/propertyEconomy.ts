import {
  ASSET_SECTOR_LIST,
  DEEP_EXTRACTOR_YIELD,
  DEFAULT_PRIVATE_WAGE_CENTS_PER_1K_WORKERS,
  DEFAULT_TAX_RATE_PCT,
  DEFAULT_WAGE_CENTS_PER_1K_WORKERS,
  DIFFICULTY_MULT,
  INVEST_MAX_STEP_UNITS,
  LOSS_DOWNSIZE_STEP,
  MAX_ASSET_UNITS,
  PAYBACK_MAX_TURNS,
  PHYSICAL_RESOURCE_KEYS,
  PRICE_HISTORY_LIMIT,
  RICHNESS_MULT,
  SECTOR_DEFS,
  TARGET_WORKING_BUFFER_TURNS,
  TERRAIN_FERTILITY,
  TERRAIN_MOVE_COST,
  WORKFORCE_PARTICIPATION,
  addStockpilePhysicalValue,
  assetEnergyNeedPerUnit,
  compareExpandVsOpen,
  computeAssetMaterialCost,
  computeAssetPaybackTurns,
  computeHexHardCap,
  computeNextCityResourcePriceCents,
  expansionRangeCostCents,
  getBaseMarketPriceCents,
  getCityMarketPriceCents,
  getPhysicalResourceCategory,
  getPhysicalResourceShort,
  getStockpilePhysicalValue,
  hexOpenTotalCostCents,
  unitCostCents,
  type AssetMaterialCost,
} from './constants';
import { findAutoRoadPlan, type AutoRoadPlan } from './logistics';
import {
  getNeighbors,
  hexDistance,
  hexKey,
  tileHasRiver,
  tileHasSeaNeighbor,
} from './hexMath';
import {
  creditFromRuinsCents,
  ensureStateMoneyCents,
  fromCents,
  getOwnerWallet,
  getOwnershipShares,
  getWalletBalanceCents,
  makeEmptyEquity,
  scaleEquityProportionally,
  splitProportionalCents,
  sumAllMoneyCents,
  sumCityMoneyCents,
  syncDisplayCreditsFromCents,
  totalEquityCents,
  transfer,
} from './money';
import type {
  AssetPriority,
  AssetSector,
  City,
  EquityMap,
  FactionStockpile,
  GameState,
  HexTile,
  LogisticsSnapshot,
  MoneyTransferRecord,
  OwnerKey,
  PhysicalResourceKey,
  PropertyAsset,
  RawResourceType,
  ResourceFlowDetail,
} from './types';


export interface TreasuryPropertyFlowForecast {
  produced: number;
  consumed: number;
  net: number;
  sources: ResourceFlowDetail[];
  sinks: ResourceFlowDetail[];
}

/** Read-only treasury flow forecast from the exact property-economy ledger of the latest completed turn. */
export function getTreasuryPropertyFlowForecast(state: GameState, faction: number): TreasuryPropertyFlowForecast {
  const stateKey = `state:${faction}`;
  const inflows = new Map<string, number>();
  const outflows = new Map<string, number>();
  for (const transfer of state.lastTransferLedger ?? []) {
    const reason = transfer.reason;
    const incoming = transfer.to === stateKey &&
      (/^tax:/.test(reason) || /^dividend:[^:]+:state$/.test(reason) || /^ruins_credits:[^:]+:state$/.test(reason));
    const outgoing = transfer.from === stateKey &&
      (/^rev:[^:]+:state$/.test(reason) || /^loss_call:[^:]+:state$/.test(reason) || /^state_invest:[^:]+$/.test(reason));
    if (incoming) inflows.set(reason, (inflows.get(reason) ?? 0) + transfer.amountCents);
    if (outgoing) outflows.set(reason, (outflows.get(reason) ?? 0) + transfer.amountCents);
  }
  const toDetails = (entries: Map<string, number>): ResourceFlowDetail[] =>
    [...entries].map(([reason, cents]) => ({
      label: reason.startsWith('tax:') ? 'Налог с активов'
        : reason.startsWith('dividend:') ? 'Дивиденды государства'
          : reason.startsWith('ruins_credits:') ? 'Добыча руин'
            : reason.startsWith('rev:') ? 'Финансирование спроса активов'
              : reason.startsWith('loss_call:') ? 'Покрытие убытков активов'
                : 'Госинвестиции в активы',
      amount: cents / 100,
      note: reason,
    })).filter((row) => row.amount > 0);
  const producedCents = [...inflows.values()].reduce((sum, cents) => sum + cents, 0);
  const consumedCents = [...outflows.values()].reduce((sum, cents) => sum + cents, 0);
  const produced = producedCents / 100;
  const consumed = consumedCents / 100;
  return {
    produced,
    consumed,
    net: (producedCents - consumedCents) / 100,
    sources: toDetails(inflows),
    sinks: toDetails(outflows),
  };
}

export function computeProtectedReserve(available: number, protectedNeed: number, share = 0.25): number {
  return Math.min(
    Math.max(0, available),
    Math.max(0, protectedNeed),
    Math.ceil(Math.max(0, available) * Math.max(0, Math.min(1, share)))
  );
}

export function getOwnerMaterialStock(city: City, owner: OwnerKey): FactionStockpile {
  // Citizens share city.privateStock because City only maintains publicStock and privateStock warehouses.
  return owner === 'state' ? city.publicStock : city.privateStock;
}

export function checkAssetMaterialCost(
  city: City,
  owner: OwnerKey,
  sector: AssetSector,
  units: number,
  isOpening = false
): { ok: boolean; cost: AssetMaterialCost; avail: AssetMaterialCost; reason?: string } {
  const cost = computeAssetMaterialCost(sector, units, isOpening);
  const stock = getOwnerMaterialStock(city, owner);
  const availSteel = Math.max(0, getStockpilePhysicalValue(stock, 'steel'));
  const availTimber = Math.max(0, getStockpilePhysicalValue(stock, 'timber'));
  const missing: string[] = [];
  if (availSteel < cost.steel) {
    missing.push(`сталь ${Math.floor(availSteel)}/${cost.steel}`);
  }
  if (availTimber < cost.timber) {
    missing.push(`дерево ${Math.floor(availTimber)}/${cost.timber}`);
  }
  if (missing.length > 0) {
    return {
      ok: false,
      cost,
      avail: { steel: availSteel, timber: availTimber },
      reason: `Недостаточно материалов: ${missing.join(', ')}`,
    };
  }
  return {
    ok: true,
    cost,
    avail: { steel: availSteel, timber: availTimber },
  };
}

export function consumeAssetMaterialCost(
  city: City,
  owner: OwnerKey,
  sector: AssetSector,
  units: number,
  isOpening = false
): { ok: boolean; cost: AssetMaterialCost; reason?: string } {
  const check = checkAssetMaterialCost(city, owner, sector, units, isOpening);
  if (!check.ok) return { ok: false, cost: check.cost, reason: check.reason };
  const stock = getOwnerMaterialStock(city, owner);
  if (check.cost.steel > 0) addStockpilePhysicalValue(stock, 'steel', -check.cost.steel);
  if (check.cost.timber > 0) addStockpilePhysicalValue(stock, 'timber', -check.cost.timber);
  return { ok: true, cost: check.cost };
}

function distributeResourceToCityStocks(
  city: City,
  equityCents: EquityMap,
  resource: PhysicalResourceKey,
  amount: number,
  isNeutral: boolean
): { publicAmount: number; privateAmount: number } {
  if (amount <= 0) return { publicAmount: 0, privateAmount: 0 };
  const publicBefore = getStockpilePhysicalValue(city.publicStock, resource);
  const privateBefore = getStockpilePhysicalValue(city.privateStock, resource);
  const shares = getOwnershipShares(equityCents);
  const stateAmt = isNeutral ? 0 : amount * shares.state;
  // City has no separate citizen warehouse: privatePool and citizens physical shares go into privateStock.
  // (Monetary flows — dividends and salvaged ruins credits — split strictly 3 ways: state / privatePool / citizens.)
  const privAmt = Math.max(0, amount - stateAmt);
  if (stateAmt > 0) addStockpilePhysicalValue(city.publicStock, resource, stateAmt);
  if (privAmt > 0) addStockpilePhysicalValue(city.privateStock, resource, privAmt);
  return {
    publicAmount: Number((getStockpilePhysicalValue(city.publicStock, resource) - publicBefore).toFixed(2)),
    privateAmount: Number((getStockpilePhysicalValue(city.privateStock, resource) - privateBefore).toFixed(2)),
  };
}

export interface SiteEvaluation {
  valid: boolean;
  reason?: string;
  siteMult: number;
  hardCap: number | null;
  reserveRatio: number;
  outputPerUnit: number;
  energyNeedPerUnit: number;
  distFromCity: number;
}

export function getTileByHexId(state: GameState, hexId: string | null): HexTile | undefined {
  if (!hexId) return undefined;
  const [xs, ys] = hexId.split(',');
  const x = Number(xs);
  const y = Number(ys);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return undefined;
  if (x < 0 || y < 0 || x >= state.width || y >= state.height) return undefined;
  return state.tiles[y * state.width + x];
}

export function formatAssetSectorFlow(sector: AssetSector): string {
  const def = SECTOR_DEFS[sector];
  const income: string[] = [];
  const expenses: string[] = [];
  const amount = (value: number) => value.toFixed(2).replace(/\.?0+$/, '');
  if (def.outputResource && def.outputPerUnit > 0) income.push(`${getPhysicalResourceShort(def.outputResource)} +${amount(def.outputPerUnit)}/ход`);
  else if (def.outputPerUnit > 0) income.push(`Из руин +${amount(def.outputPerUnit)}/ход`);
  for (const [resource, value] of Object.entries(def.inputsPerUnit)) {
    if (value && value > 0) expenses.push(`${getPhysicalResourceShort(resource as PhysicalResourceKey)} −${amount(value)}/ход`);
  }
  if (def.energyProdPerUnit > 0) income.push(`Энергия +${amount(def.energyProdPerUnit)}/ход`);
  if (def.energyNeedPerUnit > 0) expenses.push(`Энергия −${amount(def.energyNeedPerUnit)}/ход`);
  return [...income, ...expenses].join('   ') || 'Без материального выпуска';
}

export function getCityAssets(state: GameState, cityId: string): PropertyAsset[] {
  return (state.assets ?? []).filter((a) => a.cityId === cityId && a.units > 0);
}

export function getHexAssets(state: GameState, x: number, y: number): PropertyAsset[] {
  const key = hexKey(x, y);
  return (state.assets ?? []).filter((a) => a.hexId === key && a.units > 0);
}

export function getCitySectorUnits(state: GameState, cityId: string, sector: AssetSector): number {
  let sum = 0;
  for (const a of state.assets ?? []) {
    if (a.cityId === cityId && a.sector === sector && a.units > 0) {
      sum += a.units;
    }
  }
  return sum;
}

export function getCityHousingPopCap(state: GameState, cityId: string): number {
  // 10 units ≈ 1 legacy housing complex (+50,000 cap); base city capacity is 50,000.
  const housingUnits = getCitySectorUnits(state, cityId, 'housing');
  return Math.round(50000 + housingUnits * 5000);
}

export function getCityStorageCapBonus(state: GameState, cityId: string): number {
  const wh = getCitySectorUnits(state, cityId, 'warehouse');
  const term = getCitySectorUnits(state, cityId, 'city_logistics');
  const depot = getCitySectorUnits(state, cityId, 'depot');
  // 10 units ≈ legacy 1 building: warehouse +5000, city_logistics +2000, depot +3000
  return Math.round(wh * 500 + term * 200 + depot * 300);
}

export function getRuinsRemaining(tile: HexTile | undefined): number {
  if (!tile?.ruins) return 0;
  const r = tile.ruins;
  return Math.max(
    0,
    (r.credits ?? 0) +
      (r.steel ?? 0) +
      (r.fuel ?? 0) +
      (r.rare ?? 0) +
      (r.water ?? 0) +
      (r.food ?? 0) +
      (r.hitech ?? 0)
  );
}

/**
 * Single source of truth site evaluation used by simulation, UI preview, and AI.
 */
export function evaluateAssetSite(
  state: GameState,
  city: City,
  sector: AssetSector,
  tile: HexTile | null,
  riverSet?: Set<string>,
  resource?: RawResourceType
): SiteEvaluation {
  const def = SECTOR_DEFS[sector];
  if (def.isUrban) {
    return {
      valid: true,
      siteMult: 1,
      hardCap: null,
      reserveRatio: 1,
      outputPerUnit: def.outputPerUnit,
      energyNeedPerUnit: def.energyNeedPerUnit,
      distFromCity: 0,
    };
  }
  if (!tile) {
    return {
      valid: false,
      reason: 'Не выбран гекс',
      siteMult: 0,
      hardCap: null,
      reserveRatio: 0,
      outputPerUnit: 0,
      energyNeedPerUnit: def.energyNeedPerUnit,
      distFromCity: 0,
    };
  }
  if (TERRAIN_MOVE_COST[tile.terrain] > 9) {
    return {
      valid: false,
      reason: 'Непроходимый ландшафт',
      siteMult: 0,
      hardCap: null,
      reserveRatio: 0,
      outputPerUnit: 0,
      energyNeedPerUnit: def.energyNeedPerUnit,
      distFromCity: hexDistance(city.x, city.y, tile.x, tile.y, state.width),
    };
  }

  const rSet = riverSet ?? new Set(state.riverEdges);
  const onRiver = tileHasRiver(rSet, tile.x, tile.y, state.width, state.height);
  const onSea = tileHasSeaNeighbor(state.tiles, tile.x, tile.y, state.width, state.height);
  const distFromCity = hexDistance(city.x, city.y, tile.x, tile.y, state.width);

  let siteMult = 1;
  let reserveRatio = 1;
  let adjForests = 0;

  if (sector === 'farm') {
    const fert = TERRAIN_FERTILITY[tile.terrain];
    if (fert <= 0) {
      return {
        valid: false,
        reason: 'Неплодородная земля',
        siteMult: 0,
        hardCap: null,
        reserveRatio: 0,
        outputPerUnit: 0,
        energyNeedPerUnit: def.energyNeedPerUnit,
        distFromCity,
      };
    }
    siteMult = fert * (onRiver ? 1.25 : onSea ? 1.1 : 1.0);
  } else if (sector === 'timber') {
    if (tile.terrain !== 2) {
      return {
        valid: false,
        reason: 'Требуется лес',
        siteMult: 0,
        hardCap: null,
        reserveRatio: 0,
        outputPerUnit: 0,
        energyNeedPerUnit: def.energyNeedPerUnit,
        distFromCity,
      };
    }
    adjForests = getNeighbors(tile.x, tile.y, state.width, state.height).filter(
      ([nx, ny]) => state.tiles[ny * state.width + nx]?.terrain === 2
    ).length;
    siteMult = 1 + adjForests * 0.12;
  } else if (sector === 'water') {
    const hasAquifer = tile.deposit?.type === 'water' && tile.deposit.reserves > 0;
    if (!onRiver && !onSea && !hasAquifer) {
      return {
        valid: false,
        reason: 'Нужна река, море или водоносный слой',
        siteMult: 0,
        hardCap: null,
        reserveRatio: 0,
        outputPerUnit: 0,
        energyNeedPerUnit: def.energyNeedPerUnit,
        distFromCity,
      };
    }
    if (!onRiver && !onSea && tile.deposit) {
      siteMult = RICHNESS_MULT[tile.deposit.richness] * DIFFICULTY_MULT[tile.deposit.difficulty];
      reserveRatio = tile.deposit.maxReserves > 0 ? tile.deposit.reserves / tile.deposit.maxReserves : 0;
    }
  } else if (sector === 'glacier_water') {
    if (tile.terrain !== 7) {
      return {
        valid: false,
        reason: 'Требуется ледник',
        siteMult: 0,
        hardCap: null,
        reserveRatio: 0,
        outputPerUnit: 0,
        energyNeedPerUnit: def.energyNeedPerUnit,
        distFromCity,
      };
    }
  } else if (sector === 'recycler') {
    const rem = getRuinsRemaining(tile);
    if (!tile.ruins || rem <= 0) {
      return {
        valid: false,
        reason: 'Нет неразобранных руин',
        siteMult: 0,
        hardCap: null,
        reserveRatio: 0,
        outputPerUnit: 0,
        energyNeedPerUnit: def.energyNeedPerUnit,
        distFromCity,
      };
    }
    reserveRatio = tile.ruins.maxTotal > 0 ? Math.min(1, rem / tile.ruins.maxTotal) : 1;
  } else if (def.depositRequired) {
    if (!tile.deposit || tile.deposit.type !== def.depositRequired) {
      return {
        valid: false,
        reason: `Требуется жила: ${def.depositRequired}`,
        siteMult: 0,
        hardCap: null,
        reserveRatio: 0,
        outputPerUnit: 0,
        energyNeedPerUnit: def.energyNeedPerUnit,
        distFromCity,
      };
    }
    if (tile.deposit.reserves <= 0) {
      return {
        valid: false,
        reason: 'Месторождение истощено',
        siteMult: 0,
        hardCap: null,
        reserveRatio: 0,
        outputPerUnit: 0,
        energyNeedPerUnit: assetEnergyNeedPerUnit(sector, 0),
        distFromCity,
      };
    }
    siteMult = RICHNESS_MULT[tile.deposit.richness] * DIFFICULTY_MULT[tile.deposit.difficulty];
    reserveRatio = tile.deposit.maxReserves > 0 ? tile.deposit.reserves / tile.deposit.maxReserves : 0;
  } else if (sector === 'deep_extractor') {
    const r = resource && resource !== 'timber' ? resource : 'iron';
    siteMult = DEEP_EXTRACTOR_YIELD[r] ?? 0.5;
  }

  const hardCap = computeHexHardCap({
    sector,
    terrain: tile.terrain,
    fertility: TERRAIN_FERTILITY[tile.terrain],
    onRiver,
    onSea,
    adjForests,
    depositRichness: tile.deposit?.richness,
    depositDifficulty: tile.deposit?.difficulty,
    ruinsMaxTotal: tile.ruins?.maxTotal,
  });

  return {
    valid: true,
    siteMult,
    hardCap,
    reserveRatio,
    outputPerUnit: def.outputPerUnit * siteMult,
    energyNeedPerUnit: assetEnergyNeedPerUnit(sector, reserveRatio),
    distFromCity,
  };
}

/**
 * Create a new PropertyAsset with exact initial equity contribution.
 * Does NOT move money — caller MUST transfer funds or assign starter equity cleanly.
 */
export function createPropertyAsset(
  state: GameState,
  params: {
    cityId: string;
    hexId: string | null;
    sector: AssetSector;
    units: number;
    hardCap: number | null;
    equityCents: EquityMap;
    cashCents?: number;
    resource?: RawResourceType;
  }
): PropertyAsset {
  if (!Array.isArray(state.assets)) state.assets = [];
  if (!Number.isInteger(state.nextAssetId)) state.nextAssetId = 1;
  const id = `asset-${state.nextAssetId++}`;
  const maxU = params.hardCap ?? MAX_ASSET_UNITS;
  const asset: PropertyAsset = {
    id,
    cityId: params.cityId,
    hexId: params.hexId,
    sector: params.sector,
    units: Math.max(1, Math.min(maxU, Math.trunc(params.units))),
    hardCap: params.hardCap,
    cashCents: Math.trunc(params.cashCents ?? 0),
    equityCents: {
      state: Math.max(0, Math.trunc(params.equityCents.state)),
      privatePool: Math.max(0, Math.trunc(params.equityCents.privatePool)),
      citizens: Math.max(0, Math.trunc(params.equityCents.citizens)),
    },
    investmentBufferCents: 0,
    resource: params.resource,
    builtTurn: state.turn ?? 1,
  };
  state.assets.push(asset);
  return asset;
}

export function ensureCityMarketPricesCents(city: City): void {
  if (!city.marketPricesCents) city.marketPricesCents = {};
  if (!city.marketPrices) city.marketPrices = {};
  if (!city.marketPriceHistory) city.marketPriceHistory = {};
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const base = getBaseMarketPriceCents(key);
    const cur = city.marketPricesCents[key];
    const valid =
      cur !== undefined && Number.isFinite(cur) && cur > 0
        ? Math.trunc(cur)
        : city.marketPrices[key] && city.marketPrices[key]! > 0
          ? Math.round(city.marketPrices[key]! * 100)
          : base;
    city.marketPricesCents[key] = valid;
    city.marketPrices[key] = fromCents(valid);
    if (!Array.isArray(city.marketPriceHistory[key]) || city.marketPriceHistory[key]!.length === 0) {
      city.marketPriceHistory[key] = [fromCents(valid)];
    }
  }
}

export function computeCityPropertyPreview(
  state: GameState,
  city: City,
  sector: AssetSector,
  tile: HexTile | null,
  existingAsset?: PropertyAsset | null
): {
  site: SiteEvaluation;
  currentUnits: number;
  expandUnitCostCents: number;
  openCost: ReturnType<typeof hexOpenTotalCostCents>;
  effectiveOpenPerUnitCents: number;
  compare: ReturnType<typeof compareExpandVsOpen> | null;
  expectedRevenuePerUnitCents: number;
  expectedWagePerUnitCents: number;
  expectedUpkeepPerUnitCents: number;
  expectedNetPerUnitCents: number;
  paybackTurns: number | null;
} {
  const def = SECTOR_DEFS[sector];
  const site = evaluateAssetSite(state, city, sector, tile);
  const currentUnits = existingAsset?.units ?? 0;
  const expandUnitCostCents = unitCostCents(sector, currentUnits, site.reserveRatio);
  const openCost = hexOpenTotalCostCents(sector, site.distFromCity);
  const effectiveOpenPerUnitCents = Math.max(
    1,
    Math.round(openCost.totalCents / Math.max(1, openCost.starterUnits))
  );
  const compare = existingAsset
    ? compareExpandVsOpen(sector, currentUnits, site.reserveRatio, Math.max(1, site.distFromCity + 1))
    : null;

  const outRes = def.outputResource;
  const outPriceCents = outRes ? getCityMarketPriceCents(city, outRes) : 0;
  const expectedRevenuePerUnitCents = outRes
    ? Math.round(site.outputPerUnit * outPriceCents)
    : def.serviceTariffCentsPerUnit ?? 0;

  let inputCostPerUnitCents = 0;
  for (const [k, amt] of Object.entries(def.inputsPerUnit)) {
    if (!amt) continue;
    inputCostPerUnitCents += amt * getCityMarketPriceCents(city, k as PhysicalResourceKey);
  }
  const wageRate =
    city.owner >= 0
      ? Math.max(DEFAULT_WAGE_CENTS_PER_1K_WORKERS, Math.round((city.policy?.publicWage ?? 10) * 100))
      : DEFAULT_PRIVATE_WAGE_CENTS_PER_1K_WORKERS;
  const expectedWagePerUnitCents = Math.round((def.workersPerUnit * wageRate) / 1000);
  const expectedUpkeepPerUnitCents = def.upkeepCentsPerUnit;
  const taxRate = city.owner >= 0 ? Math.max(0, Math.min(40, city.policy?.salesTaxRate ?? DEFAULT_TAX_RATE_PCT)) : 0;
  const estTaxPerUnit = Math.round((expectedRevenuePerUnitCents * taxRate) / 100);
  const expectedNetPerUnitCents = Math.max(
    0,
    Math.round(
      expectedRevenuePerUnitCents -
        expectedWagePerUnitCents -
        expectedUpkeepPerUnitCents -
        estTaxPerUnit -
        inputCostPerUnitCents
    )
  );
  const paybackTurns = computeAssetPaybackTurns(
    existingAsset ? expandUnitCostCents : effectiveOpenPerUnitCents,
    existingAsset?.lastDividendPerUnitCents && existingAsset.lastDividendPerUnitCents > 0
      ? existingAsset.lastDividendPerUnitCents
      : expectedNetPerUnitCents
  );

  return {
    site,
    currentUnits,
    expandUnitCostCents,
    openCost,
    effectiveOpenPerUnitCents,
    compare,
    expectedRevenuePerUnitCents,
    expectedWagePerUnitCents,
    expectedUpkeepPerUnitCents,
    expectedNetPerUnitCents,
    paybackTurns,
  };
}

export interface CityTurnSummary {
  cityId: string;
  energyProduced: number;
  energyRequired: number;
  energyRatio: number;
  workersAvailable: number;
  workersAllocated: number;
  workersNeeded: number;
  lisGenerated: number;
  lisUsed: number;
  totalRevenueCents: number;
  totalWagesCents: number;
  totalUpkeepCents: number;
  totalTaxCents: number;
  totalDividendsCents: number;
  totalLossInjectionsCents: number;
  totalInvestmentsCents: number;
  salvagedCreditsCents: number;
  assetsClosed: number;
  assetsExpanded: number;
  assetsOpened: number;
  driftCents: number;
  produced: Partial<Record<PhysicalResourceKey, number>>;
  consumed: Partial<Record<PhysicalResourceKey, number>>;
  deficits: Partial<Record<PhysicalResourceKey, number>>;
  pressures: Partial<Record<PhysicalResourceKey, 'deficit' | 'surplus' | 'balanced'>>;
  publicProduced: Partial<Record<PhysicalResourceKey, number>>;
  publicConsumed: Partial<Record<PhysicalResourceKey, number>>;
  privateProduced: Partial<Record<PhysicalResourceKey, number>>;
  privateConsumed: Partial<Record<PhysicalResourceKey, number>>;
}

export function getReserveRatioForAsset(state: GameState, asset: PropertyAsset): number {
  const def = SECTOR_DEFS[asset.sector];
  if (!def.depletable) return 1;
  const tile = getTileByHexId(state, asset.hexId);
  if (!tile) return 0;
  if (asset.sector === 'recycler') {
    const rem = getRuinsRemaining(tile);
    return tile.ruins && tile.ruins.maxTotal > 0 ? Math.min(1, rem / tile.ruins.maxTotal) : 0;
  }
  if (tile.deposit && tile.deposit.maxReserves > 0) {
    return Math.max(0, Math.min(1, tile.deposit.reserves / tile.deposit.maxReserves));
  }
  return 0;
}

/**
 * Resolve one city's deterministic PropertyAsset economy turn:
 * 1) Snapshot opening stock & energy pool (zero coal<->energy cycle).
 * 2) Priority allocator for workers, energy, and opening inputs (proportional within same priority).
 * 3) Financial settlement via integer-cent transfer().
 * 4) Dividend split with deterministic largest-owner remainder (state -> privatePool -> citizens).
 * 5) Hard loss rule: owners inject deficit; if insufficient, units step down & equity scales proportionally.
 * 6) Payback-driven investment buffer & expansion (or opening a new hex via compareExpandVsOpen).
 * 7) Soft-step dynamic price update.
 */
export function runCityPropertyTurn(
  state: GameState,
  city: City,
  options?: {
    logistics?: LogisticsSnapshot;
    ledger?: MoneyTransferRecord[];
    allowAIExpansion?: boolean;
    /** If true, state treasury also invests in profitable assets (AI faction cities). */
    allowStateInvestment?: boolean;
  }
): CityTurnSummary {
  ensureStateMoneyCents(state);
  ensureCityMarketPricesCents(city);

  const isNeutral = city.owner < 0;
  const ledger = options?.ledger;
  const riverSet = new Set(state.riverEdges);
  const moneyBefore = isNeutral ? sumCityMoneyCents(state, city.id) : sumAllMoneyCents(state);

  const summary: CityTurnSummary = {
    cityId: city.id,
    energyProduced: 0,
    energyRequired: 0,
    energyRatio: 1,
    workersAvailable: Math.round(city.pop * WORKFORCE_PARTICIPATION),
    workersAllocated: 0,
    workersNeeded: 0,
    lisGenerated: 0,
    lisUsed: 0,
    totalRevenueCents: 0,
    totalWagesCents: 0,
    totalUpkeepCents: 0,
    totalTaxCents: 0,
    totalDividendsCents: 0,
    totalLossInjectionsCents: 0,
    totalInvestmentsCents: 0,
    salvagedCreditsCents: 0,
    assetsClosed: 0,
    assetsExpanded: 0,
    assetsOpened: 0,
    driftCents: 0,
    produced: {},
    consumed: {},
    publicProduced: {},
    publicConsumed: {},
    privateProduced: {},
    privateConsumed: {},
    deficits: {},
    pressures: {},
  };

  // --- STEP 1: Snapshot Opening Stock (strictly from end of previous turn!) ---
  const openingStock: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    openingStock[key] =
      Math.max(0, getStockpilePhysicalValue(city.publicStock, key)) +
      Math.max(0, getStockpilePhysicalValue(city.privateStock, key));
  }
  const availableInputs: Partial<Record<PhysicalResourceKey, number>> = { ...openingStock };

  // Collect active assets belonging to this city
  const cityAssets = (state.assets ?? []).filter(
    (a) => a.cityId === city.id && a.units > 0 && !a.paused
  );

  // Guard: neutral cities MUST have state equity === 0
  if (isNeutral) {
    for (const a of cityAssets) {
      if (a.equityCents.state > 0) {
        a.equityCents.privatePool += a.equityCents.state;
        a.equityCents.state = 0;
      }
    }
  }

  // --- STEP 2: Explicit Priority Allocator (Workforce, Inputs, Energy) ---
  // Group assets by priority 1..5
  const byPriority: Record<AssetPriority, PropertyAsset[]> = {
    1: [],
    2: [],
    3: [],
    4: [],
    5: [],
  };
  for (const a of cityAssets) {
    byPriority[SECTOR_DEFS[a.sector].priority].push(a);
  }

  let workersLeft = summary.workersAvailable;
  const allocatedWorkers = new Map<string, number>();
  const neededWorkers = new Map<string, number>();
  const allocatedInputRatio = new Map<string, number>();
  const allocatedEnergy = new Map<string, number>();
  const neededEnergy = new Map<string, number>();
  const assetSiteMult = new Map<string, number>();
  const assetLisEff = new Map<string, number>();
  const assetReserveRatio = new Map<string, number>();

  // 2a. Keep a workforce reserve for core extraction, processing and power generation.
  // Priority 1-2 assets may use at most 75% while protected assets exist;
  // protected assets share the remaining workforce proportionally.
  const protectedAssets = cityAssets.filter((a) =>
    [3, 4].includes(SECTOR_DEFS[a.sector].priority) || SECTOR_DEFS[a.sector].energyProdPerUnit > 0
  );
  const protectedAssetIds = new Set(protectedAssets.map((a) => a.id));
  const protectedWorkerNeed = protectedAssets.reduce(
    (sum, a) => sum + a.units * SECTOR_DEFS[a.sector].workersPerUnit,
    0
  );
  const coreWorkerReserve = computeProtectedReserve(workersLeft, protectedWorkerNeed);
  const allocateWorkerGroup = (group: PropertyAsset[], budget: number) => {
    let groupNeed = 0;
    for (const a of group) {
      const need = a.units * SECTOR_DEFS[a.sector].workersPerUnit;
      neededWorkers.set(a.id, need);
      summary.workersNeeded += need;
      groupNeed += need;
    }
    if (groupNeed <= 0) return 0;
    const available = Math.max(0, Math.floor(budget));
    const ratio = groupNeed > 0 ? Math.min(1, available / groupNeed) : 0;
    let used = 0;
    const fractions: Array<{ asset: PropertyAsset; fraction: number; need: number }> = [];
    for (const a of group) {
      const need = neededWorkers.get(a.id) ?? 0;
      const exact = need * ratio;
      const alloc = Math.min(need, Math.floor(exact));
      allocatedWorkers.set(a.id, alloc);
      used += alloc;
      fractions.push({ asset: a, fraction: exact - Math.floor(exact), need });
    }
    // Distribute integer leftovers by largest fractional remainder so small
    // workforce pools do not disappear through per-asset flooring.
    let leftovers = Math.max(0, Math.min(available, Math.floor(groupNeed)) - used);
    fractions.sort((a, b) => b.fraction - a.fraction || a.asset.id.localeCompare(b.asset.id));
    for (const item of fractions) {
      if (leftovers <= 0) break;
      const current = allocatedWorkers.get(item.asset.id) ?? 0;
      if (current >= item.need) continue;
      allocatedWorkers.set(item.asset.id, current + 1);
      used += 1;
      leftovers -= 1;
    }
    summary.workersAllocated += used;
    return used;
  };
  for (const p of [1, 2] as AssetPriority[]) {
    const group = byPriority[p].filter((a) => !protectedAssetIds.has(a.id));
    if (group.length === 0) continue;
    const budget = Math.max(0, workersLeft - coreWorkerReserve);
    workersLeft -= allocateWorkerGroup(group, budget);
  }
  if (protectedAssets.length > 0) {
    workersLeft -= allocateWorkerGroup(protectedAssets, workersLeft);
  }
  workersLeft -= allocateWorkerGroup(byPriority[5].filter((a) => !protectedAssetIds.has(a.id)), workersLeft);

  // 2b. Compute site multipliers, logistics efficiency, and reserve ratios
  for (const a of cityAssets) {
    const tile = getTileByHexId(state, a.hexId);
    const site = evaluateAssetSite(state, city, a.sector, tile ?? null, riverSet, a.resource);
    assetSiteMult.set(a.id, site.valid ? site.siteMult : 0);
    assetReserveRatio.set(a.id, site.reserveRatio);
    let lisEff = 1;
    if (!SECTOR_DEFS[a.sector].isUrban && tile && options?.logistics) {
      const info = options.logistics.hexes[hexKey(tile.x, tile.y)];
      if (info) lisEff = Math.max(0.15, Math.min(1, info.efficiency));
    }
    assetLisEff.set(a.id, lisEff);
  }

  // 2c. Allocate opening fuel & compute total energy produced (strictly from opening stock!)
  let energyPool = 0;
  for (const a of cityAssets) {
    const def = SECTOR_DEFS[a.sector];
    if (def.energyProdPerUnit <= 0) continue;
    const wNeed = neededWorkers.get(a.id) ?? 0;
    const wAlloc = allocatedWorkers.get(a.id) ?? 0;
    const laborRatio = wNeed > 0 ? wAlloc / wNeed : 1;

    // Check fuel inputs from opening stock
    let fuelRatio = 1;
    for (const [resKey, perUnit] of Object.entries(def.inputsPerUnit)) {
      if (!perUnit || perUnit <= 0) continue;
      const rk = resKey as PhysicalResourceKey;
      const need = a.units * perUnit * laborRatio;
      const avail = availableInputs[rk] ?? 0;
      if (need > 0) {
        fuelRatio = Math.min(fuelRatio, avail / need);
      }
    }
    fuelRatio = Math.max(0, Math.min(1, fuelRatio));
    for (const [resKey, perUnit] of Object.entries(def.inputsPerUnit)) {
      if (!perUnit || perUnit <= 0) continue;
      const rk = resKey as PhysicalResourceKey;
      const used = a.units * perUnit * laborRatio * fuelRatio;
      availableInputs[rk] = Math.max(0, (availableInputs[rk] ?? 0) - used);
      summary.consumed[rk] = (summary.consumed[rk] ?? 0) + used;
    }
    allocatedInputRatio.set(a.id, fuelRatio);

    let prod = def.energyProdPerUnit * a.units * laborRatio * fuelRatio;
    if (a.sector === 'power_grid' && city.powerGridOutput) {
      // Randomized output per 10 units of Ancient Generator (8..20)
      prod = (city.powerGridOutput / 10) * a.units * laborRatio;
    }
    energyPool += prod;
  }
  summary.energyProduced = Number(energyPool.toFixed(1));

  // 2d. Reserve part of available energy for core extraction and processing (priorities 3-4).
  let energyLeft = energyPool;
  const coreEnergyAssets = [...byPriority[3], ...byPriority[4]];
  const allocateEnergyGroup = (group: PropertyAsset[], budget: number) => {
    let groupEnergyNeed = 0;
    for (const a of group) {
      const def = SECTOR_DEFS[a.sector];
      if (def.energyNeedPerUnit <= 0) continue;
      const rRatio = assetReserveRatio.get(a.id) ?? 1;
      const wNeed = neededWorkers.get(a.id) ?? 0;
      const wAlloc = allocatedWorkers.get(a.id) ?? 0;
      const laborRatio = wNeed > 0 ? wAlloc / wNeed : 1;
      const eNeed = a.units * assetEnergyNeedPerUnit(a.sector, rRatio) * laborRatio;
      neededEnergy.set(a.id, eNeed);
      summary.energyRequired += eNeed;
      groupEnergyNeed += eNeed;
    }
    const eRatio = groupEnergyNeed <= 0 ? 1 : Math.min(1, budget / groupEnergyNeed);
    let used = 0;
    for (const a of group) {
      const eNeed = neededEnergy.get(a.id) ?? 0;
      const eAlloc = eNeed * eRatio;
      allocatedEnergy.set(a.id, eAlloc);
      used += eAlloc;
    }
    return used;
  };
  const coreEnergyNeed = coreEnergyAssets.reduce((sum, a) => {
    const def = SECTOR_DEFS[a.sector];
    if (def.energyNeedPerUnit <= 0) return sum;
    const wNeed = neededWorkers.get(a.id) ?? 0;
    const wAlloc = allocatedWorkers.get(a.id) ?? 0;
    const laborRatio = wNeed > 0 ? wAlloc / wNeed : 1;
    const reserveRatio = assetReserveRatio.get(a.id) ?? 1;
    return sum + a.units * assetEnergyNeedPerUnit(a.sector, reserveRatio) * laborRatio;
  }, 0);
  const coreEnergyReserve = computeProtectedReserve(energyPool, coreEnergyNeed);
  for (const p of [1, 2] as AssetPriority[]) {
    const group = byPriority[p];
    if (group.length === 0) continue;
    const used = allocateEnergyGroup(group, Math.max(0, energyLeft - coreEnergyReserve));
    energyLeft = Math.max(0, energyLeft - used);
  }
  if (coreEnergyAssets.length > 0) {
    const used = allocateEnergyGroup(coreEnergyAssets, energyLeft);
    energyLeft = Math.max(0, energyLeft - used);
  }
  {
    const used = allocateEnergyGroup(byPriority[5], energyLeft);
    energyLeft = Math.max(0, energyLeft - used);
  }
  // Only labor and energy have protected reserves. Physical inputs remain strictly
  // priority-ordered (1 -> 5), so priorities 3-4 cannot reserve stock from 1-2.
  for (const p of [1, 2, 3, 4, 5] as AssetPriority[]) {
    const group = byPriority[p];
    if (group.length === 0) continue;

    // Inputs demand for non-energy assets in this priority tier (strictly proportional within tier)
    const inputAssets = group.filter((a) => SECTOR_DEFS[a.sector].energyProdPerUnit <= 0);
    const tierInputNeed: Partial<Record<PhysicalResourceKey, number>> = {};
    for (const a of inputAssets) {
      const def = SECTOR_DEFS[a.sector];
      const wNeed = neededWorkers.get(a.id) ?? 0;
      const wAlloc = allocatedWorkers.get(a.id) ?? 0;
      const laborRatio = wNeed > 0 ? wAlloc / wNeed : 1;
      const eNeed = neededEnergy.get(a.id) ?? 0;
      const eAlloc = allocatedEnergy.get(a.id) ?? 0;
      const enRatio = eNeed > 0 ? eAlloc / eNeed : 1;
      const scale = a.units * laborRatio * enRatio;
      for (const [resKey, perUnit] of Object.entries(def.inputsPerUnit)) {
        if (!perUnit || perUnit <= 0) continue;
        const rk = resKey as PhysicalResourceKey;
        tierInputNeed[rk] = (tierInputNeed[rk] ?? 0) + scale * perUnit;
      }
    }
    const tierInputRatio: Partial<Record<PhysicalResourceKey, number>> = {};
    for (const [resKey, need] of Object.entries(tierInputNeed)) {
      if (!need || need <= 0) continue;
      const rk = resKey as PhysicalResourceKey;
      const avail = availableInputs[rk] ?? 0;
      tierInputRatio[rk] = avail >= need ? 1 : Math.max(0, avail / need);
      if (avail < need) {
        summary.deficits[rk] = (summary.deficits[rk] ?? 0) + (need - avail);
      }
    }
    for (const a of inputAssets) {
      const def = SECTOR_DEFS[a.sector];
      let minRatio = 1;
      for (const [resKey, perUnit] of Object.entries(def.inputsPerUnit)) {
        if (!perUnit || perUnit <= 0) continue;
        minRatio = Math.min(minRatio, tierInputRatio[resKey as PhysicalResourceKey] ?? 1);
      }
      allocatedInputRatio.set(a.id, minRatio);
      const wNeed = neededWorkers.get(a.id) ?? 0;
      const wAlloc = allocatedWorkers.get(a.id) ?? 0;
      const laborRatio = wNeed > 0 ? wAlloc / wNeed : 1;
      const eNeed = neededEnergy.get(a.id) ?? 0;
      const eAlloc = allocatedEnergy.get(a.id) ?? 0;
      const enRatio = eNeed > 0 ? eAlloc / eNeed : 1;
      const scale = a.units * laborRatio * enRatio * minRatio;
      for (const [resKey, perUnit] of Object.entries(def.inputsPerUnit)) {
        if (!perUnit || perUnit <= 0) continue;
        const rk = resKey as PhysicalResourceKey;
        const used = scale * perUnit;
        availableInputs[rk] = Math.max(0, (availableInputs[rk] ?? 0) - used);
        summary.consumed[rk] = (summary.consumed[rk] ?? 0) + used;
      }
    }

    // Track LIS stats
    for (const a of group) {
      const def = SECTOR_DEFS[a.sector];
      summary.lisGenerated += a.units * def.lisGenPerUnit;
      summary.lisUsed += a.units * def.lisDemandPerUnit;
    }
  }
  summary.energyRatio =
    summary.energyRequired > 0 ? Math.min(1, summary.energyProduced / summary.energyRequired) : 1;

  // --- STEP 3, 4, 5: Asset Production, Financial Settlement, Dividends & Hard Loss Rule ---
  const wageRateCentsPer1k = isNeutral
    ? DEFAULT_PRIVATE_WAGE_CENTS_PER_1K_WORKERS
    : Math.max(DEFAULT_WAGE_CENTS_PER_1K_WORKERS, Math.round((city.policy?.publicWage ?? 10) * 100));
  const taxRatePct = isNeutral
    ? 0
    : Math.max(0, Math.min(40, Math.round(city.policy?.salesTaxRate ?? DEFAULT_TAX_RATE_PCT)));

  const citizensRef = { kind: 'citizens' as const, cityId: city.id };
  const privatePoolRef = { kind: 'privatePool' as const, cityId: city.id };
  const stateRef = isNeutral ? null : { kind: 'state' as const, faction: city.owner };

  // Snapshot total asset cash & keep track of closures
  const closedAssetIds: string[] = [];

  for (const a of cityAssets) {
    const def = SECTOR_DEFS[a.sector];
    const tile = getTileByHexId(state, a.hexId);
    const wNeed = neededWorkers.get(a.id) ?? 0;
    const wAlloc = allocatedWorkers.get(a.id) ?? 0;
    const laborRatio = wNeed > 0 ? wAlloc / wNeed : 1;
    const eNeed = neededEnergy.get(a.id) ?? 0;
    const eAlloc = allocatedEnergy.get(a.id) ?? 0;
    const enRatio = eNeed > 0 ? eAlloc / eNeed : 1;
    const inRatio = allocatedInputRatio.get(a.id) ?? 1;
    const lisEff = assetLisEff.get(a.id) ?? 1;
    const siteMult = assetSiteMult.get(a.id) ?? 1;
    const assetRef = { kind: 'asset' as const, assetId: a.id };

    // Calculate physical output
    let output = 0;
    let outResource: PhysicalResourceKey | null = def.outputResource;
    if (a.sector === 'deep_extractor' && a.resource) {
      outResource = a.resource;
    }

    if (a.sector === 'recycler' && tile?.ruins) {
      const rem = getRuinsRemaining(tile);
      const rawOut = def.outputPerUnit * a.units * laborRatio * enRatio * lisEff;
      output = Math.min(rem, rawOut);
      if (output > 0 && rem > 0) {
        const frac = output / rem;
        const steelOut = (tile.ruins.steel ?? 0) * frac;
        const fuelOut = (tile.ruins.fuel ?? 0) * frac;
        const rareOut = (tile.ruins.rare ?? 0) * frac;
        const waterOut = (tile.ruins.water ?? 0) * frac;
        const foodOut = (tile.ruins.food ?? 0) * frac;
        const htOut = (tile.ruins.hitech ?? 0) * frac;
        const prevCreditsCents = Math.max(
          0,
          Math.trunc(tile.ruins.creditsCents ?? Math.round((tile.ruins.credits ?? 0) * 100))
        );
        const credOutCents = Math.max(
          0,
          Math.min(prevCreditsCents, Math.round(prevCreditsCents * frac))
        );
        tile.ruins.steel = Math.max(0, (tile.ruins.steel ?? 0) - steelOut);
        tile.ruins.fuel = Math.max(0, (tile.ruins.fuel ?? 0) - fuelOut);
        tile.ruins.rare = Math.max(0, (tile.ruins.rare ?? 0) - rareOut);
        tile.ruins.water = Math.max(0, (tile.ruins.water ?? 0) - waterOut);
        tile.ruins.food = Math.max(0, (tile.ruins.food ?? 0) - foodOut);
        tile.ruins.hitech = Math.max(0, (tile.ruins.hitech ?? 0) - htOut);
        tile.ruins.creditsCents = prevCreditsCents - credOutCents;
        tile.ruins.credits = fromCents(tile.ruins.creditsCents);
        const addR = (rk: PhysicalResourceKey, val: number) => {
          if (val <= 0) return;
          summary.produced[rk] = (summary.produced[rk] ?? 0) + val;
          const split = distributeResourceToCityStocks(city, a.equityCents, rk, val, isNeutral);
          summary.publicProduced[rk] = (summary.publicProduced[rk] ?? 0) + split.publicAmount;
          summary.privateProduced[rk] = (summary.privateProduced[rk] ?? 0) + split.privateAmount;
        };
        addR('steel', steelOut);
        addR('fuel', fuelOut);
        addR('rare', rareOut);
        addR('water', waterOut);
        addR('food', foodOut);
        addR('hitech', htOut);
        if (credOutCents > 0) {
          const sourceHexId = a.hexId ?? hexKey(tile.x, tile.y);
          const credSplit = splitProportionalCents(credOutCents, a.equityCents);
          for (const owner of ['state', 'privatePool', 'citizens'] as OwnerKey[]) {
            const shareCents = credSplit[owner];
            if (shareCents <= 0) continue;
            const wRef = getOwnerWallet(city, owner) ?? privatePoolRef;
            const credited = creditFromRuinsCents(
              state,
              wRef,
              shareCents,
              sourceHexId,
              `ruins_credits:${a.id}:${owner}`,
              ledger
            );
            summary.salvagedCreditsCents += credited;
          }
        }
      }
    } else if (outResource) {
      output = def.outputPerUnit * siteMult * a.units * laborRatio * enRatio * inRatio * lisEff;
      if (def.depletable && tile?.deposit && tile.deposit.type === outResource) {
        output = Math.min(tile.deposit.reserves, output);
        tile.deposit.reserves = Math.max(0, Math.round(tile.deposit.reserves - output));
      }
      if (output > 0) {
        summary.produced[outResource] = (summary.produced[outResource] ?? 0) + output;
        const split = distributeResourceToCityStocks(city, a.equityCents, outResource, output, isNeutral);
        summary.publicProduced[outResource] = (summary.publicProduced[outResource] ?? 0) + split.publicAmount;
        summary.privateProduced[outResource] = (summary.privateProduced[outResource] ?? 0) + split.privateAmount;
      }
    }

    // Revenue strictly via transfer() from real payers (NO money printing!)
    let targetRevenueCents = 0;
    if (outResource) {
      const priceCents = getCityMarketPriceCents(city, outResource);
      targetRevenueCents = Math.round(output * priceCents);
    } else if (def.serviceTariffCentsPerUnit) {
      const effUnits = a.units * laborRatio * (def.energyNeedPerUnit > 0 ? enRatio : 1) * inRatio;
      targetRevenueCents = Math.round(effUnits * def.serviceTariffCentsPerUnit);
    } else if (a.sector === 'recycler') {
      targetRevenueCents = Math.round(output * 250);
    }

    let revPaidCents = 0;
    if (targetRevenueCents > 0) {
      const shares = getOwnershipShares(a.equityCents);
      // Vital retail / urban services are primarily paid by citizens, industry/defense by state (if any) & privatePool
      if (def.priority === 1 || a.sector === 'entertainment_hub') {
        const fromCitizens = transfer(state, citizensRef, assetRef, targetRevenueCents, `rev:${a.sector}:citizens`, {
          capToAvailable: true,
          ledger,
        });
        revPaidCents += fromCitizens;
        const rem = targetRevenueCents - fromCitizens;
        if (rem > 0) {
          revPaidCents += transfer(state, privatePoolRef, assetRef, rem, `rev:${a.sector}:pool`, {
            capToAvailable: true,
            ledger,
          });
        }
      } else {
        const stateShare = isNeutral ? 0 : Math.round(targetRevenueCents * Math.max(0.25, shares.state));
        if (stateRef && stateShare > 0) {
          revPaidCents += transfer(state, stateRef, assetRef, stateShare, `rev:${a.sector}:state`, {
            capToAvailable: true,
            ledger,
          });
        }
        const rem = targetRevenueCents - revPaidCents;
        if (rem > 0) {
          const fromPool = transfer(state, privatePoolRef, assetRef, rem, `rev:${a.sector}:pool`, {
            capToAvailable: true,
            ledger,
          });
          revPaidCents += fromPool;
          const rem2 = rem - fromPool;
          if (rem2 > 0) {
            revPaidCents += transfer(state, citizensRef, assetRef, rem2, `rev:${a.sector}:citizens`, {
              capToAvailable: true,
              ledger,
            });
          }
        }
      }
    }

    // Expenses due in integer cents
    const wagesDueCents = Math.round((wAlloc * wageRateCentsPer1k) / 1000);
    const upkeepDueCents = Math.round(a.units * def.upkeepCentsPerUnit);
    const taxDueCents = isNeutral ? 0 : Math.round((revPaidCents * taxRatePct) / 100);
    const totalDueCents = wagesDueCents + upkeepDueCents + taxDueCents;

    // Step 5 (Loss rule integrated with strict conservation):
    // If asset.cashCents < totalDueCents, compute owner capital call BEFORE paying so zero phantom money is ever created.
    let deficitCents = Math.max(0, totalDueCents - Math.max(0, a.cashCents));
    let lossInjectedCents = 0;
    let lossDownsized = false;
    if (deficitCents > 0) {
      const callShares = splitProportionalCents(deficitCents, a.equityCents);
      for (const owner of ['state', 'privatePool', 'citizens'] as OwnerKey[]) {
        const ask = callShares[owner];
        if (ask <= 0) continue;
        const wRef = getOwnerWallet(city, owner);
        if (!wRef) continue;
        const paid = transfer(state, wRef, assetRef, ask, `loss_call:${a.id}:${owner}`, {
          capToAvailable: true,
          ledger,
        });
        if (paid > 0) {
          a.equityCents[owner] += paid;
          lossInjectedCents += paid;
        }
      }
      summary.totalLossInjectionsCents += lossInjectedCents;
      if (lossInjectedCents < deficitCents) {
        // Hard rule: owners could not cover the full loss -> step down units & proportionally reduce equity
        lossDownsized = true;
      }
    }

    // Pay wages -> citizens, upkeep -> citizens, taxes -> state (capped strictly by cashCents on hand)
    const wagesPaidCents = transfer(state, assetRef, citizensRef, wagesDueCents, `wages:${a.sector}`, {
      capToAvailable: true,
      ledger,
    });
    const upkeepPaidCents = transfer(state, assetRef, citizensRef, upkeepDueCents, `upkeep:${a.sector}`, {
      capToAvailable: true,
      ledger,
    });
    const taxPaidCents =
      stateRef && taxDueCents > 0
        ? transfer(state, assetRef, stateRef, taxDueCents, `tax:${a.sector}`, {
            capToAvailable: true,
            ledger,
          })
        : 0;

    // Step 4: Profit / Dividend Distribution (surplus above working capital buffer)
    const targetBufferCents = Math.max(100, (wagesDueCents + upkeepDueCents) * TARGET_WORKING_BUFFER_TURNS);
    const dividendPoolCents = Math.max(0, a.cashCents - targetBufferCents);
    let dividendPaidCents = 0;
    if (dividendPoolCents > 0) {
      const divSplit = splitProportionalCents(dividendPoolCents, a.equityCents);
      for (const owner of ['state', 'privatePool', 'citizens'] as OwnerKey[]) {
        const shareCents = divSplit[owner];
        if (shareCents <= 0) continue;
        const wRef = getOwnerWallet(city, owner);
        if (!wRef) {
          // Neutral city can never pay state — route to privatePool deterministically
          dividendPaidCents += transfer(state, assetRef, privatePoolRef, shareCents, `dividend:${a.id}:pool`, {
            capToAvailable: true,
            ledger,
          });
        } else {
          dividendPaidCents += transfer(state, assetRef, wRef, shareCents, `dividend:${a.id}:${owner}`, {
            capToAvailable: true,
            ledger,
          });
        }
      }
    }

    // Execute loss downsize & proportional equity write-down if uncovered loss occurred
    if (lossDownsized) {
      const prevUnits = a.units;
      const step = Math.min(prevUnits, LOSS_DOWNSIZE_STEP);
      const nextUnits = Math.max(0, prevUnits - step);
      a.equityCents = scaleEquityProportionally(a.equityCents, nextUnits, prevUnits);
      a.units = nextUnits;
      if (a.units === 0) {
        // Liquidate any remaining cashCents & bufferCents to owners proportionally so zero money disappears
        const remCash = Math.max(0, a.cashCents);
        if (remCash > 0) {
          const liq = splitProportionalCents(remCash, a.equityCents);
          for (const owner of ['state', 'privatePool', 'citizens'] as OwnerKey[]) {
            const wRef = getOwnerWallet(city, owner) ?? privatePoolRef;
            transfer(state, assetRef, wRef, liq[owner], `liquidate:${a.id}:${owner}`, {
              capToAvailable: true,
              ledger,
            });
          }
        }
        const remBuf = Math.max(0, a.investmentBufferCents);
        if (remBuf > 0) {
          const bufRef = { kind: 'assetBuffer' as const, assetId: a.id };
          const liq = splitProportionalCents(remBuf, a.equityCents);
          for (const owner of ['state', 'privatePool', 'citizens'] as OwnerKey[]) {
            const wRef = getOwnerWallet(city, owner) ?? privatePoolRef;
            transfer(state, bufRef, wRef, liq[owner], `liquidate_buf:${a.id}:${owner}`, {
              capToAvailable: true,
              ledger,
            });
          }
        }
        closedAssetIds.push(a.id);
        summary.assetsClosed++;
      }
    }

    // Record telemetry
    a.lastRevenueCents = revPaidCents;
    a.lastWagesCents = wagesPaidCents;
    a.lastUpkeepCents = upkeepPaidCents;
    a.lastTaxCents = taxPaidCents;
    a.lastDividendCents = dividendPaidCents;
    a.lastDividendPerUnitCents = a.units > 0 ? Math.floor(dividendPaidCents / a.units) : 0;
    a.lastOutput = Number(output.toFixed(1));
    a.lastWorkersAllocated = wAlloc;
    a.lastWorkersNeeded = wNeed;
    a.lastEnergyAllocated = Number(eAlloc.toFixed(1));
    a.lastEnergyNeeded = Number(eNeed.toFixed(1));
    a.lastInputRatio = Number(inRatio.toFixed(2));
    a.lastLisEff = Number(lisEff.toFixed(2));
    a.lastLossDownsize = lossDownsized;
    const nextUnitCost = unitCostCents(a.sector, a.units, getReserveRatioForAsset(state, a));
    a.lastPaybackTurns = computeAssetPaybackTurns(nextUnitCost, a.lastDividendPerUnitCents ?? 0);

    summary.totalRevenueCents += revPaidCents;
    summary.totalWagesCents += wagesPaidCents;
    summary.totalUpkeepCents += upkeepPaidCents;
    summary.totalTaxCents += taxPaidCents;
    summary.totalDividendsCents += dividendPaidCents;
  }

  // Remove closed assets cleanly
  if (closedAssetIds.length > 0) {
    const closedSet = new Set(closedAssetIds);
    state.assets = state.assets.filter((a) => !closedSet.has(a.id));
  }

  // Deduct consumed opening inputs strictly from city warehouses (proportional public/private)
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const used = summary.consumed[key] ?? 0;
    if (used <= 0) continue;
    const openPub = Math.max(0, getStockpilePhysicalValue(city.publicStock, key));
    const openPriv = Math.max(0, getStockpilePhysicalValue(city.privateStock, key));
    const total = openPub + openPriv;
    if (total <= 0) continue;
    const takeTotal = Math.min(used, total);
    const takePub = isNeutral ? 0 : takeTotal * (openPub / total);
    const takePriv = takeTotal - takePub;
    if (takePub > 0) {
      const before = getStockpilePhysicalValue(city.publicStock, key);
      addStockpilePhysicalValue(city.publicStock, key, -takePub);
      const actualTaken = Number((before - getStockpilePhysicalValue(city.publicStock, key)).toFixed(2));
      summary.publicConsumed[key] = (summary.publicConsumed[key] ?? 0) + actualTaken;
    }
    if (takePriv > 0) {
      const before = getStockpilePhysicalValue(city.privateStock, key);
      addStockpilePhysicalValue(city.privateStock, key, -takePriv);
      const actualTaken = Number((before - getStockpilePhysicalValue(city.privateStock, key)).toFixed(2));
      summary.privateConsumed[key] = (summary.privateConsumed[key] ?? 0) + actualTaken;
    }
  }

  // --- STEP 6: Payback-Driven Investment Buffer & Expansion ---
  if (options?.allowAIExpansion !== false) {
    const investResult = runCityPaybackInvestment(state, city, {
      ledger,
      allowStateInvestment: Boolean(options?.allowStateInvestment && !isNeutral),
    });
    summary.totalInvestmentsCents = investResult.investedCents;
    summary.assetsExpanded = investResult.expandedCount;
    summary.assetsOpened = investResult.openedCount;
  }

  // --- STEP 7: Soft-Step Dynamic Market Price Update & authoritative marketStats ---
  if (!city.marketStats) city.marketStats = {};
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const curCents = getCityMarketPriceCents(city, key);
    const prevPrice = city.marketPrices![key] ?? fromCents(curCents);
    const localProd = summary.produced[key] ?? 0;
    const localCons = summary.consumed[key] ?? 0;
    const localStock =
      getStockpilePhysicalValue(city.publicStock, key) +
      getStockpilePhysicalValue(city.privateStock, key);
    const avgCons = city.avgConsumption?.[key] ?? localCons;
    const { nextPriceCents, pressure } = computeNextCityResourcePriceCents({
      resource: key,
      currentPriceCents: curCents,
      localProd,
      localCons,
      localStock,
      avgCons,
    });
    city.marketPricesCents![key] = nextPriceCents;
    city.marketPrices![key] = fromCents(nextPriceCents);
    summary.pressures[key] = pressure;
    const prevStat = city.marketStats[key];
    city.marketStats[key] = {
      price: fromCents(nextPriceCents),
      prevPrice,
      basePrice: fromCents(getBaseMarketPriceCents(key)),
      localProd: Number(localProd.toFixed(1)),
      localCons: Number(localCons.toFixed(1)),
      localStock: Number(localStock.toFixed(1)),
      publicProd: Number((summary.publicProduced[key] ?? 0).toFixed(2)),
      publicCons: Number((summary.publicConsumed[key] ?? 0).toFixed(2)),
      privateProd: Number((summary.privateProduced[key] ?? 0).toFixed(2)),
      privateCons: Number((summary.privateConsumed[key] ?? 0).toFixed(2)),
      pressure,
      publicBought: prevStat?.publicBought ?? 0,
      publicSold: prevStat?.publicSold ?? 0,
      publicCredits: prevStat?.publicCredits ?? 0,
      privateBought: prevStat?.privateBought ?? 0,
      privateSold: prevStat?.privateSold ?? 0,
      privateCredits: prevStat?.privateCredits ?? 0,
    };
    const hist = city.marketPriceHistory![key] ?? [];
    hist.push(fromCents(nextPriceCents));
    city.marketPriceHistory![key] =
      hist.length > PRICE_HISTORY_LIMIT ? hist.slice(hist.length - PRICE_HISTORY_LIMIT) : hist;
    if (!city.avgConsumption) city.avgConsumption = {};
    city.avgConsumption[key] = Number((avgCons * 0.7 + localCons * 0.3).toFixed(1));
  }

  // Sync display floats on city.privateEco strictly from integer cents
  syncDisplayCreditsFromCents(state);
  city.privateEco.lastWagesPaidPrivate = fromCents(summary.totalWagesCents);
  city.privateEco.lastPrivateRevenue = fromCents(summary.totalRevenueCents);
  city.privateEco.privateBuildingsCount = state.assets.filter(
    (a) => a.cityId === city.id && a.units > 0 && a.equityCents.privatePool > 0
  ).length;

  const moneyAfter = isNeutral ? sumCityMoneyCents(state, city.id) : sumAllMoneyCents(state);
  // Salvaged ruins credits are explicitly tracked pre-existing treasure entering circulation.
  summary.driftCents = moneyAfter - moneyBefore - summary.salvagedCreditsCents;
  return summary;
}

/**
 * Shared payback-driven investment allocator for privatePool (and AI state treasury).
 * Prevents dumping all cash into a single hex and compares expanding vs opening a new hex.
 */
function runCityPaybackInvestment(
  state: GameState,
  city: City,
  opts: { ledger?: MoneyTransferRecord[]; allowStateInvestment: boolean }
): { investedCents: number; expandedCount: number; openedCount: number } {
  let investedCents = 0;
  let expandedCount = 0;
  let openedCount = 0;

  const isNeutral = city.owner < 0;
  const citizensRef = { kind: 'citizens' as const, cityId: city.id };
  const privatePoolRef = { kind: 'privatePool' as const, cityId: city.id };
  const cityAssets = state.assets.filter((a) => a.cityId === city.id && a.units > 0 && !a.paused);

  const hasSector = (s: AssetSector) => cityAssets.some((a) => a.sector === s && a.units > 0);
  const hasAnyWater =
    hasSector('water') || hasSector('glacier_water') || hasSector('wind_water');
  const CORE_MISSING_SECTORS: AssetSector[] = [
    'farm',
    'water',
    'glacier_water',
    'wind_water',
    'timber',
    'iron',
    'coal',
    'oil',
    'steel_mill',
    'refinery',
    'coal_power',
    'wood_power',
    'truck_station',
    'housing',
  ];

  // Collect candidate missing core sectors to open (not just expanding existing ones)
  const openCandidates: Array<{
    sector: AssetSector;
    tile: HexTile | null;
    dist: number;
    hardCap: number | null;
    openSpec: ReturnType<typeof hexOpenTotalCostCents>;
    payback: number;
  }> = [];

  for (const sector of CORE_MISSING_SECTORS) {
    if (hasSector(sector)) continue;
    if ((sector === 'water' || sector === 'glacier_water' || sector === 'wind_water') && hasAnyWater) {
      continue;
    }
    if (sector === 'steel_mill' && (!hasSector('iron') || !hasSector('coal'))) continue;
    if (sector === 'refinery' && !hasSector('oil')) continue;
    if (sector === 'coal_power' && !hasSector('coal')) continue;
    if (sector === 'wood_power' && !hasSector('timber')) continue;

    const def = SECTOR_DEFS[sector];
    let tile: HexTile | null = null;
    let dist = 0;
    let hardCap: number | null = null;
    if (!def.isUrban) {
      const found = findCandidateHexForSector(state, city, sector);
      if (!found) continue;
      tile = found.tile;
      dist = found.dist;
      hardCap = found.hardCap;
    }
    const preview = computeCityPropertyPreview(state, city, sector, tile, null);
    if (!preview.site.valid) continue;
    const isVital = def.priority === 1;
    const payback = preview.paybackTurns ?? (isVital ? PAYBACK_MAX_TURNS : 999);
    if (!isVital && payback > PAYBACK_MAX_TURNS) continue;
    openCandidates.push({
      sector,
      tile,
      dist,
      hardCap,
      openSpec: preview.openCost,
      payback: isVital ? Math.min(payback, 5) : payback,
    });
  }
  openCandidates.sort((x, y) => x.payback - y.payback);

  // Rank existing assets by shortest payback (using same formula as UI preview)
  const candidates: Array<{
    asset: PropertyAsset;
    payback: number;
    nextCost: number;
    reserveRatio: number;
  }> = [];

  for (const a of cityAssets) {
    const cap = a.hardCap ?? MAX_ASSET_UNITS;
    if (a.units >= cap) continue;
    const rRatio = getReserveRatioForAsset(state, a);
    const nextCost = unitCostCents(a.sector, a.units, rRatio);
    const payback = a.lastPaybackTurns ?? computeAssetPaybackTurns(nextCost, a.lastDividendPerUnitCents ?? 0);
    if (payback !== null && payback > 0 && payback <= PAYBACK_MAX_TURNS) {
      candidates.push({ asset: a, payback, nextCost, reserveRatio: rRatio });
    }
  }
  candidates.sort((x, y) => x.payback - y.payback);
  const top = candidates.slice(0, 5);

  const tryOpenSectorForOwner = (
    owner: OwnerKey,
    budgetCents: number
  ): { spentCents: number; opened: boolean } => {
    const payer = getOwnerWallet(city, owner);
    if (!payer) return { spentCents: 0, opened: false };
    for (let i = 0; i < openCandidates.length; i++) {
      const oc = openCandidates[i];
      if (budgetCents < oc.openSpec.totalCents) continue;
      if (getWalletBalanceCents(state, payer) < oc.openSpec.totalCents) continue;
      const matCheck = checkAssetMaterialCost(city, owner, oc.sector, oc.openSpec.starterUnits, true);
      if (!matCheck.ok) continue;
      const paid = transfer(state, payer, citizensRef, oc.openSpec.totalCents, `open_core:${oc.sector}`, {
        capToAvailable: true,
        ledger: opts.ledger,
      });
      if (paid >= oc.openSpec.totalCents) {
        consumeAssetMaterialCost(city, owner, oc.sector, oc.openSpec.starterUnits, true);
        const eq = makeEmptyEquity();
        eq[owner] = paid;
        createPropertyAsset(state, {
          cityId: city.id,
          hexId: oc.tile ? hexKey(oc.tile.x, oc.tile.y) : null,
          sector: oc.sector,
          units: oc.openSpec.starterUnits,
          hardCap: oc.hardCap,
          equityCents: eq,
          cashCents: 0,
        });
        openCandidates.splice(i, 1);
        return { spentCents: paid, opened: true };
      }
    }
    return { spentCents: 0, opened: false };
  };

  // --- Private Pool investments ---
  const poolAvail = Math.max(0, getWalletBalanceCents(state, privatePoolRef) - 5000);
  const maxPoolSpendThisTurn = Math.floor(poolAvail * 0.45);
  if (maxPoolSpendThisTurn >= 200) {
    let remainingBudget = maxPoolSpendThisTurn;

    // First allow privatePool to open one missing core sector if affordable
    if (openCandidates.length > 0) {
      const resOpen = tryOpenSectorForOwner('privatePool', remainingBudget);
      if (resOpen.opened) {
        remainingBudget -= resOpen.spentCents;
        investedCents += resOpen.spentCents;
        openedCount++;
      }
    }

    // Distribute remaining investment budget across top expansion candidates (max 40% to any single hex)
    const perAssetCap = Math.max(500, Math.floor(maxPoolSpendThisTurn * 0.4));
    for (const cand of top) {
      if (remainingBudget <= 0) break;
      const a = cand.asset;
      const tile = getTileByHexId(state, a.hexId);

      // Check expansion vs opening a new hex (using the EXACT same compareExpandVsOpen rule!)
      const def = SECTOR_DEFS[a.sector];
      if (!def.isUrban && tile) {
        const comp = compareExpandVsOpen(
          a.sector,
          a.units,
          cand.reserveRatio,
          Math.max(1, hexDistance(city.x, city.y, tile.x, tile.y, state.width) + 1)
        );
        if (comp.shouldOpenNewHex) {
          const newHex = findCandidateHexForSector(state, city, a.sector);
          if (newHex) {
            const openSpec = hexOpenTotalCostCents(a.sector, newHex.dist);
            const matOk = checkAssetMaterialCost(city, 'privatePool', a.sector, openSpec.starterUnits, true).ok;
            if (remainingBudget >= openSpec.totalCents && matOk) {
              const paid = transfer(state, privatePoolRef, citizensRef, openSpec.totalCents, `open_hex:${a.sector}`, {
                capToAvailable: true,
                ledger: opts.ledger,
              });
              if (paid >= openSpec.totalCents) {
                consumeAssetMaterialCost(city, 'privatePool', a.sector, openSpec.starterUnits, true);
                createPropertyAsset(state, {
                  cityId: city.id,
                  hexId: hexKey(newHex.tile.x, newHex.tile.y),
                  sector: a.sector,
                  units: openSpec.starterUnits,
                  hardCap: newHex.hardCap,
                  equityCents: {
                    state: 0,
                    privatePool: paid,
                    citizens: 0,
                  },
                  cashCents: 0,
                });
                remainingBudget -= paid;
                investedCents += paid;
                openedCount++;
                continue;
              }
            }
          }
        }
      }

      // Fund asset's investmentBufferCents (increases privatePool's equity!)
      const bufRef = { kind: 'assetBuffer' as const, assetId: a.id };
      const alloc = Math.min(remainingBudget, perAssetCap, cand.nextCost * INVEST_MAX_STEP_UNITS);
      const transferred = transfer(state, privatePoolRef, bufRef, alloc, `invest:${a.id}`, {
        capToAvailable: true,
        ledger: opts.ledger,
      });
      if (transferred > 0) {
        a.equityCents.privatePool += transferred;
        remainingBudget -= transferred;
        investedCents += transferred;
      }

      // Convert investmentBufferCents into real units whenever funded and materials exist
      const cap = a.hardCap ?? MAX_ASSET_UNITS;
      let stepsAdded = 0;
      while (a.units < cap && stepsAdded < INVEST_MAX_STEP_UNITS) {
        const stepCost = unitCostCents(a.sector, a.units, cand.reserveRatio);
        if (a.investmentBufferCents < stepCost) break;
        if (!checkAssetMaterialCost(city, 'privatePool', a.sector, 1, false).ok) break;
        const paid = transfer(state, bufRef, citizensRef, stepCost, `expand:${a.id}`, {
          capToAvailable: true,
          ledger: opts.ledger,
        });
        if (paid < stepCost) break;
        consumeAssetMaterialCost(city, 'privatePool', a.sector, 1, false);
        a.units += 1;
        stepsAdded++;
        expandedCount++;
      }
    }
  }

  // Optional AI state investment into missing core sectors or high-payback assets (non-neutral only)
  if (opts.allowStateInvestment && !isNeutral) {
    const stateRef = { kind: 'state' as const, faction: city.owner };
    const stateAvail = Math.max(0, getWalletBalanceCents(state, stateRef) - 25000);
    let stateBudget = Math.floor(stateAvail * 0.25);
    if (stateBudget >= 1000 && openCandidates.length > 0) {
      const resOpen = tryOpenSectorForOwner('state', stateBudget);
      if (resOpen.opened) {
        stateBudget -= resOpen.spentCents;
        investedCents += resOpen.spentCents;
        openedCount++;
      }
    }
    if (stateBudget >= 1000 && top.length > 0) {
      const best = top[0].asset;
      const bufRef = { kind: 'assetBuffer' as const, assetId: best.id };
      const paid = transfer(state, stateRef, bufRef, Math.min(stateBudget, top[0].nextCost * INVEST_MAX_STEP_UNITS), `state_invest:${best.id}`, {
        capToAvailable: true,
        ledger: opts.ledger,
      });
      if (paid > 0) {
        best.equityCents.state += paid;
        investedCents += paid;
        const cap = best.hardCap ?? MAX_ASSET_UNITS;
        let stepsAdded = 0;
        while (best.units < cap && stepsAdded < INVEST_MAX_STEP_UNITS) {
          const stepCost = unitCostCents(best.sector, best.units, top[0].reserveRatio);
          if (best.investmentBufferCents < stepCost) break;
          if (!checkAssetMaterialCost(city, 'state', best.sector, 1, false).ok) break;
          const cp = transfer(state, bufRef, citizensRef, stepCost, `expand:${best.id}`, {
            capToAvailable: true,
            ledger: opts.ledger,
          });
          if (cp < stepCost) break;
          consumeAssetMaterialCost(city, 'state', best.sector, 1, false);
          best.units += 1;
          stepsAdded++;
          expandedCount++;
        }
      }
    }
  }

  return { investedCents, expandedCount, openedCount };
}

function findCandidateHexForSector(
  state: GameState,
  city: City,
  sector: AssetSector
): { tile: HexTile; dist: number; hardCap: number | null } | null {
  const riverSet = new Set(state.riverEdges);
  let best: { tile: HexTile; dist: number; hardCap: number | null; score: number } | null = null;
  for (const tile of state.tiles) {
    if (tile.owner !== city.owner) continue;
    if (tile.regionCityId && tile.regionCityId !== city.id) continue;
    const hKey = hexKey(tile.x, tile.y);
    if (state.assets.some((a) => a.hexId === hKey && a.sector === sector && a.units > 0)) {
      continue;
    }
    const ev = evaluateAssetSite(state, city, sector, tile, riverSet);
    if (!ev.valid) continue;
    const score = ev.siteMult * 100 - ev.distFromCity * 12;
    if (!best || score > best.score) {
      best = { tile, dist: ev.distFromCity, hardCap: ev.hardCap, score };
    }
  }
  return best ? { tile: best.tile, dist: best.dist, hardCap: best.hardCap } : null;
}

/** Open a new hex asset on behalf of the player/faction state (strict transfer + material deduction). */
export function openHexAssetForOwner(
  state: GameState,
  city: City,
  tile: HexTile,
  sector: AssetSector,
  owner: OwnerKey,
  resource?: RawResourceType
): { ok: boolean; reason?: string; asset?: PropertyAsset; materials?: AssetMaterialCost; roadPlan?: AutoRoadPlan } {
  ensureStateMoneyCents(state);
  const def = SECTOR_DEFS[sector];
  if (owner === 'state' && city.owner < 0) {
    return { ok: false, reason: 'Нейтральный город не имеет доли государства' };
  }
  const hKey = def.isUrban ? null : hexKey(tile.x, tile.y);
  if (state.assets.some((a) => (def.isUrban ? a.cityId === city.id && a.hexId === null : a.hexId === hKey) && a.sector === sector && a.units > 0)) {
    return { ok: false, reason: def.isUrban ? 'Городской актив этого сектора уже открыт' : 'Актив этого сектора уже открыт на гексе' };
  }
  const ev = evaluateAssetSite(state, city, sector, def.isUrban ? null : tile, undefined, resource);
  if (!ev.valid) {
    return { ok: false, reason: ev.reason ?? 'Неподходящий гекс' };
  }
  const cost = hexOpenTotalCostCents(sector, ev.distFromCity);
  const payer = getOwnerWallet(city, owner);
  if (!payer) return { ok: false, reason: 'Нет кошелька владельца' };
  const avail = getWalletBalanceCents(state, payer);
  if (avail < cost.totalCents) {
    return { ok: false, reason: 'Недостаточно средств' };
  }
  const matCheck = checkAssetMaterialCost(city, owner, sector, cost.starterUnits, true);
  if (!matCheck.ok) {
    return { ok: false, reason: matCheck.reason };
  }
  const citizensRef = { kind: 'citizens' as const, cityId: city.id };
  const paid = transfer(state, payer, citizensRef, cost.totalCents, `open_asset:${sector}`, {
    capToAvailable: true,
    ledger: state.lastTransferLedger,
  });
  consumeAssetMaterialCost(city, owner, sector, cost.starterUnits, true);
  const equity = makeEmptyEquity();
  equity[owner] = paid;
  const asset = createPropertyAsset(state, {
    cityId: city.id,
    hexId: hKey,
    sector,
    units: cost.starterUnits,
    hardCap: ev.hardCap,
    equityCents: equity,
    cashCents: 0,
    resource,
  });
  const roadPlan = owner === 'state' && city.owner >= 0
    ? findAutoRoadPlan(state, tile.x, tile.y, city.owner, 'steel')
    : undefined;
  return { ok: true, asset, materials: matCheck.cost, roadPlan };
}

/** Expand an existing asset by `addUnits` (strict transfer to citizens construction wages + material deduction). */
export function expandAssetForOwner(
  state: GameState,
  assetId: string,
  addUnits: number,
  owner: OwnerKey
): { ok: boolean; reason?: string; costCents?: number; addedUnits?: number; materials?: AssetMaterialCost } {
  ensureStateMoneyCents(state);
  const asset = state.assets.find((a) => a.id === assetId && a.units > 0);
  if (!asset) return { ok: false, reason: 'Актив не найден' };
  const city = state.cities.find((c) => c.id === asset.cityId);
  if (!city) return { ok: false, reason: 'Город не найден' };
  if (owner === 'state' && city.owner < 0) {
    return { ok: false, reason: 'Нейтральный город не имеет доли государства' };
  }
  const cap = asset.hardCap ?? MAX_ASSET_UNITS;
  const actualAdd = Math.max(0, Math.min(Math.trunc(addUnits), cap - asset.units));
  if (actualAdd <= 0) return { ok: false, reason: 'Достигнут предел гекса (hardCap)' };

  const rRatio = getReserveRatioForAsset(state, asset);
  const costCents = expansionRangeCostCents(asset.sector, asset.units, actualAdd, rRatio);
  const payer = getOwnerWallet(city, owner);
  if (!payer) return { ok: false, reason: 'Нет кошелька владельца' };
  if (getWalletBalanceCents(state, payer) < costCents) {
    return { ok: false, reason: 'Недостаточно средств' };
  }
  const matCheck = checkAssetMaterialCost(city, owner, asset.sector, actualAdd, false);
  if (!matCheck.ok) {
    return { ok: false, reason: matCheck.reason };
  }
  const citizensRef = { kind: 'citizens' as const, cityId: city.id };
  const paid = transfer(state, payer, citizensRef, costCents, `expand_asset:${asset.id}`, {
    capToAvailable: true,
    ledger: state.lastTransferLedger,
  });
  consumeAssetMaterialCost(city, owner, asset.sector, actualAdd, false);
  asset.equityCents[owner] += paid;
  asset.units += actualAdd;
  return { ok: true, costCents: paid, addedUnits: actualAdd, materials: matCheck.cost };
}

/** Buy equity shares of an asset from privatePool -> state (book value transfer, zero money destroyed). */
export function tradeAssetEquity(
  state: GameState,
  assetId: string,
  fromOwner: OwnerKey,
  toOwner: OwnerKey,
  amountCents: number
): { ok: boolean; reason?: string; transferredCents?: number } {
  ensureStateMoneyCents(state);
  const asset = state.assets.find((a) => a.id === assetId && a.units > 0);
  if (!asset) return { ok: false, reason: 'Актив не найден' };
  const city = state.cities.find((c) => c.id === asset.cityId);
  if (!city) return { ok: false, reason: 'Город не найден' };
  if (city.owner < 0 && (fromOwner === 'state' || toOwner === 'state')) {
    return { ok: false, reason: 'Нейтральный город не торгует госдолей' };
  }
  const req = Math.max(0, Math.trunc(amountCents));
  const maxEquity = Math.max(0, asset.equityCents[fromOwner]);
  const buyerWallet = getOwnerWallet(city, toOwner);
  const sellerWallet = getOwnerWallet(city, fromOwner);
  if (!buyerWallet || !sellerWallet) return { ok: false, reason: 'Нет кошелька' };
  const tradeCents = Math.min(req, maxEquity, getWalletBalanceCents(state, buyerWallet));
  if (tradeCents <= 0) return { ok: false, reason: 'Недостаточно средств или доли' };
  const paid = transfer(state, buyerWallet, sellerWallet, tradeCents, `equity_trade:${asset.id}`, {
    capToAvailable: true,
    ledger: state.lastTransferLedger,
  });
  asset.equityCents[fromOwner] -= paid;
  asset.equityCents[toOwner] += paid;
  return { ok: true, transferredCents: paid };
}

/** Close an asset and liquidate remaining cash/buffer proportionally to owners. */
export function closeAssetAndLiquidate(state: GameState, assetId: string): boolean {
  const asset = state.assets.find((a) => a.id === assetId);
  if (!asset) return false;
  const city = state.cities.find((c) => c.id === asset.cityId);
  if (city) {
    const privatePoolRef = { kind: 'privatePool' as const, cityId: city.id };
    const assetRef = { kind: 'asset' as const, assetId: asset.id };
    const bufRef = { kind: 'assetBuffer' as const, assetId: asset.id };
    if (asset.cashCents > 0) {
      const split = splitProportionalCents(asset.cashCents, asset.equityCents);
      for (const owner of ['state', 'privatePool', 'citizens'] as OwnerKey[]) {
        const wRef = getOwnerWallet(city, owner) ?? privatePoolRef;
        transfer(state, assetRef, wRef, split[owner], `close_liq:${asset.id}:${owner}`, {
          capToAvailable: true,
          ledger: state.lastTransferLedger,
        });
      }
    }
    if (asset.investmentBufferCents > 0) {
      const split = splitProportionalCents(asset.investmentBufferCents, asset.equityCents);
      for (const owner of ['state', 'privatePool', 'citizens'] as OwnerKey[]) {
        const wRef = getOwnerWallet(city, owner) ?? privatePoolRef;
        transfer(state, bufRef, wRef, split[owner], `close_buf:${asset.id}:${owner}`, {
          capToAvailable: true,
          ledger: state.lastTransferLedger,
        });
      }
    }
  }
  state.assets = state.assets.filter((a) => a.id !== assetId);
  return true;
}

/** Run all faction cities' property economy turns and audit exact zero-cent conservation drift. */
export function runFactionPropertyEconomyTurn(
  state: GameState,
  faction: number,
  options?: { logistics?: LogisticsSnapshot; allowAIExpansion?: boolean; allowStateInvestment?: boolean }
): CityTurnSummary[] {
  ensureStateMoneyCents(state);
  const ledger: MoneyTransferRecord[] = state.lastTransferLedger ?? (state.lastTransferLedger = []);
  const before = sumAllMoneyCents(state);
  const results: CityTurnSummary[] = [];

  for (const city of state.cities) {
    if (city.owner !== faction) continue;
    results.push(
      runCityPropertyTurn(state, city, {
        logistics: options?.logistics,
        ledger,
        allowAIExpansion: options?.allowAIExpansion ?? true,
        allowStateInvestment: options?.allowStateInvestment ?? false,
      })
    );
  }

  const after = sumAllMoneyCents(state);
  const totalSalvagedCents = results.reduce((acc, r) => acc + r.salvagedCreditsCents, 0);
  state.lastTransferLedger = ledger;
  state.lastMoneyDriftCents = (state.lastMoneyDriftCents ?? 0) + after - before - totalSalvagedCents;
  syncDisplayCreditsFromCents(state);
  return results;
}

/** Run all neutral cities through the EXACT same property engine (state equity === 0). */
export function runNeutralPropertyEconomyTurn(state: GameState): CityTurnSummary[] {
  ensureStateMoneyCents(state);
  const ledger: MoneyTransferRecord[] = state.lastTransferLedger ?? (state.lastTransferLedger = []);
  const before = sumAllMoneyCents(state);
  const results: CityTurnSummary[] = [];
  for (const city of state.cities) {
    if (city.owner !== -1) continue;
    results.push(
      runCityPropertyTurn(state, city, {
        ledger,
        allowAIExpansion: true,
        allowStateInvestment: false,
      })
    );
  }
  const after = sumAllMoneyCents(state);
  const totalSalvagedCents = results.reduce((acc, r) => acc + r.salvagedCreditsCents, 0);
  state.lastTransferLedger = ledger;
  state.lastMoneyDriftCents = (state.lastMoneyDriftCents ?? 0) + after - before - totalSalvagedCents;
  syncDisplayCreditsFromCents(state);
  return results;
}

export function getTotalEquityValueCentsForCity(state: GameState, cityId: string): EquityMap {
  const out = makeEmptyEquity();
  for (const a of state.assets ?? []) {
    if (a.cityId !== cityId || a.units <= 0) continue;
    out.state += a.equityCents.state;
    out.privatePool += a.equityCents.privatePool;
    out.citizens += a.equityCents.citizens;
  }
  return out;
}

/**
 * Seed authoritative PropertyAsset records for every city and starter hex right after world generation.
 * Neutral cities strictly receive state equity === 0 (privatePool + citizens only).
 */
export function seedInitialAssetsFromWorld(state: GameState): void {
  ensureStateMoneyCents(state);
  state.assets = [];
  state.nextAssetId = 1;
  const riverSet = new Set(state.riverEdges);

  const cityBuildingToSector: Record<string, AssetSector> = {
    housing: 'housing',
    hospital: 'hospital',
    security_hq: 'security_hq',
    entertainment_hub: 'entertainment_hub',
    city_logistics: 'city_logistics',
    warehouse: 'warehouse',
    hitech_fab: 'hitech_fab',
    power_grid: 'power_grid',
  };
  const hexBuildingToSector: Record<string, AssetSector> = {
    iron_mine: 'iron',
    sawmill: 'timber',
    water_pump: 'water',
    glacier_water_pump: 'glacier_water',
    wind_catcher: 'wind_water',
    rare_mine: 'rare',
    coal_mine: 'coal',
    oil_derrick: 'oil',
    uranium_mine: 'uranium',
    deep_extractor: 'deep_extractor',
    recycler: 'recycler',
    farm: 'farm',
    truck_station: 'truck_station',
    depot: 'depot',
    wood_power: 'wood_power',
    coal_power: 'coal_power',
    nuclear_plant: 'nuclear_plant',
    solar_panel: 'solar_panel',
    steel_mill: 'steel_mill',
    refinery: 'refinery',
    biofuel_plant: 'biofuel_plant',
    ammo_plant: 'ammo_plant',
    outpost: 'outpost',
  };

  const computeStarterCashCents = (city: City, sector: AssetSector, units: number): number => {
    const def = SECTOR_DEFS[sector];
    const wageRate =
      city.owner < 0
        ? DEFAULT_PRIVATE_WAGE_CENTS_PER_1K_WORKERS
        : Math.max(DEFAULT_WAGE_CENTS_PER_1K_WORKERS, Math.round((city.policy?.publicWage ?? 10) * 100));
    const starterWages = Math.round((units * def.workersPerUnit * wageRate) / 1000);
    const starterUpkeep = Math.round(units * def.upkeepCentsPerUnit);
    // Seed a 2-turn working buffer so newly generated assets don't immediately hit a loss/downsize on turn 1.
    return Math.max(200, (starterWages + starterUpkeep) * Math.max(2, TARGET_WORKING_BUFFER_TURNS));
  };

  for (const city of state.cities) {
    ensureCityMarketPricesCents(city);
    const isNeutral = city.owner < 0;

    // Seed urban city assets from city.buildings counts using SECTOR_DEFS.starterUnits
    for (const [bKey, count] of Object.entries(city.buildings ?? {})) {
      const cnt = Math.max(0, Math.trunc(count ?? 0));
      if (cnt <= 0) continue;
      const sector = cityBuildingToSector[bKey];
      if (!sector) continue;
      const baseStarter = SECTOR_DEFS[sector].starterUnits;
      const units = Math.min(MAX_ASSET_UNITS, cnt * baseStarter);
      const bookVal = expansionRangeCostCents(sector, 0, units, 1);
      const equity: EquityMap = isNeutral
        ? {
            state: 0,
            privatePool: Math.round(bookVal * 0.7),
            citizens: bookVal - Math.round(bookVal * 0.7),
          }
        : {
            state: Math.round(bookVal * 0.75),
            privatePool: Math.round(bookVal * 0.15),
            citizens: bookVal - Math.round(bookVal * 0.75) - Math.round(bookVal * 0.15),
          };
      createPropertyAsset(state, {
        cityId: city.id,
        hexId: null,
        sector,
        units,
        hardCap: null,
        equityCents: equity,
        cashCents: computeStarterCashCents(city, sector, units),
      });
    }

    // Seed hex assets belonging to this city's region
    for (const tile of state.tiles) {
      if (tile.regionCityId !== city.id && !(tile.x === city.x && tile.y === city.y)) continue;
      for (const b of tile.buildings ?? []) {
        const sector = hexBuildingToSector[b.type];
        if (!sector) continue;
        const ev = evaluateAssetSite(state, city, sector, tile, riverSet, b.resource);
        const baseStarter = SECTOR_DEFS[sector].starterUnits;
        const units = Math.min(ev.hardCap ?? MAX_ASSET_UNITS, Math.max(baseStarter, (b.level ?? 1) * baseStarter));
        const bookVal = expansionRangeCostCents(sector, 0, units, ev.reserveRatio);
        const isPriv = isNeutral || b.ownership === 'private';
        const equity: EquityMap = isPriv
          ? {
              state: 0,
              privatePool: Math.round(bookVal * 0.8),
              citizens: bookVal - Math.round(bookVal * 0.8),
            }
          : {
              state: Math.round(bookVal * 0.7),
              privatePool: Math.round(bookVal * 0.2),
              citizens: bookVal - Math.round(bookVal * 0.7) - Math.round(bookVal * 0.2),
            };
        createPropertyAsset(state, {
          cityId: city.id,
          hexId: hexKey(tile.x, tile.y),
          sector,
          units,
          hardCap: ev.hardCap,
          equityCents: equity,
          cashCents: computeStarterCashCents(city, sector, units),
          resource: b.resource,
        });
      }
    }

    // Bootstrap critical starter sectors for player and AI capitals (not just neutrals)
    if (!isNeutral && city.isCapital) {
      const cityAssetsNow = () => state.assets.filter((a) => a.cityId === city.id && a.units > 0);
      const hasSectorNow = (s: AssetSector) => cityAssetsNow().some((a) => a.sector === s);
      const seedCapitalAsset = (
        sector: AssetSector,
        tile: HexTile | null,
        unitsOverride?: number,
        privOwned = false
      ) => {
        const def = SECTOR_DEFS[sector];
        const ev = evaluateAssetSite(state, city, sector, def.isUrban ? null : tile, riverSet);
        if (!ev.valid) return null;
        const units = Math.min(
          ev.hardCap ?? MAX_ASSET_UNITS,
          Math.max(def.starterUnits, Math.trunc(unitsOverride ?? def.starterUnits))
        );
        const bookVal = expansionRangeCostCents(sector, 0, units, ev.reserveRatio);
        const equity: EquityMap = privOwned
          ? {
              state: 0,
              privatePool: Math.round(bookVal * 0.8),
              citizens: bookVal - Math.round(bookVal * 0.8),
            }
          : {
              state: Math.round(bookVal * 0.7),
              privatePool: Math.round(bookVal * 0.2),
              citizens: bookVal - Math.round(bookVal * 0.7) - Math.round(bookVal * 0.2),
            };
        return createPropertyAsset(state, {
          cityId: city.id,
          hexId: def.isUrban || !tile ? null : hexKey(tile.x, tile.y),
          sector,
          units,
          hardCap: ev.hardCap,
          equityCents: equity,
          cashCents: computeStarterCashCents(city, sector, units),
        });
      };

      const cityTile = state.tiles[city.y * state.width + city.x];
      const cityOnRiver = tileHasRiver(riverSet, city.x, city.y, state.width, state.height);

      // Ensure truck_station exists on the capital hex and starter fuel covers its operation.
      if (cityTile && !hasSectorNow('truck_station')) {
        seedCapitalAsset('truck_station', cityTile, undefined, false);
      }
      if (getStockpilePhysicalValue(city.publicStock, 'fuel') < 60) {
        addStockpilePhysicalValue(
          city.publicStock,
          'fuel',
          60 - getStockpilePhysicalValue(city.publicStock, 'fuel')
        );
      }

      // 1. Water extractor if the capital is not on a river.
      if (
        !cityOnRiver &&
        !hasSectorNow('water') &&
        !hasSectorNow('glacier_water') &&
        !hasSectorNow('wind_water')
      ) {
        const waterNeed = (city.pop / 1000) * 1.0 * 1.25;
        const glacier = findCandidateHexForSector(state, city, 'glacier_water');
        const pump = findCandidateHexForSector(state, city, 'water');
        if (glacier) {
          const ev = evaluateAssetSite(state, city, 'glacier_water', glacier.tile, riverSet);
          const u = ev.outputPerUnit > 0 ? Math.ceil(waterNeed / ev.outputPerUnit) : undefined;
          seedCapitalAsset('glacier_water', glacier.tile, u, true);
        } else if (pump) {
          const ev = evaluateAssetSite(state, city, 'water', pump.tile, riverSet);
          const u = ev.outputPerUnit > 0 ? Math.ceil(waterNeed / ev.outputPerUnit) : undefined;
          seedCapitalAsset('water', pump.tile, u, true);
        } else if (cityTile) {
          const ev = evaluateAssetSite(state, city, 'wind_water', cityTile, riverSet);
          const u = ev.outputPerUnit > 0 ? Math.ceil(waterNeed / ev.outputPerUnit) : undefined;
          seedCapitalAsset('wind_water', cityTile, u, true);
        }
      }

      // 2. Ensure food production has a healthy buffer (at least 1.35x baseline need, not bare minimum).
      const foodNeed = (city.pop / 1000) * 2.0 * 1.35;
      const calcFoodProd = () =>
        cityAssetsNow()
          .filter((a) => a.sector === 'farm')
          .reduce((sum, a) => {
            const t = getTileByHexId(state, a.hexId);
            const ev = evaluateAssetSite(state, city, 'farm', t ?? null, riverSet);
            return sum + a.units * ev.outputPerUnit;
          }, 0);

      let estFood = calcFoodProd();
      let guard = 0;
      while (estFood < foodNeed && guard++ < 4) {
        const existingFarm = cityAssetsNow().find(
          (a) => a.sector === 'farm' && a.units < (a.hardCap ?? MAX_ASSET_UNITS)
        );
        if (existingFarm) {
          const t = getTileByHexId(state, existingFarm.hexId);
          const ev = evaluateAssetSite(state, city, 'farm', t ?? null, riverSet);
          const deficit = foodNeed - estFood;
          const addU = ev.outputPerUnit > 0 ? Math.max(5, Math.ceil(deficit / ev.outputPerUnit)) : 5;
          const cap = existingFarm.hardCap ?? MAX_ASSET_UNITS;
          const previousUnits = existingFarm.units;
          const nextUnits = Math.min(cap, previousUnits + addU);
          const addedUnits = nextUnits - previousUnits;
          if (addedUnits > 0) {
            const addedBookValue = expansionRangeCostCents(
              'farm',
              previousUnits,
              addedUnits,
              getReserveRatioForAsset(state, existingFarm)
            );
            const addedEquity = splitProportionalCents(addedBookValue, existingFarm.equityCents);
            existingFarm.equityCents.state += addedEquity.state;
            existingFarm.equityCents.privatePool += addedEquity.privatePool;
            existingFarm.equityCents.citizens += addedEquity.citizens;
          }
          existingFarm.units = nextUnits;
          existingFarm.cashCents = Math.max(
            existingFarm.cashCents,
            computeStarterCashCents(city, 'farm', existingFarm.units)
          );
          estFood = calcFoodProd();
        } else {
          const newFarmHex = findCandidateHexForSector(state, city, 'farm');
          if (!newFarmHex) break;
          const ev = evaluateAssetSite(state, city, 'farm', newFarmHex.tile, riverSet);
          const u = ev.outputPerUnit > 0 ? Math.ceil((foodNeed - estFood) / ev.outputPerUnit) : undefined;
          seedCapitalAsset('farm', newFarmHex.tile, u, true);
          estFood = calcFoodProd();
        }
      }

      // 3. Basic extractors for nearby owned deposits (iron, coal, oil).
      for (const depSector of ['iron', 'coal', 'oil'] as AssetSector[]) {
        if (hasSectorNow(depSector)) continue;
        const found = findCandidateHexForSector(state, city, depSector);
        if (found) {
          seedCapitalAsset(depSector, found.tile, undefined, false);
        }
      }

      // 4. Refinery if oil extractor exists nearby (so fuel chain works out of the box).
      if (hasSectorNow('oil') && !hasSectorNow('refinery')) {
        seedCapitalAsset('refinery', null, undefined, false);
      }
    }
  }

  syncDisplayCreditsFromCents(state);
}

export { ASSET_SECTOR_LIST, totalEquityCents };
