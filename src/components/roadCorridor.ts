import { BUILDING_LAYER_SETTINGS, type HexBuildingLayout } from '../game/buildingFamilies';
import {
  HEX_SIZE,
  SQRT3,
  hexCenter,
  hexKey,
  wrapDeltaX,
  wrapWorldWidth,
} from '../game/hexMath';
import type { RoadTier } from '../game/types';
import {
  computeRoadPolylines,
  getRoadConnectionTierMasks,
  parseRoadEdges,
  ROAD_SITE_APOTHEM,
} from './roadLayerRenderer';

export interface RoadCorridorSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface RoadCorridorGeometry {
  segments: readonly RoadCorridorSegment[];
  signature: string;
}

export interface RoadCorridorBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export const EMPTY_ROAD_CORRIDOR: RoadCorridorGeometry = {
  segments: [],
  signature: '',
};

const LOCAL_TO_WORLD = (HEX_SIZE * SQRT3) / BUILDING_LAYER_SETTINGS.referenceHexWidthPx;
const ROAD_ENDPOINT_OFFSET = ROAD_SITE_APOTHEM * LOCAL_TO_WORLD;

function dirsFromMask(mask: number): number[] {
  const dirs: number[] = [];
  for (let dir = 0; dir < 6; dir++) {
    if (mask & (1 << dir)) dirs.push(dir);
  }
  return dirs;
}

export function computeRoadCorridorGeometry(
  roadEdges: Record<string, RoadTier> | undefined,
  width: number,
  height: number,
  layouts: ReadonlyMap<string, HexBuildingLayout>
): RoadCorridorGeometry {
  const parsedEdges = parseRoadEdges(roadEdges).sort(
    (a, b) => a.keyA.localeCompare(b.keyA) || a.keyB.localeCompare(b.keyB) || a.tier - b.tier
  );
  if (parsedEdges.length === 0) return EMPTY_ROAD_CORRIDOR;

  const wrapW = wrapWorldWidth(width);
  const segments: RoadCorridorSegment[] = [];
  const localSegments = new Map<string, RoadCorridorSegment[]>();
  const connected = new Set<string>();

  const getLocalSegments = (x: number, y: number): RoadCorridorSegment[] => {
    const key = hexKey(x, y);
    const cached = localSegments.get(key);
    if (cached) return cached;

    connected.add(key);
    const masks = getRoadConnectionTierMasks(roadEdges, x, y, width, height);
    const dirs = dirsFromMask(masks[0] | masks[1] | masks[2]);
    const layout = layouts.get(key);
    const [cx, cy] = hexCenter(x, y);
    const result: RoadCorridorSegment[] = [];
    const polylines = computeRoadPolylines(layout?.cellOwners, dirs);

    for (const polyline of polylines) {
      const points = polyline.points;
      const segmentCount = polyline.closed ? points.length : points.length - 1;
      for (let i = 0; i < segmentCount; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        result.push({
          x1: cx + a.x * LOCAL_TO_WORLD,
          y1: cy + a.y * LOCAL_TO_WORLD,
          x2: cx + b.x * LOCAL_TO_WORLD,
          y2: cy + b.y * LOCAL_TO_WORLD,
        });
      }
    }

    localSegments.set(key, result);
    return result;
  };

  for (const edge of parsedEdges) {
    const [baseAx, ay] = hexCenter(edge.ax, edge.ay);
    const [rawBx, by] = hexCenter(edge.bx, edge.by);
    const dx = wrapDeltaX(rawBx - baseAx, wrapW);

    const length = Math.hypot(dx, by - ay) || 1;
    const ux = dx / length;
    const uy = (by - ay) / length;
    segments.push({
      x1: baseAx + ux * ROAD_ENDPOINT_OFFSET,
      y1: ay + uy * ROAD_ENDPOINT_OFFSET,
      x2: baseAx + dx - ux * ROAD_ENDPOINT_OFFSET,
      y2: by - uy * ROAD_ENDPOINT_OFFSET,
    });
    segments.push(...getLocalSegments(edge.ax, edge.ay));
    segments.push(...getLocalSegments(edge.bx, edge.by));
  }

  const signatureParts = [`${width}x${height}`];
  for (const edge of parsedEdges) {
    signatureParts.push(`${edge.keyA}|${edge.keyB}|${edge.tier}`);
  }
  for (const key of Array.from(connected).sort()) {
    signatureParts.push(`${key}:${layouts.get(key)?.signature ?? ''}`);
  }

  return { segments, signature: signatureParts.join(';') };
}

