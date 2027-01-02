import { computeCityHousingCap, computeCityRegionRuinsRemaining, PHYSICAL_RESOURCE_KEYS } from '../constants';
import { ASSET_ENTRIES } from '../catalog/assets';
import { getHousingSectors } from '../catalog/indexes';
import { computeFactionLogistics, getCityPrivateCapacity, getCityPublicCapacity } from '../logistics';
import { computeRoadNetworkHexSet } from '../roadNetwork';
import { computeCityFullDemandBalance, type CityFullDemandBalance } from '../propertyEconomy';
import { getWarehouseTotal } from '../warehouse';
import type {
  AssetSector,
  City,
  CityBuildingType,
  GameState,
  PhysicalResourceKey,
  PropertyAsset,
} from '../types';
import type { AgentProfileId } from './profiles';

export interface AgentStockView {
  public: number;
  private: number;
  total: number;
  /** Estimated turns of demand covered by combined public and private stock. */
  turnsCover: number;
}

export interface AgentAssetView {
  id: string;
  cityId: string;
  sector: AssetSector;
  units: number;
  hardCap: number | null;
  hexId: string | null;
  paused: boolean;
  autoPaused: boolean;
  autoPausedReason?: PropertyAsset['autoPausedReason'];
  lastOutput?: number;
  lastWorkersAllocated?: number;
  lastInputRatio: number;
  lossStreak: number;
  targetUtilization: number;
  lastProfitCents: number;
  lastRevenueCents: number;
  lastOperatingCostCents: number;
  lastPaybackTurns: number | null;
  cashCents: number;
  investmentBufferCents: number;
  equityCents: PropertyAsset['equityCents'];
  bufferByOwnerCents?: PropertyAsset['investmentBufferByOwnerCents'];
}

export interface AgentCityView {
  id: string;
  name: string;
  x: number;
  y: number;
  owner: number;
  isCapital: boolean;
  pop: number;
  qol: number;
  qolBreakdown: City['qolBreakdown'];
  civTier: City['civTier'];
  health: number;
  safety: number;
  securityCoverage?: number;
  entertainment: number;
  housingCap: number;
  publicCapacity: number;
  privateCapacity: number;
  demographics?: City['demographics'];
  buildings: City['buildings'];
  pausedBuildings?: City['pausedBuildings'];
  buildingRates?: City['buildingRates'];
  construction: City['construction'];
  policy: City['policy'];
  autoOrderConfig?: City['autoOrderConfig'];
  overflowMode?: City['overflowMode'];
  classes?: City['classes'];
  privateEco: City['privateEco'];
  stocks: Record<PhysicalResourceKey, AgentStockView>;
  marketPricesCents?: City['marketPricesCents'];
  servicePricesCents?: City['servicePricesCents'];
  serviceStats?: City['serviceStats'];
  marketStats?: City['marketStats'];
  logisticsStats?: City['logisticsStats'];
  balance: CityFullDemandBalance;
  assets: AgentAssetView[];
  connectivity: {
    totalAssets: number;
    disconnectedAssets: number;
    disconnectedHexes: string[];
  };
  activeConstructions: number;
  frozenConstructions: number;
  pausedConstructions: number;
}

export interface AgentBudgets {
  treasuryCents: number;
  citizensCents: number;
  investPoolCents: number;
  byCity: Record<string, { citizensCents: number; investPoolCents: number; stateBufferCents: number }>;
  byClass: Record<string, { walletCents: number; investPoolCents: number }>;
}

export interface AgentView {
  seed: number;
  turn: number;
  faction: number;
  profile: AgentProfileId;
  isAI: boolean;
  isNeutral: boolean;
  cities: AgentCityView[];
  budgets: AgentBudgets;
  autoProcureEnabled: boolean;
  autoProcureEnergy: boolean;
  autoProcureLogistics: boolean;
  stateAutoInvest?: NonNullable<GameState['stateAutoInvest']>[number];
  autoTradeRules?: NonNullable<GameState['autoTradeRules']>[number];
  recentDecisions: GameState['aiDecisionJournal'];
}

