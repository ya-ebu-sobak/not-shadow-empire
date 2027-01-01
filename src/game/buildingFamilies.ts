import {
  CITY_BUILDING_TO_SECTOR,
  HEX_BUILDING_TO_SECTOR,
  SECTOR_DEFS,
} from './constants';
import type {
  AssetSector,
  GameState,
  HexBuildingType,
  RawResourceType,
} from './types';
import { hexKey } from './hexMath';

export const SQRT3_BUILDING = Math.sqrt(3);

export type BuildingFamily =
  | 'farm'
  | 'wood'
  | 'mine'
  | 'water'
  | 'power'
  | 'factory'
  | 'home'
  | 'log'
  | 'ruin';

export const BUILDING_FAMILY_ORDER: readonly BuildingFamily[] = [
  'farm',
  'wood',
  'mine',
  'water',
  'power',
  'factory',
  'home',
  'log',
  'ruin',
];

export type BuildingPatternKind =
  | 'hlines'
  | 'diag'
  | 'diagGrid'
  | 'dots'
  | 'grid'
  | 'vlines'
  | 'squares'
  | 'checker'
  | 'dashes';

export interface BuildingFamilyPatternSpec {
  kind: BuildingPatternKind;
  /** Reference spacing in px at a 124 px wide hex. */
  step: number;
  /** Reference stroke width in px at a 124 px wide hex. */
  thickness?: number;
  /** Reference dot radius in px at a 124 px wide hex. */
  dotRadius?: number;
  /** Reference tile dimensions (for tile-based fills). */
  tile?: number;
  /** Reference filled square / cell size (for tile-based fills). */
  cell?: number;
  color: string;
}

export interface BuildingFamilyMeta {
  id: BuildingFamily;
  label: string;
  baseColor: string;
  pattern: BuildingFamilyPatternSpec;
}

export const BUILDING_FAMILY_META: Record<BuildingFamily, BuildingFamilyMeta> = {
  farm: {
    id: 'farm',
    label: 'Агроферма',
    baseColor: '#a3a468',
    pattern: {
      kind: 'hlines',
      step: 5,
      thickness: 1,
      color: 'rgba(25,30,10,0.5)',
    },
  },
  wood: {
    id: 'wood',
    label: 'Углежог',
    baseColor: '#8a7358',
    pattern: {
      kind: 'diag',
      step: 6,
      thickness: 1,
      color: 'rgba(30,20,10,0.45)',
    },
  },
  mine: {
    id: 'mine',
    label: 'Добыча',
    baseColor: '#5a5651',
    pattern: {
      kind: 'diagGrid',
      step: 6,
      thickness: 0.9,
      color: 'rgba(0,0,0,0.4)',
    },
  },
  water: {
    id: 'water',
    label: 'Водоснабжение',
    baseColor: '#4f7f9a',
    pattern: {
      kind: 'dots',
      step: 6,
      dotRadius: 0.9,
      color: 'rgba(255,255,255,0.5)',
    },
  },
  power: {
    id: 'power',
    label: 'Энергетика',
    baseColor: '#4f6073',
    pattern: {
      kind: 'grid',
      step: 6,
      thickness: 0.8,
      color: 'rgba(190,215,240,0.38)',
    },
  },
  factory: {
    id: 'factory',
    label: 'Заводы',
    baseColor: '#7b7f84',
    pattern: {
      kind: 'vlines',
      step: 4,
      thickness: 1.2,
      color: 'rgba(0,0,0,0.32)',
    },
  },
  home: {
    id: 'home',
    label: 'Жильё и услуги',
    baseColor: '#9a6a5a',
    pattern: {
      kind: 'squares',
      step: 7,
      tile: 7,
      cell: 4,
      color: 'rgba(0,0,0,0.25)',
    },
  },
  log: {
    id: 'log',
    label: 'Логистика',
    baseColor: '#7b6f8a',
    pattern: {
      kind: 'checker',
      step: 8,
      tile: 8,
      cell: 4,
      color: 'rgba(0,0,0,0.25)',
    },
  },
  ruin: {
    id: 'ruin',
    label: 'Утилизация руин',
    baseColor: '#b9b09c',
    pattern: {
      kind: 'dashes',
      step: 7,
      tile: 7,
      thickness: 1,
      color: 'rgba(0,0,0,0.45)',
    },
  },
};

