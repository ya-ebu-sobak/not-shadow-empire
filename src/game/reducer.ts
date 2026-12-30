import {
  ARTISANAL_AMMO_CREDITS_PER_10,
  ARTISANAL_AMMO_STEEL_PER_UNIT,
  ARTISANAL_AMMO_STEP,
  CITY_BUILDING_DEFS,
  DEFAULT_AUTO_INVEST_SHARE_PCT,
  FACTION_COLORS,
  FACTION_NAMES,
  HQ_LIMIT,
  HQ_MAX_ATTACHED,
  HQ_SURCHARGE,
  MORALE_CFG,
  PHYSICAL_RESOURCE_KEYS,
  isNeutralMilitiaOwner,
  isRaiderOwner,
  RAW_RESOURCE_META,
  READINESS_CFG,
  ROAD_META,
  SECTOR_DEFS,
  STAGES_AT_FULL_AP,
  STARTING_PRIVATE_GOODS_STOCK,
  STATE_VERSION,
  TERRAIN_MOVE_COST,
  TRADABLE_RESOURCE_KEYS,
  addResourceCosts,
  createDefaultAutoTradeRules,
  createDefaultStateAutoInvestConfig,
  getCityMarketPriceCents,
  getCityPhysicalMarketPrice,
  getCityResourceMarketPrice,
  getHexBuildingRate,
  getMaterialBuildSpec,
  getPhysicalResourceCategory,
  getRoadBuildSpec,
  getStockpilePhysicalValue,
  getHalfResourceCost,
} from './constants';
import {
  type DetectionInfo,
  computeCombatPreview,
  computeDetection,
  getEntrenchCap,
  isUnitExposed,
  resolveCombat,
} from './combat';
import {
  createStarterModelsForFaction,
  designNewModel,
  getLatestFactionModels,
  getModelById,
  getModelStepsCost,
  getPopulationForSize,
  getRefitCost,
  getTrainingTurns,
  getUnitMaxAp,
  getUnitModel,
  getUnitPocketSupplyCost,
  redesignExistingModel,
} from './design';
import {
  advanceConstructionTurn,
  applyEconomyTurn,
  advanceNeutralWorldTurn,
  preSimulateNeutralCities,
  canAffordCost,
  computeCostMaterialWeight,
  createEmptyPrivateStockpile,
  createStarterStockpile,
  getPrivateStockpile,
  isAutoProcureEnabled,
  refundCost,
  resolveBuildingMaterial,
  resolveCostWithProcurement,
  resolveRoadMaterial,
} from './economy';
import { computeTotalRoadLevel, getNeighbors, getRoadEdgeTier, hexDistance, hexKey, planetName, setRoadEdgeTier } from './hexMath';
import {
  addResourceToCityWarehouse,
  advanceCargoShipments,
  canClaimOrControl,
  computeFactionLogistics,
  createEmptyCityLogisticsStats,
  ensureCityStocks,
  extractPhysicalCostMap,
  findAutoRoadPlan,
  findLogisticsRoute,
  getCityPrivateCapacity,
  getCityPublicCapacity,
  getWarehouseFreeUnits,
  getUnitHeadcount,
  assignRegions,
  reclaimTerritory,
  recordCityMarketTrade,
  refundAndCancelCargoShipment,
  syncFactionStockpilesFromCities,
} from './logistics';
import { generatePlanetWorld } from './planetGen';
import { advanceNeutralCityArmyAI } from './neutralArmyAI';
import {
  captureFactionPhysicalStocks,
  captureFactionWallets,
  captureWorldCityOwnership,
  createEmptyDebugLog,
  createTurnAuditSink,
  finalizeFactionTurnAudit,
  isDebugLogEnabled,
  recordActionEventIfChanged,
} from './debugLog';
import {
  ensureLootRegionsAndGangs,
  maybeSpawnWildRaider,
  runRaidersTurn,
  spawnInitialRaiders,
} from './raiders';
import {
  addToReserve,
  autoReinforceUnits,
  getMaxReservePopulation,
  getTotalReservePopulation,
  processTrainingAndReturns,
  takeFromReserve,
} from './reserves';
import {
  computeUnitReach,
  findUnitPath,
  findUnitPathFrom,
  getUnitStepCost,
  isTileNearRoad,
  isTilePassableForUnit,
} from './movement';
import {
  applyCityPopDelta,
  ensureCityClasses,
  ensureStateMoneyCents,
  fromCents,
  getWalletBalanceCents,
  refundBuilderWages,
  toCents,
  transfer,
  transferBuilderWages,
  withMoneyTransferStage,
  type WalletRef,
} from './money';
import {
  PRIVATE_OWNER_ORDER,
  addWarehouseQty,
  calcCostCents,
  consumeStock,
  fromStockUnits,
  getLiveOwnerKeys,
  getWarehouseQty,
  maxAffordableStockUnits,
  splitStockUnits,
  toStockUnits,
  tradeStockAcrossOwners,
  tradeStockAtomic,
} from './warehouse';
import {
  closeAssetAndLiquidate,
  expandAssetForOwner,
  openHexAssetForOwner,
  shouldBlockNewCharcoalKilnOpen,
  regenForestTimber,
  setAssetStateLoadPct,
  tradeAssetEquity,
  completePendingAssetSteelOrders,
  cancelPendingAssetSteelOrder,
  handleCityCaptureAssetConstructions,
  togglePauseAssetConstruction,
  cancelAssetConstruction,
} from './propertyEconomy';
import {
  clampSpecialistWageCents,
  clampWorkerWageCents,
  ensureCityWageRates,
  getBuilderWageMultiplier,
  splitBuilderWageCents,
} from './wages';
import { isPoliceAsset } from './security';
import type {
  AssetSector,
  BuildMaterial,
  City,
  DerivedResourceType,
  GameAction,
  GameState,
  HexTile,
  LogisticsSnapshot,
  MoneyTransferRecord,
  OwnerKey,
  PhysicalResourceKey,
  PlanetConfig,
  RawResourceType,
  ReservedMaterialsByOwner,
  ResourceCost,
  RoadTier,
  SocialClassKey,
  Unit,
  UnitModel,
  UnitType,
} from './types';

export { computeUnitReach };

export function createUnitFromModel(
  id: number,
  owner: number,
  model: UnitModel,
  x: number,
  y: number,
  opts?: {
    size?: number;
    mv?: number;
    isHq?: boolean;
    experience?: number;
    morale?: number;
    readiness?: number;
  }
): Unit {
  const size = opts?.size ?? model.fullSize;
  const ratio = size / Math.max(1, model.fullSize);
  const cap = Number((model.supplyCapacity * ratio).toFixed(2));
  return {
    id,
    modelId: model.id,
    type: model.chassis,
    x,
    y,
    owner,
    size,
    mv: opts?.mv ?? 0,
    attacked: false,
    morale: opts?.morale ?? MORALE_CFG.start,
    readiness: opts?.readiness ?? READINESS_CFG.start,
    experience: opts?.experience ?? 0,
    entrenchment: 0,
    fuel: model.fuelPerMove > 0 ? cap : 0,
    ammo: cap,
    food: cap,
    breakthrough: 0,
    suppression: 0,
    recentLossFrac: 0,
    carriedBy: null,
    cargoUnitId: null,
    isHq: opts?.isHq ?? false,
    hqId: null,
    attachedIds: [],
    movedThisTurn: false,
    disembarkedThisTurn: false,
  };
}

export function syncHqInvariants(state: GameState): void {
  const unitMap = new Map<number, Unit>();
  for (const u of state.units) {
    if (!Array.isArray(u.attachedIds)) u.attachedIds = [];
    unitMap.set(u.id, u);
  }
  // Reset attachedIds cleanly and rebuild from valid hqId links
  for (const u of state.units) {
    if (u.isHq) {
      u.hqId = null;
    }
    u.attachedIds = [];
  }
  for (const u of state.units) {
    if (u.isHq || u.hqId === null || u.carriedBy !== null) {
      if (u.carriedBy !== null) u.hqId = null;
      continue;
    }
    const hq = unitMap.get(u.hqId);
    if (!hq || !hq.isHq || hq.owner !== u.owner || hq.attachedIds.length >= HQ_MAX_ATTACHED) {
      u.hqId = null;
    } else {
      hq.attachedIds.push(u.id);
    }
  }
}

function handleRemovedUnits(state: GameState, removedIds: Set<number>): void {
  if (removedIds.size === 0) return;
  for (const u of state.units) {
    if (removedIds.has(u.id)) continue;
    if (u.hqId !== null && removedIds.has(u.hqId)) {
      u.hqId = null;
      u.morale = Math.max(1, Number((u.morale - MORALE_CFG.hqLossPenalty).toFixed(1)));
      state.log.push(`Штаб уничтожен: отряд потерял управление (−${MORALE_CFG.hqLossPenalty} морали)`);
    }
    if (u.attachedIds?.length) {
      u.attachedIds = u.attachedIds.filter((id) => !removedIds.has(id));
    }
    if (u.cargoUnitId !== null && removedIds.has(u.cargoUnitId)) {
      u.cargoUnitId = null;
    }
    if (u.carriedBy !== null && removedIds.has(u.carriedBy)) {
      u.carriedBy = null;
    }
  }
  state.units = state.units.filter((u) => !removedIds.has(u.id));
  syncHqInvariants(state);
}

export function createSetupState(prevConfig?: PlanetConfig): GameState {
  const config: PlanetConfig = prevConfig ?? {
    seed: Math.floor(Math.random() * 1_000_000_000),
    size: 1,
    water: 1,
    climate: 1,
    ruggedness: 1,
    players: 2,
    debugLogEnabled: false,
    noEnemies: false,
    noNeutrals: false,
  };
  const world = generatePlanetWorld(config);
  const players = Array.from({ length: config.players }, (_, i) => ({
    id: i === 0 ? 'local-p1' : `ai-${i}`,
    name: i === 0 ? `Вы (${FACTION_NAMES[i]})` : `ИИ · ${FACTION_NAMES[i]}`,
    isAI: i !== 0,
    color: FACTION_COLORS[i],
  }));

  return {
    version: STATE_VERSION,
    phase: 'setup',
    config,
    planetName: planetName(config.seed),
    width: world.width,
    height: world.height,
    turn: 1,
    currentFaction: 0,
    players,
    tiles: world.tiles,
    riverEdges: world.riverEdges,
    roadEdges: world.roadEdges,
    totalRoadLevel: computeTotalRoadLevel(world.roadEdges),
    cities: world.cities,
    villages: world.villages,
    units: [],
    nextUnitId: 1,
    models: [],
    nextModelId: 1,
    reserves: [],
    trainingQueue: [],
    nextOrderId: 1,
    returnQueue: [],
    lastBattleReport: null,
    nextReportId: 1,
    stockpiles: players.map(() => createStarterStockpile()),
    privateStockpiles: players.map(() => createEmptyPrivateStockpile()),
    treasuryCents: players.map(() => toCents(createStarterStockpile().derived.credits)),
    assets: [],
    nextAssetId: 1,
    lastTransferLedger: [],
    lastMoneyDriftCents: 0,
    cargoShipments: [],
    nextShipmentId: 1,
    autoProcurePrivate: players.map(() => true),
    autoProcureEnergy: players.map(() => true),
    autoProcureLogistics: players.map(() => true),
    autoTradeRules: players.map((p) => createDefaultAutoTradeRules(p.isAI)),
    stateAutoInvest: players.map((p) => createDefaultStateAutoInvestConfig(p.isAI)),
    research: players.map(() => []),
    lastRaiderSpawnTurn: 1,
    log: ['Настройте параметры планеты и нажмите «Начать колонизацию».'],
    winner: null,
  };
}

export function startGameState(state: GameState): GameState {
  const world = generatePlanetWorld(state.config);
  const units: Unit[] = [];
  const models: UnitModel[] = [];
  const reserves: GameState['reserves'] = [];
  let nextUnitId = 1;
  let nextModelId = 1;

  for (let i = 0; i < state.config.players; i++) {
    const starter = createStarterModelsForFaction(i, nextModelId);
    models.push(...starter.models);
    nextModelId = starter.nextModelId;

    const findModel = (chassis: UnitModel['chassis']) =>
      starter.models.find((m) => m.chassis === chassis)!;

    const infModel = findModel('inf');

    // Small starting reserve (1 step infantry per faction)
    reserves.push({ faction: i, modelId: infModel.id, amount: infModel.step });

    const cap = world.capitals[i];
    const hq = createUnitFromModel(nextUnitId++, i, infModel, cap[0], cap[1], {
      isHq: true,
      mv: i === 0 ? infModel.mv : 0,
    });
    units.push(hq);

    for (let s = 0; s < 2; s++) {
      const inf = createUnitFromModel(nextUnitId++, i, infModel, cap[0], cap[1], {
        mv: i === 0 ? infModel.mv : 0,
      });
      inf.hqId = hq.id;
      hq.attachedIds.push(inf.id);
      units.push(inf);
    }
  }

  const next: GameState = {
    ...state,
    version: STATE_VERSION,
    phase: 'play',
    planetName: planetName(state.config.seed),
    width: world.width,
    height: world.height,
    turn: 1,
    currentFaction: 0,
    tiles: world.tiles,
    riverEdges: world.riverEdges,
    roadEdges: world.roadEdges,
    totalRoadLevel: computeTotalRoadLevel(world.roadEdges),
    cities: world.cities,
    villages: world.villages,
    units,
    nextUnitId,
    models,
    nextModelId,
    reserves,
    trainingQueue: [],
    nextOrderId: 1,
    returnQueue: [],
    lastBattleReport: null,
    nextReportId: 1,
    stockpiles: state.players.map(() => createStarterStockpile()),
    privateStockpiles: state.players.map(() => createEmptyPrivateStockpile()),
    treasuryCents: state.players.map(() => toCents(createStarterStockpile().derived.credits)),
    assets: [],
    nextAssetId: 1,
    lastTransferLedger: [],
    lastMoneyDriftCents: 0,
    cargoShipments: [],
    nextShipmentId: 1,
    autoProcurePrivate: state.players.map(() => true),
    autoProcureEnergy: state.players.map(() => true),
    autoProcureLogistics: state.players.map(() => true),
    autoTradeRules: state.players.map((p) => createDefaultAutoTradeRules(p.isAI)),
    stateAutoInvest: state.players.map((p) => createDefaultStateAutoInvestConfig(p.isAI)),
    research: state.players.map(() => []),
    lastRaiderSpawnTurn: 1,
    debugLog: state.config.debugLogEnabled ? createEmptyDebugLog() : undefined,
    log: [
      `Высадка на планете ${planetName(state.config.seed)} завершена. Разбирайте руины, проектируйте войска и формируйте штабы.`,
    ],
    winner: null,
  };
  reclaimTerritory(next);
  for (const c of next.cities) {
    ensureCityStocks(c);
  }
  for (let f = 0; f < next.players.length; f++) {
    const capCity =
      next.cities.find((c) => c.owner === f && c.isCapital) ??
      next.cities.find((c) => c.owner === f);
    if (capCity) {
      const starter = createStarterStockpile();
      for (const r of PHYSICAL_RESOURCE_KEYS) {
        addWarehouseQty(capCity, r, 'state', toStockUnits(getStockpilePhysicalValue(starter, r)));
      }
      if (STARTING_PRIVATE_GOODS_STOCK > 0) {
        const goodsSplit = splitStockUnits(
          toStockUnits(STARTING_PRIVATE_GOODS_STOCK),
          { workers: 75, specialists: 20, elites: 5 },
          ['workers', 'specialists', 'elites']
        );
        addWarehouseQty(capCity, 'goods', 'workers', goodsSplit.workers);
        addWarehouseQty(capCity, 'goods', 'specialists', goodsSplit.specialists);
        addWarehouseQty(capCity, 'goods', 'elites', goodsSplit.elites);
      }
    }
  }
  syncFactionStockpilesFromCities(next);
  ensureStateMoneyCents(next);
  preSimulateNeutralCities(next, 6);
  syncFactionStockpilesFromCities(next);
  ensureLootRegionsAndGangs(next);
  spawnInitialRaiders(next);
  syncHqInvariants(next);
  return next;
}

export function validateBuildRoad(
  state: GameState,
  tile: HexTile,
  tier: RoadTier,
  faction: number,
  allowEngineerFrontier = false,
  material: BuildMaterial = 'steel'
): { ok: boolean; reason?: string } {
  if (TERRAIN_MOVE_COST[tile.terrain] > 9) {
    return { ok: false, reason: 'Непроходимый рельеф' };
  }
  if (tile.road >= tier) {
    return { ok: false, reason: 'Дорога этого или выше уровня уже есть' };
  }
  if (tile.roadProject && (tile.roadProject.targetRoad ?? 0) >= tier) {
    return { ok: false, reason: 'Дорога уже строится' };
  }
  if (tile.owner !== faction) {
    return { ok: false, reason: 'Дороги можно строить только на своей территории' };
  }
  void allowEngineerFrontier;
  const spec = getRoadBuildSpec(tier, tier === 1 ? material : 'steel');
  const creditsNeed = spec.cost.derived?.credits ?? 0;
  if (getWalletBalanceCents(state, { kind: 'state', faction }) + 1e-6 < toCents(creditsNeed)) {
    return { ok: false, reason: 'Недостаточно кредитов для дороги' };
  }
  return { ok: true };
}

export function computeVisibility(state: GameState, viewerFaction: number): Set<string> {
  const vis = new Set<string>();
  if (state.phase === 'setup') {
    for (const t of state.tiles) vis.add(hexKey(t.x, t.y));
    return vis;
  }

  const sources: { x: number; y: number; r: number }[] = [];
  for (const c of state.cities) {
    if (c.owner === viewerFaction) sources.push({ x: c.x, y: c.y, r: 4 });
  }
  for (const u of state.units) {
    if (u.owner === viewerFaction) sources.push({ x: u.x, y: u.y, r: 3 });
  }
  const useAssets = (state.assets?.length ?? 0) > 0;
  const activeAssetHexes = new Map<string, boolean>();
  if (useAssets) {
    for (const a of state.assets) {
      if (a.units <= 0 || a.paused || a.autoPaused || !a.hexId) continue;
      const isOutpost = a.sector === 'outpost';
      activeAssetHexes.set(a.hexId, (activeAssetHexes.get(a.hexId) ?? false) || isOutpost);
    }
  }
  for (const t of state.tiles) {
    if (t.owner !== viewerFaction) continue;
    const tk = hexKey(t.x, t.y);
    const hasAsset = useAssets && activeAssetHexes.has(tk);
    const hasLegacyBld = !useAssets && t.buildings.length > 0;
    if (hasAsset || hasLegacyBld || t.road > 0) {
      const hasOutpost = useAssets
        ? (activeAssetHexes.get(tk) ?? false)
        : t.buildings.some((b) => b.type === 'outpost' && getHexBuildingRate(b) > 0);
      sources.push({ x: t.x, y: t.y, r: hasOutpost ? 3 : 2 });
    }
  }

  for (const t of state.tiles) {
    if (t.owner === viewerFaction || sources.some((s) => hexDistance(s.x, s.y, t.x, t.y, state.width) <= s.r)) {
      vis.add(hexKey(t.x, t.y));
    }
  }
  return vis;
}

export function computeUnitTargets(
  state: GameState,
  unit: Unit,
  visible: Set<string>,
  detectionMap?: Map<number, DetectionInfo>
): Set<number> {
  if (unit.carriedBy !== null) return new Set();
  if (unit.mv <= 0.001 || unit.ammo <= 0.01 || unit.readiness < 15) return new Set();

  const detMap = detectionMap ?? computeDetection(state, unit.owner);
  const model = getUnitModel(state, unit);
  const range = model.range;
  const targets = new Set<number>();
  for (const other of state.units) {
    if (other.owner === unit.owner || other.carriedBy !== null) continue;
    const det = detMap.get(other.id);
    const detected = det ? det.level >= 1 : visible.has(hexKey(other.x, other.y));
    if (detected && hexDistance(unit.x, unit.y, other.x, other.y, state.width) <= range) {
      targets.add(other.id);
    }
  }
  return targets;
}

const isFactionAlive = (state: GameState, faction: number) =>
  state.cities.some((c) => c.owner === faction) ||
  state.units.some((u) => u.owner === faction);

function checkVictoryCondition(state: GameState): void {
  if (state.phase !== 'play' || state.winner !== null) return;
  if (state.players.length <= 1) return;
  const aliveWithCities: number[] = [];
  const aliveAny: number[] = [];
  for (let i = 0; i < state.players.length; i++) {
    if (state.cities.some((c) => c.owner === i)) aliveWithCities.push(i);
    if (isFactionAlive(state, i)) aliveAny.push(i);
  }
  if (aliveAny.length === 1) {
    state.winner = aliveAny[0];
    state.log.push(`Победа фракции ${state.players[aliveAny[0]]?.name ?? aliveAny[0]}!`);
  } else if (aliveAny.length === 0 && aliveWithCities.length === 0) {
    state.winner = null;
  }
}

