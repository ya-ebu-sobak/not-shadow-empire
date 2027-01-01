import assert from 'node:assert/strict';
import test from 'node:test';

import { createSetupState, gameReducer, startGameState } from './reducer';
import {
  ensureCityClasses,
  sumAllMoneyCents,
  toCents,
} from './money';
import {
  getWarehouseQty,
  setWarehouseQty,
  toStockUnits,
} from './warehouse';
import { getNeighbors, getRoadEdgeTier, hexDistance, hexKey } from './hexMath';
import {
  FOUND_CITY_ENTRIES,
  evaluateRequirements,
} from './catalog';
import type { FoundCityEntry, RequirementSpec } from './catalog';
import {
  evaluateFoundCity,
  type FoundCityPreview,
} from './foundCityEvaluation';
import {
  advanceFoundCityProjects,
  applyFoundCityBootstrapSupport,
} from './foundCityLifecycle';
import {
  computeFactionLogistics,
  computeProtectedRegionTilesForCity,
  previewFoundCityRegions,
  reassignRegionsWithProtection,
} from './logistics';
import { createCityRecord } from './cityInit';
import { createPropertyAsset } from './propertyEconomy';
import { applyEconomyTurn } from './economy';
import { executeEconomicCommand, isEconomicCommand } from './commands/economy';
import { executeEconomicIntent } from './commands/economy/intents';
import { planCityEconomy } from './ai/planner';
import { normalizeGameState } from '../App';
import type { City, GameState } from './types';

function makeBaseState(seed = 42): GameState {
  const setup = createSetupState();
  setup.config.seed = seed;
  return startGameState(setup);
}

function setStateQty(city: City, resource: keyof City['warehouse'], qty: number): void {
  setWarehouseQty(city, resource, 'state', toStockUnits(qty));
}

function findFoundTile(state: GameState, faction: number, minDist = 4): ReturnType<() => GameState['tiles'][number]> {
  const tile = state.tiles.find(
    (t) =>
      (t.terrain === 1 || t.terrain === 2) &&
      t.cover !== 'ice' &&
      state.cities.every((c) => hexDistance(c.x, c.y, t.x, t.y, state.width) >= minDist) &&
      state.villages.every((v) => hexDistance(v.x, v.y, t.x, t.y, state.width) >= 2) &&
      !state.assets.some((a) => a.hexId === hexKey(t.x, t.y) && (a.units ?? 0) > 0)
  );
  if (!tile) throw new Error('No suitable found-city tile in generated state');
  tile.owner = faction;
  return tile;
}

function prepareFoundCityState(seed = 42) {
  const state = makeBaseState(seed);
  const cap = state.cities.find((c) => c.owner === 0 && c.isCapital)!;
  const tile = findFoundTile(state, 0);
  state.treasuryCents[0] = 5_000_000;
  setStateQty(cap, 'steel', 200);
  setStateQty(cap, 'food', 200);
  setStateQty(cap, 'water', 200);
  return { state, cap, tile };
}

function completeProject(state: GameState, faction = 0, turns?: number): GameState {
  let next = state;
  const total = turns ?? (state.foundCityProjects?.[0]?.turnsTotal ?? 4);
  for (let i = 0; i < total; i++) {
    next = structuredClone(next);
    advanceFoundCityProjects(next, faction);
  }
  return next;
}

function findTileDistanceFromSet(
  state: GameState,
  minFromAllCities: number,
  anchor?: { x: number; y: number; min: number; max: number }
) {
  return state.tiles.find((t) => {
    if ((t.terrain !== 1 && t.terrain !== 2) || t.cover === 'ice') return false;
    if (state.cities.some((c) => hexDistance(c.x, c.y, t.x, t.y, state.width) < minFromAllCities)) return false;
    if (state.assets.some((a) => a.hexId === hexKey(t.x, t.y) && (a.units ?? 0) > 0)) return false;
    if (anchor) {
      const d = hexDistance(anchor.x, anchor.y, t.x, t.y, state.width);
      if (d < anchor.min || d > anchor.max) return false;
    }
    return true;
  });
}

test('phase 1.5 catalog entry is valid and new RequirementSpec predicates work', () => {
  for (const entry of Object.values(FOUND_CITY_ENTRIES)) {
    assert.ok(entry.id.length > 0);
    assert.ok(entry.requirements.length > 0);
    assert.ok(entry.costs.creditsCents >= 0);
    assert.ok(entry.costs.buildTurns >= 1);
    assert.ok(entry.population.required > 0);
    assert.ok(entry.population.minDonorPop >= 0);
    assert.ok(entry.population.minDonorWorkers >= 0);
    for (const spec of entry.requirements) {
      assert.ok(spec.kind.length > 0);
    }
  }
  const entry = FOUND_CITY_ENTRIES.default;
  assert.ok(entry);

  const state = makeBaseState(42);
  const ownTile = findFoundTile(state, 0);
  const otherTile = state.tiles.find((t) => t.owner !== 0 && t.terrain !== 0)!;
  const ctxOwn = { state, tile: ownTile, faction: 0 };
  const specs: RequirementSpec[] = [
    { kind: 'ownedByFaction' },
    { kind: 'noSettlement' },
    { kind: 'minDistanceFromCity', distance: 4 },
  ];
  assert.equal(evaluateRequirements(specs, ctxOwn).ok, true);
  assert.equal(evaluateRequirements([{ kind: 'ownedByFaction' }], { state, tile: otherTile, faction: 0 }).ok, false);
  const cityTile = state.tiles[state.cities[0].y * state.width + state.cities[0].x];
  assert.equal(
    evaluateRequirements([{ kind: 'noSettlement' }], { state, tile: cityTile, faction: cityTile.owner }).ok,
    false
  );
  const closeTile = state.tiles.find((t) => t.owner === 0 && hexDistance(t.x, t.y, state.cities[0].x, state.cities[0].y, state.width) < 4);
  if (closeTile) {
    assert.equal(
      evaluateRequirements([{ kind: 'minDistanceFromCity', distance: 4 }], { state, tile: closeTile, faction: 0 }).ok,
      false
    );
  }
});

