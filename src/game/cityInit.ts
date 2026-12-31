import {
  DEFAULT_SPECIALIST_WAGE_CENTS_PER_1K_SPECIALISTS,
  DEFAULT_WAGE_CENTS_PER_1K_WORKERS,
  PHYSICAL_RESOURCE_KEYS,
  SERVICE_KEYS,
  WORKFORCE_PARTICIPATION,
  getBaseMarketPriceCents,
  getBaseServicePriceCents,
} from './constants';
import { fromCents, makeEmptyClassState } from './money';
import type {
  City,
  CityBootstrapSupport,
  CityClasses,
  GameState,
} from './types';
import { makeEmptyWarehouse, splitStockUnits, toStockUnits } from './warehouse';

export interface CityInitClassCounts {
  workers: number;
  specialists: number;
  elites: number;
}

export interface CreateCityRecordParams {
  id: string;
  name: string;
  x: number;
  y: number;
  owner: number;
  isCapital: boolean;
  pop?: number;
  classes?: CityInitClassCounts;
  /** When provided, legacy starter economy defaults and RNG consumption are preserved. */
  rng?: () => number;
  bootstrap?: CityBootstrapSupport;
}

function initCityMarketPricesCents(city: City): void {
  if (!city.marketPricesCents) city.marketPricesCents = {};
  if (!city.marketPrices) city.marketPrices = {};
  if (!city.marketPriceHistory) city.marketPriceHistory = {};
  if (!city.servicePricesCents) city.servicePricesCents = {};
  if (!city.servicePrices) city.servicePrices = {};
  if (!city.servicePriceHistory) city.servicePriceHistory = {};
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const base = getBaseMarketPriceCents(key);
    const valid =
      city.marketPricesCents[key] && city.marketPricesCents[key]! > 0
        ? Math.trunc(city.marketPricesCents[key]!)
        : base;
    city.marketPricesCents[key] = valid;
    city.marketPrices![key] = fromCents(valid);
    if (!Array.isArray(city.marketPriceHistory[key]) || city.marketPriceHistory[key]!.length === 0) {
      city.marketPriceHistory[key] = [fromCents(valid)];
    }
  }
  for (const key of SERVICE_KEYS) {
    const base = getBaseServicePriceCents(key);
    const valid =
      city.servicePricesCents[key] && city.servicePricesCents[key]! > 0
        ? Math.trunc(city.servicePricesCents[key]!)
        : base;
    city.servicePricesCents[key] = valid;
    city.servicePrices[key] = fromCents(valid);
    if (!Array.isArray(city.servicePriceHistory[key]) || city.servicePriceHistory[key]!.length === 0) {
      city.servicePriceHistory[key] = [fromCents(valid)];
    }
  }
}

/**
 * Shared city record constructor used by both initial planet generation and FOUND_CITY.
 * Initial generation passes `rng` to preserve the exact seeded RNG sequence; new cities
 * are constructed without starter money creation (zero balances + migrated wallets).
 */
