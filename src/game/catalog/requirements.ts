import { hexDistance, hexKey } from '../hexMath';
import { hasUsableSurfaceWater } from '../planet/modifiers';
import {
  getEffectiveCover,
  getForestCoverLevel,
  getTileFertility,
  isForestTile,
} from '../terrainModel';
import type { City, GameState, HexTile, RawResourceType } from '../types';
import type { RequirementSpec } from './types';

export interface RequirementContext {
  state?: Pick<GameState, 'tiles' | 'width' | 'height' | 'riverEdges'> &
    Partial<Pick<GameState, 'cities' | 'assets' | 'villages' | 'planet'>>;
  city?: Pick<City, 'x' | 'y' | 'civTier' | 'owner'>;
  tile?: HexTile | null;
  riverSet?: Set<string>;
  resource?: RawResourceType;
  techs?: readonly string[];
  planetTraits?: readonly string[];
  faction?: number;
  excludeCityId?: string;
  flags?: Partial<Record<'river' | 'coastal' | 'capital' | 'hasRuins', boolean>>;
}

export interface RequirementResult {
  ok: boolean;
  reason?: string;
}

export type RequirementEvaluator<K extends RequirementSpec['kind']> = (
  spec: Extract<RequirementSpec, { kind: K }>,
  ctx: RequirementContext
) => RequirementResult;

export type RequirementRegistry = {
  [K in RequirementSpec['kind']]: RequirementEvaluator<K>;
};

function tile(ctx: RequirementContext): HexTile | null {
  return ctx.tile ?? null;
}

function hasRiver(tile: HexTile | null, ctx: RequirementContext): boolean {
  if (!tile || !ctx.state) return false;
  if (!hasUsableSurfaceWater(ctx.state.planet)) return false;
  if (tile.frozen) return false;
  const rivers = ctx.riverSet ?? new Set(ctx.state.riverEdges ?? []);
  const width = ctx.state.width;
  const height = ctx.state.height;
  const pts: [number, number][] = [
    [tile.x, tile.y],
    [tile.x - 1, tile.y],
    [tile.x + 1, tile.y],
    [tile.x - 1, tile.y + 1],
    [tile.x, tile.y + 1],
    [tile.x - 1, tile.y - 1],
    [tile.x, tile.y - 1],
  ];
  for (const [nx, ny] of pts) {
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
    const neighbor = ctx.state.tiles[ny * width + nx];
    if (neighbor?.frozen) continue;
    if (rivers.has(`${hexKey(tile.x, tile.y)}|${hexKey(nx, ny)}`) || rivers.has(`${hexKey(nx, ny)}|${hexKey(tile.x, tile.y)}`)) {
      return true;
    }
  }
  return false;
}

function hasSeaNeighbor(tile: HexTile | null, ctx: RequirementContext): boolean {
  if (!tile || !ctx.state) return false;
  if (!hasUsableSurfaceWater(ctx.state.planet)) return false;
  if (tile.frozen) return false;
  const { width, height, tiles } = ctx.state;
  const pts: [number, number][] = [
    [tile.x - 1, tile.y],
    [tile.x + 1, tile.y],
    [tile.x - 1, tile.y + 1],
    [tile.x, tile.y + 1],
    [tile.x - 1, tile.y - 1],
    [tile.x, tile.y - 1],
  ];
  for (const [nx, ny] of pts) {
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
    const neighbor = tiles[ny * width + nx];
    if (neighbor?.terrain === 0 && !neighbor.frozen) return true;
  }
  return false;
}

function hasWaterSource(tile: HexTile | null, ctx: RequirementContext): boolean {
  if (!tile) return false;
  if (tile.deposit?.type === 'water' && tile.deposit.reserves > 0) return true;
  return hasRiver(tile, ctx) || hasSeaNeighbor(tile, ctx);
}

function hasRuins(tile: HexTile | null): boolean {
  if (!tile?.ruins) return false;
  const r = tile.ruins;
  const rem =
    Math.max(0, r.creditsCents ?? 0) / 100 +
    Math.max(0, r.credits ?? 0) +
    Math.max(0, r.steel ?? 0) +
    Math.max(0, r.iron ?? 0) +
    Math.max(0, r.fuel ?? 0) +
    Math.max(0, r.rare ?? 0) +
    Math.max(0, r.water ?? 0) +
    Math.max(0, r.food ?? 0) +
    Math.max(0, r.hitech ?? 0);
  return rem > 0;
}

function hasForestTimber(tile: HexTile | null): boolean {
  return Boolean(tile) && isForestTile(tile) && getForestCoverLevel(tile) > 0;
}

function isFertile(tile: HexTile | null): boolean {
  if (!tile) return false;
  return getTileFertility(tile) > 0;
}

