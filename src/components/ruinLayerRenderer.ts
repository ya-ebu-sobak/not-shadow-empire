import { RUINS_TERRAIN_THRESHOLD } from '../game/constants';
import { ruinsTotal } from '../game/economy';
import {
  createRng,
  getNeighbors,
  hexCenter,
  HEX_SIZE,
  SQRT3,
  wrapDeltaX,
  wrapWorldWidth,
} from '../game/hexMath';
import type { GameState, HexTile } from '../game/types';
import {
  circleIntersectsRoadCorridor,
  displaceRectFromRoadCorridor,
  EMPTY_ROAD_CORRIDOR,
  rectIntersectsRoadCorridor,
  type RoadCorridorGeometry,
} from './roadCorridor';

/**
 * Organic ruined urban block renderer using a forest-like continuous density field:
 *  - Deterministic axis-aligned BSP city blocks & lots generated once per map
 *    from `state.config.seed` across the seamless world cylinder (no hard hex clipping).
 *  - Smooth radial density field weighted by each tile's remaining ruin ratio,
 *    modulated multiplicatively by periodic value noise so edges dissolve organically
 *    into adjacent terrain and strictly vanish to zero when ruins are dismantled.
 *  - Layered soft ash/concrete ground pools drawn strictly under visible buildings
 *    (batched single paths so overlaps never double-darken, no rectangular square aprons
 *    and no orphaned bridge strokes).
 *  - Crumbling wall/rubble rendering near sparse outskirts; walls leave genuine open
 *    breaches so the underlying ground shows through.
 *  - Low-reserve ruin hexes (< RUINS_TERRAIN_THRESHOLD) render proportionally sparser.
 *  - Ruins never overlap onto water hexes or stylized terrain coastlines.
 */

const BLOCK_SPLIT_ALWAYS = 18;
const BLOCK_SPLIT_MAYBE = 12;
const BLOCK_SPLIT_PROB = 0.5;
const STREET_WIDE_THRESHOLD = 52;
const STREET_WIDE = 2.6;
const STREET_MIN = 1.2;
const STREET_RANGE = 0.8; // 1.2 .. 2.0

const LOT_GAP = 0.6;
const LOT_HALF_GAP = LOT_GAP * 0.5;
const MIN_SIDE = 1.8;
const BUILDING_MAX_DEFAULT = 6;
const BUILDING_MAX_LARGE = 8;
const BUILDING_LARGE_PROB = 0.35;

// Seam inset matches LOT_HALF_GAP so the gap across x=0 / x=wrapW equals LOT_GAP (0.6).
const SEAM_INSET = LOT_HALF_GAP;

// Forest-like continuous density field parameters.
const INFLUENCE_R = HEX_SIZE * 1.45;
const INFLUENCE_R2 = INFLUENCE_R * INFLUENCE_R;
const EDGE_NOISE_CELL_WORLD = HEX_SIZE * 0.52;
const RUIN_CUTOFF = 0.16;
const RUIN_FULL_D = 0.82;
const RUIN_INV_SPAN = 1 / (RUIN_FULL_D - RUIN_CUTOFF);

// Visual palette and dimensions.
const HALO_COLOR = 'rgba(114, 111, 104, 0.34)';
const GROUND_COLOR = 'rgba(134, 134, 131, 0.72)';
const GROUND_MIN_KEEP_PROB = 0.28;
const HALO_EXTRA_PAD = 1.9;
const GROUND_EXTRA_PAD = 1.35;
const MAX_GROUND_EXTENT = BUILDING_MAX_LARGE * 0.65 + HALO_EXTRA_PAD + 2;

const SHADOW_OFFSET = 0.6;
const SHADOW_COLOR = 'rgba(10,10,12,.42)';
const WALL_COLOR = '#cfcfc9';
const WALL_WEATHERED_COLOR = '#a9a79f';
const FLOOR_COLOR = '#484846';
const WALL_INSET = 0.6;
const INNER_WALL_THRESHOLD = 4.4;
const INNER_WALL_PROB = 0.6;
const INNER_WALL_THICKNESS = 0.45;
const RUBBLE_MIN = 0.4;
const RUBBLE_RANGE = 0.4; // 0.4 .. 0.8
const RUBBLE_COLOR_A = '#9d9d98';
const RUBBLE_COLOR_B = '#6d6a63';
const RUBBLE_AREA_PER_PIECE = 3.6;

const CHUNK_TARGET_WORLD = 256;
const CHUNK_PIXEL_SCALE = 3;
const CHUNK_PAD_PX = 4;
const WATER_MASK_SCALE = 2;
const ROAD_CORRIDOR_HALF_WIDTH = 1.2;
const RUIN_ROAD_CLEARANCE = ROAD_CORRIDOR_HALF_WIDTH + SHADOW_OFFSET;
const RUIN_MAX_DISPLACEMENT = HEX_SIZE * 0.5;

// Exact terrainRenderer.ts shoreline constants (ref R=48 coordinate space)
const REF_R = 48;
const REF_SCALE = REF_R / HEX_SIZE;
const REF_HW = Math.sqrt(3) * REF_R;
const REF_INV_R15 = 1 / (REF_R * 1.5);
const REF_INV_HW = 1 / REF_HW;
const REF_INV_30 = 1 / 30;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface RuinChunk {
  signature: number;
  canvas: HTMLCanvasElement | null;
  innerW: number;
  innerH: number;
}

interface VisibleBuilding {
  x: number;
  y: number;
  w: number;
  h: number;
  mx: number;
  my: number;
  seed: number;
  keepProb: number;
}

export interface RuinLayerCache {
  seed: number;
  width: number;
  height: number;
  wrapW: number;
  mapH: number;
  tilesRef: GameState['tiles'];
  /** Global continuous BSP building geometry stored in flat typed arrays. */
  bX: Float32Array;
  bY: Float32Array;
  bW: Float32Array;
  bH: Float32Array;
  bRank: Float32Array;
  bEdge: Float32Array;
  bSeed: Uint32Array;
  bHexIdx: Int32Array;
  /** Closest building index per hex center (-1 if none), used to keep a tiny core visible while ratio > 0. */
  hexCoreBuilding: Int32Array;
  /** Spatial chunk lookup of building indices whose centers fall inside each chunk. */
  chunkBuildingIds: Int32Array[];
  /** Dynamic per-tile state updated when tiles change. */
  waterMask: Uint8Array;
  coastalMask: Uint8Array;
  /** For coastal hexes, closest dry building index (-1 if none). */
  dryCoreBuilding: Map<number, number>;
  ratio: Float32Array;
  road: RoadCorridorGeometry;
  /** Chunk cache. */
  chunkCols: number;
  chunkRows: number;
  chunkW: number;
  chunkH: number;
  chunks: Map<string, RuinChunk>;
}

function isTileWater(tile: HexTile | undefined): boolean {
  if (!tile) return true;
  if (tile.terrain === 0) return true;
  if (tile.terrain === 8 && tile.baseTerrain === 0) return true;
  return false;
}

