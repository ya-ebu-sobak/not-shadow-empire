import assert from 'node:assert/strict';
import test from 'node:test';

import { createSetupState, startGameState } from './reducer';
import {
  ASSET_AUTO_PAUSE_COOLDOWN_TURNS,
  canOpenChainedSector,
  computeCityFullDemandBalance,
  computeCityHeatBalance,
  computePublicOffer,
  getCityMarketPopulation,
  isAssetInAutoResumeCooldown,
  isOnlyExistingOrConstructingVitalSource,
  runCityPropertyTurn,
  type CityTurnSummary,
} from './propertyEconomy';
import { ASSET_ENTRIES } from './catalog/assets';
import { PHYSICAL_RESOURCE_KEYS, SECTOR_DEFS } from './constants';
import { hexKey } from './hexMath';
import { ensureCityClasses, sumAllMoneyCents, syncDisplayCreditsFromCents } from './money';
import {
  calcCostCents,
  getFreshClaimTotal,
  getWarehouseTotal,
  makeFreshOutputRegistry,
  maxAffordableStockUnits,
  recordFreshOutput,
  setWarehouseQty,
  STOCK_SCALE,
  toStockUnits,
  tradeStockAtomic,
} from './warehouse';
import { computeCitySubsistenceCapacity, getSubsistenceFoodWaterNeedPerHead } from './wages';
import { planCityEconomy } from './ai/planner';
import type {
  City,
  GameState,
  MoneyTransferRecord,
  PhysicalResourceKey,
  PropertyAsset,
} from './types';

function makeState(seed = 42): GameState {
  const setup = createSetupState();
  setup.config.seed = seed;
  return startGameState(setup);
}

function setPub(city: City, rk: PhysicalResourceKey, qty: number): void {
  setWarehouseQty(city, rk, 'state', toStockUnits(qty));
}

function setPriv(city: City, rk: PhysicalResourceKey, qty: number): void {
  const units = toStockUnits(qty);
  setWarehouseQty(city, rk, 'workers', units);
  setWarehouseQty(city, rk, 'specialists', 0);
  setWarehouseQty(city, rk, 'elites', 0);
}

function clearRegionRuins(state: GameState, city: City): void {
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) {
      t.ruins = null;
    }
  }
}

function zeroAllStocks(city: City): void {
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPub(city, rk, 0);
    setPriv(city, rk, 0);
  }
}

function makeAsset(
  id: string,
  city: City,
  sector: PropertyAsset['sector'],
  units: number,
  opts?: Partial<PropertyAsset>
): PropertyAsset {
  return {
    id,
    cityId: city.id,
    hexId: hexKey(city.x, city.y),
    sector,
    units,
    hardCap: 200,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
    lossStreak: 0,
    ...opts,
  };
}

// =============================================================================
// 1. Heating, coal, heating_plant & recycler tier rules
// =============================================================================

test('P0.1: heating_plant has no civTier requirement and zero-coal city shows coal demand in balance and planner', () => {
  assert.equal(
    ASSET_ENTRIES.heating_plant.requirements.some((r) => r.kind === 'civTier'),
    false,
    'heating_plant must not require civTier >= 3'
  );

  const state = makeState(1001);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  city.civTier = 1;
  state.assets = [];
  clearRegionRuins(state, city);
  zeroAllStocks(city);

  const heatBal = computeCityHeatBalance(state, city);
  assert.ok(heatBal.heatDemand > 0, 'market population must produce positive heat demand');
  assert.equal(heatBal.heatSupply, 0, 'no thermal assets means zero thermal heat supply');
  assert.ok(heatBal.coalNeed > 0, 'residual heat must translate into positive coal demand');
  assert.ok(
    Math.abs(heatBal.coalNeed - heatBal.residualHeatNeed / 2.0) < 1e-6,
    'coalNeed must equal residualHeatNeed / 2.0'
  );

  const fullBal = computeCityFullDemandBalance(state, city);
  assert.ok(
    (fullBal.demand.coal ?? 0) >= heatBal.coalNeed - 1e-6,
    'computeCityFullDemandBalance must include residual heating coal demand'
  );

  // Give treasury and steel so planner can actually emit heating/coal construction options.
  state.treasuryCents[city.owner] = 2_000_000;
  setPub(city, 'steel', 200);
  syncDisplayCreditsFromCents(state);
  const plan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
  });
  const heatRejectedByTier = plan.rejected.some(
    (r) =>
      (r.id.includes('heating_plant') || r.id.includes('recycler')) &&
      (r.reason === 'civ_tier_locked' || r.reason.includes('tier'))
  );
  assert.equal(heatRejectedByTier, false, 'heating_plant and recycler must not be blocked by tier gate');
  const plannedHeatOrCoal =
    plan.options.some((o) => o.sector === 'heating_plant' || o.sector === 'coal' || o.sector === 'charcoal_kiln') ||
    plan.chosen.some((o) => o.sector === 'heating_plant' || o.sector === 'coal' || o.sector === 'charcoal_kiln');
  assert.ok(plannedHeatOrCoal, 'planner must surface heating or coal option when heat/coal is short');

  // Adding a working heating_plant that covers full demand eliminates extra coal deficit at tier 1.
  const unitsNeeded = Math.ceil(heatBal.heatDemand / (SECTOR_DEFS.heating_plant.heatOutputPerUnit ?? 0.45)) + 5;
  state.assets = [makeAsset('hp-1', city, 'heating_plant', unitsNeeded)];
  const coveredHeatBal = computeCityHeatBalance(state, city);
  assert.equal(coveredHeatBal.residualHeatNeed, 0);
  assert.equal(coveredHeatBal.coalNeed, 0);
  const coveredFullBal = computeCityFullDemandBalance(state, city);
  assert.equal(coveredFullBal.demand.coal ?? 0, 0, 'covered heat must not create extra coal demand');
});

