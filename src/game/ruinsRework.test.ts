import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PRE_FALL_POP_MAX,
  PRE_FALL_POP_MIN,
  RECYCLER_OUTPUT_PER_UNIT,
  RECYCLER_RUIN_DEPLETION_PER_OUTPUT,
  RUINS_TERRAIN_THRESHOLD,
  clampPreFallPopulation,
  computeRuinsDepositTotal,
  getRecyclerAdjacencyBonusFromCount,
  getRecyclerRadius,
  preFallPopulationFactor,
  rollLogPreFallPopulation,
} from './constants';
import {
  getTileConcealMult,
  getTileDefenseMult,
  getTileEntrenchBase,
  hasRuinCombatBonus,
  isTilePassable,
} from './terrainModel';
import {
  MICRO_HEX_CELLS_BY_ID,
  computeHexBuildingLayout,
} from './buildingFamilies';
import { hexDistance, hexKey, getNeighbors } from './hexMath';
import { generatePlanetWorld } from './planetGen';
import {
  getActiveRuinsTilesInRadius,
  getRecyclerAdjacencyBonus,
  runCityPropertyTurn,
} from './propertyEconomy';
import { createSetupState, gameReducer } from './reducer';
import { syncDisplayCreditsFromCents } from './money';
import type { HexTile, PlanetConfig, RuinsDeposit } from './types';

function makeEmptyRuins(overrides: Partial<RuinsDeposit> = {}): RuinsDeposit {
  const base: RuinsDeposit = {
    credits: 0,
    creditsCents: 0,
    steel: 0,
    iron: 0,
    fuel: 0,
    rare: 0,
    water: 0,
    food: 0,
    hitech: 0,
    maxTotal: 0,
    ...overrides,
  };
  base.maxTotal =
    base.maxTotal > 0 ? base.maxTotal : Math.max(1, computeRuinsDepositTotal(base));
  return base;
}

function makeConfig(overrides: Partial<PlanetConfig> = {}): PlanetConfig {
  return {
    seed: 12345,
    size: 1,
    planetClass: 'terran',
    water: 1,
    climate: 1,
    ruggedness: 1,
    players: 1,
    debugLogEnabled: false,
    noEnemies: false,
    noNeutrals: false,
    ...overrides,
  };
}

function countLandDeposits(world: ReturnType<typeof generatePlanetWorld>): number {
  return world.tiles.reduce((acc, t) => acc + (t.deposit ? 1 : 0), 0);
}

function countWaterDeposits(world: ReturnType<typeof generatePlanetWorld>): number {
  return world.tiles.reduce((acc, t) => acc + (t.deposit?.type === 'water' ? 1 : 0), 0);
}

function countPassableLand(world: ReturnType<typeof generatePlanetWorld>): number {
  return world.tiles.filter((t) => isTilePassable(t) && t.cover !== 'ice').length;
}

function countRuinsTiles(world: ReturnType<typeof generatePlanetWorld>): number {
  return world.tiles.filter((t) => Boolean(t.ruins)).length;
}

function countRuinsTerrainTiles(world: ReturnType<typeof generatePlanetWorld>): number {
  return world.tiles.filter((t) => hasRuinCombatBonus(t)).length;
}

test('pre-fall population logarithmic scaling and clamping bounds', () => {
  assert.equal(clampPreFallPopulation(100), PRE_FALL_POP_MIN);
  assert.equal(clampPreFallPopulation(10_000_000_000_000), PRE_FALL_POP_MAX);
  assert.equal(preFallPopulationFactor(PRE_FALL_POP_MIN), 0);
  assert.equal(preFallPopulationFactor(PRE_FALL_POP_MAX), 1);

  const mid = Math.sqrt(PRE_FALL_POP_MIN * PRE_FALL_POP_MAX);
  const midT = preFallPopulationFactor(mid);
  assert.ok(Math.abs(midT - 0.5) < 0.01, `expected geometric mean near 0.5, got ${midT}`);

  // Monotonic across decades
  const samples = [750_000, 5_000_000, 50_000_000, 1_000_000_000, 50_000_000_000, 1_000_000_000_000];
  for (let i = 1; i < samples.length; i++) {
    assert.ok(
      preFallPopulationFactor(samples[i]) > preFallPopulationFactor(samples[i - 1]),
      `expected monotonic increase at ${samples[i]}`
    );
  }

  // Log-uniform randomizer stays strictly inside [min, max]
  let s = 42;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < 50; i++) {
    const val = rollLogPreFallPopulation(rng);
    assert.ok(val >= PRE_FALL_POP_MIN && val <= PRE_FALL_POP_MAX);
  }
});

