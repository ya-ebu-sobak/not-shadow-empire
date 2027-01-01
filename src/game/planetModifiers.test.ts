import assert from 'node:assert/strict';
import test from 'node:test';

import { PLANET_SEASON_LENGTH_TURNS, SECTOR_DEFS, computeAssetMaterialCost } from './constants';
import { buildModelStats, designNewModel } from './design';
import { sumAllMoneyCents } from './money';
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
  computeCityPropertyPreview,
  evaluateAssetSite,
  expandAssetForOwner,
} from './propertyEconomy';
import { createSetupState, gameReducer, startGameState } from './reducer';
import type { GameState, HexTile, ResolvedPlanet } from './types';

function makeTerran(seed = 42): GameState {
  const setup = createSetupState();
  setup.config.seed = seed;
  return startGameState(setup);
}

function plainTile(state: GameState): HexTile {
  const tile = state.tiles.find((t) => t.terrain === 1 && !t.deposit) ?? state.tiles[0];
  tile.terrain = 1;
  tile.cover = 'none';
  tile.fertility = 1;
  tile.hazards = { rad: 0, toxin: 0, volcanic: 0, acid: 0 };
  tile.frozen = false;
  return tile;
}

test('terran baseline multipliers stay exactly neutral', () => {
  const state = makeTerran();
  const planet = state.planet;
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  const tile = plainTile(state);
  const latitude = Math.abs((city.y / (state.height - 1)) * 2 - 1);

  assert.equal(planet.planetClass, 'terran');
  assert.equal(getSolarEfficiency(planet), 1);
  assert.equal(getWaterQualityMult(planet), 1);
  assert.equal(getOpenFarmMultiplier(state, tile), 1);
  assert.equal(getUnitGravityMobilityMult(planet), 1);
  assert.equal(getGravityBuildCostMult(planet), 1);
  assert.equal(getHazardBuildCostMult(planet), 1);
  assert.equal(getBuildCostMult(planet), 1);
  assert.equal(getHeatDemandMult(state, city), 0.75 + latitude * 0.35);
  assert.equal(evaluateAssetSite(state, city, 'farm', tile).siteMult, 1);
});

test('winter and hazards cut open farms while hydroponics ignores them', () => {
  const state = makeTerran();
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  const tile = plainTile(state);
  state.planet = {
    ...state.planet,
    seasons: 4,
    seasonTemperatures: [20, 10, -10, -20],
  };
  state.seasonIndex = 0;
  const summerFarm = evaluateAssetSite(state, city, 'farm', tile);
  const summerHydro = evaluateAssetSite(state, city, 'hydroponics', tile);
  assert.equal(summerFarm.valid, true);
  assert.equal(summerHydro.valid, true);
  assert.equal(summerHydro.siteMult, 1);

  state.seasonIndex = 3;
  const winterFarm = evaluateAssetSite(state, city, 'farm', tile);
  const winterHydro = evaluateAssetSite(state, city, 'hydroponics', tile);
  assert.ok(winterFarm.siteMult < summerFarm.siteMult * 0.5);
  assert.equal(winterHydro.siteMult, summerHydro.siteMult);
  assert.equal(winterHydro.valid, true);

  state.seasonIndex = 0;
  state.planet = { ...state.planet, rhl: 0.9, bhl: 0.9 };
  const hazardousFarm = evaluateAssetSite(state, city, 'farm', tile);
  const hazardousHydro = evaluateAssetSite(state, city, 'hydroponics', tile);
  assert.ok(hazardousFarm.siteMult < summerFarm.siteMult);
  assert.equal(hazardousHydro.siteMult, 1);

  state.planet = { ...state.planet, rhl: 0, bhl: 0, waterQuality: 'toxic' };
  const toxicFarm = evaluateAssetSite(state, city, 'farm', tile);
  const toxicHydro = evaluateAssetSite(state, city, 'hydroponics', tile);
  assert.equal(toxicFarm.valid, false);
  assert.equal(toxicFarm.siteMult, 0);
  assert.equal(toxicHydro.valid, true);
  assert.equal(toxicHydro.siteMult, 1);
});

