import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Building2, ChevronDown, ChevronUp, Compass, Download, RotateCcw, Route, X } from 'lucide-react';
import { ArtisanalAmmoModal } from './components/ArtisanalAmmoModal';
import { BattleReportModal } from './components/BattleReportModal';
import { CombatPreviewTooltip } from './components/CombatPreviewTooltip';
import { EconomyLedgerModal } from './components/EconomyLedgerModal';
import { EconomyLogModal } from './components/EconomyLogModal';
import { HexContextMenu } from './components/HexContextMenu';
import { HexInspector } from './components/HexInspector';
import { HexMapCanvas } from './components/HexMapCanvas';
import { FoundCityPreviewPanel } from './components/FoundCityPreviewPanel';
import { ModelDesignPanel } from './components/ModelDesignPanel';
import { PlanetSetupPanel } from './components/PlanetSetupPanel';
import { ReservesPanel } from './components/ReservesPanel';
import { ResourceStrip } from './components/ResourceStrip';
import {
  DEFAULT_AUTO_INVEST_SHARE_PCT,
  FACTION_COLORS,
  FACTION_NAMES,
  MORALE_CFG,
  PHYSICAL_RESOURCE_KEYS,
  READINESS_CFG,
  ROAD_META,
  STATE_VERSION,
  UNIT_DEFS,
  createDefaultAutoTradeRules,
  createDefaultStateAutoInvestConfig,
  ensureCityMarketPrices,
  getStockpilePhysicalValue,
} from './game/constants';
import {
  PRIVATE_OWNER_ORDER,
  addWarehouseQty,
  cloneWarehouse,
  makeEmptyWarehouse,
  splitStockUnits,
  toStockUnits,
} from './game/warehouse';
import { ensureCityClasses, toCents } from './game/money';
import { normalizeAiDecisionRecords } from './game/ai/journal';
import { normalizeCityIdCounter, normalizeNextFoundCityProjectId } from './game/cityInit';
import { computeCombatPreview, computeDetection } from './game/combat';
import { createStarterModelsForFaction, getUnitModel, roundToStep } from './game/design';
import {
  computeAdvisor,
  computeFactionEconomy,
  createEmptyPrivateStockpile,
  createStarterStockpile,
  getAutoTradeRules,
  getPrivateStockpile,
  isAutoProcureEnabled,
  isAutoProcureEnergyEnabled,
  isAutoProcureLogisticsEnabled,
} from './game/economy';
import { findRoadPath, getNeighbors, getRoadEdgeTier, hexKey, setRoadEdgeTier } from './game/hexMath';
import {
  computeFactionLogistics,
  ensureCityStocks,
  reclaimTerritory,
  syncFactionStockpilesFromCities,
} from './game/logistics';
import {
  computeUnitMoveArrow,
  computeUnitQueueArrow,
  findUnitPathFrom,
  type UnitMoveArrow,
} from './game/movement';
import { computeResourceFlowBreakdowns, getTreasuryPropertyFlowForecast } from './game/propertyEconomy';
import { getCurrentSeasonTemperature } from './game/planet/modifiers';
import { evaluateFoundCity } from './game/foundCityEvaluation';
import { ensureLootRegionsAndGangs, ensureRaiderModels } from './game/raiders';
import { isTilePassable } from './game/terrainModel';
import {
  computeUnitReach,
  computeUnitTargets,
  computeVisibility,
  createInitialSetupState,
  createSetupState,
  gameReducer,
  syncHqInvariants,
} from './game/reducer';
import type {
  BuildMaterial,
  CargoShipment,
  City,
  GameAction,
  GameState,
  HexConstructionProject,
  MapLayerMode,
  OwnerKey,
  PendingPropertyAssetOrder,
  ReservedMaterialsByOwner,
  RoadTier,
  SocialClassKey,
  Unit,
  UnitModel,
  PhysicalResourceKey,
} from './game/types';

const SAVE_KEY = 'shadow_colony_save_v10';

function getLegacyLivePrivateKeys(city: City): SocialClassKey[] {
  if (!city.classes) return ['workers'];
  const live = PRIVATE_OWNER_ORDER.filter((k) => {
    const cls = city.classes?.[k];
    if (!cls) return false;
    return (cls.pop ?? 0) > 0 || (cls.walletCents ?? 0) > 0 || (cls.investPoolCents ?? 0) > 0;
  });
  return live.length > 0 ? live : ['workers'];
}

function getLegacyOwnerKey(city: City | undefined, sector: 'public' | 'private' | undefined, preferElites = true): OwnerKey {
  if (sector === 'public' && city && city.owner >= 0) return 'state';
  const keys = city ? getLegacyLivePrivateKeys(city) : (['workers'] as OwnerKey[]);
  if (preferElites && keys.includes('elites')) return 'elites';
  return keys[keys.length - 1] ?? 'workers';
}

function addLegacyDisplayStock(
  city: City,
  resource: PhysicalResourceKey,
  displayQty: number,
  preferElites: boolean
): void {
  const units = toStockUnits(Math.max(0, displayQty));
  if (units <= 0) return;
  if (city.owner >= 0) {
    addWarehouseQty(city, resource, 'state', units);
    return;
  }
  const keys = getLegacyLivePrivateKeys(city);
  if (keys.includes('elites')) {
    addWarehouseQty(city, resource, 'elites', units);
    return;
  }
  const weights: Partial<Record<OwnerKey, number>> = {};
  for (const k of keys) {
    const cls = city.classes?.[k];
    weights[k] = Math.max(1, Math.round(cls?.pop ?? 1));
  }
  const split = splitStockUnits(units, weights, keys, keys);
  for (const k of keys) {
    const q = split[k] ?? 0;
    if (q > 0) addWarehouseQty(city, resource, k, q);
  }
  void preferElites;
}

function migrateCityStocks(rawCity: City): City {
  const legacyPublic = rawCity.publicStock;
  const legacyPrivate = rawCity.privateStock;
  const hasWarehouse = Boolean(rawCity.warehouse && typeof rawCity.warehouse === 'object');
  const city: City = { ...rawCity };
  delete city.publicStock;
  delete city.privateStock;
  ensureCityClasses(city);
  if (hasWarehouse) {
    city.warehouse = cloneWarehouse(rawCity.warehouse);
    return city;
  }
  city.warehouse = makeEmptyWarehouse();
  if (legacyPublic) {
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      const qty = getStockpilePhysicalValue(legacyPublic, r);
      if (qty > 0) addLegacyDisplayStock(city, r, qty, true);
    }
  }
  if (legacyPrivate) {
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      const qty = getStockpilePhysicalValue(legacyPrivate, r);
      if (qty > 0) {
        if (city.owner >= 0) {
          addLegacyDisplayStock(city, r, qty, true);
        } else {
          const units = toStockUnits(qty);
          const keys = getLegacyLivePrivateKeys(city);
          if (keys.includes('elites')) {
            addWarehouseQty(city, r, 'elites', units);
          } else {
            const weights: Partial<Record<OwnerKey, number>> = {};
            for (const k of keys) {
              const cls = city.classes?.[k];
              weights[k] = Math.max(1, Math.round(cls?.pop ?? 1));
            }
            const split = splitStockUnits(units, weights, keys, keys);
            for (const k of keys) {
              const q = split[k] ?? 0;
              if (q > 0) addWarehouseQty(city, r, k, q);
            }
          }
        }
      }
    }
  }
  return city;
}

function migrateProjectKeyed<T extends {
  reservedMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  reservedByOwner?: ReservedMaterialsByOwner;
  ownerKey?: OwnerKey;
  fundedByPool?: boolean;
  ownership?: 'public' | 'private';
  fundedByPrivate?: boolean;
}>(proj: T, fallbackCity: City | undefined): T {
  const isPrivate = Boolean(proj.fundedByPool || proj.fundedByPrivate || proj.ownership === 'private');
  const ownerKey: OwnerKey = proj.ownerKey ?? (isPrivate ? getLegacyOwnerKey(fallbackCity, 'private', true) : 'state');
  if (proj.reservedByOwner && Object.keys(proj.reservedByOwner).length > 0) {
    return { ...proj, ownerKey };
  }
  const reservedByOwner: ReservedMaterialsByOwner = {};
  for (const [r, qty] of Object.entries(proj.reservedMaterials ?? {}) as Array<[PhysicalResourceKey, number]>) {
    if ((qty ?? 0) > 0.001) reservedByOwner[r] = { [ownerKey]: qty };
  }
  return { ...proj, ownerKey, reservedByOwner };
}

