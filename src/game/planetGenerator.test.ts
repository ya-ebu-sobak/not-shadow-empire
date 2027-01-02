import assert from 'node:assert/strict';
import test from 'node:test';

import { computeTerrainHash, buildTerrainCacheKey } from '../components/terrainRenderer';
import { buildRiverNetwork } from '../components/satelliteRivers';
import { syncForestLayerCache } from '../components/forestLayerRenderer';
import {
  PLANET_SEASON_LENGTH_TURNS,
  PRE_FALL_POP_MAX,
  PRE_FALL_POP_MIN,
  SECTOR_DEFS,
  computeAssetMaterialCost,
} from './constants';
import { buildModelStats } from './design';
import { tileHasRiver } from './hexMath';
import { sumAllMoneyCents } from './money';
import { generatePlanetWorld } from './planetGen';
import {
  EXTREME_HEAT_PRECIPITATION_MAX,
  PLANET_CLASSES,
  resolvePhysicsConflicts,
  resolvePlanetConfig,
} from './planet/passport';
import {
  getBuildCostMult,
  getGravityBuildCostMult,
  getHazardBuildCostMult,
  getHeatDemandMult,
  getOpenFarmMultiplier,
  getSolarEfficiency,
  getUnitGravityMobilityMult,
  getWaterQualityMult,
} from './planet/modifiers';
import {
  PLANET_VISUAL_ARCHETYPES,
  getTerranModeratePalette,
  isValidPlanetVisualTheme,
  resolvePlanetVisualTheme,
  summarizePlanetDeposits,
} from './planet/visualTheme';
import {
  computeCityPropertyPreview,
  evaluateAssetSite,
  expandAssetForOwner,
} from './propertyEconomy';
import { createInitialSetupState, createSetupState, gameReducer, startGameState } from './reducer';
import {
  FOREST_COVER_THRESHOLDS,
  TERRAIN_NAMES,
  getDefaultFertility,
  getEffectiveCover,
  getForestCoverLevel,
  getTileFertility,
  isCoverCompatible,
  isTilePassable,
} from './terrainModel';
import type {
  GameState,
  HexTile,
  PlanetClass,
  PlanetConfig,
  ResolvedPlanet,
} from './types';

const CLASSES = PLANET_CLASSES as readonly PlanetClass[];

function baseConfig(overrides: Partial<PlanetConfig> = {}): PlanetConfig {
  return {
    seed: 12345,
    size: 0,
    planetClass: 'terran',
    players: 1,
    ...overrides,
  };
}

function makePlayState(overrides: Partial<PlanetConfig> = {}): GameState {
  const setup = createSetupState(baseConfig({ seed: 42, ...overrides }));
  return startGameState(setup);
}

function makeTile(overrides: Partial<HexTile> = {}): HexTile {
  return {
    x: 0,
    y: 0,
    terrain: 1,
    cover: 'none',
    hazards: { rad: 0, toxin: 0, volcanic: 0, acid: 0 },
    owner: -1,
    regionCityId: null,
    road: 0,
    deposit: null,
    ruins: null,
    buildings: [],
    buildingProjects: [],
    roadProject: null,
    ...overrides,
  };
}

function paletteFields(theme: {
  terrainColors: Record<number, string>;
  coverColors: Record<string, string>;
  waterShallow: string;
  waterDeep: string;
  waterShore: string;
  beach: string;
  snow: string;
  ice: string;
  rock: string;
  forest: Record<string, number>;
  river: Record<string, string>;
  forestGround?: string;
  forestUnderstory?: string;
}) {
  return {
    terrainColors: theme.terrainColors,
    coverColors: theme.coverColors,
    waterShallow: theme.waterShallow,
    waterDeep: theme.waterDeep,
    waterShore: theme.waterShore,
    beach: theme.beach,
    snow: theme.snow,
    ice: theme.ice,
    rock: theme.rock,
    forest: theme.forest,
    river: theme.river,
    forestGround: theme.forestGround,
    forestUnderstory: theme.forestUnderstory,
  };
}

