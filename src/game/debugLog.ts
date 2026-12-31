import {
  PHYSICAL_RESOURCE_KEYS,
  getBaseMarketPriceCents,
  getCityMarketPriceCents,
  getPhysicalResourceName,
} from './constants';
import { getWarehouseTotal } from './warehouse';
import {
  classifyTreasuryIncomeReason,
  ensureCityClasses,
  getCityTotalClassInvestPoolsCents,
  getCityTotalClassWalletsCents,
  getOwnershipShares,
} from './money';
import {
  computeSubsistenceWageCents,
  getClassWageRateCents,
  getPublicClassWageRateCents,
  getWageGapPct,
  getWorkerMarketWageFloorCents,
  isPublicWageMarket,
} from './wages';
import type {
  City,
  DebugActionEvent,
  DebugAnomaly,
  DebugCitySummary,
  DebugClassSnapshot,
  DebugEconomyLog,
  DebugFundingEvent,
  DebugMarketPriceSnapshot,
  DebugResourceSnapshot,
  DebugStageDrift,
  DebugTurnLogEntry,
  EconomyBreakdown,
  GameState,
  MoneyFlowLine,
  MoneyFlowStage,
  MoneyTransferRecord,
  PhysicalResourceKey,
  SocialClassKey,
  TreasuryIncomeBreakdown,
  WalletAudit,
  WalletId,
} from './types';
import { summarizeCityPendingConstructions, type CityTurnSummary } from './propertyEconomy';

const CLASS_KEYS: readonly SocialClassKey[] = ['workers', 'specialists', 'elites'];

export const MAX_DEBUG_TURN_ENTRIES = 200;
export const MAX_DEBUG_ACTION_EVENTS = 500;

export const WALLET_LABELS: Record<WalletId, string> = {
  treasury: 'Казна',
  citizens: 'Граждане (все)',
  privatePool: 'Инвест-пулы (всего)',
  workersWallet: 'Кошелёк: рабочие',
  specialistsWallet: 'Кошелёк: специалисты',
  elitesWallet: 'Кошелёк: элита',
  'investPool.workers': 'Инвест-пул: рабочие',
  'investPool.specialists': 'Инвест-пул: специалисты',
  'investPool.elites': 'Инвест-пул: элита',
  asset: 'Касса актива',
  assetBuffer: 'Инвестрезерв актива',
  village: 'Деревня',
  ruins: 'Руины',
  external: 'Внешний мир',
};

export const STAGE_LABELS: Record<MoneyFlowStage, string> = {
  prep: 'Караваны и снабжение',
  construction: 'Стройки и сносы',
  economy: 'Основная экономика',
  overflow: 'Переполнение складов',
  private_ai: 'Частные инвестиции',
  auto_orders: 'Автозаказы городов',
  militia: 'Ополчение нейтрала',
  action: 'Действие игрока/ИИ',
};

const r1 = (n: number): number => {
  const v = Number(n.toFixed(1));
  return v === 0 ? 0 : v;
};
const r2 = (n: number): number => Number(n.toFixed(2));

export interface WalletSnapshot {
  treasury: number;
  citizens: number;
  privatePool: number;
  investPoolWorkers?: number;
  investPoolSpecialists?: number;
  investPoolElites?: number;
  totalInvestPools?: number;
  assets?: number;
  assetBuffers?: number;
}

export interface CityWalletSnapshot {
  citizens: number;
  privatePool: number;
  investPoolWorkers?: number;
  investPoolSpecialists?: number;
  investPoolElites?: number;
  totalInvestPools?: number;
  assets?: number;
  assetBuffers?: number;
}

export interface WorldOwnershipCitySnapshot {
  cityName: string;
  owner: number;
  citizens: number;
  privatePool: number;
  investPoolWorkers?: number;
  investPoolSpecialists?: number;
  investPoolElites?: number;
  totalInvestPools?: number;
  assets: number;
  assetBuffers: number;
  stocks: Record<PhysicalResourceKey, number>;
}

export interface WorldOwnershipSnapshot {
  byCityId: Map<string, WorldOwnershipCitySnapshot>;
}

export interface OverflowAuditEvent {
  cityId: string;
  sector: 'public' | 'private';
  resource: PhysicalResourceKey;
  blocked: number;
  sold: number;
  revenue: number;
}

export interface NeutralArmyAuditEvent {
  cityId: string;
  artisanalAmmoCredits: number;
  wagesPaid: number;
  recruitCredits: number;
  foodUsed: number;
  ammoUsed: number;
  steelUsed: number;
  recruited: number;
  deserted: number;
}

export interface MonetaryAuditSnapshot {
  treasuryPayRatio: number;
  avgCollectScale: number;
  minCollectScale: number;
  incomeTax: number;
  salesTax: number;
  villageSalesTax: number;
  stateRetail: number;
  privateRetail: number;
  b2pCredits: number;
  autoB2pCredits: number;
  energyBillCredits: number;
  logisticsBillCredits: number;
  publicWages: number;
  privateWages: number;
  privateDividends: number;
  privateRetained: number;
  subsidies: number;
  b2gCredits: number;
  energyPayout: number;
  logisticsPayout: number;
  ruinsStateCredits: number;
  ruinsPrivateCredits: number;
  villageTradeNetCredits: number;
  emissionCredits: number;
  citizenSavings: number;
  privatePoolClampLoss: number;
  citizenClampLoss: number;
  treasuryClampLoss: number;
  cityClamps: Array<{
    cityId: string;
    cityName: string;
    poolClampLoss: number;
    citizenClampLoss: number;
    collectScale: number;
  }>;
  byCity: Map<
    string,
    {
      publicWages: number;
      privateWages: number;
      privateDividends: number;
      privateRetained: number;
      subsidies: number;
      incomeTax: number;
      salesTax: number;
      stateRetail: number;
      privateRetail: number;
      b2pCredits: number;
      autoB2pCredits: number;
      energyBillCredits: number;
      logisticsBillCredits: number;
      b2gCredits: number;
      energyPayout: number;
      logisticsPayout: number;
      ruinsPrivateCredits: number;
      villageTradeNetCredits: number;
      citizenSavings: number;
      collectScale: number;
      poolClampLoss: number;
      citizenClampLoss: number;
    }
  >;
}

export interface StageCheckpoint {
  stage: MoneyFlowStage;
  before: WalletSnapshot;
  after: WalletSnapshot;
  lineStartIdx: number;
  lineEndIdx?: number;
  /** Relative ledger indices for this stage (used to rebuild exact per-stage lines). */
  ledgerStartIdx?: number;
  ledgerEndIdx?: number;
  /** Pre-hydrated flow lines for the exact stage ledger slice. */
  lines?: MoneyFlowLine[];
}

export interface TurnAuditSink {
  flowLines: MoneyFlowLine[];
  overflowEvents: OverflowAuditEvent[];
  monetary: MonetaryAuditSnapshot | null;
  /** Absolute ledger index at which this audit turn started (0 for standalone use). */
  ledgerBaseIdx: number;
  stageCheckpoints: StageCheckpoint[];
  recordLine: (line: MoneyFlowLine) => void;
  recordOverflow: (evt: OverflowAuditEvent) => void;
  recordStage: (
    stage: MoneyFlowStage,
    before: WalletSnapshot,
    after: WalletSnapshot,
    ledgerStartIdx?: number,
    ledgerEndIdx?: number
  ) => void;
}

export function createTurnAuditSink(ledgerBaseIdx = 0): TurnAuditSink {
  const flowLines: MoneyFlowLine[] = [];
  const overflowEvents: OverflowAuditEvent[] = [];
  const stageCheckpoints: StageCheckpoint[] = [];
  let cursor = 0;

  return {
    flowLines,
    overflowEvents,
    monetary: null,
    ledgerBaseIdx,
    stageCheckpoints,
    recordLine(line) {
      const amount = r2(line.amount);
      if (Math.abs(amount) <= 0.005) return;
      flowLines.push({ ...line, amount });
    },
    recordOverflow(evt) {
      if (evt.blocked <= 0.01 && evt.sold <= 0.01 && evt.revenue <= 0.01) return;
      overflowEvents.push(evt);
    },
    recordStage(stage, before, after, ledgerStartIdx, ledgerEndIdx) {
      const lineStartIdx = cursor;
      stageCheckpoints.push({
        stage,
        before: { ...before },
        after: { ...after },
        lineStartIdx,
        ...(ledgerEndIdx !== undefined ? { lineEndIdx: flowLines.length } : {}),
        ...(ledgerStartIdx !== undefined && ledgerEndIdx !== undefined
          ? { ledgerStartIdx, ledgerEndIdx }
          : {}),
      });
      cursor = flowLines.length;
    },
  };
}

function sumSummaryCents(
  summaries: CityTurnSummary[],
  pick: (s: CityTurnSummary) => number | undefined
): number {
  return summaries.reduce((acc, s) => acc + Math.max(0, Math.trunc(pick(s) ?? 0)), 0);
}

/**
 * Builds the authoritative monetary audit snapshot from property-economy
 * obligations/shortfalls and the real transfer ledger (never legacy float model).
 */
export function buildMonetaryAuditSnapshotFromSummaries(
  summaries: CityTurnSummary[],
  ledger: MoneyTransferRecord[] = []
): MonetaryAuditSnapshot {
  const treasuryDueCents = sumSummaryCents(summaries, (s) => s.treasuryObligationDueCents);
  const treasuryPaidCents = sumSummaryCents(summaries, (s) => s.treasuryObligationPaidCents);
  const privateDueCents = sumSummaryCents(summaries, (s) => s.privateObligationDueCents);
  const privatePaidCents = sumSummaryCents(summaries, (s) => s.privateObligationPaidCents);
  const treasuryShortfallCents = Math.max(0, treasuryDueCents - treasuryPaidCents);
  const privateShortfallCents = Math.max(0, privateDueCents - privatePaidCents);
  const summaryById = new Map(summaries.map((s) => [s.cityId, s]));

  const byCity: MonetaryAuditSnapshot['byCity'] = new Map();
  const cityClamps: MonetaryAuditSnapshot['cityClamps'] = [];
  let publicWagesCents = 0;
  let privateWagesCents = 0;
  let privateDividendsCents = 0;
  let privateRetainedCents = 0;
  let subsidiesCents = 0;
  let incomeTaxCents = 0;
  let salesTaxCents = 0;
  let stateRetailCents = 0;
  let privateRetailCents = 0;
  let b2pCents = 0;
  let energyBillCents = 0;
  let logisticsBillCents = 0;
  let ruinsPrivateCents = 0;
  let villageNetCents = 0;
  let citizenSavingsCents = 0;
  let citizenClampCents = 0;
  let minCollectScale = 1;
  let collectWeightedDue = 0;
  let collectWeightedPaid = 0;

  for (const s of summaries) {
    const cityId = s.cityId;
    const cityLedger = ledger.filter(
      (t) => t.from.includes(cityId) || t.to.includes(cityId) || t.reason.includes(cityId)
    );
    const sumReason = (pred: (t: MoneyTransferRecord) => boolean): number =>
      cityLedger.reduce((acc, t) => acc + (pred(t) ? Math.max(0, Math.trunc(t.amountCents)) : 0), 0);

    const cityPrivateDividendsCents = sumReason(
      (t) => t.reason.startsWith('dividend:') && !t.to.startsWith('state:')
    );
    const citySavingsCents = sumReason(
      (t) => t.reason.startsWith('savings:') || t.reason.startsWith('reinvest:')
    );
    const cityRuinsPrivateCents = sumReason(
      (t) => t.reason.startsWith('ruins_credits:') && !t.to.startsWith('state:')
    );
    const cityPrivateRetainedCents = Math.max(
      0,
      Math.trunc(s.totalRevenueCents) -
        Math.trunc(s.totalWagesCents) -
        Math.trunc(s.totalInputSpendCents) -
        Math.trunc(s.totalEnergyTariffCents) -
        Math.trunc(s.totalLogisticsTariffCents) -
        Math.trunc(s.totalTaxCents) -
        Math.trunc(s.totalDividendsCents)
    );
    const cityVillageNetCents =
      Math.trunc(s.villageTradeBuyCents) - Math.trunc(s.villageTradeSellCents);
    const cityPublicWagesCents = Math.trunc(s.publicWagesCents);
    const cityPrivateWagesCents = Math.trunc(s.privateWagesCents);
    const citySubsidiesCents = Math.trunc(s.subsidyCents);
    const cityIncomeTaxCents = Math.trunc(s.incomeTaxCents);
    const citySalesTaxCents = Math.trunc(s.totalTaxCents);
    const cityPrivateRetailCents = Math.trunc(s.citizenRetailCents);
    const cityB2pCents = Math.trunc(s.totalInputSpendCents);
    const cityEnergyBillCents = Math.trunc(s.totalEnergyTariffCents);
    const cityLogisticsBillCents = Math.trunc(s.totalLogisticsTariffCents);
    const cityTreasuryShortfall = Math.max(
      0,
      Math.trunc(s.treasuryShortfallCents ?? Math.max(0, (s.treasuryObligationDueCents ?? 0) - (s.treasuryObligationPaidCents ?? 0)))
    );
    const cityPrivateShortfall = Math.max(
      0,
      Math.trunc(s.privatePoolShortfallCents ?? Math.max(0, (s.privateObligationDueCents ?? 0) - (s.privateObligationPaidCents ?? 0)))
    );
    const cityCitizenClamp = Math.max(0, Math.trunc(s.citizenClampLossCents ?? 0));
    const cityPrivateDue = Math.max(0, Math.trunc(s.privateObligationDueCents ?? 0));
    const cityPrivatePaid = Math.max(0, Math.trunc(s.privateObligationPaidCents ?? 0));
    const cityCollectScale =
      cityPrivateDue > 0 ? Math.max(0, Math.min(1, cityPrivatePaid / cityPrivateDue)) : 1;

    publicWagesCents += cityPublicWagesCents;
    privateWagesCents += cityPrivateWagesCents;
    privateDividendsCents += cityPrivateDividendsCents;
    privateRetainedCents += cityPrivateRetainedCents;
    subsidiesCents += citySubsidiesCents;
    incomeTaxCents += cityIncomeTaxCents;
    salesTaxCents += citySalesTaxCents;
    privateRetailCents += cityPrivateRetailCents;
    b2pCents += cityB2pCents;
    energyBillCents += cityEnergyBillCents;
    logisticsBillCents += cityLogisticsBillCents;
    ruinsPrivateCents += cityRuinsPrivateCents;
    villageNetCents += cityVillageNetCents;
    citizenSavingsCents += citySavingsCents;
    citizenClampCents += cityCitizenClamp;
    if (cityPrivateDue > 0) {
      collectWeightedDue += cityPrivateDue;
      collectWeightedPaid += cityPrivatePaid;
      minCollectScale = Math.min(minCollectScale, cityCollectScale);
    }

    if (cityTreasuryShortfall > 0 || cityPrivateShortfall > 0 || cityCitizenClamp > 0) {
      cityClamps.push({
        cityId,
        cityName: cityId,
        poolClampLoss: cityPrivateShortfall / 100,
        citizenClampLoss: cityCitizenClamp / 100,
        collectScale: cityCollectScale,
      });
    }

    byCity.set(cityId, {
      publicWages: cityPublicWagesCents / 100,
      privateWages: cityPrivateWagesCents / 100,
      privateDividends: cityPrivateDividendsCents / 100,
      privateRetained: cityPrivateRetainedCents / 100,
      subsidies: citySubsidiesCents / 100,
      incomeTax: cityIncomeTaxCents / 100,
      salesTax: citySalesTaxCents / 100,
      stateRetail: stateRetailCents / 100,
      privateRetail: cityPrivateRetailCents / 100,
      b2pCredits: cityB2pCents / 100,
      autoB2pCredits: 0,
      energyBillCredits: cityEnergyBillCents / 100,
      logisticsBillCredits: cityLogisticsBillCents / 100,
      b2gCredits: 0,
      energyPayout: cityEnergyBillCents / 100,
      logisticsPayout: cityLogisticsBillCents / 100,
      ruinsPrivateCredits: cityRuinsPrivateCents / 100,
      villageTradeNetCredits: cityVillageNetCents / 100,
      citizenSavings: citySavingsCents / 100,
      collectScale: cityCollectScale,
      poolClampLoss: cityPrivateShortfall / 100,
      citizenClampLoss: cityCitizenClamp / 100,
    });
  }

  const treasuryPayRatio =
    treasuryDueCents > 0
      ? Math.max(0, Math.min(1, treasuryPaidCents / treasuryDueCents))
      : 1;
  const avgCollectScale =
    collectWeightedDue > 0
      ? Math.max(0, Math.min(1, collectWeightedPaid / collectWeightedDue))
      : 1;

  return {
    treasuryPayRatio,
    avgCollectScale,
    minCollectScale,
    incomeTax: incomeTaxCents / 100,
    salesTax: salesTaxCents / 100,
    villageSalesTax: 0,
    stateRetail: stateRetailCents / 100,
    privateRetail: privateRetailCents / 100,
    b2pCredits: b2pCents / 100,
    autoB2pCredits: 0,
    energyBillCredits: energyBillCents / 100,
    logisticsBillCredits: logisticsBillCents / 100,
    publicWages: publicWagesCents / 100,
    privateWages: privateWagesCents / 100,
    privateDividends: privateDividendsCents / 100,
    privateRetained: privateRetainedCents / 100,
    subsidies: subsidiesCents / 100,
    b2gCredits: 0,
    energyPayout: energyBillCents / 100,
    logisticsPayout: logisticsBillCents / 100,
    ruinsStateCredits: 0,
    ruinsPrivateCredits: ruinsPrivateCents / 100,
    villageTradeNetCredits: villageNetCents / 100,
    emissionCredits: 0,
    citizenSavings: citizenSavingsCents / 100,
    privatePoolClampLoss: privateShortfallCents / 100,
    citizenClampLoss: citizenClampCents / 100,
    treasuryClampLoss: treasuryShortfallCents / 100,
    cityClamps,
    byCity,
  };
}

