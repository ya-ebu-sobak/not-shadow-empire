import {
  PHYSICAL_RESOURCE_KEYS,
  SECTOR_DEFS,
  TARGET_WORKING_BUFFER_TURNS,
  getCityMarketPriceCents,
  getCityServicePriceCents,
} from './constants';
import { ASSET_ENTRIES } from './catalog/assets';
import {
  foundCityEntryIds,
  foundCityMaterialsCost,
  foundCitySupplyCost,
  foundCitySupplyNeeds,
  getFoundCityEntry,
} from './catalog/foundCity';
import { evaluateRequirements } from './catalog/requirements';
import type { RequirementSpec } from './catalog/types';
import { createCityRecord } from './cityInit';
import { createRng, generateCityName, hexDistance, hexKey } from './hexMath';
import { planFoundCityRoadConnections } from './roadNetwork';
import { hashDecisionKey } from './ai/rng';
import {
  computeProtectedRegionTilesForCity,
  findLogisticsRoute,
  previewFoundCityRegions,
  type RegionTransfer,
} from './logistics';
import { fromCents, toCents } from './money';
import { computeBuildingWageDueCents } from './wages';
import {
  calcCostCents,
  fromStockUnits,
  getLiveOwnerKeys,
  getWarehouseQty,
  maxAffordableStockUnits,
  toStockUnits,
} from './warehouse';
import type {
  AssetSector,
  City,
  CityBuildingType,
  GameState,
  HexTile,
  OwnerKey,
  PhysicalResourceKey,
  PropertyAsset,
  ResourceCost,
  SocialClassKey,
} from './types';

export interface FoundCityPopulationDonorPreview {
  cityId: string;
  name: string;
  distance: number;
  take: { workers: number; specialists: number; elites: number; total: number };
  walletTakeCents: { workers: number; specialists: number; elites: number };
  remaining: { pop: number; workers: number };
}

export interface FoundCityPreview {
  ok: boolean;
  reason?: string;
  entryId: string;
  x: number;
  y: number;
  name: string;
  turnsTotal: number;
  costs: {
    creditsCents: number;
    treasuryCents: number;
    /** Cost of roads required to connect the new city and its starter assets. */
    roadCreditsCents: number;
    roadMaterials: Partial<Record<PhysicalResourceKey, number>>;
    roadTiles: number;
    materials: Partial<Record<PhysicalResourceKey, number>>;
    materialsAvailable: Partial<Record<PhysicalResourceKey, number>>;
    materialsProcurementCents: number;
    supplies: Partial<Record<PhysicalResourceKey, number>>;
    suppliesAvailable: Partial<Record<PhysicalResourceKey, number>>;
    suppliesProcurementCents: number;
    allowancePerTurnCents: number;
    allowanceTurns: number;
    allowanceTotalCents: number;
    starterCashCents: number;
    totalTreasuryNowCents: number;
    totalBootstrapCents: number;
  };
  population: {
    required: number;
    donors: FoundCityPopulationDonorPreview[];
    warnings: string[];
  };
  regions: {
    transfers: RegionTransfer[];
    warnings: string[];
  };
  starter: {
    buildings: Partial<Record<CityBuildingType, number>>;
    assets: Array<{ sector: AssetSector; x?: number; y?: number; ok: boolean; reason?: string }>;
  };
  warnings: string[];
}

interface ClassData {
  workers: { pop: number; walletCents: number };
  specialists: { pop: number; walletCents: number };
  elites: { pop: number; walletCents: number };
}

const CLASS_KEYS: SocialClassKey[] = ['workers', 'specialists', 'elites'];

function readCityClassData(city: City): ClassData {
  if (city.classes) {
    return {
      workers: {
        pop: Math.max(0, Math.round(city.classes.workers?.pop ?? 0)),
        walletCents: Math.max(0, Math.trunc(city.classes.workers?.walletCents ?? 0)),
      },
      specialists: {
        pop: Math.max(0, Math.round(city.classes.specialists?.pop ?? 0)),
        walletCents: Math.max(0, Math.trunc(city.classes.specialists?.walletCents ?? 0)),
      },
      elites: {
        pop: Math.max(0, Math.round(city.classes.elites?.pop ?? 0)),
        walletCents: Math.max(0, Math.trunc(city.classes.elites?.walletCents ?? 0)),
      },
    };
  }
  const totalPop = Math.max(0, Math.round(city.pop ?? 0));
  const elitesPop = totalPop > 0 ? Math.max(0, Math.round(totalPop * 0.05)) : 0;
  const specPop = totalPop > 0 ? Math.max(0, Math.round(totalPop * 0.20)) : 0;
  const workersPop = Math.max(0, totalPop - elitesPop - specPop);
  const legacyCitCents = Number.isInteger(city.privateEco?.citizenCreditsCents)
    ? Math.max(0, Math.trunc(city.privateEco.citizenCreditsCents))
    : Math.max(0, Math.round((city.privateEco?.citizenCredits ?? 0) * 100));
  const wWallet = Math.round(legacyCitCents * 0.60);
  const sWallet = Math.round(legacyCitCents * 0.28);
  const eWallet = Math.max(0, legacyCitCents - wWallet - sWallet);
  return {
    workers: { pop: workersPop, walletCents: wWallet },
    specialists: { pop: specPop, walletCents: sWallet },
    elites: { pop: elitesPop, walletCents: eWallet },
  };
}

