import {
  CITY_BUILDING_DEFS,
  ROAD_META,
  addResourceCosts,
} from '../../constants';
import { isTilePassable } from '../../terrainModel';
import { getPlanetBuildCostMult } from '../../planet/modifiers';
import {
  computeCostMaterialWeight,
  getPrivateStockpile,
  isAutoProcureEnabled,
  queuePrivateRoadPathForOwner,
  resolveRoadMaterial,
} from '../../economy';
import {
  getRoadEdgeTier,
  isCanyonEdgeBetween,
  isRiverEdgeBetween,
  setRoadEdgeTier,
} from '../../hexMath';
import {
  canClaimOrControl,
  ensureCityStocks,
  syncFactionStockpilesFromCities,
} from '../../logistics';
import {
  clampSpecialistWageCents,
  clampWorkerWageCents,
  ensureCityWageRates,
  getBuilderWageMultiplier,
  splitBuilderWageCents,
} from '../../wages';
import { ensureCityClasses, ensureStateMoneyCents, fromCents, getWalletBalanceCents as getWalletCents, toCents, transfer } from '../../money';
import type { BuildMaterial, GameAction, GameState, OwnerKey, PhysicalResourceKey, RoadTier, SocialClassKey } from '../../types';
import type { CommandResult } from '../types';
import {
  findRegionCityForTile,
  payBuilderWages,
  refundProjectWithWages,
  reserveProjectMaterialsInSectorCity,
  validateBuildRoad,
} from './shared';

type A<T extends GameAction['type']> = Extract<GameAction, { type: T }>;

function clone(state: GameState): GameState {
  return structuredClone(state);
}