function findRegionCityForTile(
  state: GameState,
  faction: number,
  x: number,
  y: number,
  preferredCityId?: string
) {
  if (preferredCityId) {
    const pref = state.cities.find((c) => c.id === preferredCityId && c.owner === faction);
    if (pref) return pref;
  }
  const tile = state.tiles[y * state.width + x];
  if (tile?.regionCityId) {
    const reg = state.cities.find((c) => c.id === tile.regionCityId && c.owner === faction);
    if (reg) return reg;
  }
  const owned = state.cities.filter((c) => c.owner === faction);
  if (owned.length === 0) return null;
  return owned.reduce((best, c) =>
    hexDistance(x, y, c.x, c.y, state.width) < hexDistance(x, y, best.x, best.y, state.width) ? c : best
  );
}

function payBuilderWages(
  state: GameState,
  faction: number,
  x: number,
  y: number,
  credits: number,
  preferredCityId?: string,
  reason = 'builder_wages'
): string | undefined {
  const city = findRegionCityForTile(state, faction, x, y, preferredCityId);
  if (!city) return undefined;
  const amountCents = toCents(credits);
  if (amountCents > 0) {
    ensureStateMoneyCents(state);
    state.lastTransferLedger ??= [];
    transferBuilderWages(
      state,
      city,
      { kind: 'state', faction },
      amountCents,
      reason,
      { capToAvailable: true, ledger: state.lastTransferLedger }
    );
  }
  return city.id;
}

function ensurePrivateMarketFields(state: GameState): void {
  if (!state.privateStockpiles) {
    state.privateStockpiles = state.players.map(() => createEmptyPrivateStockpile());
  }
  if (!state.autoProcurePrivate) {
    state.autoProcurePrivate = state.players.map(() => true);
  }
  if (!state.autoProcureEnergy) {
    state.autoProcureEnergy = state.players.map(() => true);
  }
  if (!state.autoProcureLogistics) {
    state.autoProcureLogistics = state.players.map(() => true);
  }
  if (!state.autoTradeRules) {
    state.autoTradeRules = state.players.map((p) => createDefaultAutoTradeRules(p?.isAI));
  }
  for (let i = 0; i < state.players.length; i++) {
    if (!state.privateStockpiles[i]) state.privateStockpiles[i] = createEmptyPrivateStockpile();
    if (state.autoProcurePrivate[i] === undefined) state.autoProcurePrivate[i] = true;
    if (state.autoProcureEnergy[i] === undefined) state.autoProcureEnergy[i] = true;
    if (state.autoProcureLogistics[i] === undefined) state.autoProcureLogistics[i] = true;
    if (!state.autoTradeRules[i]) {
      state.autoTradeRules[i] = createDefaultAutoTradeRules(state.players[i]?.isAI);
    }
  }
}

function applyProcurementCost(
  state: GameState,
  faction: number,
  cost: ResourceCost,
  x: number,
  y: number,
  preferredCityId?: string
): ReturnType<typeof resolveCostWithProcurement> | null {
  ensurePrivateMarketFields(state);
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  for (const c of ownedCities) ensureCityStocks(c);
  syncFactionStockpilesFromCities(state, faction);

  const privStock = getPrivateStockpile(state, faction);
  const autoProc = isAutoProcureEnabled(state, faction);
  const anchorCity = findRegionCityForTile(state, faction, x, y, preferredCityId);
  const proc = resolveCostWithProcurement(state.stockpiles[faction], privStock, cost, autoProc, anchorCity);
  if (!proc.affordable) return null;

  const orderedCities = [...ownedCities].sort((a, b) => {
    if (anchorCity && a.id === anchorCity.id) return -1;
    if (anchorCity && b.id === anchorCity.id) return 1;
    const ra = anchorCity ? findLogisticsRoute(state, [a.x, a.y], [anchorCity.x, anchorCity.y], faction) : null;
    const rb = anchorCity ? findLogisticsRoute(state, [b.x, b.y], [anchorCity.x, anchorCity.y], faction) : null;
    if (ra && !rb) return -1;
    if (!ra && rb) return 1;
    if (ra && rb && ra.turns !== rb.turns) return ra.turns - rb.turns;
    return hexDistance(x, y, a.x, a.y, state.width) - hexDistance(x, y, b.x, b.y, state.width);
  });

  interface PlannedSlice {
    city: City;
    resource: PhysicalResourceKey;
    sellerKey: OwnerKey;
    units: number;
    priceCents: number;
    costCents: number;
  }
  const statePlan: PlannedSlice[] = [];
  const privatePlan: PlannedSlice[] = [];

  const planFromKeys = (
    target: PlannedSlice[],
    city: City,
    resource: PhysicalResourceKey,
    remaining: number,
    keys: OwnerKey[]
  ): number => {
    const priceCents = getCityMarketPriceCents(city, resource);
    for (const sellerKey of keys) {
      if (remaining <= 0) break;
      const avail = getWarehouseQty(city, resource, sellerKey);
      const take = Math.min(avail, remaining);
      if (take <= 0) continue;
      target.push({
        city,
        resource,
        sellerKey,
        units: take,
        priceCents,
        costCents: calcCostCents(take, priceCents),
      });
      remaining -= take;
    }
    return remaining;
  };

  const publicMatMap = extractPhysicalCostMap(proc.stateCost);
  for (const r of PHYSICAL_RESOURCE_KEYS) {
    let remUnits = toStockUnits(publicMatMap[r] ?? 0);
    if (remUnits <= 0) continue;
    for (const c of orderedCities) {
      if (remUnits <= 0) break;
      remUnits = planFromKeys(statePlan, c, r, remUnits, ['state']);
    }
    if (remUnits > 0) return null;
  }

  const privateMatMap = extractPhysicalCostMap(proc.privateCost);
  for (const r of PHYSICAL_RESOURCE_KEYS) {
    let remUnits = toStockUnits(privateMatMap[r] ?? 0);
    if (remUnits <= 0) continue;
    for (const c of orderedCities) {
      if (remUnits <= 0) break;
      const privateKeys = PRIVATE_OWNER_ORDER.filter(
        (k): k is SocialClassKey => getLiveOwnerKeys(c, { includeState: false, state }).includes(k)
      );
      remUnits = planFromKeys(privatePlan, c, r, remUnits, privateKeys);
    }
    if (remUnits > 0) return null;
  }

  const baseCredits = cost.derived?.credits ?? 0;
  const baseCents = toCents(baseCredits);
  const plannedPrivateCents = privatePlan.reduce((sum, slice) => sum + slice.costCents, 0);
  const totalCents = baseCents + plannedPrivateCents;
  ensureStateMoneyCents(state);
  if (getWalletBalanceCents(state, { kind: 'state', faction }) < totalCents) {
    return null;
  }

  state.lastTransferLedger ??= [];
  const stateWallet: WalletRef = { kind: 'state', faction };

  // State-owned materials are consumed through internal settlements (treasury -> treasury, no money moves).
  for (const slice of statePlan) {
    tradeStockAtomic(state, {
      cityId: slice.city.id,
      resource: slice.resource,
      qtyUnitsFixed: slice.units,
      sellerKey: 'state',
      buyerWallet: stateWallet,
      consume: true,
      unitPriceCents: slice.priceCents,
      reason: `b2g_procure_state:${slice.resource}`,
      ledger: state.lastTransferLedger,
    });
  }

  let actualPrivateBuyCents = 0;
  for (const slice of privatePlan) {
    const res = tradeStockAtomic(state, {
      cityId: slice.city.id,
      resource: slice.resource,
      qtyUnitsFixed: slice.units,
      sellerKey: slice.sellerKey,
      buyerWallet: stateWallet,
      consume: true,
      unitPriceCents: slice.priceCents,
      reason: 'b2g_procure',
      ledger: state.lastTransferLedger,
    });
    if (res.movedUnits <= 0) continue;
    actualPrivateBuyCents += res.paidCents;
    const paidCredits = fromCents(res.paidCents);
    slice.city.privateEco.lastStateSalesRevenue = Number(
      ((slice.city.privateEco.lastStateSalesRevenue ?? 0) + paidCredits).toFixed(2)
    );
    const movedDisplay = fromStockUnits(res.movedUnits);
    recordCityMarketTrade(slice.city, slice.resource, 'private', 'sell', movedDisplay, paidCredits);
    recordCityMarketTrade(slice.city, slice.resource, 'public', 'buy', movedDisplay, paidCredits);
  }

  // Note: baseCredits are transferred separately by the caller via payBuilderWages()
  // so every cent moves strictly from treasury to citizens (no silent destruction/creation).
  syncFactionStockpilesFromCities(state, faction);
  return {
    ...proc,
    procurementCredits: fromCents(actualPrivateBuyCents),
    totalStateCredits: fromCents(baseCents + actualPrivateBuyCents),
  };
}

function reserveProjectMaterialsInSectorCity(
  state: GameState,
  faction: number,
  cost: ResourceCost,
  x: number,
  y: number,
  preferredCityId?: string,
  onSite = false
): {
  ok: boolean;
  supplyCityId?: string;
  requiredMaterials: Partial<Record<PhysicalResourceKey, number>>;
  reservedMaterials: Partial<Record<PhysicalResourceKey, number>>;
  reservedByOwner: ReservedMaterialsByOwner;
  deliveredMaterials: Partial<Record<PhysicalResourceKey, number>>;
  procurementCredits: number;
} {
  ensurePrivateMarketFields(state);
  ensureStateMoneyCents(state);
  const supplyCity = findRegionCityForTile(state, faction, x, y, preferredCityId);
  if (supplyCity) ensureCityStocks(supplyCity);
  const baseCredits = cost.derived?.credits ?? 0;
  const baseCents = toCents(baseCredits);
  if (getWalletBalanceCents(state, { kind: 'state', faction }) < baseCents) {
    return {
      ok: false,
      requiredMaterials: {},
      reservedMaterials: {},
      reservedByOwner: {},
      deliveredMaterials: {},
      procurementCredits: 0,
    };
  }

  const reqMap = extractPhysicalCostMap(cost);
  const reserved: Partial<Record<PhysicalResourceKey, number>> = {};
  const reservedByOwner: ReservedMaterialsByOwner = {};
  let procurementCents = 0;
  const autoProc = isAutoProcureEnabled(state, faction);
  state.lastTransferLedger ??= [];
  const stateWallet: WalletRef = { kind: 'state', faction };

  const recordReserve = (r: PhysicalResourceKey, ownerKey: OwnerKey, displayQty: number) => {
    if (displayQty <= 0) return;
    reserved[r] = Number(((reserved[r] ?? 0) + displayQty).toFixed(2));
    if (!reservedByOwner[r]) reservedByOwner[r] = {};
    reservedByOwner[r]![ownerKey] = Number(((reservedByOwner[r]![ownerKey] ?? 0) + displayQty).toFixed(2));
  };

  if (supplyCity) {
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      const req = reqMap[r] ?? 0;
      if (req <= 0.001) continue;
      let remainingUnits = toStockUnits(req);
      const priceCents = getCityMarketPriceCents(supplyCity, r);

      const stateTake = Math.min(getWarehouseQty(supplyCity, r, 'state'), remainingUnits);
      if (stateTake > 0) {
        const res = tradeStockAtomic(state, {
          cityId: supplyCity.id,
          resource: r,
          qtyUnitsFixed: stateTake,
          sellerKey: 'state',
          buyerWallet: stateWallet,
          consume: true,
          unitPriceCents: priceCents,
          reason: `b2g_project_reserve:${r}:state`,
          ledger: state.lastTransferLedger,
        });
        if (res.movedUnits > 0) {
          recordReserve(r, 'state', fromStockUnits(res.movedUnits));
          remainingUnits -= res.movedUnits;
        }
      }

      if (remainingUnits > 0 && autoProc) {
        const privateKeys = PRIVATE_OWNER_ORDER.filter(
          (k): k is SocialClassKey => getLiveOwnerKeys(supplyCity, { includeState: false, state }).includes(k)
        );
        for (const sellerKey of privateKeys) {
          if (remainingUnits <= 0) break;
          const avail = getWarehouseQty(supplyCity, r, sellerKey);
          if (avail <= 0) continue;
          const budget = Math.max(
            0,
            getWalletBalanceCents(state, stateWallet) - baseCents - procurementCents
          );
          if (budget <= 0) break;
          const res = tradeStockAtomic(state, {
            cityId: supplyCity.id,
            resource: r,
            qtyUnitsFixed: Math.min(avail, remainingUnits),
            sellerKey,
            buyerWallet: stateWallet,
            consume: true,
            unitPriceCents: priceCents,
            reason: `b2g_project_procure:${r}:${sellerKey}`,
            ledger: state.lastTransferLedger,
            maxBuyerSpendCents: budget,
          });
          if (res.movedUnits <= 0) continue;
          remainingUnits -= res.movedUnits;
          procurementCents += res.paidCents;
          recordReserve(r, sellerKey, fromStockUnits(res.movedUnits));
          const paidCredits = fromCents(res.paidCents);
          if (paidCredits > 0) {
            supplyCity.privateEco.lastStateSalesRevenue = Number(
              ((supplyCity.privateEco.lastStateSalesRevenue ?? 0) + paidCredits).toFixed(2)
            );
            recordCityMarketTrade(supplyCity, r, 'private', 'sell', fromStockUnits(res.movedUnits), paidCredits);
            recordCityMarketTrade(supplyCity, r, 'public', 'buy', fromStockUnits(res.movedUnits), paidCredits);
          }
        }
      }
    }
  }

  // Note: baseCredits are transferred separately by the caller via payBuilderWages()
  const delivered: Partial<Record<PhysicalResourceKey, number>> = onSite ? { ...reserved } : {};
  syncFactionStockpilesFromCities(state, faction);
  return {
    ok: true,
    supplyCityId: supplyCity?.id,
    requiredMaterials: reqMap,
    reservedMaterials: reserved,
    reservedByOwner,
    deliveredMaterials: delivered,
    procurementCredits: fromCents(procurementCents),
  };
}

function refundProjectWithWages(
  state: GameState,
  faction: number,
  cost: ResourceCost,
  turnsDone: number,
  turnsTotal: number,
  x: number,
  y: number,
  regionCityId?: string,
  opts?: {
    projectId?: string;
    reservedMaterials?: Partial<Record<PhysicalResourceKey, number>>;
    reservedByOwner?: ReservedMaterialsByOwner;
    ownerKey?: OwnerKey;
  }
): void {
  const city =
    findRegionCityForTile(state, faction, x, y, regionCityId) ??
    state.cities.find((c) => c.owner === faction);
  const unspentShare = turnsDone <= 0 ? 1 : Math.max(0, 1 - turnsDone / Math.max(1, turnsTotal));

  // Cancel any in-transit cargo shipments for this project and refund prepaid credits + cargo to source
  if (opts?.projectId && state.cargoShipments?.length) {
    const kept = [];
    for (const s of state.cargoShipments) {
      if (s.faction === faction && s.targetProjectId === opts.projectId) {
        refundAndCancelCargoShipment(state, s, city ?? undefined);
      } else {
        kept.push(s);
      }
    }
    state.cargoShipments = kept;
  }

  const defaultOwner: OwnerKey = opts?.ownerKey ?? 'state';
  const matSource = opts?.reservedMaterials ?? extractPhysicalCostMap(cost);
  if (city) {
    ensureCityStocks(city);
    const perOwner: ReservedMaterialsByOwner = {};
    if (opts?.reservedByOwner && Object.keys(opts.reservedByOwner).length > 0) {
      for (const [r, byOwner] of Object.entries(opts.reservedByOwner) as Array<
        [PhysicalResourceKey, Partial<Record<OwnerKey, number>>]
      >) {
        perOwner[r] = { ...(byOwner ?? {}) };
      }
    } else {
      for (const r of PHYSICAL_RESOURCE_KEYS) {
        const qty = matSource[r] ?? 0;
        if (qty > 0.001) perOwner[r] = { [defaultOwner]: qty };
      }
    }
    for (const [r, byOwner] of Object.entries(perOwner) as Array<
      [PhysicalResourceKey, Partial<Record<OwnerKey, number>>]
    >) {
      for (const [ownerKey, qty] of Object.entries(byOwner ?? {}) as Array<[OwnerKey, number]>) {
        const amt = Number(((qty ?? 0) * unspentShare).toFixed(2));
        if (amt <= 0.01) continue;
        const units = toStockUnits(amt);
        if (units > 0) addResourceToCityWarehouse(state, city, ownerKey, r, units, true);
      }
    }
  }

  const credits = cost.derived?.credits ?? 0;
  if (credits > 0 && city) {
    ensureStateMoneyCents(state);
    state.lastTransferLedger ??= [];
    const totalRefund = toCents(credits * unspentShare);
    const { workersCents, specialistsCents } = splitBuilderWageCents(totalRefund);
    refundBuilderWages(
      state,
      city,
      { kind: 'state', faction },
      { paidCents: totalRefund, workersPaidCents: workersCents, specialistsPaidCents: specialistsCents },
      'project_refund_wages',
      { ledger: state.lastTransferLedger }
    );
  }
  syncFactionStockpilesFromCities(state, faction);
}

function applyResolvedBattle(
  next: GameState,
  atkId: number,
  defId: number,
  isAmbush: boolean
): {
  attackerSurvived: boolean;
  defenderCleared: boolean;
  winner: 'attacker' | 'defender';
  exploitGranted: boolean;
} {
  const atk = next.units.find((u) => u.id === atkId);
  const def = next.units.find((u) => u.id === defId);
  if (!atk || !def) {
    return {
      attackerSurvived: Boolean(atk),
      defenderCleared: !def,
      winner: 'defender',
      exploitGranted: false,
    };
  }

  // Mark the battle hex: temporary recon boost keeps the enemy on this hex visible.
  const defBattleTile = next.tiles[def.y * next.width + def.x];
  if (defBattleTile) {
    defBattleTile.battleReconUntilTurn = Math.max(
      defBattleTile.battleReconUntilTurn ?? 0,
      next.turn + 1
    );
  }

  const atkModel = getUnitModel(next, atk);
  const defModel = getUnitModel(next, def);
  const atkSupply = computeFactionLogistics(next, atk.owner);
  const defSupply = computeFactionLogistics(next, def.owner);
  const res = resolveCombat(next, atk, def, {
    atkSupply,
    defSupply,
    isAmbush,
  });

  // Write updated stats back onto the cloned state
  const applyUpdated = (target: Unit, src: Unit) => {
    target.size = src.size;
    target.mv = src.mv;
    target.attacked = src.attacked;
    target.morale = src.morale;
    target.readiness = src.readiness;
    target.experience = src.experience;
    target.entrenchment = src.entrenchment;
    target.fuel = src.fuel;
    target.ammo = src.ammo;
    target.food = src.food;
    target.breakthrough = src.breakthrough;
    target.suppression = src.suppression;
    target.recentLossFrac = src.recentLossFrac;
  };

  applyUpdated(atk, res.attackerAfter);
  applyUpdated(def, res.defenderAfter);

  const defTile = next.tiles[def.y * next.width + def.x];
  if (defTile && res.breachedHex) {
    defTile.breachTurn = next.turn;
  }

  const removed = new Set<number>();

  if (res.passengerAfter && def.cargoUnitId !== null) {
    const passUnit = next.units.find((u) => u.id === def.cargoUnitId);
    if (passUnit) {
      applyUpdated(passUnit, res.passengerAfter);
      passUnit.carriedBy = res.passengerAfter.carriedBy;
      passUnit.x = res.passengerAfter.x;
      passUnit.y = res.passengerAfter.y;
      if (passUnit.size <= 0) {
        removed.add(passUnit.id);
      }
      if (res.defenderDisbanded) {
        def.cargoUnitId = null;
      }
    }
  }

  if (res.attackerDisbanded && atk.cargoUnitId !== null) {
    const atkPass = next.units.find((u) => u.id === atk.cargoUnitId);
    if (atkPass) {
      const atkPassModel = getUnitModel(next, atkPass);
      const survivors = Math.max(0, Math.round(atkPass.size * 0.3));
      atkPass.size = survivors < atkPassModel.step ? 0 : survivors;
      atkPass.morale = Math.max(1, Number((atkPass.morale - 30).toFixed(1)));
      atkPass.carriedBy = null;
      atkPass.x = atk.x;
      atkPass.y = atk.y;
      const occupiedByOther = next.units.some(
        (u) => u.id !== atk.id && u.id !== atkPass.id && u.carriedBy === null && u.x === atk.x && u.y === atk.y
      );
      if (atkPass.size <= 0 || occupiedByOther) {
        removed.add(atkPass.id);
      }
      atk.cargoUnitId = null;
    }
  }

  // Retreat placement
  if (!res.defenderDisbanded && res.defenderRetreatedTo) {
    def.x = res.defenderRetreatedTo[0];
    def.y = res.defenderRetreatedTo[1];
    if (def.cargoUnitId !== null) {
      const p = next.units.find((u) => u.id === def.cargoUnitId);
      if (p) {
        p.x = def.x;
        p.y = def.y;
      }
    }
  }
  if (!res.attackerDisbanded && res.attackerRetreatedTo) {
    atk.x = res.attackerRetreatedTo[0];
    atk.y = res.attackerRetreatedTo[1];
    if (atk.cargoUnitId !== null) {
      const p = next.units.find((u) => u.id === atk.cargoUnitId);
      if (p) {
        p.x = atk.x;
        p.y = atk.y;
      }
    }
  }

  // Update model fieldXp
  const mAtk = next.models.find((m) => m.id === atkModel.id);
  if (mAtk) mAtk.fieldXp += res.xpGainAtk;
  const mDef = next.models.find((m) => m.id === defModel.id);
  if (mDef) mDef.fieldXp += res.xpGainDef;

  // Queue casualty returns (3 turns) for regular factions
  if (!next.returnQueue) next.returnQueue = [];
  if (res.woundedAtk > 0 && atk.owner >= 0) {
    next.returnQueue.push({
      id: next.nextOrderId++,
      faction: atk.owner,
      modelId: atkModel.id,
      amount: res.woundedAtk,
      crewAmount: 0,
      turnsLeft: 3,
      source: 'wounded',
    });
  }
  if (res.woundedDef > 0 && def.owner >= 0) {
    next.returnQueue.push({
      id: next.nextOrderId++,
      faction: def.owner,
      modelId: defModel.id,
      amount: res.woundedDef,
      crewAmount: 0,
      turnsLeft: 3,
      source: 'wounded',
    });
  }
  if (res.repairedWinner > 0) {
    const winOwner = res.report.winner === 'attacker' ? atk.owner : def.owner;
    const winModelId = res.report.winner === 'attacker' ? atkModel.id : defModel.id;
    if (winOwner >= 0) {
      next.returnQueue.push({
        id: next.nextOrderId++,
        faction: winOwner,
        modelId: winModelId,
        amount: res.repairedWinner,
        crewAmount: 0,
        turnsLeft: 3,
        source: 'repair',
      });
    }
  }
  if (res.crewAtk > 0 && atk.owner >= 0) {
    next.returnQueue.push({
      id: next.nextOrderId++,
      faction: atk.owner,
      modelId: atkModel.id,
      amount: 0,
      crewAmount: res.crewAtk,
      turnsLeft: 3,
      source: 'crew',
    });
  }
  if (res.crewDef > 0 && def.owner >= 0) {
    next.returnQueue.push({
      id: next.nextOrderId++,
      faction: def.owner,
      modelId: defModel.id,
      amount: 0,
      crewAmount: res.crewDef,
      turnsLeft: 3,
      source: 'crew',
    });
  }

  // Handle disbanded units
  if (res.attackerDisbanded) removed.add(atk.id);
  if (res.defenderDisbanded) removed.add(def.id);
  handleRemovedUnits(next, removed);

  // Keep the neutral city's economic headcount synchronized with tactical losses,
  // regardless of which side initiated the battle.
  for (const id of [atkId, defId]) {
    const city = next.cities.find((c) => c.neutralArmy?.unitId === id);
    if (city?.neutralArmy) {
      const survivor = next.units.find((u) => u.id === id && isNeutralMilitiaOwner(u.owner));
      city.neutralArmy.personnel = survivor ? Math.max(0, Math.floor(survivor.size)) : 0;
      if (!survivor) city.neutralArmy.unitId = undefined;
    }
  }

  next.lastBattleReport = res.report;
  next.nextReportId = (next.nextReportId ?? 1) + 1;

  const ambushPrefix = isAmbush ? 'Засада! ' : '';
  const winLabel = res.report.winner === 'attacker' ? 'победа ат.' : 'отражено';
  next.log.push(
    `${ambushPrefix}${atkModel.name} → ${defModel.name} (${res.report.stages.length} ст., ${winLabel}): −${res.report.defStartSize - res.report.defEndSize} / −${res.report.atkStartSize - res.report.atkEndSize}`
  );
  next.log = next.log.slice(-10);

  const defenderCleared =
    res.defenderDisbanded || Boolean(res.defenderRetreatedTo);
  return {
    attackerSurvived: !res.attackerDisbanded,
    defenderCleared,
    winner: res.report.winner,
    exploitGranted: res.report.exploitGranted,
  };
}