function ruinClusterMetadataEquals(a: HexTile | undefined, b: HexTile | undefined): boolean {
  const ac = a?.ruinClusterCenter;
  const bc = b?.ruinClusterCenter;
  if (ac?.[0] !== bc?.[0] || ac?.[1] !== bc?.[1]) return false;
  const ad = a?.ruinClusterDir;
  const bd = b?.ruinClusterDir;
  return ad?.dx === bd?.dx && ad?.dy === bd?.dy;
}

/**
 * Normalizes remaining ruin stock to [0, 1] using RUINS_TERRAIN_THRESHOLD (5,000) as
 * the minimum full-density reference so low-reserve outskirt hexes render naturally sparser
 * than dense urban cores, while depleted hexes hit strictly 0.
 */
function tileRuinRatio(tile: HexTile | undefined): number {
  if (!tile || !tile.ruins || isTileWater(tile)) return 0;
  const total = ruinsTotal(tile.ruins);
  if (total <= 0) return 0;
  const refMax = Math.max(RUINS_TERRAIN_THRESHOLD, tile.ruins.maxTotal ?? 0);
  return total >= refMax ? 1 : total / refMax;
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

function findNearestHexWrapped(
  x: number,
  y: number,
  width: number,
  height: number,
  wrapW: number
): { col: number; row: number; cx: number; cy: number; idx: number; dist2: number } | null {
  const colStep = HEX_SIZE * SQRT3;
  const rowStep = HEX_SIZE * 1.5;
  const approxRow = Math.round((y - HEX_SIZE) / rowStep);
  const rMin = Math.max(0, approxRow - 1);
  const rMax = Math.min(height - 1, approxRow + 1);

  let bestDist2 = Infinity;
  let bestCol = -1;
  let bestRow = -1;
  let bestCx = 0;
  let bestCy = 0;

  for (let r = rMin; r <= rMax; r++) {
    const cy = rowStep * r + HEX_SIZE;
    const dy = y - cy;
    const dy2 = dy * dy;
    const rowShift = (r & 1) * 0.5 * colStep;
    const approxCol = Math.round((x - HEX_SIZE - rowShift) / colStep);

    for (let dc = -1; dc <= 1; dc++) {
      const wrappedCol = ((approxCol + dc) % width + width) % width;
      const cx = colStep * (wrappedCol + 0.5 * (r & 1)) + HEX_SIZE;
      const dx = wrapDeltaX(x - cx, wrapW);
      const d2 = dx * dx + dy2;
      if (d2 < bestDist2) {
        bestDist2 = d2;
        bestCol = wrappedCol;
        bestRow = r;
        bestCx = cx;
        bestCy = cy;
      }
    }
  }

  if (bestCol < 0) return null;
  return {
    col: bestCol,
    row: bestRow,
    cx: bestCx,
    cy: bestCy,
    idx: bestRow * width + bestCol,
    dist2: bestDist2,
  };
}

/**
 * Generates the global continuous city block & lot BSP layout once per map seed.
 * Lots flow smoothly across hex borders (no hard hex clipping).
 */
function generateMapBuildings(
  seed: number,
  width: number,
  height: number,
  wrapW: number,
  mapH: number,
  chunkCols: number,
  chunkRows: number,
  chunkW: number,
  chunkH: number
): {
  bX: Float32Array;
  bY: Float32Array;
  bW: Float32Array;
  bH: Float32Array;
  bRank: Float32Array;
  bEdge: Float32Array;
  bSeed: Uint32Array;
  bHexIdx: Int32Array;
  hexCoreBuilding: Int32Array;
  chunkBuildingIds: Int32Array[];
} {
  const tileCount = width * height;
  const rng = createRng((seed ^ 0x52a1b3c7) >>> 0);
  const edgeNoise = makeWorldNoise((seed ^ 0x3b719f2d) >>> 0, EDGE_NOISE_CELL_WORLD, wrapW);

  const rootW = Math.max(0, wrapW - SEAM_INSET * 2);
  const blockStack: Rect[] = rootW >= MIN_SIDE ? [{ x: SEAM_INSET, y: 0, w: rootW, h: mapH }] : [];
  const blocks: Rect[] = [];

  // Phase 1: BSP divide the world rectangle into straight city blocks separated by streets.
  while (blockStack.length > 0) {
    const rect = blockStack.pop()!;
    const horiz = rect.w >= rect.h;
    const len = horiz ? rect.w : rect.h;

    const shouldSplit =
      len > BLOCK_SPLIT_ALWAYS || (len >= BLOCK_SPLIT_MAYBE && rng() < BLOCK_SPLIT_PROB);

    if (!shouldSplit) {
      if (rect.w >= MIN_SIDE && rect.h >= MIN_SIDE) {
        blocks.push(rect);
      }
      continue;
    }

    const street = len > STREET_WIDE_THRESHOLD ? STREET_WIDE : STREET_MIN + rng() * STREET_RANGE;
    const splitPos = (0.32 + rng() * 0.36) * len;
    const lenA = splitPos - street * 0.5;
    const lenB = len - splitPos - street * 0.5;

    if (lenA < MIN_SIDE || lenB < MIN_SIDE) {
      if (rect.w >= MIN_SIDE && rect.h >= MIN_SIDE) {
        blocks.push(rect);
      }
      continue;
    }

    if (horiz) {
      blockStack.push({ x: rect.x + splitPos + street * 0.5, y: rect.y, w: lenB, h: rect.h });
      blockStack.push({ x: rect.x, y: rect.y, w: lenA, h: rect.h });
    } else {
      blockStack.push({ x: rect.x, y: rect.y + splitPos + street * 0.5, w: rect.w, h: lenB });
      blockStack.push({ x: rect.x, y: rect.y, w: rect.w, h: lenA });
    }
  }

  // Phase 2: Subdivide each block into continuous building lots with 0.6 gap.
  const xs: number[] = [];
  const ys: number[] = [];
  const ws: number[] = [];
  const hs: number[] = [];
  const ranks: number[] = [];
  const edges: number[] = [];
  const seeds: number[] = [];
  const hexIdxs: number[] = [];

  const hexCoreBuilding = new Int32Array(tileCount).fill(-1);
  const hexCoreDist2 = new Float32Array(tileCount).fill(Infinity);
  const chunkBuckets: number[][] = Array.from({ length: chunkCols * chunkRows }, () => []);

  const lotStack: Rect[] = [];
  for (let i = 0; i < blocks.length; i++) {
    lotStack.push(blocks[i]);
    while (lotStack.length > 0) {
      const lot = lotStack.pop()!;
      if (lot.w < MIN_SIDE || lot.h < MIN_SIDE) continue;

      const maxSide = rng() < BUILDING_LARGE_PROB ? BUILDING_MAX_LARGE : BUILDING_MAX_DEFAULT;
      if (lot.w <= maxSide && lot.h <= maxSide) {
        const mx = lot.x + lot.w * 0.5;
        const my = lot.y + lot.h * 0.5;
        const nearest = findNearestHexWrapped(mx, my, width, height, wrapW);
        if (!nearest) continue;

        const bi = xs.length;
        xs.push(lot.x);
        ys.push(lot.y);
        ws.push(lot.w);
        hs.push(lot.h);
        ranks.push(rng());
        edges.push(edgeNoise(mx, my));
        seeds.push(((rng() * 0xffffffff) >>> 0) || 1);
        hexIdxs.push(nearest.idx);

        if (nearest.dist2 < hexCoreDist2[nearest.idx]) {
          hexCoreDist2[nearest.idx] = nearest.dist2;
          hexCoreBuilding[nearest.idx] = bi;
        }

        const cCol = Math.min(chunkCols - 1, Math.max(0, Math.floor(mx / chunkW)));
        const cRow = Math.min(chunkRows - 1, Math.max(0, Math.floor(my / chunkH)));
        chunkBuckets[cRow * chunkCols + cCol].push(bi);
        continue;
      }

      const horiz = lot.w >= lot.h;
      const len = horiz ? lot.w : lot.h;
      const splitPos = (0.32 + rng() * 0.36) * len;
      const lenA = splitPos - LOT_HALF_GAP;
      const lenB = len - splitPos - LOT_HALF_GAP;

      if (lenA >= MIN_SIDE) {
        lotStack.push(
          horiz
            ? { x: lot.x, y: lot.y, w: lenA, h: lot.h }
            : { x: lot.x, y: lot.y, w: lot.w, h: lenA }
        );
      }
      if (lenB >= MIN_SIDE) {
        lotStack.push(
          horiz
            ? { x: lot.x + splitPos + LOT_HALF_GAP, y: lot.y, w: lenB, h: lot.h }
            : { x: lot.x, y: lot.y + splitPos + LOT_HALF_GAP, w: lot.w, h: lenB }
        );
      }
    }
  }

  return {
    bX: Float32Array.from(xs),
    bY: Float32Array.from(ys),
    bW: Float32Array.from(ws),
    bH: Float32Array.from(hs),
    bRank: Float32Array.from(ranks),
    bEdge: Float32Array.from(edges),
    bSeed: Uint32Array.from(seeds),
    bHexIdx: Int32Array.from(hexIdxs),
    hexCoreBuilding,
    chunkBuildingIds: chunkBuckets.map((arr) => Int32Array.from(arr)),
  };
}

/**
 * Matches terrainRenderer.ts's exact deterministic shoreline warp so ruin grounds
 * and buildings never bleed onto rendered coastal water.
 */
function createWaterSampler(
  seed: number,
  width: number,
  height: number,
  wrapW: number,
  waterMask: Uint8Array
): (xWorld: number, yWorld: number) => boolean {
  const sSeed = seed | 0;
  const refW = wrapW * REF_SCALE;
  const halfRefW = refW * 0.5;

  const hash = (x: number, y: number, s: number): number => {
    let v =
      Math.imul(x | 0, 374761393) ^
      Math.imul(y | 0, 668265263) ^
      Math.imul(sSeed + s, 1274126177);
    v = Math.imul(v ^ (v >>> 13), 1103515245);
    return ((v ^ (v >>> 16)) >>> 0) * (1 / 4294967296);
  };

  const noise = (x: number, y: number, s: number): number => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const f = x - i;
    const k = y - j;
    const u = f * f * (3 - 2 * f);
    const v = k * k * (3 - 2 * k);
    const a = hash(i, j, s);
    const b = hash(i + 1, j, s);
    const c = hash(i, j + 1, s);
    const d = hash(i + 1, j + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };

  const locateIsWater = (x: number, y: number): boolean => {
    const r0 = Math.round(y * REF_INV_R15);
    const rMin = r0 > 1 ? r0 - 1 : 0;
    const rMax = r0 + 1 < height ? r0 + 1 : height - 1;
    let bd = Infinity;
    let bestWater = false;
    for (let r = rMin; r <= rMax; r++) {
      const rowOff = (r & 1) ? REF_HW * 0.5 : 0;
      const cy = r * REF_R * 1.5 + REF_R;
      const dy = y - cy;
      const dy2 = dy * dy;
      const q0 = Math.round((x - rowOff) * REF_INV_HW);
      for (let dq = -1; dq <= 1; dq++) {
        let q = q0 + dq;
        if (q < 0) q = ((q % width) + width) % width;
        else if (q >= width) q %= width;
        const cx = q * REF_HW + rowOff + REF_R;
        let dx = x - cx;
        if (dx > halfRefW) dx -= refW;
        else if (dx < -halfRefW) dx += refW;
        const d = dx * dx + dy2;
        if (d < bd) {
          bd = d;
          bestWater = waterMask[r * width + q] === 1;
        }
      }
    }
    return bestWater;
  };

  return (xWorld: number, yWorld: number): boolean => {
    const xWrapped = ((xWorld % wrapW) + wrapW) % wrapW;
    const xRef = xWrapped * REF_SCALE;
    const yRef = yWorld * REF_SCALE;

    // Never allow ruins inside a straight water hex either.
    if (locateIsWater(xRef, yRef)) return true;

    // Check the stylized warped coastline from terrainRenderer.ts.
    const x30 = xRef * REF_INV_30;
    const y30 = yRef * REF_INV_30;
    const wx = xRef + (noise(x30, y30, 5) - 0.5) * 18;
    const wy = yRef + (noise(x30, y30, 6) - 0.5) * 18;
    return locateIsWater(wx, wy);
  };
}

function buildingTouchesWater(
  x: number,
  y: number,
  w: number,
  h: number,
  isWaterAt: (xw: number, yw: number) => boolean
): boolean {
  const mx = x + w * 0.5;
  const my = y + h * 0.5;
  const x1 = x + w;
  const y1 = y + h;
  return (
    isWaterAt(x, y) ||
    isWaterAt(mx, y) ||
    isWaterAt(x1, y) ||
    isWaterAt(x, my) ||
    isWaterAt(mx, my) ||
    isWaterAt(x1, my) ||
    isWaterAt(x, y1) ||
    isWaterAt(mx, y1) ||
    isWaterAt(x1, y1) ||
    isWaterAt(x1 + SHADOW_OFFSET, y1 + SHADOW_OFFSET)
  );
}

function computeWaterAndCoastalMasks(
  state: GameState
): { waterMask: Uint8Array; coastalMask: Uint8Array } {
  const { width, height, tiles } = state;
  const n = width * height;
  const waterMask = new Uint8Array(n);
  const coastalMask = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    if (isTileWater(tiles[i])) {
      waterMask[i] = 1;
    }
  }
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const idx = r * width + c;
      if (waterMask[idx]) continue;
      const neighbors = getNeighbors(c, r, width, height);
      for (let k = 0; k < neighbors.length; k++) {
        const [nx, ny] = neighbors[k];
        if (waterMask[ny * width + nx]) {
          coastalMask[idx] = 1;
          break;
        }
      }
    }
  }

  return { waterMask, coastalMask };
}

