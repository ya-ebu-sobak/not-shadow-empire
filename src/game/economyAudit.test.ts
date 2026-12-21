import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ENERGY_TARIFF_PRICE,
  LOGISTICS_TARIFF_PRICE,
  SECTOR_DEFS,
  getBaseMarketPriceCents,
  getCityMarketPriceCents,
  unitCostCents,
} from './constants';
import { computeUnitReach } from './movement';
import { computeProtectedReserve, getTreasuryPropertyFlowForecast, runCityPropertyTurn } from './propertyEconomy';
import {
  buildLedgerFlowLines,
  buildStageDrifts,
  captureFactionPhysicalStocks,
  captureFactionWallets,
  createEmptyDebugLog,
  createTurnAuditSink,
  finalizeFactionTurnAudit,
  findUntracedOutflows,
  recordActionEventIfChanged,
} from './debugLog';
import { applyEconomyTurn } from './economy';
import { sumAllMoneyCents, syncDisplayCreditsFromCents, toCents } from './money';
import { createSetupState, gameReducer, startGameState } from './reducer';
import { syncFactionStockpilesFromCities } from './logistics';
import type { MoneyTransferRecord } from './types';

function makeStartedTestState(seed = 42) {
  const setup = createSetupState();
  setup.config.seed = seed;
  setup.config.debugLogEnabled = true;
  return startGameState(setup);
}

test('protected labor reserve is capped by actual demand, leaving priority 1-2 budget available', () => {
  const availableWorkers = 100;
  const protectedNeed = 5;
  const reserve = computeProtectedReserve(availableWorkers, protectedNeed);

  assert.equal(reserve, 5);
  assert.equal(availableWorkers - reserve, 95);
});

test('wallet flow lines aggregate ledger amounts in cents before converting to credits', () => {
  const ledger: MoneyTransferRecord[] = [
    { turn: 23, from: 'citizens:city-a', to: 'state:0', amountCents: 101, reason: 'tax' },
    { turn: 23, from: 'citizens:city-a', to: 'state:0', amountCents: 202, reason: 'tax' },
  ];
  const lines = buildLedgerFlowLines(
    ledger,
    new Set(['citizens:city-a', 'state:0'])
  );

  assert.equal(lines.length, 1);
  assert.equal(lines[0].amount, 3.03);
  assert.equal(lines[0].from, 'citizens');
  assert.equal(lines[0].to, 'treasury');
});

test('stage drift uses ledger-derived flow lines instead of the stale sink lines', () => {
  const ledger: MoneyTransferRecord[] = [
    { turn: 23, from: 'citizens:city-a', to: 'state:0', amountCents: 1234, reason: 'tax' },
  ];
  const ledgerLines = buildLedgerFlowLines(
    ledger,
    new Set(['citizens:city-a', 'state:0'])
  );
  const sink = {
    flowLines: [],
    stageCheckpoints: [{
      stage: 'economy',
      before: { treasury: 0, citizens: 5000, privatePool: 0 },
      after: { treasury: 1234, citizens: 3766, privatePool: 0 },
      lineStartIdx: 0,
    }],
  };

  const [drift] = buildStageDrifts(sink as never, true, ledgerLines);
  assert.equal(drift.treasuryLogged, 12.3);
  assert.equal(drift.citizensLogged, -12.3);
  assert.equal(drift.treasuryDrift, 0);
  assert.equal(drift.citizensDrift, 0);
});


