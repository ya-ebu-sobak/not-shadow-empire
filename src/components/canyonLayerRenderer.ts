import {
  DIRS_ODD_R,
  EDGE_TO_DIR,
  HEX_SIZE,
  hexCenter,
  hexKey,
  wrapX,
} from '../game/hexMath';
import type { PlanetVisualTheme } from '../game/types';

interface CanyonPoint {
  x: number;
  y: number;
}

export interface CanyonEdgeGeometry {
  ek: string;
  k1: string;
  k2: string;
  points: CanyonPoint[];
  minX: number;
  maxX: number;
  seed: number;
}

export interface CanyonLayerCache {
  key: string;
  edges: CanyonEdgeGeometry[];
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function edgeHash(seed: number, i: number, salt: number): number {
  let v = Math.imul(seed ^ (i * 0x9e3779b1), 0x85ebca6b) ^ Math.imul(salt + 1, 0xc2b2ae35);
  v = Math.imul(v ^ (v >>> 15), 0x2c1b3c6d);
  v ^= v >>> 12;
  return (v >>> 0) / 4294967296;
}

/** Builds cached jagged geometry for canyon fissures running along hex edges. */
export function buildCanyonLayerCache(
  canyonEdges: readonly string[] | undefined,
  width: number,
  height: number,
  seed: number,
  theme?: PlanetVisualTheme
): CanyonLayerCache {
  const themeSig = theme?.signature ?? 'default';
  const list = canyonEdges ?? [];
  const key = `${seed}|${width}|${height}|${themeSig}|${list.join(';')}`;
  if (list.length === 0) return { key, edges: [] };

  const edges: CanyonEdgeGeometry[] = [];
  for (const ek of list) {
    const [aStr, bStr] = ek.split('|');
    if (!aStr || !bStr) continue;
    const [x1, y1] = aStr.split(',').map(Number);
    const [x2, y2] = bStr.split(',').map(Number);
    if (![x1, y1, x2, y2].every(Number.isFinite)) continue;
    if (y1 < 0 || y1 >= height || x1 < 0 || x1 >= width) continue;
    if (y2 < 0 || y2 >= height || x2 < 0 || x2 >= width) continue;

    const dirs = DIRS_ODD_R[y1 & 1];
    let edgeIdx = -1;
    for (let e = 0; e < 6; e++) {
      const [dx, dy] = dirs[EDGE_TO_DIR[e]];
      if (wrapX(x1 + dx, width) === x2 && y1 + dy === y2) {
        edgeIdx = e;
        break;
      }
    }
    if (edgeIdx < 0) continue;

    const [cx, cy] = hexCenter(x1, y1);
    const a1 = (Math.PI / 180) * (60 * edgeIdx - 30);
    const a2 = (Math.PI / 180) * (60 * ((edgeIdx + 1) % 6) - 30);
    const p1 = { x: cx + HEX_SIZE * Math.cos(a1), y: cy + HEX_SIZE * Math.sin(a1) };
    const p2 = { x: cx + HEX_SIZE * Math.cos(a2), y: cy + HEX_SIZE * Math.sin(a2) };

    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    // Slight overshoot hides seams where consecutive fissure edges meet at a vertex.
    const extend = 2.2;
    const start = { x: p1.x - ux * extend, y: p1.y - uy * extend };
    const end = { x: p2.x + ux * extend, y: p2.y + uy * extend };
    const edgeSeed = hashString(ek) ^ Math.imul(seed, 2654435761);
    const steps = 6;
    const points: CanyonPoint[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const taper = Math.sin(t * Math.PI);
      const jitter =
        (edgeHash(edgeSeed, i, 17) - 0.5) * 3.4 * taper +
        (edgeHash(edgeSeed, i, 41) - 0.5) * 1.1;
      points.push({
        x: start.x + (end.x - start.x) * t + nx * jitter,
        y: start.y + (end.y - start.y) * t + ny * jitter,
      });
    }

    let minX = Infinity;
    let maxX = -Infinity;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
    }
    edges.push({
      ek,
      k1: hexKey(x1, y1),
      k2: hexKey(x2, y2),
      points,
      minX: minX - 12,
      maxX: maxX + 12,
      seed: edgeSeed,
    });
  }
  return { key, edges };
}

function tracePolyline(
  ctx: CanvasRenderingContext2D,
  points: readonly CanyonPoint[],
  shiftX: number,
  offsetX: number,
  offsetY: number
): void {
  ctx.beginPath();
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (i === 0) ctx.moveTo(p.x + shiftX + offsetX, p.y + offsetY);
    else ctx.lineTo(p.x + shiftX + offsetX, p.y + offsetY);
  }
}