function findDryCoreBuildingForHex(
  cache: Pick<
    RuinLayerCache,
    | 'width'
    | 'height'
    | 'wrapW'
    | 'chunkCols'
    | 'chunkRows'
    | 'chunkW'
    | 'chunkH'
    | 'chunkBuildingIds'
    | 'bX'
    | 'bY'
    | 'bW'
    | 'bH'
    | 'bHexIdx'
  >,
  idx: number,
  isWaterAt: (xw: number, yw: number) => boolean
): number {
  const col = idx % cache.width;
  const row = (idx / cache.width) | 0;
  const cx = HEX_SIZE * SQRT3 * (col + 0.5 * (row & 1)) + HEX_SIZE;
  const cy = HEX_SIZE * 1.5 * row + HEX_SIZE;

  const cCenter = Math.min(cache.chunkCols - 1, Math.max(0, Math.floor(cx / cache.chunkW)));
  const rCenter = Math.min(cache.chunkRows - 1, Math.max(0, Math.floor(cy / cache.chunkH)));

  let bestBi = -1;
  let bestD2 = Infinity;

  for (let dr = -1; dr <= 1; dr++) {
    const rr = rCenter + dr;
    if (rr < 0 || rr >= cache.chunkRows) continue;
    for (let dc = -1; dc <= 1; dc++) {
      const cc = ((cCenter + dc) % cache.chunkCols + cache.chunkCols) % cache.chunkCols;
      const ids = cache.chunkBuildingIds[rr * cache.chunkCols + cc];
      for (let i = 0; i < ids.length; i++) {
        const bi = ids[i];
        if (cache.bHexIdx[bi] !== idx) continue;
        const bx = cache.bX[bi];
        const by = cache.bY[bi];
        const bw = cache.bW[bi];
        const bh = cache.bH[bi];
        const mx = bx + bw * 0.5;
        const my = by + bh * 0.5;
        const dx = wrapDeltaX(mx - cx, cache.wrapW);
        const dy = my - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 >= bestD2) continue;
        if (buildingTouchesWater(bx, by, bw, bh, isWaterAt)) continue;
        bestD2 = d2;
        bestBi = bi;
      }
    }
  }

  return bestBi;
}

