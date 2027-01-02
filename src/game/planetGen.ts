import {
  FOREST_BASE_TIMBER,
  FOREST_INTERIOR_MAX_MULT,
  MAP_SIZES,
  PRE_FALL_DEPOSIT_MAX_REDUCTION,
  RICHNESS_RESERVES_MULT,
  clampPreFallPopulation,
  preFallPopulationFactor,
} from './constants';
import { createCityRecord } from './cityInit';
import {
  EDGE_TO_DIR,
  HEX_SIZE,
  ROAD_RIVER_CROSSING_MULT,
  createRng,
  DIRS_ODD_R,
  generateCityName,
  generateVillageName,
  getNeighbors,
  hexCenter,
  hexDistance,
  hexKey,
  isCanyonEdgeBetween,
  isRiverEdgeBetween,
  riverEdgeKey,
  setRoadEdgeTier,
  tileHasRiver,
  wrapDeltaX,
  wrapWorldWidth,
  wrapX,
} from './hexMath';
import {
  FOREST_COVER_THRESHOLDS,
  getDefaultFertility,
  getEffectiveCover,
  getTileFertility,
  isCoverCompatible,
  isForestTile,
  isHillTile,
  isTilePassable,
  syncTileRiverCache,
} from './terrainModel';
import {
  createPlanetRngStreams,
  EXTREME_HEAT_TEMPERATURE_C,
  HIGH_GRAVITY_RIDGE_LIMIT,
  PLANET_CLASS_PRESETS,
  resolvePlanetConfig,
} from './planet/passport';
import {
  resolvePlanetVisualTheme,
  summarizePlanetDeposits,
} from './planet/visualTheme';
import type {
  City,
  CoverType,
  HexTile,
  PlanetAge,
  PlanetClass,
  PlanetClampedField,
  PlanetConfig,
  PlanetReport,
  PlanetTypeShare,
  PlanetVisualTheme,
  RawResourceType,
  ResolvedPlanet,
  ResourceDeposit,
  RoadTier,
  RuinsDeposit,
  TerrainType,
  TileHazards,
  Village,
} from './types';

export interface GeneratedWorld {
  width: number;
  height: number;
  tiles: HexTile[];
  riverEdges: string[];
  canyonEdges: string[];
  roadEdges: Record<string, RoadTier>;
  cities: City[];
  villages: Village[];
  capitals: [number, number][];
  planet: ResolvedPlanet;
  report: PlanetReport;
  planetVisualTheme: PlanetVisualTheme;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function roundTo(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function smoothGrid(
  arr: number[],
  width: number,
  height: number,
  passes = 1
): number[] {
  let current = arr;
  for (let pass = 0; pass < passes; pass++) {
    current = current.map((v, idx) => {
      const x = idx % width;
      const y = (idx / width) | 0;
      let sum = v * 2;
      let count = 2;
      for (const [nx, ny] of getNeighbors(x, y, width, height)) {
        sum += current[ny * width + nx];
        count++;
      }
      return sum / count;
    });
  }
  return current;
}

function quantile(arr: number[], p: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const index = Math.floor(clamp01(p) * (sorted.length - 1));
  return sorted[index];
}

function rankNormalize(values: number[]): number[] {
  const indexed = values.map((value, index) => ({ value, index }));
  indexed.sort((a, b) => a.value - b.value || a.index - b.index);
  const out = new Array<number>(values.length);
  const denom = Math.max(1, values.length - 1);
  for (let rank = 0; rank < indexed.length; rank++) {
    out[indexed[rank].index] = rank / denom;
  }
  return out;
}

function normalizeMinMax(values: number[]): number[] {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const span = max - min;
  if (!(span > 1e-9)) return values.map(() => 0.5);
  return values.map((value) => (value - min) / span);
}

function mixSeed(seed: number, salt: number): number {
  let h = (seed ^ salt) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function deriveRerollSeed(seed: number, attempt: number): number {
  return mixSeed(seed, (0x9e3779b9 + attempt * 0x85ebca6b) >>> 0);
}

function rollInitialCityPopulation(
  owner: number,
  isCapital: boolean,
  r: () => number,
  preFallT: number
): number {
  const t = Math.max(0, Math.min(1, preFallT));
  const jitter = r();
  if (isCapital) {
    const minPop = 18_000 + t * 77_000;
    const span = 12_000 + t * 11_000;
    return Math.min(120_000, Math.round(minPop + jitter * span));
  }
  if (owner === -1) {
    const minPop = 16_000 + t * 64_000;
    const span = 18_000 + t * 32_000;
    return Math.round(minPop + jitter * span);
  }
  const minPop = 16_000 + t * 64_000;
  const span = 12_000 + t * 22_000;
  return Math.min(120_000, Math.round(minPop + jitter * span));
}

function makeInitialCity(
  id: string,
  name: string,
  x: number,
  y: number,
  owner: number,
  isCapital: boolean,
  pop: number,
  r: () => number
): City {
  return createCityRecord({ id, name, x, y, owner, isCapital, pop, rng: r });
}

function makeDeposit(
  type: RawResourceType,
  terrain: TerrainType,
  r: () => number,
  forcedRichness?: 1 | 2 | 3
): ResourceDeposit {
  const roll = r();
  const richness: 1 | 2 | 3 = forcedRichness ?? (roll < 0.34 ? 1 : roll < 0.78 ? 2 : 3);
  const diffRoll = r() + (terrain === 4 ? 0.2 : terrain === 2 ? 0.08 : -0.08);
  const difficulty: 1 | 2 | 3 = diffRoll < 0.3 ? 1 : diffRoll < 0.74 ? 2 : 3;

  const baseReserves: Record<RawResourceType, number> = {
    iron: 28000,
    water: 42000,
    coal: 26000,
    oil: 22000,
    rare: 15000,
    uranium: 12000,
  };
  const reserves = Math.round(
    baseReserves[type] * RICHNESS_RESERVES_MULT[richness] * (0.85 + r() * 0.3)
  );
  return { type, richness, difficulty, reserves, maxReserves: reserves };
}

function makeRuins(
  r: () => number,
  tier: 'capital' | 'city' | 'wild',
  densityMult = 1
): RuinsDeposit {
  const baseMult = tier === 'capital' ? 1.25 : tier === 'city' ? 1.0 : 0.9;
  const mult = baseMult * 10 * Math.max(0.04, densityMult);
  const credits = Math.round((380 + r() * 400) * mult);
  const steel = Math.round((300 + r() * 340) * mult);
  const iron = Math.round(steel * 1.5);
  const fuel = Math.round((160 + r() * 240) * mult);
  const rare = Math.round((50 + r() * 80) * mult);
  const water = Math.round((24 + r() * 26) * mult);
  const food = Math.round((24 + r() * 26) * mult);
  const hitech = Math.round((18 + r() * 22) * mult);
  return {
    credits,
    steel,
    iron,
    fuel,
    rare,
    water,
    food,
    hitech,
    maxTotal: credits + steel + iron + fuel + rare + water + food + hitech,
  };
}

// ---------------------------------------------------------------------------
// Pass 1 helpers: tectonics / elevation
// ---------------------------------------------------------------------------

const LIQUID_SHARE_BY_CLASS: Record<PlanetClass, [number, number, number]> = {
  terran: [0.08, 0.19, 0.36],
  desert: [0, 0.03, 0.1],
  volcanic: [0.05, 0.11, 0.22],
  oceanic: [0.38, 0.55, 0.72],
  ice: [0.04, 0.11, 0.24],
  barren: [0, 0.01, 0.05],
  jungle: [0.08, 0.19, 0.34],
  toxic: [0.05, 0.13, 0.26],
};

const CLASS_TECTONIC_MULT: Record<PlanetClass, number> = {
  terran: 1,
  desert: 1.1,
  volcanic: 1.35,
  oceanic: 0.7,
  ice: 0.9,
  barren: 1.15,
  jungle: 0.9,
  toxic: 1,
};

const CLASS_CANYON_MULT: Record<PlanetClass, number> = {
  terran: 1,
  desert: 1.6,
  volcanic: 1.4,
  oceanic: 0.5,
  ice: 0.8,
  barren: 1.3,
  jungle: 0.7,
  toxic: 1.2,
};

const CLASS_MOUNTAIN_BIAS: Record<PlanetClass, number> = {
  terran: 0,
  desert: 0.01,
  volcanic: 0.04,
  oceanic: -0.03,
  ice: 0.01,
  barren: 0.02,
  jungle: 0,
  toxic: 0.01,
};

const AGE_TECTONIC_MULT: Record<PlanetAge, number> = {
  young: 1.25,
  mature: 1,
  ancient: 0.75,
  primordial: 1.1,
};

const AGE_RUIN_MULT: Record<PlanetAge, number> = {
  young: 0.85,
  mature: 1,
  ancient: 1.2,
  primordial: 1.05,
};

const AGE_DEPOSIT_MULT: Record<PlanetAge, number> = {
  young: 0.9,
  mature: 1,
  ancient: 1.2,
  primordial: 1.05,
};

const CLASS_DEPOSIT_MULT: Record<PlanetClass, Partial<Record<RawResourceType, number>>> = {
  terran: {},
  desert: { oil: 1.2, rare: 1.1, water: 0.6 },
  volcanic: { iron: 1.2, rare: 1.25, uranium: 1.1 },
  oceanic: { oil: 1.2, water: 1.1, coal: 0.8 },
  ice: { water: 0.8, coal: 1.1, rare: 1.05 },
  barren: { iron: 1.15, uranium: 1.25, coal: 0.8 },
  jungle: { coal: 1.15, oil: 1.1, rare: 0.85 },
  toxic: { uranium: 1.15, rare: 1.1, oil: 0.9 },
};

// ---------------------------------------------------------------------------
// Pass 3 helpers: hydrology
// ---------------------------------------------------------------------------

interface HydrologyResult {
  riverEdges: string[];
  shapes: Array<'lake' | 'dry_channel' | undefined>;
  frozen: boolean[];
  distanceToCoast: number[];
  systemCount: number;
  frozenEdges: number;
  dryChannels: number;
  lakes: number;
}

function generateHydrology(
  width: number,
  height: number,
  terrains: TerrainType[],
  elev: number[],
  planet: ResolvedPlanet,
  waterLevel: 0 | 1 | 2,
  scale: number,
  protectedTiles: Set<number>,
  rng: () => number
): HydrologyResult {
  const shapes: Array<'lake' | 'dry_channel' | undefined> = new Array(width * height).fill(
    undefined
  );
  const frozen = new Array<boolean>(width * height).fill(false);
  const riverSet = new Set<string>();
  const riverTiles = new Set<number>();
  const waterLiquid = planet.liquidKind === 'water';
  const vacuum = waterLiquid && planet.atmosphere === 'none';
  const frozenWorld =
    waterLiquid &&
    (planet.baseTemperatureC < -5 || planet.seasonTemperatures.some((t) => t < 0));
  const openLiquidAllowed =
    !(waterLiquid && planet.atmosphere === 'none');

  let systemCount = 0;
  let dryChannels = 0;
  let lakes = 0;

  if (!vacuum) {
    const baseTarget = [2, 3, 5][waterLevel];
    const moistureFactor = 0.4 + planet.moisture * 1.2;
    const targetRivers = Math.max(
      1,
      Math.round(baseTarget * scale * moistureFactor)
    );

    const candidates: { x: number; y: number; score: number }[] = [];
    const highElevation = quantile(elev, 0.85);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const terrain = terrains[idx];
        if (terrain === 0 || terrain === 3) continue;
        const ridgeBonus = terrain === 4 ? 0.2 : terrain === 2 ? 0.1 : 0;
        const isSource =
          terrain === 4 || terrain === 2 || elev[idx] >= highElevation;
        if (!isSource) continue;
        candidates.push({ x, y, score: elev[idx] + ridgeBonus });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const topPool = candidates.slice(
      0,
      Math.max(12, Math.floor(candidates.length * 0.35))
    );

    const sources: [number, number][] = [];
    let attempts = 0;
    const canConvertToLake = (idx: number): boolean => {
      if (!openLiquidAllowed) return false;
      if (terrains[idx] === 0) return false;
      if (protectedTiles.has(idx)) return false;
      return true;
    };

    while (sources.length < targetRivers && attempts++ < 80 && topPool.length > 0) {
      const pick = topPool[Math.floor(rng() * topPool.length)];
      if (
        sources.some(
          ([sx, sy]) => hexDistance(sx, sy, pick.x, pick.y, width) < 4
        )
      ) {
        continue;
      }
      sources.push([pick.x, pick.y]);

      let cur = pick.y * width + pick.x;
      const pathVisited = new Set<number>([cur]);
      let addedEdge = false;

      for (let step = 0; step < width * height + 16; step++) {
        if (terrains[cur] === 0) break;
        const cx = cur % width;
        const cy = (cur / width) | 0;
        const neighbors = getNeighbors(cx, cy, width, height);
        let best: { idx: number; elev: number; liquid: boolean } | null = null;
        for (const [nx, ny] of neighbors) {
          const ni = ny * width + nx;
          if (pathVisited.has(ni)) continue;
          const liquid = terrains[ni] === 0;
          const lower = liquid || elev[ni] < elev[cur] - 1e-9;
          if (!lower) continue;
          const score = elev[ni] + (liquid ? -0.05 : 0) + (rng() - 0.5) * 1e-4;
          if (!best || score < best.elev) {
            best = { idx: ni, elev: score, liquid };
          }
        }

        if (best) {
          if (best.liquid) {
            const [nx, ny] = [best.idx % width, (best.idx / width) | 0];
            const ek = riverEdgeKey(cx, cy, nx, ny);
            if (!riverSet.has(ek)) {
              riverSet.add(ek);
              addedEdge = true;
            }
            riverTiles.add(cur);
            riverTiles.add(best.idx);
            break;
          }

          const [nx, ny] = [best.idx % width, (best.idx / width) | 0];
          const ek = riverEdgeKey(cx, cy, nx, ny);
          if (riverSet.has(ek)) {
            // Merged into an existing river network, which already has a valid drain.
            riverTiles.add(cur);
            break;
          }
          riverSet.add(ek);
          addedEdge = true;
          riverTiles.add(cur);
          riverTiles.add(best.idx);
          pathVisited.add(best.idx);
          cur = best.idx;
          continue;
        }

        // No downhill outlet: terminate in a lake or a dry channel, never "nowhere".
        if (canConvertToLake(cur)) {
          terrains[cur] = 0;
          shapes[cur] = 'lake';
          lakes++;
        } else {
          shapes[cur] = 'dry_channel';
          dryChannels++;
        }
        riverTiles.add(cur);
        break;
      }

      if (addedEdge) systemCount++;
    }
  }

  if (frozenWorld) {
    for (let i = 0; i < terrains.length; i++) {
      if (terrains[i] === 0 || riverTiles.has(i)) frozen[i] = true;
    }
  }

  lakes = 0;
  dryChannels = 0;
  for (const shape of shapes) {
    if (shape === 'lake') lakes++;
    else if (shape === 'dry_channel') dryChannels++;
  }

  const riverEdges = Array.from(riverSet);
  const frozenEdges = frozenWorld ? riverEdges.length : 0;

  // Distance to nearest liquid tile (BFS). If a world has no liquid at all,
  // distance is reported as a large inland value rather than 0.
  const distanceToCoast = new Array<number>(width * height).fill(-1);
  {
    const queue: number[] = [];
    for (let i = 0; i < terrains.length; i++) {
      if (terrains[i] === 0) {
        distanceToCoast[i] = 0;
        queue.push(i);
      }
    }
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const cx = cur % width;
      const cy = (cur / width) | 0;
      const d = distanceToCoast[cur] + 1;
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        const ni = ny * width + nx;
        if (distanceToCoast[ni] === -1) {
          distanceToCoast[ni] = d;
          queue.push(ni);
        }
      }
    }
    const noCoastDistance = Math.max(width, height) + 1;
    for (let i = 0; i < distanceToCoast.length; i++) {
      if (distanceToCoast[i] < 0) distanceToCoast[i] = noCoastDistance;
    }
  }

  return {
    riverEdges,
    shapes,
    frozen,
    distanceToCoast,
    systemCount,
    frozenEdges,
    dryChannels,
    lakes,
  };
}

// ---------------------------------------------------------------------------
// Pass 1 helpers: edge-based canyon fissures
// ---------------------------------------------------------------------------

interface CanyonEdgeCandidate {
  ek: string;
  p1x: number;
  p1y: number;
  p2x: number;
  p2y: number;
  v1Key: string;
  v2Key: string;
}

/**
 * Generates canyon fissures as chains of hex EDGES (not hex tiles).
 * A canyon blocks crossings between neighboring hexes while leaving both
 * hexes themselves passable.
 */
function generateCanyonEdgeChains(
  width: number,
  height: number,
  terrains: TerrainType[],
  planet: ResolvedPlanet,
  ageTectonic: number,
  ruggednessLevel: 0 | 1 | 2,
  scale: number,
  rng: () => number
): Set<string> {
  const canyonBase = [1, 2, 3][ruggednessLevel];
  const canyonCount = Math.max(
    1,
    Math.round(
      canyonBase * scale * CLASS_CANYON_MULT[planet.planetClass] * ageTectonic
    )
  );
  const wrapW = wrapWorldWidth(width);
  const normVKey = (x: number, y: number): string => {
    const nx = ((x % wrapW) + wrapW) % wrapW;
    return `${Math.round(nx * 2)},${Math.round(y * 2)}`;
  };

  const edges: CanyonEdgeCandidate[] = [];
  const seen = new Set<string>();
  for (let y = 0; y < height; y++) {
    const dirs = DIRS_ODD_R[y & 1];
    for (let x = 0; x < width; x++) {
      const tA = terrains[y * width + x];
      if (tA === 0) continue;
      for (let e = 0; e < 6; e++) {
        const [dx, dy] = dirs[EDGE_TO_DIR[e]];
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        const nx = wrapX(x + dx, width);
        const tB = terrains[ny * width + nx];
        if (tB === 0) continue;
        if (tA === 4 && tB === 4) continue;
        const ek = riverEdgeKey(x, y, nx, ny);
        if (seen.has(ek)) continue;
        seen.add(ek);

        const [cx, cy] = hexCenter(x, y);
        const a1 = (Math.PI / 180) * (60 * e - 30);
        const a2 = (Math.PI / 180) * (60 * ((e + 1) % 6) - 30);
        const p1x = cx + HEX_SIZE * Math.cos(a1);
        const p1y = cy + HEX_SIZE * Math.sin(a1);
        const p2x = cx + HEX_SIZE * Math.cos(a2);
        const p2y = cy + HEX_SIZE * Math.sin(a2);
        edges.push({
          ek,
          p1x,
          p1y,
          p2x,
          p2y,
          v1Key: normVKey(p1x, p1y),
          v2Key: normVKey(p2x, p2y),
        });
      }
    }
  }
  if (edges.length === 0) return new Set<string>();

  const byVertex = new Map<string, number[]>();
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    for (const vk of [e.v1Key, e.v2Key]) {
      const arr = byVertex.get(vk);
      if (arr) arr.push(i);
      else byVertex.set(vk, [i]);
    }
  }

