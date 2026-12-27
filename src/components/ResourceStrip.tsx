import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DERIVED_RESOURCE_META, OWNER_LABELS, RAW_RESOURCE_META } from '../game/constants';
import { formatPop } from '../game/economy';
import { OWNER_STOCK_ORDER, fromStockUnits, getWarehouseQty } from '../game/warehouse';
import type {
  City,
  EconomyBreakdown,
  FactionStockpile,
  RawResourceType,
  DerivedResourceType,
  OwnerKey,
  PhysicalResourceKey,
  ResourceFlowDetail,
  ResourceFlowSubDetail,
} from '../game/types';

import type { ResourceFlowBreakdownMap } from '../game/propertyEconomy';

interface ResourceStripProps {
  stockpile: FactionStockpile;
  marketFlows: Partial<Record<PhysicalResourceKey, { publicProd: number; publicCons: number; privateProd: number; privateCons: number }>>;
  flowBreakdowns?: ResourceFlowBreakdownMap;
  privateStockpile?: FactionStockpile;
  economy: EconomyBreakdown;
  cities: City[];
  onOpenArtisanalAmmo?: () => void;
}

interface TooltipRowData extends ResourceFlowDetail {
  valuePrefix?: '+' | '−' | '';
  valueText?: string;
  tone?: 'pos' | 'neg' | 'neutral' | 'warn';
}

interface TooltipSectionData {
  title: string;
  titleColorClass: string;
  emptyText?: string;
  rows: TooltipRowData[];
}

interface StockOwnerBarItem {
  key: OwnerKey;
  units: number;
  display: number;
  pct: number;
  widthPct: number;
}

interface StockOwnerBarData {
  totalDisplay: number;
  items: StockOwnerBarItem[];
}

interface TooltipContent {
  key: string;
  title: string;
  subtitle?: string;
  summary: string;
  sections: TooltipSectionData[];
  stockOwnerBar?: StockOwnerBarData;
  extraNote?: string;
  unitSuffix?: string;
}

interface TooltipAnchor {
  key: string;
  left: number;
  top: number;
  width: number;
  tabW: number;
  tabH: number;
}

interface ActiveSubAnchor {
  rowKey: string;
  left: number;
  top: number;
}

const STICKY_DELAY_MS = 250;
const CLOSE_GRACE_MS = 340;
const STICKY_SWITCH_DELAY_MS = 260;

const fmt = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toString() : n.toFixed(0));
const fmtDetail = (n: number) => {
  const rounded = Number(n.toFixed(1));
  return Number.isInteger(rounded) ? rounded.toString() : rounded.toFixed(1);
};
const fmtDelta = (n: number) => {
  const rounded = Number(n.toFixed(1));
  return `${rounded >= 0 ? '+' : ''}${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}`;
};

function hasRowDetails(row: TooltipRowData): boolean {
  return Boolean((row.subDetails && row.subDetails.length > 0) || row.note);
}

function getToneClass(tone: 'pos' | 'neg' | 'neutral' | 'warn' | undefined): string {
  if (tone === 'pos') return 'text-[#22C55E]';
  if (tone === 'neg') return 'text-[#F87171]';
  if (tone === 'warn') return 'text-[#F59E0B]';
  return 'text-[#CBD5E1]';
}