/** Tunable constants for the map building/development layer. */
export const BUILDING_LAYER_SETTINGS = {
  /** Hex width in px used as reference for all layer geometry and hatch sizes. */
  referenceHexWidthPx: 124,
  /** Site apothem relative to the full hex apothem (57 of 62). */
  siteApothemRatio: 57 / 62,
  /** Total micro-hex cells inside a site. */
  cellCount: 37,
  /** N at which the hex becomes completely full. */
  densityCap: 1000,
  /** Exponent for K = round(37 * (N / densityCap) ^ densityExponent). */
  densityExponent: 1.2,
  /** Overflow ring inset per tier, in reference px. */
  overflowRingInsetPx: 4.5,
  /** Maximum number of overflow rings. */
  overflowMaxTiers: 3,
  /** Screen hex-width thresholds (CSS px) between LOD levels. */
  lodMediumMinHexWidthPx: 60,
  lodCloseMinHexWidthPx: 105,
  /** Micro-hex grid reference geometry (px at 124 px hex width). */
  microHexHeightPx: 20,
  microHexColumnCounts: [4, 5, 6, 7, 6, 5, 4] as readonly number[],
  /** Pattern minimums. */
  minLineThicknessPx: 0.65,
  minDotRadiusPx: 0.6,
  minPatternStepPx: 3,
  minTileStepPx: 4,
  farmCloseMinLineThicknessPx: 0.65,
  farmDistantMinLineThicknessPx: 0.85,
  farmDistantMinStepPx: 3,
  farmDistantColor: 'rgba(25,30,10,0.62)',
} as const;

/**
 * Continuous cell paths inside a site, indexed by K.
 * Each value lists cell ids in the exact order cells are occupied.
 */
