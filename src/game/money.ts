import type {
  City,
  CityClasses,
  EquityMap,
  GameState,
  MoneyFlowStage,
  MoneyTransferRecord,
  OwnerKey,
  PropertyAsset,
  SocialClassKey,
  SocialClassState,
} from './types';
import { ensureCityWageRates, splitBuilderWageCents } from './wages';

export const CENTS_PER_CREDIT = 100;

export const DEFAULT_CLASS_PARAMS: Record<
  SocialClassKey,
  { savingsRate: number; taxRate: number; spendRate: number }
> = {
  workers: { savingsRate: 0.03, taxRate: 0, spendRate: 0.22 },
  specialists: { savingsRate: 0.04, taxRate: 0, spendRate: 0.16 },
  elites: { savingsRate: 0.12, taxRate: 0, spendRate: 0.12 },
};

export type TreasuryIncomeCategory =
  | 'income_tax'
  | 'trade_tax'
  | 'dividends'
  | 'service_fees'
  | 'other';

export const TREASURY_INCOME_CATEGORY_LABELS: Record<TreasuryIncomeCategory, string> = {
  income_tax: 'Подоходный налог',
  trade_tax: 'Торговый налог',
  dividends: 'Дивиденды государства',
  service_fees: 'Сборы с сервисных активов',
  other: 'Прочее',
};

const SERVICE_SECTOR_KEYS = new Set([
  'hospital',
  'security_hq',
  'entertainment_hub',
  'housing',
  'city_logistics',
  'warehouse',
  'truck_station',
  'depot',
  'solar_panel',
  'wind_turbine',
  'thermal_plant',
  'bio_power',
]);

/** Classify any incoming treasury transfer reason into a standard reporting category. */
export function classifyTreasuryIncomeReason(reason: string): TreasuryIncomeCategory {
  if (/^income_tax:/i.test(reason)) return 'income_tax';
  if (/^dividend:/i.test(reason)) return 'dividends';
  if (/^service:|^energy_tariff:|^logistics_tariff:/i.test(reason)) return 'service_fees';
  if (/^police_refund:/i.test(reason)) return 'service_fees';
  if (/^police_takeover:/i.test(reason)) return 'other';
  if (/^tax:/i.test(reason)) {
    const sector = reason.split(':')[1] ?? '';
    if (SERVICE_SECTOR_KEYS.has(sector)) return 'service_fees';
    return 'trade_tax';
  }
  if (/^village_tax:|sales_tax/i.test(reason)) return 'trade_tax';
  return 'other';
}

export const POLICE_UPKEEP_REASON_PREFIX = 'police_upkeep';
export const POLICE_REFUND_REASON_PREFIX = 'police_refund';
export const POLICE_TAKEOVER_REASON_PREFIX = 'police_takeover';

/** Build transfer reason for police upkeep collection from owner's regular wallet/treasury. */
export function makePoliceUpkeepReason(assetId: string, owner: OwnerKey): string {
  return `${POLICE_UPKEEP_REASON_PREFIX}:${assetId}:${owner}`;
}

/** Build transfer reason for rounding remainder refund from police account back to contributor. */
export function makePoliceRefundReason(assetId: string, owner: OwnerKey): string {
  return `${POLICE_REFUND_REASON_PREFIX}:${assetId}:${owner}`;
}

/**
 * Hard caps on the share of gross class inflow moved to investPool per turn.
 * Keeps existing saves with higher legacy savingsRate from locking up their wallet.
 */
