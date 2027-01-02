import {
  ARMY_SECURITY_CAPACITY_PER_UNIT,
  OUTPOST_SECURITY_CAPACITY_PER_UNIT,
  POLICE_CAPACITY_PER_UNIT,
  PRIVATE_STEEL_ROUNDING_TOLERANCE,
  SECURITY_TARGET_BY_CIV_TIER,
} from './constants';
export { POLICE_CAPACITY_PER_UNIT };
import { hexDistance } from './hexMath';
import {
  getExistingClassKeys,
  getWalletBalanceCents,
  makeEmptyEquity,
  privateEquityCents,
  totalEquityCents,
  transfer,
  type WalletRef,
} from './money';
import type {
  City,
  CivTier,
  GameState,
  MoneyTransferRecord,
  OwnerKey,
  PhysicalResourceKey,
  PoliceMaterialShortageCause,
  PoliceMaterialShortageDetail,
  PropertyAsset,
  SocialClassKey,
} from './types';

export interface CitySecurityBreakdown {
  /** Unified coverage q in [0, 1]. */
  coverage: number;
  /** Uncapped (police + outpost + army) / demand. */
  rawCoverage: number;
  /** Integer safety 0..100 derived strictly from coverage q. */
  safety: number;
  /** Integer QoL safety score 0..24 derived strictly from coverage q. */
  safetyScore: number;
  /** Population demand baseline (>= 4000). */
  demand: number;
  /** Effective paid police protection capacity. */
  policeCapacity: number;
  /** Protection capacity from active outposts. */
  outpostCapacity: number;
  /** Protection capacity from friendly army units within radius 3. */
  armyCapacity: number;
  /** Friendly army unit count within radius 3. */
  armyUnits: number;
  /** Per-class coverage target for city civTier. */
  targets: { workers: number; specialists: number; elites: number };
  /** Additional protection capacity needed to hit each class target. */
  deficitsByClass: { workers: number; specialists: number; elites: number };
  /** Additional police units needed to hit each class target. */
  policeUnitsNeededByClass: { workers: number; specialists: number; elites: number };
}

export function isPoliceAsset(asset: Pick<PropertyAsset, 'sector'>): boolean {
  return asset.sector === 'security_hq';
}

export function isPrivatePoliceAsset(asset: PropertyAsset): boolean {
  return asset.sector === 'security_hq' && privateEquityCents(asset.equityCents) > 0;
}

export function isPublicPoliceAsset(asset: PropertyAsset): boolean {
  return (
    asset.sector === 'security_hq' &&
    privateEquityCents(asset.equityCents) === 0 &&
    Math.max(0, Math.trunc(asset.equityCents?.state ?? 0)) > 0
  );
}

/**
 * Target security coverage q (0..1) by civilization level and social class.
 * Tier 0 shares Tier I thresholds.
 */
export function getSecurityTargetForClass(civTier: CivTier, classKey: SocialClassKey): number {
  const tier = civTier >= 3 ? 3 : civTier === 2 ? 2 : 1;
  return SECURITY_TARGET_BY_CIV_TIER[tier][classKey];
}

/**
 * Effective load (0..1) of a police asset.
 * Returns 0 when paused, empty, or not yet paid (policeLoad undefined) so legacy/unpaid assets
 * never provide free security bypassing the payment rule.
 */
export function getPoliceEffectiveLoad(asset: PropertyAsset): number {
  if (asset.sector !== 'security_hq' || asset.paused || asset.autoPaused || asset.units <= 0) return 0;
  if (typeof asset.policeLoad !== 'number' || !Number.isFinite(asset.policeLoad)) return 0;
  return Math.max(0, Math.min(1, asset.policeLoad));
}

/**
 * Available funds for paying police upkeep.
 * Shared identically by actual upkeep deduction AND pre-investment sustainability checks.
 * - Private classes: regular wallet balance ONLY (never investPool).
 * - State: treasury balance remainder.
 */
