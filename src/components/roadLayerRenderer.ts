import {
  BUILDING_LAYER_SETTINGS,
  MICRO_HEX_CELLS,
  MICRO_HEX_CELLS_BY_ID,
  MICRO_HEX_RADIUS,
  type HexBuildingLayout,
} from '../game/buildingFamilies';
import {
  DIRS_ODD_R,
  EDGE_TO_DIR,
  getRoadEdgeTier,
  HEX_SIZE,
  hexCenter,
  hexKey,
  wrapDeltaX,
  wrapWorldWidth,
  wrapX,
} from '../game/hexMath';
import type { RoadTier } from '../game/types';

/**
 * Multiplier applied to an edge cost when the micro-hex types on either side
 * of that edge differ (empty cells and outer grid edges count as different).
 * Set to 1 to make road paths independent from building layout.
 */
export const ROAD_FOLLOW_BORDERS = 0.75;

const SQRT3 = Math.sqrt(3);
const ROAD_UNDERLAY_COLOR = '#14181d';
const ROAD_CORE_COLOR = '#dccf9f';
const ROAD_HIGHWAY_ASPHALT_COLOR = '#343a40';
const ROAD_HIGHWAY_MARKING_COLOR = '#d9dde0';
const ROAD_HIGHWAY_SMALL_COLOR = '#5f6871';
const ROAD_RAIL_SLEEPER_COLOR = '#7a6347';
const ROAD_RAIL_COLOR = '#cfd5da';
const ROAD_RAIL_SMALL_COLOR = '#d5dbe1';
const RAIL_GAUGE_HALF = 1.35;
const RAIL_SLEEPER_HALF_LENGTH = 2.25;
const RAIL_SLEEPER_SPACING = 6;
export const ROAD_SITE_APOTHEM =
  (BUILDING_LAYER_SETTINGS.referenceHexWidthPx / 2) * BUILDING_LAYER_SETTINGS.siteApothemRatio;
const ROAD_CORNER_RADIUS = 3.5;
const ROAD_DETAILED_MIN_HEX_WIDTH_PX = 60;

export interface RoadPoint {
  x: number;
  y: number;
}

export interface RoadPolyline {
  points: RoadPoint[];
  closed: boolean;
}

interface RoadGraphVertex {
  x: number;
  y: number;
  adj: number[];
}

interface RoadGraphEdge {
  a: number;
  b: number;
  mx: number;
  my: number;
  cellA: number;
  cellB: number;
}

interface RoadDirectionData {
  ux: number;
  uy: number;
  startVertex: number;
  finishVertex: number;
  endPoint: RoadPoint;
  allowed: Uint8Array;
  baseCost: Float64Array;
}

const OUTSIDE_TYPE = '\u0000outside';

function roundCoord(v: number): number {
  return Math.round(v * 100) / 100;
}

function pointKey(x: number, y: number): string {
  return `${roundCoord(x)},${roundCoord(y)}`;
}

function buildRoadGraph(): {
  vertices: RoadGraphVertex[];
  edges: RoadGraphEdge[];
  vertexMap: Map<string, number>;
} {
  const vertices: RoadGraphVertex[] = [];
  const edges: RoadGraphEdge[] = [];
  const vertexMap = new Map<string, number>();
  const edgeMap = new Map<string, number>();

  const getVertex = (x: number, y: number): number => {
    const key = pointKey(x, y);
    const existing = vertexMap.get(key);
    if (existing !== undefined) return existing;
    const id = vertices.length;
    vertices.push({ x, y, adj: [] });
    vertexMap.set(key, id);
    return id;
  };

  for (const cell of MICRO_HEX_CELLS) {
    for (let side = 0; side < 6; side++) {
      const a1 = (Math.PI / 180) * (60 * side);
      const a2 = (Math.PI / 180) * (60 * (side + 1));
      const va = getVertex(
        cell.cx + MICRO_HEX_RADIUS * Math.cos(a1),
        cell.cy + MICRO_HEX_RADIUS * Math.sin(a1)
      );
      const vb = getVertex(
        cell.cx + MICRO_HEX_RADIUS * Math.cos(a2),
        cell.cy + MICRO_HEX_RADIUS * Math.sin(a2)
      );
      if (va === vb) continue;

      const edgeKey = va < vb ? `${va},${vb}` : `${vb},${va}`;
      const existing = edgeMap.get(edgeKey);
      if (existing !== undefined) {
        const edge = edges[existing];
        if (edge.cellA !== cell.id && edge.cellB === -1) {
          edge.cellB = cell.id;
        }
        continue;
      }

      const edgeId = edges.length;
      const pa = vertices[va];
      const pb = vertices[vb];
      edges.push({
        a: va,
        b: vb,
        mx: (pa.x + pb.x) / 2,
        my: (pa.y + pb.y) / 2,
        cellA: cell.id,
        cellB: -1,
      });
      edgeMap.set(edgeKey, edgeId);
      pa.adj.push(edgeId);
      pb.adj.push(edgeId);
    }
  }

  return { vertices, edges, vertexMap };
}

