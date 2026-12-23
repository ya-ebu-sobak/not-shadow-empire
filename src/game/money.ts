import type {
  City,
  CityClasses,
  EquityMap,
  GameState,
  MoneyTransferRecord,
  OwnerKey,
  PropertyAsset,
  SocialClassKey,
  SocialClassState,
} from './types';

export const CENTS_PER_CREDIT = 100;

export const DEFAULT_CLASS_PARAMS: Record<
  SocialClassKey,
  { savingsRate: number; taxRate: number; spendRate: number }
> = {
  workers: { savingsRate: 0.03, taxRate: 10, spendRate: 0.28 },
  specialists: { savingsRate: 0.06, taxRate: 14, spendRate: 0.24 },
  elites: { savingsRate: 0.25, taxRate: 18, spendRate: 0.20 },
};

/**
 * Hard caps on the share of gross class inflow moved to investPool per turn.
 * Keeps existing saves with higher legacy savingsRate from locking up their wallet.
 */
export const MAX_CLASS_SAVINGS_RATE: Record<SocialClassKey, number> = {
  workers: 0.03,
  specialists: 0.06,
  elites: 0.25,
};

/** Convert a display/input credit amount to integer cents. Never store floats in balances. */
export function toCents(credits: number): number {
  if (!Number.isFinite(credits)) return 0;
  return Math.round(credits * CENTS_PER_CREDIT);
}

/** Convert integer cents to credit value for UI display ONLY. */
export function fromCents(cents: number): number {
  return Math.trunc(cents) / CENTS_PER_CREDIT;
}

export function formatCreditsFromCents(cents: number): string {
  const c = Math.trunc(cents);
  const abs = Math.abs(c);
  const sign = c < 0 ? '−' : '';
  const whole = Math.floor(abs / 100);
  const rem = abs % 100;
  if (rem === 0) return `${sign}${whole.toLocaleString('ru-RU')}`;
  return `${sign}${whole.toLocaleString('ru-RU')}.${rem.toString().padStart(2, '0')}`;
}

export function assertIntCents(value: number, label: string): number {
  if (!Number.isInteger(value)) {
    throw new Error(`Money invariant violation (${label}): expected integer cents, got ${value}`);
  }
  return value;
}

export const OWNER_TIE_ORDER: readonly OwnerKey[] = ['state', 'elites', 'specialists', 'workers'];

export function makeEmptyEquity(): EquityMap {
  return { state: 0, workers: 0, specialists: 0, elites: 0 };
}

export function makeEmptyClassState(classKey: SocialClassKey, pop = 0): SocialClassState {
  const p = DEFAULT_CLASS_PARAMS[classKey];
  return {
    pop: Math.max(0, Math.round(pop)),
    walletCents: 0,
    investPoolCents: 0,
    savingsRate: p.savingsRate,
    taxRate: p.taxRate,
    spendRate: p.spendRate,
    employed: 0,
    unemployed: 0,
    lastWagesCents: 0,
    lastDividendsCents: 0,
    lastTaxPaidCents: 0,
    lastSavingsTransferCents: 0,
    lastBaseConsumptionCents: 0,
    lastExtraConsumptionCents: 0,
    unemploymentStreak: 0,
    incomeDropStreak: 0,
  };
}

/** Migrate legacy `{ state, privatePool, citizens }` or partial EquityMap to the 4-key schema. */
export function normalizeEquityMap(raw: Partial<EquityMap> & { privatePool?: number; citizens?: number } | undefined): EquityMap {
  if (!raw) return makeEmptyEquity();
  const state = Math.max(0, Math.trunc(raw.state ?? 0));
  const hasNewKeys =
    raw.workers !== undefined || raw.specialists !== undefined || raw.elites !== undefined;
  if (hasNewKeys) {
    return {
      state,
      workers: Math.max(0, Math.trunc(raw.workers ?? 0)),
      specialists: Math.max(0, Math.trunc(raw.specialists ?? 0)),
      elites: Math.max(0, Math.trunc(raw.elites ?? 0)),
    };
  }
  return {
    state,
    workers: Math.max(0, Math.trunc(raw.citizens ?? 0)),
    specialists: 0,
    elites: Math.max(0, Math.trunc(raw.privatePool ?? 0)),
  };
}

