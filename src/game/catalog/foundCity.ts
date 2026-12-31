import {
  TERRAIN_FERTILITY,
  TERRAIN_MOVE_COST,
  getBaseMarketPriceCents,
} from '../constants';
import {
  getNeighbors,
  hasAnyRoadEdge,
  hexDistance,
  hexKey,
  tileHasRiver,
  tileHasSeaNeighbor,
} from '../hexMath';
import type { City, GameState, HexTile, PhysicalResourceKey, ResourceCost } from '../types';
import { evaluateRequirements } from './requirements';
import type { FoundCityEntry, RequirementSpec } from './types';

export const FOUND_CITY_PASSABLE_TERRAIN: RequirementSpec = {
  kind: 'terrain',
  anyOf: [1, 2, 3, 5],
};

export const DEFAULT_FOUND_CITY_REQUIREMENTS: RequirementSpec[] = [
  { kind: 'ownedByFaction' },
  { kind: 'noSettlement' },
  FOUND_CITY_PASSABLE_TERRAIN,
  { kind: 'minDistanceFromCity', distance: 4 },
];

export const FOUND_CITY_ENTRIES: Record<string, FoundCityEntry> = {
  default: {
    id: 'default',
    name: 'Основание города',
    requirements: DEFAULT_FOUND_CITY_REQUIREMENTS,
    costs: {
      creditsCents: 20_000,
      materials: { steel: 40 },
      buildTurns: 4,
    },
    population: {
      required: 6000,
      minDonorPop: 5000,
      minDonorWorkers: 200,
    },
    bootstrap: {
      supplyTurns: 5,
      // Engine consumption uses per-class basket multipliers (~1.13-1.25x base),
      // so the reserve includes a modest safety margin while preserving the
      // catalog's per-1k-pop norms.
      suppliesPer1kPopPerTurn: { food: 2.4, water: 1.2 },
      allowanceTurns: 4,
      allowanceCentsPerTurn: 6_000,
      essentialSupplySharePct: 100,
    },
    starter: {
      buildings: {},
      assets: [
        { sector: 'truck_station', units: 1, searchRadius: 0, optional: false },
        { sector: 'farm', units: 1, searchRadius: 3, optional: true },
        { sector: 'water', units: 1, searchRadius: 3, optional: true },
      ],
    },
  },
};

export const DEFAULT_FOUND_CITY_ENTRY_ID = 'default';

export function getFoundCityEntry(entryId?: string): FoundCityEntry | undefined {
  const id = entryId ?? DEFAULT_FOUND_CITY_ENTRY_ID;
  return FOUND_CITY_ENTRIES[id];
}

export function foundCityEntryIds(): string[] {
  return Object.keys(FOUND_CITY_ENTRIES).sort();
}

export function foundCityMaterialsCost(entry: FoundCityEntry): ResourceCost {
  const raw: Partial<Record<PhysicalResourceKey, number>> = {};
  const derived: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const [key, qty] of Object.entries(entry.costs.materials ?? {}) as Array<
    [PhysicalResourceKey, number]
  >) {
    if (!Number.isFinite(qty) || qty <= 0) continue;
    if (key === 'iron' || key === 'water' || key === 'rare' || key === 'coal' || key === 'oil' || key === 'uranium') {
      (raw as Record<string, number>)[key] = qty;
    } else {
      (derived as Record<string, number>)[key] = qty;
    }
  }
  return { raw, derived };
}

export function foundCitySupplyNeeds(entry: FoundCityEntry): Partial<Record<PhysicalResourceKey, number>> {
  const out: Partial<Record<PhysicalResourceKey, number>> = {};
  const popK = Math.max(0, entry.population.required) / 1000;
  const turns = Math.max(0, entry.bootstrap.supplyTurns);
  for (const [key, rate] of Object.entries(entry.bootstrap.suppliesPer1kPopPerTurn ?? {}) as Array<
    [PhysicalResourceKey, number]
  >) {
    const qty = Number(((rate ?? 0) * popK * turns).toFixed(2));
    if (qty > 0) out[key] = qty;
  }
  return out;
}

