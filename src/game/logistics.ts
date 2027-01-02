import { ASSET_ENTRIES } from './catalog/assets';
import { createCityRecord, peekNextCityId } from './cityInit';
import {
  CITY_LOGISTICS_STORAGE_CAP,
  CRITICAL_RESOURCES,
  DEPOT_STORAGE_CAP,
  DERIVED_RESOURCE_LIST,
  HEX_BUILDING_DEFS,
  PHYSICAL_DERIVED_LIST,
  PHYSICAL_RESOURCE_KEYS,
  RAW_RESOURCE_LIST,
  ROAD_META,
  SECTOR_DEFS,
  WAREHOUSE_BASE_PRIVATE_CAP,
  WAREHOUSE_BASE_PUBLIC_CAP,
  WAREHOUSE_BUILDING_CAP,
  WAREHOUSE_CAPITAL_BONUS,
  addStockpilePhysicalValue,
  ensureCityMarketPrices,
  getCityBuildingRate,
  getCityMarketPriceCents,
  getCityPhysicalMarketPrice,
  getHexBuildingRate,
  getHexLevelOutputMult,
  getPhysicalResourceCategory,
  getPhysicalResourceShort,
  getResourceMarketPrice,
  getRoadBuildSpec,
  getStockpileMaxPhysicalEntry,
  getStockpilePhysicalValue,
  NEUTRAL_MILITIA_OWNER,
  isNeutralMilitiaOwner,
  isRaiderOwner,
  makeEmptyStockpile,
  multiplyResourceCost,
} from './constants';
import { getPopulationForSize, getUnitModel } from './design';
import {
  RIVER_CROSSING_FLOW_DRAG,
  RIVER_CROSSING_LOGISTICS_COST,
  getNeighbors,
  getRoadEdgeTier,
  hexDistance,
  hexKey,
  isCanyonEdgeBetween,
  isRiverEdgeBetween,
  riverEdgeKey,
  type HexEdgeList,
} from './hexMath';
import {
  isForestTile,
  isHillTile,
  isMountainTile,
  isTilePassable,
} from './terrainModel';
import {
  applyCityPopDelta,
  fromCents,
  getOwnerWallet,
  getWalletBalanceCents,
  splitProportionalCents,
  toCents,
  totalEquityCents,
  transfer,
  walletRefKey,
  type WalletRef,
} from './money';
import {
  OWNER_STOCK_ORDER,
  PRIVATE_OWNER_ORDER,
  STOCK_SCALE,
  addWarehouseQty,
  calcCostCents,
  cloneWarehouse,
  consumeStock,
  discardFreshOutputForOwner,
  ensureCityWarehouse,
  fromStockUnits,
  getLiveOwnerKeys,
  getOwnerRevenueWallet,
  getStockView,
  getWarehouseQty,
  getWarehouseTotal,
  getWarehouseTotalUnits,
  getWarehouseResourceUnits,
  makeFreshOutputRegistry,
  maxAffordableStockUnits,
  payToLivePrivatePools,
  sinkStock,
  splitStockUnits,
  toStockUnits,
  tradeStockAtomic,
  type FreshOutputRegistry,
} from './warehouse';
import type {
  BuildMaterial,
  CargoShipment,
  City,
  EquityMap,
  GameState,
  HexConstructionProject,
  HexLogisticsInfo,
  HexTile,
  LogisticsEdgeInfo,
  LogisticsSnapshot,
  OrderPriority,
  OwnerKey,
  PhysicalResourceKey,
  PropertyAsset,
  ResourceCost,
  RoadTier,
  SupplyNodeInfo,
  Unit,
} from './types';

const ROAD_CAP: Record<RoadTier, number> = {
  0: 34,
  1: 90,
  2: 185,
  3: 360,
};

const OFFROAD_ENTRY_CAP = 44;
const MAX_OFFROAD_LOGISTICS_STEPS = 2;

export function getCityPublicCapacity(
  state: Pick<GameState, 'tiles'> & Partial<Pick<GameState, 'assets'>>,
  city: City
): number {
  const assets = state.assets ?? [];
  if (assets.length > 0) {
    let storageBonus = 0;
    for (const a of assets) {
      if (a.cityId !== city.id || a.units <= 0 || a.paused || a.autoPaused) continue;
      storageBonus += a.units * (ASSET_ENTRIES[a.sector].io.outputsPerUnit.storage ?? 0);
    }
    return Math.round(
      WAREHOUSE_BASE_PUBLIC_CAP + (city.isCapital ? WAREHOUSE_CAPITAL_BONUS : 0) + storageBonus
    );
  }

  const activeWarehouse =
    Math.max(0, (city.buildings.warehouse ?? 0) - (city.pausedBuildings?.warehouse ?? 0)) *
    getCityBuildingRate(city, 'warehouse');
  const activeLogi =
    Math.max(0, (city.buildings.city_logistics ?? 0) - (city.pausedBuildings?.city_logistics ?? 0)) *
    getCityBuildingRate(city, 'city_logistics');

  let depotBonus = 0;
  for (const t of state.tiles) {
    if (t.owner !== city.owner || t.regionCityId !== city.id) continue;
    for (const b of t.buildings) {
      if (b.type === 'depot' && !b.paused) {
        depotBonus += DEPOT_STORAGE_CAP * b.level;
      }
    }
  }

  return Math.round(
    WAREHOUSE_BASE_PUBLIC_CAP +
      (city.isCapital ? WAREHOUSE_CAPITAL_BONUS : 0) +
      activeWarehouse * WAREHOUSE_BUILDING_CAP +
      activeLogi * CITY_LOGISTICS_STORAGE_CAP +
      depotBonus
  );
}

export function getCityPrivateCapacity(city: City): number {
  const privCount = city.privateEco?.privateBuildingsCount ?? 0;
  return Math.round(
    WAREHOUSE_BASE_PRIVATE_CAP +
      (city.pop / 1000) * 150 +
      city.civTier * 1000 +
      (city.buildings.housing ?? 0) * 500 +
      privCount * 400
  );
}

export function ensureCityStocks(city: City): void {
  ensureCityWarehouse(city);
  if (!city.overflowMode) city.overflowMode = 'block';
  if (!city.autoOrderConfig) {
    city.autoOrderConfig = { enabled: true, criticalTurns: 3, normalTurns: 2 };
  }
  if (!city.avgConsumption) city.avgConsumption = {};
  if (city.buildings.warehouse === undefined) city.buildings.warehouse = 0;
  ensureCityMarketPrices(city);
}

/**
 * Rebuild faction-level stockpiles as read-only derived views over the canonical
 * city warehouses. Business logic must never write directly to state.stockpiles.
 */
export function syncFactionStockpilesFromCities(state: GameState, faction?: number): void {
  const startF = faction !== undefined ? faction : 0;
  const endF = faction !== undefined ? faction + 1 : state.players.length;
  for (let f = startF; f < endF; f++) {
    if (f < 0 || f >= state.players.length) continue;
    const treasuryCents =
      state.treasuryCents && Number.isInteger(state.treasuryCents[f])
        ? state.treasuryCents[f]
        : toCents(state.stockpiles[f]?.derived?.credits ?? 0);
    const pubSum = makeEmptyStockpile();
    pubSum.derived.credits = fromCents(treasuryCents);
    const privSum = makeEmptyStockpile();

    for (const c of state.cities) {
      if (c.owner !== f) continue;
      ensureCityStocks(c);
      c.publicCapacity = getCityPublicCapacity(state, c);
      c.privateCapacity = getCityPrivateCapacity(c);
      const sv = getStockView(c, 'state');
      const pv = getStockView(c, 'privateTotal');
      for (const r of RAW_RESOURCE_LIST) {
        pubSum.raw[r] += sv.raw[r] ?? 0;
        privSum.raw[r] += pv.raw[r] ?? 0;
      }
      for (const d of PHYSICAL_DERIVED_LIST) {
        pubSum.derived[d] += sv.derived[d] ?? 0;
        privSum.derived[d] += pv.derived[d] ?? 0;
      }
    }

    state.stockpiles[f] = pubSum;
    state.privateStockpiles[f] = privSum;
  }
}

/** Capacity for one owner key: state uses public capacity, class keys share private capacity. */
export function getCityOwnerCapacity(
  state: Pick<GameState, 'tiles'> & Partial<Pick<GameState, 'assets'>>,
  city: City,
  ownerKey: OwnerKey
): number {
  return ownerKey === 'state'
    ? getCityPublicCapacity(state, city)
    : getCityPrivateCapacity(city);
}

export function getWarehouseFreeUnits(
  state: Pick<GameState, 'tiles'> & Partial<Pick<GameState, 'assets'>>,
  city: City,
  ownerKey: OwnerKey,
  resource: PhysicalResourceKey
): number {
  ensureCityWarehouse(city);
  const cap = getCityOwnerCapacity(state, city, ownerKey);
  const mode = ownerKey === 'state' ? 'state' : 'privateTotal';
  const capUnits = Math.max(0, Math.round(cap * STOCK_SCALE));
  const usedUnits = getWarehouseTotalUnits(city, resource, mode);
  return Math.max(0, capUnits - usedUnits);
}

export interface WarehouseDepositResult {
  added: number;
  blocked: number;
  sold: number;
  revenue: number;
  addedByKey: Partial<Record<OwnerKey, number>>;
  blockedByKey: Partial<Record<OwnerKey, number>>;
  soldByKey: Partial<Record<OwnerKey, number>>;
  sinkByKey: Partial<Record<OwnerKey, number>>;
  revenueCents: number;
}

function emptyDepositResult(): WarehouseDepositResult {
  return {
    added: 0,
    blocked: 0,
    sold: 0,
    revenue: 0,
    addedByKey: {},
    blockedByKey: {},
    soldByKey: {},
    sinkByKey: {},
    revenueCents: 0,
  };
}

function getOverflowBuyers(city: City, state: GameState, sellerKey: OwnerKey): OwnerKey[] {
  const live = getLiveOwnerKeys(city, { includeState: true, state });
  return OWNER_STOCK_ORDER.filter((k) => k !== sellerKey && live.includes(k));
}

function getBuyerWalletForOwner(city: City, buyerKey: OwnerKey): WalletRef | null {
  if (buyerKey === 'state') {
    if (city.owner < 0) return null;
    return { kind: 'state', faction: city.owner };
  }
  return { kind: 'investPool', cityId: city.id, classKey: buyerKey };
}

interface OverflowResult {
  soldUnits: number;
  sinkUnits: number;
  revenueCents: number;
}

/**
 * Sell or explicitly sink `excessUnits` that are already present in `sellerKey`'s warehouse slot.
 * Buyers are chosen in fixed order state -> workers -> specialists -> elites (excluding seller).
 */
function settleOverflowExcess(
  state: GameState,
  city: City,
  sellerKey: OwnerKey,
  resource: PhysicalResourceKey,
  excessUnits: number,
  freshOutput?: FreshOutputRegistry,
  reason = 'overflow_sell'
): OverflowResult {
  let remaining = Math.max(0, Math.trunc(excessUnits));
  if (remaining <= 0) return { soldUnits: 0, sinkUnits: 0, revenueCents: 0 };
  let soldUnits = 0;
  let revenueCents = 0;
  const priceCents = Math.max(1, Math.floor(getCityMarketPriceCents(city, resource) * 0.75));
  for (const buyerKey of getOverflowBuyers(city, state, sellerKey)) {
    if (remaining <= 0) break;
    const buyerWallet = getBuyerWalletForOwner(city, buyerKey);
    if (!buyerWallet) continue;
    const res = tradeStockAtomic(state, {
      cityId: city.id,
      resource,
      qtyUnitsFixed: remaining,
      sellerKey,
      buyerWallet,
      buyerKey,
      unitPriceCents: priceCents,
      reason: `${reason}:${resource}:${sellerKey}->${buyerKey}`,
      ledger: state.lastTransferLedger,
      freshOutput,
      maxBuyerSpendCents: getWalletBalanceCents(state, buyerWallet),
    });
    if (res.movedUnits > 0) {
      soldUnits += res.movedUnits;
      revenueCents += res.paidCents;
      remaining -= res.movedUnits;
    }
  }
  let sinkUnits = 0;
  if (remaining > 0) {
    // No buyer could pay: explicit audited sink (no money creation, claims discarded without payment).
    sinkUnits = remaining;
    sinkStock(state, city, sellerKey, resource, remaining, `overflow_sink:${resource}:${sellerKey}`);
    discardFreshOutputForOwner(freshOutput, resource, sellerKey, remaining);
  }
  return { soldUnits, sinkUnits, revenueCents };
}

export function addResourceToCityWarehouse(
  state: GameState,
  city: City,
  ownerKey: OwnerKey,
  resource: PhysicalResourceKey,
  amountUnitsFixed: number,
  allowOverflowSell = true,
  opts?: { freshOutput?: FreshOutputRegistry; reason?: string }
): WarehouseDepositResult {
  const result = emptyDepositResult();
  const amountUnits = Math.max(0, Math.trunc(Number.isFinite(amountUnitsFixed) ? amountUnitsFixed : 0));
  if (amountUnits <= 0) return result;
  ensureCityStocks(city);
  const freeUnits = getWarehouseFreeUnits(state, city, ownerKey, resource);
  const acceptedUnits = Math.min(amountUnits, freeUnits);
  if (acceptedUnits > 0) {
    addWarehouseQty(city, resource, ownerKey, acceptedUnits);
    result.addedByKey[ownerKey] = acceptedUnits;
  }
  let excessUnits = amountUnits - acceptedUnits;
  if (excessUnits > 0) {
    if (!allowOverflowSell || city.overflowMode !== 'sell') {
      result.blockedByKey[ownerKey] = excessUnits;
      result.blocked += excessUnits;
    } else {
      // Show excess in stock so the atomic trade/sink primitive can move or consume it.
      addWarehouseQty(city, resource, ownerKey, excessUnits);
      const overflow = settleOverflowExcess(
        state,
        city,
        ownerKey,
        resource,
        excessUnits,
        opts?.freshOutput,
        opts?.reason ?? 'overflow_sell'
      );
      if (overflow.soldUnits > 0) result.soldByKey[ownerKey] = overflow.soldUnits;
      if (overflow.sinkUnits > 0) result.sinkByKey[ownerKey] = overflow.sinkUnits;
      result.sold += overflow.soldUnits;
      result.revenueCents += overflow.revenueCents;
      excessUnits = 0;
    }
  }
  let addedUnits = 0;
  for (const v of Object.values(result.addedByKey)) addedUnits += v ?? 0;
  result.added = addedUnits;
  result.revenue = fromStockUnits(result.revenueCents);
  return result;
}

/**
 * Deposit multi-owner production into the city warehouse with capacity-aware split
 * (state vs publicCap, private total vs privateCap), overflow sale and fresh-output claims.
 */