export const REQUIREMENT_REGISTRY: RequirementRegistry = {
  deposit(spec, ctx) {
    const t = tile(ctx);
    if (!t?.deposit || t.deposit.type !== spec.resource) {
      return { ok: false, reason: `Требуется жила: ${spec.resource}` };
    }
    if (t.deposit.reserves <= 0) return { ok: false, reason: 'Месторождение истощено' };
    return { ok: true };
  },
  terrain(spec, ctx) {
    const t = tile(ctx);
    if (!t || !spec.anyOf.includes(t.terrain)) {
      return { ok: false, reason: 'Неподходящий рельеф' };
    }
    return { ok: true };
  },
  adjacentWater(_spec, ctx) {
    const t = tile(ctx);
    if (!hasRiver(t, ctx) && !hasSeaNeighbor(t, ctx)) {
      return { ok: false, reason: 'Требуется вода по соседству' };
    }
    return { ok: true };
  },
  adjacentGlacier(_spec, ctx) {
    const t = tile(ctx);
    if (!t || getEffectiveCover(t) !== 'ice') return { ok: false, reason: 'Требуется ледник' };
    return { ok: true };
  },
  waterSource(_spec, ctx) {
    if (!hasWaterSource(tile(ctx), ctx)) {
      return { ok: false, reason: 'Нужна река, море или водоносный слой' };
    }
    return { ok: true };
  },
  fertileLand(_spec, ctx) {
    if (!isFertile(tile(ctx))) return { ok: false, reason: 'Неплодородная земля' };
    return { ok: true };
  },
  ruins(_spec, ctx) {
    if (!hasRuins(tile(ctx))) return { ok: false, reason: 'Нет неразобранных руин' };
    return { ok: true };
  },
  forestTimber(_spec, ctx) {
    const t = tile(ctx);
    if (!t || !isForestTile(t)) return { ok: false, reason: 'Требуется лес' };
    if (!hasForestTimber(t)) return { ok: false, reason: 'В гексе нет деревьев (древесина истощена)' };
    return { ok: true };
  },
  planetTrait(spec, ctx) {
    if (!ctx.planetTraits?.includes(spec.trait)) {
      return { ok: false, reason: `Требуется черта планеты: ${spec.trait}` };
    }
    return { ok: true };
  },
  tech(spec, ctx) {
    if (!ctx.techs?.includes(spec.id)) return { ok: false, reason: `Требуется технология: ${spec.id}` };
    return { ok: true };
  },
  civTier(spec, ctx) {
    const tier = ctx.city?.civTier ?? 0;
    if (tier < spec.min) return { ok: false, reason: `Требуется цивилизационный тир ${spec.min}` };
    return { ok: true };
  },
  cityFlag(spec, ctx) {
    if (ctx.flags?.[spec.flag]) return { ok: true };
    if (spec.flag === 'river' && ctx.tile && hasRiver(ctx.tile, ctx)) return { ok: true };
    return { ok: false, reason: `Требуется условие города: ${spec.flag}` };
  },
  urbanCenter(_spec, ctx) {
    const t = tile(ctx);
    if (ctx.city && t && t.x === ctx.city.x && t.y === ctx.city.y) return { ok: true };
    if (ctx.city && !t) return { ok: true };
    return { ok: false, reason: 'Требуется центр города' };
  },
  nonUrban(_spec, ctx) {
    if (!tile(ctx)) return { ok: false, reason: 'Требуется гекс' };
    return { ok: true };
  },
  ownedByFaction(_spec, ctx) {
    const t = tile(ctx);
    if (!t) return { ok: false, reason: 'Требуется гекс' };
    if (ctx.faction === undefined) return { ok: false, reason: 'Не указана фракция' };
    if (t.owner !== ctx.faction) {
      return { ok: false, reason: 'Клетка должна принадлежать фракции' };
    }
    return { ok: true };
  },
  noSettlement(_spec, ctx) {
    const t = tile(ctx);
    if (!t) return { ok: false, reason: 'Требуется гекс' };
    const cityHere = ctx.state?.cities?.some((c) => c.x === t.x && c.y === t.y);
    const villageHere = ctx.state?.villages?.some((v) => v.x === t.x && v.y === t.y);
    if (cityHere) return { ok: false, reason: 'На клетке уже есть город' };
    if (villageHere) return { ok: false, reason: 'На клетке уже есть деревня' };
    return { ok: true };
  },
  minDistanceFromCity(spec, ctx) {
    const t = tile(ctx);
    if (!t) return { ok: false, reason: 'Требуется гекс' };
    const st = ctx.state;
    const cities = st?.cities
      ? st.cities.filter((c) => c.id !== ctx.excludeCityId)
      : ctx.city
        ? [ctx.city]
        : [];
    if (!cities || cities.length === 0) return { ok: true };
    let nearest = Infinity;
    for (const c of cities) {
      const d = hexDistance(t.x, t.y, c.x, c.y, st?.width ?? 0);
      if (d < nearest) nearest = d;
    }
    if (nearest < spec.distance) {
      return {
        ok: false,
        reason: `Слишком близко к городу (${nearest} < ${spec.distance} гекс.)`,
      };
    }
    return { ok: true };
  },
};

export function evaluateRequirements(
  specs: readonly RequirementSpec[],
  ctx: RequirementContext
): RequirementResult & { failedIndex?: number } {
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const evaluator = REQUIREMENT_REGISTRY[spec.kind] as RequirementEvaluator<RequirementSpec['kind']>;
    const res = evaluator(spec as never, ctx);
    if (!res.ok) return { ok: false, reason: res.reason, failedIndex: i };
  }
  return { ok: true };
}

export function evaluateRequirementList(
  specs: readonly RequirementSpec[],
  ctx: RequirementContext
): { ok: boolean; reason?: string; failed: RequirementSpec[] } {
  const failed: RequirementSpec[] = [];
  let reason: string | undefined;
  for (const spec of specs) {
    const evaluator = REQUIREMENT_REGISTRY[spec.kind] as RequirementEvaluator<RequirementSpec['kind']>;
    const res = evaluator(spec as never, ctx);
    if (!res.ok) {
      failed.push(spec);
      if (!reason) reason = res.reason;
    }
  }
  return { ok: failed.length === 0, reason, failed };
}
