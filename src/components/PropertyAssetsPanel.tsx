import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  ChevronsDownUp,
  ChevronsUpDown,
  Pause,
  Play,
  Plus,
  Trash2,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  ASSET_CONSTRUCTION_PROGRESS_BPS,
  ASSET_SECTOR_LIST,
  SECTOR_DEFS,
  compareExpandVsOpen,
  expansionRangeCostCents,
  getAssetHardCap,
  getRecyclerRadius,
  hexOpenTotalCostCents,
  sortSectorsForUi,
  unitCostCents,
} from '../game/constants';
import { hexDistance, hexKey } from '../game/hexMath';
import { findAutoRoadPlan } from '../game/logistics';
import { formatCreditsFromCents, getOwnershipShares, totalEquityCents } from '../game/money';
import { getBuilderWageMultiplier } from '../game/wages';
import { getPlanetBuildCostMult } from '../game/planet/modifiers';
import { getWarehouseTotal } from '../game/warehouse';
import {
  checkAssetMaterialCost,
  checkAutoRoadAffordability,
  computeAssetTurnFlows,
  computeCityPropertyPreview,
  evaluateAssetSite,
  formatAssetSectorFlow,
  getAssetOperationalIssues,
  getRecyclerAdjacencyBonus,
  getReserveRatioForAsset,
  getTotalForestTimberInRadius,
  getWoodAssetRadius,
  type AssetTurnFlows,
} from '../game/propertyEconomy';
import type {
  AssetConstruction,
  AssetSector,
  City,
  GameAction,
  GameState,
  HexTile,
  LogisticsSnapshot,
  PropertyAsset,
} from '../game/types';
import { CostLabel } from './CostLabel';

function formatMatCost(steel: number, hitech = 0): string {
  const parts: string[] = [];
  if (steel > 0) parts.push(`${steel} Ст`);
  if (hitech > 0) parts.push(`${hitech} HT`);
  return parts.join(', ');
}

function fmtFlow(value: number): string {
  if (Math.abs(value) >= 100) return Math.round(value).toString();
  const r = Number(value.toFixed(1));
  return Number.isInteger(r) ? r.toString() : r.toFixed(1);
}

function getConstructionStatusMeta(c: AssetConstruction): { label: string; cls: string } {
  if (c.status === 'paused') {
    return {
      label: c.waitReason === 'captured' ? 'на паузе (захвачен)' : 'на паузе',
      cls: 'text-[#F59E0B] border-[#F59E0B]/50 bg-[#F59E0B]/10',
    };
  }
  if (c.status === 'frozen') {
    return {
      label: c.waitReason === 'frozen_stalled' ? 'заморожена (простой)' : 'заморожена',
      cls: 'text-[#94A3B8] border-[#64748B]/50 bg-[#64748B]/10',
    };
  }
  switch (c.waitReason) {
    case 'steel':
      return { label: 'ждёт сталь', cls: 'text-[#F59E0B] border-[#F59E0B]/50 bg-[#F59E0B]/10' };
    case 'hitech':
      return { label: 'ждёт электронику', cls: 'text-[#C084FC] border-[#C084FC]/50 bg-[#C084FC]/10' };
    case 'in_transit':
      return { label: 'в пути', cls: 'text-[#38BDF8] border-[#38BDF8]/50 bg-[#38BDF8]/10' };
    case 'budget':
      return { label: 'ждёт бюджет', cls: 'text-[#FCA5A5] border-[#EF4444]/50 bg-[#EF4444]/10' };
    default:
      return { label: 'в работе', cls: 'text-[#4ADE80] border-[#22C55E]/40 bg-[#22C55E]/10' };
  }
}

function AssetSectorFlow({ sector }: { sector: AssetSector }) {
  const parts = formatAssetSectorFlow(sector).split(/(\s{2,})/);
  return (
    <>
      {parts.map((part, index) => (
        <span
          key={index}
          className={
            /[0-9]/.test(part) && /[−-]/.test(part)
              ? 'text-[#F87171]'
              : /[0-9]/.test(part) && /\+/.test(part)
                ? 'text-[#22C55E]'
                : 'text-[#94A3B8]'
          }
        >
          {part}
        </span>
      ))}
    </>
  );
}

