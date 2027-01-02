import { HEX_SIZE, hexCenter, wrapWorldWidth } from '../game/hexMath';
import {
  parseHexColor,
  TERRAN_MODERATE_PALETTE,
  type PlanetVisualPalette,
} from '../game/planet/visualTheme';
import type { LiquidKind, PlanetVisualTheme, TerrainType } from '../game/types';

/**
 * Stylized top-down physical military strategy map renderer.
 *
 * Replaces repeating raster/satellite JPEGs with a unified, cylindrically
 * seamless physical relief engine derived strictly from the existing hex
 * gameplay data (`state.tiles`):
 *  - A 13-sample biome/elevation field softly blends colors and height across hex edges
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

type TerrainCanvas = HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
type TerrainCanvasContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface TerrainBakeState {
  width: number;
  height: number;
  config: { seed: number };
  tiles: ReadonlyArray<{
    terrain: number;
    cover?: string;
    frozen?: boolean;
  }>;
  theme?: PlanetVisualTheme;
  planetVisualTheme?: PlanetVisualTheme;
  liquidKind?: LiquidKind;
}

const COVER_CODE: Record<string, number> = {
  none: 0,
  forest: 1,
  swamp: 2,
  arid: 3,
  ice: 4,
};

interface TerrainMipLevel {
  canvas: TerrainCanvas;
  scale: number;
}

const TERRAIN_COVER_CODES: Record<string, number> = {
  none: 0,
  forest: 1,
  swamp: 2,
  arid: 3,
  ice: 4,
};

/**
 * Stable hash of every tile property that affects the base raster. Theme and
 * season are folded into the cache key separately.
 */
export function computeTerrainHash(
  tiles: ReadonlyArray<{ terrain: number; cover?: string; frozen?: boolean }>
): number {
  let h = 2166136261;
  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i];
    h = Math.imul(h ^ (tile.terrain | 0), 16777619);
    h = Math.imul(h ^ (TERRAIN_COVER_CODES[tile.cover ?? 'none'] ?? 0), 16777619);
    h = Math.imul(h ^ (tile.frozen ? 1 : 0), 16777619);
  }
  return h >>> 0;
}

/** Builds the complete terrain raster cache key (tiles + theme + season + liquid). */
export function buildTerrainCacheKey(params: {
  seed: number;
  width: number;
  height: number;
  tiles: ReadonlyArray<{ terrain: number; cover?: string; frozen?: boolean }>;
  theme?: PlanetVisualTheme;
  seasonIndex?: number;
  liquidKind?: LiquidKind;
}): string {
  const themeSig = params.theme?.signature ?? 'default';
  const hash = computeTerrainHash(params.tiles);
  return `${params.seed}|${params.width}|${params.height}|${hash}|${themeSig}|${params.liquidKind ?? 'water'}|s${params.seasonIndex ?? 0}`;
}