function moveUnitStepToTile(
  next: GameState,
  unit: Unit,
  targetX: number,
  targetY: number,
  remainingMv: number
): boolean {
  const model = getUnitModel(next, unit);
  const fromX = unit.x;
  const fromY = unit.y;
  const preMoveMv = unit.mv;
  const mvSpent = Math.max(0, preMoveMv - remainingMv);
  if (unit.owner >= 0 && model.fuelPerMove > 0) {
    const fuelCost = model.fuelPerMove * (unit.size / Math.max(1, model.fullSize)) * mvSpent;
    unit.fuel = Math.max(0, Number((unit.fuel - fuelCost).toFixed(2)));
  }

  // Record the walked path for smooth canvas animation before positions change.
  let movePath: [number, number][] | null = null;
  if (hexDistance(fromX, fromY, targetX, targetY, next.width) === 1) {
    movePath = [[fromX, fromY], [targetX, targetY]];
  } else {
    const detMapForPath = computeDetection(next, unit.owner);
    movePath = findUnitPath(next, unit, targetX, targetY, detMapForPath, true);
  }

  // Ambush check: is there an enemy unit on target hex?
  const hiddenEnemy = next.units.find(
    (other) => other.owner !== unit.owner && other.carriedBy === null && other.x === targetX && other.y === targetY
  );
  let ambushExploit = false;
  if (hiddenEnemy) {
    const stageCost = Math.max(0.1, getUnitMaxAp(unit, model) / STAGES_AT_FULL_AP);
    unit.mv = Math.max(Math.min(Math.max(0.1, preMoveMv), stageCost), remainingMv);
    const outcome = applyResolvedBattle(next, unit.id, hiddenEnemy.id, true);
    ambushExploit = outcome.exploitGranted;
    if (!outcome.attackerSurvived || !outcome.defenderCleared || outcome.winner !== 'attacker') {
      unit.mv = 0;
      unit.movedThisTurn = true;
      unit.entrenchment = 0;
      reclaimTerritory(next);
      return false;
    }
  }

  unit.x = targetX;
  unit.y = targetY;
  const walkedPath: [number, number][] =
    movePath && movePath.length >= 2 ? movePath : [[fromX, fromY], [targetX, targetY]];
  unit.lastMovePath = walkedPath;
  unit.mv = hiddenEnemy
    ? Math.max(0, Math.min(unit.mv, ambushExploit ? remainingMv + 2 : remainingMv))
    : remainingMv;
  unit.entrenchment = 0;
  unit.movedThisTurn = true;

  let weightedMovePenalty = mvSpent;
  if (mvSpent > 0 && walkedPath.length >= 2) {
    let rawSum = 0;
    let weightedSum = 0;
    for (let i = 1; i < walkedPath.length; i++) {
      const [fx, fy] = walkedPath[i - 1];
      const [tx, ty] = walkedPath[i];
      const fTile = next.tiles[fy * next.width + fx];
      const tTile = next.tiles[ty * next.width + tx];
      const segCost = fTile && tTile ? getUnitStepCost(fTile, tTile, next.roadEdges) : 1;
      const edgeRoad = getRoadEdgeTier(next.roadEdges, fx, fy, tx, ty);
      const nearRoad = edgeRoad > 0 || isTileNearRoad(next, tx, ty);
      const mult = nearRoad ? 1 : 3;
      rawSum += segCost;
      weightedSum += segCost * mult;
    }
    if (rawSum > 0) {
      weightedMovePenalty = mvSpent * (weightedSum / rawSum);
    }
  }

  if (mvSpent > 0 && !hiddenEnemy) {
    unit.readiness = Math.max(
      READINESS_CFG.moveFloor,
      Number((unit.readiness - Math.ceil(READINESS_CFG.moveDropPerMv * weightedMovePenalty)).toFixed(1))
    );
    unit.morale = Math.max(
      1,
      Number((unit.morale - Math.ceil(MORALE_CFG.moveDropPerMv * weightedMovePenalty)).toFixed(1))
    );
  }

  if (unit.cargoUnitId !== null) {
    const pass = next.units.find((u) => u.id === unit.cargoUnitId);
    if (pass) {
      pass.x = targetX;
      pass.y = targetY;
      pass.entrenchment = 0;
      pass.movedThisTurn = true;
      if (mvSpent > 0) {
        pass.readiness = Math.max(
          READINESS_CFG.moveFloor,
          Number(
            (pass.readiness - Math.ceil(READINESS_CFG.moveDropPerMv * 0.5 * weightedMovePenalty)).toFixed(1)
          )
        );
        pass.morale = Math.max(
          1,
          Number(
            (pass.morale - Math.ceil(MORALE_CFG.moveDropPerMv * 0.5 * weightedMovePenalty)).toFixed(1)
          )
        );
      }
    }
  }

  const tile = next.tiles[targetY * next.width + targetX];
  let capturedCity: (typeof next.cities)[number] | null = null;
  let previousCityOwner = -1;

  if (tile && unit.owner >= 0) {
    const canCapture = getUnitHeadcount(next, unit) > 300;
    const city = next.cities.find((c) => c.x === targetX && c.y === targetY);
    if (canCapture && city && city.owner !== unit.owner && unit.type !== 'art') {
      // Check the same local force balance used by reclaimTerritory before
      // changing the city owner. This lets the move use one territory pass.
      const influence = new Map<number, number>();
      for (const nearby of next.units) {
        if (nearby.carriedBy !== null) continue;
        if (isRaiderOwner(nearby.owner)) continue; // Ignore wild raiders; neutral militia (-100) contests capture.
        const nearbyHeadcount = getUnitHeadcount(next, nearby);
        if (
          nearbyHeadcount <= 300 ||
          hexDistance(nearby.x, nearby.y, targetX, targetY, next.width) > 1
        ) continue;
        influence.set(
          nearby.owner,
          (influence.get(nearby.owner) ?? 0) + nearbyHeadcount
        );
      }
      const sortedInfluence = Array.from(influence.entries()).sort((a, b) => b[1] - a[1]);
      const [winningFaction, winningStrength] = sortedInfluence[0] ?? [-1, 0];
      const secondStrength = sortedInfluence[1]?.[1] ?? 0;
      if (
        winningFaction === unit.owner &&
        (secondStrength <= 0 || winningStrength >= secondStrength * 1.5)
      ) {
        previousCityOwner = city.owner;
        city.owner = unit.owner;
        capturedCity = city;
      }
    }
  }

  // City ownership is updated first, so this single full pass synchronizes
  // its territory, nearby unit captures, projects and in-transit cargo.
  reclaimTerritory(next);

  if (capturedCity) {
    const city = capturedCity;
    city.pendingDemolishes = {};
    // Preserve captured city's active construction and rebind supply city to the captured city.
    if (city.construction) {
      city.construction.supplyCityId = city.id;
    }
    // Pause previous owner's player asset construction orders so the conqueror never inherits them.
    handleCityCaptureAssetConstructions(next, city.id, previousCityOwner, unit.owner);
    // Disband the neutral city's privately funded militia on capture; survivors rejoin civilians.
    const disbandedMilitia = Math.max(0, city.neutralArmy?.personnel ?? 0);
    const militiaUnitId = city.neutralArmy?.unitId;
    if (militiaUnitId !== undefined) {
      next.units = next.units.filter((u) => u.id !== militiaUnitId);
    }
    city.neutralArmy = undefined;
    const targetAfterLoss = Math.min(city.pop, Math.max(500, Math.round(city.pop * 0.85)));
    applyCityPopDelta(city, targetAfterLoss - city.pop);
    if (disbandedMilitia > 0) {
      applyCityPopDelta(city, disbandedMilitia, 'workers');
    }
    city.policy = {
      ...city.policy,
      incomeTaxRate: 0,
      salesTaxRate: 0,
    };
    tile!.road = Math.max(1, tile!.road) as RoadTier;
    ensureCityStocks(city);
    if (next.cargoShipments?.length) {
      for (const s of next.cargoShipments) {
        if (s.faction === previousCityOwner && (s.targetCityId === city.id || s.sourceCityId === city.id)) {
          if (s.targetCityId === city.id) {
            const srcCity = next.cities.find((c) => c.id === s.sourceCityId && c.owner === previousCityOwner);
            if (srcCity) {
              s.targetCityId = srcCity.id;
              s.targetX = srcCity.x;
              s.targetY = srcCity.y;
              s.purpose = 'city_order';
              s.targetProjectId = undefined;
            } else {
              s.stalled = true;
              s.stallReason = 'Город захвачен';
            }
          } else {
            // Shipment departed the captured city: stop delivering former owner's cargo from a lost city.
            s.stalled = true;
            s.stallReason = 'Город отправления захвачен';
          }
        }
      }
    }
    syncFactionStockpilesFromCities(next);
    next.log.push(`${next.players[unit.owner].name} захватил город ${city.name}!`);
    checkVictoryCondition(next);
  }
  next.log = next.log.slice(-10);
  return true;
}

function tryRecruitUnitInternal(
  next: GameState,
  faction: number,
  cityId: string,
  modelId?: string,
  unitType?: UnitType,
  asHq = false
): { ok: boolean; reason?: string; unit?: Unit } {
  const city = next.cities.find((c) => c.id === cityId);
  if (!city || city.owner !== faction) {
    return { ok: false, reason: 'Город не принадлежит фракции' };
  }
  if (city.builtUnitTurn === next.turn) {
    return { ok: false, reason: 'В этом городе уже сформирован отряд на этом ходу' };
  }
  const latestModels = getLatestFactionModels(next, faction);
  const model =
    (modelId ? next.models.find((m) => m.id === modelId && m.faction === faction) : undefined) ??
    latestModels.find((m) => m.chassis === (unitType ?? 'inf')) ??
    getModelById(next, modelId ?? '', unitType ?? 'inf', faction);

  if (!model) return { ok: false, reason: 'Модель не найдена' };

  if (asHq) {
    const hqCount = next.units.filter((u) => u.owner === faction && u.isHq).length;
    if (hqCount >= HQ_LIMIT) {
      return { ok: false, reason: `Лимит штабов достигнут (${hqCount}/${HQ_LIMIT})` };
    }
  }

  const occ = new Set(next.units.filter((u) => u.carriedBy === null).map((u) => hexKey(u.x, u.y)));
  const spot = [
    [city.x, city.y],
    ...getNeighbors(city.x, city.y, next.width, next.height),
  ].find(
    ([sx, sy]) =>
      TERRAIN_MOVE_COST[next.tiles[sy * next.width + sx].terrain] < 9 &&
      !(model.kind === 'vehicle' && next.tiles[sy * next.width + sx].terrain === 4) &&
      !occ.has(hexKey(sx, sy))
  );
  if (!spot) {
    return { ok: false, reason: 'Нет свободной клетки около города для формирования' };
  }

  ensurePrivateMarketFields(next);
  const privStock = next.privateStockpiles[faction];
  const autoProc = isAutoProcureEnabled(next, faction);

  const reserveAvail =
    next.reserves
      .filter((r) => r.faction === faction && r.modelId === model.id)
      .reduce((s, r) => s + r.amount, 0) ?? 0;

  const minSteps = Math.max(1, Math.ceil(model.minFormSize / model.step));
  const fullSteps = Math.max(minSteps, Math.round(model.fullSize / model.step));
  const workersAvailPop = Math.max(0, ensureCityClasses(city).workers.pop - 200);
  const availPop = Math.min(Math.max(0, city.pop - 500), workersAvailPop);

  let chosenSteps = 0;
  let chosenReserveUsed = 0;
  let chosenFreshSteps = 0;
  let chosenFreshPop = 0;
  let chosenCost: ReturnType<typeof addResourceCosts> = {};

  for (let steps = fullSteps; steps >= minSteps; steps--) {
    const targetSize = steps * model.step;
    const fromRes = Math.min(targetSize, Math.floor(reserveAvail / model.step) * model.step);
    const freshSize = Math.max(0, targetSize - fromRes);
    const freshSteps = Math.ceil(freshSize / model.step);
    const freshPop = getPopulationForSize(model, freshSize);
    if (freshPop > availPop) continue;

    let totalCost = addResourceCosts(
      getModelStepsCost(model, freshSteps),
      getUnitPocketSupplyCost(model, targetSize)
    );
    if (asHq) totalCost = addResourceCosts(totalCost, HQ_SURCHARGE);

    const check = resolveCostWithProcurement(
      next.stockpiles[faction],
      privStock,
      totalCost,
      autoProc,
      city
    );
    if (check.affordable) {
      chosenSteps = steps;
      chosenReserveUsed = fromRes;
      chosenFreshSteps = freshSteps;
      chosenFreshPop = freshPop;
      chosenCost = totalCost;
      break;
    }
  }

  if (chosenSteps < minSteps) {
    // Diagnose clear reason
    const minFromRes = Math.min(model.minFormSize, Math.floor(reserveAvail / model.step) * model.step);
    const minFreshSize = Math.max(0, model.minFormSize - minFromRes);
    const minFreshPop = getPopulationForSize(model, minFreshSize);
    if (minFreshPop > availPop) {
      return {
        ok: false,
        reason: `Мало населения (нужно ещё ${minFreshPop} чел., свободно ${availPop})`,
      };
    }
    return {
      ok: false,
      reason: 'Недостаточно ресурсов или снабжения (боеприпасы/еда/топливо) для минимального состава (60%)',
    };
  }

  // Deduct reserve, resources, and population
  const takenInfo = takeFromReserve(next, faction, model.id, chosenReserveUsed);
  const proc = applyProcurementCost(next, faction, chosenCost, city.x, city.y, city.id);
  if (!proc) {
    addToReserve(next, faction, model.id, takenInfo.taken, takenInfo.hungryPenalty);
    return { ok: false, reason: 'Недостаточно ресурсов' };
  }
  // Recruitment credits pay local military production and training workers.
  payBuilderWages(next, faction, city.x, city.y, chosenCost.derived?.credits ?? 0, city.id, 'unit_recruit_wages');
  applyCityPopDelta(city, -chosenFreshPop, 'workers');
  city.builtUnitTurn = next.turn;

  const finalSize = chosenSteps * model.step;
  const reserveShare = takenInfo.taken / Math.max(1, finalSize);
  const resBonusExp = Math.min(15, Math.round(model.fieldXp * 0.15));
  const startExp = Number((resBonusExp * reserveShare).toFixed(1));
  const startMorale = takenInfo.hungryPenalty
    ? Math.max(1, MORALE_CFG.start - MORALE_CFG.hungryReservePenalty)
    : MORALE_CFG.start;

  const unit = createUnitFromModel(next.nextUnitId++, faction, model, spot[0], spot[1], {
    size: finalSize,
    mv: 0,
    isHq: asHq,
    experience: startExp,
    morale: startMorale,
  });
  next.units.push(unit);

  const label = asHq ? `Штаб · ${model.name}` : model.name;
  const resNote = takenInfo.taken > 0 ? `, из резерва ${takenInfo.taken}` : '';
  const freshNote = chosenFreshPop > 0 ? `, −${chosenFreshPop} чел.` : '';
  next.log.push(`${city.name}: сформирован ${label} (${finalSize}${resNote}${freshNote})`);
  next.log = next.log.slice(-10);
  return { ok: true, unit };
}

