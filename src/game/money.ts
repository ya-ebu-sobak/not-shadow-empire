import type { EquityMap, GameState, MoneyTransferRecord, OwnerKey, PropertyAsset } from './types';

export const CENTS_PER_CREDIT = 100;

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

export const OWNER_TIE_ORDER: readonly OwnerKey[] = ['state', 'privatePool', 'citizens'];

export function makeEmptyEquity(): EquityMap {
  return { state: 0, privatePool: 0, citizens: 0 };
}

export function totalEquityCents(equity: EquityMap): number {
  return Math.trunc(equity.state) + Math.trunc(equity.privatePool) + Math.trunc(equity.citizens);
}

/** Ownership shares are NEVER stored; always derived on demand as equity_i / sum(equity). */
export function getOwnershipShares(equity: EquityMap): {
  state: number;
  privatePool: number;
  citizens: number;
} {
  const total = totalEquityCents(equity);
  if (total <= 0) {
    return { state: 0, privatePool: 0, citizens: 0 };
  }
  return {
    state: equity.state / total,
    privatePool: equity.privatePool / total,
    citizens: equity.citizens / total,
  };
}

/** Pick the largest owner; tie-break deterministically: state -> privatePool -> citizens. */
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
 * Floor each share; remainder (0..2 cents) goes to the largest owner
 * (tie-break: state, then privatePool, then citizens).
 */
export function splitProportionalCents(totalCents: number, equity: EquityMap): EquityMap {
  const amount = Math.max(0, Math.trunc(totalCents));
  const out = makeEmptyEquity();
  if (amount === 0) return out;
  const sum = totalEquityCents(equity);
  if (sum <= 0) {
    out.privatePool = amount;
    return out;
  }

  // Use BigInt-safe integer multiplication to prevent overflow at large asset valuations
  const amtBig = BigInt(amount);
  const sumBig = BigInt(sum);
  out.state = Number((amtBig * BigInt(Math.max(0, Math.trunc(equity.state)))) / sumBig);
  out.privatePool = Number((amtBig * BigInt(Math.max(0, Math.trunc(equity.privatePool)))) / sumBig);
  out.citizens = Number((amtBig * BigInt(Math.max(0, Math.trunc(equity.citizens)))) / sumBig);

  const rem = amount - (out.state + out.privatePool + out.citizens);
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
      privatePool: Math.trunc(equity.privatePool),
      citizens: Math.trunc(equity.citizens),
    };
  }
  const sum = totalEquityCents(equity);
  const targetTotal = Math.max(0, Math.round((sum * nextUnits) / prevUnits));
  if (targetTotal === 0) return makeEmptyEquity();
  return splitProportionalCents(targetTotal, equity);
}

export type WalletRef =
  | { kind: 'state'; faction: number }
  | { kind: 'privatePool'; cityId: string }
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

/** Ensure integer cent backing fields are initialized on faction treasury, city wallets, and assets. */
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
    if (!Number.isInteger(city.privateEco.citizenCreditsCents)) {
      city.privateEco.citizenCreditsCents = Math.max(
        0,
        Math.round((city.privateEco.citizenCredits ?? 0) * CENTS_PER_CREDIT)
      );
    }
    if (!Number.isInteger(city.privateEco.regionalPoolCents)) {
      city.privateEco.regionalPoolCents = Math.max(
        0,
        Math.round((city.privateEco.regionalPool ?? 0) * CENTS_PER_CREDIT)
      );
    }
    city.privateEco.citizenCredits = fromCents(city.privateEco.citizenCreditsCents);
    city.privateEco.regionalPool = fromCents(city.privateEco.regionalPoolCents);
  }
  if (!Array.isArray(state.assets)) {
    state.assets = [];
  }
  for (const asset of state.assets) {
    asset.cashCents = Math.trunc(asset.cashCents ?? 0);
    asset.investmentBufferCents = Math.max(0, Math.trunc(asset.investmentBufferCents ?? 0));
    asset.equityCents = {
      state: Math.max(0, Math.trunc(asset.equityCents?.state ?? 0)),
      privatePool: Math.max(0, Math.trunc(asset.equityCents?.privatePool ?? 0)),
      citizens: Math.max(0, Math.trunc(asset.equityCents?.citizens ?? 0)),
    };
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
    city.privateEco.citizenCreditsCents = Math.trunc(city.privateEco.citizenCreditsCents ?? 0);
    city.privateEco.regionalPoolCents = Math.trunc(city.privateEco.regionalPoolCents ?? 0);
    city.privateEco.citizenCredits = fromCents(city.privateEco.citizenCreditsCents);
    city.privateEco.regionalPool = fromCents(city.privateEco.regionalPoolCents);
  }
}