export function totalEquityCents(equity: EquityMap): number {
  return (
    Math.trunc(equity.state) +
    Math.trunc(equity.workers) +
    Math.trunc(equity.specialists) +
    Math.trunc(equity.elites)
  );
}

/** Ownership shares are NEVER stored; always derived on demand as equity_i / sum(equity). */
export function getOwnershipShares(equity: EquityMap): {
  state: number;
  workers: number;
  specialists: number;
  elites: number;
} {
  const total = totalEquityCents(equity);
  if (total <= 0) {
    return { state: 0, workers: 0, specialists: 0, elites: 0 };
  }
  return {
    state: equity.state / total,
    workers: equity.workers / total,
    specialists: equity.specialists / total,
    elites: equity.elites / total,
  };
}

/** Non-state (private) equity sum across workers, specialists, and elites. */
export function privateEquityCents(equity: EquityMap): number {
  return (
    Math.max(0, Math.trunc(equity.workers)) +
    Math.max(0, Math.trunc(equity.specialists)) +
    Math.max(0, Math.trunc(equity.elites))
  );
}

/** Pick the largest owner; tie-break deterministically: state -> elites -> specialists -> workers. */
export function getLargestOwner(equity: EquityMap): OwnerKey {
  let best: OwnerKey = 'state';
  let bestVal = -1;
  for (const key of OWNER_TIE_ORDER) {
    const val = Math.trunc(equity[key]);
    if (val > bestVal) {
      bestVal = val;
      best = key;
    }
  }
  return best;
}

/**
 * Deterministic proportional integer-cent split.
 * Floor each share; remainder (0..3 cents) goes to the largest owner
 * (tie-break: state, elites, specialists, workers).
 */
export function splitProportionalCents(totalCents: number, equity: EquityMap): EquityMap {
  const amount = Math.max(0, Math.trunc(totalCents));
  const out = makeEmptyEquity();
  if (amount === 0) return out;
  const sum = totalEquityCents(equity);
  if (sum <= 0) {
    out.elites = amount;
    return out;
  }

  const amtBig = BigInt(amount);
  const sumBig = BigInt(sum);
  out.state = Number((amtBig * BigInt(Math.max(0, Math.trunc(equity.state)))) / sumBig);
  out.workers = Number((amtBig * BigInt(Math.max(0, Math.trunc(equity.workers)))) / sumBig);
  out.specialists = Number((amtBig * BigInt(Math.max(0, Math.trunc(equity.specialists)))) / sumBig);
  out.elites = Number((amtBig * BigInt(Math.max(0, Math.trunc(equity.elites)))) / sumBig);

  const rem = amount - (out.state + out.workers + out.specialists + out.elites);
  if (rem > 0) {
    const winner = getLargestOwner(equity);
    out[winner] += rem;
  }
  return out;
}

/**
 * Proportionally write down (or scale) equity when units degrade/close.
 * Preserves relative shares with exact integer remainder going to largest owner.
 */
export function scaleEquityProportionally(
  equity: EquityMap,
  nextUnits: number,
  prevUnits: number
): EquityMap {
  if (nextUnits <= 0 || prevUnits <= 0) {
    return makeEmptyEquity();
  }
  if (nextUnits >= prevUnits) {
    return {
      state: Math.trunc(equity.state),
      workers: Math.trunc(equity.workers),
      specialists: Math.trunc(equity.specialists),
      elites: Math.trunc(equity.elites),
    };
  }
  const sum = totalEquityCents(equity);
  const targetTotal = Math.max(0, Math.round((sum * nextUnits) / prevUnits));
  if (targetTotal === 0) return makeEmptyEquity();
  return splitProportionalCents(targetTotal, equity);
}

