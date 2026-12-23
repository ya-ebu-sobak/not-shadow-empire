import { DIRS_ODD_R, HEX_SIZE, SQRT3, hexCenter, wrapWorldWidth, wrapX } from '../game/hexMath';
import type { TerrainType } from '../game/types';

/**
 * Stylized top-down physical military strategy map renderer.
 *
 * Replaces repeating raster/satellite JPEGs with a unified, cylindrically
 * seamless physical relief engine derived strictly from the existing hex
 * gameplay data (`state.tiles`):
 *  - Continuous smoothed biome weight fields (no straight hex-edge seams)
 *  - Unified NW-lit heightfield with elongated, range-aligned mountain spines,
 *    soft rounded crests, broad rolling hills, elevated flat plateaus, foothills,
 *    muted dunes, rocky transitions, and terraced ocean bathymetry
 *  - Imhof-style warm-highlight / cool-shadow directional hillshade + soft AO
 *  - Multi-level mipmap pyramid for shimmer-free zoomed-out overview
 *  - Resolution-independent vector contours (shoreline, bathymetry, elevation,
 *    subtle mountain ridge accents) via marching squares
 *  - Forest canopy layer is rendered separately by forestLayerRenderer so the
 *    hex grid can sit underneath trees and above the ground.
 */

const LIGHT_X = -0.64;
const LIGHT_Y = -0.64;
const LIGHT_Z = 0.43;
const LIGHT_LEN = Math.hypot(LIGHT_X, LIGHT_Y, LIGHT_Z);
const LX = LIGHT_X / LIGHT_LEN;
const LY = LIGHT_Y / LIGHT_LEN;
const LZ = LIGHT_Z / LIGHT_LEN;

export interface PolyLineSeg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface RidgeAccent {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  strength: number; // 0..1
  isAlpine: boolean;
}

type TerrainCanvas = HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
type TerrainCanvasContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface TerrainBakeState {
  width: number;
  height: number;
  config: { seed: number };
  tiles: ReadonlyArray<{ terrain: number }>;
}

interface TerrainMipLevel {
  canvas: TerrainCanvas;
  scale: number;
}

export interface StylizedTerrainCache {
  key: string;
  wrapW: number;
  mapH: number;
  baseScale: number;
  /** Mip levels sorted from highest resolution (index 0) to lowest. */
  mips: TerrainMipLevel[];
  /** Highest-res relief WITHOUT close-up trees (cross-fade base when zoomed in). */
  reliefOnlyMips: TerrainMipLevel[];
  /** Resolution-independent crisp vector overlays derived from the heightfield. */
  coastLines: PolyLineSeg[];
  shelfLines: PolyLineSeg[];
  contourMinor: PolyLineSeg[];
  contourMajor: PolyLineSeg[];
  plateauRims: PolyLineSeg[];
  ridgeHighlights: RidgeAccent[];
  ridgeShadows: RidgeAccent[];
}

// ---------- Fast deterministic hashing & cylindrically periodic noise ----------