  const canyonSet = new Set<string>();
  const otherVertexKey = (edge: CanyonEdgeCandidate, vk: string): string =>
    edge.v1Key === vk ? edge.v2Key : edge.v1Key;
  const pointAtVertex = (
    edge: CanyonEdgeCandidate,
    vk: string
  ): { x: number; y: number } =>
    edge.v1Key === vk
      ? { x: edge.p1x, y: edge.p1y }
      : { x: edge.p2x, y: edge.p2y };

  const extendChain = (
    startIdx: number,
    startVk: string,
    maxSteps: number
  ): void => {
    let ei = startIdx;
    let vk = startVk;
    for (let step = 0; step < maxSteps; step++) {
      const curEdge = edges[ei];
      const nextVk = otherVertexKey(curEdge, vk);
      const curPt = pointAtVertex(curEdge, vk);
      const otherPt = pointAtVertex(curEdge, nextVk);
      const arriveLen = Math.hypot(curPt.x - otherPt.x, curPt.y - otherPt.y) || 1;
      const arriveX = (curPt.x - otherPt.x) / arriveLen;
      const arriveY = (curPt.y - otherPt.y) / arriveLen;
      const incident = byVertex.get(vk) ?? [];
      let bestIdx = -1;
      let bestScore = -Infinity;
      for (const candIdx of incident) {
        if (candIdx === ei) continue;
        const cand = edges[candIdx];
        if (canyonSet.has(cand.ek)) continue;
        const outPt = pointAtVertex(cand, otherVertexKey(cand, vk));
        const outLen = Math.hypot(outPt.x - curPt.x, outPt.y - curPt.y) || 1;
        const outX = (outPt.x - curPt.x) / outLen;
        const outY = (outPt.y - curPt.y) / outLen;
        const score = arriveX * outX + arriveY * outY + rng() * 0.55;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = candIdx;
        }
      }
      if (bestIdx < 0 || bestScore < -0.15) break;
      const chosen = edges[bestIdx];
      canyonSet.add(chosen.ek);
      vk = otherVertexKey(chosen, vk);
      ei = bestIdx;
    }
  };

  for (let i = 0; i < canyonCount; i++) {
    let startIdx = -1;
    for (let tries = 0; tries < 60; tries++) {
      const candidate = Math.floor(rng() * edges.length);
      if (!canyonSet.has(edges[candidate].ek)) {
        startIdx = candidate;
        break;
      }
    }
    if (startIdx < 0) break;
    const startEdge = edges[startIdx];
    canyonSet.add(startEdge.ek);
    const targetLen = 5 + Math.floor(rng() * 8);
    const firstHalf = Math.max(1, Math.floor((targetLen - 1) / 2));
    extendChain(startIdx, startEdge.v2Key, firstHalf);
    extendChain(startIdx, startEdge.v1Key, targetLen - 1 - firstHalf);
  }
  return canyonSet;
}

function isCanyonPassableTile(terrain: TerrainType): boolean {
  return terrain !== 0 && terrain !== 3 && terrain !== 4;
}

/** Guarantees capitals/neutrals stay connected after carving canyon edges. */
function ensureCanyonConnectivity(
  width: number,
  height: number,
  terrains: TerrainType[],
  anchors: [number, number][],
  canyonSet: Set<string>
): void {
  if (anchors.length === 0) return;
  const bfs = (
    start: [number, number],
    allowCanyon: boolean
  ): Set<string> => {
    const seen = new Set<string>([hexKey(start[0], start[1])]);
    const queue: [number, number][] = [start];
    let head = 0;
    while (head < queue.length) {
      const [cx, cy] = queue[head++];
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        if (!isCanyonPassableTile(terrains[ny * width + nx])) continue;
        const nk = hexKey(nx, ny);
        if (seen.has(nk)) continue;
        if (!allowCanyon && isCanyonEdgeBetween(canyonSet, cx, cy, nx, ny)) continue;
        seen.add(nk);
        queue.push([nx, ny]);
      }
    }
    return seen;
  };

  let reachable = bfs(anchors[0], false);
  for (const target of anchors) {
    const targetKey = hexKey(target[0], target[1]);
    if (reachable.has(targetKey)) continue;
    if (!isCanyonPassableTile(terrains[target[1] * width + target[0]])) continue;

    const prev = new Map<string, { from: string; edge: string }>();
    const seen = new Set<string>([targetKey]);
    const queue: [number, number][] = [target];
    let head = 0;
    let endKey: string | null = null;
    while (head < queue.length && !endKey) {
      const [cx, cy] = queue[head++];
      const ck = hexKey(cx, cy);
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        if (!isCanyonPassableTile(terrains[ny * width + nx])) continue;
        const nk = hexKey(nx, ny);
        if (seen.has(nk)) continue;
        seen.add(nk);
        prev.set(nk, {
          from: ck,
          edge: riverEdgeKey(cx, cy, nx, ny),
        });
        if (reachable.has(nk)) {
          endKey = nk;
          break;
        }
        queue.push([nx, ny]);
      }
    }
    if (endKey) {
      let cur = endKey;
      while (cur !== targetKey) {
        const step = prev.get(cur);
        if (!step) break;
        canyonSet.delete(step.edge);
        cur = step.from;
      }
    }
    reachable = bfs(anchors[0], false);
  }
}

