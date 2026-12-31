import {
  FOREST_BASE_TIMBER,
  FOREST_INTERIOR_MAX_MULT,
  MAP_SIZES,
  PRE_FALL_DEPOSIT_MAX_REDUCTION,
  RICHNESS_RESERVES_MULT,
  RUINS_TERRAIN_ID,
  TERRAIN_FERTILITY,
  TERRAIN_MOVE_COST,
  clampPreFallPopulation,
  preFallPopulationFactor,
  syncTileRuinsTerrain,
} from './constants';
import { createCityRecord } from './cityInit';
import {
  createRng,
  DIRS_ODD_R,
  generateCityName,
  generateVillageName,
  getCommonNeighbors,
  getNeighbors,
  hexCenter,
  hexDistance,
  hexKey,
  riverEdgeKey,
  setRoadEdgeTier,
  tileHasRiver,
  wrapDeltaX,
  wrapWorldWidth,
  wrapX,
} from './hexMath';
import type {
  City,
  HexTile,
  PlanetConfig,
  RawResourceType,
  ResourceDeposit,
  RoadTier,
  RuinsDeposit,
  TerrainType,
  Village,
} from './types';

export interface GeneratedWorld {
  width: number;
  height: number;
  tiles: HexTile[];
  riverEdges: string[];
  roadEdges: Record<string, RoadTier>;
  cities: City[];
  villages: Village[];
  capitals: [number, number][];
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
    // Smoothly grows from ~18k-30k at min pre-fall pop to ~95k-118k (strictly capped at 120k) at max.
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
  const diffRoll = r() + (terrain === 4 ? 0.2 : terrain === 3 ? 0.08 : -0.08);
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

function generateRiverEdges(
  width: number,
  height: number,
  terrains: TerrainType[],
  elev: number[],
  waterLevel: 0 | 1 | 2,
  r: () => number
): string[] {
  const scale = (width * height) / 330;
  const targetRivers = Math.max(2, Math.round([2, 3, 5][waterLevel] * scale));
  const riverSet = new Set<string>();
  const sources: [number, number][] = [];

  // Candidate elevated land tiles
  const candidates: { x: number; y: number; e: number }[] = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 0; x < width; x++) {
      const t = terrains[y * width + x];
      if (t !== 0 && t !== 6) {
        candidates.push({ x, y, e: elev[y * width + x] + (t === 4 ? 0.2 : t === 3 ? 0.1 : 0) });
      }
    }
  }
  candidates.sort((a, b) => b.e - a.e);
  const topPool = candidates.slice(0, Math.max(12, Math.floor(candidates.length * 0.35)));

  const tileElev = (x: number, y: number) => elev[y * width + x] ?? 0;

  let attempts = 0;
  while (sources.length < targetRivers && attempts++ < 80 && topPool.length > 0) {
    const pick = topPool[Math.floor(r() * topPool.length)];
    if (sources.some(([sx, sy]) => hexDistance(sx, sy, pick.x, pick.y, width) < 5)) continue;
    sources.push([pick.x, pick.y]);

    // Pick initial edge between pick and one of its lowest neighbors
    const nbs = getNeighbors(pick.x, pick.y, width, height);
    if (nbs.length === 0) continue;
    nbs.sort((a, b) => tileElev(a[0], a[1]) - tileElev(b[0], b[1]));
    let curA: [number, number] = [pick.x, pick.y];
    let curB: [number, number] = nbs[0];

    const commons = getCommonNeighbors(curA[0], curA[1], curB[0], curB[1], width, height);
    if (commons.length === 0) continue;
    let prevVertex: [number, number] | null = commons[0];
    let fwdVertex: [number, number] | null = commons[1] ?? null;

    if (fwdVertex) {
      const e0 = tileElev(commons[0][0], commons[0][1]);
      const e1 = tileElev(fwdVertex[0], fwdVertex[1]);
      if (e0 < e1) {
        prevVertex = fwdVertex;
        fwdVertex = commons[0];
      }
    }

    const visitedEdges = new Set<string>();
    for (let step = 0; step < 30; step++) {
      const tA = terrains[curA[1] * width + curA[0]];
      const tB = terrains[curB[1] * width + curB[0]];
      if (tA === 0 && tB === 0) break;

      const ek = riverEdgeKey(curA[0], curA[1], curB[0], curB[1]);
      if (riverSet.has(ek)) break; // Merged with an existing river
      if (visitedEdges.has(ek)) break;
      visitedEdges.add(ek);
      riverSet.add(ek);

      if (tA === 0 || tB === 0) break; // Reached coastline
      if (!fwdVertex) break; // Reached map boundary

      const C = fwdVertex;
      const opt1: { a: [number, number]; b: [number, number]; prev: [number, number] } = {
        a: curA,
        b: C,
        prev: curB,
      };
      const opt2: { a: [number, number]; b: [number, number]; prev: [number, number] } = {
        a: curB,
        b: C,
        prev: curA,
      };

      const scoreOpt = (opt: typeof opt1) => {
        const nextCommons = getCommonNeighbors(opt.a[0], opt.a[1], opt.b[0], opt.b[1], width, height);
        const nextV = nextCommons.find(([nx, ny]) => nx !== opt.prev[0] || ny !== opt.prev[1]) ?? null;
        const ta = terrains[opt.a[1] * width + opt.a[0]];
        const tb = terrains[opt.b[1] * width + opt.b[0]];
        if (ta === 0 && tb === 0) return 99;
        if (ta === 0 || tb === 0) return -5; // Strong pull into ocean coastline
        const baseE = nextV
          ? (tileElev(opt.a[0], opt.a[1]) + tileElev(opt.b[0], opt.b[1]) + tileElev(nextV[0], nextV[1])) / 3
          : (tileElev(opt.a[0], opt.a[1]) + tileElev(opt.b[0], opt.b[1])) / 2 - 0.15;
        return baseE + (r() - 0.5) * 0.12;
      };

      const chosen = scoreOpt(opt1) <= scoreOpt(opt2) ? opt1 : opt2;
      const nextCommons = getCommonNeighbors(chosen.a[0], chosen.a[1], chosen.b[0], chosen.b[1], width, height);
      const nextV = nextCommons.find(([nx, ny]) => nx !== chosen.prev[0] || ny !== chosen.prev[1]) ?? null;

      curA = chosen.a;
      curB = chosen.b;
      prevVertex = chosen.prev;
      fwdVertex = nextV;
      void prevVertex;
    }
  }

  return Array.from(riverSet);
}

