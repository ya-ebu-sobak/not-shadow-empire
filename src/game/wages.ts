import {
  CLASS_BASKET_MULT,
  CLASS_WAGE_MULT,
  DEFAULT_SPECIALIST_WAGE_CENTS_PER_1K_SPECIALISTS,
  DEFAULT_WAGE_CENTS_PER_1K_WORKERS,
  LABOR_WAGE_ELASTICITY,
  LABOR_WAGE_WEIGHT_MAX,
  LABOR_WAGE_WEIGHT_MIN,
  MAX_SPECIALIST_WAGE_CENTS_PER_1K,
  MAX_WORKER_WAGE_CENTS_PER_1K,
  MIN_SPECIALIST_WAGE_CENTS_PER_1K,
  MIN_WORKER_WAGE_CENTS_PER_1K,
  SUBSISTENCE_BASE_INCOME_CENTS_PER_1K,
  SUBSISTENCE_CAPACITY_PER_RUIN_UNIT,
  SUBSISTENCE_SURVIVAL_COVERAGE,
  WAGE_DEADZONE_PCT,
  WAGE_MAX_STEP_CENTS,
  WAGE_MAX_STEP_PCT,
  getSectorStaffingMix,
} from './constants';
import type { AssetSector, City, GameState, RegionPolicy, SocialClassKey } from './types';

type LegacyPolicy = RegionPolicy & { publicWage?: number };

export const BUILDER_WORKERS_SHARE = 0.75;
export const BUILDER_SPECIALISTS_SHARE = 0.25;
export const BASELINE_BUILDER_BLENDED_WAGE_CENTS = Math.round(
  BUILDER_WORKERS_SHARE * DEFAULT_WAGE_CENTS_PER_1K_WORKERS +
    BUILDER_SPECIALISTS_SHARE * DEFAULT_SPECIALIST_WAGE_CENTS_PER_1K_SPECIALISTS
);

/** Wage scaling multiplier for construction/upgrade/road credit costs relative to baseline 75/25 wages. */
export function getBuilderWageMultiplier(
  city?: Pick<City, 'workerWageCents' | 'specialistWageCents'> | null
): number {
  if (!city) return 1;
  const wWage =
    typeof city.workerWageCents === 'number' && Number.isFinite(city.workerWageCents) && city.workerWageCents > 0
      ? city.workerWageCents
      : DEFAULT_WAGE_CENTS_PER_1K_WORKERS;
  const sWage =
    typeof city.specialistWageCents === 'number' &&
    Number.isFinite(city.specialistWageCents) &&
    city.specialistWageCents > 0
      ? city.specialistWageCents
      : DEFAULT_SPECIALIST_WAGE_CENTS_PER_1K_SPECIALISTS;
  const blended = BUILDER_WORKERS_SHARE * wWage + BUILDER_SPECIALISTS_SHARE * sWage;
  return Math.max(0.1, blended / BASELINE_BUILDER_BLENDED_WAGE_CENTS);
}

/** Exact integer-cent split of construction/road wages: 75% workers, 25% specialists. */
export function splitBuilderWageCents(totalCents: number): {
  workersCents: number;
  specialistsCents: number;
} {
  const total = Math.max(0, Math.trunc(totalCents));
  const workersCents = Math.round(total * BUILDER_WORKERS_SHARE);
  const specialistsCents = total - workersCents;
  return { workersCents, specialistsCents };
}

export function clampWorkerWageCents(
  value: number,
  minCents = MIN_WORKER_WAGE_CENTS_PER_1K
): number {
  if (!Number.isFinite(value)) return DEFAULT_WAGE_CENTS_PER_1K_WORKERS;
  const floor = Math.max(MIN_WORKER_WAGE_CENTS_PER_1K, Math.round(minCents));
  return Math.max(
    floor,
    Math.min(MAX_WORKER_WAGE_CENTS_PER_1K, Math.round(value))
  );
}

