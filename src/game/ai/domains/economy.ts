import {
  attemptPoliceInvestmentForClass,
  checkAssetMaterialCost,
  closeAssetAndLiquidate,
  estimateLocalMaterialChargeCents,
  estimateStagedMaterialSupportedCostCents,
  estimateStagedNextMilestoneCostCents,
  estimateStagedRemainingCostCents,
  evaluateAssetSite,
  finalizePoliceInvestmentTelemetry,
  findUnfinishedConstructionForTarget,
  getAssetExpandCooldownRemaining,
  getTileByHexId,
  getCriticalStateSteelReserveUnitsForOpen,
  checkChainedProductionPreflight,
  canOpenChainedSector,
  getConstructionBlockedMaterial,
  getStagedAvailableMaterialUnits,
  getStagedNextMilestoneMaterialUnits,
  getStagedOpenInputFailureBlock,
  getTotalPrivateInvestFreeCents,
  INVEST_POOL_RESERVE_FLOORS_CENTS,
  evaluateStateOrServiceMarginGate,
  getFactoryExpandBlockReason,
  isAssetInStarterLossProtection,
  isChainBlockedWithoutRawInput,
  isExpensiveNonCoreSector,
  isHitechFabBlockedBySteelPriority,
  isHitechFabSector,
  isProjectFrozenUnprofitable,
  isSectorSurplusAutoPauseBlockedForOwner,
  isServiceAssetSector,
  isSoleVitalSourceAtRisk,
  isSteelChainMillSector,
  recordStagedOpenInputFailure,
  resolveStagedOpenDeficitResource,
  MIN_STATE_SERVICE_OPTION_UTILITY,
  PROPERTY_ENGINE_OPS,
  type CityTurnSummary,
} from '../../propertyEconomy';
import { createPropertyIntentExecutor, type PropertyIntentExecutor } from '../intentExecutor';
import {
  computeAssetMaterialCost,
  expansionRangeCostCents,
  getAssetHardCap,
  getBaseMarketPriceCents,
  getCityMarketPriceCents,
  SECTOR_DEFS,
  unitCostCents,
  PHYSICAL_RESOURCE_KEYS,
  RAW_MARKET_PRICES,
  MAX_ACTIVE_PRIVATE_CONSTRUCTIONS_PER_CITY,
  PRIVATE_CONSTRUCTION_FROZEN_AUTO_CANCEL_TURNS,
  PRIVATE_CONSTRUCTION_PROGRESS_RESET_BPS,
  PRIVATE_CONSTRUCTION_STALL_FREEZE_TURNS,
  INVEST_BUFFER_IDLE_TIMEOUT_TURNS,
  INVEST_MAX_STEP_UNITS,
} from '../../constants';
import { ASSET_ENTRIES } from '../../catalog/assets';
import { getAssetCatalogIndexes } from '../../catalog/indexes';
import { getBuilderWageMultiplier } from '../../wages';
import { getPlanetBuildCostMult } from '../../planet/modifiers';
import { getLiveOwnerKeys, toStockUnits } from '../../warehouse';
import {
  ensureStateMoneyCents,
  getOwnerWallet,
  getWalletBalanceCents,
  splitProportionalCents,
  type WalletRef,
} from '../../money';
import { isSiteRoadReachable } from '../../roadNetwork';
import { hexKey } from '../../hexMath';
import type {
  AssetConstruction,
  AssetSector,
  City,
  EquityMap,
  GameState,
  MoneyTransferRecord,
  OwnerKey,
  PhysicalResourceKey,
  PropertyAsset,
  SocialClassKey,
} from '../../types';
import type { FreshOutputRegistry } from '../../warehouse';
import type { PropertyIntent } from '../intents';
import {
  planCityEconomy,
  getAssetExpandBlockReason,
  isAssetInStrongSurplus,
  type CatalogPlannerOptions,
  type PlannerOption,
} from '../planner';
import { appendAiDecisionRecord, OPEN_REJECTED_JOURNAL_REPEAT_TURNS } from '../journal';
import { createDecisionRng } from '../rng';

export interface CatalogPolicyOptions {
  ledger?: MoneyTransferRecord[];
  allowStateInvestment: boolean;
  stateInvestMaxBudgetCents?: number;
  openJobsTotal?: number;
  summary?: CityTurnSummary;
  logisticsSnapshot?: unknown;
  ownerLossCallShortfallCents?: Partial<Record<OwnerKey, number>>;
  freshOutput?: FreshOutputRegistry;
  civTier?: number;
  earlySteelChainReserveUnits?: number;
  earlyCgfReserveUnits?: number;
  intentObserver?: (intent: PropertyIntent) => void;
  profile?: CatalogPlannerOptions['profile'];
  suppressJournal?: boolean;
  startupBootstrap?: boolean;
  /** Classes that could not pay their base consumption this turn: no new private investment / co_invest. */
  blockedPrivateInvestClasses?: readonly SocialClassKey[];
}

export interface CatalogPolicyResult {
  investedCents: number;
  expandedCount: number;
  openedCount: number;
}

const CLASS_ORDER: SocialClassKey[] = ['workers', 'specialists', 'elites'];

const PRIVATE_OPEN_RETRY_COOLDOWN_TURNS = 8;
/** Short pause before retrying co-investment for the same object after a rollback. */
const CO_INVEST_ROLLBACK_COOLDOWN_TURNS = 2;
/** Minimum rollback amount; smaller dust (e.g. 0.07–0.13 Cr) must not spam co_invest_rollback ledger entries. */
const CO_INVEST_ROLLBACK_MIN_CENTS = 25;

function isCoInvestRollbackDust(cents: number): boolean {
  return cents > 0 && cents < CO_INVEST_ROLLBACK_MIN_CENTS;
}

function getCityCoInvestCooldownUntil(city: City, key: string): number {
  return Math.max(0, Math.trunc(city.coInvestCooldownUntil?.[key] ?? 0));
}

function setCityCoInvestCooldown(city: City, key: string, turn: number): void {
  if (!city.coInvestCooldownUntil) city.coInvestCooldownUntil = {};
  city.coInvestCooldownUntil[key] = Math.max(
    city.coInvestCooldownUntil[key] ?? 0,
    turn + CO_INVEST_ROLLBACK_COOLDOWN_TURNS
  );
}

function constructionExists(state: GameState, constructionId: string): boolean {
  return (state.assetConstructions ?? []).some((c) => c.id === constructionId);
}

function setConstructionCoInvestCooldown(
  exec: PropertyIntentExecutor,
  state: GameState,
  constructionId: string,
  turn: number
): void {
  if (!constructionExists(state, constructionId)) return;
  exec.updateConstruction(constructionId, {
    coInvestCooldownUntilTurn: turn + CO_INVEST_ROLLBACK_COOLDOWN_TURNS,
  });
}

function setAssetCoInvestCooldown(
  exec: PropertyIntentExecutor,
  assetId: string,
  turn: number
): void {
  exec.updateAsset(
    assetId,
    { coInvestCooldownUntilTurn: turn + CO_INVEST_ROLLBACK_COOLDOWN_TURNS },
    'co_invest_cooldown'
  );
}

function stagedConstructionHasMaterialsForNextStep(
  state: GameState,
  city: City,
  c: AssetConstruction
): boolean {
  for (const resource of PHYSICAL_RESOURCE_KEYS) {
    const required = getStagedNextMilestoneMaterialUnits(
      c,
      resource,
      PRIVATE_CONSTRUCTION_PROGRESS_RESET_BPS
    );
    if (required <= 1e-6) continue;
    const available = getStagedAvailableMaterialUnits(state, city, c, resource);
    if (available + 1e-6 < required) return false;
  }
  return true;
}

function isPrivateSectorCooldownActive(city: City, sector: AssetSector, turn: number): boolean {
  const until = city.privateSectorCooldownUntil?.[sector] ?? 0;
  return until > turn;
}

function setPrivateOpenRetryCooldown(
  city: City,
  sector: AssetSector,
  turn: number,
  turns = PRIVATE_OPEN_RETRY_COOLDOWN_TURNS
): void {
  if (!city.privateSectorCooldownUntil) city.privateSectorCooldownUntil = {};
  city.privateSectorCooldownUntil[sector] = Math.max(
    city.privateSectorCooldownUntil[sector] ?? 0,
    turn + Math.max(1, Math.trunc(turns))
  );
}

function getStagedOpenBlockDiagnostic(
  state: GameState,
  city: City,
  sector: AssetSector,
  owner: OwnerKey,
  reason: string
): string | undefined {
  if (!isSteelChainMillSector(sector)) return undefined;
  const turn = state.turn ?? 1;
  switch (reason) {
    case 'private_cooldown': {
      const until = city.privateSectorCooldownUntil?.[sector] ?? turn;
      return `private_cooldown: ${sector} на паузе до хода ${until}`;
    }
    case 'city_open_limit':
      return `one_open_per_city_per_turn: ${sector} не открыт: лимит открытий в городе за ход`;
    case 'construction_limit':
      return `private_construction_limit: ${sector} не открыт: лимит активных частных строек (${countPrivateConstructions(state, city.id)}/${MAX_ACTIVE_PRIVATE_CONSTRUCTIONS_PER_CITY})`;
    case 'no_road':
      return `disconnected: ${sector} не открыт: участок не подключён к дорожной сети`;
    case 'chained_preflight':
      return `chained_preflight: ${sector} не открыт: не пройдена проверка производственной цепочки`;
    case 'chained_disconnected':
      return `disconnected: ${sector} не открыт: цепочка железа/угля не подключена к логистике`;
    case 'chained_no_free_coal':
      return `no_free_coal: ${sector} не открыт: нет свободного угля`;
    case 'material_unbuyable':
    case 'materials':
      return `insufficient_materials: ${sector} не открыт: не хватает доступных материалов (${owner})`;
    case 'budget':
      return `insufficient_budget: ${sector} не открыт: недостаточно бюджета для запуска (${owner})`;
    default:
      return undefined;
  }
}

function emptyEquity(): EquityMap {
  return { state: 0, workers: 0, specialists: 0, elites: 0 };
}

function reserveFloor(owner: OwnerKey): number {
  return INVEST_POOL_RESERVE_FLOORS_CENTS[owner] ?? 0;
}

function walletRefForOwner(city: City, owner: OwnerKey, faction: number): WalletRef | null {
  if (owner === 'state') {
    if (city.owner < 0 || faction < 0) return null;
    return { kind: 'state', faction };
  }
  return getOwnerWallet(city, owner);
}

function freeWalletCents(state: GameState, city: City, owner: OwnerKey): number {
  const wallet = walletRefForOwner(city, owner, city.owner);
  if (!wallet) return 0;
  return Math.max(0, getWalletBalanceCents(state, wallet) - reserveFloor(owner));
}

function isPrivateInvestBlocked(
  owner: OwnerKey | null | undefined,
  opts: Pick<CatalogPolicyOptions, 'blockedPrivateInvestClasses'>
): boolean {
  if (!owner || owner === 'state') return false;
  return Boolean(opts.blockedPrivateInvestClasses?.includes(owner as SocialClassKey));
}

function ownerSpendBudget(
  state: GameState,
  city: City,
  owner: OwnerKey,
  privateShare: number
): number {
  const free = freeWalletCents(state, city, owner);
  if (owner === 'state') {
    const wallet = walletRefForOwner(city, 'state', city.owner);
    if (!wallet) return 0;
    const bal = getWalletBalanceCents(state, wallet);
    return Math.max(0, Math.floor(Math.max(0, bal - reserveFloor('state')) * 0.25));
  }
  return Math.max(0, Math.floor(free * privateShare));
}

function materialAccessFor(owner: OwnerKey, criticalSteelReserve = 0) {
  return {
    enforceStateSaleFlag: owner !== 'state',
    allowStateSurplusAboveReserve: true,
    privateKeysFirst: true,
    criticalStateSteelReserveUnits: Math.max(0, Math.trunc(criticalSteelReserve)),
    preservePrivateSteel: false,
  };
}