test('phase 1.5 validity = preview = fact, invalid placements are rejected with reasons', () => {
  const { state, cap, tile } = prepareFoundCityState(42);
  const preview = evaluateFoundCity(state, 0, tile.x, tile.y);
  assert.equal(preview.ok, true, preview.reason);
  assert.ok(preview.turnsTotal >= 1);
  assert.ok(preview.costs.materials.steel === 40);
  assert.ok(preview.population.required === 6000);
  assert.ok(preview.population.donors.length >= 1);
  assert.ok(preview.starter.assets.some((a) => a.sector === 'truck_station' && a.ok));

  const started = gameReducer(state, { type: 'FOUND_CITY', x: tile.x, y: tile.y });
  assert.equal(started.foundCityProjects?.length, 1);
  const project = started.foundCityProjects![0];
  assert.equal(project.turnsTotal, preview.turnsTotal);
  assert.equal(Math.round((project.cost.derived?.credits ?? 0) * 100), preview.costs.creditsCents);
  assert.equal(project.reservedMaterials.steel, preview.costs.materials.steel);
  assert.equal(project.reservedSupplies.food, preview.costs.supplies.food);
  assert.equal(project.reservedSupplies.water, preview.costs.supplies.water);

  const donorPopBefore = ensureCityClasses(cap).workers.pop;
  const startedCap = started.cities.find((c) => c.id === cap.id)!;
  assert.equal(startedCap.pop, state.cities.find((c) => c.id === cap.id)!.pop - preview.population.required);
  assert.ok(startedCap.pop >= 5000);

  const completed = completeProject(started);
  const city = completed.cities.find((c) => c.x === tile.x && c.y === tile.y)!;
  assert.ok(city);
  assert.equal(city.owner, 0);
  assert.equal(city.pop, preview.population.required);
  assert.equal(city.name, preview.name);
  assert.equal(city.bootstrapSupport?.turnsLeft, 4);
  assert.equal(city.policy.stateEssentialSupplyEnabled, true);
  assert.equal(city.policy.stateEssentialSupplySharePct, 100);
  assert.equal(getWarehouseQty(city, 'food', 'state'), toStockUnits(preview.costs.supplies.food ?? 0));
  assert.equal(getWarehouseQty(city, 'water', 'state'), toStockUnits(preview.costs.supplies.water ?? 0));
  for (const sa of preview.starter.assets.filter((a) => a.ok)) {
    assert.ok(
      completed.assets.some((a) => a.cityId === city.id && a.sector === sa.sector),
      `starter asset ${sa.sector} must exist`
    );
  }
  assert.ok(donorPopBefore > 0);

  // Invalid placements.
  const neutralTile = state.tiles.find(
    (t) => t.owner !== 0 && (t.terrain === 1 || t.terrain === 2)
  )!;
  assert.equal(evaluateFoundCity(state, 0, neutralTile.x, neutralTile.y).ok, false);
  const cityTile = state.tiles[cap.y * state.width + cap.x];
  assert.equal(evaluateFoundCity(state, 0, cityTile.x, cityTile.y).ok, false);

  const village = state.villages[0];
  const villageTile = state.tiles[village.y * state.width + village.x];
  villageTile.owner = 0;
  const villagePreview = evaluateFoundCity(state, 0, villageTile.x, villageTile.y);
  assert.equal(villagePreview.ok, false);
  assert.ok(villagePreview.reason && villagePreview.reason.length > 0);
  villageTile.owner = -1;

  const assetState = structuredClone(state);
  const assetTile = assetState.tiles[tile.y * assetState.width + tile.x];
  assetState.assets.push({
    ...assetState.assets[0],
    id: 'test-found-block-asset',
    cityId: cap.id,
    hexId: hexKey(assetTile.x, assetTile.y),
    units: 1,
  });
  assert.equal(evaluateFoundCity(assetState, 0, assetTile.x, assetTile.y).ok, false);

  const poorState = structuredClone(state);
  poorState.treasuryCents[0] = 100;
  const poorPreview = evaluateFoundCity(poorState, 0, tile.x, tile.y);
  assert.equal(poorPreview.ok, false);
  assert.match(poorPreview.reason ?? '', /средств|кредит/i);

  const noDonorState = structuredClone(state);
  const noDonorCap = noDonorState.cities.find((c) => c.id === cap.id)!;
  const cls = ensureCityClasses(noDonorCap);
  cls.workers.pop = 4000;
  cls.specialists.pop = 800;
  cls.elites.pop = 200;
  noDonorCap.pop = 5000;
  const noDonorPreview = evaluateFoundCity(noDonorState, 0, tile.x, tile.y);
  assert.equal(noDonorPreview.ok, false);
  assert.match(noDonorPreview.reason ?? '', /населен/i);
});