export function getRoadSegmentsNearBounds(
  geometry: RoadCorridorGeometry,
  wrapW: number,
  bounds: RoadCorridorBounds,
  padding = 0
): RoadCorridorSegment[] {
  if (geometry.segments.length === 0 || wrapW <= 0) return [];

  const minX = bounds.minX - padding;
  const maxX = bounds.maxX + padding;
  const minY = bounds.minY - padding;
  const maxY = bounds.maxY + padding;
  const result: RoadCorridorSegment[] = [];

  for (const segment of geometry.segments) {
    const segmentMinX = Math.min(segment.x1, segment.x2);
    const segmentMaxX = Math.max(segment.x1, segment.x2);
    const segmentMinY = Math.min(segment.y1, segment.y2);
    const segmentMaxY = Math.max(segment.y1, segment.y2);
    if (segmentMaxY < minY || segmentMinY > maxY) continue;

    const kMin = Math.floor((minX - segmentMaxX) / wrapW) - 1;
    const kMax = Math.ceil((maxX - segmentMinX) / wrapW) + 1;
    for (let k = kMin; k <= kMax; k++) {
      const shiftX = k * wrapW;
      if (segmentMaxX + shiftX < minX || segmentMinX + shiftX > maxX) continue;
      result.push({
        x1: segment.x1 + shiftX,
        y1: segment.y1,
        x2: segment.x2 + shiftX,
        y2: segment.y2,
      });
    }
  }

  return result;
}

function distanceToSegmentSquared(
  x: number,
  y: number,
  segment: RoadCorridorSegment
): number {
  const dx = segment.x2 - segment.x1;
  const dy = segment.y2 - segment.y1;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq <= 1e-12) {
    const px = x - segment.x1;
    const py = y - segment.y1;
    return px * px + py * py;
  }
  const t = Math.max(
    0,
    Math.min(1, ((x - segment.x1) * dx + (y - segment.y1) * dy) / lengthSq)
  );
  const px = x - (segment.x1 + t * dx);
  const py = y - (segment.y1 + t * dy);
  return px * px + py * py;
}

export function circleIntersectsSegments(
  segments: readonly RoadCorridorSegment[],
  x: number,
  y: number,
  radius: number
): boolean {
  const radiusSq = radius * radius;
  return segments.some((segment) => distanceToSegmentSquared(x, y, segment) <= radiusSq);
}

function segmentIntersectsRect(
  segment: RoadCorridorSegment,
  left: number,
  top: number,
  right: number,
  bottom: number
): boolean {
  const dx = segment.x2 - segment.x1;
  const dy = segment.y2 - segment.y1;
  let t0 = 0;
  let t1 = 1;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  return (
    clip(-dx, segment.x1 - left) &&
    clip(dx, right - segment.x1) &&
    clip(-dy, segment.y1 - top) &&
    clip(dy, bottom - segment.y1)
  );
}

export function rectIntersectsSegments(
  segments: readonly RoadCorridorSegment[],
  x: number,
  y: number,
  w: number,
  h: number,
  padding = 0
): boolean {
  const left = Math.min(x, x + w) - padding;
  const right = Math.max(x, x + w) + padding;
  const top = Math.min(y, y + h) - padding;
  const bottom = Math.max(y, y + h) + padding;
  return segments.some((segment) => segmentIntersectsRect(segment, left, top, right, bottom));
}

export interface RoadDisplacement {
  x: number;
  y: number;
  clear: boolean;
}

function closestPointOnSegment(
  x: number,
  y: number,
  segment: RoadCorridorSegment
): { x: number; y: number } {
  const dx = segment.x2 - segment.x1;
  const dy = segment.y2 - segment.y1;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq <= 1e-12) return { x: segment.x1, y: segment.y1 };
  const t = Math.max(
    0,
    Math.min(1, ((x - segment.x1) * dx + (y - segment.y1) * dy) / lengthSq)
  );
  return { x: segment.x1 + t * dx, y: segment.y1 + t * dy };
}

function segmentsForDisplacement(
  geometry: RoadCorridorGeometry,
  wrapW: number,
  x: number,
  y: number,
  extent: number
): readonly RoadCorridorSegment[] {
  return getRoadSegmentsNearBounds(
    geometry,
    wrapW,
    { minX: x - extent, maxX: x + extent, minY: y - extent, maxY: y + extent }
  );
}

export function circleIntersectsRoadCorridor(
  geometry: RoadCorridorGeometry,
  wrapW: number,
  x: number,
  y: number,
  objectRadius: number,
  roadPadding: number
): boolean {
  const radius = objectRadius + roadPadding;
  const segments = segmentsForDisplacement(geometry, wrapW, x, y, radius + 1);
  return circleIntersectsSegments(segments, x, y, radius);
}