/** Ensure city.classes exists, migrates legacy balances losslessly, and keeps mirrors in sync. */
export function ensureCityClasses(city: City): CityClasses {
  const totalPop = Math.max(0, Math.round(city.pop ?? 0));
  if (!city.classes) {
    // Default proportional split when migrating legacy saves without pre-start asset sizing.
    const elitesPop = totalPop > 0 ? Math.max(0, Math.round(totalPop * 0.05)) : 0;
    const specPop = totalPop > 0 ? Math.max(0, Math.round(totalPop * 0.20)) : 0;
    const workersPop = Math.max(0, totalPop - elitesPop - specPop);

    const legacyCitCents = Number.isInteger(city.privateEco?.citizenCreditsCents)
      ? Math.max(0, Math.trunc(city.privateEco.citizenCreditsCents))
      : Math.max(0, Math.round((city.privateEco?.citizenCredits ?? 0) * CENTS_PER_CREDIT));
    const legacyPoolCents = Number.isInteger(city.privateEco?.regionalPoolCents)
      ? Math.max(0, Math.trunc(city.privateEco.regionalPoolCents))
      : Math.max(0, Math.round((city.privateEco?.regionalPool ?? 0) * CENTS_PER_CREDIT));

    const workersWallet = Math.round(legacyCitCents * 0.60);
    const specWallet = Math.round(legacyCitCents * 0.28);
    const elitesWallet = Math.max(0, legacyCitCents - workersWallet - specWallet);

    const workers = makeEmptyClassState('workers', workersPop);
    const specialists = makeEmptyClassState('specialists', specPop);
    const elites = makeEmptyClassState('elites', elitesPop);

    workers.walletCents = workersWallet;
    specialists.walletCents = specWallet;
    elites.walletCents = elitesWallet;
    // Current privatePool maps strictly to elites.investPoolCents
    elites.investPoolCents = legacyPoolCents;

    city.classes = { workers, specialists, elites };
  } else {
    for (const k of ['workers', 'specialists', 'elites'] as SocialClassKey[]) {
      const cls = city.classes[k] ?? makeEmptyClassState(k, 0);
      cls.pop = Math.max(0, Math.round(cls.pop ?? 0));
      cls.walletCents = Math.max(0, Math.trunc(cls.walletCents ?? 0));
      cls.investPoolCents = Math.max(0, Math.trunc(cls.investPoolCents ?? 0));
      cls.savingsRate = Number.isFinite(cls.savingsRate) ? cls.savingsRate : DEFAULT_CLASS_PARAMS[k].savingsRate;
      cls.taxRate = Number.isFinite(cls.taxRate) ? cls.taxRate : DEFAULT_CLASS_PARAMS[k].taxRate;
      cls.spendRate = Number.isFinite(cls.spendRate) ? cls.spendRate : DEFAULT_CLASS_PARAMS[k].spendRate;
      city.classes[k] = cls;
    }
  }
  syncCityLegacyMirrors(city);
  return city.classes;
}

/** Sync legacy citizenCredits / regionalPool display mirrors strictly from city.classes. */
export function syncCityLegacyMirrors(city: City): void {
  if (!city.classes || !city.privateEco) return;
  const totalWallets =
    Math.trunc(city.classes.workers.walletCents) +
    Math.trunc(city.classes.specialists.walletCents) +
    Math.trunc(city.classes.elites.walletCents);
  const elitePool = Math.trunc(city.classes.elites.investPoolCents);
  city.privateEco.citizenCreditsCents = totalWallets;
  city.privateEco.regionalPoolCents = elitePool;
  city.privateEco.citizenCredits = fromCents(totalWallets);
  city.privateEco.regionalPool = fromCents(elitePool);
}

/** Sync city.pop strictly as the sum of the three class populations. */
export function syncCityPopFromClasses(city: City): void {
  if (!city.classes) return;
  city.pop =
    Math.max(0, Math.round(city.classes.workers.pop)) +
    Math.max(0, Math.round(city.classes.specialists.pop)) +
    Math.max(0, Math.round(city.classes.elites.pop));
}

