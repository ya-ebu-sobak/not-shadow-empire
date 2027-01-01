import { createRng, HEX_SIZE, SQRT3, wrapWorldWidth } from '../game/hexMath';
import { isForestTile } from '../game/terrainModel';
import { TERRAN_MODERATE_PALETTE } from '../game/planet/visualTheme';
import type { GameState, PlanetVisualTheme } from '../game/types';
import {
  displaceCircleFromRoadCorridor,
  EMPTY_ROAD_CORRIDOR,
  type RoadCorridorGeometry,
} from './roadCorridor';

/**
 * Forest layer renderer adapted from the reference 72px leaf-crown design:
 *  - 16 pre-rendered 72x72 crown textures (10 broadleaf, 6 conifer)
 *  - deterministic Poisson-disc scatter (min distance 9.8 at R=62), sorted by y
 *  - soft density blobs around forest hexes + ragged noise boundary
 *  - cached per-chunk textures (with neighbor trees / wrap bleed) so trees are
 *    generated once and stay above the hex grid but below units, cities and labels
 */

const REF_HEX_RADIUS = 62;
const RADIUS_SCALE = HEX_SIZE / REF_HEX_RADIUS;

const CROWN_TEX_SIZE = 72;
const BROADLEAF_CROWN_COUNT = 10;
const CONIFER_CROWN_COUNT = 6;
const TOTAL_CROWN_COUNT = BROADLEAF_CROWN_COUNT + CONIFER_CROWN_COUNT;

const SCATTER_MIN_REF = 9.8;
const SCATTER_PAD_REF = 10;
const REF_SCATTER_AREA = 920 * 620;
const REF_SCATTER_ATTEMPTS = 70000;

const EDGE_NOISE_CELL_REF = 28;
const KIND_NOISE_CELL_REF = 60;
const EDGE_NOISE_AMPLITUDE = 0.5 * RADIUS_SCALE;

const CHUNK_TARGET_WORLD = 320;
const CHUNK_PIXEL_SCALE = 2;
const CHUNK_PAD_PX = 4;
const TREE_EXTENT = 16 * RADIUS_SCALE;
const TREE_MAX_DISPLACEMENT = TREE_EXTENT * 1.5;
const ROAD_CORRIDOR_HALF_WIDTH = 1.1;

interface ScatterPoint {
  x: number;
  y: number;
  s: number;
  v: number;
  edge: number;
  kind: number;
}

interface ForestTree {
  x: number;
  y: number;
  size: number;
  crown: number;
  dens: number;
}

interface ForestChunk {
  signature: number;
  canvas: HTMLCanvasElement;
  innerW: number;
  innerH: number;
}

export interface ForestLayerCache {
  seed: number;
  width: number;
  height: number;
  wrapW: number;
  mapH: number;
  tilesRef: GameState['tiles'];
  terrainHash: number;
  themeSignature: string;
  seasonIndex: number;
  forestUnderstory: string;
  forestMask: Uint8Array;
  forestPct: Uint8Array;
  ruinBlockMask: Uint8Array;
  road: RoadCorridorGeometry;
  points: ScatterPoint[];
  crowns: HTMLCanvasElement[];
  chunkCols: number;
  chunkRows: number;
  chunkW: number;
  chunkH: number;
  chunks: Map<string, ForestChunk>;
}

const cachedCrownsByTheme = new Map<string, HTMLCanvasElement[]>();

function resolveForestPalette(theme: PlanetVisualTheme | undefined): typeof TERRAN_MODERATE_PALETTE {
  if (!theme) return TERRAN_MODERATE_PALETTE;
  return {
    ...TERRAN_MODERATE_PALETTE,
    ...theme,
    coverColors: { ...TERRAN_MODERATE_PALETTE.coverColors, ...theme.coverColors },
    terrainColors: { ...TERRAN_MODERATE_PALETTE.terrainColors, ...theme.terrainColors },
    forest: { ...TERRAN_MODERATE_PALETTE.forest, ...theme.forest },
    river: { ...TERRAN_MODERATE_PALETTE.river, ...theme.river },
    forestGround: theme.forestGround ?? TERRAN_MODERATE_PALETTE.forestGround,
    forestUnderstory: theme.forestUnderstory ?? TERRAN_MODERATE_PALETTE.forestUnderstory,
  };
}