export function depositProductionToCityWarehouse(
  state: GameState,
  city: City,
  asset: Pick<PropertyAsset, 'id' | 'equityCents'>,
  resource: PhysicalResourceKey,
  qtyDisplay: number,
  opts?: {
    isNeutral?: boolean;
    freshOutput?: FreshOutputRegistry;
    clampQtyDisplay?: (requested: number) => number;
  }
): {
  byOwner: Partial<Record<OwnerKey, number>>;
  publicAmount: number;
  privateAmount: number;
  blocked: number;
  sold: number;
  sink: number;
} {
  ensureCityWarehouse(city);
  const isNeutral = opts?.isNeutral ?? city.owner < 0;
  let qty = Math.max(0, qtyDisplay);
  if (opts?.clampQtyDisplay) qty = Math.max(0, opts.clampQtyDisplay(qty));
  const totalUnits = toStockUnits(qty);
  if (totalUnits <= 0) return { byOwner: {}, publicAmount: 0, privateAmount: 0, blocked: 0, sold: 0, sink: 0 };

  const liveKeys = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
  const order = OWNER_STOCK_ORDER.filter((k) => (k === 'state' ? !isNeutral : liveKeys.includes(k)));
  const weights: Partial<Record<OwnerKey, number>> = {};
  if (!isNeutral && asset.equityCents.state > 0) weights.state = asset.equityCents.state;
  if (asset.equityCents.workers > 0) weights.workers = asset.equityCents.workers;
  if (asset.equityCents.specialists > 0) weights.specialists = asset.equityCents.specialists;
  if (asset.equityCents.elites > 0) weights.elites = asset.equityCents.elites;
  const fallback: OwnerKey[] = liveKeys.length > 0 ? liveKeys : (isNeutral ? ['workers'] : ['state']);
  const split = splitStockUnits(totalUnits, weights, order, fallback);

  // Capacity: clamp state share to public cap; clamp private total to private cap proportionally.
  const stateFree = !isNeutral && split.state > 0
    ? getWarehouseFreeUnits(state, city, 'state', resource)
    : 0;
  const acceptedState = !isNeutral ? Math.min(split.state ?? 0, stateFree) : 0;
  const excessState = !isNeutral ? Math.max(0, (split.state ?? 0) - acceptedState) : 0;

  const privateKeys = PRIVATE_OWNER_ORDER.filter((k) => (split[k] ?? 0) > 0);
  const privateDesired = privateKeys.reduce((s, k) => s + (split[k] ?? 0), 0);
  let privateFree = privateDesired > 0 ? getWarehouseFreeUnits(state, city, 'workers', resource) : 0;
  const acceptedPrivate: Partial<Record<OwnerKey, number>> = {};
  const excessPrivate: Partial<Record<OwnerKey, number>> = {};
  for (const k of privateKeys) {
    const desired = split[k] ?? 0;
    const accept = Math.min(desired, privateFree);
    if (accept > 0) acceptedPrivate[k] = accept;
    privateFree -= accept;
    const ex = desired - accept;
    if (ex > 0) excessPrivate[k] = ex;
  }
  const excessPrivateTotal = Object.values(excessPrivate).reduce((s, v) => s + (v ?? 0), 0);

  const byOwner: Partial<Record<OwnerKey, number>> = {};
  let publicUnits = 0;
  let privateUnits = 0;
  let blocked = 0;
  let sold = 0;
  let sink = 0;

  const depositAccepted = (key: OwnerKey, units: number) => {
    if (units <= 0) return;
    addWarehouseQty(city, resource, key, units);
    byOwner[key] = (byOwner[key] ?? 0) + units;
    if (key === 'state') publicUnits += units;
    else privateUnits += units;
  };
  if (acceptedState > 0) depositAccepted('state', acceptedState);
  if (acceptedState > 0) {
    recordFreshOutputLocal(opts?.freshOutput, resource, asset.id, 'state', acceptedState);
  }
  for (const k of privateKeys) {
    const accept = acceptedPrivate[k] ?? 0;
    if (accept > 0) depositAccepted(k, accept);
    if (accept > 0) recordFreshOutputLocal(opts?.freshOutput, resource, asset.id, k, accept);
  }

  const handleExcess = (key: OwnerKey, units: number) => {
    if (units <= 0) return;
    if (city.overflowMode !== 'sell') {
      blocked += units;
      return;
    }
    // Temporarily hold excess in the owner key so atomic trades / sink can process it.
    addWarehouseQty(city, resource, key, units);
    recordFreshOutputLocal(opts?.freshOutput, resource, asset.id, key, units);
    const overflow = settleOverflowExcess(state, city, key, resource, units, opts?.freshOutput, 'overflow_sell');
    sold += overflow.soldUnits;
    sink += overflow.sinkUnits;
  };
  // Overflow excess is split proportionally across contributing keys for private side.
  if (excessState > 0) handleExcess('state', excessState);
  if (excessPrivateTotal > 0) {
    for (const k of privateKeys) {
      const ex = excessPrivate[k] ?? 0;
      if (ex > 0) handleExcess(k, ex);
    }
  }

  return {
    byOwner,
    publicAmount: fromStockUnits(publicUnits),
    privateAmount: fromStockUnits(privateUnits),
    blocked,
    sold: fromStockUnits(sold),
    sink: fromStockUnits(sink),
  };
}

function recordFreshOutputLocal(
  registry: FreshOutputRegistry | undefined,
  resource: PhysicalResourceKey,
  assetId: string,
  ownerKey: OwnerKey,
  units: number
): void {
  if (!registry || units <= 0) return;
  let perRes = registry.byResource[resource];
  if (!perRes) {
    perRes = {};
    registry.byResource[resource] = perRes;
  }
  let perAsset = perRes[assetId];
  if (!perAsset) {
    perAsset = {};
    perRes[assetId] = perAsset;
  }
  perAsset[ownerKey] = (perAsset[ownerKey] ?? 0) + units;
}

export function getEdgeSpeedStepCost(
  from: HexTile,
  to: HexTile,
  roadEdges?: Record<string, RoadTier>,
  riverEdges?: HexEdgeList
): number {
  const linkTier = getRoadEdgeTier(roadEdges, from.x, from.y, to.x, to.y);
  if (linkTier === 3) return 0.25;
  if (linkTier === 2) return 0.4;
  if (linkTier === 1) return 0.7;
  const base = isMountainTile(to)
    ? 1.8
    : isForestTile(to) || isHillTile(to)
      ? 1.45
      : 1.25;
  return isRiverEdgeBetween(riverEdges, from.x, from.y, to.x, to.y)
    ? base + RIVER_CROSSING_LOGISTICS_COST
    : base;
}

export function canHexPassLogistics(
  state: Pick<GameState, 'units' | 'cities'>,
  tile: HexTile,
  faction: number
): boolean {
  if (!isTilePassable(tile)) return false;
  const hasEnemyUnit = state.units.some(
    (u) => u.carriedBy === null && u.owner !== faction && u.x === tile.x && u.y === tile.y
  );
  if (hasEnemyUnit) return false;
  if (tile.owner === faction) return true;
  if (tile.owner !== -1 && tile.owner !== faction) {
    return state.units.some(
      (u) => u.carriedBy === null && u.owner === faction && u.x === tile.x && u.y === tile.y
    );
  }
  return false;
}

export interface LogisticsRouteResult {
  route: [number, number][];
  turns: number;
  travelTime: number;
  minRoadTier: RoadTier;
  bottleneckPenalty: number;
}

export function findLogisticsRoute(
  state: Pick<GameState, 'width' | 'height' | 'tiles' | 'units' | 'cities' | 'roadEdges'> &
    Partial<Pick<GameState, 'assets' | 'riverEdges' | 'canyonEdges'>>,
  from: [number, number],
  to: [number, number],
  faction: number
): LogisticsRouteResult | null {
  const { width, height, tiles } = state;
  const canyonEdges = new Set(state.canyonEdges ?? []);
  const riverEdges = state.riverEdges ?? [];
  const startKey = hexKey(from[0], from[1]);
  const endKey = hexKey(to[0], to[1]);
  if (startKey === endKey) {
    return {
      route: [from],
      turns: 0,
      travelTime: 0,
      minRoadTier: tiles[from[1] * width + from[0]]?.road ?? 0,
      bottleneckPenalty: 1,
    };
  }

  const startTile = tiles[from[1] * width + from[0]];
  const endTile = tiles[to[1] * width + to[0]];
  if (!startTile || !endTile) return null;
  if (!canHexPassLogistics(state, startTile, faction) || !canHexPassLogistics(state, endTile, faction)) {
    return null;
  }

  const distMap = new Map<string, number>([[startKey, 0]]);
  const prev = new Map<string, [number, number] | null>([[startKey, null]]);
  const queue: [number, number, number][] = [[from[0], from[1], 0]];

  while (queue.length > 0) {
    queue.sort((a, b) => a[2] - b[2]);
    const [cx, cy, cost] = queue.shift()!;
    const ck = hexKey(cx, cy);
    if (ck === endKey) break;
    if ((distMap.get(ck) ?? Infinity) < cost - 1e-6) continue;
    const fromTile = tiles[cy * width + cx];

    for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
      const nt = tiles[ny * width + nx];
      if (!nt || !canHexPassLogistics(state, nt, faction)) continue;
      if (isCanyonEdgeBetween(canyonEdges, cx, cy, nx, ny)) continue;
      const stepCost = getEdgeSpeedStepCost(fromTile, nt, state.roadEdges, riverEdges);
      const nk = hexKey(nx, ny);
      const nextCost = cost + stepCost;
      if (nextCost < (distMap.get(nk) ?? Infinity) - 1e-6) {
        distMap.set(nk, nextCost);
        prev.set(nk, [cx, cy]);
        queue.push([nx, ny, nextCost]);
      }
    }
  }

  if (!prev.has(endKey)) return null;
  const route: [number, number][] = [];
  let cur: [number, number] | null = to;
  while (cur) {
    route.push(cur);
    cur = prev.get(hexKey(cur[0], cur[1])) ?? null;
  }
  route.reverse();

  let minRoadTier: RoadTier = 3;
  let totalTravelTime = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const a = tiles[route[i][1] * width + route[i][0]];
    const b = tiles[route[i + 1][1] * width + route[i + 1][0]];
    const linkTier = getRoadEdgeTier(state.roadEdges, a.x, a.y, b.x, b.y);
    if (linkTier < minRoadTier) minRoadTier = linkTier;
    totalTravelTime += getEdgeSpeedStepCost(a, b, state.roadEdges, riverEdges);
  }

  // City logistics & truck stations speed up dispatch/unloading up to 15%
  const startCity = state.cities.find((c) => c.x === from[0] && c.y === from[1] && c.owner === faction);
  const endCity = state.cities.find((c) => c.x === to[0] && c.y === to[1] && c.owner === faction);
  const getCityLogiLevels = (c?: City): number => {
    if (!c) return 0;
    if ((state.assets?.length ?? 0) > 0) {
      let units = 0;
      for (const a of state.assets!) {
        if (a.cityId !== c.id || a.units <= 0 || a.paused || a.autoPaused) continue;
        const speedAffectsTravel = ASSET_ENTRIES[a.sector].effects.some(
          (e) => e.id === 'logisticsHub' && e.params?.travelSpeed === true
        );
        if (speedAffectsTravel) units += a.units;
      }
      return units / 10;
    }
    return c.buildings.city_logistics ?? 0;
  };
  const logiLevels = getCityLogiLevels(startCity) + getCityLogiLevels(endCity);
  const speedMult = Math.max(0.8, 1 - Math.min(0.2, logiLevels * 0.05));
  const adjustedTime = Number((totalTravelTime * speedMult).toFixed(2));
  const turns = Math.max(1, Math.ceil(adjustedTime));

  return {
    route,
    turns,
    travelTime: adjustedTime,
    minRoadTier,
    bottleneckPenalty: 1,
  };
}

export function getShipmentPriority(resource: PhysicalResourceKey): OrderPriority {
  return CRITICAL_RESOURCES.has(resource) ? 'critical' : 'normal';
}

export function getShipmentCapacityWeight(shipment: Pick<CargoShipment, 'amount'>): number {
  return Math.max(2, Math.round(shipment.amount * 0.35));
}

export function recordCityMarketTrade(
  city: City,
  resource: PhysicalResourceKey,
  sector: 'public' | 'private',
  direction: 'buy' | 'sell',
  amount: number,
  credits: number
): void {
  if (amount <= 0 && credits <= 0) return;
  ensureCityMarketPrices(city);
  if (!city.marketStats) city.marketStats = {};
  const base = getResourceMarketPrice(getPhysicalResourceCategory(resource), resource);
  const price = getCityPhysicalMarketPrice(city, resource);
  const existing = city.marketStats[resource] ?? {
    price,
    prevPrice: price,
    basePrice: base,
    localProd: 0,
    localCons: 0,
    localStock: 0,
    pressure: 'balanced' as const,
    publicBought: 0,
    publicSold: 0,
    publicCredits: 0,
    privateBought: 0,
    privateSold: 0,
    privateCredits: 0,
  };
  if (sector === 'public') {
    if (direction === 'buy') existing.publicBought = Number((existing.publicBought + amount).toFixed(2));
    else existing.publicSold = Number((existing.publicSold + amount).toFixed(2));
    existing.publicCredits = Number((existing.publicCredits + credits).toFixed(2));
  } else {
    if (direction === 'buy') existing.privateBought = Number((existing.privateBought + amount).toFixed(2));
    else existing.privateSold = Number((existing.privateSold + amount).toFixed(2));
    existing.privateCredits = Number((existing.privateCredits + credits).toFixed(2));
  }
  city.marketStats[resource] = existing;
}

export function refundAndCancelCargoShipment(
  state: GameState,
  shipment: CargoShipment,
  fallbackCity?: City
): { refundedCredits: number; returnedAmount: number } {
  const sourceCity =
    state.cities.find((c) => c.id === shipment.sourceCityId && c.owner === shipment.faction) ??
    fallbackCity ??
    state.cities.find((c) => c.id === shipment.targetCityId && c.owner === shipment.faction);
  const targetCity = state.cities.find((c) => c.id === shipment.targetCityId);
  const srcSector = shipment.sourceSector ?? shipment.sector;
  const fallbackPrivateOwner = (city: City | undefined): OwnerKey => {
    if (city) {
      const livePrivate = getLiveOwnerKeys(city, { includeState: false, state });
      if (livePrivate.length > 0) return livePrivate[livePrivate.length - 1];
    }
    return 'workers';
  };
  const srcOwner: OwnerKey =
    shipment.sourceOwnerKey ??
    (srcSector === 'public'
      ? (sourceCity && sourceCity.owner >= 0 ? 'state' : fallbackPrivateOwner(sourceCity))
      : fallbackPrivateOwner(sourceCity));
  const tgtOwner: OwnerKey =
    shipment.targetOwnerKey ??
    (shipment.sector === 'public'
      ? (targetCity && targetCity.owner >= 0 ? 'state' : fallbackPrivateOwner(targetCity ?? sourceCity))
      : fallbackPrivateOwner(targetCity ?? sourceCity));
  const payerOwner: OwnerKey = shipment.payerOwnerKey ?? tgtOwner;

  let returnedAmount = 0;
  if (sourceCity) {
    const dep = addResourceToCityWarehouse(
      state,
      sourceCity,
      srcOwner,
      shipment.resource,
      toStockUnits(shipment.amount),
      true
    );
    returnedAmount = fromStockUnits(dep.added + dep.sold);
  }

  const prepaid =
    shipment.prepaidCredits ??
    (shipment.unitPriceCredits !== undefined && shipment.unitPriceCredits > 0
      ? Number((shipment.amount * shipment.unitPriceCredits).toFixed(2))
      : 0);

  let refundedCredits = 0;
  if (prepaid > 0.01 && sourceCity) {
    const isPrivateInterCity =
      shipment.sector === 'private' && srcSector === 'private' && shipment.sourceCityId !== shipment.targetCityId;
    const isPublicB2G = shipment.sector === 'public' && srcSector === 'private';
    const sellerWallet = getOwnerRevenueWallet(sourceCity, srcOwner);

    if (
      isPrivateInterCity &&
      targetCity &&
      sellerWallet &&
      shipment.prepaidByOwner &&
      Object.keys(shipment.prepaidByOwner).length > 0
    ) {
      let paidTotal = 0;
      for (const [ownerKey, amountCredits] of Object.entries(shipment.prepaidByOwner) as Array<[OwnerKey, number]>) {
        if (!amountCredits || amountCredits <= 0) continue;
        const buyerWallet: WalletRef = ownerKey === 'state'
          ? { kind: 'state', faction: targetCity.owner }
          : { kind: 'investPool', cityId: targetCity.id, classKey: ownerKey as Exclude<OwnerKey, 'state'> };
        paidTotal += transfer(
          state,
          sellerWallet,
          buyerWallet,
          toCents(amountCredits),
          'shipment_refund_private',
          { capToAvailable: true, ledger: state.lastTransferLedger }
        );
      }
      refundedCredits = fromCents(paidTotal);
    } else if (isPrivateInterCity && targetCity && sellerWallet) {
      const buyerWallet: WalletRef =
        payerOwner === 'state' && targetCity.owner >= 0
          ? { kind: 'state', faction: targetCity.owner }
          : { kind: 'investPool', cityId: targetCity.id, classKey: payerOwner === 'state' ? 'workers' : payerOwner };
      const paidCents = transfer(
        state,
        sellerWallet,
        buyerWallet,
        toCents(prepaid),
        'shipment_refund_private',
        { capToAvailable: true, ledger: state.lastTransferLedger }
      );
      refundedCredits = fromCents(paidCents);
    } else if (isPublicB2G && sellerWallet) {
      const paidCents = transfer(
        state,
        sellerWallet,
        { kind: 'state', faction: shipment.faction },
        toCents(prepaid),
        'shipment_refund_b2g',
        { capToAvailable: true, ledger: state.lastTransferLedger }
      );
      refundedCredits = fromCents(paidCents);
    } else if (sellerWallet) {
      const buyerWallet: WalletRef = shipment.sector === 'public'
        ? { kind: 'state', faction: shipment.faction }
        : { kind: 'investPool', cityId: (targetCity ?? sourceCity).id, classKey: payerOwner === 'state' ? 'workers' : payerOwner };
      const paidCents = transfer(
        state,
        sellerWallet,
        buyerWallet,
        toCents(prepaid),
        'shipment_refund',
        { capToAvailable: true, ledger: state.lastTransferLedger }
      );
      refundedCredits = fromCents(paidCents);
    }
  }

  return { refundedCredits, returnedAmount };
}