export function isDebugLogEnabled(state: GameState): boolean {
  return Boolean(state.config?.debugLogEnabled);
}

export function createEmptyDebugLog(): DebugEconomyLog {
  return {
    turnEntries: [],
    actionEvents: [],
    nextEntryId: 1,
    nextEventId: 1,
    droppedTurns: 0,
    droppedEvents: 0,
  };
}

export function ensureDebugLog(state: GameState): DebugEconomyLog {
  if (!state.debugLog) {
    state.debugLog = createEmptyDebugLog();
  }
  return state.debugLog;
}

export function captureFactionWallets(state: GameState, faction: number): WalletSnapshot {
  let citizens = 0;
  let privatePool = 0;
  let investPoolWorkers = 0;
  let investPoolSpecialists = 0;
  let investPoolElites = 0;
  let totalInvestPools = 0;
  const ownedCityIds = new Set<string>();
  for (const c of state.cities) {
    if (c.owner !== faction) continue;
    ownedCityIds.add(c.id);
    const cls = ensureCityClasses(c);
    citizens += getCityTotalClassWalletsCents(c);
    const w = Math.trunc(cls.workers?.investPoolCents ?? 0);
    const s = Math.trunc(cls.specialists?.investPoolCents ?? 0);
    const e = Math.trunc(cls.elites?.investPoolCents ?? 0);
    investPoolWorkers += w;
    investPoolSpecialists += s;
    investPoolElites += e;
    privatePool += w + s + e;
    totalInvestPools += getCityTotalClassInvestPoolsCents(c);
  }
  let assets = 0;
  let assetBuffers = 0;
  for (const a of state.assets ?? []) {
    if (!ownedCityIds.has(a.cityId)) continue;
    assets += Math.trunc(a.cashCents ?? 0);
    assetBuffers += Math.trunc(a.investmentBufferCents ?? 0);
  }
  const treasury = Math.trunc(state.treasuryCents?.[faction] ?? 0);
  return {
    treasury,
    citizens,
    privatePool,
    investPoolWorkers,
    investPoolSpecialists,
    investPoolElites,
    totalInvestPools,
    assets,
    assetBuffers,
  };
}

export function captureCityWallets(city: City, state?: GameState): CityWalletSnapshot {
  let assets = 0;
  let assetBuffers = 0;
  if (state) {
    for (const a of state.assets ?? []) {
      if (a.cityId !== city.id) continue;
      assets += Math.trunc(a.cashCents ?? 0);
      assetBuffers += Math.trunc(a.investmentBufferCents ?? 0);
    }
  }
  const cls = ensureCityClasses(city);
  const w = Math.trunc(cls.workers?.investPoolCents ?? 0);
  const s = Math.trunc(cls.specialists?.investPoolCents ?? 0);
  const e = Math.trunc(cls.elites?.investPoolCents ?? 0);
  return {
    citizens: getCityTotalClassWalletsCents(city),
    privatePool: w + s + e,
    investPoolWorkers: w,
    investPoolSpecialists: s,
    investPoolElites: e,
    totalInvestPools: getCityTotalClassInvestPoolsCents(city),
    ...(state ? { assets, assetBuffers } : {}),
  };
}

export function captureFactionPhysicalStocks(
  state: GameState,
  faction: number
): Record<PhysicalResourceKey, number> {
  const totals = {} as Record<PhysicalResourceKey, number>;
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    totals[key] = 0;
  }
  for (const c of state.cities) {
    if (c.owner !== faction) continue;
    for (const key of PHYSICAL_RESOURCE_KEYS) {
      totals[key] += getWarehouseTotal(c, key, 'total');
    }
  }
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    totals[key] = r2(totals[key]);
  }
  return totals;
}

export function captureWorldCityOwnership(state: GameState): WorldOwnershipSnapshot {
  const assetTotalsByCity = new Map<string, { assets: number; assetBuffers: number }>();
  for (const a of state.assets ?? []) {
    const cur = assetTotalsByCity.get(a.cityId) ?? { assets: 0, assetBuffers: 0 };
    cur.assets += Math.trunc(a.cashCents ?? 0);
    cur.assetBuffers += Math.trunc(a.investmentBufferCents ?? 0);
    assetTotalsByCity.set(a.cityId, cur);
  }
  const byCityId = new Map<string, WorldOwnershipCitySnapshot>();
  for (const c of state.cities) {
    const stocks = {} as Record<PhysicalResourceKey, number>;
    for (const key of PHYSICAL_RESOURCE_KEYS) {
      stocks[key] = r2(getWarehouseTotal(c, key, 'total'));
    }
    const cls = ensureCityClasses(c);
    const aTot = assetTotalsByCity.get(c.id);
    const w = Math.trunc(cls.workers?.investPoolCents ?? 0);
    const s = Math.trunc(cls.specialists?.investPoolCents ?? 0);
    const e = Math.trunc(cls.elites?.investPoolCents ?? 0);
    byCityId.set(c.id, {
      cityName: c.name,
      owner: c.owner,
      citizens: getCityTotalClassWalletsCents(c),
      privatePool: w + s + e,
      investPoolWorkers: w,
      investPoolSpecialists: s,
      investPoolElites: e,
      totalInvestPools: getCityTotalClassInvestPoolsCents(c),
      assets: aTot?.assets ?? 0,
      assetBuffers: aTot?.assetBuffers ?? 0,
      stocks,
    });
  }
  return { byCityId };
}

function sumLinesForWallet(
  lines: MoneyFlowLine[],
  wallet: Exclude<WalletId, 'external'>
): { inflows: number; outflows: number } {
  return sumLinesForWallets(lines, [wallet]);
}

function sumLinesForWallets(
  lines: MoneyFlowLine[],
  wallets: Array<Exclude<WalletId, 'external'>>
): { inflows: number; outflows: number } {
  let inflows = 0;
  let outflows = 0;
  const walletSet = new Set<WalletId>(wallets);
  for (const ln of lines) {
    if (walletSet.has(ln.to)) inflows += ln.amount;
    if (walletSet.has(ln.from)) outflows += ln.amount;
  }
  return { inflows: r2(inflows), outflows: r2(outflows) };
}

export const INVEST_POOL_WALLET_IDS = [
  'investPool.workers',
  'investPool.specialists',
  'investPool.elites',
] as const;

function walletIdFromLedgerKey(key: string, relevantWalletKeys: Set<string>): WalletId {
  if (!relevantWalletKeys.has(key)) return 'external';
  if (key.startsWith('state:')) return 'treasury';
  if (key.startsWith('wallet:workers:') || key.startsWith('wallet:specialists:') || key.startsWith('wallet:elites:') || key.startsWith('citizens:')) return 'citizens';
  if (key.startsWith('investPool:workers:')) return 'investPool.workers';
  if (key.startsWith('investPool:specialists:')) return 'investPool.specialists';
  if (key.startsWith('investPool:elites:')) return 'investPool.elites';
  if (key.startsWith('privatePool:')) return 'investPool.elites';
  if (key.startsWith('asset:')) return 'asset';
  if (key.startsWith('assetBuffer:')) return 'assetBuffer';
  if (key.startsWith('village:')) return 'village';
  if (key.startsWith('ruins:')) return 'ruins';
  return 'external';
}

function combineWalletAudits(audits: WalletAudit[]): WalletAudit {
  const sum = (pick: (a: WalletAudit) => number) =>
    Number(audits.reduce((acc, a) => acc + pick(a), 0).toFixed(2));
  return {
    before: sum((a) => a.before),
    after: sum((a) => a.after),
    inflows: sum((a) => a.inflows),
    outflows: sum((a) => a.outflows),
    expectedAfter: sum((a) => a.expectedAfter),
    drift: sum((a) => a.drift),
  };
}

/**
 * Fallback classification for legacy ledger records that were logged without an explicit stage.
 * New records carry `transfer.stage` captured at the exact simulation phase (see money.ts).
 */
export function classifyTransferReasonStage(reason: string): MoneyFlowStage {
  if (/militia|neutral_army/i.test(reason)) return 'militia';
  if (/overflow_sell/i.test(reason)) return 'overflow';
  if (/^(invest|state_invest|co_invest(?:_rollback)?|input_funding):/i.test(reason)) return 'private_ai';
  if (/intercity_|shipment_|b2g_supply_procure/i.test(reason)) return 'prep';
  // Executed inside advanceConstructionTurn (construction checkpoint).
  if (/^(private_project_buy|demolish_refund_wages)(?::|$)/i.test(reason)) return 'construction';
  // Property-economy staged construction, asset investment and private-project spending all
  // execute inside applyEconomyTurn (economy phase), not the construction phase.
  if (
    /^(staged_open|staged_expand|construction_|open_core|open_hex|open_asset|expand_material|expand_asset|open_core_material|open_hex_material|open_asset_material|private_build_|road_upkeep:)/i.test(
      reason
    )
  ) {
    return 'economy';
  }
  if (
    /^(open_police|expand|expand_police|police_takeover|equity_trade|close_|liquidate|subsidy|market_|road_|refit_|train_|unit_recruit|artisanal_ammo|project_refund|ai_build|demolish_refund|builder_wages|upgrade_wages|action)/i.test(
      reason
    )
  ) {
    return 'action';
  }
  // Property-economy transfers execute inside the economy phase by default.
  return 'economy';
}

export function buildLedgerFlowLines(
  ledger: GameState['lastTransferLedger'],
  relevantWalletKeys: Set<string>
): MoneyFlowLine[] {
  const grouped = new Map<string, { line: MoneyFlowLine; amountCents: number }>();
  const walletId = (key: string): WalletId => walletIdFromLedgerKey(key, relevantWalletKeys);
  for (const transfer of ledger ?? []) {
    if (!relevantWalletKeys.has(transfer.from) && !relevantWalletKeys.has(transfer.to)) continue;
    const from = walletId(transfer.from);
    const to = walletId(transfer.to);
    if (from === to) continue;
    const stage: MoneyFlowStage = transfer.stage ?? classifyTransferReasonStage(transfer.reason);
    const key = [from, to, transfer.reason, stage].join('|');
    const existing = grouped.get(key);
    if (existing) existing.amountCents += Math.trunc(transfer.amountCents);
    else grouped.set(key, {
      line: { label: transfer.reason, from, to, amount: 0, stage },
      amountCents: Math.trunc(transfer.amountCents),
    });
  }
  return [...grouped.values()].map(({ line, amountCents }) => ({
    ...line,
    amount: r2(amountCents / 100),
  }));
}

