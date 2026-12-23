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
    refScale,
    8192 / refW,
    8192 / refH,
    Math.sqrt(8_000_000 / (refW * refH))
  );
  const gw = Math.max(2, Math.ceil(refW * rasterScale));
  const gh = Math.max(2, Math.ceil(refH * rasterScale));
  const total = gw * gh;
  const pxToRef = refScale / rasterScale;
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
  const MT = new Float32Array(total);
  const HL = new Float32Array(total);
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
        ax += wrapDeltaX(ncx - cx, wrapW);
        ay += ncy - cy;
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
      const mtn = sampleField(fields.subarray(4 * fieldCount, 5 * fieldCount), wx, wy);
      const hill = sampleField(fields.subarray(3 * fieldCount, 4 * fieldCount), wx, wy);
      MT[i] = mtn;
      HL[i] = hill;
      let rv: number;
      if (t.type === 6) {
        const ti = t.r * width + t.q;
        const dx = wx - t.cx, dy = wy - t.cy;
        const along = dx * ridgeAxis[ti * 2] + dy * ridgeAxis[ti * 2 + 1];
        const across = -dx * ridgeAxis[ti * 2 + 1] + dy * ridgeAxis[ti * 2];
        rv = ridged((t.cx + along) / 58, (t.cy + across * 0.38) / 58);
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
  for (const peak of peakList) {
    const minY = Math.max(0, Math.floor((peak.y - 100) / pxToRef));
    const maxY = Math.min(gh - 1, Math.ceil((peak.y + 100) / pxToRef));
    for (let py = minY; py <= maxY; py++) {
      const y = py * pxToRef;
      for (let px = 0; px < gw; px++) {
        const x = px * pxToRef;
        let dx = x - peak.x;
        if (dx > refW / 2) dx -= refW;
        if (dx < -refW / 2) dx += refW;
        const dy = y - peak.y;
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
  const shadowStep = Math.max(1, Math.round(1.15 / pxToRef));
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      if (x >= shadowStep && y >= shadowStep) {
        const j = (y - shadowStep) * gw + x - shadowStep;
        shadow[i] = Math.max(Z[j], shadow[j]) - 1.15;
      }
    }
  }

  const canvas = createTerrainCanvas(gw, gh);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      key, wrapW, mapH, baseScale: rasterScale,
      mips: [{ canvas, scale: 1 }], reliefOnlyMips: [{ canvas, scale: 1 }],
      coastLines: [], shelfLines: [], contourMinor: [], contourMajor: [],
      plateauRims: [], ridgeHighlights: [], ridgeShadows: [],
    };
  }
  const image = ctx.createImageData(gw, gh);
  const data = image.data;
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
        const dot = (dx * 0.62 + dy * 0.62 + 0.48 * pxToRef) /
          Math.hypot(dx, dy, 0.48 * pxToRef);
        const climate = noise(xr / 380, yr / 380, 3);
        const weights = new Float32Array(8);
        let sum = 0;
        for (let t = 0; t < 8; t++) {
          weights[t] = sampleField(fields.subarray(t * fieldCount, (t + 1) * fieldCount), xr, yr);
          if (t !== 0) sum += weights[t];
        }
        const base = color([112, 124, 82], [166, 145, 104], Math.max(0, Math.min(1, (0.5 - climate) * 9)));
        const hillTint = [base[0] * 1.13, base[1] * 1.09, base[2] * 1.01];
        col = base.map((v, n) => v * (1 - weights[3]) + hillTint[n] * weights[3]);
        col = color(col, [112, 103, 100], weights[4] * 0.85);
        col = color(col, [126, 120, 112], weights[6] * 0.85);
        col = color(col, [188, 204, 210], weights[7] * 0.92);
        col = color(col, [206, 174, 116], weights[5] * 0.88);
        const jag = (noise(xr / 22, yr / 22, 9) - 0.5) * 13 +
          (noise(xr / 6, yr / 6, 12) - 0.5) * 8 + (H[i] - B[i]) * 0.7;
        const snow = weights[4] > 0.35 ? (Z[i] - SL[i] + jag) / 2.5 : 0;
        col = color(col, [232, 236, 238], Math.max(snow * (slope > 2.2 ? 0.6 : 1), (climate - 0.64) * 12));
        const ndotl = Math.max(0, Math.min(1, (dot + 1) * 0.5));
        light = 1 + (ndotl - 0.48) * 0.8 + (H[i] - B[i]) * 0.018;
        light *= 1 - Math.max(0, Math.min(1, (shadow[i] - Z[i]) / 3)) * 0.3;
        light *= 0.95 + noise(xr / 3, yr / 3, 11) * 0.1;
        const beach = 4 + noise(xr / 35, yr / 35, 14) * 9;
        if (DW[i] * pxToRef < beach && weights[4] < 0.25 && weights[7] < 0.25) {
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
    key, wrapW, mapH, baseScale: rasterScale,
    mips, reliefOnlyMips: buildMipPyramid(canvas),
    coastLines: extractContours(landMask, gw, gh, 0.5, rasterScale),
    shelfLines: [], contourMinor: extractContours(normalizedHeight, gw, gh, 0.24, rasterScale, landMask, 0.5, 1),
    contourMajor: extractContours(normalizedHeight, gw, gh, 0.55, rasterScale, landMask, 0.5, 1),
    plateauRims: [], ridgeHighlights: [], ridgeShadows: [],
  };
}