function refillUnitSupplies(
  next: GameState,
  faction: number,
  logistics: LogisticsSnapshot
): void {
  const ownedCities = next.cities.filter((c) => c.owner === faction);
  for (const c of ownedCities) {
    ensureCityStocks(c);
    if (!c.logisticsStats) c.logisticsStats = createEmptyCityLogisticsStats(next, c);
  }
  const routeCache = new Map<string, ReturnType<typeof findLogisticsRoute>>();
  const autoProcure = isAutoProcureEnabled(next, faction);

  const drawFromReachableCities = (
    u: Unit,
    res: 'food' | 'ammo' | 'fuel',
    need: number
  ): number => {
    if (need <= 0.001) return 0;
    const hex = hexKey(u.x, u.y);
    const info = logistics.hexes[hex];
    const inOwnedCity = ownedCities.find((c) => c.x === u.x && c.y === u.y);
    if (!(info?.inSupply) && !inOwnedCity) return 0;

    const tileRegionId = next.tiles[u.y * next.width + u.x]?.regionCityId;
    const reachable: { city: City; dist: number }[] = [];
    for (const c of ownedCities) {
      if (c.x === u.x && c.y === u.y) {
        reachable.push({ city: c, dist: 0 });
        continue;
      }
      const cacheKey = `${c.id}->${u.x},${u.y}`;
      let route = routeCache.get(cacheKey);
      if (route === undefined) {
        route = findLogisticsRoute(next, [c.x, c.y], [u.x, u.y], faction);
        routeCache.set(cacheKey, route);
      }
      if (route) {
        const regionBias = c.id === tileRegionId ? -0.2 : 0;
        reachable.push({ city: c, dist: route.turns + regionBias });
      }
    }
    reachable.sort((a, b) => a.dist - b.dist);

    let remainingUnits = toStockUnits(need);
    let suppliedUnits = 0;
    for (const cand of reachable) {
      if (remainingUnits <= 0) break;
      const avail = getWarehouseQty(cand.city, res, 'state');
      const take = Math.min(remainingUnits, avail);
      if (take > 0) {
        const moved = consumeStock(next, cand.city, 'state', res, take, `unit_supply:${res}`);
        if (moved > 0) {
          cand.city.logisticsStats!.publicCons[res] = Number(
            ((cand.city.logisticsStats!.publicCons[res] ?? 0) + fromStockUnits(moved)).toFixed(2)
          );
          remainingUnits -= moved;
          suppliedUnits += moved;
        }
      }
    }

    // Fallback B2G auto-procurement from reachable private warehouses if public stock is empty
    if (remainingUnits > 0 && autoProcure) {
      ensureStateMoneyCents(next);
      next.lastTransferLedger ??= [];
      const priceSorted = [...reachable].sort(
        (a, b) => getCityMarketPriceCents(a.city, res) - getCityMarketPriceCents(b.city, res) || a.dist - b.dist
      );
      const stateWallet: WalletRef = { kind: 'state', faction };
      for (const cand of priceSorted) {
        if (remainingUnits <= 0) break;
        const privateKeys = PRIVATE_OWNER_ORDER.filter(
          (k): k is SocialClassKey => getLiveOwnerKeys(cand.city, { includeState: false, state: next }).includes(k)
        );
        if (privateKeys.length === 0) continue;
        const priceCents = getCityMarketPriceCents(cand.city, res);
        const isIdleOrPausedAsset = (a: (typeof next.assets)[number]): boolean =>
          Boolean(a.paused) ||
          Boolean(a.autoPaused) ||
          (a.lastOutput !== undefined && a.lastOutput <= 0) ||
          (a.idleTurns ?? 0) > 0;
        const pickSupplySellerAsset = (sellerKey: SocialClassKey) => {
          const candidates = (next.assets ?? []).filter(
            (a) =>
              a.cityId === cand.city.id &&
              a.units > 0 &&
              !isPoliceAsset(a) &&
              !isIdleOrPausedAsset(a) &&
              SECTOR_DEFS[a.sector].outputResource === res
          );
          if (candidates.length === 0) return null;
          candidates.sort((a, b) => {
            const aEq = Math.max(0, Math.trunc(a.equityCents?.[sellerKey] ?? 0));
            const bEq = Math.max(0, Math.trunc(b.equityCents?.[sellerKey] ?? 0));
            if (bEq !== aEq) return bEq - aEq;
            if (b.units !== a.units) return b.units - a.units;
            return a.id.localeCompare(b.id);
          });
          return candidates[0];
        };
        for (const sellerKey of privateKeys) {
          if (remainingUnits <= 0) break;
          const availUnits = getWarehouseQty(cand.city, res, sellerKey);
          if (availUnits <= 0) continue;
          const sellerAsset = pickSupplySellerAsset(sellerKey);
          // Never route state supply procurement straight into investPool bypassing the city economy:
          // pay the real producer asset wallet (which feeds revenue/expenses/wages/dividends),
          // or fall back to the owning class's regular wallet if no producer asset exists in the city.
          const sellerRevenueWallet: WalletRef = sellerAsset
            ? { kind: 'asset', assetId: sellerAsset.id }
            : { kind: 'classWallet', cityId: cand.city.id, classKey: sellerKey };
          const tradeRes = tradeStockAtomic(next, {
            cityId: cand.city.id,
            resource: res,
            qtyUnitsFixed: Math.min(availUnits, remainingUnits),
            sellerKey,
            buyerWallet: stateWallet,
            consume: true,
            unitPriceCents: priceCents,
            reason: 'b2g_supply_procure',
            ledger: next.lastTransferLedger,
            sellerRevenueWallet,
          });
          if (tradeRes.movedUnits <= 0) continue;
          if (sellerAsset && tradeRes.paidCents > 0) {
            sellerAsset.lastRevenueCents = Math.max(0, sellerAsset.lastRevenueCents ?? 0) + tradeRes.paidCents;
          }
          const movedDisplay = fromStockUnits(tradeRes.movedUnits);
          const paidCredits = fromCents(tradeRes.paidCents);
          recordCityMarketTrade(cand.city, res, 'private', 'sell', movedDisplay, paidCredits);
          recordCityMarketTrade(cand.city, res, 'public', 'buy', movedDisplay, paidCredits);
          cand.city.logisticsStats!.privateCons[res] = Number(
            ((cand.city.logisticsStats!.privateCons[res] ?? 0) + movedDisplay).toFixed(2)
          );
          remainingUnits -= tradeRes.movedUnits;
          suppliedUnits += tradeRes.movedUnits;
        }
      }
    }

    return fromStockUnits(suppliedUnits);
  };

  for (const u of next.units) {
    if (u.owner !== faction) continue;
    const model = getUnitModel(next, u);
    const cap = model.supplyCapacity * (u.size / Math.max(1, model.fullSize));

    const needFood = Math.max(0, cap - u.food);
    if (needFood > 0) {
      const give = drawFromReachableCities(u, 'food', needFood);
      if (give > 0) u.food = Number((u.food + give).toFixed(2));
    }

    const needAmmo = Math.max(0, cap - u.ammo);
    if (needAmmo > 0) {
      const give = drawFromReachableCities(u, 'ammo', needAmmo);
      if (give > 0) u.ammo = Number((u.ammo + give).toFixed(2));
    }

    if (model.fuelPerMove > 0) {
      const needFuel = Math.max(0, cap - u.fuel);
      if (needFuel > 0) {
        const give = drawFromReachableCities(u, 'fuel', needFuel);
        if (give > 0) u.fuel = Number((u.fuel + give).toFixed(2));
      }
    }
  }
  syncFactionStockpilesFromCities(next, faction);
}

function finalizeFinishedFactionTurn(next: GameState, finishedFaction: number): void {
  const supLogi = computeFactionLogistics(next, finishedFaction);
  const collapsed = new Set<number>();

  for (const u of next.units) {
    if (u.owner !== finishedFaction) continue;
    const model = getUnitModel(next, u);
    const tile = next.tiles[u.y * next.width + u.x];
    const inSupply = supLogi.hexes[hexKey(u.x, u.y)]?.inSupply ?? false;
    const inCity = next.cities.some((c) => c.x === u.x && c.y === u.y && c.owner === finishedFaction);

    // 1. Food consumption from internal buffer
    const foodNeed = model.foodPerTurn * (u.size / Math.max(1, model.fullSize));
    u.food = Math.max(0, Number((u.food - foodNeed).toFixed(2)));

    // 2. Empty supply buffer penalties
    const foodEmpty = u.food <= 0.01;
    const ammoEmpty = u.ammo <= 0.01;
    const fuelEmpty = model.fuelPerMove > 0 && u.fuel <= 0.01;
    const emptyCount = (foodEmpty ? 1 : 0) + (ammoEmpty ? 1 : 0) + (fuelEmpty ? 1 : 0);
    if (emptyCount > 0) {
      u.morale = Math.max(0, Number((u.morale - MORALE_CFG.emptyBufferPenalty * emptyCount).toFixed(1)));
      u.readiness = Math.max(
        0,
        Number((u.readiness - READINESS_CFG.emptyBufferPenalty * emptyCount).toFixed(1))
      );
    }
    if (foodEmpty) {
      const lost = Math.max(1, Math.round(u.size * 0.02));
      u.size = Math.max(0, u.size - lost);
    }

    // 3. Rest & HQ recovery (only for units that didn't fight this turn)
    if (!u.attacked && (inSupply || inCity)) {
      let mRec = inCity ? MORALE_CFG.restCity : MORALE_CFG.restSupply;
      let rRec = inCity ? READINESS_CFG.restCity : READINESS_CFG.restSupply;
      if (u.movedThisTurn) {
        mRec *= 0.5;
        rRec = 0;
      }
      if (u.hqId !== null) {
        const hq = next.units.find((h) => h.id === u.hqId && h.owner === finishedFaction && h.isHq);
        if (hq && hexDistance(u.x, u.y, hq.x, hq.y, next.width) <= 6) {
          mRec += MORALE_CFG.hqAura;
        }
      }
      u.morale = Math.min(MORALE_CFG.max, Number((u.morale + mRec).toFixed(1)));
      u.readiness = Math.min(READINESS_CFG.max, Number((u.readiness + rRec).toFixed(1)));
    }

    // 4. Entrenchment growth
    if (!u.attacked && !u.movedThisTurn && u.carriedBy === null && tile) {
      const cap = getEntrenchCap(tile, model);
      if (u.entrenchment < cap) {
        u.entrenchment = Math.min(cap, u.entrenchment + 1);
      }
    }

    // 5. Reset suppression / pressure / breakthrough flags
    u.suppression = 0;
    u.recentLossFrac = 0;
    if (u.breakthrough === 2) {
      if (!isUnitExposed(next, u, inSupply)) {
        u.breakthrough = 0;
      }
    } else {
      u.breakthrough = 0;
    }

    if (u.size < model.step || u.morale <= 0.01 || u.readiness <= 0.01) {
      collapsed.add(u.id);
    }
  }

  handleRemovedUnits(next, collapsed);
}

function beginActiveFactionTurn(next: GameState, active: number): void {
  const debugActive = isDebugLogEnabled(next);
  const turnWalletsBefore = debugActive ? captureFactionWallets(next, active) : null;
  const ledgerStartIdx = next.lastTransferLedger?.length ?? 0;
  const auditSink = debugActive ? createTurnAuditSink(ledgerStartIdx) : undefined;
  let stageLedgerStart = 0;

  // AI-controlled states let state-owned consumer-goods output reach the market.
  // Human players keep manual control over their state warehouse sale rules.
  if (next.players[active]?.isAI) {
    if (!next.autoTradeRules) next.autoTradeRules = next.players.map(() => ({}));
    if (!next.autoTradeRules[active]) next.autoTradeRules[active] = {};
    if (!next.autoTradeRules[active].goods) {
      next.autoTradeRules[active].goods = { sellBalancePct: 100, sellAboveStock: null };
    }
    if (!next.autoTradeRules[active].fuel) {
      next.autoTradeRules[active].fuel = { sellBalancePct: 100, sellAboveStock: null };
    }
  }

  for (const c of next.cities) {
    if (c.owner !== active) continue;
    ensureCityStocks(c);
    if (!c.logisticsStats) {
      c.logisticsStats = createEmptyCityLogisticsStats(next, c);
    } else {
      c.logisticsStats.imports = {};
      c.logisticsStats.exports = {};
      c.logisticsStats.publicCons = {};
      c.logisticsStats.overflowBlocked = {};
      c.logisticsStats.overflowSold = {};
    }
    if (c.marketStats) {
      for (const key of PHYSICAL_RESOURCE_KEYS) {
        const st = c.marketStats[key];
        if (st) {
          st.publicBought = 0;
          st.publicSold = 0;
          st.publicCredits = 0;
          st.privateBought = 0;
          st.privateSold = 0;
          st.privateCredits = 0;
        }
      }
    }
  }

  let supLogi: ReturnType<typeof computeFactionLogistics> | null = null;
  withMoneyTransferStage('prep', () => {
    advanceCargoShipments(next, active);
    const completedAssetOrders = completePendingAssetSteelOrders(next, active);
    syncFactionStockpilesFromCities(next, active);
    for (const order of completedAssetOrders) {
      if (!order.roadPlan?.neededTiles.length) continue;
      const pathTiles = order.roadPlan.pathTiles;
      for (const point of order.roadPlan.neededTiles) {
        const roadTile = next.tiles[point.y * next.width + point.x];
        if (!roadTile) {
          next.log.push(`Не удалось запустить автодорогу к активу: гекс (${point.x}, ${point.y}) отсутствует.`);
          continue;
        }
        if (roadTile.owner !== active) {
          next.log.push(`Автодорога к активу частично пропущена: гекс (${point.x}, ${point.y}) не принадлежит фракции.`);
          continue;
        }
        if (roadTile.roadProject) {
          next.log.push(`Автодорога к активу частично пропущена: на гексе (${point.x}, ${point.y}) уже есть дорожный проект.`);
          continue;
        }
        const pathIndex = pathTiles.findIndex((p) => p.x === point.x && p.y === point.y);
        const towardAsset = pathIndex > 0 ? pathTiles[pathIndex - 1] : null;
        const resolvedRoad = getRoadBuildSpec(1, 'steel');
        const roadRes = reserveProjectMaterialsInSectorCity(
          next, active, resolvedRoad.cost, roadTile.x, roadTile.y,
          roadTile.regionCityId ?? undefined, false
        );
        if (!roadRes.ok) {
          next.log.push(`Не удалось запустить автодорогу к активу: не хватает материалов на гексе (${point.x}, ${point.y}).`);
          break;
        }
        const roadCredits = resolvedRoad.cost.derived?.credits ?? 0;
        const roadRegionId = payBuilderWages(
          next, active, roadTile.x, roadTile.y, roadCredits,
          roadRes.supplyCityId ?? roadTile.regionCityId ?? undefined, 'road_wages'
        );
        roadTile.roadProject = {
          id: 'r-' + roadTile.x + '-' + roadTile.y + '-' + next.turn,
          faction: active, kind: 'road', targetRoad: 1, material: resolvedRoad.material,
          regionCityId: roadRegionId, supplyCityId: roadRes.supplyCityId ?? roadRegionId,
          turnsDone: 0, turnsTotal: resolvedRoad.buildTurns,
          materialsTotal: computeCostMaterialWeight(resolvedRoad.cost), materialsDelivered: 0,
          requiredMaterials: roadRes.requiredMaterials, reservedMaterials: roadRes.reservedMaterials,
          reservedByOwner: roadRes.reservedByOwner, ownerKey: 'state',
          deliveredMaterials: roadRes.deliveredMaterials, cost: resolvedRoad.cost,
          roadConnectTo: towardAsset ? [[towardAsset.x, towardAsset.y]] : undefined,
        };
      }
      syncFactionStockpilesFromCities(next, active);
    }
    supLogi = computeFactionLogistics(next, active);
    processTrainingAndReturns(next, active);
    autoReinforceUnits(next, active, supLogi);
    refillUnitSupplies(next, active, supLogi);
  });
  if (auditSink && turnWalletsBefore) {
    const end = (next.lastTransferLedger?.length ?? 0) - ledgerStartIdx;
    auditSink.recordStage(
      'prep',
      turnWalletsBefore,
      captureFactionWallets(next, active),
      stageLedgerStart,
      end
    );
    stageLedgerStart = end;
  }

  const consBefore = auditSink ? captureFactionWallets(next, active) : null;
  withMoneyTransferStage('construction', () => {
    advanceConstructionTurn(next, active, auditSink);
  });
  if (auditSink && consBefore) {
    const end = (next.lastTransferLedger?.length ?? 0) - ledgerStartIdx;
    auditSink.recordStage(
      'construction',
      consBefore,
      captureFactionWallets(next, active),
      stageLedgerStart,
      end
    );
    stageLedgerStart = end;
  }

  withMoneyTransferStage('economy', () => {
    const ecoBefore = auditSink ? captureFactionWallets(next, active) : null;
    const eco = applyEconomyTurn(next, active, auditSink);
    const freshSupLogi = computeFactionLogistics(next, active);
    refillUnitSupplies(next, active, freshSupLogi);

    if (auditSink && ecoBefore) {
      const end = (next.lastTransferLedger?.length ?? 0) - ledgerStartIdx;
      auditSink.recordStage(
        'economy',
        ecoBefore,
        captureFactionWallets(next, active),
        stageLedgerStart,
        end
      );
      stageLedgerStart = end;
    }
    if (auditSink && turnWalletsBefore) {
      const ledgerSlice = (next.lastTransferLedger ?? []).slice(ledgerStartIdx);
      finalizeFactionTurnAudit(next, active, turnWalletsBefore, auditSink, eco, ledgerSlice);
    }
  });

  const queuedUnits: number[] = [];
  for (const u of next.units) {
    if (u.owner !== active) continue;
    const model = getUnitModel(next, u);
    u.mv = getUnitMaxAp(u, model);
    u.attacked = false;
    u.movedThisTurn = false;
    u.disembarkedThisTurn = false;
    if (u.carriedBy === null && u.moveQueue && u.moveQueue.length > 0) {
      queuedUnits.push(u.id);
    }
  }
  for (const uid of queuedUnits) {
    const u = next.units.find((unit) => unit.id === uid);
    if (u && u.owner === active && u.carriedBy === null && u.moveQueue && u.moveQueue.length > 0) {
      advanceUnitMoveQueue(next, u);
    }
  }
}

function advanceUnitMoveQueue(next: GameState, unit: Unit): boolean {
  let movedAny = false;
  const walkedPath: [number, number][] = [[unit.x, unit.y]];
  let guard = 0;

  while (unit.moveQueue && unit.moveQueue.length > 0 && unit.carriedBy === null && guard++ < 64) {
    const model = getUnitModel(next, unit);
    if (model.fuelPerMove > 0 && unit.fuel <= 0.01) break;
    if (unit.mv <= 0.001) break;

    const [nx, ny] = unit.moveQueue[0];
    if (nx === unit.x && ny === unit.y) {
      unit.moveQueue.shift();
      continue;
    }

    const fromTile = next.tiles[unit.y * next.width + unit.x];
    const toTile = next.tiles[ny * next.width + nx];
    if (!fromTile || !toTile || !isTilePassableForUnit(unit, model, toTile)) {
      unit.moveQueue = null;
      break;
    }

    // If queue got out of sync (not adjacent), recompute path to the next waypoint.
    if (hexDistance(unit.x, unit.y, nx, ny, next.width) !== 1) {
      const detMap = computeDetection(next, unit.owner);
      const repath = findUnitPath(next, unit, nx, ny, detMap, true);
      if (!repath || repath.length < 2) {
        unit.moveQueue = null;
        break;
      }
      unit.moveQueue = [...repath.slice(1), ...unit.moveQueue.slice(1)];
      continue;
    }

    // Check if an enemy occupies the next planned hex:
    // - If unit ACTUALLY SEES the enemy (detection >= 1): stop and clear order!
    // - If enemy is HIDDEN (detection < 1): proceed and walk into an ambush!
    const detMap = computeDetection(next, unit.owner);
    const enemyOnHex = next.units.find(
      (other) =>
        other.owner !== unit.owner &&
        other.carriedBy === null &&
        other.x === nx &&
        other.y === ny
    );
    if (enemyOnHex && (detMap.get(enemyOnHex.id)?.level ?? 0) >= 1) {
      unit.moveQueue = null;
      next.log.push(`${model.name}: остановка — обнаружен враг (${nx}, ${ny})`);
      next.log = next.log.slice(-10);
      break;
    }

    const isFinalHex = unit.moveQueue.length === 1;
    const friendlyOnHex = next.units.some(
      (other) =>
        other.id !== unit.id &&
        other.owner === unit.owner &&
        other.carriedBy === null &&
        other.x === nx &&
        other.y === ny
    );
    if (friendlyOnHex && !isFinalHex) {
      // Wait behind friendly unit until the hex clears
      break;
    }

    const stepCost = getUnitStepCost(fromTile, toTile, next.roadEdges);
    const rem = unit.mv - stepCost;
    const allowForcedStep = !unit.movedThisTurn && !unit.attacked && unit.mv >= 1;
    if (rem < -0.001 && !allowForcedStep) {
      // Out of AP for this step — keep the remaining moveQueue for next turn!
      break;
    }

    const clampedRem = Math.max(0, Number(rem.toFixed(2)));
    const survived = moveUnitStepToTile(next, unit, nx, ny, clampedRem);
    if (!survived) {
      unit.moveQueue = null;
      movedAny = true;
      break;
    }
    movedAny = true;
    walkedPath.push([unit.x, unit.y]);
    unit.moveQueue.shift();

    // If we stepped into a hidden enemy ambush, stop marching regardless of outcome.
    if (enemyOnHex) {
      unit.moveQueue = null;
      break;
    }

    // Re-check detection from the new hex: if the next planned hex now reveals an enemy, stop immediately.
    if (unit.moveQueue.length > 0) {
      const [peekX, peekY] = unit.moveQueue[0];
      const nextDetMap = computeDetection(next, unit.owner);
      const nextEnemy = next.units.find(
        (other) =>
          other.owner !== unit.owner &&
          other.carriedBy === null &&
          other.x === peekX &&
          other.y === peekY &&
          (nextDetMap.get(other.id)?.level ?? 0) >= 1
      );
      if (nextEnemy) {
        unit.moveQueue = null;
        next.log.push(`${model.name}: остановка — обнаружен враг (${peekX}, ${peekY})`);
        next.log = next.log.slice(-10);
        break;
      }
    }
  }

  if (unit.moveQueue && unit.moveQueue.length === 0) {
    unit.moveQueue = null;
  }
  if (walkedPath.length >= 2) {
    unit.lastMovePath = walkedPath;
  }
  return movedAny;
}