export function normalizeGameState(parsed: GameState): GameState {
  // Single-player architecture: legacy saves with AI/multi-player configs clamp to one faction.
  const count = 1;
  const normalizedPlayers = [
    {
      id: 'local-p1',
      name: parsed.players?.[0]?.name ?? `Вы (${FACTION_NAMES[0]})`,
      isAI: false,
      color: FACTION_COLORS[0],
    },
  ];
  const starterStock = createStarterStockpile();
  const emptyPriv = createEmptyPrivateStockpile();

  const stockpiles = Array.from({ length: count }, (_, i) => {
    const existing = parsed.stockpiles?.[i];
    if (!existing) return createStarterStockpile();
    return {
      raw: { ...starterStock.raw, ...existing.raw },
      derived: {
        ...starterStock.derived,
        ...existing.derived,
        ammo: existing.derived?.ammo ?? 80,
      },
    };
  });

  const privateStockpiles = Array.from({ length: count }, (_, i) => {
    const existing = parsed.privateStockpiles?.[i];
    if (!existing) return createEmptyPrivateStockpile();
    return {
      raw: { ...emptyPriv.raw, ...existing.raw },
      derived: { ...emptyPriv.derived, ...existing.derived },
    };
  });
  const autoProcurePrivate = Array.from({ length: count }, (_, i) =>
    parsed.autoProcurePrivate?.[i] ?? true
  );
  const autoProcureEnergy = Array.from({ length: count }, (_, i) =>
    parsed.autoProcureEnergy?.[i] ?? true
  );
  const autoProcureLogistics = Array.from({ length: count }, (_, i) =>
    parsed.autoProcureLogistics?.[i] ?? true
  );
  const autoTradeRules = Array.from({ length: count }, (_, i) =>
    parsed.autoTradeRules?.[i] ?? createDefaultAutoTradeRules(parsed.players?.[i]?.isAI)
  );
  const tiles = Array.isArray(parsed.tiles)
    ? parsed.tiles.map((t) => {
        if (!t.ruins) return t;
        const raw = t.ruins as unknown as Record<string, number | undefined>;
        if (raw.steel !== undefined && raw.fuel !== undefined && raw.water !== undefined) {
          return t;
        }
        const credits = raw.credits ?? 0;
        const steel = raw.steel ?? raw.iron ?? 0;
        const fuel = raw.fuel ?? raw.oil ?? 0;
        const rare = raw.rare !== undefined ? Number((raw.rare * 0.5).toFixed(1)) : 0;
        const water = raw.water ?? Math.round((credits + steel + fuel) * 0.028);
        const food = raw.food ?? Math.round((credits + steel + fuel) * 0.028);
        const hitech = raw.hitech ?? Math.round((credits + steel + fuel) * 0.022);
        return {
          ...t,
          ruins: {
            credits,
            steel,
            fuel,
            rare,
            water,
            food,
            hitech,
            maxTotal: Math.max(
              raw.maxTotal ?? 0,
              Math.round(credits + steel + fuel + rare + water + food + hitech)
            ),
          },
        };
      })
    : parsed.tiles;

  let models: UnitModel[] = Array.isArray(parsed.models) ? [...parsed.models] : [];
  let nextModelId = parsed.nextModelId ?? 1;
  models = models.filter((m) => m.chassis in UNIT_DEFS);
  if (models.length === 0) {
    for (let f = 0; f < count; f++) {
      const starter = createStarterModelsForFaction(f, nextModelId, parsed.planet);
      models.push(...starter.models);
      nextModelId = starter.nextModelId;
    }
  }

  const validModelIds = new Set(models.map((m) => m.id));
  const migratedUnits: Unit[] = Array.isArray(parsed.units)
    ? parsed.units
        .filter((u) => u.type in UNIT_DEFS)
        .map((u) => {
        const model =
          (u.modelId ? models.find((m) => m.id === u.modelId) : undefined) ??
          models.find((m) => m.faction === u.owner && m.chassis === u.type) ??
          models[0];
        const size =
          u.size ??
          roundToStep(
            ((u.hp ?? 10) / 10) * model.fullSize,
            model.step,
            model.step,
            model.fullSize
          );
        const cap = Number((model.supplyCapacity * (size / Math.max(1, model.fullSize))).toFixed(2));
        return {
          ...u,
          modelId: u.modelId ?? model.id,
          size,
          morale: u.morale ?? MORALE_CFG.start,
          readiness: u.readiness ?? READINESS_CFG.start,
          experience: u.experience ?? 0,
          entrenchment: u.entrenchment ?? 0,
          fuel: u.fuel ?? cap,
          ammo: u.ammo ?? cap,
          food: u.food ?? cap,
          breakthrough: u.breakthrough ?? 0,
          suppression: u.suppression ?? 0,
          recentLossFrac: u.recentLossFrac ?? 0,
          carriedBy: u.carriedBy ?? null,
          cargoUnitId: u.cargoUnitId ?? null,
          isHq: u.isHq ?? false,
          hqId: u.hqId ?? null,
          attachedIds: Array.isArray(u.attachedIds) ? u.attachedIds : [],
        };
      })
    : [];

  // Ensure each surviving faction has at least one HQ if migrating from v11
  for (let f = 0; f < count; f++) {
    const fUnits = migratedUnits.filter((u) => u.owner === f && u.carriedBy === null);
    if (fUnits.length > 0 && !fUnits.some((u) => u.isHq)) {
      const candidate = fUnits.find((u) => u.type === 'inf') ?? fUnits[0];
      candidate.isHq = true;
    }
  }

  const villages = Array.isArray(parsed.villages)
    ? parsed.villages.map((v) => {
        if ((parsed.version ?? 0) < 14) {
          const pop = Math.max(5000, Math.min(75000, Math.round(v.pop * 5)));
          const maxPop = Math.min(75000, Math.max(pop, Math.round((v.maxPop ?? v.pop) * 5)));
          return { ...v, pop, maxPop };
        }
        return v;
      })
    : [];

  const citiesHadNoStoredStock = !(parsed.cities ?? []).some(
    (c) => c && (c.publicStock || c.privateStock || c.warehouse)
  );
  let legacyCitiesMigrated = 0;
  let legacyStockUnitsMigrated = 0;
  for (const c of parsed.cities ?? []) {
    if (!c || c.warehouse || (!c.publicStock && !c.privateStock)) continue;
    legacyCitiesMigrated++;
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      if (c.publicStock) legacyStockUnitsMigrated += toStockUnits(getStockpilePhysicalValue(c.publicStock, r));
      if (c.privateStock) legacyStockUnitsMigrated += toStockUnits(getStockpilePhysicalValue(c.privateStock, r));
    }
  }
  const legacyShipmentsMigrated = (parsed.cargoShipments ?? []).filter(
    (s) => !s.sourceOwnerKey || !s.targetOwnerKey
  ).length;
  const legacyOrdersMigrated = (parsed.pendingAssetOrders ?? []).filter((o) => !o.ownerKey).length;

  const cities = Array.isArray(parsed.cities)
    ? parsed.cities.map((c) => {
        const nextCity = migrateCityStocks(c);
        nextCity.buildings = {
          ...nextCity.buildings,
          warehouse: nextCity.buildings?.warehouse ?? 0,
        };
        ensureCityStocks(nextCity);
        ensureCityMarketPrices(nextCity);
        if (nextCity.construction) {
          nextCity.construction = migrateProjectKeyed(nextCity.construction, nextCity);
        }
        if (nextCity.bootstrapSupport) {
          const bs = nextCity.bootstrapSupport;
          const turnsLeft = Number.isFinite(bs.turnsLeft) ? Math.floor(bs.turnsLeft) : 0;
          const allowance = Number.isFinite(bs.allowanceCentsPerTurn)
            ? Math.max(0, Math.trunc(bs.allowanceCentsPerTurn))
            : 0;
          if (turnsLeft <= 0) {
            if (bs.prevEssentialSupplyEnabled !== undefined) {
              nextCity.policy.stateEssentialSupplyEnabled = Boolean(bs.prevEssentialSupplyEnabled);
            }
            if (bs.prevEssentialSupplySharePct !== undefined) {
              nextCity.policy.stateEssentialSupplySharePct = Math.max(
                0,
                Math.min(100, Number(bs.prevEssentialSupplySharePct) || 0)
              );
            }
            delete nextCity.bootstrapSupport;
          } else {
            nextCity.bootstrapSupport = {
              turnsLeft,
              allowanceCentsPerTurn: allowance,
              ...(bs.prevEssentialSupplyEnabled !== undefined
                ? { prevEssentialSupplyEnabled: Boolean(bs.prevEssentialSupplyEnabled) }
                : {}),
              ...(bs.prevEssentialSupplySharePct !== undefined
                ? {
                    prevEssentialSupplySharePct: Math.max(
                      0,
                      Math.min(100, Number(bs.prevEssentialSupplySharePct) || 0)
                    ),
                  }
                : {}),
            };
          }
        }
        return nextCity;
      })
    : parsed.cities;

  const migrateTileProjects = (tileList: typeof tiles): typeof tiles => {
    if (!Array.isArray(tileList)) return tileList;
    return tileList.map((tile) => {
      const regionCity =
        cities?.find((c) => c.id === tile.regionCityId) ??
        cities?.find((c) => c.owner === tile.owner);
      const buildingProjects = Array.isArray(tile.buildingProjects)
        ? tile.buildingProjects.map((p) => migrateProjectKeyed(p, regionCity))
        : tile.buildingProjects;
      const roadProject = tile.roadProject
        ? migrateProjectKeyed(tile.roadProject, regionCity)
        : tile.roadProject;
      const changed =
        buildingProjects.some((p, i) => p !== tile.buildingProjects[i]) ||
        roadProject !== tile.roadProject;
      return changed ? { ...tile, buildingProjects, roadProject } : tile;
    });
  };

  const migrateShipments = (shipments: CargoShipment[]): CargoShipment[] => {
    return shipments.map((s) => {
      const sourceCity = cities?.find((c) => c.id === s.sourceCityId);
      const targetCity = cities?.find((c) => c.id === s.targetCityId);
      const srcSector = s.sourceSector ?? s.sector;
      const sourceOwnerKey =
        s.sourceOwnerKey ?? getLegacyOwnerKey(sourceCity, srcSector, true);
      const targetOwnerKey =
        s.targetOwnerKey ?? getLegacyOwnerKey(targetCity ?? sourceCity, s.sector, true);
      const payerOwnerKey = s.payerOwnerKey ?? targetOwnerKey;
      return {
        ...s,
        sourceOwnerKey,
        targetOwnerKey,
        payerOwnerKey,
      };
    });
  };

  const migrateOrders = (orders: PendingPropertyAssetOrder[]): PendingPropertyAssetOrder[] => {
    return orders.map((order) => {
      const city = cities?.find((c) => c.id === order.cityId);
      const ownerKey =
        order.ownerKey ??
        (order.owner === 'state' && city && city.owner < 0
          ? getLegacyOwnerKey(city, 'private', true)
          : order.owner ?? getLegacyOwnerKey(city, 'public', true));
      const deliveredByOwner =
        order.deliveredByOwner && Object.keys(order.deliveredByOwner).length > 0
          ? order.deliveredByOwner
          : order.deliveredSteel > 0
            ? { [ownerKey]: order.deliveredSteel }
            : order.deliveredByOwner;
      return { ...order, ownerKey, deliveredByOwner };
    });
  };

  // Migrate legacy saves that did not store explicit roadEdges
  let roadEdges: Record<string, RoadTier> = parsed.roadEdges ? { ...parsed.roadEdges } : {};
  if (!parsed.roadEdges && Array.isArray(tiles) && parsed.width > 0 && parsed.height > 0) {
    for (const t of tiles) {
      if (t.road <= 0) continue;
      for (const [nx, ny] of getNeighbors(t.x, t.y, parsed.width, parsed.height)) {
        const nt = tiles[ny * parsed.width + nx];
        if (nt && nt.road > 0) {
          setRoadEdgeTier(roadEdges, t.x, t.y, nx, ny, Math.min(t.road, nt.road) as RoadTier);
        }
      }
    }
  }

  const normalized: GameState = {
    ...parsed,
    version: STATE_VERSION,
    players: normalizedPlayers,
    treasuryCents: Array.isArray(parsed.treasuryCents)
      ? parsed.treasuryCents.slice(0, 1)
      : [toCents(createStarterStockpile().derived.credits)],
    tiles: migrateTileProjects(tiles).map((t) =>
      t && t.owner > 0 ? { ...t, owner: -1 } : t
    ),
    roadEdges,
    cities: (cities ?? []).map((c) => (c && c.owner > 0 ? { ...c, owner: -1 } : c)),
    villages,
    models: models.filter((m) => m.faction === 0),
    nextModelId,
    units: migratedUnits.filter((u) => u.owner === 0),
    nextOrderId: parsed.nextOrderId ?? 1,
    returnQueue: Array.isArray(parsed.returnQueue)
      ? parsed.returnQueue.filter((r) => r.faction === 0)
      : [],
    reserves: Array.isArray(parsed.reserves)
      ? parsed.reserves.filter((r) => validModelIds.has(r.modelId) && r.faction === 0)
      : [],
    trainingQueue: Array.isArray(parsed.trainingQueue)
      ? parsed.trainingQueue.filter((o) => validModelIds.has(o.modelId) && o.faction === 0)
      : [],
    lastBattleReport: parsed.lastBattleReport ?? null,
    nextReportId: parsed.nextReportId ?? 1,
    stockpiles,
    privateStockpiles,
    cargoShipments: Array.isArray(parsed.cargoShipments) ? migrateShipments(parsed.cargoShipments) : [],
    pendingAssetOrders: Array.isArray(parsed.pendingAssetOrders) ? migrateOrders(parsed.pendingAssetOrders) : parsed.pendingAssetOrders,
    assetConstructions: Array.isArray(parsed.assetConstructions)
      ? parsed.assetConstructions.map((c) => ({
          ...c,
          inTransitSteelUnits: c.inTransitSteelUnits ?? 0,
          bufferedSteelUnits: c.bufferedSteelUnits ?? 0,
          consumedSteelUnits: c.consumedSteelUnits ?? 0,
          consumedHitechUnits: c.consumedHitechUnits ?? 0,
          paidCreditsCents: c.paidCreditsCents ?? 0,
          paidMaterialCents: c.paidMaterialCents ?? 0,
          progressBps: c.progressBps ?? 0,
          stalledTurns: c.stalledTurns ?? 0,
          downPaymentDone: Boolean(c.downPaymentDone),
          waitReason: c.waitReason ?? null,
          status: c.status ?? 'active',
        }))
      : [],
    nextAssetConstructionId: parsed.nextAssetConstructionId ?? 1,
    nextShipmentId: parsed.nextShipmentId ?? 1,
    autoProcurePrivate,
    autoProcureEnergy,
    autoProcureLogistics,
    autoTradeRules,
    stateAutoInvest: Array.from({ length: count }, (_, i) => {
      const c = Array.isArray(parsed.stateAutoInvest) ? parsed.stateAutoInvest[i] : undefined;
      if (!c) return createDefaultStateAutoInvestConfig(parsed.players?.[i]?.isAI);
      return {
        enabled: Boolean(c.enabled),
        treasurySharePct: Math.max(
          0,
          Math.min(
            100,
            Number.isFinite(c.treasurySharePct)
              ? Math.round(c.treasurySharePct)
              : DEFAULT_AUTO_INVEST_SHARE_PCT
          )
        ),
        lastRunTurn: Number.isFinite(c.lastRunTurn) ? c.lastRunTurn : undefined,
      };
    }),
    foundCityProjects: Array.isArray(parsed.foundCityProjects)
      ? parsed.foundCityProjects
          .filter(
            (p) =>
              p &&
              typeof p.id === 'string' &&
              Number.isFinite(p.x) &&
              Number.isFinite(p.y) &&
              Number.isFinite(p.faction) &&
              typeof p.entryId === 'string'
          )
          .map((p) => ({
            ...p,
            turnsDone: Math.max(0, Math.floor(Number(p.turnsDone) || 0)),
            turnsTotal: Math.max(1, Math.floor(Number(p.turnsTotal) || 1)),
            popRequired: Math.max(0, Math.floor(Number(p.popRequired) || 0)),
            popSources: Array.isArray(p.popSources) ? p.popSources : [],
            cost: p.cost ?? {},
            ...(p.roadCost ? { roadCost: p.roadCost } : {}),
            ...(Array.isArray(p.roadEdges)
              ? {
                  roadEdges: p.roadEdges.filter(
                    (e: unknown): e is { a: [number, number]; b: [number, number] } =>
                      Boolean(
                        e &&
                          Array.isArray((e as { a?: unknown }).a) &&
                          Array.isArray((e as { b?: unknown }).b) &&
                          ((e as { a: unknown[] }).a).length === 2 &&
                          ((e as { b: unknown[] }).b).length === 2
                      )
                  ),
                }
              : {}),
            supplyCost: p.supplyCost ?? {},
            requiredMaterials: p.requiredMaterials ?? {},
            reservedMaterials: p.reservedMaterials ?? {},
            reservedByOwner: p.reservedByOwner ?? {},
            reservedSupplies: p.reservedSupplies ?? {},
            supplyReservedByOwner: p.supplyReservedByOwner ?? {},
            procurementCredits: Number(p.procurementCredits) || 0,
            supplyProcurementCredits: Number(p.supplyProcurementCredits) || 0,
            supplyCityId:
              typeof p.supplyCityId === 'string'
                ? p.supplyCityId
                : typeof p.anchorCityId === 'string'
                  ? p.anchorCityId
                  : '',
            anchorCityId: typeof p.anchorCityId === 'string' ? p.anchorCityId : '',
          }))
      : [],
    nextCityId: Number.isInteger(parsed.nextCityId) ? parsed.nextCityId : undefined,
    nextFoundCityProjectId: Number.isInteger(parsed.nextFoundCityProjectId)
      ? parsed.nextFoundCityProjectId
      : undefined,
    config: (() => {
      const config = {
        ...parsed.config,
        players: 1,
        debugLogEnabled: Boolean(parsed.config?.debugLogEnabled),
        noEnemies: Boolean(parsed.config?.noEnemies),
        noNeutrals: Boolean(parsed.config?.noNeutrals),
      } as GameState['config'];
      if (
        config.aiDifficulty !== undefined &&
        config.aiDifficulty !== 'relaxed' &&
        config.aiDifficulty !== 'standard' &&
        config.aiDifficulty !== 'hard'
      ) {
        delete config.aiDifficulty;
      }
      return config;
    })(),
    debugLog: parsed.debugLog
      ? {
          turnEntries: Array.isArray(parsed.debugLog.turnEntries)
            ? parsed.debugLog.turnEntries
            : [],
          actionEvents: Array.isArray(parsed.debugLog.actionEvents)
            ? parsed.debugLog.actionEvents
            : [],
          ...(Array.isArray(parsed.debugLog.aiDecisions)
            ? { aiDecisions: normalizeAiDecisionRecords(parsed.debugLog.aiDecisions) }
            : {}),
          nextEntryId: parsed.debugLog.nextEntryId ?? 1,
          nextEventId: parsed.debugLog.nextEventId ?? 1,
          droppedTurns: parsed.debugLog.droppedTurns ?? 0,
          droppedEvents: parsed.debugLog.droppedEvents ?? 0,
        }
      : undefined,
    ...(Array.isArray(parsed.aiDecisionJournal) || Array.isArray(parsed.debugLog?.aiDecisions)
      ? {
          aiDecisionJournal: normalizeAiDecisionRecords(
            parsed.aiDecisionJournal ?? parsed.debugLog?.aiDecisions
          ),
        }
      : {}),
  };

  // Older saves without any per-city stocks stored faction stockpiles separately: migrate once.
  if (citiesHadNoStoredStock) {
    for (let f = 0; f < count; f++) {
      const fCities = normalized.cities.filter((c) => c.owner === f);
      if (fCities.length === 0) continue;
      const capCity = fCities.find((c) => c.isCapital) ?? fCities[0];
      const pubSum = stockpiles[f];
      const privSum = privateStockpiles[f];
      if (pubSum) {
        for (const r of PHYSICAL_RESOURCE_KEYS) {
          const qty = getStockpilePhysicalValue(pubSum, r);
          if (qty > 0) addWarehouseQty(capCity, r, 'state', toStockUnits(qty));
        }
      }
      if (privSum) {
        for (const r of PHYSICAL_RESOURCE_KEYS) {
          const qty = getStockpilePhysicalValue(privSum, r);
          if (qty > 0) {
            const units = toStockUnits(qty);
            const keys = getLegacyLivePrivateKeys(capCity);
            if (keys.includes('elites')) {
              addWarehouseQty(capCity, r, 'elites', units);
            } else {
              const weights: Partial<Record<OwnerKey, number>> = {};
              for (const k of keys) {
                const cls = capCity.classes?.[k];
                weights[k] = Math.max(1, Math.round(cls?.pop ?? 1));
              }
              const split = splitStockUnits(units, weights, keys, keys);
              for (const k of keys) {
                const q = split[k] ?? 0;
                if (q > 0) addWarehouseQty(capCity, r, k, q);
              }
            }
          }
        }
      }
    }
  }
  if (legacyCitiesMigrated > 0 || legacyShipmentsMigrated > 0 || legacyOrdersMigrated > 0) {
    normalized.log = [
      ...(normalized.log ?? []),
      `Миграция склада: города=${legacyCitiesMigrated}, единиц=${legacyStockUnitsMigrated}, грузы=${legacyShipmentsMigrated}, заказы=${legacyOrdersMigrated}`,
    ].slice(-10);
  }
  normalizeCityIdCounter(normalized);
  normalizeNextFoundCityProjectId(normalized);
  syncFactionStockpilesFromCities(normalized);
  ensureRaiderModels(normalized);
  ensureLootRegionsAndGangs(normalized);
  syncHqInvariants(normalized);
  reclaimTerritory(normalized);
  return normalized;
}

