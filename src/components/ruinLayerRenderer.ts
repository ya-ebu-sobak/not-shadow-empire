import { ruinsTotal } from '../game/economy';
import {
  createRng,
  getNeighbors,
  HEX_SIZE,
  SQRT3,
  wrapDeltaX,
  wrapWorldWidth,
} from '../game/hexMath';
import type { GameState, HexTile } from '../game/types';

/**
 * Dense ruined urban block renderer:
 *  - Deterministic axis-aligned BSP city blocks & lots generated once per map
 *    from `state.config.seed` (zero Math.random()).
 *  - Every building fits strictly inside a single pointy-top hex (radius HEX_SIZE - 0.8)
 *    with horizontal cylindrical wrap handled seamlessly at the seam.
 *  - Flat #868683 apron under visible buildings + bridges between adjacent ruin hexes.
 *  - Buildings disappear one by one as ruins are dismantled (no 10% threshold).
 *  - Ruins never overlap onto water hexes or stylized terrain coastlines.
 *  - Cached in chunked offscreen canvases rebuilt lazily when ruins/water change.
 */

const HEX_INSET_RADIUS = HEX_SIZE - 0.8;
const HEX_HALF_WIDTH_K = 0.866;
const HEX_SLOPE_INV = 1.732;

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

const APRON_PAD = 2;
const APRON_COLOR = '#868683';
const SHADOW_OFFSET = 0.6;
const SHADOW_COLOR = 'rgba(10,10,12,.42)';
const WALL_COLOR = '#cfcfc9';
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
const BRIDGE_START = 0.3;
const BRIDGE_END = 0.7;
const BRIDGE_WIDTH_FACTOR = 0.85;

// Seam inset matches LOT_HALF_GAP so the gap across x=0 / x=wrapW equals LOT_GAP (0.6).
const SEAM_INSET = LOT_HALF_GAP;

const CHUNK_TARGET_WORLD = 256;
const CHUNK_PIXEL_SCALE = 3;
const CHUNK_PAD_PX = 4;
const WATER_MASK_SCALE = 2;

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

interface TempBuilding {
  ox: number;
  oy: number;
  w: number;
  h: number;
  rank: number;
  shapeSeed: number;
}

interface RuinChunk {
  signature: number;
  canvas: HTMLCanvasElement | null;
  innerW: number;
  innerH: number;
}

