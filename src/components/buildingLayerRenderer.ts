import {
  BUILDING_FAMILY_META,
  BUILDING_LAYER_SETTINGS,
  MICRO_HEX_CELLS_BY_ID,
  MICRO_HEX_EDGES,
  MICRO_HEX_RADIUS,
  REFERENCE_SITE_HEX_RADIUS,
  SQRT3_BUILDING,
  type BuildingFamily,
  type BuildingFamilyPatternSpec,
  type HexBuildingLayout,
} from '../game/buildingFamilies';
import { HEX_SIZE, hexCenter, hexKey } from '../game/hexMath';

export type BuildingLod = 'far' | 'medium' | 'close';

const HEX_COS = Array.from({ length: 6 }, (_, i) => Math.cos((Math.PI / 180) * (60 * i - 30)));
const HEX_SIN = Array.from({ length: 6 }, (_, i) => Math.sin((Math.PI / 180) * (60 * i - 30)));

const SITE_APOTHEM_RATIO = BUILDING_LAYER_SETTINGS.siteApothemRatio;
/** Local site circumradius in reference px (hex width 124). */
const SITE_LOCAL_RADIUS = REFERENCE_SITE_HEX_RADIUS;

const LABEL_FONT = '500 12px "Plus Jakarta Sans", system-ui, sans-serif';
const NUMBER_FONT = '500 11px "Plus Jakarta Sans", system-ui, sans-serif';

export interface BuildingLayerDrawParams {
  layouts: Map<string, HexBuildingLayout>;
  visible: Set<string>;
  shifts: number[];
  visMinWx: number;
  visMaxWx: number;
  cam: { x: number; y: number; z: number };
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  selectedHex: [number, number] | null;
  hoveredHex: [number, number] | null;
}

export function getBuildingLod(hexScreenWidthPx: number): BuildingLod {
  if (hexScreenWidthPx < BUILDING_LAYER_SETTINGS.lodMediumMinHexWidthPx) return 'far';
  if (hexScreenWidthPx > BUILDING_LAYER_SETTINGS.lodCloseMinHexWidthPx) return 'close';
  return 'medium';
}

function addPointyHexPath(target: CanvasPath, radius: number): void {
  target.moveTo(radius * HEX_COS[0], radius * HEX_SIN[0]);
  for (let i = 1; i < 6; i++) {
    target.lineTo(radius * HEX_COS[i], radius * HEX_SIN[i]);
  }
  target.closePath();
}

function addFlatTopCellPath(target: CanvasPath, cx: number, cy: number, radius: number): void {
  for (let k = 0; k < 6; k++) {
    const a = (Math.PI / 180) * (60 * k);
    const x = cx + radius * Math.cos(a);
    const y = cy + radius * Math.sin(a);
    if (k === 0) target.moveTo(x, y);
    else target.lineTo(x, y);
  }
  target.closePath();
}

interface LayoutPaths {
  site: Path2D;
  familyPaths: Partial<Record<BuildingFamily, Path2D>>;
  empty: Path2D;
  boundaries: Path2D;
  overflowRings: Path2D[];
}

const layoutPathsCache = new WeakMap<HexBuildingLayout, LayoutPaths>();

