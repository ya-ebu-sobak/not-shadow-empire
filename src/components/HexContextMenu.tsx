import React, { useEffect, useRef, useState } from 'react';
import { Building2, Clock, Route, Trash2, Truck, Users, X } from 'lucide-react';
import {
  CITY_BUILDING_DEFS,
  CITY_ECON_CITY_BUILDINGS,
  CITY_ECON_HEX_BUILDINGS,
  CITY_INFRA_BUILDINGS,
  DEEP_EXTRACTOR_RESOURCES,
  HEX_BUILDING_DEFS,
  RAW_RESOURCE_META,
  ROAD_META,
  SECTOR_DEFS,
  TERRAIN_FERTILITY,
  TERRAIN_NAMES,
  getCityBuildingDemolishRefund,
  hexOpenTotalCostCents,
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
import { checkAssetMaterialCost, evaluateAssetSite, formatAssetSectorFlow } from '../game/propertyEconomy';
import { formatCreditsFromCents, getOwnerWallet, getWalletBalanceCents } from '../game/money';
import { validateBuildRoad } from '../game/reducer';
import type {
  BuildMaterial,
  CityBuildingType,
  GameAction,
  GameState,
  HexBuildingType,
  LogisticsSnapshot,
  RawResourceType,
  AssetSector,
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
  buildMaterial: BuildMaterial;
  onChangeBuildMaterial: (m: BuildMaterial) => void;
  onClose: () => void;
  onDispatch: (action: GameAction) => void;
  onBuildCity?: (cityId: string, building: CityBuildingType, material?: BuildMaterial) => void;
  onCancelCityProject?: (cityId: string) => void;
  onStartRoadDrag: (x: number, y: number, tier: RoadTier, material?: BuildMaterial) => void;
}

const HEX_BUILDING_ASSET_SECTOR: Partial<Record<HexBuildingType, AssetSector>> = {
  farm: 'farm', sawmill: 'timber', water_pump: 'water', glacier_water_pump: 'glacier_water',
  wind_catcher: 'wind_water', iron_mine: 'iron', coal_mine: 'coal', oil_derrick: 'oil',
  rare_mine: 'rare', uranium_mine: 'uranium', deep_extractor: 'deep_extractor',
  recycler: 'recycler', wood_power: 'wood_power', coal_power: 'coal_power',
  nuclear_plant: 'nuclear_plant', solar_panel: 'solar_panel', steel_mill: 'steel_mill',
  refinery: 'refinery', biofuel_plant: 'biofuel_plant', ammo_plant: 'ammo_plant',
  truck_station: 'truck_station', depot: 'depot', outpost: 'outpost',
};

const GENERAL_BUILDINGS: HexBuildingType[] = [
  'farm',
  'wind_catcher',
  'truck_station',
  'depot',
  'wood_power',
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


export const HexContextMenu: React.FC<HexContextMenuProps> = ({
  state,
  x,
  y,
  clientX,
  clientY,
  logistics,
  buildMaterial,
  onChangeBuildMaterial,
  onClose,
  onDispatch,
  onBuildCity,
  onCancelCityProject,
  onStartRoadDrag,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const pendingOpenRef = useRef(false);
  const [deepResource, setDeepResource] = useState<RawResourceType>('iron');
  const [cityBuildTab, setCityBuildTab] = useState<'infra' | 'economy'>('infra');
  const [actionError, setActionError] = useState<string | null>(null);
  const tile = state.tiles[y * state.width + x];
  const faction = state.currentFaction;
  const stockpile = state.stockpiles[faction];
  const privStock = getPrivateStockpile(state, faction);
  const autoProcure = isAutoProcureEnabled(state, faction);

  useEffect(() => {
    setActionError(null);
  }, [x, y]);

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

  if (!tile) return null;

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
    timberHave: number;
  } => {
    const sector = HEX_BUILDING_ASSET_SECTOR[building];
    if (!sector) {
      return { ok: false, reason: 'Неизвестный сектор актива', creditsHaveCents: 0, steelHave: 0, timberHave: 0 };
    }
    const ownerCity =
      state.cities.find((c) => c.x === x && c.y === y && c.owner === faction) ??
      state.cities.find((c) => c.id === tile.regionCityId && c.owner === faction) ??
      state.cities.find((c) => c.owner === faction);
    if (!ownerCity) {
      return { ok: false, reason: 'Нет города-владельца', creditsHaveCents: 0, steelHave: 0, timberHave: 0 };
    }
    const wallet = getOwnerWallet(ownerCity, 'state');
    const creditsHaveCents = wallet ? getWalletBalanceCents(state, wallet) : 0;
    const steelHave = Math.trunc(ownerCity.publicStock.derived.steel ?? 0);
    const timberHave = Math.trunc(ownerCity.publicStock.raw.timber ?? 0);
    if (state.assets.some((a) => a.hexId === hexKey(tile.x, tile.y) && a.sector === sector && a.units > 0)) {
      return {
        ok: false,
        reason: 'Актив этого сектора уже открыт на гексе',
        creditsHaveCents,
        steelHave,
        timberHave,
      };
    }
    const site = evaluateAssetSite(state, ownerCity, sector, tile, undefined, resource);
    const openCost = hexOpenTotalCostCents(sector, site.distFromCity);
    const materials = checkAssetMaterialCost(ownerCity, 'state', sector, openCost.starterUnits, true, state, tile.x, tile.y);
    if (!site.valid) {
      return {
        ok: false,
        reason: site.reason ?? 'Неподходящий гекс',
        openCost,
        materials,
        creditsHaveCents,
        steelHave,
        timberHave,
      };
    }
    const creditsOk = Boolean(wallet) && creditsHaveCents >= openCost.totalCents;
    if (!creditsOk) {
      return {
        ok: false,
        reason: `Недостаточно кредитов (${formatCreditsFromCents(creditsHaveCents)} / ${formatCreditsFromCents(openCost.totalCents)})`,
        openCost,
        materials,
        creditsHaveCents,
        steelHave,
        timberHave,
      };
    }
    return {
      ok: materials.ok,
      reason: materials.reason,
      openCost,
      materials,
      creditsHaveCents,
      steelHave,
      timberHave,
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
    timberHave: number,
    fallbackReason?: string
  ) => {
    if (!openCost) {
      return (
        <div className="text-[10px] text-[#8B98A8]">
          {fallbackReason ?? 'Недоступно'}
        </div>
      );
    }
    const creditsOk = creditsHaveCents >= openCost.totalCents;
    const steelCost = materials?.cost.steel ?? 0;
    const timberCost = materials?.cost.timber ?? 0;
    const steelOk = steelHave >= steelCost;
    const timberOk = timberHave >= timberCost;
    return (
      <div className="flex items-center gap-2 flex-wrap text-[10px] font-mono-tabular">
        <span className="text-[#8B98A8] shrink-0">Цена:</span>
        <span
          className={creditsOk ? 'text-[#E6EDF3]' : 'text-[#F87171] underline font-semibold'}
          title={`Кредиты: ${formatCreditsFromCents(creditsHaveCents)} / ${formatCreditsFromCents(openCost.totalCents)}`}
        >
          Кр −{formatCreditsFromCents(openCost.totalCents)}
        </span>
        <span
          className={steelOk ? 'text-[#CBD5E1]' : 'text-[#F87171] underline font-semibold'}
          title={`Сталь: ${steelHave} / ${steelCost}`}
        >
          Ст −{steelCost}
        </span>
        <span
          className={timberOk ? 'text-[#CBD5E1]' : 'text-[#F87171] underline font-semibold'}
          title={`Древесина: ${timberHave} / ${timberCost}`}
        >
          Др −{timberCost}
        </span>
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
    timberHave,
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
    timberHave: number;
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
        {renderAssetCostLine(openCost, materials, creditsHaveCents, steelHave, timberHave, reason)}
        {!ok && reason && openCost && (
          <div className="text-[10px] text-[#F59E0B]">{reason}</div>
        )}
        {showRoadPlan && autoRoadPlan.neededTiles.length > 0 && (
          <div className="flex items-center gap-1 flex-wrap text-[10px] text-[#94A3B8]">
            <span>Автодорога ({autoRoadPlan.neededTiles.length} гекс.):</span>
            <CostLabel cost={autoRoadPlan.cost} stockpile={stockpile} compact />
          </div>
        )}
      </button>
    );
  };

  // Clamp popup inside viewport cleanly
  const menuW = 376;
  const maxMenuH = Math.min(540, window.innerHeight - 24);
  const left = Math.min(Math.max(12, clientX + 8), window.innerWidth - menuW - 12);
  const top = Math.min(Math.max(12, clientY + 8), window.innerHeight - maxMenuH - 12);

  const isOwned = tile.owner === faction;
  const city = state.cities.find((c) => c.x === x && c.y === y) ?? null;
  const hasCity = Boolean(city);
  const village = state.villages.find((v) => v.x === x && v.y === y) ?? null;
  const riverSet = new Set(state.riverEdges);
  const onRiver = tileHasRiver(riverSet, tile.x, tile.y, state.width, state.height);
  const onSea = tileHasSeaNeighbor(state.tiles, tile.x, tile.y, state.width, state.height);
  const waterSrc = getWaterPumpSource(state, tile, riverSet);
  const ruinsRem = ruinsTotal(tile.ruins);

  const hasBuildingType = (bt: HexBuildingType) =>
    tile.buildings.some((b) => b.type === bt) ||
    tile.buildingProjects.some((p) => p.kind === 'building' && p.buildingType === bt);

  const depositExtractor = tile.deposit
    ? RAW_RESOURCE_META[tile.deposit.type].extractor
    : null;
  const forestSawmill: HexBuildingType | null =
    tile.terrain === 2 ? 'sawmill' : null;

  const specialBuilds: HexBuildingType[] = [];
  if (!hasCity) {
    if (ruinsRem > 0 && !hasBuildingType('recycler')) specialBuilds.push('recycler');
    if (depositExtractor && !hasBuildingType(depositExtractor)) specialBuilds.push(depositExtractor);
    if (waterSrc && tile.deposit?.type !== 'water' && !hasBuildingType('water_pump')) {
      specialBuilds.push('water_pump');
    }
    if (tile.terrain === 7 && !hasBuildingType('glacier_water_pump')) {
      specialBuilds.push('glacier_water_pump');
    }
    if (forestSawmill && !hasBuildingType(forestSawmill)) specialBuilds.push(forestSawmill);
  }

  const autoRoadPlan =
    isOwned && !hasCity && tile.terrain !== 0 && tile.terrain !== 6
      ? findAutoRoadPlan(state, tile.x, tile.y, faction, 'steel')
      : { pathTiles: [], neededTiles: [], cost: {} };

  const showMaterialToggle = isOwned || Boolean(city && city.owner === faction);
  const currentHexId = hexKey(tile.x, tile.y);
  const hasHexAssets = (state.assets ?? []).some((a) => {
    if (a.units <= 0) return false;
    if (city) return a.cityId === city.id && a.hexId === null;
    return a.hexId === currentHexId;
  });

  return (
    <>
      <div
      ref={menuRef}
      style={{ left, top, width: menuW, maxHeight: maxMenuH }}
      className="fixed z-50 bg-[#182028] border border-[#2A3441] rounded-lg shadow-2xl overflow-hidden flex flex-col"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Header */}
      <div className="px-3 py-2 bg-[#141A21] border-b border-[#2A3441] flex items-center justify-between gap-2 shrink-0">
        <div className="text-xs font-semibold text-[#E6EDF3] truncate">
          {city ? city.name : village ? `Деревня ${village.name}` : TERRAIN_NAMES[tile.terrain]}{' '}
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
          {ruinsRem > 0 && (
            <span className="ml-2 font-mono-tabular text-[#D97706]">РН</span>
          )}
          {onRiver && (
            <span className="ml-2 text-[#38BDF8] font-normal">· Река</span>
          )}
          {!onRiver && onSea && (
            <span className="ml-2 text-[#38BDF8] font-normal">· Море</span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-[#8B98A8] hover:text-[#E6EDF3] p-0.5"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Top Material Selector (Wood vs Steel) + City Tabs */}
      {showMaterialToggle && (
        <div className="px-3 py-1.5 bg-[#141A21]/80 border-b border-[#2A3441] space-y-1.5 text-[11px] shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#8B98A8] shrink-0">Материал стройки:</span>
            <div className="flex items-center gap-1 whitespace-nowrap">
              <button
                type="button"
                onClick={() => onChangeBuildMaterial('timber')}
                className={`px-2 py-0.5 rounded font-mono-tabular border transition-colors ${
                  buildMaterial === 'timber'
                    ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3] font-semibold'
                    : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
                }`}
                title="Строительство из древесины (в 3 раза дольше)"
              >
                Дерево (×3 х.)
              </button>
              <button
                type="button"
                onClick={() => onChangeBuildMaterial('steel')}
                className={`px-2 py-0.5 rounded font-mono-tabular border transition-colors ${
                  buildMaterial === 'steel'
                    ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3] font-semibold'
                    : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
                }`}
                title="Строительство из стали (стандартный срок)"
              >
                Сталь
              </button>
            </div>
          </div>
          {city && city.owner === faction && (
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
                Экономическая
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
        {/* Existing Property Assets on Hex / City (counts, workforce, expand, buy/sell shares) */}
        {(isOwned || Boolean(city && city.owner === faction)) && hasHexAssets && (
          <PropertyAssetsPanel
            state={state}
            tile={tile}
            city={city}
            canAct
            logistics={logistics}
            hideHeader
            hideOpenList
            compact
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

        {/* Roads -> starts continuous drag mode (owned territory only) */}
        {(isOwned || Boolean(city && city.owner === faction)) && (
          <div className={`space-y-1 ${hasHexAssets ? 'pt-1 border-t border-[#2A3441]' : ''}`}>
            <div className="px-1 flex items-center gap-1.5 text-[11px] font-semibold text-[#E08A3C]">
              <Route className="w-3 h-3" />
              <span>Протянуть дорогу (трасса)</span>
            </div>
            <div className="grid grid-cols-1 gap-1">
              {([1, 2, 3] as RoadTier[]).map((tier) => {
                const check = validateBuildRoad(state, tile, tier, faction, false, buildMaterial);
                const resolvedRoad = resolveRoadMaterial(
                  stockpile,
                  tier,
                  buildMaterial,
                  privStock,
                  autoProcure
                );
                const canStart = check.ok || tile.owner === faction || Boolean(city && city.owner === faction);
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
                          {resolvedRoad.autoSwitched && (
                            <span className="text-[#F59E0B]">
                              {' '}
                              [{resolvedRoad.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                            </span>
                          )}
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
        )}

        {/* City Infrastructure or Economy on Owned City Hex */}
        {city && city.owner === faction && (
          <div className="space-y-1.5 pt-1 border-t border-[#2A3441]">
            <div className="px-1 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#8B98A8]">
              <span className="flex items-center gap-1.5">
                <Building2 className="w-3 h-3 text-[#E08A3C]" />
                <span>
                  {cityBuildTab === 'infra' ? 'Городская инфраструктура' : 'Экономическая'}
                </span>
              </span>
              {city.construction && (
                <span className="text-[#F59E0B] font-normal">Гор. очередь занята</span>
              )}
            </div>
            {city.construction && (
              <div className="px-2.5 py-1.5 rounded border border-[#E08A3C]/50 bg-[#141A21] space-y-0.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#E6EDF3] truncate">
                    {CITY_BUILDING_DEFS[city.construction.building].name} · {city.construction.turnsDone}/{city.construction.turnsTotal} х.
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

            {(() => {
              const renderCityRow = (cbKey: CityBuildingType) => {
                const cb = CITY_BUILDING_DEFS[cbKey];
                const count = city.buildings[cbKey];
                const pendingDemolish = Math.min(count, city.pendingDemolishes?.[cbKey] ?? 0);
                const resolved = resolveBuildingMaterial(
                  stockpile,
                  cb,
                  buildMaterial,
                  {},
                  privStock,
                  autoProcure
                );
                const creditsOk = stockpile.derived.credits >= (resolved.totalCost.derived?.credits ?? 0);
                const locked = Boolean(city.construction) || !creditsOk;
                const cityPreview = getCityBuildingPreview(cbKey);
                const demolishRefund = getCityBuildingDemolishRefund(city, cbKey, 0);
                return (
                  <div
                    key={cbKey}
                    className="rounded border border-[#2A3441] bg-[#141A21] overflow-hidden"
                  >
                    <button
                      type="button"
                      disabled={locked}
                      title={cb.description}
                      onClick={() => {
                        onBuildCity?.(city.id, cbKey, resolved.material);
                        onClose();
                      }}
                      className="w-full px-2.5 py-1.5 hover:bg-[#1B242E] disabled:opacity-55 text-left transition-colors space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                        <span className="text-[#E6EDF3] font-medium truncate">
                          {cb.name}{' '}
                          <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                            ({count}) · {resolved.buildTurns} х.
                            {resolved.autoSwitched && (
                              <span className="text-[#F59E0B]">
                                {' '}
                                [{resolved.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                          <Users className="w-3 h-3 text-[#64748B]" />
                          {cityPreview.workers} раб.
                        </span>
                      </div>
                      <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                        <FlowLabel flows={cityPreview.flows} compact />
                      </div>
                      <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                        <span className="w-8 shrink-0 text-[10px] text-[#EF4444]">Цена</span>
                        <CostLabel cost={resolved.totalCost} stockpile={stockpile} compact />
                        {resolved.procurementCredits > 0 ? (
                          <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                            рынок +{resolved.procurementCredits} Кр
                          </span>
                        ) : !resolved.affordable && creditsOk ? (
                          <span className="text-[10px] text-[#F59E0B] shrink-0">
                            под заказ
                          </span>
                        ) : null}
                      </div>
                    </button>
                    {count > 0 && (
                      <div className="px-2.5 py-1 border-t border-[#2A3441]/70 bg-[#10151B] space-y-1 text-[10.5px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#8B98A8]">Построено: {count} шт.</span>
                          <button
                            type="button"
                            disabled={pendingDemolish >= count}
                            onClick={() =>
                              onDispatch({
                                type: 'DEMOLISH_CITY_BUILDING',
                                cityId: city.id,
                                building: cbKey,
                              })
                            }
                            title="Снести 1 здание на следующий ход (возврат 50% ресурсов)"
                            className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#EF4444] disabled:opacity-35 text-[#EF4444] flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Снос 50%</span>
                          </button>
                        </div>
                        {pendingDemolish > 0 && (
                          <div className="p-1.5 rounded border border-[#EF4444]/50 bg-[#EF4444]/10 space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#FCA5A5] font-medium">
                                Под снос на след. ход: {pendingDemolish} шт.
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onDispatch({
                                    type: 'CANCEL_DEMOLISH_CITY_BUILDING',
                                    cityId: city.id,
                                    building: cbKey,
                                  })
                                }
                                className="px-1.5 py-0.5 rounded border border-[#EF4444]/50 bg-[#141A21] hover:border-[#E6EDF3] text-[#E6EDF3]"
                              >
                                Отменить
                              </button>
                            </div>
                            <div className="flex items-center gap-1 flex-wrap">
                              <span className="text-[#8B98A8]">Вернётся:</span>
                              <RefundLabel cost={demolishRefund} compact />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              };

              if (cityBuildTab === 'infra') {
                return CITY_INFRA_BUILDINGS.map(renderCityRow);
              }

              const citySpecialHexBuilds: HexBuildingType[] = [];
              if (ruinsRem > 0 && !hasBuildingType('recycler')) citySpecialHexBuilds.push('recycler');
              if (depositExtractor && !hasBuildingType(depositExtractor)) {
                citySpecialHexBuilds.push(depositExtractor);
              }
              if (waterSrc && tile.deposit?.type !== 'water' && !hasBuildingType('water_pump')) {
                citySpecialHexBuilds.push('water_pump');
              }
              if (tile.terrain === 7 && !hasBuildingType('glacier_water_pump')) {
                citySpecialHexBuilds.push('glacier_water_pump');
              }
              if (forestSawmill && !hasBuildingType('sawmill')) {
                citySpecialHexBuilds.push('sawmill');
              }
              const cityEconHexList: HexBuildingType[] = [
                ...citySpecialHexBuilds,
                ...CITY_ECON_HEX_BUILDINGS,
              ].filter((bType) => Boolean(HEX_BUILDING_ASSET_SECTOR[bType]));

              return (
                <>
                  {CITY_ECON_CITY_BUILDINGS.map(renderCityRow)}
                  {(['hitech_fab', 'heating_plant'] as AssetSector[]).map((sector) => {
                    const site = evaluateAssetSite(state, city, sector, null, riverSet);
                    const cost = hexOpenTotalCostCents(sector, 0);
                    const materials = checkAssetMaterialCost(city, 'state', sector, cost.starterUnits, true, state, city.x, city.y);
                    const wallet = getOwnerWallet(city, 'state');
                    const creditsHave = wallet ? getWalletBalanceCents(state, wallet) : 0;
                    const steelHave = Math.trunc(city.publicStock.derived.steel ?? 0);
                    const timberHave = Math.trunc(city.publicStock.raw.timber ?? 0);
                    const alreadyOpen = state.assets.some((a) => a.cityId === city.id && a.hexId === null && a.sector === sector && a.units > 0);
                    const ok = site.valid && !alreadyOpen && Boolean(wallet) && creditsHave >= cost.totalCents && materials.ok;
                    const reason = alreadyOpen
                      ? 'Актив уже открыт'
                      : !site.valid
                        ? site.reason
                        : !wallet || creditsHave < cost.totalCents
                          ? `Недостаточно кредитов (${formatCreditsFromCents(creditsHave)} / ${formatCreditsFromCents(cost.totalCents)})`
                          : materials.reason;
                    return (
                      <div key={sector} className="space-y-1">
                        {renderAssetOpenButton({
                          label: `${SECTOR_DEFS[sector].name} · актив`,
                          sector,
                          ok,
                          reason,
                          openCost: cost,
                          materials,
                          creditsHaveCents: creditsHave,
                          steelHave,
                          timberHave,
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
                  })}
                  <div className="pt-1 px-1 text-[11px] font-semibold text-[#8B98A8]">
                    Экономические объекты в городе
                  </div>
                  {cityEconHexList.map((bType) => {
                    if (!isBuildingUnlocked(state, faction, bType)) return null;
                    const isDeep = bType === 'deep_extractor';
                    const sector = HEX_BUILDING_ASSET_SECTOR[bType];
                    if (!sector) return null;
                    const status = getAssetOpenStatus(bType, isDeep ? deepResource : undefined);
                    return (
                      <div key={bType} className="space-y-1">
                        {isDeep && (
                          <div className="px-1 pt-1 flex items-center gap-1 whitespace-nowrap">
                            {DEEP_EXTRACTOR_RESOURCES.map((rKey) => (
                              <button key={rKey} type="button" onClick={() => setDeepResource(rKey)} title={RAW_RESOURCE_META[rKey].name}
                                className={`px-2 py-0.5 rounded text-[10.5px] font-mono-tabular border ${
                                  deepResource === rKey ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3]' : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8]'
                                }`}>{RAW_RESOURCE_META[rKey].symbol}</button>
                            ))}
                          </div>
                        )}
                        {renderAssetOpenButton({
                          label: HEX_BUILDING_DEFS[bType].name,
                          sector,
                          ok: status.ok,
                          reason: status.reason,
                          openCost: status.openCost,
                          materials: status.materials,
                          creditsHaveCents: status.creditsHaveCents,
                          steelHave: status.steelHave,
                          timberHave: status.timberHave,
                          onClick: () => openAssetForBuilding(bType, isDeep ? deepResource : undefined),
                        })}
                      </div>
                    );
                  })}
                </>
              );
            })()}
          </div>
        )}

        {/* Resource Extractor / Sawmill / Ruins Recycler / River & Sea Water Pump */}
        {isOwned && specialBuilds.length > 0 && (
          <div className="space-y-1 pt-1 border-t border-[#2A3441]">
            <div className="px-1 text-[11px] font-semibold text-[#8B98A8]">
              {hasCity ? 'Разбор городских руин' : 'Добыча ресурсов и разбор руин'}
            </div>
            {specialBuilds.filter((bType) => Boolean(HEX_BUILDING_ASSET_SECTOR[bType])).map((bType) => {
              const isDeep = bType === 'deep_extractor';
              const sector = HEX_BUILDING_ASSET_SECTOR[bType];
              if (!sector) return null;
              const status = getAssetOpenStatus(bType, isDeep ? deepResource : undefined);
              return (
                <div key={bType} className="space-y-1">
                  {isDeep && <div className="px-1 pt-1 flex items-center gap-1 whitespace-nowrap">
                    {DEEP_EXTRACTOR_RESOURCES.map((rKey) => <button key={rKey} type="button"
                      onClick={() => setDeepResource(rKey)} title={RAW_RESOURCE_META[rKey].name}
                      className={`px-2 py-0.5 rounded text-[10.5px] font-mono-tabular border ${
                        deepResource === rKey ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3]' : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8]'
                      }`}>{RAW_RESOURCE_META[rKey].symbol}</button>)}
                  </div>}
                  {renderAssetOpenButton({
                    label: HEX_BUILDING_DEFS[bType].name,
                    sector,
                    ok: status.ok,
                    reason: status.reason,
                    openCost: status.openCost,
                    materials: status.materials,
                    creditsHaveCents: status.creditsHaveCents,
                    steelHave: status.steelHave,
                    timberHave: status.timberHave,
                    highlight: true,
                    showRoadPlan: true,
                    onClick: () => openAssetForBuilding(bType, isDeep ? deepResource : undefined),
                  })}
                </div>
              );
            })}
          </div>
        )}

        {/* General Controlled Territory Buildings */}
        {!hasCity && (
          isOwned ? (
            <div className="space-y-1 pt-1 border-t border-[#2A3441]">
              <div className="px-1 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#8B98A8]">
                <span>Строительство на гексе</span>
                {autoRoadPlan.neededTiles.length > 0 && (
                  <span className="font-mono-tabular text-[10px] text-[#E08A3C]">
                    + автодорога ({autoRoadPlan.neededTiles.length} гекс.)
                  </span>
                )}
              </div>
              {autoRoadPlan.neededTiles.length > 0 && (
                <div className="px-2 py-1 rounded border border-[#2A3441] bg-[#141A21] flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-[#8B98A8] shrink-0">Дорога к сети:</span>
                  <CostLabel cost={autoRoadPlan.cost} stockpile={stockpile} compact />
                </div>
              )}
              {GENERAL_BUILDINGS.filter((bType) => Boolean(HEX_BUILDING_ASSET_SECTOR[bType])).map((bType) => {
                if (bType === 'farm' && TERRAIN_FERTILITY[tile.terrain] <= 0) return null;
                if (!isBuildingUnlocked(state, faction, bType)) return null;
                const isDeep = bType === 'deep_extractor';
                const sector = HEX_BUILDING_ASSET_SECTOR[bType];
                if (!sector) return null;
                const status = getAssetOpenStatus(bType, isDeep ? deepResource : undefined);
                return (
                  <div key={bType} className="space-y-1">
                    {isDeep && <div className="px-1 pt-1 flex items-center gap-1 whitespace-nowrap">
                      {DEEP_EXTRACTOR_RESOURCES.map((rKey) => <button key={rKey} type="button"
                        onClick={() => setDeepResource(rKey)} title={RAW_RESOURCE_META[rKey].name}
                        className={`px-2 py-0.5 rounded text-[10.5px] font-mono-tabular border ${
                          deepResource === rKey ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3]' : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8]'
                        }`}>{RAW_RESOURCE_META[rKey].symbol}</button>)}
                    </div>}
                    {renderAssetOpenButton({
                      label: HEX_BUILDING_DEFS[bType].name,
                      sector,
                      ok: status.ok,
                      reason: status.reason,
                      openCost: status.openCost,
                      materials: status.materials,
                      creditsHaveCents: status.creditsHaveCents,
                      steelHave: status.steelHave,
                      timberHave: status.timberHave,
                      onClick: () => openAssetForBuilding(bType, isDeep ? deepResource : undefined),
                    })}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="px-1 pt-1 border-t border-[#2A3441] text-[11px] text-[#8B98A8]">
              Здания и дороги можно строить только на своей территории.
            </div>
          )
        )}
      </div>
      </div>
    </>
  );
};