function buildAssetView(asset: PropertyAsset): AgentAssetView {
  const revenue = asset.lastRevenueCents ?? 0;
  const operatingCost = asset.lastOperatingCostCents ?? 0;
  return {
    id: asset.id,
    cityId: asset.cityId,
    sector: asset.sector,
    units: asset.units,
    hardCap: asset.hardCap,
    hexId: asset.hexId,
    paused: Boolean(asset.paused),
    autoPaused: Boolean(asset.autoPaused),
    autoPausedReason: asset.autoPausedReason,
    lastOutput: asset.lastOutput,
    lastWorkersAllocated: asset.lastWorkersAllocated,
    lastInputRatio: asset.lastInputRatio ?? 1,
    lossStreak: asset.lossStreak ?? 0,
    targetUtilization: asset.targetUtilization ?? 1,
    lastProfitCents: revenue - operatingCost,
    lastRevenueCents: revenue,
    lastOperatingCostCents: operatingCost,
    lastPaybackTurns: asset.lastPaybackTurns ?? null,
    cashCents: asset.cashCents ?? 0,
    investmentBufferCents: asset.investmentBufferCents ?? 0,
    equityCents: asset.equityCents,
    bufferByOwnerCents: asset.investmentBufferByOwnerCents,
  };
}

function buildCityView(
  state: GameState,
  city: City,
  assets: PropertyAsset[],
  riverSet: Set<string>,
  networkHexes?: Set<string>
): AgentCityView {
  const cityAssets = assets.filter((a) => a.cityId === city.id);
  const balance = computeCityFullDemandBalance(state, city, riverSet);
  const stocks = {} as Record<PhysicalResourceKey, AgentStockView>;
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const pub = getWarehouseTotal(city, key, 'state');
    const priv = getWarehouseTotal(city, key, 'privateTotal');
    const total = pub + priv;
    const demand = Math.max(
      balance.demand[key] ?? 0,
      city.marketStats?.[key]?.localCons ?? 0,
      city.avgConsumption?.[key] ?? 0
    );
    const turnsCover =
      demand > 0.01 ? total / demand : total > 0.01 ? Number.POSITIVE_INFINITY : 0;
    stocks[key] = { public: pub, private: priv, total, turnsCover };
  }
  const housingSectors = getHousingSectors();
  const housingUnits = cityAssets
    .filter((a) => housingSectors.has(a.sector))
    .reduce((sum, a) => sum + a.units, 0);
  const housingCap = computeCityHousingCap(
    housingUnits,
    computeCityRegionRuinsRemaining(state, city)
  );
  const constructions = (state.assetConstructions ?? []).filter((c) => c.cityId === city.id);
  const network = networkHexes ?? (city.owner >= 0 ? computeRoadNetworkHexSet(state, city.owner) : new Set<string>());
  const roadAssets = cityAssets.filter((a) => a.units > 0 && a.hexId && !ASSET_ENTRIES[a.sector]?.isUrban);
  const disconnectedHexes = city.owner >= 0
    ? roadAssets.filter((a) => !network.has(a.hexId!)).map((a) => a.hexId!)
    : [];
  const connectivity = {
    totalAssets: city.owner >= 0 ? roadAssets.length : 0,
    disconnectedAssets: disconnectedHexes.length,
    disconnectedHexes,
  };
  return {
    id: city.id,
    name: city.name,
    x: city.x,
    y: city.y,
    owner: city.owner,
    isCapital: city.isCapital,
    pop: city.pop,
    qol: city.qol,
    qolBreakdown: city.qolBreakdown,
    civTier: city.civTier,
    health: city.health,
    safety: city.safety,
    securityCoverage: city.securityCoverage,
    entertainment: city.entertainment,
    housingCap,
    publicCapacity: getCityPublicCapacity(state, city),
    privateCapacity: getCityPrivateCapacity(city),
    demographics: city.demographics,
    buildings: city.buildings,
    pausedBuildings: city.pausedBuildings,
    buildingRates: city.buildingRates,
    construction: city.construction,
    policy: city.policy,
    autoOrderConfig: city.autoOrderConfig,
    overflowMode: city.overflowMode,
    classes: city.classes,
    privateEco: city.privateEco,
    stocks,
    marketPricesCents: city.marketPricesCents,
    servicePricesCents: city.servicePricesCents,
    serviceStats: city.serviceStats,
    marketStats: city.marketStats,
    logisticsStats: city.logisticsStats,
    balance,
    assets: cityAssets.map(buildAssetView),
    connectivity,
    activeConstructions: constructions.filter((c) => c.status === 'active').length,
    frozenConstructions: constructions.filter((c) => c.status === 'frozen').length,
    pausedConstructions: constructions.filter((c) => c.status === 'paused').length,
  };
}