export function dispatchCargoShipment(
  state: GameState,
  params: {
    faction: number;
    sector: 'public' | 'private';
    sourceSector?: 'public' | 'private';
    purpose: 'city_order' | 'construction' | 'military';
    sourceCity: City;
    targetCityId: string;
    targetX: number;
    targetY: number;
    targetProjectId?: string;
    resource: PhysicalResourceKey;
    amount: number;
    routeInfo: LogisticsRouteResult;
    unitPriceCredits?: number;
    prepaidCredits?: number;
    sourceOwnerKey?: OwnerKey;
    targetOwnerKey?: OwnerKey;
    payerOwnerKey?: OwnerKey;
  }
): CargoShipment | null {
  const {
    faction,
    sector,
    sourceSector,
    purpose,
    sourceCity,
    targetCityId,
    targetX,
    targetY,
    targetProjectId,
    resource,
    amount,
    routeInfo,
    unitPriceCredits,
    prepaidCredits,
  } = params;
  if (amount <= 0.01) return null;
  ensureCityStocks(sourceCity);
  const srcSec = sourceSector ?? sector;
  const targetCity = state.cities.find((c) => c.id === targetCityId);
  const pickPrivateOwner = (city: City | undefined): OwnerKey => {
    if (city) {
      const livePrivate = getLiveOwnerKeys(city, { includeState: false, state });
      if (livePrivate.length > 0) return livePrivate[livePrivate.length - 1];
    }
    return 'workers';
  };
  const pickPrivateOwnerWithStock = (city: City, resource: PhysicalResourceKey): OwnerKey => {
    const livePrivate = PRIVATE_OWNER_ORDER.filter((k) => getLiveOwnerKeys(city, { includeState: false, state }).includes(k));
    let best: OwnerKey = livePrivate.length > 0 ? livePrivate[livePrivate.length - 1] : 'workers';
    let bestQty = -1;
    for (const k of livePrivate) {
      const qty = getWarehouseQty(city, resource, k);
      if (qty > bestQty) {
        bestQty = qty;
        best = k;
      }
    }
    return best;
  };
  const sourceOwnerKey: OwnerKey =
    params.sourceOwnerKey ??
    (srcSec === 'public'
      ? (sourceCity.owner >= 0 ? 'state' : pickPrivateOwnerWithStock(sourceCity, resource))
      : pickPrivateOwnerWithStock(sourceCity, resource));
  const targetOwnerKey: OwnerKey =
    params.targetOwnerKey ??
    (sector === 'public'
      ? (targetCity && targetCity.owner >= 0 ? 'state' : pickPrivateOwner(targetCity ?? sourceCity))
      : pickPrivateOwner(targetCity ?? sourceCity));
  const payerOwnerKey: OwnerKey = params.payerOwnerKey ?? targetOwnerKey;

  const avail = getWarehouseQty(sourceCity, resource, sourceOwnerKey);
  const requestedUnits = toStockUnits(amount);
  const sendUnits = Math.min(avail, requestedUnits);
  if (sendUnits <= 0) return null;
  addWarehouseQty(sourceCity, resource, sourceOwnerKey, -sendUnits);
  if (!state.cargoShipments) state.cargoShipments = [];
  const nextId = state.nextShipmentId ?? 1;
  state.nextShipmentId = nextId + 1;

  const shipment: CargoShipment = {
    id: `shp-${nextId}`,
    faction,
    sector,
    sourceSector: srcSec,
    purpose,
    sourceCityId: sourceCity.id,
    targetCityId,
    targetX,
    targetY,
    targetProjectId,
    category: getPhysicalResourceCategory(resource),
    resource,
    amount: fromStockUnits(sendUnits),
    route: routeInfo.route,
    stepIndex: 0,
    hexProgress: 0,
    turnsRemaining: routeInfo.turns,
    totalTurns: routeInfo.turns,
    priority: getShipmentPriority(resource),
    stalled: false,
    unitPriceCredits,
    prepaidCredits,
    sourceOwnerKey,
    targetOwnerKey,
    payerOwnerKey,
  };
  state.cargoShipments.push(shipment);
  return shipment;
}

function stepNextFlow(
  flow: number,
  from: HexTile,
  to: HexTile,
  roadEdges?: Record<string, RoadTier>,
  riverEdges?: HexEdgeList
): number {
  if (!isTilePassable(to)) return 0;
  const linkTier = getRoadEdgeTier(roadEdges, from.x, from.y, to.x, to.y);
  if (linkTier >= 1) {
    const mountDrag = isMountainTile(to) ? 4 : 0;
    return flow - (ROAD_META[linkTier].baseDecay + mountDrag);
  }
  const terrainDrag = isMountainTile(to)
    ? 8
    : isForestTile(to) || isHillTile(to)
      ? 4
      : 0;
  const riverDrag = isRiverEdgeBetween(riverEdges, from.x, from.y, to.x, to.y)
    ? RIVER_CROSSING_FLOW_DRAG
    : 0;
  return Math.min(flow, OFFROAD_ENTRY_CAP) - (ROAD_META[0].baseDecay + terrainDrag + riverDrag);
}