export function generatePlanetWorld(config: PlanetConfig): GeneratedWorld {
  const [width, height] = MAP_SIZES[config.size];
  const polarRows = Math.max(1, Math.round(height * 0.14));
  const northY = Math.max(3, polarRows + 1);
  const southY = Math.min(height - 4, height - polarRows - 2);
  const r = createRng(config.seed);
  const scale = (width * height) / 330;
  const effectivePreFallPop = clampPreFallPopulation(config.preFallPopulation);
  const preFallT = preFallPopulationFactor(effectivePreFallPop);
  // Separate deterministic RNG streams for ruin clusters and inter-cluster roads so
  // base terrain, capitals, and names remain stable for the same seed.
  const ruinsRng = createRng((config.seed ^ 0x6b2f91d3) >>> 0);
  const roadsRng = createRng((config.seed ^ 0x2c8a47e5) >>> 0);

  // Pick seeded-random capital positions, keeping factions reasonably far apart.
  const capitalCandidates: [number, number][] = [];
  for (let y = northY; y <= southY; y++) {
    for (let x = 0; x < width; x++) capitalCandidates.push([x, y]);
  }
  for (let i = capitalCandidates.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [capitalCandidates[i], capitalCandidates[j]] = [capitalCandidates[j], capitalCandidates[i]];
  }
  const capitals: [number, number][] = [];
  const minCapitalDistance = Math.max(4, Math.floor(Math.min(width, height) * 0.3));
  for (const candidate of capitalCandidates) {
    if (capitals.every(([x, y]) =>
      hexDistance(x, y, candidate[0], candidate[1], width) >= minCapitalDistance
    )) {
      capitals.push(candidate);
      if (capitals.length >= config.players) break;
    }
  }
  // Small maps may not fit all factions at the preferred distance.
  while (capitals.length < config.players) {
    const candidate = capitalCandidates.find(([x, y]) =>
      !capitals.some(([cx, cy]) => cx === x && cy === y)
    );
    if (!candidate) break;
    capitals.push(candidate);
  }
  const activeCaps = capitals;

  const smooth = (arr: number[]) =>
    arr.map((v, idx) => {
      const x = idx % width;
      const y = (idx / width) | 0;
      let sum = v * 2;
      let count = 2;
      for (const [nx, ny] of getNeighbors(x, y, width, height)) {
        sum += arr[ny * width + nx];
        count++;
      }
      return sum / count;
    });

  const quantile = (arr: number[], p: number) =>
    [...arr].sort((a, b) => a - b)[Math.floor(p * (arr.length - 1))];

  let elev = Array.from({ length: width * height }, r);
  let moist = Array.from({ length: width * height }, r);
  elev = smooth(smooth(smooth(elev)));
  moist = smooth(smooth(moist));

  const eWater = quantile(elev, [0.08, 0.19, 0.36][config.water]);
  const eHills = quantile(elev, [0.9, 0.79, 0.68][config.ruggedness]);
  const eMount = quantile(elev, [0.97, 0.92, 0.87][config.ruggedness]);
  const mDry = quantile(moist, [0.46, 0.24, 0.1][config.climate]);
  const mWet = quantile(moist, [0.9, 0.7, 0.52][config.climate]);

  const terrains: TerrainType[] = elev.map((v, idx) =>
    v < eWater
      ? 0
      : v > eMount
        ? 4
        : v > eHills
          ? 3
          : moist[idx] < mDry
            ? 5
            : moist[idx] > mWet
              ? 2
              : 1
  );

  // Impassable mountain chains
  const mountainChainCount = Math.max(2, Math.round([2, 4, 7][config.ruggedness] * scale));
  for (let i = 0; i < mountainChainCount; i++) {
    let x = Math.floor(r() * width);
    let y = Math.floor(r() * height);
    let d = Math.floor(r() * 6);
    for (let len = 5 + Math.floor(r() * 8); len > 0; len--) {
      terrains[y * width + x] = 4;
      const dir = DIRS_ODD_R[y & 1][d];
      const nx = wrapX(x + dir[0], width);
      const ny = y + dir[1];
      if (ny < 0 || ny >= height) break;
      x = nx;
      y = ny;
      if (r() < 0.35) d = (d + (r() < 0.5 ? 1 : 5)) % 6;
    }
  }

  // Craters
  const craterCount = Math.max(1, Math.round([1, 2, 4][config.ruggedness] * scale));
  for (let i = 0; i < craterCount; i++) {
    const cx = Math.floor(r() * width);
    const cy = 2 + Math.floor(r() * (height - 4));
    const gap = Math.floor(r() * 6);
    let k = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (hexDistance(x, y, cx, cy, width) === 2 && k++ % 6 !== gap) {
          terrains[y * width + x] = 4;
        }
      }
    }
  }

  // Clear starting capitals and ensure at least 1 nearby fertile plains hex
  for (const [cx, cy] of activeCaps) {
    terrains[cy * width + cx] = 1;
    const nbs = getNeighbors(cx, cy, width, height);
    for (const [nx, ny] of nbs) {
      if (terrains[ny * width + nx] === 4 || terrains[ny * width + nx] === 0) {
        terrains[ny * width + nx] = 1;
      }
    }
    const hasPlainsNear = nbs.some(([nx, ny]) => terrains[ny * width + nx] === 1);
    if (!hasPlainsNear && nbs[1]) {
      terrains[nbs[1][1] * width + nbs[1][0]] = 1;
    }
  }

  // Polar glaciers: frozen caps along the top and bottom map edges
  for (let y = 0; y < height; y++) {
    if (y >= polarRows && y < height - polarRows) continue;
    for (let x = 0; x < width; x++) {
      if (terrains[y * width + x] !== 0) {
        terrains[y * width + x] = 7;
      }
    }
  }

  // Neutral cities
  const neutralSpots: [number, number][] = [];
  let tries = 0;
  const targetNeutral = config.noNeutrals ? 0 : Math.round(5 * scale);
  while (neutralSpots.length < targetNeutral && tries++ < 600) {
    const x = Math.floor(r() * width);
    const y = Math.floor(r() * height);
    if (TERRAIN_MOVE_COST[terrains[y * width + x]] > 9 || terrains[y * width + x] === 7) continue;
    if ([...activeCaps, ...neutralSpots].some(([px, py]) => hexDistance(x, y, px, py, width) < 5)) continue;
    neutralSpots.push([x, y]);
  }

  // Ensure full passable connectivity across all capitals & neutral cities
  const passable = (t: TerrainType) => TERRAIN_MOVE_COST[t] < 9;
  const flood = () => {
    const seen = new Set<string>([hexKey(activeCaps[0][0], activeCaps[0][1])]);
    const queue: [number, number][] = [activeCaps[0]];
    while (queue.length) {
      const [cx, cy] = queue.shift()!;
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        const k = hexKey(nx, ny);
        if (!seen.has(k) && passable(terrains[ny * width + nx])) {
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
    const prev = new Map<string, [number, number] | null>([[hexKey(target[0], target[1]), null]]);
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
    for (
      let c = end ? prev.get(hexKey(end[0], end[1])) : null;
      c;
      c = prev.get(hexKey(c[0], c[1]))
    ) {
      if (!passable(terrains[c[1] * width + c[0]])) {
        terrains[c[1] * width + c[0]] = r() < 0.5 ? 1 : 3;
      }
    }
    connected = flood();
  }

  // Generate hex-edge rivers flowing downhill toward coastlines
  const riverEdges = generateRiverEdges(width, height, terrains, elev, config.water, r);

  // Build tiles array (store baseTerrain on every tile so depleted ruins can revert cleanly)
  const tiles: HexTile[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const baseTerrain = terrains[y * width + x];
      tiles.push({
        x,
        y,
        terrain: baseTerrain,
        baseTerrain,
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

  // Cities (spawn on ruins!)
  const cities: City[] = [];
  const citySet = new Set<string>();
  const roadEdges: Record<string, RoadTier> = {};
  const riverSet = new Set(riverEdges);
  activeCaps.forEach(([cx, cy], idx) => {
    const capId = `cap-${idx}`;
    citySet.add(hexKey(cx, cy));
    const capTile = tiles[cy * width + cx];
    capTile.owner = idx;
    capTile.regionCityId = capId;
    capTile.road = 2; // Capitals start with highway hub
    capTile.ruins = makeRuins(r, 'capital');
    // Capital starts with public Recyclers and starter Truck Station owned by the player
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

    // Preserve the existing seeded RNG sequence: name first, then population, then city setup.
    const cityName = generateCityName(r, idx, true);
    const cityPop = rollInitialCityPopulation(idx, true, r, preFallT);

    // Spawn exactly 1 best starter farm within the capital's starting 1-hex border (no duplicates).
    const farmYield = (fx: number, fy: number) => {
      const tile = tiles[fy * width + fx];
      if (!tile) return 0;
      const onRiv = tileHasRiver(riverSet, fx, fy, width, height);
      return TERRAIN_FERTILITY[tile.terrain] * (onRiv ? 1.25 : 1.0);
    };
    const bestFarmTile = nbs
      .filter(([fx, fy]) => {
        const tile = tiles[fy * width + fx];
        return !!tile && tile.buildings.length === 0 && TERRAIN_FERTILITY[tile.terrain] > 0;
      })
      .sort((a, b) => farmYield(b[0], b[1]) - farmYield(a[0], a[1]))[0];
    if (bestFarmTile) {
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
    }

    cities.push(makeInitialCity(capId, cityName, cx, cy, idx, true, cityPop, r));
  });

  neutralSpots.forEach(([nx, ny], idx) => {
    citySet.add(hexKey(nx, ny));
    const nTile = tiles[ny * width + nx];
    if ((nTile.baseTerrain ?? nTile.terrain) === 2) nTile.baseTerrain = 1;
    if (nTile.terrain === 2) nTile.terrain = 1;
    nTile.ruins = makeRuins(r, 'city');
    nTile.road = 1;
    const cityName = generateCityName(r, idx, false);
    const cityPop = rollInitialCityPopulation(-1, false, r, preFallT);
    cities.push(makeInitialCity(`neu-${idx}`, cityName, nx, ny, -1, false, cityPop, r));
  });

  // Free Villages outside faction control (sources of labor migration and private trade)
  const villagePopMult = 0.45 + preFallT * 1.15;
  const computeVillagePop = (tile: HexTile) => {
    // Terrain base range: Plains highest (50k-75k reachable), harsher terrains lower (5k-7k floor)
    let minBase = 5000;
    let maxBase = 9000;
    if (tile.terrain === 1) {
      minBase = 30000;
      maxBase = 66000;
    } else if (tile.terrain === 2) {
      minBase = 18000;
      maxBase = 44000;
    } else if (tile.terrain === 3) {
      minBase = 10000;
      maxBase = 24000;
    } else if (tile.terrain === 5) {
      minBase = 5000;
      maxBase = 12000;
    }

    const climateMult = config.climate === 0 ? 0.78 : config.climate === 2 ? 1.08 : 1.0;
    const onRiver = tileHasRiver(riverSet, tile.x, tile.y, width, height);
    const riverMult = onRiver ? 1.12 : 1.0;

    const rawPop = (minBase + r() * (maxBase - minBase)) * climateMult * riverMult * villagePopMult;
    const minClamp = Math.round((3000 + preFallT * 4500) + r() * 1500);
    const pop = Math.max(minClamp, Math.min(72000, Math.round(rawPop)));
    const maxPop = Math.min(75000, Math.max(pop, Math.round(pop * (1.15 + r() * 0.15))));
    return { pop, maxPop };
  };

  const villages: Village[] = [];
  const villageSet = new Set<string>();
  const targetVillages = Math.max(5, Math.round(9 * scale));
  let vTries = 0;
  while (villages.length < targetVillages && vTries++ < 800) {
    const vx = Math.floor(r() * width);
    const vy = Math.floor(r() * height);
    const t = tiles[vy * width + vx];
    if (TERRAIN_MOVE_COST[t.terrain] > 9 || t.terrain === 4 || t.terrain === 7) continue;
    if (t.owner !== -1) continue;
    const vk = hexKey(vx, vy);
    if (citySet.has(vk) || villageSet.has(vk)) continue;
    if (cities.some((c) => hexDistance(c.x, c.y, vx, vy, width) < 3)) continue;
    if (villages.some((v) => hexDistance(v.x, v.y, vx, vy, width) < 3)) continue;

    const { pop, maxPop } = computeVillagePop(t);
    const qol = Math.round(12 + r() * 7);
    villageSet.add(vk);
    villages.push({
      id: `vil-${villages.length}`,
      name: generateVillageName(r),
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

  // Guarantee at least 1 village within distance 3..6 of each capital
  for (const [cx, cy] of activeCaps) {
    const hasNear = villages.some((v) => hexDistance(v.x, v.y, cx, cy, width) <= 6);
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
            TERRAIN_MOVE_COST[t.terrain] < 9 &&
            t.owner === -1 &&
            !citySet.has(k) &&
            !villageSet.has(k)
          ) {
            candidates.push([x, y]);
          }
        }
      }
      if (candidates.length > 0) {
        const [vx, vy] = candidates[Math.floor(r() * candidates.length)];
        const { pop, maxPop } = computeVillagePop(tiles[vy * width + vx]);
        villageSet.add(hexKey(vx, vy));
        villages.push({
          id: `vil-${villages.length}`,
          name: generateVillageName(r),
          x: vx,
          y: vy,
          pop,
          maxPop,
          qol: Math.round(12 + r() * 7),
          lastMigrationOut: 0,
          lastTargetCityName: null,
          creditsCents: Math.max(5000, Math.round(pop * 12)),
        });
      }
    }
  }

  // Build ruin clusters scaled with a steep convex curve of pre-fall population so ruins
  // remain modest at tens of millions (e.g. 75M) and only approach full coverage near 1 trillion.
  interface RuinClusterDef {
    id: number;
    cx: number;
    cy: number;
    radius: number;
    tier: 'capital' | 'city' | 'wild';
    isCity: boolean;
  }

  const clearForestForRuins = (tile: HexTile) => {
    if ((tile.baseTerrain ?? tile.terrain) === 2) {
      tile.baseTerrain = 1;
    }
    if (tile.terrain === 2) {
      tile.terrain = 1;
    }
    tile.forestTimber = undefined;
    tile.forestMaxTimber = undefined;
  };

  const canCarryRuins = (tile: HexTile) => {
    const bt = tile.baseTerrain ?? tile.terrain;
    if (tile.buildings.some((b) => b.type === 'farm')) return false;
    return bt !== 0 && bt !== 4 && bt !== 6 && bt !== 7;
  };

  const ruinsT = Math.pow(preFallT, 3);
  const ruinClusters: RuinClusterDef[] = [];
  const tileClusterId = new Int16Array(width * height).fill(-1);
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

  // Capitals always sit at a ruin cluster center.
  for (const [cx, cy] of activeCaps) {
    const radius = Math.max(
      1,
      Math.round(clusterRadiusBase + (ruinsT > 0.1 ? ruinsRng() * 1.1 : ruinsRng() * 0.45))
    );
    const id = ruinClusters.length;
    ruinClusters.push({ id, cx, cy, radius, tier: 'capital', isCity: true });
  }

  // Some neutral cities also expand into ruin clusters (higher fraction near 1 trillion).
  const neutralClusterProb = 0.35 + ruinsT * 0.6;
  for (const [nx, ny] of neutralSpots) {
    if (ruinsRng() <= neutralClusterProb || ruinsT >= 0.72) {
      const radius = Math.max(
        1,
        Math.round(clusterRadiusBase * (0.75 + ruinsRng() * 0.45))
      );
      const id = ruinClusters.length;
      ruinClusters.push({ id, cx: nx, cy: ny, radius, tier: 'city', isCity: true });
    }
  }

  // Additional wild ruin clusters remain rare at low/mid population and surge near 1 trillion.
  const targetWildClusters =
    ruinsT < 0.04
      ? 0
      : Math.max(1, Math.round((Math.pow(ruinsT, 2.2) * 11 + ruinsT * 3.0) * scale));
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
      Math.round(clusterRadiusBase * (0.65 + ruinsRng() * 0.55))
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

  // Always claim each cluster's center tile first.
  for (const cl of ruinClusters) {
    const centerTile = tiles[cl.cy * width + cl.cx];
    if (centerTile && canCarryRuins(centerTile)) {
      assignRuinCluster(centerTile, cl);
    }
  }

  // Small pre-fall population keeps cities as a single ruined hex.
  // Once population grows past the threshold, clusters surround their center with
  // a ring of low-reserve ruins instead of sticking out into a single neighbor hex.
  const SURROUND_POP_THRESHOLD = 0.16;
  const sectorOrder = [0, 1, 2, 3, 4, 5];
  for (const cl of ruinClusters) {
    if (preFallT < SURROUND_POP_THRESHOLD) continue;

    const maxSearchR = Math.max(1, Math.min(7, Math.floor(cl.radius + 0.4 + ruinsT * 0.8)));
    const [cxPx, cyPx] = hexCenter(cl.cx, cl.cy);
    const ring1: { tile: HexTile; score: number }[] = [];
    const outerBuckets: { tile: HexTile; d: number; score: number }[][] = [[], [], [], [], [], []];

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

    // Ring 1: surround the central hex rather than picking just 1 neighbor.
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
        Math.max(Math.min(ring1.length, minSurround), Math.round(ring1.length * tierRing1Frac))
      );
      for (let i = 0; i < ring1Count; i++) {
        assignRuinCluster(ring1[i].tile, cl);
      }
    }

    // Outer rings (d >= 2): scatter across 6 shuffled angular sectors scaled by ruinsT.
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

  // At near-maximum pre-fall population (approaching 1 trillion), fill remaining passable pockets
  // so ruins span nearly the entire map.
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
          const d = hexDistance(x, y, ruinClusters[i].cx, ruinClusters[i].cy, width);
          if (d < minD) {
            minD = d;
            nearest = ruinClusters[i];
          }
        }
        assignRuinCluster(tile, nearest);
      }
    }
  }

  // Populate ruin reserves scaled by cluster proximity & neighbor count (rich interior, sparser edges).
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
      densityMult = 0.95 + centerProx * 0.9 + (adjRuins / 6) * 0.85 + ruinsT * 0.5;
    } else {
      // Surrounding hexes start as genuine low-reserve outskirts (<5000) and densify smoothly with ruinsT.
      const edgeFactor = Math.pow(centerProx, 1.2) * (0.35 + (adjRuins / 6) * 0.65);
      const rawMult = 0.05 + ruinsT * 0.85 + edgeFactor * (0.14 + ruinsT * 1.15);
      const isOuterEdge = dist >= Math.max(1, cl.radius) && ruinsT < 0.35;
      densityMult = isOuterEdge
        ? Math.min(0.2, rawMult) * (0.55 + ruinsRng() * 0.7)
        : rawMult * (0.75 + ruinsRng() * 0.5);
    }
    tile.ruins = makeRuins(ruinsRng, cl.tier, densityMult);
    clearForestForRuins(tile);
    syncTileRuinsTerrain(tile);
  }

  // Ensure every capital retains ruins and every existing city ruin hex has cluster metadata & no forest.
  for (const city of cities) {
    const cTile = tiles[city.y * width + city.x];
    if (!cTile) continue;
    if (city.isCapital && !cTile.ruins) {
      cTile.ruins = makeRuins(ruinsRng, 'capital', 1 + ruinsT * 0.6);
    }
    if (cTile.ruins) {
      if (!cTile.ruinClusterCenter) cTile.ruinClusterCenter = [city.x, city.y];
      if (!cTile.ruinClusterDir) cTile.ruinClusterDir = { dx: 0, dy: 0 };
      clearForestForRuins(cTile);
      syncTileRuinsTerrain(cTile);
    }
  }

  // Procedural deposit placement for 6 mineral/fluid deposits (Timber comes from Forest terrain!).
  // Increasing pre-fall population proportionally reduces ALL deposit counts including water (up to -70% at max).
  const depositScaleMult = 1 - PRE_FALL_DEPOSIT_MAX_REDUCTION * preFallT;
  const canPlaceDeposit = (x: number, y: number, allowRuins = false) => {
    const t = tiles[y * width + x];
    const bt = t.baseTerrain ?? t.terrain;
    const k = hexKey(x, y);
    return (
      bt !== 0 &&
      bt !== 4 &&
      bt !== 6 &&
      bt !== 7 &&
      !t.deposit &&
      (allowRuins || !t.ruins) &&
      t.buildings.length === 0 &&
      !citySet.has(k) &&
      !villageSet.has(k)
    );
  };

  // Water target respects the exact same pre-fall reduction multiplier (starter water counts toward it).
  const scaledSpawnCount = (base: number) =>
    Math.max(1, Math.round(base * scale * depositScaleMult));
  const waterTotalTarget = Math.max(1, Math.round(8 * scale * depositScaleMult));
  let waterPlaced = 0;

  // Keep guaranteed starter water deposits near capitals while respecting the reduced water budget.
  const starterWaterIndex = 1;
  for (const [cx, cy] of activeCaps) {
    if (waterPlaced >= waterTotalTarget && preFallT > 0.7) break;
    const ring: [number, number][] = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const d = hexDistance(cx, cy, x, y, width);
        if (d >= 1 && d <= 3 && canPlaceDeposit(x, y, false)) ring.push([x, y]);
      }
    }
    // Fallback onto ruins tiles when dense clusters fill the capital ring.
    if (ring.length === 0) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const d = hexDistance(cx, cy, x, y, width);
          if (d >= 1 && d <= 3 && canPlaceDeposit(x, y, true)) ring.push([x, y]);
        }
      }
    }
    for (let i = ring.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [ring[i], ring[j]] = [ring[j], ring[i]];
    }
    const waterSpot = ring[Math.min(starterWaterIndex, ring.length - 1)];
    if (waterSpot) {
      const tile = tiles[waterSpot[1] * width + waterSpot[0]];
      tile.deposit = makeDeposit('water', tile.baseTerrain ?? tile.terrain, r, 2);
      waterPlaced++;
    }
  }

  const specs: { type: RawResourceType; target: number }[] = [
    { type: 'water', target: Math.max(0, waterTotalTarget - waterPlaced) },
    { type: 'iron', target: scaledSpawnCount(4) },
    { type: 'coal', target: scaledSpawnCount(3.5) },
    { type: 'oil', target: scaledSpawnCount(3) },
    { type: 'rare', target: scaledSpawnCount(2) },
    { type: 'uranium', target: scaledSpawnCount(1.5) },
  ];

  for (const spec of specs) {
    let placed = 0;
    let attempts = 0;
    while (placed < spec.target && attempts++ < 650) {
      const x = Math.floor(r() * width);
      const y = Math.floor(r() * height);
      const allowRuins = attempts > 220 || preFallT > 0.65;
      if (!canPlaceDeposit(x, y, allowRuins)) continue;
      const tile = tiles[y * width + x];
      const bt = tile.baseTerrain ?? tile.terrain;

      // Water keeps its existing terrain preference; all other deposits are terrain-agnostic.
      if (spec.type === 'water') {
        const nearWater = getNeighbors(x, y, width, height).some(
          ([nx, ny]) => (tiles[ny * width + nx].baseTerrain ?? tiles[ny * width + nx].terrain) === 0
        );
        const weight = nearWater
          ? 6
          : bt === 1 ? 2.2
          : bt === 2 ? 2.5
          : bt === 5 ? 0.8 : 0.4;
        if (r() >= weight / 7) continue;
      }

      tile.deposit = makeDeposit(spec.type, bt, r);
      placed++;
    }
  }

  // Simulate ruined mining/extraction stations on some resource deposits.
  // Mechanically identical to ordinary ruins (and clears any forest on the hex).
  const depositRuinsTiles: HexTile[] = [];
  const miningRuinProb = 0.22 + ruinsT * 0.35;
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
    syncTileRuinsTerrain(tile);
    depositRuinsTiles.push(tile);
  }

  // Spawn ancient broken dirt roads directly between cluster centers (and cities outside clusters),
  // plus random spur roads from ruined mining deposits to nearby centers.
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
      nodes.push({ id: `city-${city.id}`, x: city.x, y: city.y, clusterId: cid });
    }

    const maxRoadDist = Math.round(6 + preFallT * 14);
    const maxLinks = Math.max(1, Math.round((0.45 + ruinsT * 1.4) * nodes.length));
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
      const bt = t.baseTerrain ?? t.terrain;
      return bt !== 0 && bt !== 4 && bt !== 6 && bt !== 7;
    };

    // Weighted shortest path directly between centers, preferring existing roads
    // so routes merge naturally into a coherent highway network.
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
          const existingTier = roadEdges[riverEdgeKey(cur.x, cur.y, nx, ny)] ?? 0;
          const stepCost = existingTier > 0 ? 0.55 : tiles[ny * width + nx].ruins ? 0.95 : 1.05;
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

    const layBrokenRoad = (path: [number, number][], breakProb: number): boolean => {
      let placedEdge = false;
      for (let i = 0; i < path.length - 1; i++) {
        const [ax, ay] = path[i];
        const [bx, by] = path[i + 1];
        if (path.length >= 4 && roadsRng() < breakProb) continue;
        const delta = setRoadEdgeTier(roadEdges, ax, ay, bx, by, 1);
        if (delta > 0 || (roadEdges[riverEdgeKey(ax, ay, bx, by)] ?? 0) >= 1) {
          tiles[ay * width + ax].road = Math.max(tiles[ay * width + ax].road, 1) as RoadTier;
          tiles[by * width + bx].road = Math.max(tiles[by * width + bx].road, 1) as RoadTier;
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

    // Random spur roads connecting ruined mining stations to nearby cluster/city centers.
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

  // Initialize finite forest timber reserves on every non-ruin forest tile
  // (edge: ~5k, interior 6 neighbors: up to 3x = 15k, avg ~10k).
  // Uses a separate deterministic RNG so existing seeded world generation is preserved.
  const forestRng = createRng((config.seed ^ 0x4f1e3a7) >>> 0);
  for (const tile of tiles) {
    if ((tile.baseTerrain ?? tile.terrain) !== 2 || tile.ruins) continue;
    let adjForests = 0;
    for (const [nx, ny] of getNeighbors(tile.x, tile.y, width, height)) {
      const nt = tiles[ny * width + nx];
      if ((nt?.baseTerrain ?? nt?.terrain) === 2 && !nt.ruins) adjForests++;
    }
    const mult = 1 + (adjForests / 6) * (FOREST_INTERIOR_MAX_MULT - 1);
    const maxTimber = Math.round(FOREST_BASE_TIMBER * mult * (0.9 + forestRng() * 0.2));
    tile.forestMaxTimber = maxTimber;
    tile.forestTimber = maxTimber;
  }

  return { width, height, tiles, riverEdges, roadEdges, cities, villages, capitals };
}