const ROAD_GRAPH = buildRoadGraph();
const ROAD_VERTICES = ROAD_GRAPH.vertices;
const ROAD_EDGES = ROAD_GRAPH.edges;
const CENTRAL_CELL = MICRO_HEX_CELLS_BY_ID[18];

const ROAD_RING_POINTS: RoadPoint[] = Array.from({ length: 6 }, (_, k) => {
  const a = (Math.PI / 180) * (60 * k);
  const key = pointKey(
    CENTRAL_CELL.cx + MICRO_HEX_RADIUS * Math.cos(a),
    CENTRAL_CELL.cy + MICRO_HEX_RADIUS * Math.sin(a)
  );
  const id = ROAD_GRAPH.vertexMap.get(key);
  if (id === undefined) {
    return {
      x: CENTRAL_CELL.cx + MICRO_HEX_RADIUS * Math.cos(a),
      y: CENTRAL_CELL.cy + MICRO_HEX_RADIUS * Math.sin(a),
    };
  }
  const v = ROAD_VERTICES[id];
  return { x: v.x, y: v.y };
});

const ROAD_DIRECTIONS: RoadDirectionData[] = Array.from({ length: 6 }, (_, k) => {
  const angle = (Math.PI / 180) * (60 * k);
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);

  const startKey = pointKey(MICRO_HEX_RADIUS * ux, MICRO_HEX_RADIUS * uy);
  const startVertex = ROAD_GRAPH.vertexMap.get(startKey) ?? 0;

  const endPoint: RoadPoint = {
    x: ROAD_SITE_APOTHEM * ux,
    y: ROAD_SITE_APOTHEM * uy,
  };

  let finishVertex = 0;
  let bestDist = Infinity;
  for (let i = 0; i < ROAD_VERTICES.length; i++) {
    const v = ROAD_VERTICES[i];
    const dx = v.x - endPoint.x;
    const dy = v.y - endPoint.y;
    const d = dx * dx + dy * dy;
    if (d < bestDist) {
      bestDist = d;
      finishVertex = i;
    }
  }

  const allowed = new Uint8Array(ROAD_EDGES.length);
  const baseCost = new Float64Array(ROAD_EDGES.length);
  for (let ei = 0; ei < ROAD_EDGES.length; ei++) {
    const edge = ROAD_EDGES[ei];
    if (edge.mx * ux + edge.my * uy <= 0) continue;
    const lateralDist = Math.abs(edge.mx * uy - edge.my * ux);
    allowed[ei] = 1;
    baseCost[ei] = MICRO_HEX_RADIUS * (1 + lateralDist / 4);
  }

  return { ux, uy, startVertex, finishVertex, endPoint, allowed, baseCost };
});

function simplifyCollinear(points: RoadPoint[]): RoadPoint[] {
  const out: RoadPoint[] = [];
  for (const point of points) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.x - point.x) < 1e-9 && Math.abs(prev.y - point.y) < 1e-9) {
      continue;
    }
    out.push({ x: point.x, y: point.y });
    while (out.length >= 3) {
      const a = out[out.length - 3];
      const b = out[out.length - 2];
      const c = out[out.length - 1];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
      if (Math.abs(cross) < 1e-7 && dot > 0) {
        out.splice(out.length - 2, 1);
      } else {
        break;
      }
    }
  }
  return out;
}

