import {
  computeAssetMaterialCost,
  getAssetHardCap,
  getBaseMarketPriceCents,
  getCityMarketPriceCents,
  getCityServicePriceCents,
  unitCostCents,
  SECTOR_DEFS,
  PHYSICAL_RESOURCE_KEYS,
  RECYCLER_PHYSICAL_KEYS,
  RAW_MARKET_PRICES,
  PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS,
  STEEL_MILL_MIN_UNITS,
} from '../constants';
import { ASSET_ENTRIES } from '../catalog/assets';
import {
  getAssetCatalogIndexes,
  getEnergyOutputKey,
  getEntriesProducingOutput,
} from '../catalog/indexes';
import { FOUND_CITY_ENTRIES, scoreFoundCitySite } from '../catalog/foundCity';
import { DEFAULT_ROAD_TIER, getRoadEntry } from '../catalog/roads';
import { evaluateRequirements } from '../catalog/requirements';
import { findRoadConnectionPlan, isSiteRoadReachable } from '../roadNetwork';
import { evaluateFoundCity } from '../foundCityEvaluation';
import {
  NEED_DEFS,
  NEED_IDS,
  getCrisisVitalNeedIds,
  isFoodNeed,
  isWaterNeed,
  measureNeed,
  type NeedId,
  type NeedMeasure,
} from '../catalog/needs';
import {
  canOpenChainedSector,
  checkAssetMaterialCost,
  computeCityHeatBalance,
  computeCityPropertyPreview,
  countActivePrivateConstructions,
  estimateLocalMaterialChargeCents,
  evaluateAssetSite,
  findUnfinishedConstructionForTarget,
  getCriticalStateSteelReserveUnitsForOpen,
  getFactoryExpandBlockReason,
  getTotalPrivateInvestFreeCents,
  hasFullStagedOpenHitechAvailability,
  isPowerPlantOperationalFuelAvailable,
  getStagedAvailableMaterialUnits,
  getStagedNextMilestoneMaterialUnits,
  getStagedOpenInputFailureBlock,
  getTileByHexId,
  hasActiveOrJustCompletedOpenConstruction,
  hasStalledDuplicateSectorAsset,
  isAssetInStarterLossProtection,
  isCharcoalKilnSector,
  isFoodAffordabilityOnlyDeficit,
  isHitechFabBlockedBySteelPriority,
  isHitechFabSector,
  isResourceInStrongOverproduction,
  isSectorSurplusAutoPauseBlockedForOwner,
  isServiceAssetSector,
  isChainBlockedWithoutRawInput,
  isSoleVitalSourceAtRisk,
  isSteelChainMillSector,
  isWaterPumpSector,
  evaluateStateOrServiceMarginGate,
  shouldBlockNewCharcoalKilnOpen,
  MIN_STATE_SERVICE_OPTION_UTILITY,
  STEEL_UPKEEP_ONLY_MAX_PER_UNIT,
  type CityTurnSummary,
} from '../propertyEconomy';
import { type FreshOutputRegistry, getLiveOwnerKeys, toStockUnits } from '../warehouse';
import { getWalletBalanceCents, type WalletRef } from '../money';
import { getPlanetBuildCostMult, getPlanetOrBaseline, getCurrentSeasonTemperature } from '../planet/modifiers';
import { hexKey } from '../hexMath';
import type {
  AssetConstruction,
  AssetSector,
  City,
  GameState,
  OwnerKey,
  PhysicalResourceKey,
  PropertyAsset,
  RoadTier,
  SocialClassKey,
} from '../types';
import { buildAgentView, type AgentCityView, type AgentView } from './view';
import {
  getAgentProfile,
  resolveAgentDifficulty,
  type AgentProfile,
  type AgentProfileId,
} from './profiles';
import { appendAiDecisionRecord } from './journal';
import type { AiDecisionRecord } from './journal';

export type PlanOptionKind = 'open' | 'expand' | 'close' | 'pause' | 'admin' | 'foundCity' | 'road';

export interface PlannerTileRef {
  x: number;
  y: number;
  hexId: string;
}

export interface PlannerOption {
  id: string;
  kind: PlanOptionKind;
  owner: OwnerKey;
  needId: NeedId | null;
  category: string;
  sector?: AssetSector;
  assetId?: string;
  tile?: PlannerTileRef;
  resource?: string;
  utility: number;
  costCents: number;
  /** Actual cash outlay required from `owner` after excluding internal own-warehouse material slices. */
  cashCostCents?: number;
  materialCostCents: number;
  units: number;
  paybackTurns: number | null;
  urgency: number;
  closureRatio: number;
  staged: boolean;
  summary: string;
  reason?: string;
  entryId?: string;
  /** Option that must be chosen before this one (e.g. road before external open). */
  requiresOptionId?: string;
  roadPath?: [number, number][];
  roadTier?: RoadTier;
  roadNeededTiles?: number;
  /** Resource site this road is built for, so the open can be prioritized next turns. */
  targetSector?: AssetSector;
  targetResource?: string;
  /** Open option targets a previously planned road site or a chain-connected site. */
  pendingTarget?: boolean;
  /** Option addresses the scarce side of a sharp vital-resource availability skew. */
  priorityNeed?: boolean;
  /** Option addresses a vital need during recorded mortality (affordability/heating deaths). */
  crisisPriority?: boolean;
}

export interface PlannerRejection {
  id: string;
  kind: string;
  needId: string | null;
  reason: string;
}

export interface PlannerCityResult {
  options: PlannerOption[];
  chosen: PlannerOption[];
  rejected: PlannerRejection[];
  records: AiDecisionRecord[];
  budgetsBefore: Record<string, number>;
}

export interface CatalogPlannerOptions {
  profile?: AgentProfileId;
  allowStateInvestment: boolean;
  stateInvestMaxBudgetCents?: number;
  summary?: CityTurnSummary;
  logisticsSnapshot?: unknown;
  turn?: number;
  /** Deterministic world bootstrap pre-simulation: keep legacy neutral-city initialization free of new planner guards. */
  startupBootstrap?: boolean;
  /** Private classes without affordable base consumption this turn; excluded from investment planning. */
  blockedPrivateInvestClasses?: readonly SocialClassKey[];
  /** Fresh output claims for accurate internal vs paid material charge estimation. */
  freshOutput?: FreshOutputRegistry;
}

interface OwnerBudget {
  owner: OwnerKey;
  profile: AgentProfile;
  freeCents: number;
  budgetCents: number;
}

const CLASS_RESERVE_FLOORS: Record<SocialClassKey, number> = {
  workers: 1000,
  specialists: 2000,
  elites: 5000,
};
const STATE_RESERVE_FLOOR = 25000;
const EXPAND_LOSS_STREAK_LIMIT = 2;
const EXPAND_MIN_INPUT_RATIO = 0.5;
const STRONG_SURPLUS_COVER_TURNS = 15;

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

export function getAssetExpandBlockReason(
  asset: Pick<
    PropertyAsset,
    | 'paused'
    | 'autoPausedReason'
    | 'lossStreak'
    | 'lastOutput'
    | 'lastWorkersAllocated'
    | 'lastInputRatio'
    | 'targetUtilization'
  >
): string | null {
  if (asset.paused === true) return 'asset_paused';
  if (asset.autoPausedReason === 'loss') return 'auto_paused_loss';
  if ((asset.lossStreak ?? 0) >= EXPAND_LOSS_STREAK_LIMIT) return 'loss_streak';
  // A zero recorded output blocks expansion only when the asset also had no
  // allocated workforce (or no operating history at all). A staffed asset with
  // a temporary output interruption (e.g. power/logistics outage) still needs
  // its capacity expanded when its output resource is in deficit.
  if (
    asset.lastOutput === 0 &&
    asset.lastWorkersAllocated !== undefined &&
    asset.lastWorkersAllocated <= 0
  ) {
    return 'zero_output';
  }
  if ((asset.lastInputRatio ?? 1) < EXPAND_MIN_INPUT_RATIO) return 'low_input_ratio';
  return null;
}

function ownerWallet(city: City, owner: OwnerKey, faction: number): WalletRef | null {
  if (owner === 'state') {
    if (city.owner < 0 || faction < 0) return null;
    return { kind: 'state', faction };
  }
  return { kind: 'investPool', cityId: city.id, classKey: owner };
}

function buildOwnerBudgets(
  state: GameState,
  city: City,
  profileId: AgentProfileId,
  options: CatalogPlannerOptions
): OwnerBudget[] {
  const isNeutral = city.owner < 0;
  const includeState = !isNeutral && options.allowStateInvestment;
  const live = getLiveOwnerKeys(city, { includeState, state });
  const owners: OwnerKey[] = [];
  if (includeState) owners.push('state');
  for (const key of ['workers', 'specialists', 'elites'] as SocialClassKey[]) {
    if (options.blockedPrivateInvestClasses?.includes(key)) continue;
    if (live.includes(key)) owners.push(key);
  }
  const profile = getAgentProfile(isNeutral ? 'neutral' : profileId, resolveAgentDifficulty(state));
  const confidence = clamp01((city.privateEco?.privateConfidence ?? 65) / 100);
  const privateShare = Math.min(0.75, Math.max(profile.savingsShare, 0.15 + confidence * 0.45));
  const result: OwnerBudget[] = [];
  for (const owner of owners) {
    const wallet = ownerWallet(city, owner, city.owner);
    if (!wallet) continue;
    const balance = Math.max(0, getWalletBalanceCents(state, wallet));
    const floor = owner === 'state' ? STATE_RESERVE_FLOOR : CLASS_RESERVE_FLOORS[owner as SocialClassKey] ?? 1000;
    const freeCents = Math.max(0, balance - floor);
    let budgetCents: number;
    if (owner === 'state') {
      const cap = options.stateInvestMaxBudgetCents;
      budgetCents = cap !== undefined ? Math.min(freeCents, Math.max(0, Math.trunc(cap))) : Math.floor(freeCents * 0.25);
    } else {
      budgetCents = Math.floor(freeCents * privateShare);
    }
    result.push({ owner, profile, freeCents, budgetCents });
  }
  return result;
}

function entrySectorDefExists(sector: AssetSector): boolean {
  return Object.prototype.hasOwnProperty.call(SECTOR_DEFS, sector);
}

function entryOutputKeys(sector: AssetSector): string[] {
  const entry = ASSET_ENTRIES[sector];
  if (!entry) return [];
  const keys = Object.keys(entry.io?.outputsPerUnit ?? {});
  if (entry.outputResource && !keys.includes(entry.outputResource)) keys.push(entry.outputResource);
  return keys;
}

function entryInputKeys(sector: AssetSector): string[] {
  const entry = ASSET_ENTRIES[sector];
  if (!entry) return [];
  return Object.keys(entry.io?.inputsPerUnit ?? {});
}

function getStrategicChainCatalogSets(): {
  chainSectors: Set<AssetSector>;
  anchorSectors: Set<AssetSector>;
} {
  const rawKeys = new Set(Object.keys(RAW_MARKET_PRICES));
  const entries = getAssetCatalogIndexes().entries;
  const anchorSectors = new Set<AssetSector>();
  for (const entry of entries) {
    if (!entry.tags.includes('processing')) continue;
    const inputs = entryInputKeys(entry.id);
    if (inputs.length < 2 || !inputs.every((key) => rawKeys.has(key))) continue;
    anchorSectors.add(entry.id);
  }
  const chainInputs = new Set<string>();
  for (const sector of anchorSectors) {
    for (const key of entryInputKeys(sector)) chainInputs.add(key);
  }
  const chainSectors = new Set<AssetSector>(anchorSectors);
  for (const entry of entries) {
    if (anchorSectors.has(entry.id)) continue;
    if (!entry.tags.includes('extraction')) continue;
    if (entry.effects.some((e) => e.id === 'deepExtraction')) continue;
    if (entryOutputKeys(entry.id).some((key) => chainInputs.has(key))) {
      chainSectors.add(entry.id);
    }
  }
  return { chainSectors, anchorSectors };
}

function constructionMaterialRemaining(c: AssetConstruction, resource: string): number {
  const suffix = resource.charAt(0).toUpperCase() + resource.slice(1);
  const fields = c as unknown as Record<string, unknown>;
  const required = fields[`required${suffix}Units`];
  const consumed = fields[`consumed${suffix}Units`];
  if (typeof required !== 'number' || typeof consumed !== 'number') return 0;
  return required - consumed;
}

function entryUnitsOutputPerUnit(entry: { io: { outputsPerUnit: Record<string, number> } }, key: string): number {
  const v = entry.io.outputsPerUnit[key];
  return Number.isFinite(v) && (v as number) > 0 ? (v as number) : 0;
}

function estimateMaterialCostCents(
  state: GameState,
  city: City,
  sector: AssetSector,
  units: number,
  isOpening: boolean,
  currentUnits: number,
  reserveRatio: number
): number {
  if (!entrySectorDefExists(sector) || units <= 0) return 0;
  const mat = computeAssetMaterialCost(sector, units, isOpening, currentUnits, reserveRatio);
  let total = 0;
  for (const [key, qty] of Object.entries(mat)) {
    if (!qty) continue;
    total += qty * getCityMarketPriceCents(city, key as PhysicalResourceKey);
  }
  return Math.max(0, Math.round(total));
}

function estimateOpenCostCents(
  state: GameState,
  city: City,
  sector: AssetSector,
  tile: PlannerTileRef | null,
  reserveRatio: number
): { costCents: number; materialCostCents: number; starterUnits: number; hardCap: number | null; payback: number | null; netPerUnit: number; valid: boolean; reason?: string } {
  const entry = ASSET_ENTRIES[sector];
  if (!entry) return { costCents: 0, materialCostCents: 0, starterUnits: 0, hardCap: null, payback: null, netPerUnit: 0, valid: false, reason: 'catalog_missing' };
  if (entrySectorDefExists(sector)) {
    const preview = computeCityPropertyPreview(
      state,
      city,
      sector,
      tile ? (state.tiles[tile.y * state.width + tile.x] ?? null) : null,
      null
    );
    if (!preview.site.valid) {
      return {
        costCents: 0,
        materialCostCents: 0,
        starterUnits: preview.openCost.starterUnits,
        hardCap: preview.site.hardCap,
        payback: null,
        netPerUnit: preview.expectedNetPerUnitCents,
        valid: false,
        reason: preview.site.reason ?? 'site_invalid',
      };
    }
    const materialCostCents = estimateMaterialCostCents(
      state,
      city,
      sector,
      preview.openCost.starterUnits,
      true,
      0,
      1
    );
    return {
      costCents: Math.max(1, preview.openCost.totalCents + materialCostCents),
      materialCostCents,
      starterUnits: preview.openCost.starterUnits,
      hardCap: preview.site.hardCap,
      payback: preview.paybackTurns,
      netPerUnit: preview.expectedNetPerUnitCents,
      valid: true,
    };
  }
  // Runtime-added catalog entries may not have a legacy SectorDef projection yet.
  const starterUnits = entry.isUrban ? Math.max(1, entry.caps.starterUnits) : 1;
  const dist = tile ? entry.io.lisDemandPerUnit * 0 : 0;
  const totalCents =
    entry.costs.setupCents +
    Math.round(entry.costs.unitCostCents * starterUnits) +
    Math.max(0, Math.round(dist * entry.costs.logisticsFeeCentsPerHex));
  const mat = estimateMaterialCostCents(state, city, sector, starterUnits, true, 0, 1);
  const outKeys = entryOutputKeys(sector);
  let netPerUnit = 0;
  for (const key of outKeys) {
    const qty = entryUnitsOutputPerUnit(entry, key);
    if (qty <= 0) continue;
    const isPhysical = (PHYSICAL_RESOURCE_KEYS as readonly string[]).includes(key);
    const price = isPhysical
      ? getCityMarketPriceCents(city, key as PhysicalResourceKey)
      : getCityServicePriceCents(city, key as Parameters<typeof getCityServicePriceCents>[1]);
    netPerUnit = Math.max(netPerUnit, Math.round(qty * Math.max(0, price || entry.serviceTariffCentsPerUnit || 0)));
  }
  const payback = netPerUnit > 0 ? Math.round((totalCents + mat) / Math.max(1, netPerUnit)) : null;
  return {
    costCents: Math.max(1, totalCents + mat),
    materialCostCents: mat,
    starterUnits,
    hardCap: entry.caps.hasHexCap ? entry.caps.maxUnits ?? 1000 : null,
    payback,
    netPerUnit,
    valid: true,
  };
}