test('class axes change solar, water quality, heating, gravity build and unit mobility', () => {
  const coldPlanet: ResolvedPlanet = {
    ...makeTerran().planet,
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
  assert.equal(getSolarEfficiency(coldPlanet), 0.5);
  assert.equal(getWaterQualityMult(coldPlanet), 0.75);
  assert.ok(getGravityBuildCostMult(coldPlanet) > 1);
  assert.ok(getHazardBuildCostMult(coldPlanet) > 1);
  assert.ok(getBuildCostMult(coldPlanet) > 1);
  assert.ok(getUnitGravityMobilityMult(coldPlanet) < 1);

  const state = makeTerran();
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  const warmHeat = getHeatDemandMult(state, city);
  state.planet = coldPlanet;
  const coldHeat = getHeatDemandMult(state, city);
  assert.ok(coldHeat > warmHeat);

  // Unit design applies gravity mobility once: lower gravity -> more AP/fuel per move,
  // higher gravity -> fewer AP, and the credit surcharge never touches materials.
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
    gravityMobilityMult: getUnitGravityMobilityMult(coldPlanet),
    buildCostMult: 1.5,
  });
  assert.ok(heavyModel.mv < baseModel.mv);
  assert.ok(heavyModel.fuelPerMove < baseModel.fuelPerMove);
  assert.ok((heavyModel.cost.derived?.credits ?? 0) > (baseModel.cost.derived?.credits ?? 0));
  assert.equal(heavyModel.cost.derived?.steel, baseModel.cost.derived?.steel);

  state.planet = { ...state.planet, gravity: 2.4, solarEfficiency: 0.4 };
  const designed = designNewModel(state, 0, {
    chassis: 'tank',
    weaponTier: 1,
    armorTier: 1,
    mobilityTier: 1,
  });
  assert.ok(designed.mv <= baseModel.mv);
});

test('hydroponics catalog uses 5x farm energy and 1/5 farm water', () => {
  const farm = SECTOR_DEFS.farm;
  const hydro = SECTOR_DEFS.hydroponics;
  assert.equal(hydro.energyNeedPerUnit, 1.0);
  assert.equal(hydro.inputsPerUnit.water, 0.08);
  assert.ok(hydro.inputsPerUnit.water! * 5 <= farm.inputsPerUnit.water! + 1e-9);
  assert.ok(hydro.setupCostCents > farm.setupCostCents);
  assert.ok(hydro.baseUnitCostCents > farm.baseUnitCostCents);
  assert.ok(hydro.steelPer10Units! > 0);
  assert.ok((hydro.hitechPer10Units ?? 0) > 0);
  assert.ok(hydro.outputPerUnit >= 2.5 && hydro.outputPerUnit <= 3.5);
  assert.ok(hydro.effects.some((e) => e.id === 'closedAgriculture'));
  assert.ok(
    hydro.placement.some((p) => p.kind === 'terrain') &&
      hydro.placement.some((p) => p.kind === 'nonUrban')
  );
});

test('build surcharge applies only to credits and extra credits are paid to citizens', () => {
  const state = makeTerran();
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  const tile = plainTile(state);
  const asset = state.assets.find(
    (a) => a.cityId === city.id && a.sector === 'farm' && a.units > 0
  )!;
  assert.ok(asset);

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
  assert.deepEqual(surchargeMat, baseMat);

  // Real expansion transfers the surcharged credits to citizens (no money sink).
  const moneyBefore = sumAllMoneyCents(state);
  const result = expandAssetForOwner(state, asset.id, 1, 'state');
  assert.equal(result.ok, true, result.reason);
  const moneyAfter = sumAllMoneyCents(state);
  assert.equal(moneyAfter, moneyBefore);
  const wageEntry = (state.lastTransferLedger ?? []).find((e) =>
    e.reason.startsWith(`expand_asset:${asset.id}`) ||
    e.reason.startsWith(`staged_expand:${asset.id}`)
  );
  assert.ok(wageEntry);
});

test('seasonIndex advances once per PLANET_SEASON_LENGTH_TURNS world turns', () => {
  const state = makeTerran();
  state.planet = {
    ...state.planet,
    seasons: 4,
    seasonTemperatures: [20, 10, -10, -20],
  };
  state.seasonIndex = 0;
  state.turn = PLANET_SEASON_LENGTH_TURNS; // next complete world turn is #13 -> season #1
  const next = gameReducer(state, { type: 'END_TURN' });
  assert.equal(next.turn, PLANET_SEASON_LENGTH_TURNS + 1);
  assert.equal(next.seasonIndex, 1);

  const midState = makeTerran();
  midState.planet = { ...midState.planet, seasons: 4, seasonTemperatures: [20, 10, -10, -20] };
  midState.seasonIndex = 0;
  midState.turn = PLANET_SEASON_LENGTH_TURNS - 1;
  const midNext = gameReducer(midState, { type: 'END_TURN' });
  assert.equal(midNext.turn, PLANET_SEASON_LENGTH_TURNS);
  assert.equal(midNext.seasonIndex, 0);
});