function shortestRoadPath(
  direction: RoadDirectionData,
  boundaryEdge: Uint8Array
): number[] | null {
  const vertexCount = ROAD_VERTICES.length;
  const dist = new Float64Array(vertexCount);
  dist.fill(Infinity);
  const prev = new Int32Array(vertexCount);
  prev.fill(-1);

  const heapV: number[] = [];
  const heapD: number[] = [];

  const heapPush = (vertex: number, d: number): void => {
    let i = heapV.length;
    heapV.push(vertex);
    heapD.push(d);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heapD[parent] <= heapD[i]) break;
      const tv = heapV[parent];
      const td = heapD[parent];
      heapV[parent] = heapV[i];
      heapD[parent] = heapD[i];
      heapV[i] = tv;
      heapD[i] = td;
      i = parent;
    }
  };

  const heapPop = (): [number, number] | null => {
    if (heapV.length === 0) return null;
    const topV = heapV[0];
    const topD = heapD[0];
    const lastV = heapV.pop() as number;
    const lastD = heapD.pop() as number;
    if (heapV.length > 0) {
      heapV[0] = lastV;
      heapD[0] = lastD;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < heapV.length && heapD[left] < heapD[smallest]) smallest = left;
        if (right < heapV.length && heapD[right] < heapD[smallest]) smallest = right;
        if (smallest === i) break;
        const tv = heapV[i];
        const td = heapD[i];
        heapV[i] = heapV[smallest];
        heapD[i] = heapD[smallest];
        heapV[smallest] = tv;
        heapD[smallest] = td;
        i = smallest;
      }
    }
    return [topV, topD];
  };

  const start = direction.startVertex;
  const goal = direction.finishVertex;
  dist[start] = 0;
  heapPush(start, 0);

  while (heapV.length > 0) {
    const top = heapPop();
    if (!top) break;
    const [v, d] = top;
    if (d > dist[v]) continue;
    if (v === goal) break;

    const adj = ROAD_VERTICES[v].adj;
    for (let i = 0; i < adj.length; i++) {
      const ei = adj[i];
      if (!direction.allowed[ei]) continue;
      const edge = ROAD_EDGES[ei];
      const to = edge.a === v ? edge.b : edge.a;
      const factor = boundaryEdge[ei] ? ROAD_FOLLOW_BORDERS : 1;
      const nd = d + direction.baseCost[ei] * factor;
      if (nd < dist[to]) {
        dist[to] = nd;
        prev[to] = v;
        heapPush(to, nd);
      }
    }
  }

  if (!Number.isFinite(dist[goal])) return null;
  const path: number[] = [];
  let cur = goal;
  let guard = 0;
  while (cur !== -1 && guard <= vertexCount) {
    path.push(cur);
    if (cur === start) break;
    cur = prev[cur];
    guard++;
  }
  if (path[path.length - 1] !== start) return null;
  path.reverse();
  return path;
}

/**
 * Builds all road polylines for one hex in local reference coordinates
 * (hex width = 124 px, center at 0,0). Returns an empty array when the hex has
 * no explicit connections.
 */
interface RoadObstacle {
  cx: number;
  cy: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  points: RoadPoint[];
}

function buildRoadObstacles(
  cellOwners: readonly (string | undefined)[] | undefined
): RoadObstacle[] {
  if (!cellOwners) return [];
  const radius = MICRO_HEX_RADIUS - 0.001;
  const obstacles: RoadObstacle[] = [];
  for (const cell of MICRO_HEX_CELLS_BY_ID) {
    const owner = cellOwners[cell.id];
    if (owner === undefined || owner === 'empty') continue;
    obstacles.push({
      cx: cell.cx,
      cy: cell.cy,
      minX: cell.cx - radius,
      maxX: cell.cx + radius,
      minY: cell.cy - radius,
      maxY: cell.cy + radius,
      points: Array.from({ length: 6 }, (_, side) => {
        const angle = (Math.PI / 180) * (60 * side);
        return {
          x: cell.cx + radius * Math.cos(angle),
          y: cell.cy + radius * Math.sin(angle),
        };
      }),
    });
  }
  return obstacles;
}