function buildLayoutPaths(layout: HexBuildingLayout): LayoutPaths {
  const site = new Path2D();
  addPointyHexPath(site, SITE_LOCAL_RADIUS);

  const familyPaths: Partial<Record<BuildingFamily, Path2D>> = {};
  const empty = new Path2D();
  const cellPath = new Map<number, Path2D>();
  for (const cell of MICRO_HEX_CELLS_BY_ID) {
    const p = new Path2D();
    addFlatTopCellPath(p, cell.cx, cell.cy, MICRO_HEX_RADIUS);
    cellPath.set(cell.id, p);
  }

  for (let id = 0; id < 37; id++) {
    const owner = layout.cellOwners[id];
    const dest = owner === 'empty' ? empty : (familyPaths[owner] ??= new Path2D());
    const cp = cellPath.get(id);
    if (cp) dest.addPath(cp);
  }

  const boundaries = new Path2D();
  for (const edge of MICRO_HEX_EDGES) {
    const owner = layout.cellOwners[edge.cellId];
    if (owner === 'empty') continue;
    const neighborOwner =
      edge.neighborId >= 0 ? layout.cellOwners[edge.neighborId] : 'outside';
    if (neighborOwner === owner) continue;
    boundaries.moveTo(edge.x1, edge.y1);
    boundaries.lineTo(edge.x2, edge.y2);
  }

  const overflowRings: Path2D[] = [];
  for (let tier = 1; tier <= layout.overflowTier; tier++) {
    const apothemRef = SITE_APOTHEM_RATIO * (BUILDING_LAYER_SETTINGS.referenceHexWidthPx / 2);
    const insetApothem = apothemRef - BUILDING_LAYER_SETTINGS.overflowRingInsetPx * tier;
    if (insetApothem <= 0) break;
    const circumradius = insetApothem / (SQRT3_BUILDING / 2);
    const ring = new Path2D();
    addPointyHexPath(ring, circumradius);
    overflowRings.push(ring);
  }

  return { site, familyPaths, empty, boundaries, overflowRings };
}

function getLayoutPaths(layout: HexBuildingLayout): LayoutPaths {
  let cached = layoutPathsCache.get(layout);
  if (!cached) {
    cached = buildLayoutPaths(layout);
    layoutPathsCache.set(layout, cached);
  }
  return cached;
}

// ---------------------------------------------------------------------------
// Hatch pattern tiles
// ---------------------------------------------------------------------------

function createTileCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, size);
  canvas.height = Math.max(1, size);
  return canvas;
}

interface ResolvedPattern {
  kind: BuildingFamilyPatternSpec['kind'];
  tileSize: number;
  thickness: number;
  dotRadius: number;
  color: string;
  squareSize: number;
  cellSize: number;
  dashLength: number;
}

function resolvePattern(family: BuildingFamily, lod: BuildingLod, scale: number): ResolvedPattern {
  const spec = BUILDING_FAMILY_META[family].pattern;
  const settings = BUILDING_LAYER_SETTINGS;
  const isFarmDistant = family === 'farm' && lod !== 'close';
  const baseStep = spec.step * scale;
  let tileSize = Math.max(settings.minPatternStepPx, Math.round(baseStep));
  let thickness = Math.max(
    settings.minLineThicknessPx,
    (spec.thickness ?? 1) * scale
  );
  let color = spec.color;
  let dotRadius = Math.max(settings.minDotRadiusPx, (spec.dotRadius ?? 0.9) * scale);
  let squareSize = 0;
  let cellSize = 0;
  let dashLength = 0;

  if (family === 'farm') {
    if (isFarmDistant) {
      tileSize = Math.max(settings.farmDistantMinStepPx, Math.round(spec.step * scale));
      thickness = Math.max(settings.farmDistantMinLineThicknessPx, (spec.thickness ?? 1) * scale);
      color = settings.farmDistantColor;
    } else {
      tileSize = Math.max(settings.minPatternStepPx, Math.round(spec.step * scale));
      thickness = Math.max(settings.farmCloseMinLineThicknessPx, (spec.thickness ?? 1) * scale);
    }
  }

  if (spec.kind === 'squares') {
    tileSize = Math.max(settings.minTileStepPx, Math.round((spec.tile ?? 7) * scale));
    squareSize = Math.max(1, Math.round((tileSize * (spec.cell ?? 4)) / (spec.tile ?? 7)));
    thickness = 0;
  } else if (spec.kind === 'checker') {
    cellSize = Math.max(2, Math.round((spec.cell ?? 4) * scale));
    tileSize = cellSize * 2;
    thickness = 0;
  } else if (spec.kind === 'dashes') {
    tileSize = Math.max(settings.minTileStepPx, Math.round((spec.tile ?? 7) * scale));
    thickness = Math.max(settings.minLineThicknessPx, (spec.thickness ?? 1) * scale);
    dashLength = Math.max(2, Math.round(tileSize * 0.57));
  }

  return {
    kind: spec.kind,
    tileSize,
    thickness: Math.round(thickness * 100) / 100,
    dotRadius: Math.round(dotRadius * 100) / 100,
    color,
    squareSize,
    cellSize,
    dashLength,
  };
}

