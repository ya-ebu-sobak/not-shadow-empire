import {
  CLASS_WAGE_MULT,
  DEFAULT_SPECIALIST_WAGE_CENTS_PER_1K_SPECIALISTS,
  DEFAULT_WAGE_CENTS_PER_1K_WORKERS,
  MAX_SPECIALIST_WAGE_CENTS_PER_1K,
  MAX_WORKER_WAGE_CENTS_PER_1K,
  MIN_SPECIALIST_WAGE_CENTS_PER_1K,
  MIN_WORKER_WAGE_CENTS_PER_1K,
  WAGE_MAX_STEP_CENTS,
  WAGE_MAX_STEP_PCT,
  getSectorStaffingMix,
} from './constants';
import type { AssetSector, City, RegionPolicy, SocialClassKey } from './types';

type LegacyPolicy = RegionPolicy & { publicWage?: number };

export function clampWorkerWageCents(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_WAGE_CENTS_PER_1K_WORKERS;
  return Math.max(
    MIN_WORKER_WAGE_CENTS_PER_1K,
    Math.min(MAX_WORKER_WAGE_CENTS_PER_1K, Math.round(value))
  );
}

export function clampSpecialistWageCents(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SPECIALIST_WAGE_CENTS_PER_1K_SPECIALISTS;
  return Math.max(
    MIN_SPECIALIST_WAGE_CENTS_PER_1K,
    Math.min(MAX_SPECIALIST_WAGE_CENTS_PER_1K, Math.round(value))
  );
}

/**
 * Ensure city-level class wage rates exist and migrate legacy `policy.publicWage`.
 * Old saves only stored a single rate; workers keep that rate and specialists inherit
 * the historical 1.65x specialist multiplier so real purchasing power is preserved.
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

  if (policy && 'publicWage' in policy) {
    delete policy.publicWage;
  }
}

/** Class wage rate in integer cents per 1,000 heads. Elites live on dividends and always earn 0. */
export function getClassWageRateCents(city: City, classKey: SocialClassKey): number {
  ensureCityWageRates(city);
  if (classKey === 'workers') return city.workerWageCents;
  if (classKey === 'specialists') return city.specialistWageCents;
  return 0;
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

/** Total integer-cent payroll for a building using per-class staffing shares. Elites contribute 0. */
export function computeBuildingWageDueCents(
  city: City,
  sector: string,
  allocatedHeads: number
): number {
  const mix = getSectorStaffingMixSafe(sector);
  let total = 0;
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    total += computeClassWageDueCents(allocatedHeads, mix[ck], getClassWageRateCents(city, ck));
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
}

/**
 * Dynamic wage adjustment for the next turn. Workers and specialists are stepped
 * independently: vacancies raise the class rate, unemployment lowers it. Steps are
 * bounded by both a percentage and an absolute cent cap, and clamped to min/max.
 */
export function stepCityWageRates(
  city: City,
  signals: Partial<Record<SocialClassKey, ClassLaborSignal>>
): void {
  ensureCityWageRates(city);
  for (const ck of ['workers', 'specialists'] as const) {
    const sig = signals[ck];
    if (!sig) continue;
    const key = ck === 'workers' ? 'workerWageCents' : 'specialistWageCents';
    const cur = city[key];
    const activePop = Math.max(1, Math.round(sig.activePop));
    const needed = Math.max(0, Math.round(sig.needed));
    const employed = Math.max(0, Math.round(sig.employed));
    const unemployed = Math.max(0, Math.round(sig.unemployed));
    const openJobs = Math.max(0, needed - employed);
    const vacancyRatio = openJobs / activePop;
    const unemploymentRatio = unemployed / activePop;

    let step = 0;
    if (openJobs > 0 && vacancyRatio >= unemploymentRatio) {
      const pct = Math.min(WAGE_MAX_STEP_PCT, Math.max(0.005, vacancyRatio * 0.1));
      step = Math.min(WAGE_MAX_STEP_CENTS, Math.max(1, Math.round(cur * pct)));
    } else if (unemployed > 0 && unemploymentRatio > vacancyRatio) {
      const pct = Math.min(WAGE_MAX_STEP_PCT, Math.max(0.005, unemploymentRatio * 0.1));
      step = -Math.min(WAGE_MAX_STEP_CENTS, Math.max(1, Math.round(cur * pct)));
    }
    if (step === 0) continue;
    const next = cur + step;
    city[key] =
      ck === 'workers' ? clampWorkerWageCents(next) : clampSpecialistWageCents(next);
  }
}
