import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { createSetupState, gameReducer, startGameState } from './reducer';
import { sumAllMoneyCents } from './money';
import {
  AGENT_PROFILES,
  AI_DIFFICULTY_SCALING,
  getAgentProfile,
  resolveAgentDifficulty,
} from './ai/profiles';
import {
  AI_DECISION_JOURNAL_LIMIT,
  appendAiDecisionRecord,
  clearAiDecisionJournal,
  normalizeAiDecisionRecords,
} from './ai/journal';
import { buildDebugLogJson } from './debugLog';
import {
  getAssetCatalogIndexes,
  getEntriesProducingOutput,
  getHousingSectors,
} from './catalog/indexes';
import { ASSET_ENTRIES } from './catalog/assets';
import type { AssetEntry } from './catalog/types';
import type { AssetSector, GameState } from './types';
import { normalizeGameState } from '../App';

function makeState(seed: number, patch?: Partial<GameState['config']>): GameState {
  const setup = createSetupState();
  setup.config.seed = seed;
  if (patch) Object.assign(setup.config, patch);
  return startGameState(setup);
}

function autoplayMetrics(state: GameState) {
  return {
    cities: state.cities.length,
    pop: state.cities.reduce((sum, c) => sum + c.pop, 0),
    qol: Number(state.cities.reduce((sum, c) => sum + c.qol, 0).toFixed(2)),
    assets: state.assets.length,
    units: state.assets.reduce((sum, a) => sum + a.units, 0),
    money: sumAllMoneyCents(state),
    treasury0: state.treasuryCents?.[0] ?? 0,
    constructions: (state.assetConstructions ?? []).length,
    pendingOrders: (state.pendingAssetOrders ?? []).length,
    foundProjects: (state.foundCityProjects ?? []).length,
    journal: (state.aiDecisionJournal ?? []).length,
  };
}

test('phase 5 profiles: difficulty scales data-only profiles and standard stays identical', () => {
  assert.equal(getAgentProfile('public', 'standard'), AGENT_PROFILES.public);
  assert.equal(getAgentProfile('private', 'standard'), AGENT_PROFILES.private);
  assert.equal(getAgentProfile('public'), AGENT_PROFILES.public);

  const relaxed = getAgentProfile('public', 'relaxed');
  const hard = getAgentProfile('public', 'hard');
  assert.notEqual(relaxed, AGENT_PROFILES.public);
  assert.notEqual(hard, AGENT_PROFILES.public);
  assert.equal(getAgentProfile('public', 'hard'), hard, 'scaled profiles are cached');
  assert.ok(relaxed.tagWeights.vital < AGENT_PROFILES.public.tagWeights.vital);
  assert.ok(hard.tagWeights.vital > AGENT_PROFILES.public.tagWeights.vital);
  assert.ok(relaxed.savingsShare >= AGENT_PROFILES.public.savingsShare);
  assert.ok(hard.savingsShare <= AGENT_PROFILES.public.savingsShare);
  assert.ok(
    (hard.foundCityWeights?.fertility ?? 0) > (AGENT_PROFILES.public.foundCityWeights?.fertility ?? 0)
  );
  assert.ok(relaxed.horizonTurns <= AGENT_PROFILES.public.horizonTurns);
  assert.ok(hard.horizonTurns >= AGENT_PROFILES.public.horizonTurns);
  for (const scaling of Object.values(AI_DIFFICULTY_SCALING)) {
    assert.ok(scaling.tagWeightMultiplier > 0);
    assert.ok(scaling.savingsShareMultiplier > 0);
  }

  assert.equal(resolveAgentDifficulty({ config: {} }), 'standard');
  assert.equal(resolveAgentDifficulty({ config: { aiDifficulty: 'hard' } }), 'hard');
  assert.equal(
    resolveAgentDifficulty({ config: { aiDifficulty: 'invalid' as any } }),
    'standard'
  );
});