function buildPatternTile(p: ResolvedPattern): HTMLCanvasElement {
  const size = p.tileSize;
  const canvas = createTileCanvas(size);
  const c = canvas.getContext('2d');
  if (!c) return canvas;
  c.clearRect(0, 0, size, size);
  c.strokeStyle = p.color;
  c.fillStyle = p.color;
  c.lineWidth = Math.max(0.6, p.thickness);
  c.lineCap = 'butt';
  c.lineJoin = 'miter';

  switch (p.kind) {
    case 'hlines': {
      const y = size / 2;
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(size, y);
      c.stroke();
      break;
    }
    case 'vlines': {
      const x = size / 2;
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, size);
      c.stroke();
      break;
    }
    case 'grid': {
      const m = size / 2;
      c.beginPath();
      c.moveTo(0, m);
      c.lineTo(size, m);
      c.moveTo(m, 0);
      c.lineTo(m, size);
      c.stroke();
      break;
    }
    case 'diag': {
      // 45-degree lines: x + y = k * size (seamless across tile edges).
      c.beginPath();
      for (let k = -1; k <= 2; k++) {
        const offset = k * size;
        c.moveTo(-size, offset + size);
        c.lineTo(2 * size, offset - 2 * size);
      }
      c.stroke();
      break;
    }
    case 'diagGrid': {
      c.beginPath();
      for (let k = -1; k <= 2; k++) {
        const offset = k * size;
        c.moveTo(-size, offset + size);
        c.lineTo(2 * size, offset - 2 * size);
      }
      for (let k = -2; k <= 2; k++) {
        const offset = k * size;
        c.moveTo(-size, -size + offset);
        c.lineTo(2 * size, 2 * size + offset);
      }
      c.stroke();
      break;
    }
    case 'dots': {
      c.beginPath();
      c.arc(size / 2, size / 2, Math.min(p.dotRadius, size / 2 - 0.05), 0, Math.PI * 2);
      c.fill();
      break;
    }
    case 'squares': {
      c.fillRect(0, 0, p.squareSize, p.squareSize);
      break;
    }
    case 'checker': {
      const cell = p.cellSize;
      c.fillRect(0, 0, cell, cell);
      c.fillRect(cell, cell, cell, cell);
      break;
    }
    case 'dashes': {
      const y = size / 2;
      const x0 = Math.max(0, (size - p.dashLength) / 2);
      c.beginPath();
      c.moveTo(x0, y);
      c.lineTo(x0 + p.dashLength, y);
      c.stroke();
      break;
    }
  }
  return canvas;
}

const patternTileCache = new Map<string, HTMLCanvasElement>();
const patternObjectCache = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasPattern>>();

function patternCacheKey(family: BuildingFamily, p: ResolvedPattern): string {
  return `${family}|${p.kind}|${p.tileSize}|${p.thickness}|${p.dotRadius}|${p.squareSize}|${p.cellSize}|${p.dashLength}|${p.color}`;
}

