import { createRng } from '../hexMath';

/** Deterministic 32-bit hash over an arbitrary decision key tuple. */
export function hashDecisionKey(...parts: Array<string | number>): number {
  let h = 2166136261 >>> 0;
  const text = parts.join('|');
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export interface DecisionRng {
  seed: number;
  next: () => number;
  int: (maxExclusive: number) => number;
  chance: (p: number) => boolean;
  pick: <T>(items: readonly T[]) => T | undefined;
}

/**
 * Seeded RNG keyed by (seed, turn, faction, decisionId).
 * AI decisions must use this instead of Math.random().
 */
export function createDecisionRng(
  seed: number,
  turn: number,
  faction: number,
  decisionId: string
): DecisionRng {
  const decisionSeed = hashDecisionKey(seed, turn, faction, decisionId);
  const next = createRng(decisionSeed);
  return {
    seed: decisionSeed,
    next,
    int(maxExclusive: number): number {
      if (!Number.isFinite(maxExclusive) || maxExclusive <= 1) return 0;
      return Math.min(maxExclusive - 1, Math.floor(next() * maxExclusive));
    },
    chance(p: number): boolean {
      return next() < Math.max(0, Math.min(1, p));
    },
    pick<T>(items: readonly T[]): T | undefined {
      if (items.length === 0) return undefined;
      return items[Math.min(items.length - 1, Math.floor(next() * items.length))];
    },
  };
}