export function getPoliceUpkeepAvailableCents(
  state: GameState,
  city: City,
  owner: OwnerKey
): number {
  if (owner === 'state') {
    if (city.owner < 0) return 0;
    return Math.max(0, getWalletBalanceCents(state, { kind: 'state', faction: city.owner }));
  }
  const cls = city.classes?.[owner];
  if (!cls) return 0;
  return Math.max(0, Math.trunc(cls.walletCents ?? 0));
}

export function getCityArmyUnitsInRegion(state: GameState, city: City): number {
  if (city.owner < 0) return 0;
  return (state.units ?? []).filter(
    (u) => u.owner === city.owner && u.carriedBy === null && hexDistance(u.x, u.y, city.x, city.y, state.width) <= 3
  ).length;
}

export function getCityOutpostCapacity(state: GameState, city: City): number {
  let outpostUnits = 0;
  for (const a of state.assets ?? []) {
    if (a.cityId !== city.id || a.sector !== 'outpost' || a.paused || a.autoPaused || a.units <= 0) continue;
    outpostUnits += a.units;
  }
  return outpostUnits * OUTPOST_SECURITY_CAPACITY_PER_UNIT;
}

/**
 * Single authoritative security coverage calculation used by QoL, UI, and police investments.
 * Population determines required capacity (demand = max(4000, pop)); thresholds are NOT multiplied twice.
 * Army and outposts reduce the deficit first.
 */
export function computeCitySecurityBreakdown(
  state: GameState,
  city: City,
  opts?: {
    civTierOverride?: CivTier;
    /** Optional per-asset load override (0..1) during current turn simulation. */
    policeLoadOverride?: Map<string, number>;
    /** Optional extra police units assumed fully funded (used during sequential class investment pass). */
    extraPoliceUnits?: number;
    armyUnitsOverride?: number;
    outpostCapacityOverride?: number;
  }
): CitySecurityBreakdown {
  const civTier: CivTier = opts?.civTierOverride ?? city.civTier ?? 0;
  const demand = Math.max(4000, Math.round(city.pop ?? 0));

  let policeUnitsEffective = Math.max(0, opts?.extraPoliceUnits ?? 0);
  for (const a of state.assets ?? []) {
    if (a.cityId !== city.id || a.sector !== 'security_hq' || a.paused || a.autoPaused || a.units <= 0) continue;
    const load = opts?.policeLoadOverride?.has(a.id)
      ? Math.max(0, Math.min(1, opts.policeLoadOverride.get(a.id) ?? 0))
      : getPoliceEffectiveLoad(a);
    policeUnitsEffective += a.units * load;
  }

  const policeCapacity = policeUnitsEffective * POLICE_CAPACITY_PER_UNIT;
  const outpostCapacity = opts?.outpostCapacityOverride ?? getCityOutpostCapacity(state, city);
  const armyUnits = opts?.armyUnitsOverride ?? getCityArmyUnitsInRegion(state, city);
  const armyCapacity = armyUnits * ARMY_SECURITY_CAPACITY_PER_UNIT;

  const totalProtection = policeCapacity + outpostCapacity + armyCapacity;
  const rawCoverage = demand > 0 ? totalProtection / demand : 1;
  const coverage = Math.max(0, Math.min(1, rawCoverage));
  const safety = Math.round(coverage * 100);
  const safetyScore = Math.round(coverage * 24);

  const tierKey = civTier >= 3 ? 3 : civTier === 2 ? 2 : 1;
  const targets = { ...SECURITY_TARGET_BY_CIV_TIER[tierKey] };

  const deficitFor = (targetQ: number) => Math.max(0, targetQ * demand - totalProtection);
  const deficitsByClass = {
    workers: deficitFor(targets.workers),
    specialists: deficitFor(targets.specialists),
    elites: deficitFor(targets.elites),
  };
  const policeUnitsNeededByClass = {
    workers: Math.ceil(deficitsByClass.workers / POLICE_CAPACITY_PER_UNIT),
    specialists: Math.ceil(deficitsByClass.specialists / POLICE_CAPACITY_PER_UNIT),
    elites: Math.ceil(deficitsByClass.elites / POLICE_CAPACITY_PER_UNIT),
  };

  return {
    coverage,
    rawCoverage,
    safety,
    safetyScore,
    demand,
    policeCapacity,
    outpostCapacity,
    armyCapacity,
    armyUnits,
    targets,
    deficitsByClass,
    policeUnitsNeededByClass,
  };
}