export function computeFactionLogistics(
  state: GameState,
  faction: number
): LogisticsSnapshot {
  if (faction < 0) {
    return {
      hexes: {},
      edges: {},
      supplyNodes: [],
      unreachableCities: [],
      bottleneckHexes: [],
      cutHexes: [],
      totalGenerated: 0,
      totalUsed: 0,
      pubGenerated: 0,
      privGenerated: 0,
      pubUsed: 0,
      privUsed: 0,
      pubBoughtPriv: 0,
      privBoughtPub: 0,
      pubRatio: 1,
      privRatio: 1,
      autoProcureLogistics: true,
      bottleneckCount: 0,
      disconnectedCount: 0,
    };
  }
  const { width, height, tiles, cities, units } = state;
  const canyonEdges = new Set(state.canyonEdges ?? []);
  const riverEdges = state.riverEdges ?? [];
  const autoProcureLogistics = state.autoProcureLogistics?.[faction] ?? true;
  const cityAt = new Map<string, (typeof cities)[number]>();
  for (const c of cities) cityAt.set(hexKey(c.x, c.y), c);

  // 1. Collect all LIS sources (Cities, Truck Stations, Depots)
  interface Hub {
    x: number;
    y: number;
    power: number;
    ownership: 'public' | 'private';
  }
  const hubs: Hub[] = [];
  let pubGenerated = 0;
  let privGenerated = 0;

  const allAssets = state.assets ?? [];
  const useAssets = allAssets.length > 0;
  const cityById = new Map<string, (typeof cities)[number]>();
  for (const c of cities) cityById.set(c.id, c);

  if (useAssets) {
    for (const a of allAssets) {
      if (a.units <= 0 || a.paused || a.autoPaused) continue;
      const def = SECTOR_DEFS[a.sector];
      if (!def || def.lisGenPerUnit <= 0) continue;
      const ownerCity = cityById.get(a.cityId);
      if (!ownerCity || ownerCity.owner !== faction) continue;
      let hx = ownerCity.x;
      let hy = ownerCity.y;
      if (a.hexId) {
        const [ax, ay] = a.hexId.split(',').map(Number);
        const at = tiles[ay * width + ax];
        if (!at || at.owner !== faction) continue;
        hx = ax;
        hy = ay;
      }
      const power = Math.round(def.lisGenPerUnit * a.units);
      if (power <= 0) continue;
      const eqState = Math.max(0, a.equityCents?.state ?? 0);
      const eqTotal = a.equityCents ? totalEquityCents(a.equityCents) : eqState;
      const isPub = eqTotal <= 0 || eqState / eqTotal >= 0.5;
      const stateShare = eqTotal > 0 ? eqState / eqTotal : 1;
      hubs.push({ x: hx, y: hy, power, ownership: isPub ? 'public' : 'private' });
      pubGenerated += power * stateShare;
      privGenerated += power * (1 - stateShare);
    }
  } else {
    for (const c of cities) {
      if (c.owner !== faction) continue;
      const activeLogistics =
        Math.max(0, c.buildings.city_logistics - (c.pausedBuildings?.city_logistics ?? 0)) *
        getCityBuildingRate(c, 'city_logistics');
      const power = Math.round(activeLogistics * 80);
      if (power > 0) {
        hubs.push({ x: c.x, y: c.y, power, ownership: 'public' });
        pubGenerated += power;
      }
    }

    for (const t of tiles) {
      if (t.owner !== faction) continue;
      for (const b of t.buildings) {
        const rate = getHexBuildingRate(b);
        if (rate <= 0) continue;
        const def = HEX_BUILDING_DEFS[b.type];
        if (def.lisGen) {
          const power = Math.round(def.lisGen * getHexLevelOutputMult(b.level) * rate);
          if (power > 0) {
            hubs.push({ x: t.x, y: t.y, power, ownership: b.ownership });
            if (b.ownership === 'private') privGenerated += power;
            else pubGenerated += power;
          }
        }
      }
    }
  }
  const totalGenerated = pubGenerated + privGenerated;

  // Propagate each hub's LIS contribution and sum onto tiles, clamped by road cap
  const rawAvailable = new Float64Array(width * height);
  const bestHubDist = new Int16Array(width * height).fill(999);
  const bestParent = new Int32Array(width * height).fill(-1);
  const bestSingleStrength = new Float64Array(width * height);

  for (const hub of hubs) {
    const startIdx = hub.y * width + hub.x;
    const distMap = new Float64Array(width * height);
    const hopMap = new Int16Array(width * height).fill(999);
    const offroadMap = new Int16Array(width * height).fill(999);
    distMap[startIdx] = hub.power;
    hopMap[startIdx] = 0;
    offroadMap[startIdx] = 0;

    const queue: [number, number, number, number][] = [[hub.x, hub.y, hub.power, 0]];
    while (queue.length > 0) {
      queue.sort((a, b) => b[2] - a[2]);
      const [cx, cy, flow, offSteps] = queue.shift()!;
      const cIdx = cy * width + cx;
      if (flow < distMap[cIdx] - 0.001 && offSteps >= offroadMap[cIdx]) continue;

      const fromTile = tiles[cIdx];
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        const nIdx = ny * width + nx;
        const toTile = tiles[nIdx];
        if (!canHexPassLogistics(state, toTile, faction)) continue;
        if (isCanyonEdgeBetween(canyonEdges, cx, cy, nx, ny)) continue;
        const linkTier = getRoadEdgeTier(state.roadEdges, cx, cy, nx, ny);
        const nextOffroad = linkTier >= 1 ? 0 : offSteps + 1;
        if (nextOffroad > MAX_OFFROAD_LOGISTICS_STEPS) continue;
        const nextFlow = stepNextFlow(flow, fromTile, toTile, state.roadEdges, riverEdges);
        if (nextFlow <= 1) continue;
        const betterFlow = nextFlow > distMap[nIdx];
        const betterOffroad = nextOffroad < offroadMap[nIdx] && nextFlow >= distMap[nIdx] - 0.001;
        if (betterFlow || betterOffroad) {
          if (betterFlow) distMap[nIdx] = nextFlow;
          if (nextOffroad < offroadMap[nIdx]) offroadMap[nIdx] = nextOffroad;
          if (hopMap[cIdx] + 1 < hopMap[nIdx]) hopMap[nIdx] = hopMap[cIdx] + 1;
          queue.push([nx, ny, nextFlow, nextOffroad]);
          if (betterFlow && nextFlow > bestSingleStrength[nIdx]) {
            bestSingleStrength[nIdx] = nextFlow;
            bestParent[nIdx] = cIdx;
          }
          if (hopMap[nIdx] < bestHubDist[nIdx]) {
            bestHubDist[nIdx] = hopMap[nIdx];
          }
        }
      }
    }

    for (let i = 0; i < tiles.length; i++) {
      if (distMap[i] > 0) {
        rawAvailable[i] += distMap[i];
      }
    }
    bestHubDist[startIdx] = 0;
  }

  // Clamp each tile by its Road Tier throughput cap (cities cap at 420)
  const availableLis = new Float64Array(width * height);
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const isCity = cityAt.has(hexKey(t.x, t.y));
    const cap = isCity ? 420 : ROAD_CAP[t.road];
    availableLis[i] = Math.min(cap, Math.round(rawAvailable[i]));
  }

  // 1.5 Network reachability from owned Cities (check disconnected cities & forward supply nodes)
  const ownedCities = cities.filter((c) => c.owner === faction);
  const capital = ownedCities.find((c) => c.isCapital) ?? ownedCities[0];
  const storageDelivery = new Float64Array(width * height);
  const connectedToCapital = new Set<string>();
  const connectedToAnyCity = new Set<string>();

  for (const c of ownedCities) {
    const ck = hexKey(c.x, c.y);
    connectedToAnyCity.add(ck);
  }
  // BFS from all owned cities across passable friendly hexes
  {
    const q: [number, number][] = ownedCities.map((c) => [c.x, c.y]);
    while (q.length > 0) {
      const [cx, cy] = q.shift()!;
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        const nk = hexKey(nx, ny);
        if (connectedToAnyCity.has(nk)) continue;
        if (isCanyonEdgeBetween(canyonEdges, cx, cy, nx, ny)) continue;
        const nt = tiles[ny * width + nx];
        if (nt && canHexPassLogistics(state, nt, faction)) {
          connectedToAnyCity.add(nk);
          q.push([nx, ny]);
        }
      }
    }
  }

  if (capital) {
    const capIdx = capital.y * width + capital.x;
    const capLogiLevel = useAssets
      ? allAssets
          .filter((a) => a.cityId === capital.id && a.sector === 'city_logistics' && a.units > 0 && !a.paused && !a.autoPaused)
          .reduce((s, a) => s + a.units, 0) / 10
      : capital.buildings.city_logistics;
    const capPower = 110 + capLogiLevel * 65;
    storageDelivery[capIdx] = capPower;
    connectedToCapital.add(hexKey(capital.x, capital.y));
    const relayedHubs = new Set<number>([capIdx]);
    const storageOffroad = new Int16Array(width * height).fill(999);
    storageOffroad[capIdx] = 0;
    const sq: [number, number, number, number][] = [[capital.x, capital.y, capPower, 0]];

    while (sq.length > 0) {
      sq.sort((a, b) => b[2] - a[2]);
      const [cx, cy, flow, offSteps] = sq.shift()!;
      const cIdx = cy * width + cx;
      if (flow < storageDelivery[cIdx] - 0.001 && offSteps >= storageOffroad[cIdx]) continue;

      const fromTile = tiles[cIdx];
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        const nIdx = ny * width + nx;
        const toTile = tiles[nIdx];
        if (!canHexPassLogistics(state, toTile, faction)) continue;
        if (isCanyonEdgeBetween(canyonEdges, cx, cy, nx, ny)) continue;
        const linkTier = getRoadEdgeTier(state.roadEdges, cx, cy, nx, ny);
        const nextOffroad = linkTier >= 1 ? 0 : offSteps + 1;
        if (nextOffroad > MAX_OFFROAD_LOGISTICS_STEPS) continue;
        let nextFlow = stepNextFlow(flow, fromTile, toTile, state.roadEdges, riverEdges);
        if (nextFlow <= 1) continue;
        connectedToCapital.add(hexKey(nx, ny));

        if (!relayedHubs.has(nIdx) && toTile.owner === faction) {
          const nCity = cityAt.get(hexKey(nx, ny));
          if (nCity && nCity.owner === faction) {
            relayedHubs.add(nIdx);
            let activeLogisticsPower = 0;
            if (useAssets) {
              for (const a of allAssets) {
                if (a.cityId !== nCity.id || a.hexId !== null || a.units <= 0 || a.paused || a.autoPaused) continue;
                const def = SECTOR_DEFS[a.sector];
                if (def.lisGenPerUnit > 0) activeLogisticsPower += def.lisGenPerUnit * a.units;
              }
            } else {
              const activeLogistics =
                Math.max(
                  0,
                  nCity.buildings.city_logistics - (nCity.pausedBuildings?.city_logistics ?? 0)
                ) * getCityBuildingRate(nCity, 'city_logistics');
              activeLogisticsPower = activeLogistics * 55;
            }
            nextFlow = Math.max(nextFlow, Math.round(75 + activeLogisticsPower));
          } else {
            let maxRelay = 0;
            if (useAssets) {
              const toKey = hexKey(toTile.x, toTile.y);
              for (const a of allAssets) {
                if (a.hexId !== toKey || a.units <= 0 || a.paused || a.autoPaused) continue;
                const def = SECTOR_DEFS[a.sector];
                if (def.lisGenPerUnit > 0) {
                  maxRelay = Math.max(maxRelay, Math.round(def.lisGenPerUnit * a.units));
                }
              }
            } else {
              for (const b of toTile.buildings) {
                const rate = getHexBuildingRate(b);
                if (rate <= 0) continue;
                const bDef = HEX_BUILDING_DEFS[b.type];
                if (bDef.lisGen) {
                  maxRelay = Math.max(
                    maxRelay,
                    Math.round(bDef.lisGen * getHexLevelOutputMult(b.level) * rate)
                  );
                }
              }
            }
            if (maxRelay > 0) {
              relayedHubs.add(nIdx);
              nextFlow = Math.max(nextFlow, maxRelay);
            }
          }
        }

        const betterFlow = nextFlow > storageDelivery[nIdx];
        const betterOffroad = nextOffroad < storageOffroad[nIdx] && nextFlow >= storageDelivery[nIdx] - 0.001;
        if (betterFlow || betterOffroad) {
          if (betterFlow) storageDelivery[nIdx] = nextFlow;
          if (nextOffroad < storageOffroad[nIdx]) storageOffroad[nIdx] = nextOffroad;
          sq.push([nx, ny, nextFlow, nextOffroad]);
        }
      }
    }
  }

  const unreachableCities: string[] = [];
  if (capital) {
    for (const c of ownedCities) {
      if (c.id === capital.id) continue;
      if (!connectedToCapital.has(hexKey(c.x, c.y))) {
        unreachableCities.push(c.id);
      }
    }
  }

  // 2. Calculate local LIS demand per hex (buildings + units + active cargo shipments)
  const localDemand = new Float64Array(width * height);
  let pubLocalUsed = 0;
  let privLocalUsed = 0;
  if (useAssets) {
    for (const a of allAssets) {
      if (a.units <= 0 || a.paused || a.autoPaused || !a.hexId) continue;
      const def = SECTOR_DEFS[a.sector];
      if (!def || def.lisDemandPerUnit <= 0) continue;
      const [ax, ay] = a.hexId.split(',').map(Number);
      const tIdx = ay * width + ax;
      const t = tiles[tIdx];
      if (!t || t.owner !== faction) continue;
      const inputRatio = Math.max(0, Math.min(1, a.lastInputRatio ?? 1));
      const dem = def.lisDemandPerUnit * a.units * inputRatio;
      localDemand[tIdx] += dem;
      const eqState = Math.max(0, a.equityCents?.state ?? 0);
      const eqTotal = a.equityCents ? totalEquityCents(a.equityCents) : eqState;
      const stateShare = eqTotal > 0 ? eqState / eqTotal : 1;
      pubLocalUsed += dem * stateShare;
      privLocalUsed += dem * (1 - stateShare);
    }
  } else {
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      if (t.owner === faction) {
        for (const b of t.buildings) {
          const rate = getHexBuildingRate(b);
          if (rate <= 0) continue;
          const def = HEX_BUILDING_DEFS[b.type];
          const dem = def.lisDemand * b.level * rate;
          localDemand[i] += dem;
          if (b.ownership === 'private') privLocalUsed += dem;
          else pubLocalUsed += dem;
        }
      }
    }
  }
  for (const u of units) {
    if (u.owner !== faction || u.carriedBy !== null) continue;
    const uIdx = u.y * width + u.x;
    const unitWeight = u.type === 'inf' || u.type === 'recon' ? 6 : 10;
    localDemand[uIdx] += unitWeight;
    pubLocalUsed += unitWeight;
  }

  // Edge load and active shipment load tracking
  const edgeLoadMap = new Map<string, { a: [number, number]; b: [number, number]; load: number; cut: boolean }>();
  const addEdgeLoad = (ax: number, ay: number, bx: number, by: number, load: number, cut = false) => {
    const ek = riverEdgeKey(ax, ay, bx, by);
    const cur = edgeLoadMap.get(ek);
    if (cur) {
      cur.load += load;
      if (cut) cur.cut = true;
    } else {
      edgeLoadMap.set(ek, { a: [ax, ay], b: [bx, by], load, cut });
    }
  };

  const shipmentHexLoad = new Float64Array(width * height);
  let pubShipmentUsed = 0;
  let privShipmentUsed = 0;
  const cutHexSet = new Set<string>();
  for (const s of state.cargoShipments ?? []) {
    if (s.faction !== faction || s.route.length === 0) continue;
    const weight = getShipmentCapacityWeight(s);
    const startIdx = Math.max(0, Math.min(s.stepIndex, s.route.length - 1));
    for (let i = startIdx; i < s.route.length; i++) {
      const [rx, ry] = s.route[i];
      const rTile = tiles[ry * width + rx];
      const blocked = !rTile || !canHexPassLogistics(state, rTile, faction);
      if (blocked || s.stalled) {
        cutHexSet.add(hexKey(rx, ry));
      }
      shipmentHexLoad[ry * width + rx] += weight;
      if (s.sector === 'private') privShipmentUsed += weight;
      else pubShipmentUsed += weight;
      if (i + 1 < s.route.length) {
        const [nx, ny] = s.route[i + 1];
        const nTile = tiles[ny * width + nx];
        const edgeCut =
          blocked ||
          !nTile ||
          !canHexPassLogistics(state, nTile, faction) ||
          isCanyonEdgeBetween(canyonEdges, rx, ry, nx, ny);
        addEdgeLoad(rx, ry, nx, ny, weight, edgeCut);
      }
    }
  }

  // 3. Accumulate downstream demand up the logistics tree + active shipments to detect road bottlenecks
  const branchDemand = new Float64Array(localDemand);
  const orderByDist = tiles
    .map((_, i) => i)
    .filter((i) => bestHubDist[i] < 999)
    .sort((a, b) => bestHubDist[b] - bestHubDist[a]);

  for (const idx of orderByDist) {
    const p = bestParent[idx];
    if (p >= 0 && p !== idx) {
      branchDemand[p] += branchDemand[idx] * 0.85;
      const ft = tiles[p];
      const tt = tiles[idx];
      if (branchDemand[idx] > 1) {
        addEdgeLoad(ft.x, ft.y, tt.x, tt.y, Math.round(branchDemand[idx] * 0.55), false);
      }
    }
  }
  for (let i = 0; i < tiles.length; i++) {
    branchDemand[i] += shipmentHexLoad[i];
  }

  // 4. Propagate top-down efficiency (used only for haul/throughput rate; never deletes extracted goods)
  const networkEff = new Float64Array(width * height).fill(0);
  const efficiencyArr = new Float64Array(width * height).fill(0);
  const topDown = [...orderByDist].reverse();
  for (const idx of topDown) {
    const avail = availableLis[idx];
    if (avail <= 0) {
      networkEff[idx] = 0;
      efficiencyArr[idx] = 0;
      continue;
    }
    const demand = Math.max(1, branchDemand[idx]);
    const localRatio = Math.min(1, avail / demand);
    const p = bestParent[idx];
    const parentEff = p >= 0 && bestHubDist[idx] > 0 ? networkEff[p] : 1;
    const netEff = Math.min(parentEff, localRatio);
    networkEff[idx] = netEff;

    const t = tiles[idx];
    const isCity = cityAt.has(hexKey(t.x, t.y));
    if (t.road === 0 && !isCity) {
      const offroadMult = Math.min(0.45, Math.max(0.08, avail / 68));
      efficiencyArr[idx] = netEff * offroadMult;
    } else {
      efficiencyArr[idx] = netEff;
    }
  }

  // 5. Collect Supply Nodes (Cities, HQs, Depots, Outposts) & Supply Zones
  const supplyNodes: SupplyNodeInfo[] = [];
  for (const c of ownedCities) {
    const cityLogiLevel = useAssets
      ? allAssets
          .filter((a) => a.cityId === c.id && a.sector === 'city_logistics' && a.units > 0 && !a.paused && !a.autoPaused)
          .reduce((s, a) => s + a.units, 0) / 10
      : c.buildings.city_logistics;
    const extraRange = cityLogiLevel >= 2 ? 1 : 0;
    supplyNodes.push({
      id: c.id,
      kind: 'city',
      x: c.x,
      y: c.y,
      name: c.name,
      connectedToNetwork: true,
      range: 4 + extraRange,
    });
  }
  if (useAssets) {
    for (const a of allAssets) {
      if (a.units <= 0 || a.paused || a.autoPaused || !a.hexId) continue;
      if (a.sector !== 'depot' && a.sector !== 'outpost') continue;
      const [ax, ay] = a.hexId.split(',').map(Number);
      const t = tiles[ay * width + ax];
      if (!t || t.owner !== faction) continue;
      const connected = connectedToAnyCity.has(a.hexId);
      if (a.sector === 'depot') {
        supplyNodes.push({
          id: a.id,
          kind: 'depot',
          x: ax,
          y: ay,
          name: `Склад (${ax},${ay})`,
          connectedToNetwork: connected,
          range: 3 + Math.max(1, Math.round(a.units / 10)),
        });
      } else {
        supplyNodes.push({
          id: a.id,
          kind: 'outpost',
          x: ax,
          y: ay,
          name: `Форпост (${ax},${ay})`,
          connectedToNetwork: connected,
          range: 2,
        });
      }
    }
  } else {
    for (const t of tiles) {
      if (t.owner !== faction) continue;
      const tk = hexKey(t.x, t.y);
      const connected = connectedToAnyCity.has(tk);
      for (const b of t.buildings) {
        if (getHexBuildingRate(b) <= 0) continue;
        if (b.type === 'depot') {
          supplyNodes.push({
            id: b.id,
            kind: 'depot',
            x: t.x,
            y: t.y,
            name: `Склад (${t.x},${t.y})`,
            connectedToNetwork: connected,
            range: 3 + b.level,
          });
        } else if (b.type === 'outpost') {
          supplyNodes.push({
            id: b.id,
            kind: 'outpost',
            x: t.x,
            y: t.y,
            name: `Форпост (${t.x},${t.y})`,
            connectedToNetwork: connected,
            range: 2,
          });
        }
      }
    }
  }
  for (const u of units) {
    if (u.owner !== faction || !u.isHq || u.carriedBy !== null) continue;
    const uk = hexKey(u.x, u.y);
    const model = getUnitModel(state, u);
    supplyNodes.push({
      id: `hq-${u.id}`,
      kind: 'hq',
      x: u.x,
      y: u.y,
      name: `Штаб ${model.name}`,
      connectedToNetwork: connectedToAnyCity.has(uk),
      range: 3,
    });
  }

  // Compute nearest reachable supply node per hex
  const hexes: Record<string, HexLogisticsInfo> = {};
  const bottleneckHexes: string[] = [];
  let totalUsed = 0;
  let bottleneckCount = 0;
  let disconnectedCount = 0;

  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const k = hexKey(t.x, t.y);
    const avail = availableLis[i];
    const used = Math.round(branchDemand[i]);
    const loadRatio = avail > 0 ? Number((used / avail).toFixed(2)) : used > 0 ? 9.9 : 0;
    const isBottleneck = avail > 0 && used > avail && t.owner === faction;
    if (isBottleneck) {
      bottleneckCount++;
      bottleneckHexes.push(k);
    }

    if (t.owner === faction) {
      if (useAssets) {
        if (avail <= 0) {
          for (const a of allAssets) {
            if (a.hexId !== k || a.units <= 0 || a.paused || a.autoPaused) continue;
            if (SECTOR_DEFS[a.sector].lisDemandPerUnit > 0) disconnectedCount++;
          }
        }
      } else {
        for (const b of t.buildings) {
          if (getHexBuildingRate(b) <= 0) continue;
          const def = HEX_BUILDING_DEFS[b.type];
          if (def.lisDemand > 0 && avail <= 0) {
            disconnectedCount++;
          }
        }
      }
    }

    totalUsed += localDemand[i] + shipmentHexLoad[i];

    // Check supply zone coverage via reachable supply node
    let bestNode: SupplyNodeInfo | null = null;
    let bestDist = Infinity;
    let cutNearNode = cutHexSet.has(k);
    for (const node of supplyNodes) {
      const d = hexDistance(t.x, t.y, node.x, node.y, width);
      if (d <= node.range) {
        if (!node.connectedToNetwork) {
          cutNearNode = true;
          continue;
        }
        if (d < bestDist) {
          bestDist = d;
          bestNode = node;
        }
      }
    }
    const connectedHex = connectedToAnyCity.has(k);
    const inSupply = connectedHex && (bestNode !== null || avail >= 4);
    const supplyRouteCut =
      cutNearNode ||
      (!connectedHex &&
        (t.owner === faction ||
          units.some((u) => u.owner === faction && u.x === t.x && u.y === t.y)));

    const storCap = cityAt.has(k) ? 420 : ROAD_CAP[t.road];
    const storageDeliveryLis = Math.min(storCap, Math.round(storageDelivery[i]));

    hexes[k] = {
      availableLis: avail,
      storageDeliveryLis,
      usedLis: used,
      efficiency: Number(efficiencyArr[i].toFixed(2)),
      inSupply,
      sourceDist: bestHubDist[i],
      isBottleneck,
      loadRatio,
      supplyNodeId: bestNode?.id ?? null,
      supplyNodeKind: bestNode?.kind ?? null,
      supplyRouteCut,
    };
  }

  const edges: Record<string, LogisticsEdgeInfo> = {};
  for (const [ek, item] of edgeLoadMap.entries()) {
    const tA = tiles[item.a[1] * width + item.a[0]];
    const tB = tiles[item.b[1] * width + item.b[0]];
    const capA = availableLis[item.a[1] * width + item.a[0]];
    const capB = availableLis[item.b[1] * width + item.b[0]];
    const linkTier = getRoadEdgeTier(state.roadEdges, tA.x, tA.y, tB.x, tB.y);
    const roadCap = ROAD_CAP[linkTier];
    const capacity = Math.max(1, Math.min(roadCap, Math.max(capA, capB) || roadCap));
    const ratio = Number((item.load / capacity).toFixed(2));
    const bottleneck = ratio > 1 || (item.load > 0 && linkTier === 0 && ratio >= 0.85);
    edges[ek] = {
      a: item.a,
      b: item.b,
      load: Math.round(item.load),
      capacity: Math.round(capacity),
      ratio,
      cut: item.cut,
      bottleneck,
    };
  }

  const pubUsed = Math.round(pubLocalUsed + pubShipmentUsed);
  const privUsed = Math.round(privLocalUsed + privShipmentUsed);
  const pubSurplus = Math.max(0, pubGenerated - pubUsed);
  const pubShortfall = Math.max(0, pubUsed - pubGenerated);
  const privSurplus = Math.max(0, privGenerated - privUsed);
  const privShortfall = Math.max(0, privUsed - privGenerated);
  const privBoughtPub = Math.min(privShortfall, pubSurplus);
  const pubBoughtPriv = autoProcureLogistics ? Math.min(pubShortfall, privSurplus) : 0;
  const pubAvailable = pubGenerated + pubBoughtPriv;
  const privAvailable = privGenerated + privBoughtPub;
  const pubRatio = pubUsed > 0 ? Math.min(1, Math.max(0.15, pubAvailable / pubUsed)) : 1;
  const privRatio = privUsed > 0 ? Math.min(1, Math.max(0.15, privAvailable / privUsed)) : 1;

  return {
    hexes,
    edges,
    supplyNodes,
    unreachableCities,
    bottleneckHexes,
    cutHexes: Array.from(cutHexSet),
    totalGenerated,
    totalUsed: Math.round(totalUsed),
    pubGenerated,
    privGenerated,
    pubUsed,
    privUsed,
    pubBoughtPriv,
    privBoughtPub,
    pubRatio: Number(pubRatio.toFixed(2)),
    privRatio: Number(privRatio.toFixed(2)),
    autoProcureLogistics,
    bottleneckCount,
    disconnectedCount,
  };
}