export function foundCitySupplyCost(entry: FoundCityEntry): ResourceCost {
  const needs = foundCitySupplyNeeds(entry);
  const raw: Partial<Record<PhysicalResourceKey, number>> = {};
  const derived: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const [key, qty] of Object.entries(needs) as Array<[PhysicalResourceKey, number]>) {
    if (!qty || qty <= 0) continue;
    if (key === 'iron' || key === 'water' || key === 'rare' || key === 'coal' || key === 'oil' || key === 'uranium') {
      (raw as Record<string, number>)[key] = qty;
    } else {
      (derived as Record<string, number>)[key] = qty;
    }
  }
  return { raw, derived };
}

export interface FoundCitySiteWeights {
  fertility: number;
  hydration: number;
  resources: number;
  ruins: number;
  road: number;
  proximity: number;
  safety: number;
}

export const DEFAULT_FOUND_CITY_SITE_WEIGHTS: FoundCitySiteWeights = {
  fertility: 28,
  hydration: 22,
  resources: 14,
  ruins: 10,
  road: 10,
  proximity: 10,
  safety: 14,
};

function ruinsValue(tile: HexTile): number {
  const r = tile.ruins;
  if (!r) return 0;
  return (
    Math.max(0, r.creditsCents ?? 0) / 100 +
    Math.max(0, r.credits ?? 0) +
    Math.max(0, r.steel ?? 0) +
    Math.max(0, r.iron ?? 0) +
    Math.max(0, r.fuel ?? 0) +
    Math.max(0, r.rare ?? 0) +
    Math.max(0, r.water ?? 0) +
    Math.max(0, r.food ?? 0) +
    Math.max(0, r.hitech ?? 0)
  );
}

/**
 * Deterministic data-driven site score for AI planning. Higher is better.
 * All resource/sector-specific values come from the catalog/constants.
 */
export function scoreFoundCitySite(
  state: GameState,
  faction: number,
  x: number,
  y: number,
  _entry: FoundCityEntry,
  weights: FoundCitySiteWeights = DEFAULT_FOUND_CITY_SITE_WEIGHTS
): number {
  const tile = state.tiles[y * state.width + x];
  if (!tile) return 0;
  const riverSet = new Set(state.riverEdges ?? []);
  const neighbors = getNeighbors(x, y, state.width, state.height);
  const neighborTiles = neighbors
    .map(([nx, ny]) => state.tiles[ny * state.width + nx])
    .filter((t): t is HexTile => Boolean(t));

  // Fertility on tile and immediate surroundings.
  const ownFert = TERRAIN_FERTILITY[tile.terrain] ?? 0;
  const neighFert =
    neighborTiles.length > 0
      ? neighborTiles.reduce((s, t) => s + (TERRAIN_FERTILITY[t.terrain] ?? 0), 0) / neighborTiles.length
      : 0;
  const fertilityScore = Math.min(1, ownFert * 0.8 + neighFert * 0.5);

  // Water source on tile or nearby (river/sea/aquifer).
  let waterScore = 0;
  const hasWaterHere =
    tileHasRiver(riverSet, x, y, state.width, state.height) ||
    tileHasSeaNeighbor(state.tiles, x, y, state.width, state.height) ||
    (tile.deposit?.type === 'water' && tile.deposit.reserves > 0);
  if (hasWaterHere) waterScore = 1;
  else if (
    neighbors.some(([nx, ny]) => {
      const nt = state.tiles[ny * state.width + nx];
      if (!nt) return false;
      return (
        tileHasRiver(riverSet, nx, ny, state.width, state.height) ||
        tileHasSeaNeighbor(state.tiles, nx, ny, state.width, state.height) ||
        (nt.deposit?.type === 'water' && nt.deposit.reserves > 0)
      );
    })
  ) {
    waterScore = 0.65;
  }

  // Nearby deposits (radius 0..2).
  let resourceScore = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const tx = x + dx;
      const ty = y + dy;
      if (tx < 0 || ty < 0 || tx >= state.width || ty >= state.height) continue;
      const t = state.tiles[ty * state.width + tx];
      if (!t?.deposit || t.deposit.reserves <= 0) continue;
      const d = hexDistance(x, y, tx, ty, state.width);
      if (d > 2) continue;
      const price = getBaseMarketPriceCents(t.deposit.type);
      const richness = t.deposit.richness ?? 1;
      resourceScore += (price * richness) / (1000 * (1 + d));
    }
  }
  resourceScore = Math.min(1, resourceScore / 10);

  // Ruins nearby (recyclable materials).
  const ownRuins = ruinsValue(tile);
  const nearRuins = neighborTiles.reduce((s, t) => s + ruinsValue(t), 0);
  const ruinsScore = Math.min(1, Math.log1p(ownRuins + nearRuins * 0.5) / Math.log1p(300_000));

  // Road connectivity.
  const onRoad = tile.road > 0 || hasAnyRoadEdge(state.roadEdges, x, y, state.width, state.height);
  const nearRoad = neighborTiles.some(
    (t) => t.road > 0 || hasAnyRoadEdge(state.roadEdges, t.x, t.y, state.width, state.height)
  );
  const roadScore = onRoad ? 1 : nearRoad ? 0.6 : 0;

  // Distance to own cities: prefer close but outside the minimum radius.
  const ownCities = state.cities.filter((c) => c.owner === faction);
  let proximityScore = 0.5;
  if (ownCities.length > 0) {
    let minOwn = Infinity;
    for (const c of ownCities) {
      const d = hexDistance(x, y, c.x, c.y, state.width);
      if (d < minOwn) minOwn = d;
    }
    if (Number.isFinite(minOwn)) {
      if (minOwn <= 8) proximityScore = 1;
      else if (minOwn <= 14) proximityScore = 1 - (minOwn - 8) / 12;
      else proximityScore = 0.25;
    }
  }

  // Safety: distance from foreign/neutral cities.
  let safetyScore = 1;
  for (const c of state.cities) {
    if (c.owner === faction) continue;
    const d = hexDistance(x, y, c.x, c.y, state.width);
    const hostile = c.owner >= 0;
    if (d < 4) safetyScore = Math.min(safetyScore, hostile ? 0 : 0.3);
    else if (d < 6) safetyScore = Math.min(safetyScore, hostile ? 0.35 : 0.6);
  }

  const passable = TERRAIN_MOVE_COST[tile.terrain] < 9 && tile.terrain !== 4 && tile.terrain !== 7;
  const terrainPenalty = passable ? 0 : 40;

  const score =
    fertilityScore * weights.fertility +
    waterScore * weights.hydration +
    resourceScore * weights.resources +
    ruinsScore * weights.ruins +
    roadScore * weights.road +
    proximityScore * weights.proximity +
    safetyScore * weights.safety -
    terrainPenalty;
  return Number(Math.max(0, score).toFixed(4));
}

