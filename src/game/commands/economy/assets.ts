import { getRoadBuildSpec } from '../../constants';
import { computeCostMaterialWeight } from '../../economy';
import { getPlanetBuildCostMult } from '../../planet/modifiers';
import { getBuilderWageMultiplier } from '../../wages';
import { syncFactionStockpilesFromCities } from '../../logistics';
import { isRiverEdgeBetween } from '../../hexMath';
import { fromCents } from '../../money';
import {
  cancelAssetConstruction,
  cancelPendingAssetSteelOrder,
  closeAssetAndLiquidate,
  expandAssetForOwner,
  openHexAssetForOwner,
  setAssetStateLoadPct,
  togglePauseAssetConstruction,
  tradeAssetEquity,
} from '../../propertyEconomy';
import type { GameAction, GameState } from '../../types';
import type { CommandResult } from '../types';
import { payBuilderWages, reserveProjectMaterialsInSectorCity } from './shared';

type A<T extends GameAction['type']> = Extract<GameAction, { type: T }>;
const clone = (state: GameState): GameState => structuredClone(state);

export function handleOpenHexAsset(
  state: GameState,
  faction: number,
  action: A<'OPEN_HEX_ASSET'>
): CommandResult {
  const next = clone(state);
  const tile = next.tiles[action.y * next.width + action.x];
  if (!tile) {
    next.lastAssetOpenError = 'Гекс не найден';
    next.log.push('Не удалось открыть актив: гекс не найден');
    next.log = next.log.slice(-10);
    return { ok: false, state: next, reason: 'Гекс не найден' };
  }
  if (tile.owner !== faction) {
    next.lastAssetOpenError = 'Гекс вне вашей территории';
    next.log.push('Не удалось открыть актив: гекс вне вашей территории');
    next.log = next.log.slice(-10);
    return { ok: false, state: next, reason: 'Гекс вне вашей территории' };
  }
  const city =
    next.cities.find((c) => c.x === action.x && c.y === action.y && c.owner === faction) ??
    next.cities.find((c) => c.id === tile.regionCityId && c.owner === faction) ??
    next.cities.find((c) => c.owner === faction);
  if (!city) {
    next.lastAssetOpenError = 'Нет города-владельца';
    next.log.push('Не удалось открыть актив: нет города-владельца');
    next.log = next.log.slice(-10);
    return { ok: false, state: next, reason: 'Нет города-владельца' };
  }
  const res = openHexAssetForOwner(next, city, tile, action.sector, 'state', action.resource);
  if (!res.ok) {
    next.lastAssetOpenError = res.reason ?? 'Не удалось открыть актив';
    next.log.push(res.reason ?? 'Не удалось открыть актив');
    next.log = next.log.slice(-10);
    return { ok: false, state: next, reason: res.reason ?? 'Не удалось открыть актив' };
  }
  next.lastAssetOpenError = null;
  if (res.staged) {
    syncFactionStockpilesFromCities(next, faction);
    const pct = Math.round((res.progressBps ?? 0) / 100);
    const waitLabel =
      res.waitReason === 'steel'
        ? 'ждёт сталь'
        : res.waitReason === 'hitech'
          ? 'ждёт электронику'
          : res.waitReason === 'in_transit'
            ? 'в пути'
            : res.waitReason === 'paused'
              ? 'на паузе'
              : 'ждёт бюджет';
    next.log.push(
      `Заказана стройка: ${action.sector} (${action.x}, ${action.y}): ${pct}%, ${waitLabel}${res.costCents ? ` (−${fromCents(res.costCents).toFixed(2)} Кр)` : ''}.`
    );
    next.log = next.log.slice(-10);
    return { ok: true, state: next };
  }
  if (res.waitingForDelivery) {
    syncFactionStockpilesFromCities(next, faction);
    next.log.push(res.reason ?? `Заказана сталь из других городов: открытие актива ${action.sector} ожидает доставку.`);
    next.log = next.log.slice(-10);
    return { ok: true, state: next };
  }
  syncFactionStockpilesFromCities(next, faction);
  const steelNote = res.materials?.steel ? `, −${res.materials.steel} стали` : '';
  const hitechNote = res.materials?.hitech ? `, −${res.materials.hitech} электроники` : '';
  const roadPlan = res.roadPlan;
  let roadProjectsQueued = 0;
  let roadProjectsBlocked = false;
  if (roadPlan && roadPlan.neededTiles.length > 0) {
    const riverSet = new Set(next.riverEdges ?? []);
    for (const roadTile of roadPlan.neededTiles) {
      if (roadTile.roadProject) continue;
      const pathIndex = roadPlan.pathTiles.findIndex((p) => p.x === roadTile.x && p.y === roadTile.y);
      const towardAsset = pathIndex > 0 ? roadPlan.pathTiles[pathIndex - 1] : null;
      const crossesRiver = Boolean(
        towardAsset &&
          isRiverEdgeBetween(
            riverSet,
            towardAsset.x,
            towardAsset.y,
            roadTile.x,
            roadTile.y
          )
      );
      const resolvedRoad = getRoadBuildSpec(
        1,
        'steel',
        getBuilderWageMultiplier(city) * getPlanetBuildCostMult(next),
        crossesRiver
      );
      const roadRes = reserveProjectMaterialsInSectorCity(
        next,
        faction,
        resolvedRoad.cost,
        roadTile.x,
        roadTile.y,
        roadTile.regionCityId ?? undefined,
        false
      );
      if (!roadRes.ok) {
        roadProjectsBlocked = true;
        break;
      }
      const roadCredits = resolvedRoad.cost.derived?.credits ?? 0;
      const roadRegionId = payBuilderWages(
        next,
        faction,
        roadTile.x,
        roadTile.y,
        roadCredits,
        roadRes.supplyCityId ?? roadTile.regionCityId ?? undefined,
        'road_wages'
      );
      roadTile.roadProject = {
        id: 'r-' + roadTile.x + '-' + roadTile.y + '-' + next.turn,
        faction,
        kind: 'road',
        targetRoad: 1,
        material: resolvedRoad.material,
        regionCityId: roadRegionId,
        supplyCityId: roadRes.supplyCityId ?? roadRegionId,
        turnsDone: 0,
        turnsTotal: resolvedRoad.buildTurns,
        materialsTotal: computeCostMaterialWeight(resolvedRoad.cost),
        materialsDelivered: 0,
        requiredMaterials: roadRes.requiredMaterials,
        reservedMaterials: roadRes.reservedMaterials,
        reservedByOwner: roadRes.reservedByOwner,
        ownerKey: 'state',
        deliveredMaterials: roadRes.deliveredMaterials,
        cost: resolvedRoad.cost,
        roadConnectTo: towardAsset ? [[towardAsset.x, towardAsset.y]] : undefined,
      };
      roadProjectsQueued++;
    }
    syncFactionStockpilesFromCities(next, faction);
  }
  const roadNote = roadProjectsQueued > 0 ? `; автодорога: ${roadProjectsQueued} гекс.` : '';
  const roadWarning = roadProjectsBlocked
    ? '; автодорога проложена частично: не хватило кредитов для следующего участка'
    : '';
  next.log.push(
    `Открыт актив: ${action.sector} (${action.x}, ${action.y}), стартовый пакет ${res.asset?.units ?? 0} ед.${steelNote}${hitechNote}${roadNote}${roadWarning}`
  );
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleExpandAsset(
  state: GameState,
  faction: number,
  action: A<'EXPAND_ASSET'>
): CommandResult {
  const next = clone(state);
  const asset = next.assets.find((a) => a.id === action.assetId);
  const ownerCity = asset ? next.cities.find((c) => c.id === asset.cityId) : null;
  if (!asset) {
    next.log.push('Не удалось расширить актив: актив не найден.');
    next.log = next.log.slice(-10);
    return { ok: false, state: next, reason: 'Актив не найден' };
  }
  if (!ownerCity) {
    next.log.push('Не удалось расширить актив: город-владелец не найден.');
    next.log = next.log.slice(-10);
    return { ok: false, state: next, reason: 'Город-владелец не найден' };
  }
  if (ownerCity.owner !== faction) {
    next.log.push(
      ownerCity.owner < 0
        ? 'Нельзя расширить актив нейтрального города: сначала захватите город.'
        : 'Нельзя расширить актив: город принадлежит другой фракции.'
    );
    next.log = next.log.slice(-10);
    return { ok: false, state: next, reason: 'Город принадлежит другой фракции' };
  }
  const res = expandAssetForOwner(next, action.assetId, action.units, 'state');
  if (!res.ok) {
    next.log.push(res.reason ?? 'Не удалось расширить актив');
    next.log = next.log.slice(-10);
    return { ok: false, state: next, reason: res.reason ?? 'Не удалось расширить актив' };
  }
  if (res.staged) {
    syncFactionStockpilesFromCities(next, faction);
    const pct = Math.round((res.progressBps ?? 0) / 100);
    const waitLabel =
      res.waitReason === 'steel'
        ? 'ждёт сталь'
        : res.waitReason === 'hitech'
          ? 'ждёт электронику'
          : res.waitReason === 'in_transit'
            ? 'в пути'
            : res.waitReason === 'paused'
              ? 'на паузе'
              : 'ждёт бюджет';
    next.log.push(
      `Заказано расширение актива ${action.assetId} (+${action.units} ед.): ${pct}%, ${waitLabel}${res.costCents ? ` (−${fromCents(res.costCents).toFixed(2)} Кр)` : ''}.`
    );
    next.log = next.log.slice(-10);
    return { ok: true, state: next };
  }
  if (res.waitingForDelivery) {
    syncFactionStockpilesFromCities(next, faction);
    next.log.push(res.reason ?? `Заказана сталь из других городов: расширение актива ${action.assetId} ожидает доставку.`);
    next.log = next.log.slice(-10);
    return { ok: true, state: next };
  }
  syncFactionStockpilesFromCities(next, faction);
  const added = res.addedUnits ?? 0;
  const steelNote = res.materials?.steel ? `, −${res.materials.steel} стали` : '';
  const hitechNote = res.materials?.hitech ? `, −${res.materials.hitech} электроники` : '';
  next.log.push(
    `Расширен актив ${action.assetId}: +${added} ед. (−${fromCents(res.costCents ?? 0).toFixed(2)} Кр → 75% раб. / 25% спец.${steelNote}${hitechNote})`
  );
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleBuyAssetShares(
  state: GameState,
  faction: number,
  action: A<'BUY_ASSET_SHARES'>
): CommandResult {
  const next = clone(state);
  const asset = next.assets.find((a) => a.id === action.assetId);
  const ownerCity = asset ? next.cities.find((c) => c.id === asset.cityId) : null;
  if (!ownerCity || ownerCity.owner !== faction) return { ok: false, state, reason: 'Актив недоступен' };
  const fromOwner = action.fromOwner ?? 'elites';
  const res = tradeAssetEquity(next, action.assetId, fromOwner, 'state', action.amountCents);
  if (!res.ok) {
    next.log.push(res.reason ?? 'Не удалось выкупить долю');
    next.log = next.log.slice(-10);
    return { ok: false, state: next, reason: res.reason ?? 'Не удалось выкупить долю' };
  }
  if (asset) asset.lastFundingSource = 'treasury';
  next.log.push(`Выкуплена доля в ${action.assetId}: ${fromCents(res.transferredCents ?? 0).toFixed(2)} Кр`);
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleSellAssetShares(
  state: GameState,
  faction: number,
  action: A<'SELL_ASSET_SHARES'>
): CommandResult {
  const next = clone(state);
  const asset = next.assets.find((a) => a.id === action.assetId);
  const ownerCity = asset ? next.cities.find((c) => c.id === asset.cityId) : null;
  if (!ownerCity || ownerCity.owner !== faction) return { ok: false, state, reason: 'Актив недоступен' };
  const toOwner = action.toOwner ?? 'elites';
  const res = tradeAssetEquity(next, action.assetId, 'state', toOwner, action.amountCents);
  if (!res.ok) {
    next.log.push(res.reason ?? 'Не удалось продать долю');
    next.log = next.log.slice(-10);
    return { ok: false, state: next, reason: res.reason ?? 'Не удалось продать долю' };
  }
  if (asset) asset.lastFundingSource = `investPool:${toOwner}`;
  next.log.push(`Продана доля в ${action.assetId}: ${fromCents(res.transferredCents ?? 0).toFixed(2)} Кр`);
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleSetAssetStateLoad(
  state: GameState,
  faction: number,
  action: A<'SET_ASSET_STATE_LOAD'>
): CommandResult {
  const next = clone(state);
  const asset = next.assets.find((a) => a.id === action.assetId);
  if (!asset) return { ok: false, state, reason: 'Актив не найден' };
  const ownerCity = next.cities.find((c) => c.id === asset.cityId);
  if (!ownerCity || ownerCity.owner !== faction) return { ok: false, state, reason: 'Актив недоступен' };
  const res = setAssetStateLoadPct(next, action.assetId, action.stateLoadPct);
  if (!res.ok) return { ok: false, state, reason: res.reason };
  return { ok: true, state: next };
}

export function handleTogglePauseAsset(
  state: GameState,
  faction: number,
  action: A<'TOGGLE_PAUSE_ASSET'>
): CommandResult {
  const next = clone(state);
  const asset = next.assets.find((a) => a.id === action.assetId);
  if (!asset) return { ok: false, state, reason: 'Актив не найден' };
  const ownerCity = next.cities.find((c) => c.id === asset.cityId);
  if (!ownerCity || ownerCity.owner !== faction) return { ok: false, state, reason: 'Актив недоступен' };
  asset.paused = !asset.paused;
  asset.autoPaused = false;
  asset.autoPausedReason = undefined;
  asset.autoResumeReadyTurns = 0;
  if (asset.paused) {
    asset.lastOutput = 0;
    asset.lastWorkersAllocated = 0;
    asset.lastPublicWorkersAllocated = 0;
    asset.lastPrivateWorkersAllocated = 0;
    asset.lastEnergyAllocated = 0;
  } else {
    asset.idleTurns = 0;
  }
  return { ok: true, state: next };
}

export function handleTogglePauseAssetConstruction(
  state: GameState,
  faction: number,
  action: A<'TOGGLE_PAUSE_ASSET_CONSTRUCTION'>
): CommandResult {
  const next = clone(state);
  const res = togglePauseAssetConstruction(next, action.constructionId, faction);
  if (!res.ok) {
    next.log.push(res.reason ?? 'Не удалось изменить статус стройки');
    next.log = next.log.slice(-10);
    return { ok: false, state: next, reason: res.reason ?? 'Не удалось изменить статус стройки' };
  }
  return { ok: true, state: next };
}

export function handleCancelAssetConstruction(
  state: GameState,
  faction: number,
  action: A<'CANCEL_ASSET_CONSTRUCTION'>
): CommandResult {
  const next = clone(state);
  const res = cancelAssetConstruction(next, action.constructionId, faction);
  if (!res.ok) {
    next.log.push(res.reason ?? 'Не удалось отменить стройку');
  }
  next.log = next.log.slice(-10);
  return { ok: res.ok, state: next, reason: res.ok ? undefined : res.reason ?? 'Не удалось отменить стройку' };
}

export function handleCloseAsset(
  state: GameState,
  faction: number,
  action: A<'CLOSE_ASSET'>
): CommandResult {
  const next = clone(state);
  const asset = next.assets.find((a) => a.id === action.assetId);
  if (!asset) return { ok: false, state, reason: 'Актив не найден' };
  const ownerCity = next.cities.find((c) => c.id === asset.cityId);
  if (!ownerCity || ownerCity.owner !== faction) return { ok: false, state, reason: 'Актив недоступен' };
  for (const order of [...(next.pendingAssetOrders ?? [])]) {
    if (order.kind === 'expand' && order.assetId === action.assetId) {
      cancelPendingAssetSteelOrder(next, order.id, 'Расширение отменено: актив закрыт');
    }
  }
  if (!closeAssetAndLiquidate(next, action.assetId)) return { ok: false, state, reason: 'Не удалось закрыть актив' };
  next.log.push(`Актив ${action.assetId} закрыт, остаток средств возвращён владельцам`);
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}