test('P0.1: class with tight wallet covers heating before spending on discretionary goods', () => {
  const state = makeState(1002);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  city.civTier = 1;
  state.villages = [];
  state.assets = [];
  state.treasuryCents[faction] = 0;
  city.policy.stateEssentialSupplyEnabled = false;
  city.policy.stateEssentialSupplySharePct = 0;
  clearRegionRuins(state, city);
  zeroAllStocks(city);

  const cls = ensureCityClasses(city);
  cls.workers.pop = 10_000;
  cls.specialists.pop = 0;
  cls.elites.pop = 0;
  city.pop = 10_000;
  setPriv(city, 'food', 500);
  setPriv(city, 'water', 500);
  setPriv(city, 'coal', 500);
  setPriv(city, 'goods', 500);

  const heatBal = computeCityHeatBalance(state, city);
  // Give workers enough for food + water + heating coal, and almost nothing left for goods.
  const foodNeed = (10_000 / 1000) * 2.0;
  const waterNeed = (10_000 / 1000) * 1.0;
  const foodPrice = city.marketPricesCents?.food ?? 100;
  const waterPrice = city.marketPricesCents?.water ?? 100;
  cls.workers.walletCents =
    Math.ceil(foodNeed * foodPrice) +
    Math.ceil(waterNeed * waterPrice) +
    heatBal.estimatedTotalCostCents +
    50;
  cls.workers.investPoolCents = 0;
  cls.workers.spendRate = 1;
  cls.specialists.walletCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.walletCents = 0;
  cls.elites.investPoolCents = 0;
  syncDisplayCreditsFromCents(state);

  const ledger: MoneyTransferRecord[] = [];
  const coalBefore = getWarehouseTotal(city, 'coal', 'privateTotal');
  const sum = runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger });
  assert.equal(sum.driftCents, 0);
  assert.ok(getWarehouseTotal(city, 'coal', 'privateTotal') < coalBefore, 'heating coal must be bought first');
  const workerGoodsSpend = ledger
    .filter((t) => t.from === `wallet:workers:${city.id}` && t.reason.includes(':goods:'))
    .reduce((acc, t) => acc + t.amountCents, 0);
  assert.equal(
    workerGoodsSpend,
    0,
    'tight wallet must pay heating before spending on discretionary goods'
  );
});

// =============================================================================
// 2. Subsistence backed strictly by ruins food & water
// =============================================================================