export function advanceCargoShipments(state: GameState, faction: number): void {
  if (!state.cargoShipments || state.cargoShipments.length === 0) return;
  const logistics = computeFactionLogistics(state, faction);
  const remaining: CargoShipment[] = [];

  for (const s of state.cargoShipments) {
    if (s.faction !== faction) {
      remaining.push(s);
      continue;
    }

    // Check if remaining route is still passable
    const curPos = s.route[Math.max(0, Math.min(s.stepIndex, s.route.length - 1))] ?? [
      s.targetX,
      s.targetY,
    ];
    let routeValid = s.route.length > 0;
    for (let i = s.stepIndex; i < s.route.length; i++) {
      const [rx, ry] = s.route[i];
      const rt = state.tiles[ry * state.width + rx];
      if (!rt || !canHexPassLogistics(state, rt, faction)) {
        routeValid = false;
        break;
      }
    }

    if (!routeValid) {
      const rerouted = findLogisticsRoute(state, curPos, [s.targetX, s.targetY], faction);
      if (rerouted && rerouted.route.length > 0) {
        s.route = rerouted.route;
        s.stepIndex = 0;
        s.turnsRemaining = Math.max(1, rerouted.turns);
        s.totalTurns = Math.max(s.totalTurns, s.turnsRemaining);
        s.stalled = false;
        s.stallReason = undefined;
      } else {
        s.stalled = true;
        s.stallReason = 'Маршрут перерезан';
        s.stalledTurns = (s.stalledTurns ?? 0) + 1;
        if (s.stalledTurns >= 10) {
          refundAndCancelCargoShipment(state, s);
          continue;
        }
        remaining.push(s);
        continue;
      }
    }

    s.stalled = false;
    s.stalledTurns = 0;
    s.stallReason = undefined;

    // Congestion slowdown if route passes through severe bottleneck
    let worstRatio = 0;
    for (let i = s.stepIndex; i < s.route.length; i++) {
      const info = logistics.hexes[hexKey(s.route[i][0], s.route[i][1])];
      if (info?.loadRatio && info.loadRatio > worstRatio) worstRatio = info.loadRatio;
    }
    const turnProgress = worstRatio > 1.35 ? 0.5 : 1;
    s.lastTurnProgress = turnProgress;
    s.turnsRemaining = Math.max(0, Number((s.turnsRemaining - turnProgress).toFixed(2)));
    const progressFrac =
      s.totalTurns > 0 ? Math.min(1, Math.max(0, 1 - s.turnsRemaining / s.totalTurns)) : 1;
    s.stepIndex = Math.min(
      Math.max(0, s.route.length - 1),
      Math.floor(progressFrac * Math.max(0, s.route.length - 1))
    );

    if (s.turnsRemaining > 0.01) {
      remaining.push(s);
      continue;
    }

    // Shipment arrived!
    const targetCity =
      state.cities.find((c) => c.id === s.targetCityId && c.owner === faction) ??
      state.cities.find((c) => c.id === s.sourceCityId && c.owner === faction) ??
      state.cities.find((c) => c.owner === faction);

    if (s.purpose === 'construction' && s.targetProjectId) {
      let deliveredToProject = false;
      const assetOrder = (state.pendingAssetOrders ?? []).find(
        (order) => order.id === s.targetProjectId && order.faction === faction
      );
      if (assetOrder && s.resource === 'steel') {
        assetOrder.deliveredSteel = Number((assetOrder.deliveredSteel + s.amount).toFixed(2));
        const deliveredOwner = s.targetOwnerKey ?? assetOrder.ownerKey ?? assetOrder.owner;
        if (!assetOrder.deliveredByOwner) assetOrder.deliveredByOwner = {};
        assetOrder.deliveredByOwner[deliveredOwner] = Number(
          ((assetOrder.deliveredByOwner[deliveredOwner] ?? 0) + s.amount).toFixed(2)
        );
        deliveredToProject = true;
      }
      if (!deliveredToProject && s.resource === 'steel') {
        const staged = (state.assetConstructions ?? []).find(
          (c) => c.id === s.targetProjectId && c.faction === faction
        );
        if (staged) {
          const deliveredUnits = toStockUnits(s.amount);
          staged.inTransitSteelUnits = Math.max(0, (staged.inTransitSteelUnits ?? 0) - deliveredUnits);
          staged.bufferedSteelUnits = Math.max(0, (staged.bufferedSteelUnits ?? 0) + deliveredUnits);
          deliveredToProject = true;
        }
      }
      const tTile = state.tiles[s.targetY * state.width + s.targetX];
      if (!deliveredToProject && tTile) {
        const hp =
          tTile.buildingProjects.find((p) => p.id === s.targetProjectId) ??
          (tTile.roadProject?.id === s.targetProjectId ? tTile.roadProject : undefined);
        if (hp) {
          const deliverOwner = s.targetOwnerKey ?? hp.ownerKey ?? 'state';
          if (!hp.ownerKey) hp.ownerKey = deliverOwner;
          if (!hp.deliveredMaterials) hp.deliveredMaterials = {};
          hp.deliveredMaterials[s.resource] = Number(
            ((hp.deliveredMaterials[s.resource] ?? 0) + s.amount).toFixed(2)
          );
          if (!hp.reservedMaterials) hp.reservedMaterials = {};
          hp.reservedMaterials[s.resource] = Number(
            ((hp.reservedMaterials[s.resource] ?? 0) + s.amount).toFixed(2)
          );
          if (!hp.deliveredByOwner) hp.deliveredByOwner = {};
          if (!hp.deliveredByOwner[s.resource]) hp.deliveredByOwner[s.resource] = {};
          hp.deliveredByOwner[s.resource]![deliverOwner] = Number(
            ((hp.deliveredByOwner[s.resource]![deliverOwner] ?? 0) + s.amount).toFixed(2)
          );
          if (!hp.reservedByOwner) hp.reservedByOwner = {};
          if (!hp.reservedByOwner[s.resource]) hp.reservedByOwner[s.resource] = {};
          hp.reservedByOwner[s.resource]![deliverOwner] = Number(
            ((hp.reservedByOwner[s.resource]![deliverOwner] ?? 0) + s.amount).toFixed(2)
          );
          hp.materialsDelivered = Math.min(
            hp.materialsTotal,
            Math.round(
              Object.values(hp.deliveredMaterials).reduce((sum, v) => sum + (v ?? 0), 0)
            )
          );
          deliveredToProject = true;
        }
      }
      if (!deliveredToProject && targetCity) {
        // Check city construction project
        if (targetCity.construction && targetCity.construction.id === s.targetProjectId) {
          const cp = targetCity.construction;
          const deliverOwner = s.targetOwnerKey ?? cp.ownerKey ?? 'state';
          if (!cp.ownerKey) cp.ownerKey = deliverOwner;
          if (!cp.deliveredMaterials) cp.deliveredMaterials = {};
          cp.deliveredMaterials[s.resource] = Number(
            ((cp.deliveredMaterials[s.resource] ?? 0) + s.amount).toFixed(2)
          );
          if (!cp.reservedMaterials) cp.reservedMaterials = {};
          cp.reservedMaterials[s.resource] = Number(
            ((cp.reservedMaterials[s.resource] ?? 0) + s.amount).toFixed(2)
          );
          if (!cp.deliveredByOwner) cp.deliveredByOwner = {};
          if (!cp.deliveredByOwner[s.resource]) cp.deliveredByOwner[s.resource] = {};
          cp.deliveredByOwner[s.resource]![deliverOwner] = Number(
            ((cp.deliveredByOwner[s.resource]![deliverOwner] ?? 0) + s.amount).toFixed(2)
          );
          if (!cp.reservedByOwner) cp.reservedByOwner = {};
          if (!cp.reservedByOwner[s.resource]) cp.reservedByOwner[s.resource] = {};
          cp.reservedByOwner[s.resource]![deliverOwner] = Number(
            ((cp.reservedByOwner[s.resource]![deliverOwner] ?? 0) + s.amount).toFixed(2)
          );
          deliveredToProject = true;
        }
      }
      if (!deliveredToProject && targetCity) {
        const ownerKey = resolveShipmentOwnerKey(state, targetCity, s);
        addResourceToCityWarehouse(state, targetCity, ownerKey, s.resource, toStockUnits(s.amount), true, {
          reason: `shipment_delivery:${s.id}`,
        });
      }
    } else if (targetCity) {
      const ownerKey = resolveShipmentOwnerKey(state, targetCity, s);
      const dep = addResourceToCityWarehouse(state, targetCity, ownerKey, s.resource, toStockUnits(s.amount), true, {
        reason: `shipment_delivery:${s.id}`,
      });
      if (!targetCity.logisticsStats) {
        targetCity.logisticsStats = createEmptyCityLogisticsStats(state, targetCity);
      }
      if (dep.added > 0) {
        targetCity.logisticsStats.imports[s.resource] = Number(
          ((targetCity.logisticsStats.imports[s.resource] ?? 0) + dep.added).toFixed(2)
        );
      }
      if (dep.blocked > 0) {
        targetCity.logisticsStats.overflowBlocked[s.resource] = Number(
          ((targetCity.logisticsStats.overflowBlocked[s.resource] ?? 0) + dep.blocked).toFixed(2)
        );
      }
      if (dep.sold > 0) {
        targetCity.logisticsStats.overflowSold[s.resource] = Number(
          ((targetCity.logisticsStats.overflowSold[s.resource] ?? 0) + dep.sold).toFixed(2)
        );
      }
    }
  }

  state.cargoShipments = remaining;
  syncFactionStockpilesFromCities(state, faction);
}

function resolveShipmentOwnerKey(state: GameState, targetCity: City, shipment: CargoShipment): OwnerKey {
  ensureCityWarehouse(targetCity);
  const live = getLiveOwnerKeys(targetCity, { includeState: targetCity.owner >= 0, state });
  const preferred = shipment.targetOwnerKey;
  if (preferred && live.includes(preferred)) return preferred;
  if (shipment.sector === 'public' && live.includes('state')) return 'state';
  const privateLive = live.find((k) => k !== 'state');
  if (privateLive) return privateLive;
  return live[0] ?? preferred ?? 'workers';
}

function getWarehouseMaxPhysicalEntry(city: City, mode: 'state' | 'privateTotal'): number {
  let max = 0;
  for (const r of PHYSICAL_RESOURCE_KEYS) {
    max = Math.max(max, getWarehouseTotal(city, r, mode));
  }
  return max;
}

export function createEmptyCityLogisticsStats(state: Pick<GameState, 'tiles'>, city: City) {
  ensureCityWarehouse(city);
  return {
    publicUsed: getWarehouseMaxPhysicalEntry(city, 'state'),
    publicCap: getCityPublicCapacity(state, city),
    privateUsed: getWarehouseMaxPhysicalEntry(city, 'privateTotal'),
    privateCap: getCityPrivateCapacity(city),
    publicProd: {} as Partial<Record<PhysicalResourceKey, number>>,
    publicCons: {} as Partial<Record<PhysicalResourceKey, number>>,
    privateProd: {} as Partial<Record<PhysicalResourceKey, number>>,
    privateCons: {} as Partial<Record<PhysicalResourceKey, number>>,
    imports: {} as Partial<Record<PhysicalResourceKey, number>>,
    exports: {} as Partial<Record<PhysicalResourceKey, number>>,
    inTransitIn: {} as Partial<Record<PhysicalResourceKey, number>>,
    inTransitOut: {} as Partial<Record<PhysicalResourceKey, number>>,
    deficits: {} as Partial<Record<PhysicalResourceKey, number>>,
    unfulfilledOrders: {} as Partial<Record<PhysicalResourceKey, number>>,
    overflowBlocked: {} as Partial<Record<PhysicalResourceKey, number>>,
    overflowSold: {} as Partial<Record<PhysicalResourceKey, number>>,
    orders: [],
  };
}

export function getCityInboundInTransit(
  state: Pick<GameState, 'cargoShipments'>,
  cityId: string,
  sector?: 'public' | 'private'
): Partial<Record<PhysicalResourceKey, number>> {
  const map: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const s of state.cargoShipments ?? []) {
    if (s.targetCityId !== cityId) continue;
    if (sector && s.sector !== sector) continue;
    map[s.resource] = Number(((map[s.resource] ?? 0) + s.amount).toFixed(2));
  }
  return map;
}