export function clampSpecialistWageCents(
  value: number,
  minCents = MIN_SPECIALIST_WAGE_CENTS_PER_1K
): number {
  if (!Number.isFinite(value)) return DEFAULT_SPECIALIST_WAGE_CENTS_PER_1K_SPECIALISTS;
  const floor = Math.max(MIN_SPECIALIST_WAGE_CENTS_PER_1K, Math.round(minCents));
  return Math.max(
    floor,
    Math.min(MAX_SPECIALIST_WAGE_CENTS_PER_1K, Math.round(value))
  );
}

/**
 * Convert remaining ruins units in a city region into subsistence capacity (headcount).
 * Isolated here so other planet/biome sources can be plugged in later without rewriting economy logic.
 */
export function computeCitySubsistenceCapacityFromRuins(ruinsRemaining: number): number {
  if (!Number.isFinite(ruinsRemaining) || ruinsRemaining <= 0) return 0;
  return Math.max(0, Math.round(ruinsRemaining * SUBSISTENCE_CAPACITY_PER_RUIN_UNIT));
}

/** Physical food and water consumed per subsistence-covered worker per turn. */
export function getSubsistenceFoodWaterNeedPerHead(): {
  foodPerHead: number;
  waterPerHead: number;
} {
  return {
    foodPerHead: (2.0 * CLASS_BASKET_MULT.workers.food * SUBSISTENCE_SURVIVAL_COVERAGE) / 1000,
    waterPerHead: (1.0 * CLASS_BASKET_MULT.workers.water * SUBSISTENCE_SURVIVAL_COVERAGE) / 1000,
  };
}

/**
 * Compute informal/subsistence sector capacity for a city strictly from physical
 * food and water reserves remaining in the city's ruins tiles.
 * Steel, fuel, rare, hitech and credits in ruins never create subsistence places.
 */
export function computeCitySubsistenceCapacity(
  state: Pick<GameState, 'tiles'>,
  city: Pick<City, 'id' | 'x' | 'y'>
): number {
  let ruinsFood = 0;
  let ruinsWater = 0;
  for (const tile of state.tiles) {
    if (tile.regionCityId !== city.id && !(tile.x === city.x && tile.y === city.y)) continue;
    const r = tile.ruins;
    if (!r) continue;
    ruinsFood += Math.max(0, r.food ?? 0);
    ruinsWater += Math.max(0, r.water ?? 0);
  }
  const { foodPerHead, waterPerHead } = getSubsistenceFoodWaterNeedPerHead();
  const capFood = foodPerHead > 1e-12 ? Math.floor(ruinsFood / foodPerHead + 1e-9) : 0;
  const capWater = waterPerHead > 1e-12 ? Math.floor(ruinsWater / waterPerHead + 1e-9) : 0;
  return Math.max(0, Math.min(capFood, capWater));
}

/**
 * Effective subsistence wage per 1,000 workers in integer cents:
 * baseIncome * clamp(subsistenceCapacity / unemployed, 0, 1).
 * Returns 0 when capacity is 0; returns full baseIncome when unemployed === 0 and capacity > 0.
 */
export function computeSubsistenceWageCents(
  city: Pick<City, 'subsistenceCapacity' | 'subsistenceBaseIncomeCentsPer1k'>,
  unemployed: number
): number {
  const capacity = Math.max(
    0,
    Number.isFinite(city.subsistenceCapacity ?? 0) ? (city.subsistenceCapacity ?? 0) : 0
  );
  if (capacity <= 0) return 0;
  const baseIncome =
    typeof city.subsistenceBaseIncomeCentsPer1k === 'number' &&
    Number.isFinite(city.subsistenceBaseIncomeCentsPer1k)
      ? Math.max(0, Math.round(city.subsistenceBaseIncomeCentsPer1k))
      : SUBSISTENCE_BASE_INCOME_CENTS_PER_1K;
  const unemp = Math.max(0, Math.round(unemployed));
  if (unemp <= 0) return baseIncome;
  const ratio = Math.max(0, Math.min(1, capacity / unemp));
  return Math.round(baseIncome * ratio);
}

/** Actual dynamic market wage floor for workers: max(hardFloor, subsistenceWageCents). */
export function getWorkerMarketWageFloorCents(
  city: Pick<City, 'subsistenceCapacity' | 'subsistenceBaseIncomeCentsPer1k'>,
  unemployed: number
): number {
  return Math.max(MIN_WORKER_WAGE_CENTS_PER_1K, computeSubsistenceWageCents(city, unemployed));
}