test('default planet setup randomizes pre-fall population and exposes resolved passport axes', () => {
  const setup = createSetupState();
  assert.equal(setup.config.randomizePreFallPopulation, true);
  assert.ok(Number.isFinite(setup.planet.gravity), 'gravity must be resolved for the passport');
  assert.ok(Number.isFinite(setup.planet.solarOutput), 'solar output must be resolved for the passport');
  assert.ok(Number.isFinite(setup.planet.axialTilt), 'axial tilt must be resolved for the passport');

  const initial = createInitialSetupState();
  assert.equal(initial.config.randomizePreFallPopulation, true);
  assert.ok(
    (initial.config.preFallPopulation ?? 0) >= PRE_FALL_POP_MIN &&
      (initial.config.preFallPopulation ?? 0) <= PRE_FALL_POP_MAX,
    'default app setup must roll a valid pre-fall population'
  );
  const rerolled = gameReducer(initial, { type: 'RANDOMIZE_SEED' });
  assert.equal(rerolled.config.randomizePreFallPopulation, true);
  assert.ok(
    (rerolled.config.preFallPopulation ?? 0) >= PRE_FALL_POP_MIN &&
      (rerolled.config.preFallPopulation ?? 0) <= PRE_FALL_POP_MAX,
    'new planet reroll must keep population randomized within bounds'
  );
});

test('generator is deterministic across all 8 classes and produces clean reports', () => {
  for (const planetClass of CLASSES) {
    for (const seed of [101, 202]) {
      const config = baseConfig({ seed, planetClass });
      const a = generatePlanetWorld(config);
      const b = generatePlanetWorld(config);

      assert.deepEqual(a.planet, b.planet, `${planetClass}/${seed} planet`);
      assert.deepEqual(a.report, b.report, `${planetClass}/${seed} report`);
      assert.deepEqual(a.planetVisualTheme, b.planetVisualTheme, `${planetClass}/${seed} theme`);
      assert.deepEqual(a.tiles, b.tiles, `${planetClass}/${seed} tiles`);
      assert.deepEqual(a.riverEdges, b.riverEdges, `${planetClass}/${seed} rivers`);
      assert.deepEqual(a.cities, b.cities, `${planetClass}/${seed} cities`);

      assert.equal(a.report.invalidTiles.length, 0, `${planetClass}/${seed} invalid tiles`);
      assert.equal(
        a.report.unreachableSpawns.length,
        0,
        `${planetClass}/${seed} unreachable spawns`
      );
      assert.ok(
        a.report.startChecks.length > 0 && a.report.startChecks.every((c) => c.ok),
        `${planetClass}/${seed} start checks`
      );
      assert.equal(
        a.report.typeShares.reduce((sum, share) => sum + share.count, 0),
        a.tiles.length
      );
      assert.ok(
        Math.abs(a.report.typeShares.reduce((sum, share) => sum + share.share, 0) - 1) < 0.01
      );
      assert.equal(isValidPlanetVisualTheme(a.planetVisualTheme), true);
      assert.ok(a.report.clampedFields.length >= 0);
    }
  }
});

test('terran baseline is breathable and preserves legacy fertility values', () => {
  const resolved = resolvePlanetConfig(baseConfig({ seed: 7 }));
  const planet = resolved.planet;
  assert.equal(planet.planetClass, 'terran');
  assert.equal(planet.atmosphere, 'breathable');
  assert.equal(planet.gravity, 1);
  assert.equal(planet.solarOutput, 1);
  assert.equal(planet.axialTilt, 0);
  assert.equal(planet.seasons, 1);
  assert.equal(planet.rhl, 0);
  assert.equal(planet.bhl, 0);
  assert.equal(planet.waterQuality, 'fresh');
  assert.equal(planet.solarEfficiency, 1);
  assert.equal(planet.baseTemperatureC, 14);
  assert.deepEqual(planet.seasonTemperatures, [14]);

  const world = generatePlanetWorld(baseConfig({ seed: 7 }));
  for (const tile of world.tiles) {
    if (tile.terrain === 0) continue;
    const expected = getDefaultFertility(tile.terrain, getEffectiveCover(tile));
    assert.equal(
      getTileFertility(tile),
      expected,
      `baseline fertility at ${tile.x},${tile.y} (${tile.terrain}/${tile.cover})`
    );
  }
});

