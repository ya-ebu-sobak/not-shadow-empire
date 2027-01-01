import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { ROAD_ENTRIES, ROAD_TIERS, DEFAULT_ROAD_TIER, getRoadEntry } from './catalog/roads';
import { ROAD_META, getRoadBuildSpec, PHYSICAL_RESOURCE_KEYS } from './constants';
import { createSetupState, startGameState } from './reducer';
import { ensureCityClasses, sumAllMoneyCents, toCents } from './money';
import { setWarehouseQty, getWarehouseTotal } from './warehouse';
import { getNeighbors, hexKey } from './hexMath';
import { createPropertyAsset, runCityPropertyTurn } from './propertyEconomy';
import { planCityEconomy } from './ai/planner';
import { buildAgentView } from './ai/view';
import { executeEconomicCommand } from './commands/economy';
import type { GameState, MoneyTransferRecord, RoadTier } from './types';

function makeState(seed = 42): GameState {
  const setup = createSetupState();
  setup.config.seed = seed;
  return startGameState(setup);
}

function clearRoads(state: GameState): void {
  state.roadEdges = {};
  for (const tile of state.tiles) {
    tile.road = 0;
    tile.roadProject = null;
  }
}

function fundPrivateClasses(city: GameState['cities'][number]): void {
  const classes = ensureCityClasses(city);
  for (const key of ['workers', 'specialists', 'elites'] as const) {
    classes[key].walletCents = toCents(500_000);
    classes[key].investPoolCents = toCents(2_000_000);
  }
}

function makeExternalFoodDeficitState(): { state: GameState; city: GameState['cities'][number] } {
  const state = makeState(42);
  const city = state.cities.find((c) => c.owner === 0 && c.isCapital)!;
  state.assets = state.assets.filter((a) => a.cityId !== city.id);
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  clearRoads(state);
  for (const tile of state.tiles) {
    if (tile.owner === 0 && (!tile.regionCityId || tile.regionCityId === city.id)) {
      tile.terrain = 1;
      tile.cover = 'none';
      tile.fertility = 1;
      tile.deposit = null;
    }
  }
  const cityTile = state.tiles[city.y * state.width + city.x];
  // Low-fertility passable city tile forces a farm site outside the city hex.
  cityTile.terrain = 1;
  cityTile.cover = 'arid';
  cityTile.fertility = 0.3;
  fundPrivateClasses(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    const qty = rk === 'food' ? 0 : 1_000_000;
    setWarehouseQty(city, rk, 'state', qty);
    for (const key of ['workers', 'specialists', 'elites'] as const) {
      setWarehouseQty(city, rk, key, qty);
    }
  }
  return { state, city };
}

test('phase 4 catalog: every road tier is described by data and derives legacy meta', () => {
  for (const tier of [0, 1, 2, 3] as RoadTier[]) {
    const entry = ROAD_ENTRIES[tier];
    assert.ok(entry, `road tier ${tier} must have a catalog entry`);
    assert.equal(entry.tier, tier);
    assert.equal(ROAD_META[tier].name, entry.name);
    assert.equal(ROAD_META[tier].decayMultiplier, entry.effects.decayMultiplier);
    assert.equal(ROAD_META[tier].baseDecay, entry.effects.baseDecay);
    assert.equal(ROAD_META[tier].moveCost, entry.effects.moveCost);
    assert.equal(ROAD_META[tier].buildTurns, entry.costs.buildTurns);
    const spec = getRoadBuildSpec(tier);
    assert.equal(spec.buildTurns, entry.costs.buildTurns);
    assert.equal(spec.cost.derived?.credits ?? 0, entry.costs.credits);
  }
  for (const tier of ROAD_TIERS) {
    const entry = getRoadEntry(tier);
    assert.ok(entry.costs.buildTurns >= 1);
    assert.ok(entry.costs.credits > 0);
    assert.equal(entry.effects.logisticsConnection, true);
    assert.ok(entry.placement.some((req) => req.kind === 'terrain'));
    assert.ok(entry.placement.some((req) => req.kind === 'ownedByFaction'));
  }
  assert.equal(getRoadEntry(DEFAULT_ROAD_TIER).tier, 1);
  assert.deepEqual(getRoadBuildSpec(1), {
    cost: { derived: { credits: 35 } },
    buildTurns: 1,
    material: 'steel',
  });
});