/**
 * Forest-like continuous density kernel weighted by each hex's remaining ruin ratio.
 * Returns 0 when no active ruin hexes lie within INFLUENCE_R.
 */
function sampleRuinDensity(
  ratio: Float32Array,
  width: number,
  height: number,
  wrapW: number,
  x: number,
  y: number
): number {
  const colStep = HEX_SIZE * SQRT3;
  const rowStep = HEX_SIZE * 1.5;
  const halfW = wrapW * 0.5;
  const approxRow = Math.round((y - HEX_SIZE) / rowStep);
  let sum = 0;

  for (let r = approxRow - 2; r <= approxRow + 2; r++) {
    if (r < 0 || r >= height) continue;
    const rowShift = (r & 1) * 0.5 * colStep;
    const cy = rowStep * r + HEX_SIZE;
    const dy = y - cy;
    const dy2 = dy * dy;
    const approxCol = Math.round((x - HEX_SIZE - rowShift) / colStep);

    for (let dc = -2; dc <= 2; dc++) {
      const wrappedCol = ((approxCol + dc) % width + width) % width;
      const w = ratio[r * width + wrappedCol];
      if (w <= 0) continue;

      const cx = colStep * (wrappedCol + 0.5 * (r & 1)) + HEX_SIZE;
      let dx = x - cx;
      if (dx > halfW) dx -= wrapW;
      else if (dx < -halfW) dx += wrapW;
      const t = (dx * dx + dy2) / INFLUENCE_R2;
      if (t < 1) {
        const falloff = 1 - t;
        sum += w * falloff * falloff;
      }
    }
  }

  return sum;
}

function sampleClusterRuinDensity(
  cache: RuinLayerCache,
  baseHexIdx: number,
  x: number,
  y: number
): number {
  const tile = cache.tilesRef[baseHexIdx];
  const center = tile?.ruinClusterCenter;
  if (!center || center[0] < 0 || center[0] >= cache.width || center[1] < 0 || center[1] >= cache.height) {
    return sampleRuinDensity(cache.ratio, cache.width, cache.height, cache.wrapW, x, y);
  }

  const centerIdx = center[1] * cache.width + center[0];
  const localRatio = cache.ratio[baseHexIdx] ?? 0;
  const centerRatio = cache.ratio[centerIdx] ?? 0;
  const strength = Math.max(localRatio, centerRatio);
  if (strength <= 0) return 0;

  const [centerX, centerY] = hexCenter(center[0], center[1]);
  const dx = wrapDeltaX(x - centerX, cache.wrapW);
  const dy = y - centerY;
  const distance = Math.hypot(dx, dy);
  const radial = Math.exp(-distance / (HEX_SIZE * 1.9));
  const angle = Math.atan2(dy, dx);
  const sectorCount = 12;
  const sectorPosition = ((angle + Math.PI) / (Math.PI * 2)) * sectorCount;
  const sector = Math.floor(sectorPosition);
  const sectorT = sectorPosition - sector;
  const fade = sectorT * sectorT * (3 - 2 * sectorT);
  const seed = (
    cache.seed ^
    Math.imul(center[0] + 17, 0x9e3779b1) ^
    Math.imul(center[1] + 31, 0x85ebca6b)
  ) >>> 0;
  const noiseA = hashNoiseCell(sector, 0, sectorCount, seed);
  const noiseB = hashNoiseCell(sector + 1, 0, sectorCount, seed);
  const edgeNoise = noiseA + (noiseB - noiseA) * fade;
  const edgeAngular = 0.68 + edgeNoise * 0.32;
  const angularBlend = Math.min(1, distance / (HEX_SIZE * 1.1));
  const angular = 1 - (1 - edgeAngular) * angularBlend;
  const reserveFactor = 0.4 + 0.6 * localRatio;
  return strength * radial * angular * reserveFactor;
}

function displaceRectTowardCluster(
  cache: RuinLayerCache,
  baseHexIdx: number,
  x: number,
  y: number,
  amount: number
): { x: number; y: number } {
  const dir = cache.tilesRef[baseHexIdx]?.ruinClusterDir;
  if (!dir || amount <= 0) return { x, y };
  const length = Math.hypot(dir.dx, dir.dy);
  if (length <= 1e-4) return { x, y };
  return {
    x: x + (dir.dx / length) * amount,
    y: y + (dir.dy / length) * amount,
  };
}

const HEX_INRADIUS = HEX_SIZE * SQRT3 * 0.5;
const HEX_EDGE_NORMALS: readonly (readonly [number, number])[] = [
  [1, 0],
  [0.5, SQRT3 * 0.5],
  [-0.5, SQRT3 * 0.5],
  [-1, 0],
  [-0.5, -SQRT3 * 0.5],
  [0.5, -SQRT3 * 0.5],
];

function hexContainsPointWrapped(
  cx: number,
  cy: number,
  px: number,
  py: number,
  wrapW: number
): boolean {
  const qx = Math.abs(wrapDeltaX(px - cx, wrapW));
  const qy = Math.abs(py - cy);
  return qx <= HEX_INRADIUS + 0.01 && 0.5 * qx + SQRT3 * 0.5 * qy <= HEX_INRADIUS + 0.01;
}

interface AllowedHex {
  cx: number;
  cy: number;
}

function clusterAllowedHexes(cache: RuinLayerCache, baseHexIdx: number): AllowedHex[] {
  const col = baseHexIdx % cache.width;
  const row = (baseHexIdx / cache.width) | 0;
  const [cx, cy] = hexCenter(col, row);
  const allowed: AllowedHex[] = [{ cx, cy }];
  const center = cache.tilesRef[baseHexIdx]?.ruinClusterCenter;
  if (!center) return allowed;

  for (const [nx, ny] of getNeighbors(col, row, cache.width, cache.height)) {
    const nidx = ny * cache.width + nx;
    if (cache.ratio[nidx] <= 0) continue;
    const nc = cache.tilesRef[nidx]?.ruinClusterCenter;
    if (!nc || nc[0] !== center[0] || nc[1] !== center[1]) continue;
    const [ncx, ncy] = hexCenter(nx, ny);
    allowed.push({ cx: ncx, cy: ncy });
  }
  return allowed;
}

