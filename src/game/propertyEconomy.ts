import { ASSET_ENTRIES } from './catalog/assets';
import { runCatalogEconomyPolicy } from './ai/domains/economy';
import { createPropertyIntentExecutor } from './ai/intentExecutor';
import type { PropertyIntent } from './ai/intents';
import { hasEffect } from './catalog/effects';
import { evaluateRequirements } from './catalog/requirements';
import {
  ASSET_CONSTRUCTION_PROGRESS_BPS,
  ASSET_AUTO_PAUSE_IDLE_TURNS,
  ASSET_AUTO_RESUME_READY_TURNS,
  ASSET_EXPAND_COOLDOWN_TURNS,
  ASSET_LOSS_GRACE_TURNS,
  ASSET_SECTOR_LIST,
  BASE_CITY_HOUSING_CAP,
  computeCityHousingCap,
  computeCityRegionRuinsRemaining,
  computeRuinsHousingCapacityBonus,
  CIV_TIER_META,
  CLASS_BASKET_MULT,
  COTTAGE_FREE_UNEMPLOYED_LABOR_SHARE,
  COTTAGE_FRESH_ASSET_PREFIX,
  COTTAGE_GOODS_PER_WORKER,
  COTTAGE_GOODS_SCARCITY_TARGET_SHARE,
  COTTAGE_IRON_PER_GOODS,
  COTTAGE_POSTPAID_MAX_CENTS,
  COTTAGE_RARE_PER_GOODS,
  DEEP_EXTRACTOR_YIELD,
  DEFAULT_TAX_RATE_PCT,
  DIFFICULTY_MULT,
  ENERGY_PRIORITY_RATIO_THRESHOLD,
  FOREST_REGEN_PCT,
  GOODS_CEILING_PRICE_RATIO,
  GOODS_EMERGENCY_SALE_PRICE_MULT,
  INVEST_BUFFER_CAP_STEPS,
  INVEST_BUFFER_IDLE_TIMEOUT_TURNS,
  INVEST_MAX_STEP_UNITS,
  LABOR_WAGE_SWITCH_CAP_PCT,
  LOSS_CALL_MAX_POOL_SHARE_PER_TURN,
  LOSS_CALL_MAX_STREAK,
  LOSS_DOWNSIZE_STEP,
  MAX_ACTIVE_PRIVATE_CONSTRUCTIONS_PER_CITY,
  MAX_ASSET_UNITS,
  OVERPRODUCTION_STOCK_TARGET_MULT,
  PAYBACK_MAX_TURNS,
  PHYSICAL_RESOURCE_KEYS,
  PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS,
  PRIVATE_CONSTRUCTION_FROZEN_AUTO_CANCEL_TURNS,
  PRIVATE_CONSTRUCTION_PROGRESS_RESET_BPS,
  PRIVATE_CONSTRUCTION_STALL_FREEZE_TURNS,
  PRIVATE_STEEL_ROUNDING_TOLERANCE_UNITS,
  STAGED_OPEN_INPUT_FAILURE_MEMORY_TURNS,
  PRICE_HISTORY_LIMIT,
  PRICE_MAX_MULT,
  PRICE_MIN_MULT,
  RAW_MARKET_PRICES,
  RECYCLER_MAX_UNITS,
  RECYCLER_OUTPUT_PER_UNIT,
  RECYCLER_PHYSICAL_KEYS,
  RECYCLER_RUIN_DEPLETION_PER_OUTPUT,
  RICHNESS_MULT,
  STEEL_BUILD_DEMAND_HISTORY_TURNS,
  STEEL_CHAIN_FORECAST_MIN_DEMAND,
  STEEL_CHAIN_IDLE_PROTECTION_TURNS,
  STEEL_FLOW_DEFICIT_EPSILON,
  STEEL_MILL_EXPAND_MIN_INPUT_RATIO,
  STEEL_MILL_MIN_UNITS,
  STEEL_RAW_DEFICIT_TURNS_COVER,
  ROAD_META,
  ROAD_UPKEEP_WORKER_WAGE_RATIO,
  SECTOR_DEFS,
  SERVICE_KEYS,
  SEED_STARTING_CONSUMER_GOODS_FACTORY,
  STARTING_BALANCE_BUFFER_MULT,
  STARTING_BALANCE_MAX_ITERATIONS,
  STARTING_BALANCE_STOCK_TURNS,
  STARTING_SURVIVAL_MAX_RATIO,
  STARTING_SURVIVAL_MIN_RATIO,
  STARTING_SURVIVAL_TARGET_RATIO,
  SUBSISTENCE_BASE_INCOME_CENTS_PER_1K,
  SUBSISTENCE_CREDITS_RECYCLER_SHARE,
  SUBSISTENCE_MAX_DECLINE_SHARE,
  SUBSISTENCE_SURVIVAL_COVERAGE,
  POLICE_REFUND_MIN_CENTS,
  VILLAGE_BUY_ALLOWLIST,
  VILLAGE_DEMAND_PER_1K,
  VILLAGE_SELL_ALLOWLIST,
  VILLAGE_TRADE_PRICE_MULT,
  TARGET_WORKING_BUFFER_TURNS,
  WAREHOUSE_BASE_PRIVATE_CAP,
  WAREHOUSE_BASE_PUBLIC_CAP,
  WORKFORCE_PARTICIPATION,
  addStockpilePhysicalValue,
  assetEnergyNeedPerUnit,
  compareExpandVsOpen,
  computeAssetMaterialCost,
  computeAssetPaybackTurns,
  computeHexHardCap,
  computeNextCityResourcePriceCents,
  computeNextCityServicePriceCents,
  expansionRangeCostCents,
  getAssetHardCap,
  getBaseMarketPriceCents,
  getBaseServicePriceCents,
  getCityMarketPriceCents,
  getCityServicePriceCents,
  getPhysicalResourceCategory,
  getPhysicalResourceName,
  getPhysicalResourceShort,
  getRecyclerAdjacencyBonusFromCount,
  getRecyclerRadius,
  getRoadBuildSpec,
  getSectorServiceKey,
  getSectorStaffingMix,
  getStockpilePhysicalValue,
  hexOpenTotalCostCents,
  unitCostCents,
  type AssetMaterialCost,
} from './constants';
import {
  getTileFertility,
  isForestTile,
  isTilePassable,
} from './terrainModel';
import {
  getHeatDemandMult,
  getOpenFarmMultiplier,
  getPlanetBuildCostMult,
  getPlanetOrBaseline,
  getSolarEfficiency,
  getWaterQualityMult,
  getWindCatcherMult,
  hasUsableSurfaceWater,
} from './planet/modifiers';
import {
  computeAssetClassWageSplit,
  computeBuildingWageDueCents,
  computeCitySubsistenceCapacity,
  computeSubsistenceWageCents,
  computeWageAttractionWeight,
  getClassWageRateCents,
  getBuilderWageMultiplier,
  getPublicClassWageRateCents,
  getSectorOfferedWageCents,
  getSubsistenceFoodWaterNeedPerHead,
  getWorkerMarketWageFloorCents,
  hasCitySectorWageGap,
  isPublicWageMarket,
  stepCityWageRates,
} from './wages';
import {
  addResourceToCityWarehouse,
  depositProductionToCityWarehouse,
  dispatchCargoShipment,
  findAutoRoadPlan,
  findLogisticsRoute,
  getCityPrivateCapacity,
  getCityPublicCapacity,
  getWarehouseFreeUnits,
  refundAndCancelCargoShipment,
  type AutoRoadPlan,
} from './logistics';
import {
  OWNER_STOCK_ORDER,
  PRIVATE_OWNER_ORDER,
  addWarehouseQty,
  calcCostCents,
  cloneWarehouse,
  consumeStock,
  discardFreshOutputForAsset,
  discardFreshOutputForOwner,
  ensureCityWarehouse,
  fromStockUnits,
  getFreshClaimTotal,
  getFreshClaimUnits,
  getLiveOwnerKeys,
  getOwnerRevenueWallet,
  getStockView,
  getWarehouseMaxEntry,
  getWarehouseQty,
  getWarehouseTotal,
  getWarehouseTotalUnits,
  makeFreshOutputRegistry,
  maxAffordableStockUnits,
  recordFreshOutput,
  sinkStock,
  splitStockUnits,
  takeStockFromLiveKeys,
  toStockUnits,
  tradeStockAtomic,
  type FreshOutputRegistry,
  type TradeStockWalletTransfer,
} from './warehouse';
import {
  applyRoadEdgeDelta,
  deleteRoadEdgeTier,
  ensureTotalRoadLevel,
  getNeighbors,
  hasAnyRoadEdge,
  hexDistance,
  hexKey,
  riverEdgeKey,
  setRoadEdgeTier,
  tileHasRiver,
  tileHasSeaNeighbor,
} from './hexMath';
import {
  TREASURY_INCOME_CATEGORY_LABELS,
  applyCityPopDelta,
  classifyTreasuryIncomeReason,
  creditFromRuinsCents,
  depositAssetBufferByOwner,
  ensureAssetBufferByOwner,
  ensureCityClasses,
  ensureStateMoneyCents,
  fromCents,
  getOwnerDividendWallet,
  getOwnerWallet,
  getOwnershipShares,
  getWalletBalanceCents,
  makeEmptyEquity,
  makePoliceRefundReason,
  makePoliceUpkeepReason,
  normalizeEquityMap,
  privateEquityCents,
  refundBuilderWages,
  spendAssetBufferForUnits,
  splitEquityCentsForCity,
  unwindAssetBufferRefund,
  walletRefKey,
  resetCityClassTurnTelemetry,
  scaleEquityProportionally,
  splitProportionalCents,
  sumAllMoneyCents,
  sumCityMoneyCents,
  syncCityLegacyMirrors,
  syncCityPopFromClasses,
  syncDisplayCreditsFromCents,
  totalEquityCents,
  transfer,
  transferBuilderWages,
  transferClassSavings,
  withMoneyTransferStage,
  type WalletRef,
} from './money';
import {
  POLICE_CAPACITY_PER_UNIT,
  classifyPoliceMaterialShortage,
  computeCitySecurityBreakdown,
  getPoliceUpkeepAvailableCents,
  getSecurityTargetForClass,
  hasCityPoliceShortfall,
  isCityFoodOrWaterDeficit,
  isPoliceAsset,
  isPrivatePoliceAsset,
  normalizeLegacyPoliceAssets,
} from './security';
import type {
  AssetConstruction,
  AssetConstructionKind,
  AssetConstructionWaitReason,
  AssetPriority,
  AssetSector,
  AutoTradeRule,
  City,
  CityEnergyFlowBreakdowns,
  CityPendingConstructionsSummary,
  CityResourceFlowBreakdowns,
  CivTier,
  ClassMobilityEvent,
  EquityMap,
  FactionStockpile,
  GameState,
  HexBuildingType,
  HexTile,
  LogisticsSnapshot,
  MoneyFlowStage,
  MoneyTransferRecord,
  OwnerKey,
  PhysicalResourceKey,
  PoliceMaterialShortageDetail,
  PropertyAsset,
  PendingPropertyAssetOrder,
  QoLBreakdown,
  RawResourceType,
  ResourceBreakdownItem,
  ResourceFlowDetail,
  ServiceKey,
  SocialClassKey,
  Village,
} from './types';

function buildStarterHexEquity(sector: AssetSector, bookVal: number, isPriv: boolean): EquityMap {
  if (isPriv) {
    const elites = Math.round(bookVal * 0.7);
    const specialists = Math.round(bookVal * 0.2);
    return {
      state: 0,
      elites,
      specialists,
      workers: bookVal - elites - specialists,
    };
  }
  if (sector === 'recycler') {
    // Halve starting recycler state share (70% -> 35%) and distribute freed 35%
    // proportionally among elites (18->39%), specialists (8->17%), and workers (4->9%).
    const state = Math.round(bookVal * 0.35);
    const elites = Math.round(bookVal * 0.39);
    const specialists = Math.round(bookVal * 0.17);
    return {
      state,
      elites,
      specialists,
      workers: bookVal - state - elites - specialists,
    };
  }
  const state = Math.round(bookVal * 0.7);
  const elites = Math.round(bookVal * 0.18);
  const specialists = Math.round(bookVal * 0.08);
  return {
    state,
    elites,
    specialists,
    workers: bookVal - state - elites - specialists,
  };
}

export const ALL_OWNERS: readonly OwnerKey[] = ['state', 'workers', 'specialists', 'elites'];
export const ALL_CLASSES: readonly SocialClassKey[] = ['workers', 'specialists', 'elites'];

/** Protected liquidity floor for each investPool, in integer cents. */
export const INVEST_POOL_RESERVE_FLOORS_CENTS: Record<OwnerKey, number> = {
  state: 25000,
  workers: 1000,
  specialists: 2000,
  elites: 5000,
};

export function getInvestPoolFreeCents(
  state: GameState,
  city: City,
  ownerKey: SocialClassKey
): number {
  const wallet = getOwnerWallet(city, ownerKey);
  if (!wallet) return 0;
  return Math.max(
    0,
    getWalletBalanceCents(state, wallet) - (INVEST_POOL_RESERVE_FLOORS_CENTS[ownerKey] ?? 0)
  );
}

export function getTotalPrivateInvestFreeCents(
  state: GameState,
  city: City
): number {
  const live = getLiveOwnerKeys(city, { includeState: false, state });
  let total = 0;
  for (const ck of ALL_CLASSES) {
    if (!live.includes(ck)) continue;
    total += getInvestPoolFreeCents(state, city, ck);
  }
  return total;
}

/** True when the city has an active, non-paused producer of `resourceKey`. */
export function hasActiveResourceProducer(
  state: Pick<GameState, 'assets'>,
  city: Pick<City, 'id'>,
  resourceKey: string
): boolean {
  return (state.assets ?? []).some(
    (a) =>
      a.cityId === city.id &&
      a.units > 0 &&
      !a.paused &&
      !a.autoPaused &&
      getAssetOutputResource(a) === resourceKey &&
      (a.lastOutput === undefined || a.lastOutput > 0.05)
  );
}

/**
 * Power plants whose only fuel inputs are missing from both stock and active local
 * production must not be built: they would immediately idle while still triggering
 * energy-priority restrictions and wasting construction steel.
 */
export function isPowerPlantOperationalFuelAvailable(
  state: Pick<GameState, 'assets'>,
  city: City,
  sector: AssetSector
): boolean {
  const def = SECTOR_DEFS[sector];
  if (!def || def.energyProdPerUnit <= 0) return true;
  for (const [rawKey, perUnit] of Object.entries(def.inputsPerUnit ?? {})) {
    if (!perUnit || perUnit <= 0) continue;
    if (rawKey === 'steel') continue;
    if (rawKey === 'forestTimber') continue; // placement already requires live forest
    const rk = rawKey as PhysicalResourceKey;
    if (hasActiveResourceProducer(state, city, rk)) continue;
    if (getWarehouseTotal(city, rk, 'total') > 0.05) continue;
    return false;
  }
  return true;
}

/**
 * A staged open requiring hitech should only start when the full hitech requirement
 * is accessible or a live hitech producer exists; otherwise it freezes forever once
 * starting stock is consumed.
 */
export function hasFullStagedOpenHitechAvailability(
  state: GameState,
  city: City,
  owner: OwnerKey,
  sector: AssetSector,
  starterUnits: number,
  criticalStateSteelReserveUnits = 0
): boolean {
  const needed = computeAssetMaterialCost(
    sector,
    Math.max(1, Math.trunc(starterUnits)),
    true,
    0,
    1
  ).hitech;
  const neededUnits = toStockUnits(Math.max(0, needed));
  if (neededUnits <= 0) return true;
  if (hasActiveResourceProducer(state, city, 'hitech')) return true;
  const available = getAccessibleStagedMaterialUnits(state, city, owner, 'hitech', {
    sector,
    origin: owner === 'state' ? 'player' : 'private_ai',
    criticalStateSteelReserveUnits,
  });
  return available + 1e-6 >= neededUnits;
}

/** Turns to wait after lowering targetUtilization before another cut may happen. */
const UTIL_THROTTLE_COOLDOWN_TURNS = 3;

/** Deterministic equity-trade guardrails (prevents buy/sell ping-pong between classes). */
export const EQUITY_TRADE_MIN_CENTS = 1000;
export const EQUITY_TRADE_COOLDOWN_TURNS = 4;
export const EQUITY_TRADE_SPREAD_PCT = 0.05;
export const EQUITY_TRADE_LONG_LOSS_STREAK = 6;

/** Paused assets (manual or auto-paused/idle) are inactive for the current turn. */
function isAssetPausedForTurn(asset: Pick<PropertyAsset, 'paused' | 'autoPaused'>): boolean {
  return Boolean(asset.paused || asset.autoPaused);
}

/** Clear stale workforce/energy allocations (and optionally prior-turn cash flows) for inactive assets. */
function clearInactiveAssetAllocations(asset: PropertyAsset, resetTurnFlows = false): void {
  asset.lastOutput = 0;
  asset.lastWorkersAllocated = 0;
  asset.lastPublicWorkersAllocated = 0;
  asset.lastPrivateWorkersAllocated = 0;
  asset.lastEnergyAllocated = 0;
  if (resetTurnFlows) {
    asset.lastWagesCents = 0;
    asset.lastPublicWagesCents = 0;
    asset.lastPrivateWagesCents = 0;
    asset.lastUpkeepCents = 0;
    asset.lastTaxCents = 0;
    asset.lastRevenueCents = 0;
    asset.lastDividendCents = 0;
    asset.lastDividendPerUnitCents = 0;
    asset.lastOperatingCostCents = 0;
  }
}

/**
 * Computes effective utilization for an asset. Manual `stateLoadPct` affects
 * ONLY the state's equity share, while automatic `targetUtilization` throttling
 * applies to the whole asset (both private and state-backed shares).
 */
export function getAssetEffectiveLoadRatio(
  asset: PropertyAsset,
  isNeutral: boolean,
  allowZeroLogisticsUtilization = false
): {
  effectiveRatio: number;
  stateShare: number;
  privateShare: number;
  stateLoad: number;
  privateLoad: number;
} {
  const eqTot = totalEquityCents(asset.equityCents);
  const stateShare = isNeutral || eqTot <= 0 ? 0 : Math.max(0, Math.min(1, asset.equityCents.state / eqTot));
  const privateShare = Math.max(0, 1 - stateShare);
  // Loss-making logistics capacity may be throttled all the way down to its
  // actual demand (including zero when the city needs no transport capacity).
  // Startup world generation preserves the legacy 10% floor so seeded worlds stay stable.
  const minAutoUtilization =
    allowZeroLogisticsUtilization && SECTOR_DEFS[asset.sector]?.lisGenPerUnit > 0 ? 0 : 0.1;
  const autoUtilization = Math.max(minAutoUtilization, Math.min(1, asset.targetUtilization ?? 1));
  const manualStateLoad = Math.max(0, Math.min(1, (asset.stateLoadPct ?? 100) / 100));
  const stateLoad = Math.min(manualStateLoad, autoUtilization);
  const privateLoad = autoUtilization;
  return {
    effectiveRatio: stateShare * stateLoad + privateShare * privateLoad,
    stateShare,
    privateShare,
    stateLoad,
    privateLoad,
  };
}

/** Manually set state share load (0..100, step 10). Affects only state's equity share. */
export function setAssetStateLoadPct(
  state: GameState,
  assetId: string,
  stateLoadPct: number
): { ok: boolean; reason?: string; stateLoadPct?: number } {
  const asset = (state.assets ?? []).find((a) => a.id === assetId && a.units > 0);
  if (!asset) return { ok: false, reason: 'Актив не найден' };
  const city = state.cities.find((c) => c.id === asset.cityId);
  if (!city || city.owner < 0) return { ok: false, reason: 'У нейтрального города нет госдоли' };
  if ((asset.equityCents.state ?? 0) <= 0) {
    return { ok: false, reason: 'У государства нет доли в этом активе' };
  }
  const clamped = Math.max(0, Math.min(100, Math.round(stateLoadPct / 10) * 10));
  asset.stateLoadPct = clamped;
  return { ok: true, stateLoadPct: clamped };
}

/**
 * Class mobility pass: promotes workers->specialists and specialists->elites on demand/wealth,
 * demotes on prolonged unemployment/income drop. Transfers strictly proportional wallet cash
 * so money conservation drift stays exactly 0.
 */
export function runCityClassMobility(
  state: GameState,
  city: City,
  openJobsByClass: Record<SocialClassKey, number>,
  civTier: CivTier,
  ledger?: MoneyTransferRecord[]
): ClassMobilityEvent[] {
  const classes = ensureCityClasses(city);
  const events: ClassMobilityEvent[] = [];
  const moveClass = (from: SocialClassKey, to: SocialClassKey, rawCount: number) => {
    const src = classes[from];
    const dst = classes[to];
    const minKeep = from === 'workers' ? 200 : 10;
    const count = Math.max(0, Math.min(Math.trunc(rawCount), Math.max(0, src.pop - minKeep)));
    if (count <= 0 || src.pop <= 0) return;
    const prevPop = src.pop;
    const walletShare = Math.trunc((Math.max(0, src.walletCents) * count) / prevPop);
    const paid =
      walletShare > 0
        ? transfer(
            state,
            { kind: 'classWallet', cityId: city.id, classKey: from },
            { kind: 'classWallet', cityId: city.id, classKey: to },
            walletShare,
            `mobility:${from}->${to}`,
            { capToAvailable: true, ledger }
          )
        : 0;
    src.pop -= count;
    dst.pop += count;
    events.push({ from, to, count, transferredCashCents: paid });
  };

  const part = Math.max(0.05, WORKFORCE_PARTICIPATION);
  const netClassIncomeCents = (ck: SocialClassKey): number => {
    const cls = classes[ck];
    if (!cls) return 0;
    if (ck === 'elites') return cls.lastWagesCents + cls.lastDividendsCents;
    const housing = ck === 'specialists' ? Math.max(0, cls.lastHousingPaidCents ?? 0) : 0;
    return cls.lastWagesCents - housing;
  };
  const workerNetIncPer1k =
    classes.workers.pop > 0 ? (netClassIncomeCents('workers') * 1000) / classes.workers.pop : 0;
  const specNetIncPer1k =
    classes.specialists.pop > 0 ? (netClassIncomeCents('specialists') * 1000) / classes.specialists.pop : 0;
  const specTotalIncPer1k =
    classes.specialists.pop > 0
      ? (((classes.specialists.lastWagesCents -
          Math.max(0, classes.specialists.lastHousingPaidCents ?? 0) +
          classes.specialists.lastDividendsCents) *
          1000) /
          classes.specialists.pop)
      : 0;
  const specWealthPerCapita =
    classes.specialists.pop > 0
      ? (classes.specialists.walletCents + classes.specialists.investPoolCents) / classes.specialists.pop
      : 0;
  const workerWageRateCents = getClassWageRateCents(city, 'workers');
  const specWageRateCents = getClassWageRateCents(city, 'specialists');
  const specHousingPer1k =
    classes.specialists.pop > 0
      ? (Math.max(0, classes.specialists.lastHousingPaidCents ?? 0) * 1000) / classes.specialists.pop
      : 0;
  const specOfferedNetPer1k = Math.max(0, specWageRateCents - specHousingPer1k);

  // Track unemployment / income-drop streaks before mobility
  for (const ck of ALL_CLASSES) {
    const cls = classes[ck];
    const activePop = Math.max(1, Math.round(cls.pop * part));
    const unempRatio = cls.unemployed / activePop;
    cls.unemploymentStreak = unempRatio >= 0.25 ? (cls.unemploymentStreak ?? 0) + 1 : 0;
    const incNow = netClassIncomeCents(ck);
    const incPerCapita = cls.pop > 0 ? Math.round((incNow * 1000) / cls.pop) : 0;
    const prevInc = cls.prevIncomePerCapitaCents ?? incPerCapita;
    cls.incomeDropStreak = prevInc > 0 && incPerCapita < prevInc * 0.85 ? (cls.incomeDropStreak ?? 0) + 1 : 0;
    cls.prevIncomePerCapitaCents = Math.round(prevInc * 0.6 + incPerCapita * 0.4);
  }

  // Upward: Worker -> Specialist only when open specialist jobs pay a better NET wage
  // (specialists pay housing; dividends are ignored for this comparison), with 2% hysteresis.
  let promotedWorkersToSpec = false;
  if (
    openJobsByClass.specialists > 0 &&
    Math.max(specNetIncPer1k, specOfferedNetPer1k) > workerNetIncPer1k * 1.02
  ) {
    const eduMult = 0.6 + civTier * 0.25;
    const capByPop = Math.floor(classes.workers.pop * 0.03 * eduMult);
    const capByJobs = Math.ceil(openJobsByClass.specialists / part);
    const k = Math.min(capByPop, capByJobs);
    if (k > 0) {
      moveClass('workers', 'specialists', k);
      promotedWorkersToSpec = true;
    }
  }

  // Upward: Specialist -> Elite (accumulated capital + income)
  if (specWealthPerCapita >= 200 && specTotalIncPer1k >= 1200) {
    const k = Math.floor(classes.specialists.pop * 0.012);
    if (k > 0) moveClass('specialists', 'elites', k);
  }

  // Downward: Elite -> Specialist on prolonged unemployment or falling income
  if (classes.elites.unemploymentStreak >= 2 || classes.elites.incomeDropStreak >= 2) {
    const k = Math.floor(classes.elites.pop * 0.04);
    if (k > 0) moveClass('elites', 'specialists', k);
  }

  // Worker shortage with worker wage rate above specialist NET wage (with 2% hysteresis):
  // unemployed specialists move first, then employed specialists earning less than the offered worker wage.
  // Skip if workers were just promoted to specialists this turn to prevent same-turn ping-pong.
  if (!promotedWorkersToSpec && openJobsByClass.workers > 0 && classes.specialists.pop > 10) {
    if (workerWageRateCents > specNetIncPer1k * 1.02) {
      const shortageTarget = Math.ceil(openJobsByClass.workers / part);
      const specUnemployed = Math.max(0, classes.specialists.unemployed ?? 0);
      const employedCap = Math.floor(classes.specialists.pop * 0.03);
      const candidates = specUnemployed + employedCap;
      const k = Math.min(classes.specialists.pop - 10, shortageTarget, candidates);
      if (k > 0) moveClass('specialists', 'workers', k);
    }
  }

  // Downward: Specialist -> Worker on prolonged unemployment or falling income
  if (!promotedWorkersToSpec && (classes.specialists.unemploymentStreak >= 2 || classes.specialists.incomeDropStreak >= 2)) {
    const k = Math.floor(classes.specialists.pop * 0.035);
    if (k > 0) moveClass('specialists', 'workers', k);
  }

  city.lastClassMobility = events;
  syncCityPopFromClasses(city);
  syncCityLegacyMirrors(city);
  return events;
}

/** Initialize or resize city.classes headcounts from actual starting assets (+12% reserve). */
export function initializeCityClassesFromAssets(state: GameState, city: City): void {
  const classes = ensureCityClasses(city);
  const totalPop = Math.max(500, Math.round(city.pop));
  const assets = (state.assets ?? []).filter(
    (a) => a.cityId === city.id && a.units > 0 && !isAssetPausedForTurn(a)
  );

  let reqWorkers = 0;
  let reqSpecialists = 0;
  let reqElites = 0;
  for (const a of assets) {
    const def = SECTOR_DEFS[a.sector];
    const mix = getSectorStaffingMix(a.sector);
    const needed = a.units * def.workersPerUnit;
    reqWorkers += needed * mix.workers;
    reqSpecialists += needed * mix.specialists;
    reqElites += needed * mix.elites;
  }

  // Reserve 12% headroom above asset staffing demand so starting cities have breathing room.
  const reserveMult = 1.12;
  const part = Math.max(0.05, WORKFORCE_PARTICIPATION);
  const totalReq = reqWorkers + reqSpecialists + reqElites;

  let workersPop: number;
  let specPop: number;
  let elitesPop: number;

  if (totalReq > 0) {
    const scaledSpec = Math.round((reqSpecialists * reserveMult) / part);
    const scaledElites = Math.round((reqElites * reserveMult) / part);
    const maxNonWorker = Math.round(totalPop * 0.45);
    const rawNonWorker = scaledSpec + scaledElites;
    if (rawNonWorker > maxNonWorker && rawNonWorker > 0) {
      const clamp = maxNonWorker / rawNonWorker;
      specPop = Math.max(Math.round(totalPop * 0.08), Math.round(scaledSpec * clamp));
      elitesPop = Math.max(Math.round(totalPop * 0.02), Math.round(scaledElites * clamp));
    } else {
      // Ensure viable specialist/elite floor so housing and capital pools function from Turn 1.
      specPop = Math.max(Math.round(totalPop * 0.12), Math.min(Math.round(totalPop * 0.35), scaledSpec));
      elitesPop = Math.max(Math.round(totalPop * 0.03), Math.min(Math.round(totalPop * 0.12), scaledElites));
    }
    workersPop = Math.max(100, totalPop - specPop - elitesPop);
    if (workersPop + specPop + elitesPop !== totalPop) {
      specPop = Math.max(0, totalPop - workersPop - elitesPop);
    }
  } else {
    elitesPop = Math.round(totalPop * 0.05);
    specPop = Math.round(totalPop * 0.20);
    workersPop = Math.max(0, totalPop - specPop - elitesPop);
  }

  classes.workers.pop = workersPop;
  classes.specialists.pop = specPop;
  classes.elites.pop = elitesPop;

  // Redistribute initial liquid cash across the 3 classes proportionally to population & wealth tier.
  const totalWallet =
    classes.workers.walletCents + classes.specialists.walletCents + classes.elites.walletCents;
  const wWeight = workersPop * 1.0;
  const sWeight = specPop * 1.6;
  const eWeight = elitesPop * 2.8;
  const wSum = Math.max(1, wWeight + sWeight + eWeight);
  const wWallet = Math.round((totalWallet * wWeight) / wSum);
  const sWallet = Math.round((totalWallet * sWeight) / wSum);
  const eWallet = Math.max(0, totalWallet - wWallet - sWallet);
  classes.workers.walletCents = wWallet;
  classes.specialists.walletCents = sWallet;
  classes.elites.walletCents = eWallet;

  syncCityPopFromClasses(city);
  syncCityLegacyMirrors(city);
}


// Sectors that are never shrunk or closed by loss-driven downsizing in state-backed
// cities: basic urban/infrastructure services must stay available regardless of
// temporary operating deficits (they are funded by loss_call when possible).
// Neutral cities have no treasury safety net, so persistent losses there may
// still downsize these sectors instead of draining owners' investPools forever.
// Below this environmental open-farm factor (season/hazards/water quality, excluding
// soil fertility), starting food AI prefers a closed hydroponics dome when available.
const FARM_ENV_FALLBACK_MULT = 0.75;
const PROTECTED_CORE_SECTORS = new Set<AssetSector>([
  'farm', 'hydroponics', 'water', 'glacier_water', 'wind_water', 'housing', 'hospital',
  'city_logistics', 'warehouse', 'truck_station', 'security_hq',
  'recycler', 'heating_plant',
]);
const AGRICULTURE_PRODUCTION_SECTORS = new Set<AssetSector>(['farm', 'hydroponics']);
function isProtectedCoreSector(sector: AssetSector, startupBootstrap: boolean): boolean {
  if (!PROTECTED_CORE_SECTORS.has(sector)) return false;
  return startupBootstrap || !AGRICULTURE_PRODUCTION_SECTORS.has(sector);
}

const STEEL_CHAIN_SECTORS = new Set<AssetSector>([
  'iron', 'coal', 'charcoal_kiln', 'steel_mill',
]);

/** Sectors that produce city logistics capacity (continuity infrastructure that must stay staffed). */
function isLogisticsContinuitySector(sector: AssetSector): boolean {
  return SECTOR_DEFS[sector].lisGenPerUnit > 0;
}

/** Small capacity reserve above active LIS demand when right-sizing loss-making logistics assets. */
const LOGISTICS_CAPACITY_RESERVE_MULT = 1.05;
/** Floor for throttled logistics utilization when there is still positive demand. */
const LOGISTICS_THROTTLE_MIN_UTIL = 0.01;
/** Reserve above structural demand when clamping loss downsizing for essential city capacity. */
const ESSENTIAL_CAPACITY_RESERVE_MULT = 1.05;
/** Output cover below which a loss-making producer is considered to be serving scarce demand. */
const SCARCE_OUTPUT_COVER_TURNS = 12;
/** Minimum physical water reserve (in default-reserve multiples) for glacier loss-pause. */
const GLACIER_WATER_PAUSE_RESERVE_MULT = 2;
/** Minimum water stock cover (turns) before a loss-making glacier pump is paused. */
const GLACIER_WATER_PAUSE_MIN_COVER_TURNS = 4;

/**
 * True when a neutral city holds an ample physical water reserve. Loss-making glacier
 * pumps in this state should throttle/pause instead of draining owners; the check is
 * strictly stock-based so real physical water deficits keep them protected/active.
 */
function hasAmplePhysicalWaterReserve(state: GameState, city: City): boolean {
  if ((city.logisticsStats?.deficits?.water ?? 0) > 0.05) return false;
  const stock = getWarehouseTotal(city, 'water', 'total');
  const reserve = getDefaultPublicStockReserve(city, 'water');
  if (stock < reserve * GLACIER_WATER_PAUSE_RESERVE_MULT) return false;
  return getCityResourceTurnsCover(state, city, 'water') >= GLACIER_WATER_PAUSE_MIN_COVER_TURNS;
}

/**
 * Structural per-turn demand for a physical resource, excluding current production
 * forecasts so a loss-making producer cannot justify its own excess capacity.
 */
function getCityResourceStructuralDemand(
  state: GameState,
  city: City,
  resource: PhysicalResourceKey,
  summary?: Pick<CityTurnSummary, 'deficits' | 'consumed'>,
  options?: { liveOnly?: boolean }
): number {
  const civTier = city.civTier ?? computeAssetCityCivTier(state, city);
  const tMeta = CIV_TIER_META[civTier];
  const latitude = state.height > 1 ? Math.abs((city.y / (state.height - 1)) * 2 - 1) : 0;
  const { marketPop, marketPopK, subsistenceCovered } = getCityMarketPopulation(state, city);
  let popBase = 0;
  if (resource === 'food') popBase = marketPopK * 2.0;
  else if (resource === 'water') popBase = marketPopK * 1.0;
  else if (resource === 'fuel') popBase = marketPopK * tMeta.fuelPer1k;
  else if (resource === 'goods') {
    const wK = Math.max(0, (city.classes?.workers?.pop ?? city.pop) - subsistenceCovered) / 1000;
    const sK = (city.classes?.specialists?.pop ?? 0) / 1000;
    const eK = (city.classes?.elites?.pop ?? 0) / 1000;
    popBase =
      wK * CLASS_BASKET_MULT.workers.goodsPer1k +
      sK * CLASS_BASKET_MULT.specialists.goodsPer1k +
      eK * CLASS_BASKET_MULT.elites.goodsPer1k;
  } else if (resource === 'coal') {
    popBase = computeCityHeatBalance(state, city, { marketPop }).coalNeed;
  }
  const prevCons = city.marketStats?.[resource]?.localCons ?? 0;
  const avgCons = city.avgConsumption?.[resource] ?? 0;
  const curCons = summary?.consumed?.[resource] ?? 0;
  const curDeficit = summary?.deficits?.[resource] ?? 0;
  const logiDeficit = city.logisticsStats?.deficits?.[resource] ?? 0;
  let constructionDemand = 0;
  if (resource === 'hitech') {
    for (const c of state.assetConstructions ?? []) {
      if (c.cityId !== city.id || c.sector === 'hitech_fab') continue;
      if (c.status === 'cancelled' as never) continue;
      const remUnits = Math.max(0, (c.requiredHitechUnits ?? 0) - (c.consumedHitechUnits ?? 0));
      constructionDemand += fromStockUnits(remUnits);
    }
  }
  if (options?.liveOnly) {
    // Current industrial input demand from active city assets. Together with popBase
    // this is the live demand base that survives population / demand collapse.
    const isNeutral = city.owner < 0;
    let assetInputDemand = 0;
    for (const a of state.assets ?? []) {
      if (a.cityId !== city.id || a.units <= 0 || isAssetPausedForTurn(a)) continue;
      const inputPerUnit = SECTOR_DEFS[a.sector].inputsPerUnit?.[resource] ?? 0;
      if (inputPerUnit <= 0) continue;
      const load = Math.max(
        0,
        Math.min(1, getAssetEffectiveLoadRatio(a, isNeutral).effectiveRatio)
      );
      assetInputDemand += a.units * inputPerUnit * load;
    }
    const liveDemand = Math.max(
      popBase + assetInputDemand,
      curCons,
      curDeficit,
      logiDeficit,
      constructionDemand
    );
    const historicalDemand = Math.max(prevCons, avgCons);
    // Clearing capacity below a loss-making asset must not be pinned by rolling
    // pre-collapse averages once live population/industry demand exists. Keep a
    // small smoothing allowance so normal short-term dips still retain capacity,
    // and still allow downsizing when live demand has fully collapsed to zero.
    const smoothingCap = Math.max(liveDemand, 1) * 2;
    return Math.max(liveDemand, Math.min(historicalDemand, smoothingCap));
  }
  return Math.max(popBase, prevCons, avgCons, curCons, curDeficit, logiDeficit, constructionDemand);
}

function getAssetSingleOutputCapacityPerUnit(
  state: GameState,
  city: City,
  asset: PropertyAsset
): number {
  const def = SECTOR_DEFS[asset.sector];
  const outRes = getAssetOutputResource(asset);
  if (!outRes || def.outputPerUnit <= 0) return 0;
  const tile = def.isUrban ? null : getTileByHexId(state, asset.hexId) ?? null;
  const site = evaluateAssetSite(state, city, asset.sector, tile, undefined, asset.resource);
  return site.valid ? def.outputPerUnit * site.siteMult : 0;
}

function getOtherSingleOutputCapacity(
  state: GameState,
  city: City,
  excludeAssetId: string,
  resource: PhysicalResourceKey,
  includeRecyclers = false
): number {
  let total = 0;
  const recyclerKey =
    includeRecyclers && (RECYCLER_PHYSICAL_KEYS as readonly string[]).includes(resource)
      ? resource
      : null;
  const recyclerFactors = recyclerKey ? computeRecyclerOutputFactors(city) : undefined;
  for (const other of state.assets ?? []) {
    if (
      other.id === excludeAssetId ||
      other.cityId !== city.id ||
      other.units <= 0 ||
      isAssetPausedForTurn(other)
    ) {
      continue;
    }
    if (getAssetOutputResource(other) === resource) {
      total += other.units * getAssetSingleOutputCapacityPerUnit(state, city, other);
      continue;
    }
    // Glacier water pumps compete with ruin recyclers on the same water market.
    if (recyclerKey && other.sector === 'recycler') {
      const tile = getTileByHexId(state, other.hexId);
      if (!tile?.ruins) continue;
      const extracted = computeRecyclerExtraction(tile.ruins, other.units, recyclerFactors);
      total += Math.max(0, extracted.produced[recyclerKey] ?? 0);
    }
  }
  return total;
}

/** Physical resources an asset can actually produce in this city (including ruin yields). */
function getAssetPhysicalOutputResourcesForCapacity(
  state: GameState,
  asset: PropertyAsset
): PhysicalResourceKey[] {
  const keys: PhysicalResourceKey[] = [];
  const outRes = getAssetOutputResource(asset);
  if (outRes) keys.push(outRes);
  if (asset.sector === 'recycler') {
    const tile = getTileByHexId(state, asset.hexId);
    if (tile?.ruins) {
      for (const rk of RECYCLER_PHYSICAL_KEYS) {
        if (((tile.ruins as any)?.[rk] ?? 0) > 0 && !keys.includes(rk)) keys.push(rk);
      }
    }
  }
  return keys;
}

/** True when a loss-making asset currently supplies a resource/service that is genuinely scarce. */
function assetServesScarceOutput(
  state: GameState,
  city: City,
  asset: PropertyAsset,
  includeRecyclerSupply = true,
  legacyStartupBehavior = false
): boolean {
  const def = SECTOR_DEFS[asset.sector];
  if (def.lisGenPerUnit > 0) return false;
  const outputs = getAssetPhysicalOutputResourcesForCapacity(state, asset);
  const singleOutput = outputs.length === 1 ? outputs[0] : null;
  for (const rk of outputs) {
    const demand = getCityResourceStructuralDemand(state, city, rk, undefined, { liveOnly: true });
    if (demand <= 0.01) continue;
    if (legacyStartupBehavior) {
      if (getCityResourceTurnsCover(state, city, rk) >= SCARCE_OUTPUT_COVER_TURNS) continue;
    } else {
      // A recorded physical/market deficit is real scarcity regardless of theoretical
      // capacity on paper; protecting production here lets targetUtilization recover.
      if ((city.logisticsStats?.deficits?.[rk] ?? 0) > 0.05) return true;
      // Use total physical city stock for scarcity, not only market-tradable stock:
      // state warehouses with sales disabled still feed the city (e.g. coal heating).
      const physicalStock = getWarehouseTotal(city, rk, 'total');
      const physicalCover = physicalStock / Math.max(demand, 0.01);
      if (physicalCover >= SCARCE_OUTPUT_COVER_TURNS) continue;
    }
    // An empty stockpile alone does not make this asset's output scarce when the city's
    // production capacity still covers structural demand after a throttle step. Without
    // this check an overbuilt asset in a collapsed-demand neutral city looks "scarce"
    // forever just because demand is tiny and stock is zero, exempting it from throttling.
    if (singleOutput === rk) {
      const perUnit = getAssetSingleOutputCapacityPerUnit(state, city, asset);
      if (perUnit > 1e-6) {
        const otherCapacity = getOtherSingleOutputCapacity(
          state,
          city,
          asset.id,
          rk,
          includeRecyclerSupply && asset.sector === 'glacier_water'
        );
        const currentUtil = Math.max(0.1, Math.min(1, asset.targetUtilization ?? 1));
        const throttledUtil = Math.max(0.1, Number((currentUtil - 0.25).toFixed(2)));
        const capacityAfterThrottle = otherCapacity + asset.units * perUnit * throttledUtil;
        if (capacityAfterThrottle >= demand * ESSENTIAL_CAPACITY_RESERVE_MULT) continue;
      }
    }
    return true;
  }
  if (def.energyProdPerUnit > 0) {
    const last = city.lastEnergyFlowBreakdowns;
    if (last && last.energyRequired > 1e-6 && last.energyProduced <= last.energyRequired + 1e-6) {
      return true;
    }
  }
  if ((def.heatOutputPerUnit ?? 0) > 0 && (city.lastHeatingSatisfied ?? 1) < 0.99) {
    return true;
  }
  return false;
}

/**
 * Minimum units a loss-making asset must keep so loss downsizing only removes surplus
 * capacity and never collapses essential city production or logistics below demand.
 */
function getAssetMinimumCapacityUnits(
  state: GameState,
  city: City,
  asset: PropertyAsset,
  summary?: Pick<CityTurnSummary, 'deficits' | 'consumed'>,
  includeRecyclerSupply = true,
  legacyStartupBehavior = false
): number {
  const def = SECTOR_DEFS[asset.sector];
  let minUnits = 0;
  const outRes = getAssetOutputResource(asset);
  if (outRes) {
    const perUnit = getAssetSingleOutputCapacityPerUnit(state, city, asset);
    if (perUnit > 1e-6) {
      const demand =
        getCityResourceStructuralDemand(state, city, outRes, summary, { liveOnly: true }) *
        ESSENTIAL_CAPACITY_RESERVE_MULT;
      const otherCapacity = getOtherSingleOutputCapacity(
        state,
        city,
        asset.id,
        outRes,
        includeRecyclerSupply && asset.sector === 'glacier_water'
      );
      minUnits = Math.max(
        minUnits,
        Math.ceil(Math.max(0, demand - otherCapacity) / perUnit - 1e-9)
      );
    }
  }
  if (def.lisGenPerUnit > 0) {
    let requiredTotal = 0;
    let otherCapacity = 0;
    for (const other of state.assets ?? []) {
      if (other.cityId !== city.id || other.units <= 0 || isAssetPausedForTurn(other)) {
        continue;
      }
      const otherDef = SECTOR_DEFS[other.sector];
      requiredTotal += otherDef.lisDemandPerUnit * other.units;
      if (other.id !== asset.id) {
        otherCapacity += other.units * otherDef.lisGenPerUnit;
      }
    }
    requiredTotal *= ESSENTIAL_CAPACITY_RESERVE_MULT;
    minUnits = Math.max(
      minUnits,
      Math.ceil(Math.max(0, requiredTotal - otherCapacity) / def.lisGenPerUnit - 1e-9)
    );
  }
  if (def.energyProdPerUnit > 0) {
    const balance = computeCityFullDemandBalance(state, city, new Set(state.riverEdges));
    const requiredTotal = (balance.demand.energy ?? 0) * ESSENTIAL_CAPACITY_RESERVE_MULT;
    let otherCapacity = 0;
    for (const other of state.assets ?? []) {
      if (
        other.id === asset.id ||
        other.cityId !== city.id ||
        other.units <= 0 ||
        isAssetPausedForTurn(other)
      ) {
        continue;
      }
      otherCapacity +=
        other.units *
        SECTOR_DEFS[other.sector].energyProdPerUnit *
        (other.sector === 'solar_panel' ? getSolarEfficiency(state.planet) : 1);
    }
    const selfPerUnit =
      def.energyProdPerUnit *
      (asset.sector === 'solar_panel' ? getSolarEfficiency(state.planet) : 1);
    if (selfPerUnit > 1e-9) {
      minUnits = Math.max(
        minUnits,
        Math.ceil(Math.max(0, requiredTotal - otherCapacity) / selfPerUnit - 1e-9)
      );
    }
  }
  const physicalOutputs = getAssetPhysicalOutputResourcesForCapacity(state, asset);
  if (
    physicalOutputs.length > 1 &&
    assetServesScarceOutput(state, city, asset, includeRecyclerSupply, legacyStartupBehavior)
  ) {
    minUnits = Math.max(minUnits, asset.units);
  }
  return Math.max(0, Math.floor(minUnits));
}

/**
 * True when a logistics-capacity asset should be sized from actual city logistics demand
 * (loss-making now, or already throttled on a previous turn so it can recover smoothly).
 */
function isLogisticsThrottleCandidate(asset: PropertyAsset): boolean {
  const def = SECTOR_DEFS[asset.sector];
  if (def.lisGenPerUnit <= 0) return false;
  const prevCost = asset.lastOperatingCostCents ?? 0;
  const prevLoss = prevCost > 0 && isAssetOperatingLoss(asset.lastRevenueCents ?? 0, prevCost);
  return prevLoss || (asset.lossStreak ?? 0) > 0 || (asset.targetUtilization ?? 1) < 1;
}

/** Hard cooldown (turns) before a sector closed/removed by losses may be opened again. */
export const LOSS_CLOSE_SECTOR_COOLDOWN_TURNS = 10;

/** Record a loss-driven closure/removal and arm the hard reopen cooldown for this city+sector. */
function recordSectorLossClose(
  city: City | undefined,
  asset: PropertyAsset | null | undefined,
  sector: AssetSector,
  turn: number,
  reason: string,
  cooldownTurns = LOSS_CLOSE_SECTOR_COOLDOWN_TURNS
): void {
  const closedTurn = Math.max(1, Math.trunc(turn));
  const cooldownUntilTurn = closedTurn + Math.max(1, Math.trunc(cooldownTurns));
  if (asset) {
    asset.lastLossCloseTurn = closedTurn;
    asset.lastLossCloseReason = reason;
  }
  if (!city) return;
  if (!city.sectorLossClose) city.sectorLossClose = {};
  const prev = city.sectorLossClose[sector];
  if (
    !prev ||
    closedTurn >= prev.closedTurn ||
    cooldownUntilTurn > prev.cooldownUntilTurn
  ) {
    city.sectorLossClose[sector] = { closedTurn, reason, cooldownUntilTurn };
  }
  if (!city.privateSectorCooldownUntil) city.privateSectorCooldownUntil = {};
  city.privateSectorCooldownUntil[sector] = Math.max(
    city.privateSectorCooldownUntil[sector] ?? 0,
    cooldownUntilTurn
  );
}

/** Active hard cooldown info for a loss-closed sector, or null when reopening is allowed. */
function getActiveLossCloseCooldown(
  city: Pick<City, 'sectorLossClose'>,
  sector: AssetSector,
  turn: number
): { closedTurn: number; reason: string; cooldownUntilTurn: number } | null {
  const rec = city.sectorLossClose?.[sector];
  if (!rec) return null;
  return Math.trunc(turn) < rec.cooldownUntilTurn ? rec : null;
}

/**
 * True while a city's steel production chain is actively under construction
 * (incomplete: missing iron, coal/charcoal_kiln, or steel_mill < STEEL_MILL_MIN_UNITS).
 * Isolated single-sector loss tests with allowAIExpansion=false remain unprotected.
 */
function isSteelChainUnderConstruction(
  cityAssets: PropertyAsset[],
  allowAIExpansion: boolean
): boolean {
  const hasIron = cityAssets.some((a) => a.sector === 'iron' && a.units > 0 && !a.paused);
  const hasCoalOrKiln = cityAssets.some(
    (a) => (a.sector === 'coal' || a.sector === 'charcoal_kiln') && a.units > 0 && !a.paused
  );
  const steelMillUnits = cityAssets
    .filter((a) => a.sector === 'steel_mill' && a.units > 0 && !a.paused)
    .reduce((s, a) => s + a.units, 0);
  const linkCount = Number(hasIron) + Number(hasCoalOrKiln) + Number(steelMillUnits > 0);
  if (linkCount === 0) return false;
  const chainComplete = hasIron && hasCoalOrKiln && steelMillUnits >= STEEL_MILL_MIN_UNITS;
  if (chainComplete) return false;
  return linkCount >= 2 || allowAIExpansion;
}

export function isAssetOperatingLoss(revenueCents: number, operatingCostCents: number): boolean {
  return revenueCents < operatingCostCents;
}

export interface TreasuryPropertyFlowForecast {
  produced: number;
  consumed: number;
  net: number;
  sources: ResourceFlowDetail[];
  sinks: ResourceFlowDetail[];
  /** Net delta recorded in lastTransferLedger from the previous completed turn, if available. */
  lastTurnLedgerNet?: number;
}

function summarizeTreasuryLedger(
  ledger: MoneyTransferRecord[],
  faction: number,
  state?: Pick<GameState, 'assets' | 'cities'>
): {
  producedCents: number;
  consumedCents: number;
  sources: ResourceFlowDetail[];
  sinks: ResourceFlowDetail[];
} {
  const stateKey = `state:${faction}`;
  const assetById = new Map<string, PropertyAsset>();
  const cityById = new Map<string, City>();
  for (const c of state?.cities ?? []) cityById.set(c.id, c);
  for (const a of state?.assets ?? []) assetById.set(a.id, a);

  const labelForReason = (reason: string, isIncoming: boolean): { category: string; detailLabel: string } => {
    const parts = reason.split(':');
    const kind = parts[0];
    if (isIncoming) {
      const catKey = classifyTreasuryIncomeReason(reason);
      const category = TREASURY_INCOME_CATEGORY_LABELS[catKey];
      if (kind === 'income_tax') {
        const ckLabel = parts[1] === 'workers' ? 'Рабочие' : parts[1] === 'specialists' ? 'Специалисты' : parts[1] === 'elites' ? 'Элита' : parts[1] ?? 'граждане';
        return { category, detailLabel: ckLabel };
      }
      if (kind === 'tax') {
        const sector = parts[1] as AssetSector;
        const sectorName = SECTOR_DEFS[sector]?.name ?? parts[1] ?? 'актив';
        return { category, detailLabel: sectorName };
      }
      if (kind === 'dividend') {
        const asset = assetById.get(parts[1]);
        const name = asset ? SECTOR_DEFS[asset.sector]?.name ?? asset.id : parts[1] ?? 'актив';
        const city = asset ? cityById.get(asset.cityId)?.name : undefined;
        return { category, detailLabel: city ? `${name} · ${city}` : name };
      }
      if (kind === 'service' || kind === 'energy_tariff' || kind === 'logistics_tariff') {
        const sector = parts[1] as AssetSector;
        const sectorName = SECTOR_DEFS[sector]?.name ?? parts[1] ?? 'сервис';
        return { category, detailLabel: sectorName };
      }
      if (kind === 'ruins_credits') {
        const asset = assetById.get(parts[1]);
        const city = asset ? cityById.get(asset.cityId)?.name : undefined;
        return { category, detailLabel: city ? `Руины · ${city}` : parts[1] ?? 'Руины' };
      }
      if (kind === 'state_wage_savings') {
        const asset = assetById.get(parts[1]);
        const name = asset ? SECTOR_DEFS[asset.sector]?.name ?? asset.id : parts[1] ?? 'актив';
        return { category, detailLabel: `Экономия гос. з/п · ${name}` };
      }
      if (kind === 'police_refund') {
        const asset = assetById.get(parts[1]);
        const city = asset ? cityById.get(asset.cityId)?.name : undefined;
        return { category: 'Возврат остатка (Полиция)', detailLabel: city ? `Полиция · ${city}` : 'Полиция' };
      }
      if (kind === 'police_takeover') {
        const asset = assetById.get(parts[1]);
        const city = asset ? cityById.get(asset.cityId)?.name : undefined;
        return { category: 'Перехват доли полиции', detailLabel: city ? `Полиция · ${city}` : 'Полиция' };
      }
      return { category, detailLabel: reason };
    }
    if (kind === 'rev') {
      const sector = parts[1] as AssetSector;
      const sectorName = SECTOR_DEFS[sector]?.name ?? parts[1] ?? 'актив';
      return { category: 'Финансирование спроса активов', detailLabel: sectorName };
    }
    if (kind === 'police_upkeep') {
      const asset = assetById.get(parts[1]);
      const city = asset ? cityById.get(asset.cityId)?.name : undefined;
      return { category: 'Содержание полиции', detailLabel: city ? `Полиция · ${city}` : 'Полиция' };
    }
    if (kind === 'police_takeover') {
      const asset = assetById.get(parts[1]);
      const city = asset ? cityById.get(asset.cityId)?.name : undefined;
      return { category: 'Перехват доли полиции', detailLabel: city ? `Полиция · ${city}` : 'Полиция' };
    }
    if (kind === 'open_police' || kind === 'expand_police') {
      return { category: 'Инвестиции в полицию', detailLabel: reason };
    }
    if (kind === 'loss_call') {
      const asset = assetById.get(parts[1]);
      const name = asset ? SECTOR_DEFS[asset.sector]?.name ?? asset.id : parts[1] ?? 'актив';
      const city = asset ? cityById.get(asset.cityId)?.name : undefined;
      return { category: 'Покрытие убытков активов', detailLabel: city ? `${name} · ${city}` : name };
    }
    if (kind === 'input_funding') {
      const asset = assetById.get(parts[1]);
      const name = asset ? SECTOR_DEFS[asset.sector]?.name ?? asset.id : parts[1] ?? 'актив';
      const city = asset ? cityById.get(asset.cityId)?.name : undefined;
      return { category: 'Закупка сырья активов', detailLabel: city ? `${name} · ${city}` : name };
    }
    if (kind === 'state_invest') {
      const asset = assetById.get(parts[1]);
      const name = asset ? SECTOR_DEFS[asset.sector]?.name ?? asset.id : parts[1] ?? 'актив';
      return { category: 'Госинвестиции в активы', detailLabel: name };
    }
    if (kind === 'wages_public_topup') {
      const sector = parts[1] as AssetSector;
      const sectorName = SECTOR_DEFS[sector]?.name ?? parts[1] ?? 'актив';
      return { category: 'Доплата гос. зарплат', detailLabel: sectorName };
    }
    if (kind === 'service') {
      const sector = parts[1] as AssetSector;
      const sectorName = SECTOR_DEFS[sector]?.name ?? parts[1] ?? 'сервис';
      return { category: 'Оплата госсервисов', detailLabel: sectorName };
    }
    if (kind === 'policy_subsidy' || kind === 'subsidy_region') {
      return { category: 'Субсидии жителям', detailLabel: 'Субсидии' };
    }
    if (kind === 'open_asset' || kind === 'open_core' || kind === 'expand_asset' || kind === 'road_wages') {
      return { category: 'Стройка и расширение', detailLabel: reason };
    }
    return { category: reason, detailLabel: reason };
  };

  const groupBucket = (
    bucket: Map<string, { cents: number; items: Map<string, number> }>,
    reason: string,
    amountCents: number,
    isIncoming: boolean
  ) => {
    const { category, detailLabel } = labelForReason(reason, isIncoming);
    let entry = bucket.get(category);
    if (!entry) {
      entry = { cents: 0, items: new Map<string, number>() };
      bucket.set(category, entry);
    }
    entry.cents += amountCents;
    entry.items.set(detailLabel, (entry.items.get(detailLabel) ?? 0) + amountCents);
  };

  const inflows = new Map<string, { cents: number; items: Map<string, number> }>();
  const outflows = new Map<string, { cents: number; items: Map<string, number> }>();
  let producedCents = 0;
  let consumedCents = 0;

  for (const t of ledger) {
    const reason = t.reason;
    const incoming =
      t.to === stateKey &&
      t.from !== stateKey &&
      t.amountCents > 0 &&
      (/^income_tax:/i.test(reason) ||
        /^tax:/i.test(reason) ||
        /^dividend:[^:]+:state$/i.test(reason) ||
        /^ruins_credits:[^:]+:state$/i.test(reason) ||
        /^state_wage_savings:/i.test(reason) ||
        /^service:/i.test(reason) ||
        /^energy_tariff:/i.test(reason) ||
        /^logistics_tariff:/i.test(reason) ||
        /^village_tax:/i.test(reason) ||
        /^police_refund:/i.test(reason) ||
        /^police_takeover:/i.test(reason));
    const outgoing =
      t.from === stateKey &&
      t.to !== stateKey &&
      t.amountCents > 0 &&
      (/^rev:[^:]+:state$/.test(reason) ||
        /^loss_call:[^:]+:state$/.test(reason) ||
        /^input_funding:[^:]+:state$/.test(reason) ||
        /^state_invest:[^:]+$/.test(reason) ||
        /^wages_public_topup:/.test(reason) ||
        /^service:[^:]+:state$/.test(reason) ||
        reason === 'policy_subsidy' ||
        reason === 'subsidy_region' ||
        /^police_upkeep:|^police_takeover:|^open_police:|^expand_police:/.test(reason) ||
        /^open_asset:|^open_core:|^expand_asset:|^road_wages/.test(reason));
    if (incoming) {
      producedCents += t.amountCents;
      groupBucket(inflows, reason, t.amountCents, true);
    }
    if (outgoing) {
      consumedCents += t.amountCents;
      groupBucket(outflows, reason, t.amountCents, false);
    }
  }

  const toDetails = (
    bucket: Map<string, { cents: number; items: Map<string, number> }>,
    tone: 'pos' | 'neg'
  ): ResourceFlowDetail[] =>
    [...bucket.entries()]
      .map(([label, { cents, items }]) => ({
        label,
        amount: cents / 100,
        subTitle: 'По активам',
        subDetails: [...items.entries()]
          .filter(([, itemCents]) => itemCents > 0)
          .sort((a, b) => b[1] - a[1])
          .map(([itemLabel, itemCents]) => ({
            label: itemLabel,
            amount: itemCents / 100,
            tone,
          })),
      }))
      .filter((row) => row.amount > 0)
      .sort((a, b) => b.amount - a.amount);

  return {
    producedCents,
    consumedCents,
    sources: toDetails(inflows, 'pos'),
    sinks: toDetails(outflows, 'neg'),
  };
}

/**
 * Exact read-only treasury flow forecast for the next turn.
 * When full game state (cities + assets) is available, runs runCityPropertyTurn
 * on a lightweight isolated clone of the faction's cities/assets/tiles so the
 * forecast matches actual next-turn tax, dividend, revenue and loss-call flows.
 * Falls back to aggregating lastTransferLedger when given a partial/ledger-only state.
 */
export function getTreasuryPropertyFlowForecast(
  state: GameState,
  faction: number,
  logistics?: LogisticsSnapshot
): TreasuryPropertyFlowForecast {
  const prevLedger = summarizeTreasuryLedger(state.lastTransferLedger ?? [], faction, state);
  const canSimulate =
    Array.isArray(state.cities) &&
    Array.isArray(state.assets) &&
    Array.isArray(state.tiles) &&
    state.cities.some((c) => c.owner === faction);

  if (!canSimulate) {
    return {
      produced: prevLedger.producedCents / 100,
      consumed: prevLedger.consumedCents / 100,
      net: (prevLedger.producedCents - prevLedger.consumedCents) / 100,
      sources: prevLedger.sources,
      sinks: prevLedger.sinks,
    };
  }

  const ownedCities = state.cities.filter((c) => c.owner === faction);
  const ownedCityIds = new Set(ownedCities.map((c) => c.id));
  const simCities = ownedCities.map((c) => ({
    ...c,
    warehouse: cloneWarehouse(c.warehouse),
    classes: c.classes
      ? {
          workers: { ...c.classes.workers },
          specialists: { ...c.classes.specialists },
          elites: { ...c.classes.elites },
        }
      : undefined,
    privateEco: { ...c.privateEco },
    policy: { ...c.policy },
    marketPrices: c.marketPrices ? { ...c.marketPrices } : undefined,
    marketPricesCents: c.marketPricesCents ? { ...c.marketPricesCents } : undefined,
    marketPriceHistory: undefined,
    marketStats: c.marketStats
      ? Object.fromEntries(
          Object.entries(c.marketStats).map(([k, v]) => [k, v ? { ...v } : v])
        )
      : undefined,
    servicePrices: c.servicePrices ? { ...c.servicePrices } : undefined,
    servicePricesCents: c.servicePricesCents ? { ...c.servicePricesCents } : undefined,
    servicePriceHistory: undefined,
    serviceStats: c.serviceStats
      ? Object.fromEntries(
          Object.entries(c.serviceStats).map(([k, v]) => [k, v ? { ...v } : v])
        )
      : undefined,
    avgConsumption: c.avgConsumption ? { ...c.avgConsumption } : undefined,
    logisticsStats: c.logisticsStats
      ? {
          ...c.logisticsStats,
          publicProd: { ...c.logisticsStats.publicProd },
          publicCons: { ...c.logisticsStats.publicCons },
          privateProd: { ...c.logisticsStats.privateProd },
          privateCons: { ...c.logisticsStats.privateCons },
          deficits: { ...c.logisticsStats.deficits },
        }
      : undefined,
    steelBuildConsumptionHistory: c.steelBuildConsumptionHistory
      ? c.steelBuildConsumptionHistory.slice()
      : undefined,
    privateSectorCooldownUntil: c.privateSectorCooldownUntil
      ? { ...c.privateSectorCooldownUntil }
      : undefined,
    sectorLossClose: c.sectorLossClose ? { ...c.sectorLossClose } : undefined,
    lastStateRetailRevenueCents: c.lastStateRetailRevenueCents
      ? { ...c.lastStateRetailRevenueCents }
      : undefined,
    lastPrivateStock: c.lastPrivateStock ? { ...c.lastPrivateStock } : undefined,
    lastClassMobility: c.lastClassMobility ? c.lastClassMobility.slice() : undefined,
    investNeedRepeat: c.investNeedRepeat ? { ...c.investNeedRepeat } : undefined,
    ...(c.demographics ? { demographics: { ...c.demographics } } : {}),
    ...(c.qolBreakdown ? { qolBreakdown: { ...c.qolBreakdown } } : {}),
  }));
  const simAssets = state.assets
    .filter((a) => ownedCityIds.has(a.cityId) && a.units > 0)
    .map((a) => ({
      ...a,
      equityCents: { ...a.equityCents },
      ...(a.investmentBufferByOwnerCents
        ? { investmentBufferByOwnerCents: { ...a.investmentBufferByOwnerCents } }
        : {}),
      ...(a.legacyBufferAlreadyInEquityCents
        ? { legacyBufferAlreadyInEquityCents: { ...a.legacyBufferAlreadyInEquityCents } }
        : {}),
    }));

  // Clone forest tiles so consumeForestTimberInRadius never depletes live map timber,
  // plus every asset tile (with deposit/ruins clones).
  const simTiles = state.tiles.map((tile) =>
    tile && isForestTile(tile) ? { ...tile } : tile
  );
  for (const a of simAssets) {
    if (!a.hexId) continue;
    const [xs, ys] = a.hexId.split(',');
    const x = Number(xs);
    const y = Number(ys);
    if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
    const idx = y * state.width + x;
    const tile = simTiles[idx];
    if (!tile) continue;
    simTiles[idx] = {
      ...tile,
      deposit: tile.deposit ? { ...tile.deposit } : tile.deposit,
      ruins: tile.ruins ? { ...tile.ruins } : tile.ruins,
    };
    if (a.sector === 'recycler') {
      const r = getRecyclerRadius(a.units);
      if (r > 0) {
        for (const rt of simTiles) {
          if (rt.x === x && rt.y === y) continue;
          if (!rt.ruins) continue;
          if (hexDistance(x, y, rt.x, rt.y, state.width) <= r) {
            const rIdx = rt.y * state.width + rt.x;
            simTiles[rIdx] = {
              ...rt,
              ruins: rt.ruins ? { ...rt.ruins } : rt.ruins,
            };
          }
        }
      }
    }
  }

  const simTreasuryCents = Array.isArray(state.treasuryCents)
    ? state.treasuryCents.slice()
    : state.stockpiles.map((s) => Math.round((s?.derived?.credits ?? 0) * 100));
  // Simulated city classes clone must be complete for existing classes.
  const simStockpiles = state.stockpiles.map((s, idx) =>
    idx === faction
      ? { raw: { ...s.raw }, derived: { ...s.derived } }
      : s
  );
  const simAssetConstructions = state.assetConstructions
    ? state.assetConstructions.map((ac) => ({
        ...ac,
        contributionsCents: { ...ac.contributionsCents },
      }))
    : undefined;

  const simState = {
    ...state,
    cities: simCities,
    assets: simAssets,
    tiles: simTiles,
    treasuryCents: simTreasuryCents,
    stockpiles: simStockpiles,
    assetConstructions: simAssetConstructions,
    log: [],
    lastTransferLedger: [],
  } as GameState;

  const forecastLedger: MoneyTransferRecord[] = [];
  for (const city of simCities) {
    runCityPropertyTurn(simState, city, {
      logistics,
      ledger: forecastLedger,
      allowAIExpansion: false,
      allowStateInvestment: false,
      deferPlayerConstructions: true,
    });
  }

  const proj = summarizeTreasuryLedger(forecastLedger, faction, simState);
  return {
    produced: proj.producedCents / 100,
    consumed: proj.consumedCents / 100,
    net: (proj.producedCents - proj.consumedCents) / 100,
    sources: proj.sources,
    sinks: proj.sinks,
    lastTurnLedgerNet: (prevLedger.producedCents - prevLedger.consumedCents) / 100,
  };
}

export function computeProtectedReserve(available: number, protectedNeed: number, share = 0.25): number {
  return Math.min(
    Math.max(0, available),
    Math.max(0, protectedNeed),
    Math.ceil(Math.max(0, available) * Math.max(0, Math.min(1, share)))
  );
}

/**
 * Safe default floor for city.publicStock when the player has not set a manual
 * threshold (`sellAboveStock` is null/undefined/0).
 */
export function getDefaultPublicStockReserve(
  city: Pick<City, 'pop' | 'avgConsumption'>,
  resource: PhysicalResourceKey
): number {
  const popK = Math.max(1, (city.pop ?? 0) / 1000);
  const avg = Math.max(0, city.avgConsumption?.[resource] ?? 0);
  switch (resource) {
    case 'food':
      return Math.max(20, Math.round(popK * 4));
    case 'water':
      return Math.max(15, Math.round(popK * 2));
    case 'fuel':
      return Math.max(30, Math.round(Math.max(avg, popK * 1.5) * 2));
    case 'steel':
      return Math.max(30, Math.round(avg * 2));
    case 'goods':
      return Math.max(20, Math.round(Math.max(avg, popK * 0.6) * 2));
    case 'coal':
    case 'ammo':
      return Math.max(20, Math.round(avg * 2));
    default:
      return Math.max(10, Math.round(avg * 2));
  }
}

/** True while an asset is inside its loss-pause/downsizing grace period. */
export function isAssetInLossGracePeriod(
  state: Pick<GameState, 'turn'> | undefined,
  asset: Pick<PropertyAsset, 'builtTurn' | 'lossGraceTurns'>
): boolean {
  const turn = state?.turn ?? 1;
  const grace = Math.max(ASSET_LOSS_GRACE_TURNS, asset.lossGraceTurns ?? 0);
  return turn < (asset.builtTurn ?? 0) + grace;
}

/** True for starter assets of a newly founded city during their extended protection window. */
export function isAssetInStarterLossProtection(
  state: Pick<GameState, 'turn'> | undefined,
  asset: Pick<PropertyAsset, 'builtTurn' | 'lossGraceTurns'>
): boolean {
  const grace = Math.max(0, asset.lossGraceTurns ?? 0);
  if (grace <= 0) return false;
  const turn = state?.turn ?? 1;
  return turn < (asset.builtTurn ?? 0) + grace;
}

export interface CityMarketPopulation {
  marketPop: number;
  marketPopK: number;
  subsistenceCovered: number;
  physicalCapacity: number;
}

/**
 * Single authoritative split between market population and ruins-backed subsistence population.
 * Guarantees marketPop + subsistenceCovered === city.pop and never allows subsistenceCovered
 * to exceed current physical ruins food/water capacity.
 */
export function getCityMarketPopulation(
  state: Pick<GameState, 'tiles'>,
  city: Pick<City, 'id' | 'x' | 'y' | 'pop' | 'subsistenceCovered'>
): CityMarketPopulation {
  const totalPop = Math.max(0, Math.round(Number.isFinite(city.pop) ? city.pop : 0));
  const physicalCapacity = Math.max(0, Math.round(computeCitySubsistenceCapacity(state, city)));
  const rawCovered = Math.max(
    0,
    Math.round(Number.isFinite(city.subsistenceCovered) ? Number(city.subsistenceCovered) : 0)
  );
  const subsistenceCovered = Math.max(0, Math.min(totalPop, rawCovered, physicalCapacity));
  const marketPop = Math.max(0, totalPop - subsistenceCovered);
  return {
    marketPop,
    marketPopK: marketPop / 1000,
    subsistenceCovered,
    physicalCapacity,
  };
}

export interface CityHeatBalance {
  civTier: CivTier;
  marketPop: number;
  marketPopK: number;
  heatPer1k: number;
  climateHeatMult: number;
  heatDemand: number;
  recyclerHeatSupply: number;
  plantHeatSupply: number;
  heatSupply: number;
  residualHeatNeed: number;
  coalNeed: number;
  heatTariffCents: number;
  coalPriceCents: number;
  assetHeatCostCents: number;
  coalHeatCostCents: number;
  estimatedTotalCostCents: number;
  heatServiceKey: string;
  fuelResource: PhysicalResourceKey;
}

/**
 * Unified single-turn heating balance for a city across demand, turn consumption,
 * mandatory household baskets, stock targets and AI planning.
 * Thermal supply sums active recyclers (with ruins fuel) and heating_plants on ALL civ tiers.
 * Coal demand equals residual uncovered heat / 2.0 (never double-counted with thermal assets).
 */
export function computeCityHeatBalance(
  state: GameState,
  city: City,
  opts?: {
    marketPop?: number;
    civTier?: CivTier;
    assetHeatCapacity?: Map<string, number>;
    riverSet?: Set<string>;
  }
): CityHeatBalance {
  const civTier = opts?.civTier ?? city.civTier ?? computeAssetCityCivTier(state, city);
  const tMeta = CIV_TIER_META[civTier];
  const climateHeatMult = getHeatDemandMult(state, city);
  const marketPop =
    opts?.marketPop !== undefined
      ? Math.max(0, Math.round(opts.marketPop))
      : getCityMarketPopulation(state, city).marketPop;
  const marketPopK = marketPop / 1000;
  const heatDemand = marketPopK * tMeta.heatPer1k * climateHeatMult;

  let recyclerHeatSupply = 0;
  let plantHeatSupply = 0;
  for (const a of state.assets ?? []) {
    if (a.cityId !== city.id || a.units <= 0 || isAssetPausedForTurn(a)) continue;
    if (opts?.assetHeatCapacity) {
      const cap = Math.max(0, opts.assetHeatCapacity.get(a.id) ?? 0);
      if (a.sector === 'recycler') recyclerHeatSupply += cap;
      else if (a.sector === 'heating_plant') plantHeatSupply += cap;
      continue;
    }
    const def = SECTOR_DEFS[a.sector];
    if (a.sector === 'heating_plant') {
      plantHeatSupply += (def.heatOutputPerUnit ?? 0) * a.units;
    } else if (a.sector === 'recycler') {
      const tile = getTileByHexId(state, a.hexId);
      if (!tile) continue;
      const recTiles = getActiveRuinsTilesInRadius(state, tile, getRecyclerRadius(a.units));
      if (recTiles.some((t) => (t.ruins?.fuel ?? 0) > 0)) {
        recyclerHeatSupply += (def.heatOutputPerUnit ?? 0) * a.units;
      }
    }
  }

  const heatSupply = recyclerHeatSupply + plantHeatSupply;
  const residualHeatNeed = Math.max(0, heatDemand - heatSupply);
  const coalNeed = residualHeatNeed / 2.0;
  const heatTariffCents = Math.max(0, getCityServicePriceCents(city, 'heat'));
  const coalPriceCents = Math.max(0, getCityMarketPriceCents(city, 'coal'));
  const assetHeatCostCents = Math.round(Math.min(heatDemand, heatSupply) * heatTariffCents);
  const coalHeatCostCents = Math.round(coalNeed * coalPriceCents);
  return {
    civTier,
    marketPop,
    marketPopK,
    heatPer1k: tMeta.heatPer1k,
    climateHeatMult,
    heatDemand,
    recyclerHeatSupply,
    plantHeatSupply,
    heatSupply,
    residualHeatNeed,
    coalNeed,
    heatTariffCents,
    coalPriceCents,
    assetHeatCostCents,
    coalHeatCostCents,
    estimatedTotalCostCents: assetHeatCostCents + coalHeatCostCents,
    heatServiceKey: 'heat',
    fuelResource: 'coal',
  };
}

/** Cooldown window (turns) after an auto-resume during which an asset may not be auto-paused again. */
export const ASSET_AUTO_PAUSE_COOLDOWN_TURNS = 2;
/** Protected utilization floor applied to sole vital assets instead of a full loss auto-pause. */
const VITAL_MIN_UTILIZATION = 0.25;

export function isAssetInAutoResumeCooldown(
  state: Pick<GameState, 'turn'> | undefined,
  asset: Pick<PropertyAsset, 'lastAutoResumedTurn'>
): boolean {
  const resumedTurn = asset.lastAutoResumedTurn;
  if (resumedTurn === undefined || !Number.isFinite(resumedTurn)) return false;
  const turn = state?.turn ?? 1;
  return turn < resumedTurn + ASSET_AUTO_PAUSE_COOLDOWN_TURNS;
}

function applyAutoPauseState(
  state: Pick<GameState, 'turn'>,
  asset: PropertyAsset,
  reason: 'idle' | 'loss' | 'surplus',
  opts?: { bypassCooldown?: boolean }
): boolean {
  if (!opts?.bypassCooldown && isAssetInAutoResumeCooldown(state, asset)) return false;
  asset.autoResumeReadyTurns = 0;
  asset.paused = true;
  asset.autoPaused = true;
  asset.autoPausedReason = reason;
  asset.lastAutoPausedTurn = state.turn ?? 1;
  return true;
}

function applyAutoResumeState(
  state: Pick<GameState, 'turn'>,
  asset: PropertyAsset
): void {
  asset.paused = false;
  asset.autoPaused = false;
  asset.autoPausedReason = undefined;
  asset.autoResumeReadyTurns = 0;
  asset.idleTurns = 0;
  asset.lastAutoResumedTurn = state.turn ?? 1;
}

export type VitalAssetKind = 'food' | 'water' | 'energy' | 'heat';

function getVitalAssetKind(asset: Pick<PropertyAsset, 'sector'>): VitalAssetKind | null {
  const def = SECTOR_DEFS[asset.sector];
  if (!def) return null;
  if (def.energyProdPerUnit > 0) return 'energy';
  if (asset.sector === 'heating_plant') return 'heat';
  const outRes = def.outputResource;
  if (outRes === 'food') return 'food';
  if (outRes === 'water') return 'water';
  return null;
}

/** True for water-pump catalog sectors (water/wind/glacier extraction). */
export function isWaterPumpSector(sector: AssetSector): boolean {
  const entry = ASSET_ENTRIES[sector];
  if (!entry) return false;
  return entry.effects.some((effect) => effect.id === 'waterExtraction');
}

/**
 * True when the city reports an affordability-only food shortfall: citizens cannot
 * pay for food even though physical supply covers demand (foodPhysicalDeficit === 0).
 */
export function isFoodAffordabilityOnlyDeficit(
  city: Pick<City, 'demographics'>,
  summary?: { foodPhysicalDeficit?: number; foodAffordabilityDeficit?: number }
): boolean {
  const physical = Math.max(
    0,
    summary?.foodPhysicalDeficit ?? city.demographics?.foodPhysicalDeficit ?? 0
  );
  const affordability = Math.max(
    0,
    summary?.foodAffordabilityDeficit ?? city.demographics?.foodAffordabilityDeficit ?? 0
  );
  return affordability > 0.05 && physical <= 0.01;
}

/**
 * True when this asset is the sole working vital producer of food/water/energy/heat in the city.
 * Aware of paused/idle capacities and pending constructions: pausing the sole active source must
 * never make it invisible to protection, while another paused/building source does not expose the
 * last working producer to a shutdown during an active deficit.
 */
export function isOnlyWorkingVitalSource(
  state: Pick<GameState, 'assets' | 'assetConstructions' | 'width' | 'height' | 'tiles'>,
  city: Pick<City, 'id'>,
  asset: PropertyAsset
): boolean {
  const kind = getVitalAssetKind(asset);
  if (!kind) return false;
  for (const other of state.assets ?? []) {
    if (other.id === asset.id || other.cityId !== city.id || other.units <= 0) {
      continue;
    }
    const isWorking = !other.paused && !other.autoPaused;
    if (!isWorking) continue;
    if (getVitalAssetKind(other) === kind) return false;
    if (other.sector === 'recycler' && (kind === 'food' || kind === 'water' || kind === 'heat')) {
      const tile =
        Array.isArray(state.tiles) && Number.isFinite(state.width) && Number.isFinite(state.height)
          ? getTileByHexId(state as GameState, other.hexId)
          : undefined;
      if (kind === 'heat' && tile?.ruins && (tile.ruins.fuel ?? 0) > 0) return false;
      if ((kind === 'food' || kind === 'water') && tile?.ruins && (tile.ruins[kind] ?? 0) > 0) {
        return false;
      }
    }
  }
  return true;
}

/** True when a vital asset is the only installed or constructing capacity of its kind (even if paused). */
export function isOnlyExistingOrConstructingVitalSource(
  state: Pick<GameState, 'assets' | 'assetConstructions' | 'width' | 'height' | 'tiles'>,
  city: Pick<City, 'id'>,
  asset: PropertyAsset
): boolean {
  const kind = getVitalAssetKind(asset);
  if (!kind) return false;
  for (const other of state.assets ?? []) {
    if (other.id === asset.id || other.cityId !== city.id || other.units <= 0) continue;
    if (getVitalAssetKind(other) === kind) return false;
  }
  for (const c of state.assetConstructions ?? []) {
    if (c.cityId !== city.id || c.kind !== 'open' || c.status !== 'active') continue;
    if (getVitalAssetKind({ sector: c.sector }) === kind) return false;
  }
  return true;
}

/** Minimum private water stock cover (turns of demand) that protects the sole private water source. */
const SOLE_PRIVATE_WATER_MIN_COVER_TURNS = 5;

function getAssetPrivateShare(asset: Pick<PropertyAsset, 'equityCents'>): number {
  const total = totalEquityCents(asset.equityCents);
  if (total <= 0) return 1;
  return Math.max(0, Math.min(1, 1 - Math.max(0, asset.equityCents.state ?? 0) / total));
}

/**
 * True when this asset is the only active privately held producer of water in the city.
 * State-owned water capacity does not count as a private substitute: private buyers/farms
 * cannot rely on automatic transfers from pubStock into the private warehouse.
 */
export function isOnlyWorkingPrivateWaterSource(
  state: Pick<GameState, 'assets' | 'width' | 'height' | 'tiles'>,
  city: Pick<City, 'id'>,
  asset: PropertyAsset
): boolean {
  if (getVitalAssetKind(asset) !== 'water') return false;
  if (getAssetPrivateShare(asset) <= 1e-9) return false;
  for (const other of state.assets ?? []) {
    if (
      other.id === asset.id ||
      other.cityId !== city.id ||
      other.units <= 0 ||
      other.paused ||
      other.autoPaused
    ) {
      continue;
    }
    const otherIsPrivate = getAssetPrivateShare(other) > 1e-9;
    if (!otherIsPrivate) continue;
    if (getVitalAssetKind(other) === 'water') return false;
    if (other.sector === 'recycler') {
      const tile =
        Array.isArray(state.tiles) && Number.isFinite(state.width) && Number.isFinite(state.height)
          ? getTileByHexId(state as GameState, other.hexId)
          : undefined;
      if (tile?.ruins && (tile.ruins.water ?? 0) > 0) return false;
    }
  }
  return true;
}

function getPrivateWaterTurnsCover(
  state: GameState,
  city: City,
  summary?: VitalSummaryLike
): number {
  const estimate = getCityResourceDemandEstimate(state, city, 'water', summary as never);
  const demand = Math.max(
    estimate.demand,
    Math.max(0, city.pop) / 1000,
    city.avgConsumption?.water ?? 0,
    city.marketStats?.water?.localCons ?? 0
  );
  if (demand <= 0.01) return Number.POSITIVE_INFINITY;
  const priv = Math.max(0, getWarehouseTotal(city, 'water', 'privateTotal'));
  return priv / demand;
}

/**
 * True when the sole privately held water producer is still needed to refill private
 * water stock (privStock.water below the protection threshold), regardless of pubStock.
 */
export function isSolePrivateWaterSourceAtRisk(
  state: GameState,
  city: City,
  asset: PropertyAsset,
  summary?: VitalSummaryLike
): boolean {
  if (!isOnlyWorkingPrivateWaterSource(state, city, asset)) return false;
  const estimate = getCityResourceDemandEstimate(state, city, 'water', summary as never);
  const demand = Math.max(
    estimate.demand,
    Math.max(0, city.pop) / 1000,
    city.avgConsumption?.water ?? 0,
    city.marketStats?.water?.localCons ?? 0
  );
  if (demand <= 0.01) return false;
  return getPrivateWaterTurnsCover(state, city, summary) < SOLE_PRIVATE_WATER_MIN_COVER_TURNS;
}

type VitalSummaryLike = { deficits?: Partial<Record<PhysicalResourceKey, number>> };

/** Local physical deficit now or credible risk of shortage next turn for a vital output. */
export function hasLocalVitalDeficitOrRisk(
  state: GameState,
  city: City,
  kind: VitalAssetKind,
  summary?: VitalSummaryLike
): boolean {
  if (kind === 'energy') {
    const last = city.lastEnergyFlowBreakdowns;
    if (last && last.energyRequired > last.energyProduced + 1e-6) return true;
    let demand = 0;
    let capacity = 0;
    for (const a of state.assets ?? []) {
      if (a.cityId !== city.id || a.units <= 0 || a.paused || a.autoPaused) continue;
      const def = SECTOR_DEFS[a.sector];
      const load = Math.max(
        0,
        Math.min(1, getAssetEffectiveLoadRatio(a, city.owner < 0).effectiveRatio)
      );
      if (def.energyNeedPerUnit > 0) demand += a.units * load * def.energyNeedPerUnit;
      if (def.energyProdPerUnit > 0) {
        capacity +=
          a.units *
          load *
          def.energyProdPerUnit *
          (a.sector === 'solar_panel' ? getSolarEfficiency(state.planet) : 1);
      }
    }
    // For the only working power source, any positive city demand means pausing
    // it would create a next-turn energy deficit.
    return demand > 1e-6 || demand > capacity + 1e-6;
  }

  if (kind === 'heat') {
    const heatBal = computeCityHeatBalance(state, city);
    if ((city.demographics?.heatingFuelDeaths ?? 0) > 0) return true;
    if (heatBal.heatDemand <= 1e-4) return false;
    if (heatBal.residualHeatNeed > 0.05) {
      const coalStock = Math.max(0, getWarehouseTotal(city, 'coal', 'total'));
      if (coalStock < Math.max(1, heatBal.coalNeed * 2)) return true;
    }
    return heatBal.heatDemand > heatBal.heatSupply + 0.05 && (city.lastHeatingSatisfied ?? 1) < 0.99;
  }

  const res: PhysicalResourceKey = kind;
  const demo = city.demographics;
  if (kind === 'food') {
    if ((demo.starvationDeaths ?? 0) > 0) return true;
    if ((demo.foodPhysicalDeficit ?? 0) > 0.01) return true;
  } else {
    if ((demo.waterShortageDeaths ?? 0) > 0) return true;
  }
  if ((city.logisticsStats?.deficits?.[res] ?? 0) > 0.05) return true;
  if ((summary?.deficits?.[res] ?? 0) > 0.05) return true;

  const structural = getCityResourceStructuralDemand(state, city, res, summary as never);
  const { marketPopK } = getCityMarketPopulation(state, city);
  const nextTurnNeed = Math.max(
    0.01,
    structural,
    city.avgConsumption?.[res] ?? 0,
    marketPopK * (kind === 'food' ? 2.0 : 1.0)
  );
  const privStock = Math.max(0, getWarehouseTotal(city, res, 'privateTotal'));
  const totalStock = Math.max(0, getWarehouseTotal(city, res, 'total'));
  if (privStock < Math.max(1, nextTurnNeed)) return true;
  if (totalStock < nextTurnNeed * 2) return true;
  return false;
}

/** True when the asset is the sole working vital source (or sole installed/building vital source) and the city faces a local deficit/risk. */
export function isSoleVitalSourceAtRisk(
  state: GameState,
  city: City,
  asset: PropertyAsset,
  summary?: VitalSummaryLike
): boolean {
  const kind = getVitalAssetKind(asset);
  if (!kind) return false;
  if (kind === 'water' && isSolePrivateWaterSourceAtRisk(state, city, asset, summary)) {
    return true;
  }
  if (
    !isOnlyWorkingVitalSource(state, city, asset) &&
    !isOnlyExistingOrConstructingVitalSource(state, city, asset)
  ) {
    return false;
  }
  return hasLocalVitalDeficitOrRisk(state, city, kind, summary);
}

export function isVitalAssetProtectedFromLossPause(
  state: GameState,
  city: City,
  asset: PropertyAsset,
  summary?: VitalSummaryLike
): boolean {
  return (
    isAssetInLossGracePeriod(state, asset) ||
    isAssetInAutoResumeCooldown(state, asset) ||
    isSoleVitalSourceAtRisk(state, city, asset, summary)
  );
}

export interface PublicOfferResult {
  pubOffer: number;
  reserve: number;
  /** True when emergency physical-deficit mode opened sales below the default reserve. */
  isEmergencyBelowReserve?: boolean;
}

/**
 * Unified calculation of how much of `city.publicStock` may be offered for sale
 * (`pubOffer`) under the player's "Продажа из госсклада" rule (% of positive
 * balance and "Склад > X"):
 * - Normal mode: sells strictly above reserve (explicit `sellAboveStock` if configured,
 *   otherwise safe default reserve).
 * - Emergency mode (`allowEmergencyBelowReserve` or high-price deficit on `goods`):
 *   an explicitly configured player `sellAboveStock` is ALWAYS respected as a hard floor;
 *   when `sellAboveStock` is unset (`null`/`undefined`/`0`), confirmed physical goods
 *   deficit with insufficient private supply may sell below the default reserve down to
 *   `emergencyReserveFloor` (default 0).
 */
export function computePublicOffer(params: {
  rule?: AutoTradeRule | null;
  pubStock: number;
  pubNet: number;
  city: Pick<City, 'pop' | 'avgConsumption'>;
  resource: PhysicalResourceKey;
  /** Legacy emergency flag: allow goods above reserve to reach the market during a high-price deficit. */
  emergencySellAboveReserve?: boolean;
  /** Confirmed physical deficit with insufficient private supply: allow selling below default reserve when sellAboveStock is unset. */
  allowEmergencyBelowReserve?: boolean;
  /** Optional explicit floor for emergency sales below default reserve (defaults to 0). */
  emergencyReserveFloor?: number;
}): PublicOfferResult {
  const { rule, city, resource } = params;
  const pubStock = Math.max(0, params.pubStock);
  const defaultReserve = getDefaultPublicStockReserve(city, resource);
  const rawThresh = rule?.sellAboveStock;
  const hasExplicitThreshold =
    rawThresh !== null && rawThresh !== undefined && Number.isFinite(rawThresh) && rawThresh > 0;
  const reserve = hasExplicitThreshold ? Math.max(0, rawThresh) : defaultReserve;
  const aboveReserve = Math.max(0, pubStock - reserve);
  const emergencyBelowDefault =
    Boolean(params.allowEmergencyBelowReserve) && !hasExplicitThreshold;
  const emergencyFloor = emergencyBelowDefault
    ? Math.max(0, params.emergencyReserveFloor ?? 0)
    : reserve;
  const emergencyCap = Math.max(0, pubStock - emergencyFloor);
  const emergencyOffer =
    emergencyBelowDefault || (params.emergencySellAboveReserve && resource === 'goods')
      ? emergencyCap
      : 0;
  const isEmergencyBelowReserve = emergencyBelowDefault && emergencyCap > aboveReserve + 1e-9;

  if (!rule) {
    return {
      pubOffer: emergencyOffer,
      reserve: emergencyBelowDefault ? emergencyFloor : reserve,
      isEmergencyBelowReserve,
    };
  }
  const balPct = Math.max(0, Math.min(100, rule.sellBalancePct ?? 0));
  if (balPct <= 0 && !hasExplicitThreshold) {
    return {
      pubOffer: emergencyOffer,
      reserve: emergencyBelowDefault ? emergencyFloor : reserve,
      isEmergencyBelowReserve,
    };
  }
  // Positive state stockpile above the reserve must be sellable even when this turn's
  // public net flow is zero/negative; otherwise accumulated goods lock up forever
  // while the local market stays at the price ceiling.
  const positiveBalance = Math.max(0, params.pubNet, aboveReserve);
  const sellFromBal = balPct > 0 ? positiveBalance * (balPct / 100) : 0;
  const desired = hasExplicitThreshold ? Math.max(sellFromBal, aboveReserve) : sellFromBal;
  const normalOffer = Math.min(aboveReserve, desired);
  const finalOffer = Math.max(normalOffer, emergencyOffer);
  return {
    pubOffer: Math.min(emergencyCap, finalOffer),
    reserve: emergencyBelowDefault ? emergencyFloor : reserve,
    isEmergencyBelowReserve,
  };
}

/**
 * True when the city's owning faction explicitly enabled selling `resource`
 * from its state warehouse (either positive % of balance or explicit stock threshold).
 */
export function isStateWarehouseSaleEnabled(
  state: Pick<GameState, 'autoTradeRules'> | undefined,
  city: Pick<City, 'owner'>,
  resource: PhysicalResourceKey
): boolean {
  if (!state || city.owner < 0) return false;
  const rule = state.autoTradeRules?.[city.owner]?.[resource];
  if (!rule) return false;
  const balPct = Math.max(0, Math.min(100, rule.sellBalancePct ?? 0));
  const rawThresh = rule.sellAboveStock;
  const hasExplicitThreshold =
    rawThresh !== null && rawThresh !== undefined && Number.isFinite(rawThresh) && rawThresh > 0;
  return balPct > 0 || hasExplicitThreshold;
}

/**
 * Market-tradable physical stock in `city` for pricing and shortage evaluation:
 * private warehouse stock plus state stock strictly above the effective reserve
 * floor ONLY when selling `resource` from the state warehouse is enabled.
 * Locked state reserves are excluded so they never depress market prices or mask deficits.
 */
export function getCityTradableStock(
  state: Pick<GameState, 'autoTradeRules'> | undefined,
  city: City,
  resource: PhysicalResourceKey
): number {
  const privStock = Math.max(0, getWarehouseTotal(city, resource, 'privateTotal'));
  if (!state || city.owner < 0) return privStock;
  if (!isStateWarehouseSaleEnabled(state, city, resource)) return privStock;
  const stateStock = Math.max(0, getWarehouseTotal(city, resource, 'state'));
  const stateReserve = fromStockUnits(getStateMaterialReserveUnits(state, city, resource));
  return privStock + Math.max(0, stateStock - stateReserve);
}

/**
 * Stock used for local market price/pressure signals. Pricing reacts only to
 * real physical goods available on the private market warehouse; locked state
 * reserves and affordability-driven unmet demand must never distort prices.
 */
export function getCityPricingStock(
  _state: Pick<GameState, 'autoTradeRules'> | undefined,
  city: City,
  resource: PhysicalResourceKey
): number {
  return Math.max(0, getWarehouseTotal(city, resource, 'privateTotal'));
}

/**
 * Deterministic owner key order for a purchaser: own key first, then
 * state -> workers -> specialists -> elites among live keys.
 */
export function getOwnerWarehouseKeysForCustomer(
  city: City,
  owner: OwnerKey,
  state?: Pick<GameState, 'assets'>
): OwnerKey[] {
  const live = getLiveOwnerKeys(city, { includeState: city.owner >= 0, state });
  const includeState = city.owner >= 0;
  const order = OWNER_STOCK_ORDER.filter(
    (k) => (k === 'state' ? includeState : live.includes(k))
  );
  const pref: OwnerKey[] = [];
  if (order.includes(owner)) pref.push(owner);
  for (const k of order) {
    if (!pref.includes(k)) pref.push(k);
  }
  return pref;
}

export interface MaterialAccessOptions {
  /** When true and owner !== 'state', private buyers cannot take resources from state key unless sale flag is enabled. */
  enforceStateSaleFlag?: boolean;
  /** When true and state sale flag IS enabled, respects explicit `sellAboveStock` reserve floor on state stock. */
  allowStateSurplusAboveReserve?: boolean;
  /** When true, private buyers draw from private keys first and touch state stock only last. */
  privateKeysFirst?: boolean;
  /** Extra protected state steel reserve (in stock units) for pending critical openings (goods factory / steel mill). */
  criticalStateSteelReserveUnits?: number;
  /** Steel-chain construction may use private steel without applying the critical reserve to private keys. */
  preservePrivateSteel?: boolean;
  /** When true, bypasses the default/explicit state warehouse reserve floor (used for power plants during active energy deficits). */
  bypassStateReserve?: boolean;
  /** Protected private steel reserve (in stock units) reserved for 1 turn of active city operations. */
  operatingSteelReserveUnits?: number;
}

/** Maximum per-unit steel input that represents maintenance/upkeep rather than primary feedstock. */
export const STEEL_UPKEEP_ONLY_MAX_PER_UNIT = 0.1;
/** Efficiency penalty per missed turn of steel upkeep (25%). */
export const STEEL_UPKEEP_DEGRADATION_STEP = 0.25;
/** Maximum accumulated steel upkeep penalty (75% => 25% minimum output floor). */
export const STEEL_UPKEEP_DEGRADATION_MAX = 0.75;
export const STEEL_UPKEEP_DEGRADATION_MAX_LEVEL = 3;

export function isSteelUpkeepOnlySector(sector: AssetSector): boolean {
  const steelPerUnit = SECTOR_DEFS[sector].inputsPerUnit.steel ?? 0;
  return steelPerUnit > 0 && steelPerUnit <= STEEL_UPKEEP_ONLY_MAX_PER_UNIT;
}

/** Steel stock units needed for 1 turn of ongoing operations across active (non-paused) city enterprises. */
export function computeOperatingSteelNeedUnits(
  state: Pick<GameState, 'assets'> | undefined,
  city: Pick<City, 'id' | 'owner'>
): number {
  if (!state) return 0;
  let total = 0;
  const isNeutral = city.owner < 0;
  for (const a of state.assets ?? []) {
    if (a.cityId !== city.id || a.units <= 0 || a.paused) continue;
    const perUnitSteel = SECTOR_DEFS[a.sector].inputsPerUnit.steel ?? 0;
    if (perUnitSteel <= 0) continue;
    const loadRatio = getAssetEffectiveLoadRatio(a, isNeutral).effectiveRatio;
    total += a.units * perUnitSteel * loadRatio;
  }
  return toStockUnits(total);
}

export interface CriticalSteelReserveInputs {
  steelDemand: boolean;
  hasIronAsset: boolean;
  hasIronSite: boolean;
  hasRecyclerIronSupply: boolean;
  hasCoalLink: boolean;
  hasCoalSite: boolean;
  hasKilnSite: boolean;
  hasSteelMill: boolean;
  excludeSector?: AssetSector;
  openingSteelUnits: (sector: AssetSector) => number;
}

/** Steel needed to finish only the viable missing links in the local steel chain. */
export function computeCriticalSteelReserveUnits(input: CriticalSteelReserveInputs): number {
  if (
    !input.steelDemand ||
    !(input.hasIronAsset || input.hasIronSite || input.hasRecyclerIronSupply) ||
    !(input.hasCoalLink || input.hasCoalSite || input.hasKilnSite)
  ) return 0;
  let reserve = 0;
  if (!input.hasIronAsset && !input.hasRecyclerIronSupply && input.hasIronSite && input.excludeSector !== 'iron') {
    reserve += input.openingSteelUnits('iron');
  }
  if (!input.hasCoalLink && input.excludeSector !== 'coal' && input.excludeSector !== 'charcoal_kiln') {
    if (input.hasCoalSite) reserve += input.openingSteelUnits('coal');
    else if (input.hasKilnSite) reserve += input.openingSteelUnits('charcoal_kiln');
  }
  if (!input.hasSteelMill && input.excludeSector !== 'steel_mill') reserve += input.openingSteelUnits('steel_mill');
  return Math.max(0, Math.trunc(reserve));
}

/** Map a construction wait reason to the blocking physical material, if any. */
export function getConstructionWaitMaterial(
  reason: AssetConstructionWaitReason
): PhysicalResourceKey | null {
  if (reason === 'steel') return 'steel';
  if (reason === 'hitech') return 'hitech';
  return null;
}

/** True when the sector is the steel_mill factory (kept out of AI-domain literals). */
export function isSteelChainMillSector(sector: AssetSector): boolean {
  return sector === 'steel_mill';
}

/** True for the consumer-goods factory sector without hardcoding its name in AI modules. */
export function isConsumerGoodsFactorySector(sector: AssetSector): boolean {
  return Boolean(
    ASSET_ENTRIES[sector]?.effects.some((effect) => effect.id === 'consumerGoodsFactory')
  );
}

/** Turns of finished-goods stock cover above which a factory must not expand. */
export const FACTORY_EXPAND_MAX_OUTPUT_COVER_TURNS = 10;

/**
 * Expansion guard for loss-prone processing factories (consumer goods factory,
 * steel mill): never expand while inputs are critically under-supplied, a loss
 * streak is active, or finished-goods stock already covers many turns of demand.
 */
export function getFactoryExpandBlockReason(
  state: GameState,
  city: City,
  asset: PropertyAsset,
  turnsCoverOverride?: number
): string | null {
  if (!isSteelChainMillSector(asset.sector) && !isConsumerGoodsFactorySector(asset.sector)) {
    return null;
  }
  if ((asset.lossStreak ?? 0) > 0) return 'loss_streak';
  if ((asset.lastInputRatio ?? 1) < 0.5) return 'low_input_ratio';
  const outRes = getAssetOutputResource(asset);
  if (!outRes) return null;
  const cover =
    typeof turnsCoverOverride === 'number'
      ? turnsCoverOverride
      : getCityResourceTurnsCover(state, city, outRes);
  if (cover > FACTORY_EXPAND_MAX_OUTPUT_COVER_TURNS) return 'overproduction_cover';
  return null;
}

/**
 * State steel reserve needed for pending critical openings of other downstream
 * consumers that require the opening sector's output. Catalog-driven and generic
 * over physical material keys.
 */
export function getCriticalStateSteelReserveUnitsForOpen(
  state: Pick<GameState, 'assets'>,
  city: Pick<City, 'id'>,
  openingSector: AssetSector
): number {
  const entry = ASSET_ENTRIES[openingSector];
  const outKey = entry?.outputResource;
  if (!outKey) return 0;
  const rawKeys = new Set(Object.keys(RAW_MARKET_PRICES));
  const present = new Set(
    (state.assets ?? [])
      .filter((a) => a.cityId === city.id && a.units > 0 && !a.paused)
      .map((a) => a.sector)
  );
  let reserve = 0;
  for (const candidate of Object.values(ASSET_ENTRIES)) {
    if (candidate.id === openingSector || present.has(candidate.id)) continue;
    const ins = Object.keys(candidate.io.inputsPerUnit ?? {});
    if (ins.length < 2 || !ins.every((k) => rawKeys.has(k))) continue;
    if (!ins.includes(outKey)) continue;
    const mat = computeAssetMaterialCost(candidate.id, 1, true, 0, 1);
    for (const qty of Object.values(mat)) {
      reserve += Math.max(0, Number(qty) || 0);
    }
  }
  return toStockUnits(reserve);
}

/** True for costly non-vital, non-steel-chain projects that should back off after failed open checks. */
export function isExpensiveNonCoreSector(sector: AssetSector, requiredFullCents: number): boolean {
  const entry = ASSET_ENTRIES[sector];
  if (!entry) return false;
  if (entry.tags.includes('vital')) return false;
  if (STEEL_CHAIN_SECTORS.has(sector)) return false;
  const def = SECTOR_DEFS[sector];
  return (
    sector === 'nuclear_plant' ||
    requiredFullCents >= 50_000 ||
    (def?.baseUnitCostCents ?? 0) >= 5000
  );
}

/** Map any staged wait reason (including in-transit steel) to its blocking material. */
export function getConstructionBlockedMaterial(
  reason: AssetConstructionWaitReason | null | undefined
): PhysicalResourceKey | null {
  const direct = reason ? getConstructionWaitMaterial(reason) : null;
  if (direct) return direct;
  return reason === 'in_transit' ? 'steel' : null;
}

/**
 * Accessible stock units for a staged construction owner using the exact same
 * reserve & state-sale policy as `advanceAssetConstruction` (respects
 * `stateSteelReserve`, `criticalStateSteelReserveUnits`, `preservePrivateSteel`,
 * and `operatingSteelReserveUnits`).
 */
export function getAccessibleStagedMaterialUnits(
  state: Pick<GameState, 'assets' | 'autoTradeRules'> | undefined,
  city: City,
  owner: OwnerKey,
  resource: PhysicalResourceKey,
  opts?: {
    sector?: AssetSector;
    origin?: AssetConstruction['origin'];
    criticalStateSteelReserveUnits?: number;
  }
): number {
  if (owner === 'state') {
    return getWarehouseTotalUnits(city, resource, 'total');
  }
  const operatingSteelReserveUnits =
    resource === 'steel' && state
      ? computeOperatingSteelNeedUnits(state, city)
      : 0;
  const access: MaterialAccessOptions = {
    enforceStateSaleFlag: true,
    allowStateSurplusAboveReserve: true,
    privateKeysFirst: true,
    criticalStateSteelReserveUnits: Math.max(
      0,
      Math.trunc(opts?.criticalStateSteelReserveUnits ?? 0)
    ),
    preservePrivateSteel: Boolean(opts?.sector && STEEL_CHAIN_SECTORS.has(opts.sector)),
    operatingSteelReserveUnits,
  };
  let total = 0;
  for (const key of getMaterialWarehouseKeysForResource(city, owner, resource, state, access)) {
    total += getMaterialKeyAvailUnits(city, owner, key, resource, state, access);
  }
  return total;
}

/** Accessible stock units including already-arrived remote steel buffered on the site. */
export function getStagedAvailableMaterialUnits(
  state: Pick<GameState, 'assets' | 'autoTradeRules'> | undefined,
  city: City,
  construction: Pick<AssetConstruction, 'owner' | 'bufferedSteelUnits'> &
    Partial<Pick<AssetConstruction, 'sector' | 'origin'>>,
  resource: PhysicalResourceKey,
  opts?: { criticalStateSteelReserveUnits?: number }
): number {
  return (
    getAccessibleStagedMaterialUnits(state, city, construction.owner, resource, {
      sector: construction.sector,
      origin: construction.origin,
      criticalStateSteelReserveUnits: opts?.criticalStateSteelReserveUnits,
    }) +
    (resource === 'steel' ? Math.max(0, construction.bufferedSteelUnits ?? 0) : 0)
  );
}

/** Record that a staged open of `sector` failed/froze due to a real material deficit. */
export function recordStagedOpenInputFailure(
  city: City,
  sector: AssetSector,
  resource: PhysicalResourceKey,
  turn: number,
  requiredUnits?: number
): void {
  let required = requiredUnits;
  if (required === undefined || !Number.isFinite(required) || required <= 0) {
    const mat = computeAssetMaterialCost(sector, 1, true, 0, 1);
    required = toStockUnits(resource === 'steel' ? mat.steel : resource === 'hitech' ? mat.hitech : 0);
  }
  if (!city.stagedOpenInputFailures) city.stagedOpenInputFailures = {};
  city.stagedOpenInputFailures[sector] = {
    resource,
    turn: Math.max(1, Math.trunc(turn)),
    requiredUnits: Math.max(0, Math.trunc(required)),
  };
}

/**
 * True when a recent staged-open freeze/cancellation was caused by a material deficit
 * (e.g. steel) and currently accessible stock still does not cover a full launch.
 */
export function getStagedOpenInputFailureBlock(
  state: Pick<GameState, 'assets' | 'autoTradeRules'> | undefined,
  city: City,
  owner: OwnerKey,
  sector: AssetSector,
  starterUnits: number,
  turn: number
): {
  blocked: boolean;
  resource?: PhysicalResourceKey;
  requiredUnits?: number;
  availableUnits?: number;
} {
  const rec = city.stagedOpenInputFailures?.[sector];
  if (!rec) return { blocked: false };
  if (turn - rec.turn > STAGED_OPEN_INPUT_FAILURE_MEMORY_TURNS) {
    delete city.stagedOpenInputFailures![sector];
    return { blocked: false };
  }
  const resource = rec.resource;
  const mat = computeAssetMaterialCost(sector, Math.max(1, Math.trunc(starterUnits)), true, 0, 1);
  const requiredUnits = toStockUnits(
    resource === 'steel' ? mat.steel : resource === 'hitech' ? mat.hitech : 0
  );
  if (requiredUnits <= 0) return { blocked: false };
  const availableUnits = getAccessibleStagedMaterialUnits(state, city, owner, resource, {
    sector,
    origin: owner === 'state' ? 'player' : 'private_ai',
  });
  if (availableUnits + 1e-6 >= requiredUnits) return { blocked: false };
  return { blocked: true, resource, requiredUnits, availableUnits };
}

/** Whether a recent staged-open input failure of `sector` is still remembered (diagnostics). */
export function hasRecentStagedOpenInputFailure(city: City, sector: AssetSector, turn: number): boolean {
  const rec = city.stagedOpenInputFailures?.[sector];
  if (!rec) return false;
  return turn - rec.turn <= STAGED_OPEN_INPUT_FAILURE_MEMORY_TURNS;
}

/**
 * Best-effort resolution of the material that blocked a staged open/frozen order.
 * Falls back to the live accessibility shortfall when only a generic frozen state remains.
 */
export function resolveStagedOpenDeficitResource(
  state: Pick<GameState, 'assets' | 'autoTradeRules'> | undefined,
  city: City,
  construction: Pick<AssetConstruction, 'kind' | 'sector' | 'owner' | 'origin'> &
    Partial<AssetConstruction>,
  explicitResource?: PhysicalResourceKey | null
): PhysicalResourceKey | null {
  if (explicitResource) return explicitResource;
  if (construction.coInvestMaterialBlockedResource) {
    return construction.coInvestMaterialBlockedResource;
  }
  if (construction.kind !== 'open') return null;
  const mat = computeAssetMaterialCost(construction.sector, 1, true, 0, 1);
  const candidates: Array<[PhysicalResourceKey, number, number]> = [
    ['steel', mat.steel, construction.requiredSteelUnits ?? 0],
    ['hitech', mat.hitech, construction.requiredHitechUnits ?? 0],
  ];
  for (const [resource, requiredDisplay, storedRequired] of candidates) {
    const requiredUnits =
      storedRequired > 0 ? Math.trunc(storedRequired) : toStockUnits(Math.max(0, requiredDisplay));
    if (requiredUnits <= 0) continue;
    const available = getAccessibleStagedMaterialUnits(
      state,
      city,
      construction.owner,
      resource,
      {
        sector: construction.sector,
        origin: construction.origin,
      }
    );
    if (available + 1e-6 < requiredUnits) return resource;
  }
  return null;
}

/** Units of `resource` needed for the construction's next actionable progress milestone. */
export function getStagedNextMilestoneMaterialUnits(
  construction: Pick<
    AssetConstruction,
    | 'requiredSteelUnits'
    | 'requiredHitechUnits'
    | 'consumedSteelUnits'
    | 'consumedHitechUnits'
    | 'progressBps'
    | 'downPaymentDone'
  >,
  resource: PhysicalResourceKey,
  minStepBps = 1
): number {
  const step = !construction.downPaymentDone
    ? PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS
    : Math.max(1, Math.trunc(minStepBps));
  const milestone = Math.min(
    ASSET_CONSTRUCTION_PROGRESS_BPS,
    Math.max(0, construction.progressBps ?? 0) + step
  );
  const suffix = resource.charAt(0).toUpperCase() + resource.slice(1);
  const fields = construction as unknown as Record<string, number | undefined>;
  const requiredUnits = fields[`required${suffix}Units`] ?? 0;
  const consumedUnits = fields[`consumed${suffix}Units`] ?? 0;
  if (requiredUnits <= 0 && consumedUnits <= 0) return 0;
  return Math.max(
    0,
    cumConstructionMaterialForBps(requiredUnits, milestone) - consumedUnits
  );
}

/**
 * Exact remaining credit + material cost in integer cents for a staged construction.
 * Converts remaining integer stock units via `calcCostCents` so co-investment sizing
 * never over-pulls pools by STOCK_SCALE (100x).
 */
export function estimateStagedRemainingCostCents(
  city: City,
  construction: Pick<
    AssetConstruction,
    | 'totalCreditsCents'
    | 'paidCreditsCents'
    | 'requiredSteelUnits'
    | 'consumedSteelUnits'
    | 'bufferedSteelUnits'
    | 'requiredHitechUnits'
    | 'consumedHitechUnits'
  >
): number {
  const remCredits = Math.max(
    0,
    Math.trunc(construction.totalCreditsCents) - Math.trunc(construction.paidCreditsCents)
  );
  const remSteelUnits = Math.max(
    0,
    Math.trunc(construction.requiredSteelUnits ?? 0) -
      Math.trunc(construction.consumedSteelUnits ?? 0) -
      Math.max(0, Math.trunc(construction.bufferedSteelUnits ?? 0))
  );
  const remHitechUnits = Math.max(
    0,
    Math.trunc(construction.requiredHitechUnits ?? 0) -
      Math.trunc(construction.consumedHitechUnits ?? 0)
  );
  const steelCost =
    remSteelUnits > 0 ? calcCostCents(remSteelUnits, getCityMarketPriceCents(city, 'steel')) : 0;
  const hitechCost =
    remHitechUnits > 0 ? calcCostCents(remHitechUnits, getCityMarketPriceCents(city, 'hitech')) : 0;
  return Math.max(1, remCredits + steelCost + hitechCost);
}

/**
 * Exact credit + material budget needed for the next actionable staged milestone.
 * Used before pulling co-investment so a project cannot collect and then roll back
 * funds it cannot actually spend on a step.
 */
export function estimateStagedNextMilestoneCostCents(
  city: City,
  construction: Pick<
    AssetConstruction,
    | 'totalCreditsCents'
    | 'paidCreditsCents'
    | 'requiredSteelUnits'
    | 'consumedSteelUnits'
    | 'bufferedSteelUnits'
    | 'requiredHitechUnits'
    | 'consumedHitechUnits'
    | 'progressBps'
    | 'downPaymentDone'
  >,
  minStepBps = PRIVATE_CONSTRUCTION_PROGRESS_RESET_BPS
): number {
  const stepBps = !construction.downPaymentDone
    ? PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS
    : Math.max(1, Math.trunc(minStepBps));
  const milestoneBps = Math.min(
    ASSET_CONSTRUCTION_PROGRESS_BPS,
    Math.max(0, construction.progressBps ?? 0) + stepBps
  );
  const needCredits = Math.max(
    0,
    cumConstructionCreditsForBps(construction.totalCreditsCents, milestoneBps) -
      Math.trunc(construction.paidCreditsCents)
  );
  const needSteel = Math.max(
    0,
    getStagedNextMilestoneMaterialUnits(construction, 'steel', stepBps) -
      Math.max(0, Math.trunc(construction.bufferedSteelUnits ?? 0))
  );
  const needHitech = Math.max(
    0,
    getStagedNextMilestoneMaterialUnits(construction, 'hitech', stepBps)
  );
  const steelCost =
    needSteel > 0 ? calcCostCents(needSteel, getCityMarketPriceCents(city, 'steel')) : 0;
  const hitechCost =
    needHitech > 0 ? calcCostCents(needHitech, getCityMarketPriceCents(city, 'hitech')) : 0;
  return Math.max(1, needCredits + steelCost + hitechCost);
}

/**
 * Maximum credit budget this construction can actually spend this turn given real
 * accessible materials/staged buffers, ignoring wallet limits. Co-investment must not
 * pull more than this or the excess would be immediately rolled back.
 */
export function estimateStagedMaterialSupportedCostCents(
  state: Pick<GameState, 'assets' | 'autoTradeRules' | 'width' | 'height' | 'tiles'>,
  city: City,
  construction: Pick<
    AssetConstruction,
    | 'owner'
    | 'sector'
    | 'origin'
    | 'bufferedSteelUnits'
    | 'totalCreditsCents'
    | 'paidCreditsCents'
    | 'requiredSteelUnits'
    | 'consumedSteelUnits'
    | 'requiredHitechUnits'
    | 'consumedHitechUnits'
    | 'progressBps'
    | 'downPaymentDone'
  >
): number {
  const steelAvail = getStagedAvailableMaterialUnits(state, city, construction, 'steel');
  const hitechAvail = getStagedAvailableMaterialUnits(state, city, construction, 'hitech');
  const maxBpsByMaterials = (res: PhysicalResourceKey): number => {
    const suffix = res.charAt(0).toUpperCase() + res.slice(1);
    const fields = construction as unknown as Record<string, number | undefined>;
    const requiredUnits = fields[`required${suffix}Units`] ?? 0;
    const consumedUnits = fields[`consumed${suffix}Units`] ?? 0;
    if (requiredUnits <= 0 && consumedUnits <= 0) return ASSET_CONSTRUCTION_PROGRESS_BPS;
    const avail = res === 'steel' ? steelAvail : hitechAvail;
    if (cumConstructionMaterialForBps(requiredUnits, ASSET_CONSTRUCTION_PROGRESS_BPS) - consumedUnits <= avail) {
      return ASSET_CONSTRUCTION_PROGRESS_BPS;
    }
    let lo = Math.max(0, construction.progressBps ?? 0);
    let hi = ASSET_CONSTRUCTION_PROGRESS_BPS;
    let best = lo;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const need = Math.max(0, cumConstructionMaterialForBps(requiredUnits, mid) - consumedUnits);
      if (need <= avail + 1e-6) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  };
  const supportedBps = Math.min(
    ASSET_CONSTRUCTION_PROGRESS_BPS,
    maxBpsByMaterials('steel'),
    maxBpsByMaterials('hitech')
  );
  const currentBps = Math.max(0, construction.progressBps ?? 0);
  if (supportedBps <= currentBps) return 0;
  const needCredits = Math.max(
    0,
    cumConstructionCreditsForBps(construction.totalCreditsCents, supportedBps) -
      Math.trunc(construction.paidCreditsCents)
  );
  const needSteelTotal = Math.max(
    0,
    cumConstructionMaterialForBps(construction.requiredSteelUnits, supportedBps) -
      Math.trunc(construction.consumedSteelUnits)
  );
  const bufferedSteel = Math.max(0, Math.trunc(construction.bufferedSteelUnits ?? 0));
  const needSteel = Math.max(0, needSteelTotal - Math.min(bufferedSteel, needSteelTotal));
  const needHitech = Math.max(
    0,
    cumConstructionMaterialForBps(construction.requiredHitechUnits, supportedBps) -
      Math.trunc(construction.consumedHitechUnits)
  );
  const steelCost =
    needSteel > 0 ? calcCostCents(needSteel, getCityMarketPriceCents(city, 'steel')) : 0;
  const hitechCost =
    needHitech > 0 ? calcCostCents(needHitech, getCityMarketPriceCents(city, 'hitech')) : 0;
  return Math.max(0, needCredits + steelCost + hitechCost);
}

/**
 * True when any active multi-input raw processing plant (e.g. steel_mill) exists in the city
 * while one of its raw inputs has no active non-paused local producer (e.g. missing coal/kiln).
 * Kept here so `src/game/ai` stays free of hardcoded sector/resource names.
 */
export function isChainBlockedWithoutRawInput(
  state: Pick<GameState, 'assets'>,
  city: Pick<City, 'id'>
): boolean {
  const liveAssets = (state.assets ?? []).filter(
    (a) => a.cityId === city.id && a.units > 0 && !a.paused
  );
  const liveSectors = new Set<AssetSector>();
  const producedOutputs = new Set<string>();
  for (const a of liveAssets) {
    liveSectors.add(a.sector);
    const e = ASSET_ENTRIES[a.sector];
    if (!e) continue;
    for (const k of Object.keys(e.io.outputsPerUnit ?? {})) producedOutputs.add(k);
    if (e.outputResource) producedOutputs.add(e.outputResource);
  }
  const rawKeys = new Set(Object.keys(RAW_MARKET_PRICES));
  for (const sector of liveSectors) {
    const e = ASSET_ENTRIES[sector];
    if (!e || !e.tags.includes('processing')) continue;
    const ins = Object.keys(e.io.inputsPerUnit ?? {});
    if (ins.length < 2 || !ins.every((k) => rawKeys.has(k))) continue;
    if (ins.some((k) => !producedOutputs.has(k))) return true;
  }
  return false;
}

/**
 * True when a private buyer's local steel shortfall is pure hundredth-unit rounding dust
 * (<= PRIVATE_STEEL_ROUNDING_TOLERANCE_UNITS) while the buyer actually has usable private steel.
 * Never dips into state steel reserves.
 */
function isPrivateSteelRoundingToleranceMet(
  owner: OwnerKey,
  localSteelUnits: number,
  steelNeedUnits: number,
  hasAvailablePrivateSteel: boolean
): boolean {
  if (owner === 'state' || !hasAvailablePrivateSteel) return false;
  if (steelNeedUnits < toStockUnits(1)) return false;
  const shortfallUnits = steelNeedUnits - localSteelUnits;
  return shortfallUnits > 0 && shortfallUnits <= PRIVATE_STEEL_ROUNDING_TOLERANCE_UNITS;
}

/** Apply a construction-only reduction to the remaining critical steel reserve. */
export function reduceCriticalSteelReserveForConstruction(
  reserveUnits: number,
  steelSpentUnits: number,
  isNewConstruction = true
): number {
  if (!isNewConstruction) return Math.max(0, Math.trunc(reserveUnits));
  return Math.max(0, Math.trunc(reserveUnits) - Math.max(0, Math.trunc(steelSpentUnits)));
}

export function getInputBuyMaterialAccessOptions(
  stateShare: number,
  forceStateSaleFlag: boolean,
  criticalSteelReserveUnits = 0,
  opts?: { allowPowerDeficitStateStock?: boolean }
): MaterialAccessOptions {
  const allowStateBypass = Boolean(opts?.allowPowerDeficitStateStock) && !forceStateSaleFlag;
  return {
    enforceStateSaleFlag: allowStateBypass ? false : stateShare < 1 || forceStateSaleFlag,
    allowStateSurplusAboveReserve: true,
    privateKeysFirst: true,
    bypassStateReserve: allowStateBypass,
    criticalStateSteelReserveUnits: Math.max(0, Math.trunc(criticalSteelReserveUnits)),
  };
}

/**
 * State warehouse reserve floor (in stock units) protected from surplus buyouts.
 * Uses explicit `sellAboveStock` if configured; otherwise falls back to `getDefaultPublicStockReserve`.
 */
export function getStateMaterialReserveUnits(
  state: Pick<GameState, 'autoTradeRules'> | undefined,
  city: Pick<City, 'owner' | 'pop' | 'avgConsumption'>,
  resource: PhysicalResourceKey
): number {
  if (!state || city.owner < 0) return 0;
  const rule = state.autoTradeRules?.[city.owner]?.[resource];
  const rawThresh = rule?.sellAboveStock;
  const hasExplicitThreshold =
    rawThresh !== null && rawThresh !== undefined && Number.isFinite(rawThresh) && rawThresh > 0;
  const reserve = hasExplicitThreshold
    ? Math.max(0, rawThresh)
    : getDefaultPublicStockReserve(city, resource);
  return toStockUnits(reserve);
}

/** Maximum stock units drawable from `key` in `city` under the buyer's material access policy. */
export function getMaterialKeyAvailUnits(
  city: City,
  owner: OwnerKey,
  key: OwnerKey,
  resource: PhysicalResourceKey,
  state?: Pick<GameState, 'assets' | 'autoTradeRules'>,
  opts?: MaterialAccessOptions
): number {
  const raw = getWarehouseQty(city, resource, key);
  if (raw <= 0) return raw;
  const criticalReserveUnits =
    resource === 'steel'
      ? Math.max(0, Math.trunc(opts?.criticalStateSteelReserveUnits ?? 0))
      : 0;
  const stateSteelUnits =
    resource === 'steel' && city.owner >= 0
      ? Math.max(0, getWarehouseQty(city, resource, 'state'))
      : 0;
  const saleEnabled = isStateWarehouseSaleEnabled(state, city, resource);

  if (key !== 'state') {
    const operatingSteelReserveUnits =
      resource === 'steel'
        ? Math.max(0, Math.trunc(opts?.operatingSteelReserveUnits ?? 0))
        : 0;
    let privateCriticalRemaining = 0;
    if (!(resource === 'steel' && opts?.preservePrivateSteel)) {
      // The critical steel reserve is a city-wide physical buffer: state stock counts
      // toward covering it even when state sales are locked. The sale flag still blocks
      // private buyers from purchasing state stock in the key === 'state' branch below.
      privateCriticalRemaining = Math.max(0, criticalReserveUnits - stateSteelUnits);
    }
    let privateReserveRemaining = Math.max(privateCriticalRemaining, operatingSteelReserveUnits);
    if (privateReserveRemaining <= 0) return raw;
    for (const privateKey of OWNER_STOCK_ORDER.filter((k) => k !== 'state')) {
      const allocated = Math.min(
        Math.max(0, getWarehouseQty(city, resource, privateKey)),
        privateReserveRemaining
      );
      if (privateKey === key) return Math.max(0, raw - allocated);
      privateReserveRemaining -= allocated;
      if (privateReserveRemaining <= 0) break;
    }
    return raw;
  }

  if (owner !== 'state' && opts?.enforceStateSaleFlag && !saleEnabled) return 0;
  const standardReserve =
    owner !== 'state' && saleEnabled && !opts?.bypassStateReserve
      ? getStateMaterialReserveUnits(state, city, resource)
      : 0;
  const criticalForState = Math.min(raw, criticalReserveUnits);
  return Math.max(0, raw - Math.max(standardReserve, criticalForState));
}

/**
 * Filters and orders warehouse keys for purchasing a specific construction material.
 * When `enforceStateSaleFlag` is true and `owner !== 'state'`, private buyers
 * may only draw from `state` if selling that resource from the state warehouse is enabled
 * OR `allowStateSurplusAboveReserve` is enabled (strictly above reserve floor).
 */
function getMaterialWarehouseKeysForResource(
  city: City,
  owner: OwnerKey,
  resource: PhysicalResourceKey,
  state?: Pick<GameState, 'assets' | 'autoTradeRules'>,
  opts?: boolean | MaterialAccessOptions
): OwnerKey[] {
  const access: MaterialAccessOptions =
    typeof opts === 'boolean' ? { enforceStateSaleFlag: opts } : opts ?? {};
  const keys = getOwnerWarehouseKeysForCustomer(city, owner, state);
  const filtered =
    !access.enforceStateSaleFlag ||
    owner === 'state' ||
    isStateWarehouseSaleEnabled(state, city, resource)
      ? keys
      : keys.filter((k) => k !== 'state');
  if (access.privateKeysFirst && owner !== 'state') {
    const priv = filtered.filter((k) => k !== 'state');
    const st = filtered.filter((k) => k === 'state');
    return [...priv, ...st];
  }
  return filtered;
}

function getPrimaryPayoutClass(city: City): SocialClassKey {
  const classes = ensureCityClasses(city);
  if (classes.workers) return 'workers';
  if (classes.specialists) return 'specialists';
  if (classes.elites) return 'elites';
  return 'workers';
}

export function getOwnerMaterialUnits(city: City, owner: OwnerKey, resource: PhysicalResourceKey, state?: Pick<GameState, 'assets'>): number {
  let total = 0;
  for (const k of getOwnerWarehouseKeysForCustomer(city, owner, state)) {
    total += getWarehouseQty(city, resource, k);
  }
  return total;
}

/** Total physical warehouse units of a resource across all live owner keys. */
export function getCityWarehouseUnits(city: City, resource: PhysicalResourceKey, state?: Pick<GameState, 'assets'>): number {
  let total = 0;
  for (const k of getLiveOwnerKeys(city, { includeState: city.owner >= 0, state })) {
    total += getWarehouseQty(city, resource, k);
  }
  return total;
}

interface AssetSteelDonor {
  city: City;
  ownerKey: OwnerKey;
  amount: number;
  unitsFixed: number;
  route: ReturnType<typeof findLogisticsRoute> & {};
  unitPriceCents: number;
}

export function findAssetSteelDonors(
  state: GameState,
  city: City,
  owner: OwnerKey,
  targetX: number,
  targetY: number,
  needed: number,
  enforceStateSaleFlag = false,
  opts?: { respectDonorStateReserve?: boolean; donorCriticalStateSteelReserveUnits?: number }
): AssetSteelDonor[] {
  if (needed <= 0.01 || city.owner < 0) return [];
  const faction = city.owner;
  const candidates: AssetSteelDonor[] = [];
  for (const donor of state.cities) {
    if (donor.id === city.id || donor.owner !== faction) continue;
    const route = findLogisticsRoute(state, [donor.x, donor.y], [targetX, targetY], faction);
    if (!route) continue;
    const allowStateKey =
      !enforceStateSaleFlag || owner === 'state' || isStateWarehouseSaleEnabled(state, donor, 'steel');
    const donorKeys = getLiveOwnerKeys(donor, { includeState: donor.owner >= 0 && allowStateKey, state });
    const orderedKeys = OWNER_STOCK_ORDER.filter((k) => donorKeys.includes(k));
    let donorTotalUnits = 0;
    for (const k of orderedKeys) donorTotalUnits += getWarehouseQty(donor, 'steel', k);
    const safetyBuffer = Math.max(5, (donor.avgConsumption?.steel ?? 0) * 2);
    const freeUnits = Math.max(0, donorTotalUnits - toStockUnits(safetyBuffer));
    if (freeUnits <= 0) continue;
    let remainingFree = freeUnits;
    for (const key of orderedKeys) {
      if (remainingFree <= 0) break;
      let avail = getMaterialKeyAvailUnits(donor, owner, key, 'steel', state, {
        enforceStateSaleFlag,
        criticalStateSteelReserveUnits: opts?.donorCriticalStateSteelReserveUnits ?? 0,
      });
      if (opts?.respectDonorStateReserve && key === 'state' && owner === 'state') {
        const donorReserve = Math.max(
          getStateMaterialReserveUnits(state, donor, 'steel'),
          Math.max(0, Math.trunc(opts.donorCriticalStateSteelReserveUnits ?? 0))
        );
        avail = Math.max(0, avail - donorReserve);
      }
      const take = Math.min(avail, remainingFree);
      if (take <= 0) continue;
      candidates.push({
        city: donor,
        ownerKey: key,
        amount: fromStockUnits(take),
        unitsFixed: take,
        route,
        unitPriceCents: getCityMarketPriceCents(donor, 'steel'),
      });
      remainingFree -= take;
    }
  }
  candidates.sort((a, b) => a.route.turns - b.route.turns || b.unitsFixed - a.unitsFixed);
  let remainingUnits = toStockUnits(needed);
  const out: AssetSteelDonor[] = [];
  for (const candidate of candidates) {
    if (remainingUnits <= 0) break;
    const take = Math.min(candidate.unitsFixed, remainingUnits);
    if (take <= 0) continue;
    out.push({ ...candidate, unitsFixed: take, amount: fromStockUnits(take) });
    remainingUnits -= take;
  }
  return out;
}

export function checkAssetMaterialCost(
  city: City,
  owner: OwnerKey,
  sector: AssetSector,
  units: number,
  isOpening = false,
  state?: GameState,
  targetX = city.x,
  targetY = city.y,
  currentUnits = 0,
  reserveRatio = 1,
  opts?: MaterialAccessOptions
): {
  ok: boolean;
  cost: AssetMaterialCost;
  avail: AssetMaterialCost;
  localAvail?: AssetMaterialCost;
  remoteSteel?: number;
  reason?: string;
} {
  const cost = computeAssetMaterialCost(sector, units, isOpening, currentUnits, reserveRatio);
  const access: MaterialAccessOptions = {
    enforceStateSaleFlag: Boolean(opts?.enforceStateSaleFlag),
    allowStateSurplusAboveReserve: Boolean(opts?.allowStateSurplusAboveReserve),
    privateKeysFirst: Boolean(opts?.privateKeysFirst),
    criticalStateSteelReserveUnits: Math.max(0, Math.trunc(opts?.criticalStateSteelReserveUnits ?? 0)),
    preservePrivateSteel: Boolean(opts?.preservePrivateSteel),
    operatingSteelReserveUnits: Math.max(0, Math.trunc(opts?.operatingSteelReserveUnits ?? 0)),
  };
  const localSum = (rk: PhysicalResourceKey) => {
    let u = 0;
    for (const k of getMaterialWarehouseKeysForResource(city, owner, rk, state, access)) {
      u += getMaterialKeyAvailUnits(city, owner, k, rk, state, access);
    }
    return u;
  };
  let localPrivateSteelUnits = 0;
  if (owner !== 'state') {
    for (const k of getMaterialWarehouseKeysForResource(city, owner, 'steel', state, access)) {
      if (k === 'state') continue;
      localPrivateSteelUnits += getMaterialKeyAvailUnits(city, owner, k, 'steel', state, access);
    }
  }
  const localSteelUnits = localSum('steel');
  const localHitechUnits = localSum('hitech');
  const localSteel = fromStockUnits(localSteelUnits);
  const availHitech = fromStockUnits(localHitechUnits);
  const steelNeedUnits = toStockUnits(cost.steel);
  const steelRoundingOk = isPrivateSteelRoundingToleranceMet(
    owner,
    localSteelUnits,
    steelNeedUnits,
    localPrivateSteelUnits > 0
  );
  const donors = state && city.owner >= 0 && !steelRoundingOk
    ? findAssetSteelDonors(
        state,
        city,
        owner,
        targetX,
        targetY,
        Math.max(0, cost.steel - localSteel),
        Boolean(access.enforceStateSaleFlag)
      )
    : [];
  const remoteSteelUnits = donors.reduce((sum, donor) => sum + donor.unitsFixed, 0);
  const remoteSteel = fromStockUnits(remoteSteelUnits);
  const availSteelUnits = localSteelUnits + remoteSteelUnits;
  const availSteel = fromStockUnits(availSteelUnits);
  const missing: string[] = [];
  if (!steelRoundingOk && availSteelUnits + 1e-6 < steelNeedUnits) {
    missing.push(`сталь ${Math.floor(availSteel)}/${cost.steel}`);
  }
  if (localHitechUnits + 1e-6 < toStockUnits(cost.hitech)) {
    missing.push(`электроника ${Math.floor(availHitech)}/${cost.hitech}`);
  }
  if (missing.length > 0) {
    return {
      ok: false,
      cost,
      avail: { steel: availSteel, hitech: availHitech },
      localAvail: { steel: localSteel, hitech: availHitech },
      remoteSteel,
      reason: `Недостаточно материалов: ${missing.join(', ')}`,
    };
  }
  return {
    ok: true,
    cost,
    avail: { steel: availSteel, hitech: availHitech },
    localAvail: { steel: localSteel, hitech: availHitech },
    remoteSteel,
  };
}

export interface MaterialConsumeCharge {
  resource: PhysicalResourceKey;
  ownerKey: OwnerKey;
  units: number;
  costCents: number;
  internal: boolean;
  /** Exact external wallet transfers executed for this slice (for lossless rollback). */
  walletTransfers?: TradeStockWalletTransfer[];
  /** Exact fresh-output claims consumed by this slice (for lossless rollback). */
  freshClaims?: Array<{ assetId: string; units: number }>;
}

/**
 * Refund previously charged construction/expansion material slices back to `payerWallet`,
 * restoring physical warehouse stock and fresh-output producer claims with 0¢ drift.
 */
export function refundMaterialCharges(
  state: GameState,
  city: City,
  payerWallet: WalletRef,
  charges: MaterialConsumeCharge[] | undefined,
  reason: string,
  opts?: { ledger?: MoneyTransferRecord[]; freshOutput?: FreshOutputRegistry }
): number {
  if (!charges || charges.length === 0) return 0;
  let refundedCents = 0;
  for (let i = charges.length - 1; i >= 0; i--) {
    const ch = charges[i];
    if (ch.units > 0) {
      addWarehouseQty(city, ch.resource, ch.ownerKey, ch.units);
    }
    if (opts?.freshOutput && ch.freshClaims && ch.freshClaims.length > 0) {
      for (const fc of ch.freshClaims) {
        if (fc.units > 0) {
          recordFreshOutput(opts.freshOutput, ch.resource, fc.assetId, ch.ownerKey, fc.units);
        }
      }
    }
    if (ch.walletTransfers && ch.walletTransfers.length > 0) {
      for (let j = ch.walletTransfers.length - 1; j >= 0; j--) {
        const wt = ch.walletTransfers[j];
        if (wt.amountCents <= 0) continue;
        refundedCents += transfer(
          state,
          wt.to,
          payerWallet,
          wt.amountCents,
          `${reason}:${ch.resource}:${wt.tag}`,
          { capToAvailable: true, ledger: opts?.ledger }
        );
      }
    }
  }
  return refundedCents;
}

export interface MaterialConsumeOptions extends MaterialAccessOptions {
  payerWallet?: WalletRef | null;
  ledger?: MoneyTransferRecord[];
  freshOutput?: FreshOutputRegistry;
  reason?: string;
}

function planLocalMaterialSlices(
  city: City,
  owner: OwnerKey,
  cost: AssetMaterialCost,
  state?: GameState,
  freshOutput?: FreshOutputRegistry,
  payerWallet?: WalletRef | null,
  opts?: boolean | MaterialAccessOptions
): { slices: Array<{ resource: PhysicalResourceKey; ownerKey: OwnerKey; units: number; priceCents: number; costCents: number; externalCostCents: number; internal: boolean }>; missing: boolean } {
  const access: MaterialAccessOptions =
    typeof opts === 'boolean' ? { enforceStateSaleFlag: opts } : opts ?? {};
  const accessWithReserve: MaterialAccessOptions = {
    ...access,
    criticalStateSteelReserveUnits: Math.max(0, Math.trunc(access.criticalStateSteelReserveUnits ?? 0)),
    preservePrivateSteel: Boolean(access.preservePrivateSteel),
    operatingSteelReserveUnits: Math.max(0, Math.trunc(access.operatingSteelReserveUnits ?? 0)),
  };
  const slices: Array<{ resource: PhysicalResourceKey; ownerKey: OwnerKey; units: number; priceCents: number; costCents: number; externalCostCents: number; internal: boolean }> = [];
  let missing = false;
  const needs: Array<[PhysicalResourceKey, number]> = [
    ['steel', toStockUnits(cost.steel)],
    ['hitech', toStockUnits(cost.hitech)],
  ];
  for (const [resource, needUnits] of needs) {
    if (needUnits <= 0) continue;
    let remaining = needUnits;
    let privateAvailUsed = 0;
    const keys = getMaterialWarehouseKeysForResource(city, owner, resource, state, accessWithReserve);
    const priceCents = getCityMarketPriceCents(city, resource);
    for (const key of keys) {
      if (remaining <= 0) break;
      const avail = getMaterialKeyAvailUnits(city, owner, key, resource, state, accessWithReserve);
      const take = Math.min(avail, remaining);
      if (take <= 0) continue;
      if (key !== 'state') privateAvailUsed += take;
      const revenue = getOwnerRevenueWallet(city, key);
      const isSelfSeller =
        payerWallet != null &&
        revenue != null &&
        walletRefKey(payerWallet) === walletRefKey(revenue);
      const freshUnitsTotal = isSelfSeller ? getFreshClaimTotal(freshOutput, resource, key) : 0;
      const freshTaken = isSelfSeller ? Math.min(take, freshUnitsTotal) : take;
      const internal = isSelfSeller && freshTaken === 0;
      const costCents = calcCostCents(take, priceCents);
      // Matches tradeStockAtomic: for a self-seller with partial fresh claims, only the
      // fresh-claimed units require external cash; the remainder is an internal settlement.
      const externalCostCents = isSelfSeller
        ? freshTaken >= take
          ? costCents
          : Math.floor((costCents * freshTaken) / take)
        : costCents;
      slices.push({ resource, ownerKey: key, units: take, priceCents, costCents, externalCostCents, internal });
      remaining -= take;
    }
    if (remaining > 0) {
      const steelRoundingOk =
        resource === 'steel' &&
        isPrivateSteelRoundingToleranceMet(
          owner,
          needUnits - remaining,
          needUnits,
          privateAvailUsed > 0
        );
      if (!steelRoundingOk) missing = true;
    }
  }
  return { slices, missing };
}

export function consumeAssetMaterialCost(
  city: City,
  owner: OwnerKey,
  sector: AssetSector,
  units: number,
  isOpening = false,
  state?: GameState,
  targetX = city.x,
  targetY = city.y,
  currentUnits = 0,
  reserveRatio = 1,
  opts?: MaterialConsumeOptions
): { ok: boolean; cost: AssetMaterialCost; reason?: string; charges?: MaterialConsumeCharge[] } {
  const access: MaterialAccessOptions = {
    enforceStateSaleFlag: Boolean(opts?.enforceStateSaleFlag),
    allowStateSurplusAboveReserve: Boolean(opts?.allowStateSurplusAboveReserve),
    privateKeysFirst: Boolean(opts?.privateKeysFirst),
    criticalStateSteelReserveUnits: Math.max(0, Math.trunc(opts?.criticalStateSteelReserveUnits ?? 0)),
    preservePrivateSteel: Boolean(opts?.preservePrivateSteel),
    operatingSteelReserveUnits: Math.max(0, Math.trunc(opts?.operatingSteelReserveUnits ?? 0)),
  };
  const check = checkAssetMaterialCost(
    city,
    owner,
    sector,
    units,
    isOpening,
    state,
    targetX,
    targetY,
    currentUnits,
    reserveRatio,
    access
  );
  if (!check.ok) return { ok: false, cost: check.cost, reason: check.reason };
  // Remote steel must arrive through the logistics order; never deduct it as if it were local.
  if ((check.remoteSteel ?? 0) > 0.01) {
    return { ok: false, cost: check.cost, reason: 'Сталь из другого города ещё не доставлена' };
  }
  if (!state) {
    // Compatibility fallback without GameState: consume physically without monetary leg.
    const zones: Array<[PhysicalResourceKey, number]> = [
      ['steel', toStockUnits(check.cost.steel)],
      ['hitech', toStockUnits(check.cost.hitech)],
    ];
    for (const [resource, needUnits] of zones) {
      let remaining = needUnits;
      for (const key of getMaterialWarehouseKeysForResource(city, owner, resource, undefined, access)) {
        if (remaining <= 0) break;
        const take = Math.min(getMaterialKeyAvailUnits(city, owner, key, resource, undefined, access), remaining);
        if (take <= 0) continue;
        addWarehouseQty(city, resource, key, -take);
        remaining -= take;
      }
    }
    recordCitySteelBuildConsumption(city, check.cost.steel, sector);
    return { ok: true, cost: check.cost, charges: [] };
  }
  const payerWallet = opts?.payerWallet !== undefined ? opts.payerWallet : getOwnerWallet(city, owner);
  const plan = planLocalMaterialSlices(
    city,
    owner,
    check.cost,
    state,
    opts?.freshOutput,
    payerWallet,
    access
  );
  if (plan.missing) {
    return { ok: false, cost: check.cost, reason: 'Недостаточно материалов на складе' };
  }
  const requiredCents = plan.slices.reduce((s, sl) => s + (sl.internal ? 0 : sl.externalCostCents), 0);
  if (payerWallet && requiredCents > 0 && getWalletBalanceCents(state, payerWallet) < requiredCents) {
    return { ok: false, cost: check.cost, reason: 'Недостаточно средств на оплату материалов' };
  }
  const charges: MaterialConsumeCharge[] = [];
  for (const sl of plan.slices) {
    const res = tradeStockAtomic(state, {
      cityId: city.id,
      resource: sl.resource,
      qtyUnitsFixed: sl.units,
      sellerKey: sl.ownerKey,
      buyerWallet: payerWallet ?? { kind: 'state', faction: Math.max(0, city.owner) },
      consume: true,
      unitPriceCents: sl.priceCents,
      reason: opts?.reason ?? `asset_material:${sector}:${sl.resource}`,
      ledger: opts?.ledger,
      freshOutput: opts?.freshOutput,
    });
    if (res.movedUnits > 0) {
      charges.push({
        resource: sl.resource,
        ownerKey: sl.ownerKey,
        units: res.movedUnits,
        costCents: res.costCents,
        internal: res.internal,
        walletTransfers: res.walletTransfers,
        freshClaims: res.freshClaims,
      });
    }
    if (res.movedUnits < sl.units) {
      return { ok: false, cost: check.cost, reason: 'Не удалось полностью списать материалы', charges };
    }
  }
  const consumedSteelUnits = charges
    .filter((ch) => ch.resource === 'steel')
    .reduce((sum, ch) => sum + ch.units, 0);
  recordCitySteelBuildConsumption(city, fromStockUnits(consumedSteelUnits), sector);
  return { ok: true, cost: check.cost, charges };
}

/** Estimate external cents needed to purchase local construction materials for a payer wallet. */
export function estimateLocalMaterialChargeCents(
  city: City,
  owner: OwnerKey,
  cost: AssetMaterialCost,
  state?: GameState,
  payerWallet?: WalletRef | null,
  freshOutput?: FreshOutputRegistry,
  opts?: MaterialAccessOptions
): number {
  if (!state) return 0;
  const plan = planLocalMaterialSlices(
    city,
    owner,
    cost,
    state,
    freshOutput,
    payerWallet,
    opts
  );
  if (plan.missing) return Number.MAX_SAFE_INTEGER;
  return plan.slices.reduce((s, sl) => s + (sl.internal ? 0 : sl.externalCostCents), 0);
}

/** Starts a queued asset operation atomically: either every shipment and payment is created, or none is. */
function queueAssetSteelOrder(
  state: GameState,
  city: City,
  owner: OwnerKey,
  params: {
    kind: 'open' | 'expand';
    sector: AssetSector;
    units: number;
    resource?: RawResourceType;
    hexId: string | null;
    x: number;
    y: number;
    hardCap: number | null;
    costCents: number;
    assetId?: string;
    currentUnits?: number;
    reserveRatio?: number;
  },
  materialCost: AssetMaterialCost
): { ok: boolean; reason?: string; waitingForDelivery?: boolean; materials?: AssetMaterialCost; costCents?: number; addedUnits?: number } {
  if (state.pendingAssetOrders?.some((order) =>
    order.cityId === city.id &&
    (params.assetId ? order.assetId === params.assetId : order.kind === 'open' && order.hexId === params.hexId && order.sector === params.sector)
  )) {
    return { ok: false, reason: 'Для этого актива уже ожидается доставка стали' };
  }

  const payer = getOwnerWallet(city, owner);
  if (!payer) return { ok: false, reason: 'Нет кошелька владельца' };
  const keys = getOwnerWarehouseKeysForCustomer(city, owner, state);
  const availUnits = (rk: PhysicalResourceKey) => {
    let u = 0;
    for (const k of keys) u += getWarehouseQty(city, rk, k);
    return u;
  };
  const costSteelUnits = toStockUnits(materialCost.steel);
  const costHitechUnits = toStockUnits(materialCost.hitech);
  const localSteelUnits = Math.min(costSteelUnits, availUnits('steel'));
  const localHitechUnits = costHitechUnits;
  if (availUnits('hitech') < costHitechUnits) {
    return { ok: false, reason: `Недостаточно электроники: доступно ${Math.floor(fromStockUnits(availUnits('hitech')))}/${materialCost.hitech}` };
  }
  const localSteel = fromStockUnits(localSteelUnits);
  const missingSteelUnits = Math.max(0, costSteelUnits - localSteelUnits);
  const donors = findAssetSteelDonors(state, city, owner, params.x, params.y, fromStockUnits(missingSteelUnits));
  const donorTotalUnits = donors.reduce((sum, donor) => sum + donor.unitsFixed, 0);
  if (donorTotalUnits + 1e-6 < missingSteelUnits) {
    return { ok: false, reason: `Недостаточно стали: доступно ${fromStockUnits(localSteelUnits + donorTotalUnits).toFixed(1)}/${materialCost.steel}` };
  }
  let remainingMissing = missingSteelUnits;
  const allocations = donors.map((donor) => {
    const units = Math.min(donor.unitsFixed, remainingMissing);
    remainingMissing -= units;
    return {
      ...donor,
      unitsFixed: units,
      amount: fromStockUnits(units),
      priceCents: calcCostCents(units, donor.unitPriceCents),
    };
  }).filter((donor) => donor.unitsFixed > 0);
  const allocatedUnits = allocations.reduce((sum, donor) => sum + donor.unitsFixed, 0);
  if (allocatedUnits + 1e-6 < missingSteelUnits) return { ok: false, reason: 'Недостаточно стали у городов-доноров' };
  const procurementCents = allocations.reduce((sum, donor) => sum + donor.priceCents, 0);

  // Plan local material consumption slices across customer keys (own key first).
  const planLocal = (resource: PhysicalResourceKey, needUnits: number) => {
    const slices: Array<{ ownerKey: OwnerKey; units: number; priceCents: number; costCents: number; internal: boolean }> = [];
    let remaining = needUnits;
    const priceCents = getCityMarketPriceCents(city, resource);
    for (const key of keys) {
      if (remaining <= 0) break;
      const avail = getWarehouseQty(city, resource, key);
      const take = Math.min(avail, remaining);
      if (take <= 0) continue;
      const revenue = getOwnerRevenueWallet(city, key);
      const internal = revenue != null && walletRefKey(payer) === walletRefKey(revenue);
      slices.push({ ownerKey: key, units: take, priceCents, costCents: calcCostCents(take, priceCents), internal });
      remaining -= take;
    }
    return { slices, remaining };
  };
  const steelPlan = planLocal('steel', localSteelUnits);
  const hitechPlan = planLocal('hitech', localHitechUnits);
  if (steelPlan.remaining > 0 || hitechPlan.remaining > 0) {
    return { ok: false, reason: 'Не удалось зарезервировать локальные материалы' };
  }
  const localExternalCents = [...steelPlan.slices, ...hitechPlan.slices]
    .reduce((s, sl) => s + (sl.internal ? 0 : sl.costCents), 0);
  if (getWalletBalanceCents(state, payer) < params.costCents + procurementCents + localExternalCents) {
    return { ok: false, reason: 'Недостаточно средств на строительство и закупку материалов' };
  }

  // Dispatch first. No local stock or money is touched until every shipment is confirmed.
  let orderSequence = Math.max(1, state.nextPendingAssetOrderId ?? 1);
  let orderId = `asset-order-${state.turn}-${orderSequence}`;
  const existingOrderIds = new Set((state.pendingAssetOrders ?? []).map((order) => order.id));
  while (existingOrderIds.has(orderId)) {
    orderSequence += 1;
    orderId = `asset-order-${state.turn}-${orderSequence}`;
  }
  state.nextPendingAssetOrderId = orderSequence + 1;
  let committedProcurement = 0;
  for (const donor of allocations) {
    const shipment = dispatchCargoShipment(state, {
      faction: city.owner,
      sector: owner === 'state' ? 'public' : 'private',
      sourceSector: donor.ownerKey === 'state' ? 'public' : 'private',
      purpose: 'construction',
      sourceCity: donor.city,
      targetCityId: city.id,
      targetX: params.x,
      targetY: params.y,
      targetProjectId: orderId,
      resource: 'steel',
      amount: donor.amount,
      routeInfo: donor.route,
      unitPriceCredits: undefined,
      prepaidCredits: undefined,
      sourceOwnerKey: donor.ownerKey,
      targetOwnerKey: owner,
      payerOwnerKey: owner,
    });
    if (!shipment || toStockUnits(shipment.amount) + 1e-6 < donor.unitsFixed) {
      for (const sent of (state.cargoShipments ?? []).filter((candidate) => candidate.targetProjectId === orderId)) {
        refundAndCancelCargoShipment(state, sent);
      }
      state.cargoShipments = (state.cargoShipments ?? []).filter((sent) => sent.targetProjectId !== orderId);
      return { ok: false, reason: 'Не удалось отправить весь объём стали: заказ отменён без списаний' };
    }
    // Recompute exact price for actual dispatched quantity.
    committedProcurement += calcCostCents(toStockUnits(shipment.amount), donor.unitPriceCents);
  }

  // Consume local materials immediately (paid from buyer wallet when crossing owner keys).
  const localByOwner: Partial<Record<PhysicalResourceKey, Partial<Record<OwnerKey, number>>>> = {};
  const recordLocal = (resource: PhysicalResourceKey, ownerKey: OwnerKey, units: number) => {
    if (units <= 0) return;
    const rec = localByOwner[resource] ?? (localByOwner[resource] = {});
    rec[ownerKey] = (rec[ownerKey] ?? 0) + fromStockUnits(units);
  };
  for (const [resource, plan] of [
    ['steel', steelPlan],
    ['hitech', hitechPlan],
  ] as const) {
    for (const sl of plan.slices) {
      const res = tradeStockAtomic(state, {
        cityId: city.id,
        resource,
        qtyUnitsFixed: sl.units,
        sellerKey: sl.ownerKey,
        buyerWallet: payer,
        consume: true,
        unitPriceCents: sl.priceCents,
        reason: `asset_order_reserve:${params.sector}:${resource}`,
        ledger: state.lastTransferLedger,
      });
      recordLocal(resource, sl.ownerKey, res.movedUnits);
    }
  }

  // Both construction and procurement payments are deferred until delivery; no escrow can be spent meanwhile.
  const order: PendingPropertyAssetOrder = {
    id: orderId, faction: city.owner, cityId: city.id, owner, ownerKey: owner, kind: params.kind,
    assetId: params.assetId, sector: params.sector, units: params.units, resource: params.resource,
    hexId: params.hexId, x: params.x, y: params.y, hardCap: params.hardCap,
    costCents: params.costCents, paidCents: 0, procurementCents: committedProcurement, requiredSteel: materialCost.steel,
    localSteel, deliveredSteel: 0, localHitech: materialCost.hitech > 0 ? materialCost.hitech : undefined,
    localByOwner,
    deliveredByOwner: {},
    steelSources: allocations.map((donor) => ({
      cityId: donor.city.id,
      ownerKey: donor.ownerKey,
      amount: donor.amount,
      unitPriceCents: donor.unitPriceCents,
    })),
    createdTurn: state.turn,
    currentUnits: params.currentUnits,
    reserveRatio: params.reserveRatio,
    roadPlan: params.kind === 'open' && owner === 'state' && city.owner >= 0
      ? (() => {
          const plan = findAutoRoadPlan(state, params.x, params.y, city.owner, 'steel');
          return {
            pathTiles: plan.pathTiles.map((tile) => ({ x: tile.x, y: tile.y })),
            neededTiles: plan.neededTiles.map((tile) => ({ x: tile.x, y: tile.y })),
          };
        })()
      : undefined,
  };
  if (!state.pendingAssetOrders) state.pendingAssetOrders = [];
  state.pendingAssetOrders.push(order);
  recordCitySteelBuildConsumption(city, materialCost.steel, params.sector);
  return {
    ok: true, waitingForDelivery: true, materials: materialCost,
    costCents: 0, addedUnits: params.kind === 'expand' ? params.units : undefined,
  };
}

/** Cancels the entire asset order, including sibling shipments, and releases all reservations. */
export function cancelPendingAssetSteelOrder(state: GameState, orderId: string, reason = 'Заказ отменён'): number {
  const order = state.pendingAssetOrders?.find((candidate) => candidate.id === orderId);
  if (!order) return 0;
  // Never credit reserved materials to a city after it has changed hands.
  const originalCity = state.cities.find((candidate) =>
    candidate.id === order.cityId && candidate.owner === order.faction
  );
  const friendlyCity = originalCity ?? state.cities.find((candidate) => candidate.owner === order.faction);
  const related = (state.cargoShipments ?? []).filter((shipment) => shipment.targetProjectId === orderId);
  let returnedInTransit = 0;
  for (const shipment of related) {
    returnedInTransit += refundAndCancelCargoShipment(state, shipment, friendlyCity).returnedAmount;
  }
  state.cargoShipments = (state.cargoShipments ?? []).filter((shipment) => shipment.targetProjectId !== orderId);
  const buyerOwner = order.ownerKey ?? order.owner;
  if (friendlyCity) {
    ensureCityWarehouse(friendlyCity);
    if (order.localByOwner) {
      for (const [res, byOwner] of Object.entries(order.localByOwner) as Array<[PhysicalResourceKey, Partial<Record<OwnerKey, number>>]>) {
        for (const [key, qty] of Object.entries(byOwner ?? {}) as Array<[OwnerKey, number]>) {
          if (!qty || qty <= 0) continue;
          addWarehouseQty(friendlyCity, res, key, toStockUnits(qty));
        }
      }
    } else {
      // Legacy order shape: restore flat reserved materials to buyer owner key.
      if (order.localSteel > 0) addWarehouseQty(friendlyCity, 'steel', buyerOwner, toStockUnits(order.localSteel));
      if (order.deliveredSteel > 0) addWarehouseQty(friendlyCity, 'steel', buyerOwner, toStockUnits(order.deliveredSteel));
      const hitechRefund = order.localHitech ?? 0;
      if (hitechRefund > 0) addWarehouseQty(friendlyCity, 'hitech', buyerOwner, toStockUnits(hitechRefund));
    }
    // Delivered steel already sits in buyer key (cargo delivery). If unpaid, attribute it back to source owners
    // without going negative or crediting steel into a city different from the source city.
    if (order.steelSources && order.paidCents <= 0 && order.deliveredSteel > 0) {
      let remaining = Math.min(
        toStockUnits(order.deliveredSteel),
        getWarehouseQty(friendlyCity, 'steel', buyerOwner)
      );
      const deliveredOwner = buyerOwner;
      for (const source of order.steelSources) {
        if (remaining <= 0) break;
        const srcCity = state.cities.find((c) => c.id === source.cityId && c.owner === order.faction);
        if (!srcCity || srcCity.id !== friendlyCity.id) continue;
        const take = Math.min(remaining, toStockUnits(source.amount));
        if (take <= 0) continue;
        addWarehouseQty(friendlyCity, 'steel', deliveredOwner, -take);
        addWarehouseQty(friendlyCity, 'steel', source.ownerKey, take);
        remaining -= take;
      }
    }
  }

  if (originalCity && order.paidCents > 0) {
    const payer = buyerOwner === 'state'
      ? { kind: 'state' as const, faction: order.faction }
      : getOwnerWallet(originalCity, buyerOwner);
    if (payer) {
      transfer(state, { kind: 'classWallet', cityId: originalCity.id, classKey: 'workers' }, payer, order.paidCents,
        'asset_order_refund', { capToAvailable: true, ledger: state.lastTransferLedger });
    }
  }
  state.pendingAssetOrders = (state.pendingAssetOrders ?? []).filter((candidate) => candidate.id !== orderId);
  state.log.push(`${reason}: ${order.sector} (${order.cityId}); резервы материалов освобождены.`);
  return Number(returnedInTransit.toFixed(2));
}

/** Pay a wallet-to-wallet settlement, counting same-wallet internal settlements as fully paid. */
function paySettlement(
  state: GameState,
  from: WalletRef,
  to: WalletRef,
  cents: number,
  reason: string,
  ledger?: MoneyTransferRecord[]
): number {
  const amount = Math.max(0, Math.trunc(cents));
  if (amount <= 0) return 0;
  if (walletRefKey(from) === walletRefKey(to)) return amount;
  return transfer(state, from, to, amount, reason, { capToAvailable: true, ledger });
}

/** Completes queued PropertyAsset openings/expansions once all reserved steel has arrived. */
export function completePendingAssetSteelOrders(state: GameState, faction: number): PendingPropertyAssetOrder[] {
  const completed: PendingPropertyAssetOrder[] = [];
  for (const order of [...(state.pendingAssetOrders ?? [])]) {
    if (order.faction !== faction) continue;
    const city = state.cities.find((candidate) => candidate.id === order.cityId && candidate.owner === faction);
    const asset = order.kind === 'expand'
      ? state.assets.find((candidate) => candidate.id === order.assetId && candidate.units > 0 && candidate.cityId === order.cityId)
      : undefined;
    const openingAlreadyExists = order.kind === 'open' && state.assets.some((candidate) =>
      candidate.cityId === order.cityId && candidate.hexId === order.hexId && candidate.sector === order.sector && candidate.units > 0
    );
    if (!city || (order.kind === 'expand' && !asset) || openingAlreadyExists) {
      cancelPendingAssetSteelOrder(state, order.id, 'Ожидающее строительство стало недействительным');
      continue;
    }
    if (order.localSteel + order.deliveredSteel + 1e-6 < order.requiredSteel) continue;

    const buyerOwner = order.ownerKey ?? order.owner;
    const payer = buyerOwner === 'state'
      ? { kind: 'state' as const, faction: order.faction }
      : getOwnerWallet(city, buyerOwner);
    if (!payer) {
      cancelPendingAssetSteelOrder(state, order.id, 'Не найден кошелёк владельца');
      continue;
    }
    const procurementCents = order.procurementCents ?? 0;
    const paidSources: Array<{ wallet: WalletRef; cents: number }> = [];
    let procurementPaid = 0;
    if (order.steelSources && order.steelSources.length > 0) {
      for (const source of order.steelSources) {
        const donorCity = state.cities.find((c) => c.id === source.cityId);
        const sellerWallet = donorCity
          ? getOwnerRevenueWallet(donorCity, source.ownerKey)
          : { kind: 'state' as const, faction: order.faction };
        const cents = calcCostCents(toStockUnits(source.amount), source.unitPriceCents);
        if (!sellerWallet || cents <= 0) continue;
        const paid = paySettlement(
          state,
          payer,
          sellerWallet,
          cents,
          `asset_steel_procurement:${order.id}:${source.ownerKey}`,
          state.lastTransferLedger
        );
        procurementPaid += paid;
        if (paid > 0) paidSources.push({ wallet: sellerWallet, cents: paid });
        if (paid < cents) break;
      }
    } else if (procurementCents > 0) {
      const paid = paySettlement(
        state,
        payer,
        { kind: 'state', faction: order.faction },
        procurementCents,
        'asset_steel_procurement',
        state.lastTransferLedger
      );
      procurementPaid = paid;
      if (paid > 0) paidSources.push({ wallet: { kind: 'state', faction: order.faction }, cents: paid });
    }
    const paidCents = paySettlement(
      state,
      payer,
      { kind: 'classWallet', cityId: city.id, classKey: 'workers' },
      order.costCents,
      `${order.kind === 'open' ? 'open_asset' : 'expand_asset'}:${order.assetId ?? order.sector}`,
      state.lastTransferLedger
    );
    if (paidCents !== order.costCents || procurementPaid !== procurementCents) {
      if (paidCents > 0) {
        paySettlement(
          state,
          { kind: 'classWallet', cityId: city.id, classKey: 'workers' },
          payer,
          paidCents,
          'asset_order_rollback',
          state.lastTransferLedger
        );
      }
      for (const ps of paidSources) {
        paySettlement(state, ps.wallet, payer, ps.cents, 'asset_order_rollback', state.lastTransferLedger);
      }
      cancelPendingAssetSteelOrder(state, order.id, 'Не хватило средств к моменту доставки');
      continue;
    }
    order.paidCents = paidCents;

    if (!order.steelSources && order.deliveredSteel > 0) {
      // Legacy order: delivered steel was not deposited into warehouse yet.
      addWarehouseQty(city, 'steel', buyerOwner, toStockUnits(order.deliveredSteel));
    }
    if (order.kind === 'open') {
      const equity = makeEmptyEquity();
      equity[buyerOwner] = order.paidCents;
      createPropertyAsset(state, {
        cityId: city.id, hexId: order.hexId, sector: order.sector, units: order.units,
        hardCap: order.hardCap, equityCents: equity, cashCents: 0, resource: order.resource,
      });
      state.log.push(`Сталь доставлена: открыт актив ${order.sector} в городе ${city.name}.`);
    } else if (asset) {
      const cap = getAssetHardCap(asset);
      const room = Math.max(0, cap - asset.units);
      const added = Math.min(order.units, room);
      asset.equityCents[buyerOwner] += order.paidCents;
      asset.units += added;
      if (added > 0) asset.lastExpandedTurn = state.turn ?? 1;
      state.log.push(`Сталь доставлена: актив ${asset.id} расширен на ${added} ед.`);
    }
    completed.push(order);
    state.pendingAssetOrders = (state.pendingAssetOrders ?? []).filter((candidate) => candidate.id !== order.id);
  }
  return completed;
}

// --- Staged Asset Constructions (private AI + player orders; zero escrow, cumulative cents) ---

export function cumConstructionCreditsForBps(totalCents: number, bps: number): number {
  const total = Math.max(0, Math.trunc(totalCents));
  const clamped = Math.max(0, Math.min(ASSET_CONSTRUCTION_PROGRESS_BPS, Math.trunc(bps)));
  if (clamped >= ASSET_CONSTRUCTION_PROGRESS_BPS) return total;
  return Math.floor((total * clamped) / ASSET_CONSTRUCTION_PROGRESS_BPS);
}

/** Ceil ensures no labor progress is ever paid ahead of its required physical materials. */
export function cumConstructionMaterialForBps(requiredUnits: number, bps: number): number {
  const total = Math.max(0, Math.trunc(requiredUnits));
  const clamped = Math.max(0, Math.min(ASSET_CONSTRUCTION_PROGRESS_BPS, Math.trunc(bps)));
  if (total <= 0) return 0;
  if (clamped >= ASSET_CONSTRUCTION_PROGRESS_BPS) return total;
  return Math.ceil((total * clamped) / ASSET_CONSTRUCTION_PROGRESS_BPS);
}

/**
 * True when the city already has an active or auto-paused asset of `sector`
 * that is stalled (zero last output or last input coverage below 50%).
 * Prevents opening duplicate sectors when an existing one cannot operate.
 */
export function hasStalledDuplicateSectorAsset(
  state: Pick<GameState, 'assets'> & Partial<Pick<GameState, 'cities' | 'tiles' | 'width' | 'height'>>,
  cityId: string,
  sector: AssetSector,
  opts?: { city?: City }
): boolean {
  const fullState = state as Partial<GameState>;
  const city = opts?.city ?? fullState.cities?.find((c) => c.id === cityId);
  const canEvaluatePrices = Boolean(
    city && Array.isArray(fullState.tiles) && fullState.width !== undefined && fullState.height !== undefined
  );
  return (state.assets ?? []).some((a) => {
    if (a.cityId !== cityId || a.sector !== sector || a.units <= 0) return false;
    const activeOrAutoPaused = !a.paused || Boolean(a.autoPaused);
    if (!activeOrAutoPaused) return false;
    if (
      canEvaluatePrices &&
      city &&
      a.paused &&
      a.autoPaused &&
      a.autoPausedReason === 'loss' &&
      (a.autoResumeReadyTurns ?? 0) >= ASSET_AUTO_RESUME_READY_TURNS &&
      isAssetProfitableAtCurrentPricesNow(fullState as GameState, city, a)
    ) {
      // Only unblock duplicate capacity once the loss-paused asset has actually completed
      // its auto-resume hysteresis turns and is ready to restart.
      return false;
    }
    const zeroOutput = a.lastOutput !== undefined && a.lastOutput <= 0.05;
    const lowInput = a.lastInputRatio !== undefined && a.lastInputRatio < 0.5;
    return zeroOutput || lowInput;
  });
}

/** True when the city already has an unfinished open construction or one that completed this turn for `sector`. */
export function hasActiveOrJustCompletedOpenConstruction(
  state: Pick<GameState, 'assetConstructions' | 'assets' | 'turn'>,
  cityId: string,
  sector: AssetSector
): boolean {
  if (
    (state.assetConstructions ?? []).some(
      (c) => c.cityId === cityId && c.kind === 'open' && c.sector === sector
    )
  ) {
    return true;
  }
  const curTurn = state.turn ?? 1;
  return (state.assets ?? []).some(
    (a) =>
      a.cityId === cityId &&
      a.sector === sector &&
      a.units > 0 &&
      a.stagedOpenCompletedTurn === curTurn
  );
}

/** Find any unfinished construction (active, frozen, or paused) or pending legacy steel order for the target. */
export function findUnfinishedConstructionForTarget(
  state: Pick<GameState, 'assetConstructions' | 'pendingAssetOrders'>,
  cityId: string,
  kind: AssetConstructionKind,
  opts: { assetId?: string; hexId?: string | null; sector?: AssetSector }
): AssetConstruction | PendingPropertyAssetOrder | undefined {
  const staged = (state.assetConstructions ?? []).find((c) => {
    if (kind === 'expand' && opts.assetId) {
      return c.kind === 'expand' && c.assetId === opts.assetId;
    }
    return c.cityId === cityId && c.kind === 'open' && c.hexId === (opts.hexId ?? null) && c.sector === opts.sector;
  });
  if (staged) return staged;
  return (state.pendingAssetOrders ?? []).find((o) => {
    if (kind === 'expand' && opts.assetId) {
      return o.kind === 'expand' && o.assetId === opts.assetId;
    }
    return o.cityId === cityId && o.kind === 'open' && o.hexId === (opts.hexId ?? null) && o.sector === opts.sector;
  });
}

/** Active private AI constructions count toward the per-city cap (includes non-state pendingAssetOrders; excludes player orders & frozen). */
export function countActivePrivateConstructions(
  state: Pick<GameState, 'assetConstructions' | 'pendingAssetOrders'>,
  cityId: string
): number {
  let count = 0;
  for (const c of state.assetConstructions ?? []) {
    if (c.cityId === cityId && c.origin === 'private_ai' && c.status === 'active') count++;
  }
  for (const o of state.pendingAssetOrders ?? []) {
    if (o.cityId === cityId && (o.ownerKey ?? o.owner) !== 'state') count++;
  }
  return count;
}

export function summarizeCityPendingConstructions(
  state: Pick<GameState, 'assetConstructions' | 'pendingAssetOrders'>,
  cityId: string
): CityPendingConstructionsSummary {
  const out: CityPendingConstructionsSummary = {
    active: 0,
    frozen: 0,
    paused: 0,
    waitReasons: {},
  };
  for (const c of state.assetConstructions ?? []) {
    if (c.cityId !== cityId) continue;
    if (c.status === 'active') out.active++;
    else if (c.status === 'frozen') out.frozen++;
    else if (c.status === 'paused') out.paused++;
    if (c.waitReason) {
      out.waitReasons[c.waitReason] = (out.waitReasons[c.waitReason] ?? 0) + 1;
    }
  }
  for (const o of state.pendingAssetOrders ?? []) {
    if (o.cityId !== cityId) continue;
    out.active++;
    out.waitReasons.in_transit = (out.waitReasons.in_transit ?? 0) + 1;
  }
  return out;
}

export function createAssetConstruction(
  state: GameState,
  params: {
    cityId: string;
    faction: number;
    origin: 'private_ai' | 'player';
    kind: AssetConstructionKind;
    sector: AssetSector;
    hexId: string | null;
    x: number;
    y: number;
    resource?: RawResourceType;
    hardCap: number | null;
    assetId?: string;
    targetUnits: number;
    baseUnits: number;
    reserveRatio: number;
    owner: OwnerKey;
    totalCreditsCents: number;
    requiredSteelUnits: number;
    requiredHitechUnits: number;
    hasCoInvestors?: boolean;
    roadPlan?: AssetConstruction['roadPlan'];
  }
): AssetConstruction {
  if (!state.assetConstructions) state.assetConstructions = [];
  let seq = Math.max(1, state.nextAssetConstructionId ?? 1);
  const existingIds = new Set(state.assetConstructions.map((c) => c.id));
  let id = `ac-${state.turn ?? 1}-${seq}`;
  while (existingIds.has(id)) {
    seq++;
    id = `ac-${state.turn ?? 1}-${seq}`;
  }
  state.nextAssetConstructionId = seq + 1;
  const construction: AssetConstruction = {
    id,
    cityId: params.cityId,
    faction: params.faction,
    origin: params.origin,
    kind: params.kind,
    sector: params.sector,
    hexId: params.hexId,
    x: params.x,
    y: params.y,
    resource: params.resource,
    hardCap: params.hardCap,
    assetId: params.assetId,
    targetUnits: Math.max(1, Math.trunc(params.targetUnits)),
    baseUnits: Math.max(0, Math.trunc(params.baseUnits)),
    reserveRatio: params.reserveRatio,
    owner: params.owner,
    progressBps: 0,
    totalCreditsCents: Math.max(0, Math.trunc(params.totalCreditsCents)),
    paidCreditsCents: 0,
    requiredSteelUnits: Math.max(0, Math.trunc(params.requiredSteelUnits)),
    consumedSteelUnits: 0,
    inTransitSteelUnits: 0,
    bufferedSteelUnits: 0,
    requiredHitechUnits: Math.max(0, Math.trunc(params.requiredHitechUnits)),
    consumedHitechUnits: 0,
    contributionsCents: makeEmptyEquity(),
    paidMaterialCents: 0,
    status: 'active',
    waitReason: null,
    createdTurn: state.turn ?? 1,
    lastProgressTurn: state.turn ?? 1,
    stalledTurns: 0,
    frozenTurns: 0,
    downPaymentDone: false,
    seq,
    hasCoInvestors: params.hasCoInvestors,
    roadPlan: params.roadPlan,
  };
  state.assetConstructions.push(construction);
  return construction;
}

/** Cancel any unfinished constructions targeting `assetId` WITHOUT refund (no escrow exists). */
export function cancelAssetConstructionsForAsset(
  state: GameState,
  assetId: string,
  reason = 'Стройка отменена',
  originFilter?: 'private_ai' | 'player'
): number {
  if (!state.assetConstructions?.length) return 0;
  const shouldCancel = (c: AssetConstruction) =>
    c.kind === 'expand' &&
    c.assetId === assetId &&
    (!originFilter || c.origin === originFilter);
  const removed = state.assetConstructions.filter(shouldCancel);
  if (removed.length === 0) return 0;
  state.assetConstructions = state.assetConstructions.filter((c) => !shouldCancel(c));
  for (const c of removed) {
    state.log.push(`${reason}: ${c.sector} (${c.assetId}), прогресс ${Math.round(c.progressBps / 100)}% без возврата.`);
  }
  return removed.length;
}

/** On city capture, pause previous owner's player orders so the conqueror never inherits foreign funds/shares. */
export function handleCityCaptureAssetConstructions(
  state: GameState,
  cityId: string,
  previousOwner: number,
  newOwner: number
): number {
  if (!state.assetConstructions?.length || previousOwner === newOwner) return 0;
  let paused = 0;
  for (const c of state.assetConstructions) {
    if (c.cityId !== cityId) continue;
    if (c.origin === 'player' && c.faction === previousOwner) {
      c.status = 'paused';
      c.waitReason = 'captured';
      paused++;
    }
  }
  return paused;
}

/** Toggle pause/resume on a player asset construction owned by `faction`. */
export function togglePauseAssetConstruction(
  state: GameState,
  constructionId: string,
  faction: number
): { ok: boolean; reason?: string; status?: AssetConstruction['status'] } {
  const c = (state.assetConstructions ?? []).find((item) => item.id === constructionId);
  if (!c) return { ok: false, reason: 'Стройка не найдена' };
  if (c.origin !== 'player' || c.faction !== faction) {
    return { ok: false, reason: 'Нет прав на управление этой стройкой' };
  }
  const city = state.cities.find((item) => item.id === c.cityId);
  if (!city || city.owner !== faction) {
    return { ok: false, reason: 'Город не принадлежит вашей фракции' };
  }
  if (c.status === 'paused') {
    c.status = 'active';
    c.waitReason = null;
  } else {
    c.status = 'paused';
    c.waitReason = 'paused';
  }
  return { ok: true, status: c.status };
}

/** Cancel a player asset construction WITHOUT refund (no escrow exists). */
export function cancelAssetConstruction(
  state: GameState,
  constructionId: string,
  faction: number
): { ok: boolean; reason?: string } {
  const c = (state.assetConstructions ?? []).find((item) => item.id === constructionId);
  if (!c) return { ok: false, reason: 'Стройка не найдена' };
  if (c.origin !== 'player' || c.faction !== faction) {
    return { ok: false, reason: 'Нет прав на отмену этой стройки' };
  }
  const city = state.cities.find((item) => item.id === c.cityId);
  if (!city || city.owner !== faction) {
    return { ok: false, reason: 'Город не принадлежит вашей фракции' };
  }
  state.assetConstructions = (state.assetConstructions ?? []).filter((item) => item.id !== constructionId);
  state.log.push(`Заказ на стройку отменён без возврата: ${c.sector} (${c.assetId ?? c.cityId}), прогресс ${Math.round(c.progressBps / 100)}%.`);
  return { ok: true };
}

interface AdvanceConstructionResult {
  progressed: boolean;
  completed: boolean;
  deltaBps: number;
  paidCreditsCents: number;
  paidMaterialCents: number;
  dispatchedRemoteSteelUnits: number;
  waitReason: AssetConstructionWaitReason;
  /** Dry-run only: exact external (payer wallet/investPool) cents needed to reach the planned bps this turn. */
  plannedRequiredCents?: number;
  asset?: PropertyAsset;
}

/** Deduct `spentCents` from an asset's investmentBuffer and return non-legacy owner credits to add to equity at completion. */
function debitAssetBufferContributions(
  asset: PropertyAsset,
  city: City,
  liveOwners: readonly OwnerKey[],
  spentCents: number
): EquityMap {
  const out = makeEmptyEquity();
  const amt = Math.max(0, Math.trunc(spentCents));
  if (amt <= 0) return out;
  const preByOwner = ensureAssetBufferByOwner(asset, city, liveOwners);
  const split = splitEquityCentsForCity(city, amt, preByOwner, liveOwners, {
    excludeState: city.owner < 0,
  });
  const nextByOwner: EquityMap = { ...preByOwner };
  for (const k of OWNER_STOCK_ORDER) {
    const take = Math.min(Math.max(0, nextByOwner[k] ?? 0), Math.max(0, split[k] ?? 0));
    nextByOwner[k] = Math.max(0, (nextByOwner[k] ?? 0) - take);
    out[k] = take;
  }
  let rem = amt - totalEquityCents(out);
  if (rem > 0) {
    for (const k of OWNER_STOCK_ORDER) {
      if (rem <= 0) break;
      const room = Math.max(0, nextByOwner[k] ?? 0);
      const take = Math.min(room, rem);
      if (take <= 0) continue;
      nextByOwner[k] -= take;
      out[k] += take;
      rem -= take;
    }
  }
  asset.investmentBufferByOwnerCents = nextByOwner;
  if (asset.legacyBufferAlreadyInEquityCents) {
    const leg = normalizeEquityMap(asset.legacyBufferAlreadyInEquityCents);
    let any = false;
    for (const k of OWNER_STOCK_ORDER) {
      const absorbed = Math.min(leg[k], out[k]);
      leg[k] -= absorbed;
      out[k] -= absorbed;
      if (leg[k] > 0) any = true;
    }
    asset.legacyBufferAlreadyInEquityCents = any ? leg : undefined;
  }
  ensureAssetBufferByOwner(asset, city, liveOwners);
  return out;
}

/**
 * Advance a staged construction by the largest affordable cumulative basis-point step.
 * - Zero escrow: wages go directly to builder wallets, materials are consumed/dispatched and paid immediately.
 * - Expand spends accumulated `asset.investmentBufferCents` FIRST.
 * - Never advances labor progress ahead of on-site materials (`cumConstructionMaterialForBps` uses ceil).
 * - If local steel is insufficient, dispatches available remote surplus via `findAssetSteelDonors` + `dispatchCargoShipment`.
 * - Exact integer-cent accounting (`lastMoneyDriftCents === 0`).
 */
export function advanceAssetConstruction(
  state: GameState,
  c: AssetConstruction,
  opts?: {
    ledger?: MoneyTransferRecord[];
    freshOutput?: FreshOutputRegistry;
    maxBudgetCents?: number;
    reserveFloorCents?: number;
    criticalStateSteelReserveUnits?: number;
    requireMinFirstInstallment?: boolean;
    allowRemoteSteel?: boolean;
    wageReasonPrefix?: string;
    materialReasonPrefix?: string;
    summary?: CityTurnSummary;
    dryRun?: boolean;
    /** Dry-run/planning: treat maxBudgetCents as available even if payer wallet is not funded yet. */
    ignorePayerWalletBalance?: boolean;
  }
): AdvanceConstructionResult {
  const zero: AdvanceConstructionResult = {
    progressed: false,
    completed: false,
    deltaBps: 0,
    paidCreditsCents: 0,
    paidMaterialCents: 0,
    dispatchedRemoteSteelUnits: 0,
    waitReason: c.waitReason,
  };
  if (c.status !== 'active') return zero;
  const city = state.cities.find((item) => item.id === c.cityId);
  if (!city) return zero;
  if (c.origin === 'player' && city.owner !== c.faction) {
    c.status = 'paused';
    c.waitReason = 'captured';
    return { ...zero, waitReason: 'captured' };
  }
  let asset: PropertyAsset | undefined;
  if (c.kind === 'expand') {
    asset = state.assets.find((item) => item.id === c.assetId && item.units > 0 && item.cityId === city.id);
    if (!asset) {
      cancelAssetConstructionsForAsset(state, c.assetId ?? '', 'Стройка отменена: объект закрыт');
      return zero;
    }
  }
  const payer = getOwnerWallet(city, c.owner);
  if (!payer) return zero;

  const isPlayerOrder = c.origin === 'player';
  // A manual player order owned by the state consumes the state's own public steel down to 0.
  // The state steel reserve protects public stock from private buyers, villages and police,
  // not from the state itself when the player explicitly ordered construction.
  const isPlayerStateOrder = isPlayerOrder && c.owner === 'state';
  const ledger = opts?.ledger ?? state.lastTransferLedger;
  const curTurn = state.turn ?? 1;
  const operatingSteelReserveUnits =
    c.origin === 'private_ai' || c.owner !== 'state'
      ? computeOperatingSteelNeedUnits(state, city)
      : 0;
  const access: MaterialAccessOptions = {
    enforceStateSaleFlag: c.owner !== 'state',
    allowStateSurplusAboveReserve: true,
    privateKeysFirst: c.owner !== 'state',
    criticalStateSteelReserveUnits: isPlayerStateOrder
      ? 0
      : Math.max(0, Math.trunc(opts?.criticalStateSteelReserveUnits ?? 0)),
    preservePrivateSteel: c.owner !== 'state' && STEEL_CHAIN_SECTORS.has(c.sector),
    operatingSteelReserveUnits,
  };

  const reserveFloor = Math.max(0, Math.trunc(opts?.reserveFloorCents ?? 0));
  const payerAvailRaw = opts?.ignorePayerWalletBalance
    ? Math.max(0, Math.trunc(opts?.maxBudgetCents ?? 0))
    : Math.max(0, getWalletBalanceCents(state, payer) - reserveFloor);
  const payerBudgetCap =
    opts?.maxBudgetCents !== undefined
      ? Math.min(payerAvailRaw, Math.max(0, Math.trunc(opts.maxBudgetCents)))
      : payerAvailRaw;

  const bufRef: WalletRef | null = asset ? { kind: 'assetBuffer', assetId: asset.id } : null;
  const bufferAvail = bufRef ? Math.max(0, getWalletBalanceCents(state, bufRef)) : 0;

  const getLocalAvailUnits = (resource: PhysicalResourceKey): number => {
    let total = 0;
    for (const key of getMaterialWarehouseKeysForResource(city, c.owner, resource, state, access)) {
      total += getMaterialKeyAvailUnits(city, c.owner, key, resource, state, access);
    }
    return total;
  };
  const localSteelAvail = getLocalAvailUnits('steel');
  const localHitechAvail = getLocalAvailUnits('hitech');
  const onSiteSteelAvail = Math.max(0, c.bufferedSteelUnits ?? 0) + localSteelAvail;

  const planLocalForAmount = (
    resource: PhysicalResourceKey,
    needUnits: number,
    effectivePayer: WalletRef | null
  ): {
    slices: Array<{ resource: PhysicalResourceKey; ownerKey: OwnerKey; units: number; priceCents: number; costCents: number; internal: boolean }>;
    costCents: number;
    missing: number;
  } => {
    if (needUnits <= 0) return { slices: [], costCents: 0, missing: 0 };
    const slices: Array<{ resource: PhysicalResourceKey; ownerKey: OwnerKey; units: number; priceCents: number; costCents: number; internal: boolean }> = [];
    let rem = needUnits;
    const priceCents = getCityMarketPriceCents(city, resource);
    for (const key of getMaterialWarehouseKeysForResource(city, c.owner, resource, state, access)) {
      if (rem <= 0) break;
      const avail = getMaterialKeyAvailUnits(city, c.owner, key, resource, state, access);
      const take = Math.min(avail, rem);
      if (take <= 0) continue;
      const revenue = getOwnerRevenueWallet(city, key);
      const internal =
        effectivePayer != null &&
        revenue != null &&
        walletRefKey(effectivePayer) === walletRefKey(revenue) &&
        getFreshClaimTotal(opts?.freshOutput, resource, key) === 0;
      const costCents = calcCostCents(take, priceCents);
      slices.push({ resource, ownerKey: key, units: take, priceCents, costCents, internal });
      rem -= take;
    }
    const costCents = slices.reduce((s, sl) => s + (sl.internal ? 0 : sl.costCents), 0);
    return { slices, costCents, missing: rem };
  };

  // Evaluate whether target progress `bps` is achievable with on-site materials & available budget.
  // Mirrors exact slice-level wallet selection used in consumeResourceSlices below.
  const canReachBps = (bps: number, ignoreSteelAvailability = false): boolean => {
    const needCredits = Math.max(0, cumConstructionCreditsForBps(c.totalCreditsCents, bps) - c.paidCreditsCents);
    const needSteel = Math.max(0, cumConstructionMaterialForBps(c.requiredSteelUnits, bps) - c.consumedSteelUnits);
    const needHitech = Math.max(0, cumConstructionMaterialForBps(c.requiredHitechUnits, bps) - c.consumedHitechUnits);
    if (!ignoreSteelAvailability && needSteel > onSiteSteelAvail) return false;
    if (needHitech > localHitechAvail) return false;
    const bufferedUse = Math.min(c.bufferedSteelUnits ?? 0, needSteel);
    const localSteelNeed = needSteel - bufferedUse;
    const bufForCredits = Math.min(bufferAvail, needCredits);
    let remBuf = bufferAvail - bufForCredits;
    const walletForCredits = needCredits - bufForCredits;
    if (walletForCredits > payerBudgetCap) return false;
    let remPayer = payerBudgetCap - walletForCredits;
    const steelPlanPayer = planLocalForAmount('steel', localSteelNeed, payer);
    const hitechPlanPayer = planLocalForAmount('hitech', needHitech, payer);
    if ((!ignoreSteelAvailability && steelPlanPayer.missing > 0) || hitechPlanPayer.missing > 0) return false;
    const allSlices = [...steelPlanPayer.slices, ...hitechPlanPayer.slices];
    // When steel scarcity is ignored, still require budget coverage for missing steel at market price.
    if (ignoreSteelAvailability && steelPlanPayer.missing > 0) {
      const priceCents = getCityMarketPriceCents(city, 'steel');
      allSlices.push({
        resource: 'steel',
        ownerKey: c.owner,
        units: steelPlanPayer.missing,
        priceCents,
        costCents: calcCostCents(steelPlanPayer.missing, priceCents),
        internal: false,
      });
    }
    for (const sl of allSlices) {
      if (sl.internal || sl.costCents <= 0) continue;
      if (bufRef && asset && remBuf >= sl.costCents && (remPayer < sl.costCents || bufForCredits > 0)) {
        remBuf -= sl.costCents;
      } else if (remPayer >= sl.costCents) {
        remPayer -= sl.costCents;
      } else if (bufRef && asset && remBuf >= sl.costCents) {
        remBuf -= sl.costCents;
      } else {
        return false;
      }
    }
    return true;
  };

  const findMaxReachableBps = (ignoreSteelAvailability: boolean): number => {
    let best = c.progressBps;
    if (c.progressBps < ASSET_CONSTRUCTION_PROGRESS_BPS) {
      let lo = c.progressBps + 1;
      let hi = ASSET_CONSTRUCTION_PROGRESS_BPS;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (canReachBps(mid, ignoreSteelAvailability)) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
    }
    return best;
  };

  const bestBps = findMaxReachableBps(false);
  // Progress that budget and non-steel materials could support this turn (steel scarcity excluded).
  const budgetHitechReachableBps = opts?.summary ? findMaxReachableBps(true) : bestBps;

  const deltaBps = bestBps - c.progressBps;
  const requiresMinFirstInstallment = !c.downPaymentDone && Boolean(opts?.requireMinFirstInstallment);
  const minDelta = requiresMinFirstInstallment
    ? PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS
    : 1;
  const canCommitOnSite = deltaBps >= minDelta;

  if (opts?.dryRun) {
    let plannedRequiredCents = 0;
    if (canCommitOnSite) {
      const needCredits = Math.max(0, cumConstructionCreditsForBps(c.totalCreditsCents, bestBps) - c.paidCreditsCents);
      const needSteel = Math.max(0, cumConstructionMaterialForBps(c.requiredSteelUnits, bestBps) - c.consumedSteelUnits);
      const needHitech = Math.max(0, cumConstructionMaterialForBps(c.requiredHitechUnits, bestBps) - c.consumedHitechUnits);
      const bufferedUse = Math.min(c.bufferedSteelUnits ?? 0, needSteel);
      const localSteelNeed = needSteel - bufferedUse;
      const steelPlan = planLocalForAmount('steel', localSteelNeed, payer);
      const hitechPlan = planLocalForAmount('hitech', needHitech, payer);
      const bufForCredits = Math.min(bufferAvail, needCredits);
      const walletForCredits = Math.max(0, needCredits - bufForCredits);
      let remBuf = Math.max(0, bufferAvail - bufForCredits);
      let remPayer = Math.max(0, payerBudgetCap - walletForCredits);
      let planned = walletForCredits;
      for (const sl of [...steelPlan.slices, ...hitechPlan.slices]) {
        if (sl.internal || sl.costCents <= 0) continue;
        if (bufRef && asset && remBuf >= sl.costCents && (remPayer < sl.costCents || bufForCredits > 0)) {
          remBuf -= sl.costCents;
        } else if (remPayer >= sl.costCents) {
          remPayer -= sl.costCents;
          planned += sl.costCents;
        } else if (bufRef && asset && remBuf >= sl.costCents) {
          remBuf -= sl.costCents;
        }
      }
      plannedRequiredCents = Math.max(0, planned);
    }
    return {
      progressed: canCommitOnSite,
      completed: canCommitOnSite && bestBps >= ASSET_CONSTRUCTION_PROGRESS_BPS,
      deltaBps: canCommitOnSite ? deltaBps : 0,
      paidCreditsCents: 0,
      paidMaterialCents: 0,
      dispatchedRemoteSteelUnits: 0,
      waitReason: canCommitOnSite ? null : 'budget',
      plannedRequiredCents,
    };
  }

  let paidCreditsTotal = 0;
  let paidMaterialsTotal = 0;
  let payerCreditsSpent = 0;
  let payerMaterialsSpent = 0;
  let dispatchedRemoteSteelUnits = 0;

  if (canCommitOnSite && bestBps > c.progressBps) {
    const needCredits = Math.max(0, cumConstructionCreditsForBps(c.totalCreditsCents, bestBps) - c.paidCreditsCents);
    const needSteel = Math.max(0, cumConstructionMaterialForBps(c.requiredSteelUnits, bestBps) - c.consumedSteelUnits);
    const needHitech = Math.max(0, cumConstructionMaterialForBps(c.requiredHitechUnits, bestBps) - c.consumedHitechUnits);
    const bufferedUse = Math.min(c.bufferedSteelUnits ?? 0, needSteel);
    const localSteelNeed = needSteel - bufferedUse;
    const liveOwners = getLiveOwnerKeys(city, { includeState: city.owner >= 0, state });

    const wageTag =
      opts?.wageReasonPrefix ??
      (c.kind === 'open' ? `staged_open:${c.sector}:${c.owner}` : `staged_expand:${c.assetId}:${c.owner}`);
    const matTag =
      opts?.materialReasonPrefix ??
      (c.kind === 'open' ? `construction_material:${c.sector}` : `construction_material:${c.assetId}`);

    let bufCreditsSpent = 0;
    if (needCredits > 0) {
      if (bufRef && asset && bufferAvail > 0) {
        const takeBuf = Math.min(bufferAvail, needCredits);
        const bufBefore = getWalletBalanceCents(state, bufRef);
        const bufRes = transferBuilderWages(state, city, bufRef, takeBuf, wageTag, {
          capToAvailable: true,
          ledger,
        });
        bufCreditsSpent = Math.max(0, bufBefore - getWalletBalanceCents(state, bufRef));
        if (bufCreditsSpent > 0) {
          const bufContrib = debitAssetBufferContributions(asset, city, liveOwners, bufCreditsSpent);
          for (const k of OWNER_STOCK_ORDER) {
            c.contributionsCents[k] = (c.contributionsCents[k] ?? 0) + bufContrib[k];
          }
        }
        paidCreditsTotal += bufRes.paidCents;
      }
      const remCredits = Math.max(0, needCredits - paidCreditsTotal);
      if (remCredits > 0) {
        const wRes = transferBuilderWages(state, city, payer, remCredits, wageTag, {
          capToAvailable: true,
          ledger,
        });
        payerCreditsSpent = wRes.paidCents;
        c.contributionsCents[c.owner] = (c.contributionsCents[c.owner] ?? 0) + payerCreditsSpent;
        paidCreditsTotal += payerCreditsSpent;
      }
    }

    // Consume buffered remote steel (already paid when dispatched).
    if (bufferedUse > 0) {
      c.bufferedSteelUnits = Math.max(0, (c.bufferedSteelUnits ?? 0) - bufferedUse);
    }

    // Consume local materials using buffer first if needed, otherwise payer wallet.
    let consumedLocalSteel = 0;
    let consumedLocalHitech = 0;
    let matBudgetPayerLeft = Math.max(0, payerBudgetCap - payerCreditsSpent);
    const consumeResourceSlices = (resource: PhysicalResourceKey, needUnits: number): number => {
      if (needUnits <= 0) return 0;
      let rem = needUnits;
      const priceCents = getCityMarketPriceCents(city, resource);
      for (const key of getMaterialWarehouseKeysForResource(city, c.owner, resource, state, access)) {
        if (rem <= 0) break;
        const avail = getMaterialKeyAvailUnits(city, c.owner, key, resource, state, access);
        const take = Math.min(avail, rem);
        if (take <= 0) continue;
        const sliceCost = calcCostCents(take, priceCents);
        const revenue = getOwnerRevenueWallet(city, key);
        const payerIsInternal =
          revenue != null &&
          walletRefKey(payer) === walletRefKey(revenue) &&
          getFreshClaimTotal(opts?.freshOutput, resource, key) === 0;
        const curBuf = bufRef ? Math.max(0, getWalletBalanceCents(state, bufRef)) : 0;
        const useBuf =
          !payerIsInternal &&
          bufRef &&
          asset &&
          curBuf >= sliceCost &&
          (matBudgetPayerLeft < sliceCost || bufCreditsSpent > 0);
        const buyerRef = useBuf ? bufRef! : payer;
        const bufBefore = useBuf ? curBuf : 0;
        const trade = tradeStockAtomic(state, {
          cityId: city.id,
          resource,
          qtyUnitsFixed: take,
          sellerKey: key,
          buyerWallet: buyerRef,
          consume: true,
          unitPriceCents: priceCents,
          reason: `${matTag}:${resource}`,
          ledger,
          freshOutput: opts?.freshOutput,
        });
        if (trade.movedUnits > 0) {
          rem -= trade.movedUnits;
          if (!trade.internal && trade.costCents > 0) {
            paidMaterialsTotal += trade.costCents;
            if (useBuf && asset) {
              const spent = Math.max(0, bufBefore - getWalletBalanceCents(state, bufRef!));
              const contrib = debitAssetBufferContributions(asset, city, liveOwners, spent);
              for (const k of OWNER_STOCK_ORDER) {
                c.contributionsCents[k] = (c.contributionsCents[k] ?? 0) + contrib[k];
              }
            } else {
              payerMaterialsSpent += trade.costCents;
              matBudgetPayerLeft = Math.max(0, matBudgetPayerLeft - trade.costCents);
              c.contributionsCents[c.owner] = (c.contributionsCents[c.owner] ?? 0) + trade.costCents;
            }
          }
        }
      }
      return needUnits - rem;
    };

    consumedLocalSteel = consumeResourceSlices('steel', localSteelNeed);
    consumedLocalHitech = consumeResourceSlices('hitech', needHitech);
    if (consumedLocalSteel + bufferedUse > 0) {
      recordCitySteelBuildConsumption(city, fromStockUnits(consumedLocalSteel + bufferedUse), c.sector);
    }
    if (opts?.summary) {
      const consBucket = c.owner === 'state' ? opts.summary.publicConsumed : opts.summary.privateConsumed;
      const consSteelDisp = fromStockUnits(consumedLocalSteel);
      if (consSteelDisp > 0) {
        opts.summary.consumed.steel = (opts.summary.consumed.steel ?? 0) + consSteelDisp;
        consBucket.steel = (consBucket.steel ?? 0) + consSteelDisp;
      }
      const consHitechDisp = fromStockUnits(consumedLocalHitech);
      if (consHitechDisp > 0) {
        opts.summary.consumed.hitech = (opts.summary.consumed.hitech ?? 0) + consHitechDisp;
        consBucket.hitech = (consBucket.hitech ?? 0) + consHitechDisp;
      }
    }

    c.paidCreditsCents += paidCreditsTotal;
    c.paidMaterialCents += paidMaterialsTotal;
    c.consumedSteelUnits += bufferedUse + consumedLocalSteel;
    c.consumedHitechUnits += consumedLocalHitech;
    c.progressBps = bestBps;
    c.lastProgressTurn = curTurn;
    if (deltaBps >= PRIVATE_CONSTRUCTION_PROGRESS_RESET_BPS) {
      c.stalledTurns = 0;
    }
    c.downPaymentDone = true;
  }

  // Record unmet local construction steel demand so Step 7 pricing reacts to partial staged starts.
  // Only count steel demand that budget and other materials could actually support this turn;
  // if budget or hitech blocks progress, the full remaining steel requirement is not active demand.
  if (
    opts?.summary &&
    c.progressBps < ASSET_CONSTRUCTION_PROGRESS_BPS &&
    (c.downPaymentDone || isPlayerOrder)
  ) {
    const activeDemandBps = Math.max(bestBps, budgetHitechReachableBps);
    const activeSteelDemandUnits = cumConstructionMaterialForBps(c.requiredSteelUnits, activeDemandBps);
    const steelRemainingUnordered = Math.max(
      0,
      activeSteelDemandUnits - c.consumedSteelUnits - (c.bufferedSteelUnits ?? 0) - (c.inTransitSteelUnits ?? 0)
    );
    const localSteelLeftForDemand = getLocalAvailUnits('steel');
    const unmetLocalSteelUnits = Math.max(0, steelRemainingUnordered - localSteelLeftForDemand);
    if (unmetLocalSteelUnits > 0) {
      opts.summary.deficits.steel = (opts.summary.deficits.steel ?? 0) + fromStockUnits(unmetLocalSteelUnits);
    }
  }

  // If not yet complete and missing local steel, reuse findAssetSteelDonors + dispatchCargoShipment
  // to buy available remote surplus without touching donor city reserves (immediate payment, no escrow).
  const allowRemote = opts?.allowRemoteSteel !== false;
  if (
    allowRemote &&
    c.progressBps < ASSET_CONSTRUCTION_PROGRESS_BPS &&
    city.owner >= 0 &&
    (c.downPaymentDone || isPlayerOrder)
  ) {
    const steelStillUnordered = Math.max(
      0,
      c.requiredSteelUnits - c.consumedSteelUnits - (c.bufferedSteelUnits ?? 0) - (c.inTransitSteelUnits ?? 0)
    );
    const localSteelLeft = getLocalAvailUnits('steel');
    const remoteNeedUnits = Math.max(0, steelStillUnordered - localSteelLeft);
    const remainingBudgetForRemote = Math.max(
      0,
      payerBudgetCap - payerCreditsSpent - payerMaterialsSpent
    );
    if (remoteNeedUnits > 0 && remainingBudgetForRemote > 0) {
      const donors = findAssetSteelDonors(
        state,
        city,
        c.owner,
        c.x,
        c.y,
        fromStockUnits(remoteNeedUnits),
        c.owner !== 'state',
        { respectDonorStateReserve: true }
      );
      let remToOrder = remoteNeedUnits;
      let remBudget = remainingBudgetForRemote;
      for (const donor of donors) {
        if (remToOrder <= 0 || remBudget <= 0) break;
        const unitPrice = Math.max(0, donor.unitPriceCents);
        const maxAffordUnits =
          unitPrice > 0
            ? Math.min(donor.unitsFixed, maxAffordableStockUnits(remBudget, unitPrice))
            : donor.unitsFixed;
        const sendUnits = Math.min(remToOrder, donor.unitsFixed, maxAffordUnits);
        if (sendUnits <= 0) continue;
        const shipment = dispatchCargoShipment(state, {
          faction: c.faction,
          sector: c.owner === 'state' ? 'public' : 'private',
          sourceSector: donor.ownerKey === 'state' ? 'public' : 'private',
          purpose: 'construction',
          sourceCity: donor.city,
          targetCityId: city.id,
          targetX: c.x,
          targetY: c.y,
          targetProjectId: c.id,
          resource: 'steel',
          amount: fromStockUnits(sendUnits),
          routeInfo: donor.route,
          unitPriceCredits: fromCents(unitPrice),
          prepaidCredits: 0,
          sourceOwnerKey: donor.ownerKey,
          targetOwnerKey: c.owner,
          payerOwnerKey: c.owner,
        });
        if (!shipment) continue;
        const actualUnits = toStockUnits(shipment.amount);
        const priceCents = calcCostCents(actualUnits, unitPrice);
        const sellerWallet = getOwnerRevenueWallet(donor.city, donor.ownerKey);
        if (sellerWallet && priceCents > 0) {
          const paid = paySettlement(
            state,
            payer,
            sellerWallet,
            priceCents,
            `construction_material_remote:${c.id}:${donor.ownerKey}`,
            ledger
          );
          if (paid < priceCents) {
            // Rollback shipment if wallet ran short unexpectedly.
            refundAndCancelCargoShipment(state, shipment, donor.city);
            state.cargoShipments = (state.cargoShipments ?? []).filter((s) => s.id !== shipment.id);
            if (paid > 0) {
              paySettlement(state, sellerWallet, payer, paid, 'construction_material_remote_rollback', ledger);
            }
            break;
          }
          paidMaterialsTotal += paid;
          c.paidMaterialCents += paid;
          c.contributionsCents[c.owner] = (c.contributionsCents[c.owner] ?? 0) + paid;
          remBudget = Math.max(0, remBudget - paid);
        }
        c.inTransitSteelUnits = Math.max(0, (c.inTransitSteelUnits ?? 0) + actualUnits);
        dispatchedRemoteSteelUnits += actualUnits;
        remToOrder -= actualUnits;
      }
    }
  }

  // Completion check at 100% (10,000 bps).
  if (c.progressBps >= ASSET_CONSTRUCTION_PROGRESS_BPS) {
    let resultAsset: PropertyAsset | undefined;
    if (c.kind === 'open') {
      const equity = normalizeEquityMap(c.contributionsCents);
      if (totalEquityCents(equity) <= 0 && c.paidCreditsCents > 0) {
        equity[c.owner] = c.paidCreditsCents;
      }
      resultAsset = createPropertyAsset(state, {
        cityId: city.id,
        hexId: c.hexId,
        sector: c.sector,
        units: c.targetUnits,
        hardCap: c.hardCap,
        equityCents: equity,
        cashCents: 0,
        resource: c.resource,
        lastFundingSource: c.hasCoInvestors
          ? 'investPool:co-invest'
          : c.owner === 'state'
            ? 'treasury'
            : `investPool:${c.owner}`,
      });
      resultAsset.stagedOpenCompletedTurn = curTurn;
      if (c.sector === 'security_hq') {
        resultAsset.policeLoad = 0;
        resultAsset.policeLegacyMigrated = true;
      }
      state.log.push(`Стройка завершена: открыт актив ${c.sector} (${c.targetUnits} ед.) в ${city.name}.`);
    } else if (asset) {
      const cap = getAssetHardCap(asset);
      const added = Math.min(c.targetUnits, Math.max(0, cap - asset.units));
      for (const k of OWNER_STOCK_ORDER) {
        asset.equityCents[k] = (asset.equityCents[k] ?? 0) + Math.max(0, Math.trunc(c.contributionsCents[k] ?? 0));
      }
      asset.units += added;
      if (c.owner !== 'state' && added > 0) {
        asset.lastExpandedTurn = curTurn;
      }
      asset.lastFundingSource = c.hasCoInvestors
        ? 'investPool:co-invest'
        : c.owner === 'state'
          ? 'treasury'
          : `investPool:${c.owner}`;
      resultAsset = asset;
    }
    c.waitReason = null;
    state.assetConstructions = (state.assetConstructions ?? []).filter((item) => item.id !== c.id);
    return {
      progressed: canCommitOnSite,
      completed: true,
      deltaBps: canCommitOnSite ? deltaBps : 0,
      paidCreditsCents: paidCreditsTotal,
      paidMaterialCents: paidMaterialsTotal,
      dispatchedRemoteSteelUnits,
      waitReason: null,
      asset: resultAsset,
    };
  }

  // Classify wait reason when unfinished. While the minimum first installment is
  // still pending, material availability must be checked against that milestone
  // rather than a single basis point, otherwise a partially-stocked site is
  // misclassified as waiting for budget and cannot suspend co-invest churn.
  let waitReason: AssetConstructionWaitReason = 'budget';
  const nextMilestoneBps = Math.min(
    ASSET_CONSTRUCTION_PROGRESS_BPS,
    c.progressBps + (requiresMinFirstInstallment ? PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS : 1)
  );
  const nextNeedSteel = Math.max(
    0,
    cumConstructionMaterialForBps(c.requiredSteelUnits, nextMilestoneBps) -
      c.consumedSteelUnits
  );
  const nextNeedHitech = Math.max(
    0,
    cumConstructionMaterialForBps(c.requiredHitechUnits, nextMilestoneBps) -
      c.consumedHitechUnits
  );
  const coveredSteel = (c.bufferedSteelUnits ?? 0) + getLocalAvailUnits('steel');
  if (nextNeedHitech > getLocalAvailUnits('hitech')) {
    waitReason = 'hitech';
  } else if (nextNeedSteel > coveredSteel) {
    waitReason = (c.inTransitSteelUnits ?? 0) > 0 ? 'in_transit' : 'steel';
  } else if ((c.inTransitSteelUnits ?? 0) > 0 && dispatchedRemoteSteelUnits > 0) {
    waitReason = 'in_transit';
  }
  c.waitReason = waitReason;

  if (
    (!canCommitOnSite || deltaBps < PRIVATE_CONSTRUCTION_PROGRESS_RESET_BPS) &&
    dispatchedRemoteSteelUnits === 0
  ) {
    c.stalledTurns = (c.stalledTurns ?? 0) + 1;
  }

  return {
    progressed: canCommitOnSite,
    completed: false,
    deltaBps: canCommitOnSite ? deltaBps : 0,
    paidCreditsCents: paidCreditsTotal,
    paidMaterialCents: paidMaterialsTotal,
    dispatchedRemoteSteelUnits,
    waitReason,
  };
}

/**
 * Process all player staged asset construction orders for `faction` in strict creation (FIFO) order.
 * Called strictly AFTER city maintenance, wages, and economy turn so only leftover treasury is spent,
 * while respecting critical state steel reserves.
 */
export function advancePlayerAssetConstructions(
  state: GameState,
  faction: number,
  opts?: {
    cityId?: string;
    ledger?: MoneyTransferRecord[];
    summary?: CityTurnSummary;
    summariesByCityId?: Map<string, CityTurnSummary>;
  }
): { progressedCount: number; completedCount: number } {
  const list = [...(state.assetConstructions ?? [])]
    .filter(
      (c) =>
        c.origin === 'player' &&
        c.faction === faction &&
        (!opts?.cityId || c.cityId === opts.cityId)
    )
    .sort((a, b) => a.seq - b.seq);
  let progressedCount = 0;
  let completedCount = 0;
  for (const c of list) {
    const city = state.cities.find((item) => item.id === c.cityId);
    if (!city || city.owner !== faction) {
      if (c.status !== 'paused') {
        c.status = 'paused';
        c.waitReason = 'captured';
      }
      continue;
    }
    if (c.status !== 'active') continue;
    // Player state orders may spend own public steel down to 0; the reserve only guards
    // the state warehouse from private buyers/villages/police, not from the player's own order.
    const criticalUnits =
      c.owner === 'state' ? 0 : getStateMaterialReserveUnits(state, city, 'steel');
    const summary = opts?.summary ?? opts?.summariesByCityId?.get(city.id);
    const res = advanceAssetConstruction(state, c, {
      ledger: opts?.ledger ?? state.lastTransferLedger,
      criticalStateSteelReserveUnits: criticalUnits,
      allowRemoteSteel: true,
      requireMinFirstInstallment: false,
      summary,
    });
    if (res.progressed) progressedCount++;
    if (res.completed) completedCount++;
  }
  return { progressedCount, completedCount };
}

export interface SiteEvaluation {
  valid: boolean;
  reason?: string;
  siteMult: number;
  hardCap: number | null;
  reserveRatio: number;
  outputPerUnit: number;
  energyNeedPerUnit: number;
  distFromCity: number;
}

export function getTileByHexId(state: GameState, hexId: string | null): HexTile | undefined {
  if (!hexId) return undefined;
  const [xs, ys] = hexId.split(',');
  const x = Number(xs);
  const y = Number(ys);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return undefined;
  if (x < 0 || y < 0 || x >= state.width || y >= state.height) return undefined;
  return state.tiles[y * state.width + x];
}

export interface AssetSectorFlowToken {
  label: string;
  direction: 'in' | 'out';
  key: string;
}

/**
 * Single source of truth for UI flow display of every asset sector: derives tokens
 * directly from SECTOR_DEFS so new simulation outputs (e.g. recycler energy) appear
 * in UI automatically without hardcoded per-building strings.
 */
export function formatAssetSectorFlowTokens(sector: AssetSector): AssetSectorFlowToken[] {
  const def = SECTOR_DEFS[sector];
  const income: AssetSectorFlowToken[] = [];
  const expenses: AssetSectorFlowToken[] = [];
  const amount = (value: number) => value.toFixed(2).replace(/\.?0+$/, '');
  if (def.outputResource && def.outputPerUnit > 0) {
    income.push({
      key: `prod:${def.outputResource}`,
      direction: 'in',
      label: `${getPhysicalResourceShort(def.outputResource)} +${amount(def.outputPerUnit)}/ход`,
    });
  } else if (sector === 'recycler') {
    for (const rk of RECYCLER_PHYSICAL_KEYS) {
      const perUnit = RECYCLER_OUTPUT_PER_UNIT[rk];
      if (perUnit > 0) {
        income.push({
          key: `prod:${rk}`,
          direction: 'in',
          label: `${getPhysicalResourceShort(rk)} +${amount(perUnit)}/ход`,
        });
      }
    }
    if (RECYCLER_OUTPUT_PER_UNIT.credits > 0) {
      income.push({
        key: 'prod:credits',
        direction: 'in',
        label: `Кред +${amount(RECYCLER_OUTPUT_PER_UNIT.credits)}/ход`,
      });
    }
  } else if (def.outputPerUnit > 0) {
    income.push({ key: 'prod:ruins', direction: 'in', label: `Из руин +${amount(def.outputPerUnit)}/ход` });
  }
  if ((def.heatOutputPerUnit ?? 0) > 0) {
    income.push({ key: 'prod:heat', direction: 'in', label: `Тепло +${amount(def.heatOutputPerUnit ?? 0)}/ход` });
  }
  for (const [resource, value] of Object.entries(def.inputsPerUnit)) {
    if (value && value > 0) {
      expenses.push({
        key: `cons:${resource}`,
        direction: 'out',
        label: `${getPhysicalResourceShort(resource as PhysicalResourceKey)} −${amount(value)}/ход`,
      });
    }
  }
  if ((def.housingCapacityPerUnit ?? 0) > 0) {
    income.push({
      key: 'prod:housing',
      direction: 'in',
      label: `Жильё +${amount(def.housingCapacityPerUnit ?? 0)}/ед.`,
    });
  }
  if (def.energyProdPerUnit > 0) {
    income.push({ key: 'prod:energy', direction: 'in', label: `Энергия +${amount(def.energyProdPerUnit)}/ход` });
  }
  if (def.energyNeedPerUnit > 0) {
    expenses.push({ key: 'cons:energy', direction: 'out', label: `Энергия −${amount(def.energyNeedPerUnit)}/ход` });
  }
  return [...income, ...expenses];
}

export function formatAssetSectorFlow(sector: AssetSector): string {
  return (
    formatAssetSectorFlowTokens(sector)
      .map((token) => token.label)
      .join('   ') || 'Без материального выпуска'
  );
}

export function getCityAssets(state: GameState, cityId: string): PropertyAsset[] {
  return (state.assets ?? []).filter((a) => a.cityId === cityId && a.units > 0);
}

export function getHexAssets(state: GameState, x: number, y: number): PropertyAsset[] {
  const key = hexKey(x, y);
  return (state.assets ?? []).filter((a) => a.hexId === key && a.units > 0);
}

export function getCitySectorUnits(state: GameState, cityId: string, sector: AssetSector): number {
  let sum = 0;
  for (const a of state.assets ?? []) {
    if (a.cityId === cityId && a.sector === sector && a.units > 0) {
      sum += a.units;
    }
  }
  return sum;
}

export function getCityHousingPopCap(state: GameState, cityId: string): number {
  const housingUnits = getCitySectorUnits(state, cityId, 'housing');
  const city = state.cities?.find((c) => c.id === cityId);
  const ruinsRemaining = computeCityRegionRuinsRemaining(
    state,
    city ?? { id: cityId, x: -1, y: -1 }
  );
  return computeCityHousingCap(housingUnits, ruinsRemaining);
}

export function getCityStorageCapBonus(state: GameState, cityId: string): number {
  let bonus = 0;
  for (const entry of Object.values(ASSET_ENTRIES)) {
    const storage = entry.io.outputsPerUnit.storage ?? 0;
    if (storage <= 0) continue;
    bonus += getCitySectorUnits(state, cityId, entry.id) * storage;
  }
  return Math.round(bonus);
}

export function getRuinsRemaining(tile: HexTile | undefined): number {
  if (!tile?.ruins) return 0;
  const r = tile.ruins;
  return Math.max(
    0,
    (r.credits ?? 0) +
      (r.steel ?? 0) +
      (r.iron ?? 0) +
      (r.fuel ?? 0) +
      (r.rare ?? 0) +
      (r.water ?? 0) +
      (r.food ?? 0) +
      (r.hitech ?? 0)
  );
}

/** Deterministic list of ruin-bearing tiles belonging to a city region (city hex included). */
function getCityRegionRuinsTiles(
  state: Pick<GameState, 'tiles'>,
  city: Pick<City, 'id' | 'x' | 'y'>
): HexTile[] {
  const out: HexTile[] = [];
  for (const tile of state.tiles) {
    if (tile.regionCityId !== city.id && !(tile.x === city.x && tile.y === city.y)) continue;
    if (!tile.ruins) continue;
    out.push(tile);
  }
  return out;
}

/** Write off `amount` display units of food/water directly from city-region ruins reserves. */
function consumeRuinResourceDirectly(
  state: Pick<GameState, 'tiles'>,
  city: Pick<City, 'id' | 'x' | 'y'>,
  resource: 'food' | 'water',
  amount: number
): number {
  let remaining = Math.max(0, Number.isFinite(amount) ? amount : 0);
  if (remaining <= 1e-9) return 0;
  let consumed = 0;
  for (const tile of getCityRegionRuinsTiles(state, city)) {
    if (remaining <= 1e-9) break;
    const r = tile.ruins;
    if (!r) continue;
    const avail = Math.max(0, r[resource] ?? 0);
    if (avail <= 1e-9) continue;
    const take = Math.min(avail, remaining);
    r[resource] = Math.max(0, avail - take);
    remaining = Math.max(0, remaining - take);
    consumed += take;
  }
  return consumed;
}

/** Write off `amountCents` of ancient credits directly from city-region ruins reserves. */
function consumeRuinCreditsDirectly(
  state: Pick<GameState, 'tiles'>,
  city: Pick<City, 'id' | 'x' | 'y'>,
  amountCents: number
): { consumedCents: number; sourceHexId: string | null } {
  let remaining = Math.max(0, Math.trunc(Number.isFinite(amountCents) ? amountCents : 0));
  if (remaining <= 0) return { consumedCents: 0, sourceHexId: null };
  let consumedCents = 0;
  let sourceHexId: string | null = null;
  for (const tile of getCityRegionRuinsTiles(state, city)) {
    if (remaining <= 0) break;
    const r = tile.ruins;
    if (!r) continue;
    const prevCreditsCents = Math.max(
      0,
      Math.trunc(r.creditsCents ?? Math.round((r.credits ?? 0) * 100))
    );
    if (prevCreditsCents <= 0) continue;
    const take = Math.min(prevCreditsCents, remaining);
    r.creditsCents = Math.max(0, prevCreditsCents - take);
    r.credits = fromCents(r.creditsCents);
    remaining -= take;
    consumedCents += take;
    if (!sourceHexId) sourceHexId = hexKey(tile.x, tile.y);
  }
  return { consumedCents, sourceHexId };
}

export function computeRecyclerOutputFactors(
  city: City | undefined,
  openingPricesCents?: Partial<Record<PhysicalResourceKey, number>>
): Partial<Record<PhysicalResourceKey, number>> {
  const out: Partial<Record<PhysicalResourceKey, number>> = {};
  if (!city) return out;
  for (const rk of RECYCLER_PHYSICAL_KEYS) {
    const logiDef = city.logisticsStats?.deficits?.[rk] ?? 0;
    const ms = city.marketStats?.[rk];
    const flowDef =
      ms && ms.pressure === 'deficit'
        ? Math.max(0, (ms.localCons ?? 0) - (ms.localProd ?? 0))
        : 0;
    const prevDeficit = Math.max(logiDef, flowDef);
    if (prevDeficit > 0.05) {
      out[rk] = 1;
      continue;
    }
    const baseCents = Math.max(1, getBaseMarketPriceCents(rk));
    const priceCents = openingPricesCents?.[rk] ?? getCityMarketPriceCents(city, rk);
    const ratio = priceCents / baseCents;
    out[rk] = Math.max(0.1, Math.min(1, (ratio - 0.5) / 0.5));
  }
  return out;
}

export function computeRecyclerExtraction(
  ruins: NonNullable<HexTile['ruins']>,
  effUnits: number,
  factors?: Partial<Record<PhysicalResourceKey, number>>
): {
  produced: Partial<Record<PhysicalResourceKey, number>>;
  depleted: Partial<Record<PhysicalResourceKey, number>>;
  creditsOutCents: number;
  creditsDepletedCents: number;
  totalDepleted: number;
} {
  const produced: Partial<Record<PhysicalResourceKey, number>> = {};
  const depleted: Partial<Record<PhysicalResourceKey, number>> = {};
  let totalDepleted = 0;
  if (effUnits <= 0) {
    return { produced, depleted, creditsOutCents: 0, creditsDepletedCents: 0, totalDepleted: 0 };
  }
  for (const rk of RECYCLER_PHYSICAL_KEYS) {
    const avail = Math.max(0, ruins[rk] ?? 0);
    const factor = factors ? Math.max(0.1, Math.min(1, factors[rk] ?? 1)) : 1;
    const wantOut = Math.max(0, RECYCLER_OUTPUT_PER_UNIT[rk] * effUnits * factor);
    const depPerOut = Math.max(0, RECYCLER_RUIN_DEPLETION_PER_OUTPUT[rk]);
    if (avail <= 0 || wantOut <= 0) continue;
    if (depPerOut > 0) {
      const dep = Math.min(avail, wantOut * depPerOut);
      const out = dep / depPerOut;
      if (out > 0) produced[rk] = out;
      if (dep > 0) {
        depleted[rk] = dep;
        totalDepleted += dep;
      }
    } else {
      produced[rk] = wantOut;
    }
  }
  const prevCreditsCents = Math.max(
    0,
    Math.trunc(ruins.creditsCents ?? Math.round((ruins.credits ?? 0) * 100))
  );
  const wantCredCents = Math.max(0, Math.round(RECYCLER_OUTPUT_PER_UNIT.credits * 100 * effUnits));
  const credDepFactor = Math.max(0, RECYCLER_RUIN_DEPLETION_PER_OUTPUT.credits);
  let creditsDepletedCents = 0;
  let creditsOutCents = 0;
  if (prevCreditsCents > 0 && wantCredCents > 0) {
    if (credDepFactor > 0) {
      creditsDepletedCents = Math.min(prevCreditsCents, Math.round(wantCredCents * credDepFactor));
      creditsOutCents = Math.min(
        prevCreditsCents,
        Math.round(creditsDepletedCents / credDepFactor)
      );
      totalDepleted += creditsDepletedCents / 100;
    } else {
      creditsOutCents = Math.min(prevCreditsCents, wantCredCents);
    }
  }
  return { produced, depleted, creditsOutCents, creditsDepletedCents, totalDepleted };
}

/**
 * Returns all tiles within `radius` hexes of `centerTile` that currently hold > 0 ruin reserves.
 * Ordered deterministically: own hex first, then closer distance, then richest remaining, then y/x.
 */
export function getActiveRuinsTilesInRadius(
  state: Pick<GameState, 'width' | 'height' | 'tiles'>,
  centerTile: HexTile | undefined,
  radius: number
): HexTile[] {
  if (!centerTile) return [];
  const r = Math.max(0, Math.floor(radius));
  const out: HexTile[] = [];
  for (const t of state.tiles) {
    if (getRuinsRemaining(t) <= 0) continue;
    const d = hexDistance(centerTile.x, centerTile.y, t.x, t.y, state.width);
    if (d <= r) out.push(t);
  }
  out.sort((a, b) => {
    const aSelf = a.x === centerTile.x && a.y === centerTile.y ? 0 : 1;
    const bSelf = b.x === centerTile.x && b.y === centerTile.y ? 0 : 1;
    if (aSelf !== bSelf) return aSelf - bSelf;
    const da = hexDistance(centerTile.x, centerTile.y, a.x, a.y, state.width);
    const db = hexDistance(centerTile.x, centerTile.y, b.x, b.y, state.width);
    if (da !== db) return da - db;
    const diff = getRuinsRemaining(b) - getRuinsRemaining(a);
    if (Math.abs(diff) > 1e-6) return diff;
    return a.y - b.y || a.x - b.x;
  });
  return out;
}

/** Count immediate neighbors (distance === 1) that currently contain active ruin reserves (> 0). */
export function countAdjacentActiveRuins(
  state: Pick<GameState, 'width' | 'height' | 'tiles'>,
  centerTile: HexTile | undefined
): number {
  if (!centerTile) return 0;
  let count = 0;
  for (const [nx, ny] of getNeighbors(centerTile.x, centerTile.y, state.width, state.height)) {
    const nt = state.tiles[ny * state.width + nx];
    if (getRuinsRemaining(nt) > 0) count++;
  }
  return count;
}

/** Dynamic recycler productivity bonus from adjacent active ruins (+10% each, max +60%; auto-resets as neighbors empty). */
export function getRecyclerAdjacencyBonus(
  state: Pick<GameState, 'width' | 'height' | 'tiles'>,
  centerTile: HexTile | undefined
): number {
  return getRecyclerAdjacencyBonusFromCount(countAdjacentActiveRuins(state, centerTile));
}

export interface RecyclerRadiusTileDepletion {
  tile: HexTile;
  depleted: Partial<Record<PhysicalResourceKey, number>>;
  creditsDepletedCents: number;
}

/**
 * Computes recycler extraction across an ordered list of candidate ruin tiles within radius.
 * Never extracts more than each tile's actual remaining stock.
 */
export function computeRecyclerExtractionInRadius(
  tiles: readonly HexTile[],
  effUnits: number,
  factors?: Partial<Record<PhysicalResourceKey, number>>
): {
  produced: Partial<Record<PhysicalResourceKey, number>>;
  depleted: Partial<Record<PhysicalResourceKey, number>>;
  perTile: RecyclerRadiusTileDepletion[];
  creditsOutCents: number;
  creditsDepletedCents: number;
  totalDepleted: number;
  hasAnyFuel: boolean;
} {
  const produced: Partial<Record<PhysicalResourceKey, number>> = {};
  const depleted: Partial<Record<PhysicalResourceKey, number>> = {};
  const perTileMap = new Map<HexTile, RecyclerRadiusTileDepletion>();
  const ensureEntry = (t: HexTile): RecyclerRadiusTileDepletion => {
    let e = perTileMap.get(t);
    if (!e) {
      e = { tile: t, depleted: {}, creditsDepletedCents: 0 };
      perTileMap.set(t, e);
    }
    return e;
  };
  let totalDepleted = 0;
  let hasAnyFuel = false;
  for (const t of tiles) {
    if ((t.ruins?.fuel ?? 0) > 0) {
      hasAnyFuel = true;
      break;
    }
  }
  if (effUnits <= 0 || tiles.length === 0) {
    return {
      produced,
      depleted,
      perTile: [],
      creditsOutCents: 0,
      creditsDepletedCents: 0,
      totalDepleted: 0,
      hasAnyFuel,
    };
  }

  for (const rk of RECYCLER_PHYSICAL_KEYS) {
    const factor = factors ? Math.max(0.1, Math.min(1, factors[rk] ?? 1)) : 1;
    let remWantOut = Math.max(0, RECYCLER_OUTPUT_PER_UNIT[rk] * effUnits * factor);
    const depPerOut = Math.max(0, RECYCLER_RUIN_DEPLETION_PER_OUTPUT[rk]);
    if (remWantOut <= 0) continue;

    for (const t of tiles) {
      const r = t.ruins;
      if (!r) continue;
      const avail = Math.max(0, r[rk] ?? 0);
      if (avail <= 0) continue;
      if (depPerOut > 0) {
        const dep = Math.min(avail, remWantOut * depPerOut);
        const out = dep / depPerOut;
        if (out > 0) {
          produced[rk] = (produced[rk] ?? 0) + out;
          remWantOut = Math.max(0, remWantOut - out);
        }
        if (dep > 0) {
          depleted[rk] = (depleted[rk] ?? 0) + dep;
          const entry = ensureEntry(t);
          entry.depleted[rk] = (entry.depleted[rk] ?? 0) + dep;
          totalDepleted += dep;
        }
        if (remWantOut <= 1e-9) break;
      } else {
        produced[rk] = (produced[rk] ?? 0) + remWantOut;
        remWantOut = 0;
        break;
      }
    }
  }

  let remWantCredCents = Math.max(0, Math.round(RECYCLER_OUTPUT_PER_UNIT.credits * 100 * effUnits));
  const credDepFactor = Math.max(0, RECYCLER_RUIN_DEPLETION_PER_OUTPUT.credits);
  let creditsDepletedCents = 0;
  let creditsOutCents = 0;
  if (remWantCredCents > 0) {
    for (const t of tiles) {
      const r = t.ruins;
      if (!r) continue;
      const prevCreditsCents = Math.max(
        0,
        Math.trunc(r.creditsCents ?? Math.round((r.credits ?? 0) * 100))
      );
      if (prevCreditsCents <= 0) continue;
      if (credDepFactor > 0) {
        const depC = Math.min(prevCreditsCents, Math.round(remWantCredCents * credDepFactor));
        const outC = Math.min(prevCreditsCents, Math.round(depC / credDepFactor));
        if (depC > 0) {
          creditsDepletedCents += depC;
          creditsOutCents += outC;
          remWantCredCents = Math.max(0, remWantCredCents - outC);
          const entry = ensureEntry(t);
          entry.creditsDepletedCents += depC;
          totalDepleted += depC / 100;
        }
      } else {
        const outC = Math.min(prevCreditsCents, remWantCredCents);
        creditsOutCents += outC;
        remWantCredCents = Math.max(0, remWantCredCents - outC);
      }
      if (remWantCredCents <= 0) break;
    }
  }

  return {
    produced,
    depleted,
    perTile: Array.from(perTileMap.values()),
    creditsOutCents,
    creditsDepletedCents,
    totalDepleted,
    hasAnyFuel,
  };
}

/** Harvesting radius for forest-consuming assets (wood_power / charcoal_kiln): 0 at lv 1-9, 1 at lv 10-19, etc. */
export function getWoodAssetRadius(units: number): number {
  return Math.max(0, Math.floor(Math.max(0, Math.trunc(units)) / 10));
}

export function getForestTimberTilesInRadius(
  state: Pick<GameState, 'width' | 'height' | 'tiles'>,
  centerTile: HexTile | undefined,
  radius: number
): HexTile[] {
  if (!centerTile) return [];
  const r = Math.max(0, Math.floor(radius));
  const out: HexTile[] = [];
  for (const t of state.tiles) {
    if (!isForestTile(t)) continue;
    const rem = Math.max(0, t.forestTimber ?? 0);
    if (rem <= 0) continue;
    const d = hexDistance(centerTile.x, centerTile.y, t.x, t.y, state.width);
    if (d <= r) out.push(t);
  }
  // Own hex first, then neighbors sorted by highest remaining timber (deterministic tie-break by coords).
  out.sort((a, b) => {
    const aSelf = a.x === centerTile.x && a.y === centerTile.y ? 0 : 1;
    const bSelf = b.x === centerTile.x && b.y === centerTile.y ? 0 : 1;
    if (aSelf !== bSelf) return aSelf - bSelf;
    const diff = (b.forestTimber ?? 0) - (a.forestTimber ?? 0);
    if (Math.abs(diff) > 1e-6) return diff;
    return a.y - b.y || a.x - b.x;
  });
  return out;
}

export function getTotalForestTimberInRadius(
  state: Pick<GameState, 'width' | 'height' | 'tiles'>,
  centerTile: HexTile | undefined,
  radius: number
): number {
  let total = 0;
  for (const t of getForestTimberTilesInRadius(state, centerTile, radius)) {
    total += Math.max(0, t.forestTimber ?? 0);
  }
  return total;
}

export function getTotalForestMaxTimberInRadius(
  state: Pick<GameState, 'width' | 'height' | 'tiles'>,
  centerTile: HexTile | undefined,
  radius: number
): number {
  if (!centerTile) return 0;
  const r = Math.max(0, Math.floor(radius));
  let total = 0;
  for (const t of state.tiles) {
    if (!isForestTile(t)) continue;
    const maxT = Math.max(0, t.forestMaxTimber ?? 0);
    if (maxT <= 0) continue;
    if (hexDistance(centerTile.x, centerTile.y, t.x, t.y, state.width) <= r) {
      total += maxT;
    }
  }
  return total;
}

/** Consume up to `amount` timber directly from forest hexes within `radius` (own hex first, then richest). */
export function consumeForestTimberInRadius(
  state: Pick<GameState, 'width' | 'height' | 'tiles'>,
  centerTile: HexTile | undefined,
  radius: number,
  amount: number
): number {
  if (!centerTile || amount <= 1e-6) return 0;
  let remaining = amount;
  let consumed = 0;
  for (const t of getForestTimberTilesInRadius(state, centerTile, radius)) {
    if (remaining <= 1e-6) break;
    const avail = Math.max(0, t.forestTimber ?? 0);
    const take = Math.min(avail, remaining);
    if (take <= 0) continue;
    const nextVal = avail - take;
    t.forestTimber = nextVal < 1e-4 ? 0 : Number(nextVal.toFixed(2));
    remaining -= take;
    consumed += take;
  }
  return consumed;
}

/** Regenerate forest hex reserves by 0.5% of max reserve per world turn (never regenerates from 0). */
export function regenForestTimber(state: Pick<GameState, 'tiles'>): void {
  for (const t of state.tiles) {
    if (!isForestTile(t)) continue;
    const cur = t.forestTimber ?? 0;
    const maxT = t.forestMaxTimber ?? 0;
    if (cur <= 0 || maxT <= 0 || cur >= maxT) continue;
    const gain = maxT * FOREST_REGEN_PCT;
    t.forestTimber = Math.min(maxT, Number((cur + gain).toFixed(2)));
  }
}

/**
 * Single source of truth site evaluation used by simulation, UI preview, and AI.
 */
export function evaluateAssetSite(
  state: GameState,
  city: City,
  sector: AssetSector,
  tile: HexTile | null,
  riverSet?: Set<string>,
  resource?: RawResourceType
): SiteEvaluation {
  const def = SECTOR_DEFS[sector];
  const entry = ASSET_ENTRIES[sector];
  if (def.isUrban) {
    return {
      valid: true,
      siteMult: 1,
      hardCap: null,
      reserveRatio: 1,
      outputPerUnit: def.outputPerUnit,
      energyNeedPerUnit: def.energyNeedPerUnit,
      distFromCity: 0,
    };
  }
  if (!tile) {
    return {
      valid: false,
      reason: 'Не выбран гекс',
      siteMult: 0,
      hardCap: null,
      reserveRatio: 0,
      outputPerUnit: 0,
      energyNeedPerUnit: def.energyNeedPerUnit,
      distFromCity: 0,
    };
  }
  if (!isTilePassable(tile)) {
    return {
      valid: false,
      reason: 'Непроходимый ландшафт',
      siteMult: 0,
      hardCap: null,
      reserveRatio: 0,
      outputPerUnit: 0,
      energyNeedPerUnit: def.energyNeedPerUnit,
      distFromCity: hexDistance(city.x, city.y, tile.x, tile.y, state.width),
    };
  }

  const rSet = riverSet ?? new Set(state.riverEdges);
  const onRiver = tileHasRiver(rSet, tile.x, tile.y, state.width, state.height);
  const onSea = tileHasSeaNeighbor(state.tiles, tile.x, tile.y, state.width, state.height);
  const distFromCity = hexDistance(city.x, city.y, tile.x, tile.y, state.width);

  const reqCheck = evaluateRequirements(entry.placement, {
    state,
    city,
    tile,
    riverSet: rSet,
    resource,
  });
  if (!reqCheck.ok) {
    return {
      valid: false,
      reason: reqCheck.reason ?? 'Требования к площадке не выполнены',
      siteMult: 0,
      hardCap: null,
      reserveRatio: 0,
      outputPerUnit: 0,
      energyNeedPerUnit: def.energyNeedPerUnit,
      distFromCity,
    };
  }

  let siteMult = 1;
  let reserveRatio = 1;
  let adjForests = 0;
  const planet = getPlanetOrBaseline(state);

  if (hasEffect(entry, 'fertileAgriculture')) {
    const openFarmMult = getOpenFarmMultiplier(state, tile);
    if (openFarmMult <= 0) {
      return {
        valid: false,
        reason: 'Открытая ферма невозможна: почва/климат/вода/опасности среды',
        siteMult: 0,
        hardCap: null,
        reserveRatio: 0,
        outputPerUnit: 0,
        energyNeedPerUnit: def.energyNeedPerUnit,
        distFromCity,
      };
    }
    const surfaceWaterUsable = hasUsableSurfaceWater(planet);
    const irrigationBonus =
      surfaceWaterUsable && !tile.frozen
        ? onRiver
          ? 1.25
          : onSea
            ? 1.1
            : 1.0
        : 1.0;
    siteMult = openFarmMult * irrigationBonus;
  } else if (hasEffect(entry, 'closedAgriculture')) {
    // Closed hydroponics dome: ignores fertility, seasons, hazards and water quality.
    siteMult = 1;
  } else if (def.requiresForest) {
    const maxT = Math.max(1, tile.forestMaxTimber ?? 10000);
    reserveRatio = Math.max(0, Math.min(1, (tile.forestTimber ?? 0) / maxT));
    adjForests = getNeighbors(tile.x, tile.y, state.width, state.height).filter(
      ([nx, ny]) => {
        const nt = state.tiles[ny * state.width + nx];
        return Boolean(nt) && isForestTile(nt) && (nt.forestTimber ?? 0) > 0;
      }
    ).length;
    siteMult = 1;
  } else if (def.requiresWaterSource) {
    if (!onRiver && !onSea && tile.deposit) {
      siteMult = RICHNESS_MULT[tile.deposit.richness] * DIFFICULTY_MULT[tile.deposit.difficulty];
      reserveRatio = tile.deposit.maxReserves > 0 ? tile.deposit.reserves / tile.deposit.maxReserves : 0;
    }
    siteMult *= getWaterQualityMult(planet);
  } else if (def.requiresGlacier) {
    // Placement requirements already validated the glacier terrain.
    siteMult = getWaterQualityMult(planet);
  } else if (sector === 'wind_water') {
    const windMult = getWindCatcherMult(planet);
    if (windMult <= 0) {
      return {
        valid: false,
        reason: 'В вакууме конденсация влаги из атмосферы невозможна',
        siteMult: 0,
        hardCap: null,
        reserveRatio: 0,
        outputPerUnit: 0,
        energyNeedPerUnit: def.energyNeedPerUnit,
        distFromCity,
      };
    }
    siteMult = windMult * getWaterQualityMult(planet);
  } else if (hasEffect(entry, 'ruinRecycling')) {
    const rem = getRuinsRemaining(tile);
    reserveRatio = tile.ruins && tile.ruins.maxTotal > 0 ? Math.min(1, rem / tile.ruins.maxTotal) : 1;
  } else if (def.depositRequired) {
    siteMult = RICHNESS_MULT[tile.deposit!.richness] * DIFFICULTY_MULT[tile.deposit!.difficulty];
    reserveRatio = tile.deposit!.maxReserves > 0 ? tile.deposit!.reserves / tile.deposit!.maxReserves : 0;
  } else if (hasEffect(entry, 'deepExtraction')) {
    const r = resource ?? 'iron';
    siteMult = DEEP_EXTRACTOR_YIELD[r] ?? 0.5;
  }

  const hardCap = computeHexHardCap({
    sector,
    terrain: tile.terrain,
    fertility: getTileFertility(tile),
    onRiver,
    onSea,
    adjForests,
    depositRichness: tile.deposit?.richness,
    depositDifficulty: tile.deposit?.difficulty,
    ruinsMaxTotal: tile.ruins?.maxTotal,
  });

  return {
    valid: true,
    siteMult,
    hardCap,
    reserveRatio,
    outputPerUnit: def.outputPerUnit * siteMult,
    energyNeedPerUnit: assetEnergyNeedPerUnit(sector, reserveRatio),
    distFromCity,
  };
}

/**
 * Create a new PropertyAsset with exact initial equity contribution.
 * Does NOT move money — caller MUST transfer funds or assign starter equity cleanly.
 */
export function createPropertyAsset(
  state: GameState,
  params: {
    cityId: string;
    hexId: string | null;
    sector: AssetSector;
    units: number;
    hardCap: number | null;
    equityCents: EquityMap;
    cashCents?: number;
    resource?: RawResourceType;
    stateLoadPct?: number;
    lastFundingSource?: string;
    lossGraceTurns?: number;
  }
): PropertyAsset {
  if (!Array.isArray(state.assets)) state.assets = [];
  if (!Number.isInteger(state.nextAssetId)) state.nextAssetId = 1;
  const id = `asset-${state.nextAssetId++}`;
  const effectiveHardCap =
    params.sector === 'recycler'
      ? Math.min(RECYCLER_MAX_UNITS, params.hardCap ?? RECYCLER_MAX_UNITS)
      : params.hardCap;
  const maxU = effectiveHardCap ?? MAX_ASSET_UNITS;
  const asset: PropertyAsset = {
    id,
    cityId: params.cityId,
    hexId: params.hexId,
    sector: params.sector,
    units: Math.max(1, Math.min(maxU, Math.trunc(params.units))),
    hardCap: effectiveHardCap,
    cashCents: Math.trunc(params.cashCents ?? 0),
    equityCents: normalizeEquityMap(params.equityCents),
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: makeEmptyEquity(),
    resource: params.resource,
    builtTurn: state.turn ?? 1,
    ...(params.stateLoadPct !== undefined ? { stateLoadPct: Math.max(0, Math.min(100, Math.round(params.stateLoadPct / 10) * 10)) } : {}),
    ...(params.lastFundingSource ? { lastFundingSource: params.lastFundingSource } : {}),
    ...(params.lossGraceTurns !== undefined && params.lossGraceTurns > 0
      ? { lossGraceTurns: Math.trunc(params.lossGraceTurns) }
      : {}),
  };
  state.assets.push(asset);
  return asset;
}

export function ensureCityMarketPricesCents(city: City): void {
  if (!city.marketPricesCents) city.marketPricesCents = {};
  if (!city.marketPrices) city.marketPrices = {};
  if (!city.marketPriceHistory) city.marketPriceHistory = {};
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const base = getBaseMarketPriceCents(key);
    const cur = city.marketPricesCents[key];
    const valid =
      cur !== undefined && Number.isFinite(cur) && cur > 0
        ? Math.trunc(cur)
        : city.marketPrices[key] && city.marketPrices[key]! > 0
          ? Math.round(city.marketPrices[key]! * 100)
          : base;
    city.marketPricesCents[key] = valid;
    city.marketPrices[key] = fromCents(valid);
    if (!Array.isArray(city.marketPriceHistory[key]) || city.marketPriceHistory[key]!.length === 0) {
      city.marketPriceHistory[key] = [fromCents(valid)];
    }
  }
  if (!city.servicePricesCents) city.servicePricesCents = {};
  if (!city.servicePrices) city.servicePrices = {};
  if (!city.servicePriceHistory) city.servicePriceHistory = {};
  for (const key of SERVICE_KEYS) {
    const base = getBaseServicePriceCents(key);
    const cur = city.servicePricesCents[key];
    const valid =
      cur !== undefined && Number.isFinite(cur) && cur > 0
        ? Math.trunc(cur)
        : city.servicePrices[key] && city.servicePrices[key]! > 0
          ? Math.round(city.servicePrices[key]! * 100)
          : base;
    city.servicePricesCents[key] = valid;
    city.servicePrices[key] = fromCents(valid);
    if (!Array.isArray(city.servicePriceHistory[key]) || city.servicePriceHistory[key]!.length === 0) {
      city.servicePriceHistory[key] = [fromCents(valid)];
    }
  }
}

export function computeCityPropertyPreview(
  state: GameState,
  city: City,
  sector: AssetSector,
  tile: HexTile | null,
  existingAsset?: PropertyAsset | null,
  ownerKey?: OwnerKey
): {
  site: SiteEvaluation;
  currentUnits: number;
  expandUnitCostCents: number;
  openCost: ReturnType<typeof hexOpenTotalCostCents>;
  effectiveOpenPerUnitCents: number;
  compare: ReturnType<typeof compareExpandVsOpen> | null;
  expectedRevenuePerUnitCents: number;
  expectedWagePerUnitCents: number;
  expectedUpkeepPerUnitCents: number;
  /** Total projected operating cost (wages, upkeep, tax, inputs, energy, logistics). */
  expectedOperatingCostPerUnitCents: number;
  /** Raw projected operating margin per unit (can be negative; not clamped to zero). */
  expectedOperatingMarginPerUnitCents: number;
  expectedNetPerUnitCents: number;
  paybackTurns: number | null;
} {
  const def = SECTOR_DEFS[sector];
  const site = evaluateAssetSite(state, city, sector, tile);
  const currentUnits = existingAsset?.units ?? 0;
  const builderWageMult = getBuilderWageMultiplier(city) * getPlanetBuildCostMult(state);
  const expandUnitCostCents = unitCostCents(sector, currentUnits, site.reserveRatio, builderWageMult);
  const openCost = hexOpenTotalCostCents(sector, site.distFromCity, builderWageMult);
  const effectiveOpenPerUnitCents = Math.max(
    1,
    Math.round(openCost.totalCents / Math.max(1, openCost.starterUnits))
  );
  const compare = existingAsset
    ? compareExpandVsOpen(sector, currentUnits, site.reserveRatio, Math.max(1, site.distFromCity + 1))
    : null;

  const outRes = def.outputResource;
  const outPriceCents = outRes ? getCityMarketPriceCents(city, outRes) : 0;
  const expectedRevenuePerUnitCents = (() => {
    if (outRes) return Math.round(site.outputPerUnit * outPriceCents);
    if (def.energyProdPerUnit > 0) {
      const solarMult = sector === 'solar_panel' ? getSolarEfficiency(state.planet) : 1;
      return Math.round(
        def.energyProdPerUnit * solarMult * getCityServicePriceCents(city, 'energy')
      );
    }
    if (def.lisGenPerUnit > 0) {
      return Math.round(def.lisGenPerUnit * getCityServicePriceCents(city, 'logistics'));
    }
    if ((def.heatOutputPerUnit ?? 0) > 0) {
      return Math.round((def.heatOutputPerUnit ?? 0) * getCityServicePriceCents(city, 'heat'));
    }
    const svcKey = getSectorServiceKey(sector);
    if (svcKey) return getCityServicePriceCents(city, svcKey);
    return def.serviceTariffCentsPerUnit ?? 0;
  })();

  let inputCostPerUnitCents = 0;
  for (const [k, amt] of Object.entries(def.inputsPerUnit)) {
    if (!amt) continue;
    inputCostPerUnitCents += amt * getCityMarketPriceCents(city, k as PhysicalResourceKey);
  }
  const energyCostPerUnitCents = Math.round(site.energyNeedPerUnit * getCityServicePriceCents(city, 'energy'));
  const lisCostPerUnitCents = Math.round(def.lisDemandPerUnit * getCityServicePriceCents(city, 'logistics'));
  const existingStateShare = existingAsset
    ? (() => {
        const eqTot = totalEquityCents(existingAsset.equityCents);
        return eqTot > 0 ? Math.max(0, Math.min(1, existingAsset.equityCents.state / eqTot)) : 0;
      })()
    : ownerKey === 'state'
      ? 1
      : 0;
  const expectedWagePerUnitCents = computeBuildingWageDueCents(
    city,
    sector,
    def.workersPerUnit,
    existingStateShare
  );
  const expectedUpkeepPerUnitCents = def.upkeepCentsPerUnit;
  const taxRate = city.owner >= 0 ? Math.max(0, Math.min(40, city.policy?.salesTaxRate ?? DEFAULT_TAX_RATE_PCT)) : 0;
  const estTaxPerUnit = Math.round((expectedRevenuePerUnitCents * taxRate) / 100);
  const expectedOperatingCostPerUnitCents = Math.round(
    expectedWagePerUnitCents +
      expectedUpkeepPerUnitCents +
      estTaxPerUnit +
      inputCostPerUnitCents +
      energyCostPerUnitCents +
      lisCostPerUnitCents
  );
  const expectedOperatingMarginPerUnitCents =
    expectedRevenuePerUnitCents - expectedOperatingCostPerUnitCents;
  const expectedNetPerUnitCents = Math.max(0, expectedOperatingMarginPerUnitCents);
  const paybackTurns = computeAssetPaybackTurns(
    existingAsset ? expandUnitCostCents : effectiveOpenPerUnitCents,
    existingAsset?.lastDividendPerUnitCents && existingAsset.lastDividendPerUnitCents > 0
      ? existingAsset.lastDividendPerUnitCents
      : expectedNetPerUnitCents
  );

  return {
    site,
    currentUnits,
    expandUnitCostCents,
    openCost,
    effectiveOpenPerUnitCents,
    compare,
    expectedRevenuePerUnitCents,
    expectedWagePerUnitCents,
    expectedUpkeepPerUnitCents,
    expectedOperatingCostPerUnitCents,
    expectedOperatingMarginPerUnitCents,
    expectedNetPerUnitCents,
    paybackTurns,
  };
}

/** Minimum planner utility for opening/expanding state or service assets. */
export const MIN_STATE_SERVICE_OPTION_UTILITY = 0.01;

/** Identifies the charcoal_kiln catalog sector without hardcoding its name in AI modules. */
export function isCharcoalKilnSector(sector: AssetSector): boolean {
  return sector === 'charcoal_kiln';
}

/** True for service-producing urban/defense assets (entertainment_hub, hospital, security_hq, etc.). */
export function isServiceAssetSector(sector: AssetSector): boolean {
  const entry = ASSET_ENTRIES[sector];
  if (!entry) return false;
  if (entry.tags.includes('service') || entry.effects.some((e) => e.id.endsWith('Service'))) {
    return true;
  }
  return (
    entry.serviceKey !== null &&
    entry.serviceKey !== undefined &&
    entry.serviceKey !== 'energy' &&
    entry.serviceKey !== 'logistics' &&
    entry.serviceKey !== 'heat'
  );
}

/**
 * Operating-margin gate for knowingly unprofitable state/service openings and expansions.
 * Uses the raw (unclamped) revenue-cost margin at current prices/tariffs and the actual
 * state wage policy for state-owned assets.
 */
export function evaluateStateOrServiceMarginGate(params: {
  state: GameState;
  city: City;
  sector: AssetSector;
  tile: HexTile | null;
  existingAsset?: PropertyAsset | null;
  owner: OwnerKey;
}): { allowed: boolean; marginPerUnitCents: number; marginRatio: number; reason?: string } {
  const { state, city, sector, tile, existingAsset = null, owner } = params;
  const entry = ASSET_ENTRIES[sector];
  const def = SECTOR_DEFS[sector];
  const isPowerPlant = Boolean(def && def.energyProdPerUnit > 0);
  const stateOwnedExisting =
    Boolean(existingAsset) &&
    totalEquityCents(existingAsset!.equityCents) > 0 &&
    (existingAsset!.equityCents.state ?? 0) > 0;
  const isEssentialVitalService = Boolean(entry?.tags.includes('vital'));
  const applies =
    !isEssentialVitalService &&
    (isServiceAssetSector(sector) || owner === 'state' || stateOwnedExisting);
  if (!entry || !def) {
    return { allowed: true, marginPerUnitCents: 0, marginRatio: 0 };
  }
  const preview = computeCityPropertyPreview(
    state,
    city,
    sector,
    tile,
    existingAsset,
    owner
  );
  const marginPerUnitCents = preview.expectedOperatingMarginPerUnitCents;
  const marginRatio =
    preview.expectedRevenuePerUnitCents > 0
      ? marginPerUnitCents / preview.expectedRevenuePerUnitCents
      : 0;
  if (!applies) return { allowed: true, marginPerUnitCents, marginRatio };
  if (isPowerPlant && !isServiceAssetSector(sector)) {
    return { allowed: true, marginPerUnitCents, marginRatio };
  }
  if (
    !entry ||
    preview.site.valid === false ||
    preview.expectedRevenuePerUnitCents <= 0 ||
    marginPerUnitCents <= 0
  ) {
    return {
      allowed: false,
      marginPerUnitCents,
      marginRatio,
      reason: 'unprofitable',
    };
  }
  return { allowed: true, marginPerUnitCents, marginRatio };
}

export function computeConsumerGoodsOvertimeFactor(
  goodsPriceCents: number,
  goodsBasePriceCents: number
): number {
  const ratio = goodsPriceCents / Math.max(1, goodsBasePriceCents);
  return 1 + 0.5 * Math.max(0, Math.min(1, (ratio - 1.15) / 0.5));
}

/** Road credits cost (integer cents) for an auto-road plan. */
function getAutoRoadCostCents(plan?: Pick<AutoRoadPlan, 'neededTiles' | 'cost'> | null): number {
  if (!plan || plan.neededTiles.length === 0) return 0;
  return Math.round((plan.cost.derived?.credits ?? 0) * 100);
}

/** True when projected unit revenue fully covers projected full unit cost at current prices/tariffs/wages/upkeep. */
function isAssetProfitableAtCurrentPricesNow(
  state: GameState,
  city: City,
  asset: PropertyAsset
): boolean {
  const def = SECTOR_DEFS[asset.sector];
  const tile = def.isUrban ? null : getTileByHexId(state, asset.hexId) ?? null;
  const preview = computeCityPropertyPreview(state, city, asset.sector, tile, asset);
  return (
    preview.site.valid &&
    preview.expectedRevenuePerUnitCents > 0 &&
    preview.expectedRevenuePerUnitCents >= preview.expectedOperatingCostPerUnitCents
  );
}

const STATE_RETAIL_SALE_RESOURCES: ReadonlySet<PhysicalResourceKey> = new Set([
  'food',
  'water',
  'coal',
  'fuel',
  'goods',
  'hitech',
]);
/** Retail revenue (integer cents) at or below this value counts as "no retail demand". */
const STATE_RETAIL_ZERO_REVENUE_MAX_CENTS = 1;

/**
 * State-owned asset producing a resource that is retailed from the state warehouse.
 * Returns the output resource for eligible assets, otherwise null.
 */
function getStateRetailOutputResource(
  city: City,
  asset: Pick<PropertyAsset, 'sector' | 'resource' | 'equityCents'>
): PhysicalResourceKey | null {
  if (city.owner < 0) return null;
  const eqTot = totalEquityCents(asset.equityCents);
  if (eqTot <= 0) return null;
  const stateShare = Math.max(0, Math.min(1, (asset.equityCents.state ?? 0) / eqTot));
  if (stateShare < 1 - 1e-9) return null;
  const outRes =
    asset.sector === 'deep_extractor' && asset.resource
      ? (asset.resource as PhysicalResourceKey)
      : SECTOR_DEFS[asset.sector].outputResource;
  if (!outRes || !STATE_RETAIL_SALE_RESOURCES.has(outRes)) return null;
  return outRes;
}

/**
 * True when a state-owned retail resource producer would be classified as stalled
 * on surplus at the next turn start: state stock is above its default public reserve,
 * last turn had no real public consumption, and no retail revenue was booked.
 */
function isRetailResourceSurplusStalled(
  city: City,
  outRes: PhysicalResourceKey,
  prevStateRetailRevenueCents: Partial<Record<PhysicalResourceKey, number>> | undefined
): boolean {
  if (!STATE_RETAIL_SALE_RESOURCES.has(outRes)) return false;
  const stateStock = getWarehouseTotal(city, outRes, 'state');
  const coverageThreshold = getDefaultPublicStockReserve(city, outRes);
  if (stateStock <= coverageThreshold + 1e-6) return false;
  // Actual state-warehouse consumption (including emergency/ration heating) is real demand;
  // do not classify the producer as retail-surplus-stalled just because no retail sale was booked.
  const prevPublicConsumed = Math.max(
    0,
    Number(city.marketStats?.[outRes]?.publicCons ?? 0),
    Number(city.logisticsStats?.publicCons?.[outRes] ?? 0)
  );
  if (prevPublicConsumed > 0.05) return false;
  const prevRevenue = Math.max(
    0,
    Math.trunc(prevStateRetailRevenueCents?.[outRes] ?? 0)
  );
  return prevRevenue <= STATE_RETAIL_ZERO_REVENUE_MAX_CENTS;
}

/** True when producing `resource` next turn would immediately hit autoPause reason "surplus". */
export function isPhysicalResourceSurplusAutoPaused(
  city: City,
  resource: PhysicalResourceKey
): boolean {
  return isRetailResourceSurplusStalled(city, resource, city.lastStateRetailRevenueCents);
}

/** True when a new asset of `sector` would produce into an autoPause "surplus" state. */
export function isSectorSurplusAutoPaused(city: City, sector: AssetSector): boolean {
  const def = SECTOR_DEFS[sector];
  const outRes = def?.outputResource;
  if (!outRes) return false;
  return isPhysicalResourceSurplusAutoPaused(city, outRes);
}

/**
 * True when opening `sector` for `owner` would immediately hit autoPause "surplus".
 * State retail producers are directly auto-paused; private fuel/resource factories
 * are also blocked to avoid wasting steel/treasury into a stalled public surplus.
 * Consumer-goods factories stay allowed for private owners because the public
 * warehouse reserve does not satisfy private goods demand/supply chains.
 */
export function isSectorSurplusAutoPauseBlockedForOwner(
  city: City,
  sector: AssetSector,
  owner: OwnerKey
): boolean {
  if (!isSectorSurplusAutoPaused(city, sector)) return false;
  if (owner === 'state') return true;
  const entry = ASSET_ENTRIES[sector];
  if (entry?.effects.some((effect) => effect.id === 'consumerGoodsFactory')) return false;
  return true;
}

/**
 * True when a state asset would produce into an already over-covered state warehouse
 * while the previous turn brought essentially zero retail revenue from that resource.
 */
function isStateRetailSurplusStalled(
  city: City,
  asset: Pick<PropertyAsset, 'sector' | 'resource' | 'equityCents'>,
  prevStateRetailRevenueCents: Partial<Record<PhysicalResourceKey, number>> | undefined
): boolean {
  const outRes = getStateRetailOutputResource(city, asset);
  if (!outRes) return false;
  return isRetailResourceSurplusStalled(city, outRes, prevStateRetailRevenueCents);
}

/**
 * Do not open another charcoal_kiln when coal is already in surplus / priced below
 * base (or falling) while an existing active coal mine is losing money.
 */
export function shouldBlockNewCharcoalKilnOpen(
  state: GameState,
  city: City,
  summary?: Pick<CityTurnSummary, 'produced' | 'consumed'>
): boolean {
  const activeCoalMineInLoss = (state.assets ?? []).some(
    (a) =>
      a.cityId === city.id &&
      a.sector === 'coal' &&
      a.units > 0 &&
      (a.lossStreak ?? 0) > 0
  );
  if (!activeCoalMineInLoss) return false;
  const coalPriceCents = getCityMarketPriceCents(city, 'coal');
  const coalBaseCents = Math.max(1, getBaseMarketPriceCents('coal'));
  const coalMarket = city.marketStats?.coal;
  const history = city.marketPriceHistory?.coal;
  const prevPriceCents =
    coalMarket?.prevPrice !== undefined
      ? Math.round(coalMarket.prevPrice * 100)
      : Array.isArray(history) && history.length >= 2
        ? Math.round(history[history.length - 2] * 100)
        : undefined;
  const coalPriceSoftOrFalling =
    coalPriceCents < coalBaseCents ||
    (prevPriceCents !== undefined && coalPriceCents < prevPriceCents);
  const coalFlowSurplus =
    (summary?.produced?.coal ?? 0) > (summary?.consumed?.coal ?? 0) + 0.05;
  const coalSurplus =
    coalMarket?.pressure === 'surplus' ||
    coalFlowSurplus ||
    isResourceStrongSurplus(state, city, 'coal');
  return coalSurplus || coalPriceSoftOrFalling;
}

export interface PrivateInvestmentPaybackResult {
  allowed: boolean;
  paybackTurns: number | null;
  expectedNetPerUnitCents: number;
  bypassedBySteelChainShortage: boolean;
  reason?: string;
}

/**
 * Single authoritative payback filter for opening and expanding private assets.
 * Evaluates payback strictly at current city market/service prices (never stale dividend history).
 * A missing link in the steel chain bypasses the payback gate ONLY when its target resource
 * (iron, coal, or steel) is actually in shortage.
 * Never affects player or state construction.
 */
export function evaluatePrivateInvestmentPayback(params: {
  state: GameState;
  city: City;
  sector: AssetSector;
  tile: HexTile | null;
  existingAsset?: PropertyAsset | null;
  isMissingSteelChainLink?: boolean;
  hasRealResourceShortage?: boolean;
  energyPowerOverride?: boolean;
  preview?: ReturnType<typeof computeCityPropertyPreview>;
}): PrivateInvestmentPaybackResult {
  const {
    state,
    city,
    sector,
    tile,
    existingAsset = null,
    isMissingSteelChainLink = false,
    hasRealResourceShortage = false,
    energyPowerOverride = false,
  } = params;
  const preview =
    params.preview ?? computeCityPropertyPreview(state, city, sector, tile, existingAsset);
  const unitCost = existingAsset ? preview.expandUnitCostCents : preview.effectiveOpenPerUnitCents;
  const currentNetCents = preview.expectedNetPerUnitCents;
  const currentPayback = computeAssetPaybackTurns(unitCost, currentNetCents);
  const bypassedBySteelChainShortage = Boolean(isMissingSteelChainLink && hasRealResourceShortage);

  if (bypassedBySteelChainShortage) {
    return {
      allowed: true,
      paybackTurns: currentPayback !== null && currentPayback > 0 ? currentPayback : PAYBACK_MAX_TURNS,
      expectedNetPerUnitCents: currentNetCents,
      bypassedBySteelChainShortage: true,
    };
  }
  if (energyPowerOverride) {
    return {
      allowed: true,
      paybackTurns: currentPayback !== null && currentPayback > 0 ? currentPayback : PAYBACK_MAX_TURNS,
      expectedNetPerUnitCents: currentNetCents,
      bypassedBySteelChainShortage: false,
    };
  }
  if (currentNetCents <= 0) {
    return {
      allowed: false,
      paybackTurns: null,
      expectedNetPerUnitCents: currentNetCents,
      bypassedBySteelChainShortage: false,
      reason: `unprofitable: ожидаемая маржа ${fromCents(currentNetCents).toFixed(2)} Cr/ед.`,
    };
  }
  if (currentPayback === null || currentPayback <= 0 || currentPayback > PAYBACK_MAX_TURNS) {
    return {
      allowed: false,
      paybackTurns: currentPayback,
      expectedNetPerUnitCents: currentNetCents,
      bypassedBySteelChainShortage: false,
      reason:
        currentPayback === null
          ? 'payback_too_long: не окупается по текущим ценам'
          : `payback_too_long: окупаемость ${currentPayback.toFixed(1)} ходов (> ${PAYBACK_MAX_TURNS})`,
    };
  }
  return {
    allowed: true,
    paybackTurns: currentPayback,
    expectedNetPerUnitCents: currentNetCents,
    bypassedBySteelChainShortage: false,
  };
}

export interface CityTurnSummary {
  cityId: string;
  energyProduced: number;
  energyRequired: number;
  energyRatio: number;
  pubEnergyProduced: number;
  privEnergyProduced: number;
  pubEnergyRequired: number;
  privEnergyRequired: number;
  pubEnergyAllocated: number;
  privEnergyAllocated: number;
  pubEnergyRatio: number;
  privEnergyRatio: number;
  workersAvailable: number;
  workersAllocated: number;
  workersNeeded: number;
  publicWorkers: number;
  privateWorkers: number;
  publicJobsNeeded: number;
  privateJobsNeeded: number;
  unemployed: number;
  openJobs: number;
  housingCap: number;
  foodPhysicalDeficit: number;
  foodAffordabilityDeficit: number;
  waterPhysicalDeficit: number;
  waterAffordabilityDeficit: number;
  starvationDeaths?: number;
  waterShortageDeaths?: number;
  affordabilityDeaths?: number;
  heatingFuelDeaths?: number;
  /** Previous-turn death counters captured before demographics were overwritten. */
  prevStarvationDeaths?: number;
  prevWaterShortageDeaths?: number;
  prevAffordabilityDeaths?: number;
  prevHeatingFuelDeaths?: number;
  lisGenerated: number;
  lisUsed: number;
  totalRevenueCents: number;
  totalWagesCents: number;
  publicWagesCents: number;
  privateWagesCents: number;
  stateWageTopupCents: number;
  stateWageSavingsCents: number;
  wageSwitchedWorkers: number;
  wageSwitchedDirection: 'to_private' | 'to_public' | 'none';
  wageSwitchCapWorkers: number;
  subsistenceCapacity?: number;
  subsistenceCovered?: number;
  marketWorkers?: number;
  subsistenceWageCents?: number;
  workerWageFloorCents?: number;
  /** Base food/water written off directly from ruins reserves for subsistence-covered workers. */
  subsistenceFoodConsumed?: number;
  subsistenceWaterConsumed?: number;
  /** Tiny ruin-credit income paid directly to residents (cents). */
  subsistenceCreditsCents?: number;
  /** Cottage/handicraft household production (unemployed labor, no asset, no investPool funding). */
  cottageWorkers?: number;
  cottageInputResource?: 'iron' | 'rare' | null;
  cottageInputConsumed?: number;
  cottageGoodsProduced?: number;
  cottageInputPaidCents?: number;
  cottageStopReason?: string | null;
  steelChainOpenBlockReason?: string;
  totalUpkeepCents: number;
  totalTaxCents: number;
  totalDividendsCents: number;
  totalLossInjectionsCents: number;
  totalInvestmentsCents: number;
  totalInputSpendCents: number;
  totalEnergyTariffCents: number;
  totalLogisticsTariffCents: number;
  citizenRetailCents: number;
  incomeTaxCents: number;
  subsidyCents: number;
  villageTradeBuyCents: number;
  villageTradeSellCents: number;
  villageTradeVolume: number;
  salvagedCreditsCents: number;
  assetsClosed: number;
  anyLossDownsized: boolean;
  assetsExpanded: number;
  assetsOpened: number;
  driftCents: number;
  produced: Partial<Record<PhysicalResourceKey, number>>;
  consumed: Partial<Record<PhysicalResourceKey, number>>;
  deficits: Partial<Record<PhysicalResourceKey, number>>;
  pressures: Partial<Record<PhysicalResourceKey, 'deficit' | 'surplus' | 'balanced'>>;
  publicProduced: Partial<Record<PhysicalResourceKey, number>>;
  publicConsumed: Partial<Record<PhysicalResourceKey, number>>;
  privateProduced: Partial<Record<PhysicalResourceKey, number>>;
  privateConsumed: Partial<Record<PhysicalResourceKey, number>>;
  /** Police non-commercial service telemetry. */
  policeCoverage?: number;
  policeUpkeepDueCents?: number;
  policeUpkeepCollectedCents?: number;
  policeUpkeepSpentCents?: number;
  policeUpkeepRefundedCents?: number;
  policeShortfallCents?: number;
  policeInvestStopReason?: string;
  policeInvestStopDetail?: PoliceMaterialShortageDetail;
  consumerGoodsOpenBlockReason?: string;
  /** Authoritative turn monetary obligations, used by the debug audit. */
  treasuryObligationDueCents?: number;
  treasuryObligationPaidCents?: number;
  privateObligationDueCents?: number;
  privateObligationPaidCents?: number;
  treasuryShortfallCents?: number;
  privatePoolShortfallCents?: number;
  citizenClampLossCents?: number;
}

export function getReserveRatioForAsset(state: GameState, asset: PropertyAsset): number {
  const def = SECTOR_DEFS[asset.sector];
  if (!def.depletable) return 1;
  const tile = getTileByHexId(state, asset.hexId);
  if (!tile) return 0;
  if (asset.sector === 'recycler') {
    const rem = getRuinsRemaining(tile);
    return tile.ruins && tile.ruins.maxTotal > 0 ? Math.min(1, rem / tile.ruins.maxTotal) : 0;
  }
  if (tile.deposit && tile.deposit.maxReserves > 0) {
    return Math.max(0, Math.min(1, tile.deposit.reserves / tile.deposit.maxReserves));
  }
  return 0;
}

export interface AssetOperationalIssue {
  severity: 'blocked' | 'partial';
  message: string;
}

/**
 * Human-readable reasons why a property asset is stopped or operating below full capacity.
 * Derived from last-turn telemetry and current city stockpiles/logistics.
 */
export function getAssetOperationalIssues(
  state: GameState,
  asset: PropertyAsset,
  logistics?: LogisticsSnapshot
): AssetOperationalIssue[] {
  if (isAssetPausedForTurn(asset)) {
    return [{ severity: 'blocked', message: 'Поставлено на паузу — производство остановлено' }];
  }

  const def = SECTOR_DEFS[asset.sector];
  const city = state.cities.find((c) => c.id === asset.cityId) ?? null;
  const tile = getTileByHexId(state, asset.hexId);
  const issues: AssetOperationalIssue[] = [];

  if (city && !def.isUrban) {
    const site = evaluateAssetSite(state, city, asset.sector, tile ?? null, undefined, asset.resource);
    if (!site.valid) {
      issues.push({
        severity: 'blocked',
        message: site.reason ?? 'Участок больше не подходит для работы',
      });
    }
  }

  const workersNeeded = asset.lastWorkersNeeded ?? asset.units * def.workersPerUnit;
  const workersAllocated =
    asset.lastWorkersAllocated !== undefined ? asset.lastWorkersAllocated : workersNeeded;
  if (workersNeeded > 0 && workersAllocated < workersNeeded - 0.5) {
    const missing = Math.max(0, Math.round(workersNeeded - workersAllocated));
    issues.push({
      severity: workersAllocated <= 0 ? 'blocked' : 'partial',
      message:
        workersAllocated <= 0
          ? `Не хватает рабочих: нет сотрудников (нужно ${Math.round(workersNeeded)})`
          : `Не хватает рабочих: ${Math.round(workersAllocated)} / ${Math.round(workersNeeded)} (не хватает ${missing})`,
    });
  }

  const energyNeeded = asset.lastEnergyNeeded ?? 0;
  const energyAllocated =
    asset.lastEnergyAllocated !== undefined ? asset.lastEnergyAllocated : energyNeeded;
  if (energyNeeded > 0.05 && energyAllocated < energyNeeded - 0.05) {
    issues.push({
      severity: energyAllocated <= 0.05 ? 'blocked' : 'partial',
      message: `Не хватает энергии: ${energyAllocated.toFixed(1)} / ${energyNeeded.toFixed(1)}`,
    });
  }

  // lastWorkersNeeded is already scaled by targetUtilization/stateLoadPct.
  // Compare allocated workers with full-capacity demand so reduced utilization
  // also reduces the expected physical input volume.
  const fullWorkersNeeded = Math.max(0, asset.units * def.workersPerUnit);
  const laborRatio =
    fullWorkersNeeded > 0 ? Math.max(0, Math.min(1, workersAllocated / fullWorkersNeeded)) : 1;
  const energyRatio =
    energyNeeded > 0 ? Math.max(0, Math.min(1, energyAllocated / energyNeeded)) : 1;
  const inputRatio = asset.lastInputRatio ?? 1;
  const inputEntries = Object.entries(def.inputsPerUnit).filter(
    ([, perUnit]) => (perUnit ?? 0) > 0
  ) as Array<[PhysicalResourceKey, number]>;
  if (inputEntries.length > 0 && inputRatio < 0.99 && city) {
    const physicalInputRatio = Math.max(
      0,
      Math.min(1, asset.lastInputPhysicalRatio ?? inputRatio)
    );
    const budgetLimited = inputRatio + 0.01 < physicalInputRatio;
    const scale = asset.units * laborRatio * energyRatio;
    const missingInputs: string[] = [];
    if (!budgetLimited) {
      for (const [rk, perUnit] of inputEntries) {
        const need = scale * perUnit;
        if (need <= 1e-6) continue;
        const have = getWarehouseTotal(city, rk, 'total');
        if (have + 1e-6 < need) {
          missingInputs.push(
            `${getPhysicalResourceName(rk)} (на складе ${have.toFixed(1)}, нужно ${need.toFixed(1)})`
          );
        }
      }
    }
    issues.push({
      severity: inputRatio <= 0.01 ? 'blocked' : 'partial',
      message: budgetLimited
        ? `Закупка сырья ограничена бюджетом/финансированием: обеспеченность ${Math.round(inputRatio * 100)}%`
        : missingInputs.length > 0
          ? `Не хватает сырья: ${missingInputs.join(', ')}`
          : `Не хватает доступного сырья: обеспеченность ${Math.round(physicalInputRatio * 100)}%`,
    });
  }

  if (!def.isUrban && tile) {
    const key = hexKey(tile.x, tile.y);
    const info = logistics?.hexes[key];
    const lisEff = asset.lastLisEff ?? 1;
    if (info) {
      const efficiency = Math.max(0, Math.min(1, info.efficiency));
      if (!info.inSupply || info.supplyRouteCut || info.isBottleneck || efficiency < 0.99) {
        const details: string[] = [];
        if (!info.inSupply) details.push('гекс вне зоны снабжения');
        else if (info.supplyRouteCut) details.push('маршрут снабжения перерезан');
        if (info.isBottleneck) details.push('узел логистики перегружен');
        issues.push({
          severity: efficiency <= 0.2 || !info.inSupply ? 'blocked' : 'partial',
          message: `Не хватает логистики: эффективность ${Math.round(efficiency * 100)}%${
            details.length > 0 ? ` (${details.join('; ')})` : ''
          }`,
        });
      }
    } else if (lisEff < 0.99) {
      issues.push({
        severity: 'partial',
        message: `Не хватает логистики: эффективность ${Math.round(lisEff * 100)}%`,
      });
    }
  }

  if (
    issues.length === 0 &&
    def.outputResource !== null &&
    asset.lastOutput !== undefined &&
    asset.lastOutput <= 0
  ) {
    issues.push({
      severity: 'partial',
      message: 'Выпуск 0: продукция не востребована или склад переполнен',
    });
  }

  return issues;
}

/** Compute civilization tier from authoritative active urban assets (falling back to city.buildings if none). */
function computeAssetCityCivTier(state: GameState, city: City): CivTier {
  const urbanCounts = (sector: AssetSector) =>
    (state.assets ?? [])
      .filter((a) => a.cityId === city.id && a.units > 0 && a.sector === sector)
      .reduce((s, a) => s + a.units / Math.max(1, SECTOR_DEFS[sector].starterUnits), 0);
  const b = city.buildings;
  const housing = Math.max(b.housing ?? 0, urbanCounts('housing'));
  const hospital = Math.max(b.hospital ?? 0, urbanCounts('hospital'));
  const security = Math.max(b.security_hq ?? 0, urbanCounts('security_hq'));
  const ent = Math.max(b.entertainment_hub ?? 0, urbanCounts('entertainment_hub'));
  const log = Math.max(b.city_logistics ?? 0, urbanCounts('city_logistics'));
  const wh = Math.max(b.warehouse ?? 0, urbanCounts('warehouse'));
  const ht = Math.max(b.hitech_fab ?? 0, urbanCounts('hitech_fab'));
  const cg = Math.max(b.consumer_goods_factory ?? 0, urbanCounts('consumer_goods_factory'));
  const total = housing + hospital + security + ent + log + wh + ht + cg;
  const socialDistinct = (hospital >= 1 ? 1 : 0) + (security >= 1 ? 1 : 0) + (ent >= 1 ? 1 : 0);

  const meets = (tier: CivTier, scale: number): boolean => {
    if (tier === 3) return total >= 9 * scale && ht >= 1 && socialDistinct === 3;
    if (tier === 2) return total >= 6 * scale && socialDistinct >= 2;
    if (tier === 1) return total >= 4 * scale && socialDistinct >= 1;
    return true;
  };
  let calc: CivTier = 0;
  if (meets(3, 1)) calc = 3;
  else if (meets(2, 1)) calc = 2;
  else if (meets(1, 1)) calc = 1;

  const prev = city.civTier ?? 0;
  for (let tier = prev; tier > calc; tier = (tier - 1) as CivTier) {
    if (meets(tier, 0.85)) return tier;
  }
  return calc;
}

/** Find villages connected to `city` using the shared road/distance rule. */
function findConnectedVillagesForCity(
  state: GameState,
  city: City,
  tradedVillageIds?: Set<string>
): Village[] {
  const result: Village[] = [];
  for (const v of state.villages ?? []) {
    if (tradedVillageIds?.has(v.id)) continue;
    const tile = state.tiles[v.y * state.width + v.x];
    // Village trade is strictly restricted to controlled territory.
    if (!tile || tile.owner !== city.owner) continue;
    if (city.owner < 0 && tile.regionCityId !== city.id) continue;
    const hasRoadNear =
      hasAnyRoadEdge(state.roadEdges, v.x, v.y, state.width, state.height) ||
      getNeighbors(v.x, v.y, state.width, state.height).some(([nx, ny]) =>
        hasAnyRoadEdge(state.roadEdges, nx, ny, state.width, state.height)
      );
    const maxDist = hasRoadNear ? 14 : 9;
    const dist = hexDistance(v.x, v.y, city.x, city.y, state.width);
    if (dist > maxDist) continue;
    // Prefer the closest city with matching owner when multiple cities are in range
    const isBest = !state.cities.some((other) => {
      if (other.id === city.id) return false;
      if (other.owner !== tile.owner) return false;
      if (other.owner < 0 && tile.regionCityId !== other.id) return false;
      const od = hexDistance(v.x, v.y, other.x, other.y, state.width);
      if (od > maxDist) return false;
      return od < dist || (od === dist && (other.pop > city.pop || (other.pop === city.pop && other.id < city.id)));
    });
    if (isBest) result.push(v);
  }
  return result;
}

/**
 * Resolve one city's deterministic PropertyAsset economy turn:
 * 1) Snapshot opening stock & allocate workforce, energy, and opening physical inputs.
 * 2) Produce goods into city warehouses (NO automatic credit creation — pay strictly on sale!).
 * 3) Settle real buyers: citizen retail (food/water/heating/fuel), closed-loop village trade,
 *    urban/defense services, and asset-to-asset inputs + energy/logistics tariffs.
 * 4) Pay wages, upkeep, sales tax, income tax, policy subsidies, dividends, and hard loss downsizing.
 * 5) Update QoL, civTier, demographics (births/deaths/starvation/overcrowding/pop), privateConfidence.
 * 6) Run payback-driven investment scaled by privateConfidence.
 * 7) Soft-step dynamic market prices & authoritative marketStats.
 */
export interface PlannedPoliceRefund {
  owner: OwnerKey;
  amountCents: number;
}

/**
 * Split a police escrow remainder into refund transfers while suppressing ledger
 * dust: shares below `minCents` are folded into the largest payable refund, and a
 * total remainder below the threshold is kept in escrow (empty plan).
 */
export function planPoliceRemainderRefunds(
  remCash: number,
  paidByOwner: Record<OwnerKey, number>,
  contributors: OwnerKey[],
  minCents = POLICE_REFUND_MIN_CENTS
): PlannedPoliceRefund[] {
  const cash = Math.max(0, Math.trunc(remCash));
  if (cash <= 0 || contributors.length === 0) return [];
  const threshold = Math.max(1, Math.trunc(minCents));
  const split = splitProportionalCents(cash, paidByOwner, { order: contributors });
  const entries: PlannedPoliceRefund[] = [];
  for (const owner of contributors) {
    const amountCents = Math.max(0, Math.trunc(split[owner] ?? 0));
    if (amountCents <= 0) continue;
    entries.push({ owner, amountCents });
  }
  if (entries.length === 0) return [];
  const total = entries.reduce((sum, entry) => sum + entry.amountCents, 0);
  if (total < threshold) return [];
  const payable = entries.filter((entry) => entry.amountCents >= threshold);
  if (payable.length > 0) {
    const primary = payable.reduce(
      (best, entry) => (entry.amountCents > best.amountCents ? entry : best),
      payable[0]
    );
    const dust = entries
      .filter((entry) => entry.amountCents < threshold)
      .reduce((sum, entry) => sum + entry.amountCents, 0);
    if (dust > 0) primary.amountCents += dust;
    return payable;
  }
  const primary = entries.reduce(
    (best, entry) => (entry.amountCents > best.amountCents ? entry : best),
    entries[0]
  );
  return [{ ...primary, amountCents: total }];
}

export function runCityPropertyTurn(
  state: GameState,
  city: City,
  options?: {
    logistics?: LogisticsSnapshot;
    ledger?: MoneyTransferRecord[];
    allowAIExpansion?: boolean;
    /** If true, state treasury also invests in profitable assets (AI faction cities). */
    allowStateInvestment?: boolean;
    /** Shared set so each village trades with at most one city per global pass. */
    tradedVillageIds?: Set<string>;
    /** If true, caller advances player staged constructions in a global FIFO pass across all cities. */
    deferPlayerConstructions?: boolean;
    /** Optional audit wrapper that tags and checkpoints subphases inside the economy turn. */
    runInStage?: <T>(stage: MoneyFlowStage, fn: () => T) => T;
    /** Shared cap for optional human state-investment autopilot across cities. */
    stateInvestmentBudgetRef?: { remainingCents: number };
    /** Optional observer for the structured policy intent stream (tests/diagnostics). */
    intentObserver?: (intent: PropertyIntent) => void;
    /** Suppress persistent AI decision journal (used during deterministic world pre-simulation). */
    suppressJournal?: boolean;
    /** Deterministic world bootstrap pre-simulation flag (keeps legacy initialization behavior). */
    startupBootstrap?: boolean;
  }
): CityTurnSummary {
  ensureStateMoneyCents(state);
  ensureCityMarketPricesCents(city);
  normalizeLegacyPoliceAssets(state);

  const openingRecyclerPricesCents: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const rk of RECYCLER_PHYSICAL_KEYS) {
    openingRecyclerPricesCents[rk] = getCityMarketPriceCents(city, rk);
  }
  const openingRecyclerFactors = computeRecyclerOutputFactors(city, openingRecyclerPricesCents);

  const isNeutral = city.owner < 0;
  const startupBootstrap = Boolean(options?.startupBootstrap);
  const allowZeroLogisticsUtilization = !startupBootstrap;
  const ledger = options?.ledger;
  const runInStage =
    options?.runInStage ??
    (<T,>(stage: MoneyFlowStage, fn: () => T): T => withMoneyTransferStage(stage, fn));
  const riverSet = new Set(state.riverEdges);
  const moneyBefore = isNeutral ? sumCityMoneyCents(state, city.id) : sumAllMoneyCents(state);
  let villageNetInflowCents = 0;
  let recyclerCreditsProducedCents = 0;

  const summary: CityTurnSummary = {
    cityId: city.id,
    energyProduced: 0,
    energyRequired: 0,
    energyRatio: 1,
    pubEnergyProduced: 0,
    privEnergyProduced: 0,
    pubEnergyRequired: 0,
    privEnergyRequired: 0,
    pubEnergyAllocated: 0,
    privEnergyAllocated: 0,
    pubEnergyRatio: 1,
    privEnergyRatio: 1,
    workersAvailable: Math.round(city.pop * WORKFORCE_PARTICIPATION),
    workersAllocated: 0,
    workersNeeded: 0,
    publicWorkers: 0,
    privateWorkers: 0,
    publicJobsNeeded: 0,
    privateJobsNeeded: 0,
    unemployed: 0,
    openJobs: 0,
    housingCap: 0,
    foodPhysicalDeficit: 0,
    foodAffordabilityDeficit: 0,
    waterPhysicalDeficit: 0,
    waterAffordabilityDeficit: 0,
    lisGenerated: 0,
    lisUsed: 0,
    totalRevenueCents: 0,
    totalWagesCents: 0,
    publicWagesCents: 0,
    privateWagesCents: 0,
    stateWageTopupCents: 0,
    stateWageSavingsCents: 0,
    wageSwitchedWorkers: 0,
    wageSwitchedDirection: 'none',
    wageSwitchCapWorkers: Math.max(0, Math.floor(Math.round(city.pop * WORKFORCE_PARTICIPATION) * LABOR_WAGE_SWITCH_CAP_PCT)),
    totalUpkeepCents: 0,
    totalTaxCents: 0,
    totalDividendsCents: 0,
    totalLossInjectionsCents: 0,
    totalInvestmentsCents: 0,
    totalInputSpendCents: 0,
    totalEnergyTariffCents: 0,
    totalLogisticsTariffCents: 0,
    citizenRetailCents: 0,
    incomeTaxCents: 0,
    cottageWorkers: 0,
    cottageInputResource: null,
    cottageInputConsumed: 0,
    cottageGoodsProduced: 0,
    cottageInputPaidCents: 0,
    subsidyCents: 0,
    villageTradeBuyCents: 0,
    villageTradeSellCents: 0,
    villageTradeVolume: 0,
    salvagedCreditsCents: 0,
    subsistenceFoodConsumed: 0,
    subsistenceWaterConsumed: 0,
    subsistenceCreditsCents: 0,
    assetsClosed: 0,
    anyLossDownsized: false,
    assetsExpanded: 0,
    assetsOpened: 0,
    driftCents: 0,
    produced: {},
    consumed: {},
    publicProduced: {},
    publicConsumed: {},
    privateProduced: {},
    privateConsumed: {},
    deficits: {},
    pressures: {},
  };
  const obligationDueCents: Record<OwnerKey, number> = {
    state: 0,
    workers: 0,
    specialists: 0,
    elites: 0,
  };
  const obligationPaidCents: Record<OwnerKey, number> = {
    state: 0,
    workers: 0,
    specialists: 0,
    elites: 0,
  };

  const flowBreakdowns: CityResourceFlowBreakdowns = {
    publicSources: {},
    publicSinks: {},
    privateSources: {},
    privateSinks: {},
  };
  const recordFlow = (
    bucket: Partial<Record<PhysicalResourceKey, ResourceBreakdownItem[]>>,
    rk: PhysicalResourceKey,
    label: string,
    detail: string | undefined,
    amount: number,
    tone: 'pos' | 'neg'
  ) => {
    if (amount <= 1e-6) return;
    let list = bucket[rk];
    if (!list) {
      list = [];
      bucket[rk] = list;
    }
    const existing = list.find((item) => item.label === label && item.detail === detail && item.tone === tone);
    if (existing) {
      existing.amount += amount;
    } else {
      list.push({ label, detail, amount, tone });
    }
  };

  ensureCityWarehouse(city);

  // --- STEP 1: Snapshot Opening Stock (strictly from end of previous turn!) ---
  const openingPub: Partial<Record<PhysicalResourceKey, number>> = {};
  const openingPriv: Partial<Record<PhysicalResourceKey, number>> = {};
  const openingStock: Partial<Record<PhysicalResourceKey, number>> = {};
  const privStockGrowing: Partial<Record<PhysicalResourceKey, boolean>> = {};
  const prevPrivateStockSnapshot = city.lastPrivateStock;
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const pub = getWarehouseTotal(city, key, 'state');
    const priv = getWarehouseTotal(city, key, 'privateTotal');
    openingPub[key] = pub;
    openingPriv[key] = priv;
    openingStock[key] = pub + priv;
    const prevPriv = prevPrivateStockSnapshot?.[key];
    privStockGrowing[key] = prevPriv !== undefined && priv > prevPriv + 1e-6;
  }
  city.lastPrivateStock = { ...openingPriv };
  const availableInputs: Partial<Record<PhysicalResourceKey, number>> = { ...openingStock };
  const freshOutput = makeFreshOutputRegistry();
  const prevStateRetailRevenueCents = city.lastStateRetailRevenueCents ?? {};
  const stateRetailRevenueCents: Partial<Record<PhysicalResourceKey, number>> = {};
  const stateProducerPaymentsCents: Partial<Record<PhysicalResourceKey, number>> = {};

  // State-owned retail producers must not buy expensive inputs to fill an already
  // over-covered state warehouse when the previous turn had no retail sales demand.
  for (const a of state.assets ?? []) {
    if (a.cityId !== city.id || a.units <= 0 || isAssetPausedForTurn(a)) continue;
    if (!isStateRetailSurplusStalled(city, a, prevStateRetailRevenueCents)) continue;
    if (isSoleVitalSourceAtRisk(state, city, a)) {
      a.targetUtilization = Math.max(VITAL_MIN_UTILIZATION, Math.min(a.targetUtilization ?? 1, VITAL_MIN_UTILIZATION));
      continue;
    }
    applyAutoPauseState(state, a, 'surplus');
  }

  // Idle assets with zero input coverage and zero output last turn must not reserve
  // workers or energy while they are unable to produce. They are re-enabled as soon
  // as every required physical input is back in stock with some funding available.
  const idleZeroOutputAssetIds = new Set<string>();
  for (const a of state.assets ?? []) {
    if (a.cityId !== city.id || a.units <= 0 || isAssetPausedForTurn(a)) continue;
    if ((a.lastInputRatio ?? 1) > 1e-6) continue;
    if ((a.lastOutput ?? 0) > 0.05) continue;
    const def = SECTOR_DEFS[a.sector];
    // Critical logistics capacity must stay staffed even while temporarily cut off from
    // inputs; zeroing its workers would drop lisGenerated to 0 and keep the city disconnected.
    if (isLogisticsContinuitySector(a.sector)) continue;
    const steelIsUpkeepOnly = isSteelUpkeepOnlySector(a.sector);
    const inputEntries = Object.entries(def.inputsPerUnit).filter(
      ([rk, perUnit]) => (perUnit ?? 0) > 0 && !(steelIsUpkeepOnly && rk === 'steel')
    );
    if (inputEntries.length === 0 && !steelIsUpkeepOnly) continue;
    const allInputsStockedNow = inputEntries.every(
      ([rk]) => (availableInputs[rk as PhysicalResourceKey] ?? 0) > 1e-6
    );
    if (allInputsStockedNow) {
      const anyCash = Math.max(0, a.cashCents ?? 0) > 0;
      const liveOwners = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
      const anyOwnerFunds = liveOwners.some((owner) => {
        const w = getOwnerWallet(city, owner);
        return w ? getWalletBalanceCents(state, w) > 0 : false;
      });
      if (anyCash || anyOwnerFunds) continue;
    }
    idleZeroOutputAssetIds.add(a.id);
  }

  // Detect active city energy deficit before Step 2 using non-power consumers'
  // energy demand vs active non-stalled power plant capacity. Power plants never
  // block themselves on their own previous lastEnergyAllocated.
  let activeNonPowerEnergyNeedForResume = 0;
  let activePowerCapacityForResume = 0;
  for (const cand of state.assets ?? []) {
    if (cand.cityId !== city.id || cand.units <= 0 || isAssetPausedForTurn(cand)) continue;
    const cDef = SECTOR_DEFS[cand.sector];
    const cLoad = getAssetEffectiveLoadRatio(cand, isNeutral, allowZeroLogisticsUtilization).effectiveRatio;
    if (cDef.energyNeedPerUnit > 0) {
      const cReserve = getReserveRatioForAsset(state, cand);
      activeNonPowerEnergyNeedForResume += cand.units * cLoad * assetEnergyNeedPerUnit(cand.sector, cReserve);
    }
    if (cDef.energyProdPerUnit > 0) {
      const stalled = (cand.lastInputRatio ?? 1) <= 1e-6 && (cand.lastOutput ?? 0) <= 0.05;
      if (!stalled) {
        activePowerCapacityForResume +=
          cand.units *
          cLoad *
          cDef.energyProdPerUnit *
          (cand.sector === 'solar_panel' ? getSolarEfficiency(state.planet) : 1);
      }
    }
  }
  const prevEnergyBreak = city.lastEnergyFlowBreakdowns;
  const prevEnergyDeficit = Boolean(
    prevEnergyBreak && prevEnergyBreak.energyRequired > prevEnergyBreak.energyProduced + 1e-6
  );
  const hasEnergyDeficitForPower =
    activeNonPowerEnergyNeedForResume > 1e-6 &&
    (activeNonPowerEnergyNeedForResume > activePowerCapacityForResume + 1e-6 || prevEnergyDeficit);

  // Auto-resume candidates are evaluated here against opening stock/funding, but the
  // actual unpause is applied only AFTER this turn's production/settlement loop.
  // A paused asset must never spend input_funding/loss_call or produce output in the
  // same turn it was still paused. Idle-paused assets require several consecutive
  // ready turns to break pause/resume flip-flop; loss-paused assets are rechecked
  // against current market prices and resume once their estimated margin is positive.
  // Exception: idle-paused power plants during an active energy deficit unpause
  // immediately once fuel/inputs and funding are available so they produce energy
  // before Step 2d allocates energy to consumers.
  const pendingAutoResumeAssetIds: string[] = [];
  for (const a of state.assets ?? []) {
    if (a.cityId !== city.id || a.units <= 0 || !a.paused || !a.autoPaused) continue;
    if (a.autoPausedReason === 'loss') {
      // Neutral glacier pumps with a persistent loss and ample physical water stock
      // stay loss-paused until the reserve actually tightens, preventing the
      // pause/resume oscillation that keeps draining private loss_call.
      if (
        !startupBootstrap &&
        isNeutral &&
        a.sector === 'glacier_water' &&
        hasAmplePhysicalWaterReserve(state, city)
      ) {
        a.autoResumeReadyTurns = 0;
        continue;
      }
      // Never leave the sole private water producer loss-paused while private water
      // stock is below the safety threshold: private farms depend on its output.
      if (!startupBootstrap && isSolePrivateWaterSourceAtRisk(state, city, a)) {
        a.autoResumeReadyTurns = 0;
        pendingAutoResumeAssetIds.push(a.id);
        continue;
      }
      // Recheck loss-paused assets against current prices/tariffs/wages/upkeep.
      // Require ASSET_AUTO_RESUME_READY_TURNS consecutive profitable checks so a
      // one-turn price rebound cannot restart a loss-maker and trigger another
      // loss_call/pause flip-flop. A surplus-stalled state warehouse also blocks resume.
      const unitEconomicsPositive = isAssetProfitableAtCurrentPricesNow(state, city, a);
      const retailSurplusStalled = isStateRetailSurplusStalled(
        city,
        a,
        prevStateRetailRevenueCents
      );
      if (unitEconomicsPositive && !retailSurplusStalled) {
        const readyTurns = Math.max(0, Math.trunc(a.autoResumeReadyTurns ?? 0)) + 1;
        a.autoResumeReadyTurns = readyTurns;
        if (readyTurns >= ASSET_AUTO_RESUME_READY_TURNS) {
          pendingAutoResumeAssetIds.push(a.id);
        }
      } else {
        a.autoResumeReadyTurns = 0;
      }
      continue;
    }
    if (a.autoPausedReason === 'surplus') {
      if (isStateRetailSurplusStalled(city, a, prevStateRetailRevenueCents)) {
        a.autoResumeReadyTurns = 0;
        continue;
      }
    }
    const def = SECTOR_DEFS[a.sector];
    const eqTot = totalEquityCents(a.equityCents);
    const stateShare = isNeutral || eqTot <= 0 ? 0 : Math.max(0, Math.min(1, a.equityCents.state / eqTot));
    const isIdlePowerUnderDeficit =
      a.autoPausedReason === 'idle' && isPowerPlantSector(a.sector) && hasEnergyDeficitForPower;
    const access = getInputBuyMaterialAccessOptions(stateShare, false, 0, {
      allowPowerDeficitStateStock: isIdlePowerUnderDeficit,
    });
    const buyerKey: OwnerKey = stateShare >= 1 ? 'state' : 'elites';
    const liveSellerKeys = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
    let inputsReady = true;
    let bundleCostCents = 0;
    const steelIsUpkeepOnly = isSteelUpkeepOnlySector(a.sector);
    for (const [rkRaw, perUnit] of Object.entries(def.inputsPerUnit)) {
      if ((perUnit ?? 0) <= 0) continue;
      if (steelIsUpkeepOnly && rkRaw === 'steel') continue;
      const rk = rkRaw as PhysicalResourceKey;
      const fullNeedUnits = toStockUnits(a.units * perUnit);
      let accessibleUnits = 0;
      for (const sellerKey of liveSellerKeys) {
        accessibleUnits += getMaterialKeyAvailUnits(city, buyerKey, sellerKey, rk, state, access);
      }
      // Require a non-trivial share of the full bundle so the resumed asset is not
      // classified as zero-input halted again in the same turn.
      const minUsableUnits = Math.max(1, Math.floor(fullNeedUnits * 0.25));
      if (accessibleUnits < minUsableUnits) {
        inputsReady = false;
        break;
      }
      bundleCostCents += calcCostCents(fullNeedUnits, getCityMarketPriceCents(city, rk));
    }
    if (inputsReady && (def.forestTimberPerUnit ?? 0) > 0) {
      const tile = getTileByHexId(state, a.hexId);
      const radius = getWoodAssetRadius(a.units);
      if (getTotalForestTimberInRadius(state, tile ?? undefined, radius) <= 1e-6) {
        inputsReady = false;
      }
    }
    if (inputsReady && bundleCostCents > 0) {
      const liveOwners = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
      const minBudgetCents = Math.max(1, Math.ceil(bundleCostCents * 0.25));
      const shares = splitEquityCentsForCity(city, minBudgetCents, a.equityCents, liveOwners, {
        excludeState: isNeutral,
      });
      let fundingAvailable = Math.min(
        Math.max(0, Math.trunc(a.cashCents ?? 0)),
        bundleCostCents
      );
      for (const owner of OWNER_STOCK_ORDER) {
        const share = Math.max(0, Math.trunc(shares[owner] ?? 0));
        if (share <= 0) continue;
        const wallet = getOwnerWallet(city, owner);
        if (!wallet) continue;
        const balance = Math.max(0, Math.trunc(getWalletBalanceCents(state, wallet)));
        const usable =
          owner === 'state'
            ? balance
            : Math.floor(balance * LOSS_CALL_MAX_POOL_SHARE_PER_TURN);
        fundingAvailable += Math.min(share, usable);
      }
      if (fundingAvailable < minBudgetCents) inputsReady = false;
    }
    if (inputsReady) {
      if (isIdlePowerUnderDeficit) {
        applyAutoResumeState(state, a);
        idleZeroOutputAssetIds.delete(a.id);
        activePowerCapacityForResume +=
          a.units *
          getAssetEffectiveLoadRatio(a, isNeutral, allowZeroLogisticsUtilization).effectiveRatio *
          def.energyProdPerUnit *
          (a.sector === 'solar_panel' ? getSolarEfficiency(state.planet) : 1);
      } else {
        const readyTurns = Math.max(0, Math.trunc(a.autoResumeReadyTurns ?? 0)) + 1;
        a.autoResumeReadyTurns = readyTurns;
        if (readyTurns >= ASSET_AUTO_RESUME_READY_TURNS) {
          pendingAutoResumeAssetIds.push(a.id);
        }
      }
    } else {
      a.autoResumeReadyTurns = 0;
    }
  }
  // Neutral cities have no treasury safety net. A glacier pump that already posted a
  // loss while the city still has an ample physical water reserve is paused before it
  // spends another turn on wages/loss_call. If the reserve tightens below the ample
  // threshold, it resumes immediately so a real water deficit is never unprotected.
  if (!startupBootstrap && isNeutral && (state.turn ?? 1) >= 2) {
    const ampleWaterReserve = hasAmplePhysicalWaterReserve(state, city);
    for (const a of state.assets ?? []) {
      if (a.cityId !== city.id || a.sector !== 'glacier_water' || a.units <= 0) continue;
      if (a.paused) {
        if (a.autoPaused && a.autoPausedReason === 'loss') {
          if (!ampleWaterReserve) {
            applyAutoResumeState(state, a);
          } else {
            a.autoResumeReadyTurns = 0;
          }
        }
        continue;
      }
      if (ampleWaterReserve && (a.lossStreak ?? 0) >= 1) {
        a.targetUtilization = Math.max(
          VITAL_MIN_UTILIZATION,
          Number(((a.targetUtilization ?? 1) - 0.25).toFixed(2))
        );
        // Never auto-pause the only working water source while the city faces a
        // local deficit or next-turn risk; keep it running at reduced load instead.
        if (isSoleVitalSourceAtRisk(state, city, a)) {
          a.autoResumeReadyTurns = 0;
          continue;
        }
        applyAutoPauseState(state, a, 'loss');
      }
    }
  }

  // Paused assets do not operate this turn: release stale workforce/energy allocations, output, and turn flows.
  for (const a of state.assets ?? []) {
    if (a.cityId === city.id && isAssetPausedForTurn(a)) {
      clearInactiveAssetAllocations(a, true);
    }
  }

  // Collect active assets belonging to this city
  const cityAssets = (state.assets ?? []).filter(
    (a) => a.cityId === city.id && a.units > 0 && !isAssetPausedForTurn(a)
  );

  // Reset per-class turn flow telemetry and ensure classes exist
  const cityClasses = ensureCityClasses(city);
  resetCityClassTurnTelemetry(city);
  const activeClassKeys: SocialClassKey[] = ALL_CLASSES.filter((ck) => Boolean(cityClasses[ck]));
  const primaryClassKey: SocialClassKey | null = activeClassKeys.includes('workers')
    ? 'workers'
    : activeClassKeys[0] ?? null;

  const neutralPrivateFallback = (): OwnerKey => {
    const livePrivate = PRIVATE_OWNER_ORDER.filter((k) => getLiveOwnerKeys(city, { includeState: false, state }).includes(k));
    if (livePrivate.length > 0) return livePrivate[livePrivate.length - 1];
    return 'workers';
  };

  // Guard: neutral cities MUST have state equity === 0 (legacy state equity moves to a live private class)
  if (isNeutral) {
    for (const a of cityAssets) {
      const target = neutralPrivateFallback();
      if (a.equityCents.state > 0) {
        a.equityCents[target] += a.equityCents.state;
        a.equityCents.state = 0;
      }
      if (a.investmentBufferByOwnerCents && a.investmentBufferByOwnerCents.state > 0) {
        a.investmentBufferByOwnerCents[target] += a.investmentBufferByOwnerCents.state;
        a.investmentBufferByOwnerCents.state = 0;
      }
      if (a.legacyBufferAlreadyInEquityCents && a.legacyBufferAlreadyInEquityCents.state > 0) {
        a.legacyBufferAlreadyInEquityCents[target] += a.legacyBufferAlreadyInEquityCents.state;
        a.legacyBufferAlreadyInEquityCents.state = 0;
      }
    }
  }

  // --- STEP 2: Explicit Priority Allocator (Workforce, Energy, Opening Physical Inputs) ---
  const byPriority: Record<AssetPriority, PropertyAsset[]> = {
    1: [],
    2: [],
    3: [],
    4: [],
    5: [],
  };
  for (const a of cityAssets) {
    byPriority[SECTOR_DEFS[a.sector].priority].push(a);
  }

  let workersLeft = summary.workersAvailable;
  const allocatedWorkers = new Map<string, number>();
  const neededWorkers = new Map<string, number>();
  const allocatedInputRatio = new Map<string, number>();
  // Physical stock availability before affordability limits; persisted separately so
  // the UI never reports a cash/funding block as a raw-material shortage.
  const allocatedInputPhysicalRatio = new Map<string, number>();
  const getAssetLaborRatio = (a: PropertyAsset): number => {
    const fullWorkersNeeded = Math.max(0, a.units * SECTOR_DEFS[a.sector].workersPerUnit);
    if (fullWorkersNeeded <= 0) return 1;
    return Math.max(0, Math.min(1, (allocatedWorkers.get(a.id) ?? 0) / fullWorkersNeeded));
  };
  const allocatedEnergy = new Map<string, number>();
  const neededEnergy = new Map<string, number>();
  const assetSiteMult = new Map<string, number>();
  const assetLisEff = new Map<string, number>();
  const assetReserveRatio = new Map<string, number>();
  const assetEnergyProd = new Map<string, number>();
  const assetLisGen = new Map<string, number>();
  const assetLisDemand = new Map<string, number>();
  const assetInputConsumed = new Map<string, Partial<Record<PhysicalResourceKey, number>>>();
  const inputHoldUnits: Partial<Record<PhysicalResourceKey, Partial<Record<OwnerKey, number>>>> = {};
  const plannedInputSellerUnits: Partial<Record<PhysicalResourceKey, Partial<Record<OwnerKey, number>>>> = {};
  const plannedInputFundingByAsset = new Map<string, Partial<Record<OwnerKey, number>>>();
  const plannedInputPurchasesByAsset = new Map<
    string,
    Partial<Record<PhysicalResourceKey, Partial<Record<OwnerKey, number>>>>
  >();
  const inputPurchaseOrder: string[] = [];
  const inputPurchaseOrderSet = new Set<string>();
  const remainingInputCashCentsByAsset = new Map<string, number>();
  const assetOutputQty = new Map<string, number>();
  const woodAssetsToDismiss = new Set<string>();
  const projectedFreshInputUnits: Partial<Record<PhysicalResourceKey, Partial<Record<OwnerKey, number>>>> = {};
  const projectedFreshCapacityRemaining: Partial<Record<PhysicalResourceKey, { state: number; private: number }>> = {};
  const assetHeatCapacity = new Map<string, number>();
  const assetHeatSupplied = new Map<string, number>();
  const assetRevenueCents = new Map<string, number>();
  const assetSteelUpkeepEffMult = new Map<string, number>();
  const assetSteelUpkeepReservedUnits = new Map<string, number>();

  const recordAssetInput = (assetId: string, rk: PhysicalResourceKey, amt: number) => {
    if (amt <= 0) return;
    if (!inputPurchaseOrderSet.has(assetId)) {
      inputPurchaseOrderSet.add(assetId);
      inputPurchaseOrder.push(assetId);
    }
    let map = assetInputConsumed.get(assetId);
    if (!map) {
      map = {};
      assetInputConsumed.set(assetId, map);
    }
    map[rk] = (map[rk] ?? 0) + amt;
  };

  const civTier = computeAssetCityCivTier(state, city);
  const tMeta = CIV_TIER_META[civTier];
  const latitude = state.height > 1 ? Math.abs((city.y / (state.height - 1)) * 2 - 1) : 0;
  const climateHeatMult = getHeatDemandMult(state, city);
  const openingMarketPop = getCityMarketPopulation(state, city);
  const openingHeatBalance = computeCityHeatBalance(state, city, {
    marketPop: openingMarketPop.marketPop,
    civTier,
    riverSet,
  });
  const popK = city.pop / 1000;

  const foodNeed = openingMarketPop.marketPopK * 2.0;
  const waterNeed = openingMarketPop.marketPopK * 1.0;
  const heatNeed = openingHeatBalance.heatDemand;
  const fuelNeed = openingMarketPop.marketPopK * tMeta.fuelPer1k;

  const getEstDemandPerTurn = (rk: PhysicalResourceKey): number => {
    const prevCons = city.marketStats?.[rk]?.localCons ?? 0;
    const avgCons = city.avgConsumption?.[rk] ?? 0;
    let popBase = 0;
    if (rk === 'food') popBase = foodNeed;
    else if (rk === 'water') popBase = waterNeed;
    else if (rk === 'fuel') popBase = fuelNeed;
    else if (rk === 'coal') popBase = openingHeatBalance.coalNeed;
    return Math.max(popBase, avgCons, prevCons);
  };
  const getOpeningTurnsCover = (rk: PhysicalResourceKey): number => {
    const dem = getEstDemandPerTurn(rk);
    const stock = Math.max(0, openingStock[rk] ?? 0);
    if (dem <= 0.01) return stock > 0.01 ? Infinity : 0;
    return stock / dem;
  };
  const prevDeficits = city.logisticsStats?.deficits ?? {};
  // Critical food minimum was computed early, before lifecycle auto-resume/idle handling.

  // 2a. Precompute site multipliers, logistics efficiency & reserve ratios so
  //     critical minimum vital worker slices are exact.
  for (const a of cityAssets) {
    const tile = getTileByHexId(state, a.hexId);
    const site = evaluateAssetSite(state, city, a.sector, tile ?? null, riverSet, a.resource);
    assetSiteMult.set(a.id, site.valid ? site.siteMult : 0);
    assetReserveRatio.set(a.id, site.reserveRatio);
    let lisEff = 1;
    if (!SECTOR_DEFS[a.sector].isUrban && tile && options?.logistics) {
      const info = options.logistics.hexes[hexKey(tile.x, tile.y)];
      if (info) lisEff = Math.max(0.15, Math.min(1, info.efficiency));
    }
    assetLisEff.set(a.id, lisEff);
  }

  // 2b. Dynamic utilization throttling for unprofitable, heavily overstocked assets
  //     (revenue < operatingCost && turnsCover > 20, OR any lossStreak > 0 while
  //     turnsCover is high AND private stock is still growing -> lower target hiring).
  //     Hysteresis recovers gradually once cover < 12, or asset is profitable and cover < 15.
  //     Logistics-capacity assets are instead sized to the city's actual LIS demand so
  //     loss-making stations do not keep paying full staff/inputs for unused capacity.
  let cityLisDemandForSizing = 0;
  let throttledLisCapacity = 0;
  let unthrottledLisCapacity = 0;
  for (const a of cityAssets) {
    const def = SECTOR_DEFS[a.sector];
    if (def.lisDemandPerUnit > 0) {
      cityLisDemandForSizing += def.lisDemandPerUnit * a.units;
    }
    if (def.lisGenPerUnit > 0) {
      const cap = def.lisGenPerUnit * a.units;
      if (isLogisticsThrottleCandidate(a)) throttledLisCapacity += cap;
      else unthrottledLisCapacity += cap;
    }
  }
  const requiredLisCapacity = cityLisDemandForSizing * LOGISTICS_CAPACITY_RESERVE_MULT;
  const requiredThrottledLisCapacity = Math.max(0, requiredLisCapacity - unthrottledLisCapacity);
  const logisticsThrottleRatio =
    throttledLisCapacity > 1e-6
      ? startupBootstrap
        ? Math.max(0.1, Math.min(1, requiredThrottledLisCapacity / throttledLisCapacity))
        : requiredThrottledLisCapacity <= 1e-6
          ? 0
          : Math.max(
              LOGISTICS_THROTTLE_MIN_UTIL,
              Math.min(1, requiredThrottledLisCapacity / throttledLisCapacity)
            )
      : 1;
  const targetWorkersByAsset = new Map<string, number>();
  for (const a of cityAssets) {
    const def = SECTOR_DEFS[a.sector];
    const outRes = getAssetOutputResource(a);
    const prevLoss =
      (a.lastOperatingCostCents ?? 0) > 0 &&
      isAssetOperatingLoss(a.lastRevenueCents ?? 0, a.lastOperatingCostCents ?? 0);
    const cover = outRes ? getOpeningTurnsCover(outRes) : 0;
    const stock = outRes ? Math.max(0, openingStock[outRes] ?? 0) : 0;
    const target = outRes ? getCityResourceStockTarget(state, city, outRes) : 0;
    const overstocked =
      Boolean(outRes) &&
      (cover > 15 || (target > 0 && stock > target * OVERPRODUCTION_STOCK_TARGET_MULT));
    const hasPrevPrivateStock = outRes ? prevPrivateStockSnapshot?.[outRes] !== undefined : false;
    const prevMarketStat = outRes ? city.marketStats?.[outRes] : undefined;
    const prevTurnPrivateNetGrowth = prevMarketStat
      ? (prevMarketStat.privateProd ?? 0) - (prevMarketStat.privateCons ?? 0) > 1e-6
      : false;
    const hasPrevPublicFlow =
      prevMarketStat?.publicProd !== undefined || prevMarketStat?.publicCons !== undefined;
    const prevTurnPublicNetGrowth = hasPrevPublicFlow
      ? (prevMarketStat?.publicProd ?? 0) - (prevMarketStat?.publicCons ?? 0) > 1e-6
      : false;
    // Track both private and public warehouse growth: a state-owned overproducer
    // accumulates stock in the public key, so private-only growth misses its losses.
    const privateStockGrowing = outRes
      ? hasPrevPrivateStock
        ? privStockGrowing[outRes] === true
        : prevTurnPrivateNetGrowth ||
          ((a.lossStreak ?? 0) >= 3 && (openingPriv[outRes] ?? 0) > 1e-6)
      : false;
    const publicStockGrowing = outRes
      ? hasPrevPublicFlow
        ? prevTurnPublicNetGrowth
        : (a.lossStreak ?? 0) >= 3 && (openingPub[outRes] ?? 0) > 1e-6
      : false;
    const stockGrowing = startupBootstrap
      ? privateStockGrowing
      : privateStockGrowing || publicStockGrowing;
    const persistentOverstockLoss =
      Boolean(outRes) && (a.lossStreak ?? 0) > 0 && overstocked && stockGrowing;
    const highSurplus =
      Boolean(outRes) &&
      cover > 20 &&
      (target <= 0 || stock > target * OVERPRODUCTION_STOCK_TARGET_MULT);
    // Neutral cities have no treasury safety net, so persistent loss-makers must
    // throttle rather than drain owners indefinitely. Do not throttle a producer
    // whose output is currently scarce: cutting its workforce would deepen the
    // shortage and lock in the very deficit that caused the loss.
    const useLiveCompetingSupply = !options?.startupBootstrap;
    const scarceOutput = assetServesScarceOutput(
      state,
      city,
      a,
      useLiveCompetingSupply,
      startupBootstrap
    );
    const neutralPersistentLoss =
      isNeutral &&
      !isLogisticsContinuitySector(a.sector) &&
      !scarceOutput &&
      (prevLoss || (a.lossStreak ?? 0) >= 3);
    const vitalSoleRisk =
      (prevLoss || (a.lossStreak ?? 0) > 0) &&
      isSoleVitalSourceAtRisk(state, city, a, summary);
    const logisticsThrottleActive = isLogisticsThrottleCandidate(a);
    let util = a.targetUtilization ?? 1;
    const lossThrottleActive =
      (prevLoss && outRes && cover > 20) ||
      persistentOverstockLoss ||
      highSurplus ||
      neutralPersistentLoss;
    const outputPriceRatio =
      outRes
        ? getCityMarketPriceCents(city, outRes) / Math.max(1, getBaseMarketPriceCents(outRes))
        : 0;
    const demandPerTurnForSafety = outRes ? getEstDemandPerTurn(outRes) : 0;
    const privateStockNow = outRes ? Math.max(0, openingPriv[outRes] ?? 0) : 0;
    const prevPrivSnapshot = outRes ? prevPrivateStockSnapshot?.[outRes] : undefined;
    const prevMarketStatForOut = outRes ? city.marketStats?.[outRes] : undefined;
    const prevPrivateFlowKnown =
      prevMarketStatForOut !== undefined &&
      (prevMarketStatForOut.privateProd !== undefined ||
        prevMarketStatForOut.privateCons !== undefined);
    const prevPrivateFlowDrawdown =
      Boolean(outRes) &&
      prevMarketStatForOut !== undefined &&
      (prevMarketStatForOut.privateCons ?? 0) >
        (prevMarketStatForOut.privateProd ?? 0) + 1e-6;
    const privateStockDeclining =
      Boolean(outRes) &&
      privateStockNow > 0.01 &&
      (prevPrivateFlowDrawdown ||
        ((prevPrivateFlowKnown || prevMarketStatForOut === undefined) &&
          typeof prevPrivSnapshot === 'number' &&
          privateStockNow < Math.max(0, prevPrivSnapshot) - 1e-6));
    const outputPriceAboveBaseThreshold =
      Boolean(outRes) && outputPriceRatio > 1.1 + 1e-9;
    const marketDemandRecoverySignal =
      !startupBootstrap &&
      Boolean(outRes) &&
      (outputPriceAboveBaseThreshold || privateStockDeclining);
    if (logisticsThrottleActive) {
      util =
        !startupBootstrap && logisticsThrottleRatio < 0.1
          ? logisticsThrottleRatio <= 1e-6
            ? 0
            : Math.min(
                1,
                Math.max(
                  LOGISTICS_THROTTLE_MIN_UTIL,
                  Math.ceil(logisticsThrottleRatio * 100 - 1e-9) / 100
                )
              )
          : Number(logisticsThrottleRatio.toFixed(2));
    } else if (
      !startupBootstrap &&
      Boolean(outRes) &&
      outputPriceAboveBaseThreshold &&
      util < 1
    ) {
      // When the market price is clearly above base (>110%), do not strangulate
      // a working producer because the public warehouse is large. Recover instead
      // of dropping into the 0.1-0.35 band.
      const step = util <= 0.35 + 1e-9 ? 0.5 : 0.25;
      util = Math.min(1, Number((util + step).toFixed(2)));
    } else if (!startupBootstrap && scarceOutput && util < 1) {
      // Real scarcity (including a recorded deficit) takes priority over loss
      // throttling: recover targetUtilization instead of strangling supply.
      util = Math.min(1, Number((util + 0.25).toFixed(2)));
    } else if (lossThrottleActive) {
      if (marketDemandRecoverySignal) {
        // Demand is recovering (price above base / private stock falling): hold or
        // raise load instead of cutting again against a large public stockpile.
        if (util < 1) {
          const step = util <= 0.100001 ? 0.5 : 0.25;
          util = Math.min(1, Number((util + step).toFixed(2)));
        }
      } else {
        const throttleTurn = state.turn ?? 1;
        const cooldownUntil = Math.max(
          0,
          Math.trunc(a.utilThrottleCooldownUntilTurn ?? 0)
        );
        // Hysteresis: after one downward step, wait for demand/price recovery
        // before allowing another cut. A sole working vital source keeps its floor.
        if (util > 0.1 + 1e-9 && (startupBootstrap || throttleTurn >= cooldownUntil)) {
          const floor = !startupBootstrap && vitalSoleRisk ? 0.5 : 0.1;
          const nextUtil = Math.max(floor, Number((util - 0.25).toFixed(2)));
          if (nextUtil < util - 1e-9) {
            util = nextUtil;
            if (!startupBootstrap) {
              a.utilThrottleCooldownUntilTurn = throttleTurn + UTIL_THROTTLE_COOLDOWN_TURNS;
            }
          }
        }
      }
    } else if (!startupBootstrap && vitalSoleRisk) {
      // The only working vital source (food/water/energy) must not be paused or
      // starved while the city has a local deficit/risk; throttle load instead.
      util = Math.max(0.1, Math.min(util, 0.5));
    } else if (util < 1 && (!outRes || cover < 12 || (!prevLoss && cover < 15))) {
      util = Math.min(1, Number((util + 0.25).toFixed(2)));
    }
    if (util >= 1 - 1e-9) {
      a.utilThrottleCooldownUntilTurn = undefined;
    }
    a.targetUtilization = util;
    const loadInfo = getAssetEffectiveLoadRatio(a, isNeutral, allowZeroLogisticsUtilization);
    const rawNeed = a.units * def.workersPerUnit;
    // For auto-sized logistics producers the load cap applies to the whole asset
    // (including state share), while still respecting a lower manual stateLoadPct.
    const effectiveLoadRatio = logisticsThrottleActive
      ? Math.min(loadInfo.effectiveRatio, util)
      : loadInfo.effectiveRatio;
    const effRatio = idleZeroOutputAssetIds.has(a.id)
      ? 0
      : Math.max(0, Math.min(1, effectiveLoadRatio));
    let targetNeed =
      effRatio >= 0.999
        ? rawNeed
        : effRatio <= 0.0001
          ? 0
          : Math.min(
              rawNeed,
              logisticsThrottleActive &&
                !startupBootstrap &&
                logisticsThrottleRatio < 0.1
                ? Math.ceil(rawNeed * effRatio - 1e-9)
                : Math.round(rawNeed * effRatio)
            );
    // Keep at least one worker on active logistics capacity so lisGenerated
    // never collapses to zero for connected buildings.
    if (logisticsThrottleActive && targetNeed <= 0 && effRatio > 0 && rawNeed > 0) {
      targetNeed = 1;
    }
    neededWorkers.set(a.id, targetNeed);
    allocatedWorkers.set(a.id, 0);
    targetWorkersByAsset.set(a.id, targetNeed);
    summary.workersNeeded += targetNeed;
  }

  // 2c. Workforce allocation by dynamic priority tiers:
  //   Tier 1: energy, logistics, critical minimum of food/water/heat;
  //           remaining farm/water/recycler (even w/ ruins.fuel > 0) ONLY if deficit or turnsCover < 12.
  //   Tier 2: critical fuel/raw extraction (coal, iron, oil, fuel refinery) with turnsCover < 5 or active deficit.
  //   Tier 3: normal extraction & surplus farms/water/recyclers (turnsCover >= 12).
  //   Tier 4: factories & other sectors.
  //   Tier 5: entertainment_hub.
  const getAssetStateShare = (a: PropertyAsset): number => {
    const eqTot = totalEquityCents(a.equityCents);
    return isNeutral || eqTot <= 0 ? 0 : Math.max(0, Math.min(1, a.equityCents.state / eqTot));
  };

  // Compute the steel protection before asset input purchases and village trade.
  // The reserve is based on viable future supply, not on whether a deposit is already discovered.
  const earlyOpeningSteelUnits = (sector: AssetSector): number => {
    const starterUnits = hexOpenTotalCostCents(sector, 0).starterUnits;
    return toStockUnits(computeAssetMaterialCost(sector, starterUnits, true, 0, 1).steel);
  };
  const earlyHasIronAsset = cityAssets.some((a) => a.sector === 'iron' && a.units > 0 && !a.paused);
  const earlyIronSite = !earlyHasIronAsset && Boolean(findCandidateHexForSector(state, city, 'iron'));
  const earlyRecyclerIronSource =
    (summary.produced.iron ?? 0) > 0.05 ||
    cityAssets.some(
      (a) => a.sector === 'recycler' && a.units > 0 && !a.paused && (a.lastOutput ?? 0) > 0.05
    );
  const earlyHasCoalLink = cityAssets.some(
    (a) => (a.sector === 'coal' || a.sector === 'charcoal_kiln') && a.units > 0 && !a.paused
  );
  const earlyHasMill = cityAssets.some((a) => a.sector === 'steel_mill' && a.units > 0 && !a.paused);
  const earlyCoalSite = !earlyHasCoalLink && Boolean(findCandidateHexForSector(state, city, 'coal'));
  const earlyKilnSite = !earlyHasCoalLink && Boolean(findCandidateHexForSector(state, city, 'charcoal_kiln'));
  const earlySteelDemand = Math.max(getCitySteelBuildDemandAvg(city), STEEL_CHAIN_FORECAST_MIN_DEMAND);
  const earlySteelChainReserveUnits = computeCriticalSteelReserveUnits({
    steelDemand: earlySteelDemand > 1e-6,
    hasIronAsset: earlyHasIronAsset,
    hasIronSite: earlyIronSite,
    hasRecyclerIronSupply: earlyRecyclerIronSource,
    hasCoalLink: earlyHasCoalLink,
    hasCoalSite: earlyCoalSite,
    hasKilnSite: earlyKilnSite,
    hasSteelMill: earlyHasMill,
    openingSteelUnits: earlyOpeningSteelUnits,
  });
  const earlyHasCgf = cityAssets.some((a) => a.sector === 'consumer_goods_factory' && a.units > 0 && !a.paused);
  const earlyCgfSteelNeed = earlyOpeningSteelUnits('consumer_goods_factory');
  const earlyHasSteelChain = earlyHasMill || earlyHasIronAsset || earlyHasCoalLink;
  const earlyGoodsNeed = !earlyHasCgf && (
    isGoodsPriceNearCeiling(city) || getCityResourceTurnsCover(state, city, 'goods') < 3
  );
  const earlyTotalSteel = toStockUnits(getWarehouseTotal(city, 'steel', 'total'));
  const earlyCgfReserveUnits = earlyGoodsNeed &&
    (earlyHasSteelChain || earlyTotalSteel >= earlyCgfSteelNeed)
    ? earlyCgfSteelNeed
    : 0;
  let earlySteelChainReserveRemaining = earlySteelChainReserveUnits;
  let earlyCgfReserveRemaining = earlyCgfReserveUnits;
  let criticalSteelReserveRemaining = earlySteelChainReserveRemaining + earlyCgfReserveRemaining;

  // Preflight every physical input against the exact seller access rules used by
  // tradeStockAtomic. Reservations are shared across assets, so the same stock
  // cannot be promised to multiple producers during the production forecast.
  const getInputSellerOrder = (a: PropertyAsset): OwnerKey[] => {
    const liveKeys = getLiveOwnerKeys(city, { includeState: city.owner >= 0, state });
    const ownKeys = OWNER_STOCK_ORDER.filter(
      (key) => liveKeys.includes(key) && Math.max(0, Math.trunc(a.equityCents[key] ?? 0)) > 0
    );
    const restKeys = OWNER_STOCK_ORDER.filter((key) => liveKeys.includes(key) && !ownKeys.includes(key));
    return ownKeys.length > 0 ? [...ownKeys, ...restKeys] : restKeys;
  };
  const initialInputFundingPoolCapCents: Record<SocialClassKey, number> = {
    workers: Math.floor(
      Math.max(0, getWalletBalanceCents(state, { kind: 'investPool', cityId: city.id, classKey: 'workers' })) *
        LOSS_CALL_MAX_POOL_SHARE_PER_TURN
    ),
    specialists: Math.floor(
      Math.max(0, getWalletBalanceCents(state, { kind: 'investPool', cityId: city.id, classKey: 'specialists' })) *
        LOSS_CALL_MAX_POOL_SHARE_PER_TURN
    ),
    elites: Math.floor(
      Math.max(0, getWalletBalanceCents(state, { kind: 'investPool', cityId: city.id, classKey: 'elites' })) *
        LOSS_CALL_MAX_POOL_SHARE_PER_TURN
    ),
  };
  const initialStateInputFundingCents = (() => {
    const wallet = getOwnerWallet(city, 'state');
    return !isNeutral && wallet
      ? Math.max(0, Math.trunc(getWalletBalanceCents(state, wallet)))
      : 0;
  })();
  const plannedInputFundingRemainingCents: Record<OwnerKey, number> = {
    state: initialStateInputFundingCents,
    workers: initialInputFundingPoolCapCents.workers,
    specialists: initialInputFundingPoolCapCents.specialists,
    elites: initialInputFundingPoolCapCents.elites,
  };
  const remainingInputFundingReserveCents: Record<OwnerKey, number> = {
    state: 0,
    workers: 0,
    specialists: 0,
    elites: 0,
  };
  const getReservedStateInputFundingCents = (): number =>
    Math.max(0, remainingInputFundingReserveCents.state);
  const getReservedInputPoolBalanceCents = (owner: SocialClassKey): number => {
    const plannedPoolDraw = Math.max(
      0,
      initialInputFundingPoolCapCents[owner] - plannedInputFundingRemainingCents[owner]
    );
    if (plannedPoolDraw <= 0 || LOSS_CALL_MAX_POOL_SHARE_PER_TURN <= 0) return 0;
    const poolRef: WalletRef = { kind: 'investPool', cityId: city.id, classKey: owner };
    const balance = Math.max(0, Math.trunc(getWalletBalanceCents(state, poolRef)));
    const currentPoolCap = Math.floor(balance * LOSS_CALL_MAX_POOL_SHARE_PER_TURN);
    const protectedPoolDraw = Math.min(plannedPoolDraw, currentPoolCap);
    return Math.min(
      balance,
      Math.ceil(protectedPoolDraw / LOSS_CALL_MAX_POOL_SHARE_PER_TURN)
    );
  };
  const getReservedInputSellerUnits = (resource: PhysicalResourceKey, sellerKey: OwnerKey): number =>
    Math.max(0, Math.trunc(plannedInputSellerUnits[resource]?.[sellerKey] ?? 0));
  const getProjectedFreshInputAvailableUnits = (
    a: PropertyAsset,
    resource: PhysicalResourceKey,
    sellerKey: OwnerKey,
    criticalReserveUnits: number,
    access: MaterialAccessOptions
  ): number => {
    const projected = Math.max(0, Math.trunc(projectedFreshInputUnits[resource]?.[sellerKey] ?? 0));
    if (projected <= 0) return 0;
    if (sellerKey !== 'state') return projected;

    const stateShare = getAssetStateShare(a);
    const saleEnabled = isStateWarehouseSaleEnabled(state, city, resource);
    if (stateShare < 1 && access.enforceStateSaleFlag && !saleEnabled) return 0;

    const openingRaw = Math.max(0, getWarehouseQty(city, resource, 'state'));
    const standardReserve =
      stateShare < 1 && saleEnabled && !access.bypassStateReserve
        ? getStateMaterialReserveUnits(state, city, resource)
        : 0;
    const openingAvailable = getMaterialKeyAvailUnits(
      city,
      stateShare >= 1 ? 'state' : 'elites',
      'state',
      resource,
      state,
      access
    );
    const projectedRaw = openingRaw + projected;
    const projectedCriticalReserve = Math.min(projectedRaw, Math.max(0, Math.trunc(criticalReserveUnits)));
    const projectedAvailable = Math.max(
      0,
      projectedRaw - Math.max(standardReserve, projectedCriticalReserve)
    );
    return Math.max(0, projectedAvailable - openingAvailable);
  };

  const getAssetInputPurchasableUnits = (
    a: PropertyAsset,
    resource: PhysicalResourceKey,
    requestedUnits: number,
    criticalReserveUnits: number,
    accessOpts?: { allowPowerDeficitStateStock?: boolean }
  ): number => {
    const requiredUnits = Math.max(0, Math.trunc(requestedUnits));
    if (requiredUnits <= 0) return 0;
    const stateShare = getAssetStateShare(a);
    const access = getInputBuyMaterialAccessOptions(stateShare, false, criticalReserveUnits, accessOpts);
    let remaining = requiredUnits;
    let purchasable = 0;
    for (const sellerKey of getInputSellerOrder(a)) {
      if (remaining <= 0) break;
      const projectedFresh = getProjectedFreshInputAvailableUnits(
        a,
        resource,
        sellerKey,
        criticalReserveUnits,
        access
      );
      const available = Math.max(
        0,
        getMaterialKeyAvailUnits(
          city,
          stateShare >= 1 ? 'state' : 'elites',
          sellerKey,
          resource,
          state,
          access
        ) + projectedFresh - getReservedInputSellerUnits(resource, sellerKey)
      );
      const ask = Math.min(available, remaining);
      if (ask <= 0) continue;
      purchasable += ask;
      remaining -= ask;
    }
    return purchasable;
  };
  const reserveAssetInputSellerUnits = (
    a: PropertyAsset,
    resource: PhysicalResourceKey,
    requestedUnits: number,
    criticalReserveUnits: number,
    accessOpts?: { allowPowerDeficitStateStock?: boolean }
  ): number => {
    let remaining = Math.max(0, Math.trunc(requestedUnits));
    if (remaining <= 0) return 0;
    const stateShare = getAssetStateShare(a);
    const access = getInputBuyMaterialAccessOptions(stateShare, false, criticalReserveUnits, accessOpts);
    let reserved = 0;
    for (const sellerKey of getInputSellerOrder(a)) {
      if (remaining <= 0) break;
      const projectedFresh = getProjectedFreshInputAvailableUnits(
        a,
        resource,
        sellerKey,
        criticalReserveUnits,
        access
      );
      const available = Math.max(
        0,
        getMaterialKeyAvailUnits(
          city,
          stateShare >= 1 ? 'state' : 'elites',
          sellerKey,
          resource,
          state,
          access
        ) + projectedFresh - getReservedInputSellerUnits(resource, sellerKey)
      );
      const ask = Math.min(available, remaining);
      if (ask <= 0) continue;
      if (!plannedInputSellerUnits[resource]) plannedInputSellerUnits[resource] = {};
      plannedInputSellerUnits[resource]![sellerKey] =
        getReservedInputSellerUnits(resource, sellerKey) + ask;
      if (!plannedInputPurchasesByAsset.has(a.id)) {
        plannedInputPurchasesByAsset.set(a.id, {});
      }
      const assetReservations = plannedInputPurchasesByAsset.get(a.id)!;
      if (!assetReservations[resource]) assetReservations[resource] = {};
      assetReservations[resource]![sellerKey] =
        Math.max(0, Math.trunc(assetReservations[resource]![sellerKey] ?? 0)) + ask;
      remaining -= ask;
      reserved += ask;
    }
    return reserved;
  };
  const getAssetInputProcurementRatio = (
    a: PropertyAsset,
    baseScale: number,
    criticalSteelReserveUnits: number,
    externalRatio = 1,
    accessOpts?: { allowPowerDeficitStateStock?: boolean }
  ): number => {
    const def = SECTOR_DEFS[a.sector];
    const hasDefinedInputs = Object.values(def.inputsPerUnit).some(
      (perUnit) => (perUnit ?? 0) > 0
    );
    const steelUpkeepOnly = isSteelUpkeepOnlySector(a.sector);
    const steelUpkeepPerUnit = steelUpkeepOnly ? (def.inputsPerUnit.steel ?? 0) : 0;
    let ratio = 1;
    let physicalRatio = Math.max(0, Math.min(1, externalRatio));
    let fullBundleCostCents = 0;
    const inputs: Array<{ resource: PhysicalResourceKey; requestedUnits: number; requestedAmount: number }> = [];
    for (const [resourceKey, perUnit] of Object.entries(def.inputsPerUnit)) {
      if (!perUnit || perUnit <= 0) continue;
      const resource = resourceKey as PhysicalResourceKey;
      if (steelUpkeepOnly && resource === 'steel') continue;
      const requestedAmount = baseScale * perUnit;
      const requestedUnits = toStockUnits(requestedAmount * externalRatio);
      if (requestedUnits <= 0) continue;
      const reserve = resource === 'steel' ? criticalSteelReserveUnits : 0;
      // externalRatio is already the shared tier allocation (and may include
      // a physical stock limit). Rechecking against stock after earlier peers
      // have reserved their same-tier shares would apply that limit twice.
      // The reservation below remains authoritative and can still reduce ratio
      // if seller-specific availability/rounding makes the planned share fail.
      const stockRatio = externalRatio < 1 - 1e-9
        ? 1
        : Math.max(
            0,
            Math.min(
              1,
              getAssetInputPurchasableUnits(a, resource, requestedUnits, reserve, accessOpts) / requestedUnits
            )
          );
      ratio = Math.min(ratio, stockRatio);
      physicalRatio = Math.min(physicalRatio, externalRatio * stockRatio);
      fullBundleCostCents += calcCostCents(requestedUnits, getCityMarketPriceCents(city, resource));
      inputs.push({ resource, requestedUnits, requestedAmount });
    }
    const steelUpkeepPriceCents = steelUpkeepOnly ? getCityMarketPriceCents(city, 'steel') : 0;
    const steelUpkeepFullUnits = steelUpkeepOnly
      ? toStockUnits(baseScale * steelUpkeepPerUnit * externalRatio)
      : 0;
    const steelUpkeepFullCostCents = steelUpkeepOnly
      ? calcCostCents(steelUpkeepFullUnits, steelUpkeepPriceCents)
      : 0;
    const prevSteelDeg = steelUpkeepOnly
      ? Math.max(
          0,
          Math.min(STEEL_UPKEEP_DEGRADATION_MAX_LEVEL, Math.trunc(a.steelUpkeepDegradation ?? 0))
        )
      : 0;
    const prevSteelEffMult = Math.max(
      1 - STEEL_UPKEEP_DEGRADATION_MAX,
      1 - prevSteelDeg * STEEL_UPKEEP_DEGRADATION_STEP
    );
    const maxNextSteelEffMult = Math.max(
      1 - STEEL_UPKEEP_DEGRADATION_MAX,
      1 - Math.max(0, prevSteelDeg - 1) * STEEL_UPKEEP_DEGRADATION_STEP
    );
    const cash = remainingInputCashCentsByAsset.has(a.id)
      ? Math.max(0, Math.trunc(remainingInputCashCentsByAsset.get(a.id) ?? 0))
      : Math.max(0, Math.trunc(a.cashCents ?? 0));

    // A zero-priced/rounded input bundle must not bypass the financing gate:
    // an asset with no cash and no eligible owner funding cannot reserve stock.
    const fundingBundleCostCents = fullBundleCostCents + steelUpkeepFullCostCents;
    const fundingProbeCents = Math.max(1, fundingBundleCostCents - cash);
    const fundingProbeOwners = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
    const fundingProbeShares = splitEquityCentsForCity(
      city,
      fundingProbeCents,
      a.equityCents,
      fundingProbeOwners,
      { excludeState: isNeutral }
    );
    // Production inputs are funded independently of lossStreak: a loss-maker must still
    // be able to buy raw materials, otherwise zero input locks it into zero output forever.
    const hasEligibleInputFunding = OWNER_STOCK_ORDER.some((owner) => {
      const share = Math.max(0, Math.trunc(fundingProbeShares[owner] ?? 0));
      if (share <= 0) return false;
      return plannedInputFundingRemainingCents[owner] > 0;
    });
    if (hasDefinedInputs && cash <= 0 && !hasEligibleInputFunding) {
      ratio = 0;
    }

    let fundingShares: Record<OwnerKey, number> = {
      state: 0,
      workers: 0,
      specialists: 0,
      elites: 0,
    };
    let fundingDeficitCents = 0;
    let availableInputBudgetCents = cash;
    if (fundingBundleCostCents > cash) {
      fundingDeficitCents = fundingBundleCostCents - cash;
      if (isPoliceAsset(a)) {
        ratio = 0;
        availableInputBudgetCents = 0;
      } else {
        const liveOwners = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
        fundingShares = splitEquityCentsForCity(
          city,
          fundingDeficitCents,
          a.equityCents,
          liveOwners,
          { excludeState: isNeutral }
        );
        let affordableFunding = 0;
        for (const owner of OWNER_STOCK_ORDER) {
          const share = Math.max(0, Math.trunc(fundingShares[owner] ?? 0));
          if (share <= 0) continue;
          const availableFunding = plannedInputFundingRemainingCents[owner];
          affordableFunding += Math.min(share, Math.max(0, availableFunding));
        }
        availableInputBudgetCents = cash + affordableFunding;
        if (availableInputBudgetCents <= 0) {
          // A physically available seller is not enough: without cash or available
          // input funding, the asset cannot reserve or consume any input.
          ratio = 0;
        } else if (fullBundleCostCents > 0) {
          const effectiveBundleCostCents =
            steelUpkeepOnly && maxNextSteelEffMult < 1
              ? inputs.reduce(
                  (sum, input) =>
                    sum +
                    calcCostCents(
                      toStockUnits(input.requestedAmount * externalRatio * maxNextSteelEffMult),
                      getCityMarketPriceCents(city, input.resource)
                    ),
                  0
                )
              : fullBundleCostCents;
          if (effectiveBundleCostCents > 0) {
            const affordableBundleUnits = maxAffordableStockUnits(
              availableInputBudgetCents,
              effectiveBundleCostCents
            );
            ratio = Math.min(ratio, affordableBundleUnits / toStockUnits(1));
          }
        }
      }
    }
    let coreRatio = Math.max(0, Math.min(externalRatio, externalRatio * ratio));
    ratio = coreRatio;
    let reservedSteelUpkeepUnits = 0;
    let steelEffMult = 1;
    if (steelUpkeepOnly && coreRatio > 1e-6) {
      const calcCoreCostAtRatio = (r: number): number =>
        inputs.reduce(
          (sum, input) =>
            sum +
            calcCostCents(
              toStockUnits(input.requestedAmount * r),
              getCityMarketPriceCents(city, input.resource)
            ),
          0
        );
      let steelNeedUnits = toStockUnits(baseScale * coreRatio * steelUpkeepPerUnit * prevSteelEffMult);
      if (steelNeedUnits > 0) {
        let coreCostAtMaxNext = calcCoreCostAtRatio(coreRatio * maxNextSteelEffMult);
        let budgetAfterCore = Math.max(0, availableInputBudgetCents - coreCostAtMaxNext);
        let steelPurchasableUnits = getAssetInputPurchasableUnits(
          a,
          'steel',
          steelNeedUnits,
          criticalSteelReserveUnits,
          accessOpts
        );
        let steelAffordableUnits =
          steelUpkeepPriceCents > 0
            ? maxAffordableStockUnits(budgetAfterCore, steelUpkeepPriceCents)
            : steelNeedUnits;
        // When steel is physically available but core inputs consume the budget first,
        // rescale coreRatio against the combined core+steel upkeep cost so a degraded
        // enterprise with tight working capital does not get permanently stuck at 0.25.
        if (
          steelPurchasableUnits >= steelNeedUnits &&
          steelAffordableUnits < steelNeedUnits &&
          coreCostAtMaxNext > 0 &&
          availableInputBudgetCents > 0
        ) {
          const steelNeedCostCents = calcCostCents(steelNeedUnits, steelUpkeepPriceCents);
          const combinedCostCents = coreCostAtMaxNext + steelNeedCostCents;
          if (combinedCostCents > 0) {
            let budgetProbe = availableInputBudgetCents;
            for (let attempt = 0; attempt < 3; attempt++) {
              const fracUnits = maxAffordableStockUnits(budgetProbe, combinedCostCents);
              const scaledCoreRatio = Math.max(
                0,
                Math.min(coreRatio, coreRatio * (fracUnits / toStockUnits(1)))
              );
              const nextSteelNeed = toStockUnits(
                baseScale * scaledCoreRatio * steelUpkeepPerUnit * prevSteelEffMult
              );
              const nextCoreCost = calcCoreCostAtRatio(scaledCoreRatio * maxNextSteelEffMult);
              const nextBudgetAfterCore = Math.max(0, availableInputBudgetCents - nextCoreCost);
              const nextSteelAffordable =
                steelUpkeepPriceCents > 0
                  ? maxAffordableStockUnits(nextBudgetAfterCore, steelUpkeepPriceCents)
                  : nextSteelNeed;
              if (nextSteelNeed > 0 && nextSteelAffordable >= nextSteelNeed) {
                coreRatio = scaledCoreRatio;
                steelNeedUnits = nextSteelNeed;
                coreCostAtMaxNext = nextCoreCost;
                budgetAfterCore = nextBudgetAfterCore;
                steelPurchasableUnits = getAssetInputPurchasableUnits(
                  a,
                  'steel',
                  steelNeedUnits,
                  criticalSteelReserveUnits,
                  accessOpts
                );
                steelAffordableUnits = nextSteelAffordable;
                break;
              }
              const nextSteelCost = calcCostCents(nextSteelNeed, steelUpkeepPriceCents);
              const overshoot = Math.max(1, nextCoreCost + nextSteelCost - availableInputBudgetCents);
              budgetProbe = Math.max(0, budgetProbe - overshoot);
              if (budgetProbe <= 0) break;
            }
          }
        }
        const steelTakeUnits = Math.min(steelNeedUnits, steelPurchasableUnits, steelAffordableUnits);
        const steelUpkeepCovered = steelTakeUnits >= steelNeedUnits;
        const nextDeg = steelUpkeepCovered
          ? Math.max(0, prevSteelDeg - 1)
          : Math.min(STEEL_UPKEEP_DEGRADATION_MAX_LEVEL, prevSteelDeg + 1);
        a.steelUpkeepDegradation = nextDeg;
        steelEffMult = Math.max(
          1 - STEEL_UPKEEP_DEGRADATION_MAX,
          1 - nextDeg * STEEL_UPKEEP_DEGRADATION_STEP
        );
        assetSteelUpkeepEffMult.set(a.id, steelEffMult);
        ratio = coreRatio * steelEffMult;
        physicalRatio = Math.min(physicalRatio, coreRatio * steelEffMult);
        // Reserve steel only when upkeep is covered; never burn partial steel or drain
        // working capital on a turn that still incurs a degradation penalty.
        if (steelUpkeepCovered && steelTakeUnits > 0) {
          reservedSteelUpkeepUnits = reserveAssetInputSellerUnits(
            a,
            'steel',
            steelTakeUnits,
            criticalSteelReserveUnits,
            accessOpts
          );
        }
      } else {
        steelEffMult = prevSteelEffMult;
        assetSteelUpkeepEffMult.set(a.id, steelEffMult);
      }
      assetSteelUpkeepReservedUnits.set(a.id, reservedSteelUpkeepUnits);
    } else if (steelUpkeepOnly) {
      assetSteelUpkeepReservedUnits.set(a.id, 0);
    }

    for (const input of inputs) {
      const usedUnits = toStockUnits(input.requestedAmount * ratio);
      const reserve = input.resource === 'steel' ? criticalSteelReserveUnits : 0;
      const reservedUnits = reserveAssetInputSellerUnits(
        a,
        input.resource,
        usedUnits,
        reserve,
        accessOpts
      );
      // Keep the production forecast bounded by the actual reservations even if
      // stock-unit rounding made a proportional allocation one unit too large.
      if (reservedUnits < usedUnits && usedUnits > 0) {
        const reservationRatio = (externalRatio * reservedUnits) / input.requestedUnits;
        ratio = Math.min(ratio, reservationRatio);
        physicalRatio = Math.min(physicalRatio, reservationRatio);
      }
    }
    if (fundingBundleCostCents > 0) {
      const coreUsedCost = inputs.reduce(
        (sum, input) =>
          sum + calcCostCents(toStockUnits(input.requestedAmount * ratio), getCityMarketPriceCents(city, input.resource)),
        0
      );
      const steelUsedCost =
        reservedSteelUpkeepUnits > 0
          ? calcCostCents(reservedSteelUpkeepUnits, steelUpkeepPriceCents)
          : 0;
      const usedCost = coreUsedCost + steelUsedCost;
      const currentCash = remainingInputCashCentsByAsset.has(a.id)
        ? Math.max(0, Math.trunc(remainingInputCashCentsByAsset.get(a.id) ?? 0))
        : Math.max(0, Math.trunc(a.cashCents ?? 0));
      remainingInputCashCentsByAsset.set(a.id, Math.max(0, currentCash - usedCost));
      const fundingUsed = Math.max(0, usedCost - currentCash);
      if (fundingUsed > 0 && fundingDeficitCents > 0) {
        const liveOwners = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
        const usedShares = splitEquityCentsForCity(
          city,
          fundingUsed,
          a.equityCents,
          liveOwners,
          { excludeState: isNeutral }
        );
        for (const owner of OWNER_STOCK_ORDER) {
          const used = Math.max(0, Math.trunc(usedShares[owner] ?? 0));
          if (used > 0) {
            plannedInputFundingRemainingCents[owner] = Math.max(
              0,
              plannedInputFundingRemainingCents[owner] - used
            );
            if (!plannedInputFundingByAsset.has(a.id)) {
              plannedInputFundingByAsset.set(a.id, {});
            }
            const perAsset = plannedInputFundingByAsset.get(a.id)!;
            perAsset[owner] = Math.max(0, Math.trunc(perAsset[owner] ?? 0)) + used;
          }
        }
      }
    }
    allocatedInputPhysicalRatio.set(a.id, Math.max(0, Math.min(1, physicalRatio)));
    return ratio;
  };

  const allocatedPubByAsset = new Map<string, number>();
  const allocatedPrivByAsset = new Map<string, number>();
  for (const a of cityAssets) {
    allocatedPubByAsset.set(a.id, 0);
    allocatedPrivByAsset.set(a.id, 0);
  }

  interface WorkerSlice {
    asset: PropertyAsset;
    need: number;
    ownership: 'public' | 'private';
    tier: 1 | 2 | 3 | 4 | 5;
    wageCents: number;
    retained: number;
    allocated: number;
  }
  const workerTiers: Record<1 | 2 | 3 | 4 | 5, WorkerSlice[]> = {
    1: [],
    2: [],
    3: [],
    4: [],
    5: [],
  };
  const pushSlice = (tier: 1 | 2 | 3 | 4 | 5, asset: PropertyAsset, need: number) => {
    const n = Math.floor(Math.max(0, need));
    if (n <= 0) return;
    const s = getAssetStateShare(asset);
    const pubN = Math.round(n * s);
    const privN = n - pubN;
    if (pubN > 0) {
      workerTiers[tier].push({
        asset,
        need: pubN,
        ownership: 'public',
        tier,
        wageCents: getSectorOfferedWageCents(city, asset.sector, 'public'),
        retained: 0,
        allocated: 0,
      });
    }
    if (privN > 0) {
      workerTiers[tier].push({
        asset,
        need: privN,
        ownership: 'private',
        tier,
        wageCents: getSectorOfferedWageCents(city, asset.sector, 'private'),
        retained: 0,
        allocated: 0,
      });
    }
  };

  let remFoodCritNeed = foodNeed;
  let remWaterCritNeed = waterNeed;
  let remHeatCritNeed = heatNeed;
  const foodLowOrDef = (prevDeficits.food ?? 0) > 0.05 || getOpeningTurnsCover('food') < 12;
  const waterLowOrDef = (prevDeficits.water ?? 0) > 0.05 || getOpeningTurnsCover('water') < 12;
  const fuelLowOrDef = (prevDeficits.fuel ?? 0) > 0.05 || getOpeningTurnsCover('fuel') < 12;
  const heatDef = (city.lastHeatingSatisfied ?? 1) < 0.99;

  for (const a of cityAssets) {
    const def = SECTOR_DEFS[a.sector];
    const targetNeed = targetWorkersByAsset.get(a.id) ?? 0;
    if (targetNeed <= 0) continue;

    if (
      def.energyProdPerUnit > 0 ||
      a.sector === 'city_logistics' ||
      a.sector === 'truck_station' ||
      a.sector === 'depot' ||
      a.sector === 'warehouse'
    ) {
      pushSlice(1, a, targetNeed);
      continue;
    }

    if (a.sector === 'entertainment_hub') {
      pushSlice(5, a, targetNeed);
      continue;
    }

    if (a.sector === 'farm' || a.sector === 'hydroponics') {
      if (foodLowOrDef) {
        pushSlice(1, a, targetNeed);
      } else {
        const outPerWorker =
          def.workersPerUnit > 0
            ? (def.outputPerUnit * (assetSiteMult.get(a.id) ?? 1) * (assetLisEff.get(a.id) ?? 1)) / def.workersPerUnit
            : 0;
        const critWorkers =
          outPerWorker > 1e-6 && remFoodCritNeed > 0
            ? Math.min(targetNeed, Math.ceil(remFoodCritNeed / outPerWorker))
            : 0;
        remFoodCritNeed = Math.max(0, remFoodCritNeed - critWorkers * outPerWorker);
        pushSlice(1, a, critWorkers);
        pushSlice(3, a, targetNeed - critWorkers);
      }
      continue;
    }

    if (
      a.sector === 'water' ||
      a.sector === 'glacier_water' ||
      a.sector === 'wind_water' ||
      (a.sector === 'deep_extractor' && a.resource === 'water')
    ) {
      if (waterLowOrDef) {
        pushSlice(1, a, targetNeed);
      } else {
        const outPerWorker =
          def.workersPerUnit > 0
            ? (def.outputPerUnit * (assetSiteMult.get(a.id) ?? 1) * (assetLisEff.get(a.id) ?? 1)) / def.workersPerUnit
            : 0;
        const critWorkers =
          outPerWorker > 1e-6 && remWaterCritNeed > 0
            ? Math.min(targetNeed, Math.ceil(remWaterCritNeed / outPerWorker))
            : 0;
        remWaterCritNeed = Math.max(0, remWaterCritNeed - critWorkers * outPerWorker);
        pushSlice(1, a, critWorkers);
        pushSlice(3, a, targetNeed - critWorkers);
      }
      continue;
    }

    if (a.sector === 'heating_plant') {
      const heatPerWorker =
        def.workersPerUnit > 0 ? (def.heatOutputPerUnit ?? 0) / def.workersPerUnit : 0;
      const critWorkers =
        heatPerWorker > 1e-6 && remHeatCritNeed > 0
          ? Math.min(targetNeed, Math.ceil(remHeatCritNeed / heatPerWorker))
          : 0;
      remHeatCritNeed = Math.max(0, remHeatCritNeed - critWorkers * heatPerWorker);
      if (heatDef) {
        pushSlice(1, a, targetNeed);
      } else {
        pushSlice(1, a, critWorkers);
        pushSlice(3, a, targetNeed - critWorkers);
      }
      continue;
    }

    if (a.sector === 'recycler') {
      const tile = getTileByHexId(state, a.hexId);
      const recRadius = getRecyclerRadius(a.units);
      const recTiles = getActiveRuinsTilesInRadius(state, tile, recRadius);
      const hasRuinFuel = recTiles.some((t) => (t.ruins?.fuel ?? 0) > 0);
      const hasRuinWater = recTiles.some((t) => (t.ruins?.water ?? 0) > 0);
      const hasRuinFood = recTiles.some((t) => (t.ruins?.food ?? 0) > 0);
      const anyVitalLow =
        heatDef ||
        (hasRuinWater && waterLowOrDef) ||
        (hasRuinFood && foodLowOrDef) ||
        (hasRuinFuel && fuelLowOrDef);
      if (hasRuinFuel && anyVitalLow) {
        pushSlice(1, a, targetNeed);
      } else if (hasRuinFuel) {
        const heatPerWorker =
          def.workersPerUnit > 0 ? (def.heatOutputPerUnit ?? 0) / def.workersPerUnit : 0;
        const critWorkers =
          heatPerWorker > 1e-6 && remHeatCritNeed > 0
            ? Math.min(targetNeed, Math.ceil(remHeatCritNeed / heatPerWorker))
            : 0;
        remHeatCritNeed = Math.max(0, remHeatCritNeed - critWorkers * heatPerWorker);
        pushSlice(1, a, critWorkers);
        pushSlice(3, a, targetNeed - critWorkers);
      } else if (hasRuinWater && waterLowOrDef) {
        pushSlice(1, a, targetNeed);
      } else {
        pushSlice(3, a, targetNeed);
      }
      continue;
    }

    const outRes = getAssetOutputResource(a);
    const isCritFuelOrRaw =
      outRes === 'coal' || outRes === 'iron' || outRes === 'oil' || outRes === 'fuel';
    if (
      isCritFuelOrRaw &&
      ((prevDeficits[outRes] ?? 0) > 0.05 || getOpeningTurnsCover(outRes) < 5)
    ) {
      pushSlice(2, a, targetNeed);
      continue;
    }

    if (
      a.sector === 'charcoal_kiln' ||
      a.sector === 'iron' ||
      a.sector === 'coal' ||
      a.sector === 'oil' ||
      a.sector === 'rare' ||
      a.sector === 'uranium' ||
      a.sector === 'deep_extractor'
    ) {
      pushSlice(3, a, targetNeed);
      continue;
    }

    pushSlice(4, a, targetNeed);
  }

  const addSliceAllocation = (slice: WorkerSlice, delta: number) => {
    const d = Math.floor(delta);
    if (d <= 0) return;
    slice.allocated += d;
    allocatedWorkers.set(slice.asset.id, (allocatedWorkers.get(slice.asset.id) ?? 0) + d);
    if (slice.ownership === 'public') {
      allocatedPubByAsset.set(slice.asset.id, (allocatedPubByAsset.get(slice.asset.id) ?? 0) + d);
    } else {
      allocatedPrivByAsset.set(slice.asset.id, (allocatedPrivByAsset.get(slice.asset.id) ?? 0) + d);
    }
    summary.workersAllocated += d;
  };

  const removeSliceAllocation = (slice: WorkerSlice, delta: number) => {
    const d = Math.min(slice.allocated, Math.floor(delta));
    if (d <= 0) return;
    slice.allocated -= d;
    allocatedWorkers.set(slice.asset.id, Math.max(0, (allocatedWorkers.get(slice.asset.id) ?? 0) - d));
    if (slice.ownership === 'public') {
      allocatedPubByAsset.set(slice.asset.id, Math.max(0, (allocatedPubByAsset.get(slice.asset.id) ?? 0) - d));
    } else {
      allocatedPrivByAsset.set(slice.asset.id, Math.max(0, (allocatedPrivByAsset.get(slice.asset.id) ?? 0) - d));
    }
    summary.workersAllocated = Math.max(0, summary.workersAllocated - d);
  };

  const allocateWorkerSlicesWeighted = (
    slices: WorkerSlice[],
    budget: number,
    useWageWeights: boolean
  ): number => {
    let remaining = Math.max(0, Math.floor(budget));
    if (remaining <= 0) return 0;
    let usedTotal = 0;

    // Distribute iteratively so any capacity-capped slice overflows cleanly to unfilled slices.
    for (let pass = 0; pass < 4 && remaining > 0; pass++) {
      const open = slices.filter((s) => s.allocated < s.need);
      if (open.length === 0) break;
      const openNeedTotal = open.reduce((sum, s) => sum + (s.need - s.allocated), 0);
      if (openNeedTotal <= 0) break;
      if (remaining >= openNeedTotal) {
        for (const s of open) {
          const d = s.need - s.allocated;
          addSliceAllocation(s, d);
          usedTotal += d;
          remaining -= d;
        }
        break;
      }

      let refWage = 1;
      if (useWageWeights) {
        refWage = open.reduce((minW, s) => Math.min(minW, Math.max(1, s.wageCents)), Infinity);
        if (!Number.isFinite(refWage) || refWage <= 0) refWage = 1;
      }

      const weights = open.map((s) => {
        const cap = s.need - s.allocated;
        const w = useWageWeights ? cap * computeWageAttractionWeight(s.wageCents, refWage) : cap;
        return { slice: s, cap, weight: Math.max(0.0001, w) };
      });
      const weightSum = weights.reduce((sum, x) => sum + x.weight, 0);
      let passUsed = 0;
      const fracs: Array<{ slice: WorkerSlice; cap: number; alloc: number; frac: number }> = [];
      for (const item of weights) {
        const exact = (remaining * item.weight) / Math.max(1e-6, weightSum);
        const alloc = Math.min(item.cap, Math.floor(exact));
        addSliceAllocation(item.slice, alloc);
        passUsed += alloc;
        fracs.push({
          slice: item.slice,
          cap: item.cap - alloc,
          alloc,
          frac: exact - Math.floor(exact),
        });
      }
      remaining -= passUsed;
      usedTotal += passUsed;

      if (remaining > 0) {
        fracs.sort(
          (a, b) =>
            b.frac - a.frac ||
            (useWageWeights ? b.slice.wageCents - a.slice.wageCents : 0) ||
            a.slice.asset.id.localeCompare(b.slice.asset.id) ||
            a.slice.ownership.localeCompare(b.slice.ownership)
        );
        let leftAssigned = 0;
        for (const f of fracs) {
          if (remaining <= 0) break;
          if (f.cap <= 0) continue;
          addSliceAllocation(f.slice, 1);
          remaining -= 1;
          usedTotal += 1;
          leftAssigned += 1;
        }
        if (passUsed + leftAssigned === 0) break;
      }
    }
    return usedTotal;
  };

  const hasWageGap = hasCitySectorWageGap(city);
  const allSlices: WorkerSlice[] = [
    ...workerTiers[1],
    ...workerTiers[2],
    ...workerTiers[3],
    ...workerTiers[4],
    ...workerTiers[5],
  ];
  const hasPrevAllocHistory = cityAssets.some(
    (a) =>
      a.lastPublicWorkersAllocated !== undefined ||
      a.lastPrivateWorkersAllocated !== undefined ||
      a.lastWorkersAllocated !== undefined
  );
  const totalNeedAllSlices = allSlices.reduce((sum, s) => sum + s.need, 0);
  const switchCap = Math.max(0, Math.floor(summary.workersAvailable * LABOR_WAGE_SWITCH_CAP_PCT));
  summary.wageSwitchCapWorkers = switchCap;

  if (hasWageGap && hasPrevAllocHistory && totalNeedAllSlices > workersLeft) {
    // Phase A: Retain previous-turn workers (up to each slice's current need), prioritizing tiers 1->5 per asset.
    const remPrevPub = new Map<string, number>();
    const remPrevPriv = new Map<string, number>();
    for (const a of cityAssets) {
      const s = getAssetStateShare(a);
      const prevPub =
        a.lastPublicWorkersAllocated !== undefined
          ? Math.max(0, Math.floor(a.lastPublicWorkersAllocated))
          : Math.round(Math.max(0, Math.floor(a.lastWorkersAllocated ?? 0)) * s);
      const prevPriv =
        a.lastPrivateWorkersAllocated !== undefined
          ? Math.max(0, Math.floor(a.lastPrivateWorkersAllocated))
          : Math.max(0, Math.floor(a.lastWorkersAllocated ?? 0) - prevPub);
      remPrevPub.set(a.id, prevPub);
      remPrevPriv.set(a.id, prevPriv);
    }

    let retainedTotal = 0;
    for (const tier of [1, 2, 3, 4, 5] as const) {
      for (const sl of workerTiers[tier]) {
        const poolMap = sl.ownership === 'public' ? remPrevPub : remPrevPriv;
        const availPrev = poolMap.get(sl.asset.id) ?? 0;
        const keep = Math.min(sl.need, availPrev);
        sl.retained = keep;
        poolMap.set(sl.asset.id, availPrev - keep);
        retainedTotal += keep;
      }
    }

    // If population shrank below retained headcount, scale retained proportionally to available workforce.
    if (retainedTotal > workersLeft && retainedTotal > 0) {
      const scale = workersLeft / retainedTotal;
      let scaledSum = 0;
      const rems: Array<{ sl: WorkerSlice; frac: number }> = [];
      for (const sl of allSlices) {
        const exact = sl.retained * scale;
        const kept = Math.floor(exact);
        sl.retained = kept;
        scaledSum += kept;
        rems.push({ sl, frac: exact - kept });
      }
      let extra = workersLeft - scaledSum;
      rems.sort((a, b) => b.frac - a.frac || a.sl.tier - b.sl.tier || a.sl.asset.id.localeCompare(b.sl.asset.id));
      for (const item of rems) {
        if (extra <= 0) break;
        if (item.sl.retained >= item.sl.need) continue;
        item.sl.retained += 1;
        extra -= 1;
      }
    }

    for (const sl of allSlices) {
      addSliceAllocation(sl, sl.retained);
    }
    workersLeft = Math.max(0, summary.workersAvailable - summary.workersAllocated);

    // Phase A2: Bounded job switching from lower-paying sector to higher-paying unfilled sector.
    const pubSlices = allSlices.filter((s) => s.ownership === 'public');
    const privSlices = allSlices.filter((s) => s.ownership === 'private');
    const retPub = pubSlices.reduce((sum, s) => sum + s.allocated, 0);
    const retPriv = privSlices.reduce((sum, s) => sum + s.allocated, 0);
    const openPub = pubSlices.reduce((sum, s) => sum + (s.need - s.allocated), 0);
    const openPriv = privSlices.reduce((sum, s) => sum + (s.need - s.allocated), 0);

    const avgWageFor = (list: WorkerSlice[], useOpenOnly: boolean): number => {
      let wSum = 0;
      let nSum = 0;
      for (const s of list) {
        const qty = useOpenOnly ? Math.max(0, s.need - s.allocated) : s.need;
        if (qty <= 0) continue;
        wSum += s.wageCents * qty;
        nSum += qty;
      }
      return nSum > 0 ? wSum / nSum : 0;
    };
    const pubAvgWage = openPub > 0 ? avgWageFor(pubSlices, true) : avgWageFor(pubSlices, false);
    const privAvgWage = openPriv > 0 ? avgWageFor(privSlices, true) : avgWageFor(privSlices, false);

    if (pubSlices.length > 0 && privSlices.length > 0 && Math.abs(privAvgWage - pubAvgWage) >= 1) {
      const toPrivate = privAvgWage > pubAvgWage;
      const higherWage = toPrivate ? privAvgWage : pubAvgWage;
      const lowerWage = toPrivate ? pubAvgWage : privAvgWage;
      const lowerSlices = toPrivate ? pubSlices : privSlices;
      const higherSlices = toPrivate ? privSlices : pubSlices;
      const lowerRetained = toPrivate ? retPub : retPriv;
      const higherOpen = toPrivate ? openPriv : openPub;

      if (lowerRetained > 0 && higherOpen > 0 && lowerWage > 0) {
        const gapRatio = (higherWage - lowerWage) / Math.max(1, lowerWage);
        // Scale turnover smoothly with % gap up to the hard per-turn cap (5% of active workforce).
        const pctTurnover = Math.min(LABOR_WAGE_SWITCH_CAP_PCT, gapRatio * 0.25);
        const desiredChurn = Math.max(1, Math.ceil(lowerRetained * pctTurnover));
        const churn = Math.min(switchCap, desiredChurn, lowerRetained, higherOpen);

        if (churn > 0) {
          // Pull workers from lower-paying sector starting at lowest priority tier (5 -> 1).
          let toRelease = churn;
          for (const tier of [5, 4, 3, 2, 1] as const) {
            if (toRelease <= 0) break;
            const tierLow = lowerSlices.filter((s) => s.tier === tier && s.allocated > 0);
            const tierAvail = tierLow.reduce((sum, s) => sum + s.allocated, 0);
            if (tierAvail <= 0) continue;
            const takeTier = Math.min(toRelease, tierAvail);
            if (takeTier >= tierAvail) {
              for (const s of tierLow) removeSliceAllocation(s, s.allocated);
            } else {
              let took = 0;
              const rems: Array<{ s: WorkerSlice; frac: number }> = [];
              for (const s of tierLow) {
                const exact = (takeTier * s.allocated) / tierAvail;
                const cut = Math.min(s.allocated, Math.floor(exact));
                removeSliceAllocation(s, cut);
                took += cut;
                rems.push({ s, frac: exact - cut });
              }
              let remTake = takeTier - took;
              rems.sort((a, b) => b.frac - a.frac || a.s.asset.id.localeCompare(b.s.asset.id));
              for (const item of rems) {
                if (remTake <= 0) break;
                if (item.s.allocated <= 0) continue;
                removeSliceAllocation(item.s, 1);
                remTake -= 1;
              }
            }
            toRelease -= takeTier;
          }

          // Place switched workers directly into unfilled higher-paying sector slices (tier 1 -> 5).
          let churnBudget = churn;
          for (const tier of [1, 2, 3, 4, 5] as const) {
            if (churnBudget <= 0) break;
            const tierHigh = higherSlices.filter((s) => s.tier === tier && s.allocated < s.need);
            if (tierHigh.length === 0) continue;
            churnBudget -= allocateWorkerSlicesWeighted(tierHigh, churnBudget, true);
          }

          summary.wageSwitchedWorkers = churn - churnBudget;
          summary.wageSwitchedDirection =
            summary.wageSwitchedWorkers > 0 ? (toPrivate ? 'to_private' : 'to_public') : 'none';
        }
      }
    }

    // Phase B: Allocate remaining genuinely free/new workers with wage-priority weighting per tier.
    workersLeft = Math.max(0, summary.workersAvailable - summary.workersAllocated);
    for (const tier of [1, 2, 3, 4, 5] as const) {
      if (workersLeft <= 0) break;
      if (workerTiers[tier].length === 0) continue;
      workersLeft -= allocateWorkerSlicesWeighted(workerTiers[tier], workersLeft, true);
    }
  } else {
    // Market equilibrium (or surplus labor, or first turn without history): tier-by-tier allocation.
    for (const tier of [1, 2, 3, 4, 5] as const) {
      if (workersLeft <= 0) break;
      if (workerTiers[tier].length === 0) continue;
      workersLeft -= allocateWorkerSlicesWeighted(workerTiers[tier], workersLeft, hasWageGap);
    }
  }

  // 2c. Allocate opening fuel & compute total energy produced (strictly from opening stock!)
  // Measure non-power consumer demand up front so power plants can access state warehouse
  // fuel/inputs (still paid at market price to the state treasury) when energy is in deficit,
  // without ever depending on power plants' own lastEnergyAllocated.
  let baselineNonPowerEnergyNeed = 0;
  for (const consumer of cityAssets) {
    const cDef = SECTOR_DEFS[consumer.sector];
    if (cDef.energyProdPerUnit > 0 || cDef.energyNeedPerUnit <= 0) continue;
    if (idleZeroOutputAssetIds.has(consumer.id)) continue;
    const cLabor = getAssetLaborRatio(consumer);
    const cReserve = assetReserveRatio.get(consumer.id) ?? 1;
    baselineNonPowerEnergyNeed += consumer.units * assetEnergyNeedPerUnit(consumer.sector, cReserve) * cLabor;
  }
  let energyPool = 0;
  for (const a of cityAssets) {
    const def = SECTOR_DEFS[a.sector];
    if (def.energyProdPerUnit <= 0) continue;
    if (idleZeroOutputAssetIds.has(a.id)) {
      allocatedInputRatio.set(a.id, 0);
      allocatedInputPhysicalRatio.set(a.id, 0);
      assetEnergyProd.set(a.id, 0);
      assetOutputQty.set(a.id, 0);
      continue;
    }
    const laborRatio = getAssetLaborRatio(a);
    const tile = getTileByHexId(state, a.hexId);

    const steelUpkeepOnly = isSteelUpkeepOnlySector(a.sector);
    let fuelRatio = 1;
    for (const [resKey, perUnit] of Object.entries(def.inputsPerUnit)) {
      if (!perUnit || perUnit <= 0) continue;
      const rk = resKey as PhysicalResourceKey;
      const need = a.units * perUnit * laborRatio;
      const avail = availableInputs[rk] ?? 0;
      if (need > 0) {
        if (avail < need) {
          summary.deficits[rk] = (summary.deficits[rk] ?? 0) + (need - avail);
        }
        if (!(steelUpkeepOnly && rk === 'steel')) {
          fuelRatio = Math.min(fuelRatio, avail / need);
        }
      }
    }
    const forestPerUnit = def.forestTimberPerUnit ?? 0;
    if (forestPerUnit > 0) {
      const radius = getWoodAssetRadius(a.units);
      const forestAvail = getTotalForestTimberInRadius(state, tile ?? undefined, radius);
      const forestNeed = a.units * forestPerUnit * laborRatio;
      if (forestNeed > 0) {
        if (forestAvail <= 1e-6) woodAssetsToDismiss.add(a.id);
        fuelRatio = Math.min(fuelRatio, forestAvail / forestNeed);
      }
    }
    const needsPowerFuelNow =
      baselineNonPowerEnergyNeed > 1e-6 && energyPool + 1e-6 < baselineNonPowerEnergyNeed;
    // Construction reserves must not throttle operational input purchases.
    fuelRatio = getAssetInputProcurementRatio(
      a,
      a.units * laborRatio,
      0,
      fuelRatio,
      { allowPowerDeficitStateStock: needsPowerFuelNow }
    );
    fuelRatio = Math.max(0, Math.min(1, fuelRatio));
    for (const [resKey, perUnit] of Object.entries(def.inputsPerUnit)) {
      if (!perUnit || perUnit <= 0) continue;
      const rk = resKey as PhysicalResourceKey;
      const used =
        steelUpkeepOnly && rk === 'steel'
          ? fromStockUnits(assetSteelUpkeepReservedUnits.get(a.id) ?? 0)
          : a.units * perUnit * laborRatio * fuelRatio;
      availableInputs[rk] = Math.max(0, (availableInputs[rk] ?? 0) - used);
      recordAssetInput(a.id, rk, used);
      summary.consumed[rk] = (summary.consumed[rk] ?? 0) + used;
    }
    if (forestPerUnit > 0) {
      const radius = getWoodAssetRadius(a.units);
      const forestUse = a.units * forestPerUnit * laborRatio * fuelRatio;
      consumeForestTimberInRadius(state, tile ?? undefined, radius, forestUse);
    }
    allocatedInputRatio.set(a.id, fuelRatio);

    const solarMult = a.sector === 'solar_panel' ? getSolarEfficiency(state.planet) : 1;
    const prod = def.energyProdPerUnit * solarMult * a.units * laborRatio * fuelRatio;
    assetEnergyProd.set(a.id, prod);
    assetOutputQty.set(a.id, prod);
    energyPool += prod;
  }
  summary.energyProduced = Number(energyPool.toFixed(1));

  // 2c-bis. Overtime decision ONLY for consumer_goods_factory (before energy/input procurement).
  // k = 1 + 0.5 * clamp((price/base - 1.15)/0.5, 0, 1)
  // k multiplies output, raw inputs, energy, and logistics; wages scale by 1 + (k - 1) * 1.5 with same worker count.
  // Falls back to k = 1 if marginal overtime is unprofitable, inputs/energy are short, or asset lacks cash without loss_call.
  const overtimeFactorByAsset = new Map<string, number>();
  {
    const goodsPriceCents = getCityMarketPriceCents(city, 'goods');
    const goodsBasePriceCents = getBaseMarketPriceCents('goods');
    const kRaw = computeConsumerGoodsOvertimeFactor(goodsPriceCents, goodsBasePriceCents);
    if (kRaw > 1 + 1e-6) {
      const earlyTaxRatePct = isNeutral
        ? 0
        : Math.max(0, Math.min(40, Math.round(city.policy?.salesTaxRate ?? DEFAULT_TAX_RATE_PCT)));
      const enPriceCents = getCityServicePriceCents(city, 'energy');
      const lisPriceCentsPre = getCityServicePriceCents(city, 'logistics');

      let totalBaselineEnergyNeed = 0;
      const baselineInputNeedUpToP4: Partial<Record<PhysicalResourceKey, number>> = {};
      for (const a of cityAssets) {
        const def = SECTOR_DEFS[a.sector];
        if (def.energyProdPerUnit > 0) continue;
        const laborRatio = getAssetLaborRatio(a);
        const rRatio = assetReserveRatio.get(a.id) ?? 1;
        if (def.energyNeedPerUnit > 0) {
          totalBaselineEnergyNeed += a.units * assetEnergyNeedPerUnit(a.sector, rRatio) * laborRatio;
        }
        if (def.priority <= 4) {
          for (const [rkRaw, perUnit] of Object.entries(def.inputsPerUnit)) {
            if (!perUnit || perUnit <= 0) continue;
            const rk = rkRaw as PhysicalResourceKey;
            baselineInputNeedUpToP4[rk] =
              (baselineInputNeedUpToP4[rk] ?? 0) + a.units * laborRatio * perUnit;
          }
        }
      }
      let energyHeadroom = Math.max(0, energyPool - totalBaselineEnergyNeed);
      const inputHeadroom: Partial<Record<PhysicalResourceKey, number>> = {};
      for (const [rkRaw, baseNeed] of Object.entries(baselineInputNeedUpToP4)) {
        const rk = rkRaw as PhysicalResourceKey;
        inputHeadroom[rk] = Math.max(0, (availableInputs[rk] ?? 0) - (baseNeed ?? 0));
      }

      for (const a of cityAssets) {
        if (a.sector !== 'consumer_goods_factory' || a.paused || a.units <= 0) continue;
        const def = SECTOR_DEFS[a.sector];
        const laborRatio = getAssetLaborRatio(a);
        if (laborRatio <= 0) continue;
        const rRatio = assetReserveRatio.get(a.id) ?? 1;
        const siteMult = assetSiteMult.get(a.id) ?? 1;
        const eNeedBasePerUnit = assetEnergyNeedPerUnit(a.sector, rRatio);

        // Compute base wages using same worker count (no extra workers hired for overtime).
        const wAlloc = allocatedWorkers.get(a.id) ?? 0;
        const mix = getSectorStaffingMix(a.sector);
        const stateShare = getAssetStateShare(a);
        const isMixedOwnership = stateShare > 0 && stateShare < 1;
        const pubAlloc = allocatedPubByAsset.get(a.id) ?? 0;
        const effectiveStateWageShare = wAlloc > 0 ? pubAlloc / wAlloc : stateShare;
        let baseWageDueCents = 0;
        for (const ck of activeClassKeys) {
          const split = computeAssetClassWageSplit(city, wAlloc, ck, mix[ck], effectiveStateWageShare);
          const pubDue = isMixedOwnership
            ? Math.min(split.publicActualDueCents, split.publicMarketDueCents)
            : split.publicActualDueCents;
          baseWageDueCents += split.privateDueCents + pubDue;
        }

        const baseScale = a.units * laborRatio;
        const extraScale = baseScale * (kRaw - 1);
        const extraOut = def.outputPerUnit * siteMult * extraScale;
        const extraRevCents = Math.round(extraOut * goodsPriceCents);
        const extraTaxCents = isNeutral ? 0 : Math.round((extraRevCents * earlyTaxRatePct) / 100);
        let baseInCostCents = 0;
        let extraInCostCents = 0;
        for (const [rkRaw, perUnit] of Object.entries(def.inputsPerUnit)) {
          if (!perUnit || perUnit <= 0) continue;
          const rk = rkRaw as PhysicalResourceKey;
          const pCents = getCityMarketPriceCents(city, rk);
          baseInCostCents += Math.round(baseScale * perUnit * pCents);
          extraInCostCents += Math.round(extraScale * perUnit * pCents);
        }
        const baseEnCostCents = Math.round(baseScale * eNeedBasePerUnit * enPriceCents);
        const extraEnCostCents = Math.round(extraScale * eNeedBasePerUnit * enPriceCents);
        const baseLisCostCents = Math.round(baseScale * def.lisDemandPerUnit * lisPriceCentsPre);
        const extraLisCostCents = Math.round(extraScale * def.lisDemandPerUnit * lisPriceCentsPre);
        const extraWageCents = Math.round(baseWageDueCents * (kRaw - 1) * 1.5);

        // 1) Marginal overtime must pay off at current prices.
        const marginalNetCents =
          extraRevCents -
          extraTaxCents -
          extraInCostCents -
          extraEnCostCents -
          extraLisCostCents -
          extraWageCents;
        if (marginalNetCents <= 0) continue;

        // 2) Must have enough energy and physical inputs for the full kRaw.
        const extraEnergy = extraScale * eNeedBasePerUnit;
        if (extraEnergy > energyHeadroom + 1e-6) continue;
        let inputsOk = true;
        for (const [rkRaw, perUnit] of Object.entries(def.inputsPerUnit)) {
          if (!perUnit || perUnit <= 0) continue;
          const rk = rkRaw as PhysicalResourceKey;
          const extraNeed = extraScale * perUnit;
          const fullNeedUnits = toStockUnits(baseScale * kRaw * perUnit);
          if (extraNeed > (inputHeadroom[rk] ?? 0) + 1e-6) {
            inputsOk = false;
            break;
          }
          if (getAssetInputPurchasableUnits(a, rk, fullNeedUnits, 0) < fullNeedUnits) {
            inputsOk = false;
            break;
          }
        }
        if (!inputsOk) continue;

        // 3) Must afford full cost at kRaw from asset's own cash without loss_call.
        const upkeepDue = Math.round(a.units * def.upkeepCentsPerUnit);
        const totalCostAtK =
          baseInCostCents +
          extraInCostCents +
          baseEnCostCents +
          extraEnCostCents +
          baseLisCostCents +
          extraLisCostCents +
          baseWageDueCents +
          extraWageCents +
          upkeepDue;
        if (totalCostAtK > Math.max(0, Math.trunc(a.cashCents ?? 0))) continue;

        overtimeFactorByAsset.set(a.id, kRaw);
        energyHeadroom = Math.max(0, energyHeadroom - extraEnergy);
        for (const [rkRaw, perUnit] of Object.entries(def.inputsPerUnit)) {
          if (!perUnit || perUnit <= 0) continue;
          const rk = rkRaw as PhysicalResourceKey;
          inputHeadroom[rk] = Math.max(0, (inputHeadroom[rk] ?? 0) - extraScale * perUnit);
        }
      }
    }
  }

  // 2d. Allocate energy across all consumer priorities with weighted deficit sharing.
  // A strict sequential priority list can let priority 1 consume the entire pool and
  // starve priority 2 (logistics) completely even under a small total shortfall; that
  // collapses LIS efficiency for every building. Water-fill by priority weight instead,
  // so every consumer keeps a non-zero share while higher priorities still receive more.
  // World-generation bootstrap keeps the legacy sequential allocator so generated
  // starting states stay deterministic and unchanged.
  if (startupBootstrap) {
    const coreEnergyAssets = [...byPriority[3], ...byPriority[4]];
    const allocateEnergyGroup = (group: PropertyAsset[], budget: number) => {
      let groupEnergyNeed = 0;
      for (const a of group) {
        const def = SECTOR_DEFS[a.sector];
        if (def.energyNeedPerUnit <= 0) continue;
        if (idleZeroOutputAssetIds.has(a.id)) {
          neededEnergy.set(a.id, 0);
          allocatedEnergy.set(a.id, 0);
          continue;
        }
        const rRatio = assetReserveRatio.get(a.id) ?? 1;
        const laborRatio = getAssetLaborRatio(a);
        const otK = overtimeFactorByAsset.get(a.id) ?? 1;
        const eNeed = a.units * otK * assetEnergyNeedPerUnit(a.sector, rRatio) * laborRatio;
        neededEnergy.set(a.id, eNeed);
        summary.energyRequired += eNeed;
        groupEnergyNeed += eNeed;
      }
      const eRatio = groupEnergyNeed <= 0 ? 1 : Math.min(1, budget / groupEnergyNeed);
      let used = 0;
      for (const a of group) {
        const eNeed = neededEnergy.get(a.id) ?? 0;
        const eAlloc = eNeed * eRatio;
        allocatedEnergy.set(a.id, eAlloc);
        used += eAlloc;
      }
      return used;
    };
    const coreEnergyNeed = coreEnergyAssets.reduce((sum, a) => {
      const def = SECTOR_DEFS[a.sector];
      if (def.energyNeedPerUnit <= 0) return sum;
      if (idleZeroOutputAssetIds.has(a.id)) return sum;
      const laborRatio = getAssetLaborRatio(a);
      const reserveRatio = assetReserveRatio.get(a.id) ?? 1;
      const otK = overtimeFactorByAsset.get(a.id) ?? 1;
      return sum + a.units * otK * assetEnergyNeedPerUnit(a.sector, reserveRatio) * laborRatio;
    }, 0);
    const coreEnergyReserve = computeProtectedReserve(energyPool, coreEnergyNeed);
    let energyLeft = energyPool;
    for (const p of [1, 2] as AssetPriority[]) {
      const group = byPriority[p];
      if (group.length === 0) continue;
      const used = allocateEnergyGroup(group, Math.max(0, energyLeft - coreEnergyReserve));
      energyLeft = Math.max(0, energyLeft - used);
    }
    if (coreEnergyAssets.length > 0) {
      const used = allocateEnergyGroup(coreEnergyAssets, energyLeft);
      energyLeft = Math.max(0, energyLeft - used);
    }
    {
      const used = allocateEnergyGroup(byPriority[5], energyLeft);
      energyLeft = Math.max(0, energyLeft - used);
    }
  } else {
  const ENERGY_PRIORITY_WEIGHTS: Record<AssetPriority, number> = {
    1: 1.4,
    2: 1.25,
    3: 1.0,
    4: 1.0,
    5: 0.65,
  };
  const energyConsumers: Array<{
    asset: PropertyAsset;
    need: number;
    weight: number;
    alloc: number;
  }> = [];
  let totalEnergyNeed = 0;
  for (const a of cityAssets) {
    const def = SECTOR_DEFS[a.sector];
    if (def.energyNeedPerUnit <= 0) continue;
    if (idleZeroOutputAssetIds.has(a.id)) {
      neededEnergy.set(a.id, 0);
      allocatedEnergy.set(a.id, 0);
      continue;
    }
    const rRatio = assetReserveRatio.get(a.id) ?? 1;
    const laborRatio = getAssetLaborRatio(a);
    const otK = overtimeFactorByAsset.get(a.id) ?? 1;
    const eNeed = a.units * otK * assetEnergyNeedPerUnit(a.sector, rRatio) * laborRatio;
    neededEnergy.set(a.id, eNeed);
    summary.energyRequired += eNeed;
    totalEnergyNeed += eNeed;
    energyConsumers.push({
      asset: a,
      need: eNeed,
      weight: ENERGY_PRIORITY_WEIGHTS[def.priority] ?? 1,
      alloc: 0,
    });
  }
  if (totalEnergyNeed <= 1e-9) {
    for (const c of energyConsumers) allocatedEnergy.set(c.asset.id, 0);
  } else if (energyPool >= totalEnergyNeed - 1e-9) {
    for (const c of energyConsumers) {
      c.alloc = c.need;
      allocatedEnergy.set(c.asset.id, c.alloc);
    }
  } else {
    let remainingPool = Math.max(0, energyPool);
    let active = energyConsumers.filter((c) => c.need > 1e-9);
    for (let iter = 0; iter <= energyConsumers.length && remainingPool > 1e-9 && active.length > 0; iter++) {
      const weightedNeed = active.reduce((s, c) => s + c.need * c.weight, 0);
      if (weightedNeed <= 1e-9) break;
      const scale = remainingPool / weightedNeed;
      let saturatedNeed = 0;
      const stillActive: typeof active = [];
      for (const c of active) {
        const tentative = c.need * c.weight * scale;
        if (tentative >= c.need - 1e-9) {
          c.alloc = c.need;
          saturatedNeed += c.need;
        } else {
          stillActive.push(c);
        }
      }
      if (saturatedNeed <= 1e-9) {
        for (const c of active) {
          c.alloc = Math.min(c.need, c.need * c.weight * scale);
        }
        remainingPool = 0;
        break;
      }
      remainingPool = Math.max(0, remainingPool - saturatedNeed);
      active = stillActive;
    }
    // Distribute any tiny leftover from saturation/rounding to consumers with headroom.
    let allocated = energyConsumers.reduce((s, c) => s + c.alloc, 0);
    let leftover = Math.max(0, energyPool - allocated);
    if (leftover > 1e-9) {
      const headroom = energyConsumers
        .map((c) => ({ c, room: Math.max(0, c.need - c.alloc) }))
        .filter((x) => x.room > 1e-9);
      const totalRoom = headroom.reduce((s, x) => s + x.room, 0);
      if (totalRoom > 1e-9) {
        for (const { c, room } of headroom) {
          const add = Math.min(room, (leftover * room) / totalRoom);
          c.alloc += add;
        }
        allocated = energyConsumers.reduce((s, c) => s + c.alloc, 0);
        leftover = Math.max(0, energyPool - allocated);
        if (leftover > 1e-9) {
          for (const c of energyConsumers) {
            const room = Math.max(0, c.need - c.alloc);
            if (room <= 1e-12) continue;
            const add = Math.min(room, leftover);
            c.alloc += add;
            leftover -= add;
            if (leftover <= 1e-9) break;
          }
        }
      }
    }
    for (const c of energyConsumers) {
      allocatedEnergy.set(c.asset.id, Math.max(0, Math.min(c.need, c.alloc)));
    }
  }
  for (const c of energyConsumers) {
    if (!neededEnergy.has(c.asset.id)) neededEnergy.set(c.asset.id, c.need);
  }
  }

  // Project a producer's fresh output immediately after its own inputs are
  // preflighted. Later-priority consumers can then reserve that output, while
  // seller-key reservations prevent two buyers from claiming the same units.
  const projectFreshOutputForAsset = (producer: PropertyAsset): void => {
    if (isNeutral || producer.paused || producer.units <= 0) return;
    const def = SECTOR_DEFS[producer.sector];
    const outResource = producer.sector === 'deep_extractor' && producer.resource
      ? producer.resource
      : def.outputResource;
    // Same-turn extractor output is useful for raw iron/coal consumers such as
    // steel mills. Other resource chains are left on opening stock to avoid
    // circular producer/consumer forecasts across the turn.
    if (outResource !== 'iron' && outResource !== 'coal') return;

    const workersNeed = neededWorkers.get(producer.id) ?? 0;
    const workersHave = allocatedWorkers.get(producer.id) ?? 0;
    const laborRatio = workersNeed > 0 ? workersHave / workersNeed : 1;
    const energyNeed = neededEnergy.get(producer.id) ?? 0;
    const energyHave = allocatedEnergy.get(producer.id) ?? 0;
    const energyRatio = energyNeed > 0 ? energyHave / energyNeed : 1;
    const inputRatio = allocatedInputRatio.get(producer.id) ?? 1;
    const lisEff = assetLisEff.get(producer.id) ?? 1;
    const siteMult = assetSiteMult.get(producer.id) ?? 1;
    let projected =
      def.outputPerUnit * siteMult * producer.units * laborRatio * energyRatio * inputRatio * lisEff;
    const tile = getTileByHexId(state, producer.hexId);
    if (def.depletable && tile?.deposit && tile.deposit.type === outResource) {
      projected = Math.min(projected, Math.max(0, tile.deposit.reserves));
    }
    const totalUnits = toStockUnits(projected);
    if (totalUnits <= 0) return;

    const liveKeys = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
    const order = OWNER_STOCK_ORDER.filter((key) => key === 'state' ? !isNeutral : liveKeys.includes(key));
    const weights: Partial<Record<OwnerKey, number>> = {};
    if (!isNeutral && producer.equityCents.state > 0) weights.state = producer.equityCents.state;
    if (producer.equityCents.workers > 0) weights.workers = producer.equityCents.workers;
    if (producer.equityCents.specialists > 0) weights.specialists = producer.equityCents.specialists;
    if (producer.equityCents.elites > 0) weights.elites = producer.equityCents.elites;
    const fallback: OwnerKey[] = liveKeys.length > 0 ? liveKeys : ['state'];
    const split = splitStockUnits(totalUnits, weights, order, fallback);
    if (!projectedFreshCapacityRemaining[outResource]) {
      projectedFreshCapacityRemaining[outResource] = {
        state: Math.max(0, getWarehouseFreeUnits(state, city, 'state', outResource)),
        private: Math.max(0, getWarehouseFreeUnits(state, city, 'workers', outResource)),
      };
    }
    const capacity = projectedFreshCapacityRemaining[outResource]!;
    let acceptedTotal = 0;
    for (const sellerKey of order) {
      const offered = Math.max(0, Math.trunc(split[sellerKey] ?? 0));
      if (offered <= 0) continue;
      const isStateSeller = sellerKey === 'state';
      const accepted = Math.min(offered, isStateSeller ? capacity.state : capacity.private);
      if (accepted <= 0) continue;
      if (isStateSeller) capacity.state -= accepted;
      else capacity.private -= accepted;
      acceptedTotal += accepted;
      if (!projectedFreshInputUnits[outResource]) projectedFreshInputUnits[outResource] = {};
      projectedFreshInputUnits[outResource]![sellerKey] =
        Math.max(0, Math.trunc(projectedFreshInputUnits[outResource]![sellerKey] ?? 0)) + accepted;
    }
    if (acceptedTotal > 0) {
      availableInputs[outResource] = (availableInputs[outResource] ?? 0) + fromStockUnits(acceptedTotal);
    }
  };

  // 2e. Physical inputs for non-energy assets (strictly priority-ordered 1 -> 5 from opening stock)
  for (const p of [1, 2, 3, 4, 5] as AssetPriority[]) {
    const group = byPriority[p];
    if (group.length === 0) continue;

    const inputAssets = group
      .filter((a) => SECTOR_DEFS[a.sector].energyProdPerUnit <= 0)
      .sort((a, b) => {
        const aDeg = Math.max(0, Math.trunc(a.steelUpkeepDegradation ?? 0));
        const bDeg = Math.max(0, Math.trunc(b.steelUpkeepDegradation ?? 0));
        if (aDeg !== bDeg) return bDeg - aDeg;
        return 0;
      });
    const tierInputNeed: Partial<Record<PhysicalResourceKey, number>> = {};
    for (const a of inputAssets) {
      if (idleZeroOutputAssetIds.has(a.id)) continue;
      const def = SECTOR_DEFS[a.sector];
      const laborRatio = getAssetLaborRatio(a);
      const eNeed = neededEnergy.get(a.id) ?? 0;
      const eAlloc = allocatedEnergy.get(a.id) ?? 0;
      const enRatio = eNeed > 0 ? eAlloc / eNeed : 1;
      const otK = overtimeFactorByAsset.get(a.id) ?? 1;
      const scale = a.units * otK * laborRatio * enRatio;
      for (const [resKey, perUnit] of Object.entries(def.inputsPerUnit)) {
        if (!perUnit || perUnit <= 0) continue;
        const rk = resKey as PhysicalResourceKey;
        tierInputNeed[rk] = (tierInputNeed[rk] ?? 0) + scale * perUnit;
      }
    }
    for (const [resKey, need] of Object.entries(tierInputNeed)) {
      if (!need || need <= 0) continue;
      const rk = resKey as PhysicalResourceKey;
      const avail = availableInputs[rk] ?? 0;
      if (avail < need) {
        summary.deficits[rk] = (summary.deficits[rk] ?? 0) + (need - avail);
      }
    }
    for (const a of inputAssets) {
      if (idleZeroOutputAssetIds.has(a.id)) {
        allocatedInputRatio.set(a.id, 0);
        allocatedInputPhysicalRatio.set(a.id, 0);
        continue;
      }
      const def = SECTOR_DEFS[a.sector];
      const steelUpkeepOnly = isSteelUpkeepOnlySector(a.sector);
      let minRatio = 1;
      for (const [resKey, perUnit] of Object.entries(def.inputsPerUnit)) {
        if (!perUnit || perUnit <= 0) continue;
        const rk = resKey as PhysicalResourceKey;
        if (steelUpkeepOnly && rk === 'steel') continue;
        const tierNeed = tierInputNeed[rk] ?? 0;
        if (tierNeed <= 0) continue;
        // Allocate each same-tier enterprise from the remaining shared stock
        // relative to the tier's original need, so peers receive distinct,
        // sequential shares instead of the same optimistic ratio.
        const avail = availableInputs[rk] ?? 0;
        minRatio = Math.min(minRatio, Math.max(0, avail / tierNeed));
      }
      minRatio = Math.max(0, Math.min(1, minRatio));
      const forestPerUnit = def.forestTimberPerUnit ?? 0;
      const tile = getTileByHexId(state, a.hexId);
      const laborRatio = getAssetLaborRatio(a);
      const eNeed = neededEnergy.get(a.id) ?? 0;
      const eAlloc = allocatedEnergy.get(a.id) ?? 0;
      const enRatio = eNeed > 0 ? eAlloc / eNeed : 1;
      if (forestPerUnit > 0) {
        const radius = getWoodAssetRadius(a.units);
        const forestAvail = getTotalForestTimberInRadius(state, tile ?? undefined, radius);
        const forestNeed = a.units * forestPerUnit * laborRatio * enRatio;
        if (forestNeed > 0) {
          if (forestAvail <= 1e-6) woodAssetsToDismiss.add(a.id);
          minRatio = Math.min(minRatio, Math.max(0, forestAvail / forestNeed));
        }
      }
      // Construction reserves protect steel for new buildings, not ongoing production.
      const otK = overtimeFactorByAsset.get(a.id) ?? 1;
      minRatio = getAssetInputProcurementRatio(
        a,
        a.units * otK * laborRatio * enRatio,
        0,
        minRatio
      );
      allocatedInputRatio.set(a.id, minRatio);
      const scale = a.units * otK * laborRatio * enRatio * minRatio;
      for (const [resKey, perUnit] of Object.entries(def.inputsPerUnit)) {
        if (!perUnit || perUnit <= 0) continue;
        const rk = resKey as PhysicalResourceKey;
        const used =
          steelUpkeepOnly && rk === 'steel'
            ? fromStockUnits(assetSteelUpkeepReservedUnits.get(a.id) ?? 0)
            : scale * perUnit;
        availableInputs[rk] = Math.max(0, (availableInputs[rk] ?? 0) - used);
        recordAssetInput(a.id, rk, used);
        summary.consumed[rk] = (summary.consumed[rk] ?? 0) + used;
      }
      if (forestPerUnit > 0) {
        const radius = getWoodAssetRadius(a.units);
        consumeForestTimberInRadius(state, tile ?? undefined, radius, scale * forestPerUnit);
      }
      projectFreshOutputForAsset(a);
    }

    for (const a of group) {
      const def = SECTOR_DEFS[a.sector];
      const laborRatio = getAssetLaborRatio(a);
      const eNeed = neededEnergy.get(a.id) ?? 0;
      const eAlloc = allocatedEnergy.get(a.id) ?? 0;
      const enRatio = eNeed > 0 ? eAlloc / eNeed : 1;
      const inRatio = allocatedInputRatio.get(a.id) ?? 1;
      const otK = overtimeFactorByAsset.get(a.id) ?? 1;
      const lisGen = def.lisGenPerUnit * a.units * laborRatio * (def.energyNeedPerUnit > 0 ? enRatio : 1) * inRatio;
      const lisDem = def.lisDemandPerUnit * a.units * otK * (def.energyNeedPerUnit > 0 ? enRatio : 1) * inRatio;
      if (lisGen > 0) assetLisGen.set(a.id, lisGen);
      // Store zero explicitly too: an asset that lost all input access must
      // clear any earlier same-turn LIS demand instead of leaving it stale.
      assetLisDemand.set(a.id, lisDem);
      summary.lisGenerated += lisGen;
      summary.lisUsed += lisDem;
    }
  }
  // Keep the public summary in sync with the final per-asset LIS demand map.
  // In particular, an asset with inputRatio=0 must contribute no logistics demand.
  summary.lisUsed = Array.from(assetLisDemand.values()).reduce((sum, demand) => sum + demand, 0);
  summary.energyRatio =
    summary.energyRequired > 0 ? Math.min(1, summary.energyProduced / summary.energyRequired) : 1;

  // Compute authoritative public vs private energy breakdown & effective ratios
  let pubEnergyProd = 0;
  let privEnergyProd = 0;
  let pubEnergyReq = 0;
  let privEnergyReq = 0;
  let pubEnergyAlloc = 0;
  let privEnergyAlloc = 0;
  const energySourceMap = new Map<string, number>();
  const energySinkMap = new Map<string, number>();
  const addEnergyFlow = (map: Map<string, number>, label: string, amount: number) => {
    if (amount <= 1e-6) return;
    map.set(label, (map.get(label) ?? 0) + amount);
  };
  for (const a of cityAssets) {
    const def = SECTOR_DEFS[a.sector];
    const eqTot = totalEquityCents(a.equityCents);
    const stateFrac = isNeutral || eqTot <= 0 ? 0 : Math.max(0, Math.min(1, a.equityCents.state / eqTot));
    const privFrac = 1 - stateFrac;
    const eProd = assetEnergyProd.get(a.id) ?? 0;
    const eNeed = neededEnergy.get(a.id) ?? 0;
    const eAlloc = allocatedEnergy.get(a.id) ?? 0;
    if (eProd > 0) {
      const pubAmt = eProd * stateFrac;
      const privAmt = eProd * privFrac;
      pubEnergyProd += pubAmt;
      privEnergyProd += privAmt;
      addEnergyFlow(energySourceMap, def.name, pubAmt);
      addEnergyFlow(energySourceMap, `${def.name} (частн.)`, privAmt);
    }
    if (eNeed > 0) {
      pubEnergyReq += eNeed * stateFrac;
      privEnergyReq += eNeed * privFrac;
      pubEnergyAlloc += eAlloc * stateFrac;
      privEnergyAlloc += eAlloc * privFrac;
      addEnergyFlow(energySinkMap, def.name, eNeed);
    }
  }
  summary.pubEnergyProduced = Number(pubEnergyProd.toFixed(1));
  summary.privEnergyProduced = Number(privEnergyProd.toFixed(1));
  summary.pubEnergyRequired = Number(pubEnergyReq.toFixed(1));
  summary.privEnergyRequired = Number(privEnergyReq.toFixed(1));
  summary.pubEnergyAllocated = Number(pubEnergyAlloc.toFixed(1));
  summary.privEnergyAllocated = Number(privEnergyAlloc.toFixed(1));
  summary.pubEnergyRatio = pubEnergyReq > 0 ? Math.min(1, pubEnergyAlloc / pubEnergyReq) : 1;
  summary.privEnergyRatio = privEnergyReq > 0 ? Math.min(1, privEnergyAlloc / privEnergyReq) : 1;
  const toEnergyFlowDetails = (map: Map<string, number>): ResourceFlowDetail[] =>
    [...map.entries()]
      .map(([label, amount]) => ({ label, amount: Number(amount.toFixed(1)) }))
      .filter((item) => item.amount > 0)
      .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label));
  city.lastEnergyFlowBreakdowns = {
    energyProduced: summary.energyProduced,
    energyRequired: summary.energyRequired,
    pubEnergyProduced: summary.pubEnergyProduced,
    privEnergyProduced: summary.privEnergyProduced,
    pubEnergyRequired: summary.pubEnergyRequired,
    privEnergyRequired: summary.privEnergyRequired,
    pubEnergyAllocated: summary.pubEnergyAllocated,
    privEnergyAllocated: summary.privEnergyAllocated,
    sources: toEnergyFlowDetails(energySourceMap),
    sinks: toEnergyFlowDetails(energySinkMap),
  } satisfies CityEnergyFlowBreakdowns;

  // Hold only the exact seller-key stock reserved by the procurement preflight.
  // Do not reserve state stock for inputs that the asset is not allowed to buy.
  for (const resource of PHYSICAL_RESOURCE_KEYS) {
    const reservations = plannedInputSellerUnits[resource];
    if (!reservations) continue;
    for (const ownerKey of OWNER_STOCK_ORDER) {
      const planned = Math.max(0, Math.trunc(reservations[ownerKey] ?? 0));
      if (planned <= 0) continue;
      const hold = Math.min(getWarehouseQty(city, resource, ownerKey), planned);
      if (hold <= 0) continue;
      if (!inputHoldUnits[resource]) inputHoldUnits[resource] = {};
      inputHoldUnits[resource]![ownerKey] = hold;
    }
  }
  const getHoldUnits = (resource: PhysicalResourceKey, ownerKey: OwnerKey): number =>
    Math.max(0, Math.trunc(inputHoldUnits[resource]?.[ownerKey] ?? 0));
  const releaseHoldUnits = (resource: PhysicalResourceKey, ownerKey: OwnerKey, units: number): void => {
    const rec = inputHoldUnits[resource];
    if (!rec) return;
    const next = Math.max(0, (rec[ownerKey] ?? 0) - Math.max(0, Math.trunc(units)));
    if (next <= 0) delete rec[ownerKey];
    else rec[ownerKey] = next;
  };
  const clearAllInputHolds = (): void => {
    for (const key of Object.keys(inputHoldUnits) as PhysicalResourceKey[]) delete inputHoldUnits[key];
  };
  const assetById = new Map<string, PropertyAsset>(cityAssets.map((a) => [a.id, a]));

  // civTier, foodNeed, waterNeed, heatNeed, fuelNeed are computed above before Step 2a.

  // --- STEP 3: Physical Production into City Warehouses (ZERO automatic credit creation!) ---
  const stateRef = isNeutral ? null : { kind: 'state' as const, faction: city.owner };

  // Neutral cities have no faction-level export market. Keep their warehouses at a
  // modest local reserve instead of letting unsold private output grow forever.
  const capNeutralOutput = (resource: PhysicalResourceKey, requested: number): number => {
    if (!isNeutral || requested <= 0) return requested;
    const current = getWarehouseTotal(city, resource, 'total');
    const targets: Partial<Record<PhysicalResourceKey, number>> = {
      food: Math.max(100, foodNeed * 10),
      water: Math.max(100, waterNeed * 10),
      coal: Math.max(100, (civTier >= 1 ? heatNeed / 2 : 0) * 10),
      fuel: Math.max(100, fuelNeed * 10),
      oil: 150,
      iron: 150,
      steel: 150,
      goods: Math.max(80, popK * 4),
      rare: 100,
      uranium: 75,
      hitech: 50,
      ammo: 100,
    };
    const target = targets[resource] ?? Math.max(100, popK * 5);
    return Math.min(requested, Math.max(0, target - current));
  };

  for (const a of cityAssets) {
    const def = SECTOR_DEFS[a.sector];
    const tile = getTileByHexId(state, a.hexId);
    const laborRatio = getAssetLaborRatio(a);
    const eNeed = neededEnergy.get(a.id) ?? 0;
    const eAlloc = allocatedEnergy.get(a.id) ?? 0;
    const enRatio = eNeed > 0 ? eAlloc / eNeed : 1;
    const inRatio = allocatedInputRatio.get(a.id) ?? 1;
    const lisEff = assetLisEff.get(a.id) ?? 1;
    const siteMult = assetSiteMult.get(a.id) ?? 1;

    let output = 0;
    let outResource: PhysicalResourceKey | null = def.outputResource;
    if (a.sector === 'deep_extractor' && a.resource) {
      outResource = a.resource;
    }

    if (a.sector === 'heating_plant') {
      const heatCap = (def.heatOutputPerUnit ?? 0) * a.units * laborRatio * enRatio;
      if (heatCap > 0) assetHeatCapacity.set(a.id, heatCap);
    } else if (a.sector === 'recycler' && tile) {
      // Re-query live ruins in radius and live adjacency bonus immediately before extraction so
      // overlapping recyclers never double-spend the same remainder and depleted neighbors drop the bonus immediately.
      const recRadius = getRecyclerRadius(a.units);
      const recTiles = getActiveRuinsTilesInRadius(state, tile, recRadius);
      const adjBonus = getRecyclerAdjacencyBonus(state, tile);
      const hasFuelInRadius = recTiles.some((t) => (t.ruins?.fuel ?? 0) > 0);
      // Recycler produces heat like a heating plant on all civ tiers only while ruins in range retain fuel.
      if (hasFuelInRadius) {
        const heatCap = (def.heatOutputPerUnit ?? 0) * a.units * laborRatio * enRatio;
        if (heatCap > 0) assetHeatCapacity.set(a.id, heatCap);
      }
      const effUnits = a.units * laborRatio * enRatio * lisEff * (1 + adjBonus);
      const ext = computeRecyclerExtractionInRadius(recTiles, effUnits, openingRecyclerFactors);
      recyclerCreditsProducedCents += Math.max(0, ext.creditsOutCents);
      output = ext.totalDepleted;
      if (output > 0 || Object.keys(ext.produced).length > 0 || ext.creditsOutCents > 0) {
        for (const tileDep of ext.perTile) {
          const targetTile = tileDep.tile;
          if (!targetTile.ruins) continue;
          const prevCreditsCents = Math.max(
            0,
            Math.trunc(targetTile.ruins.creditsCents ?? Math.round((targetTile.ruins.credits ?? 0) * 100))
          );
          for (const rk of RECYCLER_PHYSICAL_KEYS) {
            const dep = tileDep.depleted[rk] ?? 0;
            if (dep > 0) {
              targetTile.ruins[rk] = Math.max(0, (targetTile.ruins[rk] ?? 0) - dep);
            }
          }
          if (tileDep.creditsDepletedCents > 0) {
            targetTile.ruins.creditsCents = Math.max(0, prevCreditsCents - tileDep.creditsDepletedCents);
            targetTile.ruins.credits = fromCents(targetTile.ruins.creditsCents);
          }
        }
        const prodPct = Math.round(laborRatio * (def.energyNeedPerUnit > 0 ? enRatio : 1) * lisEff * (1 + adjBonus) * 100);
        const bonusTag = adjBonus > 0 ? ` · +${Math.round(adjBonus * 100)}% руины` : '';
        const recDetail = `${city.name} · ${a.units} ед.${bonusTag}${prodPct < 100 ? ` · КПД ${prodPct}%` : ''}`;
        const addR = (rk: PhysicalResourceKey, val: number) => {
          if (val <= 0) return;
          summary.produced[rk] = (summary.produced[rk] ?? 0) + val;
          const split = runInStage('overflow', () =>
            depositProductionToCityWarehouse(state, city, a, rk, val, { isNeutral, freshOutput })
          );
          summary.publicProduced[rk] = (summary.publicProduced[rk] ?? 0) + split.publicAmount;
          summary.privateProduced[rk] = (summary.privateProduced[rk] ?? 0) + split.privateAmount;
          if (split.publicAmount > 1e-6) {
            recordFlow(flowBreakdowns.publicSources, rk, def.name, recDetail, split.publicAmount, 'pos');
          }
          if (split.privateAmount > 1e-6) {
            recordFlow(flowBreakdowns.privateSources, rk, def.name, recDetail, split.privateAmount, 'pos');
          }
        };
        for (const rk of RECYCLER_PHYSICAL_KEYS) {
          addR(rk, ext.produced[rk] ?? 0);
        }
        const credOutCents = ext.creditsOutCents;
        if (credOutCents > 0) {
          const sourceHexId = a.hexId ?? hexKey(tile.x, tile.y);
          const liveOwnersForCredits = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
          const credSplit = splitEquityCentsForCity(city, credOutCents, a.equityCents, liveOwnersForCredits, {
            excludeState: isNeutral,
          });
          for (const owner of ALL_OWNERS) {
            const shareCents = credSplit[owner];
            if (shareCents <= 0) continue;
            // Route private ruins credit payouts through the same dividend -> wallet/investPool
            // distribution as asset dividends so class wallets are not starved into downgrades.
            let wRef = getOwnerDividendWallet(city, owner);
            let payOwner: OwnerKey = owner;
            if (!wRef) {
              const fallbackClass = (
                primaryClassKey && liveOwnersForCredits.includes(primaryClassKey)
                  ? primaryClassKey
                  : liveOwnersForCredits.find((k): k is SocialClassKey => k !== 'state')
              ) as SocialClassKey | undefined;
              if (!fallbackClass || !cityClasses[fallbackClass]) continue;
              payOwner = fallbackClass;
              wRef = getOwnerDividendWallet(city, fallbackClass);
              if (!wRef) continue;
            }
            const credited = creditFromRuinsCents(
              state,
              wRef,
              shareCents,
              sourceHexId,
              `ruins_credits:${a.id}:${payOwner}`,
              ledger
            );
            summary.salvagedCreditsCents += credited;
            if (payOwner !== 'state' && cityClasses[payOwner]) {
              cityClasses[payOwner].lastDividendsCents += credited;
            }
          }
        }
      }
    } else if (outResource) {
      const otK = overtimeFactorByAsset.get(a.id) ?? 1;
      output = def.outputPerUnit * siteMult * a.units * otK * laborRatio * enRatio * inRatio * lisEff;
      if (isNeutral) output = capNeutralOutput(outResource, output);
      if (def.depletable && tile?.deposit && tile.deposit.type === outResource) {
        output = Math.min(tile.deposit.reserves, output);
        tile.deposit.reserves = Math.max(0, Math.round(tile.deposit.reserves - output));
      }
      if (output > 0) {
        summary.produced[outResource] = (summary.produced[outResource] ?? 0) + output;
        const split = runInStage('overflow', () =>
          depositProductionToCityWarehouse(state, city, a, outResource, output, { isNeutral, freshOutput })
        );
        summary.publicProduced[outResource] = (summary.publicProduced[outResource] ?? 0) + split.publicAmount;
        summary.privateProduced[outResource] = (summary.privateProduced[outResource] ?? 0) + split.privateAmount;
        const prodPct = Math.round(laborRatio * enRatio * inRatio * lisEff * 100);
        const prodDetail = `${city.name} · ${a.units} ед.${prodPct < 100 ? ` · КПД ${prodPct}%` : ''}`;
        if (split.publicAmount > 1e-6) {
          recordFlow(flowBreakdowns.publicSources, outResource, def.name, prodDetail, split.publicAmount, 'pos');
        }
        if (split.privateAmount > 1e-6) {
          recordFlow(flowBreakdowns.privateSources, outResource, def.name, prodDetail, split.privateAmount, 'pos');
        }
      }
    }
    if (def.energyProdPerUnit <= 0) {
      assetOutputQty.set(a.id, output);
    }
  }

  // Refresh holds after production has deposited this turn's fresh output.
  // The earlier pre-production holds could cover only opening warehouse stock;
  // without this refresh, village/consumer trades could take a projected fresh
  // claim before the downstream factory's already-planned purchase is settled.
  for (const resource of PHYSICAL_RESOURCE_KEYS) {
    const reservations = plannedInputSellerUnits[resource];
    if (!reservations) continue;
    if (!inputHoldUnits[resource]) inputHoldUnits[resource] = {};
    for (const ownerKey of OWNER_STOCK_ORDER) {
      const planned = Math.max(0, Math.trunc(reservations[ownerKey] ?? 0));
      inputHoldUnits[resource]![ownerKey] = Math.min(
        Math.max(0, getWarehouseQty(city, resource, ownerKey)),
        planned
      );
    }
  }

  // Helper: settle a resource sale via PAY-ON-SALE.
  // Pays current-turn producer assets proportionally up to their unsold output FIRST;
  // any remainder drawn from pre-existing warehouse stock pays state/privatePool.
  // When `deductPhysical` is true, also deducts purchased qty from city warehouses.
  const creditAssetRev = (assetId: string, cents: number) => {
    if (cents <= 0) return;
    assetRevenueCents.set(assetId, (assetRevenueCents.get(assetId) ?? 0) + cents);
  };

  // Unified per-resource public offer budget & reserve floor for this city/turn.
  // Reuses state.autoTradeRules[faction][rk] ("Продажа из госсклада").
  const remainingPubOffer: Partial<Record<PhysicalResourceKey, number>> = {};
  const effectivePubReserve: Partial<Record<PhysicalResourceKey, number>> = {};
  remainingInputFundingReserveCents.state = Math.max(
    0,
    initialStateInputFundingCents - plannedInputFundingRemainingCents.state
  );
  remainingInputFundingReserveCents.workers = Math.max(
    0,
    initialInputFundingPoolCapCents.workers - plannedInputFundingRemainingCents.workers
  );
  remainingInputFundingReserveCents.specialists = Math.max(
    0,
    initialInputFundingPoolCapCents.specialists - plannedInputFundingRemainingCents.specialists
  );
  remainingInputFundingReserveCents.elites = Math.max(
    0,
    initialInputFundingPoolCapCents.elites - plannedInputFundingRemainingCents.elites
  );

  const settleResourceSale = (params: {
    buyer: WalletRef;
    resource: PhysicalResourceKey;
    qty: number;
    unitPriceCents: number;
    reasonPrefix: string;
    deductPhysical: boolean;
    maxBuyerSpendCents?: number;
    allowBuyerDebtCents?: number;
    breakdownLabel?: string;
    breakdownDetail?: string;
    /** Restrict the sale to private warehouse stock and private sellers. */
    privateSellersOnly?: boolean;
    /** Limit state participation to the unified `pubOffer` budget and reserve floor. */
    usePubOfferLimit?: boolean;
    maxPrivOffer?: number;
    maxPubOffer?: number;
    /** Optional fixed seller key order override (e.g. asset's own equity keys first). */
    sellerOrder?: OwnerKey[];
  }): { qtySettled: number; paidCents: number } => {
    const {
      buyer,
      resource,
      unitPriceCents,
      reasonPrefix,
      breakdownLabel,
      breakdownDetail,
      privateSellersOnly = false,
      usePubOfferLimit = false,
    } = params;
    const isRetailSale = /^retail_(?:base|essential|extra):/.test(params.reasonPrefix);
    let remainingWantedUnits = toStockUnits(Math.max(0, params.qty));
    if (remainingWantedUnits <= 0 || unitPriceCents <= 0) return { qtySettled: 0, paidCents: 0 };

    const liveKeys = getLiveOwnerKeys(city, { includeState: city.owner >= 0, state });
    const baseOrder = params.sellerOrder ?? OWNER_STOCK_ORDER;
    const sellerKeys = baseOrder.filter(
      (k, idx) =>
        baseOrder.indexOf(k) === idx &&
        liveKeys.includes(k) &&
        !(privateSellersOnly && k === 'state')
    );
    if (sellerKeys.length === 0) return { qtySettled: 0, paidCents: 0 };

    const reservedStateInputFunding =
      buyer.kind === 'state' && buyer.faction === city.owner
        ? getReservedStateInputFundingCents()
        : 0;
    const buyerAvail = Math.max(
      0,
      Math.trunc(getWalletBalanceCents(state, buyer)) - reservedStateInputFunding
    );
    const debtCapCents = Math.max(
      0,
      Math.trunc(
        Number.isFinite(params.allowBuyerDebtCents) ? params.allowBuyerDebtCents ?? 0 : 0
      )
    );
    let remainingCapCents =
      params.maxBuyerSpendCents !== undefined
        ? debtCapCents > 0
          ? Math.min(
              buyerAvail + debtCapCents,
              Math.max(0, Math.trunc(params.maxBuyerSpendCents))
            )
          : Math.min(buyerAvail, Math.max(0, Math.trunc(params.maxBuyerSpendCents)))
        : buyerAvail + debtCapCents;
    let privateOfferUnitsRemaining = params.maxPrivOffer !== undefined
      ? toStockUnits(Math.max(0, params.maxPrivOffer))
      : Number.POSITIVE_INFINITY;

    let totalMovedUnits = 0;
    let totalPaidCents = 0;
    for (const key of sellerKeys) {
      if (remainingWantedUnits <= 0) break;
      const stock = getWarehouseQty(city, resource, key);
      const hold = getHoldUnits(resource, key);
      const availableUnits = Math.max(0, stock - hold);
      if (availableUnits <= 0) continue;
      let allowedUnits = availableUnits;
      if (key === 'state' && usePubOfferLimit) {
        const budgetUnits = toStockUnits(remainingPubOffer[resource] ?? 0);
        // Single source of truth: remainingPubOffer already reflects the effective
        // reserve floor (or emergency physical-deficit release below default reserve).
        let offerUnits = Math.min(availableUnits, budgetUnits);
        if (params.maxPubOffer !== undefined) {
          offerUnits = Math.min(offerUnits, toStockUnits(Math.max(0, params.maxPubOffer)));
        }
        allowedUnits = offerUnits;
      }
      if (key !== 'state' && Number.isFinite(privateOfferUnitsRemaining)) {
        allowedUnits = Math.min(allowedUnits, privateOfferUnitsRemaining);
      }
      if (allowedUnits <= 0) continue;
      const ask = Math.min(remainingWantedUnits, allowedUnits);
      if (ask <= 0) continue;
      const res = tradeStockAtomic(state, {
        cityId: city.id,
        resource,
        qtyUnitsFixed: ask,
        sellerKey: key,
        buyerWallet: buyer,
        consume: true,
        unitPriceCents,
        reason: `${reasonPrefix}:${resource}:${key}`,
        ledger,
        freshOutput,
        maxBuyerSpendCents: remainingCapCents,
        allowBuyerDebtCents: debtCapCents,
      });
      if (res.movedUnits <= 0) continue;
      const moved = res.movedUnits;
      const movedDisplay = fromStockUnits(moved);
      totalMovedUnits += moved;
      totalPaidCents += res.paidCents;
      remainingWantedUnits -= moved;
      remainingCapCents = Math.max(0, remainingCapCents - res.paidCents);
      if (key !== 'state' && Number.isFinite(privateOfferUnitsRemaining)) {
        privateOfferUnitsRemaining = Math.max(0, privateOfferUnitsRemaining - moved);
      }
      if (key === 'state' && usePubOfferLimit) {
        remainingPubOffer[resource] = Math.max(0, (remainingPubOffer[resource] ?? 0) - movedDisplay);
      }
      summary.consumed[resource] = (summary.consumed[resource] ?? 0) + movedDisplay;
      if (key === 'state') {
        summary.publicConsumed[resource] = (summary.publicConsumed[resource] ?? 0) + movedDisplay;
        if (isRetailSale && res.paidCents > 0) {
          stateRetailRevenueCents[resource] =
            (stateRetailRevenueCents[resource] ?? 0) + res.paidCents;
        }
      } else {
        summary.privateConsumed[resource] = (summary.privateConsumed[resource] ?? 0) + movedDisplay;
      }
      if (breakdownLabel) {
        const det = breakdownDetail ?? city.name;
        if (key === 'state') {
          recordFlow(flowBreakdowns.publicSinks, resource, breakdownLabel, det, movedDisplay, 'neg');
        } else {
          recordFlow(flowBreakdowns.privateSinks, resource, breakdownLabel, det, movedDisplay, 'neg');
        }
      }
      for (const ap of res.assetPayments) {
        if (ap.assetId.startsWith(COTTAGE_FRESH_ASSET_PREFIX)) continue;
        creditAssetRev(ap.assetId, ap.cents);
      }
    }
    return { qtySettled: fromStockUnits(totalMovedUnits), paidCents: totalPaidCents };
  };

  // --- STEP 3b: Phase A — 3-Class Differentiated Consumption Baskets + Smooth Linear Extra Spend ---
  // Each class first pays its base basket (proportionally compressed if wallet < baseCost),
  // then spends a smooth linear share (remainingWallet * spendRate) on extra demand.
  const classWalletRef = (ck: SocialClassKey): WalletRef => ({
    kind: 'classWallet',
    cityId: city.id,
    classKey: ck,
  });
  const privateStockBeforeMarketConsumption: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    privateStockBeforeMarketConsumption[rk] = Math.max(
      0,
      getWarehouseTotal(city, rk, 'privateTotal')
    );
  }

  // Biome-agnostic informal/subsistence sector: exclude unemployed workers within
  // subsistenceCapacity from market consumption (food, water, timber/coal, fuel),
  // worker wallet deductions, and treasury state_essential_supply payouts.
  // Covered workers eat/drink directly from city-region ruins reserves (never enter
  // the market warehouse); if ruins food/water are insufficient, coverage shrinks
  // proportionally so consumption can never exceed the physical remainder.
  const totalWorkers = Math.max(0, Math.round(cityClasses.workers?.pop ?? city.pop));
  const specPop = Math.max(0, Math.round(cityClasses.specialists?.pop ?? 0));
  const elitesPop = Math.max(0, Math.round(cityClasses.elites?.pop ?? 0));
  const workersPopForSub = Math.min(totalWorkers, Math.max(0, Math.round(city.pop)));
  const activeWorkerPop = Math.max(0, Math.round(workersPopForSub * WORKFORCE_PARTICIPATION));
  // Compute employed headcount strictly for the `workers` social class using per-sector staffing mixes,
  // so specialist/elite unemployment never inflates unemployedWorkers / subsistenceCovered.
  let workersClassAllocated = 0;
  for (const a of cityAssets) {
    const wAlloc = allocatedWorkers.get(a.id) ?? 0;
    if (wAlloc <= 0) continue;
    workersClassAllocated += wAlloc * getSectorStaffingMix(a.sector).workers;
  }
  // Cap strictly at active unemployed workers (do not scale up to pull in dependents).
  const unemployedWorkers = Math.max(
    0,
    Math.min(activeWorkerPop, Math.round(activeWorkerPop - workersClassAllocated))
  );
  const preSubsistenceCapacity = Math.max(0, Math.round(computeCitySubsistenceCapacity(state, city)));
  city.subsistenceCapacity = preSubsistenceCapacity;
  city.subsistenceBaseIncomeCentsPer1k =
    typeof city.subsistenceBaseIncomeCentsPer1k === 'number' &&
    Number.isFinite(city.subsistenceBaseIncomeCentsPer1k)
      ? Math.max(0, Math.round(city.subsistenceBaseIncomeCentsPer1k))
      : SUBSISTENCE_BASE_INCOME_CENTS_PER_1K;
  const subsistenceCandidate = Math.min(unemployedWorkers, preSubsistenceCapacity);
  const {
    foodPerHead: subsistenceBaseFoodNeedPerCovered,
    waterPerHead: subsistenceBaseWaterNeedPerCovered,
  } = getSubsistenceFoodWaterNeedPerHead();
  // Smoothing applies strictly when entering subsistence (when physical capacity rises),
  // never as a way to preserve phantom coverage after ruins food/water are exhausted.
  const previousSubsistenceCovered = Math.max(
    0,
    Math.round(
      Number.isFinite(city.subsistenceCovered) ? Number(city.subsistenceCovered) : 0
    )
  );
  let subsistenceCovered = subsistenceCandidate;
  if (!startupBootstrap && subsistenceCandidate > previousSubsistenceCovered) {
    const maxEntry = Math.max(
      1,
      Math.ceil(Math.max(previousSubsistenceCovered, subsistenceCandidate) * SUBSISTENCE_MAX_DECLINE_SHARE)
    );
    subsistenceCovered = Math.min(subsistenceCandidate, previousSubsistenceCovered + maxEntry);
  }
  // Hard invariant: never exceed physical ruins food/water capacity or unemployed workers.
  subsistenceCovered = Math.max(
    0,
    Math.min(unemployedWorkers, preSubsistenceCapacity, subsistenceCovered)
  );
  const subsistenceFoodConsumed = consumeRuinResourceDirectly(
    state,
    city,
    'food',
    subsistenceCovered * subsistenceBaseFoodNeedPerCovered
  );
  const subsistenceWaterConsumed = consumeRuinResourceDirectly(
    state,
    city,
    'water',
    subsistenceCovered * subsistenceBaseWaterNeedPerCovered
  );
  summary.subsistenceFoodConsumed = subsistenceFoodConsumed;
  summary.subsistenceWaterConsumed = subsistenceWaterConsumed;
  const marketWorkers = Math.max(0, workersPopForSub - subsistenceCovered);
  city.subsistenceCovered = subsistenceCovered;
  city.marketWorkers = marketWorkers;
  summary.subsistenceCovered = subsistenceCovered;
  summary.marketWorkers = marketWorkers;

  // Tiny trickle of ancient credits from ruins to the people: strictly 10% of
  // this turn's recycler credits extraction, written off from the same ruins
  // reserves and credited to the workers' living wallet (zero internal drift;
  // ruins inflow is accounted in salvagedCreditsCents).
  const subsistenceCreditAskCents = Math.max(
    0,
    Math.round(recyclerCreditsProducedCents * SUBSISTENCE_CREDITS_RECYCLER_SHARE)
  );
  if (subsistenceCreditAskCents > 0 && city.pop > 0) {
    const creditWithdrawal = consumeRuinCreditsDirectly(state, city, subsistenceCreditAskCents);
    const recipientClass: SocialClassKey | null =
      cityClasses.workers && (cityClasses.workers.pop ?? 0) > 0
        ? 'workers'
        : primaryClassKey;
    if (
      creditWithdrawal.consumedCents > 0 &&
      recipientClass &&
      cityClasses[recipientClass]
    ) {
      const credited = creditFromRuinsCents(
        state,
        classWalletRef(recipientClass),
        creditWithdrawal.consumedCents,
        creditWithdrawal.sourceHexId ?? hexKey(city.x, city.y),
        `ruins_credits:subsistence:${city.id}:${recipientClass}`,
        ledger
      );
      if (credited > 0) {
        summary.salvagedCreditsCents += credited;
        summary.subsistenceCreditsCents = (summary.subsistenceCreditsCents ?? 0) + credited;
        cityClasses[recipientClass].lastDividendsCents += credited;
      }
    }
  }

  const classPopK: Record<SocialClassKey, number> = {
    workers: marketWorkers / 1000,
    specialists: specPop / 1000,
    elites: elitesPop / 1000,
  };
  const turnMarketPop = Math.max(0, city.pop - subsistenceCovered);
  const turnHeatBalance = computeCityHeatBalance(state, city, {
    marketPop: turnMarketPop,
    civTier,
    assetHeatCapacity,
    riverSet,
  });
  const marketPopK = turnHeatBalance.marketPopK;
  const marketFoodNeed = marketPopK * 2.0;
  const marketWaterNeed = marketPopK * 1.0;
  const marketHeatNeed = turnHeatBalance.heatDemand;
  const marketFuelNeed = marketPopK * tMeta.fuelPer1k;
  const marketGoodsNeed =
    classPopK.workers * CLASS_BASKET_MULT.workers.goodsPer1k +
    classPopK.specialists * CLASS_BASKET_MULT.specialists.goodsPer1k +
    classPopK.elites * CLASS_BASKET_MULT.elites.goodsPer1k;

  // Unified per-resource public offer budget & reserve floor for this city/turn.
  // Reuses state.autoTradeRules[faction][rk] ("Продажа из госсклада").
  const factionAutoRules = isNeutral ? undefined : state.autoTradeRules?.[city.owner];
  const goodsPriceCentsForOffer = getCityMarketPriceCents(city, 'goods');
  const goodsBasePriceCentsForOffer = Math.max(1, getBaseMarketPriceCents('goods'));
  const goodsPrivStockForOffer = getWarehouseTotal(city, 'goods', 'privateTotal');
  const goodsTradableStockForOffer = getCityTradableStock(state, city, 'goods');
  const goodsInDeficitForOffer =
    marketGoodsNeed > 1e-4 &&
    (goodsTradableStockForOffer + 1e-4 < marketGoodsNeed ||
      (summary.deficits.goods ?? 0) > 0.01 ||
      city.marketStats?.goods?.pressure === 'deficit');
  const goodsEmergencyBelowReserve =
    goodsInDeficitForOffer && goodsPrivStockForOffer + 1e-4 < marketGoodsNeed;
  const emergencyGoodsSurplusSale =
    goodsInDeficitForOffer &&
    goodsPriceCentsForOffer + 1e-6 >=
      goodsBasePriceCentsForOffer * GOODS_EMERGENCY_SALE_PRICE_MULT;
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    const pubStock = getWarehouseTotal(city, rk, 'state');
    const pubNet = (summary.publicProduced[rk] ?? 0) - (summary.publicConsumed[rk] ?? 0);
    const { pubOffer, reserve } = computePublicOffer({
      rule: factionAutoRules?.[rk],
      pubStock,
      pubNet,
      city,
      resource: rk,
      emergencySellAboveReserve: rk === 'goods' && emergencyGoodsSurplusSale,
      allowEmergencyBelowReserve: rk === 'goods' && goodsEmergencyBelowReserve,
    });
    remainingPubOffer[rk] = pubOffer;
    effectivePubReserve[rk] = reserve;
  }
  const classBaseWeights = (rk: PhysicalResourceKey): Record<SocialClassKey, number> => {
    const pick = (ck: SocialClassKey) => {
      const b = CLASS_BASKET_MULT[ck];
      if (rk === 'food') return b.food;
      if (rk === 'water') return b.water;
      if (rk === 'fuel') return b.fuel;
      if (rk === 'goods') return b.goodsPer1k;
      if (rk === 'hitech') return b.hitechPer1k;
      return b.heat;
    };
    return {
      workers: Math.max(0, classPopK.workers * pick('workers')),
      specialists: Math.max(0, classPopK.specialists * pick('specialists')),
      elites: Math.max(0, classPopK.elites * pick('elites')),
    };
  };

  // Precompute each class's mandatory survival basket (food, water, fuel) separately
  // so expensive or scarce consumer goods/HiTech NEVER compress basic survival purchases.
  const classBaseScale: Record<SocialClassKey, number> = { workers: 1, specialists: 1, elites: 1 };
  const classBaseEstimateCents: Record<SocialClassKey, number> = { workers: 0, specialists: 0, elites: 0 };
  const classExtraBudgetCents: Record<SocialClassKey, number> = { workers: 0, specialists: 0, elites: 0 };
  // Hard affordability gate: a class that cannot pay its base basket may not
  // spend on extra consumption, savings sweeps or new private investments.
  const classBaseUnaffordable: Record<SocialClassKey, boolean> = {
    workers: false,
    specialists: false,
    elites: false,
  };
  const heatWeightByClass: Record<SocialClassKey, number> = {
    workers: Math.max(0, classPopK.workers * CLASS_BASKET_MULT.workers.heat),
    specialists: Math.max(0, classPopK.specialists * CLASS_BASKET_MULT.specialists.heat),
    elites: Math.max(0, classPopK.elites * CLASS_BASKET_MULT.elites.heat),
  };
  const totalHeatWeight =
    heatWeightByClass.workers + heatWeightByClass.specialists + heatWeightByClass.elites;
  const totalExpectedHeatCostCents = turnHeatBalance.estimatedTotalCostCents;
  for (const ck of activeClassKeys) {
    const cls = cityClasses[ck];
    if (!cls) continue;
    const pk = classPopK[ck];
    const b = CLASS_BASKET_MULT[ck];
    const heatShare =
      totalHeatWeight > 1e-9
        ? heatWeightByClass[ck] / totalHeatWeight
        : ck === primaryClassKey
          ? 1
          : 0;
    const expectedHeatCostCents = Math.round(totalExpectedHeatCostCents * heatShare);
    const mandatoryCostCents =
      Math.round(pk * 2.0 * b.food * getCityMarketPriceCents(city, 'food')) +
      Math.round(pk * 1.0 * b.water * getCityMarketPriceCents(city, 'water')) +
      Math.round(pk * tMeta.fuelPer1k * b.fuel * getCityMarketPriceCents(city, 'fuel')) +
      expectedHeatCostCents;
    classBaseEstimateCents[ck] = mandatoryCostCents;
    const avail = Math.max(0, Math.trunc(cls.walletCents));
    classBaseScale[ck] = mandatoryCostCents > 0 ? Math.min(1, avail / mandatoryCostCents) : 1;
    if (mandatoryCostCents > 0 && avail < mandatoryCostCents) {
      classBaseUnaffordable[ck] = true;
    }
  }

  const buyCitizenGood = (
    rk: PhysicalResourceKey,
    qty: number,
    label: string,
    opts?: { discretionaryAfterCushion?: boolean; housingCushionCents?: number }
  ) => {
    if (qty <= 1e-6) return 0;
    const cw = classBaseWeights(rk);
    const cwSum = cw.workers + cw.specialists + cw.elites;
    let totalSettled = 0;
    for (const ck of activeClassKeys) {
      const cls = cityClasses[ck];
      if (!cls) continue;
      const share = cwSum > 0 ? cw[ck] / cwSum : ck === primaryClassKey ? 1 : 0;
      const clsQty = qty * share;
      if (clsQty <= 1e-6) continue;
      const wRef = classWalletRef(ck);
      const avail = Math.max(0, Math.trunc(cls.walletCents));
      const maxSpend = opts?.discretionaryAfterCushion
        ? Math.max(
            0,
            avail -
              (classBaseEstimateCents[ck] ?? 0) -
              (CLASS_BASKET_MULT[ck].usesHousing ? (opts.housingCushionCents ?? 0) : 0)
          )
        : Math.min(avail, Math.round(avail * Math.max(0.1, classBaseScale[ck])));
      const unitPriceForBase = getCityMarketPriceCents(city, rk);
      if (
        !opts?.discretionaryAfterCushion &&
        unitPriceForBase > 0 &&
        calcCostCents(toStockUnits(clsQty), unitPriceForBase) > avail
      ) {
        classBaseUnaffordable[ck] = true;
      }
      if (maxSpend <= 0) continue;
      const res = settleResourceSale({
        buyer: wRef,
        resource: rk,
        qty: clsQty,
        unitPriceCents: unitPriceForBase,
        reasonPrefix: `retail_base:${ck}`,
        deductPhysical: true,
        usePubOfferLimit: true,
        maxBuyerSpendCents: maxSpend,
        breakdownLabel: `${label} (${ck})`,
        breakdownDetail: city.name,
      });
      cls.lastBaseConsumptionCents += res.paidCents;
      summary.citizenRetailCents += res.paidCents;
      totalSettled += res.qtySettled;
    }
    return totalSettled;
  };

  // Future-reform switch: treasury purchases of missing essentials from private sellers.
  // Disabled by default (share 0): citizens buy only with their own money and the treasury
  // is reserved for state assets, inputs, wages and state obligations.
  const stateEssentialSupplyShare = (() => {
    if (city.policy?.stateEssentialSupplyEnabled !== true) return 0;
    const rawPct = Number(city.policy?.stateEssentialSupplySharePct ?? 0);
    if (!Number.isFinite(rawPct) || rawPct <= 0) return 0;
    return Math.max(0, Math.min(1, rawPct / 100));
  })();

  // Emergency life support (food/water) bypasses the public sale limit when
  // private stock is exhausted or citizens cannot afford remaining needs.
  // Heating fuels (coal/timber) also allow emergency rationing when private
  // stock is completely exhausted, while liquid fuel stays strictly capped by pubOffer.
  const buyEssentialGood = (rk: PhysicalResourceKey, qty: number, citizenLabel: string, stateLabel: string) => {
    if (qty <= 1e-6) return 0;
    let delivered = buyCitizenGood(rk, qty, citizenLabel);
    let remaining = Math.max(0, qty - delivered);
    // After every class pays what its wallet can cover, any remaining vital demand in a
    // neutral city must be rationed from physically available stock. Gating this on
    // "all wallets are exactly zero" turns partial wallets into a phantom physical
    // deficit and demographic deaths even while the warehouse still holds water/food.
    const isNeutralVitalEmergency =
      !options?.startupBootstrap &&
      isNeutral &&
      (rk === 'food' || rk === 'water');
    if (remaining > 1e-6 && isNeutralVitalEmergency) {
      // Neutral cities have no treasury ration, but the physical stockpile still
      // feeds residents when individual class wallets cannot cover their basket
      // share. Ration the physically available remainder without minting or
      // destroying money (free release from live owners, like emergency state ration).
      let remainingUnits = toStockUnits(remaining);
      const livePrivateKeys = getLiveOwnerKeys(city, { includeState: false, state });
      for (const key of OWNER_STOCK_ORDER) {
        if (remainingUnits <= 0) break;
        if (key === 'state' || !livePrivateKeys.includes(key)) continue;
        const avail = Math.max(
          0,
          getWarehouseQty(city, rk, key) - getHoldUnits(rk, key)
        );
        const take = Math.min(avail, remainingUnits);
        if (take <= 0) continue;
        const moved = consumeStock(
          state,
          city,
          key,
          rk,
          take,
          `neutral_ration:emergency_vital:${rk}:${city.id}`
        );
        if (moved <= 0) continue;
        discardFreshOutputForOwner(freshOutput, rk, key, moved);
        remainingUnits -= moved;
        const movedDisplay = fromStockUnits(moved);
        summary.privateConsumed[rk] = (summary.privateConsumed[rk] ?? 0) + movedDisplay;
        summary.consumed[rk] = (summary.consumed[rk] ?? 0) + movedDisplay;
        recordFlow(
          flowBreakdowns.privateSinks,
          rk,
          citizenLabel,
          city.name,
          movedDisplay,
          'neg'
        );
      }
      const rationed = fromStockUnits(toStockUnits(remaining) - remainingUnits);
      delivered += rationed;
      remaining = Math.max(0, remaining - rationed);
    }
    if (remaining <= 1e-6 || isNeutral || !stateRef) return delivered;

    const isEmergencyVital = rk === 'food' || rk === 'water';
    const isHeatingFuel = rk === 'coal';
    const privAvail = getWarehouseTotal(city, rk, 'privateTotal');

    const rationFromState = (requestedDisplay: number, rationReason: string): number => {
      const availUnits = Math.max(0, getWarehouseQty(city, rk, 'state') - getHoldUnits(rk, 'state'));
      const wantUnits = Math.min(toStockUnits(Math.max(0, requestedDisplay)), availUnits);
      if (wantUnits <= 0) return 0;
      const countPrivateFreshUnitsOnState = (): number => {
        const perResource = freshOutput.byResource[rk];
        if (!perResource) return 0;
        let privUnits = 0;
        for (const [assetId, claims] of Object.entries(perResource)) {
          const u = Math.max(0, Math.trunc(claims?.state ?? 0));
          if (u <= 0) continue;
          if (assetId.startsWith(COTTAGE_FRESH_ASSET_PREFIX)) {
            privUnits += u;
            continue;
          }
          const asset = (state.assets ?? []).find((a) => a.id === assetId);
          if (!asset || getAssetPrivateShare(asset) > 1e-9) {
            privUnits += u;
          }
        }
        return privUnits;
      };
      let movedUnits = 0;
      let externalProducerPaidCents = 0;
      const rationPriceCents = Math.max(0, getCityMarketPriceCents(city, rk));
      // Treasury -> state warehouse settlement:
      // - state's own share is an internal bookkeeping settlement (zero cash moved);
      // - fresh-output claims are paid to producing assets/owners from treasury;
      // - private fresh claims on mixed assets may NEVER be expropriated for free
      //   when the treasury runs dry (only pure state stock/share can be rationed free).
      if (stateRef && rationPriceCents > 0) {
        const stateBalanceCents = Math.max(0, Math.trunc(getWalletBalanceCents(state, stateRef)));
        const paidRation = tradeStockAtomic(state, {
          cityId: city.id,
          resource: rk,
          qtyUnitsFixed: wantUnits,
          sellerKey: 'state',
          buyerWallet: stateRef,
          consume: true,
          unitPriceCents: rationPriceCents,
          reason: `state_ration:${rationReason}:${rk}:paid`,
          ledger,
          freshOutput,
          maxBuyerSpendCents: stateBalanceCents,
        });
        if (paidRation.movedUnits > 0) {
          movedUnits += paidRation.movedUnits;
          externalProducerPaidCents += paidRation.freshAssetPaidCents;
          for (const ap of paidRation.assetPayments) {
            if (ap.assetId.startsWith(COTTAGE_FRESH_ASSET_PREFIX)) continue;
            creditAssetRev(ap.assetId, ap.cents);
          }
        }
      }
      const remainingUnits = wantUnits - movedUnits;
      if (remainingUnits > 0) {
        const curAvailUnits = Math.max(
          0,
          getWarehouseQty(city, rk, 'state') - getHoldUnits(rk, 'state')
        );
        const unpaidPrivateFreshUnits = countPrivateFreshUnitsOnState();
        const freeCapUnits = Math.max(0, curAvailUnits - unpaidPrivateFreshUnits);
        const freeAskUnits = Math.min(remainingUnits, freeCapUnits);
        if (freeAskUnits > 0) {
          const freeMoved = consumeStock(
            state,
            city,
            'state',
            rk,
            freeAskUnits,
            `state_ration:${rationReason}:${rk}:${city.id}`
          );
          if (freeMoved > 0) {
            discardFreshOutputForOwner(freshOutput, rk, 'state', freeMoved);
            movedUnits += freeMoved;
          }
        }
      }
      const movedDisplay = fromStockUnits(movedUnits);
      if (movedDisplay > 0) {
        summary.publicConsumed[rk] = (summary.publicConsumed[rk] ?? 0) + movedDisplay;
        summary.consumed[rk] = (summary.consumed[rk] ?? 0) + movedDisplay;
        remainingPubOffer[rk] = Math.max(0, (remainingPubOffer[rk] ?? 0) - movedDisplay);
        // Track treasury payments to producers separately from retail sales revenue.
        if (externalProducerPaidCents > 0) {
          stateProducerPaymentsCents[rk] =
            (stateProducerPaymentsCents[rk] ?? 0) + externalProducerPaidCents;
        }
        recordFlow(flowBreakdowns.publicSinks, rk, stateLabel, city.name, movedDisplay, 'neg');
      }
      return movedDisplay;
    };

    if (isEmergencyVital) {
      if (privAvail > 1e-6 && stateEssentialSupplyShare > 0) {
        const statePurchase = settleResourceSale({
          buyer: stateRef,
          resource: rk,
          qty: remaining * stateEssentialSupplyShare,
          unitPriceCents: getCityMarketPriceCents(city, rk),
          reasonPrefix: 'state_essential_supply',
          deductPhysical: true,
          privateSellersOnly: true,
          breakdownLabel: stateLabel,
          breakdownDetail: city.name,
        });
        delivered += statePurchase.qtySettled;
        remaining = Math.max(0, remaining - statePurchase.qtySettled);
      }
      if (
        remaining > 1e-6 &&
        (getWarehouseTotal(city, rk, 'privateTotal') <= 1e-6 ||
          remaining > Math.max(1e-6, qty * 0.01))
      ) {
        // Remaining vital demand is either physically uncovered in the private key or
        // unaffordable for some classes even though the state/private warehouse has
        // stock. Emergency life support must not be gated on privateTotal === 0:
        // let workers pay producers first (preserving pay-on-sale revenue), then
        // ration any still-unaffordable remainder from the state key.
        const workersWallet = classWalletRef('workers');
        const workersAvail = Math.max(0, getWalletBalanceCents(state, workersWallet));
        if (workersAvail > 0) {
          const citEmergency = settleResourceSale({
            buyer: workersWallet,
            resource: rk,
            qty: remaining,
            unitPriceCents: getCityMarketPriceCents(city, rk),
            reasonPrefix: 'retail_essential',
            deductPhysical: true,
            maxBuyerSpendCents: workersAvail,
            breakdownLabel: citizenLabel,
            breakdownDetail: city.name,
          });
          if (cityClasses.workers) cityClasses.workers.lastBaseConsumptionCents += citEmergency.paidCents;
          summary.citizenRetailCents += citEmergency.paidCents;
          delivered += citEmergency.qtySettled;
          remaining = Math.max(0, remaining - citEmergency.qtySettled);
          remainingPubOffer[rk] = Math.max(0, (remainingPubOffer[rk] ?? 0) - citEmergency.qtySettled);
        }
        if (remaining > 1e-6) {
          const publicRation = rationFromState(remaining, 'emergency_vital');
          delivered += publicRation;
        }
      }
      return delivered;
    }

    // Non-vital goods: remainingPubOffer from computePublicOffer is the single source
    // of truth (no duplicate pubAboveReserve clamp), except emergency heating coal when
    // private stock is completely empty.
    const stateAvail = fromStockUnits(Math.max(0, getWarehouseQty(city, rk, 'state') - getHoldUnits(rk, 'state')));
    const pubAllowed =
      isHeatingFuel && privAvail <= 1e-6
        ? Math.min(remaining, stateAvail)
        : Math.min(remaining, stateAvail, Math.max(0, remainingPubOffer[rk] ?? 0));
    if (pubAllowed > 1e-6) {
      const rationed = rationFromState(pubAllowed, 'essential_heating');
      delivered += rationed;
      remaining = Math.max(0, remaining - rationed);
    }
    if (remaining > 1e-6 && privAvail > 1e-6 && stateEssentialSupplyShare > 0) {
      const statePurchase = settleResourceSale({
        buyer: stateRef,
        resource: rk,
        qty: remaining * stateEssentialSupplyShare,
        unitPriceCents: getCityMarketPriceCents(city, rk),
        reasonPrefix: 'state_essential_supply',
        deductPhysical: true,
        privateSellersOnly: true,
        breakdownLabel: stateLabel,
        breakdownDetail: city.name,
      });
      delivered += statePurchase.qtySettled;
    }
    return delivered;
  };

  // Pricing-only deficit split: affordability-driven shortfalls never raise prices,
  // and price pressure uses only genuine physical shortage on the private warehouse.
  const pricingPhysicalDeficit: Partial<Record<PhysicalResourceKey, number>> = {};
  const pricingAffordabilityDeficit: Partial<Record<PhysicalResourceKey, number>> = {};
  const foodDeficitBeforeConsumer = summary.deficits.food ?? 0;
  const foodPrivateBefore = Math.max(
    0,
    privateStockBeforeMarketConsumption.food ?? getWarehouseTotal(city, 'food', 'privateTotal')
  );
  const foodAvailBefore = getWarehouseTotal(city, 'food', 'total');
  const foodMarketDelivered = buyEssentialGood('food', marketFoodNeed, 'Жители (еда)', 'Госснабжение жителей (еда)');
  const foodTotalShortfall = Math.max(0, marketFoodNeed - foodMarketDelivered);
  const foodPhysicalShortfall = Math.max(0, marketFoodNeed - Math.min(marketFoodNeed, foodAvailBefore));
  const foodAffordabilityShortfall = Math.max(0, foodTotalShortfall - foodPhysicalShortfall);
  if (foodTotalShortfall > marketFoodNeed * 0.01) {
    summary.deficits.food = (summary.deficits.food ?? 0) + foodTotalShortfall;
  }
  summary.foodPhysicalDeficit = foodPhysicalShortfall > marketFoodNeed * 0.01 ? foodPhysicalShortfall : 0;
  summary.foodAffordabilityDeficit = foodAffordabilityShortfall > marketFoodNeed * 0.01 ? foodAffordabilityShortfall : 0;
  pricingPhysicalDeficit.food = Math.max(
    foodDeficitBeforeConsumer,
    marketFoodNeed > 0
      ? Math.max(0, marketFoodNeed - Math.min(marketFoodNeed, foodPrivateBefore))
      : 0
  );
  pricingAffordabilityDeficit.food = summary.foodAffordabilityDeficit;

  const waterDeficitBeforeConsumer = summary.deficits.water ?? 0;
  const waterPrivateBefore = Math.max(
    0,
    privateStockBeforeMarketConsumption.water ?? getWarehouseTotal(city, 'water', 'privateTotal')
  );
  const waterAvailBefore = getWarehouseTotal(city, 'water', 'total');
  const waterMarketDelivered = buyEssentialGood('water', marketWaterNeed, 'Жители (вода)', 'Госснабжение жителей (вода)');
  const waterTotalShortfall = Math.max(0, marketWaterNeed - waterMarketDelivered);
  const waterPhysicalShortfall = Math.max(0, marketWaterNeed - Math.min(marketWaterNeed, waterAvailBefore));
  const waterAffordabilityShortfall = Math.max(0, waterTotalShortfall - waterPhysicalShortfall);
  if (waterTotalShortfall > marketWaterNeed * 0.01) {
    summary.deficits.water = (summary.deficits.water ?? 0) + waterTotalShortfall;
  }
  summary.waterPhysicalDeficit = waterPhysicalShortfall > marketWaterNeed * 0.01 ? waterPhysicalShortfall : 0;
  summary.waterAffordabilityDeficit = waterAffordabilityShortfall > marketWaterNeed * 0.01 ? waterAffordabilityShortfall : 0;
  pricingPhysicalDeficit.water = Math.max(
    waterDeficitBeforeConsumer,
    marketWaterNeed > 0
      ? Math.max(0, marketWaterNeed - Math.min(marketWaterNeed, waterPrivateBefore))
      : 0
  );
  pricingAffordabilityDeficit.water = summary.waterAffordabilityDeficit;

  const housingTariffEstimateCents = cityAssets
    .filter((a) => a.sector === 'housing')
    .reduce((sum, a) => sum + Math.round(a.units * getCityServicePriceCents(city, 'housing')), 0);

  const getClassBaseConsumptionNeedCents = (ck: SocialClassKey): number => {
    const cls = cityClasses[ck];
    if (!cls) return 0;
    const usesHousing = Boolean(CLASS_BASKET_MULT[ck].usesHousing);
    const estimatedBase =
      (classBaseEstimateCents[ck] ?? 0) + (usesHousing ? housingTariffEstimateCents : 0);
    const actualBase =
      Math.max(0, Math.trunc(cls.lastBaseConsumptionCents ?? 0)) +
      (usesHousing ? Math.max(0, Math.trunc(cls.lastHousingPaidCents ?? 0)) : 0);
    return Math.max(estimatedBase, actualBase);
  };

  /** Optional spending is allowed only when current income plus the wallet buffer covers base consumption. */
  const classCanCoverBaseFromIncomeAndWallet = (
    ck: SocialClassKey,
    opts?: { incomeAlreadyCredited?: boolean }
  ): boolean => {
    const cls = cityClasses[ck];
    if (!cls) return true;
    const baseNeed = getClassBaseConsumptionNeedCents(ck);
    if (baseNeed <= 0) return true;
    const wallet = Math.max(0, Math.trunc(cls.walletCents ?? 0));
    const currentIncome =
      Math.max(0, Math.trunc(cls.lastWagesCents ?? 0)) +
      Math.max(0, Math.trunc(cls.lastDividendsCents ?? 0));
    const available = opts?.incomeAlreadyCredited ? wallet : wallet + currentIncome;
    return available + 1e-6 >= baseNeed;
  };

  // Available discretionary wallet balance above a 2-turn survival basket cushion (+ housing for specialists).
  // Used so service fees and private loss_call fallbacks draw from current income wallets first without starving essentials.
  const getClassDiscretionaryWalletCents = (ck: SocialClassKey): number => {
    const cls = cityClasses[ck];
    if (!cls) return 0;
    const baseCushion =
      ((classBaseEstimateCents[ck] ?? 0) +
        (CLASS_BASKET_MULT[ck].usesHousing ? housingTariffEstimateCents : 0)) *
      2;
    return Math.max(0, Math.trunc(cls.walletCents) - baseCushion);
  };

  // Urban & Defense Service Assets
  // HOUSING is bound STRICTLY to specialists (workers and elites are excluded!).
  // Strict rule: service:* fees are paid ONLY from customers' current income/wallets or state treasury —
  // never directly from private investPool (which is reserved for construction, expansion, and capped loss_call).
  const payServiceAsset = (a: PropertyAsset, targetCents: number, primary: 'citizens' | 'state' | 'pool') => {
    if (targetCents <= 0) return;
    const assetRef = { kind: 'asset' as const, assetId: a.id };
    let paid = 0;
    if (a.sector === 'housing') {
      if (!cityClasses.specialists) return;
      const specRef = classWalletRef('specialists');
      const paidSpec = transfer(state, specRef, assetRef, targetCents, 'service:housing:specialists', {
        capToAvailable: true,
        ledger,
      });
      if (paidSpec < targetCents) classBaseUnaffordable.specialists = true;
      cityClasses.specialists.lastBaseConsumptionCents += paidSpec;
      cityClasses.specialists.lastHousingPaidCents += paidSpec;
      paid += paidSpec;
      creditAssetRev(a.id, paid);
      return;
    }
    if (primary === 'citizens') {
      const isPureService = a.sector === 'entertainment_hub' || a.sector === 'heating_plant' || a.sector === 'recycler';
      const totalShareCit = Math.round(targetCents * (isPureService ? 1 : 0.45));
      const wMult =
        a.sector === 'hospital'
          ? CLASS_BASKET_MULT.workers.hospitalMult
          : a.sector === 'security_hq'
            ? CLASS_BASKET_MULT.workers.securityMult
            : a.sector === 'entertainment_hub'
              ? CLASS_BASKET_MULT.workers.entertainmentMult
              : CLASS_BASKET_MULT.workers.heat;
      const sMult =
        a.sector === 'hospital'
          ? CLASS_BASKET_MULT.specialists.hospitalMult
          : a.sector === 'security_hq'
            ? CLASS_BASKET_MULT.specialists.securityMult
            : a.sector === 'entertainment_hub'
              ? CLASS_BASKET_MULT.specialists.entertainmentMult
              : CLASS_BASKET_MULT.specialists.heat;
      const eMult =
        a.sector === 'hospital'
          ? CLASS_BASKET_MULT.elites.hospitalMult
          : a.sector === 'security_hq'
            ? CLASS_BASKET_MULT.elites.securityMult
            : a.sector === 'entertainment_hub'
              ? CLASS_BASKET_MULT.elites.entertainmentMult
              : CLASS_BASKET_MULT.elites.heat;
      const ww = classPopK.workers * wMult;
      const sw = classPopK.specialists * sMult;
      const ew = classPopK.elites * eMult;
      const sumW = ww + sw + ew;
      if (sumW > 0) {
        const candidates: { ck: SocialClassKey; w: number }[] = [
          { ck: 'workers', w: ww },
          { ck: 'specialists', w: sw },
          { ck: 'elites', w: ew },
        ];
        const weights = candidates.filter((x) => x.w > 0);
        let remCit = totalShareCit;
        for (let i = 0; i < weights.length; i++) {
          const { ck, w } = weights[i];
          const share = i === weights.length - 1 ? remCit : Math.min(remCit, Math.round((totalShareCit * w) / sumW));
          if (share <= 0) continue;
          if (!cityClasses[ck]) continue;
          const p = transfer(state, classWalletRef(ck), assetRef, share, `service:${a.sector}:${ck}`, {
            capToAvailable: true,
            ledger,
          });
          if (
            p < share &&
            (a.sector === 'heating_plant' || a.sector === 'recycler')
          ) {
            classBaseUnaffordable[ck] = true;
          }
          cityClasses[ck].lastBaseConsumptionCents += p;
          paid += p;
          remCit = Math.max(0, remCit - share);
        }
      }
      const rem = targetCents - paid;
      if (rem > 0 && stateRef && (a.sector === 'hospital' || a.sector === 'security_hq')) {
        paid += transfer(state, stateRef, assetRef, rem, `service:${a.sector}:state`, {
          capToAvailable: true,
          ledger,
        });
      }
    } else if (primary === 'state') {
      if (stateRef) {
        paid += transfer(state, stateRef, assetRef, targetCents, `service:${a.sector}:state`, {
          capToAvailable: true,
          ledger,
        });
      }
    } else {
      // warehouse: paid from state treasury (for state share) and live private class wallets
      // (strictly above survival cushion, never directly from investPool).
      const liveOwners = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
      const eqSplit = splitEquityCentsForCity(city, targetCents, a.equityCents, liveOwners, {
        excludeState: isNeutral,
      });
      if (stateRef && eqSplit.state > 0) {
        paid += transfer(state, stateRef, assetRef, eqSplit.state, `service:${a.sector}:state`, {
          capToAvailable: true,
          ledger,
        });
      }
      for (const ck of activeClassKeys) {
        const share = eqSplit[ck] ?? 0;
        if (share <= 0 || !cityClasses[ck]) continue;
        const spendable = getClassDiscretionaryWalletCents(ck);
        const ask = Math.min(share, spendable);
        if (ask <= 0) continue;
        paid += transfer(state, classWalletRef(ck), assetRef, ask, `service:${a.sector}:${ck}`, {
          capToAvailable: true,
          ledger,
        });
      }
    }
    creditAssetRev(a.id, paid);
  };

  let remHeat = marketHeatNeed;
  const heatRecyclers = cityAssets
    .filter((a) => a.sector === 'recycler' && (assetHeatCapacity.get(a.id) ?? 0) > 1e-6)
    .sort((x, y) => x.id.localeCompare(y.id));
  const heatingPlants = cityAssets
    .filter((a) => a.sector === 'heating_plant' && (assetHeatCapacity.get(a.id) ?? 0) > 1e-6)
    .sort((x, y) => x.id.localeCompare(y.id));
  const supplyHeatFromAssets = (assets: PropertyAsset[]) => {
    for (const a of assets) {
      if (remHeat <= 1e-4) break;
      const cap = assetHeatCapacity.get(a.id) ?? 0;
      if (cap <= 1e-6) continue;
      const delivered = Math.min(remHeat, cap);
      if (delivered <= 1e-6) continue;
      remHeat = Math.max(0, remHeat - delivered);
      const heatPriceCents = getCityServicePriceCents(city, 'heat');
      const targetCents = Math.round(delivered * heatPriceCents);
      payServiceAsset(a, targetCents, 'citizens');
      assetHeatSupplied.set(a.id, (assetHeatSupplied.get(a.id) ?? 0) + delivered);
      if (a.sector === 'heating_plant') {
        assetOutputQty.set(a.id, (assetOutputQty.get(a.id) ?? 0) + delivered);
      }
    }
  };
  const supplyHeatFromCoal = () => {
    // Heating fuel uses coal (timber resource was removed; wood_power/charcoal_kiln draw directly from forest hexes).
    if (remHeat > 1e-4) {
      const coalUsed = buyEssentialGood('coal', remHeat / 2.0, 'Отопление города (уголь)', 'Госснабжение: отопление (уголь)');
      remHeat = Math.max(0, remHeat - coalUsed * 2.0);
    }
  };
  // Recyclers with remaining ruin fuel and active heating_plants supply heat first
  // on ALL civ tiers; coal serves strictly as residual backup.
  supplyHeatFromAssets(heatRecyclers);
  supplyHeatFromAssets(heatingPlants);
  supplyHeatFromCoal();
  const fuelDeficitBeforeConsumer = summary.deficits.fuel ?? 0;
  const fuelDelivered = marketFuelNeed > 1e-4 ? buyEssentialGood('fuel', marketFuelNeed, 'Жители (топливо)', 'Госснабжение жителей (топливо)') : 0;
  const fuelTotalShortfall = marketFuelNeed > 1e-4 ? Math.max(0, marketFuelNeed - fuelDelivered) : 0;
  if (marketFuelNeed > 1e-4 && fuelDelivered < marketFuelNeed * 0.99) {
    summary.deficits.fuel = (summary.deficits.fuel ?? 0) + fuelTotalShortfall;
  }
  {
    const fuelPrivateBefore = Math.max(
      0,
      privateStockBeforeMarketConsumption.fuel ?? getWarehouseTotal(city, 'fuel', 'privateTotal')
    );
    const fuelPhysicalShortfall = Math.max(
      0,
      marketFuelNeed - Math.min(marketFuelNeed, getWarehouseTotal(city, 'fuel', 'total'))
    );
    pricingPhysicalDeficit.fuel = Math.max(
      fuelDeficitBeforeConsumer,
      marketFuelNeed > 0
        ? Math.max(0, marketFuelNeed - Math.min(marketFuelNeed, fuelPrivateBefore))
        : 0
    );
    pricingAffordabilityDeficit.fuel = Math.max(
      0,
      fuelTotalShortfall - fuelPhysicalShortfall
    );
  }
  // Base consumer goods demand across all 3 classes — spent strictly from wallet remainder
  // AFTER mandatory survival basket (food, water, heat, fuel + housing cushion for specialists).

  // --- Cottage / handicraft household production (no asset, no investPool, no credit minting) ---
  // Uses strictly free unemployed labor beyond subsistence coverage, so it runs in parallel
  // with ruins/subsistence without competing for that capacity. Inputs (iron OR rare, never both)
  // are bought at market price from the workers' class wallet before production; output is sold
  // through the normal goods market and its proceeds go directly to the workers' class wallet.
  {
    const cottageFreshId = `${COTTAGE_FRESH_ASSET_PREFIX}${city.id}`;
    const workersWallet = classWalletRef('workers');
    const registerCottageClaim = (units: number) => {
      if (units <= 0) return;
      const perResource = freshOutput.byResource.goods ?? (freshOutput.byResource.goods = {});
      const perAsset = perResource[cottageFreshId] ?? (perResource[cottageFreshId] = {});
      perAsset.workers = (perAsset.workers ?? 0) + units;
    };
    // Re-register carried cottage goods from previous turns as fresh workers output so
    // their eventual sale proceeds still belong to the workers class wallet, not investPool.
    const carryUnits = Math.min(
      Math.max(0, Math.trunc(city.cottageGoodsCarryUnits ?? 0)),
      getWarehouseQty(city, 'goods', 'workers')
    );
    city.cottageGoodsCarryUnits = 0;
    registerCottageClaim(carryUnits);

    // Cottage labor is a fixed share of ALL unemployed workers and runs in parallel
    // with ruins scavenging / subsistence (never competing for the same labor pool).
    const availableCottageWorkers = Math.floor(unemployedWorkers * COTTAGE_FREE_UNEMPLOYED_LABOR_SHARE);
    const goodsTradableStock = getCityTradableStock(state, city, 'goods');
    const marketGoodsGap = Math.max(0, marketGoodsNeed - goodsTradableStock);
    const goodsPriceCents = getCityMarketPriceCents(city, 'goods');
    const goodsBaseCents = Math.max(1, getBaseMarketPriceCents('goods'));
    const goodsAboveBase = goodsPriceCents > goodsBaseCents * 1.01;
    const goodsDeficitSignal =
      marketGoodsGap > 0.01 || (summary.deficits.goods ?? 0) > 0.01 || goodsAboveBase;
    const cottageTargetGap = goodsDeficitSignal
      ? Math.max(
          marketGoodsGap,
          summary.deficits.goods ?? 0,
          goodsAboveBase ? marketGoodsNeed * COTTAGE_GOODS_SCARCITY_TARGET_SHARE : 0
        )
      : 0;
    const freePrivateGoodsCapacity = Math.max(
      0,
      Math.trunc(getWarehouseFreeUnits(state, city, 'workers', 'goods'))
    );
    // getWarehouseFreeUnits returns fixed stock units already; caps below stay in stock units.
    const potentialGoodsUnits = Math.min(
      toStockUnits(availableCottageWorkers * COTTAGE_GOODS_PER_WORKER),
      toStockUnits(cottageTargetGap),
      freePrivateGoodsCapacity
    );

    const sellerKeys = OWNER_STOCK_ORDER.filter((k) =>
      getLiveOwnerKeys(city, { includeState: !isNeutral, state }).includes(k)
    );
    const cottageSellerOrder: OwnerKey[] = [
      'workers',
      'specialists',
      'elites',
      'state',
    ].filter((k): k is OwnerKey => sellerKeys.includes(k as OwnerKey));
    type CottageInputAvail = { private: number; public: number; total: number };
    const getCottageMarketAvail = (rk: 'iron' | 'rare'): CottageInputAvail => {
      let privateAvail = 0;
      let publicAvail = 0;
      for (const key of sellerKeys) {
        const stock = getWarehouseQty(city, rk, key);
        const hold = getHoldUnits(rk, key);
        let allowed = Math.max(0, stock - hold);
        if (key === 'state') {
          const reserveUnits = toStockUnits(effectivePubReserve[rk] ?? 0);
          const budgetUnits = toStockUnits(remainingPubOffer[rk] ?? 0);
          allowed = Math.min(allowed, budgetUnits, Math.max(0, stock - hold - reserveUnits));
          publicAvail += Math.max(0, allowed);
        } else {
          privateAvail += Math.max(0, allowed);
        }
      }
      return { private: privateAvail, public: publicAvail, total: privateAvail + publicAvail };
    };

    const cottageInputAvail: Record<'iron' | 'rare', CottageInputAvail> = {
      iron: getCottageMarketAvail('iron'),
      rare: getCottageMarketAvail('rare'),
    };
    const hasAnyCottageInput =
      cottageInputAvail.iron.total > 0 || cottageInputAvail.rare.total > 0;

    let cottageStopReason: string | null = null;
    summary.cottageWorkers = 0;
    summary.cottageInputResource = null;
    summary.cottageInputConsumed = 0;
    summary.cottageGoodsProduced = 0;
    summary.cottageInputPaidCents = 0;
    summary.cottageStopReason = null;
    city.cottageWorkers = 0;
    city.cottageInputResource = null;
    city.cottageGoodsProduced = 0;
    city.cottageInputConsumed = 0;
    city.cottageStopReason = null;

    if (availableCottageWorkers <= 0) {
      cottageStopReason = 'no_unemployed_workers';
    } else if (classBaseUnaffordable.workers) {
      cottageStopReason = 'base_unaffordable';
    } else if (!goodsDeficitSignal) {
      cottageStopReason = 'goods_not_scarce';
    } else if (potentialGoodsUnits <= 0) {
      cottageStopReason =
        cottageTargetGap <= 0
          ? 'no_goods_demand_gap'
          : freePrivateGoodsCapacity <= 0
            ? 'no_goods_storage_capacity'
            : 'no_cottage_worker_capacity';
    } else if (!hasAnyCottageInput) {
      cottageStopReason = 'no_input_available';
    } else {
      const workersCash = Math.max(0, Math.trunc(getWalletBalanceCents(state, workersWallet)));
      const workersPoolRef: WalletRef = {
        kind: 'investPool',
        cityId: city.id,
        classKey: 'workers',
      };
      const workersInvestPoolAvail = Math.max(
        0,
        Math.trunc(getWalletBalanceCents(state, workersPoolRef))
      );
      const goodsInDeficit =
        marketGoodsGap > 0.01 || (summary.deficits.goods ?? 0) > 0.01;
      const postpaidEligible = goodsInDeficit && goodsAboveBase;
      const postpaidCapCents = postpaidEligible ? COTTAGE_POSTPAID_MAX_CENTS : 0;
      if (workersCash + workersInvestPoolAvail + postpaidCapCents <= 0) {
        cottageStopReason = 'no_workers_cash';
      } else {
        const effectiveBudgetCents = workersCash + workersInvestPoolAvail + postpaidCapCents;
        type CottageRoute = { resource: 'iron' | 'rare'; perGood: number };
        const routes: CottageRoute[] = [
          { resource: 'iron', perGood: COTTAGE_IRON_PER_GOODS },
          { resource: 'rare', perGood: COTTAGE_RARE_PER_GOODS },
        ];
        type CottageRouteCandidate = {
          route: CottageRoute;
          avail: CottageInputAvail;
          usableInputUnits: number;
          maxGoodsUnits: number;
          candGoodsUnits: number;
          candInputUnits: number;
          priceCents: number;
          costPerGoodCents: number;
        };
        const routeCandidates: CottageRouteCandidate[] = [];
        for (const route of routes) {
          if (route.perGood <= 0) continue;
          const avail = cottageInputAvail[route.resource];
          if (avail.total <= 0) continue;
          const priceCents = getCityMarketPriceCents(city, route.resource);
          if (goodsPriceCents + 1e-6 < priceCents * route.perGood) continue;
          const affordableInputUnits = maxAffordableStockUnits(effectiveBudgetCents, priceCents);
          const usableInputUnits = Math.min(avail.total, affordableInputUnits);
          if (usableInputUnits <= 0) continue;
          // Include rounding room so ceil(goods * perGood) never exceeds available/affordable input.
          let maxGoodsUnits = Math.floor(usableInputUnits / route.perGood);
          while (maxGoodsUnits > 0 && Math.ceil(maxGoodsUnits * route.perGood) > usableInputUnits) {
            maxGoodsUnits -= 1;
          }
          if (maxGoodsUnits <= 0) continue;
          let candGoodsUnits = Math.min(potentialGoodsUnits, maxGoodsUnits);
          while (candGoodsUnits > 0 && Math.ceil(candGoodsUnits * route.perGood) > usableInputUnits) {
            candGoodsUnits -= 1;
          }
          if (candGoodsUnits <= 0) continue;
          routeCandidates.push({
            route,
            avail,
            usableInputUnits,
            maxGoodsUnits,
            candGoodsUnits,
            candInputUnits: Math.ceil(candGoodsUnits * route.perGood),
            priceCents,
            costPerGoodCents: priceCents * route.perGood,
          });
        }

        if (routeCandidates.length === 0) {
          cottageStopReason = hasAnyCottageInput
            ? 'no_profitable_affordable_input_route'
            : 'no_input_available';
        } else {
          // Prefer routes that can cover the target demand at the cheapest input cost per good.
          // If no route covers the full target, prefer the most abundant available input.
          const fullCover = routeCandidates.filter(
            (c) => c.maxGoodsUnits + 1e-6 >= potentialGoodsUnits
          );
          const pool = fullCover.length > 0 ? fullCover : routeCandidates;
          pool.sort((a, b) => {
            if (fullCover.length === 0) {
              if (Math.abs(a.maxGoodsUnits - b.maxGoodsUnits) > 1e-6) {
                return b.maxGoodsUnits - a.maxGoodsUnits;
              }
            }
            if (Math.abs(a.costPerGoodCents - b.costPerGoodCents) > 1e-6) {
              return a.costPerGoodCents - b.costPerGoodCents;
            }
            if (a.avail.private !== b.avail.private) return b.avail.private - a.avail.private;
            if (Math.abs(a.maxGoodsUnits - b.maxGoodsUnits) > 1e-6) {
              return b.maxGoodsUnits - a.maxGoodsUnits;
            }
            return a.route.resource === 'iron' ? -1 : 1;
          });

          for (const cand of pool) {
            const chosenRoute = cand.route;
            const chosenGoodsUnits = cand.candGoodsUnits;
            const chosenInputUnits = cand.candInputUnits;
            const expectedProceedsCents = calcCostCents(chosenGoodsUnits, goodsPriceCents);
            const inputCostCents = calcCostCents(chosenInputUnits, cand.priceCents);
            if (expectedProceedsCents < inputCostCents) {
              cottageStopReason = 'unprofitable_input_route';
              continue;
            }
            // If the workers' wallet is short, first advance the shortfall from the workers'
            // own investPool; any remaining small shortfall is allowed as postpaid debt that
            // will be repaid from cottage goods sale proceeds (negative class wallet balance).
            const advanceFromPoolCents = Math.min(
              workersInvestPoolAvail,
              Math.max(0, inputCostCents - workersCash)
            );
            if (advanceFromPoolCents > 0) {
              transfer(state, workersPoolRef, workersWallet, advanceFromPoolCents, 'cottage_input_advance:workers', {
                capToAvailable: true,
                ledger,
              });
            }
            const workersCashAfterAdvance = Math.max(
              0,
              Math.trunc(getWalletBalanceCents(state, workersWallet))
            );
            const debtNeededCents = Math.max(0, inputCostCents - workersCashAfterAdvance);
            const allowedDebtCents = Math.min(postpaidCapCents, debtNeededCents);
            if (debtNeededCents > allowedDebtCents && allowedDebtCents <= 0) {
              cottageStopReason = 'no_workers_cash';
              continue;
            }
            const purchase = settleResourceSale({
              buyer: workersWallet,
              resource: chosenRoute.resource,
              qty: fromStockUnits(chosenInputUnits),
              unitPriceCents: cand.priceCents,
              reasonPrefix: 'cottage_input',
              deductPhysical: true,
              usePubOfferLimit: true,
              maxBuyerSpendCents: workersCashAfterAdvance + allowedDebtCents,
              allowBuyerDebtCents: allowedDebtCents,
              breakdownLabel: 'Надомное производство (сырьё)',
              breakdownDetail: `${city.name} · ${chosenRoute.resource}`,
              sellerOrder: cottageSellerOrder,
            });
            const settledInputUnits = Math.min(chosenInputUnits, toStockUnits(purchase.qtySettled));
            const actualGoodsUnits = Math.min(
              chosenGoodsUnits,
              settledInputUnits > 0 ? Math.floor(settledInputUnits / chosenRoute.perGood) : 0
            );
            if (actualGoodsUnits <= 0) {
              cottageStopReason = 'input_purchase_failed';
              continue;
            }
            const actualGoodsDisplay = fromStockUnits(actualGoodsUnits);
            addWarehouseQty(city, 'goods', 'workers', actualGoodsUnits);
            // Synthetic fresh-output key: tradeStockAtomic routes its sale proceeds to workers class wallet.
            // It is not a PropertyAsset and never enters state.assets or any investPool.
            registerCottageClaim(actualGoodsUnits);

            summary.produced.goods = (summary.produced.goods ?? 0) + actualGoodsDisplay;
            summary.privateProduced.goods = (summary.privateProduced.goods ?? 0) + actualGoodsDisplay;
            recordFlow(
              flowBreakdowns.privateSources,
              'goods',
              'Надомное производство',
              `${city.name} · ${chosenRoute.resource}`,
              actualGoodsDisplay,
              'pos'
            );
            const engagedWorkers = Math.min(
              availableCottageWorkers,
              Math.ceil(
                fromStockUnits(actualGoodsUnits) / Math.max(1e-9, COTTAGE_GOODS_PER_WORKER)
              )
            );
            const inputConsumedDisplay = fromStockUnits(settledInputUnits);
            summary.cottageWorkers = engagedWorkers;
            summary.cottageInputResource = chosenRoute.resource;
            summary.cottageInputConsumed = inputConsumedDisplay;
            summary.cottageGoodsProduced = actualGoodsDisplay;
            summary.cottageInputPaidCents = purchase.paidCents;
            summary.cottageStopReason = null;
            city.cottageWorkers = engagedWorkers;
            city.cottageInputResource = chosenRoute.resource;
            city.cottageGoodsProduced = actualGoodsDisplay;
            city.cottageInputConsumed = inputConsumedDisplay;
            city.cottageStopReason = null;
            break;
          }
        }
      }
    }
    if (!summary.cottageWorkers) {
      summary.cottageWorkers = 0;
      summary.cottageInputResource = null;
      summary.cottageInputConsumed = 0;
      summary.cottageGoodsProduced = 0;
      summary.cottageInputPaidCents = 0;
      summary.cottageStopReason = cottageStopReason ?? 'not_started';
      city.cottageWorkers = 0;
      city.cottageInputResource = null;
      city.cottageGoodsProduced = 0;
      city.cottageInputConsumed = 0;
      city.cottageStopReason = summary.cottageStopReason;
    }
  }

  // Consumer goods are no longer part of the mandatory base basket: they are bought
  // strictly from free money in the smooth extra-consumption phase below.
  // Base HiTech demand from specialists & elites (also after mandatory survival cushion)
  const hitechBaseNeed =
    classPopK.specialists * CLASS_BASKET_MULT.specialists.hitechPer1k +
    classPopK.elites * CLASS_BASKET_MULT.elites.hitechPer1k;
  if (hitechBaseNeed > 1e-4) {
    buyCitizenGood('hitech', hitechBaseNeed, 'Базовый спрос (HiTech)', {
      discretionaryAfterCushion: true,
      housingCushionCents: housingTariffEstimateCents,
    });
  }

  // --- STEP 3b-police: Non-commercial Police Upkeep Collection ---
  // Runs strictly AFTER mandatory purchases (food, water, heat, fuel, base HiTech)
  // and BEFORE discretionary extra consumption, village trade, and other city spending.
  // Funds are immediately moved into the police asset escrow account so later operations cannot spend them.
  interface PoliceCollectionRecord {
    fullCostCents: number;
    collectedCents: number;
    preLoad: number;
    wagesFullDueCents: number;
    upkeepFullDueCents: number;
    classWageWeights: Record<SocialClassKey, number>;
    dueByOwner: Record<OwnerKey, number>;
    paidByOwner: Record<OwnerKey, number>;
    shortfallByOwner: Record<OwnerKey, number>;
    contributors: OwnerKey[];
  }
  const policeCollectedByAsset = new Map<string, PoliceCollectionRecord>();
  const policeLoadMap = new Map<string, number>();
  const preEnergyPriceCents = getCityServicePriceCents(city, 'energy');
  const preLisPriceCents = getCityServicePriceCents(city, 'logistics');
  const preTotalEnergyProd = Array.from(assetEnergyProd.values()).reduce((s, p) => s + (p > 1e-6 ? p : 0), 0);
  const preTotalLisGen = Array.from(assetLisGen.values()).reduce((s, g) => s + (g > 1e-6 ? g : 0), 0);
  const preTotalLisUtilized = Math.min(preTotalLisGen, summary.lisUsed);
  const preLisUtilRatio = summary.lisUsed > 1e-6 ? Math.min(1, preTotalLisUtilized / summary.lisUsed) : 0;

  /**
   * Refund police escrow remainder to contributors without emitting sub-threshold
   * ledger dust (e.g. 0.01 Cr). Tiny shares are folded into the largest payable
   * refund; if the whole remainder is below the threshold it stays in escrow until
   * later turns accumulate enough to refund in one meaningful entry.
   */
  const refundPoliceRemainder = (
    asset: PropertyAsset,
    assetRef: WalletRef,
    remCash: number,
    paidByOwner: Record<OwnerKey, number>,
    contributors: OwnerKey[]
  ): number => {
    const planned = planPoliceRemainderRefunds(
      remCash,
      paidByOwner,
      contributors,
      POLICE_REFUND_MIN_CENTS
    );
    let refunded = 0;
    for (const entry of planned) {
      const wRef: WalletRef | null =
        entry.owner === 'state'
          ? stateRef
          : cityClasses[entry.owner]
            ? classWalletRef(entry.owner)
            : null;
      if (!wRef) continue;
      refunded += transfer(
        state,
        assetRef,
        wRef,
        entry.amountCents,
        makePoliceRefundReason(asset.id, entry.owner),
        { capToAvailable: true, ledger }
      );
    }
    return refunded;
  };

  for (const a of cityAssets) {
    if (!isPoliceAsset(a)) continue;
    const def = SECTOR_DEFS[a.sector];
    const assetRef: WalletRef = { kind: 'asset', assetId: a.id };
    const liveOwners = getLiveOwnerKeys(city, { includeState: !isNeutral, state });

    // Return any stale cash sitting in a police asset account (e.g. from legacy saves) before collecting this turn's upkeep.
    if (a.cashCents > 0) {
      const stale = Math.trunc(a.cashCents);
      const staleSplit = splitEquityCentsForCity(city, stale, a.equityCents, liveOwners, {
        excludeState: isNeutral,
      });
      const staleContributors = OWNER_STOCK_ORDER.filter(
        (owner) => Math.max(0, Math.trunc(staleSplit[owner] ?? 0)) > 0
      );
      const returnedStale = refundPoliceRemainder(
        a,
        assetRef,
        stale,
        staleSplit,
        staleContributors
      );
      void returnedStale;
    }

    const wAlloc = allocatedWorkers.get(a.id) ?? 0;
    const mix = getSectorStaffingMix(a.sector);
    const stateShare = getAssetStateShare(a);
    const pubAlloc = allocatedPubByAsset.get(a.id) ?? 0;
    const effectiveStateWageShare = wAlloc > 0 ? pubAlloc / wAlloc : stateShare;
    const classWageWeights: Record<SocialClassKey, number> = { workers: 0, specialists: 0, elites: 0 };
    let wagesFullDueCents = 0;
    for (const ck of activeClassKeys) {
      const split = computeAssetClassWageSplit(city, wAlloc, ck, mix[ck], effectiveStateWageShare);
      const dueCk = split.privateDueCents + split.publicActualDueCents;
      classWageWeights[ck] = dueCk;
      wagesFullDueCents += dueCk;
    }
    const upkeepFullDueCents = Math.round(a.units * def.upkeepCentsPerUnit);
    const inputsUsed = assetInputConsumed.get(a.id);
    let inDuePre = 0;
    if (inputsUsed) {
      for (const [rk, amt] of Object.entries(inputsUsed)) {
        if (!amt || amt <= 0) continue;
        inDuePre += Math.round(amt * getCityMarketPriceCents(city, rk as PhysicalResourceKey));
      }
    }
    const eUsedPre = allocatedEnergy.get(a.id) ?? 0;
    const eDuePre = eUsedPre > 1e-6 && preTotalEnergyProd > 1e-6 ? Math.round(eUsedPre * preEnergyPriceCents) : 0;
    const lisDemPre = (assetLisDemand.get(a.id) ?? 0) * preLisUtilRatio;
    const lDuePre = lisDemPre > 1e-6 && preTotalLisGen > 1e-6 ? Math.round(lisDemPre * preLisPriceCents) : 0;

    const fullCostCents = wagesFullDueCents + upkeepFullDueCents + inDuePre + eDuePre + lDuePre;
    const dueByOwner = splitEquityCentsForCity(city, fullCostCents, a.equityCents, liveOwners, {
      excludeState: isNeutral,
    });
    const paidByOwner: Record<OwnerKey, number> = { state: 0, workers: 0, specialists: 0, elites: 0 };
    const shortfallByOwner: Record<OwnerKey, number> = { state: 0, workers: 0, specialists: 0, elites: 0 };
    const contributors: OwnerKey[] = [];
    let collectedCents = 0;

    for (const owner of OWNER_STOCK_ORDER) {
      const due = Math.max(0, Math.trunc(dueByOwner[owner] ?? 0));
      if (due <= 0) continue;
      // Strict rule: private classes pay from regular wallet (never investPool); state pays only its own share from treasury.
      const available = getPoliceUpkeepAvailableCents(state, city, owner);
      const want = Math.min(available, due);
      let paid = 0;
      if (want > 0) {
        const wRef: WalletRef | null =
          owner === 'state'
            ? stateRef
            : cityClasses[owner]
              ? classWalletRef(owner)
              : null;
        if (wRef) {
          paid = transfer(state, wRef, assetRef, want, makePoliceUpkeepReason(a.id, owner), {
            capToAvailable: true,
            ledger,
          });
        }
      }
      paidByOwner[owner] = paid;
      shortfallByOwner[owner] = Math.max(0, due - paid);
      if (paid > 0) {
        collectedCents += paid;
        contributors.push(owner);
      }
    }

    const preLoad = fullCostCents > 0 ? Math.max(0, Math.min(1, collectedCents / fullCostCents)) : 0;
    // Scale planned physical inputs, energy, and logistics usage by preLoad so unpaid police capacity
    // does not consume materials/energy or trigger fake shortages.
    if (inputsUsed && preLoad < 1) {
      for (const rk of Object.keys(inputsUsed) as PhysicalResourceKey[]) {
        const prev = inputsUsed[rk] ?? 0;
        inputsUsed[rk] = prev * preLoad;
      }
    }
    if (preLoad < 1) {
      allocatedEnergy.set(a.id, eUsedPre * preLoad);
      assetLisDemand.set(a.id, (assetLisDemand.get(a.id) ?? 0) * preLoad);
    }

    a.policeFullCostCents = fullCostCents;
    a.policeCollectedCents = collectedCents;
    a.policeShortfallCents = Math.max(0, fullCostCents - collectedCents);
    a.policeDueByOwnerCents = { ...dueByOwner };
    a.policePaidByOwnerCents = { ...paidByOwner };
    a.policeShortfallByOwnerCents = { ...shortfallByOwner };
    a.policeLoad = preLoad;

    policeLoadMap.set(a.id, preLoad);
    policeCollectedByAsset.set(a.id, {
      fullCostCents,
      collectedCents,
      preLoad,
      wagesFullDueCents,
      upkeepFullDueCents,
      classWageWeights,
      dueByOwner,
      paidByOwner,
      shortfallByOwner,
      contributors,
    });
  }

  // Smooth linear extra spending ABOVE next-turn base basket cushion (and housing for specialists),
  // so consumer luxury spend never drains wallets needed for essentials/downgrade protection.
  // Every extra purchase (including all consumer goods) is strictly limited by the
  // class's solvent free-money budget, and only that solvent demand affects price deficits.
  let goodsExtraDelivered = 0;
  let goodsSolventDemandQty = 0;
  const goodsDeficitBeforeExtra = summary.deficits.goods ?? 0;
  const goodsPrivateBeforeExtra = Math.max(
    0,
    getWarehouseTotal(city, 'goods', 'privateTotal')
  );
  for (const ck of activeClassKeys) {
    const cls = cityClasses[ck];
    if (!cls) continue;
    if (
      classBaseUnaffordable[ck] ||
      !classCanCoverBaseFromIncomeAndWallet(ck)
    ) {
      classExtraBudgetCents[ck] = 0;
      continue;
    }
    const baseCushion =
      ((classBaseEstimateCents[ck] ?? 0) +
        (CLASS_BASKET_MULT[ck].usesHousing ? housingTariffEstimateCents : 0)) *
      2;
    const remWallet = Math.max(0, Math.trunc(cls.walletCents) - baseCushion);
    const extraBudget = Math.floor(remWallet * Math.max(0, Math.min(0.9, cls.spendRate)));
    classExtraBudgetCents[ck] = extraBudget;
    if (extraBudget < 50) continue;
    const goods = CLASS_BASKET_MULT[ck].extraGoods;
    for (const g of goods) {
      const allocCents = Math.floor(extraBudget * g.weight);
      if (allocCents <= 0) continue;
      const unitPrice = getCityMarketPriceCents(city, g.resource);
      if (unitPrice <= 0) continue;
      const qtyWant = allocCents / unitPrice;
      if (qtyWant <= 0.05) continue;
      const res = settleResourceSale({
        buyer: classWalletRef(ck),
        resource: g.resource,
        qty: qtyWant,
        unitPriceCents: unitPrice,
        reasonPrefix: `retail_extra:${ck}`,
        deductPhysical: true,
        usePubOfferLimit: true,
        maxBuyerSpendCents: allocCents,
        breakdownLabel: `Доп. спрос (${ck})`,
        breakdownDetail: city.name,
      });
      if (g.resource === 'goods') {
        goodsExtraDelivered += res.qtySettled;
        goodsSolventDemandQty += qtyWant;
        const solventShortfall = Math.max(0, qtyWant - res.qtySettled);
        if (solventShortfall > 0.01) {
          summary.deficits.goods = (summary.deficits.goods ?? 0) + solventShortfall;
        }
      }
      cls.lastExtraConsumptionCents += res.paidCents;
      summary.citizenRetailCents += res.paidCents;
    }
  }
  pricingPhysicalDeficit.goods = Math.max(
    goodsDeficitBeforeExtra,
    goodsSolventDemandQty > 0
      ? Math.max(0, goodsSolventDemandQty - Math.min(goodsSolventDemandQty, goodsPrivateBeforeExtra))
      : 0
  );
  pricingAffordabilityDeficit.goods = 0;

  // Connected Village Trade (closed-loop with explicit village.creditsCents wallet!)
  // Fuel is a strategic city input: keep a private reserve covering resident fuel
  // needs plus all fuel-consuming assets so villages can only buy true surplus.
  const cityAssetFuelInputPerTurn = (state.assets ?? [])
    .filter((a) => a.cityId === city.id && a.units > 0)
    .reduce((sum, a) => sum + a.units * (SECTOR_DEFS[a.sector].inputsPerUnit.fuel ?? 0), 0);
  const cityFuelPrivateReserve = Math.max(
    10,
    Math.ceil((fuelNeed + cityAssetFuelInputPerTurn) * 2)
  );
  const cityOperatingSteelReserve = fromStockUnits(computeOperatingSteelNeedUnits(state, city));
  const connectedVillages = findConnectedVillagesForCity(state, city, options?.tradedVillageIds);
  for (const village of connectedVillages) {
    if (!Number.isInteger(village.creditsCents)) {
      village.creditsCents = Math.max(5000, Math.round((village.pop ?? 5000) * 12));
    }
    options?.tradedVillageIds?.add(village.id);
    const vRef: WalletRef = { kind: 'village', villageId: village.id };
    const vPopK = village.pop / 1000;

    // Village buys ONLY processed goods from the private warehouse (above safetyReserve).
    // Raw resources are forbidden and public/state stock is never sold to villages.
    // For steel, also reserve 1 turn of operatingSteelNeed for active city enterprises
    // so villages may purchase only genuine surplus above operating needs.
    for (const rk of VILLAGE_BUY_ALLOWLIST) {
      const privAvail = getWarehouseTotal(city, rk, 'privateTotal');
      const stateAvail = getWarehouseTotal(city, rk, 'state');
      const criticalPrivateReserve = rk === 'steel'
        ? Math.max(0, criticalSteelReserveRemaining - toStockUnits(stateAvail))
        : 0;
      const standardPrivateReserve =
        rk === 'steel'
          ? 20
          : rk === 'goods'
            ? 10
            : rk === 'hitech'
              ? 5
              : rk === 'fuel'
                ? cityFuelPrivateReserve
                : 0;
      const operatingPrivateReserve = rk === 'steel' ? cityOperatingSteelReserve : 0;
      const privExportable = Math.max(
        0,
        privAvail -
          Math.max(
            standardPrivateReserve,
            fromStockUnits(criticalPrivateReserve),
            operatingPrivateReserve
          )
      );
      const exportable = privExportable;
      const demand = vPopK * VILLAGE_DEMAND_PER_1K[rk];
      const buyQty = Math.min(exportable, demand);
      if (buyQty <= 0.05) continue;
      const unitPriceCents = Math.max(1, Math.round(getCityMarketPriceCents(city, rk) * VILLAGE_TRADE_PRICE_MULT));
      const res = settleResourceSale({
        buyer: vRef,
        resource: rk,
        qty: buyQty,
        unitPriceCents,
        reasonPrefix: `village_buy:${village.id}`,
        deductPhysical: true,
        privateSellersOnly: true,
        maxPrivOffer: privExportable,
        breakdownLabel: `Торговля с деревней (${village.name})`,
        breakdownDetail: city.name,
      });
      if (res.paidCents > 0) {
        summary.villageTradeBuyCents += res.paidCents;
        summary.villageTradeVolume += res.qtySettled;
        villageNetInflowCents += res.paidCents;
      }
    }

    // Closed-loop two-way trade: village sells modest rural timber/food surplus back to live private pools.
    const livePrivateBuyers = PRIVATE_OWNER_ORDER.filter(
      (k): k is SocialClassKey =>
        getLiveOwnerKeys(city, { includeState: false, state }).includes(k) &&
        !classBaseUnaffordable[k]
    );
    // Keep a protected pool floor and cap each class's village purchase budget so a
    // food shortage cannot sequentially drain the workers' investPool to zero while
    // elites keep accumulating. Remaining budgets are shared proportionally.
    const protectPools = !options?.startupBootstrap;
    const villagePoolBudgetByClass: Partial<Record<SocialClassKey, number>> = {};
    for (const k of livePrivateBuyers) {
      const balance = Math.max(
        0,
        Math.trunc(getWalletBalanceCents(state, { kind: 'investPool', cityId: city.id, classKey: k }))
      );
      const spendable = Math.max(0, balance - getReservedInputPoolBalanceCents(k));
      const protectedFloor = protectPools
        ? Math.min(spendable, Math.max(1000, Math.floor(spendable * 0.25)))
        : 0;
      villagePoolBudgetByClass[k] = Math.max(0, spendable - protectedFloor);
    }
    const totalPrivatePoolSpendable = livePrivateBuyers.reduce(
      (sum, k) => sum + (villagePoolBudgetByClass[k] ?? 0),
      0
    );
    if (totalPrivatePoolSpendable > 200) {
      for (const rk of VILLAGE_SELL_ALLOWLIST) {
        const pubStockUnits = getWarehouseTotalUnits(city, rk, 'state');
        const privStockUnits = getWarehouseTotalUnits(city, rk, 'privateTotal');
        const cityStockNow = fromStockUnits(pubStockUnits + privStockUnits);
        const baseDemand =
          rk === 'food'
            ? Math.max(foodNeed, city.avgConsumption?.[rk] ?? 0)
            : (city.avgConsumption?.[rk] ?? 5);
        const avgC = Math.max(2, baseDemand);
        const turnsCover = cityStockNow / avgC;
        // Hard combined-stock gate: never spend private investPool on village food
        // while the city already holds a safe combined reserve (pub + priv), even if
        // pubStock is zero and price sits at the floor or local production is positive.
        const priceFloorCents = Math.round(getBaseMarketPriceCents(rk) * PRICE_MIN_MULT);
        const priceAtFloor = getCityMarketPriceCents(city, rk) <= priceFloorCents;
        const productionBalancePositive =
          (summary.produced[rk] ?? 0) - (summary.consumed[rk] ?? 0) > 0;
        const stockAboveSafeReserve =
          cityStockNow > getDefaultPublicStockReserve(city, rk) && turnsCover >= 3;
        const foodSurplusNoNeed =
          rk === 'food' &&
          stockAboveSafeReserve &&
          (priceAtFloor || productionBalancePositive);
        if (turnsCover >= 10 || foodSurplusNoNeed) continue;
        const maxOffer = vPopK * 0.35;
        const unitPriceCents = Math.max(1, Math.round(getCityMarketPriceCents(city, rk) * VILLAGE_TRADE_PRICE_MULT));
        const buyersWithBudget = livePrivateBuyers
          .map((k) => ({ key: k, cap: Math.max(0, villagePoolBudgetByClass[k] ?? 0) }))
          .filter((b) => b.cap > 0);
        const availableBudget = buyersWithBudget.reduce((sum, b) => sum + b.cap, 0);
        if (availableBudget <= 0) continue;
        let remainingUnits = Math.min(
          toStockUnits(maxOffer),
          maxAffordableStockUnits(availableBudget, unitPriceCents)
        );
        if (remainingUnits <= 0) continue;
        const totalUnitsForResource = remainingUnits;
        const totalBudgetForResource = availableBudget;
        let acquiredDisplay = 0;
        let paidTotalCents = 0;
        for (let i = 0; i < buyersWithBudget.length && remainingUnits > 0; i++) {
          const { key: payerKey } = buyersWithBudget[i];
          const cap = Math.max(0, villagePoolBudgetByClass[payerKey] ?? 0);
          const isLast = i === buyersWithBudget.length - 1;
          const proportionalUnits = isLast
            ? remainingUnits
            : Math.floor((totalUnitsForResource * cap) / Math.max(1, totalBudgetForResource));
          const plannedUnits = protectPools
            ? proportionalUnits
            : remainingUnits;
          const askUnits = Math.min(
            remainingUnits,
            plannedUnits,
            maxAffordableStockUnits(cap, unitPriceCents)
          );
          if (askUnits <= 0) continue;
          const poolRef: WalletRef = { kind: 'investPool', cityId: city.id, classKey: payerKey };
          const costCents = calcCostCents(askUnits, unitPriceCents);
          const paid = transfer(state, poolRef, vRef, costCents, `village_sell:${village.id}:${rk}:${payerKey}`, {
            capToAvailable: true,
            ledger,
          });
          if (paid < costCents) {
            // Refund any partial payment to guarantee exact value for the acquired units.
            if (paid > 0) {
              transfer(state, vRef, poolRef, paid, `village_sell_rollback:${village.id}:${rk}`, {
                capToAvailable: true,
                ledger,
              });
            }
            continue;
          }
          villagePoolBudgetByClass[payerKey] = Math.max(0, cap - paid);
          const dep = addResourceToCityWarehouse(state, city, payerKey, rk, askUnits, true, {
            reason: `village_sell:${village.id}`,
          });
          const gainedUnits = dep.added + dep.sold;
          if (gainedUnits > 0) {
            const gainedDisplay = fromStockUnits(gainedUnits);
            acquiredDisplay += gainedDisplay;
            summary.privateProduced[rk] = (summary.privateProduced[rk] ?? 0) + gainedDisplay;
            summary.produced[rk] = (summary.produced[rk] ?? 0) + gainedDisplay;
            recordFlow(
              flowBreakdowns.privateSources,
              rk,
              `Закупка у деревни (${village.name})`,
              `${city.name} · ${payerKey}`,
              gainedDisplay,
              'pos'
            );
          }
          paidTotalCents += paid;
          remainingUnits -= askUnits;
        }
        if (paidTotalCents > 0) {
          summary.villageTradeSellCents += paidTotalCents;
          summary.villageTradeVolume += acquiredDisplay;
          villageNetInflowCents -= paidTotalCents;
        }
      }
    }
  }

  for (const a of cityAssets) {
    const def = SECTOR_DEFS[a.sector];
    if (!def.serviceTariffCentsPerUnit || def.energyProdPerUnit > 0 || def.lisGenPerUnit > 0) continue;
    if (a.sector === 'heating_plant' || a.sector === 'recycler' || a.sector === 'security_hq') continue; // heat paid separately; police is non-commercial
    const laborRatio = getAssetLaborRatio(a);
    const eNeed = neededEnergy.get(a.id) ?? 0;
    const eAlloc = allocatedEnergy.get(a.id) ?? 0;
    const enRatio = eNeed > 0 ? eAlloc / eNeed : 1;
    const effUnits = a.units * laborRatio * (def.energyNeedPerUnit > 0 ? enRatio : 1);
    const svcKey = getSectorServiceKey(a.sector);
    const servicePricePerUnit = svcKey ? getCityServicePriceCents(city, svcKey) : def.serviceTariffCentsPerUnit;
    const targetCents = Math.round(effUnits * servicePricePerUnit);
    if (a.sector === 'housing' || a.sector === 'entertainment_hub' || a.sector === 'hospital') {
      payServiceAsset(a, targetCents, 'citizens');
    } else if (a.sector === 'outpost') {
      payServiceAsset(a, targetCents, 'state');
    } else {
      // warehouse
      payServiceAsset(a, targetCents, 'pool');
    }
  }

  // --- STEP 3c: Phase B — Enterprises REALLY Pay for Physical Inputs, Energy & Logistics Tariffs ---
  const energyPriceCents = getCityServicePriceCents(city, 'energy');
  const lisPriceCents = getCityServicePriceCents(city, 'logistics');
  const energyProducers = Array.from(assetEnergyProd.entries()).filter(([, p]) => p > 1e-6);
  const totalEnergyProdForSplit = energyProducers.reduce((s, [, p]) => s + p, 0);
  const lisProducers = Array.from(assetLisGen.entries()).filter(([, g]) => g > 1e-6);
  const totalLisGenForSplit = lisProducers.reduce((s, [, g]) => s + g, 0);
  const totalLisUtilized = Math.min(totalLisGenForSplit, summary.lisUsed);
  const lisUtilRatio = summary.lisUsed > 1e-6 ? Math.min(1, totalLisUtilized / summary.lisUsed) : 0;

  const assetInputDueCents = new Map<string, number>();
  const assetEnergyDueCents = new Map<string, number>();
  const assetLisDueCents = new Map<string, number>();
  const assetUncoveredLoss = new Map<string, boolean>();
  const ownerLossCallShortfallCents: Record<OwnerKey, number> = {
    state: 0,
    workers: 0,
    specialists: 0,
    elites: 0,
  };

  // Per-turn cap on private investPool draws for loss_call so one loss-maker cannot drain a class pool.
  const privateLossCallRemainingCents: Record<SocialClassKey, number> = {
    workers: Math.floor(
      Math.max(0, getWalletBalanceCents(state, { kind: 'investPool', cityId: city.id, classKey: 'workers' })) *
        LOSS_CALL_MAX_POOL_SHARE_PER_TURN
    ),
    specialists: Math.floor(
      Math.max(0, getWalletBalanceCents(state, { kind: 'investPool', cityId: city.id, classKey: 'specialists' })) *
        LOSS_CALL_MAX_POOL_SHARE_PER_TURN
    ),
    elites: Math.floor(
      Math.max(0, getWalletBalanceCents(state, { kind: 'investPool', cityId: city.id, classKey: 'elites' })) *
        LOSS_CALL_MAX_POOL_SHARE_PER_TURN
    ),
  };

  const callOwnersForDeficit = (
    a: PropertyAsset,
    deficitCents: number,
    stateWageSavingsCents = 0,
    preserveFutureInputFunding = false,
    allowPoolBeyondStreak = false,
    reasonPrefix = 'loss_call'
  ): { injected: number; savingsUsed: number } => {
    if (deficitCents <= 0) return { injected: 0, savingsUsed: 0 };
    const assetRef = { kind: 'asset' as const, assetId: a.id };
    const liveOwners = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
    const useSavingsOffset = !isNeutral && stateWageSavingsCents > 0;
    const baseDeficit = useSavingsOffset ? deficitCents + stateWageSavingsCents : deficitCents;
    const callShares = splitEquityCentsForCity(city, baseDeficit, a.equityCents, liveOwners, {
      excludeState: isNeutral,
    });
    let savingsUsed = 0;
    if (useSavingsOffset) {
      savingsUsed = Math.min(callShares.state, stateWageSavingsCents);
      callShares.state = Math.max(0, callShares.state - savingsUsed);
    }
    // Protected core sectors in state-backed cities keep their lifeline, except
    // glacier_water and neutral cities: once losses persist beyond LOSS_CALL_MAX_STREAK,
    // private investPool draws stop so a chronic loss-maker cannot drain owners forever.
    // Preserve legacy startup-bootstrap behavior so generated starting worlds stay stable.
    const protectedPoolLifeline = options?.startupBootstrap
      ? isProtectedCoreSector(a.sector, startupBootstrap)
      : isProtectedCoreSector(a.sector, startupBootstrap) &&
        !isNeutral &&
        a.sector !== 'glacier_water';
    const allowPoolLossCall =
      allowPoolBeyondStreak ||
      protectedPoolLifeline ||
      (a.lossStreak ?? 0) <= LOSS_CALL_MAX_STREAK;
    let injected = 0;
    for (const owner of OWNER_STOCK_ORDER) {
      const ask = callShares[owner];
      if (ask <= 0) continue;
      obligationDueCents[owner] += ask;
      if (owner === 'state') {
        const wRef = getOwnerWallet(city, owner);
        if (!wRef) {
          ownerLossCallShortfallCents[owner] += ask;
          continue;
        }
        const stateBalance = Math.max(0, Math.trunc(getWalletBalanceCents(state, wRef)));
        const protectedForFutureInputs = preserveFutureInputFunding
          ? Math.max(0, remainingInputFundingReserveCents.state)
          : 0;
        const stateSpendable = Math.max(0, stateBalance - protectedForFutureInputs);
        const paid = transfer(
          state,
          wRef,
          assetRef,
          Math.min(ask, stateSpendable),
          `${reasonPrefix}:${a.id}:${owner}`,
          {
            capToAvailable: true,
            ledger,
          }
        );
        obligationPaidCents[owner] += paid;
        if (paid < ask) {
          ownerLossCallShortfallCents[owner] += ask - paid;
        }
        if (paid > 0) {
          a.equityCents[owner] += paid;
          a.lastFundingSource = 'treasury';
          injected += paid;
        }
        continue;
      }
      // Private owners: draw from surplus current income wallet FIRST (above survival cushion),
      // then from investPool strictly capped per turn (and cut off for non-protected assets past LOSS_CALL_MAX_STREAK).
      let remainingAsk = ask;
      if (cityClasses[owner]) {
        const walletFree = getClassDiscretionaryWalletCents(owner);
        const walletAsk = Math.min(remainingAsk, walletFree);
        if (walletAsk > 0) {
          const paidWallet = transfer(
            state,
            classWalletRef(owner),
            assetRef,
            walletAsk,
            `${reasonPrefix}:${a.id}:${owner}:income`,
            { capToAvailable: true, ledger }
          );
          if (paidWallet > 0) {
            obligationPaidCents[owner] += paidWallet;
            a.equityCents[owner] += paidWallet;
            a.lastFundingSource = `classWallet:${owner}`;
            injected += paidWallet;
            remainingAsk = Math.max(0, remainingAsk - paidWallet);
          }
        }
      }
      if (remainingAsk > 0) {
        let paidPool = 0;
        const poolRef = getOwnerWallet(city, owner);
        if (allowPoolLossCall) {
          const rawPoolCap = Math.max(0, privateLossCallRemainingCents[owner] ?? 0);
          const protectedForFutureInputs = preserveFutureInputFunding
            ? Math.max(0, remainingInputFundingReserveCents[owner])
            : 0;
          const poolCap = Math.max(0, rawPoolCap - protectedForFutureInputs);
          const poolAsk = Math.min(remainingAsk, poolCap);
          if (poolRef && poolAsk > 0) {
            paidPool = transfer(state, poolRef, assetRef, poolAsk, `${reasonPrefix}:${a.id}:${owner}`, {
              capToAvailable: true,
              ledger,
            });
          }
          if (paidPool > 0) {
            obligationPaidCents[owner] += paidPool;
            privateLossCallRemainingCents[owner] = Math.max(0, rawPoolCap - paidPool);
            a.equityCents[owner] += paidPool;
            a.lastFundingSource = `investPool:${owner}`;
            injected += paidPool;
          }
        }
        const unpaid = Math.max(0, remainingAsk - paidPool);
        if (unpaid > 0) {
          ownerLossCallShortfallCents[owner] += unpaid;
          // Do not report a private collection shortfall when the owner's investPool
          // still holds funds that were merely blocked by a per-turn cap or loss-streak policy.
          if (poolRef) {
            const remainingPoolBalance = Math.max(
              0,
              Math.trunc(getWalletBalanceCents(state, poolRef))
            );
            const coveredByExistingPool = Math.min(unpaid, remainingPoolBalance);
            if (coveredByExistingPool > 0) {
              obligationDueCents[owner] = Math.max(
                0,
                obligationDueCents[owner] - coveredByExistingPool
              );
            }
          }
        }
      }
    }
    summary.totalLossInjectionsCents += injected;
    return { injected, savingsUsed };
  };

  const isZeroInputHalted = (asset: PropertyAsset): boolean => {
    if ((allocatedInputRatio.get(asset.id) ?? 1) > 0.001) return false;
    const def = SECTOR_DEFS[asset.sector];
    const hasDefinedInputs = Object.values(def.inputsPerUnit).some((perUnit) => (perUnit ?? 0) > 0);
    const producesPhysicalOrServiceFlow =
      def.outputResource !== null ||
      def.energyProdPerUnit > 0 ||
      def.lisGenPerUnit > 0 ||
      (def.heatOutputPerUnit ?? 0) > 0 ||
      asset.sector === 'recycler';
    return hasDefinedInputs && producesPhysicalOrServiceFlow;
  };

  const inputAssetIds = new Set(inputPurchaseOrder);
  const inputSettlementOrder = [
    ...inputPurchaseOrder
      .map((assetId) => assetById.get(assetId))
      .filter((asset): asset is PropertyAsset => Boolean(asset)),
    ...cityAssets.filter((asset) => !inputAssetIds.has(asset.id)),
  ];
  for (const a of inputSettlementOrder) {
    const def = SECTOR_DEFS[a.sector];
    const assetRef = { kind: 'asset' as const, assetId: a.id };
    const inputsUsed = assetInputConsumed.get(a.id);
    let inDue = 0;
    if (inputsUsed) {
      for (const [rk, amt] of Object.entries(inputsUsed)) {
        if (!amt || amt <= 0) continue;
        inDue += Math.round(amt * getCityMarketPriceCents(city, rk as PhysicalResourceKey));
      }
    }
    const zeroInputHalted = isZeroInputHalted(a);
    const eUsed = zeroInputHalted ? 0 : allocatedEnergy.get(a.id) ?? 0;
    const eDue = eUsed > 1e-6 && totalEnergyProdForSplit > 1e-6 ? Math.round(eUsed * energyPriceCents) : 0;
    const lisDem = zeroInputHalted ? 0 : (assetLisDemand.get(a.id) ?? 0) * lisUtilRatio;
    const lDue = lisDem > 1e-6 && totalLisGenForSplit > 1e-6 ? Math.round(lisDem * lisPriceCents) : 0;

    assetInputDueCents.set(a.id, inDue);
    assetEnergyDueCents.set(a.id, eDue);
    assetLisDueCents.set(a.id, lDue);

    const b2bNeed = inDue + eDue + lDue;
    if (!isPoliceAsset(a)) {
      const inputFundingForAsset = plannedInputFundingByAsset.get(a.id);
      if (inputFundingForAsset) {
        for (const owner of OWNER_STOCK_ORDER) {
          remainingInputFundingReserveCents[owner] = Math.max(
            0,
            remainingInputFundingReserveCents[owner] - Math.max(0, Math.trunc(inputFundingForAsset[owner] ?? 0))
          );
        }
      }
      const b2bShortfall = Math.max(0, b2bNeed - Math.max(0, a.cashCents));
      if (b2bShortfall > 0) {
        const injected = callOwnersForDeficit(a, b2bShortfall, 0, true, true, 'input_funding').injected;
        if (injected < b2bShortfall) {
          assetUncoveredLoss.set(a.id, true);
        }
      }
    }

    // 1) Pay physical inputs via the atomic keyed trade primitive.
    // Own equity keys are consumed first, then remaining live keys in fixed order.
    if (inputsUsed) {
      for (const [rkRaw, amt] of Object.entries(inputsUsed)) {
        if (!amt || amt <= 0) continue;
        const rk = rkRaw as PhysicalResourceKey;
        let remainingUnits = toStockUnits(amt);
        if (remainingUnits <= 0) continue;
        const priceCents = getCityMarketPriceCents(city, rk);
        const liveKeys = getLiveOwnerKeys(city, { includeState: city.owner >= 0, state });
        const ownKeys = OWNER_STOCK_ORDER.filter(
          (k) => liveKeys.includes(k) && Math.max(0, Math.trunc(a.equityCents[k] ?? 0)) > 0
        );
        const sellerOrder = [...ownKeys];
        const restOrder = OWNER_STOCK_ORDER.filter((k) => liveKeys.includes(k) && !sellerOrder.includes(k));
        if (ownKeys.length === 0) {
          sellerOrder.push(...restOrder);
        } else {
          // After paying own keys, spill over to live keys in state -> workers -> specialists -> elites order.
          const ownSet = new Set(ownKeys);
          sellerOrder.push(...restOrder.filter((k) => !ownSet.has(k)));
        }
        // Invariant: preflight reserves exact per-asset/per-seller quantities in
        // plannedInputPurchasesByAsset. Payment must consume only those reservations;
        // do not recompute availability here, or preflight and tradeStockAtomic can diverge.
        const plannedSellerUnits = plannedInputPurchasesByAsset.get(a.id)?.[rk] ?? {};
        for (const sellerKey of sellerOrder) {
          if (remainingUnits <= 0) break;
          const ask = Math.min(
            remainingUnits,
            Math.max(0, Math.trunc(plannedSellerUnits[sellerKey] ?? 0))
          );
          if (ask <= 0) continue;
          const res = tradeStockAtomic(state, {
            cityId: city.id,
            resource: rk,
            qtyUnitsFixed: ask,
            sellerKey,
            buyerWallet: assetRef,
            consume: true,
            unitPriceCents: priceCents,
            reason: `input_buy:${a.sector}:${rk}:${sellerKey}`,
            ledger,
            freshOutput,
          });
          if (res.movedUnits <= 0) continue;
          remainingUnits -= res.movedUnits;
          releaseHoldUnits(rk, sellerKey, res.movedUnits);
          summary.totalInputSpendCents += res.paidCents;
          for (const ap of res.assetPayments) {
            if (ap.assetId.startsWith(COTTAGE_FRESH_ASSET_PREFIX)) continue;
            creditAssetRev(ap.assetId, ap.cents);
          }
          const movedDisplay = fromStockUnits(res.movedUnits);
          if (sellerKey === 'state') {
            summary.publicConsumed[rk] = (summary.publicConsumed[rk] ?? 0) + movedDisplay;
          } else {
            summary.privateConsumed[rk] = (summary.privateConsumed[rk] ?? 0) + movedDisplay;
          }
          const detail = `${city.name} · ${def.name} · ${a.units} ед.`;
          if (sellerKey === 'state') {
            recordFlow(flowBreakdowns.publicSinks, rk, def.name, detail, movedDisplay, 'neg');
          } else {
            recordFlow(flowBreakdowns.privateSinks, rk, def.name, detail, movedDisplay, 'neg');
          }
        }
      }
    }

    // 2) Pay energy tariff strictly for energy ACTUALLY consumed
    if (eDue > 0 && totalEnergyProdForSplit > 1e-6) {
      let remE = Math.min(eDue, Math.max(0, a.cashCents));
      for (let i = 0; i < energyProducers.length; i++) {
        const [prodId, prodAmt] = energyProducers[i];
        const share = i === energyProducers.length - 1
          ? remE
          : Math.min(remE, Math.round((eDue * prodAmt) / totalEnergyProdForSplit));
        if (share <= 0) continue;
        const paid = transfer(state, assetRef, { kind: 'asset', assetId: prodId }, share, `energy_tariff:${a.sector}`, {
          capToAvailable: true,
          ledger,
        });
        remE = Math.max(0, remE - paid);
        creditAssetRev(prodId, paid);
        summary.totalEnergyTariffCents += paid;
      }
    }

    // 3) Pay logistics tariff strictly for LIS ACTUALLY utilized
    if (lDue > 0 && totalLisGenForSplit > 1e-6) {
      let remL = Math.min(lDue, Math.max(0, a.cashCents));
      for (let i = 0; i < lisProducers.length; i++) {
        const [prodId, prodAmt] = lisProducers[i];
        const share = i === lisProducers.length - 1
          ? remL
          : Math.min(remL, Math.round((lDue * prodAmt) / totalLisGenForSplit));
        if (share <= 0) continue;
        const paid = transfer(state, assetRef, { kind: 'asset', assetId: prodId }, share, `logistics_tariff:${a.sector}`, {
          capToAvailable: true,
          ledger,
        });
        remL = Math.max(0, remL - paid);
        creditAssetRev(prodId, paid);
        summary.totalLogisticsTariffCents += paid;
      }
    }
  }

  // Release any input reservations not consumed this turn.
  clearAllInputHolds();

  // --- STEP 4 & 5: Wages, Upkeep, Sales Tax, Dividends & Hard Loss Rule ---
  const taxRatePct = isNeutral
    ? 0
    : Math.max(0, Math.min(40, Math.round(city.policy?.salesTaxRate ?? DEFAULT_TAX_RATE_PCT)));

  let citizenGrossIncomeCents = 0;
  let anyLossDownsized = false;
  const closedAssetIds: string[] = [];
  const steelChainUnderConstruction = isSteelChainUnderConstruction(
    cityAssets,
    options?.allowAIExpansion !== false
  );
  const activeConstructionNeedsResource = (rk: PhysicalResourceKey): boolean => {
    for (const c of state.assetConstructions ?? []) {
      if (c.cityId !== city.id || c.status !== 'active') continue;
      const cEntry = ASSET_ENTRIES[c.sector];
      if ((cEntry?.io.inputsPerUnit?.[rk] ?? 0) > 0) return true;
      if (c.sector === 'steel_mill' && (rk === 'coal' || rk === 'iron' || rk === 'steel')) return true;
      if (rk === 'steel' && (c.requiredSteelUnits ?? 0) > (c.consumedSteelUnits ?? 0)) return true;
      if (rk === 'hitech' && (c.requiredHitechUnits ?? 0) > (c.consumedHitechUnits ?? 0)) return true;
    }
    return false;
  };
  const assetOutputHasRealCityDemand = (asset: PropertyAsset): boolean => {
    const outRes = getAssetOutputResource(asset);
    if (!outRes) return false;
    if ((summary.consumed[outRes] ?? 0) > 0.05) return true;
    return activeConstructionNeedsResource(outRes);
  };

  // Road network upkeep distributed across truck_station assets proportionally to lisUsed.
  // Uses O(1) cached totalRoadLevel counter (no full-map scan) and skips charge when totalLisUsed === 0.
  const totalRoadLevel = ensureTotalRoadLevel(state);
  const cityTruckStations = cityAssets.filter((a) => a.sector === 'truck_station');
  const cityTsLisUsedByAsset = new Map<string, number>();
  let cityTsLisUsedTotal = 0;
  for (const ts of cityTruckStations) {
    const gen = assetLisGen.get(ts.id) ?? 0;
    const used = totalLisGenForSplit > 1e-6 ? (totalLisUtilized * gen) / totalLisGenForSplit : 0;
    ts.lastLisUsed = used;
    cityTsLisUsedByAsset.set(ts.id, used);
    cityTsLisUsedTotal += used;
  }
  let otherCitiesTsLisUsed = 0;
  if (cityTruckStations.length > 0 && cityTsLisUsedTotal > 1e-6) {
    for (const otherAsset of state.assets) {
      if (otherAsset.cityId === city.id || otherAsset.sector !== 'truck_station' || otherAsset.units <= 0) continue;
      otherCitiesTsLisUsed += Math.max(0, otherAsset.lastLisUsed ?? 0);
    }
  }
  const globalTsLisUsed = cityTsLisUsedTotal + otherCitiesTsLisUsed;
  const workerWageForRoadUpkeep = getClassWageRateCents(city, 'workers');
  const totalNetworkRoadUpkeepCents =
    totalRoadLevel > 0 && globalTsLisUsed > 1e-6
      ? Math.round(totalRoadLevel * workerWageForRoadUpkeep * ROAD_UPKEEP_WORKER_WAGE_RATIO)
      : 0;
  const assetRoadUpkeepDueCents = new Map<string, number>();
  if (totalNetworkRoadUpkeepCents > 0 && globalTsLisUsed > 1e-6) {
    for (const ts of cityTruckStations) {
      const used = cityTsLisUsedByAsset.get(ts.id) ?? 0;
      if (used <= 1e-6) continue;
      const shareCents = Math.round((totalNetworkRoadUpkeepCents * used) / globalTsLisUsed);
      if (shareCents > 0) assetRoadUpkeepDueCents.set(ts.id, shareCents);
    }
  }

  const operatedThisTurnAssetIds = new Set<string>();
  for (const a of cityAssets) {
    const def = SECTOR_DEFS[a.sector];
    const wNeed = neededWorkers.get(a.id) ?? 0;
    const wAlloc = allocatedWorkers.get(a.id) ?? 0;
    const eNeed = neededEnergy.get(a.id) ?? 0;
    const eAlloc = allocatedEnergy.get(a.id) ?? 0;
    const enRatio = eNeed > 0 ? eAlloc / eNeed : 1;
    const inRatio = allocatedInputRatio.get(a.id) ?? 1;
    const lisEff = assetLisEff.get(a.id) ?? 1;
    const assetRef = { kind: 'asset' as const, assetId: a.id };
    if (isPoliceAsset(a)) {
      // Non-commercial Police settlement:
      // - spends ONLY from collected S in asset account (zero debt, zero loss_call)
      // - zero profit tax, zero dividends, never downsized/closed for losses
      // - refunds any rounding remainder proportionally to contributors -> ending balance === 0
      const rec = policeCollectedByAsset.get(a.id);
      const fullCostCents = rec?.fullCostCents ?? 0;
      const collectedCents = rec?.collectedCents ?? 0;
      const preLoad = rec?.preLoad ?? 0;
      const wagesScaledDue = Math.round((rec?.wagesFullDueCents ?? 0) * preLoad);
      const upkeepScaledDue = Math.round((rec?.upkeepFullDueCents ?? 0) * preLoad);
      let wagesPaidCents = 0;
      if (rec && wagesScaledDue > 0 && a.cashCents > 0) {
        const weightedClasses = activeClassKeys.filter((ck) => (rec.classWageWeights[ck] ?? 0) > 0);
        const totalWeight = weightedClasses.reduce((s, ck) => s + (rec.classWageWeights[ck] ?? 0), 0);
        let remWages = wagesScaledDue;
        for (let i = 0; i < weightedClasses.length; i++) {
          const ck = weightedClasses[i];
          const w = rec.classWageWeights[ck] ?? 0;
          if (w <= 0 || totalWeight <= 0) continue;
          const ask = i === weightedClasses.length - 1 ? remWages : Math.min(remWages, Math.round((wagesScaledDue * w) / totalWeight));
          remWages = Math.max(0, remWages - ask);
          if (ask <= 0 || a.cashCents <= 0) continue;
          const paid = transfer(state, assetRef, classWalletRef(ck), ask, `wages:${a.sector}:${ck}`, {
            capToAvailable: true,
            ledger,
          });
          wagesPaidCents += paid;
          if (cityClasses[ck]) cityClasses[ck].lastWagesCents += paid;
        }
      }
      const upkeepPaidCents =
        primaryClassKey && upkeepScaledDue > 0 && a.cashCents > 0
          ? transfer(state, assetRef, classWalletRef(primaryClassKey), upkeepScaledDue, `upkeep:${a.sector}`, {
              capToAvailable: true,
              ledger,
            })
          : 0;
      if (primaryClassKey && cityClasses[primaryClassKey]) {
        cityClasses[primaryClassKey].lastWagesCents += upkeepPaidCents;
      }
      citizenGrossIncomeCents += wagesPaidCents + upkeepPaidCents;

      // Refund rounding remainder to payers; sub-threshold dust is folded/kept in escrow.
      let refundedCents = 0;
      const remCash = Math.max(0, Math.trunc(a.cashCents));
      if (remCash > 0 && rec && rec.contributors.length > 0) {
        refundedCents = refundPoliceRemainder(
          a,
          assetRef,
          remCash,
          rec.paidByOwner,
          rec.contributors
        );
      }

      const spentCents = Math.max(0, collectedCents - refundedCents);
      const finalLoad = fullCostCents > 0 ? Math.max(0, Math.min(1, spentCents / fullCostCents)) : 0;
      policeLoadMap.set(a.id, finalLoad);

      const stateFrac = getAssetStateShare(a);
      const pubW = Math.round(wagesPaidCents * stateFrac);
      const privW = wagesPaidCents - pubW;

      a.policeLoad = finalLoad;
      a.policeFullCostCents = fullCostCents;
      a.policeCollectedCents = collectedCents;
      a.policeSpentCents = spentCents;
      a.policeRefundedCents = refundedCents;
      a.policeShortfallCents = Math.max(0, fullCostCents - collectedCents);
      a.lastRevenueCents = 0;
      a.lastOperatingCostCents = fullCostCents;
      a.lastWagesCents = wagesPaidCents;
      a.lastPublicWagesCents = pubW;
      a.lastPrivateWagesCents = privW;
      a.lastUpkeepCents = upkeepPaidCents;
      a.lastTaxCents = 0;
      a.lastDividendCents = 0;
      a.lastDividendPerUnitCents = 0;
      a.lastOutput = Number((a.units * finalLoad).toFixed(1));
      a.lastWorkersAllocated = wAlloc;
      a.lastPublicWorkersAllocated = allocatedPubByAsset.get(a.id) ?? 0;
      a.lastPrivateWorkersAllocated = allocatedPrivByAsset.get(a.id) ?? Math.max(0, wAlloc - (allocatedPubByAsset.get(a.id) ?? 0));
      a.lastWorkersNeeded = wNeed;
      a.lastEnergyAllocated = Number(eAlloc.toFixed(1));
      a.lastEnergyNeeded = Number(eNeed.toFixed(1));
      a.lastInputRatio = Number(inRatio.toFixed(2));
      a.lastInputPhysicalRatio = Number((allocatedInputPhysicalRatio.get(a.id) ?? 1).toFixed(2));
      a.lastLisEff = Number(lisEff.toFixed(2));
      a.lastLossDownsize = false;
      a.lossStreak = 0;
      a.lastPaybackTurns = null;

      summary.totalWagesCents += wagesPaidCents;
      summary.publicWagesCents += pubW;
      summary.privateWagesCents += privW;
      summary.totalUpkeepCents += upkeepPaidCents;
      summary.policeUpkeepDueCents = (summary.policeUpkeepDueCents ?? 0) + fullCostCents;
      summary.policeUpkeepCollectedCents = (summary.policeUpkeepCollectedCents ?? 0) + collectedCents;
      summary.policeUpkeepSpentCents = (summary.policeUpkeepSpentCents ?? 0) + spentCents;
      summary.policeUpkeepRefundedCents = (summary.policeUpkeepRefundedCents ?? 0) + refundedCents;
      if (wagesPaidCents > 0 || upkeepPaidCents > 0 || finalLoad > 0) {
        operatedThisTurnAssetIds.add(a.id);
      }
      summary.policeShortfallCents = (summary.policeShortfallCents ?? 0) + Math.max(0, fullCostCents - collectedCents);
      continue;
    }
    const revPaidCents = assetRevenueCents.get(a.id) ?? 0;

    const mix = getSectorStaffingMix(a.sector);
    const stateShare = getAssetStateShare(a);
    const isMixedOwnership = stateShare > 0 && stateShare < 1;
    const pubAlloc = allocatedPubByAsset.get(a.id) ?? 0;
    const privAlloc = allocatedPrivByAsset.get(a.id) ?? Math.max(0, wAlloc - pubAlloc);
    const effectiveStateWageShare = wAlloc > 0 ? pubAlloc / wAlloc : stateShare;
    const idleInput = inRatio <= 0.001;
    const hasDefinedInputs = Object.values(def.inputsPerUnit).some((perUnit) => (perUnit ?? 0) > 0);
    const producesPhysicalOrServiceFlow =
      def.outputResource !== null ||
      def.energyProdPerUnit > 0 ||
      def.lisGenPerUnit > 0 ||
      (def.heatOutputPerUnit ?? 0) > 0 ||
      a.sector === 'recycler';
    const pastGrace = !isAssetInLossGracePeriod(state, a);
    // An asset that received zero input coverage cannot produce anything this turn.
    // Idle shifting it must not accrue wages/upkeep or request loss_call money.
    const haltedByZeroInput = idleInput && hasDefinedInputs && producesPhysicalOrServiceFlow;
    // A logistics-continuity asset that already produced no LIS at zero energy last turn
    // is effectively idle this turn as well: keep it alive/resumable, but do not keep
    // charging full wages/upkeep and draining loss_call for unpowered capacity.
    const haltedByZeroEnergy =
      !startupBootstrap &&
      pastGrace &&
      isLogisticsContinuitySector(a.sector) &&
      eNeed > 1e-6 &&
      eAlloc <= 1e-6 &&
      (a.lastEnergyNeeded ?? 0) > 1e-6 &&
      (a.lastEnergyAllocated ?? 0) <= 1e-6 &&
      (a.lastLisUsed ?? 0) <= 1e-6;
    const haltedNoOperatingInputs = haltedByZeroInput || haltedByZeroEnergy;

    const classWagePrivateDue: Record<SocialClassKey, number> = { workers: 0, specialists: 0, elites: 0 };
    const classWagePublicAssetDue: Record<SocialClassKey, number> = { workers: 0, specialists: 0, elites: 0 };
    const classWagePublicTopupDue: Record<SocialClassKey, number> = { workers: 0, specialists: 0, elites: 0 };
    let wagesAssetDueCents = 0;
    let wagesMarketTotalDueCents = 0;
    let assetStateSavingsDueCents = 0;
    let assetStateTopupDueCents = 0;
    const otKForWage = overtimeFactorByAsset.get(a.id) ?? 1;
    const steelUpkeepEffMult = assetSteelUpkeepEffMult.get(a.id) ?? 1;
    const overtimeWageMult = otKForWage > 1 ? 1 + (otKForWage - 1) * 1.5 : 1;
    const wageScaleMult = overtimeWageMult * steelUpkeepEffMult;
    if (!haltedNoOperatingInputs) {
      for (const ck of activeClassKeys) {
        const split = computeAssetClassWageSplit(
          city,
          wAlloc,
          ck,
          mix[ck],
          effectiveStateWageShare
        );
        classWagePrivateDue[ck] = Math.round(split.privateDueCents * wageScaleMult);
        // On mixed assets, above-market state wage top-ups are paid directly by the state treasury
        // so private shareholders' operating cash, loss calls, and dividends remain strictly at market rate.
        if (isMixedOwnership) {
          classWagePublicAssetDue[ck] = Math.round(
            Math.min(split.publicActualDueCents, split.publicMarketDueCents) * wageScaleMult
          );
          classWagePublicTopupDue[ck] = Math.round(split.stateTopupDueCents * wageScaleMult);
          assetStateSavingsDueCents += Math.round(split.stateSavingsDueCents * wageScaleMult);
          assetStateTopupDueCents += Math.round(split.stateTopupDueCents * wageScaleMult);
        } else {
          classWagePublicAssetDue[ck] = Math.round(split.publicActualDueCents * wageScaleMult);
          classWagePublicTopupDue[ck] = 0;
        }
        wagesAssetDueCents += classWagePrivateDue[ck] + classWagePublicAssetDue[ck];
        wagesMarketTotalDueCents += Math.round(split.marketTotalDueCents * wageScaleMult);
      }
    }
    const wagesDueCents = wagesAssetDueCents;
    const baseUpkeepDueCents = haltedNoOperatingInputs
      ? 0
      : Math.round(a.units * def.upkeepCentsPerUnit * steelUpkeepEffMult);
    const roadUpkeepDueCents = haltedNoOperatingInputs ? 0 : assetRoadUpkeepDueCents.get(a.id) ?? 0;
    const upkeepDueCents = baseUpkeepDueCents + roadUpkeepDueCents;
    const taxDueCents =
      haltedNoOperatingInputs || isNeutral ? 0 : Math.round((revPaidCents * taxRatePct) / 100);
    const totalDueCents = wagesDueCents + upkeepDueCents + taxDueCents;

    // For mixed assets, evaluate operating loss against market wages so state wage policy
    // does not trigger closure or downsizing of private equity shares.
    const lossEvalWagesCents = isMixedOwnership ? wagesMarketTotalDueCents : wagesDueCents;
    const currentOperatingCost =
      lossEvalWagesCents +
      upkeepDueCents +
      taxDueCents +
      (haltedNoOperatingInputs ? 0 : assetInputDueCents.get(a.id) ?? 0) +
      (haltedNoOperatingInputs ? 0 : assetEnergyDueCents.get(a.id) ?? 0) +
      (haltedNoOperatingInputs ? 0 : assetLisDueCents.get(a.id) ?? 0);
    const currentOperatingLoss =
      !haltedNoOperatingInputs && isAssetOperatingLoss(revPaidCents, currentOperatingCost);
    a.lossStreak = haltedNoOperatingInputs ? 0 : currentOperatingLoss ? (a.lossStreak ?? 0) + 1 : 0;
    a.idleTurns = idleInput ? (a.idleTurns ?? 0) + 1 : 0;

    const deficitCents = haltedNoOperatingInputs
      ? 0
      : Math.max(0, totalDueCents - Math.max(0, a.cashCents));
    const hasInsolvencyLoss = !haltedNoOperatingInputs && Boolean(assetUncoveredLoss.get(a.id));
    let lossDownsized = false;
    let savingsUsedInDeficit = 0;
    if (deficitCents > 0) {
      const callRes = callOwnersForDeficit(
        a,
        deficitCents,
        isMixedOwnership ? assetStateSavingsDueCents : 0
      );
      savingsUsedInDeficit = callRes.savingsUsed;
      if (pastGrace && callRes.injected < deficitCents && a.lossStreak >= 2) {
        lossDownsized = true;
      }
    }
    if (pastGrace && hasInsolvencyLoss && a.lossStreak >= 2) {
      lossDownsized = true;
    }
    // Hysteresis: require 3 consecutive losing turns (and grace period after building)
    // before shrinking a solvent unprofitable asset, preventing build/close flip-flops.
    if (!haltedNoOperatingInputs && pastGrace && a.lossStreak >= 3) {
      lossDownsized = true;
    }

    let wagesPaidCents = 0;
    let publicWagesPaidCents = 0;
    let privateWagesPaidCents = 0;
    let stateTopupPaidCents = 0;
    for (const ck of activeClassKeys) {
      const privAsk = classWagePrivateDue[ck];
      const pubAsk = classWagePublicAssetDue[ck];
      const topupAsk = classWagePublicTopupDue[ck];
      if (privAsk > 0 && pubAsk > 0 && !hasWageGap && topupAsk === 0) {
        // Default market mode: single consolidated transfer (exact same reason string).
        const paidAll = transfer(
          state,
          assetRef,
          classWalletRef(ck),
          privAsk + pubAsk,
          `wages:${a.sector}:${ck}`,
          { capToAvailable: true, ledger }
        );
        const pubPortion = Math.round((paidAll * pubAsk) / Math.max(1, privAsk + pubAsk));
        const privPortion = paidAll - pubPortion;
        wagesPaidCents += paidAll;
        publicWagesPaidCents += pubPortion;
        privateWagesPaidCents += privPortion;
        if (cityClasses[ck]) cityClasses[ck].lastWagesCents += paidAll;
      } else {
        if (privAsk > 0) {
          const paidPriv = transfer(
            state,
            assetRef,
            classWalletRef(ck),
            privAsk,
            `wages_private:${a.sector}:${ck}`,
            { capToAvailable: true, ledger }
          );
          wagesPaidCents += paidPriv;
          privateWagesPaidCents += paidPriv;
          if (cityClasses[ck]) cityClasses[ck].lastWagesCents += paidPriv;
        }
        if (pubAsk > 0) {
          const paidPub = transfer(
            state,
            assetRef,
            classWalletRef(ck),
            pubAsk,
            `wages_public:${a.sector}:${ck}`,
            { capToAvailable: true, ledger }
          );
          wagesPaidCents += paidPub;
          publicWagesPaidCents += paidPub;
          if (cityClasses[ck]) cityClasses[ck].lastWagesCents += paidPub;
        }
      }
      if (topupAsk > 0 && stateRef && !isNeutral) {
        obligationDueCents.state += topupAsk;
        const paidTopup = transfer(
          state,
          stateRef,
          classWalletRef(ck),
          topupAsk,
          `wages_public_topup:${a.sector}:${ck}`,
          { capToAvailable: true, ledger }
        );
        obligationPaidCents.state += paidTopup;
        wagesPaidCents += paidTopup;
        publicWagesPaidCents += paidTopup;
        stateTopupPaidCents += paidTopup;
        if (cityClasses[ck]) cityClasses[ck].lastWagesCents += paidTopup;
      }
    }
    const baseUpkeepPaidCents = primaryClassKey
      ? transfer(state, assetRef, classWalletRef(primaryClassKey), baseUpkeepDueCents, `upkeep:${a.sector}`, {
          capToAvailable: true,
          ledger,
        })
      : 0;
    const roadUpkeepPaidCents =
      primaryClassKey && roadUpkeepDueCents > 0
        ? transfer(state, assetRef, classWalletRef(primaryClassKey), roadUpkeepDueCents, `road_upkeep:${a.sector}`, {
            capToAvailable: true,
            ledger,
          })
        : 0;
    const upkeepPaidCents = baseUpkeepPaidCents + roadUpkeepPaidCents;
    if (primaryClassKey && cityClasses[primaryClassKey]) {
      cityClasses[primaryClassKey].lastWagesCents += upkeepPaidCents;
    }
    const taxPaidCents =
      stateRef && taxDueCents > 0
        ? transfer(state, assetRef, stateRef, taxDueCents, `tax:${a.sector}`, {
            capToAvailable: true,
            ledger,
          })
        : 0;
    citizenGrossIncomeCents += wagesPaidCents + upkeepPaidCents;

    // Keep enough working capital for wages + upkeep + inputs + energy + logistics!
    const operatingTurnCost =
      lossEvalWagesCents +
      upkeepDueCents +
      (assetInputDueCents.get(a.id) ?? 0) +
      (assetEnergyDueCents.get(a.id) ?? 0) +
      (assetLisDueCents.get(a.id) ?? 0);
    const targetBufferCents = Math.max(200, operatingTurnCost * TARGET_WORKING_BUFFER_TURNS);
    let dividendPoolCents = haltedNoOperatingInputs
      ? 0
      : Math.max(0, a.cashCents - targetBufferCents);
    let dividendPaidCents = 0;
    let stateSavingsPaidCents = savingsUsedInDeficit;
    // On mixed assets where state wage < market wage, credit remaining wage savings
    // exclusively to the state BEFORE splitting residual profits by equity share.
    if (isMixedOwnership && !isNeutral && stateRef && dividendPoolCents > 0) {
      const remSavings = Math.max(0, assetStateSavingsDueCents - savingsUsedInDeficit);
      const savPay = Math.min(dividendPoolCents, remSavings);
      if (savPay > 0) {
        const paidSav = transfer(state, assetRef, stateRef, savPay, `state_wage_savings:${a.id}`, {
          capToAvailable: true,
          ledger,
        });
        dividendPoolCents = Math.max(0, dividendPoolCents - paidSav);
        stateSavingsPaidCents += paidSav;
      }
    }
    if (dividendPoolCents > 0) {
      const liveOwners = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
      const divSplit = splitEquityCentsForCity(city, dividendPoolCents, a.equityCents, liveOwners, {
        excludeState: isNeutral,
      });
      for (const owner of OWNER_STOCK_ORDER) {
        const shareCents = divSplit[owner];
        if (shareCents <= 0) continue;
        // Private dividends credit class wallet; fixed savings + profit reinvest move to investPool below.
        let wRef = getOwnerDividendWallet(city, owner);
        let payOwner: OwnerKey = owner;
        if (!wRef) {
          // No wallet for this owner (e.g. neutral state): route explicitly to a live private class.
          const fallbackClass = (
            primaryClassKey && liveOwners.includes(primaryClassKey)
              ? primaryClassKey
              : liveOwners.find((k): k is SocialClassKey => k !== 'state')
          ) as SocialClassKey | undefined;
          if (!fallbackClass || !cityClasses[fallbackClass]) continue;
          payOwner = fallbackClass;
          wRef = getOwnerDividendWallet(city, fallbackClass);
          if (!wRef) continue;
        }
        const paid = transfer(state, assetRef, wRef, shareCents, `dividend:${a.id}:${payOwner}`, {
          capToAvailable: true,
          ledger,
        });
        dividendPaidCents += paid;
        if (payOwner !== 'state' && cityClasses[payOwner]) {
          cityClasses[payOwner].lastDividendsCents += paid;
          citizenGrossIncomeCents += paid;
        }
      }
    }

    // A chronic unprofitable producer whose output is no longer scarce (enough
    // stock and/or competing supply) should pause instead of repeatedly paying
    // wages/inputs through loss_call or dismantling essential capacity.
    const vitalSoleRiskProtected = isSoleVitalSourceAtRisk(state, city, a, summary);
    const assetOutputRes = getAssetOutputResource(a);
    const chronicUnneededLossPause =
      !options?.startupBootstrap &&
      !haltedNoOperatingInputs &&
      pastGrace &&
      assetOutputRes === 'water' &&
      (a.lossStreak ?? 0) > LOSS_CALL_MAX_STREAK &&
      getWarehouseTotal(city, 'water', 'total') >
        getDefaultPublicStockReserve(city, 'water') &&
      !vitalSoleRiskProtected &&
      !assetServesScarceOutput(
        state,
        city,
        a,
        !options?.startupBootstrap,
        Boolean(options?.startupBootstrap)
      );

    // Protected sectors are never downsized. For other assets only the
    // privately held part may be shrunk: state equity is protected in place
    // and does not lose book value when the private portion downsizes.
    let didDownsize = false;
    const recyclerRuinsExhausted =
      a.sector === 'recycler' &&
      getActiveRuinsTilesInRadius(
        state,
        getTileByHexId(state, a.hexId),
        getRecyclerRadius(a.units)
      ).length === 0;
    const woodAssetExhausted =
      ((SECTOR_DEFS[a.sector].forestTimberPerUnit ?? 0) > 0 &&
        getTotalForestTimberInRadius(
          state,
          getTileByHexId(state, a.hexId),
          getWoodAssetRadius(a.units)
        ) <= 1e-6) ||
      woodAssetsToDismiss.has(a.id);
    const steelChainProtected =
      steelChainUnderConstruction &&
      STEEL_CHAIN_SECTORS.has(a.sector) &&
      (a.idleTurns ?? 0) <= STEEL_CHAIN_IDLE_PROTECTION_TURNS;
    // Neutral cities have no state treasury to sustain non-viable core services
    // through loss_call forever. When population/demand collapses, protected core
    // sectors must still shrink on persistent losses instead of draining owners.
    // Vital sole-source risk protects against a full pause, but must not block
    // downsizing of genuinely surplus units. Neutral cities still keep a minimum
    // operational unit for vital producers below.
    const protectedFromLossDownsize =
      (isProtectedCoreSector(a.sector, startupBootstrap) || vitalSoleRiskProtected) && !isNeutral;
    if (recyclerRuinsExhausted || woodAssetExhausted) {
      // Automatically dismiss recyclers on depleted ruins and wood_power/charcoal_kiln when
      // all forest timber within their radius is gone. Zero-drift liquidation returns cash/buffer.
      const hostTile = getTileByHexId(state, a.hexId);
      if (woodAssetExhausted && hostTile) {
        const removedBuildingIds = new Set(
          hostTile.buildings.filter((b) => b.type === a.sector).map((b) => b.id)
        );
        hostTile.buildings = hostTile.buildings.filter((b) => b.type !== a.sector);
        if (removedBuildingIds.size > 0 && hostTile.buildingProjects?.length) {
          hostTile.buildingProjects = hostTile.buildingProjects.filter(
            (p) => !(p.kind === 'upgrade' && p.targetBuildingId && removedBuildingIds.has(p.targetBuildingId))
          );
        }
      }
      closeAssetAndLiquidate(state, a.id, ledger);
      discardFreshOutputForAsset(freshOutput, a.id);
      closedAssetIds.push(a.id);
      summary.assetsClosed++;
    } else if (lossDownsized && !protectedFromLossDownsize && !steelChainProtected) {
      const prevUnits = a.units;
      const totalEq = totalEquityCents(a.equityCents);
      const stateEq = Math.max(0, Math.trunc(a.equityCents.state ?? 0));
      const stateProtectedUnits =
        stateEq > 0 && totalEq > 0 ? (prevUnits * stateEq) / totalEq : 0;
      const privateUnits = Math.max(0, prevUnits - stateProtectedUnits);
      if (privateUnits <= 1e-9) {
        // State/player share is never downsized: pause the asset instead of silently burning loss_call,
        // unless its output is actually consumed by the city or needed by an active construction.
        if (!a.paused && !assetOutputHasRealCityDemand(a)) {
          if (vitalSoleRiskProtected) {
            a.targetUtilization = Math.max(
              VITAL_MIN_UTILIZATION,
              Math.min(a.targetUtilization ?? 1, VITAL_MIN_UTILIZATION)
            );
          } else if (applyAutoPauseState(state, a, 'loss')) {
            recordSectorLossClose(
              city,
              a,
              a.sector,
              state.turn ?? 1,
              'loss_call:auto_paused_protected_share'
            );
          }
        }
      } else {
        const step = Math.min(
          Math.max(0, Math.floor(privateUnits + 1e-9)),
          LOSS_DOWNSIZE_STEP
        );
        // Keep at least one logistics-capacity unit alive, and in neutral cities never
        // shrink an essential producer below the capacity its city still needs.
        const minContinuityUnits = isLogisticsContinuitySector(a.sector) ? 1 : 0;
        const minDemandUnits = isNeutral
          ? getAssetMinimumCapacityUnits(
              state,
              city,
              a,
              summary,
              !options?.startupBootstrap,
              Boolean(options?.startupBootstrap)
            )
          : 0;
        const minVitalUnits = isNeutral && getVitalAssetKind(a) ? 1 : 0;
        const minUnits = Math.max(minContinuityUnits, minDemandUnits, minVitalUnits);
        const nextUnits = Math.max(minUnits, prevUnits - step);
        if (nextUnits < prevUnits) {
          if (stateEq > 0) {
            const remainingPrivateRatio =
              privateUnits > 1e-9 ? Math.max(0, privateUnits - step) / privateUnits : 0;
            a.equityCents.workers = Math.round(a.equityCents.workers * remainingPrivateRatio);
            a.equityCents.specialists = Math.round(a.equityCents.specialists * remainingPrivateRatio);
            a.equityCents.elites = Math.round(a.equityCents.elites * remainingPrivateRatio);
          } else {
            a.equityCents = scaleEquityProportionally(a.equityCents, nextUnits, prevUnits);
          }
          a.units = nextUnits;
          didDownsize = true;
          anyLossDownsized = true;
          summary.anyLossDownsized = true;
          // Private AI staged expansions are cancelled without refund when the asset is downsized.
          cancelAssetConstructionsForAsset(state, a.id, 'Стройка отменена: объект сокращён', 'private_ai');
          // Hysteresis cooldown: pause private AI from reopening/expanding this sector for 6 turns.
          if (!city.privateSectorCooldownUntil) city.privateSectorCooldownUntil = {};
          city.privateSectorCooldownUntil[a.sector] = (state.turn ?? 1) + 6;
        }
        if (a.units === 0) {
          cancelAssetConstructionsForAsset(state, a.id, 'Стройка отменена: объект закрыт');
          const liveOwners = getLiveOwnerKeys(city, { includeState: !isNeutral, state });
          const remCash = Math.max(0, a.cashCents);
          if (remCash > 0) {
            const liq = splitEquityCentsForCity(city, remCash, a.equityCents, liveOwners, {
              excludeState: isNeutral,
            });
            for (const owner of OWNER_STOCK_ORDER) {
              if (liq[owner] <= 0) continue;
              const wRef = getOwnerWallet(city, owner);
              if (!wRef) continue;
              transfer(state, assetRef, wRef, liq[owner], `liquidate:${a.id}:${owner}`, {
                capToAvailable: true,
                ledger,
              });
            }
          }
          const remBuf = Math.max(0, a.investmentBufferCents);
          if (remBuf > 0) {
            const bufRef = { kind: 'assetBuffer' as const, assetId: a.id };
            const bufByOwner = ensureAssetBufferByOwner(a, city, liveOwners);
            const liq = splitEquityCentsForCity(city, remBuf, bufByOwner, liveOwners, {
              excludeState: isNeutral,
            });
            let fallbackWallet: WalletRef | null = null;
            let returned = 0;
            for (const owner of OWNER_STOCK_ORDER) {
              if (liq[owner] <= 0) continue;
              const wRef = getOwnerWallet(city, owner);
              if (!wRef) continue;
              if (!fallbackWallet) fallbackWallet = wRef;
              const paid = transfer(state, bufRef, wRef, liq[owner], `liquidate_buf:${a.id}:${owner}`, {
                capToAvailable: true,
                ledger,
              });
              returned += paid;
              unwindAssetBufferRefund(a, owner, paid);
            }
            const rem = remBuf - returned;
            if (rem > 0 && fallbackWallet) {
              transfer(state, bufRef, fallbackWallet, rem, `liquidate_buf:${a.id}:fallback`, {
                capToAvailable: true,
                ledger,
              });
            }
            ensureAssetBufferByOwner(a, city, liveOwners);
          }
          recordSectorLossClose(
            city,
            a,
            a.sector,
            state.turn ?? 1,
            'loss_call:downsized_to_zero'
          );
          closedAssetIds.push(a.id);
          summary.assetsClosed++;
        }
      }
    }

    if (!a.paused && chronicUnneededLossPause && a.units > 0) {
      applyAutoPauseState(state, a, 'loss');
    }

    // Do not auto-pause critical continuity infrastructure or the steel chain on a single
    // temporary input shortage: haltedByZeroInput already waives their wages/upkeep/losses,
    // and keeping them active lets them resume automatically as soon as inputs reappear.
    const autoPauseProtected =
      isProtectedCoreSector(a.sector, startupBootstrap) ||
      STEEL_CHAIN_SECTORS.has(a.sector);
    if (
      !a.paused &&
      idleInput &&
      !autoPauseProtected &&
      !woodAssetExhausted &&
      !recyclerRuinsExhausted &&
      pastGrace &&
      !didDownsize &&
      (a.idleTurns ?? 0) >= ASSET_AUTO_PAUSE_IDLE_TURNS
    ) {
      applyAutoPauseState(state, a, 'idle');
    }

    a.lastRevenueCents = revPaidCents;
    a.lastOperatingCostCents =
      lossEvalWagesCents +
      upkeepDueCents +
      taxDueCents +
      (assetInputDueCents.get(a.id) ?? 0) +
      (assetEnergyDueCents.get(a.id) ?? 0) +
      (assetLisDueCents.get(a.id) ?? 0);
    a.lastWagesCents = wagesPaidCents;
    a.lastPublicWagesCents = publicWagesPaidCents;
    a.lastPrivateWagesCents = privateWagesPaidCents;
    a.lastUpkeepCents = upkeepPaidCents;
    a.lastTaxCents = taxPaidCents;
    a.lastDividendCents = dividendPaidCents;
    a.lastDividendPerUnitCents = a.units > 0 ? Math.floor(dividendPaidCents / a.units) : 0;
    a.lastOutput = Number((assetOutputQty.get(a.id) ?? 0).toFixed(1));
    a.lastWorkersAllocated = wAlloc;
    a.lastPublicWorkersAllocated = pubAlloc;
    a.lastPrivateWorkersAllocated = privAlloc;
    a.lastWorkersNeeded = wNeed;
    a.lastEnergyAllocated = Number(eAlloc.toFixed(1));
    a.lastEnergyNeeded = Number(eNeed.toFixed(1));
    a.lastInputRatio = Number(inRatio.toFixed(2));
    a.lastInputPhysicalRatio = Number((allocatedInputPhysicalRatio.get(a.id) ?? 1).toFixed(2));
    a.lastLisEff = Number(lisEff.toFixed(2));
    a.lastLossDownsize = didDownsize;
    const nextUnitCost = unitCostCents(
      a.sector,
      a.units,
      getReserveRatioForAsset(state, a),
      getPlanetBuildCostMult(state)
    );
    a.lastPaybackTurns = computeAssetPaybackTurns(nextUnitCost, a.lastDividendPerUnitCents ?? 0);

    if (
      wagesPaidCents > 0 ||
      upkeepPaidCents > 0 ||
      revPaidCents > 0 ||
      (assetOutputQty.get(a.id) ?? 0) > 0
    ) {
      operatedThisTurnAssetIds.add(a.id);
    }

    summary.totalRevenueCents += revPaidCents;
    summary.totalWagesCents += wagesPaidCents;
    summary.publicWagesCents += publicWagesPaidCents;
    summary.privateWagesCents += privateWagesPaidCents;
    summary.stateWageTopupCents += stateTopupPaidCents;
    summary.stateWageSavingsCents += stateSavingsPaidCents;
    summary.totalUpkeepCents += upkeepPaidCents;
    summary.totalTaxCents += taxPaidCents;
    summary.totalDividendsCents += dividendPaidCents;
  }

  const closedSet = new Set(closedAssetIds);
  if (closedAssetIds.length > 0) {
    for (const id of closedAssetIds) {
      discardFreshOutputForAsset(freshOutput, id);
    }
    state.assets = state.assets.filter((a) => !closedSet.has(a.id));
  }

  // Only clear allocations for paused assets that did NOT operate/pay this turn.
  // Assets paused at the end of settlement retain their actual turn allocation/output
  // synchronized with lastWagesCents until start-of-turn cleanup clears them together.
  for (const a of state.assets ?? []) {
    if (
      a.cityId === city.id &&
      isAssetPausedForTurn(a) &&
      !operatedThisTurnAssetIds.has(a.id)
    ) {
      clearInactiveAssetAllocations(a, true);
    }
  }

  // --- STEP 5b: Per-Class Income Tax, Savings Transfer, Profit Reinvest & Policy Subsidies ---
  // Keep a liquidity cushion in every class wallet for the next base basket and normal extra consumption.
  // Only truly free wallet surplus above that cushion may flow to investPool.
  const getClassLiquidityBaseCents = (ck: SocialClassKey): number => {
    const cls = cityClasses[ck];
    let baseCents = classBaseEstimateCents[ck] ?? 0;
    if (CLASS_BASKET_MULT[ck].usesHousing) {
      baseCents += housingTariffEstimateCents;
    }
    const actualBaseCents =
      Math.max(0, Math.trunc(cls.lastBaseConsumptionCents ?? 0)) +
      (CLASS_BASKET_MULT[ck].usesHousing ? Math.max(0, Math.trunc(cls.lastHousingPaidCents ?? 0)) : 0);
    return Math.max(baseCents, actualBaseCents);
  };
  const getClassLiquidityReserveCents = (ck: SocialClassKey): number => {
    const cls = cityClasses[ck];
    const effectiveBaseCents = getClassLiquidityBaseCents(ck);
    const spendRate = Math.max(0, Math.min(0.9, cls.spendRate));
    // Keep a 3-turn effective base basket cushion plus normal extra spending before sweeping surplus into investPool.
    return Math.round(effectiveBaseCents * (3 + spendRate));
  };
  const totalCitizensWalletPreSavings = activeClassKeys.reduce(
    (sum, k) => sum + Math.max(0, Math.trunc(cityClasses[k]?.walletCents ?? 0)),
    0
  );
  const getClassInvestPoolCapCents = (ck: SocialClassKey, citizensWalletTotal: number): number => {
    const reserveCents = getClassLiquidityReserveCents(ck);
    const walletMultipleCap = Math.round(citizensWalletTotal * (ck === 'elites' ? 1.5 : 1.0));
    const minCap = ck === 'elites' ? 50_000 : 25_000;
    return Math.max(minCap, reserveCents * 6, walletMultipleCap);
  };
  let totalClassTaxCents = 0;
  for (const ck of activeClassKeys) {
    const cls = cityClasses[ck];
    if (!cls) continue;
    const reserveCents = getClassLiquidityReserveCents(ck);
    const poolCapCents = getClassInvestPoolCapCents(ck, totalCitizensWalletPreSavings);
    const poolSaturated = Math.max(0, Math.trunc(cls.investPoolCents ?? 0)) >= poolCapCents;
    const grossInflow = cls.lastWagesCents + cls.lastDividendsCents;
    let taxPaid = 0;
    if (!isNeutral && stateRef && grossInflow > 0) {
      const rate = Math.max(0, Math.min(40, city.policy?.incomeTaxRate ?? cls.taxRate));
      const due = Math.round((grossInflow * rate) / 100);
      if (due > 0) {
        taxPaid = transfer(state, classWalletRef(ck), stateRef, due, `income_tax:${ck}`, {
          capToAvailable: true,
          ledger,
        });
        cls.lastTaxPaidCents += taxPaid;
        totalClassTaxCents += taxPaid;
      }
    }
    const netInflow = Math.max(0, grossInflow - taxPaid);
    const canCoverBaseForOptionalSpending =
      !classBaseUnaffordable[ck] &&
      classCanCoverBaseFromIncomeAndWallet(ck, { incomeAlreadyCredited: true });
    if (canCoverBaseForOptionalSpending) {
      if (netInflow > 0 && !poolSaturated) {
        // Workers have the thinnest wallets: if their wallet fell below the full
        // 3-turn cushion, keep a partial savings sweep above a 1-turn base cushion
        // so their investPool is replenished instead of receiving zero forever.
        const effectiveBaseCents = getClassLiquidityBaseCents(ck);
        const spendRate = Math.max(0, Math.min(0.9, cls.spendRate));
        const recoveryReserveCents = Math.round(effectiveBaseCents * (1 + spendRate));
        const walletNow = Math.max(0, Math.trunc(cls.walletCents));
        const savingsReserveCents =
          !options?.startupBootstrap && ck === 'workers' && walletNow <= reserveCents
            ? Math.min(reserveCents, recoveryReserveCents)
            : reserveCents;
        transferClassSavings(state, city, ck, netInflow, `savings:${ck}`, ledger, savingsReserveCents);
      }
      // Reinvest an extra slice of equity dividend profits, only from free surplus above the liquidity cushion
      // and never into an already stagnant/saturated investPool.
      if (cls.lastDividendsCents > 0 && !poolSaturated) {
        const reinvestShare = ck === 'elites' ? 0.04 : ck === 'specialists' ? 0.02 : 0.01;
        const reinvestAsk = Math.round(cls.lastDividendsCents * reinvestShare);
        const freeAfterSavings = Math.max(0, Math.trunc(cls.walletCents) - reserveCents);
        const reinvestAmount = Math.min(reinvestAsk, freeAfterSavings);
        if (reinvestAmount > 0) {
          const paid = transfer(
            state,
            classWalletRef(ck),
            { kind: 'investPool', cityId: city.id, classKey: ck },
            reinvestAmount,
            `reinvest:${ck}`,
            { capToAvailable: true, ledger }
          );
          cls.lastSavingsTransferCents += paid;
        }
      }
    }
  }
  summary.incomeTaxCents = totalClassTaxCents;
  if (!isNeutral && stateRef && primaryClassKey) {
    const subsidyPerTurn = Math.max(0, city.policy?.subsidyPerTurn ?? 0);
    if (subsidyPerTurn > 0) {
      const subsidyDueCents = Math.round(subsidyPerTurn * 100);
      obligationDueCents.state += subsidyDueCents;
      summary.subsidyCents = transfer(state, stateRef, classWalletRef(primaryClassKey), subsidyDueCents, 'policy_subsidy', {
        capToAvailable: true,
        ledger,
      });
      obligationPaidCents.state += summary.subsidyCents;
    }
  }

  // --- STEP 5c: Real QoL, civTier, Demographics & privateConfidence ---
  // housingCap applies STRICTLY to specialists (workers and elites are excluded!).
  const housingCap = getCityHousingPopCap(state, city.id);
  const crowding = specPop / Math.max(1000, housingCap);
  const popScale = Math.max(4000, city.pop);
  const marketFoodAdequacy = marketFoodNeed > 0 ? Math.min(1, foodMarketDelivered / marketFoodNeed) : 1;
  const marketWaterRatio = marketWaterNeed > 0 ? Math.min(1, waterMarketDelivered / marketWaterNeed) : 1;
  const marketHeatingSat = marketHeatNeed > 0 ? Math.min(1, (marketHeatNeed - remHeat) / marketHeatNeed) : 1;
  const fuelSat = marketFuelNeed > 0 ? Math.min(1, fuelDelivered / marketFuelNeed) : 1;

  // Weighted QoL adequacy across market population (actual purchases) and
  // subsistenceCovered workers (fixed low survival level, no starvation death).
  const subWorkersK = subsistenceCovered / 1000;
  const foodAdequacy =
    popK > 0
      ? (marketPopK * marketFoodAdequacy + subWorkersK * SUBSISTENCE_SURVIVAL_COVERAGE) / popK
      : marketFoodAdequacy;
  const waterRatio =
    popK > 0
      ? (marketPopK * marketWaterRatio + subWorkersK * SUBSISTENCE_SURVIVAL_COVERAGE) / popK
      : marketWaterRatio;
  const heatingSat =
    popK > 0
      ? (marketPopK * marketHeatingSat + subWorkersK * SUBSISTENCE_SURVIVAL_COVERAGE) / popK
      : marketHeatingSat;

  const activeUnits = (sector: AssetSector) =>
    state.assets
      .filter((a) => a.cityId === city.id && a.units > 0 && !a.paused && a.sector === sector)
      .reduce((s, a) => s + a.units / Math.max(1, SECTOR_DEFS[sector].starterUnits), 0);

  const hospCount = activeUnits('hospital');
  const entCount = activeUnits('entertainment_hub');
  const housingCount = activeUnits('housing');
  const outpostCount = activeUnits('outpost');
  const unitsInRegion = isNeutral
    ? 0
    : (state.units ?? []).filter(
        (u) => u.owner === city.owner && hexDistance(u.x, u.y, city.x, city.y, state.width) <= 3
      ).length;

  const secBreakdown = computeCitySecurityBreakdown(state, city, {
    civTierOverride: civTier,
    policeLoadOverride: policeLoadMap,
    armyUnitsOverride: unitsInRegion,
  });

  const health = Math.round(
    Math.max(
      4,
      Math.min(
        100,
        6 + ((hospCount * 7000) / popScale) * 46.5 + waterRatio * 4 + foodAdequacy * 3 - Math.max(0, crowding - 1) * 26
      )
    )
  );
  const safety = secBreakdown.safety;
  city.securityCoverage = secBreakdown.coverage;
  summary.policeCoverage = secBreakdown.coverage;
  const goodsBaseSat =
    goodsSolventDemandQty > 1e-4
      ? Math.min(1, goodsExtraDelivered / goodsSolventDemandQty)
      : 0;
  const goodsExtraBonus = Math.min(10, goodsExtraDelivered * 1.5);
  const entertainment = Math.round(
    Math.max(
      4,
      Math.min(
        100,
        4 +
          ((entCount * 7500) / popScale) * 49.5 +
          Math.min(6, fromCents(city.privateEco.citizenCreditsCents) * 0.006) +
          goodsBaseSat * 10 +
          goodsExtraBonus
      )
    )
  );

  const foodScore = Math.round(Math.max(0, Math.min(7, foodAdequacy * 7)));
  const waterScore = Math.round(Math.max(0, Math.min(6, waterRatio * 6)));
  const housingScore =
    crowding <= 1
      ? Math.round((housingCount > 0 ? 7 : 5) - Math.max(0, crowding - 0.85) * 8)
      : Math.round(Math.max(0, 6 - (crowding - 1) * 22));
  const fuelPoints = civTier >= 2 ? fuelSat * 2 : 0;
  const supplyScore = Math.round(summary.energyRatio * 2.5 + heatingSat * 3.5 + fuelPoints);
  const healthScore = Math.round((health / 100) * 24);
  const safetyScore = secBreakdown.safetyScore;
  const entertainmentScore = Math.round((entertainment / 100) * 24);
  const squalorPenalty = civTier === 0 ? 16 : civTier === 1 ? 8 : civTier === 2 ? 3 : 0;
  const qolBreakdown: QoLBreakdown = {
    foodScore,
    waterScore,
    housingScore,
    supplyScore,
    healthScore,
    safetyScore,
    entertainmentScore,
    squalorPenalty,
  };
  const rawQol =
    foodScore + waterScore + housingScore + supplyScore + healthScore + safetyScore + entertainmentScore - squalorPenalty;
  const qol = Math.max(5, Math.min(tMeta.qolCap, rawQol));

  const birthRate = 0.0065 + (qol / 100) * 0.014;
  const healthMitigation = (health / 100) * 0.003;
  const baseDeathRate = Math.max(0.0022, 0.0045 + ((100 - qol) / 100) * 0.0045 - healthMitigation);
  const overcrowdingDeathRate = crowding > 1 ? (crowding - 1) * 0.055 : 0;

  // Separate mortality causes by real physical vs affordability deficits.
  // Shortfall deaths apply strictly to the market population (subsistenceCovered avoid starvation).
  const marketPopHeadcount = Math.max(0, city.pop - subsistenceCovered);
  let starvationDeathRate = 0;
  let waterShortageDeathRate = 0;
  let affordabilityDeathRate = 0;
  if (marketFoodNeed > 0 && foodTotalShortfall > marketFoodNeed * 0.1) {
    const physFrac = foodTotalShortfall > 0 ? Math.min(1, foodPhysicalShortfall / foodTotalShortfall) : 0;
    starvationDeathRate += 0.028 * physFrac;
    affordabilityDeathRate += 0.028 * (1 - physFrac);
  }
  if (marketWaterNeed > 0 && waterTotalShortfall > marketWaterNeed * 0.3) {
    const physFrac = waterTotalShortfall > 0 ? Math.min(1, waterPhysicalShortfall / waterTotalShortfall) : 0;
    waterShortageDeathRate += 0.015 * physFrac;
    affordabilityDeathRate += 0.015 * (1 - physFrac);
  }
  const heatingFuelDeathRate = marketHeatNeed > 0 && marketHeatingSat < 0.5 ? 0.005 : 0;

  const births = Math.round(city.pop * birthRate);
  const overcrowdingDeaths = Math.round(specPop * overcrowdingDeathRate);
  const starvationDeaths = Math.round(marketPopHeadcount * starvationDeathRate);
  const waterShortageDeaths = Math.round(marketPopHeadcount * waterShortageDeathRate);
  const heatingFuelDeaths = Math.round(marketPopHeadcount * heatingFuelDeathRate);
  const affordabilityDeaths = Math.round(marketPopHeadcount * affordabilityDeathRate);
  const deaths = Math.max(
    0,
    Math.round(city.pop * baseDeathRate) +
      overcrowdingDeaths +
      starvationDeaths +
      waterShortageDeaths +
      heatingFuelDeaths +
      affordabilityDeaths
  );
  summary.housingCap = housingCap;
  city.civTier = civTier;
  city.health = health;
  city.safety = safety;
  city.entertainment = entertainment;
  const prevStarvationDeaths = city.demographics?.starvationDeaths ?? 0;
  const prevWaterShortageDeaths = city.demographics?.waterShortageDeaths ?? 0;
  const prevAffordabilityDeaths = city.demographics?.affordabilityDeaths ?? 0;
  const prevHeatingFuelDeaths = city.demographics?.heatingFuelDeaths ?? 0;
  city.qol = qol;
  city.qolBreakdown = qolBreakdown;
  city.demographics = {
    births,
    deaths,
    overcrowdingDeaths,
    starvationDeaths,
    waterShortageDeaths,
    heatingFuelDeaths,
    affordabilityDeaths,
    foodPhysicalDeficit: Number(summary.foodPhysicalDeficit.toFixed(2)),
    foodAffordabilityDeficit: Number(summary.foodAffordabilityDeficit.toFixed(2)),
    waterPhysicalDeficit: Number(summary.waterPhysicalDeficit.toFixed(2)),
    waterAffordabilityDeficit: Number(summary.waterAffordabilityDeficit.toFixed(2)),
    migrationIn: 0,
    netChange: births - deaths,
  };
  summary.starvationDeaths = starvationDeaths;
  summary.waterShortageDeaths = waterShortageDeaths;
  summary.heatingFuelDeaths = heatingFuelDeaths;
  summary.affordabilityDeaths = affordabilityDeaths;
  summary.prevStarvationDeaths = prevStarvationDeaths;
  summary.prevWaterShortageDeaths = prevWaterShortageDeaths;
  summary.prevAffordabilityDeaths = prevAffordabilityDeaths;
  summary.prevHeatingFuelDeaths = prevHeatingFuelDeaths;
  const nextCityPop = Math.max(500, city.pop + births - deaths);
  applyCityPopDelta(city, nextCityPop - city.pop);
  // Pre-compute class labor demand so mobility and wage dynamics react to this turn's market.
  const preClassNeed: Record<SocialClassKey, number> = { workers: 0, specialists: 0, elites: 0 };
  for (const a of cityAssets) {
    const wNeed = neededWorkers.get(a.id) ?? 0;
    const mix = getSectorStaffingMix(a.sector);
    for (const ck of activeClassKeys) {
      preClassNeed[ck] += wNeed * mix[ck];
    }
  }
  const openJobsByClass: Record<SocialClassKey, number> = {
    workers: 0,
    specialists: 0,
    elites: 0,
  };
  // Actual class employment derived from the same workforce allocation used for
  // subsistenceCovered and asset labor ratios. This keeps labor signals and
  // subsistence coverage on one agreed calculation.
  const classEmployedByAllocation: Record<SocialClassKey, number> = {
    workers: 0,
    specialists: 0,
    elites: 0,
  };
  for (const a of cityAssets) {
    const wAlloc = allocatedWorkers.get(a.id) ?? 0;
    if (wAlloc <= 0) continue;
    const mix = getSectorStaffingMix(a.sector);
    for (const ck of activeClassKeys) {
      classEmployedByAllocation[ck] += wAlloc * mix[ck];
    }
  }
  for (const ck of activeClassKeys) {
    classEmployedByAllocation[ck] = Math.round(classEmployedByAllocation[ck]);
  }
  const classSignals: Partial<
    Record<SocialClassKey, { needed: number; employed: number; activePop: number; unemployed: number; subsistenceCovered?: number }>
  > = {};
  // Keep the single pre-consumption subsistence capacity snapshot so market consumption,
  // rations, mandatory baskets and labor/wage signals all observe the same value.
  const syncClassLaborSignals = () => {
    for (const ck of activeClassKeys) {
      const cls = cityClasses[ck];
      if (!cls) continue;
      const activePop = Math.max(0, Math.round(cls.pop * WORKFORCE_PARTICIPATION));
      const needed = Math.max(0, Math.round(preClassNeed[ck]));
      const employed = Math.min(activePop, Math.max(0, Math.round(classEmployedByAllocation[ck] ?? 0)));
      cls.employed = employed;
      cls.unemployed = Math.max(0, activePop - employed);
      openJobsByClass[ck] = Math.max(0, needed - employed);
      const effectiveSubCovered =
        ck === 'workers' ? Math.min(cls.unemployed, subsistenceCovered) : undefined;
      classSignals[ck] = {
        needed,
        employed,
        activePop,
        unemployed: cls.unemployed,
        ...(ck === 'workers' ? { subsistenceCovered: effectiveSubCovered } : {}),
      };
    }
  };
  syncClassLaborSignals();
  // Step class wages BEFORE mobility so transitions react to the newly updated rates.
  stepCityWageRates(city, classSignals);
  const workersUnempForLog = classSignals.workers?.unemployed ?? cityClasses.workers?.unemployed ?? 0;
  summary.subsistenceCapacity = city.subsistenceCapacity;
  summary.subsistenceWageCents = city.subsistenceWageCents ?? computeSubsistenceWageCents(city, workersUnempForLog);
  summary.workerWageFloorCents = city.workerWageFloorCents ?? getWorkerMarketWageFloorCents(city, workersUnempForLog);
  if (activeClassKeys.length > 0) runCityClassMobility(state, city, openJobsByClass, civTier, ledger);
  // Re-sync class employment against post-mobility class sizes.
  syncClassLaborSignals();
  const plantHeatSuppliedTotal = [...heatingPlants, ...heatRecyclers].reduce(
    (sum, a) => sum + (assetHeatSupplied.get(a.id) ?? 0),
    0
  );
  city.lastHeatingNeed = Number(marketHeatNeed.toFixed(2));
  city.lastHeatingSupplied = Number(Math.max(0, marketHeatNeed - remHeat).toFixed(2));
  city.lastHeatingFromPlant = Number(plantHeatSuppliedTotal.toFixed(2));
  city.lastHeatingSatisfied = Number(marketHeatingSat.toFixed(3));

  // Update privateConfidence dynamically from policy, profitability, and subsidies
  let confDelta = 0;
  if (!anyLossDownsized && summary.totalDividendsCents > 0) confDelta += 2;
  if (anyLossDownsized) confDelta -= 4;
  if (!isNeutral) {
    if (taxRatePct >= 20) confDelta -= 2;
    else if (taxRatePct <= 5) confDelta += 1;
    if (summary.subsidyCents > 0) confDelta += 2;
  }
  city.privateEco.privateConfidence = Math.max(
    10,
    Math.min(100, Math.round((city.privateEco.privateConfidence ?? 65) + confDelta))
  );

  // Persist unsold cottage output as fresh workers claim for subsequent turns.
  {
    const cottageFreshId = `${COTTAGE_FRESH_ASSET_PREFIX}${city.id}`;
    const unsoldCottageUnits = Math.min(
      getFreshClaimUnits(freshOutput, 'goods', cottageFreshId, 'workers'),
      getWarehouseQty(city, 'goods', 'workers')
    );
    city.cottageGoodsCarryUnits = unsoldCottageUnits;
  }

  // --- STEP 6: Unified Need-Equalized Property Investment ---
  const openJobsTotal = Math.max(0, summary.workersNeeded - summary.workersAllocated);
  if (options?.allowAIExpansion !== false) {
    const stateBudgetRef = options?.stateInvestmentBudgetRef;
    const stateWalletRef: WalletRef | null = !isNeutral ? { kind: 'state', faction: city.owner } : null;
    const stateBalanceBefore = stateBudgetRef && stateWalletRef
      ? getWalletBalanceCents(state, stateWalletRef)
      : 0;
    const investResult = runInStage('private_ai', () => runCatalogEconomyPolicy(state, city, {
      ledger,
      allowStateInvestment: Boolean(options?.allowStateInvestment && !isNeutral),
      stateInvestMaxBudgetCents: stateBudgetRef ? Math.max(0, Math.trunc(stateBudgetRef.remainingCents)) : undefined,
      openJobsTotal,
      summary,
      logisticsSnapshot: options?.logistics,
      ownerLossCallShortfallCents,
      freshOutput,
      civTier,
      earlySteelChainReserveUnits: earlySteelChainReserveRemaining,
      earlyCgfReserveUnits: earlyCgfReserveRemaining,
      intentObserver: options?.intentObserver,
      suppressJournal: options?.suppressJournal,
      startupBootstrap: options?.startupBootstrap,
      blockedPrivateInvestClasses: activeClassKeys.filter((ck) => classBaseUnaffordable[ck]),
    }));
    if (stateBudgetRef && stateWalletRef) {
      const spent = Math.max(0, stateBalanceBefore - getWalletBalanceCents(state, stateWalletRef));
      stateBudgetRef.remainingCents = Math.max(0, stateBudgetRef.remainingCents - spent);
    }
    summary.totalInvestmentsCents = investResult.investedCents;
    summary.assetsExpanded = investResult.expandedCount;
    summary.assetsOpened = investResult.openedCount;
  } else {
    // Even when AI expansion is disabled, still return unspent buffers that stay idle
    // past the timeout so credits do not remain locked in assetBuffer wallets forever.
    runInStage('private_ai', () => {
      for (const a of cityAssets) {
        const bufferCents = Math.max(0, Math.trunc(a.investmentBufferCents ?? 0));
        if (bufferCents <= 0) {
          if (a.bufferIdleTurns) a.bufferIdleTurns = 0;
          continue;
        }
        const hasActiveExpansionPlan =
          (state.assetConstructions ?? []).some(
            (c) => c.kind === 'expand' && c.assetId === a.id && c.status === 'active'
          ) ||
          (state.pendingAssetOrders ?? []).some((o) => o.kind === 'expand' && o.assetId === a.id);
        if (hasActiveExpansionPlan) {
          a.bufferIdleTurns = 0;
          continue;
        }
        const nextIdleTurns = Math.max(0, Math.trunc(a.bufferIdleTurns ?? 0)) + 1;
        a.bufferIdleTurns = nextIdleTurns;
        if (nextIdleTurns >= INVEST_BUFFER_IDLE_TIMEOUT_TURNS) {
          returnInvestmentBufferCents(
            state,
            city,
            a,
            bufferCents,
            'return_buffer_timeout',
            ledger,
            `idle_timeout=${nextIdleTurns}t`
          );
          a.bufferIdleTurns = 0;
        }
      }
    });
  }

  // After real investment runs, return stagnant excess investPool liquidity back to
  // its owning class wallet (zero-drift dividend) so elites' capital cannot hoard
  // several times citizens' liquidity while households run insolvent with full stocks.
  if (options?.allowAIExpansion !== false) {
    const citizensWalletPostAi = activeClassKeys.reduce(
      (sum, k) => sum + Math.max(0, Math.trunc(cityClasses[k]?.walletCents ?? 0)),
      0
    );
    const anyClassInsolvent = activeClassKeys.some((k) => {
      const c = cityClasses[k];
      return Boolean(c && c.pop > 0 && (c.walletCents ?? 0) < (classBaseEstimateCents[k] ?? 0));
    });
    const payoutFrac = anyClassInsolvent ? 0.25 : 0.15;
    for (const ck of activeClassKeys) {
      const cls = cityClasses[ck];
      if (!cls || cls.pop <= 0) continue;
      const poolBal = Math.max(0, Math.trunc(cls.investPoolCents ?? 0));
      if (poolBal <= 0) continue;
      const committedCredits = (state.assetConstructions ?? []).reduce((sum, c) => {
        if (
          c.cityId !== city.id ||
          c.origin !== 'private_ai' ||
          c.status !== 'active' ||
          c.owner !== ck
        ) {
          return sum;
        }
        return sum + Math.max(0, Math.trunc(c.totalCreditsCents) - Math.trunc(c.paidCreditsCents));
      }, 0);
      const effectivePoolCap = getClassInvestPoolCapCents(ck, citizensWalletPostAi) + committedCredits;
      if (poolBal <= effectivePoolCap) continue;
      const excess = poolBal - effectivePoolCap;
      const payoutAsk = Math.max(1, Math.floor(excess * payoutFrac));
      const paid = transfer(
        state,
        { kind: 'investPool', cityId: city.id, classKey: ck },
        classWalletRef(ck),
        payoutAsk,
        `pool_dividend:${ck}`,
        { capToAvailable: true, ledger }
      );
      if (paid > 0) {
        cls.lastDividendsCents += paid;
      }
    }
  }

  // Apply auto-resume decisions strictly after settlement AND after the AI planner/policy.
  // A paused asset still skips this turn's costs, funding and output, and the policy planner
  // never sees a just-resumed asset carrying stale previous-turn loss telemetry (which would
  // re-pause it immediately and reset autoResumeReadyTurns back to 0 in a 0 <-> 1 ping-pong).
  for (const id of pendingAutoResumeAssetIds) {
    if (closedSet.has(id)) continue;
    const a = (state.assets ?? []).find((candidate) => candidate.id === id);
    if (!a || a.units <= 0 || !a.paused || !a.autoPaused) continue;
    applyAutoResumeState(state, a);
  }
  // Clear allocations only for paused assets that did NOT operate/pay this turn.
  for (const a of state.assets ?? []) {
    if (
      a.cityId === city.id &&
      isAssetPausedForTurn(a) &&
      !operatedThisTurnAssetIds.has(a.id)
    ) {
      clearInactiveAssetAllocations(a, true);
    }
  }

  // Advance player staged orders for this city after wages, maintenance, and AI economy (unless deferred to faction FIFO pass).
  if (!options?.deferPlayerConstructions && !isNeutral) {
    advancePlayerAssetConstructions(state, city.owner, { cityId: city.id, ledger, summary });
  }

  if (options?.allowAIExpansion !== false) {
    updateCityOpenBlockReasons(state, city, {
      allowStateInvestment: Boolean(options?.allowStateInvestment && !isNeutral),
    });
  }

  // --- STEP 7: Soft-Step Dynamic Market Price Update & authoritative marketStats ---
  if (!city.marketStats) city.marketStats = {};
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const curCents = getCityMarketPriceCents(city, key);
    const prevPrice = city.marketPrices![key] ?? fromCents(curCents);
    const localProd = summary.produced[key] ?? 0;
    const localCons = summary.consumed[key] ?? 0;
    const localStock = getWarehouseTotal(city, key, 'total');
    const tradableStock = getCityPricingStock(state, city, key);
    const unmetDemand = summary.deficits[key] ?? 0;
    const physicalDeficit =
      pricingPhysicalDeficit[key] !== undefined
        ? pricingPhysicalDeficit[key]!
        : unmetDemand;
    const affordabilityDeficit = pricingAffordabilityDeficit[key] ?? 0;
    const avgCons = city.avgConsumption?.[key] ?? localCons;
    const prevStat = city.marketStats[key];
    const tradeVol =
      (prevStat?.publicBought ?? 0) +
      (prevStat?.publicSold ?? 0) +
      (prevStat?.privateBought ?? 0) +
      (prevStat?.privateSold ?? 0);
    const { nextPriceCents, pressure } = computeNextCityResourcePriceCents({
      resource: key,
      currentPriceCents: curCents,
      localProd,
      localCons,
      localStock: tradableStock,
      avgCons,
      tradeVol,
      unmetDemand,
      physicalDeficit,
      affordabilityDeficit,
    });
    city.marketPricesCents![key] = nextPriceCents;
    city.marketPrices![key] = fromCents(nextPriceCents);
    summary.pressures[key] = pressure;
    city.marketStats[key] = {
      price: fromCents(nextPriceCents),
      prevPrice,
      basePrice: fromCents(getBaseMarketPriceCents(key)),
      localProd: Number(localProd.toFixed(1)),
      localCons: Number(localCons.toFixed(1)),
      localStock: Number(localStock.toFixed(1)),
      publicProd: Number((summary.publicProduced[key] ?? 0).toFixed(2)),
      publicCons: Number((summary.publicConsumed[key] ?? 0).toFixed(2)),
      privateProd: Number((summary.privateProduced[key] ?? 0).toFixed(2)),
      privateCons: Number((summary.privateConsumed[key] ?? 0).toFixed(2)),
      pressure,
      publicBought: prevStat?.publicBought ?? 0,
      publicSold: prevStat?.publicSold ?? 0,
      publicCredits: prevStat?.publicCredits ?? 0,
      privateBought: prevStat?.privateBought ?? 0,
      privateSold: prevStat?.privateSold ?? 0,
      privateCredits: prevStat?.privateCredits ?? 0,
    };
    const hist = city.marketPriceHistory![key] ?? [];
    hist.push(fromCents(nextPriceCents));
    city.marketPriceHistory![key] =
      hist.length > PRICE_HISTORY_LIMIT ? hist.slice(hist.length - PRICE_HISTORY_LIMIT) : hist;
    if (!city.avgConsumption) city.avgConsumption = {};
    city.avgConsumption[key] = Number((avgCons * 0.7 + localCons * 0.3).toFixed(1));
  }

  // --- STEP 7b: Soft-Step Dynamic Service Price Update (capacity vs demand) ---
  if (!city.serviceStats) city.serviceStats = {};
  const totalHeatCapacity = Array.from(assetHeatCapacity.values()).reduce((s, v) => s + v, 0);
  const totalWarehouseCap = getCityPublicCapacity(state, city) + getCityPrivateCapacity(city);
  const peakWarehouseUsed = getWarehouseMaxEntry(city, 'total');
  const serviceSupplyDemand: Record<ServiceKey, { capacity: number; demand: number }> = {
    energy: { capacity: summary.energyProduced, demand: summary.energyRequired },
    logistics: { capacity: summary.lisGenerated, demand: summary.lisUsed },
    heat: { capacity: totalHeatCapacity, demand: marketHeatNeed },
    housing: { capacity: housingCap, demand: specPop },
    hospital: { capacity: hospCount * 7000, demand: popScale },
    security: {
      capacity: secBreakdown.policeCapacity + secBreakdown.outpostCapacity + secBreakdown.armyCapacity,
      demand: secBreakdown.demand,
    },
    entertainment: { capacity: entCount * 7500, demand: popScale },
    warehouse: {
      capacity: totalWarehouseCap,
      demand: Math.max(peakWarehouseUsed, Math.round((WAREHOUSE_BASE_PUBLIC_CAP + WAREHOUSE_BASE_PRIVATE_CAP) * 0.5)),
    },
    outpost: { capacity: outpostCount, demand: Math.max(0.5, popScale / 25000) },
  };
  for (const sk of SERVICE_KEYS) {
    const curCents = getCityServicePriceCents(city, sk);
    const prevPrice = city.servicePrices![sk] ?? fromCents(curCents);
    const { capacity, demand } = serviceSupplyDemand[sk];
    const { nextPriceCents, pressure } = computeNextCityServicePriceCents({
      service: sk,
      currentPriceCents: curCents,
      capacity,
      demand,
    });
    city.servicePricesCents![sk] = nextPriceCents;
    city.servicePrices![sk] = fromCents(nextPriceCents);
    city.serviceStats[sk] = {
      price: fromCents(nextPriceCents),
      prevPrice,
      basePrice: fromCents(getBaseServicePriceCents(sk)),
      capacity: Number(capacity.toFixed(1)),
      demand: Number(demand.toFixed(1)),
      pressure,
    };
    const hist = city.servicePriceHistory![sk] ?? [];
    hist.push(fromCents(nextPriceCents));
    city.servicePriceHistory![sk] =
      hist.length > PRICE_HISTORY_LIMIT ? hist.slice(hist.length - PRICE_HISTORY_LIMIT) : hist;
  }

  const sortBreakdownBucket = (bucket: Partial<Record<PhysicalResourceKey, ResourceBreakdownItem[]>>) => {
    for (const rk of Object.keys(bucket) as PhysicalResourceKey[]) {
      const list = bucket[rk];
      if (!list) continue;
      bucket[rk] = list
        .filter((item) => item.amount > 0.005)
        .map((item) => ({ ...item, amount: Number(item.amount.toFixed(2)) }))
        .sort((a, b) => b.amount - a.amount);
    }
  };
  sortBreakdownBucket(flowBreakdowns.publicSources);
  sortBreakdownBucket(flowBreakdowns.publicSinks);
  sortBreakdownBucket(flowBreakdowns.privateSources);
  sortBreakdownBucket(flowBreakdowns.privateSinks);
  city.lastResourceFlowBreakdowns = flowBreakdowns;

  // Sync employment counters directly from active, non-paused PropertyAssets of this city
  let sumPubWorkers = 0;
  let sumPrivWorkers = 0;
  let sumPubJobsNeed = 0;
  let sumPrivJobsNeed = 0;
  for (const a of cityAssets) {
    const wAlloc = allocatedWorkers.get(a.id) ?? 0;
    const wNeed = neededWorkers.get(a.id) ?? 0;
    const stateFrac = getAssetStateShare(a);
    const pubW = allocatedPubByAsset.get(a.id) ?? Math.round(wAlloc * stateFrac);
    const privW = allocatedPrivByAsset.get(a.id) ?? Math.max(0, wAlloc - pubW);
    const pubN = Math.round(wNeed * stateFrac);
    const privN = wNeed - pubN;
    sumPubWorkers += pubW;
    sumPrivWorkers += privW;
    sumPubJobsNeed += pubN;
    sumPrivJobsNeed += privN;
  }
  const totalAllocatedWorkers = sumPubWorkers + sumPrivWorkers;
  const totalNeededWorkers = sumPubJobsNeed + sumPrivJobsNeed;
  summary.publicWorkers = sumPubWorkers;
  summary.privateWorkers = sumPrivWorkers;
  summary.publicJobsNeeded = sumPubJobsNeed;
  summary.privateJobsNeeded = sumPrivJobsNeed;
  summary.unemployed = Math.max(0, summary.workersAvailable - totalAllocatedWorkers);
  summary.openJobs = Math.max(0, totalNeededWorkers - totalAllocatedWorkers);

  city.privateEco.availableWorkers = summary.workersAvailable;
  city.privateEco.publicWorkers = summary.publicWorkers;
  city.privateEco.privateWorkers = summary.privateWorkers;
  city.privateEco.publicJobsNeeded = summary.publicJobsNeeded;
  city.privateEco.privateJobsNeeded = summary.privateJobsNeeded;
  city.privateEco.unemployed = summary.unemployed;
  city.privateEco.openJobs = summary.openJobs;

  // Sync authoritative resource flows & deficits into city.logisticsStats for both factions and neutrals
  const roundMap = (src: Partial<Record<PhysicalResourceKey, number>>) => {
    const out: Partial<Record<PhysicalResourceKey, number>> = {};
    for (const [k, v] of Object.entries(src)) {
      if (v && Math.abs(v) > 1e-6) {
        out[k as PhysicalResourceKey] = Number(v.toFixed(2));
      }
    }
    return out;
  };
  if (!city.logisticsStats) {
    city.logisticsStats = {
      publicUsed: 0,
      publicCap: 0,
      privateUsed: 0,
      privateCap: 0,
      publicProd: {},
      publicCons: {},
      privateProd: {},
      privateCons: {},
      imports: {},
      exports: {},
      inTransitIn: {},
      inTransitOut: {},
      deficits: {},
      unfulfilledOrders: {},
      overflowBlocked: {},
      overflowSold: {},
      orders: [],
    };
  }
  city.logisticsStats.publicProd = roundMap(summary.publicProduced);
  city.logisticsStats.publicCons = roundMap(summary.publicConsumed);
  city.logisticsStats.privateProd = roundMap(summary.privateProduced);
  city.logisticsStats.privateCons = roundMap(summary.privateConsumed);
  city.logisticsStats.deficits = roundMap(summary.deficits);

  // Sync display floats on city.privateEco strictly from integer cents
  syncDisplayCreditsFromCents(state);
  city.privateEco.lastWagesPaidPublic = fromCents(summary.publicWagesCents);
  city.privateEco.lastWagesPaidPrivate = fromCents(summary.privateWagesCents);
  city.privateEco.privateWage = fromCents(getClassWageRateCents(city, 'workers'));
  city.privateEco.lastPublicWorkerWageCents = getPublicClassWageRateCents(city, 'workers');
  city.privateEco.lastPublicSpecialistWageCents = getPublicClassWageRateCents(city, 'specialists');
  city.privateEco.lastStateWageTopupCents = summary.stateWageTopupCents;
  city.privateEco.lastStateWageSavingsCents = summary.stateWageSavingsCents;
  city.privateEco.lastWageSwitchedWorkers = summary.wageSwitchedWorkers;
  city.privateEco.lastWageSwitchedDirection = summary.wageSwitchedDirection;
  city.privateEco.lastWageSwitchCapWorkers = summary.wageSwitchCapWorkers;
  city.privateEco.lastPrivateRevenue = fromCents(summary.totalRevenueCents);
  city.privateEco.privateBuildingsCount = state.assets.filter(
    (a) => a.cityId === city.id && a.units > 0 && privateEquityCents(a.equityCents) > 0
  ).length;

  const treasuryObligationDueCents = obligationDueCents.state;
  const treasuryObligationPaidCents = obligationPaidCents.state;
  const privateObligationDueCents =
    obligationDueCents.workers + obligationDueCents.specialists + obligationDueCents.elites;
  const privateObligationPaidCents =
    obligationPaidCents.workers + obligationPaidCents.specialists + obligationPaidCents.elites;
  summary.treasuryObligationDueCents = treasuryObligationDueCents;
  summary.treasuryObligationPaidCents = treasuryObligationPaidCents;
  summary.privateObligationDueCents = privateObligationDueCents;
  summary.privateObligationPaidCents = privateObligationPaidCents;
  summary.treasuryShortfallCents = Math.max(0, treasuryObligationDueCents - treasuryObligationPaidCents);
  summary.privatePoolShortfallCents = Math.max(0, privateObligationDueCents - privateObligationPaidCents);
  summary.citizenClampLossCents = 0;

  const moneyAfter = isNeutral ? sumCityMoneyCents(state, city.id) : sumAllMoneyCents(state);
  // Salvaged ruins credits and (for neutral single-city test) village counterparty transfers are tracked explicitly.
  summary.driftCents =
    moneyAfter -
    moneyBefore -
    summary.salvagedCreditsCents -
    (isNeutral ? villageNetInflowCents : 0);
  city.lastStateRetailRevenueCents = stateRetailRevenueCents;
  // Roll this turn's construction/upgrade steel consumption into the recent-turn average window.
  {
    const steelUsedThisTurn = Math.max(0, city.steelBuildConsumptionThisTurn ?? 0);
    const history = city.steelBuildConsumptionHistory ?? [];
    history.push(Number(steelUsedThisTurn.toFixed(3)));
    city.steelBuildConsumptionHistory = history.slice(-STEEL_BUILD_DEMAND_HISTORY_TURNS);
    city.steelBuildConsumptionThisTurn = 0;
  }
  return summary;
}

/** Per-city stockpile target for a physical resource (used to spot overproduction). */
function getCityResourceStockTarget(
  state: GameState,
  city: City,
  resource: PhysicalResourceKey
): number {
  const civTier = city.civTier ?? computeAssetCityCivTier(state, city);
  const tMeta = CIV_TIER_META[civTier];
  const { marketPop, marketPopK } = getCityMarketPopulation(state, city);
  const heatBal = computeCityHeatBalance(state, city, { marketPop, civTier });
  const foodNeed = marketPopK * 2.0;
  const waterNeed = marketPopK * 1.0;
  const fuelNeed = marketPopK * tMeta.fuelPer1k;
  const targets: Partial<Record<PhysicalResourceKey, number>> = {
    food: Math.max(100, foodNeed * 10),
    water: Math.max(100, waterNeed * 10),
    coal: Math.max(100, heatBal.coalNeed * 10),
    fuel: Math.max(100, fuelNeed * 10),
    oil: 150,
    iron: 150,
    steel: 150,
    goods: Math.max(80, marketPopK * 4),
    rare: 100,
    uranium: 75,
    hitech: 50,
    ammo: 100,
  };
  return targets[resource] ?? Math.max(100, marketPopK * 5);
}

function getAssetOutputResource(asset: PropertyAsset): PhysicalResourceKey | null {
  if (asset.sector === 'deep_extractor' && asset.resource) return asset.resource;
  return SECTOR_DEFS[asset.sector].outputResource;
}

function getCityResourceTurnsCover(
  state: GameState,
  city: City,
  resource: PhysicalResourceKey
): number {
  const stock = getCityTradableStock(state, city, resource);
  const civTier = city.civTier ?? computeAssetCityCivTier(state, city);
  const tMeta = CIV_TIER_META[civTier];
  const { marketPop, marketPopK, subsistenceCovered } = getCityMarketPopulation(state, city);
  let popBase = 0;
  if (resource === 'food') popBase = marketPopK * 2.0;
  else if (resource === 'water') popBase = marketPopK * 1.0;
  else if (resource === 'fuel') popBase = marketPopK * tMeta.fuelPer1k;
  else if (resource === 'goods') {
    const wK = Math.max(0, (city.classes?.workers?.pop ?? city.pop) - subsistenceCovered) / 1000;
    const sK = (city.classes?.specialists?.pop ?? 0) / 1000;
    const eK = (city.classes?.elites?.pop ?? 0) / 1000;
    popBase =
      wK * CLASS_BASKET_MULT.workers.goodsPer1k +
      sK * CLASS_BASKET_MULT.specialists.goodsPer1k +
      eK * CLASS_BASKET_MULT.elites.goodsPer1k;
  } else if (resource === 'coal') {
    popBase = computeCityHeatBalance(state, city, { marketPop, civTier }).coalNeed;
  }
  const prevCons = city.marketStats?.[resource]?.localCons ?? 0;
  const avgCons = city.avgConsumption?.[resource] ?? 0;
  const demand = Math.max(popBase, prevCons, avgCons);
  if (demand <= 0.01) return stock > 0.01 ? Infinity : 0;
  return stock / demand;
}

function isResourceStrongSurplus(
  state: GameState,
  city: City,
  resource: PhysicalResourceKey
): boolean {
  const baseCents = Math.max(1, getBaseMarketPriceCents(resource));
  const curCents = getCityMarketPriceCents(city, resource);
  if (curCents > 0 && curCents < baseCents * 0.8) return true;
  const cover = getCityResourceTurnsCover(state, city, resource);
  if (cover > 15) return true;
  const stock = getWarehouseTotal(city, resource, 'total');
  const target = getCityResourceStockTarget(state, city, resource);
  return target > 0 && stock > target * OVERPRODUCTION_STOCK_TARGET_MULT;
}

/** Real stock cover below this many turns counts as genuine demand even at a low current price. */
const FROZEN_GATE_MIN_REAL_COVER_TURNS = 15;

function getProjectOutputResource(
  sector: AssetSector,
  resource?: RawResourceType
): PhysicalResourceKey | null {
  if (sector === 'deep_extractor') return (resource as PhysicalResourceKey | undefined) ?? null;
  return SECTOR_DEFS[sector].outputResource;
}

/**
 * True when `resource` itself has a recorded deficit among working consumers
 * (e.g. a running steel_mill lacking iron), not merely because some consumer's
 * aggregate input ratio is low due to another missing input, cash shortage or
 * weak demand.
 */
function hasActiveConsumerDeficitForResource(
  city: City,
  resource: PhysicalResourceKey,
  summary?: Pick<CityTurnSummary, 'deficits' | 'produced' | 'consumed'>
): boolean {
  if ((summary?.deficits?.[resource] ?? 0) > 0.05) return true;
  if ((city.logisticsStats?.deficits?.[resource] ?? 0) > 0.05) return true;
  return false;
}

function getCityResourceDemandEstimate(
  state: GameState,
  city: City,
  resource: PhysicalResourceKey,
  summary?: Pick<CityTurnSummary, 'deficits' | 'produced' | 'consumed'>
): { demand: number; hasRecordedDeficit: boolean } {
  const civTier = city.civTier ?? computeAssetCityCivTier(state, city);
  const tMeta = CIV_TIER_META[civTier];
  const { marketPop, marketPopK, subsistenceCovered } = getCityMarketPopulation(state, city);
  let popBase = 0;
  if (resource === 'food') popBase = marketPopK * 2.0;
  else if (resource === 'water') popBase = marketPopK * 1.0;
  else if (resource === 'fuel') popBase = marketPopK * tMeta.fuelPer1k;
  else if (resource === 'goods') {
    const wK = Math.max(0, (city.classes?.workers?.pop ?? city.pop) - subsistenceCovered) / 1000;
    const sK = (city.classes?.specialists?.pop ?? 0) / 1000;
    const eK = (city.classes?.elites?.pop ?? 0) / 1000;
    popBase =
      wK * CLASS_BASKET_MULT.workers.goodsPer1k +
      sK * CLASS_BASKET_MULT.specialists.goodsPer1k +
      eK * CLASS_BASKET_MULT.elites.goodsPer1k;
  } else if (resource === 'coal') {
    popBase = computeCityHeatBalance(state, city, { marketPop, civTier }).coalNeed;
  }
  const prevCons = city.marketStats?.[resource]?.localCons ?? 0;
  const avgCons = city.avgConsumption?.[resource] ?? 0;
  const curCons = summary?.consumed?.[resource] ?? 0;
  const curProd = summary?.produced?.[resource] ?? 0;
  const curDeficit = summary?.deficits?.[resource] ?? 0;
  const logiDeficit = city.logisticsStats?.deficits?.[resource] ?? 0;
  let constructionDemand = 0;
  if (resource === 'hitech') {
    for (const c of state.assetConstructions ?? []) {
      if (c.cityId !== city.id || c.sector === 'hitech_fab') continue;
      if (c.status === 'cancelled' as never) continue;
      const remUnits = Math.max(0, (c.requiredHitechUnits ?? 0) - (c.consumedHitechUnits ?? 0));
      constructionDemand += fromStockUnits(remUnits);
    }
  }
  const demand = Math.max(popBase, prevCons, avgCons, curCons, curProd + curDeficit, constructionDemand);
  const hasRecordedDeficit = curDeficit > 0.05 || logiDeficit > 0.05;
  return { demand, hasRecordedDeficit };
}

/**
 * Strong overproduction judged by combined public + private warehouse stock,
 * current market price, turns of cover and the per-resource stock target.
 */
export function isResourceInStrongOverproduction(
  state: GameState,
  city: City,
  resource: PhysicalResourceKey,
  opts?: { totalStock?: number; demand?: number }
): boolean {
  const baseCents = Math.max(1, getBaseMarketPriceCents(resource));
  const curCents = getCityMarketPriceCents(city, resource);
  if (curCents > 0 && curCents < baseCents * 0.8) return true;
  const totalStock = opts?.totalStock ?? getWarehouseTotal(city, resource, 'total');
  const demand = opts?.demand ?? getCityResourceDemandEstimate(state, city, resource).demand;
  const cover =
    demand > 0.01
      ? totalStock / demand
      : totalStock > 0.01
        ? Number.POSITIVE_INFINITY
        : 0;
  if (cover > FROZEN_GATE_MIN_REAL_COVER_TURNS) return true;
  const target = getCityResourceStockTarget(state, city, resource);
  return target > 0 && totalStock > target * OVERPRODUCTION_STOCK_TARGET_MULT;
}

function hasRealResourceDemand(
  state: GameState,
  city: City,
  resource: PhysicalResourceKey,
  summary?: Pick<CityTurnSummary, 'deficits' | 'produced' | 'consumed'>
): boolean {
  const { demand, hasRecordedDeficit } = getCityResourceDemandEstimate(state, city, resource, summary);
  if (hasRecordedDeficit) return true;
  if (demand <= 0.01) return false;
  const cover = getCityResourceTurnsCover(state, city, resource);
  return Number.isFinite(cover) && cover < FROZEN_GATE_MIN_REAL_COVER_TURNS;
}

/**
 * Single source of truth for the `frozen_unprofitable` condition across staged
 * construction starts, freezes and resumes.
 *
 * Chain-deadlock exception: a currently low price does not block opening a new
 * production project whose output has genuine demand (stock cover < 15 turns or
 * an active shortage among working consumers such as a steel_mill lacking iron).
 * It applies only to new opens and never bypasses freezing an unprofitable expand.
 */
export function isProjectFrozenUnprofitable(
  state: GameState,
  city: City,
  project: {
    kind: AssetConstructionKind;
    sector: AssetSector;
    hexId?: string | null;
    assetId?: string;
    resource?: RawResourceType;
  },
  opts?: {
    summary?: Pick<CityTurnSummary, 'deficits' | 'produced' | 'consumed'>;
    targetAsset?: PropertyAsset | null;
  }
): boolean {
  const targetAsset =
    project.kind === 'expand'
      ? opts?.targetAsset ??
        (project.assetId
          ? (state.assets ?? []).find((a) => a.id === project.assetId && a.units > 0) ?? null
          : null)
      : null;
  if (project.kind === 'expand' && targetAsset) {
    if ((targetAsset.lossStreak ?? 0) > 0) return true;
    if (
      (targetAsset.lastOperatingCostCents ?? 0) > 0 &&
      isAssetOperatingLoss(targetAsset.lastRevenueCents ?? 0, targetAsset.lastOperatingCostCents ?? 0)
    ) {
      return true;
    }
  }
  if (
    project.kind === 'open' &&
    project.sector === 'charcoal_kiln' &&
    shouldBlockNewCharcoalKilnOpen(state, city, opts?.summary)
  ) {
    return true;
  }
  if (
    project.kind === 'open' &&
    CHAINED_PRODUCTION_SECTORS.has(project.sector) &&
    !checkChainedProductionPreflight(state, city, project.sector, {
      summary: opts?.summary,
      forState: false,
    }).ok
  ) {
    return true;
  }
  if (project.kind === 'open' && isPowerPlantSector(project.sector)) return false;
  const tile = SECTOR_DEFS[project.sector].isUrban
    ? null
    : getTileByHexId(state, project.hexId ?? null) ?? null;
  const preview = computeCityPropertyPreview(state, city, project.sector, tile, targetAsset);
  if (preview.expectedNetPerUnitCents > 0) return false;
  const outRes = getProjectOutputResource(project.sector, project.resource);
  if (
    project.kind === 'open' &&
    outRes &&
    hasRealResourceDemand(state, city, outRes, opts?.summary)
  ) {
    return false;
  }
  return true;
}

function getAssetStrongSurplusResources(
  state: GameState,
  asset: PropertyAsset,
  city?: City
): PhysicalResourceKey[] {
  const outRes = getAssetOutputResource(asset);
  if (outRes) return [outRes];
  if (asset.sector === 'recycler') {
    const tile =
      getTileByHexId(state, asset.hexId) ??
      (city ? getTileByHexId(state, hexKey(city.x, city.y)) : null);
    const ruins = tile?.ruins;
    if (!ruins || getRuinsRemaining(tile) <= 1e-6) return [];
    const list: PhysicalResourceKey[] = [];
    if ((ruins.steel ?? 0) > 0) list.push('steel');
    if ((ruins.iron ?? 0) > 0) list.push('iron');
    if ((ruins.fuel ?? 0) > 0) list.push('fuel');
    if ((ruins.rare ?? 0) > 0) list.push('rare');
    if ((ruins.water ?? 0) > 0) list.push('water');
    if ((ruins.food ?? 0) > 0) list.push('food');
    if ((ruins.hitech ?? 0) > 0) list.push('hitech');
    return list;
  }
  return [];
}

function isAssetInStrongSurplus(state: GameState, city: City, asset: PropertyAsset): boolean {
  const resources = getAssetStrongSurplusResources(state, asset, city);
  if (resources.length === 0) return false;
  return resources.some((rk) => isResourceStrongSurplus(state, city, rk));
}

function isAssetOverproducing(state: GameState, city: City, asset: PropertyAsset): boolean {
  const outRes = getAssetOutputResource(asset);
  if (!outRes) return isAssetInStrongSurplus(state, city, asset);
  if (getCityResourceTurnsCover(state, city, outRes) > 15) return true;
  const stock = getWarehouseTotal(city, outRes, 'total');
  const target = getCityResourceStockTarget(state, city, outRes);
  return stock > target * OVERPRODUCTION_STOCK_TARGET_MULT;
}

/** Remaining turns before an asset can be expanded again (0 if ready). */
export function getAssetExpandCooldownRemaining(
  asset: Pick<PropertyAsset, 'lastExpandedTurn'>,
  curTurn: number
): number {
  const last = asset.lastExpandedTurn;
  if (last === undefined || !Number.isFinite(last)) return 0;
  return Math.max(0, Math.trunc(last) + ASSET_EXPAND_COOLDOWN_TURNS - Math.trunc(curTurn));
}

const POWER_PLANT_SECTORS = new Set<AssetSector>([
  'coal_power',
  'wood_power',
  'solar_panel',
  'nuclear_plant',
]);
const isPowerPlantSector = (s: AssetSector): boolean => POWER_PLANT_SECTORS.has(s);
const isFactorySector = (s: AssetSector): boolean =>
  s === 'steel_mill' ||
  s === 'refinery' ||
  s === 'biofuel_plant' ||
  s === 'ammo_plant' ||
  s === 'hitech_fab' ||
  s === 'consumer_goods_factory';

const CHAINED_PRODUCTION_SECTORS = new Set<AssetSector>([
  'hitech_fab',
  'refinery',
  'biofuel_plant',
  'ammo_plant',
]);

/**
 * Preflight check for chained manufacturing factories (excluding steel_mill, which uses
 * its dedicated steel-chain gate, and consumer_goods_factory, which has its own rules).
 * Verifies real availability of required input resources and current/expected demand in the city
 * before launching construction or collecting co-investor capital.
 */
export function checkChainedProductionPreflight(
  state: GameState,
  city: City,
  sector: AssetSector,
  opts?: {
    summary?: Pick<CityTurnSummary, 'deficits' | 'produced' | 'consumed'>;
    forState?: boolean;
  }
): { ok: boolean; reason?: string; missingInputs?: PhysicalResourceKey[] } {
  if (!CHAINED_PRODUCTION_SECTORS.has(sector)) return { ok: true };
  const def = SECTOR_DEFS[sector];
  const forState = Boolean(opts?.forState);
  const summary = opts?.summary;

  const missingInputs: PhysicalResourceKey[] = [];
  for (const [rkRaw, perUnit] of Object.entries(def.inputsPerUnit)) {
    if (!perUnit || perUnit <= 0) continue;
    const rk = rkRaw as PhysicalResourceKey;
    const availStock = forState
      ? getWarehouseTotal(city, rk, 'total')
      : getCityTradableStock(state, city, rk);
    const hasLiveProducer =
      (summary?.produced?.[rk] ?? 0) > 0.05 ||
      (state.assets ?? []).some(
        (a) =>
          a.cityId === city.id &&
          a.units > 0 &&
          !a.paused &&
          !a.autoPaused &&
          getAssetOutputResource(a) === rk &&
          (a.lastOutput === undefined || a.lastOutput > 0.05)
      );
    if (availStock + 1e-6 < perUnit && !hasLiveProducer) {
      missingInputs.push(rk);
    }
  }
  if (missingInputs.length > 0) {
    return {
      ok: false,
      reason: `missing_inputs:${missingInputs.join(',')}`,
      missingInputs,
    };
  }

  const outRes = def.outputResource;
  if (outRes) {
    const { demand, hasRecordedDeficit } = getCityResourceDemandEstimate(state, city, outRes, summary);
    const hasPositiveDemand = demand > 0.01 || hasRecordedDeficit;
    if (!hasPositiveDemand) {
      return { ok: false, reason: `no_demand:${outRes}` };
    }
    const baseCents = Math.max(1, getBaseMarketPriceCents(outRes));
    const curCents = getCityMarketPriceCents(city, outRes);
    const priceRatio = curCents / baseCents;
    const cover = getCityResourceTurnsCover(state, city, outRes);
    if (
      !hasRecordedDeficit &&
      Number.isFinite(cover) &&
      cover > 15 &&
      priceRatio <= 1.05 &&
      isResourceStrongSurplus(state, city, outRes)
    ) {
      return { ok: false, reason: `surplus:${outRes}` };
    }
  }
  return { ok: true };
}

/** True for the hitech_fab catalog sector (kept out of AI-domain literals). */
export function isHitechFabSector(sector: AssetSector): boolean {
  return sector === 'hitech_fab';
}

/** Hitech stock cover (turns) above which new hitech_fab capacity is deprioritized. */
const HITECH_FAB_STEEL_PRIORITY_MIN_COVER_TURNS = 15;
/** Near-ceiling fraction of PRICE_MAX_MULT treated as an active steel deficit. */
const STEEL_PRIORITY_CEILING_RATIO = 0.95;

/**
 * True when private/state steel is scarce enough to be at the 200% price ceiling
 * while hitech already has a comfortable (>15 turns) stockpile. New hitech_fab
 * orders must not start or consume scarce steel while this holds.
 */
export function isHitechFabBlockedBySteelPriority(
  _state: Pick<GameState, 'assets' | 'autoTradeRules'>,
  city: City,
  _summary?: Pick<CityTurnSummary, 'deficits' | 'produced' | 'consumed'>
): boolean {
  const steelBase = Math.max(1, getBaseMarketPriceCents('steel'));
  const steelPrice = getCityMarketPriceCents(city, 'steel');
  const steelAtCeiling =
    steelPrice >= Math.round(steelBase * PRICE_MAX_MULT * STEEL_PRIORITY_CEILING_RATIO);
  if (!steelAtCeiling) return false;
  const hitechDemand = Math.max(
    city.marketStats?.hitech?.localCons ?? 0,
    city.avgConsumption?.hitech ?? 0
  );
  const hitechStock = Math.max(0, getWarehouseTotal(city, 'hitech', 'total'));
  const hitechCover =
    hitechDemand > 0.01
      ? hitechStock / hitechDemand
      : hitechStock > 0.01
        ? Number.POSITIVE_INFINITY
        : 0;
  return hitechCover > HITECH_FAB_STEEL_PRIORITY_MIN_COVER_TURNS;
}

function recordCitySteelBuildConsumption(
  city: City,
  steelUnits: number,
  sector?: AssetSector
): void {
  if (!Number.isFinite(steelUnits) || steelUnits <= 1e-6) return;
  // Police construction is funded from the security reserve and should not by itself
  // trigger industrial steel chain demand.
  if (sector === 'security_hq') return;
  city.steelBuildConsumptionThisTurn = Number(
    ((city.steelBuildConsumptionThisTurn ?? 0) + steelUnits).toFixed(3)
  );
}

/** Average steel spent on construction/upgrades over recent turns (display units per turn). */
function getCitySteelBuildDemandAvg(city: City): number {
  const history = (city.steelBuildConsumptionHistory ?? []).filter(
    (v) => Number.isFinite(v) && v > 0
  );
  const recent = history.slice(-STEEL_BUILD_DEMAND_HISTORY_TURNS);
  const historyAvg =
    recent.length > 0 ? recent.reduce((sum, v) => sum + v, 0) / recent.length : 0;
  const avgConsumptionSteel = Math.max(0, city.avgConsumption?.steel ?? 0);
  return Math.max(historyAvg, avgConsumptionSteel);
}

/** Sustainable steel inflow from active steel_mill assets only (recycler output is excluded). */
function getCitySteelMillInflow(
  state: GameState,
  city: City,
  assets?: PropertyAsset[]
): number {
  const list = assets ?? (state.assets ?? []).filter((a) => a.cityId === city.id);
  let inflow = 0;
  for (const a of list) {
    if (a.cityId !== city.id || a.sector !== 'steel_mill' || a.units <= 0 || a.paused) continue;
    inflow += Math.max(0, a.lastOutput ?? 0);
  }
  return Number(inflow.toFixed(3));
}

function isSteelRawInDeficit(
  state: GameState,
  city: City,
  resource: 'iron' | 'coal',
  summary?: Pick<CityTurnSummary, 'deficits' | 'produced' | 'consumed'>
): boolean {
  const baseCents = getBaseMarketPriceCents(resource);
  const priceCents = getCityMarketPriceCents(city, resource);
  if (priceCents > baseCents) return true;
  if ((summary?.deficits?.[resource] ?? 0) > 0.05) return true;
  const cover = getCityResourceTurnsCover(state, city, resource);
  if (cover < STEEL_RAW_DEFICIT_TURNS_COVER) return true;
  if (summary) {
    const net = (summary.produced?.[resource] ?? 0) - (summary.consumed?.[resource] ?? 0);
    if (net < -0.05 && cover < 8) return true;
  }
  return false;
}

function isSteelSupplyHealthy(
  state: GameState,
  city: City,
  summary?: Pick<CityTurnSummary, 'deficits' | 'produced' | 'consumed'>
): boolean {
  const millInflow = getCitySteelMillInflow(state, city);
  const demandAvg = getCitySteelBuildDemandAvg(city);
  const sustainableEnough = millInflow > 0.05 && millInflow + STEEL_FLOW_DEFICIT_EPSILON >= demandAvg;
  return (
    sustainableEnough &&
    !isSteelRawInDeficit(state, city, 'iron', summary) &&
    !isSteelRawInDeficit(state, city, 'coal', summary)
  );
}

function isGoodsPriceNearCeiling(city: City): boolean {
  const baseCents = getBaseMarketPriceCents('goods');
  const maxCents = Math.round(baseCents * PRICE_MAX_MULT);
  const curCents = getCityMarketPriceCents(city, 'goods');
  return curCents >= Math.round(maxCents * GOODS_CEILING_PRICE_RATIO);
}

function isSteelMillRawBlocked(
  state: GameState,
  city: City,
  mill: PropertyAsset,
  summary?: Pick<CityTurnSummary, 'deficits' | 'produced' | 'consumed'>
): boolean {
  if ((mill.lastInputRatio ?? 1) < STEEL_MILL_EXPAND_MIN_INPUT_RATIO) return true;
  if ((mill.lossStreak ?? 0) > 0) return true;
  if (isSteelRawInDeficit(state, city, 'iron', summary)) return true;
  if (isSteelRawInDeficit(state, city, 'coal', summary)) return true;
  return false;
}

/** Maximum historically observed payback still treated as a "low payback" expansion signal. */
const LOW_PAYBACK_PRIORITY_MAX_TURNS = 20;

/**
 * Existing profitable asset with a low observed payback (and no active operating loss).
 * Used as a stable investment signal when current price previews are noisy.
 */
function isAssetProfitableWithLowPayback(asset: PropertyAsset): boolean {
  if ((asset.lossStreak ?? 0) > 0) return false;
  const revenue = Math.max(0, asset.lastRevenueCents ?? 0);
  const cost = Math.max(0, asset.lastOperatingCostCents ?? 0);
  if (cost > 0 && isAssetOperatingLoss(revenue, cost)) return false;
  const payback = asset.lastPaybackTurns;
  return (
    payback !== null &&
    payback !== undefined &&
    Number.isFinite(payback) &&
    payback > 0 &&
    payback <= LOW_PAYBACK_PRIORITY_MAX_TURNS
  );
}

/** Existing profitable asset whose output has zero private market stock (real deficit). */
function isProfitableDeficitExpansionAsset(city: City, asset: PropertyAsset): boolean {
  if (asset.units <= 0 || asset.paused || asset.autoPaused) return false;
  if (!isAssetProfitableWithLowPayback(asset)) return false;
  const outRes = getAssetOutputResource(asset);
  if (!outRes) return false;
  const privStock = getWarehouseTotal(city, outRes, 'privateTotal');
  return privStock <= 1e-6;
}

/**
 * A currently profitable consumer-goods factory in a persistent goods deficit /
 * ceiling-price market should not be frozen out by formal filters (zero dividend,
 * stale loss streak, overproduction/cooldown metadata) while its margin is positive.
 */
function isGoodsScarcityProfitOverride(
  state: GameState,
  city: City,
  asset: PropertyAsset
): boolean {
  if (asset.sector !== 'consumer_goods_factory') return false;
  const privateGoodsStock = getWarehouseTotal(city, 'goods', 'privateTotal');
  const goodsScarce =
    isGoodsPriceNearCeiling(city) ||
    getCityResourceTurnsCover(state, city, 'goods') < 3 ||
    city.marketStats?.goods?.pressure === 'deficit' ||
    privateGoodsStock <= 1e-6;
  if (!goodsScarce) return false;
  const revenue = Math.max(0, asset.lastRevenueCents ?? 0);
  const cost = Math.max(0, asset.lastOperatingCostCents ?? 0);
  const profitableByMargin = revenue > 0 && (cost <= 0 || revenue >= cost);
  return profitableByMargin || isAssetProfitableWithLowPayback(asset);
}

function getAssetInvestmentIneligibilityReasons(
  state: GameState,
  city: City,
  asset: PropertyAsset
): string[] {
  const reasons: string[] = [];
  if (isPoliceAsset(asset)) {
    reasons.push('non_commercial_service');
    return reasons;
  }
  if (asset.paused) reasons.push('paused');
  if (asset.units <= 0) reasons.push('no_units');

  const goodsOverride = isGoodsScarcityProfitOverride(state, city, asset);
  const lossStreak = asset.lossStreak ?? 0;
  if (lossStreak >= 3 && !goodsOverride) reasons.push(`loss_streak=${lossStreak}`);

  if (asset.sector === 'steel_mill') {
    const inRatio = asset.lastInputRatio ?? 1;
    if (inRatio < STEEL_MILL_EXPAND_MIN_INPUT_RATIO) {
      reasons.push(`steel_raw_input_ratio=${inRatio.toFixed(2)}<${STEEL_MILL_EXPAND_MIN_INPUT_RATIO}`);
    }
    if (lossStreak > 0) reasons.push(`steel_mill_loss_streak=${lossStreak}`);
    if (isSteelRawInDeficit(state, city, 'iron')) reasons.push('steel_raw_deficit:iron');
    if (isSteelRawInDeficit(state, city, 'coal')) reasons.push('steel_raw_deficit:coal');
  }

  const hardCap = getAssetHardCap(asset);
  if (asset.units >= hardCap) reasons.push(`hard_cap=${asset.units}/${hardCap}`);
  const expandCd = getAssetExpandCooldownRemaining(asset, state.turn ?? 1);
  if (expandCd > 0 && !goodsOverride) reasons.push(`expand_cooldown=${expandCd}t`);
  if (asset.lastDividendCents === 0 && !goodsOverride) reasons.push('zero_dividend');

  const outRes = getAssetOutputResource(asset);
  const steelMillFlowDeficit =
    asset.sector === 'steel_mill' &&
    getCitySteelBuildDemandAvg(city) >
      getCitySteelMillInflow(state, city) + STEEL_FLOW_DEFICIT_EPSILON;
  if (outRes) {
    const cover = getCityResourceTurnsCover(state, city, outRes);
    const stock = getWarehouseTotal(city, outRes, 'total');
    const target = getCityResourceStockTarget(state, city, outRes);
    if (!steelMillFlowDeficit && !goodsOverride) {
      if (cover > 15) {
        const coverLabel = Number.isFinite(cover) ? `${cover.toFixed(1)}t` : 'inf';
        reasons.push(`overproduction_cover:${outRes}=${coverLabel}>15t`);
      }
      if (stock > target * OVERPRODUCTION_STOCK_TARGET_MULT) {
        reasons.push(
          `overproduction_stock:${outRes}=${stock.toFixed(1)}>${(target * OVERPRODUCTION_STOCK_TARGET_MULT).toFixed(1)}`
        );
      }
    }
  }
  for (const surplusRes of getAssetStrongSurplusResources(state, asset, city)) {
    if (steelMillFlowDeficit && surplusRes === 'steel') continue;
    if (goodsOverride) continue;
    if (isResourceStrongSurplus(state, city, surplusRes)) {
      reasons.push(`strong_surplus:${surplusRes}`);
    }
  }

  const cooldownUntil = city.privateSectorCooldownUntil?.[asset.sector] ?? 0;
  if (cooldownUntil > (state.turn ?? 1) && !goodsOverride) reasons.push(`cooldown_until=${cooldownUntil}`);
  return reasons;
}

function isAssetEligibleForInvestment(state: GameState, city: City, asset: PropertyAsset): boolean {
  return getAssetInvestmentIneligibilityReasons(state, city, asset).length === 0;
}

/** Maximum idle investmentBufferCents allowed for an asset: credits + materials for 1-2 next expansions. */
function getAssetInvestmentBufferCapCents(state: GameState, asset: PropertyAsset): number {
  const hardCap = getAssetHardCap(asset);
  if (asset.units >= hardCap) return 0;
  const city = state.cities.find((c) => c.id === asset.cityId);
  const reserveRatio = getReserveRatioForAsset(state, asset);
  const stepCost = unitCostCents(
    asset.sector,
    asset.units,
    reserveRatio,
    city ? getBuilderWageMultiplier(city) * getPlanetBuildCostMult(state) : 1
  );
  const mat = computeAssetMaterialCost(asset.sector, 1, false, asset.units, reserveRatio);
  const matCents = city
    ? mat.steel * getCityMarketPriceCents(city, 'steel') +
      mat.hitech * getCityMarketPriceCents(city, 'hitech')
    : 0;
  const remainingSteps = hardCap - asset.units;
  return Math.max(1, Math.round(stepCost + matCents)) * Math.max(1, Math.min(INVEST_BUFFER_CAP_STEPS, remainingSteps));
}

/** Return idle buffer credits to their actual depositing owners (no credits are created or destroyed). */
export function returnInvestmentBufferCents(
  state: GameState,
  city: City,
  asset: PropertyAsset,
  amountCents: number,
  reasonPrefix: string,
  ledger?: MoneyTransferRecord[],
  diagnosticReason?: string
): number {
  const bufRef = { kind: 'assetBuffer' as const, assetId: asset.id };
  const available = Math.max(0, getWalletBalanceCents(state, bufRef));
  const wanted = Math.min(Math.max(0, Math.trunc(amountCents)), available);
  if (wanted <= 0) return 0;
  const liveOwners = getLiveOwnerKeys(city, { includeState: city.owner >= 0, state });
  const bufByOwner = ensureAssetBufferByOwner(asset, city, liveOwners);
  const split = splitEquityCentsForCity(city, wanted, bufByOwner, liveOwners, {
    excludeState: city.owner < 0,
  });
  let returned = 0;
  let fallbackWallet: WalletRef | null = null;
  let fallbackOwner: OwnerKey | null = null;
  for (const owner of OWNER_STOCK_ORDER) {
    const share = split[owner];
    if (share <= 0) continue;
    const wRef = getOwnerWallet(city, owner);
    if (!wRef) continue;
    if (!fallbackWallet) {
      fallbackWallet = wRef;
      fallbackOwner = owner;
    }
    const transferReason = diagnosticReason
      ? `${reasonPrefix}:${asset.id}:${owner}:${diagnosticReason}`
      : `${reasonPrefix}:${asset.id}:${owner}`;
    const paid = transfer(state, bufRef, wRef, share, transferReason, {
      capToAvailable: true,
      ledger,
    });
    returned += paid;
    unwindAssetBufferRefund(asset, owner, paid);
  }
  const remainder = wanted - returned;
  if (remainder > 0 && fallbackWallet) {
    const fallbackReason = diagnosticReason
      ? `${reasonPrefix}:${asset.id}:fallback:${diagnosticReason}`
      : `${reasonPrefix}:${asset.id}:fallback`;
    const paid = transfer(state, bufRef, fallbackWallet, remainder, fallbackReason, {
      capToAvailable: true,
      ledger,
    });
    returned += paid;
    if (fallbackOwner) unwindAssetBufferRefund(asset, fallbackOwner, paid);
    state.log.push(`${reasonPrefix}: ${asset.id}; остаток буфера ${fromCents(remainder)} направлен в живой кошелёк владельца.`);
  }
  ensureAssetBufferByOwner(asset, city, liveOwners);
  return returned;
}

/**
 * Unified payback-driven investment allocator for state treasury and all 3 social classes.
 * For each investor: opens a new asset (100% own equity), expands an eligible non-static asset,
 * or buys an equity share from another owner. Records funding source on touched assets.
 */
/**
 * Estimate full upkeep cost C (integer cents) for a police asset of `units` units.
 * Uses the same wage/upkeep/energy/input pricing rules as turn simulation.
 */
export function estimatePoliceFullUpkeepCents(
  city: City,
  units: number,
  activeClassKeys: SocialClassKey[]
): number {
  const u = Math.max(0, Math.trunc(units));
  if (u <= 0) return 0;
  const def = SECTOR_DEFS.security_hq;
  const mix = getSectorStaffingMix('security_hq');
  const wNeed = u * def.workersPerUnit;
  let wagesCents = 0;
  for (const ck of activeClassKeys) {
    wagesCents += computeAssetClassWageSplit(city, wNeed, ck, mix[ck], 0).privateDueCents;
  }
  const baseUpkeepCents = Math.round(u * def.upkeepCentsPerUnit);
  let inputsCents = 0;
  for (const [rk, perUnit] of Object.entries(def.inputsPerUnit)) {
    if (!perUnit || perUnit <= 0) continue;
    inputsCents += Math.round(u * perUnit * getCityMarketPriceCents(city, rk as PhysicalResourceKey));
  }
  const energyCents =
    def.energyNeedPerUnit > 0
      ? Math.round(u * def.energyNeedPerUnit * getCityServicePriceCents(city, 'energy'))
      : 0;
  return wagesCents + baseUpkeepCents + inputsCents + energyCents;
}

interface PoliceClassNeed {
  active: boolean;
  relativeDeficit: number;
  costCents: number;
  isOpening: boolean;
  existingPrivate: PropertyAsset | null;
  prevUnits: number;
  neededUnits: number;
}

function getExistingPrivatePoliceAsset(state: GameState, city: City): PropertyAsset | null {
  return (
    state.assets.find(
      (a) =>
        a.cityId === city.id &&
        a.sector === 'security_hq' &&
        a.hexId === null &&
        a.units > 0 &&
        isPrivatePoliceAsset(a)
    ) ?? null
  );
}

function computePoliceClassNeed(
  state: GameState,
  city: City,
  ck: SocialClassKey,
  opts: { civTier: CivTier; extraPoliceUnits?: number }
): PoliceClassNeed | null {
  const cls = city.classes?.[ck];
  if (!cls || cls.pop <= 0) return null;
  const sec = computeCitySecurityBreakdown(state, city, {
    civTierOverride: opts.civTier,
    extraPoliceUnits: opts.extraPoliceUnits ?? 0,
  });
  const targetQ = getSecurityTargetForClass(opts.civTier, ck);
  if (sec.coverage >= targetQ - 1e-9) {
    return {
      active: false,
      relativeDeficit: 0,
      costCents: 1,
      isOpening: false,
      existingPrivate: null,
      prevUnits: 0,
      neededUnits: 0,
    };
  }
  const deficitCap = Math.max(
    0,
    targetQ * sec.demand - (sec.policeCapacity + sec.outpostCapacity + sec.armyCapacity)
  );
  const neededUnits = Math.ceil(deficitCap / POLICE_CAPACITY_PER_UNIT);
  if (neededUnits <= 0) {
    return {
      active: false,
      relativeDeficit: 0,
      costCents: 1,
      isOpening: false,
      existingPrivate: null,
      prevUnits: 0,
      neededUnits: 0,
    };
  }
  const existingPrivate = getExistingPrivatePoliceAsset(state, city);
  const isOpening = !existingPrivate;
  if (!isOpening && existingPrivate) {
    if (getAssetExpandCooldownRemaining(existingPrivate, state.turn ?? 1) > 0) {
      return {
        active: false,
        relativeDeficit: 0,
        costCents: 1,
        isOpening,
        existingPrivate,
        prevUnits: existingPrivate.units,
        neededUnits,
      };
    }
    const roomCap = Math.max(0, getAssetHardCap(existingPrivate) - existingPrivate.units);
    if (roomCap <= 0) {
      return {
        active: false,
        relativeDeficit: 0,
        costCents: 1,
        isOpening,
        existingPrivate,
        prevUnits: existingPrivate.units,
        neededUnits,
      };
    }
  }
  const prevUnits = isOpening ? 0 : existingPrivate!.units;
  const wageMult = getBuilderWageMultiplier(city) * getPlanetBuildCostMult(state);
  const creditsCost = expansionRangeCostCents('security_hq', prevUnits, 1, 1, wageMult);
  const mat = computeAssetMaterialCost('security_hq', 1, isOpening, prevUnits, 1);
  const costCents = Math.max(
    1,
    creditsCost +
      mat.steel * getCityMarketPriceCents(city, 'steel') +
      mat.hitech * getCityMarketPriceCents(city, 'hitech')
  );
  const relativeDeficit =
    targetQ > 0 ? Math.max(0, (targetQ - sec.rawCoverage) / targetQ) : 0;
  return {
    active: relativeDeficit > 1e-6,
    relativeDeficit,
    costCents,
    isOpening,
    existingPrivate,
    prevUnits,
    neededUnits,
  };
}

export interface PoliceAttemptResult {
  attempted: boolean;
  investedCents: number;
  openedCount: number;
  expandedCount: number;
  addedUnits: number;
  stopReason?: string;
  stopDetail?: PoliceMaterialShortageDetail;
}

/**
 * Attempt one police construction/expansion chunk for a single social class.
 * Uses investPool strictly for construction (builder wages + materials), checks regular-wallet
 * upkeep sustainability, and reports adaptive shortage diagnostics.
 */
export function attemptPoliceInvestmentForClass(
  state: GameState,
  city: City,
  ck: SocialClassKey,
  opts: {
    civTier: CivTier;
    summary?: CityTurnSummary;
    ledger?: MoneyTransferRecord[];
    freshOutput?: FreshOutputRegistry;
    extraUnitsAddedThisTurn: number;
    criticalStateSteelReserveUnits?: number;
  }
): PoliceAttemptResult {
  const zero: PoliceAttemptResult = {
    attempted: false,
    investedCents: 0,
    openedCount: 0,
    expandedCount: 0,
    addedUnits: 0,
  };
  const cls = city.classes?.[ck];
  if (!cls || cls.pop <= 0) return zero;

  const sec = computeCitySecurityBreakdown(state, city, {
    civTierOverride: opts.civTier,
    extraPoliceUnits: opts.extraUnitsAddedThisTurn,
  });
  const targetQ = getSecurityTargetForClass(opts.civTier, ck);
  if (sec.coverage >= targetQ - 1e-9) {
    return { ...zero, stopReason: 'target_reached' };
  }

  const deficitCap = Math.max(
    0,
    targetQ * sec.demand - (sec.policeCapacity + sec.outpostCapacity + sec.armyCapacity)
  );
  const neededUnits = Math.ceil(deficitCap / POLICE_CAPACITY_PER_UNIT);
  if (neededUnits <= 0) {
    return { ...zero, stopReason: 'target_reached' };
  }

  const existingPrivate = getExistingPrivatePoliceAsset(state, city);
  const isOpening = !existingPrivate;
  let maxChunk: number;
  let prevUnits: number;
  if (isOpening) {
    maxChunk = Math.max(1, Math.min(neededUnits, SECTOR_DEFS.security_hq.starterUnits));
    prevUnits = 0;
  } else {
    if (getAssetExpandCooldownRemaining(existingPrivate!, state.turn ?? 1) > 0) {
      return { ...zero, stopReason: 'expand_cooldown' };
    }
    const cap = getAssetHardCap(existingPrivate!);
    const roomCap = Math.max(0, cap - existingPrivate!.units);
    if (roomCap <= 0) {
      return { ...zero, stopReason: 'hard_cap' };
    }
    maxChunk = Math.max(1, Math.min(neededUnits, 1, roomCap));
    prevUnits = existingPrivate!.units;
  }

  const policeMatAccess: MaterialAccessOptions = {
    enforceStateSaleFlag: true,
    allowStateSurplusAboveReserve: true,
    privateKeysFirst: true,
    criticalStateSteelReserveUnits: Math.max(0, Math.trunc(opts.criticalStateSteelReserveUnits ?? 0)),
  };
  const sumLocalPrivateResource = (rk: PhysicalResourceKey): number => {
    let units = 0;
    for (const k of getLiveOwnerKeys(city, { includeState: false, state })) {
      if (k === 'state') continue;
      units += getWarehouseQty(city, rk, k);
    }
    return fromStockUnits(units);
  };
  const buildShortageDetail = (
    chunkUnits: number,
    costCents: number,
    matCheck: ReturnType<typeof checkAssetMaterialCost>,
    investPoolCents: number
  ): PoliceMaterialShortageDetail => {
    const privateSteel = sumLocalPrivateResource('steel');
    const privateHitech = sumLocalPrivateResource('hitech');
    const stateSteel = city.owner >= 0 ? fromStockUnits(getWarehouseQty(city, 'steel', 'state')) : 0;
    const stateHitech = city.owner >= 0 ? fromStockUnits(getWarehouseQty(city, 'hitech', 'state')) : 0;
    const stateSaleEnabled = isStateWarehouseSaleEnabled(state, city, 'steel');
    const ordinaryStateSteelReserve =
      city.owner >= 0
        ? fromStockUnits(getStateMaterialReserveUnits(state, city, 'steel'))
        : 0;
    const stateSteelPurchasable =
      city.owner >= 0
        ? fromStockUnits(getMaterialKeyAvailUnits(city, ck, 'state', 'steel', state, policeMatAccess))
        : 0;
    // This is a required reserve threshold (ordinary floor vs. critical chain reserve),
    // NOT the amount physically present in the state warehouse. It may exceed stateSteel.
    // Report the threshold itself, not stock - purchasable (which clamps 997 to 190).
    const criticalStateSteelReserve = fromStockUnits(
      Math.max(0, Math.trunc(policeMatAccess.criticalStateSteelReserveUnits ?? 0))
    );
    const stateSteelReserve = ordinaryStateSteelReserve;
    const estMatCharge =
      matCheck.cost.steel * getCityMarketPriceCents(city, 'steel') +
      matCheck.cost.hitech * getCityMarketPriceCents(city, 'hitech');
    return classifyPoliceMaterialShortage({
      classKey: ck,
      isOpening,
      chunkUnits,
      requiredSteel: matCheck.cost.steel,
      requiredHitech: matCheck.cost.hitech,
      privateSteel,
      stateSteel,
      stateSteelReserve,
      criticalStateSteelReserve:
        criticalStateSteelReserve > stateSteelReserve ? criticalStateSteelReserve : undefined,
      stateSteelPurchasable,
      stateSaleEnabled,
      remoteSteel: matCheck.remoteSteel ?? 0,
      privateHitech,
      stateHitech,
      estimatedMaterialCostCents: Math.round(estMatCharge),
      estimatedBuildCostCents: costCents,
      investPoolCents,
    });
  };

  const activeClassKeys = (['workers', 'specialists', 'elites'] as SocialClassKey[]).filter(
    (k) => Boolean(city.classes?.[k])
  );
  const wageMult = getBuilderWageMultiplier(city) * getPlanetBuildCostMult(state);
  const investPoolRef: WalletRef = { kind: 'investPool', cityId: city.id, classKey: ck };
  const investPoolAvailCents = getWalletBalanceCents(state, investPoolRef);
  const walletAvailCents = getPoliceUpkeepAvailableCents(state, city, ck);

  let chosenChunk = 0;
  let chosenCostCents = 0;
  let classStopReason: string | undefined;
  let classStopDetail: PoliceMaterialShortageDetail | undefined;

  for (let candChunk = maxChunk; candChunk >= 1; candChunk--) {
    const candCostCents = expansionRangeCostCents('security_hq', prevUnits, candChunk, 1, wageMult);
    const matCheck = checkAssetMaterialCost(
      city,
      ck,
      'security_hq',
      candChunk,
      isOpening,
      state,
      city.x,
      city.y,
      prevUnits,
      1,
      policeMatAccess
    );
    // Check budget sufficiency first/on equal footing with materials so an
    // unaffordable chunk reports insufficient_invest_pool instead of a misleading
    // private_partial_steel shortage diagnosis.
    const estimatedMaterialCents =
      calcCostCents(
        toStockUnits(Math.max(0, matCheck.cost.steel)),
        getCityMarketPriceCents(city, 'steel')
      ) +
      calcCostCents(
        toStockUnits(Math.max(0, matCheck.cost.hitech)),
        getCityMarketPriceCents(city, 'hitech')
      );
    if (investPoolAvailCents < candCostCents + estimatedMaterialCents) {
      if (!classStopReason || candChunk === 1) {
        classStopReason = 'insufficient_invest_pool';
        classStopDetail = undefined;
      }
      continue;
    }
    const localSteelAvail = matCheck.localAvail?.steel ?? matCheck.avail.steel;
    const localHitechAvail = matCheck.localAvail?.hitech ?? matCheck.avail.hitech;
    const steelShortfall = Math.max(0, matCheck.cost.steel - localSteelAvail);
    let privateSteelAvailUnits = 0;
    for (const k of getMaterialWarehouseKeysForResource(city, ck, 'steel', state, policeMatAccess)) {
      if (k === 'state') continue;
      privateSteelAvailUnits += getMaterialKeyAvailUnits(city, ck, k, 'steel', state, policeMatAccess);
    }
    const localSteelOk =
      steelShortfall <= 1e-6 ||
      isPrivateSteelRoundingToleranceMet(
        ck,
        toStockUnits(localSteelAvail),
        toStockUnits(matCheck.cost.steel),
        privateSteelAvailUnits > 0
      );
    const localOk = localSteelOk && localHitechAvail + 1e-6 >= matCheck.cost.hitech;
    if (!matCheck.ok || !localOk) {
      classStopReason = 'insufficient_materials';
      classStopDetail = buildShortageDetail(candChunk, candCostCents, matCheck, investPoolAvailCents);
      continue;
    }
    const materialCharge = estimateLocalMaterialChargeCents(
      city,
      ck,
      matCheck.cost,
      state,
      investPoolRef,
      opts.freshOutput,
      policeMatAccess
    );
    if (materialCharge === Number.MAX_SAFE_INTEGER) {
      classStopReason = 'insufficient_materials';
      classStopDetail = buildShortageDetail(candChunk, candCostCents, matCheck, investPoolAvailCents);
      continue;
    }
    if (investPoolAvailCents < candCostCents + materialCharge) {
      if (!classStopReason || candChunk === 1) {
        classStopReason = 'insufficient_invest_pool';
        classStopDetail = undefined;
      }
      continue;
    }
    const nextUnits = prevUnits + candChunk;
    const estFullUpkeep = estimatePoliceFullUpkeepCents(city, nextUnits, activeClassKeys);
    let projectedShare = 1;
    if (!isOpening && existingPrivate) {
      const prevEqTotal = totalEquityCents(existingPrivate.equityCents);
      const prevOwnerEq = Math.max(0, Math.trunc(existingPrivate.equityCents[ck] ?? 0));
      projectedShare =
        prevEqTotal + candCostCents > 0
          ? (prevOwnerEq + candCostCents) / (prevEqTotal + candCostCents)
          : 1;
    }
    const projectedDueCents = Math.ceil(estFullUpkeep * projectedShare);
    if (walletAvailCents < projectedDueCents) {
      if (!classStopReason || candChunk === 1) {
        classStopReason = 'insufficient_wallet_for_upkeep';
        classStopDetail = undefined;
      }
      continue;
    }
    chosenChunk = candChunk;
    chosenCostCents = candCostCents;
    classStopReason = undefined;
    classStopDetail = undefined;
    break;
  }

  if (chosenChunk <= 0) {
    return {
      ...zero,
      attempted: true,
      stopReason: classStopReason ?? 'insufficient_materials',
      stopDetail: classStopDetail,
    };
  }

  const chunkUnits = chosenChunk;
  const costCents = chosenCostCents;
  const nextUnits = prevUnits + chunkUnits;
  const reason = isOpening ? `open_police:security_hq:${ck}` : `expand_police:${existingPrivate!.id}:${ck}`;
  const paidRes = transferBuilderWages(state, city, investPoolRef, costCents, reason, {
    capToAvailable: true,
    ledger: opts.ledger,
  });
  const paid = paidRes.paidCents;
  if (paid < costCents) {
    if (paid > 0) {
      refundBuilderWages(state, city, investPoolRef, paidRes, `${isOpening ? 'open' : 'expand'}_police_rollback`, {
        ledger: opts.ledger,
      });
    }
    return { ...zero, attempted: true, stopReason: 'insufficient_invest_pool' };
  }
  const consumed = consumeAssetMaterialCost(
    city,
    ck,
    'security_hq',
    chunkUnits,
    isOpening,
    state,
    city.x,
    city.y,
    prevUnits,
    1,
    {
      payerWallet: investPoolRef,
      ledger: opts.ledger,
      freshOutput: opts.freshOutput,
      reason: `${isOpening ? 'open_police_material' : 'expand_police_material'}:security_hq:${ck}`,
      ...policeMatAccess,
    }
  );
  if (!consumed.ok) {
    refundBuilderWages(state, city, investPoolRef, paidRes, `${isOpening ? 'open' : 'expand'}_police_rollback`, {
      ledger: opts.ledger,
    });
    const fallbackCheck = checkAssetMaterialCost(
      city,
      ck,
      'security_hq',
      chunkUnits,
      isOpening,
      state,
      city.x,
      city.y,
      prevUnits,
      1,
      policeMatAccess
    );
    return {
      ...zero,
      attempted: true,
      stopReason: 'insufficient_materials',
      stopDetail: buildShortageDetail(
        chunkUnits,
        costCents,
        fallbackCheck,
        getWalletBalanceCents(state, investPoolRef)
      ),
    };
  }

  let openedCount = 0;
  let expandedCount = 0;
  if (isOpening) {
    const eq = makeEmptyEquity();
    eq[ck] = paid;
    const created = createPropertyAsset(state, {
      cityId: city.id,
      hexId: null,
      sector: 'security_hq',
      units: chunkUnits,
      hardCap: null,
      equityCents: eq,
      cashCents: 0,
      lastFundingSource: `investPool:${ck}`,
    });
    created.policeLoad = 0;
    created.policeLegacyMigrated = true;
    openedCount++;
  } else if (existingPrivate) {
    existingPrivate.units = nextUnits;
    existingPrivate.lastExpandedTurn = state.turn ?? 1;
    existingPrivate.equityCents[ck] =
      Math.max(0, Math.trunc(existingPrivate.equityCents[ck] ?? 0)) + paid;
    existingPrivate.lastFundingSource = `investPool:${ck}`;
    expandedCount++;
  }
  return {
    attempted: true,
    investedCents: paid,
    openedCount,
    expandedCount,
    addedUnits: chunkUnits,
  };
}

export function finalizePoliceInvestmentTelemetry(
  state: GameState,
  city: City,
  summary: CityTurnSummary,
  reason?: string,
  detail?: PoliceMaterialShortageDetail
): void {
  city.policeInvestStopReason = reason;
  city.policeInvestStopDetail = reason ? detail : undefined;
  summary.policeInvestStopReason = reason;
  summary.policeInvestStopDetail = reason ? detail : undefined;
  for (const a of state.assets) {
    if (a.cityId === city.id && isPrivatePoliceAsset(a)) {
      a.policeInvestStopReason = reason;
      a.policeInvestStopDetail = reason ? detail : undefined;
    }
  }
}

/**
 * Estimate coal genuinely free for a new steel_mill (after existing consumption & unsatisfied coal deficit).
 */
export function computeCityFreeCoal(
  city: City,
  summary?: Pick<CityTurnSummary, 'produced' | 'consumed' | 'deficits'>
): number {
  const stock = getWarehouseTotal(city, 'coal', 'total');
  const coalProd = summary?.produced
    ? (summary.produced.coal ?? 0)
    : (city.logisticsStats?.publicProd?.coal ?? 0) + (city.logisticsStats?.privateProd?.coal ?? 0);
  const coalCons = summary?.consumed
    ? (summary.consumed.coal ?? 0)
    : (city.logisticsStats?.publicCons?.coal ?? 0) + (city.logisticsStats?.privateCons?.coal ?? 0);
  const coalDeficit = summary?.deficits
    ? (summary.deficits.coal ?? 0)
    : (city.logisticsStats?.deficits?.coal ?? 0);
  if (stock > 1e-6) {
    return Math.max(0, stock - coalDeficit);
  }
  return Math.max(0, coalProd - coalCons - coalDeficit);
}

/**
 * Verify that the city itself and at least one iron + one coal/charcoal_kiln link
 * are connected to the city's logistics network before opening a steel_mill.
 */
export function isCitySteelChainConnected(
  state: GameState,
  city: City,
  opts?: { logistics?: LogisticsSnapshot; summary?: Pick<CityTurnSummary, 'lisGenerated'> }
): boolean {
  const { logistics, summary } = opts ?? {};
  if (summary && summary.lisGenerated <= 1e-6) return false;
  if (logistics) {
    if (logistics.unreachableCities?.includes(city.id)) return false;
    const cityHex = logistics.hexes[hexKey(city.x, city.y)];
    if (cityHex && (!cityHex.inSupply || cityHex.supplyRouteCut)) return false;
  }

  const activeAssets = state.assets.filter((a) => a.cityId === city.id && a.units > 0 && !a.paused);
  const isAssetConnected = (a: PropertyAsset): boolean => {
    if (SECTOR_DEFS[a.sector].isUrban || !a.hexId) return true;
    const tile = getTileByHexId(state, a.hexId);
    if (!tile) return false;
    if (logistics) {
      const info = logistics.hexes[a.hexId];
      if (!info || !info.inSupply || info.supplyRouteCut) return false;
    }
    if (tile.x !== city.x || tile.y !== city.y) {
      const route = findLogisticsRoute(state, [city.x, city.y], [tile.x, tile.y], city.owner);
      if (!route) return false;
    }
    return true;
  };

  const hasConnectedIron =
    activeAssets.some((a) => a.sector === 'iron' && isAssetConnected(a)) ||
    activeAssets.some((a) => {
      if (a.sector !== 'recycler' || !isAssetConnected(a)) return false;
      const tile = getTileByHexId(state, a.hexId);
      return Boolean(tile?.ruins && (tile.ruins.iron ?? 0) > 0);
    });
  const hasConnectedCoal = activeAssets.some(
    (a) => (a.sector === 'coal' || a.sector === 'charcoal_kiln') && isAssetConnected(a)
  );
  return hasConnectedIron && hasConnectedCoal;
}

export function canOpenChainedSector(
  state: GameState,
  city: City,
  sector: AssetSector,
  logisticsSnapshot?: unknown,
  summary?: CityTurnSummary
): { ok: boolean; reason?: 'disconnected' | 'no_free_coal'; freeCoal?: number } {
  if (sector === 'steel_mill') {
    return canOpenSteelMill(state, city, {
      logistics: logisticsSnapshot as LogisticsSnapshot | undefined,
      summary,
    });
  }
  return { ok: true };
}

export function canOpenSteelMill(
  state: GameState,
  city: City,
  opts?: {
    logistics?: LogisticsSnapshot;
    summary?: CityTurnSummary;
    /** Allow opening when coal is produced/stocked for existing consumption and can be expanded/reallocated. */
    allowSharedCoal?: boolean;
  }
): { ok: boolean; reason?: 'disconnected' | 'no_free_coal'; freeCoal: number } {
  const freeCoal = computeCityFreeCoal(city, opts?.summary);
  if (!isCitySteelChainConnected(state, city, { logistics: opts?.logistics, summary: opts?.summary })) {
    return { ok: false, reason: 'disconnected', freeCoal };
  }
  if (freeCoal <= 1e-6) {
    const liveCoalSource = (state.assets ?? []).some(
      (a) =>
        a.cityId === city.id &&
        (a.sector === 'coal' || a.sector === 'charcoal_kiln') &&
        a.units > 0 &&
        !a.paused
    );
    // Once a live coal/kiln link exists, a new mill may rely on reallocating or expanding
    // that coal supply instead of requiring idle coal above current consumption this turn.
    // Keep the strict no_free_coal gate when no summary was supplied (direct unit checks).
    const coalAvailableNow =
      (opts?.summary?.produced?.coal ?? 0) > 0.05 ||
      getWarehouseTotal(city, 'coal', 'total') > 0.05;
    const allowShared =
      Boolean(opts?.allowSharedCoal) ||
      Boolean(opts?.summary && liveCoalSource && coalAvailableNow);
    if (!allowShared) {
      return { ok: false, reason: 'no_free_coal', freeCoal };
    }
  }
  return { ok: true, freeCoal };
}

/** Existing ledger-aware engine operations used by the legacy policy intent executor. */
export const PROPERTY_ENGINE_OPS = {
  transfer,
  transferBuilderWages,
  refundBuilderWages,
  consumeAssetMaterialCost,
  refundMaterialCharges,
  createAssetConstruction,
  advanceAssetConstruction,
  cancelAssetConstructionsForAsset,
  createPropertyAsset,
  tradeAssetEquity,
  returnInvestmentBufferCents,
  attemptPoliceInvestmentForClass,
  depositAssetBufferByOwner,
  spendAssetBufferForUnits,
};

export type PropertyEngineOps = typeof PROPERTY_ENGINE_OPS;

function updateCityOpenBlockReasons(
  state: GameState,
  city: City,
  opts?: { allowStateInvestment?: boolean }
): void {
  const allowState = Boolean(opts?.allowStateInvestment && city.owner >= 0);
  const turn = state.turn ?? 1;
  const entries = Object.values(ASSET_ENTRIES);
  const goodsEntry = entries.find((e) => e.effects.some((x) => x.id === 'consumerGoodsFactory'));
  if (goodsEntry) {
    const hasGoodsAsset = (state.assets ?? []).some(
      (a) => a.cityId === city.id && a.sector === goodsEntry.id && a.units > 0
    );
    if (hasGoodsAsset) {
      city.consumerGoodsOpenBlockReason = undefined;
    } else {
      const cooldown = city.sectorLossClose?.[goodsEntry.id];
      const hasConstruction =
        (state.assetConstructions ?? []).some(
          (c) => c.cityId === city.id && c.kind === 'open' && c.sector === goodsEntry.id
        ) ||
        (state.pendingAssetOrders ?? []).some(
          (o) => o.cityId === city.id && o.kind === 'open' && o.sector === goodsEntry.id
        );
      if (cooldown && turn < cooldown.cooldownUntilTurn) {
        city.consumerGoodsOpenBlockReason = `loss_close_cooldown: ${goodsEntry.id} закрыт по убыткам до хода ${cooldown.cooldownUntilTurn} (${cooldown.reason})`;
      } else if (hasConstruction) {
        city.consumerGoodsOpenBlockReason = 'staged_construction_in_progress';
      } else {
        const def = SECTOR_DEFS[goodsEntry.id];
        const starter = hexOpenTotalCostCents(goodsEntry.id, 0).starterUnits;
        let accessOk = false;
        if (def) {
          for (const owner of ALL_OWNERS) {
            if (owner === 'state' && !allowState) continue;
            if (owner !== 'state' && !getLiveOwnerKeys(city, { includeState: false, state }).includes(owner)) continue;
            const access = {
              enforceStateSaleFlag: owner !== 'state',
              allowStateSurplusAboveReserve: true,
              privateKeysFirst: true,
              criticalStateSteelReserveUnits: 0,
              preservePrivateSteel: false,
            };
            const check = checkAssetMaterialCost(
              city,
              owner,
              goodsEntry.id,
              starter,
              true,
              state,
              city.x,
              city.y,
              0,
              1,
              access
            );
            if (check.ok && (check.remoteSteel ?? 0) <= 0.01) {
              accessOk = true;
              break;
            }
          }
        }
        if (!accessOk) {
          const privateSteel = getWarehouseTotal(city, 'steel', 'privateTotal');
          city.consumerGoodsOpenBlockReason =
            privateSteel <= 1e-6 ? 'no_accessible_steel' : 'insufficient_steel';
        } else {
          city.consumerGoodsOpenBlockReason = undefined;
        }
      }
    }
  }
  const millEntry = entries.find((e) => e.outputResource === 'steel' && e.isUrban);
  if (millEntry) {
    const hasMill = (state.assets ?? []).some(
      (a) => a.cityId === city.id && a.sector === millEntry.id && a.units > 0
    );
    if (hasMill) {
      city.steelChainOpenBlockReason = undefined;
    } else {
      const cooldown = city.sectorLossClose?.[millEntry.id];
      const hasConstruction =
        (state.assetConstructions ?? []).some(
          (c) => c.cityId === city.id && c.kind === 'open' && c.sector === millEntry.id
        ) ||
        (state.pendingAssetOrders ?? []).some(
          (o) => o.cityId === city.id && o.kind === 'open' && o.sector === millEntry.id
        );
      const liveAssets = (state.assets ?? []).filter(
        (a) => a.cityId === city.id && a.units > 0 && !a.paused
      );
      const hasIron = liveAssets.some((a) => {
        const e = ASSET_ENTRIES[a.sector];
        return e && (e.outputResource === 'iron' || e.effects.some((x) => x.id === 'ruinRecycling'));
      });
      const hasCoal = liveAssets.some((a) => ASSET_ENTRIES[a.sector]?.outputResource === 'coal');
      // A real accessible forest tile is a valid coal link via charcoal_kiln even before
      // that kiln is built; only report missing forest when no viable forest site exists.
      const hasAccessibleForestForCoal =
        !hasCoal && Boolean(findCandidateHexForSector(state, city, 'charcoal_kiln'));
      if (cooldown && turn < cooldown.cooldownUntilTurn) {
        city.steelChainOpenBlockReason = `loss_close_cooldown: ${millEntry.id} закрыт по убыткам до хода ${cooldown.cooldownUntilTurn}`;
      } else if (hasConstruction) {
        city.steelChainOpenBlockReason = 'staged_construction_in_progress';
      } else if (!hasIron && !hasCoal) {
        city.steelChainOpenBlockReason = hasAccessibleForestForCoal
          ? `${millEntry.id} не открыт: нет железа для цепочки`
          : `${millEntry.id} не открыт: нет железа и угля для цепочки`;
      } else if (!hasIron) {
        city.steelChainOpenBlockReason = `${millEntry.id} не открыт: нет железа для цепочки`;
      } else if (!hasCoal) {
        city.steelChainOpenBlockReason = hasAccessibleForestForCoal
          ? `${millEntry.id} не открыт: нет угля для цепочки`
          : `${millEntry.id} не открыт: нет угля или леса для цепочки`;
      } else {
        const privateCd = city.privateSectorCooldownUntil?.[millEntry.id] ?? 0;
        const millDef = SECTOR_DEFS[millEntry.id];
        const millStarter = hexOpenTotalCostCents(millEntry.id, 0).starterUnits;
        const activePrivateConstructions = (state.assetConstructions ?? []).filter(
          (c) => c.cityId === city.id && c.origin === 'private_ai' && c.status === 'active'
        ).length +
          (state.pendingAssetOrders ?? []).filter(
            (o) => o.cityId === city.id && (o.ownerKey ?? o.owner) !== 'state'
          ).length;
        const steelConnected = isCitySteelChainConnected(state, city);
        const coalGate = canOpenSteelMill(state, city, { allowSharedCoal: false });
        let matOk = false;
        let missingDesc = '';
        if (millDef) {
          for (const owner of ALL_OWNERS) {
            if (owner === 'state' && !allowState) continue;
            if (
              owner !== 'state' &&
              !getLiveOwnerKeys(city, { includeState: false, state }).includes(owner)
            ) {
              continue;
            }
            const access = {
              enforceStateSaleFlag: owner !== 'state',
              allowStateSurplusAboveReserve: true,
              privateKeysFirst: true,
              criticalStateSteelReserveUnits: 0,
              preservePrivateSteel: false,
            };
            const check = checkAssetMaterialCost(
              city,
              owner,
              millEntry.id,
              millStarter,
              true,
              state,
              city.x,
              city.y,
              0,
              1,
              access
            );
            if (check.ok && (check.remoteSteel ?? 0) <= 0.01) {
              matOk = true;
              break;
            }
            if (!missingDesc && check.cost && check.avail) {
              missingDesc = (Object.keys(check.cost) as Array<keyof typeof check.cost>)
                .map((k) => {
                  const need = Number(check.cost[k] ?? 0);
                  const have = Number(check.avail[k] ?? 0);
                  return [k, need - have] as const;
                })
                .filter(([, deficit]) => deficit > 0.01)
                .map(([k, deficit]) => `${k}:${deficit.toFixed(0)}`)
                .join(', ');
            }
          }
        }
        const livePrivateOwners = getLiveOwnerKeys(city, { includeState: false, state });
        const totalPrivatePool = livePrivateOwners.reduce(
          (s, ck) =>
            ck === 'state'
              ? s
              : s + Math.max(0, Math.trunc(city.classes?.[ck]?.investPoolCents ?? 0)),
          0
        );
        const millCostCents = millDef
          ? hexOpenTotalCostCents(millEntry.id, 0, getPlanetBuildCostMult(state)).totalCents
          : 0;
        const minInstallmentCents = Math.ceil(
          (millCostCents * PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS) / 10000
        );
        const stateCanAfford =
          city.owner >= 0 &&
          getWalletBalanceCents(state, { kind: 'state', faction: city.owner }) >= millCostCents;
        const existingDiag = city.steelChainOpenBlockReason ?? '';
        const hasSpecificTurnDiag =
          existingDiag.startsWith('one_open_per_city_per_turn:') ||
          existingDiag.startsWith('private_cooldown:') ||
          existingDiag.startsWith('private_construction_limit:') ||
          existingDiag.startsWith('disconnected:') ||
          existingDiag.startsWith('no_free_coal:') ||
          existingDiag.startsWith('insufficient_materials:') ||
          existingDiag.startsWith('insufficient_budget:') ||
          existingDiag.startsWith('strong_surplus:') ||
          existingDiag.startsWith('unprofitable:') ||
          existingDiag.startsWith('payback_too_long:') ||
          existingDiag.startsWith('chained_preflight:');
        if (privateCd > turn) {
          city.steelChainOpenBlockReason = `private_cooldown: ${millEntry.id} на паузе до хода ${privateCd}`;
        } else if (!steelConnected) {
          city.steelChainOpenBlockReason = `disconnected: ${millEntry.id} не открыт: цепочка железа/угля не подключена к логистике`;
        } else if (!coalGate.ok && coalGate.reason === 'no_free_coal' && getWarehouseTotal(city, 'coal', 'total') <= 0.05) {
          city.steelChainOpenBlockReason = `no_free_coal: ${millEntry.id} не открыт: нет свободного угля`;
        } else if (activePrivateConstructions >= MAX_ACTIVE_PRIVATE_CONSTRUCTIONS_PER_CITY) {
          city.steelChainOpenBlockReason = `private_construction_limit: ${millEntry.id} не открыт: лимит активных частных строек (${activePrivateConstructions}/${MAX_ACTIVE_PRIVATE_CONSTRUCTIONS_PER_CITY})`;
        } else if (!matOk) {
          city.steelChainOpenBlockReason = `insufficient_materials: ${millEntry.id} не открыт: не хватает материалов${missingDesc ? ` (${missingDesc})` : ''}`;
        } else if (!stateCanAfford && totalPrivatePool < minInstallmentCents) {
          city.steelChainOpenBlockReason = `insufficient_budget: ${millEntry.id} не открыт: недостаточно бюджета (${(totalPrivatePool / 100).toFixed(0)}/${(minInstallmentCents / 100).toFixed(0)})`;
        } else if (!hasSpecificTurnDiag) {
          city.steelChainOpenBlockReason = `${millEntry.id} не открыт: ожидает запуск`;
        }
      }
    }
  }
}

function findCandidateHexForSector(
  state: GameState,
  city: City,
  sector: AssetSector
): { tile: HexTile; dist: number; hardCap: number | null } | null {
  const riverSet = new Set(state.riverEdges);
  let best: { tile: HexTile; dist: number; hardCap: number | null; score: number } | null = null;
  for (const tile of state.tiles) {
    if (tile.owner !== city.owner) continue;
    if (tile.regionCityId && tile.regionCityId !== city.id) continue;
    const hKey = hexKey(tile.x, tile.y);
    if (state.assets.some((a) => a.hexId === hKey && a.sector === sector && a.units > 0)) {
      continue;
    }
    const ev = evaluateAssetSite(state, city, sector, tile, riverSet);
    if (!ev.valid) continue;
    const score = ev.siteMult * 100 - ev.distFromCity * 12;
    if (!best || score > best.score) {
      best = { tile, dist: ev.distFromCity, hardCap: ev.hardCap, score };
    }
  }
  return best ? { tile: best.tile, dist: best.dist, hardCap: best.hardCap } : null;
}

/**
 * Check whether state treasury and city/faction warehouse can afford the full auto-road plan
 * on top of the asset's own construction credits and materials.
 */
export function checkAutoRoadAffordability(
  state: GameState,
  city: City,
  roadPlan: AutoRoadPlan,
  extraReservedCents = 0,
  extraSteelNeeded = 0,
  extraHitechNeeded = 0
): { ok: boolean; reason?: string; roadCreditsCents: number; roadSteel: number } {
  if (!roadPlan || roadPlan.neededTiles.length === 0) {
    return { ok: true, roadCreditsCents: 0, roadSteel: 0 };
  }
  const roadCreditsCents = Math.round((roadPlan.cost.derived?.credits ?? 0) * 100);
  const roadSteel = Math.max(0, roadPlan.cost.derived?.steel ?? 0);
  const roadHitech = Math.max(0, roadPlan.cost.derived?.hitech ?? 0);
  if (city.owner < 0) {
    return { ok: true, roadCreditsCents, roadSteel };
  }
  const treasuryCents = getWalletBalanceCents(state, { kind: 'state', faction: city.owner });
  if (treasuryCents < extraReservedCents + roadCreditsCents) {
    return {
      ok: false,
      reason: `Недостаточно кредитов на строительство дороги до гекса (${roadPlan.neededTiles.length} гекс.)`,
      roadCreditsCents,
      roadSteel,
    };
  }
  const stateSteel = getWarehouseTotal(city, 'steel', 'state');
  if (roadSteel > 0 && stateSteel + 1e-6 < extraSteelNeeded + roadSteel) {
    return {
      ok: false,
      reason: `Недостаточно стали на строительство дороги до гекса (${roadPlan.neededTiles.length} гекс.)`,
      roadCreditsCents,
      roadSteel,
    };
  }
  const stateHitech = getWarehouseTotal(city, 'hitech', 'state');
  if (roadHitech > 0 && stateHitech + 1e-6 < extraHitechNeeded + roadHitech) {
    return {
      ok: false,
      reason: `Недостаточно электроники на строительство дороги до гекса (${roadPlan.neededTiles.length} гекс.)`,
      roadCreditsCents,
      roadSteel,
    };
  }
  return { ok: true, roadCreditsCents, roadSteel };
}

/** Open a new hex asset on behalf of the player/faction state (strict transfer + material deduction). */
export function openHexAssetForOwner(
  state: GameState,
  city: City,
  tile: HexTile,
  sector: AssetSector,
  owner: OwnerKey,
  resource?: RawResourceType
): {
  ok: boolean;
  reason?: string;
  asset?: PropertyAsset;
  materials?: AssetMaterialCost;
  roadPlan?: AutoRoadPlan;
  waitingForDelivery?: boolean;
  staged?: boolean;
  constructionId?: string;
  progressBps?: number;
  waitReason?: AssetConstructionWaitReason;
  costCents?: number;
} {
  ensureStateMoneyCents(state);
  const def = SECTOR_DEFS[sector];
  if (owner === 'state' && city.owner < 0) {
    return { ok: false, reason: 'Нейтральный город не имеет доли государства' };
  }
  if (def.isUrban && (tile.x !== city.x || tile.y !== city.y)) {
    return { ok: false, reason: 'Городской актив можно открыть только в городе' };
  }
  const hKey = def.isUrban ? null : hexKey(tile.x, tile.y);
  if (findUnfinishedConstructionForTarget(state, city.id, 'open', { hexId: hKey, sector })) {
    return { ok: false, reason: 'Для этого объекта уже есть незавершённая стройка' };
  }
  if (hasActiveOrJustCompletedOpenConstruction(state, city.id, sector)) {
    return { ok: false, reason: 'Для этого сектора уже есть активная или завершённая в этом ходу стройка' };
  }
  if (hasStalledDuplicateSectorAsset(state, city.id, sector, { city })) {
    return { ok: false, reason: 'В городе уже есть активный/autoPaused актив этого сектора с нулевым выпуском или низким снабжением сырьём' };
  }
  const existingDuplicate = state.assets.some((a) => {
    if (!(def.isUrban ? a.cityId === city.id && a.hexId === null : a.hexId === hKey)) return false;
    if (a.sector !== sector || a.units <= 0) return false;
    // Public and private Police garrisons remain separate channels and never mix ownership.
    if (sector === 'security_hq') {
      const aIsPriv = isPrivatePoliceAsset(a);
      return owner === 'state' ? !aIsPriv : aIsPriv;
    }
    return true;
  });
  if (existingDuplicate) {
    return { ok: false, reason: def.isUrban ? 'Городской актив этого сектора уже открыт' : 'Актив этого сектора уже открыт на гексе' };
  }
  const ev = evaluateAssetSite(state, city, sector, def.isUrban ? null : tile, undefined, resource);
  if (!ev.valid) {
    return { ok: false, reason: ev.reason ?? 'Неподходящий гекс' };
  }
  const cost = hexOpenTotalCostCents(
    sector,
    ev.distFromCity,
    getBuilderWageMultiplier(city) * getPlanetBuildCostMult(state)
  );
  const payer = getOwnerWallet(city, owner);
  if (!payer) return { ok: false, reason: 'Нет кошелька владельца' };
  const matCheck = checkAssetMaterialCost(city, owner, sector, cost.starterUnits, true, state, tile.x, tile.y);
  const pendingRoadPlan =
    !def.isUrban && city.owner >= 0
      ? findAutoRoadPlan(state, tile.x, tile.y, city.owner, 'steel')
      : undefined;
  if (
    pendingRoadPlan &&
    pendingRoadPlan.connected === false &&
    (tile.x !== city.x || tile.y !== city.y)
  ) {
    return { ok: false, reason: 'Нет дороги к городу (нет LIS-связности с участком)' };
  }

  // Player orders use the same staged zero-escrow construction queue as AI orders:
  // clicking creates a persistent order and each turn available steel/credits are
  // allocated to it in FIFO order until completion. No full stockpile is required upfront.
  if (owner === 'state') {
    const construction = createAssetConstruction(state, {
      cityId: city.id,
      faction: city.owner,
      origin: 'player',
      kind: 'open',
      sector,
      hexId: hKey,
      x: tile.x,
      y: tile.y,
      resource,
      hardCap: ev.hardCap,
      targetUnits: cost.starterUnits,
      baseUnits: 0,
      reserveRatio: 1,
      owner: 'state',
      totalCreditsCents: cost.totalCents,
      requiredSteelUnits: toStockUnits(matCheck.cost.steel),
      requiredHitechUnits: toStockUnits(matCheck.cost.hitech),
      roadPlan:
        pendingRoadPlan && pendingRoadPlan.neededTiles.length > 0
          ? {
              pathTiles: pendingRoadPlan.pathTiles.map((t) => ({ x: t.x, y: t.y })),
              neededTiles: pendingRoadPlan.neededTiles.map((t) => ({ x: t.x, y: t.y })),
            }
          : undefined,
    });
    const adv = advanceAssetConstruction(state, construction, {
      ledger: state.lastTransferLedger,
      criticalStateSteelReserveUnits: 0,
      allowRemoteSteel: true,
      requireMinFirstInstallment: false,
    });
    if (adv.completed) {
      return {
        ok: true,
        asset: adv.asset,
        materials: matCheck.cost,
        roadPlan: pendingRoadPlan,
        waitingForDelivery: false,
        staged: false,
        costCents: adv.paidCreditsCents,
      };
    }
    return {
      ok: true,
      asset: undefined,
      materials: matCheck.cost,
      roadPlan: pendingRoadPlan,
      waitingForDelivery: adv.waitReason === 'in_transit',
      staged: true,
      constructionId: construction.id,
      progressBps: construction.progressBps,
      waitReason: adv.waitReason,
      costCents: adv.paidCreditsCents,
    };
  }

  const avail = getWalletBalanceCents(state, payer);
  if (avail < cost.totalCents) {
    return { ok: false, reason: 'Недостаточно средств' };
  }
  if (!matCheck.ok) {
    return { ok: false, reason: matCheck.reason };
  }
  const materialChargeCents = estimateLocalMaterialChargeCents(city, owner, matCheck.cost, state, payer);
  if (pendingRoadPlan && pendingRoadPlan.neededTiles.length > 0) {
    const roadCostCents = getAutoRoadCostCents(pendingRoadPlan);
    if (avail < cost.totalCents + materialChargeCents + roadCostCents) {
      return { ok: false, reason: 'Недостаточно средств на строительство ассета и автодороги к гексу' };
    }
  }
  if ((matCheck.remoteSteel ?? 0) > 0.01) {
    return queueAssetSteelOrder(state, city, owner, {
      kind: 'open',
      sector,
      units: cost.starterUnits,
      resource,
      hexId: hKey,
      x: tile.x,
      y: tile.y,
      hardCap: ev.hardCap,
      costCents: cost.totalCents,
    }, matCheck.cost);
  }
  if (
    materialChargeCents === Number.MAX_SAFE_INTEGER ||
    avail < cost.totalCents + materialChargeCents
  ) {
    return { ok: false, reason: 'Недостаточно средств на строительство и материалы' };
  }
  const paidRes = transferBuilderWages(state, city, payer, cost.totalCents, `open_asset:${sector}:${owner}`, {
    capToAvailable: true,
    ledger: state.lastTransferLedger,
  });
  const paid = paidRes.paidCents;
  if (paid !== cost.totalCents) {
    if (paid > 0) {
      refundBuilderWages(state, city, payer, paidRes, 'open_asset_rollback', {
        ledger: state.lastTransferLedger,
      });
    }
    return { ok: false, reason: 'Не удалось полностью оплатить строительство' };
  }
  const materialConsume = consumeAssetMaterialCost(city, owner, sector, cost.starterUnits, true, state, tile.x, tile.y, 0, 1, {
    payerWallet: payer,
    ledger: state.lastTransferLedger,
    reason: `open_asset_material:${sector}`,
  });
  if (!materialConsume.ok) {
    refundBuilderWages(state, city, payer, paidRes, 'open_asset_rollback', {
      ledger: state.lastTransferLedger,
    });
    return { ok: false, reason: materialConsume.reason ?? 'Не удалось списать материалы' };
  }
  const equity = makeEmptyEquity();
  equity[owner] = paid;
  const asset = createPropertyAsset(state, {
    cityId: city.id,
    hexId: hKey,
    sector,
    units: cost.starterUnits,
    hardCap: ev.hardCap,
    equityCents: equity,
    cashCents: 0,
    resource,
    lastFundingSource: `investPool:${owner}`,
  });
  if (sector === 'security_hq') {
    asset.policeLoad = 0;
    asset.policeLegacyMigrated = true;
  }
  return { ok: true, asset, materials: matCheck.cost, roadPlan: pendingRoadPlan };
}

/** Expand an existing asset by `addUnits` (strict transfer to citizens construction wages + material deduction). */
export function expandAssetForOwner(
  state: GameState,
  assetId: string,
  addUnits: number,
  owner: OwnerKey
): {
  ok: boolean;
  reason?: string;
  costCents?: number;
  addedUnits?: number;
  materials?: AssetMaterialCost;
  waitingForDelivery?: boolean;
  staged?: boolean;
  constructionId?: string;
  progressBps?: number;
  waitReason?: AssetConstructionWaitReason;
} {
  ensureStateMoneyCents(state);
  const asset = state.assets.find((a) => a.id === assetId && a.units > 0);
  if (!asset) return { ok: false, reason: 'Актив не найден' };
  if (findUnfinishedConstructionForTarget(state, asset.cityId, 'expand', { assetId })) {
    return { ok: false, reason: 'Для этого актива уже есть незавершённая стройка' };
  }
  const city = state.cities.find((c) => c.id === asset.cityId);
  if (!city) return { ok: false, reason: 'Город не найден' };
  if (owner === 'state' && city.owner < 0) {
    return { ok: false, reason: 'Нейтральный город не имеет доли государства' };
  }
  if (owner !== 'state') {
    const expandCd = getAssetExpandCooldownRemaining(asset, state.turn ?? 1);
    if (expandCd > 0) {
      return { ok: false, reason: `Расширение на перезарядке (ещё ${expandCd} ход.)` };
    }
  }
  const cap = getAssetHardCap(asset);
  const actualAdd = Math.max(0, Math.min(Math.trunc(addUnits), cap - asset.units));
  if (actualAdd <= 0) return { ok: false, reason: asset.sector === 'recycler' ? `Достигнут лимит утилизатора (${cap})` : 'Достигнут предел гекса (hardCap)' };

  const rRatio = getReserveRatioForAsset(state, asset);
  const costCents = expansionRangeCostCents(
    asset.sector,
    asset.units,
    actualAdd,
    rRatio,
    getBuilderWageMultiplier(city) * getPlanetBuildCostMult(state)
  );
  const payer = getOwnerWallet(city, owner);
  if (!payer) return { ok: false, reason: 'Нет кошелька владельца' };
  const [assetX, assetY] = asset.hexId ? asset.hexId.split(',').map(Number) : [city.x, city.y];
  const mat = computeAssetMaterialCost(asset.sector, actualAdd, false, asset.units, rRatio);

  // Player state orders are always staged: no 2-per-city cap, no 10% down-payment, no auto-freeze.
  // First purchase happens immediately; if everything is affordable now, it completes right away.
  if (owner === 'state') {
    const construction = createAssetConstruction(state, {
      cityId: city.id,
      faction: city.owner,
      origin: 'player',
      kind: 'expand',
      sector: asset.sector,
      hexId: asset.hexId,
      x: assetX,
      y: assetY,
      resource: asset.resource,
      hardCap: asset.hardCap,
      assetId: asset.id,
      targetUnits: actualAdd,
      baseUnits: asset.units,
      reserveRatio: rRatio,
      owner: 'state',
      totalCreditsCents: costCents,
      requiredSteelUnits: toStockUnits(mat.steel),
      requiredHitechUnits: toStockUnits(mat.hitech),
    });
    const res = advanceAssetConstruction(state, construction, {
      ledger: state.lastTransferLedger,
      criticalStateSteelReserveUnits: 0,
      allowRemoteSteel: true,
      requireMinFirstInstallment: false,
    });
    if (res.completed) {
      return {
        ok: true,
        costCents: res.paidCreditsCents,
        addedUnits: actualAdd,
        materials: mat,
        waitingForDelivery: false,
        staged: false,
      };
    }
    return {
      ok: true,
      costCents: res.paidCreditsCents,
      addedUnits: 0,
      materials: mat,
      waitingForDelivery: res.waitReason === 'in_transit',
      staged: true,
      constructionId: construction.id,
      progressBps: construction.progressBps,
      waitReason: res.waitReason,
    };
  }

  if (getWalletBalanceCents(state, payer) < costCents) {
    return { ok: false, reason: 'Недостаточно средств' };
  }
  const matCheck = checkAssetMaterialCost(city, owner, asset.sector, actualAdd, false, state, assetX, assetY, asset.units, rRatio);
  if (!matCheck.ok) {
    return { ok: false, reason: matCheck.reason };
  }
  if ((matCheck.remoteSteel ?? 0) > 0.01) {
    return queueAssetSteelOrder(state, city, owner, {
      kind: 'expand',
      sector: asset.sector,
      units: actualAdd,
      resource: asset.resource,
      hexId: asset.hexId,
      x: assetX,
      y: assetY,
      hardCap: asset.hardCap,
      costCents,
      assetId: asset.id,
      currentUnits: asset.units,
      reserveRatio: rRatio,
    }, matCheck.cost);
  }
  const materialChargeCents = estimateLocalMaterialChargeCents(city, owner, matCheck.cost, state, payer);
  if (
    materialChargeCents === Number.MAX_SAFE_INTEGER ||
    getWalletBalanceCents(state, payer) < costCents + materialChargeCents
  ) {
    return { ok: false, reason: 'Недостаточно средств на расширение и материалы' };
  }
  const paidRes = transferBuilderWages(state, city, payer, costCents, `expand_asset:${asset.id}:${owner}`, {
    capToAvailable: true,
    ledger: state.lastTransferLedger,
  });
  const paid = paidRes.paidCents;
  if (paid !== costCents) {
    if (paid > 0) refundBuilderWages(state, city, payer, paidRes, 'expand_asset_rollback', { ledger: state.lastTransferLedger });
    return { ok: false, reason: 'Не удалось полностью оплатить расширение; операция отменена' };
  }
  const materialResult = consumeAssetMaterialCost(city, owner, asset.sector, actualAdd, false, state, assetX, assetY, asset.units, rRatio, {
    payerWallet: payer,
    ledger: state.lastTransferLedger,
    reason: `expand_asset_material:${asset.id}`,
  });
  if (!materialResult.ok) {
    refundBuilderWages(state, city, payer, paidRes, 'expand_asset_rollback', { ledger: state.lastTransferLedger });
    return { ok: false, reason: materialResult.reason ?? 'Не удалось зарезервировать материалы' };
  }
  asset.equityCents[owner] += paid;
  asset.units += actualAdd;
  asset.lastExpandedTurn = state.turn ?? 1;
  asset.lastFundingSource = `investPool:${owner}`;
  return { ok: true, costCents: paid, addedUnits: actualAdd, materials: materialResult.cost };
}

/**
 * Deterministic equity share trade. Enforces anti-ping-pong rules:
 * - minimum trade size, per-(asset, owner) cooldown and no reverse/same-owner re-trade in one turn;
 * - optional buyer spread (cash paid differs from book equity transferred, money stays conserved).
 */
export function tradeAssetEquity(
  state: GameState,
  assetId: string,
  fromOwner: OwnerKey,
  toOwner: OwnerKey,
  amountCents: number,
  opts?: { spreadPct?: number; minTradeCents?: number; reason?: string }
): { ok: boolean; reason?: string; transferredCents?: number; equityCents?: number } {
  ensureStateMoneyCents(state);
  const asset = state.assets.find((a) => a.id === assetId && a.units > 0);
  if (!asset) return { ok: false, reason: 'Актив не найден' };
  if (fromOwner === toOwner) return { ok: false, reason: 'Совпадающие стороны сделки' };
  const city = state.cities.find((c) => c.id === asset.cityId);
  if (!city) return { ok: false, reason: 'Город не найден' };
  if (city.owner < 0 && (fromOwner === 'state' || toOwner === 'state')) {
    return { ok: false, reason: 'Нейтральный город не торгует госдолей' };
  }
  const curTurn = state.turn ?? 1;
  const req = Math.max(0, Math.trunc(amountCents));
  const maxEquity = Math.max(0, Math.trunc(asset.equityCents[fromOwner] ?? 0));
  const bookCents = Math.min(req, maxEquity);
  const minTradeCents = Math.max(1, Math.trunc(opts?.minTradeCents ?? EQUITY_TRADE_MIN_CENTS));
  if (bookCents < minTradeCents) return { ok: false, reason: 'Сумма сделки ниже порога' };

  if ((asset.equityTradeCooldownUntil?.[fromOwner] ?? 0) > curTurn) {
    return { ok: false, reason: 'Кулдаун продавца по активу' };
  }
  if ((asset.equityTradeCooldownUntil?.[toOwner] ?? 0) > curTurn) {
    return { ok: false, reason: 'Кулдаун покупателя по активу' };
  }
  if (asset.lastEquityTradeTurn === curTurn) {
    const dirs = asset.equityTradeDirections ?? {};
    if (dirs[fromOwner] || dirs[toOwner]) {
      return { ok: false, reason: 'Повторная/встречная сделка по активу за ход' };
    }
  }

  const buyerWallet = getOwnerWallet(city, toOwner);
  const sellerWallet = getOwnerWallet(city, fromOwner);
  if (!buyerWallet || !sellerWallet) return { ok: false, reason: 'Нет кошелька' };
  const spreadPct = Math.max(-0.5, Math.min(0.5, opts?.spreadPct ?? 0));
  const cashCents = Math.max(1, Math.round(bookCents * (1 + spreadPct)));
  if (getWalletBalanceCents(state, buyerWallet) < cashCents) {
    return { ok: false, reason: 'Недостаточно средств' };
  }
  const paid = transfer(
    state,
    buyerWallet,
    sellerWallet,
    cashCents,
    opts?.reason ?? `equity_trade:${asset.id}`,
    { capToAvailable: true, ledger: state.lastTransferLedger }
  );
  if (paid <= 0) return { ok: false, reason: 'Недостаточно средств' };
  asset.equityCents[fromOwner] -= bookCents;
  asset.equityCents[toOwner] += bookCents;
  if (asset.lastEquityTradeTurn !== curTurn) {
    asset.lastEquityTradeTurn = curTurn;
    asset.equityTradeDirections = {};
  }
  asset.equityTradeDirections![fromOwner] = 'sell';
  asset.equityTradeDirections![toOwner] = 'buy';
  if (!asset.equityTradeCooldownUntil) asset.equityTradeCooldownUntil = {};
  asset.equityTradeCooldownUntil[fromOwner] = curTurn + EQUITY_TRADE_COOLDOWN_TURNS;
  asset.equityTradeCooldownUntil[toOwner] = curTurn + EQUITY_TRADE_COOLDOWN_TURNS;
  return { ok: true, transferredCents: paid, equityCents: bookCents };
}

/** Close an asset and liquidate remaining cash/buffer proportionally to owners. */
export function closeAssetAndLiquidate(
  state: GameState,
  assetId: string,
  ledger?: MoneyTransferRecord[]
): boolean {
  const asset = state.assets.find((a) => a.id === assetId);
  if (!asset) return false;
  cancelAssetConstructionsForAsset(state, assetId, 'Стройка отменена: объект закрыт');
  const transferLedger = ledger ?? state.lastTransferLedger;
  const city = state.cities.find((c) => c.id === asset.cityId);
  if (city) {
    const assetRef = { kind: 'asset' as const, assetId: asset.id };
    const bufRef = { kind: 'assetBuffer' as const, assetId: asset.id };
    const liveOwners = getLiveOwnerKeys(city, { includeState: city.owner >= 0, state });
    const payOwners = (source: WalletRef, amount: number, prefix: string, weights: EquityMap, isBuffer: boolean) => {
      if (amount <= 0) return;
      const split = splitEquityCentsForCity(city, amount, weights, liveOwners, {
        excludeState: city.owner < 0,
      });
      let fallbackWallet: WalletRef | null = null;
      let fallbackOwner: OwnerKey | null = null;
      let paid = 0;
      for (const owner of OWNER_STOCK_ORDER) {
        const share = split[owner];
        if (share <= 0) continue;
        const wRef = getOwnerWallet(city, owner);
        if (!wRef) continue;
        if (!fallbackWallet) {
          fallbackWallet = wRef;
          fallbackOwner = owner;
        }
        const moved = transfer(state, source, wRef, share, `${prefix}:${asset.id}:${owner}`, {
          capToAvailable: true,
          ledger: transferLedger,
        });
        paid += moved;
        if (isBuffer) unwindAssetBufferRefund(asset, owner, moved);
      }
      const rem = amount - paid;
      if (rem > 0 && fallbackWallet) {
        const moved = transfer(state, source, fallbackWallet, rem, `${prefix}:${asset.id}:fallback`, {
          capToAvailable: true,
          ledger: transferLedger,
        });
        if (isBuffer && fallbackOwner) unwindAssetBufferRefund(asset, fallbackOwner, moved);
      }
    };
    payOwners(assetRef, Math.max(0, asset.cashCents), 'close_liq', asset.equityCents, false);
    const bufAmount = Math.max(0, asset.investmentBufferCents);
    if (bufAmount > 0) {
      const bufWeights = ensureAssetBufferByOwner(asset, city, liveOwners);
      payOwners(bufRef, bufAmount, 'close_buf', bufWeights, true);
      ensureAssetBufferByOwner(asset, city, liveOwners);
    }
    const lossLedgerEntry = (transferLedger ?? []).some((t) =>
      t.reason.startsWith(`loss_call:${asset.id}:`)
    );
    const unprofitable =
      (asset.lastOperatingCostCents ?? 0) > 0 &&
      (asset.lastRevenueCents ?? 0) < (asset.lastOperatingCostCents ?? 0);
    const lossDrivenClosure =
      asset.autoPausedReason === 'loss' ||
      (asset.lossStreak ?? 0) > 0 ||
      Boolean(asset.lastLossDownsize) ||
      unprofitable ||
      lossLedgerEntry;
    if (lossDrivenClosure) {
      recordSectorLossClose(
        city,
        asset,
        asset.sector,
        state.turn ?? 1,
        'loss_call:closed'
      );
    }
  }
  state.assets = state.assets.filter((a) => a.id !== assetId);
  return true;
}

/** Run all faction cities' property economy turns and audit exact zero-cent conservation drift. */
export function runFactionPropertyEconomyTurn(
  state: GameState,
  faction: number,
  options?: {
    logistics?: LogisticsSnapshot;
    allowAIExpansion?: boolean;
    allowStateInvestment?: boolean;
    runInStage?: <T>(stage: MoneyFlowStage, fn: () => T) => T;
    stateInvestmentBudgetRef?: { remainingCents: number };
  }
): CityTurnSummary[] {
  ensureStateMoneyCents(state);
  const ledger: MoneyTransferRecord[] = state.lastTransferLedger ?? (state.lastTransferLedger = []);
  const before = sumAllMoneyCents(state);
  const results: CityTurnSummary[] = [];
  const tradedVillageIds = new Set<string>();

  for (const city of state.cities) {
    if (city.owner !== faction) continue;
    results.push(
      runCityPropertyTurn(state, city, {
        logistics: options?.logistics,
        ledger,
        allowAIExpansion: options?.allowAIExpansion ?? true,
        allowStateInvestment: options?.allowStateInvestment ?? false,
        tradedVillageIds,
        deferPlayerConstructions: true,
        runInStage: options?.runInStage,
        stateInvestmentBudgetRef: options?.stateInvestmentBudgetRef,
      })
    );
  }

  // Advance player staged orders in global FIFO order strictly AFTER all cities' maintenance & wages.
  const summariesByCityId = new Map(results.map((s) => [s.cityId, s]));
  advancePlayerAssetConstructions(state, faction, { ledger, summariesByCityId });

  const after = sumAllMoneyCents(state);
  const totalSalvagedCents = results.reduce((acc, r) => acc + r.salvagedCreditsCents, 0);
  state.lastTransferLedger = ledger;
  state.lastMoneyDriftCents = (state.lastMoneyDriftCents ?? 0) + after - before - totalSalvagedCents;
  syncDisplayCreditsFromCents(state);
  return results;
}

/** Run all neutral cities through the EXACT same property engine (state equity === 0). */
export function runNeutralPropertyEconomyTurn(
  state: GameState,
  options?: { suppressJournal?: boolean; startupBootstrap?: boolean }
): CityTurnSummary[] {
  ensureStateMoneyCents(state);
  const ledger: MoneyTransferRecord[] = state.lastTransferLedger ?? (state.lastTransferLedger = []);
  const before = sumAllMoneyCents(state);
  const results: CityTurnSummary[] = [];
  const tradedVillageIds = new Set<string>();
  for (const city of state.cities) {
    if (city.owner !== -1) continue;
    results.push(
      runCityPropertyTurn(state, city, {
        ledger,
        allowAIExpansion: true,
        allowStateInvestment: false,
        tradedVillageIds,
        suppressJournal: options?.suppressJournal,
        startupBootstrap: options?.startupBootstrap,
      })
    );
  }
  const after = sumAllMoneyCents(state);
  const totalSalvagedCents = results.reduce((acc, r) => acc + r.salvagedCreditsCents, 0);
  state.lastTransferLedger = ledger;
  state.lastMoneyDriftCents = (state.lastMoneyDriftCents ?? 0) + after - before - totalSalvagedCents;
  syncDisplayCreditsFromCents(state);
  return results;
}

export function getTotalEquityValueCentsForCity(state: GameState, cityId: string): EquityMap {
  const out = makeEmptyEquity();
  for (const a of state.assets ?? []) {
    if (a.cityId !== cityId || a.units <= 0) continue;
    for (const owner of ALL_OWNERS) {
      out[owner] += a.equityCents[owner] ?? 0;
    }
  }
  return out;
}

/**
 * Seed authoritative PropertyAsset records for every city and starter hex right after world generation.
 * Neutral cities strictly receive state equity === 0 (privatePool + citizens only).
 */
export function seedInitialAssetsFromWorld(state: GameState): void {
  ensureStateMoneyCents(state);
  state.assets = [];
  state.nextAssetId = 1;
  const riverSet = new Set(state.riverEdges);

  const cityBuildingToSector: Record<string, AssetSector> = {
    housing: 'housing',
    hospital: 'hospital',
    security_hq: 'security_hq',
    entertainment_hub: 'entertainment_hub',
    city_logistics: 'city_logistics',
    warehouse: 'warehouse',
    hitech_fab: 'hitech_fab',
    consumer_goods_factory: 'consumer_goods_factory',
  };
  const hexBuildingToSector: Record<string, AssetSector> = {
    iron_mine: 'iron',
    water_pump: 'water',
    glacier_water_pump: 'glacier_water',
    wind_catcher: 'wind_water',
    rare_mine: 'rare',
    coal_mine: 'coal',
    oil_derrick: 'oil',
    uranium_mine: 'uranium',
    deep_extractor: 'deep_extractor',
    recycler: 'recycler',
    farm: 'farm',
    hydroponics: 'hydroponics',
    truck_station: 'truck_station',
    depot: 'depot',
    wood_power: 'wood_power',
    charcoal_kiln: 'charcoal_kiln',
    coal_power: 'coal_power',
    nuclear_plant: 'nuclear_plant',
    solar_panel: 'solar_panel',
    steel_mill: 'steel_mill',
    refinery: 'refinery',
    biofuel_plant: 'biofuel_plant',
    ammo_plant: 'ammo_plant',
    outpost: 'outpost',
  };

  const computeStarterCashCents = (city: City, sector: AssetSector, units: number): number => {
    const def = SECTOR_DEFS[sector];
    const starterWages = computeBuildingWageDueCents(city, sector, units * def.workersPerUnit);
    const starterUpkeep = Math.round(units * def.upkeepCentsPerUnit);
    let starterInputs = 0;
    for (const [rk, amt] of Object.entries(def.inputsPerUnit)) {
      if (!amt) continue;
      starterInputs += Math.round(units * amt * getCityMarketPriceCents(city, rk as PhysicalResourceKey));
    }
    const starterEnergy = Math.round(units * def.energyNeedPerUnit * getCityServicePriceCents(city, 'energy'));
    const starterLis = Math.round(units * def.lisDemandPerUnit * getCityServicePriceCents(city, 'logistics'));
    // Seed a 2-turn working buffer covering wages, upkeep, inputs, energy, and logistics.
    return Math.max(
      300,
      (starterWages + starterUpkeep + starterInputs + starterEnergy + starterLis) *
        Math.max(2, TARGET_WORKING_BUFFER_TURNS)
    );
  };

  for (const city of state.cities) {
    ensureCityMarketPricesCents(city);
    const isNeutral = city.owner < 0;

    // Seed urban city assets from city.buildings counts.
    // Starting housing is intentionally not seeded: early capacity comes from base + ruins bonus,
    // while the housing building stays in the catalog for future research-gated construction.
    if (city.buildings) city.buildings.housing = 0;
    for (const [bKey, count] of Object.entries(city.buildings ?? {})) {
      const cnt = Math.max(0, Math.trunc(count ?? 0));
      if (cnt <= 0) continue;
      const sector = cityBuildingToSector[bKey];
      if (!sector || sector === 'housing') continue;
      const baseStarter = SECTOR_DEFS[sector].starterUnits;
      const units = Math.min(MAX_ASSET_UNITS, cnt * baseStarter);
      const bookVal = expansionRangeCostCents(sector, 0, units, 1);
      const equity: EquityMap = isNeutral
        ? {
            state: 0,
            elites: Math.round(bookVal * 0.65),
            specialists: Math.round(bookVal * 0.25),
            workers: bookVal - Math.round(bookVal * 0.65) - Math.round(bookVal * 0.25),
          }
        : {
            state: Math.round(bookVal * 0.75),
            elites: Math.round(bookVal * 0.14),
            specialists: Math.round(bookVal * 0.08),
            workers:
              bookVal -
              Math.round(bookVal * 0.75) -
              Math.round(bookVal * 0.14) -
              Math.round(bookVal * 0.08),
          };
      createPropertyAsset(state, {
        cityId: city.id,
        hexId: null,
        sector,
        units,
        hardCap: null,
        equityCents: equity,
        cashCents: computeStarterCashCents(city, sector, units),
      });
    }

    // Seed hex assets belonging to this city's region
    for (const tile of state.tiles) {
      if (tile.owner !== city.owner) continue;
      if (tile.regionCityId !== city.id && !(tile.x === city.x && tile.y === city.y)) continue;
      for (const b of tile.buildings ?? []) {
        const sector = hexBuildingToSector[b.type];
        if (!sector) continue;
        // Player cities start survival-only: skip any non-survival industry on Turn 1.
        if (
          !isNeutral &&
          sector !== 'farm' &&
          sector !== 'hydroponics' &&
          sector !== 'water' &&
          sector !== 'glacier_water' &&
          sector !== 'wind_water' &&
          sector !== 'recycler' &&
          sector !== 'truck_station'
        ) {
          continue;
        }
        const ev = evaluateAssetSite(state, city, sector, tile, riverSet, b.resource);
        const baseStarter = SECTOR_DEFS[sector].starterUnits;
        // Player survival assets start at 1 unit so the survival balancer scales them tightly without overshoot.
        const units = !isNeutral
          ? Math.min(ev.hardCap ?? MAX_ASSET_UNITS, 1)
          : Math.min(ev.hardCap ?? MAX_ASSET_UNITS, Math.max(baseStarter, (b.level ?? 1) * baseStarter));
        const bookVal = expansionRangeCostCents(sector, 0, units, ev.reserveRatio);
        const isPriv = isNeutral || b.ownership === 'private';
        const equity: EquityMap = buildStarterHexEquity(sector, bookVal, isPriv);
        createPropertyAsset(state, {
          cityId: city.id,
          hexId: hexKey(tile.x, tile.y),
          sector,
          units,
          hardCap: ev.hardCap,
          equityCents: equity,
          cashCents: computeStarterCashCents(city, sector, units),
          resource: b.resource,
        });
      }
    }

    // Player capitals start survival-only: ensure truck_station exists on the capital hex,
    // with ZERO industrial extractors or refineries (deposits stay untouched for the future).
    if (!isNeutral && city.isCapital) {
      const cityTile = state.tiles[city.y * state.width + city.x];
      const hasTruckStation = state.assets.some(
        (a) => a.cityId === city.id && a.sector === 'truck_station' && a.units > 0
      );
      if (cityTile && !hasTruckStation) {
        const ev = evaluateAssetSite(state, city, 'truck_station', cityTile, riverSet);
        if (ev.valid) {
          const bookVal = expansionRangeCostCents('truck_station', 0, 1, ev.reserveRatio);
          const stateEq = Math.round(bookVal * 0.7);
          const eliteEq = Math.round(bookVal * 0.18);
          const specEq = Math.round(bookVal * 0.08);
          createPropertyAsset(state, {
            cityId: city.id,
            hexId: hexKey(cityTile.x, cityTile.y),
            sector: 'truck_station',
            units: 1,
            hardCap: ev.hardCap,
            equityCents: {
              state: stateEq,
              elites: eliteEq,
              specialists: specEq,
              workers: bookVal - stateEq - eliteEq - specEq,
            },
            cashCents: computeStarterCashCents(city, 'truck_station', 1),
          });
        }
      }
      const fuelHave = getWarehouseTotal(city, 'fuel', 'state');
      if (fuelHave < 60) {
        addWarehouseQty(city, 'fuel', 'state', toStockUnits(60 - fuelHave));
      }
      if (SEED_STARTING_CONSUMER_GOODS_FACTORY) {
        const hasCgf = state.assets.some(
          (a) => a.cityId === city.id && a.sector === 'consumer_goods_factory' && a.units > 0
        );
        if (!hasCgf) {
          const bookVal = expansionRangeCostCents('consumer_goods_factory', 0, 1, 1);
          const stateEq = Math.round(bookVal * 0.5);
          const eliteEq = Math.round(bookVal * 0.3);
          const specEq = Math.round(bookVal * 0.15);
          createPropertyAsset(state, {
            cityId: city.id,
            hexId: null,
            sector: 'consumer_goods_factory',
            units: 1,
            hardCap: null,
            equityCents: {
              state: stateEq,
              elites: eliteEq,
              specialists: specEq,
              workers: bookVal - stateEq - eliteEq - specEq,
            },
            cashCents: computeStarterCashCents(city, 'consumer_goods_factory', 1),
          });
        }
      }
    }

    // Balance starting economy before Turn 1:
    // - Player cities: survival-only (food & water tight at 95%-110%, basic recycler for energy/ruins,
    //   minimal housing, logistics strictly to food/water hexes, zero industry).
    // - Neutral cities: full-chain balance (stockTurns: 0 because preSimulateNeutralCities runs next).
    balanceCityStartingEconomy(state, city, riverSet, {
      computeStarterCashCents,
      stockTurns: isNeutral ? 0 : STARTING_BALANCE_STOCK_TURNS,
    });
  }

  // Highlight starting-population compatibility explicitly instead of hiding extra housing.
  for (const city of state.cities) {
    const housingCap = getCityHousingPopCap(state, city.id);
    if (city.pop <= housingCap) continue;
    const ruinsRemaining = computeCityRegionRuinsRemaining(state, city);
    const ruinsBonus = computeRuinsHousingCapacityBonus(ruinsRemaining);
    state.log.push(
      `Внимание: стартовое население города ${city.name} (${city.pop}) превышает вместимость жилья ${housingCap} ` +
        `(база ${BASE_CITY_HOUSING_CAP} + руины ${ruinsBonus} = floor(${ruinsRemaining}/2)); ` +
        `стартовый housing не выдаётся скрытой доплатой.`
    );
  }

  syncDisplayCreditsFromCents(state);
}

export interface CityFullDemandBalance {
  civTier: CivTier;
  availableWorkers: number;
  workersUsed: number;
  popDemand: { food: number; water: number; heat: number; fuel: number };
  demand: Partial<Record<PhysicalResourceKey | 'heat' | 'energy' | 'logistics', number>>;
  supply: Partial<Record<PhysicalResourceKey | 'heat' | 'energy' | 'logistics', number>>;
}

/**
 * Computes full single-turn demand and supply across both population needs and
 * all active asset input chains (e.g., farm water, thermal plant fuel/water,
 * refinery oil/water, energy, logistics, and workforce).
 */
export function computeCityFullDemandBalance(
  state: GameState,
  city: City,
  riverSet?: Set<string>
): CityFullDemandBalance {
  const rivers = riverSet ?? new Set(state.riverEdges);
  const civTier = city.civTier ?? computeAssetCityCivTier(state, city);
  const tMeta = CIV_TIER_META[civTier];
  const { marketPop, marketPopK } = getCityMarketPopulation(state, city);
  const heatBalance = computeCityHeatBalance(state, city, {
    marketPop,
    civTier,
    riverSet: rivers,
  });

  const popDemand = {
    food: marketPopK * 2.0,
    water: marketPopK * 1.0,
    heat: heatBalance.heatDemand,
    fuel: marketPopK * tMeta.fuelPer1k,
  };

  const demand: Partial<Record<PhysicalResourceKey | 'heat' | 'energy' | 'logistics', number>> = {
    food: popDemand.food,
    water: popDemand.water,
    heat: popDemand.heat,
    fuel: popDemand.fuel,
    energy: 0,
    logistics: 0,
  };
  const supply: Partial<Record<PhysicalResourceKey | 'heat' | 'energy' | 'logistics', number>> = {
    food: 0,
    water: 0,
    heat: heatBalance.heatSupply,
    fuel: 0,
    energy: 0,
    logistics: 0,
  };

  let workersUsed = 0;
  let localCityLis = 0;
  let remoteAssetsLis = 0;
  let maxRemoteDecayLis = 0;
  const cityAssets = (state.assets ?? []).filter((a) => a.cityId === city.id && a.units > 0 && !a.paused);
  for (const a of cityAssets) {
    const def = SECTOR_DEFS[a.sector];
    const tile = getTileByHexId(state, a.hexId);
    const ev = evaluateAssetSite(state, city, a.sector, def.isUrban ? null : (tile ?? null), rivers, a.resource);
    workersUsed += a.units * def.workersPerUnit;

    const eNeed = a.units * assetEnergyNeedPerUnit(a.sector, ev.reserveRatio);
    if (eNeed > 0) demand.energy = (demand.energy ?? 0) + eNeed;
    if (def.lisDemandPerUnit > 0) {
      const aLis = a.units * def.lisDemandPerUnit;
      const dist = !def.isUrban && tile ? hexDistance(city.x, city.y, tile.x, tile.y, state.width) : 0;
      if (dist > 0) {
        remoteAssetsLis += aLis;
        maxRemoteDecayLis = Math.max(maxRemoteDecayLis, aLis + dist * ROAD_META[1].baseDecay);
      } else {
        localCityLis += aLis;
      }
    }

    for (const [rk, perUnit] of Object.entries(def.inputsPerUnit)) {
      if (!perUnit || perUnit <= 0) continue;
      const key = rk as PhysicalResourceKey;
      demand[key] = (demand[key] ?? 0) + a.units * perUnit;
    }

    if (def.energyProdPerUnit > 0) {
      const solarMult = a.sector === 'solar_panel' ? getSolarEfficiency(state.planet) : 1;
      supply.energy = (supply.energy ?? 0) + def.energyProdPerUnit * solarMult * a.units;
    }
    if (def.lisGenPerUnit > 0) {
      supply.logistics = (supply.logistics ?? 0) + def.lisGenPerUnit * a.units;
    }

    if (a.sector === 'heating_plant') {
      // Heat supply is already populated from unified computeCityHeatBalance.
    } else if (a.sector === 'recycler' && tile) {
      const recTiles = getActiveRuinsTilesInRadius(state, tile, getRecyclerRadius(a.units));
      const adjBonus = getRecyclerAdjacencyBonus(state, tile);
      const ext = computeRecyclerExtractionInRadius(
        recTiles,
        a.units * (1 + adjBonus),
        computeRecyclerOutputFactors(city)
      );
      for (const rk of RECYCLER_PHYSICAL_KEYS) {
        const val = ext.produced[rk] ?? 0;
        if (val > 0) supply[rk] = (supply[rk] ?? 0) + val;
      }
    } else {
      const outRes = (a.sector === 'deep_extractor' && a.resource ? a.resource : def.outputResource) as PhysicalResourceKey | null;
      if (outRes && ev.valid) {
        supply[outRes] = (supply[outRes] ?? 0) + def.outputPerUnit * ev.siteMult * a.units;
      }
    }
  }

  // Add residual heating coal demand AFTER thermal asset supply is accounted for
  // so coal for heating is never double-counted when covered by heating_plant/recycler.
  if (heatBalance.coalNeed > 0) {
    demand.coal = (demand.coal ?? 0) + heatBalance.coalNeed;
  }

  // Include local faction units stationed at/adjacent to the city (matches logistics.ts unitWeight)
  // plus dirt-road decay and upstream branch-demand factor (0.85) so starting truck_station is properly sized.
  let unitLis = 0;
  if (city.owner >= 0) {
    for (const u of state.units ?? []) {
      if (u.owner !== city.owner || u.carriedBy !== null) continue;
      if (hexDistance(city.x, city.y, u.x, u.y, state.width) <= 1) {
        unitLis += u.type === 'inf' || u.type === 'recon' ? 6 : 10;
      }
    }
  }
  const rawTotalLis = localCityLis + remoteAssetsLis + unitLis;
  const branchTotalLis = localCityLis + unitLis + remoteAssetsLis * 0.85;
  demand.logistics = Math.ceil(Math.max(rawTotalLis, branchTotalLis, maxRemoteDecayLis));

  return {
    civTier,
    availableWorkers: Math.round(city.pop * WORKFORCE_PARTICIPATION),
    workersUsed,
    popDemand,
    demand,
    supply,
  };
}

export interface BalanceStartingEconomyResult {
  iterations: number;
  changed: boolean;
  finalBalance: CityFullDemandBalance;
}

/**
 * Iteratively scales and builds starting city sectors to cover full population +
 * building input chains with a target buffer (+5% by default) and optionally seeds
 * starting warehouse stock proportional to per-turn production.
 *
 * Safeguards:
 * - Hard iteration cap (max 12) with early exit when no asset changes.
 * - Strict workforce budget (never exceeds pop * WORKFORCE_PARTICIPATION).
 * - Priority order: 1) water, food, heat -> 2) energy, logistics -> 3) fuel & raw inputs.
 * - Graceful fallback (e.g. wind_water, solar_panel) or clean stop when deposits/tiles run out.
 * - Never creates treasury money or gifts coal.
 */
export function balanceCityStartingEconomy(
  state: GameState,
  city: City,
  riverSet?: Set<string>,
  opts?: {
    bufferMult?: number;
    maxIterations?: number;
    stockTurns?: number;
    mode?: 'survival' | 'full';
    computeStarterCashCents?: (city: City, sector: AssetSector, units: number) => number;
  }
): BalanceStartingEconomyResult {
  const rivers = riverSet ?? new Set(state.riverEdges);
  const bufferMult = opts?.bufferMult ?? STARTING_BALANCE_BUFFER_MULT;
  const maxIterations = Math.max(
    1,
    Math.min(STARTING_BALANCE_MAX_ITERATIONS, Math.trunc(opts?.maxIterations ?? STARTING_BALANCE_MAX_ITERATIONS))
  );
  const isNeutral = city.owner < 0;
  const mode: 'survival' | 'full' = opts?.mode ?? (isNeutral ? 'full' : 'survival');
  const availableWorkers = Math.round(city.pop * WORKFORCE_PARTICIPATION);
  const cityKeySet = new Set(state.cities.map((c) => hexKey(c.x, c.y)));
  const villageKeySet = new Set((state.villages ?? []).map((v) => hexKey(v.x, v.y)));
  const cityTile = state.tiles[city.y * state.width + city.x] ?? null;

  const defaultCash = (c: City, sector: AssetSector, units: number): number => {
    const def = SECTOR_DEFS[sector];
    const starterWages = computeBuildingWageDueCents(c, sector, units * def.workersPerUnit);
    const starterUpkeep = Math.round(units * def.upkeepCentsPerUnit);
    let starterInputs = 0;
    for (const [rk, amt] of Object.entries(def.inputsPerUnit)) {
      if (!amt) continue;
      starterInputs += Math.round(units * amt * getCityMarketPriceCents(c, rk as PhysicalResourceKey));
    }
    const starterEnergy = Math.round(units * def.energyNeedPerUnit * getCityServicePriceCents(c, 'energy'));
    const starterLis = Math.round(units * def.lisDemandPerUnit * getCityServicePriceCents(c, 'logistics'));
    return Math.max(
      300,
      (starterWages + starterUpkeep + starterInputs + starterEnergy + starterLis) *
        Math.max(2, TARGET_WORKING_BUFFER_TURNS)
    );
  };
  const calcCash = opts?.computeStarterCashCents ?? defaultCash;

  const getAssets = () => (state.assets ?? []).filter((a) => a.cityId === city.id && a.units > 0 && !a.paused);
  const getWorkersUsed = () =>
    getAssets().reduce((sum, a) => sum + a.units * SECTOR_DEFS[a.sector].workersPerUnit, 0);

  const findRegionalTileForSector = (sector: AssetSector): HexTile | null => {
    const def = SECTOR_DEFS[sector];
    if (def.isUrban) return cityTile;
    let best: { tile: HexTile; score: number } | null = null;
    for (const tile of state.tiles) {
      if (tile.owner !== city.owner) continue;
      const isCityHex = tile.x === city.x && tile.y === city.y;
      if (!isCityHex && tile.regionCityId !== city.id) continue;
      const hKey = hexKey(tile.x, tile.y);
      if (!isCityHex && (cityKeySet.has(hKey) || villageKeySet.has(hKey))) continue;
      if (state.assets.some((a) => a.hexId === hKey && a.sector === sector && a.units > 0)) continue;
      const ev = evaluateAssetSite(state, city, sector, tile, rivers);
      if (!ev.valid) continue;
      const score = ev.siteMult * 100 - ev.distFromCity * 12;
      if (!best || score > best.score) best = { tile, score };
    }
    return best?.tile ?? null;
  };

  const bestFarmEnvFactorForBalance = (): number => {
    let best = 0;
    const consider = (tile: HexTile | null) => {
      if (!tile) return;
      const ev = evaluateAssetSite(state, city, 'farm', tile, rivers);
      if (!ev.valid) return;
      const fert = getTileFertility(tile);
      const envFactor = fert > 1e-6 ? ev.siteMult / fert : ev.siteMult;
      if (envFactor > best) best = envFactor;
    };
    for (const asset of getAssets()) {
      if (asset.sector !== 'farm') continue;
      consider(getTileByHexId(state, asset.hexId) ?? null);
    }
    consider(findRegionalTileForSector('farm'));
    return best;
  };

  const expandAsset = (asset: PropertyAsset, neededOutput: number, outputPerUnit: number, exactUnitsOverride?: number): boolean => {
    const desiredAdd =
      exactUnitsOverride !== undefined
        ? Math.trunc(exactUnitsOverride)
        : neededOutput > 1e-4 && outputPerUnit > 1e-6
          ? Math.max(1, Math.ceil(neededOutput / outputPerUnit))
          : 0;
    if (desiredAdd <= 0) return false;
    const cap = getAssetHardCap(asset);
    const roomCap = Math.max(0, cap - asset.units);
    if (roomCap <= 0) return false;
    const wPerUnit = SECTOR_DEFS[asset.sector].workersPerUnit;
    const roomWorkers =
      wPerUnit > 0 ? Math.floor(Math.max(0, availableWorkers - getWorkersUsed()) / wPerUnit) : desiredAdd;
    const addedUnits = Math.min(desiredAdd, roomCap, roomWorkers);
    if (addedUnits <= 0) return false;

    const prevUnits = asset.units;
    const addedBookValue = expansionRangeCostCents(
      asset.sector,
      prevUnits,
      addedUnits,
      getReserveRatioForAsset(state, asset)
    );
    const liveOwners = getLiveOwnerKeys(city, { includeState: city.owner >= 0, state });
    const addedEquity = splitEquityCentsForCity(city, addedBookValue, asset.equityCents, liveOwners, {
      excludeState: isNeutral,
    });
    for (const owner of OWNER_STOCK_ORDER) {
      asset.equityCents[owner] += addedEquity[owner];
    }
    asset.units = prevUnits + addedUnits;
    asset.cashCents = Math.max(asset.cashCents, calcCash(city, asset.sector, asset.units));
    return true;
  };

  const openAsset = (
    sector: AssetSector,
    tile: HexTile | null,
    neededOutput: number,
    privOwned: boolean,
    allowBelowStarter = false,
    exactUnitsOverride?: number
  ): PropertyAsset | null => {
    const def = SECTOR_DEFS[sector];
    if (!def.isUrban && !tile) return null;
    if (def.isUrban && getAssets().some((a) => a.sector === sector && a.hexId === null)) return null;
    const ev = evaluateAssetSite(state, city, sector, def.isUrban ? null : tile, rivers);
    if (!ev.valid) return null;
    const wPerUnit = def.workersPerUnit;
    const roomWorkers =
      wPerUnit > 0 ? Math.floor(Math.max(0, availableWorkers - getWorkersUsed()) / wPerUnit) : MAX_ASSET_UNITS;
    if (roomWorkers <= 0) return null;

    let perUnit = ev.outputPerUnit;
    if (def.energyProdPerUnit > 0) {
      perUnit =
        def.energyProdPerUnit *
        (sector === 'solar_panel' ? getSolarEfficiency(state.planet) : 1);
    } else if (def.lisGenPerUnit > 0) {
      perUnit = def.lisGenPerUnit;
    } else if (def.heatOutputPerUnit && def.heatOutputPerUnit > 0) {
      perUnit = def.heatOutputPerUnit;
    }
    const desiredUnits =
      exactUnitsOverride !== undefined
        ? Math.max(1, Math.trunc(exactUnitsOverride))
        : neededOutput > 0 && perUnit > 1e-6
          ? Math.ceil(neededOutput / perUnit)
          : allowBelowStarter
            ? 1
            : def.starterUnits;
    const minUnits = allowBelowStarter ? 1 : Math.min(def.starterUnits, roomWorkers);
    const units = Math.min(ev.hardCap ?? MAX_ASSET_UNITS, roomWorkers, Math.max(minUnits, desiredUnits));
    if (units <= 0) return null;

    const bookVal = expansionRangeCostCents(sector, 0, units, ev.reserveRatio);
    const usePriv = isNeutral || privOwned;
    const equity: EquityMap = buildStarterHexEquity(sector, bookVal, usePriv);
    return createPropertyAsset(state, {
      cityId: city.id,
      hexId: def.isUrban || !tile ? null : hexKey(tile.x, tile.y),
      sector,
      units,
      hardCap: ev.hardCap,
      equityCents: equity,
      cashCents: calcCash(city, sector, units),
    });
  };

  const scaleOrOpenResource = (
    sectors: AssetSector[],
    deficit: number,
    privOwned: boolean,
    allowOpen = true,
    skipExisting?: (
      asset: PropertyAsset,
      sector: AssetSector,
      ev: ReturnType<typeof evaluateAssetSite>
    ) => boolean
  ): boolean => {
    if (deficit <= 1e-4) return false;
    let rem = deficit;
    let didChange = false;
    for (const sector of sectors) {
      if (rem <= 1e-4) break;
      for (const asset of getAssets().filter((a) => a.sector === sector)) {
        if (rem <= 1e-4) break;
        const tile = getTileByHexId(state, asset.hexId);
        const ev = evaluateAssetSite(state, city, sector, SECTOR_DEFS[sector].isUrban ? null : (tile ?? null), rivers);
        if (!ev.valid || ev.outputPerUnit <= 1e-6) continue;
        if (skipExisting?.(asset, sector, ev)) continue;
        const beforeUnits = asset.units;
        if (expandAsset(asset, rem, ev.outputPerUnit)) {
          didChange = true;
          rem -= (asset.units - beforeUnits) * ev.outputPerUnit;
        }
      }
    }
    if (!allowOpen || rem <= 1e-4) return didChange;
    for (const sector of sectors) {
      if (rem <= 1e-4) break;
      const tile = findRegionalTileForSector(sector);
      if (!tile) continue;
      const created = openAsset(sector, tile, rem, privOwned);
      if (created) {
        didChange = true;
        const ev = evaluateAssetSite(state, city, sector, SECTOR_DEFS[sector].isUrban ? null : tile, rivers);
        rem -= created.units * Math.max(0, ev.outputPerUnit);
      }
    }
    return didChange;
  };

  let anyChange = false;
  let iterations = 0;

  if (mode === 'survival') {
    const connectStarterRoadTo = (target: HexTile): void => {
      if (target.x === city.x && target.y === city.y) return;
      if (!state.roadEdges) state.roadEdges = {};
      const dist = hexDistance(city.x, city.y, target.x, target.y, state.width);
      if (dist <= 1) {
        target.road = Math.max(target.road, 1) as 0 | 1 | 2 | 3;
        applyRoadEdgeDelta(state, setRoadEdgeTier(state.roadEdges, city.x, city.y, target.x, target.y, 1));
        return;
      }
      // Radius-2 desert fallback: connect shortest passable path from capital to target tile.
      const startKey = hexKey(city.x, city.y);
      const goalKey = hexKey(target.x, target.y);
      const prev = new Map<string, [number, number] | null>([[startKey, null]]);
      const queue: [number, number][] = [[city.x, city.y]];
      while (queue.length > 0) {
        const [cx, cy] = queue.shift()!;
        if (cx === target.x && cy === target.y) break;
        for (const [nx, ny] of getNeighbors(cx, cy, state.width, state.height)) {
          const nk = hexKey(nx, ny);
          if (prev.has(nk)) continue;
          const nt = state.tiles[ny * state.width + nx];
          if (!nt || !isTilePassable(nt)) continue;
          prev.set(nk, [cx, cy]);
          queue.push([nx, ny]);
        }
      }
      if (!prev.has(goalKey)) return;
      let cur: [number, number] = [target.x, target.y];
      while (true) {
        const p = prev.get(hexKey(cur[0], cur[1]));
        if (!p) break;
        applyRoadEdgeDelta(state, setRoadEdgeTier(state.roadEdges, p[0], p[1], cur[0], cur[1], 1));
        const tB = state.tiles[cur[1] * state.width + cur[0]];
        if (tB) tB.road = Math.max(tB.road, 1) as 0 | 1 | 2 | 3;
        cur = p;
      }
    };

    const ensureStarterTileBuilding = (tile: HexTile, sector: AssetSector, privOwned: boolean): void => {
      const sectorToHexType: Partial<Record<AssetSector, HexBuildingType>> = {
        farm: 'farm',
        hydroponics: 'hydroponics',
        water: 'water_pump',
        glacier_water: 'glacier_water_pump',
        wind_water: 'wind_catcher',
        recycler: 'recycler',
        truck_station: 'truck_station',
      };
      const bt = sectorToHexType[sector];
      if (!bt || tile.buildings.some((b) => b.type === bt)) return;
      tile.buildings.push({
        id: `init-${city.id}-${bt}-${tile.x}-${tile.y}`,
        type: bt,
        level: 1,
        builtTurn: 1,
        ownership: privOwned ? 'private' : 'public',
      });
    };

    const chooseTightAddUnits = (
      demand: number,
      currentSupply: number,
      perUnit: number
    ): number => {
      if (demand <= 1e-4 || perUnit <= 1e-6) return 0;
      const targetSupply = demand * STARTING_SURVIVAL_TARGET_RATIO;
      const remToTarget = targetSupply - currentSupply;
      if (currentSupply >= demand * STARTING_SURVIVAL_MIN_RATIO && remToTarget <= 1e-4) return 0;
      const rawAdd = Math.max(0, remToTarget / perUnit);
      const low = Math.floor(rawAdd);
      const high = Math.ceil(rawAdd);
      const supplyAtLow = currentSupply + low * perUnit;
      const supplyAtHigh = currentSupply + high * perUnit;
      if (supplyAtLow >= demand * 1.0 && supplyAtLow <= demand * STARTING_SURVIVAL_MAX_RATIO) {
        return low;
      }
      if (supplyAtHigh <= demand * STARTING_SURVIVAL_MAX_RATIO) {
        return high;
      }
      if (supplyAtLow >= demand * STARTING_SURVIVAL_MIN_RATIO) {
        return low;
      }
      return Math.max(0, Math.floor((demand * STARTING_SURVIVAL_MAX_RATIO - currentSupply) / perUnit));
    };

    const findBestSurvivalFarmTile = (): HexTile | null => {
      const searchRadii = [1, 2];
      for (const maxR of searchRadii) {
        let best: { tile: HexTile; score: number } | null = null;
        for (const tile of state.tiles) {
          const dist = hexDistance(city.x, city.y, tile.x, tile.y, state.width);
          if (dist < 1 || dist > maxR) continue;
          const hKey = hexKey(tile.x, tile.y);
          if (cityKeySet.has(hKey) || villageKeySet.has(hKey)) continue;
          if (tile.owner !== city.owner && tile.owner !== -1) continue;
          if (state.assets.some((a) => a.hexId === hKey && a.sector === 'farm' && a.units > 0)) continue;
          const ev = evaluateAssetSite(state, city, 'farm', tile, rivers);
          if (!ev.valid) continue;
          // Strongly avoid mineral deposits so they remain untouched for future industry.
          const depositPenalty = tile.deposit ? -500 : 0;
          const score = depositPenalty + ev.siteMult * 100 - dist * 12;
          if (!best || score > best.score) best = { tile, score };
        }
        if (best) return best.tile;
      }
      if (cityTile && evaluateAssetSite(state, city, 'farm', cityTile, rivers).valid) {
        return cityTile;
      }
      return null;
    };

    const findBestSurvivalHydroponicsTile = (): HexTile | null => {
      const searchRadii = [1, 2, 3];
      for (const maxR of searchRadii) {
        let best: { tile: HexTile; score: number } | null = null;
        for (const tile of state.tiles) {
          const dist = hexDistance(city.x, city.y, tile.x, tile.y, state.width);
          if (dist < 1 || dist > maxR) continue;
          const hKey = hexKey(tile.x, tile.y);
          if (cityKeySet.has(hKey) || villageKeySet.has(hKey)) continue;
          if (tile.owner !== city.owner && tile.owner !== -1) continue;
          if (
            state.assets.some(
              (a) => a.hexId === hKey && a.sector === 'hydroponics' && a.units > 0
            )
          ) {
            continue;
          }
          const ev = evaluateAssetSite(state, city, 'hydroponics', tile, rivers);
          if (!ev.valid) continue;
          const depositPenalty = tile.deposit ? -500 : 0;
          const score = depositPenalty + ev.siteMult * 100 - dist * 12;
          if (!best || score > best.score) best = { tile, score };
        }
        if (best) return best.tile;
      }
      if (cityTile && evaluateAssetSite(state, city, 'hydroponics', cityTile, rivers).valid) {
        return cityTile;
      }
      return null;
    };

    const findBestSurvivalWaterSite = (): { tile: HexTile; sector: AssetSector } | null => {
      const existingFarmHexes = new Set(
        getAssets().filter((a) => a.sector === 'farm' && a.hexId).map((a) => a.hexId!)
      );
      // 1) Local water directly on the capital hex (river, sea, or aquifer) — zero extra roads.
      if (cityTile && evaluateAssetSite(state, city, 'water', cityTile, rivers).valid) {
        return { tile: cityTile, sector: 'water' };
      }
      // 2) Best water/glacier source within radius 1 (preferring non-farm, non-mineral tiles).
      let bestR1: { tile: HexTile; sector: AssetSector; score: number } | null = null;
      for (const tile of state.tiles) {
        const dist = hexDistance(city.x, city.y, tile.x, tile.y, state.width);
        if (dist !== 1) continue;
        const hKey = hexKey(tile.x, tile.y);
        if (cityKeySet.has(hKey) || villageKeySet.has(hKey)) continue;
        if (tile.owner !== city.owner) continue;
        const sameSector = (s: AssetSector) =>
          state.assets.some((a) => a.hexId === hKey && a.sector === s && a.units > 0);
        for (const sector of ['water', 'glacier_water'] as AssetSector[]) {
          if (sameSector(sector)) continue;
          const ev = evaluateAssetSite(state, city, sector, tile, rivers);
          if (!ev.valid) continue;
          const hasNonWaterDep = tile.deposit && tile.deposit.type !== 'water' ? -500 : 0;
          const farmPenalty = existingFarmHexes.has(hKey) ? -40 : 0;
          const score = hasNonWaterDep + farmPenalty + ev.siteMult * 100 - dist * 10;
          if (!bestR1 || score > bestR1.score) bestR1 = { tile, sector, score };
        }
      }
      if (bestR1) return { tile: bestR1.tile, sector: bestR1.sector };

      // 3) Desert fallback: small local wind-catcher capacity right inside the capital.
      if (cityTile && evaluateAssetSite(state, city, 'wind_water', cityTile, rivers).valid) {
        return { tile: cityTile, sector: 'wind_water' };
      }

      // 4) Extreme fallback: best water source within radius 2.
      let bestR2: { tile: HexTile; sector: AssetSector; score: number } | null = null;
      for (const tile of state.tiles) {
        const dist = hexDistance(city.x, city.y, tile.x, tile.y, state.width);
        if (dist < 1 || dist > 2) continue;
        const hKey = hexKey(tile.x, tile.y);
        if (cityKeySet.has(hKey) || villageKeySet.has(hKey)) continue;
        if (tile.owner !== city.owner && tile.owner !== -1) continue;
        for (const sector of ['water', 'glacier_water', 'wind_water'] as AssetSector[]) {
          if (state.assets.some((a) => a.hexId === hKey && a.sector === sector && a.units > 0)) continue;
          const ev = evaluateAssetSite(state, city, sector, tile, rivers);
          if (!ev.valid) continue;
          const depositPenalty = tile.deposit && tile.deposit.type !== 'water' ? -500 : 0;
          const typeBonus = sector === 'water' ? 30 : sector === 'glacier_water' ? 20 : 0;
          const score = depositPenalty + typeBonus + ev.siteMult * 100 - dist * 15;
          if (!bestR2 || score > bestR2.score) bestR2 = { tile, sector, score };
        }
      }
      return bestR2 ? { tile: bestR2.tile, sector: bestR2.sector } : null;
    };

    // Ensure minimal survival backbone exists on capital hex: recycler (if ruins remain) & truck_station.
    if (cityTile) {
      if (
        getRuinsRemaining(cityTile) > 0 &&
        !getAssets().some((a) => a.sector === 'recycler')
      ) {
        if (openAsset('recycler', cityTile, 0, false, true, 1)) {
          ensureStarterTileBuilding(cityTile, 'recycler', false);
          anyChange = true;
        }
      }
      if (!getAssets().some((a) => a.sector === 'truck_station')) {
        if (openAsset('truck_station', cityTile, 0, false, true, 1)) {
          ensureStarterTileBuilding(cityTile, 'truck_station', false);
          anyChange = true;
        }
      }
    }

    for (let iter = 0; iter < maxIterations; iter++) {
      iterations = iter + 1;
      const bal = computeCityFullDemandBalance(state, city, rivers);
      let stepChanged = false;

      // 1. Food: strictly 1 farm unless its hardCap physically cannot reach 95% of demand.
      const foodDemand = bal.demand.food ?? 0;
      const foodSupply = bal.supply.food ?? 0;
      if (foodDemand > 1e-4 && foodSupply < foodDemand * STARTING_SURVIVAL_MIN_RATIO) {
        let remSupply = foodSupply;
        const foodAssets = getAssets().filter(
          (a) => a.sector === 'farm' || a.sector === 'hydroponics'
        );
        for (const foodAsset of foodAssets) {
          const tile = getTileByHexId(state, foodAsset.hexId);
          const ev = evaluateAssetSite(state, city, foodAsset.sector, tile ?? null, rivers);
          if (!ev.valid || ev.outputPerUnit <= 1e-6) continue;
          // A hazard/season-crippled open farm is not worth expanding when a closed hydroponics dome is available.
          const envFactor =
            tile && getTileFertility(tile) > 1e-6
              ? ev.siteMult / getTileFertility(tile)
              : ev.siteMult;
          if (
            foodAsset.sector === 'farm' &&
            envFactor < FARM_ENV_FALLBACK_MULT &&
            findBestSurvivalHydroponicsTile() !== null
          ) {
            continue;
          }
          const addU = chooseTightAddUnits(foodDemand, remSupply, ev.outputPerUnit);
          if (addU > 0) {
            const prev = foodAsset.units;
            if (expandAsset(foodAsset, 0, ev.outputPerUnit, addU)) {
              stepChanged = true;
              remSupply += (foodAsset.units - prev) * ev.outputPerUnit;
            }
          }
        }
        if (remSupply < foodDemand * STARTING_SURVIVAL_MIN_RATIO) {
          const bestFarmTile = findBestSurvivalFarmTile();
          const farmEv = bestFarmTile
            ? evaluateAssetSite(state, city, 'farm', bestFarmTile, rivers)
            : null;
          const hydroTile = findBestSurvivalHydroponicsTile();
          const hydroEv = hydroTile
            ? evaluateAssetSite(state, city, 'hydroponics', hydroTile, rivers)
            : null;
          const farmViable =
            Boolean(bestFarmTile && farmEv?.valid && farmEv.outputPerUnit > 1e-6);
          const farmEnvFactor =
            bestFarmTile && farmEv && getTileFertility(bestFarmTile) > 1e-6
              ? farmEv.siteMult / getTileFertility(bestFarmTile)
              : farmEv?.siteMult ?? 0;
          const hydroViable =
            Boolean(hydroTile && hydroEv?.valid && hydroEv.outputPerUnit > 1e-6);
          let sector: AssetSector | null = null;
          let tile: HexTile | null = null;
          if (farmViable && farmEnvFactor >= FARM_ENV_FALLBACK_MULT) {
            sector = 'farm';
            tile = bestFarmTile;
          } else if (hydroViable) {
            sector = 'hydroponics';
            tile = hydroTile;
          } else if (farmViable) {
            sector = 'farm';
            tile = bestFarmTile;
          }
          if (tile && sector) {
            const ev = sector === 'farm' ? farmEv! : hydroEv!;
            if (ev.valid && ev.outputPerUnit > 1e-6) {
              const openU = Math.max(1, chooseTightAddUnits(foodDemand, remSupply, ev.outputPerUnit));
              const created = openAsset(sector, tile, 0, true, true, openU);
              if (created) {
                ensureStarterTileBuilding(tile, sector, true);
                connectStarterRoadTo(tile);
                stepChanged = true;
              }
            }
          }
        }
      } else if (foodDemand > 1e-4 && foodSupply < foodDemand * 1.0) {
        // Fine-tune the existing single food asset from 95-99.9% up to >=100% if it stays <=110%.
        const farm = getAssets().find(
          (a) => a.sector === 'farm' || a.sector === 'hydroponics'
        );
        if (farm) {
          const tile = getTileByHexId(state, farm.hexId);
          const ev = evaluateAssetSite(state, city, farm.sector, tile ?? null, rivers);
          if (ev.valid && ev.outputPerUnit > 1e-6) {
            const addU = chooseTightAddUnits(foodDemand, foodSupply, ev.outputPerUnit);
            if (addU > 0 && expandAsset(farm, 0, ev.outputPerUnit, addU)) {
              stepChanged = true;
            }
          }
        }
      }

      // 2. Energy: basic recycler scaled strictly to cover energy demand (no solar_panel unless zero ruins).
      const balAfterFood = computeCityFullDemandBalance(state, city, rivers);
      const energyDemand = balAfterFood.demand.energy ?? 0;
      const energySupply = balAfterFood.supply.energy ?? 0;
      if (energyDemand > 1e-4 && energySupply + 1e-4 < energyDemand) {
        const rec = getAssets().find((a) => a.sector === 'recycler');
        if (rec) {
          const perUnit = SECTOR_DEFS.recycler.energyProdPerUnit;
          const addU = Math.max(1, Math.ceil((energyDemand - energySupply) / perUnit));
          if (expandAsset(rec, 0, perUnit, addU)) {
            stepChanged = true;
          }
        } else if (cityTile) {
          const perUnit =
            SECTOR_DEFS.solar_panel.energyProdPerUnit * getSolarEfficiency(state.planet);
          const sp = getAssets().find((a) => a.sector === 'solar_panel');
          if (sp) {
            const addU = Math.max(1, Math.ceil((energyDemand - energySupply) / perUnit));
            if (expandAsset(sp, 0, perUnit, addU)) stepChanged = true;
          } else {
            const openU = Math.max(1, Math.ceil((energyDemand - energySupply) / perUnit));
            if (openAsset('solar_panel', cityTile, 0, false, true, openU)) stepChanged = true;
          }
        }
      }

      // 3. Water: strictly 1 water source (unless hardCap prevents reaching 95%), accounting for recycler water.
      const balAfterEnergy = computeCityFullDemandBalance(state, city, rivers);
      const waterDemand = balAfterEnergy.demand.water ?? 0;
      const waterSupply = balAfterEnergy.supply.water ?? 0;
      const waterAssets = getAssets().filter(
        (a) => a.sector === 'water' || a.sector === 'glacier_water' || a.sector === 'wind_water'
      );
      if (waterDemand > 1e-4 && waterSupply < waterDemand * STARTING_SURVIVAL_MIN_RATIO) {
        let remWater = waterSupply;
        for (const wa of waterAssets) {
          const tile = getTileByHexId(state, wa.hexId);
          const ev = evaluateAssetSite(state, city, wa.sector, tile ?? null, rivers);
          if (!ev.valid || ev.outputPerUnit <= 1e-6) continue;
          const addU = chooseTightAddUnits(waterDemand, remWater, ev.outputPerUnit);
          if (addU > 0) {
            const prev = wa.units;
            if (expandAsset(wa, 0, ev.outputPerUnit, addU)) {
              stepChanged = true;
              remWater += (wa.units - prev) * ev.outputPerUnit;
            }
          }
        }
        if (remWater < waterDemand * STARTING_SURVIVAL_MIN_RATIO) {
          const site = findBestSurvivalWaterSite();
          if (site) {
            const ev = evaluateAssetSite(state, city, site.sector, site.tile, rivers);
            const openU = Math.max(1, chooseTightAddUnits(waterDemand, remWater, ev.outputPerUnit));
            const created = openAsset(site.sector, site.tile, 0, true, true, openU);
            if (created) {
              ensureStarterTileBuilding(site.tile, site.sector, true);
              connectStarterRoadTo(site.tile);
              stepChanged = true;
            }
          }
        }
      } else if (waterDemand > 1e-4 && waterSupply < waterDemand * 1.0 && waterAssets.length > 0) {
        const wa = waterAssets[0];
        const tile = getTileByHexId(state, wa.hexId);
        const ev = evaluateAssetSite(state, city, wa.sector, tile ?? null, rivers);
        if (ev.valid && ev.outputPerUnit > 1e-6) {
          const addU = chooseTightAddUnits(waterDemand, waterSupply, ev.outputPerUnit);
          if (addU > 0 && expandAsset(wa, 0, ev.outputPerUnit, addU)) {
            stepChanged = true;
          }
        }
      }

      // 4. Logistics: scale truck_station strictly to cover survival asset demand.
      const balAfterWater = computeCityFullDemandBalance(state, city, rivers);
      const lisDemand = balAfterWater.demand.logistics ?? 0;
      const lisSupply = balAfterWater.supply.logistics ?? 0;
      if (lisDemand > 1e-4 && lisSupply + 1e-4 < lisDemand) {
        const ts = getAssets().find((a) => a.sector === 'truck_station');
        if (ts) {
          const perUnit = SECTOR_DEFS.truck_station.lisGenPerUnit;
          const addU = Math.max(1, Math.ceil((lisDemand - lisSupply) / perUnit));
          if (expandAsset(ts, 0, perUnit, addU)) {
            stepChanged = true;
          }
        }
      }

      if (!stepChanged) break;
      anyChange = true;
    }

    // Because recycler scaling for energy also adds ruin-water output in later iterations,
    // trim excess water-pump units so total water stays tightly inside 95%-110% of demand.
    const postBal = computeCityFullDemandBalance(state, city, rivers);
    const postWaterDemand = postBal.demand.water ?? 0;
    let postWaterSupply = postBal.supply.water ?? 0;
    if (postWaterDemand > 1e-4 && postWaterSupply > postWaterDemand * STARTING_SURVIVAL_MAX_RATIO) {
      const waterAssets = getAssets().filter(
        (a) => a.sector === 'water' || a.sector === 'glacier_water' || a.sector === 'wind_water'
      );
      for (const wa of waterAssets) {
        if (postWaterSupply <= postWaterDemand * STARTING_SURVIVAL_MAX_RATIO) break;
        const tile = getTileByHexId(state, wa.hexId);
        const ev = evaluateAssetSite(state, city, wa.sector, tile ?? null, rivers);
        if (!ev.valid || ev.outputPerUnit <= 1e-6) continue;
        const targetSupply = postWaterDemand * STARTING_SURVIVAL_TARGET_RATIO;
        const maxSupply = postWaterDemand * STARTING_SURVIVAL_MAX_RATIO;
        const minSupply = postWaterDemand * STARTING_SURVIVAL_MIN_RATIO;
        const dropToTarget = Math.floor((postWaterSupply - targetSupply) / ev.outputPerUnit);
        const dropToMax = Math.ceil((postWaterSupply - maxSupply) / ev.outputPerUnit);
        const dropMax =
          dropToMax > 0 &&
          dropToMax >= dropToTarget &&
          postWaterSupply - dropToMax * ev.outputPerUnit >= minSupply
            ? dropToMax
            : Math.max(0, dropToTarget);
        if (dropMax <= 0) continue;
        const newUnits = Math.max(0, wa.units - dropMax);
        const dropped = wa.units - newUnits;
        if (dropped <= 0) continue;
        if (newUnits === 0) {
          // Only drop the asset entirely if remaining supply (e.g. recycler ruins) still meets >=95% demand.
          if (postWaterSupply - wa.units * ev.outputPerUnit < postWaterDemand * STARTING_SURVIVAL_MIN_RATIO) {
            const safeDrop = Math.floor(
              (postWaterSupply - postWaterDemand * STARTING_SURVIVAL_MIN_RATIO) / ev.outputPerUnit
            );
            if (safeDrop <= 0 || wa.units - safeDrop < 1) continue;
            const prevUnits = wa.units;
            wa.units -= safeDrop;
            wa.equityCents = scaleEquityProportionally(wa.equityCents, wa.units, prevUnits);
            wa.cashCents = calcCash(city, wa.sector, wa.units);
            postWaterSupply -= (prevUnits - wa.units) * ev.outputPerUnit;
            anyChange = true;
          } else {
            state.assets = state.assets.filter((x) => x.id !== wa.id);
            postWaterSupply -= wa.units * ev.outputPerUnit;
            anyChange = true;
          }
        } else {
          const prevUnits = wa.units;
          wa.units = newUnits;
          wa.equityCents = scaleEquityProportionally(wa.equityCents, wa.units, prevUnits);
          wa.cashCents = calcCash(city, wa.sector, wa.units);
          postWaterSupply -= dropped * ev.outputPerUnit;
          anyChange = true;
        }
      }
      // If a water asset was removed, remove any auto-seeded tile building marker and unused road on that hex.
      const remainingWaterHexes = new Set(
        getAssets()
          .filter(
            (a) =>
              a.sector === 'water' ||
              a.sector === 'glacier_water' ||
              a.sector === 'wind_water' ||
              a.sector === 'farm' ||
              a.sector === 'hydroponics'
          )
          .map((a) => a.hexId)
          .filter(Boolean) as string[]
      );
      for (const tile of state.tiles) {
        if (tile.x === city.x && tile.y === city.y) continue;
        const hKey = hexKey(tile.x, tile.y);
        if (remainingWaterHexes.has(hKey)) continue;
        const hadAutoWater = tile.buildings.some(
          (b) =>
            b.id.startsWith(`init-${city.id}-`) &&
            (b.type === 'water_pump' || b.type === 'glacier_water_pump' || b.type === 'wind_catcher')
        );
        if (hadAutoWater) {
          tile.buildings = tile.buildings.filter(
            (b) =>
              !(
                b.id.startsWith(`init-${city.id}-`) &&
                (b.type === 'water_pump' || b.type === 'glacier_water_pump' || b.type === 'wind_catcher')
              )
          );
          if (tile.buildings.length === 0 && tile.owner === city.owner) {
            tile.road = 0;
            if (state.roadEdges) {
              applyRoadEdgeDelta(state, deleteRoadEdgeTier(state.roadEdges, city.x, city.y, tile.x, tile.y));
            }
          }
        }
      }
    }

    // Guarantee roads connect strictly to non-capital hexes holding starter food or water assets.
    for (const a of getAssets()) {
      if (
        a.hexId &&
        (a.sector === 'farm' ||
          a.sector === 'hydroponics' ||
          a.sector === 'water' ||
          a.sector === 'glacier_water' ||
          a.sector === 'wind_water')
      ) {
        const t = getTileByHexId(state, a.hexId);
        if (t && (t.x !== city.x || t.y !== city.y)) {
          connectStarterRoadTo(t);
        }
      }
    }

    const stockTurns = Math.max(0, opts?.stockTurns ?? STARTING_BALANCE_STOCK_TURNS);
    if (stockTurns > 0) {
      for (const asset of getAssets()) {
        const flows = computeAssetTurnFlows(state, asset);
        for (const [rk, perTurn] of Object.entries(flows.produced) as Array<[PhysicalResourceKey, number]>) {
          if (!perTurn || perTurn <= 0 || rk === 'coal') continue;
          if (asset.sector === 'recycler' && rk === 'iron') continue;
          depositProductionToCityWarehouse(state, city, asset, rk, perTurn * stockTurns, { isNeutral });
        }
      }
    }

    initializeCityClassesFromAssets(state, city);

    return {
      iterations,
      changed: anyChange,
      finalBalance: computeCityFullDemandBalance(state, city, rivers),
    };
  }

  for (let iter = 0; iter < maxIterations; iter++) {
    iterations = iter + 1;
    const bal = computeCityFullDemandBalance(state, city, rivers);
    let stepChanged = false;

    // --- Priority 1: Core Infrastructure & Vital (energy, water, food, logistics) ---
    // Energy is balanced first because solar is worker-efficient and powers every other sector.
    const energyTarget = (bal.demand.energy ?? 0) * bufferMult;
    const energyDeficit = energyTarget - (bal.supply.energy ?? 0);
    if (energyDeficit > 1e-4) {
      let remEnergy = energyDeficit;
      for (const sp of getAssets().filter((a) => a.sector === 'solar_panel')) {
        if (remEnergy <= 1e-4) break;
        const perUnit =
          SECTOR_DEFS.solar_panel.energyProdPerUnit * getSolarEfficiency(state.planet);
        const prev = sp.units;
        if (expandAsset(sp, remEnergy, perUnit)) {
          stepChanged = true;
          remEnergy -= (sp.units - prev) * perUnit;
        }
      }
      if (remEnergy > 1e-4 && cityTile) {
        // Fallback to fuel-free solar_panel so no gifted coal or timber is required on Turn 1.
        if (openAsset('solar_panel', cityTile, remEnergy, isNeutral)) {
          stepChanged = true;
        }
      }
    }

    const waterTarget = (bal.demand.water ?? 0) * bufferMult;
    const waterDeficit = waterTarget - (bal.supply.water ?? 0);
    if (waterDeficit > 1e-4) {
      if (scaleOrOpenResource(['glacier_water', 'water', 'wind_water'], waterDeficit, true)) {
        stepChanged = true;
      }
    }

    const foodTarget = (bal.demand.food ?? 0) * bufferMult;
    const foodDeficit = foodTarget - (bal.supply.food ?? 0);
    if (foodDeficit > 1e-4) {
      const hasClosedFoodSite = findRegionalTileForSector('hydroponics') !== null;
      const farmEnv = bestFarmEnvFactorForBalance();
      const orderedFoodSectors: AssetSector[] =
        hasClosedFoodSite && farmEnv < FARM_ENV_FALLBACK_MULT
          ? ['hydroponics', 'farm']
          : ['farm', 'hydroponics'];
      if (
        scaleOrOpenResource(orderedFoodSectors, foodDeficit, true, true, (asset, sector, ev) => {
          if (sector !== 'farm' || !hasClosedFoodSite) return false;
          const tile = getTileByHexId(state, asset.hexId);
          const fert = tile ? getTileFertility(tile) : 0;
          const envFactor = fert > 1e-6 ? ev.siteMult / fert : ev.siteMult;
          return envFactor < FARM_ENV_FALLBACK_MULT;
        })
      ) {
        stepChanged = true;
      }
    }

    const lisTarget = (bal.demand.logistics ?? 0) * bufferMult;
    const lisDeficit = lisTarget - (bal.supply.logistics ?? 0);
    if (lisDeficit > 1e-4) {
      let remLis = lisDeficit;
      for (const sector of ['city_logistics', 'truck_station', 'depot'] as AssetSector[]) {
        if (remLis <= 1e-4) break;
        const perUnit = SECTOR_DEFS[sector].lisGenPerUnit;
        if (perUnit <= 0) continue;
        for (const asset of getAssets().filter((a) => a.sector === sector)) {
          if (remLis <= 1e-4) break;
          const prev = asset.units;
          if (expandAsset(asset, remLis, perUnit)) {
            stepChanged = true;
            remLis -= (asset.units - prev) * perUnit;
          }
        }
      }
      // Do not auto-spawn starting urban city_logistics infrastructure; only scale existing logistics assets.
    }

    // --- Priority 2: Heating (after energy/water/food/logistics secure workforce) ---
    // Note: keep a small workforce reserve (~10%) while scaling labor-heavy recyclers for heat
    // so subsequent iterations can still scale energy/water/logistics as demand converges.
    const heatTarget = (bal.demand.heat ?? 0) * bufferMult;
    const heatDeficit = heatTarget - (bal.supply.heat ?? 0);
    if (heatDeficit > 1e-4) {
      let remHeat = heatDeficit;
      // Recyclers with remaining ruin fuel cover heat on ALL civ tiers without consuming extra fuel.
      const heatWorkerReserve = Math.round(availableWorkers * 0.1);
      for (const rec of getAssets().filter((a) => a.sector === 'recycler')) {
        if (remHeat <= 1e-4) break;
        const t = getTileByHexId(state, rec.hexId);
        if (!t?.ruins || (t.ruins.fuel ?? 0) <= 0) continue;
        const heatPerUnit = SECTOR_DEFS.recycler.heatOutputPerUnit ?? 0;
        if (heatPerUnit <= 0) continue;
        const freeForHeat = Math.max(0, availableWorkers - getWorkersUsed() - heatWorkerReserve);
        const maxHeatUnits = Math.floor(freeForHeat / SECTOR_DEFS.recycler.workersPerUnit);
        if (maxHeatUnits <= 0) break;
        const cappedDeficit = Math.min(remHeat, maxHeatUnits * heatPerUnit);
        const prev = rec.units;
        if (expandAsset(rec, cappedDeficit, heatPerUnit)) {
          stepChanged = true;
          remHeat -= (rec.units - prev) * heatPerUnit;
        }
      }
      if (remHeat > 1e-4) {
        const hp = getAssets().find((a) => a.sector === 'heating_plant');
        const hpOut = SECTOR_DEFS.heating_plant.heatOutputPerUnit ?? 0.45;
        if (hp) {
          const prev = hp.units;
          if (expandAsset(hp, remHeat, hpOut)) {
            stepChanged = true;
            remHeat -= (hp.units - prev) * hpOut;
          }
        } else if (cityTile && openAsset('heating_plant', cityTile, remHeat, false)) {
          stepChanged = true;
          remHeat = 0;
        }
      }
      // Heating fallback uses ONLY coal (never oil/liquid fuel, never gifted coal).
      if (remHeat > 1e-4) {
        const coalAssets = getAssets().filter((a) => a.sector === 'coal');
        if (coalAssets.length > 0 && scaleOrOpenResource(['coal'], remHeat / 2.0, false, false)) {
          stepChanged = true;
        }
      }
    }

    // --- Priority 3: Fuel & Raw Inputs (only if workers and sites remain) ---
    const fuelTarget = (bal.demand.fuel ?? 0) * bufferMult;
    const fuelDeficit = fuelTarget - (bal.supply.fuel ?? 0);
    if (fuelDeficit > 1e-4) {
      const hasOilSupply = getAssets().some((a) => a.sector === 'oil');
      if (hasOilSupply) {
        if (scaleOrOpenResource(['refinery'], fuelDeficit, isNeutral, true)) {
          stepChanged = true;
        }
      } else if ((bal.supply.food ?? 0) > (bal.demand.food ?? 0) * bufferMult) {
        if (scaleOrOpenResource(['biofuel_plant'], fuelDeficit, isNeutral, false)) {
          stepChanged = true;
        }
      }
    }

    for (const rawKey of ['oil', 'iron', 'coal'] as const) {
      const rawTarget = (bal.demand[rawKey] ?? 0) * bufferMult;
      const rawDeficit = rawTarget - (bal.supply[rawKey] ?? 0);
      if (rawDeficit > 1e-4) {
        const allowOpen = rawKey === 'oil' || rawKey === 'iron' || rawKey === 'coal';
        if (scaleOrOpenResource([rawKey], rawDeficit, isNeutral, allowOpen)) {
          stepChanged = true;
        }
      }
    }

    if (!stepChanged) break;
    anyChange = true;
  }

  const stockTurns = Math.max(0, opts?.stockTurns ?? STARTING_BALANCE_STOCK_TURNS);
  if (stockTurns > 0) {
    for (const asset of getAssets()) {
      const flows = computeAssetTurnFlows(state, asset);
      for (const [rk, perTurn] of Object.entries(flows.produced) as Array<[PhysicalResourceKey, number]>) {
        if (!perTurn || perTurn <= 0 || rk === 'coal') continue;
        if (asset.sector === 'recycler' && rk === 'iron') continue;
        depositProductionToCityWarehouse(state, city, asset, rk, perTurn * stockTurns, { isNeutral });
      }
    }
  }

  // Size starting social classes from finalized starting assets (+12% reserve).
  initializeCityClassesFromAssets(state, city);

  return {
    iterations,
    changed: anyChange,
    finalBalance: computeCityFullDemandBalance(state, city, rivers),
  };
}

export interface AssetFlowEntry {
  key: string;
  label: string;
  amount: number;
  kind: 'prod' | 'cons';
  resource?: PhysicalResourceKey;
  special?: 'energy' | 'heat' | 'lis' | 'credits';
}

export interface AssetTurnFlows {
  entries: AssetFlowEntry[];
  produced: Partial<Record<PhysicalResourceKey, number>>;
  consumed: Partial<Record<PhysicalResourceKey, number>>;
  energyProd: number;
  energyCons: number;
  heatProd: number;
  lisGen: number;
  lisDemand: number;
  creditsFromRuins: number;
  productivityPct: number;
  laborRatio: number;
  energyRatio: number;
  inputRatio: number;
  lisEff: number;
  siteMult: number;
}

/**
 * Computes ALL produced and consumed resources per turn for a PropertyAsset
 * at its actual size (or `unitsOverride`) and real operational productivity.
 */
export function computeAssetTurnFlows(
  state: GameState,
  asset: PropertyAsset,
  logistics?: LogisticsSnapshot,
  unitsOverride?: number,
  options?: { ignorePaused?: boolean }
): AssetTurnFlows {
  const def = SECTOR_DEFS[asset.sector];
  const city = state.cities.find((c) => c.id === asset.cityId);
  const tile = getTileByHexId(state, asset.hexId);
  const baseUnits = unitsOverride ?? asset.units;
  const loadMult = getAssetEffectiveLoadRatio(asset, city ? city.owner < 0 : false).effectiveRatio;
  const units = unitsOverride !== undefined ? baseUnits : baseUnits * loadMult;
  const paused = !options?.ignorePaused && isAssetPausedForTurn(asset);

  const site = city
    ? evaluateAssetSite(state, city, asset.sector, tile ?? null, undefined, asset.resource)
    : { valid: true, siteMult: 1, reserveRatio: 1, hardCap: null, outputPerUnit: def.outputPerUnit, energyNeedPerUnit: def.energyNeedPerUnit, distFromCity: 0 };
  const siteMult = site.valid ? site.siteMult : 0;
  const reserveRatio = site.reserveRatio;

  const wNeed = asset.lastWorkersNeeded ?? asset.units * def.workersPerUnit;
  const wAlloc = paused ? 0 : (asset.lastWorkersAllocated ?? wNeed);
  const laborRatio = paused ? 0 : wNeed > 0 ? Math.max(0, Math.min(1, wAlloc / wNeed)) : 1;

  const eNeedBasePerUnit = assetEnergyNeedPerUnit(asset.sector, reserveRatio);
  const eNeedPrev = asset.lastEnergyNeeded ?? asset.units * eNeedBasePerUnit * laborRatio;
  const eAllocPrev = paused ? 0 : (asset.lastEnergyAllocated ?? eNeedPrev);
  const energyRatio = paused ? 0 : eNeedPrev > 0 ? Math.max(0, Math.min(1, eAllocPrev / eNeedPrev)) : 1;

  const inputRatio = paused ? 0 : Math.max(0, Math.min(1, asset.lastInputRatio ?? 1));

  let lisEff = 1;
  if (!def.isUrban && tile && logistics?.hexes[hexKey(tile.x, tile.y)]) {
    lisEff = Math.max(0.15, Math.min(1, logistics.hexes[hexKey(tile.x, tile.y)].efficiency));
  } else if (asset.lastLisEff !== undefined) {
    lisEff = Math.max(0, Math.min(1, asset.lastLisEff));
  }

  const effectiveProdFactor = def.energyProdPerUnit > 0
    ? laborRatio * inputRatio
    : laborRatio * (def.energyNeedPerUnit > 0 ? energyRatio : 1) * inputRatio * lisEff;
  const productivityPct = paused ? 0 : Math.round(effectiveProdFactor * 100);

  const produced: Partial<Record<PhysicalResourceKey, number>> = {};
  const consumed: Partial<Record<PhysicalResourceKey, number>> = {};
  const entries: AssetFlowEntry[] = [];

  const scaleForInputs = paused
    ? 0
    : def.energyProdPerUnit > 0
      ? units * laborRatio * inputRatio
      : units * laborRatio * (def.energyNeedPerUnit > 0 ? energyRatio : 1) * inputRatio;

  let energyProd = 0;
  let energyCons = 0;
  let heatProd = 0;
  let lisGen = 0;
  let lisDemand = 0;
  let creditsFromRuins = 0;

  // Physical outputs
  if (units > 0 && !paused) {
    if (asset.sector === 'heating_plant') {
      heatProd = (def.heatOutputPerUnit ?? 0) * units * laborRatio * (def.energyNeedPerUnit > 0 ? energyRatio : 1);
    } else if (asset.sector === 'recycler' && tile) {
      const recTiles = getActiveRuinsTilesInRadius(state, tile, getRecyclerRadius(units));
      const adjBonus = getRecyclerAdjacencyBonus(state, tile);
      if (recTiles.some((t) => (t.ruins?.fuel ?? 0) > 0)) {
        heatProd = (def.heatOutputPerUnit ?? 0) * units * laborRatio * (def.energyNeedPerUnit > 0 ? energyRatio : 1);
      }
      const effUnits =
        units * laborRatio * (def.energyNeedPerUnit > 0 ? energyRatio : 1) * lisEff * (1 + adjBonus);
      const ext = computeRecyclerExtractionInRadius(recTiles, effUnits, computeRecyclerOutputFactors(city));
      for (const rk of RECYCLER_PHYSICAL_KEYS) {
        const val = ext.produced[rk] ?? 0;
        if (val > 0.005) produced[rk] = (produced[rk] ?? 0) + val;
      }
      creditsFromRuins = ext.creditsOutCents / 100;
    } else {
      const outRes: PhysicalResourceKey | null =
        asset.sector === 'deep_extractor' && asset.resource ? asset.resource : def.outputResource;
      if (outRes && def.outputPerUnit > 0) {
        let out = def.outputPerUnit * siteMult * units * laborRatio * (def.energyNeedPerUnit > 0 ? energyRatio : 1) * inputRatio * lisEff;
        if (def.depletable && tile?.deposit && tile.deposit.type === outRes) {
          out = Math.min(tile.deposit.reserves, out);
        }
        if (out > 0.005) {
          produced[outRes] = out;
        }
      }
    }

    // Energy production / consumption
    if (def.energyProdPerUnit > 0) {
      const solarMult = asset.sector === 'solar_panel' ? getSolarEfficiency(state.planet) : 1;
      energyProd = def.energyProdPerUnit * solarMult * units * laborRatio * inputRatio;
    }
    if (def.energyNeedPerUnit > 0) {
      energyCons = units * eNeedBasePerUnit * laborRatio;
    }

    // LIS generation / demand
    if (def.lisGenPerUnit > 0) {
      lisGen = def.lisGenPerUnit * units * laborRatio * (def.energyNeedPerUnit > 0 ? energyRatio : 1) * inputRatio;
    }
    if (def.lisDemandPerUnit > 0) {
      lisDemand = def.lisDemandPerUnit * units *
        (def.energyNeedPerUnit > 0 ? energyRatio : 1) * inputRatio;
    }

    // Physical inputs
    for (const [resKey, perUnit] of Object.entries(def.inputsPerUnit)) {
      if (!perUnit || perUnit <= 0) continue;
      const rk = resKey as PhysicalResourceKey;
      const used = scaleForInputs * perUnit;
      if (used > 0.005) {
        consumed[rk] = (consumed[rk] ?? 0) + used;
      }
    }
  }

  for (const [rk, amt] of Object.entries(produced) as Array<[PhysicalResourceKey, number]>) {
    if (amt > 0.005) {
      entries.push({ key: `prod:${rk}`, label: getPhysicalResourceShort(rk), amount: amt, kind: 'prod', resource: rk });
    }
  }
  if (creditsFromRuins > 0.05) {
    entries.push({ key: 'prod:credits', label: 'Кр', amount: creditsFromRuins, kind: 'prod', special: 'credits' });
  }
  if (heatProd > 0.005) {
    entries.push({ key: 'prod:heat', label: 'Тепло', amount: heatProd, kind: 'prod', special: 'heat' });
  }
  if (energyProd > 0.005) {
    entries.push({ key: 'prod:energy', label: 'Энерг.', amount: energyProd, kind: 'prod', special: 'energy' });
  }
  if (lisGen > 0.005) {
    entries.push({ key: 'prod:lis', label: 'Лог.', amount: lisGen, kind: 'prod', special: 'lis' });
  }

  for (const [rk, amt] of Object.entries(consumed) as Array<[PhysicalResourceKey, number]>) {
    if (amt > 0.005) {
      entries.push({ key: `cons:${rk}`, label: getPhysicalResourceShort(rk), amount: amt, kind: 'cons', resource: rk });
    }
  }
  if (energyCons > 0.005) {
    entries.push({ key: 'cons:energy', label: 'Энерг.', amount: energyCons, kind: 'cons', special: 'energy' });
  }
  if (lisDemand > 0.005) {
    entries.push({ key: 'cons:lis', label: 'Лог.', amount: lisDemand, kind: 'cons', special: 'lis' });
  }

  return {
    entries,
    produced,
    consumed,
    energyProd,
    energyCons,
    heatProd,
    lisGen,
    lisDemand,
    creditsFromRuins,
    productivityPct,
    laborRatio,
    energyRatio,
    inputRatio,
    lisEff,
    siteMult,
  };
}

export type ResourceBreakdownEntry = ResourceBreakdownItem;

export interface ResourceFlowBreakdownMap {
  publicSources: Partial<Record<PhysicalResourceKey, ResourceBreakdownEntry[]>>;
  publicSinks: Partial<Record<PhysicalResourceKey, ResourceBreakdownEntry[]>>;
  privateSources: Partial<Record<PhysicalResourceKey, ResourceBreakdownEntry[]>>;
  privateSinks: Partial<Record<PhysicalResourceKey, ResourceBreakdownEntry[]>>;
  /** True when at least one owned city uses a Turn-1 fallback estimate instead of recorded turn data. */
  hasForecast?: boolean;
}

/**
 * Aggregates per-source and per-sink resource flow breakdowns across all cities
 * owned by `faction` for ResourceStrip hover tooltips. Prefers the exact
 * breakdowns recorded during `runCityPropertyTurn` (`city.lastResourceFlowBreakdowns`)
 * so totals match `city.marketStats` directly; falls back to an accurate simulation
 * estimate only for cities that have not yet resolved their first turn.
 */
export function computeResourceFlowBreakdowns(
  state: GameState,
  faction: number,
  logistics?: LogisticsSnapshot
): ResourceFlowBreakdownMap {
  const pubSrc: Partial<Record<PhysicalResourceKey, ResourceBreakdownEntry[]>> = {};
  const pubSnk: Partial<Record<PhysicalResourceKey, ResourceBreakdownEntry[]>> = {};
  const privSrc: Partial<Record<PhysicalResourceKey, ResourceBreakdownEntry[]>> = {};
  const privSnk: Partial<Record<PhysicalResourceKey, ResourceBreakdownEntry[]>> = {};

  const push = (
    map: Partial<Record<PhysicalResourceKey, ResourceBreakdownEntry[]>>,
    rk: PhysicalResourceKey,
    entry: ResourceBreakdownEntry
  ) => {
    if (entry.amount <= 0.005) return;
    if (!map[rk]) map[rk] = [];
    map[rk]!.push(entry);
  };

  const ownedCities = state.cities.filter((c) => c.owner === faction);
  const unrecordedCities: City[] = [];
  const unrecordedCityById = new Map<string, City>();

  for (const city of ownedCities) {
    const rec = city.lastResourceFlowBreakdowns;
    if (rec) {
      const copyBucket = (
        src: Partial<Record<PhysicalResourceKey, ResourceBreakdownItem[]>>,
        dst: Partial<Record<PhysicalResourceKey, ResourceBreakdownEntry[]>>
      ) => {
        for (const [rk, list] of Object.entries(src) as Array<[PhysicalResourceKey, ResourceBreakdownItem[]]>) {
          if (!list) continue;
          for (const item of list) push(dst, rk, item);
        }
      };
      copyBucket(rec.publicSources, pubSrc);
      copyBucket(rec.publicSinks, pubSnk);
      copyBucket(rec.privateSources, privSrc);
      copyBucket(rec.privateSinks, privSnk);
    } else {
      unrecordedCities.push(city);
      unrecordedCityById.set(city.id, city);
    }
  }

  // Fallback estimate strictly for cities that have not yet completed a PropertyAsset turn (e.g. Turn 1).
  if (unrecordedCities.length > 0) {
    const cityHeatNeed = new Map<string, number>();
    const cityCivTier = new Map<string, CivTier>();
    const cityHeatFromPlants = new Map<string, number>();
    const cityHeatFromRecyclers = new Map<string, number>();
    for (const city of unrecordedCities) {
      const { marketPop } = getCityMarketPopulation(state, city);
      const civTier = computeAssetCityCivTier(state, city);
      const heatBal = computeCityHeatBalance(state, city, { marketPop, civTier });
      cityCivTier.set(city.id, civTier);
      cityHeatNeed.set(city.id, heatBal.heatDemand);
    }

    for (const asset of state.assets ?? []) {
      if (asset.units <= 0 || asset.paused) continue;
      const city = unrecordedCityById.get(asset.cityId);
      if (!city) continue;
      const def = SECTOR_DEFS[asset.sector];
      const shares = getOwnershipShares(asset.equityCents);
      const pubShare = Math.max(0, Math.min(1, shares.state));
      const privShare = Math.max(0, 1 - pubShare);
      const flows = computeAssetTurnFlows(state, asset, logistics);
      const detail = `${city.name} · ${asset.units} ед.${flows.productivityPct < 100 ? ` · КПД ${flows.productivityPct}%` : ''}`;

      if (asset.sector === 'recycler' && flows.heatProd > 0) {
        cityHeatFromRecyclers.set(city.id, (cityHeatFromRecyclers.get(city.id) ?? 0) + flows.heatProd);
      } else if (asset.sector === 'heating_plant' && flows.heatProd > 0) {
        cityHeatFromPlants.set(city.id, (cityHeatFromPlants.get(city.id) ?? 0) + flows.heatProd);
      }

      for (const [rk, amt] of Object.entries(flows.produced) as Array<[PhysicalResourceKey, number]>) {
        if (amt <= 0.01) continue;
        if (pubShare > 0.001) {
          push(pubSrc, rk, { label: def.name, detail, amount: amt * pubShare, tone: 'pos' });
        }
        if (privShare > 0.001) {
          push(privSrc, rk, { label: def.name, detail, amount: amt * privShare, tone: 'pos' });
        }
      }

      for (const [rk, amt] of Object.entries(flows.consumed) as Array<[PhysicalResourceKey, number]>) {
        if (amt <= 0.01) continue;
        const openPub = getWarehouseTotal(city, rk, 'state');
        const openPriv = getWarehouseTotal(city, rk, 'privateTotal');
        const totStock = openPub + openPriv;
        const pubFrac = totStock > 0 ? openPub / totStock : pubShare;
        const privFrac = 1 - pubFrac;
        if (pubFrac > 0.001) {
          push(pubSnk, rk, { label: def.name, detail, amount: amt * pubFrac, tone: 'neg' });
        }
        if (privFrac > 0.001) {
          push(privSnk, rk, { label: def.name, detail, amount: amt * privFrac, tone: 'neg' });
        }
      }
    }

    for (const city of unrecordedCities) {
      const popK = city.pop / 1000;
      const civTier = cityCivTier.get(city.id) ?? computeAssetCityCivTier(state, city);
      const tierMeta = CIV_TIER_META[civTier];
      const foodNeed = popK * 2.0;
      const waterNeed = popK * 1.0;
      const fuelNeed = popK * tierMeta.fuelPer1k;
      const heatNeed = cityHeatNeed.get(city.id) ?? 0;

      const addCitNeed = (rk: PhysicalResourceKey, qty: number, label: string) => {
        if (qty <= 0.01) return;
        const openPub = getWarehouseTotal(city, rk, 'state');
        const openPriv = getWarehouseTotal(city, rk, 'privateTotal');
        const tot = openPub + openPriv;
        const availQty = Math.min(qty, tot);
        if (availQty <= 0.01) return;
        const pubFrac = tot > 0 ? openPub / tot : 0;
        const privFrac = 1 - pubFrac;
        if (pubFrac > 0.001) push(pubSnk, rk, { label, detail: city.name, amount: availQty * pubFrac, tone: 'neg' });
        if (privFrac > 0.001) push(privSnk, rk, { label, detail: city.name, amount: availQty * privFrac, tone: 'neg' });
      };

      addCitNeed('food', foodNeed, 'Жители (еда)');
      addCitNeed('water', waterNeed, 'Жители (вода)');
      addCitNeed('fuel', fuelNeed, 'Жители (топливо)');

      // Mirror runCityPropertyTurn heating dispatch order (recyclers -> tier 3+ plant -> coal -> tier <3 plant).
      let remHeat = Math.max(0, heatNeed - (cityHeatFromRecyclers.get(city.id) ?? 0));
      const plantHeat = cityHeatFromPlants.get(city.id) ?? 0;
      if (civTier >= 3) remHeat = Math.max(0, remHeat - plantHeat);
      if (remHeat > 1e-4) {
        const coalAvail = getWarehouseTotal(city, 'coal', 'total');
        const coalUsed = Math.min(remHeat / 2.0, coalAvail);
        addCitNeed('coal', coalUsed, 'Отопление города (уголь)');
        remHeat = Math.max(0, remHeat - coalUsed * 2.0);
      }
    }
  }

  const sortMap = (map: Partial<Record<PhysicalResourceKey, ResourceBreakdownEntry[]>>) => {
    for (const key of Object.keys(map) as PhysicalResourceKey[]) {
      map[key]?.sort((a, b) => b.amount - a.amount);
    }
  };
  sortMap(pubSrc);
  sortMap(pubSnk);
  sortMap(privSrc);
  sortMap(privSnk);

  return {
    publicSources: pubSrc,
    publicSinks: pubSnk,
    privateSources: privSrc,
    privateSinks: privSnk,
    hasForecast: unrecordedCities.length > 0,
  };
}

export { ASSET_SECTOR_LIST, totalEquityCents };