test('vacuum, cold and extreme heat resolve conflicts and shape the generated world', () => {
  // Vacuum: no precipitation, fresh-water target, no open water/rivers.
  const vacuumConfig = baseConfig({
    seed: 31,
    atmosphere: 'none',
    waterQuality: 'toxic',
    precipitation: 0.8,
    moisture: 0.6,
  });
  const vacuumResolved = resolvePlanetConfig(vacuumConfig);
  assert.equal(vacuumResolved.planet.precipitation, 0);
  assert.equal(vacuumResolved.planet.waterQuality, 'fresh');
  assert.ok(vacuumResolved.clampedFields.some((f) => f.field === 'precipitation'));
  assert.ok(vacuumResolved.clampedFields.some((f) => f.field === 'waterQuality'));
  const vacuumWorld = generatePlanetWorld(vacuumConfig);
  assert.equal(vacuumWorld.planet.precipitation, 0);
  assert.equal(vacuumWorld.tiles.some((t) => t.terrain === 0), false, 'vacuum has no open water');
  assert.equal(vacuumWorld.riverEdges.length, 0, 'vacuum has no rivers');
  assert.equal(vacuumWorld.tiles.every((t) => (t.precipitation ?? 0) === 0), true);

  // Cold: ice class freezes surface water and river edges, and puts ice cover on land.
  // Use a thin atmosphere so the world is not a vacuum (vacuum forbids open water).
  const iceWorld = generatePlanetWorld(
    baseConfig({ seed: 1, planetClass: 'ice', atmosphere: 'thin' })
  );
  assert.ok(iceWorld.planet.baseTemperatureC < -5);
  assert.ok(iceWorld.tiles.some((t) => t.frozen), 'cold world has frozen water');
  assert.ok(iceWorld.tiles.some((t) => t.cover === 'ice'), 'cold world has ice cover');
  assert.ok(iceWorld.tiles.filter((t) => t.frozen).every((t) => t.terrain === 0 || t.hasRiver));
  assert.equal(
    iceWorld.report.riverStats.frozenEdges,
    iceWorld.report.riverStats.totalEdges,
    'all cold-world river edges are frozen'
  );

  // Extreme heat + dryness: precipitation collapses to the minimum and is recorded.
  const hotDryConfig = baseConfig({
    seed: 77,
    planetClass: 'desert',
    solarOutput: 2.5,
    atmosphere: 'toxic',
    precipitation: 0.5,
    moisture: 0.05,
  });
  const hotDry = resolvePlanetConfig(hotDryConfig);
  assert.ok(hotDry.planet.baseTemperatureC >= 35);
  assert.ok(hotDry.planet.precipitation <= EXTREME_HEAT_PRECIPITATION_MAX);
  assert.ok(
    hotDry.clampedFields.some(
      (f) => f.field === 'precipitation' && f.to === EXTREME_HEAT_PRECIPITATION_MAX
    )
  );
  const hotDryWorld = generatePlanetWorld(hotDryConfig);
  assert.ok(hotDryWorld.planet.precipitation <= EXTREME_HEAT_PRECIPITATION_MAX);
  const avgTilePrecip =
    hotDryWorld.tiles.reduce((sum, t) => sum + (t.precipitation ?? 0), 0) /
    hotDryWorld.tiles.length;
  assert.ok(avgTilePrecip <= 0.03, `hot dry tile precipitation too high: ${avgTilePrecip}`);

  // High gravity also records its ridge compression in the generator report.
  const highGravityWorld = generatePlanetWorld(
    baseConfig({ seed: 9, gravity: 1.8 })
  );
  assert.ok(
    highGravityWorld.report.clampedFields.some((f) => f.field === 'ridgeHeight'),
    'high gravity ridge clamp recorded'
  );
});

test('resolvePhysicsConflicts records low-gravity breathable and vacuum-water clamps', () => {
  const base = resolvePlanetConfig(baseConfig({ seed: 3 })).planet;

  const lowG = resolvePhysicsConflicts({
    ...base,
    gravity: 0.4,
    atmosphere: 'breathable',
  });
  assert.equal(lowG.planet.atmosphere, 'thin');
  assert.ok(
    lowG.clampedFields.some(
      (f) => f.field === 'atmosphere' && f.from === 'breathable' && f.to === 'thin'
    )
  );

  const lowGConfig = resolvePlanetConfig(baseConfig({ seed: 3, gravity: 0.4 }));
  assert.equal(lowGConfig.planet.atmosphere, 'thin');
  assert.ok(lowGConfig.clampedFields.some((f) => f.field === 'atmosphere'));

  const vacuum = resolvePhysicsConflicts({
    ...base,
    atmosphere: 'none',
    precipitation: 0.6,
    waterQuality: 'toxic',
  });
  assert.equal(vacuum.planet.precipitation, 0);
  assert.equal(vacuum.planet.waterQuality, 'fresh');
  assert.ok(vacuum.clampedFields.some((f) => f.field === 'precipitation'));
  assert.ok(vacuum.clampedFields.some((f) => f.field === 'waterQuality'));

  // Explicit breathable override is respected (only non-explicit is clamped).
  const explicit = resolvePlanetConfig(
    baseConfig({ seed: 3, gravity: 0.4, atmosphere: 'breathable' })
  );
  assert.equal(explicit.planet.atmosphere, 'breathable');
});

