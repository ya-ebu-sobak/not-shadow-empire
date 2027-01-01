import { getNeighbors, tileHasRiver } from './hexMath';
import type {
  CoverType,
  HexTile,
  RuinsDeposit,
  TerrainType,
} from './types';

/**
 * Central terrain layer model.
 *
 * Base terrain has exactly five types:
 *   0 liquid, 1 plain, 2 hills, 3 canyon, 4 mountain
 *
 * Forest / swamp / arid / ice are surfaces (`cover`) layered on top of the
 * compatible base terrain. Ruins are represented exclusively by `tile.ruins`.
 */

export const TERRAIN_NAMES: Record<TerrainType, string> = {
  0: 'Вода',
  1: 'Равнины',
  2: 'Холмы',
  3: 'Каньоны',
  4: 'Горы',
};

export const TERRAIN_COLORS: Record<TerrainType, string> = {
  0: '#354F64', // liquid — muted slate-blue
  1: '#78815C', // plains — calm muted sage-olive
  2: '#80795E', // hills — rolling khaki-taupe upland
  3: '#6F6252', // canyon — weathered fissure stone
  4: '#78746A', // mountains — weathered warm slate-granite
};

export const COVER_NAMES: Record<CoverType, string> = {
  none: 'Без покрова',
  forest: 'Лес',
  swamp: 'Болото',
  arid: 'Засушливая земля',
  ice: 'Лёд',
};

export const COVER_COLORS: Record<CoverType, string> = {
  none: 'transparent',
  forest: '#46583E',
  swamp: '#4C5A45',
  arid: '#A89472',
  ice: '#AAB8C2',
};

export const TERRAIN_MOVE_COST: Record<TerrainType, number> = {
  0: 99,
  1: 1,
  2: 2,
  3: 99,
  4: 99,
};

export const TERRAIN_DEFENSE: Record<TerrainType, number> = {
  0: 1,
  1: 1,
  2: 1.4,
  3: 1.35,
  4: 1.65,
};

export const TERRAIN_FERTILITY: Record<TerrainType, number> = {
  0: 0,
  1: 1.0,
  2: 0.6,
  3: 0,
  4: 0,
};

export const TERRAIN_CONCEAL_MULT: Record<TerrainType, number> = {
  0: 0.7,
  1: 0.85,
  2: 1.25,
  3: 1.2,
  4: 1.4,
};

export const TERRAIN_ENTRENCH_BASE: Record<TerrainType, number> = {
  0: 0,
  1: 2,
  2: 3,
  3: 2,
  4: 2,
};

export const COVER_MOVE_COST_DELTA: Record<CoverType, number> = {
  none: 0,
  forest: 1,
  swamp: 1,
  arid: 0,
  ice: 1,
};

export const COVER_DEFENSE_MULT: Record<CoverType, number> = {
  none: 1,
  forest: 1.25,
  swamp: 1.15,
  arid: 1,
  ice: 1.05,
};

/** Multipliers relative to base terrain fertility (calibrated to legacy values on plains). */
export const COVER_FERTILITY_MULT: Record<CoverType, number> = {
  none: 1,
  forest: 0.85,
  swamp: 0.75,
  arid: 0.3,
  ice: 0,
};

/** Multipliers calibrated so plain+cover matches legacy conceal values (forest 1.45, arid 0.75, ice 0.9). */
export const COVER_CONCEAL_MULT: Record<CoverType, number> = {
  none: 1,
  forest: 1.45 / 0.85,
  swamp: 1.35 / 0.85,
  arid: 0.75 / 0.85,
  ice: 0.9 / 0.85,
};

export const COVER_ENTRENCH_DELTA: Record<CoverType, number> = {
  none: 0,
  forest: 2,
  swamp: 1,
  arid: -1,
  ice: -1,
};

/** Matrix of valid `terrain × cover` combinations. */
export const COVER_TERRAIN_COMPATIBILITY: Record<TerrainType, readonly CoverType[]> = {
  0: ['none'],
  1: ['none', 'forest', 'swamp', 'arid', 'ice'],
  2: ['none', 'forest', 'swamp', 'arid', 'ice'],
  3: ['none', 'arid', 'ice'],
  4: ['none', 'ice'],
};

/**
 * Forest cover level thresholds based on remaining timber:
 *   0 none, 1 sparse (1..4999), 2 forest (5000..9999), 3 dense (>=10000).
 */
