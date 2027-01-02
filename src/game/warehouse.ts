import {
  COTTAGE_FRESH_ASSET_PREFIX,
  PHYSICAL_DERIVED_LIST,
  PHYSICAL_RESOURCE_KEYS,
  RAW_RESOURCE_LIST,
  isRawResourceKey,
  makeEmptyStockpile,
} from './constants';
import {
  fromCents,
  getOwnershipShares,
  getWalletBalanceCents,
  splitProportionalCents,
  transfer,
  walletRefKey,
  type WalletRef,
} from './money';
import type {
  City,
  EquityMap,
  FactionStockpile,
  GameState,
  MoneyTransferRecord,
  OwnerKey,
  PhysicalResourceKey,
  SocialClassKey,
  StockTransferRecord,
  WarehouseMap,
} from './types';
import { OWNER_KEYS, SOCIAL_CLASS_KEYS } from './types';

/** Hundredths of a resource unit. All stored quantities are integer stock units. */
export const STOCK_SCALE = 100;

/** Fixed deterministic owner ordering for allocations, tie-breaks and sales. */
export const OWNER_STOCK_ORDER: readonly OwnerKey[] = ['state', 'workers', 'specialists', 'elites'];
export const PRIVATE_OWNER_ORDER: readonly SocialClassKey[] = SOCIAL_CLASS_KEYS;

export function toStockUnits(qty: number): number {
  if (!Number.isFinite(qty)) return 0;
  return Math.max(0, Math.round(qty * STOCK_SCALE));
}

export function fromStockUnits(units: number): number {
  if (!Number.isFinite(units)) return 0;
  return Math.max(0, Math.trunc(units)) / STOCK_SCALE;
}

function makeEmptyOwnerAmounts(): Record<OwnerKey, number> {
  return { state: 0, workers: 0, specialists: 0, elites: 0 };
}

export function makeEmptyWarehouse(): WarehouseMap {
  const out = {} as WarehouseMap;
  for (const r of PHYSICAL_RESOURCE_KEYS) {
    out[r] = makeEmptyOwnerAmounts();
  }
  return out;
}

export function cloneWarehouse(warehouse?: Partial<WarehouseMap> | null): WarehouseMap {
  const out = makeEmptyWarehouse();
  if (!warehouse) return out;
  for (const r of PHYSICAL_RESOURCE_KEYS) {
    const src = warehouse[r];
    if (!src) continue;
    for (const k of OWNER_KEYS) {
      const v = Math.trunc(src[k] ?? 0);
      out[r][k] = Math.max(0, Number.isFinite(v) ? v : 0);
    }
  }
  return out;
}

export function ensureCityWarehouse(city: City): WarehouseMap {
  if (!city.warehouse || typeof city.warehouse !== 'object') {
    city.warehouse = makeEmptyWarehouse();
  } else {
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      if (!city.warehouse[r]) city.warehouse[r] = makeEmptyOwnerAmounts();
      for (const k of OWNER_KEYS) {
        const v = Math.trunc(city.warehouse[r][k] ?? 0);
        city.warehouse[r][k] = Math.max(0, Number.isFinite(v) ? v : 0);
      }
    }
  }
  return city.warehouse;
}

/** Integer stock units for (city, resource, ownerKey). */
export function getWarehouseQty(city: City, resource: PhysicalResourceKey, ownerKey: OwnerKey): number {
  return Math.max(0, Math.trunc(city.warehouse?.[resource]?.[ownerKey] ?? 0));
}

export function setWarehouseQty(
  city: City,
  resource: PhysicalResourceKey,
  ownerKey: OwnerKey,
  units: number
): number {
  const wh = ensureCityWarehouse(city);
  const next = Math.max(0, Math.trunc(Number.isFinite(units) ? units : 0));
  wh[resource][ownerKey] = next;
  return next;
}

export function addWarehouseQty(
  city: City,
  resource: PhysicalResourceKey,
  ownerKey: OwnerKey,
  deltaUnits: number
): number {
  const wh = ensureCityWarehouse(city);
  const cur = Math.max(0, Math.trunc(wh[resource][ownerKey] ?? 0));
  const next = Math.max(0, cur + Math.trunc(Number.isFinite(deltaUnits) ? deltaUnits : 0));
  wh[resource][ownerKey] = next;
  return next;
}

export type StockViewMode = 'state' | 'privateTotal' | 'total';

export function getWarehouseTotalUnits(
  city: City,
  resource: PhysicalResourceKey,
  mode: StockViewMode
): number {
  const rec = city.warehouse?.[resource];
  if (!rec) return 0;
  if (mode === 'state') return Math.max(0, Math.trunc(rec.state ?? 0));
  if (mode === 'privateTotal') {
    return (
      Math.max(0, Math.trunc(rec.workers ?? 0)) +
      Math.max(0, Math.trunc(rec.specialists ?? 0)) +
      Math.max(0, Math.trunc(rec.elites ?? 0))
    );
  }
  return (
    Math.max(0, Math.trunc(rec.state ?? 0)) +
    Math.max(0, Math.trunc(rec.workers ?? 0)) +
    Math.max(0, Math.trunc(rec.specialists ?? 0)) +
    Math.max(0, Math.trunc(rec.elites ?? 0))
  );
}

/** Display-unit aggregate for a resource. */
export function getWarehouseTotal(
  city: City,
  resource: PhysicalResourceKey,
  mode: StockViewMode = 'total'
): number {
  return fromStockUnits(getWarehouseTotalUnits(city, resource, mode));
}

export function getWarehousePhysicalTotal(
  city: City,
  mode: StockViewMode = 'total'
): number {
  let total = 0;
  for (const r of PHYSICAL_RESOURCE_KEYS) {
    total += getWarehouseTotalUnits(city, r, mode);
  }
  return fromStockUnits(total);
}

/** Largest single-resource warehouse usage in display units for capacity bars. */
export function getWarehouseMaxEntry(city: City, mode: StockViewMode = 'total'): number {
  return getWarehousePeakEntry(city, mode).amount;
}