/** Adjust city.pop externally (e.g. births/deaths/migration) proportionally or into workers. */
export function applyCityPopDelta(city: City, delta: number, targetClass?: SocialClassKey): void {
  const classes = ensureCityClasses(city);
  const d = Math.round(delta);
  if (d === 0) return;
  if (targetClass) {
    classes[targetClass].pop = Math.max(0, classes[targetClass].pop + d);
    syncCityPopFromClasses(city);
    return;
  }
  if (d > 0) {
    // New arrivals/births enter workers by default (bottom of pyramid)
    classes.workers.pop += d;
  } else {
    let rem = Math.abs(d);
    const total = Math.max(1, classes.workers.pop + classes.specialists.pop + classes.elites.pop);
    const wTake = Math.min(classes.workers.pop, Math.round((rem * classes.workers.pop) / total));
    classes.workers.pop -= wTake;
    rem -= wTake;
    const sTake = Math.min(classes.specialists.pop, Math.round((rem * classes.specialists.pop) / Math.max(1, classes.specialists.pop + classes.elites.pop)));
    classes.specialists.pop -= sTake;
    rem -= sTake;
    const eTake = Math.min(classes.elites.pop, rem);
    classes.elites.pop -= eTake;
    rem -= eTake;
    if (rem > 0) {
      const extraW = Math.min(classes.workers.pop, rem);
      classes.workers.pop -= extraW;
      rem -= extraW;
    }
    if (rem > 0) {
      const extraS = Math.min(classes.specialists.pop, rem);
      classes.specialists.pop -= extraS;
    }
  }
  syncCityPopFromClasses(city);
}

/** Reset per-class turn flow telemetry before a simulation pass. */
export function resetCityClassTurnTelemetry(city: City): void {
  const classes = ensureCityClasses(city);
  for (const k of ['workers', 'specialists', 'elites'] as SocialClassKey[]) {
    const cls = classes[k];
    cls.lastWagesCents = 0;
    cls.lastDividendsCents = 0;
    cls.lastTaxPaidCents = 0;
    cls.lastSavingsTransferCents = 0;
    cls.lastBaseConsumptionCents = 0;
    cls.lastExtraConsumptionCents = 0;
  }
  city.lastClassMobility = [];
}

/** Total liquid cash across all 3 class wallets in integer cents. */
export function getCityTotalClassWalletsCents(city: City): number {
  const classes = ensureCityClasses(city);
  return (
    Math.trunc(classes.workers.walletCents) +
    Math.trunc(classes.specialists.walletCents) +
    Math.trunc(classes.elites.walletCents)
  );
}

/** Total investment capital across all 3 class investPools in integer cents. */
export function getCityTotalClassInvestPoolsCents(city: City): number {
  const classes = ensureCityClasses(city);
  return (
    Math.trunc(classes.workers.investPoolCents) +
    Math.trunc(classes.specialists.investPoolCents) +
    Math.trunc(classes.elites.investPoolCents)
  );
}

export type WalletRef =
  | { kind: 'state'; faction: number }
  | { kind: 'classWallet'; cityId: string; classKey: SocialClassKey }
  | { kind: 'investPool'; cityId: string; classKey: SocialClassKey }
  /** Compatibility alias -> investPool.elites */
  | { kind: 'privatePool'; cityId: string }
  /** Compatibility alias -> wallet.workers */
  | { kind: 'citizens'; cityId: string }
  | { kind: 'asset'; assetId: string }
  | { kind: 'assetBuffer'; assetId: string }
  | { kind: 'village'; villageId: string };

function getCityById(state: GameState, cityId: string) {
  return state.cities.find((c) => c.id === cityId);
}

function getAssetById(state: GameState, assetId: string): PropertyAsset | undefined {
  return state.assets.find((a) => a.id === assetId);
}

function getVillageById(state: GameState, villageId: string) {
  return (state.villages ?? []).find((v) => v.id === villageId);
}

/** Canonicalize compatibility aliases to authoritative wallet keys so double-entry never diverges. */
export function canonicalizeWalletRef(ref: WalletRef): WalletRef {
  if (ref.kind === 'privatePool') {
    return { kind: 'investPool', cityId: ref.cityId, classKey: 'elites' };
  }
  if (ref.kind === 'citizens') {
    return { kind: 'classWallet', cityId: ref.cityId, classKey: 'workers' };
  }
  return ref;
}