function findBestPlacement(
  state: GameState,
  city: City,
  sector: AssetSector
): { tile: PlannerTileRef | null; reserveRatio: number; outputPerUnit: number; hardCap: number | null; reason?: string } {
  const entry = ASSET_ENTRIES[sector];
  if (!entry) return { tile: null, reserveRatio: 1, outputPerUnit: 0, hardCap: null, reason: 'catalog_missing' };
  const riverSet = new Set(state.riverEdges ?? []);
  const cityTile = state.tiles[city.y * state.width + city.x] ?? null;
  if (entry.isUrban) {
    const ctx = {
      state,
      city,
      tile: cityTile,
      riverSet,
      techs: city.owner >= 0 ? state.research?.[city.owner] : undefined,
    };
    const req = evaluateRequirements(entry.placement, ctx);
    if (!req.ok) return { tile: null, reserveRatio: 1, outputPerUnit: 0, hardCap: null, reason: req.reason ?? 'placement' };
    const req2 = evaluateRequirements(entry.requirements, ctx);
    if (!req2.ok) return { tile: null, reserveRatio: 1, outputPerUnit: 0, hardCap: null, reason: req2.reason ?? 'requirements' };
    if (entrySectorDefExists(sector)) {
      const ev = evaluateAssetSite(state, city, sector, null, riverSet);
      if (!ev.valid) return { tile: null, reserveRatio: 1, outputPerUnit: 0, hardCap: null, reason: ev.reason ?? 'site' };
      return { tile: null, reserveRatio: ev.reserveRatio, outputPerUnit: ev.outputPerUnit, hardCap: ev.hardCap };
    }
    return { tile: null, reserveRatio: 1, outputPerUnit: entry.outputPerUnit, hardCap: entry.caps.maxUnits };
  }
  let best: { tile: PlannerTileRef; score: number; reserveRatio: number; outputPerUnit: number; hardCap: number | null } | null = null;
  {
    const ctx = {
      state,
      city,
      tile: cityTile,
      riverSet,
      techs: city.owner >= 0 ? state.research?.[city.owner] : undefined,
    };
    const req = evaluateRequirements(entry.requirements, ctx);
    if (!req.ok) return { tile: null, reserveRatio: 1, outputPerUnit: 0, hardCap: null, reason: req.reason ?? 'requirements' };
  }
  for (const tile of state.tiles) {
    if (tile.owner !== city.owner) continue;
    if (tile.regionCityId && tile.regionCityId !== city.id) continue;
    const hKey = hexKey(tile.x, tile.y);
    if (
      (state.assets ?? []).some(
        (a) => a.hexId === hKey && a.sector === sector && a.units > 0
      )
    ) {
      continue;
    }
    if ((state.assets ?? []).some((a) => a.hexId === hKey && a.units > 0 && a.sector === sector)) continue;
    let reserveRatio = 1;
    let outputPerUnit = entry.outputPerUnit;
    let hardCap = entry.caps.hasHexCap ? entry.caps.maxUnits : null;
    let score = 100;
    if (entrySectorDefExists(sector)) {
      const ev = evaluateAssetSite(state, city, sector, tile, riverSet);
      if (!ev.valid) continue;
      reserveRatio = ev.reserveRatio;
      outputPerUnit = ev.outputPerUnit;
      hardCap = ev.hardCap;
      score = ev.siteMult * 100 - ev.distFromCity * 12;
    } else {
      const req = evaluateRequirements(entry.placement, {
        state,
        city,
        tile,
        riverSet,
        techs: city.owner >= 0 ? state.research?.[city.owner] : undefined,
      });
      if (!req.ok) continue;
      const dist = Math.abs(tile.x - city.x) + Math.abs(tile.y - city.y);
      score = 100 - dist * 12;
    }
    if (!best || score > best.score) {
      best = { tile: { x: tile.x, y: tile.y, hexId: hKey }, score, reserveRatio, outputPerUnit, hardCap };
    }
  }
  if (!best) return { tile: null, reserveRatio: 1, outputPerUnit: 0, hardCap: null, reason: 'no_valid_site' };
  return {
    tile: best.tile,
    reserveRatio: best.reserveRatio,
    outputPerUnit: best.outputPerUnit,
    hardCap: best.hardCap,
  };
}

function evaluatePlacementTile(
  state: GameState,
  city: City,
  sector: AssetSector,
  tile: PlannerTileRef,
  riverSet: Set<string>
): { tile: PlannerTileRef; reserveRatio: number; outputPerUnit: number; hardCap: number | null; score: number } | null {
  const entry = ASSET_ENTRIES[sector];
  if (!entry || entry.isUrban) return null;
  const rawTile = state.tiles[tile.y * state.width + tile.x];
  if (!rawTile || rawTile.owner !== city.owner) return null;
  if (rawTile.regionCityId && rawTile.regionCityId !== city.id) return null;
  if ((state.assets ?? []).some((a) => a.hexId === tile.hexId && a.units > 0 && a.sector === sector)) {
    return null;
  }
  if (entrySectorDefExists(sector)) {
    const ev = evaluateAssetSite(state, city, sector, rawTile, riverSet);
    if (!ev.valid) return null;
    return {
      tile,
      reserveRatio: ev.reserveRatio,
      outputPerUnit: ev.outputPerUnit,
      hardCap: ev.hardCap,
      score: ev.siteMult * 100 - ev.distFromCity * 12,
    };
  }
  const req = evaluateRequirements(entry.placement, {
    state,
    city,
    tile: rawTile,
    riverSet,
    techs: city.owner >= 0 ? state.research?.[city.owner] : undefined,
  });
  if (!req.ok) return null;
  const dist = Math.abs(tile.x - city.x) + Math.abs(tile.y - city.y);
  return {
    tile,
    reserveRatio: 1,
    outputPerUnit: entry.outputPerUnit,
    hardCap: entry.caps.hasHexCap ? entry.caps.maxUnits ?? null : null,
    score: 100 - dist * 12,
  };
}

function findConnectedPlacement(
  state: GameState,
  city: City,
  sector: AssetSector,
  riverSet: Set<string>
): { tile: PlannerTileRef; reserveRatio: number; outputPerUnit: number; hardCap: number | null } | null {
  if (city.owner < 0) return null;
  let best: ReturnType<typeof evaluatePlacementTile> = null;
  for (const rawTile of state.tiles) {
    if (rawTile.owner !== city.owner) continue;
    if (rawTile.regionCityId && rawTile.regionCityId !== city.id) continue;
    if (!isSiteRoadReachable(state, city.owner, rawTile.x, rawTile.y)) continue;
    const placement = evaluatePlacementTile(
      state,
      city,
      sector,
      { x: rawTile.x, y: rawTile.y, hexId: hexKey(rawTile.x, rawTile.y) },
      riverSet
    );
    if (!placement) continue;
    if (!best || placement.score > best.score) best = placement;
  }
  if (!best) return null;
  return {
    tile: best.tile,
    reserveRatio: best.reserveRatio,
    outputPerUnit: best.outputPerUnit,
    hardCap: best.hardCap,
  };
}

function getPendingSiteTargetForSector(
  city: City,
  sector: AssetSector
): NonNullable<City['pendingSiteTargets']>[number] | null {
  const targets = (city.pendingSiteTargets ?? [])
    .filter((t) => t.sector === sector)
    .sort((a, b) => b.createdTurn - a.createdTurn);
  return targets[0] ?? null;
}

function findChainAnchorEntry(): (typeof ASSET_ENTRIES)[AssetSector] | undefined {
  return Object.values(ASSET_ENTRIES).find((entry) => isSteelChainMillSector(entry.id));
}

function isSteelChainWaitingDisconnected(state: GameState, city: City): boolean {
  const reason = city.steelChainOpenBlockReason ?? '';
  if (reason.includes('disconnected')) return true;
  const hasMill =
    (state.assets ?? []).some(
      (a) => a.cityId === city.id && isSteelChainMillSector(a.sector) && a.units > 0
    ) ||
    (state.assetConstructions ?? []).some(
      (c) => c.cityId === city.id && isSteelChainMillSector(c.sector) && c.status === 'active'
    ) ||
    (state.pendingAssetOrders ?? []).some(
      (o) => o.cityId === city.id && isSteelChainMillSector(o.sector)
    );
  if (!hasMill) return false;
  const anchorEntry = findChainAnchorEntry();
  if (!anchorEntry) return false;
  const requiredInputs = entryInputKeys(anchorEntry.id);
  if (requiredInputs.length === 0) return false;
  const activeAssets = (state.assets ?? []).filter(
    (a) => a.cityId === city.id && a.units > 0 && !a.paused
  );
  return requiredInputs.some((inputKey) => {
    const resource = inputKey as PhysicalResourceKey;
    return !activeAssets.some((asset) =>
      getAssetPhysicalOutputResources(state, asset).includes(resource)
    );
  });
}

function sectorFeedsChainAnchor(sector: AssetSector): boolean {
  const anchorEntry = findChainAnchorEntry();
  if (!anchorEntry) return false;
  const anchorInputs = new Set(entryInputKeys(anchorEntry.id));
  return entryOutputKeys(sector).some((key) => anchorInputs.has(key));
}

function assetHasHighOutputCover(
  city: City,
  cityView: AgentCityView,
  asset: PropertyAsset
): boolean {
  const entry = ASSET_ENTRIES[asset.sector];
  if (!entry) return false;
  const keys: PhysicalResourceKey[] =
    entry.effects.some((e) => e.id === 'deepExtraction') && isPhysicalResourceKey(asset.resource)
      ? [asset.resource as PhysicalResourceKey]
      : entryPhysicalOutputKeysFromEntry(entry);
  for (const key of keys) {
    const signal = resourceShortageSignal(city, cityView, key);
    if (signal.strongSurplus) return true;
  }
  return false;
}

function isPhysicalResourceKey(key: string | null | undefined): key is PhysicalResourceKey {
  return Boolean(key) && (PHYSICAL_RESOURCE_KEYS as readonly string[]).includes(key as string);
}

function entryPhysicalOutputKeysFromEntry(entry: {
  id: AssetSector;
  outputResource: string | null;
  effects: readonly { id: string }[];
}): PhysicalResourceKey[] {
  const keys: PhysicalResourceKey[] = [];
  for (const k of entryOutputKeys(entry.id)) {
    if (isPhysicalResourceKey(k) && !keys.includes(k)) keys.push(k);
  }
  if (isPhysicalResourceKey(entry.outputResource) && !keys.includes(entry.outputResource)) {
    keys.push(entry.outputResource);
  }
  if (keys.length === 0 && entry.effects.some((e) => e.id === 'ruinRecycling')) {
    for (const k of RECYCLER_PHYSICAL_KEYS) if (!keys.includes(k)) keys.push(k);
  }
  return keys;
}

/** Physical resources an existing asset actually produces (including multi-output sectors and ruin contents). */
export function getAssetPhysicalOutputResources(
  state: GameState,
  asset: PropertyAsset
): PhysicalResourceKey[] {
  const entry = ASSET_ENTRIES[asset.sector];
  if (!entry) return [];
  if (
    entry.effects.some((e) => e.id === 'deepExtraction') &&
    isPhysicalResourceKey(asset.resource)
  ) {
    return [asset.resource];
  }
  let keys = entryPhysicalOutputKeysFromEntry(entry);
  if (entry.effects.some((e) => e.id === 'ruinRecycling')) {
    const tile = getTileByHexId(state, asset.hexId);
    if (tile?.ruins) {
      keys = RECYCLER_PHYSICAL_KEYS.filter((k) => ((tile.ruins as any)?.[k] ?? 0) > 0);
    }
  }
  if (isPhysicalResourceKey(asset.resource) && !keys.includes(asset.resource)) {
    keys.push(asset.resource);
  }
  return keys;
}

function resourceStrongOverproductionWithView(
  state: GameState,
  city: City,
  cityView: AgentCityView,
  resource: PhysicalResourceKey
): boolean {
  const stockView = cityView.stocks[resource];
  const demand = Math.max(
    cityView.balance.demand[resource] ?? 0,
    city.marketStats?.[resource]?.localCons ?? 0,
    city.avgConsumption?.[resource] ?? 0
  );
  return isResourceInStrongOverproduction(state, city, resource, {
    totalStock: stockView?.total,
    demand,
  });
}

/** True when any physical output of the asset is in strong overproduction (pub + priv stock). */
export function isAssetInStrongSurplus(
  state: GameState,
  city: City,
  asset: PropertyAsset,
  cityView?: AgentCityView
): boolean {
  const keys = getAssetPhysicalOutputResources(state, asset);
  for (const key of keys) {
    if (cityView) {
      if (resourceStrongOverproductionWithView(state, city, cityView, key)) return true;
    } else if (isResourceInStrongOverproduction(state, city, key)) {
      return true;
    }
  }
  return false;
}

function entryHasStrongStockOverproduction(
  state: GameState,
  city: City,
  cityView: AgentCityView,
  entry: any,
  asset?: PropertyAsset
): boolean {
  const keys = asset
    ? getAssetPhysicalOutputResources(state, asset)
    : entryPhysicalOutputKeysFromEntry(entry);
  for (const key of keys) {
    if (resourceStrongOverproductionWithView(state, city, cityView, key)) return true;
  }
  return false;
}