export const MAX_CLASS_SAVINGS_RATE: Record<SocialClassKey, number> = {
  workers: 0.03,
  specialists: 0.04,
  elites: 0.12,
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

export const OWNER_TIE_ORDER: readonly OwnerKey[] = ['state', 'workers', 'specialists', 'elites'];

/** Existing class keys present on city.classes (never invents missing classes). */
export function getExistingClassKeys(city: { classes?: CityClasses }): SocialClassKey[] {
  const out: SocialClassKey[] = [];
  if (!city.classes) return out;
  for (const k of ['workers', 'specialists', 'elites'] as SocialClassKey[]) {
    if (city.classes[k]) out.push(k);
  }
  return out;
}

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
    lastHousingPaidCents: 0,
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

/**
 * Ensure asset.investmentBufferByOwnerCents exists and sums strictly to asset.investmentBufferCents.
 * For legacy saves that already have investmentBufferCents > 0 without investmentBufferByOwnerCents,
 * attributes the buffer proportionally to equityCents (or live fallback owners) and records the
 * overlapping amount in legacyBufferAlreadyInEquityCents so spending/refunding never double-counts equity
 * and never alters total money balances (drift === 0).
 */
export function ensureAssetBufferByOwner(
  asset: PropertyAsset,
  city?: Pick<City, 'owner' | 'classes'>,
  liveOwnerKeys?: readonly OwnerKey[]
): EquityMap {
  const buf = Math.max(0, Math.trunc(asset.investmentBufferCents ?? 0));
  asset.investmentBufferCents = buf;
  const isNeutral = city !== undefined && city.owner < 0;
  const fallbackKeys: readonly OwnerKey[] =
    liveOwnerKeys && liveOwnerKeys.length > 0
      ? liveOwnerKeys
      : city
        ? ([
            ...(city.owner >= 0 ? (['state'] as OwnerKey[]) : []),
            ...getExistingClassKeys(city),
          ] as OwnerKey[])
        : OWNER_TIE_ORDER;

  const splitForAsset = (amount: number, weights: EquityMap): EquityMap =>
    city
      ? splitEquityCentsForCity(city, amount, weights, fallbackKeys, { excludeState: isNeutral })
      : splitProportionalCents(amount, weights, { order: OWNER_TIE_ORDER, fallbackOrder: fallbackKeys });

  if (!asset.investmentBufferByOwnerCents) {
    const migrated = buf > 0 ? splitForAsset(buf, asset.equityCents) : makeEmptyEquity();
    asset.investmentBufferByOwnerCents = migrated;
    if (buf > 0) {
      const legacy = makeEmptyEquity();
      let hasLegacyOverlap = false;
      for (const k of OWNER_TIE_ORDER) {
        const overlap = Math.min(
          Math.max(0, Math.trunc(migrated[k] ?? 0)),
          Math.max(0, Math.trunc(asset.equityCents[k] ?? 0))
        );
        legacy[k] = overlap;
        if (overlap > 0) hasLegacyOverlap = true;
      }
      if (hasLegacyOverlap) {
        asset.legacyBufferAlreadyInEquityCents = legacy;
      }
    }
    return migrated;
  }

  const normalized = normalizeEquityMap(asset.investmentBufferByOwnerCents);
  const sum = totalEquityCents(normalized);
  if (sum !== buf) {
    if (buf === 0) {
      asset.investmentBufferByOwnerCents = makeEmptyEquity();
    } else if (sum <= 0) {
      asset.investmentBufferByOwnerCents = splitForAsset(buf, asset.equityCents);
    } else if (buf > sum) {
      const extra = splitForAsset(buf - sum, normalized);
      for (const k of OWNER_TIE_ORDER) normalized[k] += extra[k];
      asset.investmentBufferByOwnerCents = normalized;
    } else {
      asset.investmentBufferByOwnerCents = splitForAsset(buf, normalized);
    }
  } else {
    asset.investmentBufferByOwnerCents = normalized;
  }
  if (asset.legacyBufferAlreadyInEquityCents) {
    const leg = normalizeEquityMap(asset.legacyBufferAlreadyInEquityCents);
    let any = false;
    for (const k of OWNER_TIE_ORDER) {
      leg[k] = Math.min(leg[k], asset.investmentBufferByOwnerCents[k]);
      if (leg[k] > 0) any = true;
    }
    asset.legacyBufferAlreadyInEquityCents = any ? leg : undefined;
  }
  return asset.investmentBufferByOwnerCents;
}

/** Record a newly transferred buffer deposit for `owner` without touching equityCents. */
export function depositAssetBufferByOwner(
  asset: PropertyAsset,
  owner: OwnerKey,
  amountCents: number,
  city?: Pick<City, 'owner' | 'classes'>
): void {
  const amt = Math.max(0, Math.trunc(amountCents));
  if (amt <= 0) return;
  if (!asset.investmentBufferByOwnerCents) {
    // Migrate uninitialized legacy buffer using the pre-deposit balance so `amt` belongs strictly to `owner`.
    const postBuf = Math.max(0, Math.trunc(asset.investmentBufferCents ?? 0));
    asset.investmentBufferCents = Math.max(0, postBuf - amt);
    const byOwner = ensureAssetBufferByOwner(asset, city);
    asset.investmentBufferCents = postBuf;
    byOwner[owner] = Math.max(0, Math.trunc(byOwner[owner] ?? 0)) + amt;
    return;
  }
  const byOwner = normalizeEquityMap(asset.investmentBufferByOwnerCents);
  byOwner[owner] = Math.max(0, Math.trunc(byOwner[owner] ?? 0)) + amt;
  asset.investmentBufferByOwnerCents = byOwner;
  ensureAssetBufferByOwner(asset, city);
}

/**
 * Deduct `spentCents` from `investmentBufferByOwnerCents` proportionally to unspent deposits
 * and credit `equityCreditCents` (builder wages book value) into `asset.equityCents` strictly
 * when a unit is actually constructed. Any overlapping `legacyBufferAlreadyInEquityCents`
 * is absorbed first to guarantee zero double counting on migrated saves.
 */
export function spendAssetBufferForUnits(
  asset: PropertyAsset,
  spentCents: number,
  equityCreditCents: number,
  preSpendByOwner: EquityMap,
  city?: Pick<City, 'owner' | 'classes'>,
  liveOwnerKeys?: readonly OwnerKey[]
): EquityMap {
  const spent = Math.max(0, Math.trunc(spentCents));
  const eqCreditTotal = Math.max(0, Math.trunc(equityCreditCents));
  const isNeutral = city !== undefined && city.owner < 0;
  const fallbackKeys: readonly OwnerKey[] =
    liveOwnerKeys && liveOwnerKeys.length > 0
      ? liveOwnerKeys
      : city
        ? ([
            ...(city.owner >= 0 ? (['state'] as OwnerKey[]) : []),
            ...getExistingClassKeys(city),
          ] as OwnerKey[])
        : OWNER_TIE_ORDER;
  const splitByWeights = (amount: number, weights: EquityMap): EquityMap =>
    city
      ? splitEquityCentsForCity(city, amount, weights, fallbackKeys, { excludeState: isNeutral })
      : splitProportionalCents(amount, weights, { order: OWNER_TIE_ORDER, fallbackOrder: fallbackKeys });

  const spentSplit = spent > 0 ? splitByWeights(spent, preSpendByOwner) : makeEmptyEquity();
  const nextBuf = normalizeEquityMap(preSpendByOwner);
  for (const k of OWNER_TIE_ORDER) {
    nextBuf[k] = Math.max(0, nextBuf[k] - spentSplit[k]);
  }
  asset.investmentBufferByOwnerCents = nextBuf;

  const equityAdded = makeEmptyEquity();
  if (eqCreditTotal > 0) {
    const creditWeights = totalEquityCents(spentSplit) > 0 ? spentSplit : preSpendByOwner;
    const creditSplit = splitByWeights(eqCreditTotal, creditWeights);
    const legacy = asset.legacyBufferAlreadyInEquityCents
      ? normalizeEquityMap(asset.legacyBufferAlreadyInEquityCents)
      : null;
    let legacyRemaining = false;
    for (const k of OWNER_TIE_ORDER) {
      let toAdd = creditSplit[k];
      if (toAdd <= 0) {
        if (legacy && legacy[k] > 0) legacyRemaining = true;
        continue;
      }
      if (legacy && legacy[k] > 0) {
        const absorbed = Math.min(legacy[k], toAdd);
        legacy[k] -= absorbed;
        toAdd -= absorbed;
        if (legacy[k] > 0) legacyRemaining = true;
      }
      if (toAdd > 0) {
        asset.equityCents[k] = Math.max(0, Math.trunc(asset.equityCents[k] ?? 0)) + toAdd;
        equityAdded[k] = toAdd;
      }
    }
    if (legacy) {
      asset.legacyBufferAlreadyInEquityCents = legacyRemaining ? legacy : undefined;
    }
  }
  // Reconcile exact target balance & clamp any remaining legacy overlap strictly against remaining buffer.
  ensureAssetBufferByOwner(asset, city, fallbackKeys);
  return equityAdded;
}

/**
 * Unwind a refunded buffer amount for `owner` from `investmentBufferByOwnerCents`.
 * If part of that owner's buffer came from a legacy save where it had already been
 * credited into `equityCents`, remove the matching portion from `legacyBufferAlreadyInEquityCents`
 * and `equityCents` (clamped >= 0) so phantom equity does not remain.
 */
export function unwindAssetBufferRefund(
  asset: PropertyAsset,
  owner: OwnerKey,
  refundedCents: number
): void {
  const amt = Math.max(0, Math.trunc(refundedCents));
  if (amt <= 0) return;
  if (asset.investmentBufferByOwnerCents) {
    const prev = Math.max(0, Math.trunc(asset.investmentBufferByOwnerCents[owner] ?? 0));
    asset.investmentBufferByOwnerCents[owner] = Math.max(0, prev - amt);
  }
  if (asset.legacyBufferAlreadyInEquityCents) {
    const leg = Math.max(0, Math.trunc(asset.legacyBufferAlreadyInEquityCents[owner] ?? 0));
    if (leg > 0) {
      const unwind = Math.min(leg, amt);
      asset.legacyBufferAlreadyInEquityCents[owner] = leg - unwind;
      asset.equityCents[owner] = Math.max(0, Math.trunc(asset.equityCents[owner] ?? 0) - unwind);
    }
    const anyLeft = OWNER_TIE_ORDER.some(
      (k) => Math.max(0, Math.trunc(asset.legacyBufferAlreadyInEquityCents?.[k] ?? 0)) > 0
    );
    if (!anyLeft) asset.legacyBufferAlreadyInEquityCents = undefined;
  }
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

/** Pick the largest owner; tie-break deterministically using explicit order. */
export function getLargestOwner(
  equity: EquityMap,
  order: readonly OwnerKey[] = OWNER_TIE_ORDER
): OwnerKey {
  let best: OwnerKey = order[0] ?? 'state';
  let bestVal = -1;
  for (const key of order) {
    const val = Math.max(0, Math.trunc(equity[key] ?? 0));
    if (val > bestVal) {
      bestVal = val;
      best = key;
    }
  }
  return best;
}

export interface SplitEquityOptions {
  /** Keys allowed to receive a share (deterministic order). */
  order?: readonly OwnerKey[];
  /** Keys used when weights sum to zero (equal split). Defaults to `order` or ['state']. */
  fallbackOrder?: readonly OwnerKey[];
}

/**
 * Deterministic proportional integer-cent split.
 * Floor each share; remainder goes to the largest owner (tie-break by explicit order).
 * When equity sums to zero, splits equally over the explicit fallback keys (never hardcoded elites).
 */
export function splitProportionalCents(
  totalCents: number,
  equity: EquityMap,
  opts?: SplitEquityOptions
): EquityMap {
  const amount = Math.max(0, Math.trunc(totalCents));
  const out = makeEmptyEquity();
  if (amount === 0) return out;
  const order = (opts?.order && opts.order.length > 0 ? opts.order : OWNER_TIE_ORDER).filter(
    (k, i, arr) => arr.indexOf(k) === i
  );
  const allowed = new Set<OwnerKey>(order);
  let sum = 0;
  for (const k of order) sum += Math.max(0, Math.trunc(equity[k] ?? 0));
  if (sum <= 0) {
    const fbRaw = opts?.fallbackOrder && opts.fallbackOrder.length > 0
      ? opts.fallbackOrder
      : order;
    const fb = fbRaw.filter((k, i, arr) => arr.indexOf(k) === i);
    if (fb.length === 0) {
      out.state = amount;
      return out;
    }
    const base = Math.floor(amount / fb.length);
    let rem = amount - base * fb.length;
    for (const k of fb) {
      out[k] = base;
      if (rem > 0) {
        out[k] += 1;
        rem -= 1;
      }
    }
    return out;
  }

  const amtBig = BigInt(amount);
  const sumBig = BigInt(sum);
  let assigned = 0;
  for (const k of order) {
    const w = Math.max(0, Math.trunc(equity[k] ?? 0));
    const share = w > 0 ? Number((amtBig * BigInt(w)) / sumBig) : 0;
    if (k === 'state') out.state = share;
    else if (k === 'workers') out.workers = share;
    else if (k === 'specialists') out.specialists = share;
    else out.elites = share;
    assigned += share;
  }
  const rem = amount - assigned;
  if (rem > 0) {
    const winner = getLargestOwner(equity, order);
    out[winner] += rem;
  }
  void allowed;
  return out;
}

/** Split using live owner keys for a city (excludes state for neutral, no elites hardcode). */
export function splitEquityCentsForCity(
  city: Pick<City, 'owner'>,
  amountCents: number,
  equity: EquityMap,
  liveOwnerKeys: readonly OwnerKey[],
  opts?: { excludeState?: boolean }
): EquityMap {
  const includeState = city.owner >= 0 && !opts?.excludeState;
  const order = OWNER_TIE_ORDER.filter(
    (k) => (k !== 'state' || includeState) && (k === 'state' || liveOwnerKeys.includes(k))
  );
  const effectiveOrder = order.length > 0
    ? order
    : (includeState ? (['state'] as OwnerKey[]) : liveOwnerKeys.slice(0, 1));
  const fallback = liveOwnerKeys.filter((k) => includeState || k !== 'state');
  const fb = (fallback.length > 0 ? fallback : effectiveOrder) as OwnerKey[];
  return splitProportionalCents(amountCents, equity, {
    order: effectiveOrder,
    fallbackOrder: fb,
  });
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
  ensureCityWageRates(city);
  const totalPop = Math.max(0, Math.round(city.pop ?? 0));
  if (city.classes && Object.keys(city.classes).length === 0) {
    city.classes = undefined;
  }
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
    for (const k of getExistingClassKeys(city)) {
      const cls = city.classes[k];
      if (!cls) continue;
      cls.pop = Math.max(0, Math.round(cls.pop ?? 0));
      cls.walletCents = Number.isFinite(cls.walletCents) ? Math.trunc(cls.walletCents) : 0;
      cls.investPoolCents = Math.max(0, Math.trunc(cls.investPoolCents ?? 0));
      cls.savingsRate = Number.isFinite(cls.savingsRate) ? cls.savingsRate : DEFAULT_CLASS_PARAMS[k].savingsRate;
      cls.taxRate = Number.isFinite(cls.taxRate) ? cls.taxRate : DEFAULT_CLASS_PARAMS[k].taxRate;
      cls.spendRate = Number.isFinite(cls.spendRate) ? cls.spendRate : DEFAULT_CLASS_PARAMS[k].spendRate;
      cls.lastHousingPaidCents = Number.isFinite(cls.lastHousingPaidCents)
        ? Math.max(0, Math.trunc(cls.lastHousingPaidCents))
        : 0;
    }
  }
  syncCityLegacyMirrors(city);
  return city.classes;
}

/** Sync legacy citizenCredits / regionalPool display mirrors strictly from existing city classes. */
export function syncCityLegacyMirrors(city: City): void {
  if (!city.classes || !city.privateEco) return;
  let totalWallets = 0;
  let totalInvest = 0;
  for (const k of getExistingClassKeys(city)) {
    const cls = city.classes[k];
    if (!cls) continue;
    totalWallets += Math.trunc(cls.walletCents ?? 0);
    totalInvest += Math.trunc(cls.investPoolCents ?? 0);
  }
  city.privateEco.citizenCreditsCents = totalWallets;
  city.privateEco.regionalPoolCents = totalInvest;
  city.privateEco.citizenCredits = fromCents(totalWallets);
  city.privateEco.regionalPool = fromCents(totalInvest);
}

/** Sync city.pop strictly as the sum of existing class populations. */
export function syncCityPopFromClasses(city: City): void {
  if (!city.classes) return;
  let pop = 0;
  for (const k of getExistingClassKeys(city)) {
    pop += Math.max(0, Math.round(city.classes[k]?.pop ?? 0));
  }
  city.pop = pop;
}

/** Adjust city.pop externally (e.g. births/deaths/migration) proportionally or into workers. */
export function applyCityPopDelta(city: City, delta: number, targetClass?: SocialClassKey): void {
  const classes = ensureCityClasses(city);
  const d = Math.round(delta);
  if (d === 0) return;
  if (targetClass) {
    if (classes[targetClass]) {
      classes[targetClass].pop = Math.max(0, classes[targetClass].pop + d);
      syncCityPopFromClasses(city);
      return;
    }
    // Target class absent: fall back to first existing class.
    const fallback = getExistingClassKeys(city)[0];
    if (fallback && classes[fallback]) classes[fallback].pop = Math.max(0, classes[fallback].pop + d);
    syncCityPopFromClasses(city);
    return;
  }
  const existing = getExistingClassKeys(city);
  if (d > 0) {
    // New arrivals/births enter workers by default (bottom of pyramid), else first existing class.
    const target = classes.workers ? 'workers' : existing[0];
    if (target && classes[target]) classes[target].pop += d;
  } else {
    let rem = Math.abs(d);
    const wPop = classes.workers?.pop ?? 0;
    const sPop = classes.specialists?.pop ?? 0;
    const ePop = classes.elites?.pop ?? 0;
    const total = Math.max(1, wPop + sPop + ePop);
    const wTake = Math.min(wPop, Math.round((rem * wPop) / total));
    if (classes.workers) classes.workers.pop -= wTake;
    rem -= wTake;
    const sTake = Math.min(sPop, Math.round((rem * sPop) / Math.max(1, sPop + ePop)));
    if (classes.specialists) classes.specialists.pop -= sTake;
    rem -= sTake;
    const eTake = Math.min(ePop, rem);
    if (classes.elites) classes.elites.pop -= eTake;
    rem -= eTake;
    if (rem > 0 && classes.workers) {
      const extraW = Math.min(classes.workers.pop, rem);
      classes.workers.pop -= extraW;
      rem -= extraW;
    }
    if (rem > 0 && classes.specialists) {
      const extraS = Math.min(classes.specialists.pop, rem);
      classes.specialists.pop -= extraS;
      rem -= extraS;
    }
    if (rem > 0) {
      for (const k of existing) {
        const cls = classes[k];
        if (!cls) continue;
        const take = Math.min(cls.pop, rem);
        cls.pop -= take;
        rem -= take;
        if (rem <= 0) break;
      }
    }
  }
  syncCityPopFromClasses(city);
}

/** Reset per-class turn flow telemetry before a simulation pass. */
export function resetCityClassTurnTelemetry(city: City): void {
  const classes = ensureCityClasses(city);
  for (const k of getExistingClassKeys(city)) {
    const cls = classes[k];
    if (!cls) continue;
    cls.lastWagesCents = 0;
    cls.lastDividendsCents = 0;
    cls.lastHousingPaidCents = 0;
    cls.lastTaxPaidCents = 0;
    cls.lastSavingsTransferCents = 0;
    cls.lastBaseConsumptionCents = 0;
    cls.lastExtraConsumptionCents = 0;
  }
  city.lastClassMobility = [];
}

/** Total liquid cash across all existing class wallets in integer cents. */
export function getCityTotalClassWalletsCents(city: City): number {
  const classes = ensureCityClasses(city);
  let total = 0;
  for (const k of getExistingClassKeys(city)) total += Math.trunc(classes[k]?.walletCents ?? 0);
  return total;
}

/** Total investment capital across all existing class investPools in integer cents. */
export function getCityTotalClassInvestPoolsCents(city: City): number {
  const classes = ensureCityClasses(city);
  let total = 0;
  for (const k of getExistingClassKeys(city)) total += Math.trunc(classes[k]?.investPoolCents ?? 0);
  return total;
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
    const city = state.cities.find((c) => c.id === asset.cityId);
    ensureAssetBufferByOwner(asset, city);
  }
  for (const village of state.villages ?? []) {
    if (!Number.isInteger(village.creditsCents)) {
      village.creditsCents = Math.max(5000, Math.round((village.pop ?? 5000) * 12));
    }
  }
}