function getPattern(
  ctx: CanvasRenderingContext2D,
  family: BuildingFamily,
  lod: BuildingLod,
  scale: number
): CanvasPattern | null {
  const resolved = resolvePattern(family, lod, scale);
  const key = patternCacheKey(family, resolved);
  let ctxCache = patternObjectCache.get(ctx);
  if (!ctxCache) {
    ctxCache = new Map();
    patternObjectCache.set(ctx, ctxCache);
  }
  const existing = ctxCache.get(key);
  if (existing) return existing;

  let tile = patternTileCache.get(key);
  if (!tile) {
    tile = buildPatternTile(resolved);
    patternTileCache.set(key, tile);
    if (patternTileCache.size > 400) {
      const firstKey = patternTileCache.keys().next().value;
      if (firstKey !== undefined) patternTileCache.delete(firstKey);
    }
  }
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return null;
  ctxCache.set(key, pattern);
  if (ctxCache.size > 400) {
    const firstKey = ctxCache.keys().next().value;
    if (firstKey !== undefined) ctxCache.delete(firstKey);
  }
  return pattern;
}

// ---------------------------------------------------------------------------
// Icons (grid -8..8, white stroke 1.5, round caps/joins)
// ---------------------------------------------------------------------------

const ICON_SVG_PATHS: Record<Exclude<BuildingFamily, 'wood' | 'log'>, string> = {
  farm:
    'M0 8V-8 M0 4L-3.5 1 M0 4L3.5 1 M0 0L-3.5 -3 M0 0L3.5 -3 M0 -4L-3.5 -7 M0 -4L3.5 -7',
  water: 'M0 -8C5 -1 6 2 6 3.5A6 6 0 0 1 -6 3.5C-6 2 -5 -1 0 -8Z',
  mine: 'M-6 7L4 -3 M-3 -7Q5 -7 8 1 M6 7L-4 -3 M3 -7Q-5 -7 -8 1',
  power: 'M2 -8L-5 1L-1 1L-3 8L5 -2L1 -2Z',
  factory: 'M-7 7V0L-2 -3V0L3 -3V0L7 -3V7Z M4 -3V-8H7V-3',
  home: 'M-7 1L0 -6L7 1 M-5 -1V7H5V-1 M-1.5 7V3H1.5V7',
  ruin: 'M-7 7V-2L-4 -4V0H0V-6L3 -3V-1L7 -3V7Z',
};

const ICON_SVG_LOG_BODY = 'M-8 -4H2V4H-8Z M2 -1H5.5L8 2V4H2';

function addIconCircle(path: Path2D, cx: number, cy: number, r: number): void {
  path.moveTo(cx + r, cy);
  path.arc(cx, cy, r, 0, Math.PI * 2);
}

function buildIconPaths(): Record<BuildingFamily, Path2D> {
  const wood = new Path2D();
  addIconCircle(wood, -3.6, 3.5, 3);
  addIconCircle(wood, 3.6, 3.5, 3);
  addIconCircle(wood, 0, -2.6, 3);

  const log = new Path2D(ICON_SVG_LOG_BODY);
  addIconCircle(log, -4.5, 6, 1.6);
  addIconCircle(log, 4.5, 6, 1.6);

  return {
    farm: new Path2D(ICON_SVG_PATHS.farm),
    wood,
    mine: new Path2D(ICON_SVG_PATHS.mine),
    water: new Path2D(ICON_SVG_PATHS.water),
    power: new Path2D(ICON_SVG_PATHS.power),
    factory: new Path2D(ICON_SVG_PATHS.factory),
    home: new Path2D(ICON_SVG_PATHS.home),
    log,
    ruin: new Path2D(ICON_SVG_PATHS.ruin),
  };
}

let iconPaths: Record<BuildingFamily, Path2D> | null = null;