function segmentCrossesObstacle(a: RoadPoint, b: RoadPoint, obstacle: RoadObstacle): boolean {
  if (
    Math.max(a.x, b.x) < obstacle.minX ||
    Math.min(a.x, b.x) > obstacle.maxX ||
    Math.max(a.y, b.y) < obstacle.minY ||
    Math.min(a.y, b.y) > obstacle.maxY
  ) {
    return false;
  }

  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (let i = 0; i < obstacle.points.length; i++) {
    const p = obstacle.points[i];
    const q = obstacle.points[(i + 1) % obstacle.points.length];
    const ex = q.x - p.x;
    const ey = q.y - p.y;
    const centerValue = ex * (obstacle.cy - p.y) - ey * (obstacle.cx - p.x);
    const aValue = ex * (a.y - p.y) - ey * (a.x - p.x);
    const delta = ex * dy - ey * dx;
    const clipP = centerValue >= 0 ? -delta : delta;
    const clipQ = centerValue >= 0 ? aValue : -aValue;

    if (Math.abs(clipP) < 1e-12) {
      if (clipQ < 0) return false;
      continue;
    }
    const r = clipQ / clipP;
    if (clipP < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
  }
  return t1 - t0 > 1e-7;
}

function pointInObstacle(point: RoadPoint, obstacle: RoadObstacle): boolean {
  for (let i = 0; i < obstacle.points.length; i++) {
    const p = obstacle.points[i];
    const q = obstacle.points[(i + 1) % obstacle.points.length];
    const ex = q.x - p.x;
    const ey = q.y - p.y;
    const centerValue = ex * (obstacle.cy - p.y) - ey * (obstacle.cx - p.x);
    const value = ex * (point.y - p.y) - ey * (point.x - p.x);
    if (centerValue * value < -1e-7) return false;
  }
  return true;
}

function segmentIsClear(
  a: RoadPoint,
  b: RoadPoint,
  obstacles: readonly RoadObstacle[]
): boolean {
  return obstacles.every((obstacle) => !segmentCrossesObstacle(a, b, obstacle));
}

function smoothRoadPoints(
  points: readonly RoadPoint[],
  obstacles: readonly RoadObstacle[]
): RoadPoint[] {
  if (points.length < 3) return points.map((point) => ({ ...point }));
  if (obstacles.length === 0) {
    return [{ ...points[0] }, { ...points[points.length - 1] }];
  }
  const result: RoadPoint[] = [{ ...points[0] }];
  let anchor = 0;
  while (anchor < points.length - 1) {
    let next = anchor + 1;
    for (let candidate = points.length - 1; candidate > anchor + 1; candidate--) {
      if (segmentIsClear(points[anchor], points[candidate], obstacles)) {
        next = candidate;
        break;
      }
    }
    result.push({ ...points[next] });
    anchor = next;
  }
  return result;
}

export function computeRoadPolylines(
  cellOwners: readonly (string | undefined)[] | undefined,
  connectedDirs: readonly number[]
): RoadPolyline[] {
  if (connectedDirs.length === 0) return [];

  const dirs = Array.from(new Set(connectedDirs))
    .filter((dir) => dir >= 0 && dir < 6)
    .sort((a, b) => a - b);
  if (dirs.length === 0) return [];

  const hasMicroHexes = Boolean(
    cellOwners && cellOwners.some((owner) => owner !== undefined && owner !== 'empty')
  );
  if (!hasMicroHexes) {
    // No micro-hex layout in this hex: no interchange ring, just straight rays
    // from the hex center to each connected side midpoint.
    return dirs.map((dir) => {
      const end = ROAD_DIRECTIONS[dir].endPoint;
      return {
        points: [
          { x: 0, y: 0 },
          { x: end.x, y: end.y },
        ],
        closed: false,
      };
    });
  }

  const obstacles = buildRoadObstacles(cellOwners);
  const boundaryEdge = new Uint8Array(ROAD_EDGES.length);
  for (let ei = 0; ei < ROAD_EDGES.length; ei++) {
    const edge = ROAD_EDGES[ei];
    const typeA = cellOwners?.[edge.cellA] ?? 'empty';
    const typeB = edge.cellB < 0 ? OUTSIDE_TYPE : cellOwners?.[edge.cellB] ?? 'empty';
    boundaryEdge[ei] = typeA !== typeB ? 1 : 0;
  }

  const useCenterHub = !cellOwners?.[18] || cellOwners[18] === 'empty';
  const result: RoadPolyline[] = [];
  if (!useCenterHub) {
    result.push({
      points: ROAD_RING_POINTS.map((p) => ({ x: p.x, y: p.y })),
      closed: true,
    });
  }

  for (const dir of dirs) {
    const direction = ROAD_DIRECTIONS[dir];
    const vertexPath = shortestRoadPath(direction, boundaryEdge);
    if (!vertexPath) continue;
    const rawPoints: RoadPoint[] = vertexPath.map((id) => ({
      x: ROAD_VERTICES[id].x,
      y: ROAD_VERTICES[id].y,
    }));
    if (useCenterHub) rawPoints.unshift({ x: 0, y: 0 });
    const points = simplifyCollinear(rawPoints);
    const last = points[points.length - 1];
    const end = direction.endPoint;
    if (!last || Math.abs(last.x - end.x) > 1e-9 || Math.abs(last.y - end.y) > 1e-9) {
      points.push({ x: end.x, y: end.y });
    }
    const directionObstacles = obstacles.filter(
      (obstacle) => !pointInObstacle(direction.endPoint, obstacle)
    );
    result.push({ points: smoothRoadPoints(points, directionObstacles), closed: false });
  }

  return result;
}

function addRoundedClosedPath(
  path: Path2D,
  points: readonly RoadPoint[],
  radius: number
): void {
  const n = points.length;
  if (n < 3) return;
  const start = points[0];
  const end = points[n - 1];
  path.moveTo((start.x + end.x) / 2, (start.y + end.y) / 2);
  for (let i = 0; i < n; i++) {
    const prev = points[(i + n - 1) % n];
    const cur = points[i];
    const next = points[(i + 1) % n];
    const lenPrev = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const lenNext = Math.hypot(next.x - cur.x, next.y - cur.y);
    const r = Math.min(radius, lenPrev * 0.5, lenNext * 0.5);
    path.arcTo(cur.x, cur.y, next.x, next.y, r);
  }
  path.closePath();
}

function addRoundedOpenPath(
  path: Path2D,
  points: readonly RoadPoint[],
  radius: number
): void {
  const n = points.length;
  if (n < 2) return;
  path.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < n - 1; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    const next = points[i + 1];
    const lenPrev = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const lenNext = Math.hypot(next.x - cur.x, next.y - cur.y);
    const r = Math.min(radius, lenPrev * 0.5, lenNext * 0.5);
    path.arcTo(cur.x, cur.y, next.x, next.y, r);
  }
  path.lineTo(points[n - 1].x, points[n - 1].y);
}

