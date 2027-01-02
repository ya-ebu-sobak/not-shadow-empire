import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import {
  ASSET_CONSTRUCTION_PROGRESS_BPS,
  DIFFICULTY_LABELS,
  FACTION_COLORS,
  HEX_BUILDING_DEFS,
  HEX_BUILDING_TO_SECTOR,
  HQ_MAX_ATTACHED,
  RAW_RESOURCE_META,
  getFactionColor,
  getRaiderFillColor,
  isRaiderOwner,
} from '../game/constants';
import {
  drawConstructionIcon,
  drawCutOffIcon,
  drawNatoUnitCounter,
  drawNatoUnknownCounter,
  drawResourceIcon,
  drawStaffCityIcon,
} from './mapIcons';
import {
  buildStylizedTerrainCache,
  buildTerrainCacheKey,
  computeTerrainHash,
  drawStylizedTerrain,
  type StylizedTerrainCache,
} from './terrainRenderer';
import {
  drawForestLayer,
  syncForestLayerCache,
  type ForestLayerCache,
} from './forestLayerRenderer';
import {
  drawRuinLayer,
  syncRuinLayerCache,
  type RuinLayerCache,
} from './ruinLayerRenderer';
import { buildRiverNetwork, drawSatelliteRivers, type RiverNetworkCache } from './satelliteRivers';
import {
  buildCanyonLayerCache,
  drawCanyonLayer,
  type CanyonLayerCache,
} from './canyonLayerRenderer';
import {
  buildingCountsSignature,
  computeHexBuildingFamilyCounts,
  computeHexBuildingLayout,
  getBuildingFamilyForSector,
  type BuildingFamily,
  type HexBuildingLayout,
} from '../game/buildingFamilies';
import {
  drawBuildingLayerFills,
  drawBuildingLayerLabels,
  getBuildingLod,
} from './buildingLayerRenderer';
import { drawRoadLayer } from './roadLayerRenderer';
import { computeRoadCorridorGeometry } from './roadCorridor';
import { computeDetection, deterministicUnitHash, isUnitExposed } from '../game/combat';
import { getUnitModel, roundToStep } from '../game/design';
import { ruinsTotal } from '../game/economy';
import { isForestTile } from '../game/terrainModel';
import type { UnitMoveArrow } from '../game/movement';
import {
  DIRS_ODD_R,
  EDGE_TO_DIR,
  getNeighbors,
  getRoadEdgeTier,
  HEX_SIZE,
  hexCenter,
  hexKey,
  riverEdgeKey,
  wrapDeltaX,
  wrapWorldWidth,
  wrapX,
} from '../game/hexMath';
import type {
  GameState,
  LogisticsSnapshot,
  MapLayerMode,
  Unit,
} from '../game/types';

interface TerrainWorkerResult {
  key: string;
  error?: string;
  wrapW: number;
  mapH: number;
  baseScale: number;
  mips: { bitmap: ImageBitmap; scale: number }[];
  reliefOnlyMips: { bitmap: ImageBitmap; scale: number }[];
  coastLines: StylizedTerrainCache['coastLines'];
  shelfLines: StylizedTerrainCache['shelfLines'];
  contourMinor: StylizedTerrainCache['contourMinor'];
  contourMajor: StylizedTerrainCache['contourMajor'];
  plateauRims: StylizedTerrainCache['plateauRims'];
}

interface HexMapCanvasProps {
  state: GameState;
  layer: MapLayerMode;
  viewerFaction: number;
  canAct: boolean;
  visible: Set<string>;
  logistics: LogisticsSnapshot;
  selectedHex: [number, number] | null;
  hoveredHex?: [number, number] | null;
  selectedUnitIds: number[];
  reachable: Map<string, number> | null;
  targets: Set<number> | null;
  moveArrows?: UnitMoveArrow[];
  roadPreviewPath?: [number, number][] | null;
  foundCityHighlight?: { ok: Set<string>; warn: Set<string> } | null;
  disableBoxSelect?: boolean;
  focusHex?: { x: number; y: number; seq: number } | null;
  onHexClick: (x: number, y: number, shiftKey?: boolean) => void;
  onBoxSelect?: (unitIds: number[], append: boolean) => void;
  onHexRightClick?: (x: number, y: number, clientX: number, clientY: number, shiftKey?: boolean) => void;
  onHexHover?: (hex: [number, number] | null) => void;
  onAttachUnit?: (unitId: number, hqId: number) => void;
}

const HEX_COS = Array.from({ length: 6 }, (_, i) => Math.cos((Math.PI / 180) * (60 * i - 30)));
const HEX_SIN = Array.from({ length: 6 }, (_, i) => Math.sin((Math.PI / 180) * (60 * i - 30)));
const EDGE_NEIGHBOR_COS = Array.from({ length: 6 }, (_, i) => Math.cos((Math.PI / 3) * i));
const EDGE_NEIGHBOR_SIN = Array.from({ length: 6 }, (_, i) => Math.sin((Math.PI / 3) * i));
const SQRT3 = Math.sqrt(3);
const BORDER_INSET = 1.95;
const BORDER_INSET_DIST = BORDER_INSET / (SQRT3 / 2);

function addHexSubpath(
  target: CanvasPath,
  cx: number,
  cy: number,
  size: number
): void {
  target.moveTo(cx + size * HEX_COS[0], cy + size * HEX_SIN[0]);
  for (let i = 1; i < 6; i++) {
    target.lineTo(cx + size * HEX_COS[i], cy + size * HEX_SIN[i]);
  }
  target.closePath();
}

function drawHexPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number
): void {
  ctx.beginPath();
  addHexSubpath(ctx, cx, cy, size);
}

interface UnitAnim {
  centers: [number, number][];
  startTime: number;
  duration: number;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function buildUnwrappedCenters(
  path: [number, number][],
  wrapW: number
): [number, number][] {
  const centers: [number, number][] = [];
  for (let i = 0; i < path.length; i++) {
    const [rawX, rawY] = hexCenter(path[i][0], path[i][1]);
    if (i === 0) {
      centers.push([rawX, rawY]);
    } else {
      const prevX = centers[i - 1][0];
      centers.push([prevX + wrapDeltaX(rawX - prevX, wrapW), rawY]);
    }
  }
  return centers;
}

interface ResourceMapLabelLine {
  text: string;
  color: string;
  font?: string;
}

interface ResourceMapLabel {
  anchorX: number;
  anchorY: number;
  lines: ResourceMapLabelLine[];
}

interface PositionedResourceMapLabel {
  x: number;
  y: number;
  width: number;
  height: number;
  label: ResourceMapLabel;
}

const RESOURCE_LABEL_FONT = '600 7px "JetBrains Mono", monospace';
const RESOURCE_LABEL_LINE_HEIGHT = 9;

function drawResourceMapLabels(
  ctx: CanvasRenderingContext2D,
  labels: ResourceMapLabel[]
): void {
  const positioned: PositionedResourceMapLabel[] = labels.map((label) => {
    let width = 0;
    for (const line of label.lines) {
      ctx.font = line.font ?? RESOURCE_LABEL_FONT;
      width = Math.max(width, ctx.measureText(line.text).width);
    }
    return {
      x: 0,
      y: 0,
      width: width + 8,
      height: label.lines.length * RESOURCE_LABEL_LINE_HEIGHT + 4,
      label,
    };
  });
  positioned.sort((a, b) => a.label.anchorY - b.label.anchorY || a.label.anchorX - b.label.anchorX);

  const placed: PositionedResourceMapLabel[] = [];
  const overlaps = (candidate: PositionedResourceMapLabel): boolean =>
    placed.some(
      (other) =>
        candidate.x < other.x + other.width + 2 &&
        candidate.x + candidate.width + 2 > other.x &&
        candidate.y < other.y + other.height + 2 &&
        candidate.y + candidate.height + 2 > other.y
    );

  for (const item of positioned) {
    const { anchorX, anchorY } = item.label;
    const candidates: { x: number; y: number }[] = [
      { x: anchorX - item.width / 2, y: anchorY + 12 },
      { x: anchorX - item.width / 2, y: anchorY - 12 - item.height },
      { x: anchorX + HEX_SIZE * 0.72, y: anchorY - item.height / 2 },
      { x: anchorX - HEX_SIZE * 0.72 - item.width, y: anchorY - item.height / 2 },
    ];
    for (let ring = 1; ring <= 4; ring++) {
      const vertical = 12 + ring * (item.height + 4);
      const horizontal = HEX_SIZE * 0.72 + ring * (item.width * 0.35 + 4);
      candidates.push(
        { x: anchorX - item.width / 2, y: anchorY + vertical },
        { x: anchorX - item.width / 2, y: anchorY - vertical - item.height },
        { x: anchorX + horizontal, y: anchorY - item.height / 2 },
        { x: anchorX - horizontal - item.width, y: anchorY - item.height / 2 }
      );
    }

    const selected = candidates.find((candidate) => {
      const candidateItem = { ...item, x: candidate.x, y: candidate.y };
      return !overlaps(candidateItem);
    });
    if (!selected) continue;
    item.x = selected.x;
    item.y = selected.y;
    placed.push(item);

    ctx.save();
    ctx.fillStyle = 'rgba(10, 14, 18, 0.92)';
    ctx.fillRect(item.x, item.y, item.width, item.height);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 0.6;
    ctx.strokeRect(item.x, item.y, item.width, item.height);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < item.label.lines.length; i++) {
      const line = item.label.lines[i];
      ctx.font = line.font ?? RESOURCE_LABEL_FONT;
      ctx.fillStyle = line.color;
      ctx.fillText(
        line.text,
        item.x + 4,
        item.y + 4 + RESOURCE_LABEL_LINE_HEIGHT * i + RESOURCE_LABEL_LINE_HEIGHT / 2
      );
    }
    ctx.restore();
  }
}