function materialUnitsMap(mat: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, qty] of Object.entries(mat ?? {})) {
    const field = `required${key.charAt(0).toUpperCase()}${key.slice(1)}Units`;
    out[field] = toStockUnits(Math.max(0, Number(qty) || 0));
  }
  return out;
}

function criticalSteelReserveUnitsForOpen(
  state: GameState,
  city: City,
  openingSector: AssetSector
): number {
  return getCriticalStateSteelReserveUnitsForOpen(state, city, openingSector);
}

function sectorDefExists(sector: AssetSector): boolean {
  return Object.prototype.hasOwnProperty.call(SECTOR_DEFS, sector);
}

function tileForOption(state: GameState, city: City, option: PlannerOption) {
  if (option.tile) return state.tiles[option.tile.y * state.width + option.tile.x] ?? null;
  if (option.sector && SECTOR_DEFS[option.sector]?.isUrban) {
    return state.tiles[city.y * state.width + city.x] ?? null;
  }
  return null;
}

function countPrivateConstructions(state: GameState, cityId: string): number {
  let count = 0;
  for (const c of state.assetConstructions ?? []) {
    if (c.cityId === cityId && c.origin === 'private_ai' && c.status === 'active') count++;
  }
  for (const o of state.pendingAssetOrders ?? []) {
    if (o.cityId === cityId && (o.ownerKey ?? o.owner) !== 'state') count++;
  }
  return count;
}

function hasIncompleteRawChain(state: GameState, city: City): boolean {
  const rawKeys = new Set(Object.keys(RAW_MARKET_PRICES));
  const assets = (state.assets ?? []).filter((a) => a.cityId === city.id && a.units > 0 && !a.paused);
  const presentSectors = new Set(assets.map((a) => a.sector));
  const produced = new Set<string>();
  for (const a of assets) {
    const e = ASSET_ENTRIES[a.sector];
    if (!e) continue;
    for (const key of Object.keys(e.io.outputsPerUnit ?? {})) produced.add(key);
    if (e.outputResource) produced.add(e.outputResource);
  }
  for (const entry of getAssetCatalogIndexes().entries) {
    if (presentSectors.has(entry.id)) continue;
    const ins = Object.keys(entry.io.inputsPerUnit ?? {});
    if (ins.length < 2 || !ins.every((k) => rawKeys.has(k))) continue;
    if (ins.some((k) => produced.has(k))) return true;
  }
  return false;
}

function planCoInvestment(
  state: GameState,
  city: City,
  lead: SocialClassKey,
  leadDesiredCents: number,
  requiredTotalCents: number,
  blockedClasses?: readonly SocialClassKey[]
): { contributions: Partial<Record<SocialClassKey, number>>; hasOthers: boolean } | null {
  if (blockedClasses?.includes(lead)) return null;
  const total = Math.max(1, Math.trunc(requiredTotalCents));
  const leadFree = freeWalletCents(state, city, lead);
  const leadCents = Math.max(0, Math.min(Math.trunc(leadDesiredCents), leadFree, total));
  const missing = total - leadCents;
  if (missing <= 0) return { contributions: { [lead]: leadCents }, hasOthers: false };
  const live = getLiveOwnerKeys(city, { includeState: false, state });
  const others = CLASS_ORDER.filter(
    (ck) => ck !== lead && live.includes(ck) && !blockedClasses?.includes(ck)
  );
  const weights = emptyEquity();
  let totalWeight = 0;
  const freeMap: Partial<Record<SocialClassKey, number>> = {};
  for (const ck of others) {
    const free = freeWalletCents(state, city, ck);
    freeMap[ck] = free;
    if (free > 0) {
      weights[ck] = free;
      totalWeight += free;
    }
  }
  if (totalWeight < missing) return null;
  const split = splitProportionalCents(missing, weights, { order: others, fallbackOrder: others });
  const contributions: Partial<Record<SocialClassKey, number>> = { [lead]: leadCents };
  let allocated = 0;
  for (const ck of others) {
    const free = freeMap[ck] ?? 0;
    const take = Math.min(Math.max(0, Math.trunc(split[ck] ?? 0)), free);
    if (take > 0) {
      contributions[ck] = take;
      allocated += take;
    }
  }
  let residual = missing - allocated;
  for (const ck of others) {
    if (residual <= 0) break;
    const free = freeMap[ck] ?? 0;
    const used = contributions[ck] ?? 0;
    const room = Math.max(0, free - used);
    if (room <= 0) continue;
    const add = Math.min(residual, room);
    contributions[ck] = used + add;
    allocated += add;
    residual -= add;
  }
  if (allocated < missing) return null;
  const hasOthers = others.some((ck) => (contributions[ck] ?? 0) > 0);
  return { contributions, hasOthers };
}

function collectCoInvestToLead(
  state: GameState,
  city: City,
  exec: PropertyIntentExecutor,
  lead: SocialClassKey,
  contributions: Partial<Record<SocialClassKey, number>>,
  tag: string,
  ledger?: MoneyTransferRecord[]
): { ok: boolean; applied: Partial<Record<SocialClassKey, number>> } {
  const leadWallet: WalletRef = { kind: 'investPool', cityId: city.id, classKey: lead };
  const applied: Partial<Record<SocialClassKey, number>> = {};
  for (const ck of CLASS_ORDER) {
    if (ck === lead) continue;
    const amt = Math.max(0, Math.trunc(contributions[ck] ?? 0));
    if (amt <= 0) continue;
    const paid = exec.transfer(
      { kind: 'investPool', cityId: city.id, classKey: ck },
      leadWallet,
      amt,
      `co_invest:${tag}:${ck}`,
      { capToAvailable: true, ledger }
    );
    if (paid < amt) {
      if (paid > 0 && !isCoInvestRollbackDust(paid)) {
        exec.transfer(leadWallet, { kind: 'investPool', cityId: city.id, classKey: ck }, paid, `co_invest_rollback:${tag}:${ck}`, {
          capToAvailable: true,
          ledger,
        });
      }
      for (const [k, v] of Object.entries(applied) as Array<[SocialClassKey, number]>) {
        if (isCoInvestRollbackDust(v)) continue;
        exec.transfer(leadWallet, { kind: 'investPool', cityId: city.id, classKey: k }, v, `co_invest_rollback:${tag}:${k}`, {
          capToAvailable: true,
          ledger,
        });
      }
      return { ok: false, applied: {} };
    }
    applied[ck] = paid;
  }
  return { ok: true, applied };
}

function rollbackCollected(
  exec: PropertyIntentExecutor,
  city: City,
  lead: SocialClassKey,
  applied: Partial<Record<SocialClassKey, number>>,
  tag: string,
  ledger?: MoneyTransferRecord[]
): void {
  const leadWallet: WalletRef = { kind: 'investPool', cityId: city.id, classKey: lead };
  for (const ck of CLASS_ORDER) {
    if (ck === lead) continue;
    const amt = Math.max(0, Math.trunc(applied[ck] ?? 0));
    if (amt <= 0 || isCoInvestRollbackDust(amt)) continue;
    exec.transfer(leadWallet, { kind: 'investPool', cityId: city.id, classKey: ck }, amt, `co_invest_rollback:${tag}:${ck}`, {
      capToAvailable: true,
      ledger,
    });
  }
}

function startStagedPrivateConstruction(
  state: GameState,
  city: City,
  exec: PropertyIntentExecutor,
  option: PlannerOption,
  budgetCents: number,
  owner: OwnerKey,
  opts: CatalogPolicyOptions,
  criticalSteelReserve = 0
): { ok: boolean; spentCents: number; completed: boolean } {
  if (owner === 'state') return { ok: false, spentCents: 0, completed: false };
  if (isPrivateInvestBlocked(owner, opts)) {
    return { ok: false, spentCents: 0, completed: false };
  }
  if (
    option.sector &&
    isHitechFabSector(option.sector) &&
    isHitechFabBlockedBySteelPriority(state, city, opts.summary)
  ) {
    return { ok: false, spentCents: 0, completed: false };
  }
  if (
    option.sector &&
    !opts.startupBootstrap &&
    isSectorSurplusAutoPauseBlockedForOwner(city, option.sector, owner)
  ) {
    return { ok: false, spentCents: 0, completed: false };
  }
  if (countPrivateConstructions(state, city.id) >= MAX_ACTIVE_PRIVATE_CONSTRUCTIONS_PER_CITY) {
    return { ok: false, spentCents: 0, completed: false };
  }
  if (
    !opts.startupBootstrap &&
    getTotalPrivateInvestFreeCents(state, city) < Math.max(0, option.costCents)
  ) {
    return { ok: false, spentCents: 0, completed: false };
  }
  const sector = option.sector!;
  const tile = tileForOption(state, city, option);
  const x = tile?.x ?? city.x;
  const y = tile?.y ?? city.y;
  const hex = option.tile?.hexId ?? null;
  if (findUnfinishedConstructionForTarget(state, city.id, 'open', { hexId: hex, sector })) {
    return { ok: false, spentCents: 0, completed: false };
  }
  if (!sectorDefExists(sector)) return { ok: false, spentCents: 0, completed: false };
  const sectorDef = SECTOR_DEFS[sector];
  const starterUnits = option.units > 0 ? option.units : sectorDef.starterUnits;
  if (!opts.startupBootstrap) {
    const recentInputBlock = getStagedOpenInputFailureBlock(
      state,
      city,
      owner,
      sector,
      starterUnits,
      state.turn ?? 1
    );
    if (recentInputBlock.blocked) {
      return { ok: false, spentCents: 0, completed: false };
    }
  }
  const materialCheck = checkAssetMaterialCost(
    city,
    owner,
    sector,
    starterUnits,
    true,
    state,
    x,
    y,
    0,
    1,
    materialAccessFor(owner, criticalSteelReserve)
  );
  const creditCents = Math.max(0, option.costCents - option.materialCostCents);
  const construction = exec.createAssetConstruction({
    cityId: city.id,
    faction: city.owner,
    origin: 'private_ai',
    kind: 'open',
    sector,
    hexId: hex,
    x,
    y,
    resource: option.resource as any,
    hardCap: null,
    targetUnits: starterUnits,
    baseUnits: 0,
    reserveRatio: 1,
    owner,
    totalCreditsCents: creditCents,
    ...(materialUnitsMap(materialCheck.cost as any) as any),
  });
  const adv = exec.advanceAssetConstruction(construction, {
    ledger: opts.ledger,
    freshOutput: opts.freshOutput,
    summary: opts.summary,
    maxBudgetCents: Math.max(0, budgetCents),
    reserveFloorCents: 0,
    criticalStateSteelReserveUnits: criticalSteelReserve,
    requireMinFirstInstallment: true,
    allowRemoteSteel: true,
  });
  if (!adv.progressed) {
    const blockedResource = getConstructionBlockedMaterial(adv.waitReason);
    if (blockedResource) {
      recordStagedOpenInputFailure(
        city,
        sector,
        blockedResource,
        state.turn ?? 1
      );
    }
    // A steel_mill can legitimately wait for its first steel delivery after the
    // iron/coal chain links exist. Keeping the staged order preserves the chain
    // launch instead of falling back to the misleading "awaiting launch" state;
    // the regular stall/frozen timeout still cleans up orders that never progress.
    if (!isSteelChainMillSector(sector) || adv.completed) {
      exec.removeConstruction(construction.id);
      return { ok: false, spentCents: 0, completed: false };
    }
    clearPendingSiteTarget(city, sector, x, y);
    return {
      ok: true,
      spentCents: adv.paidCreditsCents + adv.paidMaterialCents,
      completed: false,
    };
  }
  clearPendingSiteTarget(city, sector, x, y);
  return {
    ok: true,
    spentCents: adv.paidCreditsCents + adv.paidMaterialCents,
    completed: Boolean(adv.completed),
  };
}