function buildLocalRoadPath(polylines: readonly RoadPolyline[]): Path2D {
  const path = new Path2D();
  for (const polyline of polylines) {
    if (polyline.closed) {
      addRoundedClosedPath(path, polyline.points, ROAD_CORNER_RADIUS);
    } else {
      addRoundedOpenPath(path, polyline.points, ROAD_CORNER_RADIUS);
    }
  }
  return path;
}

function offsetPolyline(
  points: readonly RoadPoint[],
  closed: boolean,
  offset: number
): RoadPoint[] {
  const n = points.length;
  if (n < 2) return [];
  const segCount = closed ? n : n - 1;
  const normals: RoadPoint[] = [];
  for (let i = 0; i < segCount; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    normals.push({ x: -dy / len, y: dx / len });
  }

  const offsetVertex = (index: number, nPrev: RoadPoint, nNext: RoadPoint): RoadPoint => {
    const mx = nPrev.x + nNext.x;
    const my = nPrev.y + nNext.y;
    const denom = mx * nPrev.x + my * nPrev.y;
    if (Math.abs(denom) < 1e-6) {
      return {
        x: points[index].x + nPrev.x * offset,
        y: points[index].y + nPrev.y * offset,
      };
    }
    const k = offset / denom;
    return { x: points[index].x + mx * k, y: points[index].y + my * k };
  };

  const result: RoadPoint[] = [];
  if (closed) {
    for (let i = 0; i < n; i++) {
      result.push(
        offsetVertex(i, normals[(i - 1 + segCount) % segCount], normals[i])
      );
    }
    return result;
  }

  result.push({
    x: points[0].x + normals[0].x * offset,
    y: points[0].y + normals[0].y * offset,
  });
  for (let i = 1; i < n - 1; i++) {
    result.push(offsetVertex(i, normals[i - 1], normals[i]));
  }
  const lastNormal = normals[segCount - 1];
  result.push({
    x: points[n - 1].x + lastNormal.x * offset,
    y: points[n - 1].y + lastNormal.y * offset,
  });
  return result;
}

function addPolylineSleepers(path: Path2D, polyline: RoadPolyline): void {
  const points = polyline.points;
  const n = points.length;
  const segCount = polyline.closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    for (let d = RAIL_SLEEPER_SPACING * 0.5; d < len; d += RAIL_SLEEPER_SPACING) {
      const cx = a.x + ux * d;
      const cy = a.y + uy * d;
      path.moveTo(cx - nx * RAIL_SLEEPER_HALF_LENGTH, cy - ny * RAIL_SLEEPER_HALF_LENGTH);
      path.lineTo(cx + nx * RAIL_SLEEPER_HALF_LENGTH, cy + ny * RAIL_SLEEPER_HALF_LENGTH);
    }
  }
}

function buildLocalRailDetails(polylines: readonly RoadPolyline[]): {
  sleepers: Path2D;
  rails: Path2D;
} {
  const sleepers = new Path2D();
  const rails = new Path2D();
  for (const polyline of polylines) {
    addPolylineSleepers(sleepers, polyline);
    for (const side of [-1, 1]) {
      const offsetPoints = offsetPolyline(
        polyline.points,
        polyline.closed,
        side * RAIL_GAUGE_HALF
      );
      if (polyline.closed) {
        addRoundedClosedPath(rails, offsetPoints, ROAD_CORNER_RADIUS);
      } else {
        addRoundedOpenPath(rails, offsetPoints, ROAD_CORNER_RADIUS);
      }
    }
  }
  return { sleepers, rails };
}

function maskToDirs(mask: number): number[] {
  const dirs: number[] = [];
  for (let k = 0; k < 6; k++) {
    if (mask & (1 << k)) dirs.push(k);
  }
  return dirs;
}

export type RoadTierMasks = [number, number, number];