export function drawBuildingFamilyIcon(
  ctx: CanvasRenderingContext2D,
  family: BuildingFamily,
  cx: number,
  cy: number,
  sizePx: number
): void {
  if (!iconPaths) iconPaths = buildIconPaths();
  const path = iconPaths[family];
  const k = sizePx / 16;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(k, k);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(path);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Main overlay fill pass
// ---------------------------------------------------------------------------

export function drawBuildingLayerFills(
  ctx: CanvasRenderingContext2D,
  params: BuildingLayerDrawParams
): void {
  const { layouts, visible, shifts, visMinWx, visMaxWx, cam, dpr, canvasWidth, canvasHeight, selectedHex } =
    params;
  if (layouts.size === 0) return;

  const z = cam.z;
  const hexScreenWidth = HEX_SIZE * SQRT3_BUILDING * z;
  const scale = hexScreenWidth / BUILDING_LAYER_SETTINGS.referenceHexWidthPx;
  const lod = getBuildingLod(hexScreenWidth);
  const screenPadding = HEX_SIZE * z + 40;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  for (const [key, layout] of layouts) {
    if (!visible.has(key)) continue;
    const comma = key.indexOf(',');
    if (comma < 0) continue;
    const tx = Number(key.slice(0, comma));
    const ty = Number(key.slice(comma + 1));
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue;
    const isSelected = selectedHex !== null && selectedHex[0] === tx && selectedHex[1] === ty;
    const [baseCx, cyWorld] = hexCenter(tx, ty);
    const paths = getLayoutPaths(layout);
    const showBorders = lod !== 'far' || isSelected;
    const showRings = layout.overflowTier > 0 && lod !== 'far';

    // Precompute patterns once per hex for the families that own cells.
    const familyPatterns: Partial<Record<BuildingFamily, CanvasPattern | null>> = {};
    for (const fam of layout.families) {
      const famPath = paths.familyPaths[fam.family];
      if (!famPath) continue;
      familyPatterns[fam.family] = getPattern(ctx, fam.family, lod, scale);
    }

    for (const shiftX of shifts) {
      const wx = baseCx + shiftX;
      if (wx < visMinWx || wx > visMaxWx) continue;
      const sx = wx * z + cam.x;
      const sy = cyWorld * z + cam.y;
      if (
        sx < -screenPadding ||
        sx > canvasWidth + screenPadding ||
        sy < -screenPadding ||
        sy > canvasHeight + screenPadding
      ) {
        continue;
      }

      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(scale, scale);
      ctx.beginPath();
      ctx.clip(paths.site);

      // Empty cells fill.
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      ctx.fill(paths.empty);

      for (const fam of layout.families) {
        const famPath = paths.familyPaths[fam.family];
        if (!famPath) continue;
        ctx.fillStyle = BUILDING_FAMILY_META[fam.family].baseColor;
        ctx.fill(famPath);
        const pattern = familyPatterns[fam.family];
        if (pattern) {
          // Keep the hatch anchored to the screen grid, continuous across hexes.
          pattern.setTransform(
            new DOMMatrix([1 / scale, 0, 0, 1 / scale, -sx / scale, -sy / scale])
          );
          ctx.fillStyle = pattern;
          ctx.fill(famPath);
        }
      }

      if (showBorders) {
        ctx.strokeStyle = '#14181d';
        ctx.lineWidth = 1.2 / scale;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke(paths.boundaries);
      }

      if (showRings) {
        ctx.strokeStyle = 'rgba(15,18,22,0.85)';
        ctx.lineWidth = 1.2 / scale;
        for (const ring of paths.overflowRings) {
          ctx.stroke(ring);
        }
      }

      ctx.restore();

      // Site contour (not clipped).
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(scale, scale);
      ctx.strokeStyle = 'rgba(15,18,22,0.85)';
      ctx.lineWidth = (lod === 'far' ? 0.9 : 1.2) / scale;
      ctx.lineJoin = 'round';
      ctx.stroke(paths.site);
      ctx.restore();
    }
  }

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Labels / badges / selection pass
// ---------------------------------------------------------------------------

function tracePointyHex(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number
): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const x = cx + radius * HEX_COS[i];
    const y = cy + radius * HEX_SIN[i];
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function measureOverallBadge(
  ctx: CanvasRenderingContext2D,
  text: string
): { w: number; h: number } {
  ctx.save();
  ctx.font = LABEL_FONT;
  const tw = ctx.measureText(text).width;
  ctx.restore();
  return { w: Math.max(22, Math.ceil(tw) + 14), h: 20 };
}

function drawOverallBadge(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  w: number,
  h: number
): void {
  ctx.save();
  const x = Math.round(cx - w / 2);
  const y = Math.round(cy - h / 2);
  ctx.fillStyle = '#14181d';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#c9ccd1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5);
  ctx.fillStyle = '#ffffff';
  ctx.font = LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
  ctx.restore();
}

function pointyHexHalfWidthAt(radius: number, absY: number): number {
  const apothem = (radius * SQRT3_BUILDING) / 2;
  if (absY <= radius / 2) return apothem;
  if (absY >= radius) return 0;
  return (apothem * (radius - absY)) / (radius / 2);
}

interface BadgeItem {
  family: BuildingFamily;
  count: number;
  w: number;
  h: number;
  x: number;
  y: number;
}

function clampBadgeInsideSite(
  item: BadgeItem,
  sx: number,
  sy: number,
  siteRadius: number
): void {
  const R = siteRadius;
  const maxAbsY = Math.max(0, R - item.h / 2);
  let ry = item.y - sy;
  ry = Math.max(-maxAbsY, Math.min(maxAbsY, ry));
  const yExtreme = Math.abs(ry) + item.h / 2;
  const halfWidth = pointyHexHalfWidthAt(R, Math.min(R, yExtreme));
  const maxAbsX = Math.max(0, halfWidth - item.w / 2);
  let rx = item.x - sx;
  rx = Math.max(-maxAbsX, Math.min(maxAbsX, rx));
  item.x = sx + rx;
  item.y = sy + ry;
}

function resolveBadgeOverlaps(
  items: BadgeItem[],
  sx: number,
  sy: number,
  siteRadius: number
): void {
  for (const item of items) clampBadgeInsideSite(item, sx, sy, siteRadius);
  for (let iter = 0; iter < 160; iter++) {
    let moved = false;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const overlapX = (a.w + b.w) / 2 - Math.abs(dx);
        const overlapY = (a.h + b.h) / 2 - Math.abs(dy);
        if (overlapX <= 0.01 || overlapY <= 0.01) continue;
        moved = true;
        if (overlapX < overlapY) {
          if (Math.abs(dx) < 0.001) dx = i < j ? -0.01 : 0.01;
          const dir = dx < 0 ? -1 : 1;
          const push = overlapX / 2 + 0.05;
          a.x -= push * dir;
          b.x += push * dir;
        } else {
          if (Math.abs(dy) < 0.001) dy = i < j ? -0.01 : 0.01;
          const dir = dy < 0 ? -1 : 1;
          const push = overlapY / 2 + 0.05;
          a.y -= push * dir;
          b.y += push * dir;
        }
        clampBadgeInsideSite(a, sx, sy, siteRadius);
        clampBadgeInsideSite(b, sx, sy, siteRadius);
      }
    }
    if (!moved) break;
  }
}