/** Ensure integer cent backing fields are initialized on faction treasury, city classes, and assets. */
export function ensureStateMoneyCents(state: GameState): void {
  if (!Array.isArray(state.treasuryCents)) {
    state.treasuryCents = state.players.map((_, i) =>
      Math.round((state.stockpiles?.[i]?.derived?.credits ?? 0) * CENTS_PER_CREDIT)
    );
  }
  for (let i = 0; i < state.players.length; i++) {
    if (!Number.isInteger(state.treasuryCents[i])) {
      state.treasuryCents[i] = Math.max(0, Math.round(state.treasuryCents[i] ?? 0));
    }
    if (state.stockpiles?.[i]?.derived) {
      state.stockpiles[i].derived.credits = fromCents(state.treasuryCents[i]);
    }
  }
  for (const tile of state.tiles ?? []) {
    if (tile.ruins) {
      if (!Number.isInteger(tile.ruins.creditsCents)) {
        tile.ruins.creditsCents = Math.max(0, Math.round((tile.ruins.credits ?? 0) * CENTS_PER_CREDIT));
      }
      tile.ruins.credits = fromCents(tile.ruins.creditsCents ?? 0);
    }
  }
  for (const city of state.cities) {
    ensureCityClasses(city);
  }
  if (!Array.isArray(state.assets)) {
    state.assets = [];
  }
  for (const asset of state.assets) {
    asset.cashCents = Math.trunc(asset.cashCents ?? 0);
    asset.investmentBufferCents = Math.max(0, Math.trunc(asset.investmentBufferCents ?? 0));
    asset.equityCents = normalizeEquityMap(asset.equityCents);
  }
  for (const village of state.villages ?? []) {
    if (!Number.isInteger(village.creditsCents)) {
      village.creditsCents = Math.max(5000, Math.round((village.pop ?? 5000) * 12));
    }
  }
}

export function syncDisplayCreditsFromCents(state: GameState): void {
  for (let i = 0; i < state.players.length; i++) {
    const cents = Math.trunc(state.treasuryCents[i] ?? 0);
    state.treasuryCents[i] = cents;
    if (state.stockpiles?.[i]?.derived) {
      state.stockpiles[i].derived.credits = fromCents(cents);
    }
  }
  for (const city of state.cities) {
    ensureCityClasses(city);
    syncCityLegacyMirrors(city);
  }
}

export function getWalletBalanceCents(state: GameState, rawRef: WalletRef): number {
  const ref = canonicalizeWalletRef(rawRef);
  switch (ref.kind) {
    case 'state':
      return Math.trunc(state.treasuryCents[ref.faction] ?? 0);
    case 'classWallet': {
      const c = getCityById(state, ref.cityId);
      if (!c) return 0;
      return Math.trunc(ensureCityClasses(c)[ref.classKey].walletCents);
    }
    case 'investPool': {
      const c = getCityById(state, ref.cityId);
      if (!c) return 0;
      return Math.trunc(ensureCityClasses(c)[ref.classKey].investPoolCents);
    }
    case 'asset': {
      const a = getAssetById(state, ref.assetId);
      return a ? Math.trunc(a.cashCents) : 0;
    }
    case 'assetBuffer': {
      const a = getAssetById(state, ref.assetId);
      return a ? Math.trunc(a.investmentBufferCents) : 0;
    }
    case 'village': {
      const v = getVillageById(state, ref.villageId);
      return v ? Math.trunc(v.creditsCents ?? 0) : 0;
    }
    default:
      return 0;
  }
}