function expandOwnerLedgerWalletKeys(
  keys: Set<string>,
  ledger: GameState['lastTransferLedger']
): Set<string> {
  const ownerCoreKeys = new Set(keys);
  for (const transfer of ledger ?? []) {
    // Capture assets that were liquidated/removed before end-of-turn snapshot:
    // an asset only pays/receives directly with its own city's citizens/privatePool/state wallets.
    if (
      ownerCoreKeys.has(transfer.to) &&
      (transfer.from.startsWith('asset:') || transfer.from.startsWith('assetBuffer:'))
    ) {
      const rawId = transfer.from.slice(transfer.from.indexOf(':') + 1);
      keys.add(`asset:${rawId}`);
      keys.add(`assetBuffer:${rawId}`);
    }
    if (
      ownerCoreKeys.has(transfer.from) &&
      (transfer.to.startsWith('asset:') || transfer.to.startsWith('assetBuffer:'))
    ) {
      const rawId = transfer.to.slice(transfer.to.indexOf(':') + 1);
      keys.add(`asset:${rawId}`);
      keys.add(`assetBuffer:${rawId}`);
    }
  }
  for (const transfer of ledger ?? []) {
    if (keys.has(transfer.to) && (transfer.reason.startsWith('ruins_credits:') || transfer.from.startsWith('ruins:'))) {
      keys.add(transfer.from);
    }
    if ((keys.has(transfer.to) || keys.has(transfer.from)) && transfer.from.startsWith('village:')) {
      keys.add(transfer.from);
    }
    if ((keys.has(transfer.to) || keys.has(transfer.from)) && transfer.to.startsWith('village:')) {
      keys.add(transfer.to);
    }
  }
  return keys;
}

function factionLedgerWalletKeys(
  state: GameState,
  faction: number,
  ledger: GameState['lastTransferLedger'] = state.lastTransferLedger
): Set<string> {
  const keys = new Set<string>([`state:${faction}`]);
  const ownedCityIds = new Set<string>();
  for (const city of state.cities) {
    if (city.owner !== faction) continue;
    ownedCityIds.add(city.id);
    keys.add(`citizens:${city.id}`);
    keys.add(`privatePool:${city.id}`);
    for (const ck of CLASS_KEYS) {
      keys.add(`wallet:${ck}:${city.id}`);
      keys.add(`investPool:${ck}:${city.id}`);
    }
  }
  for (const asset of state.assets ?? []) {
    if (!ownedCityIds.has(asset.cityId)) continue;
    keys.add(`asset:${asset.id}`);
    keys.add(`assetBuffer:${asset.id}`);
  }
  return expandOwnerLedgerWalletKeys(keys, ledger);
}

function cityLedgerWalletKeys(
  state: GameState,
  cityId: string,
  ledger: GameState['lastTransferLedger'] = state.lastTransferLedger
): Set<string> {
  const keys = new Set([`citizens:${cityId}`, `privatePool:${cityId}`]);
  for (const ck of CLASS_KEYS) {
    keys.add(`wallet:${ck}:${cityId}`);
    keys.add(`investPool:${ck}:${cityId}`);
  }
  for (const asset of state.assets ?? []) {
    if (asset.cityId !== cityId) continue;
    keys.add(`asset:${asset.id}`);
    keys.add(`assetBuffer:${asset.id}`);
  }
  return expandOwnerLedgerWalletKeys(keys, ledger);
}

function buildWalletAudit(
  before: number,
  after: number,
  lines: MoneyFlowLine[],
  wallet: Exclude<WalletId, 'external'>
): WalletAudit {
  const { inflows, outflows } = sumLinesForWallet(lines, wallet);
  const inflowsCents = Math.round(inflows * 100);
  const outflowsCents = Math.round(outflows * 100);
  const expectedAfterCents = before + inflowsCents - outflowsCents;
  const driftCents = after - expectedAfterCents;
  return {
    before: before / 100,
    after: after / 100,
    inflows: inflowsCents / 100,
    outflows: outflowsCents / 100,
    expectedAfter: expectedAfterCents / 100,
    drift: driftCents / 100,
  };
}

export function buildStageDrifts(
  sink: TurnAuditSink,
  hasTreasury: boolean,
  flowLines: MoneyFlowLine[] = sink.flowLines
): DebugStageDrift[] {
  const result: DebugStageDrift[] = [];
  const cps = sink.stageCheckpoints;
  const hasRange = (cp: StageCheckpoint): cp is StageCheckpoint & { ledgerStartIdx: number; ledgerEndIdx: number } =>
    cp.ledgerStartIdx !== undefined && cp.ledgerEndIdx !== undefined;

  const cents = (v: number): number => Math.round(v * 100) / 100;
  const deltaCents = (b: WalletSnapshot, a: WalletSnapshot, key: 'treasury' | 'citizens' | 'assets' | 'assetBuffers' | 'totalInvestPools' | 'privatePool'): number => {
    if (key === 'treasury') return Math.trunc(a.treasury - b.treasury);
    if (key === 'citizens') return Math.trunc(a.citizens - b.citizens);
    if (key === 'assets') return Math.trunc((a.assets ?? 0) - (b.assets ?? 0));
    if (key === 'assetBuffers') return Math.trunc((a.assetBuffers ?? 0) - (b.assetBuffers ?? 0));
    const bv = b.totalInvestPools ?? b.privatePool;
    const av = a.totalInvestPools ?? a.privatePool;
    return Math.trunc(av - bv);
  };

  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i];
    // Prefer exact lines hydrated from this checkpoint's ledger range.
    // Otherwise use the flowLines slice belonging to this checkpoint, filtered by stage
    // so legacy/manual checkpoints never count another stage's lines.
    const stageLines = cp.lines
      ? cp.lines.filter((ln) => ln.stage === cp.stage)
      : (() => {
          let end = cp.lineEndIdx ?? flowLines.length;
          if (cp.lineEndIdx === undefined) {
            for (let j = i + 1; j < cps.length; j++) {
              const n = cps[j].lineStartIdx;
              if (n > cp.lineStartIdx) {
                end = n;
                break;
              }
            }
          }
          return flowLines.slice(cp.lineStartIdx, end).filter((ln) => ln.stage === cp.stage);
        })();

    // Nested subphase checkpoints (e.g. overflow/private_ai inside economy) are reported
    // separately; subtract direct children from the enclosing checkpoint delta.
    let childTreasury = 0;
    let childCitizens = 0;
    let childPools = 0;
    let childAssets = 0;
    let childBuffers = 0;
    if (hasRange(cp)) {
      const inside = cps.filter(
        (o) =>
          o !== cp &&
          hasRange(o) &&
          o.ledgerStartIdx >= cp.ledgerStartIdx &&
          o.ledgerEndIdx <= cp.ledgerEndIdx &&
          (o.ledgerStartIdx > cp.ledgerStartIdx || o.ledgerEndIdx < cp.ledgerEndIdx)
      );
      const direct = inside.filter(
        (o) =>
          !inside.some(
            (p) =>
              p !== o &&
              (p.ledgerStartIdx ?? Infinity) <= (o.ledgerStartIdx ?? -Infinity) &&
              (p.ledgerEndIdx ?? -Infinity) >= (o.ledgerEndIdx ?? Infinity) &&
              ((p.ledgerStartIdx ?? Infinity) < (o.ledgerStartIdx ?? -Infinity) ||
                (p.ledgerEndIdx ?? -Infinity) > (o.ledgerEndIdx ?? Infinity))
          )
      );
      for (const child of direct) {
        childTreasury += deltaCents(child.before, child.after, 'treasury');
        childCitizens += deltaCents(child.before, child.after, 'citizens');
        childPools += deltaCents(child.before, child.after, 'totalInvestPools');
        childAssets += deltaCents(child.before, child.after, 'assets');
        childBuffers += deltaCents(child.before, child.after, 'assetBuffers');
      }
    }

    const tDeltaCents = hasTreasury ? deltaCents(cp.before, cp.after, 'treasury') - childTreasury : null;
    const cDeltaCents = deltaCents(cp.before, cp.after, 'citizens') - childCitizens;
    const pDeltaCents = deltaCents(cp.before, cp.after, 'totalInvestPools') - childPools;
    const hasAssets =
      typeof cp.before.assets === 'number' && typeof cp.after.assets === 'number';
    const hasAssetBuffers =
      typeof cp.before.assetBuffers === 'number' && typeof cp.after.assetBuffers === 'number';
    const aDeltaCents = hasAssets ? deltaCents(cp.before, cp.after, 'assets') - childAssets : null;
    const bDeltaCents = hasAssetBuffers ? deltaCents(cp.before, cp.after, 'assetBuffers') - childBuffers : null;

    const tFlow = sumLinesForWallet(stageLines, 'treasury');
    const cFlow = sumLinesForWallet(stageLines, 'citizens');
    const pFlow = sumLinesForWallets(stageLines, [...INVEST_POOL_WALLET_IDS]);
    const aFlow = sumLinesForWallet(stageLines, 'asset');
    const bFlow = sumLinesForWallet(stageLines, 'assetBuffer');

    const tLoggedCents = hasTreasury ? Math.round((tFlow.inflows - tFlow.outflows) * 100) : null;
    const cLoggedCents = Math.round((cFlow.inflows - cFlow.outflows) * 100);
    const pLoggedCents = Math.round((pFlow.inflows - pFlow.outflows) * 100);
    const aLoggedCents = hasAssets ? Math.round((aFlow.inflows - aFlow.outflows) * 100) : null;
    const bLoggedCents = hasAssetBuffers ? Math.round((bFlow.inflows - bFlow.outflows) * 100) : null;

    result.push({
      stage: cp.stage,
      label: STAGE_LABELS[cp.stage],
      treasuryDelta: tDeltaCents !== null ? cents(tDeltaCents / 100) : null,
      citizensDelta: cents(cDeltaCents / 100),
      poolDelta: cents(pDeltaCents / 100),
      assetDelta: aDeltaCents !== null ? cents(aDeltaCents / 100) : null,
      assetBufferDelta: bDeltaCents !== null ? cents(bDeltaCents / 100) : null,
      treasuryLogged: tLoggedCents !== null ? cents(tLoggedCents / 100) : null,
      citizensLogged: cents(cLoggedCents / 100),
      poolLogged: cents(pLoggedCents / 100),
      assetLogged: aLoggedCents !== null ? cents(aLoggedCents / 100) : null,
      assetBufferLogged: bLoggedCents !== null ? cents(bLoggedCents / 100) : null,
      treasuryDrift:
        tDeltaCents !== null && tLoggedCents !== null
          ? cents((tDeltaCents - tLoggedCents) / 100)
          : null,
      citizensDrift: cents((cDeltaCents - cLoggedCents) / 100),
      poolDrift: cents((pDeltaCents - pLoggedCents) / 100),
      assetDrift:
        aDeltaCents !== null && aLoggedCents !== null
          ? cents((aDeltaCents - aLoggedCents) / 100)
          : null,
      assetBufferDrift:
        bDeltaCents !== null && bLoggedCents !== null
          ? cents((bDeltaCents - bLoggedCents) / 100)
          : null,
    });
  }
  return result;
}

export function findUntracedOutflows(lines: MoneyFlowLine[]): MoneyFlowLine[] {
  return lines.filter((line) => line.to === 'external' && line.from !== 'external' && line.amount > 0.5);
}

interface ExternalFlowSummary {
  externalIn: number;
  externalOut: number;
  ruinsIn: number;
  ruinsOut: number;
  villageIn: number;
  villageOut: number;
  externalWorldIn: number;
  externalWorldOut: number;
  netCents: number;
}

const EXTERNAL_WALLETS = new Set<WalletId>(['external', 'ruins', 'village']);

function computeExternalSummary(lines: MoneyFlowLine[]): ExternalFlowSummary {
  let inCents = 0;
  let outCents = 0;
  let ruinsInCents = 0;
  let ruinsOutCents = 0;
  let villageInCents = 0;
  let villageOutCents = 0;
  let worldInCents = 0;
  let worldOutCents = 0;
  for (const ln of lines) {
    const fromExt = EXTERNAL_WALLETS.has(ln.from);
    const toExt = EXTERNAL_WALLETS.has(ln.to);
    const cents = Math.round(ln.amount * 100);
    if (fromExt && !toExt) {
      inCents += cents;
      if (ln.from === 'ruins') ruinsInCents += cents;
      else if (ln.from === 'village') villageInCents += cents;
      else worldInCents += cents;
    } else if (toExt && !fromExt) {
      outCents += cents;
      if (ln.to === 'ruins') ruinsOutCents += cents;
      else if (ln.to === 'village') villageOutCents += cents;
      else worldOutCents += cents;
    }
  }
  return {
    externalIn: r2(inCents / 100),
    externalOut: r2(outCents / 100),
    ruinsIn: r2(ruinsInCents / 100),
    ruinsOut: r2(ruinsOutCents / 100),
    villageIn: r2(villageInCents / 100),
    villageOut: r2(villageOutCents / 100),
    externalWorldIn: r2(worldInCents / 100),
    externalWorldOut: r2(worldOutCents / 100),
    netCents: inCents - outCents,
  };
}