function drawTypeBadge(ctx: CanvasRenderingContext2D, item: BadgeItem): void {
  const x = item.x - item.w / 2;
  const y = item.y - item.h / 2;
  ctx.fillStyle = '#14181d';
  ctx.fillRect(x, y, item.w, item.h);
  ctx.strokeStyle = '#d0d4d9';
  ctx.lineWidth = 0.8;
  ctx.strokeRect(x + 0.4, y + 0.4, item.w - 0.8, item.h - 0.8);
  drawBuildingFamilyIcon(ctx, item.family, item.x, item.y - 5.5, 13);
  ctx.fillStyle = '#ffffff';
  ctx.font = NUMBER_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(Math.round(item.count)), item.x, item.y + 7.5);
}

function drawSelectedCard(
  ctx: CanvasRenderingContext2D,
  layout: HexBuildingLayout,
  sx: number,
  sy: number,
  hexApothem: number,
  canvasW: number,
  canvasH: number
): void {
  const rows = layout.families.slice(0, 5);
  const totalText = String(Math.round(layout.total));
  const headerH = 22;
  const rowH = 18;
  const iconSize = 13;
  const padX = 8;

  ctx.save();
  ctx.font = LABEL_FONT;
  const totalW = ctx.measureText(totalText).width;
  ctx.font = NUMBER_FONT;
  let maxRowTextW = 0;
  for (const row of rows) {
    maxRowTextW = Math.max(maxRowTextW, ctx.measureText(String(Math.round(row.count))).width);
  }
  const rowW = padX + iconSize + 4 + maxRowTextW + padX;
  const cardW = Math.max(totalW + padX * 2, rowW, 40);
  const cardH = headerH + rows.length * rowH + 5;

  let left = sx + hexApothem + 6;
  if (left + cardW > canvasW - 4) {
    left = sx - hexApothem - 6 - cardW;
  }
  left = Math.max(4, Math.min(canvasW - cardW - 4, left));
  let top = sy - cardH / 2;
  top = Math.max(4, Math.min(canvasH - cardH - 4, top));

  ctx.fillStyle = '#14181d';
  ctx.fillRect(left, top, cardW, cardH);
  ctx.strokeStyle = '#c9ccd1';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(left + 0.6, top + 0.6, cardW - 1.2, cardH - 1.2);

  ctx.fillStyle = '#ffffff';
  ctx.font = LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(totalText, left + cardW / 2, top + headerH / 2 + 0.5);

  ctx.strokeStyle = 'rgba(201,204,209,0.28)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(left + 5, top + headerH);
  ctx.lineTo(left + cardW - 5, top + headerH);
  ctx.stroke();

  rows.forEach((row, idx) => {
    const rowCenterY = top + headerH + idx * rowH + rowH / 2;
    drawBuildingFamilyIcon(ctx, row.family, left + padX + iconSize / 2, rowCenterY, iconSize);
    ctx.fillStyle = '#ffffff';
    ctx.font = NUMBER_FONT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.round(row.count)), left + padX + iconSize + 4, rowCenterY + 0.5);
  });
  ctx.restore();
}