/** Resource and display amount of the peak warehouse slot for capacity bars/tooltips. */
export function getWarehousePeakEntry(
  city: City,
  mode: StockViewMode = 'total'
): { resource: PhysicalResourceKey; amount: number } {
  let resource: PhysicalResourceKey = PHYSICAL_RESOURCE_KEYS[0];
  let amount = 0;
  for (const r of PHYSICAL_RESOURCE_KEYS) {
    const v = getWarehouseTotal(city, r, mode);
    if (v > amount) {
      amount = v;
      resource = r;
    }
  }
  return { resource, amount };
}

/**
 * Read-only FactionStockpile-shaped view (display units) over the canonical warehouse.
 * `credits` is never stored in the warehouse; pass `treasuryCents` to populate it for UI.
 */
export function getStockView(
  city: City,
  mode: StockViewMode,
  opts?: { treasuryCents?: number }
): FactionStockpile {
  const out = makeEmptyStockpile();
  for (const r of RAW_RESOURCE_LIST) {
    out.raw[r] = getWarehouseTotal(city, r, mode);
  }
  for (const d of PHYSICAL_DERIVED_LIST) {
    out.derived[d] = getWarehouseTotal(city, d, mode);
  }
  if (opts?.treasuryCents !== undefined && mode !== 'privateTotal') {
    out.derived.credits = fromCents(opts.treasuryCents);
  }
  return out;
}

/** Raw (integer unit) keyed snapshot for a resource. */
export function getWarehouseResourceUnits(
  city: City,
  resource: PhysicalResourceKey
): Record<OwnerKey, number> {
  const rec = city.warehouse?.[resource];
  return {
    state: Math.max(0, Math.trunc(rec?.state ?? 0)),
    workers: Math.max(0, Math.trunc(rec?.workers ?? 0)),
    specialists: Math.max(0, Math.trunc(rec?.specialists ?? 0)),
    elites: Math.max(0, Math.trunc(rec?.elites ?? 0)),
  };
}

/** True when the class exists in the city and holds at least one visible economic stake. */
export function isClassLive(
  city: City,
  classKey: Exclude<OwnerKey, 'state'>,
  state?: Pick<GameState, 'assets'>
): boolean {
  const cls = city.classes?.[classKey];
  if (!cls) return false;
  if ((cls.pop ?? 0) > 0) return true;
  if ((cls.walletCents ?? 0) > 0) return true;
  if ((cls.investPoolCents ?? 0) > 0) return true;
  for (const r of PHYSICAL_RESOURCE_KEYS) {
    if (getWarehouseQty(city, r, classKey) > 0) return true;
  }
  if (state) {
    for (const a of state.assets ?? []) {
      if (a.cityId !== city.id) continue;
      if ((a.equityCents?.[classKey] ?? 0) > 0) return true;
    }
  }
  return false;
}

export function getLiveOwnerKeys(
  city: City,
  opts?: { includeState?: boolean; state?: Pick<GameState, 'assets'> }
): OwnerKey[] {
  const includeState = opts?.includeState !== false;
  const out: OwnerKey[] = [];
  if (includeState && city.owner >= 0) out.push('state');
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    if (isClassLive(city, ck, opts?.state)) out.push(ck);
  }
  return out;
}

/**
 * Deterministic integer split of `totalUnits` over `order` keys by `weights`.
 * Floor shares; remainder goes to the largest weight (tie-break by `order`).
 * When weights sum to zero, falls back to `fallbackOrder` (or `order`) equally.
 */
export function splitStockUnits(
  totalUnits: number,
  weights: Partial<Record<OwnerKey, number>>,
  order: readonly OwnerKey[],
  fallbackOrder?: readonly OwnerKey[]
): Record<OwnerKey, number> {
  const out = makeEmptyOwnerAmounts();
  const total = Math.max(0, Math.trunc(Number.isFinite(totalUnits) ? totalUnits : 0));
  if (total === 0) return out;
  const uniqueOrder = order.filter((k, i) => order.indexOf(k) === i && (OWNER_KEYS as readonly string[]).includes(k));
  let intWeights: Partial<Record<OwnerKey, number>> = {};
  let sumW = 0;
  for (const k of uniqueOrder) {
    const w = Math.max(0, Math.trunc(Number.isFinite(weights[k] ?? 0) ? (weights[k] ?? 0) : 0));
    intWeights[k] = w;
    sumW += w;
  }
  if (sumW <= 0) {
    const fb = (fallbackOrder && fallbackOrder.length > 0 ? fallbackOrder : uniqueOrder).filter(
      (k, i, arr) => arr.indexOf(k) === i && (OWNER_KEYS as readonly string[]).includes(k)
    );
    if (fb.length === 0) {
      if (uniqueOrder.length > 0) out[uniqueOrder[0]] = total;
      return out;
    }
    const base = Math.floor(total / fb.length);
    let rem = total - base * fb.length;
    for (const k of fb) {
      out[k] = base;
      if (rem > 0) {
        out[k] += 1;
        rem -= 1;
      }
    }
    return out;
  }
  const totalBig = BigInt(total);
  const sumBig = BigInt(sumW);
  let assigned = 0;
  let winner: OwnerKey = uniqueOrder[0];
  let bestW = -1;
  for (const k of uniqueOrder) {
    const w = intWeights[k] ?? 0;
    const share = w > 0 ? Number((totalBig * BigInt(w)) / sumBig) : 0;
    out[k] = share;
    assigned += share;
    if (w > bestW) {
      bestW = w;
      winner = k;
    }
  }
  const rem = total - assigned;
  if (rem > 0) out[winner] += rem;
  return out;
}

/** Revenue destination for selling "clean" (non-fresh) stock of an owner key. */
export function getOwnerRevenueWallet(
  city: Pick<City, 'id' | 'owner'>,
  ownerKey: OwnerKey
): WalletRef | null {
  if (ownerKey === 'state') {
    if (city.owner < 0) return null;
    return { kind: 'state', faction: city.owner };
  }
  return { kind: 'investPool', cityId: city.id, classKey: ownerKey };
}

/** Cost in cents for an integer stock-unit quantity at an integer-cent unit price. Floors, min 1 cent. */
export function calcCostCents(qtyUnitsFixed: number, unitPriceCents: number): number {
  const q = Math.max(0, Math.trunc(Number.isFinite(qtyUnitsFixed) ? qtyUnitsFixed : 0));
  const p = Math.max(0, Math.trunc(Number.isFinite(unitPriceCents) ? unitPriceCents : 0));
  if (q <= 0 || p <= 0) return 0;
  const cost = (BigInt(q) * BigInt(p)) / BigInt(STOCK_SCALE);
  return Number(cost < 1n ? 1n : cost);
}