export function getCityOutboundInTransit(
  state: Pick<GameState, 'cargoShipments'>,
  cityId: string,
  sector?: 'public' | 'private'
): Partial<Record<PhysicalResourceKey, number>> {
  const map: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const s of state.cargoShipments ?? []) {
    if (s.sourceCityId !== cityId) continue;
    if (sector && s.sector !== sector) continue;
    map[s.resource] = Number(((map[s.resource] ?? 0) + s.amount).toFixed(2));
  }
  return map;
}

export function canClaimOrControl(
  tile: HexTile,
  faction: number,
  _state: GameState
): boolean {
  return tile.owner === faction;
}

export function assignRegions(state: GameState): void {
  const citiesByFaction = new Map<number, typeof state.cities>();
  for (const city of state.cities) {
    const list = citiesByFaction.get(city.owner) ?? [];
    list.push(city);
    citiesByFaction.set(city.owner, list);
  }

  for (const tile of state.tiles) tile.regionCityId = null;

  // Each city controls a compact local economic region. Larger populations
  // receive more hexes, while unused faction territory remains outside any region.
  for (const [faction, cities] of citiesByFaction) {
    const ownedTiles = state.tiles
      .map((tile, index) => ({ tile, index }))
      .filter(({ tile }) => tile.owner === faction);
    const assigned = new Set<number>();
    const regionCounts = new Map<string, number>();
    const regionLimits = new Map<string, number>();
    for (const city of cities) {
      regionLimits.set(
        city.id,
        Math.max(10, Math.min(20, 10 + Math.floor((city.pop - 5000) / 1000)))
      );
    }

    // Keep every city hex inside its own region.
    for (const city of cities) {
      const cityTile = ownedTiles.find(({ tile }) => tile.x === city.x && tile.y === city.y);
      if (!cityTile) continue;
      cityTile.tile.regionCityId = city.id;
      assigned.add(cityTile.index);
      regionCounts.set(city.id, 1);
    }

    // Fill each region with the nearest still-unassigned hexes. Sorting all
    // city/hex pairs gives contested hexes to the closest city first.
    const candidates: { index: number; cityId: string; distance: number; capitalBias: number }[] = [];
    for (const { tile, index } of ownedTiles) {
      if (assigned.has(index)) continue;
      for (const city of cities) {
        candidates.push({
          index,
          cityId: city.id,
          distance: hexDistance(tile.x, tile.y, city.x, city.y, state.width),
          capitalBias: city.isCapital ? -0.15 : 0,
        });
      }
    }
    candidates.sort(
      (a, b) =>
        a.distance + a.capitalBias - (b.distance + b.capitalBias) ||
        a.index - b.index ||
        a.cityId.localeCompare(b.cityId)
    );

    for (const candidate of candidates) {
      if (assigned.has(candidate.index)) continue;
      const count = regionCounts.get(candidate.cityId) ?? 0;
      if (count >= (regionLimits.get(candidate.cityId) ?? 10)) continue;
      const tile = state.tiles[candidate.index];
      tile.regionCityId = candidate.cityId;
      assigned.add(candidate.index);
      regionCounts.set(candidate.cityId, count + 1);
    }
  }
}

export interface RegionTransfer {
  fromCityId: string | null;
  toCityId: string;
  tiles: Array<[number, number]>;
}

export interface RegionReassignResult {
  transfers: RegionTransfer[];
  warnings: string[];
}

function tileHasAnyInvestment(state: GameState, tile: HexTile, city: City): boolean {
  const key = hexKey(tile.x, tile.y);
  if (
    (state.assets ?? []).some(
      (a) => a.cityId === city.id && a.hexId === key && (a.units ?? 0) > 0
    )
  ) {
    return true;
  }
  if (tile.buildings.length > 0) return true;
  if (tile.buildingProjects.length > 0) return true;
  if (tile.roadProject) return true;
  if (tile.localStock) {
    for (const v of Object.values(tile.localStock)) {
      if ((v ?? 0) > 0.001) return true;
    }
  }
  if (state.cities.some((c) => c.x === tile.x && c.y === tile.y)) return true;
  if (state.villages.some((v) => v.x === tile.x && v.y === tile.y)) return true;
  return false;
}

/**
 * Tiles an existing city must never lose silently during region reassignment:
 * city center, 7-hex core, region tiles with investments, and a minCore top-up
 * from the city's old region.
 */
export function computeProtectedRegionTilesForCity(
  state: GameState,
  city: City
): Set<number> {
  const protectedSet = new Set<number>();
  const faction = city.owner;
  const width = state.width;
  const height = state.height;

  for (let i = 0; i < state.tiles.length; i++) {
    const tile = state.tiles[i];
    if (tile.owner !== faction) continue;
    const d = hexDistance(tile.x, tile.y, city.x, city.y, width);
    if (d <= 1) {
      protectedSet.add(i);
      continue;
    }
    if (tile.regionCityId === city.id && tileHasAnyInvestment(state, tile, city)) {
      protectedSet.add(i);
    }
  }

  // Guarantee a minimum protected core from the city's old region.
  const oldRegion = state.tiles
    .map((tile, index) => ({ tile, index }))
    .filter(({ tile }) => tile.owner === faction && tile.regionCityId === city.id);
  const minCore = Math.min(7, oldRegion.length);
  if (protectedSet.size < minCore) {
    const candidates = oldRegion
      .filter(({ index }) => !protectedSet.has(index))
      .sort(
        (a, b) =>
          hexDistance(a.tile.x, a.tile.y, city.x, city.y, width) -
            hexDistance(b.tile.x, b.tile.y, city.x, city.y, width) ||
          a.index - b.index
      );
    for (const { index } of candidates) {
      if (protectedSet.size >= minCore) break;
      protectedSet.add(index);
    }
  }
  void height;
  return protectedSet;
}

export function reassignRegionsWithProtection(
  state: GameState,
  newCityId: string,
  opts?: { preview?: boolean }
): RegionReassignResult {
  const newCity = state.cities.find((c) => c.id === newCityId);
  if (!newCity) return { transfers: [], warnings: ['Город для переразметки не найден'] };
  const faction = newCity.owner;
  const factionCities = state.cities.filter((c) => c.owner === faction);
  const width = state.width;
  const warnings: string[] = [];

  const oldRegionByIndex = new Map<number, string | null>();
  for (let i = 0; i < state.tiles.length; i++) {
    const tile = state.tiles[i];
    if (tile.owner === faction) oldRegionByIndex.set(i, tile.regionCityId ?? null);
  }

  // Snapshot protection before resetting regions.
  const protectedByTile = new Map<number, string>();
  for (const city of factionCities) {
    const set = computeProtectedRegionTilesForCity(state, city);
    for (const idx of set) {
      if (!protectedByTile.has(idx)) protectedByTile.set(idx, city.id);
    }
  }

  // Reset only this faction's tile regions.
  for (const tile of state.tiles) {
    if (tile.owner === faction) tile.regionCityId = null;
  }

  const regionCounts = new Map<string, number>();
  const regionLimits = new Map<string, number>();
  for (const city of factionCities) {
    regionLimits.set(
      city.id,
      Math.max(10, Math.min(20, 10 + Math.floor((city.pop - 5000) / 1000)))
    );
  }

  // Assign protected tiles to their owning city first (counts toward region limit).
  for (const [idx, cityId] of Array.from(protectedByTile.entries()).sort((a, b) => a[0] - b[0])) {
    const tile = state.tiles[idx];
    if (!tile || tile.owner !== faction) continue;
    tile.regionCityId = cityId;
    regionCounts.set(cityId, (regionCounts.get(cityId) ?? 0) + 1);
  }

  // Ensure city centers are always assigned to themselves.
  for (const city of factionCities) {
    const idx = city.y * width + city.x;
    const tile = state.tiles[idx];
    if (tile && tile.owner === faction && tile.regionCityId !== city.id) {
      if (tile.regionCityId) {
        const prev = regionCounts.get(tile.regionCityId) ?? 0;
        regionCounts.set(tile.regionCityId, Math.max(0, prev - 1));
      }
      tile.regionCityId = city.id;
      regionCounts.set(city.id, (regionCounts.get(city.id) ?? 0) + 1);
    }
  }

  const assigned = new Set<number>();
  for (let i = 0; i < state.tiles.length; i++) {
    if (state.tiles[i].owner === faction && state.tiles[i].regionCityId) assigned.add(i);
  }

  const candidates: { index: number; cityId: string; distance: number; capitalBias: number }[] = [];
  for (let index = 0; index < state.tiles.length; index++) {
    const tile = state.tiles[index];
    if (tile.owner !== faction || assigned.has(index)) continue;
    for (const city of factionCities) {
      candidates.push({
        index,
        cityId: city.id,
        distance: hexDistance(tile.x, tile.y, city.x, city.y, width),
        capitalBias: city.isCapital ? -0.15 : 0,
      });
    }
  }
  candidates.sort(
    (a, b) =>
      a.distance + a.capitalBias - (b.distance + b.capitalBias) ||
      a.index - b.index ||
      a.cityId.localeCompare(b.cityId)
  );
  for (const candidate of candidates) {
    if (assigned.has(candidate.index)) continue;
    const count = regionCounts.get(candidate.cityId) ?? 0;
    if (count >= (regionLimits.get(candidate.cityId) ?? 10)) continue;
    const tile = state.tiles[candidate.index];
    tile.regionCityId = candidate.cityId;
    assigned.add(candidate.index);
    regionCounts.set(candidate.cityId, count + 1);
  }

  // Build deterministic transfers diff for faction tiles.
  const oldRegionCounts = new Map<string, number>();
  const newRegionCounts = new Map<string, number>();
  const transfersMap = new Map<string, RegionTransfer>();
  const protectedLost = new Set<string>();
  for (let i = 0; i < state.tiles.length; i++) {
    const tile = state.tiles[i];
    if (tile.owner !== faction) continue;
    const oldId = oldRegionByIndex.get(i) ?? null;
    const newId = tile.regionCityId ?? null;
    if (oldId) oldRegionCounts.set(oldId, (oldRegionCounts.get(oldId) ?? 0) + 1);
    if (newId) newRegionCounts.set(newId, (newRegionCounts.get(newId) ?? 0) + 1);
    if (oldId !== newId) {
      const protectedOwner = protectedByTile.get(i);
      if (protectedOwner && protectedOwner !== newId) protectedLost.add(protectedOwner);
      if (newId) {
        const key = `${oldId ?? '∅'}→${newId}`;
        let group = transfersMap.get(key);
        if (!group) {
          group = { fromCityId: oldId, toCityId: newId, tiles: [] };
          transfersMap.set(key, group);
        }
        group.tiles.push([tile.x, tile.y]);
      } else if (oldId) {
        warnings.push(
          `Клетка (${tile.x}, ${tile.y}) вышла из региона ${oldId} без нового назначения`
        );
      }
    }
  }
  const transfers = Array.from(transfersMap.values()).sort((a, b) => {
    const fa = a.fromCityId ?? '';
    const fb = b.fromCityId ?? '';
    return fa.localeCompare(fb) || a.toCityId.localeCompare(b.toCityId);
  });
  for (const group of transfers) {
    const fromCity = group.fromCityId
      ? state.cities.find((c) => c.id === group.fromCityId)
      : null;
    if (fromCity && fromCity.id !== newCityId) {
      const coords = group.tiles
        .slice(0, 8)
        .map(([tx, ty]) => `(${tx},${ty})`)
        .join(', ');
      warnings.push(
        `${fromCity.name} теряет ${group.tiles.length} гекс. в пользу ${
          state.cities.find((c) => c.id === group.toCityId)?.name ?? group.toCityId
        }: ${coords}${group.tiles.length > 8 ? '…' : ''}`
      );
    }
  }
  for (const city of factionCities) {
    if (city.id === newCityId) continue;
    const oldCount = oldRegionCounts.get(city.id) ?? 0;
    const newCount = newRegionCounts.get(city.id) ?? 0;
    if (newCount < oldCount && oldCount > 0) {
      const lostPct = ((oldCount - newCount) / oldCount) * 100;
      if (lostPct > 50) {
        warnings.push(`${city.name}: потеряно более 50% региона (${oldCount}→${newCount})`);
      }
    }
    if (protectedLost.has(city.id)) {
      warnings.push(`${city.name}: защищённые клетки были переназначены (ошибка защиты)`);
    }
  }
  let informativeTransfers = 0;
  for (const [idx, oldId] of oldRegionByIndex.entries()) {
    const tile = state.tiles[idx];
    if (!tile || (tile.regionCityId ?? null) === oldId) continue;
    const hasRuins =
      tile.ruins &&
      (tile.ruins.maxTotal > 0 ||
        (tile.ruins.creditsCents ?? 0) > 0 ||
        (tile.ruins.credits ?? 0) > 0 ||
        (tile.ruins.steel ?? 0) > 0);
    if (hasRuins || isForestTile(tile) || tile.road > 0) informativeTransfers++;
  }
  if (informativeTransfers > 0) {
    warnings.push(
      `Передано клеток с руинами/лесом/дорогами: ${informativeTransfers}`
    );
  }
  void opts;
  return { transfers, warnings };
}

export function previewFoundCityRegions(
  state: GameState,
  faction: number,
  x: number,
  y: number,
  pop: number,
  opts?: { cityId?: string }
): {
  transfers: RegionTransfer[];
  warnings: string[];
  newCityRegionTiles: Array<[number, number]>;
} {
  const clone = structuredClone(state);
  const cityId = opts?.cityId ?? peekNextCityId(clone);
  const existing = clone.cities.find((c) => c.id === cityId);
  if (!existing) {
    const draft = createCityRecord({
      id: cityId,
      name: '',
      x,
      y,
      owner: faction,
      isCapital: false,
      pop,
    });
    clone.cities.push(draft);
  }
  const res = reassignRegionsWithProtection(clone, cityId, { preview: true });
  const newCityRegionTiles: Array<[number, number]> = [];
  for (const tile of clone.tiles) {
    if (tile.regionCityId === cityId) newCityRegionTiles.push([tile.x, tile.y]);
  }
  return {
    transfers: res.transfers,
    warnings: res.warnings,
    newCityRegionTiles,
  };
}

export function getUnitHeadcount(
  state: Pick<GameState, 'models'>,
  unit: Unit
): number {
  const model = getUnitModel(state, unit);
  return getPopulationForSize(model, unit.size);
}