function loadSavedState(): GameState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameState;
    if (
      parsed &&
      parsed.version === STATE_VERSION &&
      parsed.phase === 'play' &&
      Array.isArray(parsed.assets) &&
      Array.isArray(parsed.treasuryCents)
    ) {
      return normalizeGameState(parsed);
    }
  } catch {
    // ignore corrupt save
  }
  return null;
}

export default function App() {
  const [state, setState] = useState<GameState>(() => createInitialSetupState());
  const [hasSavedGame, setHasSavedGame] = useState<boolean>(() => Boolean(loadSavedState()));
  const [layer, setLayer] = useState<MapLayerMode>('terrain');
  const [godMode, setGodMode] = useState(false);
  const [selectedHex, setSelectedHex] = useState<[number, number] | null>(null);
  const [selectedUnitIds, setSelectedUnitIds] = useState<number[]>([]);
  const [economyOpen, setEconomyOpen] = useState(false);
  const [economyLogOpen, setEconomyLogOpen] = useState(false);
  const [reservesOpen, setReservesOpen] = useState(false);
  const [designOpen, setDesignOpen] = useState(false);
  const [artisanalAmmoOpen, setArtisanalAmmoOpen] = useState(false);
  const [battleReportOpen, setBattleReportOpen] = useState(false);
  const lastSeenReportIdRef = useRef<number | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  // RMB context menu & continuous road-dragging state
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const [roadTool, setRoadTool] = useState<{
    tier: RoadTier;
    anchor: [number, number];
    material?: BuildMaterial;
  } | null>(null);
  const [foundCityMode, setFoundCityMode] = useState<{
    active: boolean;
    entryId?: string;
  } | null>(null);
  const [foundCityPreview, setFoundCityPreview] = useState<{
    x: number;
    y: number;
    entryId: string;
  } | null>(null);
  const [foundCityError, setFoundCityError] = useState<string | null>(null);
  const [hoveredHex, setHoveredHex] = useState<[number, number] | null>(null);
  const handleHexHover = useCallback((hex: [number, number] | null) => {
    setHoveredHex((prev) => {
      if (prev === hex) return prev;
      if (prev && hex && prev[0] === hex[0] && prev[1] === hex[1]) return prev;
      return hex;
    });
  }, []);
  const [advisorOpen, setAdvisorOpen] = useState(true);
  const [focusHex, setFocusHex] = useState<{ x: number; y: number; seq: number } | null>(null);

  useEffect(() => {
    const rep = state.lastBattleReport;
    if (rep && rep.id !== lastSeenReportIdRef.current) {
      lastSeenReportIdRef.current = rep.id;
      const isPlayerTurnOrViewer =
        rep.attackerOwner === (godMode ? state.currentFaction : state.players.findIndex((p) => !p.isAI)) ||
        rep.defenderOwner === (godMode ? state.currentFaction : state.players.findIndex((p) => !p.isAI));
      if (isPlayerTurnOrViewer) {
        setBattleReportOpen(true);
      }
    }
  }, [state.lastBattleReport, godMode, state.currentFaction, state.players]);

  useEffect(() => {
    if (state.phase === 'play') {
      try {
        localStorage.setItem(SAVE_KEY, JSON.stringify(state));
        setHasSavedGame(true);
      } catch {
        // ignore storage quota errors
      }
    }
  }, [state]);

  useEffect(() => {
    setSelectedUnitIds((prev) => {
      if (prev.length === 0) return prev;
      const aliveIds = new Set(
        state.units.filter((u) => u.carriedBy === null).map((u) => u.id)
      );
      const filtered = prev.filter((id) => aliveIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [state.units]);

  const [shiftHeld, setShiftHeld] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftHeld(true);
      if (e.key === 'Escape') {
        const hadOverlay = Boolean(
          roadTool ||
            foundCityMode ||
            foundCityPreview ||
            contextMenu ||
            economyOpen ||
            economyLogOpen ||
            reservesOpen ||
            designOpen ||
            artisanalAmmoOpen ||
            battleReportOpen
        );
        setRoadTool(null);
        setFoundCityMode(null);
        setFoundCityPreview(null);
        setFoundCityError(null);
        setContextMenu(null);
        setEconomyOpen(false);
        setEconomyLogOpen(false);
        setReservesOpen(false);
        setDesignOpen(false);
        setArtisanalAmmoOpen(false);
        setBattleReportOpen(false);
        if (!hadOverlay) setSelectedUnitIds([]);
        return;
      }
      if ((e.code === 'Space' || e.key === ' ') && !e.repeat) {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
        ) {
          return;
        }
        if (
          state.phase === 'play' &&
          state.winner === null &&
          !economyOpen &&
          !economyLogOpen &&
          !reservesOpen &&
          !designOpen &&
          !artisanalAmmoOpen &&
          !battleReportOpen
        ) {
          e.preventDefault();
          dispatch({ type: 'END_TURN' });
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftHeld(false);
    };
    const onBlur = () => setShiftHeld(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [state.phase, state.winner, roadTool, foundCityMode, foundCityPreview, contextMenu, economyOpen, economyLogOpen, reservesOpen, designOpen, artisanalAmmoOpen, battleReportOpen, godMode]);

  const dispatch = (action: GameAction) => {
    if (action.type === 'END_TURN' || action.type === 'START_GAME' || action.type === 'RESET_TO_SETUP') {
      setSelectedUnitIds([]);
      setRoadTool(null);
      setContextMenu(null);
      if (action.type !== 'END_TURN') setSelectedHex(null);
    }
    setState((prev) => gameReducer(prev, action, godMode));
  };

  const viewerFaction = useMemo(() => {
    if (state.phase === 'setup') return 0;
    if (godMode) return state.currentFaction;
    const idx = state.players.findIndex((p) => !p.isAI);
    return idx >= 0 ? idx : state.currentFaction;
  }, [state.phase, state.currentFaction, state.players, godMode]);

  const canAct =
    state.phase === 'play' &&
    state.winner === null &&
    (godMode || !state.players[state.currentFaction]?.isAI);

  const visible = useMemo(
    () => computeVisibility(state, viewerFaction),
    [state, viewerFaction]
  );

  const logistics = useMemo(
    () => computeFactionLogistics(state, viewerFaction),
    [state, viewerFaction]
  );

  const economyBase = useMemo(
    () => computeFactionEconomy(state, viewerFaction, logistics),
    [state, viewerFaction, logistics]
  );

  // Treasury forecast simulates the next turn on an isolated clone using exact
  // integer-cent PropertyAsset transfers so it matches actual upcoming flows.
  const treasuryForecast = useMemo(
    () => getTreasuryPropertyFlowForecast(state, viewerFaction, logistics),
    [state, viewerFaction, logistics]
  );

  const economy = useMemo(() => ({
    ...economyBase,
    derivedProduced: { ...economyBase.derivedProduced, credits: treasuryForecast.produced },
    derivedConsumed: { ...economyBase.derivedConsumed, credits: treasuryForecast.consumed },
    derivedNet: { ...economyBase.derivedNet, credits: treasuryForecast.net },
    derivedSources: { ...economyBase.derivedSources, credits: treasuryForecast.sources },
    derivedSinks: { ...economyBase.derivedSinks, credits: treasuryForecast.sinks },
  }), [economyBase, treasuryForecast]);

  const resourceMarketFlows = useMemo(() => {
    const flows: Partial<Record<PhysicalResourceKey, {
      publicProd: number;
      publicCons: number;
      privateProd: number;
      privateCons: number;
    }>> = {};
    for (const city of state.cities) {
      if (city.owner !== viewerFaction) continue;
      for (const key of PHYSICAL_RESOURCE_KEYS) {
        const stat = city.marketStats?.[key];
        const flow = flows[key] ?? (flows[key] = {
          publicProd: 0, publicCons: 0, privateProd: 0, privateCons: 0,
        });
        flow.publicProd += stat?.publicProd ?? 0;
        flow.publicCons += stat?.publicCons ?? 0;
        flow.privateProd += stat?.privateProd ?? 0;
        flow.privateCons += stat?.privateCons ?? 0;
      }
    }
    return flows;
  }, [state.cities, viewerFaction]);

  const resourceFlowBreakdowns = useMemo(
    () => computeResourceFlowBreakdowns(state, viewerFaction, logistics),
    [state, viewerFaction, logistics]
  );

  const advisorNotes = useMemo(
    () => (state.phase === 'play' ? computeAdvisor(state, viewerFaction, economy) : []),
    [state, viewerFaction, economy]
  );

  const detectionMap = useMemo(
    () => computeDetection(state, viewerFaction),
    [state, viewerFaction]
  );

  const selectedUnits = useMemo(() => {
    if (selectedUnitIds.length === 0) return [];
    const idSet = new Set(selectedUnitIds);
    return state.units.filter((u) => idSet.has(u.id) && u.carriedBy === null);
  }, [state.units, selectedUnitIds]);

  const selectedOwnUnits = useMemo(
    () => selectedUnits.filter((u) => u.owner === state.currentFaction),
    [selectedUnits, state.currentFaction]
  );

  const reachable = useMemo(() => {
    if (!canAct || selectedOwnUnits.length === 0) return null;
    const moving = selectedOwnUnits.filter((u) => u.mv > 0);
    if (moving.length === 0) return null;
    if (moving.length === 1) return computeUnitReach(state, moving[0], detectionMap);

    const combined = new Map<string, number>();
    for (const u of moving) {
      const r = computeUnitReach(state, u, detectionMap);
      for (const [k, rem] of r.entries()) {
        const prev = combined.get(k);
        if (prev === undefined || rem > prev) combined.set(k, rem);
      }
    }
    return combined;
  }, [state, selectedOwnUnits, canAct, detectionMap]);

  const targets = useMemo(() => {
    if (!canAct || selectedOwnUnits.length === 0) return null;
    if (selectedOwnUnits.length === 1) {
      return computeUnitTargets(state, selectedOwnUnits[0], visible, detectionMap);
    }
    const combined = new Set<number>();
    for (const u of selectedOwnUnits) {
      const t = computeUnitTargets(state, u, visible, detectionMap);
      for (const id of t) combined.add(id);
    }
    return combined;
  }, [state, selectedOwnUnits, canAct, visible, detectionMap]);

  const moveArrows = useMemo<UnitMoveArrow[]>(() => {
    const arrows: UnitMoveArrow[] = [];
    const previewedQueuedIds = new Set<number>();
    const selectedSet = new Set(selectedOwnUnits.map((u) => u.id));

    if (canAct && selectedOwnUnits.length > 0 && hoveredHex) {
      const [hx, hy] = hoveredHex;
      for (const u of selectedOwnUnits) {
        if (u.carriedBy !== null) continue;
        if (shiftHeld && u.moveQueue && u.moveQueue.length > 0) {
          const last = u.moveQueue[u.moveQueue.length - 1];
          const extra = findUnitPathFrom(state, u, last[0], last[1], hx, hy, detectionMap, true);
          const arrow = computeUnitQueueArrow(state, u, u.moveQueue, extra);
          if (arrow) {
            arrows.push(arrow);
            previewedQueuedIds.add(u.id);
          }
          continue;
        }
        const arrow = computeUnitMoveArrow(state, u, hx, hy, detectionMap);
        if (arrow) arrows.push(arrow);
      }
    }

    // Always display persistent queued move orders for ALL own units
    for (const u of state.units) {
      if (u.owner !== viewerFaction || u.carriedBy !== null) continue;
      if (!u.moveQueue || u.moveQueue.length === 0) continue;
      if (previewedQueuedIds.has(u.id)) continue;
      // If user is actively hovering a non-Shift replacement path for this selected unit,
      // keep the queued arrow underneath so it stays visible while planning.
      const arrow = computeUnitQueueArrow(state, u, u.moveQueue);
      if (arrow) {
        if (selectedSet.has(u.id)) arrows.unshift(arrow);
        else arrows.unshift(arrow);
      }
    }
    return arrows;
  }, [state, canAct, viewerFaction, selectedOwnUnits, detectionMap, shiftHeld, hoveredHex?.[0], hoveredHex?.[1]]);

  const hoveredCombat = useMemo(() => {
    if (
      state.phase !== 'play' ||
      !canAct ||
      selectedOwnUnits.length === 0 ||
      !hoveredHex
    ) {
      return null;
    }
    const [hx, hy] = hoveredHex;
    const enemy = state.units.find(
      (u) =>
        u.carriedBy === null &&
        u.owner !== state.currentFaction &&
        u.x === hx &&
        u.y === hy &&
        (detectionMap.get(u.id)?.level ?? 0) >= 1
    );
    if (!enemy) return null;
    const attacker =
      selectedOwnUnits.find((u) =>
        computeUnitTargets(state, u, visible, detectionMap).has(enemy.id)
      ) ?? selectedOwnUnits[0];
    const defSupply = enemy.owner >= 0 ? computeFactionLogistics(state, enemy.owner) : undefined;
    const preview = computeCombatPreview(
      state,
      attacker.id,
      enemy.id,
      viewerFaction,
      logistics,
      defSupply
    );
    const attackerName = getUnitModel(state, attacker).name;
    const defenderLabel =
      preview.detection === 2
        ? getUnitModel(state, enemy).name
        : `${UNIT_DEFS[enemy.type].name} [?]`;
    return { attackerName, defenderLabel, preview };
  }, [state, canAct, selectedOwnUnits, hoveredHex, visible, detectionMap, viewerFaction, logistics]);

  const roadPreviewPath = useMemo(() => {
    if (!roadTool || !hoveredHex || state.phase !== 'play') return null;
    return findRoadPath(
      state.tiles,
      state.width,
      state.height,
      roadTool.anchor,
      hoveredHex,
      roadTool.tier,
      state.currentFaction,
      state.roadEdges,
      state.riverEdges,
      state.canyonEdges
    );
  }, [roadTool, hoveredHex, state.phase, state.tiles, state.width, state.height, state.currentFaction, state.roadEdges, state.riverEdges, state.canyonEdges]);

  const roadPreviewNewSegments = useMemo(() => {
    if (!roadPreviewPath || !roadTool) return 0;
    let count = 0;
    for (let i = 1; i < roadPreviewPath.length; i++) {
      const [px, py] = roadPreviewPath[i - 1];
      const [rx, ry] = roadPreviewPath[i];
      if (getRoadEdgeTier(state.roadEdges, px, py, rx, ry) < roadTool.tier) count++;
    }
    return count;
  }, [roadPreviewPath, roadTool, state.roadEdges]);

  const foundCityHighlight = useMemo(() => {
    if (!foundCityMode || state.phase !== 'play' || !canAct) return null;
    const ok = new Set<string>();
    const warn = new Set<string>();
    const faction = state.currentFaction;
    const entryId = foundCityMode.entryId ?? 'default';
    for (const tile of state.tiles) {
      if (tile.owner !== faction) continue;
      const key = hexKey(tile.x, tile.y);
      if (
        state.cities.some((c) => c.x === tile.x && c.y === tile.y) ||
        state.villages.some((v) => v.x === tile.x && v.y === tile.y) ||
        state.assets.some((a) => a.hexId === key && (a.units ?? 0) > 0)
      ) {
        continue;
      }
      const preview = evaluateFoundCity(state, faction, tile.x, tile.y, entryId);
      if (preview.ok) ok.add(key);
      else warn.add(key);
    }
    return { ok, warn };
  }, [foundCityMode, state, canAct]);

  const openFoundCityPreview = (x: number, y: number, entryId = 'default') => {
    setFoundCityMode({ active: true, entryId });
    setFoundCityPreview({ x, y, entryId });
    setFoundCityError(null);
    setSelectedHex([x, y]);
  };

  const closeFoundCityMode = () => {
    setFoundCityMode(null);
    setFoundCityPreview(null);
    setFoundCityError(null);
  };

  // LMB: selection (single, Shift+LMB multi-toggle, or committing road segment when roadTool is active)
  const handleHexLeftClick = (x: number, y: number, shiftKey = false) => {
    if (state.phase !== 'play') return;
    setContextMenu(null);

    if (foundCityMode && canAct) {
      const tile = state.tiles[y * state.width + x];
      if (tile && tile.owner === state.currentFaction) {
        setFoundCityPreview({
          x,
          y,
          entryId: foundCityMode.entryId ?? 'default',
        });
        setFoundCityError(null);
      }
      setSelectedHex([x, y]);
      return;
    }

    if (roadTool && canAct) {
      const path = findRoadPath(
        state.tiles,
        state.width,
        state.height,
        roadTool.anchor,
        [x, y],
        roadTool.tier,
        state.currentFaction,
        state.roadEdges,
        state.riverEdges,
        state.canyonEdges
      );
      if (path && path.length > 0) {
        dispatch({
          type: 'BUILD_ROAD_PATH',
          path,
          tier: roadTool.tier,
          material: roadTool.material ?? 'steel',
        });
        setRoadTool({ ...roadTool, anchor: [x, y] });
        setSelectedHex([x, y]);
      }
      return;
    }

    const unitsHere = state.units.filter(
      (u) =>
        u.carriedBy === null &&
        u.x === x &&
        u.y === y &&
        (u.owner === viewerFaction || (detectionMap.get(u.id)?.level ?? 0) >= 1)
    );
    const unitHere = unitsHere[0];

    if (shiftKey) {
      if (unitHere && unitHere.owner === viewerFaction) {
        const ownUnitIds = new Set(
          state.units
            .filter((u) => u.carriedBy === null && u.owner === viewerFaction)
            .map((u) => u.id)
        );
        setSelectedUnitIds((prev) => {
          const ownPrev = prev.filter((id) => ownUnitIds.has(id));
          if (ownPrev.includes(unitHere.id)) {
            return ownPrev.filter((id) => id !== unitHere.id);
          }
          return [...ownPrev, unitHere.id];
        });
        setSelectedHex([x, y]);
      }
      return;
    }

    setSelectedHex([x, y]);
    if (unitsHere.length <= 1) {
      setSelectedUnitIds(unitHere ? [unitHere.id] : []);
      return;
    }
    // Multiple (friendly-stacked or visible) units on one hex: cycle selection on repeated clicks.
    const curIdx =
      selectedUnitIds.length === 1 ? unitsHere.findIndex((u) => u.id === selectedUnitIds[0]) : -1;
    const nextUnit = unitsHere[(curIdx + 1) % unitsHere.length];
    setSelectedUnitIds([nextUnit.id]);
  };

  const handleBoxSelect = (unitIds: number[], append: boolean) => {
    if (state.phase !== 'play') return;
    setContextMenu(null);
    const ownUnitIds = new Set(
      state.units
        .filter((u) => u.carriedBy === null && u.owner === viewerFaction)
        .map((u) => u.id)
    );
    const nextIds = append
      ? Array.from(
          new Set([
            ...selectedUnitIds.filter((id) => ownUnitIds.has(id)),
            ...unitIds,
          ])
        )
      : unitIds;
    setSelectedUnitIds(nextIds);
    if (nextIds.length > 0) {
      const first = state.units.find((u) => u.id === nextIds[0]);
      if (first) setSelectedHex([first.x, first.y]);
    }
  };

  // RMB: Move/Attack selected unit(s) OR open context build menu on empty hex (or cancel roadTool)
  const handleHexRightClick = (x: number, y: number, clientX: number, clientY: number, shiftKey = false) => {
    if (state.phase !== 'play') return;

    if (foundCityMode) {
      closeFoundCityMode();
      return;
    }

    if (roadTool) {
      setRoadTool(null);
      return;
    }

    if (!canAct) return;

    const k = hexKey(x, y);
    if (selectedOwnUnits.length > 0) {
      const enemy = state.units.find(
        (u) =>
          u.carriedBy === null &&
          u.owner !== state.currentFaction &&
          u.x === x &&
          u.y === y &&
          (detectionMap.get(u.id)?.level ?? 0) >= 1
      );
      if (enemy && targets?.has(enemy.id)) {
        if (selectedOwnUnits.length === 1) {
          dispatch({ type: 'ATTACK_UNIT', attackerId: selectedOwnUnits[0].id, defenderId: enemy.id });
        } else {
          dispatch({
            type: 'GROUP_ATTACK',
            unitIds: selectedOwnUnits.map((u) => u.id),
            defenderId: enemy.id,
          });
        }
        setSelectedHex([x, y]);
        setContextMenu(null);
        return;
      }
      const tile = state.tiles[y * state.width + x];
      if (tile && isTilePassable(tile)) {
        if (selectedOwnUnits.length === 1) {
          const rem = reachable?.get(k);
          dispatch({
            type: 'MOVE_UNIT',
            unitId: selectedOwnUnits[0].id,
            x,
            y,
            remainingMv: rem,
            append: shiftKey,
          });
        } else {
          dispatch({
            type: 'GROUP_MOVE',
            unitIds: selectedOwnUnits.map((u) => u.id),
            x,
            y,
            append: shiftKey,
          });
        }
        setSelectedHex([x, y]);
        setContextMenu(null);
        return;
      }
    }

    // Open build context menu on any passable hex (or owned city hex)
    const tile = state.tiles[y * state.width + x];
    const city = state.cities.find((c) => c.x === x && c.y === y);
    const canBuildOnCity = Boolean(city && city.owner === state.currentFaction);
    const canBuildOnHex = !city;
    if (
      tile &&
      (canBuildOnCity || canBuildOnHex) &&
      isTilePassable(tile)
    ) {
      setSelectedHex([x, y]);
      setSelectedUnitIds([]);
      setContextMenu({ x, y, clientX, clientY });
    }
  };

  const handleStartRoadDrag = (
    x: number,
    y: number,
    tier: RoadTier,
    material: BuildMaterial = 'steel'
  ) => {
    setRoadTool({ tier, anchor: [x, y], material });
    setSelectedHex([x, y]);
  };

  const handleExportSave = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shadow-colony-${state.planetName}-turn-${state.turn}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = (raw: string) => {
    try {
      const parsed = JSON.parse(raw) as GameState;
      if (
        parsed &&
        parsed.version === STATE_VERSION &&
        Array.isArray(parsed.tiles) &&
        Array.isArray(parsed.assets) &&
        Array.isArray(parsed.treasuryCents)
      ) {
        setState(normalizeGameState(parsed));
        setSelectedHex(null);
        setSelectedUnitIds([]);
        setRoadTool(null);
      }
    } catch {
      // ignore invalid file
    }
  };

  const handleReset = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      setTimeout(() => setConfirmReset(false), 3000);
      return;
    }
    setConfirmReset(false);
    dispatch({ type: 'RESET_TO_SETUP' });
  };

  const layers: { id: MapLayerMode; label: string }[] = [
    { id: 'terrain', label: 'Ландшафт' },
    { id: 'resources', label: 'Ресурсы' },
    { id: 'logistics', label: 'Логистика' },
    { id: 'territory', label: 'Территория' },
  ];

  const seasonCount = Math.max(1, state.planet?.seasons ?? 1);
  const seasonIndex = (((state.seasonIndex ?? 0) % seasonCount) + seasonCount) % seasonCount;
  const seasonTemp = state.planet
    ? getCurrentSeasonTemperature(state.planet, state.seasonIndex ?? 0)
    : 14;
  const seasonEffectLabel =
    seasonTemp < 0
      ? 'зима режет открытые фермы'
      : (state.planet?.waterQuality ?? 'fresh') === 'toxic'
        ? 'токсичная вода блокирует открытые фермы'
        : Math.max(state.planet?.rhl ?? 0, state.planet?.bhl ?? 0) > 0.35
          ? 'среда угнетает открытые фермы'
          : 'открытые фермы в норме';

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0F1419] text-[#E6EDF3] overflow-hidden">
      {/* 3-Zone Top Bar */}
      <header className="h-12 shrink-0 bg-[#182028] border-b border-[#2A3441] px-4 flex items-center justify-between gap-8">
        <span className="text-base font-bold tracking-tight text-[#E6EDF3] whitespace-nowrap shrink-0">
          Shadow Colony
        </span>

        <nav className="flex items-center gap-1.5 overflow-x-auto">
          {layers.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setLayer(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                layer === item.id
                  ? 'bg-[#2A3441] text-[#E6EDF3]'
                  : 'text-[#8B98A8] hover:text-[#E6EDF3]'
              }`}
            >
              {item.label}
            </button>
          ))}
          {state.phase === 'play' && (
            <>
              <button
                type="button"
                onClick={() => setEconomyOpen(true)}
                className="px-3 py-1.5 text-xs font-medium rounded text-[#E08A3C] hover:bg-[#E08A3C]/10 transition-colors whitespace-nowrap shrink-0"
              >
                Экономика
              </button>
              <button
                type="button"
                onClick={() => setReservesOpen(true)}
                className="px-3 py-1.5 text-xs font-medium rounded text-[#E08A3C] hover:bg-[#E08A3C]/10 transition-colors whitespace-nowrap shrink-0"
              >
                Резервы
              </button>
              <button
                type="button"
                onClick={() => setDesignOpen(true)}
                className="px-3 py-1.5 text-xs font-medium rounded text-[#E08A3C] hover:bg-[#E08A3C]/10 transition-colors whitespace-nowrap shrink-0"
              >
                Проектирование
              </button>
              {state.lastBattleReport && (
                <button
                  type="button"
                  onClick={() => setBattleReportOpen(true)}
                  className="px-3 py-1.5 text-xs font-medium rounded text-[#F87171] hover:bg-[#EF4444]/10 transition-colors whitespace-nowrap shrink-0"
                >
                  Последний бой
                </button>
              )}
            </>
          )}
        </nav>

        <div className="shrink-0 flex items-center gap-2">
          {state.phase === 'play' && state.config.debugLogEnabled && (() => {
            const entries = state.debugLog?.turnEntries ?? [];
            const anomCount = entries.reduce((s, e) => s + e.anomalies.length, 0);
            const hasCrit = entries.some((e) =>
              e.anomalies.some((a) => a.severity === 'critical')
            );
            return (
              <button
                type="button"
                onClick={() => setEconomyLogOpen(true)}
                className={`px-3 py-1.5 rounded border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  hasCrit
                    ? 'border-[#EF4444]/60 bg-[#EF4444]/10 text-[#F87171] hover:bg-[#EF4444]/20'
                    : anomCount > 0
                      ? 'border-[#F59E0B]/60 bg-[#F59E0B]/10 text-[#F59E0B] hover:bg-[#F59E0B]/20'
                      : 'border-[#2A3441] bg-[#141A21] text-[#E6EDF3] hover:border-[#E08A3C]'
                }`}
              >
                {anomCount > 0 ? `Лог экономики · ${anomCount}` : 'Лог экономики'}
              </button>
            );
          })()}
          {state.phase === 'play' ? (
            <button
              type="button"
              disabled={state.winner !== null}
              title="Конец хода (Пробел)"
              onClick={() => dispatch({ type: 'END_TURN' })}
              className="px-4 py-1.5 rounded bg-[#E08A3C] text-[#0F1419] text-xs font-semibold hover:bg-[#EB9B52] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              Конец хода
            </button>
          ) : (
            <button
              type="button"
              onClick={() => dispatch({ type: 'START_GAME' })}
              className="px-4 py-1.5 rounded bg-[#E08A3C] text-[#0F1419] text-xs font-semibold hover:bg-[#EB9B52] transition-colors whitespace-nowrap shrink-0"
            >
              Начать игру
            </button>
          )}
        </div>
      </header>

      {/* Workspace Toolbar & Resource Strip */}
      {state.phase === 'play' && (
        <>
          <div className="bg-[#182028] border-b border-[#2A3441] px-4 py-1.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-3">
              <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
                Ход {state.turn}
              </span>
              <span className="text-[#64748B]">·</span>
              <span className="text-[#8B98A8]">{state.planetName}</span>
              <span className="text-[#64748B]">·</span>
              <span
                className="font-mono-tabular text-[#CBD5E1] whitespace-nowrap"
                title={seasonEffectLabel}
              >
                Сезон {seasonIndex + 1}/{seasonCount} · {Math.round(seasonTemp)}°C
              </span>
              <span
                className={`whitespace-nowrap ${
                  seasonEffectLabel === 'открытые фермы в норме'
                    ? 'text-[#22C55E]'
                    : 'text-[#F59E0B]'
                }`}
              >
                {seasonEffectLabel}
              </span>
              <span className="text-[#64748B]">·</span>
              <span className="flex items-center gap-1.5 font-medium text-[#E6EDF3]">
                <span
                  className="inline-block w-2.5 h-2.5 rounded-sm"
                  style={{ backgroundColor: FACTION_COLORS[state.currentFaction] }}
                />
                {FACTION_NAMES[state.currentFaction]}
              </span>
            </div>

            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5 text-[#8B98A8] hover:text-[#E6EDF3] cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={godMode}
                  onChange={(e) => setGodMode(e.target.checked)}
                  className="accent-[#E08A3C]"
                />
                <span>Тест: за все фракции</span>
              </label>

              <button
                type="button"
                onClick={handleExportSave}
                className="flex items-center gap-1 text-[#8B98A8] hover:text-[#E6EDF3] whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Экспорт</span>
              </button>

              <button
                type="button"
                onClick={handleReset}
                className={`flex items-center gap-1 whitespace-nowrap ${
                  confirmReset ? 'text-[#EF4444] font-semibold' : 'text-[#8B98A8] hover:text-[#E6EDF3]'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{confirmReset ? 'Точно сбросить?' : 'Новая планета'}</span>
              </button>
            </div>
          </div>

          <ResourceStrip
            marketFlows={resourceMarketFlows}
            flowBreakdowns={resourceFlowBreakdowns}
            stockpile={state.stockpiles[viewerFaction]}
            privateStockpile={getPrivateStockpile(state, viewerFaction)}
            economy={economy}
            cities={state.cities.filter((c) => c.owner === viewerFaction)}
            onOpenArtisanalAmmo={() => setArtisanalAmmoOpen(true)}
          />
        </>
      )}

      {/* Main Content: Hex Canvas + Right Contextual Panel */}
      <main className="relative flex-1 min-h-0 flex">
        <div className="relative flex-1 min-w-0 h-full flex">
          <HexMapCanvas
            state={state}
            layer={layer}
            viewerFaction={viewerFaction}
            canAct={canAct}
            visible={visible}
            logistics={logistics}
            selectedHex={selectedHex}
            hoveredHex={hoveredHex}
            selectedUnitIds={selectedUnitIds}
            reachable={reachable}
            targets={targets}
            moveArrows={moveArrows}
            roadPreviewPath={roadPreviewPath}
            foundCityHighlight={foundCityHighlight}
            disableBoxSelect={Boolean(roadTool || foundCityMode)}
            focusHex={focusHex}
            onHexClick={handleHexLeftClick}
            onBoxSelect={handleBoxSelect}
            onHexRightClick={handleHexRightClick}
            onHexHover={handleHexHover}
            onAttachUnit={(unitId, hqId) =>
              dispatch({ type: 'ATTACH_UNIT', unitId, hqId })
            }
          />

          {hoveredCombat && (
            <CombatPreviewTooltip
              attackerName={hoveredCombat.attackerName}
              defenderLabel={hoveredCombat.defenderLabel}
              preview={hoveredCombat.preview}
            />
          )}

          {/* Advisor Panel */}
          {state.phase === 'play' && advisorNotes.length > 0 && (
            <div className="absolute top-3 left-3 z-20 w-72 max-w-[calc(100%-1.5rem)] bg-[#182028]/95 border border-[#2A3441] rounded-lg shadow-xl overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => setAdvisorOpen((v) => !v)}
                className="w-full px-3 py-2 flex items-center justify-between gap-2 bg-[#141A21]/90 hover:bg-[#1E2732] transition-colors"
              >
                <span className="flex items-center gap-1.5 font-semibold text-[#E6EDF3]">
                  <Compass className="w-3.5 h-3.5 text-[#E08A3C]" />
                  <span>Советник</span>
                  <span className="font-mono-tabular text-[11px] text-[#E08A3C]">
                    ({advisorNotes.length})
                  </span>
                </span>
                {advisorOpen ? (
                  <ChevronUp className="w-3.5 h-3.5 text-[#8B98A8]" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-[#8B98A8]" />
                )}
              </button>
              {advisorOpen && (
                <ul className="max-h-52 overflow-y-auto divide-y divide-[#2A3441]/70">
                  {advisorNotes.map((note, idx) => {
                    const hasCoords = note.x !== undefined && note.y !== undefined;
                    const dotColor =
                      note.kind === 'ruins'
                        ? 'bg-[#FACC15]'
                        : note.kind === 'ruins_far'
                          ? 'bg-[#E08A3C]'
                          : note.kind === 'energy' || note.kind === 'road'
                            ? 'bg-[#EF4444]'
                            : 'bg-[#F59E0B]';
                    return (
                      <li key={idx}>
                        <button
                          type="button"
                          disabled={!hasCoords}
                          onClick={() => {
                            if (note.x !== undefined && note.y !== undefined) {
                              setSelectedHex([note.x, note.y]);
                              setSelectedUnitIds([]);
                              setFocusHex((prev) => ({
                                x: note.x!,
                                y: note.y!,
                                seq: (prev?.seq ?? 0) + 1,
                              }));
                            }
                          }}
                          className={`w-full px-3 py-2 text-left flex items-start gap-2 transition-colors ${
                            hasCoords
                              ? 'hover:bg-[#232D38] cursor-pointer'
                              : 'cursor-default opacity-90'
                          }`}
                        >
                          <span className={`w-2 h-2 rounded-full shrink-0 mt-1 ${dotColor}`} />
                          <span className="flex-1 text-[11px] text-[#E6EDF3] leading-snug">
                            {note.text}
                          </span>
                          {hasCoords && (
                            <span className="font-mono-tabular text-[10px] text-[#8B98A8] shrink-0 mt-0.5">
                              [{note.x},{note.y}]
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {/* Found City Placement Mode Banner */}
          {foundCityMode && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-[#182028]/95 border border-[#22C55E] rounded-lg px-3.5 py-2 flex items-center gap-3 text-xs shadow-xl">
              <Building2 className="w-4 h-4 text-[#22C55E] shrink-0" />
              <div>
                <span className="font-semibold text-[#E6EDF3]">Основание города</span>
                <span className="text-[#8B98A8] ml-2">
                  ЛКМ по своей клетке — предпросмотр · ПКМ / Esc — выход
                </span>
              </div>
              <button
                type="button"
                onClick={closeFoundCityMode}
                className="p-1 rounded text-[#8B98A8] hover:text-[#E6EDF3]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Road Dragging Floating Mode Banner */}
          {roadTool && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-[#182028]/95 border border-[#E08A3C] rounded-lg px-3.5 py-2 flex items-center gap-3 text-xs shadow-xl">
              <Route className="w-4 h-4 text-[#E08A3C] shrink-0" />
              <div>
                <span className="font-semibold text-[#E6EDF3]">
                  Прокладка: {ROAD_META[roadTool.tier].name}
                </span>
                <span className="text-[#8B98A8] ml-2">
                  {roadPreviewNewSegments > 0
                    ? `трасса ${roadPreviewNewSegments} гекс. · ЛКМ — построить`
                    : 'наведите на цель и нажмите ЛКМ · ПКМ / Esc — выход'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRoadTool(null)}
                className="p-1 rounded text-[#8B98A8] hover:text-[#E6EDF3]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {state.phase === 'setup' ? (
          <PlanetSetupPanel
            state={state}
            hasSavedGame={hasSavedGame}
            onDispatch={dispatch}
            onLoadSaved={() => {
              const saved = loadSavedState();
              if (saved) setState(saved);
            }}
            onImportJson={handleImportJson}
          />
        ) : (
          <HexInspector
            state={state}
            selectedHex={selectedHex}
            selectedUnitIds={selectedUnitIds}
            viewerFaction={viewerFaction}
            canAct={canAct}
            logistics={logistics}
            economy={economy}
            visible={visible}
            onSelectUnits={(ids, hex) => {
              setSelectedUnitIds(ids);
              if (hex) setSelectedHex(hex);
            }}
            onDispatch={dispatch}
            onStartRoadDrag={handleStartRoadDrag}
            onOpenFoundCity={openFoundCityPreview}
          />
        )}
      </main>

      {/* RMB Context Build Menu */}
      {contextMenu && state.phase === 'play' && canAct && (
        <HexContextMenu
          state={state}
          x={contextMenu.x}
          y={contextMenu.y}
          clientX={contextMenu.clientX}
          clientY={contextMenu.clientY}
          logistics={logistics}
          onClose={() => setContextMenu(null)}
          onDispatch={dispatch}
          onCancelCityProject={(cityId) =>
            dispatch({ type: 'CANCEL_CITY_PROJECT', cityId })
          }
          onStartRoadDrag={handleStartRoadDrag}
          onOpenFoundCity={openFoundCityPreview}
        />
      )}

      {foundCityPreview && state.phase === 'play' && (() => {
        const preview = evaluateFoundCity(
          state,
          state.currentFaction,
          foundCityPreview.x,
          foundCityPreview.y,
          foundCityPreview.entryId
        );
        return (
          <FoundCityPreviewPanel
            preview={preview}
            error={foundCityError}
            onClose={closeFoundCityMode}
            onConfirm={() => {
              if (!preview.ok) {
                setFoundCityError(preview.reason ?? 'Основание невозможно');
                return;
              }
              dispatch({
                type: 'FOUND_CITY',
                x: foundCityPreview.x,
                y: foundCityPreview.y,
                entryId: foundCityPreview.entryId,
              });
              closeFoundCityMode();
            }}
          />
        );
      })()}

      {/* Economy Ledger Modal */}
      {state.phase === 'play' && (
        <>
          <EconomyLedgerModal
            open={economyOpen}
            onClose={() => setEconomyOpen(false)}
            stockpile={state.stockpiles[viewerFaction]}
            privateStockpile={getPrivateStockpile(state, viewerFaction)}
            autoProcure={isAutoProcureEnabled(state, viewerFaction)}
            autoProcureEnergy={isAutoProcureEnergyEnabled(state, viewerFaction)}
            autoProcureLogistics={isAutoProcureLogisticsEnabled(state, viewerFaction)}
            autoTradeRules={getAutoTradeRules(state, viewerFaction)}
            canAct={canAct}
            onDispatch={dispatch}
            economy={economy}
            cities={state.cities.filter((c) => c.owner === viewerFaction)}
            villages={state.villages}
            cargoShipments={(state.cargoShipments ?? []).filter(
              (s) => s.faction === viewerFaction
            )}
            logistics={logistics}
            factionName={FACTION_NAMES[viewerFaction]}
            turn={state.turn}
            assets={state.assets}
            transferLedger={state.lastTransferLedger ?? []}
            moneyDriftCents={state.lastMoneyDriftCents ?? 0}
            autoInvest={state.stateAutoInvest?.[viewerFaction]}
          />

          <EconomyLogModal
            open={economyLogOpen}
            onClose={() => setEconomyLogOpen(false)}
            state={state}
            onDispatch={dispatch}
          />

          <ReservesPanel
            open={reservesOpen}
            onClose={() => setReservesOpen(false)}
            state={state}
            viewerFaction={viewerFaction}
            canAct={canAct}
            onDispatch={dispatch}
          />

          <ModelDesignPanel
            open={designOpen}
            onClose={() => setDesignOpen(false)}
            state={state}
            viewerFaction={viewerFaction}
            canAct={canAct}
            onDispatch={dispatch}
          />

          <BattleReportModal
            open={battleReportOpen}
            report={state.lastBattleReport ?? null}
            banditGangs={state.banditGangs}
            onClose={() => setBattleReportOpen(false)}
          />

          <ArtisanalAmmoModal
            open={artisanalAmmoOpen}
            onClose={() => setArtisanalAmmoOpen(false)}
            state={state}
            viewerFaction={viewerFaction}
            canAct={canAct}
            onDispatch={dispatch}
          />
        </>
      )}

      {/* Victory Modal */}
      {state.winner !== null && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-[#182028] border border-[#2A3441] rounded-lg p-6 max-w-sm w-full space-y-4">
            <h3 className="text-lg font-semibold text-[#E6EDF3]">
              Победа: {FACTION_NAMES[state.winner]}
            </h3>
            <p className="text-xs text-[#8B98A8]">
              Все соперники на планете {state.planetName} капитулировали на {state.turn}-м ходу.
            </p>
            <button
              type="button"
              onClick={() => dispatch({ type: 'RESET_TO_SETUP' })}
              className="w-full py-2 px-4 rounded bg-[#E08A3C] text-[#0F1419] text-sm font-semibold hover:bg-[#EB9B52]"
            >
              Новая планета
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