test('P0.2: steel/fuel/credits in ruins give 0 subsistence capacity; exhausted food/water drops coverage to 0 and conserves money', () => {
  const state = makeState(1003);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assets = [];
  state.units = [];
  state.treasuryCents[faction] = 0;
  city.policy.stateEssentialSupplyEnabled = false;
  city.policy.stateEssentialSupplySharePct = 0;
  clearRegionRuins(state, city);
  zeroAllStocks(city);

  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.ruins = {
    steel: 5000,
    iron: 2000,
    fuel: 3000,
    rare: 1000,
    hitech: 500,
    water: 0,
    food: 0,
    credits: 1000,
    creditsCents: 100_000,
    maxTotal: 13500,
  };
  assert.equal(computeCitySubsistenceCapacity(state, city), 0, 'non-food/water ruins must give 0 capacity');

  // Seed food + water for exactly 500 people
  const needPerHead = getSubsistenceFoodWaterNeedPerHead();
  cityTile.ruins.food = needPerHead.foodPerHead * 500;
  cityTile.ruins.water = needPerHead.waterPerHead * 500;
  const cap500 = computeCitySubsistenceCapacity(state, city);
  assert.equal(cap500, 500);

  const cls = ensureCityClasses(city);
  cls.workers.pop = 10_000;
  cls.workers.walletCents = 500_000;
  cls.workers.investPoolCents = 0;
  cls.specialists.pop = 0;
  cls.elites.pop = 0;
  city.pop = 10_000;
  setPriv(city, 'food', 500);
  setPriv(city, 'water', 500);
  syncDisplayCreditsFromCents(state);

  const moneyBefore1 = sumAllMoneyCents(state);
  const sum1 = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.equal(sum1.driftCents, 0);
  assert.equal(sumAllMoneyCents(state), moneyBefore1 + (sum1.salvagedCreditsCents ?? 0));
  assert.ok((sum1.subsistenceCovered ?? 0) <= 500);
  assert.ok((cityTile.ruins?.food ?? 0) >= 0, 'ruins food must never go negative');
  assert.ok((cityTile.ruins?.water ?? 0) >= 0, 'ruins water must never go negative');

  // Now exhaust ruins food completely -> coverage must collapse to 0 immediately (no phantom smoothing).
  if (cityTile.ruins) {
    cityTile.ruins.food = 0;
  }
  const moneyBefore2 = sumAllMoneyCents(state);
  const popBefore2 = city.pop;
  const sum2 = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.equal(sum2.driftCents, 0);
  assert.equal(sumAllMoneyCents(state), moneyBefore2 + (sum2.salvagedCreditsCents ?? 0));
  assert.equal(sum2.subsistenceCovered, 0, 'exhausted ruins food must cut subsistenceCovered to 0 same turn');
  assert.equal(
    (sum2.subsistenceCovered ?? 0) + (sum2.marketWorkers ?? 0),
    popBefore2,
    'marketWorkers + subsistenceCovered must equal pre-demographics pop'
  );
});

// =============================================================================
// 3. Demand balance uses market population
// =============================================================================

test('P0.3: marketPop + subsistenceCovered === city.pop and demand balance scales strictly with marketPop', () => {
  const state = makeState(1004);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  city.pop = 10_000;
  city.subsistenceCovered = 3_000;
  const mp = getCityMarketPopulation(state, city);
  assert.equal(mp.marketPop + mp.subsistenceCovered, city.pop);
  assert.equal(mp.marketPop, 7_000);

  const balPartial = computeCityFullDemandBalance(state, city);
  city.subsistenceCovered = 0;
  const balFull = computeCityFullDemandBalance(state, city);
  assert.ok((balPartial.demand.food ?? 0) < (balFull.demand.food ?? 0), 'food demand must drop with subsistenceCovered');
  assert.ok((balPartial.demand.water ?? 0) < (balFull.demand.water ?? 0), 'water demand must drop with subsistenceCovered');
  assert.ok(
    Math.abs((balPartial.demand.food ?? 0) - (balFull.demand.food ?? 0) * 0.7) < 0.05,
    'food demand should scale linearly with marketPop ratio (0.7)'
  );
});

// =============================================================================
// 4. Public goods reserve & emergency sale below reserve
// =============================================================================

