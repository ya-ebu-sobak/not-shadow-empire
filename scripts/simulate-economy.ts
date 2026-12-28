/**
 * Reproducible economy simulation / benchmark harness.
 *
 * Usage:
 *   npx tsx scripts/simulate-economy.ts --turns 120 --seed 123456 --out baseline.json
 *   npx tsx scripts/simulate-economy.ts --turns 120 --seed 123456 --out stage.json --compare baseline.json
 *
 * The simulation always starts from the same fixed PlanetConfig and runs only
 * END_TURN actions (no manual player commands), so every implementation stage
 * can be compared with the exact same metrics:
 *   - per-city market prices, public/private/total stocks, deficits
 *   - cumulative loss_call sums per city
 *   - asset counts/units and building counts per city
 *   - global and per-subject money conservation drift
 */

import { readFileSync, writeFileSync } from 'node:fs';
import {
  getCityMarketPriceCents,
  PHYSICAL_RESOURCE_KEYS,
} from '../src/game/constants';
import {
  sumAllMoneyCents,
  sumCityMoneyCents,
} from '../src/game/money';
import {
  createSetupState,
  gameReducer,
  startGameState,
} from '../src/game/reducer';
import type {
  City,
  DebugTurnLogEntry,
  GameState,
  PhysicalResourceKey,
  PlanetConfig,
} from '../src/game/types';
import { getWarehouseTotal } from '../src/game/warehouse';

interface SimulationOptions {
  turns: number;
  seed: number;
  label: string;
  outPath?: string;
  comparePath?: string;
  compareOutPath?: string;
  noEnemies: boolean;
  noNeutrals: boolean;
}

type ResourceNumbers = Partial<Record<PhysicalResourceKey, number>>;

interface CityReport {
  id: string;
  name: string;
  owner: number;
  isCapital: boolean;
  pop: number;
  pricesCents: ResourceNumbers;
  stocks: {
    public: ResourceNumbers;
    private: ResourceNumbers;
    total: ResourceNumbers;
  };
  deficits: ResourceNumbers;
  cumulativeDeficits: ResourceNumbers;
  lossCallCents: number;
  assetCount: number;
  assetUnits: number;
  assetsBySector: Record<string, { count: number; units: number }>;
  cityBuildings: Record<string, number>;
  cityBuildingCount: number;
  regionHexBuildingCount: number;
  money: {
    cityMoneyCents: number;
    auditDriftCents: number;
    factionAuditDriftCents: number;
  };
}

interface SimulationReport {
  version: 1;
  label: string;
  config: PlanetConfig;
  turns: number;
  finalTurn: number;
  finalFaction: number;
  worldMoneyCents: number;
  moneyDrift: {
    internalBalanceDriftCents: number;
    maxAbsEntryDriftCents: number;
    lastMoneyDriftSampleCents: number;
    lastMoneyDriftAbsSumCents: number;
    moneyAnomalies: number;
    totalAnomalies: number;
  };
  totals: {
    population: number;
    cityCount: number;
    assetCount: number;
    assetUnits: number;
    lossCallCents: number;
    cityBuildingCount: number;
    regionHexBuildingCount: number;
    recyclerCount: number;
    recyclerUnits: number;
  };
  perTurn: Array<{
    turn: number;
    worldMoneyCents: number;
    lastMoneyDriftCents: number;
    assets: number;
    population: number;
    totalDeficit: number;
  }>;
  cities: CityReport[];
}

function parseArgs(argv: string[]): SimulationOptions {
  const getValue = (flag: string): string | undefined => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const turns = Number(getValue('--turns') ?? 120);
  const seed = Number(getValue('--seed') ?? 123456);
  if (!Number.isInteger(turns) || turns < 1 || turns > 500) {
    throw new Error(`--turns must be an integer in 1..500, got ${turns}`);
  }
  if (!Number.isInteger(seed)) {
    throw new Error(`--seed must be an integer, got ${getValue('--seed')}`);
  }
  return {
    turns,
    seed,
    label: getValue('--label') ?? `seed-${seed}-turns-${turns}`,
    outPath: getValue('--out'),
    comparePath: getValue('--compare'),
    compareOutPath: getValue('--compare-out'),
    noEnemies: !argv.includes('--enemies'),
    noNeutrals: argv.includes('--no-neutrals'),
  };
}

function cloneConfig(config: PlanetConfig): PlanetConfig {
  return { ...config };
}

function mapResources(fn: (rk: PhysicalResourceKey) => number): ResourceNumbers {
  const out: ResourceNumbers = {};
  for (const rk of PHYSICAL_RESOURCE_KEYS) out[rk] = fn(rk);
  return out;
}