function rectInsideHexUnion(
  cache: RuinLayerCache,
  allowed: readonly AllowedHex[],
  x: number,
  y: number,
  w: number,
  h: number
): boolean {
  const mx = x + w * 0.5;
  const my = y + h * 0.5;
  const pts: readonly (readonly [number, number])[] = [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h],
    [mx, y],
    [mx, y + h],
    [x, my],
    [x + w, my],
    [mx, my],
  ];
  for (let i = 0; i < pts.length; i++) {
    const px = pts[i][0];
    const py = pts[i][1];
    let inside = false;
    for (let k = 0; k < allowed.length; k++) {
      if (hexContainsPointWrapped(allowed[k].cx, allowed[k].cy, px, py, cache.wrapW)) {
        inside = true;
        break;
      }
    }
    if (!inside) return false;
  }
  return true;
}

function clampRectIntoHomeHex(
  cache: RuinLayerCache,
  baseHexIdx: number,
  x: number,
  y: number,
  w: number,
  h: number
): { x: number; y: number } | null {
  const col = baseHexIdx % cache.width;
  const row = (baseHexIdx / cache.width) | 0;
  const [cx, cy] = hexCenter(col, row);
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const originRelX = wrapDeltaX(x + halfW - cx, cache.wrapW);
  const originRelY = y + halfH - cy;
  let rx = originRelX;
  let ry = originRelY;

  for (let iter = 0; iter < 8; iter++) {
    let moved = false;
    for (let k = 0; k < HEX_EDGE_NORMALS.length; k++) {
      const nx = HEX_EDGE_NORMALS[k][0];
      const ny = HEX_EDGE_NORMALS[k][1];
      const support = Math.abs(nx) * halfW + Math.abs(ny) * halfH;
      const limit = HEX_INRADIUS - support;
      const d = nx * rx + ny * ry;
      if (d > limit) {
        rx -= nx * (d - limit);
        ry -= ny * (d - limit);
        moved = true;
      }
    }
    if (!moved) break;
  }

  for (let k = 0; k < HEX_EDGE_NORMALS.length; k++) {
    const nx = HEX_EDGE_NORMALS[k][0];
    const ny = HEX_EDGE_NORMALS[k][1];
    const support = Math.abs(nx) * halfW + Math.abs(ny) * halfH;
    const limit = HEX_INRADIUS - support;
    if (nx * rx + ny * ry > limit + 0.01) return null;
  }

  return { x: x + (rx - originRelX), y: y + (ry - originRelY) };
}

function constrainRectToCluster(
  cache: RuinLayerCache,
  baseHexIdx: number,
  x: number,
  y: number,
  w: number,
  h: number
): { x: number; y: number } | null {
  const allowed = clusterAllowedHexes(cache, baseHexIdx);
  if (rectInsideHexUnion(cache, allowed, x, y, w, h)) return { x, y };
  return clampRectIntoHomeHex(cache, baseHexIdx, x, y, w, h);
}

function buildDynamicState(
  state: GameState,
  geom: Pick<
    RuinLayerCache,
    | 'seed'
    | 'width'
    | 'height'
    | 'wrapW'
    | 'chunkCols'
    | 'chunkRows'
    | 'chunkW'
    | 'chunkH'
    | 'chunkBuildingIds'
    | 'bX'
    | 'bY'
    | 'bW'
    | 'bH'
    | 'bHexIdx'
  >
): {
  waterMask: Uint8Array;
  coastalMask: Uint8Array;
  dryCoreBuilding: Map<number, number>;
  ratio: Float32Array;
} {
  const n = state.width * state.height;
  const { waterMask, coastalMask } = computeWaterAndCoastalMasks(state);
  const dryCoreBuilding = new Map<number, number>();
  const ratio = new Float32Array(n);
  let isWaterAt: ((xw: number, yw: number) => boolean) | null = null;

  for (let i = 0; i < n; i++) {
    const r = tileRuinRatio(state.tiles[i]);
    if (r <= 0) continue;
    ratio[i] = r;
    if (coastalMask[i]) {
      if (!isWaterAt) {
        isWaterAt = createWaterSampler(geom.seed, geom.width, geom.height, geom.wrapW, waterMask);
      }
      dryCoreBuilding.set(i, findDryCoreBuildingForHex(geom, i, isWaterAt));
    }
  }

  return { waterMask, coastalMask, dryCoreBuilding, ratio };
}

function computeChunkSignature(cache: RuinLayerCache, col: number, row: number): {
  signature: number;
  hasRuins: boolean;
  hasCoastalRuin: boolean;
} {
  const x0 = col * cache.chunkW;
  const x1 = x0 + cache.chunkW;
  const y0 = row * cache.chunkH;
  const y1 = y0 + cache.chunkH;
  const colStep = HEX_SIZE * SQRT3;
  const rowStep = HEX_SIZE * 1.5;
  const influence = INFLUENCE_R + MAX_GROUND_EXTENT + CHUNK_PAD_PX / CHUNK_PIXEL_SCALE + 2;

  const rMin = Math.max(0, Math.floor((y0 - influence - HEX_SIZE) / rowStep));
  const rMax = Math.min(cache.height - 1, Math.ceil((y1 + influence - HEX_SIZE) / rowStep));

  let hash = 2166136261;
  let hasRuins = false;
  let hasCoastalRuin = false;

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
      const wm = cache.waterMask[idx];
      const rq = Math.round(cache.ratio[idx] * 10000);
      if (rq > 0) {
        hasRuins = true;
        if (cache.coastalMask[idx]) hasCoastalRuin = true;
      }
      hash = Math.imul(hash ^ (wm | (rq << 1)), 16777619);
    }
  }

  return { signature: hash >>> 0, hasRuins, hasCoastalRuin };
}

/**
 * Draws a single ruined building with genuine open wall breaches (no solid grey
 * rectangular patch painted over the gap) and progressively more weathered/broken
 * silhouettes for sparse outskirts and nearly dismantled ruins.
 */
