import type { AiDifficulty } from '../types';

export type AgentProfileId = 'private' | 'public' | 'autopilot' | 'neutral';

export interface AgentFoundCityWeights {
  fertility: number;
  hydration: number;
  resources: number;
  ruins: number;
  road: number;
  proximity: number;
  safety: number;
}

export interface AgentProfile {
  id: AgentProfileId;
  label: string;
  /** Planning horizon in turns (used by the planner in later phases). */
  horizonTurns: number;
  /** Relative weights for need tags. */
  tagWeights: Record<string, number>;
  /** Fraction of available funds kept as reserve (0..1). */
  savingsShare: number;
  /** Risk tolerance / confidence damping (0..1). */
  riskTolerance: number;
  /** Whether this profile may spend faction treasury. */
  canUseTreasury: boolean;
  /** Whether this profile may found new cities. */
  canFoundCity?: boolean;
  /** Site scoring weights for foundCity options (public profile only). */
  foundCityWeights?: AgentFoundCityWeights;
}

export const AGENT_PROFILES: Record<AgentProfileId, AgentProfile> = {
  private: {
    id: 'private',
    label: 'Частный капитал',
    horizonTurns: 12,
    tagWeights: { vital: 1.0, growth: 0.8, optional: 0.35, service: 0.7 },
    savingsShare: 0.15,
    riskTolerance: 0.7,
    canUseTreasury: false,
  },
  public: {
    id: 'public',
    label: 'Государство (ИИ)',
    horizonTurns: 16,
    tagWeights: { vital: 1.15, growth: 0.9, optional: 0.5, service: 0.85, infrastructure: 0.8 },
    savingsShare: 0.1,
    riskTolerance: 0.65,
    canUseTreasury: true,
    canFoundCity: true,
    foundCityWeights: {
      fertility: 28,
      hydration: 22,
      resources: 14,
      ruins: 10,
      road: 10,
      proximity: 10,
      safety: 14,
    },
  },
  autopilot: {
    id: 'autopilot',
    label: 'Автоинвест игрока',
    horizonTurns: 12,
    tagWeights: { vital: 1.1, growth: 0.85, optional: 0.4, service: 0.8, infrastructure: 0.75 },
    savingsShare: 0.2,
    riskTolerance: 0.6,
    canUseTreasury: true,
  },
  neutral: {
    id: 'neutral',
    label: 'Нейтральный город',
    horizonTurns: 10,
    tagWeights: { vital: 1.0, growth: 0.7, optional: 0.3, service: 0.65 },
    savingsShare: 0.2,
    riskTolerance: 0.55,
    canUseTreasury: false,
  },
};

export const DEFAULT_AI_DIFFICULTY: AiDifficulty = 'standard';

export interface AiDifficultyScaling {
  difficulty: AiDifficulty;
  label: string;
  tagWeightMultiplier: number;
  savingsShareMultiplier: number;
  riskToleranceMultiplier: number;
  foundCityWeightMultiplier: number;
  horizonMultiplier: number;
}

/** Data-only difficulty knobs; they scale base profiles instead of forking planner code. */
export const AI_DIFFICULTY_SCALING: Record<AiDifficulty, AiDifficultyScaling> = {
  relaxed: {
    difficulty: 'relaxed',
    label: 'Мягкий ИИ',
    tagWeightMultiplier: 0.9,
    savingsShareMultiplier: 1.2,
    riskToleranceMultiplier: 0.85,
    foundCityWeightMultiplier: 0.85,
    horizonMultiplier: 0.85,
  },
  standard: {
    difficulty: 'standard',
    label: 'Стандартный ИИ',
    tagWeightMultiplier: 1,
    savingsShareMultiplier: 1,
    riskToleranceMultiplier: 1,
    foundCityWeightMultiplier: 1,
    horizonMultiplier: 1,
  },
  hard: {
    difficulty: 'hard',
    label: 'Жёсткий ИИ',
    tagWeightMultiplier: 1.1,
    savingsShareMultiplier: 0.8,
    riskToleranceMultiplier: 0.9,
    foundCityWeightMultiplier: 1.15,
    horizonMultiplier: 1.15,
  },
};

const scaledProfileCache = new Map<string, AgentProfile>();

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function getAgentProfile(
  id: AgentProfileId,
  difficulty: AiDifficulty = DEFAULT_AI_DIFFICULTY
): AgentProfile {
  const base = AGENT_PROFILES[id];
  if (difficulty === DEFAULT_AI_DIFFICULTY) return base;
  const cacheKey = `${id}:${difficulty}`;
  const cached = scaledProfileCache.get(cacheKey);
  if (cached) return cached;

  const scaling = AI_DIFFICULTY_SCALING[difficulty] ?? AI_DIFFICULTY_SCALING.standard;
  const tagWeights: Record<string, number> = {};
  for (const [tag, weight] of Object.entries(base.tagWeights)) {
    tagWeights[tag] = Number.isFinite(weight)
      ? Number((weight * scaling.tagWeightMultiplier).toFixed(6))
      : weight;
  }
  const foundCityWeights = base.foundCityWeights
    ? {
        fertility: base.foundCityWeights.fertility * scaling.foundCityWeightMultiplier,
        hydration: base.foundCityWeights.hydration * scaling.foundCityWeightMultiplier,
        resources: base.foundCityWeights.resources * scaling.foundCityWeightMultiplier,
        ruins: base.foundCityWeights.ruins * scaling.foundCityWeightMultiplier,
        road: base.foundCityWeights.road * scaling.foundCityWeightMultiplier,
        proximity: base.foundCityWeights.proximity * scaling.foundCityWeightMultiplier,
        safety: base.foundCityWeights.safety * scaling.foundCityWeightMultiplier,
      }
    : undefined;
  const scaled: AgentProfile = {
    ...base,
    horizonTurns: Math.max(1, Math.round(base.horizonTurns * scaling.horizonMultiplier)),
    tagWeights,
    savingsShare: clampUnit(base.savingsShare * scaling.savingsShareMultiplier),
    riskTolerance: clampUnit(base.riskTolerance * scaling.riskToleranceMultiplier),
    ...(foundCityWeights ? { foundCityWeights } : {}),
  };
  scaledProfileCache.set(cacheKey, scaled);
  return scaled;
}

export function resolveAgentDifficulty(state: {
  config?: { aiDifficulty?: AiDifficulty };
}): AiDifficulty {
  const raw = state.config?.aiDifficulty;
  return raw && raw in AI_DIFFICULTY_SCALING ? raw : DEFAULT_AI_DIFFICULTY;
}