function executeOpenOption(
  state: GameState,
  city: City,
  exec: PropertyIntentExecutor,
  option: PlannerOption,
  budgetCents: number,
  opts: CatalogPolicyOptions,
  openedInCityThisTurn = 0
): { ok: boolean; spentCents: number; completed: boolean; blockReason?: string } {
  const turn = state.turn ?? 1;
  const owner = option.owner;
  const sector = option.sector!;
  const fail = (
    blockReason: string,
    requiredFullCents = option.costCents,
    applyCooldown = false
  ): { ok: boolean; spentCents: number; completed: boolean; blockReason: string } => {
    if (
      applyCooldown &&
      owner !== 'state' &&
      isExpensiveNonCoreSector(sector, requiredFullCents)
    ) {
      setPrivateOpenRetryCooldown(city, sector, turn);
    }
    const steelDiag = getStagedOpenBlockDiagnostic(state, city, sector, owner, blockReason);
    if (steelDiag) city.steelChainOpenBlockReason = steelDiag;
    return { ok: false, spentCents: 0, completed: false, blockReason };
  };
  if (owner !== 'state' && isPrivateInvestBlocked(owner, opts)) {
    return fail('base_unaffordable');
  }
  if (isHitechFabSector(sector) && isHitechFabBlockedBySteelPriority(state, city, opts.summary)) {
    return fail('steel_deficit_priority');
  }
  if (
    !opts.startupBootstrap &&
    isSectorSurplusAutoPauseBlockedForOwner(city, sector, owner)
  ) {
    return fail('strong_surplus');
  }
  if (openedInCityThisTurn >= 1) {
    return fail('city_open_limit');
  }
  if (owner !== 'state' && isPrivateSectorCooldownActive(city, sector, turn)) {
    return fail('private_cooldown');
  }
  const tile = tileForOption(state, city, option);
  if (!tile) return fail('no_tile');
  const wallet = walletRefForOwner(city, owner, city.owner);
  if (!wallet) return fail('no_wallet');
  if (!sectorDefExists(sector)) return fail('no_sector_def');
  if (!opts.startupBootstrap) {
    const marginGate = evaluateStateOrServiceMarginGate({
      state,
      city,
      sector,
      tile,
      existingAsset: null,
      owner,
    });
    if (!marginGate.allowed) return fail(marginGate.reason ?? 'unprofitable');
    if (
      isServiceAssetSector(sector) &&
      option.utility < MIN_STATE_SERVICE_OPTION_UTILITY
    ) {
      return fail('low_utility');
    }
    const recentInputBlock = getStagedOpenInputFailureBlock(
      state,
      city,
      owner,
      sector,
      option.units > 0 ? option.units : SECTOR_DEFS[sector].starterUnits,
      turn
    );
    if (recentInputBlock.blocked) return fail('recent_input_deficit', option.costCents, true);
  }
  const def = SECTOR_DEFS[sector];
  const x = tile.x;
  const y = tile.y;
  const openHexId = def.isUrban ? null : hexKey(x, y);
  if (findUnfinishedConstructionForTarget(state, city.id, 'open', { hexId: openHexId, sector })) {
    return fail('construction_in_progress');
  }
  const chainedPreflight = checkChainedProductionPreflight(state, city, sector, {
    summary: opts.summary,
    forState: owner === 'state',
  });
  if (!chainedPreflight.ok) return fail('chained_preflight', option.costCents, true);
  const chainedGate = canOpenChainedSector(state, city, sector, opts.logisticsSnapshot, opts.summary);
  if (!chainedGate.ok) {
    const reason =
      chainedGate.reason === 'disconnected'
        ? 'chained_disconnected'
        : chainedGate.reason === 'no_free_coal'
          ? 'chained_no_free_coal'
          : 'chained_preflight';
    return fail(reason, option.costCents, true);
  }
  const starterUnits = option.units > 0 ? option.units : def.starterUnits;
  const creditCents = Math.max(0, option.costCents - option.materialCostCents);
  const criticalReserve = criticalSteelReserveUnitsForOpen(state, city, sector);
  const materialAccess = materialAccessFor(owner, criticalReserve);
  const matCheck = checkAssetMaterialCost(
    city,
    owner,
    sector,
    starterUnits,
    true,
    state,
    x,
    y,
    0,
    1,
    materialAccess
  );
  if (
    !def.isUrban &&
    city.owner >= 0 &&
    (x !== city.x || y !== city.y) &&
    !isSiteRoadReachable(state, city.owner, x, y)
  ) {
    return fail('no_road', option.costCents, true);
  }
  const materialCharge = estimateLocalMaterialChargeCents(
    city,
    owner,
    matCheck.cost,
    state,
    wallet,
    opts.freshOutput,
    materialAccess
  );
  const materialsAvailable = matCheck.ok && (matCheck.remoteSteel ?? 0) <= 0.01;
  const materialBuyable = materialCharge !== Number.MAX_SAFE_INTEGER;
  const estimatedCharge = materialBuyable
    ? materialCharge
    : Object.entries(matCheck.cost).reduce((sum, [key, qty]) => {
        if (!qty) return sum;
        const isPhysical = (PHYSICAL_RESOURCE_KEYS as readonly string[]).includes(key);
        return sum + (isPhysical ? qty * getCityMarketPriceCents(city, key as any) : 0);
      }, 0);
  const requiredFull = creditCents + estimatedCharge;

  // Check ALL blocking material/affordability/limit conditions BEFORE pulling co-investment
  // from other classes' investPool wallets so blocked open_core attempts never churn transfers.
  if (!materialsAvailable || !materialBuyable) {
    if (owner !== 'state') {
      const stagedRes = startStagedPrivateConstruction(
        state,
        city,
        exec,
        option,
        budgetCents,
        owner,
        opts,
        criticalReserve
      );
      if (stagedRes.ok) return stagedRes;
    }
    return fail(!materialsAvailable ? 'materials' : 'material_unbuyable', requiredFull, true);
  }

  let contributions: Partial<Record<SocialClassKey, number>> | null = null;
  let appliedCoInvest: Partial<Record<SocialClassKey, number>> = {};
  let hasCoInvestors = false;
  const openCoInvestKey = `open:${owner}:${sector}`;
  const coInvestOnCooldown = getCityCoInvestCooldownUntil(city, openCoInvestKey) > turn;
  if (owner !== 'state') {
    const leadClass = owner as SocialClassKey;
    const balance = getWalletBalanceCents(state, wallet);
    const freeLead = freeWalletCents(state, city, owner);
    const leadDesired = Math.min(freeLead, Math.max(0, budgetCents));
    if (balance >= requiredFull) {
      contributions = { [leadClass]: requiredFull };
    } else if (!coInvestOnCooldown) {
      const plan = planCoInvestment(
        state,
        city,
        leadClass,
        leadDesired,
        requiredFull,
        opts.blockedPrivateInvestClasses
      );
      if (plan) contributions = plan.contributions;
    }
    if (!contributions) {
      const stagedRes = startStagedPrivateConstruction(
        state,
        city,
        exec,
        option,
        budgetCents,
        owner,
        opts,
        criticalReserve
      );
      if (stagedRes.ok) return stagedRes;
      return fail(
        countPrivateConstructions(state, city.id) >= MAX_ACTIVE_PRIVATE_CONSTRUCTIONS_PER_CITY
          ? 'construction_limit'
          : 'budget',
        requiredFull,
        true
      );
    }
    const hasOtherContribution = CLASS_ORDER.some(
      (ck) => ck !== leadClass && Math.max(0, Math.trunc(contributions?.[ck] ?? 0)) > 0
    );
    if (hasOtherContribution) {
      const tag = `open_core:${sector}:${owner}`;
      const collected = collectCoInvestToLead(state, city, exec, leadClass, contributions, tag, opts.ledger);
      if (!collected.ok) {
        setCityCoInvestCooldown(city, openCoInvestKey, turn);
        const stagedRes = startStagedPrivateConstruction(
          state,
          city,
          exec,
          option,
          budgetCents,
          owner,
          opts,
          criticalReserve
        );
        if (stagedRes.ok) return stagedRes;
        return fail('budget', requiredFull, true);
      }
      appliedCoInvest = collected.applied;
      hasCoInvestors = true;
    }
  }

  const currentBalance = getWalletBalanceCents(state, wallet);
  if (currentBalance < requiredFull) {
    if (hasCoInvestors && owner !== 'state') {
      rollbackCollected(exec, city, owner as SocialClassKey, appliedCoInvest, `open_core:${sector}:${owner}`, opts.ledger);
      setCityCoInvestCooldown(city, openCoInvestKey, turn);
    }
    if (owner !== 'state') {
      const stagedRes = startStagedPrivateConstruction(
        state,
        city,
        exec,
        option,
        budgetCents,
        owner,
        opts,
        criticalReserve
      );
      if (stagedRes.ok) return stagedRes;
    }
    return fail('budget', requiredFull, true);
  }
  const tag = `open_core:${sector}:${owner}`;
  const paidRes = exec.transferBuilderWages(wallet, creditCents, `${tag}:build`, {
    capToAvailable: true,
    ledger: opts.ledger,
  });
  if (paidRes.paidCents !== creditCents) {
    if (paidRes.paidCents > 0) exec.refundBuilderWages(wallet, paidRes, 'planner_open_rollback', { ledger: opts.ledger });
    if (hasCoInvestors && owner !== 'state') {
      rollbackCollected(exec, city, owner as SocialClassKey, appliedCoInvest, tag, opts.ledger);
      setCityCoInvestCooldown(city, openCoInvestKey, turn);
    }
    return fail('budget', requiredFull, true);
  }
  const consumed = exec.consumeAssetMaterialCost(
    owner,
    sector,
    starterUnits,
    true,
    x,
    y,
    0,
    1,
    {
      payerWallet: wallet,
      ledger: opts.ledger,
      freshOutput: opts.freshOutput,
      reason: `open_core_material:${sector}`,
      ...materialAccess,
    }
  );
  if (!consumed.ok) {
    exec.refundBuilderWages(wallet, paidRes, 'planner_open_rollback', { ledger: opts.ledger });
    if (hasCoInvestors && owner !== 'state') {
      rollbackCollected(exec, city, owner as SocialClassKey, appliedCoInvest, tag, opts.ledger);
      setCityCoInvestCooldown(city, openCoInvestKey, turn);
    }
    return fail('materials', requiredFull, true);
  }
  const eq = emptyEquity();
  if (owner !== 'state' && contributions && hasCoInvestors) {
    const weights = emptyEquity();
    for (const ck of CLASS_ORDER) weights[ck] = Math.max(0, Math.trunc(contributions[ck] ?? 0));
    const split = splitProportionalCents(paidRes.paidCents, weights, {
      order: CLASS_ORDER,
      fallbackOrder: [owner as SocialClassKey],
    });
    eq.workers = split.workers;
    eq.specialists = split.specialists;
    eq.elites = split.elites;
  } else {
    eq[owner] = paidRes.paidCents;
  }
  const ev = evaluateAssetSite(state, city, sector, def.isUrban ? null : tile);
  const created = exec.createPropertyAsset({
    cityId: city.id,
    hexId: openHexId,
    sector,
    units: starterUnits,
    hardCap: ev.hardCap,
    equityCents: eq,
    cashCents: 0,
    resource: option.resource as any,
    lastFundingSource: hasCoInvestors ? 'investPool:co-invest' : owner === 'state' ? 'treasury' : `investPool:${owner}`,
  });
  if (!created) {
    return fail('create_failed', requiredFull, true);
  }
  clearPendingSiteTarget(city, sector, x, y);
  return { ok: true, spentCents: paidRes.paidCents, completed: true };
}

function clearPendingSiteTarget(
  city: City,
  sector: AssetSector,
  x?: number,
  y?: number
): void {
  if (!city.pendingSiteTargets || city.pendingSiteTargets.length === 0) return;
  const next = city.pendingSiteTargets.filter((t) => {
    if (t.sector !== sector) return true;
    if (x !== undefined && y !== undefined) return t.x !== x || t.y !== y;
    return false;
  });
  if (next.length > 0) city.pendingSiteTargets = next;
  else city.pendingSiteTargets = undefined;
}

