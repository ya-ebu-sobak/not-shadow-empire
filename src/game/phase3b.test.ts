import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { ASSET_ENTRIES } from './catalog/assets';
import type { AssetEntry } from './catalog/types';
import type { AssetSector } from './types';
import { createSetupState, startGameState } from './reducer';
import { ensureCityClasses, sumAllMoneyCents, toCents } from './money';
import { setWarehouseQty } from './warehouse';
import { getBaseMarketPriceCents, PHYSICAL_RESOURCE_KEYS } from './constants';
import { planCityEconomy } from './ai/planner';
import { runCityPropertyTurn } from './propertyEconomy';
import type { GameState } from './types';

function makeState(seed = 42): GameState {
  const setup = createSetupState();
  setup.config.seed = seed;
  return startGameState(setup);
}

function makeFoodDeficitCity(state: GameState) {
  const city = state.cities.find((c) => c.owner === 0)!;
  state.assets = state.assets.filter((a) => a.cityId !== city.id);
  state.assetConstructions = [];
  for (const tile of state.tiles) {
    if (tile.owner === 0 && (!tile.regionCityId || tile.regionCityId === city.id)) {
      tile.terrain = 1;
      tile.deposit = null;
    }
  }
  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.terrain = 1;
  cityTile.owner = 0;
  cityTile.regionCityId = city.id;
  const classes = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    classes[ck].investPoolCents = toCents(2_000_000);
    classes[ck].walletCents = toCents(500_000);
  }
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    const targetQty = rk === 'food' ? 0 : 10_000_000;
    setWarehouseQty(city, rk, 'state', targetQty);
    for (const ck of ['workers', 'specialists', 'elites'] as const) {
      setWarehouseQty(city, rk, ck, targetQty);
    }
  }
  return city;
}

test('phase 3B planner selects a runtime-added synthetic catalog asset without AI code changes', () => {
  const state = makeState(42);
  const city = makeFoodDeficitCity(state);
  const synthetic: AssetEntry = {
    ...ASSET_ENTRIES.farm,
    id: 'synthetic_greenhouse' as AssetSector,
    name: 'Синтетическая теплица',
    tags: ['vital', 'growth'],
    io: {
      ...ASSET_ENTRIES.farm.io,
      outputsPerUnit: { ...ASSET_ENTRIES.farm.io.outputsPerUnit, food: 12 },
    },
  };
  (ASSET_ENTRIES as Record<string, AssetEntry>).synthetic_greenhouse = synthetic;
  try {
    const plan = planCityEconomy(state, city, {
      profile: 'private',
      allowStateInvestment: true,
      turn: state.turn,
    });
    const options = plan.options.filter((o) => o.kind === 'open');
    assert.ok(
      options.some((o) => String(o.sector) === 'synthetic_greenhouse'),
      'planner must enumerate the synthetic catalog entry'
    );
    assert.ok(
      plan.chosen.some((o) => String(o.sector) === 'synthetic_greenhouse'),
      'planner must choose the synthetic catalog entry under a deficit'
    );
  } finally {
    delete (ASSET_ENTRIES as Record<string, AssetEntry>).synthetic_greenhouse;
  }
});

test('phase 3B planner is deterministic and emits a structured journal/rejections', () => {
  const state = makeState(42);
  const city = makeFoodDeficitCity(state);
  const a = planCityEconomy(state, city, { allowStateInvestment: true, turn: state.turn });
  const b = planCityEconomy(state, city, { allowStateInvestment: true, turn: state.turn });
  assert.deepEqual(a.chosen.map((o) => o.id), b.chosen.map((o) => o.id));
  assert.deepEqual(a.options.map((o) => o.id), b.options.map((o) => o.id));
  assert.ok(Array.isArray(a.rejected));
  assert.ok(a.records.length > 0);
  for (const record of a.records) {
    assert.ok(record.chosen);
    assert.ok(record.options.length > 0);
    assert.equal(typeof record.budgets, 'object');
  }
});