export function rectIntersectsRoadCorridor(
  geometry: RoadCorridorGeometry,
  wrapW: number,
  x: number,
  y: number,
  w: number,
  h: number,
  roadPadding: number
): boolean {
  const extent = Math.hypot(w, h) * 0.5 + roadPadding + 1;
  const segments = segmentsForDisplacement(geometry, wrapW, x + w * 0.5, y + h * 0.5, extent);
  return rectIntersectsSegments(segments, x, y, w, h, roadPadding);
}

export function displaceCircleFromRoadCorridor(
  geometry: RoadCorridorGeometry,
  wrapW: number,
  x: number,
  y: number,
  objectRadius: number,
  roadPadding: number,
  maxDistance: number,
  sideHint = 0
): RoadDisplacement {
  const radius = objectRadius + roadPadding;
  const segments = segmentsForDisplacement(
    geometry,
    wrapW,
    x,
    y,
    maxDistance + radius + 1
  );
  if (segments.length === 0) return { x, y, clear: true };

  let cx = x;
  let cy = y;
  for (let iteration = 0; iteration < 6; iteration++) {
    let moved = false;
    for (const segment of segments) {
      const closest = closestPointOnSegment(cx, cy, segment);
      const dx = cx - closest.x;
      const dy = cy - closest.y;
      const distance = Math.hypot(dx, dy);
      if (distance >= radius) continue;

      let nx: number;
      let ny: number;
      if (distance > 1e-6) {
        nx = dx / distance;
        ny = dy / distance;
      } else {
        const sx = segment.x2 - segment.x1;
        const sy = segment.y2 - segment.y1;
        const length = Math.hypot(sx, sy) || 1;
        const side = sideHint % 2 === 0 ? 1 : -1;
        nx = (-sy / length) * side;
        ny = (sx / length) * side;
      }

      const push = radius - distance + 0.02;
      cx += nx * push;
      cy += ny * push;
      moved = true;
      if (Math.hypot(cx - x, cy - y) > maxDistance) return { x: cx, y: cy, clear: false };
    }
    if (!moved) return { x: cx, y: cy, clear: true };
  }

  return { x: cx, y: cy, clear: !circleIntersectsSegments(segments, cx, cy, radius) };
}

export function displaceRectFromRoadCorridor(
  geometry: RoadCorridorGeometry,
  wrapW: number,
  x: number,
  y: number,
  w: number,
  h: number,
  roadPadding: number,
  maxDistance: number,
  sideHint = 0
): RoadDisplacement {
  const extent = maxDistance + Math.hypot(w, h) * 0.5 + roadPadding + 1;
  const segments = segmentsForDisplacement(geometry, wrapW, x + w * 0.5, y + h * 0.5, extent);
  if (segments.length === 0) return { x, y, clear: true };

  let rx = x;
  let ry = y;
  for (let iteration = 0; iteration < 6; iteration++) {
    let moved = false;
    for (const segment of segments) {
      if (!rectIntersectsSegments([segment], rx, ry, w, h, roadPadding)) continue;

      const centerX = rx + w * 0.5;
      const centerY = ry + h * 0.5;
      const closest = closestPointOnSegment(centerX, centerY, segment);
      const sx = segment.x2 - segment.x1;
      const sy = segment.y2 - segment.y1;
      const length = Math.hypot(sx, sy) || 1;
      let nx = -sy / length;
      let ny = sx / length;
      const signedDistance = (centerX - closest.x) * nx + (centerY - closest.y) * ny;
      const side =
        Math.abs(signedDistance) > 1e-6
          ? Math.sign(signedDistance)
          : sideHint % 2 === 0
            ? 1
            : -1;
      nx *= side;
      ny *= side;

      const projection = Math.abs(nx) * w * 0.5 + Math.abs(ny) * h * 0.5;
      const currentDistance = (centerX - closest.x) * nx + (centerY - closest.y) * ny;
      const push = Math.max(0.05, projection + roadPadding - currentDistance + 0.02);
      rx += nx * push;
      ry += ny * push;
      moved = true;
      if (Math.hypot(rx - x, ry - y) > maxDistance) return { x: rx, y: ry, clear: false };
    }
    if (!moved) return { x: rx, y: ry, clear: true };
  }

  return {
    x: rx,
    y: ry,
    clear: !rectIntersectsSegments(segments, rx, ry, w, h, roadPadding),
  };
}