function hashInt(n: number, seed: number): number {
  let h = Math.imul(n ^ seed, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = h ^ (h >>> 13);
  return (h >>> 0) / 4294967296;
}

function hash2DPeriodic(ix: number, iy: number, periodX: number, seed: number): number {
  const px = ((ix % periodX) + periodX) % periodX;
  const h = Math.imul(px, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1442695041);
  return hashInt(h, 0x9e3779b9);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Smooth value noise that wraps seamlessly in X across `wrapW` world units.
 * `periodsX` must be a positive integer for exact cylindrical wrapping.
 */
function cylValueNoise(
  wx: number,
  wy: number,
  wrapW: number,
  periodsX: number,
  seed: number
): number {
  const u = (wx / wrapW) * periodsX;
  const cellSize = wrapW / periodsX;
  const v = wy / cellSize;

  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = u - x0;
  const fy = v - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = hash2DPeriodic(x0, y0, periodsX, seed);
  const n10 = hash2DPeriodic(x0 + 1, y0, periodsX, seed);
  const n01 = hash2DPeriodic(x0, y0 + 1, periodsX, seed);
  const n11 = hash2DPeriodic(x0 + 1, y0 + 1, periodsX, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function cylFbm(
  wx: number,
  wy: number,
  wrapW: number,
  basePeriodsX: number,
  octaves: number,
  seed: number
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = Math.max(2, Math.round(basePeriodsX));
  for (let o = 0; o < octaves; o++) {
    sum += cylValueNoise(wx, wy, wrapW, px, seed + o * 1013) * amp;
    norm += amp;
    amp *= 0.5;
    px *= 2;
  }
  return sum / norm;
}

/**
 * Soft rounded ridged noise (NOT razor-sharp!) used for broad, natural
 * mountain ranges and elongated ridges without splintered rock shards.
 * `softness` prevents sharp crease pinches (typical 0.04..0.12).
 */
function cylSoftRidge(
  wx: number,
  wy: number,
  wrapW: number,
  periodsX: number,
  softness: number,
  seed: number
): number {
  const n = cylValueNoise(wx, wy, wrapW, Math.max(2, Math.round(periodsX)), seed) * 2 - 1;
  const r = 1 - Math.sqrt(n * n + softness);
  const maxR = 1 - Math.sqrt(softness);
  return clamp01(r / maxR);
}

/**
 * Directional elongated ridge noise: compresses sampling along the perpendicular
 * axis to the local mountain range spine `(dirX, dirY)` so ridges stretch
 * organically along connected mountain hex chains!
 */
function directionalRidge(
  wx: number,
  wy: number,
  dirX: number,
  dirY: number,
  wrapW: number,
  approxHexCount: number,
  seed: number
): number {
  const freqBase = Math.max(4, Math.round(approxHexCount * 1.05));
  const freqBroad = Math.max(3, Math.round(approxHexCount * 0.58));
  const px = -dirY;
  const py = dirX;

  // Elongated broad primary cordillera spine aligned along (dirX, dirY)
  const broadSpan = HEX_SIZE * 0.65;
  const bC = cylSoftRidge(wx, wy, wrapW, freqBroad, 0.085, seed + 17);
  const bF = cylSoftRidge(wx + dirX * broadSpan, wy + dirY * broadSpan, wrapW, freqBroad, 0.085, seed + 17);
  const bB = cylSoftRidge(wx - dirX * broadSpan, wy - dirY * broadSpan, wrapW, freqBroad, 0.085, seed + 17);
  const broadSpine = bC * 0.44 + (bF + bB) * 0.28;

  // Secondary sculpted ridge crests giving readable mountain shapes without rocky noise
  const span = HEX_SIZE * 0.44;
  const rCenter = cylSoftRidge(wx, wy, wrapW, freqBase, 0.06, seed);
  const rFwd = cylSoftRidge(wx + dirX * span, wy + dirY * span, wrapW, freqBase, 0.06, seed);
  const rBack = cylSoftRidge(wx - dirX * span, wy - dirY * span, wrapW, freqBase, 0.06, seed);
  const elongatedMain = rCenter * 0.46 + (rFwd + rBack) * 0.27;

  // Soft transverse spur ridges branching gently down toward foothills
  const spurSpan = HEX_SIZE * 0.32;
  const sCenter = cylSoftRidge(wx + px * spurSpan, wy + py * spurSpan, wrapW, Math.round(freqBase * 1.55), 0.09, seed + 409);
  const sOther = cylSoftRidge(wx - px * spurSpan, wy - py * spurSpan, wrapW, Math.round(freqBase * 1.55), 0.09, seed + 409);
  const spurs = (sCenter + sOther) * 0.5;

  return clamp01(broadSpine * 0.42 + elongatedMain * 0.40 + spurs * 0.18);
}

// ---------- Marching-Squares Contour Extractor (Resolution-Independent Lines!) ----------

/**
 * Extracts clean line segments along `field === iso` directly from the computed
 * scalar grid. Because segments are emitted in world coordinates, they render
 * razor-sharp at every zoom level (0.4x to 2.8x Retina!).
 */
function extractContours(
  field: Float32Array,
  gw: number,
  gh: number,
  iso: number,
  worldScale: number,
  maskField?: Float32Array,
  maskMin = 0.0,
  maskMax = 1.0
): PolyLineSeg[] {
  const segs: PolyLineSeg[] = [];
  const invS = 1 / worldScale;

  // Step by 2 grid cells for smooth, natural, non-stair-stepped cartographic lines
  const step = 2;
  const lerpIso = (v1: number, v2: number): number => {
    const d = v2 - v1;
    if (Math.abs(d) < 1e-6) return 0.5;
    return clamp01((iso - v1) / d);
  };

  for (let y = 0; y < gh - step; y += step) {
    const row0 = y * gw;
    const row1 = (y + step) * gw;
    for (let x = 0; x < gw; x += step) {
      if (maskField) {
        const mv = maskField[row0 + x];
        if (mv < maskMin || mv > maskMax) continue;
      }

      const stepX = x + step < gw ? step : gw - x;
      const xNext = x + step < gw ? x + step : 0;
      const v0 = field[row0 + x];             // TL
      const v1 = field[row0 + xNext];         // TR
      const v2 = field[row1 + xNext];         // BR
      const v3 = field[row1 + x];             // BL

      let idx = 0;
      if (v0 >= iso) idx |= 8;
      if (v1 >= iso) idx |= 4;
      if (v2 >= iso) idx |= 2;
      if (v3 >= iso) idx |= 1;
      if (idx === 0 || idx === 15) continue;

      const x0 = x * invS;
      const y0 = y * invS;
      const dx = stepX * invS;
      const dy = step * invS;

      const topX = x0 + lerpIso(v0, v1) * dx;
      const topY = y0;
      const rightX = x0 + dx;
      const rightY = y0 + lerpIso(v1, v2) * dy;
      const botX = x0 + lerpIso(v3, v2) * dx;
      const botY = y0 + dy;
      const leftX = x0;
      const leftY = y0 + lerpIso(v0, v3) * dy;

      const push = (ax: number, ay: number, bx: number, by: number) => {
        segs.push({ x1: ax, y1: ay, x2: bx, y2: by });
      };

      switch (idx) {
        case 1:
        case 14:
          push(leftX, leftY, botX, botY);
          break;
        case 2:
        case 13:
          push(botX, botY, rightX, rightY);
          break;
        case 3:
        case 12:
          push(leftX, leftY, rightX, rightY);
          break;
        case 4:
        case 11:
          push(topX, topY, rightX, rightY);
          break;
        case 5:
          push(leftX, leftY, topX, topY);
          push(botX, botY, rightX, rightY);
          break;
        case 6:
        case 9:
          push(topX, topY, botX, botY);
          break;
        case 7:
        case 8:
          push(leftX, leftY, topX, topY);
          break;
        case 10:
          push(leftX, leftY, botX, botY);
          push(topX, topY, rightX, rightY);
          break;
      }
    }
  }

  return segs;
}

// ---------- Range Connectivity Axis Precomputation ----------

interface TileRangeInfo {
  dirX: number;
  dirY: number;
  isMassif: boolean;
  hasNeighborMountain: boolean;
  ridgeNeighbors: number;
  hillNeighbors: number;
  isFoothill: boolean;
  isPlateauHint: boolean;
}

function precomputeTileRangeInfo(state: TerrainBakeState): TileRangeInfo[] {
  const { width, height, tiles } = state;
  const info: TileRangeInfo[] = new Array(width * height);

  for (let y = 0; y < height; y++) {
    const dirs = DIRS_ODD_R[y & 1];
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const t = tiles[idx].terrain;
      let sumCos2 = 0;
      let sumSin2 = 0;
      let mCount = 0;
      let rCount = 0;
      let hCount = 0;
      let pCount = 0;

      for (let d = 0; d < 6; d++) {
        const nx = wrapX(x + dirs[d][0], width);
        const ny = y + dirs[d][1];
        if (ny < 0 || ny >= height) continue;
        const nt = tiles[ny * width + nx].terrain;
        if (nt === 4 || nt === 6) {
          mCount++;
          if (nt === 6) rCount++;
          // Double-angle average finds the undirected line axis of the mountain chain!
          const [cx1, cy1] = hexCenter(x, y);
          const [rawCx2, cy2] = hexCenter(nx, ny);
          let dx = rawCx2 - cx1;
          const wrapW = wrapWorldWidth(width);
          if (dx > wrapW * 0.5) dx -= wrapW;
          if (dx < -wrapW * 0.5) dx += wrapW;
          const dy = cy2 - cy1;
          const ang = Math.atan2(dy, dx);
          const wt = nt === 6 ? 1.5 : 1.0;
          sumCos2 += Math.cos(ang * 2) * wt;
          sumSin2 += Math.sin(ang * 2) * wt;
        } else if (nt === 3) {
          hCount++;
        } else if (nt === 1 || nt === 5) {
          pCount++;
        }
      }

      // Default subtle continental range strike (~NE-SW) if isolated mountain
      const fallbackAng = -0.58 + (hashInt(x * 73 + y * 139, state.config.seed) - 0.5) * 0.65;
      const mag = Math.hypot(sumCos2, sumSin2);
      const axisAng = mag > 0.2 ? 0.5 * Math.atan2(sumSin2, sumCos2) : fallbackAng;

      info[idx] = {
        dirX: Math.cos(axisAng),
        dirY: Math.sin(axisAng),
        isMassif: t === 6,
        hasNeighborMountain: mCount > 0,
        ridgeNeighbors: rCount,
        hillNeighbors: hCount,
        isFoothill: t === 3 && mCount > 0,
        isPlateauHint:
          t === 3 &&
          mCount === 0 &&
          (hCount >= 3 || (hCount >= 2 && pCount >= 2)) &&
          hashInt(x * 313 + y * 97, state.config.seed + 71) > 0.48,
      };
    }
  }
  return info;
}

// ---------- Canvas / Mipmap Helpers ----------

function createTerrainCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== 'undefined' && typeof document === 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function buildMipPyramid(source: HTMLCanvasElement | OffscreenCanvas): TerrainMipLevel[] {
  const mips: TerrainMipLevel[] = [{ canvas: source, scale: 1 }];
  let prev = source;
  let scale = 1;

  for (let level = 0; level < 2; level++) {
    const nw = Math.max(1, Math.round(prev.width * 0.5));
    const nh = Math.max(1, Math.round(prev.height * 0.5));
    if (nw < 128 || nh < 64) break;
    const c = createTerrainCanvas(nw, nh);
    const ctx = c.getContext('2d');
    if (!ctx) break;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(prev, 0, 0, nw, nh);
    scale *= 0.5;
    mips.push({ canvas: c, scale });
    prev = c;
  }

  return mips;
}

// ---------- Core Continuous Physical Relief & Biome Baker ----------

/**
 * Generates the complete unified stylized military strategy terrain cache for
 * the current planet map. Completely preserves `state.tiles` gameplay data.
 */

/**
 * Pixel-height relief ported from the hex-relief reference.
 * All terrain/noise measurements use the reference R=48 coordinate system;
 * the raster may be downsampled for large maps, but height values stay in pixels.
 */
function buildReferenceReliefCache(state: TerrainBakeState, key: string): StylizedTerrainCache {
  const { width, height, tiles } = state;
  const seed = state.config.seed | 0;
  const refScale = 48 / HEX_SIZE;
  const wrapW = wrapWorldWidth(width);
  const mapH = height * HEX_SIZE * 1.5 + HEX_SIZE * 0.5;
  const refW = wrapW * refScale;
  const refH = mapH * refScale;
  const rasterScale = Math.min(
    1,
    8192 / refW,
    8192 / refH,
    Math.sqrt(8_000_000 / (refW * refH))
  );
  const gw = Math.max(2, Math.ceil(refW * rasterScale));
  const gh = Math.max(2, Math.ceil(refH * rasterScale));
  const total = gw * gh;
  const pxToRef = 1 / rasterScale;
  const R = 48;
  const HW = Math.sqrt(3) * R;
  const typeAmp = [0, 1.5, 1.5, 14, 54, 3, 35, 10];

  const hash = (x: number, y: number, s = 0): number => {
    let v = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed + s, 1274126177);
    v = Math.imul(v ^ (v >>> 13), 1103515245);
    return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
  };
  const noise = (x: number, y: number, s = 0): number => {
    const i = Math.floor(x), j = Math.floor(y), f = x - i, k = y - j;
    const u = f * f * (3 - 2 * f), v = k * k * (3 - 2 * k);
    const a = hash(i, j, s), b = hash(i + 1, j, s), cc = hash(i, j + 1, s), d = hash(i + 1, j + 1, s);
    return a + (b - a) * u + (cc - a) * v + (a - b - cc + d) * u * v;
  };
  const ridged = (x0: number, y0: number): number => {
    let x = x0, y = y0, sum = 0, amp = 0.55, prev = 1;
    for (let o = 0; o < 5; o++) {
      let n = 1 - Math.abs(noise(x, y, 20 + o) * 2 - 1);
      n *= n;
      sum += n * amp * prev;
      prev = Math.min(1, n * 1.6);
      const t = x * 1.7 - y * 1.1;
      y = x * 1.1 + y * 1.7;
      x = t;
      amp *= 0.5;
    }
    return sum;
  };
  const cellAt = (x: number, y: number): { q: number; r: number; type: number; cx: number; cy: number } => {
    const r0 = Math.round(y / (R * 1.5));
    let best = { q: 0, r: 0, type: 0, cx: 0, cy: 0 };
    let bd = Infinity;
    for (let r = Math.max(0, r0 - 1); r <= Math.min(height - 1, r0 + 1); r++) {
      const q0 = Math.round((x - ((r & 1) ? HW / 2 : 0)) / HW);
      for (let dq = -1; dq <= 1; dq++) {
        const q = ((q0 + dq) % width + width) % width;
        const cx = q * HW + ((r & 1) ? HW / 2 : 0) + R;
        const cy = r * R * 1.5 + R;
        let dx = x - cx;
        if (dx > refW / 2) dx -= refW;
        if (dx < -refW / 2) dx += refW;
        const dy = y - cy;
        const d = dx * dx + dy * dy;
        if (d < bd) {
          bd = d;
          best = { q, r, type: tiles[r * width + q]?.terrain ?? 0, cx, cy };
        }
      }
    }
    return best;
  };

  // Thirteen-probe biome/height fields on a 4-reference-pixel grid.
  const S = 4;
  const fgW = Math.ceil(refW / S) + 2;
  const fgH = Math.ceil(refH / S) + 2;
  const fieldCount = fgW * fgH;
  const fields = new Float32Array(fieldCount * 8);
  const amps = new Float32Array(fieldCount);
  for (let gy = 0; gy < fgH; gy++) {
    for (let gx = 0; gx < fgW; gx++) {
      const sums = new Float32Array(8);
      let amp = 0;
      for (let k = 0; k < 13; k++) {
        const d = k ? (k < 7 ? 9 : 17) : 0;
        const a = k * 1.047 + (k > 6 ? 0.52 : 0);
        const t = cellAt(gx * S + Math.cos(a) * d, gy * S + Math.sin(a) * d);
        const type = Math.max(0, Math.min(7, t.type | 0));
        sums[type]++;
        amp += typeAmp[type];
      }
      const fi = gy * fgW + gx;
      amps[fi] = amp / 13;
      for (let t = 0; t < 8; t++) fields[t * fieldCount + fi] = sums[t] / 13;
    }
  }
  const sampleField = (field: Float32Array, x: number, y: number): number => {
    const u = Math.max(0, x / S), v = Math.max(0, y / S);
    const ix = Math.min(fgW - 2, u | 0), iy = Math.min(fgH - 2, v | 0);
    const fx = Math.min(1, u - ix), fy = Math.min(1, v - iy);
    const p = iy * fgW + ix;
    return (field[p] * (1 - fx) + field[p + 1] * fx) * (1 - fy) +
      (field[p + fgW] * (1 - fx) + field[p + fgW + 1] * fx) * fy;
  };

  const H = new Float32Array(total);
  const wet = new Uint8Array(total);
  const peakByHex = new Float32Array(width * height);
  const ridgeAxis = new Float32Array(width * height * 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const dirs = DIRS_ODD_R[y & 1];
      let ax = 0, ay = 0;
      for (let d = 0; d < 6; d++) {
        const nx = wrapX(x + dirs[d][0], width), ny = y + dirs[d][1];
        if (ny < 0 || ny >= height || tiles[ny * width + nx].terrain !== 6) continue;
        const [cx, cy] = hexCenter(x, y);
        const [ncx, ncy] = hexCenter(nx, ny);
        let dx = ncx - cx;
        if (dx > refW * 0.5) dx -= refW;
        if (dx < -refW * 0.5) dx += refW;
        ax += dx;
        ay += ncy - cy;
      }
      if (Math.hypot(ax, ay) < 1e-4) {
        const angle = -0.58 + (hash(x * 73 + y * 139, 0, 71) - 0.5) * 0.65;
        ax = Math.cos(angle);
        ay = Math.sin(angle);
      }
      const len = Math.hypot(ax, ay) || 1;
      ridgeAxis[idx * 2] = ax / len;
      ridgeAxis[idx * 2 + 1] = ay / len;
    }
  }

  for (let py = 0; py < gh; py++) {
    const yRef = py * pxToRef;
    for (let px = 0; px < gw; px++) {
      const i = py * gw + px;
      const xRef = px * pxToRef;
      const wx = xRef + (noise(xRef / 30, yRef / 30, 5) - 0.5) * 18;
      const wy = yRef + (noise(xRef / 30, yRef / 30, 6) - 0.5) * 18;
      const t = cellAt(wx, wy);
      wet[i] = t.type === 0 ? 1 : 0;
      if (wet[i]) continue;
      const amp = sampleField(amps, wx, wy);
      let rv: number;
      if (t.type === 6) {
        const ti = t.r * width + t.q;
        const dx = wx - t.cx, dy = wy - t.cy;
        const along = dx * ridgeAxis[ti * 2] + dy * ridgeAxis[ti * 2 + 1];
        const across = -dx * ridgeAxis[ti * 2 + 1] + dy * ridgeAxis[ti * 2];
        rv = ridged((t.cx + along) / 58, (t.cy + across * 0.38) / 58);
      } else if (t.type === 5) {
        const phase = noise(wx / 180, wy / 70, 389) * 2.6;
        rv = 0.5 + 0.5 * Math.sin(wx * (Math.PI * 2 / 165) + wy * 0.085 + phase);
        rv = rv * rv * (3 - 2 * rv);
      } else {
        rv = ridged(wx / 58, wy / 58);
      }
      const cone = t.type === 4
        ? Math.max(0, 1 - Math.hypot(
            wx - t.cx - (hash(t.q, t.r, 40) - 0.5) * 26,
            wy - t.cy - (hash(t.q, t.r, 41) - 0.5) * 26
          ) / 36)
        : 0;
      H[i] = amp * rv + cone * cone * 22 * (0.5 + rv) + noise(xRef / 9, yRef / 9, 7) * 1.2;
      if (t.type === 4) {
        const ti = t.r * width + t.q;
        if (H[i] > peakByHex[ti]) peakByHex[ti] = H[i];
      }
    }
  }

  // Two-pass chamfer distance transforms; X wraps because the map is cylindrical.
  const distanceTo = (value: number): Float32Array => {
    const D = new Float32Array(total);
    for (let i = 0; i < total; i++) D[i] = wet[i] === value ? 0 : 1e6;
    for (let pass = 0; pass < 2; pass++) {
      const forward = pass === 0;
      for (let n = 0; n < total; n++) {
        const i = forward ? n : total - 1 - n;
        const x = i % gw, y = (i / gw) | 0;
        const row = y * gw;
        const left = row + (x > 0 ? x - 1 : gw - 1);
        const right = row + (x + 1 < gw ? x + 1 : 0);
        let d = D[i];
        if (forward) {
          d = Math.min(d, D[left] + 1);
          if (y > 0) {
            d = Math.min(d, D[i - gw] + 1);
            d = Math.min(d, D[(y - 1) * gw + (x > 0 ? x - 1 : gw - 1)] + 1.41);
            d = Math.min(d, D[(y - 1) * gw + (x + 1 < gw ? x + 1 : 0)] + 1.41);
          }
        } else {
          d = Math.min(d, D[right] + 1);
          if (y + 1 < gh) {
            d = Math.min(d, D[i + gw] + 1);
            d = Math.min(d, D[(y + 1) * gw + (x > 0 ? x - 1 : gw - 1)] + 1.41);
            d = Math.min(d, D[(y + 1) * gw + (x + 1 < gw ? x + 1 : 0)] + 1.41);
          }
        }
        D[i] = d;
      }
    }
    return D;
  };
  const DW = distanceTo(1);
  const DL = distanceTo(0);
  for (let i = 0; i < total; i++) {
    const dRef = DW[i] * pxToRef;
    H[i] *= Math.min(1, 0.15 + dRef / 22);
  }

  // Per-mountain local snow line, interpolated over nearby peaks.
  const SL = new Float32Array(total);
  SL.fill(1e3);
  const peakList: { x: number; y: number; value: number }[] = [];
  for (let ti = 0; ti < peakByHex.length; ti++) {
    if (peakByHex[ti] <= 0) continue;
    const x = ti % width, y = (ti / width) | 0;
    const [cx, cy] = hexCenter(x, y);
    peakList.push({ x: cx * refScale, y: cy * refScale, value: peakByHex[ti] });
  }
  const snowSum = new Float32Array(total), snowWeight = new Float32Array(total);
  const supportR2 = HW * HW * 1.3;
  const snowRadiusPx = Math.ceil(100 / pxToRef);
  for (const peak of peakList) {
    const centerPx = Math.round(peak.x / pxToRef);
    const centerPy = Math.round(peak.y / pxToRef);
    const minY = Math.max(0, centerPy - snowRadiusPx);
    const maxY = Math.min(gh - 1, centerPy + snowRadiusPx);
    for (let py = minY; py <= maxY; py++) {
      const dy = py * pxToRef - peak.y;
      for (let ox = -snowRadiusPx; ox <= snowRadiusPx; ox++) {
        const px = ((centerPx + ox) % gw + gw) % gw;
        const dx = ox * pxToRef;
        const f = 1 - (dx * dx + dy * dy) / supportR2;
        if (f <= 0) continue;
        const q = f * f * f, i = py * gw + px;
        snowSum[i] += peak.value * q;
        snowWeight[i] += q;
      }
    }
  }
  for (let i = 0; i < total; i++) if (snowWeight[i]) SL[i] = snowSum[i] / snowWeight[i] * 0.66;

  // H - blur(H): valleys darken, crests brighten.
  const B = new Float32Array(total), tmp = new Float32Array(total);
  const blurRad = Math.max(1, Math.round(7 / pxToRef));
  const blurN = blurRad * 2 + 1;
  for (let y = 0; y < gh; y++) {
    const row = y * gw;
    let acc = 0;
    for (let k = -blurRad; k <= blurRad; k++) acc += H[row + ((k % gw) + gw) % gw];
    tmp[row] = acc / blurN;
    for (let x = 1; x < gw; x++) {
      acc += H[row + ((x + blurRad) % gw)] - H[row + ((x - blurRad - 1 + gw) % gw)];
      tmp[row + x] = acc / blurN;
    }
  }
  for (let x = 0; x < gw; x++) {
    let acc = 0;
    for (let k = -blurRad; k <= blurRad; k++) acc += tmp[Math.max(0, Math.min(gh - 1, k)) * gw + x];
    B[x] = acc / blurN;
    for (let y = 1; y < gh; y++) {
      acc += tmp[Math.min(gh - 1, y + blurRad) * gw + x] -
        tmp[Math.max(0, y - blurRad - 1) * gw + x];
      B[y * gw + x] = acc / blurN;
    }
  }

  const Z = new Float32Array(total), shadow = new Float32Array(total);
  for (let i = 0; i < total; i++) Z[i] = H[i];
  for (let y = 1; y < gh; y++) {
    for (let x = 1; x < gw; x++) {
      const i = y * gw + x;
      const j = i - gw - 1;
      shadow[i] = Math.max(Z[j], shadow[j]) - 1.15 * pxToRef;
    }
  }

  const canvas = createTerrainCanvas(gw, gh);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      key, wrapW, mapH, baseScale: refScale * rasterScale,
      mips: [{ canvas, scale: 1 }], reliefOnlyMips: [{ canvas, scale: 1 }],
      coastLines: [], shelfLines: [], contourMinor: [], contourMajor: [],
      plateauRims: [], ridgeHighlights: [], ridgeShadows: [],
    };
  }
  const image = ctx.createImageData(gw, gh);
  const data = image.data;
  const weightFields = Array.from({ length: 8 }, (_, t) =>
    fields.subarray(t * fieldCount, (t + 1) * fieldCount)
  );
  const color = (a: number[], b: number[], t: number): number[] => {
    const k = Math.max(0, Math.min(1, t));
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  };
  for (let y = 0; y < gh; y++) {
    const row = y * gw;
    for (let x = 0; x < gw; x++) {
      const i = row + x, p = i * 4;
      const xr = x * pxToRef, yr = y * pxToRef;
      let col: number[];
      let light = 1;
      if (wet[i]) {
        col = color([92, 138, 138], [45, 68, 86], Math.sqrt(DL[i] * pxToRef / 28));
        light = 0.95 + noise(xr / 70, yr / 70, 8) * 0.1;
        if (DL[i] * pxToRef < 1.5 + noise(xr / 9, yr / 9, 13)) col = [168, 196, 190];
      } else {
        const dx = (Z[row + Math.min(gw - 1, x + 1)] - Z[row + Math.max(0, x - 1)]) * 0.5;
        const dy = (Z[Math.min(gh - 1, y + 1) * gw + x] - Z[Math.max(0, y - 1) * gw + x]) * 0.5;
        const slope = Math.hypot(dx, dy) / pxToRef;
        const dxRef = dx / pxToRef;
        const dyRef = dy / pxToRef;
        const dot = (dxRef * 0.62 + dyRef * 0.62 + 0.48) /
          Math.hypot(dxRef, dyRef, 1);
        const climate = noise(xr / 380, yr / 380, 3);
        const wForest = sampleField(weightFields[2], xr, yr);
        const wHills = sampleField(weightFields[3], xr, yr);
        const wMountains = sampleField(weightFields[4], xr, yr);
        const wDesert = sampleField(weightFields[5], xr, yr);
        const wRidges = sampleField(weightFields[6], xr, yr);
        const wGlacier = sampleField(weightFields[7], xr, yr);
        let surrounding = color([112, 124, 82], [166, 145, 104], Math.max(0, Math.min(1, (0.5 - climate) * 9)));
        surrounding = color(surrounding, [68, 82, 54], wForest * 0.9);
        surrounding = color(surrounding, [206, 174, 116], wDesert * 0.88);
        surrounding = color(surrounding, [188, 204, 210], wGlacier * 0.92);
        const hillTint = [surrounding[0] * 1.13, surrounding[1] * 1.09, surrounding[2] * 1.01];
        col = surrounding.map((v, n) => v * (1 - wHills) + hillTint[n] * wHills);
        col = color(col, [112, 103, 100], wMountains * 0.85);
        col = color(col, [126, 120, 112], wRidges * 0.85);
        const rock = Math.max((slope - 0.7) * 1.5, (Z[i] - 22) / 14);
        col = color(col, [137, 132, 126], rock);
        const glacierCrack = Math.abs(noise(xr / 24, yr / 5, 120) - 0.5);
        if (wGlacier > 0.2 && glacierCrack < 0.018) col = color(col, [54, 104, 130], wGlacier * 0.75);
        const jag = (noise(xr / 22, yr / 22, 9) - 0.5) * 13 +
          (noise(xr / 6, yr / 6, 12) - 0.5) * 8 + (H[i] - B[i]) * 0.7;
        const snow = wMountains > 0.35 ? (Z[i] - SL[i] + jag) / 2.5 : 0;
        col = color(col, [232, 236, 238], Math.max(snow * (slope > 2.2 ? 0.6 : 1), (climate - 0.64) * 12));
        light = 1 + (dot - 0.48) * 0.8 + (H[i] - B[i]) * 0.018;
        light *= 1 - Math.max(0, Math.min(1, (shadow[i] - Z[i]) / 3)) * 0.3;
        light *= 0.95 + noise(xr / 3, yr / 3, 11) * 0.1;
        const beach = 4 + noise(xr / 35, yr / 35, 14) * 9;
        if (DW[i] * pxToRef < beach && wMountains < 0.25 && wGlacier < 0.25) {
          const d = DW[i] * pxToRef;
          const t = Math.max(0, Math.min(1, (d - beach * 0.6) / (beach * 0.4)));
          col = color([206, 188, 140], col, t);
          light = light * t + (0.97 + noise(xr / 2, yr / 2, 15) * 0.08) * (1 - t);
        }
      }
      light = Math.max(0.35, Math.min(1.45, light));
      data[p] = Math.max(0, Math.min(255, Math.round(col[0] * light)));
      data[p + 1] = Math.max(0, Math.min(255, Math.round(col[1] * light)));
      data[p + 2] = Math.max(0, Math.min(255, Math.round(col[2] * (light + (light < 1 ? (1 - light) * 0.18 : 0)))));
      data[p + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const mips = buildMipPyramid(canvas);
  const landMask = new Float32Array(total);
  const normalizedHeight = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    landMask[i] = wet[i] ? 0 : 1;
    normalizedHeight[i] = H[i] / 54;
  }
  return {
    key, wrapW, mapH, baseScale: refScale * rasterScale,
    mips, reliefOnlyMips: buildMipPyramid(canvas),
    coastLines: extractContours(landMask, gw, gh, 0.5, refScale * rasterScale),
    shelfLines: [], contourMinor: extractContours(normalizedHeight, gw, gh, 0.24, refScale * rasterScale, landMask, 0.5, 1),
    contourMajor: extractContours(normalizedHeight, gw, gh, 0.55, refScale * rasterScale, landMask, 0.5, 1),
    plateauRims: [], ridgeHighlights: [], ridgeShadows: [],
  };
}

export function buildStylizedTerrainCache(
  state: TerrainBakeState,
  key: string
): StylizedTerrainCache {
  return buildReferenceReliefCache(state, key);
}

// ---------- Drawing Helpers ----------

function drawContourLayer(
  ctx: TerrainCanvasContext,
  segs: readonly PolyLineSeg[],
  strokeStyle: string,
  lineWidth: number
): void {
  if (segs.length === 0) return;
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    ctx.moveTo(s.x1, s.y1);
    ctx.lineTo(s.x2, s.y2);
  }
  ctx.stroke();
}

