import {
  BASE_CITY_HOUSING_CAP,
  BASE_PRIVATE_WAGE,
  CITY_BUILDING_DEFS,
  CITY_BUILDING_TO_SECTOR,
  CIV_TIER_META,
  CUMULATIVE_HEX_LEVEL_MULT,
  DEEP_EXTRACTOR_YIELD,
  DERIVED_RESOURCE_LIST,
  DIFFICULTY_ENERGY_MULT,
  DIFFICULTY_MULT,
  ENERGY_TARIFF_PRICE,
  HEX_BUILDING_DEFS,
  HEX_BUILDING_TO_SECTOR,
  HEX_LEVEL_OUTPUT_MULT,
  HEX_UPGRADE_COST_MULT,
  HEX_UPGRADE_TURNS,
  LOGISTICS_TARIFF_PRICE,
  PHYSICAL_DERIVED_LIST,
  PHYSICAL_RESOURCE_KEYS,
  PRICE_HISTORY_LIMIT,
  PRIVATE_POOL_BUILD_COST,
  RAW_RESOURCE_LIST,
  RAW_RESOURCE_META,
  RESEARCH_ENABLED,
  RICHNESS_MULT,
  STARTING_STATE_GOODS_RESERVE,
  TERRAIN_FERTILITY,
  TERRAIN_MOVE_COST,
  VILLAGE_DEMAND_PER_1K,
  VILLAGE_TRADE_PRICE_MULT,
  WORKERS_PER_CITY_BUILDING,
  WORKFORCE_PARTICIPATION,
  addResourceCosts,
  addStockpilePhysicalValue,
  computeNextCityResourcePrice,
  createDefaultStateAutoInvestConfig,
  ensureCityMarketPrices,
  DEFAULT_SPOILAGE_MULTIPLIER,
  computeRuinsHousingCapacityBonus,
  getBaseResourceSpoilageRate,
  getCityBuildingRate,
  getCityMarketPriceCents,
  getCityPhysicalMarketPrice,
  getCityResourceMarketPrice,
  getCityServicePrice,
  getHalfResourceCost,
  getHexBuildingInvestedCost,
  getHexBuildingRate,
  getHexBuildingWorkers,
  getHexLevelOutputMult,
  getHexUpgradeTurns,
  getMaterialBuildSpec,
  getPhysicalResourceCategory,
  getPhysicalResourceName,
  getResourceMarketPrice,
  getRoadBuildSpec,
  getStockpilePhysicalValue,
  makeEmptyStockpile,
  multiplyResourceCost,
} from './constants';
import {
  findRoadPath,
  getNeighbors,
  getRoadEdgeTier,
  hasAnyRoadEdge,
  hexDistance,
  hexKey,
  applyRoadEdgeDelta,
  setRoadEdgeTier,
  tileHasRiver,
  tileHasSeaNeighbor,
} from './hexMath';
import {
  addResourceToCityWarehouse,
  computeFactionLogistics,
  createEmptyCityLogisticsStats,
  ensureCityStocks,
  extractPhysicalCostMap,
  findAutoRoadPlan,
  findLogisticsRoute,
  getCityInboundInTransit,
  getCityPrivateCapacity,
  getCityPublicCapacity,
  getShipmentCapacityWeight,
  reclaimTerritory,
  recordCityMarketTrade,
  assignRegions,
  runAutomaticCityOrders,
  syncFactionStockpilesFromCities,
} from './logistics';
import {
  captureCityWallets,
  buildMonetaryAuditSnapshotFromSummaries,
  captureFactionWallets,
  createTurnAuditSink,
  finalizeNeutralCityTurnAudit,
  isDebugLogEnabled,
  type MonetaryAuditSnapshot,
  type NeutralArmyAuditEvent,
  type TurnAuditSink,
} from './debugLog';
import type {
  AutoTradeRule,
  BuildMaterial,
  City,
  CityBuildingType,
  CivTier,
  DerivedResourceType,
  EconomyBreakdown,
  FactionStockpile,
  GameState,
  HexBuilding,
  HexBuildingLevel,
  HexBuildingType,
  HexConstructionProject,
  HexTile,
  HexUpgradeLevel,
  LogisticsSnapshot,
  MoneyFlowStage,
  OwnerKey,
  PhysicalResourceKey,
  QoLBreakdown,
  RawResourceType,
  RegionEconomySnapshot,
  ResourceCost,
  ResourceFlowDetail,
  ResourceFlowSubDetail,
  RoadTier,
  RuinsDeposit,
  SocialClassKey,
  TradableResourceKey,
  Village,
} from './types';

import { getUnitModel } from './design';
import {
  getClassWageRateCents,
  getPublicClassWageRateCents,
  hasCitySectorWageGap,
  isPublicWageMarket,
  splitBuilderWageCents,
} from './wages';
import { applyReserveFoodStarvation, getReservesFoodUpkeep } from './reserves';
import { advanceNeutralCityArmies } from './neutralArmies';
import {
  applyCityPopDelta,
  ensureCityClasses,
  ensureStateMoneyCents,
  fromCents,
  getWalletBalanceCents,
  privateEquityCents,
  splitProportionalCents as splitWalletCents,
  syncDisplayCreditsFromCents,
  toCents,
  transfer,
  walletRefKey,
  withMoneyTransferStage,
  type WalletRef,
} from './money';
import {
  OWNER_STOCK_ORDER,
  PRIVATE_OWNER_ORDER,
  addWarehouseQty,
  calcCostCents,
  consumeStock,
  ensureCityWarehouse,
  fromStockUnits,
  getLiveOwnerKeys,
  getOwnerRevenueWallet,
  getStockView,
  getWarehouseQty,
  getWarehouseTotal,
  getWarehouseTotalUnits,
  payFromLivePrivatePools,
  sinkStock,
  takeStockFromLiveKeys,
  toStockUnits,
  tradeStockAtomic,
} from './warehouse';
import {
  computePublicOffer,
  formatAssetSectorFlowTokens,
  getCityHousingPopCap,
  getCityTradableStock,
  runFactionPropertyEconomyTurn,
  runNeutralPropertyEconomyTurn,
  seedInitialAssetsFromWorld,
} from './propertyEconomy';
import {
  computeCitySecurityBreakdown,
  isCityFoodOrWaterDeficit,
} from './security';

function emptyRaw(): Record<RawResourceType, number> {
  return {
    iron: 0,
    water: 0,
    coal: 0,
    oil: 0,
    rare: 0,
    uranium: 0,
  };
}

function emptyDerived(): Record<DerivedResourceType, number> {
  return {
    food: 0,
    fuel: 0,
    steel: 0,
    goods: 0,
    ammo: 0,
    hitech: 0,
    credits: 0,
  };
}

export function getVillageTradePartnerMap(state: GameState, includeNeutral = false): Map<string, City> {
  const result = new Map<string, City>();
  const ownedCities = state.cities.filter((c) => c.owner >= 0 || (includeNeutral && c.owner === -1));
  if (ownedCities.length === 0 || state.villages.length === 0) return result;

  for (const v of state.villages) {
    const tile = state.tiles[v.y * state.width + v.x];
    if (!tile) continue;
    const hasRoadNear =
      hasAnyRoadEdge(state.roadEdges, v.x, v.y, state.width, state.height) ||
      getNeighbors(v.x, v.y, state.width, state.height).some(([nx, ny]) =>
        hasAnyRoadEdge(state.roadEdges, nx, ny, state.width, state.height)
      );
    const maxDist = hasRoadNear ? 14 : 9;

    let bestCity: City | null = null;
    let bestScore = Infinity;

    for (const c of ownedCities) {
      if (c.owner !== tile.owner) continue;
      if (c.owner < 0 && tile.regionCityId !== c.id) continue;
      const dist = hexDistance(v.x, v.y, c.x, c.y, state.width);
      if (dist > maxDist) continue;
      const score = dist;
      if (
        score < bestScore ||
        (score === bestScore &&
          bestCity &&
          (c.pop > bestCity.pop || (c.pop === bestCity.pop && c.id < bestCity.id)))
      ) {
        bestScore = score;
        bestCity = c;
      }
    }

    if (bestCity) {
      result.set(v.id, bestCity);
    }
  }

  return result;
}

export function createStarterStockpile(): FactionStockpile {
  return {
    raw: {
      iron: 0,
      water: 160,
      coal: 0,
      oil: 0,
      rare: 0,
      uranium: 0,
    },
    derived: {
      food: 240,
      fuel: 100,
      steel: 140,
      goods: STARTING_STATE_GOODS_RESERVE,
      ammo: 80,
      hitech: 0,
      credits: 500,
    },
  };
}

export function createEmptyPrivateStockpile(): FactionStockpile {
  return {
    raw: emptyRaw(),
    derived: emptyDerived(),
  };
}

export function getPrivateStockpile(state: GameState, faction: number): FactionStockpile {
  return state.privateStockpiles?.[faction] ?? createEmptyPrivateStockpile();
}

/** Global spoilage multiplier hook (default 1.0; future research may scale or disable it). */
export function getSpoilageMultiplier(state: Pick<GameState, 'spoilageMultiplier'>): number {
  const raw = state.spoilageMultiplier;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_SPOILAGE_MULTIPLIER;
  return Math.max(0, raw);
}

/**
 * Spoil private and public city warehouse stock once per turn as a pure physical sink.
 * No money wallets or transfer ledger entries are touched (money drift stays 0).
 */
export function applyCityResourceSpoilage(state: GameState, city: City): number {
  ensureCityWarehouse(city);
  const mult = getSpoilageMultiplier(state);
  if (mult <= 0) return 0;
  const liveKeys = getLiveOwnerKeys(city, { includeState: city.owner >= 0, state });
  if (liveKeys.length === 0) return 0;
  let totalSpoiledUnits = 0;
  for (const resource of PHYSICAL_RESOURCE_KEYS) {
    const baseRate = getBaseResourceSpoilageRate(resource);
    const rate = baseRate * mult;
    if (rate <= 0) continue;
    for (const ownerKey of OWNER_STOCK_ORDER) {
      if (!liveKeys.includes(ownerKey)) continue;
      const qtyUnits = getWarehouseQty(city, resource, ownerKey);
      if (qtyUnits <= 0) continue;
      const spoilUnits = Math.min(qtyUnits, Math.floor(qtyUnits * rate));
      if (spoilUnits <= 0) continue;
      const sunk = sinkStock(
        state,
        city,
        ownerKey,
        resource,
        spoilUnits,
        `spoilage:${resource}:${ownerKey}`
      );
      totalSpoiledUnits += sunk;
    }
  }
  return fromStockUnits(totalSpoiledUnits);
}

/** Apply one turn of physical spoilage to all cities owned by `faction`. */
export function applyFactionResourceSpoilage(state: GameState, faction: number): number {
  let totalSpoiled = 0;
  for (const city of state.cities) {
    if (city.owner !== faction) continue;
    totalSpoiled += applyCityResourceSpoilage(state, city);
  }
  return totalSpoiled;
}

function getLivePrivateKeysForCity(city: City, state: Pick<GameState, 'assets'>): SocialClassKey[] {
  return PRIVATE_OWNER_ORDER.filter(
    (k): k is SocialClassKey => getLiveOwnerKeys(city, { includeState: false, state }).includes(k)
  );
}

export function getCityLivePrivatePoolTotalCents(state: GameState, city: City): number {
  let total = 0;
  for (const k of getLivePrivateKeysForCity(city, state)) {
    total += Math.max(0, Math.trunc(getWalletBalanceCents(state, { kind: 'investPool', cityId: city.id, classKey: k })));
  }
  return total;
}

/** Distribute a receipt across live private investPools (proportional to balances, equal if all zero). */
export function payToLivePrivatePools(
  state: GameState,
  from: WalletRef,
  city: City,
  amountCents: number,
  reason: string,
  ledger?: GameState['lastTransferLedger']
): number {
  const amount = Math.max(0, Math.trunc(amountCents));
  if (amount <= 0) return 0;
  const keys = getLivePrivateKeysForCity(city, state);
  if (keys.length === 0) return 0;
  const weights: Record<OwnerKey, number> = { state: 0, workers: 0, specialists: 0, elites: 0 };
  for (const k of keys) {
    weights[k] = Math.max(0, Math.trunc(getWalletBalanceCents(state, { kind: 'investPool', cityId: city.id, classKey: k })));
  }
  const split = splitWalletCents(amount, weights, {
    order: keys,
    fallbackOrder: keys,
  });
  let paid = 0;
  for (const k of keys) {
    const share = split[k];
    if (share <= 0) continue;
    const to: WalletRef = { kind: 'investPool', cityId: city.id, classKey: k };
    if (walletRefKey(from) === walletRefKey(to)) {
      paid += share;
      continue;
    }
    paid += transfer(state, from, to, share, `${reason}:${k}`, { capToAvailable: true, ledger });
  }
  return paid;
}

export function isAutoProcureEnabled(state: GameState, faction: number): boolean {
  return state.autoProcurePrivate?.[faction] ?? true;
}

export function isAutoProcureEnergyEnabled(state: GameState, faction: number): boolean {
  return state.autoProcureEnergy?.[faction] ?? true;
}

export function isAutoProcureLogisticsEnabled(state: GameState, faction: number): boolean {
  return state.autoProcureLogistics?.[faction] ?? true;
}

export function getAutoTradeRules(
  state: GameState,
  faction: number
): Partial<Record<TradableResourceKey, AutoTradeRule>> {
  return state.autoTradeRules?.[faction] ?? {};
}

export interface ProcurementResolution {
  affordable: boolean;
  stateCost: ResourceCost;
  privateCost: ResourceCost;
  procurementCredits: number;
  totalStateCredits: number;
}

export function resolveCostWithProcurement(
  stateStockpile: FactionStockpile,
  privateStockpile: FactionStockpile | undefined,
  cost: ResourceCost,
  autoProcure = true,
  pricingCity?: Pick<City, 'marketPrices'> | null
): ProcurementResolution {
  const stateRaw: Partial<Record<RawResourceType, number>> = {};
  const privRaw: Partial<Record<RawResourceType, number>> = {};
  const stateDerived: Partial<Record<DerivedResourceType, number>> = {};
  const privDerived: Partial<Record<DerivedResourceType, number>> = {};
  let procurementCredits = 0;
  let feasible = true;

  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      const need = v ?? 0;
      if (need <= 0) continue;
      const key = k as RawResourceType;
      const haveState = Math.max(0, stateStockpile.raw[key]);
      const fromState = Math.min(need, haveState);
      const shortfall = need - fromState;
      if (fromState > 0) stateRaw[key] = fromState;
      if (shortfall > 0) {
        if (!autoProcure || !privateStockpile) {
          feasible = false;
        } else {
          const havePriv = Math.max(0, privateStockpile.raw[key]);
          if (havePriv + 1e-6 < shortfall) {
            feasible = false;
          } else {
            privRaw[key] = shortfall;
            procurementCredits += shortfall * getCityResourceMarketPrice(pricingCity, 'raw', key);
          }
        }
      }
    }
  }

  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      const need = v ?? 0;
      if (need <= 0 || k === 'credits') continue;
      const key = k as Exclude<DerivedResourceType, 'credits'>;
      const haveState = Math.max(0, stateStockpile.derived[key]);
      const fromState = Math.min(need, haveState);
      const shortfall = need - fromState;
      if (fromState > 0) stateDerived[key] = fromState;
      if (shortfall > 0) {
        if (!autoProcure || !privateStockpile) {
          feasible = false;
        } else {
          const havePriv = Math.max(0, privateStockpile.derived[key]);
          if (havePriv + 1e-6 < shortfall) {
            feasible = false;
          } else {
            privDerived[key] = shortfall;
            procurementCredits += shortfall * getCityResourceMarketPrice(pricingCity, 'derived', key);
          }
        }
      }
    }
  }

  procurementCredits = Number(procurementCredits.toFixed(1));
  const baseCredits = cost.derived?.credits ?? 0;
  const totalStateCredits = Number((baseCredits + procurementCredits).toFixed(1));
  if (totalStateCredits > 0) {
    stateDerived.credits = totalStateCredits;
  }
  if (stateStockpile.derived.credits + 1e-6 < totalStateCredits) {
    feasible = false;
  }

  return {
    affordable: feasible,
    stateCost: {
      raw: Object.keys(stateRaw).length > 0 ? stateRaw : undefined,
      derived: Object.keys(stateDerived).length > 0 ? stateDerived : undefined,
    },
    privateCost: {
      raw: Object.keys(privRaw).length > 0 ? privRaw : undefined,
      derived: Object.keys(privDerived).length > 0 ? privDerived : undefined,
    },
    procurementCredits,
    totalStateCredits,
  };
}

export function ruinsTotal(ruins: RuinsDeposit | null): number {
  if (!ruins) return 0;
  return Number(
    (
      (ruins.credits ?? 0) +
      (ruins.steel ?? 0) +
      (ruins.iron ?? 0) +
      (ruins.fuel ?? 0) +
      (ruins.rare ?? 0) +
      (ruins.water ?? 0) +
      (ruins.food ?? 0) +
      (ruins.hitech ?? 0)
    ).toFixed(1)
  );
}

export function canAffordCost(stockpile: FactionStockpile, cost: ResourceCost): boolean {
  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      if ((v ?? 0) > stockpile.raw[k as RawResourceType]) return false;
    }
  }
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      if ((v ?? 0) > stockpile.derived[k as DerivedResourceType]) return false;
    }
  }
  return true;
}

export function deductCost(stockpile: FactionStockpile, cost: ResourceCost): void {
  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      stockpile.raw[k as RawResourceType] -= v ?? 0;
    }
  }
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      stockpile.derived[k as DerivedResourceType] -= v ?? 0;
    }
  }
}

export function refundCost(stockpile: FactionStockpile, cost: ResourceCost): void {
  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      const key = k as RawResourceType;
      stockpile.raw[key] = Number((stockpile.raw[key] + (v ?? 0)).toFixed(1));
    }
  }
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      const key = k as DerivedResourceType;
      stockpile.derived[key] = Number((stockpile.derived[key] + (v ?? 0)).toFixed(1));
    }
  }
}

export function computeCostMaterialWeight(cost: ResourceCost): number {
  let total = 0;
  if (cost.raw) {
    for (const v of Object.values(cost.raw)) total += v ?? 0;
  }
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      if (k !== 'credits') total += v ?? 0;
    }
  }
  return Math.max(4, Math.round(total / 10));
}

export interface ResolvedBuildOption {
  material: BuildMaterial;
  autoSwitched: boolean;
  buildTurns: number;
  buildingCost: ResourceCost;
  totalCost: ResourceCost;
  affordable: boolean;
  procurementCredits: number;
}

export function resolveBuildingMaterial(
  stockpile: FactionStockpile,
  def: { buildTurns: number; cost: ResourceCost },
  _preferredMaterial: BuildMaterial,
  extraCost: ResourceCost = {},
  privateStockpile?: FactionStockpile,
  autoProcure = true
): ResolvedBuildOption {
  const spec = getMaterialBuildSpec(def, 'steel');
  const totalCost = addResourceCosts(spec.cost, extraCost);
  const proc = resolveCostWithProcurement(stockpile, privateStockpile, totalCost, autoProcure);
  return {
    material: 'steel',
    autoSwitched: false,
    buildTurns: spec.buildTurns,
    buildingCost: spec.cost,
    totalCost,
    affordable: proc.affordable,
    procurementCredits: proc.procurementCredits,
  };
}

export interface ResolvedHexBuildOption extends ResolvedBuildOption {
  roadPlan: ReturnType<typeof findAutoRoadPlan>;
}

export function resolveHexBuildWithRoad(
  state: GameState,
  tile: HexTile,
  def: { buildTurns: number; cost: ResourceCost },
  _preferredMaterial: BuildMaterial,
  faction: number
): ResolvedHexBuildOption {
  const stockpile = state.stockpiles[faction];
  const privStock = getPrivateStockpile(state, faction);
  const autoProcure = isAutoProcureEnabled(state, faction);
  const roadPlan =
    tile.owner === faction &&
    !state.cities.some((c) => c.x === tile.x && c.y === tile.y) &&
    TERRAIN_MOVE_COST[tile.terrain] < 9
      ? findAutoRoadPlan(state, tile.x, tile.y, faction, 'steel')
      : { pathTiles: [], neededTiles: [], cost: {} };
  const spec = getMaterialBuildSpec(def, 'steel');
  const totalCost = addResourceCosts(spec.cost, roadPlan.cost);
  const proc = resolveCostWithProcurement(stockpile, privStock, totalCost, autoProcure);
  return {
    material: 'steel',
    autoSwitched: false,
    buildTurns: spec.buildTurns,
    buildingCost: spec.cost,
    totalCost,
    affordable: proc.affordable,
    procurementCredits: proc.procurementCredits,
    roadPlan,
  };
}

export interface ResolvedRoadOption {
  material: BuildMaterial;
  autoSwitched: boolean;
  buildTurns: number;
  cost: ResourceCost;
  affordable: boolean;
  procurementCredits: number;
}

export function resolveRoadMaterial(
  stockpile: FactionStockpile,
  tier: RoadTier,
  _preferredMaterial: BuildMaterial,
  privateStockpile?: FactionStockpile,
  autoProcure = true,
  wageMult = 1
): ResolvedRoadOption {
  const spec = getRoadBuildSpec(tier, 'steel', wageMult);
  const proc = resolveCostWithProcurement(stockpile, privateStockpile, spec.cost, autoProcure);
  return { material: 'steel', autoSwitched: false, buildTurns: spec.buildTurns, cost: spec.cost,
    affordable: proc.affordable, procurementCredits: proc.procurementCredits };
}
export function resolveUpgradeMaterial(
  stockpile: FactionStockpile,
  type: HexBuildingType,
  currentLevel: HexBuildingLevel,
  preferredMaterial: BuildMaterial,
  privateStockpile?: FactionStockpile,
  autoProcure = true
): ResolvedBuildOption | null {
  const targetLevel = (currentLevel + 1) as HexUpgradeLevel;
  const upgradeMult = HEX_UPGRADE_COST_MULT[targetLevel];
  if (!upgradeMult) return null;
  const baseDef = HEX_BUILDING_DEFS[type];
  const scaledDef = {
    buildTurns: HEX_UPGRADE_TURNS[targetLevel],
    cost: multiplyResourceCost(baseDef.cost, upgradeMult),
  };
  return resolveBuildingMaterial(
    stockpile,
    scaledDef,
    preferredMaterial,
    {},
    privateStockpile,
    autoProcure
  );
}



export function getActiveCityBuildings(city: City, type: City['construction'] extends infer _ ? keyof City['buildings'] : never): number {
  const total = city.buildings[type] ?? 0;
  const paused = city.pausedBuildings?.[type] ?? 0;
  const activeCount = Math.max(0, total - paused);
  return Number((activeCount * getCityBuildingRate(city, type)).toFixed(2));
}

export function getCityPopCap(city: City, ruinsRemaining = 0): number {
  return Math.round(
    BASE_CITY_HOUSING_CAP +
      getActiveCityBuildings(city, 'housing') * 5000 +
      computeRuinsHousingCapacityBonus(ruinsRemaining)
  );
}

export function formatPop(n: number): string {
  return Math.round(n).toLocaleString('ru-RU');
}

export function computeCityCivTier(city: City): CivTier {
  const b = city.buildings;
  // Civilization tier reflects built infrastructure, not a moving
  // population denominator: demographic growth alone must never demote a city.
  const total =
    b.housing +
    b.hospital +
    b.security_hq +
    b.entertainment_hub +
    b.city_logistics +
    (b.warehouse ?? 0) +
    b.hitech_fab +
    (b.consumer_goods_factory ?? 0);
  const socialDistinct =
    (b.hospital > 0 ? 1 : 0) +
    (b.security_hq > 0 ? 1 : 0) +
    (b.entertainment_hub > 0 ? 1 : 0);

  const meetsTier = (tier: CivTier, thresholdScale: number): boolean => {
    if (tier === 3) return total >= 9 * thresholdScale && b.hitech_fab >= 1 && socialDistinct === 3;
    if (tier === 2) return total >= 6 * thresholdScale && socialDistinct >= 2;
    if (tier === 1) return total >= 4 * thresholdScale && socialDistinct >= 1;
    return true;
  };

  let calculatedTier: CivTier = 0;
  if (meetsTier(3, 1)) calculatedTier = 3;
  else if (meetsTier(2, 1)) calculatedTier = 2;
  else if (meetsTier(1, 1)) calculatedTier = 1;

  // Descend one tier at a time. This preserves the highest intermediate
  // tier whose requirements still hold with the 15% demotion buffer.
  const previousTier = city.civTier ?? 0;
  for (let tier = previousTier; tier > calculatedTier; tier = (tier - 1) as CivTier) {
    if (meetsTier(tier, 0.85)) return tier;
  }
  return calculatedTier;
}

export function isBuildingUnlocked(
  state: GameState,
  faction: number,
  type: HexBuildingType
): boolean {
  const lock = HEX_BUILDING_DEFS[type].techLock;
  if (!lock || !RESEARCH_ENABLED) return true;
  return state.research?.[faction]?.includes(lock) ?? false;
}

export function getWaterPumpSource(
  state: GameState,
  tile: HexTile,
  riverSet?: Set<string>,
  level = 1
): 'aquifer' | 'river' | 'sea' | null {
  const rSet = riverSet ?? new Set(state.riverEdges);
  const hasRiver = tileHasRiver(rSet, tile.x, tile.y, state.width, state.height);
  const hasSea = tileHasSeaNeighbor(state.tiles, tile.x, tile.y, state.width, state.height);
  const hasAquifer = tile.deposit?.type === 'water' && tile.deposit.reserves > 0;
  if (hasAquifer && tile.deposit) {
    if (!hasRiver && !hasSea) return 'aquifer';
    const levelMult = getHexLevelOutputMult(Math.max(1, Math.round(level)) as HexBuildingLevel);
    const surfaceOut = HEX_BUILDING_DEFS.water_pump.baseOutput * levelMult;
    const aquiferOut = Math.min(
      tile.deposit.reserves,
      surfaceOut * RICHNESS_MULT[tile.deposit.richness] * DIFFICULTY_MULT[tile.deposit.difficulty]
    );
    if (aquiferOut > surfaceOut) return 'aquifer';
  }
  if (hasRiver) return 'river';
  if (hasSea) return 'sea';
  return hasAquifer ? 'aquifer' : null;
}

interface RegionLaborAllocation {
  availableWorkers: number;
  publicJobsNeeded: number;
  privateJobsNeeded: number;
  publicWorkers: number;
  privateWorkers: number;
  unemployed: number;
  openJobs: number;
  publicWorkforceRatio: number;
  privateWorkforceRatio: number;
  privateWage: number;
  maxAffordablePrivateWage: number;
  laborCompetition: boolean;
}

function allocateCompetitiveWorkers(
  availableWorkers: number,
  publicJobsNeeded: number,
  privateJobsNeeded: number,
  publicWage: number,
  privateWage: number
): { publicWorkers: number; privateWorkers: number } {
  const totalNeeded = publicJobsNeeded + privateJobsNeeded;
  if (totalNeeded <= 0) return { publicWorkers: 0, privateWorkers: 0 };
  if (privateJobsNeeded > 0 && privateWage <= 0) {
    // Unfunded private jobs cannot claim workers as if they were paid.
    return {
      publicWorkers: Math.min(availableWorkers, publicJobsNeeded),
      privateWorkers: 0,
    };
  }
  if (totalNeeded <= availableWorkers) {
    return { publicWorkers: publicJobsNeeded, privateWorkers: privateJobsNeeded };
  }
  if (privateJobsNeeded <= 0) {
    return {
      publicWorkers: Math.min(availableWorkers, publicJobsNeeded),
      privateWorkers: 0,
    };
  }
  if (publicJobsNeeded <= 0 || publicWage <= 0) {
    const priv = Math.min(availableWorkers, privateJobsNeeded);
    return {
      publicWorkers: Math.min(availableWorkers - priv, publicJobsNeeded),
      privateWorkers: priv,
    };
  }

  const pubPower = Math.pow(Math.max(1, publicWage), 3) * publicJobsNeeded;
  const privPower = Math.pow(Math.max(0.5, privateWage), 3) * privateJobsNeeded;
  const sumPower = Math.max(1e-6, pubPower + privPower);

  let pub = Math.round(availableWorkers * (pubPower / sumPower));
  let priv = availableWorkers - pub;
  if (pub > publicJobsNeeded) {
    priv += pub - publicJobsNeeded;
    pub = publicJobsNeeded;
  }
  if (priv > privateJobsNeeded) {
    pub += priv - privateJobsNeeded;
    priv = privateJobsNeeded;
  }
  pub = Math.min(publicJobsNeeded, Math.max(0, pub));
  priv = Math.min(privateJobsNeeded, Math.max(0, availableWorkers - pub));
  return { publicWorkers: pub, privateWorkers: priv };
}

function computeRegionLabor(
  city: City,
  regionTiles: HexTile[],
  estPrivateWageBudget: number
): RegionLaborAllocation {
  const availableWorkers = Math.round(city.pop * WORKFORCE_PARTICIPATION);
  // Legacy labor snapshot compares state worker wage against market/private wage.
  const publicWageCredits = getPublicClassWageRateCents(city, 'workers') / 100;
  const cityServiceJobs = Math.round(
    (getActiveCityBuildings(city, 'hospital') +
      getActiveCityBuildings(city, 'security_hq') +
      getActiveCityBuildings(city, 'entertainment_hub') +
      getActiveCityBuildings(city, 'city_logistics') +
      getActiveCityBuildings(city, 'warehouse') +
      getActiveCityBuildings(city, 'hitech_fab')) *
      WORKERS_PER_CITY_BUILDING
  );
  let publicJobsNeeded = city.privateSectorOnly ? 0 : cityServiceJobs;

  let privateJobsNeeded = city.privateSectorOnly ? cityServiceJobs : 0;
  for (const t of regionTiles) {
    for (const b of t.buildings) {
      const rate = getHexBuildingRate(b);
      if (rate <= 0) continue;
      const jobs = Math.round(getHexBuildingWorkers(b.type, b.level) * rate);
      if (b.ownership === 'private') {
        privateJobsNeeded += jobs;
      } else {
        publicJobsNeeded += jobs;
      }
    }
  }

  const totalNeeded = publicJobsNeeded + privateJobsNeeded;
  const laborCompetition =
    totalNeeded > availableWorkers && publicJobsNeeded > 0 && privateJobsNeeded > 0;

  const maxWageBudget = Math.max(0, estPrivateWageBudget);
  let privateWage = 0;
  let maxAffordablePrivateWage = 0;
  let publicWorkers = 0;
  let privateWorkers = 0;

  if (privateJobsNeeded === 0) {
    const alloc = allocateCompetitiveWorkers(
      availableWorkers,
      publicJobsNeeded,
      0,
      publicWageCredits,
      0
    );
    publicWorkers = alloc.publicWorkers;
    privateWorkers = 0;
  } else {
    const maxAtFull = maxWageBudget / Math.max(0.1, privateJobsNeeded / 1000);
    let lo = 0;
    let hi = Math.max(60, publicWageCredits + 20, maxAtFull);
    for (let iter = 0; iter < 18; iter++) {
      const mid = (lo + hi) / 2;
      const testAlloc = allocateCompetitiveWorkers(
        availableWorkers,
        publicJobsNeeded,
        privateJobsNeeded,
        publicWageCredits,
        mid
      );
      const cost = (testAlloc.privateWorkers / 1000) * mid;
      if (cost <= maxWageBudget + 1e-6) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    maxAffordablePrivateWage = Number(lo.toFixed(1));

    const marketBase = Math.min(
      BASE_PRIVATE_WAGE,
      Math.max(14, 15 + ((city.privateEco.privateConfidence - 50) / 50) * 7)
    );

    if (!laborCompetition) {
      privateWage = Number(Math.min(marketBase, maxAffordablePrivateWage).toFixed(1));
    } else {
      const shortageRatio = Math.min(
        1,
        (totalNeeded - availableWorkers) / Math.max(1000, totalNeeded)
      );
      const bidPremium = 2 + Math.round(shortageRatio * 7);
      const targetBid = Math.max(marketBase, publicWageCredits + bidPremium);
      privateWage = Number(Math.min(targetBid, maxAffordablePrivateWage).toFixed(1));
    }

    const finalAlloc = allocateCompetitiveWorkers(
      availableWorkers,
      publicJobsNeeded,
      privateJobsNeeded,
      publicWageCredits,
      privateWage
    );
    publicWorkers = finalAlloc.publicWorkers;
    privateWorkers = finalAlloc.privateWorkers;
  }

  const unemployed = Math.max(0, availableWorkers - publicWorkers - privateWorkers);
  const openJobs = Math.max(0, totalNeeded - availableWorkers);
  const publicWorkforceRatio =
    publicJobsNeeded > 0 ? Math.max(0, Math.min(1, publicWorkers / publicJobsNeeded)) : 1;
  const privateWorkforceRatio =
    privateJobsNeeded > 0 ? Math.max(0, Math.min(1, privateWorkers / privateJobsNeeded)) : 1;

  return {
    availableWorkers,
    publicJobsNeeded,
    privateJobsNeeded,
    publicWorkers,
    privateWorkers,
    unemployed,
    openJobs,
    publicWorkforceRatio,
    privateWorkforceRatio,
    privateWage,
    maxAffordablePrivateWage,
    laborCompetition,
  };
}

export interface RecyclerYield {
  credits: number;
  steel: number;
  iron: number;
  fuel: number;
  rare: number;
  water: number;
  food: number;
  hitech: number;
  total: number;
  lisEff: number;
}

export function computeRecyclerForecast(
  tile: HexTile,
  building: HexBuilding,
  logistics: LogisticsSnapshot,
  energyRatio: number,
  workforceRatio: number
): RecyclerYield {
  const rate = getHexBuildingRate(building);
  if (rate <= 0 || building.type !== 'recycler' || !tile.ruins) {
    return {
      credits: 0,
      steel: 0,
      iron: 0,
      fuel: 0,
      rare: 0,
      water: 0,
      food: 0,
      hitech: 0,
      total: 0,
      lisEff: 1,
    };
  }
  const rem = ruinsTotal(tile.ruins);
  if (rem <= 0) {
    return {
      credits: 0,
      steel: 0,
      iron: 0,
      fuel: 0,
      rare: 0,
      water: 0,
      food: 0,
      hitech: 0,
      total: 0,
      lisEff: 1,
    };
  }
  const logi = logistics.hexes[hexKey(tile.x, tile.y)];
  const lisEff = logi ? logi.efficiency : 0;
  const def = HEX_BUILDING_DEFS.recycler;
  const potential =
    def.baseOutput * getHexLevelOutputMult(building.level) * rate * energyRatio * workforceRatio;
  const delivered = Math.min(rem, potential * lisEff);
  if (delivered <= 0) {
    return {
      credits: 0,
      steel: 0,
      iron: 0,
      fuel: 0,
      rare: 0,
      water: 0,
      food: 0,
      hitech: 0,
      total: 0,
      lisEff,
    };
  }

  const c = Math.min(
    tile.ruins.credits ?? 0,
    Number((delivered * ((tile.ruins.credits ?? 0) / rem)).toFixed(1))
  );
  const st = Math.min(
    tile.ruins.steel ?? 0,
    Number((delivered * ((tile.ruins.steel ?? 0) / rem)).toFixed(1))
  );
  const ir = Math.min(
    tile.ruins.iron ?? 0,
    Number((delivered * ((tile.ruins.iron ?? 0) / rem)).toFixed(1))
  );
  const fu = Math.min(
    tile.ruins.fuel ?? 0,
    Number((delivered * ((tile.ruins.fuel ?? 0) / rem)).toFixed(1))
  );
  const r = Math.min(
    tile.ruins.rare ?? 0,
    Number((delivered * ((tile.ruins.rare ?? 0) / rem)).toFixed(1))
  );
  const w = Math.min(
    tile.ruins.water ?? 0,
    Number((delivered * ((tile.ruins.water ?? 0) / rem)).toFixed(1))
  );
  const fo = Math.min(
    tile.ruins.food ?? 0,
    Number((delivered * ((tile.ruins.food ?? 0) / rem)).toFixed(1))
  );
  const ht = Math.min(
    tile.ruins.hitech ?? 0,
    Number((delivered * ((tile.ruins.hitech ?? 0) / rem)).toFixed(1))
  );
  const total = Number((c + st + ir + fu + r + w + fo + ht).toFixed(1));
  return {
    credits: c,
    steel: st,
    iron: ir,
    fuel: fu,
    rare: r,
    water: w,
    food: fo,
    hitech: ht,
    total,
    lisEff,
  };
}

export function computeHexExtractionForecast(
  tile: HexTile,
  building: HexBuilding,
  state: GameState,
  logistics: LogisticsSnapshot,
  energyRatio: number,
  workforceRatio: number,
  waterBonus: number,
  riverSet?: Set<string>
): { potential: number; delivered: number; buffered: number; lostToLogistics: number; lisEff: number } {
  const rate = getHexBuildingRate(building);
  if (rate <= 0) {
    return { potential: 0, delivered: 0, buffered: 0, lostToLogistics: 0, lisEff: 1 };
  }
  const rSet = riverSet ?? new Set(state.riverEdges);
  const def = HEX_BUILDING_DEFS[building.type];
  const logi = logistics.hexes[hexKey(tile.x, tile.y)];
  const lisEff = logi ? logi.efficiency : 0;

  const levelMult = getHexLevelOutputMult(building.level);
  let potential = 0;
  if (building.type === 'water_pump') {
    const src = getWaterPumpSource(state, tile, rSet, building.level);
    if (!src) return { potential: 0, delivered: 0, buffered: 0, lostToLogistics: 0, lisEff };
    if (src === 'aquifer' && tile.deposit) {
      const richMult = RICHNESS_MULT[tile.deposit.richness];
      const diffMult = DIFFICULTY_MULT[tile.deposit.difficulty];
      potential = Math.min(
        tile.deposit.reserves,
        def.baseOutput * richMult * diffMult * levelMult * rate * energyRatio * workforceRatio
      );
    } else {
      // River edge & Sea coast pump at uniform baseOutput (unlimited water source)
      potential = def.baseOutput * levelMult * rate * energyRatio * workforceRatio;
    }
  } else if (building.type === 'glacier_water_pump') {
    if (tile.terrain !== 7) return { potential: 0, delivered: 0, buffered: 0, lostToLogistics: 0, lisEff };
    potential = def.baseOutput * levelMult * rate * energyRatio * workforceRatio;
  } else if (building.type === 'wind_catcher') {
    // Atmospheric moisture is unlimited on any land hex
    potential = def.baseOutput * levelMult * rate * energyRatio * workforceRatio;
  } else if (
    building.type === 'deep_extractor' &&
    building.resource
  ) {
    potential =
      def.baseOutput *
      (DEEP_EXTRACTOR_YIELD[building.resource] ?? 0) *
      levelMult *
      rate *
      energyRatio *
      workforceRatio;
  } else if (building.type === 'recycler') {
    const rec = computeRecyclerForecast(tile, building, logistics, energyRatio, workforceRatio);
    return {
      potential: rec.total,
      delivered: rec.total,
      buffered: 0,
      lostToLogistics: 0,
      lisEff: rec.lisEff,
    };
  } else if (def.depositRequired && tile.deposit) {
    if (tile.deposit.reserves <= 0) {
      return { potential: 0, delivered: 0, buffered: 0, lostToLogistics: 0, lisEff };
    }
    const richMult = RICHNESS_MULT[tile.deposit.richness];
    const diffMult = DIFFICULTY_MULT[tile.deposit.difficulty];
    potential =
      def.baseOutput *
      richMult *
      diffMult *
      levelMult *
      rate *
      energyRatio *
      workforceRatio;
    potential = Math.min(tile.deposit.reserves, potential);
  } else if (building.type === 'farm') {
    const fert = TERRAIN_FERTILITY[tile.terrain];
    const onRiver = tileHasRiver(rSet, tile.x, tile.y, state.width, state.height);
    const hasLocalWater =
      onRiver ||
      state.tiles.some(
        (n) =>
          hexDistance(tile.x, tile.y, n.x, n.y, state.width) <= 1 &&
          (n.terrain === 0 || n.deposit?.type === 'water')
      );
    const localWaterMult = onRiver ? 1.25 : hasLocalWater ? 1.15 : 1.0;
    const effectiveWaterBonus = onRiver ? Math.max(1.15, waterBonus) : waterBonus;
    potential =
      def.baseOutput *
      levelMult *
      fert *
      rate *
      workforceRatio *
      Math.max(0.5, energyRatio * 0.3 + 0.7) *
      effectiveWaterBonus *
      localWaterMult;
  }

  const delivered = potential * lisEff;
  // Low LIS retains unhauled goods locally instead of destroying them
  const buffered = Math.max(0, potential - delivered);
  return {
    potential: Number(potential.toFixed(1)),
    delivered: Number(delivered.toFixed(1)),
    buffered: Number(buffered.toFixed(1)),
    lostToLogistics: 0,
    lisEff,
  };
}

export interface ResourceFlowToken {
  label: string;
  direction: 'in' | 'out';
}

export interface HexBuildingPreview {
  outputText: string;
  factorsText: string;
  quality: 'good' | 'mid' | 'poor';
  flows: ResourceFlowToken[];
  workers: number;
  note?: string;
}

const fmtFlowNum = (n: number): string =>
  Number.isInteger(n) ? n.toString() : n.toFixed(1);

export function getHexBuildingPreview(
  state: GameState,
  tile: HexTile,
  buildingType: HexBuildingType,
  waterBonus = 1,
  resource?: RawResourceType
): HexBuildingPreview {
  const def = HEX_BUILDING_DEFS[buildingType];
  const rSet = new Set(state.riverEdges);
  const workers = getHexBuildingWorkers(buildingType, 1);
  const sector = HEX_BUILDING_TO_SECTOR[buildingType];
  const sharedEnergyFlow: ResourceFlowToken[] = sector
    ? formatAssetSectorFlowTokens(sector)
        .filter((t) => t.key === 'prod:energy' || t.key === 'cons:energy' || t.key === 'prod:heat')
        .map((t) => ({ label: t.label, direction: t.direction }))
    : [];
  const energyFlow: ResourceFlowToken[] = sharedEnergyFlow;

  if (buildingType === 'deep_extractor') {
    const r = resource ?? 'iron';
    const est = Number((def.baseOutput * (DEEP_EXTRACTOR_YIELD[r] ?? 1)).toFixed(1));
    const sym = RAW_RESOURCE_META[r].symbol;
    return {
      outputText: `+${fmtFlowNum(est)} ${sym}`,
      factorsText: 'Неисчерпаемо',
      quality: 'mid',
      flows: [{ label: `+${fmtFlowNum(est)} ${sym}`, direction: 'in' }, ...energyFlow],
      workers,
      note: 'Неисчерпаемо',
    };
  }

  if (buildingType === 'farm') {
    const fert = TERRAIN_FERTILITY[tile.terrain];
    const onRiver = tileHasRiver(rSet, tile.x, tile.y, state.width, state.height);
    const hasLocalWater =
      onRiver ||
      state.tiles.some(
        (n) =>
          hexDistance(tile.x, tile.y, n.x, n.y, state.width) <= 1 &&
          (n.terrain === 0 || n.deposit?.type === 'water')
      );
    const localWaterMult = onRiver ? 1.25 : hasLocalWater ? 1.15 : 1.0;
    const effectiveWaterBonus = onRiver ? Math.max(1.15, waterBonus) : waterBonus;
    const est = Number((def.baseOutput * fert * localWaterMult * effectiveWaterBonus).toFixed(1));
    const fertPct = Math.round(fert * 100);
    const waterNote = onRiver
      ? 'Река (полив)'
      : hasLocalWater
        ? 'Вода рядом'
        : waterBonus > 1.05
          ? 'Полив +30%'
          : waterBonus < 0.95
            ? 'Дефицит H₂O'
            : '';
    const note = waterNote ? `Плод. ${fertPct}% · ${waterNote}` : `Плод. ${fertPct}%`;
    return {
      outputText: `+${fmtFlowNum(est)} Еда`,
      factorsText: note,
      quality: est >= 32 ? 'good' : est >= 18 ? 'mid' : 'poor',
      flows: [{ label: `+${fmtFlowNum(est)} Еда`, direction: 'in' }, ...energyFlow],
      workers,
      note,
    };
  }

  if (buildingType === 'glacier_water_pump') {
    if (tile.terrain !== 7) {
      return {
        outputText: 'Нет ледника',
        factorsText: 'Строится только на ледниках (полюса)',
        quality: 'poor',
        flows: energyFlow,
        workers,
        note: 'Нет ледника',
      };
    }
    return {
      outputText: `+${fmtFlowNum(def.baseOutput)} H₂O`,
      factorsText: 'Ледник (беск.)',
      quality: 'good',
      flows: [{ label: `+${fmtFlowNum(def.baseOutput)} H₂O`, direction: 'in' }, ...energyFlow],
      workers,
      note: 'Ледник (беск.)',
    };
  }

  if (buildingType === 'wind_catcher') {
    const note = 'Атмосфера (беск.)';
    return {
      outputText: `+${fmtFlowNum(def.baseOutput)} H₂O`,
      factorsText: note,
      quality: 'mid',
      flows: [{ label: `+${fmtFlowNum(def.baseOutput)} H₂O`, direction: 'in' }, ...energyFlow],
      workers,
      note,
    };
  }

  if (buildingType === 'solar_panel') {
    const est = def.energyProd ?? 0;
    return {
      outputText: `+${fmtFlowNum(est)} Эн`,
      factorsText: 'Неисчерпаемо · без топлива',
      quality: 'good',
      flows: [{ label: `+${fmtFlowNum(est)} Эн`, direction: 'in' }],
      workers,
      note: 'Неисчерпаемо',
    };
  }

  if (buildingType === 'water_pump') {
    const src = getWaterPumpSource(state, tile, rSet);
    if (src === 'aquifer' && tile.deposit) {
      const richMult = RICHNESS_MULT[tile.deposit.richness];
      const diffMult = DIFFICULTY_MULT[tile.deposit.difficulty];
      const est = Number((def.baseOutput * richMult * diffMult).toFixed(1));
      const note = `Скважина · ×${(richMult * diffMult).toFixed(2)}`;
      return {
        outputText: `+${fmtFlowNum(est)} H₂O`,
        factorsText: note,
        quality: richMult * diffMult >= 1.1 ? 'good' : 'mid',
        flows: [{ label: `+${fmtFlowNum(est)} H₂O`, direction: 'in' }, ...energyFlow],
        workers,
        note,
      };
    }
    if (src === 'river' || src === 'sea') {
      const note = src === 'river' ? 'Река (беск.)' : 'Море (беск.)';
      return {
        outputText: `+${fmtFlowNum(def.baseOutput)} H₂O`,
        factorsText: note,
        quality: 'good',
        flows: [{ label: `+${fmtFlowNum(def.baseOutput)} H₂O`, direction: 'in' }, ...energyFlow],
        workers,
        note,
      };
    }
    return {
      outputText: 'Нет воды',
      factorsText: 'Нужна река, море или скважина',
      quality: 'poor',
      flows: energyFlow,
      workers,
      note: 'Нет источника',
    };
  }

  if (buildingType === 'recycler') {
    const rem = ruinsTotal(tile.ruins);
    if (rem <= 0 || !tile.ruins) {
      return {
        outputText: 'Истощено',
        factorsText: 'Нет руин',
        quality: 'poor',
        flows: energyFlow,
        workers,
        note: 'Истощено',
      };
    }
    const deliv = Math.min(rem, def.baseOutput);
    const c = Number((deliv * ((tile.ruins.credits ?? 0) / rem)).toFixed(1));
    const st = Number((deliv * ((tile.ruins.steel ?? 0) / rem)).toFixed(1));
    const ir = Number((deliv * ((tile.ruins.iron ?? 0) / rem)).toFixed(1));
    const fu = Number((deliv * ((tile.ruins.fuel ?? 0) / rem)).toFixed(1));
    const r = Number((deliv * ((tile.ruins.rare ?? 0) / rem)).toFixed(1));
    const w = Number((deliv * ((tile.ruins.water ?? 0) / rem)).toFixed(1));
    const fo = Number((deliv * ((tile.ruins.food ?? 0) / rem)).toFixed(1));
    const ht = Number((deliv * ((tile.ruins.hitech ?? 0) / rem)).toFixed(1));
    const flows: ResourceFlowToken[] = [
      ...(c > 0 ? [{ label: `+${fmtFlowNum(c)} Кред`, direction: 'in' as const }] : []),
      ...(st > 0 ? [{ label: `+${fmtFlowNum(st)} Сталь`, direction: 'in' as const }] : []),
      ...(ir > 0 ? [{ label: `+${fmtFlowNum(ir)} Железо`, direction: 'in' as const }] : []),
      ...(fu > 0 ? [{ label: `+${fmtFlowNum(fu)} Топл`, direction: 'in' as const }] : []),
      ...(r > 0 ? [{ label: `+${fmtFlowNum(r)} La`, direction: 'in' as const }] : []),
      ...(w > 0 ? [{ label: `+${fmtFlowNum(w)} H₂O`, direction: 'in' as const }] : []),
      ...(fo > 0 ? [{ label: `+${fmtFlowNum(fo)} Еда`, direction: 'in' as const }] : []),
      ...(ht > 0 ? [{ label: `+${fmtFlowNum(ht)} HiTech`, direction: 'in' as const }] : []),
      ...energyFlow,
    ];
    return {
      outputText: `+${fmtFlowNum(deliv)} сумм.`,
      factorsText: `Остаток руин: ${rem} (до ${fmtFlowNum(deliv)}/ход суммарно)`,
      quality: 'good',
      flows,
      workers,
      note: `Руины: ${rem}`,
    };
  }

  if (buildingType === 'charcoal_kiln') {
    const forestTimber = tile.terrain === 2 ? Math.round(tile.forestTimber ?? 0) : 0;
    const note = forestTimber > 0 ? `Лес: ${forestTimber} дров` : 'Нужен лес с деревьями';
    return {
      outputText: forestTimber > 0 ? '+Уголь (из леса)' : 'Нет леса',
      factorsText: note,
      quality: forestTimber > 0 ? 'good' : 'poor',
      flows: [
        ...(forestTimber > 0 ? [{ label: '+2.2 C/ед', direction: 'in' as const }] : []),
        ...energyFlow,
      ],
      workers,
      note,
    };
  }

  if (def.depositRequired && tile.deposit) {
    const richMult = RICHNESS_MULT[tile.deposit.richness];
    const diffMult = DIFFICULTY_MULT[tile.deposit.difficulty];
    const est = Number((def.baseOutput * richMult * diffMult).toFixed(1));
    const sym = RAW_RESOURCE_META[tile.deposit.type].symbol;
    const note = `Запас ×${richMult} · Сложн. ×${diffMult}`;
    return {
      outputText: `+${fmtFlowNum(est)} ${sym}`,
      factorsText: note,
      quality: richMult * diffMult >= 1.2 ? 'good' : richMult * diffMult >= 0.8 ? 'mid' : 'poor',
      flows: [{ label: `+${fmtFlowNum(est)} ${sym}`, direction: 'in' }, ...energyFlow],
      workers,
      note,
    };
  }

  switch (buildingType) {
    case 'truck_station':
      return {
        outputText: '+95 Лог',
        factorsText: 'Сеть дорог',
        quality: 'good',
        flows: [
          { label: '+95 Лог', direction: 'in' },
          { label: '−4 Топл', direction: 'out' },
          ...energyFlow,
        ],
        workers,
      };
    case 'depot':
      return {
        outputText: '+40 Лог',
        factorsText: 'Снабжение R=4',
        quality: 'good',
        flows: [{ label: '+40 Лог', direction: 'in' }, ...energyFlow],
        workers,
        note: 'Снабж. R=4',
      };
    case 'wood_power':
      return {
        outputText: '+1.4 Эн/ед',
        factorsText: 'Дровяная ТЭС (из леса)',
        quality: tile.terrain === 2 && (tile.forestTimber ?? 0) > 0 ? 'mid' : 'poor',
        flows: [
          { label: '+1.4 Эн/ед', direction: 'in' },
          { label: '−0.15 H₂O/ед', direction: 'out' },
        ],
        workers,
      };
    case 'coal_power':
      return {
        outputText: '+20 Эн',
        factorsText: 'Угольная ТЭС',
        quality: 'good',
        flows: [
          { label: '+20 Эн', direction: 'in' },
          { label: '−8 C', direction: 'out' },
          { label: '−3 H₂O', direction: 'out' },
        ],
        workers,
      };
    case 'nuclear_plant':
      return {
        outputText: '+46 Эн',
        factorsText: 'АЭС',
        quality: 'good',
        flows: [
          { label: '+46 Эн', direction: 'in' },
          { label: '−6 U', direction: 'out' },
          { label: '−12 H₂O', direction: 'out' },
        ],
        workers,
      };
    case 'steel_mill':
      return {
        outputText: '+24 Сталь',
        factorsText: 'Металлургия',
        quality: 'good',
        flows: [
          { label: '+24 Сталь', direction: 'in' },
          { label: '−16 Fe', direction: 'out' },
          { label: '−8 C', direction: 'out' },
          ...energyFlow,
        ],
        workers,
      };
    case 'refinery':
      return {
        outputText: '+30 Топл',
        factorsText: 'Переработка нефти',
        quality: 'good',
        flows: [
          { label: '+30 Топл', direction: 'in' },
          { label: '−16 CH', direction: 'out' },
          { label: '−4 H₂O', direction: 'out' },
          ...energyFlow,
        ],
        workers,
      };
    case 'biofuel_plant':
      return {
        outputText: '+12 Топл',
        factorsText: 'Биопереработка еды',
        quality: 'mid',
        flows: [
          { label: '+12 Топл', direction: 'in' },
          { label: '−36 Еда', direction: 'out' },
          ...energyFlow,
        ],
        workers,
      };
    case 'ammo_plant':
      return {
        outputText: '+12 Боепр',
        factorsText: 'Производство боеприпасов',
        quality: 'good',
        flows: [
          { label: '+12 Боепр', direction: 'in' },
          { label: '−8 Сталь', direction: 'out' },
          ...energyFlow,
        ],
        workers,
      };
    case 'outpost':
      return {
        outputText: '+25% Защ',
        factorsText: 'Граница и обзор',
        quality: 'good',
        flows: [
          { label: '+25% Защ', direction: 'in' },
          { label: '+6 Безоп', direction: 'in' },
        ],
        workers,
      };
    default:
      return {
        outputText: `+${def.baseOutput}`,
        factorsText: def.description,
        quality: 'mid',
        flows: [{ label: `+${def.baseOutput}`, direction: 'in' }, ...energyFlow],
        workers,
      };
  }
}

export function getExistingHexBuildingFlows(
  _tile: HexTile,
  b: HexBuilding,
  _deliveredOutput?: number,
  _runRatio = 1
): ResourceFlowToken[] {
  const sector = HEX_BUILDING_TO_SECTOR[b.type];
  if (!sector) return [];
  return formatAssetSectorFlowTokens(sector).map((t) => ({
    label: t.label,
    direction: t.direction,
  }));
}

export function getCityBuildingPreview(building: keyof typeof CITY_BUILDING_DEFS): {
  flows: ResourceFlowToken[];
  workers: number;
} {
  const sector = CITY_BUILDING_TO_SECTOR[building];
  const flows: ResourceFlowToken[] = sector
    ? formatAssetSectorFlowTokens(sector).map((t) => ({ label: t.label, direction: t.direction }))
    : [];
  return {
    flows,
    workers: building === 'housing' ? 0 : WORKERS_PER_CITY_BUILDING,
  };
}

function computeRegionSocialStats(
  city: City,
  regionTiles: HexTile[],
  unitsInRegion: number,
  localWaterRatio: number,
  foodAdequacy: number,
  housingCapOverride?: number,
  safetyOverride?: number
): { health: number; safety: number; entertainment: number } {
  const cap = housingCapOverride ?? getCityPopCap(city);
  const specialistsPop = city.classes?.specialists?.pop ?? 0;
  const crowding = specialistsPop / Math.max(1000, cap);
  const popScale = Math.max(4000, city.pop);
  const activeHosp = getActiveCityBuildings(city, 'hospital');
  const activeSec = getActiveCityBuildings(city, 'security_hq');
  const activeEnt = getActiveCityBuildings(city, 'entertainment_hub');

  const health = Math.round(
    Math.max(
      4,
      Math.min(
        100,
        6 +
          ((activeHosp * 7000) / popScale) * 46.5 +
          Math.min(1, localWaterRatio) * 4 +
          foodAdequacy * 3 -
          Math.max(0, crowding - 1) * 26
      )
    )
  );

  let outposts = 0;
  for (const t of regionTiles) {
    for (const b of t.buildings) {
      if (b.type === 'outpost') outposts += getHexBuildingRate(b);
    }
  }
  const safety =
    safetyOverride !== undefined
      ? safetyOverride
      : Math.round(
          Math.max(
            0,
            Math.min(100, (((activeSec * 7000) + outposts * 2000 + unitsInRegion * 2000) / popScale) * 100)
          )
        );

  const entertainment = Math.round(
    Math.max(
      4,
      Math.min(
        100,
        4 +
          ((activeEnt * 7500) / popScale) * 49.5 +
          Math.min(8, city.privateEco.citizenCredits * 0.008)
      )
    )
  );

  return { health, safety, entertainment };
}

function computeCityQoL(
  city: City,
  civTier: CivTier,
  foodAdequacy: number,
  localWaterRatio: number,
  energyRatio: number,
  heatingSatisfied: number,
  fuelSatisfied: number,
  health: number,
  safety: number,
  entertainment: number,
  housingCapOverride?: number,
  safetyScoreOverride?: number
): { qol: number; breakdown: QoLBreakdown } {
  const cap = housingCapOverride ?? getCityPopCap(city);
  const specialistsPop = city.classes?.specialists?.pop ?? 0;
  const crowding = specialistsPop / Math.max(1000, cap);
  const activeHousing = getActiveCityBuildings(city, 'housing');

  const foodScore = Math.round(Math.max(0, Math.min(7, foodAdequacy * 7)));
  const waterScore = Math.round(Math.max(0, Math.min(6, Math.min(1, localWaterRatio) * 6)));
  const housingScore =
    crowding <= 1
      ? Math.round((activeHousing > 0 ? 7 : 5) - Math.max(0, crowding - 0.85) * 8)
      : Math.round(Math.max(0, 6 - (crowding - 1) * 22));

  const fuelPoints = civTier >= 2 ? fuelSatisfied * 2 : 0;
  const supplyScore = Math.round(energyRatio * 2.5 + heatingSatisfied * 3.5 + fuelPoints);

  const healthScore = Math.round((health / 100) * 24);
  const safetyScore = safetyScoreOverride !== undefined ? safetyScoreOverride : Math.round((safety / 100) * 24);
  const entertainmentScore = Math.round((entertainment / 100) * 24);

  const squalorPenalty = civTier === 0 ? 16 : civTier === 1 ? 8 : civTier === 2 ? 3 : 0;

  const rawSum =
    foodScore +
    waterScore +
    housingScore +
    supplyScore +
    healthScore +
    safetyScore +
    entertainmentScore -
    squalorPenalty;

  const qol = Math.max(
    5,
    Math.min(CIV_TIER_META[civTier].qolCap, rawSum)
  );

  return {
    qol,
    breakdown: {
      foodScore,
      waterScore,
      housingScore,
      supplyScore,
      healthScore,
      safetyScore,
      entertainmentScore,
      squalorPenalty,
    },
  };
}

function computeDemographicsForecast(
  city: City,
  qol: number,
  health: number,
  foodDeficit: boolean,
  localWaterRatio: number,
  housingCapOverride?: number
): { births: number; deaths: number; overcrowdingDeaths: number; starvationDeaths: number } {
  const cap = housingCapOverride ?? getCityPopCap(city);
  const specialistsPop = city.classes?.specialists?.pop ?? 0;
  const crowding = specialistsPop / Math.max(1000, cap);
  const birthRate = 0.0065 + (qol / 100) * 0.014;
  const healthMitigation = (health / 100) * 0.003;
  const baseDeathRate = Math.max(0.0022, 0.0045 + ((100 - qol) / 100) * 0.0045 - healthMitigation);
  const overcrowdingDeathRate = crowding > 1 ? (crowding - 1) * 0.055 : 0;
  const starvationDeathRate = (foodDeficit ? 0.028 : 0) + (localWaterRatio < 0.7 ? 0.015 : 0);

  const births = Math.round(city.pop * birthRate);
  const overcrowdingDeaths = Math.round(specialistsPop * overcrowdingDeathRate);
  const starvationDeaths = Math.round(city.pop * starvationDeathRate);
  const deaths = Math.max(
    1,
    Math.round(city.pop * baseDeathRate) + overcrowdingDeaths + starvationDeaths
  );
  return { births, deaths, overcrowdingDeaths, starvationDeaths };
}

interface ResourceConsumer {
  id: string;
  maxScale: number;
  inputsPerUnit: Partial<Record<RawResourceType, number>>;
}

function allocateProportionalInputs(
  consumers: ResourceConsumer[],
  availableRaw: Record<RawResourceType, number>
): { scales: Map<string, number>; consumed: Record<RawResourceType, number> } {
  const remaining = { ...availableRaw };
  const scales = new Map<string, number>();
  const remCap = new Map<string, number>();
  for (const c of consumers) {
    scales.set(c.id, 0);
    remCap.set(c.id, Math.max(0, c.maxScale));
  }

  for (let iter = 0; iter < consumers.length + 2; iter++) {
    const demand = emptyRaw();
    let activeCount = 0;

    for (const c of consumers) {
      const cap = remCap.get(c.id) ?? 0;
      if (cap <= 1e-6) continue;
      let blocked = false;
      for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
        if ((amt ?? 0) > 0 && remaining[r as RawResourceType] <= 1e-6) {
          blocked = true;
          break;
        }
      }
      if (blocked) {
        remCap.set(c.id, 0);
        continue;
      }
      activeCount++;
      for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
        if ((amt ?? 0) > 0) {
          demand[r as RawResourceType] += cap * (amt ?? 0);
        }
      }
    }

    if (activeCount === 0) break;

    let anyProgress = false;
    for (const c of consumers) {
      const cap = remCap.get(c.id) ?? 0;
      if (cap <= 1e-6) continue;
      let stepRatio = 1;
      for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
        if ((amt ?? 0) > 0) {
          const key = r as RawResourceType;
          if (demand[key] > remaining[key]) {
            stepRatio = Math.min(stepRatio, remaining[key] / demand[key]);
          }
        }
      }
      const delta = cap * stepRatio;
      if (delta > 1e-7) {
        anyProgress = true;
        scales.set(c.id, (scales.get(c.id) ?? 0) + delta);
        remCap.set(c.id, cap - delta);
        for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
          if ((amt ?? 0) > 0) {
            const key = r as RawResourceType;
            remaining[key] = Math.max(0, remaining[key] - delta * (amt ?? 0));
          }
        }
      }
    }

    if (!anyProgress) break;
  }

  const consumed = emptyRaw();
  for (const c of consumers) {
    const sc = scales.get(c.id) ?? 0;
    for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
      if ((amt ?? 0) > 0) {
        consumed[r as RawResourceType] += sc * (amt ?? 0);
      }
    }
  }

  return { scales, consumed };
}

function createRawDetailMap(): Record<RawResourceType, Map<string, number>> {
  return {
    iron: new Map(),
    water: new Map(),
    coal: new Map(),
    oil: new Map(),
    rare: new Map(),
    uranium: new Map(),
  };
}

function createDerivedDetailMap(): Record<DerivedResourceType, Map<string, number>> {
  return {
    food: new Map(),
    fuel: new Map(),
    steel: new Map(),
    goods: new Map(),
    ammo: new Map(),
    hitech: new Map(),
    credits: new Map(),
  };
}

interface FlowDetailMeta {
  subTitle?: string;
  subDetails?: ResourceFlowSubDetail[];
  note?: string;
}

function addFlowDetail(map: Map<string, number>, label: string, amount: number): void {
  if (amount <= 0.01) return;
  map.set(label, (map.get(label) ?? 0) + amount);
}

function addFlowSub(
  subMap: Map<string, Map<string, number>>,
  label: string,
  subLabel: string,
  amount: number
): void {
  if (amount <= 0.01 || !label || !subLabel) return;
  let inner = subMap.get(label);
  if (!inner) {
    inner = new Map();
    subMap.set(label, inner);
  }
  inner.set(subLabel, (inner.get(subLabel) ?? 0) + amount);
}

function toFlowDetails(
  map: Map<string, number>,
  metaMap?: Map<string, FlowDetailMeta>,
  autoSubMap?: Map<string, Map<string, number>>,
  autoSubTitle?: string
): ResourceFlowDetail[] {
  return [...map.entries()]
    .map(([label, amount]) => {
      const rounded = Number(amount.toFixed(1));
      const meta = metaMap?.get(label);
      if (meta) {
        return {
          label,
          amount: rounded,
          ...(meta.subTitle ? { subTitle: meta.subTitle } : {}),
          ...(meta.subDetails && meta.subDetails.length > 0 ? { subDetails: meta.subDetails } : {}),
          ...(meta.note ? { note: meta.note } : {}),
        };
      }
      const autoInner = autoSubMap?.get(label);
      if (autoInner && autoInner.size > 0) {
        const subDetails: ResourceFlowSubDetail[] = [...autoInner.entries()]
          .map(([sl, sa]) => ({ label: sl, amount: Number(sa.toFixed(1)) }))
          .filter((d) => (d.amount ?? 0) > 0)
          .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
        if (subDetails.length > 0) {
          return {
            label,
            amount: rounded,
            subTitle: autoSubTitle ?? 'По городам',
            subDetails,
          };
        }
      }
      return { label, amount: rounded };
    })
    .filter((d) => d.amount > 0)
    .sort((a, b) => b.amount - a.amount);
}

function allocateDualInputs(
  publicConsumers: ResourceConsumer[],
  privateConsumers: ResourceConsumer[],
  pubAvail: Record<RawResourceType, number>,
  privAvail: Record<RawResourceType, number>,
  autoProcure: boolean,
  b2gBudget: number,
  b2pBudget: number,
  pricingCity?: Pick<City, 'marketPrices'> | null
): {
  pubScales: Map<string, number>;
  privScales: Map<string, number>;
  pubConsumedFromPub: Record<RawResourceType, number>;
  privConsumedFromPriv: Record<RawResourceType, number>;
  b2gPurchased: Record<RawResourceType, number>;
  b2pPurchased: Record<RawResourceType, number>;
  b2gCostByConsumer: Map<string, number>;
  b2pCostByConsumer: Map<string, number>;
  b2gTotalCost: number;
  b2pTotalCost: number;
} {
  const pubAlloc = allocateProportionalInputs(publicConsumers, pubAvail);
  const privAlloc = allocateProportionalInputs(privateConsumers, privAvail);

  const pubScales = new Map(pubAlloc.scales);
  const privScales = new Map(privAlloc.scales);
  const pubConsumedFromPub = { ...pubAlloc.consumed };
  const privConsumedFromPriv = { ...privAlloc.consumed };
  const b2gPurchased = emptyRaw();
  const b2pPurchased = emptyRaw();
  const b2gCostByConsumer = new Map<string, number>();
  const b2pCostByConsumer = new Map<string, number>();
  let b2gTotalCost = 0;
  let b2pTotalCost = 0;

  // Private sector buys raw shortfalls from State surplus (B2P)
  const pubSurplus = emptyRaw();
  for (const r of RAW_RESOURCE_LIST) {
    pubSurplus[r] = Math.max(0, pubAvail[r] - pubConsumedFromPub[r]);
  }
  const remPrivConsumers: ResourceConsumer[] = [];
  for (const c of privateConsumers) {
    const used = privScales.get(c.id) ?? 0;
    const rem = Math.max(0, c.maxScale - used);
    if (rem > 1e-6) {
      remPrivConsumers.push({ id: c.id, maxScale: rem, inputsPerUnit: c.inputsPerUnit });
    }
  }
  if (remPrivConsumers.length > 0 && b2pBudget > 0.01) {
    const b2pAlloc = allocateProportionalInputs(remPrivConsumers, pubSurplus);
    let rawCost = 0;
    for (const r of RAW_RESOURCE_LIST) {
      rawCost += b2pAlloc.consumed[r] * getCityResourceMarketPrice(pricingCity, 'raw', r);
    }
    if (rawCost > 1e-6) {
      const budgetFactor = Math.min(1, b2pBudget / rawCost);
      for (const c of remPrivConsumers) {
        const sc = (b2pAlloc.scales.get(c.id) ?? 0) * budgetFactor;
        if (sc <= 1e-7) continue;
        privScales.set(c.id, (privScales.get(c.id) ?? 0) + sc);
        let cCost = 0;
        for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
          if ((amt ?? 0) > 0) {
            const qty = sc * (amt ?? 0);
            const key = r as RawResourceType;
            b2pPurchased[key] += qty;
            cCost += qty * getCityResourceMarketPrice(pricingCity, 'raw', key);
          }
        }
        b2pCostByConsumer.set(c.id, cCost);
        b2pTotalCost += cCost;
      }
    }
  }

  // Public sector optionally auto-procures raw shortfalls from Private surplus (B2G)
  const privSurplus = emptyRaw();
  for (const r of RAW_RESOURCE_LIST) {
    privSurplus[r] = Math.max(0, privAvail[r] - privConsumedFromPriv[r]);
  }
  if (autoProcure && b2gBudget > 0.01) {
    const remPubConsumers: ResourceConsumer[] = [];
    for (const c of publicConsumers) {
      const used = pubScales.get(c.id) ?? 0;
      const rem = Math.max(0, c.maxScale - used);
      if (rem > 1e-6) {
        remPubConsumers.push({ id: c.id, maxScale: rem, inputsPerUnit: c.inputsPerUnit });
      }
    }
    if (remPubConsumers.length > 0) {
      const b2gAlloc = allocateProportionalInputs(remPubConsumers, privSurplus);
      let rawCost = 0;
      for (const r of RAW_RESOURCE_LIST) {
        rawCost += b2gAlloc.consumed[r] * getCityResourceMarketPrice(pricingCity, 'raw', r);
      }
      if (rawCost > 1e-6) {
        const budgetFactor = Math.min(1, b2gBudget / rawCost);
        for (const c of remPubConsumers) {
          const sc = (b2gAlloc.scales.get(c.id) ?? 0) * budgetFactor;
          if (sc <= 1e-7) continue;
          pubScales.set(c.id, (pubScales.get(c.id) ?? 0) + sc);
          let cCost = 0;
          for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
            if ((amt ?? 0) > 0) {
              const qty = sc * (amt ?? 0);
              const key = r as RawResourceType;
              b2gPurchased[key] += qty;
              cCost += qty * getCityResourceMarketPrice(pricingCity, 'raw', key);
            }
          }
          b2gCostByConsumer.set(c.id, cCost);
          b2gTotalCost += cCost;
        }
      }
    }
  }

  return {
    pubScales,
    privScales,
    pubConsumedFromPub,
    privConsumedFromPriv,
    b2gPurchased,
    b2pPurchased,
    b2gCostByConsumer,
    b2pCostByConsumer,
    b2gTotalCost,
    b2pTotalCost,
  };
}

export interface CityMarketTradeEvent {
  cityId: string;
  resource: PhysicalResourceKey;
  sector: 'public' | 'private';
  direction: 'buy' | 'sell';
  amount: number;
  credits: number;
}

export function computeFactionEconomy(
  state: GameState,
  faction: number,
  providedLogistics?: LogisticsSnapshot,
  onMonetaryAudit?: (audit: MonetaryAuditSnapshot) => void,
  onMarketTrades?: (trades: CityMarketTradeEvent[]) => void
): EconomyBreakdown {
  const logistics = providedLogistics ?? computeFactionLogistics(state, faction);
  const stockpile = state.stockpiles[faction];
  const privateStockpile = getPrivateStockpile(state, faction);
  const autoProcure = isAutoProcureEnabled(state, faction);
  const autoProcureEnergy = isAutoProcureEnergyEnabled(state, faction);
  const autoProcureLogistics = isAutoProcureLogisticsEnabled(state, faction);
  const riverSet = new Set(state.riverEdges);

  const ownedCities = state.cities.filter((c) => c.owner === faction);
  const ownedHexEntries: { tile: HexTile; building: HexBuilding }[] = [];
  for (const t of state.tiles) {
    if (t.owner !== faction) continue;
    for (const b of t.buildings) {
      if (getHexBuildingRate(b) > 0) ownedHexEntries.push({ tile: t, building: b });
    }
  }
  const ownedUnits = state.units.filter((u) => u.owner === faction);

  const rawProduced = emptyRaw();
  const rawLostToLogistics = emptyRaw();
  const rawConsumed = emptyRaw();
  const derivedProduced = emptyDerived();
  const derivedConsumed = emptyDerived();

  const privateRawProduced = emptyRaw();
  const privateRawConsumed = emptyRaw();
  const privateDerivedProduced = emptyDerived();
  const privateDerivedConsumed = emptyDerived();

  const rawSourceMaps = createRawDetailMap();
  const rawSinkMaps = createRawDetailMap();
  const derivedSourceMaps = createDerivedDetailMap();
  const derivedSinkMaps = createDerivedDetailMap();
  const rawSourceSubMaps: Record<RawResourceType, Map<string, Map<string, number>>> = {
    iron: new Map(), coal: new Map(), oil: new Map(), rare: new Map(),
    water: new Map(), uranium: new Map(),
  };
  const rawSinkSubMaps: Record<RawResourceType, Map<string, Map<string, number>>> = {
    iron: new Map(), coal: new Map(), oil: new Map(), rare: new Map(),
    water: new Map(), uranium: new Map(),
  };
  const derivedSourceSubMaps: Record<DerivedResourceType, Map<string, Map<string, number>>> = {
    food: new Map(), fuel: new Map(), steel: new Map(), goods: new Map(), ammo: new Map(), hitech: new Map(), credits: new Map(),
  };
  const derivedSinkSubMaps: Record<DerivedResourceType, Map<string, Map<string, number>>> = {
    food: new Map(), fuel: new Map(), steel: new Map(), goods: new Map(), ammo: new Map(), hitech: new Map(), credits: new Map(),
  };
  const creditsSourceMeta = new Map<string, FlowDetailMeta>();
  const creditsSinkMeta = new Map<string, FlowDetailMeta>();
  const energySourceMap = new Map<string, number>();
  const energySinkMap = new Map<string, number>();
  const logisticsSourceMap = new Map<string, number>();
  const logisticsSinkMap = new Map<string, number>();
  const cityNameById = new Map<string, string>(ownedCities.map((c) => [c.id, c.name]));
  const cityById = new Map<string, City>(ownedCities.map((c) => [c.id, c]));
  const getCityPrice = (
    cityId: string | undefined,
    category: 'raw' | 'derived',
    key: RawResourceType | DerivedResourceType
  ) => getCityResourceMarketPrice(cityId ? cityById.get(cityId) : undefined, category, key);
  const marketTrades: CityMarketTradeEvent[] = [];
  const pushMarketTrade = (
    cityId: string,
    resource: PhysicalResourceKey,
    sector: 'public' | 'private',
    direction: 'buy' | 'sell',
    amount: number,
    credits: number
  ) => {
    if (!onMarketTrades || (amount <= 0.01 && credits <= 0.01)) return;
    marketTrades.push({ cityId, resource, sector, direction, amount, credits });
  };

  interface TradeLineItem {
    cityId: string;
    key: PhysicalResourceKey;
    qty: number;
    unitPrice: number;
    gross: number;
    tag: string;
  }
  const b2pTradeLines: TradeLineItem[] = [];
  const b2gTradeLines: TradeLineItem[] = [];
  const autoB2pTradeLines: TradeLineItem[] = [];
  const ruinsCreditsByLabel = new Map<string, { label: string; amount: number; tiles: { label: string; amount: number }[] }>();
  const villageTaxByGoodByCity = new Map<string, Map<PhysicalResourceKey, { qty: number; gross: number; tax: number }>>();

  const fallbackCityId = ownedCities[0]?.id ?? '';
  const tilesByRegion = new Map<string, HexTile[]>();
  for (const c of ownedCities) tilesByRegion.set(c.id, []);
  for (const t of state.tiles) {
    if (t.owner !== faction) continue;
    const rid = t.regionCityId && tilesByRegion.has(t.regionCityId) ? t.regionCityId : fallbackCityId;
    if (rid) tilesByRegion.get(rid)!.push(t);
  }

  // 1. Regional Labor Allocation (backed by real private production potential + working capital)
  const laborByCity = new Map<string, RegionLaborAllocation>();
  let populationTotal = 0;
  let housingCapTotal = 0;
  let workforceUsed = 0;
  let workforceAvailable = 0;
  let publicWorkforceUsed = 0;
  let privateWorkforceUsed = 0;
  let privateBuildingsTotal = 0;

  for (const c of ownedCities) {
    populationTotal += c.pop;
    housingCapTotal += getCityHousingPopCap(state, c.id);
    const regTiles = tilesByRegion.get(c.id) ?? [];

    let estPrivateOutputValue = 0;
    let regPrivBuildings = 0;
    for (const t of regTiles) {
      for (const b of t.buildings) {
        if (b.ownership === 'private') regPrivBuildings++;
        const rate = getHexBuildingRate(b);
        if (rate <= 0 || b.ownership !== 'private') continue;
        const outMult = getHexLevelOutputMult(b.level);
        if (b.type === 'recycler' && t.ruins) {
          const rec = computeRecyclerForecast(t, b, logistics, 1, 0.9);
          estPrivateOutputValue +=
            rec.credits +
            rec.steel * getCityPrice(c.id, 'derived', 'steel') +
            rec.fuel * getCityPrice(c.id, 'derived', 'fuel') +
            rec.rare * getCityPrice(c.id, 'raw', 'rare') +
            rec.water * getCityPrice(c.id, 'raw', 'water') +
            rec.food * getCityPrice(c.id, 'derived', 'food') +
            rec.hitech * getCityPrice(c.id, 'derived', 'hitech');
        } else if (b.type === 'farm') {
          const res = computeHexExtractionForecast(t, b, state, logistics, 1, 0.9, 1.15, riverSet);
          estPrivateOutputValue += res.delivered * getCityPrice(c.id, 'derived', 'food');
        } else if (
          b.type === 'water_pump' ||
          b.type === 'glacier_water_pump' ||
          b.type === 'wind_catcher'
        ) {
          const res = computeHexExtractionForecast(t, b, state, logistics, 1, 0.9, 1, riverSet);
          estPrivateOutputValue += res.delivered * getCityPrice(c.id, 'raw', 'water');
        } else if (b.type === 'deep_extractor' && b.resource) {
          const res = computeHexExtractionForecast(t, b, state, logistics, 1, 0.9, 1, riverSet);
          estPrivateOutputValue += res.delivered * getCityPrice(c.id, 'raw', b.resource);
        } else if (HEX_BUILDING_DEFS[b.type].depositRequired && t.deposit) {
          const res = computeHexExtractionForecast(t, b, state, logistics, 1, 0.9, 1, riverSet);
          estPrivateOutputValue += res.delivered * getCityPrice(c.id, 'raw', t.deposit.type);
        } else if (b.type === 'steel_mill') {
          const lisEff = logistics.hexes[hexKey(t.x, t.y)]?.efficiency ?? 0;
          estPrivateOutputValue += 26 * outMult * rate * 0.9 * lisEff * getCityPrice(c.id, 'derived', 'steel') * 0.45;
        } else if (b.type === 'refinery') {
          const lisEff = logistics.hexes[hexKey(t.x, t.y)]?.efficiency ?? 0;
          estPrivateOutputValue += 30 * outMult * rate * 0.9 * lisEff * getCityPrice(c.id, 'derived', 'fuel') * 0.4;
        } else if (b.type === 'biofuel_plant') {
          const lisEff = logistics.hexes[hexKey(t.x, t.y)]?.efficiency ?? 0;
          estPrivateOutputValue += 16 * outMult * rate * 0.9 * lisEff * getCityPrice(c.id, 'derived', 'fuel') * 0.35;
        } else if (b.type === 'ammo_plant') {
          const lisEff = logistics.hexes[hexKey(t.x, t.y)]?.efficiency ?? 0;
          estPrivateOutputValue += 12 * outMult * rate * 0.9 * lisEff * getCityPrice(c.id, 'derived', 'ammo') * 0.5;
        } else if (
          b.type === 'wood_power' ||
          b.type === 'coal_power' ||
          b.type === 'nuclear_plant' ||
          b.type === 'solar_panel'
        ) {
          const eProd = HEX_BUILDING_DEFS[b.type].energyProd ?? 0;
          estPrivateOutputValue += eProd * outMult * rate * 0.9 * getCityServicePrice(c, 'energy') * 0.5;
        } else if (b.type === 'truck_station') {
          const lisGen = (HEX_BUILDING_DEFS.truck_station.lisGen ?? 80) * outMult * rate;
          estPrivateOutputValue += lisGen * getCityServicePrice(c, 'logistics') * 0.5;
        }
      }
    }

    const estPrivateWageBudget =
      regPrivBuildings > 0 || c.privateSectorOnly
        ? Math.max(estPrivateOutputValue, c.privateEco.lastPrivateRevenue * 0.8) +
          c.privateEco.regionalPool * 0.35
        : 0;

    const labor = computeRegionLabor(c, regTiles, estPrivateWageBudget);
    laborByCity.set(c.id, labor);
    workforceAvailable += labor.availableWorkers;
    publicWorkforceUsed += labor.publicWorkers;
    privateWorkforceUsed += labor.privateWorkers;
    workforceUsed += labor.publicWorkers + labor.privateWorkers;
    privateBuildingsTotal += regPrivBuildings;
  }

  const getTileRegionId = (t: HexTile): string =>
    t.regionCityId && laborByCity.has(t.regionCityId) ? t.regionCityId : fallbackCityId;

  const getBuildingWorkforceRatio = (t: HexTile, b: HexBuilding): number => {
    const labor = laborByCity.get(getTileRegionId(t));
    if (!labor) return 1;
    return b.ownership === 'private' ? labor.privateWorkforceRatio : labor.publicWorkforceRatio;
  };

  const buildingAllocations: Record<string, number> = {};

  // Track Logistics Sources & Sinks (public vs private)
  const privLisGenByCity = new Map<string, number>();
  const privLisNeedByCity = new Map<string, number>();
  let fallbackPubLisGen = 0;
  let fallbackPrivLisGen = 0;
  let fallbackPubLisUsed = 0;
  let fallbackPrivLisUsed = 0;

  for (const c of ownedCities) {
    const activeCityLogi = getActiveCityBuildings(c, 'city_logistics');
    if (activeCityLogi > 0) {
      const pwr = activeCityLogi * 80;
      fallbackPubLisGen += pwr;
      addFlowDetail(logisticsSourceMap, CITY_BUILDING_DEFS.city_logistics.name, pwr);
    }
  }
  for (const { tile: t, building: b } of ownedHexEntries) {
    const def = HEX_BUILDING_DEFS[b.type];
    const rate = getHexBuildingRate(b);
    const rid = getTileRegionId(t);
    if (def.lisGen) {
      const pwr = Math.round(def.lisGen * getHexLevelOutputMult(b.level) * rate);
      if (b.ownership === 'private') {
        fallbackPrivLisGen += pwr;
        if (rid) privLisGenByCity.set(rid, (privLisGenByCity.get(rid) ?? 0) + pwr);
        addFlowDetail(logisticsSourceMap, `${def.name} (частн.)`, pwr);
      } else {
        fallbackPubLisGen += pwr;
        addFlowDetail(logisticsSourceMap, def.name, pwr);
      }
    }
    if (def.lisDemand > 0) {
      const dem = Number((def.lisDemand * b.level * rate).toFixed(1));
      if (b.ownership === 'private') {
        fallbackPrivLisUsed += dem;
        if (rid) privLisNeedByCity.set(rid, (privLisNeedByCity.get(rid) ?? 0) + dem);
        addFlowDetail(logisticsSinkMap, `${def.name} (частн.)`, dem);
      } else {
        fallbackPubLisUsed += dem;
        addFlowDetail(logisticsSinkMap, def.name, dem);
      }
    }
  }
  for (const u of ownedUnits) {
    if (u.carriedBy !== null) continue;
    const w = u.type === 'inf' || u.type === 'recon' ? 6 : 10;
    fallbackPubLisUsed += w;
    addFlowDetail(logisticsSinkMap, 'Войска (снабжение)', w);
  }
  for (const s of state.cargoShipments ?? []) {
    if (s.faction !== faction || s.route.length === 0) continue;
    const steps = Math.max(0, s.route.length - Math.max(0, Math.min(s.stepIndex, s.route.length - 1)));
    const w = getShipmentCapacityWeight(s) * steps;
    if (w <= 0) continue;
    if (s.sector === 'private') {
      fallbackPrivLisUsed += w;
      const cid = s.sourceCityId || fallbackCityId;
      if (cid) privLisNeedByCity.set(cid, (privLisNeedByCity.get(cid) ?? 0) + w);
      addFlowDetail(logisticsSinkMap, 'Рейсы грузов (частн.)', w);
    } else {
      fallbackPubLisUsed += w;
      addFlowDetail(logisticsSinkMap, 'Рейсы грузов (гос.)', w);
    }
  }

  const pubLisGenerated = logistics.pubGenerated ?? fallbackPubLisGen;
  const privLisGenerated = logistics.privGenerated ?? fallbackPrivLisGen;
  const pubLisUsed = logistics.pubUsed ?? Math.round(fallbackPubLisUsed);
  const privLisUsed = logistics.privUsed ?? Math.round(fallbackPrivLisUsed);
  const pubLisSurplus = Math.max(0, pubLisGenerated - pubLisUsed);
  const pubLisShortfall = Math.max(0, pubLisUsed - pubLisGenerated);
  const privLisSurplus = Math.max(0, privLisGenerated - privLisUsed);
  const privLisShortfall = Math.max(0, privLisUsed - privLisGenerated);
  const privBoughtPubLis = Math.min(privLisShortfall, pubLisSurplus);
  const pubBoughtPrivLis = autoProcureLogistics ? Math.min(pubLisShortfall, privLisSurplus) : 0;
  const pubLisAvailable = pubLisGenerated + pubBoughtPrivLis;
  const privLisAvailable = privLisGenerated + privBoughtPubLis;
  const pubLisRatio =
    pubLisUsed > 0 ? Math.min(1, Math.max(0.15, pubLisAvailable / pubLisUsed)) : 1;
  const privLisRatio =
    privLisUsed > 0 ? Math.min(1, Math.max(0.15, privLisAvailable / privLisUsed)) : 1;
  const getBuildingLisRatio = (b: HexBuilding): number =>
    b.ownership === 'private' ? privLisRatio : pubLisRatio;

  // 2. Energy balance (dual-sector fuel allocation across public & private power plants)
  let pubEnergyProduced = 0;
  let privEnergyProduced = 0;
  let pubEnergyRequired = 0;
  let privEnergyRequired = 0;
  const privEnergyProdByCity = new Map<string, number>();
  const privEnergyNeedByCity = new Map<string, number>();

  const prePubRaw = { ...stockpile.raw };
  const prePrivRaw = { ...privateStockpile.raw };
  const preDepositRem = new Map<string, number>();

  for (const { tile: t, building: b } of ownedHexEntries) {
    const def = HEX_BUILDING_DEFS[b.type];
    const wf = getBuildingWorkforceRatio(t, b);
    const targetRaw = b.ownership === 'private' ? prePrivRaw : prePubRaw;
    if (
      b.type === 'water_pump' ||
      b.type === 'glacier_water_pump' ||
      b.type === 'wind_catcher'
    ) {
      const res = computeHexExtractionForecast(t, b, state, logistics, 1, wf, 1, riverSet);
      if (
        b.type === 'water_pump' &&
        getWaterPumpSource(state, t, riverSet, b.level) === 'aquifer' &&
        t.deposit
      ) {
        const k = hexKey(t.x, t.y);
        const rem = preDepositRem.get(k) ?? t.deposit.reserves;
        const capped = Math.min(rem, res.delivered);
        preDepositRem.set(k, Math.max(0, rem - capped));
        targetRaw.water += capped;
      } else {
        targetRaw.water += res.delivered;
      }
    } else if (b.type === 'deep_extractor' && b.resource) {
      const res = computeHexExtractionForecast(t, b, state, logistics, 1, wf, 1, riverSet);
      targetRaw[b.resource] += res.delivered;
    } else if (def.depositRequired && t.deposit) {
      const k = hexKey(t.x, t.y);
      const rem = preDepositRem.get(k) ?? t.deposit.reserves;
      const res = computeHexExtractionForecast(t, b, state, logistics, 1, wf, 1, riverSet);
      const capped = Math.min(rem, res.delivered);
      preDepositRem.set(k, Math.max(0, rem - capped));
      targetRaw[t.deposit.type] += capped;
    }
  }

  interface PowerConsumerSpec extends ResourceConsumer {
    label: string;
    energyAtScale1: number;
    ownership: 'public' | 'private';
    cityId: string;
  }
  const pubPowerConsumers: PowerConsumerSpec[] = [];
  const privPowerConsumers: PowerConsumerSpec[] = [];

  const cityEnergyTypes: (keyof City['buildings'])[] = [
    'housing',
    'hospital',
    'security_hq',
    'entertainment_hub',
    'city_logistics',
    'warehouse',
    'hitech_fab',
    'consumer_goods_factory',
  ];
  for (const c of ownedCities) {
    for (const cb of cityEnergyTypes) {
      const count = getActiveCityBuildings(c, cb);
      const need = count * CITY_BUILDING_DEFS[cb].energyNeed;
      if (need > 0) {
        pubEnergyRequired += need;
        addFlowDetail(energySinkMap, CITY_BUILDING_DEFS[cb].name, need);
      }
    }
  }

  for (const { tile: t, building: b } of ownedHexEntries) {
    const def = HEX_BUILDING_DEFS[b.type];
    const logi = logistics.hexes[hexKey(t.x, t.y)];
    const lisEff = logi ? logi.efficiency : 0;
    const wf = getBuildingWorkforceRatio(t, b);
    const outMult = getHexLevelOutputMult(b.level);
    const rid = getTileRegionId(t);

    const rate = getHexBuildingRate(b);
    if (b.type === 'wood_power' || b.type === 'coal_power' || b.type === 'nuclear_plant') {
      const inputs: Partial<Record<RawResourceType, number>> =
        b.type === 'wood_power'
          ? { water: 3 * outMult }
          : b.type === 'coal_power'
            ? { coal: 8 * outMult, water: 3 * outMult }
            : { uranium: 6 * outMult, water: 12 * outMult };
      const spec: PowerConsumerSpec = {
        id: b.id,
        label: def.name,
        maxScale: wf * Math.max(b.type === 'nuclear_plant' ? 0.5 : 0.4, lisEff) * rate,
        inputsPerUnit: inputs,
        energyAtScale1: (def.energyProd ?? 0) * outMult,
        ownership: b.ownership,
        cityId: rid,
      };
      if (b.ownership === 'private') {
        privPowerConsumers.push(spec);
      } else {
        pubPowerConsumers.push(spec);
      }
    } else if (b.type === 'solar_panel') {
      const prod =
        (def.energyProd ?? 0) * outMult * rate * wf * Math.max(0.35, lisEff);
      if (b.ownership === 'private') {
        privEnergyProduced += prod;
        if (rid) privEnergyProdByCity.set(rid, (privEnergyProdByCity.get(rid) ?? 0) + prod);
        addFlowDetail(energySourceMap, `${def.name} (частн.)`, prod);
      } else {
        pubEnergyProduced += prod;
        addFlowDetail(energySourceMap, def.name, prod);
      }
    } else if (def.energyNeed > 0) {
      const diffEnergy = t.deposit ? DIFFICULTY_ENERGY_MULT[t.deposit.difficulty] : 1;
      const need = def.energyNeed * b.level * diffEnergy * rate;
      if (b.ownership === 'private') {
        privEnergyRequired += need;
        if (rid) privEnergyNeedByCity.set(rid, (privEnergyNeedByCity.get(rid) ?? 0) + need);
      } else {
        pubEnergyRequired += need;
      }
      addFlowDetail(energySinkMap, def.name, need);
    }
  }

  const totalRegionalPoolAvail = ownedCities.reduce((s, c) => s + c.privateEco.regionalPool, 0);
  const initialB2PBudget = totalRegionalPoolAvail * 0.8 + 150;
  const initialB2GBudget = stockpile.derived.credits * 0.7;

  const prePowerAlloc = allocateDualInputs(
    pubPowerConsumers,
    privPowerConsumers,
    prePubRaw,
    prePrivRaw,
    autoProcure,
    initialB2GBudget,
    initialB2PBudget
  );

  for (const pc of pubPowerConsumers) {
    const sc = prePowerAlloc.pubScales.get(pc.id) ?? 0;
    const prod = pc.energyAtScale1 * sc;
    pubEnergyProduced += prod;
    addFlowDetail(energySourceMap, pc.label, prod);
  }
  for (const pc of privPowerConsumers) {
    const sc = prePowerAlloc.privScales.get(pc.id) ?? 0;
    const prod = pc.energyAtScale1 * sc;
    privEnergyProduced += prod;
    if (pc.cityId) {
      privEnergyProdByCity.set(pc.cityId, (privEnergyProdByCity.get(pc.cityId) ?? 0) + prod);
    }
    addFlowDetail(energySourceMap, `${pc.label} (частн.)`, prod);
  }

  const energyProduced = pubEnergyProduced + privEnergyProduced;
  const energyRequired = pubEnergyRequired + privEnergyRequired;
  const pubEnergySurplus = Math.max(0, pubEnergyProduced - pubEnergyRequired);
  const pubEnergyShortfall = Math.max(0, pubEnergyRequired - pubEnergyProduced);
  const privEnergySurplus = Math.max(0, privEnergyProduced - privEnergyRequired);
  const privEnergyShortfall = Math.max(0, privEnergyRequired - privEnergyProduced);
  const privBoughtPubEnergy = Math.min(privEnergyShortfall, pubEnergySurplus);
  const pubBoughtPrivEnergy = autoProcureEnergy
    ? Math.min(pubEnergyShortfall, privEnergySurplus)
    : 0;
  const pubEnergyAvailable = pubEnergyProduced + pubBoughtPrivEnergy;
  const privEnergyAvailable = privEnergyProduced + privBoughtPubEnergy;
  const pubEnergyRatio =
    pubEnergyRequired > 0
      ? Math.min(1, Math.max(0.15, pubEnergyAvailable / pubEnergyRequired))
      : 1;
  const privEnergyRatio =
    privEnergyRequired > 0
      ? Math.min(1, Math.max(0.15, privEnergyAvailable / privEnergyRequired))
      : 1;
  const energyRatio = autoProcureEnergy
    ? energyRequired > 0
      ? Math.min(1, Math.max(0.15, energyProduced / energyRequired))
      : 1
    : pubEnergyRatio;
  const getBuildingEnergyRatio = (b: HexBuilding): number =>
    b.ownership === 'private' ? privEnergyRatio : pubEnergyRatio;

  // 3. Per-City Local Stocks, Extraction Buffering/Hauling, Power, Industry, Water, Food, Heating
  for (const c of ownedCities) ensureCityStocks(c);
  const cityMap = new Map(ownedCities.map((c) => [c.id, c]));

  type CityFlowRecord = NonNullable<EconomyBreakdown['cityLogisticsFlows']>[string];
  const cityFlows = new Map<string, CityFlowRecord>();
  const createFlowRec = (): CityFlowRecord => ({
    pubProd: {},
    privProd: {},
    pubCons: {},
    privCons: {},
    deficits: {},
    tileBuffered: [],
    tileHauled: [],
  });
  for (const c of ownedCities) {
    cityFlows.set(c.id, createFlowRec());
  }

  const getCityFlow = (cid: string): CityFlowRecord => {
    const useId = cityFlows.has(cid) ? cid : fallbackCityId;
    if (!useId) return createFlowRec();
    return cityFlows.get(useId)!;
  };

  const getCityStockVal = (cid: string, ownership: 'public' | 'private', key: PhysicalResourceKey): number => {
    const city = cityMap.get(cid) ?? ownedCities[0];
    if (!city) return 0;
    const base = getWarehouseTotal(city, key, ownership === 'private' ? 'privateTotal' : 'state');
    const fl = cityFlows.get(city.id);
    if (!fl) return base;
    const prod = ownership === 'private' ? (fl.privProd[key] ?? 0) : (fl.pubProd[key] ?? 0);
    const cons = ownership === 'private' ? (fl.privCons[key] ?? 0) : (fl.pubCons[key] ?? 0);
    return Math.max(0, base + prod - cons);
  };

  const addCityProd = (
    cid: string,
    ownership: 'public' | 'private',
    key: PhysicalResourceKey,
    amt: number,
    detailLabel?: string
  ) => {
    if (amt <= 0) return;
    const fl = getCityFlow(cid);
    const map = ownership === 'private' ? fl.privProd : fl.pubProd;
    map[key] = (map[key] ?? 0) + amt;
    const cityName = cityNameById.get(cid) ?? cityNameById.get(fallbackCityId) ?? '';
    if (getPhysicalResourceCategory(key) === 'raw') {
      const rk = key as RawResourceType;
      if (ownership === 'private') privateRawProduced[rk] += amt;
      else {
        rawProduced[rk] += amt;
        if (detailLabel) {
          addFlowDetail(rawSourceMaps[rk], detailLabel, amt);
          if (cityName) addFlowSub(rawSourceSubMaps[rk], detailLabel, cityName, amt);
        }
      }
    } else {
      const dk = key as Exclude<DerivedResourceType, 'credits'>;
      if (ownership === 'private') privateDerivedProduced[dk] += amt;
      else {
        derivedProduced[dk] += amt;
        if (detailLabel) {
          addFlowDetail(derivedSourceMaps[dk], detailLabel, amt);
          if (cityName) addFlowSub(derivedSourceSubMaps[dk], detailLabel, cityName, amt);
        }
      }
    }
  };

  const addCityCons = (
    cid: string,
    ownership: 'public' | 'private',
    key: PhysicalResourceKey,
    amt: number,
    detailLabel?: string
  ) => {
    if (amt <= 0) return;
    const fl = getCityFlow(cid);
    const map = ownership === 'private' ? fl.privCons : fl.pubCons;
    map[key] = (map[key] ?? 0) + amt;
    const cityName = cityNameById.get(cid) ?? cityNameById.get(fallbackCityId) ?? '';
    if (getPhysicalResourceCategory(key) === 'raw') {
      const rk = key as RawResourceType;
      if (ownership === 'private') privateRawConsumed[rk] += amt;
      else {
        rawConsumed[rk] += amt;
        if (detailLabel) {
          addFlowDetail(rawSinkMaps[rk], detailLabel, amt);
          if (cityName) addFlowSub(rawSinkSubMaps[rk], detailLabel, cityName, amt);
        }
      }
    } else {
      const dk = key as Exclude<DerivedResourceType, 'credits'>;
      if (ownership === 'private') privateDerivedConsumed[dk] += amt;
      else {
        derivedConsumed[dk] += amt;
        if (detailLabel) {
          addFlowDetail(derivedSinkMaps[dk], detailLabel, amt);
          if (cityName) addFlowSub(derivedSinkSubMaps[dk], detailLabel, cityName, amt);
        }
      }
    }
  };

  const addCityDeficit = (cid: string, key: PhysicalResourceKey, amt: number) => {
    if (amt <= 0.01) return;
    const fl = getCityFlow(cid);
    fl.deficits[key] = Number(((fl.deficits[key] ?? 0) + amt).toFixed(2));
  };

  const remDepositMap = new Map<string, number>();
  const remRuinsMap = new Map<string, RuinsDeposit>();
  const ruinsPrivateCreditsByCity = new Map<string, number>();
  const privateOutputValueByCity = new Map<string, number>();
  const b2pSpendByCity = new Map<string, number>();
  const energyBillByCity = new Map<string, number>();
  const logisticsBillByCity = new Map<string, number>();
  const b2gCreditsByCity = new Map<string, number>();
  let ruinsCreditsTotal = 0;

  const addPrivateOutputVal = (cityId: string, val: number) => {
    if (!cityId || val <= 0) return;
    privateOutputValueByCity.set(cityId, (privateOutputValueByCity.get(cityId) ?? 0) + val);
  };
  const addMaterialSpend = (cityId: string, val: number) => {
    if (!cityId || val <= 0) return;
    b2pSpendByCity.set(cityId, (b2pSpendByCity.get(cityId) ?? 0) + val);
  };
  const addEnergyBillSpend = (cityId: string, val: number) => {
    if (!cityId || val <= 0) return;
    energyBillByCity.set(cityId, (energyBillByCity.get(cityId) ?? 0) + val);
  };
  const addLogisticsBillSpend = (cityId: string, val: number) => {
    if (!cityId || val <= 0) return;
    logisticsBillByCity.set(cityId, (logisticsBillByCity.get(cityId) ?? 0) + val);
  };

  const TILE_LOCAL_BUFFER_CAP = 400;
  const tileLocalRem = new Map<string, Partial<Record<PhysicalResourceKey, number>>>();
  const getTileLocalAmt = (t: HexTile, res: PhysicalResourceKey): number => {
    const k = hexKey(t.x, t.y);
    if (!tileLocalRem.has(k)) {
      tileLocalRem.set(k, { ...(t.localStock ?? {}) });
    }
    return tileLocalRem.get(k)![res] ?? 0;
  };
  const recordExtractionWithLocalBuffer = (
    t: HexTile,
    ownership: 'public' | 'private',
    rid: string,
    resKey: PhysicalResourceKey,
    delivered: number,
    buffered: number,
    lisEff: number,
    availLis: number,
    label: string
  ) => {
    const tk = hexKey(t.x, t.y);
    const curLocal = getTileLocalAmt(t, resKey);
    const fl = getCityFlow(rid);

    // Haul back previously buffered resources if road/LIS link is usable
    let hauled = 0;
    if (curLocal > 0.05 && lisEff > 0.25) {
      const haulCap = Math.max(5, Math.round(availLis * 0.35));
      hauled = Math.min(curLocal, haulCap);
      if (hauled > 0.01) {
        tileLocalRem.get(tk)![resKey] = Math.max(0, Number((curLocal - hauled).toFixed(2)));
        fl.tileHauled.push({
          x: t.x,
          y: t.y,
          sector: ownership,
          resource: resKey,
          amount: Number(hauled.toFixed(2)),
        });
      }
    }

    // Store unshipped production in tile.localStock instead of destroying it
    const afterHaulLocal = tileLocalRem.get(tk)![resKey] ?? 0;
    const roomOnTile = Math.max(0, TILE_LOCAL_BUFFER_CAP - afterHaulLocal);
    const actualBuf = Math.min(roomOnTile, Math.max(0, buffered));
    if (actualBuf > 0.01) {
      tileLocalRem.get(tk)![resKey] = Number((afterHaulLocal + actualBuf).toFixed(2));
      fl.tileBuffered.push({
        x: t.x,
        y: t.y,
        sector: ownership,
        resource: resKey,
        amount: Number(actualBuf.toFixed(2)),
      });
    }

    const warehouseArrival = Number((delivered + hauled).toFixed(2));
    if (warehouseArrival > 0) {
      addCityProd(rid, ownership, resKey, warehouseArrival, label);
      if (ownership === 'private') {
        addPrivateOutputVal(
          rid,
          warehouseArrival * getCityPrice(rid, getPhysicalResourceCategory(resKey), resKey)
        );
      }
    }
    return { actualBuffered: actualBuf };
  };

  for (const { tile: t, building: b } of ownedHexEntries) {
    const def = HEX_BUILDING_DEFS[b.type];
    const wf = getBuildingWorkforceRatio(t, b);
    const rid = getTileRegionId(t);
    const tk = hexKey(t.x, t.y);
    const logi = logistics.hexes[tk];
    const availLis = logi?.availableLis ?? 0;

    if (
      b.type === 'water_pump' ||
      b.type === 'glacier_water_pump' ||
      b.type === 'wind_catcher'
    ) {
      const src =
        b.type === 'water_pump' ? getWaterPumpSource(state, t, riverSet, b.level) : null;
      const res = computeHexExtractionForecast(
        t,
        b,
        state,
        logistics,
        getBuildingEnergyRatio(b) * getBuildingLisRatio(b),
        wf,
        1,
        riverSet
      );
      let delivered = res.delivered;
      let buffered = res.buffered;
      if (b.type === 'water_pump' && src === 'aquifer' && t.deposit) {
        const rem = remDepositMap.get(tk) ?? t.deposit.reserves;
        const del = Math.min(rem, delivered);
        const buf = Math.min(Math.max(0, rem - del), buffered);
        delivered = del;
        buffered = buf;
      }
      const { actualBuffered } = recordExtractionWithLocalBuffer(
        t,
        b.ownership,
        rid,
        'water',
        delivered,
        buffered,
        res.lisEff,
        availLis,
        def.name
      );
      if (b.type === 'water_pump' && src === 'aquifer' && t.deposit) {
        const rem = remDepositMap.get(tk) ?? t.deposit.reserves;
        remDepositMap.set(tk, Math.max(0, rem - delivered - actualBuffered));
      }
    } else if (b.type === 'recycler' && t.ruins) {
      const remR = remRuinsMap.get(tk) ?? { ...t.ruins };
      const virtualTile = remRuinsMap.has(tk) ? { ...t, ruins: remR } : t;
      const rec = computeRecyclerForecast(
        virtualTile,
        b,
        logistics,
        getBuildingEnergyRatio(b) * getBuildingLisRatio(b),
        wf
      );
      if (rec.total > 0) {
        remR.credits = Math.max(0, (remR.credits ?? 0) - rec.credits);
        remR.steel = Math.max(0, (remR.steel ?? 0) - rec.steel);
        remR.fuel = Math.max(0, (remR.fuel ?? 0) - rec.fuel);
        remR.rare = Math.max(0, (remR.rare ?? 0) - rec.rare);
        remR.water = Math.max(0, (remR.water ?? 0) - rec.water);
        remR.food = Math.max(0, (remR.food ?? 0) - rec.food);
        remR.hitech = Math.max(0, (remR.hitech ?? 0) - rec.hitech);
        remRuinsMap.set(tk, remR);

        ruinsCreditsTotal += rec.credits;
        const rItems: [PhysicalResourceKey, number][] = [
          ['steel', rec.steel],
          ['fuel', rec.fuel],
          ['rare', rec.rare],
          ['water', rec.water],
          ['food', rec.food],
          ['hitech', rec.hitech],
        ];
        for (const [rk, rv] of rItems) {
          if (rv > 0) {
            addCityProd(rid, b.ownership, rk, rv, def.name);
            if (b.ownership === 'private') {
              addPrivateOutputVal(
                rid,
                rv * getCityPrice(rid, getPhysicalResourceCategory(rk), rk)
              );
            }
          }
        }
        if (b.ownership === 'private') {
          if (rid) {
            ruinsPrivateCreditsByCity.set(rid, (ruinsPrivateCreditsByCity.get(rid) ?? 0) + rec.credits);
          }
        } else {
          derivedProduced.credits += rec.credits;
          addFlowDetail(derivedSourceMaps.credits, def.name, rec.credits);
          if (rec.credits > 0.01) {
            const cName = cityNameById.get(rid) ?? 'Регион';
            let entry = ruinsCreditsByLabel.get(def.name);
            if (!entry) {
              entry = { label: def.name, amount: 0, tiles: [] };
              ruinsCreditsByLabel.set(def.name, entry);
            }
            entry.amount += rec.credits;
            entry.tiles.push({ label: `${cName} [${t.x},${t.y}]`, amount: Number(rec.credits.toFixed(1)) });
          }
        }
      }
    } else if (b.type === 'deep_extractor' && b.resource) {
      const res = computeHexExtractionForecast(
        t,
        b,
        state,
        logistics,
        getBuildingEnergyRatio(b) * getBuildingLisRatio(b),
        wf,
        1,
        riverSet
      );
      recordExtractionWithLocalBuffer(
        t,
        b.ownership,
        rid,
        b.resource,
        res.delivered,
        res.buffered,
        res.lisEff,
        availLis,
        def.name
      );
    } else if (def.depositRequired && t.deposit) {
      const rem = remDepositMap.get(tk) ?? t.deposit.reserves;
      const res = computeHexExtractionForecast(
        t,
        b,
        state,
        logistics,
        getBuildingEnergyRatio(b) * getBuildingLisRatio(b),
        wf,
        1,
        riverSet
      );
      const del = Math.min(rem, res.delivered);
      const buf = Math.min(Math.max(0, rem - del), res.buffered);
      const { actualBuffered } = recordExtractionWithLocalBuffer(
        t,
        b.ownership,
        rid,
        t.deposit.type,
        del,
        buf,
        res.lisEff,
        availLis,
        def.name
      );
      remDepositMap.set(tk, Math.max(0, rem - del - actualBuffered));
    }
  }

  let b2gTradeCredits = 0;
  let b2pTradeCredits = 0;
  let b2gRemainingBudget = stockpile.derived.credits * 0.7;

  // 4. Reconcile actual Power Plant consumption per city BEFORE Water Ratio & Farms
  for (const c of ownedCities) {
    const cityPubPwr = pubPowerConsumers.filter((p) => p.cityId === c.id);
    const cityPrivPwr = privPowerConsumers.filter((p) => p.cityId === c.id);
    if (cityPubPwr.length === 0 && cityPrivPwr.length === 0) continue;

    const pubAvail = emptyRaw();
    const privAvail = emptyRaw();
    for (const r of RAW_RESOURCE_LIST) {
      pubAvail[r] = getCityStockVal(c.id, 'public', r);
      privAvail[r] = getCityStockVal(c.id, 'private', r);
    }
    const privBudget = Math.max(0, c.privateEco.regionalPool * 0.8 + 40);
    const alloc = allocateDualInputs(
      cityPubPwr,
      cityPrivPwr,
      pubAvail,
      privAvail,
      autoProcure,
      b2gRemainingBudget,
      privBudget,
      c
    );

    b2gTradeCredits += alloc.b2gTotalCost;
    b2pTradeCredits += alloc.b2pTotalCost;
    b2gRemainingBudget = Math.max(0, b2gRemainingBudget - alloc.b2gTotalCost);
    b2gCreditsByCity.set(c.id, (b2gCreditsByCity.get(c.id) ?? 0) + alloc.b2gTotalCost);

    for (const r of RAW_RESOURCE_LIST) {
      addCityCons(c.id, 'public', r, alloc.pubConsumedFromPub[r] + alloc.b2pPurchased[r]);
      addCityCons(c.id, 'private', r, alloc.privConsumedFromPriv[r] + alloc.b2gPurchased[r]);
      if (alloc.b2gPurchased[r] > 0.01) {
        addCityProd(c.id, 'public', r, alloc.b2gPurchased[r], 'Закупка у частн. рынка (B2G)');
        addCityCons(c.id, 'public', r, alloc.b2gPurchased[r]);
        const unitPrice = getCityPrice(c.id, 'raw', r);
        const gross = alloc.b2gPurchased[r] * unitPrice;
        b2gTradeLines.push({
          cityId: c.id,
          key: r,
          qty: alloc.b2gPurchased[r],
          unitPrice,
          gross,
          tag: 'ТЭС',
        });
        pushMarketTrade(c.id, r, 'public', 'buy', alloc.b2gPurchased[r], gross);
        pushMarketTrade(c.id, r, 'private', 'sell', alloc.b2gPurchased[r], gross);
      }
      if (alloc.b2pPurchased[r] > 0.01) {
        addFlowDetail(rawSinkMaps[r], 'Продано частным ТЭС (B2P)', alloc.b2pPurchased[r]);
        const unitPrice = getCityPrice(c.id, 'raw', r);
        const gross = alloc.b2pPurchased[r] * unitPrice;
        b2pTradeLines.push({
          cityId: c.id,
          key: r,
          qty: alloc.b2pPurchased[r],
          unitPrice,
          gross,
          tag: 'ТЭС',
        });
        pushMarketTrade(c.id, r, 'public', 'sell', alloc.b2pPurchased[r], gross);
        pushMarketTrade(c.id, r, 'private', 'buy', alloc.b2pPurchased[r], gross);
      }
    }
    for (const pc of cityPubPwr) {
      const sc = alloc.pubScales.get(pc.id) ?? 0;
      for (const [r, amt] of Object.entries(pc.inputsPerUnit)) {
        const reqAmt = pc.maxScale * (amt ?? 0);
        const usedAmt = sc * (amt ?? 0);
        if (usedAmt > 0) addFlowDetail(rawSinkMaps[r as RawResourceType], pc.label, usedAmt);
        if (reqAmt - usedAmt > 0.1) addCityDeficit(c.id, r as RawResourceType, reqAmt - usedAmt);
      }
      buildingAllocations[pc.id] = pc.maxScale > 0 ? Number((sc / pc.maxScale).toFixed(2)) : 0;
    }
    for (const pc of cityPrivPwr) {
      const sc = alloc.privScales.get(pc.id) ?? 0;
      const b2pCost = alloc.b2pCostByConsumer.get(pc.id) ?? 0;
      addMaterialSpend(c.id, b2pCost);
      addPrivateOutputVal(c.id, pc.energyAtScale1 * sc * getCityServicePrice(c, 'energy') * 0.5);
      buildingAllocations[pc.id] = pc.maxScale > 0 ? Number((sc / pc.maxScale).toFixed(2)) : 0;
    }
  }

  // 5. Industrial Processing per City (steel_mill, refinery, hitech_fab, truck_station)
  interface IndustryConsumerSpec extends ResourceConsumer {
    kind: 'steel_mill' | 'refinery' | 'hitech_fab';
    label: string;
    outputMult: number;
    ownership: 'public' | 'private';
    cityId: string;
  }
  const pubIndustryConsumers: IndustryConsumerSpec[] = [];
  const privIndustryConsumers: IndustryConsumerSpec[] = [];

  for (const { tile: t, building: b } of ownedHexEntries) {
    const logi = logistics.hexes[hexKey(t.x, t.y)];
    const lisEff = logi ? logi.efficiency : 0;
    const wf = getBuildingWorkforceRatio(t, b);
    const rate = getHexBuildingRate(b);
    const baseEff = getBuildingEnergyRatio(b) * wf * Math.max(0.2, lisEff) * getBuildingLisRatio(b) * rate;
    const outMult = getHexLevelOutputMult(b.level);
    const rid = getTileRegionId(t);

    if (b.type === 'steel_mill') {
      const spec: IndustryConsumerSpec = {
        id: b.id,
        kind: 'steel_mill',
        label: HEX_BUILDING_DEFS.steel_mill.name,
        maxScale: baseEff,
        inputsPerUnit: { iron: 16 * outMult, coal: 8 * outMult },
        outputMult: 24 * outMult,
        ownership: b.ownership,
        cityId: rid,
      };
      if (b.ownership === 'private') privIndustryConsumers.push(spec);
      else pubIndustryConsumers.push(spec);
    } else if (b.type === 'refinery') {
      const spec: IndustryConsumerSpec = {
        id: b.id,
        kind: 'refinery',
        label: HEX_BUILDING_DEFS.refinery.name,
        maxScale: baseEff,
        inputsPerUnit: { oil: 16 * outMult, water: 4 * outMult },
        outputMult: 30 * outMult,
        ownership: b.ownership,
        cityId: rid,
      };
      if (b.ownership === 'private') privIndustryConsumers.push(spec);
      else pubIndustryConsumers.push(spec);
    } else if (b.type === 'truck_station') {
      const fUsed = Number((4 * b.level * rate).toFixed(1));
      if (b.ownership === 'private') {
        const availPrivFuel = getCityStockVal(rid, 'private', 'fuel');
        const fromPriv = Math.min(availPrivFuel, fUsed);
        addCityCons(rid, 'private', 'fuel', fromPriv);
        const shortfall = fUsed - fromPriv;
        if (shortfall > 0.01) {
          const availPubFuel = getCityStockVal(rid, 'public', 'fuel');
          const bought = Math.min(availPubFuel, shortfall);
          if (bought > 0.01) {
            addCityCons(rid, 'public', 'fuel', bought, 'Продажа топлива частн. автобазам (B2P)');
            const fuelFee = bought * getCityPrice(rid, 'derived', 'fuel');
            b2pTradeCredits += fuelFee;
            addMaterialSpend(rid, fuelFee);
            pushMarketTrade(rid, 'fuel', 'public', 'sell', bought, fuelFee);
            pushMarketTrade(rid, 'fuel', 'private', 'buy', bought, fuelFee);
          }
          if (shortfall - bought > 0.05) addCityDeficit(rid, 'fuel', shortfall - bought);
        }
      } else {
        const availPubFuel = getCityStockVal(rid, 'public', 'fuel');
        const usedFuel = Math.min(availPubFuel, fUsed);
        addCityCons(rid, 'public', 'fuel', usedFuel, HEX_BUILDING_DEFS.truck_station.name);
        if (fUsed - usedFuel > 0.05) addCityDeficit(rid, 'fuel', fUsed - usedFuel);
      }
    }
  }

  for (const c of ownedCities) {
    const activeFab = getActiveCityBuildings(c, 'hitech_fab');
    if (activeFab > 0) {
      const labor = laborByCity.get(c.id)!;
      pubIndustryConsumers.push({
        id: `city:${c.id}:hitech_fab`,
        kind: 'hitech_fab',
        label: CITY_BUILDING_DEFS.hitech_fab.name,
        maxScale: pubEnergyRatio * labor.publicWorkforceRatio * pubLisRatio,
        inputsPerUnit: { rare: 12 * activeFab, oil: 8 * activeFab },
        outputMult: 16 * activeFab,
        ownership: 'public',
        cityId: c.id,
      });
    }
  }

  for (const c of ownedCities) {
    const cityPubInd = pubIndustryConsumers.filter((i) => i.cityId === c.id);
    const cityPrivInd = privIndustryConsumers.filter((i) => i.cityId === c.id);
    if (cityPubInd.length === 0 && cityPrivInd.length === 0) continue;

    const pubAvail = emptyRaw();
    const privAvail = emptyRaw();
    for (const r of RAW_RESOURCE_LIST) {
      pubAvail[r] = getCityStockVal(c.id, 'public', r);
      privAvail[r] = getCityStockVal(c.id, 'private', r);
    }
    const privBudget = Math.max(0, c.privateEco.regionalPool * 0.8 + 40);
    const industryAlloc = allocateDualInputs(
      cityPubInd,
      cityPrivInd,
      pubAvail,
      privAvail,
      autoProcure,
      b2gRemainingBudget,
      privBudget,
      c
    );

    b2gTradeCredits += industryAlloc.b2gTotalCost;
    b2pTradeCredits += industryAlloc.b2pTotalCost;
    b2gRemainingBudget = Math.max(0, b2gRemainingBudget - industryAlloc.b2gTotalCost);
    b2gCreditsByCity.set(c.id, (b2gCreditsByCity.get(c.id) ?? 0) + industryAlloc.b2gTotalCost);

    for (const r of RAW_RESOURCE_LIST) {
      addCityCons(c.id, 'public', r, industryAlloc.pubConsumedFromPub[r] + industryAlloc.b2pPurchased[r]);
      addCityCons(c.id, 'private', r, industryAlloc.privConsumedFromPriv[r] + industryAlloc.b2gPurchased[r]);
      if (industryAlloc.b2gPurchased[r] > 0.01) {
        addCityProd(c.id, 'public', r, industryAlloc.b2gPurchased[r], 'Закупка у частн. рынка (B2G)');
        addCityCons(c.id, 'public', r, industryAlloc.b2gPurchased[r]);
        const unitPrice = getCityPrice(c.id, 'raw', r);
        const gross = industryAlloc.b2gPurchased[r] * unitPrice;
        b2gTradeLines.push({
          cityId: c.id,
          key: r,
          qty: industryAlloc.b2gPurchased[r],
          unitPrice,
          gross,
          tag: 'заводы',
        });
        pushMarketTrade(c.id, r, 'public', 'buy', industryAlloc.b2gPurchased[r], gross);
        pushMarketTrade(c.id, r, 'private', 'sell', industryAlloc.b2gPurchased[r], gross);
      }
      if (industryAlloc.b2pPurchased[r] > 0.01) {
        addFlowDetail(rawSinkMaps[r], 'Продано частным заводам (B2P)', industryAlloc.b2pPurchased[r]);
        const unitPrice = getCityPrice(c.id, 'raw', r);
        const gross = industryAlloc.b2pPurchased[r] * unitPrice;
        b2pTradeLines.push({
          cityId: c.id,
          key: r,
          qty: industryAlloc.b2pPurchased[r],
          unitPrice,
          gross,
          tag: 'заводы',
        });
        pushMarketTrade(c.id, r, 'public', 'sell', industryAlloc.b2pPurchased[r], gross);
        pushMarketTrade(c.id, r, 'private', 'buy', industryAlloc.b2pPurchased[r], gross);
      }
    }

    for (const ic of cityPubInd) {
      const sc = industryAlloc.pubScales.get(ic.id) ?? 0;
      for (const [r, amt] of Object.entries(ic.inputsPerUnit)) {
        const reqAmt = ic.maxScale * (amt ?? 0);
        const usedAmt = sc * (amt ?? 0);
        if (usedAmt > 0) addFlowDetail(rawSinkMaps[r as RawResourceType], ic.label, usedAmt);
        if (reqAmt - usedAmt > 0.1) addCityDeficit(c.id, r as RawResourceType, reqAmt - usedAmt);
      }
      buildingAllocations[ic.id] = ic.maxScale > 0 ? Number((sc / ic.maxScale).toFixed(2)) : 0;
      const prodAmt = ic.outputMult * sc;
      if (ic.kind === 'steel_mill') {
        addCityProd(c.id, 'public', 'steel', prodAmt, ic.label);
      } else if (ic.kind === 'refinery') {
        addCityProd(c.id, 'public', 'fuel', prodAmt, ic.label);
      } else if (ic.kind === 'hitech_fab') {
        addCityProd(c.id, 'public', 'hitech', prodAmt, ic.label);
      }
    }

    for (const ic of cityPrivInd) {
      const sc = industryAlloc.privScales.get(ic.id) ?? 0;
      const b2pCost = industryAlloc.b2pCostByConsumer.get(ic.id) ?? 0;
      addMaterialSpend(c.id, b2pCost);
      buildingAllocations[ic.id] = ic.maxScale > 0 ? Number((sc / ic.maxScale).toFixed(2)) : 0;
      const prodAmt = ic.outputMult * sc;
      if (ic.kind === 'steel_mill') {
        addCityProd(c.id, 'private', 'steel', prodAmt);
        addPrivateOutputVal(c.id, prodAmt * getCityPrice(c.id, 'derived', 'steel'));
      } else if (ic.kind === 'refinery') {
        addCityProd(c.id, 'private', 'fuel', prodAmt);
        addPrivateOutputVal(c.id, prodAmt * getCityPrice(c.id, 'derived', 'fuel'));
      }
    }
  }

  // 5.5 Ammo Plants per City (consume local Steel -> produce Ammo)
  interface AmmoSpec {
    id: string;
    maxScale: number;
    steelAt1: number;
    ammoAt1: number;
    ownership: 'public' | 'private';
    cityId: string;
  }
  const pubAmmoSpecs: AmmoSpec[] = [];
  const privAmmoSpecs: AmmoSpec[] = [];

  for (const { tile: t, building: b } of ownedHexEntries) {
    if (b.type !== 'ammo_plant') continue;
    const logi = logistics.hexes[hexKey(t.x, t.y)];
    const lisEff = logi ? logi.efficiency : 0;
    const wf = getBuildingWorkforceRatio(t, b);
    const rate = getHexBuildingRate(b);
    const maxScale = getBuildingEnergyRatio(b) * wf * Math.max(0.2, lisEff) * getBuildingLisRatio(b) * rate;
    const outMult = getHexLevelOutputMult(b.level);
    const spec: AmmoSpec = {
      id: b.id,
      maxScale,
      steelAt1: 8 * outMult,
      ammoAt1: 12 * outMult,
      ownership: b.ownership,
      cityId: getTileRegionId(t),
    };
    if (b.ownership === 'private') privAmmoSpecs.push(spec);
    else pubAmmoSpecs.push(spec);
  }

  for (const c of ownedCities) {
    const cPub = pubAmmoSpecs.filter((a) => a.cityId === c.id);
    if (cPub.length > 0) {
      const demand = cPub.reduce((s, a) => s + a.steelAt1 * a.maxScale, 0);
      const availSteel = getCityStockVal(c.id, 'public', 'steel');
      const ratio = demand > 0 ? Math.min(1, availSteel / demand) : 0;
      if (demand > availSteel + 0.1) addCityDeficit(c.id, 'steel', demand - availSteel);
      for (const as of cPub) {
        const sc = as.maxScale * ratio;
        const steelUsed = as.steelAt1 * sc;
        const ammoMade = as.ammoAt1 * sc;
        addCityCons(c.id, 'public', 'steel', steelUsed, HEX_BUILDING_DEFS.ammo_plant.name);
        addCityProd(c.id, 'public', 'ammo', ammoMade, HEX_BUILDING_DEFS.ammo_plant.name);
        buildingAllocations[as.id] = as.maxScale > 0 ? Number(ratio.toFixed(2)) : 0;
      }
    }
    const cPriv = privAmmoSpecs.filter((a) => a.cityId === c.id);
    if (cPriv.length > 0) {
      const demand = cPriv.reduce((s, a) => s + a.steelAt1 * a.maxScale, 0);
      const availSteel = getCityStockVal(c.id, 'private', 'steel');
      const ratio = demand > 0 ? Math.min(1, availSteel / demand) : 0;
      for (const as of cPriv) {
        const sc = as.maxScale * ratio;
        const steelUsed = as.steelAt1 * sc;
        const ammoMade = as.ammoAt1 * sc;
        addCityCons(c.id, 'private', 'steel', steelUsed);
        addCityProd(c.id, 'private', 'ammo', ammoMade);
        addPrivateOutputVal(c.id, ammoMade * getCityPrice(c.id, 'derived', 'ammo'));
        buildingAllocations[as.id] = as.maxScale > 0 ? Number(ratio.toFixed(2)) : 0;
      }
    }
  }

  // 6. Per-City Causal Water Balance & Farms
  const cityHasRiverMap = new Map<string, boolean>();
  const waterNeedByCity = new Map<string, number>();
  const waterPrivSoldByCity = new Map<string, number>();
  const waterPubDeliveredByCity = new Map<string, number>();
  const localWaterRatioByCity = new Map<string, number>();
  const localWaterFarmBonusByCity = new Map<string, number>();
  let totalWaterRatioWeighted = 0;

  for (const c of ownedCities) {
    const hasRiv = tileHasRiver(riverSet, c.x, c.y, state.width, state.height);
    cityHasRiverMap.set(c.id, hasRiv);
    const wNeed = hasRiv ? 0 : (c.pop / 1000) * 1.0;
    waterNeedByCity.set(c.id, wNeed);

    const availPriv = getCityStockVal(c.id, 'private', 'water');
    const availPub = getCityStockVal(c.id, 'public', 'water');
    const totalLocalWater = availPriv + availPub;

    const privSold = Math.min(availPriv, wNeed);
    addCityCons(c.id, 'private', 'water', privSold);
    const pubNeed = Math.max(0, wNeed - privSold);
    const pubDeliv = Math.min(availPub, pubNeed);
    addCityCons(c.id, 'public', 'water', pubDeliv, 'Население городов');
    if (pubNeed - pubDeliv > 0.1) addCityDeficit(c.id, 'water', pubNeed - pubDeliv);

    waterPrivSoldByCity.set(c.id, privSold);
    waterPubDeliveredByCity.set(c.id, pubDeliv);

    const wRatio = hasRiv
      ? 1.0
      : wNeed > 0
        ? Math.min(1.2, Math.max(0.4, totalLocalWater / Math.max(1, wNeed)))
        : 1.0;
    localWaterRatioByCity.set(c.id, wRatio);
    localWaterFarmBonusByCity.set(c.id, hasRiv || totalLocalWater >= wNeed ? 1.3 : 0.85);
    totalWaterRatioWeighted += wRatio * c.pop;
  }

  const waterRatio =
    populationTotal > 0 ? totalWaterRatioWeighted / populationTotal : 1;

  for (const { tile: t, building: b } of ownedHexEntries) {
    if (b.type !== 'farm') continue;
    const wf = getBuildingWorkforceRatio(t, b);
    const rid = getTileRegionId(t);
    const farmBonus = localWaterFarmBonusByCity.get(rid) ?? 1;
    const res = computeHexExtractionForecast(
      t,
      b,
      state,
      logistics,
      getBuildingEnergyRatio(b) * getBuildingLisRatio(b),
      wf,
      farmBonus,
      riverSet
    );
    const logi = logistics.hexes[hexKey(t.x, t.y)];
    recordExtractionWithLocalBuffer(
      t,
      b.ownership,
      rid,
      'food',
      res.delivered,
      res.buffered,
      res.lisEff,
      logi?.availableLis ?? 0,
      HEX_BUILDING_DEFS.farm.name
    );
  }

  // 7. Per-City Food Clearing (B2C + Military Reserves + Biofuel Plants)
  const foodNeedByCity = new Map<string, number>();
  const foodPrivSoldByCity = new Map<string, number>();
  const foodPubDelivByCity = new Map<string, number>();
  const foodAdequacyByCity = new Map<string, number>();

  const reserveFoodNeed = getReservesFoodUpkeep(state, faction);
  let remainingReserveFoodNeed = reserveFoodNeed;
  let totalPublicFoodShortfall = 0;

  // Order cities with capital first so reserve food draws from connected stockpiles starting at capital
  const citiesReserveOrder = [...ownedCities].sort((a, b) => Number(b.isCapital) - Number(a.isCapital));
  const reserveFoodByCity = new Map<string, number>();

  for (const c of ownedCities) {
    const fNeed = (c.pop / 1000) * 2.0;
    foodNeedByCity.set(c.id, fNeed);

    const availPriv = getCityStockVal(c.id, 'private', 'food');
    const privSold = Math.min(availPriv, fNeed);
    addCityCons(c.id, 'private', 'food', privSold);

    const pubCivNeed = Math.max(0, fNeed - privSold);
    const availPub = getCityStockVal(c.id, 'public', 'food');
    const pubDeliv = Math.min(availPub, pubCivNeed);
    addCityCons(c.id, 'public', 'food', pubDeliv, 'Население городов');
    if (pubCivNeed - pubDeliv > 0.1) {
      addCityDeficit(c.id, 'food', pubCivNeed - pubDeliv);
      totalPublicFoodShortfall += pubCivNeed - pubDeliv;
    }

    foodPrivSoldByCity.set(c.id, privSold);
    foodPubDelivByCity.set(c.id, pubDeliv);
    const totalDeliv = privSold + pubDeliv;
    foodAdequacyByCity.set(
      c.id,
      fNeed > 0 ? Math.min(1, Math.max(0.15, totalDeliv / fNeed)) : 1
    );
  }

  for (const c of citiesReserveOrder) {
    if (remainingReserveFoodNeed <= 0.01) break;
    const availPub = getCityStockVal(c.id, 'public', 'food');
    const take = Math.min(availPub, remainingReserveFoodNeed);
    if (take > 0) {
      addCityCons(c.id, 'public', 'food', take, 'Питание резервов');
      reserveFoodByCity.set(c.id, take);
      remainingReserveFoodNeed -= take;
    }
  }
  if (remainingReserveFoodNeed > 0.05 && autoProcure && b2gRemainingBudget > 0.01) {
    for (const c of citiesReserveOrder) {
      if (remainingReserveFoodNeed <= 0.05 || b2gRemainingBudget <= 0.01) break;
      const availPriv = getCityStockVal(c.id, 'private', 'food');
      if (availPriv <= 0.05) continue;
      const foodPrice = getCityPrice(c.id, 'derived', 'food');
      const qty = Math.min(remainingReserveFoodNeed, availPriv, b2gRemainingBudget / foodPrice);
      if (qty <= 0.05) continue;
      const cost = Number((qty * foodPrice).toFixed(2));
      b2gRemainingBudget = Math.max(0, b2gRemainingBudget - cost);
      b2gTradeCredits += cost;
      b2gCreditsByCity.set(c.id, (b2gCreditsByCity.get(c.id) ?? 0) + cost);
      b2gTradeLines.push({
        cityId: c.id,
        key: 'food',
        qty,
        unitPrice: foodPrice,
        gross: cost,
        tag: 'резервы',
      });
      pushMarketTrade(c.id, 'food', 'public', 'buy', qty, cost);
      pushMarketTrade(c.id, 'food', 'private', 'sell', qty, cost);
      addCityCons(c.id, 'private', 'food', qty);
      addCityProd(c.id, 'public', 'food', qty, 'Закупка у частн. рынка для резервов (B2G)');
      addCityCons(c.id, 'public', 'food', qty, 'Питание резервов');
      reserveFoodByCity.set(c.id, (reserveFoodByCity.get(c.id) ?? 0) + qty);
      remainingReserveFoodNeed -= qty;
    }
  }
  if (remainingReserveFoodNeed > 0.1 && ownedCities.length > 0) {
    addCityDeficit(citiesReserveOrder[0].id, 'food', remainingReserveFoodNeed);
    totalPublicFoodShortfall += remainingReserveFoodNeed;
  }

  let unitFoodRefillNeed = 0;
  for (const u of ownedUnits) {
    const model = getUnitModel(state, u);
    const cap = model.supplyCapacity * (u.size / Math.max(1, model.fullSize));
    const inSup = logistics.hexes[hexKey(u.x, u.y)]?.inSupply ?? false;
    if (inSup) {
      const dailyFood = model.foodPerTurn * (u.size / Math.max(1, model.fullSize));
      const postEat = Math.max(0, (u.food ?? cap) - dailyFood);
      unitFoodRefillNeed += Math.max(0, cap - postEat);
    }
  }
  if (unitFoodRefillNeed > 0) {
    addFlowDetail(derivedSinkMaps.food, 'Войска (пополнение буфера)', Number(unitFoodRefillNeed.toFixed(1)));
  }

  // Biofuel plants per city using THAT city's local surplus food
  interface BiofuelSpec {
    id: string;
    maxScale: number;
    foodAt1: number;
    fuelAt1: number;
    ownership: 'public' | 'private';
    cityId: string;
  }
  const bioSpecs: BiofuelSpec[] = [];
  for (const { tile: t, building: b } of ownedHexEntries) {
    if (b.type !== 'biofuel_plant') continue;
    const logi = logistics.hexes[hexKey(t.x, t.y)];
    const lisEff = logi ? logi.efficiency : 0;
    const wf = getBuildingWorkforceRatio(t, b);
    const rate = getHexBuildingRate(b);
    const outMult = getHexLevelOutputMult(b.level);
    bioSpecs.push({
      id: b.id,
      maxScale: getBuildingEnergyRatio(b) * wf * Math.max(0.2, lisEff) * getBuildingLisRatio(b) * rate,
      foodAt1: 36 * outMult,
      fuelAt1: 12 * outMult,
      ownership: b.ownership,
      cityId: getTileRegionId(t),
    });
  }
  for (const c of ownedCities) {
    for (const own of ['public', 'private'] as const) {
      const specs = bioSpecs.filter((s) => s.cityId === c.id && s.ownership === own);
      if (specs.length === 0) continue;
      const demand = specs.reduce((s, x) => s + x.foodAt1 * x.maxScale, 0);
      const avail = getCityStockVal(c.id, own, 'food');
      const ratio = demand > 0 ? Math.min(1, avail / demand) : 0;
      for (const bs of specs) {
        const sc = bs.maxScale * ratio;
        const foodUsed = bs.foodAt1 * sc;
        const fuelMade = bs.fuelAt1 * sc;
        addCityCons(c.id, own, 'food', foodUsed, HEX_BUILDING_DEFS.biofuel_plant.name);
        addCityProd(c.id, own, 'fuel', fuelMade, HEX_BUILDING_DEFS.biofuel_plant.name);
        if (own === 'private') {
          addPrivateOutputVal(c.id, fuelMade * getCityPrice(c.id, 'derived', 'fuel'));
        }
        buildingAllocations[bs.id] = bs.maxScale > 0 ? Number(ratio.toFixed(2)) : 0;
      }
    }
  }

  // 8. Per-City Civilian Heating & Civilian Fuel
  const civTierByCity = new Map<string, CivTier>();
  const heatingNeedByCity = new Map<string, number>();
  const heatingSatByCity = new Map<string, number>();
  const fuelNeedByCity = new Map<string, number>();
  const fuelSatByCity = new Map<string, number>();

  const cityHeatingDeliv = new Map<
    string,
    {
      privCoal: number;
      pubCoal: number;
      privFuel: number;
      pubFuel: number;
    }
  >();

  let civHeatCoalConsumed = 0;
  let civFuelConsumed = 0;

  for (const c of ownedCities) {
    const tier = computeCityCivTier(c);
    civTierByCity.set(c.id, tier);
    const tMeta = CIV_TIER_META[tier];

    const latitude =
      state.height > 1 ? Math.abs((c.y / (state.height - 1)) * 2 - 1) : 0;
    const climateHeatMult = 0.75 + latitude * 0.35;
    const heatNeed = Number(
      (c.lastHeatingNeed ?? (c.pop / 1000) * tMeta.heatPer1k * climateHeatMult).toFixed(1)
    );
    heatingNeedByCity.set(c.id, heatNeed);
    const fNeed = Number(((c.pop / 1000) * tMeta.fuelPer1k).toFixed(1));
    fuelNeedByCity.set(c.id, fNeed);

    let availPrivCoal = getCityStockVal(c.id, 'private', 'coal');
    let availPubCoal = getCityStockVal(c.id, 'public', 'coal');
    const availPrivFuel = getCityStockVal(c.id, 'private', 'fuel');
    const availPubFuel = getCityStockVal(c.id, 'public', 'fuel');

    let privCoalUsed = 0;
    let pubCoalUsed = 0;
    // Authoritative PropertyAsset turn already dispatched heating (including
    // municipal heating plants); subtract plant heat so the read-only fuel-flow
    // breakdown only reflects the remaining coal share.
    const plantHeatSupplied = Math.max(0, c.lastHeatingFromPlant ?? 0);
    let remHeat = Math.max(0, heatNeed - plantHeatSupplied);

    if (remHeat > 0) {
      const coalWanted = remHeat / 2.0;
      const pc = Math.min(availPrivCoal, coalWanted);
      availPrivCoal -= pc;
      const sc = Math.min(availPubCoal, coalWanted - pc);
      availPubCoal -= sc;
      privCoalUsed += pc;
      pubCoalUsed += sc;
      remHeat = Math.max(0, remHeat - (pc + sc) * 2.0);
    }

    // Liquid fuel is reserved for the separate civilian transport demand.
    const pf = Math.min(availPrivFuel, fNeed);
    const sf = Math.min(availPubFuel, fNeed - pf);

    civHeatCoalConsumed += privCoalUsed + pubCoalUsed;
    civFuelConsumed += pf + sf;

    const legacyHeatingSat = heatNeed > 0 ? Math.min(1, (heatNeed - remHeat) / heatNeed) : 1;
    heatingSatByCity.set(c.id, c.lastHeatingSatisfied ?? legacyHeatingSat);
    fuelSatByCity.set(c.id, fNeed > 0 ? Math.min(1, (pf + sf) / fNeed) : 1);

    cityHeatingDeliv.set(c.id, {
      privCoal: privCoalUsed,
      pubCoal: pubCoalUsed,
      privFuel: pf,
      pubFuel: sf,
    });
  }

  let unitFuelRefillEst = 0;
  let unitAmmoRefillEst = 0;
  for (const u of ownedUnits) {
    const model = getUnitModel(state, u);
    const inSup = logistics.hexes[hexKey(u.x, u.y)]?.inSupply ?? false;
    if (!inSup) continue;
    const cap = model.supplyCapacity * (u.size / Math.max(1, model.fullSize));
    if (model.fuelPerMove > 0) {
      unitFuelRefillEst += Math.max(0, cap - (u.fuel ?? cap));
    }
    unitAmmoRefillEst += Math.max(0, cap - (u.ammo ?? cap));
  }
  if (unitFuelRefillEst > 0.05) {
    addFlowDetail(derivedSinkMaps.fuel, 'Пополнение баков войск', Number(unitFuelRefillEst.toFixed(1)));
  }
  if (unitAmmoRefillEst > 0.05) {
    addFlowDetail(derivedSinkMaps.ammo, 'Пополнение БК войск', Number(unitAmmoRefillEst.toFixed(1)));
  }

  // 9. Per-City B2G Auto-Procurement for any remaining State Deficits
  let totalB2GStateSales = b2gTradeCredits;
  if (autoProcure && b2gRemainingBudget > 0.01) {
    for (const c of ownedCities) {
      const fl = getCityFlow(c.id);
      const keysToCheck: PhysicalResourceKey[] = ['food', 'fuel', ...RAW_RESOURCE_LIST];
      for (const key of keysToCheck) {
        if (b2gRemainingBudget <= 0.01) break;
        const deficitAmt = fl.deficits[key] ?? 0;
        if (deficitAmt <= 0.05) continue;
        const privSurp = getCityStockVal(c.id, 'private', key);
        if (privSurp <= 0.05) continue;
        const cat = getPhysicalResourceCategory(key);
        const price = getCityPrice(c.id, cat, key);
        const qty = Math.min(deficitAmt, privSurp, b2gRemainingBudget / price);
        if (qty <= 0.01) continue;
        const cost = Number((qty * price).toFixed(2));
        b2gRemainingBudget = Math.max(0, b2gRemainingBudget - cost);
        totalB2GStateSales += cost;
        b2gTradeCredits += cost;
        b2gCreditsByCity.set(c.id, (b2gCreditsByCity.get(c.id) ?? 0) + cost);
        b2gTradeLines.push({
          cityId: c.id,
          key,
          qty,
          unitPrice: price,
          gross: cost,
          tag: 'дефицит',
        });
        pushMarketTrade(c.id, key, 'public', 'buy', qty, cost);
        pushMarketTrade(c.id, key, 'private', 'sell', qty, cost);

        addCityCons(c.id, 'private', key, qty);
        addCityProd(c.id, 'public', key, qty, 'Автозакупка у частников (B2G)');
        addCityCons(c.id, 'public', key, qty);
        fl.deficits[key] = Math.max(0, Number((deficitAmt - qty).toFixed(2)));
        totalPublicFoodShortfall = Math.max(0, totalPublicFoodShortfall - (key === 'food' ? qty : 0));
      }
    }
  }

  const foodDeficit = totalPublicFoodShortfall > 0.25;
  const totalFoodNeedAll = ownedCities.reduce((s, c) => s + (foodNeedByCity.get(c.id) ?? 0), 0);
  const totalFoodDelivAll = ownedCities.reduce(
    (s, c) => s + (foodPrivSoldByCity.get(c.id) ?? 0) + (foodPubDelivByCity.get(c.id) ?? 0),
    0
  );
  const foodAdequacy =
    totalFoodNeedAll > 0 ? Math.min(1, Math.max(0.15, totalFoodDelivAll / totalFoodNeedAll)) : 1;

  // 10. Per-City B2C Retail Market Value Breakdown
  const cityPrivGoodsVal = new Map<string, number>();
  const cityStateGoodsVal = new Map<string, number>();

  for (const c of ownedCities) {
    const pFood = foodPrivSoldByCity.get(c.id) ?? 0;
    const sFood = foodPubDelivByCity.get(c.id) ?? 0;
    const pWat = waterPrivSoldByCity.get(c.id) ?? 0;
    const sWat = waterPubDeliveredByCity.get(c.id) ?? 0;
    const hd = cityHeatingDeliv.get(c.id)!;

    const pVal =
      pFood * getCityPrice(c.id, 'derived', 'food') +
      pWat * getCityPrice(c.id, 'raw', 'water') +
      hd.privCoal * getCityPrice(c.id, 'raw', 'coal') +
      hd.privFuel * getCityPrice(c.id, 'derived', 'fuel');

    const sVal =
      sFood * getCityPrice(c.id, 'derived', 'food') +
      sWat * getCityPrice(c.id, 'raw', 'water') +
      hd.pubCoal * getCityPrice(c.id, 'raw', 'coal') +
      hd.pubFuel * getCityPrice(c.id, 'derived', 'fuel');

    cityPrivGoodsVal.set(c.id, pVal);
    cityStateGoodsVal.set(c.id, sVal);
  }

  // 10.5 External Trade with Free Villages from Regional City's Private Warehouse
  // Villages buy ONLY processed goods (explicit allowlist); raw resources are forbidden.
  const villagePartnerMap = getVillageTradePartnerMap(state, true);
  const pairedVillages: {
    village: Village;
    city: City;
    steel: number;
    fuel: number;
    hitech: number;
    goods: number;
  }[] = [];
  for (const v of state.villages) {
    const partner = villagePartnerMap.get(v.id);
    if (!partner || partner.owner !== faction) continue;
    const popK = v.pop / 1000;
    pairedVillages.push({
      village: v,
      city: partner,
      steel: popK * VILLAGE_DEMAND_PER_1K.steel,
      fuel: popK * VILLAGE_DEMAND_PER_1K.fuel,
      hitech: popK * VILLAGE_DEMAND_PER_1K.hitech,
      goods: popK * VILLAGE_DEMAND_PER_1K.goods,
    });
  }

  const villageGrossByCity = new Map<string, number>();
  const villagePotentialGrossByCity = new Map<string, number>();
  const villageSalesTaxByCity = new Map<string, number>();
  const villageNetRevByCity = new Map<string, number>();
  const villageVolByCity = new Map<string, number>();
  const villageTradeBreakdown = { steel: 0, fuel: 0, hitech: 0, goods: 0 };
  let villageTradeVolume = 0;
  let villageTradeCredits = 0;
  let villageTradeNetCredits = 0;
  let villageTradeSalesTax = 0;

  if (pairedVillages.length > 0) {
    const tradeKeys: Array<{
      key: 'steel' | 'fuel' | 'hitech' | 'goods';
      category: 'raw' | 'derived';
    }> = [
      { key: 'steel', category: 'derived' },
      { key: 'fuel', category: 'derived' },
      { key: 'hitech', category: 'derived' },
      { key: 'goods', category: 'derived' },
    ];
    // Estimate all requested village purchases first, then allocate each city's
    // revenue cap proportionally across goods instead of prioritizing by loop order.
    for (const { key, category } of tradeKeys) {
      for (const item of pairedVillages) {
        const rawAvail = getCityStockVal(item.city.id, 'private', key);
        const reserve = item.city.privateSectorOnly
          ? key === 'steel'
            ? 80
            : key === 'hitech'
              ? 5
              : 0
          : 0;
        const available = Math.max(0, rawAvail - reserve);
        const unitPrice = getCityPrice(item.city.id, category, key) * VILLAGE_TRADE_PRICE_MULT;
        const potential = Math.min(available, item[key]) * unitPrice;
        villagePotentialGrossByCity.set(item.city.id, (villagePotentialGrossByCity.get(item.city.id) ?? 0) + potential);
      }
    }
    for (const { key, category } of tradeKeys) {
      for (const item of pairedVillages) {
        const unitPrice = getCityPrice(item.city.id, category, key) * VILLAGE_TRADE_PRICE_MULT;
        const rawAvail = getCityStockVal(item.city.id, 'private', key);
        const neutralReserve = item.city.privateSectorOnly
          ? key === 'steel'
            ? 80
            : key === 'hitech'
              ? 5
              : 0
          : 0;
        const avail = Math.max(0, rawAvail - neutralReserve);
        const revenueCap = 80 + item.city.pop / 2000;
        const potentialGross = villagePotentialGrossByCity.get(item.city.id) ?? 0;
        const requestedGross = Math.min(avail, item[key]) * unitPrice;
        const allocatedRevenue = potentialGross > 0
          ? Math.min(revenueCap, potentialGross) * (requestedGross / potentialGross)
          : 0;
        const sold = Number((Math.floor(Math.min(avail, item[key], unitPrice > 0 ? allocatedRevenue / unitPrice : 0) * 10) / 10).toFixed(1));
        if (sold <= 0.05) continue;
        addCityCons(item.city.id, 'private', key, sold);
        const gross = sold * unitPrice;
        pushMarketTrade(item.city.id, key, 'private', 'sell', sold, gross);
        villageGrossByCity.set(item.city.id, (villageGrossByCity.get(item.city.id) ?? 0) + gross);
        villageVolByCity.set(item.city.id, (villageVolByCity.get(item.city.id) ?? 0) + sold);
        villageTradeBreakdown[key] = Number((villageTradeBreakdown[key] + sold).toFixed(1));
        villageTradeVolume += sold;
        let vGoods = villageTaxByGoodByCity.get(item.city.id);
        if (!vGoods) {
          vGoods = new Map();
          villageTaxByGoodByCity.set(item.city.id, vGoods);
        }
        const prevG = vGoods.get(key) ?? { qty: 0, gross: 0, tax: 0 };
        prevG.qty += sold;
        prevG.gross += gross;
        prevG.tax += gross * (item.city.policy.salesTaxRate / 100);
        vGoods.set(key, prevG);
      }
    }
    for (const c of ownedCities) {
      const gross = Number((villageGrossByCity.get(c.id) ?? 0).toFixed(1));
      if (gross <= 0) continue;
      const tax = Number((gross * (c.policy.salesTaxRate / 100)).toFixed(1));
      const net = Number(Math.max(0, gross - tax).toFixed(1));
      villageSalesTaxByCity.set(c.id, tax);
      villageNetRevByCity.set(c.id, net);
      villageTradeCredits += gross;
      villageTradeSalesTax += tax;
      villageTradeNetCredits += net;
    }
  }

  // Energy Grid Tariff Settlement (dynamic per-city service price)
  const avgEnergyTariff =
    ownedCities.length > 0
      ? ownedCities.reduce((s, c) => s + getCityServicePrice(c, 'energy'), 0) / ownedCities.length
      : ENERGY_TARIFF_PRICE;
  const avgLogisticsTariff =
    ownedCities.length > 0
      ? ownedCities.reduce((s, c) => s + getCityServicePrice(c, 'logistics'), 0) / ownedCities.length
      : LOGISTICS_TARIFF_PRICE;
  const desiredEnergyPayoutTotal =
    pubBoughtPrivEnergy > 0.05 ? Number((pubBoughtPrivEnergy * avgEnergyTariff).toFixed(1)) : 0;
  const desiredEnergyBillTotal =
    privBoughtPubEnergy > 0.05 ? Number((privBoughtPubEnergy * avgEnergyTariff).toFixed(1)) : 0;

  if (desiredEnergyBillTotal > 0) {
    const totalPrivNeed = Math.max(
      1e-6,
      Array.from(privEnergyNeedByCity.values()).reduce((s, v) => s + v, 0)
    );
    for (const c of ownedCities) {
      const share = (privEnergyNeedByCity.get(c.id) ?? 0) / totalPrivNeed;
      if (share > 0) {
        addEnergyBillSpend(c.id, desiredEnergyBillTotal * share);
      }
    }
  }

  // Logistics Tariff Settlement (mirrors Energy)
  const desiredLogisticsPayoutTotal =
    pubBoughtPrivLis > 0.05 ? Number((pubBoughtPrivLis * avgLogisticsTariff).toFixed(1)) : 0;
  const desiredLogisticsBillTotal =
    privBoughtPubLis > 0.05 ? Number((privBoughtPubLis * avgLogisticsTariff).toFixed(1)) : 0;

  if (desiredLogisticsBillTotal > 0) {
    const totalPrivLisNeed = Math.max(
      1e-6,
      Array.from(privLisNeedByCity.values()).reduce((s, v) => s + v, 0)
    );
    for (const c of ownedCities) {
      const share = (privLisNeedByCity.get(c.id) ?? 0) / totalPrivLisNeed;
      if (share > 0) {
        addLogisticsBillSpend(c.id, desiredLogisticsBillTotal * share);
      }
    }
  }

  // Pre-compute social stats, QoL, and demographics
  const regionSocialMap = new Map<
    string,
    {
      civTier: CivTier;
      hasRiver: boolean;
      health: number;
      safety: number;
      entertainment: number;
      heatingNeed: number;
      heatingSatisfied: number;
      fuelNeed: number;
      fuelSatisfied: number;
      qol: number;
      breakdown: QoLBreakdown;
      demo: ReturnType<typeof computeDemographicsForecast>;
      housingCap: number;
      privCount: number;
    }
  >();
  let qolWeightedSum = 0;

  for (const c of ownedCities) {
    const regTiles = tilesByRegion.get(c.id) ?? [];
    let privCount = 0;
    for (const t of regTiles) {
      for (const b of t.buildings) {
        if (b.ownership === 'private') privCount++;
      }
    }
    const civTier = civTierByCity.get(c.id) ?? 0;
    const hasRiver = cityHasRiverMap.get(c.id) ?? false;
    const localWaterRatio = localWaterRatioByCity.get(c.id) ?? 1.0;
    const localFoodAdequacy = foodAdequacyByCity.get(c.id) ?? 1.0;
    const unitsInRegion = ownedUnits.filter((u) => hexDistance(u.x, u.y, c.x, c.y, state.width) <= 3).length;
    const housingCap = getCityHousingPopCap(state, c.id);
    const secBreakdown = computeCitySecurityBreakdown(state, c, {
      civTierOverride: civTier,
      armyUnitsOverride: unitsInRegion,
    });
    const { health, safety, entertainment } = computeRegionSocialStats(
      c,
      regTiles,
      unitsInRegion,
      localWaterRatio,
      localFoodAdequacy,
      housingCap,
      secBreakdown.safety
    );
    const heatingNeed = heatingNeedByCity.get(c.id) ?? 0;
    const heatingSatisfied = heatingSatByCity.get(c.id) ?? 1;
    const fuelNeed = fuelNeedByCity.get(c.id) ?? 0;
    const fuelSatisfied = fuelSatByCity.get(c.id) ?? 1;

    const { qol, breakdown } = computeCityQoL(
      c,
      civTier,
      localFoodAdequacy,
      localWaterRatio,
      pubEnergyRatio,
      heatingSatisfied,
      fuelSatisfied,
      health,
      safety,
      entertainment,
      housingCap,
      secBreakdown.safetyScore
    );
    const localFoodDeficit = (getCityFlow(c.id).deficits.food ?? 0) > 0.25;
    const demo = computeDemographicsForecast(c, qol, health, localFoodDeficit, localWaterRatio, housingCap);
    qolWeightedSum += qol * c.pop;
    regionSocialMap.set(c.id, {
      civTier,
      hasRiver,
      health,
      safety,
      entertainment,
      heatingNeed,
      heatingSatisfied,
      fuelNeed,
      fuelSatisfied,
      qol,
      breakdown,
      demo,
      housingCap,
      privCount,
    });
  }

  // 11. Closed-Loop Monetary Settlement per City
  const totalPrivEnergyProd = Array.from(privEnergyProdByCity.values()).reduce((s, v) => s + v, 0);
  const totalPrivLisProd = Array.from(privLisGenByCity.values()).reduce((s, v) => s + v, 0);
  const ruinsStateCredits = derivedProduced.credits;

  interface SettledCityMoney {
    publicWagesCost: number;
    subsidyCost: number;
    citizenSpending: number;
    salesTaxCollected: number;
    stateRetailCredits: number;
    privateRetailRevenue: number;
    privateStateSalesRevenue: number;
    privateEnergyRevenue: number;
    privateLogisticsRevenue: number;
    privateRuinsRevenue: number;
    privateVillageTradeRevenue: number;
    privateRevenue: number;
    privateMaterialSpend: number;
    privateWagesPaid: number;
    effectivePrivateWage: number;
    privateDividends: number;
    privatePoolPayrollDraw: number;
    privatePoolSaveEst: number;
    incomeTaxCollected: number;
    spendScale: number;
    collectScale: number;
    actualCityEBill: number;
    actualCityLBill: number;
    cityEnergyShare: number;
    cityLogisticsShare: number;
  }

  const settleMonetaryPass = (payRatio: number) => {
    const cityB2CPriv = new Map<string, number>();
    const cityMoneyDraft = new Map<
      string,
      {
        publicWagesCost: number;
        subsidyCost: number;
        citizenSpending: number;
        salesTaxCollected: number;
        stateRetailCredits: number;
        spendScale: number;
      }
    >();

    let totalPrivRetailPool = 0;
    let totalStateRetailPool = 0;
    let totalSalesTax = 0;

    for (const c of ownedCities) {
      const labor = laborByCity.get(c.id)!;
      const publicWagesCost = Number(
        (((labor.publicWorkers / 1000) * (getPublicClassWageRateCents(c, 'workers') / 100)) * payRatio).toFixed(1)
      );
      const subsidyCost = Number((c.policy.subsidyPerTurn * payRatio).toFixed(1));

      const cashBeforeSpend = c.privateEco.citizenCredits + publicWagesCost;
      const pVal = cityPrivGoodsVal.get(c.id) ?? 0;
      const sVal = cityStateGoodsVal.get(c.id) ?? 0;
      const desiredSpend = pVal + sVal;
      const maxAffordableSpend = cashBeforeSpend * 0.55;
      const spendScale = desiredSpend > 0 ? Math.min(1, maxAffordableSpend / desiredSpend) : 0;

      const citizenSpending = Number((desiredSpend * spendScale).toFixed(1));
      const citizenSalesTax = Number((citizenSpending * (c.policy.salesTaxRate / 100)).toFixed(1));
      const privGross = pVal * spendScale;
      const privAfterTax = Number((privGross * (1 - c.policy.salesTaxRate / 100)).toFixed(1));
      const stateRetailCredits = Number(
        Math.max(0, citizenSpending - citizenSalesTax - privAfterTax).toFixed(1)
      );
      const cityVillageSalesTax = villageSalesTaxByCity.get(c.id) ?? 0;
      const salesTaxCollected = Number((citizenSalesTax + cityVillageSalesTax).toFixed(1));

      cityB2CPriv.set(c.id, privAfterTax);
      totalPrivRetailPool += privAfterTax;
      totalStateRetailPool += stateRetailCredits;
      totalSalesTax += salesTaxCollected;

      cityMoneyDraft.set(c.id, {
        publicWagesCost,
        subsidyCost,
        citizenSpending,
        salesTaxCollected,
        stateRetailCredits,
        spendScale,
      });
    }

    const energyPayoutActual = Number((desiredEnergyPayoutTotal * payRatio).toFixed(1));
    const logisticsPayoutActual = Number((desiredLogisticsPayoutTotal * payRatio).toFixed(1));
    const settled = new Map<string, SettledCityMoney>();
    let totalIncomeTax = 0;
    let totalPublicWages = 0;
    let totalSubsidies = 0;
    let totalB2PCollected = 0;
    let totalEnergyBillCollected = 0;
    let totalLogisticsBillCollected = 0;

    for (const c of ownedCities) {
      const labor = laborByCity.get(c.id)!;
      const draft = cityMoneyDraft.get(c.id)!;

      // Local city private business receives its own city's B2C retail + local B2G sales + energy + logistics + ruins + villages
      const privateRetailRevenue = Number((cityB2CPriv.get(c.id) ?? 0).toFixed(1));
      const privateStateSalesRevenue = Number((b2gCreditsByCity.get(c.id) ?? 0).toFixed(1));
      const energyShare =
        totalPrivEnergyProd > 0.01 ? (privEnergyProdByCity.get(c.id) ?? 0) / totalPrivEnergyProd : 0;
      const privateEnergyRevenue = Number((energyPayoutActual * energyShare).toFixed(1));
      const logisticsShare =
        totalPrivLisProd > 0.01 ? (privLisGenByCity.get(c.id) ?? 0) / totalPrivLisProd : 0;
      const privateLogisticsRevenue = Number((logisticsPayoutActual * logisticsShare).toFixed(1));
      const privateRuinsRevenue = Number((ruinsPrivateCreditsByCity.get(c.id) ?? 0).toFixed(1));
      const privateVillageTradeRevenue = Number((villageNetRevByCity.get(c.id) ?? 0).toFixed(1));

      const privateRevenue = Number(
        (
          privateRetailRevenue +
          privateStateSalesRevenue +
          privateEnergyRevenue +
          privateLogisticsRevenue +
          privateRuinsRevenue +
          privateVillageTradeRevenue
        ).toFixed(1)
      );

      const cityB2p = b2pSpendByCity.get(c.id) ?? 0;
      const cityEBill = energyBillByCity.get(c.id) ?? 0;
      const cityLBill = logisticsBillByCity.get(c.id) ?? 0;
      const rawMatSpend = cityB2p + cityEBill + cityLBill;
      const maxMatSpend = privateRevenue + c.privateEco.regionalPool;
      const collectScale = rawMatSpend > 0 ? Math.min(1, maxMatSpend / rawMatSpend) : 0;
      const actualCityB2p = Number((cityB2p * collectScale).toFixed(1));
      const actualCityEBill = Number((cityEBill * collectScale).toFixed(1));
      const actualCityLBill = Number((cityLBill * collectScale).toFixed(1));
      const privateMaterialSpend = Number(
        (actualCityB2p + actualCityEBill + actualCityLBill).toFixed(1)
      );

      const operatingRevenue = Math.max(0, Number((privateRevenue - privateMaterialSpend).toFixed(1)));
      const extraPoolMaterialSpend = Math.max(
        0,
        Number((privateMaterialSpend - privateRevenue).toFixed(1))
      );
      const remainingPoolAfterMat = Math.max(0, c.privateEco.regionalPool - extraPoolMaterialSpend);

      const desiredPrivateWages = (labor.privateWorkers / 1000) * labor.privateWage;
      const workingCapBuffer = Number((remainingPoolAfterMat * 0.5).toFixed(1));
      const maxPayroll = operatingRevenue + workingCapBuffer;
      const privateWagesPaid = Number(Math.min(maxPayroll, desiredPrivateWages).toFixed(1));
      const effectivePrivateWage =
        labor.privateWorkers > 0
          ? Number(
              Math.min(labor.privateWage, privateWagesPaid / (labor.privateWorkers / 1000)).toFixed(1)
            )
          : 0;

      const privatePoolPayrollDraw = Number(Math.max(0, privateWagesPaid - operatingRevenue).toFixed(1));
      const privateNet = Math.max(0, Number((operatingRevenue - privateWagesPaid).toFixed(1)));
      const privateDividends = privateNet > 0 ? Number((privateNet * 0.65).toFixed(1)) : 0;
      const privateRetained = Number((privateNet - privateDividends).toFixed(1));
      const privatePoolSaveEst = Number(
        (privateRetained + draft.subsidyCost - privatePoolPayrollDraw - extraPoolMaterialSpend).toFixed(1)
      );

      const grossCitizenIncome = draft.publicWagesCost + privateWagesPaid + privateDividends;
      const incomeTaxCollected = Number((grossCitizenIncome * (c.policy.incomeTaxRate / 100)).toFixed(1));

      totalIncomeTax += incomeTaxCollected;
      totalPublicWages += draft.publicWagesCost;
      totalSubsidies += draft.subsidyCost;
      totalB2PCollected += actualCityB2p;
      totalEnergyBillCollected += actualCityEBill;
      totalLogisticsBillCollected += actualCityLBill;

      settled.set(c.id, {
        publicWagesCost: draft.publicWagesCost,
        subsidyCost: draft.subsidyCost,
        citizenSpending: draft.citizenSpending,
        salesTaxCollected: draft.salesTaxCollected,
        stateRetailCredits: draft.stateRetailCredits,
        privateRetailRevenue,
        privateStateSalesRevenue,
        privateEnergyRevenue,
        privateLogisticsRevenue,
        privateRuinsRevenue,
        privateVillageTradeRevenue,
        privateRevenue,
        privateMaterialSpend,
        privateWagesPaid,
        effectivePrivateWage,
        privateDividends,
        privatePoolPayrollDraw,
        privatePoolSaveEst,
        incomeTaxCollected,
        spendScale: draft.spendScale,
        collectScale,
        actualCityEBill,
        actualCityLBill,
        cityEnergyShare: energyShare,
        cityLogisticsShare: logisticsShare,
      });
    }

    const totalTreasuryInflows =
      ruinsStateCredits +
      totalIncomeTax +
      totalSalesTax +
      totalStateRetailPool +
      totalB2PCollected +
      totalEnergyBillCollected +
      totalLogisticsBillCollected;
    const totalTreasuryOutflows =
      totalPublicWages +
      totalSubsidies +
      totalB2GStateSales +
      energyPayoutActual +
      logisticsPayoutActual;

    return {
      settled,
      totalPrivRetailPool,
      totalStateRetailPool,
      totalSalesTax,
      totalIncomeTax,
      totalPublicWages,
      totalSubsidies,
      energyPayoutActual,
      logisticsPayoutActual,
      totalB2PCollected,
      totalEnergyBillCollected,
      totalLogisticsBillCollected,
      totalTreasuryInflows,
      totalTreasuryOutflows,
    };
  };

  let treasuryPayRatio = 1;
  let monetary = settleMonetaryPass(1);
  const availCashPass1 = stockpile.derived.credits + monetary.totalTreasuryInflows;
  if (monetary.totalTreasuryOutflows > availCashPass1 + 0.05) {
    for (let iter = 0; iter < 3; iter++) {
      const avail = stockpile.derived.credits + monetary.totalTreasuryInflows - totalB2GStateSales;
      const scalableDesired =
        ownedCities.reduce((s, c) => {
          const labor = laborByCity.get(c.id)!;
          return (
            s +
            (labor.publicWorkers / 1000) * (getPublicClassWageRateCents(c, 'workers') / 100) +
            c.policy.subsidyPerTurn
          );
        }, 0) +
        desiredEnergyPayoutTotal +
        desiredLogisticsPayoutTotal;
      treasuryPayRatio =
        scalableDesired > 0 ? Math.max(0, Math.min(1, avail / scalableDesired)) : 1;
      monetary = settleMonetaryPass(treasuryPayRatio);
    }
  }

  const actualB2PCredits = monetary.totalB2PCollected;
  const actualGridBillCredits = monetary.totalEnergyBillCollected;
  const actualLogisticsBillCredits = monetary.totalLogisticsBillCollected;

  derivedProduced.credits +=
    monetary.totalIncomeTax +
    monetary.totalSalesTax +
    monetary.totalStateRetailPool +
    actualB2PCredits +
    actualGridBillCredits +
    actualLogisticsBillCredits;
  derivedConsumed.credits +=
    monetary.totalPublicWages +
    monetary.totalSubsidies +
    totalB2GStateSales +
    monetary.energyPayoutActual +
    monetary.logisticsPayoutActual;

  addFlowDetail(derivedSourceMaps.credits, 'Подоходный налог', monetary.totalIncomeTax);
  addFlowDetail(derivedSourceMaps.credits, 'Торговый налог', monetary.totalSalesTax);
  addFlowDetail(derivedSourceMaps.credits, 'Госрозница населению', monetary.totalStateRetailPool);
  addFlowDetail(derivedSourceMaps.credits, 'Продажа сырья/топлива частникам (B2P)', actualB2PCredits);
  addFlowDetail(derivedSourceMaps.credits, 'Оплата госэнергии частниками', actualGridBillCredits);
  addFlowDetail(derivedSourceMaps.credits, 'Оплата гослуг логистики частниками', actualLogisticsBillCredits);
  addFlowDetail(derivedSinkMaps.credits, 'Зарплаты госсектора', monetary.totalPublicWages);
  addFlowDetail(derivedSinkMaps.credits, 'Региональные субсидии', monetary.totalSubsidies);
  addFlowDetail(derivedSinkMaps.credits, 'Госзакупки у частн. сектора (B2G)', totalB2GStateSales);
  addFlowDetail(derivedSinkMaps.credits, 'Закупка частной электроэнергии', monetary.energyPayoutActual);
  addFlowDetail(derivedSinkMaps.credits, 'Закупка частной логистики', monetary.logisticsPayoutActual);

  // Build granular tooltip metadata for all credit income/expense entries
  const fmtUnit = (n: number) => n.toFixed(n >= 10 ? 1 : 2);
  const fmtInt = (n: number) => Math.round(n).toLocaleString('ru-RU');

  // 1) Государственная розница населению (by good)
  {
    const retailAgg = new Map<PhysicalResourceKey, { qty: number; gross: number; net: number }>();
    let totalGross = 0;
    const goodsSpec: Array<{ key: PhysicalResourceKey; cat: 'raw' | 'derived'; qtyOf: (c: City) => number }> = [
      { key: 'food', cat: 'derived', qtyOf: (c) => foodPubDelivByCity.get(c.id) ?? 0 },
      { key: 'water', cat: 'raw', qtyOf: (c) => waterPubDeliveredByCity.get(c.id) ?? 0 },
      { key: 'coal', cat: 'raw', qtyOf: (c) => cityHeatingDeliv.get(c.id)?.pubCoal ?? 0 },
      { key: 'fuel', cat: 'derived', qtyOf: (c) => cityHeatingDeliv.get(c.id)?.pubFuel ?? 0 },
    ];
    for (const c of ownedCities) {
      const m = monetary.settled.get(c.id);
      if (!m || m.spendScale <= 0) continue;
      const taxFactor = 1 - c.policy.salesTaxRate / 100;
      for (const g of goodsSpec) {
        const rawQty = g.qtyOf(c);
        const qty = rawQty * m.spendScale;
        if (qty <= 0.01) continue;
        const gross = qty * getCityPrice(c.id, g.cat, g.key);
        const net = gross * taxFactor;
        totalGross += gross;
        const cur = retailAgg.get(g.key) ?? { qty: 0, gross: 0, net: 0 };
        cur.qty += qty;
        cur.gross += gross;
        cur.net += net;
        retailAgg.set(g.key, cur);
      }
    }
    const subDetails: ResourceFlowSubDetail[] = [...retailAgg.entries()]
      .map(([key, v]) => {
        const unitNet = v.qty > 0 ? v.net / v.qty : 0;
        return {
          label: getPhysicalResourceName(key),
          amount: Number(v.net.toFixed(1)),
          detail: `${v.qty.toFixed(1)} ед · ${fmtUnit(unitNet)} Кр/ед`,
          tone: 'pos' as const,
        };
      })
      .filter((d) => (d.amount ?? 0) > 0)
      .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
    if (subDetails.length > 0) {
      const taxDiff = Math.max(0, totalGross - monetary.totalStateRetailPool);
      creditsSourceMeta.set('Госрозница населению', {
        subTitle: 'Проданные товары (чист. выручка)',
        subDetails,
        note: taxDiff > 0.05
          ? `Брутто: ${totalGross.toFixed(1)} Кр · торговый налог учтён отдельно (−${taxDiff.toFixed(1)} Кр)`
          : 'Доход за единицу указан после вычета торгового налога',
      });
    }
  }

  // 2) Подоходный налог (by source + city rates)
  {
    let taxFromPubWages = 0;
    let basePubWages = 0;
    let taxFromPrivWages = 0;
    let basePrivWages = 0;
    let taxFromDivs = 0;
    let baseDivs = 0;
    const rateParts: string[] = [];
    for (const c of ownedCities) {
      const m = monetary.settled.get(c.id);
      if (!m) continue;
      const r = c.policy.incomeTaxRate / 100;
      taxFromPubWages += m.publicWagesCost * r;
      basePubWages += m.publicWagesCost;
      taxFromPrivWages += m.privateWagesPaid * r;
      basePrivWages += m.privateWagesPaid;
      taxFromDivs += m.privateDividends * r;
      baseDivs += m.privateDividends;
      rateParts.push(`${c.name}: ${c.policy.incomeTaxRate}%`);
    }
    const subDetails: ResourceFlowSubDetail[] = [
      { label: 'С зарплат госсектора', amount: Number(taxFromPubWages.toFixed(1)), detail: `база ${basePubWages.toFixed(1)} Кр`, tone: 'pos' as const },
      { label: 'С зарплат частного сектора', amount: Number(taxFromPrivWages.toFixed(1)), detail: `база ${basePrivWages.toFixed(1)} Кр`, tone: 'pos' as const },
      { label: 'С дивидендов бизнеса', amount: Number(taxFromDivs.toFixed(1)), detail: `база ${baseDivs.toFixed(1)} Кр`, tone: 'pos' as const },
    ].filter((d) => (d.amount ?? 0) > 0).sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
    if (subDetails.length > 0) {
      creditsSourceMeta.set('Подоходный налог', {
        subTitle: 'По источникам дохода граждан',
        subDetails,
        note: `Ставки: ${rateParts.join(', ')}`,
      });
    }
  }

  // 3) Торговый налог (by good for retail & village trade)
  {
    const salesAgg = new Map<string, { label: string; qty: number; gross: number; tax: number }>();
    const pushSales = (id: string, label: string, qty: number, gross: number, tax: number) => {
      if (tax <= 0.01) return;
      const cur = salesAgg.get(id) ?? { label, qty: 0, gross: 0, tax: 0 };
      cur.qty += qty;
      cur.gross += gross;
      cur.tax += tax;
      salesAgg.set(id, cur);
    };
    for (const c of ownedCities) {
      const m = monetary.settled.get(c.id);
      if (!m) continue;
      const rate = c.policy.salesTaxRate / 100;
      const hd = cityHeatingDeliv.get(c.id)!;
      const retailItems: Array<[PhysicalResourceKey, number]> = [
        ['food', ((foodPrivSoldByCity.get(c.id) ?? 0) + (foodPubDelivByCity.get(c.id) ?? 0)) * m.spendScale],
        ['water', ((waterPrivSoldByCity.get(c.id) ?? 0) + (waterPubDeliveredByCity.get(c.id) ?? 0)) * m.spendScale],
        ['coal', (hd.privCoal + hd.pubCoal) * m.spendScale],
        ['fuel', (hd.privFuel + hd.pubFuel) * m.spendScale],
      ];
      for (const [k, qty] of retailItems) {
        if (qty <= 0.01) continue;
        const price = getCityPrice(c.id, getPhysicalResourceCategory(k), k);
        const gross = qty * price;
        pushSales(`r_${k}`, `Розница: ${getPhysicalResourceName(k)}`, qty, gross, gross * rate);
      }
      const vGoods = villageTaxByGoodByCity.get(c.id);
      if (vGoods) {
        for (const [k, v] of vGoods.entries()) {
          pushSales(`v_${k}`, `Деревни: ${getPhysicalResourceName(k)}`, v.qty, v.gross, v.tax);
        }
      }
    }
    const subDetails: ResourceFlowSubDetail[] = [...salesAgg.values()]
      .map((v) => ({
        label: v.label,
        amount: Number(v.tax.toFixed(1)),
        detail: `${v.qty.toFixed(1)} ед · ${fmtUnit(v.qty > 0 ? v.tax / v.qty : 0)} Кр/ед`,
        tone: 'pos' as const,
      }))
      .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
    if (subDetails.length > 0) {
      const rateParts = ownedCities.map((c) => `${c.name}: ${c.policy.salesTaxRate}%`);
      creditsSourceMeta.set('Торговый налог', {
        subTitle: 'По товарным группам',
        subDetails,
        note: `Ставки: ${rateParts.join(', ')}`,
      });
    }
  }

  // 4) Продажа сырья/топлива частникам (B2P)
  if (b2pTradeLines.length > 0) {
    const agg = new Map<PhysicalResourceKey, { qty: number; credits: number; tags: Set<string> }>();
    for (const ln of b2pTradeLines) {
      const scale = monetary.settled.get(ln.cityId)?.collectScale ?? 1;
      const credits = ln.gross * scale;
      if (credits <= 0.01) continue;
      const cur = agg.get(ln.key) ?? { qty: 0, credits: 0, tags: new Set() };
      cur.qty += ln.qty;
      cur.credits += credits;
      cur.tags.add(ln.tag);
      agg.set(ln.key, cur);
    }
    const subDetails: ResourceFlowSubDetail[] = [...agg.entries()]
      .map(([k, v]) => ({
        label: getPhysicalResourceName(k),
        amount: Number(v.credits.toFixed(1)),
        detail: `${v.qty.toFixed(1)} ед · ${fmtUnit(v.qty > 0 ? v.credits / v.qty : 0)} Кр/ед (${[...v.tags].join(', ')})`,
        tone: 'pos' as const,
      }))
      .filter((d) => (d.amount ?? 0) > 0)
      .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
    if (subDetails.length > 0) {
      creditsSourceMeta.set('Продажа сырья/топлива частникам (B2P)', {
        subTitle: 'Продано частным предприятиям',
        subDetails,
      });
    }
  }

  // 5) Оплата госэнергии частниками
  if (actualGridBillCredits > 0.01) {
    const totalPrivNeed = Math.max(
      1e-6,
      Array.from(privEnergyNeedByCity.values()).reduce((s, v) => s + v, 0)
    );
    const subDetails: ResourceFlowSubDetail[] = [];
    for (const c of ownedCities) {
      const m = monetary.settled.get(c.id);
      if (!m || m.actualCityEBill <= 0.01) continue;
      const share = (privEnergyNeedByCity.get(c.id) ?? 0) / totalPrivNeed;
      const units = privBoughtPubEnergy * share;
      const effRate = units > 0.01 ? m.actualCityEBill / units : avgEnergyTariff;
      subDetails.push({
        label: c.name,
        amount: Number(m.actualCityEBill.toFixed(1)),
        detail: `${units.toFixed(1)} ед · ${fmtUnit(effRate)} Кр/ед`,
        tone: 'pos' as const,
      });
    }
    subDetails.sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
    if (subDetails.length > 0) {
      creditsSourceMeta.set('Оплата госэнергии частниками', {
        subTitle: 'По городам',
        subDetails,
        note: `Текущий энерготариф: ${fmtUnit(avgEnergyTariff)} Кр/ед (баз. ${fmtUnit(ENERGY_TARIFF_PRICE)})`,
      });
    }
  }

  // 6) Оплата гослуг логистики частниками
  if (actualLogisticsBillCredits > 0.01) {
    const totalPrivLisNeed = Math.max(
      1e-6,
      Array.from(privLisNeedByCity.values()).reduce((s, v) => s + v, 0)
    );
    const subDetails: ResourceFlowSubDetail[] = [];
    for (const c of ownedCities) {
      const m = monetary.settled.get(c.id);
      if (!m || m.actualCityLBill <= 0.01) continue;
      const share = (privLisNeedByCity.get(c.id) ?? 0) / totalPrivLisNeed;
      const units = privBoughtPubLis * share;
      const effRate = units > 0.01 ? m.actualCityLBill / units : avgLogisticsTariff;
      subDetails.push({
        label: c.name,
        amount: Number(m.actualCityLBill.toFixed(1)),
        detail: `${units.toFixed(1)} ед · ${fmtUnit(effRate)} Кр/ед`,
        tone: 'pos' as const,
      });
    }
    subDetails.sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
    if (subDetails.length > 0) {
      creditsSourceMeta.set('Оплата гослуг логистики частниками', {
        subTitle: 'По городам',
        subDetails,
        note: `Текущий тариф логистики: ${fmtUnit(avgLogisticsTariff)} Кр/ед (баз. ${fmtUnit(LOGISTICS_TARIFF_PRICE)})`,
      });
    }
  }

  // 7) Переработка руин (утилизатор)
  for (const entry of ruinsCreditsByLabel.values()) {
    if (entry.tiles.length > 0) {
      creditsSourceMeta.set(entry.label, {
        subTitle: 'По точкам утилизации',
        subDetails: entry.tiles
          .sort((a, b) => b.amount - a.amount)
          .map((t) => ({ label: t.label, amount: t.amount, tone: 'pos' as const })),
      });
    }
  }

  // 8) Зарплаты госсектора (by building type)
  if (monetary.totalPublicWages > 0.01) {
    const wageByBld = new Map<string, { wages: number; workers: number; count: number }>();
    for (const c of ownedCities) {
      const labor = laborByCity.get(c.id)!;
      const m = monetary.settled.get(c.id);
      if (!m || m.publicWagesCost <= 0.01 || labor.publicJobsNeeded <= 0) continue;
      const regTiles = tilesByRegion.get(c.id) ?? [];
      for (const t of regTiles) {
        for (const b of t.buildings) {
          if (b.ownership !== 'public') continue;
          const rate = getHexBuildingRate(b);
          if (rate <= 0) continue;
          const jobs = Math.round(getHexBuildingWorkers(b.type, b.level) * rate);
          if (jobs <= 0) continue;
          const share = jobs / labor.publicJobsNeeded;
          const wage = m.publicWagesCost * share;
          const workers = jobs * labor.publicWorkforceRatio;
          const name = HEX_BUILDING_DEFS[b.type].name;
          const cur = wageByBld.get(name) ?? { wages: 0, workers: 0, count: 0 };
          cur.wages += wage;
          cur.workers += workers;
          cur.count += 1;
          wageByBld.set(name, cur);
        }
      }
    }
    const subDetails: ResourceFlowSubDetail[] = [...wageByBld.entries()]
      .map(([name, v]) => {
        const per1k = v.workers > 0 ? (v.wages / v.workers) * 1000 : 0;
        return {
          label: v.count > 1 ? `${name} ×${v.count}` : name,
          amount: Number(v.wages.toFixed(1)),
          detail: `${fmtInt(v.workers)} раб. · ${per1k.toFixed(1)} Кр/1к`,
          tone: 'neg' as const,
        };
      })
      .filter((d) => (d.amount ?? 0) > 0)
      .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
    if (subDetails.length > 0) {
      creditsSinkMeta.set('Зарплаты госсектора', {
        subTitle: 'По типам предприятий',
        subDetails,
        note: treasuryPayRatio < 0.999
          ? `Выплачено ${Math.round(treasuryPayRatio * 100)}% из-за нехватки средств в казне`
          : undefined,
      });
    }
  }

  // 9) Региональные субсидии (by city)
  if (monetary.totalSubsidies > 0.01) {
    const subDetails: ResourceFlowSubDetail[] = ownedCities
      .map((c) => {
        const m = monetary.settled.get(c.id);
        if (!m || m.subsidyCost <= 0.01) return null;
        return {
          label: c.name,
          amount: Number(m.subsidyCost.toFixed(1)),
          detail: m.subsidyCost + 0.05 < c.policy.subsidyPerTurn ? `из ${c.policy.subsidyPerTurn} Кр` : undefined,
          tone: 'neg' as const,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
    if (subDetails.length > 0) {
      creditsSinkMeta.set('Региональные субсидии', {
        subTitle: 'По городам',
        subDetails,
        note: treasuryPayRatio < 0.999
          ? `Выплачено ${Math.round(treasuryPayRatio * 100)}% из-за нехватки средств в казне`
          : undefined,
      });
    }
  }

  // 10) Госзакупки у частного сектора (B2G)
  if (b2gTradeLines.length > 0) {
    const agg = new Map<PhysicalResourceKey, { qty: number; credits: number; tags: Set<string> }>();
    for (const ln of b2gTradeLines) {
      const cur = agg.get(ln.key) ?? { qty: 0, credits: 0, tags: new Set() };
      cur.qty += ln.qty;
      cur.credits += ln.gross;
      cur.tags.add(ln.tag);
      agg.set(ln.key, cur);
    }
    const subDetails: ResourceFlowSubDetail[] = [...agg.entries()]
      .map(([k, v]) => ({
        label: getPhysicalResourceName(k),
        amount: Number(v.credits.toFixed(1)),
        detail: `${v.qty.toFixed(1)} ед · ${fmtUnit(v.qty > 0 ? v.credits / v.qty : 0)} Кр/ед (${[...v.tags].join(', ')})`,
        tone: 'neg' as const,
      }))
      .filter((d) => (d.amount ?? 0) > 0)
      .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
    if (subDetails.length > 0) {
      creditsSinkMeta.set('Госзакупки у частн. сектора (B2G)', {
        subTitle: 'Закупленные товары',
        subDetails,
      });
    }
  }

  // 11) Закупка частной электроэнергии (by city)
  if (monetary.energyPayoutActual > 0.01) {
    const subDetails: ResourceFlowSubDetail[] = [];
    for (const c of ownedCities) {
      const m = monetary.settled.get(c.id);
      if (!m || m.privateEnergyRevenue <= 0.01) continue;
      const units = pubBoughtPrivEnergy * m.cityEnergyShare;
      const effRate = units > 0.01 ? m.privateEnergyRevenue / units : avgEnergyTariff;
      subDetails.push({
        label: c.name,
        amount: Number(m.privateEnergyRevenue.toFixed(1)),
        detail: `${units.toFixed(1)} ед · ${fmtUnit(effRate)} Кр/ед`,
        tone: 'neg' as const,
      });
    }
    subDetails.sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
    if (subDetails.length > 0) {
      creditsSinkMeta.set('Закупка частной электроэнергии', {
        subTitle: 'Выплаты по городам',
        subDetails,
        note: treasuryPayRatio < 0.999
          ? `Выплачено ${Math.round(treasuryPayRatio * 100)}% (тариф ${fmtUnit(avgEnergyTariff)} Кр/ед)`
          : `Тариф: ${fmtUnit(avgEnergyTariff)} Кр/ед`,
      });
    }
  }

  // 12) Закупка частной логистики (by city)
  if (monetary.logisticsPayoutActual > 0.01) {
    const subDetails: ResourceFlowSubDetail[] = [];
    for (const c of ownedCities) {
      const m = monetary.settled.get(c.id);
      if (!m || m.privateLogisticsRevenue <= 0.01) continue;
      const units = pubBoughtPrivLis * m.cityLogisticsShare;
      const effRate = units > 0.01 ? m.privateLogisticsRevenue / units : avgLogisticsTariff;
      subDetails.push({
        label: c.name,
        amount: Number(m.privateLogisticsRevenue.toFixed(1)),
        detail: `${units.toFixed(1)} ед · ${fmtUnit(effRate)} Кр/ед`,
        tone: 'neg' as const,
      });
    }
    subDetails.sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
    if (subDetails.length > 0) {
      creditsSinkMeta.set('Закупка частной логистики', {
        subTitle: 'Выплаты по городам',
        subDetails,
        note: treasuryPayRatio < 0.999
          ? `Выплачено ${Math.round(treasuryPayRatio * 100)}% (тариф ${fmtUnit(avgLogisticsTariff)} Кр/ед)`
          : `Тариф: ${fmtUnit(avgLogisticsTariff)} Кр/ед`,
      });
    }
  }

  let privateWagesTotal = 0;
  let citizenSpendingTotal = 0;
  let citizenCreditsTotal = 0;
  let regionalPoolTotal = 0;
  const regions: RegionEconomySnapshot[] = [];

  for (const c of ownedCities) {
    const labor = laborByCity.get(c.id)!;
    const soc = regionSocialMap.get(c.id)!;
    const m = monetary.settled.get(c.id)!;

    privateWagesTotal += m.privateWagesPaid;
    citizenSpendingTotal += m.citizenSpending;
    citizenCreditsTotal += c.privateEco.citizenCredits;
    regionalPoolTotal += c.privateEco.regionalPool;

    regions.push({
      cityId: c.id,
      cityName: c.name,
      pop: c.pop,
      housingCap: soc.housingCap,
      overcrowded: (c.classes?.specialists?.pop ?? 0) > soc.housingCap,
      qol: soc.qol,
      civTier: soc.civTier,
      health: soc.health,
      safety: soc.safety,
      entertainment: soc.entertainment,
      hasRiver: soc.hasRiver,
      heatingNeed: soc.heatingNeed,
      heatingSatisfied: Number(soc.heatingSatisfied.toFixed(2)),
      fuelNeed: soc.fuelNeed,
      fuelSatisfied: Number(soc.fuelSatisfied.toFixed(2)),
      qolBreakdown: soc.breakdown,
      birthsEst: soc.demo.births,
      deathsEst: soc.demo.deaths,
      overcrowdingDeathsEst: soc.demo.overcrowdingDeaths,
      starvationDeathsEst: soc.demo.starvationDeaths,
      availableWorkers: labor.availableWorkers,
      publicJobsNeeded: labor.publicJobsNeeded,
      privateJobsNeeded: labor.privateJobsNeeded,
      publicWorkers: labor.publicWorkers,
      privateWorkers: labor.privateWorkers,
      publicWorkforceRatio: Number(labor.publicWorkforceRatio.toFixed(2)),
      privateWorkforceRatio: Number(labor.privateWorkforceRatio.toFixed(2)),
      unemployed: labor.unemployed,
      openJobs: labor.openJobs,
      publicWagesCost: m.publicWagesCost,
      privateWagesPaid: m.privateWagesPaid,
      citizenSpending: m.citizenSpending,
      incomeTaxCollected: m.incomeTaxCollected,
      salesTaxCollected: m.salesTaxCollected,
      subsidyCost: m.subsidyCost,
      privateRevenue: m.privateRevenue,
      privatePoolSaveEst: m.privatePoolSaveEst,
      citizenCredits: Number(c.privateEco.citizenCredits.toFixed(1)),
      regionalPool: Number(c.privateEco.regionalPool.toFixed(1)),
      privateWage: m.effectivePrivateWage,
      maxAffordablePrivateWage: labor.maxAffordablePrivateWage,
      laborCompetition: labor.laborCompetition || (labor.openJobs > 0 && hasCitySectorWageGap(c)),
      publicWorkerWageCents: getPublicClassWageRateCents(c, 'workers'),
      publicSpecialistWageCents: getPublicClassWageRateCents(c, 'specialists'),
      marketWorkerWageCents: getClassWageRateCents(c, 'workers'),
      marketSpecialistWageCents: getClassWageRateCents(c, 'specialists'),
      publicWorkerWageMarket: isPublicWageMarket(c, 'workers'),
      publicSpecialistWageMarket: isPublicWageMarket(c, 'specialists'),
      wageSwitchedWorkers: c.privateEco.lastWageSwitchedWorkers ?? 0,
      wageSwitchedDirection: c.privateEco.lastWageSwitchedDirection ?? 'none',
      wageSwitchCapWorkers: c.privateEco.lastWageSwitchCapWorkers ?? 0,
      privateBuildingsCount: soc.privCount,
      privateRetailRevenue: m.privateRetailRevenue,
      privateStateSalesRevenue: m.privateStateSalesRevenue,
      privateEnergyRevenue: m.privateEnergyRevenue,
      privateLogisticsRevenue: m.privateLogisticsRevenue,
      privateRuinsRevenue: m.privateRuinsRevenue,
      privateVillageTradeRevenue: m.privateVillageTradeRevenue,
      villageTradeVolume: Number((villageVolByCity.get(c.id) ?? 0).toFixed(1)),
      privateOutputValue: Number((privateOutputValueByCity.get(c.id) ?? 0).toFixed(1)),
      privateMaterialSpend: m.privateMaterialSpend,
      privateDividends: m.privateDividends,
      privatePoolPayrollDraw: m.privatePoolPayrollDraw,
      stateRetailCredits: m.stateRetailCredits,
    });
  }

  // 12. Controlled Treasury Emission (based on combined real output value of both sectors)
  const totalRawOut = (r: RawResourceType) => rawProduced[r] + privateRawProduced[r];
  const totalDerOut = (d: Exclude<DerivedResourceType, 'credits'>) =>
    derivedProduced[d] + privateDerivedProduced[d];
  const realOutputValue =
    totalRawOut('iron') * 1.0 +
    totalRawOut('coal') * 1.0 +
    totalRawOut('oil') * 1.4 +
    totalRawOut('rare') * 2.25 +
    totalRawOut('uranium') * 2.75 +
    totalDerOut('food') * 0.85 +
    totalDerOut('steel') * 1.5 +
    totalDerOut('fuel') * 1.75 +
    totalDerOut('ammo') * 1.6 +
    totalDerOut('hitech') * 3.0 +
    (populationTotal / 1000) * 3.5;

  const targetMoneySupply = (populationTotal / 1000) * 65 + realOutputValue * 1.1;
  const currentMoneySupply = stockpile.derived.credits + citizenCreditsTotal + regionalPoolTotal;
  const emissionCreditsTotal = Number(
    Math.max(0, Math.min(realOutputValue * (0.4 / 3), (targetMoneySupply - currentMoneySupply) * (0.22 / 3))).toFixed(1)
  );
  derivedProduced.credits += emissionCreditsTotal;
  addFlowDetail(derivedSourceMaps.credits, 'Денежная эмиссия', emissionCreditsTotal);
  if (emissionCreditsTotal > 0.01) {
    creditsSourceMeta.set('Денежная эмиссия', {
      subTitle: 'Параметры денежной массы',
      subDetails: [
        { label: 'Реальный выпуск', valueText: `${realOutputValue.toFixed(1)} Кр`, tone: 'neutral' },
        { label: 'Целевая ден. масса', valueText: `${targetMoneySupply.toFixed(1)} Кр`, tone: 'neutral' },
        { label: 'Текущая ден. масса', valueText: `${currentMoneySupply.toFixed(1)} Кр`, tone: 'neutral' },
        { label: 'Дефицит массы', valueText: `${Math.max(0, targetMoneySupply - currentMoneySupply).toFixed(1)} Кр`, tone: 'warn' },
      ],
    });
  }

  // 13. Per-City Automatic State -> Private Sector Sales by Balance % & Stockpile Threshold
  let autoB2pTradeCredits = 0;
  const autoTradeRules = getAutoTradeRules(state, faction);
  for (const reg of regions) {
    const city = cityMap.get(reg.cityId);
    if (!city) continue;
    let availPrivPool = Math.max(0, Number((reg.regionalPool + reg.privatePoolSaveEst).toFixed(1)));
    if (availPrivPool <= 0.05) continue;

    interface AutoSaleCandidate {
      category: 'raw' | 'derived';
      key: TradableResourceKey;
      desiredQty: number;
      price: number;
    }
    const candidates: AutoSaleCandidate[] = [];
    let totalDesiredCredits = 0;
    const fl = getCityFlow(city.id);

    for (const key of PHYSICAL_RESOURCE_KEYS) {
      const rule = autoTradeRules[key];
      if (!rule) continue;
      const curNet = (fl.pubProd[key] ?? 0) - (fl.pubCons[key] ?? 0);
      const curStock = getCityStockVal(city.id, 'public', key);
      const { pubOffer } = computePublicOffer({
        rule,
        pubStock: curStock,
        pubNet: curNet,
        city,
        resource: key,
      });
      const desiredQty = Math.min(curStock, pubOffer);
      if (desiredQty <= 0.05) continue;
      const category = getPhysicalResourceCategory(key);
      const price = getCityPrice(city.id, category, key);
      candidates.push({ category, key, desiredQty, price });
      totalDesiredCredits += desiredQty * price;
    }

    if (candidates.length > 0 && totalDesiredCredits > 0.01) {
      const tradeScale = Math.min(1, availPrivPool / totalDesiredCredits);
      let cityAutoCost = 0;
      for (const item of candidates) {
        const qty = Number((item.desiredQty * tradeScale).toFixed(1));
        if (qty <= 0.05) continue;
        const cost = Number((qty * item.price).toFixed(1));
        if (cost <= 0) continue;

        addCityCons(city.id, 'public', item.key, qty, 'Автопродажа частникам (B2P)');
        addCityProd(city.id, 'private', item.key, qty);
        pushMarketTrade(city.id, item.key, 'public', 'sell', qty, cost);
        pushMarketTrade(city.id, item.key, 'private', 'buy', qty, cost);
        derivedProduced.credits += cost;
        addFlowDetail(derivedSourceMaps.credits, 'Автопродажа ресурсов частникам (B2P)', cost);
        autoB2pTradeLines.push({
          cityId: city.id,
          key: item.key,
          qty,
          unitPrice: item.price,
          gross: cost,
          tag: city.name,
        });
        autoB2pTradeCredits += cost;
        cityAutoCost += cost;
      }
      if (cityAutoCost > 0) {
        availPrivPool = Math.max(0, availPrivPool - cityAutoCost);
        reg.privatePoolSaveEst = Number((reg.privatePoolSaveEst - cityAutoCost).toFixed(1));
        reg.privateMaterialSpend = Number((reg.privateMaterialSpend + cityAutoCost).toFixed(1));
      }
    }
  }

  const cityLogisticsFlows: NonNullable<EconomyBreakdown['cityLogisticsFlows']> = {};
  for (const [cid, fl] of cityFlows.entries()) {
    cityLogisticsFlows[cid] = fl;
  }

  const rawNet = emptyRaw();
  const privateRawNet = emptyRaw();
  const rawSources = {} as Record<RawResourceType, ResourceFlowDetail[]>;
  const rawSinks = {} as Record<RawResourceType, ResourceFlowDetail[]>;
  for (const r of RAW_RESOURCE_LIST) {
    rawProduced[r] = Number(rawProduced[r].toFixed(1));
    rawLostToLogistics[r] = Number(rawLostToLogistics[r].toFixed(1));
    rawConsumed[r] = Number(rawConsumed[r].toFixed(1));
    rawNet[r] = Number((rawProduced[r] - rawConsumed[r]).toFixed(1));
    privateRawProduced[r] = Number(privateRawProduced[r].toFixed(1));
    privateRawConsumed[r] = Number(privateRawConsumed[r].toFixed(1));
    privateRawNet[r] = Number((privateRawProduced[r] - privateRawConsumed[r]).toFixed(1));
    rawSources[r] = toFlowDetails(rawSourceMaps[r], undefined, rawSourceSubMaps[r], 'По городам');
    rawSinks[r] = toFlowDetails(rawSinkMaps[r], undefined, rawSinkSubMaps[r], 'По городам');
  }

  if (autoB2pTradeLines.length > 0) {
    const agg = new Map<PhysicalResourceKey, { qty: number; credits: number }>();
    for (const ln of autoB2pTradeLines) {
      const cur = agg.get(ln.key) ?? { qty: 0, credits: 0 };
      cur.qty += ln.qty;
      cur.credits += ln.gross;
      agg.set(ln.key, cur);
    }
    const subDetails: ResourceFlowSubDetail[] = [...agg.entries()]
      .map(([k, v]) => ({
        label: getPhysicalResourceName(k),
        amount: Number(v.credits.toFixed(1)),
        detail: `${v.qty.toFixed(1)} ед · ${fmtUnit(v.qty > 0 ? v.credits / v.qty : 0)} Кр/ед`,
        tone: 'pos' as const,
      }))
      .filter((d) => (d.amount ?? 0) > 0)
      .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
    if (subDetails.length > 0) {
      creditsSourceMeta.set('Автопродажа ресурсов частникам (B2P)', {
        subTitle: 'Проданные излишки',
        subDetails,
      });
    }
  }

  const derivedNet = emptyDerived();
  const privateDerivedNet = emptyDerived();
  const derivedSources = {} as Record<DerivedResourceType, ResourceFlowDetail[]>;
  const derivedSinks = {} as Record<DerivedResourceType, ResourceFlowDetail[]>;
  for (const d of DERIVED_RESOURCE_LIST) {
    derivedProduced[d] = Number(derivedProduced[d].toFixed(1));
    derivedConsumed[d] = Number(derivedConsumed[d].toFixed(1));
    derivedNet[d] = Number((derivedProduced[d] - derivedConsumed[d]).toFixed(1));
    privateDerivedProduced[d] = Number(privateDerivedProduced[d].toFixed(1));
    privateDerivedConsumed[d] = Number(privateDerivedConsumed[d].toFixed(1));
    privateDerivedNet[d] = Number((privateDerivedProduced[d] - privateDerivedConsumed[d]).toFixed(1));
    derivedSources[d] = toFlowDetails(
      derivedSourceMaps[d],
      d === 'credits' ? creditsSourceMeta : undefined,
      derivedSourceSubMaps[d],
      'По городам'
    );
    derivedSinks[d] = toFlowDetails(
      derivedSinkMaps[d],
      d === 'credits' ? creditsSinkMeta : undefined,
      derivedSinkSubMaps[d],
      'По городам'
    );
  }

  if (onMonetaryAudit) {
    const autoB2pByCity = new Map<string, number>();
    for (const ln of autoB2pTradeLines) {
      autoB2pByCity.set(ln.cityId, (autoB2pByCity.get(ln.cityId) ?? 0) + ln.gross);
    }
    const byCity: MonetaryAuditSnapshot['byCity'] = new Map();
    let totalPrivateWages = 0;
    let totalPrivateDividends = 0;
    let totalPrivateRetained = 0;
    let totalPrivateRetail = 0;
    let totalRuinsPrivate = 0;
    let totalVillageNet = 0;
    let totalVillageTax = 0;
    let collectScaleSum = 0;
    let minCollectScale = 1;
    let collectCount = 0;
    for (const c of ownedCities) {
      const m = monetary.settled.get(c.id);
      if (!m) continue;
      const cityB2p = Math.max(0, Number((m.privateMaterialSpend - m.actualCityEBill - m.actualCityLBill).toFixed(1)));
      const cityAutoB2p = Number((autoB2pByCity.get(c.id) ?? 0).toFixed(1));
      const vTax = villageSalesTaxByCity.get(c.id) ?? 0;
      const privNet = Math.max(0, m.privateRevenue - m.privateMaterialSpend - m.privateWagesPaid);
      const privRet = Number((privNet - m.privateDividends).toFixed(1));
      totalPrivateWages += m.privateWagesPaid;
      totalPrivateDividends += m.privateDividends;
      totalPrivateRetained += privRet;
      totalPrivateRetail += m.privateRetailRevenue;
      totalRuinsPrivate += m.privateRuinsRevenue;
      totalVillageNet += m.privateVillageTradeRevenue;
      totalVillageTax += vTax;
      if (m.collectScale > 0) {
        collectScaleSum += m.collectScale;
        minCollectScale = Math.min(minCollectScale, m.collectScale);
        collectCount++;
      }
      byCity.set(c.id, {
        publicWages: m.publicWagesCost,
        privateWages: m.privateWagesPaid,
        privateDividends: m.privateDividends,
        privateRetained: privRet,
        subsidies: m.subsidyCost,
        incomeTax: m.incomeTaxCollected,
        salesTax: m.salesTaxCollected,
        stateRetail: m.stateRetailCredits,
        privateRetail: m.privateRetailRevenue,
        b2pCredits: cityB2p,
        autoB2pCredits: cityAutoB2p,
        energyBillCredits: m.actualCityEBill,
        logisticsBillCredits: m.actualCityLBill,
        b2gCredits: m.privateStateSalesRevenue,
        energyPayout: m.privateEnergyRevenue,
        logisticsPayout: m.privateLogisticsRevenue,
        ruinsPrivateCredits: m.privateRuinsRevenue,
        villageTradeNetCredits: m.privateVillageTradeRevenue,
        citizenSavings: 0,
        collectScale: m.collectScale > 0 ? m.collectScale : 1,
        poolClampLoss: 0,
        citizenClampLoss: 0,
      });
    }
    onMonetaryAudit({
      treasuryPayRatio,
      avgCollectScale: collectCount > 0 ? collectScaleSum / collectCount : 1,
      minCollectScale,
      incomeTax: Number(monetary.totalIncomeTax.toFixed(1)),
      salesTax: Number(monetary.totalSalesTax.toFixed(1)),
      villageSalesTax: Number(totalVillageTax.toFixed(1)),
      stateRetail: Number(monetary.totalStateRetailPool.toFixed(1)),
      privateRetail: Number(totalPrivateRetail.toFixed(1)),
      b2pCredits: Number(actualB2PCredits.toFixed(1)),
      autoB2pCredits: Number(autoB2pTradeCredits.toFixed(1)),
      energyBillCredits: Number(actualGridBillCredits.toFixed(1)),
      logisticsBillCredits: Number(actualLogisticsBillCredits.toFixed(1)),
      publicWages: Number(monetary.totalPublicWages.toFixed(1)),
      privateWages: Number(totalPrivateWages.toFixed(1)),
      privateDividends: Number(totalPrivateDividends.toFixed(1)),
      privateRetained: Number(totalPrivateRetained.toFixed(1)),
      subsidies: Number(monetary.totalSubsidies.toFixed(1)),
      b2gCredits: Number(totalB2GStateSales.toFixed(1)),
      energyPayout: Number(monetary.energyPayoutActual.toFixed(1)),
      logisticsPayout: Number(monetary.logisticsPayoutActual.toFixed(1)),
      ruinsStateCredits: Number(ruinsStateCredits.toFixed(1)),
      ruinsPrivateCredits: Number(totalRuinsPrivate.toFixed(1)),
      villageTradeNetCredits: Number(totalVillageNet.toFixed(1)),
      emissionCredits: emissionCreditsTotal,
      citizenSavings: 0,
      privatePoolClampLoss: 0,
      citizenClampLoss: 0,
      treasuryClampLoss: 0,
      cityClamps: [],
      byCity,
    });
  }

  // Use per-city authoritative energy results recorded by runCityPropertyTurn so the
  // Energy tooltip and scalar totals include PropertyAsset producers (wood_power,
  // coal_power, nuclear, solar, etc.) instead of only legacy building estimates.
  let finalEnergyProduced = Math.round(energyProduced);
  let finalEnergyRequired = Math.round(energyRequired);
  let finalEnergyRatio = Number(energyRatio.toFixed(2));
  let finalPubEnergyProduced = Math.round(pubEnergyProduced);
  let finalPrivEnergyProduced = Math.round(privEnergyProduced);
  let finalPubEnergyRequired = Math.round(pubEnergyRequired);
  let finalPrivEnergyRequired = Math.round(privEnergyRequired);
  let finalPubEnergyRatio = Number(pubEnergyRatio.toFixed(2));
  let finalPrivEnergyRatio = Number(privEnergyRatio.toFixed(2));
  let finalPubBoughtPrivEnergy = Number(pubBoughtPrivEnergy.toFixed(1));
  let finalPrivBoughtPubEnergy = Number(privBoughtPubEnergy.toFixed(1));
  let finalEnergySources = toFlowDetails(energySourceMap);
  let finalEnergySinks = toFlowDetails(energySinkMap);
  if (ownedCities.length > 0 && ownedCities.every((c) => Boolean(c.lastEnergyFlowBreakdowns))) {
    let sumProd = 0;
    let sumReq = 0;
    let sumPubProd = 0;
    let sumPrivProd = 0;
    let sumPubReq = 0;
    let sumPrivReq = 0;
    let sumPubAlloc = 0;
    let sumPrivAlloc = 0;
    const authSourceMap = new Map<string, number>();
    const authSinkMap = new Map<string, number>();
    for (const c of ownedCities) {
      const e = c.lastEnergyFlowBreakdowns!;
      sumProd += e.energyProduced;
      sumReq += e.energyRequired;
      sumPubProd += e.pubEnergyProduced;
      sumPrivProd += e.privEnergyProduced;
      sumPubReq += e.pubEnergyRequired;
      sumPrivReq += e.privEnergyRequired;
      sumPubAlloc += e.pubEnergyAllocated;
      sumPrivAlloc += e.privEnergyAllocated;
      for (const item of e.sources) addFlowDetail(authSourceMap, item.label, item.amount);
      for (const item of e.sinks) addFlowDetail(authSinkMap, item.label, item.amount);
    }
    finalEnergyProduced = Number(sumProd.toFixed(1));
    finalEnergyRequired = Number(sumReq.toFixed(1));
    finalEnergyRatio = sumReq > 0 ? Number(Math.min(1, sumProd / sumReq).toFixed(2)) : 1;
    finalPubEnergyProduced = Math.round(sumPubProd);
    finalPrivEnergyProduced = Math.round(sumPrivProd);
    finalPubEnergyRequired = Math.round(sumPubReq);
    finalPrivEnergyRequired = Math.round(sumPrivReq);
    finalPubEnergyRatio =
      sumPubReq > 0 ? Number(Math.min(1, sumPubAlloc / sumPubReq).toFixed(2)) : 1;
    finalPrivEnergyRatio =
      sumPrivReq > 0 ? Number(Math.min(1, sumPrivAlloc / sumPrivReq).toFixed(2)) : 1;
    const pubSurplus = Math.max(0, sumPubProd - sumPubReq);
    const pubShortfall = Math.max(0, sumPubReq - sumPubProd);
    const privSurplus = Math.max(0, sumPrivProd - sumPrivReq);
    const privShortfall = Math.max(0, sumPrivReq - sumPrivProd);
    finalPrivBoughtPubEnergy = Number(Math.min(privShortfall, pubSurplus).toFixed(1));
    finalPubBoughtPrivEnergy = autoProcureEnergy
      ? Number(Math.min(pubShortfall, privSurplus).toFixed(1))
      : 0;
    finalEnergySources = toFlowDetails(authSourceMap);
    finalEnergySinks = toFlowDetails(authSinkMap);
  }

  const ecoResult: EconomyBreakdown = {
    rawProduced,
    rawLostToLogistics,
    rawConsumed,
    rawNet,
    rawSources,
    rawSinks,
    derivedProduced,
    derivedConsumed,
    derivedNet,
    derivedSources,
    derivedSinks,
    privateRawProduced,
    privateRawConsumed,
    privateRawNet,
    privateDerivedProduced,
    privateDerivedConsumed,
    privateDerivedNet,
    b2gTradeCredits: Number(totalB2GStateSales.toFixed(1)),
    b2pTradeCredits: Number((actualB2PCredits + autoB2pTradeCredits).toFixed(1)),
    autoB2pTradeCredits: Number(autoB2pTradeCredits.toFixed(1)),
    stateRetailCredits: Number(monetary.totalStateRetailPool.toFixed(1)),
    privateEnergyTariffTotal: Number((monetary.energyPayoutActual - actualGridBillCredits).toFixed(1)),
    privateLogisticsTariffTotal: Number((monetary.logisticsPayoutActual - actualLogisticsBillCredits).toFixed(1)),
    villageTradeVolume: Number(villageTradeVolume.toFixed(1)),
    villageTradeCredits: Number(villageTradeCredits.toFixed(1)),
    villageTradeNetCredits: Number(villageTradeNetCredits.toFixed(1)),
    villageTradeSalesTax: Number(villageTradeSalesTax.toFixed(1)),
    villageTradeBreakdown,
    energyProduced: finalEnergyProduced,
    energyRequired: finalEnergyRequired,
    energyRatio: finalEnergyRatio,
    pubEnergyProduced: finalPubEnergyProduced,
    privEnergyProduced: finalPrivEnergyProduced,
    pubEnergyRequired: finalPubEnergyRequired,
    privEnergyRequired: finalPrivEnergyRequired,
    pubEnergyRatio: finalPubEnergyRatio,
    privEnergyRatio: finalPrivEnergyRatio,
    pubBoughtPrivEnergy: finalPubBoughtPrivEnergy,
    privBoughtPubEnergy: finalPrivBoughtPubEnergy,
    autoProcureEnergy,
    energySources: finalEnergySources,
    energySinks: finalEnergySinks,
    waterRatio: Number(waterRatio.toFixed(2)),
    populationTotal,
    housingCapTotal,
    avgQol: populationTotal > 0 ? Math.round(qolWeightedSum / populationTotal) : 18,
    citizenCreditsTotal: Number(citizenCreditsTotal.toFixed(1)),
    regionalPoolTotal: Number(regionalPoolTotal.toFixed(1)),
    publicWagesTotal: Number(monetary.totalPublicWages.toFixed(1)),
    privateWagesTotal: Number(privateWagesTotal.toFixed(1)),
    citizenSpendingTotal: Number(citizenSpendingTotal.toFixed(1)),
    incomeTaxTotal: Number(monetary.totalIncomeTax.toFixed(1)),
    salesTaxTotal: Number(monetary.totalSalesTax.toFixed(1)),
    subsidiesTotal: Number(monetary.totalSubsidies.toFixed(1)),
    ruinsCreditsTotal: Number(ruinsCreditsTotal.toFixed(1)),
    emissionCreditsTotal,
    civHeatCoalConsumed: Number(civHeatCoalConsumed.toFixed(1)),
    civFuelConsumed: Number(civFuelConsumed.toFixed(1)),
    workforceUsed,
    workforceAvailable,
    publicWorkforceUsed,
    privateWorkforceUsed,
    privateBuildingsTotal,
    lisGenerated: logistics.totalGenerated,
    lisUsed: logistics.totalUsed,
    pubLisGenerated,
    privLisGenerated,
    pubLisUsed,
    privLisUsed,
    pubLisRatio: Number(pubLisRatio.toFixed(2)),
    privLisRatio: Number(privLisRatio.toFixed(2)),
    pubBoughtPrivLis: Number(pubBoughtPrivLis.toFixed(1)),
    privBoughtPubLis: Number(privBoughtPubLis.toFixed(1)),
    autoProcureLogistics,
    logisticsSources: toFlowDetails(logisticsSourceMap),
    logisticsSinks: toFlowDetails(logisticsSinkMap),
    bottleneckHexes: logistics.bottleneckCount,
    disconnectedBuildings: logistics.disconnectedCount,
    regions,
    buildingAllocations,
    cityLogisticsFlows,
  };
  onMarketTrades?.(marketTrades);
  return ecoResult;
}

interface PrivateBuildAffordability {
  affordable: boolean;
  material: BuildMaterial;
  buildTurns: number;
  cost: ResourceCost;
  privDeduct: ResourceCost;
  stateBuy: ResourceCost;
  buyCredits: number;
  builderCredits: number;
  totalPoolCost: number;
}

function checkPrivateCost(
  regionalPool: number,
  privStock: FactionStockpile,
  stateStock: FactionStockpile,
  cost: ResourceCost,
  material: BuildMaterial,
  buildTurns: number,
  pricingCity?: Pick<City, 'marketPrices'> | null
): PrivateBuildAffordability {
  const privRaw: Partial<Record<RawResourceType, number>> = {};
  const stateRaw: Partial<Record<RawResourceType, number>> = {};
  const privDer: Partial<Record<DerivedResourceType, number>> = {};
  const stateDer: Partial<Record<DerivedResourceType, number>> = {};
  let buyCredits = 0;
  let feasible = true;

  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      const need = v ?? 0;
      if (need <= 0) continue;
      const key = k as RawResourceType;
      const fromPriv = Math.min(need, Math.max(0, privStock.raw[key]));
      const shortfall = need - fromPriv;
      if (fromPriv > 0) privRaw[key] = fromPriv;
      if (shortfall > 0) {
        if (stateStock.raw[key] + 1e-6 < shortfall) {
          feasible = false;
        } else {
          stateRaw[key] = shortfall;
          buyCredits += shortfall * getCityResourceMarketPrice(pricingCity, 'raw', key);
        }
      }
    }
  }

  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      const need = v ?? 0;
      if (need <= 0 || k === 'credits') continue;
      const key = k as Exclude<DerivedResourceType, 'credits'>;
      const fromPriv = Math.min(need, Math.max(0, privStock.derived[key]));
      const shortfall = need - fromPriv;
      if (fromPriv > 0) privDer[key] = fromPriv;
      if (shortfall > 0) {
        if (stateStock.derived[key] + 1e-6 < shortfall) {
          feasible = false;
        } else {
          stateDer[key] = shortfall;
          buyCredits += shortfall * getCityResourceMarketPrice(pricingCity, 'derived', key);
        }
      }
    }
  }

  buyCredits = Number(buyCredits.toFixed(1));
  const builderCredits = Number((cost.derived?.credits ?? 0).toFixed(1));
  const totalPoolCost = Number((buyCredits + builderCredits).toFixed(1));
  if (regionalPool + 1e-6 < totalPoolCost) {
    feasible = false;
  }

  return {
    affordable: feasible,
    material,
    buildTurns,
    cost,
    privDeduct: {
      raw: Object.keys(privRaw).length > 0 ? privRaw : undefined,
      derived: Object.keys(privDer).length > 0 ? privDer : undefined,
    },
    stateBuy: {
      raw: Object.keys(stateRaw).length > 0 ? stateRaw : undefined,
      derived: Object.keys(stateDer).length > 0 ? stateDer : undefined,
    },
    buyCredits,
    builderCredits,
    totalPoolCost,
  };
}

function resolvePrivateDefAffordability(
  regionalPool: number,
  privStock: FactionStockpile,
  stateStock: FactionStockpile,
  def: { buildTurns: number; cost: ResourceCost },
  extraCost: ResourceCost = {},
  pricingCity?: Pick<City, 'marketPrices'> | null
): PrivateBuildAffordability {
  const steelSpec = getMaterialBuildSpec(def, 'steel');
  return checkPrivateCost(
    regionalPool,
    privStock,
    stateStock,
    addResourceCosts(steelSpec.cost, extraCost),
    'steel',
    steelSpec.buildTurns,
    pricingCity
  );
}

function commitPrivateCost(
  state: GameState,
  faction: number,
  city: City,
  res: PrivateBuildAffordability,
  auditSink?: TurnAuditSink,
  purpose = 'Частная стройка'
): void {
  ensureCityStocks(city);
  ensureCityWarehouse(city);
  ensureStateMoneyCents(state);
  state.lastTransferLedger ??= [];
  const ledger = state.lastTransferLedger;

  const consumePrivateResource = (resource: PhysicalResourceKey, qtyDisplay: number) => {
    let remainingUnits = toStockUnits(qtyDisplay);
    if (remainingUnits <= 0) return;
    for (const key of getLivePrivateKeysForCity(city, state)) {
      if (remainingUnits <= 0) break;
      const avail = getWarehouseQty(city, resource, key);
      const take = Math.min(avail, remainingUnits);
      if (take <= 0) continue;
      consumeStock(state, city, key, resource, take, `private_build_material:${purpose}:${resource}:${key}`);
      remainingUnits -= take;
    }
  };
  if (res.privDeduct.raw) {
    for (const [k, v] of Object.entries(res.privDeduct.raw)) {
      if ((v ?? 0) > 0.001) consumePrivateResource(k as PhysicalResourceKey, v ?? 0);
    }
  }
  if (res.privDeduct.derived) {
    for (const [k, v] of Object.entries(res.privDeduct.derived)) {
      if (k !== 'credits' && (v ?? 0) > 0.001) consumePrivateResource(k as PhysicalResourceKey, v ?? 0);
    }
  }

  let actualBuyCents = 0;
  const buyStateResource = (resource: PhysicalResourceKey, qtyDisplay: number) => {
    let remainingUnits = toStockUnits(qtyDisplay);
    if (remainingUnits <= 0) return;
    if (city.privateSectorOnly) {
      const take = Math.min(getWarehouseQty(city, resource, 'state'), remainingUnits);
      if (take > 0) consumeStock(state, city, 'state', resource, take, `private_build_state_pickup:${purpose}:${resource}`);
      return;
    }
    const priceCents = getCityMarketPriceCents(city, resource);
    const buyers = getLivePrivateKeysForCity(city, state);
    for (const buyerKey of buyers) {
      if (remainingUnits <= 0) break;
      const avail = getWarehouseQty(city, resource, 'state');
      if (avail <= 0) break;
      const ask = Math.min(avail, remainingUnits);
      const resTrade = tradeStockAtomic(state, {
        cityId: city.id,
        resource,
        qtyUnitsFixed: ask,
        sellerKey: 'state',
        buyerWallet: { kind: 'investPool', cityId: city.id, classKey: buyerKey },
        consume: true,
        unitPriceCents: priceCents,
        reason: `private_build_buy:${purpose}:${resource}:${buyerKey}`,
        ledger,
      });
      if (resTrade.movedUnits <= 0) continue;
      remainingUnits -= resTrade.movedUnits;
      actualBuyCents += resTrade.paidCents;
      const movedDisplay = fromStockUnits(resTrade.movedUnits);
      const paidCredits = fromCents(resTrade.paidCents);
      recordCityMarketTrade(city, resource, 'public', 'sell', movedDisplay, paidCredits);
      recordCityMarketTrade(city, resource, 'private', 'buy', movedDisplay, paidCredits);
    }
  };
  if (res.stateBuy.raw) {
    for (const [k, v] of Object.entries(res.stateBuy.raw)) {
      if ((v ?? 0) > 0.001) buyStateResource(k as PhysicalResourceKey, v ?? 0);
    }
  }
  if (res.stateBuy.derived) {
    for (const [k, v] of Object.entries(res.stateBuy.derived)) {
      if (k !== 'credits' && (v ?? 0) > 0.001) buyStateResource(k as PhysicalResourceKey, v ?? 0);
    }
  }
  const actualBuyCredits = fromCents(actualBuyCents);
  if (actualBuyCredits > 0) {
    city.privateEco.lastMaterialSpend = Number(
      ((city.privateEco.lastMaterialSpend ?? 0) + actualBuyCredits).toFixed(2)
    );
  }

  let actualBuilderCredits = 0;
  if (res.builderCredits > 0) {
    const classes = ensureCityClasses(city);
    const payoutClass: SocialClassKey | null = classes.workers
      ? 'workers'
      : classes.specialists
        ? 'specialists'
        : classes.elites
          ? 'elites'
          : null;
    if (payoutClass) {
      const paidCents = payFromLivePrivatePools(
        state,
        city,
        { kind: 'classWallet', cityId: city.id, classKey: payoutClass },
        toCents(res.builderCredits),
        'private_build_wages',
        ledger
      ).paidCents;
      actualBuilderCredits = fromCents(paidCents);
    }
  }
  if (auditSink) {
    if (actualBuyCredits > 0 && !city.privateSectorOnly) {
      auditSink.recordLine({
        label: `${purpose}: покупка материалов у гос.`,
        from: 'privatePool',
        to: 'treasury',
        amount: actualBuyCredits,
        stage: 'construction',
        note: city.name,
      });
    }
    if (actualBuilderCredits > 0) {
      auditSink.recordLine({
        label: `${purpose}: оплата строителей`,
        from: 'privatePool',
        to: 'citizens',
        amount: actualBuilderCredits,
        stage: 'construction',
        note: city.name,
      });
    }
  }
}

function mergeRoadConnectTo(
  proj: HexConstructionProject,
  x: number,
  y: number
): void {
  if (!proj.roadConnectTo) proj.roadConnectTo = [];
  if (!proj.roadConnectTo.some(([px, py]) => px === x && py === y)) {
    proj.roadConnectTo.push([x, y]);
  }
}

function queuePrivateRoad(
  state: GameState,
  faction: number,
  city: City,
  auditSink?: TurnAuditSink
): boolean {
  const { width, height, tiles } = state;
  ensureCityStocks(city);
  ensureStateMoneyCents(state);
  const privStock = getStockView(city, 'privateTotal');
  const stateStock = getStockView(city, 'state');
  const poolCents = getCityLivePrivatePoolTotalCents(state, city);
  if (poolCents < 3500) return false;
  const poolCredits = fromCents(poolCents);

  const cityHexes = new Set(state.cities.filter((c) => c.owner === faction).map((c) => hexKey(c.x, c.y)));
  const privateAssetHexes = new Set<string>();
  for (const a of state.assets ?? []) {
    if (
      a.units > 0 &&
      a.hexId !== null &&
      a.cityId === city.id &&
      privateEquityCents(a.equityCents) > 0
    ) {
      privateAssetHexes.add(a.hexId);
    }
  }
  const sources = tiles.filter(
    (t) =>
      t.owner === faction &&
      (cityHexes.has(hexKey(t.x, t.y)) || hasAnyRoadEdge(state.roadEdges, t.x, t.y, width, height))
  );
  if (sources.length === 0) return false;

  const targets = tiles.filter((t) => {
    const k = hexKey(t.x, t.y);
    return (
      t.owner === faction &&
      (t.regionCityId === city.id || privateAssetHexes.has(k)) &&
      !cityHexes.has(k) &&
      !hasAnyRoadEdge(state.roadEdges, t.x, t.y, width, height) &&
      !t.roadProject?.roadConnectTo?.length &&
      (privateAssetHexes.has(k) ||
        t.buildings.some((b) => b.ownership === 'private') ||
        t.buildingProjects.some((p) => p.ownership === 'private'))
    );
  });

  const nearest = (t: HexTile) =>
    sources.reduce((b, s) => (hexDistance(s.x, s.y, t.x, t.y, width) < hexDistance(b.x, b.y, t.x, t.y, width) ? s : b));
  targets.sort(
    (a, b) =>
      hexDistance(a.x, a.y, nearest(a).x, nearest(a).y, width) - hexDistance(b.x, b.y, nearest(b).x, nearest(b).y, width)
  );

  const hasPlannedEdge = (a: HexTile, b: HexTile) =>
    Boolean(
      a.roadProject?.roadConnectTo?.some(([px, py]) => px === b.x && py === b.y) ||
        b.roadProject?.roadConnectTo?.some(([px, py]) => px === a.x && py === a.y)
    );

  let queuedAny = false;
  for (const target of targets) {
    const src = nearest(target);
    const path = findRoadPath(tiles, width, height, [src.x, src.y], [target.x, target.y], 1, faction, state.roadEdges);
    if (!path || path.length < 2) continue;
    const pathTiles = path.map(([x, y]) => tiles[y * width + x]);
    if (pathTiles.some((t) => t.owner !== faction)) continue;

    let queued = 0;
    for (let i = 1; i < pathTiles.length; i++) {
      const prevT = pathTiles[i - 1];
      const t = pathTiles[i];
      if (getRoadEdgeTier(state.roadEdges, prevT.x, prevT.y, t.x, t.y) >= 1) continue;
      if (hasPlannedEdge(prevT, t)) continue;
      if (t.roadProject && (!t.roadProject.fundedByPool || (t.roadProject.targetRoad ?? 0) < 1)) continue;

      const curPoolCredits = fromCents(getCityLivePrivatePoolTotalCents(state, city));
      const steelSpec = getRoadBuildSpec(1, 'steel');
      const res = checkPrivateCost(
        curPoolCredits,
        privStock,
        stateStock,
        steelSpec.cost,
        'steel',
        steelSpec.buildTurns,
        city
      );
      if (!res.affordable) break;

      commitPrivateCost(state, faction, city, res, auditSink, 'Частная дорога');
      const mat = computeCostMaterialWeight(res.cost);
      const reqMap = extractPhysicalCostMap(res.cost);
      if (t.roadProject && t.roadProject.fundedByPool) {
        mergeRoadConnectTo(t.roadProject, prevT.x, prevT.y);
        t.roadProject.cost = addResourceCosts(t.roadProject.cost, res.cost);
        t.roadProject.materialsTotal += mat;
        if (!t.roadProject.requiredMaterials) t.roadProject.requiredMaterials = {};
        if (!t.roadProject.reservedMaterials) t.roadProject.reservedMaterials = {};
        for (const [mk, mv] of Object.entries(reqMap) as [PhysicalResourceKey, number][]) {
          t.roadProject.requiredMaterials[mk] = Number(((t.roadProject.requiredMaterials[mk] ?? 0) + mv).toFixed(2));
          t.roadProject.reservedMaterials[mk] = Number(((t.roadProject.reservedMaterials[mk] ?? 0) + mv).toFixed(2));
        }
      } else {
        t.roadProject = {
          id: `pr-${t.x}-${t.y}-${state.turn}`,
          faction,
          kind: 'road',
          targetRoad: 1,
          ownership: 'private',
          fundedByPool: true,
          material: res.material,
          regionCityId: city.id,
          supplyCityId: city.id,
          turnsDone: 0,
          turnsTotal: res.buildTurns,
          materialsTotal: mat,
          materialsDelivered: 0,
          cost: res.cost,
          requiredMaterials: reqMap,
          reservedMaterials: { ...reqMap },
          deliveredMaterials: {},
          roadConnectTo: [[prevT.x, prevT.y]],
        };
      }
      queued++;
    }
    if (queued > 0) {
      city.privateEco.lastPrivateProjectNote = `Частная дорога к (${target.x}, ${target.y})`;
      queuedAny = true;
    }
    if (getCityLivePrivatePoolTotalCents(state, city) < 3500) break;
  }
  return queuedAny;
}

function runPrivateInvestmentAI(
  state: GameState,
  faction: number,
  eco: EconomyBreakdown,
  auditSink?: TurnAuditSink
): void {
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  const villageSet = new Set(state.villages.map((v) => hexKey(v.x, v.y)));
  const riverSet = new Set(state.riverEdges);

  for (const c of ownedCities) {
    ensureCityStocks(c);
    const privStock = getStockView(c, 'privateTotal');
    const stateStock = getStockView(c, 'state');
    const combinedRaw = (r: RawResourceType) => privStock.raw[r] + stateStock.raw[r];

    const regSnap = eco.regions.find((r) => r.cityId === c.id);
    if (!regSnap) continue;
    if (queuePrivateRoad(state, faction, c, auditSink)) continue;
    const pool = c.privateEco.regionalPool;
    if (pool < 60) continue;

    const regFlow = eco.cityLogisticsFlows?.[c.id];
    const localFoodNeed = (c.pop / 1000) * 2.0;
    const localFoodProd = (regFlow?.pubProd.food ?? 0) + (regFlow?.privProd.food ?? 0);
    const localWaterNeed = regSnap.hasRiver ? 0 : (c.pop / 1000) * 1.0;
    const localWaterProd = (regFlow?.pubProd.water ?? 0) + (regFlow?.privProd.water ?? 0);
    const combinedFoodNet = eco.derivedNet.food + eco.privateDerivedNet.food;
    const sharedFoodOrWaterDeficit = isCityFoodOrWaterDeficit(c, { deficits: regFlow?.deficits });
    const foodDeficitNow = c.privateSectorOnly
      ? localFoodProd < localFoodNeed * 1.05 || (regFlow?.deficits.food ?? 0) > 0.25 || regSnap.qolBreakdown.foodScore < 6
      : localFoodProd < localFoodNeed || (regFlow?.deficits.food ?? 0) > 0.25 || combinedFoodNet < 6 || regSnap.qolBreakdown.foodScore < 6;
    const waterDeficitNow =
      !regSnap.hasRiver &&
      (localWaterProd < localWaterNeed * 1.05 ||
        (regFlow?.deficits.water ?? 0) > 0.1 ||
        regSnap.qolBreakdown.waterScore < 6 ||
        (!c.privateSectorOnly && eco.waterRatio < 0.98));

    // 1. Check City Public Infrastructure Investment.
    // Defer cosmetic/secondary city projects until local food and water needs are addressed.
    // Legacy private construction of `security_hq` is disabled: Police is now financed strictly via
    // runCityPoliceInvestment in propertyEconomy.ts.
    if (!c.construction && !(c.privateSectorOnly && (foodDeficitNow || waterDeficitNow || sharedFoodOrWaterDeficit))) {
      let desiredCityBuild: keyof typeof CITY_BUILDING_DEFS | null = null;
      if ((c.classes?.specialists?.pop ?? 0) > getCityHousingPopCap(state, c.id) * 0.88 || regSnap.qolBreakdown.housingScore < 6) {
        desiredCityBuild = 'housing';
      } else if (regSnap.health < 45) {
        desiredCityBuild = 'hospital';
      } else if (regSnap.entertainment < 45) {
        desiredCityBuild = 'entertainment_hub';
      } else if (eco.bottleneckHexes > 0) {
        desiredCityBuild = 'city_logistics';
      }

      if (desiredCityBuild) {
        const def = CITY_BUILDING_DEFS[desiredCityBuild];
        const res = resolvePrivateDefAffordability(pool, privStock, stateStock, def, {}, c);
        if (res.affordable) {
          commitPrivateCost(state, faction, c, res, auditSink, 'Частное городское здание');
          const reqMap = extractPhysicalCostMap(res.cost);
          c.construction = {
            id: `cproj-${c.id}-${state.turn}`,
            building: desiredCityBuild,
            turnsDone: 0,
            turnsTotal: res.buildTurns,
            cost: res.cost,
            fundedByPrivate: true,
            material: res.material,
            supplyCityId: c.id,
            requiredMaterials: reqMap,
            reservedMaterials: { ...reqMap },
            deliveredMaterials: { ...reqMap },
          };
          c.privateEco.lastPrivateProjectNote = `Инвестиция в гор. инфраструктуру: «${def.name}»`;
          state.log.push(`Частный капитал (${c.name}) вложился в «${def.name}»`);
          continue;
        }
      }
    }

    // Helper: find & upgrade existing private hex buildings before spamming new ones
    const getUpgradeCandidates = (allowedTypes?: HexBuildingType[]) => {
      const allowedSet = allowedTypes ? new Set(allowedTypes) : null;
      const list: { tile: HexTile; building: HexBuilding }[] = [];
      for (const t of state.tiles) {
        if (t.owner !== faction || t.regionCityId !== c.id) continue;
        for (const b of t.buildings) {
          if (b.ownership !== 'private' || !HEX_LEVEL_OUTPUT_MULT[b.level] || b.demolishPending) continue;
          if (allowedSet && !allowedSet.has(b.type)) continue;
          if (t.buildingProjects.some((p) => p.kind === 'upgrade' && p.targetBuildingId === b.id)) {
            continue;
          }
          const def = HEX_BUILDING_DEFS[b.type];
          if (b.type === 'recycler' && ruinsTotal(t.ruins) <= 0) continue;
          if (
            def.depositRequired &&
            b.type !== 'deep_extractor' &&
            b.type !== 'water_pump' &&
            (!t.deposit || t.deposit.reserves <= 0)
          ) {
            continue;
          }
          if (b.type === 'water_pump' && !getWaterPumpSource(state, t, riverSet, b.level + 1)) {
            continue;
          }
          list.push({ tile: t, building: b });
        }
      }
      // Prefer cheaper, lower-level upgrades first. For equal levels, better farmland wins.
      list.sort((a, b) => {
        if (a.building.level !== b.building.level) return a.building.level - b.building.level;
        if (a.building.type === 'farm' && b.building.type === 'farm') {
          const fertilityDiff = TERRAIN_FERTILITY[b.tile.terrain] - TERRAIN_FERTILITY[a.tile.terrain];
          if (fertilityDiff !== 0) return fertilityDiff;
        }
        const aConn = hasAnyRoadEdge(state.roadEdges, a.tile.x, a.tile.y, state.width, state.height) ? 0 : 1;
        const bConn = hasAnyRoadEdge(state.roadEdges, b.tile.x, b.tile.y, state.width, state.height) ? 0 : 1;
        return aConn - bConn;
      });
      return list;
    };

    const tryPrivateUpgrade = (allowedTypes?: HexBuildingType[]): boolean => {
      const candidates = getUpgradeCandidates(allowedTypes);
      for (const { tile: ut, building: ub } of candidates) {
        const nextLevel = (ub.level + 1) as HexUpgradeLevel;
        const baseDef = HEX_BUILDING_DEFS[ub.type];
        const mult = HEX_UPGRADE_COST_MULT[nextLevel];
        const scaledDef = {
          buildTurns: HEX_UPGRADE_TURNS[nextLevel],
          cost: multiplyResourceCost(baseDef.cost, mult),
        };
        const res = resolvePrivateDefAffordability(c.privateEco.regionalPool, privStock, stateStock, scaledDef, {}, c);
        if (!res.affordable) continue;

        commitPrivateCost(state, faction, c, res, auditSink, 'Частный апгрейд');
        const matWeight = computeCostMaterialWeight(res.cost);
        const reqMap = extractPhysicalCostMap(res.cost);
        const onSite = ut.x === c.x && ut.y === c.y;
        ut.buildingProjects.push({
          id: `priv-u-${ub.id}-${state.turn}`,
          faction,
          kind: 'upgrade',
          buildingType: ub.type,
          targetBuildingId: ub.id,
          targetLevel: nextLevel,
          ownership: 'private',
          fundedByPool: true,
          regionCityId: c.id,
          supplyCityId: c.id,
          turnsDone: 0,
          turnsTotal: res.buildTurns,
          materialsTotal: matWeight,
          materialsDelivered: onSite ? matWeight : 0,
          cost: res.cost,
          material: res.material,
          requiredMaterials: reqMap,
          reservedMaterials: { ...reqMap },
          deliveredMaterials: onSite ? { ...reqMap } : {},
        });
        c.privateEco.lastPrivateProjectNote = `Частная модернизация: ${baseDef.name} → ур. ${nextLevel} (${ut.x}, ${ut.y})`;
        state.log.push(`Частный сектор (${c.name}) улучшает «${baseDef.name}» до ур. ${nextLevel}`);
        return true;
      }
      return false;
    };

    const hasRegionPrivateProject = (types: HexBuildingType[]) => {
      const set = new Set(types);
      return state.tiles.some(
        (t) =>
          t.owner === faction &&
          t.regionCityId === c.id &&
          t.buildingProjects.some(
            (p) =>
              (p.kind === 'building' || p.kind === 'upgrade') &&
              p.ownership === 'private' &&
              p.buildingType !== undefined &&
              set.has(p.buildingType)
          )
      );
    };

    const waterTypes: HexBuildingType[] = ['water_pump', 'glacier_water_pump', 'wind_catcher'];
    const hasFarmBuiltOrQueued =
      getUpgradeCandidates(['farm']).length > 0 || hasRegionPrivateProject(['farm']);
    const hasWaterBuiltOrQueued =
      getUpgradeCandidates(waterTypes).length > 0 || hasRegionPrivateProject(waterTypes);

    // 2. Prioritize upgrading existing private buildings for urgent food/water deficits,
    //    but don't burn steel upgrading a farm before a missing water extractor is built/queued.
    if (foodDeficitNow && (hasWaterBuiltOrQueued || !waterDeficitNow) && tryPrivateUpgrade(['farm'])) continue;
    if (waterDeficitNow && (hasFarmBuiltOrQueued || !foodDeficitNow) && tryPrivateUpgrade(waterTypes)) continue;

    // 2b. Private Recycler on city hex itself if it has unexploited ruins
    // (wait until the first farm & water extractor are built or queued for neutral cities).
    const cityTile = state.tiles[c.y * state.width + c.x];
    const allowCityRecyclerNow =
      !c.privateSectorOnly ||
      ((!foodDeficitNow || hasFarmBuiltOrQueued) && (!waterDeficitNow || hasWaterBuiltOrQueued));
    if (
      allowCityRecyclerNow &&
      cityTile &&
      !cityTile.buildings.some((b) => b.type === 'recycler') &&
      !cityTile.buildingProjects.some(
        (p) => p.kind === 'building' && p.buildingType === 'recycler'
      ) &&
      ruinsTotal(cityTile.ruins) > 0
    ) {
      const def = HEX_BUILDING_DEFS.recycler;
      const res = resolvePrivateDefAffordability(c.privateEco.regionalPool, privStock, stateStock, def, {}, c);
      if (res.affordable) {
        commitPrivateCost(state, faction, c, res, auditSink, 'Частная стройка');
        const matWeight = computeCostMaterialWeight(res.cost);
        const reqMap = extractPhysicalCostMap(res.cost);
        cityTile.buildingProjects.push({
          id: `priv-${cityTile.x}-${cityTile.y}-${state.turn}-${cityTile.buildings.length + cityTile.buildingProjects.length}`,
          faction,
          kind: 'building',
          buildingType: 'recycler',
          ownership: 'private',
          fundedByPool: true,
          regionCityId: c.id,
          supplyCityId: c.id,
          turnsDone: 0,
          turnsTotal: res.buildTurns,
          materialsTotal: matWeight,
          materialsDelivered: matWeight,
          cost: res.cost,
          material: res.material,
          requiredMaterials: reqMap,
          reservedMaterials: { ...reqMap },
          deliveredMaterials: { ...reqMap },
        });
        c.privateEco.lastPrivateProjectNote = `Частная стройка: ${def.name} (${c.name})`;
        state.log.push(`Частный сектор (${c.name}) заложил «${def.name}» на руинах города`);
        continue;
      }
    }

    const wantPrivateEnergy =
      eco.energyRatio < 0.98 ||
      eco.privEnergyRequired > eco.privEnergyProduced + 0.5 ||
      (eco.autoProcureEnergy && eco.pubEnergyRequired > eco.pubEnergyProduced + 0.5);
    const wantPrivateLogistics =
      eco.disconnectedBuildings > 0 ||
      eco.bottleneckHexes > 0 ||
      eco.privLisUsed > eco.privLisGenerated + 2 ||
      (eco.autoProcureLogistics && eco.pubLisUsed > eco.pubLisGenerated + 2);
    if (!c.privateSectorOnly || (!foodDeficitNow && !waterDeficitNow)) {
      if (wantPrivateEnergy && tryPrivateUpgrade(['coal_power', 'wood_power', 'solar_panel', 'nuclear_plant'])) continue;
      if (wantPrivateLogistics && tryPrivateUpgrade(['truck_station', 'depot'])) continue;
    }

    // 3. Private Hex Property in region tiles
    const roadNodes = state.tiles.filter(
      (t) =>
        t.owner === faction &&
        (hasAnyRoadEdge(state.roadEdges, t.x, t.y, state.width, state.height) ||
          Boolean(t.roadProject?.roadConnectTo?.length) ||
          state.cities.some((ct) => ct.owner === faction && ct.x === t.x && ct.y === t.y))
    );
    const distToRoad = (t: HexTile) =>
      roadNodes.length > 0
        ? roadNodes.reduce((best, s) => Math.min(best, hexDistance(s.x, s.y, t.x, t.y, state.width)), Infinity)
        : 0;

    const ruinRegionTiles = state.tiles
      .filter(
        (t) =>
          t.owner === faction &&
          t.regionCityId === c.id &&
          TERRAIN_MOVE_COST[t.terrain] < 9 &&
          ruinsTotal(t.ruins) > 0 &&
          !state.cities.some((ct) => ct.x === t.x && ct.y === t.y) &&
          !villageSet.has(hexKey(t.x, t.y)) &&
          !t.buildings.some((b) => b.type === 'recycler') &&
          !t.buildingProjects.some(
            (p) => p.kind === 'building' && p.buildingType === 'recycler'
          )
      )
      .sort((a, b) => distToRoad(a) - distToRoad(b));

    const freeRegionTiles = state.tiles
      .filter(
        (t) =>
          t.owner === faction &&
          t.regionCityId === c.id &&
          TERRAIN_MOVE_COST[t.terrain] < 9 &&
          t.buildings.length === 0 &&
          t.buildingProjects.length === 0 &&
          !state.cities.some((ct) => ct.x === t.x && ct.y === t.y) &&
          !villageSet.has(hexKey(t.x, t.y))
      )
      .sort((a, b) => distToRoad(a) - distToRoad(b));

    const canPrivateAffordWithRoad = (t: HexTile, bt: HexBuildingType) => {
      const def = HEX_BUILDING_DEFS[bt];
      const steelPlan = findAutoRoadPlan(state, t.x, t.y, faction, 'steel');
      if (steelPlan.neededTiles.some((rt) => rt.owner !== faction)) return null;
      const steelRoadCost = steelPlan.neededTiles.length > 0
        ? multiplyResourceCost(getRoadBuildSpec(1, 'steel').cost, steelPlan.neededTiles.length)
        : {};
      const steelCheck = checkPrivateCost(
        c.privateEco.regionalPool,
        privStock,
        stateStock,
        addResourceCosts(def.cost, steelRoadCost),
        'steel',
        def.buildTurns,
        c
      );
      if (steelCheck.affordable) {
        return { plan: steelPlan, roadMat: 'steel' as BuildMaterial, res: steelCheck };
      }
      return null;
    };

    const hasRegionPrivateType = (types: HexBuildingType[]) =>
      getUpgradeCandidates(types).length > 0;
    const hasRegionPrivateProjectType = (types: HexBuildingType[]) => {
      const set = new Set(types);
      return state.tiles.some(
        (t) =>
          t.owner === faction &&
          t.regionCityId === c.id &&
          t.buildingProjects.some(
            (p) =>
              p.kind === 'building' &&
              p.ownership === 'private' &&
              p.buildingType !== undefined &&
              set.has(p.buildingType)
          )
      );
    };
    const pickAffordablePowerPlant = (tile: HexTile): HexBuildingType | null => {
      const candidates: HexBuildingType[] = [];
      if (combinedRaw('uranium') >= 6 && combinedRaw('water') >= 12) candidates.push('nuclear_plant');
      if (combinedRaw('coal') >= 8 && combinedRaw('water') >= 3) candidates.push('coal_power');
      if (tile.terrain === 2 && (tile.forestTimber ?? 0) > 0 && combinedRaw('water') >= 3) candidates.push('wood_power');
      candidates.push('solar_panel', 'coal_power');
      if (tile.terrain === 2 && (tile.forestTimber ?? 0) > 0) candidates.push('wood_power');
      for (const bt of candidates) {
        if (canPrivateAffordWithRoad(tile, bt) !== null) return bt;
      }
      return null;
    };
    const powerTypes: HexBuildingType[] = ['coal_power', 'wood_power', 'solar_panel', 'nuclear_plant'];
    const logiTypes: HexBuildingType[] = ['truck_station', 'depot'];

    let chosenTile: HexTile | null = null;
    let chosenType: HexBuildingType | null = null;

    // Build urgent survival infrastructure (farm, water extractor) before optional upgrades/scavenging.
    const hasAffordableFarmUpgrade = getUpgradeCandidates(['farm']).some(({ building }) => {
      const nextLevel = (building.level + 1) as HexUpgradeLevel;
      const additionalWorkers =
        getHexBuildingWorkers('farm', nextLevel) - getHexBuildingWorkers('farm', building.level);
      if (regSnap.unemployed < additionalWorkers) return false;
      const baseDef = HEX_BUILDING_DEFS[building.type];
      const mult = HEX_UPGRADE_COST_MULT[nextLevel];
      const scaledDef = {
        buildTurns: HEX_UPGRADE_TURNS[nextLevel],
        cost: multiplyResourceCost(baseDef.cost, mult),
      };
      return resolvePrivateDefAffordability(c.privateEco.regionalPool, privStock, stateStock, scaledDef, {}, c).affordable;
    });
    const canBuildMoreFarm =
      foodDeficitNow &&
      !hasRegionPrivateProjectType(['farm']) &&
      (!hasRegionPrivateType(['farm']) ||
        (c.privateSectorOnly && localFoodProd < localFoodNeed && !hasAffordableFarmUpgrade));
    const canBuildMoreWater =
      waterDeficitNow &&
      !hasRegionPrivateProjectType(waterTypes) &&
      (!hasRegionPrivateType(waterTypes) || (c.privateSectorOnly && localWaterProd < localWaterNeed));

    if (!chosenTile && canBuildMoreFarm) {
      const farmTiles = freeRegionTiles
        .filter((t) => TERRAIN_FERTILITY[t.terrain] > 0 && canPrivateAffordWithRoad(t, 'farm') !== null)
        .sort((a, b) => {
          const roadDiff = distToRoad(a) - distToRoad(b);
          const fertilityDiff = TERRAIN_FERTILITY[b.terrain] - TERRAIN_FERTILITY[a.terrain];
          // Private-only cities pay to extend roads themselves; in that case
          // prefer nearby plots first, then use fertility as the tie-breaker.
          if (c.privateSectorOnly && roadDiff !== 0) return roadDiff;
          if (fertilityDiff !== 0) return fertilityDiff;
          return roadDiff;
        });
      if (farmTiles[0]) {
        chosenTile = farmTiles[0];
        chosenType = 'farm';
      }
    }

    if (!chosenTile && canBuildMoreWater) {
      const gTile = freeRegionTiles.find(
        (t) =>
          t.terrain === 7 &&
          canPrivateAffordWithRoad(t, 'glacier_water_pump') !== null
      );
      if (gTile) {
        chosenTile = gTile;
        chosenType = 'glacier_water_pump';
      }
      const wTile = freeRegionTiles.find(
        (t) =>
          getWaterPumpSource(state, t, riverSet) !== null &&
          canPrivateAffordWithRoad(t, 'water_pump') !== null
      );
      if (!chosenTile && wTile) {
        chosenTile = wTile;
        chosenType = 'water_pump';
      }
      if (!chosenTile) {
        const windTile = freeRegionTiles.find(
          (t) => canPrivateAffordWithRoad(t, 'wind_catcher') !== null
        );
        if (windTile) {
          chosenTile = windTile;
          chosenType = 'wind_catcher';
        }
      }
    }

    // For neutral cities, do not spend remaining steel/credits on non-essential upgrades
    // or mines while the first farm or water extractor is still missing.
    const mustSaveForSurvival = Boolean(
      c.privateSectorOnly &&
        ((foodDeficitNow && !hasFarmBuiltOrQueued) ||
          (waterDeficitNow && !hasWaterBuiltOrQueued))
    );

    const depositMap: Record<RawResourceType, HexBuildingType> = {
      iron: 'iron_mine',
      water: 'water_pump',
      coal: 'coal_mine',
      oil: 'oil_derrick',
      rare: 'rare_mine',
      uranium: 'uranium_mine',
    };
    const depositPriority: Record<RawResourceType, number> = {
      iron: 0,
      coal: 1,
      oil: 2,
      water: 3,
      rare: 4,
      uranium: 5,
    };

    const pickCoreCharcoalKiln = (): { tile: HexTile; type: HexBuildingType } | null => {
      if (hasRegionPrivateType(['charcoal_kiln']) || hasRegionPrivateProjectType(['charcoal_kiln'])) return null;
      const forestTile = freeRegionTiles.find(
        (t) => t.terrain === 2 && (t.forestTimber ?? 0) > 0 && canPrivateAffordWithRoad(t, 'charcoal_kiln') !== null
      );
      return forestTile ? { tile: forestTile, type: 'charcoal_kiln' } : null;
    };

    const pickCoreDepositMine = (onlyBasic = false): { tile: HexTile; type: HexBuildingType } | null => {
      const candidates = freeRegionTiles
        .filter((t) => {
          if (!t.deposit || t.deposit.reserves <= 0) return false;
          if (onlyBasic && t.deposit.type !== 'iron' && t.deposit.type !== 'coal' && t.deposit.type !== 'oil') {
            return false;
          }
          const bt = depositMap[t.deposit.type];
          if (hasRegionPrivateType([bt]) || hasRegionPrivateProjectType([bt])) return false;
          return canPrivateAffordWithRoad(t, bt) !== null;
        })
        .sort((a, b) => {
          const pa = depositPriority[a.deposit!.type];
          const pb = depositPriority[b.deposit!.type];
          if (pa !== pb) return pa - pb;
          return distToRoad(a) - distToRoad(b);
        });
      const depTile = candidates[0];
      return depTile && depTile.deposit ? { tile: depTile, type: depositMap[depTile.deposit.type] } : null;
    };

    // For neutral cities, establish basic mines (iron/coal/oil) or charcoal kiln BEFORE
    // spending steel and credits on upgrading existing buildings to level 2.
    if (c.privateSectorOnly && !chosenTile && !mustSaveForSurvival) {
      const pick = pickCoreDepositMine(true) ?? pickCoreCharcoalKiln();
      if (pick) {
        chosenTile = pick.tile;
        chosenType = pick.type;
      }
    }

    // Try general upgrade of existing private buildings BEFORE spamming new copies of non-survival buildings
    if (!chosenTile && !mustSaveForSurvival) {
      const anyUpgradeFirst = tryPrivateUpgrade([
        'steel_mill',
        'refinery',
        'biofuel_plant',
        'ammo_plant',
        'iron_mine',
        'coal_mine',
        'oil_derrick',
        'rare_mine',
        'uranium_mine',
        'charcoal_kiln',
        'farm',
        'water_pump',
        'glacier_water_pump',
        'wind_catcher',
        'coal_power',
        'wood_power',
        'solar_panel',
        'recycler',
        'truck_station',
        'depot',
      ]);
      if (anyUpgradeFirst) continue;
    }

    // Only build new structures when no upgradeable private building of that type could be upgraded
    if (!chosenTile && !mustSaveForSurvival) {
      const ruinTile = ruinRegionTiles.find(
        (t) => canPrivateAffordWithRoad(t, 'recycler') !== null
      );
      if (ruinTile && !hasRegionPrivateType(['recycler']) && !hasRegionPrivateProjectType(['recycler'])) {
        chosenTile = ruinTile;
        chosenType = 'recycler';
      }
    }

    // Proactively allow private sector to build power plants and truck stations when energy/logistics is needed
    // or there is profitable state demand for private supply.
    if (
      !chosenTile &&
      !mustSaveForSurvival &&
      wantPrivateEnergy &&
      !hasRegionPrivateProjectType(powerTypes) &&
      (eco.energyProduced < eco.energyRequired * 1.25 || eco.privEnergyRequired > eco.privEnergyProduced)
    ) {
      const energyTile =
        freeRegionTiles.find((t) =>
          hasAnyRoadEdge(state.roadEdges, t.x, t.y, state.width, state.height) &&
          pickAffordablePowerPlant(t) !== null
        ) ?? freeRegionTiles.find((t) => pickAffordablePowerPlant(t) !== null);
      if (energyTile) {
        const pwrType = pickAffordablePowerPlant(energyTile);
        if (pwrType) {
          chosenTile = energyTile;
          chosenType = pwrType;
        }
      }
    }

    if (
      !chosenTile &&
      !mustSaveForSurvival &&
      wantPrivateLogistics &&
      !hasRegionPrivateProjectType(logiTypes) &&
      (eco.lisGenerated < eco.lisUsed * 1.3 ||
        eco.disconnectedBuildings > 0 ||
        eco.bottleneckHexes > 0 ||
        eco.privLisUsed > eco.privLisGenerated)
    ) {
      const logiTile =
        freeRegionTiles.find((t) =>
          hasAnyRoadEdge(state.roadEdges, t.x, t.y, state.width, state.height) &&
          canPrivateAffordWithRoad(t, 'truck_station') !== null
        ) ?? freeRegionTiles.find((t) => canPrivateAffordWithRoad(t, 'truck_station') !== null);
      if (logiTile) {
        chosenTile = logiTile;
        chosenType = 'truck_station';
      }
    }

    if (!chosenTile && !mustSaveForSurvival) {
      const pick = pickCoreDepositMine(false);
      if (pick) {
        chosenTile = pick.tile;
        chosenType = pick.type;
      }
    }

    if (!chosenTile && !mustSaveForSurvival) {
      const pick = pickCoreCharcoalKiln();
      if (pick) {
        chosenTile = pick.tile;
        chosenType = pick.type;
      }
    }

    if (!chosenTile && !mustSaveForSurvival) {
      const candidateTile =
        freeRegionTiles.find((t) =>
          hasAnyRoadEdge(state.roadEdges, t.x, t.y, state.width, state.height)
        ) ?? freeRegionTiles[0];
      if (candidateTile) {
        if (
          !chosenTile &&
          eco.energyProduced < eco.energyRequired * 1.2 &&
          !hasRegionPrivateProjectType(powerTypes)
        ) {
          const pwrType = pickAffordablePowerPlant(candidateTile);
          if (pwrType) {
            chosenTile = candidateTile;
            chosenType = pwrType;
          }
        }
        if (
          !chosenTile &&
          (eco.disconnectedBuildings > 0 || eco.lisGenerated < eco.lisUsed * 1.2) &&
          !hasRegionPrivateProjectType(logiTypes) &&
          canPrivateAffordWithRoad(candidateTile, 'truck_station') !== null
        ) {
          chosenTile = candidateTile;
          chosenType = 'truck_station';
        }
        if (
          !chosenTile &&
          combinedRaw('iron') >= 16 &&
          combinedRaw('coal') >= 8 &&
          !hasRegionPrivateType(['steel_mill']) &&
          canPrivateAffordWithRoad(candidateTile, 'steel_mill') !== null
        ) {
          chosenTile = candidateTile;
          chosenType = 'steel_mill';
        }
        if (
          !chosenTile &&
          combinedRaw('oil') >= 16 &&
          !hasRegionPrivateType(['refinery']) &&
          canPrivateAffordWithRoad(candidateTile, 'refinery') !== null
        ) {
          chosenTile = candidateTile;
          chosenType = 'refinery';
        }
        if (
          !chosenTile &&
          TERRAIN_FERTILITY[candidateTile.terrain] >= 0.6 &&
          !hasRegionPrivateType(['farm']) &&
          canPrivateAffordWithRoad(candidateTile, 'farm') !== null
        ) {
          chosenTile = candidateTile;
          chosenType = 'farm';
        }
      }
    }

    if (chosenTile && chosenType) {
      const bundle = canPrivateAffordWithRoad(chosenTile, chosenType);
      if (bundle) {
        commitPrivateCost(state, faction, c, bundle.res, auditSink, 'Частная стройка + дорога');
        const def = HEX_BUILDING_DEFS[chosenType];
        const bSpec = getMaterialBuildSpec(def, bundle.res.material);
        const matWeight = computeCostMaterialWeight(bSpec.cost);
        const bReq = extractPhysicalCostMap(bSpec.cost);
        chosenTile.buildingProjects.push({
          id: `priv-${chosenTile.x}-${chosenTile.y}-${state.turn}-${chosenTile.buildings.length + chosenTile.buildingProjects.length}`,
          faction,
          kind: 'building',
          buildingType: chosenType,
          ownership: 'private',
          fundedByPool: true,
          regionCityId: c.id,
          supplyCityId: c.id,
          turnsDone: 0,
          turnsTotal: bSpec.buildTurns,
          materialsTotal: matWeight,
          materialsDelivered: 0,
          cost: bSpec.cost,
          material: bundle.res.material,
          requiredMaterials: bReq,
          reservedMaterials: { ...bReq },
          deliveredMaterials: {},
        });

        const roadSpec = getRoadBuildSpec(1, bundle.roadMat);
        const roadMatWeight = computeCostMaterialWeight(roadSpec.cost);
        const rReq = extractPhysicalCostMap(roadSpec.cost);
        for (const rt of bundle.plan.neededTiles) {
          const pIdx = bundle.plan.pathTiles.indexOf(rt);
          const prevT = pIdx > 0 ? bundle.plan.pathTiles[pIdx - 1] : undefined;
          const connectTo: [number, number][] = prevT ? [[prevT.x, prevT.y]] : [];
          if (rt.roadProject && rt.roadProject.fundedByPool) {
            for (const [cx, cy] of connectTo) mergeRoadConnectTo(rt.roadProject, cx, cy);
            rt.roadProject.cost = addResourceCosts(rt.roadProject.cost, roadSpec.cost);
            rt.roadProject.materialsTotal += roadMatWeight;
            if (!rt.roadProject.requiredMaterials) rt.roadProject.requiredMaterials = {};
            if (!rt.roadProject.reservedMaterials) rt.roadProject.reservedMaterials = {};
            for (const [mk, mv] of Object.entries(rReq) as [PhysicalResourceKey, number][]) {
              rt.roadProject.requiredMaterials[mk] = Number(((rt.roadProject.requiredMaterials[mk] ?? 0) + mv).toFixed(2));
              rt.roadProject.reservedMaterials[mk] = Number(((rt.roadProject.reservedMaterials[mk] ?? 0) + mv).toFixed(2));
            }
            continue;
          }
          rt.roadProject = {
            id: `pr-${rt.x}-${rt.y}-${state.turn}`,
            faction,
            kind: 'road',
            targetRoad: 1,
            ownership: 'private',
            fundedByPool: true,
            material: bundle.roadMat,
            regionCityId: c.id,
            supplyCityId: c.id,
            turnsDone: 0,
            turnsTotal: roadSpec.buildTurns,
            materialsTotal: roadMatWeight,
            materialsDelivered: 0,
            cost: roadSpec.cost,
            requiredMaterials: rReq,
            reservedMaterials: { ...rReq },
            deliveredMaterials: {},
            roadConnectTo: connectTo.length > 0 ? connectTo : undefined,
          };
        }

        const roadNote =
          bundle.plan.neededTiles.length > 0
            ? ` + дорога (${bundle.plan.neededTiles.length} гекс.)`
            : '';
        c.privateEco.lastPrivateProjectNote = `Частная стройка: ${def.name} (${chosenTile.x}, ${chosenTile.y})${roadNote}`;
        state.log.push(`Частный сектор (${c.name}) начал стройку: ${def.name}${roadNote}`);
      }
    }
  }
}

export function applyEconomyTurn(
  state: GameState,
  faction: number,
  auditSink?: TurnAuditSink
): EconomyBreakdown {
  if (!state.privateStockpiles) {
    state.privateStockpiles = state.players.map(() => createEmptyPrivateStockpile());
  }
  if (!state.privateStockpiles[faction]) {
    state.privateStockpiles[faction] = createEmptyPrivateStockpile();
  }
  if (!state.autoProcurePrivate) {
    state.autoProcurePrivate = state.players.map(() => true);
  }
  if (!state.autoProcureEnergy) {
    state.autoProcureEnergy = state.players.map(() => true);
  }
  if (!state.autoProcureLogistics) {
    state.autoProcureLogistics = state.players.map(() => true);
  }

  const ownedCities = state.cities.filter((c) => c.owner === faction);
  for (const c of ownedCities) ensureCityStocks(c);
  ensureStateMoneyCents(state);
  const propertyLedgerStartIdx = state.lastTransferLedger?.length ?? 0;

  const logistics = computeFactionLogistics(state, faction);
  const runInAuditStage = <T,>(stage: MoneyFlowStage, fn: () => T): T => {
    if (!auditSink) return withMoneyTransferStage(stage, fn);
    const before = captureFactionWallets(state, faction);
    const beforeIdx = state.lastTransferLedger?.length ?? 0;
    const result = withMoneyTransferStage(stage, fn);
    const afterIdx = state.lastTransferLedger?.length ?? 0;
    if (afterIdx > beforeIdx) {
      auditSink.recordStage(
        stage,
        before,
        captureFactionWallets(state, faction),
        beforeIdx - auditSink.ledgerBaseIdx,
        afterIdx - auditSink.ledgerBaseIdx
      );
    }
    return result;
  };
  const isAIFaction = Boolean(state.players[faction]?.isAI);
  let allowStateInvestment = isAIFaction;
  let stateInvestmentBudgetRef: { remainingCents: number } | undefined;
  if (!isAIFaction) {
    if (!state.stateAutoInvest) {
      state.stateAutoInvest = state.players.map((p) => createDefaultStateAutoInvestConfig(p?.isAI));
    }
    if (!state.stateAutoInvest[faction]) {
      state.stateAutoInvest[faction] = createDefaultStateAutoInvestConfig(false);
    }
    const cfg = state.stateAutoInvest[faction];
    const due = cfg.lastRunTurn === undefined || state.turn - cfg.lastRunTurn >= 3;
    if (cfg.enabled && due) {
      cfg.lastRunTurn = state.turn;
      const pct = Math.max(0, Math.min(100, Number.isFinite(cfg.treasurySharePct) ? cfg.treasurySharePct : 25));
      const treasury = Math.max(0, Math.trunc(state.treasuryCents?.[faction] ?? 0));
      const budgetCents = Math.floor((treasury * pct) / 100);
      if (budgetCents > 0) {
        allowStateInvestment = true;
        stateInvestmentBudgetRef = { remainingCents: budgetCents };
        state.log.push(
          `Автоинвест государства: лимит ${fromCents(budgetCents).toFixed(2)} Кр (${pct}% казны)`
        );
      }
    }
  }
  // Execute the authoritative deterministic PropertyAsset ownership economy turn (strict integer cents, drift === 0)
  const assetSummaries = runFactionPropertyEconomyTurn(state, faction, {
    logistics,
    allowAIExpansion: true,
    allowStateInvestment,
    runInStage: runInAuditStage,
    stateInvestmentBudgetRef,
  });

  // Physical spoilage: one pass per turn over private and public city stock, with no monetary legs.
  applyFactionResourceSpoilage(state, faction);

  // Ensure private sector actively connects its hex PropertyAssets to the road network.
  for (const c of ownedCities) {
    queuePrivateRoad(state, faction, c, auditSink);
  }

  if (auditSink) {
    const propertyLedgerSlice = (state.lastTransferLedger ?? []).slice(propertyLedgerStartIdx);
    auditSink.monetary = buildMonetaryAuditSnapshotFromSummaries(assetSummaries, propertyLedgerSlice);
  }

  // Compute read-only breakdown snapshot synced from the authoritative integer-cent balances & PropertyAsset results
  // This legacy calculation is retained only as a read-only UI breakdown.
  // Its float-based monetary audit is intentionally not fed into the PropertyAsset audit.
  const eco = computeFactionEconomy(state, faction, logistics);

  // Override aggregate totals with authoritative PropertyAsset results so UI shows real simulation numbers
  let sumEnergyProd = 0;
  let sumEnergyReq = 0;
  let sumPubEnergyProd = 0;
  let sumPrivEnergyProd = 0;
  let sumPubEnergyReq = 0;
  let sumPrivEnergyReq = 0;
  let sumPubEnergyAlloc = 0;
  let sumPrivEnergyAlloc = 0;
  let sumWorkersAvail = 0;
  let sumWorkersUsed = 0;
  let sumFoodDeficit = 0;
  let sumPubWagesCents = 0;
  let sumPrivWagesCents = 0;
  let sumTaxCents = 0;
  let sumIncomeTaxCents = 0;
  let sumSubsidyCents = 0;
  let sumVillageBuyCents = 0;
  let sumVillageVol = 0;
  let sumHousingCap = 0;
  for (const s of assetSummaries) {
    sumEnergyProd += s.energyProduced;
    sumEnergyReq += s.energyRequired;
    sumPubEnergyProd += s.pubEnergyProduced;
    sumPrivEnergyProd += s.privEnergyProduced;
    sumPubEnergyReq += s.pubEnergyRequired;
    sumPrivEnergyReq += s.privEnergyRequired;
    sumPubEnergyAlloc += s.pubEnergyAllocated;
    sumPrivEnergyAlloc += s.privEnergyAllocated;
    sumWorkersAvail += s.workersAvailable;
    sumWorkersUsed += s.workersAllocated;
    sumFoodDeficit += s.deficits.food ?? 0;
    sumPubWagesCents += s.publicWagesCents;
    sumPrivWagesCents += s.privateWagesCents;
    sumTaxCents += s.totalTaxCents;
    sumIncomeTaxCents += s.incomeTaxCents;
    sumSubsidyCents += s.subsidyCents;
    sumVillageBuyCents += s.villageTradeBuyCents;
    sumVillageVol += s.villageTradeVolume;
    sumHousingCap += getCityHousingPopCap(state, s.cityId);
  }
  const totalPop = ownedCities.reduce((acc, c) => acc + c.pop, 0);
  const weightedQol = totalPop > 0
    ? ownedCities.reduce((acc, c) => acc + c.qol * c.pop, 0) / totalPop
    : 0;
  eco.energyProduced = Number(sumEnergyProd.toFixed(1));
  eco.energyRequired = Number(sumEnergyReq.toFixed(1));
  eco.energyRatio = sumEnergyReq > 0 ? Math.min(1, sumEnergyProd / sumEnergyReq) : 1;
  eco.pubEnergyProduced = Math.round(sumPubEnergyProd);
  eco.privEnergyProduced = Math.round(sumPrivEnergyProd);
  eco.pubEnergyRequired = Math.round(sumPubEnergyReq);
  eco.privEnergyRequired = Math.round(sumPrivEnergyReq);
  eco.pubEnergyRatio = Number(
    (sumPubEnergyReq > 0 ? Math.min(1, sumPubEnergyAlloc / sumPubEnergyReq) : 1).toFixed(2)
  );
  eco.privEnergyRatio = Number(
    (sumPrivEnergyReq > 0 ? Math.min(1, sumPrivEnergyAlloc / sumPrivEnergyReq) : 1).toFixed(2)
  );
  eco.workforceAvailable = sumWorkersAvail;
  eco.workforceUsed = sumWorkersUsed;
  eco.publicWorkforceUsed = assetSummaries.reduce((acc, s) => acc + s.publicWorkers, 0);
  eco.privateWorkforceUsed = assetSummaries.reduce((acc, s) => acc + s.privateWorkers, 0);
  eco.housingCapTotal = sumHousingCap;
  eco.populationTotal = totalPop;
  eco.avgQol = Math.round(weightedQol);
  eco.publicWagesTotal = fromCents(sumPubWagesCents);
  eco.privateWagesTotal = fromCents(sumPrivWagesCents);
  eco.salesTaxTotal = fromCents(sumTaxCents);
  eco.incomeTaxTotal = fromCents(sumIncomeTaxCents);
  eco.subsidiesTotal = fromCents(sumSubsidyCents);
  eco.villageTradeVolume = Number(sumVillageVol.toFixed(1));
  eco.villageTradeCredits = fromCents(sumVillageBuyCents);
  eco.citizenCreditsTotal = fromCents(
    ownedCities.reduce((acc, c) => acc + Math.trunc(c.privateEco.citizenCreditsCents ?? 0), 0)
  );
  eco.regionalPoolTotal = fromCents(
    ownedCities.reduce((acc, c) => acc + Math.trunc(c.privateEco.regionalPoolCents ?? 0), 0)
  );

  // Populate authoritative marketStats directly from actual PropertyAsset warehouse deltas.
  // Civic heating, population food and army food in computeFactionEconomy are read-only estimates;
  // they do not debit city.publicStock/privateStock and must not be counted as warehouse consumption.
  const summaryMap = new Map(assetSummaries.map((s) => [s.cityId, s]));
  for (const c of ownedCities) {
    ensureCityMarketPrices(c);
    if (!c.marketStats) c.marketStats = {};
    const citySummary = summaryMap.get(c.id);
    for (const key of PHYSICAL_RESOURCE_KEYS) {
      const base = getResourceMarketPrice(getPhysicalResourceCategory(key), key);
      const prevStat = c.marketStats[key];
      const curP = c.marketPrices?.[key] ?? base;
      const localProd = Number((citySummary?.produced[key] ?? prevStat?.localProd ?? 0).toFixed(1));
      const localCons = Number((citySummary?.consumed[key] ?? prevStat?.localCons ?? 0).toFixed(1));
      const localStock = Number(getWarehouseTotal(c, key, 'total').toFixed(1));
      c.marketStats[key] = {
        price: curP,
        prevPrice: prevStat?.prevPrice ?? curP,
        basePrice: base,
        localProd,
        localCons,
        localStock,
        publicProd: Number((citySummary?.publicProduced[key] ?? 0).toFixed(2)),
        publicCons: Number((citySummary?.publicConsumed[key] ?? 0).toFixed(2)),
        privateProd: Number((citySummary?.privateProduced[key] ?? 0).toFixed(2)),
        privateCons: Number((citySummary?.privateConsumed[key] ?? 0).toFixed(2)),
        pressure: citySummary?.pressures[key] ?? prevStat?.pressure ?? 'balanced',
        publicBought: prevStat?.publicBought ?? 0,
        publicSold: prevStat?.publicSold ?? 0,
        publicCredits: prevStat?.publicCredits ?? 0,
        privateBought: prevStat?.privateBought ?? 0,
        privateSold: prevStat?.privateSold ?? 0,
        privateCredits: prevStat?.privateCredits ?? 0,
      };
    }
    if (citySummary) {
      if (!eco.cityLogisticsFlows) eco.cityLogisticsFlows = {};
      eco.cityLogisticsFlows[c.id] = {
        pubProd: { ...citySummary.publicProduced },
        privProd: { ...citySummary.privateProduced },
        pubCons: { ...citySummary.publicConsumed },
        privCons: { ...citySummary.privateConsumed },
        deficits: { ...citySummary.deficits },
        tileBuffered: eco.cityLogisticsFlows[c.id]?.tileBuffered ?? [],
        tileHauled: eco.cityLogisticsFlows[c.id]?.tileHauled ?? [],
      };
    }
  }
  // Real trade counters (publicBought/Sold/Credits, privateBought/Sold/Credits) are reset
  // at the start of beginActiveFactionTurn and preserved here.

  applyReserveFoodStarvation(state, faction, sumFoodDeficit > 0.25);
  syncDisplayCreditsFromCents(state);
  syncFactionStockpilesFromCities(state, faction);

  if (sumFoodDeficit > 0.25) {
    state.log.push(`Голод во фракции ${state.players[faction]?.name ?? faction + 1}!`);
  }
  if ((state.lastMoneyDriftCents ?? 0) !== 0) {
    state.log.push(`Аудит денег: дрейф ${state.lastMoneyDriftCents} ц.!`);
  }
  state.log = state.log.slice(-10);
  return eco;
}

export function recalculateCityMarketPrices(state: GameState, faction: number): void {
  for (const c of state.cities) {
    if (c.owner !== faction) continue;
    ensureCityStocks(c);
    ensureCityMarketPrices(c);
    if (!c.marketStats) c.marketStats = {};

    const inbound = getCityInboundInTransit(state, c.id);

    for (const key of PHYSICAL_RESOURCE_KEYS) {
      const base = getResourceMarketPrice(getPhysicalResourceCategory(key), key);
      const prevPrice = c.marketPrices![key] ?? base;
      const localProd =
        (c.logisticsStats?.publicProd[key] ?? 0) + (c.logisticsStats?.privateProd[key] ?? 0);
      const localCons =
        (c.logisticsStats?.publicCons[key] ?? 0) + (c.logisticsStats?.privateCons[key] ?? 0);
      // Display actual on-hand warehouse stock in stats; pricing uses tradable supply (private + enabled state surplus above reserve) and unmet demand.
      const localStock = getWarehouseTotal(c, key, 'total');
      const tradableStock = getCityTradableStock(state, c, key);
      const unmetDemand = c.logisticsStats?.deficits?.[key] ?? 0;
      const incomingStock = inbound[key] ?? 0;
      const avgCons = c.avgConsumption?.[key] ?? 0;

      const { nextPrice, pressure } = computeNextCityResourcePrice({
        resource: key,
        currentPrice: prevPrice,
        localProd,
        localCons,
        localStock: tradableStock,
        incomingStock,
        avgCons,
        unmetDemand,
      });

      c.marketPrices![key] = nextPrice;
      const hist = c.marketPriceHistory![key] ?? [];
      hist.push(nextPrice);
      if (hist.length > PRICE_HISTORY_LIMIT) {
        c.marketPriceHistory![key] = hist.slice(hist.length - PRICE_HISTORY_LIMIT);
      } else {
        c.marketPriceHistory![key] = hist;
      }

      const prevStat = c.marketStats[key];
      c.marketStats[key] = {
        price: nextPrice,
        prevPrice,
        basePrice: base,
        localProd: Number(localProd.toFixed(1)),
        localCons: Number(localCons.toFixed(1)),
        localStock: Number(localStock.toFixed(1)),
        pressure,
        publicBought: prevStat?.publicBought ?? 0,
        publicSold: prevStat?.publicSold ?? 0,
        publicCredits: prevStat?.publicCredits ?? 0,
        privateBought: prevStat?.privateBought ?? 0,
        privateSold: prevStat?.privateSold ?? 0,
        privateCredits: prevStat?.privateCredits ?? 0,
      };
    }
  }
}

function getMigrationRouteCosts(
  state: GameState,
  from: [number, number],
  maxCost = 18
): Map<string, number> {
  const startKey = hexKey(from[0], from[1]);
  const costs = new Map<string, number>([[startKey, 0]]);
  const queue: { x: number; y: number; cost: number }[] = [{ x: from[0], y: from[1], cost: 0 }];

  // Binary min-heap keeps Dijkstra queue operations logarithmic.
  const push = (node: { x: number; y: number; cost: number }) => {
    let i = queue.length;
    queue.push(node);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (queue[parent].cost <= node.cost) break;
      queue[i] = queue[parent];
      i = parent;
    }
    queue[i] = node;
  };
  const pop = (): { x: number; y: number; cost: number } | undefined => {
    if (queue.length === 0) return undefined;
    const root = queue[0];
    const tail = queue.pop()!;
    if (queue.length > 0) {
      let i = 0;
      while (true) {
        const left = i * 2 + 1;
        const right = left + 1;
        if (left >= queue.length) break;
        const child = right < queue.length && queue[right].cost < queue[left].cost ? right : left;
        if (queue[child].cost >= tail.cost) break;
        queue[i] = queue[child];
        i = child;
      }
      queue[i] = tail;
    }
    return root;
  };

  while (queue.length > 0) {
    const current = pop()!;
    const currentKey = hexKey(current.x, current.y);
    if (current.cost > (costs.get(currentKey) ?? Infinity) || current.cost > maxCost) continue;
    for (const [nx, ny] of getNeighbors(current.x, current.y, state.width, state.height)) {
      const tile = state.tiles[ny * state.width + nx];
      if (!tile || TERRAIN_MOVE_COST[tile.terrain] >= 9) continue;
      const terrainCost = Math.max(1, TERRAIN_MOVE_COST[tile.terrain]);
      const roadFactor =
        getRoadEdgeTier(state.roadEdges, current.x, current.y, nx, ny) > 0 ? 0.58 : 1;
      const nextCost = current.cost + terrainCost * roadFactor;
      const key = hexKey(nx, ny);
      if (nextCost <= maxCost && nextCost < (costs.get(key) ?? Infinity)) {
        costs.set(key, nextCost);
        push({ x: nx, y: ny, cost: nextCost });
      }
    }
  }
  return costs;
}

export interface NeutralEconomySnapshot {
  sim: GameState;
  logistics: LogisticsSnapshot;
  economy: EconomyBreakdown;
}

function createNeutralEconomySim(state: GameState): { sim: GameState; neutralCities: City[] } | null {
  const neutralCities = state.cities.filter((city) => city.owner === -1);
  if (neutralCities.length === 0) return null;

  // Run the exact same production, consumption, private investment, warehouse and
  // village-trade pipeline in an isolated virtual faction. The real game keeps
  // neutral ownership (-1), so this simulation cannot touch a player's economy.
  const sim = {
    ...state,
    roadEdges: state.roadEdges ? { ...state.roadEdges } : {},
    players: [{ id: 'neutral-market', name: 'Нейтральный рынок', isAI: true, color: '#888888' }],
    cities: [], tiles: [], villages: [], units: [], models: [], reserves: [], trainingQueue: [], returnQueue: [],
    stockpiles: [createEmptyPrivateStockpile()], privateStockpiles: [createEmptyPrivateStockpile()],
    autoProcurePrivate: [false],
    autoProcureEnergy: [false],
    autoProcureLogistics: [false],
    autoTradeRules: [{}], research: [[]], cargoShipments: [], log: [],
  } as GameState;
  sim.cities = neutralCities.map((city) => ({
    ...structuredClone(city),
    owner: 0,
    privateSectorOnly: true,
    isCapital: false,
    policy: { ...city.policy, incomeTaxRate: 0, salesTaxRate: 0, subsidyPerTurn: 0 },
    autoOrderConfig: { enabled: false, criticalTurns: 3, normalTurns: 2 },
  }));
  sim.tiles = state.tiles.map((tile) => ({
    ...tile,
    localStock: tile.localStock ? { ...tile.localStock } : tile.localStock,
    deposit: tile.deposit ? { ...tile.deposit } : tile.deposit,
    ruins: tile.ruins ? { ...tile.ruins } : tile.ruins,
    owner: tile.owner === -1 ? 0 : -2,
    regionCityId: null,
    buildings: tile.owner === -1
      ? structuredClone(tile.buildings).map((building) => ({ ...building, ownership: 'private' as const }))
      : [],
    buildingProjects: tile.owner === -1
      ? structuredClone(tile.buildingProjects).map((project) => ({
          ...project,
          faction: 0,
          ownership: 'private' as const,
          fundedByPool: true,
        }))
      : [],
    roadProject: tile.owner === -1 && tile.roadProject
      ? { ...structuredClone(tile.roadProject), faction: 0, ownership: 'private' as const, fundedByPool: true }
      : null,
  }));
  const villagePartners = getVillageTradePartnerMap(state, true);
  sim.villages = state.villages
    .filter((village) => villagePartners.get(village.id)?.owner === -1)
    .map((village) => ({ ...village }));
  sim.cargoShipments = (state.cargoShipments ?? [])
    .filter((shipment) => shipment.faction === -1)
    .map((shipment) => ({ ...shipment, faction: 0 }));
  sim.log = [];

  assignRegions(sim);
  return { sim, neutralCities };
}

export function computeNeutralEconomy(state: GameState): NeutralEconomySnapshot | null {
  const ctx = createNeutralEconomySim(state);
  if (!ctx) return null;
  const { sim } = ctx;
  const logistics = computeFactionLogistics(sim, 0);
  const economy = computeFactionEconomy(sim, 0, logistics);
  return { sim, logistics, economy };
}

function runNeutralCityEconomy(state: GameState, _enableDebugLog = true): void {
  const ctx = createNeutralEconomySim(state);
  if (!ctx) return;
  const { sim, neutralCities } = ctx;

  // Legacy float-based neutral audit is disabled; simulation behavior remains unchanged.
  advanceConstructionTurn(sim, 0);
  applyEconomyTurn(sim, 0);

  const simulatedCities = new Map(sim.cities.map((city) => [city.id, city]));
  for (const city of neutralCities) {
    const simulated = simulatedCities.get(city.id);
    if (!simulated) continue;
    Object.assign(city, simulated, {
      owner: -1,
      privateSectorOnly: undefined,
      isCapital: city.isCapital,
      policy: city.policy,
      autoOrderConfig: city.autoOrderConfig,
    });
  }

  for (let i = 0; i < state.tiles.length; i++) {
    const original = state.tiles[i];
    if (original.owner !== -1) continue;
    const simulated = sim.tiles[i];
    original.buildings = simulated.buildings;
    original.regionCityId = simulated.regionCityId;
    original.buildingProjects = simulated.buildingProjects.map((project) => ({ ...project, faction: -1 }));
    original.road = simulated.road;
    original.roadProject = simulated.roadProject ? { ...simulated.roadProject, faction: -1 } : simulated.roadProject;
    original.localStock = simulated.localStock;
    original.deposit = simulated.deposit;
    original.ruins = simulated.ruins;
  }
  if (sim.roadEdges) {
    if (!state.roadEdges) state.roadEdges = {};
    for (const [ek, tier] of Object.entries(sim.roadEdges)) {
      if ((state.roadEdges[ek] ?? 0) < tier) {
        const [aStr, bStr] = ek.split('|');
        const [ax, ay] = aStr.split(',').map(Number);
        const [bx, by] = bStr.split(',').map(Number);
        const tA = state.tiles[ay * state.width + ax];
        const tB = state.tiles[by * state.width + bx];
        if (tA?.owner === -1 && tB?.owner === -1) state.roadEdges[ek] = tier;
      }
    }
  }

  const otherShipments = (state.cargoShipments ?? []).filter((shipment) => shipment.faction !== -1);
  const neutralShipments = (sim.cargoShipments ?? []).map((shipment) => ({ ...shipment, faction: -1 }));
  state.cargoShipments = [...otherShipments, ...neutralShipments];
  state.nextShipmentId = Math.max(state.nextShipmentId ?? 1, sim.nextShipmentId ?? 1);

  state.lastTransferLedger ??= [];
  advanceNeutralCityArmies(neutralCities, (record) => {
    state.lastTransferLedger!.push(record);
  }, state);
}

function connectNeutralRoadBFS(
  state: GameState,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  preferredCityId: string
): void {
  if (fromX === toX && fromY === toY) return;
  if (!state.roadEdges) state.roadEdges = {};
  const startKey = hexKey(fromX, fromY);
  const goalKey = hexKey(toX, toY);
  const prev = new Map<string, [number, number] | null>([[startKey, null]]);
  const queue: [number, number, number][] = [[fromX, fromY, 0]];
  const dist = new Map<string, number>([[startKey, 0]]);

  while (queue.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i][2] < queue[bestIdx][2]) bestIdx = i;
    }
    const [cx, cy, curCost] = queue.splice(bestIdx, 1)[0];
    const ck = hexKey(cx, cy);
    if (curCost > (dist.get(ck) ?? Infinity)) continue;
    if (ck === goalKey) break;

    for (const [nx, ny] of getNeighbors(cx, cy, state.width, state.height)) {
      const nt = state.tiles[ny * state.width + nx];
      if (!nt || nt.owner !== -1 || TERRAIN_MOVE_COST[nt.terrain] >= 9) continue;
      const nk = hexKey(nx, ny);
      const hasEdge = getRoadEdgeTier(state.roadEdges, cx, cy, nx, ny) > 0;
      const stepCost = hasEdge
        ? 0.25
        : nt.regionCityId === preferredCityId
          ? 1
          : 2.5;
      const nextCost = curCost + stepCost;
      if (nextCost < (dist.get(nk) ?? Infinity)) {
        dist.set(nk, nextCost);
        prev.set(nk, [cx, cy]);
        queue.push([nx, ny, nextCost]);
      }
    }
  }

  if (!prev.has(goalKey)) return;
  let cur: [number, number] = [toX, toY];
  while (true) {
    const p = prev.get(hexKey(cur[0], cur[1]));
    if (!p) break;
    const roadDelta = setRoadEdgeTier(state.roadEdges, p[0], p[1], cur[0], cur[1], 1);
    applyRoadEdgeDelta(state, roadDelta);
    const tA = state.tiles[p[1] * state.width + p[0]];
    const tB = state.tiles[cur[1] * state.width + cur[0]];
    if (tA) tA.road = Math.max(tA.road, 1) as RoadTier;
    if (tB) tB.road = Math.max(tB.road, 1) as RoadTier;
    cur = p;
  }
}

function bootstrapNeutralCityRegions(state: GameState): void {
  const ctx = createNeutralEconomySim(state);
  if (!ctx) return;
  const { sim, neutralCities } = ctx;

  // Persist initial neutral region assignments so bootstrap and UI inspect the same regions.
  for (let i = 0; i < state.tiles.length; i++) {
    if (state.tiles[i].owner === -1) {
      state.tiles[i].regionCityId = sim.tiles[i].regionCityId;
    }
  }

  const riverSet = new Set(state.riverEdges);
  const cityKeySet = new Set(state.cities.map((c) => hexKey(c.x, c.y)));
  const villageKeySet = new Set(state.villages.map((v) => hexKey(v.x, v.y)));

  const depositMineType: Partial<Record<RawResourceType, HexBuildingType>> = {
    iron: 'iron_mine',
    coal: 'coal_mine',
    oil: 'oil_derrick',
  };

  for (const city of neutralCities) {
    const cityTile = state.tiles[city.y * state.width + city.x];
    if (!cityTile || cityTile.owner !== -1) continue;

    const regionTiles = state.tiles.filter(
      (t) =>
        t.owner === -1 &&
        t.regionCityId === city.id &&
        TERRAIN_MOVE_COST[t.terrain] < 9
    );

    const hasTypeInRegion = (bt: HexBuildingType) =>
      regionTiles.some((t) => t.buildings.some((b) => b.type === bt));

    const getFreeTiles = () =>
      regionTiles.filter((t) => {
        const k = hexKey(t.x, t.y);
        return (
          t.buildings.length === 0 &&
          t.buildingProjects.length === 0 &&
          !cityKeySet.has(k) &&
          !villageKeySet.has(k)
        );
      });

    const placePrivateBuilding = (
      tile: HexTile,
      type: HexBuildingType,
      tag: string,
      connectRoad = true
    ): HexBuilding => {
      const b: HexBuilding = {
        id: `neu-init-${city.id}-${tag}-${tile.x}-${tile.y}`,
        type,
        level: 1,
        builtTurn: 1,
        ownership: 'private',
        investedCost: structuredClone(HEX_BUILDING_DEFS[type].cost),
      };
      tile.buildings.push(b);
      if (connectRoad) {
        connectNeutralRoadBFS(state, city.x, city.y, tile.x, tile.y, city.id);
      }
      return b;
    };

    const distToCity = (t: HexTile) => hexDistance(city.x, city.y, t.x, t.y, state.width);
    const cityOnRiver = tileHasRiver(riverSet, city.x, city.y, state.width, state.height);

    // 1. City-hex baseline: recycler (if ruins remain) & truck station for logistics.
    if (ruinsTotal(cityTile.ruins) > 0 && !cityTile.buildings.some((b) => b.type === 'recycler')) {
      placePrivateBuilding(cityTile, 'recycler', 'rec', false);
    }
    if (!cityTile.buildings.some((b) => b.type === 'truck_station')) {
      placePrivateBuilding(cityTile, 'truck_station', 'logi', false);
    }

    // 2. Farms sized to cover the city's baseline food need.
    const foodNeed = (city.pop / 1000) * 2.0;
    let estFoodProd = regionTiles
      .flatMap((t) =>
        t.buildings
          .filter((b) => b.type === 'farm')
          .map((b) => {
            const onRiv = tileHasRiver(riverSet, t.x, t.y, state.width, state.height);
            return (
              HEX_BUILDING_DEFS.farm.baseOutput *
              TERRAIN_FERTILITY[t.terrain] *
              (onRiv ? 1.25 : 1) *
              getHexLevelOutputMult(b.level)
            );
          })
      )
      .reduce((s, v) => s + v, 0);

    let farmCount = regionTiles.reduce(
      (s, t) => s + t.buildings.filter((b) => b.type === 'farm').length,
      0
    );
    while (estFoodProd < foodNeed * 1.05 && farmCount < Math.max(3, Math.ceil(city.pop / 15000) * 3)) {
      const farmTile = getFreeTiles()
        .filter((t) => TERRAIN_FERTILITY[t.terrain] > 0 && !t.deposit)
        .sort((a, b) => {
          const aRiv = tileHasRiver(riverSet, a.x, a.y, state.width, state.height) ? 1.25 : 1;
          const bRiv = tileHasRiver(riverSet, b.x, b.y, state.width, state.height) ? 1.25 : 1;
          const aYield = TERRAIN_FERTILITY[a.terrain] * aRiv;
          const bYield = TERRAIN_FERTILITY[b.terrain] * bRiv;
          if (Math.abs(bYield - aYield) > 0.05) return bYield - aYield;
          return distToCity(a) - distToCity(b);
        })[0] ??
        getFreeTiles()
          .filter((t) => TERRAIN_FERTILITY[t.terrain] > 0)
          .sort((a, b) => TERRAIN_FERTILITY[b.terrain] - TERRAIN_FERTILITY[a.terrain] || distToCity(a) - distToCity(b))[0];
      if (!farmTile) break;
      const onRiv = tileHasRiver(riverSet, farmTile.x, farmTile.y, state.width, state.height);
      placePrivateBuilding(farmTile, 'farm', `farm-${farmCount}`, true);
      estFoodProd += HEX_BUILDING_DEFS.farm.baseOutput * TERRAIN_FERTILITY[farmTile.terrain] * (onRiv ? 1.25 : 1);
      farmCount++;
    }

    // 3. Water extractors if the city itself is not on a river.
    if (!cityOnRiver) {
      const waterNeed = (city.pop / 1000) * 1.0;
      let estWaterProd = regionTiles
        .flatMap((t) =>
          t.buildings
            .filter((b) => b.type === 'water_pump' || b.type === 'glacier_water_pump' || b.type === 'wind_catcher')
            .map((b) => HEX_BUILDING_DEFS[b.type].baseOutput * getHexLevelOutputMult(b.level))
        )
        .reduce((s, v) => s + v, 0);
      let waterCount = regionTiles.reduce(
        (s, t) =>
          s +
          t.buildings.filter(
            (b) => b.type === 'water_pump' || b.type === 'glacier_water_pump' || b.type === 'wind_catcher'
          ).length,
        0
      );
      while (estWaterProd < waterNeed * 1.05 && waterCount < Math.max(2, Math.ceil(city.pop / 25000) * 2)) {
        const free = getFreeTiles().sort((a, b) => distToCity(a) - distToCity(b));
        const glacierTile = free.find((t) => t.terrain === 7);
        const pumpTile = free.find((t) => getWaterPumpSource(state, t, riverSet) !== null);
        const windTile = free.find((t) => !t.deposit);
        const chosen = glacierTile
          ? { tile: glacierTile, type: 'glacier_water_pump' as HexBuildingType }
          : pumpTile
            ? { tile: pumpTile, type: 'water_pump' as HexBuildingType }
            : windTile
              ? { tile: windTile, type: 'wind_catcher' as HexBuildingType }
              : null;
        if (!chosen) break;
        placePrivateBuilding(chosen.tile, chosen.type, `water-${waterCount}`, true);
        estWaterProd += HEX_BUILDING_DEFS[chosen.type].baseOutput;
        waterCount++;
      }
    }

    // 4. Basic mines on regional deposits (iron, coal, oil — one per type).
    for (const res of ['iron', 'coal', 'oil'] as RawResourceType[]) {
      const bt = depositMineType[res]!;
      if (hasTypeInRegion(bt)) continue;
      const depTile = getFreeTiles()
        .filter((t) => t.deposit && t.deposit.type === res && t.deposit.reserves > 0)
        .sort((a, b) => (b.deposit!.richness - a.deposit!.richness) || (distToCity(a) - distToCity(b)))[0];
      if (depTile) {
        placePrivateBuilding(depTile, bt, res, true);
      }
    }

    // 6. Steel mill if the city produces both iron and coal locally.
    if (hasTypeInRegion('iron_mine') && hasTypeInRegion('coal_mine') && !hasTypeInRegion('steel_mill')) {
      const millTile = getFreeTiles()
        .filter((t) => !t.deposit)
        .sort((a, b) => distToCity(a) - distToCity(b))[0];
      if (millTile) {
        placePrivateBuilding(millTile, 'steel_mill', 'steel', true);
      }
    }

    // 7. Ensure local energy covers urban services and regional enterprises.
    const urbanEnergyNeed = Object.entries(city.buildings ?? {}).reduce(
      (sum, [key, count]) =>
        sum +
        (CITY_BUILDING_DEFS[key as CityBuildingType]?.energyNeed ?? 0) *
          Math.max(0, count ?? 0),
      0
    );
    const hexEnergyNeed = regionTiles.reduce(
      (s, t) =>
        s +
        t.buildings.reduce(
          (bs, b) => bs + HEX_BUILDING_DEFS[b.type].energyNeed * b.level,
          0
        ),
      0
    );
    const totalEnergyNeed = urbanEnergyNeed + hexEnergyNeed;
    if (totalEnergyNeed > 0) {
      const powerType: HexBuildingType | null = hasTypeInRegion('coal_mine')
        ? 'coal_power'
        : null;
      if (powerType && !hasTypeInRegion(powerType)) {
        const pwrTile = getFreeTiles()
          .filter((t) => !t.deposit)
          .sort((a, b) => distToCity(a) - distToCity(b))[0];
        if (pwrTile) {
          placePrivateBuilding(pwrTile, powerType, 'pwr', true);
        }
      }

      // Fuel-based generators need opening stock, so seed a limited solar baseline.
      let solarOutput = regionTiles.reduce(
        (sum, t) =>
          sum +
          t.buildings
            .filter((b) => b.type === 'solar_panel')
            .reduce((bs, b) => bs + 9.5 * getHexLevelOutputMult(b.level), 0),
        0
      );
      const solarTarget = Math.min(28.5, Math.max(0, totalEnergyNeed));
      let solarCount = regionTiles.reduce(
        (sum, t) => sum + t.buildings.filter((b) => b.type === 'solar_panel').length,
        0
      );
      while (solarOutput + 0.01 < solarTarget && solarCount < 3) {
        const solarTile = getFreeTiles()
          .filter((t) => !t.deposit)
          .sort((a, b) => distToCity(a) - distToCity(b))[0];
        if (!solarTile) break;
        placePrivateBuilding(solarTile, 'solar_panel', `solar-${solarCount}`, true);
        solarOutput += 9.5;
        solarCount++;
      }
    }
  }
}

export function preSimulateNeutralCities(state: GameState, turns = 6): void {
  bootstrapNeutralCityRegions(state);
  seedInitialAssetsFromWorld(state);
  for (let i = 0; i < Math.max(0, turns); i++) {
    runNeutralPropertyEconomyTurn(state);
    state.lastTransferLedger ??= [];
    advanceNeutralCityArmies(state.cities, (record) => {
      state.lastTransferLedger!.push(record);
    }, state);
  }
}

export function advanceNeutralWorldTurn(state: GameState): void {
  const debugActive = isDebugLogEnabled(state);
  const neutralCities = debugActive ? state.cities.filter((c) => c.owner === -1) : [];
  const beforeByCity = new Map(neutralCities.map((c) => [c.id, captureCityWallets(c, state)]));
  const ledgerStartIdx = state.lastTransferLedger?.length ?? 0;

  const neutralSummaries = runNeutralPropertyEconomyTurn(state);
  for (const city of state.cities) {
    if (city.owner === -1) applyCityResourceSpoilage(state, city);
  }
  const summaryByCity = new Map(neutralSummaries.map((s) => [s.cityId, s]));

  const afterEcoByCity = new Map(neutralCities.map((c) => [c.id, captureCityWallets(c, state)]));
  const armyAuditByCity = new Map<string, NeutralArmyAuditEvent>();
  state.lastTransferLedger ??= [];
  advanceNeutralCityArmies(state.cities, (record) => {
    state.lastTransferLedger!.push(record);
    if (debugActive && record.from.startsWith('privatePool:')) {
      const cityId = record.from.slice('privatePool:'.length);
      let evt = armyAuditByCity.get(cityId);
      if (!evt) {
        evt = {
          cityId,
          artisanalAmmoCredits: 0,
          wagesPaid: 0,
          recruitCredits: 0,
          foodUsed: 0,
          ammoUsed: 0,
          steelUsed: 0,
          recruited: 0,
          deserted: 0,
        };
        armyAuditByCity.set(cityId, evt);
      }
      const amt = fromCents(record.amountCents);
      if (record.reason === 'militia_artisanal_ammo') evt.artisanalAmmoCredits += amt;
      else if (record.reason === 'militia_wages') evt.wagesPaid += amt;
      else if (record.reason === 'militia_recruit') evt.recruitCredits += amt;
    }
  }, state);

  if (debugActive) {
    const ledgerSlice = (state.lastTransferLedger ?? []).slice(ledgerStartIdx);
    const sink = createTurnAuditSink(ledgerStartIdx);
    sink.monetary = buildMonetaryAuditSnapshotFromSummaries(neutralSummaries, ledgerSlice);
    for (const city of neutralCities) {
      const before = beforeByCity.get(city.id);
      const afterEco = afterEcoByCity.get(city.id);
      if (!before || !afterEco) continue;
      finalizeNeutralCityTurnAudit(
        state,
        city,
        before,
        afterEco,
        sink,
        null,
        armyAuditByCity.get(city.id) ?? null,
        ledgerSlice,
        summaryByCity.get(city.id) ?? null
      );
    }
  }

  runMigration(state);
}

function migrationDestinationScore(
  state: GameState,
  origin: City | null,
  destination: City,
  routeCost: number,
  sourceQol: number
): number {
  const openJobs = destination.privateEco.openJobs;
  if (openJobs <= 0 && destination.qol < sourceQol + 8) return -Infinity;
  const wage = Math.max(
    getClassWageRateCents(destination, 'workers') / 100,
    destination.privateEco.privateWage ?? BASE_PRIVATE_WAGE
  );
  return (
    Math.min(5, openJobs / 350) * 1.2 +
    (destination.qol - sourceQol) / 13 +
    (destination.entertainment - 25) / 100 +
    (wage / 10 - 2) * 0.45 -
    routeCost * 0.3 -
    (origin?.id === destination.id ? 100 : 0)
  );
}

function runMigration(state: GameState): void {
  const destinations = state.cities.filter((city) => city.owner >= 0 || city.owner === -1);
  const routeCache = new Map<string, Map<string, number>>();
  const routeCostForMigration = (from: [number, number], to: [number, number]): number => {
    const sourceKey = hexKey(from[0], from[1]);
    let costs = routeCache.get(sourceKey);
    if (!costs) {
      costs = getMigrationRouteCosts(state, from);
      routeCache.set(sourceKey, costs);
    }
    return costs.get(hexKey(to[0], to[1])) ?? Infinity;
  };

  // Village growth and migration indicators advance once per global world turn.
  for (const village of state.villages) {
    village.lastMigrationOut = 0;
    village.lastTargetCityName = null;
    if (village.pop < village.maxPop) {
      village.pop = Math.min(village.maxPop, village.pop + Math.max(10, Math.round(village.pop * 0.004)));
    }
  }

  // Village-to-city migration: road-connected settlements can attract people from farther away.
  for (const village of state.villages) {
    if (village.pop <= 1000) continue;

    let bestCity: City | null = null;
    let bestScore = 0;
    const villageTile = state.tiles[village.y * state.width + village.x];
    if (!villageTile) continue;
    const villageOwner = villageTile.owner;
    for (const city of destinations) {
      // Residents may move within their faction or to a neutral city, never into another faction.
      if (city.owner !== -1 && city.owner !== villageOwner) continue;
      const routeCost = routeCostForMigration([village.x, village.y], [city.x, city.y]);
      if (!Number.isFinite(routeCost)) continue;
      const score = migrationDestinationScore(state, null, city, routeCost, village.qol);
      if (score > bestScore) {
        bestScore = score;
        bestCity = city;
      }
    }

    if (bestCity && bestScore > 0.35) {
      const migrants = Math.min(
        350,
        village.pop - 500,
        Math.max(10, Math.round(Math.min(village.pop, 15000) * Math.min(0.024, 0.005 * bestScore)))
      );
      if (migrants > 0) {
        village.pop -= migrants;
        village.lastMigrationOut += migrants;
        village.lastTargetCityName = bestCity.name;
        applyCityPopDelta(bestCity, migrants, 'workers');
        bestCity.demographics.migrationIn += migrants;
        bestCity.demographics.netChange += migrants;
      }
    }
  }

  // City-to-city migration is deliberately small and follows traversable terrain/roads.
  const origins = state.cities.filter((city) => city.owner >= 0 || city.owner === -1);
  for (const origin of origins) {
    if (origin.pop < 2500) continue;
    let bestCity: City | null = null;
    let bestScore = 0;
    let bestRouteCost = Infinity;
    for (const destination of destinations) {
      if (destination.id === origin.id) continue;
      // Migration is allowed within the same faction or into neutral cities.
      // Neutral cities do not send residents directly into a faction city.
      if (destination.owner !== -1 && destination.owner !== origin.owner) continue;
      const routeCost = routeCostForMigration([origin.x, origin.y], [destination.x, destination.y]);
      if (!Number.isFinite(routeCost)) continue;
      const score = migrationDestinationScore(state, origin, destination, routeCost, origin.qol);
      if (score > bestScore) {
        bestScore = score;
        bestCity = destination;
        bestRouteCost = routeCost;
      }
    }

    if (!bestCity || bestScore < 0.75 || bestRouteCost > 16) continue;
    const migrants = Math.min(
      180,
      Math.max(0, origin.pop - Math.max(1800, Math.round(origin.pop * 0.75))),
      Math.round(origin.pop * Math.min(0.006, 0.0012 * bestScore))
    );
    if (migrants <= 0) continue;
    applyCityPopDelta(origin, -migrants, 'workers');
    origin.demographics.netChange -= migrants;
    applyCityPopDelta(bestCity, migrants, 'workers');
    bestCity.demographics.migrationIn += migrants;
    bestCity.demographics.netChange += migrants;
  }
}

function sumMaterialMap(m?: Partial<Record<PhysicalResourceKey, number>>): number {
  if (!m) return 0;
  let total = 0;
  for (const k of PHYSICAL_RESOURCE_KEYS) total += m[k] ?? 0;
  return Number(total.toFixed(2));
}

function advanceProjectMaterialsAndProgress(
  state: GameState,
  faction: number,
  proj: {
    id: string;
    turnsDone: number;
    turnsTotal: number;
    cost: ResourceCost;
    materialsTotal?: number;
    materialsDelivered?: number;
    engineerCarried?: boolean;
    requiredMaterials?: Partial<Record<PhysicalResourceKey, number>>;
    reservedMaterials?: Partial<Record<PhysicalResourceKey, number>>;
    deliveredMaterials?: Partial<Record<PhysicalResourceKey, number>>;
    waitingForMaterials?: boolean;
    stalledReason?: string;
  },
  supplyCity: City | undefined,
  sector: 'public' | 'private',
  targetX: number,
  targetY: number,
  storLis: number,
  auditSink?: TurnAuditSink
): { stalled: boolean; completed: boolean } {
  if (!proj.requiredMaterials) {
    proj.requiredMaterials = extractPhysicalCostMap(proj.cost);
  }
  if (!proj.reservedMaterials) {
    if ((proj.materialsDelivered ?? 0) >= (proj.materialsTotal ?? 0) && proj.materialsTotal) {
      proj.reservedMaterials = { ...proj.requiredMaterials };
      proj.deliveredMaterials = { ...proj.requiredMaterials };
    } else {
      proj.reservedMaterials = {};
    }
  }
  if (!proj.deliveredMaterials) proj.deliveredMaterials = {};

  const reqMap = proj.requiredMaterials;
  const resMap = proj.reservedMaterials;
  const delMap = proj.deliveredMaterials;

  // 1. Reserve any unreserved materials from local city warehouse (keyed stores)
  if (supplyCity) {
    ensureCityStocks(supplyCity);
    ensureCityWarehouse(supplyCity);
    state.lastTransferLedger ??= [];
    const ledger = state.lastTransferLedger;
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      const req = reqMap[r] ?? 0;
      const res = resMap[r] ?? 0;
      let missingUnits = toStockUnits(Math.max(0, req - res));
      if (missingUnits <= 0) continue;

      if (sector === 'public') {
        const avail = getWarehouseQty(supplyCity, r, 'state');
        const take = Math.min(avail, missingUnits);
        if (take > 0) {
          consumeStock(state, supplyCity, 'state', r, take, `project_reserve:${proj.id}:${r}`);
          resMap[r] = Number(((resMap[r] ?? 0) + fromStockUnits(take)).toFixed(2));
          missingUnits -= take;
        }
      } else {
        for (const key of getLivePrivateKeysForCity(supplyCity, state)) {
          if (missingUnits <= 0) break;
          const avail = getWarehouseQty(supplyCity, r, key);
          const take = Math.min(avail, missingUnits);
          if (take <= 0) continue;
          consumeStock(state, supplyCity, key, r, take, `project_reserve:${proj.id}:${r}:${key}`);
          resMap[r] = Number(((resMap[r] ?? 0) + fromStockUnits(take)).toFixed(2));
          missingUnits -= take;
        }
      }

      // Private project can buy shortfall from local city's state warehouse if live private pools allow
      if (missingUnits > 0 && sector === 'private') {
        ensureStateMoneyCents(state);
        const priceCents = getCityMarketPriceCents(supplyCity, r);
        for (const payerKey of getLivePrivateKeysForCity(supplyCity, state)) {
          if (missingUnits <= 0) break;
          const pubAvail = getWarehouseQty(supplyCity, r, 'state');
          if (pubAvail <= 0) break;
          const poolRef: WalletRef = { kind: 'investPool', cityId: supplyCity.id, classKey: payerKey };
          const affordUnits = Math.min(pubAvail, missingUnits);
          const resTrade = tradeStockAtomic(state, {
            cityId: supplyCity.id,
            resource: r,
            qtyUnitsFixed: affordUnits,
            sellerKey: 'state',
            buyerWallet: poolRef,
            consume: true,
            unitPriceCents: priceCents,
            reason: `private_project_buy:${proj.id}:${r}:${payerKey}`,
            ledger,
          });
          if (resTrade.movedUnits <= 0) continue;
          missingUnits -= resTrade.movedUnits;
          const actualBuy = fromStockUnits(resTrade.movedUnits);
          const paidCredits = fromCents(resTrade.paidCents);
          recordCityMarketTrade(supplyCity, r, 'public', 'sell', actualBuy, paidCredits);
          recordCityMarketTrade(supplyCity, r, 'private', 'buy', actualBuy, paidCredits);
          if (auditSink && paidCredits > 0) {
            auditSink.recordLine({
              label: 'Закупка материалов для частной стройки',
              from: 'privatePool',
              to: 'treasury',
              amount: paidCredits,
              stage: 'construction',
              note: supplyCity.name,
            });
          }
          resMap[r] = Number(((resMap[r] ?? 0) + actualBuy).toFixed(2));
        }
      }
    }
  }

  // 2. Deliver reserved materials from local supply city to project site
  const isOnSite = supplyCity ? supplyCity.x === targetX && supplyCity.y === targetY : false;
  const routeExists =
    isOnSite ||
    Boolean(proj.engineerCarried) ||
    storLis > 0 ||
    Boolean(supplyCity && findLogisticsRoute(state, [supplyCity.x, supplyCity.y], [targetX, targetY], faction));

  const prevDelTotal = sumMaterialMap(delMap);

  if (isOnSite || proj.engineerCarried) {
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      const rv = resMap[r] ?? 0;
      if ((delMap[r] ?? 0) < rv) delMap[r] = rv;
    }
  } else if (routeExists) {
    let batchLeft = Math.max(6, Math.round((storLis || 14) * 0.5));
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      if (batchLeft <= 0.01) break;
      const undel = Math.max(0, (resMap[r] ?? 0) - (delMap[r] ?? 0));
      if (undel <= 0.01) continue;
      const moveAmt = Math.min(undel, batchLeft);
      delMap[r] = Number(((delMap[r] ?? 0) + moveAmt).toFixed(2));
      batchLeft -= moveAmt;
    }
  }

  const reqTotal = sumMaterialMap(reqMap);
  const resTotal = sumMaterialMap(resMap);
  const delTotal = sumMaterialMap(delMap);

  if (proj.materialsTotal !== undefined) {
    proj.materialsDelivered = Math.min(proj.materialsTotal, Math.round(delTotal));
  }

  let stalled = false;
  if (reqTotal > 0.05 && delTotal < reqTotal - 0.1) {
    const maxAllowedTurns = Math.floor(proj.turnsTotal * Math.min(1, delTotal / reqTotal));
    if (proj.turnsDone < maxAllowedTurns) {
      proj.turnsDone = Math.min(proj.turnsTotal, proj.turnsDone + 1);
      proj.waitingForMaterials = resTotal < reqTotal - 0.1;
      proj.stalledReason = proj.waitingForMaterials ? 'Ожидаются материалы (частичный темп)' : undefined;
    } else {
      stalled = true;
      proj.waitingForMaterials = true;
      if (!routeExists && delTotal < resTotal - 0.1) {
        proj.stalledReason = 'Нет логистического маршрута от склада';
      } else if (resTotal < reqTotal - 0.1) {
        proj.stalledReason = 'Нехватка материалов на складе (заказаны)';
      } else if (delTotal <= prevDelTotal) {
        proj.stalledReason = 'Материалы в пути';
      } else {
        proj.stalledReason = 'Подвоз материалов';
      }
    }
  } else {
    proj.waitingForMaterials = false;
    proj.stalledReason = undefined;
    proj.turnsDone = Math.min(proj.turnsTotal, proj.turnsDone + 1);
  }

  const completed = proj.turnsDone >= proj.turnsTotal && (reqTotal <= 0.05 || delTotal >= reqTotal - 0.1);
  return { stalled, completed };
}

export function advanceConstructionTurn(
  state: GameState,
  faction: number,
  auditSink?: TurnAuditSink
): void {
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  for (const c of ownedCities) ensureCityStocks(c);
  const getRegionCity = (regionCityId?: string | null) =>
    ownedCities.find((c) => c.id === regionCityId) ??
    ownedCities.find((c) => c.isCapital) ??
    ownedCities[0];

  // 0. Execute pending demolitions scheduled on the previous turn (50% refund to sector warehouse & treasury)
  let demolishedAny = false;
  for (const t of state.tiles) {
    if (t.owner !== faction || t.buildings.length === 0) continue;
    const toDemolish = t.buildings.filter((b) => b.demolishPending && b.ownership === 'public');
    if (toDemolish.length === 0) continue;
    const removedIds = new Set(toDemolish.map((b) => b.id));
    t.buildings = t.buildings.filter((b) => !removedIds.has(b.id));
    t.buildingProjects = t.buildingProjects.filter(
      (p) => !(p.kind === 'upgrade' && p.targetBuildingId && removedIds.has(p.targetBuildingId))
    );
    const regionCity = getRegionCity(t.regionCityId);
    for (const b of toDemolish) {
      const refund = getHalfResourceCost(getHexBuildingInvestedCost(b));
      if (refund.derived?.credits && regionCity) {
        ensureStateMoneyCents(state);
        state.lastTransferLedger ??= [];
        const rClasses = ensureCityClasses(regionCity);
        const wClass: SocialClassKey = rClasses.workers
          ? 'workers'
          : rClasses.specialists
            ? 'specialists'
            : 'elites';
        const sClass: SocialClassKey = rClasses.specialists
          ? 'specialists'
          : rClasses.workers
            ? 'workers'
            : 'elites';
        const { workersCents, specialistsCents } = splitBuilderWageCents(toCents(refund.derived.credits));
        let refundedCents = 0;
        if (workersCents > 0) {
          refundedCents += transfer(
            state,
            { kind: 'classWallet', cityId: regionCity.id, classKey: wClass },
            { kind: 'state', faction },
            workersCents,
            'demolish_refund_wages:workers',
            { capToAvailable: true, ledger: state.lastTransferLedger }
          );
        }
        if (specialistsCents > 0) {
          refundedCents += transfer(
            state,
            { kind: 'classWallet', cityId: regionCity.id, classKey: sClass },
            { kind: 'state', faction },
            specialistsCents,
            'demolish_refund_wages:specialists',
            { capToAvailable: true, ledger: state.lastTransferLedger }
          );
        }
        if (auditSink && refundedCents > 0) {
          auditSink.recordLine({
            label: `Возврат 50% за снос: ${HEX_BUILDING_DEFS[b.type].name}`,
            from: 'citizens',
            to: 'treasury',
            amount: fromCents(refundedCents),
            stage: 'construction',
            note: regionCity.name,
          });
        }
      }
      const refundCity = regionCity ?? ownedCities[0];
      if (refundCity) {
        ensureCityWarehouse(refundCity);
        const matMap = extractPhysicalCostMap(refund);
        for (const r of PHYSICAL_RESOURCE_KEYS) {
          const amt = matMap[r] ?? 0;
          const units = toStockUnits(amt);
          if (units > 0) addResourceToCityWarehouse(state, refundCity, 'state', r, units, true);
        }
      }
      state.log.push(`Снесено (возврат 50%): ${HEX_BUILDING_DEFS[b.type].name} (${t.x}, ${t.y})`);
      demolishedAny = true;
    }
  }

  for (const c of state.cities) {
    if (c.owner !== faction || !c.pendingDemolishes) continue;
    let changedCity = false;
    for (const [k, rawQ] of Object.entries(c.pendingDemolishes)) {
      const cbKey = k as CityBuildingType;
      const curCount = c.buildings[cbKey] ?? 0;
      const demolishCount = Math.min(rawQ ?? 0, curCount);
      if (demolishCount > 0) {
        for (let i = 0; i < demolishCount; i++) {
          const arr = c.buildingCosts?.[cbKey];
          const spentCost = arr && arr.length > 0 ? arr.pop()! : CITY_BUILDING_DEFS[cbKey].cost;
          const half = getHalfResourceCost(spentCost);
          if (half.derived?.credits) {
            ensureStateMoneyCents(state);
            state.lastTransferLedger ??= [];
            const cClasses = ensureCityClasses(c);
            const wClass: SocialClassKey = cClasses.workers
              ? 'workers'
              : cClasses.specialists
                ? 'specialists'
                : 'elites';
            const sClass: SocialClassKey = cClasses.specialists
              ? 'specialists'
              : cClasses.workers
                ? 'workers'
                : 'elites';
            const { workersCents, specialistsCents } = splitBuilderWageCents(toCents(half.derived.credits));
            let refundedCents = 0;
            if (workersCents > 0) {
              refundedCents += transfer(
                state,
                { kind: 'classWallet', cityId: c.id, classKey: wClass },
                { kind: 'state', faction },
                workersCents,
                'demolish_refund_wages:workers',
                { capToAvailable: true, ledger: state.lastTransferLedger }
              );
            }
            if (specialistsCents > 0) {
              refundedCents += transfer(
                state,
                { kind: 'classWallet', cityId: c.id, classKey: sClass },
                { kind: 'state', faction },
                specialistsCents,
                'demolish_refund_wages:specialists',
                { capToAvailable: true, ledger: state.lastTransferLedger }
              );
            }
            if (auditSink && refundedCents > 0) {
              auditSink.recordLine({
                label: `Возврат 50% за снос: ${CITY_BUILDING_DEFS[cbKey].name}`,
                from: 'citizens',
                to: 'treasury',
                amount: fromCents(refundedCents),
                stage: 'construction',
                note: c.name,
              });
            }
          }
          const matMap = extractPhysicalCostMap(half);
          ensureCityWarehouse(c);
          for (const r of PHYSICAL_RESOURCE_KEYS) {
            const amt = matMap[r] ?? 0;
            const units = toStockUnits(amt);
            if (units > 0) addResourceToCityWarehouse(state, c, 'state', r, units, true);
          }
        }
        c.buildings[cbKey] = curCount - demolishCount;
        if (c.pausedBuildings && (c.pausedBuildings[cbKey] ?? 0) > c.buildings[cbKey]) {
          c.pausedBuildings[cbKey] = c.buildings[cbKey];
        }
        state.log.push(
          `${c.name}: снесено «${CITY_BUILDING_DEFS[cbKey].name}» ×${demolishCount} (возврат 50%)`
        );
        changedCity = true;
        demolishedAny = true;
      }
      c.pendingDemolishes[cbKey] = 0;
    }
    if (changedCity) {
      c.civTier = computeCityCivTier(c);
    }
  }
  void demolishedAny;

  let logistics = computeFactionLogistics(state, faction);
  let roadCompletedAny = false;
  let stalledCount = 0;

  const roadTiles = state.tiles
    .filter((t) => t.owner === faction && t.roadProject && t.roadProject.faction === faction)
    .sort((a, b) => {
      const la = logistics.hexes[hexKey(a.x, a.y)]?.storageDeliveryLis ?? 0;
      const lb = logistics.hexes[hexKey(b.x, b.y)]?.storageDeliveryLis ?? 0;
      return lb - la;
    });

  for (const t of roadTiles) {
    const proj = t.roadProject;
    if (!proj) continue;
    const logi = logistics.hexes[hexKey(t.x, t.y)];
    let storLis = logi?.storageDeliveryLis ?? 0;

    if (storLis <= 0) {
      const maxAdj = getNeighbors(t.x, t.y, state.width, state.height).reduce((mx, [nx, ny]) => {
        const nt = state.tiles[ny * state.width + nx];
        const connected =
          getRoadEdgeTier(state.roadEdges, t.x, t.y, nx, ny) > 0 ||
          Boolean(proj.roadConnectTo?.some(([px, py]) => px === nx && py === ny)) ||
          Boolean(nt.roadProject?.roadConnectTo?.some(([px, py]) => px === t.x && py === t.y));
        if (nt.owner === faction && connected) {
          return Math.max(mx, logistics.hexes[hexKey(nx, ny)]?.storageDeliveryLis ?? 0);
        }
        return mx;
      }, 0);
      if (maxAdj > 12) storLis = Math.round(maxAdj * 0.45);
    }

    const supplyCity = getRegionCity(proj.supplyCityId ?? proj.regionCityId ?? t.regionCityId);
    const sector: 'public' | 'private' = proj.ownership === 'private' ? 'private' : 'public';
    const { stalled, completed } = advanceProjectMaterialsAndProgress(
      state,
      faction,
      proj,
      supplyCity,
      sector,
      t.x,
      t.y,
      storLis,
      auditSink
    );
    if (stalled) stalledCount++;

    if (completed && proj.targetRoad) {
      t.road = Math.max(t.road, proj.targetRoad) as RoadTier;
      if (proj.roadConnectTo && proj.roadConnectTo.length > 0) {
        if (!state.roadEdges) state.roadEdges = {};
        for (const [nx, ny] of proj.roadConnectTo) {
          const roadDelta = setRoadEdgeTier(state.roadEdges, t.x, t.y, nx, ny, proj.targetRoad);
          applyRoadEdgeDelta(state, roadDelta);
          const nt = state.tiles[ny * state.width + nx];
          if (nt) nt.road = Math.max(nt.road, proj.targetRoad) as RoadTier;
        }
      }
      t.roadProject = null;
      roadCompletedAny = true;
      state.log.push(`Достроена дорога (${t.x}, ${t.y})`);
    }
  }

  if (roadCompletedAny) {
    logistics = computeFactionLogistics(state, faction);
  }

  let builtAny = false;
  for (const t of state.tiles) {
    if (t.buildingProjects.length === 0) continue;
    if (t.owner !== faction) continue;
    const remainingProjects: typeof t.buildingProjects = [];

    for (const proj of t.buildingProjects) {
      if (proj.faction !== faction) {
        remainingProjects.push(proj);
        continue;
      }

      const storLis = logistics.hexes[hexKey(t.x, t.y)]?.storageDeliveryLis ?? 0;
      const supplyCity = getRegionCity(proj.supplyCityId ?? proj.regionCityId ?? t.regionCityId);
      const sector: 'public' | 'private' = proj.ownership === 'private' ? 'private' : 'public';

      const { stalled, completed } = advanceProjectMaterialsAndProgress(
        state,
        faction,
        proj,
        supplyCity,
        sector,
        t.x,
        t.y,
        storLis,
        auditSink
      );
      if (stalled) stalledCount++;

      if (completed) {
        if (proj.kind === 'building' && proj.buildingType) {
          t.buildings.push({
            id: proj.id,
            type: proj.buildingType,
            level: 1,
            builtTurn: state.turn,
            ownership: proj.ownership ?? 'public',
            resource: proj.resource,
            investedCost: proj.cost,
          });
          const ownerTag = proj.ownership === 'private' ? ' (частн.)' : '';
          state.log.push(
            `Завершено${ownerTag}: ${HEX_BUILDING_DEFS[proj.buildingType].name} (${t.x}, ${t.y})`
          );
          builtAny = true;
        } else if (proj.kind === 'upgrade' && proj.targetLevel) {
          const targetB = proj.targetBuildingId
            ? t.buildings.find((b) => b.id === proj.targetBuildingId)
            : t.buildings.find((b) => b.type === proj.buildingType);
          if (targetB) {
            targetB.investedCost = addResourceCosts(
              getHexBuildingInvestedCost(targetB),
              proj.cost
            );
            targetB.level = proj.targetLevel;
            state.log.push(
              `Улучшено до ур. ${proj.targetLevel}: ${HEX_BUILDING_DEFS[targetB.type].name}`
            );
          }
        }
      } else {
        remainingProjects.push(proj);
      }
    }
    t.buildingProjects = remainingProjects;
  }

  for (const c of state.cities) {
    if (c.owner !== faction || !c.construction) continue;
    const storLis = logistics.hexes[hexKey(c.x, c.y)]?.storageDeliveryLis ?? 0;
    const cp = c.construction;
    if (!cp.id) cp.id = `cproj-${c.id}-${state.turn}`;
    const sector: 'public' | 'private' = cp.fundedByPrivate ? 'private' : 'public';
    const supplyCity = getRegionCity(cp.supplyCityId ?? c.id) ?? c;

    const projWrapper = {
      id: cp.id,
      turnsDone: cp.turnsDone,
      turnsTotal: cp.turnsTotal,
      cost: cp.cost,
      requiredMaterials: cp.requiredMaterials,
      reservedMaterials: cp.reservedMaterials,
      deliveredMaterials: cp.deliveredMaterials,
      waitingForMaterials: cp.waitingForMaterials,
      stalledReason: cp.stalledReason,
    };
    const { stalled, completed } = advanceProjectMaterialsAndProgress(
      state,
      faction,
      projWrapper,
      supplyCity,
      sector,
      c.x,
      c.y,
      c.isCapital ? Math.max(40, storLis) : storLis,
      auditSink
    );

    cp.turnsDone = projWrapper.turnsDone;
    cp.requiredMaterials = projWrapper.requiredMaterials;
    cp.reservedMaterials = projWrapper.reservedMaterials;
    cp.deliveredMaterials = projWrapper.deliveredMaterials;
    cp.waitingForMaterials = projWrapper.waitingForMaterials;
    cp.stalledReason = projWrapper.stalledReason;
    if (stalled) stalledCount++;

    if (completed) {
      const b = cp.building;
      c.buildings[b]++;
      if (!c.buildingCosts) c.buildingCosts = {};
      if (!c.buildingCosts[b]) c.buildingCosts[b] = [];
      c.buildingCosts[b]!.push(cp.cost);
      c.civTier = computeCityCivTier(c);
      const privNote = cp.fundedByPrivate ? ' (финанс. частниками)' : '';
      state.log.push(`${c.name}: достроено «${CITY_BUILDING_DEFS[b].name}»${privNote}`);
      c.construction = null;
    }
  }

  syncFactionStockpilesFromCities(state, faction);
  if (builtAny) {
    reclaimTerritory(state);
  }
  if (stalledCount > 0) {
    state.log.push(`Задержка материалов или логистики на ${stalledCount} стройках`);
  }
  state.log = state.log.slice(-10);
}

export interface AdvisorNote {
  kind: string;
  x?: number;
  y?: number;
  text: string;
}

export function computeAdvisor(
  state: GameState,
  faction: number,
  eco: EconomyBreakdown
): AdvisorNote[] {
  const notes: AdvisorNote[] = [];
  for (const t of state.tiles) {
    const hasRecycler =
      t.buildings.some((b) => b.type === 'recycler') ||
      t.buildingProjects.some((p) => p.buildingType === 'recycler');
    if (ruinsTotal(t.ruins) > 0 && !hasRecycler) {
      if (t.owner === faction) {
        notes.push({
          kind: 'ruins',
          x: t.x,
          y: t.y,
          text: `Неразобранные руины (${ruinsTotal(t.ruins)}) — постройте Утилизатор`,
        });
      } else if (
        t.owner === -1 &&
        getNeighbors(t.x, t.y, state.width, state.height).some(
          ([nx, ny]) => state.tiles[ny * state.width + nx].owner === faction
        )
      ) {
        notes.push({
          kind: 'ruins_far',
          x: t.x,
          y: t.y,
          text: `Руины рядом с границей (${ruinsTotal(t.ruins)}) — расширьте территорию`,
        });
      }
    }
    if (t.owner === faction && t.deposit && t.deposit.reserves <= 0) {
      const hasStalledExtractor = t.buildings.some(
        (b) =>
          getHexBuildingRate(b) > 0 &&
          Boolean(HEX_BUILDING_DEFS[b.type].depositRequired) &&
          b.type !== 'water_pump'
      );
      if (hasStalledExtractor) {
        notes.push({
          kind: 'depleted',
          x: t.x,
          y: t.y,
          text: 'Месторождение истощено — шахта простаивает',
        });
      }
    }
  }
  if (eco.energyRatio < 0.9) {
    notes.push({
      kind: 'energy',
      text: `Дефицит энергии: ${Math.round(eco.energyRatio * 100)}%`,
    });
  }
  if (eco.disconnectedBuildings > 0) {
    notes.push({
      kind: 'road',
      text: `${eco.disconnectedBuildings} зданий без логистики — нужны дороги`,
    });
  }
  return notes;
}