/** Exact max integer stock units affordable with `balanceCents` at `unitPriceCents`. */
export function maxAffordableStockUnits(balanceCents: number, unitPriceCents: number): number {
  const bal = Math.max(0, Math.trunc(Number.isFinite(balanceCents) ? balanceCents : 0));
  const price = Math.max(0, Math.trunc(Number.isFinite(unitPriceCents) ? unitPriceCents : 0));
  if (bal <= 0) return 0;
  if (price <= 0) return Number.MAX_SAFE_INTEGER;
  const maxBig = ((BigInt(bal) + 1n) * BigInt(STOCK_SCALE) - 1n) / BigInt(price);
  let units = maxBig > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(maxBig);
  while (units > 0 && calcCostCents(units, price) > bal) units -= 1;
  return Math.max(0, units);
}

export interface FreshOutputRegistry {
  /** resource -> assetId -> ownerKey -> integer stock units of current-turn output. */
  byResource: Partial<Record<PhysicalResourceKey, Record<string, Partial<Record<OwnerKey, number>>>>>;
}

export function makeFreshOutputRegistry(): FreshOutputRegistry {
  return { byResource: {} };
}

export function recordFreshOutput(
  registry: FreshOutputRegistry | undefined,
  resource: PhysicalResourceKey,
  assetId: string,
  ownerKey: OwnerKey,
  unitsFixed: number
): void {
  if (!registry) return;
  const qty = Math.max(0, Math.trunc(unitsFixed));
  if (qty <= 0) return;
  let perResource = registry.byResource[resource];
  if (!perResource) {
    perResource = {};
    registry.byResource[resource] = perResource;
  }
  let perAsset = perResource[assetId];
  if (!perAsset) {
    perAsset = {};
    perResource[assetId] = perAsset;
  }
  perAsset[ownerKey] = (perAsset[ownerKey] ?? 0) + qty;
}

export function discardFreshOutputForOwner(
  registry: FreshOutputRegistry | undefined,
  resource: PhysicalResourceKey,
  sellerKey: OwnerKey,
  qtyUnitsFixed: number
): void {
  consumeFreshClaims(registry, resource, sellerKey, qtyUnitsFixed);
}

/** Remove all fresh-output claims belonging to a closed/liquidated asset so sales never pay a dead wallet. */
export function discardFreshOutputForAsset(
  registry: FreshOutputRegistry | undefined,
  assetId: string
): void {
  if (!registry || !assetId) return;
  for (const perResource of Object.values(registry.byResource)) {
    if (!perResource) continue;
    if (assetId in perResource) {
      delete perResource[assetId];
    }
  }
}

export function getFreshClaimTotal(
  registry: FreshOutputRegistry | undefined,
  resource: PhysicalResourceKey,
  sellerKey: OwnerKey
): number {
  const perResource = registry?.byResource[resource];
  if (!perResource) return 0;
  let total = 0;
  for (const claims of Object.values(perResource)) {
    total += Math.max(0, Math.trunc(claims?.[sellerKey] ?? 0));
  }
  return total;
}

/** Fresh-output units still unsold for a specific producer id / owner. */
export function getFreshClaimUnits(
  registry: FreshOutputRegistry | undefined,
  resource: PhysicalResourceKey,
  assetId: string,
  ownerKey: OwnerKey
): number {
  return Math.max(0, Math.trunc(registry?.byResource[resource]?.[assetId]?.[ownerKey] ?? 0));
}

function consumeFreshClaims(
  registry: FreshOutputRegistry | undefined,
  resource: PhysicalResourceKey,
  sellerKey: OwnerKey,
  qtyUnitsFixed: number
): Array<{ assetId: string; units: number }> {
  if (!registry || qtyUnitsFixed <= 0) return [];
  const perResource = registry.byResource[resource];
  if (!perResource) return [];
  const entries = Object.entries(perResource)
    .map(([assetId, claims]) => ({ assetId, units: Math.max(0, Math.trunc(claims?.[sellerKey] ?? 0)) }))
    .filter((e) => e.units > 0);
  if (entries.length === 0) return [];
  const totalClaim = entries.reduce((s, e) => s + e.units, 0);
  const take = Math.min(totalClaim, Math.max(0, Math.trunc(qtyUnitsFixed)));
  if (take <= 0) return [];
  let remaining = take;
  const consumed: Array<{ assetId: string; units: number }> = [];
  // Deterministic proportional allocation with remainder to largest claim.
  let assigned = 0;
  let largest = entries[0];
  for (const e of entries) {
    const share = take === totalClaim ? e.units : Math.floor((take * e.units) / totalClaim);
    const qty = Math.min(e.units, share);
    if (qty > 0) {
      consumed.push({ assetId: e.assetId, units: qty });
      assigned += qty;
    }
    if (e.units > largest.units) largest = e;
  }
  remaining = take - assigned;
  if (remaining > 0) {
    let target = consumed.find((c) => c.assetId === largest.assetId);
    if (!target) {
      target = { assetId: largest.assetId, units: 0 };
      consumed.push(target);
    }
    target.units += remaining;
  }
  for (const c of consumed) {
    const claims = perResource[c.assetId];
    if (!claims) continue;
    const next = Math.max(0, (claims[sellerKey] ?? 0) - c.units);
    if (next <= 0) delete claims[sellerKey];
    else claims[sellerKey] = next;
    if (Object.keys(claims).length === 0) delete perResource[c.assetId];
  }
  if (Object.keys(perResource).length === 0) delete registry.byResource[resource];
  return consumed.filter((c) => c.units > 0);
}

export function pushStockRecord(state: GameState, record: StockTransferRecord): void {
  if (!Array.isArray(state.stockLedger)) state.stockLedger = [];
  state.stockLedger.push(record);
}

