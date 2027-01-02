import { isRaiderOwner } from './constants';
import { computeDetection, type DetectionInfo } from './combat';
import { getUnitModel } from './design';
import {
  RIVER_CROSSING_MOVE_COST,
  getNeighbors,
  getRoadEdgeTier,
  hexKey,
  isCanyonEdgeBetween,
  isRiverEdgeBetween,
  type HexEdgeList,
} from './hexMath';
import {
  getTileMoveCost,
  isTilePassable,
  isTilePassableForVehicle,
} from './terrainModel';
import type { GameState, HexTile, RoadTier, Unit, UnitModel } from './types';

export function getUnitStepCost(
  fromTile: HexTile,
  toTile: HexTile,
  roadEdges?: Record<string, RoadTier>,
  riverEdges?: HexEdgeList
): number {
  let stepCost = getTileMoveCost(toTile);
  const linkRoad = getRoadEdgeTier(roadEdges, fromTile.x, fromTile.y, toTile.x, toTile.y);
  if (linkRoad >= 2) stepCost = 0.5;
  else if (linkRoad === 1) stepCost = Math.min(stepCost, 1);
  else if (isRiverEdgeBetween(riverEdges, fromTile.x, fromTile.y, toTile.x, toTile.y)) {
    stepCost += RIVER_CROSSING_MOVE_COST;
  }
  return stepCost;
}

/**
 * Returns true if the tile itself or any adjacent hex has a road (tile road or road edge) or a city.
 * Used for off-road morale/readiness penalty checks (does not grant a movement speed buff).
 */
export function isTileNearRoad(
  state: Pick<GameState, 'width' | 'height' | 'tiles' | 'roadEdges' | 'cities'>,
  x: number,
  y: number
): boolean {
  const hasRoadAt = (tx: number, ty: number): boolean => {
    const t = state.tiles[ty * state.width + tx];
    if (!t) return false;
    if (t.road > 0) return true;
    if (state.cities.some((c) => c.x === tx && c.y === ty)) return true;
    for (const [nx, ny] of getNeighbors(tx, ty, state.width, state.height)) {
      if (getRoadEdgeTier(state.roadEdges, tx, ty, nx, ny) > 0) return true;
    }
    return false;
  };
  if (hasRoadAt(x, y)) return true;
  for (const [nx, ny] of getNeighbors(x, y, state.width, state.height)) {
    if (hasRoadAt(nx, ny)) return true;
  }
  return false;
}

export function isTilePassableForUnit(
  unit: Unit,
  model: UnitModel,
  tile: HexTile
): boolean {
  if (!isTilePassable(tile)) return false;
  if (model.kind === 'vehicle' && !isTilePassableForVehicle(tile)) return false;
  return true;
}

interface Occupancy {
  friendly: Set<string>;
  /** Every enemy-occupied hex, detected or not. Units can never pass through these. */
  enemy: Set<string>;
  /** Detected enemy hexes: cannot even be entered (hidden ones allow an ambush). */
  detectedEnemy: Set<string>;
  raiderCityBlocks: Set<string> | null;
}

function buildOccupancy(
  state: GameState,
  unit: Unit,
  detMap: Map<number, DetectionInfo>
): Occupancy {
  const friendly = new Set<string>();
  const enemy = new Set<string>();
  const detectedEnemy = new Set<string>();
  for (const other of state.units) {
    if (other.carriedBy !== null) continue;
    if (other.id === unit.id) continue;
    const k = hexKey(other.x, other.y);
    if (other.owner === unit.owner) {
      friendly.add(k);
    } else {
      enemy.add(k);
      if ((detMap.get(other.id)?.level ?? 0) >= 1) {
        detectedEnemy.add(k);
      }
    }
  }
  const raiderCityBlocks =
    isRaiderOwner(unit.owner)
      ? new Set(state.cities.map((c) => hexKey(c.x, c.y)))
      : null;
  return { friendly, enemy, detectedEnemy, raiderCityBlocks };
}