/**
 * City-wide block rule: returns true if ANY private police asset in the city has real underpayment.
 */
export function hasCityPoliceShortfall(state: GameState, cityId: string): boolean {
  for (const a of state.assets ?? []) {
    if (a.cityId !== cityId || a.sector !== 'security_hq' || a.paused || a.autoPaused || a.units <= 0) continue;
    if (!isPrivatePoliceAsset(a)) continue;
    if (Math.max(0, Math.trunc(a.policeShortfallCents ?? 0)) > 0) return true;
  }
  return false;
}

/**
 * Shared food/water deficit check based on actual market/physical shortfalls.
 * Intentionally excludes qolBreakdown.foodScore/waterScore because those blend in
 * SUBSISTENCE_SURVIVAL_COVERAGE (0.6) for informal workers even with zero deficit.
 */
export function isCityFoodOrWaterDeficit(
  city: City,
  summary?: {
    deficits?: Partial<Record<PhysicalResourceKey, number>>;
    foodPhysicalDeficit?: number;
    waterPhysicalDeficit?: number;
  }
): boolean {
  const foodDef =
    (summary?.deficits?.food ?? 0) > 0.25 ||
    (summary?.foodPhysicalDeficit ?? 0) > 0.05 ||
    (city.demographics?.foodPhysicalDeficit ?? 0) > 0.05;
  const waterDef =
    (summary?.deficits?.water ?? 0) > 0.1 ||
    (summary?.waterPhysicalDeficit ?? 0) > 0.05 ||
    (city.demographics?.waterShortageDeaths ?? 0) > 0;
  return foodDef || waterDef;
}

const CLASS_LABEL_RU: Record<SocialClassKey, string> = {
  workers: 'рабочие',
  specialists: 'специалисты',
  elites: 'элита',
};

/**
 * Single authoritative formula for how much state-warehouse steel a private buyer
 * may purchase: strictly max(0, stateStock - stateReserve) when state sale is enabled, else 0.
 */
export function computeStateSteelPurchasable(
  stateSteel: number,
  stateSteelReserve: number,
  stateSaleEnabled: boolean
): number {
  if (!stateSaleEnabled) return 0;
  return Math.max(0, Number((Math.max(0, stateSteel) - Math.max(0, stateSteelReserve)).toFixed(2)));
}

/**
 * Produce an exact, human-readable diagnosis for why private security_hq construction
 * failed its local material check (distinguishing partial private stock, locked state stock,
 * state stock below reserve, remote-only donor steel, or missing electronics).
 */