test('property revenue, loss calls, investments and ruins are not reported as unknown outflows', () => {
  const ledger: MoneyTransferRecord[] = [
    { turn: 24, from: 'state:0', to: 'asset:asset-1', amountCents: 500, reason: 'rev:asset-1:state' },
    { turn: 24, from: 'state:0', to: 'asset:asset-1', amountCents: 300, reason: 'loss_call:asset-1:state' },
    { turn: 24, from: 'assetBuffer:asset-1', to: 'state:0', amountCents: 200, reason: 'invest:asset-1:state' },
    { turn: 24, from: 'state:0', to: 'assetBuffer:asset-1', amountCents: 100, reason: 'state_invest:asset-1' },
    { turn: 24, from: 'ruins:12,8', to: 'state:0', amountCents: 150, reason: 'ruins_credits:12,8:state' },
    { turn: 24, from: 'state:0', to: 'mystery:wallet', amountCents: 125, reason: 'unknown_transfer' },
  ];
  const lines = buildLedgerFlowLines(ledger.slice(0, 5), new Set(['state:0', 'asset:asset-1', 'assetBuffer:asset-1', 'ruins:12,8']));

  assert.equal(lines.find((line) => line.label.startsWith('rev:'))?.from, 'treasury');
  assert.equal(lines.find((line) => line.label.startsWith('loss_call:'))?.from, 'treasury');
  assert.equal(lines.find((line) => line.label.startsWith('invest:'))?.from, 'assetBuffer');
  assert.equal(lines.find((line) => line.from === 'ruins')?.to, 'treasury');
  assert.equal(findUntracedOutflows(lines).length, 0);

  const unknown = buildLedgerFlowLines(
    [ledger[5]],
    new Set(['state:0'])
  );
  assert.equal(findUntracedOutflows(unknown).length, 1);
  assert.equal(unknown[0].to, 'external');
});


test('treasury forecast uses exact property ledger inflows and outflows only', () => {
  const state = {
    lastTransferLedger: [
      { turn: 25, from: 'asset:a', to: 'state:0', amountCents: 1234, reason: 'tax:factory' },
      { turn: 25, from: 'asset:a', to: 'state:0', amountCents: 200, reason: 'dividend:a:state' },
      { turn: 25, from: 'ruins:1,2', to: 'state:0', amountCents: 300, reason: 'ruins_credits:1,2:state' },
      { turn: 25, from: 'state:0', to: 'asset:a', amountCents: 400, reason: 'rev:factory:state' },
      { turn: 25, from: 'state:0', to: 'asset:a', amountCents: 500, reason: 'loss_call:a:state' },
      { turn: 25, from: 'state:0', to: 'assetBuffer:a', amountCents: 600, reason: 'state_invest:a' },
      { turn: 25, from: 'privatePool:city', to: 'assetBuffer:a', amountCents: 700, reason: 'invest:a' },
      { turn: 25, from: 'citizens:city', to: 'state:0', amountCents: 800, reason: 'unrelated' },
    ],
  } as never;
  const forecast = getTreasuryPropertyFlowForecast(state, 0);
  assert.equal(forecast.produced, 17.34);
  assert.equal(forecast.consumed, 15);
  assert.equal(forecast.net, 2.34);
});

test('regional subsidy transfers treasury funds directly to citizens', () => {
  const state = makeStartedTestState();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.treasuryCents[faction] = 100000;
  city.policy.subsidyPerTurn = 100;
  const ledger: MoneyTransferRecord[] = [];

  runCityPropertyTurn(state, city, { ledger });

  const subsidy = ledger.find((entry) => entry.reason === 'policy_subsidy');
  assert.ok(subsidy, 'expected a policy subsidy transfer');
  assert.equal(subsidy.from, `state:${faction}`);
  assert.equal(subsidy.to, `citizens:${city.id}`);
  assert.equal(subsidy.amountCents, 10000);
});

test('asset expansion unit cost strictly increases as asset count grows', () => {
  const c0 = unitCostCents('farm', 0);
  const c60 = unitCostCents('farm', 60);
  const c120 = unitCostCents('farm', 120);
  assert.ok(c0 < c60, `expected ${c0} < ${c60}`);
  assert.ok(c60 < c120, `expected ${c60} < ${c120}`);
});

test('moved unit with 0.5 AP left cannot take a forced step onto cost-1 plains', () => {
  const tiles = [
    { x: 0, y: 0, terrain: 2, owner: 0, buildings: [], buildingProjects: [], road: 0 },
    { x: 1, y: 0, terrain: 1, owner: 0, buildings: [], buildingProjects: [], road: 0 },
    { x: 0, y: 1, terrain: 1, owner: 0, buildings: [], buildingProjects: [], road: 0 },
  ];
  const unit = {
    id: 1,
    owner: 0,
    x: 0,
    y: 0,
    mv: 0.5,
    movedThisTurn: true,
    attacked: false,
    carriedBy: null,
    fuel: 10,
    modelId: 'm-inf',
  };
  const state = {
    width: 2,
    height: 2,
    tiles: [
      tiles[0],
      tiles[1],
      tiles[2],
      { x: 1, y: 1, terrain: 1, owner: 0, buildings: [], buildingProjects: [], road: 0 },
    ],
    units: [unit],
    cities: [],
    roadEdges: {},
    unitModels: [{ id: 'm-inf', kind: 'infantry', fuelPerMove: 0 }],
  } as never;

  const reach = computeUnitReach(state, unit as never, new Map());
  assert.equal(reach.size, 0);
});