test('phase 1.5 start/completion conserves money, physically moves supplies and pays via ledger', () => {
  const { state, cap, tile } = prepareFoundCityState(42);
  const treasuryBefore = state.treasuryCents[0];
  const moneyBefore = sumAllMoneyCents(state);
  const steelBefore = getWarehouseQty(cap, 'steel', 'state');
  const foodBefore = getWarehouseQty(cap, 'food', 'state');
  const waterBefore = getWarehouseQty(cap, 'water', 'state');
  const preview = evaluateFoundCity(state, 0, tile.x, tile.y);

  const started = gameReducer(state, { type: 'FOUND_CITY', x: tile.x, y: tile.y });
  assert.equal(sumAllMoneyCents(started), moneyBefore);
  const reasons = new Set((started.lastTransferLedger ?? []).map((l) => l.reason));
  assert.ok([...reasons].some((r) => r.startsWith('found_city_wages')));
  assert.equal(started.treasuryCents[0], treasuryBefore - preview.costs.creditsCents - preview.costs.materialsProcurementCents - preview.costs.suppliesProcurementCents);

  const completed = completeProject(started);
  assert.equal(sumAllMoneyCents(completed), moneyBefore);
  const city = completed.cities.find((c) => c.x === tile.x && c.y === tile.y)!;
  const completedCap = completed.cities.find((c) => c.id === cap.id)!;
  assert.equal(completedCap.warehouse.steel.state, steelBefore - toStockUnits(40) - 0 + 0);
  assert.equal(completedCap.warehouse.food.state, foodBefore - toStockUnits(preview.costs.supplies.food ?? 0));
  assert.equal(completedCap.warehouse.water.state, waterBefore - toStockUnits(preview.costs.supplies.water ?? 0));
  assert.equal(city.warehouse.food.state, toStockUnits(preview.costs.supplies.food ?? 0));
  assert.equal(city.warehouse.water.state, toStockUnits(preview.costs.supplies.water ?? 0));
  const starterCash = completed.assets
    .filter((a) => a.cityId === city.id)
    .reduce((sum, a) => sum + a.cashCents, 0);
  assert.equal(starterCash, preview.costs.starterCashCents);
  const allReasons = new Set((completed.lastTransferLedger ?? []).map((l) => l.reason));
  assert.ok([...allReasons].some((r) => r.startsWith('found_city_resettle')));
  assert.ok([...allReasons].includes('found_city_starter_cash'));
});

test('phase 1.5 population and class wallets move proportionally without money creation', () => {
  const { state, cap, tile } = prepareFoundCityState(42);
  ensureCityClasses(cap);
  const preview = evaluateFoundCity(state, 0, tile.x, tile.y);
  assert.equal(preview.ok, true, preview.reason);
  const totalPopBefore = state.cities.filter((c) => c.owner === 0).reduce((s, c) => s + c.pop, 0);
  const started = gameReducer(state, { type: 'FOUND_CITY', x: tile.x, y: tile.y });
  const project = started.foundCityProjects![0];
  const src = project.popSources[0];
  const startedCap = started.cities.find((c) => c.id === cap.id)!;
  assert.equal(started.cities.filter((c) => c.owner === 0).reduce((s, c) => s + c.pop, 0), totalPopBefore - 6000);
  assert.ok(startedCap.pop >= 5000);
  const startedCls = ensureCityClasses(startedCap);
  assert.ok(startedCls.workers.pop >= 200);

  const donorWalletsBefore = {
    workers: Math.trunc(startedCls.workers.walletCents),
    specialists: Math.trunc(startedCls.specialists.walletCents),
    elites: Math.trunc(startedCls.elites.walletCents),
  };
  const completed = completeProject(started);
  const city = completed.cities.find((c) => c.x === tile.x && c.y === tile.y)!;
  const newCls = ensureCityClasses(city);
  const completedCapCls = ensureCityClasses(completed.cities.find((c) => c.id === cap.id)!);
  for (const key of ['workers', 'specialists', 'elites'] as const) {
    const share = src.walletShare[key]!;
    const expected = Math.min(
      donorWalletsBefore[key],
      Math.floor((donorWalletsBefore[key] * share.num) / share.den)
    );
    assert.equal(newCls[key].walletCents, expected);
    assert.equal(
      completedCapCls[key].walletCents + newCls[key].walletCents,
      donorWalletsBefore[key]
    );
  }
  assert.equal(city.classes!.workers.pop, src.workers);
  assert.equal(city.classes!.specialists.pop, src.specialists);
  assert.equal(city.classes!.elites.pop, src.elites);
  assert.equal(city.classes!.workers.investPoolCents, 0);
});

test('phase 1.5 multiple donors top up population and remaining donors stay above minimums', () => {
  const { state, cap, tile } = prepareFoundCityState(42);
  const capCls = ensureCityClasses(cap);
  capCls.workers.pop = 5250;
  capCls.specialists.pop = 1400;
  capCls.elites.pop = 350;
  cap.pop = 7000;

  const secondTile = findTileDistanceFromSet(state, 0, {
    x: tile.x,
    y: tile.y,
    min: 4,
    max: 6,
  });
  assert.ok(secondTile);
  const second = createCityRecord({
    id: 'city-extra',
    name: 'Второй донор',
    x: secondTile.x,
    y: secondTile.y,
    owner: 0,
    isCapital: false,
    pop: 9500,
  });
  ensureCityClasses(second);
  state.cities.push(second);

  const preview = evaluateFoundCity(state, 0, tile.x, tile.y);
  assert.equal(preview.ok, true, preview.reason);
  assert.ok(preview.population.donors.length >= 2);
  assert.equal(
    preview.population.donors.reduce((s, d) => s + d.take.total, 0),
    6000
  );
  for (const d of preview.population.donors) {
    assert.ok(d.remaining.pop >= 5000);
    assert.ok(d.remaining.workers >= 200);
  }
});