function executeRoadOption(
  state: GameState,
  city: City,
  exec: PropertyIntentExecutor,
  option: PlannerOption,
  opts: CatalogPolicyOptions
): { ok: boolean; spentCents: number } {
  if (!option.roadPath || option.roadPath.length < 2 || !option.roadTier) {
    return { ok: false, spentCents: 0 };
  }
  const wallet = walletRefForOwner(city, option.owner, city.owner);
  const balanceBefore = wallet ? getWalletBalanceCents(state, wallet) : 0;
  const treasuryBefore = city.owner >= 0 ? Math.trunc(state.treasuryCents?.[city.owner] ?? 0) : 0;
  const res = exec.buildRoadPath(
    option.roadPath,
    option.roadTier,
    option.owner,
    option.reason ?? 'road_plan'
  );
  if (!res.ok) return { ok: false, spentCents: 0 };
  if (option.targetSector && option.tile) {
    const targets = city.pendingSiteTargets ?? (city.pendingSiteTargets = []);
    const existingIdx = targets.findIndex(
      (t) =>
        t.sector === option.targetSector &&
        t.x === option.tile!.x &&
        t.y === option.tile!.y &&
        t.owner === option.owner
    );
    const entry = {
      sector: option.targetSector,
      x: option.tile.x,
      y: option.tile.y,
      owner: option.owner,
      resource: option.targetResource as any,
      createdTurn: state.turn ?? 1,
    };
    if (existingIdx >= 0) targets[existingIdx] = entry;
    else targets.push(entry);
    if (targets.length > 8) targets.splice(0, targets.length - 8);
  }
  let spentCents = 0;
  if (option.owner === 'state') {
    const treasuryAfter = city.owner >= 0 ? Math.trunc(state.treasuryCents?.[city.owner] ?? 0) : 0;
    spentCents = Math.max(0, treasuryBefore - treasuryAfter);
  } else if (wallet) {
    spentCents = Math.max(0, balanceBefore - getWalletBalanceCents(state, wallet));
  }
  void opts;
  return { ok: true, spentCents };
}

function executePrivateBufferExpansion(
  state: GameState,
  city: City,
  exec: PropertyIntentExecutor,
  asset: PropertyAsset,
  owner: SocialClassKey,
  budgetCents: number,
  opts: CatalogPolicyOptions
): { ok: boolean; spentCents: number; completed: boolean } {
  if (isPrivateInvestBlocked(owner, opts)) {
    return { ok: false, spentCents: 0, completed: false };
  }
  if (getAssetExpandCooldownRemaining(asset, state.turn ?? 1) > 0) {
    return { ok: false, spentCents: 0, completed: false };
  }
  if (!opts.startupBootstrap && (asset.lossStreak ?? 0) > 1) {
    return { ok: false, spentCents: 0, completed: false };
  }
  if (!opts.startupBootstrap && getFactoryExpandBlockReason(state, city, asset)) {
    return { ok: false, spentCents: 0, completed: false };
  }
  const sector = asset.sector;
  if (!sectorDefExists(sector)) return { ok: false, spentCents: 0, completed: false };
  const cap = getAssetHardCap(asset);
  if (asset.units >= cap) return { ok: false, spentCents: 0, completed: false };
  const [assetX, assetY] = asset.hexId ? asset.hexId.split(',').map(Number) : [city.x, city.y];
  const reserveRatio = 1;
  const wageMult = getBuilderWageMultiplier(city) * getPlanetBuildCostMult(state);
  const materialAccess = materialAccessFor(owner);
  const bufRef: WalletRef = { kind: 'assetBuffer', assetId: asset.id };
  const liveOwners = getLiveOwnerKeys(city, { includeState: city.owner >= 0, state });
  const leadWallet = walletRefForOwner(city, owner, city.owner);
  if (!leadWallet) return { ok: false, spentCents: 0, completed: false };

  const returnFailedExpandBuffer = () => {
    const bufferCents = Math.max(0, Math.trunc(asset.investmentBufferCents ?? 0));
    if (bufferCents <= 0) return 0;
    const returned = exec.returnInvestmentBufferCents(
      asset,
      bufferCents,
      'expand_rollback',
      opts.ledger,
      'return_buffer_expand_rollback'
    );
    setAssetCoInvestCooldown(exec, asset.id, state.turn ?? 1);
    return returned;
  };

  const stepCostNow = unitCostCents(sector, asset.units, reserveRatio, wageMult);
  const matCheckNow = checkAssetMaterialCost(
    city,
    owner,
    sector,
    1,
    false,
    state,
    assetX,
    assetY,
    asset.units,
    reserveRatio,
    materialAccess
  );
  const matChargeNow =
    matCheckNow.ok && (matCheckNow.remoteSteel ?? 0) <= 0.01
      ? estimateLocalMaterialChargeCents(
          city,
          owner,
          matCheckNow.cost,
          state,
          bufRef,
          opts.freshOutput,
          materialAccess
        )
      : Number.MAX_SAFE_INTEGER;
  if (matChargeNow === Number.MAX_SAFE_INTEGER) {
    // Expansion cannot start because real construction materials are unavailable.
    // Roll back any idle buffer immediately instead of freezing it until idle_timeout.
    returnFailedExpandBuffer();
    return { ok: false, spentCents: 0, completed: false };
  }
  const neededForStep = stepCostNow + matChargeNow;
  const existingBuffer = Math.max(0, Math.trunc(asset.investmentBufferCents ?? 0));
  const allocTarget = Math.max(0, neededForStep - existingBuffer);
  const leadFree = freeWalletCents(state, city, owner);
  const leadAvailable = Math.min(Math.max(0, budgetCents), leadFree);
  const leadAlloc = Math.min(leadAvailable, allocTarget);
  let deposited = 0;
  if (leadAlloc > 0) {
    const paid = exec.transfer(leadWallet, bufRef, leadAlloc, `invest:${asset.id}:${owner}`, {
      capToAvailable: true,
      ledger: opts.ledger,
    });
    if (paid > 0) {
      exec.depositAssetBufferByOwner(asset, owner, paid);
      deposited += paid;
    }
  }
  const coInvestOnCooldown =
    (state.turn ?? 1) < Math.max(0, Math.trunc(asset.coInvestCooldownUntilTurn ?? 0));
  if (
    deposited + existingBuffer < neededForStep &&
    matChargeNow !== Number.MAX_SAFE_INTEGER &&
    !coInvestOnCooldown
  ) {
    const shortfall = neededForStep - (deposited + existingBuffer);
    const plan = planCoInvestment(
      state,
      city,
      owner,
      deposited,
      deposited + shortfall,
      opts.blockedPrivateInvestClasses
    );
    if (plan && plan.hasOthers) {
      const tag = `${asset.id}:${owner}`;
      for (const ck of CLASS_ORDER) {
        if (ck === owner) continue;
        const amt = Math.max(0, Math.trunc(plan.contributions[ck] ?? 0));
        if (amt <= 0) continue;
        const paid = exec.transfer(
          { kind: 'investPool', cityId: city.id, classKey: ck },
          bufRef,
          amt,
          `co_invest:${tag}:${ck}`,
          { capToAvailable: true, ledger: opts.ledger }
        );
        if (paid > 0) {
          exec.depositAssetBufferByOwner(asset, ck, paid);
          deposited += paid;
        }
      }
    }
  }
  if (deposited <= 0 && existingBuffer <= 0) {
    return { ok: false, spentCents: 0, completed: false };
  }

  // Convert accumulated buffer into units at the current step price.
  let converted = 0;
  let totalSpent = 0;
  let materialFailure = false;
  while (asset.units < cap && converted < INVEST_MAX_STEP_UNITS) {
    const stepCost = unitCostCents(sector, asset.units, reserveRatio, wageMult);
    const matCheck = checkAssetMaterialCost(
      city,
      owner,
      sector,
      1,
      false,
      state,
      assetX,
      assetY,
      asset.units,
      reserveRatio,
      materialAccess
    );
    if (!matCheck.ok || (matCheck.remoteSteel ?? 0) > 0.01) {
      materialFailure = true;
      break;
    }
    const materialCharge = estimateLocalMaterialChargeCents(
      city,
      owner,
      matCheck.cost,
      state,
      bufRef,
      opts.freshOutput,
      materialAccess
    );
    if (materialCharge === Number.MAX_SAFE_INTEGER) {
      materialFailure = true;
      break;
    }
    if (getWalletBalanceCents(state, bufRef) < stepCost + materialCharge) break;
    const preById = asset.investmentBufferByOwnerCents
      ? { ...(asset.investmentBufferByOwnerCents as EquityMap) }
      : emptyEquity();
    const bufBefore = getWalletBalanceCents(state, bufRef);
    const paidRes = exec.transferBuilderWages(bufRef, stepCost, `expand:${asset.id}:${owner}`, {
      capToAvailable: true,
      ledger: opts.ledger,
    });
    if (paidRes.paidCents < stepCost) {
      if (paidRes.paidCents > 0) {
        exec.refundBuilderWages(bufRef, paidRes, 'expand_rollback', { ledger: opts.ledger });
      }
      break;
    }
    const consumed = exec.consumeAssetMaterialCost(
      owner,
      sector,
      1,
      false,
      assetX,
      assetY,
      asset.units,
      reserveRatio,
      {
        payerWallet: bufRef,
        ledger: opts.ledger,
        freshOutput: opts.freshOutput,
        reason: `expand_material:${asset.id}`,
        ...materialAccess,
      }
    );
    if (!consumed.ok) {
      materialFailure = true;
      exec.refundMaterialCharges(bufRef, consumed.charges, 'expand_rollback', {
        ledger: opts.ledger,
        freshOutput: opts.freshOutput,
      });
      exec.refundBuilderWages(bufRef, paidRes, 'expand_rollback', { ledger: opts.ledger });
      break;
    }
    const bufSpent = Math.max(0, bufBefore - getWalletBalanceCents(state, bufRef));
    exec.spendAssetBufferForUnits(asset, bufSpent, paidRes.paidCents, preById, liveOwners);
    exec.updateAsset(
      asset.id,
      { unitsDelta: 1, lastFundingSource: `investPool:${owner}` },
      'buffer_expand'
    );
    converted++;
    totalSpent += bufSpent;
  }
  if (converted > 0) {
    const leftover = Math.max(0, Math.trunc(asset.investmentBufferCents ?? 0));
    if (!opts.startupBootstrap && leftover > 0) {
      // A successful expansion deposits a whole next step; once units are converted,
      // any remainder below the next unit price must not sit idle until the timeout.
      exec.returnInvestmentBufferCents(
        asset,
        leftover,
        'return_buffer_excess',
        opts.ledger,
        'unspent_expand_remainder'
      );
      exec.updateAsset(asset.id, { bufferIdleTurns: 0 }, 'buffer_remainder_reset');
    }
    exec.updateAsset(asset.id, { lastExpandedTurn: state.turn ?? 1, bufferIdleTurns: 0 }, 'buffer_expand');
    return { ok: true, spentCents: totalSpent, completed: true };
  }
  if (materialFailure) {
    returnFailedExpandBuffer();
    return { ok: false, spentCents: 0, completed: false };
  }
  return { ok: true, spentCents: deposited, completed: false };
}

function startStagedPrivateExpansion(
  state: GameState,
  city: City,
  exec: PropertyIntentExecutor,
  asset: PropertyAsset,
  owner: OwnerKey,
  budgetCents: number,
  opts: CatalogPolicyOptions,
  addUnits: number,
  costCents: number,
  mat: Record<string, number>
): { ok: boolean; spentCents: number; completed: boolean } {
  if (owner === 'state') return { ok: false, spentCents: 0, completed: false };
  if (isPrivateInvestBlocked(owner, opts)) {
    return { ok: false, spentCents: 0, completed: false };
  }
  if (countPrivateConstructions(state, city.id) >= MAX_ACTIVE_PRIVATE_CONSTRUCTIONS_PER_CITY) {
    return { ok: false, spentCents: 0, completed: false };
  }
  if (findUnfinishedConstructionForTarget(state, city.id, 'expand', { assetId: asset.id })) {
    return { ok: false, spentCents: 0, completed: false };
  }
  const [assetX, assetY] = asset.hexId ? asset.hexId.split(',').map(Number) : [city.x, city.y];
  const construction = exec.createAssetConstruction({
    cityId: city.id,
    faction: city.owner,
    origin: 'private_ai',
    kind: 'expand',
    sector: asset.sector,
    hexId: asset.hexId,
    x: assetX,
    y: assetY,
    resource: asset.resource,
    hardCap: asset.hardCap,
    assetId: asset.id,
    targetUnits: addUnits,
    baseUnits: asset.units,
    reserveRatio: 1,
    owner,
    totalCreditsCents: costCents,
    ...(materialUnitsMap(mat as any) as any),
  });
  const adv = exec.advanceAssetConstruction(construction, {
    ledger: opts.ledger,
    freshOutput: opts.freshOutput,
    summary: opts.summary,
    maxBudgetCents: Math.max(0, budgetCents),
    reserveFloorCents: 0,
    criticalStateSteelReserveUnits: 0,
    requireMinFirstInstallment: true,
    allowRemoteSteel: true,
  });
  if (!adv.progressed) {
    exec.removeConstruction(construction.id);
    return { ok: false, spentCents: 0, completed: false };
  }
  return {
    ok: true,
    spentCents: adv.paidCreditsCents + adv.paidMaterialCents,
    completed: Boolean(adv.completed),
  };
}

