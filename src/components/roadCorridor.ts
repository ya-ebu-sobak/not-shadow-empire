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
  const parsedEdges = parseRoadEdges(roadEdges);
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
    segments.push({ x1: baseAx, y1: ay, x2: baseAx + dx, y2: by });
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

export function cutRoadCorridor(
  ctx: CanvasRenderingContext2D,
  geometry: RoadCorridorGeometry,
  wrapW: number,
  bounds: RoadCorridorBounds,
  halfWidth: number
): void {
  if (geometry.segments.length === 0 || wrapW <= 0 || halfWidth <= 0) return;

  const minX = bounds.minX - halfWidth;
  const maxX = bounds.maxX + halfWidth;
  const minY = bounds.minY - halfWidth;
  const maxY = bounds.maxY + halfWidth;

  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = halfWidth * 2;
  ctx.setLineDash([]);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();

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
      ctx.moveTo(segment.x1 + shiftX, segment.y1);
      ctx.lineTo(segment.x2 + shiftX, segment.y2);
    }
  }

  ctx.stroke();
  ctx.restore();
}