function drawBuilding(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  shapeSeed: number,
  keepProb: number
): void {
  const rng = createRng(shapeSeed);
  const weathered = keepProb < 0.35;
  const wallColor = weathered ? WALL_WEATHERED_COLOR : WALL_COLOR;

  // Interior floor (darker, slightly softened on sparse crumbling foundations).
  const fx = x + WALL_INSET;
  const fy = y + WALL_INSET;
  const fw = Math.max(0, w - WALL_INSET * 2);
  const fh = Math.max(0, h - WALL_INSET * 2);
  if (!weathered) {
    ctx.fillStyle = FLOOR_COLOR;
    ctx.fillRect(fx, fy, fw, fh);
  } else {
    ctx.fillStyle = 'rgba(72, 72, 70, 0.58)';
    ctx.fillRect(fx, fy, fw, fh);
  }

  // Decide which wall gets a breach (spanning 30–65% of that wall's length).
  const side = Math.floor(rng() * 4);
  const frac = (weathered ? 0.45 : 0.3) + rng() * 0.35;
  const breachRoll = rng();

  const drawWallHorizontal = (wx: number, wy: number, len: number, hasBreach: boolean) => {
    if (!hasBreach) {
      ctx.fillRect(wx, wy, len, WALL_INSET);
      return;
    }
    const bw = len * frac;
    const margin = len - bw >= WALL_INSET * 2 ? WALL_INSET : 0;
    const bx = wx + margin + breachRoll * Math.max(0, len - bw - margin * 2);
    const leftLen = bx - wx;
    if (leftLen > 0.05) ctx.fillRect(wx, wy, leftLen, WALL_INSET);
    const rightStart = bx + bw;
    const rightLen = wx + len - rightStart;
    if (rightLen > 0.05) ctx.fillRect(rightStart, wy, rightLen, WALL_INSET);
  };

  const drawWallVertical = (wx: number, wy: number, len: number, hasBreach: boolean) => {
    if (!hasBreach) {
      ctx.fillRect(wx, wy, WALL_INSET, len);
      return;
    }
    const bh = len * frac;
    const margin = len - bh >= WALL_INSET * 2 ? WALL_INSET : 0;
    const by = wy + margin + breachRoll * Math.max(0, len - bh - margin * 2);
    const topLen = by - wy;
    if (topLen > 0.05) ctx.fillRect(wx, wy, WALL_INSET, topLen);
    const botStart = by + bh;
    const botLen = wy + len - botStart;
    if (botLen > 0.05) ctx.fillRect(wx, botStart, WALL_INSET, botLen);
  };

  ctx.fillStyle = wallColor;
  // On heavily weathered outer ruins, occasionally drop a second partial wall so they read as collapsed foundations.
  const dropSide = weathered && rng() < 0.55 ? (side + 1 + Math.floor(rng() * 3)) % 4 : -1;

  if (dropSide !== 0) drawWallHorizontal(x, y, w, side === 0);
  if (dropSide !== 2) drawWallHorizontal(x, y + h - WALL_INSET, w, side === 2);
  if (dropSide !== 3 && h > WALL_INSET * 2) {
    drawWallVertical(x, y + WALL_INSET, h - WALL_INSET * 2, side === 3);
  }
  if (dropSide !== 1 && h > WALL_INSET * 2) {
    drawWallVertical(x + w - WALL_INSET, y + WALL_INSET, h - WALL_INSET * 2, side === 1);
  }

  // Optional inner partition wall when the longer side exceeds 4.4.
  const longSide = w >= h ? w : h;
  if (!weathered && longSide > INNER_WALL_THRESHOLD && rng() < INNER_WALL_PROB) {
    const pos = 0.3 + rng() * 0.4;
    ctx.fillStyle = wallColor;
    if (w >= h && fw > INNER_WALL_THICKNESS) {
      const ix = fx + pos * (fw - INNER_WALL_THICKNESS);
      ctx.fillRect(ix, fy, INNER_WALL_THICKNESS, fh);
    } else if (fh > INNER_WALL_THICKNESS) {
      const iy = fy + pos * (fh - INNER_WALL_THICKNESS);
      ctx.fillRect(fx, iy, fw, INNER_WALL_THICKNESS);
    }
  }

  // Interior rubble squares (0.4–0.8), roughly 1 per 3.6 sq units of floor.
  const rubbleCount = Math.max(
    weathered ? 1 : 0,
    Math.round((fw * fh) / RUBBLE_AREA_PER_PIECE)
  );
  if (rubbleCount > 0 && fw > 0 && fh > 0) {
    for (let i = 0; i < rubbleCount; i++) {
      const rawSize = RUBBLE_MIN + rng() * RUBBLE_RANGE;
      const rs = Math.min(rawSize, fw, fh);
      const rx = fx + rng() * Math.max(0, fw - rs);
      const ry = fy + rng() * Math.max(0, fh - rs);
      ctx.fillStyle = rng() < 0.5 ? RUBBLE_COLOR_A : RUBBLE_COLOR_B;
      ctx.fillRect(rx, ry, rs, rs);
    }
  }
}

function applyWaterMaskToBackground(
  ctx: CanvasRenderingContext2D,
  cache: RuinLayerCache,
  ex0: number,
  ex1: number,
  ey0: number,
  ey1: number
): void {
  const worldW = ex1 - ex0;
  const worldH = ey1 - ey0;
  const mw = Math.max(1, Math.ceil(worldW * WATER_MASK_SCALE));
  const mh = Math.max(1, Math.ceil(worldH * WATER_MASK_SCALE));

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = mw;
  maskCanvas.height = mh;
  const mctx = maskCanvas.getContext('2d');
  if (!mctx) return;

  const img = mctx.createImageData(mw, mh);
  const data = img.data;
  const isWaterAt = createWaterSampler(
    cache.seed,
    cache.width,
    cache.height,
    cache.wrapW,
    cache.waterMask
  );

  let anyWater = false;
  for (let py = 0; py < mh; py++) {
    const wy = ey0 + ((py + 0.5) / mh) * worldH;
    const rowOff = py * mw * 4;
    for (let px = 0; px < mw; px++) {
      const wx = ex0 + ((px + 0.5) / mw) * worldW;
      if (isWaterAt(wx, wy)) {
        data[rowOff + px * 4 + 3] = 255;
        anyWater = true;
      }
    }
  }

  if (!anyWater) return;
  mctx.putImageData(img, 0, 0);

  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(maskCanvas, ex0, ey0, worldW, worldH);
  ctx.restore();
}

