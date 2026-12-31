import assert from 'node:assert/strict';
import test from 'node:test';

import { buildAgentView } from './ai/view';
import {
  AI_DECISION_JOURNAL_LIMIT,
  appendAiDecisionRecord,
  formatAiDecisionRecord,
  getAiDecisionJournal,
} from './ai/journal';
import { AGENT_PROFILES } from './ai/profiles';
import { NEED_DEFS, NEED_IDS, measureNeed } from './catalog/needs';
import { createDecisionRng, hashDecisionKey } from './ai/rng';
import { createSetupState, startGameState } from './reducer';

function makeState(seed = 42) {
  const setup = createSetupState();
  setup.config.seed = seed;
  return startGameState(setup);
}

test('AgentView is built once from existing simulation state and exposes finite signals', () => {
  const state = makeState(42);
  const view = buildAgentView(state, 0, 'public');
  assert.equal(view.faction, 0);
  assert.equal(view.profile, 'public');
  assert.equal(view.seed, 42);
  assert.ok(view.cities.length > 0);
  assert.equal(view.isAI, Boolean(state.players[0]?.isAI));
  assert.ok(view.budgets.treasuryCents >= 0);
  assert.ok(view.budgets.citizensCents >= 0);
  assert.ok(view.budgets.investPoolCents >= 0);

  for (const city of view.cities) {
    assert.ok(city.balance);
    assert.ok(city.stocks.food);
    assert.ok(city.publicCapacity >= 0);
    for (const needId of NEED_IDS) {
      const measure = measureNeed(needId, view, city);
      assert.ok(Number.isFinite(measure.current), `${needId} current must be finite`);
      assert.ok(Number.isFinite(measure.target), `${needId} target must be finite`);
      assert.ok(Number.isFinite(measure.deficit) && measure.deficit >= 0, `${needId} deficit must be finite`);
      assert.ok(measure.ratio >= 0 && measure.ratio <= 1, `${needId} ratio must be 0..1`);
      const urgency = NEED_DEFS[needId].urgency(measure);
      assert.ok(Number.isFinite(urgency));
    }
  }

  // Profiles are pure data.
  for (const id of ['private', 'public', 'autopilot', 'neutral'] as const) {
    const profile = AGENT_PROFILES[id];
    assert.equal(profile.id, id);
    assert.ok(profile.horizonTurns > 0);
    assert.ok(profile.savingsShare >= 0 && profile.savingsShare <= 1);
  }
});

test('AgentView is deterministic for identical state', () => {
  const state = makeState(42);
  const a = buildAgentView(state, 0, 'private');
  const b = buildAgentView(state, 0, 'private');
  const summarize = (v: ReturnType<typeof buildAgentView>) => ({
    turn: v.turn,
    seed: v.seed,
    budgets: v.budgets,
    cities: v.cities.map((c) => ({
      id: c.id,
      pop: c.pop,
      qol: c.qol,
      stocks: c.stocks,
      needs: NEED_IDS.map((n) => {
        const m = measureNeed(n, v, c);
        return [n, m.current, m.target, m.deficit, m.ratio];
      }),
    })),
  });
  assert.deepEqual(summarize(a), summarize(b));
});

test('structured AI decision journal is bounded and formatable', () => {
  const state = makeState(42);
  const record = {
    turn: state.turn,
    faction: 0,
    profile: 'public',
    needId: 'food',
    options: [{ id: 'open:farm', kind: 'open', utility: 2.5, summary: 'farm site' }],
    chosen: 'open:farm',
    rejected: [{ id: 'open:water', reason: 'no valid site' }],
    budgets: { treasuryCents: 50000, investPoolCents: 12000 },
  };
  appendAiDecisionRecord(state, record);
  assert.equal(getAiDecisionJournal(state).length, 1);
  assert.match(formatAiDecisionRecord(record), /chosen=open:farm/);
  assert.match(formatAiDecisionRecord(record), /no valid site/);

  for (let i = 0; i < 5; i++) {
    appendAiDecisionRecord(state, { ...record, chosen: `x${i}` }, 3);
  }
  assert.equal(getAiDecisionJournal(state).length, 3);
  assert.ok(getAiDecisionJournal(state).every((r) => r.chosen !== 'open:farm'));
  assert.ok(AI_DECISION_JOURNAL_LIMIT >= 3);
});

test('seeded AI RNG is deterministic by (seed, turn, faction, decisionId)', () => {
  assert.equal(hashDecisionKey(1, 2, 3, 'x'), hashDecisionKey(1, 2, 3, 'x'));
  assert.notEqual(hashDecisionKey(1, 2, 3, 'x'), hashDecisionKey(1, 2, 3, 'y'));
  const a = createDecisionRng(7, 3, 0, 'food');
  const b = createDecisionRng(7, 3, 0, 'food');
  const c = createDecisionRng(7, 4, 0, 'food');
  const seqA = Array.from({ length: 8 }, () => a.next());
  const seqB = Array.from({ length: 8 }, () => b.next());
  const seqC = Array.from({ length: 8 }, () => c.next());
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, seqC);
});
