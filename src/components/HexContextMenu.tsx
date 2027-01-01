import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Route,
  Trash2,
  Truck,
  Users,
  X,
} from 'lucide-react';
import {
  BUILDING_UI_CATEGORIES,
  CITY_BUILDING_DEFS,
  CITY_ECON_CITY_BUILDINGS,
  CITY_ECON_HEX_BUILDINGS,
  CITY_INFRA_BUILDINGS,
  DEEP_EXTRACTOR_RESOURCES,
  HEX_BUILDING_DEFS,
  RAW_RESOURCE_META,
  ROAD_META,
  SECTOR_DEFS,
  TERRAIN_NAMES,
  getAssetHardCap,
  getCityBuildingDemolishRefund,
  getSectorUiCategory,
  hexOpenTotalCostCents,
  sortSectorsForUi,
  unitCostCents,
  type BuildingUiCategory,
} from '../game/constants';
import {
  getCityBuildingPreview,
  getPrivateStockpile,
  getWaterPumpSource,
  isAutoProcureEnabled,
  isBuildingUnlocked,
  resolveBuildingMaterial,
  resolveRoadMaterial,
  ruinsTotal,
} from '../game/economy';
import { hexKey, tileHasRiver, tileHasSeaNeighbor } from '../game/hexMath';
import { findAutoRoadPlan } from '../game/logistics';
import { checkAssetMaterialCost, evaluateAssetSite, formatAssetSectorFlow, getReserveRatioForAsset } from '../game/propertyEconomy';
import { formatCreditsFromCents, getOwnerWallet, getWalletBalanceCents } from '../game/money';
import { getBuilderWageMultiplier } from '../game/wages';
import {
  getCurrentSeasonTemperature,
  getOpenFarmMultiplier,
  getPlanetBuildCostMult,
  hasUsableSurfaceWater,
} from '../game/planet/modifiers';
import { getWarehouseTotal } from '../game/warehouse';
import {
  COVER_NAMES,
  getEffectiveCover,
  getForestCoverLevel,
  getTileFertility,
  isForestTile,
  isHydroponicsSite,
  isIceCoverTile,
  isTilePassable,
} from '../game/terrainModel';
import { validateBuildRoad } from '../game/reducer';
import { evaluateFoundCity } from '../game/foundCityEvaluation';
import type {
  AssetSector,
  BuildMaterial,
  CityBuildingType,
  GameAction,
  GameState,
  HexBuildingType,
  LogisticsSnapshot,
  RawResourceType,
  RoadTier,
} from '../game/types';
import { CostLabel, FlowLabel, RefundLabel } from './CostLabel';
import { PropertyAssetsPanel } from './PropertyAssetsPanel';

interface HexContextMenuProps {
  state: GameState;
  x: number;
  y: number;
  clientX: number;
  clientY: number;
  logistics?: LogisticsSnapshot;
  onClose: () => void;
  onDispatch: (action: GameAction) => void;
  onBuildCity?: (cityId: string, building: CityBuildingType, material?: BuildMaterial) => void;
  onCancelCityProject?: (cityId: string) => void;
  onStartRoadDrag: (x: number, y: number, tier: RoadTier, material?: BuildMaterial) => void;
  onOpenFoundCity?: (x: number, y: number, entryId?: string) => void;
}

const HEX_BUILDING_ASSET_SECTOR: Partial<Record<HexBuildingType, AssetSector>> = {
  farm: 'farm',
  hydroponics: 'hydroponics',
  water_pump: 'water',
  glacier_water_pump: 'glacier_water',
  wind_catcher: 'wind_water',
  iron_mine: 'iron',
  coal_mine: 'coal',
  oil_derrick: 'oil',
  rare_mine: 'rare',
  uranium_mine: 'uranium',
  deep_extractor: 'deep_extractor',
  recycler: 'recycler',
  wood_power: 'wood_power',
  charcoal_kiln: 'charcoal_kiln',
  coal_power: 'coal_power',
  nuclear_plant: 'nuclear_plant',
  solar_panel: 'solar_panel',
  steel_mill: 'steel_mill',
  refinery: 'refinery',
  biofuel_plant: 'biofuel_plant',
  ammo_plant: 'ammo_plant',
  truck_station: 'truck_station',
  depot: 'depot',
  outpost: 'outpost',
};

const GENERAL_BUILDINGS: HexBuildingType[] = [
  'farm',
  'hydroponics',
  'wind_catcher',
  'truck_station',
  'depot',
  'coal_power',
  'nuclear_plant',
  'solar_panel',
  'steel_mill',
  'ammo_plant',
  'refinery',
  'biofuel_plant',
  'outpost',
  'deep_extractor',
];

const NON_CITY_SUBTABS: BuildingUiCategory[] = [
  'extraction_agri',
  'energy_heating',
  'industry',
  'logistics_defense',
];

const CITY_ECON_SUBTABS: BuildingUiCategory[] = [
  'extraction_agri',
  'energy_heating',
  'industry',
  'logistics_defense',
];

const CATEGORY_SHORT_MAP = new Map<BuildingUiCategory, string>(
  BUILDING_UI_CATEGORIES.map((c) => [c.id, c.shortLabel])
);
const CATEGORY_LABEL_MAP = new Map<BuildingUiCategory, string>(
  BUILDING_UI_CATEGORIES.map((c) => [c.id, c.label])
);