test('ruins are a separate layer with combat bonuses above 5000 and none at or below 5000', () => {
  const tile: HexTile = {
    x: 2,
    y: 2,
    terrain: 1,
    cover: 'none',
    hazards: { rad: 0, toxin: 0, volcanic: 0, acid: 0 },
    owner: -1,
    regionCityId: null,
    deposit: null,
    road: 0,
    roadProject: null,
    buildings: [],
    buildingProjects: [],
    ruins: makeEmptyRuins({ steel: 5100 }),
  };
  const baseDefense = getTileDefenseMult({ ...tile, ruins: null });
  const baseConceal = getTileConcealMult({ ...tile, ruins: null });
  const baseEntrench = getTileEntrenchBase({ ...tile, ruins: null });

  assert.equal(tile.terrain, 1, 'ruins must not alter base terrain');
  assert.equal(hasRuinCombatBonus(tile), true);
  assert.ok(getTileDefenseMult(tile) > baseDefense);
  assert.ok(getTileConcealMult(tile) > baseConceal);
  assert.ok(getTileEntrenchBase(tile) > baseEntrench);

  tile.ruins!.steel = RUINS_TERRAIN_THRESHOLD;
  assert.equal(hasRuinCombatBonus(tile), false);
  assert.equal(getTileDefenseMult(tile), baseDefense, 'bonus ends at exactly 5000');
  assert.equal(getTileConcealMult(tile), baseConceal);
  assert.equal(getTileEntrenchBase(tile), baseEntrench);

  tile.ruins!.steel = 1200;
  assert.equal(hasRuinCombatBonus(tile), false);
  assert.equal(tile.terrain, 1, 'below 5000 ruins remain on the separate layer');
  assert.equal(computeRuinsDepositTotal(tile.ruins), 1200);
});

test('higher pre-fall population scales ruins coverage, cuts all deposits including water, and caps player city pop', () => {
  const lowWorld = generatePlanetWorld(makeConfig({ seed: 777, preFallPopulation: PRE_FALL_POP_MIN }));
  const midWorld = generatePlanetWorld(makeConfig({ seed: 777, preFallPopulation: 1_000_000_000 }));
  const maxWorld = generatePlanetWorld(makeConfig({ seed: 777, preFallPopulation: PRE_FALL_POP_MAX }));

  const lowRuins = countRuinsTiles(lowWorld);
  const midRuins = countRuinsTiles(midWorld);
  const maxRuins = countRuinsTiles(maxWorld);
  const maxPassable = countPassableLand(maxWorld);

  assert.ok(midRuins > lowRuins, `expected mid ruins (${midRuins}) > low ruins (${lowRuins})`);
  assert.ok(maxRuins > midRuins, `expected max ruins (${maxRuins}) > mid ruins (${midRuins})`);
  assert.ok(
    maxRuins / Math.max(1, maxPassable) >= 0.75,
    `expected max pre-fall pop to cover most passable land, got ${maxRuins}/${maxPassable}`
  );
  assert.ok(countRuinsTerrainTiles(maxWorld) > countRuinsTerrainTiles(lowWorld));

  // Every ruin tile has precomputed cluster center and normalized direction vector
  for (const t of maxWorld.tiles) {
    if (!t.ruins) continue;
    assert.ok(Array.isArray(t.ruinClusterCenter), 'ruin tile must store ruinClusterCenter');
    assert.ok(t.ruinClusterDir, 'ruin tile must store ruinClusterDir');
    const len = Math.hypot(t.ruinClusterDir!.dx, t.ruinClusterDir!.dy);
    const isCenter =
      t.x === t.ruinClusterCenter![0] && t.y === t.ruinClusterCenter![1];
    if (isCenter) {
      assert.equal(len, 0);
    } else {
      assert.ok(Math.abs(len - 1) < 0.02, `expected unit dir vector, got len=${len}`);
    }
  }

  // Deposit reduction up to -70% across ALL deposits including water
  const lowDeps = countLandDeposits(lowWorld);
  const maxDeps = countLandDeposits(maxWorld);
  const lowWater = countWaterDeposits(lowWorld);
  const maxWater = countWaterDeposits(maxWorld);
  assert.ok(maxDeps < lowDeps, `expected max deposits (${maxDeps}) < low deposits (${lowDeps})`);
  assert.ok(
    maxDeps <= Math.ceil(lowDeps * 0.5),
    `expected strong reduction in deposits at 1T (${maxDeps} vs ${lowDeps})`
  );
  assert.ok(maxWater <= lowWater, `expected water deposits (${maxWater}) <= low (${lowWater})`);

  // Starting city population scales up with pre-fall population and player city stays <= 120k
  const avgCityPop = (w: typeof lowWorld) =>
    w.cities.reduce((sum, c) => sum + c.pop, 0) / Math.max(1, w.cities.length);
  assert.ok(avgCityPop(maxWorld) > avgCityPop(lowWorld));
  for (const c of maxWorld.cities) {
    if (c.owner === 0) {
      assert.ok(c.pop <= 120_000, `player city pop must be <= 120000, got ${c.pop}`);
    }
  }
});