test('SUBSIDIZE_REGION transfers integer cents and persists after sync', () => {
  const state = makeStartedTestState();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.treasuryCents[faction] = 50000;
  syncDisplayCreditsFromCents(state);
  const worldBefore = sumAllMoneyCents(state);
  const poolBefore = city.privateEco.regionalPoolCents;

  const next = gameReducer(state, { type: 'SUBSIDIZE_REGION', cityId: city.id, amount: 150 });
  syncFactionStockpilesFromCities(next, faction);
  syncDisplayCreditsFromCents(next);

  const nextCity = next.cities.find((c) => c.id === city.id)!;
  assert.equal(next.treasuryCents[faction], 35000);
  assert.equal(nextCity.privateEco.regionalPoolCents, poolBefore + 15000);
  assert.equal(sumAllMoneyCents(next), worldBefore);
});

test('MARKET_TRADE_RESOURCE transfers integer cents and survives applyEconomyTurn marketStats', () => {
  const state = makeStartedTestState();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.treasuryCents[faction] = 100000;
  city.privateEco.regionalPoolCents = 50000;
  city.privateStock.raw.iron = 50;
  city.publicStock.raw.iron = 10;
  syncDisplayCreditsFromCents(state);

  const worldBefore = sumAllMoneyCents(state);
  const bought = gameReducer(state, {
    type: 'MARKET_TRADE_RESOURCE',
    category: 'raw',
    resource: 'iron',
    direction: 'buy',
    amount: 10,
    cityId: city.id,
  });
  syncFactionStockpilesFromCities(bought, faction);
  syncDisplayCreditsFromCents(bought);

  assert.equal(sumAllMoneyCents(bought), worldBefore);
  assert.ok(bought.treasuryCents[faction] < 100000, 'treasuryCents must decrease on buy');
  const afterBuyCity = bought.cities.find((c) => c.id === city.id)!;
  assert.ok(afterBuyCity.privateEco.regionalPoolCents > 50000, 'regionalPoolCents must increase on buy');
  assert.ok((afterBuyCity.marketStats?.iron?.publicBought ?? 0) >= 9.9);

  applyEconomyTurn(bought, faction);
  const afterEcoCity = bought.cities.find((c) => c.id === city.id)!;
  assert.ok(
    (afterEcoCity.marketStats?.iron?.publicBought ?? 0) >= 9.9,
    'applyEconomyTurn must preserve marketStats trade counters'
  );

  const worldBeforeSell = sumAllMoneyCents(bought);
  const treasuryBeforeSell = bought.treasuryCents[faction];
  const sold = gameReducer(bought, {
    type: 'MARKET_TRADE_RESOURCE',
    category: 'raw',
    resource: 'iron',
    direction: 'sell',
    amount: 5,
    cityId: city.id,
  });
  syncDisplayCreditsFromCents(sold);
  assert.equal(sumAllMoneyCents(sold), worldBeforeSell);
  assert.ok(sold.treasuryCents[faction] > treasuryBeforeSell, 'treasuryCents must increase on sell');
});

test('CRAFT_ARTISANAL_AMMO moves wages from treasury to citizens strictly in cents', () => {
  const state = makeStartedTestState();
  const faction = state.currentFaction;
  const city = state.cities
    .filter((c) => c.owner === faction)
    .sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.pop - a.pop)[0];
  state.treasuryCents[faction] = 20000;
  city.publicStock.derived.steel = 100;
  city.privateEco.citizenCreditsCents = 1000;
  syncDisplayCreditsFromCents(state);
  const worldBefore = sumAllMoneyCents(state);

  const next = gameReducer(state, { type: 'CRAFT_ARTISANAL_AMMO', amount: 10 });
  syncFactionStockpilesFromCities(next, faction);
  syncDisplayCreditsFromCents(next);

  const nextCity = next.cities.find((c) => c.id === city.id)!;
  assert.equal(sumAllMoneyCents(next), worldBefore);
  assert.equal(next.treasuryCents[faction], 19500);
  assert.equal(nextCity.privateEco.citizenCreditsCents, 1500);
});

