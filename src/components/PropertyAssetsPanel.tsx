import React, { useMemo, useState } from 'react';
import { AlertTriangle, Building2, Pause, Play, Plus, Trash2, TrendingUp, Users } from 'lucide-react';
import {
  ASSET_SECTOR_LIST,
  MAX_ASSET_UNITS,
  SECTOR_DEFS,
  compareExpandVsOpen,
  expansionRangeCostCents,
  hexOpenTotalCostCents,
  unitCostCents,
} from '../game/constants';
import { hexDistance, hexKey } from '../game/hexMath';
import { findAutoRoadPlan } from '../game/logistics';
import { formatCreditsFromCents, getOwnershipShares, totalEquityCents } from '../game/money';
import {
  checkAssetMaterialCost,
  computeCityPropertyPreview,
  evaluateAssetSite,
  getAssetOperationalIssues,
  getReserveRatioForAsset,
  formatAssetSectorFlow,
} from '../game/propertyEconomy';
import type {
  AssetSector,
  City,
  GameAction,
  GameState,
  HexTile,
  LogisticsSnapshot,
  PropertyAsset,
} from '../game/types';
import { CostLabel } from './CostLabel';

function formatMatCost(steel: number, timber: number): string {
  const parts: string[] = [];
  if (steel > 0) parts.push(`${steel} Ст`);
  if (timber > 0) parts.push(`${timber} Др`);
  return parts.join(', ');
}