function drawRidgeAccents(
  ctx: TerrainCanvasContext,
  highlights: readonly RidgeAccent[],
  shadows: readonly RidgeAccent[],
  alphaScale: number
): void {
  if (alphaScale <= 0.01) return;
  ctx.lineCap = 'round';

  if (shadows.length > 0) {
    ctx.strokeStyle = `rgba(48, 56, 66, ${(0.22 * alphaScale).toFixed(3)})`;
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    for (let i = 0; i < shadows.length; i++) {
      const s = shadows[i];
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
    }
    ctx.stroke();
  }

  if (highlights.length > 0) {
    ctx.strokeStyle = `rgba(222, 224, 218, ${(0.26 * alphaScale).toFixed(3)})`;
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    for (let i = 0; i < highlights.length; i++) {
      const s = highlights[i];
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
    }
    ctx.stroke();
  }
}

/**
 * Selects the optimal mip level matching `effectiveScale = cam.z * dpr`
 * so zoomed-out views never shimmer/alias and panning remains silky smooth.
 */
function pickMip(mips: readonly TerrainMipLevel[], effectiveScale: number, baseScale: number): TerrainMipLevel {
  const ratio = effectiveScale / baseScale;
  for (let i = mips.length - 1; i >= 1; i--) {
    if (ratio <= mips[i].scale * 1.18) {
      return mips[i];
    }
  }
  return mips[0];
}