function buildChunk(
  cache: RuinLayerCache,
  col: number,
  row: number,
  signature: number,
  hasRuins: boolean,
  hasCoastalRuin: boolean
): RuinChunk {
  if (!hasRuins) {
    return { signature, canvas: null, innerW: 0, innerH: 0 };
  }

  const x0 = col * cache.chunkW;
  const x1 = x0 + cache.chunkW;
  const y0 = row * cache.chunkH;
  const y1 = y0 + cache.chunkH;

  const innerW = Math.max(1, Math.round(cache.chunkW * CHUNK_PIXEL_SCALE));
  const innerH = Math.max(1, Math.round(cache.chunkH * CHUNK_PIXEL_SCALE));
  const canvas = document.createElement('canvas');
  canvas.width = innerW + CHUNK_PAD_PX * 2;
  canvas.height = innerH + CHUNK_PAD_PX * 2;
  const chunk: RuinChunk = { signature, canvas, innerW, innerH };

  const ctx = canvas.getContext('2d');
  if (!ctx) return chunk;

  const sx = innerW / cache.chunkW;
  const sy = innerH / cache.chunkH;
  const ex0 = x0 - CHUNK_PAD_PX / sx;
  const ex1 = x1 + CHUNK_PAD_PX / sx;
  const ey0 = y0 - CHUNK_PAD_PX / sy;
  const ey1 = y1 + CHUNK_PAD_PX / sy;

  const minX = ex0 - MAX_GROUND_EXTENT - RUIN_MAX_DISPLACEMENT;
  const maxX = ex1 + MAX_GROUND_EXTENT + RUIN_MAX_DISPLACEMENT;
  const minY = ey0 - MAX_GROUND_EXTENT - RUIN_MAX_DISPLACEMENT;
  const maxY = ey1 + MAX_GROUND_EXTENT + RUIN_MAX_DISPLACEMENT;

  let isWaterAt: ((xw: number, yw: number) => boolean) | null = null;
  if (hasCoastalRuin) {
    isWaterAt = createWaterSampler(
      cache.seed,
      cache.width,
      cache.height,
      cache.wrapW,
      cache.waterMask
    );
  }

  const visibleBuildings: VisibleBuilding[] = [];

  // Inspect this chunk and its immediate 1-chunk ring to catch bleed across chunk seams & cylinder wrap.
  for (let dr = -1; dr <= 1; dr++) {
    const rr = row + dr;
    if (rr < 0 || rr >= cache.chunkRows) continue;
    for (let dc = -1; dc <= 1; dc++) {
      const rawCol = col + dc;
      const wrappedCol = ((rawCol % cache.chunkCols) + cache.chunkCols) % cache.chunkCols;
      const wrapShiftX = (rawCol - wrappedCol) * cache.chunkW;
      const ids = cache.chunkBuildingIds[rr * cache.chunkCols + wrappedCol];

      for (let i = 0; i < ids.length; i++) {
        const bi = ids[i];
        const bx = cache.bX[bi];
        const by = cache.bY[bi];
        const bw = cache.bW[bi];
        const bh = cache.bH[bi];
        const drawX = bx + wrapShiftX;
        const drawMx = drawX + bw * 0.5;
        const my = by + bh * 0.5;

        if (drawMx < minX || drawMx > maxX || my < minY || my > maxY) continue;

        const baseHexIdx = cache.bHexIdx[bi];
        if (cache.waterMask[baseHexIdx]) continue;

        const hexRatio = cache.ratio[baseHexIdx];
        if (hexRatio <= 0) continue;
        const coreBi = cache.coastalMask[baseHexIdx]
          ? (cache.dryCoreBuilding.get(baseHexIdx) ?? -1)
          : cache.hexCoreBuilding[baseHexIdx];
        const isCore = bi === coreBi;
        const baseTile = cache.tilesRef[baseHexIdx];
        const clusterCenter = baseTile?.ruinClusterCenter;
        const isClusterCenter = clusterCenter
          ? clusterCenter[0] === baseTile?.x && clusterCenter[1] === baseTile?.y
          : false;
        const keepCore = isCore && (!clusterCenter || isClusterCenter || hexRatio >= 0.5);

        const dens = sampleClusterRuinDensity(cache, baseHexIdx, drawMx, my);
        if (dens <= 0.01 && !isCore) continue;

        const d = dens * (0.72 + cache.bEdge[bi] * 0.56);
        let keepProb = (d - RUIN_CUTOFF) * RUIN_INV_SPAN;
        if (keepProb > 1) keepProb = 1;

        if (keepCore) {
          keepProb = Math.max(keepProb, Math.min(1, hexRatio * 1.35));
        } else if (keepProb <= 0 || cache.bRank[bi] >= keepProb) {
          continue;
        }

        let clusterPull = 0;
        if (
          !keepCore &&
          clusterCenter &&
          clusterCenter[0] >= 0 &&
          clusterCenter[0] < cache.width &&
          clusterCenter[1] >= 0 &&
          clusterCenter[1] < cache.height
        ) {
          const [ccx, ccy] = hexCenter(clusterCenter[0], clusterCenter[1]);
          const dist = Math.hypot(wrapDeltaX(drawMx - ccx, cache.wrapW), my - ccy);
          const reach = Math.max(0, dist - HEX_SIZE * 0.9);
          clusterPull = Math.min(reach * 0.4, HEX_SIZE * 0.6);
        }
        const clustered = displaceRectTowardCluster(
          cache,
          baseHexIdx,
          drawX,
          by,
          clusterPull
        );

        // Prevent any building from touching stylized coastal water.
        if (isWaterAt && (cache.coastalMask[baseHexIdx] || hasCoastalRuin)) {
          if (buildingTouchesWater(clustered.x, clustered.y, bw, bh, isWaterAt)) continue;
        }

        const moved = displaceRectFromRoadCorridor(
          cache.road,
          cache.wrapW,
          clustered.x,
          clustered.y,
          bw,
          bh,
          RUIN_ROAD_CLEARANCE,
          RUIN_MAX_DISPLACEMENT,
          cache.bSeed[bi]
        );
        if (!moved.clear) continue;
        if (
          isWaterAt &&
          (cache.coastalMask[baseHexIdx] || hasCoastalRuin) &&
          buildingTouchesWater(moved.x, moved.y, bw, bh, isWaterAt)
        ) {
          continue;
        }

        const constrained = constrainRectToCluster(cache, baseHexIdx, moved.x, moved.y, bw, bh);
        if (!constrained) continue;
        if (
          rectIntersectsRoadCorridor(
            cache.road,
            cache.wrapW,
            constrained.x,
            constrained.y,
            bw,
            bh,
            RUIN_ROAD_CLEARANCE
          )
        ) {
          continue;
        }
        if (
          isWaterAt &&
          (cache.coastalMask[baseHexIdx] || hasCoastalRuin) &&
          buildingTouchesWater(constrained.x, constrained.y, bw, bh, isWaterAt)
        ) {
          continue;
        }

        visibleBuildings.push({
          x: constrained.x,
          y: constrained.y,
          w: bw,
          h: bh,
          mx: constrained.x + bw * 0.5,
          my: constrained.y + bh * 0.5,
          seed: cache.bSeed[bi],
          keepProb,
        });
      }
    }
  }

  if (visibleBuildings.length === 0) {
    return { signature, canvas: null, innerW: 0, innerH: 0 };
  }

  ctx.setTransform(sx, 0, 0, sy, -ex0 * sx, -ey0 * sy);
  ctx.imageSmoothingEnabled = true;

  // 1) Soft organic dusty/ash halo under every visible building (single batched path so alpha never stacks).
  ctx.fillStyle = HALO_COLOR;
  ctx.beginPath();
  for (let i = 0; i < visibleBuildings.length; i++) {
    const b = visibleBuildings[i];
    const r = Math.max(b.w, b.h) * 0.65 + HALO_EXTRA_PAD * (0.45 + 0.55 * b.keepProb);
    ctx.moveTo(b.mx + r, b.my);
    ctx.arc(b.mx, b.my, r, 0, Math.PI * 2);
  }
  ctx.fill();

  // 2) Inner compacted urban ground pool only under denser areas (single batched path, no square aprons).
  let hasGround = false;
  ctx.beginPath();
  for (let i = 0; i < visibleBuildings.length; i++) {
    const b = visibleBuildings[i];
    if (b.keepProb < GROUND_MIN_KEEP_PROB) continue;
    const r = Math.max(b.w, b.h) * 0.56 + GROUND_EXTRA_PAD;
    ctx.moveTo(b.mx + r, b.my);
    ctx.arc(b.mx, b.my, r, 0, Math.PI * 2);
    hasGround = true;
  }
  if (hasGround) {
    ctx.fillStyle = GROUND_COLOR;
    ctx.fill();
  }

  // Mask water out of the organic ground pools so ash/concrete never bleeds onto coastal water.
  if (hasCoastalRuin) {
    applyWaterMaskToBackground(ctx, cache, ex0, ex1, ey0, ey1);
  }

  // 3) Exterior rubble specks around sparse crumbling edge buildings.
  ctx.imageSmoothingEnabled = false;
  for (let i = 0; i < visibleBuildings.length; i++) {
    const b = visibleBuildings[i];
    if (b.keepProb >= 0.55) continue;
    const rng = createRng((b.seed ^ 0x9e3779b9) >>> 0);
    const specks = b.keepProb < 0.25 ? 2 : 3;
    const spread = Math.max(b.w, b.h) * 0.68 + 1.4;
    for (let k = 0; k < specks; k++) {
      const ang = rng() * Math.PI * 2;
      const dist = Math.max(b.w, b.h) * 0.42 + rng() * (spread * 0.5);
      const sz = 0.45 + rng() * 0.48;
      const rx = b.mx + Math.cos(ang) * dist - sz * 0.5;
      const ry = b.my + Math.sin(ang) * dist - sz * 0.5;
      if (
        circleIntersectsRoadCorridor(
          cache.road,
          cache.wrapW,
          rx + sz * 0.5,
          ry + sz * 0.5,
          sz * 0.5,
          ROAD_CORRIDOR_HALF_WIDTH
        )
      ) {
        continue;
      }
      ctx.fillStyle = rng() < 0.5 ? RUBBLE_COLOR_A : RUBBLE_COLOR_B;
      ctx.fillRect(rx, ry, sz, sz);
    }
  }

  // 4) Building shadows drawn together before walls so shadows never darken neighbor walls.
  ctx.fillStyle = SHADOW_COLOR;
  for (let i = 0; i < visibleBuildings.length; i++) {
    const b = visibleBuildings[i];
    const sh = b.keepProb < 0.35 ? SHADOW_OFFSET * 0.7 : SHADOW_OFFSET;
    ctx.fillRect(b.x + sh, b.y + sh, b.w, b.h);
  }

  // 5) All ruined buildings drawn cleanly on top.
  for (let i = 0; i < visibleBuildings.length; i++) {
    const b = visibleBuildings[i];
    drawBuilding(ctx, b.x, b.y, b.w, b.h, b.seed, b.keepProb);
  }

  return chunk;
}