export function computeUnitReach(
  state: GameState,
  unit: Unit,
  detectionMap?: Map<number, DetectionInfo>
): Map<string, number> {
  if (unit.carriedBy !== null) return new Map();
  const model = getUnitModel(state, unit);
  const fuelPerMv =
    model.fuelPerMove > 0
      ? model.fuelPerMove * (unit.size / Math.max(1, model.fullSize))
      : 0;
  if (fuelPerMv > 0 && unit.fuel <= 0.01) return new Map();
  if (unit.mv <= 0) return new Map();

  const detMap = detectionMap ?? computeDetection(state, unit.owner);
  const { friendly, enemy, detectedEnemy, raiderCityBlocks } = buildOccupancy(state, unit, detMap);

  const startKey = hexKey(unit.x, unit.y);
  const canyonEdges = new Set(state.canyonEdges ?? []);
  const riverEdges = state.riverEdges ?? [];
  const best = new Map<string, number>([[startKey, unit.mv]]);
  const maxMvByFuel = fuelPerMv > 0 ? unit.fuel / fuelPerMv : Infinity;
  const effectiveStartMv = Math.min(unit.mv, maxMvByFuel);
  const queue: [number, number, number][] = [[unit.x, unit.y, effectiveStartMv]];
  const mvFuelGap = unit.mv - effectiveStartMv;

  while (queue.length > 0) {
    queue.sort((a, b) => b[2] - a[2]);
    const [cx, cy, mvAvail] = queue.shift()!;
    const cKey = hexKey(cx, cy);
    const actualBest = best.get(cKey);
    if (actualBest !== undefined && actualBest - mvFuelGap > mvAvail + 1e-9) continue;

    const fromTile = state.tiles[cy * state.width + cx];
    const fromIsStart = cKey === startKey;
    // Allow a fresh unit (>= 1 AP, hasn't moved or attacked this turn) to step into
    // an adjacent high-cost hex so it never gets permanently stuck in rough terrain.
    // Once it moves/attacks or has < 1 AP left, strictly enforce terrain movement costs.
    const allowForcedStep =
      fromIsStart && !unit.movedThisTurn && !unit.attacked && unit.mv >= 1 && (fuelPerMv <= 0 || unit.fuel > 0.01);

    for (const [nx, ny] of getNeighbors(cx, cy, state.width, state.height)) {
      const nKey = hexKey(nx, ny);
      if (nKey === startKey) continue;
      if (detectedEnemy.has(nKey)) continue;
      if (raiderCityBlocks?.has(nKey)) continue;
      if (isCanyonEdgeBetween(canyonEdges, cx, cy, nx, ny)) continue;
      const toTile = state.tiles[ny * state.width + nx];
      if (!isTilePassableForUnit(unit, model, toTile)) continue;

      const stepCost = getUnitStepCost(fromTile, toTile, state.roadEdges, riverEdges);
      const remAvail = mvAvail - stepCost;
      if (remAvail < -0.001 && !allowForcedStep) continue;
      const clampedRemAvail = Math.max(0, Number(remAvail.toFixed(2)));
      const clampedActualRem = Math.max(0, Number((clampedRemAvail + mvFuelGap).toFixed(2)));
      if ((best.get(nKey) ?? -1) < clampedActualRem) {
        best.set(nKey, clampedActualRem);
        // Occupied hexes may only be entered as a final destination:
        // friendly ones for stacking, hidden enemy ones for an ambush.
        // They are never pushed into the queue, so units cannot pass through them.
        if (!friendly.has(nKey) && !enemy.has(nKey)) {
          queue.push([nx, ny, clampedRemAvail]);
        }
      }
    }
  }

  best.delete(startKey);
  return best;
}

/**
 * Finds a legal path of hexes from an arbitrary start hex to the target hex.
 * When `ignoreHiddenEnemies` is true (default for player planning), undetected
 * enemy units are NOT treated as obstacles so routing never leaks fog-of-war
 * intel and players can still walk into ambushes.
 */
export function findUnitPathFrom(
  state: GameState,
  unit: Unit,
  startX: number,
  startY: number,
  targetX: number,
  targetY: number,
  detectionMap?: Map<number, DetectionInfo>,
  ignoreHiddenEnemies = true
): [number, number][] | null {
  if (unit.carriedBy !== null) return null;
  if (
    startX < 0 ||
    startY < 0 ||
    startX >= state.width ||
    startY >= state.height ||
    targetX < 0 ||
    targetY < 0 ||
    targetX >= state.width ||
    targetY >= state.height
  ) {
    return null;
  }

  const startKey = hexKey(startX, startY);
  const targetKey = hexKey(targetX, targetY);
  if (startKey === targetKey) return [[startX, startY]];

  const model = getUnitModel(state, unit);
  const detMap = detectionMap ?? computeDetection(state, unit.owner);
  const { friendly, enemy, detectedEnemy, raiderCityBlocks } = buildOccupancy(state, unit, detMap);

  const targetTile = state.tiles[targetY * state.width + targetX];
  if (!targetTile || !isTilePassableForUnit(unit, model, targetTile)) return null;
  if (detectedEnemy.has(targetKey) || raiderCityBlocks?.has(targetKey)) return null;

  const canyonEdges = new Set(state.canyonEdges ?? []);
  const riverEdges = state.riverEdges ?? [];
  const dist = new Map<string, number>([[startKey, 0]]);
  const prev = new Map<string, [number, number] | null>([[startKey, null]]);
  const queue: [number, number, number][] = [[startX, startY, 0]];

  while (queue.length > 0) {
    queue.sort((a, b) => a[2] - b[2]);
    const [cx, cy, cost] = queue.shift()!;
    const cKey = hexKey(cx, cy);
    if ((dist.get(cKey) ?? Infinity) < cost - 1e-9) continue;
    if (cKey === targetKey) break;

    const fromTile = state.tiles[cy * state.width + cx];
    for (const [nx, ny] of getNeighbors(cx, cy, state.width, state.height)) {
      const nKey = hexKey(nx, ny);
      if (nKey === startKey) continue;
      if (detectedEnemy.has(nKey)) continue;
      if (raiderCityBlocks?.has(nKey)) continue;
      const blockedByEnemy = ignoreHiddenEnemies ? false : enemy.has(nKey);
      const occupied = friendly.has(nKey) || blockedByEnemy;
      if (occupied && nKey !== targetKey) continue;
      if (isCanyonEdgeBetween(canyonEdges, cx, cy, nx, ny)) continue;
      const toTile = state.tiles[ny * state.width + nx];
      if (!isTilePassableForUnit(unit, model, toTile)) continue;

      const nextCost = cost + getUnitStepCost(fromTile, toTile, state.roadEdges, riverEdges);
      if (nextCost < (dist.get(nKey) ?? Infinity) - 1e-9) {
        dist.set(nKey, nextCost);
        prev.set(nKey, [cx, cy]);
        if (!occupied) {
          queue.push([nx, ny, nextCost]);
        }
      }
    }
  }

  if (!prev.has(targetKey)) return null;
  const path: [number, number][] = [];
  let cur: [number, number] | null = [targetX, targetY];
  while (cur) {
    path.push(cur);
    cur = prev.get(hexKey(cur[0], cur[1])) ?? null;
  }
  path.reverse();
  return path;
}