export interface TradeStockParams {
  cityId: string;
  resource: PhysicalResourceKey;
  qtyUnitsFixed: number;
  sellerKey: OwnerKey;
  buyerWallet: WalletRef;
  buyerKey?: OwnerKey;
  consume?: boolean;
  unitPriceCents: number;
  reason: string;
  ledger?: MoneyTransferRecord[];
  freshOutput?: FreshOutputRegistry;
  maxBuyerSpendCents?: number;
  /** Optional small overdraft allowed for the buyer (postpaid input purchases). */
  allowBuyerDebtCents?: number;
  /** Optional explicit revenue wallet override (defaults to owner revenue wallet). */
  sellerRevenueWallet?: WalletRef | null;
  /** Optional prior stock units already settled in a multi-seller waterfall (prevents per-slice rounding drift). */
  cumulativePriorUnits?: number;
  /** Skip writing to state.stockLedger (for high-frequency internal bookkeeping). */
  silent?: boolean;
}

export interface TradeStockWalletTransfer {
  to: WalletRef;
  amountCents: number;
  tag: 'fresh' | 'cottage' | 'seller';
}

export interface TradeStockResult {
  movedUnits: number;
  paidCents: number;
  /** Portion actually transferred between distinct wallets (excludes internal same-wallet settlements). */
  externalPaidCents: number;
  /** Portion settled internally between identical buyer and revenue/asset wallets. */
  internalCents: number;
  /** Portion transferred externally to fresh-output producing assets or cottages. */
  freshAssetPaidCents: number;
  costCents: number;
  sellerKey: OwnerKey;
  buyerKey?: OwnerKey;
  assetPayments: Array<{ assetId: string; units: number; cents: number }>;
  sellerCents: number;
  internal: boolean;
  walletTransfers?: TradeStockWalletTransfer[];
  freshClaims?: Array<{ assetId: string; units: number }>;
}

/**
 * Single atomic primitive that moves physical stock and money together.
 * Validates stock and affordability BEFORE any mutation; never partially transfers.
 */