function entryInStrongSurplus(
  state: GameState,
  city: City,
  cityView: AgentCityView,
  entry: any,
  asset?: PropertyAsset
): boolean {
  return entryHasStrongStockOverproduction(state, city, cityView, entry, asset);
}

function resourceShortageSignal(
  city: City,
  cityView: AgentCityView,
  key: string
): { shortage: boolean; boost: number; lowCover: boolean; strongSurplus: boolean } {
  const isPhysical = (PHYSICAL_RESOURCE_KEYS as readonly string[]).includes(key);
  if (!isPhysical) return { shortage: false, boost: 0, lowCover: false, strongSurplus: false };
  const resource = key as PhysicalResourceKey;
  const demand = Math.max(
    cityView.balance.demand[resource] ?? 0,
    city.marketStats?.[resource]?.localCons ?? 0,
    city.avgConsumption?.[resource] ?? 0
  );
  const supply = cityView.balance.supply[resource] ?? 0;
  const stockView = cityView.stocks[resource];
  const stock = stockView?.total ?? 0;
  const cover =
    typeof stockView?.turnsCover === 'number'
      ? stockView.turnsCover
      : demand > 0.01
        ? stock / demand
        : stock > 0.01
          ? 99
          : 0;
  const deficit = Math.max(0, demand - supply);
  const price = getCityMarketPriceCents(city, resource);
  const base = Math.max(1, getBaseMarketPriceCents(resource));
  const priceRatio = price / base;
  const stockShort = demand > 0.01 && cover < 4;
  const flowShort = deficit > 0.05 && cover < 6;
  const priceShort = priceRatio > 1.05;
  let boost = 0;
  if (stockShort) boost = Math.max(boost, 0.55 * (1 - cover / 4));
  if (flowShort) boost = Math.max(boost, Math.min(0.9, 0.35 + deficit / Math.max(1, demand) * 0.5));
  if (priceShort) boost = Math.max(boost, Math.min(0.85, (priceRatio - 1) * 0.8));
  const shortage = stockShort || flowShort || priceShort;
  const lowCover = demand > 0.01 && cover < 15;
  const strongSurplus = cover > STRONG_SURPLUS_COVER_TURNS;
  return { shortage, boost, lowCover, strongSurplus };
}

function computeOutputUrgencyMap(
  state: GameState,
  city: City,
  cityView: AgentCityView,
  view: AgentView,
  profile: AgentProfile,
  summary?: CityTurnSummary,
  startupBootstrap = false
): {
  byOutput: Map<string, { urgency: number; needId: NeedId; measure: NeedMeasure }>;
  measures: Map<NeedId, NeedMeasure>;
  priorityNeedIds: Set<NeedId>;
  crisisNeedIds: Set<NeedId>;
} {
  const measures = new Map<NeedId, NeedMeasure>();
  const byOutput = new Map<string, { urgency: number; needId: NeedId; measure: NeedMeasure }>();
  const priorityNeedIds = new Set<NeedId>();
  const suppressedVitalNeeds = new Set<NeedId>();
  const crisisDeathSignal = (
    currentFromSummary: number | undefined,
    currentFromCity: number | undefined,
    prevFromSummary: number | undefined
  ): number => {
    const current = Math.max(currentFromSummary ?? 0, currentFromCity ?? 0);
    if (current <= 0) return 0;
    if (!summary) return current;
    // During a live turn summary carries the previous-turn counter captured before
    // demographics were overwritten. Treat mortality as an ongoing crisis only when
    // deaths persist from the prior turn (not a one-turn transient in a new city).
    if (prevFromSummary === undefined) return current;
    // "Growing" mortality: require a positive previous-turn baseline and a
    // current increase, so a one-turn startup transient does not hijack planning.
    return prevFromSummary > 0 && current > prevFromSummary ? current : 0;
  };
  const crisisSignals = {
    affordabilityDeaths: crisisDeathSignal(
      summary?.affordabilityDeaths,
      city.demographics?.affordabilityDeaths,
      summary?.prevAffordabilityDeaths
    ),
    heatingFuelDeaths: crisisDeathSignal(
      summary?.heatingFuelDeaths,
      city.demographics?.heatingFuelDeaths,
      summary?.prevHeatingFuelDeaths
    ),
    starvationDeaths: crisisDeathSignal(
      summary?.starvationDeaths,
      city.demographics?.starvationDeaths,
      summary?.prevStarvationDeaths
    ),
    waterShortageDeaths: crisisDeathSignal(
      summary?.waterShortageDeaths,
      city.demographics?.waterShortageDeaths,
      summary?.prevWaterShortageDeaths
    ),
  };
  const heatingDeathsCrisis = (crisisSignals.heatingFuelDeaths ?? 0) > 0;
  const affordabilityCrisis = (crisisSignals.affordabilityDeaths ?? 0) > 0;
  const rawCrisisNeedIds =
    startupBootstrap || city.owner < 0
      ? new Set<NeedId>()
      : getCrisisVitalNeedIds(crisisSignals);
  const crisisNeedIds = new Set<NeedId>();
  for (const needId of rawCrisisNeedIds) {
    if (heatingDeathsCrisis && !affordabilityCrisis) {
      const measure = measureNeed(needId, view, cityView);
      const actuallyShort =
        measure.deficit > 0.01 ||
        measure.ratio < 0.95 ||
        resourceShortageSignal(city, cityView, NEED_DEFS[needId].relatedOutputs[0] ?? '').shortage;
      if (!actuallyShort) continue;
    }
    crisisNeedIds.add(needId);
  }
  for (const needId of crisisNeedIds) priorityNeedIds.add(needId);
  const affordabilityOnlyFoodDeficit = isFoodAffordabilityOnlyDeficit(city, summary);
  const waterAffordabilityOnly =
    Boolean(summary) &&
    (summary!.waterAffordabilityDeficit ?? 0) > 0.05 &&
    (summary!.waterPhysicalDeficit ?? 0) <= 0.01;
  const foodNeedId = NEED_IDS.find((id) => isFoodNeed(id));
  const waterNeedId: NeedId | undefined = NEED_IDS.find((id) => isWaterNeed(id));
  const vitalResources: Array<{ needId: NeedId; outputKey: string; measure: NeedMeasure }> = [];
  for (const id of [foodNeedId, waterNeedId].filter(Boolean) as NeedId[]) {
    const outputKey = NEED_DEFS[id].relatedOutputs[0];
    if (!outputKey) continue;
    vitalResources.push({ needId: id, outputKey, measure: measureNeed(id, view, cityView) });
  }
  for (const item of vitalResources) {
    const outputKey = item.outputKey;
    const isPhysical = isPhysicalResourceKey(outputKey);
    const priceCents = isPhysical ? getCityMarketPriceCents(city, outputKey) : 0;
    const baseCents = isPhysical
      ? Math.max(1, getBaseMarketPriceCents(outputKey))
      : 1;
    if (crisisNeedIds.has(item.needId)) continue;
    if (item.needId === foodNeedId && affordabilityOnlyFoodDeficit) {
      suppressedVitalNeeds.add(item.needId);
      continue;
    }
    if (item.needId === waterNeedId && waterAffordabilityOnly) {
      suppressedVitalNeeds.add(item.needId);
      continue;
    }
    if (
      !startupBootstrap &&
      item.measure.deficit <= 0.01 &&
      priceCents < baseCents
    ) {
      suppressedVitalNeeds.add(item.needId);
    }
  }
  const foodEntry = vitalResources.find((x) => x.needId === foodNeedId);
  const waterEntry = vitalResources.find((x) => x.needId === waterNeedId);
  if (!startupBootstrap && foodEntry && waterEntry) {
    const priceAtMostBase = (outputKey: string): boolean => {
      if (!isPhysicalResourceKey(outputKey)) return false;
      return (
        getCityMarketPriceCents(city, outputKey) <=
        Math.max(1, getBaseMarketPriceCents(outputKey))
      );
    };
    const entryDeficit = (
      entry: { outputKey: string },
      measure: NeedMeasure
    ): number => {
      const key = entry.outputKey as PhysicalResourceKey;
      const summaryDeficit = Number(
        (summary?.deficits as Partial<Record<PhysicalResourceKey, number>> | undefined)?.[key] ?? 0
      );
      return Math.max(summaryDeficit, measure.deficit);
    };
    const foodScarce =
      !suppressedVitalNeeds.has(foodEntry.needId) &&
      (entryDeficit(foodEntry, foodEntry.measure) > 0.05 || foodEntry.measure.ratio < 0.75);
    const waterScarce =
      !suppressedVitalNeeds.has(waterEntry.needId) &&
      (entryDeficit(waterEntry, waterEntry.measure) > 0.05 || waterEntry.measure.ratio < 0.75);
    const foodAmple =
      foodEntry.measure.deficit <= 0.01 &&
      foodEntry.measure.ratio >= 0.95 &&
      priceAtMostBase(foodEntry.outputKey);
    const waterAmple =
      waterEntry.measure.deficit <= 0.01 &&
      waterEntry.measure.ratio >= 0.95 &&
      priceAtMostBase(waterEntry.outputKey);
    const ratioGap = Math.abs(foodEntry.measure.ratio - waterEntry.measure.ratio);
    const sharpSkew =
      ratioGap >= 0.25 &&
      ((foodScarce && waterAmple) || (waterScarce && foodAmple));
    if (sharpSkew) {
      // Sharp vital-resource availability skew: prioritize the scarce need and
      // do not spend the turn on the abundant one, unless an active mortality
      // crisis requires simultaneous attention to both vital resources.
      if (foodScarce) {
        priorityNeedIds.add(foodEntry.needId);
        if (!crisisNeedIds.has(waterEntry.needId)) suppressedVitalNeeds.add(waterEntry.needId);
      } else {
        priorityNeedIds.add(waterEntry.needId);
        if (!crisisNeedIds.has(foodEntry.needId)) suppressedVitalNeeds.add(foodEntry.needId);
      }
    }
  }
  for (const needId of NEED_IDS) {
    const def = NEED_DEFS[needId];
    const measure = measureNeed(needId, view, cityView);
    measures.set(needId, measure);
    if (suppressedVitalNeeds.has(needId)) {
      continue;
    }
    let weight = 1;
    for (const tag of def.tags) {
      const w = profile.tagWeights[tag];
      if (typeof w === 'number' && Number.isFinite(w)) weight = Math.max(weight, w);
    }
    let urgency = Math.max(0, def.urgency(measure)) * weight;
    if (priorityNeedIds.has(needId)) urgency *= 1.5;
    if (crisisNeedIds.has(needId)) urgency = Math.max(1.4, urgency * 1.5);
    for (const output of def.relatedOutputs) {
      const signal = resourceShortageSignal(city, cityView, output);
      if (signal.boost > 0) urgency = Math.max(urgency, signal.boost * weight);
      if (signal.lowCover && !signal.strongSurplus) {
        urgency = Math.max(urgency, 0.35 * weight);
      }
      const prev = byOutput.get(output);
      if (!prev || urgency > prev.urgency) {
        byOutput.set(output, { urgency, needId, measure });
      }
    }
  }
  // A missing downstream link whose inputs are already produced locally is worth completing.
  const presentSectors = new Set(
    cityView.assets.filter((a) => a.units > 0 && !a.paused).map((a) => a.sector)
  );
  const existingOutputs = new Set<string>();
  for (const sector of presentSectors) {
    for (const key of entryOutputKeys(sector)) existingOutputs.add(key);
  }
  const entries = getAssetCatalogIndexes().entries;
  const rawKeys = new Set(Object.keys(RAW_MARKET_PRICES));
  const boostOutput = (outKey: string, minUrgency: number) => {
    const needId = NEED_IDS.find((id) => NEED_DEFS[id].relatedOutputs.includes(outKey));
    if (!needId) return;
    if (suppressedVitalNeeds.has(needId)) return;
    const measure = measures.get(needId)!;
    const prev = byOutput.get(outKey);
    if (!prev || minUrgency > prev.urgency) {
      byOutput.set(outKey, { urgency: minUrgency, needId, measure });
    }
  };
  const neededRawInputs = new Set<string>();
  for (const sector of presentSectors) {
    const activeEntry = ASSET_ENTRIES[sector];
    if (!activeEntry) continue;
    const ins = entryInputKeys(sector);
    const isRawAnchor = ins.length >= 2 && ins.every((key) => rawKeys.has(key));
    if (ins.length > 0) {
      for (const key of ins) {
        if (!rawKeys.has(key)) continue;
        const signal = resourceShortageSignal(city, cityView, key);
        if (isRawAnchor && !existingOutputs.has(key)) {
          if (!signal.strongSurplus) neededRawInputs.add(key);
          continue;
        }
        if (!signal.shortage) continue;
        neededRawInputs.add(key);
      }
    }
  }
  for (const entry of entries) {
    if (presentSectors.has(entry.id)) continue;
    const ins = entryInputKeys(entry.id);
    if (ins.length < 2 || !ins.every((key) => rawKeys.has(key))) continue;
    if (!ins.some((key) => existingOutputs.has(key))) continue;
    for (const outKey of entryOutputKeys(entry.id)) boostOutput(outKey, 1.4);
    for (const key of ins) {
      if (existingOutputs.has(key)) continue;
      const signal = resourceShortageSignal(city, cityView, key);
      if (signal.strongSurplus) continue;
      neededRawInputs.add(key);
    }
  }
  // Independent heating-coal and thermal-generation signal from the unified city heat balance.
  // Never depends on summary.deficits.coal or an existing steel chain, and never triggers steel_mill.
  const heatBalance = computeCityHeatBalance(state, city, {
    civTier: cityView.civTier,
  });
  const heatFuelKey = heatBalance.fuelResource;
  const heatServiceKey = heatBalance.heatServiceKey;
  const heatFuelStock = cityView.stocks[heatFuelKey]?.total ?? 0;
  const heatFuelSupply = cityView.balance.supply[heatFuelKey] ?? 0;
  const heatDemandShort = heatBalance.residualHeatNeed > 0.05;
  const heatFuelShort =
    heatBalance.coalNeed > 0.01 &&
    (heatFuelStock < Math.max(1, heatBalance.coalNeed * 4) ||
      heatFuelSupply + 0.05 < heatBalance.coalNeed);
  if (heatDemandShort) {
    const heatRatio =
      heatBalance.heatDemand > 1e-6
        ? Math.min(1, heatBalance.heatSupply / heatBalance.heatDemand)
        : 1;
    const heatBoost = Math.max(0.45, Math.min(1.2, 0.45 + (1 - heatRatio) * 0.75));
    boostOutput(heatServiceKey, heatBoost);
  }
  if (heatFuelShort) {
    const fuelCover =
      heatBalance.coalNeed > 0.01 ? heatFuelStock / heatBalance.coalNeed : Number.POSITIVE_INFINITY;
    const fuelHeatBoost = Math.max(0.45, Math.min(1.2, 0.45 + Math.max(0, 1 - fuelCover / 4) * 0.75));
    boostOutput(heatFuelKey, fuelHeatBoost);
  }

  // Explicit strategic construction-metal trigger: evaluates actual demand (including
  // active downstream consumers), deficits and stock cover. Raises output AND raw
  // inputs even with an empty chain (no existing mill and no existing raw producer).
  const millEntry = entries.find((candidate) => isSteelChainMillSector(candidate.id));
  const metalKey = millEntry?.outputResource as PhysicalResourceKey | undefined;
  if (metalKey) {
    const metalDemand = Math.max(
      cityView.balance.demand[metalKey] ?? 0,
      city.marketStats?.[metalKey]?.localCons ?? 0,
      city.avgConsumption?.[metalKey] ?? 0
    );
    const metalSupply = cityView.balance.supply[metalKey] ?? 0;
    const metalStock = cityView.stocks[metalKey]?.total ?? 0;
    const metalCover =
      metalDemand > 0.01 ? metalStock / metalDemand : metalStock > 0.01 ? Number.POSITIVE_INFINITY : 0;
    const metalDeficitRecorded =
      (summary?.deficits?.[metalKey] ?? 0) > 0.05 ||
      (city.logisticsStats?.deficits?.[metalKey] ?? 0) > 0.05;
    const hasMetalConsumer = cityView.assets.some(
      (a) =>
        a.units > 0 &&
        !a.paused &&
        ((SECTOR_DEFS[a.sector]?.inputsPerUnit?.[metalKey] ?? 0) > 0)
    );
    const metalStrategicNeed =
      metalDeficitRecorded ||
      (metalDemand > 0.05 &&
        (metalSupply + 0.05 < metalDemand || metalCover < STRONG_SURPLUS_COVER_TURNS)) ||
      (hasMetalConsumer && metalCover < STRONG_SURPLUS_COVER_TURNS);
    const metalSig = resourceShortageSignal(city, cityView, metalKey);
    if (metalStrategicNeed && !metalSig.strongSurplus) {
      boostOutput(metalKey, Math.max(1.0, metalDeficitRecorded ? 1.4 : 1.1));
      for (const candidateMill of entries) {
        if (!isSteelChainMillSector(candidateMill.id)) continue;
        for (const rawKey of entryInputKeys(candidateMill.id)) {
          if (!rawKeys.has(rawKey)) continue;
          if (existingOutputs.has(rawKey)) continue;
          const sig = resourceShortageSignal(city, cityView, rawKey);
          if (!sig.strongSurplus) neededRawInputs.add(rawKey);
        }
      }
    }
  }

  for (const rawKey of neededRawInputs) {
    if (existingOutputs.has(rawKey)) continue;
    const hasProducer = entries.some((candidate) => entryOutputKeys(candidate.id).includes(rawKey));
    if (hasProducer) boostOutput(rawKey, 1.4);
  }
  // Propagate demand upstream through catalog input graph so producers of missing inputs
  // can be evaluated even before the input resource itself shows an immediate deficit.
  for (let pass = 0; pass < 2; pass++) {
    for (const entry of entries) {
      const outs = entryOutputKeys(entry.id);
      const ins = entryInputKeys(entry.id);
      if (outs.length === 0 || ins.length === 0) continue;
      let bestOut = 0;
      let bestOutNeedId: NeedId | undefined;
      for (const key of outs) {
        const entryUrgency = byOutput.get(key);
        const u = entryUrgency?.urgency ?? 0;
        if (u > bestOut) {
          bestOut = u;
          bestOutNeedId = entryUrgency?.needId;
        }
      }
      if (bestOut <= 0) continue;
      for (const inputKey of ins) {
        const derived = bestOut * 0.7;
        const prev = byOutput.get(inputKey);
        if (!prev || derived > prev.urgency) {
          const needId = NEED_IDS.find((id) => NEED_DEFS[id].relatedOutputs.includes(inputKey));
          if (needId) {
            if (suppressedVitalNeeds.has(needId)) continue;
            // Do not let a mortality-crisis vital need spill urgency into
            // non-crisis consumer/growth needs through the input graph.
            if (
              bestOutNeedId &&
              crisisNeedIds.has(bestOutNeedId) &&
              !crisisNeedIds.has(needId)
            ) {
              continue;
            }
            byOutput.set(inputKey, {
              urgency: crisisNeedIds.has(needId)
                ? Math.max(1.4, derived * 1.5)
                : priorityNeedIds.has(needId)
                  ? derived * 1.5
                  : derived,
              needId,
              measure: measures.get(needId)!,
            });
          }
        }
      }
    }
  }
  return { byOutput, measures, priorityNeedIds, crisisNeedIds };
}

