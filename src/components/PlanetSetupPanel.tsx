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
import {
  ATMOSPHERES,
  MAX_AXIAL_TILT,
  MAX_GRAVITY,
  MAX_SOLAR_OUTPUT,
  MIN_GRAVITY,
  MIN_SOLAR_OUTPUT,
  PLANET_AGES,
  PLANET_CLASSES,
  PLANET_CLASS_PRESETS,
  WATER_QUALITIES,
} from '../game/planet/passport';
import type {
  Atmosphere,
  GameAction,
  GameState,
  LiquidKind,
  PlanetAge,
  PlanetClass,
  PlanetConfig,
  WaterQuality,
} from '../game/types';
import {
  COVER_NAMES,
  TERRAIN_NAMES,
  isForestTile,
} from '../game/terrainModel';

function formatPopulation(n: number): string {
  if (n >= 1_000_000_000_000) return `${(n / 1_000_000_000_000).toFixed(2)} трлн`;
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)} млрд`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} млн`;
  return `${Math.round(n / 1_000)} тыс.`;
}

const AGE_LABELS: Record<PlanetAge, string> = {
  young: 'Молодая',
  mature: 'Зрелая',
  ancient: 'Древняя',
  primordial: 'Первородная',
};

const ATMOSPHERE_LABELS: Record<Atmosphere, string> = {
  breathable: 'Дыхательная',
  thin: 'Разреженная',
  toxic: 'Токсичная',
  none: 'Вакуум',
};

const WATER_QUALITY_LABELS: Record<WaterQuality, string> = {
  fresh: 'Пресная',
  brackish: 'Солоноватая',
  toxic: 'Токсичная',
};

const LIQUID_LABELS: Record<LiquidKind, string> = {
  water: 'Вода',
  lava: 'Лава',
  acid: 'Кислота',
};

interface OptionalNumberInputProps {
  label: string;
  value: number | undefined;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  suffix?: string;
  onCommit: (value: number | undefined) => void;
}