export function syncDisplayCreditsFromCents(state: GameState): void {
  for (let i = 0; i < state.players.length; i++) {
    state.treasuryCents[i] = Math.trunc(state.treasuryCents[i] ?? 0);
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
      return Math.trunc(ensureCityClasses(c)[ref.classKey]?.walletCents ?? 0);
    }
    case 'investPool': {
      const c = getCityById(state, ref.cityId);
      if (!c) return 0;
      return Math.trunc(ensureCityClasses(c)[ref.classKey]?.investPoolCents ?? 0);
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
      return;
    }
    case 'classWallet': {
      const c = getCityById(state, ref.cityId);
      if (!c) throw new Error(`Unknown city for classWallet: ${ref.cityId}`);
      const cls = ensureCityClasses(c)[ref.classKey];
      if (!cls) return;
      cls.walletCents = Math.trunc(cls.walletCents) + delta;
      syncCityLegacyMirrors(c);
      return;
    }
    case 'investPool': {
      const c = getCityById(state, ref.cityId);
      if (!c) throw new Error(`Unknown city for investPool: ${ref.cityId}`);
      const cls = ensureCityClasses(c)[ref.classKey];
      if (!cls) return;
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
 * Single source of truth for the currently executing simulation phase.
 * Money transfers executed inside `withMoneyTransferStage` are tagged with the actual
 * phase, so stage audits never have to guess a phase from a reason string.
 */
let activeMoneyTransferStage: MoneyFlowStage | undefined;

export function withMoneyTransferStage<T>(stage: MoneyFlowStage | undefined, fn: () => T): T {
  const prev = activeMoneyTransferStage;
  activeMoneyTransferStage = stage;
  try {
    return fn();
  } finally {
    activeMoneyTransferStage = prev;
  }
}

export function getActiveMoneyTransferStage(): MoneyFlowStage | undefined {
  return activeMoneyTransferStage;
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
      stage: activeMoneyTransferStage,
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
      stage: activeMoneyTransferStage,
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
      for (const k of getExistingClassKeys(city)) {
        total += Math.trunc(city.classes[k]?.walletCents ?? 0);
        total += Math.trunc(city.classes[k]?.investPoolCents ?? 0);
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
  for (const k of getExistingClassKeys(city)) {
    total += Math.trunc(classes[k]?.walletCents ?? 0);
    total += Math.trunc(classes[k]?.investPoolCents ?? 0);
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
  if (!cls) return 0;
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

export interface BuilderWageTransferResult {
  paidCents: number;
  workersPaidCents: number;
  specialistsPaidCents: number;
}

/**
 * Transfer construction/upgrade/road labor wages from `payer` to the city's class wallets:
 * 75% to workers, 25% to specialists (exact integer cents, zero drift).
 */
export function transferBuilderWages(
  state: GameState,
  city: City,
  payer: WalletRef,
  totalCents: number,
  reason: string,
  opts?: { capToAvailable?: boolean; ledger?: MoneyTransferRecord[] }
): BuilderWageTransferResult {
  const target = Math.max(0, Math.trunc(totalCents));
  if (target <= 0) {
    return { paidCents: 0, workersPaidCents: 0, specialistsPaidCents: 0 };
  }
  const avail = opts?.capToAvailable === false ? target : Math.min(target, Math.max(0, getWalletBalanceCents(state, payer)));
  if (avail <= 0) {
    return { paidCents: 0, workersPaidCents: 0, specialistsPaidCents: 0 };
  }
  const { workersCents, specialistsCents } = splitBuilderWageCents(avail);
  const classes = ensureCityClasses(city);
  let workersPaidCents = 0;
  let specialistsPaidCents = 0;
  if (workersCents > 0) {
    const wClass: SocialClassKey = classes.workers ? 'workers' : classes.specialists ? 'specialists' : 'elites';
    workersPaidCents = transfer(
      state,
      payer,
      { kind: 'classWallet', cityId: city.id, classKey: wClass },
      workersCents,
      `${reason}:workers`,
      { capToAvailable: opts?.capToAvailable ?? true, ledger: opts?.ledger }
    );
  }
  if (specialistsCents > 0) {
    const sClass: SocialClassKey = classes.specialists ? 'specialists' : classes.workers ? 'workers' : 'elites';
    specialistsPaidCents = transfer(
      state,
      payer,
      { kind: 'classWallet', cityId: city.id, classKey: sClass },
      specialistsCents,
      `${reason}:specialists`,
      { capToAvailable: opts?.capToAvailable ?? true, ledger: opts?.ledger }
    );
  }
  return {
    paidCents: workersPaidCents + specialistsPaidCents,
    workersPaidCents,
    specialistsPaidCents,
  };
}

/** Refund previously paid builder wages back to `payer` from workers/specialists wallets. */
export function refundBuilderWages(
  state: GameState,
  city: City,
  payer: WalletRef,
  paid: BuilderWageTransferResult,
  reason: string,
  opts?: { ledger?: MoneyTransferRecord[] }
): void {
  const classes = ensureCityClasses(city);
  if (paid.workersPaidCents > 0) {
    const wClass: SocialClassKey = classes.workers ? 'workers' : classes.specialists ? 'specialists' : 'elites';
    transfer(
      state,
      { kind: 'classWallet', cityId: city.id, classKey: wClass },
      payer,
      paid.workersPaidCents,
      `${reason}:workers`,
      { capToAvailable: true, ledger: opts?.ledger }
    );
  }
  if (paid.specialistsPaidCents > 0) {
    const sClass: SocialClassKey = classes.specialists ? 'specialists' : classes.workers ? 'workers' : 'elites';
    transfer(
      state,
      { kind: 'classWallet', cityId: city.id, classKey: sClass },
      payer,
      paid.specialistsPaidCents,
      `${reason}:specialists`,
      { capToAvailable: true, ledger: opts?.ledger }
    );
  }
}