/** Actual dynamic market wage floor for specialists: never below the active workers floor. */
export function getSpecialistMarketWageFloorCents(
  city: Pick<City, 'subsistenceCapacity' | 'subsistenceBaseIncomeCentsPer1k'>,
  unemployed: number
): number {
  return Math.max(MIN_SPECIALIST_WAGE_CENTS_PER_1K, getWorkerMarketWageFloorCents(city, unemployed));
}

/**
 * Ensure city-level market & public class wage rates exist and migrate legacy `policy.publicWage`.
 * Old saves only stored a single rate; workers keep that rate and specialists inherit
 * the historical 1.65x specialist multiplier so real purchasing power is preserved.
 * By default, state wages follow market rates (`public*WageMarket = true`).
 */
export function ensureCityWageRates(city: City): void {
  const policy = city.policy as LegacyPolicy | undefined;
  const legacy = policy?.publicWage;
  const legacyCents =
    typeof legacy === 'number' && Number.isFinite(legacy) && legacy >= 0
      ? Math.round(legacy * 100)
      : null;

  if (typeof city.workerWageCents === 'number' && Number.isFinite(city.workerWageCents)) {
    city.workerWageCents = clampWorkerWageCents(city.workerWageCents);
  } else if (legacyCents !== null) {
    city.workerWageCents = clampWorkerWageCents(legacyCents);
  } else {
    city.workerWageCents = DEFAULT_WAGE_CENTS_PER_1K_WORKERS;
  }

  if (typeof city.specialistWageCents === 'number' && Number.isFinite(city.specialistWageCents)) {
    city.specialistWageCents = clampSpecialistWageCents(city.specialistWageCents);
  } else if (legacyCents !== null) {
    city.specialistWageCents = clampSpecialistWageCents(
      Math.round(city.workerWageCents * CLASS_WAGE_MULT.specialists)
    );
  } else {
    city.specialistWageCents = DEFAULT_SPECIALIST_WAGE_CENTS_PER_1K_SPECIALISTS;
  }

  if (policy) {
    if (policy.publicWorkerWageMarket === undefined) {
      policy.publicWorkerWageMarket = true;
    }
    if (policy.publicSpecialistWageMarket === undefined) {
      policy.publicSpecialistWageMarket = true;
    }

    if (policy.publicWorkerWageMarket !== false) {
      policy.publicWorkerWageCents = city.workerWageCents;
    } else if (
      typeof policy.publicWorkerWageCents === 'number' &&
      Number.isFinite(policy.publicWorkerWageCents)
    ) {
      policy.publicWorkerWageCents = clampWorkerWageCents(policy.publicWorkerWageCents);
    } else {
      policy.publicWorkerWageCents = city.workerWageCents;
    }

    if (policy.publicSpecialistWageMarket !== false) {
      policy.publicSpecialistWageCents = city.specialistWageCents;
    } else if (
      typeof policy.publicSpecialistWageCents === 'number' &&
      Number.isFinite(policy.publicSpecialistWageCents)
    ) {
      policy.publicSpecialistWageCents = clampSpecialistWageCents(policy.publicSpecialistWageCents);
    } else {
      policy.publicSpecialistWageCents = city.specialistWageCents;
    }

    if ('publicWage' in policy) {
      delete policy.publicWage;
    }
  }
}

/** Whether the state sector wage tracks the market rate for the given class (default: true). */
export function isPublicWageMarket(city: City, classKey: SocialClassKey): boolean {
  if (classKey === 'workers') return city.policy?.publicWorkerWageMarket !== false;
  if (classKey === 'specialists') return city.policy?.publicSpecialistWageMarket !== false;
  return true;
}

/** Market / private-sector class wage rate in integer cents per 1,000 heads. Elites live on dividends (0). */
export function getClassWageRateCents(city: City, classKey: SocialClassKey): number {
  ensureCityWageRates(city);
  if (classKey === 'workers') return city.workerWageCents;
  if (classKey === 'specialists') return city.specialistWageCents;
  return 0;
}