function getChunk(cache: RuinLayerCache, col: number, row: number): RuinChunk {
  const key = `${col},${row}`;
  const { signature, hasRuins, hasCoastalRuin } = computeChunkSignature(cache, col, row);
  const existing = cache.chunks.get(key);
  if (existing && existing.signature === signature) return existing;
  const chunk = buildChunk(cache, col, row, signature, hasRuins, hasCoastalRuin);
  cache.chunks.set(key, chunk);
  return chunk;
}

/**
 * Keeps the once-per-map BSP building layout across turns and state updates.
 * Refreshes only the dynamic ruin/water arrays and rebuilds affected chunks lazily.
 */
export function syncRuinLayerCache(
  prev: RuinLayerCache | null,
  state: GameState,
  road: RoadCorridorGeometry = EMPTY_ROAD_CORRIDOR
): RuinLayerCache {
  const seed = state.config.seed >>> 0;
  const width = state.width;
  const height = state.height;

  if (prev && prev.seed === seed && prev.width === width && prev.height === height) {
    const roadChanged = prev.road.signature !== road.signature;
    if (prev.tilesRef === state.tiles) {
      if (!roadChanged) return prev;
      return { ...prev, road, chunks: new Map() };
    }

    let waterChanged = false;
    let ruinsChanged = false;
    let clusterChanged = false;
    const n = state.tiles.length;

    for (let i = 0; i < n; i++) {
      const tile = state.tiles[i];
      const wm = isTileWater(tile) ? 1 : 0;
      if (prev.waterMask[i] !== wm) waterChanged = true;
      if (!ruinClusterMetadataEquals(prev.tilesRef[i], tile)) clusterChanged = true;
      const r = tileRuinRatio(tile);
      if ((prev.ratio[i] > 0) !== (r > 0) || Math.abs(prev.ratio[i] - r) > 1e-4) {
        ruinsChanged = true;
      }
    }

    if (!waterChanged && !ruinsChanged) {
      return {
        ...prev,
        tilesRef: state.tiles,
        road,
        chunks: roadChanged || ruinsChanged || clusterChanged ? new Map() : prev.chunks,
      };
    }

    if (!waterChanged) {
      const ratio = new Float32Array(n);
      const dryCoreBuilding = new Map(prev.dryCoreBuilding);
      let isWaterAt: ((xw: number, yw: number) => boolean) | null = null;
      for (let i = 0; i < n; i++) {
        const r = tileRuinRatio(state.tiles[i]);
        if (r <= 0) continue;
        ratio[i] = r;
        if (prev.coastalMask[i] && !dryCoreBuilding.has(i)) {
          if (!isWaterAt) {
            isWaterAt = createWaterSampler(seed, width, height, prev.wrapW, prev.waterMask);
          }
          dryCoreBuilding.set(i, findDryCoreBuildingForHex(prev, i, isWaterAt));
        }
      }
      return {
        ...prev,
        tilesRef: state.tiles,
        ratio,
        dryCoreBuilding,
        road,
        chunks: roadChanged || ruinsChanged || clusterChanged ? new Map() : prev.chunks,
      };
    }

    const dyn = buildDynamicState(state, prev);
    return {
      ...prev,
      tilesRef: state.tiles,
      ...dyn,
      road,
      chunks: roadChanged || ruinsChanged || clusterChanged ? new Map() : prev.chunks,
    };
  }

  const wrapW = wrapWorldWidth(width);
  const mapH = height * HEX_SIZE * 1.5 + HEX_SIZE * 0.5;
  const chunkCols = Math.max(1, Math.ceil(wrapW / CHUNK_TARGET_WORLD));
  const chunkRows = Math.max(1, Math.ceil(mapH / CHUNK_TARGET_WORLD));
  const chunkW = wrapW / chunkCols;
  const chunkH = mapH / chunkRows;

  const geom = generateMapBuildings(
    seed,
    width,
    height,
    wrapW,
    mapH,
    chunkCols,
    chunkRows,
    chunkW,
    chunkH
  );
  const dyn = buildDynamicState(state, {
    seed,
    width,
    height,
    wrapW,
    chunkCols,
    chunkRows,
    chunkW,
    chunkH,
    ...geom,
  });

  return {
    seed,
    width,
    height,
    wrapW,
    mapH,
    tilesRef: state.tiles,
    ...geom,
    ...dyn,
    road,
    chunkCols,
    chunkRows,
    chunkW,
    chunkH,
    chunks: new Map(),
  };
}

export function drawRuinLayer(
  ctx: CanvasRenderingContext2D,
  cache: RuinLayerCache,
  shifts: readonly number[],
  visMinWx: number,
  visMaxWx: number,
  visMinWy: number,
  visMaxWy: number
): void {
  if (shifts.length === 0 || cache.bX.length === 0) return;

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
      if (!chunk.canvas) continue;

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