export const ResourceStrip: React.FC<ResourceStripProps> = ({
  stockpile,
  marketFlows,
  flowBreakdowns,
  privateStockpile,
  economy,
  cities,
  onOpenArtisanalAmmo,
}) => {
  const [tooltipAnchor, setTooltipAnchor] = useState<TooltipAnchor | null>(null);
  const [isSticky, setIsSticky] = useState(false);
  const [activeSubAnchor, setActiveSubAnchor] = useState<ActiveSubAnchor | null>(null);

  const stickyTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const switchTimerRef = useRef<number | null>(null);
  const isStickyRef = useRef(false);
  const activeKeyRef = useRef<string | null>(null);
  const pointerInTooltipRef = useRef(false);
  const tooltipElRef = useRef<HTMLDivElement | null>(null);

  isStickyRef.current = isSticky;
  activeKeyRef.current = tooltipAnchor?.key ?? null;

  const clearStickyTimer = useCallback(() => {
    if (stickyTimerRef.current !== null) {
      window.clearTimeout(stickyTimerRef.current);
      stickyTimerRef.current = null;
    }
  }, []);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const clearSwitchTimer = useCallback(() => {
    if (switchTimerRef.current !== null) {
      window.clearTimeout(switchTimerRef.current);
      switchTimerRef.current = null;
    }
  }, []);

  const closeAll = useCallback(() => {
    clearStickyTimer();
    clearCloseTimer();
    clearSwitchTimer();
    pointerInTooltipRef.current = false;
    setIsSticky(false);
    setActiveSubAnchor(null);
    setTooltipAnchor(null);
  }, [clearCloseTimer, clearStickyTimer, clearSwitchTimer]);

  const scheduleClose = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      if (!pointerInTooltipRef.current) {
        closeAll();
      }
    }, CLOSE_GRACE_MS);
  }, [clearCloseTimer, closeAll]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAll();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      clearStickyTimer();
      clearCloseTimer();
      clearSwitchTimer();
    };
  }, [clearCloseTimer, clearStickyTimer, clearSwitchTimer, closeAll]);

  const activateTip = (rect: DOMRect, key: string, width: number) => {
    const left = Math.min(Math.max(10, rect.left), window.innerWidth - width - 10);
    const sameKey = activeKeyRef.current === key;

    if (!sameKey) {
      clearStickyTimer();
      setIsSticky(false);
      setActiveSubAnchor(null);
      stickyTimerRef.current = window.setTimeout(() => {
        stickyTimerRef.current = null;
        setIsSticky(true);
      }, STICKY_DELAY_MS);
    }

    setTooltipAnchor({
      key,
      width,
      left,
      top: rect.bottom + 6,
      tabW: Math.ceil(rect.width),
      tabH: Math.ceil(rect.height),
    });
  };

  const openTip = (
    e: React.MouseEvent<HTMLElement>,
    key: string,
    width = 316
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sameKey = activeKeyRef.current === key;

    if (sameKey) {
      clearCloseTimer();
      clearSwitchTimer();
      return;
    }

    // While a sticky tooltip is active, passing over another resource tab on the way
    // down to the tooltip must NOT immediately dismiss or replace it.
    if (isStickyRef.current && activeKeyRef.current !== null) {
      clearSwitchTimer();
      switchTimerRef.current = window.setTimeout(() => {
        switchTimerRef.current = null;
        if (!pointerInTooltipRef.current) {
          clearCloseTimer();
          activateTip(rect, key, width);
        }
      }, STICKY_SWITCH_DELAY_MS);
      return;
    }

    clearCloseTimer();
    clearSwitchTimer();
    activateTip(rect, key, width);
  };

  const pinTip = (key: string) => {
    clearSwitchTimer();
    clearCloseTimer();
    if (activeKeyRef.current === key) {
      clearStickyTimer();
      setIsSticky(true);
    }
  };

  const handleTabLeave = (key: string) => {
    if (activeKeyRef.current !== key) {
      // Leaving an intermediate tab while crossing to the sticky tooltip cancels switching to it.
      clearSwitchTimer();
      return;
    }
    if (isStickyRef.current) {
      scheduleClose();
    } else {
      closeAll();
    }
  };

  const handleTooltipEnter = () => {
    if (!isStickyRef.current) return;
    pointerInTooltipRef.current = true;
    clearCloseTimer();
    clearSwitchTimer();
  };

  const handleTooltipLeave = () => {
    pointerInTooltipRef.current = false;
    scheduleClose();
  };

  const handleRowEnter = (
    e: React.MouseEvent<HTMLElement>,
    rowKey: string,
    row: TooltipRowData
  ) => {
    if (!isStickyRef.current || !hasRowDetails(row)) {
      setActiveSubAnchor(null);
      return;
    }
    const rowRect = e.currentTarget.getBoundingClientRect();
    const tipRect = tooltipElRef.current?.getBoundingClientRect();
    const subW = 292;
    const anchorRight = tipRect ? tipRect.right : rowRect.right;
    const anchorLeft = tipRect ? tipRect.left : rowRect.left;
    const fitsRight = anchorRight + 8 + subW <= window.innerWidth - 10;
    const left = fitsRight
      ? anchorRight + 8
      : Math.max(10, anchorLeft - subW - 8);
    const estH = Math.min(360, 88 + (row.subDetails?.length ?? 0) * 34 + (row.note ? 36 : 0));
    const top = Math.min(Math.max(10, rowRect.top - 10), window.innerHeight - estH - 10);

    setActiveSubAnchor({ rowKey, left, top });
  };

  const renderRing = (key: string) => {
    if (!tooltipAnchor || tooltipAnchor.key !== key) return null;
    const w = tooltipAnchor.tabW + 4;
    const h = tooltipAnchor.tabH + 4;
    return (
      <svg
        key={isSticky ? `${key}-ready` : `${key}-charge`}
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        className="pointer-events-none absolute -top-[2px] -left-[2px] overflow-visible"
        aria-hidden="true"
      >
        <rect
          x="1"
          y="1"
          width={w - 2}
          height={h - 2}
          rx="5"
          fill="none"
          pathLength={1}
          strokeDasharray="1"
          className={`sticky-ring-rect ${isSticky ? 'sticky-ring-ready' : 'sticky-ring-charging'}`}
        />
      </svg>
    );
  };

  const flowSections = (sources: ResourceFlowDetail[], sinks: ResourceFlowDetail[]): TooltipSectionData[] => [
    {
      title: 'Источники',
      titleColorClass: 'text-[#22C55E]',
      emptyText: 'Нет поступлений',
      rows: sources.map((s) => ({ ...s, valuePrefix: '+', tone: 'pos' as const })),
    },
    {
      title: 'Расход',
      titleColorClass: 'text-[#F87171]',
      emptyText: 'Нет расхода',
      rows: sinks.map((s) => ({ ...s, valuePrefix: '−', tone: 'neg' as const })),
    },
  ];

  const buildCottageSection = (
    key: PhysicalResourceKey
  ): TooltipSectionData | null => {
    if (key !== 'goods' && key !== 'iron' && key !== 'rare') return null;
    const rows: TooltipRowData[] = [];
    for (const c of cities) {
      if (key === 'goods') {
        const produced = Math.max(0, c.cottageGoodsProduced ?? 0);
        if (produced <= 1e-4 && !(c.cottageWorkers ?? 0)) continue;
        rows.push({
          label: `Кустарка: ${c.name}`,
          amount: produced,
          valuePrefix: '+',
          tone: 'pos',
          note: `${c.cottageWorkers ?? 0} раб. · сырьё: ${c.cottageInputResource ?? '—'}`,
          subTitle: `Кустарное производство: ${c.name}`,
          subDetails: [
            {
              label: 'Работники',
              valueText: `${c.cottageWorkers ?? 0}`,
              tone: (c.cottageWorkers ?? 0) > 0 ? 'pos' : 'neutral',
            },
            {
              label: 'Сырьё',
              valueText: c.cottageInputResource ?? '—',
              tone: c.cottageInputResource ? 'pos' : 'neutral',
            },
            {
              label: 'Потреблено сырья',
              valueText: `${fmtDetail(c.cottageInputConsumed ?? 0)}`,
              tone: 'neutral',
            },
            ...(c.cottageStopReason
              ? [{ label: 'Причина остановки', valueText: c.cottageStopReason, tone: 'warn' as const }]
              : []),
          ],
        });
      } else {
        if (c.cottageInputResource !== key) continue;
        const consumed = Math.max(0, c.cottageInputConsumed ?? 0);
        if (consumed <= 1e-4) continue;
        rows.push({
          label: `Кустарка: ${c.name}`,
          amount: consumed,
          valuePrefix: '−',
          tone: 'neg',
          note: `${c.cottageWorkers ?? 0} раб. · товары +${fmtDetail(c.cottageGoodsProduced ?? 0)}${c.cottageStopReason ? ` · причина: ${c.cottageStopReason}` : ''}`,
        });
      }
    }
    if (rows.length === 0) return null;
    return {
      title: key === 'goods' ? 'Кустарное производство' : 'Кустарный спрос',
      titleColorClass: key === 'goods' ? 'text-[#38BDF8]' : 'text-[#F59E0B]',
      rows,
    };
  };

  const appendCottageSection = (
    sections: TooltipSectionData[],
    key: PhysicalResourceKey
  ): TooltipSectionData[] => {
    const cottage = buildCottageSection(key);
    return cottage ? [...sections, cottage] : sections;
  };

  const energyDelta = economy.energyProduced - economy.energyRequired;
  const totalBirths = economy.regions.reduce((s, r) => s + r.birthsEst, 0);
  const totalDeaths = economy.regions.reduce((s, r) => s + r.deathsEst, 0);
  const popDelta =
    economy.regions.length > 0
      ? totalBirths - totalDeaths
      : cities.reduce((s, c) => s + c.demographics.netChange, 0);

  const deltaClass = (net: number) =>
    net > 0 ? 'text-[#22C55E]' : net < 0 ? 'text-[#EF4444]' : 'text-[#64748B]';

  const buildAssetRows = (
    key: PhysicalResourceKey,
    pubAmount: number,
    privAmount: number,
    kind: 'source' | 'sink'
  ): ResourceFlowDetail[] => {
    const rows: ResourceFlowDetail[] = [];
    const pubList =
      kind === 'source'
        ? flowBreakdowns?.publicSources[key] ?? []
        : flowBreakdowns?.publicSinks[key] ?? [];
    const privList =
      kind === 'source'
        ? flowBreakdowns?.privateSources[key] ?? []
        : flowBreakdowns?.privateSinks[key] ?? [];

    const toSubDetails = (list: typeof pubList): ResourceFlowSubDetail[] =>
      list.map((item) => ({
        label: item.label,
        detail: item.detail,
        amount: item.amount,
        tone: item.tone,
      }));

    if (pubAmount > 0.01 || pubList.length > 0) {
      const displayAmt = pubAmount > 0.01 ? pubAmount : pubList.reduce((s, r) => s + r.amount, 0);
      const isForecastOnly = pubAmount <= 0.01 && Boolean(flowBreakdowns?.hasForecast);
      rows.push({
        label: kind === 'source' ? 'Гос. поступления' : 'Гос. расход',
        amount: displayAmt,
        subTitle: kind === 'source' ? 'Источники (гос.)' : 'Расход (гос.)',
        subDetails: toSubDetails(pubList),
        note: pubList.length === 0
          ? 'Детализация обновится после следующего хода.'
          : isForecastOnly
            ? 'Прогноз (точные данные появятся после завершения хода).'
            : undefined,
      });
    }
    if (privAmount > 0.01 || privList.length > 0) {
      const displayAmt = privAmount > 0.01 ? privAmount : privList.reduce((s, r) => s + r.amount, 0);
      const isForecastOnly = privAmount <= 0.01 && Boolean(flowBreakdowns?.hasForecast);
      rows.push({
        label: kind === 'source' ? 'Частн. поступления' : 'Частн. расход',
        amount: displayAmt,
        subTitle: kind === 'source' ? 'Источники (частн.)' : 'Расход (частн.)',
        subDetails: toSubDetails(privList),
        note: privList.length === 0
          ? 'Детализация обновится после следующего хода.'
          : isForecastOnly
            ? 'Прогноз (точные данные появятся после завершения хода).'
            : undefined,
      });
    }
    return rows;
  };

  const renderRaw = (key: RawResourceType) => {
    const meta = RAW_RESOURCE_META[key];
    const val = stockpile.raw[key];
    const flow = marketFlows[key] ?? { publicProd: 0, publicCons: 0, privateProd: 0, privateCons: 0 };
    const net = flow.publicProd - flow.publicCons;
    const tipKey = `raw:${key}`;

    return (
      <div
        key={key}
        onClick={() => pinTip(tipKey)}
        onMouseEnter={(e) => openTip(e, tipKey)}
        onMouseLeave={() => handleTabLeave(tipKey)}
        className="relative flex items-baseline gap-1 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80"
      >
        {renderRing(tipKey)}
        <span className="inline-block w-1.5 h-1.5 rotate-45 self-center" style={{ backgroundColor: meta.color }} />
        <span className="text-[#8B98A8]">{meta.short}</span>
        <span className="font-mono-tabular font-medium text-[#E6EDF3]">{fmt(val)}</span>
        <span className={`font-mono-tabular text-[11px] ${deltaClass(net)}`}>{fmtDelta(net)}</span>
      </div>
    );
  };

  const renderDerived = (key: Exclude<DerivedResourceType, 'credits'>) => {
    const meta = DERIVED_RESOURCE_META[key];
    const val = stockpile.derived[key];
    const flow = marketFlows[key as PhysicalResourceKey] ?? { publicProd: 0, publicCons: 0, privateProd: 0, privateCons: 0 };
    const net = flow.publicProd - flow.publicCons;
    const isAmmo = key === 'ammo';
    const tipKey = `der:${key}`;
    const inner = (
      <>
        {renderRing(tipKey)}
        <span className={isAmmo ? 'text-[#E08A3C]' : 'text-[#8B98A8]'}>{meta.short}</span>
        <span className="font-mono-tabular font-semibold text-[#E6EDF3]">{fmt(val)}</span>
        <span className={`font-mono-tabular text-[11px] ${deltaClass(net)}`}>{fmtDelta(net)}</span>
      </>
    );

    if (isAmmo) {
      return (
        <button
          key={key}
          type="button"
          onClick={() => {
            closeAll();
            onOpenArtisanalAmmo?.();
          }}
          onMouseEnter={(e) => openTip(e, tipKey)}
          onMouseLeave={() => handleTabLeave(tipKey)}
          className="relative flex items-baseline gap-1.5 whitespace-nowrap cursor-pointer rounded px-2 py-1 border border-[#E08A3C]/45 bg-[#182028] hover:border-[#E08A3C] hover:bg-[#1E2732]"
        >
          {inner}
        </button>
      );
    }
    return (
      <div
        key={key}
        onClick={() => pinTip(tipKey)}
        onMouseEnter={(e) => openTip(e, tipKey)}
        onMouseLeave={() => handleTabLeave(tipKey)}
        className="relative flex items-baseline gap-1 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80"
      >
        {inner}
      </div>
    );
  };

  const renderEnergy = () => {
    const tipKey = 'energy';
    return (
      <div
        onClick={() => pinTip(tipKey)}
        onMouseEnter={(e) => openTip(e, tipKey)}
        onMouseLeave={() => handleTabLeave(tipKey)}
        className="relative flex items-baseline justify-center gap-1.5 whitespace-nowrap cursor-help rounded px-2 py-1 bg-[#182028] hover:bg-[#1E2732]"
      >
        {renderRing(tipKey)}
        <span className="text-[#8B98A8]">Энергия</span>
        <span className={`font-mono-tabular font-semibold ${energyDelta >= 0 && economy.pubEnergyRatio >= 1 ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
          {economy.energyProduced}/{economy.energyRequired}
        </span>
      </div>
    );
  };

  const buildPopulationTooltip = (): TooltipContent => {
    const cityRows: TooltipRowData[] = [...economy.regions]
      .sort((a, b) => b.pop - a.pop)
      .map((r) => {
        const net = r.birthsEst - r.deathsEst;
        const starvation = r.starvationDeathsEst ?? 0;
        const baseDeaths = Math.max(0, r.deathsEst - r.overcrowdingDeathsEst - starvation);
        const subDetails: ResourceFlowSubDetail[] = [
          {
            label: 'Рождаемость',
            valueText: `+${formatPop(r.birthsEst)}`,
            tone: 'pos',
          },
          {
            label: 'Базовая смертность',
            valueText: `−${formatPop(baseDeaths)}`,
            tone: 'neg',
          },
        ];
        if (r.overcrowdingDeathsEst > 0) {
          subDetails.push({
            label: 'Перенаселение',
            valueText: `−${formatPop(r.overcrowdingDeathsEst)}`,
            tone: 'neg',
          });
        }
        if (starvation > 0) {
          subDetails.push({
            label: 'Голод / дефицит воды',
            valueText: `−${formatPop(starvation)}`,
            tone: 'neg',
          });
        }
        subDetails.push({
          label: 'Итого рост',
          valueText: `${net >= 0 ? '+' : ''}${formatPop(net)}`,
          tone: net > 0 ? 'pos' : net < 0 ? 'neg' : 'neutral',
        });
        return {
          label: r.cityName,
          amount: Math.abs(net),
          valueText: `+${formatPop(r.birthsEst)} / −${formatPop(r.deathsEst)} → ${net >= 0 ? '+' : ''}${formatPop(net)}`,
          tone: net > 0 ? 'pos' : net < 0 ? 'neg' : 'neutral',
          subTitle: `Демография: ${r.cityName}`,
          subDetails,
          note: `Жители: ${formatPop(r.pop)} / жильё ${formatPop(r.housingCap)} · УЖ: ${r.qol} · Здор.: ${r.health}`,
        };
      });

    const birthByCity: ResourceFlowSubDetail[] = [...economy.regions]
      .sort((a, b) => b.birthsEst - a.birthsEst)
      .map((r) => ({
        label: r.cityName,
        valueText: `+${formatPop(r.birthsEst)}`,
        detail: `${formatPop(r.pop)} жит. · УЖ ${r.qol}`,
        tone: 'pos',
      }));

    const deathByCity: ResourceFlowSubDetail[] = [...economy.regions]
      .sort((a, b) => b.deathsEst - a.deathsEst)
      .map((r) => {
        const starv = r.starvationDeathsEst ?? 0;
        const causes: string[] = [];
        if (r.overcrowdingDeathsEst > 0) causes.push(`теснота −${formatPop(r.overcrowdingDeathsEst)}`);
        if (starv > 0) causes.push(`голод/вода −${formatPop(starv)}`);
        return {
          label: r.cityName,
          valueText: `−${formatPop(r.deathsEst)}`,
          detail: causes.length > 0 ? causes.join(', ') : `здор. ${r.health}`,
          tone: 'neg',
        };
      });

    return {
      key: 'pop',
      title: 'Население империи',
      subtitle: `Всего: ${formatPop(economy.populationTotal)} / жильё: ${formatPop(economy.housingCapTotal)}`,
      summary: `Рожд.: +${formatPop(totalBirths)} · Смерт.: −${formatPop(totalDeaths)} · Итог: ${popDelta >= 0 ? '+' : ''}${formatPop(popDelta)}/ход`,
      sections: [
        {
          title: 'По городам',
          titleColorClass: 'text-[#38BDF8]',
          emptyText: 'Нет городов под управлением',
          rows: cityRows,
        },
        {
          title: 'Суммарно за ход',
          titleColorClass: 'text-[#94A3B8]',
          rows: [
            {
              label: 'Рождаемость',
              amount: totalBirths,
              valueText: `+${formatPop(totalBirths)}`,
              tone: 'pos',
              subTitle: 'По городам',
              subDetails: birthByCity,
            },
            {
              label: 'Смертность',
              amount: totalDeaths,
              valueText: `−${formatPop(totalDeaths)}`,
              tone: 'neg',
              subTitle: 'По городам',
              subDetails: deathByCity,
            },
          ],
        },
      ],
    };
  };

  const buildQolTooltip = (): TooltipContent => {
    const rows: TooltipRowData[] = [...economy.regions]
      .sort((a, b) => b.pop - a.pop)
      .map((r) => {
        const qb = r.qolBreakdown;
        const subDetails: ResourceFlowSubDetail[] = [
          { label: 'Еда', valueText: `${qb.foodScore}/7`, tone: qb.foodScore >= 5 ? 'pos' : 'warn' },
          { label: 'Вода', valueText: `${qb.waterScore}/6`, tone: qb.waterScore >= 4 ? 'pos' : 'warn' },
          { label: 'Жильё', valueText: `${qb.housingScore}/7`, tone: qb.housingScore >= 5 ? 'pos' : 'warn' },
          { label: 'Тепло', valueText: `${qb.supplyScore}/8`, tone: qb.supplyScore >= 5 ? 'pos' : 'warn' },
          { label: 'Здоровье', valueText: `${qb.healthScore}/24`, tone: qb.healthScore >= 14 ? 'pos' : 'neutral' },
          { label: 'Безопасность', valueText: `${qb.safetyScore}/24`, tone: qb.safetyScore >= 14 ? 'pos' : 'neutral' },
          { label: 'Досуг', valueText: `${qb.entertainmentScore}/24`, tone: qb.entertainmentScore >= 12 ? 'pos' : 'neutral' },
        ];
        if (qb.squalorPenalty > 0) {
          subDetails.push({ label: 'Штраф за грязь', valueText: `−${qb.squalorPenalty}`, tone: 'neg' });
        }
        return {
          label: r.cityName,
          amount: r.qol,
          valueText: `${r.qol}/100`,
          tone: r.qol >= 65 ? 'pos' : r.qol >= 45 ? 'warn' : 'neg',
          subTitle: `Компоненты УЖ: ${r.cityName}`,
          subDetails,
        };
      });
    return {
      key: 'qol',
      title: 'Уровень жизни (УЖ)',
      summary: `Средневзвешенный по населению: ${economy.avgQol} / 100`,
      sections: [
        {
          title: 'По городам',
          titleColorClass: 'text-[#38BDF8]',
          emptyText: 'Нет городов под управлением',
          rows,
        },
      ],
    };
  };

  const logiTariffNote =
    Math.abs(economy.privateLogisticsTariffTotal) > 0.05
      ? `Лог. тариф (гос → частн.): ${fmtDelta(economy.privateLogisticsTariffTotal)} Кр`
      : undefined;
  const logiAutoNote = `Автозакупка частн. логистики: ${economy.autoProcureLogistics ? 'ВКЛ' : 'ВЫКЛ'}`;
  const logiSectorSub = `Гос: ${economy.pubLisUsed}/${economy.pubLisGenerated} (${Math.round(economy.pubLisRatio * 100)}%) · Частн: ${economy.privLisUsed}/${economy.privLisGenerated} (${Math.round(economy.privLisRatio * 100)}%)`;

  const OWNER_BAR_STYLE: Record<OwnerKey, { barClass: string; textClass: string; short: string }> = {
    state: { barClass: 'bg-[#3B82F6]', textClass: 'text-[#60A5FA]', short: 'Гос' },
    workers: { barClass: 'bg-[#22C55E]', textClass: 'text-[#4ADE80]', short: 'Раб' },
    specialists: { barClass: 'bg-[#38BDF8]', textClass: 'text-[#38BDF8]', short: 'Спец' },
    elites: { barClass: 'bg-[#F59E0B]', textClass: 'text-[#FBBF24]', short: 'Элит' },
  };

  const buildStockOwnerBar = (rk: PhysicalResourceKey): StockOwnerBarData => {
    const rawByOwner: Record<OwnerKey, number> = { state: 0, workers: 0, specialists: 0, elites: 0 };
    let totalUnits = 0;
    for (const k of OWNER_STOCK_ORDER) {
      let units = 0;
      for (const c of cities) units += getWarehouseQty(c, rk, k);
      rawByOwner[k] = Math.max(0, units);
      totalUnits += rawByOwner[k];
    }
    const pctByOwner: Record<OwnerKey, number> = { state: 0, workers: 0, specialists: 0, elites: 0 };
    if (totalUnits > 0) {
      let sumPct = 0;
      let lastNonZero: OwnerKey | null = null;
      for (const k of OWNER_STOCK_ORDER) {
        if (rawByOwner[k] > 0) {
          pctByOwner[k] = Math.round((rawByOwner[k] / totalUnits) * 100);
          sumPct += pctByOwner[k];
          lastNonZero = k;
        }
      }
      if (lastNonZero && sumPct !== 100) {
        pctByOwner[lastNonZero] = Math.max(0, pctByOwner[lastNonZero] + (100 - sumPct));
      }
    }
    return {
      totalDisplay: fromStockUnits(totalUnits),
      items: OWNER_STOCK_ORDER.map((k) => ({
        key: k,
        units: rawByOwner[k],
        display: fromStockUnits(rawByOwner[k]),
        pct: pctByOwner[k],
        widthPct: totalUnits > 0 ? (rawByOwner[k] / totalUnits) * 100 : 0,
      })),
    };
  };

  const buildTooltipContent = (key: string): TooltipContent | null => {
    if (key.startsWith('raw:')) {
      const rk = key.slice(4) as RawResourceType;
      const meta = RAW_RESOURCE_META[rk];
      if (!meta) return null;
      const val = stockpile.raw[rk];
      const flow = marketFlows[rk] ?? { publicProd: 0, publicCons: 0, privateProd: 0, privateCons: 0 };
      const net = flow.publicProd - flow.publicCons;
      const privStock = privateStockpile?.raw[rk] ?? 0;
      const privNet = flow.privateProd - flow.privateCons;
      const privAct = privStock > 0.05 || flow.privateProd > 0.05 || flow.privateCons > 0.05;
      return {
        key,
        title: `${meta.name} (${meta.symbol})`,
        subtitle: meta.role,
        summary: `Госсклад: ${fmtDetail(val)} · Выпуск: +${fmtDetail(flow.publicProd)} · Расход: −${fmtDetail(flow.publicCons)} (${fmtDelta(net)}/ход)`,
        sections: appendCottageSection(
          flowSections(
            buildAssetRows(rk, flow.publicProd, flow.privateProd, 'source'),
            buildAssetRows(rk, flow.publicCons, flow.privateCons, 'sink')
          ),
          rk
        ),
        stockOwnerBar: buildStockOwnerBar(rk),
        extraNote: privAct
          ? `Частный склад: запас ${fmtDetail(privStock)} (баланс/ход: ${fmtDelta(privNet)})`
          : undefined,
      };
    }
    if (key.startsWith('der:')) {
      const dk = key.slice(4) as Exclude<DerivedResourceType, 'credits'>;
      const meta = DERIVED_RESOURCE_META[dk];
      if (!meta) return null;
      const val = stockpile.derived[dk];
      const flow = marketFlows[dk as PhysicalResourceKey] ?? { publicProd: 0, publicCons: 0, privateProd: 0, privateCons: 0 };
      const net = flow.publicProd - flow.publicCons;
      const privStock = privateStockpile?.derived[dk] ?? 0;
      const privNet = flow.privateProd - flow.privateCons;
      const privAct = dk !== 'ammo' && (privStock > 0.05 || flow.privateProd > 0.05 || flow.privateCons > 0.05);
      return {
        key,
        title: meta.name,
        summary: `Госсклад: ${fmtDetail(val)} · Выпуск: +${fmtDetail(flow.publicProd)} · Расход: −${fmtDetail(flow.publicCons)} (${fmtDelta(net)}/ход)`,
        sections: appendCottageSection(
          flowSections(
            buildAssetRows(dk as PhysicalResourceKey, flow.publicProd, flow.privateProd, 'source'),
            buildAssetRows(dk as PhysicalResourceKey, flow.publicCons, flow.privateCons, 'sink')
          ),
          dk as PhysicalResourceKey
        ),
        stockOwnerBar: buildStockOwnerBar(dk as PhysicalResourceKey),
        extraNote: privAct
          ? `Частный рынок: запас ${fmtDetail(privStock)} (баланс/ход: ${fmtDelta(privNet)})`
          : undefined,
      };
    }
    if (key === 'energy') {
      const tariffNote =
        Math.abs(economy.privateEnergyTariffTotal) > 0.05
          ? `Энерготариф (гос → частн.): ${fmtDelta(economy.privateEnergyTariffTotal)} Кр`
          : undefined;
      const autoNote = `Автозакупка частн. энергии: ${economy.autoProcureEnergy ? 'ВКЛ' : 'ВЫКЛ'}`;
      const sectorSub = `Гос: ${economy.pubEnergyProduced}/${economy.pubEnergyRequired} (${Math.round(economy.pubEnergyRatio * 100)}%) · Частн: ${economy.privEnergyProduced}/${economy.privEnergyRequired} (${Math.round(economy.privEnergyRatio * 100)}%)`;
      return {
        key,
        title: 'Энергосеть',
        subtitle: sectorSub,
        summary: `Всего: ${fmtDetail(economy.energyProduced)} / ${fmtDetail(economy.energyRequired)} · КПД гос: ${Math.round(economy.pubEnergyRatio * 100)}%`,
        sections: flowSections(economy.energySources, economy.energySinks),
        extraNote: [autoNote, tariffNote].filter(Boolean).join(' · '),
      };
    }
    if (key === 'credits') {
      return {
        key,
        title: 'Кредиты (казна государства)',
        subtitle: `В казне: ${fmtDetail(stockpile.derived.credits)} Кр · Прогноз на след. ход`,
        summary: `Ожидаемые доходы: +${fmtDetail(economy.derivedProduced.credits)} · Расходы: −${fmtDetail(economy.derivedConsumed.credits)} (${fmtDelta(economy.derivedNet.credits)}/ход)`,
        sections: flowSections(economy.derivedSources.credits, economy.derivedSinks.credits),
        unitSuffix: ' Кр',
        extraNote: `Жители: ${fmtDetail(economy.citizenCreditsTotal)} Кр · Инвест-пулы: ${fmtDetail(economy.regionalPoolTotal)} Кр`,
      };
    }
    if (key === 'logistics') {
      return {
        key,
        title: 'Логистика (пропускная способность)',
        subtitle: logiSectorSub,
        summary: `Нагрузка: ${economy.lisUsed} / Мощность: ${economy.lisGenerated}${economy.bottleneckHexes > 0 || economy.disconnectedBuildings > 0 ? ` · Узких: ${economy.bottleneckHexes}, без сети: ${economy.disconnectedBuildings}` : ''}`,
        sections: flowSections(economy.logisticsSources, economy.logisticsSinks),
        extraNote: [logiAutoNote, logiTariffNote].filter(Boolean).join(' · '),
      };
    }
    if (key === 'pop') return buildPopulationTooltip();
    if (key === 'qol') return buildQolTooltip();
    return null;
  };

  const tooltip = tooltipAnchor ? buildTooltipContent(tooltipAnchor.key) : null;
  const activeSub = (() => {
    if (!tooltip || !tooltipAnchor || !isSticky || !activeSubAnchor) return null;
    for (let si = 0; si < tooltip.sections.length; si++) {
      const section = tooltip.sections[si];
      for (let ri = 0; ri < section.rows.length; ri++) {
        const rowKey = `${tooltip.key}:${si}:${ri}`;
        if (rowKey !== activeSubAnchor.rowKey) continue;
        const row = section.rows[ri];
        if (!hasRowDetails(row)) return null;
        return {
          rowKey,
          title: row.label,
          valueText: row.valueText ?? `${row.valuePrefix ?? ''}${fmtDetail(row.amount)}`,
          valueColorClass: getToneClass(row.tone),
          subTitle: row.subTitle,
          subDetails: row.subDetails ?? [],
          note: row.note,
          unitSuffix: tooltip.unitSuffix,
          left: activeSubAnchor.left,
          top: activeSubAnchor.top,
        };
      }
    }
    return null;
  })();

  return (
    <div className="bg-[#141A21] border-b border-[#2A3441] px-4 py-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs relative">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <div
          onClick={() => pinTip('credits')}
          onMouseEnter={(e) => openTip(e, 'credits', 344)}
          onMouseLeave={() => handleTabLeave('credits')}
          className="relative flex items-baseline gap-1.5 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80"
        >
          {renderRing('credits')}
          <span className="text-[#8B98A8]">Кред</span>
          <span className="font-mono-tabular font-semibold text-[#FACC15]">{fmt(stockpile.derived.credits)}</span>
          <span className={`font-mono-tabular text-[11px] ${deltaClass(economy.derivedNet.credits)}`}>{fmtDelta(economy.derivedNet.credits)}</span>
        </div>

        <div
          onClick={() => pinTip('logistics')}
          onMouseEnter={(e) => openTip(e, 'logistics')}
          onMouseLeave={() => handleTabLeave('logistics')}
          className="relative flex items-baseline gap-1.5 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80"
        >
          {renderRing('logistics')}
          <span className="text-[#8B98A8]">Логистика</span>
          <span className={`font-mono-tabular font-semibold ${economy.bottleneckHexes > 0 || economy.disconnectedBuildings > 0 || economy.pubLisRatio < 1 ? 'text-[#F59E0B]' : 'text-[#E6EDF3]'}`}>
            {economy.lisUsed}/{economy.lisGenerated}
          </span>
        </div>

        <div
          onClick={() => pinTip('pop')}
          onMouseEnter={(e) => openTip(e, 'pop', 348)}
          onMouseLeave={() => handleTabLeave('pop')}
          className="relative flex items-baseline gap-1.5 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80"
        >
          {renderRing('pop')}
          <span className="text-[#8B98A8]">Нас</span>
          <span className="font-mono-tabular font-semibold text-[#E6EDF3]">{formatPop(economy.populationTotal)}</span>
          {popDelta !== 0 && (
            <span className={`font-mono-tabular text-[11px] ${deltaClass(popDelta)}`}>
              {popDelta > 0 ? '+' : ''}{formatPop(popDelta)}
            </span>
          )}
        </div>

        <div
          onClick={() => pinTip('qol')}
          onMouseEnter={(e) => openTip(e, 'qol', 296)}
          onMouseLeave={() => handleTabLeave('qol')}
          className="relative flex items-baseline gap-1.5 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80"
        >
          {renderRing('qol')}
          <span className="text-[#8B98A8]">УЖ</span>
          <span className={`font-mono-tabular font-semibold ${economy.avgQol >= 65 ? 'text-[#22C55E]' : economy.avgQol >= 45 ? 'text-[#F59E0B]' : 'text-[#EF4444]'}`}>
            {economy.avgQol}
          </span>
        </div>
      </div>

      <div className="h-7 w-px bg-[#2A3441] hidden xl:block" />

      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="grid grid-cols-4 gap-x-3 gap-y-1">
          <div className="flex flex-col items-start gap-0.5">{renderRaw('iron')}{renderDerived('steel')}</div>
          <div className="flex flex-col items-start gap-0.5">{renderRaw('oil')}{renderDerived('fuel')}</div>
          <div className="flex flex-col items-start gap-0.5">{renderRaw('rare')}{renderDerived('hitech')}</div>
          <div className="flex flex-col items-start gap-0.5">{renderDerived('food')}{renderRaw('water')}</div>
        </div>
        <div className="flex flex-col items-center gap-1">
          <div className="flex items-start gap-3">
            {renderRaw('coal')}
            {renderRaw('uranium')}
          </div>
          {renderEnergy()}
        </div>
        <div className="h-7 w-px bg-[#2A3441] hidden xl:block" />
        <div className="flex flex-col items-start gap-0.5">{renderDerived('goods')}{renderDerived('ammo')}</div>
      </div>

      {tooltip && tooltipAnchor && (
        <div
          ref={tooltipElRef}
          onMouseEnter={handleTooltipEnter}
          onMouseLeave={handleTooltipLeave}
          style={{ left: tooltipAnchor.left, top: tooltipAnchor.top, width: tooltipAnchor.width }}
          className={`fixed z-50 bg-[#182028] rounded-lg shadow-2xl p-3 space-y-2 text-[11px] max-h-[76vh] overflow-y-auto transition-colors duration-150 ${
            isSticky
              ? 'pointer-events-auto border border-[#46566A]'
              : 'pointer-events-none border border-[#2A3441]'
          }`}
        >
          <div>
            <div className="text-xs font-semibold text-[#E6EDF3]">{tooltip.title}</div>
            {tooltip.subtitle && <div className="text-[10.5px] text-[#8B98A8] mt-0.5 leading-snug">{tooltip.subtitle}</div>}
            <div className="font-mono-tabular text-[10.5px] text-[#CBD5E1] mt-1">{tooltip.summary}</div>
          </div>

          {tooltip.sections.map((section, si) => (
            <div key={si} className="border-t border-[#2A3441] pt-1.5 space-y-0.5">
              <div className={`text-[10px] font-semibold uppercase tracking-wide mb-1 ${section.titleColorClass}`}>
                {section.title}
              </div>
              {section.rows.length === 0 ? (
                <div className="text-[#64748B]">{section.emptyText ?? 'Нет данных'}</div>
              ) : (
                section.rows.map((row, ri) => {
                  const rowKey = `${tooltip.key}:${si}:${ri}`;
                  const interactive = hasRowDetails(row);
                  const valText = row.valueText ?? `${row.valuePrefix ?? ''}${fmtDetail(row.amount)}`;
                  const valColor = getToneClass(row.tone);
                  const isFocused = activeSub?.rowKey === rowKey;
                  return (
                    <div
                      key={rowKey}
                      onMouseEnter={(e) => handleRowEnter(e, rowKey, row)}
                      className={`flex items-center justify-between gap-2 rounded px-1.5 py-0.5 -mx-1.5 transition-colors ${
                        isSticky && interactive ? 'cursor-default hover:bg-[#232E3C]' : ''
                      } ${isFocused ? 'bg-[#232E3C]' : ''}`}
                    >
                      <span className="text-[#CBD5E1] truncate min-w-0 flex items-center gap-1">
                        <span className="truncate">{row.label}</span>
                        {interactive && (
                          <span className={`text-[10px] shrink-0 ${isFocused ? 'text-[#E6EDF3]' : 'text-[#64748B]'}`}>
                            ›
                          </span>
                        )}
                      </span>
                      <span className={`font-mono-tabular shrink-0 text-[10.5px] ${valColor}`}>
                        {valText}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          ))}

          {tooltip.stockOwnerBar && (
            <div className="border-t border-[#2A3441] pt-1.5 space-y-1">
              <div className="flex items-center justify-between text-[10px] text-[#8B98A8]">
                <span className="uppercase tracking-wide font-semibold">Склад по владельцам</span>
                <span className="font-mono-tabular text-[#CBD5E1]">
                  {fmtDetail(tooltip.stockOwnerBar.totalDisplay)} ед.
                </span>
              </div>
              <div className="h-1.5 w-full rounded bg-[#0B0F14] overflow-hidden flex">
                {tooltip.stockOwnerBar.items.map((item) => {
                  const style = OWNER_BAR_STYLE[item.key];
                  return (
                    <div
                      key={item.key}
                      className={style.barClass}
                      style={{ width: `${item.widthPct}%` }}
                      title={`${OWNER_LABELS[item.key]} ${fmtDetail(item.display)} ед. (${item.pct}%)`}
                    />
                  );
                })}
              </div>
              <div className="flex justify-between text-[10px] font-mono-tabular">
                {tooltip.stockOwnerBar.items.map((item) => {
                  const style = OWNER_BAR_STYLE[item.key];
                  return (
                    <span
                      key={item.key}
                      className={style.textClass}
                      title={`${OWNER_LABELS[item.key]} ${fmtDetail(item.display)} ед.`}
                    >
                      {style.short} {item.pct}%
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {tooltip.extraNote && (
            <div className="border-t border-[#2A3441] pt-1.5 text-[10.5px] text-[#F59E0B]">
              {tooltip.extraNote}
            </div>
          )}
        </div>
      )}

      {tooltip && isSticky && activeSub && (
        <div
          onMouseEnter={handleTooltipEnter}
          onMouseLeave={handleTooltipLeave}
          style={{ left: activeSub.left, top: activeSub.top, width: 292 }}
          className="fixed z-[60] pointer-events-auto bg-[#141A21] border border-[#46566A] rounded-lg shadow-2xl p-2.5 space-y-1.5 text-[11px] max-h-[70vh] overflow-y-auto"
        >
          <div className="flex items-start justify-between gap-2 border-b border-[#2A3441] pb-1.5">
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold text-[#E6EDF3] leading-snug">
                {activeSub.title}
              </div>
              {activeSub.subTitle && (
                <div className="text-[10px] text-[#8B98A8] mt-0.5">{activeSub.subTitle}</div>
              )}
            </div>
            <span className={`font-mono-tabular text-[11px] font-semibold shrink-0 ${activeSub.valueColorClass}`}>
              {activeSub.valueText}
            </span>
          </div>

          {activeSub.subDetails.length > 0 && (
            <div className="space-y-1">
              {activeSub.subDetails.map((sd, i) => {
                const sdColor = getToneClass(sd.tone);
                const sdText =
                  sd.valueText ??
                  (sd.amount !== undefined
                    ? `${sd.tone === 'pos' ? '+' : sd.tone === 'neg' ? '−' : ''}${fmtDetail(sd.amount)}${activeSub.unitSuffix ?? ''}`
                    : '');
                return (
                  <div key={i} className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[#CBD5E1] leading-snug break-words">{sd.label}</div>
                      {sd.detail && (
                        <div className="text-[10px] font-mono-tabular text-[#8B98A8] leading-tight">
                          {sd.detail}
                        </div>
                      )}
                    </div>
                    {sdText && (
                      <span className={`font-mono-tabular text-[10.5px] shrink-0 ${sdColor}`}>
                        {sdText}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {activeSub.note && (
            <div className="border-t border-[#2A3441] pt-1.5 text-[10px] text-[#94A3B8] leading-snug">
              {activeSub.note}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