export const FOREST_COVER_THRESHOLDS = [0, 1, 5000, 10000] as const;

/** Ruin stock threshold above which ruins grant their defensive/concealment bonus. */
export const RUINS_COMBAT_BONUS_THRESHOLD = 5000;
export const RUINS_DEFENSE_FLOOR = 1.45;
export const RUINS_CONCEAL_FLOOR = 1.5;
export const RUINS_ENTRENCH_FLOOR = 4;

export function isCoverCompatible(terrain: TerrainType, cover: CoverType): boolean {
  return COVER_TERRAIN_COMPATIBILITY[terrain]?.includes(cover) ?? false;
}

export function isLiquidTile(tile: Pick<HexTile, 'terrain'> | null | undefined): boolean {
  return tile?.terrain === 0;
}

export function isHillTile(tile: Pick<HexTile, 'terrain'> | null | undefined): boolean {
  return tile?.terrain === 2;
}

export function isCanyonTile(tile: Pick<HexTile, 'terrain'> | null | undefined): boolean {
  return tile?.terrain === 3;
}

export function isMountainTile(tile: Pick<HexTile, 'terrain'> | null | undefined): boolean {
  return tile?.terrain === 4;
}

export function isIceCoverTile(
  tile: (Pick<HexTile, 'terrain'> & { cover?: CoverType }) | null | undefined
): boolean {
  return getEffectiveCover(tile) === 'ice';
}

export function getEffectiveCover(
  tile: Pick<HexTile, 'terrain'> & { cover?: CoverType } | null | undefined
): CoverType {
  if (!tile) return 'none';
  const cover = tile.cover ?? 'none';
  return isCoverCompatible(tile.terrain, cover) ? cover : 'none';
}

export function getForestCoverLevel(
  tile: (Pick<HexTile, 'terrain'> & { cover?: CoverType; forestTimber?: number }) | null | undefined
): number {
  if (!tile || getEffectiveCover(tile) !== 'forest') return 0;
  const timber = Math.max(0, tile.forestTimber ?? 0);
  if (timber < FOREST_COVER_THRESHOLDS[1]) return 0;
  if (timber < FOREST_COVER_THRESHOLDS[2]) return 1;
  if (timber < FOREST_COVER_THRESHOLDS[3]) return 2;
  return 3;
}

export function isForestTile(
  tile: (Pick<HexTile, 'terrain'> & { cover?: CoverType }) | null | undefined
): boolean {
  return getEffectiveCover(tile) === 'forest';
}

export function hasForestTimber(
  tile: (Pick<HexTile, 'terrain'> & { cover?: CoverType; forestTimber?: number }) | null | undefined
): boolean {
  return isForestTile(tile) && (tile?.forestTimber ?? 0) > 0;
}

export function getDefaultFertility(terrain: TerrainType, cover: CoverType = 'none'): number {
  const base = TERRAIN_FERTILITY[terrain] ?? 0;
  if (base <= 0) return 0;
  const effective = isCoverCompatible(terrain, cover) ? cover : 'none';
  return Number((base * COVER_FERTILITY_MULT[effective]).toFixed(4));
}

export function getTileFertility(
  tile: (Pick<HexTile, 'terrain'> & { cover?: CoverType; fertility?: number }) | null | undefined
): number {
  if (!tile) return 0;
  if (typeof tile.fertility === 'number' && Number.isFinite(tile.fertility)) {
    return Math.max(0, tile.fertility);
  }
  return getDefaultFertility(tile.terrain, getEffectiveCover(tile));
}

export function getTileMoveCost(
  tile: (Pick<HexTile, 'terrain'> & { cover?: CoverType }) | null | undefined
): number {
  if (!tile) return 99;
  const base = TERRAIN_MOVE_COST[tile.terrain] ?? 99;
  if (base > 9) return 99;
  const cover = getEffectiveCover(tile);
  return Math.max(1, Math.min(99, base + COVER_MOVE_COST_DELTA[cover]));
}

export function isTilePassable(
  tile: (Pick<HexTile, 'terrain'> & { cover?: CoverType }) | null | undefined
): boolean {
  return getTileMoveCost(tile) < 9;
}

