import type { GameAction, GameState } from '../types';

export type EconomicCommandAction = Extract<
  GameAction,
  {
    type:
      | 'CANCEL_HEX_PROJECT'
      | 'BUILD_ROAD'
      | 'BUILD_ROAD_PATH'
      | 'BUILD_CITY'
      | 'FOUND_CITY'
      | 'CANCEL_FOUND_CITY'
      | 'TOGGLE_PAUSE_CITY_BUILDING'
      | 'SET_CITY_BUILDING_RATE'
      | 'CANCEL_DEMOLISH_CITY_BUILDING'
      | 'CANCEL_CITY_PROJECT'
      | 'UPDATE_REGION_POLICY'
      | 'SUBSIDIZE_REGION'
      | 'SET_CITY_OVERFLOW_MODE'
      | 'UPDATE_CITY_AUTO_ORDERS'
      | 'TOGGLE_AUTO_PROCURE'
      | 'TOGGLE_AUTO_PROCURE_ENERGY'
      | 'TOGGLE_AUTO_PROCURE_LOGISTICS'
      | 'UPDATE_STATE_AUTO_INVEST'
      | 'UPDATE_AUTO_TRADE_RULE'
      | 'APPLY_AUTO_TRADE_ALL'
      | 'MARKET_TRADE_RESOURCE'
      | 'CANCEL_CARGO_SHIPMENT'
      | 'OPEN_HEX_ASSET'
      | 'EXPAND_ASSET'
      | 'BUY_ASSET_SHARES'
      | 'SELL_ASSET_SHARES'
      | 'SET_ASSET_STATE_LOAD'
      | 'TOGGLE_PAUSE_ASSET'
      | 'TOGGLE_PAUSE_ASSET_CONSTRUCTION'
      | 'CANCEL_ASSET_CONSTRUCTION'
      | 'CLOSE_ASSET'
  }
>;

export interface CommandContext {
  source?: 'player' | 'ai' | 'autopilot' | 'neutral' | 'system';
  /** Optional deterministic correlation id for journaling/audit. */
  correlationId?: string;
}

export interface CommandResult {
  ok: boolean;
  state: GameState;
  reason?: string;
  changed?: boolean;
}

export type EconomicCommandHandler<A extends EconomicCommandAction = EconomicCommandAction> = (
  state: GameState,
  faction: number,
  action: A,
  ctx?: CommandContext
) => CommandResult;