export function buildStylizedTerrainCache(
  return buildReferenceReliefCache(state, key);
  // Legacy soft-dome renderer retained temporarily below for easy comparison.
  state: TerrainBakeState,
  key: string
): StylizedTerrainCache {
  const { width, height, tiles } = state;
  const seed = state.config.seed;
  const wrapW = wrapWorldWidth(width);
  const mapH = height * HEX_SIZE * 1.5 + HEX_SIZE * 0.5;

  // Choose base raster resolution intelligently from map architecture:
  // ~1.1-1.35x world pixels gives silky smooth heightfield & slopes (<200ms bake),
  // while vector contours stay razor sharp at ANY zoom!
  const preferredScale = width >= 28 ? 1.0 : width >= 20 ? 1.15 : 1.3;
  // Keep worker/offscreen raster allocations below conservative browser canvas limits.
  const maxCanvasDimension = 8192;
  const maxCanvasPixels = 8_000_000;
  const baseScale = Math.min(
    preferredScale,
    maxCanvasDimension / wrapW,
    maxCanvasDimension / mapH,
    Math.sqrt(maxCanvasPixels / (wrapW * mapH))
  );
  const gw = Math.max(2, Math.ceil(wrapW * baseScale));
  const gh = Math.max(2, Math.ceil(mapH * baseScale));
  const invS = 1 / baseScale;

  const rangeInfo = precomputeTileRangeInfo(state);

  // Precompute hex centers into flat Float32Arrays for super-fast tight-loop lookup
  const hexCx = new Float32Array(width * height);
  const hexCy = new Float32Array(width * height);
  const hexTerr = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const [cx, cy] = hexCenter(x, y);
      hexCx[i] = cx;
      hexCy[i] = cy;
      hexTerr[i] = tiles[i].terrain;
    }
  }

  // Scalar fields at raster resolution
  const totalPx = gw * gh;
  const elevField = new Float32Array(totalPx);
  const landField = new Float32Array(totalPx);
  const plateauField = new Float32Array(totalPx);

  // Per-pixel biome weights (8 terrain types) & derived properties stored for shading pass
  const wWaterArr = new Float32Array(totalPx);
  const wPlainsArr = new Float32Array(totalPx);
  const wForestArr = new Float32Array(totalPx);
  const wHillsArr = new Float32Array(totalPx);
  const wMtnArr = new Float32Array(totalPx);
  const wDesertArr = new Float32Array(totalPx);
  const wRidgeArr = new Float32Array(totalPx);
  const wGlacierArr = new Float32Array(totalPx);
  const duneField = new Float32Array(totalPx);
  const stepField = new Float32Array(totalPx);
  const rockMaskArr = new Float32Array(totalPx);
  const macroArr = new Float32Array(totalPx);
  // Per-hex peak elevations drive a locally interpolated snow line (no global cutoff).
  const mountainPeak = new Float32Array(width * height);

  // Compact interpolation keeps biome boundaries continuous without washing out
  // the shape of individual hills and mountain chains.
  const kernelR = HEX_SIZE * 1.30;
  const kernelR2 = kernelR * kernelR;
  const rowStep = HEX_SIZE * 1.5;
  const colStep = HEX_SIZE * SQRT3;

  // --- Pass 1: Continuous Biome Weight Field + Unified Sculpted Heightfield ---
  for (let py = 0; py < gh; py++) {
    const wy = py * invS;
    const rowOff = py * gw;

    // Gentle latitude factor (0 = poles, 1 = equator) for subtle natural steppe/climate tinting
    const latNorm = Math.sin(clamp01(wy / mapH) * Math.PI);

    for (let px = 0; px < gw; px++) {
      const wx = px * invS;
      const idx = rowOff + px;

      // Seeded world-space domain warp: 0.625 HEX_SIZE noise cells and ±0.1875 HEX_SIZE displacement (30px cells, ±9px at HEX_SIZE=48).
      const warpPeriodsX = Math.max(2, Math.round(wrapW / (HEX_SIZE * (30 / 48))));
      const warpX =
        (cylValueNoise(wx, wy, wrapW, warpPeriodsX, seed + 19) - 0.5) * HEX_SIZE * (18 / 48);
      const warpY =
        (cylValueNoise(wx, wy, wrapW, warpPeriodsX, seed + 37) - 0.5) * HEX_SIZE * (18 / 48);

      const swx = wx + warpX;
      const swy = wy + warpY;

      const approxRow = Math.round((swy - HEX_SIZE) / rowStep);
      const rMin = Math.max(0, approxRow - 1);
      const rMax = Math.min(height - 1, approxRow + 1);

      let w0 = 0;
      let w1 = 0;
      let w2 = 0;
      let w3 = 0;
      let w4 = 0;
      let w5 = 0;
      let w6 = 0;
      let w7 = 0;
      let wSum = 0;
      let dirXSum = 0;
      let dirYSum = 0;
      let dirWSum = 0;
      let plateauHintSum = 0;
      let peakTileIdx = -1;
      let peakTileWeight = 0;

      for (let ry = rMin; ry <= rMax; ry++) {
        const cy = HEX_SIZE * 1.5 * ry + HEX_SIZE;
        const dy = swy - cy;
        if (dy > kernelR || dy < -kernelR) continue;
        const oddOffset = 0.5 * (ry & 1);
        const approxCol = Math.round((swx - HEX_SIZE) / colStep - oddOffset);

        for (let cxOff = -1; cxOff <= 1; cxOff++) {
          const rx = wrapX(approxCol + cxOff, width);
          const ti = ry * width + rx;
          let dx = swx - hexCx[ti];
          if (dx > wrapW * 0.5) dx -= wrapW;
          else if (dx < -wrapW * 0.5) dx += wrapW;
          if (dx > kernelR || dx < -kernelR) continue;

          const d2 = dx * dx + dy * dy;
          if (d2 >= kernelR2) continue;

          // Smooth Wendland-like compact kernel: strong center identity, C2 silky border blend
          const t = 1 - Math.sqrt(d2) / kernelR;
          const k = t * t * (3 - 2 * t);
          const kStrong = k * k; // slightly sharper core preserves single-hex gameplay clarity

          const terr = hexTerr[ti];
          wSum += kStrong;
          if (terr === 0) w0 += kStrong;
          else if (terr === 1) w1 += kStrong;
          else if (terr === 2) w2 += kStrong;
          else if (terr === 3) {
            w3 += kStrong;
            if (rangeInfo[ti].isPlateauHint) plateauHintSum += kStrong;
          } else if (terr === 4) {
            w4 += kStrong;
            dirXSum += rangeInfo[ti].dirX * kStrong;
            dirYSum += rangeInfo[ti].dirY * kStrong;
            dirWSum += kStrong;
            if (kStrong > peakTileWeight) {
              peakTileWeight = kStrong;
              peakTileIdx = ti;
            }
          } else if (terr === 5) w5 += kStrong;
          else if (terr === 6) {
            w6 += kStrong;
            dirXSum += rangeInfo[ti].dirX * kStrong * 1.4;
            dirYSum += rangeInfo[ti].dirY * kStrong * 1.4;
            dirWSum += kStrong * 1.4;
            if (kStrong > peakTileWeight) {
              peakTileWeight = kStrong;
              peakTileIdx = ti;
            }
          } else if (terr === 7) w7 += kStrong;
        }
      }

      if (wSum < 1e-6) {
        w0 = 1;
        wSum = 1;
      }
      const invW = 1 / wSum;
      w0 *= invW;
      w1 *= invW;
      w2 *= invW;
      w3 *= invW;
      w4 *= invW;
      w5 *= invW;
      w6 *= invW;
      w7 *= invW;

      wWaterArr[idx] = w0;
      wPlainsArr[idx] = w1;
      wForestArr[idx] = w2;
      wHillsArr[idx] = w3;
      wMtnArr[idx] = w4;
      wDesertArr[idx] = w5;
      wRidgeArr[idx] = w6;
      wGlacierArr[idx] = w7;

      const landRaw = 1 - w0;
      landField[idx] = landRaw;

      // Broad calm low-frequency planetary undulation (no noisy speckles!)
      const macroNoise = cylFbm(wx, wy, wrapW, Math.max(4, Math.round(width * 0.45)), 3, seed + 131);
      macroArr[idx] = macroNoise;
      const rollNoise = landRaw > 0.48
        ? cylFbm(wx, wy, wrapW, Math.max(8, Math.round(width * 0.9)), 2, seed + 257)
        : 0.5;

      // Steppe dryness emerges organically near deserts, hills, and warm equatorial belts
      if (w1 > 0.001) {
        const aridPull = smoothstep(0.08, 0.58, w5 * 1.65 + w3 * 0.35 + (macroNoise - 0.35) * 0.45 + latNorm * 0.14);
        stepField[idx] = aridPull * w1;
      }

      // Compute desert dune/mesa waves only where desert weight contributes
      let duneWave = 0.5;
      let desertMesa = 0;
      if (w5 > 0.005) {
        const duneCyclesX = Math.max(8, Math.round((wrapW * 0.165) / (Math.PI * 2)));
        const duneFreqX = (duneCyclesX * Math.PI * 2) / wrapW;
        const dunePhase = cylValueNoise(wx, wy, wrapW, Math.max(10, Math.round(width * 1.6)), seed + 389);
        const duneBroad = Math.sin(wx * duneFreqX + wy * 0.085 + dunePhase * 2.6) * 0.5 + 0.5;
        duneWave = smoothstep(0.05, 0.95, duneBroad);
        duneField[idx] = duneWave;

        if (w5 > 0.25) {
          const mesaNoise = cylFbm(wx, wy, wrapW, Math.max(6, Math.round(width * 0.75)), 2, seed + 503);
          desertMesa = smoothstep(0.58, 0.72, mesaNoise) * smoothstep(0.25, 0.65, w5);
        }
      }

      // Local mountain range strike vector (defaults to graceful NW/NE strike)
      let dirX = 0.82;
      let dirY = -0.57;
      if (dirWSum > 0.01) {
        const dLen = Math.hypot(dirXSum, dirYSum) || 1;
        dirX = dirXSum / dLen;
        dirY = dirYSum / dLen;
      }

      // Compute unified sculpted physical heightfield
      let elev = 0;
      if (landRaw <= 0.48) {
        // Ocean bathymetry smoothly dropping from shallow coast down to deep basins
        const shoreT = clamp01(landRaw / 0.48); // 0=deep, 1=coastline
        const bathy = Math.pow(shoreT, 1.8) * 0.14 - 0.16 + (macroNoise - 0.5) * 0.045;
        elev = bathy;
      } else {
        // Smooth coastal ramp rising gently onto land (no harsh vertical shelf on beaches)
        const coastRamp = smoothstep(0.46, 0.66, landRaw);

        // Flat plains & calm grassland base
        const plainsElev = 0.08 + macroNoise * 0.05 + (rollNoise - 0.5) * 0.018;

        // Desert: gentle dune swells + occasional flat elevated sandstone mesas
        const desertElev = 0.08 + macroNoise * 0.045 + duneWave * 0.026 + desertMesa * 0.095;

        // Forest floor: calm gently rolling woodland ground
        const forestElev = 0.09 + macroNoise * 0.06 + (rollNoise - 0.5) * 0.022;

        // Hills & Plateaus: BROAD, rolling domes with soft terrace flattening on plateaus!
        let hillElev = 0.15;
        let hillWave = 0;
        if (w3 > 0.005) {
          const hillDomeRaw = cylFbm(wx, wy, wrapW, Math.max(6, Math.round(width * 0.72)), 2, seed + 613);
          const hillRidgeRaw = cylSoftRidge(
            wx, wy, wrapW, Math.max(8, Math.round(width * 1.35)), 0.10, seed + 617
          );
          hillWave = clamp01(
            smoothstep(0.18, 0.86, hillDomeRaw * 0.78 + rollNoise * 0.22) * 0.72 +
            hillRidgeRaw * 0.28
          );
          const platStrength = clamp01(plateauHintSum * invW * 1.9);
          // Plateau bench: smooth stepped top so elevated flat areas read clearly against rolling slopes
          const plateauElev = smoothstep(0.30, 0.50, hillWave) * 0.16 + 0.16 + (macroNoise - 0.5) * 0.02;
          const rollingHillElev = 0.15 + hillWave * 0.29 + (macroNoise - 0.5) * 0.035;
          hillElev = lerp(rollingHillElev, plateauElev, platStrength);
          plateauField[idx] = platStrength * smoothstep(0.28, 0.62, w3);
        }

        // Mountains & Impassable Alpine Ridges:
        // Elongated continuous mountain ranges driven by connectivity axis + soft rounded ridge crests!
        const mtnMass = clamp01(w4 + w6 * 1.15);
        const ridgeProfile =
          mtnMass > 0.04
            ? directionalRidge(wx, wy, dirX, dirY, wrapW, width, seed + 811)
            : 0;
        const sharpRidgeProfile = Math.pow(ridgeProfile, 1.32);
        // Distinct shoulder and crest levels make connected ranges read as terrain,
        // rather than as a softly tinted biome patch.
        const mtnShoulder = smoothstep(0.05, 0.62, mtnMass);
        const mtnElev = 0.22 + mtnShoulder * 0.34 + mtnShoulder * sharpRidgeProfile * 0.48;
        const ridgeElev = 0.36 + smoothstep(0.06, 0.66, w6 + w4 * 0.55) * 0.42 + sharpRidgeProfile * 0.40;

        // Glaciers: calm elevated polar ice sheet with gentle broad pressure folds
        const glacierElev = 0.20 + smoothstep(0.22, 0.72, macroNoise) * 0.14 + (rollNoise - 0.5) * 0.035;

        const landW = Math.max(1e-5, w1 + w2 + w3 + w4 + w5 + w6 + w7);
        const blendedLand =
          (plainsElev * w1 +
            forestElev * w2 +
            hillElev * w3 +
            mtnElev * w4 +
            desertElev * w5 +
            ridgeElev * w6 +
            glacierElev * w7) /
          landW;

        // Soft rocky transition mask where slopes climb from hills/plateaus into mountains or desert mesas
        rockMaskArr[idx] = clamp01(desertMesa * 0.8 + (w4 * 0.85 + w6 * 1.0) + Math.max(0, hillWave - 0.68) * w3 * 1.3);

        elev = coastRamp * blendedLand + (1 - coastRamp) * 0.015;
      }

      elevField[idx] = elev;
      if (peakTileIdx >= 0 && landRaw > 0.48) {
        mountainPeak[peakTileIdx] = Math.max(mountainPeak[peakTileIdx], elev);
      }
    }
  }

  // Smoothly interpolate the 66%-of-local-peak snow line between neighboring
  // mountain/ridge hexes. The broad support avoids visible per-hex snow steps.
  const snowLineField = new Float32Array(totalPx);
  snowLineField.fill(1e3);
  const snowPeakSum = new Float32Array(totalPx);
  const snowWeightSum = new Float32Array(totalPx);
  const snowSupportR = kernelR * 1.45;
  const snowSupportR2 = snowSupportR * snowSupportR;
  for (let ti = 0; ti < hexTerr.length; ti++) {
    const peak = mountainPeak[ti];
    if (peak <= 0) continue;
    const row = Math.floor(ti / width);
    const cx = hexCx[ti];
    const cy = HEX_SIZE * 1.5 * row + HEX_SIZE;
    const minY = Math.max(0, Math.floor((cy - snowSupportR) * baseScale));
    const maxY = Math.min(gh - 1, Math.ceil((cy + snowSupportR) * baseScale));
    const centerX = Math.round(cx * baseScale);
    for (let py = minY; py <= maxY; py++) {
      const dy = py * invS - cy;
      const dy2 = dy * dy;
      if (dy2 >= snowSupportR2) continue;
      const dxLimit = Math.sqrt(snowSupportR2 - dy2);
      const minDx = Math.floor(-dxLimit * baseScale);
      const maxDx = Math.ceil(dxLimit * baseScale);
      for (let ox = minDx; ox <= maxDx; ox++) {
        let px = (centerX + ox) % gw;
        if (px < 0) px += gw;
        let dx = px * invS - cx;
        if (dx > wrapW * 0.5) dx -= wrapW;
        else if (dx < -wrapW * 0.5) dx += wrapW;
        const d2 = dx * dx + dy2;
        if (d2 >= snowSupportR2) continue;
        const weight = 1 - Math.sqrt(d2) / snowSupportR;
        const smoothWeight = weight * weight;
        const idx = py * gw + px;
        snowPeakSum[idx] += peak * smoothWeight;
        snowWeightSum[idx] += smoothWeight;
      }
    }
  }
  for (let i = 0; i < totalPx; i++) {
    if (snowWeightSum[i] > 1e-5) {
      snowLineField[i] = (snowPeakSum[i] / snowWeightSum[i]) * 0.66;
    }
  }

  // Two-pass chamfer distance transform from the continuous shoreline. X wraps
  // around the cylindrical planet; distances are converted back to world pixels.
  const shoreDistance = new Float32Array(totalPx);
  const DIST_INF = 1e6;
  for (let i = 0; i < totalPx; i++) {
    shoreDistance[i] = landField[i] <= 0.48 ? 0 : DIST_INF;
  }
  const diagCost = Math.SQRT2;
  for (let py = 0; py < gh; py++) {
    const row = py * gw;
    const up = (py - 1) * gw;
    for (let px = 0; px < gw; px++) {
      const idx = row + px;
      let d = shoreDistance[idx];
      const left = row + (px > 0 ? px - 1 : gw - 1);
      d = Math.min(d, shoreDistance[left] + 1);
      if (py > 0) {
        d = Math.min(d, shoreDistance[up + px] + 1);
        d = Math.min(d, shoreDistance[up + (px > 0 ? px - 1 : gw - 1)] + diagCost);
        d = Math.min(d, shoreDistance[up + (px + 1 < gw ? px + 1 : 0)] + diagCost);
      }
      shoreDistance[idx] = d;
    }
  }
  for (let py = gh - 1; py >= 0; py--) {
    const row = py * gw;
    const down = (py + 1) * gw;
    for (let px = gw - 1; px >= 0; px--) {
      const idx = row + px;
      let d = shoreDistance[idx];
      const right = row + (px + 1 < gw ? px + 1 : 0);
      d = Math.min(d, shoreDistance[right] + 1);
      // The reverse scan has already visited the last column when x=0.
      if (px === 0) d = Math.min(d, shoreDistance[row + gw - 1] + 1);
      if (py + 1 < gh) {
        d = Math.min(d, shoreDistance[down + px] + 1);
        d = Math.min(d, shoreDistance[down + (px > 0 ? px - 1 : gw - 1)] + diagCost);
        d = Math.min(d, shoreDistance[down + (px + 1 < gw ? px + 1 : 0)] + diagCost);
      }
      shoreDistance[idx] = d;
    }
  }
  // The reverse scan updates x=0 from the right edge after x=1..N-1
  // have already been visited. Propagate that seam improvement across the row.
  for (let py = 0; py < gh; py++) {
    const row = py * gw;
    for (let px = 1; px < gw; px++) {
      const idx = row + px;
      shoreDistance[idx] = Math.min(shoreDistance[idx], shoreDistance[idx - 1] + 1);
    }
  }
  for (let i = 0; i < totalPx; i++) {
    shoreDistance[i] = (shoreDistance[i] / baseScale);
  }

  // --- Pass 2: Precompute Fast Box-Blurred Elevation for Soft Ambient Occlusion ---
  // (Smooth soft valley/slope occlusion without harsh dark crevices!)
  const aoElev = new Float32Array(totalPx);
  const aoTmp = new Float32Array(totalPx);
  const aoRad = Math.max(4, Math.round(HEX_SIZE * 0.26 * baseScale));
  const invSpan = 1 / (aoRad * 2 + 1);

  // Horizontal separable blur (cylindrically wrapped!)
  for (let py = 0; py < gh; py++) {
    const row = py * gw;
    let acc = 0;
    for (let k = -aoRad; k <= aoRad; k++) {
      acc += elevField[row + ((k % gw) + gw) % gw];
    }
    aoTmp[row] = acc * invSpan;
    for (let px = 1; px < gw; px++) {
      const addX = (px + aoRad) % gw;
      const subX = (px - aoRad - 1 + gw) % gw;
      acc += elevField[row + addX] - elevField[row + subX];
      aoTmp[row + px] = acc * invSpan;
    }
  }
  // Vertical separable blur
  for (let px = 0; px < gw; px++) {
    let acc = 0;
    for (let k = -aoRad; k <= aoRad; k++) {
      const sy = k < 0 ? 0 : k >= gh ? gh - 1 : k;
      acc += aoTmp[sy * gw + px];
    }
    aoElev[px] = acc * invSpan;
    for (let py = 1; py < gh; py++) {
      const addY = py + aoRad >= gh ? gh - 1 : py + aoRad;
      const subY = py - aoRad - 1 < 0 ? 0 : py - aoRad - 1;
      acc += aoTmp[addY * gw + px] - aoTmp[subY * gw + px];
      aoElev[py * gw + px] = acc * invSpan;
    }
  }

  // --- Pass 3: Compose Unified Shaded Relief Raster (NW Illumination + Imhof Color Split) ---
  const reliefCanvas = createTerrainCanvas(gw, gh);
  const rctx = reliefCanvas.getContext('2d');
  if (!rctx) {
    return {
      key,
      wrapW,
      mapH,
      baseScale,
      mips: [{ canvas: reliefCanvas, scale: 1 }],
      reliefOnlyMips: [{ canvas: reliefCanvas, scale: 1 }],
      coastLines: [],
      shelfLines: [],
      contourMinor: [],
      contourMajor: [],
      plateauRims: [],
      ridgeHighlights: [],
      ridgeShadows: [],
    };
  }

  const img = rctx.createImageData(gw, gh);
  const data = img.data;

  // Heightfield gradient sampling stride matched cleanly to world scale.
  // `shadeStrength` is strictly in world-space units (NOT multiplied by baseScale)
  // so small, medium, and large maps share identical soft directional relief!
  const gStep = Math.max(1, Math.round(baseScale * 1.5));
  const shadeStrength = 68.0;

  const ridgeHighlights: RidgeAccent[] = [];
  const ridgeShadows: RidgeAccent[] = [];

  for (let py = 0; py < gh; py++) {
    const rowOff = py * gw;
    const pyN = py - gStep < 0 ? 0 : py - gStep;
    const pyS = py + gStep >= gh ? gh - 1 : py + gStep;
    const dyWorld = (pyS - pyN) * invS;

    for (let px = 0; px < gw; px++) {
      const idx = rowOff + px;
      const pIdx = idx * 4;

      const pxW = (px - gStep + gw) % gw;
      const pxE = (px + gStep) % gw;
      const dxWorld = gStep * 2 * invS;

      const e = elevField[idx];
      const eL = elevField[rowOff + pxW];
      const eR = elevField[rowOff + pxE];
      const eU = elevField[pyN * gw + px];
      const eD = elevField[pyS * gw + px];

      const dEdx = (eR - eL) / Math.max(1e-4, dxWorld);
      const dEdy = (eD - eU) / Math.max(1e-4, dyWorld);
      const slope = Math.hypot(dEdx, dEdy);

      // Soft surface normal tilted for unified NW atlas relief
      const nx = -dEdx * shadeStrength;
      const ny = -dEdy * shadeStrength;
      const nz = 1.0;
      const nLen = Math.hypot(nx, ny, nz);
      const ndotl = (nx * LX + ny * LY + nz * LZ) / nLen;

      // Soft centered directional shading (0..1, zero harsh black!)
      const rawHill = clamp01(0.5 + (ndotl - LZ) * 0.88);
      const aoDiff = aoElev[idx] - e;
      const ao = clamp01(1.0 - Math.max(0, aoDiff) * 2.5);

      const landRaw = landField[idx];
      const wx = px * invS;
      const wy = py * invS;

      // Subtle shared fine matte paper grain (very restrained, zero speckle!)
      const grain = (hash2DPeriodic(px, py, gw, 919) - 0.5) * 3.0;

      if (landRaw <= 0.48) {
        // ---- Terraced Military-Atlas Bathymetric Ocean ----
        const depthT = clamp01(landRaw / 0.48); // 0=deep, 1=shore
        const bands = 4;
        const scaled = depthT * bands;
        const frac = scaled - Math.floor(scaled);
        const terraced = (Math.floor(scaled) + smoothstep(0.30, 0.70, frac)) / bands;
        const bt = depthT * 0.62 + terraced * 0.38;

        // Soft nearshore turquoise-slate shallow shelf glow right along land edges
        const shallow = smoothstep(0.76, 1.0, depthT);

        // Deep muted slate-navy (36,54,70) -> continental shelf (68,98,116) -> nearshore (96,128,138)
        let r = lerp(36, 66, bt) + shallow * 24;
        let g = lerp(54, 94, bt) + shallow * 30;
        let b = lerp(70, 112, bt) + shallow * 24;

        // Whisper-soft bathymetric sheen
        const sheen = (e - aoElev[idx]) * 18;
        r += sheen + grain * 0.8;
        g += sheen + grain * 0.8;
        b += sheen * 0.9 + grain * 0.7;

        data[pIdx] = Math.max(0, Math.min(255, Math.round(r)));
        data[pIdx + 1] = Math.max(0, Math.min(255, Math.round(g)));
        data[pIdx + 2] = Math.max(0, Math.min(255, Math.round(b)));
        data[pIdx + 3] = 255;
        continue;
      }

      // ---- Unified Land Biomes ----
      const w1 = wPlainsArr[idx];
      const w2 = wForestArr[idx];
      const w3 = wHillsArr[idx];
      const w4 = wMtnArr[idx];
      const w5 = wDesertArr[idx];
      const w6 = wRidgeArr[idx];
      const w7 = wGlacierArr[idx];
      const wSum = Math.max(1e-5, w1 + w2 + w3 + w4 + w5 + w6 + w7);

      const macroVar = macroArr[idx];
      const steppe = stepField[idx] / Math.max(0.001, w1 || 1);
      const dune = duneField[idx];
      const plat = plateauField[idx];
      const rock = rockMaskArr[idx];

      // 1. Plains / Grasslands & Steppe — calm muted sage-olive transitioning to dry straw
      const pR = lerp(112, 146, clamp01(steppe * 0.82 + (macroVar - 0.35) * 0.38));
      const pG = lerp(124, 138, clamp01(steppe * 0.75 + (macroVar - 0.35) * 0.32));
      const pB = lerp(88, 102, clamp01(steppe * 0.78 + (macroVar - 0.35) * 0.25));

      // 2. Forest floor — muted olive-moss carpet slightly deepened in dense woodland cores
      const coreShade = smoothstep(0.32, 0.78, w2) * 0.18;
      const fR = lerp(68, 84, macroVar) * (1 - coreShade);
      const fG = lerp(82, 98, macroVar) * (1 - coreShade);
      const fB = lerp(54, 66, macroVar) * (1 - coreShade);

      // 3. Hills & Plateaus — warm khaki-taupe rolling upland; flat plateaus slightly paler & calmer
      const hR = lerp(120, 148, clamp01(macroVar * 0.50 + plat * 0.38 + (e - 0.16) * 0.95));
      const hG = lerp(116, 138, clamp01(macroVar * 0.48 + plat * 0.36 + (e - 0.16) * 0.72));
      const hB = lerp(88, 110, clamp01(macroVar * 0.44 + plat * 0.32 + (e - 0.16) * 0.56));

      // 4. Mountains — broad weathered warm slate-granite slopes with soft high-crest frost
      const mElevT = smoothstep(0.30, 0.76, e);
      // Snow noise is only needed where mountain/ridge colors contribute.
      const hasSnowBiome = w4 + w6 > 0.001;
      const snowJag = hasSnowBiome
        ? (cylValueNoise(wx, wy, wrapW, Math.max(2, Math.round(wrapW / (HEX_SIZE * (22 / 48)))), seed + 907) - 0.5) * 0.045 +
          (cylValueNoise(wx, wy, wrapW, Math.max(2, Math.round(wrapW / (HEX_SIZE * (6 / 48)))), seed + 911) - 0.5) * 0.025 +
          (e - aoElev[idx]) * 0.7
        : 0;
      const snowHeight = hasSnowBiome ? e - snowLineField[idx] + snowJag : -1;
      const mSnow = hasSnowBiome
        ? smoothstep(-0.022, 0.026, snowHeight) * (0.42 + 0.58 * clamp01(ndotl * 1.1))
        : 0;
      const mRockR = lerp(110, 138, mElevT) + (macroVar - 0.5) * 8;
      const mRockG = lerp(108, 134, mElevT) + (macroVar - 0.5) * 7;
      const mRockB = lerp(98, 126, mElevT) + (macroVar - 0.5) * 6;
      const mR = lerp(mRockR, 184, mSnow * 0.58);
      const mG = lerp(mRockG, 186, mSnow * 0.58);
      const mB = lerp(mRockB, 188, mSnow * 0.58);

      // 5. Desert — muted dusty sand, warm ochre dunes, subtle rocky reg flats
      const dRock = smoothstep(0.45, 0.88, rock);
      const dBaseR = lerp(160, 178, dune) + (macroVar - 0.5) * 10;
      const dBaseG = lerp(140, 158, dune) + (macroVar - 0.5) * 8;
      const dBaseB = lerp(106, 122, dune) + (macroVar - 0.5) * 6;
      const dR = lerp(dBaseR, 132, dRock * 0.65);
      const dG = lerp(dBaseG, 118, dRock * 0.65);
      const dB = lerp(dBaseB, 96, dRock * 0.65);

      // 6. Impassable Alpine Ridges — grand slate crags & muted matte overcast snow crests
      const rSnow = hasSnowBiome
        ? smoothstep(-0.025, 0.035, snowHeight) * 0.32 * clamp01(1.18 - slope * 6.5)
        : 0;
      const rR = lerp(100, 198, rSnow);
      const rG = lerp(104, 204, rSnow);
      const rB = lerp(112, 210, rSnow);

      // 7. Glacier — calm overcast polar ice sheet with gentle blue-grey tonal folds
      const gFold = smoothstep(0.20, 0.78, (e - 0.16) * 2.8 + macroVar * 0.3);
      const gR = lerp(150, 192, gFold);
      const gG = lerp(164, 202, gFold);
      const gB = lerp(176, 208, gFold);

      let r = (pR * w1 + fR * w2 + hR * w3 + mR * w4 + dR * w5 + rR * w6 + gR * w7) / wSum;
      let g = (pG * w1 + fG * w2 + hG * w3 + mG * w4 + dG * w5 + rG * w6 + gG * w7) / wSum;
      let b = (pB * w1 + fB * w2 + hB * w3 + mB * w4 + dB * w5 + rB * w6 + gB * w7) / wSum;

      // Subtle rocky bedrock exposure along steeper foothill/plateau transition slopes
      const slopeRock = smoothstep(0.0085, 0.022, slope) * (1 - w7 * 0.9) * (1 - w2 * 0.6);
      if (slopeRock > 0.01) {
        r = lerp(r, 122, slopeRock * 0.26);
        g = lerp(g, 116, slopeRock * 0.26);
        b = lerp(b, 102, slopeRock * 0.26);
      }

      // Narrow sand ribbon (4..13 px at R=48), excluded from mountain and glacier shores.
      const maxBeachWidth = HEX_SIZE * (13 / 48);
      if (w4 + w6 < 0.25 && w7 < 0.15 && shoreDistance[idx] < maxBeachWidth) {
        const beachNoise = cylValueNoise(
          wx,
          wy,
          wrapW,
          Math.max(2, Math.round(wrapW / (HEX_SIZE * (35 / 48)))),
          seed + 919
        );
        const beachWidth = HEX_SIZE * (4 / 48 + beachNoise * (9 / 48));
        const beachBlend = 1 - smoothstep(beachWidth * 0.55, beachWidth, shoreDistance[idx]);
        r = lerp(r, 190, beachBlend);
        g = lerp(g, 174, beachBlend);
        b = lerp(b, 140, beachBlend);
      }

      // Consistent Imhof directional hillshade (warm NW light, cool muted slate SE shadow!)
      const relWeight = clamp01(0.45 + w3 * 0.42 + w4 * 0.56 + w6 * 0.56 + w5 * 0.24 + w7 * 0.26);
      const sunAmt = Math.max(0, rawHill - 0.5) * 2 * relWeight;     // NW sunlit slopes
      const shadeAmt = Math.max(0, 0.5 - rawHill) * 2 * relWeight;   // SE shadowed slopes

      // Subtle warm highlight toward muted ivory-ochre (never blown-out white!)
      r = lerp(r, 240, sunAmt * 0.34);
      g = lerp(g, 232, sunAmt * 0.30);
      b = lerp(b, 206, sunAmt * 0.21);

      // Subtle cool slate shadow (readability without harsh black crevices!)
      const coolShR = lerp(48, 62, w7 + w6 * 0.5);
      const coolShG = lerp(56, 74, w7 + w6 * 0.5);
      const coolShB = lerp(66, 90, w7 + w6 * 0.5);
      r = lerp(r, coolShR, shadeAmt * 0.52);
      g = lerp(g, coolShG, shadeAmt * 0.47);
      b = lerp(b, coolShB, shadeAmt * 0.39);

      // Soft ambient occlusion settles valleys & mountain bases gently
      const aoFactor = lerp(0.82, 1.0, ao);
      r *= aoFactor;
      g *= aoFactor;
      b *= aoFactor;

      // Subtle hypsometric warmth/clarity boost on higher peaks/plateaus (reads elevation instantly!)
      const elevBoost = smoothstep(0.14, 0.72, e) * 0.065 * (1 - w2);
      r += elevBoost * 18;
      g += elevBoost * 16;
      b += elevBoost * 12;

      // Subtle matte atlas grain
      r += grain;
      g += grain;
      b += grain * 0.92;

      data[pIdx] = Math.max(0, Math.min(255, Math.round(r)));
      data[pIdx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[pIdx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[pIdx + 3] = 255;

      // Sparse ridge crest accent detection normalized to world step size
      if ((w4 > 0.35 || w6 > 0.30) && py % 3 === 0 && px % 3 === 0 && py > 2 && py < gh - 3) {
        const lapWorld = ((eL + eR + eU + eD) * 0.25 - e) / Math.max(0.5, gStep * invS);
        if (lapWorld < -0.0085 && slope > 0.005) {
          const tx = -dEdy / Math.max(1e-5, slope);
          const ty = dEdx / Math.max(1e-5, slope);
          const len = 3.6;
          const strength = clamp01((-lapWorld - 0.0085) * 45) * (w6 > 0.30 ? 0.88 : 0.65);
          const seg: RidgeAccent = {
            x1: wx - tx * len * 0.5,
            y1: wy - ty * len * 0.5,
            x2: wx + tx * len * 0.5,
            y2: wy + ty * len * 0.5,
            strength,
            isAlpine: w6 > 0.35,
          };
          if (ndotl >= LZ + 0.02) ridgeHighlights.push(seg);
          else if (ndotl <= LZ - 0.06) ridgeShadows.push(seg);
        }
      }
    }
  }

  rctx.putImageData(img, 0, 0);

  // Subtle global matte atlas unification wash so every biome belongs to one printed sheet
  rctx.save();
  rctx.globalAlpha = 0.045;
  rctx.fillStyle = 'rgb(166, 162, 148)';
  rctx.fillRect(0, 0, gw, gh);
  rctx.restore();

  // --- Pass 4: Crisp Vector Cartographic Contours (Extracted Directly From Heightfield!) ---
  const coastLines = extractContours(landField, gw, gh, 0.48, baseScale);
  const shelfLines = extractContours(landField, gw, gh, 0.30, baseScale);
  const contourMinor = extractContours(elevField, gw, gh, 0.24, baseScale, landField, 0.54, 1.0);
  const contourMajor = extractContours(elevField, gw, gh, 0.44, baseScale, landField, 0.58, 1.0);
  const plateauRims = extractContours(elevField, gw, gh, 0.31, baseScale, plateauField, 0.25, 1.0);

  // Build relief-only mip pyramid.
  const reliefOnlyMips = buildMipPyramid(reliefCanvas);

  // Build full composite canvas WITH crisp contours for ultra-fast,
  // shimmer-free zoomed-out overview rendering (single blit + mipmap selection!).
  const compositeCanvas = createTerrainCanvas(gw, gh);
  const cctx = compositeCanvas.getContext('2d');
  if (cctx) {
    cctx.imageSmoothingEnabled = true;
    cctx.imageSmoothingQuality = 'high';
    cctx.drawImage(reliefCanvas, 0, 0);

    // Draw subtle baked vector contours onto composite mip base
    cctx.save();
    cctx.scale(baseScale, baseScale);
    drawContourLayer(cctx, shelfLines, 'rgba(130, 166, 184, 0.16)', 0.65);
    drawContourLayer(cctx, contourMinor, 'rgba(58, 52, 42, 0.11)', 0.5);
    drawContourLayer(cctx, plateauRims, 'rgba(72, 62, 48, 0.18)', 0.7);
    drawContourLayer(cctx, contourMajor, 'rgba(48, 44, 38, 0.16)', 0.65);
    drawContourLayer(cctx, coastLines, 'rgba(34, 48, 58, 0.42)', 0.9);
    drawRidgeAccents(cctx, ridgeHighlights, ridgeShadows, 1.0);
    cctx.restore();
  }

  const mips = buildMipPyramid(compositeCanvas);

  return {
    key,
    wrapW,
    mapH,
    baseScale,
    mips,
    reliefOnlyMips,
    coastLines,
    shelfLines,
    contourMinor,
    contourMajor,
    plateauRims,
    ridgeHighlights,
    ridgeShadows,
  };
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