function drawSelectedTypeBadges(
  ctx: CanvasRenderingContext2D,
  layout: HexBuildingLayout,
  sx: number,
  sy: number,
  scale: number,
  lod: BuildingLod
): void {
  const families = lod === 'medium' ? layout.families.slice(0, 3) : layout.families;
  if (families.length === 0) return;
  const siteRadius = SITE_LOCAL_RADIUS * scale;

  const items: BadgeItem[] = families.map((fam) => {
    let centroidX = 0;
    let centroidY = 0;
    for (const id of fam.cellIds) {
      const cell = MICRO_HEX_CELLS_BY_ID[id];
      centroidX += cell.cx;
      centroidY += cell.cy;
    }
    const n = Math.max(1, fam.cellIds.length);
    centroidX /= n;
    centroidY /= n;
    let bestCell = MICRO_HEX_CELLS_BY_ID[fam.cellIds[0] ?? 18];
    let bestDist = Infinity;
    for (const id of fam.cellIds) {
      const cell = MICRO_HEX_CELLS_BY_ID[id];
      const dx = cell.cx - centroidX;
      const dy = cell.cy - centroidY;
      const d = dx * dx + dy * dy;
      if (d < bestDist) {
        bestDist = d;
        bestCell = cell;
      }
    }
    const text = String(Math.round(fam.count));
    const w = Math.max(20, text.length * 6.4 + 10);
    const h = 28;
    return {
      family: fam.family,
      count: fam.count,
      w,
      h,
      x: sx + bestCell.cx * scale,
      y: sy + bestCell.cy * scale,
    };
  });

  resolveBadgeOverlaps(items, sx, sy, siteRadius);
  for (const item of items) drawTypeBadge(ctx, item);
}