function needUrgencyForEntry(
  sector: AssetSector,
  byOutput: Map<string, { urgency: number; needId: NeedId; measure: NeedMeasure }>
): { urgency: number; needId: NeedId; measure: NeedMeasure; outputKey: string } | null {
  const entry = ASSET_ENTRIES[sector];
  if (!entry) return null;
  const keys = entryOutputKeys(sector);
  let best: { urgency: number; needId: NeedId; measure: NeedMeasure; outputKey: string } | null = null;
  for (const key of keys) {
    const info = byOutput.get(key);
    if (!info || info.urgency <= 0) continue;
    if (!best || info.urgency > best.urgency) {
      best = { ...info, outputKey: key };
    }
  }
  return best;
}

function hasOpenFarmEnvironmentalStress(
  state: GameState,
  tile: { hazards?: { rad: number; toxin: number; volcanic: number; acid: number } } | null
): boolean {
  const planet = getPlanetOrBaseline(state);
  if (planet.rhl > 1e-6 || planet.bhl > 1e-6) return true;
  if (planet.waterQuality !== 'fresh') return true;
  if (planet.atmosphere !== 'breathable' || planet.seasons > 1) return true;
  const temp = getCurrentSeasonTemperature(planet, state.seasonIndex ?? 0);
  if (Math.abs(temp - 14) > 0.01) return true;
  const h = tile?.hazards;
  if (h && (h.rad > 1e-6 || h.toxin > 1e-6 || h.volcanic > 1e-6 || h.acid > 1e-6)) return true;
  return false;
}

function closureForEntry(
  sector: AssetSector,
  outputKey: string,
  measure: NeedMeasure,
  units: number,
  effectiveOutputPerUnit?: number
): { closureRatio: number; outputPerUnit: number } {
  const entry = ASSET_ENTRIES[sector];
  if (!entry) return { closureRatio: 0, outputPerUnit: 0 };
  let outputPerUnit =
    typeof effectiveOutputPerUnit === 'number' &&
    Number.isFinite(effectiveOutputPerUnit) &&
    effectiveOutputPerUnit >= 0
      ? effectiveOutputPerUnit
      : entryUnitsOutputPerUnit(entry, outputKey);
  if (outputPerUnit <= 0 && effectiveOutputPerUnit === undefined) {
    for (const key of entryOutputKeys(sector)) {
      outputPerUnit = Math.max(outputPerUnit, entryUnitsOutputPerUnit(entry, key));
    }
  }
  const gain = outputPerUnit * Math.max(1, units);
  const deficit = Math.max(0.01, measure.deficit);
  const closureRatio = clamp01(gain / deficit);
  return { closureRatio, outputPerUnit };
}

function repeatedNeedPenalty(city: City, category: string, turn: number): number {
  const mem = city.investNeedRepeat?.[category];
  if (!mem) return 1;
  const gap = turn - mem.lastTurn;
  if (gap < 0 || gap > 2) return 1;
  const exponent = gap === 2 ? Math.max(1, mem.streak - 1) : Math.max(1, mem.streak);
  return Math.max(0.12, Math.pow(0.55, exponent));
}

function openFirstInstallmentMaterialsAvailable(
  state: GameState,
  city: City,
  owner: OwnerKey,
  sector: AssetSector,
  starterUnits: number,
  criticalStateSteelReserveUnits: number
): boolean {
  const mat = computeAssetMaterialCost(sector, starterUnits, true, 0, 1);
  const pseudo = {
    owner,
    sector,
    origin: owner === 'state' ? 'player' : 'private_ai',
    bufferedSteelUnits: 0,
    progressBps: 0,
    downPaymentDone: false,
  } as Record<string, unknown>;
  for (const [key, qty] of Object.entries(mat)) {
    const suffix = key.charAt(0).toUpperCase() + key.slice(1);
    pseudo[`required${suffix}Units`] = toStockUnits(Math.max(0, Number(qty) || 0));
    pseudo[`consumed${suffix}Units`] = 0;
  }
  for (const resource of PHYSICAL_RESOURCE_KEYS) {
    const required = getStagedNextMilestoneMaterialUnits(
      pseudo as any,
      resource,
      PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS
    );
    if (required <= 1e-6) continue;
    const available = getStagedAvailableMaterialUnits(state, city, pseudo as any, resource, {
      criticalStateSteelReserveUnits: Math.max(0, Math.trunc(criticalStateSteelReserveUnits)),
    });
    if (available + 1e-6 < required) return false;
  }
  return true;
}

function preflightCommon(
  state: GameState,
  city: City,
  owner: OwnerKey,
  sector: AssetSector,
  tile: PlannerTileRef | null
): string | undefined {
  const entry = ASSET_ENTRIES[sector];
  if (!entry) return 'catalog_missing';
  if (!entrySectorDefExists(sector)) return undefined;
  const existingConstructions = findUnfinishedConstructionForTarget(state, city.id, 'open', {
    hexId: tile?.hexId ?? null,
    sector,
  });
  if (existingConstructions) return 'construction_in_progress';
  if (hasActiveOrJustCompletedOpenConstruction(state, city.id, sector)) return 'already_constructing';
  if (hasStalledDuplicateSectorAsset(state, city.id, sector, { city })) return 'duplicate_stalled';
  const cooldown = city.sectorLossClose?.[sector];
  const turn = state.turn ?? 1;
  if (cooldown && turn < cooldown.cooldownUntilTurn) return 'loss_close_cooldown';
  if (owner !== 'state' && (city.privateSectorCooldownUntil?.[sector] ?? 0) > turn) {
    return 'private_cooldown';
  }
  if (owner === 'state' && city.owner < 0) return 'neutral_no_state';
  return undefined;
}

function reject(
  rejected: PlannerRejection[],
  optionId: string,
  kind: string,
  needId: string | null,
  reason: string
): void {
  rejected.push({ id: optionId, kind, needId, reason });
}