const OptionalNumberInput: React.FC<OptionalNumberInputProps> = ({
  label,
  value,
  min,
  max,
  step,
  decimals = 2,
  suffix,
  onCommit,
}) => {
  const [draft, setDraft] = React.useState(value === undefined ? '' : String(value));
  React.useEffect(() => {
    setDraft(value === undefined ? '' : String(value));
  }, [value]);

  const commit = () => {
    const cleaned = draft.trim().replace(',', '.');
    if (cleaned === '') {
      setDraft('');
      onCommit(undefined);
      return;
    }
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed)) {
      setDraft(value === undefined ? '' : String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, parsed));
    setDraft(String(clamped));
    onCommit(clamped);
  };

  return (
    <label className="block text-xs space-y-1">
      <span className="text-[#8B98A8]">
        {label}
        {suffix ? ` (${suffix})` : ''}
      </span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={draft}
        placeholder="Авто"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs font-mono-tabular text-[#E6EDF3] placeholder:text-[#64748B]"
      />
      {value !== undefined && (
        <span className="block text-[10px] font-mono-tabular text-[#64748B]">
          {value.toFixed(decimals)}
          {suffix ?? ''}
        </span>
      )}
    </label>
  );
};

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
  const [advancedOpen, setAdvancedOpen] = React.useState(false);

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
    if (isForestTile(t)) acc.forest = (acc.forest ?? 0) + 1;
    if (t.ruins) acc.ruins = (acc.ruins ?? 0) + 1;
    return acc;
  }, {});

  const planet = state.planet;
  const report = state.planetReport;
  const presetLabel = PLANET_CLASS_PRESETS[planet.planetClass]?.label ?? planet.planetClass;
  const topShares = (report?.typeShares ?? []).slice(0, 8);
  const clampedFields = report?.clampedFields ?? [];

  return (
    <aside className="w-80 lg:w-[360px] shrink-0 bg-[#182028] border-l border-[#2A3441] flex flex-col h-full overflow-y-auto p-4 space-y-5">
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
          <span className="text-[#8B98A8]">Класс планеты</span>
          <select
            value={cfg.planetClass}
            onChange={(e) => update('planetClass', e.target.value as PlanetClass)}
            className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs text-[#E6EDF3]"
          >
            {PLANET_CLASSES.map((id) => (
              <option key={id} value={id}>
                {PLANET_CLASS_PRESETS[id].label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs space-y-1">
          <span className="text-[#8B98A8]">Возраст планеты</span>
          <select
            value={cfg.planetAge ?? ''}
            onChange={(e) =>
              update('planetAge', (e.target.value || undefined) as PlanetAge | undefined)
            }
            className="w-full bg-[#141A21] border border-[#2A3441] rounded px-3 py-2 text-xs text-[#E6EDF3]"
          >
            <option value="">Авто (из класса и seed)</option>
            {PLANET_AGES.map((age) => (
              <option key={age} value={age}>
                {AGE_LABELS[age]}
              </option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-2">
          <OptionalNumberInput
            label="Гравитация"
            value={cfg.gravity ?? planet.gravity}
            min={MIN_GRAVITY}
            max={MAX_GRAVITY}
            step={0.05}
            suffix="g"
            onCommit={(v) => update('gravity', v)}
          />
          <OptionalNumberInput
            label="Излучение солнца"
            value={cfg.solarOutput ?? planet.solarOutput}
            min={MIN_SOLAR_OUTPUT}
            max={MAX_SOLAR_OUTPUT}
            step={0.05}
            decimals={3}
            onCommit={(v) => update('solarOutput', v)}
          />
        </div>

        <OptionalNumberInput
          label="Наклон оси"
          value={cfg.axialTilt ?? planet.axialTilt}
          min={0}
          max={MAX_AXIAL_TILT}
          step={1}
          decimals={1}
          suffix="°"
          onCommit={(v) => update('axialTilt', v)}
        />

        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          className="w-full text-left text-[11px] text-[#8B98A8] hover:text-[#E6EDF3] flex items-center justify-between px-1"
        >
          <span>Точные параметры атмосферы и климата</span>
          <span>{advancedOpen ? '−' : '+'}</span>
        </button>

        {advancedOpen && (
          <div className="space-y-3 bg-[#141A21] border border-[#2A3441] rounded p-3">
            <label className="block text-xs space-y-1">
              <span className="text-[#8B98A8]">Атмосфера</span>
              <select
                value={cfg.atmosphere ?? ''}
                onChange={(e) =>
                  update('atmosphere', (e.target.value || undefined) as Atmosphere | undefined)
                }
                className="w-full bg-[#182028] border border-[#2A3441] rounded px-2 py-1.5 text-xs text-[#E6EDF3]"
              >
                <option value="">Авто (из класса и seed)</option>
                {ATMOSPHERES.map((a) => (
                  <option key={a} value={a}>
                    {ATMOSPHERE_LABELS[a]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs space-y-1">
              <span className="text-[#8B98A8]">Качество воды</span>
              <select
                value={cfg.waterQuality ?? ''}
                onChange={(e) =>
                  update(
                    'waterQuality',
                    (e.target.value || undefined) as WaterQuality | undefined
                  )
                }
                className="w-full bg-[#182028] border border-[#2A3441] rounded px-2 py-1.5 text-xs text-[#E6EDF3]"
              >
                <option value="">Авто (из класса и seed)</option>
                {WATER_QUALITIES.map((q) => (
                  <option key={q} value={q}>
                    {WATER_QUALITY_LABELS[q]}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <OptionalNumberInput
                label="Радиация"
                value={cfg.rhl}
                min={0}
                max={1}
                step={0.05}
                decimals={3}
                onCommit={(v) => update('rhl', v)}
              />
              <OptionalNumberInput
                label="Био-угроза"
                value={cfg.bhl}
                min={0}
                max={1}
                step={0.05}
                decimals={3}
                onCommit={(v) => update('bhl', v)}
              />
              <OptionalNumberInput
                label="Влажность"
                value={cfg.moisture}
                min={0}
                max={1}
                step={0.05}
                onCommit={(v) => update('moisture', v)}
              />
              <OptionalNumberInput
                label="Осадки"
                value={cfg.precipitation}
                min={0}
                max={1}
                step={0.05}
                onCommit={(v) => update('precipitation', v)}
              />
              <OptionalNumberInput
                label="Сезонов"
                value={cfg.seasons}
                min={1}
                max={4}
                step={1}
                decimals={0}
                onCommit={(v) => update('seasons', v)}
              />
            </div>
          </div>
        )}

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

        <div className="text-[11px] text-[#64748B] px-1">Переопределения поверх класса</div>

        <label className="block text-xs space-y-1">
          <span className="text-[#8B98A8]">Водные массивы</span>
          <select
            value={cfg.water ?? 1}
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
            value={cfg.climate ?? 1}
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
            value={cfg.ruggedness ?? 1}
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

      {/* Planetary passport & generation report */}
      <div className="bg-[#141A21] border border-[#2A3441] rounded p-3 space-y-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-[#E6EDF3]">Паспорт планеты</span>
          <span className="text-[10px] text-[#8B98A8]">{presetLabel}</span>
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono-tabular text-[10.5px] text-[#8B98A8]">
          <div>Класс: {presetLabel}</div>
          <div>Возраст: {AGE_LABELS[planet.planetAge]}</div>
          <div>Гравитация: {planet.gravity.toFixed(2)} g</div>
          <div>Излучение солнца: {planet.solarOutput.toFixed(2)}</div>
          <div>Наклон оси: {planet.axialTilt.toFixed(1)}°</div>
          <div>Атмосфера: {ATMOSPHERE_LABELS[planet.atmosphere]}</div>
          <div>Сезонов: {planet.seasons}</div>
          <div>Темп.: {planet.seasonTemperatures.map((t) => `${Math.round(t)}°`).join(' / ')}</div>
          <div>Влажность: {Math.round(planet.moisture * 100)}%</div>
          <div>Осадки: {Math.round(planet.precipitation * 100)}%</div>
          <div>Вода: {WATER_QUALITY_LABELS[planet.waterQuality]}</div>
          <div>Жидкость: {LIQUID_LABELS[planet.liquidKind]}</div>
          <div>Радиация: {planet.rhl.toFixed(2)}</div>
          <div>Био-угроза: {planet.bhl.toFixed(2)}</div>
          <div>Риск среды: ×{planet.hazardExposure.toFixed(2)}</div>
          <div>СЭС: ×{planet.solarEfficiency.toFixed(2)}</div>
        </div>

        {clampedFields.length > 0 && (
          <div className="space-y-1 border-t border-[#2A3441] pt-2">
            <div className="text-[10.5px] font-semibold text-[#F59E0B]">
              Скорректировано физикой ({clampedFields.length})
            </div>
            <ul className="space-y-0.5 text-[10px] text-[#B8A27A]">
              {clampedFields.map((entry, i) => (
                <li key={`${entry.field}-${i}`}>
                  {entry.field}: {String(entry.from)} → {String(entry.to)} — {entry.reason}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="space-y-1 border-t border-[#2A3441] pt-2">
          <div className="text-[10.5px] font-semibold text-[#E6EDF3]">Доли поверхности</div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 font-mono-tabular text-[10px] text-[#8B98A8]">
            {topShares.map((share) => (
              <div key={`${share.terrain}-${share.cover}`}>
                {TERRAIN_NAMES[share.terrain]}
                {share.cover !== 'none' ? ` · ${COVER_NAMES[share.cover]}` : ''}:{' '}
                {Math.round(share.share * 100)}%
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-1 border-t border-[#2A3441] pt-2 font-mono-tabular text-[10px] text-[#8B98A8]">
          <div>
            Реки: {report?.riverStats.count ?? 0} сист. / {report?.riverStats.totalEdges ?? 0} гр.
            {' · '}замёрзших {report?.riverStats.frozenEdges ?? 0}
          </div>
          <div>
            Озёра: {report?.riverStats.lakes ?? 0} · сухие русла: {report?.riverStats.dryChannels ?? 0}
          </div>
          <div>
            Проверка старта:{' '}
            {(report?.startChecks ?? [])
              .map((c) => `[${c.x},${c.y}] ${c.ok ? 'OK' : 'нет'}`)
              .join(' · ') || '—'}
          </div>
          {(report?.startChecks ?? []).some((c) => !c.ok) && (
            <div className="text-[#F59E0B]">
              {(report?.startChecks ?? [])
                .filter((c) => !c.ok && c.reason)
                .map((c) => c.reason)
                .join('; ')}
            </div>
          )}
          {(report?.rerolledSeeds.length ?? 0) > 0 && (
            <div className="text-[#F59E0B]">
              Перегенерировано seed: {report.rerolledSeeds.length}
            </div>
          )}
          {(report?.unreachableSpawns.length ?? 0) > 0 && (
            <div className="text-[#EF4444]">
              Недостижимые точки: {report.unreachableSpawns.length}
            </div>
          )}
          {(report?.invalidTiles.length ?? 0) > 0 && (
            <div className="text-[#EF4444]">
              Ошибок валидации гексов: {report.invalidTiles.length}
            </div>
          )}
        </div>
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