export function classifyPoliceMaterialShortage(params: {
  classKey: SocialClassKey;
  isOpening: boolean;
  chunkUnits: number;
  requiredSteel: number;
  requiredHitech: number;
  privateSteel: number;
  stateSteel: number;
  stateSteelReserve: number;
  criticalStateSteelReserve?: number;
  stateSteelPurchasable?: number;
  stateSaleEnabled: boolean;
  remoteSteel: number;
  privateHitech: number;
  stateHitech: number;
  estimatedMaterialCostCents: number;
  estimatedBuildCostCents: number;
  investPoolCents: number;
}): PoliceMaterialShortageDetail {
  const stateSteel = Math.max(0, params.stateSteel);
  const stateSteelReserve = Math.max(0, params.stateSteelReserve);
  const criticalStateSteelReserve = Math.max(0, params.criticalStateSteelReserve ?? 0);
  const effectiveStateSteelReserve = Math.max(stateSteelReserve, criticalStateSteelReserve);
  const stateSteelPurchasable = params.stateSteelPurchasable === undefined
    ? computeStateSteelPurchasable(stateSteel, stateSteelReserve, params.stateSaleEnabled)
    : Math.max(0, Number(params.stateSteelPurchasable.toFixed(2)));
  const localSteelAvail = Math.max(0, params.privateSteel) + stateSteelPurchasable;
  const rawMissingSteel = Math.max(0, Number((params.requiredSteel - localSteelAvail).toFixed(2)));
  const roundingToleranceMet =
    rawMissingSteel > 1e-6 &&
    rawMissingSteel <= PRIVATE_STEEL_ROUNDING_TOLERANCE + 1e-6 &&
    params.requiredSteel >= 1 &&
    params.privateSteel > 0;
  const missingSteel = roundingToleranceMet ? 0 : rawMissingSteel;
  const missingHitech = Math.max(0, Number((params.requiredHitech - Math.max(0, params.privateHitech)).toFixed(2)));

  let cause: PoliceMaterialShortageCause;
  if (missingSteel <= 1e-6 && missingHitech > 1e-6) {
    cause = 'missing_hitech';
  } else if (missingSteel > 1e-6 && missingHitech > 1e-6) {
    cause = 'mixed';
  } else if (
    !params.stateSaleEnabled &&
    stateSteel > 0 &&
    params.privateSteel + stateSteel >= params.requiredSteel - 1e-6
  ) {
    // A disabled sale policy is the primary reason: the reserve level is irrelevant
    // because none of the state warehouse is offered to private buyers.
    cause = 'state_steel_locked';
  } else if (params.remoteSteel > 0 && localSteelAvail + params.remoteSteel >= params.requiredSteel - 1e-6) {
    cause = 'remote_steel_only';
  } else if (missingSteel > 1e-6 && params.privateSteel > 0 && params.privateSteel < params.requiredSteel - 1e-6) {
    cause = 'private_partial_steel';
  } else if (
    stateSteel > 0 &&
    stateSteelPurchasable <= 1e-6 &&
    stateSteel <= effectiveStateSteelReserve + 1e-6
  ) {
    cause = 'state_steel_below_reserve';
  } else {
    cause = 'no_steel';
  }

  const actionLabel = params.isOpening ? 'открытие' : 'расширение';
  const clsLabel = CLASS_LABEL_RU[params.classKey] ?? params.classKey;
  const parts: string[] = [
    `Полиция (${actionLabel} +${params.chunkUnits} ед., ${clsLabel}):`,
  ];
  if (missingSteel > 1e-6 || cause === 'state_steel_below_reserve') {
    const criticalSuffix =
      criticalStateSteelReserve > stateSteelReserve + 1e-6
        ? `, критический резерв цепочки ${criticalStateSteelReserve.toFixed(1)}`
        : '';
    parts.push(
      `нужно стали ${params.requiredSteel}, частная ${params.privateSteel.toFixed(1)}, гос. доступно ${stateSteelPurchasable.toFixed(1)} из ${stateSteel.toFixed(1)} (требуемый резерв ${stateSteelReserve.toFixed(1)}${criticalSuffix}, продажа ${params.stateSaleEnabled ? 'вкл' : 'выкл'})`
    );
    if (params.remoteSteel > 0.01) {
      parts.push(`в др. городах ${params.remoteSteel.toFixed(1)}`);
    }
    if (cause === 'state_steel_locked') {
      parts.push('причина: госсталь на складе закрыта для выкупа');
    } else if (cause === 'state_steel_below_reserve') {
      parts.push('причина: госсталь на складе не превышает резерв');
    } else if (cause === 'private_partial_steel') {
      parts.push(`причина: на складе есть только часть частной стали (не хватает ${missingSteel.toFixed(1)})`);
    } else if (cause === 'remote_steel_only') {
      parts.push('причина: локально стали нет, доступная сталь только в другом городе');
    } else {
      parts.push(`причина: не хватает ${missingSteel.toFixed(1)} стали`);
    }
  }
  if (missingHitech > 1e-6) {
    parts.push(`электроника: нужно ${params.requiredHitech}, частная ${params.privateHitech.toFixed(1)} (гос. ${params.stateHitech.toFixed(1)})`);
  }

  return {
    classKey: params.classKey,
    isOpening: params.isOpening,
    chunkUnits: params.chunkUnits,
    requiredSteel: params.requiredSteel,
    requiredHitech: params.requiredHitech,
    privateSteel: Number(params.privateSteel.toFixed(2)),
    stateSteel: Number(stateSteel.toFixed(2)),
    stateSteelReserve: Number(stateSteelReserve.toFixed(2)),
    ...(criticalStateSteelReserve > stateSteelReserve + 1e-6
      ? { criticalStateSteelReserve: Number(criticalStateSteelReserve.toFixed(2)) }
      : {}),
    stateSteelPurchasable,
    stateSaleEnabled: params.stateSaleEnabled,
    remoteSteel: Number(params.remoteSteel.toFixed(2)),
    privateHitech: Number(params.privateHitech.toFixed(2)),
    stateHitech: Number(params.stateHitech.toFixed(2)),
    missingSteel,
    missingHitech,
    estimatedMaterialCostCents: params.estimatedMaterialCostCents,
    estimatedBuildCostCents: params.estimatedBuildCostCents,
    investPoolCents: params.investPoolCents,
    cause,
    message: parts.join(' '),
  };
}