function executeExpandOption(
  state: GameState,
  city: City,
  exec: PropertyIntentExecutor,
  option: PlannerOption,
  budgetCents: number,
  opts: CatalogPolicyOptions
): { ok: boolean; spentCents: number; completed: boolean } {
  const owner = option.owner;
  const asset = state.assets.find((a) => a.id === option.assetId && a.units > 0);
  if (!asset) return { ok: false, spentCents: 0, completed: false };
  if (!opts.startupBootstrap && getAssetExpandBlockReason(asset)) {
    return { ok: false, spentCents: 0, completed: false };
  }
  if (!opts.startupBootstrap && getFactoryExpandBlockReason(state, city, asset)) {
    return { ok: false, spentCents: 0, completed: false };
  }
  const sector = asset.sector;
  if (!sectorDefExists(sector)) return { ok: false, spentCents: 0, completed: false };
  if (!opts.startupBootstrap) {
    const expandTile = SECTOR_DEFS[sector].isUrban
      ? null
      : getTileByHexId(state, asset.hexId) ?? null;
    const marginGate = evaluateStateOrServiceMarginGate({
      state,
      city,
      sector,
      tile: expandTile,
      existingAsset: asset,
      owner,
    });
    if (!marginGate.allowed) return { ok: false, spentCents: 0, completed: false };
    if (
      isServiceAssetSector(sector) &&
      option.utility < MIN_STATE_SERVICE_OPTION_UTILITY
    ) {
      return { ok: false, spentCents: 0, completed: false };
    }
  }
  const wallet = walletRefForOwner(city, owner, city.owner);
  if (!wallet) return { ok: false, spentCents: 0, completed: false };
  const cap = getAssetHardCap(asset);
  if (asset.units >= cap) return { ok: false, spentCents: 0, completed: false };
  if (findUnfinishedConstructionForTarget(state, city.id, 'expand', { assetId: asset.id })) {
    return { ok: false, spentCents: 0, completed: false };
  }
  if (owner !== 'state') {
    return executePrivateBufferExpansion(state, city, exec, asset, owner as SocialClassKey, budgetCents, opts);
  }
  const [assetX, assetY] = asset.hexId ? asset.hexId.split(',').map(Number) : [city.x, city.y];
  const reserveRatio = 1;
  const addUnits = 1;
  const costCents = expansionRangeCostCents(
    sector,
    asset.units,
    addUnits,
    reserveRatio,
    getBuilderWageMultiplier(city) * getPlanetBuildCostMult(state)
  );
  const materialAccess = materialAccessFor(owner);
  const matCheck = checkAssetMaterialCost(
    city,
    owner,
    sector,
    addUnits,
    false,
    state,
    assetX,
    assetY,
    asset.units,
    reserveRatio,
    materialAccess
  );
  if (!matCheck.ok || (matCheck.remoteSteel ?? 0) > 0.01) {
    return { ok: false, spentCents: 0, completed: false };
  }
  const materialCharge = estimateLocalMaterialChargeCents(
    city,
    owner,
    matCheck.cost,
    state,
    wallet,
    opts.freshOutput,
    materialAccess
  );
  if (materialCharge === Number.MAX_SAFE_INTEGER) {
    return { ok: false, spentCents: 0, completed: false };
  }
  if (getWalletBalanceCents(state, wallet) < costCents + materialCharge) {
    return { ok: false, spentCents: 0, completed: false };
  }
  const paidRes = exec.transferBuilderWages(wallet, costCents, `planner_expand:${asset.id}:${owner}`, {
    capToAvailable: true,
    ledger: opts.ledger,
  });
  if (paidRes.paidCents !== costCents) {
    if (paidRes.paidCents > 0) exec.refundBuilderWages(wallet, paidRes, 'planner_expand_rollback', { ledger: opts.ledger });
    return { ok: false, spentCents: 0, completed: false };
  }
  const consumed = exec.consumeAssetMaterialCost(
    owner,
    sector,
    addUnits,
    false,
    assetX,
    assetY,
    asset.units,
    reserveRatio,
    {
      payerWallet: wallet,
      ledger: opts.ledger,
      freshOutput: opts.freshOutput,
      reason: `planner_expand_material:${asset.id}`,
      ...materialAccess,
    }
  );
  if (!consumed.ok) {
    exec.refundBuilderWages(wallet, paidRes, 'planner_expand_rollback', { ledger: opts.ledger });
    return { ok: false, spentCents: 0, completed: false };
  }
  asset.equityCents[owner] = Math.max(0, Math.trunc(asset.equityCents[owner] ?? 0)) + paidRes.paidCents;
  exec.updateAsset(
    asset.id,
    {
      unitsDelta: addUnits,
      lastExpandedTurn: state.turn ?? 1,
      lastFundingSource: 'treasury',
    },
    'planner_expand'
  );
  return { ok: true, spentCents: paidRes.paidCents, completed: true };
}