test('P0.4: computePublicOffer sells below default reserve only during emergency deficit when sellAboveStock is unset', () => {
  const state = makeState(1005);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  city.pop = 10_000;

  // Normal mode (no deficit): stock below default reserve -> offer 0.
  const normal = computePublicOffer({
    rule: { sellBalancePct: 100, sellAboveStock: null },
    pubStock: 5,
    pubNet: 0,
    city,
    resource: 'goods',
    allowEmergencyBelowReserve: false,
  });
  assert.equal(normal.pubOffer, 0, 'normal mode must preserve default reserve');
  assert.equal(normal.isEmergencyBelowReserve, false);

  // Emergency deficit with unset sellAboveStock -> allows selling below default reserve down to 0.
  const emergency = computePublicOffer({
    rule: { sellBalancePct: 0, sellAboveStock: null },
    pubStock: 5,
    pubNet: 0,
    city,
    resource: 'goods',
    allowEmergencyBelowReserve: true,
  });
  assert.equal(emergency.pubOffer, 5, 'emergency deficit with unset sellAboveStock must allow sale down to 0');
  assert.equal(emergency.isEmergencyBelowReserve, true);

  // Explicit player sellAboveStock is ALWAYS respected even in emergency deficit.
  const explicitFloor = computePublicOffer({
    rule: { sellBalancePct: 100, sellAboveStock: 4 },
    pubStock: 5,
    pubNet: 0,
    city,
    resource: 'goods',
    allowEmergencyBelowReserve: true,
  });
  assert.equal(explicitFloor.pubOffer, 1, 'explicit sellAboveStock must remain a hard floor during emergency');
  assert.equal(explicitFloor.isEmergencyBelowReserve, false);
});

// =============================================================================
// 5. Steel & coal chain without no_free_coal deadlock
// =============================================================================

test('P0.5: empty steel chain opens raw inputs before mill; no coal blocks mill cleanly; shared live coal allowed with summary', () => {
  const state = makeState(1006);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assets = [];
  state.assetConstructions = [];
  clearRegionRuins(state, city);
  zeroAllStocks(city);

  // Clear deposits in city region
  for (const t of state.tiles) {
    if (t.owner === faction || t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) {
      t.deposit = null;
    }
  }
  const steelSummary = {
    produced: {},
    consumed: {},
    deficits: { steel: 5 },
    lisGenerated: 100,
  } as unknown as CityTurnSummary;
  // No coal source -> canOpenChainedSector blocks steel_mill cleanly
  const gateNoCoal = canOpenChainedSector(state, city, 'steel_mill', undefined, steelSummary);
  assert.equal(gateNoCoal.ok, false);

  // Heating coal deficit alone plans coal / heating_plant without forcing steel_mill
  const planHeat = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
    summary: { produced: {}, consumed: {}, deficits: { coal: 10 } } as unknown as CityTurnSummary,
  });
  assert.equal(
    planHeat.chosen.some((o) => o.kind === 'open' && o.sector === 'steel_mill'),
    false,
    'heating coal deficit must not force opening steel_mill'
  );

  // Place live iron & coal assets connected to city with live coal output -> allowSharedCoal with summary lets steel_mill open.
  state.assets = [
    makeAsset('coal-1', city, 'coal', 10),
    makeAsset('iron-1', city, 'iron', 10),
  ];
  const liveCoalSummary = {
    produced: { coal: 10 },
    consumed: { coal: 10 },
    deficits: { steel: 5 },
    lisGenerated: 100,
  } as unknown as CityTurnSummary;
  const gateLive = canOpenChainedSector(state, city, 'steel_mill', undefined, liveCoalSummary);
  assert.equal(gateLive.ok, true, `expected steel_mill allowed with live iron+coal and summary, got ${gateLive.reason}`);
});

// =============================================================================
// 6. Exact maxAffordableStockUnits property test
// =============================================================================

test('P1.6: maxAffordableStockUnits satisfies calcCostCents(q, p) <= bal < calcCostCents(q + 1, p)', () => {
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const edgeCases: Array<[number, number]> = [
    [0, 1],
    [0, 100],
    [1, 1],
    [1, 3],
    [100, 101],
    [999, 7],
    [123456, 789],
    [10_000_000, 333],
    [STOCK_SCALE, 1],
    [STOCK_SCALE - 1, 1],
  ];
  for (let i = 0; i < 500; i++) {
    const bal = Math.floor(rand() * 5_000_000);
    const price = 1 + Math.floor(rand() * 20_000);
    edgeCases.push([bal, price]);
  }
  for (const [bal, price] of edgeCases) {
    const q = maxAffordableStockUnits(bal, price);
    assert.ok(q >= 0 && Number.isInteger(q), `q must be non-negative integer for bal=${bal}, price=${price}`);
    assert.ok(
      calcCostCents(q, price) <= bal,
      `overshoot: bal=${bal}, price=${price}, q=${q}, cost=${calcCostCents(q, price)}`
    );
    assert.ok(
      calcCostCents(q + 1, price) > bal,
      `undershoot: bal=${bal}, price=${price}, q=${q}, nextCost=${calcCostCents(q + 1, price)}`
    );
  }
});