/** Public (state-sector) class wage rate in integer cents per 1,000 heads. Elites live on dividends (0). */
export function getPublicClassWageRateCents(city: City, classKey: SocialClassKey): number {
  ensureCityWageRates(city);
  if (classKey === 'elites') return 0;
  if (city.owner < 0 || isPublicWageMarket(city, classKey)) {
    return getClassWageRateCents(city, classKey);
  }
  if (classKey === 'workers') {
    return clampWorkerWageCents(city.policy.publicWorkerWageCents ?? city.workerWageCents);
  }
  return clampSpecialistWageCents(
    city.policy.publicSpecialistWageCents ?? city.specialistWageCents
  );
}

/** Percentage difference between private (market) and public (state) wage. Positive means private pays more. */
export function getWageGapPct(privateRateCents: number, publicRateCents: number): number {
  const priv = Math.max(0, privateRateCents);
  const pub = Math.max(0, publicRateCents);
  if (priv === pub || (priv <= 0 && pub <= 0)) return 0;
  const base = Math.max(1, Math.min(priv, pub));
  return Math.round(((priv - pub) / base) * 100);
}

/**
 * Smooth wage attraction weight relative to a reference wage (typically the average
 * or lower offered wage in the city/tier). Higher offered wage attracts a larger share
 * of open hires proportionally to % wage gap, but is clamped so neither sector gets 0% or 100%.
 */
export function computeWageAttractionWeight(
  offeredWageCents: number,
  referenceWageCents: number
): number {
  const ref = Math.max(1, referenceWageCents);
  const offered = Math.max(1, offeredWageCents);
  const raw = Math.pow(offered / ref, LABOR_WAGE_ELASTICITY);
  return Math.max(LABOR_WAGE_WEIGHT_MIN, Math.min(LABOR_WAGE_WEIGHT_MAX, raw));
}

/** Effective weighted wage (workers + specialists normalized) offered by a sector for a building mix. */
export function getSectorOfferedWageCents(
  city: City,
  sector: string,
  ownership: 'public' | 'private'
): number {
  const mix = getSectorStaffingMixSafe(sector);
  const wMix = mix.workers + mix.specialists;
  if (wMix <= 0) return 0;
  const wRate =
    ownership === 'public'
      ? getPublicClassWageRateCents(city, 'workers')
      : getClassWageRateCents(city, 'workers');
  const sRate =
    ownership === 'public'
      ? getPublicClassWageRateCents(city, 'specialists')
      : getClassWageRateCents(city, 'specialists');
  return Math.round((mix.workers * wRate + mix.specialists * sRate) / wMix);
}

/** Whether a city currently has any divergence between state and market (private) wages. */
export function hasCitySectorWageGap(city: City): boolean {
  if (city.owner < 0) return false;
  ensureCityWageRates(city);
  return (
    getPublicClassWageRateCents(city, 'workers') !== getClassWageRateCents(city, 'workers') ||
    getPublicClassWageRateCents(city, 'specialists') !== getClassWageRateCents(city, 'specialists')
  );
}

/** Integer-cent wage due for a class slice of a building's allocated headcount. */
export function computeClassWageDueCents(
  allocatedHeads: number,
  classStaffingShare: number,
  wageRateCentsPer1k: number
): number {
  if (
    !Number.isFinite(allocatedHeads) ||
    !Number.isFinite(classStaffingShare) ||
    !Number.isFinite(wageRateCentsPer1k)
  ) {
    return 0;
  }
  if (allocatedHeads <= 0 || classStaffingShare <= 0 || wageRateCentsPer1k <= 0) return 0;
  return Math.max(0, Math.round((allocatedHeads * classStaffingShare * wageRateCentsPer1k) / 1000));
}

export interface AssetClassWageSplit {
  /** Total actual wage due for this class across both state and private shares. */
  totalActualDueCents: number;
  /** Wage due on the private share (always at market rate). */
  privateDueCents: number;
  /** Wage due on the state share at the state rate. */
  publicActualDueCents: number;
  /** Wage due on the state share if it had paid the market rate. */
  publicMarketDueCents: number;
  /** Extra wage above market for the state share (positive when state > market). */
  stateTopupDueCents: number;
  /** Wage savings below market for the state share (positive when state < market). */
  stateSavingsDueCents: number;
  /** Base market-rate total wage for the whole asset (privateDue + publicMarketDue). */
  marketTotalDueCents: number;
  privateRateCents: number;
  publicRateCents: number;
}