function advanceStagedWithCoInvestment(
  state: GameState,
  city: City,
  exec: PropertyIntentExecutor,
  c: any,
  lead: SocialClassKey,
  ownerBudget: number,
  opts: CatalogPolicyOptions
): { spentCents: number; completed: boolean } | null {
  if (isPrivateInvestBlocked(lead, opts)) return null;
  const leadWallet: WalletRef = { kind: 'investPool', cityId: city.id, classKey: lead };
  const leadBefore = getWalletBalanceCents(state, leadWallet);
  const leadContribBefore = Math.max(0, Math.trunc(c.contributionsCents?.[lead] ?? 0));
  const leadFree = Math.max(0, leadBefore - reserveFloor(lead));
  const leadDesired = Math.min(Math.max(0, ownerBudget), leadFree);
  const remainingCost = estimateStagedRemainingCostCents(city, c);
  const otherFree = CLASS_ORDER.filter(
    (ck) => ck !== lead && !opts.blockedPrivateInvestClasses?.includes(ck)
  ).reduce((sum, ck) => sum + freeWalletCents(state, city, ck), 0);
  let applied: Partial<Record<SocialClassKey, number>> = {};
  let collectedTotal = 0;
  const tag = `staged:${c.id}:${lead}`;

  // If a staged construction previously collected and rolled back co-investment
  // while blocked by a material deficit, keep it suspended until the real
  // reserve-aware stock covers at least one meaningful progress step.
  let skipCoInvestForMaterialBlock = false;
  if (c.coInvestMaterialBlockedResource) {
    const blockedResource = c.coInvestMaterialBlockedResource as PhysicalResourceKey;
    const currentAvail = getStagedAvailableMaterialUnits(state, city, c, blockedResource);
    const requiredForNext = getStagedNextMilestoneMaterialUnits(
      c,
      blockedResource,
      PRIVATE_CONSTRUCTION_PROGRESS_RESET_BPS
    );
    if (requiredForNext > 0 && currentAvail + 1e-6 < requiredForNext) {
      skipCoInvestForMaterialBlock = true;
    } else {
      exec.updateConstruction(c.id, {
        coInvestMaterialBlockedTurn: undefined,
        coInvestMaterialBlockedResource: undefined,
        coInvestMaterialBlockedPriceCents: undefined,
        coInvestMaterialBlockedAvailUnits: undefined,
      });
    }
  }

  const currentTurn = state.turn ?? 1;
  const coInvestOnCooldown =
    currentTurn < Math.max(0, Math.trunc(c.coInvestCooldownUntilTurn ?? 0));
  if (opts.startupBootstrap) {
    // Preserve legacy deterministic bootstrap co-investment behavior.
    const remainingCost = estimateStagedRemainingCostCents(city, c);
    const hasMaterialsForNextStep = stagedConstructionHasMaterialsForNextStep(state, city, c);
    const nextStepCostCents = estimateStagedNextMilestoneCostCents(city, c);
    const materialSupportedCostCents = hasMaterialsForNextStep
      ? estimateStagedMaterialSupportedCostCents(state, city, c)
      : 0;
    const availableForNextStepCents = leadDesired + otherFree;
    const hasBudgetForNextStep = availableForNextStepCents + 1e-6 >= nextStepCostCents;
    const coInvestUsefulBudgetCents = Math.min(remainingCost, materialSupportedCostCents);
    if (
      !skipCoInvestForMaterialBlock &&
      !coInvestOnCooldown &&
      hasMaterialsForNextStep &&
      hasBudgetForNextStep &&
      coInvestUsefulBudgetCents > leadDesired + 1e-6 &&
      otherFree > 0 &&
      remainingCost > leadDesired
    ) {
      const target = Math.min(coInvestUsefulBudgetCents, leadDesired + otherFree);
      const plan = planCoInvestment(
        state,
        city,
        lead,
        leadDesired,
        target,
        opts.blockedPrivateInvestClasses
      );
      if (plan?.hasOthers) {
        const collected = collectCoInvestToLead(state, city, exec, lead, plan.contributions, tag, opts.ledger);
        if (collected.ok) {
          applied = collected.applied;
          collectedTotal = CLASS_ORDER.reduce((sum, ck) => sum + Math.max(0, Math.trunc(applied[ck] ?? 0)), 0);
        } else {
          setConstructionCoInvestCooldown(exec, state, c.id, currentTurn);
        }
      }
    }
  } else if (
    !skipCoInvestForMaterialBlock &&
    !coInvestOnCooldown &&
    otherFree > 0
  ) {
    // Ask the real construction engine (dry-run) how much external budget this turn's
    // materials can actually consume and how many cents it needs. This avoids the old
    // rough market-cost estimate over-collecting co-investment and rolling the surplus
    // back as noisy co_invest_rollback ledger entries.
    const dry = exec.advanceAssetConstruction(c, {
      dryRun: true,
      ignorePayerWalletBalance: true,
      summary: opts.summary,
      maxBudgetCents: Math.max(0, leadDesired + otherFree),
      reserveFloorCents: 0,
      criticalStateSteelReserveUnits: 0,
      requireMinFirstInstallment: !c.downPaymentDone,
      allowRemoteSteel: true,
    });
    const meaningfulStep =
      dry.progressed &&
      (dry.completed || dry.deltaBps >= PRIVATE_CONSTRUCTION_PROGRESS_RESET_BPS);
    let neededCents = Math.max(0, Math.trunc(dry.plannedRequiredCents ?? 0));
    if (dry.completed) {
      // Keep legacy over-collection accounting for a completing order that uses
      // internally owned materials: the market-valued surplus is returned to
      // contributors by the existing rollback path after completion.
      const estimatedCompletion = Math.min(
        estimateStagedRemainingCostCents(city, c),
        estimateStagedMaterialSupportedCostCents(state, city, c)
      );
      neededCents = Math.max(neededCents, Math.max(0, Math.trunc(estimatedCompletion)));
    }
    if (meaningfulStep && neededCents > leadDesired + 1) {
      const plan = planCoInvestment(
        state,
        city,
        lead,
        leadDesired,
        neededCents,
        opts.blockedPrivateInvestClasses
      );
      if (plan?.hasOthers) {
        const collected = collectCoInvestToLead(state, city, exec, lead, plan.contributions, tag, opts.ledger);
        if (collected.ok) {
          applied = collected.applied;
          collectedTotal = CLASS_ORDER.reduce((sum, ck) => sum + Math.max(0, Math.trunc(applied[ck] ?? 0)), 0);
        } else {
          setConstructionCoInvestCooldown(exec, state, c.id, currentTurn);
        }
      }
    }
  }
  const adv = exec.advanceAssetConstruction(c, {
    ledger: opts.ledger,
    freshOutput: opts.freshOutput,
    summary: opts.summary,
    maxBudgetCents: Math.max(0, ownerBudget) + collectedTotal,
    reserveFloorCents: leadDesired > 0 ? reserveFloor(lead) : 0,
    criticalStateSteelReserveUnits: 0,
    requireMinFirstInstallment: !c.downPaymentDone,
    allowRemoteSteel: true,
  });
  const blockedResource = getConstructionBlockedMaterial(adv.waitReason);
  const constructionLiveAfterAdvance = constructionExists(state, c.id);
  if (collectedTotal <= 0) {
    if (
      constructionLiveAfterAdvance &&
      !adv.completed &&
      blockedResource &&
      adv.deltaBps < PRIVATE_CONSTRUCTION_PROGRESS_RESET_BPS
    ) {
      exec.updateConstruction(c.id, {
        coInvestMaterialBlockedTurn: state.turn ?? 1,
        coInvestMaterialBlockedResource: blockedResource,
        coInvestMaterialBlockedPriceCents: getCityMarketPriceCents(city, blockedResource),
        coInvestMaterialBlockedAvailUnits: getStagedAvailableMaterialUnits(
          state,
          city,
          c,
          blockedResource
        ),
      });
    } else if (
      constructionLiveAfterAdvance &&
      (adv.completed || (adv.deltaBps >= PRIVATE_CONSTRUCTION_PROGRESS_RESET_BPS && !blockedResource))
    ) {
      if (c.coInvestMaterialBlockedResource) {
        exec.updateConstruction(c.id, {
          coInvestMaterialBlockedTurn: undefined,
          coInvestMaterialBlockedResource: undefined,
          coInvestMaterialBlockedPriceCents: undefined,
          coInvestMaterialBlockedAvailUnits: undefined,
        });
      }
    }
    return {
      spentCents: adv.paidCreditsCents + adv.paidMaterialCents,
      completed: Boolean(adv.completed),
    };
  }
  const leadAfter = getWalletBalanceCents(state, leadWallet);
  const spentFromLead = Math.max(0, leadBefore + collectedTotal - leadAfter);
  const leadContribAfter = Math.max(0, Math.trunc(c.contributionsCents?.[lead] ?? 0));
  const leadContribDelta = Math.max(0, leadContribAfter - leadContribBefore);
  // The lead class may spend up to `leadDesired` from its own budget; only spending
  // above that should be attributed to co-investors. Any collected co-investment
  // beyond that (for example when internal materials make actual cost lower than
  // the market-price estimate used to size collection) must be rolled back instead
  // of being left in the lead wallet as its unspent own budget.
  const coInvestSpentFromLead = Math.max(0, spentFromLead - leadDesired);
  const coInvested = Math.min(collectedTotal, coInvestSpentFromLead, leadContribDelta);
  const appliedKeys = CLASS_ORDER.filter(
    (ck) => ck !== lead && Math.max(0, Math.trunc(applied[ck] ?? 0)) > 0
  );
  const spentByClass: Partial<Record<SocialClassKey, number>> = {};
  let assigned = 0;
  for (let i = 0; i < appliedKeys.length; i++) {
    const ck = appliedKeys[i];
    const amt = Math.max(0, Math.trunc(applied[ck] ?? 0));
    const share =
      i === appliedKeys.length - 1
        ? Math.max(0, coInvested - assigned)
        : Math.min(
            Math.max(0, coInvested - assigned),
            Math.floor((coInvested * amt) / Math.max(1, collectedTotal))
          );
    spentByClass[ck] = share;
    assigned += share;
  }
  if (coInvested > 0) {
    exec.applyCoInvestment({
      constructionId: c.id,
      construction: c,
      assetId: adv.completed && adv.asset ? adv.asset.id : undefined,
      leadClass: lead,
      ownerCredited: leadContribDelta,
      coInvestedCents: coInvested,
      completed: Boolean(adv.completed),
      appliedKeys,
      spentByClass,
    });
  }
  let rolledBackCoInvest = false;
  for (const ck of appliedKeys) {
    const amt = Math.max(0, Math.trunc(applied[ck] ?? 0));
    const spent = spentByClass[ck] ?? 0;
    const refund = Math.max(0, amt - spent);
    if (refund <= 0 || isCoInvestRollbackDust(refund)) continue;
    exec.transfer(
      leadWallet,
      { kind: 'investPool', cityId: city.id, classKey: ck },
      refund,
      `co_invest_rollback:${tag}:${ck}`,
      { capToAvailable: true, ledger: opts.ledger }
    );
    rolledBackCoInvest = true;
  }
  if (rolledBackCoInvest) {
    setConstructionCoInvestCooldown(exec, state, c.id, currentTurn);
  }
  if (!constructionLiveAfterAdvance) {
    return {
      spentCents: adv.paidCreditsCents + adv.paidMaterialCents,
      completed: Boolean(adv.completed),
    };
  }
  if (
    !adv.completed &&
    blockedResource &&
    (coInvested <= 0 || adv.deltaBps < PRIVATE_CONSTRUCTION_PROGRESS_RESET_BPS)
  ) {
    exec.updateConstruction(c.id, {
      coInvestMaterialBlockedTurn: state.turn ?? 1,
      coInvestMaterialBlockedResource: blockedResource,
      coInvestMaterialBlockedPriceCents: getCityMarketPriceCents(city, blockedResource),
      coInvestMaterialBlockedAvailUnits: getStagedAvailableMaterialUnits(
        state,
        city,
        c,
        blockedResource
      ),
    });
  } else if (
    c.coInvestMaterialBlockedResource &&
    (adv.completed || (adv.deltaBps >= PRIVATE_CONSTRUCTION_PROGRESS_RESET_BPS && !blockedResource))
  ) {
    exec.updateConstruction(c.id, {
      coInvestMaterialBlockedTurn: undefined,
      coInvestMaterialBlockedResource: undefined,
      coInvestMaterialBlockedPriceCents: undefined,
      coInvestMaterialBlockedAvailUnits: undefined,
    });
  }
  return {
    spentCents: adv.paidCreditsCents + adv.paidMaterialCents,
    completed: Boolean(adv.completed),
  };
}

function processPrivateConstructions(
  state: GameState,
  city: City,
  exec: PropertyIntentExecutor,
  opts: CatalogPolicyOptions
): CatalogPolicyResult {
  const result: CatalogPolicyResult = { investedCents: 0, expandedCount: 0, openedCount: 0 };
  const all = state.assetConstructions ?? [];
  if (all.length === 0) return result;
  const list = all
    .filter((c) => c.cityId === city.id && c.origin === 'private_ai')
    .sort((a, b) => a.seq - b.seq);
  const threshold = Math.min(0.75, Math.max(0.15, 0.15 + ((city.privateEco?.privateConfidence ?? 65) / 100) * 0.45));

  for (const c of list) {
    if (c.status !== 'frozen') continue;
    if (c.waitReason !== 'frozen_stalled' && c.waitReason !== 'frozen_unprofitable') continue;
    const nextFrozen = Math.max(0, Math.trunc(c.frozenTurns ?? 0)) + 1;
    if (nextFrozen >= PRIVATE_CONSTRUCTION_FROZEN_AUTO_CANCEL_TURNS) {
      if (c.kind === 'open' && c.waitReason === 'frozen_stalled') {
        const deficitResource = resolveStagedOpenDeficitResource(state, city, c);
        if (deficitResource) {
          recordStagedOpenInputFailure(city, c.sector, deficitResource, state.turn ?? 1);
        }
      }
      exec.removeConstruction(c.id);
    } else {
      exec.updateConstruction(c.id, { frozenTurns: nextFrozen });
    }
  }

  const justFrozen = new Set<string>();
  for (const c of list) {
    if (!(state.assetConstructions ?? []).some((x) => x.id === c.id)) continue;
    if (c.status !== 'active') continue;
    if (c.kind === 'expand') {
      const target = state.assets.find((a) => a.id === c.assetId && a.units > 0 && a.cityId === city.id);
      if (!target) {
        exec.cancelAssetConstructionsForAsset(c.assetId ?? '', 'planner_target_closed', 'private_ai');
        continue;
      }
    }
    const frozen = isProjectFrozenUnprofitable(
      state,
      city,
      {
        kind: c.kind,
        sector: c.sector,
        hexId: c.hexId,
        assetId: c.assetId,
        resource: c.resource,
      },
      { summary: opts.summary }
    );
    if (frozen) {
      exec.updateConstruction(c.id, { status: 'frozen', waitReason: 'frozen_unprofitable', frozenTurns: 0 });
      justFrozen.add(c.id);
      continue;
    }
    if ((c.stalledTurns ?? 0) >= PRIVATE_CONSTRUCTION_STALL_FREEZE_TURNS) {
      const blockedResource =
        c.coInvestMaterialBlockedResource ?? getConstructionBlockedMaterial(c.waitReason);
      if (c.kind === 'open' && blockedResource) {
        recordStagedOpenInputFailure(
          city,
          c.sector,
          blockedResource,
          state.turn ?? 1
        );
      }
      exec.updateConstruction(c.id, { status: 'frozen', waitReason: 'frozen_stalled', frozenTurns: 0 });
      justFrozen.add(c.id);
    }
  }

  const walletSpent = new Map<string, number>();
  for (const c of list) {
    const current = (state.assetConstructions ?? []).find((x) => x.id === c.id);
    if (!current || current.status !== 'active' || justFrozen.has(c.id)) continue;
    if (current.kind === 'expand') {
      const target = state.assets.find((a) => a.id === current.assetId && a.units > 0 && a.cityId === city.id);
      if (!target) continue;
    }
    const owner = current.owner;
    if (owner === 'state') continue;
    if (isPrivateInvestBlocked(owner, opts)) continue;
    if (
      current.kind === 'open' &&
      isHitechFabSector(current.sector) &&
      isHitechFabBlockedBySteelPriority(state, city, opts.summary)
    ) {
      // Do not feed staged hitech_fab with co-investment/steel while steel is at
      // the deficit ceiling and hitech stock already covers many turns of demand.
      continue;
    }
    if (
      current.kind === 'open' &&
      !opts.startupBootstrap &&
      isSectorSurplusAutoPauseBlockedForOwner(city, current.sector, owner)
    ) {
      continue;
    }
    const wallet = walletRefForOwner(city, owner, city.owner);
    if (!wallet) continue;
    const key = `${owner}:${city.id}`;
    const baseBudget = ownerSpendBudget(state, city, owner, threshold);
    const remaining = Math.max(0, baseBudget - (walletSpent.get(key) ?? 0));
    if (remaining <= 0) {
      const otherFree = CLASS_ORDER.filter(
        (ck) => ck !== owner && !opts.blockedPrivateInvestClasses?.includes(ck)
      ).reduce((sum, ck) => sum + freeWalletCents(state, city, ck), 0);
      if (otherFree <= 0) {
        exec.updateConstruction(current.id, {
          stalledTurns: (current.stalledTurns ?? 0) + 1,
          waitReason: 'budget',
        });
        continue;
      }
    }
    const beforeBalance = getWalletBalanceCents(state, wallet);
    const advRes = advanceStagedWithCoInvestment(
      state,
      city,
      exec,
      current,
      owner as SocialClassKey,
      remaining,
      opts
    );
    if (!advRes) continue;
    const spent = Math.max(0, beforeBalance - getWalletBalanceCents(state, wallet));
    result.investedCents += advRes.spentCents;
    walletSpent.set(key, (walletSpent.get(key) ?? 0) + Math.max(spent, advRes.spentCents));
    if (advRes.completed) {
      if (current.kind === 'open') result.openedCount++;
      else result.expandedCount++;
    }
  }
  return result;
}