function runBasicAI(state: GameState, faction: number): void {
  const sp = state.stockpiles[faction];
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  if (ownedCities.length === 0) return;

  // 1. Economic asset opening via PropertyAssets (conservation-safe transfers)
  const depositSector = (t: HexTile): AssetSector =>
    t.deposit!.type === 'iron'
      ? 'iron'
      : t.deposit!.type === 'water'
        ? 'water'
        : t.deposit!.type === 'coal'
          ? 'coal'
          : t.deposit!.type === 'oil'
            ? 'oil'
            : t.deposit!.type === 'rare'
              ? 'rare'
              : 'uranium';

  const queueAiRoadPlan = (roadPlan?: ReturnType<typeof findAutoRoadPlan>) => {
    if (!roadPlan || roadPlan.neededTiles.length === 0) return;
    for (const roadTile of roadPlan.neededTiles) {
      if (roadTile.roadProject || roadTile.owner !== faction) continue;
      const pathIndex = roadPlan.pathTiles.findIndex((p) => p.x === roadTile.x && p.y === roadTile.y);
      const towardAsset = pathIndex > 0 ? roadPlan.pathTiles[pathIndex - 1] : null;
      const resolvedRoad = getRoadBuildSpec(1, 'steel');
      const roadRes = reserveProjectMaterialsInSectorCity(
        state,
        faction,
        resolvedRoad.cost,
        roadTile.x,
        roadTile.y,
        roadTile.regionCityId ?? undefined,
        false
      );
      if (!roadRes.ok) break;
      const roadCredits = resolvedRoad.cost.derived?.credits ?? 0;
      const roadRegionId = payBuilderWages(
        state,
        faction,
        roadTile.x,
        roadTile.y,
        roadCredits,
        roadRes.supplyCityId ?? roadTile.regionCityId ?? undefined,
        'road_wages'
      );
      roadTile.roadProject = {
        id: 'r-' + roadTile.x + '-' + roadTile.y + '-' + state.turn,
        faction,
        kind: 'road',
        targetRoad: 1,
        material: resolvedRoad.material,
        regionCityId: roadRegionId,
        supplyCityId: roadRes.supplyCityId ?? roadRegionId,
        turnsDone: 0,
        turnsTotal: resolvedRoad.buildTurns,
        materialsTotal: computeCostMaterialWeight(resolvedRoad.cost),
        materialsDelivered: 0,
        requiredMaterials: roadRes.requiredMaterials,
        reservedMaterials: roadRes.reservedMaterials,
        reservedByOwner: roadRes.reservedByOwner,
        ownerKey: 'state',
        deliveredMaterials: roadRes.deliveredMaterials,
        cost: resolvedRoad.cost,
        roadConnectTo: towardAsset ? [[towardAsset.x, towardAsset.y]] : undefined,
      };
    }
  };

  const hasSectorAtTile = (t: HexTile, sector: AssetSector): boolean => {
    const tk = hexKey(t.x, t.y);
    return state.assets.some((a) => a.hexId === tk && a.sector === sector && a.units > 0);
  };

  const getOwnerCityForTile = (t: HexTile): City | undefined =>
    ownedCities.find((c) => c.id === t.regionCityId) ?? ownedCities[0];

  const depositCandidates = state.tiles
    .filter((t) => t.owner === faction && t.deposit && t.deposit.reserves > 0 && !hasSectorAtTile(t, depositSector(t)))
    .map((t) => {
      const city = getOwnerCityForTile(t);
      const dist = city ? hexDistance(city.x, city.y, t.x, t.y, state.width) : 999;
      return { tile: t, city, dist };
    })
    .filter((c): c is { tile: HexTile; city: City; dist: number } => Boolean(c.city))
    .sort((a, b) => a.dist - b.dist);

  let openedResource = false;
  for (const cand of depositCandidates) {
    const res = openHexAssetForOwner(state, cand.city, cand.tile, depositSector(cand.tile), 'state');
    if (res.ok && !res.waitingForDelivery) {
      queueAiRoadPlan(res.roadPlan);
      reclaimTerritory(state);
      openedResource = true;
      break;
    }
    if (res.ok) {
      openedResource = true;
      break;
    }
  }
  if (!openedResource) {
    const forestCandidates = state.tiles
      .filter((t) => t.owner === faction && t.terrain === 2 && (t.forestTimber ?? 0) > 0 && !hasSectorAtTile(t, 'charcoal_kiln') && !hasSectorAtTile(t, 'wood_power'))
      .map((t) => {
        const city = getOwnerCityForTile(t);
        const dist = city ? hexDistance(city.x, city.y, t.x, t.y, state.width) : 999;
        return { tile: t, city, dist };
      })
      .filter((c): c is { tile: HexTile; city: City; dist: number } => Boolean(c.city))
      .sort((a, b) => a.dist - b.dist);
    for (const cand of forestCandidates) {
      if (shouldBlockNewCharcoalKilnOpen(state, cand.city)) continue;
      const res = openHexAssetForOwner(state, cand.city, cand.tile, 'charcoal_kiln', 'state');
      if (res.ok && !res.waitingForDelivery) {
        queueAiRoadPlan(res.roadPlan);
        reclaimTerritory(state);
        break;
      }
      if (res.ok) break;
    }
  }

  // 2. Maintain reserves for infantry/tank
  const latestModels = getLatestFactionModels(state, faction);
  const infModel = latestModels.find((m) => m.chassis === 'inf');
  const tankModel = latestModels.find((m) => m.chassis === 'tank');
  const reconModel = latestModels.find((m) => m.chassis === 'recon');

  const factionOrders = state.trainingQueue.filter((o) => o.faction === faction).length;
  if (infModel && factionOrders < 2) {
    const infReserve = state.reserves
      .filter((r) => r.faction === faction && r.modelId === infModel.id)
      .reduce((s, r) => s + r.amount, 0);
    const maxResPop = getMaxReservePopulation(state, faction);
    const curResPop = getTotalReservePopulation(state, faction);
    if (infReserve < infModel.step * 2 && curResPop + infModel.step <= maxResPop) {
      const stepCost = getModelStepsCost(infModel, 1);
      const workerPop = ensureCityClasses(ownedCities[0]).workers.pop;
      if (
        canAffordCost(state.stockpiles[faction], stepCost) &&
        ownedCities[0].pop - infModel.step >= 800 &&
        workerPop - infModel.step >= 200
      ) {
        if (applyProcurementCost(state, faction, stepCost, ownedCities[0].x, ownedCities[0].y, ownedCities[0].id)) {
          payBuilderWages(state, faction, ownedCities[0].x, ownedCities[0].y, stepCost.derived?.credits ?? 0, ownedCities[0].id, 'train_wages');
          applyCityPopDelta(ownedCities[0], -infModel.step, 'workers');
          state.trainingQueue.push({
            id: state.nextOrderId++,
            faction,
            modelId: infModel.id,
            amount: infModel.step,
            turnsLeft: getTrainingTurns(infModel),
            cost: stepCost,
            popReserved: infModel.step,
            cityId: ownedCities[0].id,
          });
        }
      }
    }
  }

  // 3. Ensure at least one HQ & recruit forces across available owned cities
  const maxAiUnits = Math.max(6, ownedCities.length * 4);
  const myUnits = state.units.filter((u) => u.owner === faction);
  const myHqs = myUnits.filter((u) => u.isHq);
  const availRecruitCity = ownedCities.find((c) => c.builtUnitTurn !== state.turn);
  if (myHqs.length === 0 && infModel && availRecruitCity) {
    tryRecruitUnitInternal(state, faction, availRecruitCity.id, infModel.id, 'inf', true);
  } else if (myUnits.length < maxAiUnits && availRecruitCity) {
    const want =
      myUnits.length % 4 === 3 && reconModel
        ? reconModel
        : myUnits.length % 4 === 0 && tankModel
          ? tankModel
          : infModel;
    if (want) {
      tryRecruitUnitInternal(state, faction, availRecruitCity.id, want.id, want.chassis, false);
    }
  }

  // 4. Auto-attach unattached units to HQ (max 6)
  syncHqInvariants(state);
  const hqsWithSlots = state.units.filter(
    (u) => u.owner === faction && u.isHq && u.attachedIds.length < HQ_MAX_ATTACHED
  );
  if (hqsWithSlots.length > 0) {
    for (const u of state.units) {
      if (u.owner !== faction || u.isHq || u.hqId !== null || u.carriedBy !== null) continue;
      const bestHq = hqsWithSlots
        .filter((h) => h.attachedIds.length < HQ_MAX_ATTACHED)
        .sort((a, b) => hexDistance(u.x, u.y, a.x, a.y, state.width) - hexDistance(u.x, u.y, b.x, b.y, state.width))[0];
      if (bestHq) {
        u.hqId = bestHq.id;
        bestHq.attachedIds.push(u.id);
      }
    }
  }

  // 5. Tactical movement & AP-aware attacks
  let detMap = computeDetection(state, faction);
  const getVisibleEnemies = () =>
    state.units.filter(
      (e) => e.owner !== faction && e.carriedBy === null && (detMap.get(e.id)?.level ?? 0) >= 1
    );
  const actorIds = state.units
    .filter((u) => u.owner === faction && !u.isHq && u.carriedBy === null && u.mv > 0)
    .map((u) => u.id);

  for (const uid of actorIds) {
    const unit = state.units.find((u) => u.id === uid);
    if (!unit || unit.mv <= 0) continue;
    const model = getUnitModel(state, unit);
    const visibleEnemies = getVisibleEnemies();
    const enemyCities = state.cities.filter((c) => c.owner !== faction);

    // Move toward closest enemy/objective if not in attack range
    const targetsInRange = visibleEnemies.filter(
      (e) => hexDistance(unit.x, unit.y, e.x, e.y, state.width) <= model.range
    );
    if (targetsInRange.length === 0 && (visibleEnemies.length > 0 || enemyCities.length > 0)) {
      const reach = computeUnitReach(state, unit, detMap);
      if (reach.size > 0) {
        const nearestEnemy = [...visibleEnemies].sort(
          (a, b) =>
            hexDistance(unit.x, unit.y, a.x, a.y, state.width) -
            hexDistance(unit.x, unit.y, b.x, b.y, state.width)
        )[0];
        const nearestCity = [...enemyCities].sort(
          (a, b) =>
            hexDistance(unit.x, unit.y, a.x, a.y, state.width) -
            hexDistance(unit.x, unit.y, b.x, b.y, state.width)
        )[0];
        const goalX = nearestEnemy?.x ?? nearestCity.x;
        const goalY = nearestEnemy?.y ?? nearestCity.y;
        let bestPos: [number, number, number] | null = null;
        let bestDist = hexDistance(unit.x, unit.y, goalX, goalY, state.width);
        for (const [k, rem] of reach.entries()) {
          const [rx, ry] = k.split(',').map(Number);
          const d = hexDistance(rx, ry, goalX, goalY, state.width);
          if (d < bestDist) {
            bestDist = d;
            bestPos = [rx, ry, rem];
          }
        }
        if (bestPos) {
          moveUnitStepToTile(state, unit, bestPos[0], bestPos[1], bestPos[2]);
          detMap = computeDetection(state, faction);
        }
      }
    }

    // Attack if AP and preview are favorable (pick weakest/best target in range)
    if (unit.mv > 0 && unit.ammo > 0 && unit.readiness >= 15) {
      const curTargets = getVisibleEnemies()
        .filter((e) => hexDistance(unit.x, unit.y, e.x, e.y, state.width) <= model.range)
        .sort((a, b) => {
          const ra = a.size / Math.max(1, getUnitModel(state, a).fullSize);
          const rb = b.size / Math.max(1, getUnitModel(state, b).fullSize);
          return ra - rb;
        });
      for (const target of curTargets) {
        const defSupply =
          !isRaiderOwner(target.owner) && !isNeutralMilitiaOwner(target.owner)
            ? computeFactionLogistics(state, target.owner)
            : undefined;
        const preview = computeCombatPreview(state, unit.id, target.id, faction, undefined, defSupply);
        const tModel = getUnitModel(state, target);
        const finishingWeak = target.size <= tModel.fullSize * 0.4;
        if (
          preview.canAttack &&
          (!preview.notEnoughAp || finishingWeak) &&
          preview.probableOutcome !== 'atk_retreat'
        ) {
          const tx = target.x;
          const ty = target.y;
          const fromTile = state.tiles[unit.y * state.width + unit.x];
          const toTile = state.tiles[ty * state.width + tx];
          const stepCost = fromTile && toTile ? getUnitStepCost(fromTile, toTile, state.roadEdges) : 1;
          const res = applyResolvedBattle(state, unit.id, target.id, false);
          detMap = computeDetection(state, faction);
          // Advance into cleared hex if melee and attacker still has AP
          if (
            res.attackerSurvived &&
            res.defenderCleared &&
            model.range === 1 &&
            unit.mv >= stepCost &&
            !state.units.some((u) => u.carriedBy === null && u.x === tx && u.y === ty)
          ) {
            moveUnitStepToTile(state, unit, tx, ty, Math.max(0, Number((unit.mv - stepCost).toFixed(2))));
            detMap = computeDetection(state, faction);
          }
          break;
        }
      }
    }
  }

  reclaimTerritory(state);
}

const ECONOMIC_ACTION_TYPES = new Set<GameAction['type']>([
  'CANCEL_HEX_PROJECT',
  'BUILD_ROAD',
  'BUILD_ROAD_PATH',
  'BUILD_CITY',
  'TOGGLE_PAUSE_CITY_BUILDING',
  'SET_CITY_BUILDING_RATE',
  'CANCEL_DEMOLISH_CITY_BUILDING',
  'CANCEL_CITY_PROJECT',
  'REFIT_UNIT',
  'RECRUIT_UNIT',
  'TRAIN_RESERVE',
  'CANCEL_TRAINING',
  'CRAFT_ARTISANAL_AMMO',
  'UPDATE_REGION_POLICY',
  'SUBSIDIZE_REGION',
  'MARKET_TRADE_RESOURCE',
  'CANCEL_CARGO_SHIPMENT',
  'OPEN_HEX_ASSET',
  'EXPAND_ASSET',
  'BUY_ASSET_SHARES',
  'SELL_ASSET_SHARES',
  'TOGGLE_PAUSE_ASSET',
  'TOGGLE_PAUSE_ASSET_CONSTRUCTION',
  'CANCEL_ASSET_CONSTRUCTION',
  'CLOSE_ASSET',
]);

function describeEconomicAction(action: GameAction): string {
  switch (action.type) {
    case 'CANCEL_HEX_PROJECT':
      return `Отмена проекта (${action.projectKind}) [${action.x},${action.y}]`;
    case 'BUILD_ROAD':
      return `Стройка дороги (ур. ${action.tier}) [${action.x},${action.y}]`;
    case 'BUILD_ROAD_PATH':
      return `Трасса дороги (${action.path.length} гекс., ур. ${action.tier})`;
    case 'BUILD_CITY':
      return `Городская стройка: ${CITY_BUILDING_DEFS[action.building]?.name ?? action.building}`;
    case 'CANCEL_CITY_PROJECT':
      return 'Отмена городской стройки';
    case 'REFIT_UNIT':
      return `Переоснащение юнита #${action.unitId}`;
    case 'RECRUIT_UNIT':
      return `Найм подразделения${action.asHq ? ' (штаб)' : ''}`;
    case 'TRAIN_RESERVE':
      return `Обучение резерва (×${action.amount})`;
    case 'CANCEL_TRAINING':
      return `Отмена обучения #${action.orderId}`;
    case 'CRAFT_ARTISANAL_AMMO':
      return `Кустарные патроны (×${action.amount})`;
    case 'UPDATE_REGION_POLICY':
      return `Политика региона (${action.cityId})`;
    case 'SUBSIDIZE_REGION':
      return `Субсидия региону (${action.amount} Кр)`;
    case 'MARKET_TRADE_RESOURCE':
      return action.direction === 'buy'
        ? `Рынок: покупка ${action.resource} (до ${action.amount})`
        : `Рынок: продажа ${action.resource} (до ${action.amount})`;
    case 'CANCEL_CARGO_SHIPMENT':
      return `Отмена грузового рейса #${action.shipmentId}`;
    case 'OPEN_HEX_ASSET':
      return `Открытие актива: ${action.sector} [${action.x},${action.y}]`;
    case 'EXPAND_ASSET':
      return `Расширение актива ${action.assetId} (+${action.units} ед.)`;
    case 'BUY_ASSET_SHARES':
      return `Выкуп доли актива ${action.assetId} (${fromCents(action.amountCents).toFixed(2)} Кр)`;
    case 'SELL_ASSET_SHARES':
      return `Продажа доли актива ${action.assetId} (${fromCents(action.amountCents).toFixed(2)} Кр)`;
    case 'TOGGLE_PAUSE_ASSET':
      return `Пауза актива ${action.assetId}`;
    case 'TOGGLE_PAUSE_ASSET_CONSTRUCTION':
      return `Пауза стройки ${action.constructionId}`;
    case 'CANCEL_ASSET_CONSTRUCTION':
      return `Отмена стройки ${action.constructionId}`;
    case 'CLOSE_ASSET':
      return `Закрытие актива ${action.assetId}`;
    default:
      return action.type;
  }
}

export function gameReducer(
  state: GameState,
  action: GameAction,
  godMode = false,
  onBeforeTurnLedgerReset?: (ledger: MoneyTransferRecord[], driftCents: number) => void
): GameState {
  if (action.type === 'CLEAR_DEBUG_LOG') {
    if (!state.debugLog) return state;
    return {
      ...state,
      debugLog: createEmptyDebugLog(),
    };
  }
  const track =
    state.phase === 'play' &&
    isDebugLogEnabled(state) &&
    ECONOMIC_ACTION_TYPES.has(action.type);
  if (!track) {
    return gameReducerCore(state, action, godMode, onBeforeTurnLedgerReset);
  }
  const faction = state.currentFaction;
  const walletsBefore = captureFactionWallets(state, faction);
  const stocksBefore = captureFactionPhysicalStocks(state, faction);
  const ownershipBefore = captureWorldCityOwnership(state);
  const ledgerStartIdx = state.lastTransferLedger?.length ?? 0;
  const next = gameReducerCore(state, action, godMode, onBeforeTurnLedgerReset);
  if (next === state) return state;
  recordActionEventIfChanged(
    next,
    faction,
    action.type,
    describeEconomicAction(action),
    walletsBefore,
    stocksBefore,
    ownershipBefore,
    ledgerStartIdx
  );
  return next;
}