// =============================================================================
// 7. Consumer goods factory expansion with 1 physical input
// =============================================================================

test('P1.7: single-input consumer_goods_factory bypasses low_input_ratio on goods deficit when steel is available; rejects when unavailable', () => {
  const state = makeState(1007);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  clearRegionRuins(state, city);
  zeroAllStocks(city);
  setPub(city, 'food', 500);
  setPub(city, 'water', 500);
  setPub(city, 'coal', 500);
  setPub(city, 'steel', 200);
  state.treasuryCents[faction] = 2_000_000;

  const factory = makeAsset('cgf-1', city, 'consumer_goods_factory', 2, {
    lastInputRatio: 0.4,
    lossStreak: 0,
  });
  state.assets = [
    makeAsset('solar-1', city, 'solar_panel', 50),
    makeAsset('hp-1', city, 'heating_plant', 40),
    factory,
  ];
  syncDisplayCreditsFromCents(state);

  const planAvail = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
    summary: { deficits: { goods: 10 } } as never,
  });
  const blockedLowInput = planAvail.rejected.some(
    (r) => r.id === `expand:${factory.id}` && r.reason === 'low_input_ratio'
  );
  assert.equal(blockedLowInput, false, 'acute goods deficit with stocked steel must bypass low_input_ratio');

  // Remove all steel stock and any steel producers/deposits -> must reject with input_unavailable.
  setPub(city, 'steel', 0);
  setPriv(city, 'steel', 0);
  for (const t of state.tiles) {
    t.deposit = null;
  }
  const planUnavail = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
    summary: { deficits: { goods: 10 } } as never,
  });
  assert.ok(
    planUnavail.rejected.some((r) => r.id === `expand:${factory.id}` && r.reason === 'input_unavailable'),
    'factory with unavailable single input must be rejected with input_unavailable'
  );
});

// =============================================================================
// 8. State ration & fresh claims internal settlement
// =============================================================================

test('P1.8: tradeStockAtomic settles self-seller internally and pays only fresh asset claims when mixed', () => {
  const state = makeState(1008);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  zeroAllStocks(city);
  state.treasuryCents[faction] = 0;

  const stateFarm = makeAsset('sf-1', city, 'farm', 10, {
    cashCents: 0,
    equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
  });
  state.assets = [stateFarm];

  // (a) Pure-state non-fresh stock settles internally with zero external cash even when treasury is 0.
  const fiveUnits = toStockUnits(5);
  setWarehouseQty(city, 'food', 'state', fiveUnits);
  syncDisplayCreditsFromCents(state);
  const moneyBeforeA = sumAllMoneyCents(state);
  const resPure = tradeStockAtomic(state, {
    cityId: city.id,
    resource: 'food',
    qtyUnitsFixed: fiveUnits,
    sellerKey: 'state',
    buyerWallet: { kind: 'state', faction },
    consume: true,
    unitPriceCents: 200,
    reason: 'test_pure_self_ration',
  });
  assert.equal(resPure.movedUnits, fiveUnits);
  assert.equal(resPure.externalPaidCents, 0, 'pure-state self-ration must not require external cash');
  assert.equal(resPure.internalCents, 1000, 'pure-state self-ration should settle internally');
  assert.equal(sumAllMoneyCents(state), moneyBeforeA, 'money supply must remain strictly conserved');

  // (b) Mixed stock (5 non-fresh + 5 fresh owned by asset:sf-1) with treasury = exact cost of 5 fresh (1000¢):
  // moves all 10 units, pays 1000¢ to asset:sf-1, settles 1000¢ internally, leaves 0 fresh claims.
  const tenUnits = toStockUnits(10);
  setWarehouseQty(city, 'food', 'state', tenUnits);
  const fresh = makeFreshOutputRegistry();
  recordFreshOutput(fresh, 'food', stateFarm.id, 'state', fiveUnits);
  state.treasuryCents[faction] = 1000;
  syncDisplayCreditsFromCents(state);
  const moneyBeforeB = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const resMixed = tradeStockAtomic(state, {
    cityId: city.id,
    resource: 'food',
    qtyUnitsFixed: tenUnits,
    sellerKey: 'state',
    buyerWallet: { kind: 'state', faction },
    consume: true,
    unitPriceCents: 200,
    reason: 'test_mixed_self_ration',
    ledger,
    freshOutput: fresh,
  });
  assert.equal(resMixed.movedUnits, tenUnits);
  assert.equal(resMixed.freshAssetPaidCents, 1000, 'fresh asset claim must be paid from treasury');
  assert.equal(resMixed.externalPaidCents, 1000, 'only the fresh portion requires external cash');
  assert.equal(resMixed.internalCents, 1000, 'non-fresh state share settles internally');
  assert.equal(stateFarm.cashCents, 1000, 'producing asset must receive fresh claim payment');
  assert.equal(getFreshClaimTotal(fresh, 'food', 'state'), 0, 'all fresh claims must be settled');
  assert.equal(sumAllMoneyCents(state), moneyBeforeB, 'money supply must remain strictly conserved');
});

