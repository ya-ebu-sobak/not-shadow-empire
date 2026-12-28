import { RECYCLER_OUTPUTS_PER_UNIT, SECTOR_DEFS } from './constants';
import type { PhysicalResourceKey, RuinsDeposit } from './types';

export const RECYCLER_OUTPUT_RESOURCES = Object.keys(
  RECYCLER_OUTPUTS_PER_UNIT
) as Array<keyof typeof RECYCLER_OUTPUTS_PER_UNIT>;

/** Salvageable ruin fields that are depleted proportionally when recyclers process ruins. */
export const RUINS_DEPLETABLE_FIELDS = RECYCLER_OUTPUT_RESOURCES;

export type RuinsDepositLike = Partial<RuinsDeposit> | null | undefined;

/** Total salvageable units left in a ruins deposit (credits count as one ruin unit per credit). */
export function getRuinsUnits(ruins: RuinsDepositLike): number {
  if (!ruins) return 0;
  return Math.max(
    0,
    (ruins.credits ?? 0) +
      (ruins.steel ?? 0) +
      (ruins.iron ?? 0) +
      (ruins.fuel ?? 0) +
      (ruins.rare ?? 0) +
      (ruins.water ?? 0) +
      (ruins.food ?? 0) +
      (ruins.hitech ?? 0)
  );
}

export interface RecyclerTurnOutput {
  /** Total salvageable ruin units present before processing. */
  ruinsRemaining: number;
  /** Ruin units processed this turn (capped by what remains). */
  ruinsConsumed: number;
  /** Fraction of every ruin component removed this turn (0..1). */
  ruinFraction: number;
  /** Fraction of full per-turn processing capacity achieved when ruins run out. */
  capacityScale: number;
  /** Concrete per-good physical outputs this turn. */
  goods: Partial<Record<PhysicalResourceKey, number>>;
  /** Cents of ancient credits salvaged this turn. */
  creditsCents: number;
}

/**
 * Compute one recycler turn from explicit per-unit outputs.
 *
 * `effectiveUnits` is asset units multiplied by staffing/energy/LIS efficiency.
 * Ruins are depleted proportionally by `ruinFraction`; a good is produced only
 * if its matching ruin material is still present in the deposit.
 */
export function computeRecyclerTurnOutput(params: {
  ruins: RuinsDepositLike;
  effectiveUnits: number;
  ruinsPerUnit?: number;
}): RecyclerTurnOutput {
  const ruins = params.ruins;
  const ruinsRemaining = getRuinsUnits(ruins);
  const effectiveUnits = Number.isFinite(params.effectiveUnits)
    ? Math.max(0, params.effectiveUnits)
    : 0;
  const ruinsPerUnit = params.ruinsPerUnit ?? SECTOR_DEFS.recycler.outputPerUnit;
  const rawConsumption = ruinsPerUnit * effectiveUnits;
  if (!ruins || ruinsRemaining <= 0 || effectiveUnits <= 0 || rawConsumption <= 0) {
    return {
      ruinsRemaining,
      ruinsConsumed: 0,
      ruinFraction: 0,
      capacityScale: 0,
      goods: {},
      creditsCents: 0,
    };
  }

  const ruinsConsumed = Math.min(ruinsRemaining, rawConsumption);
  const ruinFraction = ruinsConsumed / ruinsRemaining;
  const capacityScale = Math.min(1, ruinsConsumed / rawConsumption);
  const outputScale = effectiveUnits * capacityScale;
  const goods: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const rk of RECYCLER_OUTPUT_RESOURCES) {
    const perUnit = RECYCLER_OUTPUTS_PER_UNIT[rk] ?? 0;
    if (perUnit <= 0) continue;
    if ((ruins[rk] ?? 0) <= 0) continue;
    const amount = perUnit * outputScale;
    if (amount > 1e-9) goods[rk] = amount;
  }

  const prevCreditsCents = Math.max(
    0,
    Math.trunc(ruins.creditsCents ?? Math.round((ruins.credits ?? 0) * 100))
  );
  const creditsCents = Math.max(0, Math.min(prevCreditsCents, Math.round(prevCreditsCents * ruinFraction)));

  return {
    ruinsRemaining,
    ruinsConsumed,
    ruinFraction,
    capacityScale,
    goods,
    creditsCents,
  };
}

/** Apply the proportional ruin depletion computed by `computeRecyclerTurnOutput`. */
export function applyRecyclerRuinDepletion(
  ruins: RuinsDeposit,
  ruinFraction: number,
  creditsCents: number
): void {
  const frac = Math.max(0, Math.min(1, ruinFraction));
  for (const field of RUINS_DEPLETABLE_FIELDS) {
    const cur = Math.max(0, ruins[field] ?? 0);
    ruins[field] = Math.max(0, cur - cur * frac);
  }
  const prevCreditsCents = Math.max(
    0,
    Math.trunc(ruins.creditsCents ?? Math.round((ruins.credits ?? 0) * 100))
  );
  ruins.creditsCents = Math.max(0, prevCreditsCents - Math.max(0, Math.trunc(creditsCents)));
  ruins.credits = ruins.creditsCents / 100;
}
