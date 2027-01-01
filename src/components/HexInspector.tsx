import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  ChevronDown,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Droplets,
  Flame,
  Landmark,
  Package,
  Pause,
  Play,
  Route,
  Trash2,
  TrendingUp,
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
  CIV_TIER_META,
  getSectorUiCategory,
  type BuildingUiCategory,
  CRITICAL_RESOURCES,
  DEEP_EXTRACTOR_RESOURCES,
  DIFFICULTY_LABELS,
  FACTION_NAMES,
  HEX_BUILDING_DEFS,
  HQ_LIMIT,
  HQ_MAX_ATTACHED,
  HQ_SURCHARGE,
  INCOME_TAX_MAX,
  INCOME_TAX_STEPS,
  LABOR_WAGE_SWITCH_CAP_PCT,
  MAX_SPECIALIST_WAGE_CENTS_PER_1K,
  MAX_WORKER_WAGE_CENTS_PER_1K,
  MIN_SPECIALIST_WAGE_CENTS_PER_1K,
  MIN_WORKER_WAGE_CENTS_PER_1K,
  OWNER_LABELS,
  WAGE_MANUAL_STEP_LARGE_CENTS,
  WAGE_MANUAL_STEP_SMALL_CENTS,
  PHYSICAL_RESOURCE_KEYS,
  RAW_RESOURCE_META,
  ROAD_META,
  SALES_TAX_MAX,
  SALES_TAX_STEPS,
  TAX_STEP_LARGE,
  TAX_STEP_SMALL,
  SECTOR_DEFS,
  STAGES_AT_FULL_AP,
  SUBSIDY_PER_TURN_STEPS,
  TERRAIN_NAMES,
  UNIT_CHASSIS_LIST,
  UNIT_DEFS,
  WORKFORCE_PARTICIPATION,
  addResourceCosts,
  getCityBuildingDemolishRefund,
  getCityBuildingRate,
  getCityPhysicalMarketPrice,
  getFactionColor,
  getFactionName,
  getPhysicalResourceCategory,
  getPhysicalResourceName,
  getPhysicalResourceShort,
  getResourceMarketPrice,
  getSectorStaffingMix,
  getStockpileMaxPhysicalEntry,
  getStockpilePhysicalTotal,
  getStockpilePhysicalValue,
  isRaiderOwner,
} from '../game/constants';
import {
  computeDetection,
  deterministicUnitHash,
  getEntrenchCap,
  getUnitCmdEff,
  isUnitExposed,
} from '../game/combat';
import {
  getAllFactionModels,
  getLatestFactionModels,
  getModelStepsCost,
  getPopulationForSize,
  getRefitCost,
  getUnitMaxAp,
  getUnitModel,
  getUnitPocketSupplyCost,
  roundToStep,
} from '../game/design';
import {
  computeNeutralEconomy,
  formatPop,
  getActiveCityBuildings,
  getCityBuildingPreview,
  getPrivateStockpile,
  getVillageTradePartnerMap,
  getWaterPumpSource,
  isAutoProcureEnabled,
  isBuildingUnlocked,
  resolveBuildingMaterial,
  resolveCostWithProcurement,
  resolveRoadMaterial,
  ruinsTotal,
} from '../game/economy';
import {
  getNeighbors,
  hasAnyRoadEdge,
  hexDistance,
  hexKey,
  tileHasRiver,
  tileHasSeaNeighbor,
} from '../game/hexMath';
import { getBuilderWageMultiplier } from '../game/wages';
import {
  getCurrentSeasonTemperature,
  getOpenFarmMultiplier,
  getPlanetBuildCostMult,
  hasUsableSurfaceWater,
} from '../game/planet/modifiers';
import {
  COVER_NAMES,
  getEffectiveCover,
  getForestCoverLevel,
  getTileFertility,
  isForestTile,
  isHydroponicsSite,
  isIceCoverTile,
  isLiquidTile,
  isTilePassable,
} from '../game/terrainModel';
import {
  findAutoRoadPlan,
  getCityInboundInTransit,
  getCityOutboundInTransit,
  getCityPrivateCapacity,
  getCityPublicCapacity,
} from '../game/logistics';
import {
  getRaiderResupplyTurnsLeft,
  getRaiderSupplyCap,
  getRaiderSupplyFrac,
} from '../game/raiders';
import { validateBuildRoad } from '../game/reducer';
import { evaluateFoundCity } from '../game/foundCityEvaluation';
import { getReserveAmount } from '../game/reserves';
import {
  PriceSparkline,
  formatMarketTooltip,
  getMarketPressureInfo,
  getPriceDeltaInfo,
} from './PriceSparkline';
import { getCityHousingPopCap } from '../game/propertyEconomy';
import { ensureCityClasses } from '../game/money';
import {
  clampSpecialistWageCents,
  clampWorkerWageCents,
  getClassWageRateCents,
  getPublicClassWageRateCents,
  getWageGapPct,
  isPublicWageMarket,
} from '../game/wages';
import {
  OWNER_STOCK_ORDER,
  fromStockUnits,
  getWarehousePeakEntry,
  getWarehousePhysicalTotal,
  getWarehouseQty,
  getWarehouseTotal,
} from '../game/warehouse';
import { PropertyAssetsPanel } from './PropertyAssetsPanel';
import type {
  BuildMaterial,
  CityBuildingType,
  EconomyBreakdown,
  GameAction,
  GameState,
  HexBuildingType,
  LogisticsSnapshot,
  PhysicalResourceKey,
  RawResourceType,
  RoadTier,
} from '../game/types';
import { CostLabel, FlowLabel, RefundLabel } from './CostLabel';

interface HexInspectorProps {
  state: GameState;
  selectedHex: [number, number] | null;
  selectedUnitIds: number[];
  viewerFaction: number;
  canAct: boolean;
  logistics: LogisticsSnapshot;
  economy: EconomyBreakdown;
  visible: Set<string>;
  onSelectUnits?: (unitIds: number[], focusHex?: [number, number]) => void;
  onDispatch: (action: GameAction) => void;
  onStartRoadDrag?: (x: number, y: number, tier: RoadTier, material?: BuildMaterial) => void;
  onOpenFoundCity?: (x: number, y: number, entryId?: string) => void;
}

const RICHNESS_LABELS = ['', 'Скудное (×0.45)', 'Обычное (×1.0)', 'Богатое (×2.1)'];

function stepValue<T extends number>(arr: readonly T[], current: number, dir: -1 | 1): T {
  const idx = arr.findIndex((v) => v >= current);
  const curIdx = idx === -1 ? arr.length - 1 : idx;
  const nextIdx = Math.max(0, Math.min(arr.length - 1, curIdx + dir));
  return arr[nextIdx];
}

function formatTurnCount(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word = mod10 === 1 && mod100 !== 11 ? 'ход' : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'хода' : 'ходов';
  return `${count} ${word}`;
}

function statBarColor(val: number): string {
  if (val >= 65) return 'bg-[#22C55E]';
  if (val >= 40) return 'bg-[#F59E0B]';
  return 'bg-[#EF4444]';
}