test('phase 1.5 cancellation restores population/materials and refunds unspent shares without drift', () => {
  const { state, cap, tile } = prepareFoundCityState(42);
  const capCls = ensureCityClasses(cap);
  const popBefore = capCls.workers.pop + capCls.specialists.pop + capCls.elites.pop;
  const moneyBefore = sumAllMoneyCents(state);
  const steelBefore = getWarehouseQty(cap, 'steel', 'state');
  const foodBefore = getWarehouseQty(cap, 'food', 'state');
  const waterBefore = getWarehouseQty(cap, 'water', 'state');
  const treasuryBefore = state.treasuryCents[0];

  const started = gameReducer(state, { type: 'FOUND_CITY', x: tile.x, y: tile.y });
  const projectId = started.foundCityProjects![0].id;
  const cancelled0 = gameReducer(started, { type: 'CANCEL_FOUND_CITY', projectId });
  assert.equal(cancelled0.foundCityProjects?.length ?? 0, 0);
  assert.equal(sumAllMoneyCents(cancelled0), moneyBefore);
  assert.equal(cancelled0.treasuryCents[0], treasuryBefore);
  const capAfter0 = cancelled0.cities.find((c) => c.id === cap.id)!;
  const clsAfter0 = ensureCityClasses(capAfter0);
  assert.equal(clsAfter0.workers.pop + clsAfter0.specialists.pop + clsAfter0.elites.pop, popBefore);
  assert.equal(getWarehouseQty(capAfter0, 'steel', 'state'), steelBefore);
  assert.equal(getWarehouseQty(capAfter0, 'food', 'state'), foodBefore);
  assert.equal(getWarehouseQty(capAfter0, 'water', 'state'), waterBefore);
  assert.equal(evaluateFoundCity(cancelled0, 0, tile.x, tile.y).ok, true);

  // Mid-project cancellation: unspent share only, past wages stay with builders.
  const mid = structuredClone(started);
  advanceFoundCityProjects(mid, 0);
  assert.equal(mid.foundCityProjects![0].turnsDone, 1);
  const cancelledMid = gameReducer(mid, { type: 'CANCEL_FOUND_CITY', projectId });
  assert.equal(sumAllMoneyCents(cancelledMid), moneyBefore);
  const capMid = cancelledMid.cities.find((c) => c.id === cap.id)!;
  assert.equal(
    getWarehouseQty(capMid, 'steel', 'state'),
    steelBefore - toStockUnits(10)
  );
  assert.equal(getWarehouseQty(capMid, 'food', 'state'), foodBefore);
  assert.equal(getWarehouseQty(capMid, 'water', 'state'), waterBefore);
  assert.equal(cancelledMid.treasuryCents[0], treasuryBefore - 5000);
  const clsMid = ensureCityClasses(capMid);
  assert.equal(clsMid.workers.pop + clsMid.specialists.pop + clsMid.elites.pop, popBefore);
});

test('phase 1.5 bootstrap stock covers startup, allowance flows via ledger and policy restores', () => {
  const { state, tile } = prepareFoundCityState(42);
  const started = gameReducer(state, { type: 'FOUND_CITY', x: tile.x, y: tile.y });
  const completed = completeProject(started);
  const city = completed.cities.find((c) => c.x === tile.x && c.y === tile.y)!;
  assert.ok(city.bootstrapSupport);
  assert.equal(city.bootstrapSupport!.turnsLeft, 4);
  assert.equal(city.warehouse.food.state, toStockUnits(72));
  assert.equal(city.warehouse.water.state, toStockUnits(36));
  const bootOnly = structuredClone(completed);
  const bootMoney = sumAllMoneyCents(bootOnly);
  const bootTreasury = bootOnly.treasuryCents[0];
  applyFoundCityBootstrapSupport(bootOnly, 0);
  assert.equal(sumAllMoneyCents(bootOnly), bootMoney);
  assert.equal(bootOnly.treasuryCents[0], bootTreasury - 6000);
  assert.ok(
    (bootOnly.lastTransferLedger ?? []).some((l) => l.reason === 'found_city_allowance')
  );

  let current = completed;
  const ledgerStart = (current.lastTransferLedger ?? []).length;
  for (let turn = 0; turn < 4; turn++) {
    applyEconomyTurn(current, 0);
    const c = current.cities.find((x) => x.id === city.id)!;
    assert.equal(c.demographics.starvationDeaths ?? 0, 0);
    assert.equal(c.demographics.waterShortageDeaths ?? 0, 0);
    assert.ok(current.treasuryCents[0] >= 0);
  }
  const allowed = (current.lastTransferLedger ?? [])
    .slice(ledgerStart)
    .filter((l) => l.reason === 'found_city_allowance');
  assert.ok(allowed.length > 0);
  const finalCity = current.cities.find((x) => x.id === city.id)!;
  assert.equal(finalCity.bootstrapSupport, undefined);
  assert.equal(finalCity.policy.stateEssentialSupplyEnabled, false);
  assert.equal(finalCity.policy.stateEssentialSupplySharePct, 0);
});