export function handleCancelHexProject(
  state: GameState,
  faction: number,
  action: A<'CANCEL_HEX_PROJECT'>
): CommandResult {
  const next = clone(state);
  const tile = next.tiles[action.y * next.width + action.x];
  if (!tile) return { ok: false, state, reason: 'Гекс не найден' };
  if (action.projectKind === 'building') {
    const idx = action.projectId
      ? tile.buildingProjects.findIndex(
          (p) => p.id === action.projectId && p.faction === faction && !p.fundedByPool
        )
      : tile.buildingProjects.findIndex((p) => p.faction === faction && !p.fundedByPool);
    if (idx >= 0) {
      const proj = tile.buildingProjects[idx];
      refundProjectWithWages(
        next,
        faction,
        proj.cost,
        proj.turnsDone,
        proj.turnsTotal,
        tile.x,
        tile.y,
        proj.supplyCityId ?? proj.regionCityId ?? tile.regionCityId ?? undefined,
        { projectId: proj.id, reservedMaterials: proj.reservedMaterials, reservedByOwner: proj.reservedByOwner, ownerKey: proj.ownerKey }
      );
      tile.buildingProjects.splice(idx, 1);
      next.log.push(`Стройка объекта отменена (${tile.x}, ${tile.y})`);
    }
  } else if (
    action.projectKind === 'road' &&
    tile.roadProject?.faction === faction &&
    !tile.roadProject.fundedByPool
  ) {
    const rp = tile.roadProject;
    refundProjectWithWages(
      next,
      faction,
      rp.cost,
      rp.turnsDone,
      rp.turnsTotal,
      tile.x,
      tile.y,
      rp.supplyCityId ?? rp.regionCityId ?? tile.regionCityId ?? undefined,
      { projectId: rp.id, reservedMaterials: rp.reservedMaterials, reservedByOwner: rp.reservedByOwner, ownerKey: rp.ownerKey }
    );
    tile.roadProject = null;
    next.log.push(`Прокладка дороги отменена (${tile.x}, ${tile.y})`);
  }
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleBuildRoad(
  state: GameState,
  faction: number,
  action: A<'BUILD_ROAD'>
): CommandResult {
  const next = clone(state);
  const tile = next.tiles[action.y * next.width + action.x];
  if (!tile) return { ok: false, state, reason: 'Гекс не найден' };
  const prefMat: BuildMaterial = action.material ?? 'steel';
  const connectTo = action.connectTo ?? [];
  if (connectTo.some(([nx, ny]) => isCanyonEdgeBetween(next.canyonEdges, tile.x, tile.y, nx, ny))) {
    return { ok: false, state, reason: 'Каньон нельзя пересечь дорогой' };
  }
  const crossesRiver = connectTo.some(([nx, ny]) =>
    isRiverEdgeBetween(next.riverEdges, tile.x, tile.y, nx, ny)
  );
  const check = validateBuildRoad(
    next,
    tile,
    action.tier,
    faction,
    false,
    prefMat,
    crossesRiver
  );
  if (!check.ok) return { ok: false, state, reason: check.reason };
  if (tile.roadProject && !tile.roadProject.fundedByPool) {
    refundProjectWithWages(
      next,
      faction,
      tile.roadProject.cost,
      tile.roadProject.turnsDone,
      tile.roadProject.turnsTotal,
      tile.x,
      tile.y,
      tile.roadProject.supplyCityId ?? tile.roadProject.regionCityId ?? tile.regionCityId ?? undefined,
      { projectId: tile.roadProject.id, reservedMaterials: tile.roadProject.reservedMaterials, reservedByOwner: tile.roadProject.reservedByOwner, ownerKey: tile.roadProject.ownerKey }
    );
  }
  const roadRegionCity = findRegionCityForTile(next, faction, tile.x, tile.y, tile.regionCityId ?? undefined);
  const resolved = resolveRoadMaterial(
    next.stockpiles[faction],
    action.tier,
    prefMat,
    getPrivateStockpile(next, faction),
    isAutoProcureEnabled(next, faction),
    getBuilderWageMultiplier(roadRegionCity) * getPlanetBuildCostMult(next),
    crossesRiver
  );
  const meta = ROAD_META[action.tier];
  const rRes = reserveProjectMaterialsInSectorCity(
    next,
    faction,
    resolved.cost,
    tile.x,
    tile.y,
    tile.regionCityId ?? undefined,
    false
  );
  if (!rRes.ok) return { ok: false, state, reason: 'Не удалось зарезервировать материалы' };
  const roadCredits = resolved.cost.derived?.credits ?? 0;
  const rRegionId = payBuilderWages(
    next,
    faction,
    tile.x,
    tile.y,
    roadCredits,
    rRes.supplyCityId ?? tile.regionCityId ?? undefined,
    'road_wages'
  );
  tile.roadProject = {
    id: `r-${tile.x}-${tile.y}-${next.turn}`,
    faction,
    kind: 'road',
    targetRoad: action.tier,
    material: resolved.material,
    regionCityId: rRegionId,
    supplyCityId: rRes.supplyCityId ?? rRegionId,
    turnsDone: 0,
    turnsTotal: resolved.buildTurns,
    materialsTotal: computeCostMaterialWeight(resolved.cost),
    materialsDelivered: 0,
    requiredMaterials: rRes.requiredMaterials,
    reservedMaterials: rRes.reservedMaterials,
    reservedByOwner: rRes.reservedByOwner,
    ownerKey: 'state',
    deliveredMaterials: rRes.deliveredMaterials,
    cost: resolved.cost,
    roadConnectTo: action.connectTo,
  };
  const wageNote = roadCredits > 0 ? ` · з/п жителям +${roadCredits}` : '';
  next.log.push(`Заложена ${meta.name} (${tile.x}, ${tile.y}) · ${resolved.buildTurns} ход.${wageNote}`);
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleBuildRoadPath(
  state: GameState,
  faction: number,
  action: A<'BUILD_ROAD_PATH'>
): CommandResult {
  const next = clone(state);
  if (action.owner && action.owner !== 'state') {
    const [sx, sy] = action.path[0] ?? [0, 0];
    const city = findRegionCityForTile(next, faction, sx, sy);
    if (!city) return { ok: false, state, reason: 'Не найден город для частной дороги' };
    const queued = queuePrivateRoadPathForOwner(
      next,
      faction,
      city,
      action.path,
      action.tier,
      action.owner,
      action.material ?? 'steel'
    );
    if (queued.queuedCount <= 0) {
      return { ok: false, state, reason: 'Не удалось оплатить частную дорогу' };
    }
    const meta = ROAD_META[action.tier];
    next.log.push(
      `Заложена частная ${meta.name}: ${queued.queuedCount} уч. (${city.name})`
    );
    next.log = next.log.slice(-10);
    return { ok: true, state: next };
  }
  const meta = ROAD_META[action.tier];
  const prefMat: BuildMaterial = action.material ?? 'steel';
  const riverSet = new Set(next.riverEdges ?? []);
  const canyonSet = new Set(next.canyonEdges ?? []);
  let queuedCount = 0;
  let totalRoadCredits = 0;
  const getPlannedEdgeTier = (a: import('../../types').HexTile, b: import('../../types').HexTile): number => {
    let best = 0;
    if (a.roadProject?.roadConnectTo?.some(([px, py]) => px === b.x && py === b.y)) {
      best = Math.max(best, a.roadProject.targetRoad ?? 0);
    }
    if (b.roadProject?.roadConnectTo?.some(([px, py]) => px === a.x && py === a.y)) {
      best = Math.max(best, b.roadProject.targetRoad ?? 0);
    }
    return best;
  };
  for (let i = 1; i < action.path.length; i++) {
    const [px, py] = action.path[i - 1];
    const [rx, ry] = action.path[i];
    const prevTile = next.tiles[py * next.width + px];
    const tile = next.tiles[ry * next.width + rx];
    if (!prevTile || !tile) break;
    if (isCanyonEdgeBetween(canyonSet, px, py, rx, ry)) break;
    if (getRoadEdgeTier(next.roadEdges, px, py, rx, ry) >= action.tier) continue;
    if (getPlannedEdgeTier(prevTile, tile) >= action.tier) continue;
    if (!isTilePassable(tile) || !isTilePassable(prevTile)) break;
    if (tile.owner !== faction || prevTile.owner !== faction) break;
    if (!canClaimOrControl(tile, faction, next)) break;
    const hostTile = !tile.roadProject?.fundedByPool
      ? tile
      : !prevTile.roadProject?.fundedByPool
        ? prevTile
        : null;
    if (!hostTile) continue;
    const otherTile = hostTile === tile ? prevTile : tile;
    const roadRegionCity = findRegionCityForTile(next, faction, hostTile.x, hostTile.y, hostTile.regionCityId ?? undefined);
    const crossesRiver = isRiverEdgeBetween(riverSet, px, py, rx, ry);
    const resolved = resolveRoadMaterial(
      next.stockpiles[faction],
      action.tier,
      prefMat,
      getPrivateStockpile(next, faction),
      isAutoProcureEnabled(next, faction),
      getBuilderWageMultiplier(roadRegionCity) * getPlanetBuildCostMult(next),
      crossesRiver
    );
    ensureStateMoneyCents(next);
    if (getWalletCents(next, { kind: 'state', faction }) < toCents(resolved.cost.derived?.credits ?? 0)) {
      break;
    }
    if (hostTile.roadProject && !hostTile.roadProject.fundedByPool && (hostTile.roadProject.targetRoad ?? 0) < action.tier) {
      refundProjectWithWages(
        next,
        faction,
        hostTile.roadProject.cost,
        hostTile.roadProject.turnsDone,
        hostTile.roadProject.turnsTotal,
        hostTile.x,
        hostTile.y,
        hostTile.roadProject.supplyCityId ?? hostTile.roadProject.regionCityId ?? hostTile.regionCityId ?? undefined,
        { projectId: hostTile.roadProject.id, reservedMaterials: hostTile.roadProject.reservedMaterials, reservedByOwner: hostTile.roadProject.reservedByOwner, ownerKey: hostTile.roadProject.ownerKey }
      );
      hostTile.roadProject = null;
    }
    const rRes = reserveProjectMaterialsInSectorCity(
      next,
      faction,
      resolved.cost,
      hostTile.x,
      hostTile.y,
      hostTile.regionCityId ?? undefined,
      false
    );
    if (!rRes.ok) break;
    const roadCredits = resolved.cost.derived?.credits ?? 0;
    const rRegionId = payBuilderWages(
      next,
      faction,
      hostTile.x,
      hostTile.y,
      roadCredits,
      rRes.supplyCityId ?? hostTile.regionCityId ?? undefined,
      'road_wages'
    );
    if (hostTile.roadProject && !hostTile.roadProject.fundedByPool && (hostTile.roadProject.targetRoad ?? 0) >= action.tier) {
      if (!hostTile.roadProject.roadConnectTo) hostTile.roadProject.roadConnectTo = [];
      if (!hostTile.roadProject.roadConnectTo.some(([cx, cy]) => cx === otherTile.x && cy === otherTile.y)) {
        hostTile.roadProject.roadConnectTo.push([otherTile.x, otherTile.y]);
      }
      hostTile.roadProject.cost = addResourceCosts(hostTile.roadProject.cost, resolved.cost);
      hostTile.roadProject.materialsTotal += computeCostMaterialWeight(resolved.cost);
      hostTile.roadProject.turnsTotal += resolved.buildTurns;
      hostTile.roadProject.turnsDone = 0;
      if (!hostTile.roadProject.requiredMaterials) hostTile.roadProject.requiredMaterials = {};
      if (!hostTile.roadProject.reservedMaterials) hostTile.roadProject.reservedMaterials = {};
      for (const [mk, mv] of Object.entries(rRes.requiredMaterials) as [PhysicalResourceKey, number][]) {
        hostTile.roadProject.requiredMaterials[mk] = Number(((hostTile.roadProject.requiredMaterials[mk] ?? 0) + mv).toFixed(2));
      }
      for (const [mk, mv] of Object.entries(rRes.reservedMaterials) as [PhysicalResourceKey, number][]) {
        hostTile.roadProject.reservedMaterials[mk] = Number(((hostTile.roadProject.reservedMaterials[mk] ?? 0) + mv).toFixed(2));
      }
      if (!hostTile.roadProject.reservedByOwner) hostTile.roadProject.reservedByOwner = {};
      for (const [mk, byOwner] of Object.entries(rRes.reservedByOwner) as Array<[PhysicalResourceKey, Partial<Record<OwnerKey, number>>]>) {
        const dst = hostTile.roadProject.reservedByOwner[mk] ?? (hostTile.roadProject.reservedByOwner[mk] = {});
        for (const [okey, qty] of Object.entries(byOwner ?? {}) as Array<[OwnerKey, number]>) {
          dst[okey] = Number(((dst[okey] ?? 0) + (qty ?? 0)).toFixed(2));
        }
      }
      hostTile.roadProject.materialsDelivered = Object.values(hostTile.roadProject.deliveredMaterials ?? {}).reduce(
        (s, v) => s + (v ?? 0),
        0
      );
    } else {
      hostTile.roadProject = {
        id: `r-${hostTile.x}-${hostTile.y}-${next.turn}`,
        faction,
        kind: 'road',
        targetRoad: action.tier,
        material: resolved.material,
        regionCityId: rRegionId,
        supplyCityId: rRes.supplyCityId ?? rRegionId,
        turnsDone: 0,
        turnsTotal: resolved.buildTurns,
        materialsTotal: computeCostMaterialWeight(resolved.cost),
        materialsDelivered: 0,
        requiredMaterials: rRes.requiredMaterials,
        reservedMaterials: rRes.reservedMaterials,
        reservedByOwner: rRes.reservedByOwner,
        ownerKey: 'state',
        deliveredMaterials: rRes.deliveredMaterials,
        cost: resolved.cost,
        roadConnectTo: [[otherTile.x, otherTile.y]],
      };
    }
    totalRoadCredits += roadCredits;
    queuedCount++;
  }
  if (queuedCount === 0) return { ok: false, state, reason: 'Ни один участок дороги не заложен' };
  const wageNote = totalRoadCredits > 0 ? ` · з/п жителям +${totalRoadCredits}` : '';
  next.log.push(`Заложена ${meta.name}: ${queuedCount} уч. (${meta.buildTurns} ход.)${wageNote}`);
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleBuildCity(state: GameState): CommandResult {
  // Legacy city construction disabled; all construction goes through PropertyAsset actions.
  return { ok: true, state };
}

export function handleTogglePauseCityBuilding(
  state: GameState,
  faction: number,
  action: A<'TOGGLE_PAUSE_CITY_BUILDING'>
): CommandResult {
  const next = clone(state);
  const city = next.cities.find((c) => c.id === action.cityId);
  if (!city || city.owner !== faction) return { ok: false, state, reason: 'Город не принадлежит фракции' };
  const total = city.buildings[action.building] ?? 0;
  if (total <= 0) return { ok: false, state, reason: 'Здание не построено' };
  if (!city.pausedBuildings) city.pausedBuildings = {};
  if (!city.buildingRates) city.buildingRates = {};
  const curPaused = city.pausedBuildings[action.building] ?? 0;
  const nextPaused = Math.max(0, Math.min(total, curPaused + action.delta));
  city.pausedBuildings[action.building] = nextPaused;
  if (nextPaused < total && (city.buildingRates[action.building] ?? 100) <= 0) {
    city.buildingRates[action.building] = 100;
  }
  return { ok: true, state: next };
}

export function handleSetCityBuildingRate(
  state: GameState,
  faction: number,
  action: A<'SET_CITY_BUILDING_RATE'>
): CommandResult {
  const next = clone(state);
  const city = next.cities.find((c) => c.id === action.cityId);
  if (!city || city.owner !== faction) return { ok: false, state, reason: 'Город не принадлежит фракции' };
  const total = city.buildings[action.building] ?? 0;
  if (total <= 0) return { ok: false, state, reason: 'Здание не построено' };
  if (!city.pausedBuildings) city.pausedBuildings = {};
  if (!city.buildingRates) city.buildingRates = {};
  const curPaused = Math.min(total, city.pausedBuildings[action.building] ?? 0);
  if (total === 1) {
    if (curPaused >= 1 && action.delta > 0) {
      city.pausedBuildings[action.building] = 0;
      city.buildingRates[action.building] = 10;
    } else if (curPaused === 0) {
      const curPct = city.buildingRates[action.building] ?? 100;
      const nextPct = Math.max(0, Math.min(100, curPct + action.delta));
      if (nextPct <= 0) {
        city.pausedBuildings[action.building] = 1;
        city.buildingRates[action.building] = 0;
      } else {
        city.buildingRates[action.building] = nextPct;
      }
    }
  } else {
    const curPct = city.buildingRates[action.building] ?? 100;
    const nextPct = Math.max(10, Math.min(100, curPct + action.delta));
    city.buildingRates[action.building] = nextPct;
  }
  return { ok: true, state: next };
}

export function handleCancelDemolishCityBuilding(
  state: GameState,
  faction: number,
  action: A<'CANCEL_DEMOLISH_CITY_BUILDING'>
): CommandResult {
  const next = clone(state);
  const city = next.cities.find((c) => c.id === action.cityId);
  if (!city || city.owner !== faction) return { ok: false, state, reason: 'Город не принадлежит фракции' };
  const pending = city.pendingDemolishes?.[action.building] ?? 0;
  if (pending <= 0) return { ok: false, state, reason: 'Нет запланированного сноса' };
  city.pendingDemolishes![action.building] = pending - 1;
  next.log.push(`${city.name}: снос «${CITY_BUILDING_DEFS[action.building].name}» отменён`);
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleCancelCityProject(
  state: GameState,
  faction: number,
  action: A<'CANCEL_CITY_PROJECT'>
): CommandResult {
  const next = clone(state);
  const city = next.cities.find((c) => c.id === action.cityId);
  if (!city || city.owner !== faction || !city.construction || city.construction.fundedByPrivate) {
    return { ok: false, state, reason: 'Нет городского проекта для отмены' };
  }
  refundProjectWithWages(
    next,
    faction,
    city.construction.cost,
    city.construction.turnsDone,
    city.construction.turnsTotal,
    city.x,
    city.y,
    city.construction.supplyCityId ?? city.id,
    {
      projectId: city.construction.id,
      reservedMaterials: city.construction.reservedMaterials,
      reservedByOwner: city.construction.reservedByOwner,
      ownerKey: city.construction.ownerKey,
    }
  );
  city.construction = null;
  next.log.push(`${city.name}: строительство отменено`);
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}
