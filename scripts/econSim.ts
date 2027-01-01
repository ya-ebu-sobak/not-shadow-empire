import fs from 'node:fs';
import path from 'node:path';
import {
  PHYSICAL_RESOURCE_KEYS,
  SERVICE_KEYS,
  getCityMarketPriceCents,
  getCityServicePriceCents,
} from '../src/game/constants.ts';
import { createSetupState, gameReducer, startGameState } from '../src/game/reducer.ts';
import { getRuinsRemaining, summarizeCityPendingConstructions } from '../src/game/propertyEconomy.ts';
import { getWarehouseTotal } from '../src/game/warehouse.ts';
import { sumAllMoneyCents } from '../src/game/money.ts';
import type {
  CityPendingConstructionsSummary,
  GameState,
  MoneyTransferRecord,
  PhysicalResourceKey,
  PlanetConfig,
  ServiceKey,
} from '../src/game/types.ts';

interface CityCheckpoint {
  cityId: string;
  name: string;
  owner: number;
  pop: number;
  pricesCents: Record<PhysicalResourceKey, number>;
  servicePricesCents: Record<ServiceKey, number>;
  stocksTotal: Record<PhysicalResourceKey, number>;
  stocksState: Record<PhysicalResourceKey, number>;
  stocksPrivate: Record<PhysicalResourceKey, number>;
  deficits: Partial<Record<PhysicalResourceKey, number>>;
  lossCallCentsTurn: number;
  lossCallCentsCum: number;
  assetsCount: number;
  assetsTotalUnits: number;
  assetsBySector: Record<string, number>;
  buildingsCount: number;
  cityBuildingsCount: number;
  hexBuildingsCount: number;
  ruinsRemaining: number;
  pendingConstructions: CityPendingConstructionsSummary;
}

interface TurnCheckpoint {
  turn: number;
  globalMoneyCents: number;
  turnDriftCents: number;
  cumDriftCents: number;
  lossCallCentsTurn: number;
  lossCallCentsCum: number;
  totalAssets: number;
  totalAssetUnits: number;
  totalBuildings: number;
  cities: Record<string, CityCheckpoint>;
}

interface SimReport {
  label: string;
  config: PlanetConfig;
  turns: number;
  generatedAt: string;
  initialMoneyCents: number;
  finalMoneyCents: number;
  cumDriftCents: number;
  maxAbsTurnDriftCents: number;
  totalSalvagedCreditsCents: number;
  cumLossCallCents: number;
  cumLossCallByCity: Record<string, number>;
  cumLossCallBySector: Record<string, number>;
  deficitTurnsByCity: Record<string, Record<string, number>>;
  deficitSumByCity: Record<string, Record<string, number>>;
  finalTurn: number;
  checkpoints: TurnCheckpoint[];
}

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const arg of argv) {
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq < 0) out[arg.slice(2)] = 'true';
    else out[arg.slice(2, eq)] = arg.slice(eq + 1);
  }
  return out;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function formatCr(cents: number): string {
  return `${(cents / 100).toFixed(2)} Cr`;
}

function buildCityRegionRuins(state: GameState): Map<string, number> {
  const map = new Map<string, number>();
  for (const t of state.tiles) {
    if (!t.ruins || !t.regionCityId) continue;
    const rem = getRuinsRemaining(t);
    if (rem > 0) map.set(t.regionCityId, (map.get(t.regionCityId) ?? 0) + rem);
  }
  return map;
}

function buildCityHexBuildingsCount(state: GameState): Map<string, number> {
  const map = new Map<string, number>();
  for (const t of state.tiles) {
    if (!t.regionCityId || !t.buildings?.length) continue;
    map.set(t.regionCityId, (map.get(t.regionCityId) ?? 0) + t.buildings.length);
  }
  return map;
}

function sumCityBuildings(city: GameState['cities'][number]): number {
  let total = 0;
  for (const v of Object.values(city.buildings ?? {})) {
    total += Number(v) || 0;
  }
  return total;
}

