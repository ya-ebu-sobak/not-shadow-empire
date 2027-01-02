import {
  HEX_BUILDING_DEFS,
  SECTOR_DEFS,
  getRoadBuildSpec,
  multiplyResourceCost,
} from './constants';
import { DEFAULT_ROAD_TIER } from './catalog/roads';
import {
  ROAD_RIVER_CROSSING_MULT,
  getNeighbors,
  getRoadEdgeTier,
  hexKey,
  isCanyonEdgeBetween,
  isRiverEdgeBetween,
  setRoadEdgeTier,
} from './hexMath';
import { isHillTile, isMountainTile, isTilePassable } from './terrainModel';
import { getPlanetBuildCostMult } from './planet/modifiers';
import type {
  BuildMaterial,
  FoundCityRoadEdge,
  GameState,
  HexTile,
  ResourceCost,
  RoadTier,
} from './types';

export interface AutoRoadPlan {
  pathTiles: HexTile[];
  neededTiles: HexTile[];
  cost: ResourceCost;
  /** True when the target is already road-connected or a road path to the city network exists. */
  connected?: boolean;
}

function hasPlannedRoadConnection(a: HexTile, b: HexTile): boolean {
  const ap = a.roadProject?.roadConnectTo;
  const bp = b.roadProject?.roadConnectTo;
  if (ap?.some(([px, py]) => px === b.x && py === b.y)) return true;
  if (bp?.some(([px, py]) => px === a.x && py === a.y)) return true;
  return false;
}

/**
 * Hexes currently attached to the faction logistics network through cities,
 * operating logistics-hub assets, built road edges and planned road projects.
 */
export function computeRoadNetworkHexSet(
  state: GameState,
  faction: number
): Set<string> {
  const { width, height, tiles, cities } = state;
  const chainSet = new Set<string>();
  const bfsQueue: [number, number][] = [];

  for (const c of cities) {
    if (c.owner !== faction) continue;
    const ck = hexKey(c.x, c.y);
    if (!chainSet.has(ck)) {
      chainSet.add(ck);
      bfsQueue.push([c.x, c.y]);
    }
  }
  if ((state.assets ?? []).length > 0) {
    for (const a of state.assets ?? []) {
      if (!a.hexId || a.units <= 0 || a.paused || a.autoPaused) continue;
      if (SECTOR_DEFS[a.sector].lisGenPerUnit <= 0) continue;
      const [ax, ay] = a.hexId.split(',').map(Number);
      const t = tiles[ay * width + ax];
      if (!t || t.owner !== faction) continue;
      if (!chainSet.has(a.hexId)) {
        chainSet.add(a.hexId);
        bfsQueue.push([ax, ay]);
      }
    }
  } else {
    for (const t of tiles) {
      if (
        t.owner === faction &&
        t.buildings.some((b) => getRoadBuildingRate(b) > 0 && HEX_BUILDING_DEFS[b.type].lisGen)
      ) {
        const tk = hexKey(t.x, t.y);
        if (!chainSet.has(tk)) {
          chainSet.add(tk);
          bfsQueue.push([t.x, t.y]);
        }
      }
    }
  }

  while (bfsQueue.length > 0) {
    const [cx, cy] = bfsQueue.shift()!;
    const ct = tiles[cy * width + cx];
    for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
      const nk = hexKey(nx, ny);
      if (chainSet.has(nk)) continue;
      const nt = tiles[ny * width + nx];
      if (!nt || nt.owner !== faction) continue;
      if (
        getRoadEdgeTier(state.roadEdges, cx, cy, nx, ny) >= 1 ||
        hasPlannedRoadConnection(ct, nt)
      ) {
        chainSet.add(nk);
        bfsQueue.push([nx, ny]);
      }
    }
  }
  return chainSet;
}

function getRoadBuildingRate(b: { level?: number }): number {
  return Math.max(0, b.level ?? 0);
}

/**
 * Catalog-priced path plan connecting a target tile to the faction's road network.
 * Pure pathfinding: callers decide whether building the connection is worth it.
 */