export function splitIntegerByLargestRemainder(
  total: number,
  weights: Record<SocialClassKey, number> | number[],
  minCaps?: Record<SocialClassKey, number>
): Record<SocialClassKey, number> {
  const result: Record<SocialClassKey, number> = { workers: 0, specialists: 0, elites: 0 };
  const amount = Math.max(0, Math.round(total));
  if (amount <= 0) return result;
  const values: number[] = CLASS_KEYS.map((k) =>
    Array.isArray(weights) ? weights[CLASS_KEYS.indexOf(k)] ?? 0 : weights[k] ?? 0
  );
  const caps: number[] = CLASS_KEYS.map((k) =>
    minCaps ? Math.max(0, Math.round(minCaps[k] ?? 0)) : Number.MAX_SAFE_INTEGER
  );
  const weightSum = values.reduce((s, v) => s + Math.max(0, v), 0);
  if (weightSum <= 0) {
    // Deterministic fallback: fill workers first, then specialists, then elites.
    let rem = amount;
    for (let i = 0; i < CLASS_KEYS.length; i++) {
      const take = Math.min(rem, caps[i]);
      result[CLASS_KEYS[i]] = take;
      rem -= take;
      if (rem <= 0) break;
    }
    return result;
  }
  const exact = values.map((v, i) => (amount * Math.max(0, v)) / weightSum);
  const floors = exact.map((v, i) => Math.min(caps[i], Math.floor(v)));
  let rem = amount - floors.reduce((s, v) => s + v, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  // First pass distribute remainders respecting caps.
  for (const { i } of order) {
    if (rem <= 0) break;
    if (floors[i] < caps[i]) {
      floors[i]++;
      rem--;
    }
  }
  // If caps blocked remainders, distribute below-cap in order.
  let guard = 0;
  while (rem > 0 && guard++ < 1000) {
    let progressed = false;
    for (let i = 0; i < CLASS_KEYS.length && rem > 0; i++) {
      if (floors[i] < caps[i]) {
        floors[i]++;
        rem--;
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  for (let i = 0; i < CLASS_KEYS.length; i++) result[CLASS_KEYS[i]] = floors[i];
  return result;
}

export function allocateDonorClassTake(
  take: number,
  data: ClassData
): { workers: number; specialists: number; elites: number } {
  const caps = {
    workers: data.workers.pop,
    specialists: data.specialists.pop,
    elites: data.elites.pop,
  };
  const pops = {
    workers: data.workers.pop,
    specialists: data.specialists.pop,
    elites: data.elites.pop,
  };
  return splitIntegerByLargestRemainder(take, pops, caps);
}

export interface FoundCityDonorPlan {
  feasible: boolean;
  donors: FoundCityPopulationDonorPreview[];
  sources: Array<{
    cityId: string;
    workers: number;
    specialists: number;
    elites: number;
    walletShare: {
      workers?: { num: number; den: number };
      specialists?: { num: number; den: number };
      elites?: { num: number; den: number };
    };
  }>;
  warnings: string[];
  reason?: string;
}

export function planFoundCityDonors(
  state: GameState,
  faction: number,
  x: number,
  y: number,
  requiredPop: number,
  minDonorPop: number,
  minDonorWorkers: number
): FoundCityDonorPlan {
  const ordered = state.cities
    .filter((c) => c.owner === faction)
    .slice()
    .sort(
      (a, b) =>
        hexDistance(x, y, a.x, a.y, state.width) -
          hexDistance(x, y, b.x, b.y, state.width) || a.id.localeCompare(b.id)
    );
  let remaining = Math.max(0, Math.round(requiredPop));
  const donors: FoundCityPopulationDonorPreview[] = [];
  const sources: FoundCityDonorPlan['sources'] = [];
  const warnings: string[] = [];

  for (const city of ordered) {
    if (remaining <= 0) break;
    const data = readCityClassData(city);
    const totalPop = data.workers.pop + data.specialists.pop + data.elites.pop;
    const freePop = totalPop - minDonorPop;
    const freeWorkers = data.workers.pop - minDonorWorkers;
    if (freePop <= 0 || freeWorkers <= 0) continue;
    const maxTakeByWorkers =
      data.workers.pop > 0
        ? Math.floor((freeWorkers * totalPop) / data.workers.pop)
        : freePop;
    let maxTake = Math.max(0, Math.min(freePop, maxTakeByWorkers));
    let take = Math.min(remaining, maxTake);
    let alloc = allocateDonorClassTake(take, data);
    while (
      take > 0 &&
      (alloc.workers > data.workers.pop ||
        alloc.specialists > data.specialists.pop ||
        alloc.elites > data.elites.pop ||
        data.workers.pop - alloc.workers < minDonorWorkers)
    ) {
      take--;
      alloc = allocateDonorClassTake(take, data);
    }
    if (take <= 0) continue;
    const walletTakeCents = {
      workers:
        data.workers.pop > 0
          ? Math.min(
              data.workers.walletCents,
              Math.floor((data.workers.walletCents * alloc.workers) / data.workers.pop)
            )
          : 0,
      specialists:
        data.specialists.pop > 0
          ? Math.min(
              data.specialists.walletCents,
              Math.floor((data.specialists.walletCents * alloc.specialists) / data.specialists.pop)
            )
          : 0,
      elites:
        data.elites.pop > 0
          ? Math.min(
              data.elites.walletCents,
              Math.floor((data.elites.walletCents * alloc.elites) / data.elites.pop)
            )
          : 0,
    };
    donors.push({
      cityId: city.id,
      name: city.name,
      distance: hexDistance(x, y, city.x, city.y, state.width),
      take: {
        workers: alloc.workers,
        specialists: alloc.specialists,
        elites: alloc.elites,
        total: take,
      },
      walletTakeCents,
      remaining: {
        pop: totalPop - take,
        workers: data.workers.pop - alloc.workers,
      },
    });
    sources.push({
      cityId: city.id,
      workers: alloc.workers,
      specialists: alloc.specialists,
      elites: alloc.elites,
      walletShare: {
        workers:
          alloc.workers > 0 && data.workers.pop > 0
            ? { num: alloc.workers, den: data.workers.pop }
            : undefined,
        specialists:
          alloc.specialists > 0 && data.specialists.pop > 0
            ? { num: alloc.specialists, den: data.specialists.pop }
            : undefined,
        elites:
          alloc.elites > 0 && data.elites.pop > 0
            ? { num: alloc.elites, den: data.elites.pop }
            : undefined,
      },
    });
    remaining -= take;
  }

  if (remaining > 0) {
    warnings.push(`Не хватает ${remaining} чел. в городах-донорах`);
    return {
      feasible: false,
      donors,
      sources,
      warnings,
      reason: `Недостаточно населения в городах-донорах (не хватает ${remaining})`,
    };
  }
  return { feasible: true, donors, sources, warnings };
}

function physicalCostMap(cost: ResourceCost): Partial<Record<PhysicalResourceKey, number>> {
  const out: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const [k, v] of Object.entries(cost.raw ?? {})) {
    if ((v ?? 0) > 0) out[k as PhysicalResourceKey] = v as number;
  }
  for (const [k, v] of Object.entries(cost.derived ?? {})) {
    if (k === 'credits') continue;
    if ((v ?? 0) > 0) out[k as PhysicalResourceKey] = v as number;
  }
  return out;
}

interface ReserveSimulation {
  ok: boolean;
  reserved: Partial<Record<PhysicalResourceKey, number>>;
  reservedByOwner: Record<string, Partial<Record<OwnerKey, number>>>;
  availableState: Partial<Record<PhysicalResourceKey, number>>;
  procurementCents: number;
  shortfall: Partial<Record<PhysicalResourceKey, number>>;
  insufficientTreasury: boolean;
}

interface VirtualStock {
  get(resource: PhysicalResourceKey, owner: OwnerKey): number;
  take(resource: PhysicalResourceKey, owner: OwnerKey, units: number): void;
}

function makeVirtualStock(state: GameState, anchor: City): VirtualStock {
  const overrides = new Map<string, number>();
  const key = (r: PhysicalResourceKey, o: OwnerKey) => `${r}:${o}`;
  return {
    get(resource, owner) {
      const k = key(resource, owner);
      if (overrides.has(k)) return overrides.get(k)!;
      return getWarehouseQty(anchor, resource, owner);
    },
    take(resource, owner, units) {
      const k = key(resource, owner);
      const cur = overrides.has(k) ? overrides.get(k)! : getWarehouseQty(anchor, resource, owner);
      overrides.set(k, Math.max(0, cur - units));
    },
  };
}

function simulateProjectReserve(
  state: GameState,
  faction: number,
  anchor: City,
  cost: ResourceCost,
  stock: VirtualStock,
  treasuryCents: number
): ReserveSimulation {
  const baseCents = toCents(cost.derived?.credits ?? 0);
  if (treasuryCents < baseCents) {
    return {
      ok: false,
      reserved: {},
      reservedByOwner: {},
      availableState: {},
      procurementCents: 0,
      shortfall: {},
      insufficientTreasury: true,
    };
  }
  const reqMap = physicalCostMap(cost);
  const reserved: Partial<Record<PhysicalResourceKey, number>> = {};
  const reservedByOwner: Record<string, Partial<Record<OwnerKey, number>>> = {};
  const availableState: Partial<Record<PhysicalResourceKey, number>> = {};
  const shortfall: Partial<Record<PhysicalResourceKey, number>> = {};
  let procurementCents = 0;
  const autoProc = state.autoProcurePrivate?.[faction] ?? true;
  const privateKeys = ['workers', 'specialists', 'elites'].filter((k): k is SocialClassKey =>
    getLiveOwnerKeys(anchor, { includeState: false, state }).includes(k as OwnerKey)
  );
  const recordReserve = (r: PhysicalResourceKey, owner: OwnerKey, qty: number) => {
    if (qty <= 0) return;
    reserved[r] = Number(((reserved[r] ?? 0) + qty).toFixed(2));
    if (!reservedByOwner[r]) reservedByOwner[r] = {};
    reservedByOwner[r]![owner] = Number(((reservedByOwner[r]![owner] ?? 0) + qty).toFixed(2));
  };

  for (const r of PHYSICAL_RESOURCE_KEYS) {
    const req = reqMap[r] ?? 0;
    if (req <= 0.001) continue;
    let remainingUnits = toStockUnits(req);
    const priceCents = getCityMarketPriceCents(anchor, r);
    const stateAvail = stock.get(r, 'state');
    const stateTake = Math.min(stateAvail, remainingUnits);
    availableState[r] = fromStockUnits(stateTake);
    if (stateTake > 0) {
      stock.take(r, 'state', stateTake);
      recordReserve(r, 'state', fromStockUnits(stateTake));
      remainingUnits -= stateTake;
    }
    if (remainingUnits > 0 && autoProc) {
      for (const sellerKey of privateKeys) {
        if (remainingUnits <= 0) break;
        const avail = stock.get(r, sellerKey);
        if (avail <= 0) continue;
        const budget = Math.max(0, treasuryCents - baseCents - procurementCents);
        if (budget <= 0) break;
        let take = Math.min(
          avail,
          remainingUnits,
          maxAffordableStockUnits(budget, priceCents)
        );
        let costCents = calcCostCents(take, priceCents);
        while (take > 0 && costCents > budget) {
          take--;
          costCents = calcCostCents(take, priceCents);
        }
        if (take <= 0) continue;
        stock.take(r, sellerKey, take);
        remainingUnits -= take;
        procurementCents += costCents;
        recordReserve(r, sellerKey, fromStockUnits(take));
      }
    }
    if (remainingUnits > 0) {
      shortfall[r] = fromStockUnits(remainingUnits);
    }
  }
  return {
    ok: Object.keys(shortfall).length === 0,
    reserved,
    reservedByOwner,
    availableState,
    procurementCents: fromCents(procurementCents),
    shortfall,
    insufficientTreasury: false,
  };
}

export interface StarterPlacementResult {
  sector: AssetSector;
  units: number;
  optional: boolean;
  x?: number;
  y?: number;
  hexId: string | null;
  ok: boolean;
  reason?: string;
}

export function resolveStarterPlacements(
  state: GameState,
  faction: number,
  x: number,
  y: number,
  entry: ReturnType<typeof getFoundCityEntry>,
  regionTiles: Array<[number, number]>
): StarterPlacementResult[] {
  if (!entry) return [];
  const results: StarterPlacementResult[] = [];
  const riverSet = new Set(state.riverEdges ?? []);
  const usedHexes = new Set<string>();
  const draftCity: Pick<City, 'x' | 'y' | 'civTier' | 'owner'> = {
    x,
    y,
    civTier: 0,
    owner: faction,
  };
  const cityTile = state.tiles[y * state.width + x] ?? null;
  const regionSet = new Set(regionTiles.map(([tx, ty]) => ty * state.width + tx));
  const techs = state.research?.[faction];

  for (const spec of entry.starter.assets ?? []) {
    const units = Math.max(1, Math.trunc(spec.units ?? 1));
    const optional = Boolean(spec.optional);
    const assetEntry = ASSET_ENTRIES[spec.sector];
    if (!assetEntry) {
      results.push({
        sector: spec.sector,
        units,
        optional,
        hexId: null,
        ok: false,
        reason: 'Сектор отсутствует в каталоге',
      });
      continue;
    }
    const checkTile = (tile: HexTile): { ok: boolean; reason?: string } => {
      const ctx = {
        state,
        city: draftCity,
        tile,
        riverSet,
        faction,
        techs,
      };
      const placement = evaluateRequirements(assetEntry.placement, ctx);
      if (!placement.ok) return { ok: false, reason: placement.reason ?? 'Неподходящая площадка' };
      const req = evaluateRequirements(assetEntry.requirements, ctx);
      if (!req.ok) return { ok: false, reason: req.reason ?? 'Требования не выполнены' };
      return { ok: true };
    };

    if (assetEntry.isUrban) {
      if (!cityTile) {
        results.push({
          sector: spec.sector,
          units,
          optional,
          hexId: null,
          ok: false,
          reason: 'Нет клетки города',
        });
        continue;
      }
      const check = checkTile(cityTile);
      results.push({
        sector: spec.sector,
        units,
        optional,
        ...(check.ok ? { x, y } : {}),
        hexId: null,
        ok: check.ok,
        reason: check.ok ? undefined : check.reason,
      });
      continue;
    }

    const radius = Math.max(0, Math.trunc(spec.searchRadius ?? 0));
    const candidates = Array.from(regionSet)
      .map((idx) => state.tiles[idx])
      .filter((t): t is HexTile => Boolean(t))
      .filter((t) => t.owner === faction)
      .filter((t) => hexDistance(x, y, t.x, t.y, state.width) <= radius)
      .sort(
        (a, b) =>
          hexDistance(x, y, a.x, a.y, state.width) -
            hexDistance(x, y, b.x, b.y, state.width) ||
          a.y * state.width + a.x - (b.y * state.width + b.x)
      );
    let chosen: { tile: HexTile; reason?: string } | null = null;
    let fallbackReason: string | undefined = 'Нет подходящей клетки';
    for (const tile of candidates) {
      const key = hexKey(tile.x, tile.y);
      if (usedHexes.has(key)) continue;
      const occupied = (state.assets ?? []).some(
        (a) => a.hexId === key && (a.units ?? 0) > 0
      );
      if (occupied) continue;
      const check = checkTile(tile);
      if (check.ok) {
        chosen = { tile };
        usedHexes.add(key);
        break;
      }
      fallbackReason = check.reason ?? fallbackReason;
    }
    if (chosen) {
      results.push({
        sector: spec.sector,
        units,
        optional,
        x: chosen.tile.x,
        y: chosen.tile.y,
        hexId: hexKey(chosen.tile.x, chosen.tile.y),
        ok: true,
      });
    } else {
      results.push({
        sector: spec.sector,
        units,
        optional,
        hexId: null,
        ok: false,
        reason: fallbackReason,
      });
    }
  }
  return results;
}

export function computeFoundStarterCashCents(
  city: Pick<City, 'workerWageCents' | 'specialistWageCents' | 'classes' | 'marketPricesCents' | 'marketPrices' | 'servicePricesCents' | 'servicePrices'> & City,
  sector: AssetSector,
  units: number
): number {
  const def = SECTOR_DEFS[sector];
  if (!def) return 0;
  const starterWages = computeBuildingWageDueCents(city as City, sector, units * def.workersPerUnit);
  const starterUpkeep = Math.round(units * def.upkeepCentsPerUnit);
  let starterInputs = 0;
  for (const [rk, amt] of Object.entries(def.inputsPerUnit)) {
    if (!amt) continue;
    starterInputs += Math.round(
      units * amt * getCityMarketPriceCents(city as City, rk as PhysicalResourceKey)
    );
  }
  const starterEnergy = Math.round(
    units * def.energyNeedPerUnit * getCityServicePriceCents(city as City, 'energy')
  );
  const starterLis = Math.round(
    units * def.lisDemandPerUnit * getCityServicePriceCents(city as City, 'logistics')
  );
  return Math.max(
    300,
    (starterWages + starterUpkeep + starterInputs + starterEnergy + starterLis) *
      Math.max(2, TARGET_WORKING_BUFFER_TURNS)
  );
}

export function computeFoundStarterCashTotal(
  city: City,
  entry: NonNullable<ReturnType<typeof getFoundCityEntry>>,
  placements: StarterPlacementResult[]
): number {
  let total = 0;
  for (const p of placements) {
    if (!p.ok) continue;
    total += computeFoundStarterCashCents(city, p.sector, p.units);
  }
  for (const [bKey, count] of Object.entries(entry.starter.buildings ?? {}) as Array<
    [CityBuildingType, number]
  >) {
    const cnt = Math.max(0, Math.trunc(count ?? 0));
    if (cnt <= 0) continue;
    const sector = bKey as AssetSector;
    const def = SECTOR_DEFS[sector];
    if (!def) continue;
    const units = Math.max(1, cnt * Math.max(1, def.starterUnits));
    total += computeFoundStarterCashCents(city, sector, units);
  }
  return total;
}

export function formatFoundCityShortfallMap(
  map: Partial<Record<PhysicalResourceKey, number>>,
  label: string
): string {
  const parts = Object.entries(map)
    .filter(([, v]) => (v ?? 0) > 0.001)
    .map(([k, v]) => `${k} ${Number((v ?? 0).toFixed(2))}`);
  return parts.length > 0 ? `${label}: ${parts.join(', ')}` : label;
}

export function peekNextFoundCityProjectId(state: GameState): string {
  let n = Number.isInteger(state.nextFoundCityProjectId)
    ? Math.max(1, state.nextFoundCityProjectId!)
    : 1;
  const used = new Set((state.foundCityProjects ?? []).map((p) => p.id));
  while (used.has(`fp-${n}`)) n++;
  return `fp-${n}`;
}

export function generateFoundCityName(
  seed: number,
  turn: number,
  faction: number,
  projectId: string
): string {
  const decisionSeed = hashDecisionKey(seed, turn, faction, 'found_city', projectId);
  const rng = createRng(decisionSeed);
  return generateCityName(rng, faction, false);
}

/**
 * Deterministic anchor selection: nearest own city (tie -> city.id) that can
 * actually cover the project's material and supply reservation; falls back to
 * the nearest own city so validation reports a concrete shortfall reason.
 */
export function selectFoundCityAnchor(
  state: GameState,
  faction: number,
  x: number,
  y: number,
  entry: NonNullable<ReturnType<typeof getFoundCityEntry>>
): City | null {
  const candidates = state.cities
    .filter((c) => c.owner === faction)
    .slice()
    .sort(
      (a, b) =>
        hexDistance(x, y, a.x, a.y, state.width) -
          hexDistance(x, y, b.x, b.y, state.width) || a.id.localeCompare(b.id)
    );
  if (candidates.length === 0) return null;
  const treasury = Math.trunc(state.treasuryCents?.[faction] ?? 0);
  const materialsCost = foundCityMaterialsCost(entry);
  const supplyCost = foundCitySupplyCost(entry);
  let materialViableFallback: City | null = null;
  for (const candidate of candidates) {
    const stock = makeVirtualStock(state, candidate);
    const mat = simulateProjectReserve(state, faction, candidate, materialsCost, stock, treasury);
    const sup = simulateProjectReserve(state, faction, candidate, supplyCost, stock, treasury);
    if (!mat.ok || !sup.ok) continue;
    if (!materialViableFallback) materialViableFallback = candidate;
    if (entry.costs.creditsCents + mat.procurementCents + sup.procurementCents <= treasury) {
      return candidate;
    }
  }
  // Prefer a city that can physically cover materials/supplies even when the
  // immediate treasury threshold is not met, so validation reports the real
  // treasury shortage instead of a misleading material shortage at a nearer city.
  return materialViableFallback ?? candidates[0];
}

export function evaluateFoundCity(
  state: GameState,
  faction: number,
  x: number,
  y: number,
  entryId = 'default'
): FoundCityPreview {
  const entry = getFoundCityEntry(entryId);
  const baseWarnings: string[] = [];
  const emptyPopulation = {
    required: entry?.population.required ?? 0,
    donors: [] as FoundCityPopulationDonorPreview[],
    warnings: [] as string[],
  };
  const emptyRegions = { transfers: [] as RegionTransfer[], warnings: [] as string[] };
  const emptyStarter = {
    buildings: {} as Partial<Record<CityBuildingType, number>>,
    assets: [] as Array<{ sector: AssetSector; x?: number; y?: number; ok: boolean; reason?: string }>,
  };
  const fail = (reason: string, partial?: Partial<FoundCityPreview>): FoundCityPreview => ({
    ok: false,
    reason,
    entryId: entry?.id ?? entryId,
    x,
    y,
    name: '',
    turnsTotal: entry?.costs.buildTurns ?? 0,
    costs: {
      creditsCents: entry?.costs.creditsCents ?? 0,
      treasuryCents: faction >= 0 ? Math.trunc(state.treasuryCents?.[faction] ?? 0) : 0,
      roadCreditsCents: 0,
      roadMaterials: {},
      roadTiles: 0,
      materials: entry ? { ...(entry.costs.materials ?? {}) } : {},
      materialsAvailable: {},
      materialsProcurementCents: 0,
      supplies: entry ? foundCitySupplyNeeds(entry) : {},
      suppliesAvailable: {},
      suppliesProcurementCents: 0,
      allowancePerTurnCents: entry?.bootstrap.allowanceCentsPerTurn ?? 0,
      allowanceTurns: entry?.bootstrap.allowanceTurns ?? 0,
      allowanceTotalCents:
        (entry?.bootstrap.allowanceCentsPerTurn ?? 0) * (entry?.bootstrap.allowanceTurns ?? 0),
      starterCashCents: 0,
      totalTreasuryNowCents: 0,
      totalBootstrapCents:
        (entry?.bootstrap.allowanceCentsPerTurn ?? 0) * (entry?.bootstrap.allowanceTurns ?? 0),
    },
    population: emptyPopulation,
    regions: emptyRegions,
    starter: emptyStarter,
    warnings: [],
    ...partial,
  });

  if (!entry) return fail(`Неизвестная запись основания: ${entryId}`);
  if (state.phase !== 'play') return fail('Основание города доступно только в фазе игры');
  if (state.winner !== null) return fail('Игра уже завершена');
  if (!Number.isInteger(faction) || faction < 0 || faction >= (state.players?.length ?? 0)) {
    return fail('Некорректная фракция');
  }
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= state.width || y >= state.height) {
    return fail('Клетка вне карты');
  }
  const tile = state.tiles[y * state.width + x];
  if (!tile) return fail('Клетка не найдена');
  if (tile.owner !== faction) return fail('Клетка должна принадлежать фракции');
  if (state.cities.some((c) => c.x === x && c.y === y)) {
    return fail('На клетке уже есть город');
  }
  if (state.villages.some((v) => v.x === x && v.y === y)) {
    return fail('На клетке уже есть деревня');
  }

  const reqRes = evaluateRequirements(entry.requirements, {
    state,
    tile,
    faction,
    techs: state.research?.[faction],
    riverSet: new Set(state.riverEdges ?? []),
  });
  if (!reqRes.ok) return fail(reqRes.reason ?? 'Клетка не подходит для основания города');

  const key = hexKey(x, y);
  if ((state.assets ?? []).some((a) => a.hexId === key && (a.units ?? 0) > 0)) {
    return fail('На клетке уже есть актив');
  }
  if (tile.buildings.length > 0 || tile.buildingProjects.length > 0) {
    return fail('На клетке уже есть постройки');
  }
  if ((state.foundCityProjects ?? []).some((p) => p.x === x && p.y === y)) {
    return fail('На этой клетке уже идёт основание города');
  }
  const tileIndex = y * state.width + x;
  for (const c of state.cities.filter((cc) => cc.owner === faction)) {
    const protectedSet = computeProtectedRegionTilesForCity(state, c);
    if (protectedSet.has(tileIndex)) {
      return fail(`Клетка входит в защищённое ядро города ${c.name}`);
    }
  }

  const donors = planFoundCityDonors(
    state,
    faction,
    x,
    y,
    entry.population.required,
    entry.population.minDonorPop,
    entry.population.minDonorWorkers
  );
  const anchor = selectFoundCityAnchor(state, faction, x, y, entry);
  if (!anchor) return fail('Нет города-якоря для снабжения стройки');
  const treasuryCents = Math.trunc(state.treasuryCents?.[faction] ?? 0);
  const stock = makeVirtualStock(state, anchor);
  const materialsCost = foundCityMaterialsCost(entry);
  const supplyCost = foundCitySupplyCost(entry);
  const matSim = simulateProjectReserve(state, faction, anchor, materialsCost, stock, treasuryCents);
  const supplySim = simulateProjectReserve(state, faction, anchor, supplyCost, stock, treasuryCents);
  const supplyProcurementCents = supplySim.procurementCents;

  // Preview regions + starter placement using the same deterministic logic as completion.
  const regionPreview = previewFoundCityRegions(
    state,
    faction,
    x,
    y,
    entry.population.required
  );
  const draftCity = createCityRecord({
    id: 'preview-city',
    name: '',
    x,
    y,
    owner: faction,
    isCapital: false,
    pop: entry.population.required,
  });
  const placements = resolveStarterPlacements(
    state,
    faction,
    x,
    y,
    entry,
    regionPreview.newCityRegionTiles
  );
  const roadAssetPoints = placements
    .filter((p) => p.ok && p.x !== undefined && p.y !== undefined)
    .map((p) => ({ x: p.x as number, y: p.y as number }));
  const roadPlan = planFoundCityRoadConnections(state, faction, x, y, roadAssetPoints);
  const roadCreditsCents = toCents(roadPlan.cost.derived?.credits ?? 0);
  const roadMaterials = physicalCostMap(roadPlan.cost);
  const roadTiles = roadPlan.edges.length;
  const totalTreasuryNowCents =
    entry.costs.creditsCents +
    roadCreditsCents +
    matSim.procurementCents +
    supplyProcurementCents;
  const materialsPreview: Partial<Record<PhysicalResourceKey, number>> = {
    ...(entry.costs.materials ?? {}),
  };
  for (const [rk, qty] of Object.entries(roadMaterials) as Array<
    [PhysicalResourceKey, number]
  >) {
    materialsPreview[rk] = Number(((materialsPreview[rk] ?? 0) + (qty ?? 0)).toFixed(2));
  }
  const starterCashCents = computeFoundStarterCashTotal(draftCity, entry, placements);
  const allowanceTotalCents = entry.bootstrap.allowanceCentsPerTurn * entry.bootstrap.allowanceTurns;
  const warnings: string[] = [];
  const populationWarnings = [...donors.warnings];

  const starterAssetsPreview = placements.map((p) => ({
    sector: p.sector,
    ...(p.x !== undefined ? { x: p.x } : {}),
    ...(p.y !== undefined ? { y: p.y } : {}),
    ok: p.ok,
    ...(p.reason ? { reason: p.reason } : {}),
  }));

  if (!roadPlan.connectedToSupplyCity) {
    warnings.push('Нет сухопутного коридора дороги от города-якоря до площадки');
  }
  if (!roadPlan.connectedTargets.every((t) => t.ok)) {
    warnings.push('Часть стартовых активов не удалось подключить дорогой к городу');
  }

  let ok = true;
  let reason: string | undefined;
  if (!donors.feasible) {
    ok = false;
    reason = donors.reason;
  } else if (!matSim.ok) {
    ok = false;
    reason = formatFoundCityShortfallMap(matSim.shortfall, 'Недостаточно материалов');
  } else if (!supplySim.ok) {
    ok = false;
    reason = formatFoundCityShortfallMap(supplySim.shortfall, 'Недостаточно стартового запаса');
  } else if (treasuryCents < totalTreasuryNowCents) {
    ok = false;
    reason = `Недостаточно средств в казне (нужно ${(totalTreasuryNowCents / 100).toFixed(2)} Кр, есть ${(treasuryCents / 100).toFixed(2)} Кр)`;
  }

  for (const p of placements) {
    if (!p.ok) {
      if (p.optional) {
        warnings.push(
          `Стартовый актив «${p.sector}» не размещён: ${p.reason ?? 'нет подходящей клетки'}`
        );
      } else if (ok) {
        ok = false;
        reason = `Не удалось разместить обязательный стартовый актив «${p.sector}»: ${p.reason ?? 'нет подходящей клетки'}`;
      }
    }
  }

  const hasWaterNear = (() => {
    const waterReq: RequirementSpec[] = [{ kind: 'waterSource' }];
    const ctx = {
      state,
      tile,
      faction,
      riverSet: new Set(state.riverEdges ?? []),
    };
    if (evaluateRequirements(waterReq, ctx).ok) return true;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= state.width || ny >= state.height) continue;
        if (hexDistance(x, y, nx, ny, state.width) > 2) continue;
        const nt = state.tiles[ny * state.width + nx];
        if (nt && evaluateRequirements(waterReq, { ...ctx, tile: nt }).ok) return true;
      }
    }
    return false;
  })();
  if (!hasWaterNear) warnings.push('Рядом нет источника воды (река, море или водоносный слой)');

  const hasFertileNear = (() => {
    const farmEntry = ASSET_ENTRIES.farm;
    if (!farmEntry) return true;
    const ctxBase = { state, faction, riverSet: new Set(state.riverEdges ?? []) };
    for (const [tx, ty] of regionPreview.newCityRegionTiles) {
      const t = state.tiles[ty * state.width + tx];
      if (!t) continue;
      if (evaluateRequirements(farmEntry.placement, { ...ctxBase, tile: t }).ok) return true;
    }
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= state.width || ny >= state.height) continue;
        if (hexDistance(x, y, nx, ny, state.width) > 3) continue;
        const nt = state.tiles[ny * state.width + nx];
        if (nt && evaluateRequirements(farmEntry.placement, { ...ctxBase, tile: nt }).ok) return true;
      }
    }
    return false;
  })();
  if (!hasFertileNear) warnings.push('Нет подходящей клетки под еду (плодородной земли рядом)');

  const route = findLogisticsRoute(state, [anchor.x, anchor.y], [x, y], faction);
  if (!route) warnings.push('Нет маршрута снабжения от города-якоря до площадки');

  const placedJobs = placements.some((p) => {
    if (!p.ok) return false;
    const ae = ASSET_ENTRIES[p.sector];
    return Boolean(ae && ae.io.workersPerUnit > 0);
  });
  if (!placedJobs) warnings.push('После bootstrap у города не будет рабочих мест');

  // Required starter asset failure is already folded into ok/reason above.
  if (warnings.length > 0) baseWarnings.push(...warnings);

  const projectId = peekNextFoundCityProjectId(state);
  const name = generateFoundCityName(state.config.seed, state.turn, faction, projectId);

  return {
    ok,
    reason,
    entryId: entry.id,
    x,
    y,
    name,
    turnsTotal: entry.costs.buildTurns,
    costs: {
      creditsCents: entry.costs.creditsCents + roadCreditsCents,
      treasuryCents,
      roadCreditsCents,
      roadMaterials,
      roadTiles,
      materials: materialsPreview,
      materialsAvailable: matSim.availableState,
      materialsProcurementCents: matSim.procurementCents,
      supplies: foundCitySupplyNeeds(entry),
      suppliesAvailable: supplySim.availableState,
      suppliesProcurementCents: supplyProcurementCents,
      allowancePerTurnCents: entry.bootstrap.allowanceCentsPerTurn,
      allowanceTurns: entry.bootstrap.allowanceTurns,
      allowanceTotalCents,
      starterCashCents,
      totalTreasuryNowCents,
      totalBootstrapCents: allowanceTotalCents + starterCashCents,
    },
    population: {
      required: entry.population.required,
      donors: donors.donors,
      warnings: populationWarnings,
    },
    regions: {
      transfers: regionPreview.transfers,
      warnings: regionPreview.warnings,
    },
    starter: {
      buildings: { ...(entry.starter.buildings ?? {}) },
      assets: starterAssetsPreview,
    },
    warnings: baseWarnings,
  };
}

export function listFoundCityEntryIds(): string[] {
  return foundCityEntryIds();
}