/**
 * Explicit migration for legacy saves with police/security_hq buildings or assets.
 * Guarantees every police asset has explicit ownership and starts with policeLoad = 0 (never free security).
 */
export function normalizeLegacyPoliceAssets(state: GameState): void {
  if (!state.assets) state.assets = [];
  for (const a of state.assets) {
    if (a.sector !== 'security_hq') continue;
    if (a.policeLegacyMigrated) continue;
    const city = state.cities.find((c) => c.id === a.cityId);
    const eqSum = totalEquityCents(a.equityCents);
    if (eqSum <= 0) {
      const nextEq = makeEmptyEquity();
      if (city && city.owner >= 0) {
        nextEq.state = Math.max(1, a.units * 100);
      } else if (city) {
        const classes = getExistingClassKeys(city);
        const owner: OwnerKey = classes.includes('elites')
          ? 'elites'
          : classes.includes('specialists')
            ? 'specialists'
            : 'workers';
        nextEq[owner] = Math.max(1, a.units * 100);
      } else {
        nextEq.state = Math.max(1, a.units * 100);
      }
      a.equityCents = nextEq;
    }
    if (typeof a.policeLoad !== 'number' || !Number.isFinite(a.policeLoad)) {
      a.policeLoad = 0;
    }
    a.policeLegacyMigrated = true;
  }

  // Convert legacy city.buildings.security_hq counts with no matching PropertyAsset into explicit public/owned assets
  // with policeLoad = 0 so they cannot grant free protection bypassing upkeep collection.
  for (const city of state.cities) {
    const legacyCnt = Math.max(0, Math.trunc(city.buildings?.security_hq ?? 0));
    if (legacyCnt <= 0) continue;
    const hasAsset = state.assets.some(
      (a) => a.cityId === city.id && a.sector === 'security_hq' && a.units > 0
    );
    if (hasAsset) continue;
    const units = legacyCnt * 10;
    const eq = makeEmptyEquity();
    if (city.owner >= 0) {
      eq.state = Math.max(1, units * 100);
    } else {
      const classes = getExistingClassKeys(city);
      const owner: OwnerKey = classes.includes('elites')
        ? 'elites'
        : classes.includes('specialists')
          ? 'specialists'
          : 'workers';
      eq[owner] = Math.max(1, units * 100);
    }
    state.assets.push({
      id: `asset-police-legacy-${city.id}`,
      cityId: city.id,
      hexId: null,
      sector: 'security_hq',
      units,
      hardCap: null,
      cashCents: 0,
      equityCents: eq,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: makeEmptyEquity(),
      builtTurn: state.turn ?? 1,
      policeLoad: 0,
      policeLegacyMigrated: true,
    });
  }
}

/**
 * Explicit takeover of an unpaid police share by another class or the state (Section 6).
 * No automatic equity dilution occurs during upkeep collection; equity moves ONLY via this operation.
 * The new payer settles part or all of `fromOwner`'s unpaid shortfall directly to the police asset
 * or owner wallet and receives the matching equityCents shift from `fromOwner`.
 */