function round(value: number, digits = 4): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function normalizeNumberMap(input: Partial<Record<PhysicalResourceKey, number>> | undefined): ResourceNumbers {
  const out: ResourceNumbers = {};
  for (const rk of PHYSICAL_RESOURCE_KEYS) out[rk] = round(input?.[rk] ?? 0, 4);
  return out;
}

function sumResourceMap(input: Partial<Record<PhysicalResourceKey, number>> | undefined): number {
  return PHYSICAL_RESOURCE_KEYS.reduce((sum, rk) => sum + (input?.[rk] ?? 0), 0);
}

function snapshotCity(
  state: GameState,
  city: City
): Omit<CityReport, 'auditDriftCents' | 'factionAuditDriftCents'> {
  const cityAssets = (state.assets ?? []).filter((a) => a.cityId === city.id && a.units > 0);
  const assetsBySector: Record<string, { count: number; units: number }> = {};
  for (const asset of cityAssets) {
    const entry = assetsBySector[asset.sector] ?? { count: 0, units: 0 };
    entry.count += 1;
    entry.units += asset.units;
    assetsBySector[asset.sector] = entry;
  }
  const cityBuildings: Record<string, number> = {};
  let cityBuildingCount = 0;
  for (const [key, value] of Object.entries(city.buildings ?? {})) {
    const count = Math.max(0, Math.trunc(Number(value) || 0));
    if (count > 0) {
      cityBuildings[key] = count;
      cityBuildingCount += count;
    }
  }
  let regionHexBuildingCount = 0;
  for (const tile of state.tiles) {
    if (tile.regionCityId === city.id || (tile.x === city.x && tile.y === city.y)) {
      regionHexBuildingCount += tile.buildings.length;
    }
  }
  return {
    id: city.id,
    name: city.name,
    owner: city.owner,
    isCapital: Boolean(city.isCapital),
    pop: Math.round(city.pop),
    pricesCents: mapResources((rk) => getCityMarketPriceCents(city, rk)),
    stocks: {
      public: mapResources((rk) => round(getWarehouseTotal(city, rk, 'state'), 4)),
      private: mapResources((rk) => round(getWarehouseTotal(city, rk, 'privateTotal'), 4)),
      total: mapResources((rk) => round(getWarehouseTotal(city, rk, 'total'), 4)),
    },
    deficits: normalizeNumberMap(city.logisticsStats?.deficits),
    cumulativeDeficits: normalizeNumberMap(undefined),
    lossCallCents: 0,
    assetCount: cityAssets.length,
    assetUnits: cityAssets.reduce((sum, a) => sum + a.units, 0),
    assetsBySector,
    cityBuildings,
    cityBuildingCount,
    regionHexBuildingCount,
    money: {
      cityMoneyCents: sumCityMoneyCents(state, city.id),
      auditDriftCents: 0,
      factionAuditDriftCents: 0,
    },
  };
}

function addDeficit(target: ResourceNumbers, deficits: Partial<Record<PhysicalResourceKey, number>> | undefined): void {
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    target[rk] = round((target[rk] ?? 0) + (deficits?.[rk] ?? 0), 4);
  }
}

function parseAssetIdFromLossCallReason(reason: string): string | null {
  if (!reason.startsWith('loss_call:')) return null;
  const parts = reason.split(':');
  return parts.length >= 2 ? parts[1] : null;
}