function computeLossCallFromLedger(
  entries: MoneyTransferRecord[],
  assetMeta: Map<string, { cityId: string; sector: string }>
): { totalCents: number; byCity: Record<string, number>; bySector: Record<string, number> } {
  let totalCents = 0;
  const byCity: Record<string, number> = {};
  const bySector: Record<string, number> = {};
  for (const entry of entries) {
    if (!entry.reason.startsWith('loss_call:')) continue;
    const parts = entry.reason.split(':');
    const assetId = parts[1];
    const amt = Math.trunc(entry.amountCents ?? 0);
    if (amt <= 0) continue;
    totalCents += amt;
    const meta = assetMeta.get(assetId);
    const cityId = meta?.cityId ?? 'unknown';
    const sector = meta?.sector ?? 'unknown';
    byCity[cityId] = (byCity[cityId] ?? 0) + amt;
    bySector[sector] = (bySector[sector] ?? 0) + amt;
  }
  return { totalCents, byCity, bySector };
}

function captureCheckpoint(
  state: GameState,
  turnDriftCents: number,
  cumDriftCents: number,
  lossTurn: { totalCents: number; byCity: Record<string, number> },
  lossCumByCity: Record<string, number>,
  lossCumTotal: number
): TurnCheckpoint {
  const ruinsByCity = buildCityRegionRuins(state);
  const hexBuildingsByCity = buildCityHexBuildingsCount(state);
  const cities: Record<string, CityCheckpoint> = {};
  let totalAssets = 0;
  let totalAssetUnits = 0;
  let totalBuildings = 0;

  for (const city of state.cities) {
    const pricesCents = {} as Record<PhysicalResourceKey, number>;
    const stocksTotal = {} as Record<PhysicalResourceKey, number>;
    const stocksState = {} as Record<PhysicalResourceKey, number>;
    const stocksPrivate = {} as Record<PhysicalResourceKey, number>;
    const deficits: Partial<Record<PhysicalResourceKey, number>> = {};

    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      pricesCents[rk] = getCityMarketPriceCents(city, rk);
      const tot = round2(getWarehouseTotal(city, rk, 'total'));
      const st = round2(getWarehouseTotal(city, rk, 'state'));
      stocksTotal[rk] = tot;
      stocksState[rk] = st;
      stocksPrivate[rk] = round2(tot - st);

      const logiDef = city.logisticsStats?.deficits?.[rk] ?? 0;
      const ms = city.marketStats?.[rk];
      const flowDef = ms && ms.pressure === 'deficit' ? Math.max(0, (ms.localCons ?? 0) - (ms.localProd ?? 0)) : 0;
      const d = Math.max(logiDef, flowDef);
      if (d > 0.001) deficits[rk] = round2(d);
    }

    const servicePricesCents = {} as Record<ServiceKey, number>;
    for (const sk of SERVICE_KEYS) {
      servicePricesCents[sk] = getCityServicePriceCents(city, sk);
    }

    const cityAssets = state.assets.filter((a) => a.cityId === city.id && a.units > 0);
    const assetsBySector: Record<string, number> = {};
    let assetsUnits = 0;
    for (const a of cityAssets) {
      assetsUnits += a.units;
      assetsBySector[a.sector] = (assetsBySector[a.sector] ?? 0) + a.units;
    }

    const cityB = sumCityBuildings(city);
    const hexB = hexBuildingsByCity.get(city.id) ?? 0;

    totalAssets += cityAssets.length;
    totalAssetUnits += assetsUnits;
    totalBuildings += cityB + hexB;

    cities[city.id] = {
      cityId: city.id,
      name: city.name,
      owner: city.owner,
      pop: Math.round(city.pop),
      pricesCents,
      servicePricesCents,
      stocksTotal,
      stocksState,
      stocksPrivate,
      deficits,
      lossCallCentsTurn: lossTurn.byCity[city.id] ?? 0,
      lossCallCentsCum: lossCumByCity[city.id] ?? 0,
      assetsCount: cityAssets.length,
      assetsTotalUnits: assetsUnits,
      assetsBySector,
      buildingsCount: cityB + hexB,
      cityBuildingsCount: cityB,
      hexBuildingsCount: hexB,
      ruinsRemaining: round2(ruinsByCity.get(city.id) ?? 0),
      pendingConstructions: summarizeCityPendingConstructions(state, city.id),
    };
  }

  return {
    turn: state.turn,
    globalMoneyCents: sumAllMoneyCents(state),
    turnDriftCents,
    cumDriftCents,
    lossCallCentsTurn: lossTurn.totalCents,
    lossCallCentsCum: lossCumTotal,
    totalAssets,
    totalAssetUnits,
    totalBuildings,
    cities,
  };
}