function reclaimIdleBuffers(
  state: GameState,
  city: City,
  exec: PropertyIntentExecutor,
  opts: CatalogPolicyOptions,
  activeAssetIds: Set<string>
): number {
  let returned = 0;
  for (const a of state.assets ?? []) {
    if (a.cityId !== city.id) continue;
    const buffer = Math.max(0, Math.trunc(a.investmentBufferCents ?? 0));
    if (buffer <= 0) {
      if (a.bufferIdleTurns) exec.updateAsset(a.id, { bufferIdleTurns: 0 }, 'buffer_idle_reset');
      continue;
    }
    if (activeAssetIds.has(a.id)) {
      if (a.bufferIdleTurns) exec.updateAsset(a.id, { bufferIdleTurns: 0 }, 'buffer_active');
      continue;
    }
    const hasPlan =
      (state.assetConstructions ?? []).some(
        (c) => c.kind === 'expand' && c.assetId === a.id && c.status === 'active'
      ) || (state.pendingAssetOrders ?? []).some((o) => o.kind === 'expand' && o.assetId === a.id);
    if (hasPlan) {
      if (a.bufferIdleTurns) exec.updateAsset(a.id, { bufferIdleTurns: 0 }, 'buffer_active_plan');
      continue;
    }
    const siteDef = SECTOR_DEFS[a.sector];
    if (siteDef && !siteDef.isUrban && a.hexId) {
      const tile = getTileByHexId(state, a.hexId);
      const site = tile
        ? evaluateAssetSite(state, city, a.sector, tile, new Set(state.riverEdges))
        : null;
      if (!site || !site.valid) {
        // Non-temporary site failure (e.g. barren soil) cannot ever consume the
        // staged buffer, so return it immediately instead of waiting for idle timeout.
        returned += exec.returnInvestmentBufferCents(
          a,
          buffer,
          'expand_rollback',
          opts.ledger,
          'site_invalid'
        );
        exec.updateAsset(a.id, { bufferIdleTurns: 0 }, 'buffer_rollback_reset');
        continue;
      }
    }
    const factoryBlock = opts.startupBootstrap
      ? null
      : getFactoryExpandBlockReason(state, city, a);
    if (factoryBlock) {
      returned += exec.returnInvestmentBufferCents(
        a,
        buffer,
        'expand_rollback',
        opts.ledger,
        factoryBlock
      );
      exec.updateAsset(a.id, { bufferIdleTurns: 0 }, 'buffer_rollback_reset');
      continue;
    }
    // Pre-check construction material availability before the buffer can sit idle
    // until timeout or be repeatedly charged and rolled back on failed expands.
    if (!opts.startupBootstrap) {
      const liveOwners = getLiveOwnerKeys(city, { includeState: city.owner >= 0, state });
      let materialOwner: OwnerKey = 'workers';
      let bestOwnerScore = -1;
      for (const candidate of liveOwners) {
        if (candidate === 'state' && city.owner < 0) continue;
        const bufferShare = Math.max(0, Math.trunc(a.investmentBufferByOwnerCents?.[candidate] ?? 0));
        const equityShare = Math.max(0, Math.trunc(a.equityCents?.[candidate] ?? 0));
        const score = bufferShare * 2 + equityShare;
        if (score > bestOwnerScore) {
          bestOwnerScore = score;
          materialOwner = candidate;
        }
      }
      const [ax, ay] = a.hexId ? a.hexId.split(',').map(Number) : [city.x, city.y];
      const access = materialAccessFor(materialOwner);
      const stepCheck = checkAssetMaterialCost(
        city,
        materialOwner,
        a.sector,
        1,
        false,
        state,
        Number.isFinite(ax) ? ax : city.x,
        Number.isFinite(ay) ? ay : city.y,
        a.units,
        1,
        access
      );
      const bufRef: WalletRef = { kind: 'assetBuffer', assetId: a.id };
      const materialCharge =
        stepCheck.ok && (stepCheck.remoteSteel ?? 0) <= 0.01
          ? estimateLocalMaterialChargeCents(
              city,
              materialOwner,
              stepCheck.cost,
              state,
              bufRef,
              opts.freshOutput,
              access
            )
          : Number.MAX_SAFE_INTEGER;
      if (materialCharge === Number.MAX_SAFE_INTEGER) {
        returned += exec.returnInvestmentBufferCents(
          a,
          buffer,
          'expand_rollback',
          opts.ledger,
          'materials_unavailable'
        );
        exec.updateAsset(a.id, { bufferIdleTurns: 0 }, 'buffer_rollback_reset');
        continue;
      }
    }
    const nextIdle = Math.max(0, Math.trunc(a.bufferIdleTurns ?? 0)) + 1;
    exec.updateAsset(a.id, { bufferIdleTurns: nextIdle }, 'buffer_idle_tick');
    const full = a.units >= getAssetHardCap(a);
    if (nextIdle >= INVEST_BUFFER_IDLE_TIMEOUT_TURNS || full) {
      returned += exec.returnInvestmentBufferCents(
        a,
        buffer,
        nextIdle >= INVEST_BUFFER_IDLE_TIMEOUT_TURNS ? 'return_buffer_timeout' : 'return_buffer_excess',
        opts.ledger,
        nextIdle >= INVEST_BUFFER_IDLE_TIMEOUT_TURNS ? `idle_timeout=${nextIdle}t` : 'hard_cap'
      );
      exec.updateAsset(a.id, { bufferIdleTurns: 0 }, 'buffer_timeout_reset');
    }
  }
  return returned;
}