/** Run the fixed-start END_TURN simulation and collect comparable metrics. */
export function runEconomySimulation(opts: SimulationOptions): SimulationReport {
  const config: PlanetConfig = {
    seed: opts.seed,
    size: 1,
    water: 1,
    climate: 1,
    ruggedness: 1,
    players: 2,
    debugLogEnabled: true,
    noEnemies: opts.noEnemies,
    noNeutrals: opts.noNeutrals,
  };
  let state = createSetupState(config);
  state.config = cloneConfig(config);
  state = startGameState(state);

  const cumulativeLossCallByCity = new Map<string, number>();
  const cumulativeDeficitByCity = new Map<string, ResourceNumbers>();
  const directAuditDriftByCity = new Map<string, number>();
  const factionAuditDriftByOwner = new Map<number, number>();
  const assetCityMap = new Map<string, string>();
  const rememberAssets = () => {
    for (const asset of state.assets ?? []) {
      if (asset?.id && asset?.cityId) assetCityMap.set(asset.id, asset.cityId);
    }
  };
  rememberAssets();

  let internalBalanceDriftCents = 0;
  let maxAbsEntryDriftCents = 0;
  let moneyAnomalies = 0;
  let totalAnomalies = 0;
  let totalLossCallCents = 0;

  const processEntries = (entries: DebugTurnLogEntry[]) => {
    for (const entry of entries) {
      if (entry.kind === 'neutral_city' && entry.cityId) {
        internalBalanceDriftCents += Math.round(entry.internalBalanceDrift * 100);
        directAuditDriftByCity.set(
          entry.cityId,
          (directAuditDriftByCity.get(entry.cityId) ?? 0) + Math.round(entry.internalBalanceDrift * 100)
        );
      } else if (entry.kind === 'faction') {
        internalBalanceDriftCents += Math.round(entry.internalBalanceDrift * 100);
        factionAuditDriftByOwner.set(
          entry.faction,
          (factionAuditDriftByOwner.get(entry.faction) ?? 0) + Math.round(entry.internalBalanceDrift * 100)
        );
      }
      maxAbsEntryDriftCents = Math.max(
        maxAbsEntryDriftCents,
        Math.abs(Math.round(entry.internalBalanceDrift * 100))
      );
      totalAnomalies += entry.anomalies.length;
      moneyAnomalies += entry.anomalies.filter((a) => a.category === 'money').length;

      for (const event of entry.fundingEvents ?? []) {
        const assetId = parseAssetIdFromLossCallReason(event.reason);
        if (!assetId) continue;
        const cents = Math.round(event.amount * 100);
        if (cents === 0) continue;
        const cityId =
          assetCityMap.get(assetId) ??
          entry.cityId ??
          (entry.kind === 'faction'
            ? state.cities.find((c) => c.owner === entry.faction)?.id
            : undefined);
        if (!cityId) continue;
        cumulativeLossCallByCity.set(cityId, (cumulativeLossCallByCity.get(cityId) ?? 0) + cents);
        totalLossCallCents += cents;
      }
    }
  };

  let lastMoneyDriftSampleCents = 0;
  let lastMoneyDriftAbsSumCents = 0;
  const perTurn: SimulationReport['perTurn'] = [];
  let completedTurns = 0;

  for (let i = 0; i < opts.turns; i++) {
    state = gameReducer(state, { type: 'END_TURN' });
    rememberAssets();

    const entries = state.debugLog?.turnEntries ?? [];
    processEntries(entries);
    if (entries.length > 0) {
      state = gameReducer(state, { type: 'CLEAR_DEBUG_LOG' });
    }

    lastMoneyDriftSampleCents = Math.trunc(state.lastMoneyDriftCents ?? 0);
    lastMoneyDriftAbsSumCents += Math.abs(lastMoneyDriftSampleCents);

    for (const city of state.cities) {
      const acc = cumulativeDeficitByCity.get(city.id) ?? mapResources(() => 0);
      addDeficit(acc, city.logisticsStats?.deficits);
      cumulativeDeficitByCity.set(city.id, acc);
    }
    completedTurns = i + 1;

    const totalDeficit = state.cities.reduce(
      (sum, city) => sum + sumResourceMap(city.logisticsStats?.deficits),
      0
    );
    perTurn.push({
      turn: completedTurns,
      worldMoneyCents: sumAllMoneyCents(state),
      lastMoneyDriftCents: lastMoneyDriftSampleCents,
      assets: (state.assets ?? []).filter((a) => a.units > 0).length,
      population: Math.round(state.cities.reduce((sum, c) => sum + c.pop, 0)),
      totalDeficit: round(totalDeficit, 4),
    });
  }

  const cities: CityReport[] = state.cities.map((city) => {
    const snapshot = snapshotCity(state, city);
    return {
      ...snapshot,
      cumulativeDeficits: normalizeNumberMap(cumulativeDeficitByCity.get(city.id)),
      lossCallCents: cumulativeLossCallByCity.get(city.id) ?? 0,
      money: {
        ...snapshot.money,
        auditDriftCents: directAuditDriftByCity.get(city.id) ?? 0,
        factionAuditDriftCents:
          city.owner >= 0 ? factionAuditDriftByOwner.get(city.owner) ?? 0 : 0,
      },
    };
  });

  const assets = (state.assets ?? []).filter((a) => a.units > 0);
  const recyclers = assets.filter((a) => a.sector === 'recycler');
  const report: SimulationReport = {
    version: 1,
    label: opts.label,
    config: cloneConfig(state.config),
    turns: completedTurns,
    finalTurn: state.turn,
    finalFaction: state.currentFaction,
    worldMoneyCents: sumAllMoneyCents(state),
    moneyDrift: {
      internalBalanceDriftCents,
      maxAbsEntryDriftCents,
      lastMoneyDriftSampleCents,
      lastMoneyDriftAbsSumCents,
      moneyAnomalies,
      totalAnomalies,
    },
    totals: {
      population: Math.round(state.cities.reduce((sum, c) => sum + c.pop, 0)),
      cityCount: state.cities.length,
      assetCount: assets.length,
      assetUnits: assets.reduce((sum, a) => sum + a.units, 0),
      lossCallCents: totalLossCallCents,
      cityBuildingCount: cities.reduce((sum, c) => sum + c.cityBuildingCount, 0),
      regionHexBuildingCount: cities.reduce((sum, c) => sum + c.regionHexBuildingCount, 0),
      recyclerCount: recyclers.length,
      recyclerUnits: recyclers.reduce((sum, a) => sum + a.units, 0),
    },
    perTurn,
    cities: cities.sort((a, b) => a.id.localeCompare(b.id)),
  };
  return report;
}