function detectAnomaliesForEntry(
  entry: Omit<DebugTurnLogEntry, 'anomalies'>,
  monetary: MonetaryAuditSnapshot | null
): DebugAnomaly[] {
  const anomalies: DebugAnomaly[] = [];
  let seq = 1;
  const push = (
    category: DebugAnomaly['category'],
    severity: DebugAnomaly['severity'],
    code: string,
    title: string,
    detail: string,
    value?: number,
    cityId?: string,
    cityName?: string
  ) => {
    anomalies.push({
      id: `${entry.id}-${seq++}`,
      category,
      severity,
      code,
      title,
      detail,
      value,
      cityId,
      cityName,
    });
  };

  // 1. Money conservation & three-wallet drift checks
  const checkWalletDrift = (walletLabel: string, w: WalletAudit | null) => {
    if (!w) return;
    const abs = Math.abs(w.drift);
    if (abs <= 0.5) return;
    const base = Math.max(100, Math.abs(w.before), Math.abs(w.after));
    const sev: DebugAnomaly['severity'] = abs > 5 || abs / base > 0.02 ? 'critical' : 'warn';
    const sign = w.drift > 0 ? '+' : '';
    push(
      'money',
      sev,
      `wallet_drift_${walletLabel}`,
      `Невязка: ${walletLabel} (${sign}${r1(w.drift)} Кр)`,
      `Ожидалось ${r1(w.expectedAfter)} Кр, фактически ${r1(w.after)} Кр (до ${r1(w.before)}, +${r1(w.inflows)}, −${r1(w.outflows)}).`,
      w.drift
    );
  };

  checkWalletDrift('Казна', entry.wallets.treasury);
  checkWalletDrift('Граждане', entry.wallets.citizens);
  checkWalletDrift('Инвест-пулы (всего)', entry.wallets.privatePool);
  checkWalletDrift('Инвест-пул: рабочие', entry.wallets['investPool.workers']);
  checkWalletDrift('Инвест-пул: специалисты', entry.wallets['investPool.specialists']);
  checkWalletDrift('Инвест-пул: элита', entry.wallets['investPool.elites']);
  checkWalletDrift('Касса активов', entry.wallets.asset ?? null);
  checkWalletDrift('Инвестрезерв активов', entry.wallets.assetBuffer ?? null);

  if (Math.abs(entry.internalBalanceDrift) > 0.5) {
    const abs = Math.abs(entry.internalBalanceDrift);
    const sign = entry.internalBalanceDrift > 0 ? '+' : '';
    push(
      'money',
      abs > 5 ? 'critical' : 'warn',
      'internal_balance_drift',
      `Общая невязка баланса (${sign}${r1(entry.internalBalanceDrift)} Кр)`,
      `Изменение всех кошельков не совпало с внешними потоками на ${r1(entry.internalBalanceDrift)} Кр.`,
      entry.internalBalanceDrift
    );
  }

  if (monetary) {
    if (monetary.treasuryClampLoss > 0.1) {
      push(
        'money',
        monetary.treasuryClampLoss > 5 ? 'critical' : 'warn',
        'treasury_clamp',
        `Неоплаченные обязательства казны (−${r1(monetary.treasuryClampLoss)} Кр)`,
        'Казна не смогла полностью покрыть обязательные платежи (зарплаты, субсидии, покрытие дефицита).',
        -monetary.treasuryClampLoss
      );
    }
    if (monetary.privatePoolClampLoss > 0.1) {
      push(
        'money',
        monetary.privatePoolClampLoss > 5 ? 'critical' : 'warn',
        'pool_clamp',
        `Не покрытые частные обязательства (${r1(monetary.privatePoolClampLoss)} Кр)`,
        'Частным владельцам не хватило средств на обязательные платежи или покрытие дефицита активов.',
        monetary.privatePoolClampLoss
      );
    }
    if (monetary.citizenClampLoss > 0.1) {
      push(
        'money',
        monetary.citizenClampLoss > 5 ? 'critical' : 'warn',
        'citizen_clamp',
        `Неоплаченные расходы граждан (${r1(monetary.citizenClampLoss)} Кр)`,
        'Потребительские расходы граждан были ограничены недостатком наличных.',
        monetary.citizenClampLoss
      );
    }
  }

  // Detect transfers to genuinely unknown destinations. Asset accounts and ruins
  // are classified explicitly by buildLedgerFlowLines and are not leakage.
  for (const ln of findUntracedOutflows(entry.flowLines)) {
    push(
      'money',
      ln.amount > 10 ? 'critical' : 'warn',
      'untraced_outflow',
      `Утечка без получателя: ${ln.label} (−${r1(ln.amount)} Кр)`,
      `Перевод из «${WALLET_LABELS[ln.from]}» во «Внешний мир» на этапе «${STAGE_LABELS[ln.stage]}».`,
      -ln.amount
    );
  }

  // 2. Resources, warehouse overflow, energy & logistics bottlenecks
  if (entry.energyRatio < 0.9) {
    push(
      'resources',
      entry.energyRatio < 0.75 ? 'critical' : 'warn',
      'energy_deficit',
      `Дефицит энергии (${Math.round(entry.energyRatio * 100)}%)`,
      `Гос. КПД ${Math.round(entry.pubEnergyRatio * 100)}%, частн. КПД ${Math.round(entry.privEnergyRatio * 100)}%.`,
      entry.energyRatio
    );
  }
  if (entry.totalOverflowBlocked > 1) {
    push(
      'resources',
      entry.totalOverflowBlocked > 25 ? 'critical' : 'warn',
      'warehouse_overflow_blocked',
      `Переполнение складов: потеряно ${r1(entry.totalOverflowBlocked)} ед.`,
      'Избыточная продукция заблокирована из-за нехватки места на складах.',
      entry.totalOverflowBlocked
    );
  }
  if (entry.totalOverflowSold > 10) {
    push(
      'resources',
      'warn',
      'warehouse_overflow_sold',
      `Распродажа излишков склада: ${r1(entry.totalOverflowSold)} ед.`,
      'Часть продукции ушла принудительным клиренсом по 75% цены.',
      entry.totalOverflowSold
    );
  }
  if (entry.bottleneckHexes > 0 || entry.disconnectedBuildings > 0 || entry.stalledShipments > 0) {
    push(
      'resources',
      entry.disconnectedBuildings > 0 ? 'critical' : 'warn',
      'logistics_issues',
      'Проблемы логистической сети',
      `Узких мест: ${entry.bottleneckHexes} · без сети: ${entry.disconnectedBuildings} · застрявших грузов: ${entry.stalledShipments}.`,
      entry.bottleneckHexes + entry.disconnectedBuildings + entry.stalledShipments
    );
  }
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const snap = entry.resources[key];
    if (!snap) continue;
    const name = getPhysicalResourceName(key);
    if (snap.deficit > 0.25 && (key === 'food' || key === 'water' || key === 'fuel' || key === 'coal')) {
      push(
        'resources',
        key === 'food' || key === 'water' ? 'critical' : 'warn',
        `deficit_${key}`,
        `Дефицит ресурса: ${name} (−${r1(snap.deficit)})`,
        `В отдельных городах есть локальный дефицит; общий запас фракции: ${r1(snap.pubStock + snap.privStock)}. Ресурс в другом городе не гарантирует доступность здесь.`,
        snap.deficit
      );
    }
    if (snap.turnsCover !== null && snap.turnsCover < 3 && snap.net < -0.5) {
      push(
        'resources',
        snap.turnsCover < 1.5 ? 'critical' : 'warn',
        `low_cover_${key}`,
        `Истощение запаса: ${name} (${r1(snap.turnsCover)} хода)`,
        `Чистый баланс ${r1(snap.net)}/ход при остатке ${r1(snap.pubStock + snap.privStock)} ед.`,
        snap.turnsCover
      );
    } else if (snap.turnsCover !== null && snap.turnsCover > 25 && snap.net > 2 && snap.pubStock + snap.privStock > 120) {
      push(
        'resources',
        'warn',
        `high_surplus_${key}`,
        `Застойный профицит: ${name} (${Math.round(snap.turnsCover)} ходов)`,
        `Общий запас фракции велик (${r1(snap.pubStock + snap.privStock)} ед., +${r1(snap.net)}/ход); локальный дефицит в отдельных городах при этом возможен.`,
        snap.turnsCover
      );
    }
  }

  // 3. Market, taxes & payroll anomalies
  if (
    entry.kind === 'faction' &&
    entry.treasuryPayRatio !== null &&
    entry.treasuryPayRatio < 0.95
  ) {
    push(
      'market',
      entry.treasuryPayRatio < 0.7 ? 'critical' : 'warn',
      'treasury_insolvency',
      `Кассовый разрыв бюджета (${Math.round(entry.treasuryPayRatio * 100)}%)`,
      'Казна не смогла полностью оплатить зарплаты, субсидии или покрытие дефицита активов.',
      entry.treasuryPayRatio
    );
  }
  if (entry.collectScale !== null && entry.collectScale < 0.95) {
    push(
      'market',
      entry.collectScale < 0.7 ? 'critical' : 'warn',
      'private_collect_shortfall',
      `Недоплата обязательств частниками (${Math.round(entry.collectScale * 100)}%)`,
      'Частные владельцы не смогли полностью покрыть обязательные платежи активов.',
      entry.collectScale
    );
  }
  if (entry.wallets.privatePool.after < 5 && entry.wallets.citizens.after > 400) {
    push(
      'market',
      'warn',
      'pool_starved_cash_hoarded',
      'Деньги застряли у граждан',
      `Региональный пул почти пуст (${r1(entry.wallets.privatePool.after)} Кр), тогда как у граждан накоплено ${r1(entry.wallets.citizens.after)} Кр.`,
      entry.wallets.citizens.after
    );
  }

  // 4. Labor & demographics anomalies
  for (const c of entry.cities) {
    if (c.starvationDeaths > 0) {
      push(
        'labor',
        'critical',
        'city_starvation',
        `${c.cityName}: смерти от голода (${c.starvationDeaths})`,
        `Физ. дефицит еды: ${r1(c.foodPhysicalDeficit ?? c.foodDeficit)} ед. Население: ${c.pop}.`,
        c.starvationDeaths,
        c.cityId,
        c.cityName
      );
    }
    if ((c.waterShortageDeaths ?? 0) > 0) {
      push(
        'labor',
        'critical',
        'city_water_shortage',
        `${c.cityName}: смерти от нехватки воды (${c.waterShortageDeaths})`,
        `Физический дефицит воды. Население: ${c.pop}.`,
        c.waterShortageDeaths,
        c.cityId,
        c.cityName
      );
    }
    if ((c.affordabilityDeaths ?? 0) > 0) {
      push(
        'labor',
        'critical',
        'city_affordability_crisis',
        `${c.cityName}: нехватка денег на корзину (${c.affordabilityDeaths})`,
        `Дефицит еды из-за неплатёжеспособности: ${r1(c.foodAffordabilityDeficit ?? 0)} ед. (всего ${r1(c.foodDeficit)} ед.). Население: ${c.pop}.`,
        c.affordabilityDeaths,
        c.cityId,
        c.cityName
      );
    }
    if ((c.heatingFuelDeaths ?? 0) > 0) {
      push(
        'labor',
        'warn',
        'city_heating_fuel_shortage',
        `${c.cityName}: смерти от нехватки тепла/топлива (${c.heatingFuelDeaths})`,
        `Отопление ниже 50% потребности. Население: ${c.pop}.`,
        c.heatingFuelDeaths,
        c.cityId,
        c.cityName
      );
    }
    if (c.overcrowdingDeaths > 0) {
      push(
        'labor',
        'warn',
        'city_overcrowding',
        `${c.cityName}: перенаселение (+${c.overcrowdingDeaths} смерт.)`,
        `Специалисты ${c.classes?.specialists.pop ?? 0} превышают жилой фонд ${c.housingCap}.`,
        c.overcrowdingDeaths,
        c.cityId,
        c.cityName
      );
    }
    const subsistenceCovered = Math.max(0, c.subsistenceCovered ?? 0);
    const marketUnemployed = Math.max(0, c.marketUnemployed ?? c.unemployed - subsistenceCovered);
    if (c.availableWorkers > 200 && marketUnemployed / c.availableWorkers > 0.25) {
      push(
        'labor',
        'warn',
        'high_unemployment',
        `${c.cityName}: высокая рыночная безработица (${Math.round((marketUnemployed / c.availableWorkers) * 100)}%)`,
        `Безработных на рынке труда ${marketUnemployed} из ${c.availableWorkers} трудоспособных (в натуральном секторе занято ${subsistenceCovered}).`,
        marketUnemployed,
        c.cityId,
        c.cityName
      );
    }
    if (c.availableWorkers > 200 && c.openJobs / c.availableWorkers > 0.15) {
      const pubW = (c.publicWorkerWageCents ?? c.workerWageCents) / 100;
      const privW = c.workerWageCents / 100;
      const pubS = (c.publicSpecialistWageCents ?? c.specialistWageCents) / 100;
      const privS = c.specialistWageCents / 100;
      const hasGap = c.publicWorkerWageCents !== undefined && (c.publicWorkerWageCents !== c.workerWageCents || (c.publicSpecialistWageCents ?? c.specialistWageCents) !== c.specialistWageCents);
      push(
        'labor',
        'warn',
        'labor_shortage',
        `${c.cityName}: нехватка рабочих (${c.openJobs} вакансий)`,
        hasGap
          ? `Конкуренция за труд: раб. гос ${pubW.toFixed(2)} vs частн. ${privW.toFixed(2)}; спец. гос ${pubS.toFixed(2)} vs частн. ${privS.toFixed(2)}.`
          : c.laborCompetition
            ? 'Обостряется конкуренция за труд между гос- и частным сектором.'
            : 'Предприятия простаивают из-за дефицита рабочей силы.',
        c.openJobs,
        c.cityId,
        c.cityName
      );
    }
    if ((c.wageSwitchedWorkers ?? 0) > 0) {
      const dirLabel = c.wageSwitchedDirection === 'to_private' ? 'в частный сектор' : 'в госсектор';
      const wGap = getWageGapPct(c.workerWageCents, c.publicWorkerWageCents ?? c.workerWageCents);
      const sGap = getWageGapPct(c.specialistWageCents, c.publicSpecialistWageCents ?? c.specialistWageCents);
      push(
        'labor',
        'warn',
        'wage_gap_labor_migration',
        `${c.cityName}: переток кадров ${dirLabel} (${c.wageSwitchedWorkers} чел.)`,
        `Из-за разницы зарплат (раб. ${wGap >= 0 ? '+' : ''}${wGap}%, спец. ${sGap >= 0 ? '+' : ''}${sGap}%) сменили сектор ${c.wageSwitchedWorkers} из макс. ${c.wageSwitchCapWorkers ?? 0} чел./ход.`,
        c.wageSwitchedWorkers,
        c.cityId,
        c.cityName
      );
    }
    if (c.births - c.deaths < -Math.max(15, c.pop * 0.005)) {
      push(
        'labor',
        'warn',
        'population_decline',
        `${c.cityName}: естественная убыль (${c.births - c.deaths})`,
        `Рождений ${c.births}, смертей ${c.deaths}, УЖ ${c.qol}.`,
        c.births - c.deaths,
        c.cityId,
        c.cityName
      );
    }
  }

  return anomalies;
}

