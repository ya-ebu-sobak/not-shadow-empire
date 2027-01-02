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
  PLANET_SEASON_LENGTH_TURNS,
  isNeutralMilitiaOwner,
  isRaiderOwner,
  RAW_RESOURCE_META,
  READINESS_CFG,
  ROAD_META,
  SECTOR_DEFS,
  STAGES_AT_FULL_AP,
  STARTING_PRIVATE_GOODS_STOCK,
  STATE_VERSION,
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
  PRE_FALL_POP_DEFAULT,
  clampPreFallPopulation,
  rollLogPreFallPopulation,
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
import {
  computeTotalRoadLevel,
  getNeighbors,
  getRoadEdgeTier,
  hexDistance,
  hexKey,
  isCanyonEdgeBetween,
  isRiverEdgeBetween,
  planetName,
  setRoadEdgeTier,
} from './hexMath';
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
import { getPlanetBuildCostMult } from './planet/modifiers';
import {
  isTilePassable,
  isTilePassableForVehicle,
} from './terrainModel';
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
import {
  applyProcurementCost,
  ensurePrivateMarketFields,
  findRegionCityForTile,
  payBuilderWages,
  refundProjectWithWages,
  reserveProjectMaterialsInSectorCity,
  validateBuildRoad,
} from './commands/economy/shared';
import type { CommandResult, CommandContext, EconomicCommandAction } from './commands/types';
import { executeEconomicCommand, isEconomicCommand } from './commands/economy';

export { validateBuildRoad } from './commands/economy/shared';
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

function attachOptionalFoundCityFields(state: GameState): void {
  if (state.foundCityProjects === undefined) {
    Object.defineProperty(state, 'foundCityProjects', {
      value: [],
      enumerable: false,
      writable: true,
      configurable: true,
    });
  }
  if (state.nextCityId === undefined) {
    let max = 1;
    for (const c of state.cities ?? []) {
      const m = /^(?:city|cap|neu)-(\d+)$/.exec(c.id);
      if (m) max = Math.max(max, Number(m[1]) + 1);
    }
    Object.defineProperty(state, 'nextCityId', {
      value: max,
      enumerable: false,
      writable: true,
      configurable: true,
    });
  }
  if (state.nextFoundCityProjectId === undefined) {
    Object.defineProperty(state, 'nextFoundCityProjectId', {
      value: 1,
      enumerable: false,
      writable: true,
      configurable: true,
    });
  }
}