// ---------------------------------------------------------------------------
// Pass 4 helpers: fertility
// ---------------------------------------------------------------------------

function computeFertilityValue(
  planet: ResolvedPlanet,
  terrain: TerrainType,
  cover: CoverType,
  moisture: number,
  temperature: number,
  distanceToCoast: number,
  hasRiver: boolean,
  hasWaterDeposit: boolean,
  hazards: TileHazards
): number {
  const base = getDefaultFertility(terrain, cover);
  if (base <= 0) return 0;

  const baselineTerran =
    planet.planetClass === 'terran' &&
    planet.rhl === 0 &&
    planet.bhl === 0 &&
    planet.waterQuality === 'fresh' &&
    planet.moisture === 0.5 &&
    planet.precipitation === 0.5 &&
    planet.baseTemperatureC === 14;
  if (baselineTerran) {
    return roundTo(base, 4);
  }

  const classBase: Record<PlanetClass, number> = {
    terran: 1,
    desert: 0.55,
    volcanic: 0.35,
    oceanic: 1.05,
    ice: 0.3,
    barren: 0.12,
    jungle: 1.15,
    toxic: 0.65,
  };

  let mult = 1;
  mult *= classBase[planet.planetClass];
  const wetness = clamp01(planet.precipitation * 0.7 + moisture * 0.3);
  mult *= 0.25 + wetness * 1.15;

  const tempFactor =
    temperature < -10
      ? 0.1
      : temperature < 0
        ? 0.35
        : temperature > 40
          ? 0.25
          : temperature > 32
            ? 0.6
            : 1;
  mult *= tempFactor;

  const hazardPenalty = clamp(
    1 -
      hazards.rad * 0.45 -
      hazards.toxin * 0.35 -
      hazards.acid * 0.25 -
      hazards.volcanic * 0.15,
    0.2,
    1
  );
  mult *= hazardPenalty;
  mult *= planet.waterQuality === 'toxic' ? 0.45 : planet.waterQuality === 'brackish' ? 0.8 : 1;

  const nearWater = hasRiver || distanceToCoast <= 1 || hasWaterDeposit;
  if (nearWater) mult += 0.12;

  const extremeHeatDry =
    planet.baseTemperatureC >= EXTREME_HEAT_TEMPERATURE_C &&
    planet.precipitation <= 0.05;
  if (extremeHeatDry) {
    const oasis = hasRiver || distanceToCoast <= 2 || hasWaterDeposit;
    mult *= oasis ? 0.75 : 0.12;
    if (oasis) mult = Math.max(mult, 0.35);
  }

  return roundTo(clamp(base * mult, 0, 1.5), 4);
}

function chooseInitialCover(
  terrain: TerrainType,
  rank: number,
  temperature: number,
  polar: boolean,
  dryThreshold: number,
  wetThreshold: number,
  iceThreshold: number
): CoverType {
  if (terrain === 0) return 'none';
  const iceCompatible = isCoverCompatible(terrain, 'ice');
  if (iceCompatible && (polar || temperature <= iceThreshold)) return 'ice';
  if (isCoverCompatible(terrain, 'arid') && rank < dryThreshold) return 'arid';
  if (
    (terrain === 1 || terrain === 2) &&
    isCoverCompatible(terrain, 'forest') &&
    rank > wetThreshold
  ) {
    return 'forest';
  }
  return 'none';
}

// ---------------------------------------------------------------------------
// Main generator
// ---------------------------------------------------------------------------

export function generatePlanetWorld(config: PlanetConfig): GeneratedWorld {
  const resolved = resolvePlanetConfig(config);
  const baseClampedFields = [...resolved.clampedFields];

  const failedSeeds: number[] = [];
  let attemptSeed = config.seed >>> 0;
  const maxAttempts = 4;
  let lastWorld: GeneratedWorld | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const world = buildPlanetWorldAttempt(
      config,
      resolved.planet,
      attemptSeed,
      baseClampedFields
    );
    lastWorld = world;

    const startsOk = world.report.startChecks.every((check) => check.ok);
    const connected = world.report.unreachableSpawns.length === 0;
    if (startsOk && connected) {
      world.report.rerolledSeeds = [...failedSeeds];
      return world;
    }

    failedSeeds.push(attemptSeed);
    if (attempt + 1 < maxAttempts) {
      attemptSeed = deriveRerollSeed(config.seed >>> 0, attempt + 1);
    }
  }

  // All candidates failed validation: return the last candidate and keep
  // explicit failure records in the report.
  const world = lastWorld!;
  world.report.rerolledSeeds = [...failedSeeds];
  return world;
}