export const HexInspector: React.FC<HexInspectorProps> = ({
  state,
  selectedHex,
  selectedUnitIds,
  viewerFaction,
  canAct,
  logistics,
  economy,
  visible,
  onSelectUnits,
  onDispatch,
  onStartRoadDrag,
  onOpenFoundCity,
}) => {
  const [deepResource, setDeepResource] = useState<RawResourceType>('iron');
  const [cityTab, setCityTab] = useState<'info' | 'infra' | 'economy' | 'army'>('info');
  const [econSubTab, setEconSubTab] = useState<BuildingUiCategory | 'all'>('all');
  const [econBulkDetailsCmd, setEconBulkDetailsCmd] = useState<{
    expanded: boolean;
    version: number;
  } | null>(null);
  const [allAssetsOpen, setAllAssetsOpen] = useState(true);
  const [recruitAsHq, setRecruitAsHq] = useState(false);
  const [showAllCityRes, setShowAllCityRes] = useState(false);
  const [showAllCityPrices, setShowAllCityPrices] = useState(false);

  const selectedUnitsList = state.units.filter(
    (u) => selectedUnitIds.includes(u.id) && u.carriedBy === null
  );

  const inspectedTile = selectedHex
    ? state.tiles[selectedHex[1] * state.width + selectedHex[0]]
    : null;
  const inspectedRegionCity = inspectedTile?.regionCityId
    ? state.cities.find((c) => c.id === inspectedTile.regionCityId) ?? null
    : null;
  const needsNeutralEco = Boolean(
    inspectedTile &&
      inspectedTile.owner === -1 &&
      (inspectedTile.buildings.length > 0 ||
        state.assets.some((a) => a.hexId === hexKey(inspectedTile.x, inspectedTile.y) && a.units > 0)) &&
      inspectedRegionCity?.owner === -1
  );
  const neutralEco = useMemo(
    () => (needsNeutralEco ? computeNeutralEconomy(state) : null),
    [needsNeutralEco, state]
  );

  if (!selectedHex) {
    return (
      <aside className="w-[352px] lg:w-[376px] shrink-0 bg-[#182028] border-l border-[#2A3441] flex flex-col h-full overflow-y-auto">
        <div className="p-4 border-b border-[#2A3441]">
          <h2 className="text-sm font-semibold text-[#E6EDF3]">Тактический инспектор</h2>
          <p className="text-xs text-[#8B98A8] mt-1 leading-relaxed">
            ЛКМ (или рамка / Shift+ЛКМ) — выбор гекса или нескольких отрядов. ПКМ — движение/атака, меню застройки или перетягивание карты (когда отряды не выбраны).
          </p>
          <div className="mt-2 text-[11px] text-[#8B98A8] space-y-1">
            <div>
              Сезон {((state.seasonIndex ?? 0) % Math.max(1, state.planet.seasons)) + 1}/
              {state.planet.seasons}: {Math.round(getCurrentSeasonTemperature(state.planet, state.seasonIndex ?? 0))}°C
            </div>
            <div>
              Открытая ферма: ×{getOpenFarmMultiplier(state, { terrain: 1, cover: 'none', fertility: 1, hazards: { rad: 0, toxin: 0, volcanic: 0, acid: 0 } }).toFixed(2)}
              {' · '}СЭС ×{state.planet.solarEfficiency.toFixed(2)}
            </div>
          </div>
        </div>

        <div className="p-4 border-b border-[#2A3441] space-y-2 text-xs">
          <div className="font-semibold text-[#E6EDF3]">Экономика и уклад</div>
          <div className="text-[#8B98A8] leading-relaxed">
            • На руинах городов строятся Утилизаторы — они дают кредиты, железо, нефть и редкоземельные.
          </div>
          <div className="text-[#8B98A8] leading-relaxed">
            • Тир города зависит от числа и разнообразия служб: он открывает высокий УЖ, но требует угля и топлива.
          </div>
          <div className="text-[#8B98A8] leading-relaxed">
            • Реки вдоль границ гексов бесплатно питают города и фермы, а водокачки качают из них воду в склад.
          </div>
        </div>

        <div className="p-4 space-y-2 flex-1">
          <div className="text-xs font-semibold text-[#E6EDF3]">Журнал событий</div>
          {state.log.length === 0 ? (
            <div className="text-xs text-[#64748B]">Событий пока нет.</div>
          ) : (
            <ul className="space-y-1.5 text-xs text-[#8B98A8]">
              {[...state.log].reverse().map((entry, idx) => (
                <li key={idx} className="pb-1.5 border-b border-[#2A3441]/50 last:border-b-0">
                  {entry}
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    );
  }

  const [hx, hy] = selectedHex;
  const k = hexKey(hx, hy);
  const tile = state.tiles[hy * state.width + hx];
  const village = state.villages.find((v) => v.x === hx && v.y === hy);
  const isVisible = visible.has(k) || tile.owner === viewerFaction || Boolean(village);
  const city = state.cities.find((c) => c.x === hx && c.y === hy);
  const regionCity = tile.regionCityId
    ? state.cities.find((c) => c.id === tile.regionCityId) ?? null
    : null;
  const detMap = computeDetection(state, viewerFaction);
  const unitOnTile = state.units.find(
    (u) =>
      u.carriedBy === null &&
      u.x === hx &&
      u.y === hy &&
      (u.owner === viewerFaction || (detMap.get(u.id)?.level ?? 0) >= 1)
  );
  const activeUnit =
    (selectedUnitIds.length > 0
      ? state.units.find(
          (u) =>
            selectedUnitIds.includes(u.id) &&
            u.carriedBy === null &&
            u.x === hx &&
            u.y === hy &&
            (u.owner === viewerFaction || (detMap.get(u.id)?.level ?? 0) >= 1)
        ) ??
        state.units.find(
          (u) =>
            u.id === selectedUnitIds[0] &&
            u.carriedBy === null &&
            (u.owner === viewerFaction || (detMap.get(u.id)?.level ?? 0) >= 1)
        )
      : undefined) ?? unitOnTile;

  const logi = logistics.hexes[k];
  const stockpile = state.stockpiles[state.currentFaction];
  const privStock = getPrivateStockpile(state, state.currentFaction);
  const autoProcure = isAutoProcureEnabled(state, state.currentFaction);
  const isOwnedByCurrent = tile.owner === state.currentFaction;

  const riverSet = new Set(state.riverEdges);
  const onRiver = tileHasRiver(riverSet, tile.x, tile.y, state.width, state.height);
  const onSea = tileHasSeaNeighbor(state.tiles, tile.x, tile.y, state.width, state.height);
  const waterPumpSrc = getWaterPumpSource(state, tile, riverSet);
  const ruinsRem = ruinsTotal(tile.ruins);
  const hasRecyclerAsset = state.assets.some((a) => a.hexId === k && a.sector === 'recycler' && a.units > 0);

  const autoRoadPlan =
    canAct &&
    isOwnedByCurrent &&
    !city &&
    isTilePassable(tile)
      ? findAutoRoadPlan(state, tile.x, tile.y, state.currentFaction, 'steel')
      : { pathTiles: [], neededTiles: [], cost: {} };

  const regSnap = city
    ? economy.regions.find((r) => r.cityId === city.id) ?? null
    : regionCity
      ? economy.regions.find((r) => r.cityId === regionCity.id) ?? null
      : null;

  const waterFarmBonus = economy.waterRatio >= 1 ? 1.3 : 0.85;
  const planet = state.planet;
  const seasonTemp = getCurrentSeasonTemperature(planet, state.seasonIndex ?? 0);
  const tileHazards = tile.hazards ?? { rad: 0, toxin: 0, volcanic: 0, acid: 0 };
  const hazardActive =
    tileHazards.rad > 0.01 ||
    tileHazards.toxin > 0.01 ||
    tileHazards.volcanic > 0.01 ||
    tileHazards.acid > 0.01;
  const openFarmMult = getOpenFarmMultiplier(state, tile);
  const farmBlockReason = isLiquidTile(tile)
    ? 'жидкая поверхность'
    : !isTilePassable(tile)
      ? 'непроходимый рельеф'
      : tile.ruins
        ? 'руины на гексе'
        : planet.waterQuality === 'toxic'
          ? 'токсичная вода блокирует открытую ферму'
          : getTileFertility(tile) <= 0
            ? 'нет плодородной почвы'
            : openFarmMult <= 0
              ? 'условия среды блокируют открытую ферму'
              : null;
  const hydroSiteOk = isHydroponicsSite(tile) && !tile.ruins;
  const waterBlockReason = waterPumpSrc
    ? null
    : planet.atmosphere === 'none'
      ? 'вакуум: открытой воды нет'
      : !hasUsableSurfaceWater(planet)
        ? 'нет пригодной поверхностной воды'
        : tile.frozen
          ? 'поверхность замёрзла'
          : tile.deposit?.type === 'water'
            ? 'водоносный слой исчерпан'
            : 'нет реки, моря или водоносного слоя';

  const villageHasRoadNear = village
    ? hasAnyRoadEdge(state.roadEdges, village.x, village.y, state.width, state.height) ||
      getNeighbors(village.x, village.y, state.width, state.height).some(([nx, ny]) =>
        hasAnyRoadEdge(state.roadEdges, nx, ny, state.width, state.height)
      )
    : false;
  const villagePartnerCity = village
    ? getVillageTradePartnerMap(state).get(village.id) ?? null
    : null;

  return (
    <aside className="w-[352px] lg:w-[376px] shrink-0 bg-[#182028] border-l border-[#2A3441] flex flex-col h-full overflow-y-auto">
      {selectedUnitsList.length > 1 && (
        <div className="p-3.5 border-b border-[#2A3441] bg-[#16202A] space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#38BDF8]">
              Выбрано отрядов: {selectedUnitsList.length}
            </span>
            {onSelectUnits && (
              <button
                type="button"
                onClick={() => onSelectUnits([])}
                className="text-[11px] text-[#8B98A8] hover:text-[#E6EDF3]"
              >
                Снять выбор
              </button>
            )}
          </div>
          <div className="text-[10.5px] text-[#8B98A8]">
            ПКМ по гексу или врагу — общий приказ группе. Shift+ЛКМ — добавить/убрать отряд.
          </div>
          <div className="space-y-1 max-h-36 overflow-y-auto">
            {selectedUnitsList.map((su) => {
              const sm = getUnitModel(state, su);
              return (
                <button
                  key={su.id}
                  type="button"
                  onClick={() => onSelectUnits?.([su.id], [su.x, su.y])}
                  className="w-full px-2 py-1 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#38BDF8] flex items-center justify-between gap-2 text-[11px] text-left"
                >
                  <span className="text-[#E6EDF3] truncate">
                    {su.isHq ? '★ ' : ''}
                    {sm.name} #{su.id}
                  </span>
                  <span className="font-mono-tabular text-[#8B98A8] shrink-0">
                    {su.size}/{sm.fullSize} · ОД {su.mv.toFixed(1)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Hex Header */}
      <div className="p-4 border-b border-[#2A3441]">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#E6EDF3]">
            {city
              ? city.name
              : village
                ? `Деревня ${village.name}`
                : getEffectiveCover(tile) !== 'none'
                  ? `${TERRAIN_NAMES[tile.terrain]} · ${COVER_NAMES[getEffectiveCover(tile)]}`
                  : TERRAIN_NAMES[tile.terrain]}
          </h2>
          <span className="font-mono-tabular text-xs text-[#8B98A8]">
            [{hx}, {hy}]
          </span>
        </div>
        <div className="mt-1 text-xs text-[#8B98A8] flex flex-wrap items-center gap-x-2">
          <span>
            {tile.owner >= 0
              ? FACTION_NAMES[tile.owner]
              : village
                ? 'Вне контроля (вольное поселение)'
                : 'Нейтральная зона'}
          </span>
          {regionCity && !city && (
            <>
              <span>·</span>
              <span>Регион {regionCity.name}</span>
            </>
          )}
          <span>·</span>
          <span>{ROAD_META[tile.road].name}</span>
          <span>·</span>
          <span>
            Сезон {((state.seasonIndex ?? 0) % Math.max(1, planet.seasons)) + 1}/{planet.seasons} ({Math.round(seasonTemp)}°C)
          </span>
          {getTileFertility(tile) > 0 && (
            <>
              <span>·</span>
              <span>Плодор. {Math.round(getTileFertility(tile) * 100)}%</span>
            </>
          )}
          {onRiver && (
            <>
              <span>·</span>
              <span className="text-[#38BDF8]">Река у края</span>
            </>
          )}
          {!onRiver && onSea && !isLiquidTile(tile) && (
            <>
              <span>·</span>
              <span className="text-[#38BDF8]">Берег моря</span>
            </>
          )}
          {ruinsRem > 0 && (
            <>
              <span>·</span>
              <span className="text-[#D97706]">Руины</span>
            </>
          )}
          {isForestTile(tile) && (tile.forestMaxTimber ?? 0) > 0 && (() => {
            const cur = Math.round(tile.forestTimber ?? 0);
            const max = Math.round(tile.forestMaxTimber ?? 0);
            const pct = max > 0 ? Math.round((cur / max) * 100) : 0;
            const regen = cur > 0 ? (max * 0.005).toFixed(1) : '0';
            return (
              <>
                <span>·</span>
                <span
                  className={cur > 0 ? 'text-[#86EFAC]' : 'text-[#94A3B8]'}
                  title={cur > 0 ? `Восстановление: +${regen}/ход (0.5%)` : 'Лес полностью вырублен, восстановление остановлено'}
                >
                  Лес {cur}/{max} ({pct}%{cur > 0 ? `, +${regen}/х` : ''})
                </span>
              </>
            );
          })()}
        </div>
      </div>

      {/* Natural conditions / environment passport */}
      <div className="p-4 border-b border-[#2A3441] space-y-1.5 text-[11px]">
        <div className="text-xs font-semibold text-[#E6EDF3]">Природные условия</div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono-tabular text-[10.5px] text-[#8B98A8]">
          <div>Температура: {tile.temperature !== undefined ? `${Math.round(tile.temperature)}°C` : `${Math.round(seasonTemp)}°C`}</div>
          <div>Осадки: {Math.round((tile.precipitation ?? planet.precipitation) * 100)}%</div>
          <div>Влажность: {Math.round((tile.moisture ?? planet.moisture) * 100)}%</div>
          <div>Плодородие: {Math.round(getTileFertility(tile) * 100)}%</div>
          <div>Покров: {COVER_NAMES[getEffectiveCover(tile)]}</div>
          <div>
            Лес: ур. {getForestCoverLevel(tile)}
            {isForestTile(tile) ? ` · ${Math.round(tile.forestTimber ?? 0)} др.` : ''}
          </div>
          {tile.frozen && <div className="text-[#7DD3FC]">Замёрзшая поверхность</div>}
          {tile.shape === 'dry_channel' && <div>Сухое русло</div>}
          {tile.shape === 'lake' && <div>Озеро</div>}
        </div>
        {hazardActive && (
          <div className="text-[10.5px] font-mono-tabular text-[#F59E0B]">
            Опасности: рад {Math.round(tileHazards.rad * 100)}% · токс {Math.round(tileHazards.toxin * 100)}% ·
            вулк {Math.round(tileHazards.volcanic * 100)}% · кисл {Math.round(tileHazards.acid * 100)}%
          </div>
        )}
        <div className="text-[10.5px] text-[#8B98A8] space-y-0.5">
          <div>
            Вода: {waterPumpSrc ? `источник (${waterPumpSrc})` : `нет — ${waterBlockReason}`}
          </div>
          <div>
            Открытая ферма:{' '}
            {farmBlockReason ? (
              <span className="text-[#F87171]">{farmBlockReason}</span>
            ) : (
              <span className="text-[#22C55E]">×{openFarmMult.toFixed(2)}</span>
            )}
          </div>
          <div>
            Гидропоника:{' '}
            {hydroSiteOk ? (
              <span className="text-[#22C55E]">площадка пригодна</span>
            ) : (
              <span className="text-[#8B98A8]">нужен проходимый равнинный/холмистый гекс без руин</span>
            )}
          </div>
          {(planet.rhl > 0.01 || planet.bhl > 0.01) && (
            <div className="text-[#F59E0B]">
              Фон планеты: радиация {Math.round(planet.rhl * 100)}% · био-угроза {Math.round(planet.bhl * 100)}%
            </div>
          )}
        </div>
      </div>

      {/* Found city & active founding projects */}
      {state.phase === 'play' && (
        <div className="p-3 border-b border-[#2A3441] space-y-2">
          {canAct && isOwnedByCurrent && !city && !village && onOpenFoundCity && (() => {
            const preview = evaluateFoundCity(state, state.currentFaction, hx, hy);
            return (
              <button
                type="button"
                disabled={!preview.ok}
                title={preview.reason ?? 'Основать новый город'}
                onClick={() => {
                  if (preview.ok) onOpenFoundCity(hx, hy, preview.entryId);
                }}
                className="w-full px-3 py-2 rounded border border-[#E08A3C]/60 bg-[#E08A3C]/10 hover:bg-[#E08A3C]/20 disabled:opacity-50 text-left"
              >
                <div className="text-xs font-semibold text-[#E6EDF3]">Основать город</div>
                <div className="text-[10.5px] text-[#8B98A8]">
                  {preview.ok
                    ? `${preview.turnsTotal} х. · ${preview.population.required} чел. · ${(preview.costs.totalTreasuryNowCents / 100).toFixed(2)} Кр`
                    : preview.reason}
                </div>
              </button>
            );
          })()}
          {(() => {
            const projects = (state.foundCityProjects ?? []).filter(
              (p) => p.faction === state.currentFaction
            );
            if (projects.length === 0) return null;
            return (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-[#F59E0B]">
                  Активные основания городов
                </div>
                {projects.map((p) => (
                  <div
                    key={p.id}
                    className="px-2 py-1 rounded border border-[#2A3441] bg-[#141A21] flex items-center justify-between gap-2 text-[10.5px]"
                  >
                    <span className="text-[#CBD5E1]">
                      [{p.x},{p.y}] · {p.turnsDone}/{p.turnsTotal} х.
                    </span>
                    {canAct && (
                      <button
                        type="button"
                        onClick={() =>
                          onDispatch({ type: 'CANCEL_FOUND_CITY', projectId: p.id })
                        }
                        className="text-[#8B98A8] hover:text-[#EF4444]"
                      >
                        Отменить
                      </button>
                    )}
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      )}

      {/* Fogged info */}
      {!isVisible && (
        <div className="p-4 text-xs text-[#8B98A8]">
          Сектор скрыт туманом войны. Продвиньте отряды или постройте форпост для разведки.
        </div>
      )}

      {isVisible && (
        <>
          {/* Free Village Panel */}
          {village && (
            <div className="p-4 border-b border-[#2A3441] space-y-2.5 bg-[#1B242E]">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-[#E6EDF3]">
                  <Users className="w-3.5 h-3.5 text-[#D4A373]" />
                  <span>{tile.owner >= 0 ? 'Поселение (под контролем)' : 'Свободная деревня'}</span>
                </span>
                <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
                  {formatPop(village.pop)} чел.
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                  <div className="text-[#8B98A8]">Уровень жизни</div>
                  <div className="font-mono-tabular font-semibold text-[#E6EDF3]">
                    {village.qol}/100
                  </div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                  <div className="text-[#8B98A8]">Связь дорогой</div>
                  <div
                    className={`font-semibold ${
                      villageHasRoadNear ? 'text-[#22C55E]' : 'text-[#8B98A8]'
                    }`}
                  >
                    {villageHasRoadNear ? 'Есть (+дальность)' : 'Нет (R=9)'}
                  </div>
                </div>
              </div>
              <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2">
                <span className="text-[#8B98A8]">Автоторговля (частн.):</span>
                <span className={villagePartnerCity ? 'text-[#22C55E] font-medium' : 'text-[#8B98A8]'}>
                  {villagePartnerCity ? `с г. ${villagePartnerCity.name}` : 'Вне торгового радиуса'}
                </span>
              </div>
              <div className="text-[11px] text-[#8B98A8] leading-relaxed">
                {village.lastMigrationOut > 0 ? (
                  <span className="text-[#22C55E]">
                    Отток за ход: −{formatPop(village.lastMigrationOut)} чел. → {village.lastTargetCityName}
                  </span>
                ) : (
                  <span>
                    Миграции нет. Создайте вакансии в городе и подведите дорогу рядом с деревней, чтобы люди переселялись.
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Unit Block */}
          {activeUnit && activeUnit.x === hx && activeUnit.y === hy && (() => {
            const detInfo = detMap.get(activeUnit.id);
            const isMaskedIntel =
              activeUnit.owner !== viewerFaction && (detInfo?.level ?? 0) === 1;
            const model = getUnitModel(state, activeUnit);

            if (isMaskedIntel) {
              const h = deterministicUnitHash(activeUnit.id, state.turn, viewerFaction);
              const lo = roundToStep(
                activeUnit.size * (0.65 + h * 0.15),
                model.step,
                model.step,
                model.fullSize
              );
              const hi = roundToStep(
                Math.max(lo + model.step, activeUnit.size * (1.15 + h * 0.2)),
                model.step,
                model.step,
                model.fullSize
              );
              return (
                <div className="p-4 border-b border-[#2A3441] space-y-2 bg-[#1B242E]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#E6EDF3]">
                      Контакт [?]: {UNIT_DEFS[activeUnit.type].name}
                    </span>
                    <span className="font-mono-tabular text-xs text-[#F59E0B]">
                      ~{lo}–{hi}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#8B98A8]">
                    Принадлежность: {getFactionName(activeUnit.owner, state.banditGangs)}
                  </div>
                  <div className="text-[11px] text-[#8B98A8] leading-relaxed">
                    Частичная разведка ({detInfo?.reconScore ?? 0} / маскир. {detInfo?.conceal ?? 1}). Подведите разведчиков или штаб ближе для раскрытия точной численности и модели.
                  </div>
                </div>
              );
            }

            const isRaider = isRaiderOwner(activeUnit.owner);
            const maxAp = getUnitMaxAp(activeUnit, model);
            const stageCost = maxAp / STAGES_AT_FULL_AP;
            const estStages = activeUnit.mv > 0.01 ? Math.ceil(activeUnit.mv / stageCost) : 0;
            const entrenchCap = getEntrenchCap(tile, model);
            const cmdEff = getUnitCmdEff(state, activeUnit);
            const inSupply = isRaider
              ? activeUnit.food > 0.01 && (model.fuelPerMove <= 0 || activeUnit.fuel > 0.01)
              : (logistics.hexes[k]?.inSupply ?? false);
            const exposed = isUnitExposed(state, activeUnit, inSupply);
            const supCap = isRaider
              ? getRaiderSupplyCap(model, activeUnit)
              : Number(
                  (model.supplyCapacity * (activeUnit.size / Math.max(1, model.fullSize))).toFixed(1)
                );
            const raiderSupplyPct = isRaider
              ? Math.round(getRaiderSupplyFrac(model, activeUnit) * 100)
              : 0;
            const raiderTurnsLeft =
              isRaider && activeUnit.raiderResupplying
                ? getRaiderResupplyTurnsLeft(model, activeUnit)
                : 0;
            const stepsNow = Math.round(activeUnit.size / Math.max(1, model.step));
            const stepsFull = Math.round(model.fullSize / Math.max(1, model.step));

            const isOwnActive = canAct && activeUnit.owner === state.currentFaction;
            const linkedHq =
              activeUnit.hqId !== null
                ? state.units.find((h) => h.id === activeUnit.hqId && h.isHq) ?? null
                : null;
            const attachedSubs = activeUnit.isHq
              ? state.units.filter((u) => activeUnit.attachedIds.includes(u.id))
              : [];
            const availableHqs =
              isOwnActive && !activeUnit.isHq
                ? state.units.filter(
                    (h) =>
                      h.isHq &&
                      h.owner === activeUnit.owner &&
                      h.carriedBy === null &&
                      h.id !== activeUnit.hqId &&
                      h.attachedIds.length < HQ_MAX_ATTACHED
                  )
                : [];

            const mergeTargets =
              isOwnActive && !activeUnit.isHq && activeUnit.cargoUnitId === null
                ? state.units.filter((t) => {
                    if (
                      t.id === activeUnit.id ||
                      t.owner !== activeUnit.owner ||
                      t.carriedBy !== null ||
                      t.modelId !== activeUnit.modelId ||
                      hexDistance(activeUnit.x, activeUnit.y, t.x, t.y, state.width) > 1
                    ) {
                      return false;
                    }
                    return t.size < model.fullSize;
                  })
                : [];

            const inOwnCity = state.cities.some(
              (c) => c.x === activeUnit.x && c.y === activeUnit.y && c.owner === activeUnit.owner
            );
            const refitCandidates =
              isOwnActive && inOwnCity && !activeUnit.attacked
                ? getAllFactionModels(state, activeUnit.owner).filter(
                    (m) => m.chassis === activeUnit.type && m.id !== activeUnit.modelId
                  )
                : [];

            return (
              <div className="p-4 border-b border-[#2A3441] space-y-2.5 bg-[#1B242E]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#E6EDF3] truncate">
                      {activeUnit.isHq ? '★ Штаб · ' : ''}
                      {model.name}{' '}
                      <span className="font-mono-tabular text-[10.5px] text-[#8B98A8] font-normal">
                        Mk.{model.designVersion}
                      </span>
                    </div>
                    <div className="text-[10.5px] font-mono-tabular text-[#8B98A8] mt-0.5">
                      Состав: <span className="text-[#E6EDF3] font-semibold">{activeUnit.size}/{model.fullSize}</span> ({stepsNow}/{stepsFull} ш.)
                      {activeUnit.owner !== viewerFaction && (
                        <span
                          style={
                            isRaider
                              ? { color: getFactionColor(activeUnit.owner, state.banditGangs) }
                              : undefined
                          }
                          className={isRaider ? '' : 'text-[#8B98A8]'}
                        >
                          {' · '}
                          {getFactionName(activeUnit.owner, state.banditGangs)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-right font-mono-tabular shrink-0">
                    <div className="text-xs font-semibold text-[#E6EDF3]">
                      ОД {activeUnit.mv.toFixed(1)}/{maxAp}
                    </div>
                    <div className="text-[10px] text-[#64748B]">
                      {estStages} ст. ({stageCost.toFixed(1)}/ст.)
                    </div>
                  </div>
                </div>

                {/* Morale / Readiness / Experience / Entrenchment */}
                <div className="grid grid-cols-4 gap-1.5 text-[10.5px] font-mono-tabular">
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                    <div className="text-[#64748B] text-[9.5px]">Мораль</div>
                    <div className={activeUnit.morale < 40 ? 'text-[#EF4444] font-semibold' : 'text-[#22C55E] font-semibold'}>
                      {Math.round(activeUnit.morale)}%
                    </div>
                  </div>
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                    <div className="text-[#64748B] text-[9.5px]">Боегот.</div>
                    <div className={activeUnit.readiness < 15 ? 'text-[#EF4444] font-semibold' : 'text-[#E6EDF3] font-semibold'}>
                      {Math.round(activeUnit.readiness)}%
                    </div>
                  </div>
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                    <div className="text-[#64748B] text-[9.5px]">Опыт</div>
                    <div className="text-[#E08A3C] font-semibold">
                      {Math.round(activeUnit.experience)}
                    </div>
                  </div>
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                    <div className="text-[#64748B] text-[9.5px]">Окопы</div>
                    <div className="text-[#E6EDF3] font-semibold">
                      {activeUnit.entrenchment}/{entrenchCap}
                    </div>
                  </div>
                </div>

                {/* Combat stats & Supply buffers */}
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-2 space-y-1 text-[10.5px] font-mono-tabular">
                  <div className="flex items-center justify-between">
                    <span className="text-[#8B98A8]">
                      Атк {model.softAtk}/{model.hardAtk} · Прб {model.penetration} · Брн {model.armor > 0 ? model.armor : `${Math.round(model.softArmor * 100)}%`}
                    </span>
                    <span className="text-[#CBD5E1]">
                      Дл {model.range} · Рзв {model.recon}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-1 border-t border-[#2A3441]/60">
                    <span className="text-[#CBD5E1]">
                      Еда {activeUnit.food.toFixed(1)} · БП {activeUnit.ammo.toFixed(1)}
                      {model.fuelPerMove > 0 ? ` · Топл ${activeUnit.fuel.toFixed(1)}` : ''} /{supCap}
                    </span>
                    {isRaider ? (
                      <span
                        className={
                          activeUnit.raiderResupplying
                            ? 'text-[#F59E0B]'
                            : inSupply
                              ? 'text-[#22C55E]'
                              : 'text-[#EF4444]'
                        }
                      >
                        {activeUnit.raiderResupplying
                          ? `Пополнение (~${raiderTurnsLeft} х.)`
                          : inSupply
                            ? `Снабж. ${raiderSupplyPct}%`
                            : 'Вне снабж.'}
                      </span>
                    ) : (
                      <span className={inSupply ? 'text-[#22C55E]' : 'text-[#EF4444]'}>
                        {inSupply ? 'Снабж. OK' : 'Вне снабж.'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Status Alerts */}
                {(activeUnit.morale < 40 || activeUnit.readiness < 15 || activeUnit.breakthrough === 2 || exposed) && (
                  <div className="space-y-1 text-[10.5px]">
                    {activeUnit.morale < 40 && (
                      <div className="text-[#F59E0B] flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>Отряд подавлен (мораль &lt; 40%): штраф прорыва</span>
                      </div>
                    )}
                    {activeUnit.readiness < 15 && (
                      <div className="text-[#EF4444] flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>Боеготовность &lt; 15%: не может атаковать</span>
                      </div>
                    )}
                    {activeUnit.breakthrough === 2 && (
                      <div className="text-[#22C55E]">Развитие прорыва (+2 ОД получено в бою)</div>
                    )}
                    {exposed && (
                      <div className="text-[#EF4444] flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>Уязвим к ПТ (броня в прорыве без пехоты/снабжения: ×1.5 урон)</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Command & HQ Block / Raider Supply Status */}
                {isRaider ? (
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-2 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="text-[#8B98A8]">Режим отряда:</span>
                      <span
                        className="font-semibold"
                        style={{
                          color: activeUnit.raiderResupplying
                            ? '#F59E0B'
                            : getFactionColor(activeUnit.owner, state.banditGangs),
                        }}
                      >
                        {activeUnit.raiderResupplying
                          ? `Стоянка · пополнение (~${raiderTurnsLeft} х.)`
                          : `В походе (${raiderSupplyPct}% запаса)`}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#64748B]">
                      Тяготеет к деревням, соперничает с другими бандами и уходит в новые земли при истощении припасов.
                    </div>
                  </div>
                ) : (
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-2 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#8B98A8]">
                      Управление:{' '}
                      <span className={`font-mono-tabular font-semibold ${cmdEff >= 0.85 ? 'text-[#22C55E]' : cmdEff >= 0.75 ? 'text-[#F59E0B]' : 'text-[#EF4444]'}`}>
                        {Math.round(cmdEff * 100)}%
                      </span>
                    </span>
                    {!activeUnit.isHq && (
                      <span className="text-[10.5px] text-[#64748B]">
                        {linkedHq
                          ? `Штаб #${linkedHq.id} (${hexDistance(activeUnit.x, activeUnit.y, linkedHq.x, linkedHq.y, state.width)} г.)`
                          : 'Без штаба'}
                      </span>
                    )}
                  </div>

                  {activeUnit.isHq && (
                    <div className="space-y-1 pt-1 border-t border-[#2A3441]/60">
                      <div className="text-[10.5px] text-[#8B98A8] flex justify-between">
                        <span>Приписанные отряды:</span>
                        <span className="font-mono-tabular text-[#FACC15]">
                          {attachedSubs.length}/{HQ_MAX_ATTACHED}
                        </span>
                      </div>
                      {attachedSubs.length === 0 ? (
                        <div className="text-[10px] text-[#64748B]">
                          Выберите отряд и нажмите «В штаб» (или перетяните Alt+ЛКМ на штаб) для привязки.
                        </div>
                      ) : (
                        <div className="space-y-1">
                          {attachedSubs.map((sub) => {
                            const sm = getUnitModel(state, sub);
                            const dist = hexDistance(activeUnit.x, activeUnit.y, sub.x, sub.y, state.width);
                            const se = Math.round(getUnitCmdEff(state, sub) * 100);
                            return (
                              <div key={sub.id} className="flex items-center justify-between gap-2 text-[10.5px]">
                                <span className="text-[#E6EDF3] truncate">
                                  {sm.name} ({dist} г. · {se}%)
                                </span>
                                {isOwnActive && (
                                  <button
                                    type="button"
                                    onClick={() => onDispatch({ type: 'DETACH_UNIT', unitId: sub.id })}
                                    className="px-1.5 py-0.5 rounded border border-[#2A3441] text-[#F87171] hover:border-[#EF4444] shrink-0"
                                  >
                                    Откреп.
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {isOwnActive && !activeUnit.isHq && (
                    <div className="space-y-1 pt-1 border-t border-[#2A3441]/60">
                      {linkedHq && (
                        <button
                          type="button"
                          onClick={() => onDispatch({ type: 'DETACH_UNIT', unitId: activeUnit.id })}
                          className="w-full py-1 px-2 rounded border border-[#2A3441] bg-[#182028] hover:border-[#EF4444] text-[10.5px] text-[#F87171]"
                        >
                          Открепиться от штаба #{linkedHq.id}
                        </button>
                      )}
                      {availableHqs.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {availableHqs.map((hq) => (
                            <button
                              key={hq.id}
                              type="button"
                              onClick={() =>
                                onDispatch({ type: 'ATTACH_UNIT', unitId: activeUnit.id, hqId: hq.id })
                              }
                              className="px-2 py-1 rounded border border-[#2A3441] bg-[#182028] hover:border-[#FACC15] text-[10.5px] text-[#E6EDF3]"
                            >
                              В штаб #{hq.id} ({hexDistance(activeUnit.x, activeUnit.y, hq.x, hq.y, state.width)} г. · {hq.attachedIds.length}/{HQ_MAX_ATTACHED})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                )}

                {/* Merge Units */}
                {mergeTargets.length > 0 && (
                  <div className="space-y-1">
                    {mergeTargets.map((target) => (
                      <button
                        key={target.id}
                        type="button"
                        onClick={() =>
                          onDispatch({
                            type: 'MERGE_UNITS',
                            fromId: activeUnit.id,
                            toId: target.id,
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] text-[11px] text-[#E6EDF3] text-left"
                      >
                        Объединить с #{target.id} ({target.size}/{model.fullSize})
                      </button>
                    ))}
                  </div>
                )}

                {/* Refit in Own City */}
                {refitCandidates.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-[#2A3441]/70">
                    <div className="text-[10.5px] text-[#8B98A8]">
                      Переоснащение в городе (−15 боегот.):
                    </div>
                    {refitCandidates.map((nm) => {
                      const rCost = getRefitCost(model, nm, activeUnit.size);
                      const refitCity =
                        state.cities.find(
                          (c) =>
                            c.x === activeUnit.x &&
                            c.y === activeUnit.y &&
                            c.owner === activeUnit.owner
                        ) ??
                        inspectedRegionCity ??
                        undefined;
                      const proc = resolveCostWithProcurement(
                        stockpile,
                        privStock,
                        rCost,
                        autoProcure,
                        refitCity
                      );
                      return (
                        <button
                          key={nm.id}
                          type="button"
                          disabled={!proc.affordable}
                          onClick={() =>
                            onDispatch({
                              type: 'REFIT_UNIT',
                              unitId: activeUnit.id,
                              newModelId: nm.id,
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-50 text-left space-y-0.5"
                        >
                          <div className="text-[11px] font-medium text-[#E6EDF3]">
                            → {nm.name} (Mk.{nm.designVersion})
                          </div>
                          <CostLabel cost={rCost} stockpile={stockpile} compact />
                        </button>
                      );
                    })}
                  </div>
                )}

                {isOwnActive && activeUnit.type === 'art' && (() => {
                  const artTargets = state.units.filter((other) => {
                    if (other.owner === activeUnit.owner || other.carriedBy !== null) return false;
                    const det = detMap.get(other.id);
                    if ((det?.level ?? 0) < 1) return false;
                    return hexDistance(activeUnit.x, activeUnit.y, other.x, other.y, state.width) <= model.range;
                  });
                  const canShoot = activeUnit.mv > 0.001 && activeUnit.ammo > 0.01 && activeUnit.readiness >= 15;
                  return (
                    <div className="pt-1 space-y-1.5 border-t border-[#2A3441]/70">
                      <div className="text-[11px] font-medium text-[#E08A3C]">
                        Артиллерийский обстрел (дист. ≤ {model.range}, без вступления в бой)
                      </div>
                      <div className="text-[10px] text-[#8B98A8]">
                        Без ответных потерь, если у обстреливаемой цели нет артиллерии.
                      </div>
                      {artTargets.length === 0 ? (
                        <div className="text-[10.5px] text-[#64748B]">
                          В радиусе обстрела обнаруженных целей нет.
                        </div>
                      ) : (
                        <div className="space-y-1">
                          {artTargets.map((tgt) => {
                            const detLevel = detMap.get(tgt.id)?.level ?? 0;
                            const tgtModel = getUnitModel(state, tgt);
                            const hasArt = detLevel === 2 && tgt.type === 'art';
                            const d = hexDistance(activeUnit.x, activeUnit.y, tgt.x, tgt.y, state.width);
                            return (
                              <div
                                key={tgt.id}
                                className="px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] flex items-center justify-between gap-2 text-[11px]"
                              >
                                <div className="min-w-0">
                                  <div className="text-[#E6EDF3] truncate">
                                    {detLevel === 2 ? tgtModel.name : `${UNIT_DEFS[tgt.type].name} [?]`} [{tgt.x},{tgt.y}]
                                  </div>
                                  <div className={`text-[10px] ${hasArt ? 'text-[#F59E0B]' : 'text-[#22C55E]'}`}>
                                    {d} г. · {hasArt ? 'Контрбатарейный ответ!' : 'Потери 0 (нет артиллерии)'}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={!canShoot}
                                  onClick={() =>
                                    onDispatch({
                                      type: 'ATTACK_UNIT',
                                      attackerId: activeUnit.id,
                                      defenderId: tgt.id,
                                    })
                                  }
                                  className="px-2 py-1 rounded bg-[#E08A3C] text-[#0F1419] font-semibold text-[10.5px] hover:bg-[#EB9B52] disabled:opacity-40 shrink-0"
                                >
                                  Обстрелять
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

              </div>
            );
          })()}

          {/* Logistics Hex Telemetry */}
          {tile.owner === viewerFaction && logi && (() => {
            const localEntries = Object.entries(tile.localStock ?? {}).filter(
              ([, v]) => (v ?? 0) > 0.05
            ) as [PhysicalResourceKey, number][];
            const nodeKindLabel =
              logi.supplyNodeKind === 'city'
                ? 'Город'
                : logi.supplyNodeKind === 'hq'
                  ? 'Штаб'
                  : logi.supplyNodeKind === 'depot'
                    ? 'Депо'
                    : logi.supplyNodeKind === 'outpost'
                      ? 'Форпост'
                      : null;
            return (
              <div className="p-4 border-b border-[#2A3441] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#E6EDF3]">Логистика сектора</span>
                  <span
                    className={`font-mono-tabular text-xs font-semibold ${
                      logi.availableLis <= 0
                        ? 'text-[#EF4444]'
                        : logi.isBottleneck
                          ? 'text-[#F59E0B]'
                          : 'text-[#22C55E]'
                    }`}
                  >
                    {Math.round(logi.efficiency * 100)}% поток
                    {logi.loadRatio !== undefined && logi.availableLis > 0
                      ? ` · нагр. ${Math.round(logi.loadRatio * 100)}%`
                      : ''}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-xs">
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                    <div className="text-[#8B98A8] text-[10px]">Пропускн.</div>
                    <div className="font-mono-tabular font-semibold text-[#E6EDF3]">
                      {logi.availableLis}
                    </div>
                  </div>
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                    <div className="text-[#8B98A8] text-[10px]">От столицы</div>
                    <div
                      className={`font-mono-tabular font-semibold ${
                        logi.storageDeliveryLis <= 0 ? 'text-[#EF4444]' : 'text-[#22C55E]'
                      }`}
                    >
                      {logi.storageDeliveryLis}
                    </div>
                  </div>
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                    <div className="text-[#8B98A8] text-[10px]">Нагрузка</div>
                    <div
                      className={`font-mono-tabular font-semibold ${
                        logi.isBottleneck ? 'text-[#EF4444]' : 'text-[#E6EDF3]'
                      }`}
                    >
                      {logi.usedLis}
                    </div>
                  </div>
                </div>
                {nodeKindLabel && (
                  <div className="text-[11px] text-[#8B98A8] flex items-center justify-between">
                    <span>Узел снабжения:</span>
                    <span className="font-medium text-[#38BDF8]">{nodeKindLabel}</span>
                  </div>
                )}
                {localEntries.length > 0 && (
                  <div className="p-2 rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 space-y-1">
                    <div className="text-[10.5px] font-medium text-[#F59E0B]">
                      Буфер на объекте (ожидает вывоза по сети):
                    </div>
                    <div className="flex flex-wrap gap-1.5 font-mono-tabular text-[10.5px] text-[#E6EDF3]">
                      {localEntries.map(([rk, amt]) => (
                        <span
                          key={rk}
                          className="px-1.5 py-0.5 rounded bg-[#141A21] border border-[#2A3441]"
                        >
                          {getPhysicalResourceShort(rk)}: {amt.toFixed(1)}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {logi.supplyRouteCut && (
                  <div className="flex items-start gap-1.5 text-[11px] text-[#EF4444]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>Маршрут снабжения перерезан: грузы и подвоз заблокированы.</span>
                  </div>
                )}
                {tile.road === 0 && !city && (
                  <div className="flex items-start gap-1.5 text-[11px] text-[#F59E0B]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      Бездорожье: логистика резко ослаблена (дальность 3–4 гекса). Протяните дорогу.
                    </span>
                  </div>
                )}
                {logi.isBottleneck && (
                  <div className="flex items-start gap-1.5 text-[11px] text-[#F59E0B]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>Узкое место! Улучшите дорогу или постройте рядом Автобазу.</span>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Property Ownership Assets & Equity Shares (non-city hexes only; cities manage assets inside their tabs) */}
          {!city && (
            <div className="p-3 border-b border-[#2A3441]">
              <PropertyAssetsPanel
                state={state}
                tile={tile}
                city={null}
                canAct={canAct && isOwnedByCurrent}
                logistics={logistics}
                onDispatch={onDispatch}
              />
            </div>
          )}

          {/* Active Construction Projects on Hex */}
          {(tile.roadProject || tile.buildingProjects.length > 0) && (
            <div className="p-4 border-b border-[#2A3441] space-y-2.5 bg-[#1B242E]">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F59E0B]">
                <Clock className="w-3.5 h-3.5" />
                <span>Идёт строительство</span>
              </div>

              {tile.roadProject && (() => {
                const rp = tile.roadProject;
                const matPct = rp.materialsTotal > 0 ? Math.min(100, Math.round((rp.materialsDelivered / rp.materialsTotal) * 100)) : 100;
                const stalled =
                  Boolean(rp.waitingForMaterials || rp.stalledReason) ||
                  (!rp.engineerCarried &&
                    !rp.fundedByPool &&
                    (logi?.storageDeliveryLis ?? 0) <= 0 &&
                    rp.materialsDelivered < rp.materialsTotal);
                const reqEntries = Object.entries(rp.requiredMaterials ?? {}).filter(
                  ([, v]) => (v ?? 0) > 0
                ) as [PhysicalResourceKey, number][];
                return (
                  <div className="p-2.5 rounded border border-[#2A3441] bg-[#141A21] space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#E6EDF3]">
                        {ROAD_META[rp.targetRoad ?? 1].name}
                        {rp.ownership === 'private' && (
                          <span className="ml-1.5 text-[11px] text-[#FACC15]">(частн.)</span>
                        )}
                      </span>
                      {canAct && rp.faction === state.currentFaction && !rp.fundedByPool && (
                        <button
                          type="button"
                          onClick={() =>
                            onDispatch({
                              type: 'CANCEL_HEX_PROJECT',
                              x: hx,
                              y: hy,
                              projectKind: 'road',
                            })
                          }
                          className="text-[#8B98A8] hover:text-[#EF4444] flex items-center gap-0.5 text-[11px]"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Отмена</span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#8B98A8]">
                      <span className="flex items-center gap-1">
                        <Truck className="w-3 h-3 text-[#E08A3C]" />
                        {rp.fundedByPool
                          ? 'Региональный пул (подрядчик)'
                          : `Доставка: ${rp.materialsDelivered}/${rp.materialsTotal}`}
                      </span>
                      <span className="font-mono-tabular text-[#E6EDF3]">
                        Ход {rp.turnsDone}/{rp.turnsTotal}
                      </span>
                    </div>
                    {reqEntries.length > 0 && !rp.fundedByPool && (
                      <div className="flex flex-wrap gap-1.5 text-[10px] font-mono-tabular text-[#8B98A8]">
                        {reqEntries.map(([rk, need]) => {
                          const deliv = rp.deliveredMaterials?.[rk] ?? 0;
                          const res = rp.reservedMaterials?.[rk] ?? 0;
                          return (
                            <span
                              key={rk}
                              className={deliv >= need ? 'text-[#22C55E]' : 'text-[#CBD5E1]'}
                            >
                              {getPhysicalResourceShort(rk)} {Math.round(deliv)}/{need}
                              {res > deliv ? ` (рез.${Math.round(res)})` : ''}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    <div className="h-1.5 rounded bg-[#232D38] overflow-hidden">
                      <div
                        className={`h-full ${stalled ? 'bg-[#EF4444]' : rp.ownership === 'private' ? 'bg-[#FACC15]' : 'bg-[#22C55E]'}`}
                        style={{ width: `${matPct}%` }}
                      />
                    </div>
                    {(rp.waitingForMaterials || rp.stalledReason) && (
                      <div className="text-[10.5px] text-[#F59E0B]">
                        {rp.stalledReason ?? 'Ожидание подвоза материалов со склада сектора'}
                      </div>
                    )}
                  </div>
                );
              })()}

              {tile.buildingProjects.map((bp) => {
                const bDef = bp.buildingType ? HEX_BUILDING_DEFS[bp.buildingType] : null;
                const matPct = bp.materialsTotal > 0 ? Math.min(100, Math.round((bp.materialsDelivered / bp.materialsTotal) * 100)) : 100;
                const stalled =
                  Boolean(bp.waitingForMaterials || bp.stalledReason) ||
                  (!bp.fundedByPool &&
                    (logi?.storageDeliveryLis ?? 0) <= 0 &&
                    bp.materialsDelivered < bp.materialsTotal);
                const title =
                  bp.kind === 'upgrade' && bDef
                    ? `Модернизация: ${bDef.name} (Ур. ${bp.targetLevel})`
                    : bDef?.name ?? 'Объект';
                const reqEntries = Object.entries(bp.requiredMaterials ?? {}).filter(
                  ([, v]) => (v ?? 0) > 0
                ) as [PhysicalResourceKey, number][];
                return (
                  <div key={bp.id} className="p-2.5 rounded border border-[#2A3441] bg-[#141A21] space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#E6EDF3]">
                        {title}
                        {bp.material && (
                          <span className="ml-1.5 text-[10px] text-[#8B98A8]">
                            (сталь)
                          </span>
                        )}
                        {bp.ownership === 'private' && (
                          <span className="ml-1.5 text-[11px] text-[#FACC15]">(частн.)</span>
                        )}
                      </span>
                      {canAct && bp.faction === state.currentFaction && !bp.fundedByPool && (
                        <button
                          type="button"
                          onClick={() =>
                            onDispatch({
                              type: 'CANCEL_HEX_PROJECT',
                              x: hx,
                              y: hy,
                              projectKind: 'building',
                              projectId: bp.id,
                            })
                          }
                          className="text-[#8B98A8] hover:text-[#EF4444] flex items-center gap-0.5 text-[11px]"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Отмена</span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#8B98A8]">
                      <span className="flex items-center gap-1">
                        <Truck className="w-3 h-3 text-[#E08A3C]" />
                        {bp.fundedByPool
                          ? 'Региональный пул (подрядчик)'
                          : `Доставка: ${bp.materialsDelivered}/${bp.materialsTotal}`}
                      </span>
                      <span className="font-mono-tabular text-[#E6EDF3]">
                        Ход {bp.turnsDone}/{bp.turnsTotal}
                      </span>
                    </div>
                    {reqEntries.length > 0 && !bp.fundedByPool && (
                      <div className="flex flex-wrap gap-1.5 text-[10px] font-mono-tabular text-[#8B98A8]">
                        {reqEntries.map(([rk, need]) => {
                          const deliv = bp.deliveredMaterials?.[rk] ?? 0;
                          const res = bp.reservedMaterials?.[rk] ?? 0;
                          return (
                            <span
                              key={rk}
                              className={deliv >= need ? 'text-[#22C55E]' : 'text-[#CBD5E1]'}
                            >
                              {getPhysicalResourceShort(rk)} {Math.round(deliv)}/{need}
                              {res > deliv ? ` (рез.${Math.round(res)})` : ''}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    <div className="h-1.5 rounded bg-[#232D38] overflow-hidden">
                      <div
                        className={`h-full ${
                          stalled ? 'bg-[#EF4444]' : bp.ownership === 'private' ? 'bg-[#FACC15]' : 'bg-[#22C55E]'
                        }`}
                        style={{ width: `${matPct}%` }}
                      />
                    </div>
                    {(bp.waitingForMaterials || bp.stalledReason) && (
                      <div className="text-[10.5px] text-[#F59E0B]">
                        {bp.stalledReason ?? 'Ожидание подвоза материалов со склада сектора'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Road Construction Section */}
          {canAct && isOwnedByCurrent && !city && isTilePassable(tile) && (
            <div className="p-4 border-b border-[#2A3441] space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#E6EDF3]">
                <Route className="w-3.5 h-3.5 text-[#E08A3C]" />
                <span>Протянуть дорогу</span>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {([1, 2, 3] as RoadTier[]).map((tier) => {
                  const check = validateBuildRoad(
                    state,
                    tile,
                    tier,
                    state.currentFaction,
                    false,
                    'steel'
                  );
                  const roadCity = tile.regionCityId
                    ? state.cities.find((c) => c.id === tile.regionCityId)
                    : state.cities.find((c) => c.owner === state.currentFaction);
                  const resolvedRoad = resolveRoadMaterial(
                    stockpile,
                    tier,
                    'steel',
                    privStock,
                    autoProcure,
                    getBuilderWageMultiplier(roadCity) * getPlanetBuildCostMult(state)
                  );
                  const canStart = check.ok || tile.owner === state.currentFaction;
                  return (
                    <button
                      key={tier}
                      type="button"
                      disabled={!canStart}
                      onClick={() => {
                        if (onStartRoadDrag) onStartRoadDrag(hx, hy, tier, resolvedRoad.material);
                        else
                          onDispatch({
                            type: 'BUILD_ROAD',
                            x: hx,
                            y: hy,
                            tier,
                            material: resolvedRoad.material,
                          });
                      }}
                      className="w-full px-3 py-2 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                        <span className="text-xs font-medium text-[#E6EDF3] truncate">
                          {ROAD_META[tier].name}{' '}
                          <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                            · {resolvedRoad.buildTurns} х.
                            {resolvedRoad.autoSwitched && (
                              <span className="text-[#F59E0B]">
                                {' '}
                                [авто: Сталь]
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                          Спад −{ROAD_META[tier].baseDecay} Лог.
                        </span>
                      </div>
                      <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                        <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Цена</span>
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

          {/* Ruins Deposit & Recycler on open map (for cities, displayed inside Info tab) */}
          {!city && tile.ruins && (ruinsRem > 0 || hasRecyclerAsset || tile.buildings.some((b) => b.type === 'recycler')) && (
            <div className="p-4 border-b border-[#2A3441] space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rotate-45 inline-block bg-[#D97706]" />
                  <span className="text-xs font-semibold text-[#E6EDF3]">
                    {city ? 'Городские руины (РН)' : 'Древние руины (РН)'}
                  </span>
                </div>
                <span className="font-mono-tabular text-xs text-[#8B98A8]">
                  {ruinsRem} / {tile.ruins.maxTotal}
                </span>
              </div>

              <div className="grid grid-cols-4 gap-1.5 text-[11px] font-mono-tabular">
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">Кред</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.credits ?? 0).toFixed(0)}</div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">Сталь</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.steel ?? 0).toFixed(0)}</div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">Железо</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.iron ?? 0).toFixed(0)}</div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">Топл</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.fuel ?? 0).toFixed(0)}</div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">La</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.rare ?? 0).toFixed(0)}</div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">H₂O</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.water ?? 0).toFixed(0)}</div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">Еда</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.food ?? 0).toFixed(0)}</div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">HiTech</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.hitech ?? 0).toFixed(0)}</div>
                </div>
              </div>

              {canAct && isOwnedByCurrent && ruinsRem > 0 && !city && (
                <div className="text-[10.5px] text-[#8B98A8] pt-1">
                  Разборка руин открывается через панель «Активы гекса».
                </div>
              )}
            </div>
          )}

          {/* River / Coast Water Access (when no water deposit on hex) */}
          {!city && isTilePassable(tile) && (onRiver || onSea) && tile.deposit?.type !== 'water' && (
            <div className="p-4 border-b border-[#2A3441] space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-[#E6EDF3]">
                  <Droplets className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <span>{onRiver ? 'Река вдоль границы' : 'Выход к морю'}</span>
                </span>
                <span className="font-mono-tabular text-[11px] text-[#38BDF8]">
                  Неиссякаемо
                </span>
              </div>
              <p className="text-[11px] text-[#8B98A8] leading-snug">
                {onRiver
                  ? 'Даёт бесплатный полив фермам на этом гексе, но в общий склад вода без Водокачки не поступает.'
                  : 'Водокачка на побережье опресняет морскую воду прямо в общий склад.'}
              </p>

            </div>
          )}

          {/* Glacier Water Pump Option (managed via PropertyAssetsPanel) */}
          {isIceCoverTile(tile) && !city && (
            <div className="p-4 border-b border-[#2A3441] space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#E6EDF3]">Полярный ледник</span>
                <span className="font-mono-tabular text-[11px] text-[#38BDF8]">Неиссякаемо</span>
              </div>
              <p className="text-[11px] text-[#8B98A8] leading-snug">
                Ледниковая водокачка открывается в панели «Активы гекса».
              </p>
            </div>
          )}

          {/* Resource Deposit Section */}
          {tile.deposit && (
            <div className="p-4 border-b border-[#2A3441] space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span
                    className="w-2.5 h-2.5 rotate-45 inline-block"
                    style={{ backgroundColor: RAW_RESOURCE_META[tile.deposit.type].color }}
                  />
                  <span className="text-xs font-semibold text-[#E6EDF3]">
                    {RAW_RESOURCE_META[tile.deposit.type].name} ({RAW_RESOURCE_META[tile.deposit.type].symbol})
                  </span>
                </div>
                <span className="font-mono-tabular text-xs text-[#8B98A8]">
                  {tile.deposit.reserves} ост.
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <span className="text-[#8B98A8]">Запас: </span>
                  <span className="text-[#E6EDF3] font-medium">
                    {RICHNESS_LABELS[tile.deposit.richness]}
                  </span>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <span className="text-[#8B98A8]">Добыча: </span>
                  <span
                    className={
                      tile.deposit.difficulty === 1
                        ? 'text-[#22C55E] font-medium'
                        : tile.deposit.difficulty === 3
                          ? 'text-[#F59E0B] font-medium'
                          : 'text-[#E6EDF3] font-medium'
                    }
                  >
                    {DIFFICULTY_LABELS[tile.deposit.difficulty]}
                  </span>
                </div>
              </div>

              {canAct && isOwnedByCurrent && !city && (
                <div className="text-[10.5px] text-[#8B98A8] pt-1">
                  Добыча на жиле открывается через панель «Активы гекса».
                </div>
              )}
            </div>
          )}

          {/* City & Regional Capital Panel */}
          {city && (() => {
            const cap = getCityHousingPopCap(state, city.id);
            const specialistsPop = ensureCityClasses(city).specialists.pop;
            const overcrowded = specialistsPop > cap;
            const d = city.demographics;
            const qb = regSnap?.qolBreakdown ?? city.qolBreakdown;
            const qolVal = regSnap?.qol ?? city.qol;
            const civTier = regSnap?.civTier ?? city.civTier;
            const tierMeta = CIV_TIER_META[civTier];
            const healthVal = regSnap?.health ?? city.health;
            const safetyVal = regSnap?.safety ?? city.safety;
            const entVal = regSnap?.entertainment ?? city.entertainment;
            const cityOnRiver = regSnap?.hasRiver ?? onRiver;

            const cityAssetsCount = (state.assets ?? []).filter(
              (a) => a.cityId === city.id && a.units > 0
            ).length;
            const econCategories: BuildingUiCategory[] = [
              'extraction_agri',
              'energy_heating',
              'industry',
              'logistics_defense',
            ];
            const catShort = new Map<BuildingUiCategory, string>(
              BUILDING_UI_CATEGORIES.map((c) => [c.id, c.shortLabel])
            );
            const catLabel = new Map<BuildingUiCategory, string>(
              BUILDING_UI_CATEGORIES.map((c) => [c.id, c.label])
            );

            return (
              <div className="border-b border-[#2A3441]">
                {/* 4-Tab City Navigation */}
                <div className="grid grid-cols-4 gap-1 p-2 bg-[#141A21] border-b border-[#2A3441] text-[11px] sticky top-0 z-10">
                  {(
                    [
                      ['info', 'Инфо'],
                      ['infra', 'Инфрастр.'],
                      ['economy', 'Экономика'],
                      ['army', 'Армия'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setCityTab(id)}
                      className={`px-1.5 py-1.5 rounded border text-center truncate transition-colors ${
                        cityTab === id
                          ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3] font-semibold'
                          : 'border-[#2A3441] bg-[#182028] text-[#8B98A8] hover:text-[#E6EDF3]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="p-4 space-y-4">
                {/* TAB 1: INFO (Population, QoL, Ruins, Wages & Citizen Money) */}
                {cityTab === 'info' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#E6EDF3]">
                      {city.isCapital ? 'Столица региона' : 'Региональный город'}
                    </span>
                    <span className="font-mono-tabular text-xs font-semibold text-[#E6EDF3]">
                      {formatPop(city.pop)} чел.
                    </span>
                  </div>

                  {/* Civilization Tier & River Note */}
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#E08A3C]">{tierMeta.short}</span>
                      <span className="font-mono-tabular text-[10px] text-[#8B98A8]">
                        Потолок УЖ {tierMeta.qolCap}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#8B98A8] leading-snug">
                      {tierMeta.description}
                    </div>
                    {cityOnRiver && (
                      <div className="text-[11px] text-[#38BDF8]">
                        Река у города: питьевая вода для жителей бесплатна
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                      <div className="text-[#8B98A8]">Жилой фонд (специалисты)</div>
                      <div
                        className={`font-mono-tabular font-semibold ${
                          overcrowded ? 'text-[#EF4444]' : 'text-[#E6EDF3]'
                        }`}
                      >
                        {formatPop(specialistsPop)} / {formatPop(cap)}
                      </div>
                    </div>
                    <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                      <div className="text-[#8B98A8]">Уровень жизни</div>
                      <div
                        className={`font-mono-tabular font-semibold ${
                          qolVal >= 65
                            ? 'text-[#22C55E]'
                            : qolVal >= 45
                              ? 'text-[#F59E0B]'
                              : 'text-[#EF4444]'
                        }`}
                      >
                        {qolVal}/100
                      </div>
                    </div>
                  </div>

                  {city.owner === -1 && city.neutralArmy && (
                    <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-2 space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#E6EDF3]">Частная городская милиция</span>
                        <span className="font-mono-tabular text-[#E6EDF3]">
                          {formatPop(city.neutralArmy.personnel)} чел.
                        </span>
                      </div>
                      <div className="flex justify-between text-[10px] text-[#8B98A8] font-mono-tabular">
                        <span>Целевая численность</span>
                        <span>{formatPop(city.neutralArmy.targetPersonnel)}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-1 text-[10px] font-mono-tabular">
                        <div><span className="text-[#8B98A8]">Еда </span>{city.neutralArmy.lastFoodUse.toFixed(1)}</div>
                        <div><span className="text-[#8B98A8]">БК </span>{city.neutralArmy.lastAmmoUse.toFixed(1)}</div>
                        <div><span className="text-[#8B98A8]">ЗП </span>{city.neutralArmy.lastWages.toFixed(1)}</div>
                      </div>
                      {(city.neutralArmy.unpaidTurns >= 2 || city.neutralArmy.shortageTurns >= 2) && (
                        <div className="text-[10px] text-[#F59E0B]">
                          {city.neutralArmy.unpaidTurns >= 2 ? `Задержка выплат: ${formatTurnCount(city.neutralArmy.unpaidTurns)}. ` : ''}
                          {city.neutralArmy.shortageTurns >= 2 ? `Нехватка снабжения: ${formatTurnCount(city.neutralArmy.shortageTurns)}.` : ''}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Regional Social Stats: Health, Safety, Entertainment */}
                  <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                    <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5 space-y-1">
                      <div className="flex items-center justify-between text-[#8B98A8]">
                        <span className="text-[10px]">Здоровье</span>
                        <span className="font-mono-tabular font-semibold text-[#E6EDF3]">{healthVal}</span>
                      </div>
                      <div className="h-1 rounded bg-[#232D38] overflow-hidden">
                        <div className={`h-full ${statBarColor(healthVal)}`} style={{ width: `${healthVal}%` }} />
                      </div>
                    </div>
                    <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5 space-y-1">
                      <div className="flex items-center justify-between text-[#8B98A8]">
                        <span className="text-[10px]">Безопасн.</span>
                        <span className="font-mono-tabular font-semibold text-[#E6EDF3]">{safetyVal}</span>
                      </div>
                      <div className="h-1 rounded bg-[#232D38] overflow-hidden">
                        <div className={`h-full ${statBarColor(safetyVal)}`} style={{ width: `${safetyVal}%` }} />
                      </div>
                    </div>
                    <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5 space-y-1">
                      <div className="flex items-center justify-between text-[#8B98A8]">
                        <span className="text-[10px]">Досуг</span>
                        <span className="font-mono-tabular font-semibold text-[#E6EDF3]">{entVal}</span>
                      </div>
                      <div className="h-1 rounded bg-[#232D38] overflow-hidden">
                        <div className={`h-full ${statBarColor(entVal)}`} style={{ width: `${entVal}%` }} />
                      </div>
                    </div>
                  </div>

                  {/* Civilian Heating & Fuel Needs */}
                  {regSnap && (
                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                        <div className="flex items-center gap-1 text-[#8B98A8] text-[10px]">
                          <Flame className="w-3 h-3 text-[#E08A3C]" />
                          <span>Обогрев ({civTier === 0 ? 'Др/C' : 'C/Др'})</span>
                        </div>
                        <div
                          className={`font-mono-tabular font-semibold ${
                            regSnap.heatingSatisfied >= 0.95
                              ? 'text-[#22C55E]'
                              : regSnap.heatingSatisfied >= 0.5
                                ? 'text-[#F59E0B]'
                                : 'text-[#EF4444]'
                          }`}
                        >
                          {Math.round(regSnap.heatingSatisfied * 100)}% · {regSnap.heatingNeed}/ход
                        </div>
                      </div>
                      <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                        <div className="text-[#8B98A8] text-[10px]">Гражд. топливо</div>
                        <div
                          className={`font-mono-tabular font-semibold ${
                            regSnap.fuelNeed === 0
                              ? 'text-[#8B98A8]'
                              : regSnap.fuelSatisfied >= 0.95
                                ? 'text-[#22C55E]'
                                : regSnap.fuelSatisfied >= 0.5
                                  ? 'text-[#F59E0B]'
                                  : 'text-[#EF4444]'
                          }`}
                        >
                          {regSnap.fuelNeed === 0
                            ? 'Не нужно (Т0–1)'
                            : `${Math.round(regSnap.fuelSatisfied * 100)}% · ${regSnap.fuelNeed}/ход`}
                        </div>
                      </div>
                    </div>
                  )}

                  {overcrowded && regSnap && (
                    <div className="flex items-start gap-1.5 text-[11px] text-[#EF4444]">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        Перенаселение! Смертность от скученности: +{formatPop(regSnap.overcrowdingDeathsEst)} чел./ход. Постройте жилой массив.
                      </span>
                    </div>
                  )}

                  <div className="text-[11px] text-[#8B98A8] space-y-0.5">
                    <div className="flex justify-between font-mono-tabular">
                      <span>Прошлый ход:</span>
                      <span>
                        <span className="text-[#22C55E]">+{formatPop(d.births)} рожд</span>
                        {' · '}
                        <span className="text-[#EF4444]">−{formatPop(d.deaths)} смерт</span>
                        {' · '}
                        <span className="text-[#38BDF8]">+{formatPop(d.migrationIn)} мигр</span>
                      </span>
                    </div>
                    {regSnap && (
                      <div className="flex justify-between font-mono-tabular">
                        <span>Прогноз (рожд/смерт):</span>
                        <span>
                          +{formatPop(regSnap.birthsEst)} / −{formatPop(regSnap.deathsEst)}
                        </span>
                      </div>
                    )}
                    <div className="text-[10px] text-[#64748B] font-mono-tabular leading-snug">
                      УЖ: Еда {qb.foodScore}/7 · H₂O {qb.waterScore}/6 · Жильё {qb.housingScore}/7 · Тепло {qb.supplyScore}/8 · Здор {qb.healthScore}/24 · Без {qb.safetyScore}/24 · Досуг {qb.entertainmentScore}/24
                      {qb.squalorPenalty > 0 && (
                        <span className="text-[#F59E0B]">
                          {` · Грязь −${qb.squalorPenalty}`}
                        </span>
                      )}
                    </div>
                  </div>
                  {/* City Ruins Info inside City Info tab */}
                  {tile.ruins && (ruinsRem > 0 || hasRecyclerAsset || tile.buildings.some((b) => b.type === 'recycler')) && (
                    <div className="pt-3 border-t border-[#2A3441] space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rotate-45 inline-block bg-[#D97706]" />
                          <span className="text-xs font-semibold text-[#E6EDF3]">
                            Городские руины (РН)
                          </span>
                        </div>
                        <span className="font-mono-tabular text-xs text-[#8B98A8]">
                          {ruinsRem} / {tile.ruins.maxTotal}
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5 text-[11px] font-mono-tabular">
                        <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                          <div className="text-[10px] text-[#8B98A8]">Кред</div>
                          <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.credits ?? 0).toFixed(0)}</div>
                        </div>
                        <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                          <div className="text-[10px] text-[#8B98A8]">Сталь</div>
                          <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.steel ?? 0).toFixed(0)}</div>
                        </div>
                        <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                          <div className="text-[10px] text-[#8B98A8]">Железо</div>
                          <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.iron ?? 0).toFixed(0)}</div>
                        </div>
                        <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                          <div className="text-[10px] text-[#8B98A8]">Топл</div>
                          <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.fuel ?? 0).toFixed(0)}</div>
                        </div>
                        <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                          <div className="text-[10px] text-[#8B98A8]">La</div>
                          <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.rare ?? 0).toFixed(0)}</div>
                        </div>
                        <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                          <div className="text-[10px] text-[#8B98A8]">H₂O</div>
                          <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.water ?? 0).toFixed(0)}</div>
                        </div>
                        <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                          <div className="text-[10px] text-[#8B98A8]">Еда</div>
                          <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.food ?? 0).toFixed(0)}</div>
                        </div>
                        <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                          <div className="text-[10px] text-[#8B98A8]">HiTech</div>
                          <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.hitech ?? 0).toFixed(0)}</div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                )}

                {/* TAB 2: URBAN INFRASTRUCTURE ONLY */}
                {cityTab === 'infra' && (
                  <div className="space-y-2">
                    <div className="text-[11px] text-[#8B98A8]">
                      Исключительно городские инфраструктурные постройки (жильё, медицина, порядок, культура, терминал, склад).
                    </div>
                    <PropertyAssetsPanel
                      state={state}
                      tile={tile}
                      city={city}
                      canAct={canAct && isOwnedByCurrent}
                      logistics={logistics}
                      onDispatch={onDispatch}
                      sectorFilter={(s) => getSectorUiCategory(s) === 'urban_infra'}
                      titleOverride="Городская инфраструктура"
                    />
                  </div>
                )}

                {/* TAB 3: ECONOMY (Collapsible ALL built assets list + Economic category subtabs + Warehouses & Market) */}
                {cityTab === 'economy' && (
                  <div className="space-y-3">
                    {/* Collapsible list of ALL built assets */}
                    <div className="rounded-lg border border-[#2A3441] bg-[#141A21] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setAllAssetsOpen((v) => !v)}
                        className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-[#1E2732] transition-colors text-xs"
                      >
                        <span className="flex items-center gap-1.5 font-semibold text-[#E6EDF3]">
                          <Building2 className="w-3.5 h-3.5 text-[#38BDF8]" />
                          <span>Все построенные активы</span>
                          <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                            ({cityAssetsCount})
                          </span>
                        </span>
                        {allAssetsOpen ? (
                          <ChevronUp className="w-3.5 h-3.5 text-[#8B98A8]" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-[#8B98A8]" />
                        )}
                      </button>
                      {allAssetsOpen && (
                        <div className="p-2 border-t border-[#2A3441]">
                          <PropertyAssetsPanel
                            state={state}
                            tile={tile}
                            city={city}
                            canAct={canAct && isOwnedByCurrent}
                            logistics={logistics}
                            onDispatch={onDispatch}
                            includeAllCityAssets
                            hideHeader
                            hideOpenList
                            compact
                            bulkDetailsCommand={econBulkDetailsCmd}
                            hideBulkDetailsControls
                          />
                        </div>
                      )}
                    </div>

                    {/* Economic buildings subtabs */}
                    <div className="space-y-2">
                      <div className="text-[11px] font-semibold text-[#E6EDF3]">
                        Экономические постройки
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap gap-1">
                          <button
                            type="button"
                            onClick={() => setEconSubTab('all')}
                            className={`px-2 py-0.5 rounded border text-[10.5px] transition-colors ${
                              econSubTab === 'all'
                                ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#E6EDF3] font-semibold'
                                : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
                            }`}
                          >
                            Все
                          </button>
                          {econCategories.map((catId) => (
                            <button
                              key={catId}
                              type="button"
                              title={catLabel.get(catId)}
                              onClick={() => setEconSubTab(catId)}
                              className={`px-2 py-0.5 rounded border text-[10.5px] transition-colors ${
                                econSubTab === catId
                                  ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#E6EDF3] font-semibold'
                                  : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
                              }`}
                            >
                              {catShort.get(catId)}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setEconBulkDetailsCmd((prev) => ({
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
                              setEconBulkDetailsCmd((prev) => ({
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
                      </div>
                      <PropertyAssetsPanel
                        state={state}
                        tile={tile}
                        city={city}
                        canAct={canAct && isOwnedByCurrent}
                        logistics={logistics}
                        onDispatch={onDispatch}
                        sectorFilter={(s) => {
                          const c = getSectorUiCategory(s);
                          if (c === 'urban_infra') return false;
                          return econSubTab === 'all' || c === econSubTab;
                        }}
                        titleOverride={
                          econSubTab === 'all'
                            ? 'Экономические активы города'
                            : catLabel.get(econSubTab)
                        }
                        bulkDetailsCommand={econBulkDetailsCmd}
                        hideBulkDetailsControls
                      />
                    </div>
                  </div>
                )}

                {/* City Warehouses, Orders & Logistics Section (Economy tab) */}
                {cityTab === 'economy' && city.owner === viewerFaction && (() => {
                  const pubCap = getCityPublicCapacity(state, city);
                  const pubPeak = getWarehousePeakEntry(city, 'state');
                  const pubUsed = getWarehousePhysicalTotal(city, 'state');
                  const privCap = getCityPrivateCapacity(city);
                  const privPeak = getWarehousePeakEntry(city, 'privateTotal');
                  const privUsed = getWarehousePhysicalTotal(city, 'privateTotal');
                  const pubPct = pubCap > 0 ? Math.min(100, Math.round((pubPeak.amount / pubCap) * 100)) : 0;
                  const privPct = privCap > 0 ? Math.min(100, Math.round((privPeak.amount / privCap) * 100)) : 0;
                  const overflowMode = city.overflowMode ?? 'block';
                  const stats = city.logisticsStats;
                  const flows = economy.cityLogisticsFlows?.[city.id];
                  const inTransitMap = getCityInboundInTransit(state, city.id);
                  const outTransitMap = getCityOutboundInTransit(state, city.id);
                  const cityShipments = (state.cargoShipments ?? []).filter(
                    (s) => s.sourceCityId === city.id || s.targetCityId === city.id
                  );
                  const isUnreachable = logistics.unreachableCities?.includes(city.id) ?? false;
                  const canEditCity = canAct && city.owner === state.currentFaction;

                  const resourceRows = PHYSICAL_RESOURCE_KEYS.filter((rk) => {
                    if (showAllCityRes) return true;
                    const ps = getWarehouseTotal(city, rk, 'state');
                    const prs = getWarehouseTotal(city, rk, 'privateTotal');
                    const prod = (flows?.pubProd[rk] ?? stats?.publicProd[rk] ?? 0) + (flows?.privProd[rk] ?? stats?.privateProd[rk] ?? 0);
                    const cons = (flows?.pubCons[rk] ?? stats?.publicCons[rk] ?? 0) + (flows?.privCons[rk] ?? stats?.privateCons[rk] ?? 0);
                    const imp = stats?.imports[rk] ?? 0;
                    const exp = stats?.exports[rk] ?? 0;
                    const ti = inTransitMap[rk] ?? 0;
                    const to = outTransitMap[rk] ?? 0;
                    const def = stats?.deficits[rk] ?? flows?.deficits[rk] ?? 0;
                    const unf = stats?.unfulfilledOrders[rk] ?? 0;
                    return ps + prs + prod + cons + imp + exp + ti + to + def + unf > 0.05;
                  });

                  const cityNameById = new Map(state.cities.map((c) => [c.id, c.name]));

                  return (
                    <div className="pt-3 border-t border-[#2A3441] space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="flex items-center gap-1.5 font-semibold text-[#E6EDF3]">
                          <Package className="w-3.5 h-3.5 text-[#38BDF8]" />
                          <span>Склады и логистика города</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowAllCityRes((v) => !v)}
                          className="text-[10.5px] text-[#8B98A8] hover:text-[#E6EDF3] underline"
                        >
                          {showAllCityRes ? 'Только активные' : 'Все ресурсы'}
                        </button>
                      </div>

                      {isUnreachable && (
                        <div className="px-2.5 py-1.5 rounded border border-[#EF4444]/50 bg-[#EF4444]/10 text-[11px] text-[#FCA5A5] flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-[#EF4444] shrink-0" />
                          <span>Город отрезан от сети столицы — межгородские заказы и снабжение нарушены.</span>
                        </div>
                      )}

                      {/* Public & Private Warehouse Capacity Bars */}
                      <div className="grid grid-cols-1 gap-1.5 text-[11px]">
                        <div
                          className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5 space-y-1"
                          title={`Отдельный лимит на каждый ресурс. Пик: ${getPhysicalResourceName(pubPeak.resource)} (${pubPeak.amount}/${pubCap}). Суммарно на складе: ${Math.round(pubUsed)} ед.`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#8B98A8]">Гос. склад (на рес.)</span>
                            <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
                              {pubPeak.amount} / {pubCap} ({pubPct}%)
                            </span>
                          </div>
                          <div className="h-1.5 rounded bg-[#232D38] overflow-hidden">
                            <div
                              className={`h-full ${
                                pubPct >= 95 ? 'bg-[#EF4444]' : pubPct >= 80 ? 'bg-[#F59E0B]' : 'bg-[#38BDF8]'
                              }`}
                              style={{ width: `${pubPct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-[#64748B]">
                            <span>Пик: {getPhysicalResourceShort(pubPeak.resource)}</span>
                            <span className="font-mono-tabular">Всего: {Math.round(pubUsed)} ед.</span>
                          </div>
                          <div className="flex items-center justify-between pt-0.5 text-[10px]">
                            <span className="text-[#8B98A8]">При переполнении:</span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={!canEditCity}
                                onClick={() =>
                                  onDispatch({
                                    type: 'SET_CITY_OVERFLOW_MODE',
                                    cityId: city.id,
                                    mode: 'block',
                                  })
                                }
                                className={`px-1.5 py-0.5 rounded border transition-colors disabled:opacity-45 ${
                                  overflowMode === 'block'
                                    ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#E6EDF3]'
                                    : 'border-[#2A3441] text-[#8B98A8]'
                                }`}
                              >
                                Блок
                              </button>
                              <button
                                type="button"
                                disabled={!canEditCity}
                                onClick={() =>
                                  onDispatch({
                                    type: 'SET_CITY_OVERFLOW_MODE',
                                    cityId: city.id,
                                    mode: 'sell',
                                  })
                                }
                                className={`px-1.5 py-0.5 rounded border transition-colors disabled:opacity-45 ${
                                  overflowMode === 'sell'
                                    ? 'border-[#FACC15] bg-[#FACC15]/15 text-[#FACC15]'
                                    : 'border-[#2A3441] text-[#8B98A8]'
                                }`}
                              >
                                Автосбыт
                              </button>
                            </div>
                          </div>
                        </div>

                        <div
                          className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5 space-y-1"
                          title={`Отдельный лимит на каждый ресурс. Пик: ${getPhysicalResourceName(privPeak.resource)} (${privPeak.amount}/${privCap}). Суммарно на складе: ${Math.round(privUsed)} ед.`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#FACC15]">Частный склад (на рес.)</span>
                            <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
                              {privPeak.amount} / {privCap} ({privPct}%)
                            </span>
                          </div>
                          <div className="h-1.5 rounded bg-[#232D38] overflow-hidden">
                            <div
                              className={`h-full ${
                                privPct >= 95 ? 'bg-[#EF4444]' : privPct >= 80 ? 'bg-[#F59E0B]' : 'bg-[#FACC15]'
                              }`}
                              style={{ width: `${privPct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-[#64748B]">
                            <span>Пик: {getPhysicalResourceShort(privPeak.resource)}</span>
                            <span className="font-mono-tabular">Всего: {Math.round(privUsed)} ед.</span>
                          </div>
                        </div>
                      </div>

                      {/* Per-Resource Warehouse & Flows Compact Table */}
                      <div className="border border-[#2A3441] rounded overflow-hidden">
                        <table className="w-full text-[10.5px]">
                          <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                            <tr>
                              <th className="text-left font-medium px-2 py-1">Рес.</th>
                              <th className="text-right font-medium px-1.5 py-1">Гос/Част</th>
                              <th className="text-right font-medium px-1.5 py-1">+ / −</th>
                              <th className="text-right font-medium px-1.5 py-1">Сеть</th>
                              <th className="text-right font-medium px-2 py-1">Деф/Пт</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#2A3441]/70">
                            {resourceRows.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="px-2 py-2 text-center text-[#64748B]">
                                  Движения ресурсов пока нет
                                </td>
                              </tr>
                            ) : (
                              resourceRows.map((rk) => {
                                const pubV = getWarehouseTotal(city, rk, 'state');
                                const privV = getWarehouseTotal(city, rk, 'privateTotal');
                                const prod =
                                  (flows?.pubProd[rk] ?? stats?.publicProd[rk] ?? 0) +
                                  (flows?.privProd[rk] ?? stats?.privateProd[rk] ?? 0);
                                const cons =
                                  (flows?.pubCons[rk] ?? stats?.publicCons[rk] ?? 0) +
                                  (flows?.privCons[rk] ?? stats?.privateCons[rk] ?? 0);
                                const imp = stats?.imports[rk] ?? 0;
                                const exp = stats?.exports[rk] ?? 0;
                                const ti = inTransitMap[rk] ?? 0;
                                const to = outTransitMap[rk] ?? 0;
                                const def = (stats?.deficits[rk] ?? 0) + (flows?.deficits[rk] ?? 0);
                                const unf = stats?.unfulfilledOrders[rk] ?? 0;
                                const over = (stats?.overflowBlocked[rk] ?? 0) + (stats?.overflowSold[rk] ?? 0);
                                const isCrit = CRITICAL_RESOURCES.has(rk);
                                return (
                                  <tr
                                    key={rk}
                                    className="bg-[#11171E] hover:bg-[#1A222C]"
                                    title={`${getPhysicalResourceName(rk)}: Гос ${pubV.toFixed(1)}/${pubCap}, Част ${privV.toFixed(1)}/${privCap} | Имп +${imp.toFixed(1)} / Эксп -${exp.toFixed(1)} | В пути +${ti.toFixed(1)} / -${to.toFixed(1)} | Переполн. ${over.toFixed(1)} | ${OWNER_STOCK_ORDER.map((k) => `${OWNER_LABELS[k]}: ${fromStockUnits(getWarehouseQty(city, rk, k)) > 0 ? fromStockUnits(getWarehouseQty(city, rk, k)).toFixed(1) : '—'}`).join(' · ')}`}
                                  >
                                    <td className="px-2 py-1 font-medium text-[#E6EDF3] whitespace-nowrap">
                                      <span className={isCrit ? 'text-[#38BDF8]' : ''}>
                                        {getPhysicalResourceShort(rk)}
                                      </span>
                                    </td>
                                    <td className="px-1.5 py-1 text-right font-mono-tabular whitespace-nowrap">
                                      <span
                                        className={
                                          pubV >= pubCap * 0.95
                                            ? 'text-[#EF4444]'
                                            : pubV >= pubCap * 0.8
                                            ? 'text-[#F59E0B]'
                                            : 'text-[#E6EDF3]'
                                        }
                                      >
                                        {Math.round(pubV)}
                                      </span>
                                      <span className="text-[#64748B]">/</span>
                                      <span
                                        className={
                                          privV >= privCap * 0.95
                                            ? 'text-[#EF4444]'
                                            : 'text-[#FACC15]'
                                        }
                                      >
                                        {Math.round(privV)}
                                      </span>
                                    </td>
                                    <td className="px-1.5 py-1 text-right font-mono-tabular whitespace-nowrap">
                                      <span className="text-[#22C55E]">{Math.round(prod)}</span>
                                      <span className="text-[#64748B]">/</span>
                                      <span className="text-[#F87171]">{Math.round(cons)}</span>
                                    </td>
                                    <td className="px-1.5 py-1 text-right font-mono-tabular whitespace-nowrap text-[#8B98A8]">
                                      {imp > 0.1 || exp > 0.1 ? (
                                        <>
                                          <span className="text-[#22C55E]">+{Math.round(imp)}</span>
                                          <span>/</span>
                                          <span className="text-[#E08A3C]">−{Math.round(exp)}</span>
                                        </>
                                      ) : (
                                        '—'
                                      )}
                                    </td>
                                    <td className="px-2 py-1 text-right font-mono-tabular whitespace-nowrap">
                                      {def > 0.1 || unf > 0.1 ? (
                                        <span className="text-[#EF4444]">
                                          −{Math.round(def + unf)}
                                        </span>
                                      ) : ti > 0.1 || to > 0.1 ? (
                                        <span className="text-[#38BDF8]">
                                          {ti > 0 ? `+${Math.round(ti)}` : ''}
                                          {ti > 0 && to > 0 ? '/' : ''}
                                          {to > 0 ? `−${Math.round(to)}` : ''}
                                        </span>
                                      ) : over > 0.1 ? (
                                        <span className="text-[#F59E0B]" title="Блок/Сбыт при переполнении">
                                          !{Math.round(over)}
                                        </span>
                                      ) : (
                                        <span className="text-[#64748B]">—</span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>

                      {/* Cargo Shipments touching this city */}
                      {cityShipments.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10.5px] font-medium text-[#8B98A8]">
                            Грузы в пути ({cityShipments.length}):
                          </div>
                          <div className="space-y-1 max-h-28 overflow-y-auto">
                            {cityShipments.map((s) => {
                              const isInbound = s.targetCityId === city.id;
                              const partnerId = isInbound ? s.sourceCityId : s.targetCityId;
                              const partnerName = cityNameById.get(partnerId) ?? partnerId;
                              return (
                                <div
                                  key={s.id}
                                  className="px-2 py-1 rounded border border-[#2A3441] bg-[#141A21] flex items-center justify-between gap-2 text-[10.5px]"
                                >
                                  <span className="truncate text-[#CBD5E1]">
                                    <span className={isInbound ? 'text-[#22C55E]' : 'text-[#E08A3C]'}>
                                      {isInbound ? '←' : '→'}
                                    </span>{' '}
                                    {getPhysicalResourceShort(s.resource)} ×{Math.round(s.amount)}{' '}
                                    <span className="text-[#8B98A8]">
                                      ({isInbound ? `из ${partnerName}` : s.purpose === 'construction' ? `стройка [${s.targetX},${s.targetY}]` : `в ${partnerName}`})
                                    </span>
                                    {(s.prepaidCredits ?? 0) > 0.01 && (
                                      <span
                                        className="ml-1 font-mono-tabular text-[#FACC15]"
                                        title={`Предоплата по цене ${s.unitPriceCredits?.toFixed(2) ?? '?'} Кр/ед`}
                                      >
                                        {s.prepaidCredits?.toFixed(1)} Кр
                                      </span>
                                    )}
                                  </span>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span
                                      className={`font-mono-tabular ${
                                        s.stalled ? 'text-[#EF4444]' : 'text-[#38BDF8]'
                                      }`}
                                      title={s.stallReason}
                                    >
                                      {s.stalled ? 'Отрез!' : `${s.turnsRemaining} х.`}
                                    </span>
                                    {canEditCity && s.faction === state.currentFaction && (
                                      <button
                                        type="button"
                                        title="Отменить рейс и вернуть груз и предоплату"
                                        onClick={() =>
                                          onDispatch({
                                            type: 'CANCEL_CARGO_SHIPMENT',
                                            shipmentId: s.id,
                                          })
                                        }
                                        className="text-[#8B98A8] hover:text-[#EF4444] font-bold leading-none px-0.5"
                                      >
                                        ×
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Local Dynamic Market Prices Section */}
                      {(() => {
                        const KEY_CITY_MARKET_RES: PhysicalResourceKey[] = [
                          'food',
                          'water',
                          'coal',
                          'oil',
                          'steel',
                          'goods',
                          'fuel',
                          'ammo',
                        ];
                        const priceKeys = showAllCityPrices
                          ? PHYSICAL_RESOURCE_KEYS
                          : KEY_CITY_MARKET_RES;
                        const factionCredits = state.stockpiles[viewerFaction]?.derived.credits ?? 0;
                        return (
                          <div className="pt-2.5 border-t border-[#2A3441]/80 space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="flex items-center gap-1.5 font-semibold text-[#E6EDF3]">
                                <TrendingUp className="w-3.5 h-3.5 text-[#E08A3C]" />
                                <span>Локальный рынок</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowAllCityPrices((v) => !v)}
                                className="text-[10.5px] text-[#8B98A8] hover:text-[#E6EDF3] underline"
                              >
                                {showAllCityPrices ? 'Основные' : 'Все (12)'}
                              </button>
                            </div>
                            <div className="text-[10px] text-[#64748B]">
                              Пересчёт раз в ход · пунктир — база · наведите на цену для сделок гос/частн.
                            </div>
                            <div className="border border-[#2A3441] rounded overflow-hidden">
                              <table className="w-full text-[10.5px]">
                                <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                                  <tr>
                                    <th className="text-left font-medium px-2 py-1">Рес.</th>
                                    <th className="text-center font-medium px-1 py-1">Тренд</th>
                                    <th className="text-right font-medium px-1.5 py-1">Цена</th>
                                    <th className="text-right font-medium px-1.5 py-1">Изм.</th>
                                    <th className="text-right font-medium px-1.5 py-1">Сделка</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#2A3441]/70">
                                  {priceKeys.map((rk) => {
                                    const cat = getPhysicalResourceCategory(rk);
                                    const basePrice = getResourceMarketPrice(cat, rk);
                                    const price = getCityPhysicalMarketPrice(city, rk);
                                    const ratioPct =
                                      basePrice > 0 ? Math.round((price / basePrice) * 100) : 100;
                                    const stat = city.marketStats?.[rk];
                                    const history = city.marketPriceHistory?.[rk] ?? [price];
                                    const prevPrice =
                                      stat?.prevPrice ??
                                      (history.length > 1 ? history[history.length - 2] : basePrice);
                                    const deltaInfo = getPriceDeltaInfo(price, prevPrice);
                                    const pressureInfo = getMarketPressureInfo(
                                      stat?.pressure ?? 'balanced'
                                    );
                                    const tooltip = formatMarketTooltip(
                                      `${getPhysicalResourceName(rk)} (${city.name})`,
                                      price,
                                      basePrice,
                                      stat
                                    );
                                    const pubV = getWarehouseTotal(city, rk, 'state');
                                    const privV = getWarehouseTotal(city, rk, 'privateTotal');
                                    const canBuy =
                                      canEditCity &&
                                      privV > 0.05 &&
                                      pubCap - pubV > 0.05 &&
                                      factionCredits >= price * 0.1;
                                    const canSell =
                                      canEditCity &&
                                      pubV > 0.05 &&
                                      privCap - privV > 0.05 &&
                                      city.privateEco.regionalPool >= price * 0.1;
                                    return (
                                      <tr
                                        key={rk}
                                        className="bg-[#11171E] hover:bg-[#1A222C]"
                                        title={tooltip}
                                      >
                                        <td className="px-2 py-1 whitespace-nowrap">
                                          <div className="font-medium text-[#E6EDF3]">
                                            {getPhysicalResourceShort(rk)}
                                          </div>
                                          <div className={`text-[9.5px] leading-none ${pressureInfo.colorClass}`}>
                                            {pressureInfo.label}
                                          </div>
                                        </td>
                                        <td className="px-1 py-1 text-center">
                                          <PriceSparkline
                                            history={history}
                                            basePrice={basePrice}
                                            width={42}
                                            height={15}
                                          />
                                        </td>
                                        <td className="px-1.5 py-1 text-right font-mono-tabular whitespace-nowrap">
                                          <div className="text-[#E6EDF3] font-semibold leading-tight">
                                            {price.toFixed(2)}
                                          </div>
                                          <div className="text-[9.5px] text-[#64748B] leading-none">
                                            {ratioPct}%
                                          </div>
                                        </td>
                                        <td
                                          className={`px-1.5 py-1 text-right font-mono-tabular whitespace-nowrap ${deltaInfo.colorClass}`}
                                        >
                                          {deltaInfo.text}
                                        </td>
                                        <td className="px-1.5 py-1 text-right whitespace-nowrap">
                                          <div className="inline-flex items-center gap-0.5 font-mono-tabular text-[10px]">
                                            <button
                                              type="button"
                                              disabled={!canBuy}
                                              title={`Купить до 10 ед. в ${city.name} по ${price.toFixed(2)} Кр`}
                                              onClick={() =>
                                                onDispatch({
                                                  type: 'MARKET_TRADE_RESOURCE',
                                                  category: cat,
                                                  resource: rk,
                                                  direction: 'buy',
                                                  amount: 10,
                                                  cityId: city.id,
                                                })
                                              }
                                              className="px-1 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#22C55E] text-[#22C55E] disabled:opacity-35"
                                            >
                                              +10
                                            </button>
                                            <button
                                              type="button"
                                              disabled={!canSell}
                                              title={`Продать до 10 ед. в ${city.name} по ${price.toFixed(2)} Кр`}
                                              onClick={() =>
                                                onDispatch({
                                                  type: 'MARKET_TRADE_RESOURCE',
                                                  category: cat,
                                                  resource: rk,
                                                  direction: 'sell',
                                                  amount: 10,
                                                  cityId: city.id,
                                                })
                                              }
                                              className="px-1 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] text-[#E08A3C] disabled:opacity-35"
                                            >
                                              −10
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  );
                })()}

                {/* Regional Labor Market, Salaries, Citizen Money & Private Pool (Info tab) */}
                {cityTab === 'info' && canAct && city.owner === state.currentFaction && regSnap && (
                  <div className="pt-3 border-t border-[#2A3441] space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 font-semibold text-[#E6EDF3]">
                        <Landmark className="w-3.5 h-3.5 text-[#FACC15]" />
                        <span>Рынок труда и частный сектор</span>
                      </span>
                      <span className="text-[11px] text-[#8B98A8] font-mono-tabular">
                        Объектов: {regSnap.privateBuildingsCount}
                      </span>
                    </div>

                    {city.classes && (
                      <div className="bg-[#141A21] border border-[#2A3441] rounded overflow-hidden">
                        <table className="w-full text-[11px]">
                          <thead className="bg-[#0F151D] text-[#8B98A8] border-b border-[#2A3441]">
                            <tr>
                              <th className="text-left px-2 py-1 font-normal">Класс</th>
                              <th className="text-right px-2 py-1 font-normal">Чел.</th>
                              <th className="text-right px-2 py-1 font-normal">Кошелёк</th>
                              <th className="text-right px-2 py-1 font-normal">Капитал</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#2A3441] font-mono-tabular">
                            {([
                              ['workers', 'Рабочие'],
                              ['specialists', 'Специалисты'],
                              ['elites', 'Элита'],
                            ] as const).map(([ck, label]) => {
                              const cls = city.classes![ck];
                              return (
                                <tr key={ck}>
                                  <td className="px-2 py-1 font-sans text-[#E6EDF3]">{label}</td>
                                  <td className="px-2 py-1 text-right text-[#E6EDF3]">{formatPop(cls.pop)}</td>
                                  <td className="px-2 py-1 text-right text-[#4ADE80]">{(cls.walletCents / 100).toFixed(1)}</td>
                                  <td className="px-2 py-1 text-right text-[#FBBF24]">{(cls.investPoolCents / 100).toFixed(1)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                        <div className="text-[#8B98A8]">Гос. занятость</div>
                        <div className="font-mono-tabular text-[#E6EDF3]">
                          {formatPop(regSnap.publicWorkers)} / {formatPop(regSnap.publicJobsNeeded)}
                        </div>
                      </div>
                      <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                        <div className="text-[#8B98A8]">Частн. занятость</div>
                        <div className="font-mono-tabular text-[#FACC15]">
                          {formatPop(regSnap.privateWorkers)} / {formatPop(regSnap.privateJobsNeeded)}
                        </div>
                      </div>
                      <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                        <div className="text-[#8B98A8]">Деньги жителей</div>
                        <div className="font-mono-tabular font-semibold text-[#E6EDF3]">
                          {city.privateEco.citizenCredits.toFixed(1)} Кред
                        </div>
                      </div>
                      <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                        <div className="text-[#8B98A8]">Частная з/п (за 1к)</div>
                        <div className="font-mono-tabular font-semibold text-[#FACC15]">
                          {regSnap.privateWage.toFixed(1)} Кред
                        </div>
                        <div className="text-[10px] text-[#8B98A8] font-mono-tabular">
                          выпл. −{regSnap.privateWagesPaid.toFixed(1)}/х · макс {regSnap.maxAffordablePrivateWage.toFixed(1)}
                        </div>
                      </div>
                      <div className="col-span-2 bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[#8B98A8]">Инвест-пул региона</span>
                          <span className="font-mono-tabular font-semibold text-[#FACC15]">
                            {city.privateEco.regionalPool.toFixed(1)}{' '}
                            <span
                              className={`text-[10px] ${
                                regSnap.privatePoolSaveEst >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
                              }`}
                            >
                              ({regSnap.privatePoolSaveEst >= 0 ? '+' : ''}
                              {regSnap.privatePoolSaveEst})
                            </span>
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-[#8B98A8] font-mono-tabular">
                          <span>Выручка частн.: +{regSnap.privateRevenue.toFixed(1)}</span>
                          <span>Сырьё/эн.: −{regSnap.privateMaterialSpend.toFixed(1)}</span>
                        </div>
                        <div className="text-[10px] text-[#64748B] font-mono-tabular">
                          Розн {regSnap.privateRetailRevenue.toFixed(0)} · Гос {regSnap.privateStateSalesRevenue.toFixed(0)} · Эн {regSnap.privateEnergyRevenue.toFixed(0)} · Руины {regSnap.privateRuinsRevenue.toFixed(0)}
                          {regSnap.stateRetailCredits > 0 ? ` · Госрозн +${regSnap.stateRetailCredits.toFixed(0)}` : ''}
                        </div>
                      </div>
                    </div>

                    {regSnap.laborCompetition && (
                      <div className="px-2.5 py-1.5 rounded border border-[#FACC15]/40 bg-[#FACC15]/10 text-[11px] text-[#FACC15] flex items-center justify-between gap-2">
                        <span>Конкуренция за рабочую силу:</span>
                        <span className="font-mono-tabular font-semibold shrink-0">
                          раб. {(getPublicClassWageRateCents(city, 'workers') / 100).toFixed(1)}/{(getClassWageRateCents(city, 'workers') / 100).toFixed(1)} · спец. {(getPublicClassWageRateCents(city, 'specialists') / 100).toFixed(1)}/{(getClassWageRateCents(city, 'specialists') / 100).toFixed(1)}
                        </span>
                      </div>
                    )}

                    <div className="flex justify-between text-[11px] text-[#8B98A8] font-mono-tabular">
                      <span>Безработные: {formatPop(regSnap.unemployed)}</span>
                      <span className={regSnap.openJobs > 0 ? 'text-[#38BDF8]' : ''}>
                        Вакансии: {formatPop(regSnap.openJobs)}
                      </span>
                    </div>

                    {city.privateEco.lastPrivateProjectNote && (
                      <div className="text-[11px] text-[#FACC15]">
                        {city.privateEco.lastPrivateProjectNote}
                      </div>
                    )}

                    {/* Dynamic Class Wage & Labor Summary (read-only) */}
                    {(() => {
                      const clsMap = ensureCityClasses(city);
                      const neededByClass: Record<'workers' | 'specialists' | 'elites', number> = {
                        workers: 0,
                        specialists: 0,
                        elites: 0,
                      };
                      for (const a of state.assets ?? []) {
                        if (a.cityId !== city.id || a.units <= 0 || a.paused) continue;
                        const def = SECTOR_DEFS[a.sector];
                        const mix = getSectorStaffingMix(a.sector);
                        const wNeed = a.units * def.workersPerUnit;
                        neededByClass.workers += wNeed * mix.workers;
                        neededByClass.specialists += wNeed * mix.specialists;
                        neededByClass.elites += wNeed * mix.elites;
                      }
                      const rows: Array<{
                        key: 'workers' | 'specialists' | 'elites';
                        label: string;
                      }> = [
                        { key: 'workers', label: 'Рабочие' },
                        { key: 'specialists', label: 'Специалисты' },
                        { key: 'elites', label: 'Элита' },
                      ];
                      return (
                        <div className="bg-[#141A21] border border-[#2A3441] rounded overflow-hidden">
                          <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[#2A3441] text-[11px]">
                            <span className="text-[#E6EDF3] font-medium">Ставки и занятость классов</span>
                            <span className="text-[10px] text-[#8B98A8]">рыночные, Кр/1 000</span>
                          </div>
                          <table className="w-full text-[11px]">
                            <thead className="bg-[#0F151D] text-[#8B98A8] border-b border-[#2A3441]">
                              <tr>
                                <th className="text-left px-2 py-1 font-normal">Класс</th>
                                <th className="text-right px-2 py-1 font-normal">Ставка</th>
                                <th className="text-right px-2 py-1 font-normal">Зан./Безр.</th>
                                <th className="text-right px-2 py-1 font-normal">Ваканс.</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#2A3441] font-mono-tabular">
                              {rows.map(({ key, label }) => {
                                const cls = clsMap[key];
                                const activePop = Math.max(0, Math.round(cls.pop * WORKFORCE_PARTICIPATION));
                                const needed = Math.max(0, Math.round(neededByClass[key]));
                                const employed = Math.min(activePop, Math.max(0, cls.employed ?? needed));
                                const unemployed = Math.max(0, activePop - employed);
                                const openJobs = Math.max(0, needed - employed);
                                const rateCents = key === 'elites' ? 0 : getClassWageRateCents(city, key);
                                const housingCents = key === 'specialists' ? Math.max(0, cls.lastHousingPaidCents ?? 0) : 0;
                                const specNetPer1kCents =
                                  key === 'specialists' && cls.pop > 0
                                    ? Math.round(((cls.lastWagesCents - housingCents) * 1000) / cls.pop)
                                    : 0;
                                return (
                                  <React.Fragment key={key}>
                                    <tr>
                                      <td className="px-2 py-1 font-sans text-[#E6EDF3]">{label}</td>
                                      <td className="px-2 py-1 text-right text-[#E6EDF3]">
                                        {key === 'elites' ? (
                                          <span className="text-[#8B98A8]">див.</span>
                                        ) : (
                                          `${(rateCents / 100).toFixed(2)}`
                                        )}
                                      </td>
                                      <td className="px-2 py-1 text-right text-[#8B98A8]">
                                        <span className="text-[#E6EDF3]">{formatPop(employed)}</span>/{formatPop(unemployed)}
                                      </td>
                                      <td className={`px-2 py-1 text-right ${openJobs > 0 ? 'text-[#38BDF8]' : 'text-[#8B98A8]'}`}>
                                        {formatPop(openJobs)}
                                      </td>
                                    </tr>
                                    {key === 'specialists' && (
                                      <tr className="bg-[#0F151D]/60">
                                        <td colSpan={4} className="px-2 py-1 text-[10px] font-sans text-[#8B98A8]">
                                          <div className="flex items-center justify-between gap-2">
                                            <span>Чист. з/п после жилья:</span>
                                            <span className="font-mono-tabular text-[#E6EDF3]">
                                              {(specNetPer1kCents / 100).toFixed(2)} Кр/1к
                                              <span className="text-[#8B98A8]"> (жильё −{(housingCents / 100).toFixed(1)} Кр)</span>
                                            </span>
                                          </div>
                                        </td>
                                      </tr>
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      );
                    })()}

                    {/* Public Sector Wage Controls (separate market checkboxes & ±1 / ±5 manual steppers) */}
                    {(() => {
                      const mktWorkerCents = getClassWageRateCents(city, 'workers');
                      const mktSpecCents = getClassWageRateCents(city, 'specialists');
                      const pubWorkerMarket = isPublicWageMarket(city, 'workers');
                      const pubSpecMarket = isPublicWageMarket(city, 'specialists');
                      const pubWorkerCents = getPublicClassWageRateCents(city, 'workers');
                      const pubSpecCents = getPublicClassWageRateCents(city, 'specialists');
                      const switched = city.privateEco.lastWageSwitchedWorkers ?? 0;
                      const switchDir = city.privateEco.lastWageSwitchedDirection ?? 'none';
                      const switchCap =
                        city.privateEco.lastWageSwitchCapWorkers ??
                        Math.max(0, Math.floor(regSnap.availableWorkers * LABOR_WAGE_SWITCH_CAP_PCT));
                      const topupCr = (city.privateEco.lastStateWageTopupCents ?? 0) / 100;
                      const savingsCr = (city.privateEco.lastStateWageSavingsCents ?? 0) / 100;

                      const renderWageRow = (cfg: {
                        key: 'workers' | 'specialists';
                        label: string;
                        isMarket: boolean;
                        pubCents: number;
                        mktCents: number;
                        minCents: number;
                        maxCents: number;
                      }) => {
                        const diffPct = getWageGapPct(cfg.pubCents, cfg.mktCents);
                        const applyWage = (nextRaw: number) => {
                          const clamped =
                            cfg.key === 'workers'
                              ? clampWorkerWageCents(nextRaw)
                              : clampSpecialistWageCents(nextRaw);
                          onDispatch({
                            type: 'UPDATE_REGION_POLICY',
                            cityId: city.id,
                            patch:
                              cfg.key === 'workers'
                                ? { publicWorkerWageMarket: false, publicWorkerWageCents: clamped }
                                : { publicSpecialistWageMarket: false, publicSpecialistWageCents: clamped },
                          });
                        };
                        return (
                          <div className="bg-[#0F151D] border border-[#2A3441] rounded px-2.5 py-2 space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="text-[#E6EDF3] font-medium">{cfg.label}</span>
                              <label className="flex items-center gap-1.5 text-[11px] text-[#94A3B8] cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={cfg.isMarket}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    onDispatch({
                                      type: 'UPDATE_REGION_POLICY',
                                      cityId: city.id,
                                      patch:
                                        cfg.key === 'workers'
                                          ? {
                                              publicWorkerWageMarket: checked,
                                              publicWorkerWageCents: cfg.mktCents,
                                            }
                                          : {
                                              publicSpecialistWageMarket: checked,
                                              publicSpecialistWageCents: cfg.mktCents,
                                            },
                                    });
                                  }}
                                  className="accent-[#E08A3C] w-3.5 h-3.5 cursor-pointer"
                                />
                                <span>Рыночная зарплата</span>
                              </label>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tabular">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className={cfg.isMarket ? 'text-[#E6EDF3]' : 'text-[#60A5FA] font-semibold'}>
                                  {(cfg.pubCents / 100).toFixed(2)} Кр/1к
                                </span>
                                {!cfg.isMarket && (
                                  <span className="text-[10px] text-[#8B98A8] whitespace-nowrap">
                                    рынок {(cfg.mktCents / 100).toFixed(2)}
                                    {diffPct !== 0 && (
                                      <span
                                        className={`ml-1 ${diffPct > 0 ? 'text-[#22C55E]' : 'text-[#F59E0B]'}`}
                                      >
                                        ({diffPct > 0 ? '+' : ''}
                                        {diffPct}%)
                                      </span>
                                    )}
                                  </span>
                                )}
                              </div>
                              {!cfg.isMarket ? (
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    disabled={cfg.pubCents <= cfg.minCents}
                                    onClick={() => applyWage(cfg.pubCents - WAGE_MANUAL_STEP_LARGE_CENTS)}
                                    className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] disabled:opacity-35 text-[10px] text-[#E6EDF3]"
                                    title="−5 Кр / 1 000"
                                  >
                                    −5
                                  </button>
                                  <button
                                    type="button"
                                    disabled={cfg.pubCents <= cfg.minCents}
                                    onClick={() => applyWage(cfg.pubCents - WAGE_MANUAL_STEP_SMALL_CENTS)}
                                    className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] disabled:opacity-35 text-[10px] text-[#E6EDF3]"
                                    title="−1 Кр / 1 000"
                                  >
                                    −1
                                  </button>
                                  <button
                                    type="button"
                                    disabled={cfg.pubCents >= cfg.maxCents}
                                    onClick={() => applyWage(cfg.pubCents + WAGE_MANUAL_STEP_SMALL_CENTS)}
                                    className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] disabled:opacity-35 text-[10px] text-[#E6EDF3]"
                                    title="+1 Кр / 1 000"
                                  >
                                    +1
                                  </button>
                                  <button
                                    type="button"
                                    disabled={cfg.pubCents >= cfg.maxCents}
                                    onClick={() => applyWage(cfg.pubCents + WAGE_MANUAL_STEP_LARGE_CENTS)}
                                    className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] disabled:opacity-35 text-[10px] text-[#E6EDF3]"
                                    title="+5 Кр / 1 000"
                                  >
                                    +5
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[10px] text-[#64748B]">авто (рынок)</span>
                              )}
                            </div>
                          </div>
                        );
                      };

                      return (
                        <div className="bg-[#141A21] border border-[#2A3441] rounded p-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-[#E6EDF3] font-medium">Зарплаты гос. сектора</span>
                            <span className="text-[10px] text-[#8B98A8]">только госдоля активов</span>
                          </div>
                          {renderWageRow({
                            key: 'workers',
                            label: 'Рабочие',
                            isMarket: pubWorkerMarket,
                            pubCents: pubWorkerCents,
                            mktCents: mktWorkerCents,
                            minCents: MIN_WORKER_WAGE_CENTS_PER_1K,
                            maxCents: MAX_WORKER_WAGE_CENTS_PER_1K,
                          })}
                          {renderWageRow({
                            key: 'specialists',
                            label: 'Специалисты',
                            isMarket: pubSpecMarket,
                            pubCents: pubSpecCents,
                            mktCents: mktSpecCents,
                            minCents: MIN_SPECIALIST_WAGE_CENTS_PER_1K,
                            maxCents: MAX_SPECIALIST_WAGE_CENTS_PER_1K,
                          })}
                          <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-[#8B98A8] font-mono-tabular pt-0.5">
                            <span>Лимит перетока: {formatPop(switchCap)}/ход ({Math.round(LABOR_WAGE_SWITCH_CAP_PCT * 100)}%)</span>
                            {switched > 0 && (
                              <span className="text-[#FACC15]">
                                Перешло: {formatPop(switched)} → {switchDir === 'to_private' ? 'частн.' : 'гос.'}
                              </span>
                            )}
                          </div>
                          {(topupCr > 0 || savingsCr > 0) && (
                            <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono-tabular text-[#94A3B8]">
                              {topupCr > 0 && <span className="text-[#F87171]">Доплата казны: −{topupCr.toFixed(1)} Кр</span>}
                              {savingsCr > 0 && <span className="text-[#22C55E]">Экономия госдоли: +{savingsCr.toFixed(1)} Кр</span>}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Fiscal Policy Steppers */}
                    <div className="space-y-1.5 pt-1">

                      <div className="flex items-center justify-between text-xs bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                        <div>
                          <div className="text-[#E6EDF3]">Подоходный налог</div>
                          <div className="text-[10px] text-[#22C55E] font-mono-tabular">
                            +{regSnap.incomeTaxCollected} Кред/ход
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  incomeTaxRate: Math.max(0, city.policy.incomeTaxRate - TAX_STEP_LARGE),
                                },
                              })
                            }
                            className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[10px] text-[#E6EDF3]"
                            title="−5%"
                          >
                            −5
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  incomeTaxRate: Math.max(0, city.policy.incomeTaxRate - TAX_STEP_SMALL),
                                },
                              })
                            }
                            className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[10px] text-[#E6EDF3]"
                            title="−1%"
                          >
                            −1
                          </button>
                          <span className="font-mono-tabular w-9 text-center text-[#E6EDF3]">
                            {city.policy.incomeTaxRate}%
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  incomeTaxRate: Math.min(INCOME_TAX_MAX, city.policy.incomeTaxRate + TAX_STEP_SMALL),
                                },
                              })
                            }
                            className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[10px] text-[#E6EDF3]"
                            title="+1%"
                          >
                            +1
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  incomeTaxRate: Math.min(INCOME_TAX_MAX, city.policy.incomeTaxRate + TAX_STEP_LARGE),
                                },
                              })
                            }
                            className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[10px] text-[#E6EDF3]"
                            title="+5%"
                          >
                            +5
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                        <div>
                          <div className="text-[#E6EDF3]">Налог с продаж</div>
                          <div className="text-[10px] text-[#22C55E] font-mono-tabular">
                            +{regSnap.salesTaxCollected} Кред/ход
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  salesTaxRate: Math.max(0, city.policy.salesTaxRate - TAX_STEP_LARGE),
                                },
                              })
                            }
                            className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[10px] text-[#E6EDF3]"
                            title="−5%"
                          >
                            −5
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  salesTaxRate: Math.max(0, city.policy.salesTaxRate - TAX_STEP_SMALL),
                                },
                              })
                            }
                            className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[10px] text-[#E6EDF3]"
                            title="−1%"
                          >
                            −1
                          </button>
                          <span className="font-mono-tabular w-9 text-center text-[#E6EDF3]">
                            {city.policy.salesTaxRate}%
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  salesTaxRate: Math.min(SALES_TAX_MAX, city.policy.salesTaxRate + TAX_STEP_SMALL),
                                },
                              })
                            }
                            className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[10px] text-[#E6EDF3]"
                            title="+1%"
                          >
                            +1
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  salesTaxRate: Math.min(SALES_TAX_MAX, city.policy.salesTaxRate + TAX_STEP_LARGE),
                                },
                              })
                            }
                            className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[10px] text-[#E6EDF3]"
                            title="+5%"
                          >
                            +5
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                        <div>
                          <div className="text-[#E6EDF3]">Субсидия пулу/ход</div>
                          <div className="text-[10px] text-[#8B98A8] font-mono-tabular">
                            Доверие частн.: {city.privateEco.privateConfidence}%
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  subsidyPerTurn: stepValue(SUBSIDY_PER_TURN_STEPS, city.policy.subsidyPerTurn, -1),
                                },
                              })
                            }
                            className="w-6 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[#E6EDF3]"
                          >
                            −
                          </button>
                          <span className="font-mono-tabular w-10 text-center text-[#E6EDF3]">
                            {city.policy.subsidyPerTurn}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  subsidyPerTurn: stepValue(SUBSIDY_PER_TURN_STEPS, city.policy.subsidyPerTurn, 1),
                                },
                              })
                            }
                            className="w-6 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[#E6EDF3]"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 4: ARMY */}
                {cityTab === 'army' && city.owner === -1 && city.neutralArmy && (
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-2 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#E6EDF3]">Частная городская милиция</span>
                      <span className="font-mono-tabular text-[#E6EDF3]">
                        {formatPop(city.neutralArmy.personnel)} чел.
                      </span>
                    </div>
                    <div className="flex justify-between text-[10px] text-[#8B98A8] font-mono-tabular">
                      <span>Целевая численность</span>
                      <span>{formatPop(city.neutralArmy.targetPersonnel)}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1 text-[10px] font-mono-tabular">
                      <div><span className="text-[#8B98A8]">Еда </span>{city.neutralArmy.lastFoodUse.toFixed(1)}</div>
                      <div><span className="text-[#8B98A8]">БК </span>{city.neutralArmy.lastAmmoUse.toFixed(1)}</div>
                      <div><span className="text-[#8B98A8]">ЗП </span>{city.neutralArmy.lastWages.toFixed(1)}</div>
                    </div>
                  </div>
                )}

                {cityTab === 'army' && city.owner === state.currentFaction && !canAct && (
                  <div className="text-[11px] text-[#8B98A8]">
                    Формирование войск доступно во время вашего хода.
                  </div>
                )}

                {cityTab === 'army' && canAct && city.owner === state.currentFaction && (
                  <>
                    {/* Unit Recruitment (from Models + Reserves + optional HQ) */}
                    <div className="space-y-2">
                      {(() => {
                        const hqCount = state.units.filter(
                          (u) => u.owner === state.currentFaction && u.isHq
                        ).length;
                        const orderIdx = new Map(UNIT_CHASSIS_LIST.map((c, i) => [c, i]));
                        const models = getLatestFactionModels(state, state.currentFaction).sort(
                          (a, b) =>
                            (orderIdx.get(a.chassis) ?? 99) - (orderIdx.get(b.chassis) ?? 99)
                        );
                        const availPop = Math.max(0, city.pop - 500);
                        const hqLimitReached = recruitAsHq && hqCount >= HQ_LIMIT;
                        return (
                          <>
                            <div className="text-xs font-semibold text-[#E6EDF3] flex items-center justify-between gap-2">
                              <span>Формирование войск</span>
                              {city.builtUnitTurn === state.turn ? (
                                <span className="text-[11px] text-[#F59E0B]">Лимит: 1/ход</span>
                              ) : hqLimitReached ? (
                                <span className="text-[11px] text-[#EF4444]">
                                  Штабов {hqCount}/{HQ_LIMIT}
                                </span>
                              ) : null}
                            </div>

                            <label className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] text-[11px] cursor-pointer">
                              <span className="flex items-center gap-1.5 text-[#E6EDF3]">
                                <input
                                  type="checkbox"
                                  checked={recruitAsHq}
                                  onChange={(e) => setRecruitAsHq(e.target.checked)}
                                  className="accent-[#FACC15]"
                                />
                                <span>Сформировать как Штаб ({hqCount}/{HQ_LIMIT})</span>
                              </span>
                              <span className="font-mono-tabular text-[10px] text-[#FACC15]">
                                +15 HiT, +120 Кр
                              </span>
                            </label>

                            <div className="space-y-1.5">
                              {models.map((m) => {
                                const reserveAvail = getReserveAmount(state, state.currentFaction, m.id);
                                const minSteps = Math.max(1, Math.ceil(m.minFormSize / m.step));
                                const fullSteps = Math.max(minSteps, Math.round(m.fullSize / m.step));
                                let chosenSize = 0;
                                let chosenRes = 0;
                                let chosenFreshPop = 0;
                                let chosenCost: ReturnType<typeof addResourceCosts> = {};
                                let chosenProcCredits = 0;

                                for (let steps = fullSteps; steps >= minSteps; steps--) {
                                  const targetSize = steps * m.step;
                                  const fromRes = Math.min(
                                    targetSize,
                                    Math.floor(reserveAvail / m.step) * m.step
                                  );
                                  const freshSize = Math.max(0, targetSize - fromRes);
                                  const freshSteps = Math.ceil(freshSize / m.step);
                                  const freshPop = getPopulationForSize(m, freshSize);
                                  if (freshPop > availPop) continue;

                                  let cost = addResourceCosts(
                                    getModelStepsCost(m, freshSteps),
                                    getUnitPocketSupplyCost(m, targetSize)
                                  );
                                  if (recruitAsHq) cost = addResourceCosts(cost, HQ_SURCHARGE);
                                  const proc = resolveCostWithProcurement(
                                    stockpile,
                                    privStock,
                                    cost,
                                    autoProcure,
                                    city
                                  );
                                  if (proc.affordable) {
                                    chosenSize = targetSize;
                                    chosenRes = fromRes;
                                    chosenFreshPop = freshPop;
                                    chosenCost = cost;
                                    chosenProcCredits = proc.procurementCredits;
                                    break;
                                  }
                                }

                                const fallbackBase = addResourceCosts(
                                  getModelStepsCost(m, fullSteps),
                                  getUnitPocketSupplyCost(m, fullSteps * m.step)
                                );
                                const fallbackCost = recruitAsHq
                                  ? addResourceCosts(fallbackBase, HQ_SURCHARGE)
                                  : fallbackBase;
                                const displayCost = chosenSize > 0 ? chosenCost : fallbackCost;
                                const canRecruit =
                                  city.builtUnitTurn !== state.turn && !hqLimitReached && chosenSize > 0;

                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    disabled={!canRecruit}
                                    onClick={() =>
                                      onDispatch({
                                        type: 'RECRUIT_UNIT',
                                        cityId: city.id,
                                        modelId: m.id,
                                        asHq: recruitAsHq,
                                      })
                                    }
                                    className="w-full px-3 py-2 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                                  >
                                    <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                                      <span className="text-xs font-medium text-[#E6EDF3] truncate">
                                        {m.name}{' '}
                                        <span className="font-mono-tabular text-[10.5px] text-[#8B98A8] font-normal">
                                          Mk.{m.designVersion}
                                          {chosenSize > 0 && chosenSize < m.fullSize
                                            ? ` (${chosenSize}/${m.fullSize})`
                                            : ''}
                                        </span>
                                      </span>
                                      <span className="font-mono-tabular text-[10.5px] shrink-0">
                                        {chosenRes > 0 && (
                                          <span className="text-[#22C55E] mr-1.5">
                                            рез.{chosenRes}
                                          </span>
                                        )}
                                        <span className="text-[#F87171]">
                                          −{chosenSize > 0 ? chosenFreshPop : getPopulationForSize(m, m.fullSize)} чел.
                                        </span>
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono-tabular whitespace-nowrap">
                                      <span className="text-[#8B98A8]">
                                        Пх/Тх {m.softAtk}/{m.hardAtk} · Прб {m.penetration} · ОД {m.mv} · Дл {m.range}
                                      </span>
                                      {reserveAvail > 0 && chosenRes === 0 && (
                                        <span className="text-[#22C55E]">Рез: {reserveAvail}</span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                                      <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Цена</span>
                                      <CostLabel cost={displayCost} stockpile={stockpile} compact />
                                      {chosenProcCredits > 0 && (
                                        <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                                          рынок +{chosenProcCredits} Кр
                                        </span>
                                      )}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  </>
                )}
                </div>
              </div>
            );
          })()}

          {/* Open-Map Construction moved to PropertyAssetsPanel */}
          {canAct && isOwnedByCurrent && !city && isTilePassable(tile) && (
            <div className="p-4 text-[11px] text-[#8B98A8]">
              Открытие и расширение объектов на гексе выполняются через панель «Активы гекса» выше.
            </div>
          )}

          {canAct && !isOwnedByCurrent && !city && isTilePassable(tile) && (
            <div className="p-4 text-xs text-[#8B98A8]">
              Чтобы строить здания и дороги на этом гексе, включите его в границы фракции: подведите сюда отряд.
            </div>
          )}
        </>
      )}
    </aside>
  );
};
