import assert from 'node:assert/strict';
import test from 'node:test';

import { computeTerrainHash, buildTerrainCacheKey } from '../components/terrainRenderer';
import { buildRiverNetwork } from '../components/satelliteRivers';
import { resolvePlanetConfig } from './planet/passport';
import {
  getTerranModeratePalette,
  isValidPlanetVisualTheme,
  resolvePlanetVisualTheme,
} from './planet/visualTheme';
import { createSetupState, startGameState } from './reducer';
import type { HexTile, PlanetClass } from './types';

const CLASSES: PlanetClass[] = [
  'terran',
  'desert',
  'volcanic',
  'oceanic',
  'ice',
  'barren',
  'jungle',
  'toxic',
];

function tile(overrides: Partial<HexTile> = {}): HexTile {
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

test('visual theme is deterministic for identical planet+seed and valid for all 8 classes', () => {
  for (const planetClass of CLASSES) {
    const { planet } = resolvePlanetConfig({
      seed: 4242,
      size: 1,
      planetClass,
      players: 1,
    });
    const a = resolvePlanetVisualTheme(planet, 4242);
    const b = resolvePlanetVisualTheme(planet, 4242);
    assert.deepEqual(a, b);
    assert.equal(isValidPlanetVisualTheme(a), true, `${planetClass} produced invalid colors`);
    assert.ok(a.signature.length > 0);
  }
});

test('moderate terran archetype reproduces historical renderer palette constants', () => {
  const palette = getTerranModeratePalette();
  assert.equal(palette.terrainColors[1], '#778B56');
  assert.equal(palette.terrainColors[2], '#848F5B');
  assert.equal(palette.terrainColors[3], '#6F6252');
  assert.equal(palette.terrainColors[4], '#706764');
  assert.equal(palette.coverColors.arid, '#CEAE74');
  assert.equal(palette.coverColors.ice, '#BCCCD2');
  assert.equal(palette.coverColors.swamp, '#4C5A45');
  assert.equal(palette.waterShallow, '#5C8A8A');
  assert.equal(palette.waterDeep, '#2D4456');
  assert.equal(palette.waterShore, '#A8C4BE');
  assert.equal(palette.beach, '#CEBC8C');
  assert.equal(palette.snow, '#E8ECEE');
  assert.equal(palette.rock, '#89847E');
  assert.equal(palette.forest.coniferHue, 98);
  assert.equal(palette.forest.coniferSat, 24);
  assert.equal(palette.forest.coniferLight, 22);
  assert.equal(palette.forest.deciduousHue, 68);
  assert.equal(palette.forest.deciduousSat, 28);
  assert.equal(palette.forest.deciduousLight, 31);
  assert.equal(palette.river.main, '#446476');
  assert.equal(palette.river.shallow, '#3E5C6C');
  assert.equal(palette.river.ice, '#5C7A8A');
});

test('one class across different seeds yields visibly different themes', () => {
  for (const planetClass of CLASSES) {
    const themes = [11, 22, 33, 44].map((seed) => {
      const { planet } = resolvePlanetConfig({
        seed,
        size: 1,
        planetClass,
        players: 1,
      });
      return resolvePlanetVisualTheme(planet, seed);
    });
    const uniqueSignatures = new Set(themes.map((t) => t.signature));
    assert.equal(uniqueSignatures.size, themes.length, `${planetClass} repeated a signature`);
    const colorKeys = themes.map(
      (t) => `${t.terrainColors[1]}|${t.terrainColors[2]}|${t.waterShallow}|${t.waterDeep}|${t.forest.deciduousHue}`
    );
    assert.ok(new Set(colorKeys).size > 1, `${planetClass} produced no visual seed variation`);
  }
});

test('liquidKind, waterQuality and cold climate change water/ice colors', () => {
  const { planet: waterPlanet } = resolvePlanetConfig({
    seed: 7,
    size: 1,
    planetClass: 'terran',
    players: 1,
    waterQuality: 'fresh',
  });
  const fresh = resolvePlanetVisualTheme(waterPlanet, 7);
  const brackish = resolvePlanetVisualTheme({ ...waterPlanet, waterQuality: 'brackish' }, 7);
  const toxic = resolvePlanetVisualTheme({ ...waterPlanet, waterQuality: 'toxic' }, 7);
  const lava = resolvePlanetVisualTheme({ ...waterPlanet, liquidKind: 'lava' }, 7);
  const acid = resolvePlanetVisualTheme({ ...waterPlanet, liquidKind: 'acid' }, 7);
  const cold = resolvePlanetVisualTheme({ ...waterPlanet, baseTemperatureC: -35 }, 7);

  assert.notEqual(fresh.waterShallow, brackish.waterShallow);
  assert.notEqual(fresh.waterShallow, toxic.waterShallow);
  assert.notEqual(fresh.waterDeep, lava.waterDeep);
  assert.equal(lava.lavaGlow, true);
  assert.notEqual(fresh.waterDeep, acid.waterDeep);
  assert.notEqual(fresh.waterShallow, cold.waterShallow);
  assert.notEqual(fresh.river.main, cold.river.main);
});

test('generated world theme is persisted into setup and play states', () => {
  const setup = createSetupState();
  const setupTheme = setup.planetVisualTheme;
  assert.equal(isValidPlanetVisualTheme(setupTheme), true);
  assert.equal(setupTheme.signature.length > 0, true);

  const play = startGameState(setup);
  assert.deepEqual(play.planetVisualTheme, setupTheme);
  const roundTrip = JSON.parse(JSON.stringify(play)) as typeof play;
  assert.deepEqual(roundTrip.planetVisualTheme, play.planetVisualTheme);
});

test('terrain/river cache keys change with theme, cover, frozen and season', () => {
  const { planet } = resolvePlanetConfig({ seed: 5, size: 1, planetClass: 'terran', players: 1 });
  const themeA = resolvePlanetVisualTheme(planet, 5);
  const themeB = resolvePlanetVisualTheme(planet, 6);
  const plain = tile({ terrain: 1, cover: 'none', frozen: false });
  const forest = tile({ terrain: 1, cover: 'forest', frozen: false });
  const frozen = tile({ terrain: 1, cover: 'none', frozen: true });

  assert.notEqual(computeTerrainHash([plain]), computeTerrainHash([forest]));
  assert.notEqual(computeTerrainHash([plain]), computeTerrainHash([frozen]));

  const keyA = buildTerrainCacheKey({
    seed: 5,
    width: 1,
    height: 1,
    tiles: [plain],
    theme: themeA,
    seasonIndex: 0,
  });
  const keyTheme = buildTerrainCacheKey({
    seed: 5,
    width: 1,
    height: 1,
    tiles: [plain],
    theme: themeB,
    seasonIndex: 0,
  });
  const keySeason = buildTerrainCacheKey({
    seed: 5,
    width: 1,
    height: 1,
    tiles: [plain],
    theme: themeA,
    seasonIndex: 1,
  });
  assert.notEqual(keyA, keyTheme);
  assert.notEqual(keyA, keySeason);

  const riverBase = buildRiverNetwork([], [plain], 1, 1, 5, themeA, 0);
  const riverTheme = buildRiverNetwork([], [plain], 1, 1, 5, themeB, 0);
  const riverSeason = buildRiverNetwork([], [plain], 1, 1, 5, themeA, 1);
  assert.notEqual(riverBase.key, riverTheme.key);
  assert.notEqual(riverBase.key, riverSeason.key);
});