function buildPlanetWorldAttempt(
  config: PlanetConfig,
  planet: ResolvedPlanet,
  attemptSeed: number,
  baseClampedFields: PlanetClampedField[]
): GeneratedWorld {
  const waterLevel: 0 | 1 | 2 = config.water ?? 1;
  const ruggednessLevel: 0 | 1 | 2 = config.ruggedness ?? 1;
  const [width, height] = MAP_SIZES[config.size];
  const totalTiles = width * height;
  const scale = totalTiles / 330;
  const polarRows = Math.max(1, Math.round(height * 0.14));
  const northY = Math.max(3, polarRows + 1);
  const southY = Math.min(height - 4, height - polarRows - 2);
  const effectivePreFallPop = clampPreFallPopulation(config.preFallPopulation);
  const preFallT = preFallPopulationFactor(effectivePreFallPop);

  const streams = createPlanetRngStreams(attemptSeed);
  const terrainRng = streams.terrain;
  const hydrologyRng = streams.hydrology;
  const resourcesRng = streams.resources;
  const coverRng = streams.cover;
  const hazardsRng = streams.hazards;
  const legacyRng = createRng((attemptSeed ^ 0x51f15e3b) >>> 0);
  const ruinsRng = createRng((attemptSeed ^ 0x6b2f91d3) >>> 0);
  const roadsRng = createRng((attemptSeed ^ 0x2c8a47e5) >>> 0);

  const clampedFields: PlanetClampedField[] = [...baseClampedFields];
  const preset = PLANET_CLASS_PRESETS[planet.planetClass];
  const isPolarBand = (y: number) => y < polarRows || y >= height - polarRows;

  // =======================================================================
  // PASS 1 — Tectonics and elevation
  // =======================================================================
  const rawElev = Array.from({ length: totalTiles }, terrainRng);
  const rawRidge = Array.from({ length: totalTiles }, terrainRng);
  const elevNoise = smoothGrid(rawElev, width, height, 3);
  const ridgeNoise = smoothGrid(rawRidge, width, height, 1);
  let elev = elevNoise.map(
    (value, index) => value * 0.82 + ridgeNoise[index] * 0.18
  );

  const openLiquidAllowed = !(
    planet.atmosphere === 'none' && planet.liquidKind === 'water'
  );
  const liquidShare = openLiquidAllowed
    ? LIQUID_SHARE_BY_CLASS[planet.planetClass][waterLevel]
    : 0;
  const eWater = liquidShare > 0 ? quantile(elev, liquidShare) : -1;

  const ageTectonic = AGE_TECTONIC_MULT[planet.planetAge];
  const classTectonic = CLASS_TECTONIC_MULT[planet.planetClass];
  const highGravity = planet.gravity > HIGH_GRAVITY_RIDGE_LIMIT;

  let hillQuantile = [0.9, 0.79, 0.68][ruggednessLevel];
  let mountainQuantile =
    [0.97, 0.92, 0.87][ruggednessLevel] -
    CLASS_MOUNTAIN_BIAS[planet.planetClass] -
    (planet.planetAge === 'young'
      ? 0.02
      : planet.planetAge === 'ancient'
        ? -0.025
        : planet.planetAge === 'primordial'
          ? 0.01
          : 0);
  mountainQuantile = clamp(mountainQuantile, 0.55, 0.99);
  hillQuantile = clamp(hillQuantile, 0.4, 0.96);
  if (highGravity) {
    // High gravity compresses peak relief / ridge heights.
    mountainQuantile = clamp(mountainQuantile + 0.03, 0.55, 0.995);
    hillQuantile = clamp(hillQuantile + 0.01, 0.4, 0.97);
  }
  const eHills = quantile(elev, hillQuantile);
  const eMount = quantile(elev, mountainQuantile);

  const terrains: TerrainType[] = elev.map((value) => {
    if (value < eWater) return 0;
    if (value > eMount) return 4;
    if (value > eHills) return 2;
    return 1;
  });

  const maxElevationBefore = elev.length > 0 ? Math.max(...elev) : 0;
  if (highGravity) {
    elev = elev.map((value) => 0.5 + (value - 0.5) * 0.82);
    const maxElevationAfter = elev.length > 0 ? Math.max(...elev) : 0;
    clampedFields.push({
      field: 'ridgeHeight',
      from: roundTo(maxElevationBefore, 3),
      to: roundTo(maxElevationAfter, 3),
      reason: 'Высокая гравитация зажимает пиковые высоты и хребты',
    });
  }
  // Impassable mountain chains.
  const mountainChainCount = Math.max(
    1,
    Math.round(
      [2, 4, 7][ruggednessLevel] * scale * classTectonic * ageTectonic
    )
  );
  for (let i = 0; i < mountainChainCount; i++) {
    let x = Math.floor(terrainRng() * width);
    let y = Math.floor(terrainRng() * height);
    let d = Math.floor(terrainRng() * 6);
    for (let len = 5 + Math.floor(terrainRng() * 8); len > 0; len--) {
      const idx = y * width + x;
      if (terrains[idx] !== 0) terrains[idx] = 4;
      const dir = DIRS_ODD_R[y & 1][d];
      const nx = wrapX(x + dir[0], width);
      const ny = y + dir[1];
      if (ny < 0 || ny >= height) break;
      x = nx;
      y = ny;
      if (terrainRng() < 0.35) d = (d + (terrainRng() < 0.5 ? 1 : 5)) % 6;
    }
  }

  // Craters.
  const craterCount = Math.max(
    1,
    Math.round(
      [1, 2, 4][ruggednessLevel] * scale * classTectonic * ageTectonic
    )
  );
  for (let i = 0; i < craterCount; i++) {
    const cx = Math.floor(terrainRng() * width);
    const cy = 2 + Math.floor(terrainRng() * Math.max(1, height - 4));
    const gap = Math.floor(terrainRng() * 6);
    let k = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (hexDistance(x, y, cx, cy, width) === 2 && k++ % 6 !== gap) {
          const idx = y * width + x;
          if (terrains[idx] !== 0 && terrains[idx] !== 3) terrains[idx] = 4;
        }
      }
    }
  }

  // Fault corridors / canyons: edge-based fissures along fault lines.
  const canyonEdgeSet = generateCanyonEdgeChains(
    width,
    height,
    terrains,
    planet,
    ageTectonic,
    ruggednessLevel,
    scale,
    terrainRng
  );

  // Polar land shelves become plains (ice cover is applied in pass 5).
  for (let y = 0; y < height; y++) {
    if (!isPolarBand(y)) continue;
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (terrains[idx] !== 0) terrains[idx] = 1;
    }
  }

  // Pick seeded-random capital positions on passable plains, keeping factions apart.
  const capitalCandidates: [number, number][] = [];
  for (let y = northY; y <= southY; y++) {
    for (let x = 0; x < width; x++) {
      const terrain = terrains[y * width + x];
      if (terrain === 0 || terrain === 3 || terrain === 4) continue;
      capitalCandidates.push([x, y]);
    }
  }
  if (capitalCandidates.length < config.players) {
    for (let y = northY; y <= southY; y++) {
      for (let x = 0; x < width; x++) {
        if (capitalCandidates.some(([cx, cy]) => cx === x && cy === y)) continue;
        capitalCandidates.push([x, y]);
      }
    }
  }
  for (let i = capitalCandidates.length - 1; i > 0; i--) {
    const j = Math.floor(terrainRng() * (i + 1));
    [capitalCandidates[i], capitalCandidates[j]] = [
      capitalCandidates[j],
      capitalCandidates[i],
    ];
  }
  const capitals: [number, number][] = [];
  const minCapitalDistance = Math.max(4, Math.floor(Math.min(width, height) * 0.3));
  for (const candidate of capitalCandidates) {
    if (capitalCandidates.length === 0) break;
    if (
      capitals.every(
        ([x, y]) =>
          hexDistance(x, y, candidate[0], candidate[1], width) >= minCapitalDistance
      )
    ) {
      capitals.push(candidate);
      if (capitals.length >= config.players) break;
    }
  }
  while (capitals.length < config.players) {
    const candidate =
      capitalCandidates.find(
        ([x, y]) => !capitals.some(([cx, cy]) => cx === x && cy === y)
      ) ??
      ([Math.floor(width / 2), Math.floor(height / 2)] as [number, number]);
    if (!capitals.some(([cx, cy]) => cx === candidate[0] && cy === candidate[1])) {
      capitals.push(candidate);
    } else {
      break;
    }
  }
  const activeCaps = capitals;

  // Guarantee passable plains at each capital and open an escape route.
  for (const [cx, cy] of activeCaps) {
    const idx = cy * width + cx;
    terrains[idx] = 1;
    const nbs = getNeighbors(cx, cy, width, height);
    for (const [nx, ny] of nbs) {
      const ni = ny * width + nx;
      const terrain = terrains[ni];
      if (terrain === 4 || terrain === 0 || terrain === 3) {
        terrains[ni] = 1;
      }
    }
    const hasPlainsNear = nbs.some(
      ([nx, ny]) => terrains[ny * width + nx] === 1
    );
    if (!hasPlainsNear && nbs[1]) {
      const ni = nbs[1][1] * width + nbs[1][0];
      terrains[ni] = 1;
    }
  }

  // Neutral cities.
  const neutralSpots: [number, number][] = [];
  const isPassableTerrain = (idx: number) => {
    const terrain = terrains[idx];
    return terrain !== 0 && terrain !== 3 && terrain !== 4;
  };
  const basePassableAt = (idx: number) => {
    if (!isPassableTerrain(idx)) return false;
    const y = (idx / width) | 0;
    if (isPolarBand(y)) return false;
    return true;
  };
  let tries = 0;
  const targetNeutral = config.noNeutrals ? 0 : Math.round(5 * scale);
  while (neutralSpots.length < targetNeutral && tries++ < 600) {
    const x = Math.floor(terrainRng() * width);
    const y = Math.floor(terrainRng() * height);
    const idx = y * width + x;
    if (!basePassableAt(idx)) continue;
    if (
      [...activeCaps, ...neutralSpots].some(
        ([px, py]) => hexDistance(x, y, px, py, width) < 5
      )
    ) {
      continue;
    }
    neutralSpots.push([x, y]);
  }

  // Ensure passable connectivity across all capitals and neutral cities.
  const flood = () => {
    const seen = new Set<string>([
      hexKey(activeCaps[0][0], activeCaps[0][1]),
    ]);
    const queue: [number, number][] = [activeCaps[0]];
    while (queue.length) {
      const [cx, cy] = queue.shift()!;
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        const k = hexKey(nx, ny);
        if (!seen.has(k) && isPassableTerrain(ny * width + nx)) {
          seen.add(k);
          queue.push([nx, ny]);
        }
      }
    }
    return seen;
  };

  let connected = flood();
  for (const target of [...activeCaps.slice(1), ...neutralSpots]) {
    if (connected.has(hexKey(target[0], target[1]))) continue;
    const prev = new Map<string, [number, number] | null>([
      [hexKey(target[0], target[1]), null],
    ]);
    const queue: [number, number][] = [target];
    let end: [number, number] | null = null;
    while (queue.length && !end) {
      const cur = queue.shift()!;
      for (const p of getNeighbors(cur[0], cur[1], width, height)) {
        const k = hexKey(p[0], p[1]);
        if (prev.has(k)) continue;
        prev.set(k, cur);
        if (connected.has(k)) {
          end = p;
          break;
        }
        queue.push(p);
      }
    }
    if (end) {
      let c: [number, number] | null = end;
      while (c) {
        const idx = c[1] * width + c[0];
        if (!isPassableTerrain(idx)) {
          terrains[idx] = terrainRng() < 0.5 ? 1 : 2;
        }
        c = prev.get(hexKey(c[0], c[1])) ?? null;
      }
    }
    connected = flood();
  }

  // =======================================================================
  // PASS 2 — Climate and seasons
  // =======================================================================
  const rawMoisture = Array.from({ length: totalTiles }, hydrologyRng);
  const rawPrecipNoise = Array.from({ length: totalTiles }, hydrologyRng);
  const smoothMoisture = smoothGrid(rawMoisture, width, height, 2);

  // Prevailing wind advection + orographic rain shadow.
  const windMoisture = smoothMoisture.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const idx = y * width + x;
      const upwind = y * width + (x - 1);
      windMoisture[idx] = windMoisture[idx] * 0.72 + smoothMoisture[upwind] * 0.28;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const idx = y * width + x;
      const upwind = y * width + (x - 1);
      if (elev[idx] < elev[upwind] - 0.05) {
        windMoisture[idx] *= 0.75; // Rain shadow downwind of a ridge
      }
    }
  }
  const climateRank = rankNormalize(windMoisture);
  const precipRank = rankNormalize(smoothGrid(rawPrecipNoise, width, height, 1));

  const dryFraction = clamp01(
    0.22 +
      (0.5 - planet.moisture) * 0.9 +
      preset.coverWeights.arid * 0.25
  );
  const forestFraction = clamp01(
    preset.coverWeights.forest * (0.65 + planet.moisture * 0.7)
  );
  const swampFraction = clamp01(
    preset.coverWeights.swamp * (0.5 + planet.moisture * 0.6)
  );
  const dryThreshold = dryFraction;
  const wetThreshold = 1 - forestFraction;
  const swampThreshold = 1 - clamp(swampFraction * 2 + 0.05, 0, 0.65);
  const iceThreshold = planet.planetClass === 'ice' ? 4 : -6;
  const vacuum = planet.atmosphere === 'none';

  const temperatures = new Array<number>(totalTiles);
  const moistures = new Array<number>(totalTiles);
  const precipitations = new Array<number>(totalTiles);
  for (let y = 0; y < height; y++) {
    const latNorm =
      height > 1 ? Math.abs(y - (height - 1) / 2) / ((height - 1) / 2) : 0;
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const altitudeLapse = Math.max(0, elev[idx] - 0.55) * 16;
      temperatures[idx] = roundTo(
        clamp(planet.baseTemperatureC + 10 - 40 * latNorm - altitudeLapse, -90, 95),
        1
      );
      moistures[idx] = vacuum
        ? 0
        : roundTo(clamp01(planet.moisture + (climateRank[idx] - 0.5) * 0.7), 4);
      precipitations[idx] = vacuum
        ? 0
        : roundTo(
            clamp01(planet.precipitation * (0.6 + 0.8 * precipRank[idx])),
            4
          );
    }
  }

  // =======================================================================
  // PASS 3 — Hydrology
  // =======================================================================
  const hydrologyProtected = new Set<number>();
  for (const [cx, cy] of [...activeCaps, ...neutralSpots]) {
    hydrologyProtected.add(cy * width + cx);
  }
  const hydrology = generateHydrology(
    width,
    height,
    terrains,
    elev,
    planet,
    waterLevel,
    scale,
    hydrologyProtected,
    hydrologyRng
  );
  const riverEdges = hydrology.riverEdges;
  const riverSet = new Set(riverEdges);
  const shapes = hydrology.shapes;
  const distanceToCoast = hydrology.distanceToCoast;

  // Reconcile canyon fissures with hydrology: never run along a river edge,
  // touch liquid lakes created in pass 3, or split the starting anchors.
  for (const ek of Array.from(canyonEdgeSet)) {
    const [aStr, bStr] = ek.split('|');
    const [ax, ay] = aStr.split(',').map(Number);
    const [bx, by] = bStr.split(',').map(Number);
    const tA = terrains[ay * width + ax];
    const tB = terrains[by * width + bx];
    if (
      riverSet.has(ek) ||
      !isCanyonPassableTile(tA) ||
      !isCanyonPassableTile(tB)
    ) {
      canyonEdgeSet.delete(ek);
    }
  }
  ensureCanyonConnectivity(
    width,
    height,
    terrains,
    [...activeCaps, ...neutralSpots],
    canyonEdgeSet
  );
  const canyonEdges = Array.from(canyonEdgeSet);

  // =======================================================================
  // PASS 4 — Resources, timber, fertility, ruins
  // =======================================================================
  const tiles: HexTile[] = [];
  for (let y = 0; y < height; y++) {
    const polar = isPolarBand(y);
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const terrain = terrains[idx];
      const cover = chooseInitialCover(
        terrain,
        climateRank[idx],
        temperatures[idx],
        polar,
        dryThreshold,
        vacuum ? 2 : wetThreshold,
        iceThreshold
      );
      const hasRiver = tileHasRiver(riverSet, x, y, width, height);
      const hazards: TileHazards = { rad: 0, toxin: 0, volcanic: 0, acid: 0 };
      tiles.push({
        x,
        y,
        terrain,
        cover,
        elevation: roundTo(elev[idx], 4),
        moisture: moistures[idx],
        precipitation: precipitations[idx],
        temperature: temperatures[idx],
        distanceToCoast: distanceToCoast[idx],
        fertility: 0,
        hazards,
        shape: shapes[idx],
        hasRiver,
        frozen: hydrology.frozen[idx],
        owner: -1,
        regionCityId: null,
        road: 0,
        deposit: null,
        ruins: null,
        buildings: [],
        buildingProjects: [],
        roadProject: null,
      });
    }
  }
  syncTileRiverCache(tiles, riverEdges, width, height);

  // Forest timber reserves from moisture / precipitation / class.
  for (const tile of tiles) {
    if (!isForestTile(tile)) continue;
    const adjForests = getNeighbors(tile.x, tile.y, width, height).filter(
      ([nx, ny]) => isForestTile(tiles[ny * width + nx])
    ).length;
    const interiorMult =
      1 + (adjForests / 6) * (FOREST_INTERIOR_MAX_MULT - 1);
    const classMoistureFactor = 0.75 + planet.moisture * 0.5;
    const maxTimber = Math.round(
      FOREST_BASE_TIMBER *
        interiorMult *
        classMoistureFactor *
        (0.9 + resourcesRng() * 0.2)
    );
    tile.forestMaxTimber = clamp(maxTimber, 3000, 17000);
    tile.forestTimber = tile.forestMaxTimber;
  }

  const recomputeTileFertility = (tile: HexTile) => {
    tile.fertility = computeFertilityValue(
      planet,
      tile.terrain,
      getEffectiveCover(tile),
      tile.moisture ?? 0,
      tile.temperature ?? planet.baseTemperatureC,
      tile.distanceToCoast ?? 0,
      Boolean(tile.hasRiver) && !tile.frozen,
      tile.deposit?.type === 'water',
      tile.hazards
    );
  };
  // =======================================================================
  // PASS 5 — Cover and hazards
  // =======================================================================
  const hasWaterLiquid = planet.liquidKind === 'water';

  // Finalize cover compatibility, forest thresholds, swamp, arid and ice patches.
  for (const tile of tiles) {
    if (tile.terrain === 0 || tile.ruins) {
      tile.cover = 'none';
      tile.forestTimber = undefined;
      tile.forestMaxTimber = undefined;
      continue;
    }
    if (!isCoverCompatible(tile.terrain, tile.cover)) {
      tile.cover = 'none';
    }
    if (tile.cover === 'forest') {
      const timber = tile.forestTimber ?? 0;
      const validForest =
        (tile.terrain === 1 || tile.terrain === 2) &&
        timber >= FOREST_COVER_THRESHOLDS[1];
      if (!validForest) {
        tile.cover = 'none';
        tile.forestTimber = undefined;
        tile.forestMaxTimber = undefined;
      }
    }
  }

  // Swamps in lowlands / near coast / rivers.
  for (const tile of tiles) {
    if (tile.terrain !== 1 || tile.ruins) continue;
    if (tile.cover === 'forest' || tile.cover === 'ice') continue;
    if (!isCoverCompatible(tile.terrain, 'swamp')) continue;
    const idx = tile.y * width + tile.x;
    const nearWater =
      Boolean(tile.hasRiver) ||
      (tile.distanceToCoast ?? 0) <= 2;
    const lowland = (tile.elevation ?? 0) <= eHills + 0.02;
    if (nearWater && lowland && climateRank[idx] >= swampThreshold) {
      tile.cover = 'swamp';
    }
  }

  // Arid patches in dry / rain-shadow zones.
  for (const tile of tiles) {
    if (tile.terrain === 0 || tile.ruins) continue;
    if (tile.cover === 'forest' || tile.cover === 'ice' || tile.cover === 'swamp') {
      continue;
    }
    if (!isCoverCompatible(tile.terrain, 'arid')) continue;
    const idx = tile.y * width + tile.x;
    if (climateRank[idx] < dryThreshold) {
      tile.cover = 'arid';
    }
  }

  // Ice in cold / high / polar zones.
  for (const tile of tiles) {
    if (tile.terrain === 0 || tile.ruins) continue;
    if (!isCoverCompatible(tile.terrain, 'ice')) continue;
    const polar = isPolarBand(tile.y);
    const cold =
      (tile.temperature ?? planet.baseTemperatureC) <= iceThreshold ||
      (planet.planetClass === 'ice' && (tile.temperature ?? 0) <= 4);
    const highCold =
      tile.terrain === 4 &&
      (tile.temperature ?? planet.baseTemperatureC) <= iceThreshold + 4;
    if (polar || cold || highCold) {
      tile.cover = 'ice';
      tile.forestTimber = undefined;
      tile.forestMaxTimber = undefined;
    }
  }

  // Smooth non-forest cover patches (ruins, liquid and timber-bearing forest stay untouched).
  {
    const snapshot = tiles.map((tile) => tile.cover);
    for (const tile of tiles) {
      if (tile.terrain === 0 || tile.ruins || tile.cover === 'forest') continue;
      const counts = new Map<CoverType, number>();
      for (const [nx, ny] of getNeighbors(tile.x, tile.y, width, height)) {
        const ni = ny * width + nx;
        const nt = tiles[ni];
        if (
          nt.terrain === 0 ||
          nt.ruins ||
          !isCoverCompatible(tile.terrain, snapshot[ni]) ||
          snapshot[ni] === 'forest'
        ) {
          continue;
        }
        counts.set(snapshot[ni], (counts.get(snapshot[ni]) ?? 0) + 1);
      }
      let dominant: CoverType | null = null;
      let dominantCount = 0;
      for (const [cover, count] of counts) {
        if (
          count > dominantCount ||
          (count === dominantCount && dominant !== null && coverRng() < 0.5)
        ) {
          dominant = cover;
          dominantCount = count;
        }
      }
      const sameCount = counts.get(tile.cover) ?? 0;
      if (dominant && dominant !== tile.cover && dominantCount >= 4) {
        tile.cover = dominant;
      } else if (
        dominant &&
        dominant !== tile.cover &&
        sameCount === 0 &&
        dominantCount >= 3
      ) {
        tile.cover = dominant;
      }
    }
  }

  // Any lingering timber on non-forest tiles is invalid.
  for (const tile of tiles) {
    if (tile.cover !== 'forest') {
      tile.forestTimber = undefined;
      tile.forestMaxTimber = undefined;
    }
  }

  // Hazard fields (rad / toxin / volcanic / acid) from class and age.
  const radNoise = normalizeMinMax(
    smoothGrid(Array.from({ length: totalTiles }, hazardsRng), width, height, 1)
  );
  const toxinNoise = normalizeMinMax(
    smoothGrid(Array.from({ length: totalTiles }, hazardsRng), width, height, 1)
  );
  const acidNoise = normalizeMinMax(
    smoothGrid(Array.from({ length: totalTiles }, hazardsRng), width, height, 1)
  );
  const volcanicNoise = normalizeMinMax(
    smoothGrid(Array.from({ length: totalTiles }, hazardsRng), width, height, 1)
  );

  const ageVolcanicFactor =
    planet.planetAge === 'young'
      ? 1.25
      : planet.planetAge === 'ancient'
        ? 0.4
        : planet.planetAge === 'primordial'
          ? 1.15
          : 1;
  const sampleHazardBias = (
    range: [number, number],
    noise: number,
    scale = 1
  ) => clamp((range[0] + (range[1] - range[0]) * (0.25 + 0.75 * noise)) * scale, 0, 1);

  for (const tile of tiles) {
    const idx = tile.y * width + tile.x;
    const nRad = radNoise[idx];
    const nToxin = toxinNoise[idx];
    const nAcid = acidNoise[idx];
    const nVolcanic = volcanicNoise[idx];
    const rad = clamp(planet.rhl * (0.55 + 0.9 * nRad), 0, 1);
    const toxin = clamp(planet.bhl * (0.55 + 0.9 * nToxin), 0, 1);
    const classAcid = sampleHazardBias(preset.hazardBias.acid, nAcid);
    const acid = clamp(
      Math.max(
        classAcid,
        planet.planetClass === 'toxic' ? planet.bhl * 0.7 : 0
      ),
      0,
      1
    );
    const classVolcanic = sampleHazardBias(
      preset.hazardBias.volcanic,
      nVolcanic,
      ageVolcanicFactor
    );
    const volcanic = clamp(
      classVolcanic * (tile.terrain === 4 || tile.terrain === 3 ? 1.15 : 1),
      0,
      1
    );
    tile.hazards = {
      rad: roundTo(rad, 3),
      toxin: roundTo(toxin, 3),
      volcanic: roundTo(volcanic, 3),
      acid: roundTo(acid, 3),
    };
  }

  // Preserve the legacy starting guarantee on the finalized cover layer:
  // the capital is a plain and at least one adjacent hex is a fertile plain.
  for (const [cx, cy] of activeCaps) {
    const capTile = tiles[cy * width + cx];
    if (capTile && capTile.cover !== 'none') {
      capTile.cover = 'none';
      capTile.forestTimber = undefined;
      capTile.forestMaxTimber = undefined;
    }
    const nbs = getNeighbors(cx, cy, width, height);
    const hasFertilePlain = nbs.some(([nx, ny]) => {
      const t = tiles[ny * width + nx];
      return Boolean(t && t.terrain === 1 && t.cover === 'none');
    });
    if (!hasFertilePlain && nbs.length > 0) {
      const [fx, fy] = nbs[Math.min(1, nbs.length - 1)];
      const ft = tiles[fy * width + fx];
      if (ft) {
        const wasLiquidOrLake = ft.terrain === 0 || ft.shape === 'lake';
        ft.terrain = 1;
        ft.cover = 'none';
        ft.forestTimber = undefined;
        ft.forestMaxTimber = undefined;
        if (wasLiquidOrLake) {
          ft.shape = undefined;
          ft.frozen = false;
        }
      }
    }
  }

  for (const tile of tiles) recomputeTileFertility(tile);

  // Cities (spawn on ruins later).
  const cities: City[] = [];
  const citySet = new Set<string>();
  const roadEdges: Record<string, RoadTier> = {};
  const reservedStartTiles = new Set<number>();
  const depositProtectedTiles = new Set<number>();
  const starterWaterSpots: [number, number][] = [];
  const openFarmViable =
    planet.waterQuality !== 'toxic' && planet.rhl < 0.85 && planet.bhl < 0.85;

  activeCaps.forEach(([cx, cy], idx) => {
    const capId = `cap-${idx}`;
    citySet.add(hexKey(cx, cy));
    const capTile = tiles[cy * width + cx];
    capTile.owner = idx;
    capTile.regionCityId = capId;
    capTile.road = 2;
    capTile.buildings.push(
      {
        id: `init-cap-rec-${idx}`,
        type: 'recycler',
        level: 1,
        builtTurn: 1,
        ownership: 'public',
      },
      {
        id: `init-cap-truck-${idx}`,
        type: 'truck_station',
        level: 1,
        builtTurn: 1,
        ownership: 'public',
      }
    );

    const nbs = getNeighbors(cx, cy, width, height);
    for (const [nx, ny] of nbs) {
      tiles[ny * width + nx].owner = idx;
      tiles[ny * width + nx].regionCityId = capId;
    }

    const cityName = generateCityName(legacyRng, idx, true);
    const cityPop = rollInitialCityPopulation(idx, true, legacyRng, preFallT);

    // Starter open farm on the best fertile neighbor, or reserve a hydroponics site.
    const farmYield = (fx: number, fy: number) => {
      const tile = tiles[fy * width + fx];
      if (!tile) return 0;
      const onRiv = tileHasRiver(riverSet, fx, fy, width, height);
      return getTileFertility(tile) * (onRiv ? 1.25 : 1.0) * (tile.hazards.rad > 0 ? 0.95 : 1);
    };
    const bestFarmTile = nbs
      .filter(([fx, fy]) => {
        const tile = tiles[fy * width + fx];
        return (
          !!tile &&
          tile.buildings.length === 0 &&
          tile.cover !== 'ice' &&
          getTileFertility(tile) > 0
        );
      })
      .sort((a, b) => farmYield(b[0], b[1]) - farmYield(a[0], a[1]))[0];

    if (bestFarmTile && openFarmViable) {
      const [fx, fy] = bestFarmTile;
      const fmt = tiles[fy * width + fx];
      fmt.buildings.push({
        id: `init-farm-${idx}-0`,
        type: 'farm',
        level: 1,
        builtTurn: 1,
        ownership: 'private',
      });
      fmt.road = 1;
      setRoadEdgeTier(roadEdges, cx, cy, fx, fy, 1);
    } else {
      const hydroCandidate = nbs
        .filter(([nx, ny]) => {
          const tile = tiles[ny * width + nx];
          return (
            !!tile &&
            tile.buildings.length === 0 &&
            !tile.frozen &&
            (tile.terrain === 1 || tile.terrain === 2)
          );
        })
        .sort((a, b) => {
          const ta = tiles[a[1] * width + a[0]];
          const tb = tiles[b[1] * width + b[0]];
          const sa = (ta.fertility ?? 0) + (ta.hasRiver ? 0.1 : 0);
          const sb = (tb.fertility ?? 0) + (tb.hasRiver ? 0.1 : 0);
          return sb - sa;
        })[0];
      if (hydroCandidate) {
        const idx2 = hydroCandidate[1] * width + hydroCandidate[0];
        reservedStartTiles.add(idx2);
        depositProtectedTiles.add(idx2);
      }
    }

    // Reserve a guaranteed starter water (aquifer) tile at distance 1.
    const waterCandidates = nbs.filter(([nx, ny]) => {
      const tile = tiles[ny * width + nx];
      return (
        !!tile &&
        (tile.terrain === 1 || tile.terrain === 2) &&
        tile.buildings.length === 0 &&
        !reservedStartTiles.has(ny * width + nx)
      );
    });
    for (let i = waterCandidates.length - 1; i > 0; i--) {
      const j = Math.floor(resourcesRng() * (i + 1));
      [waterCandidates[i], waterCandidates[j]] = [
        waterCandidates[j],
        waterCandidates[i],
      ];
    }
    const waterSpot = waterCandidates[Math.min(1, waterCandidates.length - 1)];
    if (waterSpot) {
      const wi = waterSpot[1] * width + waterSpot[0];
      reservedStartTiles.add(wi);
      starterWaterSpots.push([waterSpot[0], waterSpot[1]]);
    }

    cities.push(
      makeInitialCity(capId, cityName, cx, cy, idx, true, cityPop, legacyRng)
    );
  });

  neutralSpots.forEach(([nx, ny], idx) => {
    citySet.add(hexKey(nx, ny));
    const nTile = tiles[ny * width + nx];
    if (isForestTile(nTile)) {
      nTile.cover = 'none';
      nTile.forestTimber = undefined;
      nTile.forestMaxTimber = undefined;
    }
    nTile.cover = 'none';
    nTile.ruins = makeRuins(legacyRng, 'city');
    nTile.road = 1;
    const cityName = generateCityName(legacyRng, idx, false);
    const cityPop = rollInitialCityPopulation(-1, false, legacyRng, preFallT);
    cities.push(
      makeInitialCity(`neu-${idx}`, cityName, nx, ny, -1, false, cityPop, legacyRng)
    );
  });

  // Free villages outside faction control.
  const villagePopMult = 0.45 + preFallT * 1.15;
  const computeVillagePop = (tile: HexTile) => {
    let minBase = 5000;
    let maxBase = 9000;
    if (isForestTile(tile)) {
      minBase = 18000;
      maxBase = 44000;
    } else if (isHillTile(tile)) {
      minBase = 10000;
      maxBase = 24000;
    } else if (getEffectiveCover(tile) === 'arid') {
      minBase = 5000;
      maxBase = 12000;
    } else if (tile.terrain === 1) {
      minBase = 30000;
      maxBase = 66000;
    }

    const climateMult =
      planet.planetClass === 'terran'
        ? config.climate === 0
          ? 0.78
          : config.climate === 2
            ? 1.08
            : 1.0
        : 0.75 + planet.moisture * 0.5;
    const onRiver = tileHasRiver(riverSet, tile.x, tile.y, width, height);
    const riverMult = onRiver ? 1.12 : 1.0;

    const rawPop =
      (minBase + legacyRng() * (maxBase - minBase)) *
      climateMult *
      riverMult *
      villagePopMult;
    const minClamp = Math.round(3000 + preFallT * 4500 + legacyRng() * 1500);
    const pop = Math.max(minClamp, Math.min(72000, Math.round(rawPop)));
    const maxPop = Math.min(
      75000,
      Math.max(pop, Math.round(pop * (1.15 + legacyRng() * 0.15)))
    );
    return { pop, maxPop };
  };

  const villages: Village[] = [];
  const villageSet = new Set<string>();
  const targetVillages = Math.max(5, Math.round(9 * scale));
  let vTries = 0;
  while (villages.length < targetVillages && vTries++ < 800) {
    const vx = Math.floor(legacyRng() * width);
    const vy = Math.floor(legacyRng() * height);
    const t = tiles[vy * width + vx];
    if (!isTilePassable(t) || getEffectiveCover(t) === 'ice') continue;
    if (t.owner !== -1) continue;
    const vk = hexKey(vx, vy);
    if (citySet.has(vk) || villageSet.has(vk)) continue;
    if (cities.some((c) => hexDistance(c.x, c.y, vx, vy, width) < 3)) continue;
    if (villages.some((v) => hexDistance(v.x, v.y, vx, vy, width) < 3)) continue;

    const { pop, maxPop } = computeVillagePop(t);
    const qol = Math.round(12 + legacyRng() * 7);
    villageSet.add(vk);
    villages.push({
      id: `vil-${villages.length}`,
      name: generateVillageName(legacyRng),
      x: vx,
      y: vy,
      pop,
      maxPop,
      qol,
      lastMigrationOut: 0,
      lastTargetCityName: null,
      creditsCents: Math.max(5000, Math.round(pop * 12)),
    });
  }

  for (const [cx, cy] of activeCaps) {
    const hasNear = villages.some(
      (v) => hexDistance(v.x, v.y, cx, cy, width) <= 6
    );
    if (!hasNear) {
      const candidates: [number, number][] = [];
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const d = hexDistance(cx, cy, x, y, width);
          const t = tiles[y * width + x];
          const k = hexKey(x, y);
          if (
            d >= 3 &&
            d <= 6 &&
            isTilePassable(t) &&
            getEffectiveCover(t) !== 'ice' &&
            t.owner === -1 &&
            !citySet.has(k) &&
            !villageSet.has(k)
          ) {
            candidates.push([x, y]);
          }
        }
      }
      if (candidates.length > 0) {
        const [vx, vy] = candidates[Math.floor(legacyRng() * candidates.length)];
        const { pop, maxPop } = computeVillagePop(tiles[vy * width + vx]);
        villageSet.add(hexKey(vx, vy));
        villages.push({
          id: `vil-${villages.length}`,
          name: generateVillageName(legacyRng),
          x: vx,
          y: vy,
          pop,
          maxPop,
          qol: Math.round(12 + legacyRng() * 8),
          lastMigrationOut: 0,
          lastTargetCityName: null,
          creditsCents: Math.max(5000, Math.round(pop * 12)),
        });
      }
    }
  }

  // Ruin clusters scaled by pre-fall population (preserved structure).
  interface RuinClusterDef {
    id: number;
    cx: number;
    cy: number;
    radius: number;
    tier: 'capital' | 'city' | 'wild';
    isCity: boolean;
  }

  const ageRuinMult = AGE_RUIN_MULT[planet.planetAge];
  const clearForestForRuins = (tile: HexTile) => {
    tile.cover = 'none';
    tile.forestTimber = undefined;
    tile.forestMaxTimber = undefined;
  };

  const canCarryRuins = (tile: HexTile) => {
    if (tile.buildings.some((b) => b.type === 'farm')) return false;
    if (tile.terrain !== 1 && tile.terrain !== 2) return false;
    if (getEffectiveCover(tile) === 'ice') return false;
    if (reservedStartTiles.has(tile.y * width + tile.x)) return false;
    return true;
  };

  const ruinsT = Math.pow(preFallT, 3);
  const ruinClusters: RuinClusterDef[] = [];
  const tileClusterId = new Int16Array(totalTiles).fill(-1);
  const clusterRadiusBase = 1 + Math.pow(ruinsT, 1.35) * 4.8;
  const wrapW = wrapWorldWidth(width);

  const assignRuinCluster = (tile: HexTile, cl: RuinClusterDef) => {
    const idx = tile.y * width + tile.x;
    tileClusterId[idx] = cl.id;
    tile.ruinClusterCenter = [cl.cx, cl.cy];
    if (tile.x === cl.cx && tile.y === cl.cy) {
      tile.ruinClusterDir = { dx: 0, dy: 0 };
    } else {
      const [txPx, tyPx] = hexCenter(tile.x, tile.y);
      const [cxPx, cyPx] = hexCenter(cl.cx, cl.cy);
      const dxPx = wrapDeltaX(cxPx - txPx, wrapW);
      const dyPx = cyPx - tyPx;
      const len = Math.hypot(dxPx, dyPx) || 1;
      tile.ruinClusterDir = {
        dx: Number((dxPx / len).toFixed(4)),
        dy: Number((dyPx / len).toFixed(4)),
      };
    }
  };

  for (const [cx, cy] of activeCaps) {
    const radius = Math.max(
      1,
      Math.round(
        (clusterRadiusBase +
          (ruinsT > 0.1 ? ruinsRng() * 1.1 : ruinsRng() * 0.45)) *
          ageRuinMult
      )
    );
    const id = ruinClusters.length;
    ruinClusters.push({ id, cx, cy, radius, tier: 'capital', isCity: true });
  }

  const neutralClusterProb = 0.35 + ruinsT * 0.6;
  for (const [nx, ny] of neutralSpots) {
    if (ruinsRng() <= neutralClusterProb || ruinsT >= 0.72) {
      const radius = Math.max(
        1,
        Math.round(
          clusterRadiusBase * (0.75 + ruinsRng() * 0.45) * ageRuinMult
        )
      );
      const id = ruinClusters.length;
      ruinClusters.push({ id, cx: nx, cy: ny, radius, tier: 'city', isCity: true });
    }
  }

  const targetWildClusters =
    ruinsT < 0.04
      ? 0
      : Math.max(
          1,
          Math.round(
            (Math.pow(ruinsT, 2.2) * 11 + ruinsT * 3.0) *
              scale *
              ageRuinMult
          )
        );
  const minWildSpacing = ruinsT > 0.65 ? 2 : ruinsT > 0.3 ? 3 : 4;
  let wcAttempts = 0;
  while (
    ruinClusters.filter((cl) => !cl.isCity).length < targetWildClusters &&
    wcAttempts++ < 600
  ) {
    const wx = Math.floor(ruinsRng() * width);
    const wy = Math.floor(ruinsRng() * height);
    const tile = tiles[wy * width + wx];
    if (!canCarryRuins(tile) || villageSet.has(hexKey(wx, wy))) continue;
    if (
      ruinClusters.some(
        (cl) => hexDistance(cl.cx, cl.cy, wx, wy, width) < minWildSpacing
      )
    ) {
      continue;
    }
    const radius = Math.max(
      1,
      Math.round(
        clusterRadiusBase * (0.65 + ruinsRng() * 0.55) * ageRuinMult
      )
    );
    ruinClusters.push({
      id: ruinClusters.length,
      cx: wx,
      cy: wy,
      radius,
      tier: 'wild',
      isCity: false,
    });
  }

  for (const cl of ruinClusters) {
    const centerTile = tiles[cl.cy * width + cl.cx];
    if (centerTile && canCarryRuins(centerTile)) {
      assignRuinCluster(centerTile, cl);
    }
  }

  const SURROUND_POP_THRESHOLD = 0.16;
  const sectorOrder = [0, 1, 2, 3, 4, 5];
  for (const cl of ruinClusters) {
    if (preFallT < SURROUND_POP_THRESHOLD) continue;

    const maxSearchR = Math.max(
      1,
      Math.min(7, Math.floor(cl.radius + 0.4 + ruinsT * 0.8))
    );
    const [cxPx, cyPx] = hexCenter(cl.cx, cl.cy);
    const ring1: { tile: HexTile; score: number }[] = [];
    const outerBuckets: { tile: HexTile; d: number; score: number }[][] = [
      [],
      [],
      [],
      [],
      [],
      [],
    ];

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const d = hexDistance(x, y, cl.cx, cl.cy, width);
        if (d < 1 || d > maxSearchR) continue;
        const idx = y * width + x;
        if (tileClusterId[idx] >= 0) continue;
        const tile = tiles[idx];
        if (!canCarryRuins(tile)) continue;
        if (villageSet.has(hexKey(x, y)) && ruinsT < 0.85) continue;

        if (d === 1) {
          ring1.push({ tile, score: ruinsRng() });
        } else {
          const [txPx, tyPx] = hexCenter(x, y);
          const dxPx = wrapDeltaX(txPx - cxPx, wrapW);
          const dyPx = tyPx - cyPx;
          const angle = (Math.atan2(dyPx, dxPx) + Math.PI * 2) % (Math.PI * 2);
          const sector = Math.min(5, Math.floor((angle / (Math.PI * 2)) * 6));
          const jitter = (1.6 - ruinsT * 0.9) * ruinsRng();
          outerBuckets[sector].push({ tile, d, score: d + jitter });
        }
      }
    }

    if (ring1.length > 0) {
      ring1.sort((a, b) => a.score - b.score);
      const tierRing1Frac =
        cl.tier === 'capital'
          ? Math.min(1, 0.72 + preFallT * 0.45)
          : cl.tier === 'city'
            ? Math.min(1, 0.58 + preFallT * 0.55)
            : Math.min(1, 0.52 + preFallT * 0.55);
      const minSurround = cl.tier === 'capital' ? 4 : 3;
      const ring1Count = Math.min(
        ring1.length,
        Math.max(
          Math.min(ring1.length, minSurround),
          Math.round(ring1.length * tierRing1Frac)
        )
      );
      for (let i = 0; i < ring1Count; i++) {
        assignRuinCluster(ring1[i].tile, cl);
      }
    }

    const outerTotal = outerBuckets.reduce((sum, b) => sum + b.length, 0);
    if (outerTotal === 0) continue;

    for (const bucket of outerBuckets) {
      bucket.sort((a, b) => a.score - b.score);
    }

    for (let i = sectorOrder.length - 1; i > 0; i--) {
      const j = Math.floor(ruinsRng() * (i + 1));
      [sectorOrder[i], sectorOrder[j]] = [sectorOrder[j], sectorOrder[i]];
    }

    const tierScale = cl.tier === 'capital' ? 1.0 : cl.tier === 'city' ? 0.82 : 0.72;
    const baseOuterFrac = 0.08 + Math.pow(ruinsT, 0.92) * 0.92;
    const desiredOuter = Math.min(
      outerTotal,
      Math.round(outerTotal * Math.min(1, baseOuterFrac * tierScale))
    );

    let picked = 0;
    let round = 0;
    while (picked < desiredOuter) {
      let progressed = false;
      for (const s of sectorOrder) {
        const bucket = outerBuckets[s];
        if (round < bucket.length && picked < desiredOuter) {
          assignRuinCluster(bucket[round].tile, cl);
          picked++;
          progressed = true;
        }
      }
      if (!progressed) break;
      round++;
    }
  }

  if (ruinsT > 0.76 && ruinClusters.length > 0) {
    const fillChance = Math.min(0.98, Math.pow((ruinsT - 0.76) / 0.24, 1.3));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (tileClusterId[idx] >= 0) continue;
        const tile = tiles[idx];
        if (!canCarryRuins(tile)) continue;
        if (villageSet.has(hexKey(x, y)) && ruinsT < 0.94) continue;
        if (ruinsRng() > fillChance) continue;
        let nearest = ruinClusters[0];
        let minD = hexDistance(x, y, nearest.cx, nearest.cy, width);
        for (let i = 1; i < ruinClusters.length; i++) {
          const d = hexDistance(
            x,
            y,
            ruinClusters[i].cx,
            ruinClusters[i].cy,
            width
          );
          if (d < minD) {
            minD = d;
            nearest = ruinClusters[i];
          }
        }
        assignRuinCluster(tile, nearest);
      }
    }
  }

  for (let i = 0; i < tiles.length; i++) {
    const cid = tileClusterId[i];
    if (cid < 0) continue;
    const tile = tiles[i];
    const cl = ruinClusters[cid];
    if (!cl) continue;
    const dist = hexDistance(tile.x, tile.y, cl.cx, cl.cy, width);
    const centerProx = 1 - Math.min(1, dist / Math.max(1, cl.radius + 1.0));
    let adjRuins = 0;
    for (const [nx, ny] of getNeighbors(tile.x, tile.y, width, height)) {
      if (tileClusterId[ny * width + nx] >= 0) adjRuins++;
    }
    const isCenterCity = citySet.has(hexKey(tile.x, tile.y));
    let densityMult: number;
    if (isCenterCity) {
      densityMult =
        0.95 + centerProx * 0.9 + (adjRuins / 6) * 0.85 + ruinsT * 0.5;
    } else {
      const edgeFactor =
        Math.pow(centerProx, 1.2) * (0.35 + (adjRuins / 6) * 0.65);
      const rawMult = 0.05 + ruinsT * 0.85 + edgeFactor * (0.14 + ruinsT * 1.15);
      const isOuterEdge = dist >= Math.max(1, cl.radius) && ruinsT < 0.35;
      densityMult = isOuterEdge
        ? Math.min(0.2, rawMult) * (0.55 + ruinsRng() * 0.7)
        : rawMult * (0.75 + ruinsRng() * 0.5);
    }
    tile.ruins = makeRuins(
      ruinsRng,
      cl.tier,
      densityMult * ageRuinMult
    );
    clearForestForRuins(tile);
  }

  for (const city of cities) {
    const cTile = tiles[city.y * width + city.x];
    if (!cTile) continue;
    if (city.isCapital && !cTile.ruins) {
      cTile.ruins = makeRuins(ruinsRng, 'capital', (1 + ruinsT * 0.6) * ageRuinMult);
    }
    if (cTile.ruins) {
      if (!cTile.ruinClusterCenter) cTile.ruinClusterCenter = [city.x, city.y];
      if (!cTile.ruinClusterDir) cTile.ruinClusterDir = { dx: 0, dy: 0 };
      clearForestForRuins(cTile);
    }
  }

  // Resource deposits.
  const depositScaleMult = 1 - PRE_FALL_DEPOSIT_MAX_REDUCTION * preFallT;
  const ageDepositMult = AGE_DEPOSIT_MULT[planet.planetAge];
  const classDepositMods = CLASS_DEPOSIT_MULT[planet.planetClass];
  const canPlaceDeposit = (x: number, y: number, allowRuins = false) => {
    const t = tiles[y * width + x];
    const k = hexKey(x, y);
    const idx = y * width + x;
    return (
      isTilePassable(t) &&
      getEffectiveCover(t) !== 'ice' &&
      !depositProtectedTiles.has(idx) &&
      !t.deposit &&
      (allowRuins || !t.ruins) &&
      t.buildings.length === 0 &&
      !citySet.has(k) &&
      !villageSet.has(k)
    );
  };

  const scaledSpawnCount = (
    base: number,
    type: RawResourceType,
    applyAge = true
  ) => {
    const classMod = classDepositMods[type] ?? 1;
    const ageMod = applyAge ? ageDepositMult : 1;
    return Math.max(1, Math.round(base * scale * depositScaleMult * classMod * ageMod));
  };
  const waterTotalTarget = Math.max(
    1,
    Math.round(
      8 *
        scale *
        depositScaleMult *
        (classDepositMods.water ?? 1) *
        (ageDepositMult > 1 ? ageDepositMult : 1)
    )
  );
  let waterPlaced = 0;

  // Place guaranteed starter water deposits on the reserved distance-1 tiles.
  for (const [wx, wy] of starterWaterSpots) {
    const tile = tiles[wy * width + wx];
    if (!tile || tile.deposit) continue;
    tile.deposit = makeDeposit('water', tile.terrain, resourcesRng, 2);
    waterPlaced++;
  }

  const specs: { type: RawResourceType; target: number }[] = [
    {
      type: 'water',
      target: Math.max(0, waterTotalTarget - waterPlaced),
    },
    { type: 'iron', target: scaledSpawnCount(4, 'iron') },
    { type: 'coal', target: scaledSpawnCount(3.5, 'coal') },
    { type: 'oil', target: scaledSpawnCount(3, 'oil') },
    { type: 'rare', target: scaledSpawnCount(2, 'rare') },
    { type: 'uranium', target: scaledSpawnCount(1.5, 'uranium') },
  ];

  for (const spec of specs) {
    let placed = 0;
    let attempts = 0;
    while (placed < spec.target && attempts++ < 650) {
      const x = Math.floor(resourcesRng() * width);
      const y = Math.floor(resourcesRng() * height);
      const allowRuins = attempts > 220 || preFallT > 0.65;
      if (!canPlaceDeposit(x, y, allowRuins)) continue;
      const tile = tiles[y * width + x];
      const bt = tile.terrain;

      if (spec.type === 'water') {
        const nearWater = getNeighbors(x, y, width, height).some(
          ([nx, ny]) => tiles[ny * width + nx].terrain === 0
        );
        const tileCover = getEffectiveCover(tile);
        const weight = nearWater
          ? 6
          : tileCover === 'forest'
            ? 2.5
            : tileCover === 'arid'
              ? 0.8
              : bt === 1 && tileCover === 'none'
                ? 2.2
                : 0.4;
        if (resourcesRng() >= weight / 7) continue;
      }

      tile.deposit = makeDeposit(spec.type, bt, resourcesRng);
      placed++;
    }
  }

  // Ruined mining/extraction stations on some resource deposits.
  const depositRuinsTiles: HexTile[] = [];
  const miningRuinProb = Math.min(
    0.95,
    (0.22 + ruinsT * 0.35) * ageRuinMult
  );
  for (const tile of tiles) {
    if (!tile.deposit || tile.ruins) continue;
    if (!canCarryRuins(tile)) continue;
    const k = hexKey(tile.x, tile.y);
    if (citySet.has(k) || villageSet.has(k)) continue;
    if (ruinsRng() >= miningRuinProb) continue;
    tile.ruins = makeRuins(ruinsRng, 'wild', 0.55 + ruinsRng() * 0.75);
    tile.ruinClusterCenter = [tile.x, tile.y];
    tile.ruinClusterDir = { dx: 0, dy: 0 };
    clearForestForRuins(tile);
    depositRuinsTiles.push(tile);
  }

  // Pre-fall broken dirt roads between ruin cluster centers (preserved logic).
  if (preFallT >= 0.08) {
    interface RoadNode {
      id: string;
      x: number;
      y: number;
      clusterId: number;
    }
    const nodes: RoadNode[] = [];
    const seenNodeCluster = new Set<number>();
    for (const cl of ruinClusters) {
      nodes.push({ id: `cl-${cl.id}`, x: cl.cx, y: cl.cy, clusterId: cl.id });
      seenNodeCluster.add(cl.id);
    }
    for (const city of cities) {
      const cid = tileClusterId[city.y * width + city.x];
      if (cid >= 0 && seenNodeCluster.has(cid)) continue;
      nodes.push({
        id: `city-${city.id}`,
        x: city.x,
        y: city.y,
        clusterId: cid,
      });
    }

    const maxRoadDist = Math.round(6 + preFallT * 14);
    const maxLinks = Math.max(
      1,
      Math.round((0.45 + ruinsT * 1.4) * nodes.length)
    );
    const pairs: { a: RoadNode; b: RoadNode; dist: number }[] = [];
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        if (a.x === b.x && a.y === b.y) continue;
        const d = hexDistance(a.x, a.y, b.x, b.y, width);
        if (d < 2 || d > maxRoadDist) continue;
        pairs.push({ a, b, dist: d });
      }
    }
    pairs.sort((p1, p2) => p1.dist - p2.dist);

    const isPassableForRoad = (x: number, y: number) => {
      const t = tiles[y * width + x];
      return isTilePassable(t) && getEffectiveCover(t) !== 'ice';
    };

    const findCenterRoadPath = (
      start: [number, number],
      goal: [number, number],
      maxCost: number
    ): [number, number][] | null => {
      const startK = hexKey(start[0], start[1]);
      const goalK = hexKey(goal[0], goal[1]);
      const dist = new Map<string, number>([[startK, 0]]);
      const prev = new Map<string, [number, number] | null>([[startK, null]]);
      const open: { x: number; y: number; cost: number }[] = [
        { x: start[0], y: start[1], cost: 0 },
      ];
      while (open.length > 0) {
        let bestIdx = 0;
        for (let i = 1; i < open.length; i++) {
          if (open[i].cost < open[bestIdx].cost) bestIdx = i;
        }
        const cur = open.splice(bestIdx, 1)[0];
        const ck = hexKey(cur.x, cur.y);
        if (cur.cost > (dist.get(ck) ?? Infinity)) continue;
        if (ck === goalK) {
          const path: [number, number][] = [];
          let p: [number, number] | null = [cur.x, cur.y];
          while (p) {
            path.push(p);
            p = prev.get(hexKey(p[0], p[1])) ?? null;
          }
          return path.reverse();
        }
        if (cur.cost >= maxCost) continue;
        for (const [nx, ny] of getNeighbors(cur.x, cur.y, width, height)) {
          if (!isPassableForRoad(nx, ny)) continue;
          if (isCanyonEdgeBetween(canyonEdgeSet, cur.x, cur.y, nx, ny)) continue;
          const existingTier =
            roadEdges[riverEdgeKey(cur.x, cur.y, nx, ny)] ?? 0;
          const baseStep = tiles[ny * width + nx].ruins ? 0.95 : 1.05;
          const stepCost =
            existingTier > 0
              ? 0.55
              : isRiverEdgeBetween(riverEdges, cur.x, cur.y, nx, ny)
                ? baseStep * ROAD_RIVER_CROSSING_MULT
                : baseStep;
          const nc = cur.cost + stepCost;
          if (nc > maxCost) continue;
          const nk = hexKey(nx, ny);
          if (nc < (dist.get(nk) ?? Infinity)) {
            dist.set(nk, nc);
            prev.set(nk, [cur.x, cur.y]);
            open.push({ x: nx, y: ny, cost: nc });
          }
        }
      }
      return null;
    };

    const layBrokenRoad = (
      path: [number, number][],
      breakProb: number
    ): boolean => {
      let placedEdge = false;
      for (let i = 0; i < path.length - 1; i++) {
        const [ax, ay] = path[i];
        const [bx, by] = path[i + 1];
        if (path.length >= 4 && roadsRng() < breakProb) continue;
        if (isCanyonEdgeBetween(canyonEdgeSet, ax, ay, bx, by)) continue;
        const delta = setRoadEdgeTier(roadEdges, ax, ay, bx, by, 1);
        if (
          delta > 0 ||
          (roadEdges[riverEdgeKey(ax, ay, bx, by)] ?? 0) >= 1
        ) {
          tiles[ay * width + ax].road = Math.max(
            tiles[ay * width + ax].road,
            1
          ) as RoadTier;
          tiles[by * width + bx].road = Math.max(
            tiles[by * width + bx].road,
            1
          ) as RoadTier;
          placedEdge = true;
        }
      }
      return placedEdge;
    };

    const breakProb = Math.max(0.14, 0.32 - ruinsT * 0.14);
    let linksBuilt = 0;
    for (const pair of pairs) {
      if (linksBuilt >= maxLinks) break;
      const path = findCenterRoadPath(
        [pair.a.x, pair.a.y],
        [pair.b.x, pair.b.y],
        maxRoadDist * 1.4
      );
      if (!path || path.length < 2) continue;
      if (layBrokenRoad(path, breakProb)) linksBuilt++;
    }

    const miningRoadProb = 0.55 + ruinsT * 0.3;
    for (const depTile of depositRuinsTiles) {
      if (roadsRng() >= miningRoadProb) continue;
      let nearestNode: RoadNode | null = null;
      let bestD = Infinity;
      for (const node of nodes) {
        if (node.x === depTile.x && node.y === depTile.y) continue;
        const d = hexDistance(depTile.x, depTile.y, node.x, node.y, width);
        if (d >= 1 && d <= maxRoadDist && d < bestD) {
          bestD = d;
          nearestNode = node;
        }
      }
      if (!nearestNode) continue;
      const path = findCenterRoadPath(
        [depTile.x, depTile.y],
        [nearestNode.x, nearestNode.y],
        maxRoadDist * 1.35
      );
      if (path && path.length >= 2) {
        layBrokenRoad(path, breakProb * 0.9);
      }
    }
  }

  // Final fertility pass uses finalized cover, hazards and water deposits.
  for (const tile of tiles) recomputeTileFertility(tile);

  // Re-sync cached river flags after all terrain mutations (lakes included).
  syncTileRiverCache(tiles, riverEdges, width, height);

  // =======================================================================
  // PASS 6 — Validation and report
  // =======================================================================
  const unreachableSpawns: Array<{ x: number; y: number; reason: string }> = [];
  {
    const start = activeCaps[0];
    const seen = new Set<string>([hexKey(start[0], start[1])]);
    const queue: [number, number][] = [start];
    while (queue.length) {
      const [cx, cy] = queue.shift()!;
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        const k = hexKey(nx, ny);
        if (seen.has(k)) continue;
        if (!isTilePassable(tiles[ny * width + nx])) continue;
        seen.add(k);
        queue.push([nx, ny]);
      }
    }
    const checkPoint = (x: number, y: number, reason: string) => {
      if (!seen.has(hexKey(x, y))) unreachableSpawns.push({ x, y, reason });
    };
    for (const [cx, cy] of activeCaps.slice(1)) {
      checkPoint(cx, cy, 'Столица недостижима от стартовой точки');
    }
    for (const [nx, ny] of neutralSpots) {
      checkPoint(nx, ny, 'Нейтральный город недостижим от стартовой точки');
    }
    for (const village of villages) {
      checkPoint(village.x, village.y, 'Поселение недостижимо от стартовой точки');
    }
  }

  const startChecks = activeCaps.map(([cx, cy], idx) => {
    const tile = tiles[cy * width + cx];
    const near = getNeighbors(cx, cy, width, height).map(
      ([nx, ny]) => tiles[ny * width + nx]
    );
    const waterAccessible =
      (tileHasRiver(riverSet, cx, cy, width, height) && !tile.frozen) ||
      tile.deposit?.type === 'water' ||
      near.some(
        (n) =>
          n.deposit?.type === 'water' ||
          (n.terrain === 0 &&
            hasWaterLiquid &&
            planet.atmosphere !== 'none' &&
            !n.frozen)
      );
    const hasEnergyPotential = planet.solarEfficiency > 0.05;
    const hydroponicsSite = (n: HexTile) =>
      !n.ruins &&
      isTilePassable(n) &&
      !n.frozen &&
      (n.terrain === 1 || n.terrain === 2) &&
      hasEnergyPotential;
    const foodAccessible = near.some(
      (n) =>
        (!n.ruins && getTileFertility(n) > 0) ||
        n.buildings.some((b) => b.type === 'farm') ||
        hydroponicsSite(n)
    );
    const ok = waterAccessible && foodAccessible;
    return {
      faction: idx,
      x: cx,
      y: cy,
      waterAccessible,
      foodAccessible,
      ok,
      ...(ok
        ? {}
        : {
            reason: !waterAccessible
              ? 'Нет доступного источника воды'
              : 'Нет пригодной земли для еды',
          }),
    };
  });

  const shareCounts = new Map<string, PlanetTypeShare>();
  for (const tile of tiles) {
    const terrain = tile.terrain;
    const cover = getEffectiveCover(tile);
    const key = `${terrain}:${cover}`;
    const prev = shareCounts.get(key);
    if (prev) prev.count += 1;
    else shareCounts.set(key, { terrain, cover, count: 1, share: 0 });
  }
  const totalTilesCount = Math.max(1, tiles.length);
  const typeShares = Array.from(shareCounts.values())
    .map((entry) => ({
      ...entry,
      share: Number((entry.count / totalTilesCount).toFixed(4)),
    }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.terrain - b.terrain ||
        a.cover.localeCompare(b.cover)
    );

  const invalidTiles: Array<{ x: number; y: number; reason: string }> = [];
  for (const tile of tiles) {
    if (tile.terrain === 0 && tile.cover !== 'none') {
      invalidTiles.push({ x: tile.x, y: tile.y, reason: 'Жидкость с cover' });
    }
    if (tile.ruins && tile.cover !== 'none') {
      invalidTiles.push({ x: tile.x, y: tile.y, reason: 'Руины с cover' });
    }
    if (!isCoverCompatible(tile.terrain, tile.cover)) {
      invalidTiles.push({ x: tile.x, y: tile.y, reason: 'Несовместимый cover' });
    }
    if (tile.cover === 'forest' && (tile.forestTimber ?? 0) <= 0) {
      invalidTiles.push({
        x: tile.x,
        y: tile.y,
        reason: 'Лес без запаса древесины',
      });
    }
    if (tile.cover !== 'forest' && tile.forestTimber !== undefined) {
      invalidTiles.push({
        x: tile.x,
        y: tile.y,
        reason: 'Древесина вне лесного cover',
      });
    }
    if (tile.shape === 'lake' && tile.terrain !== 0) {
      invalidTiles.push({
        x: tile.x,
        y: tile.y,
        reason: 'Озеро без liquid-террейна',
      });
    }
    if (tile.shape === 'dry_channel' && tile.terrain === 0) {
      invalidTiles.push({
        x: tile.x,
        y: tile.y,
        reason: 'Сухое русло на liquid-террейне',
      });
    }
    if (tile.terrain === 0 && tile.ruins) {
      invalidTiles.push({
        x: tile.x,
        y: tile.y,
        reason: 'Руины на liquid-террейне',
      });
    }
  }

  // Validate canyon edge fissures: only between two passable land hexes and
  // never sharing a river edge.
  for (const edge of canyonEdges) {
    const [aStr, bStr] = edge.split('|');
    const [ax, ay] = aStr.split(',').map(Number);
    const [bx, by] = bStr.split(',').map(Number);
    const tA = tiles[ay * width + ax];
    const tB = tiles[by * width + bx];
    if (
      !tA ||
      !tB ||
      !isTilePassable(tA) ||
      !isTilePassable(tB) ||
      riverSet.has(edge)
    ) {
      invalidTiles.push({
        x: Number.isFinite(ax) ? ax : 0,
        y: Number.isFinite(ay) ? ay : 0,
        reason: 'Некорректный каньон на ребре',
      });
    }
  }

  // Validate river network drain: every connected river component must include
  // liquid, a lake marker, or a dry-channel terminal.
  {
    const adj = new Map<string, Set<string>>();
    const ensure = (k: string) => {
      if (!adj.has(k)) adj.set(k, new Set());
      return adj.get(k)!;
    };
    for (const edge of riverEdges) {
      const [a, b] = edge.split('|');
      ensure(a).add(b);
      ensure(b).add(a);
    }
    const remaining = new Set(adj.keys());
    while (remaining.size > 0) {
      const first = remaining.values().next().value as string;
      const component: string[] = [];
      const stack = [first];
      remaining.delete(first);
      let hasTerminal = false;
      while (stack.length) {
        const key = stack.pop()!;
        component.push(key);
        const [px, py] = key.split(',').map(Number);
        const tile = tiles[py * width + px];
        if (
          tile &&
          (tile.terrain === 0 ||
            tile.shape === 'lake' ||
            tile.shape === 'dry_channel')
        ) {
          hasTerminal = true;
        }
        for (const next of adj.get(key) ?? []) {
          if (remaining.has(next)) {
            remaining.delete(next);
            stack.push(next);
          }
        }
      }
      if (!hasTerminal && component.length > 0) {
        const [px, py] = component[0].split(',').map(Number);
        invalidTiles.push({
          x: Number.isFinite(px) ? px : 0,
          y: Number.isFinite(py) ? py : 0,
          reason: 'Река без стока',
        });
      }
    }
  }

  const riverStats = {
    count: hydrology.systemCount,
    totalEdges: riverEdges.length,
    frozenEdges: hydrology.frozenEdges,
    dryChannels: hydrology.dryChannels,
    lakes: hydrology.lakes,
  };

  const planetVisualTheme = resolvePlanetVisualTheme(
    planet,
    attemptSeed,
    summarizePlanetDeposits(tiles)
  );

  const report: PlanetReport = {
    clampedFields,
    rerolledSeeds: [],
    unreachableSpawns,
    typeShares,
    riverStats,
    startChecks,
    invalidTiles,
  };

  return {
    width,
    height,
    tiles,
    riverEdges,
    canyonEdges,
    roadEdges,
    cities,
    villages,
    capitals,
    planet,
    report,
    planetVisualTheme,
  };
}