export const HexMapCanvas: React.FC<HexMapCanvasProps> = ({
  state,
  layer,
  viewerFaction,
  canAct,
  visible,
  logistics,
  selectedHex,
  hoveredHex = null,
  selectedUnitIds,
  reachable,
  targets,
  moveArrows,
  roadPreviewPath,
  foundCityHighlight = null,
  disableBoxSelect = false,
  focusHex,
  onHexClick,
  onBoxSelect,
  onHexRightClick,
  onHexHover,
  onAttachUnit,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef({ x: 0, y: 0, z: 1 });
  const dragRef = useRef<{
    x: number;
    y: number;
    cx: number;
    cy: number;
    button: number;
    canPan: boolean;
    moved: boolean;
  } | null>(null);
  const boxSelectRef = useRef<{
    startPx: number;
    startPy: number;
    curPx: number;
    curPy: number;
    startClientX: number;
    startClientY: number;
    shiftKey: boolean;
    moved: boolean;
  } | null>(null);
  const hqDragRef = useRef<{
    unitId: number;
    fromX: number;
    fromY: number;
    startX: number;
    startY: number;
    curWx: number;
    curWy: number;
    moved: boolean;
  } | null>(null);
  const lastDimsRef = useRef<string>('');
  const lastHoverKeyRef = useRef<string | null>(null);
  const drawRef = useRef<() => void>(() => {});
  const unitAnimsRef = useRef<Map<number, UnitAnim>>(new Map());
  const prevUnitPosRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const animRafRef = useRef<number | null>(null);
  const terrainCacheRef = useRef<StylizedTerrainCache | null>(null);
  const terrainWorkerRef = useRef<Worker | null>(null);
  const terrainWorkerKeyRef = useRef<string | null>(null);
  const terrainWorkerFailedRef = useRef(false);
  const forestCacheRef = useRef<ForestLayerCache | null>(null);
  const ruinsCacheRef = useRef<RuinLayerCache | null>(null);
  const riverCacheRef = useRef<RiverNetworkCache | null>(null);
  const canyonCacheRef = useRef<CanyonLayerCache | null>(null);
  const buildingLayoutCacheRef = useRef<
    Map<string, { signature: string; layout: HexBuildingLayout }>
  >(new Map());
  const [renderTick, setRenderTick] = useState(0);
  const [isPanning, setIsPanning] = useState(false);

  useEffect(
    () => () => {
      terrainWorkerRef.current?.terminate();
      terrainWorkerRef.current = null;
      terrainWorkerKeyRef.current = null;
      const cache = terrainCacheRef.current;
      terrainCacheRef.current = null;
      if (cache) {
        for (const canvas of new Set([...cache.mips, ...cache.reliefOnlyMips].map((mip) => mip.canvas))) {
          if (canvas instanceof ImageBitmap) canvas.close();
        }
      }
    },
    []
  );

  const riverEdgeSet = useMemo(
    () => new Set(state.riverEdges ?? []),
    [state.riverEdges]
  );

  const cityKeys = useMemo(
    () => new Set(state.cities.map((c) => hexKey(c.x, c.y))),
    [state.cities]
  );

  const terrainHash = useMemo(() => {
    return computeTerrainHash(state.tiles);
  }, [state.tiles, state.planetVisualTheme, state.seasonIndex]);

  // Precompute seamless mitered outer border segments per faction so adjacent hex edges
  // meet at exact shared inset vertices without gaps, seams, or doubled alpha corners.
  const borderSegmentsByFaction = useMemo(() => {
    const byOwner = new Map<number, [number, number, number, number][]>();
    const w = state.width;
    const h = state.height;
    const tiles = state.tiles;
    const nDist = SQRT3 * HEX_SIZE;

    const getOwnerAt = (tx: number, ty: number, dirs: readonly (readonly [number, number])[], edgeIdx: number): number => {
      const [dx, dy] = dirs[EDGE_TO_DIR[edgeIdx]];
      const ny = ty + dy;
      if (ny < 0 || ny >= h) return -2;
      const nx = wrapX(tx + dx, w);
      return tiles[ny * w + nx].owner;
    };

    const getCornerPos = (
      baseCx: number,
      cy: number,
      cornerIdx: number,
      otherOwner: number,
      tileOwner: number,
      edgeNcx: number,
      edgeNcy: number
    ): [number, number] => {
      if (otherOwner !== tileOwner) {
        // Convex corner: pull vertex radially toward tile center.
        return [
          baseCx + (HEX_SIZE - BORDER_INSET_DIST) * HEX_COS[cornerIdx],
          cy + (HEX_SIZE - BORDER_INSET_DIST) * HEX_SIN[cornerIdx],
        ];
      }
      // Concave corner shared by 2 owned hexes and 1 unowned hex (edgeNcx, edgeNcy):
      // push vertex straight away from the unowned hex center so both owned edges meet identically.
      const vx0 = baseCx + HEX_SIZE * HEX_COS[cornerIdx];
      const vy0 = cy + HEX_SIZE * HEX_SIN[cornerIdx];
      const dx = (vx0 - edgeNcx) / HEX_SIZE;
      const dy = (vy0 - edgeNcy) / HEX_SIZE;
      return [vx0 + dx * BORDER_INSET_DIST, vy0 + dy * BORDER_INSET_DIST];
    };

    for (const tile of tiles) {
      if (tile.owner < 0) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k) && tile.owner !== viewerFaction) continue;
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      const dirs = DIRS_ODD_R[tile.y & 1];

      for (let edge = 0; edge < 6; edge++) {
        const edgeOwner = getOwnerAt(tile.x, tile.y, dirs, edge);
        if (edgeOwner === tile.owner) continue;
        const prevEdge = (edge + 5) % 6;
        const nextEdge = (edge + 1) % 6;
        const prevOwner = getOwnerAt(tile.x, tile.y, dirs, prevEdge);
        const nextOwner = getOwnerAt(tile.x, tile.y, dirs, nextEdge);
        const edgeNcx = baseCx + nDist * EDGE_NEIGHBOR_COS[edge];
        const edgeNcy = cy + nDist * EDGE_NEIGHBOR_SIN[edge];
        const [x1, y1] = getCornerPos(baseCx, cy, edge, prevOwner, tile.owner, edgeNcx, edgeNcy);
        const [x2, y2] = getCornerPos(baseCx, cy, nextEdge, nextOwner, tile.owner, edgeNcx, edgeNcy);

        let arr = byOwner.get(tile.owner);
        if (!arr) {
          arr = [];
          byOwner.set(tile.owner, arr);
        }
        arr.push([x1, y1, x2, y2]);
      }
    }
    return byOwner;
  }, [state.tiles, state.width, state.height, visible, viewerFaction]);

  // Per-hex building layout is cached and only recomputed when a hex's building counts change.
  const buildingLayouts = useMemo(() => {
    const countsByHex = computeHexBuildingFamilyCounts(state);
    const tileByKey = new Map<string, typeof state.tiles[number]>();
    for (const t of state.tiles) tileByKey.set(hexKey(t.x, t.y), t);
    const cache = buildingLayoutCacheRef.current;
    const layouts = new Map<string, HexBuildingLayout>();
    const seen = new Set<string>();
    for (const [key, counts] of countsByHex) {
      const clusterDir = tileByKey.get(key)?.ruinClusterDir;
      const signature = buildingCountsSignature(counts, clusterDir);
      const cached = cache.get(key);
      if (cached && cached.signature === signature) {
        layouts.set(key, cached.layout);
        seen.add(key);
        continue;
      }
      const layout = computeHexBuildingLayout(counts, signature, clusterDir);
      if (layout) {
        cache.set(key, { signature, layout });
        layouts.set(key, layout);
        seen.add(key);
      }
    }
    for (const key of Array.from(cache.keys())) {
      if (!seen.has(key)) cache.delete(key);
    }
    return layouts;
  }, [state]);

  const assetConstructionsByHex = useMemo(() => {
    const result = new Map<string, NonNullable<GameState['assetConstructions']>>();
    for (const construction of state.assetConstructions ?? []) {
      const key = hexKey(construction.x, construction.y);
      const existing = result.get(key);
      if (existing) existing.push(construction);
      else result.set(key, [construction]);
    }
    return result;
  }, [state]);

  const roadCorridor = useMemo(
    () => computeRoadCorridorGeometry(state.roadEdges, state.width, state.height, buildingLayouts),
    [state.roadEdges, state.width, state.height, buildingLayouts]
  );

  const normalizeCamX = useCallback(
    (rawX: number, z: number) => {
      const periodPx = wrapWorldWidth(state.width) * z;
      if (periodPx <= 0) return rawX;
      return (((rawX % periodPx) + periodPx) % periodPx) - periodPx;
    },
    [state.width]
  );

  const clampCamY = useCallback(
    (rawY: number, z: number) => {
      const cv = canvasRef.current;
      if (!cv) return rawY;
      const h = cv.clientHeight;
      const mapH = state.height * HEX_SIZE * 1.5 + HEX_SIZE * 0.5;
      const minY = h * 0.2 - mapH * z;
      const maxY = h * 0.8;
      return Math.max(minY, Math.min(maxY, rawY));
    },
    [state.height]
  );

  const fitCamera = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (w <= 0 || h <= 0) return;
    const mapW = wrapWorldWidth(state.width);
    const mapH = state.height * HEX_SIZE * 1.5 + HEX_SIZE * 0.5;
    const z = Math.max(0.45, Math.min(w / mapW, h / mapH, 1.55) * 0.94);
    camRef.current = {
      z,
      x: normalizeCamX((w - mapW * z) / 2, z),
      y: (h - mapH * z) / 2,
    };
    setRenderTick((t) => t + 1);
  }, [state.width, state.height, normalizeCamX]);

  useEffect(() => {
    const key = `${state.width}x${state.height}-${state.config.seed}`;
    if (lastDimsRef.current !== key) {
      lastDimsRef.current = key;
      fitCamera();
    }
  }, [state.width, state.height, state.config.seed, fitCamera]);

  useEffect(() => {
    if (!focusHex) return;
    const cv = canvasRef.current;
    if (!cv) return;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (w <= 0 || h <= 0) return;
    const [cx, cy] = hexCenter(focusHex.x, focusHex.y);
    const cam = camRef.current;
    camRef.current = {
      ...cam,
      x: normalizeCamX(w / 2 - cx * cam.z, cam.z),
      y: clampCamY(h / 2 - cy * cam.z, cam.z),
    };
    setRenderTick((t) => t + 1);
  }, [focusHex, normalizeCamX, clampCamY]);

  const draw = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dp = window.devicePixelRatio || 1;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (w === 0 || h === 0) return;

    const targetW = Math.round(w * dp);
    const targetH = Math.round(h * dp);
    if (cv.width !== targetW || cv.height !== targetH) {
      cv.width = targetW;
      cv.height = targetH;
    }

    const ctx = cv.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#20303E';
    ctx.fillRect(0, 0, cv.width, cv.height);

    const cam = camRef.current;
    const closeCityLod = getBuildingLod(HEX_SIZE * SQRT3 * cam.z) === 'close';
    ctx.setTransform(dp * cam.z, 0, 0, dp * cam.z, dp * cam.x, dp * cam.y);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';

    const wrapW = wrapWorldWidth(state.width);
    const margin = HEX_SIZE * 3;
    const visMinWx = (0 - cam.x) / cam.z - margin;
    const visMaxWx = (w - cam.x) / cam.z + margin;
    const visMinWy = (0 - cam.y) / cam.z - margin;
    const visMaxWy = (h - cam.y) / cam.z + margin;
    const minK = Math.floor((visMinWx - wrapW) / wrapW);
    const maxK = Math.ceil(visMaxWx / wrapW);
    const shifts: number[] = [];
    for (let k = minK; k <= maxK; k++) {
      shifts.push(k * wrapW);
    }

    // 1. Unified Stylized Physical Terrain (mipmap LOD far, live vector contours close)
    const cacheKey = buildTerrainCacheKey({
      seed: state.config.seed,
      width: state.width,
      height: state.height,
      tiles: state.tiles,
      theme: state.planetVisualTheme,
      seasonIndex: state.seasonIndex ?? 0,
      liquidKind: state.planet?.liquidKind,
    });
    let terrainCache = terrainCacheRef.current;
    if (!terrainCache || terrainCache.key !== cacheKey) {
      if (typeof Worker !== 'undefined' && !terrainWorkerFailedRef.current) {
        try {
          let worker = terrainWorkerRef.current;
          if (!worker) {
            worker = new Worker(new URL('./terrainRaster.worker.ts', import.meta.url), { type: 'module' });
            worker.onmessage = (event: MessageEvent<TerrainWorkerResult>) => {
              const result = event.data;
              if (result.key !== terrainWorkerKeyRef.current) {
                for (const bitmap of new Set([...(result.mips ?? []), ...(result.reliefOnlyMips ?? [])].map((item) => item.bitmap))) {
                  bitmap.close();
                }
                return;
              }
              if (result.error) {
                terrainWorkerFailedRef.current = true;
                terrainWorkerRef.current?.terminate();
                terrainWorkerRef.current = null;
                setRenderTick((tick) => tick + 1);
                return;
              }
              const previous = terrainCacheRef.current;
              if (previous) {
                for (const canvas of new Set([...previous.mips, ...previous.reliefOnlyMips].map((mip) => mip.canvas))) {
                  if (canvas instanceof ImageBitmap) canvas.close();
                }
              }
              terrainCacheRef.current = {
                key: result.key,
                wrapW: result.wrapW,
                mapH: result.mapH,
                baseScale: result.baseScale,
                mips: result.mips.map(({ bitmap, scale }) => ({ canvas: bitmap, scale })),
                reliefOnlyMips: result.reliefOnlyMips.map(({ bitmap, scale }) => ({ canvas: bitmap, scale })),
                coastLines: result.coastLines,
                shelfLines: result.shelfLines,
                contourMinor: result.contourMinor,
                contourMajor: result.contourMajor,
                plateauRims: result.plateauRims,
              };
              setRenderTick((tick) => tick + 1);
            };
            worker.onerror = () => {
              terrainWorkerFailedRef.current = true;
              terrainWorkerRef.current?.terminate();
              terrainWorkerRef.current = null;
              setRenderTick((tick) => tick + 1);
            };
            terrainWorkerRef.current = worker;
          }
          if (terrainWorkerKeyRef.current !== cacheKey) {
            terrainWorkerKeyRef.current = cacheKey;
            const terrain = Uint8Array.from(state.tiles, (tile) => tile.terrain);
            const coverMap: Record<string, number> = {
              none: 0,
              forest: 1,
              swamp: 2,
              arid: 3,
              ice: 4,
            };
            const cover = Uint8Array.from(
              state.tiles,
              (tile) => coverMap[tile.cover ?? 'none'] ?? 0
            );
            const frozen = Uint8Array.from(state.tiles, (tile) => (tile.frozen ? 1 : 0));
            worker.postMessage(
              {
                key: cacheKey,
                width: state.width,
                height: state.height,
                seed: state.config.seed,
                terrain,
                cover,
                frozen,
                liquidKind: state.planet?.liquidKind,
                theme: state.planetVisualTheme,
              },
              [terrain.buffer, cover.buffer, frozen.buffer]
            );
          }
        } catch {
          terrainWorkerFailedRef.current = true;
          terrainWorkerRef.current?.terminate();
          terrainWorkerRef.current = null;
          terrainWorkerKeyRef.current = null;
        }
      }
      if (terrainWorkerFailedRef.current || typeof Worker === 'undefined') {
        const previous = terrainCacheRef.current;
        if (previous) {
          for (const canvas of new Set([...previous.mips, ...previous.reliefOnlyMips].map((mip) => mip.canvas))) {
            if (canvas instanceof ImageBitmap) canvas.close();
          }
        }
        terrainCache = buildStylizedTerrainCache(state, cacheKey);
        terrainCacheRef.current = terrainCache;
      }
    }
    const forestCache = syncForestLayerCache(
      forestCacheRef.current,
      state,
      terrainHash,
      roadCorridor
    );
    forestCacheRef.current = forestCache;
    const ruinsCache = syncRuinLayerCache(ruinsCacheRef.current, state, roadCorridor);
    ruinsCacheRef.current = ruinsCache;

    // Keep the previous raster visible while a replacement is being baked.
    if (terrainCache) {
      drawStylizedTerrain(ctx, terrainCache, shifts, visMinWx, visMaxWx, cam.z * dp);
    }

    // 1.1 Batched Dynamic Overlays (fog, layer tints, reachable highlights, subtle hex grid)
    let hasFog = false;
    const fogPath = new Path2D();
    const resDimPath = layer === 'resources' ? new Path2D() : null;
    let hasResDim = false;
    const reachPath = reachable && reachable.size > 0 ? new Path2D() : null;
    let hasReach = false;
    const visGridPath = new Path2D();
    const fogGridPath = new Path2D();
    let hasVisGrid = false;
    let hasFogGrid = false;

    for (const tile of state.tiles) {
      const k = hexKey(tile.x, tile.y);
      const isVis = visible.has(k);
      const [baseCx, cy] = hexCenter(tile.x, tile.y);

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        if (!isVis) {
          addHexSubpath(fogPath, cx, cy, HEX_SIZE + 0.05);
          hasFog = true;
          addHexSubpath(fogGridPath, cx, cy, HEX_SIZE - 0.15);
          hasFogGrid = true;
        } else {
          addHexSubpath(visGridPath, cx, cy, HEX_SIZE - 0.15);
          hasVisGrid = true;

          if (
            resDimPath &&
            !tile.deposit &&
            !isForestTile(tile) &&
            ruinsTotal(tile.ruins) <= 0
          ) {
            addHexSubpath(resDimPath, cx, cy, HEX_SIZE + 0.05);
            hasResDim = true;
          } else if (layer === 'territory') {
            if (tile.owner >= 0) {
              drawHexPath(ctx, cx, cy, HEX_SIZE - 0.15);
              ctx.fillStyle = FACTION_COLORS[tile.owner] + '38';
              ctx.fill();
            }
            const logi = logistics.hexes[k];
            if (tile.owner === viewerFaction && logi?.inSupply) {
              drawHexPath(ctx, cx, cy, HEX_SIZE - 0.15);
              ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
              ctx.fill();
            }
          } else if (layer === 'logistics') {
            drawHexPath(ctx, cx, cy, HEX_SIZE - 0.15);
            const logi = logistics.hexes[k];
            if (tile.owner === viewerFaction && logi) {
              if (logi.supplyRouteCut) {
                ctx.fillStyle = 'rgba(239, 68, 68, 0.36)';
              } else if (logi.availableLis > 0) {
                ctx.fillStyle = logi.isBottleneck
                  ? 'rgba(239, 68, 68, 0.36)'
                  : (logi.loadRatio ?? 0) >= 0.75 || logi.efficiency < 0.9
                    ? 'rgba(245, 158, 11, 0.30)'
                    : logi.inSupply
                      ? 'rgba(56, 189, 248, 0.22)'
                      : 'rgba(34, 197, 94, 0.20)';
              } else if (logi.inSupply) {
                ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
              } else {
                ctx.fillStyle = 'rgba(10, 14, 18, 0.54)';
              }
              ctx.fill();
            } else if (logi?.inSupply) {
              ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
              ctx.fill();
            } else {
              ctx.fillStyle = 'rgba(6, 9, 13, 0.46)';
              ctx.fill();
            }
          }
        }

        if (reachPath && reachable?.has(k)) {
          addHexSubpath(reachPath, cx, cy, HEX_SIZE - 0.15);
          hasReach = true;
        }
      }
    }

    if (resDimPath && hasResDim) {
      ctx.fillStyle = 'rgba(12, 18, 24, 0.46)';
      ctx.fill(resDimPath);
    }
    if (reachPath && hasReach) {
      ctx.fillStyle = 'rgba(224, 138, 60, 0.34)';
      ctx.fill(reachPath);
    }
    // 1.5 Satellite-Style Rivers (meandering, variable width, micro-branches & estuaries)
    if (state.riverEdges && state.riverEdges.length > 0) {
      const themeSig = state.planetVisualTheme?.signature ?? 'default';
      let frozenTiles = 0;
      for (const tile of state.tiles) {
        if (tile.frozen) frozenTiles++;
      }
      const rKey = `${state.config.seed}|${state.width}|${state.height}|${state.riverEdges.length}|${state.riverEdges[0] ?? ''}|${state.riverEdges[state.riverEdges.length - 1] ?? ''}|${themeSig}|s${state.seasonIndex ?? 0}|f${frozenTiles}`;
      let riverNet = riverCacheRef.current;
      if (!riverNet || riverNet.key !== rKey) {
        riverNet = buildRiverNetwork(
          state.riverEdges,
          state.tiles,
          state.width,
          state.height,
          state.config.seed,
          state.planetVisualTheme,
          state.seasonIndex ?? 0
        );
        riverCacheRef.current = riverNet;
      }
      drawSatelliteRivers(
        ctx,
        riverNet,
        visible,
        shifts,
        visMinWx,
        visMaxWx,
        state.planetVisualTheme
      );
    }

    // Forest canopy and ruins terrain overlap rivers; draw the grid above them for legibility.
    drawForestLayer(ctx, forestCache, shifts, visMinWx, visMaxWx, visMinWy, visMaxWy);
    drawRuinLayer(ctx, ruinsCache, shifts, visMinWx, visMaxWx, visMinWy, visMaxWy);

    // 1.6 Edge-based canyon fissures: impassable rifts along shared hex edges.
    // Drawn above canopy/ruins so the blocked boundary stays readable.
    const canyonSig = `${state.config.seed}|${state.width}|${state.height}|${state.planetVisualTheme?.signature ?? 'default'}|${(state.canyonEdges ?? []).join(';')}`;
    let canyonCache = canyonCacheRef.current;
    if (!canyonCache || canyonCache.key !== canyonSig) {
      canyonCache = buildCanyonLayerCache(
        state.canyonEdges,
        state.width,
        state.height,
        state.config.seed,
        state.planetVisualTheme
      );
      canyonCacheRef.current = canyonCache;
    }
    drawCanyonLayer(ctx, canyonCache, visible, shifts, visMinWx, visMaxWx);

    if (hasVisGrid) {
      ctx.strokeStyle =
        layer === 'terrain' ? 'rgba(20, 28, 30, 0.25)' : 'rgba(16, 22, 26, 0.36)';
      ctx.lineWidth = layer === 'terrain' ? 0.55 : 0.78;
      ctx.stroke(visGridPath);
    }

    if (hasFog) {
      ctx.fillStyle = 'rgba(12, 18, 24, 0.56)';
      ctx.fill(fogPath);
    }
    if (hasFogGrid) {
      ctx.strokeStyle = 'rgba(18, 26, 30, 0.24)';
      ctx.lineWidth = 0.65;
      ctx.stroke(fogGridPath);
    }

    // 1.7 Subtle Internal Region Borders in Territory Layer
    if (layer === 'territory') {
      for (const tile of state.tiles) {
        if (!tile.regionCityId) continue;
        const k = hexKey(tile.x, tile.y);
        // Neutral city regions are public geography: keep their borders visible even through fog.
        if (tile.owner !== -1 && !visible.has(k) && tile.owner !== viewerFaction) continue;
        const [baseCx, cy] = hexCenter(tile.x, tile.y);
        const dirs = DIRS_ODD_R[tile.y & 1];

        for (let edge = 0; edge < 6; edge++) {
          const [dx, dy] = dirs[EDGE_TO_DIR[edge]];
          const nx = wrapX(tile.x + dx, state.width);
          const ny = tile.y + dy;
          if (ny < 0 || ny >= state.height) continue;
          const nt = state.tiles[ny * state.width + nx];
          if (nt.owner !== tile.owner || !nt.regionCityId || nt.regionCityId === tile.regionCityId) {
            continue;
          }
          const onRiverEdge = riverEdgeSet.has(riverEdgeKey(tile.x, tile.y, nx, ny));
          const borderR = onRiverEdge ? HEX_SIZE - 3.6 : HEX_SIZE - 2.5;
          const a1 = (Math.PI / 180) * (60 * edge - 30);
          const a2 = (Math.PI / 180) * (60 * ((edge + 1) % 6) - 30);
          const ox1 = borderR * Math.cos(a1);
          const oy1 = borderR * Math.sin(a1);
          const ox2 = borderR * Math.cos(a2);
          const oy2 = borderR * Math.sin(a2);

          for (const shiftX of shifts) {
            const cx = baseCx + shiftX;
            if (cx < visMinWx || cx > visMaxWx) continue;
            ctx.save();
            ctx.strokeStyle = 'rgba(230, 237, 243, 0.55)';
            ctx.lineWidth = 0.9;
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(cx + ox1, cy + oy1);
            ctx.lineTo(cx + ox2, cy + oy2);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    }

    // 1.8 Building / development layer (hex fills, hatching, type borders, overflow rings)
    drawBuildingLayerFills(ctx, {
      layouts: buildingLayouts,
      visible,
      shifts,
      visMinWx,
      visMaxWx,
      cam,
      dpr: dp,
      canvasWidth: w,
      canvasHeight: h,
      selectedHex,
      hoveredHex,
    });

    // 1.9 Seamless Continuous Country Outer Borders (batched per faction, single stroke, zero seams)
    if (borderSegmentsByFaction.size > 0) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const [owner, segs] of borderSegmentsByFaction) {
        if (segs.length === 0) continue;
        ctx.beginPath();
        let any = false;
        for (let i = 0; i < segs.length; i++) {
          const [x1, y1, x2, y2] = segs[i];
          const minX = x1 < x2 ? x1 : x2;
          const maxX = x1 > x2 ? x1 : x2;
          for (let s = 0; s < shifts.length; s++) {
            const shiftX = shifts[s];
            if (maxX + shiftX < visMinWx || minX + shiftX > visMaxWx) continue;
            ctx.moveTo(x1 + shiftX, y1);
            ctx.lineTo(x2 + shiftX, y2);
            any = true;
          }
        }
        if (!any) continue;
        ctx.strokeStyle = 'rgba(15, 20, 25, 0.9)';
        ctx.lineWidth = 4.2;
        ctx.stroke();
        ctx.strokeStyle = FACTION_COLORS[owner];
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Road Network (micro-hex edge routing + straight links between neighbouring sites)
    drawRoadLayer(ctx, {
      layouts: buildingLayouts,
      visible,
      shifts,
      visMinWx,
      visMaxWx,
      cam,
      dpr: dp,
      canvasWidth: w,
      canvasHeight: h,
      width: state.width,
      height: state.height,
      roadEdges: state.roadEdges,
    });

    // 2.2 Road Construction Blueprints (strictly explicit roadConnectTo links)
    for (const tile of state.tiles) {
      const rp = tile.roadProject;
      if (!rp) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k) && rp.faction !== viewerFaction) continue;
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      const logi = logistics.hexes[k];
      const hasDelivery = rp.engineerCarried || (logi?.storageDeliveryLis ?? 0) > 0 || rp.materialsDelivered >= rp.materialsTotal;

      const projLinks: { dx: number; ncy: number }[] = [];
      for (const [nx, ny] of rp.roadConnectTo ?? []) {
        if (getRoadEdgeTier(state.roadEdges, tile.x, tile.y, nx, ny) >= (rp.targetRoad ?? 1)) continue;
        const [rawNcx, ncy] = hexCenter(nx, ny);
        projLinks.push({ dx: wrapDeltaX(rawNcx - baseCx, wrapW), ncy });
      }

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        const minLinkX = projLinks.reduce((m, pl) => Math.min(m, cx + pl.dx), cx);
        const maxLinkX = projLinks.reduce((m, pl) => Math.max(m, cx + pl.dx), cx);
        if (maxLinkX < visMinWx || minLinkX > visMaxWx) continue;

        ctx.save();
        ctx.strokeStyle = hasDelivery ? '#F59E0B' : '#EF4444';
        ctx.lineWidth = 2.6;
        ctx.setLineDash([4, 3]);
        ctx.lineCap = 'round';

        if (projLinks.length > 0) {
          for (const pl of projLinks) {
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(cx + pl.dx, pl.ncy);
            ctx.stroke();
          }
        } else {
          ctx.beginPath();
          ctx.arc(cx, cy, 6, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.fillStyle = '#0F1419';
        ctx.beginPath();
        ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = hasDelivery ? '#F59E0B' : '#EF4444';
        ctx.beginPath();
        ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 2.5 Road Dragging Preview Path
    if (roadPreviewPath && roadPreviewPath.length > 0) {
      const unwrappedPath: [number, number][] = [];
      for (let i = 0; i < roadPreviewPath.length; i++) {
        const [rx, ry] = hexCenter(roadPreviewPath[i][0], roadPreviewPath[i][1]);
        if (i === 0) {
          unwrappedPath.push([rx, ry]);
        } else {
          const prevX = unwrappedPath[i - 1][0];
          unwrappedPath.push([prevX + wrapDeltaX(rx - prevX, wrapW), ry]);
        }
      }

      ctx.save();
      for (const [px, py] of roadPreviewPath) {
        const [baseCx, cy] = hexCenter(px, py);
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          drawHexPath(ctx, cx, cy, HEX_SIZE - 2);
          ctx.fillStyle = 'rgba(224, 138, 60, 0.25)';
          ctx.fill();
        }
      }
      if (unwrappedPath.length > 1) {
        ctx.strokeStyle = '#E08A3C';
        ctx.lineWidth = 4;
        ctx.setLineDash([6, 4]);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let k = minK - 1; k <= maxK + 1; k++) {
          const shiftX = k * wrapW;
          ctx.beginPath();
          unwrappedPath.forEach(([ux, uy], i) => {
            if (i === 0) ctx.moveTo(ux + shiftX, uy);
            else ctx.lineTo(ux + shiftX, uy);
          });
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Found-city placement mode highlight overlay.
    if (foundCityHighlight) {
      ctx.save();
      for (const tile of state.tiles) {
        const key = hexKey(tile.x, tile.y);
        const isOk = foundCityHighlight.ok.has(key);
        const isWarn = !isOk && foundCityHighlight.warn.has(key);
        if (!isOk && !isWarn) continue;
        const [baseCx, cy] = hexCenter(tile.x, tile.y);
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          drawHexPath(ctx, cx, cy, HEX_SIZE - 2);
          ctx.fillStyle = isOk ? 'rgba(34, 197, 94, 0.28)' : 'rgba(245, 158, 11, 0.18)';
          ctx.fill();
          ctx.strokeStyle = isOk ? '#22C55E' : '#F59E0B';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Draw building labels before map symbols so close-up labels cannot cover icons.
    drawBuildingLayerLabels(ctx, {
      layouts: buildingLayouts,
      visible,
      shifts,
      visMinWx,
      visMaxWx,
      cam,
      dpr: dp,
      canvasWidth: w,
      canvasHeight: h,
      selectedHex,
      hoveredHex,
    });

    const resourceLabels = new Map<string, ResourceMapLabel>();
    const getResourceLabel = (
      tile: GameState['tiles'][number],
      cx: number,
      cy: number,
      shiftX: number
    ): ResourceMapLabel => {
      const key = `${tile.x},${tile.y}:${shiftX}`;
      let label = resourceLabels.get(key);
      if (!label) {
        label = { anchorX: cx, anchorY: cy, lines: [] };
        resourceLabels.set(key, label);
      }
      return label;
    };

    // 3. Resource Deposits (compact readable vector pictograms)
    for (const tile of state.tiles) {
      if (!tile.deposit) continue;
      const deposit = tile.deposit;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k)) continue;
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      const meta = RAW_RESOURCE_META[deposit.type];
      const isResourcesLayer = layer === 'resources';
      const depleted = deposit.reserves <= 0;

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        const bx = isResourcesLayer ? cx + 11 : cx + 12;
        const by = cy - 11;
        const rad = isResourcesLayer ? 8.2 : 6.4;

        drawResourceIcon(ctx, deposit.type, bx, by, rad, depleted, meta.color);

        if (isResourcesLayer) {
          const label = getResourceLabel(tile, cx, cy, shiftX);
          const stars = depleted ? '0' : 'I'.repeat(deposit.richness);
          const difficultyColor =
            deposit.difficulty === 1
              ? '#22C55E'
              : deposit.difficulty === 3
                ? '#F59E0B'
                : '#E6EDF3';
          label.lines.push(
            {
              text: `${meta.symbol} ${Math.round(deposit.reserves)} ост. · ${stars}`,
              color: depleted ? '#64748B' : meta.color,
            },
            {
              text: `Добыча: ${DIFFICULTY_LABELS[deposit.difficulty]}`,
              color: difficultyColor,
              font: '600 6.5px "Plus Jakarta Sans", sans-serif',
            }
          );
        }
      }
    }

    // 3.5 Ruins Markers (Static diamond markers across all layers — no blinking ring)
    // Ruins are drawn as micro-hex cells on every layer; the resources layer
    // keeps the numeric remainder label instead of the removed R diamond.
    if (layer === 'resources') {
      for (const tile of state.tiles) {
        const rem = ruinsTotal(tile.ruins);
        if (rem <= 0 || !tile.ruins) continue;
        const k = hexKey(tile.x, tile.y);
        if (!visible.has(k) || cityKeys.has(k)) continue;
        const [baseCx, cy] = hexCenter(tile.x, tile.y);
        const ratio = rem / Math.max(1, tile.ruins.maxTotal);
        const isHalfOrMore = ratio >= 0.5;
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          getResourceLabel(tile, cx, cy, shiftX).lines.push({
            text: `R ${Math.round(rem)}`,
            color: isHalfOrMore ? '#FDE047' : '#A1824A',
          });
        }
      }
      drawResourceMapLabels(ctx, Array.from(resourceLabels.values()));
    }

    // 4.5 Hex Building Construction / Upgrade Blueprints
    for (const tile of state.tiles) {
      const k = hexKey(tile.x, tile.y);
      const visTile = visible.has(k);
      const visibleProjs = tile.buildingProjects.filter(
        (bp) => bp.buildingType && (visTile || bp.faction === viewerFaction)
      );
      const logi = logistics.hexes[k];
      const badges: {
        family: BuildingFamily;
        color: string;
        stalled: boolean;
        private: boolean;
        progress: number;
      }[] = visibleProjs.map((bp) => {
        const sector = HEX_BUILDING_TO_SECTOR[bp.buildingType!];
        return {
          family: getBuildingFamilyForSector(sector, bp.resource) ?? 'log',
          color: bp.faction >= 0 ? FACTION_COLORS[bp.faction] : '#94A3B8',
          stalled:
            !bp.fundedByPool &&
            bp.faction === viewerFaction &&
            (logi?.storageDeliveryLis ?? 0) <= 0 &&
            bp.materialsDelivered < bp.materialsTotal,
          private: bp.ownership === 'private',
          progress:
            bp.materialsTotal > 0
              ? Math.min(1, bp.materialsDelivered / bp.materialsTotal)
              : 1,
        };
      });

      for (const construction of assetConstructionsByHex.get(k) ?? []) {
        if (!visTile && construction.faction !== viewerFaction) continue;
        badges.push({
          family: getBuildingFamilyForSector(construction.sector, construction.resource) ?? 'log',
          color: construction.faction >= 0 ? FACTION_COLORS[construction.faction] : '#94A3B8',
          stalled:
            construction.status !== 'active' || construction.waitReason === 'budget',
          private: construction.origin === 'private_ai',
          progress: Math.max(
            0,
            Math.min(1, construction.progressBps / ASSET_CONSTRUCTION_PROGRESS_BPS)
          ),
        });
      }

      if (badges.length === 0) continue;
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      const hasBuildings = tile.buildings.length > 0 || state.assets.some((a) => a.hexId === k && a.units > 0);
      const onCity = cityKeys.has(k);

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        badges.slice(0, 4).forEach((badge, idx) => {
          const iconSize = 18;
          const cellW = 21;
          const cellH = 21;
          const cols = badges.length > 1 ? 2 : 1;
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const bx = onCity
            ? badges.length === 1
              ? cx - 25
              : cx - 34 + col * cellW
            : badges.length === 1
              ? cx - 9
              : cx - 20 + col * cellW;
          const by = onCity
            ? cy - 24 - row * cellH
            : (hasBuildings ? cy - 18 : cy + 2) - row * cellH;

          ctx.save();
          drawConstructionIcon(
            ctx,
            badge.family,
            bx + iconSize / 2,
            by + iconSize / 2,
            iconSize,
            badge.color,
            badge.stalled
          );

          ctx.fillStyle = '#1E293B';
          ctx.fillRect(bx + 1, by + iconSize + 1, 16, 2);
          ctx.fillStyle = badge.stalled ? '#EF4444' : badge.private ? '#FACC15' : '#22C55E';
          ctx.fillRect(bx + 1, by + iconSize + 1, Math.round(16 * badge.progress), 2);
          ctx.restore();
        });
      }
    }

    // 5. Logistics Edges, Supply Zones, Bottlenecks, Cut Markers & Shipments Overlay
    if (layer === 'logistics') {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // 5.1 Edge Load & Cut Visualization
      for (const edge of Object.values(logistics.edges ?? {})) {
        const [ax, ay] = edge.a;
        const [bx, by] = edge.b;
        const [baseAx, ayPx] = hexCenter(ax, ay);
        const [rawBx, byPx] = hexCenter(bx, by);
        const dx = wrapDeltaX(rawBx - baseAx, wrapW);
        for (const shiftX of shifts) {
          const sx = baseAx + shiftX;
          const ex = sx + dx;
          if (Math.max(sx, ex) < visMinWx || Math.min(sx, ex) > visMaxWx) continue;
          ctx.save();
          ctx.lineCap = 'round';
          if (edge.cut) {
            ctx.strokeStyle = '#EF4444';
            ctx.lineWidth = 2.8;
            ctx.setLineDash([4, 3]);
          } else {
            ctx.strokeStyle =
              edge.bottleneck || edge.ratio >= 1
                ? '#EF4444'
                : edge.ratio >= 0.75
                  ? '#F59E0B'
                  : edge.load > 0
                    ? '#38BDF8'
                    : '#22C55E';
            ctx.lineWidth = Math.min(5.2, 1.8 + edge.ratio * 2.4);
          }
          ctx.beginPath();
          ctx.moveTo(sx, ayPx);
          ctx.lineTo(ex, byPx);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 5.2 Numerical LIS Capacity on Tiles
      for (const tile of state.tiles) {
        const k = hexKey(tile.x, tile.y);
        if (!visible.has(k) || tile.owner !== viewerFaction) continue;
        const logi = logistics.hexes[k];
        if (!logi || logi.availableLis <= 0) continue;
        if (
          tile.road === 0 &&
          tile.buildings.length === 0 &&
          !state.assets.some((a) => a.hexId === k && a.units > 0) &&
          !state.cities.some((c) => c.x === tile.x && c.y === tile.y)
        ) {
          continue;
        }
        const [baseCx, cy] = hexCenter(tile.x, tile.y);
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          ctx.fillStyle = 'rgba(15, 20, 25, 0.85)';
          ctx.fillRect(cx - 13, cy - 17, 26, 11);
          ctx.fillStyle = logi.isBottleneck ? '#FCA5A5' : '#86EFAC';
          ctx.font = '700 8px "JetBrains Mono", monospace';
          ctx.fillText(`${logi.availableLis}`, cx, cy - 11.5);
        }
      }

      // 5.3 Non-City Supply Nodes (HQ, Depot, Outpost)
      for (const node of logistics.supplyNodes ?? []) {
        if (node.kind === 'city') continue;
        const k = hexKey(node.x, node.y);
        if (!visible.has(k)) continue;
        const [baseCx, cy] = hexCenter(node.x, node.y);
        const badge = node.kind === 'hq' ? 'Ш' : node.kind === 'depot' ? 'Д' : 'Ф';
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          ctx.fillStyle = '#0F1419';
          ctx.strokeStyle = node.connectedToNetwork ? '#38BDF8' : '#EF4444';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(cx + 12, cy - 12, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = node.connectedToNetwork ? '#38BDF8' : '#FCA5A5';
          ctx.font = '700 7px "JetBrains Mono", monospace';
          ctx.fillText(badge, cx + 12, cy - 11.5);
        }
      }

      // 5.4 Bottleneck & Cut Route Markers
      for (const hk of logistics.bottleneckHexes ?? []) {
        if (!visible.has(hk)) continue;
        const [bx, by] = hk.split(',').map(Number);
        const [baseCx, cy] = hexCenter(bx, by);
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          ctx.fillStyle = '#EF4444';
          ctx.beginPath();
          ctx.arc(cx - 12, cy - 12, 5.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = 'bold 7.5px sans-serif';
          ctx.fillText('!', cx - 12, cy - 11.5);
        }
      }
      for (const hk of logistics.cutHexes ?? []) {
        if (!visible.has(hk)) continue;
        const [bx, by] = hk.split(',').map(Number);
        const [baseCx, cy] = hexCenter(bx, by);
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(cx - 4, cy - 4);
          ctx.lineTo(cx + 4, cy + 4);
          ctx.moveTo(cx + 4, cy - 4);
          ctx.lineTo(cx - 4, cy + 4);
          ctx.stroke();
        }
      }

      // 5.5 Cargo Shipments in Transit
      for (const sh of state.cargoShipments ?? []) {
        if (sh.faction !== viewerFaction || sh.route.length === 0) continue;
        const [sx, sy] = sh.route[Math.min(sh.stepIndex, sh.route.length - 1)];
        const [baseCx, cy] = hexCenter(sx, sy);
        const color = sh.stalled
          ? '#EF4444'
          : sh.priority === 'critical'
            ? '#FACC15'
            : '#38BDF8';
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          const my = cy + 7;
          ctx.fillStyle = '#0F1419';
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(cx, my - 5.5);
          ctx.lineTo(cx + 5.5, my);
          ctx.lineTo(cx, my + 5.5);
          ctx.lineTo(cx - 5.5, my);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = color;
          ctx.font = '700 6px "JetBrains Mono", monospace';
          ctx.fillText(sh.stalled ? '!' : 'Г', cx, my + 0.3);
        }
      }

      ctx.restore();
    }

    // 6. Cities (faction-coloured SVG map markers)
    const cutOffHexKeys = new Set<string>();
    for (const city of state.cities) {
      const k = hexKey(city.x, city.y);
      const isVis = city.owner === viewerFaction || city.owner < 0 || visible.has(k);
      const [baseCx, cy] = hexCenter(city.x, city.y);
      const color = isVis && city.owner >= 0 ? FACTION_COLORS[city.owner] : '#64748B';
      const isUnreachableCity =
        layer === 'logistics' &&
        city.owner === viewerFaction &&
        Boolean(logistics.unreachableCities?.includes(city.id));
      const isCityHovered = hoveredHex !== null && hoveredHex[0] === city.x && hoveredHex[1] === city.y;
      const isCitySelected =
        selectedHex !== null && selectedHex[0] === city.x && selectedHex[1] === city.y;
      const hideCityIcon = closeCityLod || isCityHovered || isCitySelected;

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        ctx.save();
        if (!hideCityIcon) {
          drawStaffCityIcon(ctx, cx, cy, color, city.isCapital);
        }

        if (isUnreachableCity) {
          cutOffHexKeys.add(k);
          drawCutOffIcon(ctx, cx + 12, cy - 12, color, 18);
        }

        ctx.font = '600 9px "Plus Jakarta Sans", sans-serif';
        const label = city.name;
        const tw = ctx.measureText(label).width + 8;
        ctx.fillStyle = 'rgba(10, 14, 18, 0.9)';
        ctx.fillRect(cx - tw / 2, cy + 12, tw, 12);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 0.7;
        ctx.strokeRect(cx - tw / 2, cy + 12, tw, 12);
        ctx.fillStyle = '#E6EDF3';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, cx, cy + 18);

        // City population is shown directly below its name for quick map-level comparison.
        const populationLabel = city.pop.toLocaleString('ru-RU');
        ctx.font = '600 7px "JetBrains Mono", monospace';
        const popWidth = ctx.measureText(populationLabel).width + 7;
        ctx.fillStyle = 'rgba(10, 14, 18, 0.86)';
        ctx.fillRect(cx - popWidth / 2, cy + 25, popWidth, 10);
        ctx.fillStyle = '#9FB0C2';
        ctx.fillText(populationLabel, cx, cy + 30);

        ctx.restore();
      }
    }

    // 6.2 Under-construction cities (staged found-city projects)
    for (const project of state.foundCityProjects ?? []) {
      const k = hexKey(project.x, project.y);
      const isVis = project.faction === viewerFaction || visible.has(k);
      const [baseCx, cy] = hexCenter(project.x, project.y);
      const color = isVis && project.faction >= 0 ? FACTION_COLORS[project.faction] : '#64748B';
      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;
        ctx.save();
        drawStaffCityIcon(ctx, cx, cy, color, false, 'building');
        ctx.restore();
      }
    }

    // 6.3 Cut-off status icons for assets without logistics
    if (layer === 'logistics') {
      const cityById = new Map(state.cities.map((c) => [c.id, c]));
      for (const asset of state.assets ?? []) {
        if (asset.units <= 0) continue;
        const city = cityById.get(asset.cityId);
        if (!city || city.owner !== viewerFaction) continue;
        const k = asset.hexId ?? hexKey(city.x, city.y);
        if (cutOffHexKeys.has(k) || !visible.has(k)) continue;
        const logi = logistics.hexes[k];
        if (logi && logi.inSupply && !logi.supplyRouteCut) continue;
        cutOffHexKeys.add(k);
        const [ax, ay] = k.split(',').map(Number);
        const [baseCx, cy] = hexCenter(ax, ay);
        const color = FACTION_COLORS[city.owner];
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          ctx.save();
          drawCutOffIcon(ctx, cx + 12, cy - 12, color, 18);
          ctx.restore();
        }
      }
    }

    // 6.5 Free Villages (simple staff-map settlement marker)
    for (const v of state.villages) {
      const k = hexKey(v.x, v.y);
      const isVis = visible.has(k);
      const [baseCx, cy] = hexCenter(v.x, v.y);

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        ctx.save();
        ctx.globalAlpha = isVis ? 1 : 0.65;
        ctx.fillStyle = '#0A0E12';
        ctx.strokeStyle = '#C9A070';
        ctx.lineWidth = 1.5;

        // Clean cartographic house outline marker
        ctx.beginPath();
        ctx.moveTo(cx, cy - 6.5);
        ctx.lineTo(cx + 6.5, cy - 1);
        ctx.lineTo(cx + 4.8, cy + 5.5);
        ctx.lineTo(cx - 4.8, cy + 5.5);
        ctx.lineTo(cx - 6.5, cy - 1);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#C9A070';
        ctx.beginPath();
        ctx.arc(cx, cy + 1, 1.5, 0, Math.PI * 2);
        ctx.fill();

        const label = `${v.name} · ${v.pop.toLocaleString('ru-RU')}`;
        ctx.font = '500 8px "Plus Jakarta Sans", sans-serif';
        const tw = ctx.measureText(label).width + 6;
        ctx.fillStyle = 'rgba(10, 14, 18, 0.85)';
        ctx.fillRect(cx - tw / 2, cy + 8.5, tw, 11);
        ctx.fillStyle = '#D8C7AF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, cx, cy + 14);
        ctx.restore();
      }
    }

    // 6.6 Move Preview Arrows (white = reachable part, red = beyond AP)
    if (moveArrows && moveArrows.length > 0) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const arrow of moveArrows) {
        if (!arrow.path || arrow.path.length < 2) continue;
        const pts = buildUnwrappedCenters(arrow.path, wrapW);
        let minPx = Infinity;
        let maxPx = -Infinity;
        for (const p of pts) {
          if (p[0] < minPx) minPx = p[0];
          if (p[0] > maxPx) maxPx = p[0];
        }

        const last = pts[pts.length - 1];
        const before = pts[pts.length - 2];
        const dx = last[0] - before[0];
        const dy = last[1] - before[1];
        const segLen = Math.hypot(dx, dy) || 1;
        const ux = dx / segLen;
        const uy = dy / segLen;
        const headLen = Math.max(8, Math.min(12, segLen * 0.42));
        const headHalf = headLen * 0.56;
        // Stop the shaft at the arrowhead base so the line never runs through the head.
        const base: [number, number] = [last[0] - ux * headLen, last[1] - uy * headLen];
        const shaftPts: [number, number][] = pts.slice(0, -1).concat([base]);
        const lastReachable = arrow.segmentReachable[arrow.segmentReachable.length - 1] !== false;

        for (const shiftX of shifts) {
          if (maxPx + shiftX < visMinWx || minPx + shiftX > visMaxWx) continue;

          // Dark halo under the shaft
          ctx.strokeStyle = 'rgba(15, 20, 25, 0.72)';
          ctx.lineWidth = 7;
          ctx.beginPath();
          shaftPts.forEach(([px, py], i) => {
            if (i === 0) ctx.moveTo(px + shiftX, py);
            else ctx.lineTo(px + shiftX, py);
          });
          ctx.stroke();

          // Colored shaft segments (reachable white / too far red)
          ctx.lineWidth = arrow.isQueued ? 3 : 3.5;
          for (let i = 1; i < shaftPts.length; i++) {
            const reachable = arrow.segmentReachable[i - 1] !== false;
            ctx.strokeStyle = reachable ? '#FFFFFF' : '#EF4444';
            if (arrow.isQueued && !reachable) {
              ctx.setLineDash([7, 5]);
            } else {
              ctx.setLineDash([]);
            }
            ctx.beginPath();
            ctx.moveTo(shaftPts[i - 1][0] + shiftX, shaftPts[i - 1][1]);
            ctx.lineTo(shaftPts[i][0] + shiftX, shaftPts[i][1]);
            ctx.stroke();
          }
          ctx.setLineDash([]);

          // Arrowhead at the hovered target hex center
          const tipX = last[0] + shiftX;
          const tipY = last[1];
          const baseX = base[0] + shiftX;
          const baseY = base[1];
          const perpX = -uy * headHalf;
          const perpY = ux * headHalf;
          const halo = 1.5;

          ctx.fillStyle = 'rgba(15, 20, 25, 0.78)';
          ctx.beginPath();
          ctx.moveTo(tipX + ux * halo, tipY + uy * halo);
          ctx.lineTo(baseX + perpX - ux * halo, baseY + perpY - uy * halo);
          ctx.lineTo(baseX - perpX - ux * halo, baseY - perpY - uy * halo);
          ctx.closePath();
          ctx.fill();

          ctx.fillStyle = lastReachable ? '#FFFFFF' : '#EF4444';
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(baseX + perpX, baseY + perpY);
          ctx.lineTo(baseX - perpX, baseY - perpY);
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // 6.8 Breach & Command Lines (drawn under unit tokens)
    for (const tile of state.tiles) {
      if (tile.breachTurn !== state.turn) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k)) continue;
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;
        ctx.save();
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx + 10, cy - 14);
        ctx.lineTo(cx + 16, cy - 8);
        ctx.moveTo(cx + 16, cy - 14);
        ctx.lineTo(cx + 10, cy - 8);
        ctx.stroke();
        ctx.restore();
      }
    }

    const selectedSet = new Set(selectedUnitIds);
    const selUnits = state.units.filter(
      (u) => selectedSet.has(u.id) && u.carriedBy === null
    );

    if (selUnits.length > 0) {
      ctx.save();
      ctx.strokeStyle = '#E08A3C';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 3]);
      for (const selUnit of selUnits) {
        if (selUnit.isHq) {
          const [hx0, hy0] = hexCenter(selUnit.x, selUnit.y);
          for (const subId of selUnit.attachedIds ?? []) {
            const sub = state.units.find((u) => u.id === subId && u.carriedBy === null);
            if (!sub) continue;
            const [rawSx, sy] = hexCenter(sub.x, sub.y);
            const dx = wrapDeltaX(rawSx - hx0, wrapW);
            for (let k = minK - 1; k <= maxK + 1; k++) {
              const hx = hx0 + k * wrapW;
              const sx = hx + dx;
              if (Math.max(hx, sx) < visMinWx || Math.min(hx, sx) > visMaxWx) continue;
              ctx.beginPath();
              ctx.moveTo(hx, hy0);
              ctx.lineTo(sx, sy);
              ctx.stroke();
            }
          }
        } else if (selUnit.hqId !== null) {
          const hq = state.units.find((u) => u.id === selUnit.hqId && u.isHq);
          if (hq) {
            const [hx0, hy0] = hexCenter(hq.x, hq.y);
            const [rawSx, sy] = hexCenter(selUnit.x, selUnit.y);
            const dx = wrapDeltaX(rawSx - hx0, wrapW);
            for (let k = minK - 1; k <= maxK + 1; k++) {
              const hx = hx0 + k * wrapW;
              const sx = hx + dx;
              if (Math.max(hx, sx) < visMinWx || Math.min(hx, sx) > visMaxWx) continue;
              ctx.beginPath();
              ctx.moveTo(hx, hy0);
              ctx.lineTo(sx, sy);
              ctx.stroke();
            }
          }
        }
      }
      ctx.restore();
    }

    // Active LMB Unit->HQ drag line & target highlights
    const hqDrag = hqDragRef.current;
    if (hqDrag?.moved) {
      ctx.save();
      for (const hq of state.units) {
        if (!hq.isHq || hq.owner !== state.currentFaction || hq.carriedBy !== null) continue;
        const [baseHx0, hy0] = hexCenter(hq.x, hq.y);
        for (const shiftX of shifts) {
          const hx0 = baseHx0 + shiftX;
          if (hx0 < visMinWx || hx0 > visMaxWx) continue;
          ctx.strokeStyle = '#FACC15';
          ctx.lineWidth = 2;
          ctx.setLineDash([3, 2]);
          ctx.beginPath();
          ctx.arc(hx0, hy0 - 1, 13, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      const [rawFx, fy] = hexCenter(hqDrag.fromX, hqDrag.fromY);
      const fx = hqDrag.curWx + wrapDeltaX(rawFx - hqDrag.curWx, wrapW);
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(hqDrag.curWx, hqDrag.curWy);
      ctx.stroke();
      ctx.restore();
    }

    // 7. Units (with Detection & HQ/Cargo/Exposed Overlays)
    const detMap = computeDetection(state, viewerFaction);
    const nowMs = performance.now();
    const visibleUnitStacks = new Map<string, Unit[]>();
    for (const u of state.units) {
      if (u.carriedBy !== null) continue;
      const det = detMap.get(u.id);
      if (u.owner !== viewerFaction && (!det || det.level === 0)) continue;
      const uk = hexKey(u.x, u.y);
      const arr = visibleUnitStacks.get(uk);
      if (arr) arr.push(u);
      else visibleUnitStacks.set(uk, [u]);
    }
    const unitStackInfo = new Map<number, { index: number; count: number }>();
    for (const arr of visibleUnitStacks.values()) {
      if (arr.length > 1) {
        arr.forEach((u, index) => unitStackInfo.set(u.id, { index, count: arr.length }));
      }
    }
    const getRenderCenter = (u: Unit): [number, number] => {
      const anim = unitAnimsRef.current.get(u.id);
      if (!anim) return hexCenter(u.x, u.y);
      const t = Math.max(0, Math.min(1, (nowMs - anim.startTime) / anim.duration));
      const eased = easeInOutCubic(t);
      const centers = anim.centers;
      if (centers.length <= 1) return centers[0] ?? hexCenter(u.x, u.y);
      const segF = eased * (centers.length - 1);
      const idx = Math.min(centers.length - 2, Math.max(0, Math.floor(segF)));
      const segT = segF - idx;
      const a = centers[idx];
      const b = centers[idx + 1];
      return [a[0] + (b[0] - a[0]) * segT, a[1] + (b[1] - a[1]) * segT];
    };

    for (const u of state.units) {
      if (u.carriedBy !== null) continue;
      const det = detMap.get(u.id);
      if (u.owner !== viewerFaction && (!det || det.level === 0)) continue;

      const [baseCx, cy] = getRenderCenter(u);
      const model = getUnitModel(state, u);
      const isSel = selectedSet.has(u.id);
      const isTarget = targets?.has(u.id);
      const k = hexKey(u.x, u.y);

      const stackInfo = unitStackInfo.get(u.id);
      let stackOx = 0;
      let stackOy = 0;
      if (stackInfo && stackInfo.count > 1) {
        const radius = stackInfo.count === 2 ? 5.6 : 6.8;
        const angle = -Math.PI / 2 + (2 * Math.PI * stackInfo.index) / stackInfo.count;
        stackOx = Math.cos(angle) * radius;
        stackOy = Math.sin(angle) * radius;
      }

      if (u.owner !== viewerFaction && det?.level === 1) {
        const h = deterministicUnitHash(u.id, state.turn, viewerFaction);
        const lo = roundToStep(u.size * (0.65 + h * 0.15), model.step, model.step, model.fullSize);
        const hi = roundToStep(
          Math.max(lo + model.step, u.size * (1.15 + h * 0.2)),
          model.step,
          model.step,
          model.fullSize
        );
        const contactRaider = isRaiderOwner(u.owner);
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;

          // Low detection contact: NATO '?' marker + approximate size range
          ctx.save();
          ctx.globalAlpha = 0.88;
          ctx.translate(stackOx, stackOy);
          drawNatoUnknownCounter(
            ctx,
            cx,
            cy - 1,
            isTarget ? '#EF4444' : getFactionColor(u.owner, state.banditGangs),
            contactRaider
          );

          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = 'rgba(10, 14, 18, 0.9)';
          ctx.fillRect(cx - 14, cy + 7.2, 28, 7.6);
          ctx.fillStyle = '#94A3B8';
          ctx.font = '600 5.5px "JetBrains Mono", monospace';
          ctx.fillText(`~${lo}-${hi}`, cx, cy + 11);
          ctx.restore();
        }
        continue;
      }

      const isRaider = isRaiderOwner(u.owner);
      const ratio = Math.max(0, Math.min(1, u.size / Math.max(1, model.fullSize)));
      const inSupply = isRaider
        ? u.food > 0.01 && (model.fuelPerMove <= 0 || u.fuel > 0.01)
        : (logistics.hexes[k]?.inSupply ?? false);
      const exposed = isUnitExposed(state, u, inSupply);

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        ctx.save();
        ctx.globalAlpha =
          u.owner === state.currentFaction && u.mv <= 0.01
            ? 0.68
            : isRaider && u.raiderResupplying
              ? 0.88
              : 1;
        ctx.translate(stackOx, stackOy);

        const fillColor = isRaider
          ? getRaiderFillColor(u.owner, state.banditGangs)
          : getFactionColor(u.owner, state.banditGangs);
        const borderColor = isSel
          ? '#FFFFFF'
          : isTarget
            ? '#EF4444'
            : isRaider
              ? getFactionColor(u.owner, state.banditGangs)
              : '#D8E0E8';
        const borderWidth = isSel ? 2.2 : isTarget ? 2.0 : isRaider ? 1.55 : 1.25;

        drawNatoUnitCounter(
          ctx,
          u.type,
          cx,
          cy - 1,
          fillColor,
          borderColor,
          borderWidth,
          isRaider,
          u.isHq
        );

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        // Strength bar (scaled snugly under the 30%-smaller staff counter)
        const barW = 16.8;
        const barY = isRaider ? cy + 7.9 : cy + 5.9;
        ctx.fillStyle = 'rgba(8, 10, 14, 0.92)';
        ctx.fillRect(cx - barW / 2, barY, barW, 2.3);
        ctx.fillStyle = ratio >= 0.6 ? '#22C55E' : ratio >= 0.3 ? '#F59E0B' : '#EF4444';
        ctx.fillRect(cx - barW / 2, barY, barW * ratio, 2.3);

        // HQ attached count badge (n/6)
        if (u.isHq) {
          ctx.fillStyle = 'rgba(8, 10, 14, 0.94)';
          ctx.fillRect(cx + 3.2, cy - 11.4, 12.2, 6.8);
          ctx.strokeStyle = 'rgba(234, 179, 8, 0.85)';
          ctx.lineWidth = 0.65;
          ctx.strokeRect(cx + 3.2, cy - 11.4, 12.2, 6.8);
          ctx.fillStyle = '#FACC15';
          ctx.font = '700 5px "JetBrains Mono", monospace';
          ctx.fillText(`${u.attachedIds.length}/${HQ_MAX_ATTACHED}`, cx + 9.3, cy - 7.9);
        }

        // Raider stationary resupply badge
        if (isRaider && u.raiderResupplying) {
          ctx.fillStyle = 'rgba(8, 10, 14, 0.94)';
          ctx.fillRect(cx + 3.4, cy - 11.2, 11.5, 6.8);
          ctx.strokeStyle = '#F59E0B';
          ctx.lineWidth = 0.65;
          ctx.strokeRect(cx + 3.4, cy - 11.2, 11.5, 6.8);
          ctx.fillStyle = '#F59E0B';
          ctx.font = '700 4.8px "JetBrains Mono", monospace';
          ctx.fillText('+СН', cx + 9.2, cy - 7.7);
        }

        // Mech passenger cargo badge
        if (u.cargoUnitId !== null) {
          ctx.fillStyle = 'rgba(8, 10, 14, 0.94)';
          ctx.fillRect(cx + 4.2, cy + 0.5, 10.2, 6.4);
          ctx.strokeStyle = '#38BDF8';
          ctx.lineWidth = 0.65;
          ctx.strokeRect(cx + 4.2, cy + 0.5, 10.2, 6.4);
          ctx.fillStyle = '#38BDF8';
          ctx.font = '700 4.8px "JetBrains Mono", monospace';
          ctx.fillText('+Д', cx + 9.3, cy + 3.8);
        }

        // Exposed breakthrough warning marker
        if (exposed) {
          ctx.fillStyle = '#DC2626';
          ctx.beginPath();
          ctx.arc(cx - 8.6, cy - 6.6, 3.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = 'bold 5.5px sans-serif';
          ctx.fillText('!', cx - 8.6, cy - 6.3);
        }

        ctx.restore();
      }
    }

    // 9. LMB Marquee Selection Box (screen-space)
    const bs = boxSelectRef.current;
    if (bs?.moved) {
      const rx = Math.min(bs.startPx, bs.curPx);
      const ry = Math.min(bs.startPy, bs.curPy);
      const rw = Math.abs(bs.curPx - bs.startPx);
      const rh = Math.abs(bs.curPy - bs.startPy);
      ctx.save();
      ctx.setTransform(dp, 0, 0, dp, 0, 0);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.5;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.restore();
    }
  }, [
    state,
    layer,
    viewerFaction,
    visible,
    logistics,
    selectedHex,
    hoveredHex,
    selectedUnitIds,
    reachable,
    targets,
    moveArrows,
    roadPreviewPath,
    foundCityHighlight,
    buildingLayouts,
    assetConstructionsByHex,
    roadCorridor,
    riverEdgeSet,
    cityKeys,
    terrainHash,
    borderSegmentsByFaction,
  ]);

  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);

  const ensureAnimLoop = useCallback(() => {
    if (animRafRef.current !== null) return;
    const tick = () => {
      animRafRef.current = null;
      const now = performance.now();
      for (const [id, anim] of unitAnimsRef.current) {
        if (now >= anim.startTime + anim.duration) {
          unitAnimsRef.current.delete(id);
        }
      }
      drawRef.current();
      if (unitAnimsRef.current.size > 0) {
        animRafRef.current = requestAnimationFrame(tick);
      }
    };
    animRafRef.current = requestAnimationFrame(tick);
  }, []);

  // Track position changes and start smooth path animation along lastMovePath
  useEffect(() => {
    const wrapW = wrapWorldWidth(state.width);
    const prevMap = prevUnitPosRef.current;
    const aliveIds = new Set<number>();
    const now = performance.now();
    let started = false;
    for (const u of state.units) {
      if (u.carriedBy !== null) continue;
      aliveIds.add(u.id);
      const prev = prevMap.get(u.id);
      prevMap.set(u.id, { x: u.x, y: u.y });
      if (!prev) continue;
      if (prev.x === u.x && prev.y === u.y) continue;
      let rawPath: [number, number][] | null = null;
      const stored = u.lastMovePath;
      if (
        stored &&
        stored.length >= 2 &&
        stored[0][0] === prev.x &&
        stored[0][1] === prev.y &&
        stored[stored.length - 1][0] === u.x &&
        stored[stored.length - 1][1] === u.y
      ) {
        rawPath = stored;
      } else {
        rawPath = [[prev.x, prev.y], [u.x, u.y]];
      }
      const centers = buildUnwrappedCenters(rawPath, wrapW);
      const duration = Math.max(220, Math.min(1100, (centers.length - 1) * 180));
      unitAnimsRef.current.set(u.id, { centers, startTime: now, duration });
      started = true;
    }
    for (const id of Array.from(unitAnimsRef.current.keys())) {
      if (!aliveIds.has(id)) unitAnimsRef.current.delete(id);
    }
    for (const id of Array.from(prevMap.keys())) {
      if (!aliveIds.has(id)) prevMap.delete(id);
    }
    if (started) ensureAnimLoop();
  }, [state.units, state.width, ensureAnimLoop]);

  useEffect(
    () => () => {
      if (animRafRef.current !== null) {
        cancelAnimationFrame(animRafRef.current);
        animRafRef.current = null;
      }
    },
    []
  );

  useEffect(() => {
    const id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  }, [draw, renderTick]);

  useEffect(() => {
    const onResize = () => draw();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [draw]);

  // O(1) hex picking using approximate row/col lookup + 3x3 neighborhood distance check.
  const pickHex = (px: number, py: number): [number, number] | null => {
    const cam = camRef.current;
    const wx = (px - cam.x) / cam.z;
    const wy = (py - cam.y) / cam.z;
    const wrapW = wrapWorldWidth(state.width);
    const colW = HEX_SIZE * SQRT3;
    const rowH = HEX_SIZE * 1.5;
    const approxY = Math.round((wy - HEX_SIZE) / rowH);
    const yMin = Math.max(0, approxY - 2);
    const yMax = Math.min(state.height - 1, approxY + 2);
    let best: [number, number] | null = null;
    let bestDist = Infinity;
    for (let y = yMin; y <= yMax; y++) {
      const rowOff = y & 1 ? colW * 0.5 : 0;
      const approxX = Math.round((wx - colW * 0.5 - rowOff) / colW);
      for (let ox = -2; ox <= 2; ox++) {
        const x = wrapX(approxX + ox, state.width);
        const [cx, cy] = hexCenter(x, y);
        const dx = wrapDeltaX(wx - cx, wrapW);
        const dy = wy - cy;
        const d = dx * dx + dy * dy;
        if (d < bestDist) {
          bestDist = d;
          best = [x, y];
        }
      }
    }
    return bestDist < HEX_SIZE * HEX_SIZE ? best : null;
  };

  const applyZoom = useCallback(
    (factor: number, pivotX?: number, pivotY?: number) => {
      const cv = canvasRef.current;
      if (!cv) return;
      const px = pivotX ?? cv.clientWidth / 2;
      const py = pivotY ?? cv.clientHeight / 2;
      const cam = camRef.current;
      const nextZ = Math.max(0.4, Math.min(2.8, cam.z * factor));
      const ratio = nextZ / cam.z;
      camRef.current = {
        z: nextZ,
        x: normalizeCamX(px - (px - cam.x) * ratio, nextZ),
        y: clampCamY(py - (py - cam.y) * ratio, nextZ),
      };
      drawRef.current();
    },
    [normalizeCamX, clampCamY]
  );

  // Native non-passive wheel listener prevents browser page scrolling while zooming canvas
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.deltaY === 0) return;
      const rect = cv.getBoundingClientRect();
      applyZoom(
        e.deltaY < 0 ? 1.14 : 0.88,
        e.clientX - rect.left,
        e.clientY - rect.top
      );
    };
    cv.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => cv.removeEventListener('wheel', onNativeWheel);
  }, [applyZoom]);

  return (
    <div className="relative flex-1 min-w-0 h-full bg-[#20303E] overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        className={`w-full h-full block touch-none ${isPanning ? 'cursor-grabbing' : 'cursor-default'}`}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const px = e.clientX - rect.left;
          const py = e.clientY - rect.top;

          if (e.button === 0 && e.altKey && canAct && onAttachUnit && selectedUnitIds.length === 1) {
            const selUnit = state.units.find(
              (u) =>
                u.id === selectedUnitIds[0] &&
                u.owner === state.currentFaction &&
                !u.isHq &&
                u.carriedBy === null
            );
            const hasFriendlyHq = state.units.some(
              (h) => h.owner === state.currentFaction && h.isHq
            );
            if (selUnit && hasFriendlyHq) {
              const picked = pickHex(px, py);
              if (picked && picked[0] === selUnit.x && picked[1] === selUnit.y) {
                const cam = camRef.current;
                hqDragRef.current = {
                  unitId: selUnit.id,
                  fromX: selUnit.x,
                  fromY: selUnit.y,
                  startX: e.clientX,
                  startY: e.clientY,
                  curWx: (px - cam.x) / cam.z,
                  curWy: (py - cam.y) / cam.z,
                  moved: false,
                };
                e.currentTarget.setPointerCapture(e.pointerId);
                return;
              }
            }
          }

          if (e.button === 0 && !disableBoxSelect && state.phase === 'play') {
            boxSelectRef.current = {
              startPx: px,
              startPy: py,
              curPx: px,
              curPy: py,
              startClientX: e.clientX,
              startClientY: e.clientY,
              shiftKey: e.shiftKey,
              moved: false,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
            return;
          }

          const canPan =
            e.button === 1 ||
            (e.button === 2 && selectedUnitIds.length === 0) ||
            (state.phase === 'setup' && e.button === 0);

          dragRef.current = {
            x: e.clientX,
            y: e.clientY,
            cx: camRef.current.x,
            cy: camRef.current.y,
            button: e.button,
            canPan,
            moved: false,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const hd = hqDragRef.current;
          if (hd) {
            const dx = e.clientX - hd.startX;
            const dy = e.clientY - hd.startY;
            if (Math.hypot(dx, dy) > 8) hd.moved = true;
            const rect = e.currentTarget.getBoundingClientRect();
            const cam = camRef.current;
            hd.curWx = (e.clientX - rect.left - cam.x) / cam.z;
            hd.curWy = (e.clientY - rect.top - cam.y) / cam.z;
            draw();
            return;
          }

          const bs = boxSelectRef.current;
          if (bs) {
            const rect = e.currentTarget.getBoundingClientRect();
            bs.curPx = e.clientX - rect.left;
            bs.curPy = e.clientY - rect.top;
            if (Math.hypot(e.clientX - bs.startClientX, e.clientY - bs.startClientY) > 6) {
              bs.moved = true;
            }
            if (bs.moved) draw();
            return;
          }

          const d = dragRef.current;
          if (d) {
            const dx = e.clientX - d.x;
            const dy = e.clientY - d.y;
            const threshold = d.button === 2 && !d.canPan ? 10 : 6;
            if (Math.hypot(dx, dy) > threshold) d.moved = true;
            if (d.moved && d.canPan) {
              if (!isPanning) setIsPanning(true);
              camRef.current.x = normalizeCamX(d.cx + dx, camRef.current.z);
              camRef.current.y = clampCamY(d.cy + dy, camRef.current.z);
              draw();
            }
            return;
          }
          if (onHexHover) {
            const rect = e.currentTarget.getBoundingClientRect();
            const picked = pickHex(e.clientX - rect.left, e.clientY - rect.top);
            const nextKey = picked ? hexKey(picked[0], picked[1]) : null;
            if (nextKey !== lastHoverKeyRef.current) {
              lastHoverKeyRef.current = nextKey;
              onHexHover(picked);
            }
          }
        }}
        onPointerUp={(e) => {
          setIsPanning(false);
          const hd = hqDragRef.current;
          if (hd) {
            hqDragRef.current = null;
            const rect = e.currentTarget.getBoundingClientRect();
            const picked = pickHex(e.clientX - rect.left, e.clientY - rect.top);
            if (hd.moved) {
              if (picked && onAttachUnit) {
                const targetHq = state.units.find(
                  (u) =>
                    u.isHq &&
                    u.owner === state.currentFaction &&
                    u.carriedBy === null &&
                    u.x === picked[0] &&
                    u.y === picked[1]
                );
                if (targetHq) {
                  onAttachUnit(hd.unitId, targetHq.id);
                }
              }
              draw();
            } else if (picked) {
              onHexClick(picked[0], picked[1], e.shiftKey);
            }
            return;
          }

          const bs = boxSelectRef.current;
          if (bs) {
            boxSelectRef.current = null;
            const rect = e.currentTarget.getBoundingClientRect();
            const px = e.clientX - rect.left;
            const py = e.clientY - rect.top;
            if (bs.moved) {
              const cam = camRef.current;
              const wx1 = (bs.startPx - cam.x) / cam.z;
              const wy1 = (bs.startPy - cam.y) / cam.z;
              const wx2 = (bs.curPx - cam.x) / cam.z;
              const wy2 = (bs.curPy - cam.y) / cam.z;
              const minWx = Math.min(wx1, wx2) - 12;
              const maxWx = Math.max(wx1, wx2) + 12;
              const minWy = Math.min(wy1, wy2) - 12;
              const maxWy = Math.max(wy1, wy2) + 12;
              const wrapW = wrapWorldWidth(state.width);
              const ownerMatch = canAct ? state.currentFaction : viewerFaction;
              const matched = state.units
                .filter((u) => {
                  if (u.carriedBy !== null || u.owner !== ownerMatch) return false;
                  const [cx, cy] = hexCenter(u.x, u.y);
                  if (cy < minWy || cy > maxWy) return false;
                  const kMin = Math.ceil((minWx - cx) / wrapW);
                  const kMax = Math.floor((maxWx - cx) / wrapW);
                  return kMin <= kMax;
                })
                .map((u) => u.id);
              onBoxSelect?.(matched, e.shiftKey || bs.shiftKey);
              draw();
            } else {
              const picked = pickHex(px, py);
              if (picked) {
                onHexClick(picked[0], picked[1], e.shiftKey || bs.shiftKey);
              }
            }
            return;
          }

          const d = dragRef.current;
          dragRef.current = null;
          if (d && !d.moved) {
            const rect = e.currentTarget.getBoundingClientRect();
            const picked = pickHex(e.clientX - rect.left, e.clientY - rect.top);
            if (!picked) return;
            if (d.button === 2 && onHexRightClick) {
              onHexRightClick(picked[0], picked[1], e.clientX, e.clientY, e.shiftKey);
            } else if (d.button === 0) {
              onHexClick(picked[0], picked[1], e.shiftKey);
            }
          }
        }}
        onPointerCancel={() => {
          setIsPanning(false);
          hqDragRef.current = null;
          boxSelectRef.current = null;
          dragRef.current = null;
          draw();
        }}
        onPointerLeave={() => {
          lastHoverKeyRef.current = null;
          if (onHexHover) onHexHover(null);
        }}
      />

      {/* Compact Canvas Zoom Controls */}
      <div className="absolute bottom-4 left-4 flex items-center gap-1 bg-[#182028]/95 border border-[#2A3441] rounded-lg p-1">
        <button
          type="button"
          onClick={() => applyZoom(1.22)}
          title="Приблизить"
          className="p-2 rounded text-[#E6EDF3] hover:bg-[#232D38] transition-colors"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => applyZoom(0.82)}
          title="Отдалить"
          className="p-2 rounded text-[#E6EDF3] hover:bg-[#232D38] transition-colors"
        >
          <Minus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={fitCamera}
          title="Вся карта"
          className="p-2 rounded text-[#E6EDF3] hover:bg-[#232D38] transition-colors"
        >
          <LocateFixed className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