export function reclaimTerritory(state: GameState): void {
  const { width, height, tiles, cities, units } = state;
  const cityAt = new Map<string, (typeof cities)[number]>();
  for (const c of cities) {
    cityAt.set(hexKey(c.x, c.y), c);
  }

  for (const c of cities) {
    if (c.owner < 0) continue;
    const cityTile = tiles[c.y * width + c.x];
    cityTile.owner = c.owner;
    const rad = 1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (hexDistance(c.x, c.y, x, y, width) <= rad) {
          const t = tiles[y * width + x];
          if (isTilePassable(t) && t.owner === -1) {
            t.owner = c.owner;
          }
        }
      }
    }
  }
  const capturingUnits: { unit: Unit; headcount: number }[] = [];
  for (const u of units) {
    if (isRaiderOwner(u.owner) || isNeutralMilitiaOwner(u.owner) || u.carriedBy !== null) continue;
    const hc = getUnitHeadcount(state, u);
    if (hc > 300) {
      capturingUnits.push({ unit: u, headcount: hc });
    }
  }

  if (capturingUnits.length > 0) {
    for (const t of tiles) {
      if (!isTilePassable(t)) continue;

      const influence = new Map<number, number>();
      const onTileWinnerCheck = new Set<number>();

      for (const { unit, headcount } of capturingUnits) {
        const d = hexDistance(unit.x, unit.y, t.x, t.y, width);
        if (d <= 1) {
          influence.set(unit.owner, (influence.get(unit.owner) ?? 0) + headcount);
          if (d === 0) onTileWinnerCheck.add(unit.owner);
        }
      }

      if (influence.size === 0) continue;

      const sorted = Array.from(influence.entries()).sort((a, b) => b[1] - a[1]);
      const [bestF, bestStr] = sorted[0];
      const secondStr = sorted.length > 1 ? sorted[1][1] : 0;

      if (secondStr > 0 && bestStr < secondStr * 1.5) {
        continue;
      }

      const cityHere = cityAt.get(hexKey(t.x, t.y));
      if (cityHere && cityHere.owner >= 0 && cityHere.owner !== bestF && !onTileWinnerCheck.has(bestF)) {
        continue;
      }

      if (t.owner !== bestF) {
        for (const b of t.buildings) b.demolishPending = false;
        t.owner = bestF;
      }
    }
  }

  const raiderUnits = units.filter(
    (u) => isRaiderOwner(u.owner) && u.carriedBy === null
  );
  if (raiderUnits.length > 0) {
    const neutralized = new Set<string>();
    const neutralizeTile = (tx: number, ty: number) => {
      if (tx < 0 || ty < 0 || tx >= width || ty >= height) return;
      const key = hexKey(tx, ty);
      if (neutralized.has(key)) return;
      neutralized.add(key);
      const t = tiles[ty * width + tx];
      if (!t || !isTilePassable(t)) return;
      if (cityAt.has(key)) return;
      if (t.owner !== -1) {
        for (const b of t.buildings) b.demolishPending = false;
        t.owner = -1;
      }
      t.regionCityId = null;
    };
    for (const u of raiderUnits) {
      neutralizeTile(u.x, u.y);
      for (const [nx, ny] of getNeighbors(u.x, u.y, width, height)) {
        neutralizeTile(nx, ny);
      }
    }
  }

  const ownersByTile = new Map<string, Map<number, number>>();
  for (const u of units) {
    if (isRaiderOwner(u.owner) || isNeutralMilitiaOwner(u.owner) || u.carriedBy !== null) continue;
    const key = hexKey(u.x, u.y);
    let owners = ownersByTile.get(key);
    if (!owners) {
      owners = new Map<number, number>();
      ownersByTile.set(key, owners);
    }
    const hc = getUnitHeadcount(state, u);
    owners.set(u.owner, (owners.get(u.owner) ?? 0) + hc);
  }
  for (const [key, owners] of ownersByTile) {
    const [tx, ty] = key.split(',').map(Number);
    const t = tiles[ty * width + tx];
    if (!t) continue;
    let winner = -1;
    let bestHc = -1;
    for (const [owner, hc] of owners) {
      if (hc > bestHc) {
        bestHc = hc;
        winner = owner;
      }
    }
    if (winner >= 0 && t.owner !== winner) {
      for (const b of t.buildings) b.demolishPending = false;
      t.owner = winner;
    }
  }

  // Projects on captured hexes become assets of the new territorial owner.
  // Rebind their logistics references and return old-faction shipments to their
  // source warehouses, so cargo cannot remain stranded on a project that changed hands.
  const allReclaimAssets = state.assets ?? [];
  const hasActiveOutpostAt = (t: HexTile) => {
    if (allReclaimAssets.length > 0) {
      const tk = hexKey(t.x, t.y);
      return allReclaimAssets.some((a) => a.hexId === tk && a.sector === 'outpost' && a.units > 0 && !a.paused && !a.autoPaused);
    }
    return t.buildings.some((b) => b.type === 'outpost' && getHexBuildingRate(b) > 0);
  };
  for (const t of tiles) {
    if (t.owner >= 0 && hasActiveOutpostAt(t)) {
      for (const [nx, ny] of getNeighbors(t.x, t.y, width, height)) {
        const nt = tiles[ny * width + nx];
        if (isTilePassable(nt) && nt.owner === -1) {
          nt.owner = t.owner;
        }
      }
    }
  }

  // Transfer any neutral city standing on a hex that now belongs to a faction.
  const capturedNeutralOwners = new Map<string, number>();
  for (const city of cities) {
    if (city.owner !== -1) continue;
    const cityTile = tiles[city.y * width + city.x];
    if (!cityTile || cityTile.owner < 0) continue;
    const newOwner = cityTile.owner;
    const captureInfluence = new Map<number, number>();
    for (const u of units) {
      if (u.carriedBy !== null || isRaiderOwner(u.owner)) continue;
      const hc = getUnitHeadcount(state, u);
      if (hc <= 300 || hexDistance(u.x, u.y, city.x, city.y, width) > 1) continue;
      captureInfluence.set(u.owner, (captureInfluence.get(u.owner) ?? 0) + hc);
    }
    if (captureInfluence.has(NEUTRAL_MILITIA_OWNER)) {
      const sortedInf = Array.from(captureInfluence.entries()).sort((a, b) => b[1] - a[1]);
      const [bestOwner, bestStr] = sortedInf[0] ?? [newOwner, 0];
      const secondStr = sortedInf[1]?.[1] ?? 0;
      if (bestOwner !== newOwner || (secondStr > 0 && bestStr < secondStr * 1.5)) {
        cityTile.owner = -1;
        continue;
      }
    }
    const disbandedMilitia = Math.max(0, city.neutralArmy?.personnel ?? 0);
    const militiaUnitId = city.neutralArmy?.unitId;
    if (militiaUnitId !== undefined) {
      state.units = state.units.filter((u) => u.id !== militiaUnitId);
    }
    city.neutralArmy = undefined;
    const targetAfterLoss = Math.min(city.pop, Math.max(500, Math.round(city.pop * 0.85)));
    applyCityPopDelta(city, targetAfterLoss - city.pop);
    if (disbandedMilitia > 0) {
      applyCityPopDelta(city, disbandedMilitia, 'workers');
    }
    city.owner = newOwner;
    city.pendingDemolishes = {};
    if (city.construction) {
      city.construction.supplyCityId = city.id;
    }
    if (state.assetConstructions?.length) {
      for (const c of state.assetConstructions) {
        if (c.cityId === city.id && c.origin === 'player' && c.faction !== newOwner) {
          c.status = 'paused';
          c.waitReason = 'captured';
        }
      }
    }
    city.policy = {
      ...city.policy,
      incomeTaxRate: 0,
      salesTaxRate: 0,
    };
    cityTile.road = Math.max(1, cityTile.road) as RoadTier;
    capturedNeutralOwners.set(city.id, newOwner);
    const ownerName = state.players[newOwner]?.name;
    if (ownerName) {
      state.log.push(`${ownerName} получил контроль над городом ${city.name}!`);
    }
  }
  if (capturedNeutralOwners.size > 0 && state.cargoShipments?.length) {
    for (const shipment of state.cargoShipments) {
      if (shipment.faction !== -1) continue;
      const targetNewOwner = capturedNeutralOwners.get(shipment.targetCityId);
      const sourceNewOwner = capturedNeutralOwners.get(shipment.sourceCityId);
      if (targetNewOwner !== undefined && (sourceNewOwner === undefined || sourceNewOwner === targetNewOwner)) {
        shipment.faction = targetNewOwner;
      }
    }
  }

  const cityIdsByOwner = new Map<number, Set<string>>();
  for (const city of cities) {
    const ids = cityIdsByOwner.get(city.owner) ?? new Set<string>();
    ids.add(city.id);
    cityIdsByOwner.set(city.owner, ids);
  }
  const transferredProjects = new Map<string, { oldFaction: number; newFaction: number }>();
  for (const t of tiles) {
    if (t.owner < 0) continue;
    const ownerCityIds = cityIdsByOwner.get(t.owner) ?? new Set<string>();
    const isValidSupplyCity = (cityId?: string) => Boolean(cityId && ownerCityIds.has(cityId));
    const reassignProject = (project: HexConstructionProject) => {
      if (project.faction !== t.owner) {
        transferredProjects.set(project.id, {
          oldFaction: project.faction,
          newFaction: t.owner,
        });
        project.faction = t.owner;
      }
      if (!isValidSupplyCity(project.supplyCityId)) project.supplyCityId = undefined;
      if (project.regionCityId && !isValidSupplyCity(project.regionCityId)) {
        project.regionCityId = undefined;
      }
    };
    for (const project of t.buildingProjects) reassignProject(project);
    if (t.roadProject) reassignProject(t.roadProject);
  }
  if (transferredProjects.size > 0 && state.cargoShipments?.length) {
    state.cargoShipments = state.cargoShipments.filter((shipment) => {
      const transfer = shipment.targetProjectId
        ? transferredProjects.get(shipment.targetProjectId)
        : undefined;
      if (!transfer || shipment.faction !== transfer.oldFaction) return true;
      refundAndCancelCargoShipment(state, shipment);
      return false;
    });
  }

  assignRegions(state);
}

export type { AutoRoadPlan } from './roadNetwork';
export { findRoadConnectionPlan, findAutoRoadPlan, computeRoadNetworkHexSet, isSiteRoadReachable } from './roadNetwork';

export function extractPhysicalCostMap(cost: ResourceCost): Partial<Record<PhysicalResourceKey, number>> {
  const res: Partial<Record<PhysicalResourceKey, number>> = {};
  if (cost.raw) {
    for (const r of RAW_RESOURCE_LIST) {
      const v = cost.raw[r] ?? 0;
      if (v > 0) res[r] = v;
    }
  }
  if (cost.derived) {
    for (const d of PHYSICAL_DERIVED_LIST) {
      const v = cost.derived[d] ?? 0;
      if (v > 0) res[d] = v;
    }
  }
  return res;
}