function buildResourceSnapshotsForCities(
  cities: City[],
  eco: EconomyBreakdown | null,
  overflowEvents: OverflowAuditEvent[],
  cityFilterId?: string
): Partial<Record<PhysicalResourceKey, DebugResourceSnapshot>> {
  const result: Partial<Record<PhysicalResourceKey, DebugResourceSnapshot>> = {};
  const relevant = cityFilterId ? cities.filter((c) => c.id === cityFilterId) : cities;

  const ovBlocked: Partial<Record<PhysicalResourceKey, number>> = {};
  const ovSold: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const ov of overflowEvents) {
    if (cityFilterId && ov.cityId !== cityFilterId) continue;
    ovBlocked[ov.resource] = (ovBlocked[ov.resource] ?? 0) + ov.blocked;
    ovSold[ov.resource] = (ovSold[ov.resource] ?? 0) + ov.sold;
  }

  for (const key of PHYSICAL_RESOURCE_KEYS) {
    let pubProd = 0;
    let privProd = 0;
    let pubCons = 0;
    let privCons = 0;
    let deficit = 0;
    let pubStock = 0;
    let privStock = 0;

    for (const c of relevant) {
      pubStock += getWarehouseTotal(c, key, 'state');
      privStock += getWarehouseTotal(c, key, 'privateTotal');
      const fl = eco?.cityLogisticsFlows?.[c.id];
      if (fl) {
        pubProd += fl.pubProd[key] ?? 0;
        privProd += fl.privProd[key] ?? 0;
        pubCons += fl.pubCons[key] ?? 0;
        privCons += fl.privCons[key] ?? 0;
        deficit += fl.deficits[key] ?? 0;
      } else if (c.logisticsStats) {
        pubProd += c.logisticsStats.publicProd[key] ?? 0;
        privProd += c.logisticsStats.privateProd[key] ?? 0;
        pubCons += c.logisticsStats.publicCons[key] ?? 0;
        privCons += c.logisticsStats.privateCons[key] ?? 0;
        deficit += c.logisticsStats.deficits[key] ?? 0;
      }
    }

    const lostLogistics =
      !cityFilterId && eco && key in eco.rawLostToLogistics
        ? eco.rawLostToLogistics[key as keyof typeof eco.rawLostToLogistics] ?? 0
        : 0;
    const net = r1(pubProd + privProd - pubCons - privCons);
    const totalStock = pubStock + privStock;
    const totalCons = pubCons + privCons;
    let turnsCover: number | null = null;
    if (net < -0.1) {
      turnsCover = r1(totalStock / Math.abs(net));
    } else if (totalCons > 0.5 && totalStock > 1e-6) {
      turnsCover = r1(totalStock / totalCons);
    } else if (totalCons > 0.5) {
      // Balanced flow with zero stock is not a finite depletion buffer; keep it unknown (∞).
      turnsCover = null;
    }

    if (
      pubProd === 0 &&
      privProd === 0 &&
      pubCons === 0 &&
      privCons === 0 &&
      pubStock === 0 &&
      privStock === 0 &&
      deficit === 0 &&
      (ovBlocked[key] ?? 0) === 0 &&
      (ovSold[key] ?? 0) === 0
    ) {
      continue;
    }

    result[key] = {
      pubProd: r1(pubProd),
      privProd: r1(privProd),
      pubCons: r1(pubCons),
      privCons: r1(privCons),
      lostLogistics: r1(lostLogistics),
      net,
      pubStock: r1(pubStock),
      privStock: r1(privStock),
      overflowBlocked: r1(ovBlocked[key] ?? 0),
      overflowSold: r1(ovSold[key] ?? 0),
      deficit: r1(deficit),
      turnsCover,
    };
  }

  return result;
}

function buildCitySummary(
  city: City,
  eco: EconomyBreakdown | null,
  citySummary?: CityTurnSummary | null,
  stateRef?: Pick<GameState, 'assetConstructions' | 'pendingAssetOrders'>
): DebugCitySummary {
  const reg = eco?.regions.find((r) => r.cityId === city.id);
  const foodDeficit =
    city.logisticsStats?.deficits?.food ??
    eco?.cityLogisticsFlows?.[city.id]?.deficits?.food ??
    0;
  const foodPhysicalDeficit =
    citySummary?.foodPhysicalDeficit ?? city.demographics.foodPhysicalDeficit ?? 0;
  const foodAffordabilityDeficit =
    citySummary?.foodAffordabilityDeficit ?? city.demographics.foodAffordabilityDeficit ?? 0;
  const waterShortageDeaths = city.demographics.waterShortageDeaths ?? 0;
  const heatingFuelDeaths = city.demographics.heatingFuelDeaths ?? 0;
  const affordabilityDeaths = city.demographics.affordabilityDeaths ?? 0;
  const subsistenceCovered = citySummary?.subsistenceCovered ?? city.subsistenceCovered ?? 0;
  const marketUnemployed = Math.max(0, city.privateEco.unemployed - subsistenceCovered);
  const issues: string[] = [];
  if (city.demographics.starvationDeaths > 0 || foodPhysicalDeficit > 0.25) issues.push('голод');
  if (waterShortageDeaths > 0) issues.push('дефицит воды');
  if (affordabilityDeaths > 0 || foodAffordabilityDeficit > 0.25) issues.push('нет денег на корзину');
  if (heatingFuelDeaths > 0) issues.push('дефицит тепла');
  if (reg?.overcrowded || city.demographics.overcrowdingDeaths > 0) issues.push('перенаселение');
  if (city.privateEco.availableWorkers > 200 && marketUnemployed / city.privateEco.availableWorkers > 0.25) {
    issues.push('безработица');
  }
  if (city.privateEco.availableWorkers > 200 && city.privateEco.openJobs / city.privateEco.availableWorkers > 0.15) {
    issues.push('дефицит кадров');
  }
  if (reg?.laborCompetition) issues.push('конкуренция труда');
  if (city.privateEco.regionalPoolCents < 500) issues.push('пустой пул');

  const pubWorkerWageCents = getPublicClassWageRateCents(city, 'workers');
  const pubSpecWageCents = getPublicClassWageRateCents(city, 'specialists');
  const mktWorkerWageCents = getClassWageRateCents(city, 'workers');
  const mktSpecWageCents = getClassWageRateCents(city, 'specialists');
  const pubWorkerMarket = isPublicWageMarket(city, 'workers');
  const pubSpecMarket = isPublicWageMarket(city, 'specialists');
  const wageSwitchedWorkers = citySummary?.wageSwitchedWorkers ?? city.privateEco.lastWageSwitchedWorkers ?? 0;
  const wageSwitchedDirection = citySummary?.wageSwitchedDirection ?? city.privateEco.lastWageSwitchedDirection ?? 'none';
  const wageSwitchCapWorkers = citySummary?.wageSwitchCapWorkers ?? city.privateEco.lastWageSwitchCapWorkers ?? 0;
  const publicWagesPaid = citySummary
    ? r2(citySummary.publicWagesCents / 100)
    : r2(city.privateEco.lastWagesPaidPublic ?? 0);
  const privateWagesPaid = citySummary
    ? r2(citySummary.privateWagesCents / 100)
    : r2(city.privateEco.lastWagesPaidPrivate ?? 0);
  const stateWageTopup = r2((citySummary?.stateWageTopupCents ?? city.privateEco.lastStateWageTopupCents ?? 0) / 100);
  const stateWageSavings = r2((citySummary?.stateWageSavingsCents ?? city.privateEco.lastStateWageSavingsCents ?? 0) / 100);
  if (pubWorkerWageCents !== mktWorkerWageCents || pubSpecWageCents !== mktSpecWageCents) {
    issues.push('разрыв з/п гос/частн.');
  }
  if (wageSwitchedWorkers > 0) {
    issues.push(`переток кадров ${wageSwitchedWorkers}`);
  }
  const cgfBlockReason = citySummary?.consumerGoodsOpenBlockReason ?? city.consumerGoodsOpenBlockReason;
  if (cgfBlockReason) {
    issues.push(`фабрика товаров заблокирована: ${cgfBlockReason}`);
  }
  const cottageStopReason = citySummary?.cottageStopReason ?? city.cottageStopReason;
  if (cottageStopReason) {
    issues.push(`кустарка не запущена: ${cottageStopReason}`);
  }
  const steelChainBlockReason =
    citySummary?.steelChainOpenBlockReason ?? city.steelChainOpenBlockReason;
  if (steelChainBlockReason) {
    issues.push(`цепочка стали не запущена: ${steelChainBlockReason}`);
  }

  return {
    cityId: city.id,
    cityName: city.name,
    pop: city.pop,
    housingCap: citySummary?.housingCap ?? reg?.housingCap ?? 0,
    qol: city.qol,
    civTier: city.civTier,
    births: city.demographics.births,
    deaths: city.demographics.deaths,
    overcrowdingDeaths: city.demographics.overcrowdingDeaths,
    starvationDeaths: city.demographics.starvationDeaths,
    waterShortageDeaths,
    heatingFuelDeaths,
    affordabilityDeaths,
    migrationIn: city.demographics.migrationIn,
    availableWorkers: city.privateEco.availableWorkers,
    publicWorkers: city.privateEco.publicWorkers,
    privateWorkers: city.privateEco.privateWorkers,
    unemployed: city.privateEco.unemployed,
    marketUnemployed,
    openJobs: city.privateEco.openJobs,
    laborCompetition: Boolean(reg?.laborCompetition),
    workerWageCents: mktWorkerWageCents,
    specialistWageCents: mktSpecWageCents,
    publicWorkerWageCents: pubWorkerWageCents,
    publicSpecialistWageCents: pubSpecWageCents,
    publicWorkerWageMarket: pubWorkerMarket,
    publicSpecialistWageMarket: pubSpecMarket,
    publicWagesPaid,
    privateWagesPaid,
    stateWageTopup,
    stateWageSavings,
    wageSwitchedWorkers,
    wageSwitchedDirection,
    wageSwitchCapWorkers,
    subsistenceCapacity: citySummary?.subsistenceCapacity ?? city.subsistenceCapacity ?? 0,
    subsistenceCovered,
    marketWorkers: citySummary?.marketWorkers ?? city.marketWorkers ?? city.classes?.workers?.pop ?? city.pop,
    cottageWorkers: citySummary?.cottageWorkers ?? city.cottageWorkers ?? 0,
    cottageInputResource: citySummary?.cottageInputResource ?? city.cottageInputResource ?? null,
    cottageGoodsProduced:
      citySummary?.cottageGoodsProduced ?? city.cottageGoodsProduced ?? 0,
    cottageInputConsumed:
      citySummary?.cottageInputConsumed ?? city.cottageInputConsumed ?? 0,
    cottageStopReason,
    subsistenceWageCents:
      citySummary?.subsistenceWageCents ??
      city.subsistenceWageCents ??
      computeSubsistenceWageCents(city, city.classes?.workers?.unemployed ?? city.privateEco.unemployed),
    workerWageFloorCents:
      citySummary?.workerWageFloorCents ??
      city.workerWageFloorCents ??
      getWorkerMarketWageFloorCents(city, city.classes?.workers?.unemployed ?? city.privateEco.unemployed),
    privateWage: city.privateEco.privateWage ?? 0,
    citizenCreditsCents: Math.trunc(city.privateEco.citizenCreditsCents),
    regionalPoolCents: Math.trunc(city.privateEco.regionalPoolCents),
    foodDeficit: r1(foodDeficit),
    foodPhysicalDeficit: r1(foodPhysicalDeficit),
    foodAffordabilityDeficit: r1(foodAffordabilityDeficit),
    militiaPersonnel: city.neutralArmy?.personnel,
    militiaWages: city.neutralArmy?.lastWages,
    policeCoverage: citySummary?.policeCoverage ?? city.securityCoverage,
    policeUpkeepDueCents: citySummary?.policeUpkeepDueCents,
    policeUpkeepCollectedCents: citySummary?.policeUpkeepCollectedCents,
    policeUpkeepSpentCents: citySummary?.policeUpkeepSpentCents,
    policeUpkeepRefundedCents: citySummary?.policeUpkeepRefundedCents,
    policeShortfallCents: citySummary?.policeShortfallCents,
    policeInvestStopReason: citySummary?.policeInvestStopReason ?? city.policeInvestStopReason,
    policeInvestStopDetail: citySummary?.policeInvestStopDetail ?? city.policeInvestStopDetail,
    consumerGoodsOpenBlockReason: cgfBlockReason,
    steelChainOpenBlockReason: steelChainBlockReason,
    classes: (() => {
      const cls = ensureCityClasses(city);
      const out = {} as Record<SocialClassKey, DebugClassSnapshot>;
      for (const ck of CLASS_KEYS) {
        const s = cls[ck];
        out[ck] = {
          classKey: ck,
          pop: s.pop,
          employed: s.employed,
          unemployed: s.unemployed,
          wallet: r2(s.walletCents / 100),
          investPool: r2(s.investPoolCents / 100),
          wages: r2(s.lastWagesCents / 100),
          dividends: r2(s.lastDividendsCents / 100),
          taxPaid: r2(s.lastTaxPaidCents / 100),
          savingsTransfer: r2(s.lastSavingsTransferCents / 100),
          baseConsumption: r2(s.lastBaseConsumptionCents / 100),
          extraConsumption: r2(s.lastExtraConsumptionCents / 100),
          savingsRate: s.savingsRate,
          taxRate: s.taxRate,
          spendRate: s.spendRate,
          wageRateCents: ck === 'elites' ? 0 : getClassWageRateCents(city, ck),
          publicWageRateCents: ck === 'elites' ? 0 : getPublicClassWageRateCents(city, ck),
          publicWageMarket: ck === 'elites' ? true : isPublicWageMarket(city, ck),
          housingPaidCents: Math.trunc(s.lastHousingPaidCents ?? 0),
        };
      }
      return out;
    })(),
    classMobility: (city.lastClassMobility ?? []).map((ev) => ({
      from: ev.from,
      to: ev.to,
      count: ev.count,
      transferredCashCents: Math.trunc(ev.transferredCashCents),
    })),
    pendingConstructions: stateRef ? summarizeCityPendingConstructions(stateRef, city.id) : undefined,
    issues,
  };
}

function buildMarketPriceSnapshots(cities: City[]): Partial<Record<PhysicalResourceKey, DebugMarketPriceSnapshot>> {
  const out: Partial<Record<PhysicalResourceKey, DebugMarketPriceSnapshot>> = {};
  if (cities.length === 0) return out;
  const primary = cities[0];
  for (const rk of PHYSICAL_RESOURCE_KEYS) {
    const baseCents = Math.max(1, getBaseMarketPriceCents(rk));
    const priceCents = getCityMarketPriceCents(primary, rk);
    out[rk] = {
      price: r2(priceCents / 100),
      basePrice: r2(baseCents / 100),
      pctOfBase: Math.round((priceCents / baseCents) * 100),
    };
  }
  return out;
}