test('phase 1.5 protected region reassignment keeps assets/core and preview matches actual diff', () => {
  const { state, cap, tile } = prepareFoundCityState(42);
  const started = gameReducer(state, { type: 'FOUND_CITY', x: tile.x, y: tile.y });
  let current = completeProject(started);
  const firstNew = current.cities.find((c) => c.x === tile.x && c.y === tile.y)!;

  // Put a protected asset + building on a tile owned by firstNew's region.
  const regionTile = current.tiles.find(
    (t) =>
      t.owner === 0 &&
      t.regionCityId === firstNew.id &&
      !(t.x === firstNew.x && t.y === firstNew.y)
  ) ?? current.tiles[firstNew.y * current.width + firstNew.x];
  const protectedIdx = regionTile.y * current.width + regionTile.x;
  const protectedKey = hexKey(regionTile.x, regionTile.y);
  if (regionTile !== current.tiles[firstNew.y * current.width + firstNew.x]) {
    createPropertyAsset(current, {
      cityId: firstNew.id,
      hexId: protectedKey,
      sector: 'truck_station',
      units: 1,
      hardCap: null,
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
      cashCents: 0,
    });
  }
  const protectedSet = computeProtectedRegionTilesForCity(current, firstNew);
  assert.ok(protectedSet.has(protectedIdx));

  // Prepare a second site and some owned tiles so region transfers exist.
  const tile2 = findFoundTile(current, 0, 4);
  tile2.road = 1;
  for (const t of current.tiles) {
    if (
      t.owner !== 0 &&
      hexDistance(t.x, t.y, tile2.x, tile2.y, current.width) === 2 &&
      (t.terrain === 1 || t.terrain === 2)
    ) {
      t.owner = 0;
    }
  }
  const oldRegionByIndex = new Map<number, string | null>();
  for (let i = 0; i < current.tiles.length; i++) {
    if (current.tiles[i].owner === 0) oldRegionByIndex.set(i, current.tiles[i].regionCityId ?? null);
  }
  const preview1 = previewFoundCityRegions(current, 0, tile2.x, tile2.y, 6000);
  const preview2 = previewFoundCityRegions(current, 0, tile2.x, tile2.y, 6000);
  assert.deepEqual(preview1, preview2);

  const started2 = gameReducer(current, { type: 'FOUND_CITY', x: tile2.x, y: tile2.y });
  assert.equal(started2.foundCityProjects?.length, 1, 'second foundation must start');
  const completed2 = completeProject(started2);
  const actualDiff = new Map<string, { from: string | null; to: string; tiles: Array<[number, number]> }>();
  for (let i = 0; i < completed2.tiles.length; i++) {
    const t = completed2.tiles[i];
    if (t.owner !== 0) continue;
    const oldId = oldRegionByIndex.get(i) ?? null;
    const newId = t.regionCityId ?? null;
    if (oldId !== newId && newId) {
      const key = `${oldId ?? '∅'}→${newId}`;
      let group = actualDiff.get(key);
      if (!group) {
        group = { from: oldId, to: newId, tiles: [] };
        actualDiff.set(key, group);
      }
      group.tiles.push([t.x, t.y]);
    }
  }
  const previewGroups = new Map(
    preview1.transfers.map((tr) => [`${tr.fromCityId ?? '∅'}→${tr.toCityId}`, tr])
  );
  assert.equal(actualDiff.size, previewGroups.size);
  for (const [key, group] of actualDiff) {
    const prev = previewGroups.get(key);
    assert.ok(prev, `preview missing transfer ${key}`);
    assert.deepEqual(
      group.tiles.slice().sort((a, b) => a[1] - b[1] || a[0] - b[0]),
      prev!.tiles.slice().sort((a, b) => a[1] - b[1] || a[0] - b[0])
    );
  }
  assert.ok(Array.isArray(preview1.warnings));

  // Existing city keeps its protected core and invested tile; capital assets stay in protected tiles.
  const finalFirst = completed2.cities.find((c) => c.id === firstNew.id)!;
  for (const idx of computeProtectedRegionTilesForCity(current, firstNew)) {
    assert.equal(completed2.tiles[idx].regionCityId, firstNew.id);
  }
  assert.equal(completed2.tiles[protectedIdx].regionCityId, finalFirst.id);
  for (const asset of current.assets.filter((a) => a.cityId === cap.id && a.hexId)) {
    const t = completed2.tiles.find((tt) => hexKey(tt.x, tt.y) === asset.hexId);
    assert.ok(t);
    assert.equal(t!.regionCityId, cap.id);
  }

  // Deterministic reassignment clone equals actual.
  const deterministic = structuredClone(current);
  const thirdTile = findFoundTile(deterministic, 0, 4);
  const probeCity = createCityRecord({
    id: 'probe-city',
    name: '',
    x: thirdTile.x,
    y: thirdTile.y,
    owner: 0,
    isCapital: false,
    pop: 6000,
  });
  deterministic.cities.push(probeCity);
  const resA = reassignRegionsWithProtection(deterministic, probeCity.id);
  const deterministicB = structuredClone(current);
  deterministicB.cities.push(
    createCityRecord({
      id: 'probe-city',
      name: '',
      x: thirdTile.x,
      y: thirdTile.y,
      owner: 0,
      isCapital: false,
      pop: 6000,
    })
  );
  const resB = reassignRegionsWithProtection(deterministicB, probeCity.id);
  assert.deepEqual(resA, resB);
  assert.deepEqual(
    deterministic.tiles.map((t) => t.regionCityId),
    deterministicB.tiles.map((t) => t.regionCityId)
  );
});

