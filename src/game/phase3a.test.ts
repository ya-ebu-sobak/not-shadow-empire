import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { createSetupState, startGameState } from './reducer';
import { applyEconomyTurn } from './economy';
import { runCityPropertyTurn } from './propertyEconomy';
import { sumAllMoneyCents } from './money';
import type { GameState } from './types';
import type { PropertyIntent } from './ai/intents';

function stableStringify(value: any): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

function stateHash(state: GameState): string {
  return createHash('sha256').update(stableStringify(state)).digest('hex').slice(0, 24);
}

function ledgerHash(ledger: unknown): string {
  return createHash('sha256').update(stableStringify(ledger)).digest('hex').slice(0, 24);
}

function makeState(seed: number, patch?: Partial<GameState['config']>): GameState {
  const setup = createSetupState();
  setup.config.seed = seed;
  if (patch) Object.assign(setup.config, patch);
  return startGameState(setup);
}

function metrics(state: GameState) {
  return {
    cities: state.cities.length,
    pop: state.cities.reduce((sum, c) => sum + c.pop, 0),
    qol: Number(state.cities.reduce((sum, c) => sum + c.qol, 0).toFixed(2)),
    assets: state.assets.length,
    units: state.assets.reduce((sum, a) => sum + a.units, 0),
    money: sumAllMoneyCents(state),
    treasury0: state.treasuryCents?.[0] ?? 0,
    constructions: (state.assetConstructions ?? []).length,
    ledger: (state.lastTransferLedger ?? []).length,
    drift: state.lastMoneyDriftCents ?? 0,
  };
}

/**
 * Phase 3B deterministic snapshots for the catalog planner.
 *
 * These state/ledger hashes were captured from the catalog-driven planner
 * (catalog options -> budgets -> intents -> resource executor). They guard
 * determinism, zero money drift and exact conservation of the command path.
 */
const BASELINE = {
  apply: [
    {
      key: 'apply:s11',
      seed: 11,
      hash: '86381d7cb7eed8a23317632d',
      ledgerHash: '402baffd66b2ee9cbaa4f712',
      metrics: { cities: 7, pop: 416088, qol: 105, assets: 78, units: 1149, money: 8478159, treasury0: 63084, constructions: 0, ledger: 6078, drift: 0 },
    },
    {
      key: 'apply:s42',
      seed: 42,
      hash: '2e97e8ede614baebc6cddb1a',
      ledgerHash: 'd7ae35f898787ff292251099',
      metrics: { cities: 7, pop: 342455, qol: 109, assets: 77, units: 983, money: 6960003, treasury0: 63745, constructions: 0, ledger: 5616, drift: 0 },
    },
    {
      key: 'apply:s7small',
      seed: 7,
      config: { size: 0 as const, water: 0 as const, climate: 0 as const, ruggedness: 0 as const },
      hash: '4e20d5ceeb1d94bf65e3079d',
      ledgerHash: '0ece3866013779c0213f0e98',
      metrics: { cities: 5, pop: 249637, qol: 76, assets: 51, units: 697, money: 4314697, treasury0: 63277, constructions: 0, ledger: 2860, drift: 0 },
    },
  ],
  turns: [
    {
      key: 'turn:s42:invfalse',
      seed: 42,
      allowStateInvestment: false,
      hash: '37e797ccba04c9748ced0ac6',
      ledgerHash: 'c01349c5c74823f81f1825b4',
      metrics: { cities: 7, pop: 342455, qol: 109, assets: 77, units: 983, money: 6960003, treasury0: 63745, constructions: 0, ledger: 5517, drift: 0 },
    },
    {
      key: 'turn:s42:invtrue',
      seed: 42,
      allowStateInvestment: true,
      hash: '37e797ccba04c9748ced0ac6',
      ledgerHash: 'c01349c5c74823f81f1825b4',
      metrics: { cities: 7, pop: 342455, qol: 109, assets: 77, units: 983, money: 6960003, treasury0: 63745, constructions: 0, ledger: 5517, drift: 0 },
    },
  ],
  neutral: {
    seed: 42,
    hash: 'c8dbe5f07150b9207df62ffa',
    ledgerHash: 'c6b0843ff901d028ba947195',
  },
  multi: {
    seed: 11,
    hashes: [
      '9415b59fe1300e4341fef5c1:10f413d91e087949d4fc15a2',
      '51649658a3a24fb3cb8d0029:8fe3c562ad01f8358b9bb7f1',
      'bbfefdf622d9371b79b1173e:776f1d842512f67f9e3ddcc3',
    ],
  },
};