export function createSetupState(prevConfig?: PlanetConfig): GameState {
  const baseConfig: PlanetConfig = prevConfig ?? {
    seed: Math.floor(Math.random() * 1_000_000_000),
    size: 1,
    planetClass: 'terran',
    water: 1,
    climate: 1,
    ruggedness: 1,
    players: 1,
    debugLogEnabled: false,
    noEnemies: false,
    noNeutrals: false,
    preFallPopulation: PRE_FALL_POP_DEFAULT,
    randomizePreFallPopulation: true,
  };
  const randomizePreFall = Boolean(baseConfig.randomizePreFallPopulation);
  const config: PlanetConfig = {
    ...baseConfig,
    planetClass: baseConfig.planetClass ?? 'terran',
    water: baseConfig.water ?? 1,
    climate: baseConfig.climate ?? 1,
    ruggedness: baseConfig.ruggedness ?? 1,
    // Single-player architecture: legacy configs and UI patches always clamp to one faction.
    players: 1,
    randomizePreFallPopulation: randomizePreFall,
    preFallPopulation:
      baseConfig.preFallPopulation !== undefined
        ? clampPreFallPopulation(baseConfig.preFallPopulation)
        : randomizePreFall
          ? rollLogPreFallPopulation(Math.random)
          : PRE_FALL_POP_DEFAULT,
  };
  const world = generatePlanetWorld(config);
  const players = Array.from({ length: 1 }, (_, i) => ({
    id: 'local-p1',
    name: `Вы (${FACTION_NAMES[i]})`,
    isAI: false,
    color: FACTION_COLORS[i],
  }));

  const setupState: GameState = {
    version: STATE_VERSION,
    phase: 'setup',
    config,
    planetName: planetName(config.seed),
    planet: world.planet,
    planetReport: world.report,
    seasonIndex: 0,
    planetVisualTheme: world.planetVisualTheme,
    width: world.width,
    height: world.height,
    turn: 1,
    currentFaction: 0,
    players,
    tiles: world.tiles,
    riverEdges: world.riverEdges,
    canyonEdges: world.canyonEdges,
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
  attachOptionalFoundCityFields(setupState);
  return setupState;
}

/**
 * Initial setup state used by the app: keeps population randomization enabled by
 * default and rolls the hidden pre-fall population once for the generated world.
 * `createSetupState()` without arguments intentionally stays deterministic for
 * characterization tests and tooling.
 */
export function createInitialSetupState(): GameState {
  const seed = Math.floor(Math.random() * 1_000_000_000);
  return createSetupState({
    seed,
    size: 1,
    planetClass: 'terran',
    water: 1,
    climate: 1,
    ruggedness: 1,
    players: 1,
    debugLogEnabled: false,
    noEnemies: false,
    noNeutrals: false,
    preFallPopulation: rollLogPreFallPopulation(Math.random),
    randomizePreFallPopulation: true,
  });
}

export function startGameState(state: GameState): GameState {
  const config: PlanetConfig = {
    ...state.config,
    planetClass: state.config.planetClass ?? 'terran',
    water: state.config.water ?? 1,
    climate: state.config.climate ?? 1,
    ruggedness: state.config.ruggedness ?? 1,
    players: 1,
    randomizePreFallPopulation: false,
  };
  const world = generatePlanetWorld(config);
  const players = Array.from({ length: 1 }, (_, i) => ({
    id: 'local-p1',
    name: state.players?.[0]?.name ?? `Вы (${FACTION_NAMES[i]})`,
    isAI: false,
    color: FACTION_COLORS[i],
  }));
  const units: Unit[] = [];
  const models: UnitModel[] = [];
  const reserves: GameState['reserves'] = [];
  let nextUnitId = 1;
  let nextModelId = 1;

  for (let i = 0; i < 1; i++) {
    const starter = createStarterModelsForFaction(i, nextModelId, world.planet);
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
    config,
    players,
    phase: 'play',
    planetName: planetName(state.config.seed),
    planet: world.planet,
    planetReport: world.report,
    seasonIndex: 0,
    planetVisualTheme: world.planetVisualTheme,
    width: world.width,
    height: world.height,
    turn: 1,
    currentFaction: 0,
    tiles: world.tiles,
    riverEdges: world.riverEdges,
    canyonEdges: world.canyonEdges,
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
  attachOptionalFoundCityFields(next);
  // Preserve the setup-only population randomization preference for RESET_TO_SETUP
  // without adding an enumerable field to the deterministic play-state snapshot.
  Object.defineProperty(next, 'setupRandomizePreFallPopulation', {
    value: Boolean(state.config.randomizePreFallPopulation),
    enumerable: false,
    writable: true,
    configurable: true,
  });
  return next;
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
      const segCost = fTile && tTile ? getUnitStepCost(fTile, tTile, next.roadEdges, next.riverEdges) : 1;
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
  ].find(([sx, sy]) => {
    const spotTile = next.tiles[sy * next.width + sx];
    return (
      Boolean(spotTile) &&
      isTilePassable(spotTile) &&
      !(model.kind === 'vehicle' && !isTilePassableForVehicle(spotTile)) &&
      !occ.has(hexKey(sx, sy))
    );
  });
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
      const roadRiverSet = new Set(next.riverEdges ?? []);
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
        const crossesRiver = Boolean(
          towardAsset &&
            isRiverEdgeBetween(
              roadRiverSet,
              towardAsset.x,
              towardAsset.y,
              roadTile.x,
              roadTile.y
            )
        );
        const resolvedRoad = getRoadBuildSpec(
          1,
          'steel',
          getPlanetBuildCostMult(next),
          crossesRiver
        );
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
    if (
      !fromTile ||
      !toTile ||
      !isTilePassableForUnit(unit, model, toTile) ||
      isCanyonEdgeBetween(next.canyonEdges, unit.x, unit.y, nx, ny)
    ) {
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

    const stepCost = getUnitStepCost(fromTile, toTile, next.roadEdges, next.riverEdges);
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

function runBasicMilitaryAI(state: GameState, faction: number): void {
  const sp = state.stockpiles[faction];
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  if (ownedCities.length === 0) return;

  // Military AI only: economic investment decisions live in the catalog planner.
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
          const stepCost = fromTile && toTile ? getUnitStepCost(fromTile, toTile, state.roadEdges, state.riverEdges) : 1;
          const res = applyResolvedBattle(state, unit.id, target.id, false);
          detMap = computeDetection(state, faction);
          // Advance into cleared hex if melee and attacker still has AP
          if (
            res.attackerSurvived &&
            res.defenderCleared &&
            model.range === 1 &&
            unit.mv >= stepCost &&
            !isCanyonEdgeBetween(state.canyonEdges, unit.x, unit.y, tx, ty) &&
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
  'FOUND_CITY',
  'CANCEL_FOUND_CITY',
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
    case 'FOUND_CITY':
      return `Основание города [${action.x},${action.y}]`;
    case 'CANCEL_FOUND_CITY':
      return `Отмена основания города ${action.projectId}`;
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
    if (!state.debugLog && !(state.aiDecisionJournal?.length)) return state;
    return {
      ...state,
      ...(state.debugLog ? { debugLog: createEmptyDebugLog() } : {}),
      aiDecisionJournal: [],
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
      const nextConfig: PlanetConfig = { ...state.config, ...action.patch, players: 1 };
      if (action.patch.preFallPopulation !== undefined) {
        nextConfig.preFallPopulation = clampPreFallPopulation(action.patch.preFallPopulation);
      }
      if (
        action.patch.randomizePreFallPopulation === true &&
        !state.config.randomizePreFallPopulation
      ) {
        nextConfig.preFallPopulation = rollLogPreFallPopulation(Math.random);
      } else if (
        action.patch.randomizePreFallPopulation === false &&
        nextConfig.preFallPopulation === undefined
      ) {
        nextConfig.preFallPopulation = PRE_FALL_POP_DEFAULT;
      }
      return createSetupState(nextConfig);
    }
    case 'RANDOMIZE_SEED': {
      const nextConfig: PlanetConfig = {
        ...state.config,
        seed: Math.floor(Math.random() * 1_000_000_000),
      };
      if (nextConfig.randomizePreFallPopulation) {
        nextConfig.preFallPopulation = rollLogPreFallPopulation(Math.random);
      }
      return createSetupState(nextConfig);
    }
    case 'START_GAME': {
      return startGameState(state);
    }
    case 'RESET_TO_SETUP': {
      const rememberedRandomize = (
        state as GameState & { setupRandomizePreFallPopulation?: boolean }
      ).setupRandomizePreFallPopulation;
      return createSetupState({
        ...state.config,
        randomizePreFallPopulation:
          rememberedRandomize ?? Boolean(state.config.randomizePreFallPopulation),
      });
    }
    case 'CANCEL_HEX_PROJECT': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'BUILD_ROAD': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'BUILD_ROAD_PATH': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'BUILD_CITY': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'FOUND_CITY': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'CANCEL_FOUND_CITY': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'TOGGLE_PAUSE_CITY_BUILDING': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'SET_CITY_BUILDING_RATE': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'CANCEL_DEMOLISH_CITY_BUILDING': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'CANCEL_CITY_PROJECT': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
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
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'SUBSIDIZE_REGION': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'SET_CITY_OVERFLOW_MODE': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'UPDATE_CITY_AUTO_ORDERS': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'TOGGLE_AUTO_PROCURE': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'TOGGLE_AUTO_PROCURE_ENERGY': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'TOGGLE_AUTO_PROCURE_LOGISTICS': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'UPDATE_STATE_AUTO_INVEST': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'UPDATE_AUTO_TRADE_RULE': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'APPLY_AUTO_TRADE_ALL': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'MARKET_TRADE_RESOURCE': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'CANCEL_CARGO_SHIPMENT': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'OPEN_HEX_ASSET': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'EXPAND_ASSET': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'BUY_ASSET_SHARES': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'SELL_ASSET_SHARES': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'SET_ASSET_STATE_LOAD': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'TOGGLE_PAUSE_ASSET': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'TOGGLE_PAUSE_ASSET_CONSTRUCTION': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'CANCEL_ASSET_CONSTRUCTION': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
    }
    case 'CLOSE_ASSET': {
      return executeEconomicCommand(state, state.currentFaction, action as EconomicCommandAction).state;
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
            const seasonCount = Math.max(1, next.planet?.seasons ?? 1);
            if ((next.turn - 1) % PLANET_SEASON_LENGTH_TURNS === 0) {
              next.seasonIndex = ((next.seasonIndex ?? 0) + 1) % seasonCount;
            } else {
              next.seasonIndex = (next.seasonIndex ?? 0) % seasonCount;
            }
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
            runBasicMilitaryAI(next, aiFaction);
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
            runBasicMilitaryAI(next, aiFaction);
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