function addWalletBalanceCents(state: GameState, rawRef: WalletRef, deltaCents: number): void {
  const ref = canonicalizeWalletRef(rawRef);
  const delta = assertIntCents(deltaCents, `addWallet:${ref.kind}`);
  switch (ref.kind) {
    case 'state': {
      const next = Math.trunc(state.treasuryCents[ref.faction] ?? 0) + delta;
      state.treasuryCents[ref.faction] = next;
      if (state.stockpiles?.[ref.faction]?.derived) {
        state.stockpiles[ref.faction].derived.credits = fromCents(next);
      }
      return;
    }
    case 'classWallet': {
      const c = getCityById(state, ref.cityId);
      if (!c) throw new Error(`Unknown city for classWallet: ${ref.cityId}`);
      const cls = ensureCityClasses(c)[ref.classKey];
      cls.walletCents = Math.trunc(cls.walletCents) + delta;
      syncCityLegacyMirrors(c);
      return;
    }
    case 'investPool': {
      const c = getCityById(state, ref.cityId);
      if (!c) throw new Error(`Unknown city for investPool: ${ref.cityId}`);
      const cls = ensureCityClasses(c)[ref.classKey];
      cls.investPoolCents = Math.trunc(cls.investPoolCents) + delta;
      syncCityLegacyMirrors(c);
      return;
    }
    case 'asset': {
      const a = getAssetById(state, ref.assetId);
      if (!a) throw new Error(`Unknown asset for cash wallet: ${ref.assetId}`);
      a.cashCents = Math.trunc(a.cashCents) + delta;
      return;
    }
    case 'assetBuffer': {
      const a = getAssetById(state, ref.assetId);
      if (!a) throw new Error(`Unknown asset for buffer wallet: ${ref.assetId}`);
      a.investmentBufferCents = Math.trunc(a.investmentBufferCents) + delta;
      return;
    }
    case 'village': {
      const v = getVillageById(state, ref.villageId);
      if (!v) throw new Error(`Unknown village for wallet: ${ref.villageId}`);
      v.creditsCents = Math.trunc(v.creditsCents ?? 0) + delta;
      return;
    }
  }
}

export function walletRefKey(rawRef: WalletRef): string {
  const ref = canonicalizeWalletRef(rawRef);
  switch (ref.kind) {
    case 'state':
      return `state:${ref.faction}`;
    case 'classWallet':
      return `wallet:${ref.classKey}:${ref.cityId}`;
    case 'investPool':
      return `investPool:${ref.classKey}:${ref.cityId}`;
    case 'asset':
      return `asset:${ref.assetId}`;
    case 'assetBuffer':
      return `assetBuffer:${ref.assetId}`;
    case 'village':
      return `village:${ref.villageId}`;
    default:
      return 'external';
  }
}

export interface TransferOptions {
  /** If true, cap the transfer to available balance (>= 0) instead of allowing negative or throwing. */
  capToAvailable?: boolean;
  /** If true, permit the source wallet to go temporarily negative (used ONLY for asset settlement before loss resolution). */
  allowNegative?: boolean;
  /** Optional ledger array to record every exact transfer. */
  ledger?: MoneyTransferRecord[];
}

/**
 * Single unified monetary transfer primitive.
 * Enforces strict integer cents, exact double-entry conservation (debit == credit).
 */
export function transfer(
  state: GameState,
  from: WalletRef,
  to: WalletRef,
  amountCents: number,
  reason: string,
  opts?: TransferOptions
): number {
  const requested = Math.max(0, Math.trunc(amountCents));
  if (requested === 0) return 0;
  if (walletRefKey(from) === walletRefKey(to)) return 0;

  let actual = requested;
  if (!opts?.allowNegative) {
    const avail = Math.max(0, getWalletBalanceCents(state, from));
    if (opts?.capToAvailable) {
      actual = Math.min(requested, avail);
    } else if (avail < requested) {
      actual = avail;
    }
  }
  if (actual <= 0) return 0;

  addWalletBalanceCents(state, from, -actual);
  addWalletBalanceCents(state, to, actual);

  if (opts?.ledger) {
    opts.ledger.push({
      turn: state.turn,
      from: walletRefKey(from),
      to: walletRefKey(to),
      amountCents: actual,
      reason,
    });
  }
  return actual;
}

/**
 * Credit pre-existing ancient credits salvaged from a map ruins tile to a wallet.
 * Enforces integer cents and logs the exact origin hex in the ledger.
 */
export function creditFromRuinsCents(
  state: GameState,
  to: WalletRef,
  amountCents: number,
  sourceHexId: string,
  reason: string,
  ledger?: MoneyTransferRecord[]
): number {
  const actual = Math.max(0, Math.trunc(amountCents));
  if (actual === 0) return 0;
  addWalletBalanceCents(state, to, actual);
  if (ledger) {
    ledger.push({
      turn: state.turn,
      from: `ruins:${sourceHexId}`,
      to: walletRefKey(to),
      amountCents: actual,
      reason,
    });
  }
  return actual;
}