test('P1.8: ration with empty treasury does not consume unpaid private fresh claims for free', () => {
  const state = makeState(1009);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  zeroAllStocks(city);
  state.treasuryCents[faction] = 0;

  const privFarm = makeAsset('pf-1', city, 'farm', 10, {
    cashCents: 0,
    equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
  });
  state.assets = [privFarm];
  const qtyUnits = toStockUnits(10);
  setWarehouseQty(city, 'food', 'workers', qtyUnits);
  const fresh = makeFreshOutputRegistry();
  recordFreshOutput(fresh, 'food', privFarm.id, 'workers', qtyUnits);
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);

  const res = tradeStockAtomic(state, {
    cityId: city.id,
    resource: 'food',
    qtyUnitsFixed: qtyUnits,
    sellerKey: 'workers',
    buyerWallet: { kind: 'state', faction },
    consume: true,
    unitPriceCents: 200,
    reason: 'test_empty_treasury_private_fresh',
    freshOutput: fresh,
  });
  assert.equal(res.movedUnits, 0, 'empty treasury must never expropriate unpaid private fresh claims');
  assert.equal(getFreshClaimTotal(fresh, 'food', 'workers'), qtyUnits, 'private fresh claims must stay intact');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must remain conserved');
});

// =============================================================================
// 9. Auto-pause hysteresis for vital assets
// =============================================================================

test('P1.9: auto-resume cooldown lasts 2 turns and sole vital assets are protected against full pause', () => {
  const state = makeState(1010);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  state.turn = 10;

  const water = makeAsset('w-only', city, 'water', 5, { lastAutoResumedTurn: 10 });
  const heat = makeAsset('h-only', city, 'heating_plant', 5);
  state.assets = [water, heat];

  assert.equal(ASSET_AUTO_PAUSE_COOLDOWN_TURNS, 2);
  assert.equal(isAssetInAutoResumeCooldown(state, water), true, 'turn 10 after resume on turn 10 is in cooldown');
  state.turn = 11;
  assert.equal(isAssetInAutoResumeCooldown(state, water), true, 'turn 11 after resume on turn 10 is in cooldown');
  state.turn = 12;
  assert.equal(isAssetInAutoResumeCooldown(state, water), false, 'turn 12 exits 2-turn cooldown');

  assert.equal(isOnlyExistingOrConstructingVitalSource(state, city, water), true);
  assert.equal(isOnlyExistingOrConstructingVitalSource(state, city, heat), true);

  // Adding a second water source means neither is sole anymore.
  const water2 = makeAsset('w-2', city, 'water', 5);
  state.assets.push(water2);
  assert.equal(isOnlyExistingOrConstructingVitalSource(state, city, water), false);

  // Run several turns with sole energy/water source under tight cash: must not stay permanently loss-paused.
  state.assets = [
    makeAsset('sole-water', city, 'water', 5, { cashCents: 0 }),
    makeAsset('sole-solar', city, 'solar_panel', 5, { cashCents: 0 }),
  ];
  zeroAllStocks(city);
  let prevPaused = false;
  let flips = 0;
  for (let i = 0; i < 6; i++) {
    state.turn += 1;
    const sum = runCityPropertyTurn(state, city, { allowAIExpansion: false });
    assert.equal(sum.driftCents, 0);
    const w = state.assets.find((a) => a.id === 'sole-water')!;
    const curPaused = Boolean(w.paused);
    if (i > 0 && curPaused !== prevPaused) flips++;
    prevPaused = curPaused;
  }
  assert.ok(flips <= 2, `sole vital asset must not ping-pong pause/resume (flips=${flips})`);
});
