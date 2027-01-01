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

export function rectIntersectsRoadCorridor(
  geometry: RoadCorridorGeometry,
  wrapW: number,
  x: number,
  y: number,
  w: number,
  h: number,
  padding = 0
): boolean {
  const segments = getRoadSegmentsNearBounds(
    geometry,
    wrapW,
    { minX: x, maxX: x + w, minY: y, maxY: y + h },
    padding
  );
  return rectIntersectsSegments(segments, x, y, w, h, padding);
}