export function getRoadConnectionTierMasks(
  roadEdges: Record<string, RoadTier> | undefined,
  x: number,
  y: number,
  width: number,
  height: number
): RoadTierMasks {
  const masks: RoadTierMasks = [0, 0, 0];
  if (!roadEdges) return masks;
  const dirs = DIRS_ODD_R[y & 1];
  for (let k = 0; k < 6; k++) {
    const [dx, dy] = dirs[EDGE_TO_DIR[k]];
    const ny = y + dy;
    if (ny < 0 || ny >= height) continue;
    const nx = wrapX(x + dx, width);
    const tier = getRoadEdgeTier(roadEdges, x, y, nx, ny);
    if (tier > 0) {
      masks[tier - 1] |= 1 << k;
    }
  }
  return masks;
}

export function getRoadConnectionMask(
  roadEdges: Record<string, RoadTier> | undefined,
  x: number,
  y: number,
  width: number,
  height: number
): number {
  const masks = getRoadConnectionTierMasks(roadEdges, x, y, width, height);
  return masks[0] | masks[1] | masks[2];
}

interface RoadHexTierPaths {
  main: Path2D;
  sleepers?: Path2D;
  rails?: Path2D;
}

interface RoadHexCacheEntry {
  signature: string;
  tiers: Partial<Record<RoadTier, RoadHexTierPaths>>;
}

const roadHexCache = new Map<string, RoadHexCacheEntry>();

function buildRoadHexTierPaths(
  cellOwners: readonly (string | undefined)[] | undefined,
  tierMasks: RoadTierMasks
): Partial<Record<RoadTier, RoadHexTierPaths>> {
  const dirsByTier: Record<RoadTier, number[]> = {
    0: [],
    1: maskToDirs(tierMasks[0]),
    2: maskToDirs(tierMasks[1]),
    3: maskToDirs(tierMasks[2]),
  };
  let highestTier: RoadTier = 0;
  for (const tier of [3, 2, 1] as const) {
    if (dirsByTier[tier].length > 0) {
      highestTier = tier;
      break;
    }
  }
  if (highestTier === 0) return {};

  const hasMicroHexes = Boolean(
    cellOwners && cellOwners.some((owner) => owner !== undefined && owner !== 'empty')
  );
  const useCenterHub = hasMicroHexes && (!cellOwners?.[18] || cellOwners[18] === 'empty');
  if (useCenterHub) {
    dirsByTier[highestTier] = maskToDirs(tierMasks[0] | tierMasks[1] | tierMasks[2]);
    for (const tier of [1, 2, 3] as const) {
      if (tier !== highestTier) dirsByTier[tier] = [];
    }
  }

  const tiers: Partial<Record<RoadTier, RoadHexTierPaths>> = {};
  for (const tier of [1, 2, 3] as const) {
    const dirs = dirsByTier[tier];
    if (dirs.length === 0) continue;
    const polylines = computeRoadPolylines(cellOwners, dirs);
    // The central interchange ring is shared and belongs to the highest road tier in this hex.
    const tierPolylines =
      tier === highestTier ? polylines : polylines.filter((polyline) => !polyline.closed);
    const paths: RoadHexTierPaths = {
      main: buildLocalRoadPath(tierPolylines),
    };
    if (tier === 3) {
      const details = buildLocalRailDetails(tierPolylines);
      paths.sleepers = details.sleepers;
      paths.rails = details.rails;
    }
    tiers[tier] = paths;
  }
  return tiers;
}

function getCachedRoadHexPaths(
  hex: string,
  layout: HexBuildingLayout | undefined,
  tierMasks: RoadTierMasks
): Partial<Record<RoadTier, RoadHexTierPaths>> {
  const layoutSignature = layout ? layout.signature : '';
  const signature = `${layoutSignature}|${tierMasks[0]}|${tierMasks[1]}|${tierMasks[2]}`;
  const cached = roadHexCache.get(hex);
  if (cached && cached.signature === signature) {
    return cached.tiers;
  }
  const tiers = buildRoadHexTierPaths(layout?.cellOwners, tierMasks);
  roadHexCache.set(hex, { signature, tiers });
  return tiers;
}

export interface ParsedRoadEdge {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  keyA: string;
  keyB: string;
  tier: RoadTier;
}

export function parseRoadEdges(roadEdges: Record<string, RoadTier> | undefined): ParsedRoadEdge[] {
  if (!roadEdges) return [];
  const parsed: ParsedRoadEdge[] = [];
  for (const [edgeKey, tier] of Object.entries(roadEdges)) {
    if (tier <= 0) continue;
    const parts = edgeKey.split('|');
    if (parts.length !== 2) continue;
    const [aPart, bPart] = parts;
    const [ax, ay] = aPart.split(',').map(Number);
    const [bx, by] = bPart.split(',').map(Number);
    if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(bx) || !Number.isFinite(by)) {
      continue;
    }
    parsed.push({ ax, ay, bx, by, keyA: hexKey(ax, ay), keyB: hexKey(bx, by), tier });
  }
  return parsed;
}