/**
 * Renders the unified stylized strategy map ground terrain across all visible cylindrical
 * wrap shifts using adaptive mipmap LOD (far), smooth cross-fade transition,
 * and razor-sharp live vector contours (close-up). Trees are drawn separately above
 * the hex grid by forestLayerRenderer.
 */
export function drawStylizedTerrain(
  ctx: CanvasRenderingContext2D,
  cache: StylizedTerrainCache,
  shifts: readonly number[],
  visMinWx: number,
  visMaxWx: number,
  effectiveScale: number
): void {
  const { wrapW, mapH, baseScale } = cache;

  // Smoothly cross-fade from mipmapped composite overview to crisp live sprites + vectors
  // between 0.95x and 1.28x native raster scale (zero pop, zero blur at 2.8x Retina!).
  const liveBlend = smoothstep(baseScale * 0.95, baseScale * 1.28, effectiveScale);

  if (liveBlend <= 0.01) {
    const mip = pickMip(cache.mips, effectiveScale, baseScale);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    for (const shiftX of shifts) {
      if (shiftX + wrapW < visMinWx || shiftX > visMaxWx) continue;
      ctx.drawImage(mip.canvas, shiftX, 0, wrapW, mapH);
    }
    return;
  }

  // Close-up: draw smooth continuous relief base (+ composite cross-fade during transition)
  const reliefMip = cache.reliefOnlyMips[0];
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  for (const shiftX of shifts) {
    if (shiftX + wrapW < visMinWx || shiftX > visMaxWx) continue;
    ctx.drawImage(reliefMip.canvas, shiftX, 0, wrapW, mapH);
  }
  if (liveBlend < 0.99) {
    ctx.save();
    ctx.globalAlpha = 1 - liveBlend;
    const compMip = cache.mips[0];
    for (const shiftX of shifts) {
      if (shiftX + wrapW < visMinWx || shiftX > visMaxWx) continue;
      ctx.drawImage(compMip.canvas, shiftX, 0, wrapW, mapH);
    }
    ctx.restore();
  }

  // Subtle resolution-independent cartographic contours & crisp coastline
  const contourScale = Math.max(0.62, Math.min(1.12, 1.38 / Math.max(1, effectiveScale * 0.55)));
  ctx.save();
  ctx.globalAlpha = liveBlend;
  for (const shiftX of shifts) {
    if (shiftX + wrapW < visMinWx || shiftX > visMaxWx) continue;
    ctx.save();
    ctx.translate(shiftX, 0);
    drawContourLayer(ctx, cache.shelfLines, 'rgba(130, 166, 184, 0.16)', 0.55 * contourScale);
    drawContourLayer(ctx, cache.contourMinor, 'rgba(54, 48, 38, 0.12)', 0.42 * contourScale);
    drawContourLayer(ctx, cache.plateauRims, 'rgba(72, 62, 46, 0.20)', 0.62 * contourScale);
    drawContourLayer(ctx, cache.contourMajor, 'rgba(46, 42, 36, 0.18)', 0.56 * contourScale);
    drawContourLayer(ctx, cache.coastLines, 'rgba(28, 42, 52, 0.46)', 0.80 * contourScale);
    drawRidgeAccents(ctx, cache.ridgeHighlights, cache.ridgeShadows, 0.92);
    ctx.restore();
  }
  ctx.restore();
}

/** Re-export TerrainType usage guard if needed for callers. */
export type { TerrainType };