export function findRoadConnectionPlan(
  state: GameState,
  x: number,
  y: number,
  faction: number,
  tier: RoadTier = DEFAULT_ROAD_TIER,
  material: BuildMaterial = 'steel'
): AutoRoadPlan {
  const { width, height, tiles, cities } = state;
  const target = tiles[y * width + x];
  if (!target || !isTilePassable(target)) {
    return { pathTiles: [], neededTiles: [], cost: {}, connected: false };
  }
  if (target.owner !== faction) {
    return { pathTiles: [], neededTiles: [], cost: {}, connected: false };
  }

  const ownedCityKeys = new Set(
    cities.filter((c) => c.owner === faction).map((c) => hexKey(c.x, c.y))
  );
  const targetKey = hexKey(x, y);
  if (ownedCityKeys.has(targetKey)) {
    return { pathTiles: [], neededTiles: [], cost: {}, connected: true };
  }

  const chainSet = computeRoadNetworkHexSet(state, faction);
  if (chainSet.has(targetKey)) {
    return { pathTiles: [], neededTiles: [], cost: {}, connected: true };
  }

  if (chainSet.size === 0) {
    const hasExplicitConnection = (t: HexTile): boolean =>
      getNeighbors(t.x, t.y, width, height).some(
        ([nx, ny]) =>
          tiles[ny * width + nx]?.owner === faction &&
          getRoadEdgeTier(state.roadEdges, t.x, t.y, nx, ny) >= 1
      );
    for (const t of tiles) {
      if (t.owner === faction && (ownedCityKeys.has(hexKey(t.x, t.y)) || hasExplicitConnection(t))) {
        chainSet.add(hexKey(t.x, t.y));
      }
    }
  }
  if (chainSet.size === 0) {
    return { pathTiles: [], neededTiles: [], cost: {}, connected: false };
  }

  const distMap = new Map<string, number>([[targetKey, 0]]);
  const prev = new Map<string, [number, number] | null>([[targetKey, null]]);
  const queue: [number, number, number][] = [[x, y, 0]];
  let reached: [number, number] | null = null;
  let fallbackNetworkNode: [number, number] | null = null;

  while (queue.length > 0) {
    queue.sort((a, b) => a[2] - b[2]);
    const [cx, cy, cost] = queue.shift()!;
    const ck = hexKey(cx, cy);
    if ((distMap.get(ck) ?? Infinity) < cost - 0.0001) continue;

    if (ownedCityKeys.has(ck)) {
      reached = [cx, cy];
      break;
    }
    if (!fallbackNetworkNode && chainSet.has(ck)) {
      fallbackNetworkNode = [cx, cy];
    }

    const ct = tiles[cy * width + cx];
    for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
      const nt = tiles[ny * width + nx];
      if (!isTilePassable(nt)) continue;
      if (nt.owner !== faction) continue;
      if (isCanyonEdgeBetween(state.canyonEdges, cx, cy, nx, ny)) continue;

      const hasEdgeOrProj =
        getRoadEdgeTier(state.roadEdges, cx, cy, nx, ny) >= 1 ||
        hasPlannedRoadConnection(ct, nt);
      const baseStep = isMountainTile(nt) ? 1.4 : isHillTile(nt) ? 1.15 : 1.0;
      const stepCost = hasEdgeOrProj
        ? 0.05
        : isRiverEdgeBetween(state.riverEdges, cx, cy, nx, ny)
          ? baseStep * ROAD_RIVER_CROSSING_MULT
          : baseStep;

      const nk = hexKey(nx, ny);
      const nextCost = cost + stepCost;
      if (nextCost < (distMap.get(nk) ?? Infinity)) {
        distMap.set(nk, nextCost);
        prev.set(nk, [cx, cy]);
        queue.push([nx, ny, nextCost]);
      }
    }
  }

  if (!reached && fallbackNetworkNode) reached = fallbackNetworkNode;
  if (!reached) {
    return { pathTiles: [], neededTiles: [], cost: {}, connected: false };
  }

  const pathTiles: HexTile[] = [];
  let cur: [number, number] | null = reached;
  while (cur) {
    pathTiles.push(tiles[cur[1] * width + cur[0]]);
    cur = prev.get(hexKey(cur[0], cur[1])) ?? null;
  }

  const neededTiles: HexTile[] = [];
  let riverCrossings = 0;
  for (let i = 1; i < pathTiles.length; i++) {
    const prevTile = pathTiles[i - 1];
    const t = pathTiles[i];
    if (
      getRoadEdgeTier(state.roadEdges, prevTile.x, prevTile.y, t.x, t.y) < 1 &&
      !hasPlannedRoadConnection(prevTile, t)
    ) {
      neededTiles.push(t);
      if (isRiverEdgeBetween(state.riverEdges, prevTile.x, prevTile.y, t.x, t.y)) {
        riverCrossings++;
      }
    }
  }
  const roadSpec = getRoadBuildSpec(tier, material, getPlanetBuildCostMult(state));
  const billedEdges =
    neededTiles.length + riverCrossings * (ROAD_RIVER_CROSSING_MULT - 1);
  const cost =
    billedEdges > 0 ? multiplyResourceCost(roadSpec.cost, billedEdges) : {};

  return { pathTiles, neededTiles, cost, connected: true };
}

