import assert from 'node:assert/strict';
import test from 'node:test';

import { createSetupState, startGameState } from './reducer';
import { applyEconomyTurn } from './economy';
import { sumAllMoneyCents } from './money';
import type { GameState } from './types';

interface CharacterizationMetrics {
  cities: number;
  pop: number;
  qolSum: number;
  assets: number;
  assetUnits: number;
  money: number;
  treasury0: number;
  turn: number;
  stocks: number;
}

function snapshotMetrics(state: GameState): CharacterizationMetrics {
  return {
    cities: state.cities.length,
    pop: state.cities.reduce((sum, c) => sum + c.pop, 0),
    qolSum: Number(state.cities.reduce((sum, c) => sum + c.qol, 0).toFixed(2)),
    assets: state.assets.length,
    assetUnits: state.assets.reduce((sum, a) => sum + a.units, 0),
    money: sumAllMoneyCents(state),
    treasury0: state.treasuryCents?.[0] ?? 0,
    turn: state.turn,
    stocks: state.cities.reduce(
      (sum, c) =>
        sum +
        ['food', 'water', 'steel', 'goods', 'fuel', 'hitech', 'ammo'].reduce(
          (inner, r) =>
            inner +
            (c.warehouse[r as keyof typeof c.warehouse].state ?? 0) +
            (c.warehouse[r as keyof typeof c.warehouse].workers ?? 0) +
            (c.warehouse[r as keyof typeof c.warehouse].specialists ?? 0) +
            (c.warehouse[r as keyof typeof c.warehouse].elites ?? 0),
          0
        ),
      0
    ),
  };
}

function makeState(seed: number, patch?: Partial<GameState['config']>): GameState {
  const setup = createSetupState();
  setup.config.seed = seed;
  if (patch) Object.assign(setup.config, patch);
  return startGameState(setup);
}

const BASELINE = [
  {
    seed: 11,
    config: undefined as Partial<GameState['config']> | undefined,
    before: { cities: 7, pop: 416020, qolSum: 105, assets: 77, assetUnits: 1148, money: 8475514, treasury0: 50000, turn: 1, stocks: 1038521 },
    after: { cities: 7, pop: 416088, qolSum: 105, assets: 78, assetUnits: 1149, money: 8478159, treasury0: 63084, turn: 1, stocks: 1034737 },
  },
  {
    seed: 42,
    config: undefined,
    before: { cities: 7, pop: 342397, qolSum: 109, assets: 76, assetUnits: 982, money: 6957703, treasury0: 50000, turn: 1, stocks: 852802 },
    after: { cities: 7, pop: 342455, qolSum: 109, assets: 77, assetUnits: 983, money: 6960003, treasury0: 63745, turn: 1, stocks: 849003 },
  },
  {
    seed: 7,
    config: {
      size: 0 as const,
      water: 0 as const,
      climate: 0 as const,
      ruggedness: 0 as const,
    },
    before: { cities: 5, pop: 249579, qolSum: 77, assets: 50, assetUnits: 696, money: 4312167, treasury0: 50000, turn: 1, stocks: 650502 },
    after: { cities: 5, pop: 249637, qolSum: 76, assets: 51, assetUnits: 697, money: 4314697, treasury0: 63277, turn: 1, stocks: 646299 },
  },
];

test('phase 0 characterization: economy turn snapshots stay stable and drift-free', () => {
  for (const item of BASELINE) {
    const state = makeState(item.seed, item.config);
    assert.deepEqual(snapshotMetrics(state), item.before, `seed ${item.seed} pre-turn snapshot drifted`);

    applyEconomyTurn(state, 0);
    assert.equal(state.lastMoneyDriftCents, 0, `seed ${item.seed} must have zero money drift`);
    assert.deepEqual(snapshotMetrics(state), item.after, `seed ${item.seed} post-turn snapshot drifted`);
    for (const c of state.cities) {
      assert.ok(Number.isFinite(c.pop) && c.pop >= 0);
      assert.ok(Number.isFinite(c.qol));
    }
    for (const a of state.assets) {
      assert.ok(Number.isFinite(a.units) && a.units >= 0);
      assert.ok(Number.isFinite(a.cashCents));
    }
  }
});

test('phase 0 characterization: same seed produces identical initial state and turn result', () => {
  const a = makeState(42);
  const b = makeState(42);
  assert.deepEqual(snapshotMetrics(a), snapshotMetrics(b));
  applyEconomyTurn(a, 0);
  applyEconomyTurn(b, 0);
  assert.deepEqual(snapshotMetrics(a), snapshotMetrics(b));
  assert.deepEqual(a.assets.map((x) => [x.id, x.sector, x.units, x.cashCents]), b.assets.map((x) => [x.id, x.sector, x.units, x.cashCents]));
  assert.equal(a.lastMoneyDriftCents, b.lastMoneyDriftCents);
});