function buildOwnershipSharesByClass(state: GameState, cityIds: Set<string>) {
  let stateSum = 0;
  let workersSum = 0;
  let specialistsSum = 0;
  let elitesSum = 0;
  let count = 0;
  for (const a of state.assets ?? []) {
    if (!cityIds.has(a.cityId) || a.units <= 0) continue;
    const sh = getOwnershipShares(a.equityCents);
    stateSum += sh.state;
    workersSum += sh.workers;
    specialistsSum += sh.specialists;
    elitesSum += sh.elites;
    count++;
  }
  if (count === 0) return { state: 0, workers: 0, specialists: 0, elites: 0 };
  return {
    state: r2((stateSum / count) * 100),
    workers: r2((workersSum / count) * 100),
    specialists: r2((specialistsSum / count) * 100),
    elites: r2((elitesSum / count) * 100),
  };
}

function extractFundingEvents(
  ledger: GameState['lastTransferLedger'],
  cityIds: Set<string>
): DebugFundingEvent[] {
  const out: DebugFundingEvent[] = [];
  for (const t of ledger ?? []) {
    const isFunding = /^(open_core|open_hex|open_asset|open_police|expand|expand_police|staged_open|staged_expand|construction_wages|construction_material|construction_material_remote|police_upkeep|police_refund|police_takeover|invest|state_invest|co_invest(?:_rollback)?|loss_call|input_funding):/i.test(t.reason);
    if (!isFunding) continue;
    const belongs =
      [...cityIds].some((cid) => t.from.includes(cid) || t.to.includes(cid) || t.reason.includes(cid)) ||
      t.from.startsWith('state:');
    if (!belongs) continue;
    const source = t.from.startsWith('state:')
      ? 'treasury'
      : t.from.startsWith('investPool:')
        ? t.from.split(':').slice(0, 2).join(':')
        : t.from;
    out.push({
      reason: t.reason,
      source,
      amount: r2(t.amountCents / 100),
    });
  }
  return out;
}

function pushTurnEntry(log: DebugEconomyLog, entry: DebugTurnLogEntry): void {
  log.turnEntries.push(entry);
  if (log.turnEntries.length > MAX_DEBUG_TURN_ENTRIES) {
    const excess = log.turnEntries.length - MAX_DEBUG_TURN_ENTRIES;
    log.turnEntries.splice(0, excess);
    log.droppedTurns += excess;
  }
}

export function finalizeFactionTurnAudit(
  state: GameState,
  faction: number,
  before: WalletSnapshot,
  sink: TurnAuditSink,
  eco: EconomyBreakdown | null,
  ledgerSlice?: GameState['lastTransferLedger'],
  citySummaries?: CityTurnSummary[] | null
): void {
  if (!isDebugLogEnabled(state)) return;
  const log = ensureDebugLog(state);
  const after = captureFactionWallets(state, faction);
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  const player = state.players[faction];

  const activeLedger = ledgerSlice ?? state.lastTransferLedger ?? [];
  const walletKeys = factionLedgerWalletKeys(state, faction, activeLedger);
  const ledgerLines = buildLedgerFlowLines(activeLedger, walletKeys);
  const auditLines = ledgerLines.length > 0 ? ledgerLines : sink.flowLines;
  // Hydrate every checkpoint with its exact ledger slice so stage drift uses ranges,
  // not the whole turn's lines filtered only by stage name.
  for (const cp of sink.stageCheckpoints) {
    if (cp.ledgerStartIdx !== undefined && cp.ledgerEndIdx !== undefined) {
      cp.lines = buildLedgerFlowLines(
        activeLedger.slice(cp.ledgerStartIdx, cp.ledgerEndIdx),
        walletKeys
      );
    }
  }
  const treasuryAudit = buildWalletAudit(before.treasury, after.treasury, auditLines, 'treasury');
  const citizensAudit = buildWalletAudit(before.citizens, after.citizens, auditLines, 'citizens');
  const assetAudit = buildWalletAudit(before.assets ?? 0, after.assets ?? 0, auditLines, 'asset');
  const assetBufferAudit = buildWalletAudit(
    before.assetBuffers ?? 0,
    after.assetBuffers ?? 0,
    auditLines,
    'assetBuffer'
  );
  const poolBefore = before.totalInvestPools ?? before.privatePool;
  const poolAfter = after.totalInvestPools ?? after.privatePool;
  const workersPoolAudit = buildWalletAudit(
    before.investPoolWorkers ?? 0,
    after.investPoolWorkers ?? 0,
    auditLines,
    'investPool.workers'
  );
  const specialistsPoolAudit = buildWalletAudit(
    before.investPoolSpecialists ?? 0,
    after.investPoolSpecialists ?? 0,
    auditLines,
    'investPool.specialists'
  );
  const elitesPoolAudit = buildWalletAudit(
    before.investPoolElites ?? before.privatePool ?? 0,
    after.investPoolElites ?? after.privatePool ?? 0,
    auditLines,
    'investPool.elites'
  );
  const poolAudit = combineWalletAudits([workersPoolAudit, specialistsPoolAudit, elitesPoolAudit]);

  const external = computeExternalSummary(auditLines);
  const {
    externalIn,
    externalOut,
    ruinsIn,
    ruinsOut,
    villageIn,
    villageOut,
    externalWorldIn,
    externalWorldOut,
  } = external;
  const totalDeltaCents =
    (after.treasury - before.treasury) +
    (after.citizens - before.citizens) +
    (poolAfter - poolBefore) +
    ((after.assets ?? 0) - (before.assets ?? 0)) +
    ((after.assetBuffers ?? 0) - (before.assetBuffers ?? 0));
  const internalBalanceDrift = (totalDeltaCents - external.netCents) / 100;

  const totalOverflowBlocked = r1(sink.overflowEvents.reduce((s, e) => s + e.blocked, 0));
  const totalOverflowSold = r1(sink.overflowEvents.reduce((s, e) => s + e.sold, 0));
  const factionShipments = (state.cargoShipments ?? []).filter((s) => s.faction === faction);
  const stalledShipments = factionShipments.filter((s) => s.stalled).length;
  const congestedShipments = factionShipments.filter((s) => !s.stalled && (s.lastTurnProgress ?? 1) < 1).length;
  const unfulfilledOrders = ownedCities.reduce((sum, c) => sum + Object.values(c.logisticsStats?.unfulfilledOrders ?? {}).reduce((citySum, amount) => citySum + (amount ?? 0), 0), 0);
  const stalledProjects = state.tiles.reduce((sum, tile) => sum + [...tile.buildingProjects, ...(tile.roadProject ? [tile.roadProject] : [])].filter((p) => p.faction === faction && Boolean(p.stalledReason)).length, 0) + ownedCities.filter((c) => c.construction?.stalledReason).length;

  const summaryByCity = new Map((citySummaries ?? []).map((s) => [s.cityId, s]));
  const cities = ownedCities.map((c) => buildCitySummary(c, eco, summaryByCity.get(c.id) ?? null, state));
  const ownedCityIdSet = new Set(ownedCities.map((c) => c.id));
  const workforceAvailable = cities.reduce((s, c) => s + c.availableWorkers, 0);
  const publicWorkforceUsed = cities.reduce((s, c) => s + c.publicWorkers, 0);
  const privateWorkforceUsed = cities.reduce((s, c) => s + c.privateWorkers, 0);
  const unemployedTotal = cities.reduce((s, c) => s + c.unemployed, 0);
  const marketUnemployedTotal = cities.reduce(
    (s, c) => s + (c.marketUnemployed ?? Math.max(0, c.unemployed - (c.subsistenceCovered ?? 0))),
    0
  );
  const openJobsTotal = cities.reduce((s, c) => s + c.openJobs, 0);
  const stageDrifts = buildStageDrifts(sink, true, auditLines);

  const partialEntry: Omit<DebugTurnLogEntry, 'anomalies'> = {
    id: log.nextEntryId++,
    turn: state.turn,
    kind: 'faction',
    faction,
    subjectName: player?.name ?? `Фракция ${faction + 1}`,
    isAI: Boolean(player?.isAI),
    timestamp: new Date().toISOString(),
    wallets: {
      treasury: treasuryAudit,
      citizens: citizensAudit,
      privatePool: poolAudit,
      'investPool.workers': workersPoolAudit,
      'investPool.specialists': specialistsPoolAudit,
      'investPool.elites': elitesPoolAudit,
      asset: assetAudit,
      assetBuffer: assetBufferAudit,
    },
    flowLines: auditLines,
    stageDrifts,
    externalIn,
    externalOut,
    ruinsIn,
    ruinsOut,
    villageIn,
    villageOut,
    externalWorldIn,
    externalWorldOut,
    internalBalanceDrift,
    treasuryPayRatio: sink.monetary ? sink.monetary.treasuryPayRatio : null,
    collectScale: sink.monetary ? sink.monetary.minCollectScale : null,
    treasuryIncomeBreakdown: (() => {
      const b: TreasuryIncomeBreakdown = {
        incomeTax: 0,
        tradeTax: 0,
        dividends: 0,
        serviceFees: 0,
        other: 0,
        total: 0,
      };
      let incCents = 0;
      let trdCents = 0;
      let divCents = 0;
      let srvCents = 0;
      let othCents = 0;
      for (const ln of auditLines) {
        if (ln.to !== 'treasury' || ln.from === 'treasury') continue;
        const cents = Math.round(ln.amount * 100);
        if (cents <= 0) continue;
        const cat = classifyTreasuryIncomeReason(ln.label);
        if (cat === 'income_tax') incCents += cents;
        else if (cat === 'trade_tax') trdCents += cents;
        else if (cat === 'dividends') divCents += cents;
        else if (cat === 'service_fees') srvCents += cents;
        else othCents += cents;
      }
      b.incomeTax = r2(incCents / 100);
      b.tradeTax = r2(trdCents / 100);
      b.dividends = r2(divCents / 100);
      b.serviceFees = r2(srvCents / 100);
      b.other = r2(othCents / 100);
      b.total = r2((incCents + trdCents + divCents + srvCents + othCents) / 100);
      return b;
    })(),
    resources: buildResourceSnapshotsForCities(ownedCities, eco, sink.overflowEvents),
    marketPrices: buildMarketPriceSnapshots(ownedCities),
    fundingEvents: extractFundingEvents(activeLedger, ownedCityIdSet),
    ownershipSharesByClass: buildOwnershipSharesByClass(state, ownedCityIdSet),
    energyRatio: eco?.energyRatio ?? 1,
    pubEnergyRatio: eco?.pubEnergyRatio ?? 1,
    privEnergyRatio: eco?.privEnergyRatio ?? 1,
    lisUsed: eco?.lisUsed ?? 0,
    lisGenerated: eco?.lisGenerated ?? 0,
    bottleneckHexes: eco?.bottleneckHexes ?? 0,
    disconnectedBuildings: eco?.disconnectedBuildings ?? 0,
    stalledShipments,
    unfulfilledOrders: Number(unfulfilledOrders.toFixed(2)),
    stalledProjects,
    congestedShipments,
    totalOverflowBlocked,
    totalOverflowSold,
    populationTotal: eco?.populationTotal ?? cities.reduce((s, c) => s + c.pop, 0),
    housingCapTotal: eco?.housingCapTotal ?? cities.reduce((s, c) => s + c.housingCap, 0),
    avgQol: eco?.avgQol ?? 0,
    workforceAvailable,
    publicWorkforceUsed,
    privateWorkforceUsed,
    unemployedTotal,
    marketUnemployedTotal,
    openJobsTotal,
    cities,
  };

  const entry: DebugTurnLogEntry = {
    ...partialEntry,
    anomalies: detectAnomaliesForEntry(partialEntry, sink.monetary),
  };
  pushTurnEntry(log, entry);
}

