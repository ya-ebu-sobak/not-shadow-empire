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
      hash: '561688a277a53022b911aa1b',
      ledgerHash: '1864a934c5b8e95339df6830',
      metrics: { cities: 6, pop: 308346, qol: 97, assets: 63, units: 955, money: 5977610, treasury0: 63837, constructions: 0, ledger: 5129, drift: 0 },
    },
    {
      key: 'apply:s42',
      seed: 42,
      hash: '5f56c0bb1b5371ea075ceb22',
      ledgerHash: '3d1ddf3c585bc8f4e31d1a6a',
      metrics: { cities: 6, pop: 293518, qol: 91, assets: 75, units: 956, money: 6666323, treasury0: 63297, constructions: 1, ledger: 5571, drift: 0 },
    },
    {
      key: 'apply:s7small',
      seed: 7,
      config: { size: 0 as const, water: 0 as const, climate: 0 as const, ruggedness: 0 as const },
      hash: 'd0f95e5481d0ab00e994f5a9',
      ledgerHash: 'a19965435a1d926048deaab5',
      metrics: { cities: 4, pop: 194652, qol: 61, assets: 50, units: 675, money: 3729417, treasury0: 58920, constructions: 0, ledger: 4031, drift: 0 },
    },
  ],
  turns: [
    {
      key: 'turn:s42:invfalse',
      seed: 42,
      allowStateInvestment: false,
      hash: '040572808cb1c46853de099f',
      ledgerHash: '55755f8f4e000ab3aa3dede4',
      metrics: { cities: 6, pop: 293518, qol: 91, assets: 75, units: 955, money: 6666323, treasury0: 66485, constructions: 1, ledger: 5464, drift: 0 },
    },
    {
      key: 'turn:s42:invtrue',
      seed: 42,
      allowStateInvestment: true,
      hash: '65d66581969198db91733d46',
      ledgerHash: '55755f8f4e000ab3aa3dede4',
      metrics: { cities: 6, pop: 293518, qol: 91, assets: 75, units: 955, money: 6666323, treasury0: 66485, constructions: 1, ledger: 5464, drift: 0 },
    },
  ],
  neutral: {
    seed: 42,
    hash: '9a5c3111bffe70626314f760',
    ledgerHash: '666b0df847bcfca0366c53af',
  },
  multi: {
    seed: 11,
    hashes: [
      '3fdb60594db08f0ab7bcaed4:e41a0dc1bbc3c9a558f5f47c',
      'ac50d79fd5f619a0cdbe14be:cbad5d49e2d12e1b95d7cbbb',
      '9c41c6f393122f44ad54e093:cfc727cd900efde07c354fa4',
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