/**
 * Draws canyon fissures as deep, lit-rim clefts along shared hex edges so they
 * read as impassable rifts separating two passable hexes.
 */
export function drawCanyonLayer(
  ctx: CanvasRenderingContext2D,
  cache: CanyonLayerCache,
  visible: Set<string>,
  shifts: readonly number[],
  visMinWx: number,
  visMaxWx: number
): void {
  if (cache.edges.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Pass 1: soft shadow halo and SE cast shadow (NW-lit world).
  for (const edge of cache.edges) {
    if (!visible.has(edge.k1) && !visible.has(edge.k2)) continue;
    for (const shiftX of shifts) {
      if (edge.maxX + shiftX < visMinWx || edge.minX + shiftX > visMaxWx) continue;
      ctx.strokeStyle = 'rgba(24, 18, 13, 0.20)';
      ctx.lineWidth = 10.5;
      tracePolyline(ctx, edge.points, shiftX, 1.4, 1.4);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(18, 14, 10, 0.34)';
      ctx.lineWidth = 6.2;
      tracePolyline(ctx, edge.points, shiftX, 1.2, 1.2);
      ctx.stroke();
    }
  }

  // Pass 2: lit NW rim lip.
  for (const edge of cache.edges) {
    if (!visible.has(edge.k1) && !visible.has(edge.k2)) continue;
    for (const shiftX of shifts) {
      if (edge.maxX + shiftX < visMinWx || edge.minX + shiftX > visMaxWx) continue;
      ctx.strokeStyle = 'rgba(226, 210, 180, 0.42)';
      ctx.lineWidth = 2.8;
      tracePolyline(ctx, edge.points, shiftX, -0.9, -0.9);
      ctx.stroke();
    }
  }

  // Pass 3: exposed rock wall band.
  for (const edge of cache.edges) {
    if (!visible.has(edge.k1) && !visible.has(edge.k2)) continue;
    for (const shiftX of shifts) {
      if (edge.maxX + shiftX < visMinWx || edge.minX + shiftX > visMaxWx) continue;
      ctx.strokeStyle = 'rgba(92, 78, 62, 0.92)';
      ctx.lineWidth = 5.2;
      tracePolyline(ctx, edge.points, shiftX, 0, 0);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(58, 47, 36, 0.96)';
      ctx.lineWidth = 3.4;
      tracePolyline(ctx, edge.points, shiftX, 0.35, 0.35);
      ctx.stroke();
    }
  }

  // Pass 4: dark abyssal cleft core with thin jagged inner edge.
  for (const edge of cache.edges) {
    if (!visible.has(edge.k1) && !visible.has(edge.k2)) continue;
    for (const shiftX of shifts) {
      if (edge.maxX + shiftX < visMinWx || edge.minX + shiftX > visMaxWx) continue;
      ctx.strokeStyle = 'rgba(12, 10, 8, 0.97)';
      ctx.lineWidth = 2.1;
      tracePolyline(ctx, edge.points, shiftX, 0, 0);
      ctx.stroke();
    }
  }

  // Pass 5: a few short fractured side teeth for organic cliff edge detail.
  for (const edge of cache.edges) {
    if (!visible.has(edge.k1) && !visible.has(edge.k2)) continue;
    const pts = edge.points;
    for (let i = 1; i < pts.length - 1; i++) {
      const roll = edgeHash(edge.seed, i, 73);
      if (roll < 0.42) continue;
      const prev = pts[i - 1];
      const next = pts[i + 1];
      const tx = next.x - prev.x;
      const ty = next.y - prev.y;
      const len = Math.hypot(tx, ty) || 1;
      const px = -ty / len;
      const py = tx / len;
      const dir = edgeHash(edge.seed, i, 97) > 0.5 ? 1 : -1;
      const tooth = 3.2 + edgeHash(edge.seed, i, 131) * 3.4;
      const baseX = pts[i].x;
      const baseY = pts[i].y;
      const tipX = baseX + px * tooth * dir;
      const tipY = baseY + py * tooth * dir;
      for (const shiftX of shifts) {
        if (tipX + shiftX < visMinWx - 8 || tipX + shiftX > visMaxWx + 8) continue;
        ctx.strokeStyle = 'rgba(16, 12, 9, 0.72)';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.moveTo(baseX + shiftX, baseY);
        ctx.lineTo(tipX + shiftX, tipY);
        ctx.stroke();
      }
    }
  }

  ctx.restore();
}
