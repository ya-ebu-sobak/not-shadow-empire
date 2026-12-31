import type { GameState } from '../../types';
import type {
  CommandContext,
  CommandResult,
  EconomicCommandAction,
  EconomicCommandHandler,
} from '../types';
import {
  handleApplyAutoTradeAll,
  handleCancelCargoShipment,
  handleMarketTradeResource,
  handleSetCityOverflowMode,
  handleSubsidizeRegion,
  handleToggleAutoProcure,
  handleUpdateAutoTradeRule,
  handleUpdateCityAutoOrders,
  handleUpdateRegionPolicy,
  handleUpdateStateAutoInvest,
} from './admin';
import {
  handleBuyAssetShares,
  handleCancelAssetConstruction,
  handleCloseAsset,
  handleExpandAsset,
  handleOpenHexAsset,
  handleSellAssetShares,
  handleSetAssetStateLoad,
  handleTogglePauseAsset,
  handleTogglePauseAssetConstruction,
} from './assets';
import { handleCancelFoundCity, handleFoundCity } from './foundCity';
import {
  handleBuildCity,
  handleBuildRoad,
  handleBuildRoadPath,
  handleCancelCityProject,
  handleCancelDemolishCityBuilding,
  handleCancelHexProject,
  handleSetCityBuildingRate,
  handleTogglePauseCityBuilding,
} from './construction';

export const ECONOMIC_COMMAND_HANDLERS: Partial<
  Record<EconomicCommandAction['type'], EconomicCommandHandler<any>>
> = {
  CANCEL_HEX_PROJECT: handleCancelHexProject,
  BUILD_ROAD: handleBuildRoad,
  BUILD_ROAD_PATH: handleBuildRoadPath,
  BUILD_CITY: handleBuildCity,
  FOUND_CITY: handleFoundCity,
  CANCEL_FOUND_CITY: handleCancelFoundCity,
  TOGGLE_PAUSE_CITY_BUILDING: handleTogglePauseCityBuilding,
  SET_CITY_BUILDING_RATE: handleSetCityBuildingRate,
  CANCEL_DEMOLISH_CITY_BUILDING: handleCancelDemolishCityBuilding,
  CANCEL_CITY_PROJECT: handleCancelCityProject,
  UPDATE_REGION_POLICY: handleUpdateRegionPolicy,
  SUBSIDIZE_REGION: handleSubsidizeRegion,
  SET_CITY_OVERFLOW_MODE: handleSetCityOverflowMode,
  UPDATE_CITY_AUTO_ORDERS: handleUpdateCityAutoOrders,
  TOGGLE_AUTO_PROCURE: (s, f, _a, _c) => handleToggleAutoProcure(s, f, 'private'),
  TOGGLE_AUTO_PROCURE_ENERGY: (s, f, _a, _c) => handleToggleAutoProcure(s, f, 'energy'),
  TOGGLE_AUTO_PROCURE_LOGISTICS: (s, f, _a, _c) => handleToggleAutoProcure(s, f, 'logistics'),
  UPDATE_STATE_AUTO_INVEST: handleUpdateStateAutoInvest,
  UPDATE_AUTO_TRADE_RULE: handleUpdateAutoTradeRule,
  APPLY_AUTO_TRADE_ALL: handleApplyAutoTradeAll,
  MARKET_TRADE_RESOURCE: handleMarketTradeResource,
  CANCEL_CARGO_SHIPMENT: handleCancelCargoShipment,
  OPEN_HEX_ASSET: handleOpenHexAsset,
  EXPAND_ASSET: handleExpandAsset,
  BUY_ASSET_SHARES: handleBuyAssetShares,
  SELL_ASSET_SHARES: handleSellAssetShares,
  SET_ASSET_STATE_LOAD: handleSetAssetStateLoad,
  TOGGLE_PAUSE_ASSET: handleTogglePauseAsset,
  TOGGLE_PAUSE_ASSET_CONSTRUCTION: handleTogglePauseAssetConstruction,
  CANCEL_ASSET_CONSTRUCTION: handleCancelAssetConstruction,
  CLOSE_ASSET: handleCloseAsset,
};

export function isEconomicCommand(type: string): type is EconomicCommandAction['type'] {
  return Object.prototype.hasOwnProperty.call(ECONOMIC_COMMAND_HANDLERS, type);
}

/**
 * Single command entry point shared by the player reducer and AI intent executor.
 * Handlers clone state and validate as the explicit faction actor.
 */
export function executeEconomicCommand(
  state: GameState,
  faction: number,
  action: EconomicCommandAction,
  ctx?: CommandContext
): CommandResult {
  const handler = ECONOMIC_COMMAND_HANDLERS[action.type] as
    | EconomicCommandHandler<any>
    | undefined;
  if (!handler) {
    return { ok: false, state, reason: `Неизвестная экономическая команда: ${action.type}` };
  }
  return handler(state, faction, action, ctx);
}