test('recycler charges only for actually sold salvaged goods and never double-charges ancient credits', () => {
  const state = makeStartedTestState();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const tile = state.tiles.find((t) => t.x === city.x && t.y === city.y)!;
  state.villages = []; // isolate city from village steel purchases
  city.pop = 10000;
  city.civTier = 0;
  tile.ruins = {
    steel: 0,
    fuel: 0,
    rare: 0,
    water: 0,
    food: 0,
    hitech: 0,
    credits: 100,
    creditsCents: 10000,
    maxTotal: 100,
  };
  city.privateEco.citizenCreditsCents = 100000;
  city.privateEco.regionalPoolCents = 100000;
  city.powerGridOutput = 20;
  state.treasuryCents[faction] = 100000;
  state.assets = [
    {
      id: 'pg-for-rec',
      cityId: city.id,
      hexId: null,
      sector: 'power_grid',
      units: 20,
      hardCap: 20,
      builtTurn: 1,
      cashCents: 50000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, privatePool: 0, citizens: 0 },
    },
    {
      id: 'rec-test',
      cityId: city.id,
      hexId: `${tile.x},${tile.y}`,
      sector: 'recycler',
      units: 10,
      hardCap: 20,
      builtTurn: 1,
      cashCents: 50000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, privatePool: 0, citizens: 0 },
    },
  ];
  syncDisplayCreditsFromCents(state);

  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  const rec = state.assets.find((a) => a.id === 'rec-test')!;
  assert.ok(summary.salvagedCreditsCents > 0, 'ancient credits should be salvaged');
  assert.equal(rec.lastRevenueCents, 0, 'no fake city charge when only ancient credits are salvaged');
  assert.equal(summary.driftCents, 0);

  // Salvaged steel with NO buyer stays unsold on warehouse shelf (pay-on-sale = 0 revenue!)
  tile.ruins = { steel: 10, fuel: 0, rare: 0, water: 0, food: 0, hitech: 0, credits: 0, creditsCents: 0, maxTotal: 10 };
  const summary2 = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  const rec2 = state.assets.find((a) => a.id === 'rec-test')!;
  assert.ok((summary2.produced.steel ?? 0) > 0, 'steel should be physically salvaged');
  assert.equal(rec2.lastRevenueCents, 0, 'unsold salvaged steel must earn 0 revenue until bought');
  assert.equal(summary2.driftCents, 0);

  // Salvaged food bought by citizens pays recycler exact market value
  tile.ruins = { steel: 0, fuel: 0, rare: 0, water: 0, food: 10, hitech: 0, credits: 0, creditsCents: 0, maxTotal: 10 };
  city.publicStock.derived.food = 0;
  city.privateStock.derived.food = 0;
  const foodPriceCents = getCityMarketPriceCents(city, 'food');
  const summary3 = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  const rec3 = state.assets.find((a) => a.id === 'rec-test')!;
  const salvagedFood = summary3.produced.food ?? 0;
  assert.ok(salvagedFood > 0);
  assert.equal(rec3.lastRevenueCents, Math.round(salvagedFood * foodPriceCents));
  assert.equal(summary3.driftCents, 0);
});