export function createCityRecord(params: CreateCityRecordParams): City {
  const {
    id,
    name,
    x,
    y,
    owner,
    isCapital,
    classes: classCounts,
    rng,
  } = params;
  const pop =
    params.pop ??
    (classCounts
      ? Math.max(0, Math.round(classCounts.workers + classCounts.specialists + classCounts.elites))
      : 0);

  const housing = 0;
  const hospital = 0;
  const security_hq = 0;
  const entertainment_hub = 0;
  const warehouse = 0;
  const city_logistics = 0;
  const cityBuildings = {
    housing,
    hospital,
    security_hq,
    entertainment_hub,
    city_logistics,
    warehouse,
    hitech_fab: 0,
    consumer_goods_factory: 0,
  };
  const neutralJobs = 0;
  const availableWorkers = Math.round(pop * WORKFORCE_PARTICIPATION);
  const publicJobs = isCapital ? 1000 : 0;
  const privateJobs = isCapital ? 500 : neutralJobs;

  let startingCitizenCredits = 0;
  let startingRegionalPool = 0;
  const warehouseMap = makeEmptyWarehouse();

  if (rng) {
    // Preserve exact legacy RNG call order: stock scale roll, then optional neutral rolls.
    const neutralStockScale = (pop / 15000) * (0.85 + rng() * 0.3);
    startingCitizenCredits = isCapital
      ? Math.max(1, Math.round(650 * (pop / 15000)))
      : owner === -1
        ? Math.round((pop / 1000) * (28 + rng() * 20))
        : 280;
    startingRegionalPool = isCapital
      ? 200
      : owner === -1
        ? Math.max(380, Math.round((pop / 1000) * (42 + rng() * 22)))
        : 80;
    if (owner === -1) {
      const neutralStock: Partial<Record<string, number>> = {
        iron: 0,
        water: 50 * neutralStockScale,
        coal: 0,
        oil: 0,
        rare: 0,
        uranium: 0,
        food: 65 * neutralStockScale,
        fuel: 10 * neutralStockScale,
        steel: Math.max(115, 105 * neutralStockScale),
        goods: Math.max(10, 15 * neutralStockScale),
        ammo: 0,
        hitech: 0,
      };
      for (const [res, qty] of Object.entries(neutralStock)) {
        if (!qty || qty <= 0) continue;
        const split = splitStockUnits(toStockUnits(qty), { workers: 75, specialists: 20, elites: 5 }, [
          'workers',
          'specialists',
          'elites',
        ]);
        warehouseMap[res as keyof typeof warehouseMap].workers = split.workers;
        warehouseMap[res as keyof typeof warehouseMap].specialists = split.specialists;
        warehouseMap[res as keyof typeof warehouseMap].elites = split.elites;
      }
    }
  }

  let classes: CityClasses | undefined;
  if (classCounts) {
    classes = {
      workers: makeEmptyClassState('workers', classCounts.workers),
      specialists: makeEmptyClassState('specialists', classCounts.specialists),
      elites: makeEmptyClassState('elites', classCounts.elites),
    };
  }

  const city: City = {
    id,
    name,
    x,
    y,
    owner,
    isCapital,
    pop,
    qol: isCapital ? 18 : 15,
    civTier: 0,
    health: isCapital ? 13 : 10,
    safety: isCapital ? 11 : 6,
    entertainment: isCapital ? 9 : 6,
    qolBreakdown: {
      foodScore: 7,
      waterScore: 6,
      housingScore: isCapital ? 7 : 5,
      supplyScore: 6,
      healthScore: 3,
      safetyScore: isCapital ? 3 : 1,
      entertainmentScore: isCapital ? 2 : 1,
      squalorPenalty: 16,
    },
    demographics: {
      births: 0,
      deaths: 0,
      overcrowdingDeaths: 0,
      starvationDeaths: 0,
      waterShortageDeaths: 0,
      heatingFuelDeaths: 0,
      affordabilityDeaths: 0,
      foodPhysicalDeficit: 0,
      foodAffordabilityDeficit: 0,
      migrationIn: 0,
      netChange: 0,
    },
    workerWageCents: DEFAULT_WAGE_CENTS_PER_1K_WORKERS,
    specialistWageCents: DEFAULT_SPECIALIST_WAGE_CENTS_PER_1K_SPECIALISTS,
    policy: {
      incomeTaxRate: 0,
      salesTaxRate: 0,
      subsidyPerTurn: 0,
      publicWorkerWageMarket: true,
      publicSpecialistWageMarket: true,
      publicWorkerWageCents: DEFAULT_WAGE_CENTS_PER_1K_WORKERS,
      publicSpecialistWageCents: DEFAULT_SPECIALIST_WAGE_CENTS_PER_1K_SPECIALISTS,
      stateEssentialSupplyEnabled: false,
      stateEssentialSupplySharePct: 0,
    },
    privateEco: {
      citizenCredits: startingCitizenCredits,
      regionalPool: startingRegionalPool,
      citizenCreditsCents: startingCitizenCredits * 100,
      regionalPoolCents: startingRegionalPool * 100,
      lastWagesPaidPublic: 0,
      lastWagesPaidPrivate: 0,
      lastIncomeTax: 0,
      lastSalesTax: 0,
      lastPrivateRevenue: 0,
      lastPrivateSavings: 0,
      publicWorkers: Math.min(availableWorkers, publicJobs),
      privateWorkers: Math.min(Math.max(0, availableWorkers - publicJobs), privateJobs),
      publicJobsNeeded: publicJobs,
      privateJobsNeeded: privateJobs,
      availableWorkers,
      unemployed: Math.max(0, availableWorkers - publicJobs - privateJobs),
      openJobs: 0,
      privateBuildingsCount: isCapital ? 1 : 0,
      privateConfidence: 65,
      lastPrivateProjectNote: null,
    },
    builtUnitTurn: 0,
    builtBuildingTurn: 0,
    buildings: cityBuildings,
    warehouse: warehouseMap,
    overflowMode: 'block',
    autoOrderConfig: { enabled: true, criticalTurns: 3, normalTurns: 2 },
    avgConsumption: {},
    pausedBuildings: {},
    construction: null,
    ...(classes ? { classes } : {}),
    ...(params.bootstrap ? { bootstrapSupport: params.bootstrap } : {}),
  };
  initCityMarketPricesCents(city);
  return city;
}

export function computeNextCityIdCounter(cities: readonly City[]): number {
  let max = 0;
  for (const c of cities) {
    const m = /^(?:city|cap|neu)-(\d+)$/.exec(c.id);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n >= max) max = n + 1;
    }
  }
  return Math.max(1, max);
}

export function peekNextCityId(state: Pick<GameState, 'cities' | 'nextCityId'>): string {
  let n = Math.max(1, Math.floor(state.nextCityId ?? computeNextCityIdCounter(state.cities)));
  const used = new Set(state.cities.map((c) => c.id));
  while (used.has(`city-${n}`)) n++;
  return `city-${n}`;
}

export function allocateNextCityId(state: GameState): string {
  let n = Math.max(1, Math.floor(state.nextCityId ?? computeNextCityIdCounter(state.cities)));
  const used = new Set(state.cities.map((c) => c.id));
  while (used.has(`city-${n}`)) n++;
  state.nextCityId = n + 1;
  return `city-${n}`;
}

export function normalizeCityIdCounter(state: GameState): void {
  if (!Number.isInteger(state.nextCityId) || (state.nextCityId ?? 0) < 1) {
    const used = new Set(state.cities.map((c) => c.id));
    let n = 1;
    while (used.has(`city-${n}`)) n++;
    state.nextCityId = Math.max(n, computeNextCityIdCounter(state.cities));
  } else {
    const used = new Set(state.cities.map((c) => c.id));
    let n = state.nextCityId!;
    while (used.has(`city-${n}`)) n++;
    state.nextCityId = n;
  }
}

export function normalizeNextFoundCityProjectId(state: GameState): void {
  let max = 0;
  for (const p of state.foundCityProjects ?? []) {
    const m = /^fp-(\d+)$/.exec(p.id);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n >= max) max = n + 1;
    }
  }
  const cur = Number.isInteger(state.nextFoundCityProjectId)
    ? Math.max(1, state.nextFoundCityProjectId!)
    : 1;
  state.nextFoundCityProjectId = Math.max(cur, max, 1);
}

export type { CityBootstrapSupport };