/**
 * Compute the exact total money in the entire world:
 * treasury + all 3 class wallets + all 3 class investPools + asset cash + asset buffers + villages.
 */
export function sumAllMoneyCents(state: GameState): number {
  let total = 0;
  for (let i = 0; i < (state.treasuryCents?.length ?? 0); i++) {
    total += Math.trunc(state.treasuryCents[i] ?? 0);
  }
  for (const city of state.cities) {
    if (city.classes) {
      for (const k of ['workers', 'specialists', 'elites'] as SocialClassKey[]) {
        total += Math.trunc(city.classes[k].walletCents ?? 0);
        total += Math.trunc(city.classes[k].investPoolCents ?? 0);
      }
    } else {
      total += Math.trunc(city.privateEco.citizenCreditsCents ?? 0);
      total += Math.trunc(city.privateEco.regionalPoolCents ?? 0);
    }
  }
  for (const asset of state.assets ?? []) {
    total += Math.trunc(asset.cashCents ?? 0);
    total += Math.trunc(asset.investmentBufferCents ?? 0);
  }
  for (const village of state.villages ?? []) {
    total += Math.trunc(village.creditsCents ?? 0);
  }
  return total;
}

/** Compute total money belonging to a single city's closed economy (for neutral-city conservation checks). */
export function sumCityMoneyCents(state: GameState, cityId: string): number {
  const city = getCityById(state, cityId);
  if (!city) return 0;
  const classes = ensureCityClasses(city);
  let total = 0;
  for (const k of ['workers', 'specialists', 'elites'] as SocialClassKey[]) {
    total += Math.trunc(classes[k].walletCents ?? 0);
    total += Math.trunc(classes[k].investPoolCents ?? 0);
  }
  for (const asset of state.assets ?? []) {
    if (asset.cityId === cityId) {
      total += Math.trunc(asset.cashCents ?? 0);
      total += Math.trunc(asset.investmentBufferCents ?? 0);
    }
  }
  return total;
}

/** Capital wallet used for investing, expanding, equity trades, loss_calls, and liquidation. */
export function getOwnerWallet(city: { id: string; owner: number }, owner: OwnerKey): WalletRef | null {
  if (owner === 'state') {
    if (city.owner < 0) return null; // neutral city has state equity === 0
    return { kind: 'state', faction: city.owner };
  }
  return { kind: 'investPool', cityId: city.id, classKey: owner };
}

/** Income wallet receiving asset dividends (class wallets for private owners, treasury for state). */
export function getOwnerDividendWallet(city: { id: string; owner: number }, owner: OwnerKey): WalletRef | null {
  if (owner === 'state') {
    if (city.owner < 0) return null;
    return { kind: 'state', faction: city.owner };
  }
  return { kind: 'classWallet', cityId: city.id, classKey: owner };
}

/** Immediately transfer savings share from a class wallet into its investPool (zero drift). */
export function transferClassSavings(
  state: GameState,
  city: City,
  classKey: SocialClassKey,
  grossInflowCents: number,
  reason: string,
  ledger?: MoneyTransferRecord[],
  reserveCents = 0
): number {
  const cls = ensureCityClasses(city)[classKey];
  const effectiveRate = Math.max(
    0,
    Math.min(MAX_CLASS_SAVINGS_RATE[classKey], Math.min(1, cls.savingsRate))
  );
  const rawAsk = Math.max(0, Math.round(grossInflowCents * effectiveRate));
  if (rawAsk <= 0) return 0;
  const freeWallet = Math.max(0, Math.trunc(cls.walletCents) - Math.max(0, Math.trunc(reserveCents)));
  const amount = Math.min(rawAsk, freeWallet);
  if (amount <= 0) return 0;
  const paid = transfer(
    state,
    { kind: 'classWallet', cityId: city.id, classKey },
    { kind: 'investPool', cityId: city.id, classKey },
    amount,
    reason,
    { capToAvailable: true, ledger }
  );
  cls.lastSavingsTransferCents += paid;
  return paid;
}