export interface RuinLayerCache {
  seed: number;
  width: number;
  height: number;
  wrapW: number;
  mapH: number;
  tilesRef: GameState['tiles'];
  /** Packed building geometry per hex, pre-sorted by permanent rank. */
  hexStart: Int32Array;
  hexEnd: Int32Array;
  bOx: Float32Array;
  bOy: Float32Array;
  bW: Float32Array;
  bH: Float32Array;
  bSeed: Uint32Array;
  /** Dynamic per-tile state updated when tiles change. */
  waterMask: Uint8Array;
  coastalMask: Uint8Array;
  /** For coastal hexes, ordered indices into the hex's buildings that sit strictly on dry land. */
  dryIndices: Map<number, Int32Array>;
  ratio: Float32Array;
  visibleCount: Int32Array;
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

function tileRuinRatio(tile: HexTile | undefined): number {
  if (!tile || !tile.ruins || isTileWater(tile)) return 0;
  const total = ruinsTotal(tile.ruins);
  if (total <= 0) return 0;
  const max = Math.max(1, tile.ruins.maxTotal ?? 0);
  return total >= max ? 1 : total / max;
}

function pointInPointyHex(dx: number, dy: number, r: number): boolean {
  const adx = dx < 0 ? -dx : dx;
  if (adx > r * HEX_HALF_WIDTH_K) return false;
  const ady = dy < 0 ? -dy : dy;
  return ady <= r - adx / HEX_SLOPE_INV;
}

function findNearestHexWrapped(
  x: number,
  y: number,
  width: number,
  height: number,
  wrapW: number
): { col: number; row: number; cx: number; cy: number; idx: number } | null {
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
  return { col: bestCol, row: bestRow, cx: bestCx, cy: bestCy, idx: bestRow * width + bestCol };
}

function rectFitsInHex(
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  cx: number,
  cy: number,
  wrapW: number,
  radius: number
): boolean {
  const dx0 = wrapDeltaX(rx - cx, wrapW);
  const dx1 = wrapDeltaX(rx + rw - cx, wrapW);
  // Reject degenerate wrap if rect somehow spanned half the world
  if (Math.abs(dx1 - dx0 - rw) > 1e-3) {
    // Still check each corner directly via wrapDeltaX if right near the half-wrap line
    const corners: [number, number][] = [
      [dx0, ry - cy],
      [dx1, ry - cy],
      [dx0, ry + rh - cy],
      [dx1, ry + rh - cy],
    ];
    for (let i = 0; i < 4; i++) {
      if (!pointInPointyHex(corners[i][0], corners[i][1], radius)) return false;
    }
    return true;
  }
  const dy0 = ry - cy;
  const dy1 = ry + rh - cy;
  return (
    pointInPointyHex(dx0, dy0, radius) &&
    pointInPointyHex(dx1, dy0, radius) &&
    pointInPointyHex(dx0, dy1, radius) &&
    pointInPointyHex(dx1, dy1, radius)
  );
}

/**
 * Generates the entire city block & lot BSP layout once per map seed.
 * All coordinates are stored relative to each hex's canonical center (cx, cy),
 * so rendering wrapped copies across the seam requires only adding shiftX.
 */
function generateMapBuildings(
  seed: number,
  width: number,
  height: number,
  wrapW: number,
  mapH: number
): {
  hexStart: Int32Array;
  hexEnd: Int32Array;
  bOx: Float32Array;
  bOy: Float32Array;
  bW: Float32Array;
  bH: Float32Array;
  bSeed: Uint32Array;
} {
  const tileCount = width * height;
  const perHex: TempBuilding[][] = Array.from({ length: tileCount }, () => []);
  const rng = createRng((seed ^ 0x52a1b3c7) >>> 0);

  const rootW = Math.max(0, wrapW - SEAM_INSET * 2);
  const blockStack: Rect[] = rootW >= MIN_SIDE ? [{ x: SEAM_INSET, y: 0, w: rootW, h: mapH }] : [];
  const blocks: Rect[] = [];

  // Phase 1: BSP divide the whole map rectangle into straight city blocks separated by streets.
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

  // Phase 2: Subdivide each block into building lots with 0.6 gap until they fit inside one hex.
  const lotStack: Rect[] = [];
  for (let i = 0; i < blocks.length; i++) {
    lotStack.push(blocks[i]);
    while (lotStack.length > 0) {
      const lot = lotStack.pop()!;
      if (lot.w < MIN_SIDE || lot.h < MIN_SIDE) continue;

      const centerX = lot.x + lot.w * 0.5;
      const centerY = lot.y + lot.h * 0.5;
      const nearest = findNearestHexWrapped(centerX, centerY, width, height, wrapW);
      const inside =
        nearest !== null &&
        rectFitsInHex(lot.x, lot.y, lot.w, lot.h, nearest.cx, nearest.cy, wrapW, HEX_INSET_RADIUS);

      if (inside && nearest !== null) {
        const maxSide = rng() < BUILDING_LARGE_PROB ? BUILDING_MAX_LARGE : BUILDING_MAX_DEFAULT;
        if (lot.w <= maxSide && lot.h <= maxSide) {
          const ox = wrapDeltaX(centerX - nearest.cx, wrapW) - lot.w * 0.5;
          const oy = lot.y - nearest.cy;
          const rank = rng();
          const shapeSeed = ((rng() * 0xffffffff) >>> 0) || 1;
          perHex[nearest.idx].push({ ox, oy, w: lot.w, h: lot.h, rank, shapeSeed });
          continue;
        }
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

  // Phase 3: Sort buildings inside each hex by permanent rank and pack into flat typed arrays.
  const hexStart = new Int32Array(tileCount);
  const hexEnd = new Int32Array(tileCount);
  let total = 0;
  for (let i = 0; i < tileCount; i++) {
    total += perHex[i].length;
  }

  const bOx = new Float32Array(total);
  const bOy = new Float32Array(total);
  const bW = new Float32Array(total);
  const bH = new Float32Array(total);
  const bSeed = new Uint32Array(total);

  let cursor = 0;
  for (let i = 0; i < tileCount; i++) {
    const list = perHex[i];
    if (list.length > 1) {
      list.sort((a, b) => a.rank - b.rank);
    }
    hexStart[i] = cursor;
    for (let j = 0; j < list.length; j++) {
      const b = list[j];
      bOx[cursor] = b.ox;
      bOy[cursor] = b.oy;
      bW[cursor] = b.w;
      bH[cursor] = b.h;
      bSeed[cursor] = b.shapeSeed;
      cursor++;
    }
    hexEnd[i] = cursor;
  }

  return { hexStart, hexEnd, bOx, bOy, bW, bH, bSeed };
}

/**
 * Matches terrainRenderer.ts's exact deterministic shoreline warp so ruin aprons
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
  // Check 3x3 points across building footprint + outer shadow corner.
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

function getDryIndicesForHex(
  cache: Pick<
    RuinLayerCache,
    'seed' | 'width' | 'height' | 'wrapW' | 'hexStart' | 'hexEnd' | 'bOx' | 'bOy' | 'bW' | 'bH' | 'waterMask' | 'coastalMask' | 'dryIndices'
  >,
  idx: number,
  isWaterAt: (xw: number, yw: number) => boolean
): Int32Array | null {
  if (!cache.coastalMask[idx]) return null;
  const existing = cache.dryIndices.get(idx);
  if (existing) return existing;

  const col = idx % cache.width;
  const row = (idx / cache.width) | 0;
  const cx = HEX_SIZE * SQRT3 * (col + 0.5 * (row & 1)) + HEX_SIZE;
  const cy = HEX_SIZE * 1.5 * row + HEX_SIZE;

  const start = cache.hexStart[idx];
  const end = cache.hexEnd[idx];
  const kept: number[] = [];
  for (let bi = start; bi < end; bi++) {
    if (
      !buildingTouchesWater(
        cx + cache.bOx[bi],
        cy + cache.bOy[bi],
        cache.bW[bi],
        cache.bH[bi],
        isWaterAt
      )
    ) {
      kept.push(bi);
    }
  }
  const arr = Int32Array.from(kept);
  cache.dryIndices.set(idx, arr);
  return arr;
}

function computeVisibleBuildingCount(
  totalCandidates: number,
  ratio: number
): number {
  if (ratio <= 0 || totalCandidates <= 0) return 0;
  return Math.max(1, Math.round(totalCandidates * ratio));
}

function buildDynamicState(
  state: GameState,
  geom: Pick<
    RuinLayerCache,
    'seed' | 'width' | 'height' | 'wrapW' | 'hexStart' | 'hexEnd' | 'bOx' | 'bOy' | 'bW' | 'bH'
  >
): {
  waterMask: Uint8Array;
  coastalMask: Uint8Array;
  dryIndices: Map<number, Int32Array>;
  ratio: Float32Array;
  visibleCount: Int32Array;
} {
  const n = state.width * state.height;
  const { waterMask, coastalMask } = computeWaterAndCoastalMasks(state);
  const dryIndices = new Map<number, Int32Array>();
  const ratio = new Float32Array(n);
  const visibleCount = new Int32Array(n);
  let isWaterAt: ((xw: number, yw: number) => boolean) | null = null;

  const helper = { ...geom, waterMask, coastalMask, dryIndices };
  for (let i = 0; i < n; i++) {
    const r = tileRuinRatio(state.tiles[i]);
    if (r <= 0) continue;
    ratio[i] = r;
    let candidateCount = geom.hexEnd[i] - geom.hexStart[i];
    if (coastalMask[i]) {
      if (!isWaterAt) {
        isWaterAt = createWaterSampler(geom.seed, geom.width, geom.height, geom.wrapW, waterMask);
      }
      const dry = getDryIndicesForHex(helper, i, isWaterAt);
      if (dry) candidateCount = dry.length;
    }
    visibleCount[i] = computeVisibleBuildingCount(candidateCount, r);
  }

  return { waterMask, coastalMask, dryIndices, ratio, visibleCount };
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
  const influence = HEX_SIZE * 2.2 + APRON_PAD + CHUNK_PAD_PX / CHUNK_PIXEL_SCALE + 2;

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
      const vc = cache.visibleCount[idx];
      const wm = cache.waterMask[idx];
      const rq = Math.round(cache.ratio[idx] * 10000);
      if (vc > 0) {
        hasRuins = true;
        if (cache.coastalMask[idx]) hasCoastalRuin = true;
      }
      hash = Math.imul(hash ^ (wm | (vc << 1)), 16777619);
      hash = Math.imul(hash ^ rq, 16777619);
    }
  }

  return { signature: hash >>> 0, hasRuins, hasCoastalRuin };
}

function drawBuilding(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  shapeSeed: number
): void {
  const rng = createRng(shapeSeed);

  // Outer walls
  ctx.fillStyle = WALL_COLOR;
  ctx.fillRect(x, y, w, h);

  // Dark interior floor inset by 0.6
  const fx = x + WALL_INSET;
  const fy = y + WALL_INSET;
  const fw = Math.max(0, w - WALL_INSET * 2);
  const fh = Math.max(0, h - WALL_INSET * 2);
  ctx.fillStyle = FLOOR_COLOR;
  ctx.fillRect(fx, fy, fw, fh);

  // One breach in a random outer wall spanning 30–65% of that wall's length
  const side = Math.floor(rng() * 4);
  const frac = 0.3 + rng() * 0.35;
  const breachRoll = rng();
  ctx.fillStyle = APRON_COLOR;
  if (side === 0 || side === 2) {
    const bw = w * frac;
    const margin = w - bw >= WALL_INSET * 2 ? WALL_INSET : 0;
    const bx = x + margin + breachRoll * Math.max(0, w - bw - margin * 2);
    const by = side === 0 ? y : y + h - WALL_INSET;
    ctx.fillRect(bx, by, bw, WALL_INSET);
  } else {
    const bh = h * frac;
    const margin = h - bh >= WALL_INSET * 2 ? WALL_INSET : 0;
    const by = y + margin + breachRoll * Math.max(0, h - bh - margin * 2);
    const bx = side === 3 ? x : x + w - WALL_INSET;
    ctx.fillRect(bx, by, WALL_INSET, bh);
  }

  // Optional inner partition wall when the longer side exceeds 4.4
  const longSide = w >= h ? w : h;
  if (longSide > INNER_WALL_THRESHOLD && rng() < INNER_WALL_PROB) {
    const pos = 0.3 + rng() * 0.4;
    ctx.fillStyle = WALL_COLOR;
    if (w >= h && fw > INNER_WALL_THICKNESS) {
      const ix = fx + pos * (fw - INNER_WALL_THICKNESS);
      ctx.fillRect(ix, fy, INNER_WALL_THICKNESS, fh);
    } else if (fh > INNER_WALL_THICKNESS) {
      const iy = fy + pos * (fh - INNER_WALL_THICKNESS);
      ctx.fillRect(fx, iy, fw, INNER_WALL_THICKNESS);
    }
  }

  // Interior rubble squares (0.4–0.8), roughly 1 per 3.6 sq units of floor
  const rubbleCount = Math.round((fw * fh) / RUBBLE_AREA_PER_PIECE);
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

  const colStep = HEX_SIZE * SQRT3;
  const rowStep = HEX_SIZE * 1.5;
  const influence = HEX_SIZE * 2.2 + APRON_PAD + 2;

  const rMin = Math.max(0, Math.floor((ey0 - influence - HEX_SIZE) / rowStep));
  const rMax = Math.min(cache.height - 1, Math.ceil((ey1 + influence - HEX_SIZE) / rowStep));

  const visibleBuildings: { x: number; y: number; w: number; h: number; seed: number }[] = [];
  const bridges: { x1: number; y1: number; x2: number; y2: number; w: number }[] = [];

  for (let r = rMin; r <= rMax; r++) {
    const rowShift = (r & 1) * 0.5 * colStep;
    const cMin = Math.floor((ex0 - influence - HEX_SIZE - rowShift) / colStep) - 1;
    const cMax = Math.ceil((ex1 + influence - HEX_SIZE - rowShift) / colStep) + 1;
    const cyA = rowStep * r + HEX_SIZE;

    for (let c = cMin; c <= cMax; c++) {
      const wrappedCol = ((c % cache.width) + cache.width) % cache.width;
      const idxA = r * cache.width + wrappedCol;
      const ratioA = cache.ratio[idxA];
      const countA = cache.visibleCount[idxA];
      if (ratioA <= 0 || countA <= 0) continue;

      const drawCxA = colStep * (c + 0.5 * (r & 1)) + HEX_SIZE;

      // Collect visible buildings for hex A (using dry list for coastal hexes).
      const dry = cache.coastalMask[idxA] ? cache.dryIndices.get(idxA) : undefined;
      if (dry) {
        const lim = Math.min(countA, dry.length);
        for (let i = 0; i < lim; i++) {
          const bi = dry[i];
          const x = drawCxA + cache.bOx[bi];
          const y = cyA + cache.bOy[bi];
          const w = cache.bW[bi];
          const h = cache.bH[bi];
          if (x + w + APRON_PAD < ex0 || x - APRON_PAD > ex1 || y + h + APRON_PAD < ey0 || y - APRON_PAD > ey1) {
            continue;
          }
          visibleBuildings.push({ x, y, w, h, seed: cache.bSeed[bi] });
        }
      } else {
        const start = cache.hexStart[idxA];
        const lim = Math.min(countA, cache.hexEnd[idxA] - start);
        for (let i = 0; i < lim; i++) {
          const bi = start + i;
          const x = drawCxA + cache.bOx[bi];
          const y = cyA + cache.bOy[bi];
          const w = cache.bW[bi];
          const h = cache.bH[bi];
          if (x + w + APRON_PAD < ex0 || x - APRON_PAD > ex1 || y + h + APRON_PAD < ey0 || y - APRON_PAD > ey1) {
            continue;
          }
          visibleBuildings.push({ x, y, w, h, seed: cache.bSeed[bi] });
        }
      }

      // Collect bridges to neighboring ruin hexes (emit each pair once via idxA < idxB).
      const neighbors = getNeighbors(wrappedCol, r, cache.width, cache.height);
      const canonCxA = colStep * (wrappedCol + 0.5 * (r & 1)) + HEX_SIZE;
      for (let k = 0; k < neighbors.length; k++) {
        const [nc, nr] = neighbors[k];
        const idxB = nr * cache.width + nc;
        if (idxB <= idxA) continue;
        const ratioB = cache.ratio[idxB];
        if (ratioB <= 0) continue;

        const canonCxB = colStep * (nc + 0.5 * (nr & 1)) + HEX_SIZE;
        const dx = wrapDeltaX(canonCxB - canonCxA, cache.wrapW);
        const dy = rowStep * nr + HEX_SIZE - cyA;
        const f = ratioA < ratioB ? ratioA : ratioB;
        bridges.push({
          x1: drawCxA + dx * BRIDGE_START,
          y1: cyA + dy * BRIDGE_START,
          x2: drawCxA + dx * BRIDGE_END,
          y2: cyA + dy * BRIDGE_END,
          w: HEX_SIZE * BRIDGE_WIDTH_FACTOR * f,
        });
      }
    }
  }

  ctx.setTransform(sx, 0, 0, sy, -ex0 * sx, -ey0 * sy);
  ctx.imageSmoothingEnabled = false;

  // 1) All flat background first: bridges + padded rects under every visible building.
  if (bridges.length > 0) {
    ctx.strokeStyle = APRON_COLOR;
    ctx.lineCap = 'butt';
    for (let i = 0; i < bridges.length; i++) {
      const br = bridges[i];
      ctx.lineWidth = br.w;
      ctx.beginPath();
      ctx.moveTo(br.x1, br.y1);
      ctx.lineTo(br.x2, br.y2);
      ctx.stroke();
    }
  }

  ctx.fillStyle = APRON_COLOR;
  for (let i = 0; i < visibleBuildings.length; i++) {
    const b = visibleBuildings[i];
    ctx.fillRect(
      b.x - APRON_PAD,
      b.y - APRON_PAD,
      b.w + APRON_PAD * 2,
      b.h + APRON_PAD * 2
    );
  }

  // Mask water out of the background so aprons and bridges never bleed onto water.
  if (hasCoastalRuin) {
    applyWaterMaskToBackground(ctx, cache, ex0, ex1, ey0, ey1);
  }

  // 2) Building shadows drawn together before walls so shadows never darken neighbor walls.
  ctx.fillStyle = SHADOW_COLOR;
  for (let i = 0; i < visibleBuildings.length; i++) {
    const b = visibleBuildings[i];
    ctx.fillRect(b.x + SHADOW_OFFSET, b.y + SHADOW_OFFSET, b.w, b.h);
  }

  // 3) All buildings drawn on top of the flat background.
  for (let i = 0; i < visibleBuildings.length; i++) {
    const b = visibleBuildings[i];
    drawBuilding(ctx, b.x, b.y, b.w, b.h, b.seed);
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
  state: GameState
): RuinLayerCache {
  const seed = state.config.seed >>> 0;
  const width = state.width;
  const height = state.height;

  if (prev && prev.seed === seed && prev.width === width && prev.height === height) {
    if (prev.tilesRef === state.tiles) return prev;

    let waterChanged = false;
    let ruinsChanged = false;
    const n = state.tiles.length;

    for (let i = 0; i < n; i++) {
      const tile = state.tiles[i];
      const wm = isTileWater(tile) ? 1 : 0;
      if (prev.waterMask[i] !== wm) {
        waterChanged = true;
        break;
      }
      const r = tileRuinRatio(tile);
      if ((prev.ratio[i] > 0) !== (r > 0) || Math.abs(prev.ratio[i] - r) > 1e-4) {
        ruinsChanged = true;
      }
    }

    if (!waterChanged && !ruinsChanged) {
      return { ...prev, tilesRef: state.tiles };
    }

    if (!waterChanged) {
      const ratio = new Float32Array(n);
      const visibleCount = new Int32Array(n);
      let isWaterAt: ((xw: number, yw: number) => boolean) | null = null;
      for (let i = 0; i < n; i++) {
        const r = tileRuinRatio(state.tiles[i]);
        if (r <= 0) continue;
        ratio[i] = r;
        let candidateCount = prev.hexEnd[i] - prev.hexStart[i];
        if (prev.coastalMask[i]) {
          if (!isWaterAt) {
            isWaterAt = createWaterSampler(seed, width, height, prev.wrapW, prev.waterMask);
          }
          const dry = getDryIndicesForHex(prev, i, isWaterAt);
          if (dry) candidateCount = dry.length;
        }
        visibleCount[i] = computeVisibleBuildingCount(candidateCount, r);
      }
      return {
        ...prev,
        tilesRef: state.tiles,
        ratio,
        visibleCount,
      };
    }

    const dyn = buildDynamicState(state, prev);
    return {
      ...prev,
      tilesRef: state.tiles,
      ...dyn,
    };
  }

  const wrapW = wrapWorldWidth(width);
  const mapH = height * HEX_SIZE * 1.5 + HEX_SIZE * 0.5;
  const geom = generateMapBuildings(seed, width, height, wrapW, mapH);
  const dyn = buildDynamicState(state, {
    seed,
    width,
    height,
    wrapW,
    ...geom,
  });
  const chunkCols = Math.max(1, Math.ceil(wrapW / CHUNK_TARGET_WORLD));
  const chunkRows = Math.max(1, Math.ceil(mapH / CHUNK_TARGET_WORLD));

  return {
    seed,
    width,
    height,
    wrapW,
    mapH,
    tilesRef: state.tiles,
    ...geom,
    ...dyn,
    chunkCols,
    chunkRows,
    chunkW: wrapW / chunkCols,
    chunkH: mapH / chunkRows,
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
  if (shifts.length === 0 || cache.bOx.length === 0) return;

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