/**
 * Splits a building class wage bill strictly by ownership share:
 * - State wage affects ONLY the state-owned share (`stateShare`).
 * - Private share ALWAYS uses the market wage rate (`getClassWageRateCents`).
 */
export function computeAssetClassWageSplit(
  city: City,
  allocatedHeads: number,
  classKey: SocialClassKey,
  classStaffingShare: number,
  stateShare: number
): AssetClassWageSplit {
  const privRate = getClassWageRateCents(city, classKey);
  const pubRate = getPublicClassWageRateCents(city, classKey);
  const s = Math.max(0, Math.min(1, stateShare));
  const marketTotalDue = computeClassWageDueCents(allocatedHeads, classStaffingShare, privRate);

  if (s <= 0) {
    return {
      totalActualDueCents: marketTotalDue,
      privateDueCents: marketTotalDue,
      publicActualDueCents: 0,
      publicMarketDueCents: 0,
      stateTopupDueCents: 0,
      stateSavingsDueCents: 0,
      marketTotalDueCents: marketTotalDue,
      privateRateCents: privRate,
      publicRateCents: pubRate,
    };
  }

  if (s >= 1) {
    const pubActual =
      pubRate === privRate
        ? marketTotalDue
        : computeClassWageDueCents(allocatedHeads, classStaffingShare, pubRate);
    return {
      totalActualDueCents: pubActual,
      privateDueCents: 0,
      publicActualDueCents: pubActual,
      publicMarketDueCents: marketTotalDue,
      stateTopupDueCents: Math.max(0, pubActual - marketTotalDue),
      stateSavingsDueCents: Math.max(0, marketTotalDue - pubActual),
      marketTotalDueCents: marketTotalDue,
      privateRateCents: privRate,
      publicRateCents: pubRate,
    };
  }

  const pubMarketDue = Math.round(marketTotalDue * s);
  const privDue = Math.max(0, marketTotalDue - pubMarketDue);
  if (pubRate === privRate) {
    return {
      totalActualDueCents: marketTotalDue,
      privateDueCents: privDue,
      publicActualDueCents: pubMarketDue,
      publicMarketDueCents: pubMarketDue,
      stateTopupDueCents: 0,
      stateSavingsDueCents: 0,
      marketTotalDueCents: marketTotalDue,
      privateRateCents: privRate,
      publicRateCents: pubRate,
    };
  }

  const pubActualDue = computeClassWageDueCents(allocatedHeads * s, classStaffingShare, pubRate);
  return {
    totalActualDueCents: privDue + pubActualDue,
    privateDueCents: privDue,
    publicActualDueCents: pubActualDue,
    publicMarketDueCents: pubMarketDue,
    stateTopupDueCents: Math.max(0, pubActualDue - pubMarketDue),
    stateSavingsDueCents: Math.max(0, pubMarketDue - pubActualDue),
    marketTotalDueCents: marketTotalDue,
    privateRateCents: privRate,
    publicRateCents: pubRate,
  };
}

/** Total integer-cent payroll for a building using per-class staffing shares. Elites contribute 0. */
export function computeBuildingWageDueCents(
  city: City,
  sector: string,
  allocatedHeads: number,
  stateShare = 0
): number {
  const mix = getSectorStaffingMixSafe(sector);
  let total = 0;
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    if (stateShare > 0) {
      total += computeAssetClassWageSplit(city, allocatedHeads, ck, mix[ck], stateShare)
        .totalActualDueCents;
    } else {
      total += computeClassWageDueCents(allocatedHeads, mix[ck], getClassWageRateCents(city, ck));
    }
  }
  return total;
}

function getSectorStaffingMixSafe(sector: string) {
  return getSectorStaffingMix(sector as AssetSector);
}