export function tradeStockAtomic(state: GameState, params: TradeStockParams): TradeStockResult {
  const {
    cityId,
    resource,
    sellerKey,
    buyerWallet,
    buyerKey,
    consume = false,
    unitPriceCents,
    reason,
    ledger,
    freshOutput,
    sellerRevenueWallet,
  } = params;
  const empty: TradeStockResult = {
    movedUnits: 0,
    paidCents: 0,
    externalPaidCents: 0,
    internalCents: 0,
    freshAssetPaidCents: 0,
    costCents: 0,
    sellerKey,
    buyerKey,
    assetPayments: [],
    sellerCents: 0,
    internal: false,
    walletTransfers: [],
    freshClaims: [],
  };
  const city = state.cities.find((c) => c.id === cityId);
  if (!city) return empty;
  ensureCityWarehouse(city);
  const requested = Math.max(0, Math.trunc(Number.isFinite(params.qtyUnitsFixed) ? params.qtyUnitsFixed : 0));
  if (requested <= 0) return empty;
  const price = Math.max(0, Math.trunc(Number.isFinite(unitPriceCents) ? unitPriceCents : 0));

  const stock = getWarehouseQty(city, resource, sellerKey);
  if (stock <= 0) return empty;
  const revenueWallet = sellerRevenueWallet !== undefined
    ? sellerRevenueWallet
    : getOwnerRevenueWallet(city, sellerKey);
  // Pure internal settlement check is evaluated per cash flow below:
  // a self-owned seller remainder (buyerWallet === revenueWallet) is always an internal
  // bookkeeping settlement that needs no wallet movement, while fresh-output claims to
  // distinct asset/cottage wallets are still paid from the buyer's available balance.
  const isSelfSeller =
    revenueWallet !== null && walletRefKey(buyerWallet) === walletRefKey(revenueWallet);
  const freshUnitsTotal = getFreshClaimTotal(freshOutput, resource, sellerKey);
  if (price > 0 && revenueWallet === null && freshUnitsTotal === 0) {
    return empty;
  }
  const isPureInternal = isSelfSeller && freshUnitsTotal === 0;
  const buyerBalance = Math.max(0, Math.trunc(getWalletBalanceCents(state, buyerWallet)));
  const debtCap = Math.max(
    0,
    Math.trunc(Number.isFinite(params.allowBuyerDebtCents) ? params.allowBuyerDebtCents ?? 0 : 0)
  );
  const allowBuyerDebt = debtCap > 0;
  const spendCap = isPureInternal
    ? Number.MAX_SAFE_INTEGER
    : allowBuyerDebt
      ? Math.min(
          params.maxBuyerSpendCents !== undefined
            ? Math.max(0, Math.trunc(params.maxBuyerSpendCents))
            : Number.MAX_SAFE_INTEGER,
          buyerBalance + debtCap
        )
      : params.maxBuyerSpendCents !== undefined
        ? Math.min(buyerBalance, Math.max(0, Math.trunc(params.maxBuyerSpendCents)))
        : buyerBalance;
  const priorUnits =
    params.cumulativePriorUnits !== undefined
      ? Math.max(0, Math.trunc(Number.isFinite(params.cumulativePriorUnits) ? params.cumulativePriorUnits : 0))
      : undefined;
  const calcSliceCost = (qtyUnits: number): number => {
    if (priorUnits === undefined) return calcCostCents(qtyUnits, price);
    const q = Math.max(0, Math.trunc(qtyUnits));
    if (q <= 0 || price <= 0) return 0;
    const prevC = (BigInt(priorUnits) * BigInt(price)) / BigInt(STOCK_SCALE);
    const nextC = (BigInt(priorUnits + q) * BigInt(price)) / BigInt(STOCK_SCALE);
    return Number(nextC - prevC);
  };
  // When self-selling with fresh claims, only the fresh portion requires external cash.
  const canCoverSomeSelfStock = isSelfSeller && stock > freshUnitsTotal;
  if (price > 0 && spendCap <= 0 && !isPureInternal && !canCoverSomeSelfStock) return empty;
  const affordable = isPureInternal
    ? Number.MAX_SAFE_INTEGER
    : priorUnits !== undefined
      ? price <= 0
        ? Number.MAX_SAFE_INTEGER
        : Math.max(
            0,
            Number(
              ((((BigInt(priorUnits) * BigInt(price)) / BigInt(STOCK_SCALE)) + BigInt(spendCap) + 1n) *
                BigInt(STOCK_SCALE) -
                1n) /
                BigInt(price)
            ) - priorUnits
          )
      : maxAffordableStockUnits(spendCap, price);
  const maxPayableStock =
    price > 0 && revenueWallet === null
      ? freshUnitsTotal
      : isSelfSeller && spendCap < calcSliceCost(Math.min(requested, stock))
        ? Math.max(0, stock - freshUnitsTotal) + affordable
        : stock;
  let movedUnits = isSelfSeller
    ? Math.min(requested, stock, maxPayableStock)
    : Math.min(requested, stock, maxPayableStock, affordable);
  if (movedUnits <= 0) return empty;
  let costCents = calcSliceCost(movedUnits);
  if (!isSelfSeller) {
    while (movedUnits > 0 && costCents > spendCap) {
      movedUnits -= 1;
      costCents = calcSliceCost(movedUnits);
    }
  } else if (!isPureInternal && freshUnitsTotal > 0 && costCents > spendCap) {
    // Ensure fresh-output portion alone never exceeds spendCap.
    const maxNonFreshUnits = Math.max(0, stock - freshUnitsTotal);
    while (movedUnits > maxNonFreshUnits) {
      const estFreshUnits = Math.min(movedUnits, freshUnitsTotal);
      const estFreshCents =
        estFreshUnits >= movedUnits
          ? costCents
          : Math.floor((costCents * estFreshUnits) / movedUnits);
      if (estFreshCents <= spendCap) break;
      movedUnits -= 1;
      costCents = calcSliceCost(movedUnits);
    }
  }
  if (movedUnits <= 0) return empty;
  // Final pre-mutation invariant checks.
  if (movedUnits > stock || (!isSelfSeller && costCents > spendCap)) return empty;

  // Fresh-output portion of the sale paid to producing assets (claims are consumed even at price 0).
  const freshConsumed = consumeFreshClaims(freshOutput, resource, sellerKey, movedUnits);
  const freshUnits = freshConsumed.reduce((s, c) => s + c.units, 0);
  const assetPayments: Array<{ assetId: string; units: number; cents: number }> = [];
  const walletTransfers: TradeStockWalletTransfer[] = [];
  let internal = false;
  let paidCents = 0;
  let externalPaidCents = 0;
  let internalCents = 0;
  let freshAssetPaidCents = 0;

  if (freshUnits > 0 && costCents > 0) {
    const freshCents = freshUnits >= movedUnits
      ? costCents
      : Math.floor((costCents * freshUnits) / movedUnits);
    // Split fresh cents proportionally by units; remainder to first asset deterministically.
    let remCents = freshCents;
    for (let i = 0; i < freshConsumed.length; i++) {
      const c = freshConsumed[i];
      const share = i === freshConsumed.length - 1
        ? remCents
        : Math.min(remCents, Math.floor((freshCents * c.units) / freshUnits));
      remCents -= share;
      // Assetless cottage production: sale proceeds belong to workers directly,
      // never to their investPool and never to a non-existent asset wallet.
      const isCottageFresh = c.assetId.startsWith(COTTAGE_FRESH_ASSET_PREFIX);
      if (isCottageFresh) {
        const cottageWallet: WalletRef = { kind: 'classWallet', cityId, classKey: 'workers' };
        let paid = share;
        if (walletRefKey(buyerWallet) === walletRefKey(cottageWallet)) {
          internal = true;
          internalCents += share;
        } else if (share > 0) {
          paid = transfer(state, buyerWallet, cottageWallet, share, `${reason}:cottage`, {
            capToAvailable: false,
            allowNegative: allowBuyerDebt,
            ledger,
          });
          if (paid > 0) {
            externalPaidCents += paid;
            freshAssetPaidCents += paid;
            walletTransfers.push({ to: cottageWallet, amountCents: paid, tag: 'cottage' });
          }
        }
        paidCents += paid;
        assetPayments.push({ assetId: c.assetId, units: c.units, cents: paid });
        continue;
      }
      const assetExists = state.assets.some((a) => a.id === c.assetId);
      if (!assetExists) {
        continue;
      }
      const assetWallet: WalletRef = { kind: 'asset', assetId: c.assetId };
      let paid = share;
      if (walletRefKey(buyerWallet) === walletRefKey(assetWallet)) {
        internal = true;
        internalCents += share;
      } else if (share > 0) {
        paid = transfer(state, buyerWallet, assetWallet, share, `${reason}:fresh`, {
          capToAvailable: false,
          allowNegative: allowBuyerDebt,
          ledger,
        });
        if (paid > 0) {
          externalPaidCents += paid;
          freshAssetPaidCents += paid;
          walletTransfers.push({ to: assetWallet, amountCents: paid, tag: 'fresh' });
        }
      }
      paidCents += paid;
      assetPayments.push({ assetId: c.assetId, units: c.units, cents: paid });
    }
    const sellerCents = costCents - paidCents;
    if (sellerCents > 0) {
      if (isSelfSeller) {
        internal = true;
        internalCents += sellerCents;
        paidCents += sellerCents;
      } else if (revenueWallet) {
        const sellerPaid = transfer(state, buyerWallet, revenueWallet, sellerCents, reason, {
          capToAvailable: false,
          allowNegative: allowBuyerDebt,
          ledger,
        });
        if (sellerPaid > 0) {
          externalPaidCents += sellerPaid;
          walletTransfers.push({ to: revenueWallet, amountCents: sellerPaid, tag: 'seller' });
        }
        paidCents += sellerPaid;
      }
    }
  } else if (costCents > 0) {
    if (isSelfSeller) {
      internal = true;
      internalCents += costCents;
      paidCents = costCents;
    } else if (revenueWallet) {
      paidCents = transfer(state, buyerWallet, revenueWallet, costCents, reason, {
        capToAvailable: false,
        allowNegative: allowBuyerDebt,
        ledger,
      });
      if (paidCents > 0) {
        externalPaidCents += paidCents;
        walletTransfers.push({ to: revenueWallet, amountCents: paidCents, tag: 'seller' });
      }
    }
  }

  // Physical mutation occurs only after successful validation and payment.
  const newSellerStock = Math.max(0, stock - movedUnits);
  city.warehouse[resource][sellerKey] = newSellerStock;
  if (consume) {
    // consumed: leaves the physical system
  } else if (buyerKey) {
    city.warehouse[resource][buyerKey] = getWarehouseQty(city, resource, buyerKey) + movedUnits;
  } else if (sellerKey) {
    // no buyerKey and not consume: treat as consumed-by-buyer (out of warehouse)
  }

  if (!params.silent) {
    pushStockRecord(state, {
      turn: state.turn,
      cityId,
      resource,
      units: movedUnits,
      fromOwner: sellerKey,
      toOwner: buyerKey,
      consumed: consume || !buyerKey,
      reason,
      assetIds: assetPayments.map((p) => p.assetId),
      paidCents,
      internal: internal || undefined,
    });
  }
  return {
    movedUnits,
    paidCents,
    externalPaidCents,
    internalCents,
    freshAssetPaidCents,
    costCents,
    sellerKey,
    buyerKey,
    assetPayments,
    sellerCents: Math.max(0, costCents - assetPayments.reduce((s, p) => s + p.cents, 0)),
    internal,
    walletTransfers,
    freshClaims: freshConsumed,
  };
}