test('generated terrain honors passability, cover compatibility, timber, ruins and river cache invariants', () => {
  // Cover compatibility matrix.
  assert.equal(isCoverCompatible(0, 'none'), true);
  assert.equal(isCoverCompatible(0, 'forest'), false);
  assert.equal(isCoverCompatible(1, 'forest'), true);
  assert.equal(isCoverCompatible(1, 'swamp'), true);
  assert.equal(isCoverCompatible(1, 'arid'), true);
  assert.equal(isCoverCompatible(1, 'ice'), true);
  assert.equal(isCoverCompatible(2, 'forest'), true);
  assert.equal(isCoverCompatible(3, 'forest'), false);
  assert.equal(isCoverCompatible(3, 'arid'), true);
  assert.equal(isCoverCompatible(3, 'ice'), true);
  assert.equal(isCoverCompatible(4, 'arid'), false);
  assert.equal(isCoverCompatible(4, 'ice'), true);
  assert.equal(TERRAIN_NAMES[0].length > 0 && TERRAIN_NAMES[4].length > 0, true);
  assert.deepEqual([...FOREST_COVER_THRESHOLDS], [0, 1, 5000, 10000]);

  for (const planetClass of CLASSES) {
    const world = generatePlanetWorld(baseConfig({ seed: 321, planetClass }));
    const riverSet = new Set(world.riverEdges);
    let sawRuins = false;
    for (const tile of world.tiles) {
      if (tile.terrain === 0 || tile.terrain === 3 || tile.terrain === 4) {
        assert.equal(
          isTilePassable(tile),
          false,
          `${planetClass}: impassable terrain ${tile.terrain} at ${tile.x},${tile.y}`
        );
      }
      assert.equal(
        isCoverCompatible(tile.terrain, tile.cover),
        true,
        `${planetClass}: incompatible cover at ${tile.x},${tile.y}`
      );
      if (tile.terrain === 0) assert.equal(tile.cover, 'none');
      if (tile.cover === 'forest') {
        assert.ok((tile.forestTimber ?? 0) > 0, 'forest has timber');
        assert.ok(getForestCoverLevel(tile) >= 1, 'forest level derives from timber');
      } else {
        assert.equal(tile.forestTimber, undefined, 'timber exists only on forest cover');
      }
      if (tile.ruins) {
        sawRuins = true;
        assert.equal(tile.cover, 'none', 'ruins are not overwritten by cover');
        assert.equal(tile.forestTimber, undefined);
        assert.ok(tile.terrain === 1 || tile.terrain === 2, 'ruins on passable land');
      }
      if (tile.shape === 'lake') assert.equal(tile.terrain, 0);
      if (tile.shape === 'dry_channel') assert.notEqual(tile.terrain, 0);
      assert.equal(
        Boolean(tile.hasRiver),
        tileHasRiver(riverSet, tile.x, tile.y, world.width, world.height),
        `${planetClass}: cached hasRiver matches riverEdges`
      );
    }
    assert.ok(sawRuins, `${planetClass}: expected generated ruins`);
    assert.equal(world.report.invalidTiles.length, 0);
    assert.ok(world.report.startChecks.every((c) => c.ok));
    assert.equal(world.report.unreachableSpawns.length, 0);
    assert.ok(
      world.report.riverStats.totalEdges === 0 ||
        world.tiles.some((t) => t.shape === 'lake' || t.shape === 'dry_channel' || t.terrain === 0)
    );
  }
});

test('season index advances strictly every PLANET_SEASON_LENGTH_TURNS world turns', () => {
  const state = makePlayState();
  state.planet = {
    ...state.planet,
    seasons: 4,
    seasonTemperatures: [20, 10, -10, -20],
  };
  state.seasonIndex = 0;
  state.turn = PLANET_SEASON_LENGTH_TURNS;
  const next = gameReducer(state, { type: 'END_TURN' });
  assert.equal(next.turn, PLANET_SEASON_LENGTH_TURNS + 1);
  assert.equal(next.seasonIndex, 1);

  const mid = makePlayState();
  mid.planet = { ...mid.planet, seasons: 4, seasonTemperatures: [20, 10, -10, -20] };
  mid.seasonIndex = 0;
  mid.turn = PLANET_SEASON_LENGTH_TURNS - 1;
  const midNext = gameReducer(mid, { type: 'END_TURN' });
  assert.equal(midNext.turn, PLANET_SEASON_LENGTH_TURNS);
  assert.equal(midNext.seasonIndex, 0);
});