export function runCatalogEconomyPolicy(
  state: GameState,
  city: City,
  opts: CatalogPolicyOptions
): CatalogPolicyResult {
  ensureStateMoneyCents(state);
  const exec = createPropertyIntentExecutor(
    {
      state,
      cityId: city.id,
      ledger: opts.ledger,
      freshOutput: opts.freshOutput,
      summary: opts.summary,
      onIntent: opts.intentObserver,
    },
    PROPERTY_ENGINE_OPS
  );
  const result: CatalogPolicyResult = { investedCents: 0, expandedCount: 0, openedCount: 0 };

  // Return idle/surplus buffers before allocating new capital.
  for (const a of state.assets ?? []) {
    if (a.cityId !== city.id) continue;
    const buffer = Math.max(0, Math.trunc(a.investmentBufferCents ?? 0));
    if (buffer <= 0) continue;
    if (isAssetInStrongSurplus(state, city, a)) {
      exec.returnInvestmentBufferCents(a, buffer, 'return_buffer_surplus', opts.ledger, 'strong_surplus');
    }
  }

  const consLenBefore = (state.assetConstructions ?? []).length;
  const constructionResult = processPrivateConstructions(state, city, exec, opts);
  result.investedCents += constructionResult.investedCents;
  result.expandedCount += constructionResult.expandedCount;
  result.openedCount += constructionResult.openedCount;

  // Input-chain check is retained, but it no longer silently suppresses police
  // investment; the catalog-driven split below decides priority vs. productive opens.
  const chainNeedsInput =
    hasIncompleteRawChain(state, city) || isChainBlockedWithoutRawInput(state, city);
  void chainNeedsInput;

  const profileId = city.owner < 0 ? 'neutral' : opts.profile ?? (state.players[city.owner]?.isAI ? 'public' : 'autopilot');
  const plan = planCityEconomy(
    state,
    city,
    {
      profile: profileId,
      allowStateInvestment: opts.allowStateInvestment,
      stateInvestMaxBudgetCents: opts.stateInvestMaxBudgetCents,
      summary: opts.summary,
      turn: state.turn ?? 1,
      startupBootstrap: opts.startupBootstrap,
      blockedPrivateInvestClasses: opts.blockedPrivateInvestClasses,
      freshOutput: opts.freshOutput,
    },
    false
  );
  const runPoliceInvestmentPass = (): void => {
    if (city.owner < 0 || !opts.summary) return;
    const hasStartedSteelChain = (state.assets ?? []).some((a) => {
      if (a.cityId !== city.id || a.units <= 0 || a.paused) return false;
      const entry = ASSET_ENTRIES[a.sector];
      if (!entry) return false;
      if (strategicProcessingSectors.has(a.sector)) return true;
      return Boolean(entry.outputResource && rawKeysForStrategic.has(entry.outputResource));
    });
    const policeCriticalReserveUnits =
      planHasProductiveInvestment && hasStartedSteelChain
        ? Math.max(0, Math.trunc(opts.earlySteelChainReserveUnits ?? 0)) +
          Math.max(0, Math.trunc(opts.earlyCgfReserveUnits ?? 0))
        : 0;
    const rawOrder: SocialClassKey[] = ['elites', 'specialists', 'workers'];
    for (const ck of rawOrder) {
      const cls = city.classes?.[ck];
      if (!cls || cls.pop <= 0) continue;
      if (isPrivateInvestBlocked(ck, opts)) continue;
      if (freeWalletCents(state, city, ck) <= 0) continue;
      const policeRes = exec.attemptPoliceInvestmentForClass(ck, {
        civTier: (opts.civTier ?? city.civTier ?? 0) as any,
        summary: opts.summary,
        ledger: opts.ledger,
        freshOutput: opts.freshOutput,
        extraUnitsAddedThisTurn: 0,
        criticalStateSteelReserveUnits: policeCriticalReserveUnits,
      });
      if (policeRes.attempted) {
        result.investedCents += policeRes.investedCents;
        result.openedCount += policeRes.openedCount;
        result.expandedCount += policeRes.expandedCount;
        finalizePoliceInvestmentTelemetry(
          state,
          city,
          opts.summary,
          policeRes.stopReason,
          policeRes.stopDetail
        );
        if (policeRes.investedCents > 0) break;
      }
    }
  };

  const rawKeysForStrategic = new Set(Object.keys(RAW_MARKET_PRICES));
  const strategicProcessingSectors = new Set<AssetSector>();
  for (const entry of getAssetCatalogIndexes().entries) {
    if (!entry.tags.includes('processing')) continue;
    const ins = Object.keys(entry.io.inputsPerUnit ?? {});
    if (ins.some((k) => rawKeysForStrategic.has(k))) {
      strategicProcessingSectors.add(entry.id);
    }
  }
  // Any productive plan action (opens, expansions, roads, new settlements) must be
  // funded before police expansion can take priority; otherwise an under-covered
  // security_hq grows every turn while vital/service/warehouse investment starves.
  const planHasProductiveInvestment = plan.chosen.some(
    (o) =>
      o.kind === 'open' ||
      o.kind === 'expand' ||
      o.kind === 'road' ||
      o.kind === 'foundCity'
  );
  const policeBeforePlan = city.owner >= 0 && Boolean(opts.summary) && !planHasProductiveInvestment;
  if (policeBeforePlan) {
    runPoliceInvestmentPass();
  }

  const rng = createDecisionRng(state.config?.seed ?? 0, state.turn ?? 1, city.owner, `policy:${city.id}`);
  void rng.next();

  const activeAssetIds = new Set<string>();
  const spentByOwner = new Map<OwnerKey, number>();
  const confidence = Math.max(0, Math.min(1, (city.privateEco?.privateConfidence ?? 65) / 100));
  const privateShare = Math.min(0.75, Math.max(0.15, 0.15 + confidence * 0.45));
  const initialBudgets = new Map<OwnerKey, number>();
  for (const owner of ['state', 'workers', 'specialists', 'elites'] as OwnerKey[]) {
    if (owner === 'state') {
      if (opts.allowStateInvestment && city.owner >= 0) {
        const wallet = walletRefForOwner(city, 'state', city.owner);
        if (wallet) {
          const bal = getWalletBalanceCents(state, wallet);
          const cap = opts.stateInvestMaxBudgetCents;
          const free = Math.max(0, bal - 25000);
          initialBudgets.set(owner, cap !== undefined ? Math.min(free, Math.max(0, Math.trunc(cap))) : Math.floor(free * 0.25));
        }
      }
      continue;
    }
    if (isPrivateInvestBlocked(owner, opts)) continue;
    const live = getLiveOwnerKeys(city, { includeState: false, state });
    if (!live.includes(owner)) continue;
    const wallet = walletRefForOwner(city, owner, city.owner);
    if (!wallet) continue;
    initialBudgets.set(owner, ownerSpendBudget(state, city, owner, privateShare));
  }

  let cityOpenedThisTurn = result.openedCount;
  const openedBeforePlanLoop = result.openedCount;
  const expandedBeforePlanLoop = result.expandedCount;
  for (const option of plan.chosen) {
    if (option.kind === 'close') {
      const assetId = option.assetId!;
      const closeAsset = state.assets.find((a) => a.id === assetId);
      const closeCity = closeAsset
        ? state.cities.find((c) => c.id === closeAsset.cityId)
        : null;
      if (
        closeAsset &&
        closeCity &&
        (isAssetInStarterLossProtection(state, closeAsset) ||
          isSoleVitalSourceAtRisk(state, closeCity, closeAsset, opts.summary))
      ) {
        closeAsset.targetUtilization = Math.max(
          0.1,
          Number(Math.min(closeAsset.targetUtilization ?? 1, 0.5).toFixed(2))
        );
        continue;
      }
      const closed = closeAssetAndLiquidate(state, assetId, opts.ledger);
      if (closed && !opts.suppressJournal) {
        appendAiDecisionRecord(state, {
          turn: state.turn ?? 1,
          faction: city.owner,
          profile: profileId,
          needId: option.needId,
          options: [{ id: option.id, kind: option.kind, utility: option.utility, summary: option.summary }],
          chosen: option.id,
          rejected: [],
          budgets: Object.fromEntries([...initialBudgets].map(([k, v]) => [k, v])),
          note: `${city.id}:close`,
        });
      }
      continue;
    }
    if (option.kind === 'pause') {
      const asset = state.assets.find((a) => a.id === option.assetId);
      if (asset && !asset.paused) {
        const assetCity = state.cities.find((c) => c.id === asset.cityId);
        if (
          assetCity &&
          (isAssetInStarterLossProtection(state, asset) ||
            isSoleVitalSourceAtRisk(state, assetCity, asset, opts.summary))
        ) {
          asset.targetUtilization = Math.max(
            0.1,
            Number(Math.min(asset.targetUtilization ?? 1, 0.5).toFixed(2))
          );
          asset.autoResumeReadyTurns = 0;
          continue;
        }
        asset.paused = true;
        asset.autoPaused = true;
        asset.autoPausedReason = 'loss';
        asset.autoResumeReadyTurns = 0;
        // Preserve this turn's actual operating telemetry if the asset already worked
        // and paid wages before being paused for next turn; start-of-turn cleanup zeroes
        // allocations and turn flow counters together once it actually sits idle.
        const operatedThisTurn =
          (asset.lastWagesCents ?? 0) > 0 ||
          (asset.lastUpkeepCents ?? 0) > 0 ||
          (asset.lastRevenueCents ?? 0) > 0 ||
          (asset.lastOutput ?? 0) > 0;
        if (!operatedThisTurn) {
          asset.lastOutput = 0;
          asset.lastWorkersAllocated = 0;
          asset.lastPublicWorkersAllocated = 0;
          asset.lastPrivateWorkersAllocated = 0;
          asset.lastEnergyAllocated = 0;
        }
      }
      continue;
    }
    if (option.kind === 'foundCity') {
      if (!option.tile || !option.entryId) continue;
      if (isPrivateInvestBlocked(option.owner, opts)) continue;
      const foundRes = exec.foundCity(
        option.tile.x,
        option.tile.y,
        option.entryId,
        option.reason ?? 'expansion'
      );
      if (foundRes.ok) {
        if (!opts.suppressJournal) {
          appendAiDecisionRecord(state, {
            turn: state.turn ?? 1,
            faction: city.owner,
            profile: profileId,
            needId: option.needId,
            options: plan.options
              .filter((o) => o.needId === option.needId)
              .slice(0, 6)
              .map((o) => ({
                id: o.id,
                kind: o.kind,
                utility: Number(o.utility.toFixed(4)),
                summary: o.summary,
              })),
            chosen: option.id,
            rejected: plan.rejected
              .filter((r) => r.needId === option.needId)
              .slice(0, 8)
              .map((r) => ({ id: r.id, reason: r.reason })),
            budgets: Object.fromEntries([...initialBudgets].map(([k, v]) => [k, v])),
            note: `${city.id}:foundCity`,
          });
        }
        result.openedCount++;
        break;
      }
      continue;
    }
    if (option.kind === 'road') {
      if (isPrivateInvestBlocked(option.owner, opts)) continue;
      const roadRes = executeRoadOption(state, city, exec, option, opts);
      if (!roadRes.ok) continue;
      result.investedCents += roadRes.spentCents;
      spentByOwner.set(option.owner, (spentByOwner.get(option.owner) ?? 0) + roadRes.spentCents);
      if (!opts.suppressJournal) {
        appendAiDecisionRecord(state, {
          turn: state.turn ?? 1,
          faction: city.owner,
          profile: profileId,
          needId: option.needId,
          options: plan.options
            .filter((o) => o.needId === option.needId)
            .slice(0, 6)
            .map((o) => ({
              id: o.id,
              kind: o.kind,
              utility: Number(o.utility.toFixed(4)),
              summary: o.summary,
            })),
          chosen: option.id,
          rejected: plan.rejected
            .filter((r) => r.needId === option.needId)
            .slice(0, 8)
            .map((r) => ({ id: r.id, reason: r.reason })),
          budgets: Object.fromEntries([...initialBudgets].map(([k, v]) => [k, v])),
          note: `${city.id}:road:${option.owner}`,
        });
      }
      continue;
    }
    if (option.kind !== 'open' && option.kind !== 'expand') continue;
    if (isPrivateInvestBlocked(option.owner, opts)) continue;
    const baseBudget = initialBudgets.get(option.owner) ?? 0;
    const remaining = Math.max(0, baseBudget - (spentByOwner.get(option.owner) ?? 0));
    if (remaining <= 0) continue;
    const wallet = walletRefForOwner(city, option.owner, city.owner);
    if (!wallet) continue;
    const balanceBefore = getWalletBalanceCents(state, wallet);
    const execResult: { ok: boolean; spentCents: number; completed: boolean; blockReason?: string } =
      option.kind === 'open'
        ? executeOpenOption(state, city, exec, option, remaining, opts, cityOpenedThisTurn)
        : executeExpandOption(state, city, exec, option, remaining, opts);
    if (!execResult.ok) {
      if (option.kind === 'open' && !opts.suppressJournal) {
        appendAiDecisionRecord(state, {
          turn: state.turn ?? 1,
          faction: city.owner,
          profile: profileId,
          needId: option.needId,
          options: plan.options
            .filter((o) => o.needId === option.needId)
            .slice(0, 6)
            .map((o) => ({ id: o.id, kind: o.kind, utility: Number(o.utility.toFixed(4)), summary: o.summary })),
          chosen: null,
          rejected: [
            { id: option.id, reason: execResult.blockReason ?? 'exec_failed' },
            ...plan.rejected
              .filter((r) => r.needId === option.needId)
              .slice(0, 7)
              .map((r) => ({ id: r.id, reason: r.reason })),
          ],
          budgets: Object.fromEntries([...initialBudgets].map(([k, v]) => [k, v])),
          note: `${city.id}:open_blocked:${execResult.blockReason ?? 'unknown'}`,
        });
      }
      continue;
    }
    if (option.assetId) activeAssetIds.add(option.assetId);
    const spent = Math.max(execResult.spentCents, Math.max(0, balanceBefore - getWalletBalanceCents(state, wallet)));
    result.investedCents += execResult.spentCents;
    spentByOwner.set(option.owner, (spentByOwner.get(option.owner) ?? 0) + spent);
    if (option.kind === 'open') {
      if (execResult.completed) {
        result.openedCount++;
        cityOpenedThisTurn++;
      }
      const asset = (state.assets ?? []).find(
        (a) => a.cityId === city.id && a.sector === option.sector && a.units > 0
      );
      if (asset) activeAssetIds.add(asset.id);
    } else if (option.kind === 'expand') {
      if (execResult.completed) result.expandedCount++;
    }
    if (option.category) {
      exec.rememberInvestmentNeed(option.category, state.turn ?? 1);
    }
    if (!opts.suppressJournal) {
      appendAiDecisionRecord(state, {
        turn: state.turn ?? 1,
        faction: city.owner,
        profile: profileId,
        needId: option.needId,
        options: plan.options
          .filter((o) => o.needId === option.needId)
          .slice(0, 6)
          .map((o) => ({ id: o.id, kind: o.kind, utility: Number(o.utility.toFixed(4)), summary: o.summary })),
        chosen: option.id,
        rejected: plan.rejected
          .filter((r) => r.needId === option.needId)
          .slice(0, 8)
          .map((r) => ({ id: r.id, reason: r.reason })),
        budgets: Object.fromEntries([...initialBudgets].map(([k, v]) => [k, v])),
        note: `${city.id}:${option.kind}:${option.owner}`,
      });
    }
  }
  const openedByPlan = result.openedCount - openedBeforePlanLoop;
  const expandedByPlan = result.expandedCount - expandedBeforePlanLoop;
  if (
    !policeBeforePlan &&
    openedByPlan === 0 &&
    result.openedCount === 0 &&
    (opts.startupBootstrap || (expandedByPlan === 0 && result.expandedCount === 0))
  ) {
    // The planned strategic opening failed to materialize this turn (e.g. zero
    // steel) and no productive expansion happened: fall back to police priority
    // using the actual opening outcome.
    runPoliceInvestmentPass();
  }

  if (!opts.suppressJournal) {
    const hadOpenChoice = plan.chosen.some((o) => o.kind === 'open');
    const openRejections = plan.rejected.filter(
      (r) => r.kind === 'open' && r.needId !== null && r.needId !== undefined
    );
    const turnNow = state.turn ?? 1;
    const openRejectedNote = `${city.id}:open_rejected`;
    const recentlyLoggedNeeds = new Set(
      (state.aiDecisionJournal ?? [])
        .filter(
          (rec) =>
            rec.faction === city.owner &&
            rec.profile === profileId &&
            rec.note === openRejectedNote &&
            turnNow - rec.turn <= OPEN_REJECTED_JOURNAL_REPEAT_TURNS
        )
        .map((rec) => rec.needId)
    );
    const freshOpenRejections = openRejections.filter(
      (r) => !recentlyLoggedNeeds.has(r.needId as string)
    );
    if (!hadOpenChoice && freshOpenRejections.length > 0) {
      const representative = freshOpenRejections[0];
      appendAiDecisionRecord(state, {
        turn: turnNow,
        faction: city.owner,
        profile: profileId,
        needId: representative.needId,
        options: plan.options
          .filter((o) => o.kind === 'open')
          .slice(0, 6)
          .map((o) => ({ id: o.id, kind: o.kind, utility: Number(o.utility.toFixed(4)), summary: o.summary })),
        chosen: null,
        rejected: openRejections.slice(0, 8).map((r) => ({ id: r.id, reason: r.reason })),
        budgets: Object.fromEntries([...initialBudgets].map(([k, v]) => [k, v])),
        note: openRejectedNote,
      });
    }
  }

  const hasSteelMillAsset = (state.assets ?? []).some(
    (a) => a.cityId === city.id && isSteelChainMillSector(a.sector) && a.units > 0
  );
  const hasSteelMillConstruction =
    (state.assetConstructions ?? []).some(
      (c) => c.cityId === city.id && c.kind === 'open' && isSteelChainMillSector(c.sector)
    ) ||
    (state.pendingAssetOrders ?? []).some(
      (o) => o.cityId === city.id && o.kind === 'open' && isSteelChainMillSector(o.sector)
    );
  if (!hasSteelMillAsset && !hasSteelMillConstruction) {
    const millRejection = plan.rejected.find((r) => {
      if (r.kind !== 'open') return false;
      const candidate = r.id.split(':').pop() as AssetSector | undefined;
      return Boolean(candidate && isSteelChainMillSector(candidate));
    });
    if (millRejection) {
      const sectorName = millRejection.id.split(':').pop() ?? '';
      city.steelChainOpenBlockReason = `${millRejection.reason}: ${sectorName} не открыт`;
    }
  }

  reclaimIdleBuffers(state, city, exec, opts, activeAssetIds);
  return result;
}