function addStraightSleepers(
  path: Path2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  spacing: number,
  halfLength: number
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  for (let d = spacing * 0.5; d < len; d += spacing) {
    const cx = x1 + ux * d;
    const cy = y1 + uy * d;
    path.moveTo(cx - nx * halfLength, cy - ny * halfLength);
    path.lineTo(cx + nx * halfLength, cy + ny * halfLength);
  }
}

function addStraightRailLines(
  path: Path2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  offset: number
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return;
  const nx = (-dy / len) * offset;
  const ny = (dx / len) * offset;
  path.moveTo(x1 + nx, y1 + ny);
  path.lineTo(x2 + nx, y2 + ny);
  path.moveTo(x1 - nx, y1 - ny);
  path.lineTo(x2 - nx, y2 - ny);
}

function addScreenLine(path: Path2D, x1: number, y1: number, x2: number, y2: number): void {
  path.moveTo(x1, y1);
  path.lineTo(x2, y2);
}

export interface RoadLayerDrawParams {
  layouts: Map<string, HexBuildingLayout>;
  visible: Set<string>;
  shifts: number[];
  visMinWx: number;
  visMaxWx: number;
  cam: { x: number; y: number; z: number };
  dpr: number;
  canvasWidth: number;
  canvasHeight: number;
  width: number;
  height: number;
  roadEdges: Record<string, RoadTier> | undefined;
}

/**
 * Draws the complete road network in accumulated Path2D batches:
 * first every dark underlay, then tier-specific textures (dirt core,
 * asphalt + centre marking, sleepers + twin rails), so knots never show seams.
 */