export function takeoverUnpaidPoliceShare(
  state: GameState,
  assetId: string,
  newPayer: OwnerKey,
  fromOwner: OwnerKey,
  amountCents: number,
  ledger?: MoneyTransferRecord[]
): {
  ok: boolean;
  reason?: string;
  paidCents?: number;
  equityShiftedCents?: number;
} {
  if (newPayer === fromOwner) {
    return { ok: false, reason: 'Плательщик и должник совпадают' };
  }
  const asset = state.assets.find((a) => a.id === assetId && a.sector === 'security_hq' && a.units > 0);
  if (!asset) return { ok: false, reason: 'Актив полиции не найден' };
  const city = state.cities.find((c) => c.id === asset.cityId);
  if (!city) return { ok: false, reason: 'Город не найден' };
  if ((newPayer === 'state' || fromOwner === 'state') && city.owner < 0) {
    return { ok: false, reason: 'У нейтрального города нет доли государства' };
  }
  const shortfall = Math.max(0, Math.trunc(asset.policeShortfallByOwnerCents?.[fromOwner] ?? 0));
  if (shortfall <= 0) {
    return { ok: false, reason: 'У указанного владельца нет неоплаченной доли' };
  }
  const fromEquity = Math.max(0, Math.trunc(asset.equityCents[fromOwner] ?? 0));
  if (fromEquity <= 0) {
    return { ok: false, reason: 'У указанного владельца нет доли капитала' };
  }
  const payerAvail = getPoliceUpkeepAvailableCents(state, city, newPayer);
  const want = Math.min(Math.max(0, Math.trunc(amountCents)), shortfall, payerAvail);
  if (want <= 0) {
    return { ok: false, reason: 'Недостаточно средств для перехвата доли' };
  }

  const payerRef: WalletRef =
    newPayer === 'state'
      ? { kind: 'state', faction: city.owner }
      : { kind: 'classWallet', cityId: city.id, classKey: newPayer };
  const assetRef: WalletRef = { kind: 'asset', assetId: asset.id };

  // Settle the unpaid upkeep directly into the police asset (never rewarding the debtor)
  // and shift equity proportionally to the covered share of full upkeep cost.
  const paid = transfer(
    state,
    payerRef,
    assetRef,
    want,
    `police_takeover:${asset.id}:${newPayer}:${fromOwner}`,
    { capToAvailable: true, ledger }
  );
  if (paid <= 0) {
    return { ok: false, reason: 'Перевод не выполнен' };
  }

  const dueForFrom = Math.max(0, Math.trunc(asset.policeDueByOwnerCents?.[fromOwner] ?? shortfall));
  const equityShiftRatio = dueForFrom > 0 ? Math.min(1, paid / dueForFrom) : 1;
  const equityShift = Math.min(fromEquity, Math.max(1, Math.round(fromEquity * equityShiftRatio)));
  asset.equityCents[fromOwner] = fromEquity - equityShift;
  asset.equityCents[newPayer] = Math.max(0, Math.trunc(asset.equityCents[newPayer] ?? 0)) + equityShift;

  if (asset.policePaidByOwnerCents) {
    asset.policePaidByOwnerCents[newPayer] =
      Math.max(0, Math.trunc(asset.policePaidByOwnerCents[newPayer] ?? 0)) + paid;
  }
  asset.policeCollectedCents = Math.max(0, Math.trunc(asset.policeCollectedCents ?? 0)) + paid;
  if (asset.policeShortfallByOwnerCents) {
    const nextShortfall = Math.max(0, shortfall - paid);
    asset.policeShortfallByOwnerCents[fromOwner] = nextShortfall;
    const totalShortfall = Object.values(asset.policeShortfallByOwnerCents).reduce(
      (s, v) => s + Math.max(0, Math.trunc(v ?? 0)),
      0
    );
    asset.policeShortfallCents = totalShortfall;
  } else {
    asset.policeShortfallCents = Math.max(0, Math.trunc(asset.policeShortfallCents ?? 0) - paid);
  }
  const fullCost = Math.max(0, Math.trunc(asset.policeFullCostCents ?? 0));
  if (fullCost > 0) {
    asset.policeLoad = Math.max(0, Math.min(1, asset.policeCollectedCents / fullCost));
  }

  return { ok: true, paidCents: paid, equityShiftedCents: equityShift };
}