test('phase 3B planner pauses/closes an unprofitable non-strategic asset', () => {
  const state = makeState(42);
  const city = state.cities.find((c) => c.owner === 0)!;
  const asset = {
    id: 'loss-test',
    cityId: city.id,
    hexId: null,
    sector: 'refinery' as AssetSector,
    units: 2,
    hardCap: 10,
    builtTurn: 1,
    cashCents: 0,
    investmentBufferCents: 0,
    equityCents: { state: 100000, workers: 0, specialists: 0, elites: 0 },
    lossStreak: 5,
    lastRevenueCents: 0,
    lastOperatingCostCents: 10_000,
  };
  state.assets = state.assets.filter((a) => a.cityId !== city.id);
  state.assets.push(asset);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setWarehouseQty(city, rk, 'state', 10_000_000);
    for (const ck of ['workers', 'specialists', 'elites'] as const) {
      setWarehouseQty(city, rk, ck, 10_000_000);
    }
  }
  const plan = planCityEconomy(state, city, { allowStateInvestment: true, turn: state.turn });
  assert.ok(
    plan.options.some(
      (o) => (o.kind === 'close' || o.kind === 'pause') && o.assetId === asset.id
    ),
    'unprofitable non-strategic asset must get a close/pause option'
  );
});

test('phase 3B catalog planner turn keeps money drift at zero and conserves stocks through commands', () => {
  const state = makeState(42);
  const city = makeFoodDeficitCity(state);
  const ledger: NonNullable<GameState['lastTransferLedger']> = [];
  const moneyBefore = sumAllMoneyCents(state);
  const summary = runCityPropertyTurn(state, city, {
    ledger,
    allowAIExpansion: true,
    allowStateInvestment: true,
  });
  assert.equal(summary.driftCents, 0);
  assert.equal(sumAllMoneyCents(state) - summary.salvagedCreditsCents, moneyBefore);
  assert.ok((state.aiDecisionJournal ?? []).length > 0, 'decisions must be journaled');
});

test('phase 3B planner never enumerates or chooses expansion for distressed assets', () => {
  const variants = [
    { paused: true },
    { autoPausedReason: 'loss' as const },
    { lossStreak: 2 },
    { lastInputRatio: 0.4 },
    { lastOutput: 0 },
  ];
  for (const variant of variants) {
    const state = makeState(42);
    const city = makeFoodDeficitCity(state);
    const asset = {
      id: 'distressed-expand',
      cityId: city.id,
      hexId: `${city.x},${city.y}`,
      sector: 'farm' as AssetSector,
      units: 2,
      hardCap: 30,
      builtTurn: 1,
      cashCents: 500_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 500_000, specialists: 0, elites: 0 },
      lastRevenueCents: 50_000,
      lastOperatingCostCents: 10_000,
      lastOutput: 10,
      lastInputRatio: 1,
      targetUtilization: 1,
      lossStreak: 0,
      ...variant,
    };
    state.assets.push(asset);
    const plan = planCityEconomy(state, city, {
      profile: 'private',
      allowStateInvestment: true,
      turn: state.turn,
    });
    assert.ok(
      !plan.options.some((o) => o.kind === 'expand' && o.assetId === asset.id),
      `distressed asset must not enumerate expand: ${JSON.stringify(variant)}`
    );
    assert.ok(
      !plan.chosen.some((o) => o.kind === 'expand' && o.assetId === asset.id),
      `distressed asset must not be chosen for expand: ${JSON.stringify(variant)}`
    );
  }
});