test('phase 1.5 save/load normalization preserves projects and bootstrap; old saves load cleanly', () => {
  const { state, tile } = prepareFoundCityState(42);
  const started = gameReducer(state, { type: 'FOUND_CITY', x: tile.x, y: tile.y });
  const rawStarted = JSON.parse(JSON.stringify(started)) as GameState;
  const normStarted = normalizeGameState(rawStarted);
  assert.equal(normStarted.foundCityProjects?.length, 1);
  assert.equal(normStarted.foundCityProjects![0].x, tile.x);
  assert.equal(typeof normStarted.nextCityId, 'number');
  assert.equal(typeof normStarted.nextFoundCityProjectId, 'number');

  const completed = completeProject(started);
  const rawCompleted = JSON.parse(JSON.stringify(completed)) as GameState;
  const normCompleted = normalizeGameState(rawCompleted);
  const city = normCompleted.cities.find((c) => c.x === tile.x && c.y === tile.y)!;
  assert.ok(city.bootstrapSupport);
  assert.equal(city.bootstrapSupport!.turnsLeft, 4);

  const oldSave = JSON.parse(JSON.stringify(completed)) as GameState;
  delete oldSave.foundCityProjects;
  delete oldSave.nextCityId;
  delete oldSave.nextFoundCityProjectId;
  for (const c of oldSave.cities) delete c.bootstrapSupport;
  const normOld = normalizeGameState(oldSave);
  assert.deepEqual(normOld.foundCityProjects, []);
  assert.ok((normOld.nextCityId ?? 0) >= 1);
  assert.ok((normOld.nextFoundCityProjectId ?? 0) >= 1);
  const usedIds = new Set(normOld.cities.map((c) => c.id));
  assert.equal(usedIds.size, normOld.cities.length);

  // Expired bootstrap is cleaned and policy restored on normalize.
  const expired = JSON.parse(JSON.stringify(completed)) as GameState;
  const expCity = expired.cities.find((c) => c.x === tile.x && c.y === tile.y)!;
  expCity.bootstrapSupport = {
    turnsLeft: 0,
    allowanceCentsPerTurn: 100,
    prevEssentialSupplyEnabled: false,
    prevEssentialSupplySharePct: 0,
  };
  expCity.policy.stateEssentialSupplyEnabled = true;
  expCity.policy.stateEssentialSupplySharePct = 100;
  const normExpired = normalizeGameState(expired);
  const expCity2 = normExpired.cities.find((c) => c.x === tile.x && c.y === tile.y)!;
  assert.equal(expCity2.bootstrapSupport, undefined);
  assert.equal(expCity2.policy.stateEssentialSupplyEnabled, false);
  assert.equal(expCity2.policy.stateEssentialSupplySharePct, 0);
});

test('phase 1.5 determinism and unique city ids across sequential foundations', () => {
  const a = prepareFoundCityState(42);
  const b = prepareFoundCityState(42);
  const ra = gameReducer(a.state, { type: 'FOUND_CITY', x: a.tile.x, y: a.tile.y });
  const rb = gameReducer(b.state, { type: 'FOUND_CITY', x: b.tile.x, y: b.tile.y });
  assert.deepEqual(ra, rb);
  const ca = completeProject(ra);
  const cb = completeProject(rb);
  assert.deepEqual(ca, cb);
  const cityA = ca.cities.find((c) => c.x === a.tile.x && c.y === a.tile.y)!;
  assert.ok(cityA.id.startsWith('city-'));

  // Second foundation on another site gets a unique id.
  const tile2 = findFoundTile(ca, 0, 4);
  const started2 = gameReducer(ca, { type: 'FOUND_CITY', x: tile2.x, y: tile2.y });
  assert.equal(started2.foundCityProjects?.length, 1, 'second project should start');
  const completed2 = completeProject(started2);
  const city2 = completed2.cities.find((c) => c.x === tile2.x && c.y === tile2.y)!;
  assert.notEqual(city2.id, cityA.id);
  assert.equal(new Set(completed2.cities.map((c) => c.id)).size, completed2.cities.length);
});