function buildCrownTexture(
  isPine: boolean,
  index: number,
  theme: PlanetVisualTheme | undefined
): HTMLCanvasElement {
  const palette = resolveForestPalette(theme);
  const canvas = document.createElement('canvas');
  canvas.width = CROWN_TEX_SIZE;
  canvas.height = CROWN_TEX_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const rnd = createRng(index + 50);
  const hue = isPine
    ? palette.forest.coniferHue + rnd() * 16
    : palette.forest.deciduousHue + rnd() * 20;
  const baseLightness = isPine
    ? palette.forest.coniferLight + rnd() * 4
    : palette.forest.deciduousLight + rnd() * 6;
  const saturation = isPine ? palette.forest.coniferSat : palette.forest.deciduousSat;
  const clumps: [number, number, number][] = [[36, 36, 22]];
  for (let i = 0; i < 5; i++) {
    const angle = i * 1.26 + rnd();
    clumps.push([36 + Math.cos(angle) * 15, 36 + Math.sin(angle) * 15, 12 + rnd() * 5]);
  }

  for (const [cx, cy, radius] of clumps) {
    const leafCount = Math.floor(radius * radius * 0.55);
    for (let i = 0; i < leafCount; i++) {
      const angle = rnd() * Math.PI * 2;
      const q = Math.sqrt(rnd()) * radius;
      const x = cx + Math.cos(angle) * q;
      const y = cy + Math.sin(angle) * q;
      const lit =
        ((36 - x) + (36 - y)) / 40 + (-Math.cos(angle) - Math.sin(angle)) * (q / radius) * 0.35;
      const lightness = baseLightness + lit * 9 + (rnd() - 0.5) * 11;
      ctx.fillStyle = `hsl(${hue + rnd() * 10} ${saturation}% ${lightness}%)`;
      ctx.beginPath();
      ctx.arc(x, y, 1.3 + rnd() * 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return canvas;
}

function getCrownTextures(theme: PlanetVisualTheme | undefined): HTMLCanvasElement[] {
  // Headless test/tooling environments have no DOM canvas; cache geometry still works.
  if (typeof document === 'undefined') return [];
  const key = theme
    ? `${theme.signature}|${JSON.stringify(theme.forest)}`
    : 'baseline';
  const cached = cachedCrownsByTheme.get(key);
  if (cached) return cached;
  if (cachedCrownsByTheme.size > 12) {
    const firstKey = cachedCrownsByTheme.keys().next().value;
    if (firstKey !== undefined) cachedCrownsByTheme.delete(firstKey);
  }
  const crowns: HTMLCanvasElement[] = [];
  for (let i = 0; i < TOTAL_CROWN_COUNT; i++) {
    crowns.push(buildCrownTexture(i >= BROADLEAF_CROWN_COUNT, i, theme));
  }
  cachedCrownsByTheme.set(key, crowns);
  return crowns;
}

function hashNoiseCell(ix: number, iy: number, periodX: number, seed: number): number {
  const px = ((ix % periodX) + periodX) % periodX;
  let h =
    Math.imul(px, 374761393) ^
    Math.imul(iy, 668265263) ^
    Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Smooth value noise scaled to the current hex radius and periodic horizontally
 * across the map cylinder, so forest edges match at the wrap seam.
 */
function makeWorldNoise(
  seed: number,
  cellWorld: number,
  wrapW: number
): (x: number, y: number) => number {
  const periodX = Math.max(1, Math.round(wrapW / Math.max(1e-6, cellWorld)));
  const cellX = wrapW / periodX;
  const cellY = cellWorld;
  const fade = (t: number) => t * t * (3 - 2 * t);
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;

  return (wx: number, wy: number): number => {
    const x = wx / cellX;
    const y = wy / cellY;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = fade(x - ix);
    const fy = fade(y - iy);
    const n00 = hashNoiseCell(ix, iy, periodX, seed);
    const n10 = hashNoiseCell(ix + 1, iy, periodX, seed);
    const n01 = hashNoiseCell(ix, iy + 1, periodX, seed);
    const n11 = hashNoiseCell(ix + 1, iy + 1, periodX, seed);
    return mix(mix(n00, n10, fx), mix(n01, n11, fx), fy);
  };
}

function buildScatterPoints(
  seed: number,
  wrapW: number,
  mapH: number,
  edgeNoise: (x: number, y: number) => number,
  kindNoise: (x: number, y: number) => number
): ScatterPoint[] {
  const minDist = SCATTER_MIN_REF * RADIUS_SCALE;
  const minDistSq = minDist * minDist;
  const pad = SCATTER_PAD_REF * RADIUS_SCALE;
  const domainH = mapH + pad * 2;

  const nx = Math.max(1, Math.round(wrapW / minDist));
  const cellW = wrapW / nx;
  const reachX = cellW < minDist ? 2 : 1;
  const halfW = wrapW * 0.5;

  const attempts = Math.max(
    500,
    Math.round(
      (REF_SCATTER_ATTEMPTS * (wrapW * domainH)) /
        REF_SCATTER_AREA /
        (RADIUS_SCALE * RADIUS_SCALE)
    )
  );

  const rnd = createRng((seed ^ 0x1459a2d3) >>> 0);
  const grid = new Map<number, ScatterPoint[]>();
  const out: ScatterPoint[] = [];

  for (let n = 0; n < attempts; n++) {
    const x = rnd() * wrapW;
    const y = rnd() * domainH - pad;
    const ix = Math.min(nx - 1, Math.max(0, Math.floor(x / cellW)));
    const jy = Math.floor(y / minDist);

    let free = true;
    for (let ox = -reachX; ox <= reachX && free; ox++) {
      const ix2 = ((ix + ox) % nx + nx) % nx;
      for (let oy = -1; oy <= 1 && free; oy++) {
        const bucket = grid.get((jy + oy) * nx + ix2);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const p = bucket[i];
          let dx = p.x - x;
          if (dx > halfW) dx -= wrapW;
          else if (dx < -halfW) dx += wrapW;
          const dy = p.y - y;
          if (dx * dx + dy * dy < minDistSq) {
            free = false;
            break;
          }
        }
      }
    }

    if (!free) continue;

    const s = rnd();
    const v = rnd();
    const point: ScatterPoint = {
      x,
      y,
      s,
      v,
      edge: edgeNoise(x, y),
      kind: kindNoise(x, y),
    };
    const key = jy * nx + ix;
    const bucket = grid.get(key);
    if (bucket) bucket.push(point);
    else grid.set(key, [point]);
    out.push(point);
  }

  out.sort((a, b) => a.y - b.y);
  return out;
}

const FOREST_PCT_STEPS = 20;

function tileForestPct(tile: GameState['tiles'][number]): number {
  if (!isForestTile(tile)) return 0;
  const max = tile.forestMaxTimber ?? 0;
  if (max <= 0) return FOREST_PCT_STEPS;
  const cur = Math.max(0, tile.forestTimber ?? 0);
  if (cur <= 0) return 0;
  return Math.max(1, Math.min(FOREST_PCT_STEPS, Math.round((cur / max) * FOREST_PCT_STEPS)));
}

function buildForestMask(state: GameState): Uint8Array {
  const mask = new Uint8Array(state.width * state.height);
  for (let i = 0; i < state.tiles.length; i++) {
    if (isForestTile(state.tiles[i])) mask[i] = 1;
  }
  return mask;
}

function buildForestPct(state: GameState): Uint8Array {
  const pct = new Uint8Array(state.width * state.height);
  for (let i = 0; i < state.tiles.length; i++) {
    pct[i] = tileForestPct(state.tiles[i]);
  }
  return pct;
}

function buildRuinBlockMask(state: GameState): Uint8Array {
  const mask = new Uint8Array(state.width * state.height);
  for (let i = 0; i < state.tiles.length; i++) {
    const t = state.tiles[i];
    if (Boolean(t.ruins)) mask[i] = 1;
  }
  return mask;
}

function nearestTileForestFrac(
  cache: ForestLayerCache,
  x: number,
  y: number
): number {
  const colStep = HEX_SIZE * SQRT3;
  const rowStep = HEX_SIZE * 1.5;
  const halfW = cache.wrapW * 0.5;
  const approxRow = Math.round((y - HEX_SIZE) / rowStep);
  let bestDist2 = Infinity;
  let bestIdx = -1;

  for (let r = approxRow - 1; r <= approxRow + 1; r++) {
    if (r < 0 || r >= cache.height) continue;
    const rowShift = (r & 1) * 0.5 * colStep;
    const approxCol = Math.round((x - HEX_SIZE - rowShift) / colStep);
    for (let dc = -1; dc <= 1; dc++) {
      const wrappedCol = ((approxCol + dc) % cache.width + cache.width) % cache.width;
      const cx = colStep * (wrappedCol + 0.5 * (r & 1)) + HEX_SIZE;
      const cy = rowStep * r + HEX_SIZE;
      let dx = x - cx;
      if (dx > halfW) dx -= cache.wrapW;
      else if (dx < -halfW) dx += cache.wrapW;
      const dy = y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDist2) {
        bestDist2 = d2;
        bestIdx = r * cache.width + wrappedCol;
      }
    }
  }

  if (bestIdx < 0) return 0;
  // Never bleed forest edge trees onto ruin tiles.
  if (cache.ruinBlockMask[bestIdx]) return 0;
  // Return 0 strictly when nearest hex is depleted forest or non-forest with no active forest reserve.
  if (cache.forestMask[bestIdx]) {
    return cache.forestPct[bestIdx] / FOREST_PCT_STEPS;
  }
  return 1;
}

function densityAt(
  mask: Uint8Array,
  pct: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number
): number {
  const colStep = HEX_SIZE * SQRT3;
  const rowStep = HEX_SIZE * 1.5;
  const influenceR = HEX_SIZE * 1.25;
  const influenceR2 = influenceR * influenceR;
  const halfW = wrapWorldWidth(width) * 0.5;
  const wrapW = halfW * 2;

  const approxRow = Math.round((y - HEX_SIZE) / rowStep);
  let sum = 0;

  // Only nearby non-depleted forest hexes contribute to the compact R*1.25 kernel.
  for (let r = approxRow - 2; r <= approxRow + 2; r++) {
    if (r < 0 || r >= height) continue;
    const rowShift = (r & 1) * 0.5 * colStep;
    const approxCol = Math.round((x - HEX_SIZE - rowShift) / colStep);

    for (let dc = -2; dc <= 2; dc++) {
      const wrappedCol = ((approxCol + dc) % width + width) % width;
      const idx = r * width + wrappedCol;
      if (!mask[idx] || pct[idx] === 0) continue;

      const cx = colStep * (wrappedCol + 0.5 * (r & 1)) + HEX_SIZE;
      const cy = rowStep * r + HEX_SIZE;
      let dx = x - cx;
      if (dx > halfW) dx -= wrapW;
      else if (dx < -halfW) dx += wrapW;
      const dy = y - cy;
      const t = (dx * dx + dy * dy) / influenceR2;
      if (t < 1) {
        const falloff = 1 - t;
        sum += falloff * falloff;
      }
    }
  }

  return sum;
}

function computeChunkSignature(cache: ForestLayerCache, col: number, row: number): number {
  const x0 = col * cache.chunkW;
  const x1 = x0 + cache.chunkW;
  const y0 = row * cache.chunkH;
  const y1 = y0 + cache.chunkH;
  const colStep = HEX_SIZE * SQRT3;
  const rowStep = HEX_SIZE * 1.5;
  const influence = HEX_SIZE * 1.25 + TREE_EXTENT + CHUNK_PAD_PX / CHUNK_PIXEL_SCALE + 2;

  const rMin = Math.max(0, Math.floor((y0 - influence - HEX_SIZE) / rowStep));
  const rMax = Math.min(cache.height - 1, Math.ceil((y1 + influence - HEX_SIZE) / rowStep));

  let hash = 2166136261;
  for (let r = rMin; r <= rMax; r++) {
    const rowShift = (r & 1) * 0.5 * colStep;
    let cMin = Math.floor((x0 - influence - HEX_SIZE - rowShift) / colStep) - 1;
    let cMax = Math.ceil((x1 + influence - HEX_SIZE - rowShift) / colStep) + 1;
    if (cMax - cMin + 1 >= cache.width) {
      cMin = 0;
      cMax = cache.width - 1;
    }
    for (let c = cMin; c <= cMax; c++) {
      const wrappedCol = ((c % cache.width) + cache.width) % cache.width;
      const idx = r * cache.width + wrappedCol;
      hash = Math.imul(
        hash ^ (cache.forestMask[idx] | (cache.forestPct[idx] << 1) | (cache.ruinBlockMask[idx] << 6)),
        16777619
      );
    }
  }
  return hash >>> 0;
}

function findFirstPointAtOrAbove(points: readonly ScatterPoint[], y: number): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].y < y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function buildChunk(
  cache: ForestLayerCache,
  col: number,
  row: number,
  signature: number
): ForestChunk {
  const x0 = col * cache.chunkW;
  const x1 = x0 + cache.chunkW;
  const y0 = row * cache.chunkH;
  const y1 = y0 + cache.chunkH;

  const innerW = Math.max(1, Math.round(cache.chunkW * CHUNK_PIXEL_SCALE));
  const innerH = Math.max(1, Math.round(cache.chunkH * CHUNK_PIXEL_SCALE));
  const canvas = document.createElement('canvas');
  canvas.width = innerW + CHUNK_PAD_PX * 2;
  canvas.height = innerH + CHUNK_PAD_PX * 2;
  const chunk: ForestChunk = { signature, canvas, innerW, innerH };

  const ctx = canvas.getContext('2d');
  if (!ctx) return chunk;

  const sx = innerW / cache.chunkW;
  const sy = innerH / cache.chunkH;
  const ex0 = x0 - CHUNK_PAD_PX / sx;
  const ex1 = x1 + CHUNK_PAD_PX / sx;
  const ey0 = y0 - CHUNK_PAD_PX / sy;
  const ey1 = y1 + CHUNK_PAD_PX / sy;

  const minX = ex0 - TREE_EXTENT;
  const maxX = ex1 + TREE_EXTENT;
  const minY = ey0 - TREE_EXTENT;
  const maxY = ey1 + TREE_EXTENT;

  const trees: ForestTree[] = [];
  const points = cache.points;
  let start = findFirstPointAtOrAbove(points, minY);
  for (; start < points.length && points[start].y <= maxY; start++) {
    const p = points[start];
    const kMin = Math.floor((minX - p.x) / cache.wrapW);
    const kMax = Math.ceil((maxX - p.x) / cache.wrapW);

    const copies: number[] = [];
    for (let k = kMin; k <= kMax; k++) {
      const px = p.x + k * cache.wrapW;
      if (px >= minX && px <= maxX) copies.push(px);
    }
    if (copies.length === 0) continue;

    const hexFrac = nearestTileForestFrac(cache, p.x, p.y);
    if (hexFrac <= 0) continue;
    // Deterministically thin trees inside depleted forest hexes; at 0% none render.
    const keepRoll = (p.v * 733.17 + p.s * 313.71) % 1;
    if (hexFrac < 1 && keepRoll > hexFrac) continue;

    const dens = densityAt(cache.forestMask, cache.forestPct, cache.width, cache.height, p.x, p.y);
    const d = dens + (p.edge - 0.5) * EDGE_NOISE_AMPLITUDE;
    const stray = dens > 0.04 && d > 0.14 && p.v < 0.07;
    if (d <= 0.36 && !stray) continue;

    const isPine = ((p.v * 997) % 1) < (p.kind - 0.3) * 1.3;
    const size = ((isPine ? 15 : 18) + p.s * 6 - (d < 0.45 ? 3 : 0)) * RADIUS_SCALE;
    const crown = isPine
      ? BROADLEAF_CROWN_COUNT + ((p.v * CONIFER_CROWN_COUNT) | 0)
      : (p.v * BROADLEAF_CROWN_COUNT) | 0;

    const objectRadius = Math.max(size * 0.5, 8 * RADIUS_SCALE) + 2 * RADIUS_SCALE;
    const sideHint = Math.floor(p.s * 1000 + p.v * 1000);
    for (let i = 0; i < copies.length; i++) {
      const moved = displaceCircleFromRoadCorridor(
        cache.road,
        cache.wrapW,
        copies[i],
        p.y,
        objectRadius,
        ROAD_CORRIDOR_HALF_WIDTH,
        TREE_MAX_DISPLACEMENT,
        sideHint
      );
      if (!moved.clear || nearestTileForestFrac(cache, moved.x, moved.y) <= 0) continue;
      trees.push({ x: moved.x, y: moved.y, size, crown, dens });
    }
  }

  trees.sort((a, b) => a.y - b.y);

  ctx.setTransform(sx, 0, 0, sy, -ex0 * sx, -ey0 * sy);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Undergrowth pool first: all soft woodland floor circles sit under every tree.
  const underRadius = 8 * RADIUS_SCALE;
  ctx.fillStyle = cache.forestUnderstory;
  ctx.beginPath();
  for (let i = 0; i < trees.length; i++) {
    const t = trees[i];
    if (t.dens <= 0.55) continue;
    ctx.moveTo(t.x + underRadius, t.y);
    ctx.arc(t.x, t.y, underRadius, 0, Math.PI * 2);
  }
  ctx.fill();

  // Then per tree: shadow + crown, back-to-front sorted by y.
  const shadowOffX = 2.5 * RADIUS_SCALE;
  const shadowOffY = 3.5 * RADIUS_SCALE;
  for (let i = 0; i < trees.length; i++) {
    const t = trees[i];
    ctx.fillStyle = 'rgba(20,30,15,.28)';
    ctx.beginPath();
    ctx.arc(t.x + shadowOffX, t.y + shadowOffY, t.size * 0.4, 0, Math.PI * 2);
    ctx.fill();

    const crownImg = cache.crowns[t.crown];
    if (crownImg) {
      ctx.drawImage(crownImg, t.x - t.size / 2, t.y - t.size / 2, t.size, t.size);
    }
  }

  return chunk;
}

function getChunk(cache: ForestLayerCache, col: number, row: number): ForestChunk {
  const key = `${col},${row}`;
  const signature = computeChunkSignature(cache, col, row);
  const existing = cache.chunks.get(key);
  if (existing && existing.signature === signature) return existing;
  const chunk = buildChunk(cache, col, row, signature);
  cache.chunks.set(key, chunk);
  return chunk;
}

/**
 * Keeps the scatter/crown caches across ordinary state updates. Refreshes the
 * terrain mask when terrain changes and the quantized timber percentage array
 * whenever forest reserves change; individual chunks rebuild lazily via signature.
 */
export function syncForestLayerCache(
  prev: ForestLayerCache | null,
  state: GameState,
  terrainHash: number,
  road: RoadCorridorGeometry = EMPTY_ROAD_CORRIDOR
): ForestLayerCache {
  const seed = state.config.seed >>> 0;
  const width = state.width;
  const height = state.height;
  const themeSignature = state.planetVisualTheme?.signature ?? 'default';
  const seasonIndex = state.seasonIndex ?? 0;

  if (
    prev &&
    prev.seed === seed &&
    prev.width === width &&
    prev.height === height &&
    (prev.themeSignature !== themeSignature || prev.seasonIndex !== seasonIndex)
  ) {
    return {
      ...prev,
      tilesRef: state.tiles,
      terrainHash,
      themeSignature,
      seasonIndex,
      forestUnderstory:
        resolveForestPalette(state.planetVisualTheme).forestUnderstory ?? '#46562f',
      forestMask: buildForestMask(state),
      forestPct: buildForestPct(state),
      ruinBlockMask: buildRuinBlockMask(state),
      road,
      crowns: getCrownTextures(state.planetVisualTheme),
      chunks: new Map(),
    };
  }

  if (prev && prev.seed === seed && prev.width === width && prev.height === height) {
    const roadChanged = prev.road.signature !== road.signature;
    if (prev.terrainHash === terrainHash) {
      if (prev.tilesRef === state.tiles) {
        if (!roadChanged) return prev;
        return { ...prev, road, chunks: new Map() };
      }
      let pctChanged = false;
      let blockChanged = false;
      for (let i = 0; i < state.tiles.length; i++) {
        const t = state.tiles[i];
        if (prev.forestPct[i] !== tileForestPct(t)) {
          pctChanged = true;
        }
        const blocked = Boolean(t.ruins) ? 1 : 0;
        if (prev.ruinBlockMask[i] !== blocked) {
          blockChanged = true;
        }
        if (pctChanged && blockChanged) break;
      }
      if (!pctChanged && !blockChanged) {
        return {
          ...prev,
          tilesRef: state.tiles,
          road,
          chunks: roadChanged ? new Map() : prev.chunks,
        };
      }
      return {
        ...prev,
        tilesRef: state.tiles,
        road,
        forestPct: pctChanged ? buildForestPct(state) : prev.forestPct,
        ruinBlockMask: blockChanged ? buildRuinBlockMask(state) : prev.ruinBlockMask,
        chunks: roadChanged ? new Map() : prev.chunks,
      };
    }
    return {
      ...prev,
      tilesRef: state.tiles,
      terrainHash,
      forestMask: buildForestMask(state),
      forestPct: buildForestPct(state),
      ruinBlockMask: buildRuinBlockMask(state),
      road,
      chunks: roadChanged ? new Map() : prev.chunks,
    };
  }

  const wrapW = wrapWorldWidth(width);
  const mapH = height * HEX_SIZE * 1.5 + HEX_SIZE * 0.5;
  const edgeNoise = makeWorldNoise(
    (seed ^ 0x51f15e5d) >>> 0,
    EDGE_NOISE_CELL_REF * RADIUS_SCALE,
    wrapW
  );
  const kindNoise = makeWorldNoise(
    (seed ^ 0x2c1b3c6d) >>> 0,
    KIND_NOISE_CELL_REF * RADIUS_SCALE,
    wrapW
  );
  const points = buildScatterPoints(seed, wrapW, mapH, edgeNoise, kindNoise);
  const chunkCols = Math.max(1, Math.ceil(wrapW / CHUNK_TARGET_WORLD));
  const chunkRows = Math.max(1, Math.ceil(mapH / CHUNK_TARGET_WORLD));

  return {
    seed,
    width,
    height,
    wrapW,
    mapH,
    tilesRef: state.tiles,
    terrainHash,
    themeSignature,
    seasonIndex,
    forestUnderstory:
      resolveForestPalette(state.planetVisualTheme).forestUnderstory ?? '#46562f',
    forestMask: buildForestMask(state),
    forestPct: buildForestPct(state),
    ruinBlockMask: buildRuinBlockMask(state),
    road,
    points,
    crowns: getCrownTextures(state.planetVisualTheme),
    chunkCols,
    chunkRows,
    chunkW: wrapW / chunkCols,
    chunkH: mapH / chunkRows,
    chunks: new Map(),
  };
}

export function drawForestLayer(
  ctx: CanvasRenderingContext2D,
  cache: ForestLayerCache,
  shifts: readonly number[],
  visMinWx: number,
  visMaxWx: number,
  visMinWy: number,
  visMaxWy: number
): void {
  if (shifts.length === 0 || cache.points.length === 0) return;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  for (let row = 0; row < cache.chunkRows; row++) {
    const y0 = row * cache.chunkH;
    const y1 = y0 + cache.chunkH;
    if (y1 < visMinWy || y0 > visMaxWy) continue;

    for (let col = 0; col < cache.chunkCols; col++) {
      const x0 = col * cache.chunkW;
      const x1 = x0 + cache.chunkW;

      let visible = false;
      for (let s = 0; s < shifts.length; s++) {
        const shiftX = shifts[s];
        if (x1 + shiftX >= visMinWx && x0 + shiftX <= visMaxWx) {
          visible = true;
          break;
        }
      }
      if (!visible) continue;

      const chunk = getChunk(cache, col, row);
      for (let s = 0; s < shifts.length; s++) {
        const shiftX = shifts[s];
        if (x1 + shiftX < visMinWx || x0 + shiftX > visMaxWx) continue;
        ctx.drawImage(
          chunk.canvas,
          CHUNK_PAD_PX,
          CHUNK_PAD_PX,
          chunk.innerW,
          chunk.innerH,
          x0 + shiftX,
          y0,
          cache.chunkW,
          cache.chunkH
        );
      }
    }
  }

  ctx.restore();
}
