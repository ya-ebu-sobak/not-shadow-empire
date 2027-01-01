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
    before: { cities: 6, pop: 308303, qolSum: 98, assets: 62, assetUnits: 952, money: 5974776, treasury0: 50000, turn: 1, stocks: 859028 },
    after: { cities: 6, pop: 308346, qolSum: 97, assets: 63, assetUnits: 955, money: 5977610, treasury0: 63837, turn: 1, stocks: 853773 },
  },
  {
    seed: 42,
    config: undefined,
    before: { cities: 6, pop: 293459, qolSum: 91, assets: 74, assetUnits: 953, money: 6663199, treasury0: 50000, turn: 1, stocks: 700771 },
    after: { cities: 6, pop: 293518, qolSum: 91, assets: 75, assetUnits: 956, money: 6666323, treasury0: 63297, turn: 1, stocks: 695446 },
  },
  {
    seed: 7,
    config: {
      size: 0 as const,
      water: 0 as const,
      climate: 0 as const,
      ruggedness: 0 as const,
    },
    before: { cities: 4, pop: 194587, qolSum: 61, assets: 49, assetUnits: 672, money: 3724458, treasury0: 50000, turn: 1, stocks: 443800 },
    after: { cities: 4, pop: 194652, qolSum: 61, assets: 50, assetUnits: 675, money: 3729417, treasury0: 58920, turn: 1, stocks: 438744 },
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