export interface TradeAcrossOwnersParams {
  cityId: string;
  resource: PhysicalResourceKey;
  qtyUnitsFixed: number;
  buyerWallet: WalletRef;
  buyerKey?: OwnerKey;
  consume?: boolean;
  unitPriceCents: number;
  reason: string;
  ledger?: MoneyTransferRecord[];
  freshOutput?: FreshOutputRegistry;
  maxBuyerSpendCents?: number;
  /** Seller keys to try, in order. Defaults to live owner keys (state -> workers -> specialists -> elites). */
  sellerOrder?: readonly OwnerKey[];
  includeState?: boolean;
  sellerRevenueWallet?: WalletRef | null;
  silent?: boolean;
}

export interface TradeAcrossOwnersResult {
  movedUnits: number;
  paidCents: number;
  costCents: number;
  slices: Array<{ sellerKey: OwnerKey; movedUnits: number; paidCents: number; costCents: number; internal: boolean }>;
  internal: boolean;
}

/**
 * Waterfall over seller owner keys using tradeStockAtomic for each slice.
 * Deterministic fixed order; stops when requested qty or buyer budget is exhausted.
 */
export function tradeStockAcrossOwners(
  state: GameState,
  params: TradeAcrossOwnersParams
): TradeAcrossOwnersResult {
  const city = state.cities.find((c) => c.id === params.cityId);
  if (!city) return { movedUnits: 0, paidCents: 0, costCents: 0, slices: [], internal: false };
  ensureCityWarehouse(city);
  let remaining = Math.max(0, Math.trunc(Number.isFinite(params.qtyUnitsFixed) ? params.qtyUnitsFixed : 0));
  const result: TradeAcrossOwnersResult = {
    movedUnits: 0,
    paidCents: 0,
    costCents: 0,
    slices: [],
    internal: false,
  };
  if (remaining <= 0) return result;
  let remainingSpendCents =
    params.maxBuyerSpendCents !== undefined
      ? Math.max(0, Math.trunc(params.maxBuyerSpendCents))
      : undefined;
  const order = params.sellerOrder ?? getLiveOwnerKeys(city, { includeState: params.includeState !== false, state });
  let lastPayoutWallet: WalletRef | null = null;
  for (const sellerKey of order) {
    if (remaining <= 0) break;
    if (remainingSpendCents !== undefined && remainingSpendCents <= 0 && params.unitPriceCents > 0) break;
    const stock = getWarehouseQty(city, params.resource, sellerKey);
    if (stock <= 0) continue;
    const ask = Math.min(stock, remaining);
    const res = tradeStockAtomic(state, {
      cityId: params.cityId,
      resource: params.resource,
      qtyUnitsFixed: ask,
      sellerKey,
      buyerWallet: params.buyerWallet,
      buyerKey: params.buyerKey,
      consume: params.consume,
      unitPriceCents: params.unitPriceCents,
      reason: params.reason,
      ledger: params.ledger,
      freshOutput: params.freshOutput,
      maxBuyerSpendCents: remainingSpendCents,
      sellerRevenueWallet: params.sellerRevenueWallet,
      cumulativePriorUnits: result.movedUnits,
      silent: params.silent,
    });
    if (res.movedUnits <= 0) continue;
    const sliceRevWallet =
      params.sellerRevenueWallet !== undefined
        ? params.sellerRevenueWallet
        : getOwnerRevenueWallet(city, sellerKey);
    if (sliceRevWallet) {
      lastPayoutWallet = sliceRevWallet;
    } else if (res.assetPayments.length > 0) {
      const lastAssetId = res.assetPayments[res.assetPayments.length - 1].assetId;
      lastPayoutWallet = lastAssetId.startsWith(COTTAGE_FRESH_ASSET_PREFIX)
        ? { kind: 'classWallet', cityId: params.cityId, classKey: 'workers' }
        : { kind: 'asset', assetId: lastAssetId };
    }
    remaining -= res.movedUnits;
    if (remainingSpendCents !== undefined) {
      remainingSpendCents = Math.max(0, remainingSpendCents - res.paidCents);
    }
    result.movedUnits += res.movedUnits;
    result.paidCents += res.paidCents;
    result.costCents += res.costCents;
    result.internal = result.internal || res.internal;
    result.slices.push({
      sellerKey,
      movedUnits: res.movedUnits,
      paidCents: res.paidCents,
      costCents: res.costCents,
      internal: res.internal,
    });
  }
  // Apply the minimum 1¢ charge at most once for the whole purchase instead of once per seller slice.
  if (
    result.movedUnits > 0 &&
    params.unitPriceCents > 0 &&
    result.costCents === 0 &&
    lastPayoutWallet !== null
  ) {
    const canSpendMinCent =
      remainingSpendCents === undefined || remainingSpendCents >= 1;
    if (walletRefKey(params.buyerWallet) === walletRefKey(lastPayoutWallet)) {
      result.internal = true;
      result.costCents = 1;
      result.paidCents = 1;
      const lastSlice = result.slices[result.slices.length - 1];
      if (lastSlice) {
        lastSlice.costCents += 1;
        lastSlice.paidCents += 1;
        lastSlice.internal = true;
      }
    } else if (canSpendMinCent && getWalletBalanceCents(state, params.buyerWallet) >= 1) {
      const paid = transfer(state, params.buyerWallet, lastPayoutWallet, 1, params.reason, {
        capToAvailable: false,
        ledger: params.ledger,
      });
      if (paid > 0) {
        result.costCents += paid;
        result.paidCents += paid;
        const lastSlice = result.slices[result.slices.length - 1];
        if (lastSlice) {
          lastSlice.costCents += paid;
          lastSlice.paidCents += paid;
        }
      }
    }
  }
  return result;
}