export function drawRoadLayer(
  ctx: CanvasRenderingContext2D,
  params: RoadLayerDrawParams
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
    width,
    height,
    roadEdges,
  } = params;

  const parsedEdges = parseRoadEdges(roadEdges);
  if (parsedEdges.length === 0) return;

  const z = cam.z;
  const hexScreenWidth = HEX_SIZE * SQRT3 * z;
  const detailed = hexScreenWidth >= ROAD_DETAILED_MIN_HEX_WIDTH_PX;
  const useLocalRoads = detailed || layouts.size > 0;
  const scale = hexScreenWidth / BUILDING_LAYER_SETTINGS.referenceHexWidthPx;
  const wrapW = wrapWorldWidth(width);
  const underlayPath = new Path2D();
  const tierPaths: [Path2D, Path2D, Path2D] = [new Path2D(), new Path2D(), new Path2D()];
  const railSleepersPath = new Path2D();
  const railRailsPath = new Path2D();

  if (useLocalRoads) {
    const connectedHexes = new Set<string>();
    for (const edge of parsedEdges) {
      connectedHexes.add(edge.keyA);
      connectedHexes.add(edge.keyB);
    }

    const screenPadding = HEX_SIZE * z + 60;
    for (const hex of connectedHexes) {
      if (!visible.has(hex)) continue;
      const comma = hex.indexOf(',');
      if (comma < 0) continue;
      const tx = Number(hex.slice(0, comma));
      const ty = Number(hex.slice(comma + 1));
      if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue;

      const tierMasks = getRoadConnectionTierMasks(roadEdges, tx, ty, width, height);
      if ((tierMasks[0] | tierMasks[1] | tierMasks[2]) === 0) continue;
      const layout = layouts.get(hex);
      const tiers = getCachedRoadHexPaths(hex, layout, tierMasks);
      const [baseCx, cyWorld] = hexCenter(tx, ty);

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
        const matrix = new DOMMatrix([scale, 0, 0, scale, sx, sy]);
        for (const tier of [1, 2, 3] as const) {
          const tierData = tiers[tier];
          if (!tierData) continue;
          underlayPath.addPath(tierData.main, matrix);
          if (tier === 3 && detailed) {
            if (tierData.sleepers) railSleepersPath.addPath(tierData.sleepers, matrix);
            if (tierData.rails) railRailsPath.addPath(tierData.rails, matrix);
          } else {
            tierPaths[tier - 1].addPath(tierData.main, matrix);
          }
        }
      }
    }
  }

  const endpointOffset = useLocalRoads ? ROAD_SITE_APOTHEM * scale : 0;
  for (const edge of parsedEdges) {
    if (!visible.has(edge.keyA) && !visible.has(edge.keyB)) continue;
    const [baseAx, ayWorld] = hexCenter(edge.ax, edge.ay);
    const [rawBx, byWorld] = hexCenter(edge.bx, edge.by);
    const dx = wrapDeltaX(rawBx - baseAx, wrapW);

    for (const shiftX of shifts) {
      const cx = baseAx + shiftX;
      const ex = cx + dx;
      if (Math.max(cx, ex) < visMinWx || Math.min(cx, ex) > visMaxWx) continue;
      const sx1 = cx * z + cam.x;
      const sy1 = ayWorld * z + cam.y;
      const sx2 = ex * z + cam.x;
      const sy2 = byWorld * z + cam.y;
      if (
        Math.max(sx1, sx2) < -40 ||
        Math.min(sx1, sx2) > canvasWidth + 40 ||
        Math.max(sy1, sy2) < -40 ||
        Math.min(sy1, sy2) > canvasHeight + 40
      ) {
        continue;
      }

      let x1 = sx1;
      let y1 = sy1;
      let x2 = sx2;
      let y2 = sy2;
      if (endpointOffset > 0) {
        const len = Math.hypot(sx2 - sx1, sy2 - sy1) || 1;
        const ux = (sx2 - sx1) / len;
        const uy = (sy2 - sy1) / len;
        x1 = sx1 + ux * endpointOffset;
        y1 = sy1 + uy * endpointOffset;
        x2 = sx2 - ux * endpointOffset;
        y2 = sy2 - uy * endpointOffset;
      }

      addScreenLine(underlayPath, x1, y1, x2, y2);
      if (detailed && edge.tier === 3) {
        addStraightSleepers(
          railSleepersPath,
          x1,
          y1,
          x2,
          y2,
          RAIL_SLEEPER_SPACING * scale,
          RAIL_SLEEPER_HALF_LENGTH * scale
        );
        addStraightRailLines(railRailsPath, x1, y1, x2, y2, RAIL_GAUGE_HALF * scale);
      } else {
        addScreenLine(tierPaths[edge.tier - 1], x1, y1, x2, y2);
      }
    }
  }

  const underlayWidth = detailed ? Math.max(4.5 * scale, 3) : 3;
  const coreWidth = detailed ? Math.max(2 * scale, 1.2) : 1.2;
  const highwayWidth = Math.max(3.3 * scale, 2);
  const highwayMarkingWidth = Math.max(0.8 * scale, 0.55);
  const highwayDash = Math.max(8 * scale, 4);
  const highwayGap = Math.max(6 * scale, 3);
  const railSleeperWidth = Math.max(1.3 * scale, 0.75);
  const railWidth = Math.max(1.05 * scale, 0.75);

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // All underlays first so seams between adjacent hexes and tiers stay clean.
  ctx.strokeStyle = ROAD_UNDERLAY_COLOR;
  ctx.lineWidth = underlayWidth;
  ctx.stroke(underlayPath);

  if (!detailed) {
    // Dirt road: unchanged warm core.
    ctx.strokeStyle = ROAD_CORE_COLOR;
    ctx.lineWidth = coreWidth;
    ctx.stroke(tierPaths[0]);
    // Highway: dark asphalt tone at low zoom.
    ctx.strokeStyle = ROAD_HIGHWAY_SMALL_COLOR;
    ctx.stroke(tierPaths[1]);
    // Railway: dashed rail symbol.
    ctx.save();
    ctx.strokeStyle = ROAD_RAIL_SMALL_COLOR;
    ctx.lineWidth = coreWidth;
    ctx.setLineDash([2.5, 2]);
    ctx.lineCap = 'butt';
    ctx.stroke(tierPaths[2]);
    ctx.restore();
  } else {
    // Dirt road: unchanged warm core.
    ctx.strokeStyle = ROAD_CORE_COLOR;
    ctx.lineWidth = coreWidth;
    ctx.stroke(tierPaths[0]);

    // Highway: asphalt body with dashed pale centre marking.
    ctx.strokeStyle = ROAD_HIGHWAY_ASPHALT_COLOR;
    ctx.lineWidth = highwayWidth;
    ctx.stroke(tierPaths[1]);
    ctx.save();
    ctx.strokeStyle = ROAD_HIGHWAY_MARKING_COLOR;
    ctx.lineWidth = highwayMarkingWidth;
    ctx.setLineDash([highwayDash, highwayGap]);
    ctx.lineCap = 'butt';
    ctx.stroke(tierPaths[1]);
    ctx.restore();

    // Railway: brown sleepers then two steel rails.
    ctx.strokeStyle = ROAD_RAIL_SLEEPER_COLOR;
    ctx.lineWidth = railSleeperWidth;
    ctx.stroke(railSleepersPath);
    ctx.strokeStyle = ROAD_RAIL_COLOR;
    ctx.lineWidth = railWidth;
    ctx.stroke(railRailsPath);
  }

  ctx.restore();
}