test('power_grid revenue scales with actually consumed energy and city.powerGridOutput', () => {
  const stateLow = makeStartedTestState();
  const stateHigh = structuredClone(stateLow);
  const setupPower = (s: typeof stateLow, output: number) => {
    const f = s.currentFaction;
    const c = s.cities.find((ct) => ct.owner === f)!;
    s.villages = [];
    c.powerGridOutput = output;
    c.privateEco.citizenCreditsCents = 100000;
    c.privateEco.regionalPoolCents = 100000;
    s.treasuryCents[f] = 100000;
    // Include housing assets demanding 35 energy (> max generator output 20) so output determines energy sold
    s.assets = [
      {
        id: 'pg-test',
        cityId: c.id,
        hexId: null,
        sector: 'power_grid',
        units: 10,
        hardCap: 20,
        builtTurn: 1,
        cashCents: 50000,
        investmentBufferCents: 0,
        equityCents: { state: 1000, privatePool: 0, citizens: 0 },
      },
      {
        id: 'housing-consumer',
        cityId: c.id,
        hexId: null,
        sector: 'housing',
        units: 100,
        hardCap: 200,
        builtTurn: 1,
        cashCents: 50000,
        investmentBufferCents: 0,
        equityCents: { state: 1000, privatePool: 0, citizens: 0 },
      },
    ];
    syncDisplayCreditsFromCents(s);
    const sum = runCityPropertyTurn(s, c, { allowAIExpansion: false });
    assert.equal(sum.driftCents, 0);
    return s.assets.find((a) => a.id === 'pg-test')!.lastRevenueCents ?? 0;
  };
  const revLow = setupPower(stateLow, 8);
  const revHigh = setupPower(stateHigh, 20);
  assert.ok(revHigh > revLow * 2, `expected ${revHigh} > ${revLow * 2}`);
});

test('buildLedgerFlowLines accurately classifies stages without confusing player recruitment with militia', () => {
  const ledger: MoneyTransferRecord[] = [
    { turn: 1, from: 'state:0', to: 'citizens:c1', amountCents: 100, reason: 'unit_recruit_wages' },
    { turn: 1, from: 'privatePool:c1', to: 'citizens:c1', amountCents: 100, reason: 'militia_wages' },
    { turn: 1, from: 'privatePool:c1', to: 'state:0', amountCents: 100, reason: 'overflow_sell_food' },
    { turn: 1, from: 'state:0', to: 'assetBuffer:a1', amountCents: 100, reason: 'state_invest:a1' },
    { turn: 1, from: 'state:0', to: 'privatePool:c1', amountCents: 100, reason: 'b2g_supply_procure' },
    { turn: 1, from: 'privatePool:c1', to: 'citizens:c1', amountCents: 100, reason: 'private_build_wages' },
  ];
  const lines = buildLedgerFlowLines(
    ledger,
    new Set(['state:0', 'citizens:c1', 'privatePool:c1', 'assetBuffer:a1'])
  );
  const byReason = new Map(lines.map((l) => [l.label, l.stage]));
  assert.equal(byReason.get('unit_recruit_wages'), 'action');
  assert.equal(byReason.get('militia_wages'), 'militia');
  assert.equal(byReason.get('overflow_sell_food'), 'overflow');
  assert.equal(byReason.get('state_invest:a1'), 'private_ai');
  assert.equal(byReason.get('b2g_supply_procure'), 'prep');
  assert.equal(byReason.get('private_build_wages'), 'construction');
});

test('recordActionEventIfChanged tracks asset wallets without false leak flags on CLOSE_ASSET', () => {
  const state = makeStartedTestState();
  state.debugLog = createEmptyDebugLog();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assets.push({
    id: 'close-me',
    cityId: city.id,
    hexId: null,
    sector: 'warehouse',
    units: 5,
    hardCap: 20,
    builtTurn: 1,
    cashCents: 5000,
    investmentBufferCents: 2000,
    equityCents: { state: 1000, privatePool: 0, citizens: 0 },
  });
  const wBefore = captureFactionWallets(state, faction);
  const sBefore = captureFactionPhysicalStocks(state, faction);
  const next = gameReducer(state, { type: 'CLOSE_ASSET', assetId: 'close-me' });
  assert.ok(next.debugLog && next.debugLog.actionEvents.length > 0);
  const evt = next.debugLog.actionEvents[next.debugLog.actionEvents.length - 1];
  assert.equal(evt.totalDelta, 0);
  assert.equal(evt.hasLeak, false);
  // Sanity: direct call matches too
  recordActionEventIfChanged(next, faction, 'CLOSE_ASSET', 'test', wBefore, sBefore);
  assert.equal(next.debugLog.actionEvents[next.debugLog.actionEvents.length - 1].hasLeak, false);
});

