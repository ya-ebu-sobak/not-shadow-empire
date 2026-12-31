import assert from 'node:assert/strict';
import test from 'node:test';

import { createSetupState, gameReducer, startGameState } from './reducer';
import { executeEconomicCommand } from './commands/economy';
import { executeEconomicIntent } from './commands/economy/intents';
import { sumAllMoneyCents } from './money';
import type { EconomicCommandAction } from './commands/types';
import type { GameState } from './types';

function makeState(seed = 42): GameState {
  const setup = createSetupState();
  setup.config.seed = seed;
  return startGameState(setup);
}

function findOwnedCity(state: GameState, faction = 0) {
  return state.cities.find((c) => c.owner === faction && c.isCapital) ?? state.cities.find((c) => c.owner === faction)!;
}

test('player reducer and economic command API produce identical state for economic actions', () => {
  const base = makeState(42);
  const city = findOwnedCity(base);
  const asset = base.assets.find((a) => a.cityId === city.id && a.hexId)!;
  const ownedTile = base.tiles.find((t) => t.owner === 0 && t.x !== city.x && t.y !== city.y)!;

  const actions: EconomicCommandAction[] = [
    { type: 'SET_CITY_OVERFLOW_MODE', cityId: city.id, mode: 'sell' },
    { type: 'UPDATE_CITY_AUTO_ORDERS', cityId: city.id, patch: { normalTurns: 3 } },
    { type: 'UPDATE_REGION_POLICY', cityId: city.id, patch: { incomeTaxRate: 5, salesTaxRate: 0, subsidyPerTurn: 0 } },
    { type: 'TOGGLE_AUTO_PROCURE' },
    { type: 'TOGGLE_AUTO_PROCURE_ENERGY' },
    { type: 'TOGGLE_AUTO_PROCURE_LOGISTICS' },
    { type: 'UPDATE_STATE_AUTO_INVEST', patch: { enabled: true, treasurySharePct: 20 } },
    { type: 'UPDATE_AUTO_TRADE_RULE', resource: 'steel', patch: { sellBalancePct: 10, sellAboveStock: 100 } },
    { type: 'APPLY_AUTO_TRADE_ALL', rule: { sellBalancePct: 5, sellAboveStock: null } },
    { type: 'TOGGLE_PAUSE_ASSET', assetId: asset.id },
    { type: 'SET_ASSET_STATE_LOAD', assetId: asset.id, stateLoadPct: 50 },
    { type: 'OPEN_HEX_ASSET', x: ownedTile.x, y: ownedTile.y, sector: 'farm' },
    { type: 'EXPAND_ASSET', assetId: asset.id, units: 1 },
    { type: 'TOGGLE_PAUSE_ASSET_CONSTRUCTION', constructionId: 'missing-construction' },
    { type: 'CANCEL_ASSET_CONSTRUCTION', constructionId: 'missing-construction' },
    { type: 'SUBSIDIZE_REGION', cityId: city.id, amount: 0 },
    { type: 'BUILD_ROAD', x: ownedTile.x, y: ownedTile.y, tier: 1 },
    { type: 'BUILD_ROAD_PATH', path: [[city.x, city.y], [ownedTile.x, ownedTile.y]], tier: 1 },
    { type: 'MARKET_TRADE_RESOURCE', category: 'derived', resource: 'food', direction: 'buy', amount: 1, cityId: city.id },
  ];

  for (const action of actions) {
    const viaReducer = gameReducer(base, action);
    const viaCommand = executeEconomicCommand(base, base.currentFaction, action).state;
    assert.deepEqual(
      viaCommand,
      viaReducer,
      `command parity failed for ${action.type}`
    );
  }
});

test('AI intent executor uses the same command path and keeps money drift at 0', () => {
  const state = makeState(42);
  const city = findOwnedCity(state);
  const asset = state.assets.find((a) => a.cityId === city.id)!;
  const moneyBefore = sumAllMoneyCents(state);
  const res = executeEconomicIntent(state, 0, { kind: 'setAssetStateLoad', assetId: asset.id, stateLoadPct: 60 }, { source: 'ai' });
  assert.equal(res.ok, true);
  assert.notEqual(res.state, state);
  // Command must not mint or destroy credits beyond ledger-tracked transfers.
  const drift = sumAllMoneyCents(res.state) - moneyBefore;
  assert.equal(drift, 0);
});

test('commands perform state transitions through the shared economic handlers', () => {
  const base = makeState(42);
  const city = findOwnedCity(base);
  const state = structuredClone(base);
  const res = executeEconomicCommand(state, 0, {
    type: 'UPDATE_REGION_POLICY',
    cityId: city.id,
    patch: { incomeTaxRate: 10, salesTaxRate: 5, subsidyPerTurn: 0 },
  });
  assert.equal(res.ok, true);
  const updated = res.state.cities.find((c) => c.id === city.id)!;
  assert.equal(updated.policy.incomeTaxRate, 10);
  assert.equal(updated.policy.salesTaxRate, 5);
  assert.equal(updated.classes?.workers?.taxRate, 10);
});
