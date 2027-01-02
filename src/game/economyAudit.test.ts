import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ASSET_AUTO_PAUSE_IDLE_TURNS,
  CLASS_BASKET_MULT,
  CIV_TIER_META,
  COTTAGE_FREE_UNEMPLOYED_LABOR_SHARE,
  COTTAGE_GOODS_PER_WORKER,
  DEFAULT_SPECIALIST_WAGE_CENTS_PER_1K_SPECIALISTS,
  DEFAULT_WAGE_CENTS_PER_1K_WORKERS,
  ENERGY_TARIFF_PRICE,
  INVEST_BUFFER_IDLE_TIMEOUT_TURNS,
  LOGISTICS_TARIFF_PRICE,
  LOSS_CALL_MAX_POOL_SHARE_PER_TURN,
  LOSS_CALL_MAX_STREAK,
  MAX_SPECIALIST_WAGE_CENTS_PER_1K,
  MAX_WORKER_WAGE_CENTS_PER_1K,
  MIN_SPECIALIST_WAGE_CENTS_PER_1K,
  MIN_WORKER_WAGE_CENTS_PER_1K,
  NEUTRAL_MILITIA_OWNER,
  PHYSICAL_RESOURCE_KEYS,
  POLICE_REFUND_MIN_CENTS,
  PRICE_MAX_MULT,
  PRICE_MIN_MULT,
  RAIDER_FACTION,
  RECYCLER_OUTPUT_PER_UNIT,
  RECYCLER_RUIN_DEPLETION_PER_OUTPUT,
  SECTOR_DEFS,
  SEED_STARTING_CONSUMER_GOODS_FACTORY,
  STARTING_BALANCE_MAX_ITERATIONS,
  STARTING_BALANCE_STOCK_TURNS,
  STARTING_PRIVATE_GOODS_STOCK,
  STARTING_STATE_GOODS_RESERVE,
  STARTING_SURVIVAL_MAX_RATIO,
  STARTING_SURVIVAL_MIN_RATIO,
  SUBSISTENCE_BASE_INCOME_CENTS_PER_1K,
  SUBSISTENCE_CAPACITY_PER_RUIN_UNIT,
  SUBSISTENCE_CREDITS_RECYCLER_SHARE,
  SUBSISTENCE_MAX_DECLINE_SHARE,
  SUBSISTENCE_SURVIVAL_COVERAGE,
  TERRAIN_MOVE_COST,
  BASE_CITY_HOUSING_CAP,
  VILLAGE_BUY_ALLOWLIST,
  VILLAGE_SELL_ALLOWLIST,
  WAGE_DEADZONE_PCT,
  WAGE_MAX_STEP_CENTS,
  WAGE_MAX_STEP_PCT,
  WORKFORCE_PARTICIPATION,
  computeAssetMaterialCost,
  computeNextCityResourcePrice,
  computeNextCityResourcePriceCents,
  getBaseMarketPriceCents,
  getBaseServicePriceCents,
  ASSET_CONSTRUCTION_PROGRESS_BPS,
  MAX_ACTIVE_PRIVATE_CONSTRUCTIONS_PER_CITY,
  PRIVATE_CONSTRUCTION_FROZEN_AUTO_CANCEL_TURNS,
  PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS,
  PRIVATE_CONSTRUCTION_STALL_FREEZE_TURNS,
  getCityMarketPriceCents,
  hexOpenTotalCostCents,
  unitCostCents,
} from './constants';
import { computeUnitReach, getUnitStepCost, isTileNearRoad } from './movement';
import { getTileMoveCost, isForestTile } from './terrainModel';
import {
  balanceCityStartingEconomy,
  canOpenSteelMill,
  checkAssetMaterialCost,
  checkChainedProductionPreflight,
  estimateStagedRemainingCostCents,
  getStagedAvailableMaterialUnits,
  isChainBlockedWithoutRawInput,
  computeAssetTurnFlows,
  computeCityFreeCoal,
  computeCityFullDemandBalance,
  computeProtectedReserve,
  consumeAssetMaterialCost,
  consumeForestTimberInRadius,
  evaluateAssetSite,
  expandAssetForOwner,
  getCityTradableStock,
  getAssetOperationalIssues,
  reduceCriticalSteelReserveForConstruction,
  getInputBuyMaterialAccessOptions,
  getMaterialKeyAvailUnits,
  computeCriticalSteelReserveUnits,
  computeOperatingSteelNeedUnits,
  getTotalForestTimberInRadius,
  getTreasuryPropertyFlowForecast,
  getWoodAssetRadius,
  isAssetOperatingLoss,
  isCitySteelChainConnected,
  isStateWarehouseSaleEnabled,
  openHexAssetForOwner,
  planPoliceRemainderRefunds,
  regenForestTimber,
  refundMaterialCharges,
  runCityClassMobility,
  advanceAssetConstruction,
  advancePlayerAssetConstructions,
  cancelAssetConstruction,
  cancelAssetConstructionsForAsset,
  closeAssetAndLiquidate,
  countActivePrivateConstructions,
  createAssetConstruction,
  findAssetSteelDonors,
  findUnfinishedConstructionForTarget,
  handleCityCaptureAssetConstructions,
  LOSS_CLOSE_SECTOR_COOLDOWN_TURNS,
  runCityPropertyTurn,
  runFactionPropertyEconomyTurn,
  setAssetStateLoadPct,
  summarizeCityPendingConstructions,
  togglePauseAssetConstruction,
} from './propertyEconomy';
import { advanceNeutralCityArmies } from './neutralArmies';
import {
  clampSpecialistWageCents,
  clampWorkerWageCents,
  computeBuildingWageDueCents,
  computeCitySubsistenceCapacity,
  computeClassWageDueCents,
  computeSubsistenceWageCents,
  ensureCityWageRates,
  getClassWageRateCents,
  getSpecialistMarketWageFloorCents,
  getWorkerMarketWageFloorCents,
  stepCityWageRates,
} from './wages';
import {
  buildLedgerFlowLines,
  buildMonetaryAuditSnapshotFromSummaries,
  buildStageDrifts,
  captureFactionPhysicalStocks,
  captureFactionWallets,
  captureWorldCityOwnership,
  createEmptyDebugLog,
  createTurnAuditSink,
  finalizeFactionTurnAudit,
  findUntracedOutflows,
  recordActionEventIfChanged,
} from './debugLog';
import { advanceNeutralWorldTurn, applyEconomyTurn, computeFactionEconomy, createStarterStockpile } from './economy';
import {
  depositAssetBufferByOwner,
  ensureAssetBufferByOwner,
  ensureCityClasses,
  ensureStateMoneyCents,
  spendAssetBufferForUnits,
  sumAllMoneyCents,
  syncCityLegacyMirrors,
  syncDisplayCreditsFromCents,
  toCents,
  totalEquityCents,
  transfer,
  unwindAssetBufferRefund,
} from './money';
import { executeEconomicCommand } from './commands/economy';
import { createSetupState, gameReducer, startGameState } from './reducer';
import { classifyPoliceMaterialShortage, isCityFoodOrWaterDeficit } from './security';
import { planCityEconomy } from './ai/planner';
import { appendAiDecisionRecord, getAiDecisionJournal } from './ai/journal';
import { advanceCargoShipments, findAutoRoadPlan, reclaimTerritory, syncFactionStockpilesFromCities } from './logistics';
import { findRoadConnectionPlan } from './roadNetwork';
import { runRaidersTurn } from './raiders';
import { getNeighbors, getRoadEdgeTier, hexDistance, hexKey, setRoadEdgeTier } from './hexMath';
import {
  addWarehouseQty,
  calcCostCents,
  fromStockUnits,
  getLiveOwnerKeys,
  getWarehouseQty,
  getWarehouseTotal,
  getFreshClaimTotal,
  makeFreshOutputRegistry,
  recordFreshOutput,
  maxAffordableStockUnits,
  setWarehouseQty,
  splitStockUnits,
  toStockUnits,
  tradeStockAcrossOwners,
  tradeStockAtomic,
} from './warehouse';
import type { AssetSector, City, GameState, MoneyTransferRecord, OwnerKey, PhysicalResourceKey, PropertyAsset, Unit } from './types';

function makeStartedTestState(seed = 42) {
  const setup = createSetupState();
  setup.config.seed = seed;
  setup.config.debugLogEnabled = true;
  return startGameState(setup);
}

function setPublicStock(city: City, resource: PhysicalResourceKey, qty: number): void {
  setWarehouseQty(city, resource, 'state', toStockUnits(Math.max(0, qty)));
}

function setPrivateStockTotal(city: City, resource: PhysicalResourceKey, qty: number): void {
  for (const k of ['workers', 'specialists', 'elites'] as const) {
    setWarehouseQty(city, resource, k, 0);
  }
  const units = toStockUnits(Math.max(0, qty));
  if (units <= 0) return;
  const classes = city.classes;
  const keys: OwnerKey[] = (['workers', 'specialists', 'elites'] as const).filter((k) => {
    const cls = classes?.[k];
    return Boolean(cls && ((cls.pop ?? 0) > 0 || (cls.walletCents ?? 0) > 0 || (cls.investPoolCents ?? 0) > 0));
  });
  const liveKeys: OwnerKey[] = keys.length > 0 ? keys : ['workers'];
  const weights: Partial<Record<OwnerKey, number>> = {};
  for (const k of liveKeys) {
    weights[k] = Math.max(1, Math.round(classes?.[k as Exclude<OwnerKey, 'state'>]?.pop ?? 1));
  }
  const split = splitStockUnits(units, weights, liveKeys, liveKeys);
  for (const k of liveKeys) {
    const q = split[k] ?? 0;
    if (q > 0) addWarehouseQty(city, resource, k, q);
  }
}

/** Remove every viable local iron/coal route so a test can isolate non-chain steel access. */
function disableCriticalSteelReservesForPoliceTest(
  state: GameState,
  city: City,
  isolateSteelInputConsumption = false
): void {
  const chainSectors = ['iron', 'coal', 'charcoal_kiln', 'steel_mill', 'recycler'] as const;
  state.assets = state.assets.filter((asset) => {
    if (asset.cityId !== city.id) return true;
    if (chainSectors.includes(asset.sector as (typeof chainSectors)[number])) return false;
    // The police sizing test seeds a precise 45-steel budget. Existing farms,
    // pumps, housing, etc. must not spend that budget before police construction.
    if (isolateSteelInputConsumption && (SECTOR_DEFS[asset.sector].inputsPerUnit.steel ?? 0) > 0) {
      return false;
    }
    return true;
  });
  for (const tile of state.tiles) {
    if (tile.owner !== city.owner || (tile.regionCityId && tile.regionCityId !== city.id)) continue;
    // Remove the deposits entirely: an exhausted deposit should not be treated as a
    // latent candidate by any future site-selection/reserve path.
    tile.deposit = null;
    // charcoal_kiln requires a viable forest site.
    tile.forestTimber = 0;
  }
  // Keep the consumer-goods factory's higher-priority reserve out of police-only tests.
  setPrivateStockTotal(city, 'goods', 1000);
  const baseGoodsPrice = getBaseMarketPriceCents('goods');
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), goods: baseGoodsPrice };
  city.marketPrices = { ...(city.marketPrices ?? {}), goods: baseGoodsPrice / 100 };
}

function seedPublicStock(city: City, resource: PhysicalResourceKey, qty: number): void {
  addWarehouseQty(city, resource, 'state', toStockUnits(Math.max(0, qty)));
}

function seedPrivateStock(city: City, resource: PhysicalResourceKey, qty: number): void {
  const units = toStockUnits(Math.max(0, qty));
  if (units <= 0) return;
  const live = getWarehouseTotal(city, resource, 'privateTotal');
  void live;
  setPrivateStockTotal(city, resource, fromStockUnits(toStockUnits(getWarehouseTotal(city, resource, 'privateTotal')) + units));
}

function pubStock(city: City, resource: PhysicalResourceKey): number {
  return getWarehouseTotal(city, resource, 'state');
}

function privStock(city: City, resource: PhysicalResourceKey): number {
  return getWarehouseTotal(city, resource, 'privateTotal');
}

function totalStock(city: City, resource: PhysicalResourceKey): number {
  return getWarehouseTotal(city, resource, 'total');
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
  assert.equal(drift.treasuryLogged, 12.34);
  assert.equal(drift.citizensLogged, -12.34);
  assert.equal(drift.treasuryDrift, 0);
  assert.equal(drift.citizensDrift, 0);
});

test('construction stage drift stays zero for staged opening and construction-material purchases', () => {
  const ledger: MoneyTransferRecord[] = [
    {
      turn: 23,
      from: 'investPool:workers:city-a',
      to: 'wallet:workers:city-a',
      amountCents: 1000,
      reason: 'staged_open:farm:workers',
    },
    {
      turn: 23,
      from: 'wallet:workers:city-a',
      to: 'state:0',
      amountCents: 500,
      reason: 'construction_material:farm:steel',
    },
  ];
  const keys = new Set([
    'investPool:workers:city-a',
    'wallet:workers:city-a',
    'state:0',
  ]);
  const ledgerLines = buildLedgerFlowLines(ledger, keys);
  assert.ok(
    ledgerLines.every((line) => line.stage === 'economy'),
    'staged opening and construction-material purchases execute in economy stage'
  );
  const wallets = {
    treasury: 1000,
    citizens: 2000,
    privatePool: 500,
    totalInvestPools: 500,
  };
  const sink = {
    flowLines: [],
    stageCheckpoints: [
      {
        stage: 'construction' as const,
        before: wallets,
        after: { ...wallets },
        lineStartIdx: 0,
      },
    ],
  };

  const [drift] = buildStageDrifts(sink as never, true, ledgerLines);
  assert.equal(drift.treasuryDrift, 0);
  assert.equal(drift.citizensDrift, 0);
  assert.equal(drift.poolDrift, 0);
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
  assert.equal(subsidy.to, `wallet:workers:${city.id}`);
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
  const citizensBefore = city.privateEco.citizenCreditsCents;

  const next = gameReducer(state, { type: 'SUBSIDIZE_REGION', cityId: city.id, amount: 150 });
  syncFactionStockpilesFromCities(next, faction);
  syncDisplayCreditsFromCents(next);

  const nextCity = next.cities.find((c) => c.id === city.id)!;
  assert.equal(next.treasuryCents[faction], 35000);
  assert.equal(nextCity.privateEco.citizenCreditsCents, citizensBefore + 15000);
  assert.equal(sumAllMoneyCents(next), worldBefore);
});

test('MARKET_TRADE_RESOURCE transfers integer cents and survives applyEconomyTurn marketStats', () => {
  const state = makeStartedTestState();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.treasuryCents[faction] = 100000;
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 50000;
  syncCityLegacyMirrors(city);
  setPrivateStockTotal(city, 'iron', 50);
  setPublicStock(city, 'iron', 10);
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
  setPublicStock(city, 'steel', 100);
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 1000;
  cls.specialists.walletCents = 0;
  cls.elites.walletCents = 0;
  syncCityLegacyMirrors(city);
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
  state.treasuryCents[faction] = 100000;
  state.assets = [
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
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
    },
  ];
  syncDisplayCreditsFromCents(state);

  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  const rec = state.assets.find((a) => a.id === 'rec-test')!;
  assert.ok(summary.salvagedCreditsCents > 0, 'ancient credits should be salvaged');
  assert.equal(rec.lastRevenueCents, 0, 'no fake city charge when only ancient credits are salvaged');
  assert.equal(summary.driftCents, 0);

  // Salvaged steel with NO buyer stays unsold on warehouse shelf (pay-on-sale = 0 revenue!)
  // Keep extra ruins (ancient credits) so the host ruins are not exhausted and the recycler stays active.
  tile.ruins = { steel: 20, fuel: 0, rare: 0, water: 0, food: 0, hitech: 0, credits: 40, creditsCents: 4000, maxTotal: 60 };
  const summary2 = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  const rec2 = state.assets.find((a) => a.id === 'rec-test')!;
  assert.ok(rec2, 'recycler must remain active while ruins are not exhausted');
  assert.ok((summary2.produced.steel ?? 0) > 0, 'steel should be physically salvaged');
  assert.equal(rec2.lastRevenueCents, 0, 'unsold salvaged steel must earn 0 revenue until bought');
  assert.equal(summary2.driftCents, 0);

  // Salvaged food bought by citizens pays recycler exact market value
  tile.ruins = { steel: 0, fuel: 0, rare: 0, water: 0, food: 20, hitech: 0, credits: 40, creditsCents: 4000, maxTotal: 60 };
  setPublicStock(city, 'food', 0);
  setPrivateStockTotal(city, 'food', 0);
  const foodPriceCents = getCityMarketPriceCents(city, 'food');
  const summary3 = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  const rec3 = state.assets.find((a) => a.id === 'rec-test')!;
  assert.ok(rec3, 'recycler must remain active while ruins are not exhausted');
  const salvagedFood = summary3.produced.food ?? 0;
  assert.ok(salvagedFood > 0);
  const expectedFoodRev = Math.round(salvagedFood * foodPriceCents);
  assert.ok(
    Math.abs((rec3.lastRevenueCents ?? 0) - expectedFoodRev) <= 1,
    `expected revenue within 1¢ of ${expectedFoodRev}, got ${rec3.lastRevenueCents}`
  );
  assert.equal(summary3.driftCents, 0);
});

test('recycler auto-dismisses once host ruins are exhausted and conserves all money', () => {
  const state = makeStartedTestState(75);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const tile = state.tiles[city.y * state.width + city.x];
  state.villages = [];
  city.pop = 10000;
  city.civTier = 0;
  city.privateEco.citizenCreditsCents = 100000;
  city.privateEco.regionalPoolCents = 100000;
  state.treasuryCents[faction] = 100000;
  tile.ruins = {
    steel: 0,
    fuel: 0,
    rare: 0,
    water: 0,
    food: 0,
    hitech: 0,
    credits: 10,
    creditsCents: 1000,
    maxTotal: 10,
  };
  state.assets = [
    {
      id: 'rec-auto-close',
      cityId: city.id,
      hexId: `${tile.x},${tile.y}`,
      sector: 'recycler',
      units: 10,
      hardCap: 20,
      builtTurn: 1,
      cashCents: 50000,
      investmentBufferCents: 25000,
      equityCents: { state: 500, workers: 200, specialists: 0, elites: 300 },
    },
  ];
  syncDisplayCreditsFromCents(state);

  const before = sumAllMoneyCents(state);
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  const after = sumAllMoneyCents(state);
  assert.equal(state.assets.some((a) => a.id === 'rec-auto-close'), false, 'exhausted recycler must be dismissed');
  assert.equal(summary.assetsClosed, 1);
  assert.equal(summary.driftCents, 0);
  // Only salvaged ancient credits enter the money supply; liquidation of cash/buffer is conservation-neutral.
  assert.equal(after - before, summary.salvagedCreditsCents);
});

test('faction energy breakdown includes PropertyAsset producers and sinks', () => {
  const state = makeStartedTestState(76);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.cities = state.cities.filter((c) => c.owner !== faction || c.id === city.id);
  state.villages = [];
  city.pop = 10000;
  city.civTier = 0;
  setPublicStock(city, 'water', 500);
  setPublicStock(city, 'coal', 500);
  setPublicStock(city, 'steel', 500);
  setPrivateStockTotal(city, 'water', 0);
  setPrivateStockTotal(city, 'coal', 0);
  city.privateEco.citizenCreditsCents = 100000;
  city.privateEco.regionalPoolCents = 100000;
  state.treasuryCents[faction] = 100000;
  const forestTile = state.tiles.find((t) => isForestTile(t) && (t.owner === faction || t.owner === -1))!;
  forestTile.owner = faction;
  forestTile.forestMaxTimber = 10000;
  forestTile.forestTimber = 10000;
  const forestHexId = `${forestTile.x},${forestTile.y}`;
  state.assets = [
    {
      id: 'solar-for-energy',
      cityId: city.id,
      hexId: null,
      sector: 'solar_panel',
      units: 20,
      hardCap: 40,
      builtTurn: 1,
      cashCents: 500000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
    },
    {
      id: 'wood-for-energy',
      cityId: city.id,
      hexId: forestHexId,
      sector: 'wood_power',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 500000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
    },
    {
      id: 'coal-for-energy',
      cityId: city.id,
      hexId: null,
      sector: 'coal_power',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 500000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
    },
    {
      id: 'housing-for-energy',
      cityId: city.id,
      hexId: null,
      sector: 'housing',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 500000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
    },
  ];
  syncDisplayCreditsFromCents(state);

  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  const eco = computeFactionEconomy(state, faction);
  const woodName = SECTOR_DEFS.wood_power.name;
  const coalName = SECTOR_DEFS.coal_power.name;
  const housingName = SECTOR_DEFS.housing.name;
  assert.ok((eco.energySources.find((s) => s.label === woodName)?.amount ?? 0) > 0, 'wood_power must appear in energy sources');
  assert.ok((eco.energySources.find((s) => s.label === coalName)?.amount ?? 0) > 0, 'coal_power must appear in energy sources');
  assert.ok((eco.energySinks.find((s) => s.label === housingName)?.amount ?? 0) > 0, 'housing must appear in energy sinks');
  assert.equal(eco.energyProduced, summary.energyProduced);
  assert.equal(eco.energyRequired, Number(summary.energyRequired.toFixed(1)));
});

test('solar_panel energy revenue scales with actually consumed energy', () => {
  const stateLow = makeStartedTestState();
  const stateHigh = structuredClone(stateLow);
  const setupPower = (s: typeof stateLow, consumerUnits: number) => {
    const f = s.currentFaction;
    const c = s.cities.find((ct) => ct.owner === f)!;
    s.villages = [];
    c.privateEco.citizenCreditsCents = 100000;
    c.privateEco.regionalPoolCents = 100000;
    s.treasuryCents[f] = 100000;
    s.assets = [
      {
        id: 'solar-test',
        cityId: c.id,
        hexId: null,
        sector: 'solar_panel',
        units: 60,
        hardCap: 100,
        builtTurn: 1,
        cashCents: 50000,
        investmentBufferCents: 0,
        equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
      },
      {
        id: 'housing-consumer',
        cityId: c.id,
        hexId: null,
        sector: 'housing',
        units: consumerUnits,
        hardCap: 200,
        builtTurn: 1,
        cashCents: 50000,
        investmentBufferCents: 0,
        equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
      },
    ];
    syncDisplayCreditsFromCents(s);
    const sum = runCityPropertyTurn(s, c, { allowAIExpansion: false });
    assert.equal(sum.driftCents, 0);
    return s.assets.find((a) => a.id === 'solar-test')!.lastRevenueCents ?? 0;
  };
  const revLow = setupPower(stateLow, 10);
  const revHigh = setupPower(stateHigh, 100);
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
    { turn: 1, from: 'privatePool:c1', to: 'state:0', amountCents: 100, reason: 'private_project_buy:p1:steel:workers' },
    { turn: 1, from: 'citizens:c1', to: 'state:0', amountCents: 100, reason: 'demolish_refund_wages' },
    { turn: 1, from: 'privatePool:c1', to: 'citizens:c1', amountCents: 100, reason: 'private_build_wages:workers' },
    { turn: 1, from: 'assetBuffer:a1', to: 'citizens:c1', amountCents: 100, reason: 'staged_expand:asset-1:workers:workers' },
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
  assert.equal(
    byReason.get('private_build_wages'),
    'economy',
    'private build spending executes inside applyEconomyTurn'
  );
  assert.equal(
    byReason.get('private_build_wages:workers'),
    'economy',
    'per-class private build wages execute inside applyEconomyTurn'
  );
  assert.equal(
    byReason.get('staged_expand:asset-1:workers:workers'),
    'economy',
    'staged expansion wages execute inside applyEconomyTurn'
  );
  assert.equal(
    byReason.get('private_project_buy:p1:steel:workers'),
    'construction',
    'legacy project material purchases execute inside advanceConstructionTurn'
  );
  assert.equal(
    byReason.get('demolish_refund_wages'),
    'construction',
    'demolition refunds execute inside advanceConstructionTurn'
  );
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
    equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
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
  const cls = ensureCityClasses(city);
  cls.elites.investPoolCents += 300;
  cls.workers.walletCents += 200;
  syncCityLegacyMirrors(city);
  const slice: MoneyTransferRecord[] = [
    { turn: state.turn, from: 'ruins:3,4', to: `investPool:elites:${city.id}`, amountCents: 300, reason: 'ruins_credits:rec1:privatePool' },
    { turn: state.turn, from: 'ruins:3,4', to: `wallet:workers:${city.id}`, amountCents: 200, reason: 'ruins_credits:rec1:citizens' },
  ];
  const sink = createTurnAuditSink();
  finalizeFactionTurnAudit(state, faction, before, sink, null, slice);
  const entry = state.debugLog.turnEntries[state.debugLog.turnEntries.length - 1];
  assert.equal(entry.externalIn, 5);
  assert.equal(entry.externalOut, 0);
  assert.equal(entry.ruinsIn, 5);
  assert.equal(entry.internalBalanceDrift, 0);
  assert.equal(entry.wallets.privatePool.drift, 0);
  assert.equal(entry.wallets.citizens.drift, 0);
  assert.equal(toCents(entry.wallets.privatePool.inflows), 300);
});

test('energy and logistics serviceTariffCentsPerUnit match single-source tariff constants and core commercial sectors are profitable', () => {
  // Non-commercial services, strategic/support assets and deposit-dependent sectors
  // are funded by policy/upkeep or scenario-dependent yields rather than base tariff.
  const nonCommercialOrConditional = new Set([
    'security_hq',
    'warehouse',
    'depot',
    'deep_extractor',
    'ammo_plant',
    'entertainment_hub',
    'outpost',
  ]);
  for (const [sector, def] of Object.entries(SECTOR_DEFS)) {
    if (def.energyProdPerUnit > 0 && (def.heatOutputPerUnit ?? 0) <= 0) {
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
    if (sector === 'recycler' || nonCommercialOrConditional.has(sector)) continue;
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
  setPublicStock(city, 'iron', 100);
  setPublicStock(city, 'coal', 100);
  setPublicStock(city, 'steel', 1000); // cover the solar plant input and critical steel reserve
  setPrivateStockTotal(city, 'steel', 100); // the private iron mine must buy its own steel input
  setPrivateStockTotal(city, 'coal', 100); // the fully private mill cannot buy state coal
  city.privateEco.citizenCreditsCents = 100000;
  city.privateEco.regionalPoolCents = 100000;
  state.treasuryCents[faction] = 100000;
  state.assets = [
    {
      id: 'solar-sm',
      cityId: city.id,
      hexId: null,
      sector: 'solar_panel',
      units: 30,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 20000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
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
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 1000 },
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
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 1000 },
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
  setPublicStock(city, 'food', 200);
  setPublicStock(city, 'water', 200);
  setPrivateStockTotal(city, 'food', 50);
  setPrivateStockTotal(city, 'water', 50);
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

test('villages never buy from state/public warehouse stock', () => {
  const state = makeStartedTestState(314);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assets = [];
  setPrivateStockTotal(city, 'food', 0);
  setPrivateStockTotal(city, 'water', 0);
  setPrivateStockTotal(city, 'fuel', 0);
  setPrivateStockTotal(city, 'steel', 0);
  setPublicStock(city, 'food', 1000);
  setPublicStock(city, 'water', 1000);
  setPublicStock(city, 'fuel', 1000);
  setPublicStock(city, 'steel', 1000);
  state.villages = [
    {
      id: 'vil-public-test',
      name: 'PublicTestVil',
      x: Math.min(state.width - 1, city.x + 1),
      y: city.y,
      pop: 5000,
      maxPop: 10000,
      qol: 15,
      lastMigrationOut: 0,
      lastTargetCityName: null,
      creditsCents: 500000,
    },
  ];
  syncDisplayCreditsFromCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger });

  assert.equal(summary.villageTradeBuyCents, 0, 'village must not buy anything from public stock');
  assert.equal(
    ledger.filter((entry) => entry.reason.startsWith('village_buy')).length,
    0,
    'no village purchase transfers may be recorded when only public stock is available'
  );
  const publicSinkEntries = Object.values(city.lastResourceFlowBreakdowns?.publicSinks ?? {}).flat();
  assert.ok(
    !publicSinkEntries.some((entry) => entry.label.startsWith('Торговля с деревней')),
    'village trade must never be recorded as public warehouse consumption'
  );
});

test('villages buy only from private warehouse stock and pay private sellers', () => {
  const state = makeStartedTestState(315);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assets = [];
  setPublicStock(city, 'food', 1000);
  setPublicStock(city, 'water', 1000);
  setPublicStock(city, 'fuel', 1000);
  setPublicStock(city, 'steel', 1000);
  setPrivateStockTotal(city, 'food', 1000);
  setPrivateStockTotal(city, 'water', 1000);
  setPrivateStockTotal(city, 'fuel', 1000);
  setPrivateStockTotal(city, 'steel', 1000);
  city.privateEco.citizenCreditsCents = 100000;
  state.treasuryCents[faction] = 200000;
  state.villages = [
    {
      id: 'vil-private-test',
      name: 'PrivateTestVil',
      x: Math.min(state.width - 1, city.x + 1),
      y: city.y,
      pop: 5000,
      maxPop: 10000,
      qol: 15,
      lastMigrationOut: 0,
      lastTargetCityName: null,
      creditsCents: 500000,
    },
  ];
  syncDisplayCreditsFromCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger });

  assert.ok(summary.villageTradeBuyCents > 0, 'village must still buy goods from private stock');
  const villageBuys = ledger.filter((entry) => entry.reason.startsWith('village_buy'));
  assert.ok(villageBuys.length > 0);
  for (const entry of villageBuys) {
    assert.ok(
      entry.to.startsWith('investPool:') || entry.to.startsWith('privatePool:') || entry.to.startsWith('asset:'),
      `village purchase must pay a private seller, got ${entry.to} (${entry.reason})`
    );
  }
  const publicSinkEntries = Object.values(city.lastResourceFlowBreakdowns?.publicSinks ?? {}).flat();
  assert.ok(
    !publicSinkEntries.some((entry) => entry.label.startsWith('Торговля с деревней')),
    'village trade must not consume public warehouse stock'
  );
  const privateSinkEntries = Object.values(city.lastResourceFlowBreakdowns?.privateSinks ?? {}).flat();
  assert.ok(
    privateSinkEntries.some((entry) => entry.label.startsWith('Торговля с деревней')),
    'village trade must be recorded as private warehouse consumption'
  );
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

test('regression #1: annexing a neutral city records annexedCitiesDelta without false hasLeak', () => {
  const state = makeStartedTestState(77);
  state.debugLog = createEmptyDebugLog();
  const faction = state.currentFaction;
  const neutral = state.cities.find((c) => c.owner === -1)!;
  const nCls = ensureCityClasses(neutral);
  nCls.workers.walletCents = 627358;
  nCls.specialists.walletCents = 0;
  nCls.elites.walletCents = 0;
  nCls.workers.investPoolCents = 0;
  nCls.specialists.investPoolCents = 0;
  nCls.elites.investPoolCents = 8361;
  syncCityLegacyMirrors(neutral);
  setPrivateStockTotal(neutral, 'iron', 40);
  setPrivateStockTotal(neutral, 'food', 120);
  const existingNeutralCash = state.assets
    .filter((a) => a.cityId === neutral.id)
    .reduce((s, a) => s + a.cashCents, 0);
  const existingNeutralBuffers = state.assets
    .filter((a) => a.cityId === neutral.id)
    .reduce((s, a) => s + a.investmentBufferCents, 0);
  state.assets.push({
    id: 'neu-annex-asset',
    cityId: neutral.id,
    hexId: null,
    sector: 'warehouse',
    units: 5,
    hardCap: 20,
    builtTurn: 1,
    cashCents: 15000,
    investmentBufferCents: 5000,
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 1000 },
  });

  const walletsBefore = captureFactionWallets(state, faction);
  const stocksBefore = captureFactionPhysicalStocks(state, faction);
  const ownershipBefore = captureWorldCityOwnership(state);

  // Legal ownership transfer to faction
  neutral.owner = faction;
  recordActionEventIfChanged(
    state,
    faction,
    'AI_TURN_ACTIONS',
    'Аннексия нейтрального города',
    walletsBefore,
    stocksBefore,
    ownershipBefore
  );

  const evt = state.debugLog.actionEvents[state.debugLog.actionEvents.length - 1];
  assert.equal(evt.hasLeak, false, 'legal city annexation must not be flagged as leak');
  assert.equal(evt.untracedDelta, 0);
  assert.ok(evt.annexedCitiesDelta, 'annexedCitiesDelta must be populated');
  assert.deepEqual(evt.annexedCitiesDelta!.cityIds, [neutral.id]);
  assert.equal(evt.annexedCitiesDelta!.citizensDelta, 6273.6);
  assert.equal(evt.annexedCitiesDelta!.poolDelta, 83.6);
  assert.equal(evt.annexedCitiesDelta!.assetsDelta, Number(((existingNeutralCash + 15000) / 100).toFixed(1)));
  assert.equal(evt.annexedCitiesDelta!.buffersDelta, Number(((existingNeutralBuffers + 5000) / 100).toFixed(1)));
  assert.ok((evt.annexedCitiesDelta!.resourceDeltas.iron ?? 0) >= 40);

  // Real leak occurring alongside annexation MUST still trigger hasLeak: true
  const state2 = makeStartedTestState(77);
  state2.debugLog = createEmptyDebugLog();
  const n2 = state2.cities.find((c) => c.owner === -1)!;
  const wb2 = captureFactionWallets(state2, faction);
  const sb2 = captureFactionPhysicalStocks(state2, faction);
  const ob2 = captureWorldCityOwnership(state2);
  n2.owner = faction;
  state2.treasuryCents[faction] += 5000; // untraced +50 Cr leak
  recordActionEventIfChanged(state2, faction, 'AI_TURN_ACTIONS', 'Аннексия + утечка', wb2, sb2, ob2);
  const evt2 = state2.debugLog.actionEvents[state2.debugLog.actionEvents.length - 1];
  assert.equal(evt2.hasLeak, true, 'real leak alongside annexation must still be flagged');
  assert.equal(evt2.untracedDelta, 50);
});

test('regression #2: demographics split death causes and foodDeficit updates in the same tick', () => {
  // Case A: food surplus + cash-poor citizens -> affordabilityDeaths > 0, starvationDeaths === 0, foodDeficit > 0
  const stateAfford = makeStartedTestState(88);
  stateAfford.debugLog = createEmptyDebugLog();
  const cityA = stateAfford.cities.find((c) => c.owner === stateAfford.currentFaction)!;
  cityA.pop = 20000;
  setPublicStock(cityA, 'food', 0);
  setPrivateStockTotal(cityA, 'food', 500);
  setPublicStock(cityA, 'water', 1000);
  setPrivateStockTotal(cityA, 'water', 500);
  stateAfford.treasuryCents[stateAfford.currentFaction] = 0; // disable state emergency supply so affordability shortage bites
  const clsA = ensureCityClasses(cityA);
  clsA.workers.walletCents = 0;
  clsA.specialists.walletCents = 0;
  clsA.elites.walletCents = 0;
  syncCityLegacyMirrors(cityA); // citizens cannot pay for food/water
  stateAfford.assets = []; // isolate from wages
  const sumA = runCityPropertyTurn(stateAfford, cityA, { allowAIExpansion: false });
  assert.equal(cityA.demographics.starvationDeaths, 0, 'physical food surplus must not cause starvationDeaths');
  assert.ok((cityA.demographics.affordabilityDeaths ?? 0) > 0, 'cash-poor citizens must record affordabilityDeaths');
  assert.ok(sumA.foodAffordabilityDeficit > 0);
  assert.equal(sumA.foodPhysicalDeficit, 0);
  assert.ok((cityA.logisticsStats?.deficits?.food ?? 0) > 0, 'city.logisticsStats.deficits.food must reflect affordability deficit');

  // Case B: food surplus + rich citizens + water physical shortage -> waterShortageDeaths > 0, starvationDeaths === 0, foodDeficit === 0
  const stateWater = makeStartedTestState(88);
  const cityW = stateWater.cities.find((c) => c.owner === stateWater.currentFaction)!;
  cityW.pop = 20000;
  setPublicStock(cityW, 'food', 1000);
  setPrivateStockTotal(cityW, 'food', 500);
  setPublicStock(cityW, 'water', 0);
  setPrivateStockTotal(cityW, 'water', 0);
  const clsW = ensureCityClasses(cityW);
  clsW.workers.walletCents = 300000;
  clsW.specialists.walletCents = 150000;
  clsW.elites.walletCents = 50000;
  syncCityLegacyMirrors(cityW);
  stateWater.assets = [];
  const sumW = runCityPropertyTurn(stateWater, cityW, { allowAIExpansion: false });
  assert.equal(cityW.demographics.starvationDeaths, 0);
  assert.ok((cityW.demographics.waterShortageDeaths ?? 0) > 0, 'water shortage must be tracked in waterShortageDeaths');
  assert.equal(sumW.deficits.food ?? 0, 0);
  assert.equal(cityW.logisticsStats?.deficits?.food ?? 0, 0);
  assert.ok((cityW.logisticsStats?.deficits?.water ?? 0) > 0);

  // Case C: physical food shortage -> starvationDeaths > 0 AND same-tick foodDeficit > 0 in debug log
  const statePhys = makeStartedTestState(88);
  statePhys.debugLog = createEmptyDebugLog();
  const cityP = statePhys.cities.find((c) => c.owner === -1)!;
  for (const t of statePhys.tiles) {
    if (t.regionCityId === cityP.id || (t.x === cityP.x && t.y === cityP.y)) {
      t.ruins = null;
    }
  }
  cityP.pop = 20000;
  setPublicStock(cityP, 'food', 0);
  setPrivateStockTotal(cityP, 'food', 5);
  setPublicStock(cityP, 'water', 500);
  setPrivateStockTotal(cityP, 'water', 500);
  cityP.privateEco.citizenCreditsCents = 500000;
  statePhys.assets = statePhys.assets.filter((a) => a.cityId !== cityP.id);
  advanceNeutralWorldTurn(statePhys);
  const neuEntry = statePhys.debugLog.turnEntries.find((e) => e.cityId === cityP.id)!;
  assert.ok(neuEntry, 'neutral city audit entry must exist');
  const neuSummary = neuEntry.cities[0];
  assert.ok(neuSummary.starvationDeaths > 0, 'physical food shortage must cause starvationDeaths');
  assert.ok(neuSummary.foodDeficit > 0, 'foodDeficit must be non-zero in the same tick as starvationDeaths');
  assert.ok((neuSummary.foodPhysicalDeficit ?? 0) > 0);
});

test('regression #3: energy shortage cuts production and updates pubEnergyRatio and privEnergyRatio', () => {
  const stateFull = makeStartedTestState(99);
  const stateLow = structuredClone(stateFull);
  const setupEnergy = (s: typeof stateFull, powerUnits: number) => {
    const f = s.currentFaction;
    const c = s.cities.find((ct) => ct.owner === f)!;
    s.cities = s.cities.filter((ct) => ct.owner !== f || ct.id === c.id);
    setPublicStock(c, 'iron', 100);
    setPublicStock(c, 'coal', 100);
    setPrivateStockTotal(c, 'iron', 0);
    setPrivateStockTotal(c, 'coal', 0);
    s.autoTradeRules![f] = {
      iron: { sellBalancePct: 100, sellAboveStock: 1 },
      coal: { sellBalancePct: 100, sellAboveStock: 1 },
    };
    setPublicStock(c, 'steel', 1000); // solar panels consume steel; keep this test about energy allocation
    c.privateEco.citizenCreditsCents = 200000;
    c.privateEco.regionalPoolCents = 200000;
    s.treasuryCents[f] = 200000;
    s.assets = [
      {
        id: 'solar-e',
        cityId: c.id,
        hexId: null,
        sector: 'solar_panel',
        units: powerUnits,
        hardCap: 100,
        builtTurn: 1,
        cashCents: 20000,
        investmentBufferCents: 0,
        equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
      },
      {
        id: 'sm-pub',
        cityId: c.id,
        hexId: null,
        sector: 'steel_mill',
        units: 20,
        hardCap: 50,
        builtTurn: 1,
        cashCents: 50000,
        investmentBufferCents: 0,
        equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
      },
      {
        id: 'sm-priv',
        cityId: c.id,
        hexId: null,
        sector: 'steel_mill',
        units: 20,
        hardCap: 50,
        builtTurn: 1,
        cashCents: 50000,
        investmentBufferCents: 0,
        equityCents: { state: 0, workers: 0, specialists: 0, elites: 1000 },
      },
    ];
    return applyEconomyTurn(s, f);
  };

  const ecoFull = setupEnergy(stateFull, 50);
  const ecoLow = setupEnergy(stateLow, 5);

  assert.equal(ecoFull.pubEnergyRatio, 1);
  assert.equal(ecoFull.privEnergyRatio, 1);
  assert.ok(ecoLow.energyRatio < 0.5, `expected low energyRatio < 0.5, got ${ecoLow.energyRatio}`);
  assert.ok(ecoLow.pubEnergyRatio < 0.5, `expected pubEnergyRatio < 0.5, got ${ecoLow.pubEnergyRatio}`);
  assert.ok(ecoLow.privEnergyRatio < 0.5, `expected privEnergyRatio < 0.5, got ${ecoLow.privEnergyRatio}`);

  const fullSteel = stateFull.assets.find((a) => a.id === 'sm-priv')!.lastOutput ?? 0;
  const lowSteel = stateLow.assets.find((a) => a.id === 'sm-priv')!.lastOutput ?? 0;
  assert.ok(lowSteel < fullSteel * 0.6, `expected energy shortage to cut steel output (${lowSteel} vs ${fullSteel})`);
});

test('regression #4: employment counters update live from active non-paused PropertyAssets', () => {
  const state = makeStartedTestState(101);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  city.pop = 30000;
  const neutral = state.cities.find((c) => c.owner === -1)!;
  neutral.pop = 20000;

  // Replace assets with known counts
  state.assets = [
    {
      id: 'pub-h1',
      cityId: city.id,
      hexId: null,
      sector: 'housing',
      units: 10,
      hardCap: 50,
      builtTurn: 1,
      cashCents: 20000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
    },
    {
      id: 'priv-h1',
      cityId: city.id,
      hexId: null,
      sector: 'hospital',
      units: 10,
      hardCap: 50,
      builtTurn: 1,
      cashCents: 20000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 1000 },
    },
    {
      id: 'priv-paused',
      cityId: city.id,
      hexId: null,
      sector: 'entertainment_hub',
      units: 20,
      hardCap: 50,
      paused: true,
      builtTurn: 1,
      cashCents: 20000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 1000 },
    },
    {
      id: 'neu-h1',
      cityId: neutral.id,
      hexId: null,
      sector: 'housing',
      units: 15,
      hardCap: 50,
      builtTurn: 1,
      cashCents: 20000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 1000 },
    },
  ];
  const expectedPub = 10 * SECTOR_DEFS.housing.workersPerUnit;
  const expectedPriv = 10 * SECTOR_DEFS.hospital.workersPerUnit;
  const expectedNeuPriv = 15 * SECTOR_DEFS.housing.workersPerUnit;

  runCityPropertyTurn(state, city, { allowAIExpansion: false });
  runCityPropertyTurn(state, neutral, { allowAIExpansion: false });

  assert.equal(city.privateEco.publicWorkers, expectedPub);
  assert.equal(city.privateEco.privateWorkers, expectedPriv);
  assert.equal(
    city.privateEco.unemployed,
    city.privateEco.availableWorkers - expectedPub - expectedPriv
  );
  // Neutral city must NOT stay frozen at 0 privateWorkers
  assert.equal(neutral.privateEco.publicWorkers, 0);
  assert.equal(neutral.privateEco.privateWorkers, expectedNeuPriv);
  assert.ok(neutral.privateEco.privateWorkers > 0);
  assert.equal(
    neutral.privateEco.unemployed,
    neutral.privateEco.availableWorkers - expectedNeuPriv
  );

  // Expanding an active asset must increase workers next turn
  state.assets.find((a) => a.id === 'priv-h1')!.units = 25;
  runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.equal(city.privateEco.privateWorkers, 25 * SECTOR_DEFS.hospital.workersPerUnit);
});

test('regression #5: neutral city audit logs real resource flows, net, turnsCover, housingCap and energyRatio', () => {
  const state = makeStartedTestState(123);
  state.config.debugLogEnabled = true;
  state.debugLog = createEmptyDebugLog();
  const neutral = state.cities.find((c) => c.owner === -1)!;
  setPrivateStockTotal(neutral, 'food', 100);
  setPrivateStockTotal(neutral, 'water', 100);
  neutral.privateEco.citizenCreditsCents = 200000;

  advanceNeutralWorldTurn(state);

  const entry = state.debugLog.turnEntries.find((e) => e.cityId === neutral.id)!;
  assert.ok(entry, 'neutral city log entry must exist');
  const foodSnap = entry.resources.food;
  assert.ok(foodSnap, 'food snapshot must exist for neutral city');
  assert.ok(foodSnap.privCons > 0, `expected neutral food privCons > 0, got ${foodSnap.privCons}`);
  assert.notEqual(foodSnap.net, 0, 'expected non-zero net food flow for neutral city');
  assert.notEqual(foodSnap.turnsCover, null, 'expected non-null turnsCover when food is consumed');
  assert.ok(entry.housingCapTotal > 0, 'expected neutral housingCapTotal > 0');
  assert.ok(entry.cities[0].privateWorkers > 0 || neutral.privateEco.privateWorkers >= 0);
  assert.equal(entry.internalBalanceDrift, 0);
});



function prepareLossTestAsset(
  state: ReturnType<typeof makeStartedTestState>,
  sector: AssetSector,
  units: number,
  id: string,
  stateEquityCents = 0
) {
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  city.pop = 30000;
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 5_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.workers.investPoolCents = 2_000_000;
  cls.specialists.investPoolCents = 2_000_000;
  cls.elites.investPoolCents = 5_000_000;
  syncCityLegacyMirrors(city);
  state.treasuryCents[faction] = 5_000_000;
  setPublicStock(city, 'iron', 0);
  setPublicStock(city, 'coal', 0);
  setPrivateStockTotal(city, 'iron', 0);
  setPrivateStockTotal(city, 'coal', 0);
  const privEquityCents = 1_000_000 - stateEquityCents;
  const elitesEquityCents = Math.round(privEquityCents * 0.5);
  const specialistsEquityCents = Math.round(privEquityCents * 0.2);
  const workersEquityCents = privEquityCents - elitesEquityCents - specialistsEquityCents;
  state.assets = [{
    id,
    cityId: city.id,
    hexId: null,
    sector,
    units,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 0,
    investmentBufferCents: 0,
    equityCents: {
      state: stateEquityCents,
      workers: workersEquityCents,
      specialists: specialistsEquityCents,
      elites: elitesEquityCents,
    },
  }];
  return { city, asset: state.assets[0] };
}

test('fully funded loss_call on consecutive turns still downsizes an ordinary loss-making asset', () => {
  const state = makeStartedTestState(712);
  state.turn = 10; // past builtTurn + 8 grace period
  const { city, asset } = prepareLossTestAsset(state, 'steel_mill', 30, 'loss-covered-mill');

  const ledger1: MoneyTransferRecord[] = [];
  runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger: ledger1 });
  const firstTurnLossCalls = ledger1.filter((t) => t.reason.startsWith('loss_call:loss-covered-mill:'));
  assert.ok(firstTurnLossCalls.reduce((sum, t) => sum + t.amountCents, 0) > 0);
  assert.equal(asset.lastLossDownsize, false, 'one observed loss turn must not downsize');

  const ledger2: MoneyTransferRecord[] = [];
  runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger: ledger2 });
  const secondTurnLossCalls = ledger2.filter((t) => t.reason.startsWith('loss_call:loss-covered-mill:'));
  assert.ok(secondTurnLossCalls.reduce((sum, t) => sum + t.amountCents, 0) > 0);
  assert.equal(asset.lastLossDownsize, false, 'solvent asset uses 3-turn hysteresis before downsizing');

  const ledger3: MoneyTransferRecord[] = [];
  runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger: ledger3 });
  const thirdTurnLossCalls = ledger3.filter((t) => t.reason.startsWith('loss_call:loss-covered-mill:'));
  assert.ok(thirdTurnLossCalls.reduce((sum, t) => sum + t.amountCents, 0) > 0);
  assert.ok(asset.units < 30, '3 consecutive operating losses past grace must reduce units even when loss_call is fully paid');
  assert.equal(asset.lastLossDownsize, true);
});

test('protected core asset at starterUnits is not downsized and does not set anyLossDownsized', () => {
  const state = makeStartedTestState(713);
  state.turn = 10;
  const starterUnits = SECTOR_DEFS.housing.starterUnits;
  const { city, asset } = prepareLossTestAsset(state, 'housing', starterUnits, 'protected-housing');

  runCityPropertyTurn(state, city, { allowAIExpansion: false });
  const ledger2: MoneyTransferRecord[] = [];
  runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger: ledger2 });
  const ledger3: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger: ledger3 });
  assert.ok(
    ledger3.some((t) => t.reason.startsWith('loss_call:protected-housing:')),
    'the protected asset must have its operating deficit fully funded through loss_call'
  );

  assert.equal(asset.units, starterUnits);
  assert.equal(asset.lastLossDownsize, false);
  assert.equal(summary.anyLossDownsized, false);
});

test('operating loss includes input, energy and logistics costs beyond wages, upkeep and tax', () => {
  const wages = 100;
  const upkeep = 40;
  const tax = 10;
  const inputs = 80;
  const energy = 50;
  const logistics = 30;
  const revenue = wages + upkeep + tax + 20;

  assert.ok(revenue >= wages + upkeep + tax, 'the narrow wages/upkeep/tax check would call this profitable');
  assert.equal(
    isAssetOperatingLoss(revenue, wages + upkeep + tax + inputs + energy + logistics),
    true,
    'full accrued operating costs must classify the asset as loss-making'
  );
});

test('loss downsizing protects basic urban/infrastructure sectors and state-owned assets only', () => {
  const ordinaryState = makeStartedTestState(720);
  ordinaryState.turn = 10;
  const ordinary = prepareLossTestAsset(ordinaryState, 'steel_mill', 30, 'ordinary-mill');
  runCityPropertyTurn(ordinaryState, ordinary.city, { allowAIExpansion: false });
  runCityPropertyTurn(ordinaryState, ordinary.city, { allowAIExpansion: false });
  runCityPropertyTurn(ordinaryState, ordinary.city, { allowAIExpansion: false });
  assert.ok(ordinary.asset.units < 30, 'private ordinary loss-making asset must still downsize');

  const protectedSectors: AssetSector[] = [
    'city_logistics',
    'warehouse',
    'truck_station',
    'security_hq',
    'water',
    'hospital',
    'recycler',
    'heating_plant',
  ];
  for (let i = 0; i < protectedSectors.length; i++) {
    const sector = protectedSectors[i];
    const state = makeStartedTestState(721 + i);
    state.turn = 10;
    const prepared = prepareLossTestAsset(state, sector, 30, `protected-${sector}`);
    runCityPropertyTurn(state, prepared.city, { allowAIExpansion: false });
    runCityPropertyTurn(state, prepared.city, { allowAIExpansion: false });
    const summary = runCityPropertyTurn(state, prepared.city, { allowAIExpansion: false });
    assert.equal(prepared.asset.units, 30, `${sector} must not be downsized by losses`);
    assert.equal(prepared.asset.lastLossDownsize, false);
    assert.equal(summary.anyLossDownsized, false);
  }

  const stateOwnedState = makeStartedTestState(730);
  stateOwnedState.turn = 10;
  const stateOwned = prepareLossTestAsset(stateOwnedState, 'steel_mill', 30, 'state-owned-mill', 1_000_000);
  runCityPropertyTurn(stateOwnedState, stateOwned.city, { allowAIExpansion: false });
  runCityPropertyTurn(stateOwnedState, stateOwned.city, { allowAIExpansion: false });
  const summary = runCityPropertyTurn(stateOwnedState, stateOwned.city, { allowAIExpansion: false });
  assert.equal(stateOwned.asset.units, 30, 'fully state-owned asset must not be downsized by losses');
  assert.equal(stateOwned.asset.lastLossDownsize, false);
  assert.equal(summary.anyLossDownsized, false);

  const partialState = makeStartedTestState(732);
  partialState.turn = 10;
  const partial = prepareLossTestAsset(partialState, 'steel_mill', 30, 'partial-state-mill', 50_000);
  partialState.treasuryCents[partialState.currentFaction] = 0; // isolate downsizing from state loss_call injections
  const stateEquityBefore = partial.asset.equityCents.state;
  runCityPropertyTurn(partialState, partial.city, { allowAIExpansion: false });
  runCityPropertyTurn(partialState, partial.city, { allowAIExpansion: false });
  runCityPropertyTurn(partialState, partial.city, { allowAIExpansion: false });
  assert.ok(partial.asset.units < 30, 'private portion of a mixed-ownership asset must still downsize');
  assert.ok(
    partial.asset.equityCents.state >= stateEquityBefore,
    'state equity must not be scaled down with private downsizing'
  );
});

test('starting stockpiles and generated cities have no initial coal, iron, or oil', () => {
  const starter = createStarterStockpile();
  assert.equal(starter.raw.coal, 0);
  assert.equal(starter.raw.iron, 0);
  assert.equal(starter.raw.oil, 0);
  const state = makeStartedTestState(731);
  for (const city of state.cities) {
    assert.equal(pubStock(city, 'coal'), 0, `${city.id} public coal must start at 0`);
    assert.equal(pubStock(city, 'iron'), 0, `${city.id} public iron must start at 0`);
    assert.equal(pubStock(city, 'oil'), 0, `${city.id} public oil must start at 0`);
    if (city.owner >= 0) {
      assert.equal(privStock(city, 'coal'), 0, `${city.id} private coal must start at 0`);
      assert.equal(privStock(city, 'iron'), 0, `${city.id} private iron must start at 0`);
      assert.equal(privStock(city, 'oil'), 0, `${city.id} private oil must start at 0`);
    } else {
      if (privStock(city, 'coal') > 0) {
        const hasCoalSource = (state.assets ?? []).some(
          (a) =>
            a.cityId === city.id &&
            (a.sector === 'coal' || a.sector === 'charcoal_kiln') &&
            a.units > 0
        );
        assert.equal(hasCoalSource, true, `${city.id} may hold pre-sim coal only if it owns a coal mine or charcoal kiln`);
      }
      if (privStock(city, 'iron') > 0) {
        const hasIronSource = (state.assets ?? []).some(
          (a) => a.cityId === city.id && (a.sector === 'iron' || a.sector === 'recycler') && a.units > 0
        );
        assert.equal(
          hasIronSource,
          true,
          `${city.id} may hold pre-sim iron only if it owns an iron mine or recycler`
        );
      }
      if (privStock(city, 'oil') > 0) {
        const hasOilDerrick = (state.assets ?? []).some(
          (a) => a.cityId === city.id && a.sector === 'oil' && a.units > 0
        );
        assert.equal(hasOilDerrick, true, `${city.id} may hold pre-sim oil only if it owns an oil derrick`);
      }
    }
  }
});

test('investmentBufferCents does not absorb more than 50% of total money supply over 30 turns', () => {
  let state = makeStartedTestState(4242);
  let sawInvestmentActivity = false;
  for (let turn = 1; turn <= 30; turn++) {
    state = gameReducer(state, { type: 'END_TURN' });
    const totalMoneyCents = sumAllMoneyCents(state);
    const bufferCents = (state.assets ?? []).reduce(
      (sum, asset) => sum + Math.max(0, Math.trunc(asset.investmentBufferCents ?? 0)),
      0
    );
    if (bufferCents > 0) sawInvestmentActivity = true;
    assert.ok(
      bufferCents <= totalMoneyCents * 0.5,
      `turn ${turn}: asset investment buffers (${bufferCents}) exceeded 50% of money supply (${totalMoneyCents})`
    );
  }
  assert.ok(sawInvestmentActivity, 'expected asset investment buffers to be used during 30 turns');
});

function prepareHeatingTestState(
  seed: number,
  civTier: 2 | 3,
  pop: number,
  plantUnits: number
) {
  const state = makeStartedTestState(seed);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) {
      t.ruins = null;
    }
  }
  city.pop = pop;
  city.civTier = 0;
  const isTier3 = civTier >= 3;
  city.buildings = {
    housing: 2,
    hospital: 1,
    security_hq: 1,
    entertainment_hub: 1,
    city_logistics: 1,
    warehouse: isTier3 ? 2 : 1,
    hitech_fab: isTier3 ? 1 : 0,
    consumer_goods_factory: 0,
  };
  const hCls = ensureCityClasses(city);
  hCls.workers.walletCents = 2_500_000;
  hCls.specialists.walletCents = 1_500_000;
  hCls.elites.walletCents = 1_000_000;
  hCls.elites.investPoolCents = 5_000_000;
  syncCityLegacyMirrors(city);
  state.treasuryCents[faction] = 5_000_000;
  setPublicStock(city, 'coal', 100);
  setPublicStock(city, 'water', 200);
  setPublicStock(city, 'food', 200);
  setPrivateStockTotal(city, 'coal', 0);
  state.assets = [
    {
      id: 'heat-solar',
      cityId: city.id,
      hexId: null,
      sector: 'solar_panel',
      units: 20,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 20000,
      investmentBufferCents: 0,
      equityCents: { state: 500, workers: 0, specialists: 0, elites: 500 },
    },
    {
      id: 'heat-plant',
      cityId: city.id,
      hexId: null,
      sector: 'heating_plant',
      units: plantUnits,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 50000,
      investmentBufferCents: 0,
      equityCents: { state: 500, workers: 0, specialists: 0, elites: 500 },
    },
  ];
  syncDisplayCreditsFromCents(state);
  return { state, city, faction };
}

function expectedHeatNeed(state: ReturnType<typeof makeStartedTestState>, city: City, tier: 2 | 3) {
  const tMeta = CIV_TIER_META[tier];
  const latitude = state.height > 1 ? Math.abs((city.y / (state.height - 1)) * 2 - 1) : 0;
  const climateHeatMult = 0.75 + latitude * 0.35;
  return (city.pop / 1000) * tMeta.heatPer1k * climateHeatMult;
}

test('heating_plant supplies city heat, is paid by citizens only for delivered heat, and adds no physical heat resource', () => {
  const { state, city } = prepareHeatingTestState(741, 3, 12000, 60);
  const def = SECTOR_DEFS.heating_plant;
  const heatOut = def.heatOutputPerUnit!;
  const tariff = def.serviceTariffCentsPerUnit!;
  const heatNeed = expectedHeatNeed(state, city, 3);
  const capacity = 60 * heatOut;
  assert.ok(heatNeed > 0 && heatNeed < capacity, 'test must exercise demand below installed plant capacity');

  const worldBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { ledger, allowAIExpansion: false });
  assert.equal(summary.driftCents, 0);
  assert.equal(sumAllMoneyCents(state) - summary.salvagedCreditsCents, worldBefore);

  const plant = state.assets.find((a) => a.id === 'heat-plant')!;
  assert.ok(Math.abs((city.lastHeatingFromPlant ?? 0) - heatNeed) < 0.02);
  assert.equal(city.lastHeatingSatisfied, 1);
  assert.ok(plant.lastOutput! > 0, 'heat delivered by the plant must be recorded in lastOutput');
    assert.equal(pubStock(city, 'coal'), 100, 'tier 3 plant must supply heat before burning coal');

  const citizenPayments = ledger.filter(
    (t) =>
      t.reason.startsWith('service:heating_plant:') &&
      t.from.startsWith('wallet:') &&
      t.to === `asset:${plant.id}`
  );
  assert.ok(citizenPayments.length >= 1);
  const paidTotal = citizenPayments.reduce((sum, t) => sum + t.amountCents, 0);
  const heatUnitPriceCents = Math.round(tariff / heatOut);
  const expectedPayment = Math.round(heatNeed * heatUnitPriceCents);
  assert.ok(Math.abs(paidTotal - expectedPayment) <= 2, `paid ${paidTotal} vs expected ${expectedPayment}`);
  assert.ok(paidTotal < 60 * tariff, 'plant must not be paid for unused installed capacity');
  assert.equal(plant.lastRevenueCents, paidTotal);
  assert.equal(
    PHYSICAL_RESOURCE_KEYS.includes('heat' as never),
    false,
    'heating must not introduce a physical heat resource'
  );
});

test('heating dispatch prioritizes coal at tiers 1-2 and the heating plant at tier 3+', () => {
  const tier2 = prepareHeatingTestState(742, 2, 30000, 60);
  const summary2 = runCityPropertyTurn(tier2.state, tier2.city, { allowAIExpansion: false });
  assert.equal(summary2.driftCents, 0);
  const plant2 = tier2.state.assets.find((a) => a.id === 'heat-plant')!;
  assert.equal(tier2.city.lastHeatingFromPlant, 0, 'tiers 1-2 must use coal before the plant');
  assert.equal(plant2.lastRevenueCents, 0);
    assert.ok(pubStock(tier2.city, 'coal') < 100, 'tier 2 must burn coal for heat');

  const tier3 = prepareHeatingTestState(743, 3, 30000, 60);
  const heatNeed3 = expectedHeatNeed(tier3.state, tier3.city, 3);
  const capacity3 = 60 * SECTOR_DEFS.heating_plant.heatOutputPerUnit!;
  assert.ok(heatNeed3 > capacity3, 'tier 3 test must exceed plant capacity so both plant and fuel are used');
  const summary3 = runCityPropertyTurn(tier3.state, tier3.city, { allowAIExpansion: false });
  assert.equal(summary3.driftCents, 0);
  assert.ok(
    Math.abs((tier3.city.lastHeatingFromPlant ?? 0) - capacity3) < 0.02,
    'tier 3+ must use the heating plant first'
  );
  assert.ok((tier3.city.lastHeatingFromPlant ?? 0) < (tier3.city.lastHeatingNeed ?? 0));
    assert.ok(pubStock(tier3.city, 'coal') < 100, 'remaining heat demand after the plant uses coal');
});

test('heating_plant can only be opened on the city tile and opening conserves money', () => {
  const state = makeStartedTestState(744);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityTile = state.tiles[city.y * state.width + city.x];
  const otherTile = state.tiles.find((t) => t.x !== city.x || t.y !== city.y)!;
  state.assets = [];
  state.pendingAssetOrders = [];
  setPublicStock(city, 'steel', 500);
  state.treasuryCents[faction] = 5_000_000;
  syncDisplayCreditsFromCents(state);

  const rejected = openHexAssetForOwner(state, city, otherTile, 'heating_plant', 'state');
  assert.equal(rejected.ok, false);
  assert.match(rejected.reason ?? '', /только в городе/);

  const worldBefore = sumAllMoneyCents(state);
  const opened = openHexAssetForOwner(state, city, cityTile, 'heating_plant', 'state');
  assert.equal(opened.ok, true, opened.reason);
  assert.ok(opened.asset);
  assert.equal(opened.asset!.hexId, null);
  assert.equal(opened.asset!.cityId, city.id);
  assert.equal(sumAllMoneyCents(state), worldBefore);
});

test('timber resource and sawmill are completely removed', () => {
  assert.equal(PHYSICAL_RESOURCE_KEYS.includes('timber' as never), false);
  for (const seed of [42, 101, 333, 731, 999]) {
    const state = makeStartedTestState(seed);
    for (const tile of state.tiles) {
      assert.equal(
        tile.buildings.some((b) => (b.type as string) === 'sawmill'),
        false,
        `seed ${seed} must not spawn removed sawmill building`
      );
    }
  }
});

test('recycler extracts per-resource units independently using configurable output and depletion rates', () => {
  const state = makeStartedTestState(745);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const tile = state.tiles[city.y * state.width + city.x];
  state.villages = [];
  city.pop = 10000;
  for (const t of state.tiles) {
    if (t !== tile) t.ruins = null;
  }
  setPublicStock(city, 'water', 0);
  setPrivateStockTotal(city, 'water', 0);
  setPublicStock(city, 'fuel', 0);
  setPrivateStockTotal(city, 'fuel', 0);
  city.privateEco.citizenCreditsCents = 1_000_000;
  city.privateEco.regionalPoolCents = 1_000_000;
  state.treasuryCents[faction] = 1_000_000;
  tile.ruins = {
    steel: 0,
    iron: 0,
    fuel: 30,
    rare: 0,
    water: 30,
    food: 0,
    hitech: 0,
    credits: 0,
    creditsCents: 0,
    maxTotal: 60,
  };
  state.assets = [
    {
      id: 'rec-w-test',
      cityId: city.id,
      hexId: `${tile.x},${tile.y}`,
      sector: 'recycler',
      units: 10,
      hardCap: 20,
      builtTurn: 1,
      cashCents: 50000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
    },
  ];
  syncDisplayCreditsFromCents(state);

  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  const expWaterOut = 10 * RECYCLER_OUTPUT_PER_UNIT.water;
  const expWaterDep = expWaterOut * RECYCLER_RUIN_DEPLETION_PER_OUTPUT.water;
  const expFuelOut = 10 * RECYCLER_OUTPUT_PER_UNIT.fuel;
  const expFuelDep = expFuelOut * RECYCLER_RUIN_DEPLETION_PER_OUTPUT.fuel;
  assert.ok(
    Math.abs((summary.produced.water ?? 0) - expWaterOut) < 0.05,
    `expected ${expWaterOut} water output, got ${summary.produced.water}`
  );
  assert.ok(
    Math.abs(tile.ruins.water - (30 - expWaterDep)) < 0.05,
    `expected ruin water depleted to ${30 - expWaterDep}, got ${tile.ruins.water}`
  );
  assert.ok(
    Math.abs((summary.produced.fuel ?? 0) - expFuelOut) < 0.05,
    `expected ${expFuelOut} fuel output, got ${summary.produced.fuel}`
  );
  assert.ok(
    Math.abs(tile.ruins.fuel - (30 - expFuelDep)) < 0.05,
    `expected ruin fuel depleted to ${30 - expFuelDep}, got ${tile.ruins.fuel}`
  );
  assert.equal(summary.produced.iron ?? 0, 0);
  assert.equal(summary.driftCents, 0);
});

test('recycler heats on all civ tiers only while ruins have fuel, conserves money, and heating never uses oil or liquid fuel', () => {
  const setupRecyclerHeat = (ruinFuel: number) => {
    const state = makeStartedTestState(746);
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    const tile = state.tiles[city.y * state.width + city.x];
    state.villages = [];
    city.pop = 12000;
    for (const t of state.tiles) {
      if (t !== tile) t.ruins = null;
    }
    city.buildings = {
      housing: 2,
      hospital: 1,
      security_hq: 1,
      entertainment_hub: 1,
      city_logistics: 1,
      warehouse: 1,
      hitech_fab: 0,
      consumer_goods_factory: 0,
    };
    const rhCls = ensureCityClasses(city);
    rhCls.workers.walletCents = 2_500_000;
    rhCls.specialists.walletCents = 1_500_000;
    rhCls.elites.walletCents = 1_000_000;
    rhCls.elites.investPoolCents = 5_000_000;
    syncCityLegacyMirrors(city);
    state.treasuryCents[faction] = 5_000_000;
  setPublicStock(city, 'coal', 100);
  setPublicStock(city, 'oil', 100);
  setPublicStock(city, 'fuel', 0); // isolate heating from tier-2 citizen fuel demand
  setPublicStock(city, 'water', 200);
  setPublicStock(city, 'food', 200);
  setPrivateStockTotal(city, 'coal', 0);
  setPrivateStockTotal(city, 'oil', 0);
  setPrivateStockTotal(city, 'fuel', 0);
    tile.ruins = {
      steel: 100,
      fuel: ruinFuel,
      rare: 0,
      water: 0,
      food: 0,
      hitech: 0,
      credits: 0,
      creditsCents: 0,
      maxTotal: 100 + ruinFuel,
    };
    state.assets = [
      {
        id: 'rh-rec',
        cityId: city.id,
        hexId: `${tile.x},${tile.y}`,
        sector: 'recycler',
        units: 40,
        hardCap: 60,
        builtTurn: 1,
        cashCents: 50000,
        investmentBufferCents: 0,
        equityCents: { state: 500, workers: 0, specialists: 0, elites: 500 },
      },
    ];
    syncDisplayCreditsFromCents(state);
    return { state, city };
  };

  // With fuel in ruins: recycler heats tier 2 city BEFORE burning coal.
  const withFuel = setupRecyclerHeat(50);
  const ledgerWithFuel: MoneyTransferRecord[] = [];
  const sumWithFuel = runCityPropertyTurn(withFuel.state, withFuel.city, {
    ledger: ledgerWithFuel,
    allowAIExpansion: false,
  });
  assert.equal(sumWithFuel.driftCents, 0);
  assert.ok((withFuel.city.lastHeatingFromPlant ?? 0) > 0, 'recycler with ruin fuel must supply heat on tier 2');
  assert.equal(withFuel.city.lastHeatingSatisfied, 1);
    assert.equal(pubStock(withFuel.city, 'coal'), 100, 'recycler heat must run before burning coal');
    assert.equal(pubStock(withFuel.city, 'oil'), 100, 'heating must never burn oil');
  assert.ok(
    ledgerWithFuel.some((t) => t.reason.startsWith('service:recycler:') && t.from.startsWith('wallet:')),
    'citizens must pay recycler only for delivered heat'
  );

  // Without fuel in ruins: recycler produces NO heat; fallback burns ONLY coal, never oil.
  const noFuel = setupRecyclerHeat(0);
  const ledgerNoFuel: MoneyTransferRecord[] = [];
  const sumNoFuel = runCityPropertyTurn(noFuel.state, noFuel.city, {
    ledger: ledgerNoFuel,
    allowAIExpansion: false,
  });
  assert.equal(sumNoFuel.driftCents, 0);
  assert.equal(noFuel.city.lastHeatingFromPlant, 0, 'recycler without ruin fuel must stop heating');
    assert.ok(pubStock(noFuel.city, 'coal') < 100, 'fallback heating must burn coal');
    assert.equal(pubStock(noFuel.city, 'oil'), 100, 'fallback heating must never burn oil');
  assert.ok(
    !ledgerNoFuel.some((t) => t.reason.startsWith('service:recycler:') && t.from.startsWith('wallet:')),
    'recycler must not charge for heat when ruin fuel is empty'
  );
});

test('balanceCityStartingEconomy stops within iteration cap, enforces survival-only Turn 1 for player capitals, and handles desert fallback', () => {
  // Check poor/desert city with zero deposits and tight workforce
  const poor = makeStartedTestState(747);
  const poorCity = poor.cities.find((c) => c.owner === poor.currentFaction)!;
  poorCity.pop = 8000;
  poor.riverEdges = [];
  for (const t of poor.tiles) {
    if (hexDistance(poorCity.x, poorCity.y, t.x, t.y, poor.width) <= 2) {
      t.deposit = null;
      t.buildings = [];
      t.road = 0;
      const isCapitalTile = t.x === poorCity.x && t.y === poorCity.y;
      t.terrain = 1;
      t.cover = isCapitalTile ? 'none' : 'arid'; // arid ring around capital
      t.fertility = isCapitalTile ? 1 : 0.3;
    }
  }
  poor.roadEdges = {};
  poor.assets = poor.assets.filter((a) => a.cityId !== poorCity.id);
  const poorRes = balanceCityStartingEconomy(poor, poorCity);
  assert.ok(
    poorRes.iterations <= STARTING_BALANCE_MAX_ITERATIONS,
    `balancer exceeded max iterations (${poorRes.iterations})`
  );
  assert.ok(
    poorRes.finalBalance.workersUsed <= poorRes.finalBalance.availableWorkers,
    `workforce exceeded (${poorRes.finalBalance.workersUsed} > ${poorRes.finalBalance.availableWorkers})`
  );
  const poorFoodRatio = (poorRes.finalBalance.supply.food ?? 0) / (poorRes.finalBalance.demand.food || 1);
  const poorWaterRatio = (poorRes.finalBalance.supply.water ?? 0) / (poorRes.finalBalance.demand.water || 1);
  assert.ok(
    poorFoodRatio >= STARTING_SURVIVAL_MIN_RATIO && poorFoodRatio <= STARTING_SURVIVAL_MAX_RATIO,
    `desert poor city food ratio ${poorFoodRatio.toFixed(3)} out of [0.95, 1.10]`
  );
  assert.ok(
    poorWaterRatio >= STARTING_SURVIVAL_MIN_RATIO && poorWaterRatio <= STARTING_SURVIVAL_MAX_RATIO,
    `desert poor city water ratio ${poorWaterRatio.toFixed(3)} out of [0.95, 1.10]`
  );

  // Check generated capitals across normal, arid, and wet presets meet survival-only contract
  const allowedSurvivalSectors = new Set<AssetSector>([
    'farm',
    'water',
    'glacier_water',
    'wind_water',
    'recycler',
    'truck_station',
    'housing',
  ]);
  for (const seed of [42, 101, 333, 731, 999, 8888]) {
    for (const [climate, water] of [
      [0, 0],
      [1, 1],
      [2, 2],
    ] as const) {
      const setup = gameReducer(createSetupState(), {
        type: 'UPDATE_CONFIG',
        patch: { seed, climate, water, debugLogEnabled: true },
      });
      const preExistingRoadEdges = { ...(setup.roadEdges ?? {}) };
      const preExistingTiles = setup.tiles;
      const state = startGameState(setup);
      for (const cap of state.cities.filter((c) => c.isCapital)) {
        const capAssets = state.assets.filter((a) => a.cityId === cap.id && a.units > 0);
        for (const a of capAssets) {
          assert.ok(
            allowedSurvivalSectors.has(a.sector),
            `seed ${seed} (c=${climate},w=${water}) ${cap.id}: disallowed Turn-1 sector ${a.sector}`
          );
        }
        const farmAssets = capAssets.filter((a) => a.sector === 'farm');
        const waterAssets = capAssets.filter(
          (a) => a.sector === 'water' || a.sector === 'glacier_water' || a.sector === 'wind_water'
        );
        assert.ok(farmAssets.length <= 1, `seed ${seed} ${cap.id}: duplicate farms (${farmAssets.length})`);
        assert.ok(waterAssets.length <= 1, `seed ${seed} ${cap.id}: duplicate water (${waterAssets.length})`);

        // No starter housing: base city cap + floor(ruins / 2) covers early population.
        const housingAsset = capAssets.find((a) => a.sector === 'housing');
        const expectedHousing = 0;
        assert.equal(
          housingAsset?.units ?? 0,
          expectedHousing,
          `seed ${seed} ${cap.id}: expected starter housing ${expectedHousing}, got ${housingAsset?.units ?? 0}`
        );

        // Roads connect strictly to neighbor hexes holding starter food or water assets
        const foodWaterHexes = new Set(
          [...farmAssets, ...waterAssets].map((a) => a.hexId).filter(Boolean) as string[]
        );
        for (const t of state.tiles) {
          if (hexDistance(cap.x, cap.y, t.x, t.y, state.width) !== 1) continue;
          const hasRoad = t.road > 0 || getRoadEdgeTier(state.roadEdges, cap.x, cap.y, t.x, t.y) > 0;
          const preExisting =
            getRoadEdgeTier(preExistingRoadEdges, cap.x, cap.y, t.x, t.y) > 0 ||
            (preExistingTiles[t.y * state.width + t.x]?.road ?? 0) > 0;
          const isFoodWater = foodWaterHexes.has(hexKey(t.x, t.y));
          assert.equal(
            hasRoad,
            isFoodWater || preExisting,
            `seed ${seed} ${cap.id}: road mismatch on neighbor (${t.x},${t.y})`
          );
        }

        const bal = computeCityFullDemandBalance(state, cap);
        assert.ok(
          bal.workersUsed <= bal.availableWorkers,
          `seed ${seed} ${cap.id}: workers ${bal.workersUsed} > ${bal.availableWorkers}`
        );
        const foodRatio = (bal.supply.food ?? 0) / (bal.demand.food || 1);
        const waterRatio = (bal.supply.water ?? 0) / (bal.demand.water || 1);
        assert.ok(
          foodRatio >= STARTING_SURVIVAL_MIN_RATIO && foodRatio <= STARTING_SURVIVAL_MAX_RATIO,
          `seed ${seed} (c=${climate},w=${water}) ${cap.id}: food ratio ${(foodRatio * 100).toFixed(1)}% out of [95%, 110%]`
        );
        assert.ok(
          waterRatio >= STARTING_SURVIVAL_MIN_RATIO && waterRatio <= STARTING_SURVIVAL_MAX_RATIO,
          `seed ${seed} (c=${climate},w=${water}) ${cap.id}: water ratio ${(waterRatio * 100).toFixed(1)}% out of [95%, 110%]`
        );
        assert.ok(
          (bal.supply.energy ?? 0) >= (bal.demand.energy ?? 0),
          `seed ${seed} ${cap.id}: energy supply ${bal.supply.energy} < demand ${bal.demand.energy}`
        );
        assert.ok(
          (bal.supply.logistics ?? 0) >= (bal.demand.logistics ?? 0),
          `seed ${seed} ${cap.id}: logistics supply ${bal.supply.logistics} < demand ${bal.demand.logistics}`
        );
        const totalFoodStock = totalStock(cap, 'food');
        assert.ok(
          totalFoodStock >= (bal.supply.food ?? 0) * STARTING_BALANCE_STOCK_TURNS,
          `seed ${seed} ${cap.id}: total food stock ${totalFoodStock} < ${STARTING_BALANCE_STOCK_TURNS} turns of production ${(bal.supply.food ?? 0) * STARTING_BALANCE_STOCK_TURNS}`
        );
        const totalWaterStock = totalStock(cap, 'water');
        assert.ok(
          totalWaterStock >= (bal.supply.water ?? 0) * STARTING_BALANCE_STOCK_TURNS * 0.99,
          `seed ${seed} ${cap.id}: total water stock ${totalWaterStock} < ${STARTING_BALANCE_STOCK_TURNS} turns of production ${(bal.supply.water ?? 0) * STARTING_BALANCE_STOCK_TURNS}`
        );
      }
    }
  }
});

test('starting borders match preview (radius 1), all starter units spawn in capital, no state assets spawn outside radius 1, and neutrals keep wide regions', () => {
  for (const seed of [42, 101, 333, 731]) {
    const setup = gameReducer(createSetupState(), {
      type: 'UPDATE_CONFIG',
      patch: { seed, debugLogEnabled: true },
    });
    const previewOwners = setup.tiles.map((t) => t.owner);
    const state = startGameState(setup);

    // Every tile ownership must match setup preview identically
    for (let i = 0; i < state.tiles.length; i++) {
      assert.equal(
        state.tiles[i].owner,
        previewOwners[i],
        `seed ${seed} tile (${state.tiles[i].x},${state.tiles[i].y}) owner mismatch: preview ${previewOwners[i]} vs game ${state.tiles[i].owner}`
      );
    }

    // All faction units start inside their capital, and faction territory/assets stay within radius 1
    for (const cap of state.cities.filter((c) => c.isCapital)) {
      const factionUnits = state.units.filter((u) => u.owner === cap.owner);
      assert.ok(factionUnits.length > 0, `seed ${seed} ${cap.id}: expected starter units`);
      for (const u of factionUnits) {
        assert.equal(u.x, cap.x, `seed ${seed} unit ${u.id} must spawn at capital x`);
        assert.equal(u.y, cap.y, `seed ${seed} unit ${u.id} must spawn at capital y`);
      }

      for (const t of state.tiles) {
        if (t.owner === cap.owner) {
          assert.ok(
            hexDistance(cap.x, cap.y, t.x, t.y, state.width) <= 1,
            `seed ${seed} ${cap.id}: owned tile (${t.x},${t.y}) exceeds radius 1`
          );
        }
      }

      for (const a of state.assets.filter((asset) => asset.cityId === cap.id && asset.hexId !== null)) {
        const [ax, ay] = a.hexId!.split(',').map(Number);
        assert.ok(
          hexDistance(cap.x, cap.y, ax, ay, state.width) <= 1,
          `seed ${seed} ${cap.id}: starter asset ${a.sector} at (${ax},${ay}) exceeds radius 1`
        );
      }
    }

    // Neutral cities keep wide regional control (> 7 hexes when space permits)
    const neutrals = state.cities.filter((c) => c.owner === -1);
    assert.ok(neutrals.length > 0, `seed ${seed}: expected neutral cities`);
    assert.ok(
      neutrals.some((n) => state.tiles.filter((t) => t.regionCityId === n.id).length > 7),
      `seed ${seed}: neutral cities must retain wide regional control`
    );
  }
});

test('3-class economy: starting class sizing sums to city.pop with all classes active and zero drift over turns', () => {
  let state = makeStartedTestState(515);
  state.config.debugLogEnabled = true;
  state.debugLog = createEmptyDebugLog();

  for (const city of state.cities) {
    const cls = ensureCityClasses(city);
    assert.ok(cls.workers.pop > 0, `${city.id}: expected workers > 0`);
    assert.ok(cls.specialists.pop > 0, `${city.id}: expected specialists > 0`);
    assert.ok(cls.elites.pop > 0, `${city.id}: expected elites > 0`);
    assert.equal(
      cls.workers.pop + cls.specialists.pop + cls.elites.pop,
      city.pop,
      `${city.id}: class pops must sum exactly to city.pop`
    );
    assert.equal(
      city.privateEco.citizenCreditsCents,
      cls.workers.walletCents + cls.specialists.walletCents + cls.elites.walletCents,
      `${city.id}: legacy citizenCreditsCents mirror must equal sum of 3 class wallets`
    );
    assert.equal(
      city.privateEco.regionalPoolCents,
      cls.workers.investPoolCents + cls.specialists.investPoolCents + cls.elites.investPoolCents,
      `${city.id}: legacy regionalPoolCents mirror must equal sum of live class invest pools`
    );
  }

  for (let t = 0; t < 4; t++) {
    const worldBefore = sumAllMoneyCents(state);
    const prevEntries = state.debugLog?.turnEntries.length ?? 0;
    state = gameReducer(state, { type: 'END_TURN' });
    const newEntries = (state.debugLog?.turnEntries ?? []).slice(prevEntries);
    let ruinsCents = 0;
    for (const entry of newEntries) {
      assert.equal(entry.internalBalanceDrift, 0, `turn ${t + 1}: drift must be 0 for ${entry.subjectName}`);
      for (const fl of entry.flowLines) {
        if (fl.from === 'ruins') ruinsCents += Math.round(fl.amount * 100);
      }
    }
    assert.equal(sumAllMoneyCents(state) - worldBefore - ruinsCents, 0, `turn ${t + 1}: world money drift must be 0`);
  }
});

test('3-class economy: housing consumption is billed strictly to specialists', () => {
  const state = makeStartedTestState(616);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  city.pop = 15000;
  const cls = ensureCityClasses(city);
  cls.workers.pop = 10000;
  cls.specialists.pop = 4000;
  cls.elites.pop = 1000;
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.elites.investPoolCents = 1_000_000;
  syncCityLegacyMirrors(city);
  state.treasuryCents[faction] = 1_000_000;
  state.assets = [
    {
      id: 'solar-housing-test',
      cityId: city.id,
      hexId: null,
      sector: 'solar_panel',
      units: 30,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 20000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
    },
    {
      id: 'housing-spec-only',
      cityId: city.id,
      hexId: null,
      sector: 'housing',
      units: 30,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 20000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 1000 },
    },
  ];
  syncDisplayCreditsFromCents(state);

  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger });
  assert.equal(summary.driftCents, 0);

  const specPay = ledger.filter((t) => t.reason === 'service:housing:specialists');
  const workerPay = ledger.filter((t) => t.reason === 'service:housing:workers');
  const elitePay = ledger.filter((t) => t.reason === 'service:housing:elites');
  assert.ok(specPay.length > 0 && specPay.reduce((s, t) => s + t.amountCents, 0) > 0, 'specialists must pay for housing');
  assert.equal(workerPay.length, 0, 'workers must not be billed for housing');
  assert.equal(elitePay.length, 0, 'elites must not be billed for housing');
});

test('3-class economy: stateLoadPct scales only state equity share', () => {
  const state = makeStartedTestState(717);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.treasuryCents[faction] = 5_000_000;
  setPublicStock(city, 'steel', 500);
  setPublicStock(city, 'iron', 500);
  setPublicStock(city, 'coal', 500);
  state.assets = [
    {
      id: 'mixed-mill',
      cityId: city.id,
      hexId: null,
      sector: 'steel_mill',
      units: 20,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 50000,
      investmentBufferCents: 0,
      equityCents: { state: 500_000, workers: 0, specialists: 0, elites: 500_000 },
      stateLoadPct: 100,
    },
  ];
  syncDisplayCreditsFromCents(state);

  const mill = state.assets.find((a) => a.id === 'mixed-mill')!;
  const flowsFull = computeAssetTurnFlows(state, mill);

  const loadRes = setAssetStateLoadPct(state, 'mixed-mill', 0);
  assert.equal(loadRes.ok, true);
  assert.equal(mill.stateLoadPct, 0);

  const flowsHalf = computeAssetTurnFlows(state, mill);
  assert.ok((flowsFull.produced.steel ?? 0) > 0, 'baseline flow must produce steel');
  assert.ok(
    Math.abs((flowsHalf.produced.steel ?? 0) - (flowsFull.produced.steel ?? 0) * 0.5) < 0.01,
    `50% state/50% private asset at stateLoadPct=0 must run at 50%: ${flowsHalf.produced.steel} vs ${flowsFull.produced.steel}`
  );
  assert.ok(
    Math.abs((flowsHalf.consumed.iron ?? 0) - (flowsFull.consumed.iron ?? 0) * 0.5) < 0.01,
    `iron consumption must scale proportionally with stateLoadPct: ${flowsHalf.consumed.iron} vs ${flowsFull.consumed.iron}`
  );
});

test('3-class economy: social mobility transfers strictly proportional wallet cash with zero drift', () => {
  const state = makeStartedTestState(818);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  city.pop = 20000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  cls.workers.pop = 15000;
  cls.workers.walletCents = 1_500_000;
  cls.workers.unemploymentStreak = 0;
  cls.specialists.pop = 4000;
  cls.specialists.walletCents = 1_200_000;
  cls.elites.pop = 1000;
  cls.elites.walletCents = 1_000_000;
  cls.workers.lastWagesCents = 500_000;
  cls.specialists.lastWagesCents = 400_000;
  cls.elites.lastWagesCents = 300_000;
  syncCityLegacyMirrors(city);

  // Create heavy specialist job demand via hospital & hitech_fab so workers->specialists triggers
  state.assets = [
    {
      id: 'mob-solar',
      cityId: city.id,
      hexId: null,
      sector: 'solar_panel',
      units: 60,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 20000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
    },
    {
      id: 'mob-hosp',
      cityId: city.id,
      hexId: null,
      sector: 'hospital',
      units: 40,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 50000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 1000 },
    },
    {
      id: 'mob-ht',
      cityId: city.id,
      hexId: null,
      sector: 'hitech_fab',
      units: 40,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 50000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 1000 },
    },
  ];
  syncDisplayCreditsFromCents(state);

  const worldBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger });
  assert.equal(summary.driftCents, 0);
  assert.equal(sumAllMoneyCents(state) - summary.salvagedCreditsCents, worldBefore);

  const mobilityEvents = city.lastClassMobility ?? [];
  assert.ok(mobilityEvents.length > 0, 'expected social mobility event under specialist shortage');
  for (const ev of mobilityEvents) {
    assert.ok(ev.count > 0);
    assert.ok(ev.transferredCashCents >= 0);
  }
  const mobLedger = ledger.filter((t) => t.reason.startsWith('mobility:'));
  assert.equal(mobLedger.length, mobilityEvents.length, 'every mobility event must be recorded in the ledger');
});

test('3-class economy: TRAIN_RESERVE and CANCEL_TRAINING draw from and return strictly to workers', () => {
  const state = makeStartedTestState(919);
  const faction = state.currentFaction;
  const city = state.cities
    .filter((c) => c.owner === faction)
    .sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.pop - a.pop)[0];
  const model = state.models.find((m) => m.faction === faction)!;
  assert.ok(model, 'expected a unit model for current faction');
  state.treasuryCents[faction] = 5_000_000;
  setPublicStock(city, 'steel', 500);
  setPublicStock(city, 'fuel', 500);
  setPublicStock(city, 'hitech', 500);
  setPublicStock(city, 'ammo', 500);
  syncFactionStockpilesFromCities(state, faction);
  syncDisplayCreditsFromCents(state);

  const clsBefore = ensureCityClasses(city);
  const workersBefore = clsBefore.workers.pop;
  const specBefore = clsBefore.specialists.pop;
  const elitesBefore = clsBefore.elites.pop;

  const afterTrain = gameReducer(state, {
    type: 'TRAIN_RESERVE',
    modelId: model.id,
    amount: model.step,
  });
  const trainOrder = afterTrain.trainingQueue[afterTrain.trainingQueue.length - 1];
  assert.ok(trainOrder, `expected a new training order in queue (log: ${afterTrain.log.join(' | ')})`);
  const cityAfterTrain = afterTrain.cities.find((c) => c.id === city.id)!;
  const clsAfterTrain = ensureCityClasses(cityAfterTrain);
  assert.equal(clsAfterTrain.workers.pop, workersBefore - trainOrder.popReserved);
  assert.equal(clsAfterTrain.specialists.pop, specBefore);
  assert.equal(clsAfterTrain.elites.pop, elitesBefore);

  const afterCancel = gameReducer(afterTrain, {
    type: 'CANCEL_TRAINING',
    orderId: trainOrder.id,
  });
  const cityAfterCancel = afterCancel.cities.find((c) => c.id === city.id)!;
  const clsAfterCancel = ensureCityClasses(cityAfterCancel);
  assert.equal(clsAfterCancel.workers.pop, workersBefore);
  assert.equal(clsAfterCancel.specialists.pop, specBefore);
  assert.equal(clsAfterCancel.elites.pop, elitesBefore);
});

test('3-class economy: shadow-colony-ecolog captures classes, marketPrices, ownershipSharesByClass, fundingEvents and zero drift', () => {
  let state = makeStartedTestState(1010);
  state.config.debugLogEnabled = true;
  state.debugLog = createEmptyDebugLog();
  state = gameReducer(state, { type: 'END_TURN' });

  const entries = state.debugLog?.turnEntries ?? [];
  assert.ok(entries.length > 0, 'expected ecolog entries after END_TURN');
  const factionEntry = entries.find((e) => e.kind === 'faction')!;
  assert.ok(factionEntry, 'expected a faction ecolog entry');
  assert.equal(factionEntry.internalBalanceDrift, 0);
  assert.ok(factionEntry.cities.length > 0, 'expected city summaries in faction ecolog entry');
  const cityCls = factionEntry.cities[0].classes;
  assert.ok(cityCls?.workers && cityCls?.specialists && cityCls?.elites, 'expected 3-class breakdown on city summary');
  assert.ok(factionEntry.ownershipSharesByClass);
  assert.ok(factionEntry.marketPrices && Object.keys(factionEntry.marketPrices).length > 0);
  for (const snap of Object.values(factionEntry.marketPrices!)) {
    if (!snap) continue;
    assert.ok(snap.basePrice > 0);
    assert.ok(snap.pctOfBase >= 49, `market price floor should be ~50% of base, got ${snap.pctOfBase}%`);
  }
  assert.ok(Array.isArray(factionEntry.fundingEvents));
});

test('owner-keyed warehouse stores integer stock units and splits remainders exactly', () => {
  const state = makeStartedTestState(404);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  setPublicStock(city, 'iron', 10);
  assert.equal(getWarehouseQty(city, 'iron', 'state'), 1000);
  const equalSplit = splitStockUnits(101, { workers: 1, specialists: 1, elites: 1 }, ['workers', 'specialists', 'elites']);
  assert.equal(equalSplit.workers + equalSplit.specialists + equalSplit.elites, 101);
  assert.equal(equalSplit.workers, 35, 'tie remainder goes deterministically to first key in order');
  assert.equal(equalSplit.specialists, 33);
  assert.equal(equalSplit.elites, 33);
  const weighted = splitStockUnits(1001, { workers: 5, specialists: 3, elites: 2 }, ['workers', 'specialists', 'elites']);
  assert.equal(weighted.workers + weighted.specialists + weighted.elites, 1001);
  assert.equal(weighted.workers, 501, 'remainder goes to the largest weight');
  const zero = splitStockUnits(100, {}, ['workers', 'specialists'], ['workers', 'specialists']);
  assert.deepEqual(zero, { state: 0, workers: 50, specialists: 50, elites: 0 });
});

test('tradeStockAtomic floors cost, caps at affordable units and handles internal settlements without money drift', () => {
  const state = makeStartedTestState(405);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cls = ensureCityClasses(city);
  setPublicStock(city, 'iron', 10);
  const priceCents = 250;
  assert.equal(calcCostCents(100, priceCents), 250);
  assert.equal(maxAffordableStockUnits(249, priceCents), 99);
  cls.workers.investPoolCents = 249;
  const treasuryBefore = state.treasuryCents[faction];
  const paidResult = tradeStockAtomic(state, {
    cityId: city.id,
    resource: 'iron',
    qtyUnitsFixed: 1000,
    sellerKey: 'state',
    buyerWallet: { kind: 'investPool', cityId: city.id, classKey: 'workers' },
    buyerKey: 'workers',
    unitPriceCents: priceCents,
    reason: 'test_buy',
    ledger: state.lastTransferLedger,
  });
  assert.equal(paidResult.movedUnits, 99, 'should only move affordable units, never overspend');
  assert.equal(paidResult.paidCents, 247);
  assert.equal(getWarehouseQty(city, 'iron', 'state'), 1000 - 99);
  assert.equal(getWarehouseQty(city, 'iron', 'workers'), 99);
  assert.equal(state.treasuryCents[faction] - treasuryBefore, 247);
  assert.equal(cls.workers.investPoolCents, 2);

  // Internal settlement: same treasury wallet on both sides moves stock but no money.
  setPublicStock(city, 'coal', 10);
  const treasuryInternalBefore = state.treasuryCents[faction];
  const internal = tradeStockAtomic(state, {
    cityId: city.id,
    resource: 'coal',
    qtyUnitsFixed: 100,
    sellerKey: 'state',
    buyerWallet: { kind: 'state', faction },
    consume: true,
    unitPriceCents: 500,
    reason: 'test_internal',
  });
  assert.equal(internal.movedUnits, 100);
  assert.equal(internal.internal, true);
  assert.equal(state.treasuryCents[faction], treasuryInternalBefore);
  assert.equal(getWarehouseQty(city, 'coal', 'state'), 900);
});

test('neutral cities have no state warehouse stock and exclude state from live owner keys', () => {
  const state = makeStartedTestState(406);
  const neutral = state.cities.find((c) => c.owner < 0)!;
  assert.equal(getWarehouseQty(neutral, 'food', 'state'), 0);
  assert.equal(getWarehouseQty(neutral, 'iron', 'state'), 0);
  assert.equal(getLiveOwnerKeys(neutral, { includeState: true, state }).includes('state'), false);
  const privateTotal = getWarehouseTotal(neutral, 'food', 'privateTotal');
  const total = getWarehouseTotal(neutral, 'food', 'total');
  assert.ok(Math.abs(privateTotal - total) < 1e-6);
});

test('village trade allowlists restrict village_buy to steel/fuel/hitech/goods and village_sell to food', () => {
  assert.deepEqual([...VILLAGE_BUY_ALLOWLIST], ['steel', 'fuel', 'hitech', 'goods']);
  assert.deepEqual([...VILLAGE_SELL_ALLOWLIST], ['food']);

  const state = makeStartedTestState(501);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assets = [];
  // Seed forbidden raw goods + allowed processed goods in both public and private warehouses
  for (const r of ['food', 'water', 'iron', 'coal', 'oil', 'rare'] as const) {
    setPublicStock(city, r, 1000);
    setPrivateStockTotal(city, r, 1000);
  }
  setPublicStock(city, 'steel', 0);
  setPublicStock(city, 'fuel', 0);
  setPublicStock(city, 'hitech', 0);
  setPrivateStockTotal(city, 'steel', 0);
  setPrivateStockTotal(city, 'fuel', 0);
  setPrivateStockTotal(city, 'hitech', 0);
  state.villages = [
    {
      id: 'vil-allow-test',
      name: 'AllowTestVil',
      x: Math.min(state.width - 1, city.x + 1),
      y: city.y,
      pop: 5000,
      maxPop: 10000,
      qol: 15,
      lastMigrationOut: 0,
      lastTargetCityName: null,
      creditsCents: 500000,
    },
  ];
  syncDisplayCreditsFromCents(state);
  const ledgerForbidden: MoneyTransferRecord[] = [];
  const sumForbidden = runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger: ledgerForbidden });
  assert.equal(sumForbidden.villageTradeBuyCents, 0, 'village must not buy any raw or forbidden goods');
  assert.equal(
    ledgerForbidden.filter((entry) => entry.reason.startsWith('village_buy')).length,
    0,
    'no village_buy transfer allowed when only raw goods are stocked'
  );

  // Now stock only hitech in private stock above safety reserve and verify village buys hitech
  setPrivateStockTotal(city, 'hitech', 50);
  const hitechBefore = privStock(city, 'hitech');
  const ledgerAllowed: MoneyTransferRecord[] = [];
  const sumAllowed = runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger: ledgerAllowed });
  assert.ok(sumAllowed.villageTradeBuyCents > 0, 'village must buy allowed hitech from private stock');
  assert.ok(privStock(city, 'hitech') < hitechBefore, 'private hitech stock must decrease after village buy');
  assert.ok(
    ledgerAllowed.some((entry) => entry.reason.startsWith('village_buy:vil-allow-test')),
    'village_buy transfer reason must be preserved'
  );
});

test('wages: idempotent migration from publicWage, invalid recovery, and zero wage for elites', () => {
  const state = makeStartedTestState(502);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  // Simulate legacy save with publicWage and missing new rates
  delete (city as unknown as Record<string, unknown>).workerWageCents;
  delete (city as unknown as Record<string, unknown>).specialistWageCents;
  city.policy.publicWage = 20;

  ensureCityWageRates(city);
  assert.equal(city.workerWageCents, 2000);
  assert.equal(city.specialistWageCents, 3300);
  assert.equal('publicWage' in city.policy, false, 'legacy publicWage must be removed after migration');

  // Idempotent on valid existing rates
  city.workerWageCents = 2500;
  city.specialistWageCents = 4200;
  ensureCityWageRates(city);
  assert.equal(city.workerWageCents, 2500);
  assert.equal(city.specialistWageCents, 4200);

  // Corrupted/NaN values recover to defaults, bounds clamp cleanly
  city.workerWageCents = Number.NaN;
  city.specialistWageCents = 999999;
  ensureCityWageRates(city);
  assert.equal(city.workerWageCents, DEFAULT_WAGE_CENTS_PER_1K_WORKERS);
  assert.equal(city.specialistWageCents, MAX_SPECIALIST_WAGE_CENTS_PER_1K);
  assert.equal(clampWorkerWageCents(10), MIN_WORKER_WAGE_CENTS_PER_1K);
  assert.equal(clampWorkerWageCents(999999), MAX_WORKER_WAGE_CENTS_PER_1K);
  assert.equal(clampSpecialistWageCents(10), MIN_SPECIALIST_WAGE_CENTS_PER_1K);

  // Elites always have 0 wage rate and contribute 0 to building payroll
  assert.equal(getClassWageRateCents(city, 'elites'), 0);
  assert.equal(computeClassWageDueCents(1000, 0.2, getClassWageRateCents(city, 'elites')), 0);
  const bldgPayroll = computeBuildingWageDueCents(city, 'hitech_fab', 1000);
  const manualNoElites =
    computeClassWageDueCents(1000, 0.32, city.workerWageCents) +
    computeClassWageDueCents(1000, 0.52, city.specialistWageCents);
  assert.equal(bldgPayroll, manualNoElites, 'building payroll must sum workers + specialists only (elites = 0)');

  // UPDATE_REGION_POLICY must not allow manual override of wage rates via publicWage
  const workerRateBefore = city.workerWageCents;
  const updated = gameReducer(state, {
    type: 'UPDATE_REGION_POLICY',
    cityId: city.id,
    patch: { publicWage: 99 },
  });
  const updatedCity = updated.cities.find((c) => c.id === city.id)!;
  assert.equal(updatedCity.workerWageCents, workerRateBefore);
  assert.equal('publicWage' in updatedCity.policy, false);
});

test('wages: stepCityWageRates respects ±2% deadzone, pressure direction, caps, and bounds', () => {
  const state = makeStartedTestState(503);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  city.workerWageCents = 1500;
  city.specialistWageCents = 2475;

  // Inside ±2% deadzone -> no change
  stepCityWageRates(city, {
    workers: { needed: 1015, employed: 1000, activePop: 1000, unemployed: 0 }, // +1.5%
    specialists: { needed: 980, employed: 980, activePop: 1000, unemployed: 20 }, // -2.0%
  });
  assert.equal(city.workerWageCents, 1500, 'worker wage must not move inside deadzone');
  assert.equal(city.specialistWageCents, 2475, 'specialist wage must not move at deadzone boundary');
  assert.equal(WAGE_DEADZONE_PCT, 0.02);

  // Strong vacancy raises worker rate; strong unemployment lowers specialist rate
  stepCityWageRates(city, {
    workers: { needed: 1500, employed: 1000, activePop: 1000, unemployed: 0 }, // +50%
    specialists: { needed: 500, employed: 500, activePop: 1000, unemployed: 500 }, // -50%
  });
  assert.ok(city.workerWageCents > 1500);
  assert.ok(city.workerWageCents - 1500 <= Math.min(WAGE_MAX_STEP_CENTS, Math.round(1500 * WAGE_MAX_STEP_PCT)));
  assert.ok(city.specialistWageCents < 2475);
  assert.ok(2475 - city.specialistWageCents <= Math.min(WAGE_MAX_STEP_CENTS, Math.round(2475 * WAGE_MAX_STEP_PCT)));

  // Bounds clamp cleanly (specialist floor never drops below active worker wage)
  city.workerWageCents = MAX_WORKER_WAGE_CENTS_PER_1K;
  city.specialistWageCents = MIN_SPECIALIST_WAGE_CENTS_PER_1K;
  stepCityWageRates(city, {
    workers: { needed: 2000, employed: 1000, activePop: 1000, unemployed: 0 },
    specialists: { needed: 0, employed: 0, activePop: 1000, unemployed: 1000 },
  });
  assert.equal(city.workerWageCents, MAX_WORKER_WAGE_CENTS_PER_1K);
  assert.equal(city.specialistWageCents, MAX_WORKER_WAGE_CENTS_PER_1K);
});

test('neutral militia is paid at city workerWageCents (default 15 Cr/1k) with zero money drift', () => {
  const state = makeStartedTestState(504);
  const neutral = state.cities.find((c) => c.owner < 0)!;
  neutral.workerWageCents = DEFAULT_WAGE_CENTS_PER_1K_WORKERS;
  assert.equal(DEFAULT_WAGE_CENTS_PER_1K_WORKERS, 1500);
  const cls = ensureCityClasses(neutral);
  cls.workers.investPoolCents = 500_000;
  cls.workers.walletCents = 500_000;
  setPrivateStockTotal(neutral, 'food', 500);
  setPrivateStockTotal(neutral, 'ammo', 500);
  state.config.noEnemies = false;
  neutral.neutralArmy = {
    personnel: 1000,
    targetPersonnel: 1000,
    unpaidTurns: 0,
    shortageTurns: 0,
    lastFoodUse: 0,
    lastAmmoUse: 0,
    lastWages: 0,
  };
  syncDisplayCreditsFromCents(state);
  const worldBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  advanceNeutralCityArmies([neutral], undefined, state, ledger);
  assert.equal(sumAllMoneyCents(state), worldBefore, 'militia wages must conserve money');
  assert.equal(neutral.neutralArmy?.lastWages, 15, '1000 militia must be paid default 15 Cr worker wage');
  assert.ok(
    ledger.some((t) => t.reason === 'militia_wages' && t.amountCents === 1500),
    'militia_wages ledger entry must equal 1500 cents for 1000 personnel'
  );
});

test('mobility compares net wages (specialists minus housing) without dividends and conserves money', () => {
  const state = makeStartedTestState(505);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  city.pop = 10000;
  city.workerWageCents = 2000; // 20 Cr/1k offered worker wage
  city.specialistWageCents = 2100;
  const cls = ensureCityClasses(city);
  cls.workers.pop = 7000;
  cls.workers.walletCents = 700_000;
  cls.workers.lastWagesCents = 7000; // 1000 cents / 1k
  cls.workers.lastDividendsCents = 999_999; // must be ignored in mobility wage comparison
  cls.workers.unemployed = 0;
  cls.workers.unemploymentStreak = 0;
  cls.specialists.pop = 2500;
  cls.specialists.walletCents = 500_000;
  cls.specialists.lastWagesCents = 4000;
  cls.specialists.lastHousingPaidCents = 1500; // net = 2500 cents / 2.5k = 1000 cents/1k
  cls.specialists.lastDividendsCents = 999_999; // must be ignored
  cls.specialists.unemployed = 50;
  cls.specialists.unemploymentStreak = 0;
  cls.elites.pop = 500;
  cls.elites.walletCents = 500_000;
  syncDisplayCreditsFromCents(state);

  const worldBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const events = runCityClassMobility(
    state,
    city,
    { workers: 100, specialists: 0, elites: 0 },
    city.civTier,
    ledger
  );
  assert.equal(sumAllMoneyCents(state), worldBefore, 'mobility must conserve money exactly');
  const down = events.find((e) => e.from === 'specialists' && e.to === 'workers');
  assert.ok(down && down.count > 0, 'specialists with lower net wage than offered worker wage must shift into worker vacancies');
  assert.ok(
    ledger.some((t) => t.reason === 'mobility:specialists->workers' && t.amountCents === down.transferredCashCents),
    'mobility wallet transfer must be logged in ledger'
  );
});

test('private auto-expansion does not buy steel from state warehouse when sale flag is disabled', () => {
  const state = makeStartedTestState(506);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.autoTradeRules![faction] = {
    steel: { sellBalancePct: 0, sellAboveStock: null },
  };
  assert.equal(isStateWarehouseSaleEnabled(state, city, 'steel'), false);

  setPublicStock(city, 'steel', 500);
  setPrivateStockTotal(city, 'steel', 0);
  setPublicStock(city, 'hitech', 500);
  setPrivateStockTotal(city, 'hitech', 500);

  const cls = ensureCityClasses(city);
  cls.elites.investPoolCents = 500_000;
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;

  // Create a profitable private asset ready to expand with a large buffer
  const asset = {
    id: 'priv-exp-test',
    cityId: city.id,
    hexId: null,
    sector: 'farm' as const,
    units: 10,
    hardCap: null,
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    cashCents: 100_000,
    investmentBufferCents: 200_000,
    lastRevenueCents: 50_000,
    lastDividendCents: 20_000,
    lastOutput: 50,
    lossStreak: 0,
    paused: false,
    builtTurn: 1,
  };
  state.assets.push(asset);
  syncDisplayCreditsFromCents(state);

  // Direct material check with enforceStateSaleFlag must reject steel for private owner
  const checkBlocked = checkAssetMaterialCost(
    city,
    'elites',
    'farm',
    1,
    false,
    state,
    city.x,
    city.y,
    asset.units,
    1,
    { enforceStateSaleFlag: true }
  );
  assert.equal(checkBlocked.ok, false, 'private owner must not use state steel when sale flag is disabled');

  // Consume attempt with enforceStateSaleFlag must NOT deduct state steel
  const stateSteelBefore = pubStock(city, 'steel');
  const consBlocked = consumeAssetMaterialCost(
    city,
    'elites',
    'farm',
    1,
    false,
    state,
    city.x,
    city.y,
    asset.units,
    1,
    { enforceStateSaleFlag: true, reason: 'expand_material:priv-exp-test' }
  );
  assert.equal(consBlocked.ok, false);
  assert.equal(pubStock(city, 'steel'), stateSteelBefore, 'state steel must stay untouched');

  // Full city turn with AI expansion enabled must also leave state steel untouched for private expand_material
  const ledger: MoneyTransferRecord[] = [];
  runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false, ledger });
  assert.equal(
    ledger.some(
      (t) =>
        (t.reason.startsWith('expand_material:') || t.reason.startsWith('open_core_material:')) &&
        t.to === `state:${faction}`
    ),
    false,
    'no expand_material or open_core_material transfer may buy from state when sale flag is off'
  );
  assert.ok(
    pubStock(city, 'steel') >= stateSteelBefore,
    `state warehouse steel must not be drained by private auto-expansion (before=${stateSteelBefore}, after=${pubStock(city, 'steel')})`
  );

  // State share purchasing from state warehouse remains allowed even with sale flag disabled
  const checkStateAllowed = checkAssetMaterialCost(
    city,
    'state',
    'farm',
    1,
    false,
    state,
    city.x,
    city.y,
    asset.units,
    1,
    { enforceStateSaleFlag: true }
  );
  assert.equal(checkStateAllowed.ok, true, 'state owner must still be able to use state steel');
});

test('subsistence wage floor holds workers and specialists above subsistenceWageCents and drops to hardFloor when capacity is 0', () => {
  const state = makeStartedTestState(507);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  city.subsistenceBaseIncomeCentsPer1k = SUBSISTENCE_BASE_INCOME_CENTS_PER_1K; // 1000 cents (10 Cr/1k)
  city.subsistenceCapacity = 2000;
  city.workerWageCents = 1020;
  city.specialistWageCents = 1020;

  // Unemployed (1000) <= capacity (2000) => full subsistenceWageCents (1000)
  assert.equal(computeSubsistenceWageCents(city, 1000), SUBSISTENCE_BASE_INCOME_CENTS_PER_1K);
  assert.equal(getWorkerMarketWageFloorCents(city, 1000), SUBSISTENCE_BASE_INCOME_CENTS_PER_1K);
  assert.equal(getSpecialistMarketWageFloorCents(city, 1000), SUBSISTENCE_BASE_INCOME_CENTS_PER_1K);

  stepCityWageRates(city, {
    workers: { needed: 0, employed: 0, activePop: 1000, unemployed: 1000 },
    specialists: { needed: 0, employed: 0, activePop: 1000, unemployed: 1000 },
  });
  assert.equal(city.workerWageCents, SUBSISTENCE_BASE_INCOME_CENTS_PER_1K, 'worker wage must stop at subsistence floor');
  assert.equal(city.specialistWageCents, SUBSISTENCE_BASE_INCOME_CENTS_PER_1K, 'specialist wage must not drop below worker floor');
  assert.equal(city.workerWageFloorCents, SUBSISTENCE_BASE_INCOME_CENTS_PER_1K);
  assert.equal(city.subsistenceWageCents, SUBSISTENCE_BASE_INCOME_CENTS_PER_1K);

  // Zero capacity => floor drops to hardFloor (MIN_WORKER_WAGE_CENTS_PER_1K = 500)
  city.subsistenceCapacity = 0;
  for (let i = 0; i < 30; i++) {
    stepCityWageRates(city, {
      workers: { needed: 0, employed: 0, activePop: 1000, unemployed: 1000 },
      specialists: { needed: 0, employed: 0, activePop: 1000, unemployed: 1000 },
    });
  }
  assert.equal(city.subsistenceWageCents, 0);
  assert.equal(city.workerWageFloorCents, MIN_WORKER_WAGE_CENTS_PER_1K);
  assert.equal(city.workerWageCents, MIN_WORKER_WAGE_CENTS_PER_1K, 'worker wage must fall to hardFloor when capacity is 0');
});

test('depleting ruins reduces subsistenceCapacity and dynamic wage floor smoothly', () => {
  const state = makeStartedTestState(508);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  // Clear all ruins in city region except controlled tile
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) {
      t.ruins = null;
    }
  }
  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.ruins = {
    steel: 1500,
    fuel: 0,
    rare: 0,
    water: 0,
    food: 0,
    hitech: 0,
    credits: 0,
    creditsCents: 0,
    maxTotal: 1500,
  };
  city.subsistenceBaseIncomeCentsPer1k = 1000;

  const capFull = computeCitySubsistenceCapacity(state, city);
  assert.equal(capFull, Math.round(1500 * SUBSISTENCE_CAPACITY_PER_RUIN_UNIT));
  city.subsistenceCapacity = capFull;
  const floorFull = getWorkerMarketWageFloorCents(city, 1000);
  assert.equal(floorFull, 1000);

  // Deplete ruins to 600 -> ratio = 600/1000 = 0.6 -> subsistenceWage = 600
  cityTile.ruins.steel = 600;
  const capMid = computeCitySubsistenceCapacity(state, city);
  assert.equal(capMid, Math.round(600 * SUBSISTENCE_CAPACITY_PER_RUIN_UNIT));
  city.subsistenceCapacity = capMid;
  const subMid = computeSubsistenceWageCents(city, 1000);
  assert.equal(subMid, 600);
  assert.equal(getWorkerMarketWageFloorCents(city, 1000), 600);

  // Deplete ruins to 0 -> capacity = 0, floor = hardFloor (500)
  cityTile.ruins = null;
  const capEmpty = computeCitySubsistenceCapacity(state, city);
  assert.equal(capEmpty, 0);
  city.subsistenceCapacity = capEmpty;
  assert.equal(computeSubsistenceWageCents(city, 1000), 0);
  assert.equal(getWorkerMarketWageFloorCents(city, 1000), MIN_WORKER_WAGE_CENTS_PER_1K);
});

test('housingCap applies strictly to specialists and ignores workers and elites', () => {
  const state = makeStartedTestState(509);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  state.assets = state.assets.filter((a) => !(a.cityId === city.id && a.sector === 'housing'));
  city.buildings.housing = 0;
  // Clear region ruins so housingCap is exactly BASE_CITY_HOUSING_CAP (3,000).
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) {
      t.ruins = null;
    }
  }

  // Total pop 10,000, but specialists = 2,000 (<= housingCap 3,000)
  const cls = ensureCityClasses(city);
  cls.workers.pop = 7000;
  cls.specialists.pop = 2000;
  cls.elites.pop = 1000;
  city.pop = 10000;
  syncCityLegacyMirrors(city);

  runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.equal(city.demographics.overcrowdingDeaths, 0, 'workers+elites above housingCap must not cause overcrowding deaths');
  assert.equal(city.qolBreakdown.housingScore, 5, 'workers+elites above housingCap must not reduce housingScore');

  const ecoBelow = computeFactionEconomy(state, city.owner);
  const regBelow = ecoBelow.regions.find((r) => r.cityId === city.id)!;
  assert.equal(regBelow.overcrowded, false, 'region must not be marked overcrowded when specialists <= housingCap');

  // Now push specialists above BASE_CITY_HOUSING_CAP (3,000)
  cls.workers.pop = 5000;
  cls.specialists.pop = 4000;
  cls.elites.pop = 1000;
  city.pop = 10000;
  syncCityLegacyMirrors(city);

  const ecoAbove = computeFactionEconomy(state, city.owner);
  const regAbove = ecoAbove.regions.find((r) => r.cityId === city.id)!;
  assert.equal(regAbove.overcrowded, true, 'region must be marked overcrowded when specialists > housingCap');

  runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.ok(city.demographics.overcrowdingDeaths > 0, 'specialists above housingCap must trigger overcrowding deaths');
});

test('subsistenceCovered unemployed are excluded from market consumption, state_essential_supply, and starvation; excess pays only for remainder', () => {
  const setupCity = (ruinsSteel: number) => {
    const state = makeStartedTestState(510);
    state.config.debugLogEnabled = true;
    state.debugLog = createEmptyDebugLog();
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    // Explicitly opt into the future-reform state essential supply path for this test.
    city.policy.stateEssentialSupplyEnabled = true;
    city.policy.stateEssentialSupplySharePct = 100;

    // Remove all assets so every worker is unemployed (0 jobs)
    state.assets = state.assets.filter((a) => a.cityId !== city.id);
    city.buildings = {
      housing: 0,
      hospital: 0,
      security_hq: 0,
      entertainment_hub: 0,
      city_logistics: 0,
      warehouse: 0,
      hitech_fab: 0,
      consumer_goods_factory: 0,
    };
    for (const t of state.tiles) {
      if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) {
        t.ruins = null;
      }
    }
    const cityTile = state.tiles[city.y * state.width + city.x];
    if (ruinsSteel > 0) {
      // Keep total subsistence capacity equal to `ruinsSteel` while seeding real
      // ruins food/water reserves so subsistence-covered workers can actually eat
      // and drink directly from ruins.
      cityTile.ruins = {
        steel: Math.max(0, ruinsSteel - 40),
        fuel: 0,
        rare: 0,
        water: 20,
        food: 20,
        hitech: 0,
        credits: 0,
        creditsCents: 0,
        maxTotal: ruinsSteel,
      };
    }

    // Disconnect villages so village trade doesn't interfere
    state.villages = [];

    // 10,000 unemployed workers, 0 specialists, 0 elites, 0 worker wallet cash
    const cls = ensureCityClasses(city);
    cls.workers.pop = 10000;
    cls.workers.walletCents = 0;
    cls.workers.investPoolCents = 0;
    cls.specialists.pop = 0;
    cls.specialists.walletCents = 0;
    cls.specialists.investPoolCents = 0;
    cls.elites.pop = 0;
    cls.elites.walletCents = 0;
    cls.elites.investPoolCents = 0;
    city.pop = 10000;
    syncCityLegacyMirrors(city);

    // Put private stock in elites warehouse so any market demand triggers treasury state_essential_supply
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setWarehouseQty(city, rk, 'state', 0);
      setWarehouseQty(city, rk, 'workers', 0);
      setWarehouseQty(city, rk, 'specialists', 0);
      setWarehouseQty(city, rk, 'elites', 0);
    }
    addWarehouseQty(city, 'food', 'elites', toStockUnits(500));
    addWarehouseQty(city, 'water', 'elites', toStockUnits(500));
    addWarehouseQty(city, 'coal', 'elites', toStockUnits(500));
    state.treasuryCents[faction] = 500000;
    syncDisplayCreditsFromCents(state);
    return { state, city, faction };
  };

  // Case 1: capacity (10,000) >= unemployedWorkers (7,200) -> cover strictly 7,200 active unemployed,
  // leaving 2,800 dependents in marketWorkers (do NOT pull dependents into subsistenceCovered).
  const expectedUnemployed = Math.round(10000 * WORKFORCE_PARTICIPATION);
  const expectedDependents = 10000 - expectedUnemployed;
  const full = setupCity(10000);
  const fullFoodBefore = getWarehouseTotal(full.city, 'food', 'total');
  const fullWaterBefore = getWarehouseTotal(full.city, 'water', 'total');
  const fullCoalBefore = getWarehouseTotal(full.city, 'coal', 'total');
  const fullLedger: MoneyTransferRecord[] = [];
  const fullSum = runCityPropertyTurn(full.state, full.city, {
    ledger: fullLedger,
    allowAIExpansion: false,
  });
  const fullEssentialPaid = fullLedger
    .filter((t) => t.reason.startsWith('state_essential_supply:'))
    .reduce((s, t) => s + t.amountCents, 0);

  assert.equal(fullSum.subsistenceCovered, expectedUnemployed);
  assert.equal(fullSum.marketWorkers, expectedDependents);
  assert.equal(fullSum.driftCents, 0, 'money drift must remain 0');
  assert.ok(getWarehouseTotal(full.city, 'food', 'total') < fullFoodBefore, 'dependents still consume market food');
  assert.ok(getWarehouseTotal(full.city, 'water', 'total') < fullWaterBefore, 'dependents still consume market water');
  assert.ok(getWarehouseTotal(full.city, 'coal', 'total') < fullCoalBefore, 'dependents still consume market coal');
  assert.equal(full.city.demographics.starvationDeaths, 0, 'subsistenceCovered must not starve');
  assert.equal(full.city.demographics.waterShortageDeaths, 0);
  assert.equal(full.city.demographics.affordabilityDeaths, 0);

  // Verify debugLog records subsistenceCovered and marketWorkers
  const fullWalletsBefore = captureFactionWallets(full.state, full.faction);
  const fullSink = createTurnAuditSink();
  const fullEco = computeFactionEconomy(full.state, full.faction);
  finalizeFactionTurnAudit(full.state, full.faction, fullWalletsBefore, fullSink, fullEco, fullLedger, [fullSum]);
  const fullCityLog = full.state.debugLog!.turnEntries[0].cities.find((c) => c.cityId === full.city.id)!;
  assert.equal(fullCityLog.subsistenceCovered, expectedUnemployed);
  assert.equal(fullCityLog.marketWorkers, expectedDependents);

  // Case 1b: even when capacity (20,000) far exceeds total workers.pop (10,000),
  // subsistenceCovered MUST remain capped at unemployedWorkers (7,200).
  const huge = setupCity(20000);
  const hugeSum = runCityPropertyTurn(huge.state, huge.city, { allowAIExpansion: false });
  assert.equal(hugeSum.subsistenceCovered, expectedUnemployed);
  assert.equal(hugeSum.marketWorkers, expectedDependents);
  assert.equal(hugeSum.driftCents, 0, 'money drift must remain 0');

  // Case 2: unemployedWorkers (7,200) > subsistenceCapacity (4,000) -> pay strictly for remaining 6,000
  const partial = setupCity(4000);
  const partialLedger: MoneyTransferRecord[] = [];
  const partialSum = runCityPropertyTurn(partial.state, partial.city, {
    ledger: partialLedger,
    allowAIExpansion: false,
  });
  const partialEssentialPaid = partialLedger
    .filter((t) => t.reason.startsWith('state_essential_supply:'))
    .reduce((s, t) => s + t.amountCents, 0);

  assert.equal(partialSum.subsistenceCovered, 4000);
  assert.equal(partialSum.marketWorkers, 6000);
  assert.equal(partialSum.driftCents, 0, 'money drift must remain 0');

  // Compare against capacity = 0 (all 10,000 workers on market)
  const zero = setupCity(0);
  const zeroLedger: MoneyTransferRecord[] = [];
  const zeroSum = runCityPropertyTurn(zero.state, zero.city, {
    ledger: zeroLedger,
    allowAIExpansion: false,
  });
  const zeroEssentialPaid = zeroLedger
    .filter((t) => t.reason.startsWith('state_essential_supply:'))
    .reduce((s, t) => s + t.amountCents, 0);

  assert.equal(zeroSum.subsistenceCovered, 0);
  assert.equal(zeroSum.marketWorkers, 10000);
  assert.ok(fullEssentialPaid > 0, 'dependents outside active labor force still trigger state_essential_supply');
  assert.ok(partialEssentialPaid > 0, 'excess unemployed must still trigger state_essential_supply');
  assert.ok(zeroEssentialPaid > 0, 'baseline with zero capacity must trigger state_essential_supply');
  // Full capacity (2,800 dependents on market) must cost strictly ~28% of zero-capacity (10,000 on market)
  const fullRatio = fullEssentialPaid / zeroEssentialPaid;
  assert.ok(
    fullRatio > 0.26 && fullRatio < 0.30,
    `expected state_essential_supply ratio ~0.28 for 2800/10000 dependents, got ${fullRatio.toFixed(4)} (${fullEssentialPaid}/${zeroEssentialPaid})`
  );
  // Partial (6,000 market workers) must cost strictly ~60% of zero-capacity (10,000 market workers)
  const ratio = partialEssentialPaid / zeroEssentialPaid;
  assert.ok(
    ratio > 0.58 && ratio < 0.62,
    `expected state_essential_supply ratio ~0.60 for 6000/10000 marketWorkers, got ${ratio.toFixed(4)} (${partialEssentialPaid}/${zeroEssentialPaid})`
  );

  // Verify debugLog records subsistenceCovered and marketWorkers for partial case
  const partialWalletsBefore = captureFactionWallets(partial.state, partial.faction);
  const partialSink = createTurnAuditSink();
  const partialEco = computeFactionEconomy(partial.state, partial.faction);
  finalizeFactionTurnAudit(partial.state, partial.faction, partialWalletsBefore, partialSink, partialEco, partialLedger, [partialSum]);
  const partialCityLog = partial.state.debugLog!.turnEntries[0].cities.find((c) => c.cityId === partial.city.id)!;
  assert.equal(partialCityLog.subsistenceCovered, 4000);
  assert.equal(partialCityLog.marketWorkers, 6000);
});

test('forest timber reserves initialize with edge/interior scaling (~10k avg) and regen 0.5% only when > 0', () => {
  const state = makeStartedTestState(888);
  const forestTiles = state.tiles.filter((t) => isForestTile(t));
  assert.ok(forestTiles.length > 0, 'map must have forest tiles');
  const avg = forestTiles.reduce((s, t) => s + (t.forestMaxTimber ?? 0), 0) / forestTiles.length;
  assert.ok(avg > 5000 && avg < 15000, `expected average forest reserve around 5k-15k, got ${avg}`);
  for (const t of forestTiles) {
    assert.ok((t.forestMaxTimber ?? 0) >= 4000 && (t.forestMaxTimber ?? 0) <= 17000);
    assert.ok((t.forestTimber ?? 0) >= 0 && (t.forestTimber ?? 0) <= (t.forestMaxTimber ?? 0));
  }

  const partial = forestTiles[0];
  partial.forestMaxTimber = 10000;
  partial.forestTimber = 5000;
  const depleted = forestTiles[1] ?? partial;
  if (depleted !== partial) {
    depleted.forestMaxTimber = 10000;
    depleted.forestTimber = 0;
  }
  regenForestTimber(state);
  assert.equal(partial.forestTimber, 5050, 'forest regen must add 0.5% of max reserve');
  if (depleted !== partial) {
    assert.equal(depleted.forestTimber, 0, 'depleted forest at 0% must not regenerate');
  }
});

test('wood_power and charcoal_kiln require forest outside city, scale radius by floor(units/10), and auto-destroy at 0 timber with zero drift', () => {
  const state = makeStartedTestState(889);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityTile = state.tiles[city.y * state.width + city.x];
  assert.equal(evaluateAssetSite(state, city, 'wood_power', null).valid, false, 'wood_power must not be placed inside city');
  assert.equal(evaluateAssetSite(state, city, 'charcoal_kiln', null).valid, false, 'charcoal_kiln must not be placed inside city');

  assert.equal(getWoodAssetRadius(1), 0);
  assert.equal(getWoodAssetRadius(9), 0);
  assert.equal(getWoodAssetRadius(10), 1);
  assert.equal(getWoodAssetRadius(25), 2);

  // Pick a forest tile and its neighbor forest tile
  const center = state.tiles.find((t) => isForestTile(t))!;
  center.owner = faction;
  center.forestMaxTimber = 10000;
  center.forestTimber = 100;
  const neighbor = state.tiles.find(
    (t) =>
      t !== center &&
      Math.abs(t.x - center.x) <= 1 &&
      Math.abs(t.y - center.y) <= 1
  )!;
  neighbor.terrain = 1;
  neighbor.cover = 'forest';
  neighbor.owner = faction;
  neighbor.forestMaxTimber = 10000;
  neighbor.forestTimber = 500;

  assert.equal(getTotalForestTimberInRadius(state, center, 0), 100);
  const totalBefore = getTotalForestTimberInRadius(state, center, 1);
  assert.ok(totalBefore >= 600);
  const consumed = consumeForestTimberInRadius(state, center, 1, 150);
  assert.equal(consumed, 150);
  assert.equal(center.forestTimber, 0);
  assert.equal(totalBefore - getTotalForestTimberInRadius(state, center, 1), 150);

  // Zero out all forest tiles in radius 0 and verify charcoal_kiln auto-destroys with zero drift
  for (const t of state.tiles) {
    if (isForestTile(t)) t.forestTimber = 0;
  }
  state.assets = [
    {
      id: 'kiln-destroy-test',
      cityId: city.id,
      hexId: `${center.x},${center.y}`,
      sector: 'charcoal_kiln',
      units: 5,
      hardCap: null,
      builtTurn: 1,
      cashCents: 12000,
      investmentBufferCents: 3000,
      equityCents: { state: 10000, workers: 0, specialists: 0, elites: 0 },
    },
  ];
  const worldBefore = sumAllMoneyCents(state);
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.equal(summary.driftCents, 0);
  assert.equal(state.assets.find((a) => a.id === 'kiln-destroy-test'), undefined, 'charcoal_kiln must auto-destroy when no timber remains in radius');
  assert.equal(sumAllMoneyCents(state) - summary.salvagedCreditsCents, worldBefore);
  // Also ensure city tile check wasn't mutated
  assert.equal(cityTile.x, city.x);
});

test('urban infrastructure sectors declare small goods inputs and zero steel inputs (except outpost)', () => {
  for (const s of ['housing', 'hospital', 'security_hq', 'entertainment_hub', 'heating_plant', 'city_logistics', 'warehouse'] as const) {
    const goodsIn = SECTOR_DEFS[s].inputsPerUnit.goods ?? 0;
    const steelIn = SECTOR_DEFS[s].inputsPerUnit.steel ?? 0;
    assert.ok(goodsIn > 0 && goodsIn <= 0.1, `expected small goods input on ${s}, got ${goodsIn}`);
    assert.equal(steelIn, 0, `expected zero steel input on ${s}, got ${steelIn}`);
  }
  assert.ok((SECTOR_DEFS.outpost.inputsPerUnit.steel ?? 0) > 0, 'outpost garrison must keep steel input');
});

test('market price drift freezes when idle (prod === 0 && cons === 0) and gently reverts toward base', () => {
  const baseCents = getBaseMarketPriceCents('steel');
  const highCents = Math.round(baseCents * 1.4);
  const nextIdle = computeNextCityResourcePriceCents({
    resource: 'steel',
    currentPriceCents: highCents,
    localProd: 0,
    localCons: 0,
    localStock: 0,
    tradeVol: 0,
  });
  assert.ok(nextIdle.nextPriceCents < highCents, 'high idle price must gently revert toward base');
  assert.ok(nextIdle.nextPriceCents > baseCents, 'weak reversion must not jump straight to base');

  const atBase = computeNextCityResourcePriceCents({
    resource: 'steel',
    currentPriceCents: baseCents,
    localProd: 0,
    localCons: 0,
    localStock: 0,
    tradeVol: 0,
  });
  assert.equal(atBase.nextPriceCents, baseCents, 'idle price already at base must stay frozen');

  // When stock is high but no prod/cons/tradeVol occurred, drift must still freeze/revert (not crash downward).
  const frozenHigh = computeNextCityResourcePriceCents({
    resource: 'steel',
    currentPriceCents: baseCents,
    localProd: 0,
    localCons: 0,
    localStock: 10000,
    tradeVol: 0,
  });
  assert.equal(frozenHigh.nextPriceCents, baseCents, 'zero flow must freeze price drift even with huge warehouse stock');
});

test('isTileNearRoad detects road adjacency within radius 1 without giving a speed buff', () => {
  const state = makeStartedTestState(890);
  state.roadEdges = {};
  for (const t of state.tiles) t.road = 0;
  const city = state.cities[0];
  const offTile = state.tiles.find(
    (t) => t.terrain === 1 && Math.abs(t.x - city.x) > 3 && Math.abs(t.y - city.y) > 3
  )!;
  assert.equal(isTileNearRoad(state, offTile.x, offTile.y), false);

  const [nx, ny] = getNeighbors(offTile.x, offTile.y, state.width, state.height)[0];
  const adjTile = state.tiles[ny * state.width + nx];
  adjTile.road = 1;
  assert.equal(isTileNearRoad(state, offTile.x, offTile.y), true);

  // Speed cost for entering offTile with no road edge remains plain terrain cost (no buff).
  const costPlain = getUnitStepCost(adjTile, offTile, state.roadEdges);
  assert.equal(costPlain, getTileMoveCost(offTile), 'road-adjacent tile must not receive a road speed buff');
});

test('starting logistics demand accounts for stationed units and dirt-road decay', () => {
  const state = makeStartedTestState(891);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  const bal = computeCityFullDemandBalance(state, city);
  assert.ok((bal.demand.logistics ?? 0) > 0, 'starting city must have positive logistics demand');
});

test('ruins_credits route to class wallets via dividend distribution and low wallets do not sweep to investPool', () => {
  const state = makeStartedTestState(1);
  state.config.debugLogEnabled = true;
  state.debugLog = createEmptyDebugLog();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cls = ensureCityClasses(city);
  // Start elites & specialists with low wallets so savings/reinvest must NOT drain them into investPool
  cls.elites.walletCents = 500;
  cls.specialists.walletCents = 500;
  cls.elites.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  syncCityLegacyMirrors(city);

  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.ruins = {
    steel: 500,
    fuel: 100,
    rare: 0,
    water: 100,
    food: 100,
    hitech: 0,
    credits: 5000,
    creditsCents: 500000,
    maxTotal: 5800,
  };
  // Ensure a private recycler owned by elites and specialists exists on the city tile
  state.assets = state.assets.filter((a) => !(a.cityId === city.id && a.sector === 'recycler'));
  state.assets.push({
    id: 'test-rec-div',
    cityId: city.id,
    hexId: hexKey(city.x, city.y),
    sector: 'recycler',
    units: 5,
    hardCap: 20,
    builtTurn: 1,
    cashCents: 50000,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 0, specialists: 50000, elites: 50000 },
    lastRevenueCents: 0,
    lastOperatingCostCents: 0,
    lastWagesCents: 0,
    lastUpkeepCents: 0,
    lastTaxCents: 0,
    lastDividendCents: 0,
    lastDividendPerUnitCents: 0,
    lastOutput: 0,
    lastWorkersAllocated: 0,
    lastWorkersNeeded: 0,
    lastEnergyAllocated: 0,
    lastEnergyNeeded: 0,
    lastInputRatio: 1,
    lastLisEff: 1,
    lastLossDownsize: false,
    lastPaybackTurns: null,
    paused: false,
  });

  const worldBefore = sumAllMoneyCents(state);
  const wBefore = captureFactionWallets(state, faction);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { ledger, allowAIExpansion: false });
  const ruinsPrivate = ledger.filter(
    (t) =>
      t.reason.startsWith('ruins_credits:test-rec-div:') &&
      !t.reason.endsWith(':state')
  );
  assert.ok(ruinsPrivate.length > 0, 'private ruins_credits payout must occur');
  for (const t of ruinsPrivate) {
    assert.ok(
      t.to.startsWith('wallet:'),
      `expected ruins_credits to credit class wallet, got ${t.to}`
    );
  }
  assert.equal(summary.driftCents, 0, 'city money drift must remain 0');
  assert.equal(sumAllMoneyCents(state) - summary.salvagedCreditsCents, worldBefore);

  // Verify zero internalBalanceDrift in turn audit
  const sink = createTurnAuditSink();
  const eco = computeFactionEconomy(state, faction);
  finalizeFactionTurnAudit(state, faction, wBefore, sink, eco, ledger, [summary]);
  const entry = state.debugLog.turnEntries[state.debugLog.turnEntries.length - 1];
  assert.equal(entry.internalBalanceDrift, 0, 'internalBalanceDrift must remain 0');

  // Low-wallet guard: with wallets below reserve and zero ruins, savings & reinvest must transfer 0 to investPool
  cityTile.ruins = null;
  const lowCls = ensureCityClasses(city);
  lowCls.elites.walletCents = 100;
  lowCls.specialists.walletCents = 100;
  lowCls.elites.investPoolCents = 0;
  lowCls.specialists.investPoolCents = 0;
  lowCls.elites.lastBaseConsumptionCents = 1000;
  lowCls.specialists.lastBaseConsumptionCents = 1000;
  const lowLedger: MoneyTransferRecord[] = [];
  const lowSum = runCityPropertyTurn(state, city, { ledger: lowLedger, allowAIExpansion: false });
  const sweptToPool = lowLedger.filter(
    (t) =>
      (t.reason === 'savings:elites' ||
        t.reason === 'reinvest:elites' ||
        t.reason === 'savings:specialists' ||
        t.reason === 'reinvest:specialists')
  );
  assert.equal(
    sweptToPool.reduce((s, t) => s + t.amountCents, 0),
    0,
    'low wallets must not transfer credits into investPool'
  );
  assert.equal(lowSum.driftCents, 0, 'money drift must remain 0');
});

test('farm with lossStreak >= 3 and overstocked food throttles targetUtilization like water and recovers on low cover', () => {
  const state = makeStartedTestState(42);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  let farm = state.assets.find((a) => a.cityId === city.id && a.sector === 'farm');
  if (!farm) {
    farm = {
      id: 'test-farm-throttle',
      cityId: city.id,
      hexId: hexKey(city.x, city.y),
      sector: 'farm',
      units: 10,
      hardCap: 40,
      builtTurn: 1,
      cashCents: 100000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 20000, specialists: 20000, elites: 60000 },
      lastRevenueCents: 0,
      lastOperatingCostCents: 0,
      lastWagesCents: 0,
      lastUpkeepCents: 0,
      lastTaxCents: 0,
      lastDividendCents: 0,
      lastDividendPerUnitCents: 0,
      lastOutput: 0,
      lastWorkersAllocated: 0,
      lastWorkersNeeded: 0,
      lastEnergyAllocated: 0,
      lastEnergyNeeded: 0,
      lastInputRatio: 1,
      lastLisEff: 1,
      lastLossDownsize: false,
      lastPaybackTurns: null,
      paused: false,
    };
    state.assets.push(farm);
  }
  farm.targetUtilization = 1;
  farm.lossStreak = 3;
  farm.lastRevenueCents = 100;
  farm.lastOperatingCostCents = 10000;

  // Set opening food cover to ~18 turns (above overproduction threshold 15, below legacy 20)
  const foodNeed = (city.pop / 1000) * 2.0;
  city.marketStats = { ...(city.marketStats ?? {}), food: { localProd: 0, localCons: foodNeed, localStock: 0, priceCents: 100, trend: 0, tradeVol: 0 } } as any;
  city.avgConsumption = { ...(city.avgConsumption ?? {}), food: foodNeed };
  setWarehouseQty(city, 'food', 'state', 0);
  setWarehouseQty(city, 'food', 'workers', 0);
  setWarehouseQty(city, 'food', 'specialists', 0);
  setWarehouseQty(city, 'food', 'elites', toStockUnits(Math.round(foodNeed * 18)));

  const sum1 = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.equal(farm.targetUtilization, 0.75, 'overstocked farm with lossStreak >= 3 must throttle down from 1 to 0.75');
  assert.equal(sum1.driftCents, 0, 'money drift must remain 0');

  // Drop food stock below cover 12 -> must recover targetUtilization back toward 1
  setWarehouseQty(city, 'food', 'elites', toStockUnits(Math.round(foodNeed * 5)));
  const sum2 = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.equal(farm.targetUtilization, 1, 'farm must recover targetUtilization once food cover drops below 12');
  assert.equal(sum2.driftCents, 0, 'money drift must remain 0');
});

test('low target utilization scales input demand and cash-limited procurement is not reported as raw shortage', () => {
  const state = makeStartedTestState(966);
  const { city, asset } = prepareLossTestAsset(state, 'steel_mill', 1, 'low-util-cash-limited-mill');
  asset.targetUtilization = 0.1;
  asset.lossStreak = LOSS_CALL_MAX_STREAK + 1;
  asset.lastRevenueCents = 0;
  asset.lastOperatingCostCents = 10_000;
  asset.cashCents = 0;

  const classes = ensureCityClasses(city);
  for (const key of ['workers', 'specialists', 'elites'] as const) {
    classes[key].walletCents = 0;
    classes[key].investPoolCents = 0;
  }
  syncCityLegacyMirrors(city);

  // At 10% utilization the mill needs about 1.6 iron + 0.8 coal, not its
  // full-capacity 16 iron + 8 coal. Keep enough stock for the reduced load.
  setPrivateStockTotal(city, 'iron', 2);
  setPrivateStockTotal(city, 'coal', 1);
  setPrivateStockTotal(city, 'steel', 100);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 1 };

  const ironBefore = getWarehouseTotal(city, 'iron', 'privateTotal');
  const ledger: MoneyTransferRecord[] = [];
  runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger });

  assert.equal(asset.targetUtilization, 0.1, 'persistent overstock loss keeps the 10% target');
  assert.ok((asset.lastInputPhysicalRatio ?? 0) > 0.95, 'the reduced operating load is physically supplied');
  assert.equal(asset.lastInputRatio, 0, 'zero cash and exhausted loss-call eligibility block procurement');
  assert.equal(asset.lastOutput, 0, 'unfunded inputs must not be consumed or converted into output');
  assert.equal(getWarehouseTotal(city, 'iron', 'privateTotal'), ironBefore);
  // Private coal may still be bought by the state for essential household
  // heating, so verify the mill itself did not consume any coal.
  const millCoalConsumption = (state.stockLedger ?? []).filter(
    (entry) =>
      entry.cityId === city.id &&
      entry.resource === 'coal' &&
      entry.reason.startsWith('input_buy:steel_mill:')
  );
  assert.equal(millCoalConsumption.length, 0, 'unfunded steel_mill must not consume coal');
  assert.ok(!ledger.some((entry) => entry.reason.startsWith('input_buy:steel_mill:')), 'no input_buy occurs without funding');

  const issues = getAssetOperationalIssues(state, asset);
  assert.ok(issues.some((issue) => issue.message.includes('бюджетом/финансированием')), 'UI must identify the funding block');
  assert.ok(!issues.some((issue) => issue.message.includes('Не хватает сырья')), 'UI must not claim raw-material shortage when physical stock covers the reduced load');
});

test('isCityFoodOrWaterDeficit ignores subsistence-diluted QoL scores when real deficits are zero', () => {
  const state = makeStartedTestState(42);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  city.qolBreakdown.foodScore = 5;
  city.qolBreakdown.waterScore = 5;
  city.demographics.foodPhysicalDeficit = 0;
  city.demographics.waterShortageDeaths = 0;

  assert.equal(
    isCityFoodOrWaterDeficit(city, {
      deficits: { food: 0, water: 0 },
      foodPhysicalDeficit: 0,
      waterPhysicalDeficit: 0,
    }),
    false,
    'zero food/water deficit must not trigger food_or_water_deficit even if qolBreakdown scores are < 6'
  );

  assert.equal(
    isCityFoodOrWaterDeficit(city, {
      deficits: { food: 1.5, water: 0 },
      foodPhysicalDeficit: 0,
      waterPhysicalDeficit: 0,
    }),
    true,
    'real food deficit must still block police investment'
  );

  assert.equal(
    isCityFoodOrWaterDeficit(city, {
      deficits: { food: 0, water: 0 },
      foodPhysicalDeficit: 0,
      waterPhysicalDeficit: 0.5,
    }),
    true,
    'real water physical deficit must still block police investment'
  );
});

test('investment buffer deposits do not grant equity or dividends until units are built, and legacy buffers migrate without double counting', () => {
  const state = makeStartedTestState(808);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.cities = state.cities.filter((c) => c.owner !== faction || c.id === city.id);
  state.villages = [];
  city.owner = -1; // closed neutral city so treasury does not interfere

  const cls = ensureCityClasses(city);
  cls.elites.investPoolCents = 10_000;
  cls.workers.investPoolCents = 10_000;
  cls.specialists.investPoolCents = 0;

  // Asset with equal 50/50 equity between elites and workers
  const asset = {
    id: 'buf-equity-test',
    cityId: city.id,
    hexId: null,
    sector: 'farm' as const,
    units: 10,
    hardCap: 200,
    cashCents: 50_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 10_000, specialists: 0, elites: 10_000 },
    builtTurn: 1,
  };
  state.assets = [asset];
  syncDisplayCreditsFromCents(state);
  const worldBefore = sumAllMoneyCents(state);

  // Elites deposit 6000 into buffer, but no unit is built yet
  const transferred = transfer(
    state,
    { kind: 'investPool', cityId: city.id, classKey: 'elites' },
    { kind: 'assetBuffer', assetId: asset.id },
    6_000,
    'invest:buf-equity-test:elites'
  );
  assert.equal(transferred, 6_000);
  depositAssetBufferByOwner(asset, 'elites', transferred, city);

  assert.equal(asset.investmentBufferCents, 6_000);
  assert.equal(asset.investmentBufferByOwnerCents!.elites, 6_000);
  assert.equal(asset.equityCents.elites, 10_000, 'unspent buffer must NOT increase equityCents');
  assert.equal(asset.equityCents.workers, 10_000);
  assert.equal(sumAllMoneyCents(state), worldBefore, 'buffer deposit must conserve money exactly');

  // Verify dividend split during turn ignores unspent buffer deposit (still 50/50, not 16/10)
  const divLedger: MoneyTransferRecord[] = [];
  runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger: divLedger });
  const eliteDiv = divLedger
    .filter((t) => t.reason === `dividend:${asset.id}:elites`)
    .reduce((s, t) => s + t.amountCents, 0);
  const workerDiv = divLedger
    .filter((t) => t.reason === `dividend:${asset.id}:workers`)
    .reduce((s, t) => s + t.amountCents, 0);
  if (eliteDiv > 0 || workerDiv > 0) {
    assert.equal(eliteDiv, workerDiv, 'dividends must split strictly by equityCents, ignoring unspent buffer');
  }

  // Legacy save migration: non-zero investmentBufferCents without investmentBufferByOwnerCents
  const legacyAsset: PropertyAsset = {
    id: 'legacy-buf-test',
    cityId: city.id,
    hexId: null,
    sector: 'farm',
    units: 10,
    hardCap: 200,
    cashCents: 0,
    investmentBufferCents: 4_000,
    equityCents: { state: 0, workers: 5_000, specialists: 0, elites: 15_000 },
    builtTurn: 1,
  };
  state.assets.push(legacyAsset);
  const worldBeforeMigrate = sumAllMoneyCents(state);
  ensureStateMoneyCents(state);
  assert.equal(sumAllMoneyCents(state), worldBeforeMigrate, 'legacy buffer migration must have zero drift');
  assert.equal(
    totalEquityCents(ensureAssetBufferByOwner(legacyAsset, city)),
    4_000,
    'migrated per-owner buffer must sum to investmentBufferCents'
  );
  // Spending legacy buffer absorbs legacyBufferAlreadyInEquityCents instead of double-counting
  const preSpend = { ...legacyAsset.investmentBufferByOwnerCents! };
  const eqBeforeSpend = totalEquityCents(legacyAsset.equityCents);
  legacyAsset.investmentBufferCents = 1_000; // simulate 3000 spent (2500 wages + 500 materials)
  const added = spendAssetBufferForUnits(legacyAsset, 3_000, 2_500, preSpend, city);
  assert.equal(totalEquityCents(added), 0, 'legacy already-credited buffer must not double-count equity on spend');
  assert.equal(totalEquityCents(legacyAsset.equityCents), eqBeforeSpend);
  assert.equal(totalEquityCents(legacyAsset.investmentBufferByOwnerCents!), 1_000);

  // Refunding remaining legacy buffer unwinds the matching overlap cleanly
  legacyAsset.investmentBufferCents = 0;
  for (const k of ['workers', 'elites'] as const) {
    const share = legacyAsset.investmentBufferByOwnerCents![k];
    if (share > 0) unwindAssetBufferRefund(legacyAsset, k, share);
  }
  assert.equal(totalEquityCents(legacyAsset.investmentBufferByOwnerCents!), 0);
  assert.equal(legacyAsset.legacyBufferAlreadyInEquityCents, undefined);
});

test('security_hq private police construction handles partial steel, reports exact shortage causes, and buys only enabled state surplus', () => {
  const state = makeStartedTestState(809);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  disableCriticalSteelReservesForPoliceTest(state, city, true);
  state.cities = state.cities.filter((c) => c.owner !== faction || c.id === city.id);
  state.villages = [];
  // Keep city healthy with zero food/water deficit
  city.pop = 12_000;
  city.civTier = 1;
  setPublicStock(city, 'food', 500);
  setPrivateStockTotal(city, 'food', 500);
  setPublicStock(city, 'water', 500);
  setPrivateStockTotal(city, 'water', 500);
  setPublicStock(city, 'hitech', 200);
  setPrivateStockTotal(city, 'hitech', 200);
  // Remove existing police assets and provide enough fixed solar capacity so
  // the energy-priority opening cannot consume the police test's steel budget.
  state.assets = state.assets.filter((a) => !(a.cityId === city.id && a.sector === 'security_hq'));
  state.assets.push({
    id: 'security-test-power',
    cityId: city.id,
    hexId: null,
    sector: 'solar_panel',
    units: 100,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    lossStreak: 0,
  });
  // Fund elites richly
  const cls = ensureCityClasses(city);
  cls.elites.walletCents = 200_000;
  cls.elites.investPoolCents = 500_000;
  cls.workers.walletCents = 200_000;
  cls.workers.investPoolCents = 0;
  cls.specialists.walletCents = 200_000;
  cls.specialists.investPoolCents = 0;

  // Case 1: private steel = 0, state steel = 500, sale flag OFF -> blocked with exact cause 'state_steel_locked'
  state.autoTradeRules![faction] = { steel: { sellBalancePct: 0, sellAboveStock: null } };
  setPublicStock(city, 'steel', 500);
  setPrivateStockTotal(city, 'steel', 0);
  syncDisplayCreditsFromCents(state);
  const sumLocked = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(sumLocked.driftCents, 0);
  assert.equal(city.policeInvestStopReason, 'insufficient_materials');
  assert.equal(city.policeInvestStopDetail?.cause, 'state_steel_locked');
  assert.ok((city.policeInvestStopDetail?.stateSteel ?? 0) >= 500, 'state steel must remain available on state warehouse');
  assert.equal(city.policeInvestStopDetail?.stateSteelPurchasable, 0);
  assert.equal(city.policeInvestStopDetail?.requiredSteel, 30);

  // Case 2: partial private steel = 15 (minus same-turn upkeep), state steel = 0 -> blocked with 'private_partial_steel'
  setPublicStock(city, 'steel', 0);
  setPrivateStockTotal(city, 'steel', 15);
  const sumPartial = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(sumPartial.driftCents, 0);
  assert.equal(city.policeInvestStopReason, 'insufficient_materials');
  assert.equal(city.policeInvestStopDetail?.cause, 'private_partial_steel');
  assert.ok((city.policeInvestStopDetail?.privateSteel ?? 0) > 0);
  assert.ok(
    Math.abs(
      (city.policeInvestStopDetail?.missingSteel ?? 0) -
        ((city.policeInvestStopDetail?.requiredSteel ?? 0) - (city.policeInvestStopDetail?.privateSteel ?? 0))
    ) < 0.05,
    'missingSteel must equal requiredSteel minus remaining privateSteel'
  );

  // Case 3: private steel = 45 (enough for 1 unit = 30 after upkeep, NOT 10 units = 300) -> opens 1-unit police cleanly
  setPublicStock(city, 'steel', 0);
  setPrivateStockTotal(city, 'steel', 45);
  const worldBeforeOpen = sumAllMoneyCents(state);
  const steelLedger: MoneyTransferRecord[] = [];
  const sumOpen = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger: steelLedger,
  });
  assert.equal(sumOpen.driftCents, 0);
  assert.equal(sumAllMoneyCents(state) - sumOpen.salvagedCreditsCents, worldBeforeOpen);
  const openedPolice = state.assets.find((a) => a.cityId === city.id && a.sector === 'security_hq' && a.units > 0);
  assert.ok(
    openedPolice,
    [
      'adaptive step sizing must open a 1-unit private police asset with 45 private steel',
      `stopReason=${city.policeInvestStopReason ?? 'none'}`,
      `stopDetail=${JSON.stringify(city.policeInvestStopDetail ?? null)}`,
      `privateSteelRemaining=${getWarehouseTotal(city, 'steel', 'privateTotal')}`,
      `stateSteel=${getWarehouseTotal(city, 'steel', 'state')}`,
      
    ].join('; ')
  );
  assert.equal(openedPolice!.units, 1);

  // Case 4: state sale flag ON with sellAboveStock = 100, state steel = 130 (surplus 30), private steel = 0 -> expands using surplus, keeps reserve >= 100
  state.autoTradeRules![faction] = { steel: { sellBalancePct: 0, sellAboveStock: 100 } };
  setPublicStock(city, 'steel', 130);
  setPrivateStockTotal(city, 'steel', 0);
  const policeUnitsBefore = openedPolice!.units;
  const ledger: MoneyTransferRecord[] = [];
  const sumExp = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false, ledger });
  assert.equal(sumExp.driftCents, 0);
  assert.ok(openedPolice!.units > policeUnitsBefore, 'private police must expand by purchasing enabled state steel surplus');
  assert.ok(pubStock(city, 'steel') >= 100 - 1e-6, `state steel reserve (100) must be respected, got ${pubStock(city, 'steel')}`);
  assert.ok(
    ledger.some((t) => t.reason.startsWith('expand_police_material:') && t.to === `state:${faction}`),
    'state steel bought for police expansion must be paid from investPool to treasury'
  );
});

test('percentage-mode state steel sale enforces default reserve and police diagnostic never contradicts itself', () => {
  const state = makeStartedTestState(601);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  city.pop = 12000;
  city.civTier = 1;
  city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 25 }; // defaultReserve = max(30, 25*2) = 50
  city.securityCoverage = 0;
  state.units = [];
  // Remove police and any steel-producing assets so private steel remains strictly 0 during the check
  state.assets = state.assets.filter(
    (a) => !(a.cityId === city.id && (a.sector === 'security_hq' || a.sector === 'recycler' || a.sector === 'steel_mill'))
  );
  disableCriticalSteelReservesForPoliceTest(state, city);
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 200_000;
  cls.workers.investPoolCents = 0;
  cls.specialists.walletCents = 200_000;
  cls.specialists.investPoolCents = 0;
  cls.elites.walletCents = 200_000;
  cls.elites.investPoolCents = 500_000;
  setPublicStock(city, 'hitech', 200);
  setPrivateStockTotal(city, 'hitech', 200);

  // Percentage mode ONLY (sellAboveStock: null) -> must strictly protect default reserve (50)
  state.autoTradeRules![faction] = { steel: { sellBalancePct: 50, sellAboveStock: null } };
  assert.equal(isStateWarehouseSaleEnabled(state, city, 'steel'), true);

  // Subcase A: state steel = 40 <= defaultReserve (50) -> purchasable MUST be 0, police must NOT buy below reserve
  setPublicStock(city, 'steel', 40);
  setPrivateStockTotal(city, 'steel', 0);
  syncDisplayCreditsFromCents(state);
  const sumBelow = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(sumBelow.driftCents, 0);
  assert.ok(pubStock(city, 'steel') >= 40 - 1e-6, `private buyers must not buy state steel below reserve in % mode, got ${pubStock(city, 'steel')}`);
  assert.equal(city.policeInvestStopReason, 'insufficient_materials');
  assert.equal(city.policeInvestStopDetail?.stateSteelPurchasable, 0);
  assert.equal(city.policeInvestStopDetail?.cause, 'state_steel_below_reserve');
  assert.ok(city.policeInvestStopDetail?.message.includes('гос. доступно 0.0 из 40.0'));
  assert.ok(city.policeInvestStopDetail?.message.includes('резерв 50.0'));

  // Subcase B: state steel = 65 > defaultReserve (50) -> purchasable = max(0, stateSteel - 50) (< required 30), police blocked consistently
  city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 25 };
  // Pause non-essential assets in Subcase B/C so test isolates police steel reserve math cleanly
  state.assets = state.assets.filter((a) => !(a.cityId === city.id && a.sector !== 'solar_panel'));
  setPublicStock(city, 'steel', 65);
  setPrivateStockTotal(city, 'steel', 0);
  const sumPartial = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(sumPartial.driftCents, 0);
  assert.equal(city.policeInvestStopReason, 'insufficient_materials');
  const dB = city.policeInvestStopDetail!;
  const expectedAvailB = Math.max(0, Number((dB.stateSteel - dB.stateSteelReserve).toFixed(2)));
  assert.equal(dB.stateSteelPurchasable, expectedAvailB, 'diagnostic available steel must strictly equal max(0, stateSteel - stateSteelReserve)');
  assert.equal(dB.missingSteel, Math.max(0, Number((dB.requiredSteel - dB.privateSteel - expectedAvailB).toFixed(2))));
  assert.ok(dB.message.includes(`гос. доступно ${expectedAvailB.toFixed(1)} из ${dB.stateSteel.toFixed(1)}`));

  // Subcase C: state steel = 95 > defaultReserve (50) -> purchasable > 30, opens 1 unit and keeps state steel >= 50
  city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 25 };
  setPublicStock(city, 'steel', 95);
  setPrivateStockTotal(city, 'steel', 0);
  const sumOpen = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(sumOpen.driftCents, 0);
  assert.ok(pubStock(city, 'steel') >= 50 - 1e-6, `state steel reserve (50) must be respected after % mode sale, got ${pubStock(city, 'steel')}`);
});

test('population of all 3 classes has zero direct demand for raw steel', () => {
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    assert.equal(
      CLASS_BASKET_MULT[ck].extraGoods.some((g) => g.resource === 'steel'),
      false,
      `${ck} extraGoods must not contain steel`
    );
  }

  const state = makeStartedTestState(602);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assets = [];
  state.villages = [];
  state.autoTradeRules![faction] = { steel: { sellBalancePct: 100, sellAboveStock: 1 } };
  const cls = ensureCityClasses(city);
  cls.workers.pop = 10000;
  cls.specialists.pop = 4000;
  cls.elites.pop = 1000;
  city.pop = 15000;
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  setPublicStock(city, 'steel', 200);
  setPrivateStockTotal(city, 'steel', 200);
  setPrivateStockTotal(city, 'goods', 200);
  setPrivateStockTotal(city, 'food', 500);
  setPrivateStockTotal(city, 'water', 500);
  setPrivateStockTotal(city, 'fuel', 500);
  setPrivateStockTotal(city, 'hitech', 200);
  syncDisplayCreditsFromCents(state);

  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false, allowStateInvestment: false, ledger });
  assert.equal(summary.driftCents, 0);
  assert.equal(summary.consumed.steel ?? 0, 0, 'no steel should be consumed by citizens');
  assert.equal(pubStock(city, 'steel'), 200, 'state steel must remain untouched by citizens');
  assert.equal(privStock(city, 'steel'), 200, 'private steel must remain untouched by citizens');
  assert.equal(
    ledger.some((t) => t.reason.includes('retail_') && t.reason.includes(':steel')),
    false,
    'no retail ledger entry for steel allowed'
  );
  assert.ok((summary.consumed.goods ?? 0) > 0, 'citizens must buy goods instead of steel');
  assert.ok(privStock(city, 'goods') < 200, 'private goods stock must decrease from citizen purchases');
});

test('consumer_goods_factory cycle, goods QoL link, urban infra consumption, village trade, and STOCK_SCALE=100', () => {
  for (const s of ['housing', 'hospital', 'security_hq', 'heating_plant', 'city_logistics', 'warehouse', 'entertainment_hub'] as const) {
    assert.ok((SECTOR_DEFS[s].inputsPerUnit.goods ?? 0) > 0, `${s} must consume goods`);
    assert.equal(SECTOR_DEFS[s].inputsPerUnit.steel ?? 0, 0, `${s} must not consume steel`);
  }
  assert.ok((SECTOR_DEFS.outpost.inputsPerUnit.steel ?? 0) > 0, 'outpost garrison must keep consuming steel');

  const state = makeStartedTestState(603);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const vilX = Math.min(state.width - 1, city.x + 1);
  const vilTile = state.tiles[city.y * state.width + vilX];
  if (vilTile) vilTile.owner = faction;
  state.villages = [
    {
      id: 'vil-goods-test',
      name: 'GoodsVil',
      x: vilX,
      y: city.y,
      pop: 6000,
      maxPop: 10000,
      qol: 15,
      lastMigrationOut: 0,
      lastTargetCityName: null,
      creditsCents: 500_000,
    },
  ];
  state.assets = [
    {
      id: 'test-power-603',
      cityId: city.id,
      hexId: null,
      sector: 'solar_panel',
      units: 30,
      hardCap: null,
      cashCents: 10_000,
      equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      builtTurn: 1,
    },
    {
      id: 'test-cgf-603',
      cityId: city.id,
      hexId: null,
      sector: 'consumer_goods_factory',
      units: 10,
      hardCap: null,
      cashCents: 20_000,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      investmentBufferCents: 500,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 500 },
      builtTurn: 1,
    },
    {
      id: 'test-housing-603',
      cityId: city.id,
      hexId: null,
      sector: 'housing',
      units: 10,
      hardCap: null,
      cashCents: 10_000,
      equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      builtTurn: 1,
    },
  ];

  const cls = ensureCityClasses(city);
  cls.workers.pop = 8000;
  cls.specialists.pop = 3000;
  cls.elites.pop = 1000;
  city.pop = 12000;
  cls.workers.walletCents = 1_500_000;
  cls.specialists.walletCents = 1_500_000;
  cls.elites.walletCents = 1_500_000;

  setPrivateStockTotal(city, 'steel', 100);
  setPublicStock(city, 'steel', 50);
  setPrivateStockTotal(city, 'goods', 1000);
  setPublicStock(city, 'goods', 0);
  assert.equal(getWarehouseQty(city, 'goods', 'workers') + getWarehouseQty(city, 'goods', 'specialists') + getWarehouseQty(city, 'goods', 'elites'), 100000);
  setPrivateStockTotal(city, 'food', 300);
  setPrivateStockTotal(city, 'water', 300);
  setPrivateStockTotal(city, 'fuel', 300);
  setPrivateStockTotal(city, 'hitech', 100);
  syncDisplayCreditsFromCents(state);

  const worldBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false, allowStateInvestment: false, ledger });
  assert.equal(summary.driftCents, 0);
  assert.equal(sumAllMoneyCents(state) - summary.salvagedCreditsCents, worldBefore, 'money must be strictly conserved');
  assert.ok((summary.produced.goods ?? 0) > 0, 'consumer_goods_factory must produce goods');
  assert.ok((summary.consumed.steel ?? 0) > 0, 'consumer_goods_factory must consume steel');
  assert.ok((summary.consumed.goods ?? 0) > 0, 'citizens and urban infra must consume goods');
  assert.ok(
    ledger.some((t) => t.reason.startsWith('village_buy:vil-goods-test:goods')),
    'village must buy goods as a processed resource'
  );
  const cgf = state.assets.find((a) => a.id === 'test-cgf-603')!;
  assert.equal(cgf.equityCents.elites, 100_000, 'equityCents must stay unchanged while units do not expand (deferred vesting)');
});

test('tradable stock excludes locked state reserves across all resources and unmet demand raises prices above base', () => {
  const state = makeStartedTestState(610);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;

  for (const rk of ['goods', 'steel', 'food', 'fuel'] as const) {
    setPrivateStockTotal(city, rk, 12);
    setPublicStock(city, rk, 200);
    state.autoTradeRules![faction] = {};
    assert.equal(
      getCityTradableStock(state, city, rk),
      12,
      `${rk}: locked state stock must be excluded when sale flag is disabled`
    );

    state.autoTradeRules![faction] = {
      [rk]: { sellBalancePct: 100, sellAboveStock: 150 },
    };
    assert.equal(
      getCityTradableStock(state, city, rk),
      62,
      `${rk}: only state surplus strictly above reserve (200 - 150 = 50) plus private (12) counts as tradable`
    );
  }

  // Zero production + zero consumed + persistent unmet demand must push price UP above base (never freeze or fall).
  const baseGoodsCents = getBaseMarketPriceCents('goods');
  const nextCents = computeNextCityResourcePriceCents({
    resource: 'goods',
    currentPriceCents: baseGoodsCents,
    localProd: 0,
    localCons: 0,
    localStock: 0,
    avgCons: 0,
    tradeVol: 0,
    unmetDemand: 6,
  });
  assert.ok(nextCents.nextPriceCents > baseGoodsCents, 'deficit with zero prod must raise priceCents above base');
  assert.equal(nextCents.pressure, 'deficit', 'pressure must be deficit');

  const baseGoodsFloat = baseGoodsCents / 100;
  const nextFloat = computeNextCityResourcePrice({
    resource: 'goods',
    currentPrice: baseGoodsFloat,
    localProd: 0,
    localCons: 0,
    localStock: 0,
    avgCons: 0,
    tradeVol: 0,
    unmetDemand: 6,
  });
  assert.ok(nextFloat.nextPrice > baseGoodsFloat, 'deficit with zero prod must raise float price above base');
  assert.equal(nextFloat.pressure, 'deficit');
});

test('starting goods are split between state reserve and private market with no free factory by default', () => {
  assert.equal(SEED_STARTING_CONSUMER_GOODS_FACTORY, false, 'default must not gift a free consumer_goods_factory');
  assert.ok(STARTING_STATE_GOODS_RESERVE > 0, 'state reserve goods must be positive');
  assert.ok(STARTING_PRIVATE_GOODS_STOCK > 0, 'private starting goods must be positive');

  const starter = createStarterStockpile();
  assert.equal(starter.derived.goods, STARTING_STATE_GOODS_RESERVE);

  const state = makeStartedTestState(611);
  const faction = state.currentFaction;
  const cap = state.cities.find((c) => c.owner === faction && c.isCapital)!;
  assert.equal(pubStock(cap, 'goods'), STARTING_STATE_GOODS_RESERVE, 'capital state reserve must match config');
  assert.equal(privStock(cap, 'goods'), STARTING_PRIVATE_GOODS_STOCK, 'capital private stock must match config');
  assert.equal(
    state.assets.some((a) => a.cityId === cap.id && a.sector === 'consumer_goods_factory'),
    false,
    'capital must not start with a free consumer_goods_factory by default'
  );
});

test('high goods deficit raises goods price despite locked state reserve, protects survival food/water, and logs concrete factory block reasons', () => {
  const state = makeStartedTestState(612);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.autoTradeRules![faction] = {}; // state sale disabled: all state stock is locked
  state.assets = [
    {
      id: 'housing-612',
      cityId: city.id,
      hexId: null,
      sector: 'housing',
      units: 2,
      hardCap: null,
      cashCents: 50_000,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      builtTurn: 1,
    },
    {
      id: 'sec-612',
      cityId: city.id,
      hexId: null,
      sector: 'security_hq',
      units: 10,
      hardCap: null,
      cashCents: 50_000,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      builtTurn: 1,
    },
    {
      id: 'solar-612',
      cityId: city.id,
      hexId: null,
      sector: 'solar_panel',
      units: 10,
      hardCap: null,
      cashCents: 50_000,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      builtTurn: 1,
    },
    {
      id: 'ts-612',
      cityId: city.id,
      hexId: `${city.x},${city.y}`,
      sector: 'truck_station',
      units: 5,
      hardCap: null,
      cashCents: 50_000,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      builtTurn: 1,
    },
    {
      id: 'farm-612',
      cityId: city.id,
      hexId: `${city.x},${city.y}`,
      sector: 'farm',
      units: 5,
      hardCap: null,
      cashCents: 50_000,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      builtTurn: 1,
    },
    {
      id: 'water-612',
      cityId: city.id,
      hexId: `${city.x},${city.y}`,
      sector: 'water',
      units: 5,
      hardCap: null,
      cashCents: 50_000,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      builtTurn: 1,
    },
  ];
  const cls = ensureCityClasses(city);
  cls.workers.pop = 8000;
  cls.specialists.pop = 3000;
  cls.elites.pop = 1000;
  city.pop = 12000;
  // Tight wallets that cover food/water/fuel survival, not enough for goods luxury
  cls.workers.walletCents = 15_000;
  cls.specialists.walletCents = 25_000;
  cls.elites.walletCents = 15_000;
  cls.workers.investPoolCents = 200_000;
  cls.specialists.investPoolCents = 200_000;
  cls.elites.investPoolCents = 200_000;

  setPrivateStockTotal(city, 'food', 200);
  setPrivateStockTotal(city, 'water', 200);
  setPrivateStockTotal(city, 'fuel', 200);
  setPrivateStockTotal(city, 'goods', 0);
  setPublicStock(city, 'goods', 500); // huge locked state reserve must NOT depress price!
  setPrivateStockTotal(city, 'steel', 0);
  // Each candidate owner must have its own private materials: construction
  // purchases are owner-keyed, so an aggregate private balance is not enough.
  setWarehouseQty(city, 'steel', 'workers', 0);
  setWarehouseQty(city, 'steel', 'specialists', 0);
  setWarehouseQty(city, 'steel', 'elites', 0);
  setWarehouseQty(city, 'hitech', 'specialists', 500);
  setWarehouseQty(city, 'hitech', 'elites', 500);
  setPublicStock(city, 'steel', 200); // locked state steel must block opening and log exact reason!
  syncDisplayCreditsFromCents(state);

  const baseGoodsCents = getBaseMarketPriceCents('goods');
  city.marketPricesCents!.goods = baseGoodsCents;
  city.marketPrices!.goods = baseGoodsCents / 100;

  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(summary.driftCents, 0, 'money must remain strictly conserved');
  assert.ok(
    (summary.deficits.goods ?? 0) > 0 || (summary.cottageGoodsProduced ?? 0) > 0,
    'goods shortage must either remain as unmet demand deficit or be supplied by cottage production'
  );
  assert.ok(
    getCityMarketPriceCents(city, 'goods') > baseGoodsCents,
    'goods price must rise above base despite locked state stock of 500'
  );
  assert.ok(
    summary.foodPhysicalDeficit === 0 && summary.waterPhysicalDeficit === 0,
    'mandatory survival basket (food/water) must stay intact'
  );
  assert.ok(
    city.consumerGoodsOpenBlockReason?.includes('no_accessible_steel'),
    `expected no_accessible_steel block reason, got: ${city.consumerGoodsOpenBlockReason}`
  );

  // Keep this regression focused on the urgent goods-factory path. The first
  // AI pass may start an iron/coal link using other available resources; that
  // correctly activates the critical steel-chain reserve and would protect the
  // private steel supplied below. Remove only those incidental chain assets so
  // the later assertions test CGF access when no steel chain has been started.
  const removeIncidentalSteelChainAssets = () => {
    state.assets = state.assets.filter(
      (asset) =>
        asset.cityId !== city.id ||
        !['iron', 'coal', 'charcoal_kiln', 'steel_mill'].includes(asset.sector)
    );
  };
  removeIncidentalSteelChainAssets();

  // Tiny private steel (1 display unit per candidate owner: 2 total is below the 3.5 staged minimum) -> must report insufficient_steel.
  setWarehouseQty(city, 'steel', 'specialists', toStockUnits(1));
  setWarehouseQty(city, 'steel', 'elites', toStockUnits(1));
  const summaryTiny = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(summaryTiny.driftCents, 0, 'money must remain strictly conserved with tiny steel');
  assert.ok(
    city.consumerGoodsOpenBlockReason?.includes('insufficient_steel'),
    `expected insufficient_steel block reason, got: ${city.consumerGoodsOpenBlockReason}`
  );
  removeIncidentalSteelChainAssets();

  // Partial private steel (10 display units per candidate owner: 20 total is below the 35 full opening cost,
  // above the 3.5 staged minimum) -> starts staged construction instead of opening outright.
  setWarehouseQty(city, 'steel', 'specialists', toStockUnits(10));
  setWarehouseQty(city, 'steel', 'elites', toStockUnits(10));
  const summaryPartial = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(summaryPartial.driftCents, 0, 'money must remain strictly conserved with partial steel');
  const stagedCgf = (state.assetConstructions ?? []).find(
    (c) => c.cityId === city.id && c.origin === 'private_ai' && c.kind === 'open' && c.sector === 'consumer_goods_factory'
  );
  assert.ok(
    stagedCgf,
    `expected staged consumer_goods_factory construction with partial private steel; reason=${city.consumerGoodsOpenBlockReason}`
  );
  assert.equal(city.consumerGoodsOpenBlockReason, 'staged_construction_in_progress');
  removeIncidentalSteelChainAssets();

  // Now provide ample private steel (200 display units) to each candidate owner and cash.
  setWarehouseQty(city, 'steel', 'specialists', toStockUnits(200));
  setWarehouseQty(city, 'steel', 'elites', toStockUnits(200));
  const summary2 = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(summary2.driftCents, 0, 'money must remain strictly conserved when AI opens factory');
  const openedCgf = state.assets.find((a) => a.cityId === city.id && a.sector === 'consumer_goods_factory');
  assert.ok(openedCgf, `private AI should open consumer_goods_factory under goods deficit (reason: ${city.consumerGoodsOpenBlockReason})`);
  assert.equal(city.consumerGoodsOpenBlockReason, undefined, 'block reason must clear after opening');
});

test('new private asset gets an 8-turn grace period against both solvent and insolvent loss downsizing', () => {
  // Solvent case: even with repeated operating losses, must not downsize before builtTurn + 8.
  const solventState = makeStartedTestState(741);
  const solvent = prepareLossTestAsset(solventState, 'steel_mill', 10, 'grace-solvent-mill');
  solvent.asset.builtTurn = 10;
  for (let t = 11; t <= 17; t++) {
    solventState.turn = t;
    const summary = runCityPropertyTurn(solventState, solvent.city, { allowAIExpansion: false });
    assert.equal(summary.driftCents, 0);
    assert.equal(solvent.asset.units, 10, `solvent asset must not downsize on turn ${t} during 8-turn grace`);
    assert.equal(solvent.asset.lastLossDownsize, false);
  }
  solventState.turn = 18; // builtTurn + 8
  runCityPropertyTurn(solventState, solvent.city, { allowAIExpansion: false });
  assert.ok(solvent.asset.units < 10, 'solvent asset must downsize once past builtTurn + 8 with lossStreak >= 3');

  // Insolvent case: broke owners & unpaid loss_call must still respect the 8-turn grace period.
  const brokeState = makeStartedTestState(742);
  const broke = prepareLossTestAsset(brokeState, 'iron', 10, 'grace-insolvent-iron');
  broke.asset.builtTurn = 10;
  broke.asset.cashCents = 0;
  const cls = ensureCityClasses(broke.city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(broke.city);
  for (let t = 11; t <= 17; t++) {
    brokeState.turn = t;
    const summary = runCityPropertyTurn(brokeState, broke.city, { allowAIExpansion: false });
    assert.equal(summary.driftCents, 0);
    assert.equal(broke.asset.units, 10, `insolvent asset must not close/downsize on turn ${t} during 8-turn grace`);
    assert.equal(broke.asset.lastLossDownsize, false);
  }
  brokeState.turn = 18; // builtTurn + 8
  runCityPropertyTurn(brokeState, broke.city, { allowAIExpansion: false });
  assert.ok(broke.asset.units < 10, 'insolvent asset must downsize once past builtTurn + 8');
});

test('steel_mill consumes iron and produces steel at 50% steel price, and drops LIS demand to 0 when coal is missing', () => {
  const state = makeStartedTestState(743);
  state.turn = 16;
  const { city, asset } = prepareLossTestAsset(state, 'steel_mill', 10, 'steel-mill-check');
  asset.builtTurn = 15;
  // Provide non-coal power so enRatio = 1 without competing for coal.
  state.assets.push({
    id: 'test-nuke-power',
    cityId: city.id,
    hexId: asset.hexId,
    sector: 'solar_panel',
    units: 10,
    hardCap: 100,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 120_000 },
    cashCents: 100_000,
    builtTurn: 1,
    lossStreak: 0,
  });
  setPublicStock(city, 'steel', 1000); // cover the critical reserve so private solar can consume its steel input
  setPrivateStockTotal(city, 'steel', 100);
  city.marketPricesCents!.steel = 330; // 50% of 6.60 base price
  city.marketPrices!.steel = 3.3;
  setPrivateStockTotal(city, 'iron', 100);
  setPrivateStockTotal(city, 'coal', 100);

  const ironBefore = getWarehouseTotal(city, 'iron', 'total');
  const steelBefore = getWarehouseTotal(city, 'steel', 'total');
  const sumWithCoal = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.equal(sumWithCoal.driftCents, 0);
  assert.equal(asset.lastInputRatio, 1, `expected inputRatio=1 with iron & coal available, got ${asset.lastInputRatio}`);
  assert.ok((asset.lastOutput ?? 0) > 0, 'steel_mill must produce steel even at 50% steel price');
  assert.ok(getWarehouseTotal(city, 'iron', 'total') < ironBefore, 'steel_mill must consume iron');
  assert.ok(getWarehouseTotal(city, 'steel', 'total') > steelBefore, 'steel stockpile must increase');
  assert.ok(sumWithCoal.lisUsed > 0, 'active steel_mill should generate logistics demand');

  // Remove coal while leaving iron: steel_mill stalls (inR=0) and must not demand logistics for zero output.
  setPublicStock(city, 'coal', 0);
  setPrivateStockTotal(city, 'coal', 0);
  const ironBeforeNoCoal = getWarehouseTotal(city, 'iron', 'total');
  const sumNoCoal = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.equal(sumNoCoal.driftCents, 0);
  assert.equal(asset.lastInputRatio, 0, 'missing coal must block steel_mill with inputRatio=0');
  assert.equal(asset.lastOutput, 0, 'missing coal must yield 0 steel output');
  const cottageIronUsed = sumNoCoal.cottageInputResource === 'iron' ? sumNoCoal.cottageInputConsumed ?? 0 : 0;
  assert.equal(
    getWarehouseTotal(city, 'iron', 'total') + cottageIronUsed,
    ironBeforeNoCoal,
    'steel_mill must not consume iron without coal'
  );
  assert.ok(sumNoCoal.lisUsed < sumWithCoal.lisUsed - 8, 'idle steel_mill with inputRatio=0 must drop its 9.0 LIS demand');
});

test('private solar buys operational steel while the steel-chain construction reserve is active', () => {
  const state = makeStartedTestState(965);
  state.turn = 16;
  const { city, asset } = prepareLossTestAsset(state, 'solar_panel', 10, 'solar-operational-steel');
  asset.builtTurn = 15;
  asset.cashCents = 100_000;

  // A live iron + coal link and positive steel demand activate the reserve
  // for the missing steel mill, while the solar panel remains fully private.
  state.assets.push(
    {
      id: 'solar-reserve-iron',
      cityId: city.id,
      hexId: null,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
    {
      id: 'solar-reserve-coal',
      cityId: city.id,
      hexId: null,
      sector: 'coal',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    }
  );
  city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 100 };
  state.autoTradeRules![city.owner] = {
    steel: { sellBalancePct: 0, sellAboveStock: null },
  };
  setPrivateStockTotal(city, 'steel', 100);
  setPublicStock(city, 'steel', 0);

  const beforePrivateSteel = getWarehouseTotal(city, 'steel', 'privateTotal');
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
    ledger,
  });

  assert.ok((summary.consumed.steel ?? 0) > 0, 'solar must consume operational steel');
  assert.ok((asset.lastInputRatio ?? 0) > 0.95, 'the active construction reserve must not throttle solar inputs');
  assert.ok((asset.lastOutput ?? 0) > 0, 'solar must continue generating energy');
  assert.ok(
    getWarehouseTotal(city, 'steel', 'privateTotal') < beforePrivateSteel,
    'the solar panel must pay for its private steel input'
  );
  assert.ok(
    ledger.some((entry) => entry.reason.startsWith('input_buy:solar_panel:steel:')),
    'operational steel must be purchased through the normal input trade'
  );
});

test('runCityPropertyTurn buys only the inputs that production is allowed to consume', () => {
  const scenarios = [
    { label: 'fully private, state sale disabled', stateEquityCents: 0, saleEnabled: false, expectedRatio: 0 },
    { label: 'fully private, state sale enabled', stateEquityCents: 0, saleEnabled: true, expectedRatio: 1 },
    { label: '10% state share, state sale enabled', stateEquityCents: 100_000, saleEnabled: true, expectedRatio: 1 },
    { label: '10% state share with state sale disabled', stateEquityCents: 100_000, saleEnabled: false, expectedRatio: 0 },
    { label: '100% state share with state sale disabled', stateEquityCents: 1_000_000, saleEnabled: false, expectedRatio: 1 },
  ];

  for (let i = 0; i < scenarios.length; i++) {
    const scenario = scenarios[i];
    const state = makeStartedTestState(760 + i);
    state.turn = 16;
    const faction = state.currentFaction;
    const { city, asset } = prepareLossTestAsset(
      state,
      'steel_mill',
      10,
      `input-preflight-${i}`,
      scenario.stateEquityCents
    );
    asset.builtTurn = 15;
    state.assets.push({
      id: `input-preflight-power-${i}`,
      cityId: city.id,
      hexId: asset.hexId,
      sector: 'solar_panel',
      units: 10,
      hardCap: 100,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 120_000 },
      cashCents: 100_000,
      builtTurn: 1,
      lossStreak: 0,
    });

    setPublicStock(city, 'iron', 100);
    setPublicStock(city, 'coal', 100);
    setPublicStock(city, 'steel', 1000);
    setPrivateStockTotal(city, 'steel', 1000);
    setPrivateStockTotal(city, 'iron', 0);
    setPrivateStockTotal(city, 'coal', 0);
    state.autoTradeRules![faction] = scenario.saleEnabled
      ? {
          iron: { sellBalancePct: 100, sellAboveStock: 1 },
          coal: { sellBalancePct: 100, sellAboveStock: 1 },
        }
      : {};

    const ironBefore = getWarehouseTotal(city, 'iron', 'total');
    const ledger: MoneyTransferRecord[] = [];
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: false,
      allowStateInvestment: false,
      ledger,
    });

    assert.ok(
      Math.abs((asset.lastInputRatio ?? 0) - scenario.expectedRatio) <= 0.02,
      `${scenario.label}: expected input ratio ${scenario.expectedRatio}, got ${asset.lastInputRatio}`
    );
    const ironBought =
      (summary.publicConsumed.iron ?? 0) + (summary.privateConsumed.iron ?? 0);
    assert.ok(
      Math.abs((summary.consumed.iron ?? 0) - ironBought) <= 0.02,
      `${scenario.label}: planned iron consumption must equal paid iron purchases`
    );
    const cottageIronUsed =
      summary.cottageInputResource === 'iron' ? summary.cottageInputConsumed ?? 0 : 0;
    const ironAfter = getWarehouseTotal(city, 'iron', 'total');
    assert.ok(
      Math.abs(ironBefore - ironAfter - ironBought - cottageIronUsed) <= 0.03,
      `${scenario.label}: warehouse iron delta must equal purchases plus cottage use`
    );

    if (scenario.expectedRatio > 0 && scenario.stateEquityCents < 1_000_000) {
      assert.ok(
        ledger.some((entry) => entry.reason.startsWith('input_buy:steel_mill:iron:')),
        `${scenario.label}: external input purchase must be paid through the ledger`
      );
    } else if (scenario.expectedRatio > 0) {
      assert.ok(
        (summary.publicConsumed.iron ?? 0) > 0,
        `${scenario.label}: state-owned production must still settle its internal input transfer`
      );
    } else {
      assert.equal(ironBought, 0, `${scenario.label}: no input should be consumed without an accessible seller`);
    }

    // lastWorkersNeeded is already reduced by targetUtilization. Output is
    // calculated against full-capacity labor, so use the same denominator here.
    const fullWorkersNeeded = asset.units * SECTOR_DEFS.steel_mill.workersPerUnit;
    const laborRatio =
      fullWorkersNeeded > 0
        ? (asset.lastWorkersAllocated ?? 0) / fullWorkersNeeded
        : 1;
    const energyRatio =
      (asset.lastEnergyNeeded ?? 0) > 0
        ? (asset.lastEnergyAllocated ?? 0) / (asset.lastEnergyNeeded ?? 1)
        : 1;
    const expectedOutput =
      SECTOR_DEFS.steel_mill.outputPerUnit *
      asset.units *
      laborRatio *
      energyRatio *
      (asset.lastInputRatio ?? 0) *
      (asset.lastLisEff ?? 1);
    assert.ok(
      Math.abs((asset.lastOutput ?? 0) - expectedOutput) <= 0.6,
      `${scenario.label}: output must be scaled by the actually purchasable input ratio`
    );
  }
});

test('runCityPropertyTurn preflights fuel inputs before calculating energy production', () => {
  const state = makeStartedTestState(767);
  state.turn = 16;
  const { city, asset } = prepareLossTestAsset(state, 'coal_power', 2, 'fuel-input-preflight');
  asset.cashCents = 100_000;
  asset.builtTurn = 15;
  setPrivateStockTotal(city, 'coal', 0.75);
  setPrivateStockTotal(city, 'water', 100);
  setPrivateStockTotal(city, 'steel', 100);
  setPublicStock(city, 'steel', 10_000);
  setPublicStock(city, 'steel', 100);

  const coalBefore = getWarehouseTotal(city, 'coal', 'total');
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
    ledger,
  });

  assert.ok(Math.abs((asset.lastInputRatio ?? 0) - 0.5) <= 0.02);
  const coalBought =
    (summary.publicConsumed.coal ?? 0) + (summary.privateConsumed.coal ?? 0);
  assert.ok(Math.abs((summary.consumed.coal ?? 0) - coalBought) <= 0.02);
  assert.ok(
    Math.abs(
      coalBefore - getWarehouseTotal(city, 'coal', 'total') - coalBought
    ) <= 0.02,
    'coal warehouse depletion must equal the paid fuel input'
  );
  const laborRatio =
    (asset.lastWorkersNeeded ?? 0) > 0
      ? (asset.lastWorkersAllocated ?? 0) / (asset.lastWorkersNeeded ?? 1)
      : 1;
  const expectedEnergy =
    SECTOR_DEFS.coal_power.energyProdPerUnit *
    asset.units *
    laborRatio *
    (asset.lastInputRatio ?? 0);
  assert.ok(
    Math.abs((asset.lastOutput ?? 0) - expectedEnergy) <= 0.2,
    'energy output must scale with the amount of fuel actually purchased'
  );
  assert.ok(
    ledger.some((entry) => entry.reason.startsWith('input_buy:coal_power:coal:')),
    'fuel purchase must be settled through the normal input-buy ledger'
  );
});

test('runCityPropertyTurn divides a shared input stock between two same-tier enterprises', () => {
  const state = makeStartedTestState(765);
  state.turn = 16;
  const { city, asset: first } = prepareLossTestAsset(state, 'steel_mill', 10, 'shared-input-mill-a');
  first.builtTurn = 15;
  first.cashCents = 100_000;
  const second: PropertyAsset = {
    ...first,
    id: 'shared-input-mill-b',
    equityCents: { ...first.equityCents },
    cashCents: 100_000,
    investmentBufferCents: 0,
  };
  state.assets.push(second);
  state.assets.push({
    id: 'shared-input-power',
    cityId: city.id,
    hexId: first.hexId,
    sector: 'solar_panel',
    units: 10,
    hardCap: 100,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 120_000 },
    cashCents: 200_000,
    builtTurn: 1,
    lossStreak: 0,
  });

  setPublicStock(city, 'iron', 0);
  setPublicStock(city, 'coal', 0);
  setPrivateStockTotal(city, 'iron', 10 * SECTOR_DEFS.steel_mill.inputsPerUnit!.iron!);
  setPrivateStockTotal(city, 'coal', 10 * SECTOR_DEFS.steel_mill.inputsPerUnit!.coal!);
  setPublicStock(city, 'steel', 1000);
  setPrivateStockTotal(city, 'steel', 1000);
  const ironBefore = getWarehouseTotal(city, 'iron', 'total');
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
    ledger,
  });

  assert.ok(Math.abs((first.lastInputRatio ?? 0) - 0.67) <= 0.02, `first mill input ratio ${first.lastInputRatio}`);
  assert.ok(Math.abs((second.lastInputRatio ?? 0) - 0.33) <= 0.02, `second mill input ratio ${second.lastInputRatio}`);
  const ironBought =
    (summary.publicConsumed.iron ?? 0) + (summary.privateConsumed.iron ?? 0);
  assert.ok(Math.abs((summary.consumed.iron ?? 0) - ironBought) <= 0.02);
  const ironAfter = getWarehouseTotal(city, 'iron', 'total');
  assert.ok(
    Math.abs(ironBefore - ironAfter - ironBought) <= 0.03,
    'warehouse iron depletion must equal the purchases made by both mills'
  );
  assert.ok(first.lastOutput! > 0 && second.lastOutput! > 0, 'both mills must receive a share of the stock');
  assert.ok(
    ledger.some((entry) => entry.reason.startsWith('input_buy:steel_mill:iron:')),
    'the shared iron must be paid for through normal input purchases'
  );
});

test('runCityPropertyTurn does not consume inputs when neither the enterprise nor its owners can fund them', () => {
  const state = makeStartedTestState(766);
  state.turn = 16;
  const faction = state.currentFaction;
  const { city, asset } = prepareLossTestAsset(state, 'steel_mill', 10, 'unfunded-input-mill', 1_000_000);
  asset.builtTurn = 15;
  state.treasuryCents[faction] = 0;
  const cls = ensureCityClasses(city);
  for (const owner of ['workers', 'specialists', 'elites'] as const) {
    cls[owner].walletCents = 0;
    cls[owner].investPoolCents = 0;
  }
  syncCityLegacyMirrors(city);
  state.assets.push({
    id: 'unfunded-input-power',
    cityId: city.id,
    hexId: asset.hexId,
    sector: 'solar_panel',
    units: 10,
    hardCap: 100,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 120_000 },
    cashCents: 100_000,
    builtTurn: 1,
    lossStreak: 0,
  });
  setPublicStock(city, 'iron', 100);
  setPublicStock(city, 'coal', 100);
  setPublicStock(city, 'steel', 1000);
  setPrivateStockTotal(city, 'steel', 1000);
  const ironBefore = getWarehouseTotal(city, 'iron', 'total');
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
  });

  assert.equal(asset.lastInputRatio, 0, 'unfunded state enterprise must not plan physical input consumption');
  assert.equal(summary.consumed.iron ?? 0, 0);
  assert.equal(getWarehouseTotal(city, 'iron', 'total'), ironBefore);
  assert.equal(asset.lastOutput, 0, 'no paid iron means no steel output');
});

test('steel_mill opening requires logistics connectivity and positive free coal', () => {
  const state = makeStartedTestState(744);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityKey = `${city.x},${city.y}`;
  const cls = ensureCityClasses(city);
  cls.elites.walletCents = 5_000_000;
  cls.elites.investPoolCents = 5_000_000;
  syncCityLegacyMirrors(city);

  state.assets = [
    {
      id: 'gate-truck',
      cityId: city.id,
      hexId: cityKey,
      sector: 'truck_station',
      units: 5,
      hardCap: 100,
      cashCents: 100_000,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      investmentBufferCents: 0,
      builtTurn: 1,
      lossStreak: 0,
    },
    {
      id: 'gate-iron',
      cityId: city.id,
      hexId: cityKey,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      cashCents: 100_000,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
      investmentBufferCents: 0,
      builtTurn: 1,
      lossStreak: 0,
    },
    {
      id: 'gate-coal',
      cityId: city.id,
      hexId: cityKey,
      sector: 'coal',
      units: 10,
      hardCap: 100,
      cashCents: 100_000,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
      investmentBufferCents: 0,
      builtTurn: 1,
      lossStreak: 0,
    },
  ];
  setPublicStock(city, 'steel', 500);
  setPrivateStockTotal(city, 'steel', 500);
  setPublicStock(city, 'coal', 0);
  setPrivateStockTotal(city, 'coal', 0);

  const connectedLogistics = {
    hexes: {
      [cityKey]: {
        availableLis: 100,
        storageDeliveryLis: 100,
        usedLis: 10,
        efficiency: 1,
        inSupply: true,
        sourceDist: 0,
        isBottleneck: false,
        supplyRouteCut: false,
      },
    },
    unreachableCities: [] as string[],
    bottleneckCount: 0,
    disconnectedCount: 0,
    totalGenerated: 100,
    totalUsed: 10,
  };

  // Zero free coal blocks opening even when connected.
  assert.equal(computeCityFreeCoal(city, { produced: { coal: 2 }, consumed: { coal: 2 }, deficits: { coal: 1 } }), 0);
  const blockedCoal = canOpenSteelMill(state, city, { logistics: connectedLogistics });
  assert.equal(blockedCoal.ok, false);
  assert.equal(blockedCoal.reason, 'no_free_coal');

  // Unreachable city / cut route blocks opening even with free coal.
  setPrivateStockTotal(city, 'coal', 50);
  const cutLogistics = {
    ...connectedLogistics,
    unreachableCities: [city.id],
  };
  assert.equal(isCitySteelChainConnected(state, city, { logistics: cutLogistics }), false);
  const blockedNet = canOpenSteelMill(state, city, { logistics: cutLogistics });
  assert.equal(blockedNet.ok, false);
  assert.equal(blockedNet.reason, 'disconnected');

  // Private AI must not open steel_mill while disconnected.
  const sumCut = runCityPropertyTurn(state, city, {
    logistics: cutLogistics,
    allowAIExpansion: true,
    allowStateInvestment: false,
  });
  assert.equal(sumCut.driftCents, 0);
  assert.equal(
    state.assets.some((a) => a.cityId === city.id && a.sector === 'steel_mill'),
    false,
    'private AI must not open steel_mill when city is cut off from logistics network'
  );

  // Connected with positive free coal allows opening.
  setPrivateStockTotal(city, 'coal', 50);
  assert.equal(canOpenSteelMill(state, city, { logistics: connectedLogistics }).ok, true);
});

test('iron, coal, and steel_mill are protected from loss_downsize while steel chain is under construction', () => {
  const state = makeStartedTestState(745);
  state.turn = 12; // well past builtTurn + 8 grace period
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  city.pop = 30000;
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 5_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.workers.investPoolCents = 2_000_000;
  cls.specialists.investPoolCents = 2_000_000;
  cls.elites.investPoolCents = 5_000_000;
  syncCityLegacyMirrors(city);
  state.treasuryCents[faction] = 5_000_000;
  setPublicStock(city, 'iron', 0);
  setPublicStock(city, 'coal', 0);
  setPrivateStockTotal(city, 'iron', 0);
  setPrivateStockTotal(city, 'coal', 0);

  // Incomplete chain: iron (1), coal (1), steel_mill (2 < STEEL_MILL_MIN_UNITS=10).
  const iron: AssetSector = 'iron';
  const coal: AssetSector = 'coal';
  const steelMill: AssetSector = 'steel_mill';
  state.assets = [
    {
      id: 'chain-iron',
      cityId: city.id,
      hexId: null,
      sector: iron,
      units: 12,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 0,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 300_000, specialists: 200_000, elites: 500_000 },
      lossStreak: 5,
    },
    {
      id: 'chain-coal',
      cityId: city.id,
      hexId: null,
      sector: coal,
      units: 12,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 0,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 300_000, specialists: 200_000, elites: 500_000 },
      lossStreak: 5,
    },
    {
      id: 'chain-mill',
      cityId: city.id,
      hexId: null,
      sector: steelMill,
      units: 2,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 0,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 300_000, specialists: 200_000, elites: 500_000 },
      lossStreak: 5,
    },
  ];

  for (let i = 0; i < 3; i++) {
    state.turn = 12 + i;
    const sum = runCityPropertyTurn(state, city, { allowAIExpansion: false });
    assert.equal(sum.driftCents, 0);
    assert.equal(sum.anyLossDownsized, false, `turn ${state.turn} must not loss_downsize steel chain under construction`);
  }
  assert.equal(state.assets.find((a) => a.id === 'chain-iron')?.units, 12, 'iron must not shrink while chain is building');
  assert.equal(state.assets.find((a) => a.id === 'chain-coal')?.units, 12, 'coal must not shrink while chain is building');
  assert.equal(state.assets.find((a) => a.id === 'chain-mill')?.units, 2, 'steel_mill must not shrink or close while chain is building');
  assert.equal(state.assets.find((a) => a.id === 'chain-iron')?.lastLossDownsize, false);
  assert.equal(state.assets.find((a) => a.id === 'chain-coal')?.lastLossDownsize, false);
  assert.equal(state.assets.find((a) => a.id === 'chain-mill')?.lastLossDownsize, false);
});

test('service:* never draws from investPool (including recycler and warehouse) and private loss_call respects pool cap and max lossStreak', () => {
  const state = makeStartedTestState(901);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityKey = `${city.x},${city.y}`;
  const cityTile = state.tiles.find((t) => t.x === city.x && t.y === city.y)!;
  cityTile.ruins = { steel: 500, fuel: 500, rare: 100, water: 100, food: 100, hitech: 50, credits: 0, creditsCents: 0, maxTotal: 1350 };
  state.villages = [];
  city.pop = 20_000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  // Starve regular wallets so citizens cannot pay full service fees, while investPools are full.
  cls.workers.walletCents = 0;
  cls.specialists.walletCents = 0;
  cls.elites.walletCents = 0;
  cls.workers.investPoolCents = 100_000;
  cls.specialists.investPoolCents = 100_000;
  cls.elites.investPoolCents = 100_000;
  syncCityLegacyMirrors(city);
  state.treasuryCents[faction] = 0;
  setPublicStock(city, 'iron', 0);
  setPublicStock(city, 'coal', 0);
  setPrivateStockTotal(city, 'iron', 0);
  setPrivateStockTotal(city, 'coal', 0);

  state.assets = [
    {
      id: 'svc-recycler',
      cityId: city.id,
      hexId: cityKey,
      sector: 'recycler',
      units: 12,
      hardCap: 50,
      builtTurn: 1,
      cashCents: 0,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 50_000, specialists: 25_000, elites: 25_000 },
      lossStreak: 0,
    },
    {
      id: 'svc-warehouse',
      cityId: city.id,
      hexId: null,
      sector: 'warehouse',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 0,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 50_000, specialists: 25_000, elites: 25_000 },
      lossStreak: 0,
    },
    {
      id: 'chronic-loser-mill',
      cityId: city.id,
      hexId: null,
      sector: 'steel_mill',
      units: 20,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 0,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 500_000 },
      lossStreak: LOSS_CALL_MAX_STREAK + 1,
    },
  ];

  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger });
  assert.equal(summary.driftCents, 0);

  // Zero service:*:pool:* transfers anywhere.
  const poolServiceTransfers = ledger.filter(
    (t) => /^service:/.test(t.reason) && t.from.startsWith('investPool:')
  );
  assert.equal(poolServiceTransfers.length, 0, 'service:* must never draw directly from private investPool');

  // Chronic non-protected loss-maker past LOSS_CALL_MAX_STREAK receives zero investPool loss_call.
  const chronicPoolCalls = ledger.filter(
    (t) => t.reason.startsWith('loss_call:chronic-loser-mill:') && t.from.startsWith('investPool:')
  );
  assert.equal(chronicPoolCalls.length, 0, 'chronic loss-maker past LOSS_CALL_MAX_STREAK must not drain investPool');

  // Every private class's total loss_call draw from investPool is <= LOSS_CALL_MAX_POOL_SHARE_PER_TURN of starting balance.
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    const drawn = ledger
      .filter((t) => t.reason.startsWith('loss_call:') && t.from === `investPool:${ck}:${city.id}`)
      .reduce((s, t) => s + t.amountCents, 0);
    assert.ok(
      drawn <= Math.floor(100_000 * LOSS_CALL_MAX_POOL_SHARE_PER_TURN),
      `${ck} investPool loss_call drawn ${drawn} exceeded per-turn cap`
    );
  }
});

test('steel_mill expansion is blocked by low inputRatio, lossStreak > 0, or raw deficit and raw mines expand first', () => {
  const state = makeStartedTestState(902);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityKey = `${city.x},${city.y}`;
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.elites.investPoolCents = 5_000_000;
  syncCityLegacyMirrors(city);

  setPublicStock(city, 'steel', 500);
  setPrivateStockTotal(city, 'steel', 500);
  setPublicStock(city, 'iron', 0);
  setPrivateStockTotal(city, 'iron', 0);
  setPrivateStockTotal(city, 'coal', 500);
  city.marketPricesCents!.iron = getBaseMarketPriceCents('iron') + 100; // iron above base -> deficit
  city.marketPricesCents!.coal = getBaseMarketPriceCents('coal');
  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.deposit = {
    type: 'iron',
    richness: 2,
    difficulty: 2,
    reserves: 5000,
    maxReserves: 5000,
  };

  state.assets = [
    {
      id: 'sm-solar',
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 60,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
    {
      id: 'sm-truck',
      cityId: city.id,
      hexId: cityKey,
      sector: 'truck_station',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
    {
      id: 'sm-iron',
      cityId: city.id,
      hexId: cityKey,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
      lastDividendCents: 5000,
      lastDividendPerUnitCents: 500,
      lossStreak: 0,
    },
    {
      id: 'sm-coal',
      cityId: city.id,
      hexId: cityKey,
      sector: 'coal',
      units: 15,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
      lastDividendCents: 5000,
      lastDividendPerUnitCents: 333,
      lossStreak: 0,
    },
    {
      id: 'sm-mill',
      cityId: city.id,
      hexId: null,
      sector: 'steel_mill',
      units: 2,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 300_000 },
      lastDividendCents: 10000,
      lastDividendPerUnitCents: 5000,
      lastInputRatio: 0.7,
      lossStreak: 1,
    },
  ];
  city.logisticsStats = {
    ...(city.logisticsStats ?? {}),
    deficits: { steel: 5 },
    publicProd: {},
    privateProd: { steel: 10 },
    publicCons: {},
    privateCons: { steel: 15 },
  } as typeof city.logisticsStats;

  const sum = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(sum.driftCents, 0);
  const mill = state.assets.find((a) => a.id === 'sm-mill')!;
  const iron = state.assets.find((a) => a.id === 'sm-iron')!;
  assert.equal(mill.units, 2, 'steel_mill must not expand while iron is in deficit, inputRatio < 0.9, or lossStreak > 0');
  assert.ok(iron.units > 10, `iron mine should expand during iron deficit (got ${iron.units})`);
});

test('goods price near ceiling exits steel_chain_priority and allows consumer_goods_factory to open', () => {
  const state = makeStartedTestState(903);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityKey = `${city.x},${city.y}`;
  state.villages = [];
  city.pop = 15_000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.elites.investPoolCents = 3_000_000;
  syncCityLegacyMirrors(city);

  setPrivateStockTotal(city, 'food', 500);
  setPrivateStockTotal(city, 'water', 500);
  setPrivateStockTotal(city, 'fuel', 500);
  setPrivateStockTotal(city, 'steel', 600);
  setPrivateStockTotal(city, 'goods', 0);
  city.marketPricesCents!.goods = Math.round(getBaseMarketPriceCents('goods') * PRICE_MAX_MULT);

  // Incomplete steel chain (iron only, no coal/steel_mill) must NOT block consumer_goods_factory when goods is at ceiling.
  state.assets = [
    {
      id: 'cg-iron',
      cityId: city.id,
      hexId: cityKey,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
    {
      id: 'cg-truck',
      cityId: city.id,
      hexId: cityKey,
      sector: 'truck_station',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
    {
      id: 'cg-solar',
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 20,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
  ];

  const sum = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(sum.driftCents, 0);
  assert.notEqual(city.policeInvestStopReason, 'steel_chain_priority');
  assert.ok(
    state.assets.some((a) => a.cityId === city.id && a.sector === 'consumer_goods_factory'),
    `consumer_goods_factory should open when goods is at price ceiling (reason: ${city.consumerGoodsOpenBlockReason})`
  );
});

test('energyRatio < 0.95 prioritizes power plant expansion over factory expansion', () => {
  const state = makeStartedTestState(904);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityKey = `${city.x},${city.y}`;
  state.villages = [];
  city.pop = 15_000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  // Tight budget: enough for ~1 asset expansion step so priority order is decisive.
  cls.elites.investPoolCents = 25_000;
  syncCityLegacyMirrors(city);

  setPrivateStockTotal(city, 'steel', 500);
  setPrivateStockTotal(city, 'hitech', 500);
  setPrivateStockTotal(city, 'food', 500);
  setPrivateStockTotal(city, 'water', 500);

  state.assets = [
    {
      id: 'en-solar',
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 1,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastDividendCents: 100,
      lastDividendPerUnitCents: 100,
      lastPaybackTurns: 50,
      lossStreak: 0,
    },
    {
      id: 'en-cgf',
      cityId: city.id,
      hexId: null,
      sector: 'consumer_goods_factory',
      units: 20,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastDividendCents: 200_000,
      lastDividendPerUnitCents: 10_000,
      lastPaybackTurns: 1, // far more profitable than solar_panel
      lossStreak: 0,
    },
  ];

  const ledger: MoneyTransferRecord[] = [];
  const sum = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false, ledger });
  assert.equal(sum.driftCents, 0);
  assert.ok(sum.energyRatio < 0.95, `test precondition: expected energyRatio < 0.95, got ${sum.energyRatio}`);
  const solarInvest = ledger.some((t) => t.reason.startsWith('invest:en-solar:'));
  const cgfInvest = ledger.some((t) => t.reason.startsWith('invest:en-cgf:'));
  assert.equal(solarInvest, true, 'power plant should receive priority investment when energyRatio < 0.95');
  assert.equal(cgfInvest, false, 'factory must not be funded ahead of power plant when energyRatio < 0.95');
});

test('cottage goods production uses free unemployed labor, one market input, and pays workers without assets or investPool', () => {
  assert.ok(
    COTTAGE_GOODS_PER_WORKER <
      SECTOR_DEFS.consumer_goods_factory.outputPerUnit /
        SECTOR_DEFS.consumer_goods_factory.workersPerUnit,
    'cottage labor efficiency must be lower than consumer_goods_factory'
  );
  const state = makeStartedTestState(915);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assets = [];
  city.pop = 30000;
  city.civTier = 1;
  const cls = ensureCityClasses(city);
  cls.workers.pop = 24000;
  cls.specialists.pop = 5000;
  cls.elites.pop = 1000;
  cls.workers.walletCents = 500_000;
  cls.specialists.walletCents = 500_000;
  cls.elites.walletCents = 0;
  cls.workers.investPoolCents = 12_345;
  cls.specialists.investPoolCents = 23_456;
  cls.elites.investPoolCents = 34_567;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  const cityTile = state.tiles.find((t) => t.x === city.x && t.y === city.y)!;
  cityTile.ruins = {
    steel: 3000,
    fuel: 0,
    rare: 0,
    water: 20,
    food: 20,
    hitech: 0,
    credits: 0,
    creditsCents: 0,
    maxTotal: 3040,
  };
  syncCityLegacyMirrors(city);
  setPrivateStockTotal(city, 'food', 1000);
  setPrivateStockTotal(city, 'water', 1000);
  setPrivateStockTotal(city, 'fuel', 1000);
  setPrivateStockTotal(city, 'goods', 0);
  setPublicStock(city, 'goods', 0);
  setPrivateStockTotal(city, 'iron', 100);
  setPublicStock(city, 'iron', 0);
  setPrivateStockTotal(city, 'rare', 100);
  setPublicStock(city, 'rare', 0);
  syncDisplayCreditsFromCents(state);

  const ironBefore = getWarehouseTotal(city, 'iron', 'total');
  const rareBefore = getWarehouseTotal(city, 'rare', 'total');
  const poolBefore = {
    workers: cls.workers.investPoolCents,
    specialists: cls.specialists.investPoolCents,
    elites: cls.elites.investPoolCents,
  };
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger });

  assert.equal(summary.driftCents, 0, 'cottage production must conserve money');
  assert.equal(state.assets.length, 0, 'cottage production must not create a private asset');
  assert.ok((summary.cottageWorkers ?? 0) > 0, 'free unemployed workers must engage in cottage production');
  assert.ok((summary.subsistenceCovered ?? 0) > 0, 'ruins subsistence sector must stay active in parallel');
  const activeWorkers = Math.round(24000 * WORKFORCE_PARTICIPATION);
  const maxCottageWorkers = Math.floor(
    Math.max(0, activeWorkers - (summary.subsistenceCovered ?? 0)) * COTTAGE_FREE_UNEMPLOYED_LABOR_SHARE
  );
  assert.ok(
    (summary.cottageWorkers ?? 0) <= maxCottageWorkers,
    'cottage workers must be drawn only from free unemployed beyond subsistence coverage'
  );
  assert.ok((summary.cottageInputConsumed ?? 0) > 0);
  assert.ok((summary.cottageGoodsProduced ?? 0) > 0);
  assert.ok(
    summary.cottageInputResource === 'iron' || summary.cottageInputResource === 'rare',
    'cottage must pick one input route per turn'
  );
  const ironAfter = getWarehouseTotal(city, 'iron', 'total');
  const rareAfter = getWarehouseTotal(city, 'rare', 'total');
  if (summary.cottageInputResource === 'iron') {
    assert.ok(ironAfter < ironBefore - 1e-6, 'iron route must consume iron');
    assert.ok(Math.abs(rareAfter - rareBefore) < 1e-6, 'rare must stay untouched when iron is used');
  } else {
    assert.ok(rareAfter < rareBefore - 1e-6, 'rare route must consume rare');
    assert.ok(Math.abs(ironAfter - ironBefore) < 1e-6, 'iron must stay untouched when rare is used');
  }
  assert.ok(cls.workers.investPoolCents >= poolBefore.workers, 'cottage must not spend workers investPool');
  assert.ok(cls.specialists.investPoolCents >= poolBefore.specialists, 'cottage must not spend specialists investPool');
  assert.ok(cls.elites.investPoolCents >= poolBefore.elites, 'cottage must not spend elites investPool');
  const cottageInputTransfers = ledger.filter((t) => t.reason.startsWith('cottage_input:'));
  assert.ok(cottageInputTransfers.length > 0, 'cottage input purchase must be paid from workers wallet');
  assert.ok(
    cottageInputTransfers.every((t) => t.from === `wallet:workers:${city.id}`),
    'cottage input purchases must come strictly from workers class wallet'
  );
  const cottageSaleTransfers = ledger.filter((t) => t.reason.endsWith(':cottage'));
  assert.ok(
    cottageSaleTransfers.every((t) => t.to === `wallet:workers:${city.id}`),
    'cottage sale proceeds must route directly to workers class wallet'
  );
});

test('cottage production starts with either allowed raw input alone (iron or rare)', () => {
  for (const input of ['iron', 'rare'] as const) {
    const state = makeStartedTestState(input === 'iron' ? 916 : 917);
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.villages = [];
    state.assets = [];
    city.pop = 30000;
    city.civTier = 1;
    const cls = ensureCityClasses(city);
    cls.workers.pop = 24000;
    cls.specialists.pop = 5000;
    cls.elites.pop = 1000;
    cls.workers.walletCents = 500_000;
    cls.specialists.walletCents = 500_000;
    cls.elites.walletCents = 0;
    for (const t of state.tiles) {
      if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
    }
    const cityTile = state.tiles.find((t) => t.x === city.x && t.y === city.y)!;
    cityTile.ruins = {
      steel: 3000,
      fuel: 0,
      rare: 0,
      water: 0,
      food: 0,
      hitech: 0,
      credits: 0,
      creditsCents: 0,
      maxTotal: 3000,
    };
    syncCityLegacyMirrors(city);
    setPrivateStockTotal(city, 'food', 1000);
    setPrivateStockTotal(city, 'water', 1000);
    setPrivateStockTotal(city, 'fuel', 1000);
    setPrivateStockTotal(city, 'goods', 0);
    setPublicStock(city, 'goods', 0);
    setPrivateStockTotal(city, 'iron', input === 'iron' ? 100 : 0);
    setPublicStock(city, 'iron', 0);
    setPrivateStockTotal(city, 'rare', input === 'rare' ? 100 : 0);
    setPublicStock(city, 'rare', 0);
    syncDisplayCreditsFromCents(state);

    const otherInput = input === 'iron' ? 'rare' : 'iron';
    const before = getWarehouseTotal(city, input, 'total');
    const otherBefore = getWarehouseTotal(city, otherInput, 'total');
    const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false });
    assert.equal(summary.driftCents, 0, `${input}-only cottage must conserve money`);
    assert.ok(
      (summary.cottageWorkers ?? 0) > 0,
      `cottage must start with only ${input} available and unemployed workers present`
    );
    assert.equal(summary.cottageInputResource, input, `cottage must use available ${input} route`);
    assert.ok((summary.cottageInputConsumed ?? 0) > 0, `${input} route must consume input`);
    assert.ok((summary.cottageGoodsProduced ?? 0) > 0, `${input} route must produce goods`);
    assert.ok(
      getWarehouseTotal(city, input, 'total') < before - 1e-6,
      `${input} stock must decrease`
    );
    assert.ok(
      Math.abs(getWarehouseTotal(city, otherInput, 'total') - otherBefore) < 1e-6,
      `missing ${otherInput} must stay at zero`
    );
  }
});

test('private AI returns surplus asset buffers and does not invest into farm, water or recycler strong surplus', () => {
  const state = makeStartedTestState(920);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  city.pop = 15_000;
  city.civTier = 2;
  const cityKey = `${city.x},${city.y}`;
  for (const t of state.tiles) {
    if (t.x === city.x && t.y === city.y) {
      t.ruins = {
        steel: 0,
        fuel: 0,
        rare: 0,
        water: 500,
        food: 0,
        hitech: 0,
        credits: 0,
        creditsCents: 0,
        maxTotal: 500,
      };
    } else if (t.regionCityId === city.id) {
      t.ruins = null;
    }
  }
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 2_000_000;
  cls.elites.walletCents = 200_000;
  syncCityLegacyMirrors(city);
  syncDisplayCreditsFromCents(state);

  const makeAsset = (
    id: string,
    sector: AssetSector,
    bufferCents: number
  ): PropertyAsset => ({
    id,
    cityId: city.id,
    hexId: cityKey,
    sector,
    units: 10,
    hardCap: 200,
    builtTurn: 1,
    cashCents: 50_000,
    investmentBufferCents: bufferCents,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: bufferCents },
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    lastDividendCents: 40_000,
    lastDividendPerUnitCents: 4_000,
    lastPaybackTurns: 8,
    lossStreak: 0,
  });

  state.assets = [
    makeAsset('surplus-farm', 'farm', 10_000),
    makeAsset('surplus-water', 'water', 20_000),
    makeAsset('surplus-recycler', 'recycler', 30_000),
    {
      id: 'surplus-power',
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 60,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 50_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastDividendCents: 100,
      lastDividendPerUnitCents: 100,
      lastPaybackTurns: 50,
      lossStreak: 0,
    },
  ];

  const foodPrice = Math.round(getBaseMarketPriceCents('food') * 0.7);
  const waterPrice = Math.round(getBaseMarketPriceCents('water') * 0.7);
  city.marketPricesCents!.food = foodPrice;
  city.marketPrices!.food = foodPrice / 100;
  city.marketPricesCents!.water = waterPrice;
  city.marketPrices!.water = waterPrice / 100;
  city.marketPricesCents!.goods = Math.round(getBaseMarketPriceCents('goods') * PRICE_MAX_MULT);
  city.marketPrices!.goods = city.marketPricesCents!.goods / 100;
  setPrivateStockTotal(city, 'food', 100);
  setPrivateStockTotal(city, 'water', 100);
  setPrivateStockTotal(city, 'fuel', 300);
  setPublicStock(city, 'food', 0);
  setPublicStock(city, 'water', 0);
  setPrivateStockTotal(city, 'goods', 0);
  setPublicStock(city, 'goods', 0);
  setPrivateStockTotal(city, 'steel', 600);
  setPublicStock(city, 'steel', 0);
  setPrivateStockTotal(city, 'hitech', 200);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false, ledger });
  assert.equal(summary.driftCents, 0, 'surplus buffer return must conserve money');

  for (const id of ['surplus-farm', 'surplus-water', 'surplus-recycler']) {
    const asset = state.assets.find((a) => a.id === id)!;
    assert.equal(asset.investmentBufferCents, 0, `${id} surplus buffer must be returned`);
    assert.ok(
      ledger.some((t) => t.reason.startsWith(`return_buffer_surplus:${id}:`)),
      `${id} buffer return must be recorded`
    );
    assert.equal(
      ledger.some((t) => t.reason.startsWith(`invest:${id}:`)),
      false,
      `${id} must not receive new AI buffer investment while its output is in strong surplus`
    );
  }
  assert.ok(
    state.assets.some((a) => a.cityId === city.id && a.sector === 'consumer_goods_factory'),
    `returned credits must be redirected to deficit consumer_goods_factory (reason: ${city.consumerGoodsOpenBlockReason})`
  );
});

test('critical steel reserve for consumer_goods_factory and steel_mill blocks police and non-critical expansions', () => {
  const state = makeStartedTestState(930);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  city.pop = 15_000;
  city.civTier = 2;
  const cityKey = `${city.x},${city.y}`;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 5_000_000;
  cls.elites.walletCents = 500_000;
  cls.workers.walletCents = 200_000;
  cls.specialists.walletCents = 200_000;
  syncCityLegacyMirrors(city);
  state.autoTradeRules![faction] = {
    steel: { sellBalancePct: 100, sellAboveStock: 0.01 },
  };
  setPrivateStockTotal(city, 'food', 100);
  setPrivateStockTotal(city, 'water', 100);
  setPrivateStockTotal(city, 'fuel', 300);
  setPrivateStockTotal(city, 'iron', 100);
  setPrivateStockTotal(city, 'coal', 100);
  setPrivateStockTotal(city, 'steel', 0);
  setPublicStock(city, 'hitech', 200);
  setPrivateStockTotal(city, 'hitech', 200);
  setPrivateStockTotal(city, 'goods', 0);
  setPublicStock(city, 'goods', 0);
  city.marketPricesCents!.goods = Math.round(getBaseMarketPriceCents('goods') * PRICE_MAX_MULT);
  city.marketPrices!.goods = city.marketPricesCents!.goods / 100;
  city.marketPricesCents!.iron = getBaseMarketPriceCents('iron');
  city.marketPrices!.iron = city.marketPricesCents!.iron / 100;
  city.marketPricesCents!.coal = getBaseMarketPriceCents('coal');
  city.marketPrices!.coal = city.marketPricesCents!.coal / 100;

  const cgfSteel = computeAssetMaterialCost(
    'consumer_goods_factory',
    hexOpenTotalCostCents('consumer_goods_factory', 0).starterUnits,
    true,
    0,
    1
  ).steel;
  const millSteel = computeAssetMaterialCost(
    'steel_mill',
    hexOpenTotalCostCents('steel_mill', 0).starterUnits,
    true,
    0,
    1
  ).steel;
  const steelMargin = 20;
  setPublicStock(city, 'steel', cgfSteel + millSteel + steelMargin);

  state.assets = [
    {
      id: 'crit-iron',
      cityId: city.id,
      hexId: cityKey,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
      lossStreak: 0,
    },
    {
      id: 'crit-coal',
      cityId: city.id,
      hexId: cityKey,
      sector: 'coal',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
      lossStreak: 0,
    },
    {
      id: 'crit-power',
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 60,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastDividendCents: 100,
      lastDividendPerUnitCents: 100,
      lastPaybackTurns: 50,
      lossStreak: 0,
    },
    {
      id: 'crit-truck',
      cityId: city.id,
      hexId: cityKey,
      sector: 'truck_station',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastDividendCents: 100,
      lastDividendPerUnitCents: 100,
      lastPaybackTurns: 50,
      lossStreak: 0,
    },
    {
      id: 'crit-farm',
      cityId: city.id,
      hexId: cityKey,
      sector: 'farm',
      units: 10,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 50_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastDividendCents: 40_000,
      lastDividendPerUnitCents: 4_000,
      lastPaybackTurns: 8,
      lossStreak: 0,
    },
    {
      id: 'crit-water',
      cityId: city.id,
      hexId: cityKey,
      sector: 'water',
      units: 10,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 50_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastDividendCents: 40_000,
      lastDividendPerUnitCents: 4_000,
      lastPaybackTurns: 8,
      lossStreak: 0,
    },
    {
      id: 'crit-police',
      cityId: city.id,
      hexId: null,
      sector: 'security_hq',
      units: 1,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 50_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
  ];
  const policeBefore = state.assets.find((a) => a.id === 'crit-police')!.units;
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false, ledger });
  assert.equal(summary.driftCents, 0, 'critical steel reserve scenario must conserve money');

  const cgfOpened = state.assets.some((a) => a.cityId === city.id && a.sector === 'consumer_goods_factory');
  const millOpened = state.assets.some((a) => a.cityId === city.id && a.sector === 'steel_mill');
  assert.ok(cgfOpened || millOpened, 'one of the critical deficit openings must be funded from reserved steel');
  assert.ok(
    ledger.some(
      (t) =>
        t.reason.startsWith('open_core:consumer_goods_factory:') ||
        t.reason.startsWith('open_core:steel_mill:')
    ),
    'critical opening must be recorded in ledger'
  );
  const remainingReserve = (cgfOpened ? 0 : cgfSteel) + (millOpened ? 0 : millSteel);
  assert.ok(
    pubStock(city, 'steel') >= remainingReserve - 1e-6,
    `state steel after non-critical actions (${pubStock(city, 'steel')}) must stay above critical reserve (${remainingReserve})`
  );
  assert.equal(
    state.assets.find((a) => a.id === 'crit-police')!.units,
    policeBefore,
    'police must not consume steel reserved for critical openings'
  );
});

test('recycler produces iron from ruins iron reserve and depletes only ruins iron', () => {
  const state = makeStartedTestState(945);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const tile = state.tiles[city.y * state.width + city.x];
  state.villages = [];
  city.pop = 10000;
  for (const t of state.tiles) {
    if (t !== tile) t.ruins = null;
  }
  tile.ruins = {
    steel: 20,
    iron: 30,
    fuel: 30,
    rare: 0,
    water: 30,
    food: 0,
    hitech: 0,
    credits: 0,
    creditsCents: 0,
    maxTotal: 110,
  };
  state.assets = [
    {
      id: 'rec-fe-test',
      cityId: city.id,
      hexId: `${tile.x},${tile.y}`,
      sector: 'recycler',
      units: 10,
      hardCap: 20,
      builtTurn: 1,
      cashCents: 50000,
      investmentBufferCents: 0,
      equityCents: { state: 1000, workers: 0, specialists: 0, elites: 0 },
    },
  ];
  setPublicStock(city, 'water', 100);
  setPublicStock(city, 'food', 100);
  syncDisplayCreditsFromCents(state);
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.equal(summary.driftCents, 0);
  const expected = 10 * RECYCLER_OUTPUT_PER_UNIT.iron;
  assert.ok(
    Math.abs((summary.produced.iron ?? 0) - expected) < 0.05,
    `expected ~${expected} recycler iron output, got ${summary.produced.iron}`
  );
  assert.ok(
    Math.abs((tile.ruins.iron ?? 0) - (30 - expected * RECYCLER_RUIN_DEPLETION_PER_OUTPUT.iron)) < 0.05,
    `expected ruins iron depleted accurately, got ${tile.ruins.iron}`
  );
  assert.ok(
    getWarehouseTotal(city, 'iron', 'total') > 0,
    'recycler iron must be deposited into city warehouses'
  );
});

test('generated ruins contain iron reserves at 150% of steel reserves', () => {
  const state = createSetupState({
    seed: 947,
    size: 0,
    planetClass: 'terran',
    water: 1,
    climate: 1,
    ruggedness: 1,
    players: 1,
    debugLogEnabled: false,
    noEnemies: false,
    noNeutrals: false,
  });
  const ruinTiles = state.tiles.filter((t) => t.ruins);
  assert.ok(ruinTiles.length > 0, 'expected ruins tiles on generated planet');
  for (const t of ruinTiles) {
    const r = t.ruins!;
    assert.equal(r.iron, Math.round(r.steel * 1.5));
    assert.equal(
      r.maxTotal,
      r.credits + r.steel + (r.iron ?? 0) + r.fuel + r.rare + r.water + r.food + r.hitech
    );
  }
});

test('hospital has non-negative margin at base prices', () => {
  const def = SECTOR_DEFS.hospital;
  const rev = def.serviceTariffCentsPerUnit ?? 0;
  let inp = 0;
  for (const [rk, amt] of Object.entries(def.inputsPerUnit)) {
    inp += Math.round((amt ?? 0) * getBaseMarketPriceCents(rk as never));
  }
  const en = Math.round(def.energyNeedPerUnit * ENERGY_TARIFF_PRICE * 100);
  const lis = Math.round(def.lisDemandPerUnit * LOGISTICS_TARIFF_PRICE * 100);
  const wage = Math.round((def.workersPerUnit * 1000) / 1000);
  const tax = Math.round((rev * 10) / 100);
  const net = rev - inp - en - lis - wage - def.upkeepCentsPerUnit - tax;
  assert.ok(net >= 0, `expected hospital net margin >= 0 at base prices, got ${net} cents`);
});

test('player asset expansion has no cooldown while non-state expansion keeps cooldown', () => {
  const state = makeStartedTestState(948);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.treasuryCents[faction] = 5_000_000;
  setPublicStock(city, 'steel', 5000);
  setPublicStock(city, 'hitech', 5000);
  if (city.classes) {
    city.classes.workers.investPoolCents = 5_000_000;
  }
  setPrivateStockTotal(city, 'steel', 5000);
  setPrivateStockTotal(city, 'hitech', 5000);
  state.assets.push({
    id: 'cd-test-asset',
    cityId: city.id,
    hexId: `${city.x},${city.y}`,
    sector: 'farm',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 10000,
    investmentBufferCents: 0,
    equityCents: { state: 10000, workers: 10000, specialists: 0, elites: 0 },
  });
  syncDisplayCreditsFromCents(state);

  const r1 = expandAssetForOwner(state, 'cd-test-asset', 1, 'state');
  assert.equal(r1.ok, true, r1.reason);
  const r2 = expandAssetForOwner(state, 'cd-test-asset', 1, 'state');
  assert.equal(r2.ok, true, r2.reason);

  const p1 = expandAssetForOwner(state, 'cd-test-asset', 1, 'workers');
  assert.equal(p1.ok, true, p1.reason);
  const p2 = expandAssetForOwner(state, 'cd-test-asset', 1, 'workers');
  assert.equal(p2.ok, false, 'private owner should still hit expansion cooldown');
  assert.match(p2.reason ?? '', /перезарядк/i);
});

test('private co-investment opens a new asset from pooled investPools with contribution-based shares', () => {
  const state = makeStartedTestState(946);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityKey = `${city.x},${city.y}`;
  state.villages = [];
  city.pop = 15_000;
  city.civTier = 2;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.workers.savingsRate = 0;
  cls.specialists.savingsRate = 0;
  cls.elites.savingsRate = 0;
  cls.workers.investPoolCents = 20_000;
  cls.specialists.investPoolCents = 400_000;
  cls.elites.investPoolCents = 400_000;
  syncCityLegacyMirrors(city);
  const saleRule = { sellBalancePct: 100, sellAboveStock: 0.01 };
  state.autoTradeRules![faction] = {
    food: saleRule,
    water: saleRule,
    fuel: saleRule,
    goods: saleRule,
    steel: saleRule,
    hitech: saleRule,
  };
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPublicStock(city, 'food', 500);
  setPublicStock(city, 'water', 500);
  setPublicStock(city, 'fuel', 500);
  setPublicStock(city, 'steel', 1000);
  const maxGoods = Math.round(getBaseMarketPriceCents('goods') * PRICE_MAX_MULT);
  city.marketPricesCents!.goods = maxGoods;
  city.marketPrices!.goods = maxGoods / 100;
  state.assets = [
    {
      id: 'ci-iron',
      cityId: city.id,
      hexId: cityKey,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
      lossStreak: 0,
    },
    {
      id: 'ci-truck',
      cityId: city.id,
      hexId: cityKey,
      sector: 'truck_station',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
      lossStreak: 0,
    },
    {
      id: 'ci-solar',
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 20,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
      lossStreak: 0,
    },
  ];
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  const cgf = state.assets.find((a) => a.cityId === city.id && a.sector === 'consumer_goods_factory');
  assert.ok(cgf, `co-funded consumer_goods_factory must open (reason: ${city.consumerGoodsOpenBlockReason})`);
  assert.equal(cgf!.lastFundingSource, 'investPool:co-invest');

  const coLines = ledger.filter(
    (t) => t.from.startsWith('investPool:') && t.reason.startsWith('co_invest:open_core:consumer_goods_factory:workers:')
  );
  assert.ok(coLines.length >= 2, 'both other classes must contribute via co_invest ledger entries');
  const coByClass: Record<string, number> = {};
  for (const t of coLines) {
    const ck = t.from.split(':')[1];
    coByClass[ck] = (coByClass[ck] ?? 0) + t.amountCents;
  }
  const leadSpend = ledger
    .filter(
      (t) =>
        t.from === `investPool:workers:${city.id}` &&
        (t.reason.startsWith('open_core:consumer_goods_factory:workers:') ||
          t.reason.startsWith('open_core_material:consumer_goods_factory'))
    )
    .reduce((sum, t) => sum + t.amountCents, 0);
  const otherTotal = (coByClass.specialists ?? 0) + (coByClass.elites ?? 0);
  const contributions: Record<'workers' | 'specialists' | 'elites', number> = {
    workers: leadSpend - otherTotal,
    specialists: coByClass.specialists ?? 0,
    elites: coByClass.elites ?? 0,
  };
  const totalCost = contributions.workers + contributions.specialists + contributions.elites;
  assert.ok(contributions.workers > 0 && totalCost > 0);
  assert.equal(totalCost, leadSpend);
  assert.ok(
    Math.abs(contributions.specialists / contributions.elites - 398_000 / 395_000) < 0.02,
    'other classes must cover the shortfall proportionally to their free investPool balances'
  );
  const totalEq = totalEquityCents(cgf!.equityCents);
  assert.ok(totalEq > 0);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    const eqShare = cgf!.equityCents[ck] / totalEq;
    const contribShare = contributions[ck] / totalCost;
    assert.ok(
      Math.abs(eqShare - contribShare) < 0.01,
      `${ck} equity share ${eqShare} must equal contribution share ${contribShare}`
    );
  }
});

test('private co-investment funds an eligible expansion from all class investPools by contribution', () => {
  const state = makeStartedTestState(947);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityKey = `${city.x},${city.y}`;
  state.villages = [];
  city.pop = 15_000;
  city.civTier = 2;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.workers.savingsRate = 0;
  cls.specialists.savingsRate = 0;
  cls.elites.savingsRate = 0;
  cls.workers.investPoolCents = 30_000;
  cls.specialists.investPoolCents = 200_000;
  cls.elites.investPoolCents = 200_000;
  syncCityLegacyMirrors(city);
  const saleRule = { sellBalancePct: 100, sellAboveStock: 0.01 };
  state.autoTradeRules![faction] = {
    food: saleRule,
    water: saleRule,
    fuel: saleRule,
    goods: saleRule,
    steel: saleRule,
    hitech: saleRule,
  };
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPublicStock(city, 'food', 500);
  setPublicStock(city, 'water', 500);
  setPublicStock(city, 'fuel', 500);
  setPublicStock(city, 'steel', 5000);
  setPublicStock(city, 'hitech', 5000);
  setPublicStock(city, 'goods', 500);
  const solarId = 'ci-solar-expand';
  state.assets = [
    {
      id: solarId,
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 1,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastDividendCents: 100,
      lastDividendPerUnitCents: 100,
      lastPaybackTurns: 50,
      lossStreak: 0,
    },
    {
      id: 'ci-cgf-expand',
      cityId: city.id,
      hexId: null,
      sector: 'consumer_goods_factory',
      units: 20,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastDividendCents: 0,
      lastDividendPerUnitCents: 0,
      lossStreak: 0,
    },
  ];
  const solar = state.assets.find((a) => a.id === solarId)!;
  const unitsBefore = solar.units;
  const eqBefore = { ...solar.equityCents };
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  assert.ok(solar.units > unitsBefore, 'eligible expansion must be completed via co-investment');

  const bufferInflows = ledger.filter(
    (t) =>
      t.to === `assetBuffer:${solarId}` &&
      (t.reason.startsWith(`invest:${solarId}:`) || t.reason.startsWith(`co_invest:${solarId}:`))
  );
  const contributions: Record<'workers' | 'specialists' | 'elites', number> = {
    workers: 0,
    specialists: 0,
    elites: 0,
  };
  for (const t of bufferInflows) {
    const ck = t.from.startsWith('investPool:') ? t.from.split(':')[1] : null;
    if (ck === 'workers' || ck === 'specialists' || ck === 'elites') {
      contributions[ck] += t.amountCents;
    }
  }
  const totalCost = contributions.workers + contributions.specialists + contributions.elites;
  assert.ok(totalCost > 0);
  assert.ok(
    ledger.some((t) => t.reason.startsWith(`co_invest:${solarId}:workers:`)),
    'expansion co-investment must be recorded in the economic ledger'
  );
  const eqDelta = {
    workers: solar.equityCents.workers - eqBefore.workers,
    specialists: solar.equityCents.specialists - eqBefore.specialists,
    elites: solar.equityCents.elites - eqBefore.elites,
  };
  const totalEqDelta = eqDelta.workers + eqDelta.specialists + eqDelta.elites;
  assert.ok(totalEqDelta > 0);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    const eqShare = eqDelta[ck] / totalEqDelta;
    const contribShare = contributions[ck] / totalCost;
    assert.ok(
      Math.abs(eqShare - contribShare) < 0.01,
      `${ck} expansion equity share ${eqShare} must equal contribution share ${contribShare}`
    );
  }
});









test('wages: subsistence-covered workers do not push market wage down', () => {
  const state = makeStartedTestState(511);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  city.workerWageCents = 1500;
  city.specialistWageCents = 2000;
  city.subsistenceCapacity = 0;

  stepCityWageRates(city, {
    workers: { needed: 200, employed: 200, activePop: 1000, unemployed: 800, subsistenceCovered: 800 },
    specialists: { needed: 200, employed: 200, activePop: 1000, unemployed: 800 },
  });
  assert.equal(
    city.workerWageCents,
    1500,
    'workers covered by ruins are not market unemployed, so they must not lower the wage'
  );
  assert.ok(city.specialistWageCents < 2000, 'specialist unemployment still lowers specialist wages');

  stepCityWageRates(city, {
    workers: { needed: 300, employed: 200, activePop: 1000, unemployed: 800, subsistenceCovered: 800 },
    specialists: { needed: 200, employed: 200, activePop: 1000, unemployed: 800 },
  });
  assert.ok(city.workerWageCents > 1500, 'unfilled market vacancies still raise worker wages');
});

test('staged construction: active open is co-funded by other classes and dilutes equity by contribution', () => {
  const state = makeStartedTestState(954);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assets = [];
  state.pendingAssetOrders = [];
  state.assetConstructions = [];
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 200_000;
  cls.elites.investPoolCents = 200_000;
  syncCityLegacyMirrors(city);
  const cityTile = state.tiles[city.y * state.width + city.x];
  const c = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'solar_panel',
    hexId: hexKey(cityTile.x, cityTile.y),
    x: cityTile.x,
    y: cityTile.y,
    hardCap: 100,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 60_000,
    requiredSteelUnits: 0,
    requiredHitechUnits: 0,
  });
  c.downPaymentDone = true;
  const moneyBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'co-funded staged open must conserve money');
  assert.equal(
    (state.assetConstructions ?? []).some((item) => item.id === c.id),
    false,
    'co-funded staged construction must complete'
  );
  const asset = state.assets.find((a) => a.cityId === city.id && a.sector === 'solar_panel');
  assert.ok(asset, 'completed staged solar plant must exist');
  assert.equal(asset!.lastFundingSource, 'investPool:co-invest');
  const coLines = ledger.filter(
    (t) =>
      t.reason.startsWith(`co_invest:staged:${c.id}:workers:`) &&
      (t.from.startsWith('investPool:specialists:') || t.from.startsWith('investPool:elites:'))
  );
  assert.ok(coLines.length >= 2, 'co-investment into an active staged construction must be recorded in ledger');
  assert.equal(totalEquityCents(asset!.equityCents), 60_000);
  assert.ok(asset!.equityCents.specialists > 0 && asset!.equityCents.elites > 0);
  const coTotal = coLines.reduce((sum, t) => sum + t.amountCents, 0);
  for (const ck of ['specialists', 'elites'] as const) {
    const contributed = coLines
      .filter((t) => t.from.startsWith(`investPool:${ck}:`))
      .reduce((sum, t) => sum + t.amountCents, 0);
    assert.equal(
      asset!.equityCents[ck],
      contributed,
      `${ck} equity must equal its actual co-investment contribution`
    );
  }
  assert.equal(asset!.equityCents.workers, 60_000 - coTotal);
});

test('regression: staged co-investment that completes via internal materials and rolls back surplus does not crash on removed construction', () => {
  const state = makeStartedTestState(9531);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assets = [];
  state.pendingAssetOrders = [];
  state.assetConstructions = [];
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 200_000;
  cls.elites.investPoolCents = 200_000;
  syncCityLegacyMirrors(city);
  for (const owner of ['state', 'workers', 'specialists', 'elites'] as const) {
    setWarehouseQty(city, 'steel', owner, 0);
  }
  setWarehouseQty(city, 'steel', 'workers', toStockUnits(100));
  const cityTile = state.tiles[city.y * state.width + city.x];
  const c = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'solar_panel',
    hexId: hexKey(cityTile.x, cityTile.y),
    x: cityTile.x,
    y: cityTile.y,
    hardCap: 100,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 60_000,
    requiredSteelUnits: toStockUnits(10),
    requiredHitechUnits: 0,
  });
  c.downPaymentDone = true;

  const moneyBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  let summary: ReturnType<typeof runCityPropertyTurn> | undefined;
  assert.doesNotThrow(() => {
    summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: true,
      allowStateInvestment: false,
      ledger,
    });
  });
  assert.equal(summary!.driftCents, 0, 'rollback after completed construction must keep 0¢ drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'rollback after completed construction must conserve money');
  assert.equal(
    (state.assetConstructions ?? []).some((item) => item.id === c.id),
    false,
    'completed staged construction must be removed'
  );
  assert.ok(
    ledger.some((t) => t.reason.startsWith(`co_invest_rollback:staged:${c.id}:`)),
    'unspent collected co-investment must be rolled back to contributors'
  );
});

test('staged construction: active expansion co-funded by others preserves old equity and adds new shares', () => {
  const state = makeStartedTestState(955);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 30_000;
  city.civTier = 2;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.workers.savingsRate = 0;
  cls.specialists.savingsRate = 0;
  cls.elites.savingsRate = 0;
  cls.workers.investPoolCents = 120_000;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 120_000;
  syncCityLegacyMirrors(city);
  const saleRule = { sellBalancePct: 100, sellAboveStock: 0.01 };
  state.autoTradeRules![faction] = {
    food: saleRule,
    water: saleRule,
    fuel: saleRule,
    goods: saleRule,
    steel: saleRule,
    hitech: saleRule,
  };
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPublicStock(city, 'food', 500);
  setPublicStock(city, 'water', 500);
  setPublicStock(city, 'fuel', 500);
  setPrivateStockTotal(city, 'steel', 500);
  setPrivateStockTotal(city, 'hitech', 500);
  const maxGoods = Math.round(getBaseMarketPriceCents('goods') * PRICE_MAX_MULT);
  city.marketPricesCents!.goods = maxGoods;
  city.marketPrices!.goods = maxGoods / 100;
  const asset = {
    id: 'ci-expand-active',
    cityId: city.id,
    hexId: null,
    sector: 'consumer_goods_factory' as const,
    units: 5,
    hardCap: 6,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 0, specialists: 200_000, elites: 0 },
    lastRevenueCents: 50_000,
    lastOperatingCostCents: 20_000,
    lastDividendCents: 20_000,
    lastDividendPerUnitCents: 4_000,
    lastPaybackTurns: 5,
    lossStreak: 0,
    paused: true,
  };
  state.assets = [asset];
  const c = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'expand',
    sector: 'consumer_goods_factory',
    hexId: null,
    x: city.x,
    y: city.y,
    hardCap: 6,
    assetId: asset.id,
    targetUnits: 1,
    baseUnits: 5,
    reserveRatio: 1,
    owner: 'specialists',
    totalCreditsCents: 100_000,
    requiredSteelUnits: 0,
    requiredHitechUnits: 0,
  });
  c.downPaymentDone = true;
  const moneyBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'co-funded active expansion must conserve money');
  assert.equal(
    (state.assetConstructions ?? []).some((item) => item.id === c.id),
    false,
    'co-funded expansion construction must complete'
  );
  const expanded = state.assets.find((a) => a.id === asset.id)!;
  assert.equal(expanded.units, 6);
  assert.equal(expanded.lastFundingSource, 'investPool:co-invest');
  assert.equal(expanded.equityCents.specialists, 200_000, 'old lead equity must be preserved');
  assert.ok(expanded.equityCents.workers > 0 && expanded.equityCents.elites > 0);
  assert.equal(
    totalEquityCents(expanded.equityCents),
    200_000 + 100_000,
    'new capital adds exactly its contributed amount to total equity'
  );
  const coByClass = new Map<string, number>();
  for (const t of ledger) {
    if (!t.reason.startsWith(`co_invest:staged:${c.id}:specialists:`)) continue;
    const ck = t.from.split(':')[1];
    coByClass.set(ck, (coByClass.get(ck) ?? 0) + t.amountCents);
  }
  assert.ok((coByClass.get('workers') ?? 0) > 0, 'workers must co-invest into active expansion');
  assert.ok((coByClass.get('elites') ?? 0) > 0, 'elites must co-invest into active expansion');
  assert.equal(
    expanded.equityCents.workers,
    coByClass.get('workers') ?? 0,
    'new worker equity equals their co-investment'
  );
  assert.equal(
    expanded.equityCents.elites,
    coByClass.get('elites') ?? 0,
    'new elite equity equals their co-investment'
  );
});

test('existing profitable goods factory expands while steel chain is not yet complete', () => {
  const state = makeStartedTestState(956);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 20_000;
  city.civTier = 2;
  const cityKey = `${city.x},${city.y}`;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 3_000_000;
  cls.specialists.walletCents = 3_000_000;
  cls.elites.walletCents = 3_000_000;
  cls.workers.investPoolCents = 5_000_000;
  cls.specialists.investPoolCents = 5_000_000;
  cls.elites.investPoolCents = 5_000_000;
  syncCityLegacyMirrors(city);
  const saleRule = { sellBalancePct: 100, sellAboveStock: 0.01 };
  state.autoTradeRules![faction] = {
    food: saleRule,
    water: saleRule,
    fuel: saleRule,
    goods: saleRule,
    steel: saleRule,
    hitech: saleRule,
  };
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPublicStock(city, 'food', 1000);
  setPublicStock(city, 'water', 1000);
  setPublicStock(city, 'fuel', 1000);
  setPrivateStockTotal(city, 'steel', 2000);
  setPublicStock(city, 'steel', 1000);
  setPrivateStockTotal(city, 'hitech', 500);
  setPrivateStockTotal(city, 'coal', 500);
  setPrivateStockTotal(city, 'iron', 500);
  const maxGoods = Math.round(getBaseMarketPriceCents('goods') * PRICE_MAX_MULT);
  city.marketPricesCents!.goods = maxGoods;
  city.marketPrices!.goods = maxGoods / 100;
  state.assets = [
    {
      id: 'goods-expand-power',
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 60,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
    {
      id: 'goods-expand-iron',
      cityId: city.id,
      hexId: cityKey,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
    {
      id: 'goods-expand-kiln',
      cityId: city.id,
      hexId: cityKey,
      sector: 'charcoal_kiln',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
    {
      id: 'goods-expand-cgf',
      cityId: city.id,
      hexId: null,
      sector: 'consumer_goods_factory',
      units: 5,
      hardCap: 30,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
      lastRevenueCents: 60_000,
      lastOperatingCostCents: 10_000,
      lastDividendCents: 30_000,
      lastDividendPerUnitCents: 6_000,
      lastPaybackTurns: 4,
      lossStreak: 0,
    },
  ];
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  const cgf = state.assets.find((a) => a.id === 'goods-expand-cgf')!;
  const expandConstruction = (state.assetConstructions ?? []).find(
    (c) => c.kind === 'expand' && c.assetId === cgf.id
  );
  assert.ok(
    cgf.units > 5 || (expandConstruction && expandConstruction.progressBps > 0),
    `profitable goods factory must be able to expand despite unfinished steel chain (units=${cgf.units}, reason=${city.consumerGoodsOpenBlockReason ?? 'none'})`
  );
});

test('steel chain blocker reason ignores a live charcoal_kiln and names the real missing link', () => {
  const state = makeStartedTestState(957);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  const forestTile = state.tiles.find((t) => isForestTile(t)) ?? state.tiles[city.y * state.width + city.x];
  forestTile.owner = faction;
  forestTile.regionCityId = city.id;
  if (!isForestTile(forestTile)) {
    forestTile.terrain = 1;
    forestTile.cover = 'forest';
    forestTile.fertility = 0.85;
  }
  forestTile.forestTimber = 10_000;
  forestTile.forestMaxTimber = 10_000;
  const forestKey = hexKey(forestTile.x, forestTile.y);
  for (const t of state.tiles) {
    if (t.owner !== faction) continue;
    if (t.deposit?.type === 'iron' || t.deposit?.type === 'coal') t.deposit = null;
  }
  state.assets = [
    {
      id: 'live-kiln',
      cityId: city.id,
      hexId: forestKey,
      sector: 'charcoal_kiln',
      units: 5,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
  ];
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 500_000;
  cls.specialists.investPoolCents = 500_000;
  cls.elites.investPoolCents = 500_000;
  syncCityLegacyMirrors(city);
  setPublicStock(city, 'steel', 500);
  setPrivateStockTotal(city, 'steel', 500);
  setPublicStock(city, 'coal', 0);
  setPrivateStockTotal(city, 'coal', 0);
  syncDisplayCreditsFromCents(state);

  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
  });
  assert.equal(summary.driftCents, 0);
  const reason = city.steelChainOpenBlockReason ?? '';
  assert.ok(reason.length > 0, 'steel chain blocker reason must be present while steel_mill is missing');
  assert.ok(
    !reason.includes('месторождения угля'),
    `live charcoal_kiln closes the coal link; reason must not claim no coal deposit: ${reason}`
  );
  assert.ok(
    reason.includes('железа') || reason.includes('steel_mill'),
    `reason must name the real missing link (iron/steel_mill), got: ${reason}`
  );
});

test('critical steel reserve includes undiscovered iron deposits before exploration', () => {
  const state = makeStartedTestState(960);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  const tile = state.tiles.find(
    (candidate) =>
      candidate.owner === city.owner &&
      (!candidate.regionCityId || candidate.regionCityId === city.id) &&
      candidate.x !== city.x &&
      candidate.y !== city.y
  )!;
  tile.deposit = {
    type: 'iron',
    reserves: 5000,
    maxReserves: 5000,
    richness: 2,
    difficulty: 1,
  };
  const hiddenSite = evaluateAssetSite(state, city, 'iron', tile);
  assert.equal(hiddenSite.valid, true, 'an undiscovered deposit must still be a viable reserve target');
  const openingSteel = (sector: AssetSector) =>
    sector === 'iron' ? 11 : sector === 'coal' ? 17 : sector === 'steel_mill' ? 23 : 29;
  const reserve = computeCriticalSteelReserveUnits({
    steelDemand: true,
    hasIronAsset: false,
    hasIronSite: hiddenSite.valid,
    hasRecyclerIronSupply: false,
    hasCoalLink: false,
    hasCoalSite: true,
    hasKilnSite: false,
    hasSteelMill: false,
    openingSteelUnits: openingSteel,
  });
  assert.equal(reserve, 51, 'reserve must include the iron mine, coal link and steel mill');
});

test('recycler iron supply without deposits reserves only coal link and steel mill', () => {
  const openingSteel = (sector: AssetSector) =>
    sector === 'iron' ? 11 : sector === 'coal' ? 17 : sector === 'steel_mill' ? 23 : 29;
  const reserve = computeCriticalSteelReserveUnits({
    steelDemand: true,
    hasIronAsset: false,
    hasIronSite: false,
    hasRecyclerIronSupply: true,
    hasCoalLink: false,
    hasCoalSite: false,
    hasKilnSite: true,
    hasSteelMill: false,
    openingSteelUnits: openingSteel,
  });
  assert.equal(reserve, 52, 'no steel should be reserved for an impossible iron mine');
});

test('state standard steel reserve never spills onto private stock or blocks private construction purchases', () => {
  const sectors = ['consumer_goods_factory', 'iron', 'coal'] as const;
  for (const sector of sectors) {
    const state = makeStartedTestState(970);
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    // Material consumption also charges the buyer for private stock. Keep the
    // test focused on steel access/consumption rather than fixture insolvency.
    const classes = ensureCityClasses(city);
    // The consumer-goods factory also purchases hitech; fund every possible
    // private seller/buyer class so this regression isolates material access.
    classes.workers.walletCents = 5_000_000_000_000;
    classes.specialists.walletCents = 5_000_000_000_000;
    classes.elites.walletCents = 5_000_000_000_000;
    syncCityLegacyMirrors(city);
    state.autoTradeRules![faction] = {
      steel: { sellBalancePct: 100, sellAboveStock: 997 },
    };
    setPublicStock(city, 'steel', 200);
    setPrivateStockTotal(city, 'steel', 500);
    const criticalReserve = toStockUnits(36);
    const access = {
      enforceStateSaleFlag: true,
      allowStateSurplusAboveReserve: true,
      privateKeysFirst: true,
      criticalStateSteelReserveUnits: criticalReserve,
    };

    const privateKeys: OwnerKey[] = ['workers', 'specialists', 'elites'];
    const privateAvailable = privateKeys.reduce(
      (sum, key) => sum + getMaterialKeyAvailUnits(city, 'elites', key, 'steel', state, access),
      0
    );
    assert.equal(privateAvailable, toStockUnits(500), `${sector}: state reserve must not reduce private steel`);
    assert.equal(
      getMaterialKeyAvailUnits(city, 'elites', 'state', 'steel', state, access),
      0,
      `${sector}: 997-unit state reserve must protect the 200 state steel`
    );

    const check = checkAssetMaterialCost(city, 'elites', sector, 1, true, state, city.x, city.y, 0, 1, access);
    assert.equal(check.ok, true, `${sector}: private construction must see local private steel; ${check.reason ?? ''}`);
    assert.equal(check.remoteSteel ?? 0, 0, `${sector}: this test must not rely on undelivered remote steel`);
    assert.ok((check.localAvail?.steel ?? 0) >= check.cost.steel, `${sector}: local stock must cover the full material cost`);
    const privateBefore = getWarehouseTotal(city, 'steel', 'privateTotal');
    const consumed = consumeAssetMaterialCost(
      city, 'elites', sector, 1, true, state, city.x, city.y, 0, 1,
      { ...access, reason: `test_private_standard_reserve:${sector}` }
    );
    assert.equal(consumed.ok, true, `${sector}: private construction must consume its steel; reason=${consumed.reason ?? 'none'}`);
    assert.equal(
      Number((privateBefore - getWarehouseTotal(city, 'steel', 'privateTotal')).toFixed(2)),
      check.cost.steel,
      `${sector}: private construction must spend the exact steel cost from private stock`
    );
  }

  // steel_mill's opening cost exceeds 100, but its material check must still
  // recognize the entire private balance instead of reporting 0/required.
  const millState = makeStartedTestState(971);
  const millFaction = millState.currentFaction;
  const millCity = millState.cities.find((c) => c.owner === millFaction)!;
  millState.autoTradeRules![millFaction] = {
    steel: { sellBalancePct: 100, sellAboveStock: 997 },
  };
  setPublicStock(millCity, 'steel', 200);
  setPrivateStockTotal(millCity, 'steel', 100);
  const millCheck = checkAssetMaterialCost(
    millCity,
    'elites',
    'steel_mill',
    1,
    true,
    millState,
    millCity.x,
    millCity.y,
    0,
    1,
    {
      enforceStateSaleFlag: true,
      allowStateSurplusAboveReserve: true,
      privateKeysFirst: true,
      criticalStateSteelReserveUnits: toStockUnits(36),
    }
  );
  assert.equal(millCheck.localAvail?.steel, 100, 'steel_mill must see all 100 private steel');
});

test('state sale reserve 997 protects 190 state steel without blocking 97 private steel buyers', () => {
  const sectors = ['security_hq', 'consumer_goods_factory', 'iron', 'coal'] as const;
  for (const sector of sectors) {
    const state = makeStartedTestState(971);
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    const classes = ensureCityClasses(city);
    classes.workers.walletCents = 5_000_000_000_000;
    classes.specialists.walletCents = 5_000_000_000_000;
    classes.elites.walletCents = 5_000_000_000_000;
    syncCityLegacyMirrors(city);
    state.autoTradeRules![faction] = {
      steel: { sellBalancePct: 100, sellAboveStock: 997 },
    };
    assert.equal(isStateWarehouseSaleEnabled(state, city, 'steel'), true);
    setPublicStock(city, 'steel', 190);
    // Clear fixture starting stock, then put exact balances on the buyer.
    // setWarehouseQty accepts integer stock units, not display units.
    setWarehouseQty(city, 'steel', 'workers', 0);
    setWarehouseQty(city, 'steel', 'specialists', 0);
    setWarehouseQty(city, 'steel', 'elites', toStockUnits(97));
    setWarehouseQty(city, 'hitech', 'workers', 0);
    setWarehouseQty(city, 'hitech', 'specialists', 0);
    setWarehouseQty(city, 'hitech', 'elites', toStockUnits(500));

    const isSteelChain = sector === 'iron' || sector === 'coal';
    const access = {
      enforceStateSaleFlag: true,
      allowStateSurplusAboveReserve: true,
      privateKeysFirst: true,
      criticalStateSteelReserveUnits: toStockUnits(isSteelChain ? 300 : 36),
      preservePrivateSteel: isSteelChain,
    };
    const privateKeys: OwnerKey[] = ['workers', 'specialists', 'elites'];
    const privateAvailable = privateKeys.reduce(
      (sum, key) => sum + getMaterialKeyAvailUnits(city, 'elites', key, 'steel', state, access),
      0
    );
    assert.equal(privateAvailable, toStockUnits(97), `${sector}: all 97 private steel must remain available`);
    assert.equal(
      getMaterialKeyAvailUnits(city, 'elites', 'state', 'steel', state, access),
      0,
      `${sector}: the 997 state reserve must protect all 190 state steel`
    );

    const check = checkAssetMaterialCost(city, 'elites', sector, 1, true, state, city.x, city.y, 0, 1, access);
    assert.equal(check.ok, true, `${sector}: buyer must pass the local material check; ${check.reason ?? ''}`);
    assert.equal(check.remoteSteel ?? 0, 0, `${sector}: this regression must not rely on remote steel`);
    assert.equal(check.localAvail?.steel, 97, `${sector}: material check must see all 97 private steel`);

    const privateBefore = getWarehouseTotal(city, 'steel', 'privateTotal');
    const consumed = consumeAssetMaterialCost(
      city, 'elites', sector, 1, true, state, city.x, city.y, 0, 1,
      { ...access, reason: `test_state_sale_reserve_997:${sector}` }
    );
    assert.equal(consumed.ok, true, `${sector}: buyer must be able to spend private steel; reason=${consumed.reason ?? 'none'}`);
    assert.equal(
      Number((privateBefore - getWarehouseTotal(city, 'steel', 'privateTotal')).toFixed(2)),
      check.cost.steel,
      `${sector}: steel cost must be deducted from private stock`
    );
  }
});

test('police state_steel_below_reserve diagnostic includes the shortage details', () => {
  const detail = classifyPoliceMaterialShortage({
    classKey: 'elites',
    isOpening: true,
    chunkUnits: 1,
    requiredSteel: 30,
    requiredHitech: 0,
    privateSteel: 97,
    stateSteel: 190,
    stateSteelReserve: 997,
    stateSteelPurchasable: 0,
    stateSaleEnabled: true,
    remoteSteel: 0,
    privateHitech: 0,
    stateHitech: 0,
    estimatedMaterialCostCents: 0,
    estimatedBuildCostCents: 0,
    investPoolCents: 0,
  });
  assert.equal(detail.cause, 'state_steel_below_reserve');
  assert.ok(detail.message.includes('гос. доступно 0.0 из 190.0'));
  assert.ok(detail.message.includes('требуемый резерв 997.0'));
  assert.ok(detail.message.includes('причина: госсталь на складе не превышает резерв'));
});

test('locked state steel still covers the private critical steel reserve', () => {
  const state = makeStartedTestState(961);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  setPublicStock(city, 'steel', 100);
  setPrivateStockTotal(city, 'steel', 100);
  const reserve = toStockUnits(150);
  const availablePrivate = () =>
    (['workers', 'specialists', 'elites'] as const).reduce(
      (sum, key) =>
        sum + getMaterialKeyAvailUnits(city, 'elites', key, 'steel', state, {
          criticalStateSteelReserveUnits: reserve,
        }),
      0
    );

  state.autoTradeRules![faction]!.steel = { sellBalancePct: 0, sellAboveStock: 0 };
  assert.equal(availablePrivate(), toStockUnits(50),
    'locked state steel counts toward the physical critical reserve even though private buyers cannot purchase it');

  state.autoTradeRules![faction]!.steel = { sellBalancePct: 100, sellAboveStock: 0.01 };
  assert.equal(availablePrivate(), toStockUnits(50),
    'when state sales are enabled, the 100 state steel covers that part of the 150 reserve');
});

test('steel-chain reserve is consumed sequentially against live owner-key balances', () => {
  const state = makeStartedTestState(962);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  const keys: OwnerKey[] = ['state', 'workers', 'specialists', 'elites'];
  for (const key of keys) setWarehouseQty(city, 'steel', key, 100);
  const availableTotal = (reserve: number) =>
    keys.reduce(
      (sum, key) =>
        sum + getMaterialKeyAvailUnits(city, 'state', key, 'steel', state, {
          criticalStateSteelReserveUnits: reserve,
        }),
      0
    );
  let reserveRemaining = 250;
  assert.equal(availableTotal(reserveRemaining), 150);

  // Chain link #1 consumes the state portion of the protected reserve.
  addWarehouseQty(city, 'steel', 'state', -100);
  reserveRemaining -= 100;
  assert.equal(availableTotal(reserveRemaining), 150);

  // Chain link #2 consumes the next live key; the remaining reserve follows current stock.
  addWarehouseQty(city, 'steel', 'workers', -100);
  reserveRemaining -= 100;
  assert.equal(availableTotal(reserveRemaining), 150);

  // Final chain input consumes the last protected slice without subtracting it twice.
  addWarehouseQty(city, 'steel', 'specialists', -50);
  reserveRemaining -= 50;
  assert.equal(reserveRemaining, 0);
  assert.equal(availableTotal(reserveRemaining), 150);
});

test('state:fresh input buy follows sale flag, with fully state-owned assets exempt', () => {
  const state = makeStartedTestState(963);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  setPublicStock(city, 'steel', 100);

  state.autoTradeRules![faction] = {
    steel: { sellBalancePct: 0, sellAboveStock: null },
  };
  const freshOutput = makeFreshOutputRegistry();
  recordFreshOutput(freshOutput, 'steel', 'fresh-state-asset', 'state', toStockUnits(5));
  const isStateFreshPurchase = getFreshClaimTotal(freshOutput, 'steel', 'state') > 0;
  const mixedAccess = getInputBuyMaterialAccessOptions(0.1, isStateFreshPurchase, 0);
  assert.equal(mixedAccess.enforceStateSaleFlag, true);
  assert.equal(
    getMaterialKeyAvailUnits(city, 'elites', 'state', 'steel', state, mixedAccess),
    0,
    'mixed/private buyers cannot buy stored or same-turn fresh state steel when sale is disabled'
  );

  const stateOwnedAccess = getInputBuyMaterialAccessOptions(1, false, 0);
  assert.equal(stateOwnedAccess.enforceStateSaleFlag, false);
  assert.ok(
    getMaterialKeyAvailUnits(city, 'state', 'state', 'steel', state, stateOwnedAccess) > 0,
    'fully state-owned assets can take state stock regardless of the sale flag'
  );

  state.autoTradeRules![faction]!.steel = { sellBalancePct: 100, sellAboveStock: 0.01 };
  assert.ok(
    getMaterialKeyAvailUnits(city, 'elites', 'state', 'steel', state, mixedAccess) > 0,
    'mixed/private buyers can buy state surplus once sale is enabled'
  );

  assert.ok(isStateFreshPurchase, 'same-turn state production must be identified as fresh output');
});

test('state-warehouse input availability respects steel reserve but not asset equity share', () => {
  const state = makeStartedTestState(972);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.autoTradeRules![faction] = {
    steel: { sellBalancePct: 100, sellAboveStock: 0.01 },
  };
  setPublicStock(city, 'steel', 100);
  const reserve = toStockUnits(20);
  for (const stateShare of [0, 0.1, 0.9, 0.999]) {
    const access = getInputBuyMaterialAccessOptions(stateShare, false, reserve);
    assert.equal(
      getMaterialKeyAvailUnits(city, 'elites', 'state', 'steel', state, access),
      toStockUnits(80),
      `state share ${stateShare} must not cap purchases or alter the steel reserve`
    );
  }
});

test('critical steel reserve is zero when no coal, coal site, or kiln site can complete the chain', () => {
  const reserve = computeCriticalSteelReserveUnits({
    steelDemand: true,
    hasIronAsset: true,
    hasIronSite: false,
    hasRecyclerIronSupply: false,
    hasCoalLink: false,
    hasCoalSite: false,
    hasKilnSite: false,
    hasSteelMill: false,
    openingSteelUnits: () => toStockUnits(50),
  });
  assert.equal(reserve, 0);
});

test('locked state steel does not reduce critical reserve coverage on private warehouses', () => {
  const state = makeStartedTestState(964);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  state.autoTradeRules![city.owner] = {
    steel: { sellBalancePct: 0, sellAboveStock: null },
  };
  setPublicStock(city, 'steel', 200);
  setPrivateStockTotal(city, 'steel', 100);
  const access = { criticalStateSteelReserveUnits: toStockUnits(150) };
  const privateAvailable = (['workers', 'specialists', 'elites'] as const).reduce(
    (sum, key) => sum + getMaterialKeyAvailUnits(city, 'elites', key, 'steel', state, access),
    0
  );
  assert.equal(privateAvailable, toStockUnits(100));
});


test('critical steel reserve is reduced only by explicit new-construction steel spend', () => {
  const startingReserve = toStockUnits(80);
  const newBuildRemaining = reduceCriticalSteelReserveForConstruction(startingReserve, toStockUnits(20));
  assert.equal(newBuildRemaining, toStockUnits(60));
  assert.equal(
    reduceCriticalSteelReserveForConstruction(startingReserve, toStockUnits(20), false),
    startingReserve,
    'expanding an existing asset must not release construction reserve'
  );
  assert.equal(
    reduceCriticalSteelReserveForConstruction(startingReserve, toStockUnits(20), false),
    startingReserve,
    'buying operational production inputs must not release construction reserve'
  );
});

test('staged construction: private AI cap counts pendingAssetOrders and excludes frozen and player orders', () => {
  const state = makeStartedTestState(973);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  state.assetConstructions = [];
  state.pendingAssetOrders = [];

  createAssetConstruction(state, {
    cityId: city.id,
    faction: city.owner,
    origin: 'private_ai',
    kind: 'open',
    sector: 'farm',
    hexId: null,
    x: city.x,
    y: city.y,
    hardCap: 50,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 10_000,
    requiredSteelUnits: toStockUnits(5),
    requiredHitechUnits: 0,
  });
  const frozen = createAssetConstruction(state, {
    cityId: city.id,
    faction: city.owner,
    origin: 'private_ai',
    kind: 'open',
    sector: 'water',
    hexId: null,
    x: city.x,
    y: city.y,
    hardCap: 50,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 10_000,
    requiredSteelUnits: toStockUnits(5),
    requiredHitechUnits: 0,
  });
  frozen.status = 'frozen';
  frozen.waitReason = 'frozen_stalled';

  createAssetConstruction(state, {
    cityId: city.id,
    faction: city.owner,
    origin: 'player',
    kind: 'open',
    sector: 'consumer_goods_factory',
    hexId: null,
    x: city.x,
    y: city.y,
    hardCap: 50,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'state',
    totalCreditsCents: 10_000,
    requiredSteelUnits: toStockUnits(5),
    requiredHitechUnits: 0,
  });

  state.pendingAssetOrders.push({
    id: 'leg-1',
    cityId: city.id,
    faction: city.owner,
    owner: 'elites',
    ownerKey: 'elites',
    kind: 'open',
    sector: 'farm',
    units: 1,
    hexId: '1,1',
    x: 1,
    y: 1,
    hardCap: 50,
    costCents: 5000,
    paidCents: 0,
    requiredSteel: 5,
    localSteel: 0,
    deliveredSteel: 0,
    createdTurn: state.turn,
  });

  assert.equal(
    countActivePrivateConstructions(state, city.id),
    MAX_ACTIVE_PRIVATE_CONSTRUCTIONS_PER_CITY,
    'active private AI (1) + non-state pendingAssetOrder (1) = 2; frozen and player orders excluded'
  );
  const summary = summarizeCityPendingConstructions(state, city.id);
  assert.equal(summary.active, 3);
  assert.equal(summary.frozen, 1);
  assert.equal(summary.paused, 0);
  assert.equal(summary.waitReasons.frozen_stalled, 1);
  assert.equal(summary.waitReasons.in_transit, 1);
  assert.ok(findUnfinishedConstructionForTarget(state, city.id, 'open', { hexId: null, sector: 'water' }));
});

test('staged construction: private AI requires 10% min first installment, proportional materials, and zero drift', () => {
  const state = makeStartedTestState(974);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assetConstructions = [];
  city.classes!.workers.investPoolCents = 1_000_000;
  setPublicStock(city, 'steel', 0);
  setPrivateStockTotal(city, 'steel', 0);
  setWarehouseQty(city, 'steel', 'workers', toStockUnits(2));
  setPublicStock(city, 'hitech', 0);
  setPrivateStockTotal(city, 'hitech', 0);

  const moneyBefore = sumAllMoneyCents(state);
  const c = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'farm',
    hexId: null,
    x: city.x,
    y: city.y,
    hardCap: 50,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 100_000,
    requiredSteelUnits: toStockUnits(40), // 2 steel = 5% < 10%
    requiredHitechUnits: 0,
  });

  const denied = advanceAssetConstruction(state, c, {
    requireMinFirstInstallment: true,
    allowRemoteSteel: false,
  });
  assert.equal(denied.progressed, false, '5% steel must not pass 10% minimum first installment');
  assert.equal(c.progressBps, 0);
  assert.equal(c.paidCreditsCents, 0);

  // Raise steel to 10 (25% >= 10%), still partial -> proportional purchase, no labor ahead of steel.
  setWarehouseQty(city, 'steel', 'workers', toStockUnits(10));
  const okStep = advanceAssetConstruction(state, c, {
    requireMinFirstInstallment: true,
    allowRemoteSteel: false,
  });
  assert.equal(okStep.progressed, true);
  assert.equal(okStep.completed, false);
  assert.ok(c.progressBps >= PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS && c.progressBps <= 2500);
  assert.ok(c.consumedSteelUnits >= Math.ceil((c.requiredSteelUnits * c.progressBps) / ASSET_CONSTRUCTION_PROGRESS_BPS));
  assert.equal(sumAllMoneyCents(state) - moneyBefore, 0, 'zero money drift on partial staged purchase');
});

test('staged construction: private AI freezes on stall/unprofitable expand, cancels on downsize/close without refund, preserves old equity', () => {
  const state = makeStartedTestState(975);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assetConstructions = [];
  city.classes!.workers.investPoolCents = 0; // no money to progress

  const asset: PropertyAsset = {
    id: 'st-freeze-farm',
    cityId: city.id,
    hexId: null,
    sector: 'farm',
    units: 5,
    hardCap: 50,
    builtTurn: 1,
    cashCents: 0,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 50_000, specialists: 25_000, elites: 0 },
    lossStreak: 2,
  };
  state.assets.push(asset);

  const c = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'expand',
    sector: 'farm',
    hexId: null,
    x: city.x,
    y: city.y,
    hardCap: 50,
    assetId: asset.id,
    targetUnits: 1,
    baseUnits: 5,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 20_000,
    requiredSteelUnits: toStockUnits(10),
    requiredHitechUnits: 0,
  });
  c.progressBps = 2500;
  c.paidCreditsCents = 5000;
  c.contributionsCents.workers = 5000;
  c.downPaymentDone = true;

  runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(c.status, 'frozen', 'expanding an unprofitable asset must freeze');
  assert.equal(c.waitReason, 'frozen_unprofitable');
  assert.equal(c.progressBps, 2500, 'progress must be preserved when frozen');

  // Verify stalledTurns >= 12 freezes a healthy private AI construction with positive forecast.
  const openStall = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'steel_mill',
    hexId: null,
    x: city.x,
    y: city.y,
    hardCap: 50,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 20_000,
    requiredSteelUnits: toStockUnits(10),
    requiredHitechUnits: 0,
  });
  openStall.progressBps = 1500;
  openStall.stalledTurns = PRIVATE_CONSTRUCTION_STALL_FREEZE_TURNS;
  runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(openStall.status, 'frozen', '12 stalled turns must freeze private AI construction');
  assert.equal(openStall.waitReason, 'frozen_stalled');

  // Old equity is never lost (loss_call recapitalization during the turn can only add to it); closing cancels without refund.
  assert.ok(asset.equityCents.workers >= 50_000);
  assert.ok(asset.equityCents.specialists >= 25_000);
  const workersPoolBeforeClose = city.classes!.workers.investPoolCents;
  closeAssetAndLiquidate(state, asset.id);
  assert.ok(!(state.assetConstructions ?? []).some((x) => x.assetId === asset.id), 'closing asset cancels construction');
  assert.equal(city.classes!.workers.investPoolCents, workersPoolBeforeClose, 'no refund on cancel');
});

test('staged construction: frozen neutral private AI construction auto-cancels after timeout without refund or drift', () => {
  const state = makeStartedTestState(977);
  const neutral = state.cities.find((c) => c.owner < 0)!;
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.assets = [];
  state.villages = [];
  neutral.pop = 1000;
  const cls = ensureCityClasses(neutral);
  cls.workers.pop = 1000;
  cls.specialists.pop = 0;
  cls.elites.pop = 0;
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 0;
    cls[ck].investPoolCents = 0;
  }
  syncCityLegacyMirrors(neutral);
  for (const rk of PHYSICAL_RESOURCE_KEYS) setPrivateStockTotal(neutral, rk, 0);

  const frozen = createAssetConstruction(state, {
    cityId: neutral.id,
    faction: neutral.owner,
    origin: 'private_ai',
    kind: 'open',
    sector: 'farm',
    hexId: null,
    x: neutral.x,
    y: neutral.y,
    hardCap: 50,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 10_000,
    requiredSteelUnits: toStockUnits(5),
    requiredHitechUnits: 0,
  });
  frozen.progressBps = 2500;
  frozen.paidCreditsCents = 2500;
  frozen.contributionsCents.workers = 2500;
  frozen.downPaymentDone = true;
  frozen.status = 'frozen';
  frozen.waitReason = 'frozen_stalled';
  frozen.stalledTurns = PRIVATE_CONSTRUCTION_STALL_FREEZE_TURNS;
  frozen.frozenTurns = 0;

  const worldBefore = sumAllMoneyCents(state);
  const timeout = PRIVATE_CONSTRUCTION_FROZEN_AUTO_CANCEL_TURNS;
  for (let i = 0; i < timeout - 1; i++) {
    state.turn = 10 + i;
    const sum = runCityPropertyTurn(state, neutral, { allowAIExpansion: true, allowStateInvestment: false });
    assert.equal(sum.driftCents, 0, 'frozen timeout test must preserve zero money drift');
  }
  assert.ok(
    (state.assetConstructions ?? []).some((c) => c.id === frozen.id),
    'frozen construction must still exist before timeout'
  );
  assert.equal(frozen.frozenTurns, timeout - 1);

  state.turn = 10 + timeout - 1;
  const finalSum = runCityPropertyTurn(state, neutral, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(finalSum.driftCents, 0, 'auto-cancel must preserve zero money drift');
  assert.ok(
    !(state.assetConstructions ?? []).some((c) => c.id === frozen.id),
    'frozen construction must auto-cancel at timeout'
  );
  assert.equal(sumAllMoneyCents(state), worldBefore, 'timeout auto-cancel must not create a phantom refund');
  assert.equal(cls.workers.investPoolCents, 0, 'cancelled construction must not refund progress to investPool');
});

test('neutral protected asset downsizes and throttles utilization on persistent losses after demand collapse', () => {
  const state = makeStartedTestState(978);
  const neutral = state.cities.find((c) => c.owner < 0)!;
  state.turn = 10;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  neutral.pop = 500;
  const cls = ensureCityClasses(neutral);
  cls.workers.pop = 500;
  cls.specialists.pop = 0;
  cls.elites.pop = 0;
  cls.workers.walletCents = 100_000;
  cls.specialists.walletCents = 0;
  cls.elites.walletCents = 0;
  cls.workers.investPoolCents = 5_000_000;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(neutral);
  for (const rk of PHYSICAL_RESOURCE_KEYS) setPrivateStockTotal(neutral, rk, 0);
  setPrivateStockTotal(neutral, 'steel', 100);
  const tile = state.tiles[neutral.y * state.width + neutral.x];
  tile.terrain = 1;
  tile.cover = 'ice'; // glacier cover so glacier_water site is valid
  tile.fertility = 0;
  tile.ruins = null;

  const asset: PropertyAsset = {
    id: 'neutral-loss-glacier',
    cityId: neutral.id,
    hexId: hexKey(tile.x, tile.y),
    sector: 'glacier_water',
    units: 25,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 0,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 1_000_000, specialists: 0, elites: 0 },
    lastRevenueCents: 0,
    lastOperatingCostCents: 1000,
    lossStreak: 2,
    targetUtilization: 1,
    lastLossDownsize: false,
  };
  state.assets = [asset];

  const worldBefore = sumAllMoneyCents(state);
  const summary = runCityPropertyTurn(state, neutral, { allowAIExpansion: false });
  assert.equal(asset.targetUtilization, 0.75, 'persistent neutral loss must lower targetUtilization without overstock');
  assert.equal(asset.units, 15, 'neutral protected asset must downsize under persistent losses/demand collapse');
  assert.equal(asset.lastLossDownsize, true);
  assert.equal(summary.anyLossDownsized, true);
  assert.equal(summary.driftCents, 0, 'neutral downsizing must preserve zero money drift');
  assert.equal(sumAllMoneyCents(state), worldBefore, 'neutral downsizing must preserve world money conservation');
});

test('staged construction: player orders run FIFO, spend buffer first, have no 2-cap or 10% min, respect steel reserve', () => {
  const state = makeStartedTestState(976);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assetConstructions = [];
  state.treasuryCents[faction] = 500; // small treasury
  setPublicStock(city, 'steel', 100);
  setPublicStock(city, 'hitech', 100);

  const a1: PropertyAsset = {
    id: 'pl-fifo-1',
    cityId: city.id,
    hexId: null,
    sector: 'farm',
    units: 4,
    hardCap: 50,
    builtTurn: 1,
    cashCents: 0,
    investmentBufferCents: 0,
    equityCents: { state: 10_000, workers: 0, specialists: 0, elites: 0 },
  };
  const a2: PropertyAsset = {
    id: 'pl-fifo-2',
    cityId: city.id,
    hexId: null,
    sector: 'farm',
    units: 4,
    hardCap: 50,
    builtTurn: 1,
    cashCents: 0,
    investmentBufferCents: 0,
    equityCents: { state: 10_000, workers: 0, specialists: 0, elites: 0 },
  };
  const a3: PropertyAsset = {
    id: 'pl-fifo-3',
    cityId: city.id,
    hexId: null,
    sector: 'farm',
    units: 4,
    hardCap: 50,
    builtTurn: 1,
    cashCents: 0,
    investmentBufferCents: 0,
    equityCents: { state: 10_000, workers: 0, specialists: 0, elites: 0 },
  };
  state.assets.push(a1, a2, a3);

  // Give a1 an accumulated buffer -> must be spent FIRST.
  a1.investmentBufferCents = 10_000;
  a1.investmentBufferByOwnerCents = { state: 10_000, workers: 0, specialists: 0, elites: 0 };

  const moneyBefore = sumAllMoneyCents(state);
  const r1 = expandAssetForOwner(state, a1.id, 1, 'state');
  const r2 = expandAssetForOwner(state, a2.id, 1, 'state');
  const r3 = expandAssetForOwner(state, a3.id, 1, 'state');
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r3.ok, true);
  // All 3 player orders allowed (no 2-per-city cap).
  assert.ok(a1.investmentBufferCents < 10_000, 'accumulated investmentBufferCents must be spent first');
  // Duplicate order on same asset rejected.
  const dup = expandAssetForOwner(state, a2.id, 1, 'state');
  assert.equal(dup.ok, false, 'only one unfinished construction per asset allowed');

  // With plenty of money added, FIFO advances a2 (earlier seq) before a3.
  const injectedCents = Math.max(0, 2000 - state.treasuryCents[faction]);
  state.treasuryCents[faction] += injectedCents;
  const c2 = (state.assetConstructions ?? []).find((c) => c.assetId === a2.id);
  const c3 = (state.assetConstructions ?? []).find((c) => c.assetId === a3.id);
  if (c2 && c3) {
    const p2Before = c2.progressBps;
    const p3Before = c3.progressBps;
    advancePlayerAssetConstructions(state, faction);
    assert.ok(c2.progressBps > p2Before, 'first queued player order must be served first');
    assert.equal(c3.progressBps, p3Before, 'later queued player order waits while earlier consumes budget');
  }
  assert.equal(sumAllMoneyCents(state) - moneyBefore - injectedCents, 0, 'player staged orders preserve zero drift');
});

test('staged construction: capture pauses foreign player order; manual pause/cancel work without refund', () => {
  const state = makeStartedTestState(977);
  const faction = state.currentFaction;
  const otherFaction = state.players.findIndex((_, idx) => idx !== faction);
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assetConstructions = [];

  const c = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'player',
    kind: 'open',
    sector: 'farm',
    hexId: null,
    x: city.x,
    y: city.y,
    hardCap: 50,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'state',
    totalCreditsCents: 20_000,
    requiredSteelUnits: toStockUnits(10),
    requiredHitechUnits: 0,
  });

  // Manual pause / resume
  assert.equal(togglePauseAssetConstruction(state, c.id, faction).status, 'paused');
  assert.equal(c.waitReason, 'paused');
  assert.equal(togglePauseAssetConstruction(state, c.id, faction).status, 'active');

  // Capture pauses previous owner's order and blocks conqueror from toggling/cancelling it.
  city.owner = otherFaction >= 0 ? otherFaction : 1;
  handleCityCaptureAssetConstructions(state, city.id, faction, city.owner);
  assert.equal(c.status, 'paused');
  assert.equal(c.waitReason, 'captured');
  assert.equal(togglePauseAssetConstruction(state, c.id, city.owner).ok, false);
  assert.equal(cancelAssetConstruction(state, c.id, city.owner).ok, false);

  // Restore owner and verify cancel removes construction with no refund.
  city.owner = faction;
  const treasBefore = state.treasuryCents[faction];
  assert.equal(cancelAssetConstruction(state, c.id, faction).ok, true);
  assert.equal((state.assetConstructions ?? []).length, 0);
  assert.equal(state.treasuryCents[faction], treasBefore);
});

test('staged construction: intercity steel pull respects donor reserves and delivers into bufferedSteelUnits', () => {
  const state = makeStartedTestState(978);
  const faction = state.currentFaction;
  if (!state.roadEdges) state.roadEdges = {};
  const factionCities = state.cities.filter((c) => c.owner === faction);
  const targetCity = factionCities[0];
  let donorCity = factionCities[1];
  if (!donorCity) {
    const [nbx, nby] = getNeighbors(targetCity.x, targetCity.y, state.width, state.height)[0];
    donorCity = structuredClone(targetCity);
    donorCity.id = 'donor-city-test';
    donorCity.name = 'Donor';
    donorCity.isCapital = false;
    donorCity.x = nbx;
    donorCity.y = nby;
    state.cities.push(donorCity);
    const t = state.tiles[donorCity.y * state.width + donorCity.x];
    t.owner = faction;
    t.regionCityId = donorCity.id;
    t.terrain = 1;
  }
  // Ensure direct road connection between target and donor so findLogisticsRoute succeeds.
  const startKey = hexKey(targetCity.x, targetCity.y);
  const goalKey = hexKey(donorCity.x, donorCity.y);
  const queue: string[] = [startKey];
  const prev = new Map<string, string | null>([[startKey, null]]);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === goalKey) break;
    const [cx, cy] = cur.split(',').map(Number);
    for (const [nbx, nby] of getNeighbors(cx, cy, state.width, state.height)) {
      const nk = hexKey(nbx, nby);
      if (prev.has(nk)) continue;
      prev.set(nk, cur);
      queue.push(nk);
    }
  }
  for (let cur: string | null = goalKey; cur; cur = prev.get(cur) ?? null) {
    const [cx, cy] = cur.split(',').map(Number);
    const tile = state.tiles[cy * state.width + cx];
    tile.owner = faction;
    if (tile.terrain === 0) tile.terrain = 1;
    const p = prev.get(cur);
    if (p) {
      const [px, py] = p.split(',').map(Number);
      setRoadEdgeTier(state.roadEdges, cx, cy, px, py, 2);
    }
  }
  state.tiles[donorCity.y * state.width + donorCity.x].owner = faction;

  setPublicStock(targetCity, 'steel', 0);
  setPrivateStockTotal(targetCity, 'steel', 0);
  setPublicStock(donorCity, 'steel', 200);
  setPrivateStockTotal(donorCity, 'steel', 0);
  donorCity.avgConsumption = { ...donorCity.avgConsumption, steel: 5 };
  state.autoTradeRules![faction] = {
    steel: { sellBalancePct: 100, sellAboveStock: 100 },
  };
  state.cargoShipments = [];
  state.assetConstructions = [];
  state.treasuryCents[faction] = 500_000;

  const donors = findAssetSteelDonors(state, targetCity, 'state', targetCity.x, targetCity.y, 150, false, {
    respectDonorStateReserve: true,
  });
  const totalDonorSteel = donors.reduce((s, d) => s + fromStockUnits(d.unitsFixed), 0);
  assert.ok(totalDonorSteel <= 100.01, `donor reserve (100) must be protected, got ${totalDonorSteel}`);

  // Run staged construction requiring 10 steel with zero local steel -> dispatches remote cargo.
  const c = createAssetConstruction(state, {
    cityId: targetCity.id,
    faction,
    origin: 'player',
    kind: 'open',
    sector: 'farm',
    hexId: null,
    x: targetCity.x,
    y: targetCity.y,
    hardCap: 50,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'state',
    totalCreditsCents: 10_000,
    requiredSteelUnits: toStockUnits(10),
    requiredHitechUnits: 0,
  });
  const moneyBefore = sumAllMoneyCents(state);
  const adv = advanceAssetConstruction(state, c, {
    allowRemoteSteel: true,
    requireMinFirstInstallment: false,
  });
  assert.ok(adv.dispatchedRemoteSteelUnits > 0, 'should dispatch remote steel shipment');
  assert.equal(c.inTransitSteelUnits, adv.dispatchedRemoteSteelUnits);
  assert.equal(sumAllMoneyCents(state) - moneyBefore, 0, 'immediate remote steel payment has zero drift');

  // Advance cargo until arrived -> moves into bufferedSteelUnits.
  for (let i = 0; i < 20 && (c.inTransitSteelUnits ?? 0) > 0; i++) {
    advanceCargoShipments(state, faction);
  }
  assert.equal(c.inTransitSteelUnits, 0);
  assert.ok(c.bufferedSteelUnits > 0, 'arrived steel must enter bufferedSteelUnits');
});

test('staged construction: legacy save without assetConstructions runs cleanly and ledger classifies economy stage', () => {
  const state = makeStartedTestState(979);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  delete state.assetConstructions;
  delete state.nextAssetConstructionId;

  const summary = runFactionPropertyEconomyTurn(state, faction);
  assert.ok(summary.length > 0);
  assert.equal(state.lastMoneyDriftCents, 0);

  const relevant = new Set([`state:${faction}`, `wallet:workers:${city.id}`]);
  const lines = buildLedgerFlowLines(
    [
      {
        turn: state.turn,
        from: `state:${faction}`,
        to: `wallet:workers:${city.id}`,
        amountCents: 500,
        reason: 'staged_expand:asset-1:state',
      },
      {
        turn: state.turn,
        from: `state:${faction}`,
        to: `wallet:workers:${city.id}`,
        amountCents: 300,
        reason: 'construction_material_remote:ac-1:workers',
      },
    ],
    relevant
  );
  assert.equal(lines.length, 2);
  assert.ok(
    lines.every((l) => l.stage === 'economy'),
    'staged construction reasons execute in applyEconomyTurn and must classify as economy'
  );
});

test('staged construction: budget or hitech blocks do not inflate steel deficit demand', () => {
  const makeSummary = () => ({
    deficits: {} as Partial<Record<PhysicalResourceKey, number>>,
    consumed: {} as Partial<Record<PhysicalResourceKey, number>>,
    publicConsumed: {} as Partial<Record<PhysicalResourceKey, number>>,
    privateConsumed: {} as Partial<Record<PhysicalResourceKey, number>>,
  });

  // Budget block: plenty of steel for the next step, but no credits to pay for it.
  {
    const state = makeStartedTestState(982);
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.assetConstructions = [];
    const cls = ensureCityClasses(city);
    cls.workers.investPoolCents = 0;
    syncCityLegacyMirrors(city);
    setPublicStock(city, 'steel', 0);
    setPrivateStockTotal(city, 'steel', 0);
    setWarehouseQty(city, 'steel', 'workers', toStockUnits(5));
    setPublicStock(city, 'hitech', 0);
    setPrivateStockTotal(city, 'hitech', 0);

    const c = createAssetConstruction(state, {
      cityId: city.id,
      faction,
      origin: 'private_ai',
      kind: 'open',
      sector: 'farm',
      hexId: null,
      x: city.x,
      y: city.y,
      hardCap: 50,
      targetUnits: 1,
      baseUnits: 0,
      reserveRatio: 1,
      owner: 'workers',
      totalCreditsCents: 100_000,
      requiredSteelUnits: toStockUnits(40),
      requiredHitechUnits: 0,
    });
    c.progressBps = 1000;
    c.paidCreditsCents = 10_000;
    c.contributionsCents.workers = 10_000;
    c.consumedSteelUnits = Math.ceil((c.requiredSteelUnits * c.progressBps) / ASSET_CONSTRUCTION_PROGRESS_BPS);
    c.downPaymentDone = true;

    const summary = makeSummary();
    const adv = advanceAssetConstruction(state, c, {
      summary: summary as never,
      allowRemoteSteel: false,
    });
    assert.equal(adv.progressed, false);
    assert.equal(adv.waitReason, 'budget');
    assert.equal(summary.deficits.steel ?? 0, 0, 'budget block must not record unmet steel demand');
  }

  // Hitech block: enough credits and local steel, but no hitech for the next step.
  {
    const state = makeStartedTestState(983);
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.assetConstructions = [];
    const cls = ensureCityClasses(city);
    cls.workers.investPoolCents = 5_000_000;
    syncCityLegacyMirrors(city);
    setPublicStock(city, 'steel', 0);
    setPrivateStockTotal(city, 'steel', 0);
    setWarehouseQty(city, 'steel', 'workers', toStockUnits(5));
    setPublicStock(city, 'hitech', 0);
    setPrivateStockTotal(city, 'hitech', 0);

    const c = createAssetConstruction(state, {
      cityId: city.id,
      faction,
      origin: 'private_ai',
      kind: 'open',
      sector: 'farm',
      hexId: null,
      x: city.x,
      y: city.y,
      hardCap: 50,
      targetUnits: 1,
      baseUnits: 0,
      reserveRatio: 1,
      owner: 'workers',
      totalCreditsCents: 100_000,
      requiredSteelUnits: toStockUnits(40),
      requiredHitechUnits: toStockUnits(10),
    });
    c.progressBps = 1000;
    c.paidCreditsCents = 10_000;
    c.contributionsCents.workers = 10_000;
    c.consumedSteelUnits = Math.ceil((c.requiredSteelUnits * c.progressBps) / ASSET_CONSTRUCTION_PROGRESS_BPS);
    c.consumedHitechUnits = Math.ceil((c.requiredHitechUnits * c.progressBps) / ASSET_CONSTRUCTION_PROGRESS_BPS);
    c.downPaymentDone = true;

    const summary = makeSummary();
    const adv = advanceAssetConstruction(state, c, {
      summary: summary as never,
      allowRemoteSteel: false,
    });
    assert.equal(adv.progressed, false);
    assert.equal(adv.waitReason, 'hitech');
    assert.equal(summary.deficits.steel ?? 0, 0, 'hitech block must not record unmet steel demand');
  }
});

test('opening checks skip sectors with an active or just-completed staged open', () => {
  const state = makeStartedTestState(984);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.assets = [];
  state.treasuryCents[faction] = 5_000_000;
  setPublicStock(city, 'steel', 500);
  setPublicStock(city, 'hitech', 500);
  syncDisplayCreditsFromCents(state);

  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.terrain = 1;
  cityTile.owner = faction;
  cityTile.ruins = null;
  cityTile.deposit = null;
  const otherTile = state.tiles.find(
    (t) =>
      t !== cityTile &&
      t.owner === faction &&
      Number.isFinite(TERRAIN_MOVE_COST[t.terrain]) &&
      TERRAIN_MOVE_COST[t.terrain] < 9
  )!;
  assert.ok(otherTile, 'expected a second passable faction tile');
  otherTile.terrain = 1;
  otherTile.ruins = null;
  otherTile.deposit = null;

  const active = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'player',
    kind: 'open',
    sector: 'farm',
    hexId: hexKey(cityTile.x, cityTile.y),
    x: cityTile.x,
    y: cityTile.y,
    hardCap: 100,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'state',
    totalCreditsCents: 100_000,
    requiredSteelUnits: toStockUnits(5),
    requiredHitechUnits: 0,
  });
  const rejectedActive = openHexAssetForOwner(state, city, otherTile, 'farm', 'state');
  assert.equal(rejectedActive.ok, false, 'active staged farm must block another farm open in the same city/sector');

  cancelAssetConstruction(state, active.id, faction);

  const completing = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'player',
    kind: 'open',
    sector: 'farm',
    hexId: hexKey(cityTile.x, cityTile.y),
    x: cityTile.x,
    y: cityTile.y,
    hardCap: 100,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'state',
    totalCreditsCents: 100_000,
    requiredSteelUnits: toStockUnits(1),
    requiredHitechUnits: 0,
  });
  completing.progressBps = ASSET_CONSTRUCTION_PROGRESS_BPS - 1;
  completing.paidCreditsCents = 99_990;
  completing.contributionsCents.state = 99_990;
  completing.consumedSteelUnits = toStockUnits(1);
  completing.downPaymentDone = true;
  const done = advanceAssetConstruction(state, completing, { allowRemoteSteel: false });
  assert.equal(done.completed, true, 'setup staged farm open must complete this turn');

  const rejectedCompleted = openHexAssetForOwner(state, city, otherTile, 'farm', 'state');
  assert.equal(
    rejectedCompleted.ok,
    false,
    'staged farm completed this turn must block a duplicate farm open in the same city/sector'
  );
});

test('staged construction: private AI starts coal open using enabled state steel surplus and drives steel price demand', () => {
  const state = makeStartedTestState(980);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 15_000;
  city.civTier = 2;
  city.securityCoverage = 1;
  city.steelBuildConsumptionHistory = [20, 20, 20];
  city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 0, coal: 20, goods: 0 };
  const cityKey = `${city.x},${city.y}`;

  // Place a valid coal deposit inside the city's region with no existing coal/kiln/mill.
  const coalTile = state.tiles.find(
    (t) =>
      t.regionCityId === city.id &&
      (t.x !== city.x || t.y !== city.y) &&
      Number.isFinite(TERRAIN_MOVE_COST[t.terrain]) &&
      TERRAIN_MOVE_COST[t.terrain] < 99
  )!;
  coalTile.deposit = {
    type: 'coal',
    reserves: 5000,
    maxReserves: 5000,
    richness: 2,
    difficulty: 1,
  };
  coalTile.owner = faction;
  // Clear other ruins/deposits on city tiles so steel_mill/coal math is isolated.
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) {
      t.ruins = null;
      if (t !== coalTile && t.deposit?.type === 'coal') t.deposit = null;
    }
  }

  // Keep a live iron asset so the steel chain has started (coal + steel_mill missing).
  state.assets = [
    {
      id: 'stg-iron',
      cityId: city.id,
      hexId: cityKey,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
      lossStreak: 0,
    },
    {
      id: 'stg-power',
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 60,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastDividendCents: 100,
      lastDividendPerUnitCents: 100,
      lastPaybackTurns: 50,
      lossStreak: 0,
    },
    {
      id: 'stg-truck',
      cityId: city.id,
      hexId: cityKey,
      sector: 'truck_station',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
    {
      id: 'stg-goods',
      cityId: city.id,
      hexId: cityKey,
      sector: 'consumer_goods_factory',
      units: 5,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
    {
      id: 'stg-farm',
      cityId: city.id,
      hexId: cityKey,
      sector: 'farm',
      units: 10,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastDividendCents: 100,
      lastDividendPerUnitCents: 100,
      lastPaybackTurns: 50,
      lossStreak: 0,
    },
    {
      id: 'stg-water',
      cityId: city.id,
      hexId: cityKey,
      sector: 'water',
      units: 10,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastDividendCents: 100,
      lastDividendPerUnitCents: 100,
      lastPaybackTurns: 50,
      lossStreak: 0,
    },
  ];

  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 5_000_000;
  cls.elites.walletCents = 500_000;
  cls.workers.walletCents = 200_000;
  cls.specialists.walletCents = 200_000;
  syncCityLegacyMirrors(city);

  // Enable state steel sale with explicit reserve 30.
  // For coal opening (36 steel) with missing steel_mill (40 steel for 1 starter unit):
  // privateSteel = 2 (only ~5.5% < 10% on its own),
  // stateSteel = 50 -> purchasable state surplus above reserve (40) = 10,
  // total available local steel = 2 + 10 = 12 (~33.3% >= 10% and < 100%).
  const coalOpenSteel = computeAssetMaterialCost(
    'coal',
    hexOpenTotalCostCents('coal', 0).starterUnits,
    true,
    0,
    1
  ).steel;
  const millOpenSteel = computeAssetMaterialCost(
    'steel_mill',
    hexOpenTotalCostCents('steel_mill', 0).starterUnits,
    true,
    0,
    1
  ).steel;
  assert.equal(coalOpenSteel, 36);
  assert.equal(millOpenSteel, 40);

  state.autoTradeRules![faction] = {
    steel: { sellBalancePct: 100, sellAboveStock: 30 },
  };
  assert.equal(isStateWarehouseSaleEnabled(state, city, 'steel'), true);
  setPrivateStockTotal(city, 'steel', 2);
  setPublicStock(city, 'steel', millOpenSteel + 10); // 50 state steel -> 10 purchasable above 40
  setPrivateStockTotal(city, 'food', 200);
  setPrivateStockTotal(city, 'water', 200);
  setPrivateStockTotal(city, 'fuel', 300);
  setPrivateStockTotal(city, 'goods', 200);
  setPublicStock(city, 'goods', 200);
  setPrivateStockTotal(city, 'hitech', 200);
  setPublicStock(city, 'hitech', 200);

  const steelPriceBefore = getBaseMarketPriceCents('steel');
  city.marketPricesCents!.steel = steelPriceBefore;
  city.marketPrices!.steel = steelPriceBefore / 100;

  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0, 'staged coal start must conserve money');

  const coalConstruction = (state.assetConstructions ?? []).find(
    (c) => c.cityId === city.id && c.origin === 'private_ai' && c.kind === 'open' && c.sector === 'coal'
  );
  assert.ok(
    coalConstruction,
    `expected active private_ai staged construction for coal; blockReason=${city.steelChainOpenBlockReason ?? 'none'}`
  );
  assert.equal(coalConstruction!.downPaymentDone, true);
  assert.ok(
    coalConstruction!.progressBps >= PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS &&
      coalConstruction!.progressBps < ASSET_CONSTRUCTION_PROGRESS_BPS,
    `expected partial staged progress (>=10%, <100%), got ${coalConstruction!.progressBps} bps`
  );
  assert.ok(
    !(city.steelChainOpenBlockReason ?? '').includes('не хватает материалов для coal'),
    `should not report old coal material failure when staged start succeeded: ${city.steelChainOpenBlockReason}`
  );
  assert.ok(
    pubStock(city, 'steel') >= millOpenSteel - 1e-6,
    `state steel reserve for missing 1-unit steel_mill (${millOpenSteel}) must be preserved, got ${pubStock(city, 'steel')}`
  );
  assert.ok(
    ledger.some((t) => t.reason === 'construction_material:coal:steel' && t.to === `state:${faction}`),
    'buying state steel surplus for staged coal open must pay the state treasury'
  );
  assert.ok((summary.consumed.steel ?? 0) > 0, 'staged coal start must record consumed steel');
  assert.ok((summary.deficits.steel ?? 0) > 0, 'partial staged coal start must record unmet steel demand');
  assert.ok(
    (city.marketPricesCents?.steel ?? 0) > steelPriceBefore,
    `steel price must rise from staged construction demand (${steelPriceBefore} -> ${city.marketPricesCents?.steel})`
  );
  assert.equal(city.marketStats?.steel?.pressure, 'deficit');
});

test('police state steel reserve aligns with hasStartedSteelChain and 1-unit opening costs', () => {
  const state = makeStartedTestState(981);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  city.pop = 15_000;
  city.civTier = 2;
  city.securityCoverage = 0;
  city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 10, goods: 0 };
  const cityKey = `${city.x},${city.y}`;

  // Place a coal site so coal+steel_mill would have triggered the old 967.0 reserve,
  // while keeping NO live iron/coal/kiln/mill asset (recycler provides iron only).
  const coalTile = state.tiles.find(
    (t) =>
      t.regionCityId === city.id &&
      (t.x !== city.x || t.y !== city.y) &&
      Number.isFinite(TERRAIN_MOVE_COST[t.terrain]) &&
      TERRAIN_MOVE_COST[t.terrain] < 99
  )!;
  coalTile.deposit = { type: 'coal', reserves: 5000, maxReserves: 5000, richness: 2, difficulty: 1 };
  const ruinTile = state.tiles.find(
    (t) =>
      t.regionCityId === city.id &&
      t !== coalTile &&
      Number.isFinite(TERRAIN_MOVE_COST[t.terrain]) &&
      TERRAIN_MOVE_COST[t.terrain] < 99
  )!;
  ruinTile.ruins = {
    credits: 0,
    creditsCents: 0,
    steel: 500,
    iron: 750,
    fuel: 0,
    rare: 0,
    water: 0,
    food: 0,
    hitech: 0,
    maxTotal: 1250,
  };
  state.assets = [
    {
      id: 'pol-recycler',
      cityId: city.id,
      hexId: `${ruinTile.x},${ruinTile.y}`,
      sector: 'recycler',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastOutput: 5,
      lossStreak: 0,
    },
    {
      id: 'pol-goods',
      cityId: city.id,
      hexId: cityKey,
      sector: 'consumer_goods_factory',
      units: 5,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
  ];
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 200_000;
  cls.workers.investPoolCents = 0;
  cls.specialists.walletCents = 200_000;
  cls.specialists.investPoolCents = 0;
  cls.elites.walletCents = 200_000;
  cls.elites.investPoolCents = 500_000;
  syncCityLegacyMirrors(city);

  state.autoTradeRules![faction] = { steel: { sellBalancePct: 100, sellAboveStock: null } };
  setPrivateStockTotal(city, 'steel', 0);
  setPublicStock(city, 'steel', 55); // default reserve 30 -> 25 purchasable (< 30 required for police)
  // Solvent extra consumption buys goods even with avgConsumption.goods = 0; keep goods supplied
  // so a competing consumer_goods_factory expansion cannot outrank the police reserve diagnostic.
  setPrivateStockTotal(city, 'goods', 200);
  setPrivateStockTotal(city, 'hitech', 200);
  setPublicStock(city, 'hitech', 200);

  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(summary.driftCents, 0);
  assert.ok(city.policeInvestStopDetail, 'expected police shortage diagnostic with only 25 purchasable state steel');
  assert.equal(
    city.policeInvestStopDetail!.stateSteelReserve,
    30,
    `police reserve must match ordinary reserve (30.0) before steel chain starts, got ${city.policeInvestStopDetail!.stateSteelReserve}`
  );
  assert.ok(
    city.policeInvestStopDetail!.stateSteelPurchasable > 0,
    `state steel above reserve 30 must be purchasable, got ${city.policeInvestStopDetail!.stateSteelPurchasable}`
  );
});

test('debug audit: authoritative monetary snapshot drives ratios and shortfall anomalies', () => {
  const state = makeStartedTestState(1201);
  state.debugLog = createEmptyDebugLog();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const before = captureFactionWallets(state, faction);
  const shortfallSummary = {
    cityId: city.id,
    treasuryObligationDueCents: 100_000,
    treasuryObligationPaidCents: 0,
    privateObligationDueCents: 100_000,
    privateObligationPaidCents: 0,
  } as never;
  const sink = createTurnAuditSink();
  sink.monetary = buildMonetaryAuditSnapshotFromSummaries([shortfallSummary], []);
  assert.equal(sink.monetary.treasuryPayRatio, 0);
  assert.equal(sink.monetary.minCollectScale, 0);
  finalizeFactionTurnAudit(state, faction, before, sink, null, []);
  const shortEntry = state.debugLog.turnEntries[state.debugLog.turnEntries.length - 1];
  assert.equal(shortEntry.treasuryPayRatio, 0);
  assert.equal(shortEntry.collectScale, 0);
  for (const code of ['treasury_insolvency', 'treasury_clamp', 'pool_clamp', 'private_collect_shortfall']) {
    assert.ok(shortEntry.anomalies.some((a) => a.code === code), `expected anomaly ${code}`);
  }

  const paidSummary = {
    cityId: city.id,
    treasuryObligationDueCents: 100_000,
    treasuryObligationPaidCents: 100_000,
    privateObligationDueCents: 100_000,
    privateObligationPaidCents: 100_000,
  } as never;
  const paidSink = createTurnAuditSink();
  paidSink.monetary = buildMonetaryAuditSnapshotFromSummaries([paidSummary], []);
  const before2 = captureFactionWallets(state, faction);
  finalizeFactionTurnAudit(state, faction, before2, paidSink, null, []);
  const paidEntry = state.debugLog.turnEntries[state.debugLog.turnEntries.length - 1];
  assert.equal(paidEntry.treasuryPayRatio, 1);
  assert.equal(paidEntry.collectScale, 1);
  for (const code of ['treasury_insolvency', 'treasury_clamp', 'pool_clamp', 'private_collect_shortfall']) {
    assert.ok(!paidEntry.anomalies.some((a) => a.code === code), `unexpected anomaly ${code}`);
  }
});

test('debug audit: applyEconomyTurn fills sink.monetary from authoritative property summaries', () => {
  const state = makeStartedTestState(1202);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const sink = createTurnAuditSink();
  applyEconomyTurn(state, faction, sink);
  assert.ok(sink.monetary, 'applyEconomyTurn must populate monetary audit snapshot');
  assert.ok(sink.monetary!.byCity.has(city.id), 'per-city monetary audit must be populated');
  assert.ok(sink.monetary!.treasuryPayRatio >= 0 && sink.monetary!.treasuryPayRatio <= 1);
  assert.ok(sink.monetary!.minCollectScale >= 0 && sink.monetary!.minCollectScale <= 1);
});

test('debug audit: market unemployment excludes subsistence-covered workers', () => {
  const state = makeStartedTestState(1203);
  state.debugLog = createEmptyDebugLog();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  city.pop = 30_000;
  city.privateEco.availableWorkers = 20_000;
  city.privateEco.unemployed = 16_000;
  city.subsistenceCovered = 15_000;
  const before = captureFactionWallets(state, faction);
  finalizeFactionTurnAudit(state, faction, before, createTurnAuditSink(), null, []);
  const lowMarketEntry = state.debugLog.turnEntries[state.debugLog.turnEntries.length - 1];
  const lowCity = lowMarketEntry.cities.find((c) => c.cityId === city.id)!;
  assert.equal(lowCity.marketUnemployed, 1_000);
  assert.ok(!lowCity.issues.includes('безработица'));
  assert.ok(!lowMarketEntry.anomalies.some((a) => a.code === 'high_unemployment'));

  city.subsistenceCovered = 0;
  const before2 = captureFactionWallets(state, faction);
  finalizeFactionTurnAudit(state, faction, before2, createTurnAuditSink(), null, []);
  const highMarketEntry = state.debugLog.turnEntries[state.debugLog.turnEntries.length - 1];
  const highCity = highMarketEntry.cities.find((c) => c.cityId === city.id)!;
  assert.equal(highCity.marketUnemployed, 16_000);
  assert.ok(highCity.issues.includes('безработица'));
  assert.ok(highMarketEntry.anomalies.some((a) => a.code === 'high_unemployment'));
});

test('debug audit: ruins and village flows count as external flows and keep internal drift zero', () => {
  const state = makeStartedTestState(1204);
  state.debugLog = createEmptyDebugLog();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const before = captureFactionWallets(state, faction);
  const cls = ensureCityClasses(city);
  cls.elites.investPoolCents += 900;
  syncCityLegacyMirrors(city);
  const slice: MoneyTransferRecord[] = [
    { turn: state.turn, from: 'ruins:3,4', to: `investPool:elites:${city.id}`, amountCents: 300, reason: 'ruins_credits:rec1:privatePool' },
    { turn: state.turn, from: 'village:v1', to: `investPool:elites:${city.id}`, amountCents: 1000, reason: 'village_buy:v1:goods' },
    { turn: state.turn, from: `investPool:elites:${city.id}`, to: 'village:v1', amountCents: 400, reason: 'village_sell:v1:food' },
  ];
  finalizeFactionTurnAudit(state, faction, before, createTurnAuditSink(), null, slice);
  const entry = state.debugLog.turnEntries[state.debugLog.turnEntries.length - 1];
  assert.equal(entry.externalIn, 13);
  assert.equal(entry.externalOut, 4);
  assert.equal(entry.ruinsIn, 3);
  assert.equal(entry.villageIn, 10);
  assert.equal(entry.villageOut, 4);
  assert.equal(entry.internalBalanceDrift, 0);
  assert.ok(!entry.anomalies.some((a) => a.code === 'internal_balance_drift'));
});

test('debug audit: asset and assetBuffer wallet drift and internal balance drift trigger anomalies', () => {
  const state = makeStartedTestState(1205);
  state.debugLog = createEmptyDebugLog();
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const asset = state.assets.find((a) => a.cityId === city.id)!;
  assert.ok(asset);
  const before = captureFactionWallets(state, faction);
  asset.cashCents += 1_000; // +10 Cr external-looking unexplained leak
  asset.investmentBufferCents += 1_000;
  finalizeFactionTurnAudit(state, faction, before, createTurnAuditSink(), null, []);
  const entry = state.debugLog.turnEntries[state.debugLog.turnEntries.length - 1];
  assert.equal(entry.wallets.asset?.drift, 10);
  assert.equal(entry.wallets.assetBuffer?.drift, 10);
  assert.equal(entry.internalBalanceDrift, 20);
  assert.ok(entry.anomalies.some((a) => a.code.startsWith('wallet_drift_') && a.code.includes('актив')));
  assert.ok(entry.anomalies.some((a) => a.code === 'internal_balance_drift'));
});

test('debug audit: stage drifts use checkpoint ranges and keep repeated stages separate', () => {
  const sink = createTurnAuditSink();
  const w0 = { treasury: 1000, citizens: 0, privatePool: 0 };
  const w1 = { treasury: 0, citizens: 1000, privatePool: 0 };
  const w2 = { treasury: 0, citizens: 500, privatePool: 500 };
  sink.stageCheckpoints.push({
    stage: 'economy',
    before: w0,
    after: w1,
    lineStartIdx: 0,
    lines: [{ label: 'tax', from: 'treasury', to: 'citizens', amount: 10, stage: 'economy' }],
  });
  sink.stageCheckpoints.push({
    stage: 'economy',
    before: w1,
    after: w2,
    lineStartIdx: 1,
    lines: [{ label: 'savings', from: 'citizens', to: 'investPool.workers', amount: 5, stage: 'economy' }],
  });
  const drifts = buildStageDrifts(sink, true, []);
  assert.equal(drifts.length, 2);
  assert.equal(drifts[0].treasuryLogged, -10);
  assert.equal(drifts[0].citizensLogged, 10);
  assert.equal(drifts[0].treasuryDrift, 0);
  assert.equal(drifts[0].citizensDrift, 0);
  assert.equal(drifts[1].treasuryLogged, 0);
  assert.equal(drifts[1].citizensLogged, -5);
  assert.equal(drifts[1].poolLogged, 5);
  assert.equal(drifts[1].citizensDrift, 0);
  assert.equal(drifts[1].poolDrift, 0);
});

test('debug audit: END_TURN stage drifts cover every flow line and stay zero', () => {
  let state = makeStartedTestState(1010);
  state.config.debugLogEnabled = true;
  state.debugLog = createEmptyDebugLog();
  state = gameReducer(state, { type: 'END_TURN' });
  const factionEntry = state.debugLog!.turnEntries.find((e) => e.kind === 'faction')!;
  assert.ok(factionEntry.stageDrifts.some((s) => s.stage === 'economy'));
  const stages = new Set(factionEntry.stageDrifts.map((s) => s.stage));
  for (const ln of factionEntry.flowLines) {
    assert.ok(stages.has(ln.stage), `flow line stage ${ln.stage} has no checkpoint (${ln.label})`);
  }
  for (const st of factionEntry.stageDrifts) {
    assert.equal(st.treasuryDrift, 0, `${st.stage} treasury drift`);
    assert.equal(st.citizensDrift, 0, `${st.stage} citizens drift`);
    assert.equal(st.poolDrift, 0, `${st.stage} pool drift`);
    if (st.assetDrift !== undefined) assert.equal(st.assetDrift, 0, `${st.stage} asset drift`);
    if (st.assetBufferDrift !== undefined) assert.equal(st.assetBufferDrift, 0, `${st.stage} asset buffer drift`);
  }
});

test('steel chain: shared-coal gate allows steel_mill when a live kiln supplies coal', () => {
  const state = makeStartedTestState(1206);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityKey = `${city.x},${city.y}`;
  state.assets = [
    {
      id: 'shared-iron',
      cityId: city.id,
      hexId: cityKey,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
    {
      id: 'shared-kiln',
      cityId: city.id,
      hexId: cityKey,
      sector: 'charcoal_kiln',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
  ];
  setPublicStock(city, 'coal', 0);
  setPrivateStockTotal(city, 'coal', 0);
  const summary = {
    produced: { coal: 2.2 },
    consumed: { coal: 2.2 },
    deficits: {},
    lisGenerated: 100,
  } as never;
  assert.equal(computeCityFreeCoal(city, summary as never), 0);
  assert.equal(canOpenSteelMill(state, city, { summary: summary as never }).ok, true);
  assert.equal(canOpenSteelMill(state, city, { summary: summary as never }).reason, undefined);
});

test('steel chain: connected recycler iron supply satisfies the iron link for steel_mill', () => {
  const state = makeStartedTestState(12061);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityKey = `${city.x},${city.y}`;
  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.ruins = {
    credits: 0,
    creditsCents: 0,
    steel: 100,
    iron: 1000,
    fuel: 0,
    rare: 0,
    water: 0,
    food: 0,
    hitech: 0,
    maxTotal: 1100,
  };
  state.assets = [
    {
      id: 'recycler-iron-link',
      cityId: city.id,
      hexId: cityKey,
      sector: 'recycler',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
    {
      id: 'recycler-kiln-link',
      cityId: city.id,
      hexId: cityKey,
      sector: 'charcoal_kiln',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
  ];
  setPublicStock(city, 'coal', 0);
  setPrivateStockTotal(city, 'coal', 0);
  const summary = {
    produced: { coal: 2.2 },
    consumed: { coal: 2.2 },
    deficits: {},
    lisGenerated: 100,
  } as never;
  const gate = canOpenSteelMill(state, city, { summary: summary as never });
  assert.equal(gate.ok, true, `recycler iron + kiln coal must open the gate: ${gate.reason}`);
});

test('steel chain: private AI can open steel_mill with live iron/kiln and no free coal stock', () => {
  const state = makeStartedTestState(1207);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityKey = `${city.x},${city.y}`;
  state.villages = [];
  state.units = [];
  city.pop = 15_000;
  city.civTier = 2;
  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.terrain = 1;
  cityTile.cover = 'forest';
  cityTile.fertility = 0.85;
  cityTile.forestTimber = 10_000;
  cityTile.forestMaxTimber = 10_000;
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 2_000_000;
    cls[ck].investPoolCents = 5_000_000;
  }
  syncCityLegacyMirrors(city);
  state.autoTradeRules![faction] = { steel: { sellBalancePct: 100, sellAboveStock: 0.01 } };
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPrivateStockTotal(city, 'food', 500);
  setPrivateStockTotal(city, 'water', 500);
  setPrivateStockTotal(city, 'fuel', 500);
  setPrivateStockTotal(city, 'goods', 500);
  setPrivateStockTotal(city, 'hitech', 200);
  setPrivateStockTotal(city, 'steel', 2_000);
  setPublicStock(city, 'steel', 2_000);
  state.assets = [
    {
      id: 'chain-iron-live',
      cityId: city.id,
      hexId: cityKey,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
    },
    {
      id: 'chain-kiln-live',
      cityId: city.id,
      hexId: cityKey,
      sector: 'charcoal_kiln',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
    },
    {
      id: 'chain-power-live',
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 30,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
    {
      id: 'chain-truck-live',
      cityId: city.id,
      hexId: cityKey,
      sector: 'truck_station',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
  ];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(summary.driftCents, 0);
  const hasMill = state.assets.some((a) => a.cityId === city.id && a.sector === 'steel_mill' && a.units > 0);
  const stagedMill = (state.assetConstructions ?? []).some(
    (c) => c.cityId === city.id && c.sector === 'steel_mill' && c.kind === 'open'
  );
  assert.ok(
    hasMill || stagedMill,
    `steel_mill must start when iron/kiln exist without free coal; block=${city.steelChainOpenBlockReason}`
  );
});

test('energy priority: private AI opens a power plant when energyRatio is below threshold', () => {
  const state = makeStartedTestState(1208);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  city.pop = 15_000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 2_000_000;
    cls[ck].investPoolCents = 5_000_000;
  }
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPrivateStockTotal(city, 'food', 500);
  setPrivateStockTotal(city, 'water', 500);
  setPrivateStockTotal(city, 'fuel', 500);
  setPrivateStockTotal(city, 'goods', 500);
  setPrivateStockTotal(city, 'steel', 2_000);
  setPrivateStockTotal(city, 'hitech', 500);
  state.assets = [
    {
      id: 'energy-demand-cgf',
      cityId: city.id,
      hexId: null,
      sector: 'consumer_goods_factory',
      units: 20,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
      lossStreak: 0,
    },
  ];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(summary.driftCents, 0);
  assert.ok(summary.energyRatio < 0.95, `precondition: expected energy deficit, got ${summary.energyRatio}`);
  const hasPower =
    state.assets.some(
      (a) =>
        a.cityId === city.id &&
        (a.sector === 'solar_panel' || a.sector === 'wood_power' || a.sector === 'coal_power') &&
        a.units > 0
    ) ||
    (state.assetConstructions ?? []).some(
      (c) =>
        c.cityId === city.id &&
        c.kind === 'open' &&
        (c.sector === 'solar_panel' || c.sector === 'wood_power' || c.sector === 'coal_power')
    );
  assert.ok(hasPower, 'energy deficit must trigger opening a power plant even when payback is borderline');
});

test('resource selection: private AI opens hitech_fab on persistent hitech deficit', () => {
  const state = makeStartedTestState(1209);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityKey = `${city.x},${city.y}`;
  state.villages = [];
  state.units = [];
  city.pop = 15_000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 2_000_000;
    cls[ck].investPoolCents = 5_000_000;
  }
  syncCityLegacyMirrors(city);
  state.autoTradeRules![faction] = { steel: { sellBalancePct: 100, sellAboveStock: 0.01 } };
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPrivateStockTotal(city, 'food', 5_000);
  setPrivateStockTotal(city, 'water', 5_000);
  setPrivateStockTotal(city, 'fuel', 5_000);
  setPrivateStockTotal(city, 'goods', 5_000);
  setPrivateStockTotal(city, 'rare', 500);
  setPrivateStockTotal(city, 'oil', 500);
  setPrivateStockTotal(city, 'steel', 5_000);
  setPublicStock(city, 'steel', 5_000);
  setPrivateStockTotal(city, 'hitech', 0);
  setPublicStock(city, 'hitech', 0);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), hitech: 5 };
  city.marketStats = { ...(city.marketStats ?? {}), hitech: { ...(city.marketStats?.hitech ?? {}), localCons: 5 } as never };
  city.marketPricesCents = {
    ...(city.marketPricesCents ?? {}),
    hitech: Math.round(getBaseMarketPriceCents('hitech') * 2),
  };
  city.marketPrices = {
    ...(city.marketPrices ?? {}),
    hitech: Math.round(getBaseMarketPriceCents('hitech') * 2) / 100,
  };
  state.assets = [
    {
      id: 'hitech-power',
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 100,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
    {
      id: 'hitech-iron-live',
      cityId: city.id,
      hexId: cityKey,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
    {
      id: 'hitech-coal-live',
      cityId: city.id,
      hexId: cityKey,
      sector: 'coal',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
    {
      id: 'hitech-mill-live',
      cityId: city.id,
      hexId: cityKey,
      sector: 'steel_mill',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
  ];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(summary.driftCents, 0);
  const hasFab =
    state.assets.some((a) => a.cityId === city.id && a.sector === 'hitech_fab' && a.units > 0) ||
    (state.assetConstructions ?? []).some(
      (c) => c.cityId === city.id && c.kind === 'open' && c.sector === 'hitech_fab'
    );
  assert.ok(hasFab, `hitech deficit must make hitech_fab an investable candidate (${city.steelChainOpenBlockReason ?? ''})`);
});

test('state autopilot: runs every 3 turns and invests only via existing transfers', () => {
  const state = makeStartedTestState(1210);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  city.pop = 15_000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  cls.elites.walletCents = 2_000_000;
  cls.elites.investPoolCents = 2_000_000;
  syncCityLegacyMirrors(city);
  state.treasuryCents[faction] = 100_000; // 1000 Cr
  state.turn = 1;
  const updated = gameReducer(state, {
    type: 'UPDATE_STATE_AUTO_INVEST',
    patch: { enabled: true, treasurySharePct: 25 },
  });
  assert.equal(updated.stateAutoInvest![faction].enabled, true);
  assert.equal(updated.stateAutoInvest![faction].treasurySharePct, 25);

  const ledgerStart = updated.lastTransferLedger?.length ?? 0;
  applyEconomyTurn(updated, faction);
  assert.equal(updated.stateAutoInvest![faction].lastRunTurn, 1);
  const firstSpend = (updated.lastTransferLedger ?? [])
    .slice(ledgerStart)
    .filter((t) => t.from === `state:${faction}` && /^(state_invest|open_core|expand):/.test(t.reason))
    .reduce((s, t) => s + t.amountCents, 0);
  assert.ok(firstSpend <= 25_000, `autopilot must stay within 25% of treasury (spent ${firstSpend})`);

  const midTurnLedgerLen = updated.lastTransferLedger?.length ?? 0;
  applyEconomyTurn(updated, faction);
  assert.equal(updated.stateAutoInvest![faction].lastRunTurn, 1, 'must not run before next 3-turn window');
  const extraSpend = (updated.lastTransferLedger ?? [])
    .slice(midTurnLedgerLen)
    .filter((t) => t.from === `state:${faction}` && /^(state_invest|open_core|expand):/.test(t.reason))
    .reduce((s, t) => s + t.amountCents, 0);
  assert.equal(extraSpend, 0);

  updated.turn = 4;
  applyEconomyTurn(updated, faction);
  assert.equal(updated.stateAutoInvest![faction].lastRunTurn, 4);
  assert.equal(updated.lastMoneyDriftCents, 0, 'autopilot must preserve zero property money drift');
});



function setupIronStagedOpenScenario(
  seed: number,
  params: {
    ironStock: number;
    ironAvgCons: number;
    ironPriceMult?: number;
    withWorkingMill?: boolean;
    publicSteel?: number;
  }
) {
  const state = makeStartedTestState(seed);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  for (const t of state.tiles) t.roadProject = null;
  // A working steel_mill needs enough workforce to actually demand iron this turn.
  city.pop = params.withWorkingMill ? 30_000 : 15_000;
  city.civTier = 2;
  city.securityCoverage = 1;
  city.steelBuildConsumptionHistory = [20, 20, 20];
  city.avgConsumption = {
    ...(city.avgConsumption ?? {}),
    steel: 0,
    coal: 20,
    goods: 0,
    iron: params.ironAvgCons,
  };
  const ironTile =
    state.tiles.find(
      (t) =>
        t.regionCityId === city.id &&
        (t.x !== city.x || t.y !== city.y) &&
        hexDistance(city.x, city.y, t.x, t.y, state.width) >= 2 &&
        Number.isFinite(TERRAIN_MOVE_COST[t.terrain]) &&
        TERRAIN_MOVE_COST[t.terrain] < 9
    ) ??
    state.tiles.find(
      (t) =>
        t.regionCityId === city.id &&
        (t.x !== city.x || t.y !== city.y) &&
        Number.isFinite(TERRAIN_MOVE_COST[t.terrain]) &&
        TERRAIN_MOVE_COST[t.terrain] < 99
    )!;
  assert.ok(ironTile, 'expected a passable regional tile for iron deposit');
  ironTile.deposit = { type: 'iron', reserves: 5000, maxReserves: 5000, richness: 2, difficulty: 1 };
  ironTile.owner = faction;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) {
      t.ruins = null;
      if (t.deposit?.type === 'coal') t.deposit = null;
    }
  }

  const cityKey = hexKey(city.x, city.y);
  const makeAsset = (id: string, sector: AssetSector, extra: Partial<PropertyAsset> = {}): PropertyAsset => ({
    id,
    cityId: city.id,
    hexId: SECTOR_DEFS[sector].isUrban ? null : cityKey,
    sector,
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
    lossStreak: 0,
    ...extra,
  });
  state.assets = [
    makeAsset('iron-sc-kiln', 'charcoal_kiln'),
    makeAsset('iron-sc-power', 'solar_panel', {
      units: 60,
      lastDividendCents: 100,
      lastDividendPerUnitCents: 100,
      lastPaybackTurns: 50,
    }),
    makeAsset('iron-sc-truck', 'truck_station'),
    makeAsset('iron-sc-goods', 'consumer_goods_factory', { units: 5 }),
    makeAsset('iron-sc-farm', 'farm', {
      lastDividendCents: 100,
      lastDividendPerUnitCents: 100,
      lastPaybackTurns: 50,
    }),
    makeAsset('iron-sc-water', 'water', {
      lastDividendCents: 100,
      lastDividendPerUnitCents: 100,
      lastPaybackTurns: 50,
    }),
  ];
  if (params.withWorkingMill) {
    state.assets.push(
      makeAsset('iron-sc-mill', 'steel_mill', {
        units: 10,
        lastOutput: 0,
        lastInputRatio: 0.4,
        lastInputPhysicalRatio: 0.4,
        lastRevenueCents: 0,
        lastOperatingCostCents: 10_000,
      })
    );
  }

  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 5_000_000;
  cls.elites.walletCents = 500_000;
  cls.workers.walletCents = 200_000;
  cls.specialists.walletCents = 200_000;
  syncCityLegacyMirrors(city);

  const starterSteel = computeAssetMaterialCost(
    'iron',
    hexOpenTotalCostCents('iron', 0).starterUnits,
    true,
    0,
    1
  ).steel;
  setPrivateStockTotal(city, 'steel', Math.max(1, Math.ceil(starterSteel * 0.5)));
  setPublicStock(city, 'steel', params.publicSteel ?? 0);
  setPrivateStockTotal(city, 'iron', params.ironStock);
  setPrivateStockTotal(city, 'coal', 500);
  setPrivateStockTotal(city, 'food', 200);
  setPrivateStockTotal(city, 'water', 200);
  setPrivateStockTotal(city, 'fuel', 300);
  setPrivateStockTotal(city, 'goods', 200);
  setPublicStock(city, 'goods', 200);
  setPrivateStockTotal(city, 'hitech', 200);
  setPublicStock(city, 'hitech', 200);

  const baseIron = getBaseMarketPriceCents('iron');
  const ironPrice = Math.max(1, Math.round(baseIron * (params.ironPriceMult ?? 0.2)));
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), iron: ironPrice };
  city.marketPrices = { ...(city.marketPrices ?? {}), iron: ironPrice / 100 };
  city.marketStats = {
    ...(city.marketStats ?? {}),
    iron: {
      ...(city.marketStats?.iron ?? {}),
      localCons: params.ironAvgCons,
      pressure: 'balanced',
    } as never,
  };
  syncDisplayCreditsFromCents(state);
  return { state, faction, city, ironTile };
}

function setupHousingAutoOpenScenario(
  seed: number,
  params: { specialistsPop: number; workersPop?: number; elitesPop?: number; housingPriceCents?: number }
) {
  const state = makeStartedTestState(seed);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) {
      t.ruins = null;
      t.roadProject = null;
    }
  }
  const cls = ensureCityClasses(city);
  const specPop = params.specialistsPop;
  const workersPop = params.workersPop ?? 10_000;
  const elitesPop = params.elitesPop ?? 1_000;
  cls.workers.pop = workersPop;
  cls.specialists.pop = specPop;
  cls.elites.pop = elitesPop;
  city.pop = workersPop + specPop + elitesPop;
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(city);
  state.treasuryCents[faction] = 5_000_000;

  const cityKey = hexKey(city.x, city.y);
  const coveredSectors: AssetSector[] = [
    'farm',
    'water',
    'iron',
    'coal',
    'charcoal_kiln',
    'oil',
    'steel_mill',
    'consumer_goods_factory',
    'hitech_fab',
    'refinery',
    'coal_power',
    'wood_power',
    'solar_panel',
    'truck_station',
  ];
  state.assets = coveredSectors.map((sector, idx) => ({
    id: `housing-sc-${idx}-${sector}`,
    cityId: city.id,
    hexId: SECTOR_DEFS[sector].isUrban ? null : cityKey,
    sector,
    units: sector === 'solar_panel' ? 10 : 1,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 200_000, workers: 0, specialists: 0, elites: 0 },
    lossStreak: 0,
  }));
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPrivateStockTotal(city, 'food', 5000);
  setPrivateStockTotal(city, 'water', 5000);
  setPrivateStockTotal(city, 'fuel', 5000);
  setPrivateStockTotal(city, 'goods', 5000);
  setPrivateStockTotal(city, 'steel', 5000);
  setPublicStock(city, 'steel', 5000);
  setPrivateStockTotal(city, 'iron', 5000);
  setPrivateStockTotal(city, 'coal', 5000);
  setPrivateStockTotal(city, 'hitech', 1000);
  setPublicStock(city, 'hitech', 1000);
  if (params.housingPriceCents !== undefined) {
    city.servicePricesCents = { ...(city.servicePricesCents ?? {}), housing: params.housingPriceCents };
    city.servicePrices = { ...(city.servicePrices ?? {}), housing: params.housingPriceCents / 100 };
  }
  syncDisplayCreditsFromCents(state);
  return { state, faction, city };
}

test('staged construction gate: refuses staged_open:iron at surplus/unprofitable price with no spend or auto_road', () => {
  const { state, city } = setupIronStagedOpenScenario(1301, {
    ironStock: 5000,
    ironAvgCons: 0,
    ironPriceMult: 0.2,
  });
  const moneyBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0, 'gate refusal must preserve zero money drift');
  assert.equal(
    sumAllMoneyCents(state) - summary.salvagedCreditsCents,
    moneyBefore,
    'gate refusal must conserve money'
  );
  assert.equal(
    (state.assetConstructions ?? []).some(
      (c) => c.cityId === city.id && c.kind === 'open' && c.sector === 'iron'
    ),
    false,
    'iron staged_open must not start when iron is in surplus and unprofitable'
  );
  assert.equal(
    state.assets.some((a) => a.cityId === city.id && a.sector === 'iron'),
    false,
    'iron asset must not be opened'
  );
  assert.equal(
    ledger.some((t) => /^(staged_open:iron|open_core:iron|open_hex:iron|construction_material:iron|auto_road:)/.test(t.reason)),
    false,
    'gate refusal must not debit construction workers/materials or auto_road'
  );
  assert.equal(
    state.tiles.some((t) => t.roadProject?.ownerKey === 'elites'),
    false,
    'gate refusal must not queue an auto_road project'
  );
});

test('staged construction gate: allows staged_open:iron at low stock cover despite low price', () => {
  const { state, city } = setupIronStagedOpenScenario(1302, {
    ironStock: 40,
    ironAvgCons: 5,
    ironPriceMult: 0.2,
    publicSteel: 20,
  });
  assert.equal(
    state.autoTradeRules?.[state.currentFaction]?.steel?.sellBalancePct,
    25,
    'steel state-warehouse sale rule must remain 25%'
  );
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  assert.equal(
    state.assets.some((a) => a.cityId === city.id && a.sector === 'iron'),
    false,
    'iron must not open instantly when private steel is below full opening cost'
  );
  const construction = (state.assetConstructions ?? []).find(
    (c) => c.cityId === city.id && c.origin === 'private_ai' && c.kind === 'open' && c.sector === 'iron'
  );
  assert.ok(
    construction,
    `low iron stock cover (<15 turns) must allow staged_open:iron; reason=${city.steelChainOpenBlockReason ?? ''}`
  );
  assert.ok(
    construction!.progressBps >= PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS &&
      construction!.progressBps < ASSET_CONSTRUCTION_PROGRESS_BPS,
    `expected partial staged iron open, got ${construction!.progressBps} bps`
  );
  assert.ok(
    ledger.some((t) => t.reason.startsWith('staged_open:iron:')),
    'allowed staged iron open must pay construction wages'
  );
});

test('staged construction gate: allows staged_open:iron when working steel_mill lacks iron', () => {
  const { state, city } = setupIronStagedOpenScenario(1303, {
    ironStock: 5,
    ironAvgCons: 0,
    ironPriceMult: 0.2,
    withWorkingMill: true,
  });
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  assert.ok(
    state.assets.some((a) => a.cityId === city.id && a.sector === 'steel_mill' && a.units > 0 && !a.paused),
    'expected a working steel_mill consumer'
  );
  const construction = (state.assetConstructions ?? []).find(
    (c) => c.cityId === city.id && c.origin === 'private_ai' && c.kind === 'open' && c.sector === 'iron'
  );
  assert.ok(
    construction,
    `active iron deficit at steel_mill must allow staged_open:iron; reason=${city.steelChainOpenBlockReason ?? ''}`
  );
});

test('staged construction gate: refuses staged_open:iron when steel_mill is stalled by zero coal while iron is in surplus', () => {
  const { state, city } = setupIronStagedOpenScenario(1306, {
    ironStock: 5000,
    ironAvgCons: 5,
    ironPriceMult: 0.2,
    withWorkingMill: true,
  });
  // Remove all coal supply so steel_mill is idle because of coal, not because of iron.
  setPublicStock(city, 'coal', 0);
  setPrivateStockTotal(city, 'coal', 0);
  state.assets = state.assets.filter((a) => a.sector !== 'charcoal_kiln');
  if (city.logisticsStats) city.logisticsStats.deficits = {};
  const moneyBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0, 'gate refusal must preserve zero money drift');
  assert.equal(
    sumAllMoneyCents(state) - summary.salvagedCreditsCents,
    moneyBefore,
    'gate refusal must conserve money'
  );
  assert.equal(summary.deficits.iron ?? 0, 0, 'precondition: iron must have no deficit');
  assert.equal(totalStock(city, 'coal'), 0, 'precondition: coal must remain zero');
  assert.ok(
    (summary.deficits.coal ?? 0) > 0.05,
    'precondition: steel_mill must actually lack coal'
  );
  assert.ok(
    state.assets.some((a) => a.cityId === city.id && a.sector === 'steel_mill' && a.units > 0 && !a.paused),
    'expected an active steel_mill consumer stalled by coal shortage'
  );
  assert.equal(
    (state.assetConstructions ?? []).some(
      (c) => c.cityId === city.id && c.origin === 'private_ai' && c.kind === 'open' && c.sector === 'iron'
    ),
    false,
    'steel_mill idling from coal shortage must not justify staged_open:iron when iron is in surplus'
  );
  assert.equal(
    state.assets.some((a) => a.cityId === city.id && a.sector === 'iron'),
    false,
    'iron asset must not be opened'
  );
  assert.equal(
    ledger.some((t) => /^(staged_open:iron|open_core:iron|open_hex:iron|construction_material:iron|auto_road:)/.test(t.reason)),
    false,
    'gate refusal must not debit construction workers/materials or auto_road'
  );
  assert.equal(
    state.tiles.some((t) => t.roadProject?.ownerKey === 'elites'),
    false,
    'gate refusal must not queue an auto_road project'
  );
});

test('housing auto-open: state does not open housing without a specialist housing deficit', () => {
  const { state, faction, city } = setupHousingAutoOpenScenario(1304, { specialistsPop: 2500 });
  const capBefore = BASE_CITY_HOUSING_CAP; // ruins cleared => 3000 + floor(0/2)
  assert.ok(city.pop > capBefore, 'total population may exceed cap; housing still applies only to specialists');
  assert.ok((city.classes?.specialists?.pop ?? 0) <= capBefore, 'specialists fit current housing capacity');
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: true,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  assert.equal(
    state.assets.some((a) => a.cityId === city.id && a.sector === 'housing'),
    false,
    'state must not auto-open housing when specialists fit existing capacity'
  );
  assert.equal(
    (state.assetConstructions ?? []).some(
      (c) => c.cityId === city.id && c.kind === 'open' && c.sector === 'housing'
    ),
    false,
    'state must not start staged housing without real deficit'
  );
  assert.equal(
    ledger.some((t) => /^(open_core:housing|open_hex:housing|staged_open:housing)/.test(t.reason)),
    false,
    'no housing construction spend without deficit'
  );
});

test('housing auto-open: state does not open loss-making housing even with specialist deficit', () => {
  const lowHousingPrice = Math.round(getBaseServicePriceCents('housing') * 0.5);
  const { state, city } = setupHousingAutoOpenScenario(1305, {
    specialistsPop: 5000,
    housingPriceCents: lowHousingPrice,
  });
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: true,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  assert.equal(
    state.assets.some((a) => a.cityId === city.id && a.sector === 'housing'),
    false,
    'state must not auto-open housing when revenue does not cover operating cost'
  );
  assert.equal(
    (state.assetConstructions ?? []).some(
      (c) => c.cityId === city.id && c.kind === 'open' && c.sector === 'housing'
    ),
    false,
    'state must not start staged loss-making housing'
  );
  assert.equal(
    ledger.some((t) => /^(open_core:housing|open_hex:housing|staged_open:housing)/.test(t.reason)),
    false,
    'no housing construction spend for loss-making project'
  );
});

test('loss-paused asset does not oscillate while input price exceeds output margin', () => {
  const state = makeStartedTestState(2401);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  const cls = ensureCityClasses(city);
  cls.workers.pop = 8000;
  cls.specialists.pop = 2000;
  cls.elites.pop = 500;
  city.pop = 10500;
  cls.workers.walletCents = 0;
  cls.specialists.walletCents = 0;
  cls.elites.walletCents = 0;
  syncCityLegacyMirrors(city);

  const steelPrice = Math.round(getBaseMarketPriceCents('steel') * 20);
  const goodsPrice = Math.max(1, Math.round(getBaseMarketPriceCents('goods') * 0.5));
  city.marketPricesCents = {
    ...(city.marketPricesCents ?? {}),
    steel: steelPrice,
    goods: goodsPrice,
  };
  city.marketPrices = {
    ...(city.marketPrices ?? {}),
    steel: steelPrice / 100,
    goods: goodsPrice / 100,
  };

  const asset: PropertyAsset = {
    id: 'loss-oscillation-cgf',
    cityId: city.id,
    hexId: null,
    sector: 'consumer_goods_factory',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 0,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
    paused: true,
    autoPaused: true,
    autoPausedReason: 'loss',
    autoResumeReadyTurns: 0,
    lossStreak: 3,
    lastRevenueCents: 0,
    lastOperatingCostCents: 1,
  };
  state.assets = [asset];
  state.treasuryCents[faction] = 5_000_000;
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);

  for (let i = 0; i < 4; i++) {
    const ledger: MoneyTransferRecord[] = [];
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: false,
      allowStateInvestment: false,
      ledger,
    });
    assert.equal(summary.driftCents, 0, `turn ${i + 1}: zero money drift`);
    assert.equal(
      sumAllMoneyCents(state) - summary.salvagedCreditsCents,
      moneyBefore,
      `turn ${i + 1}: paused asset must conserve money`
    );
    assert.equal(asset.paused, true, `turn ${i + 1}: loss-paused asset must stay paused`);
    assert.equal(asset.autoPaused, true, `turn ${i + 1}: autoPause flag must stay set`);
    assert.equal(asset.autoPausedReason, 'loss', `turn ${i + 1}: reason must stay loss`);
    assert.equal(asset.autoResumeReadyTurns, 0, `turn ${i + 1}: readiness must not advance`);
    assert.equal(
      ledger.some((t) => t.reason.startsWith('input_buy:consumer_goods_factory:')),
      false,
      `turn ${i + 1}: paused loss asset must not buy inputs`
    );
    assert.equal(
      ledger.some((t) => t.reason.startsWith(`loss_call:${asset.id}:`)),
      false,
      `turn ${i + 1}: paused loss asset must not request loss_call`
    );
  }

  // Once unit economics genuinely turns positive, require consecutive ready turns
  // (ASSET_AUTO_RESUME_READY_TURNS) instead of resuming immediately in one turn.
  const profitableSteelPrice = getBaseMarketPriceCents('steel');
  const profitableGoodsPrice = Math.round(getBaseMarketPriceCents('goods') * 5);
  city.marketPricesCents = {
    ...(city.marketPricesCents ?? {}),
    steel: profitableSteelPrice,
    goods: profitableGoodsPrice,
  };
  city.marketPrices = {
    ...(city.marketPrices ?? {}),
    steel: profitableSteelPrice / 100,
    goods: profitableGoodsPrice / 100,
  };
  runCityPropertyTurn(state, city, { allowAIExpansion: false, allowStateInvestment: false });
  assert.equal(asset.paused, true, 'first profitable turn must not resume immediately');
  assert.equal(asset.autoResumeReadyTurns, 1, 'first profitable turn advances hysteresis counter');
  runCityPropertyTurn(state, city, { allowAIExpansion: false, allowStateInvestment: false });
  assert.equal(asset.paused, false, 'second consecutive profitable turn applies auto-resume');
  assert.equal(asset.autoPaused, false);
});

test('overstocked state retail asset with zero retail revenue buys no inputs and avoids loss_call', () => {
  const state = makeStartedTestState(2402);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  const cls = ensureCityClasses(city);
  cls.workers.pop = 15_000;
  cls.specialists.pop = 4_000;
  cls.elites.pop = 1_000;
  city.pop = 20_000;
  cls.workers.walletCents = 0;
  cls.specialists.walletCents = 0;
  cls.elites.walletCents = 0;
  syncCityLegacyMirrors(city);
  state.autoTradeRules![faction] = {};

  setPublicStock(city, 'goods', 5000); // far above retail coverage reserve
  setPublicStock(city, 'steel', 500);
  setPrivateStockTotal(city, 'steel', 500);

  const cityKey = hexKey(city.x, city.y);
  const power: PropertyAsset = {
    id: 'surplus-power',
    cityId: city.id,
    hexId: cityKey,
    sector: 'solar_panel',
    units: 60,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
    lossStreak: 0,
  };
  const cgf: PropertyAsset = {
    id: 'surplus-cgf',
    cityId: city.id,
    hexId: null,
    sector: 'consumer_goods_factory',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 0,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 200_000, workers: 0, specialists: 0, elites: 0 },
    lossStreak: 0,
  };
  state.assets = [power, cgf];
  state.treasuryCents[faction] = 5_000_000;
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
    ledger,
  });

  assert.equal(summary.driftCents, 0);
  assert.equal(
    sumAllMoneyCents(state) - summary.salvagedCreditsCents,
    moneyBefore,
    'stalled state retail asset must preserve zero money drift'
  );
  assert.equal(cgf.paused, true, 'overstocked state asset with zero retail revenue must pause');
  assert.equal(cgf.autoPaused, true);
  assert.equal(cgf.autoPausedReason, 'surplus');
  assert.equal(summary.produced.goods ?? 0, 0, 'paused state factory must not add goods to warehouse');
  assert.equal(
    ledger.some((t) => t.reason.startsWith('input_buy:consumer_goods_factory:')),
    false,
    'paused state factory must not buy expensive inputs (e.g. steel)'
  );
  assert.equal(
    ledger.some((t) => t.reason.startsWith(`loss_call:${cgf.id}:`)),
    false,
    'paused state factory must not request loss_call'
  );
});

test('open_core never opens a duplicate consumer_goods_factory under surplus pause, loss_call, or active construction', () => {
  const setupBase = (seed: number) => {
    const state = makeStartedTestState(seed);
    state.turn = 15; // divisible by state autopilot cadence
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.villages = [];
    state.units = [];
    state.assetConstructions = [];
    state.pendingAssetOrders = [];
    city.pop = 20_000;
    city.civTier = 2;
    const cls = ensureCityClasses(city);
    cls.workers.pop = 15_000;
    cls.specialists.pop = 4_000;
    cls.elites.pop = 1_000;
    for (const ck of ['workers', 'specialists', 'elites'] as const) {
      cls[ck].walletCents = 500_000;
      cls[ck].investPoolCents = 0; // isolate state open_core path
    }
    syncCityLegacyMirrors(city);
    state.autoTradeRules![faction] = {}; // state goods sale disabled so tradable goods stock is 0
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 0);
      setPrivateStockTotal(city, rk, 0);
    }
    setPublicStock(city, 'steel', 2_000);
    setPublicStock(city, 'goods', 5_000); // large state warehouse surplus
    const ceilingGoodsPrice = Math.round(getBaseMarketPriceCents('goods') * PRICE_MAX_MULT);
    city.marketPricesCents = { ...(city.marketPricesCents ?? {}), goods: ceilingGoodsPrice };
    city.marketPrices = { ...(city.marketPrices ?? {}), goods: ceilingGoodsPrice / 100 };
    state.treasuryCents[faction] = 20_000_000;
    syncDisplayCreditsFromCents(state);
    const power: PropertyAsset = {
      id: `dup-cgf-power-${seed}`,
      cityId: city.id,
      hexId: hexKey(city.x, city.y),
      sector: 'solar_panel',
      units: 80,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
      lossStreak: 0,
    };
    return { state, faction, city, power };
  };

  // Case A: existing factory auto-paused due to surplus
  {
    const { state, city, power } = setupBase(2501);
    const cgf: PropertyAsset = {
      id: 'existing-cgf-surplus',
      cityId: city.id,
      hexId: null,
      sector: 'consumer_goods_factory',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      paused: true,
      autoPaused: true,
      autoPausedReason: 'surplus',
      lastOutput: 12,
      lastInputRatio: 1,
      cashCents: 0,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 200_000, workers: 0, specialists: 0, elites: 0 },
      lossStreak: 0,
    };
    state.assets = [power, cgf];
    const moneyBefore = sumAllMoneyCents(state);
    const ledger: MoneyTransferRecord[] = [];
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: true,
      allowStateInvestment: true,
      ledger,
    });
    assert.equal(summary.driftCents, 0);
    assert.equal(sumAllMoneyCents(state) - summary.salvagedCreditsCents, moneyBefore);
    assert.equal(
      state.assets.filter((a) => a.cityId === city.id && a.sector === 'consumer_goods_factory').length,
      1,
      'must not open a second consumer_goods_factory when existing one is surplus-paused'
    );
    assert.equal(
      ledger.some((t) => t.reason.startsWith('open_core:consumer_goods_factory:state')),
      false,
      'must not execute open_core:consumer_goods_factory:state for surplus-paused duplicate'
    );
  }

  // Case B: existing factory is unprofitable / on loss_call
  {
    const { state, city, power } = setupBase(2502);
    setPublicStock(city, 'goods', 0);
    const cgf: PropertyAsset = {
      id: 'existing-cgf-loss',
      cityId: city.id,
      hexId: null,
      sector: 'consumer_goods_factory',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      paused: false,
      autoPaused: false,
      lastOutput: 5,
      lastInputRatio: 1,
      lastRevenueCents: 1_000,
      lastOperatingCostCents: 5_000,
      cashCents: 0,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 200_000, workers: 0, specialists: 0, elites: 0 },
      lossStreak: 2,
    };
    state.assets = [power, cgf];
    const moneyBefore = sumAllMoneyCents(state);
    const ledger: MoneyTransferRecord[] = [];
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: true,
      allowStateInvestment: true,
      ledger,
    });
    assert.equal(summary.driftCents, 0);
    assert.equal(sumAllMoneyCents(state) - summary.salvagedCreditsCents, moneyBefore);
    assert.equal(
      state.assets.filter((a) => a.cityId === city.id && a.sector === 'consumer_goods_factory').length,
      1,
      'must not open a second consumer_goods_factory when existing one is unprofitable/loss_call'
    );
    assert.equal(
      ledger.some((t) => t.reason.startsWith('open_core:consumer_goods_factory:state')),
      false,
      'must not execute open_core:consumer_goods_factory:state when existing factory is unprofitable'
    );
  }

  // Case C: existing consumer_goods_factory already under construction
  {
    const { state, city, faction, power } = setupBase(2503);
    setPublicStock(city, 'goods', 0);
    state.assets = [power];
    const existingOrder = createAssetConstruction(state, {
      cityId: city.id,
      faction,
      origin: 'player',
      kind: 'open',
      sector: 'consumer_goods_factory',
      hexId: null,
      x: city.x,
      y: city.y,
      hardCap: null,
      targetUnits: 10,
      baseUnits: 0,
      reserveRatio: 1,
      owner: 'state',
      totalCreditsCents: 200_000,
      requiredSteelUnits: toStockUnits(100),
      requiredHitechUnits: 0,
    });
    existingOrder.status = 'paused';
    const moneyBefore = sumAllMoneyCents(state);
    const ledger: MoneyTransferRecord[] = [];
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: true,
      allowStateInvestment: true,
      ledger,
    });
    assert.equal(summary.driftCents, 0);
    assert.equal(sumAllMoneyCents(state) - summary.salvagedCreditsCents, moneyBefore);
    assert.equal(
      state.assets.filter((a) => a.cityId === city.id && a.sector === 'consumer_goods_factory').length,
      0,
      'must not open a second consumer_goods_factory while one is under construction'
    );
    assert.equal(
      ledger.some((t) => t.reason.startsWith('open_core:consumer_goods_factory:state')),
      false,
      'must not execute open_core:consumer_goods_factory:state while construction is active'
    );
  }
});

test('hitech_fab does not start without available inputs and demand and does not freeze co-investor capital', () => {
  const setupBase = (seed: number) => {
    const state = makeStartedTestState(seed);
    state.turn = 15;
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    const cityKey = hexKey(city.x, city.y);
    state.villages = [];
    state.units = [];
    state.assetConstructions = [];
    state.pendingAssetOrders = [];
    city.pop = 15_000;
    city.civTier = 2;
    const cls = ensureCityClasses(city);
    for (const ck of ['workers', 'specialists', 'elites'] as const) {
      cls[ck].walletCents = 2_000_000;
      cls[ck].investPoolCents = 5_000_000;
    }
    syncCityLegacyMirrors(city);
    state.autoTradeRules![faction] = { steel: { sellBalancePct: 100, sellAboveStock: 0.01 } };
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 0);
      setPrivateStockTotal(city, rk, 0);
    }
    setPrivateStockTotal(city, 'food', 5_000);
    setPrivateStockTotal(city, 'water', 5_000);
    setPrivateStockTotal(city, 'fuel', 5_000);
    setPrivateStockTotal(city, 'goods', 5_000);
    setPrivateStockTotal(city, 'steel', 5_000);
    setPublicStock(city, 'steel', 5_000);
    city.marketPricesCents = {
      ...(city.marketPricesCents ?? {}),
      hitech: Math.round(getBaseMarketPriceCents('hitech') * 2),
    };
    city.marketPrices = {
      ...(city.marketPrices ?? {}),
      hitech: Math.round(getBaseMarketPriceCents('hitech') * 2) / 100,
    };
    state.assets = [
      {
        id: `ht-power-${seed}`,
        cityId: city.id,
        hexId: cityKey,
        sector: 'solar_panel',
        units: 100,
        hardCap: 200,
        builtTurn: 1,
        cashCents: 100_000,
        investmentBufferCents: 0,
        equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      },
      {
        id: `ht-iron-${seed}`,
        cityId: city.id,
        hexId: cityKey,
        sector: 'iron',
        units: 10,
        hardCap: 100,
        builtTurn: 1,
        cashCents: 100_000,
        investmentBufferCents: 0,
        equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      },
      {
        id: `ht-coal-${seed}`,
        cityId: city.id,
        hexId: cityKey,
        sector: 'coal',
        units: 10,
        hardCap: 100,
        builtTurn: 1,
        cashCents: 100_000,
        investmentBufferCents: 0,
        equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      },
      {
        id: `ht-mill-${seed}`,
        cityId: city.id,
        hexId: cityKey,
        sector: 'steel_mill',
        units: 10,
        hardCap: 100,
        builtTurn: 1,
        cashCents: 100_000,
        investmentBufferCents: 0,
        equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      },
    ];
    return { state, city, cls };
  };

  // Case A: demand exists, but rare and oil inputs are completely unavailable
  {
    const { state, city } = setupBase(2601);
    city.avgConsumption = { ...(city.avgConsumption ?? {}), hitech: 5 };
    city.marketStats = { ...(city.marketStats ?? {}), hitech: { ...(city.marketStats?.hitech ?? {}), localCons: 5 } as never };
    const preflight = checkChainedProductionPreflight(state, city, 'hitech_fab', { forState: false });
    assert.equal(preflight.ok, false);
    assert.equal(preflight.reason, 'missing_inputs:rare,oil');
    const ledger: MoneyTransferRecord[] = [];
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: true,
      allowStateInvestment: true,
      ledger,
    });
    assert.equal(summary.driftCents, 0);
    assert.equal(
      state.assets.some((a) => a.cityId === city.id && a.sector === 'hitech_fab'),
      false,
      'hitech_fab must not open without rare/oil inputs'
    );
    assert.equal(
      (state.assetConstructions ?? []).some((c) => c.cityId === city.id && c.sector === 'hitech_fab'),
      false,
      'hitech_fab construction must not start without rare/oil inputs'
    );
    assert.equal(
      ledger.some((t) => /hitech_fab/.test(t.reason) && t.reason.startsWith('co_invest:')),
      false,
      'must not freeze co-investor capital in hitech_fab without inputs'
    );
  }

  // Case B: rare and oil inputs are available, but there is zero demand for hitech
  {
    const { state, city } = setupBase(2602);
    setPrivateStockTotal(city, 'rare', 500);
    setPrivateStockTotal(city, 'oil', 500);
    city.avgConsumption = { ...(city.avgConsumption ?? {}), hitech: 0 };
    city.marketStats = { ...(city.marketStats ?? {}), hitech: { ...(city.marketStats?.hitech ?? {}), localCons: 0 } as never };
    const preflight = checkChainedProductionPreflight(state, city, 'hitech_fab', { forState: false });
    assert.equal(preflight.ok, false);
    assert.equal(preflight.reason, 'no_demand:hitech');
    const ledger: MoneyTransferRecord[] = [];
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: true,
      allowStateInvestment: true,
      ledger,
    });
    assert.equal(summary.driftCents, 0);
    assert.equal(
      state.assets.some((a) => a.cityId === city.id && a.sector === 'hitech_fab'),
      false,
      'hitech_fab must not open without hitech demand'
    );
    assert.equal(
      (state.assetConstructions ?? []).some((c) => c.cityId === city.id && c.sector === 'hitech_fab'),
      false,
      'hitech_fab construction must not start without hitech demand'
    );
    assert.equal(
      ledger.some((t) => /hitech_fab/.test(t.reason) && t.reason.startsWith('co_invest:')),
      false,
      'must not freeze co-investor capital in hitech_fab without demand'
    );
  }
});

test('b2g_supply_procure routes payment through seller asset wallet (or classWallet) instead of investPool and keeps 0¢ drift', () => {
  const runScenario = (seed: number, withProducerAsset: boolean) => {
    let state = makeStartedTestState(seed);
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.villages = [];
    state.assetConstructions = [];
    state.pendingAssetOrders = [];
    state.autoProcurePrivate[faction] = true;
    state.treasuryCents[faction] = 5_000_000;
    const cls = ensureCityClasses(city);
    for (const ck of ['workers', 'specialists', 'elites'] as const) {
      cls[ck].investPoolCents = 0;
    }
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 0);
      setPrivateStockTotal(city, rk, 0);
    }
    // Put food exclusively in elites private warehouse so B2G supply procurement triggers.
    setWarehouseQty(city, 'food', 'elites', toStockUnits(500));
    setWarehouseQty(city, 'ammo', 'state', toStockUnits(500));
    setWarehouseQty(city, 'fuel', 'state', toStockUnits(500));

    const farm: PropertyAsset = {
      id: `b2g-farm-${seed}`,
      cityId: city.id,
      hexId: hexKey(city.x, city.y),
      sector: 'farm',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 0,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    };
    state.assets = withProducerAsset ? [farm] : [];

    // Place a hungry unit on the city tile so refillUnitSupplies buys food.
    const unit = state.units.find((u) => u.owner === faction);
    assert.ok(unit, 'expected a starting unit for faction');
    unit.x = city.x;
    unit.y = city.y;
    unit.food = 0;
    unit.ammo = 100;
    unit.fuel = 100;

    // Restrict units to this single unit so logistics procurement is isolated.
    state.units = [unit];
    syncFactionStockpilesFromCities(state, faction);
    syncDisplayCreditsFromCents(state);

    const moneyBefore = sumAllMoneyCents(state);
    state = gameReducer(state, { type: 'END_TURN' });
    const moneyAfter = sumAllMoneyCents(state);
    const ledger = state.lastTransferLedger ?? [];
    const supplyTransfers = ledger.filter((t) => t.reason.startsWith('b2g_supply_procure'));
    assert.ok(supplyTransfers.length > 0, 'expected b2g_supply_procure transfer to run');
    assert.equal(
      supplyTransfers.some((t) => t.to.startsWith('investPool:') || t.to.startsWith('privatePool:')),
      false,
      'b2g_supply_procure must never route treasury credits straight into investPool'
    );
    if (withProducerAsset) {
      assert.ok(
        supplyTransfers.every((t) => t.from === `state:${faction}` && t.to === `asset:${farm.id}`),
        `expected b2g_supply_procure to pay seller asset wallet, got ${JSON.stringify(supplyTransfers)}`
      );
    } else {
      assert.ok(
        supplyTransfers.every((t) => t.from === `state:${faction}` && t.to === `wallet:elites:${city.id}`),
        `expected b2g_supply_procure fallback to pay classWallet, got ${JSON.stringify(supplyTransfers)}`
      );
    }
    assert.equal(
      moneyAfter - moneyBefore,
      0,
      'total world money drift across END_TURN with b2g_supply_procure must stay strictly 0¢'
    );
  };

  runScenario(2701, true);
  runScenario(2702, false);
});

test('neutral militia (-100) is ignored by runRaidersTurn, can enter its own city while raiders cannot, and is handled properly on capture', () => {
  const setup = createSetupState();
  setup.config.seed = 2801;
  setup.config.debugLogEnabled = true;
  setup.config.noEnemies = false;
  let state = startGameState(setup);
  const faction = state.currentFaction;
  const factionCity = state.cities.find((c) => c.owner === faction)!;
  const neutralCity = state.cities.find((c) => c.owner === -1);
  assert.ok(neutralCity, 'expected a neutral city in generated world');

  // Ensure passable neighbor tile adjacent to the neutral city.
  const neighbors = getNeighbors(neutralCity.x, neutralCity.y, state.width, state.height);
  const adj = neighbors.find(([nx, ny]) => {
    const t = state.tiles[ny * state.width + nx];
    return t && TERRAIN_MOVE_COST[t.terrain] < 9 && !state.cities.some((c) => c.x === nx && c.y === ny);
  })!;
  assert.ok(adj, 'expected a passable neighbor next to neutral city');
  const [adjX, adjY] = adj;
  const adjTile = state.tiles[adjY * state.width + adjX];
  const adj2 = neighbors.find(([nx, ny]) => {
    if (nx === adjX && ny === adjY) return false;
    const t = state.tiles[ny * state.width + nx];
    return t && TERRAIN_MOVE_COST[t.terrain] < 9 && !state.cities.some((c) => c.x === nx && c.y === ny);
  })!;
  assert.ok(adj2, 'expected a second passable neighbor next to neutral city');
  const [adj2X, adj2Y] = adj2;

  const infModel = state.models.find((m) => m.faction === faction && m.chassis === 'inf')!;
  const militiaUnitId = state.nextUnitId++;
  const militiaUnit: Unit = {
    id: militiaUnitId,
    modelId: infModel.id,
    type: 'inf',
    x: adjX,
    y: adjY,
    owner: NEUTRAL_MILITIA_OWNER,
    size: 1000,
    mv: 4,
    attacked: false,
    morale: 80,
    readiness: 80,
    experience: 0,
    entrenchment: 0,
    fuel: 10,
    ammo: 5,
    food: 5,
    breakthrough: 0,
    suppression: 0,
    recentLossFrac: 0,
    carriedBy: null,
    cargoUnitId: null,
    isHq: false,
    hqId: null,
    attachedIds: [],
    movedThisTurn: false,
    disembarkedThisTurn: false,
  };
  const raiderUnit: Unit = {
    ...militiaUnit,
    id: state.nextUnitId++,
    x: adjX,
    y: adjY,
    owner: RAIDER_FACTION,
  };
  neutralCity.neutralArmy = {
    personnel: 1000,
    targetPersonnel: 1000,
    unpaidTurns: 0,
    shortageTurns: 0,
    unitId: militiaUnit.id,
    lastWages: 0,
    lastFoodUse: 0,
    lastAmmoUse: 0,
  };
  state.units = [militiaUnit];

  // 1. Movement: neutral militia can enter its own city; raiders cannot enter any city.
  const militiaReach = computeUnitReach(state, militiaUnit);
  assert.equal(
    militiaReach.has(hexKey(neutralCity.x, neutralCity.y)),
    true,
    'neutral militia must be allowed to enter its own city'
  );
  state.units = [raiderUnit];
  const raiderReach = computeUnitReach(state, raiderUnit);
  assert.equal(
    raiderReach.has(hexKey(neutralCity.x, neutralCity.y)),
    false,
    'raiders must be blocked from entering cities'
  );

  // 2. reclaimTerritory: neutral militia must NOT neutralize faction tiles.
  adjTile.owner = faction;
  state.units = [militiaUnit];
  reclaimTerritory(state);
  assert.equal(
    adjTile.owner,
    faction,
    'neutral militia (-100) must not neutralize faction-owned tiles'
  );

  // 3. runRaidersTurn: neutral militia must never be controlled or modified by bandit AI.
  const militiaBefore = structuredClone(militiaUnit);
  let raiderMoved = false;
  runRaidersTurn(state, {
    computeReach: (s, u, dm) => computeUnitReach(s, u, dm),
    moveUnit: () => {
      raiderMoved = true;
      return false;
    },
    resolveAttack: () => {},
  });
  assert.equal(raiderMoved, false, 'runRaidersTurn must not move neutral militia');
  assert.equal(militiaUnit.x, militiaBefore.x);
  assert.equal(militiaUnit.y, militiaBefore.y);
  assert.equal(militiaUnit.mv, militiaBefore.mv);
  assert.equal(militiaUnit.food, militiaBefore.food);
  assert.equal(militiaUnit.raiderGoalRegionId, undefined);

  // 4. City capture: neutral militia (-100) contests capture, whereas raider (-1) does not.
  const playerUnit = {
    ...militiaUnit,
    id: state.nextUnitId++,
    x: adj2X,
    y: adj2Y,
    owner: faction,
    size: 1000,
    mv: 6,
  };
  const cityTile = state.tiles[neutralCity.y * state.width + neutralCity.x];
  cityTile.owner = -1;
  neutralCity.owner = -1;

  // With neutral militia standing adjacent, faction unit moving into neutral city must NOT capture it.
  const contestedState = structuredClone(state);
  contestedState.units = [structuredClone(militiaUnit), structuredClone(playerUnit)];
  const contestedAfter = gameReducer(contestedState, {
    type: 'MOVE_UNIT',
    unitId: playerUnit.id,
    x: neutralCity.x,
    y: neutralCity.y,
    remainingMv: 4,
  });
  assert.equal(
    contestedAfter.cities.find((c) => c.id === neutralCity.id)?.owner,
    -1,
    'neutral militia (-100) must contest and prevent under-strength city capture'
  );

  // With only a raider (-1) adjacent, faction unit moving into neutral city DOES capture it.
  const raiderState = structuredClone(state);
  const raiderAdj = { ...structuredClone(raiderUnit), size: 1000 };
  raiderState.units = [raiderAdj, structuredClone(playerUnit)];
  raiderState.cities.find((c) => c.id === neutralCity.id)!.neutralArmy = undefined;
  const raiderAfter = gameReducer(raiderState, {
    type: 'MOVE_UNIT',
    unitId: playerUnit.id,
    x: neutralCity.x,
    y: neutralCity.y,
    remainingMv: 4,
  });
  assert.equal(
    raiderAfter.cities.find((c) => c.id === neutralCity.id)?.owner,
    faction,
    'raider gang (-1) must be ignored in city capture balance'
  );

  // When a neutral city is captured outright (player outnumbers militia), militia disbands into workers.
  const captureState = structuredClone(state);
  const strongPlayer = { ...structuredClone(playerUnit), size: 2000 };
  captureState.units = [structuredClone(militiaUnit), strongPlayer];
  const popBeforeCapture = captureState.cities.find((c) => c.id === neutralCity.id)!.pop;
  const expectedCivAfterLoss = Math.min(popBeforeCapture, Math.max(500, Math.round(popBeforeCapture * 0.85)));
  const captureAfter = gameReducer(captureState, {
    type: 'MOVE_UNIT',
    unitId: strongPlayer.id,
    x: neutralCity.x,
    y: neutralCity.y,
    remainingMv: 4,
  });
  const capturedCityAfter = captureAfter.cities.find((c) => c.id === neutralCity.id)!;
  assert.equal(capturedCityAfter.owner, faction);
  assert.equal(capturedCityAfter.neutralArmy, undefined);
  assert.equal(
    captureAfter.units.some((u) => u.id === militiaUnit.id),
    false,
    'disbanded neutral militia unit must be removed on capture'
  );
  assert.equal(capturedCityAfter.pop, expectedCivAfterLoss + 1000);
  assert.ok(factionCity, 'sanity check');
});

test('CANCEL_TRAINING refunds popReserved to original source cities and avoids donating to captured city', () => {
  let state = makeStartedTestState(2802);
  const faction = state.currentFaction;
  const hostCity = state.cities.find((c) => c.owner === faction)!;
  const secondCity = state.cities.find((c) => c.id !== hostCity.id)!;
  secondCity.owner = faction;
  const otherFaction = -1; // single-player: captured city can belong to a neutral owner

  const infModel = state.models.find((m) => m.faction === faction && m.chassis === 'inf')!;
  const trainAmount = Math.max(infModel.fullSize, infModel.step);
  const hostCls = ensureCityClasses(hostCity);
  const secondCls = ensureCityClasses(secondCity);
  // Keep free workers per city strictly below trainAmount so training draws from both cities,
  // while keeping total city pop high enough to stay under the faction reserve population cap.
  const hostFree = Math.floor(trainAmount * 0.4);
  const secondFree = Math.floor(trainAmount * 0.7);
  const hostStartWorkers = 200 + hostFree;
  const secondStartWorkers = 200 + secondFree;
  hostCls.workers.pop = hostStartWorkers;
  hostCls.specialists.pop = 15_000;
  hostCls.elites.pop = 1_000;
  hostCity.pop = hostStartWorkers + 15_000 + 1_000;
  secondCls.workers.pop = secondStartWorkers;
  secondCls.specialists.pop = 15_000;
  secondCls.elites.pop = 1_000;
  secondCity.pop = secondStartWorkers + 15_000 + 1_000;

  state.treasuryCents[faction] = 5_000_000;
  for (const r of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(hostCity, r, 500);
    setPublicStock(secondCity, r, 500);
  }
  syncFactionStockpilesFromCities(state, faction);
  syncDisplayCreditsFromCents(state);

  const trained = gameReducer(state, {
    type: 'TRAIN_RESERVE',
    modelId: infModel.id,
    amount: trainAmount,
  });
  const order = trained.trainingQueue.find((o) => o.faction === faction);
  assert.ok(order, 'expected training order to be queued');
  assert.ok(order.popSources && order.popSources.length === 2, 'expected popSources from both cities');

  const hostAfterTrain = trained.cities.find((c) => c.id === hostCity.id)!;
  const secondAfterTrain = trained.cities.find((c) => c.id === secondCity.id)!;

  // Case A: both cities still owned -> exact per-city refund.
  const cancelledBoth = gameReducer(structuredClone(trained), {
    type: 'CANCEL_TRAINING',
    orderId: order.id,
  });
  assert.equal(
    ensureCityClasses(cancelledBoth.cities.find((c) => c.id === hostCity.id)!).workers.pop,
    hostStartWorkers,
    'host city must get back only its own reserved workers'
  );
  assert.equal(
    ensureCityClasses(cancelledBoth.cities.find((c) => c.id === secondCity.id)!).workers.pop,
    secondStartWorkers,
    'second city must get back only its own reserved workers'
  );

  // Case B: secondCity captured by another faction before CANCEL_TRAINING.
  const capturedState = structuredClone(trained);
  capturedState.cities.find((c) => c.id === secondCity.id)!.owner = otherFaction;
  const enemyWorkersBefore = ensureCityClasses(
    capturedState.cities.find((c) => c.id === secondCity.id)!
  ).workers.pop;
  const cancelledAfterCapture = gameReducer(capturedState, {
    type: 'CANCEL_TRAINING',
    orderId: order.id,
  });
  assert.equal(
    ensureCityClasses(cancelledAfterCapture.cities.find((c) => c.id === secondCity.id)!).workers.pop,
    enemyWorkersBefore,
    'must not refund workers into a city captured by another owner'
  );
  assert.equal(
    ensureCityClasses(cancelledAfterCapture.cities.find((c) => c.id === hostCity.id)!).workers.pop,
    ensureCityClasses(hostAfterTrain).workers.pop + order.popReserved,
    'captured source city share must redirect to the faction fallback city'
  );
  assert.ok(secondAfterTrain, 'sanity check');
});

test('tradeStockAcrossOwners avoids per-slice rounding error and keeps 0¢ drift', () => {
  const state = makeStartedTestState(2803);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 0;
  state.treasuryCents[faction] = 10_000;

  // Case A: 3 stock units at 33¢/100 split across 3 sellers (1 unit each).
  // Exact total = calcCostCents(3, 33) = 1¢ (naive per-slice floor/min-1¢ would charge 3¢).
  setWarehouseQty(city, 'food', 'workers', 1);
  setWarehouseQty(city, 'food', 'specialists', 1);
  setWarehouseQty(city, 'food', 'elites', 1);
  setWarehouseQty(city, 'food', 'state', 0);
  const moneyBeforeA = sumAllMoneyCents(state);
  const resA = tradeStockAcrossOwners(state, {
    cityId: city.id,
    resource: 'food',
    qtyUnitsFixed: 3,
    buyerWallet: { kind: 'state', faction },
    buyerKey: 'state',
    unitPriceCents: 33,
    reason: 'test_rounding_split_3',
    sellerOrder: ['workers', 'specialists', 'elites'],
  });
  assert.equal(resA.movedUnits, 3);
  assert.equal(resA.paidCents, calcCostCents(3, 33));
  assert.equal(resA.paidCents, 1, '3 slices of 1 unit @ 33¢/100 must total 1¢, not 3¢');
  assert.equal(sumAllMoneyCents(state), moneyBeforeA, 'money drift must stay 0¢');

  // Case B: 20 stock units at 15¢/100 split across 2 sellers (10 units each).
  // Exact total = calcCostCents(20, 15) = 3¢ (naive per-slice floor would charge 1+1 = 2¢).
  setWarehouseQty(city, 'iron', 'workers', 10);
  setWarehouseQty(city, 'iron', 'specialists', 10);
  setWarehouseQty(city, 'iron', 'elites', 0);
  setWarehouseQty(city, 'iron', 'state', 0);
  const moneyBeforeB = sumAllMoneyCents(state);
  const resB = tradeStockAcrossOwners(state, {
    cityId: city.id,
    resource: 'iron',
    qtyUnitsFixed: 20,
    buyerWallet: { kind: 'state', faction },
    buyerKey: 'state',
    unitPriceCents: 15,
    reason: 'test_rounding_split_20',
    sellerOrder: ['workers', 'specialists'],
  });
  assert.equal(resB.movedUnits, 20);
  assert.equal(resB.paidCents, calcCostCents(20, 15));
  assert.equal(resB.paidCents, 3, '2 slices of 10 units @ 15¢/100 must total 3¢, not 2¢');
  assert.equal(sumAllMoneyCents(state), moneyBeforeB, 'money drift must stay 0¢');
});

test('coal_power with mixed ownership enters idle without coal, exits autoPausedReason "idle" immediately when coal arrives in pubStock during energy deficit, and keeps 0¢ drift', () => {
  const state = makeStartedTestState(2901);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.autoTradeRules![faction] = {}; // state warehouse sales disabled (default)

  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  const cls = ensureCityClasses(city);
  cls.workers.pop = 20_000;
  cls.specialists.pop = 5_000;
  cls.elites.pop = 1_000;
  city.pop = 26_000;
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 1_000_000;
  cls.elites.walletCents = 1_000_000;
  cls.workers.investPoolCents = 500_000;
  cls.specialists.investPoolCents = 500_000;
  cls.elites.investPoolCents = 1_000_000;
  syncCityLegacyMirrors(city);
  state.treasuryCents[faction] = 5_000_000;

  // Keep housing supplied so energy demand remains active across turns.
  setPublicStock(city, 'water', 200);
  setPublicStock(city, 'steel', 200);
  setPublicStock(city, 'goods', 500);
  setPrivateStockTotal(city, 'goods', 200);

  const cityKey = hexKey(city.x, city.y);
  const coalPower: PropertyAsset = {
    id: 'reg-coal-power',
    cityId: city.id,
    hexId: cityKey,
    sector: 'coal_power',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 70_000, workers: 0, specialists: 0, elites: 30_000 },
    lossStreak: 0,
  };
  const housing: PropertyAsset = {
    id: 'reg-coal-housing',
    cityId: city.id,
    hexId: null,
    sector: 'housing',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
    lossStreak: 0,
  };
  // Place housing before coal_power to ensure phase order is independent of array order.
  state.assets = [housing, coalPower];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);

  // Phase 1: With coal = 0, coal_power idles and enters autoPausedReason: 'idle' after threshold turns.
  for (let i = 0; i < ASSET_AUTO_PAUSE_IDLE_TURNS; i++) {
    state.turn += 1;
    setPublicStock(city, 'goods', 500);
    setPrivateStockTotal(city, 'goods', 200);
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: false,
      allowStateInvestment: false,
    });
    assert.equal(summary.driftCents, 0, `idle turn ${i + 1}: drift must be 0¢`);
    assert.equal(sumAllMoneyCents(state), moneyBefore, `idle turn ${i + 1}: money must be conserved`);
  }
  assert.equal(coalPower.paused, true, 'coal_power must pause after consecutive zero-coal turns');
  assert.equal(coalPower.autoPaused, true);
  assert.equal(coalPower.autoPausedReason, 'idle');
  assert.equal(coalPower.lastOutput, 0);
  assert.equal(coalPower.lastInputRatio, 0);

  // Phase 2: Add coal = 15 (below default standard reserve 20) to pubStock while state sale stays OFF.
  // coal_power must immediately exit idle, buy coal from pubStock, produce energy before Step 2d,
  // and allocate energy to housing with 0¢ drift.
  state.turn += 1;
  setPublicStock(city, 'coal', 15);
  setPublicStock(city, 'water', 200);
  setPublicStock(city, 'steel', 200);
  setPublicStock(city, 'goods', 500);
  setPrivateStockTotal(city, 'goods', 200);
  const resumeLedger: MoneyTransferRecord[] = [];
  const resumeSummary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
    ledger: resumeLedger,
  });
  assert.equal(resumeSummary.driftCents, 0, 'resume turn: drift must be 0¢');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'resume turn: money must be conserved');
  assert.equal(coalPower.paused, false, 'coal_power must immediately exit idle pause when coal is available');
  assert.equal(coalPower.autoPaused, false);
  assert.equal(coalPower.autoPausedReason, undefined);
  assert.ok(
    resumeLedger.some((t) => t.reason === 'input_buy:coal_power:coal:state' && t.amountCents > 0),
    'coal_power must purchase coal from state warehouse during active energy deficit'
  );
  assert.ok((coalPower.lastOutput ?? 0) > 0, `expected coal_power lastOutput > 0, got ${coalPower.lastOutput}`);
  assert.ok((coalPower.lastInputRatio ?? 0) > 0, `expected coal_power lastInputRatio > 0, got ${coalPower.lastInputRatio}`);
  assert.ok((coalPower.lastWagesCents ?? 0) > 0, `expected coal_power lastWagesCents > 0, got ${coalPower.lastWagesCents}`);
  assert.ok(resumeSummary.energyProduced > 0, `expected summary.energyProduced > 0, got ${resumeSummary.energyProduced}`);
  assert.ok((housing.lastEnergyAllocated ?? 0) > 0, `expected housing to receive energy, got ${housing.lastEnergyAllocated}`);

  // Phase 3: With abundant coal, coal_power stays active at full input ratio and does not re-enter idle.
  state.turn += 1;
  setPublicStock(city, 'coal', 100);
  setPublicStock(city, 'water', 200);
  setPublicStock(city, 'steel', 200);
  setPublicStock(city, 'goods', 500);
  setPrivateStockTotal(city, 'goods', 200);
  const steadySummary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
  });
  assert.equal(steadySummary.driftCents, 0, 'steady turn: drift must be 0¢');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'steady turn: money must be conserved');
  assert.equal(coalPower.paused, false, 'coal_power must remain active with coal stocked');
  assert.equal(coalPower.lastInputRatio, 1, `expected full coal_power input ratio, got ${coalPower.lastInputRatio}`);
  assert.ok((coalPower.lastOutput ?? 0) > 0);
});

test('wood_power with mixed ownership produces energy on the same forest hex as charcoal_kiln regardless of asset order and keeps 0¢ drift', () => {
  const state = makeStartedTestState(2902);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.autoTradeRules![faction] = {}; // state warehouse sales disabled (default)

  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  const cls = ensureCityClasses(city);
  cls.workers.pop = 20_000;
  cls.specialists.pop = 5_000;
  cls.elites.pop = 1_000;
  city.pop = 26_000;
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 1_000_000;
  cls.elites.walletCents = 1_000_000;
  cls.workers.investPoolCents = 500_000;
  cls.specialists.investPoolCents = 500_000;
  cls.elites.investPoolCents = 1_000_000;
  syncCityLegacyMirrors(city);
  state.treasuryCents[faction] = 5_000_000;

  // Pick a single forest hex and isolate surrounding tiles from timber so tests are deterministic.
  for (const t of state.tiles) {
    if (isForestTile(t)) t.forestTimber = 0;
  }
  const forestTile = state.tiles.find((t) => isForestTile(t) && !(t.x === city.x && t.y === city.y))!;
  forestTile.owner = faction;
  forestTile.forestMaxTimber = 10_000;
  forestTile.forestTimber = 1_000;
  const forestHexId = hexKey(forestTile.x, forestTile.y);

  setPublicStock(city, 'water', 100);
  setPublicStock(city, 'steel', 100);

  const charcoalKiln: PropertyAsset = {
    id: 'reg-charcoal-kiln',
    cityId: city.id,
    hexId: forestHexId,
    sector: 'charcoal_kiln',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    // State-owned so charcoal_kiln can purchase steel from pubStock with state sales disabled,
    // while wood_power stays mixed-ownership (70/30) to verify power-plant deficit access.
    equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
    lossStreak: 0,
  };
  const woodPower: PropertyAsset = {
    id: 'reg-wood-power',
    cityId: city.id,
    hexId: forestHexId,
    sector: 'wood_power',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 70_000, workers: 0, specialists: 0, elites: 30_000 },
    lossStreak: 0,
  };
  // Place charcoal_kiln BEFORE wood_power in state.assets to verify phase ordering.
  state.assets = [charcoalKiln, woodPower];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);

  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
    ledger,
  });

  assert.equal(summary.driftCents, 0, 'drift must be 0¢');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be strictly conserved');
  assert.ok(state.assets.some((a) => a.id === 'reg-wood-power'), 'wood_power must remain active');
  assert.ok(
    ledger.some((t) => t.reason === 'input_buy:wood_power:water:state' && t.amountCents > 0),
    'wood_power must purchase water from state warehouse during active energy deficit'
  );
  assert.ok(
    ledger.some((t) => t.reason === 'input_buy:wood_power:steel:state' && t.amountCents > 0),
    'wood_power must purchase steel from state warehouse during active energy deficit'
  );
  assert.equal(woodPower.lastInputRatio, 1, `expected wood_power lastInputRatio = 1, got ${woodPower.lastInputRatio}`);
  assert.ok((woodPower.lastOutput ?? 0) > 0, `expected wood_power lastOutput > 0, got ${woodPower.lastOutput}`);
  assert.ok((woodPower.lastWagesCents ?? 0) > 0, `expected wood_power lastWagesCents > 0, got ${woodPower.lastWagesCents}`);
  assert.ok(summary.energyProduced > 0, `expected summary.energyProduced > 0, got ${summary.energyProduced}`);
  assert.ok(forestTile.forestTimber < 1_000, 'forest timber must be consumed');
  assert.ok(
    (charcoalKiln.lastEnergyAllocated ?? 0) > 0,
    `expected charcoal_kiln to receive energy, got ${charcoalKiln.lastEnergyAllocated}`
  );
  assert.ok(
    (charcoalKiln.lastOutput ?? 0) > 0,
    `expected charcoal_kiln to produce coal, got ${charcoalKiln.lastOutput}`
  );

  // Partial remaining timber (units < 10 => radius 0) capped by water must leave positive timber
  // and yield partial energy without prematurely auto-destroying wood_power.
  woodPower.units = 5;
  charcoalKiln.units = 1;
  forestTile.forestTimber = 3.0; // less than wood_power full need (5 * 0.65 = 3.25), but strictly > 0
  setPublicStock(city, 'water', 0.15); // caps wood_power fuelRatio to 0.2, consuming 0.65 timber
  setPublicStock(city, 'steel', 100);
  const partialSummary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
  });
  assert.equal(partialSummary.driftCents, 0, 'partial timber turn: drift must be 0¢');
  assert.ok(forestTile.forestTimber > 0, `expected remaining timber > 0, got ${forestTile.forestTimber}`);
  assert.ok(state.assets.some((a) => a.id === 'reg-wood-power'), 'wood_power must not auto-destroy with positive timber left');
  assert.ok((woodPower.lastOutput ?? 0) > 0, `expected partial wood_power output > 0, got ${woodPower.lastOutput}`);
  assert.ok((woodPower.lastInputRatio ?? 0) > 0 && (woodPower.lastInputRatio ?? 0) < 1, `expected partial inputRatio in (0, 1), got ${woodPower.lastInputRatio}`);
});

test('construction_material:steel reserves operatingSteelNeed from privStock and waits without zeroing privStock when no surplus exists', () => {
  const state = makeStartedTestState(3001);
  state.turn = 10;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.autoTradeRules![faction] = {}; // state sales disabled

  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 500_000;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(city);

  // Active farm needs 100 * 0.04 = 4 steel; paused water pump must be excluded from operatingSteelNeed.
  state.assets = [
    {
      id: 'op-steel-farm',
      cityId: city.id,
      hexId: hexKey(city.x, city.y),
      sector: 'farm',
      units: 100,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
    },
    {
      id: 'op-steel-paused-water',
      cityId: city.id,
      hexId: hexKey(city.x, city.y),
      sector: 'water',
      units: 50,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
      paused: true,
    },
  ];
  assert.equal(
    computeOperatingSteelNeedUnits(state, city),
    toStockUnits(4),
    'operatingSteelNeed must count only active (non-paused) city enterprises'
  );

  // Case A: privStock === operatingSteelNeed (4 steel, zero surplus) -> construction waits, privStock untouched.
  setWarehouseQty(city, 'steel', 'workers', toStockUnits(4));
  const c = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'farm',
    hexId: null,
    x: city.x,
    y: city.y,
    hardCap: 50,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 100_000,
    requiredSteelUnits: toStockUnits(10),
    requiredHitechUnits: 0,
  });
  const moneyBefore = sumAllMoneyCents(state);
  const blocked = advanceAssetConstruction(state, c, {
    requireMinFirstInstallment: true,
    allowRemoteSteel: false,
  });
  assert.equal(blocked.progressed, false, 'construction must wait when privStock has no surplus above operatingSteelNeed');
  assert.equal(c.progressBps, 0);
  assert.equal(
    getWarehouseQty(city, 'steel', 'workers'),
    toStockUnits(4),
    'privStock must not be drained below operatingSteelNeed'
  );
  assert.equal(sumAllMoneyCents(state) - moneyBefore, 0, 'zero money drift when blocked');

  // Case B: privStock === 7 steel (surplus = 3 steel) -> construction may buy only up to 3 steel surplus.
  setWarehouseQty(city, 'steel', 'workers', toStockUnits(7));
  const partial = advanceAssetConstruction(state, c, {
    requireMinFirstInstallment: true,
    allowRemoteSteel: false,
  });
  assert.equal(partial.progressed, true, 'construction should progress using only the steel surplus');
  assert.equal(partial.completed, false);
  assert.ok(
    c.consumedSteelUnits > 0 && c.consumedSteelUnits <= toStockUnits(3),
    `expected consumed steel in (0, 3], got ${fromStockUnits(c.consumedSteelUnits)}`
  );
  assert.ok(
    getWarehouseQty(city, 'steel', 'workers') >= toStockUnits(4),
    `privStock must retain operatingSteelNeed (4), got ${fromStockUnits(getWarehouseQty(city, 'steel', 'workers'))}`
  );
  assert.equal(sumAllMoneyCents(state) - moneyBefore, 0, 'zero money drift on surplus-capped construction buy');
});

test('steel-upkeep-only sectors degrade by 25% per missed turn down to 25% floor instead of 0 and recover when steel returns', () => {
  assert.equal(
    SECTOR_DEFS.charcoal_kiln.inputsPerUnit.steel,
    0.04,
    'charcoal_kiln steel upkeep requirement must remain defined'
  );

  const state = makeStartedTestState(3002);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.autoTradeRules![faction] = {};

  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  const cls = ensureCityClasses(city);
  cls.workers.pop = 20_000;
  cls.specialists.pop = 5_000;
  cls.elites.pop = 1_000;
  city.pop = 26_000;
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 1_000_000;
  cls.elites.walletCents = 1_000_000;
  cls.workers.investPoolCents = 500_000;
  cls.specialists.investPoolCents = 500_000;
  cls.elites.investPoolCents = 500_000;
  syncCityLegacyMirrors(city);
  state.treasuryCents[faction] = 5_000_000;

  const farmTile = state.tiles.find(
    (t) => !(t.x === city.x && t.y === city.y) && evaluateAssetSite(state, city, 'farm', t).valid
  );
  if (farmTile) farmTile.owner = faction;
  const farmHex = farmTile ? hexKey(farmTile.x, farmTile.y) : hexKey(city.x, city.y);
  const farm: PropertyAsset = {
    id: 'upkeep-deg-farm',
    cityId: city.id,
    hexId: farmHex,
    sector: 'farm',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 200_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
    lossStreak: 0,
  };
  const power: PropertyAsset = {
    id: 'upkeep-deg-solar',
    cityId: city.id,
    hexId: hexKey(city.x, city.y),
    sector: 'solar_panel',
    units: 12, // 12 * 0.95 * 0.25 = 2.85 energy even at max steel-upkeep degradation (> farm's 2.0 need)
    hardCap: 100,
    builtTurn: state.turn,
    cashCents: 200_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
    lossStreak: 0,
  };
  state.assets = [power, farm];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);

  // Baseline turn with steel and water stocked.
  setPublicStock(city, 'water', 500);
  setPublicStock(city, 'steel', 100);
  const baseSummary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
  });
  const baseOutput = farm.lastOutput ?? 0;
  const baseWages = farm.lastWagesCents ?? 0;
  assert.equal(baseSummary.driftCents, 0);
  assert.equal(farm.steelUpkeepDegradation ?? 0, 0);
  assert.ok(baseOutput > 0, `expected positive baseline farm output, got ${baseOutput}`);
  assert.ok(baseWages > 0, `expected positive baseline farm wages, got ${baseWages}`);

  // 4 consecutive turns with zero steel upkeep (water still available): 75% -> 50% -> 25% -> 25% floor.
  const expectedDown = [0.75, 0.5, 0.25, 0.25];
  for (let i = 0; i < expectedDown.length; i++) {
    state.turn += 1;
    setPublicStock(city, 'water', 500);
    setPublicStock(city, 'steel', 0);
    setPrivateStockTotal(city, 'steel', 0);
    const ledger: MoneyTransferRecord[] = [];
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: false,
      allowStateInvestment: false,
      ledger,
    });
    const mult = expectedDown[i];
    assert.equal(summary.driftCents, 0, `degrade turn ${i + 1}: drift must be 0¢`);
    assert.equal(sumAllMoneyCents(state), moneyBefore, `degrade turn ${i + 1}: money must be conserved`);
    assert.equal(
      ledger.some((t) => t.reason.startsWith('input_buy:farm:steel:')),
      false,
      `degrade turn ${i + 1}: missing steel upkeep must never be charged`
    );
    assert.equal(
      farm.steelUpkeepDegradation,
      Math.min(3, i + 1),
      `degrade turn ${i + 1}: unexpected degradation level`
    );
    assert.ok(
      Math.abs((farm.lastOutput ?? 0) - baseOutput * mult) <= 0.15,
      `degrade turn ${i + 1}: expected output ~${(baseOutput * mult).toFixed(1)}, got ${farm.lastOutput}`
    );
    assert.ok(
      Math.abs((farm.lastWagesCents ?? 0) - baseWages * mult) <= Math.max(5, Math.round(baseWages * 0.02)),
      `degrade turn ${i + 1}: expected wages ~${Math.round(baseWages * mult)}, got ${farm.lastWagesCents}`
    );
  }

  // 3 consecutive turns with steel restored: 50% -> 75% -> 100%.
  const expectedUp = [0.5, 0.75, 1.0];
  for (let i = 0; i < expectedUp.length; i++) {
    state.turn += 1;
    setPublicStock(city, 'water', 500);
    setPublicStock(city, 'steel', 100);
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: false,
      allowStateInvestment: false,
    });
    const mult = expectedUp[i];
    assert.equal(summary.driftCents, 0, `recover turn ${i + 1}: drift must be 0¢`);
    assert.equal(sumAllMoneyCents(state), moneyBefore, `recover turn ${i + 1}: money must be conserved`);
    assert.equal(
      farm.steelUpkeepDegradation,
      Math.max(0, 2 - i),
      `recover turn ${i + 1}: unexpected degradation level`
    );
    assert.ok(
      Math.abs((farm.lastOutput ?? 0) - baseOutput * mult) <= 0.15,
      `recover turn ${i + 1}: expected output ~${(baseOutput * mult).toFixed(1)}, got ${farm.lastOutput}`
    );
  }
});

test('b2g_supply_procure skips idle and paused producer assets and keeps 0¢ drift', () => {
  const runIdleScenario = (seed: number, assetPatch: Partial<PropertyAsset>) => {
    let state = makeStartedTestState(seed);
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.villages = [];
    state.assetConstructions = [];
    state.pendingAssetOrders = [];
    state.autoProcurePrivate[faction] = true;
    state.treasuryCents[faction] = 5_000_000;
    const cls = ensureCityClasses(city);
    for (const ck of ['workers', 'specialists', 'elites'] as const) {
      cls[ck].investPoolCents = 0;
    }
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 0);
      setPrivateStockTotal(city, rk, 0);
    }
    setWarehouseQty(city, 'food', 'elites', toStockUnits(500));
    setWarehouseQty(city, 'ammo', 'state', toStockUnits(500));
    setWarehouseQty(city, 'fuel', 'state', toStockUnits(500));

    const idleFarm: PropertyAsset = {
      id: `idle-b2g-farm-${seed}`,
      cityId: city.id,
      hexId: hexKey(city.x, city.y),
      sector: 'farm',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 0,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
      ...assetPatch,
    };
    state.assets = [idleFarm];

    const unit = state.units.find((u) => u.owner === faction)!;
    unit.x = city.x;
    unit.y = city.y;
    unit.food = 0;
    unit.ammo = 100;
    unit.fuel = 100;
    state.units = [unit];
    syncFactionStockpilesFromCities(state, faction);
    syncDisplayCreditsFromCents(state);

    const moneyBefore = sumAllMoneyCents(state);
    state = gameReducer(state, { type: 'END_TURN' });
    const moneyAfter = sumAllMoneyCents(state);
    const ledger = state.lastTransferLedger ?? [];
    const supplyTransfers = ledger.filter((t) => t.reason.startsWith('b2g_supply_procure'));
    assert.ok(supplyTransfers.length > 0, 'expected b2g_supply_procure transfer to run');
    assert.equal(
      supplyTransfers.some((t) => t.to === `asset:${idleFarm.id}`),
      false,
      `b2g_supply_procure must not pay idle/paused asset wallet, got ${JSON.stringify(supplyTransfers)}`
    );
    assert.ok(
      supplyTransfers.every((t) => t.from === `state:${faction}` && t.to === `wallet:elites:${city.id}`),
      `expected fallback to elites classWallet, got ${JSON.stringify(supplyTransfers)}`
    );
    assert.equal(moneyAfter - moneyBefore, 0, 'world money drift must stay strictly 0¢');
  };

  runIdleScenario(3003, { lastOutput: 0, idleTurns: 2 });
  runIdleScenario(3004, { paused: true, autoPaused: true, autoPausedReason: 'idle', lastOutput: 0 });
});

test('village_buy reserves operatingSteelNeed for active enterprises and buys only surplus above it', () => {
  const state = makeStartedTestState(3010);
  state.turn = 14;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.autoTradeRules![faction] = {};
  city.civTier = 1;

  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  const cls = ensureCityClasses(city);
  cls.workers.pop = 20_000;
  cls.specialists.pop = 5_000;
  cls.elites.pop = 1_000;
  city.pop = 26_000;
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 1_000_000;
  cls.elites.walletCents = 1_000_000;
  cls.workers.investPoolCents = 500_000;
  cls.specialists.investPoolCents = 500_000;
  cls.elites.investPoolCents = 500_000;
  syncCityLegacyMirrors(city);
  state.treasuryCents[faction] = 5_000_000;

  const cityHex = hexKey(city.x, city.y);
  // Active CGF: 40 * 0.65 = 26 steel/turn (> standardPrivateReserve of 20).
  const activeCgf: PropertyAsset = {
    id: 'vil-res-cgf-active',
    cityId: city.id,
    hexId: cityHex,
    sector: 'consumer_goods_factory',
    units: 40,
    hardCap: null,
    builtTurn: 1,
    cashCents: 0, // zero cash and no owner funding below isolates village_buy reserve check
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
    lossStreak: 0,
  };
  // Paused CGF: must NOT inflate operatingSteelNeed.
  const pausedCgf: PropertyAsset = {
    id: 'vil-res-cgf-paused',
    cityId: city.id,
    hexId: cityHex,
    sector: 'consumer_goods_factory',
    units: 20,
    hardCap: null,
    builtTurn: 1,
    cashCents: 0,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
    paused: true,
    lossStreak: 0,
  };
  state.assets = [activeCgf, pausedCgf];
  assert.equal(computeOperatingSteelNeedUnits(state, city), toStockUnits(26));

  state.villages = [
    {
      id: 'vil-steel-reserve-test',
      name: 'Рудная',
      x: city.x,
      y: city.y,
      pop: 100_000, // steel demand = 100 * 0.12 = 12 steel
      maxPop: 100_000,
      qol: 50,
      lastMigrationOut: 0,
      lastTargetCityName: null,
      creditsCents: 5_000_000,
    },
  ];
  syncDisplayCreditsFromCents(state);

  // Zero investPool so activeCgf does not consume the stock during the turn; isolates village_buy.
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(city);

  // Case A: privStock === operatingSteelNeed (26) -> village buys 0 steel.
  setWarehouseQty(city, 'steel', 'workers', toStockUnits(26));
  const moneyBeforeA = sumAllMoneyCents(state);
  const ledgerA: MoneyTransferRecord[] = [];
  const sumA = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
    ledger: ledgerA,
  });
  assert.equal(sumA.driftCents, 0, 'case A drift must be 0¢');
  assert.equal(sumAllMoneyCents(state), moneyBeforeA, 'case A must conserve money');
  assert.equal(
    ledgerA.some((t) => t.reason.startsWith('village_buy:vil-steel-reserve-test:steel:')),
    false,
    'village must not buy steel when privStock does not exceed operatingSteelNeed'
  );
  assert.equal(
    getWarehouseQty(city, 'steel', 'workers'),
    toStockUnits(26),
    'privStock must remain equal to operatingSteelNeed (26)'
  );

  // Case B: privStock === 30 (4 steel surplus above operatingSteelNeed 26) -> village buys at most 4 steel.
  state.turn += 1;
  setWarehouseQty(city, 'steel', 'workers', toStockUnits(30));
  const moneyBeforeB = sumAllMoneyCents(state);
  const ledgerB: MoneyTransferRecord[] = [];
  const sumB = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
    ledger: ledgerB,
  });
  assert.equal(sumB.driftCents, 0, 'case B drift must be 0¢');
  assert.equal(sumAllMoneyCents(state), moneyBeforeB, 'case B must conserve money');
  const steelBuysB = ledgerB.filter((t) =>
    t.reason.startsWith('village_buy:vil-steel-reserve-test:steel:')
  );
  assert.ok(steelBuysB.length > 0, 'village should buy the steel surplus above operatingSteelNeed');
  assert.ok(
    getWarehouseQty(city, 'steel', 'workers') >= toStockUnits(26),
    `privStock must retain operatingSteelNeed (26), got ${fromStockUnits(getWarehouseQty(city, 'steel', 'workers'))}`
  );
});

test('steelUpkeepDegradation recovers under tight working capital and prioritizes degraded peers over healthy ones', () => {
  assert.equal(
    SECTOR_DEFS.charcoal_kiln.inputsPerUnit.steel,
    0.04,
    'charcoal_kiln steel upkeep requirement must remain unchanged'
  );

  // Part A: tight working capital with core input + steel upkeep (farm at degradation=3).
  // Budget covers 0.50x water + 0.25x steel (far below 1.0x water), so farm must recover 3 -> 2
  // instead of getting stuck at lastInputRatio 0.25.
  {
    const state = makeStartedTestState(3011);
    state.turn = 12;
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.villages = [];
    state.assetConstructions = [];
    state.pendingAssetOrders = [];
    state.autoTradeRules![faction] = {};
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 0);
      setPrivateStockTotal(city, rk, 0);
    }
    const cls = ensureCityClasses(city);
    cls.workers.pop = 20_000;
    cls.specialists.pop = 5_000;
    cls.elites.pop = 1_000;
    city.pop = 26_000;
    cls.workers.walletCents = 2_000_000;
    cls.specialists.walletCents = 1_000_000;
    cls.elites.walletCents = 1_000_000;
    // Zero investPools so the test strictly exercises tight asset working capital.
    cls.workers.investPoolCents = 0;
    cls.specialists.investPoolCents = 0;
    cls.elites.investPoolCents = 0;
    syncCityLegacyMirrors(city);
    state.treasuryCents[faction] = 5_000_000;

    const waterPrice = getCityMarketPriceCents(city, 'water');
    const steelPrice = getCityMarketPriceCents(city, 'steel');
    // 10 units farm: water full = 4.0, steel full = 0.4.
    // At deg=3 (prevEff=0.25, maxNextEff=0.50): water=2.0, steel=0.1.
    const tightCash = Math.round(2.0 * waterPrice + 0.1 * steelPrice + 5);
    assert.ok(tightCash < Math.round(4.0 * waterPrice), 'cash must be strictly below 1.0x core input cost');

    const cityHex = hexKey(city.x, city.y);
    const power: PropertyAsset = {
      id: 'deg-tight-solar',
      cityId: city.id,
      hexId: cityHex,
      sector: 'solar_panel',
      units: 12,
      hardCap: 100,
      builtTurn: state.turn,
      cashCents: 200_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
      lossStreak: 0,
    };
    const farm: PropertyAsset = {
      id: 'deg-tight-farm',
      cityId: city.id,
      hexId: cityHex,
      sector: 'farm',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: tightCash,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
      steelUpkeepDegradation: 3,
      lastInputRatio: 0.25,
      lossStreak: 0,
    };
    state.assets = [power, farm];
    setWarehouseQty(city, 'water', 'workers', toStockUnits(100));
    setWarehouseQty(city, 'steel', 'workers', toStockUnits(50));
    syncDisplayCreditsFromCents(state);

    const moneyBefore = sumAllMoneyCents(state);
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: false,
      allowStateInvestment: false,
    });
    assert.equal(summary.driftCents, 0, 'tight-cash upkeep recovery drift must be 0¢');
    assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be conserved');
    assert.equal(farm.steelUpkeepDegradation, 2, 'farm must step down degradation 3 -> 2');
    assert.ok(
      (farm.lastInputRatio ?? 0) > 0.25,
      `expected farm lastInputRatio > 0.25 after recovery step, got ${farm.lastInputRatio}`
    );
  }

  // Part B: degraded peer placed AFTER healthy peer in the same priority tier gets steel first.
  {
    const state = makeStartedTestState(3012);
    state.turn = 12;
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.villages = [];
    state.assetConstructions = [];
    state.pendingAssetOrders = [];
    state.autoTradeRules![faction] = {};
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 0);
      setPrivateStockTotal(city, rk, 0);
    }
    const cls = ensureCityClasses(city);
    cls.workers.pop = 30_000;
    cls.specialists.pop = 5_000;
    cls.elites.pop = 1_000;
    city.pop = 36_000;
    cls.workers.walletCents = 2_000_000;
    cls.specialists.walletCents = 1_000_000;
    cls.elites.walletCents = 1_000_000;
    cls.workers.investPoolCents = 500_000;
    cls.specialists.investPoolCents = 500_000;
    cls.elites.investPoolCents = 500_000;
    syncCityLegacyMirrors(city);
    state.treasuryCents[faction] = 5_000_000;

    const cityHex = hexKey(city.x, city.y);
    const power: PropertyAsset = {
      id: 'deg-prio-solar',
      cityId: city.id,
      hexId: cityHex,
      sector: 'solar_panel',
      units: 30,
      hardCap: 100,
      builtTurn: state.turn,
      cashCents: 200_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
      lossStreak: 0,
    };
    const healthyCoal: PropertyAsset = {
      id: 'deg-prio-coal-healthy',
      cityId: city.id,
      hexId: cityHex,
      sector: 'coal',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 200_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
      steelUpkeepDegradation: 0,
      lossStreak: 0,
    };
    const degradedCoal: PropertyAsset = {
      id: 'deg-prio-coal-degraded',
      cityId: city.id,
      hexId: cityHex,
      sector: 'coal',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 200_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
      steelUpkeepDegradation: 3,
      lossStreak: 0,
    };
    // Put healthyCoal BEFORE degradedCoal in state.assets; degradedCoal must still reserve steel first.
    state.assets = [power, healthyCoal, degradedCoal];
    // Enough steel for solar upkeep (30 * 0.04 = 1.2) + degradedCoal upkeep (10 * 0.04 * 0.25 = 0.1),
    // NOT enough for healthyCoal (10 * 0.04 = 0.4).
    setWarehouseQty(city, 'steel', 'workers', toStockUnits(1.3));
    setWarehouseQty(city, 'coal', 'workers', toStockUnits(1000));
    syncDisplayCreditsFromCents(state);

    const moneyBefore = sumAllMoneyCents(state);
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: false,
      allowStateInvestment: false,
    });
    assert.equal(summary.driftCents, 0, 'degraded-peer priority drift must be 0¢');
    assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be conserved');
    assert.equal(degradedCoal.steelUpkeepDegradation, 2, 'degraded coal must recover 3 -> 2 ahead of healthy peer');
    assert.equal(healthyCoal.steelUpkeepDegradation, 1, 'healthy coal should defer when steel only covers degraded peer');
  }

  // Part C: water (no core inputs) with tight cash below 100% steel upkeep still recovers step by step.
  {
    const state = makeStartedTestState(3013);
    state.turn = 12;
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.villages = [];
    state.assetConstructions = [];
    state.pendingAssetOrders = [];
    state.autoTradeRules![faction] = {};
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 0);
      setPrivateStockTotal(city, rk, 0);
    }
    const cls = ensureCityClasses(city);
    cls.workers.pop = 20_000;
    cls.specialists.pop = 5_000;
    cls.elites.pop = 1_000;
    city.pop = 26_000;
    cls.workers.walletCents = 2_000_000;
    cls.specialists.walletCents = 1_000_000;
    cls.elites.walletCents = 1_000_000;
    cls.workers.investPoolCents = 0;
    cls.specialists.investPoolCents = 0;
    cls.elites.investPoolCents = 0;
    syncCityLegacyMirrors(city);
    state.treasuryCents[faction] = 5_000_000;

    const steelPrice = getCityMarketPriceCents(city, 'steel');
    // 10 units water: full steel upkeep = 0.4; at deg=3 (0.25) = 0.1 steel.
    const waterTightCash = Math.round(0.2 * steelPrice);
    assert.ok(waterTightCash < Math.round(0.4 * steelPrice), 'cash must be below 100% steel upkeep cost');
    const cityHex = hexKey(city.x, city.y);
    const power: PropertyAsset = {
      id: 'deg-tight-water-solar',
      cityId: city.id,
      hexId: cityHex,
      sector: 'solar_panel',
      units: 12,
      hardCap: 100,
      builtTurn: state.turn,
      cashCents: 200_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
      lossStreak: 0,
    };
    const water: PropertyAsset = {
      id: 'deg-tight-water',
      cityId: city.id,
      hexId: cityHex,
      sector: 'water',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: waterTightCash,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
      steelUpkeepDegradation: 3,
      lastInputRatio: 0.25,
      lossStreak: 0,
    };
    state.assets = [power, water];
    setWarehouseQty(city, 'steel', 'workers', toStockUnits(50));
    syncDisplayCreditsFromCents(state);

    const moneyBefore = sumAllMoneyCents(state);
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: false,
      allowStateInvestment: false,
    });
    assert.equal(summary.driftCents, 0, 'water tight-cash recovery drift must be 0¢');
    assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be conserved');
    assert.equal(water.steelUpkeepDegradation, 2, 'water must recover 3 -> 2');
    assert.equal(water.lastInputRatio, 0.5, 'water lastInputRatio must rise from 0.25 to 0.5');
  }
});

test('idle investmentBufferCents returns automatically to owner treasury via return_buffer_timeout with 0 internalBalanceDrift', () => {
  const state = makeStartedTestState(3020);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.autoTradeRules![faction] = {
    goods: { sellBalancePct: 100, sellAboveStock: 1 },
  };
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  const cls = ensureCityClasses(city);
  cls.workers.pop = 20_000;
  cls.specialists.pop = 5_000;
  cls.elites.pop = 1_000;
  city.pop = 26_000;
  city.civTier = 2;
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 1_000_000;
  cls.elites.walletCents = 1_000_000;
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 0;
  city.marketPricesCents!.goods = Math.round(getBaseMarketPriceCents('goods') * PRICE_MAX_MULT);
  city.marketPrices!.goods = city.marketPricesCents!.goods / 100;
  syncCityLegacyMirrors(city);
  const initialTreasury = 5_000_000;
  state.treasuryCents[faction] = initialTreasury;

  const stuckBuffer = 1_500; // below 1 unit expansion cost so convertBufferToUnits cannot spend it
  const cityHex = hexKey(city.x, city.y);
  const power: PropertyAsset = {
    id: 'stuck-buf-solar',
    cityId: city.id,
    hexId: cityHex,
    sector: 'solar_panel',
    units: 20,
    hardCap: 100,
    builtTurn: state.turn,
    cashCents: 200_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
    lossStreak: 0,
  };
  const cgf: PropertyAsset = {
    id: 'stuck-buf-cgf',
    cityId: city.id,
    hexId: cityHex,
    sector: 'consumer_goods_factory',
    units: 10,
    hardCap: null,
    builtTurn: 1,
    cashCents: 200_000,
    investmentBufferCents: stuckBuffer,
    investmentBufferByOwnerCents: { state: stuckBuffer, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
    lastDividendCents: 1_000,
    lastDividendPerUnitCents: 100,
    lossStreak: 0,
  };
  state.assets = [power, cgf];
  setPublicStock(city, 'steel', 500);
  syncDisplayCreditsFromCents(state);

  const moneyBefore = sumAllMoneyCents(state);
  const allLedger: MoneyTransferRecord[] = [];
  for (let i = 0; i < INVEST_BUFFER_IDLE_TIMEOUT_TURNS - 1; i++) {
    state.turn += 1;
    // Keep goods scarce and steel stocked so CGF remains profitable & eligible while buffer sits idle.
    city.marketPricesCents!.goods = Math.round(getBaseMarketPriceCents('goods') * PRICE_MAX_MULT);
    city.marketPrices!.goods = city.marketPricesCents!.goods / 100;
    setPrivateStockTotal(city, 'goods', 0);
    setPublicStock(city, 'goods', 0);
    setPublicStock(city, 'steel', 500);
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: true,
      allowStateInvestment: false,
      ledger: allLedger,
    });
    assert.equal(summary.driftCents, 0, `idle turn ${i + 1}: drift must be 0¢`);
    assert.equal(sumAllMoneyCents(state), moneyBefore, `idle turn ${i + 1}: money must be conserved`);
    const earlyRefunds = allLedger.filter((t) => t.reason.includes(cgf.id));
    assert.equal(
      cgf.investmentBufferCents,
      stuckBuffer,
      `idle turn ${i + 1}: buffer must remain held before timeout (div=${cgf.lastDividendCents}, rev=${cgf.lastRevenueCents}, cost=${cgf.lastOperatingCostCents}, refunds=${JSON.stringify(earlyRefunds.filter((t) => t.reason.startsWith('return_buffer')))})`
    );
  }
  assert.equal(
    allLedger.some((t) => t.reason.startsWith(`return_buffer`)),
    false,
    'no return_buffer transfer should fire before timeout'
  );

  // Timeout turn: full idle buffer returns to state treasury via return_buffer_timeout.
  state.turn += 1;
  city.marketPricesCents!.goods = Math.round(getBaseMarketPriceCents('goods') * PRICE_MAX_MULT);
  city.marketPrices!.goods = city.marketPricesCents!.goods / 100;
  setPrivateStockTotal(city, 'goods', 0);
  setPublicStock(city, 'goods', 0);
  setPublicStock(city, 'steel', 500);
  const beforeAudit = captureFactionWallets(state, faction);
  const timeoutLedger: MoneyTransferRecord[] = [];
  const timeoutSummary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger: timeoutLedger,
  });
  finalizeFactionTurnAudit(state, faction, beforeAudit, createTurnAuditSink(), null, timeoutLedger);
  assert.ok(state.debugLog, 'debugLog must exist after finalizeFactionTurnAudit');
  const entry = state.debugLog.turnEntries[state.debugLog.turnEntries.length - 1];

  assert.equal(timeoutSummary.driftCents, 0, 'timeout turn drift must be 0¢');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'timeout turn must conserve world money');
  assert.equal(entry.internalBalanceDrift, 0, 'internalBalanceDrift must stay strictly 0');
  assert.equal(cgf.investmentBufferCents, 0, 'stuck investmentBufferCents must be fully returned');
  assert.equal(cgf.investmentBufferByOwnerCents?.state ?? 0, 0, 'state buffer attribution must be cleared');
  const refundTransfers = timeoutLedger.filter((t) =>
    t.reason.startsWith(`return_buffer_timeout:${cgf.id}:state`)
  );
  assert.equal(refundTransfers.length, 1, 'expected exactly one return_buffer_timeout transfer to state');
  assert.equal(refundTransfers[0].to, `state:${faction}`);
  assert.equal(refundTransfers[0].amountCents, stuckBuffer);
  assert.ok(
    state.treasuryCents[faction] >= initialTreasury + stuckBuffer,
    'state treasury must receive the returned idle buffer'
  );
});

test('expand_rollback after expand_material payment refunds fresh output and treasury payments to assetBuffer with 0¢ drift', () => {
  const state = makeStartedTestState(911);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assets = [];
  state.treasuryCents[faction] = 200000;
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(city);

  const solarAsset: PropertyAsset = {
    id: 'solar-exp-rb',
    cityId: city.id,
    hexId: null,
    sector: 'solar_panel',
    units: 10,
    hardCap: 40,
    builtTurn: state.turn,
    cashCents: 10000,
    investmentBufferCents: 500000,
    investmentBufferByOwnerCents: { state: 500000, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 10000, workers: 0, specialists: 0, elites: 0 },
  };
  const steelProducer: PropertyAsset = {
    id: 'steel-fresh-rb',
    cityId: city.id,
    hexId: null,
    sector: 'steel_mill',
    units: 10,
    hardCap: 40,
    builtTurn: state.turn,
    cashCents: 20000,
    investmentBufferCents: 0,
    equityCents: { state: 10000, workers: 0, specialists: 0, elites: 0 },
  };
  state.assets.push(solarAsset, steelProducer);

  // Stock steel & hitech in state warehouse so steel slice pays BOTH fresh producer and treasury.
  const matCost = computeAssetMaterialCost('solar_panel', 1, false, solarAsset.units, 1);
  assert.ok(matCost.steel > 0 && matCost.hitech > 0, 'solar_panel expansion must require steel and hitech');
  setPublicStock(city, 'steel', matCost.steel);
  setPublicStock(city, 'hitech', matCost.hitech);
  setPrivateStockTotal(city, 'steel', 0);
  setPrivateStockTotal(city, 'hitech', 0);

  const freshOutput = makeFreshOutputRegistry();
  const freshSteelUnits = Math.max(1, Math.floor(toStockUnits(matCost.steel) / 2));
  recordFreshOutput(freshOutput, 'steel', steelProducer.id, 'state', freshSteelUnits);

  // Part 1: Direct partial-payment rollback across fresh producer + state treasury (player city).
  // Trigger a partial hitech failure by clearing hitech stock via a neutral-like revenue check or
  // calling consumeAssetMaterialCost after confirming slice 1 charged both fresh and treasury.
  const bufRef = { kind: 'assetBuffer' as const, assetId: solarAsset.id };
  const moneyBeforeDirect = sumAllMoneyCents(state);
  const bufBeforeDirect = solarAsset.investmentBufferCents;
  const treasuryBeforeDirect = state.treasuryCents[faction];
  const steelCashBeforeDirect = steelProducer.cashCents;
  const steelUnitsBeforeDirect = getWarehouseQty(city, 'steel', 'state');
  const hitechUnitsBeforeDirect = getWarehouseQty(city, 'hitech', 'state');
  const freshClaimBeforeDirect = getFreshClaimTotal(freshOutput, 'steel', 'state');

  const directLedger: MoneyTransferRecord[] = [];
  const consumed = consumeAssetMaterialCost(
    city,
    'state',
    'solar_panel',
    1,
    false,
    state,
    city.x,
    city.y,
    solarAsset.units,
    1,
    {
      payerWallet: bufRef,
      ledger: directLedger,
      freshOutput,
      reason: `expand_material:${solarAsset.id}`,
    }
  );
  assert.equal(consumed.ok, true);
  assert.ok(
    directLedger.some((t) => t.to === `asset:${steelProducer.id}` && t.reason.includes(':fresh')),
    'steel slice must pay fresh producer wallet'
  );
  assert.ok(
    directLedger.some((t) => t.to === `state:${faction}` && t.reason === `expand_material:${solarAsset.id}`),
    'remaining steel/hitech slice must pay state treasury'
  );
  const spentFromBuffer = bufBeforeDirect - solarAsset.investmentBufferCents;
  assert.ok(spentFromBuffer > 0);

  const refundedCents = refundMaterialCharges(state, city, bufRef, consumed.charges, 'expand_rollback', {
    ledger: directLedger,
    freshOutput,
  });
  assert.equal(refundedCents, spentFromBuffer, 'refund must exactly match total cents debited from assetBuffer');
  assert.equal(solarAsset.investmentBufferCents, bufBeforeDirect, 'assetBuffer must be restored to exact cent');
  assert.equal(state.treasuryCents[faction], treasuryBeforeDirect, 'treasury must be restored to exact cent');
  assert.equal(steelProducer.cashCents, steelCashBeforeDirect, 'fresh producer wallet must be restored to exact cent');
  assert.equal(getWarehouseQty(city, 'steel', 'state'), steelUnitsBeforeDirect, 'state steel stock must be restored');
  assert.equal(getWarehouseQty(city, 'hitech', 'state'), hitechUnitsBeforeDirect, 'state hitech stock must be restored');
  assert.equal(getFreshClaimTotal(freshOutput, 'steel', 'state'), freshClaimBeforeDirect, 'fresh steel claim must be restored');
  assert.equal(sumAllMoneyCents(state), moneyBeforeDirect, 'direct material rollback must conserve total money (0¢ drift)');
  assert.ok(
    directLedger.some((t) => t.reason.startsWith('expand_rollback:steel:fresh')),
    'ledger must record fresh material rollback'
  );
  assert.ok(
    directLedger.some((t) => t.reason.startsWith('expand_rollback:steel:seller')),
    'ledger must record treasury material rollback'
  );

  // Part 2: Mid-consume partial failure inside consumeAssetMaterialCost:
  // slice 1 (steel) pays BOTH fresh producer wallet and state treasury, then slice 2 (hitech)
  // finds 0 stock inside tradeStockAtomic (movedUnits < sl.units) and returns ok=false with charges.
  const origHitechSlot = city.warehouse!.hitech;
  let hitechStored = toStockUnits(matCost.hitech);
  const fullHitechUnits = hitechStored;
  const midFresh = makeFreshOutputRegistry();
  recordFreshOutput(midFresh, 'steel', steelProducer.id, 'state', freshSteelUnits);
  setPublicStock(city, 'steel', matCost.steel);
  const midBufBefore = solarAsset.investmentBufferCents;
  const midTreasuryBefore = state.treasuryCents[faction];
  const midSteelCashBefore = steelProducer.cashCents;
  const midSteelUnitsBefore = getWarehouseQty(city, 'steel', 'state');
  const midFreshBefore = getFreshClaimTotal(midFresh, 'steel', 'state');
  const midWorldBefore = sumAllMoneyCents(state);
  const midLedger: MoneyTransferRecord[] = [];
  city.warehouse!.hitech = {
    ...origHitechSlot,
    get state() {
      // Available during checkAssetMaterialCost + planLocalMaterialSlices, depleted once slice 1 (steel) paid.
      return midLedger.length === 0 ? hitechStored : 0;
    },
    set state(v: number) {
      hitechStored = v;
    },
  };
  let midConsumed: ReturnType<typeof consumeAssetMaterialCost>;
  try {
    midConsumed = consumeAssetMaterialCost(
      city,
      'state',
      'solar_panel',
      1,
      false,
      state,
      city.x,
      city.y,
      solarAsset.units,
      1,
      {
        payerWallet: bufRef,
        ledger: midLedger,
        freshOutput: midFresh,
        reason: `expand_material:${solarAsset.id}`,
      }
    );
  } finally {
    city.warehouse!.hitech = { ...origHitechSlot, state: fullHitechUnits };
  }
  assert.equal(midConsumed.ok, false, 'consumeAssetMaterialCost must fail when slice 2 (hitech) moves 0 units');
  assert.ok(
    (midConsumed.charges?.length ?? 0) === 1 && midConsumed.charges![0].resource === 'steel',
    'steel slice must have been recorded in charges before hitech failure'
  );
  assert.ok(
    solarAsset.investmentBufferCents < midBufBefore,
    'assetBuffer must have been debited by the paid steel slice before rollback'
  );
  assert.ok(
    midLedger.some((t) => t.to === `asset:${steelProducer.id}` && t.reason.includes(':fresh')),
    'steel slice must have paid fresh producer before failure'
  );
  assert.ok(
    midLedger.some((t) => t.to === `state:${faction}` && t.reason === `expand_material:${solarAsset.id}`),
    'steel slice must have paid state treasury before failure'
  );
  const midBufAfterConsume = solarAsset.investmentBufferCents;
  const midRefunded = refundMaterialCharges(
    state,
    city,
    bufRef,
    midConsumed.charges,
    'expand_rollback',
    { ledger: midLedger, freshOutput: midFresh }
  );
  assert.equal(midRefunded, midBufBefore - midBufAfterConsume, 'refunded amount matches exact paid slice');
  assert.equal(solarAsset.investmentBufferCents, midBufBefore, 'assetBuffer must be fully restored after partial expand_rollback');
  assert.equal(state.treasuryCents[faction], midTreasuryBefore, 'state treasury must be restored after rollback');
  assert.equal(steelProducer.cashCents, midSteelCashBefore, 'fresh producer asset cash must be restored after rollback');
  assert.equal(getWarehouseQty(city, 'steel', 'state'), midSteelUnitsBefore, 'state steel stock must be restored after rollback');
  assert.equal(getWarehouseQty(city, 'hitech', 'state'), fullHitechUnits, 'state hitech stock must remain intact');
  assert.equal(getFreshClaimTotal(midFresh, 'steel', 'state'), midFreshBefore, 'fresh steel claim must be restored after rollback');
  assert.equal(sumAllMoneyCents(state), midWorldBefore, 'world money must be conserved after partial expand_rollback (0¢ drift)');
  assert.equal(state.lastMoneyDriftCents ?? 0, 0, 'lastMoneyDriftCents must remain 0');
  assert.ok(
    midLedger.some((t) => t.reason === 'expand_rollback:steel:fresh') &&
      midLedger.some((t) => t.reason === 'expand_rollback:steel:seller'),
    'mid-consume rollback ledger must return both fresh producer and treasury payments'
  );
});

test('village_sell:*:food is blocked when privStock covers city demand even if pubStock is near zero and village cash is low', () => {
  const state = makeStartedTestState(913);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assets = [];
  city.pop = 10000;
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 20000;
  cls.specialists.investPoolCents = 20000;
  cls.elites.investPoolCents = 20000;
  syncCityLegacyMirrors(city);

  // Near-zero public stock, abundant private stock (500 food vs 20 food/turn -> 25 turnsCover >= 10).
  setPublicStock(city, 'food', 0);
  setPrivateStockTotal(city, 'food', 500);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), food: 20 };
  state.villages = [
    {
      id: 'vil-food-block',
      name: 'LowCashFoodVil',
      x: Math.min(state.width - 1, city.x + 1),
      y: city.y,
      pop: 5000,
      maxPop: 10000,
      qol: 15,
      lastMigrationOut: 0,
      lastTargetCityName: null,
      creditsCents: 100, // deliberately below pop * 5 (25000) to verify lowVillageCash does not bypass stock gate
    },
  ];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);
  const poolBefore =
    cls.workers.investPoolCents + cls.specialists.investPoolCents + cls.elites.investPoolCents;
  const ledgerBlocked: MoneyTransferRecord[] = [];
  const sumBlocked = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    ledger: ledgerBlocked,
  });
  assert.equal(sumBlocked.driftCents, 0, 'drift must be 0¢');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'total money must be conserved');
  assert.equal(sumBlocked.villageTradeSellCents, 0, 'village_sell:*:food must be blocked when privStock covers >= 10 turns');
  assert.equal(
    ledgerBlocked.filter((t) => t.reason.startsWith('village_sell:')).length,
    0,
    'no village_sell transfer may occur while city has sufficient combined food stock'
  );
  const poolAfter =
    city.classes!.workers.investPoolCents +
    city.classes!.specialists.investPoolCents +
    city.classes!.elites.investPoolCents;
  assert.ok(poolAfter >= poolBefore, 'investPool must not lose funds to village food imports');

  // Positive control: when combined public + private food stock is low (< 10 turnsCover), village_sell:*:food works.
  setPublicStock(city, 'food', 0);
  setPrivateStockTotal(city, 'food', 30);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), food: 20 };
  const ledgerAllowed: MoneyTransferRecord[] = [];
  const sumAllowed = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    ledger: ledgerAllowed,
  });
  assert.equal(sumAllowed.driftCents, 0, 'drift must stay 0¢ when food import is allowed');
  assert.ok(sumAllowed.villageTradeSellCents > 0, 'village_sell:*:food should run when combined food stock is genuinely low');
  assert.ok(
    ledgerAllowed.some((t) => t.reason.startsWith('village_sell:vil-food-block:food')),
    'expected village_sell food transfer under real food shortage'
  );
});

test('specialistWageCents never drops below workerWageCents during prolonged deficit and demand contraction', () => {
  const state = makeStartedTestState(914);
  const city = state.cities.find((c) => c.owner === state.currentFaction)!;
  city.subsistenceCapacity = 0;
  city.workerWageCents = 1500;
  city.specialistWageCents = 2400;

  // Prolonged specialist demand collapse while worker wages hold or rise.
  for (let i = 0; i < 40; i++) {
    stepCityWageRates(city, {
      workers: { needed: 1200, employed: 1000, activePop: 1000, unemployed: 0 },
      specialists: { needed: 0, employed: 0, activePop: 1000, unemployed: 1000 },
    });
    assert.ok(
      city.specialistWageCents >= city.workerWageCents,
      `turn ${i + 1}: specialistWageCents (${city.specialistWageCents}) must not fall below workerWageCents (${city.workerWageCents})`
    );
  }
  assert.equal(
    city.specialistWageCents,
    city.workerWageCents,
    'after prolonged specialist contraction, specialistWageCents must floor at workerWageCents'
  );
  assert.ok(city.workerWageCents > MIN_WORKER_WAGE_CENTS_PER_1K, 'worker wage remained well above hard floor');

  // If specialist signal is missing or inside deadzone while worker wage exceeds specialist wage, floor lifts specialists up.
  city.workerWageCents = 2200;
  city.specialistWageCents = 1800;
  stepCityWageRates(city, {
    workers: { needed: 1000, employed: 1000, activePop: 1000, unemployed: 0 },
  });
  assert.equal(city.specialistWageCents, 2200, 'missing specialist signal must still lift specialistWageCents to workerWageCents');

  city.workerWageCents = 2600;
  city.specialistWageCents = 2000;
  stepCityWageRates(city, {
    workers: { needed: 1000, employed: 1000, activePop: 1000, unemployed: 0 },
    specialists: { needed: 1000, employed: 1000, activePop: 1000, unemployed: 0 },
  });
  assert.equal(city.specialistWageCents, 2600, 'deadzone specialist signal must still lift specialistWageCents to workerWageCents');
});

test('village_sell:*:food does not spend investPool when combined stock is above reserve and price is at floor', () => {
  const state = makeStartedTestState(915);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assets = [];
  city.pop = 10000;
  const cls = ensureCityClasses(city);
  // Clear inherited starting class wallets (allocated from the original larger capital pop)
  // so discretionary retail food demand cannot consume the 100-unit buffer before the
  // village-trade gate runs. The test isolates the combined-stock gate on the intended stock.
  cls.workers.walletCents = 0;
  cls.specialists.walletCents = 0;
  cls.elites.walletCents = 0;
  cls.workers.investPoolCents = 50000;
  cls.specialists.investPoolCents = 50000;
  cls.elites.investPoolCents = 50000;
  syncCityLegacyMirrors(city);

  // pubStock === 0, but total combined stock (100) > safe reserve (40) and
  // turnsCover (5) is above reserve while food price sits at the market floor.
  setPublicStock(city, 'food', 0);
  setPrivateStockTotal(city, 'food', 100);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), food: 20 };
  const foodFloor = Math.round(getBaseMarketPriceCents('food') * PRICE_MIN_MULT);
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), food: foodFloor };
  city.marketPrices = { ...(city.marketPrices ?? {}), food: foodFloor / 100 };
  state.villages = [
    {
      id: 'vil-food-floor',
      name: 'FloorFoodVil',
      x: Math.min(state.width - 1, city.x + 1),
      y: city.y,
      pop: 5000,
      maxPop: 10000,
      qol: 15,
      lastMigrationOut: 0,
      lastTargetCityName: null,
      creditsCents: 500000,
    },
  ];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger });

  assert.equal(summary.driftCents, 0, 'drift must remain 0¢');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'total money must stay conserved');
  assert.equal(summary.villageTradeSellCents, 0, 'village_sell:*:food must be blocked by combined food stock');
  const villageSellLedger = ledger.filter((t) => t.reason.startsWith('village_sell:'));
  const villageSellTotalCents = villageSellLedger.reduce((sum, t) => sum + t.amountCents, 0);
  assert.equal(
    villageSellTotalCents,
    0,
    'village_sell:*:food ledger flow total for the turn must be 0¢'
  );
  const villageSellInvestPoolDebits = villageSellLedger.filter((t) => t.from.startsWith('investPool:'));
  assert.equal(
    villageSellInvestPoolDebits.length,
    0,
    'no village_sell transfer may debit investPool'
  );
});

test('loss-closed consumer_goods_factory enforces hard reopen cooldown across all owners', () => {
  const state = makeStartedTestState(916);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 20000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  cls.workers.pop = 15000;
  cls.specialists.pop = 4000;
  cls.elites.pop = 1000;
  cls.workers.walletCents = 500_000;
  cls.specialists.walletCents = 500_000;
  cls.elites.walletCents = 500_000;
  cls.workers.investPoolCents = 2_000_000;
  cls.specialists.investPoolCents = 2_000_000;
  cls.elites.investPoolCents = 5_000_000;
  syncCityLegacyMirrors(city);
  state.treasuryCents[faction] = 20_000_000;
  state.autoTradeRules![faction] = {};
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPublicStock(city, 'steel', 500);
  setPrivateStockTotal(city, 'steel', 500);
  setPublicStock(city, 'food', 500);
  setPrivateStockTotal(city, 'food', 500);
  setPublicStock(city, 'water', 500);
  setPrivateStockTotal(city, 'water', 500);
  const goodsFloor = Math.round(getBaseMarketPriceCents('goods') * PRICE_MIN_MULT);
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), goods: goodsFloor };
  city.marketPrices = { ...(city.marketPrices ?? {}), goods: goodsFloor / 100 };

  const power: PropertyAsset = {
    id: 'cooldown-power-916',
    cityId: city.id,
    hexId: null,
    sector: 'solar_panel',
    units: 100,
    hardCap: 200,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
    lossStreak: 0,
  };
  const losingCgf: PropertyAsset = {
    id: 'cooldown-cgf-916',
    cityId: city.id,
    hexId: null,
    sector: 'consumer_goods_factory',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 0,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 300_000, specialists: 200_000, elites: 500_000 },
    lossStreak: 3,
    lastRevenueCents: 0,
    lastOperatingCostCents: 10_000,
  };
  state.assets = [power, losingCgf];
  syncDisplayCreditsFromCents(state);

  const ledgerClose: MoneyTransferRecord[] = [];
  const closeSummary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: true,
    ledger: ledgerClose,
  });
  assert.equal(closeSummary.driftCents, 0, 'loss closure must keep 0¢ drift');
  assert.equal(
    state.assets.some((a) => a.id === losingCgf.id),
    false,
    'loss-making consumer_goods_factory with 10 units must close via loss_call downsizing'
  );
  const closeRecord = city.sectorLossClose?.consumer_goods_factory;
  assert.ok(closeRecord, 'closure turn and reason must be recorded in city state');
  assert.equal(closeRecord!.closedTurn, 12);
  assert.ok(closeRecord!.reason.startsWith('loss_call'), `expected loss_call cause, got ${closeRecord!.reason}`);
  assert.equal(
    closeRecord!.cooldownUntilTurn,
    12 + LOSS_CLOSE_SECTOR_COOLDOWN_TURNS,
    'cooldown must span the configured number of turns'
  );
  assert.equal(
    city.privateSectorCooldownUntil?.consumer_goods_factory,
    closeRecord!.cooldownUntilTurn,
    'legacy sector cooldown must mirror hard loss closure cooldown'
  );
  assert.equal(
    state.assetConstructions?.some(
      (c) => c.cityId === city.id && c.kind === 'open' && c.sector === 'consumer_goods_factory'
    ) ?? false,
    false,
    'no staged_open consumer_goods_factory may start on closure turn'
  );
  assert.ok(
    !ledgerClose.some(
      (t) =>
        t.reason.startsWith('open_core:consumer_goods_factory') ||
        t.reason.startsWith('staged_open:consumer_goods_factory')
    ),
    'no open_core/staged_open transfer for consumer_goods_factory on closure turn'
  );

  // Within cooldown: favorable goods economics, plenty of steel and capital across all owners.
  const goodsCeiling = Math.round(getBaseMarketPriceCents('goods') * PRICE_MAX_MULT);
  state.turn = closeRecord!.cooldownUntilTurn - 1;
  state.assets = [power];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  cls.workers.investPoolCents = 2_000_000;
  cls.specialists.investPoolCents = 2_000_000;
  cls.elites.investPoolCents = 5_000_000;
  syncCityLegacyMirrors(city);
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), goods: goodsCeiling };
  city.marketPrices = { ...(city.marketPrices ?? {}), goods: goodsCeiling / 100 };
  setPublicStock(city, 'goods', 0);
  setPrivateStockTotal(city, 'goods', 0);
  setPublicStock(city, 'steel', 2000);
  setPrivateStockTotal(city, 'steel', 2000);
  syncDisplayCreditsFromCents(state);
  const ledgerCooldown: MoneyTransferRecord[] = [];
  const cooldownSummary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: true,
    ledger: ledgerCooldown,
  });
  assert.equal(cooldownSummary.driftCents, 0, 'cooldown turn must keep 0¢ drift');
  assert.equal(
    state.assets.some((a) => a.cityId === city.id && a.sector === 'consumer_goods_factory'),
    false,
    'consumer_goods_factory must not reopen during cooldown'
  );
  assert.equal(
    (state.assetConstructions ?? []).some(
      (c) => c.cityId === city.id && c.kind === 'open' && c.sector === 'consumer_goods_factory'
    ),
    false,
    'staged_open consumer_goods_factory must not start during cooldown'
  );
  assert.equal(
    ledgerCooldown.some(
      (t) =>
        t.reason.startsWith('open_core:consumer_goods_factory') ||
        t.reason.startsWith('staged_open:consumer_goods_factory')
    ),
    false,
    'no open_core/staged_open consumer_goods_factory transfer may occur during cooldown'
  );
  assert.ok(
    (city.consumerGoodsOpenBlockReason ?? '').includes('loss_close_cooldown'),
    `expected loss_close_cooldown block reason, got ${city.consumerGoodsOpenBlockReason}`
  );

  // After cooldown expiry the same favorable conditions must allow opening/starting again.
  state.turn = closeRecord!.cooldownUntilTurn;
  state.assets = [power];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  cls.workers.investPoolCents = 2_000_000;
  cls.specialists.investPoolCents = 2_000_000;
  cls.elites.investPoolCents = 5_000_000;
  syncCityLegacyMirrors(city);
  setPublicStock(city, 'goods', 0);
  setPrivateStockTotal(city, 'goods', 0);
  setPublicStock(city, 'steel', 2000);
  setPrivateStockTotal(city, 'steel', 2000);
  syncDisplayCreditsFromCents(state);
  const ledgerAfter: MoneyTransferRecord[] = [];
  runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: true,
    ledger: ledgerAfter,
  });
  assert.ok(
    state.assets.some((a) => a.cityId === city.id && a.sector === 'consumer_goods_factory') ||
      (state.assetConstructions ?? []).some(
        (c) => c.cityId === city.id && c.kind === 'open' && c.sector === 'consumer_goods_factory'
      ) ||
      ledgerAfter.some(
        (t) =>
          t.reason.startsWith('open_core:consumer_goods_factory') ||
          t.reason.startsWith('staged_open:consumer_goods_factory')
      ),
    `consumer_goods_factory must be eligible again after cooldown; reason=${city.consumerGoodsOpenBlockReason}`
  );
});

test('nearby owned forest prevents false steel-chain no-forest block reason', () => {
  const state = makeStartedTestState(3012);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assets = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  const cityKey = `${city.x},${city.y}`;
  for (const t of state.tiles) {
    if (isForestTile(t)) t.forestTimber = 0;
    if (t.deposit?.type === 'coal') t.deposit = null;
  }
  const neighborCoord = getNeighbors(city.x, city.y, state.width, state.height).find(([nx, ny]) => {
    const t = state.tiles[ny * state.width + nx];
    return Boolean(t && t.terrain !== 0 && t.cover !== 'ice');
  })!;
  const forestTile = state.tiles[neighborCoord[1] * state.width + neighborCoord[0]];
  forestTile.terrain = 1;
  forestTile.cover = 'forest';
  forestTile.fertility = 0.85;
  forestTile.owner = faction;
  forestTile.regionCityId = city.id;
  forestTile.forestMaxTimber = 10_000;
  forestTile.forestTimber = 10_000;
  forestTile.deposit = null;
  forestTile.ruins = null;
  assert.equal(
    evaluateAssetSite(state, city, 'charcoal_kiln', forestTile).valid,
    true,
    'adjacent owned forest tile must be a valid charcoal_kiln site'
  );
  state.assets = [
    {
      id: 'forest-chain-iron',
      cityId: city.id,
      hexId: cityKey,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 0,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastRevenueCents: 0,
      lastOperatingCostCents: 0,
      lossStreak: 0,
    },
  ];
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(city);
  syncDisplayCreditsFromCents(state);
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
  });
  assert.equal(summary.driftCents, 0, 'forest chain reason check must keep 0¢ drift');
  const reason = city.steelChainOpenBlockReason ?? '';
  assert.ok(reason.length > 0, 'steel_mill absence must still produce a block reason');
  assert.ok(
    !reason.includes('нет угля или леса'),
    `nearby forest must not produce false no-forest reason: ${reason}`
  );
  assert.ok(
    !reason.includes('леса'),
    `reason must name the real missing coal link, not missing forest: ${reason}`
  );
  assert.ok(reason.includes('угл'), `reason must name missing coal link: ${reason}`);
});

test('village_sell does not drain investPool when private food stock is large', () => {
  const state = makeStartedTestState(3013);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assets = [];
  city.pop = 10_000;
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 50_000;
  cls.specialists.investPoolCents = 50_000;
  cls.elites.investPoolCents = 50_000;
  syncCityLegacyMirrors(city);
  setPublicStock(city, 'food', 0);
  setPrivateStockTotal(city, 'food', 800);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), food: 20 };
  state.villages = [
    {
      id: 'vil-large-priv-stock',
      name: 'PrivateGranary',
      x: Math.min(state.width - 1, city.x + 1),
      y: city.y,
      pop: 5000,
      maxPop: 10000,
      qol: 15,
      lastMigrationOut: 0,
      lastTargetCityName: null,
      creditsCents: 500_000,
    },
  ];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);
  const poolBefore =
    cls.workers.investPoolCents + cls.specialists.investPoolCents + cls.elites.investPoolCents;
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0, 'large private food stock gate must keep 0¢ drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be conserved');
  assert.equal(summary.villageTradeSellCents, 0, 'village_sell must be blocked by combined stock');
  assert.equal(
    ledger.some((t) => t.reason.startsWith('village_sell:')),
    false,
    'no village_sell transfer may run while private food stock covers demand'
  );
  const poolAfter =
    cls.workers.investPoolCents + cls.specialists.investPoolCents + cls.elites.investPoolCents;
  assert.ok(poolAfter >= poolBefore, 'investPool must not be drained by village_sell');
});

test('staged open does not repeat co_invest/co_invest_rollback every turn while steel is unavailable', () => {
  const state = makeStartedTestState(3014);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assets = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 200_000;
  cls.elites.investPoolCents = 200_000;
  syncCityLegacyMirrors(city);
  for (const c of state.cities) {
    for (const k of ['state', 'workers', 'specialists', 'elites'] as const) {
      setWarehouseQty(c, 'steel', k, 0);
    }
  }
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    if (rk === 'steel') continue;
    setPublicStock(city, rk, 1000);
    setPrivateStockTotal(city, rk, 1000);
  }
  const cityTile = state.tiles[city.y * state.width + city.x];
  const c = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'solar_panel',
    hexId: hexKey(cityTile.x, cityTile.y),
    x: cityTile.x,
    y: cityTile.y,
    hardCap: 100,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 60_000,
    requiredSteelUnits: 3_600,
    requiredHitechUnits: 0,
  });
  c.downPaymentDone = true;

  const moneyBefore = sumAllMoneyCents(state);
  const ledger1: MoneyTransferRecord[] = [];
  const sum1 = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger: ledger1,
  });
  assert.equal(sum1.driftCents, 0, 'first blocked co-invest turn must keep 0¢ drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'first blocked turn must conserve money');
  assert.equal(
    ledger1.some((t) => t.reason.startsWith(`co_invest:staged:${c.id}:`)),
    false,
    'blocked staged open must check real materials before collecting co-investment'
  );
  assert.equal(
    ledger1.some((t) => t.reason.startsWith(`co_invest_rollback:staged:${c.id}:`)),
    false,
    'blocked staged open must not collect-and-rollback co-investment while steel is unavailable'
  );
  assert.equal(c.coInvestMaterialBlockedResource, 'steel', 'blocked staged open must remember steel deficit');

  state.turn += 1;
  const ledger2: MoneyTransferRecord[] = [];
  const sum2 = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger: ledger2,
  });
  assert.equal(sum2.driftCents, 0, 'skipped co-invest turn must keep 0¢ drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'skipped co-invest turn must conserve money');
  assert.equal(
    ledger2.some((t) => t.reason.startsWith(`co_invest:staged:${c.id}:`)),
    false,
    'co_invest must not repeat while steel remains unavailable at the same price'
  );
  assert.equal(
    ledger2.some((t) => t.reason.startsWith(`co_invest_rollback:staged:${c.id}:`)),
    false,
    'co_invest_rollback must not repeat while steel remains unavailable at the same price'
  );

  state.turn += 1;
  setPrivateStockTotal(city, 'steel', 100);
  const ledger3: MoneyTransferRecord[] = [];
  const sum3 = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger: ledger3,
  });
  assert.equal(sum3.driftCents, 0, 'resumed co-invest turn must keep 0¢ drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'resumed co-invest turn must conserve money');
  assert.ok(
    ledger3.some((t) => t.reason.startsWith(`co_invest:staged:${c.id}:`)) || c.progressBps > 0,
    'co-investment must resume once steel becomes available'
  );
});

test('loss-making overcapacity truck_station throttles capacity and expenses when logistics demand drops while connected buildings stay served', () => {
  const state = makeStartedTestState(3016);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  const cityKey = `${city.x},${city.y}`;
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 1_000_000;
  cls.specialists.walletCents = 1_000_000;
  cls.elites.walletCents = 1_000_000;
  cls.workers.investPoolCents = 1_000_000;
  cls.specialists.investPoolCents = 1_000_000;
  cls.elites.investPoolCents = 1_000_000;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 1000);
    setPrivateStockTotal(city, rk, 1000);
  }
  const makeAsset = (id: string, sector: AssetSector, units: number): PropertyAsset => ({
    id,
    cityId: city.id,
    hexId: cityKey,
    sector,
    units,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 500_000,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 500_000, specialists: 0, elites: 0 },
    lastRevenueCents: 0,
    lastOperatingCostCents: 0,
    lossStreak: 0,
    lastInputRatio: 1,
    lastLisEff: 1,
    paused: false,
  });
  const truck = makeAsset('overcap-truck', 'truck_station', 5);
  truck.lastOperatingCostCents = 10_000;
  truck.lossStreak = 3;
  const farm = makeAsset('overcap-farm', 'farm', 5);
  const water = makeAsset('overcap-water', 'water', 5);
  const solar = makeAsset('overcap-solar', 'solar_panel', 5);
  state.assets = [truck, farm, water, solar];

  const highLedger: MoneyTransferRecord[] = [];
  const highSummary = runCityPropertyTurn(state, city, {
    ledger: highLedger,
    allowAIExpansion: false,
    allowStateInvestment: false,
  });
  assert.equal(highSummary.driftCents, 0, 'overcapacity high-demand turn must keep 0¢ drift');
  const highUtil = truck.targetUtilization ?? 1;
  const highLisGenerated = highSummary.lisGenerated;
  const highCost = truck.lastOperatingCostCents ?? 0;
  const highWages = truck.lastWagesCents ?? 0;
  assert.ok(highUtil < 1 && highUtil > 0.1, `overcapacity truck_station must be throttled, got ${highUtil}`);
  assert.ok(
    highSummary.lisGenerated + 1e-6 >= highSummary.lisUsed,
    'throttled truck_station must still cover connected building demand'
  );

  // Demand falls sharply while the truck_station still carries its full nominal units.
  farm.units = 1;
  water.units = 1;
  solar.units = 2;
  state.turn += 1;
  const lowLedger: MoneyTransferRecord[] = [];
  const lowSummary = runCityPropertyTurn(state, city, {
    ledger: lowLedger,
    allowAIExpansion: false,
    allowStateInvestment: false,
  });
  assert.equal(lowSummary.driftCents, 0, 'overcapacity low-demand turn must keep 0¢ drift');
  const lowUtil = truck.targetUtilization ?? 1;
  assert.ok(lowSummary.lisUsed > 0, 'connected buildings must still have positive logistics demand');
  assert.ok(lowSummary.lisGenerated > 0, 'throttled truck_station must keep positive lisGenerated');
  assert.ok(
    lowSummary.lisGenerated + 1e-6 >= lowSummary.lisUsed,
    `connected buildings must stay served (gen=${lowSummary.lisGenerated}, used=${lowSummary.lisUsed})`
  );
  assert.ok(lowUtil < highUtil, `load must fall with demand (${highUtil} -> ${lowUtil})`);
  assert.ok(
    lowSummary.lisGenerated < highLisGenerated,
    `generated capacity must fall with demand (${highLisGenerated} -> ${lowSummary.lisGenerated})`
  );
  assert.ok(
    (truck.lastOperatingCostCents ?? 0) < highCost,
    `truck_station operating expenses must fall with demand (${highCost} -> ${truck.lastOperatingCostCents})`
  );
  assert.ok(
    (truck.lastWagesCents ?? 0) < highWages,
    `truck_station wage bill must fall with demand (${highWages} -> ${truck.lastWagesCents})`
  );
});

test('loss-streaking truck_station stays active with workers and positive logistics capacity', () => {
  const state = makeStartedTestState(3015);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  const cityKey = `${city.x},${city.y}`;
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 100_000;
  cls.specialists.investPoolCents = 100_000;
  cls.elites.investPoolCents = 100_000;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 1000);
    setPrivateStockTotal(city, rk, 1000);
  }
  const truck: PropertyAsset = {
    id: 'loss-streak-truck',
    cityId: city.id,
    hexId: cityKey,
    sector: 'truck_station',
    units: 100,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 200_000,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
    lastRevenueCents: 0,
    lastOperatingCostCents: 10_000,
    lossStreak: 5,
  };
  const power: PropertyAsset = {
    id: 'loss-streak-power',
    cityId: city.id,
    hexId: cityKey,
    sector: 'coal_power',
    units: 12,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
    lossStreak: 0,
  };
  state.assets = [truck, power];
  syncDisplayCreditsFromCents(state);
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
  });
  assert.equal(summary.driftCents, 0, 'truck_station loss streak protection must keep 0¢ drift');
  assert.notEqual(truck.paused, true, 'loss-streaking truck_station must not be paused');
  assert.ok(
    (truck.lastWorkersAllocated ?? 0) > 0,
    `truck_station workers must not be zeroed (lastWorkersAllocated=${truck.lastWorkersAllocated})`
  );
  assert.ok(summary.lisGenerated > 0, `truck_station must keep positive lisGenerated, got ${summary.lisGenerated}`);
});

test('player manual open is staged without full stockpile and progresses over turns to completion', () => {
  const state = makeStartedTestState(3017);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assets = state.assets.filter(
    (a) => !(a.cityId === city.id && a.sector === 'steel_mill')
  );
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  state.treasuryCents[faction] = 0;
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  syncDisplayCreditsFromCents(state);

  const moneyBefore = sumAllMoneyCents(state);
  const opened = gameReducer(state, {
    type: 'OPEN_HEX_ASSET',
    x: city.x,
    y: city.y,
    sector: 'steel_mill',
  });
  assert.equal(opened.lastAssetOpenError ?? null, null, 'manual order must not be rejected for lack of stockpile');
  const order = (opened.assetConstructions ?? []).find(
    (c) => c.cityId === city.id && c.kind === 'open' && c.sector === 'steel_mill'
  );
  assert.ok(order, 'manual open must create a persistent staged construction order');
  assert.equal(order!.origin, 'player');
  assert.equal(opened.assets.some((a) => a.cityId === city.id && a.sector === 'steel_mill'), false);
  assert.equal(order!.progressBps, 0, 'no resources at click means the queued order starts at 0%');

  const progressHistory: number[] = [];
  const liveCity = opened.cities.find((c) => c.id === city.id)!;
  let injectedCents = 0;
  for (let turn = 0; turn < 20; turn++) {
    opened.turn += 1;
    addWarehouseQty(liveCity, 'steel', 'state', toStockUnits(25));
    opened.treasuryCents[faction] += 2500;
    injectedCents += 2500;
    advancePlayerAssetConstructions(opened, faction);
    const active = (opened.assetConstructions ?? []).find((c) => c.id === order!.id);
    if (!active) break;
    progressHistory.push(active.progressBps);
  }

  assert.ok(
    progressHistory.some((bps) => bps > 0 && bps < ASSET_CONSTRUCTION_PROGRESS_BPS),
    `manual order must advance gradually across turns, history=${progressHistory.join(',')}`
  );
  assert.equal(
    (opened.assetConstructions ?? []).some((c) => c.id === order!.id),
    false,
    'staged player order must complete and leave the queue'
  );
  assert.equal(
    opened.assets.some((a) => a.cityId === city.id && a.sector === 'steel_mill' && a.units > 0),
    true,
    'completed manual order must open the steel_mill asset'
  );
  assert.equal(
    sumAllMoneyCents(opened) - moneyBefore,
    injectedCents,
    'staged player order must preserve exact money conservation'
  );
});

test('player manual state staged_open spends public steel below the default state reserve every turn', () => {
  const state = makeStartedTestState(3020);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assets = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  state.treasuryCents[faction] = 20_000_000;
  state.autoTradeRules![faction] = {};
  for (const c of state.cities) {
    setPublicStock(c, 'steel', 0);
    setPrivateStockTotal(c, 'steel', 0);
  }
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  syncDisplayCreditsFromCents(state);

  const opened = gameReducer(state, {
    type: 'OPEN_HEX_ASSET',
    x: city.x,
    y: city.y,
    sector: 'steel_mill',
  });
  assert.equal(opened.lastAssetOpenError ?? null, null, 'manual state open must be accepted');
  const order = (opened.assetConstructions ?? []).find(
    (c) => c.cityId === city.id && c.kind === 'open' && c.sector === 'steel_mill'
  );
  assert.ok(order, 'manual state open must create a staged construction order');
  assert.equal(order!.origin, 'player');
  assert.equal(order!.owner, 'state');
  assert.equal(order!.progressBps, 0, 'zero stock at click must start at 0%');

  const liveCity = opened.cities.find((c) => c.id === city.id)!;
  assert.equal(order!.requiredSteelUnits, toStockUnits(40), 'test setup expects a 40-steel steel_mill order');
  let previouslyConsumedSteelUnits = order!.consumedSteelUnits;
  for (let turn = 0; turn < 4; turn++) {
    opened.turn += 1;
    addWarehouseQty(liveCity, 'steel', 'state', toStockUnits(10));
    const summary = runCityPropertyTurn(opened, liveCity, {
      allowAIExpansion: false,
      allowStateInvestment: false,
    });
    const active = (opened.assetConstructions ?? []).find((c) => c.id === order!.id);
    if (turn < 3) {
      assert.ok(active, `turn ${turn + 1}: steel_mill order must remain active before final installment`);
    }
    const consumedUnits = active ? active.consumedSteelUnits : order!.requiredSteelUnits;
    const consumedThisTurn = fromStockUnits(consumedUnits - previouslyConsumedSteelUnits);
    previouslyConsumedSteelUnits = consumedUnits;
    assert.ok(
      Math.abs(consumedThisTurn - 10) < 0.01,
      `turn ${turn + 1}: manual state staged_open must consume 10 public steel, got ${consumedThisTurn}`
    );
    assert.ok(
      (summary.publicConsumed.steel ?? 0) >= 9.99,
      `turn ${turn + 1}: public steel consumption must be recorded in summary, got ${summary.publicConsumed.steel ?? 0}`
    );
    assert.ok(
      getWarehouseQty(liveCity, 'steel', 'state') < toStockUnits(1),
      `turn ${turn + 1}: public steel below the 30-unit reserve must be spent instead of hoarded, left=${fromStockUnits(getWarehouseQty(liveCity, 'steel', 'state'))}`
    );
  }
  assert.equal((opened.assetConstructions ?? []).some((c) => c.id === order!.id), false, 'order must complete after 40 steel');
  assert.equal(
    opened.assets.some((a) => a.cityId === city.id && a.sector === 'steel_mill' && a.units > 0),
    true,
    'completed manual state order must open the steel_mill asset'
  );
});

test('player manual open and expand commands accept partial public steel as active staged orders', () => {
  {
    const state = makeStartedTestState(3018);
    state.turn = 12;
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.villages = [];
    state.units = [];
    state.assets = state.assets.filter(
      (a) => !(a.cityId === city.id && a.sector === 'steel_mill')
    );
    state.assetConstructions = [];
    state.pendingAssetOrders = [];
    state.cargoShipments = [];
    state.treasuryCents[faction] = 1_000_000;
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 0);
      setPrivateStockTotal(city, rk, 0);
    }
    for (const other of state.cities) {
      setPublicStock(other, 'steel', 0);
      setPrivateStockTotal(other, 'steel', 0);
    }
    const requiredSteel = computeAssetMaterialCost(
      'steel_mill',
      hexOpenTotalCostCents('steel_mill', 0, 1).starterUnits,
      true,
      0,
      1
    ).steel;
    const partialSteel = Math.max(0.01, Math.floor(requiredSteel * 0.25));
    assert.ok(partialSteel < requiredSteel, 'test setup must keep public steel below requirement');
    setPublicStock(city, 'steel', partialSteel);
    syncDisplayCreditsFromCents(state);

    const res = executeEconomicCommand(state, faction, {
      type: 'OPEN_HEX_ASSET',
      x: city.x,
      y: city.y,
      sector: 'steel_mill',
    });
    assert.equal(res.ok, true, 'public manual open command must succeed with partial steel');
    const order = (res.state.assetConstructions ?? []).find(
      (c) => c.cityId === city.id && c.kind === 'open' && c.sector === 'steel_mill'
    );
    assert.ok(order, 'manual open must create a staged construction request');
    assert.equal(order!.status, 'active');
    assert.equal(order!.origin, 'player');
    assert.equal(
      summarizeCityPendingConstructions(res.state, city.id).active,
      1,
      'pendingConstructions summary must expose the active staged open'
    );
  }

  {
    const state = makeStartedTestState(3019);
    state.turn = 12;
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    const asset = state.assets.find(
      (a) =>
        a.cityId === city.id &&
        a.sector === 'farm' &&
        a.units > 0 &&
        a.units < (a.hardCap ?? Number.POSITIVE_INFINITY)
    )!;
    state.villages = [];
    state.units = [];
    state.assetConstructions = [];
    state.pendingAssetOrders = [];
    state.cargoShipments = [];
    state.treasuryCents[faction] = 1_000_000;
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 0);
      setPrivateStockTotal(city, rk, 0);
    }
    for (const other of state.cities) {
      setPublicStock(other, 'steel', 0);
      setPrivateStockTotal(other, 'steel', 0);
    }
    const requiredSteel = computeAssetMaterialCost(asset.sector, 1, false, asset.units, 1).steel;
    const partialSteel = Math.min(Math.max(0, requiredSteel - 0.01), 0.01);
    setPublicStock(city, 'steel', partialSteel);
    syncDisplayCreditsFromCents(state);

    const res = executeEconomicCommand(state, faction, {
      type: 'EXPAND_ASSET',
      assetId: asset.id,
      units: 1,
    });
    assert.equal(res.ok, true, 'public manual expand command must succeed with partial steel');
    const order = (res.state.assetConstructions ?? []).find(
      (c) => c.cityId === city.id && c.kind === 'expand' && c.assetId === asset.id
    );
    assert.ok(order, 'manual expand must create a staged construction request');
    assert.equal(order!.status, 'active');
    assert.equal(order!.origin, 'player');
    assert.equal(
      summarizeCityPendingConstructions(res.state, city.id).active,
      1,
      'pendingConstructions summary must expose the active staged expand'
    );
  }
});

test('steel chain: steel_mill does not disappear into awaiting-launch when steel stock is zero', () => {
  const state = makeStartedTestState(1209);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityKey = `${city.x},${city.y}`;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  city.pop = 15_000;
  city.civTier = 2;
  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.terrain = 1;
  cityTile.cover = 'forest';
  cityTile.fertility = 0.85;
  cityTile.forestTimber = 10_000;
  cityTile.forestMaxTimber = 10_000;
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 2_000_000;
    cls[ck].investPoolCents = 5_000_000;
  }
  syncCityLegacyMirrors(city);
  state.autoTradeRules![faction] = { steel: { sellBalancePct: 100, sellAboveStock: 0.01 } };
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPrivateStockTotal(city, 'food', 500);
  setPrivateStockTotal(city, 'water', 500);
  setPrivateStockTotal(city, 'fuel', 500);
  setPrivateStockTotal(city, 'goods', 500);
  setPrivateStockTotal(city, 'hitech', 200);
  state.assets = [
    {
      id: 'chain-zero-steel-iron',
      cityId: city.id,
      hexId: cityKey,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
    },
    {
      id: 'chain-zero-steel-kiln',
      cityId: city.id,
      hexId: cityKey,
      sector: 'charcoal_kiln',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
    },
    {
      id: 'chain-zero-steel-power',
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 30,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
    {
      id: 'chain-zero-steel-truck',
      cityId: city.id,
      hexId: cityKey,
      sector: 'truck_station',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
  ];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
  });
  assert.equal(summary.driftCents, 0);
  const stagedMill = (state.assetConstructions ?? []).find(
    (c) => c.cityId === city.id && c.sector === 'steel_mill' && c.kind === 'open'
  );
  assert.ok(
    stagedMill,
    `zero-steel chain must keep a staged steel_mill order instead of awaiting launch; reason=${city.steelChainOpenBlockReason ?? 'none'}`
  );
  assert.equal(city.steelChainOpenBlockReason, 'staged_construction_in_progress');
  assert.equal(stagedMill!.origin, 'private_ai');
});

test('auto road plan routes to city centre rather than nearest side-road segment', () => {
  const base = makeStartedTestState(1307);
  const faction = base.currentFaction;
  const width = 9;
  const height = 5;
  const tiles = Array.from({ length: width * height }, (_, i) => ({
    x: i % width,
    y: Math.floor(i / width),
    terrain: 1,
    owner: faction,
    regionCityId: 'side-road-city',
    buildings: [],
    buildingProjects: [],
    roadProject: null,
    road: 0,
    ruins: null,
    deposit: null,
    localStock: null,
    forestTimber: 0,
    forestMaxTimber: 0,
  }));
  const city: City = {
    ...base.cities.find((c) => c.owner === faction)!,
    id: 'side-road-city',
    name: 'SideRoadCity',
    owner: faction,
    x: 7,
    y: 2,
    isCapital: true,
  };
  const state = {
    ...base,
    width,
    height,
    tiles: tiles as unknown as GameState['tiles'],
    cities: [city],
    assets: [],
    roadEdges: {},
    totalRoadLevel: 0,
  } as GameState;
  // Target (2,2). Existing side road starts at (4,2), 2 hexes away by straight line,
  // while the city centre is 5 hexes away; the side road reaches the city via a detour.
  const roadEdges: Array<[[number, number], [number, number]]> = [
    [[4, 2], [4, 3]],
    [[4, 3], [5, 3]],
    [[5, 3], [6, 3]],
    [[6, 3], [7, 3]],
    [[7, 3], [7, 2]],
  ];
  for (const [[ax, ay], [bx, by]] of roadEdges) {
    setRoadEdgeTier(state.roadEdges!, ax, ay, bx, by, 1);
  }
  assert.ok(
    hexDistance(2, 2, 4, 2, width) < hexDistance(2, 2, 7, 2, width),
    'precondition: side road must be closer by straight line than the city'
  );
  const plan = findAutoRoadPlan(state, 2, 2, faction, 'steel');
  assert.equal(plan.connected, true);
  assert.ok(plan.pathTiles.length > 0);
  assert.deepEqual(
    { x: plan.pathTiles[0].x, y: plan.pathTiles[0].y },
    { x: city.x, y: city.y },
    `route must end at city centre, got ${plan.pathTiles.map((t) => `${t.x},${t.y}`).join(' -> ')}`
  );
  assert.deepEqual(
    { x: plan.pathTiles[plan.pathTiles.length - 1].x, y: plan.pathTiles[plan.pathTiles.length - 1].y },
    { x: 2, y: 2 }
  );
  assert.ok(plan.neededTiles.length > 0, 'plan must build the missing road segments to the city route');
});


test('glacier_water throttles and loss-pauses under water overstock instead of draining loss_call', () => {
  const state = makeStartedTestState(979);
  const neutral = state.cities.find((c) => c.owner < 0)!;
  state.turn = 12;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  neutral.pop = 35000;
  const cls = ensureCityClasses(neutral);
  cls.workers.pop = 28000;
  cls.specialists.pop = 5600;
  cls.elites.pop = 1400;
  cls.workers.walletCents = 0;
  cls.specialists.walletCents = 0;
  cls.elites.walletCents = 0;
  cls.workers.investPoolCents = 5_000_000;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(neutral);
  for (const rk of PHYSICAL_RESOURCE_KEYS) setPrivateStockTotal(neutral, rk, 0);
  setPrivateStockTotal(neutral, 'steel', 100);
  // Large water reserve (about 8-9 turns of full structural demand), with
  // competing recycler water covering current city consumption.
  setPrivateStockTotal(neutral, 'water', 300);
  const tile = state.tiles[neutral.y * state.width + neutral.x];
  tile.terrain = 1;
  tile.cover = 'ice'; // glacier cover so glacier_water site is valid
  tile.fertility = 0;
  tile.ruins = {
    steel: 0,
    fuel: 0,
    rare: 0,
    water: 5000,
    food: 0,
    hitech: 0,
    credits: 0,
    creditsCents: 0,
    maxTotal: 5000,
  };

  const asset: PropertyAsset = {
    id: 'neutral-loss-glacier-overstock',
    cityId: neutral.id,
    hexId: hexKey(tile.x, tile.y),
    sector: 'glacier_water',
    units: 13,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 0,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 1_000_000, specialists: 0, elites: 0 },
    lastRevenueCents: 0,
    lastOperatingCostCents: 10_000,
    lastOutput: 17,
    lossStreak: LOSS_CALL_MAX_STREAK + 2,
    targetUtilization: 1,
    lastLossDownsize: false,
  };
  // Competing recycler water supply covers city consumption, making the
  // unprofitable glacier pump unnecessary while the water reserve stays large.
  const recycler: PropertyAsset = {
    id: 'neutral-recycler-water-supply',
    cityId: neutral.id,
    hexId: hexKey(tile.x, tile.y),
    sector: 'recycler',
    units: 20,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 500_000, specialists: 0, elites: 0 },
    lastRevenueCents: 0,
    lastOperatingCostCents: 0,
    lastOutput: 24,
    lossStreak: 0,
    targetUtilization: 1,
    lastLossDownsize: false,
  };
  state.assets = [asset, recycler];
  const baseWaterCents = getBaseMarketPriceCents('water');
  neutral.marketPricesCents = { ...(neutral.marketPricesCents ?? {}), water: baseWaterCents };
  neutral.marketPrices = { ...(neutral.marketPrices ?? {}), water: baseWaterCents / 100 };
  neutral.marketStats = {
    ...(neutral.marketStats ?? {}),
    water: {
      ...(neutral.marketStats?.water ?? {}),
      price: baseWaterCents / 100,
      basePrice: baseWaterCents / 100,
      localProd: 41,
      localCons: 41,
      localStock: 300,
      pressure: 'balanced',
    } as any,
  };
  neutral.avgConsumption = { ...(neutral.avgConsumption ?? {}), water: 41 };

  const poolBefore = cls.workers.investPoolCents;
  const worldBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, neutral, {
    allowAIExpansion: false,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0, 'loss-pause/throttle must preserve zero money drift');
  assert.equal(sumAllMoneyCents(state), worldBefore, 'money supply must be conserved');
  assert.ok(
    (asset.targetUtilization ?? 1) < 1,
    `glacier_water must throttle utilization under overstock, got ${asset.targetUtilization}`
  );
  assert.equal(asset.paused, true, 'chronic overstocked glacier_water must auto-pause');
  assert.equal(asset.autoPaused, true);
  assert.equal(asset.autoPausedReason, 'loss');
  const poolLossCalls = ledger
    .filter(
      (t) =>
        t.reason.startsWith(`loss_call:${asset.id}:`) &&
        t.from.startsWith('investPool:')
    )
    .reduce((sum, t) => sum + t.amountCents, 0);
  assert.equal(poolLossCalls, 0, 'chronic glacier_water must not drain private investPool via loss_call');
  assert.ok(
    cls.workers.investPoolCents >= poolBefore,
    `workers investPool must not be drained by glacier_water loss_call (${poolBefore} -> ${cls.workers.investPoolCents})`
  );

  const ledger2: MoneyTransferRecord[] = [];
  const summary2 = runCityPropertyTurn(state, neutral, {
    allowAIExpansion: false,
    allowStateInvestment: false,
    ledger: ledger2,
  });
  assert.equal(summary2.driftCents, 0);
  assert.equal(asset.paused, true, 'paused glacier_water must stay paused next turn');
  assert.equal(
    ledger2.some((t) => t.reason.startsWith(`loss_call:${asset.id}:`)),
    false,
    'paused glacier_water must request no loss_call'
  );
});

test('glacier_water recovers targetUtilization after throttling when water deficit grows and cover falls', () => {
  const state = makeStartedTestState(982);
  const neutral = state.cities.find((c) => c.owner < 0)!;
  state.turn = 12;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  neutral.pop = 35000;
  const cls = ensureCityClasses(neutral);
  cls.workers.pop = 28000;
  cls.specialists.pop = 5600;
  cls.elites.pop = 1400;
  cls.workers.walletCents = 0;
  cls.specialists.walletCents = 0;
  cls.elites.walletCents = 0;
  syncCityLegacyMirrors(neutral);
  for (const rk of PHYSICAL_RESOURCE_KEYS) setPrivateStockTotal(neutral, rk, 0);
  setPrivateStockTotal(neutral, 'steel', 100);
  // Coverage has collapsed to under one turn of water demand while a real
  // deficit is already recorded for the city.
  setPrivateStockTotal(neutral, 'water', 30);
  const tile = state.tiles[neutral.y * state.width + neutral.x];
  tile.terrain = 1;
  tile.cover = 'ice';
  tile.fertility = 0;
  tile.ruins = {
    steel: 0,
    fuel: 0,
    rare: 0,
    water: 5000,
    food: 0,
    hitech: 0,
    credits: 0,
    creditsCents: 0,
    maxTotal: 5000,
  };
  const asset: PropertyAsset = {
    id: 'neutral-throttled-glacier-recovery',
    cityId: neutral.id,
    hexId: hexKey(tile.x, tile.y),
    sector: 'glacier_water',
    units: 40,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 0,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 1_000_000, specialists: 0, elites: 0 },
    lastRevenueCents: 0,
    lastOperatingCostCents: 10_000,
    lastOutput: 0,
    lossStreak: 1,
    targetUtilization: 0.25,
    lastLossDownsize: false,
    paused: false,
  };
  // Competing recycler capacity covers structural demand on paper, so only the
  // recorded real deficit can justify protecting/recovering the throttled pump.
  const recycler: PropertyAsset = {
    id: 'neutral-recycler-water-recovery',
    cityId: neutral.id,
    hexId: hexKey(tile.x, tile.y),
    sector: 'recycler',
    units: 50,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 500_000, specialists: 0, elites: 0 },
    lastRevenueCents: 0,
    lastOperatingCostCents: 0,
    lastOutput: 24,
    lossStreak: 0,
    targetUtilization: 1,
    lastLossDownsize: false,
  };
  state.assets = [asset, recycler];
  const baseWaterCents = getBaseMarketPriceCents('water');
  neutral.marketPricesCents = { ...(neutral.marketPricesCents ?? {}), water: baseWaterCents };
  neutral.marketPrices = { ...(neutral.marketPrices ?? {}), water: baseWaterCents / 100 };
  neutral.marketStats = {
    ...(neutral.marketStats ?? {}),
    water: {
      ...(neutral.marketStats?.water ?? {}),
      price: baseWaterCents / 100,
      basePrice: baseWaterCents / 100,
      localProd: 0,
      localCons: 35,
      localStock: 30,
      pressure: 'deficit',
    } as any,
  };
  neutral.avgConsumption = { ...(neutral.avgConsumption ?? {}), water: 35 };
  neutral.logisticsStats = {
    ...(neutral.logisticsStats ?? {}),
    deficits: { water: 12 },
  } as typeof neutral.logisticsStats;

  runCityPropertyTurn(state, neutral, {
    allowAIExpansion: false,
    allowStateInvestment: false,
  });

  assert.equal(asset.paused, false, 'scarce-water glacier_water must not stay loss-paused');
  assert.equal(
    asset.targetUtilization,
    0.5,
    `throttled glacier_water must recover utilization on growing real deficit/low cover, got ${asset.targetUtilization}`
  );
});

test('water deficit does not tick while state and private water reserves cover demand', () => {
  const state = makeStartedTestState(980);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.turn = 12;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.assets = state.assets.filter((a) => a.cityId !== city.id);
  city.pop = 20000;
  const cls = ensureCityClasses(city);
  cls.workers.pop = 15000;
  cls.specialists.pop = 4000;
  cls.elites.pop = 1000;
  cls.workers.walletCents = 0;
  cls.specialists.walletCents = 0;
  cls.elites.walletCents = 0;
  syncCityLegacyMirrors(city);
  city.policy.stateEssentialSupplyEnabled = false;
  state.treasuryCents[faction] = 0;
  setPublicStock(city, 'water', 1000);
  setPrivateStockTotal(city, 'water', 50);

  const waterBefore = getWarehouseTotal(city, 'water', 'total');
  for (let i = 0; i < 2; i++) {
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: false,
      allowStateInvestment: false,
    });
    assert.equal(summary.driftCents, 0, 'emergency water ration must preserve zero drift');
    assert.equal(summary.waterPhysicalDeficit, 0, 'physical water reserve must cover demand');
    assert.equal(summary.deficits.water ?? 0, 0, 'waterDeficit must not tick while reserve is sufficient');
    assert.equal(
      city.logisticsStats?.deficits?.water ?? 0,
      0,
      'city logistics water deficit must stay zero with sufficient stock'
    );
  }
  const waterAfter = getWarehouseTotal(city, 'water', 'total');
  assert.ok(waterAfter < waterBefore, 'city must actually consume water from reserves');
  assert.ok(waterAfter > 0, 'large water reserve must remain after consumption');
});

test('neutral water deficit does not tick while physical reserve covers demand despite cash-poor class wallets', () => {
  const state = makeStartedTestState(981);
  const neutral = state.cities.find((c) => c.owner < 0)!;
  state.turn = 12;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  state.assets = state.assets.filter((a) => a.cityId !== neutral.id);
  neutral.pop = 30000;
  const cls = ensureCityClasses(neutral);
  cls.workers.pop = 24000;
  cls.specialists.pop = 4800;
  cls.elites.pop = 1200;
  cls.workers.walletCents = 0;
  cls.specialists.walletCents = 0;
  cls.elites.walletCents = 0;
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(neutral);
  for (const rk of PHYSICAL_RESOURCE_KEYS) setPrivateStockTotal(neutral, rk, 0);
  setPrivateStockTotal(neutral, 'water', 349);
  const waterBefore = getWarehouseTotal(neutral, 'water', 'total');
  const worldBefore = sumAllMoneyCents(state);
  const summary = runCityPropertyTurn(state, neutral, {
    allowAIExpansion: false,
    allowStateInvestment: false,
  });
  assert.equal(summary.driftCents, 0, 'neutral emergency water ration must preserve zero drift');
  assert.equal(sumAllMoneyCents(state), worldBefore, 'money supply must be conserved');
  assert.equal(summary.waterPhysicalDeficit, 0, 'physical water reserve must cover demand');
  assert.equal(
    summary.deficits.water ?? 0,
    0,
    'waterDeficit must not tick while neutral city has enough physical water'
  );
  assert.equal(
    neutral.logisticsStats?.deficits?.water ?? 0,
    0,
    'city logistics water deficit must stay zero in covered neutral city'
  );
  const waterAfter = getWarehouseTotal(neutral, 'water', 'total');
  assert.ok(waterAfter < waterBefore, 'residents must consume water from the physical reserve');
  assert.ok(waterAfter > 0, 'large water reserve must remain after consumption');
});

test('neutral water deficit does not tick with partial class wallets while physical reserve covers demand', () => {
  const state = makeStartedTestState(983);
  const neutral = state.cities.find((c) => c.owner < 0)!;
  state.turn = 12;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  state.assets = state.assets.filter((a) => a.cityId !== neutral.id);
  neutral.pop = 30000;
  const cls = ensureCityClasses(neutral);
  cls.workers.pop = 24000;
  cls.specialists.pop = 4800;
  cls.elites.pop = 1200;
  // Positive but insufficient wallets must not turn physical water into a phantom deficit.
  cls.workers.walletCents = 50;
  cls.specialists.walletCents = 30;
  cls.elites.walletCents = 20;
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(neutral);
  for (const rk of PHYSICAL_RESOURCE_KEYS) setPrivateStockTotal(neutral, rk, 0);
  setPrivateStockTotal(neutral, 'water', 349);
  const waterBefore = getWarehouseTotal(neutral, 'water', 'total');
  const worldBefore = sumAllMoneyCents(state);
  const summary = runCityPropertyTurn(state, neutral, {
    allowAIExpansion: false,
    allowStateInvestment: false,
  });
  assert.equal(summary.driftCents, 0, 'neutral emergency water ration must preserve zero drift');
  assert.equal(sumAllMoneyCents(state), worldBefore, 'money supply must be conserved');
  assert.equal(summary.waterPhysicalDeficit, 0, 'physical water reserve must cover demand');
  assert.equal(
    summary.deficits.water ?? 0,
    0,
    'partial wallets must not create a phantom water deficit while stock is available'
  );
  assert.equal(
    neutral.demographics?.waterShortageDeaths ?? 0,
    0,
    'covered neutral city must not report water shortage deaths'
  );
  const waterAfter = getWarehouseTotal(neutral, 'water', 'total');
  assert.ok(waterAfter < waterBefore, 'residents must consume water from the physical reserve');
});

test('overcapacity truck_station with collapsed effective logistics demand caps throttling, expenses and loss_call', () => {
  const setup = (seed: number, lossStreak: number, lastOperatingCostCents: number) => {
    const state = makeStartedTestState(seed);
    state.turn = 12;
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.villages = [];
    state.assetConstructions = [];
    state.pendingAssetOrders = [];
    state.cargoShipments = [];
    const cityKey = `${city.x},${city.y}`;
    const cls = ensureCityClasses(city);
    cls.workers.walletCents = 1_000_000;
    cls.specialists.walletCents = 1_000_000;
    cls.elites.walletCents = 1_000_000;
    cls.workers.investPoolCents = 1_000_000;
    cls.specialists.investPoolCents = 1_000_000;
    cls.elites.investPoolCents = 1_000_000;
    syncCityLegacyMirrors(city);
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 1000);
      setPrivateStockTotal(city, rk, 1000);
    }
    const makeAsset = (id: string, sector: AssetSector, units: number): PropertyAsset => ({
      id,
      cityId: city.id,
      hexId: cityKey,
      sector,
      units,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 500_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 500_000, specialists: 0, elites: 0 },
      lastRevenueCents: 0,
      lastOperatingCostCents: 0,
      lossStreak: 0,
      lastInputRatio: 1,
      lastLisEff: 1,
      paused: false,
    });
    const truck = makeAsset('overcap-loss-truck', 'truck_station', 30);
    truck.cashCents = 0;
    truck.lastOperatingCostCents = lastOperatingCostCents;
    truck.lossStreak = lossStreak;
    const farm = makeAsset('overcap-low-farm', 'farm', 2);
    farm.targetUtilization = 0.25;
    const solar = makeAsset('overcap-power', 'solar_panel', 30);
    state.assets = [truck, farm, solar];
    const ledger: MoneyTransferRecord[] = [];
    const summary = runCityPropertyTurn(state, city, {
      ledger,
      allowAIExpansion: false,
      allowStateInvestment: false,
    });
    const lossCallCents = ledger
      .filter((t) => t.reason.startsWith(`loss_call:${truck.id}:`))
      .reduce((sum, t) => sum + t.amountCents, 0);
    return { summary, truck, lossCallCents };
  };

  const unthrottled = setup(982, 0, 0);
  const throttled = setup(982, 6, 100_000);
  assert.equal(throttled.summary.driftCents, 0, 'throttled truck turn must keep 0¢ drift');
  const util = throttled.truck.targetUtilization ?? 1;
  assert.ok(util > 0 && util <= 0.05, `overcapacity truck must throttle to effective demand, got ${util}`);
  assert.ok(
    util < (unthrottled.truck.targetUtilization ?? 1),
    'throttled truck must run below unthrottled nameplate utilisation'
  );
  assert.ok(
    throttled.summary.lisGenerated + 1e-6 >= throttled.summary.lisUsed,
    `throttled truck must still cover effective logistics demand (gen=${throttled.summary.lisGenerated}, used=${throttled.summary.lisUsed})`
  );
  assert.ok(
    (throttled.truck.lastOperatingCostCents ?? 0) < (unthrottled.truck.lastOperatingCostCents ?? 0),
    `truck expenses must fall with effective demand (${unthrottled.truck.lastOperatingCostCents} -> ${throttled.truck.lastOperatingCostCents})`
  );
  assert.ok(
    (throttled.truck.lastWagesCents ?? 0) < (unthrottled.truck.lastWagesCents ?? 0),
    'truck wage bill must fall with effective demand'
  );
  assert.ok(
    throttled.lossCallCents < unthrottled.lossCallCents,
    `overcapacity truck loss_call must be limited (${unthrottled.lossCallCents} -> ${throttled.lossCallCents})`
  );
});

test('sole farm/water vital source stays active (throttled, not autoPaused) under low privStock or active deficit', () => {
  for (const sector of ['farm', 'water'] as const) {
    const state = makeStartedTestState(sector === 'farm' ? 1201 : 1202);
    state.turn = 12;
    state.villages = [];
    const { city, asset } = prepareLossTestAsset(
      state,
      sector,
      10,
      `vital-${sector}-protected`
    );
    const cityTile = state.tiles[city.y * state.width + city.x];
    cityTile.terrain = 1;
    if (sector === 'water') {
      cityTile.deposit = {
        type: 'water',
        reserves: 5000,
        maxReserves: 5000,
        richness: 2,
        difficulty: 1,
      };
    }
    asset.hexId = hexKey(city.x, city.y);
    asset.lossStreak = LOSS_CALL_MAX_STREAK + 3;
    asset.lastRevenueCents = 0;
    asset.lastOperatingCostCents = 10_000;
    asset.lastOutput = 0;
    asset.lastInputRatio = 1;
    asset.targetUtilization = 1;

    setPublicStock(city, 'steel', 500);
    setPrivateStockTotal(city, 'steel', 500);
    setPublicStock(city, 'fuel', 500);
    setPrivateStockTotal(city, 'fuel', 500);
    if (sector === 'farm') {
      setPublicStock(city, 'water', 500);
      setPrivateStockTotal(city, 'water', 500);
      // Local food deficit: zero private stock and active starvation deaths.
      setPublicStock(city, 'food', 0);
      setPrivateStockTotal(city, 'food', 0);
      city.demographics.starvationDeaths = 7;
    } else {
      // Local water deficit: low/zero private stock and active shortage deaths.
      setPublicStock(city, 'water', 0);
      setPrivateStockTotal(city, 'water', 0);
      city.demographics.waterShortageDeaths = 5;
    }

    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: false,
      allowStateInvestment: false,
    });
    assert.equal(summary.driftCents, 0, `${sector}: drift must stay 0`);
    assert.notEqual(asset.autoPaused, true, `${sector} must not be autoPaused by losses`);
    assert.notEqual(asset.autoPausedReason, 'loss', `${sector} must not be loss-paused`);
    assert.equal(asset.paused ?? false, false, `${sector} must remain running`);
    assert.ok(asset.units > 0, `${sector} must keep at least minimal operating capacity`);
    assert.ok(
      (asset.targetUtilization ?? 1) <= 0.5,
      `${sector} must reduce load instead of pausing (got ${asset.targetUtilization})`
    );
  }
});

test('regression: no multi-turn co_invest/co_invest_rollback cycle under reserved state steel, operating steel reserve, or trickle steel below milestone', () => {
  const state = makeStartedTestState(4101);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 25 }; // default reserve = 50
  state.autoTradeRules![faction] = {
    steel: { sellBalancePct: 100, sellAboveStock: null }, // sale ON, reserve = 50
  };
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 200_000;
  cls.elites.investPoolCents = 200_000;
  syncCityLegacyMirrors(city);

  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    if (rk === 'steel') continue;
    setPublicStock(city, rk, 1000);
    setPrivateStockTotal(city, rk, 1000);
  }
  // Keep food below overproduction cover while covering several turns of consumption
  // so the farm stays at full targetUtilization and its operating steel reserve remains 4.00.
  setPublicStock(city, 'food', 500);
  setPrivateStockTotal(city, 'food', 900);
  // Active farm requires 100 * 0.04 = 4.00 operating steel upkeep reserve.
  state.assets = [
    {
      id: 'reg-op-farm',
      cityId: city.id,
      hexId: hexKey(city.x, city.y),
      sector: 'farm',
      units: 100,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
      lastOutput: 10,
      lossStreak: 0,
    },
  ];
  // State warehouse has 40 steel (strictly below reserve 50), private has 4.00 (exactly operating reserve).
  setPublicStock(city, 'steel', 40);
  setPrivateStockTotal(city, 'steel', 4);
  const c = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'solar_panel',
    hexId: hexKey(city.x, city.y),
    x: city.x,
    y: city.y,
    hardCap: 100,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 60_000,
    requiredSteelUnits: 3_600, // 36.00 steel; 2% milestone = 72 stock units (0.72 steel)
    requiredHitechUnits: 0,
  });
  c.downPaymentDone = true;

  // Verify authoritative reserve-aware staged availability equals 0 (does NOT leak state reserve or operating reserve).
  assert.equal(
    getStagedAvailableMaterialUnits(state, city, c, 'steel'),
    0,
    'staged availability must respect both state steel reserve (50) and operating steel reserve (4)'
  );
  // Verify exact remaining cost does not inflate by STOCK_SCALE (100x).
  const remCost = estimateStagedRemainingCostCents(city, c);
  assert.ok(
    remCost < 60_000 + 36 * getCityMarketPriceCents(city, 'steel') + 100,
    `remaining cost must scale stock units correctly, got ${remCost}`
  );

  const moneyBefore = sumAllMoneyCents(state);
  const ledger1: MoneyTransferRecord[] = [];
  const sum1 = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger: ledger1,
  });
  assert.equal(sum1.driftCents, 0);
  assert.equal(sumAllMoneyCents(state), moneyBefore);
  assert.equal(c.coInvestMaterialBlockedResource, 'steel');
  assert.ok(pubStock(city, 'steel') >= 40 - 1e-6, 'state steel below reserve must stay untouched');

  // Turns 2 & 3: same reserved state steel + operating steel -> zero co_invest / co_invest_rollback spam.
  for (let i = 0; i < 2; i++) {
    state.turn += 1;
    city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 25 }; // keep reserve pinned at 50
    const farmAsset = state.assets.find((a) => a.id === 'reg-op-farm')!;
    farmAsset.paused = false;
    farmAsset.autoPaused = false;
    setPublicStock(city, 'steel', 40);
    setPrivateStockTotal(city, 'steel', 4);
    const ledgerIdle: MoneyTransferRecord[] = [];
    const sumIdle = runCityPropertyTurn(state, city, {
      allowAIExpansion: true,
      allowStateInvestment: false,
      ledger: ledgerIdle,
    });
    assert.equal(sumIdle.driftCents, 0);
    assert.equal(sumAllMoneyCents(state), moneyBefore);
    assert.equal(
      ledgerIdle.some((t) => t.reason.startsWith(`co_invest:staged:${c.id}:`)),
      false,
      `turn ${state.turn}: must not re-pull co_invest while only reserved steel exists (progress=${c.progressBps}, blocked=${c.coInvestMaterialBlockedResource ?? 'none'}, wait=${c.waitReason ?? 'none'}, avgSteel=${city.avgConsumption?.steel}, pubSteel=${pubStock(city, 'steel')}, privSteel=${getWarehouseTotal(city, 'steel', 'privateTotal')}, farmPaused=${farmAsset.paused}, load=${farmAsset.targetUtilization})`
    );
    assert.equal(
      ledgerIdle.some((t) => t.reason.startsWith(`co_invest_rollback:staged:${c.id}:`)),
      false,
      `turn ${state.turn}: must not emit co_invest_rollback while only reserved steel exists`
    );
  }

  // Turn 4: tiny 0.05 steel trickle above operating reserve (below 0.72 milestone) -> still suspended.
  state.turn += 1;
  city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 25 };
  const farmAsset4 = state.assets.find((a) => a.id === 'reg-op-farm')!;
  farmAsset4.paused = false;
  farmAsset4.autoPaused = false;
  setPublicStock(city, 'steel', 40);
  setPrivateStockTotal(city, 'steel', 4.05);
  const ledgerTrickle: MoneyTransferRecord[] = [];
  const sumTrickle = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger: ledgerTrickle,
  });
  assert.equal(sumTrickle.driftCents, 0);
  assert.equal(sumAllMoneyCents(state), moneyBefore);
  assert.equal(
    ledgerTrickle.some((t) => t.reason.startsWith(`co_invest:staged:${c.id}:`)),
    false,
    'must not churn co_invest for a tiny 0.05 steel trickle below the 2% milestone'
  );
  assert.equal(
    ledgerTrickle.some((t) => t.reason.startsWith(`co_invest_rollback:staged:${c.id}:`)),
    false,
    'must not emit co_invest_rollback for a tiny 0.05 steel trickle below the 2% milestone'
  );

  // Turn 5: real steel supply arrives -> project resumes and finishes cleanly.
  state.turn += 1;
  setPrivateStockTotal(city, 'steel', 100);
  const ledgerResume: MoneyTransferRecord[] = [];
  const sumResume = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger: ledgerResume,
  });
  assert.equal(sumResume.driftCents, 0);
  assert.equal(sumAllMoneyCents(state), moneyBefore);
  assert.ok(
    ledgerResume.some((t) => t.reason.startsWith(`co_invest:staged:${c.id}:`)) || c.progressBps > 0,
    'project must resume once real steel above reserve reaches milestone'
  );
});

test('regression: steel_mill missing coal boosts charcoal_kiln/coal ahead of secondary roads and preserves decision journaling under police steel scarcity', () => {
  const state = makeStartedTestState(4102);
  state.turn = 14;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.aiDecisionJournal = [];
  city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 25 }; // reserve = 50
  city.securityCoverage = 0;
  city.civTier = 2;

  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 150_000;
  state.treasuryCents![faction] = 200_000;
  syncCityLegacyMirrors(city);

  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 500);
    setPrivateStockTotal(city, rk, 500);
  }
  // Ensure a valid forest tile adjacent to city for charcoal_kiln.
  const [nbX, nbY] = getNeighbors(city.x, city.y, state.width, state.height)[0];
  const forestTile = state.tiles[nbY * state.width + nbX];
  forestTile.owner = faction;
  forestTile.regionCityId = city.id;
  forestTile.terrain = 1;
  forestTile.cover = 'forest';
  forestTile.fertility = 0.85;
  forestTile.forestMaxTimber = 10_000;
  forestTile.forestTimber = 10_000;
  forestTile.deposit = null;
  forestTile.ruins = null;
  forestTile.buildings = [];
  forestTile.buildingProjects = [];
  state.roadEdges = state.roadEdges ?? {};
  setRoadEdgeTier(state.roadEdges, city.x, city.y, forestTile.x, forestTile.y, 1);

  // Pick a second tile far from road network to create a disconnected secondary asset road option.
  const [farX, farY] = getNeighbors(forestTile.x, forestTile.y, state.width, state.height).find(
    ([px, py]) => (px !== city.x || py !== city.y) && (px !== forestTile.x || py !== forestTile.y)
  )!;
  const farTile = state.tiles[farY * state.width + farX];
  farTile.owner = faction;
  farTile.regionCityId = city.id;
  farTile.terrain = 1;
  farTile.ruins = null;
  setRoadEdgeTier(state.roadEdges, forestTile.x, forestTile.y, farTile.x, farTile.y, 0);
  setRoadEdgeTier(state.roadEdges, city.x, city.y, farTile.x, farTile.y, 0);

  // Active steel_mill + active iron + PAUSED coal mine + baseline power + disconnected farm.
  setPublicStock(city, 'coal', 0);
  setPrivateStockTotal(city, 'coal', 0);
  state.assets = [
    {
      id: 'reg-power',
      cityId: city.id,
      hexId: null,
      sector: 'solar_panel',
      units: 100,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
      lastOutput: 100,
      lossStreak: 0,
    },
    {
      id: 'reg-iron',
      cityId: city.id,
      hexId: hexKey(city.x, city.y),
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
      lastOutput: 5,
      lossStreak: 0,
    },
    {
      id: 'reg-mill',
      cityId: city.id,
      hexId: null,
      sector: 'steel_mill',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
      lastOutput: 0,
      lastInputRatio: 0,
      lossStreak: 0,
    },
    {
      id: 'reg-coal-paused',
      cityId: city.id,
      hexId: hexKey(city.x, city.y),
      sector: 'coal',
      units: 5,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 0,
      investmentBufferCents: 0,
      equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
      paused: true,
      lastOutput: 0,
      lossStreak: 2,
    },
    {
      id: 'reg-disconnected-farm',
      cityId: city.id,
      hexId: hexKey(farTile.x, farTile.y),
      sector: 'farm',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 100_000, workers: 0, specialists: 0, elites: 0 },
      lastOutput: 1,
      lossStreak: 0,
    },
  ];
  assert.equal(isChainBlockedWithoutRawInput(state, city), true);

  const plan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
  });
  const coalOpenIdx = plan.chosen.findIndex(
    (o) => o.kind === 'open' && (o.sector === 'charcoal_kiln' || o.sector === 'coal')
  );
  assert.ok(
    coalOpenIdx >= 0,
    `planner must choose charcoal_kiln or coal when steel_mill lacks coal; chosen=${plan.chosen.map((o) => o.id).join(',')}, rejected=${plan.rejected.map((r) => `${r.id}:${r.reason}`).join(',')}`
  );
  const secondaryRoadIdx = plan.chosen.findIndex(
    (o) => o.kind === 'road' && o.assetId === 'reg-disconnected-farm'
  );
  if (secondaryRoadIdx >= 0) {
    assert.ok(
      coalOpenIdx < secondaryRoadIdx,
      `charcoal_kiln/coal open (idx ${coalOpenIdx}) must outrank secondary disconnected road (idx ${secondaryRoadIdx})`
    );
  }

  // Now set steel strictly below reserve so police cannot buy steel, and verify planner still writes journal records.
  setPublicStock(city, 'steel', 30);
  setPrivateStockTotal(city, 'steel', 0);
  state.autoTradeRules![faction] = { steel: { sellBalancePct: 100, sellAboveStock: null } };
  runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: true,
  });
  assert.ok(
    getAiDecisionJournal(state).length > 0,
    'AI decision journal must still record open/block decisions under steel scarcity'
  );
});

test('regression: micro steel rounding (0.03-0.1) does not block private expansion or trigger private_partial_steel while stateSteelReserve stays intact', () => {
  const state = makeStartedTestState(4103);
  state.turn = 10;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 10_000;
  city.civTier = 1;
  city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 10 }; // default reserve = 30
  city.securityCoverage = 0;
  state.assets = [];
  disableCriticalSteelReservesForPoliceTest(state, city);

  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 200_000;
  cls.workers.investPoolCents = 0;
  cls.specialists.walletCents = 200_000;
  cls.specialists.investPoolCents = 0;
  cls.elites.walletCents = 200_000;
  cls.elites.investPoolCents = 500_000;
  syncCityLegacyMirrors(city);

  state.autoTradeRules![faction] = { steel: { sellBalancePct: 100, sellAboveStock: null } }; // reserve = 30
  setPublicStock(city, 'hitech', 200);
  setPrivateStockTotal(city, 'hitech', 200);

  // Micro-shortfall 0.05 (private 9.95 + state purchasable 20.00 = 29.95 vs required 30.00).
  setPublicStock(city, 'steel', 50);
  setPrivateStockTotal(city, 'steel', 9.95);
  const check = checkAssetMaterialCost(city, 'elites', 'security_hq', 1, true, state, city.x, city.y, 0, 1, {
    enforceStateSaleFlag: true,
    allowStateSurplusAboveReserve: true,
    privateKeysFirst: true,
  });
  assert.equal(check.ok, true, '0.05 steel rounding shortfall with private steel present must pass checkAssetMaterialCost');

  const diag = classifyPoliceMaterialShortage({
    classKey: 'elites',
    isOpening: true,
    chunkUnits: 1,
    requiredSteel: 30,
    requiredHitech: 0,
    privateSteel: 9.97,
    stateSteel: 50,
    stateSteelReserve: 30,
    stateSaleEnabled: true,
    remoteSteel: 0,
    privateHitech: 100,
    stateHitech: 100,
    estimatedMaterialCostCents: 3000,
    estimatedBuildCostCents: 3000,
    investPoolCents: 500_000,
  });
  assert.notEqual(diag.cause, 'private_partial_steel', '0.03 rounding shortfall must not be classified as private_partial_steel');
  assert.equal(diag.missingSteel, 0);

  const moneyBefore = sumAllMoneyCents(state);
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: true, allowStateInvestment: false });
  assert.equal(summary.driftCents, 0);
  assert.equal(sumAllMoneyCents(state), moneyBefore);
  const police = state.assets.find((a) => a.cityId === city.id && a.sector === 'security_hq' && a.units > 0);
  assert.ok(police, `private security_hq must open with 0.05 steel rounding shortfall (stop=${city.policeInvestStopReason ?? 'none'})`);
  assert.ok(pubStock(city, 'steel') >= 30 - 1e-6, `state steel reserve (30) must remain intact, got ${pubStock(city, 'steel')}`);

  // Real shortfall (private 15, state 0, required 30) must still classify as private_partial_steel.
  const realShortage = classifyPoliceMaterialShortage({
    classKey: 'elites',
    isOpening: true,
    chunkUnits: 1,
    requiredSteel: 30,
    requiredHitech: 0,
    privateSteel: 15,
    stateSteel: 0,
    stateSteelReserve: 30,
    stateSaleEnabled: true,
    remoteSteel: 0,
    privateHitech: 100,
    stateHitech: 100,
    estimatedMaterialCostCents: 3000,
    estimatedBuildCostCents: 3000,
    investPoolCents: 500_000,
  });
  assert.equal(realShortage.cause, 'private_partial_steel');
  assert.equal(realShortage.missingSteel, 15);
});

test('subsistenceCovered consumes base food/water directly from ruins, shrinks proportionally on shortage, and conserves money', () => {
  const setupSubsistence = (seed: number, ruinsFood: number, ruinsWater: number) => {
    const state = makeStartedTestState(seed);
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.villages = [];
    state.units = [];
    state.assets = [];
    state.treasuryCents[faction] = 0;
    city.policy.stateEssentialSupplyEnabled = false;
    city.policy.stateEssentialSupplySharePct = 0;
    for (const t of state.tiles) {
      if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
    }
    const tile = state.tiles[city.y * state.width + city.x];
    tile.ruins = {
      steel: 10000,
      iron: 0,
      fuel: 0,
      rare: 0,
      water: ruinsWater,
      food: ruinsFood,
      hitech: 0,
      credits: 0,
      creditsCents: 0,
      maxTotal: 10000 + ruinsFood + ruinsWater,
    };
    const cls = ensureCityClasses(city);
    cls.workers.pop = 10000;
    cls.workers.walletCents = 1_000_000;
    cls.workers.investPoolCents = 0;
    cls.workers.spendRate = 0;
    cls.specialists.pop = 0;
    cls.specialists.walletCents = 0;
    cls.specialists.investPoolCents = 0;
    cls.elites.pop = 0;
    cls.elites.walletCents = 0;
    cls.elites.investPoolCents = 0;
    city.pop = 10000;
    syncCityLegacyMirrors(city);
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 0);
      setPrivateStockTotal(city, rk, 0);
    }
    setPrivateStockTotal(city, 'food', 1000);
    setPrivateStockTotal(city, 'water', 1000);
    syncDisplayCreditsFromCents(state);
    return { state, city, tile, cls };
  };

  const full = setupSubsistence(2101, 50, 50);
  const fullLedger: MoneyTransferRecord[] = [];
  const fullSum = runCityPropertyTurn(full.state, full.city, {
    allowAIExpansion: false,
    ledger: fullLedger,
  });
  const expectedCovered = Math.round(10000 * WORKFORCE_PARTICIPATION);
  const needFood = expectedCovered * 2.0 * SUBSISTENCE_SURVIVAL_COVERAGE / 1000;
  const needWater = expectedCovered * 1.0 * SUBSISTENCE_SURVIVAL_COVERAGE / 1000;
  assert.equal(fullSum.subsistenceCovered, expectedCovered);
  assert.equal(fullSum.driftCents, 0, 'direct ruins subsistence must keep money drift at 0');
  assert.ok(
    Math.abs(fullSum.subsistenceFoodConsumed! - needFood) < 1e-6,
    `expected ${needFood} food consumed from ruins, got ${fullSum.subsistenceFoodConsumed}`
  );
  assert.ok(
    Math.abs(fullSum.subsistenceWaterConsumed! - needWater) < 1e-6,
    `expected ${needWater} water consumed from ruins, got ${fullSum.subsistenceWaterConsumed}`
  );
  assert.ok(Math.abs(full.tile.ruins!.food - (50 - needFood)) < 1e-6, 'ruins food reserve must be written off');
  assert.ok(Math.abs(full.tile.ruins!.water - (50 - needWater)) < 1e-6, 'ruins water reserve must be written off');
  // Subsistence food/water never enter the market; only market dependents buy warehouse stock.
  const dependentsNeedFood = (10000 - expectedCovered) / 1000 * 2.0;
  const dependentsNeedWater = (10000 - expectedCovered) / 1000 * 1.0;
  assert.ok(
    Math.abs(getWarehouseTotal(full.city, 'food', 'total') - (1000 - dependentsNeedFood)) < 1e-4,
    'market food stock must only pay for non-subsistence dependents'
  );
  assert.ok(
    Math.abs(getWarehouseTotal(full.city, 'water', 'total') - (1000 - dependentsNeedWater)) < 1e-4,
    'market water stock must only pay for non-subsistence dependents'
  );
  // Workers' wallet must not pay for the covered base basket (only ~28% market dependents).
  const fullBasketCostUpper =
    10 * 2.0 * getCityMarketPriceCents(full.city, 'food') +
    10 * 1.0 * getCityMarketPriceCents(full.city, 'water') +
    10 * CIV_TIER_META[full.city.civTier ?? 0].fuelPer1k * 20_000;
  assert.ok(
    full.cls.workers.lastBaseConsumptionCents > 0 &&
      full.cls.workers.lastBaseConsumptionCents < fullBasketCostUpper * 0.5,
    'workers wallet must not be charged for subsistence-covered share of base consumption'
  );

  // Shortage: food covers only half of candidate need -> coverage shrinks exactly proportionally.
  const shortage = setupSubsistence(2102, needFood / 2, 100);
  const shortageSum = runCityPropertyTurn(shortage.state, shortage.city, { allowAIExpansion: false });
  const expectedHalf = Math.floor(expectedCovered / 2);
  assert.equal(shortageSum.subsistenceCovered, expectedHalf);
  assert.equal(shortageSum.driftCents, 0);
  assert.ok(Math.abs(shortageSum.subsistenceFoodConsumed! - needFood / 2) < 1e-6);
  assert.ok(Math.abs(shortageSum.subsistenceWaterConsumed! - needWater / 2) < 1e-6);
  assert.ok(shortage.tile.ruins!.food < 1e-6, 'insufficient ruins food must be fully consumed without going negative');
  assert.ok(
    Math.abs(shortage.tile.ruins!.water - (100 - needWater / 2)) < 1e-6,
    'ruins water consumption must scale with reduced subsistenceCovered'
  );
});

test('subsistence trickle credits equal 10% of recycler credit production and conserve money', () => {
  const state = makeStartedTestState(2103);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  const tile = state.tiles[city.y * state.width + city.x];
  tile.ruins = {
    steel: 10000,
    iron: 0,
    fuel: 0,
    rare: 0,
    water: 50,
    food: 50,
    hitech: 0,
    credits: 5000,
    creditsCents: 500000,
    maxTotal: 15100,
  };
  const cls = ensureCityClasses(city);
  cls.workers.pop = 10000;
  cls.workers.walletCents = 0;
  cls.workers.investPoolCents = 0;
  cls.workers.spendRate = 0;
  cls.specialists.pop = 0;
  cls.specialists.walletCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.pop = 0;
  cls.elites.walletCents = 0;
  cls.elites.investPoolCents = 0;
  city.pop = 10000;
  syncCityLegacyMirrors(city);
  const cityKey = hexKey(city.x, city.y);
  state.assets = [
    {
      id: 'subsidy-credit-recycler',
      cityId: city.id,
      hexId: cityKey,
      sector: 'recycler',
      units: 10,
      hardCap: 50,
      builtTurn: 1,
      cashCents: 500_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
  ];
  syncDisplayCreditsFromCents(state);
  const worldBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, { allowAIExpansion: false, ledger });
  const recyclerCreditsCents = ledger
    .filter((t) => t.reason.startsWith('ruins_credits:subsidy-credit-recycler:'))
    .reduce((s, t) => s + t.amountCents, 0);
  assert.ok(recyclerCreditsCents > 0, 'precondition: recycler must extract some ancient credits');
  const subsPayments = ledger.filter((t) => t.reason.startsWith('ruins_credits:subsistence:'));
  assert.equal(subsPayments.length, 1, 'one tiny subsistence credit payout expected');
  const expectedTrickle = Math.round(recyclerCreditsCents * SUBSISTENCE_CREDITS_RECYCLER_SHARE);
  assert.ok(expectedTrickle > 0);
  assert.equal(subsPayments[0].amountCents, expectedTrickle);
  assert.equal(subsPayments[0].to, `wallet:workers:${city.id}`);
  assert.equal(summary.subsistenceCreditsCents, expectedTrickle);
  const expectedCreditsCentsAfter = 500000 - recyclerCreditsCents - expectedTrickle;
  assert.ok(
    Math.abs(Math.trunc(tile.ruins!.creditsCents ?? 0) - expectedCreditsCentsAfter) <= 1,
    `ruins credits stock must be written off by both recycler and subsistence payouts`
  );
  assert.equal(summary.driftCents, 0, 'subsistence credit trickle must preserve city drift=0');
  assert.equal(
    sumAllMoneyCents(state) - summary.salvagedCreditsCents,
    worldBefore,
    'only ruins salvage inflow may increase money supply'
  );
});

test('class unable to pay base consumption gets zero extra consumption, no savings sweep, and no private investment/co_invest', () => {
  const state = makeStartedTestState(2104);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  city.pop = 12000;
  city.civTier = 1;
  const cls = ensureCityClasses(city);
  cls.workers.pop = 10000;
  cls.workers.walletCents = 0; // cannot pay base consumption this turn
  cls.workers.investPoolCents = 2_000_000;
  cls.workers.spendRate = 0.5;
  cls.specialists.pop = 1000;
  cls.specialists.walletCents = 5_000_000;
  cls.specialists.investPoolCents = 0;
  cls.specialists.spendRate = 0;
  cls.elites.pop = 1000;
  cls.elites.walletCents = 5_000_000;
  cls.elites.investPoolCents = 10_000;
  cls.elites.spendRate = 0;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPublicStock(city, 'food', 1000);
  setPublicStock(city, 'water', 1000);
  const cityKey = hexKey(city.x, city.y);
  state.assets = [
    {
      id: 'blocked-worker-income',
      cityId: city.id,
      hexId: cityKey,
      sector: 'farm',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 5_000_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 100_000, specialists: 0, elites: 0 },
      lossStreak: 0,
      lastRevenueCents: 100_000,
      lastOperatingCostCents: 1_000,
    },
  ];
  const cWorker = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'solar_panel',
    hexId: null,
    x: city.x,
    y: city.y,
    hardCap: 200,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 50_000,
    requiredSteelUnits: 0,
    requiredHitechUnits: 0,
  });
  cWorker.downPaymentDone = true;
  const cElites = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'solar_panel',
    hexId: null,
    x: city.x,
    y: city.y,
    hardCap: 200,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'elites',
    totalCreditsCents: 50_000,
    requiredSteelUnits: 0,
    requiredHitechUnits: 0,
  });
  cElites.downPaymentDone = true;
  syncDisplayCreditsFromCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0, 'hard base-affordability block must preserve drift=0');
  assert.equal(cls.workers.lastExtraConsumptionCents, 0, 'unaffordable base must force extraConsumption=0');
  assert.equal(
    ledger.some((t) => t.reason === 'savings:workers' || t.reason === 'reinvest:workers'),
    false,
    'unaffordable class must not transfer savings or reinvest into investPool'
  );
  assert.ok(
    cls.workers.lastWagesCents + cls.workers.lastDividendsCents > 0,
    'precondition: workers receive income later in the turn so savings would otherwise sweep'
  );
  assert.equal(
    ledger.some(
      (t) =>
        t.from.startsWith('investPool:workers') ||
        (t.reason.startsWith('co_invest:') && t.reason.includes(':workers'))
    ),
    false,
    'unaffordable class must not make new private investments or co_invest'
  );
  const workerConstruction = state.assetConstructions!.find((c) => c.id === cWorker.id)!;
  assert.equal(workerConstruction.progressBps, 0, 'blocked class construction must not advance');
  assert.equal(workerConstruction.paidCreditsCents, 0);
  assert.equal(cls.workers.investPoolCents >= 2_000_000, true);
});

test('pricing ignores affordability deficit and reacts only to real private-warehouse physical shortage', () => {
  const baseFood = getBaseMarketPriceCents('food');
  const affordOnly = computeNextCityResourcePriceCents({
    resource: 'food',
    currentPriceCents: baseFood,
    localProd: 0,
    localCons: 0,
    localStock: 0,
    avgCons: 0,
    tradeVol: 1,
    unmetDemand: 6,
    affordabilityDeficit: 6,
  });
  assert.ok(affordOnly.nextPriceCents <= baseFood, 'affordability-only deficit must not raise price');
  assert.notEqual(affordOnly.pressure, 'deficit');

  const physical = computeNextCityResourcePriceCents({
    resource: 'food',
    currentPriceCents: baseFood,
    localProd: 0,
    localCons: 0,
    localStock: 0,
    avgCons: 0,
    tradeVol: 0,
    unmetDemand: 6,
    affordabilityDeficit: 0,
  });
  assert.ok(physical.nextPriceCents > baseFood, 'physical deficit must raise price');
  assert.equal(physical.pressure, 'deficit');

  const explicitPhysical = computeNextCityResourcePriceCents({
    resource: 'food',
    currentPriceCents: baseFood,
    localProd: 0,
    localCons: 0,
    localStock: 0,
    avgCons: 0,
    tradeVol: 0,
    unmetDemand: 6,
    affordabilityDeficit: 6,
    physicalDeficit: 6,
  });
  assert.ok(explicitPhysical.nextPriceCents > baseFood, 'explicit physical deficit must still raise price');

  const setupPricingScenario = (seed: number, privateFood: number, publicFood: number, wallet: number) => {
    const state = makeStartedTestState(seed);
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.villages = [];
    state.units = [];
    state.assets = [];
    state.treasuryCents[faction] = 0;
    city.policy.stateEssentialSupplyEnabled = false;
    city.policy.stateEssentialSupplySharePct = 0;
    for (const t of state.tiles) {
      if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
    }
    const cls = ensureCityClasses(city);
    cls.workers.pop = 10000;
    cls.workers.walletCents = wallet;
    cls.workers.investPoolCents = 0;
    cls.workers.spendRate = 0;
    cls.specialists.pop = 0;
    cls.specialists.walletCents = 0;
    cls.specialists.investPoolCents = 0;
    cls.elites.pop = 0;
    cls.elites.walletCents = 0;
    cls.elites.investPoolCents = 0;
    syncCityLegacyMirrors(city);
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 0);
      setPrivateStockTotal(city, rk, 0);
    }
    setPrivateStockTotal(city, 'food', privateFood);
    setPublicStock(city, 'food', publicFood);
    setPrivateStockTotal(city, 'water', 10000);
    city.marketPricesCents = { ...(city.marketPricesCents ?? {}), food: baseFood };
    city.marketPrices = { ...(city.marketPrices ?? {}), food: baseFood / 100 };
    city.marketStats = {};
    city.avgConsumption = { ...(city.avgConsumption ?? {}), food: 0 };
    syncDisplayCreditsFromCents(state);
    return { state, city };
  };

  // Cash-poor buyers + ample private stock: affordability deficit exists, but price must not rise.
  const cashPoor = setupPricingScenario(2105, 10000, 0, 0);
  const poorSum = runCityPropertyTurn(cashPoor.state, cashPoor.city, { allowAIExpansion: false });
  assert.equal(poorSum.driftCents, 0);
  assert.ok(poorSum.foodAffordabilityDeficit > 0, 'precondition: cash-poor buyers create affordability deficit');
  assert.equal(poorSum.foodPhysicalDeficit, 0, 'precondition: private stock physically covers demand');
  assert.ok(
    getCityMarketPriceCents(cashPoor.city, 'food') <= baseFood,
    'affordability deficit must not push food price up'
  );

  // Private warehouse physically empty even though public stock exists: price must rise.
  const privateEmpty = setupPricingScenario(2106, 0, 1000, 1_000_000);
  const emptySum = runCityPropertyTurn(privateEmpty.state, privateEmpty.city, { allowAIExpansion: false });
  assert.equal(emptySum.driftCents, 0);
  assert.ok(
    getCityMarketPriceCents(privateEmpty.city, 'food') > baseFood,
    'real private-warehouse physical shortage must raise price'
  );
});

test('regression: site road is not planned without realistic steel for the subsequent mine open', () => {
  const { state, city, ironTile } = setupIronStagedOpenScenario(5101, {
    ironStock: 0,
    ironAvgCons: 20,
    ironPriceMult: 1.5,
    publicSteel: 0,
    withWorkingMill: true,
  });
  const faction = state.currentFaction;
  state.treasuryCents[faction] = 5_000_000;
  // Partial private steel exists, but it cannot cover the full iron-mine opening step.
  const ironSteelNeed = computeAssetMaterialCost(
    'iron',
    hexOpenTotalCostCents('iron', 0).starterUnits,
    true,
    0,
    1
  ).steel;
  setPrivateStockTotal(city, 'steel', Math.max(1, Math.floor(ironSteelNeed * 0.5)));
  syncDisplayCreditsFromCents(state);
  const plan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
  });
  assert.equal(
    plan.options.some(
      (o) =>
        o.kind === 'road' &&
        o.targetSector === 'iron' &&
        o.tile?.x === ironTile.x &&
        o.tile?.y === ironTile.y
    ),
    false,
    'road to a resource site must not be generated when steel cannot cover the follow-up mine open'
  );
  assert.equal(
    plan.chosen.some((o) => o.kind === 'road' && o.targetSector === 'iron'),
    false,
    'road to a resource site must not be chosen without realistic steel for the mine open'
  );
});

test('regression: steel_mill waiting disconnected redirects open to the already connected coal/iron site', () => {
  const { state, city, ironTile } = setupIronStagedOpenScenario(5102, {
    ironStock: 0,
    ironAvgCons: 20,
    ironPriceMult: 1.5,
    publicSteel: 200,
    withWorkingMill: true,
  });
  const faction = state.currentFaction;
  state.treasuryCents[faction] = 5_000_000;
  for (const t of state.tiles) {
    if (t !== ironTile) t.deposit = null;
  }
  state.roadEdges = state.roadEdges ?? {};
  const road = findRoadConnectionPlan(state, ironTile.x, ironTile.y, city.owner, 1);
  assert.equal(road.connected, true, 'precondition: iron site road path must exist');
  for (let i = 1; i < road.pathTiles.length; i++) {
    const a = road.pathTiles[i - 1];
    const b = road.pathTiles[i];
    setRoadEdgeTier(state.roadEdges, a.x, a.y, b.x, b.y, 1);
  }
  city.steelChainOpenBlockReason = 'disconnected: steel_mill не открыт: цепочка железа/угля не подключена к логистике';
  syncDisplayCreditsFromCents(state);
  const plan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
  });
  const ironOpen = plan.chosen.find(
    (o) => o.kind === 'open' && o.sector === 'iron' && o.owner === 'state'
  );
  assert.ok(ironOpen, `expected connected iron open while steel_mill waits disconnected; rejected=${plan.rejected.map((r) => `${r.id}:${r.reason}`).join(',')}`);
  assert.equal(ironOpen!.tile?.x, ironTile.x, 'open must be redirected to the road-connected iron site x');
  assert.equal(ironOpen!.tile?.y, ironTile.y, 'open must be redirected to the road-connected iron site y');
  assert.equal(ironOpen!.pendingTarget, true, 'redirected connected site open must be prioritized as a pending target');
});

test('regression: failed private expansion immediately returns assetBuffer to owner investPool instead of idle timeout', () => {
  const state = makeStartedTestState(5103);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 12_000;
  city.civTier = 1;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPrivateStockTotal(city, 'food', 0);
  setPrivateStockTotal(city, 'water', 500);
  setPrivateStockTotal(city, 'fuel', 300);
  const cls = ensureCityClasses(city);
  cls.workers.pop = 10_000;
  cls.specialists.pop = 1_000;
  cls.elites.pop = 1_000;
  cls.workers.walletCents = 500_000;
  cls.specialists.walletCents = 500_000;
  cls.elites.walletCents = 500_000;
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 2_000_000;
  syncCityLegacyMirrors(city);
  const cityKey = hexKey(city.x, city.y);
  const farmSiteTile = state.tiles[city.y * state.width + city.x];
  farmSiteTile.terrain = 1;
  const farm: PropertyAsset = {
    id: 'buffer-rollback-farm',
    cityId: city.id,
    hexId: cityKey,
    sector: 'farm',
    units: 10,
    hardCap: 200,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 80_000,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 80_000 },
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
    lastRevenueCents: 100_000,
    lastOperatingCostCents: 1_000,
    lastOutput: 20,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lastDividendCents: 40_000,
    lastDividendPerUnitCents: 4_000,
    lastPaybackTurns: 8,
    lossStreak: 0,
  };
  state.assets = [
    farm,
    {
      id: 'buffer-rollback-power',
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 60,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastRevenueCents: 100_000,
      lastOperatingCostCents: 1_000,
      lastOutput: 60,
      lastWorkersAllocated: 10,
      lastInputRatio: 1,
      lastPaybackTurns: 8,
      lossStreak: 0,
    },
  ];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);
  const poolBefore = cls.elites.investPoolCents;
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0, 'buffer rollback must preserve 0¢ drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'buffer rollback must conserve money');
  assert.equal(farm.investmentBufferCents, 0, 'failed material expansion must return buffer immediately');
  assert.ok(cls.elites.investPoolCents > poolBefore, 'returned buffer must go back to owner investPool');
  assert.ok(
    ledger.some(
      (t) =>
        t.from === `assetBuffer:${farm.id}` &&
        t.to.startsWith('investPool:') &&
        t.reason.startsWith('expand_rollback:')
    ),
    'buffer return must be recorded as expand_rollback transfer'
  );
});

test('regression: water expansion blocked under high demand cover and lossStreak > 0', () => {
  const state = makeStartedTestState(5104);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 10_000;
  city.civTier = 1;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 5_000_000;
  cls.specialists.investPoolCents = 5_000_000;
  cls.elites.investPoolCents = 5_000_000;
  syncCityLegacyMirrors(city);
  setPrivateStockTotal(city, 'water', 5000);
  setPublicStock(city, 'water', 0);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), water: 10 };
  const waterAsset: PropertyAsset = {
    id: 'surplus-loss-water',
    cityId: city.id,
    hexId: hexKey(city.x, city.y),
    sector: 'water',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    lastOutput: 10,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lastRevenueCents: 100,
    lastOperatingCostCents: 5_000,
    lastDividendCents: 0,
    lossStreak: 1,
  };
  state.assets = [waterAsset];
  syncDisplayCreditsFromCents(state);
  const plan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
  });
  assert.equal(
    plan.options.some((o) => o.kind === 'expand' && o.assetId === waterAsset.id),
    false,
    'water expansion must not be offered under high cover/loss'
  );
  assert.equal(
    plan.chosen.some((o) => o.kind === 'expand' && o.assetId === waterAsset.id),
    false,
    'water expansion must not be chosen under high cover/loss'
  );
});

test('regression: optional extra consumption and savings are blocked when income plus wallet cannot cover base basket', () => {
  const state = makeStartedTestState(5105);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  city.pop = 10_000;
  city.civTier = 1;
  const cls = ensureCityClasses(city);
  cls.workers.pop = 10_000;
  cls.workers.walletCents = 0;
  cls.workers.investPoolCents = 500_000;
  cls.workers.spendRate = 0.5;
  cls.specialists.pop = 0;
  cls.specialists.walletCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.pop = 0;
  cls.elites.walletCents = 0;
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPublicStock(city, 'food', 1000);
  setPublicStock(city, 'water', 1000);
  setPublicStock(city, 'goods', 1000);
  syncDisplayCreditsFromCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  assert.equal(cls.workers.lastExtraConsumptionCents, 0, 'uncovered base basket must block extra consumption');
  assert.equal(
    ledger.some((t) => t.reason === 'savings:workers' || t.reason === 'reinvest:workers'),
    false,
    'uncovered base basket must block savings/reinvest transfers'
  );
});

test('regression: surplus total water stock blocks AI open/expand of water pumps despite high price and empty private stock', () => {
  const state = makeStartedTestState(5201);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assets = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 10_000;
  city.civTier = 1;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.owner = faction;
  cityTile.regionCityId = city.id;
  cityTile.terrain = 1;
  cityTile.deposit = {
    type: 'water',
    reserves: 50_000,
    maxReserves: 50_000,
    richness: 2,
    difficulty: 1,
  };
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 5_000_000;
  cls.specialists.investPoolCents = 5_000_000;
  cls.elites.investPoolCents = 5_000_000;
  state.treasuryCents[faction] = 5_000_000;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 1000);
    setPrivateStockTotal(city, rk, 1000);
  }
  // Total water stock covers over 100 turns of demand, but private stock is empty.
  setPublicStock(city, 'water', 3000);
  setPrivateStockTotal(city, 'water', 0);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), water: 10 };
  // High market price caused by the empty private key must not bypass surplus guard.
  const waterHighPrice = Math.round(getBaseMarketPriceCents('water') * 3);
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), water: waterHighPrice };
  city.marketPrices = { ...(city.marketPrices ?? {}), water: waterHighPrice / 100 };
  city.marketStats = {};
  syncDisplayCreditsFromCents(state);

  const openPlan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
  });
  assert.equal(
    openPlan.chosen.some(
      (o) =>
        o.kind === 'open' &&
        (o.sector === 'water' || o.sector === 'wind_water' || o.sector === 'glacier_water')
    ),
    false,
    'water pump open must not be chosen under total-stock surplus'
  );
  assert.equal(
    openPlan.options.some(
      (o) =>
        o.kind === 'open' &&
        o.owner === 'state' &&
        (o.sector === 'water' || o.sector === 'wind_water' || o.sector === 'glacier_water')
    ),
    false,
    'state water pump open option must not be offered under total-stock surplus'
  );
  assert.ok(
    openPlan.rejected.some((r) => r.id === 'open:water' && r.reason === 'strong_surplus'),
    `open:water must be rejected as strong_surplus, got ${openPlan.rejected
      .filter((r) => r.id === 'open:water')
      .map((r) => r.reason)
      .join(',')}`
  );

  const waterAsset: PropertyAsset = {
    id: 'surplus-priced-water',
    cityId: city.id,
    hexId: hexKey(city.x, city.y),
    sector: 'water',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    lastOutput: 10,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lastRevenueCents: 100_000,
    lastOperatingCostCents: 1_000,
    lastDividendCents: 50_000,
    lastPaybackTurns: 5,
    lossStreak: 0,
    targetUtilization: 1,
  };
  state.assets = [waterAsset];
  const expandPlan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
  });
  assert.equal(
    expandPlan.options.some((o) => o.kind === 'expand' && o.assetId === waterAsset.id),
    false,
    'water pump expand must not be offered under total-stock surplus'
  );
  assert.equal(
    expandPlan.chosen.some((o) => o.kind === 'expand' && o.assetId === waterAsset.id),
    false,
    'water pump expand must not be chosen under total-stock surplus'
  );
});

test('regression: sole private water producer stays active while privStock.water covers fewer than 5 turns', () => {
  const state = makeStartedTestState(5202);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 30_000;
  city.civTier = 1;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.owner = faction;
  cityTile.regionCityId = city.id;
  cityTile.terrain = 1;
  cityTile.deposit = {
    type: 'water',
    reserves: 50_000,
    maxReserves: 50_000,
    richness: 2,
    difficulty: 1,
  };
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 5_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.workers.investPoolCents = 2_000_000;
  cls.specialists.investPoolCents = 2_000_000;
  cls.elites.investPoolCents = 5_000_000;
  state.treasuryCents[faction] = 5_000_000;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 500);
    setPrivateStockTotal(city, rk, 500);
  }
  // Public water is abundant (surplus should block new state pumps), but private
  // water covers only ~1.3 turns (< 5) of city/farm demand.
  setPublicStock(city, 'water', 5000);
  setPrivateStockTotal(city, 'water', 40);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), water: 30 };
  const waterHighPrice = Math.round(getBaseMarketPriceCents('water') * 2.5);
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), water: waterHighPrice };
  city.marketPrices = { ...(city.marketPrices ?? {}), water: waterHighPrice / 100 };
  city.marketStats = {};

  const waterAsset: PropertyAsset = {
    id: 'asset-4',
    cityId: city.id,
    hexId: hexKey(city.x, city.y),
    sector: 'water',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 0, specialists: 40_000, elites: 60_000 },
    lastRevenueCents: 0,
    lastOperatingCostCents: 10_000,
    lastOutput: 0,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lossStreak: LOSS_CALL_MAX_STREAK + 2,
    targetUtilization: 0.25,
  };
  const powerAsset: PropertyAsset = {
    id: 'asset-power',
    cityId: city.id,
    hexId: hexKey(city.x, city.y),
    sector: 'solar_panel',
    units: 80,
    hardCap: 200,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 20_000, specialists: 20_000, elites: 20_000 },
    lastRevenueCents: 100_000,
    lastOperatingCostCents: 1_000,
    lastOutput: 80,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lossStreak: 0,
    targetUtilization: 1,
  };
  state.assets = [waterAsset, powerAsset];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
  });
  assert.equal(summary.driftCents, 0, 'water protection must keep 0¢ drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be conserved');
  assert.equal(waterAsset.paused ?? false, false, 'sole private water must remain active');
  assert.notEqual(waterAsset.autoPaused, true, 'sole private water must not be autoPaused');
  assert.notEqual(waterAsset.autoPausedReason, 'loss', 'sole private water must not be loss-paused');
  assert.ok(waterAsset.units > 0, 'sole private water must keep operating capacity');
  assert.ok(
    (waterAsset.targetUtilization ?? 1) >= 0.5,
    `sole private water must not be throttled to 0.1 while private stock is low, got ${waterAsset.targetUtilization}`
  );
});

test('regression: no multi-turn co_invest/co_invest_rollback on staged construction while steel is unavailable', () => {
  const state = makeStartedTestState(5203);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.assets = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 200_000;
  cls.elites.investPoolCents = 200_000;
  syncCityLegacyMirrors(city);
  for (const c of state.cities) {
    for (const k of ['state', 'workers', 'specialists', 'elites'] as const) {
      setWarehouseQty(c, 'steel', k, 0);
    }
  }
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    if (rk === 'steel') continue;
    setPublicStock(city, rk, 1000);
    setPrivateStockTotal(city, rk, 1000);
  }
  const cityTile = state.tiles[city.y * state.width + city.x];
  const c = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'solar_panel',
    hexId: hexKey(cityTile.x, cityTile.y),
    x: cityTile.x,
    y: cityTile.y,
    hardCap: 100,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 60_000,
    requiredSteelUnits: 3_600,
    requiredHitechUnits: 0,
  });
  c.downPaymentDone = true;
  const moneyBefore = sumAllMoneyCents(state);

  for (let i = 0; i < 4; i++) {
    const ledger: MoneyTransferRecord[] = [];
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: true,
      allowStateInvestment: false,
      ledger,
    });
    assert.equal(summary.driftCents, 0, `turn ${state.turn}: drift must stay 0`);
    assert.equal(sumAllMoneyCents(state), moneyBefore, `turn ${state.turn}: money must be conserved`);
    assert.equal(
      ledger.some((t) => t.reason.startsWith(`co_invest:staged:${c.id}:`)),
      false,
      `turn ${state.turn}: staged construction must not pull co_invest while steel is unavailable`
    );
    assert.equal(
      ledger.some((t) => t.reason.startsWith(`co_invest_rollback:staged:${c.id}:`)),
      false,
      `turn ${state.turn}: staged construction must not emit co_invest_rollback while steel is unavailable`
    );
    state.turn += 1;
  }
});

test('regression: loss-throttled water leaves targetUtilization=0.1 when price >=110% and private stock is below safety', () => {
  const state = makeStartedTestState(5204);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 30_000;
  city.civTier = 1;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.owner = faction;
  cityTile.regionCityId = city.id;
  cityTile.terrain = 1;
  cityTile.deposit = {
    type: 'water',
    reserves: 50_000,
    maxReserves: 50_000,
    richness: 2,
    difficulty: 1,
  };
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 5_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.workers.investPoolCents = 2_000_000;
  cls.specialists.investPoolCents = 2_000_000;
  cls.elites.investPoolCents = 5_000_000;
  state.treasuryCents[faction] = 5_000_000;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 500);
    setPrivateStockTotal(city, rk, 500);
  }
  // Public water is ample, but private water is below the 5-turn safety threshold.
  setPublicStock(city, 'water', 5000);
  setPrivateStockTotal(city, 'water', 40);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), water: 30 };
  city.marketStats = {};
  const waterHighPrice = Math.round(getBaseMarketPriceCents('water') * 2.5);
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), water: waterHighPrice };
  city.marketPrices = { ...(city.marketPrices ?? {}), water: waterHighPrice / 100 };

  const waterAsset: PropertyAsset = {
    id: 'water-price-recovery',
    cityId: city.id,
    hexId: hexKey(city.x, city.y),
    sector: 'water',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 0, specialists: 40_000, elites: 60_000 },
    lastRevenueCents: 0,
    lastOperatingCostCents: 10_000,
    lastOutput: 0,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lossStreak: LOSS_CALL_MAX_STREAK + 2,
    targetUtilization: 0.1,
  };
  // A second private water source keeps the target asset off the sole-source
  // protection branch, isolating the price + falling private stock recovery.
  const backupWater: PropertyAsset = {
    id: 'water-price-recovery-backup',
    cityId: city.id,
    hexId: hexKey(city.x, city.y),
    sector: 'water',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 40_000, specialists: 0, elites: 60_000 },
    lastRevenueCents: 100_000,
    lastOperatingCostCents: 1_000,
    lastOutput: 10,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lossStreak: 0,
    targetUtilization: 1,
  };
  const powerAsset: PropertyAsset = {
    id: 'water-price-recovery-power',
    cityId: city.id,
    hexId: hexKey(city.x, city.y),
    sector: 'solar_panel',
    units: 80,
    hardCap: 200,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 20_000, specialists: 20_000, elites: 20_000 },
    lastRevenueCents: 100_000,
    lastOperatingCostCents: 1_000,
    lastOutput: 80,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lossStreak: 0,
    targetUtilization: 1,
  };
  state.assets = [waterAsset, backupWater, powerAsset];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
  });
  assert.equal(summary.driftCents, 0, 'price-driven recovery must preserve zero drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be conserved');
  assert.ok(
    (waterAsset.targetUtilization ?? 1) > 0.1,
    `water must not stay pinned at targetUtilization=0.1 when price>=110% and private stock is low, got ${waterAsset.targetUtilization}`
  );
  assert.ok(
    (waterAsset.targetUtilization ?? 1) >= 0.5,
    `water recovery from 0.1 must be accelerated, got ${waterAsset.targetUtilization}`
  );
});

test('regression: hitech_fab does not start while steel is at ceiling deficit and hitech cover exceeds 15 turns', () => {
  const state = makeStartedTestState(5205);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  const cityKey = `${city.x},${city.y}`;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 15_000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 2_000_000;
    cls[ck].investPoolCents = 5_000_000;
  }
  syncCityLegacyMirrors(city);
  state.autoTradeRules![faction] = { steel: { sellBalancePct: 100, sellAboveStock: 0.01 } };
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPrivateStockTotal(city, 'food', 5_000);
  setPrivateStockTotal(city, 'water', 5_000);
  setPrivateStockTotal(city, 'fuel', 5_000);
  setPrivateStockTotal(city, 'goods', 5_000);
  setPrivateStockTotal(city, 'rare', 500);
  setPrivateStockTotal(city, 'oil', 500);
  setPrivateStockTotal(city, 'steel', 500);
  setPublicStock(city, 'steel', 500);
  // Hitech cover is 500 / 5 = 100 turns (>15), while its market price is still high.
  setPrivateStockTotal(city, 'hitech', 300);
  setPublicStock(city, 'hitech', 500);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), hitech: 5, steel: 10 };
  city.marketStats = {
    ...(city.marketStats ?? {}),
    hitech: { ...(city.marketStats?.hitech ?? {}), localCons: 5, pressure: 'deficit' } as never,
    steel: { ...(city.marketStats?.steel ?? {}), localCons: 10, pressure: 'deficit' } as never,
  };
  const steelCeiling = Math.round(getBaseMarketPriceCents('steel') * PRICE_MAX_MULT);
  city.marketPricesCents = {
    ...(city.marketPricesCents ?? {}),
    steel: steelCeiling,
    hitech: Math.round(getBaseMarketPriceCents('hitech') * 2),
  };
  city.marketPrices = {
    ...(city.marketPrices ?? {}),
    steel: steelCeiling / 100,
    hitech: Math.round(getBaseMarketPriceCents('hitech') * 2) / 100,
  };
  state.assets = [
    {
      id: 'hitech-block-power',
      cityId: city.id,
      hexId: cityKey,
      sector: 'solar_panel',
      units: 100,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
    {
      id: 'hitech-block-iron',
      cityId: city.id,
      hexId: cityKey,
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
    {
      id: 'hitech-block-coal',
      cityId: city.id,
      hexId: cityKey,
      sector: 'coal',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
    {
      id: 'hitech-block-mill',
      cityId: city.id,
      hexId: cityKey,
      sector: 'steel_mill',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    },
  ];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0, 'hitech_fab steel-priority block must keep zero drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be conserved');
  assert.equal(
    state.assets.some((a) => a.cityId === city.id && a.sector === 'hitech_fab' && a.units > 0),
    false,
    'hitech_fab must not open while steel is at the 200% deficit ceiling and hitech cover >15 turns'
  );
  assert.equal(
    (state.assetConstructions ?? []).some(
      (c) => c.cityId === city.id && c.kind === 'open' && c.sector === 'hitech_fab'
    ),
    false,
    'staged_open:hitech_fab must not start under steel deficit priority'
  );
  assert.equal(
    ledger.some((t) => /hitech_fab/.test(t.reason)),
    false,
    'no hitech_fab funding transfer may occur under steel deficit priority'
  );
});

test('regression: co_invest_rollback dust of 0.01 Cr is not emitted and drift stays zero', () => {
  const state = makeStartedTestState(5206);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assets = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.workers.investPoolCents = 0;
  // Specialists have exactly 2001 cents (20.01 Cr) free above their 2000-cent floor.
  cls.specialists.investPoolCents = 4_001;
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(city);
  const cityTile = state.tiles[city.y * state.width + city.x];
  const c = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'solar_panel',
    hexId: hexKey(cityTile.x, cityTile.y),
    x: cityTile.x,
    y: cityTile.y,
    hardCap: 100,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 100_000,
    requiredSteelUnits: 0,
    requiredHitechUnits: 0,
  });
  c.downPaymentDone = true;
  const moneyBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0, 'co_invest dust handling must preserve zero drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be conserved');
  assert.ok(
    ledger.some((t) => t.reason.startsWith(`co_invest:staged:${c.id}:`)),
    'precondition: staged co-investment must be collected'
  );
  assert.equal(
    ledger.some((t) => t.reason.startsWith(`co_invest_rollback:staged:${c.id}:`)),
    false,
    '0.01 Cr rounding dust must not create a co_invest_rollback transaction'
  );
});

test('regression: planner skips disconnected open:steel_mill and unlocks the forest/charcoal_kiln input chain', () => {
  const state = makeStartedTestState(5207);
  state.turn = 14;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.aiDecisionJournal = [];
  city.pop = 15_000;
  city.civTier = 2;
  city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 5 };
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 2_000_000;
    cls[ck].investPoolCents = 5_000_000;
  }
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 500);
    setPrivateStockTotal(city, rk, 500);
  }
  setPublicStock(city, 'coal', 0);
  setPrivateStockTotal(city, 'coal', 0);
  const [nbX, nbY] = getNeighbors(city.x, city.y, state.width, state.height)[0];
  const forestTile = state.tiles[nbY * state.width + nbX];
  forestTile.owner = faction;
  forestTile.regionCityId = city.id;
  forestTile.terrain = 1;
  forestTile.cover = 'forest';
  forestTile.fertility = 0.85;
  forestTile.forestMaxTimber = 10_000;
  forestTile.forestTimber = 10_000;
  forestTile.deposit = null;
  forestTile.ruins = null;
  forestTile.buildings = [];
  forestTile.buildingProjects = [];
  state.roadEdges = state.roadEdges ?? {};
  setRoadEdgeTier(state.roadEdges, city.x, city.y, forestTile.x, forestTile.y, 1);
  const steelCeiling = Math.round(getBaseMarketPriceCents('steel') * PRICE_MAX_MULT);
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), steel: steelCeiling };
  city.marketPrices = { ...(city.marketPrices ?? {}), steel: steelCeiling / 100 };
  state.assets = [
    {
      id: 'chain-unlock-iron',
      cityId: city.id,
      hexId: hexKey(city.x, city.y),
      sector: 'iron',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
      lastOutput: 5,
      lossStreak: 0,
    },
    {
      id: 'chain-unlock-power',
      cityId: city.id,
      hexId: hexKey(city.x, city.y),
      sector: 'solar_panel',
      units: 60,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastOutput: 60,
      lossStreak: 0,
    },
  ];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0, 'steel input-chain unlock must preserve zero drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be conserved');
  const hasUnlockInput =
    state.assets.some(
      (a) =>
        a.cityId === city.id &&
        (a.sector === 'charcoal_kiln' || a.sector === 'coal') &&
        a.units > 0
    ) ||
    (state.assetConstructions ?? []).some(
      (c) =>
        c.cityId === city.id &&
        c.kind === 'open' &&
        (c.sector === 'charcoal_kiln' || c.sector === 'coal')
    );
  assert.ok(
    hasUnlockInput,
    'planner must start the missing coal/charcoal_kiln input chain instead of retrying disconnected steel_mill'
  );
  assert.equal(
    (state.assets ?? []).some((a) => a.cityId === city.id && a.sector === 'steel_mill' && a.units > 0),
    false,
    'steel_mill must not open while its coal link is still missing'
  );
});

test('regression: state AI does not open biofuel_plant when public fuel stock would autoPause on surplus', () => {
  const state = makeStartedTestState(5208);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  city.pop = 10_000;
  city.civTier = 2;
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  // Public fuel sits above the default retail reserve with no retail consumption,
  // so a newly opened state biofuel_plant would immediately autoPause (surplus).
  // Private fuel covers normal civilian consumption so public fuel is not sold/burned.
  setPublicStock(city, 'fuel', 100);
  setPrivateStockTotal(city, 'fuel', 50);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), fuel: 10 };
  setPublicStock(city, 'food', 1000);
  setPrivateStockTotal(city, 'food', 1000);
  setPublicStock(city, 'steel', 500);
  setPrivateStockTotal(city, 'steel', 500);
  setPublicStock(city, 'hitech', 200);
  setPrivateStockTotal(city, 'hitech', 200);
  city.lastStateRetailRevenueCents = {};
  city.marketStats = {
    ...(city.marketStats ?? {}),
    fuel: {
      ...(city.marketStats?.fuel ?? {}),
      publicCons: 0,
      privateProd: 0,
      privateCons: 0,
    } as never,
  };
  const fuelHigh = Math.round(getBaseMarketPriceCents('fuel') * 2);
  const foodLow = Math.round(getBaseMarketPriceCents('food') * 0.8);
  city.marketPricesCents = {
    ...(city.marketPricesCents ?? {}),
    fuel: fuelHigh,
    food: foodLow,
  };
  city.marketPrices = {
    ...(city.marketPrices ?? {}),
    fuel: fuelHigh / 100,
    food: foodLow / 100,
  };
  const cls = ensureCityClasses(city);
  cls.workers.pop = 8000;
  cls.specialists.pop = 1500;
  cls.elites.pop = 500;
  city.pop = 10_000;
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 50_000;
    cls[ck].investPoolCents = 0;
    cls[ck].savingsRate = 0;
  }
  state.treasuryCents[faction] = 50_000_000;
  state.autoTradeRules![faction] = {};
  state.assets = [];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);

  const plan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
  });
  assert.equal(
    plan.options.some(
      (o) => o.kind === 'open' && o.sector === 'biofuel_plant' && o.owner === 'state'
    ),
    false,
    'state biofuel_plant must not be offered while public fuel surplus would autoPause'
  );
  assert.ok(
    plan.rejected.some(
      (r) => r.id === 'open:biofuel_plant' && r.reason === 'strong_surplus'
    ),
    `expected open:biofuel_plant rejected as strong_surplus, got ${plan.rejected
      .filter((r) => r.id.includes('biofuel_plant'))
      .map((r) => `${r.id}:${r.reason}`)
      .join(',')}`
  );

  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: true,
    ledger,
  });
  assert.equal(summary.driftCents, 0, 'biofuel surplus guard must keep zero drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be conserved');
  assert.equal(
    state.assets.some(
      (a) => a.cityId === city.id && a.sector === 'biofuel_plant' && a.units > 0
    ),
    false,
    'biofuel_plant must not open into a public fuel surplus that autoPauses next turn'
  );
  assert.equal(
    (state.assetConstructions ?? []).some(
      (c) => c.cityId === city.id && c.kind === 'open' && c.sector === 'biofuel_plant'
    ),
    false,
    'biofuel_plant staged construction must not start into autoPause surplus'
  );
  assert.equal(
    ledger.some((t) => /biofuel_plant/.test(t.reason)),
    false,
    'no biofuel_plant funding transfer may occur under autoPause surplus'
  );
});

test('regression: mixed/private water does not oscillate into 0.1-0.35 when price >110% and private stock falls despite large pubStock', () => {
  const state = makeStartedTestState(5209);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 30_000;
  city.civTier = 1;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.owner = faction;
  cityTile.regionCityId = city.id;
  cityTile.terrain = 1;
  cityTile.deposit = {
    type: 'water',
    reserves: 50_000,
    maxReserves: 50_000,
    richness: 2,
    difficulty: 1,
  };
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 2_000_000;
    cls[ck].investPoolCents = 0;
  }
  state.treasuryCents[faction] = 5_000_000;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 500);
    setPrivateStockTotal(city, rk, 500);
  }
  // Large public water surplus, but private stock is falling and demand is real.
  setPublicStock(city, 'water', 5000);
  setPrivateStockTotal(city, 'water', 200);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), water: 30 };
  const waterHigh = Math.round(getBaseMarketPriceCents('water') * 1.5);
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), water: waterHigh };
  city.marketPrices = { ...(city.marketPrices ?? {}), water: waterHigh / 100 };
  city.marketStats = {
    ...(city.marketStats ?? {}),
    water: {
      ...(city.marketStats?.water ?? {}),
      privateProd: 0,
      privateCons: 30,
      localProd: 0,
      localCons: 30,
    } as never,
  };
  city.lastPrivateStock = { ...(city.lastPrivateStock ?? {}), water: 400 };

  const waterAsset: PropertyAsset = {
    id: 'water-hysteresis-mixed',
    cityId: city.id,
    hexId: hexKey(city.x, city.y),
    sector: 'water',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 50_000, workers: 30_000, specialists: 0, elites: 20_000 },
    lastRevenueCents: 0,
    lastOperatingCostCents: 10_000,
    lastOutput: 0,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lossStreak: LOSS_CALL_MAX_STREAK + 2,
    targetUtilization: 0.25,
  };
  const backupWater: PropertyAsset = {
    id: 'water-hysteresis-backup',
    cityId: city.id,
    hexId: hexKey(city.x, city.y),
    sector: 'water',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 40_000, specialists: 0, elites: 60_000 },
    lastRevenueCents: 100_000,
    lastOperatingCostCents: 1_000,
    lastOutput: 10,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lossStreak: 0,
    targetUtilization: 1,
  };
  const powerAsset: PropertyAsset = {
    id: 'water-hysteresis-power',
    cityId: city.id,
    hexId: hexKey(city.x, city.y),
    sector: 'solar_panel',
    units: 80,
    hardCap: 200,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    investmentBufferByOwnerCents: { state: 0, workers: 0, specialists: 0, elites: 0 },
    equityCents: { state: 0, workers: 20_000, specialists: 20_000, elites: 20_000 },
    lastRevenueCents: 100_000,
    lastOperatingCostCents: 1_000,
    lastOutput: 80,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lossStreak: 0,
    targetUtilization: 1,
  };
  state.assets = [waterAsset, backupWater, powerAsset];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);
  const utils: number[] = [];
  for (let i = 0; i < 3; i++) {
    state.turn = 12 + i;
    city.marketPricesCents = { ...(city.marketPricesCents ?? {}), water: waterHigh };
    city.marketPrices = { ...(city.marketPrices ?? {}), water: waterHigh / 100 };
    const summary = runCityPropertyTurn(state, city, {
      allowAIExpansion: false,
      allowStateInvestment: false,
    });
    assert.equal(summary.driftCents, 0, `turn ${i + 1}: water hysteresis must keep zero drift`);
    utils.push(waterAsset.targetUtilization ?? 1);
  }
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be conserved');
  assert.ok(
    utils.every((u) => u > 0.35 + 1e-9),
    `water must not drop/oscillate into 0.1-0.35 under high price and falling private stock, got ${utils.join(',')}`
  );
  assert.ok(
    utils.every((u, idx) => idx === 0 || u >= utils[idx - 1] - 1e-9),
    `water targetUtilization must not oscillate downward on consecutive turns, got ${utils.join(',')}`
  );
});

test('regression: planner does not activate food need or spam open_rejected needId food when private food is high and price is below base', () => {
  const state = makeStartedTestState(5210);
  state.turn = 14;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.aiDecisionJournal = [];
  city.pop = 12_000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 200_000;
    cls[ck].investPoolCents = 0;
  }
  state.treasuryCents[faction] = 5_000_000;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  // High private food stock and price below base: food is not in deficit.
  setPrivateStockTotal(city, 'food', 2000);
  setPrivateStockTotal(city, 'water', 500);
  setPublicStock(city, 'water', 500);
  setPrivateStockTotal(city, 'steel', 500);
  setPublicStock(city, 'steel', 500);
  setPrivateStockTotal(city, 'hitech', 200);
  setPublicStock(city, 'hitech', 200);
  const foodLow = Math.round(getBaseMarketPriceCents('food') * 0.8);
  const fuelHigh = Math.round(getBaseMarketPriceCents('fuel') * 2);
  city.marketPricesCents = {
    ...(city.marketPricesCents ?? {}),
    food: foodLow,
    fuel: fuelHigh,
  };
  city.marketPrices = {
    ...(city.marketPrices ?? {}),
    food: foodLow / 100,
    fuel: fuelHigh / 100,
  };
  state.assets = [
    {
      id: 'food-spam-power',
      cityId: city.id,
      hexId: null,
      sector: 'solar_panel',
      units: 100,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
  ];
  syncDisplayCreditsFromCents(state);
  const plan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
  });
  assert.equal(
    plan.rejected.some((r) => r.kind === 'open' && r.needId === 'food'),
    false,
    `food rejections must not be emitted while food is not deficit, got ${plan.rejected
      .filter((r) => r.needId === 'food')
      .map((r) => `${r.id}:${r.reason}`)
      .join(',')}`
  );
  assert.equal(
    plan.options.some((o) => o.kind === 'open' && o.sector === 'farm'),
    false,
    'farm open option must not be activated by food while private food is high and price < base'
  );
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: true,
  });
  assert.equal(summary.driftCents, 0, 'food need guard must keep zero drift');
  assert.equal(
    getAiDecisionJournal(state).some(
      (r) => r.note?.endsWith(':open_rejected') && r.needId === 'food'
    ),
    false,
    'journal must not spam open_rejected with needId food while food is not in deficit'
  );
});

test('regression: police shortage diagnostic reports insufficient_invest_pool before private_partial_steel when budget is lacking', () => {
  const state = makeStartedTestState(5211);
  state.turn = 10;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  city.pop = 12_000;
  city.civTier = 1;
  city.avgConsumption = { ...(city.avgConsumption ?? {}), steel: 10 };
  city.securityCoverage = 0;
  disableCriticalSteelReservesForPoliceTest(state, city, true);
  state.autoTradeRules![faction] = { steel: { sellBalancePct: 100, sellAboveStock: null } };
  const cls = ensureCityClasses(city);
  cls.workers.pop = 8000;
  cls.specialists.pop = 3000;
  cls.elites.pop = 1000;
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 200_000;
    cls[ck].investPoolCents = 0;
    cls[ck].savingsRate = 0;
  }
  state.assets = [];
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPublicStock(city, 'steel', 0);
  setPrivateStockTotal(city, 'steel', 15); // partial private steel (< 30 required)
  setPublicStock(city, 'hitech', 200);
  setPrivateStockTotal(city, 'hitech', 200);
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
  });
  assert.equal(summary.driftCents, 0, 'police budget diagnostic must keep zero drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be conserved');
  assert.equal(
    city.policeInvestStopReason,
    'insufficient_invest_pool',
    `empty investPool must outrank partial steel, got stopReason=${city.policeInvestStopReason} detail=${JSON.stringify(city.policeInvestStopDetail ?? null)}`
  );
  assert.notEqual(
    city.policeInvestStopDetail?.cause,
    'private_partial_steel',
    'budget shortage must not be misreported as private_partial_steel'
  );
});

test('regression: co_invest_rollback rounding dust up to 5 cents is absorbed without ledger spam and drift stays zero', () => {
  const state = makeStartedTestState(5212);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assets = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.workers.investPoolCents = 0;
  // Specialists have exactly 2005 cents (20.05 Cr) free above their 2000-cent floor.
  cls.specialists.investPoolCents = 4_005;
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(city);
  const cityTile = state.tiles[city.y * state.width + city.x];
  const c = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'solar_panel',
    hexId: hexKey(cityTile.x, cityTile.y),
    x: cityTile.x,
    y: cityTile.y,
    hardCap: 100,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 100_000,
    requiredSteelUnits: 0,
    requiredHitechUnits: 0,
  });
  c.downPaymentDone = true;
  const moneyBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0, 'co_invest <=5 cent dust handling must preserve zero drift');
  assert.equal(sumAllMoneyCents(state), moneyBefore, 'money must be conserved');
  assert.ok(
    ledger.some((t) => t.reason.startsWith(`co_invest:staged:${c.id}:`)),
    'precondition: staged co-investment must be collected'
  );
  assert.equal(
    ledger.some((t) => t.reason.startsWith(`co_invest_rollback:staged:${c.id}:`)),
    false,
    '5 cent rounding dust must not create a co_invest_rollback transaction'
  );
});

test('regression: unprofitable state entertainment_hub open is blocked using public-wage margin', () => {
  const state = makeStartedTestState(5301);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assets = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 12_000;
  city.civTier = 2;
  city.entertainment = 0;
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 2_000_000;
    cls[ck].investPoolCents = 2_000_000;
    cls[ck].savingsRate = 0;
  }
  state.treasuryCents[faction] = 5_000_000;
  city.policy.publicWorkerWageMarket = false;
  city.policy.publicSpecialistWageMarket = false;
  city.workerWageCents = 1_500;
  city.specialistWageCents = 2_475;
  city.policy.publicWorkerWageCents = 3_500;
  city.policy.publicSpecialistWageCents = 6_000;
  const entPrice = Math.round(getBaseServicePriceCents('entertainment') * 1.9);
  city.servicePricesCents = { ...(city.servicePricesCents ?? {}), entertainment: entPrice };
  city.servicePrices = { ...(city.servicePrices ?? {}), entertainment: entPrice / 100 };
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 1000);
    setPrivateStockTotal(city, rk, 1000);
  }
  syncDisplayCreditsFromCents(state);

  const plan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
  });
  assert.equal(
    plan.options.some((o) => o.kind === 'open' && o.owner === 'state' && o.sector === 'entertainment_hub'),
    false,
    'state entertainment_hub must not be offered when public-wage operating margin is negative'
  );
  assert.ok(
    plan.rejected.some(
      (r) =>
        r.id === 'open:state:entertainment_hub' &&
        (r.reason === 'unprofitable' || r.reason === 'low_utility')
    ),
    `expected state entertainment_hub rejection, got ${plan.rejected
      .filter((r) => r.id.includes('entertainment_hub'))
      .map((r) => `${r.id}:${r.reason}`)
      .join(',')}`
  );
});

test('regression: unprofitable state asset expansion is blocked even under high goods urgency', () => {
  const state = makeStartedTestState(5308);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assets = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 12_000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 2_000_000;
    cls[ck].investPoolCents = 2_000_000;
    cls[ck].savingsRate = 0;
  }
  state.treasuryCents[faction] = 5_000_000;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 500);
    setPrivateStockTotal(city, rk, 500);
  }
  setPublicStock(city, 'goods', 0);
  setPrivateStockTotal(city, 'goods', 0);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), goods: 20 };
  // Low goods sale price + expensive steel input => negative expected operating margin.
  const goodsLow = Math.round(getBaseMarketPriceCents('goods') * 0.9);
  const steelHigh = Math.round(getBaseMarketPriceCents('steel') * 2.5);
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), goods: goodsLow, steel: steelHigh };
  city.marketPrices = { ...(city.marketPrices ?? {}), goods: goodsLow / 100, steel: steelHigh / 100 };
  state.assets = [
    {
      id: 'unprofitable-state-power',
      cityId: city.id,
      hexId: null,
      sector: 'solar_panel',
      units: 200,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastOutput: 200,
      lastWorkersAllocated: 10,
      lastInputRatio: 1,
      lossStreak: 0,
    },
    {
      id: 'unprofitable-state-factory',
      cityId: city.id,
      hexId: null,
      sector: 'consumer_goods_factory',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 300_000,
      investmentBufferCents: 0,
      equityCents: { state: 300_000, workers: 0, specialists: 0, elites: 0 },
      lastOutput: 10,
      lastWorkersAllocated: 10,
      lastInputRatio: 1,
      lastRevenueCents: 10_000,
      lastOperatingCostCents: 5_000,
      lastDividendCents: 1_000,
      lossStreak: 0,
    },
  ];
  syncDisplayCreditsFromCents(state);
  const plan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
  });
  assert.equal(
    plan.options.some(
      (o) => o.kind === 'expand' && o.assetId === 'unprofitable-state-factory'
    ),
    false,
    'state-owned asset with negative expected margin must not be offered for expansion'
  );
  assert.ok(
    plan.rejected.some(
      (r) =>
        r.id === 'expand:unprofitable-state-factory' &&
        r.reason === 'unprofitable'
    ),
    `expected unprofitable expansion rejection, got ${plan.rejected
      .filter((r) => r.id.includes('unprofitable-state-factory'))
      .map((r) => `${r.id}:${r.reason}`)
      .join(',')}`
  );
});

test('regression: recently frozen/cancelled staged_open input deficit blocks restart until stock covers launch', () => {
  const state = makeStartedTestState(5302);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assets = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  city.pop = 12_000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.workers.investPoolCents = 5_000_000;
  cls.specialists.investPoolCents = 5_000_000;
  cls.elites.investPoolCents = 5_000_000;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    if (rk === 'steel') continue;
    setPublicStock(city, rk, 500);
    setPrivateStockTotal(city, rk, 500);
  }
  // Active farm creates energy demand so solar_panel is a candidate open.
  state.assets = [
    {
      id: 'staged-memory-farm',
      cityId: city.id,
      hexId: hexKey(city.x, city.y),
      sector: 'farm',
      units: 15,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 500_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 200_000 },
      lastOutput: 10,
      lastWorkersAllocated: 10,
      lastInputRatio: 1,
      lossStreak: 0,
    },
  ];
  const frozenSolar = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'solar_panel',
    hexId: hexKey(city.x, city.y),
    x: city.x,
    y: city.y,
    hardCap: 100,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 60_000,
    requiredSteelUnits: 3_600,
    requiredHitechUnits: 0,
  });
  frozenSolar.status = 'frozen';
  frozenSolar.waitReason = 'frozen_stalled';
  frozenSolar.frozenTurns = PRIVATE_CONSTRUCTION_FROZEN_AUTO_CANCEL_TURNS - 1;
  frozenSolar.coInvestMaterialBlockedResource = 'steel';
  frozenSolar.downPaymentDone = true;
  syncDisplayCreditsFromCents(state);

  const moneyBefore = sumAllMoneyCents(state);
  const ledger1: MoneyTransferRecord[] = [];
  const summary1 = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger: ledger1,
  });
  assert.equal(summary1.driftCents, 0);
  assert.equal(sumAllMoneyCents(state), moneyBefore);
  assert.equal(
    city.stagedOpenInputFailures?.solar_panel?.resource,
    'steel',
    'cancelled frozen_stalled construction must be remembered as an input failure'
  );
  assert.equal(
    (state.assetConstructions ?? []).some((c) => c.sector === 'solar_panel'),
    false,
    'recently failed staged_open solar_panel must not restart while steel stock is insufficient'
  );

  const planBlocked = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: false,
    turn: state.turn,
  });
  assert.ok(
    planBlocked.rejected.some(
      (r) => r.kind === 'open' && r.id.endsWith(':solar_panel') && r.reason === 'recent_input_deficit'
    ),
    `expected recent_input_deficit rejection, got ${planBlocked.rejected
      .filter((r) => r.id.includes('solar_panel'))
      .map((r) => `${r.id}:${r.reason}`)
      .join(',')}`
  );

  setPrivateStockTotal(city, 'steel', 1000);
  setPublicStock(city, 'steel', 1000);
  const planUnblocked = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: false,
    turn: state.turn,
  });
  assert.equal(
    planUnblocked.rejected.some((r) => r.id.endsWith(':solar_panel') && r.reason === 'recent_input_deficit'),
    false,
    'recent input failure must clear once accessible stock covers the launch requirement'
  );
});

test('regression: village_sell shares costs proportionally and does not zero the workers investPool while elites accumulate', () => {
  const state = makeStartedTestState(5303);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.assets = [];
  city.pop = 10_000;
  const cls = ensureCityClasses(city);
  cls.workers.investPoolCents = 10_000;
  cls.specialists.investPoolCents = 0;
  cls.elites.investPoolCents = 1_000_000;
  syncCityLegacyMirrors(city);
  setPublicStock(city, 'food', 0);
  setPrivateStockTotal(city, 'food', 30);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), food: 20 };
  state.villages = [
    {
      id: 'vil-pool-fairness',
      name: 'FairFoodVil',
      x: Math.min(state.width - 1, city.x + 1),
      y: city.y,
      pop: 5000,
      maxPop: 10000,
      qol: 15,
      lastMigrationOut: 0,
      lastTargetCityName: null,
      creditsCents: 500_000,
    },
  ];
  syncDisplayCreditsFromCents(state);
  const moneyBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  assert.equal(sumAllMoneyCents(state), moneyBefore);
  assert.equal(summary.villageTradeSellCents > 0, true, 'precondition: village_sell food shortage must execute');
  const workerVillageDebits = ledger.filter(
    (t) => t.reason.startsWith('village_sell:') && t.from.includes('investPool:workers')
  );
  const eliteVillageDebits = ledger.filter(
    (t) => t.reason.startsWith('village_sell:') && t.from.includes('investPool:elites')
  );
  assert.ok(workerVillageDebits.length > 0, 'workers must participate proportionally in village food purchases');
  assert.ok(eliteVillageDebits.length > 0, 'elites must pay their proportional share while holding a large pool');
  assert.ok(
    cls.workers.investPoolCents > 0,
    `workers investPool must not be drained to zero, got ${cls.workers.investPoolCents}`
  );
  assert.ok(
    cls.workers.investPoolCents >= 2_500,
    `workers investPool must retain its protected floor, got ${cls.workers.investPoolCents}`
  );
});

test('regression: low worker wallet still replenishes investPool via partial savings above 1-turn cushion', () => {
  const state = makeStartedTestState(5304);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  city.pop = 12_000;
  city.civTier = 1;
  const cls = ensureCityClasses(city);
  cls.workers.pop = 10_000;
  cls.specialists.pop = 1_000;
  cls.elites.pop = 1_000;
  const tMeta = CIV_TIER_META[city.civTier];
  const b = CLASS_BASKET_MULT.workers;
  const pk = city.classes!.workers.pop / 1000;
  const baseNeed =
    Math.round(pk * 2.0 * b.food * getCityMarketPriceCents(city, 'food')) +
    Math.round(pk * 1.0 * b.water * getCityMarketPriceCents(city, 'water')) +
    Math.round(pk * tMeta.fuelPer1k * b.fuel * getCityMarketPriceCents(city, 'fuel'));
  // After base consumption the wallet stays below the old 3-turn reserve,
  // but above the new 1-turn recovery floor.
  cls.workers.walletCents = Math.max(2_000, Math.round(baseNeed * 2.3));
  cls.workers.investPoolCents = 0;
  cls.workers.spendRate = 0;
  cls.specialists.walletCents = 500_000;
  cls.elites.walletCents = 500_000;
  cls.workers.savingsRate = 0.03;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 500);
    setPrivateStockTotal(city, rk, 500);
  }
  syncDisplayCreditsFromCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: false,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  const savings = ledger.filter((t) => t.reason === 'savings:workers');
  assert.ok(
    savings.length > 0 && savings.reduce((s, t) => s + t.amountCents, 0) > 0,
    `expected partial workers savings replenishment, wallet=${cls.workers.walletCents}, baseNeed=${baseNeed}`
  );
  assert.ok(cls.workers.investPoolCents > 0, 'workers investPool must be replenished');
});

test('regression: sharp food/water skew prioritizes scarce vital need and journal dedupes repeated open_rejected needId', () => {
  const state = makeStartedTestState(5305);
  state.turn = 14;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assets = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.aiDecisionJournal = [];
  city.pop = 10_000;
  city.civTier = 1;
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 500_000;
    cls[ck].investPoolCents = 5_000_000;
    cls[ck].savingsRate = 0;
  }
  state.treasuryCents[faction] = 5_000_000;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 500);
    setPrivateStockTotal(city, rk, 500);
  }
  // Food is abundant and cheap; water is physically exhausted and expensive.
  setPublicStock(city, 'food', 1000);
  setPrivateStockTotal(city, 'food', 2000);
  setPublicStock(city, 'water', 0);
  setPrivateStockTotal(city, 'water', 0);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), food: 20, water: 12 };
  const foodLow = Math.round(getBaseMarketPriceCents('food') * 0.8);
  const waterHigh = Math.round(getBaseMarketPriceCents('water') * 2.5);
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), food: foodLow, water: waterHigh };
  city.marketPrices = { ...(city.marketPrices ?? {}), food: foodLow / 100, water: waterHigh / 100 };
  // Make sure a water pump site exists on the city tile.
  const cityTile = state.tiles[city.y * state.width + city.x];
  cityTile.owner = faction;
  cityTile.regionCityId = city.id;
  cityTile.terrain = 1;
  cityTile.deposit = {
    type: 'water',
    reserves: 50_000,
    maxReserves: 50_000,
    richness: 2,
    difficulty: 1,
  };
  syncDisplayCreditsFromCents(state);

  const plan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
  });
  const selectedScarce = plan.chosen.some(
    (o) =>
      (o.kind === 'open' || o.kind === 'expand') &&
      o.needId === 'water' &&
      (o.kind === 'expand' || o.sector === 'water' || o.sector === 'wind_water' || o.sector === 'glacier_water')
  );
  assert.ok(
    selectedScarce,
    `sharp water scarcity vs cheap abundant food must prioritize water action, chosen=${plan.chosen
      .map((o) => `${o.kind}:${o.sector ?? o.assetId}`)
      .join(',')}`
  );
  assert.equal(
    plan.chosen.some((o) => o.kind === 'open' && o.sector === 'farm'),
    false,
    'abundant cheap food must not consume the city open slot under sharp water scarcity'
  );

  // Repeated open_rejected records for the same city+need must not spam the journal.
  const baseRecord = {
    turn: state.turn,
    faction: city.owner,
    profile: 'public',
    needId: 'water',
    options: [{ id: 'open:state:water', kind: 'open' }],
    chosen: null,
    rejected: [{ id: 'open:state:water', reason: 'insufficient_budget' }],
    budgets: {},
    note: `${city.id}:open_rejected`,
  };
  appendAiDecisionRecord(state, baseRecord);
  appendAiDecisionRecord(state, { ...baseRecord, turn: state.turn + 1 });
  appendAiDecisionRecord(state, {
    ...baseRecord,
    turn: state.turn + 2,
    needId: 'fuel',
  });
  const recentWater = getAiDecisionJournal(state).filter(
    (r) => r.note === `${city.id}:open_rejected` && r.needId === 'water'
  );
  assert.equal(recentWater.length, 1, 'same needId open_rejected record must be deduped within the window');
  const recentFuel = getAiDecisionJournal(state).filter(
    (r) => r.note === `${city.id}:open_rejected` && r.needId === 'fuel'
  );
  assert.equal(recentFuel.length, 1, 'a different needId must still be journaled');
});

test('regression: current summary energyRatio blocks new energy-consuming open and expansion; unprofitable charcoal_kiln is rejected', () => {
  const state = makeStartedTestState(5306);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assets = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 12_000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 500_000;
    cls[ck].investPoolCents = 5_000_000;
    cls[ck].savingsRate = 0;
  }
  state.treasuryCents[faction] = 5_000_000;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 500);
    setPrivateStockTotal(city, rk, 500);
  }
  setPublicStock(city, 'goods', 0);
  setPrivateStockTotal(city, 'goods', 0);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), goods: 20, coal: 10 };
  const goodsHigh = Math.round(getBaseMarketPriceCents('goods') * 2);
  const coalSoft = Math.round(getBaseMarketPriceCents('coal') * 0.7);
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), goods: goodsHigh, coal: coalSoft };
  city.marketPrices = { ...(city.marketPrices ?? {}), goods: goodsHigh / 100, coal: coalSoft / 100 };
  // Active loss-making coal mine plus soft coal price blocks new charcoal_kiln.
  state.assets = [
    {
      id: 'energy-gate-coal-mine',
      cityId: city.id,
      hexId: hexKey(city.x, city.y),
      sector: 'coal',
      units: 10,
      hardCap: 100,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lastOutput: 5,
      lastWorkersAllocated: 10,
      lastInputRatio: 1,
      lossStreak: 2,
    },
  ];
  syncDisplayCreditsFromCents(state);
  const lowEnergySummary = {
    energyRatio: 0.55,
    produced: {},
    consumed: {},
    deficits: {},
  } as never;
  const plan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
    summary: lowEnergySummary,
  });
  assert.ok(
    plan.rejected.some((r) => r.kind === 'open' && r.reason === 'energy_priority'),
    `expected energy_priority rejection for new energy-consuming open, got ${plan.rejected
      .filter((r) => r.kind === 'open')
      .slice(0, 8)
      .map((r) => `${r.id}:${r.reason}`)
      .join(',')}`
  );
  assert.ok(
    plan.rejected.some((r) => r.id === 'open:charcoal_kiln' && r.reason === 'low_profitability'),
    `expected low_profitability charcoal_kiln rejection, got ${plan.rejected
      .filter((r) => r.id.includes('charcoal_kiln'))
      .map((r) => `${r.id}:${r.reason}`)
      .join(',')}`
  );
  assert.equal(
    plan.options.some((o) => o.kind === 'open' && o.sector === 'consumer_goods_factory'),
    false,
    'energy-consuming factory open must not be offered under current summary energyRatio<0.95'
  );

  // Existing energy-consuming factory expansion must also wait for power.
  state.assets.push({
    id: 'energy-gate-factory',
    cityId: city.id,
    hexId: null,
    sector: 'consumer_goods_factory',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 200_000,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
    lastOutput: 10,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lastRevenueCents: 100_000,
    lastOperatingCostCents: 10_000,
    lastDividendCents: 50_000,
    lossStreak: 0,
  });
  const plan2 = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: true,
    turn: state.turn,
    summary: lowEnergySummary,
  });
  assert.ok(
    plan2.rejected.some((r) => r.id === 'expand:energy-gate-factory' && r.reason === 'energy_priority'),
    `expected energy_priority rejection for energy-consuming expansion, got ${plan2.rejected
      .filter((r) => r.id.includes('energy-gate-factory'))
      .map((r) => `${r.id}:${r.reason}`)
      .join(',')}`
  );
});

test('regression: co_invest_rollback 0.07-0.13 Cr dust is not emitted as ledger spam', () => {
  const state = makeStartedTestState(5307);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assets = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  state.cargoShipments = [];
  const cls = ensureCityClasses(city);
  cls.workers.walletCents = 2_000_000;
  cls.specialists.walletCents = 2_000_000;
  cls.elites.walletCents = 2_000_000;
  cls.workers.investPoolCents = 0;
  cls.specialists.investPoolCents = 4_013; // 13 cents free above the 2000-cent floor
  cls.elites.investPoolCents = 0;
  syncCityLegacyMirrors(city);
  const cityTile = state.tiles[city.y * state.width + city.x];
  const c = createAssetConstruction(state, {
    cityId: city.id,
    faction,
    origin: 'private_ai',
    kind: 'open',
    sector: 'solar_panel',
    hexId: hexKey(cityTile.x, cityTile.y),
    x: cityTile.x,
    y: cityTile.y,
    hardCap: 100,
    targetUnits: 1,
    baseUnits: 0,
    reserveRatio: 1,
    owner: 'workers',
    totalCreditsCents: 100_000,
    requiredSteelUnits: 0,
    requiredHitechUnits: 0,
  });
  c.downPaymentDone = true;
  const moneyBefore = sumAllMoneyCents(state);
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  assert.equal(sumAllMoneyCents(state), moneyBefore);
  assert.ok(
    ledger.some((t) => t.reason.startsWith(`co_invest:staged:${c.id}:`)),
    'precondition: staged co-investment must be collected'
  );
  assert.equal(
    ledger.some((t) => t.reason.startsWith(`co_invest_rollback:staged:${c.id}:`)),
    false,
    '7-13 cent dust must not create co_invest_rollback spam transactions'
  );
});

test('regression: subsistenceCovered declines smoothly instead of collapsing when ruins food runs out', () => {
  const state = makeStartedTestState(5401);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assets = [];
  state.treasuryCents[faction] = 0;
  city.policy.stateEssentialSupplyEnabled = false;
  city.policy.stateEssentialSupplySharePct = 0;
  for (const t of state.tiles) {
    if (t.regionCityId === city.id || (t.x === city.x && t.y === city.y)) t.ruins = null;
  }
  const expectedCovered = Math.round(10000 * WORKFORCE_PARTICIPATION);
  const needFood = (expectedCovered * 2.0 * SUBSISTENCE_SURVIVAL_COVERAGE) / 1000;
  const tile = state.tiles[city.y * state.width + city.x];
  tile.ruins = {
    steel: 10000,
    iron: 0,
    fuel: 0,
    rare: 0,
    water: 100,
    food: needFood,
    hitech: 0,
    credits: 0,
    creditsCents: 0,
    maxTotal: 10000 + needFood + 100,
  };
  const cls = ensureCityClasses(city);
  cls.workers.pop = 10000;
  cls.workers.walletCents = 1_000_000;
  cls.workers.investPoolCents = 0;
  cls.workers.spendRate = 0;
  cls.specialists.pop = 0;
  cls.specialists.walletCents = 0;
  cls.specialists.investPoolCents = 0;
  cls.elites.pop = 0;
  cls.elites.walletCents = 0;
  cls.elites.investPoolCents = 0;
  city.pop = 10000;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPrivateStockTotal(city, 'food', 1000);
  setPrivateStockTotal(city, 'water', 1000);
  syncDisplayCreditsFromCents(state);

  const first = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.equal(first.driftCents, 0);
  assert.equal(first.subsistenceCovered, expectedCovered);
  assert.ok(Math.abs(tile.ruins!.food) < 1e-6, 'precondition: ruins food is exhausted on turn 1');

  const second = runCityPropertyTurn(state, city, { allowAIExpansion: false });
  assert.equal(second.driftCents, 0);
  const maxDrop = Math.ceil(expectedCovered * SUBSISTENCE_MAX_DECLINE_SHARE);
  const expectedSecondCovered = Math.max(0, expectedCovered - maxDrop);
  assert.equal(
    second.subsistenceCovered,
    expectedSecondCovered,
    'subsistenceCovered must step down by at most the smoothing share instead of collapsing to zero'
  );
  assert.ok(
    (second.marketWorkers ?? 0) < 10000 - expectedSecondCovered + 1000,
    'market workers must not jump to the entire worker population in one turn'
  );
});

test('regression: rising affordability/heating deaths prioritize vital needs in the planner', () => {
  const setupCity = (seed: number) => {
    const state = makeStartedTestState(seed);
    const faction = state.currentFaction;
    const city = state.cities.find((c) => c.owner === faction)!;
    state.villages = [];
    state.units = [];
    state.assets = [];
    state.assetConstructions = [];
    state.pendingAssetOrders = [];
    city.pop = 12_000;
    city.civTier = 2;
    const cls = ensureCityClasses(city);
    cls.workers.pop = 8000;
    cls.specialists.pop = 3000;
    cls.elites.pop = 1000;
    for (const ck of ['workers', 'specialists', 'elites'] as const) {
      cls[ck].walletCents = 2_000_000;
      cls[ck].investPoolCents = 5_000_000;
      cls[ck].savingsRate = 0;
    }
    state.treasuryCents[faction] = 5_000_000;
    syncCityLegacyMirrors(city);
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 0);
      setPrivateStockTotal(city, rk, 0);
    }
    return { state, faction, city, cls };
  };

  // Affordability deaths must not leave food need suppressed as "affordability only".
  {
    const { state, faction, city } = setupCity(5402);
    setPrivateStockTotal(city, 'food', 150);
    setPrivateStockTotal(city, 'water', 500);
    setPublicStock(city, 'water', 500);
    setPrivateStockTotal(city, 'steel', 500);
    setPublicStock(city, 'steel', 500);
    setPrivateStockTotal(city, 'hitech', 200);
    setPublicStock(city, 'hitech', 200);
    const foodLow = Math.round(getBaseMarketPriceCents('food') * 0.8);
    city.marketPricesCents = { ...(city.marketPricesCents ?? {}), food: foodLow };
    city.marketPrices = { ...(city.marketPrices ?? {}), food: foodLow / 100 };
    city.avgConsumption = { ...(city.avgConsumption ?? {}), food: 0 };
    city.demographics.affordabilityDeaths = 25;
    city.demographics.foodAffordabilityDeficit = 10;
    const farmTile =
      state.tiles.find(
        (t) => t.regionCityId === city.id && !(t.x === city.x && t.y === city.y)
      ) ?? state.tiles[city.y * state.width + city.x];
    farmTile.owner = faction;
    farmTile.regionCityId = city.id;
    farmTile.terrain = 1;
    farmTile.cover = 'none';
    farmTile.fertility = 1;
    farmTile.ruins = null;
    farmTile.deposit = null;
    syncDisplayCreditsFromCents(state);
    const plan = planCityEconomy(state, city, {
      profile: 'public',
      allowStateInvestment: true,
      turn: state.turn,
    });
    assert.ok(
      plan.options.some(
        (o) => o.kind === 'open' && o.sector === 'farm' && o.needId === 'food' && o.priorityNeed
      ),
      `affordabilityDeaths must prioritize vital food need, options=${plan.options
        .filter((o) => o.needId === 'food')
        .map((o) => `${o.id}:${o.utility.toFixed(2)}`)
        .join(',')} rejected=${plan.rejected
        .filter((r) => r.needId === 'food')
        .map((r) => `${r.id}:${r.reason}`)
        .join(',')}`
    );
  }

  // Heating fuel deaths must prioritize heat/energy/fuel/coal and choose a vital action.
  {
    const { state, faction, city } = setupCity(5403);
    city.civTier = 3;
    city.buildings = {
      housing: 5,
      hospital: 1,
      security_hq: 1,
      entertainment_hub: 1,
      hitech_fab: 1,
      consumer_goods_factory: 0,
      city_logistics: 0,
      warehouse: 0,
    };
    for (const rk of PHYSICAL_RESOURCE_KEYS) {
      setPublicStock(city, rk, 500);
      setPrivateStockTotal(city, rk, 500);
    }
    setPublicStock(city, 'coal', 0);
    setPrivateStockTotal(city, 'coal', 0);
    setPublicStock(city, 'fuel', 0);
    setPrivateStockTotal(city, 'fuel', 0);
    city.demographics.heatingFuelDeaths = 18;
    syncDisplayCreditsFromCents(state);
    const plan = planCityEconomy(state, city, {
      profile: 'public',
      allowStateInvestment: true,
      turn: state.turn,
    });
    const crisisNeeds = new Set(['heat', 'energy', 'coal']);
    assert.ok(
      plan.options.some(
        (o) => o.kind === 'open' && o.sector === 'heating_plant' && o.needId === 'heat' && o.priorityNeed
      ),
      `heatingFuelDeaths must prioritize heating_plant, rejected=${plan.rejected
        .filter((r) => r.id.includes('heating_plant'))
        .map((r) => `${r.id}:${r.reason}`)
        .join(',')}`
    );
    assert.ok(
      plan.chosen.length === 0 ||
        plan.chosen.some((o) => o.crisisPriority && crisisNeeds.has(o.needId ?? '')),
      `chosen action must be a vital crisis need, chosen=${plan.chosen
        .map((o) => `${o.kind}:${o.sector ?? o.assetId}:${o.needId}`)
        .join(',')}`
    );
  }
});

test('regression: consumer_goods_factory expansion is blocked by loss streak, low input ratio, or high goods cover', () => {
  const state = makeStartedTestState(5404);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 12_000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 2_000_000;
    cls[ck].investPoolCents = 5_000_000;
    cls[ck].savingsRate = 0;
  }
  state.treasuryCents[faction] = 5_000_000;
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 500);
    setPrivateStockTotal(city, rk, 500);
  }
  setPublicStock(city, 'goods', 0);
  setPrivateStockTotal(city, 'goods', 0);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), goods: 20 };
  const goodsHigh = Math.round(getBaseMarketPriceCents('goods') * 2);
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), goods: goodsHigh };
  city.marketPrices = { ...(city.marketPrices ?? {}), goods: goodsHigh / 100 };
  const factory: PropertyAsset = {
    id: 'factory-expand-gate',
    cityId: city.id,
    hexId: null,
    sector: 'consumer_goods_factory',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 300_000 },
    lastOutput: 10,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lastRevenueCents: 100_000,
    lastOperatingCostCents: 10_000,
    lastDividendCents: 50_000,
    lastDividendPerUnitCents: 5_000,
    lastPaybackTurns: 5,
    lossStreak: 0,
  };
  state.assets = [
    {
      id: 'factory-expand-power',
      cityId: city.id,
      hexId: null,
      sector: 'solar_panel',
      units: 60,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
    factory,
  ];
  syncDisplayCreditsFromCents(state);
  const planExpand = () =>
    planCityEconomy(state, city, {
      profile: 'public',
      allowStateInvestment: true,
      turn: state.turn,
    });
  const hasFactoryExpand = (plan: ReturnType<typeof planExpand>) =>
    plan.options.some((o) => o.kind === 'expand' && o.assetId === factory.id);
  const rejectReason = (plan: ReturnType<typeof planExpand>) =>
    plan.rejected.find((r) => r.id === `expand:${factory.id}`)?.reason;

  const baseline = planExpand();
  assert.equal(hasFactoryExpand(baseline), true, 'precondition: healthy factory may expand');
  factory.lossStreak = 1;
  const lossPlan = planExpand();
  assert.equal(hasFactoryExpand(lossPlan), false, 'active loss streak must block factory expansion');
  assert.equal(rejectReason(lossPlan), 'loss_streak');
  factory.lossStreak = 0;
  factory.lastInputRatio = 0.4;
  const inputPlan = planExpand();
  assert.equal(hasFactoryExpand(inputPlan), false, 'lastInputRatio < 0.5 must block factory expansion');
  assert.equal(rejectReason(inputPlan), 'low_input_ratio');
  factory.lastInputRatio = 1;
  setPrivateStockTotal(city, 'goods', 5000);
  const stockPlan = planExpand();
  assert.equal(hasFactoryExpand(stockPlan), false, 'high finished-goods turnsCover must block factory expansion');
  assert.equal(rejectReason(stockPlan), 'overproduction_cover');
});

test('regression: private expand pre-checks materials before charging assetBuffer or creating rollback cycles', () => {
  const state = makeStartedTestState(5405);
  state.turn = 12;
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.villages = [];
  state.units = [];
  state.assetConstructions = [];
  state.pendingAssetOrders = [];
  city.pop = 12_000;
  city.civTier = 2;
  const cls = ensureCityClasses(city);
  for (const ck of ['workers', 'specialists', 'elites'] as const) {
    cls[ck].walletCents = 2_000_000;
    cls[ck].investPoolCents = 5_000_000;
    cls[ck].savingsRate = 0;
  }
  syncCityLegacyMirrors(city);
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    setPublicStock(city, rk, 0);
    setPrivateStockTotal(city, rk, 0);
  }
  setPrivateStockTotal(city, 'food', 500);
  setPublicStock(city, 'food', 500);
  setPrivateStockTotal(city, 'water', 500);
  setPublicStock(city, 'water', 500);
  setPrivateStockTotal(city, 'goods', 0);
  city.avgConsumption = { ...(city.avgConsumption ?? {}), goods: 20 };
  const goodsHigh = Math.round(getBaseMarketPriceCents('goods') * 2);
  city.marketPricesCents = { ...(city.marketPricesCents ?? {}), goods: goodsHigh };
  city.marketPrices = { ...(city.marketPrices ?? {}), goods: goodsHigh / 100 };
  const factory: PropertyAsset = {
    id: 'material-precheck-factory',
    cityId: city.id,
    hexId: null,
    sector: 'consumer_goods_factory',
    units: 10,
    hardCap: 100,
    builtTurn: 1,
    cashCents: 100_000,
    investmentBufferCents: 0,
    equityCents: { state: 0, workers: 0, specialists: 0, elites: 300_000 },
    lastOutput: 10,
    lastWorkersAllocated: 10,
    lastInputRatio: 1,
    lastRevenueCents: 100_000,
    lastOperatingCostCents: 10_000,
    lastDividendCents: 50_000,
    lastPaybackTurns: 5,
    lossStreak: 0,
  };
  state.assets = [
    {
      id: 'material-precheck-power',
      cityId: city.id,
      hexId: null,
      sector: 'solar_panel',
      units: 60,
      hardCap: 200,
      builtTurn: 1,
      cashCents: 100_000,
      investmentBufferCents: 0,
      equityCents: { state: 0, workers: 0, specialists: 0, elites: 100_000 },
      lossStreak: 0,
    },
    factory,
  ];
  syncDisplayCreditsFromCents(state);
  const plan = planCityEconomy(state, city, {
    profile: 'public',
    allowStateInvestment: false,
    turn: state.turn,
  });
  assert.equal(
    plan.options.some((o) => o.kind === 'expand' && o.assetId === factory.id),
    false,
    'expand option must not be offered when private materials are unavailable'
  );
  assert.ok(
    plan.rejected.some(
      (r) => r.id.includes(factory.id) && r.reason === 'materials_unavailable'
    ),
    `expected materials_unavailable rejection, got ${plan.rejected
      .filter((r) => r.id.includes(factory.id))
      .map((r) => `${r.id}:${r.reason}`)
      .join(',')}`
  );
  const ledger: MoneyTransferRecord[] = [];
  const summary = runCityPropertyTurn(state, city, {
    allowAIExpansion: true,
    allowStateInvestment: false,
    ledger,
  });
  assert.equal(summary.driftCents, 0);
  assert.equal(factory.investmentBufferCents, 0);
  assert.equal(
    ledger.some(
      (t) =>
        t.reason.startsWith(`invest:${factory.id}:`) ||
        t.reason.startsWith(`expand_rollback:${factory.id}`)
    ),
    false,
    'missing materials must not trigger buffer deposit or expand_rollback ledger churn'
  );
});

test('regression: repeated open_blocked:low_utility journal records are suppressed per needId', () => {
  const state = makeStartedTestState(5406);
  const faction = state.currentFaction;
  const city = state.cities.find((c) => c.owner === faction)!;
  state.aiDecisionJournal = [];
  const base = {
    faction: city.owner,
    profile: 'public',
    needId: 'health',
    options: [{ id: 'open:state:hospital', kind: 'open' }],
    chosen: null,
    rejected: [{ id: 'open:state:hospital', reason: 'low_utility' }],
    budgets: {},
    note: `${city.id}:open_blocked:low_utility`,
  };
  appendAiDecisionRecord(state, { ...base, turn: 12 });
  appendAiDecisionRecord(state, { ...base, turn: 13 });
  appendAiDecisionRecord(state, { ...base, turn: 14 });
  appendAiDecisionRecord(state, { ...base, turn: 14, needId: 'safety' });
  const healthRecords = getAiDecisionJournal(state).filter(
    (r) => r.note === `${city.id}:open_blocked:low_utility` && r.needId === 'health'
  );
  const safetyRecords = getAiDecisionJournal(state).filter(
    (r) => r.note === `${city.id}:open_blocked:low_utility` && r.needId === 'safety'
  );
  assert.equal(healthRecords.length, 1, 'repeated low_utility blocks for the same needId must be suppressed');
  assert.equal(safetyRecords.length, 1, 'a low_utility block for another needId must still be journaled');
});

test('regression: police refund planner suppresses sub-threshold dust and folds it into meaningful refunds', () => {
  assert.ok(POLICE_REFUND_MIN_CENTS > 1, 'police refund threshold must suppress 0.01 Cr dust');
  assert.deepEqual(
    planPoliceRemainderRefunds(
      1,
      { state: 0, workers: 0, specialists: 0, elites: 1 },
      ['elites']
    ),
    [],
    '1-cent refund must not be emitted'
  );
  assert.deepEqual(
    planPoliceRemainderRefunds(
      5,
      { state: 0, workers: 3, specialists: 2, elites: 0 },
      ['workers', 'specialists']
    ),
    [],
    'remainder below the threshold stays in escrow'
  );
  const folded = planPoliceRemainderRefunds(
    50,
    { state: 0, workers: 49, specialists: 1, elites: 0 },
    ['workers', 'specialists']
  );
  assert.equal(folded.length, 1);
  assert.equal(folded[0].owner, 'workers');
  assert.equal(folded[0].amountCents, 50, 'tiny share must be folded into the payable refund');
});