export function runAutomaticCityOrders(
  state: GameState,
  faction: number,
  cityCons: Map<string, { pub: Partial<Record<PhysicalResourceKey, number>>; priv: Partial<Record<PhysicalResourceKey, number>> }>,
  cityDeficits: Map<string, Partial<Record<PhysicalResourceKey, number>>>
): void {
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  if (ownedCities.length === 0) return;

  for (const c of ownedCities) {
    ensureCityStocks(c);
    if (!c.logisticsStats) c.logisticsStats = createEmptyCityLogisticsStats(state, c);
    c.logisticsStats.orders = [];
    c.logisticsStats.unfulfilledOrders = {};
  }

  // Update rolling average consumption for each city
  for (const c of ownedCities) {
    const cons = cityCons.get(c.id);
    if (!c.avgConsumption) c.avgConsumption = {};
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      const curTurn = (cons?.pub[r] ?? 0) + (cons?.priv[r] ?? 0);
      const prev = c.avgConsumption[r] ?? curTurn;
      c.avgConsumption[r] = Number((prev * 0.6 + curTurn * 0.4).toFixed(2));
    }
  }

  // Collect all desired orders across cities, sorted by priority (critical first)
  interface PendingOrder {
    targetCity: City;
    sector: 'public' | 'private';
    resource: PhysicalResourceKey;
    needed: number;
    priority: OrderPriority;
    reason: 'reserve' | 'construction' | 'military';
    projectId?: string;
    targetX: number;
    targetY: number;
  }
  const orders: PendingOrder[] = [];

  // A. Construction project missing materials (high urgency in target city)
  for (const c of ownedCities) {
    const cp = c.construction;
    if (cp && cp.requiredMaterials) {
      const sector: 'public' | 'private' = cp.fundedByPrivate ? 'private' : 'public';
      const inTransitProj = (state.cargoShipments ?? [])
        .filter((s) => s.faction === faction && s.purpose === 'construction' && s.targetCityId === c.id && s.targetProjectId === cp.id)
        .reduce<Partial<Record<PhysicalResourceKey, number>>>((acc, s) => {
          acc[s.resource] = (acc[s.resource] ?? 0) + s.amount;
          return acc;
        }, {});
      for (const r of PHYSICAL_RESOURCE_KEYS) {
        const req = cp.requiredMaterials[r] ?? 0;
        const res = cp.reservedMaterials?.[r] ?? 0;
        const inTr = inTransitProj[r] ?? 0;
        const missing = Math.max(0, req - res - inTr);
        if (missing > 0.1) {
          orders.push({
            targetCity: c,
            sector,
            resource: r,
            needed: Number(missing.toFixed(2)),
            priority: CRITICAL_RESOURCES.has(r) ? 'critical' : 'normal',
            reason: 'construction',
            projectId: cp.id,
            targetX: c.x,
            targetY: c.y,
          });
        }
      }
    }
  }

  for (const t of state.tiles) {
    if (t.owner !== faction) continue;
    const regionCity = ownedCities.find((c) => c.id === t.regionCityId) ?? ownedCities[0];
    const projects = [...t.buildingProjects, ...(t.roadProject ? [t.roadProject] : [])];
    for (const p of projects) {
      if (!p.requiredMaterials) continue;
      const sector: 'public' | 'private' = p.ownership === 'private' ? 'private' : 'public';
      const inTransitProj = (state.cargoShipments ?? [])
        .filter((s) => s.faction === faction && s.purpose === 'construction' && s.targetProjectId === p.id)
        .reduce<Partial<Record<PhysicalResourceKey, number>>>((acc, s) => {
          acc[s.resource] = (acc[s.resource] ?? 0) + s.amount;
          return acc;
        }, {});
      for (const r of PHYSICAL_RESOURCE_KEYS) {
        const req = p.requiredMaterials[r] ?? 0;
        const res = p.reservedMaterials?.[r] ?? 0;
        const inTr = inTransitProj[r] ?? 0;
        const missing = Math.max(0, req - res - inTr);
        if (missing > 0.1) {
          orders.push({
            targetCity: regionCity,
            sector,
            resource: r,
            needed: Number(missing.toFixed(2)),
            priority: CRITICAL_RESOURCES.has(r) ? 'critical' : 'normal',
            reason: 'construction',
            projectId: p.id,
            targetX: t.x,
            targetY: t.y,
          });
        }
      }
    }
  }

  const autoProcure = state.autoProcurePrivate?.[faction] ?? true;

  // B. Reserve replenishment orders per city & sector (independent cap per resource)
  for (const c of ownedCities) {
    const cfg = c.autoOrderConfig ?? { enabled: true, criticalTurns: 3, normalTurns: 2 };
    if (!cfg.enabled) continue;

    const inboundPub = getCityInboundInTransit(state, c.id, 'public');
    const inboundPriv = getCityInboundInTransit(state, c.id, 'private');
    const pubCap = getCityPublicCapacity(state, c);
    const privCap = getCityPrivateCapacity(c);

    const cons = cityCons.get(c.id);
    const defMap = cityDeficits.get(c.id);

    for (const sector of ['public', 'private'] as const) {
      const inbound = sector === 'public' ? inboundPub : inboundPriv;
      const cap = sector === 'public' ? pubCap : privCap;

      for (const r of PHYSICAL_RESOURCE_KEYS) {
        const isCrit = CRITICAL_RESOURCES.has(r);
        const includePrivFallbackDeficit =
          sector === 'private' && !autoProcure && (r === 'food' || r === 'water');
        const turnCons =
          (sector === 'public' ? cons?.pub[r] ?? 0 : cons?.priv[r] ?? 0) +
          (sector === 'public' || includePrivFallbackDeficit ? defMap?.[r] ?? 0 : 0);
        if (turnCons <= 0.05) continue;

        const targetTurns = isCrit ? cfg.criticalTurns : cfg.normalTurns;
        const targetStock = turnCons * targetTurns;
        const current = getWarehouseTotal(c, r, sector === 'public' ? 'state' : 'privateTotal');
        const inWay = inbound[r] ?? 0;
        const spaceLeft = Math.max(0, cap - current - inWay);
        if (spaceLeft <= 0.5) continue;

        // If stock + inbound already >= target, do NOT order
        const missing = Math.max(0, targetStock - current - inWay);
        if (missing <= 0.5) continue;

        const capped = Math.min(missing, spaceLeft);
        if (capped <= 0.5) continue;

        orders.push({
          targetCity: c,
          sector,
          resource: r,
          needed: Number(capped.toFixed(2)),
          priority: isCrit ? 'critical' : 'normal',
          reason: 'reserve',
          targetX: c.x,
          targetY: c.y,
        });
      }
    }
  }

  // Sort: critical first, then construction before reserve, then larger shortage
  orders.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority === 'critical' ? -1 : 1;
    if (a.reason !== b.reason) return a.reason === 'construction' ? -1 : 1;
    return b.needed - a.needed;
  });

  // Match each order against surplus in other connected cities
  for (const ord of orders) {
    let stillNeeded = ord.needed;
    let fulfilled = 0;

    // Candidate supplier cities sorted by nearest travel time & largest surplus
    const candidates: { city: City; surplus: number; route: LogisticsRouteResult }[] = [];
    for (const src of ownedCities) {
      if (src.id === ord.targetCity.id && ord.reason !== 'construction') continue;
      if (src.id === ord.targetCity.id && ord.reason !== 'construction' && ord.targetX === src.x && ord.targetY === src.y) continue;
      const avail = getWarehouseTotal(src, ord.resource, ord.sector === 'public' ? 'state' : 'privateTotal');
      // Keep safety buffer on source city (2 turns consumption or min 10 for normal city)
      const srcCons =
        (ord.sector === 'public'
          ? cityCons.get(src.id)?.pub[ord.resource] ?? 0
          : cityCons.get(src.id)?.priv[ord.resource] ?? 0);
      const reserveBuffer = Math.max(srcCons * 2, ord.priority === 'critical' ? 12 : 5);
      const surplus = Math.max(0, avail - reserveBuffer);
      if (surplus <= 0.5) continue;

      const route = findLogisticsRoute(
        state,
        [src.x, src.y],
        [ord.targetX, ord.targetY],
        faction
      );
      if (!route) continue;
      candidates.push({ city: src, surplus, route });
    }

    const basePrice = getResourceMarketPrice(getPhysicalResourceCategory(ord.resource), ord.resource);
    const travelPenaltyPerTurn = basePrice * 0.05;
    if (ord.sector === 'private') {
      candidates.sort((a, b) => {
        const pa = getCityPhysicalMarketPrice(a.city, ord.resource) + a.route.turns * travelPenaltyPerTurn;
        const pb = getCityPhysicalMarketPrice(b.city, ord.resource) + b.route.turns * travelPenaltyPerTurn;
        return pa - pb || a.route.turns - b.route.turns || b.surplus - a.surplus;
      });
    } else {
      candidates.sort((a, b) => a.route.turns - b.route.turns || b.surplus - a.surplus);
    }

    for (const cand of candidates) {
      if (stillNeeded <= 0.1) break;
      const sendAmt = Math.min(stillNeeded, cand.surplus);
      if (sendAmt <= 0.1) continue;

      if (cand.city.id === ord.targetCity.id && ord.reason === 'construction' && cand.route.turns === 0) {
        const localAmount = Math.min(stillNeeded, sendAmt);
        if (localAmount > 0.01 && ord.projectId) {
          const tile = state.tiles[ord.targetY * state.width + ord.targetX];
          const project = tile ? tile.buildingProjects.find((p) => p.id === ord.projectId) ?? (tile.roadProject?.id === ord.projectId ? tile.roadProject : undefined) : undefined;
          const cityProject = cand.city.construction?.id === ord.projectId ? cand.city.construction : undefined;
          const target = project ?? cityProject;
          if (target) {
            ensureCityWarehouse(cand.city);
            let remainingUnits = toStockUnits(localAmount);
            let takenUnits = 0;
            if (ord.sector === 'public') {
              const avail = getWarehouseQty(cand.city, ord.resource, 'state');
              const take = Math.min(avail, remainingUnits);
              if (take > 0) {
                consumeStock(state, cand.city, 'state', ord.resource, take, `project_reserve_local:${ord.projectId}`);
                takenUnits += take;
                remainingUnits -= take;
              }
            } else {
              for (const key of PRIVATE_OWNER_ORDER) {
                if (remainingUnits <= 0) break;
                if (!getLiveOwnerKeys(cand.city, { includeState: false, state }).includes(key)) continue;
                const avail = getWarehouseQty(cand.city, ord.resource, key);
                const take = Math.min(avail, remainingUnits);
                if (take <= 0) continue;
                consumeStock(state, cand.city, key, ord.resource, take, `project_reserve_local:${ord.projectId}:${key}`);
                takenUnits += take;
                remainingUnits -= take;
              }
            }
            const localTaken = fromStockUnits(takenUnits);
            if (localTaken > 0.01) {
              if (!target.reservedMaterials) target.reservedMaterials = {};
              if (!target.deliveredMaterials) target.deliveredMaterials = {};
              target.reservedMaterials[ord.resource] = Number(((target.reservedMaterials[ord.resource] ?? 0) + localTaken).toFixed(2));
              target.deliveredMaterials[ord.resource] = Number(((target.deliveredMaterials[ord.resource] ?? 0) + localTaken).toFixed(2));
              if ('materialsTotal' in target && target.materialsTotal !== undefined) target.materialsDelivered = Math.min(target.materialsTotal, Number(Object.values(target.deliveredMaterials).reduce((sum, v) => sum + (v ?? 0), 0).toFixed(2)));
              stillNeeded = Math.max(0, stillNeeded - localTaken);
              fulfilled += localTaken;
            }
          }
        }
        continue;
      }

      // For private inter-city trade, buyer regionalPool prepays seller regionalPool at source city's local price (strict credit conservation!)
      let unitPrice: number | undefined;
      let prepaidCredits: number | undefined;
      let actualAmt = sendAmt;
      const isPrivateInterCityTrade = ord.sector === 'private' && cand.city.id !== ord.targetCity.id;
      const targetLivePrivate = getLiveOwnerKeys(ord.targetCity, { includeState: false, state }).filter(
        (k): k is Exclude<OwnerKey, 'state'> => k !== 'state'
      );
      const targetPrivateTotalCents = targetLivePrivate.reduce(
        (sum, k) => sum + Math.max(0, Math.trunc(getWalletBalanceCents(state, { kind: 'investPool', cityId: ord.targetCity.id, classKey: k }))),
        0
      );
      if (isPrivateInterCityTrade) {
        const priceCents = getCityMarketPriceCents(cand.city, ord.resource);
        const maxAffordableUnits = maxAffordableStockUnits(targetPrivateTotalCents, priceCents);
        actualAmt = Math.min(actualAmt, fromStockUnits(maxAffordableUnits));
        if (actualAmt <= 0.1) continue;
        unitPrice = fromCents(priceCents);
      }

      const shipped = dispatchCargoShipment(state, {
        faction,
        sector: ord.sector,
        sourceSector: ord.sector,
        purpose: ord.reason === 'construction' ? 'construction' : 'city_order',
        sourceCity: cand.city,
        targetCityId: ord.targetCity.id,
        targetX: ord.targetX,
        targetY: ord.targetY,
        targetProjectId: ord.projectId,
        resource: ord.resource,
        amount: actualAmt,
        routeInfo: cand.route,
        unitPriceCredits: unitPrice,
        prepaidCredits,
      });
      if (shipped) {
        if (isPrivateInterCityTrade && unitPrice !== undefined) {
          const priceCents = toCents(unitPrice);
          const requiredCents = calcCostCents(toStockUnits(shipped.amount), priceCents);
          const sellerOwner = shipped.sourceOwnerKey ?? resolveShipmentOwnerKey(state, cand.city, shipped);
          const sellerWallet = getOwnerRevenueWallet(cand.city, sellerOwner);
          const prepaidByOwner: Partial<Record<OwnerKey, number>> = {};
          let paidTotal = 0;
          let remainingCents = requiredCents;
          if (sellerWallet) {
            for (const payerKey of targetLivePrivate) {
              if (remainingCents <= 0) break;
              const payerWallet: WalletRef = { kind: 'investPool', cityId: ord.targetCity.id, classKey: payerKey };
              const avail = Math.max(0, Math.trunc(getWalletBalanceCents(state, payerWallet)));
              const ask = Math.min(remainingCents, avail);
              if (ask <= 0) continue;
              let paid = 0;
              if (walletRefKey(payerWallet) === walletRefKey(sellerWallet)) {
                paid = ask;
              } else {
                paid = transfer(state, payerWallet, sellerWallet, ask, 'intercity_private_trade', {
                  capToAvailable: true,
                  ledger: state.lastTransferLedger,
                });
              }
              if (paid > 0) {
                paidTotal += paid;
                remainingCents -= paid;
                prepaidByOwner[payerKey] = (prepaidByOwner[payerKey] ?? 0) + fromCents(paid);
                shipped.payerOwnerKey = shipped.payerOwnerKey ?? payerKey;
              }
            }
          }
          shipped.prepaidCredits = fromCents(paidTotal);
          shipped.prepaidByOwner = prepaidByOwner;
          const pay = shipped.prepaidCredits;
          recordCityMarketTrade(cand.city, ord.resource, 'private', 'sell', shipped.amount, pay);
          recordCityMarketTrade(ord.targetCity, ord.resource, 'private', 'buy', shipped.amount, pay);
        }
        stillNeeded = Math.max(0, stillNeeded - shipped.amount);
        fulfilled += shipped.amount;
        if (!cand.city.logisticsStats) {
          cand.city.logisticsStats = createEmptyCityLogisticsStats(state, cand.city);
        }
        cand.city.logisticsStats.exports[ord.resource] = Number(
          ((cand.city.logisticsStats.exports[ord.resource] ?? 0) + shipped.amount).toFixed(2)
        );
      }
    }

    // Fallback B2G procurement across connected cities for unmet public orders (e.g. private farms feeding regional cities)
    if (ord.sector === 'public' && stillNeeded > 0.1 && autoProcure) {
      const privCandidates: { city: City; surplus: number; route: LogisticsRouteResult; priceCents: number }[] = [];
      for (const src of ownedCities) {
        if (src.id === ord.targetCity.id && ord.reason !== 'construction') continue;
        if (src.id === ord.targetCity.id && ord.targetX === src.x && ord.targetY === src.y) continue;
        const avail = getWarehouseTotal(src, ord.resource, 'privateTotal');
        const privCons = cityCons.get(src.id)?.priv[ord.resource] ?? 0;
        const reserveBuffer = src.id === ord.targetCity.id ? 0 : Math.max(privCons * 2, ord.priority === 'critical' ? 12 : 5);
        const surplus = Math.max(0, avail - reserveBuffer);
        if (surplus <= 0.5) continue;

        const route = findLogisticsRoute(state, [src.x, src.y], [ord.targetX, ord.targetY], faction);
        if (!route) continue;
        privCandidates.push({
          city: src,
          surplus,
          route,
          priceCents: getCityMarketPriceCents(src, ord.resource),
        });
      }
      privCandidates.sort((a, b) => {
        const pa = a.priceCents + a.route.turns * travelPenaltyPerTurn * 100;
        const pb = b.priceCents + b.route.turns * travelPenaltyPerTurn * 100;
        return pa - pb || a.route.turns - b.route.turns || b.surplus - a.surplus;
      });

      const stateWallet: WalletRef = { kind: 'state', faction };
      for (const cand of privCandidates) {
        if (stillNeeded <= 0.1) break;
        const priceCents = cand.priceCents;
        const treasuryCents = Math.max(0, getWalletBalanceCents(state, stateWallet));
        const maxAffordUnits = maxAffordableStockUnits(treasuryCents, priceCents);
        const sendAmt = Math.min(stillNeeded, cand.surplus, fromStockUnits(maxAffordUnits));
        if (sendAmt <= 0.1) continue;

        const shipped = dispatchCargoShipment(state, {
          faction,
          sector: 'public',
          sourceSector: 'private',
          purpose: ord.reason === 'construction' ? 'construction' : 'city_order',
          sourceCity: cand.city,
          targetCityId: ord.targetCity.id,
          targetX: ord.targetX,
          targetY: ord.targetY,
          targetProjectId: ord.projectId,
          resource: ord.resource,
          amount: sendAmt,
          routeInfo: cand.route,
          unitPriceCredits: fromCents(priceCents),
          payerOwnerKey: 'state',
        });
        if (shipped) {
          const sellerOwner = shipped.sourceOwnerKey ?? resolveShipmentOwnerKey(state, cand.city, shipped);
          const sellerWallet: WalletRef | null =
            sellerOwner === 'state'
              ? (cand.city.owner >= 0 ? { kind: 'state', faction: cand.city.owner } : null)
              : { kind: 'investPool', cityId: cand.city.id, classKey: sellerOwner };
          const requiredCents = calcCostCents(toStockUnits(shipped.amount), priceCents);
          let paidCents = 0;
          if (sellerWallet && walletRefKey(stateWallet) === walletRefKey(sellerWallet)) {
            paidCents = requiredCents;
          } else if (sellerWallet) {
            paidCents = transfer(
              state,
              stateWallet,
              sellerWallet,
              requiredCents,
              'intercity_b2g_trade',
              { capToAvailable: true, ledger: state.lastTransferLedger }
            );
          }
          const pay = fromCents(paidCents);
          shipped.prepaidCredits = pay;
          recordCityMarketTrade(cand.city, ord.resource, 'private', 'sell', shipped.amount, pay);
          recordCityMarketTrade(ord.targetCity, ord.resource, 'public', 'buy', shipped.amount, pay);
          stillNeeded = Math.max(0, stillNeeded - shipped.amount);
          fulfilled += shipped.amount;
          if (!cand.city.logisticsStats) {
            cand.city.logisticsStats = createEmptyCityLogisticsStats(state, cand.city);
          }
          cand.city.logisticsStats.exports[ord.resource] = Number(
            ((cand.city.logisticsStats.exports[ord.resource] ?? 0) + shipped.amount).toFixed(2)
          );
        }
      }
    }

    const stats = ord.targetCity.logisticsStats!;
    if (stillNeeded > 0.1) {
      stats.unfulfilledOrders[ord.resource] = Number(
        ((stats.unfulfilledOrders[ord.resource] ?? 0) + stillNeeded).toFixed(2)
      );
    }
    stats.orders.push({
      id: `ord-${ord.targetCity.id}-${ord.sector}-${ord.resource}-${stats.orders.length}`,
      sector: ord.sector,
      category: getPhysicalResourceCategory(ord.resource),
      resource: ord.resource,
      needed: Number(ord.needed.toFixed(1)),
      fulfilled: Number(fulfilled.toFixed(1)),
      unfulfilled: Number(stillNeeded.toFixed(1)),
      priority: ord.priority,
      reason: ord.reason,
    });
  }

  for (const c of ownedCities) {
    if (!c.logisticsStats) c.logisticsStats = createEmptyCityLogisticsStats(state, c);
    c.logisticsStats.inTransitIn = getCityInboundInTransit(state, c.id);
    c.logisticsStats.inTransitOut = getCityOutboundInTransit(state, c.id);
    c.logisticsStats.publicUsed = getWarehouseMaxPhysicalEntry(c, 'state');
    c.logisticsStats.publicCap = getCityPublicCapacity(state, c);
    c.logisticsStats.privateUsed = getWarehouseMaxPhysicalEntry(c, 'privateTotal');
    c.logisticsStats.privateCap = getCityPrivateCapacity(c);
  }
}

export function formatOrderPriorityHint(r: PhysicalResourceKey): string {
  return `${getPhysicalResourceShort(r)} (${CRITICAL_RESOURCES.has(r) ? 'крит.' : 'обычн.'})`;
}