test('terran baseline multipliers stay neutral; winter and hazards cut open farms but not hydroponics', () => {
  const state = makePlayState();
  const planet = state.planet;
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  const tile = state.tiles.find(
    (t) => t.terrain === 1 && t.cover === 'none' && !t.ruins && !t.hasRiver
  ) ?? state.tiles[0];
  tile.terrain = 1;
  tile.cover = 'none';
  tile.fertility = 1;
  tile.hazards = { rad: 0, toxin: 0, volcanic: 0, acid: 0 };
  tile.frozen = false;
  const latitude = Math.abs((city.y / (state.height - 1)) * 2 - 1);

  assert.equal(getSolarEfficiency(planet), 1);
  assert.equal(getWaterQualityMult(planet), 1);
  assert.equal(getOpenFarmMultiplier(state, tile), 1);
  assert.equal(getUnitGravityMobilityMult(planet), 1);
  assert.equal(getGravityBuildCostMult(planet), 1);
  assert.equal(getHazardBuildCostMult(planet), 1);
  assert.equal(getBuildCostMult(planet), 1);
  assert.equal(getHeatDemandMult(state, city), 0.75 + latitude * 0.35);
  assert.equal(evaluateAssetSite(state, city, 'farm', tile).siteMult, 1);
  assert.equal(evaluateAssetSite(state, city, 'hydroponics', tile).siteMult, 1);

  state.planet = {
    ...state.planet,
    seasons: 4,
    seasonTemperatures: [20, 10, -10, -20],
    rhl: 0.9,
    bhl: 0.9,
  };
  state.seasonIndex = 0;
  const warmFarm = evaluateAssetSite(state, city, 'farm', tile);
  const warmHydro = evaluateAssetSite(state, city, 'hydroponics', tile);
  state.seasonIndex = 3;
  const winterFarm = evaluateAssetSite(state, city, 'farm', tile);
  const winterHydro = evaluateAssetSite(state, city, 'hydroponics', tile);
  assert.ok(winterFarm.siteMult < warmFarm.siteMult * 0.5);
  assert.ok(winterFarm.siteMult < warmHydro.siteMult);
  assert.equal(winterHydro.siteMult, warmHydro.siteMult);
  assert.equal(winterHydro.valid, true);
  assert.ok(warmFarm.siteMult < 1, 'rhl/bhl cut open farms');
  assert.equal(warmHydro.siteMult, 1, 'hydroponics ignores rhl/bhl');

  state.seasonIndex = 0;
  state.planet = { ...state.planet, rhl: 0, bhl: 0, waterQuality: 'toxic' };
  const toxicFarm = evaluateAssetSite(state, city, 'farm', tile);
  const toxicHydro = evaluateAssetSite(state, city, 'hydroponics', tile);
  assert.equal(toxicFarm.valid, false);
  assert.equal(toxicFarm.siteMult, 0);
  assert.equal(toxicHydro.valid, true);
  assert.equal(toxicHydro.siteMult, 1);
});

