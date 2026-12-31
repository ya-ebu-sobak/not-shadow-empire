import type { AssetSector, GameState, RawResourceType, RoadTier } from '../../types';
import type { CommandContext, CommandResult, EconomicCommandAction } from '../types';
import { executeEconomicCommand } from './index';

export type EconomicIntent =
  | {
      kind: 'openAsset';
      x: number;
      y: number;
      sector: AssetSector;
      resource?: RawResourceType;
    }
  | { kind: 'expandAsset'; assetId: string; units: number }
  | { kind: 'closeAsset'; assetId: string }
  | { kind: 'pauseAsset'; assetId: string }
  | { kind: 'setAssetStateLoad'; assetId: string; stateLoadPct: number }
  | {
      kind: 'road';
      x: number;
      y: number;
      tier: RoadTier;
      material?: 'steel';
      connectTo?: [number, number][];
    }
  | {
      kind: 'roadPath';
      path: [number, number][];
      tier: RoadTier;
      material?: 'steel';
    }
  | { kind: 'foundCity'; x: number; y: number; entryId?: string }
  | { kind: 'cancelFoundCity'; projectId: string }
  | { kind: 'admin'; action: EconomicCommandAction };

export type OpenIntent = Extract<EconomicIntent, { kind: 'openAsset' }>;
export type ExpandIntent = Extract<EconomicIntent, { kind: 'expandAsset' }>;
export type CloseIntent = Extract<EconomicIntent, { kind: 'closeAsset' }>;
export type PauseIntent = Extract<EconomicIntent, { kind: 'pauseAsset' }>;
export type AdminIntent = Extract<EconomicIntent, { kind: 'admin' }>;
export type RoadIntent = Extract<EconomicIntent, { kind: 'road' | 'roadPath' }>;

export function intentToCommandAction(intent: EconomicIntent): EconomicCommandAction {
  switch (intent.kind) {
    case 'openAsset':
      return { type: 'OPEN_HEX_ASSET', x: intent.x, y: intent.y, sector: intent.sector, resource: intent.resource };
    case 'expandAsset':
      return { type: 'EXPAND_ASSET', assetId: intent.assetId, units: intent.units };
    case 'closeAsset':
      return { type: 'CLOSE_ASSET', assetId: intent.assetId };
    case 'pauseAsset':
      return { type: 'TOGGLE_PAUSE_ASSET', assetId: intent.assetId };
    case 'setAssetStateLoad':
      return { type: 'SET_ASSET_STATE_LOAD', assetId: intent.assetId, stateLoadPct: intent.stateLoadPct };
    case 'road':
      return {
        type: 'BUILD_ROAD',
        x: intent.x,
        y: intent.y,
        tier: intent.tier,
        material: intent.material,
        connectTo: intent.connectTo,
      };
    case 'roadPath':
      return { type: 'BUILD_ROAD_PATH', path: intent.path, tier: intent.tier, material: intent.material };
    case 'foundCity':
      return { type: 'FOUND_CITY', x: intent.x, y: intent.y, entryId: intent.entryId };
    case 'cancelFoundCity':
      return { type: 'CANCEL_FOUND_CITY', projectId: intent.projectId };
    case 'admin':
      return intent.action;
  }
}

/**
 * Executes an economic AI intent through the exact same command handlers used
 * by the player reducer. All money/stock mutations happen inside commands/helpers.
 */
export function executeEconomicIntent(
  state: GameState,
  faction: number,
  intent: EconomicIntent,
  ctx?: CommandContext
): CommandResult {
  const action = intentToCommandAction(intent);
  return executeEconomicCommand(state, faction, action, {
    source: ctx?.source ?? 'ai',
    correlationId: ctx?.correlationId,
  });
}