function resolveThemePalette(
  theme: PlanetVisualTheme | undefined
): PlanetVisualPalette {
  if (!theme) return TERRAN_MODERATE_PALETTE;
  return {
    ...TERRAN_MODERATE_PALETTE,
    ...theme,
    terrainColors: { ...TERRAN_MODERATE_PALETTE.terrainColors, ...theme.terrainColors },
    coverColors: { ...TERRAN_MODERATE_PALETTE.coverColors, ...theme.coverColors },
    forest: { ...TERRAN_MODERATE_PALETTE.forest, ...theme.forest },
    river: { ...TERRAN_MODERATE_PALETTE.river, ...theme.river },
    forestGround: theme.forestGround ?? TERRAN_MODERATE_PALETTE.forestGround,
    forestUnderstory: theme.forestUnderstory ?? TERRAN_MODERATE_PALETTE.forestUnderstory,
  };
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
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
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
    4096 / refW,
    4096 / refH,
    Math.sqrt(2_000_000 / (refW * refH))
  );
  // Floor dimensions so rounding can never push the raster above its pixel/side limits.
  const gw = Math.max(2, Math.floor(refW * rasterScale));
  const gh = Math.max(2, Math.floor(refH * rasterScale));
  const total = gw * gh;
  const pxToRef = 1 / rasterScale;
  const R = 48;
  const HW = Math.sqrt(3) * R;
  const invR15 = 1 / (R * 1.5);
  const invHW = 1 / HW;
  const halfRefW = refW * 0.5;
  const palette = resolveThemePalette(state.theme ?? state.planetVisualTheme);
  const rgbOf = (hex: string): [number, number, number] => {
    const c = parseHexColor(hex);
    return [c.r, c.g, c.b];
  };
  const soilRgb = rgbOf(palette.terrainColors[1]);
  const hillsRgb = rgbOf(palette.terrainColors[2]);
  const canyonRgb = rgbOf(palette.terrainColors[3]);
  const mountainRgb = rgbOf(palette.terrainColors[4]);
  const coverForestRgb = rgbOf(palette.forestGround ?? '#445639');
  const coverSwampRgb = rgbOf(palette.coverColors.swamp);
  const coverAridRgb = rgbOf(palette.coverColors.arid);
  const coverIceRgb = rgbOf(palette.coverColors.ice);
  const waterShallowRgb = rgbOf(palette.waterShallow);
  const waterDeepRgb = rgbOf(palette.waterDeep);
  const waterShoreRgb = rgbOf(palette.waterShore);
  const iceFrozenRgb = rgbOf(palette.ice);
  const snowRgb = rgbOf(palette.snow);
  const rockRgb = rgbOf(palette.rock);
  const beachRgb = rgbOf(palette.beach);

  // Canyon hexes carry a low base relief: their visual depth comes from the
  // carved trench applied via the smoothed canyonShare field below, not from
  // raising them like hills/mountains.
  const typeAmp = [0, 1.5, 14, 3, 54];
  const tileTerrain = new Uint8Array(width * height);
  const tileCover = new Uint8Array(width * height);
  const tileFrozen = new Uint8Array(width * height);
  for (let i = 0; i < tileTerrain.length; i++) {
    tileTerrain[i] = tiles[i]?.terrain ?? 0;
    tileCover[i] = COVER_CODE[tiles[i]?.cover ?? 'none'] ?? 0;
    tileFrozen[i] = tiles[i]?.frozen ? 1 : 0;
  }

  const hash = (x: number, y: number, s = 0): number => {
    let v = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed + s, 1274126177);
    v = Math.imul(v ^ (v >>> 13), 1103515245);
    return ((v ^ (v >>> 16)) >>> 0) * (1 / 4294967296);
  };
  const noise = (x: number, y: number, s = 0): number => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const f = x - i;
    const k = y - j;
    const u = f * f * (3 - 2 * f);
    const v = k * k * (3 - 2 * k);
    const a = hash(i, j, s);
    const b = hash(i + 1, j, s);
    const cc = hash(i, j + 1, s);
    const d = hash(i + 1, j + 1, s);
    return a + (b - a) * u + (cc - a) * v + (a - b - cc + d) * u * v;
  };
  const ridged = (x0: number, y0: number): number => {
    let x = x0, y = y0, sum = 0, amp = 0.58, prev = 1;
    for (let o = 0; o < 4; o++) {
      let n = 1 - Math.abs(noise(x, y, 20 + o) * 2 - 1);
      n *= n;
      sum += n * amp * prev;
      prev = n * 1.6;
      if (prev > 1) prev = 1;
      const t = x * 1.7 - y * 1.1;
      y = x * 1.1 + y * 1.7;
      x = t;
      amp *= 0.5;
    }
    return sum;
  };

  // Allocation-free cellAt output slots.
  let cQ = 0;
  let cR = 0;
  let cType = 0;
  let cCover = 0;
  let cX = 0;
  let cY = 0;
  const locateCell = (x: number, y: number): void => {
    const r0 = Math.round(y * invR15);
    const rMin = r0 > 1 ? r0 - 1 : 0;
    const rMax = r0 + 1 < height ? r0 + 1 : height - 1;
    let bd = Infinity;
    for (let r = rMin; r <= rMax; r++) {
      const rowOff = (r & 1) ? HW * 0.5 : 0;
      const cy = r * R * 1.5 + R;
      const dy = y - cy;
      const dy2 = dy * dy;
      const q0 = Math.round((x - rowOff) * invHW);
      for (let dq = -1; dq <= 1; dq++) {
        let q = q0 + dq;
        if (q < 0) q = ((q % width) + width) % width;
        else if (q >= width) q %= width;
        const cx = q * HW + rowOff + R;
        let dx = x - cx;
        if (dx > halfRefW) dx -= refW;
        else if (dx < -halfRefW) dx += refW;
        const d = dx * dx + dy2;
        if (d < bd) {
          bd = d;
          cQ = q;
          cR = r;
          cType = tileTerrain[r * width + q];
          cCover = tileCover[r * width + q];
          cX = cx;
          cY = cy;
        }
      }
    }
  };

  // Precompute cell jitter offsets once instead of hashing per pixel.
  const coneOffX = new Float32Array(width * height);
  const coneOffY = new Float32Array(width * height);
  for (let r = 0; r < height; r++) {
    for (let q = 0; q < width; q++) {
      const ti = r * width + q;
      const t = tileTerrain[ti];
      if (t === 4) {
        coneOffX[ti] = (hash(q, r, 40) - 0.5) * 26;
        coneOffY[ti] = (hash(q, r, 41) - 0.5) * 26;
      }
    }
  }

  // Smoothed fields: [amp, R, G, B, mountainShare, hillOrMountainShare, desertShare, canyonShare]
  const typeColorR = [0, soilRgb[0], hillsRgb[0], canyonRgb[0], mountainRgb[0]];
  const typeColorG = [0, soilRgb[1], hillsRgb[1], canyonRgb[1], mountainRgb[1]];
  const typeColorB = [0, soilRgb[2], hillsRgb[2], canyonRgb[2], mountainRgb[2]];
  const STEP = 8;
  const CH = 8;
  const CANYON_SHARE_CHANNEL = 7;
  const fw = Math.ceil(refW / STEP) + 2;
  const fh = Math.ceil(refH / STEP) + 2;
  const F = new Float32Array(fw * fh * CH);
  const sampleDx = new Float32Array(13);
  const sampleDy = new Float32Array(13);
  for (let n = 0; n < 13; n++) {
    const d = n ? (n < 7 ? 9 : 17) : 0;
    const a = n * 1.047 + (n > 6 ? 0.52 : 0);
    sampleDx[n] = Math.cos(a) * d;
    sampleDy[n] = Math.sin(a) * d;
  }
  const inv13 = 1 / 13;
  for (let j = 0; j < fh; j++) {
    const baseY = j * STEP;
    for (let k = 0; k < fw; k++) {
      const baseX = k * STEP;
      const o = (j * fw + k) * CH;
      let land = 0;
      let sAmp = 0, sR = 0, sG = 0, sB = 0, sM = 0, sHM = 0, sD = 0, sC = 0;
      for (let n = 0; n < 13; n++) {
        locateCell(baseX + sampleDx[n], baseY + sampleDy[n]);
        const t = cType;
        const cv = cCover;
        if (t === 0) continue;
        land++;
        sAmp += typeAmp[t] + (cv === 3 ? 1.5 : cv === 4 ? 8 : 0);
        let ccR = typeColorR[t];
        let ccG = typeColorG[t];
        let ccB = typeColorB[t];
        if (cv === 1) {
          ccR = coverForestRgb[0]; ccG = coverForestRgb[1]; ccB = coverForestRgb[2];
        } else if (cv === 2) {
          ccR = coverSwampRgb[0]; ccG = coverSwampRgb[1]; ccB = coverSwampRgb[2];
        } else if (cv === 3) {
          ccR = coverAridRgb[0]; ccG = coverAridRgb[1]; ccB = coverAridRgb[2];
        } else if (cv === 4) {
          ccR = coverIceRgb[0]; ccG = coverIceRgb[1]; ccB = coverIceRgb[2];
        }
        sR += ccR;
        sG += ccG;
        sB += ccB;
        if (t === 4) {
          sM++;
          sHM++;
        } else if (t === 2 || t === 3) {
          sHM++;
        }
        if (cv === 3) {
          sD++;
        }
        if (t === 3) {
          sC++;
        }
      }
      const invL = land > 0 ? 1 / land : 1;
      F[o] = sAmp * inv13;
      F[o + 1] = sR * invL;
      F[o + 2] = sG * invL;
      F[o + 3] = sB * invL;
      F[o + 4] = sM * invL;
      F[o + 5] = sHM * invL;
      F[o + 6] = sD * invL;
      F[o + CANYON_SHARE_CHANNEL] = sC * invL;
    }
  }
  const invStep = 1 / STEP;
  const fwMax = fw - 2;
  const fhMax = fh - 2;
  const rowStride = fw * CH;
  const field = (x: number, y: number, c: number): number => {
    const u = (x > 0 ? x : 0) * invStep;
    const v = (y > 0 ? y : 0) * invStep;
    const a = u < fwMax ? (u | 0) : fwMax;
    const b = v < fhMax ? (v | 0) : fhMax;
    let f = u - a;
    if (f > 1) f = 1;
    let g = v - b;
    if (g > 1) g = 1;
    const q = b * rowStride + a * CH + c;
    const mf = 1 - f;
    return (F[q] * mf + F[q + CH] * f) * (1 - g) + (F[q + rowStride] * mf + F[q + rowStride + CH] * f) * g;
  };

  const MT = new Float32Array(total);
  const H = new Float32Array(total);
  const canyonField = new Float32Array(total);
  const wet = new Uint8Array(total);
  const terrainAt = new Uint8Array(total);
  const coverAt = new Uint8Array(total);
  const warpX = new Float32Array(total);
  const warpY = new Float32Array(total);
  const peakByHex = new Float32Array(width * height);
  const inv30 = 1 / 30;
  const inv58 = 1 / 58;
  const inv180 = 1 / 180;
  const inv70 = 1 / 70;
  const inv9 = 1 / 9;
  const inv36 = 1 / 36;
  const duneK = (Math.PI * 2) / 165;

  for (let py = 0; py < gh; py++) {
    const yRef = py * pxToRef;
    const y30 = yRef * inv30;
    const y9 = yRef * inv9;
    const row = py * gw;
    for (let px = 0; px < gw; px++) {
      const i = row + px;
      const xRef = px * pxToRef;
      const x30 = xRef * inv30;
      const wx = xRef + (noise(x30, y30, 5) - 0.5) * 18;
      const wy = yRef + (noise(x30, y30, 6) - 0.5) * 18;
      warpX[i] = wx;
      warpY[i] = wy;
      locateCell(wx, wy);
      const t = cType;
      terrainAt[i] = t;
      coverAt[i] = cCover;
      if (t === 0) {
        wet[i] = 1;
        continue;
      }
      const amp = field(wx, wy, 0);
      MT[i] = field(wx, wy, 4);
      let rv = ridged(wx * inv58, wy * inv58);
      const desert = field(wx, wy, 6);
      if (desert > 0) {
        const phase = noise(wx * inv180, wy * inv70, 389) * 2.6;
        let dune = 0.5 + 0.5 * Math.sin(wx * duneK + wy * 0.085 + phase);
        dune = dune * dune * (3 - 2 * dune);
        rv += (dune - rv) * desert;
      }
      let hVal = amp * rv + noise(xRef * inv9, y9, 7) * 1.2;
      if (t === 4) {
        const ti = cR * width + cQ;
        const dx = wx - cX - coneOffX[ti];
        const dy = wy - cY - coneOffY[ti];
        const cone = Math.max(0, 1 - Math.hypot(dx, dy) * inv36);
        hVal += cone * cone * 22 * (0.5 + rv);
        if (hVal > peakByHex[ti]) peakByHex[ti] = hVal;
      }
      // Canyons are a continuous trench carved BELOW the surrounding relief.
      // The smoothed canyonShare mask keeps the cliff line unbroken across hex
      // borders and prevents the old per-hex raised-block artifact.
      const canyon = field(wx, wy, CANYON_SHARE_CHANNEL);
      canyonField[i] = canyon;
      if (canyon > 0.001) {
        const edgeNoise =
          (noise(wx * (1 / 34), wy * (1 / 34), 417) - 0.5) * 0.14;
        const wall = smoothstep(0.2, 0.62, canyon + edgeNoise);
        const floorNoise = noise(wx * (1 / 18), wy * (1 / 18), 419);
        hVal -= wall * (30 + floorNoise * 4);
      }
      H[i] = hVal;
    }
  }

  // Two-pass chamfer distance transforms; X wraps because the map is cylindrical.
  const distanceTo = (value: number): Float32Array => {
    const D = new Float32Array(total);
    for (let i = 0; i < total; i++) D[i] = wet[i] === value ? 0 : 1e6;
    for (let y = 0; y < gh; y++) {
      const row = y * gw;
      const hasPrev = y > 0;
      const prevRow = (y - 1) * gw;
      for (let x = 0; x < gw; x++) {
        const i = row + x;
        const lx = x > 0 ? x - 1 : gw - 1;
        let d = D[i];
        const dl = D[row + lx] + 1;
        if (dl < d) d = dl;
        if (hasPrev) {
          const rx = x + 1 < gw ? x + 1 : 0;
          const du = D[prevRow + x] + 1;
          const dul = D[prevRow + lx] + 1.41;
          const dur = D[prevRow + rx] + 1.41;
          if (du < d) d = du;
          if (dul < d) d = dul;
          if (dur < d) d = dur;
        }
        D[i] = d;
      }
    }
    for (let y = gh - 1; y >= 0; y--) {
      const row = y * gw;
      const hasNext = y + 1 < gh;
      const nextRow = (y + 1) * gw;
      for (let x = gw - 1; x >= 0; x--) {
        const i = row + x;
        const rx = x + 1 < gw ? x + 1 : 0;
        let d = D[i];
        const dr = D[row + rx] + 1;
        if (dr < d) d = dr;
        if (hasNext) {
          const lx = x > 0 ? x - 1 : gw - 1;
          const dd = D[nextRow + x] + 1;
          const ddl = D[nextRow + lx] + 1.41;
          const ddr = D[nextRow + rx] + 1.41;
          if (dd < d) d = dd;
          if (ddl < d) d = ddl;
          if (ddr < d) d = ddr;
        }
        D[i] = d;
      }
    }
    return D;
  };
  const DW = distanceTo(1);
  const DL = distanceTo(0);
  const inv22 = 1 / 22;
  for (let i = 0; i < total; i++) {
    const f = 0.15 + DW[i] * pxToRef * inv22;
    if (f < 1) H[i] *= f;
  }

  // Per-mountain local snow line, interpolated over nearby peaks.
  const SL = new Float32Array(total);
  SL.fill(1e3);
  const snowSum = new Float32Array(total);
  const snowWeight = new Float32Array(total);
  const supportR2 = HW * HW * 1.3;
  const invSupportR2 = 1 / supportR2;
  const snowRadiusPx = Math.ceil(Math.sqrt(supportR2) / pxToRef);
  for (let ti = 0; ti < peakByHex.length; ti++) {
    const peakVal = peakByHex[ti];
    if (peakVal <= 0) continue;
    const x = ti % width;
    const y = (ti / width) | 0;
    const [cx, cy] = hexCenter(x, y);
    const peakX = cx * refScale;
    const peakY = cy * refScale;
    const centerPx = Math.round(peakX / pxToRef);
    const centerPy = Math.round(peakY / pxToRef);
    const minY = Math.max(0, centerPy - snowRadiusPx);
    const maxY = Math.min(gh - 1, centerPy + snowRadiusPx);
    for (let py = minY; py <= maxY; py++) {
      const dy = py * pxToRef - peakY;
      const dy2 = dy * dy;
      const row = py * gw;
      for (let ox = -snowRadiusPx; ox <= snowRadiusPx; ox++) {
        const dx = ox * pxToRef;
        const f = 1 - (dx * dx + dy2) * invSupportR2;
        if (f <= 0) continue;
        let px = centerPx + ox;
        if (px < 0) px = ((px % gw) + gw) % gw;
        else if (px >= gw) px %= gw;
        const q = f * f * f;
        const i = row + px;
        snowSum[i] += peakVal * q;
        snowWeight[i] += q;
      }
    }
  }
  for (let i = 0; i < total; i++) {
    if (snowWeight[i]) SL[i] = (snowSum[i] / snowWeight[i]) * 0.66;
  }

  // H - blur(H): valleys darken, crests brighten.
  const B = new Float32Array(total);
  const tmp = new Float32Array(total);
  const blurRad = Math.max(1, Math.round(7 / pxToRef));
  const blurN = blurRad * 2 + 1;
  const invBlurN = 1 / blurN;
  for (let y = 0; y < gh; y++) {
    const row = y * gw;
    let acc = 0;
    for (let k = -blurRad; k <= blurRad; k++) acc += H[row + ((k % gw) + gw) % gw];
    tmp[row] = acc * invBlurN;
    for (let x = 1; x < gw; x++) {
      acc += H[row + ((x + blurRad) % gw)] - H[row + ((x - blurRad - 1 + gw) % gw)];
      tmp[row + x] = acc * invBlurN;
    }
  }
  for (let x = 0; x < gw; x++) {
    let acc = 0;
    for (let k = -blurRad; k <= blurRad; k++) acc += tmp[Math.max(0, Math.min(gh - 1, k)) * gw + x];
    B[x] = acc * invBlurN;
    for (let y = 1; y < gh; y++) {
      acc += tmp[Math.min(gh - 1, y + blurRad) * gw + x] -
        tmp[Math.max(0, y - blurRad - 1) * gw + x];
      B[y * gw + x] = acc * invBlurN;
    }
  }

  const shadow = new Float32Array(total);
  const shadowDrop = 1.15 * pxToRef;
  for (let y = 1; y < gh; y++) {
    const row = y * gw;
    const prevRow = row - gw;
    for (let x = 1; x < gw; x++) {
      const i = row + x;
      const j = prevRow + x - 1;
      const hj = H[j];
      const sj = shadow[j];
      shadow[i] = (hj > sj ? hj : sj) - shadowDrop;
    }
  }

  const canvas = createTerrainCanvas(gw, gh);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      key, wrapW, mapH, baseScale: refScale * rasterScale,
      mips: [{ canvas, scale: 1 }], reliefOnlyMips: [{ canvas, scale: 1 }],
      coastLines: [], shelfLines: [], contourMinor: [], contourMajor: [],
      plateauRims: [],
    };
  }
  const image = ctx.createImageData(gw, gh);
  const data = image.data;
  const invPxToRef = 1 / pxToRef;
  const inv28 = 1 / 28;
  const inv380 = 1 / 380;
  const inv14 = 1 / 14;
  const inv2_5 = 1 / 2.5;
  const inv3 = 1 / 3;
  for (let y = 0; y < gh; y++) {
    const row = y * gw;
    const upRow = (y > 0 ? y - 1 : 0) * gw;
    const dnRow = (y + 1 < gh ? y + 1 : gh - 1) * gw;
    const yr = y * pxToRef;
    const yr70 = yr * inv70;
    const yr9 = yr * inv9;
    const yr380 = yr * inv380;
    const yr22 = yr * (1 / 22);
    const yr6 = yr * (1 / 6);
    const yr3 = yr * inv3;
    const yr35 = yr * (1 / 35);
    const yr2 = yr * 0.5;
    for (let x = 0; x < gw; x++) {
      const i = row + x;
      const p = i * 4;
      const xr = x * pxToRef;
      let cr: number;
      let cg: number;
      let cb: number;
      let light = 1;
      if (wet[i]) {
        const dRef = DL[i] * pxToRef;
        let t = Math.sqrt(dRef * inv28);
        if (t > 1) t = 1;
        if (tileFrozen[i]) {
          const frozenMix = Math.min(1, 0.35 + dRef * 0.04);
          cr = iceFrozenRgb[0] * (1 - frozenMix * 0.35) + snowRgb[0] * (frozenMix * 0.35);
          cg = iceFrozenRgb[1] * (1 - frozenMix * 0.35) + snowRgb[1] * (frozenMix * 0.35);
          cb = iceFrozenRgb[2] * (1 - frozenMix * 0.35) + snowRgb[2] * (frozenMix * 0.35);
          light = 0.97 + noise(xr * inv70, yr70, 8) * 0.08;
        } else {
          cr = waterShallowRgb[0] + (waterDeepRgb[0] - waterShallowRgb[0]) * t;
          cg = waterShallowRgb[1] + (waterDeepRgb[1] - waterShallowRgb[1]) * t;
          cb = waterShallowRgb[2] + (waterDeepRgb[2] - waterShallowRgb[2]) * t;
          light = 0.95 + noise(xr * inv70, yr70, 8) * 0.1;
          if (palette.lavaGlow) {
            const glow = 1 - t;
            light *= 1 + glow * 0.12;
          }
          if (dRef < 1.5 + noise(xr * inv9, yr9, 13)) {
            cr = tileFrozen[i] ? snowRgb[0] : waterShoreRgb[0];
            cg = tileFrozen[i] ? snowRgb[1] : waterShoreRgb[1];
            cb = tileFrozen[i] ? snowRgb[2] : waterShoreRgb[2];
          }
        }
      } else {
        const terrainType = terrainAt[i];
        const coverType = coverAt[i];
        const leftX = x === 0 ? gw - 1 : x - 1;
        const rightX = x === gw - 1 ? 0 : x + 1;
        const hi = H[i];
        const dxRef = (H[row + rightX] - H[row + leftX]) * 0.5 * invPxToRef;
        const dyRef = (H[dnRow + x] - H[upRow + x]) * 0.5 * invPxToRef;
        const slope = Math.hypot(dxRef, dyRef);
        const dot = (dxRef * 0.62 + dyRef * 0.62 + 0.48) / Math.hypot(dxRef, dyRef, 1);
        const fx = warpX[i];
        const fy = warpY[i];
        cr = field(fx, fy, 1);
        cg = field(fx, fy, 2);
        cb = field(fx, fy, 3);
        const rockRaw = Math.max((slope - 0.7) * 1.5, (hi - 22) * inv14);
        if (rockRaw > 0) {
          const rock = (rockRaw > 1 ? 1 : rockRaw) * field(fx, fy, 5);
          cr += (rockRgb[0] - cr) * rock;
          cg += (rockRgb[1] - cg) * rock;
          cb += (rockRgb[2] - cb) * rock;
        }
        const hDelta = hi - B[i];
        const jag = (noise(xr * (1 / 22), yr22, 9) - 0.5) * 13 +
          (noise(xr * (1 / 6), yr6, 12) - 0.5) * 8 + hDelta * 0.7;
        let snowMix = MT[i] > 0.35 ? (hi - SL[i] + jag) * inv2_5 : 0;
        if (snowMix > 0) snowMix *= slope > 2.2 ? 0.6 : 1;
        if (coverType === 4) {
          const climateSnow = (noise(xr * inv380, yr380, 3) - 0.72) * 4;
          if (climateSnow > snowMix) snowMix = climateSnow;
          if (snowMix < 0.55) snowMix = 0.55;
        }
        if (snowMix > 0) {
          if (snowMix > 1) snowMix = 1;
          cr += (snowRgb[0] - cr) * snowMix;
          cg += (snowRgb[1] - cg) * snowMix;
          cb += (snowRgb[2] - cb) * snowMix;
        }
        light = 1 + (dot - 0.48) * 0.8 + hDelta * 0.018;
        const shDiff = (shadow[i] - hi) * inv3;
        if (shDiff > 0) light *= 1 - (shDiff > 1 ? 1 : shDiff) * 0.3;
        light *= 0.95 + noise(xr * inv3, yr3, 11) * 0.1;
        if (MT[i] < 0.25 && coverType !== 4 && terrainType !== 3) {
          const d = DW[i] * pxToRef;
          const beach = 4 + noise(xr * (1 / 35), yr35, 14) * 9;
          if (d < beach) {
            let t = (d - beach * 0.6) / (beach * 0.4);
            if (t < 0) t = 0;
            else if (t > 1) t = 1;
            const mt = 1 - t;
            cr = beachRgb[0] * mt + cr * t;
            cg = beachRgb[1] * mt + cg * t;
            cb = beachRgb[2] * mt + cb * t;
            light = light * t + (0.97 + noise(xr * 0.5, yr2, 15) * 0.08) * mt;
          }
        }
      }
      if (light < 0.35) light = 0.35;
      else if (light > 1.45) light = 1.45;
      const bLight = light < 1 ? light + (1 - light) * 0.18 : light;
      const rOut = (cr * light + 0.5) | 0;
      const gOut = (cg * light + 0.5) | 0;
      const bOut = (cb * bLight + 0.5) | 0;
      data[p] = rOut < 0 ? 0 : rOut > 255 ? 255 : rOut;
      data[p + 1] = gOut < 0 ? 0 : gOut > 255 ? 255 : gOut;
      data[p + 2] = bOut < 0 ? 0 : bOut > 255 ? 255 : bOut;
      data[p + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const mips = buildMipPyramid(canvas);
  const landMask = new Float32Array(total);
  const normalizedHeight = new Float32Array(total);
  const inv54 = 1 / 54;
  for (let i = 0; i < total; i++) {
    landMask[i] = wet[i] ? 0 : 1;
    normalizedHeight[i] = H[i] * inv54;
  }
  return {
    key, wrapW, mapH, baseScale: refScale * rasterScale,
    mips, reliefOnlyMips: mips,
    coastLines: extractContours(landMask, gw, gh, 0.5, refScale * rasterScale),
    shelfLines: [], contourMinor: extractContours(normalizedHeight, gw, gh, 0.24, refScale * rasterScale, landMask, 0.5, 1),
    contourMajor: extractContours(normalizedHeight, gw, gh, 0.55, refScale * rasterScale, landMask, 0.5, 1),
    plateauRims: extractContours(canyonField, gw, gh, 0.5, refScale * rasterScale, landMask, 0.5, 1),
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

/**
 * Selects the optimal mip level matching `effectiveScale = cam.z * dpr`
 * so zoomed-out views never shimmer/alias and panning remains silky smooth.
 */
function pickMipBlend(
  mips: readonly TerrainMipLevel[],
  effectiveScale: number,
  baseScale: number
): { lower: TerrainMipLevel; upper: TerrainMipLevel | null; upperAlpha: number } {
  const ratio = effectiveScale / baseScale;
  if (mips.length < 2 || ratio >= mips[1].scale * 1.18) {
    return { lower: mips[0], upper: null, upperAlpha: 0 };
  }
  for (let i = mips.length - 1; i >= 1; i--) {
    const coarse = mips[i];
    const fine = mips[i - 1];
    const start = coarse.scale * 1.18;
    const end = fine.scale * 1.18;
    if (ratio <= end) {
      const alpha = clamp01((ratio - start) / Math.max(1e-6, end - start));
      return { lower: coarse, upper: fine, upperAlpha: alpha };
    }
  }
  return { lower: mips[mips.length - 1], upper: null, upperAlpha: 0 };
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
    const mip = pickMipBlend(cache.mips, effectiveScale, baseScale);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    for (const shiftX of shifts) {
      if (shiftX + wrapW < visMinWx || shiftX > visMaxWx) continue;
      ctx.globalAlpha = 1;
      ctx.drawImage(mip.lower.canvas, shiftX, 0, wrapW, mapH);
      if (mip.upper && mip.upperAlpha > 0.001) {
        ctx.globalAlpha = mip.upperAlpha;
        ctx.drawImage(mip.upper.canvas, shiftX, 0, wrapW, mapH);
      }
    }
    ctx.globalAlpha = 1;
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
    drawContourLayer(ctx, cache.plateauRims, 'rgba(56, 44, 32, 0.30)', 0.72 * contourScale);
    drawContourLayer(ctx, cache.contourMajor, 'rgba(46, 42, 36, 0.18)', 0.56 * contourScale);
    drawContourLayer(ctx, cache.coastLines, 'rgba(28, 42, 52, 0.46)', 0.80 * contourScale);
    ctx.restore();
  }
  ctx.restore();
}

/** Re-export TerrainType usage guard if needed for callers. */
export type { TerrainType };