/** Live owner keys holding positive stock of a resource, in deterministic order. */
export function getOwnerKeysWithStock(
  city: City,
  resource: PhysicalResourceKey,
  opts?: { includeState?: boolean; state?: Pick<GameState, 'assets'> }
): OwnerKey[] {
  const live = getLiveOwnerKeys(city, opts);
  return live.filter((k) => getWarehouseQty(city, resource, k) > 0);
}

/** Non-monetary explicit consumption from a single owner key (rationing, inputs), with audit. */
export function consumeStock(
  state: GameState,
  city: City,
  ownerKey: OwnerKey,
  resource: PhysicalResourceKey,
  qtyUnitsFixed: number,
  reason: string,
  opts?: { sink?: boolean; silent?: boolean }
): number {
  ensureCityWarehouse(city);
  const stock = getWarehouseQty(city, resource, ownerKey);
  const moved = Math.min(stock, Math.max(0, Math.trunc(qtyUnitsFixed)));
  if (moved <= 0) return 0;
  city.warehouse[resource][ownerKey] = stock - moved;
  if (!opts?.silent) {
    pushStockRecord(state, {
      turn: state.turn,
      cityId: city.id,
      resource,
      units: moved,
      fromOwner: ownerKey,
      consumed: !opts?.sink,
      sink: opts?.sink,
      reason,
      paidCents: 0,
    });
  }
  return moved;
}

/** Explicit physical sink (e.g. overflow with no buyer), audited and never silent. */
export function sinkStock(
  state: GameState,
  city: City,
  ownerKey: OwnerKey,
  resource: PhysicalResourceKey,
  qtyUnitsFixed: number,
  reason: string
): number {
  return consumeStock(state, city, ownerKey, resource, qtyUnitsFixed, reason, { sink: true });
}

/** Take stock across live owner keys in fixed priority order (waterfall). */
export function takeStockFromLiveKeys(
  state: GameState,
  city: City,
  resource: PhysicalResourceKey,
  qtyUnitsFixed: number,
  opts?: { includeState?: boolean; reason?: string; consume?: boolean; sink?: boolean }
): { takenUnits: number; byOwner: Partial<Record<OwnerKey, number>> } {
  ensureCityWarehouse(city);
  let remaining = Math.max(0, Math.trunc(qtyUnitsFixed));
  const byOwner: Partial<Record<OwnerKey, number>> = {};
  let takenUnits = 0;
  if (remaining <= 0) return { takenUnits, byOwner };
  const keys = getLiveOwnerKeys(city, { includeState: opts?.includeState !== false, state });
  for (const key of keys) {
    if (remaining <= 0) break;
    const stock = getWarehouseQty(city, resource, key);
    const take = Math.min(stock, remaining);
    if (take <= 0) continue;
    city.warehouse[resource][key] = stock - take;
    byOwner[key] = take;
    takenUnits += take;
    remaining -= take;
    pushStockRecord(state, {
      turn: state.turn,
      cityId: city.id,
      resource,
      units: take,
      fromOwner: key,
      consumed: opts?.consume ?? !opts?.sink,
      sink: opts?.sink,
      reason: opts?.reason ?? 'take_live_keys',
      paidCents: 0,
    });
  }
  return { takenUnits, byOwner };
}

/**
 * Pay a bill from live private investment pools (waterfall in fixed private order).
 * Returns actual cents paid and per-owner breakdown.
 */
export function payFromLivePrivatePools(
  state: GameState,
  city: City,
  payTo: WalletRef,
  amountCents: number,
  reason: string,
  ledger?: MoneyTransferRecord[],
  opts?: {
    reserveByOwner?: Partial<Record<OwnerKey, number>>;
    proportional?: boolean;
  }
): { paidCents: number; byOwner: Partial<Record<OwnerKey, number>> } {
  const byOwner: Partial<Record<OwnerKey, number>> = {};
  let remaining = Math.max(0, Math.trunc(amountCents));
  if (remaining <= 0) return { paidCents: 0, byOwner };
  const keys = PRIVATE_OWNER_ORDER.filter((k) => isClassLive(city, k, state));
  if (keys.length === 0) return { paidCents: 0, byOwner };

  if (opts?.proportional) {
    const avail: Partial<Record<OwnerKey, number>> = {};
    let totalAvail = 0;
    for (const k of keys) {
      const bal = getWalletBalanceCents(state, { kind: 'investPool', cityId: city.id, classKey: k });
      const reserve = Math.max(0, Math.trunc(opts.reserveByOwner?.[k] ?? 0));
      const free = Math.max(0, bal - reserve);
      avail[k] = free;
      totalAvail += free;
    }
    const target = Math.min(remaining, totalAvail);
    if (target <= 0) return { paidCents: 0, byOwner };
    let rem = target;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const share = i === keys.length - 1
        ? Math.min(rem, avail[k] ?? 0)
        : Math.min(rem, Math.floor((target * (avail[k] ?? 0)) / Math.max(1, totalAvail)));
      if (share <= 0) continue;
      const paid = transfer(
        state,
        { kind: 'investPool', cityId: city.id, classKey: k },
        payTo,
        share,
        `${reason}:${k}`,
        { capToAvailable: true, ledger }
      );
      if (paid > 0) {
        byOwner[k] = (byOwner[k] ?? 0) + paid;
        rem -= paid;
      }
    }
    const paidCents = Object.values(byOwner).reduce((s, v) => s + (v ?? 0), 0);
    return { paidCents, byOwner };
  }

  for (const k of keys) {
    if (remaining <= 0) break;
    const bal = getWalletBalanceCents(state, { kind: 'investPool', cityId: city.id, classKey: k });
    const reserve = Math.max(0, Math.trunc(opts?.reserveByOwner?.[k] ?? 0));
    const free = Math.max(0, bal - reserve);
    const ask = Math.min(remaining, free);
    if (ask <= 0) continue;
    const paid = transfer(
      state,
      { kind: 'investPool', cityId: city.id, classKey: k },
      payTo,
      ask,
      `${reason}:${k}`,
      { capToAvailable: true, ledger }
    );
    if (paid > 0) {
      byOwner[k] = paid;
      remaining -= paid;
    }
  }
  const paidCents = Object.values(byOwner).reduce((s, v) => s + (v ?? 0), 0);
  return { paidCents, byOwner };
}