function AssetSectorFlow({ sector }: { sector: AssetSector }) {
  const parts = formatAssetSectorFlow(sector).split(/(\s{2,})/);
  return <>{parts.map((part, index) => <span key={index} className={
    /[0-9]/.test(part) && /[−-]/.test(part) ? 'text-[#F87171]'
      : /[0-9]/.test(part) && /\+/.test(part) ? 'text-[#22C55E]' : 'text-[#94A3B8]'
  }>{part}</span>)}</>;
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
}) => {
  const [showOpenList, setShowOpenList] = useState(false);

  const regionCity = useMemo(
    () =>
      city ??
      state.cities.find((c) => c.id === tile.regionCityId) ??
      state.cities.find((c) => c.owner === tile.owner) ??
      null,
    [city, state.cities, tile.regionCityId, tile.owner]
  );

  const hexId = hexKey(tile.x, tile.y);
  const assets = useMemo(
    () =>
      (state.assets ?? []).filter((a) => {
        if (a.units <= 0) return false;
        // The city panel represents both urban assets (hexId === null) and
        // assets physically built on the city's center hex (e.g. the starter
        // recycler and truck station). Other regional hex assets stay in their
        // own HexInspector panel.
        if (city) return a.cityId === city.id && (a.hexId === null || a.hexId === hexId);
        return a.hexId === hexId;
      }),
    [state.assets, city, hexId]
  );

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
    const roadPlan = !city && regionCity.owner >= 0
      ? findAutoRoadPlan(state, tile.x, tile.y, regionCity.owner, 'steel')
      : { pathTiles: [], neededTiles: [], cost: {} };
    for (const sector of ASSET_SECTOR_LIST) {
      const def = SECTOR_DEFS[sector];
      // Recycler is a hex asset, but the city panel is anchored to the city-center hex.
      // Allow opening it there when ruins exist; keep other non-urban sectors in hex panels.
      if (city && !def.isUrban && sector !== 'recycler') continue;
      if (!city && def.isUrban) continue;
      if (assets.some((a) => a.units > 0 && a.sector === sector)) continue;
      const ev = evaluateAssetSite(state, regionCity, sector, def.isUrban ? null : tile, riverSet);
      if (!ev.valid) continue;
      const preview = computeCityPropertyPreview(state, regionCity, sector, def.isUrban ? null : tile, null);
      const matCheck = checkAssetMaterialCost(regionCity, 'state', sector, preview.openCost.starterUnits, true, state, tile.x, tile.y);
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
  }, [hideOpenList, regionCity, city, tile, assets, state]);

  if (!regionCity && assets.length === 0) return null;
  if (hideOpenList && assets.length === 0) return null;

  const isNeutral = (regionCity?.owner ?? tile.owner) < 0;
  const driftCents = state.lastMoneyDriftCents ?? 0;
  const treasuryCents = !isNeutral && regionCity ? Math.trunc(state.treasuryCents?.[regionCity.owner] ?? 0) : 0;

  return (
    <div className={compact ? 'space-y-1.5' : 'rounded-lg border border-[#2A3441] bg-[#0F141B]/90 p-2.5 space-y-2'}>
      {!hideHeader && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#CBD5E1]">
            <Building2 className="w-3.5 h-3.5 text-[#38BDF8]" />
            <span>{city ? 'Городские активы и доли' : 'Активы гекса'}</span>
            <span className="text-[#64748B] font-normal">({assets.length})</span>
          </div>
          <div
            className={`text-[10px] font-mono ${driftCents === 0 ? 'text-[#22C55E]' : 'text-[#F87171]'}`}
            title="Контроль сохранения денег за последний ход (в центах)"
          >
            Δ={driftCents}ц
          </div>
        </div>
      )}

      {assets.length === 0 && !hideOpenList && (
        <div className="text-[11px] text-[#64748B] py-1">
          На этом гексе пока нет открытых активов.
        </div>
      )}

      <div className="space-y-2">
        {assets.map((asset: PropertyAsset) => {
          const def = SECTOR_DEFS[asset.sector];
          const shares = getOwnershipShares(asset.equityCents);
          const cap = asset.hardCap ?? MAX_ASSET_UNITS;
          const capText = asset.hardCap === null ? '∞' : String(asset.hardCap);
          const totalEq = totalEquityCents(asset.equityCents);
          const add10 = Math.min(10, Math.max(0, cap - asset.units));
          const reserveRatio = getReserveRatioForAsset(state, asset);
          const nextCost1 = unitCostCents(asset.sector, asset.units, reserveRatio);
          const nextCost10 = expansionRangeCostCents(asset.sector, asset.units, add10, reserveRatio);
          const matCheck1 = regionCity
            ? checkAssetMaterialCost(regionCity, 'state', asset.sector, 1, false, state, tile.x, tile.y)
            : null;
          const matCheck10 = regionCity
            ? checkAssetMaterialCost(regionCity, 'state', asset.sector, add10, false, state, tile.x, tile.y)
            : null;
          const canExpand1 =
            asset.units < cap &&
            treasuryCents >= nextCost1 &&
            Boolean(matCheck1?.ok);
          const canExpand10 =
            add10 > 0 &&
            treasuryCents >= nextCost10 &&
            Boolean(matCheck10?.ok);
          const matText1 = matCheck1 ? formatMatCost(matCheck1.cost.steel, matCheck1.cost.timber) : '';
          const matText10 = matCheck10 ? formatMatCost(matCheck10.cost.steel, matCheck10.cost.timber) : '';
          const dist =
            !def.isUrban && regionCity
              ? hexDistance(regionCity.x, regionCity.y, tile.x, tile.y, state.width)
              : 0;
          const comp =
            !def.isUrban && regionCity
              ? compareExpandVsOpen(asset.sector, asset.units, 1, Math.max(1, dist + 1))
              : null;

          const statePct = Math.round(shares.state * 100);
          const poolPct = Math.round(shares.privatePool * 100);
          const citPct = Math.max(0, 100 - statePct - poolPct);
          const buyChunkCents = Math.min(asset.equityCents.privatePool, Math.max(1000, Math.round(totalEq * 0.1)));
          const sellChunkCents = Math.min(asset.equityCents.state, Math.max(1000, Math.round(totalEq * 0.1)));
          const maxWorkers = asset.units * def.workersPerUnit;
          const workingWorkers = asset.paused ? 0 : (asset.lastWorkersAllocated ?? 0);
          const issues = getAssetOperationalIssues(state, asset, logistics);
          const blocked = issues.some((issue) => issue.severity === 'blocked');

          return (
            <div
              key={asset.id}
              className="rounded border border-[#253040] bg-[#141B24] p-2 space-y-1.5 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-[#E2E8F0] truncate">
                  {def.name}
                  <span className="ml-1.5 text-[10px] font-mono text-[#94A3B8]">
                    Пр.{def.priority}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 font-mono text-[#38BDF8]">
                  <span>
                    {asset.units} / {capText}
                  </span>
                  {asset.paused && <span className="text-[10px] text-[#F59E0B]">ПАУЗА</span>}
                  {issues.length > 0 && !asset.paused && (
                    <span
                      className={`text-[10px] ${blocked ? 'text-[#F87171]' : 'text-[#F59E0B]'}`}
                    >
                      {blocked ? 'НЕ РАБОТАЕТ' : 'ОГРАНИЧЕНО'}
                    </span>
                  )}
                  {asset.lastLossDownsize && (
                    <span className="text-[10px] text-[#F87171]">↓УБЫТ</span>
                  )}
                </div>
              </div>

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

              {/* Equity ownership bar (always derived from equityCents) */}
              <div className="space-y-0.5">
                <div className="h-1.5 w-full rounded bg-[#0B0F14] overflow-hidden flex">
                  <div className="bg-[#3B82F6]" style={{ width: `${statePct}%` }} />
                  <div className="bg-[#F59E0B]" style={{ width: `${poolPct}%` }} />
                  <div className="bg-[#22C55E]" style={{ width: `${citPct}%` }} />
                </div>
                <div className="flex justify-between text-[10px] text-[#94A3B8] font-mono">
                  <span className="text-[#60A5FA]">Гос {statePct}%</span>
                  <span className="text-[#FBBF24]">Частн {poolPct}%</span>
                  <span className="text-[#4ADE80]">Гражд {citPct}%</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] font-mono text-[#94A3B8]">
                <div>Касса: <span className="text-[#E2E8F0]">{formatCreditsFromCents(asset.cashCents)} Кр</span></div>
                <div>Инвест: <span className="text-[#E2E8F0]">{formatCreditsFromCents(asset.investmentBufferCents)} Кр</span></div>
                <div>Выруч: <span className="text-[#4ADE80]">{formatCreditsFromCents(asset.lastRevenueCents ?? 0)}</span></div>
                <div>Выпуск: <span className="text-[#4ADE80]">{(asset.lastOutput ?? 0).toFixed(1)} ед./ход</span></div>
                <div>ЗП/Сод: <span className="text-[#F87171]">{formatCreditsFromCents((asset.lastWagesCents ?? 0) + (asset.lastUpkeepCents ?? 0))}</span></div>
                <div>Дивид: <span className="text-[#FACC15]">{formatCreditsFromCents(asset.lastDividendCents ?? 0)}</span></div>
                <div className="flex items-center gap-1">
                  <TrendingUp className="w-2.5 h-2.5 text-[#38BDF8]" />
                  <span>Окуп: {asset.lastPaybackTurns ? `${asset.lastPaybackTurns}х` : '—'}</span>
                </div>
                <div
                  className="flex items-center gap-1"
                  title="Фактически занятые рабочие / максимум, необходимый для текущих активов"
                >
                  <Users className="w-2.5 h-2.5 text-[#94A3B8]" />
                  <span>
                    Раб:{' '}
                    <span className={workingWorkers < maxWorkers && !asset.paused ? 'text-[#F59E0B]' : 'text-[#E2E8F0]'}>
                      {workingWorkers} / {maxWorkers}
                    </span>
                  </span>
                </div>
                <div className="text-[#64748B]">{def.workersPerUnit} раб./ед.</div>
              </div>

              <div className="text-[9.5px] font-mono leading-tight"><AssetSectorFlow sector={asset.sector} /></div>

              {comp && (
                <div className="text-[10px] text-[#94A3B8] flex justify-between font-mono border-t border-[#1E293B] pt-1">
                  <span>+1 ед.: {formatCreditsFromCents(comp.expandUnitCents)} Кр</span>
                  <span className={comp.shouldOpenNewHex ? 'text-[#F59E0B]' : 'text-[#22C55E]'}>
                    Новый гекс: {formatCreditsFromCents(comp.openEffectiveUnitCents)}/ед
                  </span>
                </div>
              )}

              {canAct && (
                <div className="flex flex-wrap gap-1 pt-1">
                  <button
                    type="button"
                    disabled={isNeutral || !canExpand1}
                    title={
                      isNeutral
                        ? 'Нельзя расширять актив нейтрального города: сначала захватите город'
                        : asset.units >= cap
                        ? 'Достигнут предел гекса'
                        : treasuryCents < nextCost1
                          ? 'Недостаточно средств'
                          : matCheck1?.reason ?? undefined
                    }
                    onClick={() => onDispatch({ type: 'EXPAND_ASSET', assetId: asset.id, units: 1 })}
                    className="px-1.5 py-0.5 rounded bg-[#1E3A5F] hover:bg-[#2563EB] disabled:opacity-40 text-[10px] text-[#E2E8F0] font-mono"
                  >
                    +1 ({formatCreditsFromCents(nextCost1)}{matText1 ? ` ${matText1}` : ''})
                  </button>
                  <button
                    type="button"
                    disabled={isNeutral || !canExpand10}
                    title={
                      isNeutral
                        ? 'Нельзя расширять актив нейтрального города: сначала захватите город'
                        : add10 <= 0
                        ? 'Достигнут предел гекса'
                        : treasuryCents < nextCost10
                          ? 'Недостаточно средств'
                          : matCheck10?.reason ?? undefined
                    }
                    onClick={() => onDispatch({ type: 'EXPAND_ASSET', assetId: asset.id, units: add10 })}
                    className="px-1.5 py-0.5 rounded bg-[#1E3A5F] hover:bg-[#2563EB] disabled:opacity-40 text-[10px] text-[#E2E8F0] font-mono"
                  >
                    +{add10} ({formatCreditsFromCents(nextCost10)}{matText10 ? ` ${matText10}` : ''})
                  </button>
                  {!isNeutral && buyChunkCents > 0 && (
                    <button
                      type="button"
                      onClick={() => onDispatch({ type: 'BUY_ASSET_SHARES', assetId: asset.id, amountCents: buyChunkCents })}
                      className="px-1.5 py-0.5 rounded bg-[#1E293B] hover:bg-[#334155] text-[10px] text-[#60A5FA] font-mono"
                    >
                      Выкуп
                    </button>
                  )}
                  {sellChunkCents > 0 && (
                    <button
                      type="button"
                      onClick={() => onDispatch({ type: 'SELL_ASSET_SHARES', assetId: asset.id, amountCents: sellChunkCents })}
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
              )}
            </div>
          );
        })}
      </div>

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
              {candidateSectors.map(({ sector, openCostCents, starterUnits, payback, matCheck, roadPlan }) => {
                const def = SECTOR_DEFS[sector];
                const openBreakdown = hexOpenTotalCostCents(
                  sector,
                  regionCity ? hexDistance(regionCity.x, regionCity.y, tile.x, tile.y, state.width) + 1 : 1
                );
                const matText = formatMatCost(matCheck.cost.steel, matCheck.cost.timber);
                const creditsOk = treasuryCents >= openCostCents;
                const steelHave = Math.trunc(regionCity?.publicStock.derived.steel ?? 0);
                const timberHave = Math.trunc(regionCity?.publicStock.raw.timber ?? 0);
                const steelOk = steelHave >= matCheck.cost.steel;
                const timberOk = timberHave >= matCheck.cost.timber;
                const canAfford = creditsOk && matCheck.ok;
                const reasonText = !creditsOk
                  ? 'Недостаточно средств'
                  : matCheck.reason ?? '';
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
                          className={creditsOk ? 'text-[#E2E8F0]' : 'text-[#F87171] underline font-semibold'}
                          title={`Кредиты: ${formatCreditsFromCents(treasuryCents)} / ${formatCreditsFromCents(openCostCents)}`}
                        >
                          {formatCreditsFromCents(openCostCents)} Кр
                        </span>
                        {matCheck.cost.steel > 0 && (
                          <span
                            className={steelOk ? 'text-[#CBD5E1]' : 'text-[#F87171] underline font-semibold'}
                            title={`Сталь: ${steelHave} / ${matCheck.cost.steel}`}
                          >
                            {matCheck.cost.steel} Ст
                          </span>
                        )}
                        {matCheck.cost.timber > 0 && (
                          <span
                            className={timberOk ? 'text-[#CBD5E1]' : 'text-[#F87171] underline font-semibold'}
                            title={`Древесина: ${timberHave} / ${matCheck.cost.timber}`}
                          >
                            {matCheck.cost.timber} Др
                          </span>
                        )}
                        {payback && <span className="text-[#38BDF8]">{payback}х</span>}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span className="text-[9.5px] font-mono leading-tight"><AssetSectorFlow sector={sector} /></span>
                      <span className="inline-flex items-center gap-0.5 font-mono text-[9.5px] text-[#94A3B8] shrink-0">
                        <Users className="w-2.5 h-2.5" />
                        {def.workersPerUnit} раб./ед.
                      </span>
                    </div>
                    {roadPlan.neededTiles.length > 0 && regionCity && (
                      <div className="flex items-center gap-1 flex-wrap text-[10px] text-[#94A3B8] border-t border-[#1E293B] pt-1">
                        <span>Автодорога ({roadPlan.neededTiles.length} гекс.):</span>
                        <CostLabel cost={roadPlan.cost} stockpile={state.stockpiles[regionCity.owner]} compact />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