test('class axes change solar, water quality, heating, gravity build and unit mobility', () => {
  const baseline = resolvePlanetConfig(baseConfig()).planet;
  const hot: ResolvedPlanet = { ...baseline, solarOutput: 2, solarEfficiency: 0.7 };
  assert.equal(getSolarEfficiency(hot), 0.7);
  const volcanicPlanet = resolvePlanetConfig(
    baseConfig({ seed: 12, planetClass: 'volcanic', solarOutput: 2.5 })
  ).planet;
  assert.ok(getSolarEfficiency(volcanicPlanet) <= 0.75, 'volcanic/toxic veil caps solar');

  const cold: ResolvedPlanet = {
    ...baseline,
    planetClass: 'ice',
    gravity: 1.8,
    solarOutput: 0.6,
    solarEfficiency: 0.5,
    atmosphere: 'thin',
    waterQuality: 'brackish',
    hazardExposure: 1.8,
    baseTemperatureC: -30,
    seasonTemperatures: [-30],
  };
  assert.equal(getWaterQualityMult(cold), 0.75);
  assert.equal(getWaterQualityMult({ ...cold, waterQuality: 'toxic' }), 0.4);
  assert.equal(getWaterQualityMult({ ...cold, waterQuality: 'fresh' }), 1);
  assert.ok(getGravityBuildCostMult(cold) > 1);
  assert.ok(getHazardBuildCostMult(cold) > 1);
  assert.ok(getBuildCostMult(cold) > 1);
  assert.ok(getUnitGravityMobilityMult(cold) < 1);

  const state = makePlayState();
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  const warmHeat = getHeatDemandMult(state, city);
  state.planet = cold;
  const coldHeat = getHeatDemandMult(state, city);
  assert.ok(coldHeat > warmHeat, 'cold climate increases heating demand');

  const baseModel = buildModelStats({
    id: 'm-base',
    lineageId: 'lin-base',
    faction: 0,
    chassis: 'tank',
    weaponTier: 1,
    armorTier: 1,
    mobilityTier: 1,
    designRoll: 1,
    fieldXp: 0,
    designVersion: 1,
  });
  const heavyModel = buildModelStats({
    id: 'm-heavy',
    lineageId: 'lin-heavy',
    faction: 0,
    chassis: 'tank',
    weaponTier: 1,
    armorTier: 1,
    mobilityTier: 1,
    designRoll: 1,
    fieldXp: 0,
    designVersion: 1,
    gravityMobilityMult: getUnitGravityMobilityMult(cold),
    buildCostMult: 1.5,
  });
  assert.ok(heavyModel.mv < baseModel.mv);
  assert.ok(heavyModel.fuelPerMove < baseModel.fuelPerMove);
  assert.ok((heavyModel.cost.derived?.credits ?? 0) > (baseModel.cost.derived?.credits ?? 0));
  assert.equal(heavyModel.cost.derived?.steel, baseModel.cost.derived?.steel);

  // Hydroponics catalog: 5x farm energy, 1/5 farm water, expensive inputs.
  const farm = SECTOR_DEFS.farm;
  const hydro = SECTOR_DEFS.hydroponics;
  assert.equal(hydro.energyNeedPerUnit, 1.0);
  assert.equal(hydro.inputsPerUnit.water, 0.08);
  assert.ok(hydro.inputsPerUnit.water! * 5 <= farm.inputsPerUnit.water! + 1e-9);
  assert.ok(hydro.setupCostCents > farm.setupCostCents);
  assert.ok(hydro.baseUnitCostCents > farm.baseUnitCostCents);
  assert.ok((hydro.steelPer10Units ?? 0) > 0);
  assert.ok((hydro.hitechPer10Units ?? 0) > 0);
  assert.ok(hydro.effects.some((e) => e.id === 'closedAgriculture'));
});

test('construction surcharge applies only to credits and extra credits reach citizens without drift', () => {
  const state = makePlayState();
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  const tile = state.tiles.find(
    (t) => t.terrain === 1 && t.cover === 'none' && !t.ruins
  ) ?? state.tiles[0];
  tile.fertility = 1;
  tile.hazards = { rad: 0, toxin: 0, volcanic: 0, acid: 0 };
  const asset = state.assets.find(
    (a) => a.cityId === city.id && a.sector === 'farm' && a.units > 0
  );
  assert.ok(asset, 'expected a starter farm asset');

  const basePreview = computeCityPropertyPreview(state, city, 'farm', tile);
  const baseMat = computeAssetMaterialCost('farm', 1, false, 1, 1);
  state.planet = {
    ...state.planet,
    gravity: 1.6,
    hazardExposure: 1.5,
  };
  const surchargePreview = computeCityPropertyPreview(state, city, 'farm', tile);
  const surchargeMat = computeAssetMaterialCost('farm', 1, false, 1, 1);
  assert.ok(surchargePreview.expandUnitCostCents > basePreview.expandUnitCostCents);
  assert.ok(surchargePreview.openCost.totalCents > basePreview.openCost.totalCents);
  assert.deepEqual(surchargeMat, baseMat, 'construction materials are not surcharged');

  const moneyBefore = sumAllMoneyCents(state);
  const result = expandAssetForOwner(state, asset!.id, 1, 'state');
  assert.equal(result.ok, true, result.reason);
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'surcharge keeps total money conserved');
  const wageEntry = (state.lastTransferLedger ?? []).find((e) =>
    e.reason.startsWith(`expand_asset:${asset!.id}`) ||
    e.reason.startsWith(`staged_expand:${asset!.id}`)
  );
  assert.ok(wageEntry, 'surcharged credits are paid as builder wages');
});