test('dirt roads appear with higher pre-fall pop, stay absent near min, and may enter ruin clusters', () => {
  const minWorld = generatePlanetWorld(makeConfig({ seed: 909, preFallPopulation: PRE_FALL_POP_MIN }));
  const highWorld = generatePlanetWorld(makeConfig({ seed: 909, preFallPopulation: 50_000_000_000 }));

  const minRoadCount = Object.keys(minWorld.roadEdges).length;
  const highRoadCount = Object.keys(highWorld.roadEdges).length;

  const minCapKeys = new Set(minWorld.cities.filter((c) => c.owner >= 0).map((c) => hexKey(c.x, c.y)));
  const minWildRoads = Object.keys(minWorld.roadEdges).filter((edgeKey) => {
    const [aStr, bStr] = edgeKey.split('|');
    return !minCapKeys.has(aStr) && !minCapKeys.has(bStr);
  });
  assert.equal(minWildRoads.length, 0, `expected 0 inter-cluster wild roads at min pop, got ${minWildRoads.length}`);
  assert.ok(highRoadCount >= minRoadCount, 'expected more roads at high pre-fall pop');

  // Pre-fall broken dirt roads are allowed inside ruin clusters as well as
  // between them; every high-pop ruin cluster edge must reference real tiles.
  for (const edgeKey of Object.keys(highWorld.roadEdges)) {
    const [aStr, bStr] = edgeKey.split('|');
    const [ax, ay] = aStr.split(',').map(Number);
    const [bx, by] = bStr.split(',').map(Number);
    const ta = highWorld.tiles[ay * highWorld.width + ax];
    const tb = highWorld.tiles[by * highWorld.width + bx];
    assert.ok(ta && tb, `road edge ${edgeKey} must reference valid tiles`);
  }
});

test('recycler radius scales per 25 asset units and adjacency bonus caps at +60% and auto-resets', () => {
  assert.equal(getRecyclerRadius(1), 0);
  assert.equal(getRecyclerRadius(24), 0);
  assert.equal(getRecyclerRadius(25), 1);
  assert.equal(getRecyclerRadius(49), 1);
  assert.equal(getRecyclerRadius(50), 2);
  assert.equal(getRecyclerRadius(75), 3);

  assert.equal(getRecyclerAdjacencyBonusFromCount(0), 0);
  assert.equal(getRecyclerAdjacencyBonusFromCount(3), 0.3);
  assert.equal(getRecyclerAdjacencyBonusFromCount(6), 0.6);
  assert.equal(getRecyclerAdjacencyBonusFromCount(9), 0.6);

  const state = createSetupState(makeConfig({ seed: 555, preFallPopulation: PRE_FALL_POP_MIN }));
  const cx = 5;
  const cy = 5;
  const center = state.tiles[cy * state.width + cx];
  for (const t of state.tiles) t.ruins = null;
  center.ruins = makeEmptyRuins({ steel: 1000 });
  const neighbors = getNeighbors(cx, cy, state.width, state.height);
  for (const [nx, ny] of neighbors) {
    state.tiles[ny * state.width + nx].ruins = makeEmptyRuins({ steel: 800 });
  }

  assert.equal(getRecyclerAdjacencyBonus(state, center), 0.6);
  assert.equal(getActiveRuinsTilesInRadius(state, center, 0).length, 1);
  assert.equal(getActiveRuinsTilesInRadius(state, center, 1).length, 1 + neighbors.length);

  // Empty 3 neighbors -> bonus drops dynamically to +30%
  for (let i = 0; i < 3; i++) {
    const [nx, ny] = neighbors[i];
    state.tiles[ny * state.width + nx].ruins!.steel = 0;
  }
  assert.ok(Math.abs(getRecyclerAdjacencyBonus(state, center) - 0.3) < 1e-9);

  // Empty all neighbors -> bonus auto-resets to 0
  for (const [nx, ny] of neighbors) {
    state.tiles[ny * state.width + nx].ruins!.steel = 0;
  }
  assert.equal(getRecyclerAdjacencyBonus(state, center), 0);
});