/** Live private investment pool keys in deterministic order. */
export function getLivePrivateKeys(city: City, state?: Pick<GameState, 'assets'>): OwnerKey[] {
  return PRIVATE_OWNER_ORDER.filter((k) => isClassLive(city, k, state));
}

/** Distribute a receipt across live private investPools (proportional to balances, equal if all zero). */
export function payToLivePrivatePools(
  state: GameState,
  from: WalletRef,
  city: City,
  amountCents: number,
  reason: string,
  ledger?: MoneyTransferRecord[]
): number {
  const amount = Math.max(0, Math.trunc(amountCents));
  if (amount <= 0) return 0;
  const keys = getLivePrivateKeys(city, state);
  if (keys.length === 0) return 0;
  const weights: Record<OwnerKey, number> = { state: 0, workers: 0, specialists: 0, elites: 0 };
  for (const k of keys) {
    weights[k] = Math.max(0, Math.trunc(getWalletBalanceCents(state, { kind: 'investPool', cityId: city.id, classKey: k as Exclude<OwnerKey, 'state'> })));
  }
  const split = splitProportionalCents(amount, weights, { order: keys, fallbackOrder: keys });
  let paid = 0;
  for (const k of keys) {
    const share = split[k];
    if (share <= 0) continue;
    const to: WalletRef = { kind: 'investPool', cityId: city.id, classKey: k as Exclude<OwnerKey, 'state'> };
    if (walletRefKey(from) === walletRefKey(to)) {
      paid += share;
      continue;
    }
    paid += transfer(state, from, to, share, `${reason}:${k}`, { capToAvailable: true, ledger });
  }
  return paid;
}

export interface PostedOutputResult {
  byOwner: Partial<Record<OwnerKey, number>>;
  publicAmount: number;
  privateAmount: number;
  blocked: number;
}

/**
 * Deposit produced output into the warehouse split across owner keys by equity (or live keys).
 * Records fresh-output claims for each owning asset. Does not enforce capacity itself;
 * callers should pass already-clamped values or use capacity-aware deposit.
 */
export function depositProductionToWarehouse(
  state: GameState,
  city: City,
  asset: { id: string; equityCents: EquityMap },
  resource: PhysicalResourceKey,
  qtyDisplay: number,
  options?: {
    isNeutral?: boolean;
    freshOutput?: FreshOutputRegistry;
    clampQtyDisplay?: (requested: number) => number;
  }
): PostedOutputResult {
  ensureCityWarehouse(city);
  const isNeutral = options?.isNeutral ?? city.owner < 0;
  let qty = Math.max(0, qtyDisplay);
  if (options?.clampQtyDisplay) qty = Math.max(0, options.clampQtyDisplay(qty));
  const totalUnits = toStockUnits(qty);
  if (totalUnits <= 0) return { byOwner: {}, publicAmount: 0, privateAmount: 0, blocked: 0 };

  const liveKeys = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
  const ownership = getOwnershipShares(asset.equityCents);
  const weights: Partial<Record<OwnerKey, number>> = {};
  if (!isNeutral && asset.equityCents.state > 0) weights.state = asset.equityCents.state;
  if (asset.equityCents.workers > 0) weights.workers = asset.equityCents.workers;
  if (asset.equityCents.specialists > 0) weights.specialists = asset.equityCents.specialists;
  if (asset.equityCents.elites > 0) weights.elites = asset.equityCents.elites;
  // Neutral cities must never receive state stock under any condition.
  if (isNeutral) {
    delete weights.state;
    if (weights.elites === undefined && asset.equityCents.elites > 0) {
      weights.elites = asset.equityCents.elites;
    }
  }
  const hasAnyWeight = Object.values(weights).some((w) => (w ?? 0) > 0);
  const fallback = liveKeys.length > 0 ? liveKeys : ['workers' as OwnerKey];
  const split = splitStockUnits(
    totalUnits,
    hasAnyWeight ? weights : {},
    OWNER_STOCK_ORDER.filter((k) => liveKeys.includes(k) || (k === 'state' && !isNeutral)),
    fallback
  );
  const byOwner: Partial<Record<OwnerKey, number>> = {};
  let publicUnits = 0;
  let privateUnits = 0;
  for (const key of OWNER_KEYS) {
    const units = split[key] ?? 0;
    if (units <= 0) continue;
    if (key === 'state' && isNeutral) continue;
    city.warehouse[resource][key] = getWarehouseQty(city, resource, key) + units;
    byOwner[key] = units;
    if (key === 'state') publicUnits += units;
    else privateUnits += units;
    recordFreshOutput(options?.freshOutput, resource, asset.id, key, units);
  }
  void ownership;
  for (const key of OWNER_KEYS) {
    const units = byOwner[key] ?? 0;
    if (units <= 0) continue;
    pushStockRecord(state, {
      turn: state.turn,
      cityId: city.id,
      resource,
      units,
      fromOwner: key,
      reason: `produce:${asset.id}`,
      assetIds: [asset.id],
      paidCents: 0,
    });
  }
  return {
    byOwner,
    publicAmount: fromStockUnits(publicUnits),
    privateAmount: fromStockUnits(privateUnits),
    blocked: 0,
  };
}

/** Convert an FactionStockpile-shaped cost into display units (helper for callers). */
export function getStockpileDisplayValue(sp: FactionStockpile, resource: PhysicalResourceKey): number {
  return isRawResourceKey(resource) ? sp.raw[resource] ?? 0 : sp.derived[resource as keyof typeof sp.derived] ?? 0;
}