test('phase 4 planner: road is a plan option that connects a disconnected asset and executes via command', () => {
  const state = makeState(42);
  const city = state.cities.find((c) => c.owner === 0 && c.isCapital)!;
  state.assets = state.assets.filter((a) => a.cityId !== city.id);
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  clearRoads(state);
  fundPrivateClasses(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setWarehouseQty(city, rk, 'state', 1_000_000);
    for (const key of ['workers', 'specialists', 'elites'] as const) {
      setWarehouseQty(city, rk, key, 1_000_000);
    }
  }
  const neighbor = getNeighbors(city.x, city.y, state.width, state.height).find(([x, y]) => {
    const tile = state.tiles[y * state.width + x];
    return Boolean(tile && tile.owner === 0 && tile.terrain !== 0 && tile.terrain !== 4);
  })!;
  const targetTile = state.tiles[neighbor[1] * state.width + neighbor[0]];
  targetTile.regionCityId = city.id;
  createPropertyAsset(state, {
    cityId: city.id,
    hexId: hexKey(neighbor[0], neighbor[1]),
    sector: 'farm',
    units: 3,
    hardCap: 100,
    equityCents: { state: 0, workers: 500_000, specialists: 0, elites: 0 },
    cashCents: 100_000,
  });

  const view = buildAgentView(state, 0, 'private');
  const cityView = view.cities.find((c) => c.id === city.id)!;
  assert.equal(cityView.connectivity?.disconnectedAssets, 1);

  const plan = planCityEconomy(state, city, {
    profile: 'private',
    allowStateInvestment: false,
    turn: state.turn,
  });
  const roadOption = plan.options.find(
    (o) => o.kind === 'road' && o.needId === 'connectivity' && o.owner === 'workers'
  );
  assert.ok(roadOption, 'planner must enumerate a road option for the disconnected asset');
  assert.ok(roadOption!.roadPath && roadOption!.roadPath.length >= 2);
  assert.equal(roadOption!.roadTier, 1);
  assert.ok(plan.chosen.some((o) => o.id === roadOption!.id), 'planner must choose the road option');
  assert.ok(plan.rejected.every((r) => typeof r.reason === 'string'));
  const planAgain = planCityEconomy(state, city, {
    profile: 'private',
    allowStateInvestment: false,
    turn: state.turn,
  });
  assert.deepEqual(planAgain.chosen.map((o) => o.id), plan.chosen.map((o) => o.id));
  assert.deepEqual(
    planAgain.options.map((o) => o.id),
    plan.options.map((o) => o.id)
  );

  const beforeMoney = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    ledger,
    allowAIExpansion: true,
    allowStateInvestment: false,
  });
  assert.equal(summary.driftCents, 0);
  assert.equal(sumAllMoneyCents(state), beforeMoney);
  assert.equal(
    ledger.some((entry) => String(entry.reason).startsWith('auto_road:')),
    false,
    'old auto_road heuristic must not be used by the planner path'
  );
  const project = state.tiles[neighbor[1] * state.width + neighbor[0]].roadProject;
  assert.ok(project, 'the chosen road option must create a road project');
  assert.equal(project!.ownership, 'private');
  assert.equal(project!.fundedByPool, true);
  assert.equal(project!.ownerKey, 'workers');
});

test('phase 4 planner: external open option is paired with a road option chosen first', () => {
  const { state, city } = makeExternalFoodDeficitState();
  const plan = planCityEconomy(state, city, {
    profile: 'private',
    allowStateInvestment: false,
    turn: state.turn,
  });
  const openFarm = plan.options.find(
    (o) => o.kind === 'open' && o.sector === 'farm' && o.owner === 'workers'
  );
  assert.ok(openFarm, 'external farm open option must exist');
  assert.ok(openFarm!.tile && (openFarm!.tile.x !== city.x || openFarm!.tile.y !== city.y));
  const roadOption = plan.options.find(
    (o) => o.kind === 'road' && o.id === openFarm!.requiresOptionId
  );
  assert.ok(roadOption, 'open option must reference its paired road option');
  assert.equal(roadOption!.owner, openFarm!.owner);
  assert.equal(roadOption!.tile?.x, openFarm!.tile?.x);
  assert.equal(roadOption!.tile?.y, openFarm!.tile?.y);
  const chosenRoadIdx = plan.chosen.findIndex((o) => o.id === roadOption!.id);
  const chosenOpenIdx = plan.chosen.findIndex((o) => o.id === openFarm!.id);
  assert.ok(chosenRoadIdx >= 0, 'paired road option must be chosen');
  assert.ok(chosenOpenIdx >= 0, 'paired open option must be chosen');
  assert.ok(chosenRoadIdx < chosenOpenIdx, 'road option must execute before the external open');

  const beforeMoney = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    ledger,
    allowAIExpansion: true,
    allowStateInvestment: false,
  });
  assert.equal(summary.driftCents, 0);
  assert.equal(sumAllMoneyCents(state), beforeMoney);
  const farm = state.assets.find((a) => a.cityId === city.id && a.sector === 'farm' && a.hexId);
  assert.ok(farm, 'external farm must be opened after its road plan');
  const farmTile = state.tiles[Number(farm!.hexId!.split(',')[1]) * state.width + Number(farm!.hexId!.split(',')[0])];
  assert.ok(
    farmTile.road && farmTile.road >= 1 || farmTile.roadProject,
    'farm site must be road-connected or have a queued road project'
  );
  assert.equal(
    ledger.some((entry) => String(entry.reason).startsWith('auto_road:')),
    false,
    'external open must not trigger the removed auto road helper'
  );
});

