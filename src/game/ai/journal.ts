import type { AiDecisionRecord, GameState } from '../types';

export const AI_DECISION_JOURNAL_LIMIT = 240;
/** Minimum turn gap between repeated open_rejected summaries for the same city need. */
export const OPEN_REJECTED_JOURNAL_REPEAT_TURNS = 12;
/** Suppress repeated open_blocked:low_utility records for the same city need within this window. */
export const OPEN_BLOCKED_LOW_UTILITY_REPEAT_TURNS = 12;

export type { AiDecisionRecord } from '../types';

function rejectedSignature(record: AiDecisionRecord): string {
  return record.rejected
    .map((r) => `${r.id}:${r.reason}`)
    .sort()
    .join('|');
}

function isDuplicateOpenRejected(
  journal: readonly AiDecisionRecord[] | undefined,
  record: AiDecisionRecord
): boolean {
  if (!record.note?.endsWith(':open_rejected')) return false;
  if (!journal || journal.length === 0) return false;
  const nextRejected = rejectedSignature(record);
  for (let i = journal.length - 1; i >= 0; i--) {
    const prev = journal[i];
    if (
      prev.note?.endsWith(':open_rejected') &&
      prev.faction === record.faction &&
      prev.profile === record.profile &&
      prev.note === record.note &&
      prev.needId === record.needId &&
      rejectedSignature(prev) === nextRejected
    ) {
      return true;
    }
  }
  return false;
}

function isDuplicateOpenBlockedLowUtility(
  journal: readonly AiDecisionRecord[] | undefined,
  record: AiDecisionRecord
): boolean {
  if (!record.note?.endsWith(':open_blocked:low_utility')) return false;
  if (!journal || journal.length === 0) return false;
  for (let i = journal.length - 1; i >= 0; i--) {
    const prev = journal[i];
    if (
      prev.note === record.note &&
      prev.faction === record.faction &&
      prev.profile === record.profile &&
      prev.needId === record.needId &&
      Math.abs(record.turn - prev.turn) <= OPEN_BLOCKED_LOW_UTILITY_REPEAT_TURNS
    ) {
      return true;
    }
  }
  return false;
}

export function appendAiDecisionRecord(
  state: GameState,
  record: AiDecisionRecord,
  limit = AI_DECISION_JOURNAL_LIMIT
): void {
  if (!state.aiDecisionJournal) state.aiDecisionJournal = [];
  if (isDuplicateOpenRejected(state.aiDecisionJournal, record)) return;
  if (isDuplicateOpenBlockedLowUtility(state.aiDecisionJournal, record)) return;
  state.aiDecisionJournal.push(record);
  if (state.aiDecisionJournal.length > limit) {
    state.aiDecisionJournal.splice(0, state.aiDecisionJournal.length - limit);
  }
  if (state.debugLog) {
    if (!state.debugLog.aiDecisions) state.debugLog.aiDecisions = [];
    state.debugLog.aiDecisions.push(record);
    if (state.debugLog.aiDecisions.length > limit) {
      state.debugLog.aiDecisions.splice(0, state.debugLog.aiDecisions.length - limit);
    }
  }
}

export function getAiDecisionJournal(state: Pick<GameState, 'aiDecisionJournal'>): AiDecisionRecord[] {
  return state.aiDecisionJournal ?? [];
}

export function clearAiDecisionJournal(state: GameState): void {
  state.aiDecisionJournal = [];
}

/** Sanitizes persisted AI decision records (save compatibility / bounds). */
export function normalizeAiDecisionRecords(
  raw: unknown,
  limit = AI_DECISION_JOURNAL_LIMIT
): AiDecisionRecord[] {
  if (!Array.isArray(raw)) return [];
  const records: AiDecisionRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Partial<AiDecisionRecord>;
    if (typeof r.turn !== 'number' || !Number.isFinite(r.turn)) continue;
    if (typeof r.faction !== 'number' || !Number.isFinite(r.faction)) continue;
    if (typeof r.profile !== 'string') continue;
    if (typeof r.chosen !== 'string' && r.chosen !== null) continue;
    const options = Array.isArray(r.options)
      ? r.options
          .filter((o) => o && typeof o.id === 'string' && typeof o.kind === 'string')
          .map((o) => ({
            id: o.id,
            kind: o.kind,
            ...(typeof o.utility === 'number' && Number.isFinite(o.utility)
              ? { utility: o.utility }
              : {}),
            ...(typeof o.summary === 'string' ? { summary: o.summary } : {}),
          }))
      : [];
    const rejected = Array.isArray(r.rejected)
      ? r.rejected
          .filter((x) => x && typeof x.id === 'string' && typeof x.reason === 'string')
          .map((x) => ({ id: x.id, reason: x.reason }))
      : [];
    const budgets: Record<string, number> = {};
    if (r.budgets && typeof r.budgets === 'object') {
      for (const [key, value] of Object.entries(r.budgets)) {
        if (typeof value === 'number' && Number.isFinite(value)) budgets[key] = value;
      }
    }
    records.push({
      turn: r.turn,
      faction: r.faction,
      profile: r.profile,
      needId: typeof r.needId === 'string' ? r.needId : null,
      options,
      chosen: r.chosen,
      rejected,
      budgets,
      ...(typeof r.note === 'string' ? { note: r.note } : {}),
    });
  }
  return records.length > limit ? records.slice(records.length - limit) : records;
}

export function formatAiDecisionRecord(record: AiDecisionRecord): string {
  const chosen = record.chosen ?? 'none';
  const rejected = record.rejected.map((r) => `${r.id}: ${r.reason}`).join('; ');
  return `[${record.turn}] f${record.faction} ${record.profile} need=${record.needId ?? '-'} chosen=${chosen}${
    rejected ? ` rejected=[${rejected}]` : ''
  }`;
}
