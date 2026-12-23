import { buildStylizedTerrainCache } from './terrainRenderer';
import type { GameState } from '../game/types';

interface TerrainWorkerRequest {
  key: string;
  width: number;
  height: number;
  seed: number;
  terrain: Uint8Array;
}

interface TerrainWorkerResponse {
  key: string;
  wrapW: number;
  mapH: number;
  baseScale: number;
  mips: { bitmap: ImageBitmap; scale: number }[];
  reliefOnlyMips: { bitmap: ImageBitmap; scale: number }[];
  coastLines: unknown[];
  shelfLines: unknown[];
  contourMinor: unknown[];
  contourMajor: unknown[];
  plateauRims: unknown[];
  ridgeHighlights: unknown[];
  ridgeShadows: unknown[];
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<TerrainWorkerRequest>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
};

workerScope.onmessage = (event) => {
  const request = event.data;
  try {
    const tiles = Array.from(request.terrain, (terrain) => ({ terrain }));
    // The terrain baker only reads dimensions, seed and tile terrain values.
    const state = {
      width: request.width,
      height: request.height,
      config: { seed: request.seed },
      tiles,
    } as unknown as GameState;
    const cache = buildStylizedTerrainCache(state, request.key);
    const toBitmap = (canvas: HTMLCanvasElement | OffscreenCanvas | ImageBitmap): ImageBitmap => {
      if (canvas instanceof ImageBitmap) return canvas;
      if (canvas instanceof OffscreenCanvas) return canvas.transferToImageBitmap();
      throw new Error('Terrain worker expected OffscreenCanvas output');
    };
    const mips = cache.mips.map(({ canvas, scale }) => ({ bitmap: toBitmap(canvas), scale }));
    const reliefOnlyMips = cache.reliefOnlyMips.map(({ canvas, scale }) => ({
      bitmap: toBitmap(canvas),
      scale,
    }));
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
      ridgeHighlights: cache.ridgeHighlights,
      ridgeShadows: cache.ridgeShadows,
    };
    const transfer = [
      ...mips.map((entry) => entry.bitmap),
      ...reliefOnlyMips.map((entry) => entry.bitmap),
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
