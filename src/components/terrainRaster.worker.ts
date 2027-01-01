import { buildStylizedTerrainCache } from './terrainRenderer';
import type { PolyLineSeg } from './terrainRenderer';
import type { LiquidKind, PlanetVisualTheme } from '../game/types';

interface TerrainWorkerRequest {
  key: string;
  width: number;
  height: number;
  seed: number;
  terrain: Uint8Array;
  cover?: Uint8Array;
  frozen?: Uint8Array;
  liquidKind?: LiquidKind;
  theme?: PlanetVisualTheme;
}

interface TerrainWorkerResponse {
  key: string;
  wrapW: number;
  mapH: number;
  baseScale: number;
  mips: { bitmap: ImageBitmap; scale: number }[];
  reliefOnlyMips: { bitmap: ImageBitmap; scale: number }[];
  coastLines: PolyLineSeg[];
  shelfLines: PolyLineSeg[];
  contourMinor: PolyLineSeg[];
  contourMajor: PolyLineSeg[];
  plateauRims: PolyLineSeg[];
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<TerrainWorkerRequest>) => void) | null;
  postMessage(message: TerrainWorkerResponse | { key: string; error: string }, transfer: Transferable[]): void;
};

workerScope.onmessage = (event) => {
  const request = event.data;
  try {
    const coverNames = ['none', 'forest', 'swamp', 'arid', 'ice'] as const;
    const tiles = Array.from(request.terrain, (terrain, i) => ({
      terrain,
      cover: coverNames[request.cover?.[i] ?? 0] ?? 'none',
      frozen: Boolean(request.frozen?.[i]),
    }));
    const state = {
      width: request.width,
      height: request.height,
      config: { seed: request.seed },
      tiles,
      theme: request.theme,
      liquidKind: request.liquidKind,
    };
    const cache = buildStylizedTerrainCache(state, request.key);
    const toBitmap = (canvas: HTMLCanvasElement | OffscreenCanvas | ImageBitmap): ImageBitmap => {
      if (canvas instanceof ImageBitmap) return canvas;
      if (canvas instanceof OffscreenCanvas) return canvas.transferToImageBitmap();
      throw new Error('Terrain worker expected OffscreenCanvas output');
    };
    const mips = cache.mips.map(({ canvas, scale }) => ({ bitmap: toBitmap(canvas), scale }));
    const reliefOnlyMips = mips;
    const response: TerrainWorkerResponse = {
      key: cache.key,
      wrapW: cache.wrapW,
      mapH: cache.mapH,
      baseScale: cache.baseScale,
      mips,
      reliefOnlyMips,
      coastLines: cache.coastLines,
      shelfLines: cache.shelfLines,
      contourMinor: cache.contourMinor,
      contourMajor: cache.contourMajor,
      plateauRims: cache.plateauRims,
    };
    const transfer = [
      ...new Set(mips.map((entry) => entry.bitmap)),
    ];
    workerScope.postMessage(response, transfer);
  } catch (error) {
    workerScope.postMessage(
      {
        key: request.key,
        error: error instanceof Error ? error.message : String(error),
      },
      []
    );
  }
};