export const BUILDING_CELL_PATHS: Record<number, readonly number[]> = {
  1: [18],
  2: [18, 11],
  3: [18, 11, 17],
  4: [18, 11, 17, 24],
  5: [18, 25, 24, 17, 11],
  6: [18, 19, 25, 24, 17, 11],
  7: [18, 25, 19, 12, 11, 17, 24],
  8: [18, 25, 19, 12, 11, 10, 17, 24],
  9: [18, 25, 19, 12, 11, 10, 17, 24, 23],
  10: [18, 25, 19, 12, 11, 10, 17, 23, 24, 30],
  11: [18, 25, 26, 19, 12, 11, 10, 17, 23, 24, 30],
  12: [18, 25, 26, 19, 13, 12, 11, 10, 17, 23, 24, 30],
  13: [18, 25, 26, 19, 13, 12, 6, 11, 10, 17, 23, 24, 30],
  14: [18, 25, 26, 19, 13, 12, 11, 6, 5, 10, 17, 23, 24, 30],
  15: [18, 25, 26, 19, 13, 12, 11, 6, 5, 10, 17, 16, 23, 24, 30],
  16: [18, 25, 24, 30, 29, 23, 17, 16, 10, 11, 5, 6, 12, 13, 19, 26],
  17: [18, 25, 19, 13, 12, 11, 6, 5, 10, 17, 16, 23, 24, 29, 30, 31, 26],
  18: [18, 25, 19, 12, 11, 6, 5, 10, 17, 16, 23, 24, 29, 30, 31, 26, 20, 13],
  19: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 20, 13, 7, 6, 5, 10, 16, 23, 29],
  20: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 20, 13, 7, 6, 1, 5, 10, 16, 23, 29],
  21: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 20, 13, 7, 6, 1, 5, 4, 10, 16, 23, 29],
  22: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 20, 13, 7, 6, 1, 5, 10, 4, 9, 16, 23, 29],
  23: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 20, 13, 7, 6, 1, 5, 10, 4, 9, 16, 22, 23, 29],
  24: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 20, 13, 7, 6, 1, 5, 10, 4, 9, 16, 23, 29, 28, 22],
  25: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 20, 13, 7, 6, 1, 5, 10, 4, 9, 16, 23, 22, 28, 29, 34],
  26: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 20, 13, 7, 6, 1, 5, 10, 4, 9, 16, 23, 22, 28, 29, 34, 35],
  27: [18, 25, 19, 12, 11, 17, 24, 30, 31, 32, 26, 20, 13, 7, 6, 1, 5, 10, 4, 9, 16, 23, 22, 28, 29, 34, 35],
  28: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 32, 27, 20, 13, 7, 6, 1, 5, 10, 4, 9, 16, 23, 22, 28, 29, 34, 35],
  29: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 32, 27, 20, 14, 13, 7, 6, 1, 5, 10, 4, 9, 16, 23, 22, 28, 29, 34, 35],
  30: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 32, 27, 20, 13, 14, 8, 7, 6, 1, 5, 10, 4, 9, 16, 23, 22, 28, 29, 34, 35],
  31: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 32, 27, 20, 13, 14, 8, 7, 6, 2, 1, 5, 10, 4, 9, 16, 23, 22, 28, 29, 34, 35],
  32: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 32, 27, 20, 13, 14, 8, 7, 6, 2, 1, 5, 0, 4, 10, 9, 16, 23, 22, 28, 29, 34, 35],
  33: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 32, 27, 20, 13, 14, 8, 7, 6, 2, 1, 5, 0, 4, 10, 16, 9, 15, 22, 23, 28, 29, 34, 35],
  34: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 32, 27, 20, 13, 14, 8, 7, 6, 2, 1, 5, 0, 4, 10, 16, 9, 15, 22, 23, 29, 28, 33, 34, 35],
  35: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 20, 13, 14, 8, 7, 6, 2, 1, 5, 0, 4, 10, 16, 9, 15, 22, 23, 29, 28, 33, 34, 35, 36, 32, 27],
  36: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 20, 13, 7, 6, 2, 1, 5, 0, 4, 10, 16, 9, 15, 22, 23, 29, 28, 33, 34, 35, 36, 32, 27, 21, 14, 8],
  37: [18, 25, 19, 12, 11, 17, 24, 30, 31, 26, 20, 13, 7, 6, 5, 10, 16, 23, 29, 34, 35, 36, 32, 27, 21, 14, 8, 3, 2, 1, 0, 4, 9, 15, 22, 28, 33],
};

export interface MicroHexCell {
  id: number;
  col: number;
  row: number;
  /** Center X in reference px (hex width 124). */
  cx: number;
  /** Center Y in reference px (hex width 124). */
  cy: number;
}