test('phase 4 command: private and state road paths go through the shared command with conservation', () => {
  const state = makeState(42);
  const city = state.cities.find((c) => c.owner === 0 && c.isCapital)!;
  state.assets = state.assets.filter((a) => a.cityId !== city.id);
  clearRoads(state);
  fundPrivateClasses(city);
  const neighbor = getNeighbors(city.x, city.y, state.width, state.height).find(([x, y]) => {
    const tile = state.tiles[y * state.width + x];
    return Boolean(tile && tile.owner === 0 && tile.terrain !== 0 && tile.terrain !== 4);
  })!;
  const path: [number, number][] = [
    [city.x, city.y],
    [neighbor[0], neighbor[1]],
  ];
  const privatePoolBefore = ensureCityClasses(city).workers.investPoolCents;
  const moneyBefore = sumAllMoneyCents(state);
  const privateRes = executeEconomicCommand(state, 0, {
    type: 'BUILD_ROAD_PATH',
    path,
    tier: 1,
    owner: 'workers',
  });
  assert.equal(privateRes.ok, true);
  assert.equal(sumAllMoneyCents(privateRes.state), moneyBefore);
  const privateProject = privateRes.state.tiles[neighbor[1] * state.width + neighbor[0]].roadProject;
  assert.equal(privateProject?.ownership, 'private');
  assert.equal(privateProject?.ownerKey, 'workers');
  assert.ok(
    ensureCityClasses(privateRes.state.cities.find((c) => c.id === city.id)!).workers
      .investPoolCents <= privatePoolBefore
  );
  assert.ok(
    (privateRes.state.lastTransferLedger ?? []).some((entry) =>
      String(entry.reason).includes('private')
    ),
    'private road payment must be recorded in the ledger'
  );

  // Same command for state funding.
  const stateRes = executeEconomicCommand(state, 0, {
    type: 'BUILD_ROAD_PATH',
    path,
    tier: 1,
    owner: 'state',
  });
  assert.equal(stateRes.ok, true);
  assert.equal(sumAllMoneyCents(stateRes.state), moneyBefore);
  assert.equal(stateRes.state.tiles[neighbor[1] * state.width + neighbor[0]].roadProject?.ownerKey, 'state');
});

test('phase 4 static contract: old road heuristics are gone from AI and private-economy paths', () => {
  const economySrc = fs.readFileSync(
    path.join(process.cwd(), 'src', 'game', 'economy.ts'),
    'utf8'
  );
  assert.equal(/\bfunction queuePrivateRoad\s*\(/.test(economySrc), false);
  assert.equal(economySrc.includes('queuePrivateRoad('), false);
  const propSrc = fs.readFileSync(
    path.join(process.cwd(), 'src', 'game', 'propertyEconomy.ts'),
    'utf8'
  );
  assert.equal(propSrc.includes('export function queueAutoRoadForAssetOpen'), false);
  const aiRoot = path.join(process.cwd(), 'src', 'game', 'ai');
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) out.push(...walk(p));
      else if (/\.(ts|tsx)$/.test(name)) out.push(p);
    }
    return out;
  };
  for (const file of walk(aiRoot)) {
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(text.includes('findAutoRoadPlan'), false, `${file} must use planned road options, not findAutoRoadPlan`);
    assert.equal(text.includes('queueAutoRoadForAssetOpen'), false, `${file} must not call queueAutoRoadForAssetOpen`);
    assert.equal(text.includes('queuePrivateRoad'), false, `${file} must not call queuePrivateRoad`);
    assert.equal(text.includes('buildAutoRoad'), false, `${file} must not emit legacy buildAutoRoad intents`);
  }
});