/** Convenience helper for preview tooltips / AI diagnostics. */
export function describeFoundCitySiteScore(
  state: GameState,
  faction: number,
  x: number,
  y: number,
  entry: FoundCityEntry
): number {
  return scoreFoundCitySite(state, faction, x, y, entry);
}

export function isFoundCityPassableTerrain(tile: HexTile): boolean {
  return TERRAIN_MOVE_COST[tile.terrain] < 9 && tile.terrain !== 4 && tile.terrain !== 7;
}

/** Non-mutating helper: does tile satisfy catalog placement requirements for a new city? */
export function tileSatisfiesFoundCityPlacement(
  state: GameState,
  faction: number,
  tile: HexTile,
  entry: FoundCityEntry,
  extra?: { excludeCityId?: string }
): { ok: boolean; reason?: string } {
  const res = evaluateRequirements(entry.requirements, {
    state,
    tile,
    faction,
    excludeCityId: extra?.excludeCityId,
    techs: state.research?.[faction],
    riverSet: new Set(state.riverEdges ?? []),
  });
  if (!res.ok) return { ok: false, reason: res.reason };
  if (!isFoundCityPassableTerrain(tile)) return { ok: false, reason: 'Непроходимый рельеф' };
  return { ok: true };
}

export function findNearestOwnCity(
  state: GameState,
  faction: number,
  x: number,
  y: number
): City | null {
  const owned = state.cities.filter((c) => c.owner === faction);
  if (owned.length === 0) return null;
  let best = owned[0];
  let bestDist = hexDistance(x, y, best.x, best.y, state.width);
  for (let i = 1; i < owned.length; i++) {
    const c = owned[i];
    const d = hexDistance(x, y, c.x, c.y, state.width);
    if (d < bestDist || (d === bestDist && c.id.localeCompare(best.id) < 0)) {
      best = c;
      bestDist = d;
    }
  }
  return best;
}

export function tileKeyForFoundCity(x: number, y: number): string {
  return hexKey(x, y);
}