/**
 * Finds a legal path of hexes from the unit's current hex to the target hex.
 * The path respects terrain, friendly blocking (units cannot be jumped over) and
 * detected enemies, while allowing ambushes on hidden enemies and multi-turn planning.
 */
export function findUnitPath(
  state: GameState,
  unit: Unit,
  targetX: number,
  targetY: number,
  detectionMap?: Map<number, DetectionInfo>,
  ignoreHiddenEnemies = true
): [number, number][] | null {
  return findUnitPathFrom(
    state,
    unit,
    unit.x,
    unit.y,
    targetX,
    targetY,
    detectionMap,
    ignoreHiddenEnemies
  );
}

export interface UnitMoveArrow {
  unitId: number;
  path: [number, number][];
  /** Whether each path segment (path[i] -> path[i+1]) is within reach. */
  segmentReachable: boolean[];
  /** True for a unit's persistent saved order queue (always rendered). */
  isQueued?: boolean;
}

export function computeUnitMoveArrow(
  state: GameState,
  unit: Unit,
  targetX: number,
  targetY: number,
  detectionMap?: Map<number, DetectionInfo>
): UnitMoveArrow | null {
  if (unit.carriedBy !== null) return null;
  const path = findUnitPath(state, unit, targetX, targetY, detectionMap, true);
  if (!path || path.length < 2) return null;
  const reach = computeUnitReach(state, unit, detectionMap);
  const segmentReachable: boolean[] = [];
  for (let i = 1; i < path.length; i++) {
    segmentReachable.push(reach.has(hexKey(path[i][0], path[i][1])));
  }
  return { unitId: unit.id, path, segmentReachable };
}

export function computeUnitQueueArrow(
  state: GameState,
  unit: Unit,
  queue: [number, number][],
  extraSegment?: [number, number][] | null
): UnitMoveArrow | null {
  if (unit.carriedBy !== null) return null;
  const combined: [number, number][] = [[unit.x, unit.y], ...queue];
  if (extraSegment && extraSegment.length > 1) {
    for (let i = 1; i < extraSegment.length; i++) {
      combined.push(extraSegment[i]);
    }
  }
  if (combined.length < 2) return null;
  const model = getUnitModel(state, unit);
  const hasFuel = model.fuelPerMove <= 0 || unit.fuel > 0.01;
  let remMv = hasFuel ? unit.mv : 0;
  let stillReachable = hasFuel && remMv > 0.001;
  const segmentReachable: boolean[] = [];
  for (let i = 1; i < combined.length; i++) {
    const [fx, fy] = combined[i - 1];
    const [tx, ty] = combined[i];
    const fromTile = state.tiles[fy * state.width + fx];
    const toTile = state.tiles[ty * state.width + tx];
    if (
      !fromTile ||
      !toTile ||
      !isTilePassableForUnit(unit, model, toTile) ||
      isCanyonEdgeBetween(state.canyonEdges ?? [], fx, fy, tx, ty)
    ) {
      stillReachable = false;
      segmentReachable.push(false);
      continue;
    }
    const cost = getUnitStepCost(fromTile, toTile, state.roadEdges, state.riverEdges ?? []);
    const forced =
      i === 1 && !unit.movedThisTurn && !unit.attacked && unit.mv >= 1;
    if (stillReachable && (remMv - cost >= -0.001 || forced)) {
      remMv = Math.max(0, Number((remMv - cost).toFixed(2)));
      segmentReachable.push(true);
      if (remMv <= 0.001) stillReachable = false;
    } else {
      stillReachable = false;
      segmentReachable.push(false);
    }
  }
  return {
    unitId: unit.id,
    path: combined,
    segmentReachable,
    isQueued: true,
  };
}