test('phase 5 catalog indexes are built once and tolerate runtime catalog entries', () => {
  const a = getAssetCatalogIndexes();
  const b = getAssetCatalogIndexes();
  assert.equal(a, b, 'catalog indexes must be cached between calls');
  assert.ok(a.entries.length >= Object.keys(ASSET_ENTRIES).length);
  assert.ok(getHousingSectors().has('housing'));
  assert.ok(getEntriesProducingOutput('food').some((e) => e.id === 'farm'));

  const syntheticId = 'phase5_synthetic_crop' as AssetSector;
  const farmOutput = ASSET_ENTRIES.farm.outputResource;
  assert.ok(farmOutput);
  const synthetic: AssetEntry = {
    ...ASSET_ENTRIES.farm,
    id: syntheticId,
    outputResource: farmOutput,
  };
  (ASSET_ENTRIES as Record<string, AssetEntry>).phase5_synthetic_crop = synthetic;
  try {
    const rebuilt = getAssetCatalogIndexes();
    assert.notEqual(rebuilt, a, 'runtime catalog change must invalidate the cache');
    assert.ok(rebuilt.entries.some((e) => e.id === syntheticId));
    assert.ok(
      getEntriesProducingOutput(farmOutput!).some((e) => e.id === syntheticId)
    );
  } finally {
    delete (ASSET_ENTRIES as Record<string, AssetEntry>).phase5_synthetic_crop;
  }
  const restored = getAssetCatalogIndexes();
  assert.equal(restored.entries.some((e) => e.id === syntheticId), false);
});

test('phase 5 journal: normalized on load, bounded, exportable and cleared with debug log', () => {
  const state = makeState(42);
  const malformed = [
    null,
    { turn: 'x', faction: 0, profile: 'public', needId: null, options: [], chosen: null, rejected: [], budgets: {} },
    {
      turn: 3,
      faction: 0,
      profile: 'public',
      needId: 'food',
      options: [{ id: 'open:farm', kind: 'open', utility: 1.5, summary: 'farm' }, { bad: true }],
      chosen: 'open:farm',
      rejected: [{ id: 'open:water', reason: 'no_site' }, { bad: true }],
      budgets: { treasuryCents: 1000, bad: 'x' },
      note: 'city:open',
    },
  ];
  const normalized = normalizeAiDecisionRecords(malformed);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].chosen, 'open:farm');
  assert.equal(normalized[0].options.length, 1);
  assert.equal(normalized[0].rejected.length, 1);
  assert.deepEqual(normalized[0].budgets, { treasuryCents: 1000 });

  for (let i = 0; i < AI_DECISION_JOURNAL_LIMIT + 5; i++) {
    normalized.push({ ...normalized[0], chosen: `c${i}` });
  }
  const bounded = normalizeAiDecisionRecords(normalized);
  assert.equal(bounded.length, AI_DECISION_JOURNAL_LIMIT);
  assert.equal(bounded[bounded.length - 1].chosen, `c${AI_DECISION_JOURNAL_LIMIT + 4}`);

  const record = {
    turn: state.turn,
    faction: 0,
    profile: 'public',
    needId: 'food',
    options: [{ id: 'open:farm', kind: 'open', utility: 2, summary: 'farm' }],
    chosen: 'open:farm',
    rejected: [{ id: 'open:water', reason: 'no_site' }],
    budgets: { treasuryCents: 5000 },
  };
  appendAiDecisionRecord(state, record);
  const exported = JSON.parse(buildDebugLogJson(state));
  assert.equal(exported.aiDecisionJournal.length, 1);
  assert.equal(exported.aiDecisionJournal[0].chosen, 'open:farm');

  // Save/load normalization preserves the journal and difficulty but drops invalid difficulty.
  const saved = structuredClone(state);
  saved.config.aiDifficulty = 'hard';
  const loaded = normalizeGameState(saved);
  assert.equal(loaded.config.aiDifficulty, 'hard');
  assert.equal(loaded.aiDecisionJournal?.length, 1);
  assert.equal(loaded.aiDecisionJournal?.[0].chosen, 'open:farm');

  const invalidSave = structuredClone(saved);
  (invalidSave.config as any).aiDifficulty = 'nightmare';
  assert.equal(normalizeGameState(invalidSave).config.aiDifficulty, undefined);

  const cleared = gameReducer(state, { type: 'CLEAR_DEBUG_LOG' });
  assert.equal(cleared.aiDecisionJournal?.length, 0);

  const local = makeState(42);
  appendAiDecisionRecord(local, record);
  clearAiDecisionJournal(local);
  assert.equal(local.aiDecisionJournal?.length, 0);
});

test('phase 5 debug UI exposes the AI decision journal tab', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src', 'components', 'EconomyLogModal.tsx'),
    'utf8'
  );
  assert.ok(src.includes("'ai'"));
  assert.ok(src.includes('Структурный журнал решений экономического ИИ'));
  assert.ok(src.includes('Отклонено:'));
});