test('overlapping recycler radii never double-spend shared ruin stock and conserve money', () => {
  let state = createSetupState(makeConfig({ seed: 612, preFallPopulation: PRE_FALL_POP_MIN }));
  state = gameReducer(state, { type: 'START_GAME' });
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  city.pop = 30000;
  city.privateEco.citizenCreditsCents = 2_000_000;
  city.privateEco.regionalPoolCents = 2_000_000;
  state.treasuryCents[faction] = 2_000_000;

  // Clear all ruins on the map so we test a controlled overlap scenario
  for (const t of state.tiles) {
    t.ruins = null;
  }

  const cityTile = state.tiles[city.y * state.width + city.x];
  const nbrs = getNeighbors(city.x, city.y, state.width, state.height);
  const sharedTile = state.tiles[nbrs[0][1] * state.width + nbrs[0][0]];
  const secondRecTile = state.tiles[nbrs[1][1] * state.width + nbrs[1][0]];

  // Both recyclers have radius 1 (25 units) and share `sharedTile`
  assert.ok(hexDistance(cityTile.x, cityTile.y, sharedTile.x, sharedTile.y, state.width) === 1);
  assert.ok(hexDistance(secondRecTile.x, secondRecTile.y, sharedTile.x, sharedTile.y, state.width) <= 2);

  // Place small shared iron stock directly on sharedTile (only 12 units available)
  sharedTile.ruins = makeEmptyRuins({ iron: 12, steel: 10, maxTotal: 6000 });
  sharedTile.terrain = 1;
  sharedTile.cover = 'none';
  // Give a small adjacent deposit >5000 on cityTile to verify ruin bonus threshold
  cityTile.ruins = makeEmptyRuins({ iron: 0, steel: 5050, maxTotal: 6000 });
  assert.equal(hasRuinCombatBonus(cityTile), true);

  // Place secondRecTile adjacent to sharedTile (distance 1 from sharedTile)
  const rec2Neighbors = getNeighbors(sharedTile.x, sharedTile.y, state.width, state.height);
  const altRec2Coords = rec2Neighbors.find(
    ([nx, ny]) => !(nx === cityTile.x && ny === cityTile.y)
  )!;
  const rec2Tile = state.tiles[altRec2Coords[1] * state.width + altRec2Coords[0]];

  state.assets = [
    {
      id: 'rec-overlap-a',
      cityId: city.id,
      hexId: hexKey(cityTile.x, cityTile.y),
      sector: 'recycler',
      units: 25,
      hardCap: 50,
      builtTurn: 1,
      cashCents: 100000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
    },
    {
      id: 'rec-overlap-b',
      cityId: city.id,
      hexId: hexKey(rec2Tile.x, rec2Tile.y),
      sector: 'recycler',
      units: 25,
      hardCap: 50,
      builtTurn: 1,
      cashCents: 100000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
    },
  ];
  syncDisplayCreditsFromCents(state);

  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  const maxPossibleIronOut = 12 / RECYCLER_RUIN_DEPLETION_PER_OUTPUT.iron;
  assert.ok(
    (summary.produced.iron ?? 0) <= maxPossibleIronOut + 0.05,
    `combined iron output (${summary.produced.iron}) must not exceed shared stock (${maxPossibleIronOut})`
  );
  assert.ok((sharedTile.ruins?.iron ?? 0) >= 0, 'ruin iron must never go negative');
  assert.ok(
    RECYCLER_OUTPUT_PER_UNIT.iron > 0,
    'sanity check recycler iron output rate positive'
  );
  assert.equal(state.lastMoneyDriftCents, 0, 'turn money drift must remain 0');
});

test('building layout keeps assets in center of ruins and shifts edge ruin micro-hexes toward cluster center', () => {
  const combined = computeHexBuildingLayout({ mine: 10, ruin: 900 });
  assert.ok(combined);
  const mineAlloc = combined.families.find((f) => f.family === 'mine');
  const ruinAlloc = combined.families.find((f) => f.family === 'ruin');
  assert.ok(mineAlloc && ruinAlloc);
  assert.ok(mineAlloc.cellIds.includes(18), 'asset must occupy center cell 18');
  assert.ok(!ruinAlloc.cellIds.includes(18), 'ruins must surround asset core, not overwrite center');

  const edgeRight = computeHexBuildingLayout({ ruin: 220 }, undefined, { dx: 1, dy: 0 });
  assert.ok(edgeRight);
  const avgX =
    edgeRight.families[0].cellIds.reduce((sum, id) => sum + MICRO_HEX_CELLS_BY_ID[id].cx, 0) /
    edgeRight.families[0].cellIds.length;
  assert.ok(avgX > 0, `expected ruin micro-hexes shifted toward +x cluster center, got avgX=${avgX}`);
});