test('phase 1.5 synthetic runtime catalog entry works in command and AI planner; AI profiles gate foundCity', () => {
  const synthetic: FoundCityEntry = {
    ...FOUND_CITY_ENTRIES.default,
    id: 'synthetic_outpost',
    name: 'Синтетический форпост',
    costs: { creditsCents: 1000, materials: { steel: 1 }, buildTurns: 1 },
    population: { required: 1000, minDonorPop: 5000, minDonorWorkers: 200 },
    bootstrap: {
      supplyTurns: 1,
      suppliesPer1kPopPerTurn: { food: 1, water: 1 },
      allowanceTurns: 1,
      allowanceCentsPerTurn: 1000,
      essentialSupplySharePct: 0,
    },
    starter: { buildings: {}, assets: [] },
  };
  (FOUND_CITY_ENTRIES as Record<string, FoundCityEntry>).synthetic_outpost = synthetic;
  try {
    const state = makeBaseState(42);
    const cap = state.cities.find((c) => c.owner === 0 && c.isCapital)!;
    state.treasuryCents[0] = 5_000_000;
    const tile = findFoundTile(state, 0);
    setStateQty(cap, 'steel', 100);
    setStateQty(cap, 'food', 100);
    setStateQty(cap, 'water', 100);

    const plan = planCityEconomy(state, cap, {
      profile: 'public',
      allowStateInvestment: true,
      turn: state.turn,
    });
    const fcOptions = plan.options.filter((o) => o.kind === 'foundCity');
    assert.ok(
      fcOptions.some((o) => o.entryId === 'synthetic_outpost'),
      'public planner must enumerate synthetic found-city entry'
    );
    assert.ok(
      plan.chosen.some((o) => o.kind === 'foundCity' && o.entryId === 'synthetic_outpost'),
      'public planner should choose synthetic found-city entry'
    );

    for (const profile of ['private', 'autopilot'] as const) {
      const blocked = planCityEconomy(state, cap, {
        profile,
        allowStateInvestment: true,
        turn: state.turn,
      });
      assert.equal(
        blocked.options.some((o) => o.kind === 'foundCity'),
        false,
        `${profile} profile must not enumerate foundCity`
      );
    }
    const neutralCity = state.cities.find((c) => c.owner === -1)!;
    const neutralPlan = planCityEconomy(state, neutralCity, {
      allowStateInvestment: false,
      turn: state.turn,
    });
    assert.equal(neutralPlan.options.some((o) => o.kind === 'foundCity'), false);

    const preview = evaluateFoundCity(state, 0, tile.x, tile.y, 'synthetic_outpost');
    assert.equal(preview.ok, true, preview.reason);
    const startedRes = executeEconomicCommand(state, 0, {
      type: 'FOUND_CITY',
      x: tile.x,
      y: tile.y,
      entryId: 'synthetic_outpost',
    });
    assert.equal(startedRes.ok, true, startedRes.reason);
    const started = startedRes.state;
    assert.equal(started.foundCityProjects?.length, 1);
    assert.equal(started.foundCityProjects![0].turnsTotal, 1);
    const completed = completeProject(started, 0, 1);
    const city = completed.cities.find((c) => c.x === tile.x && c.y === tile.y)!;
    assert.equal(city.owner, 0);
    assert.equal(city.pop, 1000);
  } finally {
    delete (FOUND_CITY_ENTRIES as Record<string, FoundCityEntry>).synthetic_outpost;
  }
});

test('phase 1.5 player reducer / command / AI intent parity', () => {
  assert.equal(isEconomicCommand('FOUND_CITY'), true);
  assert.equal(isEconomicCommand('CANCEL_FOUND_CITY'), true);
  const { state, tile } = prepareFoundCityState(42);
  const action = { type: 'FOUND_CITY' as const, x: tile.x, y: tile.y };
  const viaReducer = gameReducer(state, action);
  const viaCommand = executeEconomicCommand(state, 0, action);
  assert.equal(viaCommand.ok, true);
  assert.deepEqual(viaCommand.state, viaReducer);
  const viaIntent = executeEconomicIntent(state, 0, {
    kind: 'foundCity',
    x: tile.x,
    y: tile.y,
    entryId: 'default',
  });
  assert.equal(viaIntent.ok, true);
  assert.deepEqual(viaIntent.state, viaReducer);

  // Cancel parity.
  const projectId = viaReducer.foundCityProjects![0].id;
  const cancelAction = { type: 'CANCEL_FOUND_CITY' as const, projectId };
  const cancelReducer = gameReducer(viaReducer, cancelAction);
  const cancelCommand = executeEconomicCommand(viaReducer, 0, cancelAction);
  assert.equal(cancelCommand.ok, true);
  assert.deepEqual(cancelCommand.state, cancelReducer);
  const cancelIntent = executeEconomicIntent(viaReducer, 0, { kind: 'cancelFoundCity', projectId });
  assert.equal(cancelIntent.ok, true);
  assert.deepEqual(cancelIntent.state, cancelReducer);

  // Public planner execution path uses the same command and produces identical state.
  const plannerState = makeBaseState(42);
  plannerState.treasuryCents[0] = 5_000_000;
  const plannerCap = plannerState.cities.find((c) => c.owner === 0 && c.isCapital)!;
  findFoundTile(plannerState, 0);
  setStateQty(plannerCap, 'steel', 200);
  setStateQty(plannerCap, 'food', 200);
  setStateQty(plannerCap, 'water', 200);
  const plan = planCityEconomy(plannerState, plannerCap, {
    profile: 'public',
    allowStateInvestment: true,
    turn: plannerState.turn,
  });
  const chosen = plan.chosen.find((o) => o.kind === 'foundCity');
  assert.ok(chosen && chosen.tile && chosen.entryId);
  assert.ok((plannerState.aiDecisionJournal ?? []).length >= 0);
  const plannerResult = executeEconomicCommand(plannerState, 0, {
    type: 'FOUND_CITY',
    x: chosen!.tile!.x,
    y: chosen!.tile!.y,
    entryId: chosen!.entryId,
  });
  assert.equal(plannerResult.ok, true);
  const playerEquivalent = gameReducer(plannerState, {
    type: 'FOUND_CITY',
    x: chosen!.tile!.x,
    y: chosen!.tile!.y,
    entryId: chosen!.entryId,
  });
  assert.deepEqual(plannerResult.state, playerEquivalent);
});