test('phase 3B planner prefers pause over a lower-scored expansion for the same asset', () => {
  const state = makeState(42);
  const city = makeFoodDeficitCity(state);
  const asset = {
    id: 'pause-priority-asset',
    cityId: city.id,
    hexId: `${city.x},${city.y}`,
    sector: 'farm' as AssetSector,
    units: 2,
    hardCap: 30,
    builtTurn: 1,
    cashCents: 500_000,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 500_000, specialists: 0, elites: 0 },
    lastRevenueCents: 0,
    lastOperatingCostCents: 10_000,
    lastOutput: 10,
    lastInputRatio: 1,
    targetUtilization: 1,
    lossStreak: 2,
  };
  state.assets.push(asset);
  const plan = planCityEconomy(state, city, {
    profile: 'private',
    allowStateInvestment: true,
    turn: state.turn,
  });
  assert.ok(
    !plan.chosen.some((o) => o.kind === 'expand' && o.assetId === asset.id),
    'expansion must not bypass pause for the same asset'
  );
  assert.ok(
    plan.chosen.some((o) => o.kind === 'pause' && o.assetId === asset.id),
    'loss-making asset must be paused'
  );
});

test('phase 3B planner blocks expansion when private stock is small but public stock is huge and utilization is low', () => {
  const state = makeState(42);
  const city = makeFoodDeficitCity(state);
  setWarehouseQty(city, 'food', 'state', 10_000_000);
  setWarehouseQty(city, 'food', 'workers', 1);
  setWarehouseQty(city, 'food', 'specialists', 0);
  setWarehouseQty(city, 'food', 'elites', 0);
  if (city.marketPricesCents) {
    city.marketPricesCents.food = getBaseMarketPriceCents('food') * 2;
  }
  const asset = {
    id: 'surplus-expand',
    cityId: city.id,
    hexId: `${city.x},${city.y}`,
    sector: 'farm' as AssetSector,
    units: 2,
    hardCap: 30,
    builtTurn: 1,
    cashCents: 500_000,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 500_000, specialists: 0, elites: 0 },
    lastRevenueCents: 50_000,
    lastOperatingCostCents: 10_000,
    lastOutput: 10,
    lastInputRatio: 1,
    targetUtilization: 0.25,
    lossStreak: 0,
  };
  state.assets.push(asset);
  const plan = planCityEconomy(state, city, {
    profile: 'private',
    allowStateInvestment: true,
    turn: state.turn,
  });
  assert.ok(
    !plan.options.some((o) => o.kind === 'expand' && o.assetId === asset.id),
    'asset with low targetUtilization and huge total stock must not enumerate expand'
  );
  assert.ok(
    !plan.chosen.some((o) => o.kind === 'expand' && o.assetId === asset.id),
    'asset with low targetUtilization and huge total stock must not be chosen for expand'
  );
});

test('phase 3B static contract: src/game/ai contains no hardcoded sector/building/resource names', () => {
  const forbidden = [
    'farm', 'water', 'glacier_water', 'wind_water', 'iron', 'coal', 'oil', 'rare', 'uranium',
    'deep_extractor', 'recycler', 'wood_power', 'charcoal_kiln', 'coal_power', 'nuclear_plant',
    'solar_panel', 'steel_mill', 'refinery', 'biofuel_plant', 'ammo_plant', 'hitech_fab',
    'consumer_goods_factory', 'truck_station', 'depot', 'city_logistics', 'warehouse', 'housing',
    'hospital', 'security_hq', 'entertainment_hub', 'heating_plant', 'outpost',
    'food', 'fuel', 'steel', 'goods', 'hitech', 'ammo', 'energy', 'heat', 'logistics',
  ];
  const re = new RegExp(`\\b(${forbidden.join('|')})\\b`);
  const root = path.join(process.cwd(), 'src', 'game', 'ai');
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) out.push(...walk(p));
      else if (/\.(ts|tsx)$/.test(name)) out.push(p);
    }
    return out;
  };
  for (const file of walk(root)) {
    const text = fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((line) => !/^\s*import\s/.test(line) && !/^\s*\/\//.test(line))
      .join('\n');
    const match = text.match(re);
    assert.equal(match, null, `${file} contains hardcoded catalog name: ${match?.[0]}`);
  }
});