function totalRuinsCreditsCents(state: GameState): number {
  let sum = 0;
  for (const t of state.tiles) {
    if (!t.ruins) continue;
    sum += Math.max(0, Math.trunc(t.ruins.creditsCents ?? Math.round((t.ruins.credits ?? 0) * 100)));
  }
  return sum;
}

function runSimulation(args: Record<string, string>): SimReport {
  const turns = Math.max(1, Number.parseInt(args.turns ?? '150', 10));
  const seed = Number.parseInt(args.seed ?? '42', 10);
  const size = Math.min(2, Math.max(0, Number.parseInt(args.size ?? '0', 10))) as 0 | 1 | 2;
  const players = Math.min(4, Math.max(1, Number.parseInt(args.players ?? '2', 10)));
  const checkpointEvery = Math.max(1, Number.parseInt(args.every ?? '25', 10));
  const label = args.label ?? `seed-${seed}-t${turns}`;

  const config: PlanetConfig = {
    seed,
    size,
    planetClass: 'terran',
    water: 1,
    climate: 1,
    ruggedness: 1,
    players,
    debugLogEnabled: false,
    noEnemies: players === 1,
    noNeutrals: false,
  };

  let state = startGameState(createSetupState(config));
  const initialMoneyCents = sumAllMoneyCents(state);
  const initialRuinsCreditsCents = totalRuinsCreditsCents(state);

  let cumDriftCents = 0;
  let maxAbsTurnDriftCents = 0;
  let cumLossCallCents = 0;
  const cumLossCallByCity: Record<string, number> = {};
  const cumLossCallBySector: Record<string, number> = {};
  const deficitTurnsByCity: Record<string, Record<string, number>> = {};
  const deficitSumByCity: Record<string, Record<string, number>> = {};
  const checkpoints: TurnCheckpoint[] = [];

  const assetMeta = new Map<string, { cityId: string; sector: string }>();
  const registerAssets = (s: GameState) => {
    for (const a of s.assets) {
      if (!assetMeta.has(a.id)) assetMeta.set(a.id, { cityId: a.cityId, sector: a.sector });
    }
  };
  registerAssets(state);

  const addLossTurn = (lt: { totalCents: number; byCity: Record<string, number>; bySector: Record<string, number> }) => {
    cumLossCallCents += lt.totalCents;
    for (const [cid, amt] of Object.entries(lt.byCity)) {
      cumLossCallByCity[cid] = (cumLossCallByCity[cid] ?? 0) + amt;
    }
    for (const [sec, amt] of Object.entries(lt.bySector)) {
      cumLossCallBySector[sec] = (cumLossCallBySector[sec] ?? 0) + amt;
    }
  };

  // Record Turn 1 initial snapshot
  checkpoints.push(
    captureCheckpoint(
      state,
      0,
      0,
      { totalCents: 0, byCity: {} },
      cumLossCallByCity,
      cumLossCallCents
    )
  );

  for (let i = 0; i < turns; i++) {
    if (state.winner !== null) break;
    const prevTurn = state.turn;
    const flushedEntries: MoneyTransferRecord[] = [];
    let flushedDriftCents = 0;
    let sawReset = false;
    const onBeforeReset = (ledger: MoneyTransferRecord[], driftCents: number) => {
      flushedEntries.push(...ledger);
      flushedDriftCents += driftCents;
      sawReset = true;
    };

    state = gameReducer(state, { type: 'END_TURN' }, false, onBeforeReset);
    // Safety if a single END_TURN didn't advance the world turn (e.g. non-AI second faction)
    let guard = 0;
    while (state.turn === prevTurn && state.winner === null && guard++ < 8) {
      state = gameReducer(state, { type: 'END_TURN' }, false, onBeforeReset);
    }
    registerAssets(state);

    const turnDrift = sawReset ? flushedDriftCents : (state.lastMoneyDriftCents ?? 0);
    cumDriftCents += turnDrift;
    maxAbsTurnDriftCents = Math.max(maxAbsTurnDriftCents, Math.abs(turnDrift));

    const lossTurn = computeLossCallFromLedger(
      sawReset ? flushedEntries : (state.lastTransferLedger ?? []),
      assetMeta
    );
    addLossTurn(lossTurn);

    for (const city of state.cities) {
      if (!deficitTurnsByCity[city.id]) deficitTurnsByCity[city.id] = {};
      if (!deficitSumByCity[city.id]) deficitSumByCity[city.id] = {};
      for (const rk of PHYSICAL_RESOURCE_KEYS) {
        const logiDef = city.logisticsStats?.deficits?.[rk] ?? 0;
        const ms = city.marketStats?.[rk];
        const flowDef =
          ms && ms.pressure === 'deficit'
            ? Math.max(0, (ms.localCons ?? 0) - (ms.localProd ?? 0))
            : 0;
        const d = Math.max(logiDef, flowDef);
        if (d > 0.001) {
          deficitTurnsByCity[city.id][rk] = (deficitTurnsByCity[city.id][rk] ?? 0) + 1;
          deficitSumByCity[city.id][rk] = round2((deficitSumByCity[city.id][rk] ?? 0) + d);
        }
      }
    }

    const isCheckpoint =
      state.turn % checkpointEvery === 0 || i === turns - 1 || state.winner !== null;
    if (isCheckpoint) {
      checkpoints.push(
        captureCheckpoint(
          state,
          turnDrift,
          cumDriftCents,
          lossTurn,
          cumLossCallByCity,
          cumLossCallCents
        )
      );
    }
  }

  // Include the final in-progress turn's unflushed ledger (neutrals + active faction 0) once.
  const tailEntries = state.lastTransferLedger ?? [];
  const tailDrift = state.lastMoneyDriftCents ?? 0;
  if (tailDrift !== 0) {
    cumDriftCents += tailDrift;
    maxAbsTurnDriftCents = Math.max(maxAbsTurnDriftCents, Math.abs(tailDrift));
  }
  if (tailEntries.length > 0) {
    const tailLoss = computeLossCallFromLedger(tailEntries, assetMeta);
    addLossTurn(tailLoss);
    const lastCp = checkpoints[checkpoints.length - 1];
    if (lastCp) {
      lastCp.cumDriftCents = cumDriftCents;
      lastCp.lossCallCentsCum = cumLossCallCents;
      for (const [cid, c] of Object.entries(lastCp.cities)) {
        c.lossCallCentsCum = cumLossCallByCity[cid] ?? 0;
      }
    }
  }

  const finalMoneyCents = sumAllMoneyCents(state);
  const finalRuinsCreditsCents = totalRuinsCreditsCents(state);
  const totalSalvagedCreditsCents = Math.max(0, initialRuinsCreditsCents - finalRuinsCreditsCents);

  return {
    label,
    config,
    turns,
    generatedAt: new Date().toISOString(),
    initialMoneyCents,
    finalMoneyCents,
    cumDriftCents,
    maxAbsTurnDriftCents,
    totalSalvagedCreditsCents,
    cumLossCallCents,
    cumLossCallByCity,
    cumLossCallBySector,
    deficitTurnsByCity,
    deficitSumByCity,
    finalTurn: state.turn,
    checkpoints,
  };
}