/** Builds a read-only economic snapshot for one agent (faction or neutral city owner). */
export function buildAgentView(
  state: GameState,
  faction: number,
  profile: AgentProfileId
): AgentView {
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  const assets = state.assets ?? [];
  const riverSet = new Set(state.riverEdges ?? []);
  const networkHexes = faction >= 0 ? computeRoadNetworkHexSet(state, faction) : undefined;
  const cities = ownedCities.map((city) => buildCityView(state, city, assets, riverSet, networkHexes));

  const byCity: AgentBudgets['byCity'] = {};
  const byClass: AgentBudgets['byClass'] = {
    workers: { walletCents: 0, investPoolCents: 0 },
    specialists: { walletCents: 0, investPoolCents: 0 },
    elites: { walletCents: 0, investPoolCents: 0 },
  };
  let citizensCents = 0;
  let investPoolCents = 0;
  for (const city of ownedCities) {
    const cls = city.classes;
    const cityWallet = cls
      ? (cls.workers?.walletCents ?? 0) + (cls.specialists?.walletCents ?? 0) + (cls.elites?.walletCents ?? 0)
      : Math.round((city.privateEco?.citizenCredits ?? 0) * 100);
    const cityPool = cls
      ? (cls.workers?.investPoolCents ?? 0) +
        (cls.specialists?.investPoolCents ?? 0) +
        (cls.elites?.investPoolCents ?? 0)
      : Math.round((city.privateEco?.regionalPool ?? 0) * 100);
    if (cls) {
      for (const key of ['workers', 'specialists', 'elites'] as const) {
        byClass[key].walletCents += cls[key]?.walletCents ?? 0;
        byClass[key].investPoolCents += cls[key]?.investPoolCents ?? 0;
      }
    }
    const stateBufferCents = (state.assets ?? [])
      .filter((a) => a.cityId === city.id)
      .reduce((sum, a) => sum + (a.investmentBufferByOwnerCents?.state ?? 0), 0);
    byCity[city.id] = { citizensCents: cityWallet, investPoolCents: cityPool, stateBufferCents };
    citizensCents += cityWallet;
    investPoolCents += cityPool;
  }

  const treasuryCents =
    faction >= 0 && state.treasuryCents ? Math.trunc(state.treasuryCents[faction] ?? 0) : 0;

  return {
    seed: state.config.seed,
    turn: state.turn,
    faction,
    profile,
    isAI: faction >= 0 ? Boolean(state.players[faction]?.isAI) : false,
    isNeutral: faction < 0,
    cities,
    budgets: { treasuryCents, citizensCents, investPoolCents, byCity, byClass },
    autoProcureEnabled: faction >= 0 ? Boolean(state.autoProcurePrivate?.[faction]) : false,
    autoProcureEnergy: faction >= 0 ? Boolean(state.autoProcureEnergy?.[faction]) : false,
    autoProcureLogistics: faction >= 0 ? Boolean(state.autoProcureLogistics?.[faction]) : false,
    stateAutoInvest: faction >= 0 ? state.stateAutoInvest?.[faction] : undefined,
    autoTradeRules: faction >= 0 ? state.autoTradeRules?.[faction] : undefined,
    recentDecisions: state.aiDecisionJournal ?? [],
  };
}

/** Supply snapshot helper for view-adjacent analysis; returns null for neutral/invalid factions. */
export function getViewLogistics(state: GameState, faction: number) {
  if (faction < 0 || faction >= state.players.length) return null;
  return computeFactionLogistics(state, faction);
}