export interface MicroHexEdge {
  cellId: number;
  neighborId: number; // -1 when edge lies on outer boundary of the 37-cell cluster
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function buildMicroHexGeometry(): {
  cells: MicroHexCell[];
  edges: MicroHexEdge[];
  cellRadius: number;
  cellWidth: number;
  cellHeight: number;
} {
  const settings = BUILDING_LAYER_SETTINGS;
  const cellHeight = settings.microHexHeightPx;
  const cellWidth = (2 * cellHeight) / SQRT3_BUILDING;
  const cellRadius = cellHeight / SQRT3_BUILDING;
  const cells: MicroHexCell[] = [];

  let id = 0;
  for (let col = 0; col < settings.microHexColumnCounts.length; col++) {
    const n = settings.microHexColumnCounts[col];
    for (let row = 0; row < n; row++) {
      const cx = (col - 3) * 0.75 * cellWidth;
      const cy = (row - (n - 1) / 2) * cellHeight;
      cells.push({ id, col, row, cx, cy });
      id++;
    }
  }

  // Build all cell edges and match shared edges to discover neighbours.
  interface RawEdge {
    cellId: number;
    neighborId: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }
  const rawEdges: RawEdge[] = [];
  const edgeMap = new Map<string, RawEdge>();
  const r2 = (v: number) => Math.round(v * 100) / 100;
  for (const cell of cells) {
    for (let k = 0; k < 6; k++) {
      const a1 = (Math.PI / 180) * (60 * k);
      const a2 = (Math.PI / 180) * (60 * ((k + 1) % 6));
      const x1 = r2(cell.cx + cellRadius * Math.cos(a1));
      const y1 = r2(cell.cy + cellRadius * Math.sin(a1));
      const x2 = r2(cell.cx + cellRadius * Math.cos(a2));
      const y2 = r2(cell.cy + cellRadius * Math.sin(a2));
      const key =
        x1 < x2 || (x1 === x2 && y1 <= y2)
          ? `${x1},${y1}|${x2},${y2}`
          : `${x2},${y2}|${x1},${y1}`;
      const existing = edgeMap.get(key);
      if (existing) {
        existing.neighborId = cell.id;
        rawEdges.push({
          cellId: cell.id,
          neighborId: existing.cellId,
          x1,
          y1,
          x2,
          y2,
        });
      } else {
        const edge: RawEdge = {
          cellId: cell.id,
          neighborId: -1,
          x1,
          y1,
          x2,
          y2,
        };
        edgeMap.set(key, edge);
        rawEdges.push(edge);
      }
    }
  }

  return { cells, edges: rawEdges, cellRadius, cellWidth, cellHeight };
}

const MICRO_GEO = buildMicroHexGeometry();

export const MICRO_HEX_CELLS: readonly MicroHexCell[] = MICRO_GEO.cells;
export const MICRO_HEX_EDGES: readonly MicroHexEdge[] = MICRO_GEO.edges;
export const MICRO_HEX_RADIUS = MICRO_GEO.cellRadius;
export const MICRO_HEX_WIDTH = MICRO_GEO.cellWidth;
export const MICRO_HEX_HEIGHT = MICRO_GEO.cellHeight;
export const MICRO_HEX_CELLS_BY_ID: readonly MicroHexCell[] = [...MICRO_GEO.cells].sort(
  (a, b) => a.id - b.id
);

/** Full hex circumradius / site circumradius in reference px (hex width 124). */
export const REFERENCE_FULL_HEX_RADIUS = BUILDING_LAYER_SETTINGS.referenceHexWidthPx / SQRT3_BUILDING;
export const REFERENCE_SITE_HEX_RADIUS =
  REFERENCE_FULL_HEX_RADIUS * BUILDING_LAYER_SETTINGS.siteApothemRatio;

export type BuildingFamilyCounts = Partial<Record<BuildingFamily, number>>;

export function getBuildingFamilyForSector(
  sector: AssetSector,
  resource?: RawResourceType
): BuildingFamily | null {
  switch (sector) {
    case 'farm':
    case 'hydroponics':
      return 'farm';
    case 'charcoal_kiln':
      return 'wood';
    case 'water':
    case 'glacier_water':
    case 'wind_water':
      return 'water';
    case 'iron':
    case 'coal':
    case 'oil':
    case 'rare':
    case 'uranium':
      return 'mine';
    case 'deep_extractor':
      if (resource === 'water') return 'water';
      return 'mine';
    case 'recycler':
      return 'ruin';
    case 'wood_power':
    case 'coal_power':
    case 'nuclear_plant':
    case 'solar_panel':
    case 'heating_plant':
      return 'power';
    case 'steel_mill':
    case 'refinery':
    case 'biofuel_plant':
    case 'ammo_plant':
    case 'hitech_fab':
    case 'consumer_goods_factory':
      return 'factory';
    case 'housing':
    case 'hospital':
    case 'security_hq':
    case 'entertainment_hub':
      return 'home';
    case 'truck_station':
    case 'depot':
    case 'city_logistics':
    case 'warehouse':
    case 'outpost':
      return 'log';
    default:
      return null;
  }
}

export function getBuildingFamilyForHexBuildingType(
  type: HexBuildingType,
  resource?: RawResourceType
): BuildingFamily | null {
  const sector = HEX_BUILDING_TO_SECTOR[type];
  if (!sector) return null;
  return getBuildingFamilyForSector(sector, resource);
}

function addCount(
  map: Map<string, BuildingFamilyCounts>,
  key: string,
  family: BuildingFamily | null,
  amount: number
): void {
  if (!family || !Number.isFinite(amount) || amount <= 0) return;
  let counts = map.get(key);
  if (!counts) {
    counts = {};
    map.set(key, counts);
  }
  counts[family] = (counts[family] ?? 0) + amount;
}

/**
 * Aggregate all buildings on every hex into the 9 display families.
 * Authoritative source is state.assets (units per sector). Urban assets with
 * hexId === null are counted on their city's hex. When no assets exist yet
 * (e.g. setup phase or legacy saves) tile.buildings / city.buildings are used
 * as a fallback.
 */
export function computeHexBuildingFamilyCounts(state: GameState): Map<string, BuildingFamilyCounts> {
  const result = new Map<string, BuildingFamilyCounts>();
  const assets = state.assets ?? [];

  if (assets.length > 0) {
    const cityHexById = new Map<string, string>();
    for (const city of state.cities) {
      cityHexById.set(city.id, hexKey(city.x, city.y));
    }
    for (const asset of assets) {
      if (!asset || asset.units <= 0) continue;
      const key = asset.hexId ?? cityHexById.get(asset.cityId);
      if (!key) continue;
      const family = getBuildingFamilyForSector(asset.sector, asset.resource);
      addCount(result, key, family, asset.units);
    }
  } else {
    // Legacy fallback when the property-asset registry is not populated yet.
    for (const tile of state.tiles) {
      if (!tile.buildings || tile.buildings.length === 0) continue;
      const key = hexKey(tile.x, tile.y);
      for (const b of tile.buildings) {
        const sector = HEX_BUILDING_TO_SECTOR[b.type];
        const starter = sector ? SECTOR_DEFS[sector]?.starterUnits ?? 10 : 10;
        const family = sector ? getBuildingFamilyForSector(sector, b.resource) : null;
        addCount(result, key, family, Math.max(1, b.level ?? 1) * starter);
      }
    }
    for (const city of state.cities) {
      const buildings = city.buildings ?? ({} as Record<string, number>);
      const key = hexKey(city.x, city.y);
      for (const [bKey, count] of Object.entries(buildings)) {
        const cnt = Math.max(0, Math.trunc(count ?? 0));
        if (cnt <= 0) continue;
        const sector = CITY_BUILDING_TO_SECTOR[bKey as keyof typeof CITY_BUILDING_TO_SECTOR];
        if (!sector) continue;
        const starter = SECTOR_DEFS[sector]?.starterUnits ?? 10;
        addCount(result, key, getBuildingFamilyForSector(sector), cnt * starter);
      }
    }
  }

  return result;
}

export function buildingCountsSignature(
  counts: BuildingFamilyCounts,
  clusterDir?: { dx: number; dy: number }
): string {
  const parts: string[] = [];
  for (const family of BUILDING_FAMILY_ORDER) {
    const n = counts[family];
    if (n && n > 0) parts.push(`${family}=${Math.round(n * 100) / 100}`);
  }
  if (clusterDir && (Math.abs(clusterDir.dx) > 1e-4 || Math.abs(clusterDir.dy) > 1e-4)) {
    parts.push(`@d=${Math.round(clusterDir.dx * 1000)}:${Math.round(clusterDir.dy * 1000)}`);
  }
  return parts.join(',');
}

export interface BuildingFamilyAllocation {
  family: BuildingFamily;
  count: number;
  cellIds: number[];
}

export interface HexBuildingLayout {
  /** Hash of source counts used to decide whether the layout can be reused. */
  signature: string;
  total: number;
  /** Number of occupied micro-hex cells (1..37). */
  occupiedCells: number;
  /** Overflow contour tiers (0..3). */
  overflowTier: number;
  /** Families sorted by count descending, with their assigned cells. */
  families: BuildingFamilyAllocation[];
  /** Owner of each of the 37 cells, or 'empty'. */
  cellOwners: (BuildingFamily | 'empty')[];
}

export function computeOccupiedCellCount(total: number): number {
  const settings = BUILDING_LAYER_SETTINGS;
  if (total <= 0) return 0;
  const raw = Math.round(
    settings.cellCount * Math.pow(total / settings.densityCap, settings.densityExponent)
  );
  return Math.max(1, Math.min(settings.cellCount, raw));
}

export function computeOverflowTier(total: number): number {
  const settings = BUILDING_LAYER_SETTINGS;
  if (total <= settings.densityCap) return 0;
  const ratio = total / settings.densityCap;
  const tier = Math.floor(Math.log(ratio) / Math.log(3) + 1e-9);
  return Math.max(0, Math.min(settings.overflowMaxTiers, tier));
}

/**
 * Compute per-hex cell allocation:
 * sort families desc, keep top K, apportion K cells by largest remainder with
 * minimum 1 per family, then lay families out along the continuous PATHS[K].
 */
export function computeHexBuildingLayout(
  counts: BuildingFamilyCounts,
  signature?: string,
  clusterDir?: { dx: number; dy: number }
): HexBuildingLayout | null {
  const entries: { family: BuildingFamily; count: number; order: number }[] = [];
  let total = 0;
  for (let i = 0; i < BUILDING_FAMILY_ORDER.length; i++) {
    const family = BUILDING_FAMILY_ORDER[i];
    const count = counts[family] ?? 0;
    if (count > 0) {
      entries.push({ family, count, order: i });
      total += count;
    }
  }
  if (entries.length === 0 || total <= 0) return null;

  const K = computeOccupiedCellCount(total);
  entries.sort((a, b) => b.count - a.count || a.order - b.order);
  const hasRuinEntry = entries.some((e) => e.family === 'ruin');
  const hasAssetEntry = entries.some((e) => e.family !== 'ruin');

  // When assets and ruins share a hex, keep assets in the center core and let
  // ruins wrap around them (always keeping the ruin entry eligible even when small).
  let active = entries.slice(0, K);
  if (hasRuinEntry && hasAssetEntry) {
    const ruinItem = entries.find((e) => e.family === 'ruin')!;
    const assetItems = entries.filter((e) => e.family !== 'ruin').slice(0, Math.max(1, K - 1));
    active = [...assetItems, ruinItem];
    if (active.length > K) active = active.slice(0, K);
  }
  const m = active.length;

  const activeTotal = active.reduce((s, e) => s + e.count, 0);
  const ideal = active.map((e) => (e.count / Math.max(1e-9, activeTotal)) * K);
  const alloc = ideal.map((q) => Math.max(1, Math.floor(q)));
  let sum = alloc.reduce((s, n) => s + n, 0);

  // Over-allocated: take cells from the most "overfull" family, but never below 1.
  while (sum > K) {
    let bestIdx = -1;
    let bestExcess = -Infinity;
    for (let i = 0; i < m; i++) {
      if (alloc[i] <= 1) continue;
      const excess = alloc[i] - ideal[i];
      if (excess > bestExcess + 1e-12) {
        bestExcess = excess;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    alloc[bestIdx]--;
    sum--;
  }

  // Under-allocated: largest remainder method.
  while (sum < K) {
    let bestIdx = -1;
    let bestRemainder = -Infinity;
    for (let i = 0; i < m; i++) {
      const remainder = ideal[i] - alloc[i];
      if (remainder > bestRemainder + 1e-12) {
        bestRemainder = remainder;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    alloc[bestIdx]++;
    sum++;
  }

  const families: BuildingFamilyAllocation[] = [];
  const cellOwners: (BuildingFamily | 'empty')[] = new Array(37).fill('empty');

  const dirLen = clusterDir ? Math.hypot(clusterDir.dx, clusterDir.dy) : 0;
  const hasDir = hasRuinEntry && dirLen > 1e-4;
  const ndx = hasDir && clusterDir ? clusterDir.dx / dirLen : 0;
  const ndy = hasDir && clusterDir ? clusterDir.dy / dirLen : 0;

  if (hasRuinEntry && (hasAssetEntry || hasDir)) {
    const usedCells = new Set<number>();
    const assetIndices: number[] = [];
    let assetCellTotal = 0;
    let ruinIndex = -1;
    for (let i = 0; i < m; i++) {
      if (active[i].family === 'ruin') {
        ruinIndex = i;
      } else {
        assetIndices.push(i);
        assetCellTotal += alloc[i];
      }
    }

    // Place assets first in a centered core around micro-hex 18.
    const assetPath = assetCellTotal > 0 ? BUILDING_CELL_PATHS[assetCellTotal] : [];
    let cursor = 0;
    for (const idx of assetIndices) {
      const cellIds = [...assetPath.slice(cursor, cursor + alloc[idx])];
      cursor += alloc[idx];
      families.push({
        family: active[idx].family,
        count: active[idx].count,
        cellIds,
      });
      for (const id of cellIds) {
        if (id >= 0 && id < 37) {
          cellOwners[id] = active[idx].family;
          usedCells.add(id);
        }
      }
    }

    // Place ruins in the remaining cells around the asset core, biased toward
    // the precomputed cluster center vector on outer cluster tiles.
    if (ruinIndex >= 0) {
      const ruinNeed = alloc[ruinIndex];
      const candidates: MicroHexCell[] = [];
      for (const cell of MICRO_HEX_CELLS_BY_ID) {
        if (!usedCells.has(cell.id)) candidates.push(cell);
      }
      if (hasDir) {
        candidates.sort((a, b) => {
          const dotA = a.cx * ndx + a.cy * ndy;
          const dotB = b.cx * ndx + b.cy * ndy;
          if (Math.abs(dotB - dotA) > 1e-4) return dotB - dotA;
          const perpA = Math.abs(-a.cx * ndy + a.cy * ndx);
          const perpB = Math.abs(-b.cx * ndy + b.cy * ndx);
          if (Math.abs(perpA - perpB) > 1e-4) return perpA - perpB;
          return a.cx * a.cx + a.cy * a.cy - (b.cx * b.cx + b.cy * b.cy);
        });
      } else {
        const orderIndex = new Map<number, number>();
        const fullSpiral = BUILDING_CELL_PATHS[37];
        for (let i = 0; i < fullSpiral.length; i++) orderIndex.set(fullSpiral[i], i);
        candidates.sort(
          (a, b) => (orderIndex.get(a.id) ?? 99) - (orderIndex.get(b.id) ?? 99)
        );
      }
      const ruinCellIds = candidates.slice(0, ruinNeed).map((c) => c.id);
      families.push({
        family: 'ruin',
        count: active[ruinIndex].count,
        cellIds: ruinCellIds,
      });
      for (const id of ruinCellIds) {
        if (id >= 0 && id < 37) cellOwners[id] = 'ruin';
      }
    }
  } else {
    const path = BUILDING_CELL_PATHS[K];
    let cursor = 0;
    for (let i = 0; i < m; i++) {
      const cellIds = [...path.slice(cursor, cursor + alloc[i])];
      cursor += alloc[i];
      families.push({
        family: active[i].family,
        count: active[i].count,
        cellIds,
      });
      for (const id of cellIds) {
        if (id >= 0 && id < 37) cellOwners[id] = active[i].family;
      }
    }
  }

  return {
    signature: signature ?? buildingCountsSignature(counts, clusterDir),
    total,
    occupiedCells: K,
    overflowTier: computeOverflowTier(total),
    families,
    cellOwners,
  };
}
