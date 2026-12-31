import React from 'react';
import { Dices, Play, Upload } from 'lucide-react';
import {
  CLIMATE_LABELS,
  MAP_SIZE_LABELS,
  PRE_FALL_POP_DEFAULT,
  PRE_FALL_POP_MAX,
  PRE_FALL_POP_MIN,
  RUGGED_LABELS,
  WATER_LABELS,
  clampPreFallPopulation,
} from '../game/constants';
import type { GameAction, GameState, PlanetConfig } from '../game/types';

function formatPopulation(n: number): string {
  if (n >= 1_000_000_000_000) return `${(n / 1_000_000_000_000).toFixed(2)} трлн`;
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)} млрд`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} млн`;
  return `${Math.round(n / 1_000)} тыс.`;
}

interface PlanetSetupPanelProps {
  state: GameState;
  hasSavedGame: boolean;
  onDispatch: (action: GameAction) => void;
  onLoadSaved: () => void;
  onImportJson: (json: string) => void;
}

export const PlanetSetupPanel: React.FC<PlanetSetupPanelProps> = ({
  state,
  hasSavedGame,
  onDispatch,
  onLoadSaved,
  onImportJson,
}) => {
  const cfg = state.config;
  const isPopRandomized = Boolean(cfg.randomizePreFallPopulation);
  const currentPreFallPop = cfg.preFallPopulation ?? PRE_FALL_POP_DEFAULT;
  const [popInput, setPopInput] = React.useState<string>(() => String(currentPreFallPop));

  React.useEffect(() => {
    setPopInput(String(cfg.preFallPopulation ?? PRE_FALL_POP_DEFAULT));
  }, [cfg.preFallPopulation]);

  const update = <K extends keyof PlanetConfig>(key: K, val: PlanetConfig[K]) => {
    onDispatch({ type: 'UPDATE_CONFIG', patch: { [key]: val } });
  };

  const commitPopInput = () => {
    if (isPopRandomized) return;
    const cleaned = popInput.replace(/[\s_,]/g, '');
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed)) {
      setPopInput(String(currentPreFallPop));
      return;
    }
    const clamped = clampPreFallPopulation(parsed);
    setPopInput(String(clamped));
    if (clamped !== currentPreFallPop) {
      update('preFallPopulation', clamped);
    }
  };

  const depositCounts = state.tiles.reduce<Record<string, number>>((acc, t) => {
    if (t.deposit) acc[t.deposit.type] = (acc[t.deposit.type] ?? 0) + 1;
    if ((t.baseTerrain ?? t.terrain) === 2) acc.forest = (acc.forest ?? 0) + 1;
    if (t.ruins) acc.ruins = (acc.ruins ?? 0) + 1;
    return acc;
  }, {});

  return (
    <aside className="w-80 lg:w-[340px] shrink-0 bg-[#182028] border-l border-[#2A3441] flex flex-col h-full overflow-y-auto p-4 space-y-5">
      <div>
        <div className="text-xs text-[#8B98A8]">Генератор планеты</div>
        <h2 className="text-lg font-semibold text-[#E6EDF3] mt-0.5">
          {state.planetName}
        </h2>
        <div className="font-mono-tabular text-xs text-[#8B98A8] mt-1">
          {state.width}×{state.height} гексов · Зерно {cfg.seed}
        </div>
      </div>

      <div className="space-y-3">
        <label className="block text-xs space-y-1">
          <span className="text-[#8B98A8]">Размер планеты</span>
          <select
            value={cfg.size}
            onChange={(e) => update('size', Number(e.target.value) as 0 | 1 | 2)}
            className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs text-[#E6EDF3]"
          >
            {MAP_SIZE_LABELS.map((label, i) => (
              <option key={i} value={i}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs space-y-1">
          <span className="text-[#8B98A8]">Водные массивы</span>
          <select
            value={cfg.water}
            onChange={(e) => update('water', Number(e.target.value) as 0 | 1 | 2)}
            className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs text-[#E6EDF3]"
          >
            {WATER_LABELS.map((label, i) => (
              <option key={i} value={i}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs space-y-1">
          <span className="text-[#8B98A8]">Климат и влажность</span>
          <select
            value={cfg.climate}
            onChange={(e) => update('climate', Number(e.target.value) as 0 | 1 | 2)}
            className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs text-[#E6EDF3]"
          >
            {CLIMATE_LABELS.map((label, i) => (
              <option key={i} value={i}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs space-y-1">
          <span className="text-[#8B98A8]">Горы, кратеры и хребты</span>
          <select
            value={cfg.ruggedness}
            onChange={(e) => update('ruggedness', Number(e.target.value) as 0 | 1 | 2)}
            className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs text-[#E6EDF3]"
          >
            {RUGGED_LABELS.map((label, i) => (
              <option key={i} value={i}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs space-y-1">
          <span className="text-[#8B98A8]">Фракции на планете</span>
          <select
            value={cfg.players}
            onChange={(e) => update('players', Number(e.target.value))}
            className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs text-[#E6EDF3]"
          >
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? '1 фракция (без ИИ)' : `${n} фракции`}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs space-y-1">
          <span className="text-[#8B98A8]">Сложность экономического ИИ</span>
          <select
            value={cfg.aiDifficulty ?? 'standard'}
            onChange={(e) =>
              update('aiDifficulty', e.target.value as NonNullable<PlanetConfig['aiDifficulty']>)
            }
            className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs text-[#E6EDF3]"
          >
            <option value="relaxed">Мягкий</option>
            <option value="standard">Стандартный</option>
            <option value="hard">Жёсткий</option>
          </select>
        </label>

        <div className="bg-[#141A21] border border-[#2A3441] rounded p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-[#8B98A8]">Население до падения</span>
            <span className="font-mono-tabular text-[11px] text-[#E6EDF3]">
              {isPopRandomized ? 'Скрыто' : formatPopulation(currentPreFallPop)}
            </span>
          </div>
          <input
            type={isPopRandomized ? 'text' : 'number'}
            min={PRE_FALL_POP_MIN}
            max={PRE_FALL_POP_MAX}
            step={50_000}
            disabled={isPopRandomized}
            value={isPopRandomized ? '???' : popInput}
            onChange={(e) => setPopInput(e.target.value)}
            onBlur={commitPopInput}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            className="w-full bg-[#182028] border border-[#2A3441] rounded px-3 py-1.5 text-xs font-mono-tabular text-[#E6EDF3] disabled:text-[#8B98A8] disabled:opacity-70"
          />
          <div className="text-[10.5px] font-mono-tabular text-[#64748B]">
            От 750 тыс. до 1 трлн
          </div>
          <label className="flex items-center gap-2 pt-0.5 cursor-pointer text-xs">
            <input
              type="checkbox"
              checked={isPopRandomized}
              onChange={(e) => update('randomizePreFallPopulation', e.target.checked)}
              className="accent-[#E08A3C]"
            />
            <span className="text-[#E6EDF3]">Рандомизировать</span>
          </label>
        </div>

        <label className="flex items-start gap-2.5 bg-[#141A21] border border-[#2A3441] rounded px-3 py-2.5 cursor-pointer hover:border-[#8B98A8] transition-colors">
          <input
            type="checkbox"
            checked={Boolean(cfg.debugLogEnabled)}
            onChange={(e) => update('debugLogEnabled', e.target.checked)}
            className="mt-0.5 accent-[#E08A3C]"
          />
          <span className="text-xs leading-snug">
            <span className="block text-[#E6EDF3] font-medium">Логирование</span>
            <span className="block text-[11px] text-[#8B98A8] mt-0.5">
              Аудит 3 кошельков, ресурсов и каждого нейтрального города (JSON/CSV)
            </span>
          </span>
        </label>

        <label className="flex items-start gap-2.5 bg-[#141A21] border border-[#2A3441] rounded px-3 py-2.5 cursor-pointer hover:border-[#8B98A8] transition-colors">
          <input
            type="checkbox"
            checked={Boolean(cfg.noEnemies)}
            onChange={(e) => update('noEnemies', e.target.checked)}
            className="mt-0.5 accent-[#E08A3C]"
          />
          <span className="text-xs leading-snug">
            <span className="block text-[#E6EDF3] font-medium">Без врагов</span>
            <span className="block text-[11px] text-[#8B98A8] mt-0.5">
              Не спавнит бандитов, рейдеров и отряды нейтральных городов
            </span>
          </span>
        </label>

        <label className="flex items-start gap-2.5 bg-[#141A21] border border-[#2A3441] rounded px-3 py-2.5 cursor-pointer hover:border-[#8B98A8] transition-colors">
          <input
            type="checkbox"
            checked={Boolean(cfg.noNeutrals)}
            onChange={(e) => update('noNeutrals', e.target.checked)}
            className="mt-0.5 accent-[#E08A3C]"
          />
          <span className="text-xs leading-snug">
            <span className="block text-[#E6EDF3] font-medium">Без нейтралов</span>
            <span className="block text-[11px] text-[#8B98A8] mt-0.5">
              Не создаёт нейтральные города на планете
            </span>
          </span>
        </label>
      </div>

      {/* Preview Deposit Summary */}
      <div className="bg-[#141A21] border border-[#2A3441] rounded p-3 space-y-1.5 text-xs">
        <div className="font-semibold text-[#E6EDF3]">Разведка ресурсов</div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono-tabular text-[11px] text-[#8B98A8]">
          <div>Железо (Fe): {depositCounts.iron ?? 0}</div>
          <div>Леса (Др): {depositCounts.forest ?? 0}</div>
          <div>Вода (H₂O): {depositCounts.water ?? 0}</div>
          <div>Уголь (C): {depositCounts.coal ?? 0}</div>
          <div>Нефть (CH): {depositCounts.oil ?? 0}</div>
          <div>Редкозем. (La): {depositCounts.rare ?? 0}</div>
          <div>Уран (U): {depositCounts.uranium ?? 0}</div>
          {!isPopRandomized && <div>Руины (РН): {depositCounts.ruins ?? 0}</div>}
          {!isPopRandomized && <div>Дороги (гран.): {Object.keys(state.roadEdges ?? {}).length}</div>}
          {!isPopRandomized && (
            <div>Нас. до падения: {formatPopulation(currentPreFallPop)}</div>
          )}
          <div>Реки (гран.): {state.riverEdges.length}</div>
          <div>Городов: {state.cities.length}</div>
          <div>Деревень: {state.villages.length}</div>
        </div>
      </div>

      <div className="space-y-2 pt-1">
        <button
          type="button"
          onClick={() => onDispatch({ type: 'START_GAME' })}
          className="w-full py-2.5 px-4 rounded bg-[#E08A3C] text-[#0F1419] font-semibold text-sm hover:bg-[#EB9B52] transition-colors flex items-center justify-center gap-2"
        >
          <Play className="w-4 h-4 fill-current" />
          <span>Начать колонизацию</span>
        </button>

        <button
          type="button"
          onClick={() => onDispatch({ type: 'RANDOMIZE_SEED' })}
          className="w-full py-2 px-4 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#8B98A8] text-xs text-[#E6EDF3] transition-colors flex items-center justify-center gap-2"
        >
          <Dices className="w-4 h-4" />
          <span>Новая планета</span>
        </button>

        {hasSavedGame && (
          <button
            type="button"
            onClick={onLoadSaved}
            className="w-full py-2 px-4 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#22C55E] text-xs text-[#E6EDF3] transition-colors"
          >
            Продолжить сохранённую партию
          </button>
        )}

        <label className="w-full py-2 px-4 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#8B98A8] text-xs text-[#8B98A8] transition-colors flex items-center justify-center gap-2 cursor-pointer">
          <Upload className="w-3.5 h-3.5" />
          <span>Импорт сейва (JSON)</span>
          <input
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              file.text().then(onImportJson);
              e.target.value = '';
            }}
          />
        </label>
      </div>
    </aside>
  );
};