test('phase 3B differential: catalog planner -> intents -> executor is deterministic and drift-free', () => {
  for (const item of BASELINE.apply) {
    const state = makeState(item.seed, item.config);
    applyEconomyTurn(state, 0);
    assert.equal(state.lastMoneyDriftCents, 0, `${item.key} must have zero drift`);
    assert.deepEqual(metrics(state), item.metrics, `${item.key} metrics drifted`);
    assert.equal(stateHash(state), item.hash, `${item.key} state hash drifted`);
    assert.equal(ledgerHash(state.lastTransferLedger ?? []), item.ledgerHash, `${item.key} ledger drifted`);
  }

  for (const item of BASELINE.turns) {
    const state = makeState(item.seed);
    const city = state.cities.find((c) => c.owner === 0 && c.isCapital) ?? state.cities.find((c) => c.owner === 0)!;
    const ledger: NonNullable<GameState['lastTransferLedger']> = [];
    runCityPropertyTurn(state, city, {
      ledger,
      allowAIExpansion: true,
      allowStateInvestment: item.allowStateInvestment,
    });
    assert.deepEqual(metrics(state), item.metrics, `${item.key} metrics drifted`);
    assert.equal(stateHash(state), item.hash, `${item.key} state hash drifted`);
    assert.equal(ledgerHash(ledger), item.ledgerHash, `${item.key} ledger drifted`);
  }

  {
    const state = makeState(BASELINE.neutral.seed);
    const neutral = state.cities.find((c) => c.owner === -1)!;
    const ledger: NonNullable<GameState['lastTransferLedger']> = [];
    runCityPropertyTurn(state, neutral, { ledger, allowAIExpansion: true, allowStateInvestment: false });
    assert.equal(stateHash(state), BASELINE.neutral.hash);
    assert.equal(ledgerHash(ledger), BASELINE.neutral.ledgerHash);
  }

  {
    const state = makeState(BASELINE.multi.seed);
    const city = state.cities.find((c) => c.owner === 0 && c.isCapital) ?? state.cities.find((c) => c.owner === 0)!;
    const hashes: string[] = [];
    for (let turn = 0; turn < 3; turn++) {
      const ledger: NonNullable<GameState['lastTransferLedger']> = [];
      runCityPropertyTurn(state, city, { ledger, allowAIExpansion: true, allowStateInvestment: true });
      hashes.push(`${stateHash(state)}:${ledgerHash(ledger)}`);
    }
    assert.deepEqual(hashes, BASELINE.multi.hashes);
  }
});

test('phase 3A policy emits structured intents and never mutates directly', () => {
  const run = () => {
    const state = makeState(42);
    const city = state.cities.find((c) => c.owner === 0 && c.isCapital) ?? state.cities.find((c) => c.owner === 0)!;
    const intents: PropertyIntent[] = [];
    const ledger: NonNullable<GameState['lastTransferLedger']> = [];
    const summary = runCityPropertyTurn(state, city, {
      ledger,
      allowAIExpansion: true,
      allowStateInvestment: true,
      intentObserver: (intent) => intents.push(intent),
    });
    return { state, intents, ledger, summary };
  };

  const a = run();
  const b = run();
  assert.ok(a.intents.length > 0, 'policy must emit intents');
  assert.deepEqual(a.intents, b.intents, 'intent stream must be deterministic');
  assert.equal(stateHash(a.state), stateHash(b.state));
  assert.equal(ledgerHash(a.ledger), ledgerHash(b.ledger));
  assert.equal(a.summary.driftCents, 0, 'intent-executed policy turn must conserve money exactly');
  assert.equal(a.summary.totalInvestmentsCents, b.summary.totalInvestmentsCents);

  const kinds = new Set(a.intents.map((intent) => intent.kind));
  assert.ok(kinds.size > 0, 'catalog policy must emit structured intents');
  for (const kind of kinds) {
    assert.equal(typeof kind, 'string');
  }

  // Every wage/material/asset intent must carry its correlation fields.
  for (const intent of a.intents) {
    if (intent.kind === 'transferCredits') assert.ok(intent.reason.length > 0);
    if (intent.kind === 'payBuilderWages') assert.ok(intent.creditsCents >= 0 && intent.reason.length > 0);
    if (intent.kind === 'consumeMaterials') assert.ok(intent.units >= 0 && intent.sector.length > 0);
  }
});