test('finalizeFactionTurnAudit attributes ruins credits to privatePool and citizens without external leak', () => {
  const state = makeStartedTestState();
  state.debugLog = createEmptyDebugLog();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const before = captureFactionWallets(state, faction);
  city.privateEco.regionalPoolCents += 300;
  city.privateEco.citizenCreditsCents += 200;
  const slice: MoneyTransferRecord[] = [
    { turn: state.turn, from: 'ruins:3,4', to: `privatePool:${city.id}`, amountCents: 300, reason: 'ruins_credits:rec1:privatePool' },
    { turn: state.turn, from: 'ruins:3,4', to: `citizens:${city.id}`, amountCents: 200, reason: 'ruins_credits:rec1:citizens' },
  ];
  const sink = createTurnAuditSink();
  finalizeFactionTurnAudit(state, faction, before, sink, null, slice);
  const entry = state.debugLog.turnEntries[state.debugLog.turnEntries.length - 1];
  assert.equal(entry.externalIn, 0);
  assert.equal(entry.externalOut, 0);
  assert.equal(entry.internalBalanceDrift, 0);
  assert.equal(entry.wallets.privatePool.drift, 0);
  assert.equal(entry.wallets.citizens.drift, 0);
  assert.equal(toCents(entry.wallets.privatePool.inflows), 300);
});

test('energy and logistics serviceTariffCentsPerUnit match single-source tariff constants and all non-recycler sectors are profitable', () => {
  for (const [sector, def] of Object.entries(SECTOR_DEFS)) {
    if (def.energyProdPerUnit > 0) {
      assert.equal(
        def.serviceTariffCentsPerUnit,
        Math.round(ENERGY_TARIFF_PRICE * 100 * def.energyProdPerUnit),
        `${sector} tariff must derive from ENERGY_TARIFF_PRICE`
      );
    }
    if (def.lisGenPerUnit > 0) {
      assert.equal(
        def.serviceTariffCentsPerUnit,
        Math.round(LOGISTICS_TARIFF_PRICE * 100 * def.lisGenPerUnit),
        `${sector} tariff must derive from LOGISTICS_TARIFF_PRICE`
      );
    }
    if (sector === 'recycler') continue;
    const rev = def.outputResource
      ? Math.round(def.outputPerUnit * getBaseMarketPriceCents(def.outputResource))
      : (def.serviceTariffCentsPerUnit ?? 0);
    let inp = 0;
    for (const [rk, amt] of Object.entries(def.inputsPerUnit)) {
      inp += Math.round((amt ?? 0) * getBaseMarketPriceCents(rk as never));
    }
    const en = Math.round(def.energyNeedPerUnit * ENERGY_TARIFF_PRICE * 100);
    const lis = Math.round(def.lisDemandPerUnit * LOGISTICS_TARIFF_PRICE * 100);
    const wage = Math.round((def.workersPerUnit * 1000) / 1000);
    const tax = Math.round((rev * 10) / 100);
    const net = rev - inp - en - lis - wage - def.upkeepCentsPerUnit - tax;
    assert.ok(net > 0, `expected ${sector} net margin > 0 at base prices, got ${net} cents`);
  }
});

test('steel_mill pays iron_mine for real inputs consumed and preserves zero drift', () => {
  const state = makeStartedTestState();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const tile = state.tiles.find((t) => t.x === city.x && t.y === city.y)!;
  state.villages = [];
  tile.deposit = { type: 'iron', reserves: 5000, maxReserves: 5000, richness: 2, difficulty: 1 };
  city.publicStock.raw.iron = 100;
  city.publicStock.raw.coal = 100;
  city.powerGridOutput = 20;
  city.privateEco.citizenCreditsCents = 100000;
  city.privateEco.regionalPoolCents = 100000;
  state.treasuryCents[faction] = 100000;
  state.assets = [
    {
      id: 'pg-sm',
      cityId: city.id,
      hexId: null,
      sector: 'power_grid',
      units: 20,
      hardCap: 20,
      builtTurn: 1,
      cashCents: 20000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, privatePool: 0, citizens: 0 },
    },
    {
      id: 'iron-mine-1',
      cityId: city.id,
      hexId: `${tile.x},${tile.y}`,
      sector: 'iron',
      units: 10,
      hardCap: 40,
      builtTurn: 1,
      cashCents: 20000,
      investmentBufferCents: 0,
      equityCents: { state: 0, privatePool: 1000, citizens: 0 },
    },
    {
      id: 'steel-mill-1',
      cityId: city.id,
      hexId: null,
      sector: 'steel_mill',
      units: 10,
      hardCap: 40,
      builtTurn: 1,
      cashCents: 50000,
      investmentBufferCents: 0,
      equityCents: { state: 0, privatePool: 1000, citizens: 0 },
    },
  ];
  syncDisplayCreditsFromCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const sum = runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger });
  assert.equal(sum.driftCents, 0);
  assert.ok(sum.totalInputSpendCents > 0, 'steel_mill must pay for physical inputs');
  assert.ok(sum.totalEnergyTariffCents > 0, 'assets must pay for consumed energy');
  const ironRev = state.assets.find((a) => a.id === 'iron-mine-1')!.lastRevenueCents ?? 0;
  assert.ok(ironRev > 0, 'iron_mine must be paid from steel_mill iron purchases');
  assert.ok(
    ledger.some((t) => t.from === 'asset:steel-mill-1' && t.to === 'asset:iron-mine-1'),
    'ledger must record direct steel_mill -> iron_mine input payment'
  );
});