test('founded city builds roads to starter assets and has no heatingFuelDeaths on the next turn', () => {
  const { state, cap, tile } = prepareFoundCityState(42);
  state.treasuryCents[0] = 5_000_000;
  const width = state.width;
  const height = state.height;

  const clearTileForRoad = (t: GameState['tiles'][number]) => {
    t.terrain = 1;
    t.cover = 'none';
    t.fertility = 1;
    t.frozen = false;
    t.owner = 0;
    t.regionCityId = null;
    t.buildings = [];
    t.buildingProjects = [];
    t.roadProject = null;
    state.assets = state.assets.filter((a) => a.hexId !== hexKey(t.x, t.y));
  };

  // Carve an owned passable corridor from the supplying capital to the new city site.
  const blocked = new Set<string>([
    ...state.villages.map((v) => hexKey(v.x, v.y)),
    ...state.cities
      .filter((c) => !(c.x === cap.x && c.y === cap.y))
      .map((c) => hexKey(c.x, c.y)),
  ]);
  const startKey = hexKey(cap.x, cap.y);
  const goalKey = hexKey(tile.x, tile.y);
  const prev = new Map<string, [number, number] | null>([[startKey, null]]);
  const queue: [number, number][] = [[cap.x, cap.y]];
  while (queue.length > 0) {
    const [cx, cy] = queue.shift()!;
    if (hexKey(cx, cy) === goalKey) break;
    for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
      const nk = hexKey(nx, ny);
      if (prev.has(nk) || blocked.has(nk)) continue;
      prev.set(nk, [cx, cy]);
      queue.push([nx, ny]);
    }
  }
  let cur: [number, number] | null = [tile.x, tile.y];
  while (cur) {
    const t = state.tiles[cur[1] * width + cur[0]];
    if (t && !(t.x === cap.x && t.y === cap.y)) clearTileForRoad(t);
    cur = prev.get(hexKey(cur[0], cur[1])) ?? null;
  }

  // Own a small passable cluster around the site and add a water source so both
  // farm and water starter assets can be placed and road-connected.
  clearTileForRoad(tile);
  const neighbors = getNeighbors(tile.x, tile.y, width, height)
    .map(([nx, ny]) => state.tiles[ny * width + nx])
    .filter((t): t is GameState['tiles'][number] => Boolean(t));
  for (const nt of neighbors) {
    clearTileForRoad(nt);
  }
  const waterTile = neighbors[0];
  if (waterTile) {
    waterTile.deposit = {
      type: 'water',
      reserves: 5000,
      maxReserves: 5000,
      richness: 2,
      difficulty: 1,
    };
  }

  const preview = evaluateFoundCity(state, 0, tile.x, tile.y);
  assert.equal(preview.ok, true, preview.reason);
  assert.ok(preview.costs.roadTiles > 0, 'found-city estimate must include required roads');
  assert.ok(preview.costs.roadCreditsCents > 0, 'road cost must be priced in FOUND_CITY');

  const started = gameReducer(state, { type: 'FOUND_CITY', x: tile.x, y: tile.y });
  assert.equal(started.foundCityProjects?.length, 1);
  const completed = completeProject(started);
  const city = completed.cities.find((c) => c.x === tile.x && c.y === tile.y)!;
  assert.ok(city);

  const roadReachable = (from: [number, number], to: [number, number]): boolean => {
    if (from[0] === to[0] && from[1] === to[1]) return true;
    const target = hexKey(to[0], to[1]);
    const seen = new Set<string>([hexKey(from[0], from[1])]);
    const q: [number, number][] = [from];
    while (q.length > 0) {
      const [cx, cy] = q.shift()!;
      for (const [nx, ny] of getNeighbors(cx, cy, completed.width, completed.height)) {
        const nk = hexKey(nx, ny);
        if (seen.has(nk)) continue;
        if (getRoadEdgeTier(completed.roadEdges, cx, cy, nx, ny) < 1) continue;
        if (nk === target) return true;
        seen.add(nk);
        q.push([nx, ny]);
      }
    }
    return false;
  };

  const starterAssets = completed.assets.filter((a) => a.cityId === city.id);
  assert.ok(
    starterAssets.some((a) => a.sector === 'farm') &&
      starterAssets.some((a) => a.sector === 'water') &&
      starterAssets.some((a) => a.sector === 'truck_station'),
    'expected farm, water and truck_station starter assets'
  );
  for (const asset of starterAssets) {
    if (!asset.hexId) continue;
    const [ax, ay] = asset.hexId.split(',').map(Number);
    assert.ok(
      roadReachable([city.x, city.y], [ax, ay]),
      `starter asset ${asset.sector} at ${asset.hexId} must be road-connected to the city`
    );
  }
  assert.ok(
    roadReachable([city.x, city.y], [cap.x, cap.y]) ||
      completed.tiles[city.y * completed.width + city.x].road > 0,
    'new city must be attached to the supplying city road network'
  );
  assert.equal(
    computeFactionLogistics(completed, 0).disconnectedCount,
    0,
    'new city assets must not be reported as disconnected buildings'
  );

  const next = structuredClone(completed);
  for (const c of next.cities) {
    if (c.owner === 0) ensureCityClasses(c);
  }
  applyEconomyTurn(next, 0);
  const nextCity = next.cities.find((c) => c.id === city.id)!;
  assert.equal(
    nextCity.demographics.heatingFuelDeaths ?? 0,
    0,
    'founded city must not suffer heatingFuelDeaths on its first turn'
  );
});