function gameReducerCore(
  state: GameState,
  action: GameAction,
  godMode = false,
  onBeforeTurnLedgerReset?: (ledger: MoneyTransferRecord[], driftCents: number) => void
): GameState {
  if (
    action.type !== 'UPDATE_CONFIG' &&
    action.type !== 'RANDOMIZE_SEED' &&
    action.type !== 'START_GAME' &&
    action.type !== 'RESET_TO_SETUP' &&
    action.type !== 'CLEAR_BATTLE_REPORT' &&
    action.type !== 'CLEAR_DEBUG_LOG' &&
    (state.phase !== 'play' || state.winner !== null)
  ) {
    return state;
  }
  switch (action.type) {
    case 'UPDATE_CONFIG': {
      const nextConfig = { ...state.config, ...action.patch };
      return createSetupState(nextConfig);
    }
    case 'RANDOMIZE_SEED': {
      return createSetupState({
        ...state.config,
        seed: Math.floor(Math.random() * 1_000_000_000),
      });
    }
    case 'START_GAME': {
      return startGameState(state);
    }
    case 'RESET_TO_SETUP': {
      return createSetupState(state.config);
    }
    case 'CANCEL_HEX_PROJECT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile) return state;
      if (action.projectKind === 'building') {
        const idx = action.projectId
          ? tile.buildingProjects.findIndex(
              (p) => p.id === action.projectId && p.faction === faction && !p.fundedByPool
            )
          : tile.buildingProjects.findIndex((p) => p.faction === faction && !p.fundedByPool);
        if (idx >= 0) {
          const proj = tile.buildingProjects[idx];
          refundProjectWithWages(
            next,
            faction,
            proj.cost,
            proj.turnsDone,
            proj.turnsTotal,
            tile.x,
            tile.y,
            proj.supplyCityId ?? proj.regionCityId ?? tile.regionCityId ?? undefined,
            { projectId: proj.id, reservedMaterials: proj.reservedMaterials, reservedByOwner: proj.reservedByOwner, ownerKey: proj.ownerKey }
          );
          tile.buildingProjects.splice(idx, 1);
          next.log.push(`Стройка объекта отменена (${tile.x}, ${tile.y})`);
        }
      } else if (
        action.projectKind === 'road' &&
        tile.roadProject?.faction === faction &&
        !tile.roadProject.fundedByPool
      ) {
        const rp = tile.roadProject;
        refundProjectWithWages(
          next,
          faction,
          rp.cost,
          rp.turnsDone,
          rp.turnsTotal,
          tile.x,
          tile.y,
          rp.supplyCityId ?? rp.regionCityId ?? tile.regionCityId ?? undefined,
          { projectId: rp.id, reservedMaterials: rp.reservedMaterials, reservedByOwner: rp.reservedByOwner, ownerKey: rp.ownerKey }
        );
        tile.roadProject = null;
        next.log.push(`Прокладка дороги отменена (${tile.x}, ${tile.y})`);
      }
      next.log = next.log.slice(-10);
      return next;
    }
    case 'BUILD_ROAD': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile) return state;
      const prefMat: BuildMaterial = action.material ?? 'steel';
      const check = validateBuildRoad(next, tile, action.tier, faction, false, prefMat);
      if (!check.ok) return state;
      if (tile.roadProject && !tile.roadProject.fundedByPool) {
        refundProjectWithWages(
          next,
          faction,
          tile.roadProject.cost,
          tile.roadProject.turnsDone,
          tile.roadProject.turnsTotal,
          tile.x,
          tile.y,
          tile.roadProject.supplyCityId ?? tile.roadProject.regionCityId ?? tile.regionCityId ?? undefined,
          { projectId: tile.roadProject.id, reservedMaterials: tile.roadProject.reservedMaterials, reservedByOwner: tile.roadProject.reservedByOwner, ownerKey: tile.roadProject.ownerKey }
        );
      }
      const roadRegionCity = findRegionCityForTile(next, faction, tile.x, tile.y, tile.regionCityId ?? undefined);
      const resolved = resolveRoadMaterial(
        next.stockpiles[faction],
        action.tier,
        prefMat,
        getPrivateStockpile(next, faction),
        isAutoProcureEnabled(next, faction),
        getBuilderWageMultiplier(roadRegionCity)
      );
      const meta = ROAD_META[action.tier];
      const rRes = reserveProjectMaterialsInSectorCity(
        next,
        faction,
        resolved.cost,
        tile.x,
        tile.y,
        tile.regionCityId ?? undefined,
        false
      );
      if (!rRes.ok) return state;
      const roadCredits = resolved.cost.derived?.credits ?? 0;
      const rRegionId = payBuilderWages(
        next,
        faction,
        tile.x,
        tile.y,
        roadCredits,
        rRes.supplyCityId ?? tile.regionCityId ?? undefined,
        'road_wages'
      );
      tile.roadProject = {
        id: `r-${tile.x}-${tile.y}-${next.turn}`,
        faction,
        kind: 'road',
        targetRoad: action.tier,
        material: resolved.material,
        regionCityId: rRegionId,
        supplyCityId: rRes.supplyCityId ?? rRegionId,
        turnsDone: 0,
        turnsTotal: resolved.buildTurns,
        materialsTotal: computeCostMaterialWeight(resolved.cost),
        materialsDelivered: 0,
        requiredMaterials: rRes.requiredMaterials,
        reservedMaterials: rRes.reservedMaterials,
        reservedByOwner: rRes.reservedByOwner,
        ownerKey: 'state',
        deliveredMaterials: rRes.deliveredMaterials,
        cost: resolved.cost,
        roadConnectTo: action.connectTo,
      };
      const wageNote = roadCredits > 0 ? ` · з/п жителям +${roadCredits}` : '';
      next.log.push(`Заложена ${meta.name} (${tile.x}, ${tile.y}) · ${resolved.buildTurns} ход.${wageNote}`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'BUILD_ROAD_PATH': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const meta = ROAD_META[action.tier];
      const prefMat: BuildMaterial = action.material ?? 'steel';
      let queuedCount = 0;
      let totalRoadCredits = 0;
      const getPlannedEdgeTier = (a: HexTile, b: HexTile): number => {
        let best = 0;
        if (a.roadProject?.roadConnectTo?.some(([px, py]) => px === b.x && py === b.y)) {
          best = Math.max(best, a.roadProject.targetRoad ?? 0);
        }
        if (b.roadProject?.roadConnectTo?.some(([px, py]) => px === a.x && py === a.y)) {
          best = Math.max(best, b.roadProject.targetRoad ?? 0);
        }
        return best;
      };
      for (let i = 1; i < action.path.length; i++) {
        const [px, py] = action.path[i - 1];
        const [rx, ry] = action.path[i];
        const prevTile = next.tiles[py * next.width + px];
        const tile = next.tiles[ry * next.width + rx];
        if (!prevTile || !tile) break;
        if (getRoadEdgeTier(next.roadEdges, px, py, rx, ry) >= action.tier) continue;
        if (getPlannedEdgeTier(prevTile, tile) >= action.tier) continue;
        if (TERRAIN_MOVE_COST[tile.terrain] > 9 || TERRAIN_MOVE_COST[prevTile.terrain] > 9) break;
        if (tile.owner !== faction || prevTile.owner !== faction) break;
        if (!canClaimOrControl(tile, faction, next)) break;
        const hostTile = !tile.roadProject?.fundedByPool
          ? tile
          : !prevTile.roadProject?.fundedByPool
            ? prevTile
            : null;
        if (!hostTile) continue;
        const otherTile = hostTile === tile ? prevTile : tile;
        const roadRegionCity = findRegionCityForTile(next, faction, hostTile.x, hostTile.y, hostTile.regionCityId ?? undefined);
        const resolved = resolveRoadMaterial(
          next.stockpiles[faction],
          action.tier,
          prefMat,
          getPrivateStockpile(next, faction),
          isAutoProcureEnabled(next, faction),
          getBuilderWageMultiplier(roadRegionCity)
        );
        ensureStateMoneyCents(next);
        if (getWalletBalanceCents(next, { kind: 'state', faction }) < toCents(resolved.cost.derived?.credits ?? 0)) {
          break;
        }
        if (hostTile.roadProject && !hostTile.roadProject.fundedByPool && (hostTile.roadProject.targetRoad ?? 0) < action.tier) {
          refundProjectWithWages(
            next,
            faction,
            hostTile.roadProject.cost,
            hostTile.roadProject.turnsDone,
            hostTile.roadProject.turnsTotal,
            hostTile.x,
            hostTile.y,
            hostTile.roadProject.supplyCityId ?? hostTile.roadProject.regionCityId ?? hostTile.regionCityId ?? undefined,
            { projectId: hostTile.roadProject.id, reservedMaterials: hostTile.roadProject.reservedMaterials, reservedByOwner: hostTile.roadProject.reservedByOwner, ownerKey: hostTile.roadProject.ownerKey }
          );
          hostTile.roadProject = null;
        }
        const rRes = reserveProjectMaterialsInSectorCity(
          next,
          faction,
          resolved.cost,
          hostTile.x,
          hostTile.y,
          hostTile.regionCityId ?? undefined,
          false
        );
        if (!rRes.ok) break;
        const roadCredits = resolved.cost.derived?.credits ?? 0;
        const rRegionId = payBuilderWages(
          next,
          faction,
          hostTile.x,
          hostTile.y,
          roadCredits,
          rRes.supplyCityId ?? hostTile.regionCityId ?? undefined,
          'road_wages'
        );
        if (hostTile.roadProject && !hostTile.roadProject.fundedByPool && (hostTile.roadProject.targetRoad ?? 0) >= action.tier) {
          // Merge additional paid connecting edge into existing project on this tile
          if (!hostTile.roadProject.roadConnectTo) hostTile.roadProject.roadConnectTo = [];
          if (!hostTile.roadProject.roadConnectTo.some(([cx, cy]) => cx === otherTile.x && cy === otherTile.y)) {
            hostTile.roadProject.roadConnectTo.push([otherTile.x, otherTile.y]);
          }
          hostTile.roadProject.cost = addResourceCosts(hostTile.roadProject.cost, resolved.cost);
          hostTile.roadProject.materialsTotal += computeCostMaterialWeight(resolved.cost);
          hostTile.roadProject.turnsDone = 0;
          if (!hostTile.roadProject.requiredMaterials) hostTile.roadProject.requiredMaterials = {};
          if (!hostTile.roadProject.reservedMaterials) hostTile.roadProject.reservedMaterials = {};
          for (const [mk, mv] of Object.entries(rRes.requiredMaterials) as [PhysicalResourceKey, number][]) {
            hostTile.roadProject.requiredMaterials[mk] = Number(((hostTile.roadProject.requiredMaterials[mk] ?? 0) + mv).toFixed(2));
          }
          for (const [mk, mv] of Object.entries(rRes.reservedMaterials) as [PhysicalResourceKey, number][]) {
            hostTile.roadProject.reservedMaterials[mk] = Number(((hostTile.roadProject.reservedMaterials[mk] ?? 0) + mv).toFixed(2));
          }
          if (!hostTile.roadProject.reservedByOwner) hostTile.roadProject.reservedByOwner = {};
          for (const [mk, byOwner] of Object.entries(rRes.reservedByOwner) as Array<[PhysicalResourceKey, Partial<Record<OwnerKey, number>>]>) {
            const dst = hostTile.roadProject.reservedByOwner[mk] ?? (hostTile.roadProject.reservedByOwner[mk] = {});
            for (const [okey, qty] of Object.entries(byOwner ?? {}) as Array<[OwnerKey, number]>) {
              dst[okey] = Number(((dst[okey] ?? 0) + (qty ?? 0)).toFixed(2));
            }
          }
          hostTile.roadProject.materialsDelivered = Object.values(hostTile.roadProject.deliveredMaterials ?? {}).reduce(
            (s, v) => s + (v ?? 0),
            0
          );
        } else {
          hostTile.roadProject = {
            id: `r-${hostTile.x}-${hostTile.y}-${next.turn}`,
            faction,
            kind: 'road',
            targetRoad: action.tier,
            material: resolved.material,
            regionCityId: rRegionId,
            supplyCityId: rRes.supplyCityId ?? rRegionId,
            turnsDone: 0,
            turnsTotal: resolved.buildTurns,
            materialsTotal: computeCostMaterialWeight(resolved.cost),
            materialsDelivered: 0,
            requiredMaterials: rRes.requiredMaterials,
            reservedMaterials: rRes.reservedMaterials,
            reservedByOwner: rRes.reservedByOwner,
            ownerKey: 'state',
            deliveredMaterials: rRes.deliveredMaterials,
            cost: resolved.cost,
            roadConnectTo: [[otherTile.x, otherTile.y]],
          };
        }
        totalRoadCredits += roadCredits;
        queuedCount++;
      }
      if (queuedCount === 0) return state;
      const wageNote = totalRoadCredits > 0 ? ` · з/п жителям +${totalRoadCredits}` : '';
      next.log.push(`Заложена ${meta.name}: ${queuedCount} уч. (${meta.buildTurns} ход.)${wageNote}`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'BUILD_CITY': {
      // Legacy city construction disabled; all construction goes through PropertyAsset actions.
      return state;
    }
    case 'TOGGLE_PAUSE_CITY_BUILDING': {
      const next = structuredClone(state);
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== next.currentFaction) return state;
      const total = city.buildings[action.building] ?? 0;
      if (total <= 0) return state;
      if (!city.pausedBuildings) city.pausedBuildings = {};
      if (!city.buildingRates) city.buildingRates = {};
      const curPaused = city.pausedBuildings[action.building] ?? 0;
      const nextPaused = Math.max(0, Math.min(total, curPaused + action.delta));
      city.pausedBuildings[action.building] = nextPaused;
      if (nextPaused < total && (city.buildingRates[action.building] ?? 100) <= 0) {
        city.buildingRates[action.building] = 100;
      }
      return next;
    }
    case 'SET_CITY_BUILDING_RATE': {
      const next = structuredClone(state);
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== next.currentFaction) return state;
      const total = city.buildings[action.building] ?? 0;
      if (total <= 0) return state;
      if (!city.pausedBuildings) city.pausedBuildings = {};
      if (!city.buildingRates) city.buildingRates = {};
      const curPaused = Math.min(total, city.pausedBuildings[action.building] ?? 0);
      if (total === 1) {
        if (curPaused >= 1 && action.delta > 0) {
          city.pausedBuildings[action.building] = 0;
          city.buildingRates[action.building] = 10;
        } else if (curPaused === 0) {
          const curPct = city.buildingRates[action.building] ?? 100;
          const nextPct = Math.max(0, Math.min(100, curPct + action.delta));
          if (nextPct <= 0) {
            city.pausedBuildings[action.building] = 1;
            city.buildingRates[action.building] = 0;
          } else {
            city.buildingRates[action.building] = nextPct;
          }
        }
      } else {
        const curPct = city.buildingRates[action.building] ?? 100;
        const nextPct = Math.max(10, Math.min(100, curPct + action.delta));
        city.buildingRates[action.building] = nextPct;
      }
      return next;
    }
    case 'CANCEL_DEMOLISH_CITY_BUILDING': {
      const next = structuredClone(state);
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== next.currentFaction) return state;
      const pending = city.pendingDemolishes?.[action.building] ?? 0;
      if (pending <= 0) return state;
      city.pendingDemolishes![action.building] = pending - 1;
      next.log.push(
        `${city.name}: снос «${CITY_BUILDING_DEFS[action.building].name}» отменён`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'CANCEL_CITY_PROJECT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== faction || !city.construction || city.construction.fundedByPrivate) {
        return state;
      }
      refundProjectWithWages(
        next,
        faction,
        city.construction.cost,
        city.construction.turnsDone,
        city.construction.turnsTotal,
        city.x,
        city.y,
        city.construction.supplyCityId ?? city.id,
        {
          projectId: city.construction.id,
          reservedMaterials: city.construction.reservedMaterials,
          reservedByOwner: city.construction.reservedByOwner,
          ownerKey: city.construction.ownerKey,
        }
      );
      city.construction = null;
      next.log.push(`${city.name}: строительство отменено`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'DESIGN_MODEL': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const model = designNewModel(next, faction, {
        chassis: action.chassis,
        name: action.name,
        weaponTier: action.weaponTier,
        armorTier: action.armorTier,
        mobilityTier: action.mobilityTier,
      });
      next.log.push(`Спроектирована модель «${model.name}»`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'REDESIGN_MODEL': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const model = redesignExistingModel(next, faction, action.modelId, {
        name: action.name,
        weaponTier: action.weaponTier,
        armorTier: action.armorTier,
        mobilityTier: action.mobilityTier,
      });
      if (!model) return state;
      next.log.push(`Модификация модели: «${model.name}» (вер. ${model.designVersion})`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'REFIT_UNIT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const unit = next.units.find((u) => u.id === action.unitId && u.owner === faction);
      if (!unit || unit.carriedBy !== null || unit.attacked) return state;
      const inOwnCity = next.cities.some(
        (c) => c.x === unit.x && c.y === unit.y && c.owner === faction
      );
      if (!inOwnCity) return state;
      const newModel = next.models.find(
        (m) => m.id === action.newModelId && m.faction === faction && m.chassis === unit.type
      );
      if (!newModel || unit.modelId === newModel.id) return state;

      const oldModel = getUnitModel(next, unit);
      const refitCost = getRefitCost(oldModel, newModel, unit.size);
      const city = next.cities.find((c) => c.x === unit.x && c.y === unit.y && c.owner === faction);
      const proc = applyProcurementCost(next, faction, refitCost, unit.x, unit.y, city?.id);
      if (!proc) return state;
      // Refit credits pay the local mechanics and production workforce.
      payBuilderWages(next, faction, unit.x, unit.y, refitCost.derived?.credits ?? 0, city?.id, 'refit_wages');

      unit.modelId = newModel.id;
      unit.readiness = Math.max(10, Number((unit.readiness - READINESS_CFG.refitPenalty).toFixed(1)));
      unit.mv = Math.min(unit.mv, getUnitMaxAp(unit, newModel));
      next.log.push(
        `${oldModel.name} переоснащён на «${newModel.name}» (−${READINESS_CFG.refitPenalty} боегот.)`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'RECRUIT_UNIT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const res = tryRecruitUnitInternal(
        next,
        faction,
        action.cityId,
        action.modelId,
        action.unitType,
        Boolean(action.asHq)
      );
      if (!res.ok) {
        if (res.reason) {
          next.log.push(`Набор невозможен: ${res.reason}`);
          next.log = next.log.slice(-10);
          return next;
        }
        return state;
      }
      reclaimTerritory(next);
      return next;
    }
    case 'TRAIN_RESERVE': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const model = next.models.find((m) => m.id === action.modelId && m.faction === faction);
      if (!model) return state;
      const amount = Math.round(action.amount);
      if (amount < model.step || amount % model.step !== 0) return state;

      const addPop = getPopulationForSize(model, amount);
      const maxResPop = getMaxReservePopulation(next, faction);
      const curResPop = getTotalReservePopulation(next, faction);
      if (curResPop + addPop > maxResPop) {
        next.log.push(`Превышен лимит резервов (${curResPop + addPop} > ${maxResPop} чел.)`);
        next.log = next.log.slice(-10);
        return next;
      }

      const getFreeWorkers = (c: City) =>
        Math.min(Math.max(0, c.pop - 500), Math.max(0, ensureCityClasses(c).workers.pop - 200));
      const ownedCities = next.cities
        .filter((c) => c.owner === faction)
        .sort((a, b) => getFreeWorkers(b) - getFreeWorkers(a));
      const availPop = ownedCities.reduce((s, c) => s + getFreeWorkers(c), 0);
      if (availPop < addPop) {
        next.log.push(`Недостаточно свободных рабочих (${availPop} < ${addPop})`);
        next.log = next.log.slice(-10);
        return next;
      }

      const steps = amount / model.step;
      const cost = getModelStepsCost(model, steps);
      const hostCity = ownedCities[0];
      const proc = applyProcurementCost(
        next,
        faction,
        cost,
        hostCity?.x ?? 0,
        hostCity?.y ?? 0,
        hostCity?.id
      );
      if (!proc) return state;
      // Training credits pay instructors and other local training staff.
      payBuilderWages(next, faction, hostCity?.x ?? 0, hostCity?.y ?? 0, cost.derived?.credits ?? 0, hostCity?.id, 'train_wages');

      let leftPop = addPop;
      const popSources: Array<{ cityId: string; amount: number }> = [];
      for (const c of ownedCities) {
        if (leftPop <= 0) break;
        const take = Math.min(leftPop, getFreeWorkers(c));
        if (take > 0) {
          applyCityPopDelta(c, -take, 'workers');
          popSources.push({ cityId: c.id, amount: take });
          leftPop -= take;
        }
      }

      const turnsLeft = getTrainingTurns(model);
      next.trainingQueue.push({
        id: next.nextOrderId++,
        faction,
        modelId: model.id,
        amount,
        turnsLeft,
        cost,
        popReserved: addPop,
        popSources,
        cityId: hostCity?.id,
      });
      next.log.push(
        `Обучение резерва: ${model.name} (+${amount}, ${turnsLeft} ход., −${addPop} чел.)`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'CANCEL_TRAINING': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const idx = next.trainingQueue.findIndex(
        (o) => o.id === action.orderId && o.faction === faction
      );
      if (idx < 0) return state;
      const order = next.trainingQueue[idx];
      const halfCost = getHalfResourceCost(order.cost);
      const targetCity =
        (order.cityId ? next.cities.find((c) => c.id === order.cityId && c.owner === faction) : undefined) ??
        next.cities.find((c) => c.owner === faction && c.isCapital) ??
        next.cities.find((c) => c.owner === faction);
      // Refund half of the material cost into local sector warehouse
      if (targetCity) {
        ensureCityStocks(targetCity);
        const matMap = extractPhysicalCostMap(halfCost);
        for (const r of PHYSICAL_RESOURCE_KEYS) {
          const amt = matMap[r] ?? 0;
          if (amt > 0.01) {
            addResourceToCityWarehouse(next, targetCity, 'state', r, toStockUnits(amt), true);
          }
        }
      }
      const wageCity = order.cityId
        ? next.cities.find((c) => c.id === order.cityId && c.owner === faction)
        : undefined;
      const creditRefundTarget = halfCost.derived?.credits ?? 0;
      if (creditRefundTarget > 0 && wageCity) {
        ensureStateMoneyCents(next);
        next.lastTransferLedger ??= [];
        const totalRefund = toCents(creditRefundTarget);
        const { workersCents, specialistsCents } = splitBuilderWageCents(totalRefund);
        refundBuilderWages(
          next,
          wageCity,
          { kind: 'state', faction },
          { paidCents: totalRefund, workersPaidCents: workersCents, specialistsPaidCents: specialistsCents },
          'train_cancel_refund',
          { ledger: next.lastTransferLedger }
        );
      }
      if (order.popSources && order.popSources.length > 0) {
        let refundedPop = 0;
        for (const src of order.popSources) {
          const amt = Math.max(0, Math.floor(src.amount));
          if (amt <= 0) continue;
          const srcCity = next.cities.find((c) => c.id === src.cityId);
          const recipientCity =
            srcCity && srcCity.owner === faction ? srcCity : targetCity;
          if (recipientCity) {
            applyCityPopDelta(recipientCity, amt, 'workers');
          }
          refundedPop += amt;
        }
        const remainder = Math.max(0, order.popReserved - refundedPop);
        if (remainder > 0 && targetCity) {
          applyCityPopDelta(targetCity, remainder, 'workers');
        }
      } else if (targetCity) {
        applyCityPopDelta(targetCity, order.popReserved, 'workers');
      }
      next.trainingQueue.splice(idx, 1);
      syncFactionStockpilesFromCities(next, faction);
      next.log.push(`Заказ резерва отменён (возврат 50% ресурсов и ${order.popReserved} чел.)`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'CRAFT_ARTISANAL_AMMO': {
      if (state.phase !== 'play' || state.winner !== null) return state;
      const amount = action.amount;
      if (
        !Number.isInteger(amount) ||
        amount < ARTISANAL_AMMO_STEP ||
        amount % ARTISANAL_AMMO_STEP !== 0
      ) {
        return state;
      }
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const ownedCities = next.cities
        .filter((c) => c.owner === faction)
        .sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.pop - a.pop);
      const targetCity = ownedCities[0];
      if (!targetCity) return state;

      const steelNeed = amount * ARTISANAL_AMMO_STEEL_PER_UNIT;
      const creditCost = (amount / ARTISANAL_AMMO_STEP) * ARTISANAL_AMMO_CREDITS_PER_10;
      const cost = { derived: { steel: steelNeed, credits: creditCost } };

      const proc = applyProcurementCost(
        next,
        faction,
        cost,
        targetCity.x,
        targetCity.y,
        targetCity.id
      );
      if (!proc) return state;

      payBuilderWages(
        next,
        faction,
        targetCity.x,
        targetCity.y,
        creditCost,
        targetCity.id,
        'artisanal_ammo_wages'
      );

      addResourceToCityWarehouse(next, targetCity, 'state', 'ammo', toStockUnits(amount), true);
      syncFactionStockpilesFromCities(next, faction);
      next.log.push(
        `Кустарное производство: +${amount} Боепр (−${steelNeed} Стали, ${creditCost} Кред → зарплата ${targetCity.name})`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'MERGE_UNITS': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const from = next.units.find((u) => u.id === action.fromId && u.owner === faction);
      const to = next.units.find((u) => u.id === action.toId && u.owner === faction);
      if (
        !from ||
        !to ||
        from.id === to.id ||
        from.isHq ||
        from.modelId !== to.modelId ||
        from.carriedBy !== null ||
        to.carriedBy !== null ||
        from.cargoUnitId !== null ||
        from.attacked ||
        from.mv <= 0.001 ||
        hexDistance(from.x, from.y, to.x, to.y, next.width) > 1
      ) {
        return state;
      }
      const model = getUnitModel(next, to);
      const space = Math.max(0, model.fullSize - to.size);
      const transfer = Math.min(from.size, space);
      if (transfer <= 0) return state;

      const oldToSize = to.size;
      const newToSize = oldToSize + transfer;
      const wAvg = (a: number, b: number) =>
        Number(((a * oldToSize + b * transfer) / Math.max(1, newToSize)).toFixed(1));

      to.size = newToSize;
      to.experience = wAvg(to.experience, from.experience);
      to.morale = wAvg(to.morale, from.morale);
      to.readiness = wAvg(to.readiness, from.readiness);

      const takeFrac = transfer / Math.max(1, from.size);
      const capTo = model.supplyCapacity * (to.size / Math.max(1, model.fullSize));
      const movedFuel = Math.min(Math.max(0, capTo - to.fuel), from.fuel * takeFrac);
      const movedAmmo = Math.min(Math.max(0, capTo - to.ammo), from.ammo * takeFrac);
      const movedFood = Math.min(Math.max(0, capTo - to.food), from.food * takeFrac);
      to.fuel = Number((to.fuel + movedFuel).toFixed(2));
      to.ammo = Number((to.ammo + movedAmmo).toFixed(2));
      to.food = Number((to.food + movedFood).toFixed(2));

      from.size -= transfer;
      from.fuel = Math.max(0, Number((from.fuel - movedFuel).toFixed(2)));
      from.ammo = Math.max(0, Number((from.ammo - movedAmmo).toFixed(2)));
      from.food = Math.max(0, Number((from.food - movedFood).toFixed(2)));
      from.mv = Math.max(0, Number((from.mv - 1).toFixed(2)));

      if (from.size < model.step) {
        if (from.size > 0) {
          addToReserve(next, faction, model.id, from.size);
        }
        handleRemovedUnits(next, new Set([from.id]));
      }
      next.log.push(`Слияние отрядов ${model.name}: +${transfer} в отряд #${to.id}`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'ATTACH_UNIT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const unit = next.units.find((u) => u.id === action.unitId && u.owner === faction);
      const hq = next.units.find((h) => h.id === action.hqId && h.owner === faction && h.isHq);
      if (!unit || !hq || unit.isHq || unit.carriedBy !== null) return state;
      if (hexDistance(unit.x, unit.y, hq.x, hq.y, next.width) > 6) {
        next.log.push('Отряд слишком далеко от штаба (макс. 6 гексов)');
        next.log = next.log.slice(-10);
        return next;
      }

      syncHqInvariants(next);
      if (unit.hqId === hq.id) return state;
      if (hq.attachedIds.length >= HQ_MAX_ATTACHED) {
        next.log.push(`Штаб переполнен (${hq.attachedIds.length}/${HQ_MAX_ATTACHED})`);
        next.log = next.log.slice(-10);
        return next;
      }

      unit.hqId = hq.id;
      syncHqInvariants(next);
      next.log.push(
        `${getUnitModel(next, unit).name} привязан к штабу (${hq.attachedIds.length}/${HQ_MAX_ATTACHED})`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'DETACH_UNIT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const unit = next.units.find((u) => u.id === action.unitId && u.owner === faction);
      if (!unit || unit.hqId === null) return state;
      unit.hqId = null;
      syncHqInvariants(next);
      next.log.push(`${getUnitModel(next, unit).name} откреплён от штаба`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'MOVE_UNIT': {
      const next = structuredClone(state);
      const unit = next.units.find((u) => u.id === action.unitId);
      if (!unit || unit.owner !== next.currentFaction || unit.carriedBy !== null) return state;
      const targetTile = next.tiles[action.y * next.width + action.x];
      if (!targetTile) return state;
      const detMap = computeDetection(next, unit.owner);

      const useAppend = Boolean(action.append && unit.moveQueue && unit.moveQueue.length > 0);
      const startPt: [number, number] = useAppend
        ? unit.moveQueue![unit.moveQueue!.length - 1]
        : [unit.x, unit.y];
      if (startPt[0] === action.x && startPt[1] === action.y) {
        if (!useAppend && unit.moveQueue && unit.moveQueue.length > 0) {
          unit.moveQueue = null;
          return next;
        }
        return state;
      }

      const path = findUnitPathFrom(
        next,
        unit,
        startPt[0],
        startPt[1],
        action.x,
        action.y,
        detMap,
        true
      );
      if (!path || path.length < 2) return state;

      if (useAppend) {
        unit.moveQueue = [...unit.moveQueue!, ...path.slice(1)];
      } else {
        unit.moveQueue = path.slice(1);
      }
      advanceUnitMoveQueue(next, unit);
      return next;
    }
    case 'CLEAR_UNIT_ORDER': {
      const next = structuredClone(state);
      const unit = next.units.find((u) => u.id === action.unitId);
      if (!unit || unit.owner !== next.currentFaction || !unit.moveQueue) return state;
      unit.moveQueue = null;
      return next;
    }
    case 'ATTACK_UNIT': {
      const next = structuredClone(state);
      const atk = next.units.find((u) => u.id === action.attackerId);
      const def = next.units.find((u) => u.id === action.defenderId);
      if (
        !atk ||
        !def ||
        atk.owner !== next.currentFaction ||
        atk.owner === def.owner ||
        atk.carriedBy !== null ||
        def.carriedBy !== null ||
        atk.mv <= 0.001 ||
        atk.ammo <= 0.01 ||
        atk.readiness < 15
      ) {
        return state;
      }
      const atkModel = getUnitModel(next, atk);
      if (hexDistance(atk.x, atk.y, def.x, def.y, next.width) > atkModel.range) return state;
      const detMap = computeDetection(next, atk.owner);
      if ((detMap.get(def.id)?.level ?? 0) < 1) return state;

      atk.moveQueue = null;
      applyResolvedBattle(next, atk.id, def.id, false);
      reclaimTerritory(next);
      return next;
    }
    case 'GROUP_MOVE': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const uniqueIds = Array.from(new Set(action.unitIds));
      const candidates = uniqueIds
        .map((id) => next.units.find((u) => u.id === id))
        .filter((u): u is Unit => Boolean(u && u.owner === faction && u.carriedBy === null))
        .sort(
          (a, b) =>
            hexDistance(a.x, a.y, action.x, action.y, next.width) - hexDistance(b.x, b.y, action.x, action.y, next.width)
        );
      if (candidates.length === 0) return state;

      const detMap = computeDetection(next, faction);
      let changedAny = false;

      for (const orig of candidates) {
        const unit = next.units.find((u) => u.id === orig.id);
        if (!unit || unit.carriedBy !== null) continue;
        const useAppend = Boolean(action.append && unit.moveQueue && unit.moveQueue.length > 0);
        const startPt: [number, number] = useAppend
          ? unit.moveQueue![unit.moveQueue!.length - 1]
          : [unit.x, unit.y];
        if (startPt[0] === action.x && startPt[1] === action.y) continue;
        const path = findUnitPathFrom(
          next,
          unit,
          startPt[0],
          startPt[1],
          action.x,
          action.y,
          detMap,
          true
        );
        if (!path || path.length < 2) continue;
        unit.moveQueue = useAppend
          ? [...unit.moveQueue!, ...path.slice(1)]
          : path.slice(1);
        advanceUnitMoveQueue(next, unit);
        changedAny = true;
      }
      return changedAny ? next : state;
    }
    case 'GROUP_ATTACK': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const def = next.units.find((u) => u.id === action.defenderId && u.carriedBy === null);
      if (!def || def.owner === faction) return state;
      const detMap = computeDetection(next, faction);
      if ((detMap.get(def.id)?.level ?? 0) < 1) return state;

      const uniqueIds = Array.from(new Set(action.unitIds));
      let attackedAny = false;
      for (const atkId of uniqueIds) {
        const liveDef = next.units.find((u) => u.id === action.defenderId && u.carriedBy === null);
        if (!liveDef) break;
        const atk = next.units.find((u) => u.id === atkId);
        if (
          !atk ||
          atk.owner !== faction ||
          atk.carriedBy !== null ||
          atk.mv <= 0.001 ||
          atk.ammo <= 0.01 ||
          atk.readiness < 15
        ) {
          continue;
        }
        const atkModel = getUnitModel(next, atk);
        if (hexDistance(atk.x, atk.y, liveDef.x, liveDef.y, next.width) > atkModel.range) continue;
        atk.moveQueue = null;
        applyResolvedBattle(next, atk.id, liveDef.id, false);
        attackedAny = true;
      }
      if (!attackedAny) return state;
      reclaimTerritory(next);
      return next;
    }
    case 'CLEAR_BATTLE_REPORT': {
      return { ...state, lastBattleReport: null };
    }
    case 'UPDATE_REGION_POLICY': {
      const next = structuredClone(state);
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== next.currentFaction) return state;
      ensureCityWageRates(city);
      const { publicWage: _ignoredLegacyWage, ...policyPatch } = action.patch;
      void _ignoredLegacyWage;
      if (policyPatch.subsidyPerTurn !== undefined) {
        if (!Number.isFinite(policyPatch.subsidyPerTurn)) return state;
        policyPatch.subsidyPerTurn = Math.max(0, Math.min(100, Math.round(policyPatch.subsidyPerTurn)));
      }
      if (policyPatch.publicWorkerWageMarket === false && policyPatch.publicWorkerWageCents === undefined) {
        policyPatch.publicWorkerWageCents = city.workerWageCents;
      } else if (policyPatch.publicWorkerWageMarket === true) {
        policyPatch.publicWorkerWageCents = city.workerWageCents;
      } else if (policyPatch.publicWorkerWageCents !== undefined) {
        if (!Number.isFinite(policyPatch.publicWorkerWageCents)) return state;
        policyPatch.publicWorkerWageCents = clampWorkerWageCents(policyPatch.publicWorkerWageCents);
      }
      if (policyPatch.publicSpecialistWageMarket === false && policyPatch.publicSpecialistWageCents === undefined) {
        policyPatch.publicSpecialistWageCents = city.specialistWageCents;
      } else if (policyPatch.publicSpecialistWageMarket === true) {
        policyPatch.publicSpecialistWageCents = city.specialistWageCents;
      } else if (policyPatch.publicSpecialistWageCents !== undefined) {
        if (!Number.isFinite(policyPatch.publicSpecialistWageCents)) return state;
        policyPatch.publicSpecialistWageCents = clampSpecialistWageCents(policyPatch.publicSpecialistWageCents);
      }
      if (policyPatch.incomeTaxRate !== undefined) {
        if (!Number.isFinite(policyPatch.incomeTaxRate)) return state;
        policyPatch.incomeTaxRate = Math.max(0, Math.min(20, Math.round(policyPatch.incomeTaxRate)));
      }
      if (policyPatch.salesTaxRate !== undefined) {
        if (!Number.isFinite(policyPatch.salesTaxRate)) return state;
        policyPatch.salesTaxRate = Math.max(0, Math.min(25, Math.round(policyPatch.salesTaxRate)));
      }
      if (policyPatch.stateEssentialSupplyEnabled !== undefined) {
        policyPatch.stateEssentialSupplyEnabled = Boolean(policyPatch.stateEssentialSupplyEnabled);
      }
      if (policyPatch.stateEssentialSupplySharePct !== undefined) {
        if (!Number.isFinite(policyPatch.stateEssentialSupplySharePct)) return state;
        policyPatch.stateEssentialSupplySharePct = Math.max(
          0,
          Math.min(100, Math.round(policyPatch.stateEssentialSupplySharePct))
        );
      }
      city.policy = { ...city.policy, ...policyPatch };
      if (policyPatch.incomeTaxRate !== undefined) {
        const classes = ensureCityClasses(city);
        for (const ck of ['workers', 'specialists', 'elites'] as SocialClassKey[]) {
          if (classes[ck]) classes[ck].taxRate = policyPatch.incomeTaxRate;
        }
      }
      ensureCityWageRates(city);
      return next;
    }
    case 'SUBSIDIZE_REGION': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== faction || action.amount <= 0) return state;
      ensureStateMoneyCents(next);
      const amountCents = toCents(action.amount);
      if (amountCents <= 0 || getWalletBalanceCents(next, { kind: 'state', faction }) < amountCents) {
        return state;
      }
      next.lastTransferLedger ??= [];
      const paidCents = transfer(
        next,
        { kind: 'state', faction },
        { kind: 'citizens', cityId: city.id },
        amountCents,
        'subsidy_region',
        { capToAvailable: true, ledger: next.lastTransferLedger }
      );
      if (paidCents <= 0) return state;
      city.privateEco.privateConfidence = Math.min(95, city.privateEco.privateConfidence + 3);
      syncFactionStockpilesFromCities(next, faction);
      next.log.push(`${city.name}: выплачена субсидия гражданам +${fromCents(paidCents).toFixed(1)} Кред`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'SET_CITY_OVERFLOW_MODE': {
      const next = structuredClone(state);
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== next.currentFaction) return state;
      ensureCityStocks(city);
      city.overflowMode = action.mode;
      next.log.push(
        `${city.name}: режим переполнения склада — ${action.mode === 'sell' ? 'Автосбыт излишков' : 'Блокировка приёма'}`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'UPDATE_CITY_AUTO_ORDERS': {
      const next = structuredClone(state);
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== next.currentFaction) return state;
      ensureCityStocks(city);
      const prev = city.autoOrderConfig ?? { enabled: true, criticalTurns: 3, normalTurns: 2 };
      city.autoOrderConfig = {
        enabled: action.patch.enabled ?? prev.enabled,
        criticalTurns: Math.max(1, Math.min(8, Math.round(action.patch.criticalTurns ?? prev.criticalTurns))),
        normalTurns: Math.max(1, Math.min(8, Math.round(action.patch.normalTurns ?? prev.normalTurns))),
      };
      return next;
    }
    case 'TOGGLE_AUTO_PROCURE': {
      const next = structuredClone(state);
      ensurePrivateMarketFields(next);
      const faction = next.currentFaction;
      next.autoProcurePrivate[faction] = !next.autoProcurePrivate[faction];
      next.log.push(
        next.autoProcurePrivate[faction]
          ? 'Автозакупка дефицита на частном рынке включена'
          : 'Автозакупка дефицита на частном рынке отключена'
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'TOGGLE_AUTO_PROCURE_ENERGY': {
      const next = structuredClone(state);
      ensurePrivateMarketFields(next);
      const faction = next.currentFaction;
      next.autoProcureEnergy![faction] = !next.autoProcureEnergy![faction];
      next.log.push(
        next.autoProcureEnergy![faction]
          ? 'Автозакупка частной энергии государством включена'
          : 'Автозакупка частной энергии государством отключена'
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'TOGGLE_AUTO_PROCURE_LOGISTICS': {
      const next = structuredClone(state);
      ensurePrivateMarketFields(next);
      const faction = next.currentFaction;
      next.autoProcureLogistics![faction] = !next.autoProcureLogistics![faction];
      next.log.push(
        next.autoProcureLogistics![faction]
          ? 'Автозакупка частной логистики государством включена'
          : 'Автозакупка частной логистики государством отключена'
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'UPDATE_STATE_AUTO_INVEST': {
      const next = structuredClone(state);
      ensurePrivateMarketFields(next);
      const faction = next.currentFaction;
      if (!next.stateAutoInvest) {
        next.stateAutoInvest = next.players.map((p) => createDefaultStateAutoInvestConfig(p?.isAI));
      }
      const prev =
        next.stateAutoInvest[faction] ??
        createDefaultStateAutoInvestConfig(next.players[faction]?.isAI);
      const pct = action.patch.treasurySharePct ?? prev.treasurySharePct;
      next.stateAutoInvest[faction] = {
        ...prev,
        enabled: action.patch.enabled ?? prev.enabled,
        treasurySharePct: Number.isFinite(pct)
          ? Math.max(0, Math.min(100, Math.round(pct)))
          : DEFAULT_AUTO_INVEST_SHARE_PCT,
      };
      next.log.push(
        next.stateAutoInvest[faction].enabled
          ? `Автоинвест государства включён (${next.stateAutoInvest[faction].treasurySharePct}% казны каждые 3 хода)`
          : 'Автоинвест государства отключён'
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'UPDATE_AUTO_TRADE_RULE': {
      const next = structuredClone(state);
      ensurePrivateMarketFields(next);
      const faction = next.currentFaction;
      const rules = next.autoTradeRules![faction];
      const prev = rules[action.resource] ?? { sellBalancePct: 0, sellAboveStock: null };
      const rawBal = action.patch.sellBalancePct ?? prev.sellBalancePct;
      const sellBalancePct = Number.isFinite(rawBal) ? Math.max(0, Math.min(100, Math.round(rawBal))) : 0;
      const rawStock =
        action.patch.sellAboveStock !== undefined ? action.patch.sellAboveStock : prev.sellAboveStock;
      const sellAboveStock =
        rawStock === null || rawStock === undefined || !Number.isFinite(rawStock)
          ? null
          : Math.max(0, Math.round(rawStock));
      if (sellBalancePct === 0 && sellAboveStock === null) {
        delete rules[action.resource];
      } else {
        rules[action.resource] = { sellBalancePct, sellAboveStock };
      }
      return next;
    }
    case 'APPLY_AUTO_TRADE_ALL': {
      const next = structuredClone(state);
      ensurePrivateMarketFields(next);
      const faction = next.currentFaction;
      const rules = next.autoTradeRules![faction];
      const sellBalancePct = Number.isFinite(action.rule.sellBalancePct)
        ? Math.max(0, Math.min(100, Math.round(action.rule.sellBalancePct)))
        : 0;
      const sellAboveStock =
        action.rule.sellAboveStock === null ||
        action.rule.sellAboveStock === undefined ||
        !Number.isFinite(action.rule.sellAboveStock)
          ? null
          : Math.max(0, Math.round(action.rule.sellAboveStock));
      for (const k of TRADABLE_RESOURCE_KEYS) {
        if (sellBalancePct === 0 && sellAboveStock === null) {
          delete rules[k];
        } else {
          rules[k] = { sellBalancePct, sellAboveStock };
        }
      }
      next.log.push(
        sellBalancePct === 0 && sellAboveStock === null
          ? 'Продажа из госсклада сброшена'
          : `Продажа из госсклада (для всех ресурсов): ${sellBalancePct}% баланса${
              sellAboveStock !== null ? `, склад > ${sellAboveStock}` : ''
            }`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'MARKET_TRADE_RESOURCE': {
      const next = structuredClone(state);
      ensurePrivateMarketFields(next);
      ensureStateMoneyCents(next);
      const faction = next.currentFaction;
      if (action.amount <= 0) return state;
      const ownedCities = next.cities.filter((c) => c.owner === faction);
      if (ownedCities.length === 0) return state;
      for (const c of ownedCities) ensureCityStocks(c);
      syncFactionStockpilesFromCities(next, faction);

      const resKey = action.resource as PhysicalResourceKey;
      const prefCity = action.cityId
        ? ownedCities.find((c) => c.id === action.cityId)
        : undefined;
      if (action.cityId && !prefCity) return state;

      const targetCities = prefCity
        ? [prefCity]
        : [...ownedCities].sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.pop - a.pop);
      next.lastTransferLedger ??= [];
      const stateWallet: WalletRef = { kind: 'state', faction };
      let remainingUnits = toStockUnits(action.amount);

      if (action.direction === 'buy') {
        let totalUnits = 0;
        let totalCents = 0;
        for (const c of targetCities) {
          if (remainingUnits <= 0) break;
          const priceCents = getCityMarketPriceCents(c, resKey);
          const stateFreeUnits = getWarehouseFreeUnits(next, c, 'state', resKey);
          if (stateFreeUnits <= 0) continue;
          const affordableUnits = maxAffordableStockUnits(getWalletBalanceCents(next, stateWallet), priceCents);
          const askUnits = Math.min(remainingUnits, stateFreeUnits, affordableUnits);
          if (askUnits <= 0) continue;
          const privateKeys = PRIVATE_OWNER_ORDER.filter(
            (k): k is SocialClassKey => getLiveOwnerKeys(c, { includeState: false, state: next }).includes(k)
          );
          if (privateKeys.length === 0) continue;
          const trade = tradeStockAcrossOwners(next, {
            cityId: c.id,
            resource: resKey,
            qtyUnitsFixed: askUnits,
            buyerWallet: stateWallet,
            buyerKey: 'state',
            consume: false,
            unitPriceCents: priceCents,
            reason: 'market_buy',
            ledger: next.lastTransferLedger,
            sellerOrder: privateKeys,
          });
          if (trade.movedUnits <= 0) continue;
          for (const slice of trade.slices) {
            const sliceDisplay = fromStockUnits(slice.movedUnits);
            const sliceCredits = fromCents(slice.paidCents);
            recordCityMarketTrade(c, resKey, 'public', 'buy', sliceDisplay, sliceCredits);
            recordCityMarketTrade(c, resKey, 'private', 'sell', sliceDisplay, sliceCredits);
            c.privateEco.lastStateSalesRevenue = Number(
              ((c.privateEco.lastStateSalesRevenue ?? 0) + sliceCredits).toFixed(2)
            );
          }
          totalUnits += trade.movedUnits;
          totalCents += trade.paidCents;
          remainingUnits -= trade.movedUnits;
        }
        if (totalUnits <= 0) return state;
        syncFactionStockpilesFromCities(next, faction);
        const totalQty = fromStockUnits(totalUnits);
        const totalCredits = fromCents(totalCents);
        const avgPrice = totalQty > 0 ? totalCredits / totalQty : 0;
        next.log.push(
          `Госзакупка${prefCity ? ` (${prefCity.name})` : ''}: +${totalQty.toFixed(1)} за ${totalCredits.toFixed(1)} Кр (${avgPrice.toFixed(2)} Кр/ед)`
        );
        next.log = next.log.slice(-10);
        return next;
      } else {
        let totalUnits = 0;
        let totalCents = 0;
        for (const c of targetCities) {
          if (remainingUnits <= 0) break;
          const priceCents = getCityMarketPriceCents(c, resKey);
          const stateAvailUnits = getWarehouseQty(c, resKey, 'state');
          const privateFreeUnits = getWarehouseFreeUnits(next, c, 'workers', resKey);
          const askUnits = Math.min(remainingUnits, stateAvailUnits, privateFreeUnits);
          if (askUnits <= 0) continue;
          const buyers = PRIVATE_OWNER_ORDER.filter(
            (k): k is SocialClassKey => getLiveOwnerKeys(c, { includeState: false, state: next }).includes(k)
          );
          let cityRemaining = askUnits;
          for (const buyerKey of buyers) {
            if (cityRemaining <= 0) break;
            const buyerWallet: WalletRef = { kind: 'investPool', cityId: c.id, classKey: buyerKey };
            if (getWalletBalanceCents(next, buyerWallet) <= 0) continue;
            const res = tradeStockAtomic(next, {
              cityId: c.id,
              resource: resKey,
              qtyUnitsFixed: cityRemaining,
              sellerKey: 'state',
              buyerWallet,
              buyerKey,
              consume: false,
              unitPriceCents: priceCents,
              reason: 'market_sell',
              ledger: next.lastTransferLedger,
            });
            if (res.movedUnits <= 0) continue;
            cityRemaining -= res.movedUnits;
            totalUnits += res.movedUnits;
            totalCents += res.paidCents;
            remainingUnits -= res.movedUnits;
            const movedDisplay = fromStockUnits(res.movedUnits);
            const paidCredits = fromCents(res.paidCents);
            recordCityMarketTrade(c, resKey, 'public', 'sell', movedDisplay, paidCredits);
            recordCityMarketTrade(c, resKey, 'private', 'buy', movedDisplay, paidCredits);
          }
        }
        if (totalUnits <= 0) return state;
        syncFactionStockpilesFromCities(next, faction);
        const totalQty = fromStockUnits(totalUnits);
        const totalCredits = fromCents(totalCents);
        const avgPrice = totalQty > 0 ? totalCredits / totalQty : 0;
        next.log.push(
          `Продажа частн. рынку${prefCity ? ` (${prefCity.name})` : ''}: −${totalQty.toFixed(1)} за +${totalCredits.toFixed(1)} Кр (${avgPrice.toFixed(2)} Кр/ед)`
        );
        next.log = next.log.slice(-10);
        return next;
      }
    }
    case 'CANCEL_CARGO_SHIPMENT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const shipments = next.cargoShipments ?? [];
      const idx = shipments.findIndex((s) => s.id === action.shipmentId && s.faction === faction);
      if (idx < 0) return state;
      const target = shipments[idx];
      const assetOrderId = target.purpose === 'construction' && target.targetProjectId?.startsWith('asset-order-')
        ? target.targetProjectId
        : undefined;
      let refundedCredits = 0;
      let returnedAmount = 0;
      if (assetOrderId) {
        returnedAmount = cancelPendingAssetSteelOrder(next, assetOrderId, 'Заказ межгородской стали отменён');
      } else {
        const refund = refundAndCancelCargoShipment(next, target);
        refundedCredits = refund.refundedCredits;
        returnedAmount = refund.returnedAmount;
        next.cargoShipments = shipments.filter((_, i) => i !== idx);
      }
      syncFactionStockpilesFromCities(next, faction);
      const refundNote = refundedCredits > 0.01 ? `, возврат ${refundedCredits.toFixed(1)} Кр` : '';
      next.log.push(
        `Рейс отменён: возвращено ${returnedAmount.toFixed(1)} ед. ${target.resource}${refundNote}`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'OPEN_HEX_ASSET': {
      const next = structuredClone(state);
      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile) {
        next.lastAssetOpenError = 'Гекс не найден';
        next.log.push('Не удалось открыть актив: гекс не найден');
        next.log = next.log.slice(-10);
        return next;
      }
      if (tile.owner !== next.currentFaction) {
        next.lastAssetOpenError = 'Гекс вне вашей территории';
        next.log.push('Не удалось открыть актив: гекс вне вашей территории');
        next.log = next.log.slice(-10);
        return next;
      }
      const city =
        next.cities.find(
          (c) => c.x === action.x && c.y === action.y && c.owner === next.currentFaction
        ) ??
        next.cities.find((c) => c.id === tile.regionCityId && c.owner === next.currentFaction) ??
        next.cities.find((c) => c.owner === next.currentFaction);
      if (!city) {
        next.lastAssetOpenError = 'Нет города-владельца';
        next.log.push('Не удалось открыть актив: нет города-владельца');
        next.log = next.log.slice(-10);
        return next;
      }
      const res = openHexAssetForOwner(next, city, tile, action.sector, 'state', action.resource);
      if (!res.ok) {
        next.lastAssetOpenError = res.reason ?? 'Не удалось открыть актив';
        next.log.push(res.reason ?? 'Не удалось открыть актив');
        next.log = next.log.slice(-10);
        return next;
      }
      next.lastAssetOpenError = null;
      if (res.waitingForDelivery) {
        syncFactionStockpilesFromCities(next, next.currentFaction);
        next.log.push(res.reason ?? `Заказана сталь из других городов: открытие актива ${action.sector} ожидает доставку.`);
        next.log = next.log.slice(-10);
        return next;
      }
      syncFactionStockpilesFromCities(next, next.currentFaction);
      const steelNote = res.materials?.steel ? `, −${res.materials.steel} стали` : '';
      const hitechNote = res.materials?.hitech ? `, −${res.materials.hitech} электроники` : '';
      const roadPlan = res.roadPlan;
      let roadProjectsQueued = 0;
      let roadProjectsBlocked = false;
      if (roadPlan && roadPlan.neededTiles.length > 0) {
        const faction = next.currentFaction;
        for (const roadTile of roadPlan.neededTiles) {
          if (roadTile.roadProject) continue;
          const pathIndex = roadPlan.pathTiles.findIndex((p) => p.x === roadTile.x && p.y === roadTile.y);
          const towardAsset = pathIndex > 0 ? roadPlan.pathTiles[pathIndex - 1] : null;
          const resolvedRoad = getRoadBuildSpec(1, 'steel');
          const roadRes = reserveProjectMaterialsInSectorCity(next, faction, resolvedRoad.cost, roadTile.x, roadTile.y, roadTile.regionCityId ?? undefined, false);
          if (!roadRes.ok) {
            roadProjectsBlocked = true;
            break;
          }
          const roadCredits = resolvedRoad.cost.derived?.credits ?? 0;
          const roadRegionId = payBuilderWages(next, faction, roadTile.x, roadTile.y, roadCredits, roadRes.supplyCityId ?? roadTile.regionCityId ?? undefined, 'road_wages');
          roadTile.roadProject = {
            id: 'r-' + roadTile.x + '-' + roadTile.y + '-' + next.turn,
            faction, kind: 'road', targetRoad: 1, material: resolvedRoad.material,
            regionCityId: roadRegionId, supplyCityId: roadRes.supplyCityId ?? roadRegionId,
            turnsDone: 0, turnsTotal: resolvedRoad.buildTurns,
            materialsTotal: computeCostMaterialWeight(resolvedRoad.cost), materialsDelivered: 0,
            requiredMaterials: roadRes.requiredMaterials, reservedMaterials: roadRes.reservedMaterials,
            reservedByOwner: roadRes.reservedByOwner, ownerKey: 'state',
            deliveredMaterials: roadRes.deliveredMaterials, cost: resolvedRoad.cost,
            roadConnectTo: towardAsset ? [[towardAsset.x, towardAsset.y]] : undefined,
          };
          roadProjectsQueued++;
        }
        syncFactionStockpilesFromCities(next, faction);
      }
      const roadNote = roadProjectsQueued > 0 ? `; автодорога: ${roadProjectsQueued} гекс.` : '';
      const roadWarning = roadProjectsBlocked
        ? '; автодорога проложена частично: не хватило кредитов для следующего участка'
        : '';
      next.log.push(`Открыт актив: ${action.sector} (${action.x}, ${action.y}), стартовый пакет ${res.asset?.units ?? 0} ед.${steelNote}${hitechNote}${roadNote}${roadWarning}`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'EXPAND_ASSET': {
      const next = structuredClone(state);
      const asset = next.assets.find((a) => a.id === action.assetId);
      const ownerCity = asset ? next.cities.find((c) => c.id === asset.cityId) : null;
      if (!asset) {
        next.log.push('Не удалось расширить актив: актив не найден.');
        next.log = next.log.slice(-10);
        return next;
      }
      if (!ownerCity) {
        next.log.push('Не удалось расширить актив: город-владелец не найден.');
        next.log = next.log.slice(-10);
        return next;
      }
      if (ownerCity.owner !== next.currentFaction) {
        next.log.push(ownerCity.owner < 0
          ? 'Нельзя расширить актив нейтрального города: сначала захватите город.'
          : 'Нельзя расширить актив: город принадлежит другой фракции.');
        next.log = next.log.slice(-10);
        return next;
      }
      const res = expandAssetForOwner(next, action.assetId, action.units, 'state');
      if (!res.ok) {
        next.log.push(res.reason ?? 'Не удалось расширить актив');
        next.log = next.log.slice(-10);
        return next;
      }
      if (res.staged) {
        syncFactionStockpilesFromCities(next, next.currentFaction);
        const pct = Math.round((res.progressBps ?? 0) / 100);
        const waitLabel =
          res.waitReason === 'steel'
            ? 'ждёт сталь'
            : res.waitReason === 'hitech'
              ? 'ждёт электронику'
              : res.waitReason === 'in_transit'
                ? 'в пути'
                : res.waitReason === 'paused'
                  ? 'на паузе'
                  : 'ждёт бюджет';
        next.log.push(`Заказано расширение актива ${action.assetId} (+${action.units} ед.): ${pct}%, ${waitLabel}${res.costCents ? ` (−${fromCents(res.costCents).toFixed(2)} Кр)` : ''}.`);
        next.log = next.log.slice(-10);
        return next;
      }
      if (res.waitingForDelivery) {
        syncFactionStockpilesFromCities(next, next.currentFaction);
        next.log.push(res.reason ?? `Заказана сталь из других городов: расширение актива ${action.assetId} ожидает доставку.`);
        next.log = next.log.slice(-10);
        return next;
      }
      syncFactionStockpilesFromCities(next, next.currentFaction);
      const added = res.addedUnits ?? 0;
      const steelNote = res.materials?.steel ? `, −${res.materials.steel} стали` : '';
      const hitechNote = res.materials?.hitech ? `, −${res.materials.hitech} электроники` : '';
      next.log.push(`Расширен актив ${action.assetId}: +${added} ед. (−${fromCents(res.costCents ?? 0).toFixed(2)} Кр → 75% раб. / 25% спец.${steelNote}${hitechNote})`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'BUY_ASSET_SHARES': {
      const next = structuredClone(state);
      const asset = next.assets.find((a) => a.id === action.assetId);
      const ownerCity = asset ? next.cities.find((c) => c.id === asset.cityId) : null;
      if (!ownerCity || ownerCity.owner !== next.currentFaction) return state;
      const fromOwner = action.fromOwner ?? 'elites';
      const res = tradeAssetEquity(next, action.assetId, fromOwner, 'state', action.amountCents);
      if (!res.ok) {
        next.log.push(res.reason ?? 'Не удалось выкупить долю');
        next.log = next.log.slice(-10);
        return next;
      }
      if (asset) asset.lastFundingSource = 'treasury';
      next.log.push(`Выкуплена доля в ${action.assetId}: ${fromCents(res.transferredCents ?? 0).toFixed(2)} Кр`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'SELL_ASSET_SHARES': {
      const next = structuredClone(state);
      const asset = next.assets.find((a) => a.id === action.assetId);
      const ownerCity = asset ? next.cities.find((c) => c.id === asset.cityId) : null;
      if (!ownerCity || ownerCity.owner !== next.currentFaction) return state;
      const toOwner = action.toOwner ?? 'elites';
      const res = tradeAssetEquity(next, action.assetId, 'state', toOwner, action.amountCents);
      if (!res.ok) {
        next.log.push(res.reason ?? 'Не удалось продать долю');
        next.log = next.log.slice(-10);
        return next;
      }
      if (asset) asset.lastFundingSource = `investPool:${toOwner}`;
      next.log.push(`Продана доля в ${action.assetId}: ${fromCents(res.transferredCents ?? 0).toFixed(2)} Кр`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'SET_ASSET_STATE_LOAD': {
      const next = structuredClone(state);
      const asset = next.assets.find((a) => a.id === action.assetId);
      if (!asset) return state;
      const ownerCity = next.cities.find((c) => c.id === asset.cityId);
      if (!ownerCity || ownerCity.owner !== next.currentFaction) return state;
      const res = setAssetStateLoadPct(next, action.assetId, action.stateLoadPct);
      if (!res.ok) return state;
      return next;
    }
    case 'TOGGLE_PAUSE_ASSET': {
      const next = structuredClone(state);
      const asset = next.assets.find((a) => a.id === action.assetId);
      if (!asset) return state;
      const ownerCity = next.cities.find((c) => c.id === asset.cityId);
      if (!ownerCity || ownerCity.owner !== next.currentFaction) return state;
      asset.paused = !asset.paused;
      asset.autoPaused = false;
      asset.autoPausedReason = undefined;
      asset.autoResumeReadyTurns = 0;
      if (asset.paused) {
        asset.lastOutput = 0;
        asset.lastWorkersAllocated = 0;
        asset.lastPublicWorkersAllocated = 0;
        asset.lastPrivateWorkersAllocated = 0;
        asset.lastEnergyAllocated = 0;
      } else {
        asset.idleTurns = 0;
      }
      return next;
    }
    case 'TOGGLE_PAUSE_ASSET_CONSTRUCTION': {
      const next = structuredClone(state);
      const res = togglePauseAssetConstruction(next, action.constructionId, next.currentFaction);
      if (!res.ok) {
        next.log.push(res.reason ?? 'Не удалось изменить статус стройки');
        next.log = next.log.slice(-10);
      }
      return next;
    }
    case 'CANCEL_ASSET_CONSTRUCTION': {
      const next = structuredClone(state);
      const res = cancelAssetConstruction(next, action.constructionId, next.currentFaction);
      if (!res.ok) {
        next.log.push(res.reason ?? 'Не удалось отменить стройку');
      }
      next.log = next.log.slice(-10);
      return next;
    }
    case 'CLOSE_ASSET': {
      const next = structuredClone(state);
      const asset = next.assets.find((a) => a.id === action.assetId);
      if (!asset) return state;
      const ownerCity = next.cities.find((c) => c.id === asset.cityId);
      if (!ownerCity || ownerCity.owner !== next.currentFaction) return state;
      for (const order of [...(next.pendingAssetOrders ?? [])]) {
        if (order.kind === 'expand' && order.assetId === action.assetId) {
          cancelPendingAssetSteelOrder(next, order.id, 'Расширение отменено: актив закрыт');
        }
      }
      if (!closeAssetAndLiquidate(next, action.assetId)) return state;
      next.log.push(`Актив ${action.assetId} закрыт, остаток средств возвращён владельцам`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'END_TURN': {
      const next = structuredClone(state);
      const finishedFaction = next.currentFaction;
      finalizeFinishedFactionTurn(next, finishedFaction);

      const advanceFactionAndRaiders = () => {
        const turnBefore = next.turn;
        let guard = 0;
        do {
          next.currentFaction = (next.currentFaction + 1) % next.players.length;
          if (next.currentFaction === 0) {
            onBeforeTurnLedgerReset?.(next.lastTransferLedger ?? [], next.lastMoneyDriftCents ?? 0);
            next.turn++;
            // PropertyAsset audit is scoped to one complete world turn, across all factions + neutrals.
            next.lastTransferLedger = [];
            next.lastMoneyDriftCents = 0;
          }
          guard++;
        } while (!isFactionAlive(next, next.currentFaction) && guard < next.players.length + 2);

        if (next.turn > turnBefore && next.winner === null) {
          regenForestTimber(next);
          advanceNeutralWorldTurn(next);
          // Recompute live city regions before neutral forces make decisions.
          assignRegions(next);
          advanceNeutralCityArmyAI(next, {
            moveUnit: moveUnitStepToTile,
            resolveAttack: (s, atkId, defId) => {
              applyResolvedBattle(s, atkId, defId, false);
            },
          });
          runRaidersTurn(next, {
            computeReach: computeUnitReach,
            moveUnit: moveUnitStepToTile,
            resolveAttack: (s, atkId, defId) => {
              applyResolvedBattle(s, atkId, defId, false);
            },
          });
          maybeSpawnWildRaider(next);
          checkVictoryCondition(next);
        }
      };

      checkVictoryCondition(next);
      advanceFactionAndRaiders();
      const active = next.currentFaction;
      beginActiveFactionTurn(next, active);

      const maxAiTurns = Math.max(6, next.players.length * 2);
      if (!godMode && next.players[active]?.isAI && next.winner === null) {
        let safety = 0;
        while (next.players[next.currentFaction]?.isAI && next.winner === null && safety++ < maxAiTurns) {
          const aiFaction = next.currentFaction;
          if (isDebugLogEnabled(next)) {
            const aiWalletsBefore = captureFactionWallets(next, aiFaction);
            const aiStocksBefore = captureFactionPhysicalStocks(next, aiFaction);
            const aiOwnershipBefore = captureWorldCityOwnership(next);
            const aiLedgerStartIdx = next.lastTransferLedger?.length ?? 0;
            runBasicAI(next, aiFaction);
            recordActionEventIfChanged(
              next,
              aiFaction,
              'AI_TURN_ACTIONS',
              'Действия ИИ за ход (стройки/найм)',
              aiWalletsBefore,
              aiStocksBefore,
              aiOwnershipBefore,
              aiLedgerStartIdx
            );
          } else {
            runBasicAI(next, aiFaction);
          }
          finalizeFinishedFactionTurn(next, aiFaction);
          advanceFactionAndRaiders();
          const cur = next.currentFaction;
          beginActiveFactionTurn(next, cur);
        }
      }

      next.log = next.log.slice(-10);
      return next;
    }
    default:
      return state;
  }
}