function printSummary(report: SimReport): void {
  const last = report.checkpoints[report.checkpoints.length - 1];
  console.log(`\n=== ECON SIM: ${report.label} (seed=${report.config.seed}, size=${report.config.size}, turns=${report.finalTurn - 1}) ===`);
  console.log(
    `Money: init=${formatCr(report.initialMoneyCents)} | final=${formatCr(report.finalMoneyCents)} | salvaged≈${formatCr(report.totalSalvagedCreditsCents)} | cumDrift=${report.cumDriftCents}¢ (maxTurn=${report.maxAbsTurnDriftCents}¢)`
  );
  console.log(
    `LossCall total: ${formatCr(report.cumLossCallCents)} | Assets: ${last.totalAssets} (${last.totalAssetUnits} u.) | Buildings: ${last.totalBuildings}`
  );
  const topLossSectors = Object.entries(report.cumLossCallBySector)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([s, c]) => `${s}=${formatCr(c)}`)
    .join(', ');
  if (topLossSectors) console.log(`LossCall by sector: ${topLossSectors}`);

  console.log('\nPer-city final snapshot:');
  for (const c of Object.values(last.cities)) {
    const defKeys = Object.entries(report.deficitTurnsByCity[c.cityId] ?? {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k, v]) => `${k}:${v}t`)
      .join(' ');
    const keyPrices = (['food', 'water', 'iron', 'coal', 'steel', 'fuel', 'goods'] as PhysicalResourceKey[])
      .map((k) => `${k}=${(c.pricesCents[k] / 100).toFixed(2)}`)
      .join(' ');
    const keyStocks = (['food', 'water', 'iron', 'coal', 'steel', 'fuel', 'goods'] as PhysicalResourceKey[])
      .map((k) => `${k}=${c.stocksTotal[k].toFixed(0)}`)
      .join(' ');
    console.log(
      `  [${c.cityId}] ${c.name} (owner=${c.owner}, pop=${c.pop}) | assets=${c.assetsCount}/${c.assetsTotalUnits}u | bld=${c.buildingsCount} | ruins=${c.ruinsRemaining} | loss=${formatCr(c.lossCallCentsCum)}`
    );
    console.log(`    prices: ${keyPrices} | hosp=${(c.servicePricesCents.hospital / 100).toFixed(2)}`);
    console.log(`    stocks: ${keyStocks}`);
    if (defKeys) console.log(`    deficits(turns): ${defKeys}`);
    const pc = c.pendingConstructions;
    if (pc && (pc.active > 0 || pc.frozen > 0 || pc.paused > 0)) {
      const reasons = Object.entries(pc.waitReasons)
        .map(([k, v]) => `${k}:${v}`)
        .join(', ');
      console.log(`    constr: active=${pc.active} frozen=${pc.frozen} paused=${pc.paused}${reasons ? ` (${reasons})` : ''}`);
    }
  }
}