test('phase 5 autoplay matrix: single faction stays drift-free, deterministic and healthy', () => {
  const MATRIX = [
    {
      seed: 7,
      config: { size: 0 as const, water: 0 as const, climate: 0 as const, ruggedness: 0 as const },
      expected: {
        before: { cities: 1, pop: 54272, qol: 18, assets: 4, units: 94, money: 1633140, treasury0: 50000, constructions: 0, pendingOrders: 0, foundProjects: 0, journal: 0 },
        after: { cities: 1, pop: 54597, qol: 18, assets: 7, units: 102, money: 1657935, treasury0: 139216, constructions: 0, pendingOrders: 0, foundProjects: 0, journal: 7 },
      },
    },
    {
      seed: 42,
      config: { size: 0 as const, water: 1 as const, climate: 1 as const, ruggedness: 1 as const },
      expected: {
        before: { cities: 1, pop: 51408, qol: 18, assets: 4, units: 59, money: 2782102, treasury0: 50000, constructions: 0, pendingOrders: 0, foundProjects: 0, journal: 0 },
        after: { cities: 1, pop: 51696, qol: 18, assets: 6, units: 65, money: 2798042, treasury0: 134398, constructions: 1, pendingOrders: 0, foundProjects: 0, journal: 7 },
      },
    },
  ];
  const started = performance.now();
  for (const item of MATRIX) {
    const run = () => {
      const setup = createSetupState();
      setup.config.seed = item.seed;
      Object.assign(setup.config, item.config, {
        players: 1,
        noEnemies: true,
        noNeutrals: true,
      });
      let state = startGameState(setup);
      const before = autoplayMetrics(state);
      for (let turn = 0; turn < 5; turn++) {
        state = gameReducer(state, { type: 'END_TURN' });
        assert.equal(state.lastMoneyDriftCents ?? 0, 0, `seed ${item.seed} turn ${turn} drift`);
        for (const c of state.cities) {
          assert.ok(Number.isFinite(c.pop) && c.pop >= 0);
          assert.ok(Number.isFinite(c.qol));
        }
        for (const a of state.assets) {
          assert.ok(Number.isFinite(a.units) && a.units >= 0);
          assert.ok(Number.isFinite(a.cashCents));
          assert.ok(Number.isFinite(a.investmentBufferCents ?? 0));
        }
        for (const construction of state.assetConstructions ?? []) {
          assert.ok(Number.isFinite(construction.progressBps));
          assert.ok(construction.progressBps >= 0 && construction.progressBps <= 10_000);
          assert.ok(Number.isFinite(construction.createdTurn));
          assert.ok(state.turn - construction.createdTurn <= 12);
          assert.notEqual(construction.status, 'frozen');
        }
        for (const project of state.foundCityProjects ?? []) {
          assert.ok(project.turnsDone <= project.turnsTotal + 6);
        }
        assert.ok((state.assetConstructions ?? []).length <= 8);
        assert.ok((state.pendingAssetOrders ?? []).length <= 8);
      }
      return { state, before, after: autoplayMetrics(state) };
    };

    const a = run();
    const b = run();
    assert.deepEqual(a.before, item.expected.before, `seed ${item.seed} baseline before changed`);
    assert.deepEqual(a.after, item.expected.after, `seed ${item.seed} baseline after changed`);
    assert.deepEqual(b.after, a.after, `seed ${item.seed} autoplay must be deterministic`);
    assert.deepEqual(
      (b.state.aiDecisionJournal ?? []).map((r) => r.chosen),
      (a.state.aiDecisionJournal ?? []).map((r) => r.chosen)
    );
    assert.ok(
      (a.state.assetConstructions ?? []).every(
        (construction) =>
          construction.status === 'active' &&
          construction.progressBps > 0 &&
          a.state.turn - construction.createdTurn <= 12
      ),
      'no stalled or frozen constructions after matrix run'
    );
    assert.equal(a.after.pendingOrders, 0, 'no stuck pending asset orders after matrix run');
    assert.equal(a.after.foundProjects, 0, 'no stuck found-city projects after matrix run');
    assert.ok(a.after.cities >= a.before.cities);
    assert.ok(a.after.assets >= a.before.assets);
    assert.ok(a.after.pop >= a.before.pop * 0.98, 'population must not collapse');
    assert.ok(a.after.qol >= a.before.qol, 'QoL must not regress');
    assert.ok(a.after.journal > 0, 'AI decisions must be journaled');
    for (const rec of a.state.aiDecisionJournal ?? []) {
      assert.equal(typeof rec.turn, 'number');
      assert.equal(typeof rec.profile, 'string');
      assert.ok(Array.isArray(rec.options));
      assert.ok(Array.isArray(rec.rejected));
      assert.ok(rec.chosen === null || typeof rec.chosen === 'string');
    }
  }
  const elapsedMs = performance.now() - started;
  assert.ok(elapsedMs < 60_000, `autoplay matrix exceeded runtime budget: ${elapsedMs}ms`);
});