test('visual theme is deterministic, valid, seed-varied and reproduces the historical moderate archetype', () => {
  for (const planetClass of CLASSES) {
    const { planet } = resolvePlanetConfig(baseConfig({ seed: 4242, planetClass }));
    const a = resolvePlanetVisualTheme(planet, 4242);
    const b = resolvePlanetVisualTheme(planet, 4242);
    assert.deepEqual(a, b);
    assert.equal(isValidPlanetVisualTheme(a), true, `${planetClass} invalid theme`);
    assert.ok(a.signature.length > 0);
  }

  for (const planetClass of CLASSES) {
    const themes = [11, 22, 33, 44].map((seed) => {
      const { planet } = resolvePlanetConfig(baseConfig({ seed, planetClass }));
      return resolvePlanetVisualTheme(planet, seed);
    });
    assert.equal(new Set(themes.map((t) => t.signature)).size, themes.length);
    assert.ok(
      new Set(
        themes.map(
          (t) =>
            `${t.terrainColors[1]}|${t.waterShallow}|${t.forest.deciduousHue}`
        )
      ).size > 1
    );
  }

  // The moderate terran archetype palette itself matches the historical renderer constants.
  const moderate = PLANET_VISUAL_ARCHETYPES.terran.find((a) => a.id === 'moderate');
  assert.ok(moderate, 'moderate terran archetype exists');
  assert.deepEqual(paletteFields(moderate!), paletteFields(getTerranModeratePalette()));
  assert.equal(moderate!.terrainColors[1], '#778B56');
  assert.equal(moderate!.waterDeep, '#2D4456');
  assert.equal(moderate!.river.main, '#446476');

  // ...but not every terran seed replicates that palette (seed chemistry varies).
  const terran = resolvePlanetConfig(baseConfig({ seed: 5 })).planet;
  const terranThemes = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
    resolvePlanetVisualTheme(terran, seed)
  );
  assert.ok(
    terranThemes.some((t) => t.terrainColors[1] !== moderate!.terrainColors[1]),
    'terran themes vary across seeds'
  );
});

test('visual theme changes with liquidKind/waterQuality/cold and is persisted in game state and saves', () => {
  const { planet } = resolvePlanetConfig(baseConfig({ seed: 7 }));
  const fresh = resolvePlanetVisualTheme(planet, 7);
  const brackish = resolvePlanetVisualTheme({ ...planet, waterQuality: 'brackish' }, 7);
  const toxic = resolvePlanetVisualTheme({ ...planet, waterQuality: 'toxic' }, 7);
  const lava = resolvePlanetVisualTheme({ ...planet, liquidKind: 'lava' }, 7);
  const acid = resolvePlanetVisualTheme({ ...planet, liquidKind: 'acid' }, 7);
  const cold = resolvePlanetVisualTheme({ ...planet, baseTemperatureC: -35 }, 7);

  assert.notEqual(fresh.waterShallow, brackish.waterShallow);
  assert.notEqual(fresh.waterShallow, toxic.waterShallow);
  assert.notEqual(fresh.waterDeep, lava.waterDeep);
  assert.equal(lava.lavaGlow, true);
  assert.notEqual(fresh.waterDeep, acid.waterDeep);
  assert.notEqual(fresh.waterShallow, cold.waterShallow);
  assert.notEqual(fresh.river.main, cold.river.main);

  const config = baseConfig({ seed: 55, planetClass: 'terran' });
  const setup = createSetupState(config);
  const expectedTheme = resolvePlanetVisualTheme(
    setup.planet,
    setup.config.seed,
    summarizePlanetDeposits(setup.tiles)
  );
  assert.deepEqual(setup.planetVisualTheme, expectedTheme);
  const play = startGameState(setup);
  assert.deepEqual(play.planetVisualTheme, setup.planetVisualTheme);
  const restored = JSON.parse(JSON.stringify(play)) as GameState;
  assert.deepEqual(restored.planetVisualTheme, play.planetVisualTheme);
  assert.deepEqual(restored.planet, play.planet);
  assert.deepEqual(restored.planetReport, play.planetReport);
});