export function enumerateCatalogOptions(
  state: GameState,
  city: City,
  options: CatalogPlannerOptions,
  context?: {
    view: AgentView;
    cityView: AgentCityView;
    profile: AgentProfile;
    owners: OwnerBudget[];
    turn: number;
  }
): { options: PlannerOption[]; rejected: PlannerRejection[]; context: NonNullable<typeof context> } {
  const isNeutral = city.owner < 0;
  const profileId = isNeutral ? 'neutral' : options.profile ?? (state.players[city.owner]?.isAI ? 'public' : 'autopilot');
  const profile = getAgentProfile(profileId, resolveAgentDifficulty(state));
  const view = context?.view ?? buildAgentView(state, city.owner, profileId);
  const cityView = context?.cityView ?? view.cities.find((c) => c.id === city.id)!;
  const owners = context?.owners ?? buildOwnerBudgets(state, city, profileId, options);
  const turn = context?.turn ?? options.turn ?? state.turn ?? 1;
  const ctx = { view, cityView, profile, owners, turn };
  const { byOutput, measures, priorityNeedIds, crisisNeedIds } = computeOutputUrgencyMap(
    state,
    city,
    cityView,
    view,
    profile,
    options.summary,
    Boolean(options.startupBootstrap)
  );
  const cityAssets = (state.assets ?? []).filter((a) => a.cityId === city.id);
  const activeAssets = cityAssets.filter((a) => a.units > 0);
  const energyOutputKey = getEnergyOutputKey();
  const energyInfo = energyOutputKey ? byOutput.get(energyOutputKey) : undefined;
  const energyProducerPresent = activeAssets.some((a) => {
    if (a.paused) return false;
    const e = ASSET_ENTRIES[a.sector];
    return Boolean(e && e.io.energyProdPerUnit > 0);
  });
  const energyShortage = Boolean(energyInfo && energyInfo.measure.ratio < 0.95);
  const summaryEnergyRatio =
    typeof options.summary?.energyRatio === 'number' &&
    Number.isFinite(options.summary.energyRatio)
      ? options.summary.energyRatio
      : undefined;
  const currentEnergyRatio = summaryEnergyRatio ?? energyInfo?.measure.ratio ?? 1;
  const energyTight =
    energyShortage ||
    (!options.startupBootstrap &&
      summaryEnergyRatio !== undefined &&
      summaryEnergyRatio < 0.95);
  // A mild shortfall must not blacklist every energy consumer: vital services and
  // (during mild deficits) infrastructure such as warehouses and logistics remain
  // buildable, while discretionary factories still wait for new power capacity.
  const ENERGY_PRIORITY_MILD_DEFICIT_RATIO = 0.85;
  const energyPriorityExempt = (
    entry: (typeof ASSET_ENTRIES)[AssetSector]
  ): boolean =>
    !options.startupBootstrap &&
    currentEnergyRatio >= ENERGY_PRIORITY_MILD_DEFICIT_RATIO &&
    (entry.tags.includes('vital') || entry.tags.includes('infrastructure'));
  const needsPowerToOpen = (entry: (typeof ASSET_ENTRIES)[AssetSector]): boolean =>
    entry.effects.some((e) => e.id === 'closedAgriculture') &&
    energyTight &&
    !energyProducerPresent &&
    currentEnergyRatio < ENERGY_PRIORITY_MILD_DEFICIT_RATIO;
  const totalPrivateInvestFreeCents = options.startupBootstrap
    ? Number.POSITIVE_INFINITY
    : getTotalPrivateInvestFreeCents(state, city);
  const result: PlannerOption[] = [];
  const rejected: PlannerRejection[] = [];

  // --- open options from the catalog ---
  for (const entry of getAssetCatalogIndexes().entries) {
    const sector = entry.id;
    const needInfo = needUrgencyForEntry(sector, byOutput);
    if (!needInfo || needInfo.urgency <= 0.001) continue;
    if (
      crisisNeedIds.has(needInfo.needId) &&
      entry.effects.some((effect) => effect.id === 'ruinRecycling')
    ) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'crisis_vital_source');
      continue;
    }
    if (needsPowerToOpen(entry)) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'requires_power');
      continue;
    }
    if (
      !options.startupBootstrap &&
      isCharcoalKilnSector(sector) &&
      shouldBlockNewCharcoalKilnOpen(state, city, options.summary)
    ) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'low_profitability');
      continue;
    }
    if (
      !options.startupBootstrap &&
      energyTight &&
      entry.io.energyNeedPerUnit > 0 &&
      entry.io.energyProdPerUnit <= 0 &&
      !isSteelChainMillSector(sector) &&
      !energyPriorityExempt(entry)
    ) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'energy_priority');
      continue;
    }
    if (
      !options.startupBootstrap &&
      entry.io.energyProdPerUnit > 0 &&
      !isPowerPlantOperationalFuelAvailable(state, city, sector)
    ) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'input_chain_missing');
      continue;
    }
    const existingSame = activeAssets.filter((a) => a.sector === sector);
    if (existingSame.length > 0) continue;
    if (isHitechFabSector(sector) && isHitechFabBlockedBySteelPriority(state, city, options.summary)) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'steel_deficit_priority');
      continue;
    }
    const stateSurplusAutoPaused =
      !options.startupBootstrap &&
      owners.some((ob) =>
        isSectorSurplusAutoPauseBlockedForOwner(city, sector, ob.owner)
      );
    if (stateSurplusAutoPaused) {
      // Opening a fuel/resource factory into an already stalled public surplus
      // would immediately autoPause next turn (reason "surplus").
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'strong_surplus');
    }
    if (!options.startupBootstrap && isSteelChainMillSector(sector)) {
      const rawKeySet = new Set(Object.keys(RAW_MARKET_PRICES));
      const chainInputKeys = new Set(entryInputKeys(sector).filter((k) => rawKeySet.has(k)));
      const inputSourceBuilding = getAssetCatalogIndexes().entries.some(
        (candidate) =>
          !isSteelChainMillSector(candidate.id) &&
          entryOutputKeys(candidate.id).some((outKey) => chainInputKeys.has(outKey)) &&
          hasActiveOrJustCompletedOpenConstruction(state, city.id, candidate.id)
      );
      if (inputSourceBuilding) {
        reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'input_chain_building');
        continue;
      }
      const chainGate = canOpenChainedSector(
        state,
        city,
        sector,
        options.logisticsSnapshot,
        options.summary
      );
      if (!chainGate.ok && chainGate.reason === 'disconnected') {
        // A steel_mill cannot open before its connected iron/coal (or kiln) links exist.
        // Skip it in favor of the input-chain options instead of repeatedly selecting it
        // and failing in execution with chained_disconnected every turn.
        reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'input_chain_missing');
        continue;
      }
      if (!chainGate.ok && chainGate.reason === 'no_free_coal') {
        reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'no_free_coal');
        continue;
      }
    }
    if (
      entrySectorDefExists(sector) &&
      entry.outputResource &&
      activeAssets.some((a) => {
        if (a.paused) return false;
        const existingEntry = ASSET_ENTRIES[a.sector];
        return existingEntry?.outputResource === entry.outputResource;
      })
    ) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'already_produced');
      continue;
    }
    const needSignal = resourceShortageSignal(city, cityView, needInfo.outputKey);
    const needShortage = needSignal.shortage || needSignal.lowCover;
    const allowUrgentStrongSurplusOpen =
      needInfo.urgency >= 1.39 || crisisNeedIds.has(needInfo.needId);
    const entryStrongSurplus = entryInStrongSurplus(state, city, cityView, entry);
    const waterPumpStrongSurplus =
      !options.startupBootstrap &&
      isWaterPumpSector(sector) &&
      entryStrongSurplus;
    if (
      !options.startupBootstrap &&
      (waterPumpStrongSurplus ||
        (entryStrongSurplus && !needShortage && !allowUrgentStrongSurplusOpen))
    ) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'strong_surplus');
      continue;
    }
    if (entry.effects.some((e) => e.id === 'policeService')) continue;
    const rawKeysForBlock = new Set(Object.keys(RAW_MARKET_PRICES));
    const existingOutputsForBlock = new Set<string>();
    for (const a of activeAssets) {
      const ae = ASSET_ENTRIES[a.sector];
      if (!ae) continue;
      for (const k of entryOutputKeys(a.sector)) existingOutputsForBlock.add(k);
    }
    const rawInputKeys = entryInputKeys(sector).filter((k) => rawKeysForBlock.has(k));
    const blockedRawInput =
      rawInputKeys.length >= 2
        ? rawInputKeys.find((inputKey) => {
            if (existingOutputsForBlock.has(inputKey)) return false;
            const sig = resourceShortageSignal(city, cityView, inputKey);
            return sig.shortage || sig.lowCover;
          })
        : undefined;
    if (blockedRawInput) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'input_chain_missing');
      continue;
    }
    const allRawInputs = entryInputKeys(sector);
    if (allRawInputs.length >= 2 && allRawInputs.every((k) => rawKeysForBlock.has(k))) {
      const missingWithNoSite = allRawInputs.find((inputKey) => {
        if (existingOutputsForBlock.has(inputKey)) return false;
        const producers = getEntriesProducingOutput(inputKey).filter(
          (candidate) => candidate.id !== sector
        );
        return !producers.some((candidate) => {
          const placement = findBestPlacement(state, city, candidate.id);
          return candidate.isUrban || Boolean(placement.tile);
        });
      });
      if (missingWithNoSite) {
        reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'input_chain_no_site');
        continue;
      }
    }
    if (hasActiveOrJustCompletedOpenConstruction(state, city.id, sector)) continue;
    const lossCd = city.sectorLossClose?.[sector];
    if (lossCd && turn < lossCd.cooldownUntilTurn) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'loss_close_cooldown');
      continue;
    }
    const pendingSiteTarget = getPendingSiteTargetForSector(city, sector);
    const steelChainWaitingDisconnected =
      !entry.isUrban &&
      sectorFeedsChainAnchor(sector) &&
      isSteelChainWaitingDisconnected(state, city);
    let placement: ReturnType<typeof findBestPlacement> | null = null;
    let usedPlannedTarget = false;
    const placementRiverSet = new Set(state.riverEdges ?? []);
    if (!entry.isUrban && pendingSiteTarget) {
      const pendingPlacement = evaluatePlacementTile(
        state,
        city,
        sector,
        {
          x: pendingSiteTarget.x,
          y: pendingSiteTarget.y,
          hexId: hexKey(pendingSiteTarget.x, pendingSiteTarget.y),
        },
        placementRiverSet
      );
      if (pendingPlacement) {
        placement = pendingPlacement;
        usedPlannedTarget = true;
      }
    }
    if (!placement && steelChainWaitingDisconnected) {
      const connectedPlacement = findConnectedPlacement(state, city, sector, placementRiverSet);
      if (connectedPlacement) {
        placement = connectedPlacement;
        usedPlannedTarget = true;
      }
    }
    if (!placement) placement = findBestPlacement(state, city, sector);
    if (
      steelChainWaitingDisconnected &&
      placement.tile &&
      city.owner >= 0 &&
      isSiteRoadReachable(state, city.owner, placement.tile.x, placement.tile.y)
    ) {
      usedPlannedTarget = true;
    }
    if (!placement.tile && !entry.isUrban) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, placement.reason ?? 'no_valid_site');
      continue;
    }
    if (entry.isUrban && placement.reason) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, placement.reason);
      continue;
    }
    const estimate = estimateOpenCostCents(state, city, sector, placement.tile, placement.reserveRatio);
    if (!estimate.valid) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, estimate.reason ?? 'preflight_failed');
      continue;
    }
    let siteRoadPlan: ReturnType<typeof findRoadConnectionPlan> | null = null;
    if (
      !entry.isUrban &&
      city.owner >= 0 &&
      placement.tile &&
      (placement.tile.x !== city.x || placement.tile.y !== city.y)
    ) {
      siteRoadPlan = findRoadConnectionPlan(
        state,
        placement.tile.x,
        placement.tile.y,
        city.owner,
        DEFAULT_ROAD_TIER
      );
      if (siteRoadPlan.connected === false) {
        reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'no_road_connection');
        continue;
      }
    }
    const siteRoadNeededTiles = siteRoadPlan?.neededTiles.length ?? 0;
    const siteRoadCostCents =
      siteRoadNeededTiles > 0
        ? Math.max(1, Math.round((siteRoadPlan?.cost.derived?.credits ?? 0) * 100))
        : 0;
    const shortage = needShortage;
    if (!options.startupBootstrap && isCharcoalKilnSector(sector) && estimate.netPerUnit <= 0) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'low_profitability');
      continue;
    }
    if (estimate.netPerUnit <= 0 && needInfo.urgency < 0.65 && !shortage) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'unprofitable');
      continue;
    }
    if (estimate.payback !== null && estimate.payback > 90 && needInfo.urgency < 0.6 && !shortage) {
      reject(rejected, `open:${sector}`, 'open', needInfo.needId, 'payback_too_long');
      continue;
    }
    if (placement.tile && entrySectorDefExists(sector)) {
      const pre = preflightCommon(state, city, 'state', sector, placement.tile);
      if (pre) {
        reject(rejected, `open:${sector}`, 'open', needInfo.needId, pre);
        continue;
      }
    }
    const placementTile = placement.tile
      ? state.tiles[placement.tile.y * state.width + placement.tile.x] ?? null
      : null;
    const useEffectiveOutput =
      entry.effects.some((e) => e.id === 'fertileAgriculture') &&
      hasOpenFarmEnvironmentalStress(state, placementTile);
    const closureRaw = closureForEntry(
      sector,
      needInfo.outputKey,
      needInfo.measure,
      estimate.starterUnits,
      useEffectiveOutput ? placement.outputPerUnit : undefined
    );
    const closure =
      needInfo.urgency >= 1.39
        ? { ...closureRaw, closureRatio: Math.max(closureRaw.closureRatio, 0.5) }
        : closureRaw;
    const category = needInfo.outputKey;
    const penalty = repeatedNeedPenalty(city, category, turn);
    const tagWeight = profile.tagWeights[profileTagForEntry(entry.tags)] ?? 1;
    const cost = Math.max(1, estimate.costCents);
    const buildTurns = Math.max(1, entry.costs.buildTurns ?? 1);
    const needDef = NEED_DEFS[needInfo.needId];
    const vitalShortageBoost =
      needDef.tags.includes('vital') && needInfo.measure.ratio < 0.95 ? 3 : 1;
    const pricePremiumBoost = (() => {
      const isPhysical = (PHYSICAL_RESOURCE_KEYS as readonly string[]).includes(needInfo.outputKey);
      if (!isPhysical) return 1;
      const price = getCityMarketPriceCents(city, needInfo.outputKey as PhysicalResourceKey);
      const base = Math.max(1, getBaseMarketPriceCents(needInfo.outputKey as PhysicalResourceKey));
      return 1 + Math.max(0, price / base - 1) * 4;
    })();
    const utility =
      (Math.max(0.05, closure.closureRatio) * needInfo.urgency * tagWeight * penalty * vitalShortageBoost * pricePremiumBoost) /
      (1 + cost / 1200 + buildTurns * 0.08);
    for (const ob of owners) {
      if (ob.budgetCents <= 0) continue;
      if (ob.owner === 'state' && isNeutral) continue;
      if (
        !options.startupBootstrap &&
        isSectorSurplusAutoPauseBlockedForOwner(city, sector, ob.owner)
      ) {
        continue;
      }
      if (ob.owner !== 'state' && (city.privateSectorCooldownUntil?.[sector] ?? 0) > turn) {
        reject(rejected, `open:${ob.owner}:${sector}`, 'open', needInfo.needId, 'private_cooldown');
        continue;
      }
      if (!options.startupBootstrap) {
        const marginGate = evaluateStateOrServiceMarginGate({
          state,
          city,
          sector,
          tile: placementTile,
          existingAsset: null,
          owner: ob.owner,
        });
        if (!marginGate.allowed) {
          reject(rejected, `open:${ob.owner}:${sector}`, 'open', needInfo.needId, marginGate.reason ?? 'unprofitable');
          continue;
        }
        const recentInputBlock = getStagedOpenInputFailureBlock(
          state,
          city,
          ob.owner,
          sector,
          estimate.starterUnits,
          turn
        );
        if (recentInputBlock.blocked) {
          reject(rejected, `open:${ob.owner}:${sector}`, 'open', needInfo.needId, 'recent_input_deficit');
          continue;
        }
      }
      const openX = placement.tile?.x ?? city.x;
      const openY = placement.tile?.y ?? city.y;
      const criticalReserveForPrivate =
        ob.owner === 'state'
          ? 0
          : getCriticalStateSteelReserveUnitsForOpen(state, city, sector);
      const materialAccess = {
        enforceStateSaleFlag: ob.owner !== 'state',
        allowStateSurplusAboveReserve: true,
        privateKeysFirst: true,
        criticalStateSteelReserveUnits: criticalReserveForPrivate,
        preservePrivateSteel: false,
      };
      const fullMaterialsOk = entrySectorDefExists(sector)
        ? (() => {
            const materialCheck = checkAssetMaterialCost(
              city,
              ob.owner,
              sector,
              estimate.starterUnits,
              true,
              state,
              openX,
              openY,
              0,
              1,
              materialAccess
            );
            return materialCheck.ok && (materialCheck.remoteSteel ?? 0) <= 0.01;
          })()
        : true;
      const openCreditCents = Math.max(0, cost - estimate.materialCostCents);
      const ownerMaterialCharge = entrySectorDefExists(sector)
        ? (() => {
            const matCost = computeAssetMaterialCost(
              sector,
              estimate.starterUnits,
              true,
              0,
              1
            );
            const charge = estimateLocalMaterialChargeCents(
              city,
              ob.owner,
              matCost,
              state,
              ownerWallet(city, ob.owner, city.owner),
              options.freshOutput,
              materialAccess
            );
            return charge === Number.MAX_SAFE_INTEGER ? estimate.materialCostCents : charge;
          })()
        : 0;
      const ownerCashCost = Math.max(1, openCreditCents + ownerMaterialCharge);
      const staged = ob.owner !== 'state' && (ob.budgetCents < ownerCashCost || !fullMaterialsOk);
      const firstInstallment = Math.ceil(
        (ownerCashCost * PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS) / 10000
      );
      if (ob.owner === 'state') {
        if (ob.budgetCents < ownerCashCost) {
          reject(rejected, `open:${ob.owner}:${sector}`, 'open', needInfo.needId, 'insufficient_budget');
          continue;
        }
        if (!fullMaterialsOk) {
          reject(rejected, `open:${ob.owner}:${sector}`, 'open', needInfo.needId, 'insufficient_materials');
          continue;
        }
      } else if (staged) {
        if (countActivePrivateConstructions(state, city.id) >= 2) {
          reject(rejected, `open:${ob.owner}:${sector}`, 'open', needInfo.needId, 'construction_limit');
          continue;
        }
        if (ob.budgetCents < firstInstallment || ob.freeCents < firstInstallment) {
          reject(rejected, `open:${ob.owner}:${sector}`, 'open', needInfo.needId, 'insufficient_budget');
          continue;
        }
        if (
          !options.startupBootstrap &&
          entrySectorDefExists(sector) &&
          !hasFullStagedOpenHitechAvailability(
            state,
            city,
            ob.owner,
            sector,
            estimate.starterUnits,
            criticalReserveForPrivate
          )
        ) {
          reject(rejected, `open:${ob.owner}:${sector}`, 'open', needInfo.needId, 'insufficient_materials');
          continue;
        }
        if (!options.startupBootstrap && totalPrivateInvestFreeCents < ownerCashCost) {
          // Never launch a staged private project that current private capital cannot
          // finish: it would drain every investPool to its floor for many turns while
          // still remaining stuck in the budget wait state.
          reject(rejected, `open:${ob.owner}:${sector}`, 'open', needInfo.needId, 'insufficient_budget');
          continue;
        }
        if (
          !isSteelChainMillSector(sector) &&
          !openFirstInstallmentMaterialsAvailable(
            state,
            city,
            ob.owner,
            sector,
            estimate.starterUnits,
            criticalReserveForPrivate
          )
        ) {
          reject(rejected, `open:${ob.owner}:${sector}`, 'open', needInfo.needId, 'insufficient_materials');
          continue;
        }
      }
      const openRequiredNow = staged ? firstInstallment : ownerCashCost;
      const targetOwnerMatch = pendingSiteTarget?.owner === ob.owner;
      const targetBoost = usedPlannedTarget ? (targetOwnerMatch ? 3 : 1.8) : 1;
      const ownerUtility = utility * targetBoost;
      if (
        !options.startupBootstrap &&
        !entry.tags.includes('vital') &&
        (isServiceAssetSector(sector) || ob.owner === 'state') &&
        ownerUtility < MIN_STATE_SERVICE_OPTION_UTILITY
      ) {
        reject(rejected, `open:${ob.owner}:${sector}`, 'open', needInfo.needId, 'low_utility');
        continue;
      }
      if (siteRoadNeededTiles > 0 && ob.budgetCents < siteRoadCostCents + openRequiredNow) {
        reject(rejected, `open:${ob.owner}:${sector}`, 'open', needInfo.needId, 'insufficient_road_budget');
        continue;
      }
      const roadOptionId =
        siteRoadNeededTiles > 0 && placement.tile
          ? `road:${ob.owner}:site:${placement.tile.x},${placement.tile.y}`
          : undefined;
      if (siteRoadNeededTiles > 0 && placement.tile && siteRoadPlan && roadOptionId) {
        const roadEntry = getRoadEntry(DEFAULT_ROAD_TIER);
        result.push({
          id: roadOptionId,
          kind: 'road',
          owner: ob.owner,
          needId: needInfo.needId,
          category: category,
          tile: placement.tile,
          utility: ownerUtility * 1.15,
          costCents: siteRoadCostCents,
          materialCostCents: 0,
          units: 0,
          paybackTurns: null,
          urgency: needInfo.urgency,
          closureRatio: 1,
          staged: false,
          summary: `${roadEntry.name} → (${placement.tile.x}, ${placement.tile.y})`,
          entryId: roadEntry.id,
          roadPath: siteRoadPlan.pathTiles.map((t) => [t.x, t.y] as [number, number]),
          roadTier: DEFAULT_ROAD_TIER,
          roadNeededTiles: siteRoadNeededTiles,
          targetSector: sector,
          targetResource: entry.outputResource ?? undefined,
          priorityNeed: priorityNeedIds.has(needInfo.needId) || undefined,
          crisisPriority:
            (crisisNeedIds.has(needInfo.needId) &&
              !entry.effects.some((effect) => effect.id === 'ruinRecycling')) ||
            undefined,
        });
      }
      result.push({
        id: `open:${ob.owner}:${sector}`,
        kind: 'open',
        owner: ob.owner,
        needId: needInfo.needId,
        category,
        sector,
        tile: placement.tile ?? undefined,
        resource: entry.outputResource ?? undefined,
        utility: ownerUtility,
        costCents: cost,
        cashCostCents: ownerCashCost,
        materialCostCents: estimate.materialCostCents,
        units: estimate.starterUnits,
        paybackTurns: estimate.payback,
        urgency: needInfo.urgency,
        closureRatio: closure.closureRatio,
        staged,
        summary: `${entry.name} (${ob.owner})`,
        entryId: sector,
        requiresOptionId: roadOptionId,
        pendingTarget: usedPlannedTarget || undefined,
        priorityNeed: priorityNeedIds.has(needInfo.needId) || undefined,
        crisisPriority:
          (crisisNeedIds.has(needInfo.needId) &&
            !entry.effects.some((effect) => effect.id === 'ruinRecycling')) ||
          undefined,
      });
    }
  }

  // --- expand options ---
  for (const asset of activeAssets) {
    if (asset.sector === undefined) continue;
    const entry = ASSET_ENTRIES[asset.sector];
    if (!entry) {
      reject(rejected, `expand:${asset.id}`, 'expand', null, 'catalog_missing');
      continue;
    }
    const assetOutputRes = entry.outputResource as PhysicalResourceKey | null;
    const pumpStockView = assetOutputRes ? cityView.stocks[assetOutputRes] : undefined;
    const crisisEntryNeed = needUrgencyForEntry(asset.sector, byOutput);
    if (
      crisisEntryNeed &&
      crisisNeedIds.has(crisisEntryNeed.needId) &&
      entry.effects.some((effect) => effect.id === 'ruinRecycling')
    ) {
      reject(rejected, `expand:${asset.id}`, 'expand', crisisEntryNeed.needId, 'crisis_vital_source');
      continue;
    }
    const needInfo = needUrgencyForEntry(asset.sector, byOutput);
    const outputShortageForExpand = Boolean(
      needInfo &&
        (resourceShortageSignal(city, cityView, needInfo.outputKey).shortage ||
          needInfo.measure.deficit > 0.05)
    );
    const inputRates = SECTOR_DEFS[asset.sector]?.inputsPerUnit ?? {};
    const physicalInputs = entryInputKeys(asset.sector).filter(
      (key) =>
        (PHYSICAL_RESOURCE_KEYS as readonly string[]).includes(key) &&
        (inputRates[key as keyof typeof inputRates] ?? 0) > STEEL_UPKEEP_ONLY_MAX_PER_UNIT
    );
    const isSinglePhysicalInputAcute =
      physicalInputs.length === 1 && outputShortageForExpand;
    const canSupplyOrExpandInput = (inputKey: string): boolean => {
      const rate = inputRates[inputKey as keyof typeof inputRates] ?? 0;
      if (rate <= 0) return true;
      const stockTotal = cityView.stocks[inputKey as PhysicalResourceKey]?.total ?? 0;
      const curSupply = cityView.balance.supply[inputKey as PhysicalResourceKey] ?? 0;
      const curDemand = cityView.balance.demand[inputKey as PhysicalResourceKey] ?? 0;
      const extraNeeded = rate * 1;
      if (stockTotal + curSupply >= curDemand + extraNeeded - 1e-6) return true;
      if (stockTotal >= asset.units * rate + extraNeeded - 1e-6) return true;
      const hasExpandableProducer = activeAssets.some((producer) => {
        if (producer.paused) return false;
        const pOuts = entryOutputKeys(producer.sector);
        return pOuts.includes(inputKey) && producer.units < getAssetHardCap(producer);
      });
      if (hasExpandableProducer) return true;
      return getEntriesProducingOutput(inputKey).some((candidate) => {
        if (
          isSteelChainMillSector(candidate.id) &&
          !canOpenChainedSector(
            state,
            city,
            candidate.id,
            options.logisticsSnapshot,
            options.summary
          ).ok
        ) {
          return false;
        }
        const placement = findBestPlacement(state, city, candidate.id);
        return candidate.isUrban || Boolean(placement.tile);
      });
    };
    const unavailableInput = physicalInputs.find((key) => !canSupplyOrExpandInput(key));
    if (!options.startupBootstrap && unavailableInput) {
      reject(rejected, `expand:${asset.id}`, 'expand', null, 'input_unavailable');
      continue;
    }
    const factoryExpandBlock =
      options.startupBootstrap
        ? null
        : getFactoryExpandBlockReason(
            state,
            city,
            asset,
            pumpStockView && typeof pumpStockView.turnsCover === 'number'
              ? pumpStockView.turnsCover
              : undefined
          );
    if (
      factoryExpandBlock &&
      !(factoryExpandBlock === 'low_input_ratio' && isSinglePhysicalInputAcute && !unavailableInput)
    ) {
      reject(rejected, `expand:${asset.id}`, 'expand', null, factoryExpandBlock);
      continue;
    }
    const waterPumpStrongSurplus =
      !options.startupBootstrap &&
      isWaterPumpSector(asset.sector) &&
      Boolean(pumpStockView) &&
      (pumpStockView!.turnsCover > STRONG_SURPLUS_COVER_TURNS ||
        (pumpStockView!.total > 0.01 && !Number.isFinite(pumpStockView!.turnsCover)));
    if (
      !options.startupBootstrap &&
      (waterPumpStrongSurplus || isAssetInStrongSurplus(state, city, asset, cityView))
    ) {
      reject(rejected, `expand:${asset.id}`, 'expand', null, 'strong_surplus');
      continue;
    }
    if (!options.startupBootstrap && assetHasHighOutputCover(city, cityView, asset)) {
      reject(rejected, `expand:${asset.id}`, 'expand', null, 'overproduction_cover');
      continue;
    }
    const assetView = cityView.assets.find((viewAsset) => viewAsset.id === asset.id) ?? asset;
    const expandBlock = options.startupBootstrap ? null : getAssetExpandBlockReason(assetView);
    if (
      expandBlock &&
      !(expandBlock === 'low_input_ratio' && isSinglePhysicalInputAcute && !unavailableInput)
    ) {
      reject(rejected, `expand:${asset.id}`, 'expand', null, expandBlock);
      continue;
    }
    if (entry.effects.some((e) => e.id === 'policeService')) {
      reject(rejected, `expand:${asset.id}`, 'expand', null, 'managed_by_service_policy');
      continue;
    }
    const hardCap = getAssetHardCap(asset);
    if (asset.units >= hardCap) {
      reject(rejected, `expand:${asset.id}`, 'expand', null, 'hard_cap');
      continue;
    }
    if (findUnfinishedConstructionForTarget(state, city.id, 'expand', { assetId: asset.id })) {
      reject(rejected, `expand:${asset.id}`, 'expand', null, 'construction_in_progress');
      continue;
    }
    if (
      !options.startupBootstrap &&
      isCharcoalKilnSector(asset.sector) &&
      shouldBlockNewCharcoalKilnOpen(state, city, options.summary)
    ) {
      reject(rejected, `expand:${asset.id}`, 'expand', null, 'low_profitability');
      continue;
    }
    const energyExpandExempt =
      isSteelChainMillSector(asset.sector) || energyPriorityExempt(entry);
    if (energyTight && entry.io.energyNeedPerUnit > 0 && !energyExpandExempt) {
      reject(rejected, `expand:${asset.id}`, 'expand', null, 'energy_priority');
      continue;
    }
    if (!needInfo || needInfo.urgency <= 0.001) {
      reject(rejected, `expand:${asset.id}`, 'expand', null, 'no_need');
      continue;
    }
    let effectiveExpandOutput: number | undefined;
    if (entrySectorDefExists(asset.sector)) {
      const tile = getTileByHexId(state, asset.hexId);
      const preview = computeCityPropertyPreview(state, city, asset.sector, tile ?? null, asset);
      if (!preview.site.valid) {
        reject(
          rejected,
          `expand:${asset.id}`,
          'expand',
          needInfo.needId,
          preview.site.reason ?? 'site_invalid'
        );
        continue;
      }
      if (!options.startupBootstrap) {
        const expandGateOwner: OwnerKey =
          (asset.equityCents.state ?? 0) > 0 ? 'state' : 'workers';
        const marginGate = evaluateStateOrServiceMarginGate({
          state,
          city,
          sector: asset.sector,
          tile: tile ?? null,
          existingAsset: asset,
          owner: expandGateOwner,
        });
        if (!marginGate.allowed) {
          reject(rejected, `expand:${asset.id}`, 'expand', needInfo.needId, marginGate.reason ?? 'unprofitable');
          continue;
        }
      }
      if (hasOpenFarmEnvironmentalStress(state, tile ?? null)) {
        effectiveExpandOutput = preview.site.outputPerUnit;
      }
      const shortage = resourceShortageSignal(city, cityView, needInfo.outputKey).shortage;
      if (!options.startupBootstrap && isCharcoalKilnSector(asset.sector) && preview.expectedNetPerUnitCents <= 0) {
        reject(rejected, `expand:${asset.id}`, 'expand', needInfo.needId, 'low_profitability');
        continue;
      }
      if (preview.expectedNetPerUnitCents <= 0 && needInfo.urgency < 0.65 && !shortage) {
        reject(rejected, `expand:${asset.id}`, 'expand', needInfo.needId, 'unprofitable');
        continue;
      }
    }
    const expandCostMult = getPlanetBuildCostMult(state);
    const unitCost = entrySectorDefExists(asset.sector)
      ? unitCostCents(asset.sector, asset.units, 1, expandCostMult)
      : Math.max(1, Math.round(entry.costs.unitCostCents * 3));
    const materialCost = estimateMaterialCostCents(state, city, asset.sector, 1, false, asset.units, 1);
    const cost = Math.max(1, unitCost + materialCost);
    const closureRaw = closureForEntry(
      asset.sector,
      needInfo.outputKey,
      needInfo.measure,
      1,
      effectiveExpandOutput
    );
    const closure =
      needInfo.urgency >= 1.39
        ? { ...closureRaw, closureRatio: Math.max(closureRaw.closureRatio, 0.5) }
        : closureRaw;
    const penalty = repeatedNeedPenalty(city, needInfo.outputKey, turn);
    const tagWeight = profile.tagWeights[profileTagForEntry(entry.tags)] ?? 1;
    const needDef = NEED_DEFS[needInfo.needId];
    const vitalShortageBoost =
      needDef.tags.includes('vital') && needInfo.measure.ratio < 0.95 ? 3 : 1;
    const pricePremiumBoost = (() => {
      const isPhysical = (PHYSICAL_RESOURCE_KEYS as readonly string[]).includes(needInfo.outputKey);
      if (!isPhysical) return 1;
      const price = getCityMarketPriceCents(city, needInfo.outputKey as PhysicalResourceKey);
      const base = Math.max(1, getBaseMarketPriceCents(needInfo.outputKey as PhysicalResourceKey));
      return 1 + Math.max(0, price / base - 1) * 4;
    })();
    const utility =
      (Math.max(0.05, closure.closureRatio) * needInfo.urgency * tagWeight * penalty * vitalShortageBoost * pricePremiumBoost) /
      (1 + cost / 1200 + 0.1);
    const serviceOrStateAsset =
      isServiceAssetSector(asset.sector) ||
      (asset.equityCents.state ?? 0) > 0 ||
      Boolean(ASSET_ENTRIES[asset.sector]?.serviceKey);
    if (
      !options.startupBootstrap &&
      !entry.tags.includes('vital') &&
      serviceOrStateAsset &&
      utility < MIN_STATE_SERVICE_OPTION_UTILITY
    ) {
      reject(rejected, `expand:${asset.id}`, 'expand', needInfo.needId, 'low_utility');
      continue;
    }
    const [assetX, assetY] = asset.hexId
      ? asset.hexId.split(',').map(Number)
      : [city.x, city.y];
    let expandedOwnerFound = false;
    let ownerMaterialBlocked = false;
    for (const ob of owners) {
      if (ob.budgetCents <= 0) continue;
      if (ob.owner === 'state' && isNeutral) continue;
      const expandMaterialAccess = {
        enforceStateSaleFlag: ob.owner !== 'state',
        allowStateSurplusAboveReserve: true,
        privateKeysFirst: true,
        criticalStateSteelReserveUnits: 0,
        preservePrivateSteel: false,
      };
      const expandMaterialCharge = entrySectorDefExists(asset.sector)
        ? (() => {
            const matCost = computeAssetMaterialCost(
              asset.sector,
              1,
              false,
              asset.units,
              1
            );
            const charge = estimateLocalMaterialChargeCents(
              city,
              ob.owner,
              matCost,
              state,
              ownerWallet(city, ob.owner, city.owner),
              options.freshOutput,
              expandMaterialAccess
            );
            return charge === Number.MAX_SAFE_INTEGER ? materialCost : charge;
          })()
        : 0;
      const ownerExpandCashCost = Math.max(1, unitCost + expandMaterialCharge);
      const staged = ob.owner !== 'state' && ob.budgetCents < ownerExpandCashCost;
      const firstInstallment = Math.ceil((ownerExpandCashCost * PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS) / 10000);
      if (!staged && ob.budgetCents < ownerExpandCashCost) continue;
      if (staged && (!options.startupBootstrap && totalPrivateInvestFreeCents < ownerExpandCashCost)) continue;
      if (staged && (ob.budgetCents < firstInstallment || countActivePrivateConstructions(state, city.id) >= 2)) continue;
      if (!options.startupBootstrap) {
        const expandMatCheck = checkAssetMaterialCost(
          city,
          ob.owner,
          asset.sector,
          1,
          false,
          state,
          assetX,
          assetY,
          asset.units,
          1,
          expandMaterialAccess
        );
        if (!expandMatCheck.ok || (expandMatCheck.remoteSteel ?? 0) > 0.01) {
          ownerMaterialBlocked = true;
          reject(
            rejected,
            `expand:${ob.owner}:${asset.id}`,
            'expand',
            needInfo.needId,
            'materials_unavailable'
          );
          continue;
        }
      }
      expandedOwnerFound = true;
      result.push({
        id: `expand:${ob.owner}:${asset.id}`,
        kind: 'expand',
        owner: ob.owner,
        needId: needInfo.needId,
        category: needInfo.outputKey,
        sector: asset.sector,
        assetId: asset.id,
        tile: asset.hexId
          ? { x: Number(asset.hexId.split(',')[0]), y: Number(asset.hexId.split(',')[1]), hexId: asset.hexId }
          : undefined,
        resource: asset.resource,
        utility,
        costCents: cost,
        cashCostCents: ownerExpandCashCost,
        materialCostCents: materialCost,
        units: 1,
        paybackTurns: asset.lastPaybackTurns ?? null,
        urgency: needInfo.urgency,
        closureRatio: closure.closureRatio,
        staged,
        summary: `${entry.name} +1 (${ob.owner})`,
        entryId: asset.sector,
        priorityNeed: priorityNeedIds.has(needInfo.needId) || undefined,
        crisisPriority:
          (crisisNeedIds.has(needInfo.needId) &&
            !entry.effects.some((effect) => effect.id === 'ruinRecycling')) ||
          undefined,
      });
      break;
    }
    if (!expandedOwnerFound) {
      reject(
        rejected,
        `expand:${asset.id}`,
        'expand',
        needInfo.needId,
        ownerMaterialBlocked ? 'materials_unavailable' : 'insufficient_budget'
      );
    }
  }

  // --- road options for existing disconnected assets ---
  if (city.owner >= 0 && (cityView.connectivity?.disconnectedAssets ?? 0) > 0) {
    const connectivityMeasure = measures.get('connectivity');
    const connectivityDef = NEED_DEFS.connectivity;
    if (connectivityMeasure) {
      let connectivityWeight = 1;
      for (const tag of connectivityDef.tags) {
        const w = profile.tagWeights[tag];
        if (typeof w === 'number' && Number.isFinite(w)) connectivityWeight = Math.max(connectivityWeight, w);
      }
      const connectivityUrgency =
        Math.max(0, connectivityDef.urgency(connectivityMeasure)) * connectivityWeight;
      if (connectivityUrgency > 0.001) {
        const disconnected = new Set(cityView.connectivity?.disconnectedHexes ?? []);
        const emittedRoadKeys = new Set<string>();
        for (const asset of activeAssets) {
          if (!asset.hexId || !disconnected.has(asset.hexId)) continue;
          const [ax, ay] = asset.hexId.split(',').map(Number);
          if (!Number.isFinite(ax) || !Number.isFinite(ay)) continue;
          const plan = findRoadConnectionPlan(state, ax, ay, city.owner, DEFAULT_ROAD_TIER);
          if (plan.connected === false || plan.neededTiles.length === 0) {
            reject(rejected, `road:${asset.id}`, 'road', 'connectivity', 'no_road_path');
            continue;
          }
          const roadCostCents = Math.max(
            1,
            Math.round((plan.cost.derived?.credits ?? 0) * 100)
          );
          const neededTiles = plan.neededTiles.length;
          const closureRatio = Math.min(1, 1 / Math.max(1, neededTiles));
          const penalty = repeatedNeedPenalty(city, 'connectivity', turn);
          const utility =
            (closureRatio * connectivityUrgency * connectivityWeight * penalty) /
            (1 + roadCostCents / 2500 + neededTiles * 0.2);
          const roadEntry = getRoadEntry(DEFAULT_ROAD_TIER);
          for (const ob of owners) {
            if (ob.owner === 'state' && isNeutral) continue;
            if (!((asset.equityCents[ob.owner] ?? 0) > 0)) continue;
            const dedupeKey = `${ax},${ay}`;
            if (emittedRoadKeys.has(dedupeKey)) continue;
            if (ob.budgetCents < roadCostCents) {
              reject(rejected, `road:${ob.owner}:${asset.id}`, 'road', 'connectivity', 'insufficient_budget');
              continue;
            }
            emittedRoadKeys.add(dedupeKey);
            result.push({
              id: `road:${ob.owner}:asset:${asset.id}`,
              kind: 'road',
              owner: ob.owner,
              needId: 'connectivity',
              category: 'connectivity',
              assetId: asset.id,
              tile: { x: ax, y: ay, hexId: asset.hexId },
              utility,
              costCents: roadCostCents,
              materialCostCents: 0,
              units: neededTiles,
              paybackTurns: null,
              urgency: connectivityUrgency,
              closureRatio,
              staged: false,
              summary: `${roadEntry.name} → (${ax}, ${ay})`,
              entryId: roadEntry.id,
              roadPath: plan.pathTiles.map((t) => [t.x, t.y] as [number, number]),
              roadTier: DEFAULT_ROAD_TIER,
              roadNeededTiles: neededTiles,
            });
          }
        }
      }
    }
  }

  // --- found new city options (public AI profile only) ---
  if (
    profile.id === 'public' &&
    profile.canFoundCity &&
    city.owner >= 0
  ) {
    const expansionMeasure = measures.get('expansion');
    const expansionDef = NEED_DEFS.expansion;
    let expansionWeight = 1;
    for (const tag of expansionDef.tags) {
      const w = profile.tagWeights[tag];
      if (typeof w === 'number' && Number.isFinite(w)) expansionWeight = Math.max(expansionWeight, w);
    }
    const expansionUrgency = expansionMeasure
      ? Math.max(0, expansionDef.urgency(expansionMeasure)) * expansionWeight
      : 0;
    if (expansionUrgency > 0.001) {
      const candidateSites = state.tiles
        .filter((t) => t.owner === city.owner)
        .filter((t) => !state.cities.some((c) => c.x === t.x && c.y === t.y))
        .filter((t) => !state.villages.some((v) => v.x === t.x && v.y === t.y))
        .filter((t) => !(state.foundCityProjects ?? []).some((p) => p.x === t.x && p.y === t.y))
        .filter((t) => !(state.assets ?? []).some((a) => a.hexId === hexKey(t.x, t.y) && (a.units ?? 0) > 0))
        .filter((t) => t.buildings.length === 0 && t.buildingProjects.length === 0)
        .map((t) => ({ tile: t, index: t.y * state.width + t.x }))
        .sort((a, b) => a.index - b.index);
      for (const entry of Object.values(FOUND_CITY_ENTRIES)) {
        const scoredSites = candidateSites
          .map(({ tile, index }) => ({
            tile,
            index,
            score: scoreFoundCitySite(
              state,
              city.owner,
              tile.x,
              tile.y,
              entry,
              profile.foundCityWeights
            ),
          }))
          .sort((a, b) => b.score - a.score || a.index - b.index);
        let chosenPreview: ReturnType<typeof evaluateFoundCity> | null = null;
        let chosenSite: { x: number; y: number; score: number } | null = null;
        let lastReason = 'no_valid_site';
        for (const site of scoredSites) {
          const preview = evaluateFoundCity(
            state,
            city.owner,
            site.tile.x,
            site.tile.y,
            entry.id
          );
          if (preview.ok) {
            chosenPreview = preview;
            chosenSite = { x: site.tile.x, y: site.tile.y, score: site.score };
            break;
          }
          lastReason = preview.reason ?? 'no_valid_site';
        }
        if (!chosenPreview || !chosenSite) {
          const mappedReason = lastReason.includes('населен')
            ? 'insufficient_donors'
            : lastReason.includes('казна') || lastReason.includes('средств')
              ? 'insufficient_treasury'
              : lastReason.includes('ядро') || lastReason.includes('защищ')
                ? `protection:${lastReason}`
                : scoredSites.length === 0
                  ? 'no_valid_site'
                  : `site_invalid:${lastReason}`;
          reject(
            rejected,
            `foundCity:${entry.id}`,
            'foundCity',
            'expansion',
            mappedReason
          );
          continue;
        }
        const cost = Math.max(
          1,
          chosenPreview.costs.totalTreasuryNowCents +
            chosenPreview.costs.allowanceTotalCents +
            chosenPreview.costs.starterCashCents
        );
        const buildTurns = Math.max(1, chosenPreview.turnsTotal);
        const utility =
          (Math.max(0.05, chosenSite.score / 100) *
            expansionUrgency *
            expansionWeight *
            Math.max(0.25, Math.min(2, entry.population.required / 6000))) /
          (1 + cost / 120000 + buildTurns * 0.08);
        result.push({
          id: `foundCity:${entry.id}:${chosenSite.x},${chosenSite.y}`,
          kind: 'foundCity',
          owner: 'state',
          needId: 'expansion',
          category: 'foundCity',
          tile: {
            x: chosenSite.x,
            y: chosenSite.y,
            hexId: hexKey(chosenSite.x, chosenSite.y),
          },
          utility,
          costCents: chosenPreview.costs.totalTreasuryNowCents,
          materialCostCents:
            chosenPreview.costs.materialsProcurementCents +
            chosenPreview.costs.suppliesProcurementCents,
          units: entry.population.required,
          paybackTurns: null,
          urgency: expansionUrgency,
          closureRatio: 0,
          staged: false,
          summary: `${entry.name} (${chosenSite.x}, ${chosenSite.y})`,
          entryId: entry.id,
        });
      }
    }
  }

  // --- close / pause unprofitable assets ---
  const { chainSectors: strategicChainSectors, anchorSectors: strategicChainAnchors } =
    getStrategicChainCatalogSets();
  const activeCityConstructions = (state.assetConstructions ?? []).filter(
    (c) => c.cityId === city.id && c.status === 'active'
  );
  const strategicChainUnderConstruction =
    activeCityConstructions.some((c) => strategicChainSectors.has(c.sector)) ||
    (state.pendingAssetOrders ?? []).some(
      (o) => o.cityId === city.id && strategicChainSectors.has(o.sector)
    ) ||
    cityAssets.some(
      (a) =>
        strategicChainAnchors.has(a.sector) &&
        a.units > 0 &&
        !a.paused &&
        a.units < STEEL_MILL_MIN_UNITS
    );
  for (const asset of activeAssets) {
    if (asset.paused) continue;
    const entry = ASSET_ENTRIES[asset.sector];
    if (!entry) continue;
    const revenue = asset.lastRevenueCents ?? 0;
    const opCost = asset.lastOperatingCostCents ?? 0;
    const lossStreak = asset.lossStreak ?? 0;
    if (!(opCost > 0 && revenue < opCost && lossStreak >= 2)) continue;
    const starterProtected = isAssetInStarterLossProtection(state, asset);
    const vitalRiskProtected =
      Boolean(options.summary) &&
      isSoleVitalSourceAtRisk(state, city, asset, options.summary);
    if (starterProtected || vitalRiskProtected) {
      const reason = starterProtected ? 'starter_loss_grace' : 'vital_source_at_risk';
      reject(rejected, `close:${asset.id}`, 'close', needUrgencyForEntry(asset.sector, byOutput)?.needId ?? null, reason);
      reject(rejected, `pause:${asset.id}`, 'pause', needUrgencyForEntry(asset.sector, byOutput)?.needId ?? null, reason);
      continue;
    }
    const needInfo = needUrgencyForEntry(asset.sector, byOutput);
    const needTags = needInfo?.needId ? NEED_DEFS[needInfo.needId]?.tags ?? [] : [];
    const outRes: PhysicalResourceKey | null =
      entry.outputResource ??
      (entry.effects.some((e) => e.id === 'deepExtraction') &&
      isPhysicalResourceKey(asset.resource)
        ? asset.resource
        : null);
    const actuallyConsumed = Boolean(
      outRes && (options.summary?.consumed?.[outRes] ?? 0) > 0.05
    );
    const neededByActiveConstruction = Boolean(
      outRes &&
        activeCityConstructions.some((c) => {
          const cEntry = ASSET_ENTRIES[c.sector];
          if ((cEntry?.io.inputsPerUnit?.[outRes] ?? 0) > 0) return true;
          if (
            strategicChainAnchors.has(c.sector) &&
            entryOutputKeys(c.sector).includes(outRes)
          ) {
            return true;
          }
          if (constructionMaterialRemaining(c, outRes) > 0) return true;
          return false;
        })
    );
    const neededByStrategicChainConstruction =
      strategicChainSectors.has(asset.sector) && strategicChainUnderConstruction;
    if (actuallyConsumed || neededByActiveConstruction || neededByStrategicChainConstruction) {
      reject(rejected, `close:${asset.id}`, 'close', needInfo?.needId ?? null, 'essential_demand');
      reject(rejected, `pause:${asset.id}`, 'pause', needInfo?.needId ?? null, 'essential_demand');
      continue;
    }
    const strategic =
      ((needInfo?.urgency ?? 0) >= 0.4 && (needInfo?.measure ? needInfo.measure.ratio < 0.95 : false)) ||
      (needInfo?.needId !== null &&
        needInfo?.needId !== undefined &&
        crisisNeedIds.has(needInfo.needId)) ||
      entry.tags.includes('vital') ||
      entry.tags.includes('infrastructure') ||
      needTags.includes('vital') ||
      needTags.includes('infrastructure');
    const owner = asset.equityCents.state > 0 ? 'state' : 'workers';
    const utility = 0.25 * Math.min(1, (opCost - revenue) / Math.max(1, opCost)) * Math.min(3, lossStreak);
    // Logistics-capacity infrastructure is continuity-critical: prolonged losses must
    // never pause or close it (that would zero city LIS and disconnect every building).
    if (entry.io.lisGenPerUnit > 0) {
      reject(rejected, `close:${asset.id}`, 'close', needInfo?.needId ?? null, 'strategic_need');
      continue;
    }
    if (strategic) {
      reject(rejected, `close:${asset.id}`, 'close', needInfo?.needId ?? null, 'strategic_need');
      if (options.startupBootstrap) continue;
    } else if (lossStreak >= 4) {
      result.push({
        id: `close:${asset.id}`,
        kind: 'close',
        owner,
        needId: needInfo?.needId ?? null,
        category: 'close',
        sector: asset.sector,
        assetId: asset.id,
        utility,
        costCents: 0,
        materialCostCents: 0,
        units: 0,
        paybackTurns: null,
        urgency: 0,
        closureRatio: 0,
        staged: false,
        summary: `close ${asset.id}`,
        entryId: asset.sector,
      });
    }
    result.push({
      id: `pause:${asset.id}`,
      kind: 'pause',
      owner,
      needId: needInfo?.needId ?? null,
      category: 'pause',
      sector: asset.sector,
      assetId: asset.id,
      utility: utility * 0.5,
      costCents: 0,
      materialCostCents: 0,
      units: 0,
      paybackTurns: null,
      urgency: 0,
      closureRatio: 0,
      staged: false,
      summary: `pause ${asset.id}`,
      entryId: asset.sector,
    });
  }

  const ownerOrder: Record<string, number> = { state: 0, workers: 1, specialists: 2, elites: 3 };
  result.sort(
    (a, b) =>
      b.utility - a.utility ||
      (ownerOrder[a.owner] ?? 9) - (ownerOrder[b.owner] ?? 9) ||
      a.id.localeCompare(b.id)
  );
  return { options: result, rejected, context: ctx };
}