/** Placement terrain for closed hydroponics domes: passable non-liquid plains/hills. */
export function isHydroponicsSite(
  tile: (Pick<HexTile, 'terrain'> & { cover?: CoverType }) | null | undefined
): boolean {
  if (!tile) return false;
  if (tile.terrain !== 1 && tile.terrain !== 2) return false;
  return isTilePassable(tile);
}

/** Vehicles cannot traverse high alpine terrain (mountains are already generally impassable). */
export function isTilePassableForVehicle(
  tile: (Pick<HexTile, 'terrain'> & { cover?: CoverType }) | null | undefined
): boolean {
  if (!isTilePassable(tile)) return false;
  return tile?.terrain !== 4;
}

function ruinsTotal(ruins: Partial<RuinsDeposit> | null | undefined): number {
  if (!ruins) return 0;
  const credits =
    typeof ruins.creditsCents === 'number'
      ? Math.max(0, ruins.creditsCents) / 100
      : Math.max(0, ruins.credits ?? 0);
  return (
    credits +
    Math.max(0, ruins.steel ?? 0) +
    Math.max(0, ruins.iron ?? 0) +
    Math.max(0, ruins.fuel ?? 0) +
    Math.max(0, ruins.rare ?? 0) +
    Math.max(0, ruins.water ?? 0) +
    Math.max(0, ruins.food ?? 0) +
    Math.max(0, ruins.hitech ?? 0)
  );
}

export function hasRuinCombatBonus(
  tile: (Pick<HexTile, 'terrain'> & { ruins?: Partial<RuinsDeposit> | null }) | null | undefined
): boolean {
  return Boolean(tile?.ruins) && ruinsTotal(tile?.ruins) > RUINS_COMBAT_BONUS_THRESHOLD;
}

export function getTileDefenseMult(
  tile: (Pick<HexTile, 'terrain'> & { cover?: CoverType; ruins?: Partial<RuinsDeposit> | null }) | null | undefined
): number {
  if (!tile) return 1;
  const cover = getEffectiveCover(tile);
  let mult = (TERRAIN_DEFENSE[tile.terrain] ?? 1) * COVER_DEFENSE_MULT[cover];
  if (hasRuinCombatBonus(tile)) mult = Math.max(mult, RUINS_DEFENSE_FLOOR);
  return mult;
}

export function getTileConcealMult(
  tile: (Pick<HexTile, 'terrain'> & { cover?: CoverType; ruins?: Partial<RuinsDeposit> | null }) | null | undefined
): number {
  if (!tile) return 1;
  const cover = getEffectiveCover(tile);
  let mult = (TERRAIN_CONCEAL_MULT[tile.terrain] ?? 1) * COVER_CONCEAL_MULT[cover];
  if (hasRuinCombatBonus(tile)) mult = Math.max(mult, RUINS_CONCEAL_FLOOR);
  return mult;
}

export function getTileEntrenchBase(
  tile: (Pick<HexTile, 'terrain'> & { cover?: CoverType; ruins?: Partial<RuinsDeposit> | null }) | null | undefined
): number {
  if (!tile) return 0;
  const cover = getEffectiveCover(tile);
  let base = Math.max(
    0,
    (TERRAIN_ENTRENCH_BASE[tile.terrain] ?? 0) + COVER_ENTRENCH_DELTA[cover]
  );
  if (hasRuinCombatBonus(tile)) base = Math.max(base, RUINS_ENTRENCH_FLOOR);
  return base;
}

/** Recomputes the cached `tile.hasRiver` flag from the canonical `riverEdges` list. */
export function syncTileRiverCache(
  tiles: ReadonlyArray<Pick<HexTile, 'x' | 'y' | 'hasRiver'>>,
  riverEdges: readonly string[],
  width: number,
  height: number
): void {
  const riverSet = new Set(riverEdges);
  for (const tile of tiles) {
    tile.hasRiver = tileHasRiver(riverSet, tile.x, tile.y, width, height);
  }
}

/** Convenience helper for small generated/test grids. */
export function countNeighborsWithCover(
  tiles: readonly HexTile[],
  width: number,
  height: number,
  x: number,
  y: number,
  cover: CoverType
): number {
  let count = 0;
  for (const [nx, ny] of getNeighbors(x, y, width, height)) {
    const nt = tiles[ny * width + nx];
    if (nt && getEffectiveCover(nt) === cover) count++;
  }
  return count;
}
