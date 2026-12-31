import React from 'react';
import { X } from 'lucide-react';
import type { FoundCityPreview } from '../game/foundCityEvaluation';
import { FOUND_CITY_ENTRIES } from '../game/catalog/foundCity';
import { getPhysicalResourceName } from '../game/constants';

interface FoundCityPreviewPanelProps {
  preview: FoundCityPreview;
  error?: string | null;
  onClose: () => void;
  onConfirm: () => void;
}

function credits(cents: number): string {
  return (Math.max(0, cents) / 100).toFixed(2);
}

export const FoundCityPreviewPanel: React.FC<FoundCityPreviewPanelProps> = ({
  preview,
  error,
  onClose,
  onConfirm,
}) => {
  const entry = FOUND_CITY_ENTRIES[preview.entryId];
  const c = preview.costs;
  const resourceName = (key: string) => {
    try {
      return getPhysicalResourceName(key as any);
    } catch {
      return key;
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className="bg-[#182028] border border-[#2A3441] rounded-lg shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="px-4 py-3 bg-[#141A21] border-b border-[#2A3441] flex items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold text-[#E6EDF3]">
              {entry?.name ?? 'Основание города'}: {preview.name || 'Новый город'}{' '}
              <span className="font-mono-tabular text-[#8B98A8] font-normal">
                [{preview.x}, {preview.y}]
              </span>
            </div>
            <div className="text-[11px] text-[#8B98A8]">
              Срок строительства: {preview.turnsTotal} х. · население: {preview.population.required.toLocaleString('ru-RU')}
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-[#8B98A8] hover:text-[#E6EDF3] p-1">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-3 text-xs">
          {error && (
            <div className="px-3 py-2 rounded border border-[#EF4444]/60 bg-[#EF4444]/10 text-[#FCA5A5]">
              {error}
            </div>
          )}
          {!preview.ok && preview.reason && (
            <div className="px-3 py-2 rounded border border-[#F59E0B]/60 bg-[#F59E0B]/10 text-[#FCD34D]">
              Основание невозможно: {preview.reason}
            </div>
          )}

          <section className="space-y-1">
            <div className="font-semibold text-[#E6EDF3]">Стоимость и казна</div>
            <div className="text-[#CBD5E1]">
              В казне сейчас: {credits(c.treasuryCents)} Кр · требуется сейчас:{' '}
              <span className={preview.ok ? 'text-[#22C55E]' : 'text-[#F87171]'}>
                {credits(c.totalTreasuryNowCents)} Кр
              </span>
            </div>
            <div className="text-[#CBD5E1]">
              Кредиты строителям: {credits(c.creditsCents)} Кр · закупка материалов:{' '}
              {credits(c.materialsProcurementCents)} Кр · закупка запаса:{' '}
              {credits(c.suppliesProcurementCents)} Кр
            </div>
            <div className="text-[#CBD5E1]">
              Материалы:{' '}
              {Object.entries(c.materials).length === 0
                ? '—'
                : Object.entries(c.materials)
                    .map(
                      ([k, v]) =>
                        `${resourceName(k)} ${v} (есть ${Number(c.materialsAvailable[k as keyof typeof c.materialsAvailable] ?? 0).toFixed(1)})`
                    )
                    .join('; ')}
            </div>
            <div className="text-[#CBD5E1]">
              Стартовый запас:{' '}
              {Object.entries(c.supplies)
                .map(
                  ([k, v]) =>
                    `${resourceName(k)} ${v} (есть ${Number(c.suppliesAvailable[k as keyof typeof c.suppliesAvailable] ?? 0).toFixed(1)})`
                )
                .join('; ')}
            </div>
            <div className="text-[#CBD5E1]">
              Подъёмные: {credits(c.allowancePerTurnCents)} Кр/ход × {c.allowanceTurns} ={' '}
              {credits(c.allowanceTotalCents)} Кр · стартовый буфер активов:{' '}
              {credits(c.starterCashCents)} Кр · полная нагрузка bootstrap:{' '}
              {credits(c.totalBootstrapCents)} Кр
            </div>
          </section>

          <section className="space-y-1">
            <div className="font-semibold text-[#E6EDF3]">Население и доноры</div>
            {preview.population.donors.length === 0 ? (
              <div className="text-[#F59E0B]">Нет подходящих городов-доноров.</div>
            ) : (
              preview.population.donors.map((d) => (
                <div key={d.cityId} className="px-2 py-1 rounded border border-[#2A3441] bg-[#141A21] text-[11px]">
                  <div className="text-[#E6EDF3]">
                    {d.name} (дист. {d.distance}): уходит {d.take.total} чел. — раб. {d.take.workers}, спец.{' '}
                    {d.take.specialists}, элит {d.take.elites}
                  </div>
                  <div className="text-[#8B98A8]">
                    Остаётся: {d.remaining.pop} чел. (раб. {d.remaining.workers}) · кошельки ≈{' '}
                    {credits(d.walletTakeCents.workers + d.walletTakeCents.specialists + d.walletTakeCents.elites)} Кр
                  </div>
                </div>
              ))
            )}
            {preview.population.warnings.map((w, i) => (
              <div key={i} className="text-[#F59E0B]">{w}</div>
            ))}
          </section>

          <section className="space-y-1">
            <div className="font-semibold text-[#E6EDF3]">Стартовые активы и здания</div>
            {preview.starter.assets.length === 0 && Object.keys(preview.starter.buildings).length === 0 && (
              <div className="text-[#8B98A8]">Нет стартовых активов.</div>
            )}
            {preview.starter.assets.map((a, i) => (
              <div key={`${a.sector}-${i}`} className={a.ok ? 'text-[#22C55E]' : 'text-[#F59E0B]'}>
                {a.sector}
                {a.ok
                  ? ` — [${a.x}, ${a.y}]`
                  : ` — не размещён${a.reason ? `: ${a.reason}` : ''}`}
              </div>
            ))}
            {Object.entries(preview.starter.buildings).map(([k, v]) => (
              <div key={k} className="text-[#CBD5E1]">
                {k} × {v}
              </div>
            ))}
          </section>

          <section className="space-y-1">
            <div className="font-semibold text-[#E6EDF3]">Переразметка регионов</div>
            {preview.regions.transfers.length === 0 ? (
              <div className="text-[#8B98A8]">Переходов клеток нет.</div>
            ) : (
              preview.regions.transfers.map((t, i) => (
                <div key={i} className="text-[11px] text-[#CBD5E1]">
                  {t.fromCityId ?? 'вне региона'} → {t.toCityId}: {t.tiles.length} гекс.
                </div>
              ))
            )}
            {preview.regions.warnings.map((w, i) => (
              <div key={i} className="text-[11px] text-[#F59E0B]">{w}</div>
            ))}
          </section>

          {preview.warnings.length > 0 && (
            <section className="space-y-1">
              <div className="font-semibold text-[#E6EDF3]">Предупреждения</div>
              {preview.warnings.map((w, i) => (
                <div key={i} className="text-[11px] text-[#F59E0B]">• {w}</div>
              ))}
            </section>
          )}
        </div>

        <div className="px-4 py-3 border-t border-[#2A3441] bg-[#141A21] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded border border-[#2A3441] text-[#CBD5E1] hover:border-[#8B98A8]"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={!preview.ok}
            title={preview.reason ?? 'Основать город'}
            onClick={onConfirm}
            className="px-3 py-1.5 rounded border border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3] hover:bg-[#E08A3C]/30 disabled:opacity-50"
          >
            Основать
          </button>
        </div>
      </div>
    </div>
  );
};
