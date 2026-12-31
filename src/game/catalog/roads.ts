import type { RequirementSpec } from './types';
import type { RoadTier } from '../types';

/**
 * Catalog entry for a road / logistics infrastructure tier.
 * Road costs are paid in credits to builders; the catalog is the single source
 * of truth for build turns, credit cost and logistics attachment effects.
 */
export interface RoadEntry {
  tier: RoadTier;
  id: string;
  name: string;
  description: string;
  /** Requirements a tile must satisfy before this road tier can be built on it. */
  placement: RequirementSpec[];
  costs: {
    /** Builder credit cost in display credits (converted to cents via toCents). */
    credits: number;
    buildTurns: number;
  };
  effects: {
    decayMultiplier: number;
    baseDecay: number;
    moveCost: number;
    /** Connects the host tile to the faction logistics network once built. */
    logisticsConnection: boolean;
  };
}

const BUILDABLE_ROAD_TERRAIN: RequirementSpec[] = [
  { kind: 'terrain', anyOf: [1, 2, 3, 5, 7] },
  { kind: 'ownedByFaction' },
];

export const ROAD_ENTRIES: Record<RoadTier, RoadEntry> = {
  0: {
    tier: 0,
    id: 'road_none',
    name: 'Бездорожье',
    description: 'Нет дороги; логистика работает с максимальными потерями.',
    placement: [],
    costs: { credits: 0, buildTurns: 0 },
    effects: {
      decayMultiplier: 1,
      baseDecay: 10,
      moveCost: 0,
      logisticsConnection: false,
    },
  },
  1: {
    tier: 1,
    id: 'dirt_road',
    name: 'Грунтовая дорога',
    description: 'Базовая дорога, соединяющая внешние активы с городской сетью.',
    placement: BUILDABLE_ROAD_TERRAIN,
    costs: { credits: 35, buildTurns: 1 },
    effects: {
      decayMultiplier: 0.45,
      baseDecay: 8,
      moveCost: 1,
      logisticsConnection: true,
    },
  },
  2: {
    tier: 2,
    id: 'highway',
    name: 'Шоссе',
    description: 'Улучшенная магистраль с меньшими логистическими потерями.',
    placement: BUILDABLE_ROAD_TERRAIN,
    costs: { credits: 80, buildTurns: 2 },
    effects: {
      decayMultiplier: 0.25,
      baseDecay: 4,
      moveCost: 0.5,
      logisticsConnection: true,
    },
  },
  3: {
    tier: 3,
    id: 'railroad',
    name: 'Железная дорога',
    description: 'Железнодорожная линия с минимальными потерями логистики.',
    placement: BUILDABLE_ROAD_TERRAIN,
    costs: { credits: 140, buildTurns: 3 },
    effects: {
      decayMultiplier: 0.12,
      baseDecay: 2,
      moveCost: 0.5,
      logisticsConnection: true,
    },
  },
};

export const ROAD_TIERS: RoadTier[] = [1, 2, 3];
export const DEFAULT_ROAD_TIER: RoadTier = 1;

export function getRoadEntry(tier: RoadTier): RoadEntry {
  return ROAD_ENTRIES[tier] ?? ROAD_ENTRIES[0];
}

export function isRoadBuildableTier(tier: RoadTier): boolean {
  return ROAD_TIERS.includes(tier);
}