test('theme, cover, frozen, liquid and season change raster, forest and river cache keys', () => {
  const { planet } = resolvePlanetConfig(baseConfig({ seed: 5 }));
  const themeA = resolvePlanetVisualTheme(planet, 5);
  const themeB = resolvePlanetVisualTheme(planet, 6);
  const plain = makeTile({ terrain: 1, cover: 'none', frozen: false });
  const forest = makeTile({ terrain: 1, cover: 'forest', forestTimber: 6000, forestMaxTimber: 6000, frozen: false });
  const frozen = makeTile({ terrain: 1, cover: 'none', frozen: true });

  assert.notEqual(computeTerrainHash([plain]), computeTerrainHash([forest]));
  assert.notEqual(computeTerrainHash([plain]), computeTerrainHash([frozen]));

  const keyBase = buildTerrainCacheKey({
    seed: 5,
    width: 1,
    height: 1,
    tiles: [plain],
    theme: themeA,
    seasonIndex: 0,
    liquidKind: 'water',
  });
  assert.notEqual(
    keyBase,
    buildTerrainCacheKey({
      seed: 5,
      width: 1,
      height: 1,
      tiles: [plain],
      theme: themeB,
      seasonIndex: 0,
      liquidKind: 'water',
    })
  );
  assert.notEqual(
    keyBase,
    buildTerrainCacheKey({
      seed: 5,
      width: 1,
      height: 1,
      tiles: [forest],
      theme: themeA,
      seasonIndex: 0,
      liquidKind: 'water',
    })
  );
  assert.notEqual(
    keyBase,
    buildTerrainCacheKey({
      seed: 5,
      width: 1,
      height: 1,
      tiles: [frozen],
      theme: themeA,
      seasonIndex: 0,
      liquidKind: 'water',
    })
  );
  assert.notEqual(
    keyBase,
    buildTerrainCacheKey({
      seed: 5,
      width: 1,
      height: 1,
      tiles: [plain],
      theme: themeA,
      seasonIndex: 1,
      liquidKind: 'water',
    })
  );
  assert.notEqual(
    keyBase,
    buildTerrainCacheKey({
      seed: 5,
      width: 1,
      height: 1,
      tiles: [plain],
      theme: themeA,
      seasonIndex: 0,
      liquidKind: 'lava',
    })
  );

  const riverBase = buildRiverNetwork([], [plain], 1, 1, 5, themeA, 0);
  const riverTheme = buildRiverNetwork([], [plain], 1, 1, 5, themeB, 0);
  const riverSeason = buildRiverNetwork([], [plain], 1, 1, 5, themeA, 1);
  const riverFrozen = buildRiverNetwork([], [frozen], 1, 1, 5, themeA, 0);
  assert.notEqual(riverBase.key, riverTheme.key);
  assert.notEqual(riverBase.key, riverSeason.key);
  assert.notEqual(riverBase.key, riverFrozen.key);

  // Forest layer cache invalidation by theme, season and cover hash.
  const tilesA = [
    makeTile({ x: 0, y: 0 }),
    makeTile({ x: 1, y: 0 }),
    makeTile({ x: 0, y: 1 }),
    makeTile({ x: 1, y: 1 }),
  ];
  const forestTiles = tilesA.map((t, i) =>
    i === 0 ? { ...t, cover: 'forest' as const, forestTimber: 6000, forestMaxTimber: 6000 } : t
  );
  const fakeState = {
    width: 2,
    height: 2,
    config: { seed: 5 },
    tiles: tilesA,
    planetVisualTheme: themeA,
    seasonIndex: 0,
  } as unknown as GameState;
  const forestHash = computeTerrainHash(tilesA);
  const forestBase = syncForestLayerCache(null, fakeState, forestHash);
  const forestSeason = syncForestLayerCache(
    forestBase,
    { ...fakeState, seasonIndex: 1 } as GameState,
    forestHash
  );
  assert.notEqual(forestSeason, forestBase);
  assert.equal(forestSeason.seasonIndex, 1);
  const forestTheme = syncForestLayerCache(
    forestBase,
    { ...fakeState, planetVisualTheme: themeB } as GameState,
    forestHash
  );
  assert.notEqual(forestTheme, forestBase);
  assert.equal(forestTheme.themeSignature, themeB.signature);
  const forestCover = syncForestLayerCache(
    forestBase,
    { ...fakeState, tiles: forestTiles } as GameState,
    computeTerrainHash(forestTiles)
  );
  assert.notEqual(forestCover.terrainHash, forestBase.terrainHash);
  assert.equal(forestCover.forestMask[0], 1);
});