export const HexContextMenu: React.FC<HexContextMenuProps> = ({
  state,
  x,
  y,
  clientX,
  clientY,
  logistics,
  onClose,
  onDispatch,
  onBuildCity,
  onCancelCityProject,
  onStartRoadDrag,
  onOpenFoundCity,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const pendingOpenRef = useRef(false);
  const [deepResource, setDeepResource] = useState<RawResourceType>('iron');
  const [cityBuildTab, setCityBuildTab] = useState<'infra' | 'economy'>('infra');
  const [subCategory, setSubCategory] = useState<BuildingUiCategory | 'all'>('all');
  const [actionError, setActionError] = useState<string | null>(null);
  const [bulkDetailsCommand, setBulkDetailsCommand] = useState<{
    expanded: boolean;
    version: number;
  } | null>(null);

  const tile = state.tiles[y * state.width + x];
  const faction = state.currentFaction;
  const stockpile = state.stockpiles[faction];
  const privStock = getPrivateStockpile(state, faction);
  const autoProcure = isAutoProcureEnabled(state, faction);
  const defaultMaterial: BuildMaterial = 'steel';

  useEffect(() => {
    setActionError(null);
    setSubCategory('all');
    setBulkDetailsCommand(null);
  }, [x, y]);

  useEffect(() => {
    setSubCategory('all');
  }, [cityBuildTab]);

  useEffect(() => {
    if (!pendingOpenRef.current) return;
    pendingOpenRef.current = false;
    if (state.lastAssetOpenError) {
      setActionError(state.lastAssetOpenError);
      return;
    }
    setActionError(null);
    onClose();
  }, [state, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [onClose]);

  const riverSet = useMemo(() => new Set(state.riverEdges), [state.riverEdges]);

  if (!tile) return null;

  const isOwned = tile.owner === faction;
  const city = state.cities.find((c) => c.x === x && c.y === y) ?? null;
  const hasCity = Boolean(city);
  const village = state.villages.find((v) => v.x === x && v.y === y) ?? null;
  const onRiver = tileHasRiver(riverSet, tile.x, tile.y, state.width, state.height);
  const onSea = tileHasSeaNeighbor(state.tiles, tile.x, tile.y, state.width, state.height);
  const waterSrc = getWaterPumpSource(state, tile, riverSet);
  const ruinsRem = ruinsTotal(tile.ruins);
  const planet = state.planet;
  const seasonTemp = getCurrentSeasonTemperature(planet, state.seasonIndex ?? 0);
  const tileHazards = tile.hazards ?? { rad: 0, toxin: 0, volcanic: 0, acid: 0 };
  const hazardActive =
    tileHazards.rad > 0.01 ||
    tileHazards.toxin > 0.01 ||
    tileHazards.volcanic > 0.01 ||
    tileHazards.acid > 0.01;
  const openFarmMult = getOpenFarmMultiplier(state, tile);
  const farmBlockReason = isTilePassable(tile)
    ? tile.ruins
      ? 'руины'
      : planet.waterQuality === 'toxic'
        ? 'токсичная вода'
        : getTileFertility(tile) <= 0
          ? 'нет плодородной почвы'
          : openFarmMult <= 0
            ? 'условия среды'
            : null
    : 'непроходимый рельеф';
  const waterBlockReason = waterSrc
    ? null
    : planet.atmosphere === 'none'
      ? 'вакуум'
      : !hasUsableSurfaceWater(planet)
        ? 'нет пригодной воды'
        : tile.frozen
          ? 'замёрзло'
          : tile.deposit?.type === 'water'
            ? 'водоносный слой исчерпан'
            : 'нет источника';

  const currentHexKey = hexKey(tile.x, tile.y);
  const hasBuildingType = (bt: HexBuildingType) =>
    tile.buildings.some((b) => b.type === bt) ||
    tile.buildingProjects.some((p) => p.kind === 'building' && p.buildingType === bt) ||
    state.assets.some((a) => {
      const sec = HEX_BUILDING_ASSET_SECTOR[bt];
      return Boolean(sec) && a.hexId === currentHexKey && a.sector === sec && a.units > 0;
    });

  const depositExtractor = tile.deposit ? RAW_RESOURCE_META[tile.deposit.type].extractor : null;
  const hasForestTrees = isForestTile(tile) && (tile.forestTimber ?? 0) > 0;

  const specialBuilds: HexBuildingType[] = [];
  if (ruinsRem > 0 && !hasBuildingType('recycler')) specialBuilds.push('recycler');
  if (depositExtractor && !hasBuildingType(depositExtractor)) specialBuilds.push(depositExtractor);
  if (waterSrc && tile.deposit?.type !== 'water' && !hasBuildingType('water_pump')) {
    specialBuilds.push('water_pump');
  }
  if (isIceCoverTile(tile) && !hasBuildingType('glacier_water_pump')) {
    specialBuilds.push('glacier_water_pump');
  }
  if (hasForestTrees && !hasBuildingType('charcoal_kiln')) specialBuilds.push('charcoal_kiln');
  if (hasForestTrees && !hasBuildingType('wood_power')) specialBuilds.push('wood_power');

  const autoRoadPlan =
    isOwned && !hasCity && isTilePassable(tile)
      ? findAutoRoadPlan(state, tile.x, tile.y, faction, defaultMaterial)
      : { pathTiles: [], neededTiles: [], cost: {} };

  const currentHexId = hexKey(tile.x, tile.y);
  const hasHexAssets = (state.assets ?? []).some((a) => {
    if (a.units <= 0) return false;
    if (city) return a.cityId === city.id && (a.hexId === null || a.hexId === currentHexId);
    return a.hexId === currentHexId;
  });
  const hasHexConstructions = (state.assetConstructions ?? []).some((c) => {
    if (c.kind !== 'open') return false;
    if (city) return c.cityId === city.id && (c.hexId === null || c.hexId === currentHexId);
    return c.hexId === currentHexId;
  });

  const getAssetOpenStatus = (
    building: HexBuildingType,
    resource?: RawResourceType
  ): {
    ok: boolean;
    reason?: string;
    openCost?: ReturnType<typeof hexOpenTotalCostCents>;
    materials?: ReturnType<typeof checkAssetMaterialCost>;
    creditsHaveCents: number;
    steelHave: number;
    hitechHave: number;
  } => {
    const sector = HEX_BUILDING_ASSET_SECTOR[building];
    if (!sector) {
      return {
        ok: false,
        reason: 'Неизвестный сектор актива',
        creditsHaveCents: 0,
        steelHave: 0,
        hitechHave: 0,
      };
    }
    const ownerCity =
      state.cities.find((c) => c.x === x && c.y === y && c.owner === faction) ??
      state.cities.find((c) => c.id === tile.regionCityId && c.owner === faction) ??
      state.cities.find((c) => c.owner === faction);
    if (!ownerCity) {
      return {
        ok: false,
        reason: 'Нет города-владельца',
        creditsHaveCents: 0,
        steelHave: 0,
        hitechHave: 0,
      };
    }
    const wallet = getOwnerWallet(ownerCity, 'state');
    const creditsHaveCents = wallet ? getWalletBalanceCents(state, wallet) : 0;
    const steelHave = Math.trunc(getWarehouseTotal(ownerCity, 'steel', 'state'));
    const hitechHave = Math.trunc(getWarehouseTotal(ownerCity, 'hitech', 'state'));
    const isUrban = SECTOR_DEFS[sector].isUrban;
    if (
      state.assets.some(
        (a) =>
          (isUrban
            ? a.cityId === ownerCity.id && a.hexId === null
            : a.hexId === hexKey(tile.x, tile.y)) &&
          a.sector === sector &&
          a.units > 0
      )
    ) {
      return {
        ok: false,
        reason: isUrban ? 'Городской актив этого сектора уже открыт' : 'Актив этого сектора уже открыт на гексе',
        creditsHaveCents,
        steelHave,
        hitechHave,
      };
    }
    const site = evaluateAssetSite(state, ownerCity, sector, isUrban ? null : tile, riverSet, resource);
    const openCost = hexOpenTotalCostCents(
      sector,
      site.distFromCity,
      getBuilderWageMultiplier(ownerCity) * getPlanetBuildCostMult(state)
    );
    const materials = checkAssetMaterialCost(
      ownerCity,
      'state',
      sector,
      openCost.starterUnits,
      true,
      state,
      tile.x,
      tile.y
    );
    if (!site.valid) {
      return {
        ok: false,
        reason: site.reason ?? 'Неподходящий гекс',
        openCost,
        materials,
        creditsHaveCents,
        steelHave,
        hitechHave,
      };
    }
    const creditsOk = Boolean(wallet) && creditsHaveCents >= openCost.totalCents;
    if (!wallet) {
      return {
        ok: false,
        reason: `Недостаточно кредитов (${formatCreditsFromCents(creditsHaveCents)} / ${formatCreditsFromCents(openCost.totalCents)})`,
        openCost,
        materials,
        creditsHaveCents,
        steelHave,
        hitechHave,
      };
    }
    return {
      ok: true,
      reason: materials.ok ? undefined : materials.reason,
      openCost,
      materials,
      creditsHaveCents,
      steelHave,
      hitechHave,
    };
  };

  const openAssetForBuilding = (building: HexBuildingType, resource?: RawResourceType) => {
    const sector = HEX_BUILDING_ASSET_SECTOR[building];
    if (!sector) {
      setActionError('Неизвестный сектор актива');
      return;
    }
    const status = getAssetOpenStatus(building, resource);
    if (!status.ok) {
      pendingOpenRef.current = false;
      setActionError(status.reason ?? `Не удалось открыть актив: ${SECTOR_DEFS[sector].name}`);
      return;
    }
    setActionError(null);
    pendingOpenRef.current = true;
    onDispatch({ type: 'OPEN_HEX_ASSET', x, y, sector, resource });
  };

  const renderAssetCostLine = (
    openCost: ReturnType<typeof hexOpenTotalCostCents> | undefined,
    materials: ReturnType<typeof checkAssetMaterialCost> | undefined,
    creditsHaveCents: number,
    steelHave: number,
    hitechHave: number,
    fallbackReason?: string
  ) => {
    if (!openCost) {
      return <div className="text-[10px] text-[#8B98A8]">{fallbackReason ?? 'Недоступно'}</div>;
    }
    const creditsOk = creditsHaveCents >= openCost.totalCents;
    const steelCost = materials?.cost.steel ?? 0;
    const hitechCost = materials?.cost.hitech ?? 0;
    const steelOk = steelHave >= steelCost;
    const hitechOk = hitechHave >= hitechCost;
    return (
      <div className="flex items-center gap-2 flex-wrap text-[10px] font-mono-tabular">
        <span className="text-[#8B98A8] shrink-0">Цена:</span>
        <span
          className={creditsOk ? 'text-[#E6EDF3]' : 'text-[#F87171] underline font-semibold'}
          title={`Кредиты: ${formatCreditsFromCents(creditsHaveCents)} / ${formatCreditsFromCents(openCost.totalCents)}`}
        >
          Кр −{formatCreditsFromCents(openCost.totalCents)}
        </span>
        {steelCost > 0 && (
          <span
            className={steelOk ? 'text-[#CBD5E1]' : 'text-[#F87171] underline font-semibold'}
            title={`Сталь: ${steelHave} / ${steelCost}`}
          >
            Ст −{steelCost}
          </span>
        )}
        {hitechCost > 0 && (
          <span
            className={hitechOk ? 'text-[#C084FC]' : 'text-[#F87171] underline font-semibold'}
            title={`Электроника Hi-Tech: ${hitechHave} / ${hitechCost}`}
          >
            HT −{hitechCost}
          </span>
        )}
      </div>
    );
  };

  const renderAssetOpenButton = ({
    label,
    sector,
    ok,
    reason,
    openCost,
    materials,
    creditsHaveCents,
    steelHave,
    hitechHave,
    highlight,
    showRoadPlan,
    onClick,
  }: {
    label: string;
    sector: AssetSector;
    ok: boolean;
    reason?: string;
    openCost?: ReturnType<typeof hexOpenTotalCostCents>;
    materials?: ReturnType<typeof checkAssetMaterialCost>;
    creditsHaveCents: number;
    steelHave: number;
    hitechHave: number;
    highlight?: boolean;
    showRoadPlan?: boolean;
    onClick: () => void;
  }) => {
    const def = SECTOR_DEFS[sector];
    return (
      <button
        type="button"
        title={reason ?? 'Открыть экономический актив'}
        onClick={onClick}
        className={`w-full px-2.5 py-1.5 rounded border text-left space-y-1 transition-colors ${
          !ok ? 'opacity-70 ' : ''
        }${
          highlight
            ? 'border-[#E08A3C]/60 bg-[#E08A3C]/10 hover:bg-[#E08A3C]/20'
            : 'border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className={`text-[#E6EDF3] truncate ${highlight ? 'font-semibold' : 'font-medium'}`}>
            {label}
          </span>
          <span className="inline-flex items-center gap-1 font-mono-tabular text-[10px] text-[#94A3B8] shrink-0">
            <Users className="w-3 h-3 text-[#64748B]" />
            {def.workersPerUnit} раб./ед.
          </span>
        </div>
        <div className="text-[10px] text-[#22C55E]">{formatAssetSectorFlow(sector)}</div>
        {renderAssetCostLine(openCost, materials, creditsHaveCents, steelHave, hitechHave, reason)}
        {!ok && reason && openCost && <div className="text-[10px] text-[#F59E0B]">{reason}</div>}
        {showRoadPlan && autoRoadPlan.neededTiles.length > 0 && (
          <div className="flex items-center gap-1 flex-wrap text-[10px] text-[#94A3B8]">
            <span>Автодорога ({autoRoadPlan.neededTiles.length} гекс.):</span>
            <CostLabel cost={autoRoadPlan.cost} stockpile={stockpile} compact />
          </div>
        )}
      </button>
    );
  };

  const renderAssetExpandButton = (
    existing: GameState['assets'][number],
    ownerCity: NonNullable<typeof city>,
    key: string
  ) => {
    const sector = existing.sector;
    const def = SECTOR_DEFS[sector];
    const wallet = getOwnerWallet(ownerCity, 'state');
    const creditsHaveCents = wallet ? getWalletBalanceCents(state, wallet) : 0;
    const steelHave = Math.trunc(getWarehouseTotal(ownerCity, 'steel', 'state'));
    const hitechHave = Math.trunc(getWarehouseTotal(ownerCity, 'hitech', 'state'));
    const reserveRatio = getReserveRatioForAsset(state, existing);
    const nextCostCents = unitCostCents(
      sector,
      existing.units,
      reserveRatio,
      getBuilderWageMultiplier(ownerCity) * getPlanetBuildCostMult(state)
    );
    const materials = checkAssetMaterialCost(
      ownerCity,
      'state',
      sector,
      1,
      false,
      state,
      ownerCity.x,
      ownerCity.y,
      existing.units,
      reserveRatio
    );
    const creditsOk = Boolean(wallet) && creditsHaveCents >= nextCostCents;
    const cap = existing.hardCap === null && existing.sector !== 'recycler'
      ? Number.POSITIVE_INFINITY
      : getAssetHardCap(existing);
    const belowCap = existing.units < cap;
    const ok = belowCap;
    const reason = !belowCap
      ? existing.sector === 'recycler'
        ? `Достигнут лимит утилизатора (${existing.units}/${cap})`
        : `Достигнут лимит гекса (${existing.units}/${cap})`
      : !creditsOk
        ? `Недостаточно кредитов (${formatCreditsFromCents(creditsHaveCents)} / ${formatCreditsFromCents(nextCostCents)})`
        : materials.reason;
    const steelCost = materials.cost.steel ?? 0;
    const hitechCost = materials.cost.hitech ?? 0;
    return (
      <div key={key} className="rounded border border-[#2A3441] bg-[#141A21] overflow-hidden">
        <button
          type="button"
          disabled={!ok}
          title={reason ?? `Расширить «${def.name}» на +1 ед.`}
          onClick={() => {
            if (!ok) {
              setActionError(reason ?? `Не удалось расширить «${def.name}»`);
              return;
            }
            setActionError(null);
            onDispatch({ type: 'EXPAND_ASSET', assetId: existing.id, units: 1 });
            onClose();
          }}
          className="w-full px-2.5 py-1.5 hover:bg-[#1B242E] disabled:opacity-55 text-left transition-colors space-y-1"
        >
          <div className="flex items-center justify-between gap-2 whitespace-nowrap">
            <span className="text-[#E6EDF3] font-medium truncate">
              {def.name}{' '}
              <span className="font-mono-tabular text-[11px] text-[#38BDF8] font-normal">
                ({existing.units} ед.) · +1 ед.
              </span>
            </span>
            <span className="inline-flex items-center gap-1 font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
              <Users className="w-3 h-3 text-[#64748B]" />
              {def.workersPerUnit} раб./ед.
            </span>
          </div>
          <div className="text-[10px] text-[#22C55E]">{formatAssetSectorFlow(sector)}</div>
          <div className="flex items-center gap-2 flex-wrap text-[10px] font-mono-tabular">
            <span className="text-[#8B98A8] shrink-0">Цена (+1):</span>
            <span
              className={creditsOk ? 'text-[#E6EDF3]' : 'text-[#F87171] underline font-semibold'}
              title={`Кредиты: ${formatCreditsFromCents(creditsHaveCents)} / ${formatCreditsFromCents(nextCostCents)}`}
            >
              Кр −{formatCreditsFromCents(nextCostCents)}
            </span>
            {steelCost > 0 && (
              <span
                className={steelHave >= steelCost ? 'text-[#CBD5E1]' : 'text-[#F87171] underline font-semibold'}
                title={`Сталь: ${steelHave} / ${steelCost}`}
              >
                Ст −{steelCost}
              </span>
            )}
            {hitechCost > 0 && (
              <span
                className={hitechHave >= hitechCost ? 'text-[#C084FC]' : 'text-[#F87171] underline font-semibold'}
                title={`Электроника Hi-Tech: ${hitechHave} / ${hitechCost}`}
              >
                HT −{hitechCost}
              </span>
            )}
          </div>
          {!ok && reason && <div className="text-[10px] text-[#F59E0B]">{reason}</div>}
        </button>
      </div>
    );
  };

  const renderCityBuildingRow = (cbKey: CityBuildingType) => {
    if (!city) return null;
    const sector = cbKey as AssetSector;
    const def = SECTOR_DEFS[sector];
    if (!def) return null;
    const existing = state.assets.find(
      (a) => a.cityId === city.id && a.hexId === null && a.sector === sector && a.units > 0
    );
    if (existing) {
      return renderAssetExpandButton(existing, city, cbKey);
    }
    const wallet = getOwnerWallet(city, 'state');
    const creditsHaveCents = wallet ? getWalletBalanceCents(state, wallet) : 0;
    const steelHave = Math.trunc(getWarehouseTotal(city, 'steel', 'state'));
    const hitechHave = Math.trunc(getWarehouseTotal(city, 'hitech', 'state'));

    const site = evaluateAssetSite(state, city, sector, null, riverSet);
    const openCost = hexOpenTotalCostCents(
      sector,
      0,
      getBuilderWageMultiplier(city) * getPlanetBuildCostMult(state)
    );
    const materials = checkAssetMaterialCost(
      city,
      'state',
      sector,
      openCost.starterUnits,
      true,
      state,
      city.x,
      city.y
    );
    const creditsOk = Boolean(wallet) && creditsHaveCents >= openCost.totalCents;
    const ok = site.valid && Boolean(wallet);
    const reason = !site.valid
      ? site.reason
      : !creditsOk
        ? `Недостаточно кредитов (${formatCreditsFromCents(creditsHaveCents)} / ${formatCreditsFromCents(openCost.totalCents)})`
        : materials.reason;
    return (
      <div key={cbKey}>
        {renderAssetOpenButton({
          label: `${def.name} · открыть (${openCost.starterUnits} ед.)`,
          sector,
          ok,
          reason,
          openCost,
          materials,
          creditsHaveCents,
          steelHave,
          hitechHave,
          onClick: () => {
            if (!ok) {
              pendingOpenRef.current = false;
              setActionError(reason ?? `Не удалось открыть актив: ${def.name}`);
              return;
            }
            setActionError(null);
            pendingOpenRef.current = true;
            onDispatch({ type: 'OPEN_HEX_ASSET', x: city.x, y: city.y, sector });
          },
        })}
      </div>
    );
  };

  // Clamp popup inside viewport cleanly
  const menuW = 396;
  const maxMenuH = Math.min(580, window.innerHeight - 24);
  const left = Math.min(Math.max(12, clientX + 8), window.innerWidth - menuW - 12);
  const top = Math.min(Math.max(12, clientY + 8), window.innerHeight - maxMenuH - 12);

  // Build categorized & sorted entries for City Economy or Non-City Hex
  type EconEntry =
    | { kind: 'urban_sector'; sector: AssetSector; category: BuildingUiCategory; key: string }
    | {
        kind: 'hex_building';
        bType: HexBuildingType;
        sector: AssetSector;
        category: BuildingUiCategory;
        highlight?: boolean;
        key: string;
      };

  const buildCategorizedEntries = (forCity: boolean): EconEntry[] => {
    const out: EconEntry[] = [];
    const seenHex = new Set<HexBuildingType>();

    const pushHex = (bType: HexBuildingType, highlight = false) => {
      if (seenHex.has(bType)) return;
      const sector = HEX_BUILDING_ASSET_SECTOR[bType];
      if (!sector) return;
      if (!isBuildingUnlocked(state, faction, bType)) return;
      if (!highlight && bType === 'farm' && getTileFertility(tile) <= 0) return;
      if (!highlight && bType === 'hydroponics' && !isHydroponicsSite(tile)) return;
      seenHex.add(bType);
      out.push({
        kind: 'hex_building',
        bType,
        sector,
        category: getSectorUiCategory(sector),
        highlight,
        key: `hex:${bType}`,
      });
    };

    if (forCity && city) {
      for (const sector of ['hitech_fab', 'consumer_goods_factory', 'heating_plant'] as AssetSector[]) {
        out.push({
          kind: 'urban_sector',
          sector,
          category: getSectorUiCategory(sector),
          key: `urban:${sector}`,
        });
      }
      specialBuilds.forEach((b) => pushHex(b, true));
      CITY_ECON_HEX_BUILDINGS.forEach((b) => pushHex(b, false));
    } else {
      specialBuilds.forEach((b) => pushHex(b, true));
      GENERAL_BUILDINGS.forEach((b) => pushHex(b, false));
    }

    const sortedOrder = sortSectorsForUi(out.map((e) => e.sector));
    const rank = new Map<AssetSector, number>();
    sortedOrder.forEach((s, i) => {
      if (!rank.has(s)) rank.set(s, i);
    });
    out.sort((a, b) => {
      if (Boolean(a.kind === 'hex_building' && a.highlight) !== Boolean(b.kind === 'hex_building' && b.highlight)) {
        return a.kind === 'hex_building' && a.highlight ? -1 : 1;
      }
      const ra = rank.get(a.sector) ?? 99;
      const rb = rank.get(b.sector) ?? 99;
      if (ra !== rb) return ra - rb;
      return SECTOR_DEFS[a.sector].name.localeCompare(SECTOR_DEFS[b.sector].name, 'ru');
    });
    return out;
  };

  const renderEconEntry = (entry: EconEntry, showRoadPlan: boolean) => {
    if (entry.kind === 'urban_sector' && city) {
      const sector = entry.sector;
      const existing = state.assets.find(
        (a) => a.cityId === city.id && a.hexId === null && a.sector === sector && a.units > 0
      );
      if (existing) {
        return renderAssetExpandButton(existing, city, entry.key);
      }
      const site = evaluateAssetSite(state, city, sector, null, riverSet);
      const cost = hexOpenTotalCostCents(
        sector,
        0,
        getBuilderWageMultiplier(city) * getPlanetBuildCostMult(state)
      );
      const materials = checkAssetMaterialCost(
        city,
        'state',
        sector,
        cost.starterUnits,
        true,
        state,
        city.x,
        city.y
      );
      const wallet = getOwnerWallet(city, 'state');
      const creditsHave = wallet ? getWalletBalanceCents(state, wallet) : 0;
      const steelHave = Math.trunc(getWarehouseTotal(city, 'steel', 'state'));
      const hitechHave = Math.trunc(getWarehouseTotal(city, 'hitech', 'state'));
      const ok = site.valid && Boolean(wallet);
      const reason = !site.valid
        ? site.reason
        : !wallet || creditsHave < cost.totalCents
          ? `Недостаточно кредитов (${formatCreditsFromCents(creditsHave)} / ${formatCreditsFromCents(cost.totalCents)})`
          : materials.reason;
      return (
        <div key={entry.key}>
          {renderAssetOpenButton({
            label: `${SECTOR_DEFS[sector].name} · актив`,
            sector,
            ok,
            reason,
            openCost: cost,
            materials,
            creditsHaveCents: creditsHave,
            steelHave,
            hitechHave,
            highlight: sector === 'hitech_fab',
            onClick: () => {
              if (!ok) {
                pendingOpenRef.current = false;
                setActionError(reason ?? 'Не удалось открыть актив');
                return;
              }
              setActionError(null);
              pendingOpenRef.current = true;
              onDispatch({ type: 'OPEN_HEX_ASSET', x: city.x, y: city.y, sector });
            },
          })}
        </div>
      );
    }

    if (entry.kind === 'hex_building') {
      const bType = entry.bType;
      const ownerCityForExpand =
        state.cities.find((c) => c.x === x && c.y === y && c.owner === faction) ??
        state.cities.find((c) => c.id === tile.regionCityId && c.owner === faction) ??
        state.cities.find((c) => c.owner === faction);
      const isUrban = SECTOR_DEFS[entry.sector].isUrban;
      const existing = ownerCityForExpand
        ? state.assets.find(
            (a) =>
              (isUrban
                ? a.cityId === ownerCityForExpand.id && a.hexId === null
                : a.hexId === currentHexKey) &&
              a.sector === entry.sector &&
              a.units > 0
          )
        : undefined;
      if (existing && ownerCityForExpand) {
        return renderAssetExpandButton(existing, ownerCityForExpand, entry.key);
      }
      const isDeep = bType === 'deep_extractor';
      const status = getAssetOpenStatus(bType, isDeep ? deepResource : undefined);
      return (
        <div key={entry.key} className="space-y-1">
          {isDeep && (
            <div className="px-1 pt-0.5 flex items-center gap-1 whitespace-nowrap">
              {DEEP_EXTRACTOR_RESOURCES.map((rKey) => (
                <button
                  key={rKey}
                  type="button"
                  onClick={() => setDeepResource(rKey)}
                  title={RAW_RESOURCE_META[rKey].name}
                  className={`px-2 py-0.5 rounded text-[10.5px] font-mono-tabular border ${
                    deepResource === rKey
                      ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3]'
                      : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8]'
                  }`}
                >
                  {RAW_RESOURCE_META[rKey].symbol}
                </button>
              ))}
            </div>
          )}
          {renderAssetOpenButton({
            label: HEX_BUILDING_DEFS[bType].name,
            sector: entry.sector,
            ok: status.ok,
            reason: status.reason,
            openCost: status.openCost,
            materials: status.materials,
            creditsHaveCents: status.creditsHaveCents,
            steelHave: status.steelHave,
            hitechHave: status.hitechHave,
            highlight: entry.highlight,
            showRoadPlan,
            onClick: () => openAssetForBuilding(bType, isDeep ? deepResource : undefined),
          })}
        </div>
      );
    }
    return null;
  };

  const renderRoadsSection = () => (
    <div className="space-y-1">
      <div className="px-1 flex items-center gap-1.5 text-[11px] font-semibold text-[#E08A3C]">
        <Route className="w-3 h-3" />
        <span>Протянуть дорогу (трасса)</span>
      </div>
      <div className="grid grid-cols-1 gap-1">
        {([1, 2, 3] as RoadTier[]).map((tier) => {
          const check = validateBuildRoad(state, tile, tier, faction, false, defaultMaterial);
          const roadCity = city ?? (tile.regionCityId ? state.cities.find((c) => c.id === tile.regionCityId) : state.cities.find((c) => c.owner === faction));
          const resolvedRoad = resolveRoadMaterial(
            stockpile,
            tier,
            defaultMaterial,
            privStock,
            autoProcure,
            getBuilderWageMultiplier(roadCity) * getPlanetBuildCostMult(state)
          );
          const canStart =
            check.ok || tile.owner === faction || Boolean(city && city.owner === faction);
          return (
            <button
              key={tier}
              type="button"
              disabled={!canStart}
              onClick={() => {
                onStartRoadDrag(x, y, tier, resolvedRoad.material);
                onClose();
              }}
              className="w-full px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-50 text-left transition-colors space-y-1"
            >
              <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                <span className="text-[#E6EDF3] font-medium truncate">
                  {ROAD_META[tier].name}{' '}
                  <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                    · {resolvedRoad.buildTurns} х.
                  </span>
                </span>
                <span className="font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                  Спад −{ROAD_META[tier].baseDecay} Лог.
                </span>
              </div>
              <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                <span className="w-8 shrink-0 text-[10px] text-[#EF4444]">Цена</span>
                <CostLabel cost={resolvedRoad.cost} stockpile={stockpile} compact />
                {resolvedRoad.procurementCredits > 0 && (
                  <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                    рынок +{resolvedRoad.procurementCredits} Кр
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  const isOwnedCity = Boolean(city && city.owner === faction);
  const showControls = isOwned || isOwnedCity;
  const activeEntries = showControls ? buildCategorizedEntries(isOwnedCity) : [];
  const availableSubtabs = isOwnedCity ? CITY_ECON_SUBTABS : NON_CITY_SUBTABS;
  const visibleEntries =
    subCategory === 'all' ? activeEntries : activeEntries.filter((e) => e.category === subCategory);

  const renderGroupedList = (entries: EconEntry[], showRoadPlan: boolean) => {
    if (subCategory !== 'all') {
      return (
        <div className="space-y-1">
          {entries.length === 0 ? (
            <div className="px-2 py-2 text-[11px] text-[#64748B]">
              Нет доступных построек в этой категории.
            </div>
          ) : (
            entries.map((entry) => renderEconEntry(entry, showRoadPlan))
          )}
        </div>
      );
    }

    return (
      <div className="space-y-2">
        {BUILDING_UI_CATEGORIES.map((cat) => {
          const group = entries.filter((e) => e.category === cat.id);
          if (group.length === 0) return null;
          return (
            <div key={cat.id} className="space-y-1">
              <div className="px-1 text-[10.5px] font-semibold text-[#8B98A8] border-b border-[#2A3441]/60 pb-0.5">
                {cat.label}
              </div>
              {group.map((entry) => renderEconEntry(entry, showRoadPlan))}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div
      ref={menuRef}
      style={{ left, top, width: menuW, maxHeight: maxMenuH }}
      className="fixed z-50 bg-[#182028] border border-[#2A3441] rounded-lg shadow-2xl overflow-hidden flex flex-col"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Header */}
      <div className="px-3 py-2 bg-[#141A21] border-b border-[#2A3441] flex items-center justify-between gap-2 shrink-0">
        <div className="text-xs font-semibold text-[#E6EDF3] truncate">
          {city
            ? city.name
            : village
              ? `Деревня ${village.name}`
              : getEffectiveCover(tile) !== 'none'
                ? `${TERRAIN_NAMES[tile.terrain]} · ${COVER_NAMES[getEffectiveCover(tile)]}`
                : TERRAIN_NAMES[tile.terrain]}{' '}
          <span className="font-mono-tabular text-[#8B98A8] font-normal">
            [{x}, {y}]
          </span>
          {tile.deposit && (
            <span
              className="ml-2 font-mono-tabular"
              style={{ color: RAW_RESOURCE_META[tile.deposit.type].color }}
            >
              {RAW_RESOURCE_META[tile.deposit.type].symbol}
            </span>
          )}
          {ruinsRem > 0 && <span className="ml-2 font-mono-tabular text-[#D97706]">РН</span>}
          {onRiver && <span className="ml-2 text-[#38BDF8] font-normal">· Река</span>}
          {!onRiver && onSea && <span className="ml-2 text-[#38BDF8] font-normal">· Море</span>}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-[#8B98A8] hover:text-[#E6EDF3] p-0.5"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="px-3 py-1.5 bg-[#141A21]/60 border-b border-[#2A3441] text-[10px] text-[#8B98A8] flex flex-wrap gap-x-3 gap-y-0.5 shrink-0">
        <span>Плодор. {Math.round(getTileFertility(tile) * 100)}%</span>
        <span>
          Лес ур. {getForestCoverLevel(tile)}
          {isForestTile(tile) ? ` (${Math.round(tile.forestTimber ?? 0)} др.)` : ''}
        </span>
        <span>
          Темп. {tile.temperature !== undefined ? Math.round(tile.temperature) : Math.round(seasonTemp)}°C
        </span>
        <span>Осадки {Math.round((tile.precipitation ?? planet.precipitation) * 100)}%</span>
        {hazardActive && (
          <span className="text-[#F59E0B]">
            Рад {Math.round(tileHazards.rad * 100)}% · Токс {Math.round(tileHazards.toxin * 100)}% ·
            Вулк {Math.round(tileHazards.volcanic * 100)}% · Кисл {Math.round(tileHazards.acid * 100)}%
          </span>
        )}
        <span>Вода: {waterSrc ?? `нет (${waterBlockReason})`}</span>
        <span className={farmBlockReason ? 'text-[#F87171]' : 'text-[#22C55E]'}>
          Ферма: {farmBlockReason ?? `×${openFarmMult.toFixed(2)}`}
        </span>
      </div>

      {/* Main tabs & category subtabs (wood/steel selector removed) */}
      {showControls && (
        <div className="px-2.5 py-1.5 bg-[#141A21]/90 border-b border-[#2A3441] space-y-1.5 text-[11px] shrink-0">
          {isOwnedCity && (
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => setCityBuildTab('infra')}
                className={`px-2 py-1 rounded border text-center transition-colors ${
                  cityBuildTab === 'infra'
                    ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3] font-semibold'
                    : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
                }`}
              >
                Городская инфраструктура
              </button>
              <button
                type="button"
                onClick={() => setCityBuildTab('economy')}
                className={`px-2 py-1 rounded border text-center transition-colors ${
                  cityBuildTab === 'economy'
                    ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3] font-semibold'
                    : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
                }`}
              >
                Экономика
              </button>
            </div>
          )}

          {(!isOwnedCity || cityBuildTab === 'economy') && (
            <div className="flex flex-wrap items-center justify-between gap-1">
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setSubCategory('all')}
                  className={`px-1.5 py-0.5 rounded border text-[10px] transition-colors ${
                    subCategory === 'all'
                      ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#E6EDF3] font-semibold'
                      : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
                  }`}
                >
                  Все
                </button>
                {availableSubtabs.map((catId) => {
                  const count = activeEntries.filter((e) => e.category === catId).length;
                  if (count === 0 && catId !== 'logistics_defense') return null;
                  return (
                    <button
                      key={catId}
                      type="button"
                      title={CATEGORY_LABEL_MAP.get(catId)}
                      onClick={() => setSubCategory(catId)}
                      className={`px-1.5 py-0.5 rounded border text-[10px] transition-colors ${
                        subCategory === catId
                          ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#E6EDF3] font-semibold'
                          : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
                      }`}
                    >
                      {CATEGORY_SHORT_MAP.get(catId)}
                    </button>
                  );
                })}
              </div>
              {hasHexAssets && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setBulkDetailsCommand((prev) => ({
                        expanded: false,
                        version: (prev?.version ?? 0) + 1,
                      }))
                    }
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#38BDF8] text-[9.5px] text-[#94A3B8] hover:text-[#E6EDF3] transition-colors"
                    title="Скрыть дополнительную информацию по всем активам"
                  >
                    <ChevronsDownUp className="w-2.5 h-2.5" />
                    <span>Свернуть все</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setBulkDetailsCommand((prev) => ({
                        expanded: true,
                        version: (prev?.version ?? 0) + 1,
                      }))
                    }
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#38BDF8] text-[9.5px] text-[#94A3B8] hover:text-[#E6EDF3] transition-colors"
                    title="Показать дополнительную информацию по всем активам"
                  >
                    <ChevronsUpDown className="w-2.5 h-2.5" />
                    <span>Развернуть все</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {isOwnedCity && cityBuildTab === 'infra' && hasHexAssets && (
            <div className="flex items-center justify-end gap-1">
              <button
                type="button"
                onClick={() =>
                  setBulkDetailsCommand((prev) => ({
                    expanded: false,
                    version: (prev?.version ?? 0) + 1,
                  }))
                }
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#38BDF8] text-[9.5px] text-[#94A3B8] hover:text-[#E6EDF3] transition-colors"
                title="Скрыть дополнительную информацию по всем активам"
              >
                <ChevronsDownUp className="w-2.5 h-2.5" />
                <span>Свернуть все</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setBulkDetailsCommand((prev) => ({
                    expanded: true,
                    version: (prev?.version ?? 0) + 1,
                  }))
                }
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#38BDF8] text-[9.5px] text-[#94A3B8] hover:text-[#E6EDF3] transition-colors"
                title="Показать дополнительную информацию по всем активам"
              >
                <ChevronsUpDown className="w-2.5 h-2.5" />
                <span>Развернуть все</span>
              </button>
            </div>
          )}
        </div>
      )}

      <div className="p-2 overflow-y-auto space-y-2.5 text-xs">
        {actionError && (
          <div
            role="alert"
            className="px-2.5 py-1.5 rounded border border-[#F59E0B]/60 bg-[#F59E0B]/10 text-[11px] text-[#FCA5A5]"
          >
            {actionError}
          </div>
        )}

        {/* Existing Property Assets on Hex / City */}
        {showControls && (hasHexAssets || hasHexConstructions) && (
          <PropertyAssetsPanel
            state={state}
            tile={tile}
            city={city}
            canAct
            logistics={logistics}
            hideHeader
            hideOpenList
            compact
            bulkDetailsCommand={bulkDetailsCommand}
            hideBulkDetailsControls
            onDispatch={onDispatch}
          />
        )}

        {/* Active Construction Projects on Hex */}
        {isOwned && (tile.roadProject || tile.buildingProjects.length > 0) && (
          <div className="space-y-1.5 pt-0.5">
            <div className="px-1 flex items-center gap-1.5 text-[11px] font-semibold text-[#F59E0B]">
              <Clock className="w-3 h-3" />
              <span>Идёт строительство</span>
            </div>
            {tile.roadProject && (() => {
              const rp = tile.roadProject;
              return (
                <div className="px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] space-y-0.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[#E6EDF3] truncate">
                      <Truck className="w-3 h-3 text-[#E08A3C] shrink-0" />
                      <span className="truncate">
                        {ROAD_META[rp.targetRoad ?? 1].name} · {rp.turnsDone}/{rp.turnsTotal} х.
                        {rp.materialsTotal > 0 ? ` (${rp.materialsDelivered}/${rp.materialsTotal})` : ''}
                      </span>
                    </span>
                    {rp.faction === faction && !rp.fundedByPool && (
                      <button
                        type="button"
                        onClick={() => {
                          onDispatch({
                            type: 'CANCEL_HEX_PROJECT',
                            x,
                            y,
                            projectKind: 'road',
                          });
                          onClose();
                        }}
                        className="text-[#8B98A8] hover:text-[#EF4444] shrink-0"
                      >
                        Отмена
                      </button>
                    )}
                  </div>
                  {(rp.waitingForMaterials || rp.stalledReason) && (
                    <div className="text-[10px] text-[#F59E0B] truncate">
                      {rp.stalledReason ?? 'Ожидание доставки материалов'}
                    </div>
                  )}
                </div>
              );
            })()}
            {tile.buildingProjects.map((bp) => {
              const bDef = bp.buildingType ? HEX_BUILDING_DEFS[bp.buildingType] : null;
              const title =
                bp.kind === 'upgrade' && bDef
                  ? `Модернизация: ${bDef.name} (Ур. ${bp.targetLevel})`
                  : bDef?.name ?? 'Объект';
              return (
                <div
                  key={bp.id}
                  className="px-2.5 py-1.5 rounded border border-[#E08A3C]/50 bg-[#141A21] space-y-0.5 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[#E6EDF3] truncate">
                      <Truck className="w-3 h-3 text-[#E08A3C] shrink-0" />
                      <span className="truncate">
                        {title} · {bp.turnsDone}/{bp.turnsTotal} х.
                        {bp.materialsTotal > 0 ? ` (${bp.materialsDelivered}/${bp.materialsTotal})` : ''}
                      </span>
                    </span>
                    {bp.faction === faction && !bp.fundedByPool && (
                      <button
                        type="button"
                        onClick={() => {
                          onDispatch({
                            type: 'CANCEL_HEX_PROJECT',
                            x,
                            y,
                            projectKind: 'building',
                            projectId: bp.id,
                          });
                          onClose();
                        }}
                        className="text-[#8B98A8] hover:text-[#EF4444] shrink-0"
                      >
                        Отмена
                      </button>
                    )}
                  </div>
                  {(bp.waitingForMaterials || bp.stalledReason) && (
                    <div className="text-[10px] text-[#F59E0B] truncate">
                      {bp.stalledReason ?? 'Ожидание доставки материалов'}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Roads shown under Logistics subtab or All */}
        {showControls &&
          (!isOwnedCity || cityBuildTab === 'economy') &&
          (subCategory === 'all' || subCategory === 'logistics_defense') && (
            <div className={hasHexAssets ? 'pt-1 border-t border-[#2A3441]' : ''}>
              {renderRoadsSection()}
            </div>
          )}

        {/* City Infrastructure Tab */}
        {isOwnedCity && city && cityBuildTab === 'infra' && (
          <div className="space-y-1.5 pt-1 border-t border-[#2A3441]">
            <div className="px-1 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#8B98A8]">
              <span className="flex items-center gap-1.5">
                <Building2 className="w-3 h-3 text-[#E08A3C]" />
                <span>Городская инфраструктура</span>
              </span>
              {city.construction && (
                <span className="text-[#F59E0B] font-normal">Гор. очередь занята</span>
              )}
            </div>
            {city.construction && (
              <div className="px-2.5 py-1.5 rounded border border-[#E08A3C]/50 bg-[#141A21] space-y-0.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#E6EDF3] truncate">
                    {CITY_BUILDING_DEFS[city.construction.building].name} ·{' '}
                    {city.construction.turnsDone}/{city.construction.turnsTotal} х.
                    {city.construction.materialsTotal
                      ? ` (${city.construction.materialsDelivered ?? 0}/${city.construction.materialsTotal})`
                      : ''}
                  </span>
                  {!city.construction.fundedByPrivate && onCancelCityProject && (
                    <button
                      type="button"
                      onClick={() => {
                        onCancelCityProject(city.id);
                        onClose();
                      }}
                      className="text-[#8B98A8] hover:text-[#EF4444] shrink-0"
                    >
                      Отмена
                    </button>
                  )}
                </div>
                {(city.construction.waitingForMaterials || city.construction.stalledReason) && (
                  <div className="text-[10px] text-[#F59E0B] truncate">
                    {city.construction.stalledReason ?? 'Ожидание доставки материалов'}
                  </div>
                )}
              </div>
            )}
            <div className="space-y-1.5">{CITY_INFRA_BUILDINGS.map(renderCityBuildingRow)}</div>
          </div>
        )}

        {/* City Economy Tab (categorized & sorted) */}
        {isOwnedCity && city && cityBuildTab === 'economy' && (
          <div className="space-y-2 pt-1 border-t border-[#2A3441]">
            {CITY_ECON_CITY_BUILDINGS.map(renderCityBuildingRow)}
            {renderGroupedList(visibleEntries, false)}
          </div>
        )}

        {/* Found city entry point */}
        {state.phase === 'play' && isOwned && !hasCity && !village && (
          <div className="px-1 pt-1 border-t border-[#2A3441]">
            {(() => {
              const preview = evaluateFoundCity(state, faction, x, y);
              const projects = (state.foundCityProjects ?? []).filter((p) => p.faction === faction);
              return (
                <div className="space-y-1.5">
                  {onOpenFoundCity && (
                    <button
                      type="button"
                      disabled={!preview.ok}
                      title={preview.reason ?? 'Основать новый город'}
                      onClick={() => {
                        if (!preview.ok) {
                          setActionError(preview.reason ?? 'Основание невозможно');
                          return;
                        }
                        setActionError(null);
                        onOpenFoundCity(x, y, preview.entryId);
                        onClose();
                      }}
                      className="w-full px-2.5 py-1.5 rounded border border-[#E08A3C]/60 bg-[#E08A3C]/10 hover:bg-[#E08A3C]/20 disabled:opacity-50 text-left transition-colors"
                    >
                      <div className="text-[#E6EDF3] font-medium">Основать город</div>
                      <div className="text-[10px] text-[#8B98A8]">
                        {preview.ok
                          ? `${preview.turnsTotal} х. · ${preview.population.required} чел. · сейчас ${(preview.costs.totalTreasuryNowCents / 100).toFixed(2)} Кр`
                          : preview.reason}
                      </div>
                    </button>
                  )}
                  {projects.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10.5px] font-semibold text-[#F59E0B]">
                        Активные основания ({projects.length})
                      </div>
                      {projects.map((p) => (
                        <div
                          key={p.id}
                          className="px-2 py-1 rounded border border-[#2A3441] bg-[#141A21] flex items-center justify-between gap-2 text-[10.5px]"
                        >
                          <span className="text-[#CBD5E1]">
                            [{p.x},{p.y}] · {p.turnsDone}/{p.turnsTotal} х.
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              onDispatch({ type: 'CANCEL_FOUND_CITY', projectId: p.id });
                              onClose();
                            }}
                            className="text-[#8B98A8] hover:text-[#EF4444]"
                          >
                            Отменить
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}

        {/* Non-city Hex Building Menu (categorized & sorted) */}
        {!hasCity &&
          (isOwned ? (
            <div className="space-y-2 pt-1 border-t border-[#2A3441]">
              {autoRoadPlan.neededTiles.length > 0 && (
                <div className="px-2 py-1 rounded border border-[#2A3441] bg-[#141A21] flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-[#8B98A8] shrink-0">
                    Автодорога ({autoRoadPlan.neededTiles.length} гекс.):
                  </span>
                  <CostLabel cost={autoRoadPlan.cost} stockpile={stockpile} compact />
                </div>
              )}
              {renderGroupedList(visibleEntries, true)}
            </div>
          ) : (
            <div className="px-1 pt-1 border-t border-[#2A3441] text-[11px] text-[#8B98A8]">
              Здания и дороги можно строить только на своей территории.
            </div>
          ))}
      </div>
    </div>
  );
};