function profileTagForEntry(tags: readonly string[]): string {
  for (const tag of tags) {
    if (['vital', 'infrastructure', 'growth', 'service', 'optional'].includes(tag)) return tag;
  }
  return 'optional';
}

export function planCityEconomy(
  state: GameState,
  city: City,
  options: CatalogPlannerOptions,
  emitJournal = false
): PlannerCityResult {
  const profileId: AgentProfileId = city.owner < 0
    ? 'neutral'
    : options.profile ?? (state.players[city.owner]?.isAI ? 'public' : 'autopilot');
  const view = buildAgentView(state, city.owner, profileId);
  const cityView = view.cities.find((c) => c.id === city.id);
  if (!cityView) {
    return { options: [], chosen: [], rejected: [], records: [], budgetsBefore: {} };
  }
  const profile = getAgentProfile(profileId, resolveAgentDifficulty(state));
  const owners = buildOwnerBudgets(state, city, profileId, options);
  const enumerated = enumerateCatalogOptions(state, city, { ...options, profile: profileId }, {
    view,
    cityView,
    profile,
    owners,
    turn: options.turn ?? state.turn ?? 1,
  });
  const budgets = new Map<OwnerKey, number>();
  const budgetsBefore: Record<string, number> = {};
  for (const ob of owners) {
    budgets.set(ob.owner, ob.budgetCents);
    budgetsBefore[ob.owner === 'state' ? 'treasuryCents' : `investPool:${ob.owner}`] = ob.budgetCents;
  }
  const chosen: PlannerOption[] = [];
  const chosenIds = new Set<string>();
  const rejected = [...enumerated.rejected];
  const openedOwners = new Set<OwnerKey>();
  const openedSectors = new Set<string>();
  const chosenRoadTargets = new Set<string>();
  let cityOpenCount = 0;
  const { chainSectors: strategicOpeningSectors } = getStrategicChainCatalogSets();
  const chainNeedsInputForTier = isChainBlockedWithoutRawInput(state, city);
  const isEnergyProducerSector = (sector: AssetSector): boolean =>
    (ASSET_ENTRIES[sector]?.io.energyProdPerUnit ?? 0) > 0;
  const baseOptionTier = (option: PlannerOption): number => {
    if (option.kind === 'close' || option.kind === 'pause') return 4;
    if (option.crisisPriority) return -2;
    if (option.priorityNeed) return 0.5;
    if (option.kind === 'open' && option.pendingTarget) return 0;
    if (option.kind === 'road') return 3;
    if (option.kind === 'open' && option.sector) {
      const entry = ASSET_ENTRIES[option.sector];
      if (isEnergyProducerSector(option.sector) && option.needId) {
        const measure = measureNeed(option.needId, view, cityView);
        if (measure.ratio < 0.95) return -1;
      }
      if (
        strategicOpeningSectors.has(option.sector) &&
        chainNeedsInputForTier &&
        option.urgency > 0.001
      ) {
        return 0;
      }
      if (
        entry?.placement.some((req) => req.kind === 'deposit') &&
        option.urgency > 0.001
      ) {
        const sig = option.category
          ? resourceShortageSignal(city, cityView, option.category)
          : null;
        if (sig && (sig.shortage || sig.lowCover) && !sig.strongSurplus) return 0;
        return 1;
      }
      if (entry?.tags.includes('service') && option.needId) {
        const measure = measureNeed(option.needId, view, cityView);
        if (measure.ratio < 0.95) return 1;
      }
    }
    if (option.kind === 'expand' && option.sector && option.needId) {
      const e = ASSET_ENTRIES[option.sector];
      if (e && e.io.energyProdPerUnit > 0) {
        const measure = measureNeed(option.needId, view, cityView);
        if (measure.ratio < 0.95) return -1;
      }
      if (strategicOpeningSectors.has(option.sector) && option.urgency > 0.001) {
        return 0;
      }
    }
    if (option.urgency >= 1.39) return 0;
    if (option.needId && NEED_DEFS[option.needId]?.tags.includes('vital')) {
      const measure = measureNeed(option.needId, view, cityView);
      if (measure.ratio < 0.95) return 1;
    }
    if (option.category && (PHYSICAL_RESOURCE_KEYS as readonly string[]).includes(option.category)) {
      const price = getCityMarketPriceCents(city, option.category as PhysicalResourceKey);
      const base = Math.max(1, getBaseMarketPriceCents(option.category as PhysicalResourceKey));
      if (price / base > 1.4) return 0;
    }
    return 2;
  };
  const requiredRoadTierById = new Map<string, number>();
  for (const option of enumerated.options) {
    if (!option.requiresOptionId) continue;
    const t = baseOptionTier(option);
    const prev = requiredRoadTierById.get(option.requiresOptionId);
    if (prev === undefined || t < prev) requiredRoadTierById.set(option.requiresOptionId, t);
  }
  const optionTier = (option: PlannerOption): number => {
    if (option.kind === 'road') {
      const reqTier = requiredRoadTierById.get(option.id);
      return reqTier !== undefined ? reqTier : 3;
    }
    return baseOptionTier(option);
  };
  const orderedOptions = [...enumerated.options].sort((a, b) => {
    const tierDiff = optionTier(a) - optionTier(b);
    if (tierDiff !== 0) return tierDiff;
    if (b.utility !== a.utility) return b.utility - a.utility;
    const ownerOrder = { state: 0, workers: 1, specialists: 2, elites: 3 } as Record<string, number>;
    const od = (ownerOrder[a.owner] ?? 9) - (ownerOrder[b.owner] ?? 9);
    if (od !== 0) return od;
    return a.id.localeCompare(b.id);
  });
  const optionsByAsset = new Map<string, PlannerOption[]>();
  for (const option of enumerated.options) {
    if (!option.assetId) continue;
    const list = optionsByAsset.get(option.assetId) ?? [];
    list.push(option);
    optionsByAsset.set(option.assetId, list);
  }
  for (const option of orderedOptions) {
    if (chosenIds.has(option.id)) continue;
    if (option.requiresOptionId && !chosenIds.has(option.requiresOptionId)) {
      reject(rejected, option.id, option.kind, option.needId ?? null, 'road_required');
      continue;
    }
    if (option.kind === 'close' || option.kind === 'pause') {
      if (chosen.some((c) => c.assetId === option.assetId && (c.kind === 'close' || c.kind === 'pause'))) continue;
      chosen.push(option);
      chosenIds.add(option.id);
      continue;
    }
    if (option.kind === 'expand' && option.assetId) {
      const sameAsset = optionsByAsset.get(option.assetId) ?? [];
      if (sameAsset.some((o) => o.kind === 'close' || o.kind === 'pause')) {
        reject(rejected, option.id, option.kind, option.needId ?? null, 'asset_pause_priority');
        continue;
      }
      if (sameAsset.some((o) => o.id !== option.id && o.utility > option.utility)) {
        reject(rejected, option.id, option.kind, option.needId ?? null, 'higher_utility_action');
        continue;
      }
      if (chosen.some((c) => c.assetId === option.assetId)) {
        reject(rejected, option.id, option.kind, option.needId ?? null, 'one_action_per_asset');
        continue;
      }
    }
    const avail = budgets.get(option.owner) ?? 0;
    if (option.kind === 'foundCity') {
      if (option.owner !== 'state' || !profile.canUseTreasury) {
        reject(rejected, option.id, option.kind, option.needId ?? null, 'insufficient_treasury');
        continue;
      }
      const treasury = Math.max(0, Math.trunc(state.treasuryCents?.[city.owner] ?? 0));
      if (treasury < option.costCents) {
        reject(rejected, option.id, option.kind, option.needId ?? null, 'insufficient_treasury');
        continue;
      }
      chosen.push(option);
      chosenIds.add(option.id);
      budgets.set(option.owner, Math.max(0, avail - Math.min(avail, option.costCents)));
      continue;
    }
    if (avail <= 0) {
      reject(rejected, option.id, option.kind, option.needId ?? null, 'no_budget');
      continue;
    }
    if (option.kind === 'open' && openedOwners.has(option.owner)) {
      reject(rejected, option.id, option.kind, option.needId ?? null, 'one_open_per_owner_per_turn');
      continue;
    }
    if (option.kind === 'open' && option.sector && openedSectors.has(option.sector)) {
      reject(rejected, option.id, option.kind, option.needId ?? null, 'one_open_per_sector_per_turn');
      continue;
    }
    if (option.kind === 'open' && cityOpenCount >= 1) {
      reject(rejected, option.id, option.kind, option.needId ?? null, 'one_open_per_city_per_turn');
      continue;
    }
    const optCashCost = option.cashCostCents ?? option.costCents;
    const required = option.staged ? Math.ceil((optCashCost * PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS) / 10000) : optCashCost;
    if (avail < required) {
      reject(rejected, option.id, option.kind, option.needId ?? null, 'insufficient_budget');
      continue;
    }
    if (option.kind === 'road') {
      const targetKey = option.tile ? `${option.tile.x},${option.tile.y}` : option.id;
      if (chosenRoadTargets.has(targetKey)) {
        reject(rejected, option.id, option.kind, option.needId ?? null, 'road_already_planned');
        continue;
      }
      const pairedOpen = enumerated.options
        .filter((o) => o.kind === 'open' && o.requiresOptionId === option.id)
        .sort((a, b) => b.utility - a.utility)[0];
      if (pairedOpen) {
        if (
          openedOwners.has(pairedOpen.owner) ||
          (pairedOpen.sector && openedSectors.has(pairedOpen.sector)) ||
          cityOpenCount >= 1
        ) {
          reject(rejected, option.id, option.kind, option.needId ?? null, 'paired_open_slot_blocked');
          continue;
        }
        const roadSpend = Math.min(avail, optCashCost);
        const openAvail = Math.max(0, avail - roadSpend);
        const pairedCashCost = pairedOpen.cashCostCents ?? pairedOpen.costCents;
        const openRequired = pairedOpen.staged
          ? Math.ceil((pairedCashCost * PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS) / 10000)
          : pairedCashCost;
        if (openAvail < openRequired || chosen.length + 2 > 12) {
          reject(rejected, option.id, option.kind, option.needId ?? null, 'insufficient_paired_open_budget');
          continue;
        }
        chosenRoadTargets.add(targetKey);
        chosen.push(option);
        chosenIds.add(option.id);
        budgets.set(option.owner, openAvail);
        chosen.push(pairedOpen);
        chosenIds.add(pairedOpen.id);
        openedOwners.add(pairedOpen.owner);
        if (pairedOpen.sector) openedSectors.add(pairedOpen.sector);
        cityOpenCount++;
        budgets.set(
          pairedOpen.owner,
          Math.max(0, openAvail - Math.min(openAvail, pairedCashCost))
        );
        continue;
      }
      chosenRoadTargets.add(targetKey);
    }
    chosen.push(option);
    chosenIds.add(option.id);
    if (option.kind === 'open') {
      openedOwners.add(option.owner);
      if (option.sector) openedSectors.add(option.sector);
      cityOpenCount++;
    }
    budgets.set(option.owner, Math.max(0, avail - Math.min(avail, optCashCost)));
    if (chosen.length >= 12) break;
  }

  const records: AiDecisionRecord[] = [];
  for (const option of chosen) {
    const topOptions = enumerated.options
      .filter((o) => {
        if (option.needId !== null) return o.needId === option.needId;
        if (option.assetId) return o.assetId === option.assetId;
        return o.needId === null && o.kind === option.kind;
      })
      .slice(0, 6)
      .map((o) => ({
        id: o.id,
        kind: o.kind,
        utility: Number(o.utility.toFixed(4)),
        summary: o.summary,
      }));
    const rejectedForRecord = rejected
      .filter((r) => {
        if (option.needId !== null) return r.needId === option.needId;
        if (option.assetId) return r.id.includes(option.assetId);
        return r.needId === null;
      })
      .slice(0, 8);
    const record: AiDecisionRecord = {
      turn: options.turn ?? state.turn ?? 1,
      faction: city.owner,
      profile: profileId,
      needId: option.needId,
      options: topOptions,
      chosen: option.id,
      rejected: rejectedForRecord,
      budgets: budgetsBefore,
      note: `${city.id}:${option.kind}`,
    };
    records.push(record);
    if (emitJournal) appendAiDecisionRecord(state, record);
  }
  return { options: enumerated.options, chosen, rejected, records, budgetsBefore };
}