interface NumericDiff {
  path: string;
  before: number;
  after: number;
  delta: number;
}

function collectNumericDiffs(
  before: unknown,
  after: unknown,
  path: string,
  out: NumericDiff[],
  options?: { skipKeys?: Set<string>; digits?: number }
): void {
  if (typeof before === 'number' && typeof after === 'number') {
    const delta = round(after - before, options?.digits ?? 4);
    if (Math.abs(delta) > 1e-9) {
      out.push({ path, before: round(before, 4), after: round(after, 4), delta });
    }
    return;
  }
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return;
  const beforeObj = before as Record<string, unknown>;
  const afterObj = after as Record<string, unknown>;
  const keys = new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)]);
  for (const key of [...keys].sort()) {
    if (options?.skipKeys?.has(key)) continue;
    if (key === 'perTurn' || key === 'label') continue;
    collectNumericDiffs(beforeObj[key], afterObj[key], path ? `${path}.${key}` : key, out, options);
  }
}

export function compareSimulationReports(
  baseline: SimulationReport,
  current: SimulationReport
): {
  baselineLabel: string;
  currentLabel: string;
  baselineTurns: number;
  currentTurns: number;
  diffs: NumericDiff[];
} {
  const diffs: NumericDiff[] = [];
  collectNumericDiffs(
    {
      worldMoneyCents: baseline.worldMoneyCents,
      moneyDrift: baseline.moneyDrift,
      totals: baseline.totals,
      cities: baseline.cities,
    },
    {
      worldMoneyCents: current.worldMoneyCents,
      moneyDrift: current.moneyDrift,
      totals: current.totals,
      cities: current.cities,
    },
    '',
    diffs,
    { skipKeys: new Set(['id', 'name']) }
  );
  return {
    baselineLabel: baseline.label,
    currentLabel: current.label,
    baselineTurns: baseline.turns,
    currentTurns: current.turns,
    diffs,
  };
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  const started = Date.now();
  const report = runEconomySimulation(opts);
  const elapsedMs = Date.now() - started;
  const output = {
    ...report,
    meta: {
      elapsedMs,
      generatedBy: 'scripts/simulate-economy.ts',
    },
  };
  if (opts.outPath) {
    writeFileSync(opts.outPath, JSON.stringify(output, null, 2), 'utf8');
  }
  let comparison: ReturnType<typeof compareSimulationReports> | null = null;
  if (opts.comparePath) {
    const baseline = JSON.parse(readFileSync(opts.comparePath, 'utf8')) as SimulationReport;
    comparison = compareSimulationReports(baseline, report);
    if (opts.compareOutPath) {
      writeFileSync(opts.compareOutPath, JSON.stringify(comparison, null, 2), 'utf8');
    }
  }

  const summary = {
    label: report.label,
    turns: report.turns,
    seed: report.config.seed,
    elapsedMs,
    worldMoneyCents: report.worldMoneyCents,
    internalBalanceDriftCents: report.moneyDrift.internalBalanceDriftCents,
    maxAbsEntryDriftCents: report.moneyDrift.maxAbsEntryDriftCents,
    totalAnomalies: report.moneyDrift.totalAnomalies,
    moneyAnomalies: report.moneyDrift.moneyAnomalies,
    totals: report.totals,
    cities: report.cities.map((c) => ({
      id: c.id,
      name: c.name,
      owner: c.owner,
      pop: c.pop,
      lossCallCents: c.lossCallCents,
      assetCount: c.assetCount,
      assetUnits: c.assetUnits,
      cityBuildingCount: c.cityBuildingCount,
      regionHexBuildingCount: c.regionHexBuildingCount,
      totalStock: round(sumResourceMap(c.stocks.total), 2),
      totalDeficit: round(sumResourceMap(c.deficits), 2),
      cumulativeDeficit: round(sumResourceMap(c.cumulativeDeficits), 2),
      auditDriftCents: c.money.auditDriftCents,
      factionAuditDriftCents: c.money.factionAuditDriftCents,
    })),
    comparison: comparison
      ? {
          baselineLabel: comparison.baselineLabel,
          currentLabel: comparison.currentLabel,
          diffCount: comparison.diffs.length,
        }
      : null,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (opts.outPath) {
    console.error(
      `Saved report to ${opts.outPath} (${elapsedMs} ms, ${comparison?.diffs.length ?? 0} diffs vs baseline)`
    );
  }
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() ?? '');
if (isMain) main();