function AssetActualFlows({
  flows,
  paused,
  workingWorkers,
  maxWorkers,
}: {
  flows: AssetTurnFlows;
  paused?: boolean;
  workingWorkers: number;
  maxWorkers: number;
}) {
  const prodEntries = flows.entries.filter((e) => e.kind === 'prod');
  const consEntries = flows.entries.filter((e) => e.kind === 'cons');

  return (
    <div className="rounded bg-[#0F151D] border border-[#1E293B] px-2 py-1.5 space-y-0.5 text-[10px] font-mono">
      <div className="flex items-center justify-between gap-2 text-[9.5px] text-[#8B98A8]">
        <span>Выпуск и расход за ход</span>
        <span
          className="inline-flex items-center gap-1 shrink-0"
          title="Фактически занятые рабочие / максимум, необходимый для текущих активов"
        >
          <Users className="w-2.5 h-2.5 text-[#94A3B8]" />
          <span>
            Раб:{' '}
            <span
              className={
                workingWorkers < maxWorkers && !paused ? 'text-[#F59E0B]' : 'text-[#E2E8F0]'
              }
            >
              {workingWorkers} / {maxWorkers}
            </span>
          </span>
        </span>
      </div>
      {paused ? (
        <div className="text-[#F59E0B]">На паузе · 0/ход</div>
      ) : prodEntries.length === 0 && consEntries.length === 0 ? (
        <div className="text-[#64748B]">Без материального выпуска/расхода</div>
      ) : (
        <div className="space-y-0.5 leading-snug">
          {prodEntries.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-[#64748B] shrink-0">Выпуск:</span>
              {prodEntries.map((e) => (
                <span key={e.key} className="text-[#22C55E] whitespace-nowrap">
                  {e.label} +{fmtFlow(e.amount)}
                </span>
              ))}
            </div>
          )}
          {consEntries.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-[#64748B] shrink-0">Расход:</span>
              {consEntries.map((e) => (
                <span key={e.key} className="text-[#F87171] whitespace-nowrap">
                  {e.label} −{fmtFlow(e.amount)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface ExpandTooltipState {
  title: string;
  costLine: string;
  reason?: string;
  deltaFlows: AssetTurnFlows;
  afterFlows: AssetTurnFlows;
  deltaUnits: number;
  afterUnits: number;
  deltaWorkers: number;
  afterWorkers: number;
  left: number;
  anchorTop: number;
  anchorBottom: number;
  placement: 'below' | 'above';
}

interface PropertyAssetsPanelProps {
  state: GameState;
  tile: HexTile;
  city: City | null;
  canAct: boolean;
  logistics?: LogisticsSnapshot;
  onDispatch: (action: GameAction) => void;
  hideHeader?: boolean;
  hideOpenList?: boolean;
  compact?: boolean;
  sectorFilter?: (sector: AssetSector) => boolean;
  includeAllCityAssets?: boolean;
  titleOverride?: string;
  bulkDetailsCommand?: { expanded: boolean; version: number } | null;
  hideBulkDetailsControls?: boolean;
}

export const PropertyAssetsPanel: React.FC<PropertyAssetsPanelProps> = ({
  state,
  tile,
  city,
  canAct,
  logistics,
  onDispatch,
  hideHeader = false,
  hideOpenList = false,
  compact = false,
  sectorFilter,
  includeAllCityAssets = false,
  titleOverride,
  bulkDetailsCommand = null,
  hideBulkDetailsControls = false,
}) => {
  const [showOpenList, setShowOpenList] = useState(false);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [expandTip, setExpandTip] = useState<ExpandTooltipState | null>(null);
  const expandTipRef = useRef<HTMLDivElement | null>(null);
  const [detailsState, setDetailsState] = useState<{
    defaultExpanded: boolean;
    overrides: Record<string, boolean>;
  }>({ defaultExpanded: false, overrides: {} });

  // Measure actual tooltip height after render so it flips above the button whenever
  // placing it below would clip or overlap the cursor/button.
  useLayoutEffect(() => {
    if (!expandTip || !expandTipRef.current) return;
    const h = expandTipRef.current.getBoundingClientRect().height;
    const gap = 8;
    const spaceBelow = window.innerHeight - expandTip.anchorBottom - gap - 10;
    const spaceAbove = expandTip.anchorTop - gap - 10;
    const shouldBeAbove = h > spaceBelow && spaceAbove >= Math.min(h, spaceBelow + 1);
    const nextPlacement: 'below' | 'above' = shouldBeAbove ? 'above' : 'below';
    if (nextPlacement !== expandTip.placement) {
      setExpandTip((prev) => (prev ? { ...prev, placement: nextPlacement } : prev));
    }
  }, [expandTip]);

  useEffect(() => {
    if (!bulkDetailsCommand) return;
    setDetailsState({
      defaultExpanded: bulkDetailsCommand.expanded,
      overrides: {},
    });
  }, [bulkDetailsCommand]);

  const isAssetExpanded = (id: string) =>
    detailsState.overrides[id] ?? detailsState.defaultExpanded;
  const toggleAssetExpanded = (id: string) => {
    setDetailsState((prev) => ({
      ...prev,
      overrides: {
        ...prev.overrides,
        [id]: !(prev.overrides[id] ?? prev.defaultExpanded),
      },
    }));
  };

  const regionCity = useMemo(
    () =>
      city ??
      state.cities.find((c) => c.id === tile.regionCityId) ??
      state.cities.find((c) => c.owner === tile.owner) ??
      null,
    [city, state.cities, tile.regionCityId, tile.owner]
  );

  const hexId = hexKey(tile.x, tile.y);
  const assets = useMemo(() => {
    const raw = (state.assets ?? []).filter((a) => {
      if (a.units <= 0) return false;
      if (city && includeAllCityAssets) return a.cityId === city.id;
      if (city) return a.cityId === city.id && (a.hexId === null || a.hexId === hexId);
      return a.hexId === hexId;
    });
    const filtered = sectorFilter ? raw.filter((a) => sectorFilter(a.sector)) : raw;
    const order = sortSectorsForUi(filtered.map((a) => a.sector));
    const rank = new Map<AssetSector, number>();
    order.forEach((s, i) => {
      if (!rank.has(s)) rank.set(s, i);
    });
    return [...filtered].sort((a, b) => {
      const ra = rank.get(a.sector) ?? 99;
      const rb = rank.get(b.sector) ?? 99;
      if (ra !== rb) return ra - rb;
      return b.units - a.units;
    });
  }, [state.assets, city, hexId, includeAllCityAssets, sectorFilter]);

  const candidateSectors = useMemo(() => {
    if (hideOpenList || !regionCity) return [];
    const riverSet = new Set(state.riverEdges);
    const out: Array<{
      sector: AssetSector;
      openCostCents: number;
      starterUnits: number;
      payback: number | null;
      matCheck: ReturnType<typeof checkAssetMaterialCost>;
      roadPlan: ReturnType<typeof findAutoRoadPlan>;
    }> = [];
    const roadPlan =
      !city && regionCity.owner >= 0
        ? findAutoRoadPlan(state, tile.x, tile.y, regionCity.owner, 'steel')
        : { pathTiles: [], neededTiles: [], cost: {} };
    for (const sector of sortSectorsForUi(ASSET_SECTOR_LIST)) {
      if (sectorFilter && !sectorFilter(sector)) continue;
      const def = SECTOR_DEFS[sector];
      if (city && !def.isUrban && sector !== 'recycler') continue;
      if (!city && def.isUrban) continue;
      if (assets.some((a) => a.units > 0 && a.sector === sector)) continue;
      const ev = evaluateAssetSite(state, regionCity, sector, def.isUrban ? null : tile, riverSet);
      if (!ev.valid) continue;
      const preview = computeCityPropertyPreview(state, regionCity, sector, def.isUrban ? null : tile, null);
      const matCheck = checkAssetMaterialCost(
        regionCity,
        'state',
        sector,
        preview.openCost.starterUnits,
        true,
        state,
        tile.x,
        tile.y
      );
      out.push({
        sector,
        openCostCents: preview.openCost.totalCents,
        starterUnits: preview.openCost.starterUnits,
        payback: preview.paybackTurns,
        matCheck,
        roadPlan: !def.isUrban ? roadPlan : { pathTiles: [], neededTiles: [], cost: {} },
      });
    }
    return out;
  }, [hideOpenList, regionCity, city, tile, assets, state, sectorFilter]);

  const openConstructions = useMemo(() => {
    return (state.assetConstructions ?? []).filter((c) => {
      if (c.kind !== 'open') return false;
      if (city && includeAllCityAssets) return c.cityId === city.id;
      if (city) return c.cityId === city.id && (c.hexId === null || c.hexId === hexId);
      return c.hexId === hexId;
    });
  }, [state.assetConstructions, city, hexId, includeAllCityAssets]);

  if (!regionCity && assets.length === 0 && openConstructions.length === 0) return null;
  if (hideOpenList && assets.length === 0 && openConstructions.length === 0) return null;

  const isNeutral = (regionCity?.owner ?? tile.owner) < 0;
  const driftCents = state.lastMoneyDriftCents ?? 0;
  const treasuryCents =
    !isNeutral && regionCity ? Math.trunc(state.treasuryCents?.[regionCity.owner] ?? 0) : 0;

  const openExpandTip = (
    e: React.MouseEvent<HTMLElement>,
    asset: PropertyAsset,
    deltaUnits: number,
    costCents: number,
    matText: string,
    reason?: string
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const tipW = 264;
    const estH = 260;
    const gap = 8;
    const left = Math.min(Math.max(10, rect.left), window.innerWidth - tipW - 10);
    const spaceBelow = window.innerHeight - rect.bottom - gap - 10;
    const spaceAbove = rect.top - gap - 10;
    const placement: 'below' | 'above' =
      spaceBelow >= estH || spaceBelow >= spaceAbove ? 'below' : 'above';
    const deltaFlows = computeAssetTurnFlows(state, asset, logistics, deltaUnits, {
      ignorePaused: true,
    });
    const afterFlows = computeAssetTurnFlows(state, asset, logistics, asset.units + deltaUnits, {
      ignorePaused: true,
    });
    const workersPerUnit = SECTOR_DEFS[asset.sector].workersPerUnit;
    setExpandTip({
      title: `Расширение +${deltaUnits} ед. · ${SECTOR_DEFS[asset.sector].name}`,
      costLine: `${formatCreditsFromCents(costCents)} Кр${matText ? ` · ${matText}` : ''}`,
      reason,
      deltaFlows,
      afterFlows,
      deltaUnits,
      afterUnits: asset.units + deltaUnits,
      deltaWorkers: deltaUnits * workersPerUnit,
      afterWorkers: (asset.units + deltaUnits) * workersPerUnit,
      left,
      anchorTop: rect.top,
      anchorBottom: rect.bottom,
      placement,
    });
  };

  return (
    <div
      className={
        compact
          ? 'space-y-1.5'
          : 'rounded-lg border border-[#2A3441] bg-[#0F141B]/90 p-2.5 space-y-2'
      }
    >
      {!hideHeader && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#CBD5E1] min-w-0">
            <Building2 className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
            <span className="truncate">{titleOverride ?? (city ? 'Городские активы и доли' : 'Активы гекса')}</span>
            <span className="text-[#64748B] font-normal shrink-0">({assets.length})</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!hideBulkDetailsControls && assets.length > 0 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setDetailsState({ defaultExpanded: false, overrides: {} })}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#38BDF8] text-[9.5px] text-[#94A3B8] hover:text-[#E2E8F0] transition-colors"
                  title="Скрыть дополнительную информацию по всем активам"
                >
                  <ChevronsDownUp className="w-2.5 h-2.5" />
                  <span>Свернуть все</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDetailsState({ defaultExpanded: true, overrides: {} })}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#38BDF8] text-[9.5px] text-[#94A3B8] hover:text-[#E2E8F0] transition-colors"
                  title="Показать дополнительную информацию по всем активам"
                >
                  <ChevronsUpDown className="w-2.5 h-2.5" />
                  <span>Развернуть все</span>
                </button>
              </div>
            )}
            <div
              className={`text-[10px] font-mono ${driftCents === 0 ? 'text-[#22C55E]' : 'text-[#F87171]'}`}
              title="Контроль сохранения денег за последний ход (в центах)"
            >
              Δ={driftCents}ц
            </div>
          </div>
        </div>
      )}

      {assets.length === 0 && !hideOpenList && (
        <div className="text-[11px] text-[#64748B] py-1">
          Пока нет открытых активов в этом разделе.
        </div>
      )}

      <div className="space-y-2">
        {assets.map((asset: PropertyAsset) => {
          const def = SECTOR_DEFS[asset.sector];
          const shares = getOwnershipShares(asset.equityCents);
          const cap = getAssetHardCap(asset);
          const capText = asset.hardCap === null && asset.sector !== 'recycler' ? '∞' : String(cap);
          const totalEq = totalEquityCents(asset.equityCents);
          const add10 = Math.min(10, Math.max(0, cap - asset.units));
          const reserveRatio = getReserveRatioForAsset(state, asset);
          const wageMult = getBuilderWageMultiplier(regionCity) * getPlanetBuildCostMult(state);
          const nextCost1 = unitCostCents(asset.sector, asset.units, reserveRatio, wageMult);
          const nextCost10 = expansionRangeCostCents(asset.sector, asset.units, add10, reserveRatio, wageMult);
          const matCheck1 = regionCity
            ? checkAssetMaterialCost(regionCity, 'state', asset.sector, 1, false, state, tile.x, tile.y, asset.units, reserveRatio)
            : null;
          const matCheck10 = regionCity
            ? checkAssetMaterialCost(regionCity, 'state', asset.sector, add10, false, state, tile.x, tile.y, asset.units, reserveRatio)
            : null;
          const activeConstruction = (state.assetConstructions ?? []).find(
            (c) => c.kind === 'expand' && c.assetId === asset.id
          );
          const hasPendingOrder = (state.pendingAssetOrders ?? []).some(
            (o) => o.kind === 'expand' && o.assetId === asset.id
          );
          const hasUnfinished = Boolean(activeConstruction || hasPendingOrder);
          const canExpand1 = asset.units < cap && !hasUnfinished;
          const canExpand10 = add10 > 0 && !hasUnfinished;
          const matText1 = matCheck1 ? formatMatCost(matCheck1.cost.steel, matCheck1.cost.hitech) : '';
          const matText10 = matCheck10 ? formatMatCost(matCheck10.cost.steel, matCheck10.cost.hitech) : '';
          const dist =
            !def.isUrban && regionCity
              ? hexDistance(regionCity.x, regionCity.y, tile.x, tile.y, state.width)
              : 0;
          const comp =
            !def.isUrban && regionCity
              ? compareExpandVsOpen(asset.sector, asset.units, 1, Math.max(1, dist + 1))
              : null;

          const statePct = Math.round(shares.state * 100);
          const workersPct = Math.round(shares.workers * 100);
          const specPct = Math.round(shares.specialists * 100);
          const elitesPct = Math.max(0, 100 - statePct - workersPct - specPct);
          const buyFromOwner =
            asset.equityCents.elites > 0
              ? 'elites'
              : asset.equityCents.specialists > 0
                ? 'specialists'
                : 'workers';
          const buyChunkCents = Math.min(
            asset.equityCents[buyFromOwner],
            Math.max(1000, Math.round(totalEq * 0.1))
          );
          const sellChunkCents = Math.min(
            asset.equityCents.state,
            Math.max(1000, Math.round(totalEq * 0.1))
          );
          const stateLoadPct = Math.max(0, Math.min(100, Math.round((asset.stateLoadPct ?? 100) / 10) * 10));
          const maxWorkers = asset.units * def.workersPerUnit;
          const workingWorkers = asset.paused ? 0 : (asset.lastWorkersAllocated ?? 0);
          const issues = getAssetOperationalIssues(state, asset, logistics);
          const blocked = issues.some((issue) => issue.severity === 'blocked');
          const actualFlows = computeAssetTurnFlows(state, asset, logistics);

          const reason1 = isNeutral
            ? 'Нельзя расширять актив нейтрального города: сначала захватите город'
            : hasUnfinished
              ? 'Для этого актива уже есть незавершённая стройка'
              : asset.units >= cap
                ? asset.sector === 'recycler'
                  ? `Достигнут лимит утилизатора (${cap})`
                  : 'Достигнут предел гекса'
                : treasuryCents < nextCost1
                  ? 'Будет создан заказ: первая покупка сразу, остальное по ходам'
                  : matCheck1?.reason
                    ? `${matCheck1.reason} — заказ будет докупать сам`
                    : undefined;
          const reason10 = isNeutral
            ? 'Нельзя расширять актив нейтрального города: сначала захватите город'
            : hasUnfinished
              ? 'Для этого актива уже есть незавершённая стройка'
              : add10 <= 0
                ? asset.sector === 'recycler'
                  ? `Достигнут лимит утилизатора (${cap})`
                  : 'Достигнут предел гекса'
                : treasuryCents < nextCost10
                  ? 'Будет создан заказ: первая покупка сразу, остальное по ходам'
                  : matCheck10?.reason
                    ? `${matCheck10.reason} — заказ будет докупать сам`
                    : undefined;

          const expanded = isAssetExpanded(asset.id);

          return (
            <div
              key={asset.id}
              className="rounded border border-[#253040] bg-[#141B24] p-2 space-y-1.5 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-[#E2E8F0] min-w-0">
                  <span className="truncate">{def.name}</span>
                  {includeAllCityAssets && asset.hexId && (
                    <span className="text-[9.5px] font-mono text-[#64748B] shrink-0">
                      [{asset.hexId}]
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleAssetExpanded(asset.id)}
                    className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#0F151D] hover:border-[#38BDF8] text-[9.5px] font-normal text-[#94A3B8] hover:text-[#E2E8F0] shrink-0 transition-colors"
                    title={expanded ? 'Скрыть подробности' : 'Показать подробности'}
                  >
                    {expanded ? 'Свернуть' : 'Развернуть'}
                  </button>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 font-mono">
                  {asset.paused && <span className="text-[10px] text-[#F59E0B]">ПАУЗА</span>}
                  {issues.length > 0 && !asset.paused && (
                    <span className={`text-[10px] ${blocked ? 'text-[#F87171]' : 'text-[#F59E0B]'}`}>
                      {blocked ? 'НЕ РАБОТАЕТ' : 'ОГРАНИЧЕНО'}
                    </span>
                  )}
                  {asset.lastLossDownsize && (
                    <span className="text-[10px] text-[#F87171]">↓УБЫТ</span>
                  )}
                  {!canAct && (
                    <span className="text-[#38BDF8]">
                      {asset.units} / {capText}
                    </span>
                  )}
                </div>
              </div>

              {asset.sector === 'recycler' && asset.hexId && (() => {
                const rTile = state.tiles.find((t) => hexKey(t.x, t.y) === asset.hexId);
                if (!rTile) return null;
                const rad = getRecyclerRadius(asset.units);
                const bonusPct = Math.round(getRecyclerAdjacencyBonus(state, rTile) * 100);
                return (
                  <div className="flex items-center justify-between text-[10.5px] font-mono-tabular text-[#8B98A8] px-0.5">
                    <span>Радиус добычи: {rad} гекс.</span>
                    <span className={bonusPct > 0 ? 'text-[#86EFAC]' : 'text-[#64748B]'}>
                      Бонус от соседних руин: +{bonusPct}%
                    </span>
                  </div>
                );
              })()}

              {issues.length > 0 && (
                <div
                  className={`rounded border px-2 py-1 text-[10px] leading-snug space-y-0.5 ${
                    blocked
                      ? 'border-[#EF4444]/50 bg-[#EF4444]/10 text-[#FCA5A5]'
                      : 'border-[#F59E0B]/50 bg-[#F59E0B]/10 text-[#FCD34D]'
                  }`}
                >
                  <div className="flex items-center gap-1 font-semibold">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    <span>
                      {asset.paused
                        ? 'Постройка на паузе'
                        : blocked
                          ? 'Постройка не работает'
                          : 'Работает с ограничениями'}
                    </span>
                  </div>
                  <ul className="space-y-0.5">
                    {issues.map((issue, idx) => (
                      <li key={idx}>• {issue.message}</li>
                    ))}
                  </ul>
                </div>
              )}

              {activeConstruction && (() => {
                const stMeta = getConstructionStatusMeta(activeConstruction);
                const pct = Math.min(
                  100,
                  Math.max(0, Math.round((activeConstruction.progressBps / ASSET_CONSTRUCTION_PROGRESS_BPS) * 100))
                );
                const canManageOrder =
                  canAct &&
                  !isNeutral &&
                  activeConstruction.origin === 'player' &&
                  activeConstruction.faction === state.currentFaction;
                const confirming = confirmCancelId === activeConstruction.id;
                return (
                  <div className="rounded border border-[#2A3B52] bg-[#0E1621] px-2 py-1.5 space-y-1 text-[10px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[#E2E8F0]">
                        Расширение +{activeConstruction.targetUnits} ед. · {pct}%
                      </span>
                      <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono ${stMeta.cls}`}>
                        {stMeta.label}
                      </span>
                    </div>
                    <div className="h-1 w-full rounded bg-[#0B0F14] overflow-hidden">
                      <div
                        className="h-full bg-[#38BDF8] transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    {canManageOrder && (
                      <div className="flex items-center justify-end gap-1 pt-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            onDispatch({
                              type: 'TOGGLE_PAUSE_ASSET_CONSTRUCTION',
                              constructionId: activeConstruction.id,
                            })
                          }
                          className="px-1.5 py-0.5 rounded bg-[#1E293B] hover:bg-[#334155] text-[#E2E8F0] text-[9.5px]"
                        >
                          {activeConstruction.status === 'paused' ? 'Продолжить' : 'Пауза'}
                        </button>
                        {confirming ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                onDispatch({
                                  type: 'CANCEL_ASSET_CONSTRUCTION',
                                  constructionId: activeConstruction.id,
                                });
                                setConfirmCancelId(null);
                              }}
                              className="px-1.5 py-0.5 rounded bg-[#7F1D1D] hover:bg-[#991B1B] text-[#FECACA] text-[9.5px]"
                              title="Без возврата потраченных средств и материалов"
                            >
                              Подтвердить (без возврата)
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmCancelId(null)}
                              className="px-1.5 py-0.5 rounded bg-[#1E293B] hover:bg-[#334155] text-[#94A3B8] text-[9.5px]"
                            >
                              Нет
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmCancelId(activeConstruction.id)}
                            className="px-1.5 py-0.5 rounded bg-[#3B1D24] hover:bg-[#7F1D1D] text-[#FCA5A5] text-[9.5px]"
                          >
                            Отмена
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Equity ownership bar (4 classes: state / workers / specialists / elites) */}
              <div className="space-y-0.5">
                <div className="h-1.5 w-full rounded bg-[#0B0F14] overflow-hidden flex">
                  <div className="bg-[#3B82F6]" style={{ width: `${statePct}%` }} />
                  <div className="bg-[#22C55E]" style={{ width: `${workersPct}%` }} />
                  <div className="bg-[#38BDF8]" style={{ width: `${specPct}%` }} />
                  <div className="bg-[#F59E0B]" style={{ width: `${elitesPct}%` }} />
                </div>
                <div className="flex justify-between text-[10px] text-[#94A3B8] font-mono tabular-nums">
                  <span className="text-[#60A5FA]">Гос {statePct}%</span>
                  <span className="text-[#4ADE80]">Раб {workersPct}%</span>
                  <span className="text-[#38BDF8]">Спец {specPct}%</span>
                  <span className="text-[#FBBF24]">Элит {elitesPct}%</span>
                </div>
              </div>

              {/* Current output, consumption & workers (always visible) */}
              <AssetActualFlows
                flows={actualFlows}
                paused={asset.paused}
                workingWorkers={workingWorkers}
                maxWorkers={maxWorkers}
              />

              {(def.forestTimberPerUnit ?? 0) > 0 && (() => {
                const radius = getWoodAssetRadius(asset.units);
                const avail = Math.round(getTotalForestTimberInRadius(state, tile, radius));
                const burn = Number((asset.units * (def.forestTimberPerUnit ?? 0)).toFixed(1));
                return (
                  <div className="text-[10px] font-mono text-[#86EFAC] bg-[#0F151D] border border-[#1E293B] rounded px-2 py-1 flex items-center justify-between gap-2">
                    <span>Радиус рубки: {radius} г. (уровни {asset.units})</span>
                    <span className={avail > 0 ? 'text-[#86EFAC]' : 'text-[#F87171]'}>
                      Лес: {avail} (расх. {burn}/х)
                    </span>
                  </div>
                );
              })()}

              {/* Collapsible additional info */}
              {expanded && (
                <div className="rounded bg-[#0F151D]/70 border border-[#1E293B] px-2 py-1.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[#94A3B8]">
                    <span
                      className={
                        actualFlows.productivityPct >= 99
                          ? 'text-[#22C55E]'
                          : actualFlows.productivityPct >= 50
                            ? 'text-[#F59E0B]'
                            : 'text-[#F87171]'
                      }
                    >
                      КПД {actualFlows.productivityPct}%
                    </span>
                    <span className="text-[9.5px] text-[#64748B] truncate">
                      Труд {Math.round(actualFlows.laborRatio * 100)}% · Эн{' '}
                      {Math.round(actualFlows.energyRatio * 100)}% · Сырьё{' '}
                      {Math.round(actualFlows.inputRatio * 100)}% · Лог{' '}
                      {Math.round(actualFlows.lisEff * 100)}%
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] font-mono text-[#94A3B8]">
                    <div>
                      Касса:{' '}
                      <span className="text-[#E2E8F0]">{formatCreditsFromCents(asset.cashCents)} Кр</span>
                    </div>
                    <div>
                      Инвест:{' '}
                      <span className="text-[#E2E8F0]">
                        {formatCreditsFromCents(asset.investmentBufferCents)} Кр
                      </span>
                    </div>
                    <div>
                      Выруч:{' '}
                      <span className="text-[#4ADE80]">
                        {formatCreditsFromCents(asset.lastRevenueCents ?? 0)}
                      </span>
                    </div>
                    <div>
                      Выпуск:{' '}
                      <span className="text-[#4ADE80]">{(asset.lastOutput ?? 0).toFixed(1)} ед./ход</span>
                    </div>
                    {asset.lastFundingSource && (
                      <div className="col-span-2 text-[9.5px] text-[#64748B]">
                        Источник: <span className="text-[#CBD5E1]">{asset.lastFundingSource}</span>
                      </div>
                    )}
                    <div>
                      ЗП/Сод:{' '}
                      <span className="text-[#F87171]">
                        {formatCreditsFromCents(
                          (asset.lastWagesCents ?? 0) + (asset.lastUpkeepCents ?? 0)
                        )}
                      </span>
                    </div>
                    <div>
                      Дивид:{' '}
                      <span className="text-[#FACC15]">
                        {formatCreditsFromCents(asset.lastDividendCents ?? 0)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <TrendingUp className="w-2.5 h-2.5 text-[#38BDF8]" />
                      <span>Окуп: {asset.lastPaybackTurns ? `${asset.lastPaybackTurns}х` : '—'}</span>
                    </div>
                    <div className="text-[#64748B]">{def.workersPerUnit} раб./ед.</div>
                  </div>

                  {comp && (
                    <div className="text-[10px] text-[#94A3B8] flex justify-between font-mono border-t border-[#1E293B] pt-1">
                      <span>+1 ед.: {formatCreditsFromCents(comp.expandUnitCents)} Кр</span>
                      <span className={comp.shouldOpenNewHex ? 'text-[#F59E0B]' : 'text-[#22C55E]'}>
                        Новый гекс: {formatCreditsFromCents(comp.openEffectiveUnitCents)}/ед
                      </span>
                    </div>
                  )}
                </div>
              )}

              {canAct && (
                <div className="flex flex-wrap items-end justify-between gap-x-1.5 gap-y-1 pt-0.5">
                  <div className="flex flex-col items-start gap-0.5">
                    <span
                      className="text-[10px] font-mono text-[#38BDF8] leading-none"
                      title="Количество ассетов / предел гекса"
                    >
                      {asset.units} / {capText}
                    </span>
                    <div className="flex items-center gap-1">
                        <span
                          className="inline-flex"
                          onMouseEnter={(e) =>
                            openExpandTip(e, asset, 1, nextCost1, matText1, reason1)
                          }
                          onMouseLeave={() => setExpandTip(null)}
                        >
                          <button
                            type="button"
                            disabled={isNeutral || !canExpand1}
                            onClick={() =>
                              onDispatch({ type: 'EXPAND_ASSET', assetId: asset.id, units: 1 })
                            }
                            className="px-1.5 py-0.5 rounded bg-[#1E3A5F] hover:bg-[#2563EB] disabled:opacity-40 text-[10px] text-[#E2E8F0] font-mono"
                          >
                            +1 ({formatCreditsFromCents(nextCost1)}
                            {matText1 ? ` ${matText1}` : ''})
                          </button>
                        </span>
                        <span
                          className="inline-flex"
                          onMouseEnter={(e) =>
                            add10 > 0
                              ? openExpandTip(e, asset, add10, nextCost10, matText10, reason10)
                              : setExpandTip(null)
                          }
                          onMouseLeave={() => setExpandTip(null)}
                        >
                          <button
                            type="button"
                            disabled={isNeutral || !canExpand10}
                            onClick={() =>
                              onDispatch({ type: 'EXPAND_ASSET', assetId: asset.id, units: add10 })
                            }
                            className="px-1.5 py-0.5 rounded bg-[#1E3A5F] hover:bg-[#2563EB] disabled:opacity-40 text-[10px] text-[#E2E8F0] font-mono"
                          >
                            +{add10} ({formatCreditsFromCents(nextCost10)}
                            {matText10 ? ` ${matText10}` : ''})
                          </button>
                        </span>
                    </div>
                  </div>
                  {!isNeutral && asset.equityCents.state > 0 && (
                    <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-[#94A3B8]">
                      <span>Загрузка госдоли:</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={stateLoadPct <= 0}
                          onClick={() =>
                            onDispatch({
                              type: 'SET_ASSET_STATE_LOAD',
                              assetId: asset.id,
                              stateLoadPct: Math.max(0, stateLoadPct - 10),
                            })
                          }
                          className="px-1.5 py-0.5 rounded bg-[#1E293B] hover:bg-[#334155] disabled:opacity-35 text-[#CBD5E1]"
                        >
                          −10%
                        </button>
                        <span className="w-9 text-center text-[#60A5FA]">{stateLoadPct}%</span>
                        <button
                          type="button"
                          disabled={stateLoadPct >= 100}
                          onClick={() =>
                            onDispatch({
                              type: 'SET_ASSET_STATE_LOAD',
                              assetId: asset.id,
                              stateLoadPct: Math.min(100, stateLoadPct + 10),
                            })
                          }
                          className="px-1.5 py-0.5 rounded bg-[#1E293B] hover:bg-[#334155] disabled:opacity-35 text-[#CBD5E1]"
                        >
                          +10%
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="flex items-center gap-1">
                    {!isNeutral && buyChunkCents > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          onDispatch({
                            type: 'BUY_ASSET_SHARES',
                            assetId: asset.id,
                            amountCents: buyChunkCents,
                            fromOwner: buyFromOwner,
                          })
                        }
                        className="px-1.5 py-0.5 rounded bg-[#1E293B] hover:bg-[#334155] text-[10px] text-[#60A5FA] font-mono"
                      >
                        Выкуп
                      </button>
                    )}
                    {sellChunkCents > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          onDispatch({
                            type: 'SELL_ASSET_SHARES',
                            assetId: asset.id,
                            amountCents: sellChunkCents,
                          })
                        }
                        className="px-1.5 py-0.5 rounded bg-[#1E293B] hover:bg-[#334155] text-[10px] text-[#FBBF24] font-mono"
                      >
                        Продать
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDispatch({ type: 'TOGGLE_PAUSE_ASSET', assetId: asset.id })}
                      className="p-0.5 rounded bg-[#1E293B] hover:bg-[#334155] text-[#CBD5E1]"
                      title={asset.paused ? 'Возобновить' : 'Пауза'}
                    >
                      {asset.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDispatch({ type: 'CLOSE_ASSET', assetId: asset.id })}
                      className="p-0.5 rounded bg-[#3B1D24] hover:bg-[#7F1D1D] text-[#FCA5A5]"
                      title="Закрыть актив"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {openConstructions.length > 0 && (
        <div className="space-y-1.5 pt-1 border-t border-[#1E293B]">
          {openConstructions.map((c) => {
            const stMeta = getConstructionStatusMeta(c);
            const pct = Math.min(
              100,
              Math.max(0, Math.round((c.progressBps / ASSET_CONSTRUCTION_PROGRESS_BPS) * 100))
            );
            const sectorName = SECTOR_DEFS[c.sector]?.name ?? c.sector;
            const canManageOrder =
              canAct && !isNeutral && c.origin === 'player' && c.faction === state.currentFaction;
            const confirming = confirmCancelId === c.id;
            return (
              <div
                key={c.id}
                className="rounded border border-[#2A3B52] bg-[#0E1621] px-2 py-1.5 space-y-1 text-[10px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#E2E8F0] truncate">
                    Стройка: {sectorName} (+{c.targetUnits} ед.) · {pct}%
                  </span>
                  <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono shrink-0 ${stMeta.cls}`}>
                    {stMeta.label}
                  </span>
                </div>
                <div className="h-1 w-full rounded bg-[#0B0F14] overflow-hidden">
                  <div className="h-full bg-[#38BDF8]" style={{ width: `${pct}%` }} />
                </div>
                {canManageOrder && (
                  <div className="flex items-center justify-end gap-1 pt-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        onDispatch({ type: 'TOGGLE_PAUSE_ASSET_CONSTRUCTION', constructionId: c.id })
                      }
                      className="px-1.5 py-0.5 rounded bg-[#1E293B] hover:bg-[#334155] text-[#E2E8F0] text-[9.5px]"
                    >
                      {c.status === 'paused' ? 'Продолжить' : 'Пауза'}
                    </button>
                    {confirming ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onDispatch({ type: 'CANCEL_ASSET_CONSTRUCTION', constructionId: c.id });
                            setConfirmCancelId(null);
                          }}
                          className="px-1.5 py-0.5 rounded bg-[#7F1D1D] hover:bg-[#991B1B] text-[#FECACA] text-[9.5px]"
                          title="Без возврата потраченных средств и материалов"
                        >
                          Подтвердить (без возврата)
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmCancelId(null)}
                          className="px-1.5 py-0.5 rounded bg-[#1E293B] hover:bg-[#334155] text-[#94A3B8] text-[9.5px]"
                        >
                          Нет
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmCancelId(c.id)}
                        className="px-1.5 py-0.5 rounded bg-[#3B1D24] hover:bg-[#7F1D1D] text-[#FCA5A5] text-[9.5px]"
                      >
                        Отмена
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!hideOpenList && canAct && !isNeutral && candidateSectors.length > 0 && (
        <div className="pt-1 border-t border-[#1E293B]">
          <button
            type="button"
            onClick={() => setShowOpenList((v) => !v)}
            className="w-full flex items-center justify-center gap-1 py-1 rounded bg-[#16202C] hover:bg-[#1E2C3D] text-[11px] text-[#38BDF8] font-medium"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{showOpenList ? 'Скрыть открытие актива' : 'Открыть новый актив'}</span>
          </button>
          {showOpenList && (
            <div className="mt-1.5 space-y-1 max-h-56 overflow-y-auto pr-0.5">
              {candidateSectors.map(
                ({ sector, openCostCents, starterUnits, payback, matCheck, roadPlan }) => {
                  const def = SECTOR_DEFS[sector];
                  const openBreakdown = hexOpenTotalCostCents(
                    sector,
                    regionCity ? hexDistance(regionCity.x, regionCity.y, tile.x, tile.y, state.width) + 1 : 1,
                    getBuilderWageMultiplier(regionCity) * getPlanetBuildCostMult(state)
                  );
                  const matText = formatMatCost(matCheck.cost.steel, matCheck.cost.hitech);
                  const creditsOk = treasuryCents >= openCostCents;
                  const steelHave = regionCity ? Math.trunc(getWarehouseTotal(regionCity, 'steel', 'state')) : 0;
                  const hitechHave = regionCity ? Math.trunc(getWarehouseTotal(regionCity, 'hitech', 'state')) : 0;
                  const steelOk = steelHave >= matCheck.cost.steel;
                  const hitechOk = hitechHave >= matCheck.cost.hitech;
                  const roadCheck =
                    regionCity && roadPlan.neededTiles.length > 0
                      ? checkAutoRoadAffordability(
                          state,
                          regionCity,
                          roadPlan,
                          openCostCents,
                          matCheck.cost.steel,
                          matCheck.cost.hitech
                        )
                      : { ok: true, reason: undefined, roadCreditsCents: 0, roadSteel: 0 };
                  const canAfford = roadPlan.connected !== false;
                  const reasonText = !creditsOk
                    ? 'Недостаточно средств'
                    : !matCheck.ok
                      ? matCheck.reason ?? ''
                      : roadCheck.reason ?? '';
                  return (
                    <button
                      key={sector}
                      type="button"
                      disabled={!canAfford}
                      onClick={() => {
                        onDispatch({ type: 'OPEN_HEX_ASSET', x: tile.x, y: tile.y, sector });
                        setShowOpenList(false);
                      }}
                      className="w-full text-left rounded border border-[#253040] bg-[#101720] hover:bg-[#182433] disabled:opacity-65 disabled:hover:bg-[#101720] px-2 py-1.5 flex flex-col items-stretch gap-1 text-[10px]"
                      title={`${reasonText ? `${reasonText}. ` : ''}Открытие: ${formatCreditsFromCents(openBreakdown.setupCents)} + пакет ${starterUnits} ед.: ${formatCreditsFromCents(openBreakdown.starterPackCents)} + логистика: ${formatCreditsFromCents(openBreakdown.logisticsPenaltyCents)}${matText ? ` + мат.: ${matText}` : ''}`}
                    >
                      <div className="flex items-start justify-between gap-2 w-full">
                        <span className="text-[#E2E8F0] font-medium leading-tight">
                          {def.name}{' '}
                          <span className="text-[#94A3B8] font-mono">({starterUnits} ед.)</span>
                        </span>
                        <span className="font-mono shrink-0 text-right flex items-center gap-1.5 flex-wrap justify-end">
                          <span
                            className={
                              creditsOk ? 'text-[#E2E8F0]' : 'text-[#F87171] underline font-semibold'
                            }
                            title={`Кредиты: ${formatCreditsFromCents(treasuryCents)} / ${formatCreditsFromCents(openCostCents)}`}
                          >
                            {formatCreditsFromCents(openCostCents)} Кр
                          </span>
                          {matCheck.cost.steel > 0 && (
                            <span
                              className={
                                steelOk ? 'text-[#CBD5E1]' : 'text-[#F87171] underline font-semibold'
                              }
                              title={`Сталь: ${steelHave} / ${matCheck.cost.steel}`}
                            >
                              {matCheck.cost.steel} Ст
                            </span>
                          )}
                          {matCheck.cost.hitech > 0 && (
                            <span
                              className={
                                hitechOk ? 'text-[#C084FC]' : 'text-[#F87171] underline font-semibold'
                              }
                              title={`Электроника Hi-Tech: ${hitechHave} / ${matCheck.cost.hitech}`}
                            >
                              {matCheck.cost.hitech} HT
                            </span>
                          )}
                          {payback && <span className="text-[#38BDF8]">{payback}х</span>}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 w-full">
                        <span className="text-[9.5px] font-mono leading-tight">
                          <AssetSectorFlow sector={sector} />
                        </span>
                        <span className="inline-flex items-center gap-0.5 font-mono text-[9.5px] text-[#94A3B8] shrink-0">
                          <Users className="w-2.5 h-2.5" />
                          {def.workersPerUnit} раб./ед.
                        </span>
                      </div>
                      {roadPlan.neededTiles.length > 0 && regionCity && (
                        <div className="flex items-center gap-1 flex-wrap text-[10px] text-[#94A3B8] border-t border-[#1E293B] pt-1">
                          <span>Автодорога ({roadPlan.neededTiles.length} гекс.):</span>
                          <CostLabel
                            cost={roadPlan.cost}
                            stockpile={state.stockpiles[regionCity.owner]}
                            compact
                          />
                        </div>
                      )}
                    </button>
                  );
                }
              )}
            </div>
          )}
        </div>
      )}

      {/* Floating hover tooltip for +1 / +10 expansion buttons */}
      {expandTip && (
        <div
          ref={expandTipRef}
          style={{
            left: expandTip.left,
            width: 264,
            maxHeight:
              expandTip.placement === 'above'
                ? Math.max(120, expandTip.anchorTop - 18)
                : Math.max(120, window.innerHeight - expandTip.anchorBottom - 18),
            ...(expandTip.placement === 'above'
              ? { bottom: Math.max(10, window.innerHeight - expandTip.anchorTop + 8) }
              : { top: expandTip.anchorBottom + 8 }),
          }}
          className="fixed z-[70] pointer-events-none overflow-y-auto bg-[#141A21] border border-[#46566A] rounded-lg shadow-2xl p-2.5 space-y-1.5 text-[10.5px]"
        >
          <div className="font-semibold text-[#E6EDF3] leading-snug">{expandTip.title}</div>
          <div className="font-mono-tabular text-[#94A3B8]">
            Стоимость: <span className="text-[#FACC15]">{expandTip.costLine}</span>
          </div>
          <div className="flex items-center gap-1 font-mono-tabular text-[#94A3B8]">
            <Users className="w-3 h-3 text-[#64748B] shrink-0" />
            <span>
              Рабочие: <span className="text-[#E2E8F0]">+{expandTip.deltaWorkers}</span>{' '}
              <span className="text-[#64748B]">(всего {expandTip.afterWorkers})</span>
            </span>
          </div>
          {expandTip.reason && (
            <div className="text-[10px] text-[#F59E0B]">{expandTip.reason}</div>
          )}

          <div className="border-t border-[#2A3441] pt-1.5 space-y-1 font-mono-tabular">
            <div className="text-[9.5px] uppercase tracking-wide text-[#8B98A8]">
              Прирост за +{expandTip.deltaUnits} ед. (в ход, КПД {expandTip.deltaFlows.productivityPct}%)
            </div>
            {expandTip.deltaFlows.entries.length === 0 ? (
              <div className="text-[#64748B]">Без материального выпуска/расхода</div>
            ) : (
              <div className="space-y-0.5">
                {expandTip.deltaFlows.entries
                  .filter((e) => e.kind === 'prod')
                  .map((e) => (
                    <div key={e.key} className="flex justify-between gap-2 text-[#22C55E]">
                      <span>+ {e.label}</span>
                      <span>+{fmtFlow(e.amount)}/ход</span>
                    </div>
                  ))}
                {expandTip.deltaFlows.entries
                  .filter((e) => e.kind === 'cons')
                  .map((e) => (
                    <div key={e.key} className="flex justify-between gap-2 text-[#F87171]">
                      <span>− {e.label}</span>
                      <span>−{fmtFlow(e.amount)}/ход</span>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {expandTip.afterFlows.entries.length > 0 && (
            <div className="border-t border-[#2A3441] pt-1.5 space-y-0.5 font-mono-tabular text-[10px]">
              <div className="text-[9.5px] uppercase tracking-wide text-[#64748B]">
                Итого при {expandTip.afterUnits} ед.
              </div>
              <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                {expandTip.afterFlows.entries.map((e) => (
                  <span
                    key={e.key}
                    className={e.kind === 'prod' ? 'text-[#4ADE80]' : 'text-[#FCA5A5]'}
                  >
                    {e.label} {e.kind === 'prod' ? '+' : '−'}
                    {fmtFlow(e.amount)}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