function printComparison(a: SimReport, b: SimReport): void {
  const lastA = a.checkpoints[a.checkpoints.length - 1];
  const lastB = b.checkpoints[b.checkpoints.length - 1];
  console.log(`\n=== COMPARE: ${a.label} -> ${b.label} ===`);
  const dLoss = b.cumLossCallCents - a.cumLossCallCents;
  const dDrift = b.cumDriftCents - a.cumDriftCents;
  const dAssets = lastB.totalAssets - lastA.totalAssets;
  const dUnits = lastB.totalAssetUnits - lastA.totalAssetUnits;
  const dBld = lastB.totalBuildings - lastA.totalBuildings;
  console.log(
    `Global: cumDrift ${a.cumDriftCents}¢ -> ${b.cumDriftCents}¢ (Δ${dDrift >= 0 ? '+' : ''}${dDrift}¢) | ` +
    `lossCall ${formatCr(a.cumLossCallCents)} -> ${formatCr(b.cumLossCallCents)} (Δ${dLoss >= 0 ? '+' : ''}${formatCr(dLoss)}) | ` +
    `assets ${lastA.totalAssets}(${lastA.totalAssetUnits}u) -> ${lastB.totalAssets}(${lastB.totalAssetUnits}u) (Δ${dAssets >= 0 ? '+' : ''}${dAssets}/Δ${dUnits >= 0 ? '+' : ''}${dUnits}u) | ` +
    `bld ${lastA.totalBuildings} -> ${lastB.totalBuildings} (Δ${dBld >= 0 ? '+' : ''}${dBld})`
  );

  const sectorKeys = new Set([
    ...Object.keys(a.cumLossCallBySector),
    ...Object.keys(b.cumLossCallBySector),
  ]);
  const sectorDiffs = [...sectorKeys]
    .map((s) => ({
      s,
      aC: a.cumLossCallBySector[s] ?? 0,
      bC: b.cumLossCallBySector[s] ?? 0,
      d: (b.cumLossCallBySector[s] ?? 0) - (a.cumLossCallBySector[s] ?? 0),
    }))
    .filter((x) => Math.abs(x.d) > 0)
    .sort((x, y) => Math.abs(y.d) - Math.abs(x.d))
    .slice(0, 8);
  if (sectorDiffs.length > 0) {
    console.log(
      'LossCall Δ by sector: ' +
        sectorDiffs.map((x) => `${x.s} ${formatCr(x.aC)}->${formatCr(x.bC)} (${x.d >= 0 ? '+' : ''}${formatCr(x.d)})`).join(', ')
    );
  }

  for (const cid of Object.keys(lastB.cities)) {
    const ca = lastA.cities[cid];
    const cb = lastB.cities[cid];
    if (!ca || !cb) continue;
    const priceDeltas = (['iron', 'steel', 'water', 'food', 'fuel', 'goods'] as PhysicalResourceKey[])
      .map((k) => {
        const d = cb.pricesCents[k] - ca.pricesCents[k];
        return d !== 0 ? `${k}:${d >= 0 ? '+' : ''}${(d / 100).toFixed(2)}` : null;
      })
      .filter(Boolean)
      .join(' ');
    const stockDeltas = (['iron', 'steel', 'water', 'food', 'fuel', 'goods'] as PhysicalResourceKey[])
      .map((k) => {
        const d = cb.stocksTotal[k] - ca.stocksTotal[k];
        return Math.abs(d) >= 1 ? `${k}:${d >= 0 ? '+' : ''}${d.toFixed(0)}` : null;
      })
      .filter(Boolean)
      .join(' ');
    const defA = Object.values(a.deficitTurnsByCity[cid] ?? {}).reduce((s, v) => s + v, 0);
    const defB = Object.values(b.deficitTurnsByCity[cid] ?? {}).reduce((s, v) => s + v, 0);
    console.log(
      `  [${cid}] ${cb.name}: loss ${formatCr(ca.lossCallCentsCum)}->${formatCr(cb.lossCallCentsCum)} | ` +
      `defTurns ${defA}->${defB} | assets ${ca.assetsCount}(${ca.assetsTotalUnits}u)->${cb.assetsCount}(${cb.assetsTotalUnits}u) | ` +
      `ruins ${ca.ruinsRemaining.toFixed(0)}->${cb.ruinsRemaining.toFixed(0)}`
    );
    if (priceDeltas) console.log(`    Δprices: ${priceDeltas}`);
    if (stockDeltas) console.log(`    Δstocks: ${stockDeltas}`);
  }
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (args.diff) {
    const [pA, pB] = args.diff.split(',');
    const a = JSON.parse(fs.readFileSync(pA, 'utf8')) as SimReport;
    const b = JSON.parse(fs.readFileSync(pB, 'utf8')) as SimReport;
    printComparison(a, b);
    return;
  }

  const report = runSimulation(args);
  printSummary(report);

  if (args.out) {
    const dir = path.dirname(args.out);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(args.out, JSON.stringify(report, null, 2), 'utf8');
    console.log(`\nSaved report to ${args.out}`);
  }

  if (args.compare) {
    const prev = JSON.parse(fs.readFileSync(args.compare, 'utf8')) as SimReport;
    printComparison(prev, report);
  }
}

main();