test('incomeTaxRate, subsidyPerTurn, citizen consumption, village trade and demographics execute with zero drift', () => {
  const state = makeStartedTestState();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  city.policy.incomeTaxRate = 20;
  city.policy.subsidyPerTurn = 100;
  city.publicStock.derived.food = 200;
  city.publicStock.raw.water = 200;
  city.privateStock.derived.food = 50;
  city.privateStock.raw.water = 50;
  state.treasuryCents[faction] = 200000;
  city.privateEco.citizenCreditsCents = 100000;
  city.privateEco.regionalPoolCents = 100000;
  const popBefore = city.pop;
  // Place a connected village right next to the city with a wallet
  state.villages = [
    {
      id: 'vil-test',
      name: 'TestVil',
      x: Math.min(state.width - 1, city.x + 1),
      y: city.y,
      pop: 5000,
      maxPop: 10000,
      qol: 15,
      lastMigrationOut: 0,
      lastTargetCityName: null,
      creditsCents: 50000,
    },
  ];
  syncDisplayCreditsFromCents(state);
  const worldBefore = sumAllMoneyCents(state);
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.equal(summary.driftCents, 0);
  assert.equal(sumAllMoneyCents(state) - summary.salvagedCreditsCents, worldBefore);
  assert.equal(summary.subsidyCents, 10000, 'policy subsidyPerTurn = 100 Cr must transfer 10000 cents');
  assert.ok(summary.incomeTaxCents > 0, 'incomeTaxRate = 20% must collect income tax');
  assert.ok(summary.citizenRetailCents > 0, 'citizens must pay retail for food/water');
  assert.ok(summary.villageTradeBuyCents > 0, 'connected village must buy goods using its wallet');
  assert.ok(summary.villageTradeVolume > 0);
  assert.ok(city.demographics.births >= 0 && city.demographics.deaths >= 1);
  assert.notEqual(city.pop, popBefore, 'city population must update from demographics');
});

test('multi-turn end-turn progression keeps exact zero money drift across all factions and neutrals', () => {
  let state = makeStartedTestState(123);
  state.config.debugLogEnabled = true;
  state.debugLog = createEmptyDebugLog();
  for (let i = 0; i < 6; i++) {
    const worldBefore = sumAllMoneyCents(state);
    const prevEntries = state.debugLog?.turnEntries.length ?? 0;
    state = gameReducer(state, { type: 'END_TURN' });
    const newEntries = (state.debugLog?.turnEntries ?? []).slice(prevEntries);
    let ruinsCents = 0;
    for (const entry of newEntries) {
      assert.equal(entry.internalBalanceDrift, 0, `expected zero internalBalanceDrift for ${entry.subjectName} on END_TURN #${i + 1}`);
      for (const fl of entry.flowLines) {
        if (fl.from === 'ruins') {
          ruinsCents += Math.round(fl.amount * 100);
        }
      }
    }
    const worldAfter = sumAllMoneyCents(state);
    assert.equal(worldAfter - worldBefore - ruinsCents, 0, `expected zero world money drift on END_TURN #${i + 1}`);
  }
});