export interface FoundCityRoadPlan {
  edges: FoundCityRoadEdge[];
  neededTiles: HexTile[];
  cost: ResourceCost;
  connectedToSupplyCity: boolean;
  connectedTargets: Array<{ x: number; y: number; ok: boolean }>;
}

/**
 * Plans the minimum set of road edges needed to connect a newly founded city
 * to the existing faction road network (nearest supplying city / hubs) and to
 * every external starter asset. Pure: does not mutate the input state.
 */
export function planFoundCityRoadConnections(
  state: GameState,
  faction: number,
  cityX: number,
  cityY: number,
  assetPoints: Array<{ x: number; y: number }>,
  opts?: { excludeCityIds?: string[] }
): FoundCityRoadPlan {
  const { width, height, tiles } = state;
  const virtualRoadEdges: Record<string, RoadTier> = { ...(state.roadEdges ?? {}) };
  const excluded = new Set(opts?.excludeCityIds ?? []);
  const simBase: GameState = {
    ...state,
    cities: state.cities.filter((c) => !excluded.has(c.id)),
    roadEdges: virtualRoadEdges,
  };
  const edges: FoundCityRoadEdge[] = [];
  const neededByKey = new Map<string, HexTile>();
  const connectedTargets: Array<{ x: number; y: number; ok: boolean }> = [];
  const occupiedKeys = new Set<string>([
    ...state.cities.map((c) => hexKey(c.x, c.y)),
    ...(state.villages ?? []).map((v) => hexKey(v.x, v.y)),
  ]);

  const edgeAlreadyPresent = (a: HexTile, b: HexTile): boolean =>
    getRoadEdgeTier(virtualRoadEdges, a.x, a.y, b.x, b.y) >= 1 ||
    hasPlannedRoadConnection(a, b);

  const findPathToNetwork = (
    target: HexTile,
    network: Set<string>,
    allowNeutralPassage = false
  ): HexTile[] | null => {
    const targetKey = hexKey(target.x, target.y);
    if (network.has(targetKey)) return [target];
    if (target.owner !== faction || !isTilePassable(target)) return null;

    const dist = new Map<string, number>([[targetKey, 0]]);
    const prev = new Map<string, [number, number] | null>([[targetKey, null]]);
    const queue: [number, number, number][] = [[target.x, target.y, 0]];
    let reached: [number, number] | null = null;

    while (queue.length > 0) {
      queue.sort((a, b) => a[2] - b[2]);
      const [cx, cy, cost] = queue.shift()!;
      const ck = hexKey(cx, cy);
      if ((dist.get(ck) ?? Infinity) < cost - 0.0001) continue;
      if (network.has(ck)) {
        reached = [cx, cy];
        break;
      }
      const ct = tiles[cy * width + cx];
      if (!ct) continue;
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        const nt = tiles[ny * width + nx];
        if (!nt || !isTilePassable(nt)) continue;
        if (isCanyonEdgeBetween(state.canyonEdges, cx, cy, nx, ny)) continue;
        const nk = hexKey(nx, ny);
        const passable =
          nt.owner === faction ||
          (allowNeutralPassage && nt.owner === -1 && !occupiedKeys.has(nk));
        if (!passable) continue;
        const linked =
          getRoadEdgeTier(virtualRoadEdges, cx, cy, nx, ny) >= 1 ||
          hasPlannedRoadConnection(ct, nt);
        const baseStep = isMountainTile(nt) ? 1.4 : isHillTile(nt) ? 1.15 : 1.0;
        const stepCost = linked
          ? 0.05
          : isRiverEdgeBetween(state.riverEdges, cx, cy, nx, ny)
            ? baseStep * ROAD_RIVER_CROSSING_MULT
            : baseStep;
        const nextCost = cost + stepCost;
        if (nextCost < (dist.get(nk) ?? Infinity)) {
          dist.set(nk, nextCost);
          prev.set(nk, [cx, cy]);
          queue.push([nx, ny, nextCost]);
        }
      }
    }
    if (!reached) return null;

    const path: HexTile[] = [];
    let cur: [number, number] | null = reached;
    while (cur) {
      path.push(tiles[cur[1] * width + cur[0]]);
      cur = prev.get(hexKey(cur[0], cur[1])) ?? null;
    }
    return path;
  };

  const addPath = (path: HexTile[]): void => {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
      if (!a || !b) continue;
      if (edgeAlreadyPresent(a, b)) continue;
      edges.push({ a: [a.x, a.y], b: [b.x, b.y] });
      setRoadEdgeTier(virtualRoadEdges, a.x, a.y, b.x, b.y, DEFAULT_ROAD_TIER);
      neededByKey.set(hexKey(b.x, b.y), b);
    }
  };

  // City center must connect to the existing supplying-city road network first.
  const cityConnected = tryConnect(cityX, cityY);
  connectedTargets.push({ x: cityX, y: cityY, ok: cityConnected });

  function tryConnect(x: number, y: number): boolean {
    const target = tiles[y * width + x];
    if (!target) return false;
    if (target.owner !== faction || !isTilePassable(target)) return false;
    if (x === cityX && y === cityY) {
      const network = computeRoadNetworkHexSet(simBase, faction);
      const path =
        findPathToNetwork(target, network) ??
        findPathToNetwork(target, network, true);
      if (!path) return false;
      addPath(path);
      return true;
    }
    // Starter assets adjacent to the new city center should attach directly to
    // the city instead of chaining through another freshly added asset.
    const cityTile = tiles[cityY * width + cityX];
    const adjacentToCity =
      cityTile &&
      getNeighbors(cityX, cityY, width, height).some(
        ([nx, ny]) => nx === x && ny === y
      ) &&
      !isCanyonEdgeBetween(state.canyonEdges, cityX, cityY, x, y);
    if (adjacentToCity && cityTile.owner === faction) {
      const directPath = [target, cityTile];
      addPath(directPath);
      return true;
    }
    const network = computeRoadNetworkHexSet(simBase, faction);
    const path =
      findPathToNetwork(target, network) ??
      findPathToNetwork(target, network, true);
    if (!path) return false;
    addPath(path);
    return true;
  }

  const seenAssets = new Set<string>([hexKey(cityX, cityY)]);
  for (const pt of assetPoints) {
    const key = hexKey(pt.x, pt.y);
    if (seenAssets.has(key)) continue;
    seenAssets.add(key);
    const ok = tryConnect(pt.x, pt.y);
    connectedTargets.push({ x: pt.x, y: pt.y, ok });
  }

  const roadSpec = getRoadBuildSpec(
    DEFAULT_ROAD_TIER,
    'steel',
    getPlanetBuildCostMult(state)
  );
  let riverCrossings = 0;
  for (const edge of edges) {
    if (
      isRiverEdgeBetween(
        state.riverEdges,
        edge.a[0],
        edge.a[1],
        edge.b[0],
        edge.b[1]
      )
    ) {
      riverCrossings++;
    }
  }
  const billedEdges = edges.length + riverCrossings * (ROAD_RIVER_CROSSING_MULT - 1);
  const cost = billedEdges > 0 ? multiplyResourceCost(roadSpec.cost, billedEdges) : {};

  return {
    edges,
    neededTiles: Array.from(neededByKey.values()),
    cost,
    connectedToSupplyCity: cityConnected,
    connectedTargets,
  };
}

/** Backward-compatible alias for existing engine callers. */
export function findAutoRoadPlan(
  state: GameState,
  x: number,
  y: number,
  faction: number,
  material: BuildMaterial = 'steel'
): AutoRoadPlan {
  return findRoadConnectionPlan(state, x, y, faction, DEFAULT_ROAD_TIER, material);
}

export function isSiteRoadReachable(
  state: GameState,
  faction: number,
  x: number,
  y: number
): boolean {
  const plan = findRoadConnectionPlan(state, x, y, faction);
  return plan.connected !== false;
}