export function drawBuildingLayerLabels(
  ctx: CanvasRenderingContext2D,
  params: BuildingLayerDrawParams
): void {
  const {
    layouts,
    visible,
    shifts,
    visMinWx,
    visMaxWx,
    cam,
    dpr,
    canvasWidth,
    canvasHeight,
    selectedHex,
    hoveredHex,
  } = params;

  const selectedKey = selectedHex ? hexKey(selectedHex[0], selectedHex[1]) : null;
  const hoverKey = hoveredHex ? hexKey(hoveredHex[0], hoveredHex[1]) : null;
  if (!selectedKey && !hoverKey) return;

  const z = cam.z;
  const hexR = HEX_SIZE * z;
  const hexScreenWidth = HEX_SIZE * SQRT3_BUILDING * z;
  const scale = hexScreenWidth / BUILDING_LAYER_SETTINGS.referenceHexWidthPx;
  const lod = getBuildingLod(hexScreenWidth);
  const hexApothem = (SQRT3_BUILDING / 2) * HEX_SIZE * z;
  const outlineR = Math.max(2, hexR - 1.2);

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineJoin = 'round';

  const drawHexCopy = (
    hex: [number, number],
    kind: 'hover' | 'selected'
  ): void => {
    const key = hexKey(hex[0], hex[1]);
    const layout = visible.has(key) ? layouts.get(key) : undefined;
    const [baseCx, cyWorld] = hexCenter(hex[0], hex[1]);

    for (const shiftX of shifts) {
      const wx = baseCx + shiftX;
      if (wx < visMinWx - HEX_SIZE * 2 || wx > visMaxWx + HEX_SIZE * 2) continue;
      const sx = wx * z + cam.x;
      const sy = cyWorld * z + cam.y;
      if (
        sx < -hexR * 3 ||
        sx > canvasWidth + hexR * 3 ||
        sy < -hexR * 3 ||
        sy > canvasHeight + hexR * 3
      ) {
        continue;
      }

      if (kind === 'hover') {
        ctx.save();
        tracePointyHex(ctx, sx, sy, outlineR);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.save();
        tracePointyHex(ctx, sx, sy, outlineR);
        ctx.strokeStyle = '#f5d76e';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      }

      if (!layout || layout.total <= 0) continue;

      if (kind === 'selected' && lod !== 'far') {
        drawSelectedTypeBadges(ctx, layout, sx, sy, scale, lod);
      }

      if (kind === 'selected' && lod === 'far') {
        drawSelectedCard(ctx, layout, sx, sy, hexApothem, canvasWidth, canvasHeight);
        continue;
      }

      const totalText = String(Math.round(layout.total));
      const { w, h } = measureOverallBadge(ctx, totalText);
      let bx: number;
      let by: number;
      if (lod === 'far') {
        bx = sx + hexApothem + 6 + w / 2;
        if (bx + w / 2 > canvasWidth - 4) {
          bx = sx - hexApothem - 6 - w / 2;
        }
        by = sy;
      } else {
        bx = sx;
        by = sy + hexR + 5 + h / 2;
      }
      bx = Math.max(w / 2 + 2, Math.min(canvasWidth - w / 2 - 2, bx));
      by = Math.max(h / 2 + 2, Math.min(canvasHeight - h / 2 - 2, by));
      drawOverallBadge(ctx, totalText, bx, by, w, h);
    }
  };

  if (hoverKey && hoverKey !== selectedKey && hoveredHex) {
    drawHexCopy(hoveredHex, 'hover');
  }
  if (selectedHex) {
    drawHexCopy(selectedHex, 'selected');
  }

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Cache helper used by HexMapCanvas
// ---------------------------------------------------------------------------

export interface LayoutCacheEntry {
  signature: string;
  layout: HexBuildingLayout;
}