export interface ClassLaborSignal {
  needed: number;
  employed: number;
  activePop: number;
  unemployed: number;
  /**
   * Workers only: unemployed heads covered by the ruin/subistence sector this turn.
   * They are an outside option and do not compete for market vacancies, so wage
   * pressure uses (activePop - subsistenceCovered) and (unemployed - subsistenceCovered).
   */
  subsistenceCovered?: number;
}

/**
 * Dynamic MARKET wage adjustment for the next turn. Workers and specialists are stepped
 * independently using net labor pressure (vacancyRatio - unemploymentRatio) with a
 * ±2% deadzone; outside it, steps scale smoothly and are bounded by percentage,
 * absolute cent caps, and min/max rate limits.
 * State wages follow market automatically only when their "market wage" flag is enabled.
 */
export function stepCityWageRates(
  city: City,
  signals: Partial<Record<SocialClassKey, ClassLaborSignal>>
): void {
  ensureCityWageRates(city);
  const workerUnemployed = Math.max(
    0,
    Math.round(
      signals.workers?.unemployed ??
        city.classes?.workers?.unemployed ??
        city.privateEco?.unemployed ??
        0
    )
  );
  const subsistenceWageCents = computeSubsistenceWageCents(city, workerUnemployed);
  const workerFloorCents = getWorkerMarketWageFloorCents(city, workerUnemployed);
  const specialistFloorCents = getSpecialistMarketWageFloorCents(city, workerUnemployed);
  city.subsistenceWageCents = subsistenceWageCents;
  city.workerWageFloorCents = workerFloorCents;

  for (const ck of ['workers', 'specialists'] as const) {
    const sig = signals[ck];
    // Specialists are stepped after workers so their floor never drops below the active worker wage.
    const minFloor =
      ck === 'workers' ? workerFloorCents : Math.max(specialistFloorCents, city.workerWageCents);
    const key = ck === 'workers' ? 'workerWageCents' : 'specialistWageCents';
    if (!sig) {
      if (city[key] < minFloor) {
        city[key] =
          ck === 'workers'
            ? clampWorkerWageCents(city[key], minFloor)
            : clampSpecialistWageCents(city[key], minFloor);
      }
      continue;
    }
    const cur = city[key];
    const activePop = Math.max(1, Math.round(sig.activePop));
    const needed = Math.max(0, Math.round(sig.needed));
    const employed = Math.max(0, Math.round(sig.employed));
    const unemployed = Math.max(0, Math.round(sig.unemployed));
    // Ruin/subsistence-covered unemployed workers are an outside option rather than
    // active market job-seekers: they do not push market wages down, but remain
    // available to fill newly opened jobs. Specialists have no such sector.
    const subsistenceCovered =
      ck === 'workers'
        ? Math.min(unemployed, Math.max(0, Math.round(sig.subsistenceCovered ?? 0)))
        : 0;
    const marketUnemployed = Math.max(0, unemployed - subsistenceCovered);
    const marketActivePop = Math.max(1, activePop - subsistenceCovered);
    const openJobs = Math.max(0, needed - employed);
    const vacancyRatio = openJobs / marketActivePop;
    const unemploymentRatio = marketUnemployed / marketActivePop;
    const pressure = vacancyRatio - unemploymentRatio;

    if (Math.abs(pressure) <= WAGE_DEADZONE_PCT) {
      if (cur < minFloor) {
        city[key] =
          ck === 'workers'
            ? clampWorkerWageCents(cur, minFloor)
            : clampSpecialistWageCents(cur, minFloor);
      }
      continue;
    }
    const excess = Math.abs(pressure) - WAGE_DEADZONE_PCT;
    const pct = Math.min(WAGE_MAX_STEP_PCT, excess * 0.25);
    const magnitude = Math.min(WAGE_MAX_STEP_CENTS, Math.max(1, Math.round(cur * pct)));
    const step = pressure > 0 ? magnitude : -magnitude;
    const next = cur + step;
    city[key] =
      ck === 'workers'
        ? clampWorkerWageCents(next, minFloor)
        : clampSpecialistWageCents(next, minFloor);
  }
  // Keep public wages synchronized with updated market rates when checkboxes are enabled.
  ensureCityWageRates(city);
}