export function finalizeNeutralCityTurnAudit(
  state: GameState,
  city: City,
  before: CityWalletSnapshot,
  afterEconomy: CityWalletSnapshot,
  sink: TurnAuditSink,
  eco: EconomyBreakdown | null,
  armyAudit: NeutralArmyAuditEvent | null,
  ledgerSlice?: GameState['lastTransferLedger'],
  citySummary?: CityTurnSummary | null
): void {
  if (!isDebugLogEnabled(state)) return;
  const log = ensureDebugLog(state);
  const after = captureCityWallets(city, state);

  const cityLines: MoneyFlowLine[] = [];
  const fallbackNeutralMon = citySummary
    ? buildMonetaryAuditSnapshotFromSummaries(
        [citySummary],
        ledgerSlice ?? state.lastTransferLedger ?? []
      )
    : null;
  const cityMon =
    sink.monetary?.byCity.get(city.id) ?? fallbackNeutralMon?.byCity.get(city.id);
  if (cityMon) {
    if (cityMon.privateWages > 0) {
      cityLines.push({
        label: 'Частные зарплаты',
        from: 'investPool.elites',
        to: 'citizens',
        amount: r1(cityMon.privateWages),
        stage: 'economy',
      });
    }
    if (cityMon.privateDividends > 0) {
      cityLines.push({
        label: 'Дивиденды частного сектора',
        from: 'investPool.elites',
        to: 'citizens',
        amount: r1(cityMon.privateDividends),
        stage: 'economy',
      });
    }
    if (cityMon.privateRetail > 0) {
      cityLines.push({
        label: 'Частная розница населению',
        from: 'citizens',
        to: 'investPool.elites',
        amount: r1(cityMon.privateRetail),
        stage: 'economy',
      });
    }
    if (cityMon.citizenSavings > 0) {
      cityLines.push({
        label: 'Сбережения граждан',
        from: 'citizens',
        to: 'investPool.elites',
        amount: r1(cityMon.citizenSavings),
        stage: 'economy',
      });
    }
    if (cityMon.ruinsPrivateCredits > 0) {
      cityLines.push({
        label: 'Добыча руин (частн.)',
        from: 'external',
        to: 'investPool.elites',
        amount: r1(cityMon.ruinsPrivateCredits),
        stage: 'economy',
      });
    }
    if (cityMon.villageTradeNetCredits > 0) {
      cityLines.push({
        label: 'Торговля с деревнями',
        from: 'external',
        to: 'investPool.elites',
        amount: r1(cityMon.villageTradeNetCredits),
        stage: 'economy',
      });
    }
  }

  // Include city-scoped economy, auto-order, overflow and private-AI flows.
  // Skip exact wallet-flow duplicates already represented by the monetary snapshot.
  for (const ln of sink.flowLines) {
    if (
      ln.stage === 'economy' ||
      ln.stage === 'auto_orders' ||
      ln.stage === 'overflow' ||
      ln.stage === 'private_ai'
    ) {
      if (ln.note?.includes(city.id) || ln.note?.includes(city.name)) {
        const duplicate = cityLines.some((existing) =>
          existing.stage === ln.stage &&
          existing.from === ln.from &&
          existing.to === ln.to &&
          existing.label === ln.label &&
          existing.note === ln.note &&
          Math.abs(existing.amount - ln.amount) < 0.005
        );
        if (!duplicate) cityLines.push(ln);
      }
    }
  }

  // Militia flows (explicitly shows untraced wage/recruit destruction!)
  if (armyAudit) {
    if (armyAudit.artisanalAmmoCredits > 0) {
      cityLines.push({
        label: 'Ополчение: кустарные патроны',
        from: 'investPool.elites',
        to: 'citizens',
        amount: r1(armyAudit.artisanalAmmoCredits),
        stage: 'militia',
      });
    }
    if (armyAudit.wagesPaid > 0) {
      cityLines.push({
        label: 'Ополчение: жалование',
        from: 'investPool.elites',
        to: 'citizens',
        amount: r1(armyAudit.wagesPaid),
        stage: 'militia',
      });
    }
    if (armyAudit.recruitCredits > 0) {
      cityLines.push({
        label: 'Ополчение: набор',
        from: 'investPool.elites',
        to: 'citizens',
        amount: r1(armyAudit.recruitCredits),
        stage: 'militia',
      });
    }
  }

  const activeLedger = ledgerSlice ?? state.lastTransferLedger ?? [];
  const ledgerCityLines = buildLedgerFlowLines(activeLedger, cityLedgerWalletKeys(state, city.id, activeLedger));
  const auditCityLines = ledgerCityLines.length > 0 ? ledgerCityLines : cityLines;
  const citizensAudit = buildWalletAudit(before.citizens, after.citizens, auditCityLines, 'citizens');
  const poolBefore = before.totalInvestPools ?? before.privatePool;
  const poolAfterEco = afterEconomy.totalInvestPools ?? afterEconomy.privatePool;
  const poolAfter = after.totalInvestPools ?? after.privatePool;
  const workersPoolAudit = buildWalletAudit(
    before.investPoolWorkers ?? 0,
    after.investPoolWorkers ?? 0,
    auditCityLines,
    'investPool.workers'
  );
  const specialistsPoolAudit = buildWalletAudit(
    before.investPoolSpecialists ?? 0,
    after.investPoolSpecialists ?? 0,
    auditCityLines,
    'investPool.specialists'
  );
  const elitesPoolAudit = buildWalletAudit(
    before.investPoolElites ?? before.privatePool ?? 0,
    after.investPoolElites ?? after.privatePool ?? 0,
    auditCityLines,
    'investPool.elites'
  );
  const poolAudit = combineWalletAudits([workersPoolAudit, specialistsPoolAudit, elitesPoolAudit]);
  const assetAudit = buildWalletAudit(before.assets ?? 0, after.assets ?? 0, auditCityLines, 'asset');
  const assetBufferAudit = buildWalletAudit(
    before.assetBuffers ?? 0,
    after.assetBuffers ?? 0,
    auditCityLines,
    'assetBuffer'
  );
  const external = computeExternalSummary(auditCityLines);
  const {
    externalIn,
    externalOut,
    ruinsIn,
    ruinsOut,
    villageIn,
    villageOut,
    externalWorldIn,
    externalWorldOut,
  } = external;
  const totalDeltaCents =
    (after.citizens - before.citizens) +
    (poolAfter - poolBefore) +
    ((after.assets ?? 0) - (before.assets ?? 0)) +
    ((after.assetBuffers ?? 0) - (before.assetBuffers ?? 0));
  const internalBalanceDrift = (totalDeltaCents - external.netCents) / 100;

  // Build two stage checkpoints: economy + militia
  const econLines = auditCityLines.filter((ln) => ln.stage !== 'militia');
  const militiaLines = auditCityLines.filter((ln) => ln.stage === 'militia');
  const ecCitFlow = sumLinesForWallet(econLines, 'citizens');
  const ecPoolFlow = sumLinesForWallets(econLines, [...INVEST_POOL_WALLET_IDS]);
  const ecAssetFlow = sumLinesForWallet(econLines, 'asset');
  const ecAssetBufferFlow = sumLinesForWallet(econLines, 'assetBuffer');
  const milCitFlow = sumLinesForWallet(militiaLines, 'citizens');
  const milPoolFlow = sumLinesForWallets(militiaLines, [...INVEST_POOL_WALLET_IDS]);
  const milAssetFlow = sumLinesForWallet(militiaLines, 'asset');
  const milAssetBufferFlow = sumLinesForWallet(militiaLines, 'assetBuffer');

  const ecCitDelta = (afterEconomy.citizens - before.citizens) / 100;
  const ecPoolDelta = (poolAfterEco - poolBefore) / 100;
  const milCitDelta = (after.citizens - afterEconomy.citizens) / 100;
  const milPoolDelta = (poolAfter - poolAfterEco) / 100;
  const beforeAssets = before.assets ?? 0;
  const afterEcoAssets = afterEconomy.assets ?? beforeAssets;
  const afterAssets = after.assets ?? afterEcoAssets;
  const beforeBuffers = before.assetBuffers ?? 0;
  const afterEcoBuffers = afterEconomy.assetBuffers ?? beforeBuffers;
  const afterBuffers = after.assetBuffers ?? afterEcoBuffers;
  const ecAssetDelta = (afterEcoAssets - beforeAssets) / 100;
  const ecAssetBufferDelta = (afterEcoBuffers - beforeBuffers) / 100;
  const milAssetDelta = (afterAssets - afterEcoAssets) / 100;
  const milAssetBufferDelta = (afterBuffers - afterEcoBuffers) / 100;
  const cents = (v: number): number => Math.round(v * 100) / 100;

  const ecCitLogged = cents(ecCitFlow.inflows - ecCitFlow.outflows);
  const ecPoolLogged = cents(ecPoolFlow.inflows - ecPoolFlow.outflows);
  const ecAssetLogged = cents(ecAssetFlow.inflows - ecAssetFlow.outflows);
  const ecAssetBufferLogged = cents(ecAssetBufferFlow.inflows - ecAssetBufferFlow.outflows);
  const milCitLogged = cents(milCitFlow.inflows - milCitFlow.outflows);
  const milPoolLogged = cents(milPoolFlow.inflows - milPoolFlow.outflows);
  const milAssetLogged = cents(milAssetFlow.inflows - milAssetFlow.outflows);
  const milAssetBufferLogged = cents(milAssetBufferFlow.inflows - milAssetBufferFlow.outflows);

  const stageDrifts: DebugStageDrift[] = [
    {
      stage: 'economy',
      label: 'Экономика города',
      treasuryDelta: null,
      citizensDelta: cents(ecCitDelta),
      poolDelta: cents(ecPoolDelta),
      assetDelta: cents(ecAssetDelta),
      assetBufferDelta: cents(ecAssetBufferDelta),
      treasuryLogged: null,
      citizensLogged: ecCitLogged,
      poolLogged: ecPoolLogged,
      assetLogged: ecAssetLogged,
      assetBufferLogged: ecAssetBufferLogged,
      treasuryDrift: null,
      citizensDrift: cents(ecCitDelta - ecCitLogged),
      poolDrift: cents(ecPoolDelta - ecPoolLogged),
      assetDrift: cents(ecAssetDelta - ecAssetLogged),
      assetBufferDrift: cents(ecAssetBufferDelta - ecAssetBufferLogged),
    },
    {
      stage: 'militia',
      label: 'Ополчение нейтрала',
      treasuryDelta: null,
      citizensDelta: cents(milCitDelta),
      poolDelta: cents(milPoolDelta),
      assetDelta: cents(milAssetDelta),
      assetBufferDelta: cents(milAssetBufferDelta),
      treasuryLogged: null,
      citizensLogged: milCitLogged,
      poolLogged: milPoolLogged,
      assetLogged: milAssetLogged,
      assetBufferLogged: milAssetBufferLogged,
      treasuryDrift: null,
      citizensDrift: cents(milCitDelta - milCitLogged),
      poolDrift: cents(milPoolDelta - milPoolLogged),
      assetDrift: cents(milAssetDelta - milAssetLogged),
      assetBufferDrift: cents(milAssetBufferDelta - milAssetBufferLogged),
    },
  ];

  const cityOverflows = sink.overflowEvents.filter((e) => e.cityId === city.id);
  const totalOverflowBlocked = r1(cityOverflows.reduce((s, e) => s + e.blocked, 0));
  const totalOverflowSold = r1(cityOverflows.reduce((s, e) => s + e.sold, 0));
  const summary = buildCitySummary(city, eco, citySummary, state);

  const cityMonetary: MonetaryAuditSnapshot | null = cityMon
    ? {
        treasuryPayRatio: 1,
        avgCollectScale: cityMon.collectScale,
        minCollectScale: cityMon.collectScale,
        incomeTax: 0,
        salesTax: 0,
        villageSalesTax: 0,
        stateRetail: 0,
        privateRetail: cityMon.privateRetail,
        b2pCredits: 0,
        autoB2pCredits: 0,
        energyBillCredits: 0,
        logisticsBillCredits: 0,
        publicWages: 0,
        privateWages: cityMon.privateWages,
        privateDividends: cityMon.privateDividends,
        privateRetained: cityMon.privateRetained,
        subsidies: 0,
        b2gCredits: 0,
        energyPayout: 0,
        logisticsPayout: 0,
        ruinsStateCredits: 0,
        ruinsPrivateCredits: cityMon.ruinsPrivateCredits,
        villageTradeNetCredits: cityMon.villageTradeNetCredits,
        emissionCredits: 0,
        citizenSavings: cityMon.citizenSavings,
        privatePoolClampLoss: cityMon.poolClampLoss,
        citizenClampLoss: cityMon.citizenClampLoss,
        treasuryClampLoss: 0,
        cityClamps:
          cityMon.poolClampLoss > 0 || cityMon.citizenClampLoss > 0
            ? [
                {
                  cityId: city.id,
                  cityName: city.name,
                  poolClampLoss: cityMon.poolClampLoss,
                  citizenClampLoss: cityMon.citizenClampLoss,
                  collectScale: cityMon.collectScale,
                },
              ]
            : [],
        byCity: new Map([[city.id, cityMon]]),
      }
    : null;

  const partialEntry: Omit<DebugTurnLogEntry, 'anomalies'> = {
    id: log.nextEntryId++,
    turn: state.turn,
    kind: 'neutral_city',
    faction: -1,
    cityId: city.id,
    cityName: city.name,
    subjectName: `Нейтрал: ${city.name}`,
    isAI: true,
    timestamp: new Date().toISOString(),
    wallets: {
      treasury: null,
      citizens: citizensAudit,
      privatePool: poolAudit,
      'investPool.workers': workersPoolAudit,
      'investPool.specialists': specialistsPoolAudit,
      'investPool.elites': elitesPoolAudit,
      asset: assetAudit,
      assetBuffer: assetBufferAudit,
    },
    flowLines: auditCityLines,
    stageDrifts,
    externalIn,
    externalOut,
    ruinsIn,
    ruinsOut,
    villageIn,
    villageOut,
    externalWorldIn,
    externalWorldOut,
    internalBalanceDrift,
    treasuryPayRatio: cityMonetary ? 1 : null,
    collectScale: cityMon ? cityMon.collectScale : null,
    resources: buildResourceSnapshotsForCities([city], eco, cityOverflows, city.id),
    marketPrices: buildMarketPriceSnapshots([city]),
    fundingEvents: extractFundingEvents(ledgerSlice ?? state.lastTransferLedger, new Set([city.id])),
    ownershipSharesByClass: buildOwnershipSharesByClass(state, new Set([city.id])),
    energyRatio: citySummary
      ? Number(citySummary.energyRatio.toFixed(2))
      : eco?.privEnergyRatio ?? 1,
    pubEnergyRatio: citySummary
      ? Number(citySummary.pubEnergyRatio.toFixed(2))
      : 1,
    privEnergyRatio: citySummary
      ? Number(citySummary.privEnergyRatio.toFixed(2))
      : eco?.privEnergyRatio ?? 1,
    lisUsed: citySummary ? r1(citySummary.lisUsed) : eco?.privLisUsed ?? 0,
    lisGenerated: citySummary ? r1(citySummary.lisGenerated) : eco?.privLisGenerated ?? 0,
    bottleneckHexes: eco?.bottleneckHexes ?? 0,
    disconnectedBuildings: eco?.disconnectedBuildings ?? 0,
    stalledShipments: 0,
    unfulfilledOrders: 0,
    stalledProjects: state.tiles.filter((tile) => tile.regionCityId === city.id).reduce((sum, tile) => sum + [...tile.buildingProjects, ...(tile.roadProject ? [tile.roadProject] : [])].filter((p) => p.faction === -1 && Boolean(p.stalledReason)).length, 0) + (city.construction?.stalledReason ? 1 : 0),
    congestedShipments: (state.cargoShipments ?? []).filter((s) => s.faction === -1 && s.targetCityId === city.id && !s.stalled && (s.lastTurnProgress ?? 1) < 1).length,
    totalOverflowBlocked,
    totalOverflowSold,
    populationTotal: city.pop,
    housingCapTotal: summary.housingCap,
    avgQol: city.qol,
    workforceAvailable: summary.availableWorkers,
    publicWorkforceUsed: 0,
    privateWorkforceUsed: summary.privateWorkers,
    unemployedTotal: summary.unemployed,
    marketUnemployedTotal: summary.marketUnemployed ?? 0,
    openJobsTotal: summary.openJobs,
    cities: [summary],
  };

  pushTurnEntry(log, {
    ...partialEntry,
    anomalies: detectAnomaliesForEntry(partialEntry, cityMonetary),
  });
}