export function getWalletBalanceCents(state: GameState, ref: WalletRef): number {
  switch (ref.kind) {
    case 'state':
      return Math.trunc(state.treasuryCents[ref.faction] ?? 0);
    case 'privatePool': {
      const c = getCityById(state, ref.cityId);
      return c ? Math.trunc(c.privateEco.regionalPoolCents) : 0;
    }
    case 'citizens': {
      const c = getCityById(state, ref.cityId);
      return c ? Math.trunc(c.privateEco.citizenCreditsCents) : 0;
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
  }
}

function addWalletBalanceCents(state: GameState, ref: WalletRef, deltaCents: number): void {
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
    case 'privatePool': {
      const c = getCityById(state, ref.cityId);
      if (!c) throw new Error(`Unknown city for privatePool wallet: ${ref.cityId}`);
      c.privateEco.regionalPoolCents = Math.trunc(c.privateEco.regionalPoolCents) + delta;
      c.privateEco.regionalPool = fromCents(c.privateEco.regionalPoolCents);
      return;
    }
    case 'citizens': {
      const c = getCityById(state, ref.cityId);
      if (!c) throw new Error(`Unknown city for citizens wallet: ${ref.cityId}`);
      c.privateEco.citizenCreditsCents = Math.trunc(c.privateEco.citizenCreditsCents) + delta;
      c.privateEco.citizenCredits = fromCents(c.privateEco.citizenCreditsCents);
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

export function walletRefKey(ref: WalletRef): string {
  switch (ref.kind) {
    case 'state':
      return `state:${ref.faction}`;
    case 'privatePool':
      return `privatePool:${ref.cityId}`;
    case 'citizens':
      return `citizens:${ref.cityId}`;
    case 'asset':
      return `asset:${ref.assetId}`;
    case 'assetBuffer':
      return `assetBuffer:${ref.assetId}`;
    case 'village':
      return `village:${ref.villageId}`;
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
 * Enforces strict integer cents, exact double-entry conservation (debit == credit),
 * and zero "external" sinks for militia, construction, or neutral cities.
 * Returns the exact integer cents transferred.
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

/** Compute the exact total money in the entire world (all treasuries, cities, and assets) in integer cents. */
export function sumAllMoneyCents(state: GameState): number {
  let total = 0;
  for (let i = 0; i < (state.treasuryCents?.length ?? 0); i++) {
    total += Math.trunc(state.treasuryCents[i] ?? 0);
  }
  for (const city of state.cities) {
    total += Math.trunc(city.privateEco.citizenCreditsCents ?? 0);
    total += Math.trunc(city.privateEco.regionalPoolCents ?? 0);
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
  let total =
    Math.trunc(city.privateEco.citizenCreditsCents ?? 0) +
    Math.trunc(city.privateEco.regionalPoolCents ?? 0);
  for (const asset of state.assets ?? []) {
    if (asset.cityId === cityId) {
      total += Math.trunc(asset.cashCents ?? 0);
      total += Math.trunc(asset.investmentBufferCents ?? 0);
    }
  }
  return total;
}

export function getOwnerWallet(city: { id: string; owner: number }, owner: OwnerKey): WalletRef | null {
  if (owner === 'state') {
    if (city.owner < 0) return null; // neutral city has state equity === 0
    return { kind: 'state', faction: city.owner };
  }
  if (owner === 'privatePool') return { kind: 'privatePool', cityId: city.id };
  return { kind: 'citizens', cityId: city.id };
}