/**
 * Logs a mid-turn action ONLY if at least one wallet (treasury, citizens, privatePool)
 * or at least one physical resource changed by more than 0.01.
 */
export function recordActionEventIfChanged(
  state: GameState,
  faction: number,
  actionType: string,
  summary: string,
  walletsBefore: WalletSnapshot,
  stocksBefore: Record<PhysicalResourceKey, number>,
  ownershipBefore?: WorldOwnershipSnapshot,
  ledgerStartIdx?: number
): void {
  if (!isDebugLogEnabled(state)) return;
  const walletsAfter = captureFactionWallets(state, faction);
  const stocksAfter = captureFactionPhysicalStocks(state, faction);

  const treasuryDelta = r1((walletsAfter.treasury - walletsBefore.treasury) / 100);
  const citizensDelta = r1((walletsAfter.citizens - walletsBefore.citizens) / 100);
  const poolsBefore = walletsBefore.totalInvestPools ?? walletsBefore.privatePool;
  const poolsAfter = walletsAfter.totalInvestPools ?? walletsAfter.privatePool;
  const poolDelta = r1((poolsAfter - poolsBefore) / 100);
  const assetsDelta = r1(((walletsAfter.assets ?? 0) - (walletsBefore.assets ?? 0)) / 100);
  const buffersDelta = r1(((walletsAfter.assetBuffers ?? 0) - (walletsBefore.assetBuffers ?? 0)) / 100);
  const totalDeltaCents =
    (walletsAfter.treasury - walletsBefore.treasury) +
    (walletsAfter.citizens - walletsBefore.citizens) +
    (poolsAfter - poolsBefore) +
    ((walletsAfter.assets ?? 0) - (walletsBefore.assets ?? 0)) +
    ((walletsAfter.assetBuffers ?? 0) - (walletsBefore.assetBuffers ?? 0));
  const totalDelta = r1(totalDeltaCents / 100);

  // Account for legal city ownership transfers (e.g. annexation/capture of neutral or enemy cities)
  let annexedTotalCents = 0;
  let annexedCitiesDelta: DebugActionEvent['annexedCitiesDelta'] | undefined;
  if (ownershipBefore) {
    const cityIds: string[] = [];
    const cityNames: string[] = [];
    let annCitCents = 0;
    let annPoolCents = 0;
    let annAssetsCents = 0;
    let annBuffersCents = 0;
    const annResDeltas: Partial<Record<PhysicalResourceKey, number>> = {};

    for (const c of state.cities) {
      const beforeCity = ownershipBefore.byCityId.get(c.id);
      if (!beforeCity) continue;
      let sign = 0;
      if (beforeCity.owner !== faction && c.owner === faction) sign = 1;
      else if (beforeCity.owner === faction && c.owner !== faction) sign = -1;
      if (sign === 0) continue;

      cityIds.push(c.id);
      cityNames.push(c.name);
      annCitCents += sign * beforeCity.citizens;
      annPoolCents += sign * (beforeCity.totalInvestPools ?? beforeCity.privatePool);
      annAssetsCents += sign * beforeCity.assets;
      annBuffersCents += sign * beforeCity.assetBuffers;
      for (const key of PHYSICAL_RESOURCE_KEYS) {
        const val = sign * (beforeCity.stocks[key] ?? 0);
        if (Math.abs(val) > 0.01) {
          annResDeltas[key] = r2((annResDeltas[key] ?? 0) + val);
        }
      }
    }

    if (cityIds.length > 0) {
      annexedTotalCents = annCitCents + annPoolCents + annAssetsCents + annBuffersCents;
      annexedCitiesDelta = {
        cityIds,
        cityNames,
        citizensDelta: r1(annCitCents / 100),
        poolDelta: r1(annPoolCents / 100),
        assetsDelta: r1(annAssetsCents / 100),
        buffersDelta: r1(annBuffersCents / 100),
        totalDelta: r1(annexedTotalCents / 100),
        resourceDeltas: annResDeltas,
      };
    }
  }

  const resourceDeltas: Partial<Record<PhysicalResourceKey, number>> = {};
  let hasResourceChange = false;
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const d = r2(stocksAfter[key] - stocksBefore[key]);
    if (Math.abs(d) > 0.01) {
      resourceDeltas[key] = d;
      hasResourceChange = true;
    }
  }

  const hasMoneyChange =
    Math.abs(treasuryDelta) > 0.01 ||
    Math.abs(citizensDelta) > 0.01 ||
    Math.abs(poolDelta) > 0.01 ||
    Math.abs(assetsDelta) > 0.01 ||
    Math.abs(buffersDelta) > 0.01;

  if (!hasMoneyChange && !hasResourceChange && !annexedCitiesDelta) return;

  const log = ensureDebugLog(state);
  const player = state.players[faction];
  let ledgerExternalNetCents = 0;
  if (ledgerStartIdx !== undefined) {
    const ledgerSlice = (state.lastTransferLedger ?? []).slice(ledgerStartIdx);
    const keys = factionLedgerWalletKeys(state, faction, ledgerSlice);
    const actionLines = buildLedgerFlowLines(ledgerSlice, keys);
    ledgerExternalNetCents = computeExternalSummary(actionLines).netCents;
  }
  const untracedDelta = r1((totalDeltaCents - annexedTotalCents - ledgerExternalNetCents) / 100);
  const hasLeak = hasMoneyChange && Math.abs(untracedDelta) > 0.25;
  const event: DebugActionEvent = {
    id: log.nextEventId++,
    turn: state.turn,
    faction,
    factionName: player?.name ?? `Фракция ${faction + 1}`,
    actionType,
    summary,
    timestamp: new Date().toISOString(),
    treasuryDelta,
    citizensDelta,
    poolDelta,
    totalDelta,
    resourceDeltas,
    ...(annexedCitiesDelta ? { annexedCitiesDelta } : {}),
    untracedDelta,
    hasLeak,
  };

  log.actionEvents.push(event);
  if (log.actionEvents.length > MAX_DEBUG_ACTION_EVENTS) {
    const excess = log.actionEvents.length - MAX_DEBUG_ACTION_EVENTS;
    log.actionEvents.splice(0, excess);
    log.droppedEvents += excess;
  }
}

export function buildDebugLogJson(state: GameState): string {
  const log = state.debugLog ?? createEmptyDebugLog();
  return JSON.stringify(
    {
      ...log,
      planetName: state.planetName,
      seed: state.config.seed,
      turn: state.turn,
      exportedAt: new Date().toISOString(),
      aiDecisionJournal: state.aiDecisionJournal ?? [],
      // Authoritative PropertyAsset diagnostics (integer cents; legacy float wallets are retained only for compatibility).
      moneyAudit: {
        lastMoneyDriftCents: state.lastMoneyDriftCents ?? 0,
        lastTransferLedger: state.lastTransferLedger ?? [],
      },
      assets: (state.assets ?? []).map((asset) => ({
        ...asset,
        cashCents: asset.cashCents,
        investmentBufferCents: asset.investmentBufferCents,
        ...(asset.investmentBufferByOwnerCents
          ? { investmentBufferByOwnerCents: { ...asset.investmentBufferByOwnerCents } }
          : {}),
        ...(asset.legacyBufferAlreadyInEquityCents
          ? { legacyBufferAlreadyInEquityCents: { ...asset.legacyBufferAlreadyInEquityCents } }
          : {}),
        equityCents: { ...asset.equityCents },
      })),
      neutrals: state.cities.filter((city) => city.owner === -1).map((city) => ({
        id: city.id,
        name: city.name,
        pop: city.pop,
        assets: (state.assets ?? []).filter((asset) => asset.cityId === city.id),
      })),
    },
    null,
    2
  );
}

function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (/[",\n\r;]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildDebugLogCsv(state: GameState): string {
  const log = state.debugLog ?? createEmptyDebugLog();
  const headers = [
    'ID',
    'Ход',
    'Тип',
    'Субъект',
    'Казна до',
    'Казна приход',
    'Казна расход',
    'Казна после',
    'Казна невязка',
    'Граждане до',
    'Граждане приход',
    'Граждане расход',
    'Граждане после',
    'Граждане невязка',
    'Пул до',
    'Пул приход',
    'Пул расход',
    'Пул после',
    'Пул невязка',
    'Касса активов невязка',
    'Инвестрезерв невязка',
    'Внешн. влив',
    'Внешн. сток',
    'Руины приход',
    'Руины расход',
    'Деревни приход',
    'Деревни расход',
    'Сверка переводов',
    'КПД бюджета',
    'Оплата частн.',
    'КПД энергии',
    'Переполн. блок',
    'Переполн. прод.',
    'Узких мест',
    'Без сети',
    'Население',
    'Безработные (рынок)',
    'Натур. сектор',
    'Вакансии',
    'Гос. з/п выпл.',
    'Частн. з/п выпл.',
    'Доплата гос. з/п',
    'Экономия гос. з/п',
    'Переток по з/п',
    'Аномалии',
    'Критич.',
  ];
  const rows = log.turnEntries.map((e) => {
    const critCount = e.anomalies.filter((a) => a.severity === 'critical').length;
    const sumPubWages = r2(e.cities.reduce((s, c) => s + (c.publicWagesPaid ?? 0), 0));
    const sumPrivWages = r2(e.cities.reduce((s, c) => s + (c.privateWagesPaid ?? 0), 0));
    const sumTopup = r2(e.cities.reduce((s, c) => s + (c.stateWageTopup ?? 0), 0));
    const sumSavings = r2(e.cities.reduce((s, c) => s + (c.stateWageSavings ?? 0), 0));
    const sumSwitched = e.cities.reduce((s, c) => s + (c.wageSwitchedWorkers ?? 0), 0);
    const marketUnemployedTotal = e.cities.reduce(
      (s, c) => s + (c.marketUnemployed ?? Math.max(0, c.unemployed - (c.subsistenceCovered ?? 0))),
      0
    );
    const subsistenceCoveredTotal = e.cities.reduce((s, c) => s + (c.subsistenceCovered ?? 0), 0);
    return [
      e.id,
      e.turn,
      e.kind === 'neutral_city' ? 'Нейтральный город' : e.isAI ? 'ИИ' : 'Игрок',
      e.subjectName,
      e.wallets.treasury?.before ?? '',
      e.wallets.treasury?.inflows ?? '',
      e.wallets.treasury?.outflows ?? '',
      e.wallets.treasury?.after ?? '',
      e.wallets.treasury?.drift ?? '',
      e.wallets.citizens.before,
      e.wallets.citizens.inflows,
      e.wallets.citizens.outflows,
      e.wallets.citizens.after,
      e.wallets.citizens.drift,
      e.wallets.privatePool.before,
      e.wallets.privatePool.inflows,
      e.wallets.privatePool.outflows,
      e.wallets.privatePool.after,
      e.wallets.privatePool.drift,
      e.wallets.asset?.drift ?? '',
      e.wallets.assetBuffer?.drift ?? '',
      e.externalIn,
      e.externalOut,
      e.ruinsIn ?? 0,
      e.ruinsOut ?? 0,
      e.villageIn ?? 0,
      e.villageOut ?? 0,
      e.internalBalanceDrift,
      e.treasuryPayRatio ?? '',
      e.collectScale ?? '',
      e.energyRatio,
      e.totalOverflowBlocked,
      e.totalOverflowSold,
      e.bottleneckHexes,
      e.disconnectedBuildings,
      e.populationTotal,
      marketUnemployedTotal,
      subsistenceCoveredTotal,
      e.openJobsTotal,
      sumPubWages,
      sumPrivWages,
      sumTopup,
      sumSavings,
      sumSwitched,
      e.anomalies.length,
      critCount,
    ]
      .map(csvCell)
      .join(';');
  });
  const assetHeaders = [
    'ASSET', 'Ход', 'Актив', 'Город', 'Сектор', 'Ресурс', 'Ед.', 'Пауза', 'Загрузка гос%', 'Источник',
    'Cash cents', 'Investment buffer cents', 'State equity cents', 'Workers equity cents', 'Specialists equity cents', 'Elites equity cents',
    'Output', 'Input ratio', 'LIS efficiency',
    'Revenue cents', 'Wages cents', 'Public wages cents', 'Private wages cents', 'Public workers', 'Private workers',
    'Upkeep cents', 'Tax cents', 'Dividend cents', 'Payback turns', 'Loss downsize',
  ];
  const ledgerHeaders = ['TRANSFER', 'Ход', 'Откуда', 'Куда', 'Сумма cents', 'Этап', 'Причина'];
  const csvWidth = Math.max(headers.length, assetHeaders.length);
  const padCsvRow = (cells: Array<string | number | null | undefined>) =>
    [...cells, ...Array(Math.max(0, csvWidth - cells.length)).fill('')].map(csvCell).join(';');
  const assetRows = (state.assets ?? []).map((a) => padCsvRow([
    'ASSET', state.turn, a.id, a.cityId, a.sector, a.resource ?? '', a.units, a.paused ? 1 : 0, a.stateLoadPct ?? 100, a.lastFundingSource ?? '',
    a.cashCents, a.investmentBufferCents, a.equityCents.state, a.equityCents.workers, a.equityCents.specialists, a.equityCents.elites,
    a.lastOutput ?? '', a.lastInputRatio ?? '', a.lastLisEff ?? '',
    a.lastRevenueCents ?? '', a.lastWagesCents ?? '', a.lastPublicWagesCents ?? '', a.lastPrivateWagesCents ?? '',
    a.lastPublicWorkersAllocated ?? '', a.lastPrivateWorkersAllocated ?? '',
    a.lastUpkeepCents ?? '', a.lastTaxCents ?? '', a.lastDividendCents ?? '', a.lastPaybackTurns ?? '', a.lastLossDownsize ? 1 : 0,
  ]));
  const ledgerRows = (state.lastTransferLedger ?? []).map((t) =>
    padCsvRow(['TRANSFER', t.turn, t.from, t.to, t.amountCents, t.stage ?? '', t.reason])
  );
  const driftRow = padCsvRow(['DRIFT', state.turn, state.lastMoneyDriftCents ?? 0]);
  return '\uFEFF' + [
    headers.map(csvCell).join(';'), ...rows, padCsvRow([]),
    padCsvRow(assetHeaders), ...assetRows, padCsvRow([]),
    padCsvRow(ledgerHeaders), ...ledgerRows, driftRow,
  ].join('\r\n');
}
