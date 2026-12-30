import type {
  AssetPriority,
  AssetSector,
  AutoTradeRule,
  BanditGang,
  BuildMaterial,
  City,
  CityBuildingType,
  CivTier,
  DerivedResourceType,
  FactionStockpile,
  HexBuilding,
  HexBuildingLevel,
  HexBuildingType,
  HexUpgradeLevel,
  GameState,
  PhysicalDerivedResourceType,
  PhysicalResourceKey,
  RawResourceType,
  ResourceCost,
  RoadTier,
  ServiceKey,
  StateAutoInvestConfig,
  TerrainType,
  TradableResourceKey,
  UnitType,
} from './types';

export const STATE_VERSION = 100;

/** Starting state warehouse sale rules for a human player. */
export const DEFAULT_PLAYER_STEEL_SALE_PCT = 25;
export const DEFAULT_PLAYER_GOODS_SALE_PCT = 100;
/** Starting treasury share allocated by the human player's state investment autopilot. */
export const DEFAULT_AUTO_INVEST_SHARE_PCT = 25;

export function createDefaultAutoTradeRules(
  isAI = false
): Partial<Record<TradableResourceKey, AutoTradeRule>> {
  if (isAI) return {};
  return {
    steel: { sellBalancePct: DEFAULT_PLAYER_STEEL_SALE_PCT, sellAboveStock: null },
    goods: { sellBalancePct: DEFAULT_PLAYER_GOODS_SALE_PCT, sellAboveStock: null },
  };
}

export function createDefaultStateAutoInvestConfig(isAI = false): StateAutoInvestConfig {
  return { enabled: !isAI, treasurySharePct: DEFAULT_AUTO_INVEST_SHARE_PCT };
}

export const RESEARCH_ENABLED = false; // включишь, когда появятся исследования

export const DEEP_EXTRACTOR_RESOURCES: RawResourceType[] = [
  'iron',
  'water',
  'coal',
  'oil',
  'rare',
  'uranium',
];

export const DEEP_EXTRACTOR_YIELD: Partial<Record<RawResourceType, number>> = {
  iron: 1,
  water: 1.5,
  coal: 1,
  oil: 0.8,
  rare: 0.35,
  uranium: 0.25,
};

export const HEX_LEVEL_OUTPUT_MULT: Record<HexBuildingLevel, number> = {
  1: 1,
  2: 2,
  3: 4,
  4: 6,
  5: 8,
  6: 10,
  7: 15,
};
export const SOLAR_PANEL_ENERGY = 9;
export const BASE_CITY_HOUSING_CAP = 3000;
/** Ruin units required per 1 head of dynamic city housing capacity: floor(ruins / 2). */
export const CITY_HOUSING_RUINS_DIVISOR = 2;
export const POLICE_CAPACITY_PER_UNIT = 700;
export const OUTPOST_SECURITY_CAPACITY_PER_UNIT = 200;
export const ARMY_SECURITY_CAPACITY_PER_UNIT = 2000;
export const SECURITY_TARGET_BY_CIV_TIER: Record<
  CivTier,
  { workers: number; specialists: number; elites: number }
> = {
  0: { workers: 0.55, specialists: 0.7, elites: 0.85 },
  1: { workers: 0.55, specialists: 0.7, elites: 0.85 },
  2: { workers: 0.65, specialists: 0.8, elites: 0.95 },
  3: { workers: 0.75, specialists: 0.9, elites: 1.0 },
};
export const ARTISANAL_AMMO_STEP = 10;
export const ARTISANAL_AMMO_STEEL_PER_UNIT = 2; // В 3 раза менее эффективно, чем Оружейный завод (8 стали -> 12 боепр = 0.67 стали/боепр)
export const ARTISANAL_AMMO_CREDITS_PER_10 = 5;
export const HEX_UPGRADE_COST_DISCOUNT = 0.8;
export const HEX_UPGRADE_COST_MULT: Record<HexUpgradeLevel, number> = {
  2: 0.8,
  3: 1.6,
  4: 1.6,
  5: 1.6,
  6: 1.6,
  7: 4,
};
export const HEX_UPGRADE_TURNS: Record<HexUpgradeLevel, number> = {
  2: 3,
  3: 4,
  4: 5,
  5: 6,
  6: 7,
  7: 8,
};
export const CUMULATIVE_HEX_LEVEL_MULT: Record<HexBuildingLevel, number> = {
  1: 1,
  2: 1 + HEX_UPGRADE_COST_MULT[2],
  3: 1 + HEX_UPGRADE_COST_MULT[2] + HEX_UPGRADE_COST_MULT[3],
  4: 1 + HEX_UPGRADE_COST_MULT[2] + HEX_UPGRADE_COST_MULT[3] + HEX_UPGRADE_COST_MULT[4],
  5:
    1 +
    HEX_UPGRADE_COST_MULT[2] +
    HEX_UPGRADE_COST_MULT[3] +
    HEX_UPGRADE_COST_MULT[4] +
    HEX_UPGRADE_COST_MULT[5],
  6:
    1 +
    HEX_UPGRADE_COST_MULT[2] +
    HEX_UPGRADE_COST_MULT[3] +
    HEX_UPGRADE_COST_MULT[4] +
    HEX_UPGRADE_COST_MULT[5] +
    HEX_UPGRADE_COST_MULT[6],
  7:
    1 +
    HEX_UPGRADE_COST_MULT[2] +
    HEX_UPGRADE_COST_MULT[3] +
    HEX_UPGRADE_COST_MULT[4] +
    HEX_UPGRADE_COST_MULT[5] +
    HEX_UPGRADE_COST_MULT[6] +
    HEX_UPGRADE_COST_MULT[7],
};

export const CITY_INFRA_BUILDINGS: CityBuildingType[] = [
  'housing',
  'hospital',
  'security_hq',
  'entertainment_hub',
  'city_logistics',
  'warehouse',
];

export const CITY_ECON_CITY_BUILDINGS: CityBuildingType[] = [];

export const CITY_ECON_HEX_BUILDINGS: HexBuildingType[] = [
  'farm',
  'wind_catcher',
  'truck_station',
  'depot',
  'wood_power',
  'charcoal_kiln',
  'coal_power',
  'nuclear_plant',
  'solar_panel',
  'steel_mill',
  'refinery',
  'biofuel_plant',
  'ammo_plant',
  'deep_extractor',
];

export const WORKERS_PER_CITY_BUILDING = 1250;
export const WORKFORCE_PARTICIPATION = 0.72;
export const BASE_PRIVATE_WAGE = 30; // Credits per 1,000 private workers per turn
export const PUBLIC_WAGE_STEPS = [0, 5, 10, 15, 20, 25, 30, 40, 50] as const;
export const INCOME_TAX_STEPS = [0, 5, 10, 15, 20] as const;
export const SALES_TAX_STEPS = [0, 5, 10, 15, 20, 25] as const;
export const TAX_STEP_SMALL = 1;
export const TAX_STEP_LARGE = 5;
export const INCOME_TAX_MAX = 20;
export const SALES_TAX_MAX = 25;
export const SUBSIDY_PER_TURN_STEPS = [0, 50, 100, 200, 350] as const;
export const MIN_CITY_POP_RECRUIT = 2500;

export const CIV_TIER_META: Record<
  CivTier,
  {
    name: string;
    short: string;
    description: string;
    heatPer1k: number;
    fuelPer1k: number;
    qolCap: number;
  }
> = {
  0: {
    name: 'Трущобы на руинах',
    short: 'Тир 0 · Трущобы',
    description: 'Жители греются дровами и хламом. Автотранспорта и спроса на топливо нет.',
    heatPer1k: 0.56,
    fuelPer1k: 0,
    qolCap: 46,
  },
  1: {
    name: 'Укреплённый посёлок',
    short: 'Тир 1 · Посёлок',
    description: 'Базовое тепло и службы: нужен устойчивый обогрев углём или дровами.',
    heatPer1k: 0.96,
    fuelPer1k: 0,
    qolCap: 66,
  },
  2: {
    name: 'Индустриальный город',
    short: 'Тир 2 · Индустрия',
    description: 'Высокий расход угля/дров на отопление и гражданский спрос на топливо для машин.',
    heatPer1k: 1.36,
    fuelPer1k: 0.36,
    qolCap: 84,
  },
  3: {
    name: 'Технополис',
    short: 'Тир 3 · Технополис',
    description: 'Современный уклад: полное обеспечение теплом, топливом и развитой соцсферой.',
    heatPer1k: 1.76,
    fuelPer1k: 0.68,
    qolCap: 100,
  },
};

export const MAP_SIZES: readonly [number, number][] = [
  [18, 12],
  [22, 15],
  [30, 20],
];

export const MAP_SIZE_LABELS = ['Малая (18×12)', 'Средняя (22×15)', 'Большая (30×20)'];
export const WATER_LABELS = ['Сухая', 'Умеренная', 'Океаны'];
export const CLIMATE_LABELS = ['Засушливый', 'Умеренный', 'Влажный'];
export const RUGGED_LABELS = ['Мало', 'Средне', 'Много'];

export const NEUTRAL_MILITIA_OWNER = -100;
export const NEUTRAL_MILITIA_COLOR = '#64748B';
export const NEUTRAL_MILITIA_FILL_COLOR = '#1E293B';
export const NEUTRAL_MILITIA_NAME = 'Городская милиция';

export const RAIDER_FACTION = -1;
export const RAIDER_COLOR = '#F43F5E';
export const RAIDER_FILL_COLOR = '#3B0A18';
export const RAIDER_FACTION_NAME = 'Бандиты и мародёры';

export const BANDIT_GANG_PRESETS: readonly {
  name: string;
  color: string;
  fillColor: string;
}[] = [
  { name: 'Шайка «Ржавые Когти»', color: '#F43F5E', fillColor: '#3B0A18' },
  { name: 'Банда «Пепельные Псы»', color: '#F97316', fillColor: '#431407' },
  { name: 'Вольница «Чёрные Шакалы»', color: '#A855F7', fillColor: '#2E1065' },
  { name: 'Мародёры «Степные Коршуны»', color: '#14B8A6', fillColor: '#042F2E' },
  { name: 'Братство «Железные Крысы»', color: '#EC4899', fillColor: '#500724' },
  { name: 'Отряд «Красный Клык»', color: '#FB7185', fillColor: '#4C0519' },
];

export function isNeutralMilitiaOwner(owner: number): boolean {
  return owner === NEUTRAL_MILITIA_OWNER;
}

export function isRaiderOwner(owner: number): boolean {
  return owner < 0 && owner !== NEUTRAL_MILITIA_OWNER;
}

export const FACTION_COLORS = ['#E05A47', '#3B82F6', '#22C55E', '#EAB308'];
export const FACTION_NAMES = ['Красный Синдикат', 'Синий Альянс', 'Изумрудный Союз', 'Золотой Протекторат'];

export function getFactionColor(owner: number, gangs?: BanditGang[]): string {
  if (isNeutralMilitiaOwner(owner)) return NEUTRAL_MILITIA_COLOR;
  if (isRaiderOwner(owner)) {
    const gang = gangs?.find((g) => g.id === owner);
    if (gang) return gang.color;
    const preset = BANDIT_GANG_PRESETS[(Math.abs(owner) - 1) % BANDIT_GANG_PRESETS.length];
    return preset?.color ?? RAIDER_COLOR;
  }
  return FACTION_COLORS[owner] ?? '#94A3B8';
}

export function getRaiderFillColor(owner: number, gangs?: BanditGang[]): string {
  if (isNeutralMilitiaOwner(owner)) return NEUTRAL_MILITIA_FILL_COLOR;
  const gang = gangs?.find((g) => g.id === owner);
  if (gang) return gang.fillColor;
  const preset = BANDIT_GANG_PRESETS[(Math.abs(owner) - 1) % BANDIT_GANG_PRESETS.length];
  return preset?.fillColor ?? RAIDER_FILL_COLOR;
}

export function getFactionName(owner: number, gangs?: BanditGang[]): string {
  if (isNeutralMilitiaOwner(owner)) return NEUTRAL_MILITIA_NAME;
  if (isRaiderOwner(owner)) {
    const gang = gangs?.find((g) => g.id === owner);
    if (gang) return gang.name;
    if (owner === RAIDER_FACTION && !gangs?.length) return RAIDER_FACTION_NAME;
    const preset = BANDIT_GANG_PRESETS[(Math.abs(owner) - 1) % BANDIT_GANG_PRESETS.length];
    return preset?.name ?? RAIDER_FACTION_NAME;
  }
  return FACTION_NAMES[owner] ?? '?';
}

export const TERRAIN_NAMES: Record<TerrainType, string> = {
  0: 'Вода',
  1: 'Равнины',
  2: 'Лес',
  3: 'Холмы',
  4: 'Горы',
  5: 'Пустыня',
  6: 'Горы',
  7: 'Ледник',
};

export const TERRAIN_COLORS: Record<TerrainType, string> = {
  0: '#354F64', // Ocean — muted slate-blue
  1: '#78815C', // Plains — calm muted sage-olive
  2: '#46583E', // Forest — dense evergreen & olive canopy mass
  3: '#80795E', // Hills — rolling khaki-taupe upland
  4: '#78746A', // Mountains — weathered warm slate-granite
  5: '#A89472', // Desert — muted sand & dusty ochre
  6: '#78746A', // Legacy ridge saves use the mountain palette
  7: '#AAB8C2', // Glacier — muted overcast ice plateau
};

export const TERRAIN_MOVE_COST: Record<TerrainType, number> = {
  0: 99,
  1: 1,
  2: 2,
  3: 2,
  4: 99,
  5: 1,
  6: 99,
  7: 2,
};

export const TERRAIN_DEFENSE: Record<TerrainType, number> = {
  0: 1,
  1: 1,
  2: 1.25,
  3: 1.4,
  4: 1.65,
  5: 1,
  6: 1.65,
  7: 1.15,
};

export const TERRAIN_FERTILITY: Record<TerrainType, number> = {
  0: 0,
  1: 1.0,
  2: 0.85,
  3: 0.6,
  4: 0,
  5: 0.3,
  6: 0,
  7: 0,
};

export const RAW_RESOURCE_LIST: RawResourceType[] = [
  'iron',
  'water',
  'coal',
  'oil',
  'rare',
  'uranium',
];

export const RICHNESS_MULT: Record<1 | 2 | 3, number> = {
  1: 0.45,
  2: 1.0,
  3: 2.1,
};

export const RICHNESS_RESERVES_MULT: Record<1 | 2 | 3, number> = {
  1: 0.5,
  2: 1.0,
  3: 2.0,
};

export const DIFFICULTY_MULT: Record<1 | 2 | 3, number> = {
  1: 1.2,
  2: 1.0,
  3: 0.65,
};

export const DIFFICULTY_ENERGY_MULT: Record<1 | 2 | 3, number> = {
  1: 0.85,
  2: 1.0,
  3: 1.3,
};

export const DIFFICULTY_LABELS: Record<1 | 2 | 3, string> = {
  1: 'Лёгкая (120%)',
  2: 'Средняя (100%)',
  3: 'Трудная (65%)',
};

export const RAW_RESOURCE_META: Record<
  RawResourceType,
  {
    name: string;
    short: string;
    symbol: string;
    color: string;
    role: string;
    extractor: HexBuildingType;
  }
> = {
  iron: {
    name: 'Железо',
    short: 'Fe',
    symbol: 'Fe',
    color: '#94A3B8',
    role: 'Сырьё для выплавки стали и производства техники',
    extractor: 'iron_mine',
  },
  water: {
    name: 'Вода',
    short: 'H2O',
    symbol: 'H₂O',
    color: '#38BDF8',
    role: 'Население, фермы, промышленность',
    extractor: 'water_pump',
  },
  coal: {
    name: 'Уголь',
    short: 'C',
    symbol: 'C',
    color: '#64748B',
    role: 'ТЭС, металлургия и отопление городов',
    extractor: 'coal_mine',
  },
  oil: {
    name: 'Нефть',
    short: 'Oil',
    symbol: 'CH',
    color: '#F59E0B',
    role: 'Топливо, пластик, химпром',
    extractor: 'oil_derrick',
  },
  rare: {
    name: 'Редкоземельные',
    short: 'La',
    symbol: 'La',
    color: '#A855F7',
    role: 'Электроника и Hi-Tech техника',
    extractor: 'rare_mine',
  },
  uranium: {
    name: 'Уран',
    short: 'U',
    symbol: 'U',
    color: '#84CC16',
    role: 'Ядерная энергетика и спецвооружение',
    extractor: 'uranium_mine',
  },
};

export const PHYSICAL_DERIVED_LIST: PhysicalDerivedResourceType[] = [
  'food',
  'steel',
  'goods',
  'fuel',
  'ammo',
  'hitech',
];

export const DERIVED_RESOURCE_LIST: DerivedResourceType[] = [
  'food',
  'steel',
  'goods',
  'fuel',
  'ammo',
  'hitech',
  'credits',
];

export const PHYSICAL_RESOURCE_KEYS: PhysicalResourceKey[] = [
  ...RAW_RESOURCE_LIST,
  ...PHYSICAL_DERIVED_LIST,
];

export const CRITICAL_RESOURCES: ReadonlySet<PhysicalResourceKey> = new Set<PhysicalResourceKey>([
  'food',
  'water',
  'ammo',
  'fuel',
]);

export const WAREHOUSE_BASE_PUBLIC_CAP = 10000;
export const WAREHOUSE_BASE_PRIVATE_CAP = 10000;
export const WAREHOUSE_CAPITAL_BONUS = 2500;
export const WAREHOUSE_BUILDING_CAP = 5000;
export const CITY_LOGISTICS_STORAGE_CAP = 2000;
export const DEPOT_STORAGE_CAP = 3000;

export const TRADABLE_RESOURCE_KEYS: TradableResourceKey[] = [
  ...RAW_RESOURCE_LIST,
  'food',
  'steel',
  'goods',
  'fuel',
  'ammo',
  'hitech',
];

export const DERIVED_RESOURCE_META: Record<
  DerivedResourceType,
  { name: string; short: string; color: string }
> = {
  food: { name: 'Продовольствие', short: 'Еда', color: '#4ADE80' },
  steel: { name: 'Сталь и конструкции', short: 'Сталь', color: '#CBD5E1' },
  goods: { name: 'Потребительские товары', short: 'Тов', color: '#38BDF8' },
  fuel: { name: 'Топливо', short: 'Топл', color: '#FB923C' },
  ammo: { name: 'Боеприпасы', short: 'Боепр', color: '#F87171' },
  hitech: { name: 'Электроника Hi-Tech', short: 'HiTech', color: '#C084FC' },
  credits: { name: 'Кредиты', short: 'Кред', color: '#FACC15' },
};

export const RAW_MARKET_PRICES: Record<RawResourceType, number> = {
  iron: 3.6,
  water: 1.95,
  coal: 3.6,
  oil: 4.8,
  rare: 7.5,
  uranium: 9.6,
};

export const DERIVED_MARKET_PRICES: Record<Exclude<DerivedResourceType, 'credits'>, number> = {
  food: 4.5,
  steel: 6.6,
  goods: 6.2,
  fuel: 6.9,
  ammo: 6.0,
  hitech: 11.4,
};

export const ENERGY_TARIFF_PRICE = 3.2;
export const LOGISTICS_TARIFF_PRICE = 0.6;

export const VILLAGE_BUY_ALLOWLIST = ['steel', 'fuel', 'hitech', 'goods'] as const;
export type VillageBuyResource = (typeof VILLAGE_BUY_ALLOWLIST)[number];
export const VILLAGE_SELL_ALLOWLIST = ['food'] as const;
export type VillageSellResource = (typeof VILLAGE_SELL_ALLOWLIST)[number];

/** Villages only buy processed goods from cities; raw resources are never allowed. */
export const VILLAGE_DEMAND_PER_1K: Record<VillageBuyResource, number> = {
  steel: 0.12,
  fuel: 0.2,
  hitech: 0.05,
  goods: 0.25,
};

export const VILLAGE_TRADE_PRICE_MULT = 0.9;

export function getResourceMarketPrice(
  category: 'raw' | 'derived',
  resource: RawResourceType | DerivedResourceType
): number {
  if (category === 'raw') {
    return RAW_MARKET_PRICES[resource as RawResourceType] ?? 1;
  }
  if (resource === 'credits') return 1;
  return DERIVED_MARKET_PRICES[resource as Exclude<DerivedResourceType, 'credits'>] ?? 1;
}

export const PRICE_MIN_MULT = 0.5;
export const PRICE_MAX_MULT = 2.0;
export const PRICE_MAX_STEP_PCT = 0.05;
export const PRICE_MAX_STEP_ABS = 0.05;
export const PRICE_HISTORY_LIMIT = 16;

function roundPrice(v: number): number {
  return Math.max(0.01, Number(v.toFixed(2)));
}

export function clampResourcePrice(basePrice: number, price: number): number {
  const minP = Math.max(0.01, Number((basePrice * PRICE_MIN_MULT).toFixed(2)));
  const maxP = Math.max(minP, Number((basePrice * PRICE_MAX_MULT).toFixed(2)));
  return roundPrice(Math.min(maxP, Math.max(minP, price)));
}

export function getCityResourceMarketPrice(
  city: Pick<City, 'marketPrices'> | null | undefined,
  category: 'raw' | 'derived',
  resource: RawResourceType | DerivedResourceType
): number {
  if (resource === 'credits') return 1;
  const base = getResourceMarketPrice(category, resource);
  const local = city?.marketPrices?.[resource as PhysicalResourceKey];
  if (local === undefined || !Number.isFinite(local) || local <= 0) {
    return base;
  }
  return clampResourcePrice(base, local);
}

export function getCityPhysicalMarketPrice(
  city: Pick<City, 'marketPrices'> | null | undefined,
  resource: PhysicalResourceKey
): number {
  return getCityResourceMarketPrice(city, getPhysicalResourceCategory(resource), resource);
}

export function ensureCityMarketPrices(city: City): void {
  if (!city.marketPrices) city.marketPrices = {};
  if (!city.marketPriceHistory) city.marketPriceHistory = {};
  if (!city.marketStats) city.marketStats = {};
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const base = getResourceMarketPrice(getPhysicalResourceCategory(key), key);
    const cur = city.marketPrices[key];
    const valid = cur !== undefined && Number.isFinite(cur) && cur > 0
      ? clampResourcePrice(base, cur)
      : base;
    city.marketPrices[key] = valid;
    const hist = city.marketPriceHistory[key];
    if (!Array.isArray(hist) || hist.length === 0) {
      city.marketPriceHistory[key] = [valid];
    }
  }
}

export const PRICE_IDLE_REVERSION_PCT = 0.03;

export function computeNextCityResourcePrice(params: {
  resource: PhysicalResourceKey;
  currentPrice: number;
  localProd: number;
  localCons: number;
  localStock: number;
  incomingStock?: number;
  avgCons?: number;
  tradeVol?: number;
  /** Unmet demand (deficit) recorded for this resource during the turn. */
  unmetDemand?: number;
}): {
  nextPrice: number;
  targetPrice: number;
  pressure: 'deficit' | 'surplus' | 'balanced';
} {
  const {
    resource,
    currentPrice,
    localProd,
    localCons,
    localStock,
    incomingStock = 0,
    avgCons = 0,
    tradeVol,
    unmetDemand = 0,
  } = params;
  const base = getResourceMarketPrice(getPhysicalResourceCategory(resource), resource);
  const current = clampResourcePrice(base, currentPrice > 0 ? currentPrice : base);

  const deficit = Math.max(0, unmetDemand);
  const effectiveCons = localCons + deficit;
  const noFlow = localProd <= 0.01 && effectiveCons <= 0.01;
  const frozen =
    (noFlow && incomingStock <= 0.01) ||
    (tradeVol !== undefined && tradeVol <= 0.01 && noFlow);

  if (frozen) {
    const diff = base - current;
    let step = 0;
    if (Math.abs(diff) > 0.005) {
      const rawStep = diff * PRICE_IDLE_REVERSION_PCT;
      const minNudge = Math.sign(diff) * 0.01;
      step = Math.abs(rawStep) < 0.01 ? minNudge : rawStep;
      const maxStep = Math.max(current * PRICE_MAX_STEP_PCT, PRICE_MAX_STEP_ABS);
      step = Math.max(-maxStep, Math.min(maxStep, step));
      if (Math.abs(step) > Math.abs(diff)) step = diff;
    }
    const nextPrice = clampResourcePrice(base, current + step);
    return { nextPrice, targetPrice: base, pressure: 'balanced' };
  }

  let pressureScore = 0;
  const demandScale = Math.max(effectiveCons, avgCons, 2);
  const netFlow = localProd - effectiveCons;
  const flowRatio = Math.max(-1.5, Math.min(1.5, netFlow / demandScale));
  const flowPressure = -flowRatio * 0.45;

  const targetBuffer = 8;
  const coverTurns = (localStock + incomingStock * 0.5) / demandScale;
  const stockPressure =
    coverTurns < targetBuffer
      ? ((targetBuffer - coverTurns) / targetBuffer) * 0.55
      : -Math.min(1.3, (coverTurns - targetBuffer) / 20);
  const deficitPressure = deficit > 0.01 ? Math.min(1, deficit / demandScale) * 0.35 : 0;

  pressureScore = flowPressure + stockPressure + deficitPressure;
  if (localProd <= 0.01 && deficit > 0.01 && coverTurns < 1) {
    pressureScore = Math.max(pressureScore, 0.25);
  }

  const rawTarget = base * Math.exp(pressureScore);
  const targetPrice = clampResourcePrice(base, rawTarget);
  const maxStep = Math.max(current * PRICE_MAX_STEP_PCT, PRICE_MAX_STEP_ABS);
  const step = Math.max(-maxStep, Math.min(maxStep, targetPrice - current));
  const nextPrice = clampResourcePrice(base, current + step);

  const pressure: 'deficit' | 'surplus' | 'balanced' =
    pressureScore > 0.12
      ? 'deficit'
      : pressureScore < -0.12
        ? 'surplus'
        : 'balanced';

  return { nextPrice, targetPrice, pressure };
}

export const ROAD_META: Record<
  RoadTier,
  {
    name: string;
    decayMultiplier: number; // LIS decay factor compared to offroad
    baseDecay: number;
    moveCost: number;
    buildTurns: number;
    cost: ResourceCost;
  }
> = {
  0: {
    name: 'Бездорожье',
    decayMultiplier: 1,
    baseDecay: 10,
    moveCost: 0,
    buildTurns: 0,
    cost: {},
  },
  1: {
    name: 'Грунтовая дорога',
    decayMultiplier: 0.45,
    baseDecay: 8,
    moveCost: 1,
    buildTurns: 1,
    cost: { derived: { credits: 35 } },
  },
  2: {
    name: 'Шоссе',
    decayMultiplier: 0.25,
    baseDecay: 4,
    moveCost: 0.5,
    buildTurns: 2,
    cost: { derived: { credits: 80 } },
  },
  3: {
    name: 'Железная дорога',
    decayMultiplier: 0.12,
    baseDecay: 2,
    moveCost: 0.5,
    buildTurns: 3,
    cost: { derived: { credits: 140 } },
  },
};

export interface HexBuildingDef {
  name: string;
  short: string;
  category: 'extractor' | 'synth' | 'scavenger' | 'agriculture' | 'logistics' | 'industry' | 'defense';
  description: string;
  depositRequired?: RawResourceType;
  requiresForest?: boolean;
  requiresRuins?: boolean;
  buildTurns: number; // Срок строительства из стали
  cost: ResourceCost; // Стоимость из стали (без железа)
  energyNeed: number;
  energyProd?: number;
  lisDemand: number;
  lisGen?: number;
  baseOutput: number;
  techLock?: string;
}

export const HEX_BUILDING_DEFS: Record<HexBuildingType, HexBuildingDef> = {
  iron_mine: {
    name: 'Шахта железа',
    short: 'Fe',
    category: 'extractor',
    description: 'Добывает железную руду (Fe). Эффективность зависит от богатства и сложности жилы.',
    depositRequired: 'iron',
    buildTurns: 2,
    cost: { derived: { steel: 30, credits: 100 } },
    energyNeed: 3,
    lisDemand: 9,
    baseOutput: 26,
  },
  water_pump: {
    name: 'Водокачка',
    short: 'H2O',
    category: 'extractor',
    description: 'Добывает воду (H₂O) в общий склад из подземных жил, рек по краю гекса или морей.',
    depositRequired: 'water',
    buildTurns: 2,
    cost: { derived: { steel: 25, credits: 90 } },
    energyNeed: 2,
    lisDemand: 7,
    baseOutput: 36,
  },
  glacier_water_pump: {
    name: 'Ледниковая водокачка',
    short: 'Лед',
    category: 'extractor',
    description: 'Растапливает полярный лёд и качает воду (H₂O) в общий склад. Строится только на ледниках.',
    buildTurns: 2,
    cost: { derived: { steel: 25, credits: 90 } },
    energyNeed: 2,
    lisDemand: 7,
    baseOutput: 36,
  },
  wind_catcher: {
    name: 'Ветроуловитель',
    short: 'Ветр',
    category: 'extractor',
    description: 'Конденсирует влагу из атмосферы и добывает воду (H₂O) в любом гексе. Дешевле водокачки, но уступает ей в эффективности.',
    buildTurns: 1,
    cost: { derived: { steel: 25, credits: 90 } },
    energyNeed: 1,
    lisDemand: 6,
    baseOutput: 22,
  },
  coal_mine: {
    name: 'Угольная шахта',
    short: 'C',
    category: 'extractor',
    description: 'Добывает уголь (C) для ТЭС, металлургии и отопления городов.',
    depositRequired: 'coal',
    buildTurns: 2,
    cost: { derived: { steel: 30, credits: 100 } },
    energyNeed: 2,
    lisDemand: 8,
    baseOutput: 34,
  },
  oil_derrick: {
    name: 'Нефтяная вышка',
    short: 'CH',
    category: 'extractor',
    description: 'Качает сырую нефть (CH) для НПЗ, топлива и химической отрасли.',
    depositRequired: 'oil',
    buildTurns: 2,
    cost: { derived: { steel: 50, credits: 140 } },
    energyNeed: 3,
    lisDemand: 10,
    baseOutput: 30,
  },
  rare_mine: {
    name: 'Карьер редкозёмов',
    short: 'La',
    category: 'extractor',
    description: 'Добывает редкоземельные элементы (La) для Hi-Tech электроники.',
    depositRequired: 'rare',
    buildTurns: 3,
    cost: { derived: { steel: 90, credits: 180 } },
    energyNeed: 4,
    lisDemand: 9,
    baseOutput: 18,
  },
  uranium_mine: {
    name: 'Урановый рудник',
    short: 'U',
    category: 'extractor',
    description: 'Добывает уран (U) для АЭС и ядерного вооружения.',
    depositRequired: 'uranium',
    buildTurns: 3,
    cost: { derived: { steel: 115, credits: 240 } },
    energyNeed: 5,
    lisDemand: 9,
    baseOutput: 14,
  },
  deep_extractor: {
    name: 'Глубинный экстрактор',
    short: '∞',
    category: 'synth',
    description:
      'Неисчерпаемый источник выбранного сырья (глубинный бур / синтез). Низкая отдача, огромный расход энергии и цена.',
    buildTurns: 6,
    cost: { derived: { steel: 550, hitech: 200, credits: 1500 } },
    energyNeed: 14,
    lisDemand: 12,
    baseOutput: 24,
    techLock: 'deep_extraction',
  },
  recycler: {
    name: 'Утилизаторы',
    short: 'Утл',
    category: 'scavenger',
    description:
      'Разбирает древние руины (под городом или на карте), добывая кредиты, сталь, железо, топливо, редкозёмы, Hi-Tech, еду и воду (×45). Пока в руинах остаётся топливо, вырабатывает тепло как теплоцентраль на всех уровнях.',
    requiresRuins: true,
    buildTurns: 1,
    cost: { derived: { steel: 25, credits: 80 } },
    energyNeed: 1,
    lisDemand: 6,
    baseOutput: 30,
  },
  farm: {
    name: 'Агроферма',
    short: 'Фер',
    category: 'agriculture',
    description: 'Строится на плодородной земле. Река по краю гекса даёт бесплатный полив без расхода H₂O.',
    buildTurns: 2,
    cost: { derived: { steel: 35, credits: 110 } },
    energyNeed: 2,
    lisDemand: 9,
    baseOutput: 30,
  },
  truck_station: {
    name: 'Автобаза',
    short: 'Лог',
    category: 'logistics',
    description: 'Генерирует +95 пропускной способности логистики в дорожную сеть. Расходует топливо.',
    buildTurns: 2,
    cost: { derived: { steel: 65, credits: 120 } },
    energyNeed: 2,
    lisDemand: 0,
    lisGen: 95,
    baseOutput: 95,
  },
  depot: {
    name: 'Склад снабжения',
    short: 'Скл',
    category: 'logistics',
    description: 'Узел снабжения войск (+4 гекса), +40 Лог. и +3 000/рес. к гос. вместимости складов города.',
    buildTurns: 1,
    cost: { derived: { steel: 40, credits: 100 } },
    energyNeed: 1,
    lisDemand: 0,
    lisGen: 40,
    baseOutput: 40,
  },
  wood_power: {
    name: 'Дровяная ТЭС',
    short: 'ДТЭ',
    category: 'industry',
    description: 'Ставится в лесу. Сжигает лес в радиусе ⌊уровень/10⌋ гексов и воду, вырабатывая энергию. Самоуничтожается, если лес вырублен.',
    requiresForest: true,
    buildTurns: 1,
    cost: { derived: { steel: 45, credits: 90 } },
    energyNeed: 0,
    energyProd: 14,
    lisDemand: 4,
    baseOutput: 14,
  },
  charcoal_kiln: {
    name: 'Углежог',
    short: 'Угж',
    category: 'industry',
    description: 'Ставится в лесу. Выжигает уголь из деревьев в радиусе ⌊уровень/10⌋ гексов. Самоуничтожается, если лес вырублен.',
    requiresForest: true,
    buildTurns: 1,
    cost: { derived: { steel: 25, credits: 85 } },
    energyNeed: 1,
    lisDemand: 7,
    baseOutput: 22,
  },
  coal_power: {
    name: 'Угольная ТЭС',
    short: 'ТЭС',
    category: 'industry',
    description: 'Сжигает 8 Угля и 3 Воды в ход, вырабатывая +20 Энергии.',
    buildTurns: 2,
    cost: { derived: { steel: 75, credits: 140 } },
    energyNeed: 0,
    energyProd: 20,
    lisDemand: 7,
    baseOutput: 20,
  },
  nuclear_plant: {
    name: 'Атомная станция',
    short: 'АЭС',
    category: 'industry',
    description: 'Потребляет 6 Урана и 12 Воды в ход, давая +46 Энергии.',
    buildTurns: 3,
    cost: { derived: { steel: 185, hitech: 50, credits: 320 } },
    energyNeed: 0,
    energyProd: 46,
    lisDemand: 10,
    baseOutput: 46,
  },
  solar_panel: {
    name: 'Солнечные панели',
    short: 'СЭС',
    category: 'industry',
    description: 'Дорогая высокотехнологичная электростанция: требует Hi-Tech и даёт +9 Энергии каждый ход без топлива — неисчерпаемый источник.',
    buildTurns: 2,
    cost: { derived: { steel: 120, hitech: 45, credits: 260 } },
    energyNeed: 0,
    energyProd: SOLAR_PANEL_ENERGY,
    lisDemand: 4,
    baseOutput: SOLAR_PANEL_ENERGY,
  },
  steel_mill: {
    name: 'Сталелитейный завод',
    short: 'Стл',
    category: 'industry',
    description: 'Перерабатывает 16 Железа + 8 Угля → 24 Сталь/конструкции.',
    buildTurns: 2,
    cost: { derived: { steel: 50, credits: 160 } },
    energyNeed: 4,
    lisDemand: 9,
    baseOutput: 26,
  },
  refinery: {
    name: 'НПЗ',
    short: 'НПЗ',
    category: 'industry',
    description: 'Перерабатывает 16 Нефти + 4 Воды → 30 Топлива.',
    buildTurns: 2,
    cost: { derived: { steel: 90, credits: 180 } },
    energyNeed: 3,
    lisDemand: 9,
    baseOutput: 30,
  },
  biofuel_plant: {
    name: 'Биотопливный завод',
    short: 'Био',
    category: 'industry',
    description:
      'Перерабатывает 36 Еды → 12 Топлива. Альтернатива нефти и НПЗ: высокий расход еды при скромной отдаче.',
    buildTurns: 2,
    cost: { derived: { steel: 55, credits: 130 } },
    energyNeed: 3,
    lisDemand: 9,
    baseOutput: 16,
  },
  ammo_plant: {
    name: 'Оружейный завод',
    short: 'БП',
    category: 'industry',
    description: 'Перерабатывает 8 Стали + Энергию → 12 Боеприпасов в ход для снабжения армии.',
    buildTurns: 2,
    cost: { derived: { steel: 55, credits: 150 } },
    energyNeed: 3,
    lisDemand: 9,
    baseOutput: 12,
  },
  outpost: {
    name: 'Пограничный форпост',
    short: 'Фрп',
    category: 'defense',
    description: 'Закрепляет территорию вокруг себя и даёт +25% к защите гекса.',
    buildTurns: 1,
    cost: { derived: { steel: 35, credits: 110 } },
    energyNeed: 0,
    lisDemand: 3,
    baseOutput: 1,
  },
};

export interface CityBuildingDef {
  name: string;
  description: string;
  buildTurns: number;
  cost: ResourceCost;
  energyNeed: number;
  energyProd?: number;
}

export const CITY_BUILDING_DEFS: Record<CityBuildingType, CityBuildingDef> = {
  housing: {
    name: 'Жилой массив',
    description: '+5 000 к лимиту населения региона.',
    buildTurns: 2,
    cost: { derived: { steel: 180, credits: 500 } },
    energyNeed: 4,
  },
  hospital: {
    name: 'Госпиталь',
    description: 'Повышает Здравоохранение региона, снижает смертность и поднимает УЖ.',
    buildTurns: 2,
    cost: { derived: { steel: 40, credits: 120 } },
    energyNeed: 2,
  },
  security_hq: {
    name: 'Полиция',
    description: 'Оплачиваемая городская служба безопасности. Мощность зависит от фактической оплаты содержания.',
    buildTurns: 1,
    cost: { derived: { steel: 40, credits: 110 } },
    energyNeed: 1,
  },
  entertainment_hub: {
    name: 'Культурный центр',
    description: 'Повышает Развлечение жителей, УЖ и привлекательность города для мигрантов.',
    buildTurns: 1,
    cost: { derived: { steel: 30, credits: 100 } },
    energyNeed: 2,
  },
  city_logistics: {
    name: 'Логистический терминал',
    description: '+80 Лог. к пропускной способности городских магистралей и +2 000/рес. к гос. складу.',
    buildTurns: 2,
    cost: { derived: { steel: 65, credits: 120 } },
    energyNeed: 1,
  },
  warehouse: {
    name: 'Гос. складской комплекс',
    description: '+5 000/рес. к вместимости государственного склада города.',
    buildTurns: 1,
    cost: { derived: { steel: 30, credits: 85 } },
    energyNeed: 1,
  },
  hitech_fab: {
    name: 'Завод электроники',
    description: 'Перерабатывает 12 Редкозем. + 8 Нефти + Энергию → 16 Hi-Tech.',
    buildTurns: 2,
    cost: { derived: { steel: 95, credits: 200 } },
    energyNeed: 4,
  },
  consumer_goods_factory: {
    name: 'Фабрика товаров',
    description: 'Перерабатывает сталь, труд и энергию в потребительские товары для населения и городской инфраструктуры.',
    buildTurns: 2,
    cost: { derived: { steel: 75, credits: 160 } },
    energyNeed: 3,
  },
};

export interface UnitDef {
  name: string;
  short: string;
  mv: number;
  atk: number;
  def: number;
  range: number;
  popCost: number;
  fuelUpkeep: number;
  cost: ResourceCost;
  description: string;
}

export const UNIT_DEFS: Record<UnitType, UnitDef> = {
  inf: {
    name: 'Пехота',
    short: 'П',
    mv: 2,
    atk: 3,
    def: 3,
    range: 1,
    popCost: 500,
    fuelUpkeep: 0,
    cost: { derived: { steel: 70, credits: 70 } },
    description: 'Универсальная пехота для захвата городов и удержания позиций (500 чел.).',
  },
  tank: {
    name: 'Танковая бригада',
    short: 'Т',
    mv: 4,
    atk: 6,
    def: 4,
    range: 1,
    popCost: 300,
    fuelUpkeep: 2,
    cost: { derived: { steel: 140, fuel: 40, credits: 140 } },
    description: 'Быстрый ударный кулак. Не проходит через высокие горы (300 чел.).',
  },
  art: {
    name: 'Артиллерия',
    short: 'А',
    mv: 2,
    atk: 5,
    def: 1,
    range: 2,
    popCost: 300,
    fuelUpkeep: 1,
    cost: { derived: { steel: 120, fuel: 25, credits: 120 } },
    description: 'Дальнобойный обстрел на дистанции 2 гексов без ответного огня (300 чел.).',
  },
  recon: {
    name: 'Развед-багги',
    short: 'Р',
    mv: 5,
    atk: 2,
    def: 2,
    range: 1,
    popCost: 200,
    fuelUpkeep: 1,
    cost: { derived: { steel: 65, fuel: 20, credits: 90 } },
    description: 'Лёгкая разведтехника с дальним обзором и высокой скоростью (40 машин).',
  },
};

export const PRIVATE_POOL_BUILD_COST: Record<HexBuildingType, number> = {
  iron_mine: 220,
  water_pump: 180,
  glacier_water_pump: 180,
  wind_catcher: 180,
  coal_mine: 220,
  oil_derrick: 300,
  rare_mine: 380,
  uranium_mine: 480,
  deep_extractor: 1600,
  recycler: 180,
  farm: 210,
  truck_station: 260,
  depot: 180,
  wood_power: 200,
  charcoal_kiln: 170,
  coal_power: 280,
  nuclear_plant: 640,
  solar_panel: 520,
  steel_mill: 320,
  refinery: 380,
  biofuel_plant: 280,
  ammo_plant: 300,
  outpost: 180,
};

export const PRIVATE_POOL_CITY_COST: Record<CityBuildingType, number> = {
  housing: 180,
  hospital: 210,
  security_hq: 200,
  entertainment_hub: 180,
  city_logistics: 240,
  warehouse: 180,
  hitech_fab: 400,
  consumer_goods_factory: 280,
};

export function makeEmptyStockpile(): FactionStockpile {
  return {
    raw: {
      iron: 0,
      water: 0,
      coal: 0,
      oil: 0,
      rare: 0,
      uranium: 0,
    },
    derived: {
      food: 0,
      fuel: 0,
      steel: 0,
      goods: 0,
      hitech: 0,
      ammo: 0,
      credits: 0,
    },
  };
}

export function cloneStockpile(s?: Partial<FactionStockpile>): FactionStockpile {
  const base = makeEmptyStockpile();
  if (s?.raw) {
    for (const r of RAW_RESOURCE_LIST) {
      base.raw[r] = Number(s.raw[r] ?? 0);
    }
  }
  if (s?.derived) {
    for (const d of DERIVED_RESOURCE_LIST) {
      base.derived[d] = Number(s.derived[d] ?? 0);
    }
  }
  return base;
}

export function isRawResourceKey(r: string): r is RawResourceType {
  return (RAW_RESOURCE_LIST as readonly string[]).includes(r);
}

export function getPhysicalResourceCategory(r: PhysicalResourceKey): 'raw' | 'derived' {
  return isRawResourceKey(r) ? 'raw' : 'derived';
}

export function getPhysicalResourceName(r: PhysicalResourceKey): string {
  if (isRawResourceKey(r)) return RAW_RESOURCE_META[r].name;
  return DERIVED_RESOURCE_META[r].name;
}

export function getPhysicalResourceShort(r: PhysicalResourceKey): string {
  if (isRawResourceKey(r)) return RAW_RESOURCE_META[r].short;
  return DERIVED_RESOURCE_META[r].short;
}

export function getStockpilePhysicalValue(
  sp: Pick<FactionStockpile, 'raw' | 'derived'>,
  r: PhysicalResourceKey
): number {
  return isRawResourceKey(r) ? sp.raw[r] ?? 0 : sp.derived[r] ?? 0;
}

export function addStockpilePhysicalValue(
  sp: FactionStockpile,
  r: PhysicalResourceKey,
  delta: number
): void {
  if (isRawResourceKey(r)) {
    sp.raw[r] = Math.max(0, Number(((sp.raw[r] ?? 0) + delta).toFixed(2)));
  } else {
    sp.derived[r] = Math.max(0, Number(((sp.derived[r] ?? 0) + delta).toFixed(2)));
  }
}

export function getStockpilePhysicalTotal(sp?: Pick<FactionStockpile, 'raw' | 'derived'>): number {
  if (!sp) return 0;
  let total = 0;
  for (const r of RAW_RESOURCE_LIST) total += Math.max(0, sp.raw[r] ?? 0);
  for (const d of PHYSICAL_DERIVED_LIST) total += Math.max(0, sp.derived[d] ?? 0);
  return Math.round(total);
}

export function getStockpileMaxPhysicalEntry(
  sp?: Pick<FactionStockpile, 'raw' | 'derived'>
): { resource: PhysicalResourceKey; amount: number } {
  let maxRes: PhysicalResourceKey = 'food';
  let maxAmt = 0;
  if (!sp) return { resource: maxRes, amount: 0 };
  for (const r of RAW_RESOURCE_LIST) {
    const v = Math.max(0, sp.raw[r] ?? 0);
    if (v > maxAmt) {
      maxAmt = v;
      maxRes = r;
    }
  }
  for (const d of PHYSICAL_DERIVED_LIST) {
    const v = Math.max(0, sp.derived[d] ?? 0);
    if (v > maxAmt) {
      maxAmt = v;
      maxRes = d;
    }
  }
  return { resource: maxRes, amount: Math.round(maxAmt) };
}

/** Legacy hex building job estimate derived from the authoritative PropertyAsset sector workers-per-unit (10 units ≈ 1 legacy building). */
export function getHexBuildingWorkers(type: HexBuildingType, _level: HexBuildingLevel): number {
  const sector = HEX_BUILDING_TO_SECTOR[type];
  return SECTOR_DEFS[sector].workersPerUnit * 10;
}

export function getHexBuildingRate(b: HexBuilding): number {
  if (b.paused) return 0;
  const pct = b.productionPct ?? 100;
  return Math.max(0, Math.min(1, pct / 100));
}

export function getCityBuildingRate(city: City, type: CityBuildingType): number {
  const pct = city.buildingRates?.[type] ?? 100;
  return Math.max(0, Math.min(1, pct / 100));
}

export function getHexLevelOutputMult(level: HexBuildingLevel): number {
  return HEX_LEVEL_OUTPUT_MULT[level];
}

export function multiplyResourceCost(cost: ResourceCost, mult: number): ResourceCost {
  const raw: Partial<Record<RawResourceType, number>> = {};
  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      if (v) raw[k as RawResourceType] = Math.round(v * mult);
    }
  }
  const derived: Partial<Record<DerivedResourceType, number>> = {};
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      if (v) derived[k as DerivedResourceType] = Math.round(v * mult);
    }
  }
  return {
    raw: Object.keys(raw).length > 0 ? raw : undefined,
    derived: Object.keys(derived).length > 0 ? derived : undefined,
  };
}

export function addResourceCosts(a: ResourceCost, b: ResourceCost): ResourceCost {
  const raw: Partial<Record<RawResourceType, number>> = {};
  for (const src of [a.raw, b.raw]) {
    if (!src) continue;
    for (const [k, v] of Object.entries(src)) {
      if (!v) continue;
      const key = k as RawResourceType;
      raw[key] = (raw[key] ?? 0) + v;
    }
  }
  const derived: Partial<Record<DerivedResourceType, number>> = {};
  for (const src of [a.derived, b.derived]) {
    if (!src) continue;
    for (const [k, v] of Object.entries(src)) {
      if (!v) continue;
      const key = k as DerivedResourceType;
      derived[key] = (derived[key] ?? 0) + v;
    }
  }
  return {
    raw: Object.keys(raw).length > 0 ? raw : undefined,
    derived: Object.keys(derived).length > 0 ? derived : undefined,
  };
}

export const BUILDING_COST_MULT = 2;

export function getMaterialBuildSpec(
  def: { buildTurns: number; cost: ResourceCost },
  _material: BuildMaterial = 'steel'
): { cost: ResourceCost; buildTurns: number } {
  return {
    cost: multiplyResourceCost(def.cost, BUILDING_COST_MULT),
    buildTurns: def.buildTurns,
  };
}

export function getHexUpgradeCost(
  type: HexBuildingType,
  currentLevel: HexBuildingLevel,
  material: BuildMaterial = 'steel'
): ResourceCost | null {
  const targetLevel = (currentLevel + 1) as HexUpgradeLevel;
  const upgradeMult = HEX_UPGRADE_COST_MULT[targetLevel];
  if (!upgradeMult) return null;
  const spec = getMaterialBuildSpec(HEX_BUILDING_DEFS[type], material);
  return multiplyResourceCost(spec.cost, upgradeMult);
}

export function getRoadBuildSpec(
  tier: RoadTier,
  _material: BuildMaterial = 'steel',
  wageMult = 1
): { cost: ResourceCost; buildTurns: number; material: BuildMaterial } {
  // Roads and railways consume credits only; credit cost scales with current builder wages.
  const baseCost = ROAD_META[tier].cost;
  const baseCredits = baseCost.derived?.credits ?? 0;
  const safeMult = Number.isFinite(wageMult) && wageMult > 0 ? wageMult : 1;
  const cost =
    baseCredits > 0 && Math.abs(safeMult - 1) > 1e-6
      ? {
          ...baseCost,
          derived: {
            ...baseCost.derived,
            credits: Math.max(1, Math.round(baseCredits * safeMult * 100) / 100),
          },
        }
      : baseCost;
  return { cost, buildTurns: ROAD_META[tier].buildTurns, material: 'steel' };
}

export function getHexUpgradeTurns(
  targetLevel: HexUpgradeLevel,
  _material: BuildMaterial = 'steel'
): number {
  return HEX_UPGRADE_TURNS[targetLevel];
}

export function getHalfResourceCost(cost: ResourceCost): ResourceCost {
  const raw: Partial<Record<RawResourceType, number>> = {};
  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      if (v && v > 0) {
        raw[k as RawResourceType] = Number((v * 0.5).toFixed(1));
      }
    }
  }
  const derived: Partial<Record<DerivedResourceType, number>> = {};
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      if (v && v > 0) {
        derived[k as DerivedResourceType] = Number((v * 0.5).toFixed(1));
      }
    }
  }
  return {
    raw: Object.keys(raw).length > 0 ? raw : undefined,
    derived: Object.keys(derived).length > 0 ? derived : undefined,
  };
}

export function getHexBuildingInvestedCost(b: HexBuilding): ResourceCost {
  if (b.investedCost) return b.investedCost;
  return multiplyResourceCost(
    HEX_BUILDING_DEFS[b.type].cost,
    BUILDING_COST_MULT * CUMULATIVE_HEX_LEVEL_MULT[b.level]
  );
}

export function getCityBuildingDemolishRefund(
  city: City,
  type: CityBuildingType,
  offset = 0
): ResourceCost {
  const arr = city.buildingCosts?.[type];
  const idx = arr ? arr.length - 1 - offset : -1;
  const base =
    idx >= 0 && arr
      ? arr[idx]
      : multiplyResourceCost(CITY_BUILDING_DEFS[type].cost, BUILDING_COST_MULT);
  return getHalfResourceCost(base);
}

// ============================================================
// Combat, Organization, Design, Recon, Supply & HQ Constants
// ============================================================

export interface ChassisOrgSpec {
  kind: 'personnel' | 'vehicle';
  fullSize: number;
  step: number;
  minFormSize: number;
  crewPerVehicle: number;
  cargoPerVehicle: number;
  softness: number;
  softDef: number;
  hardDef: number;
  recon: number;
  concealment: number;
  mv: number;
  range: number;
  foodPerTurn: number;
  fuelPerMove: number;
  ammoPerAttack: number;
  supplyCapacity: number;
  baseStepCost: ResourceCost;
}

export const UNIT_CHASSIS_LIST: UnitType[] = ['inf', 'tank', 'art', 'recon'];

export const UNIT_CHASSIS_ORG: Record<UnitType, ChassisOrgSpec> = {
  inf: {
    kind: 'personnel',
    fullSize: 500,
    step: 100,
    minFormSize: 300,
    crewPerVehicle: 0,
    cargoPerVehicle: 0,
    softness: 1.0,
    softDef: 4,
    hardDef: 3,
    recon: 1,
    concealment: 3,
    mv: 2,
    range: 1,
    foodPerTurn: 2,
    fuelPerMove: 0,
    ammoPerAttack: 4,
    supplyCapacity: 8,
    baseStepCost: { derived: { steel: 14, credits: 14 } },
  },
  tank: {
    kind: 'vehicle',
    fullSize: 50,
    step: 10,
    minFormSize: 30,
    crewPerVehicle: 6,
    cargoPerVehicle: 0,
    softness: 0.15,
    softDef: 3,
    hardDef: 5,
    recon: 1,
    concealment: 1,
    mv: 4,
    range: 1,
    foodPerTurn: 2,
    fuelPerMove: 3,
    ammoPerAttack: 6,
    supplyCapacity: 18,
    baseStepCost: { derived: { steel: 28, fuel: 8, credits: 28 } },
  },
  art: {
    kind: 'vehicle',
    fullSize: 50,
    step: 10,
    minFormSize: 30,
    crewPerVehicle: 6,
    cargoPerVehicle: 0,
    softness: 0.9,
    softDef: 1,
    hardDef: 1,
    recon: 0,
    concealment: 1,
    mv: 2,
    range: 2,
    foodPerTurn: 2,
    fuelPerMove: 2,
    ammoPerAttack: 8,
    supplyCapacity: 16,
    baseStepCost: { derived: { steel: 24, fuel: 5, credits: 24 } },
  },
  recon: {
    kind: 'vehicle',
    fullSize: 40,
    step: 10,
    minFormSize: 20,
    crewPerVehicle: 5,
    cargoPerVehicle: 0,
    softness: 0.8,
    softDef: 2,
    hardDef: 2,
    recon: 5,
    concealment: 2,
    mv: 5,
    range: 1,
    foodPerTurn: 1,
    fuelPerMove: 2,
    ammoPerAttack: 3,
    supplyCapacity: 14,
    baseStepCost: { derived: { steel: 16, fuel: 5, credits: 22 } },
  },
};

export interface VehicleWeaponSpec {
  tier: number;
  name: string;
  softAtk: number;
  hardAtk: number;
  penetration: number;
  extraCost: ResourceCost;
}

export const VEHICLE_WEAPON_TIERS: VehicleWeaponSpec[] = [
  { tier: 1, name: 'Автопушка 30 мм', softAtk: 4, hardAtk: 2, penetration: 15, extraCost: {} },
  {
    tier: 2,
    name: 'Средняя пушка 75 мм',
    softAtk: 5,
    hardAtk: 4,
    penetration: 30,
    extraCost: { derived: { steel: 4, credits: 8 } },
  },
  {
    tier: 3,
    name: 'Тяжёлое орудие 105 мм',
    softAtk: 6,
    hardAtk: 6,
    penetration: 55,
    extraCost: { derived: { steel: 8, hitech: 3, credits: 16 } },
  },
  {
    tier: 4,
    name: 'Гладкоствол 125 мм',
    softAtk: 7,
    hardAtk: 8,
    penetration: 85,
    extraCost: { derived: { steel: 13, hitech: 7, credits: 26 } },
  },
  {
    tier: 5,
    name: 'Рельсотрон / плазма',
    softAtk: 9,
    hardAtk: 11,
    penetration: 130,
    extraCost: { derived: { steel: 18, hitech: 14, credits: 40 } },
  },
];

export interface VehicleArmorSpec {
  tier: number;
  name: string;
  armor: number;
  hardDefBonus: number;
  softDefBonus: number;
  extraCost: ResourceCost;
}

export const VEHICLE_ARMOR_TIERS: VehicleArmorSpec[] = [
  { tier: 1, name: 'Лёгкая броня (10 мм)', armor: 10, hardDefBonus: 0, softDefBonus: 0, extraCost: {} },
  {
    tier: 2,
    name: 'Стальная броня (25 мм)',
    armor: 25,
    hardDefBonus: 1,
    softDefBonus: 0,
    extraCost: { derived: { steel: 5, credits: 6 } },
  },
  {
    tier: 3,
    name: 'Усиленная броня (50 мм)',
    armor: 50,
    hardDefBonus: 2,
    softDefBonus: 1,
    extraCost: { derived: { steel: 10, credits: 14 } },
  },
  {
    tier: 4,
    name: 'Композитная броня (90 мм)',
    armor: 90,
    hardDefBonus: 3,
    softDefBonus: 1,
    extraCost: { derived: { steel: 15, hitech: 5, credits: 24 } },
  },
  {
    tier: 5,
    name: 'Титано-керамика (140 мм)',
    armor: 140,
    hardDefBonus: 4,
    softDefBonus: 2,
    extraCost: { derived: { steel: 22, hitech: 10, credits: 36 } },
  },
];

export interface VehicleMobilitySpec {
  tier: number;
  name: string;
  mvBonus: number;
  fuelBonus: number;
  extraCost: ResourceCost;
}

export const VEHICLE_MOBILITY_TIERS: VehicleMobilitySpec[] = [
  { tier: 1, name: 'Базовый привод', mvBonus: 0, fuelBonus: 0, extraCost: {} },
  {
    tier: 2,
    name: 'Форсированный дизель',
    mvBonus: 1,
    fuelBonus: 1,
    extraCost: { derived: { fuel: 3, steel: 3, credits: 10 } },
  },
  {
    tier: 3,
    name: 'Газотурбинный ход',
    mvBonus: 2,
    fuelBonus: 2,
    extraCost: { derived: { fuel: 6, hitech: 5, credits: 20 } },
  },
];

export interface InfantryWeaponSpec {
  tier: number;
  name: string;
  softAtk: number;
  hardAtk: number;
  penetration: number;
  extraCost: ResourceCost;
}

export const INFANTRY_WEAPON_TIERS: InfantryWeaponSpec[] = [
  {
    tier: 0,
    name: 'Лёгкое стрелковое (ополчение)',
    softAtk: 3,
    hardAtk: 1,
    penetration: 5,
    extraCost: { derived: { steel: -2, credits: -4 } },
  },
  { tier: 1, name: 'Стандартное стрелковое', softAtk: 4, hardAtk: 1, penetration: 10, extraCost: {} },
  {
    tier: 2,
    name: 'Усиленное (пулемёты + РПГ)',
    softAtk: 6,
    hardAtk: 3,
    penetration: 25,
    extraCost: { derived: { steel: 3, credits: 8 } },
  },
  {
    tier: 3,
    name: 'Тяжёлое пехотное (АГС + ПТУР)',
    softAtk: 7,
    hardAtk: 6,
    penetration: 55,
    extraCost: { derived: { steel: 6, hitech: 4, credits: 16 } },
  },
  {
    tier: 4,
    name: 'Гаусс / плазменное пехотное',
    softAtk: 9,
    hardAtk: 8,
    penetration: 85,
    extraCost: { derived: { steel: 9, hitech: 9, credits: 26 } },
  },
];

export interface InfantryArmorSpec {
  tier: number;
  name: string;
  softArmor: number;
  softDefBonus: number;
  armor: number;
  softnessDelta: number;
  extraCost: ResourceCost;
}

export const INFANTRY_ARMOR_TIERS: InfantryArmorSpec[] = [
  { tier: 0, name: 'Без брони', softArmor: 0, softDefBonus: 0, armor: 0, softnessDelta: 0, extraCost: {} },
  {
    tier: 1,
    name: 'Каска и кираса',
    softArmor: 0.1,
    softDefBonus: 1,
    armor: 0,
    softnessDelta: 0,
    extraCost: { derived: { steel: 2, credits: 4 } },
  },
  {
    tier: 2,
    name: 'Бронежилет',
    softArmor: 0.2,
    softDefBonus: 2,
    armor: 0,
    softnessDelta: 0,
    extraCost: { derived: { steel: 4, credits: 8 } },
  },
  {
    tier: 3,
    name: 'Тяжёлый штурмовой комплект',
    softArmor: 0.3,
    softDefBonus: 4,
    armor: 5,
    softnessDelta: -0.05,
    extraCost: { derived: { steel: 7, hitech: 3, credits: 15 } },
  },
  {
    tier: 4,
    name: 'Экзоскелет / силовая броня',
    softArmor: 0.4,
    softDefBonus: 6,
    armor: 15,
    softnessDelta: -0.15,
    extraCost: { derived: { steel: 10, hitech: 8, credits: 24 } },
  },
];

export const STAGES_AT_FULL_AP = 4.5;
export const STAGE_LOSS_DEF = 0.1;
export const STAGE_LOSS_ATK = 0.07;
export const BREAK_REF_STAGES = 4;
export const BREAKTHROUGH_PENALTY = 0.35;

export const WOUNDED_RANGE: readonly [number, number] = [0.15, 0.35];
export const REPAIR_RANGE: readonly [number, number] = [0.25, 0.55];
export const CREW_SURVIVAL_RANGE: readonly [number, number] = [0.35, 0.65];

export const RESERVE_FOOD_MULT = 1.0;
export const RESERVE_MAX_POP_RATIO = 0.25;

export const HQ_LIMIT = 6;
export const HQ_MAX_ATTACHED = 6;
export const HQ_SURCHARGE: ResourceCost = { derived: { hitech: 15, credits: 120 } };

export const MORALE_CFG = {
  start: 60,
  max: 100,
  baseAtkDrop: 3,
  baseDefDrop: 2,
  lossScale: 25,
  failedAssaultPenalty: 3,
  routPenalty: 10,
  organizedWithdrawPenalty: 5,
  hqLossPenalty: 15,
  restSupply: 3,
  restCity: 6,
  hqAura: 5,
  emptyBufferPenalty: 2,
  recruitStepPenalty: 3,
  hungryReservePenalty: 5,
  moveDropPerMv: 0.5,
};

export const READINESS_CFG = {
  start: 50,
  max: 100,
  baseAtkDrop: 8,
  baseDefDrop: 4,
  lossScale: 20,
  failedAssaultPenalty: 5,
  routPenalty: 10,
  organizedWithdrawPenalty: 5,
  moveDropPerMv: 1.5,
  moveFloor: 10,
  disembarkPenalty: 10,
  restSupply: 5,
  restCity: 10,
  emptyBufferPenalty: 3,
  recruitStepPenalty: 3,
  refitPenalty: 15,
};

export const RECON_RADIUS: Record<UnitType, number> = {
  recon: 3,
  inf: 1,
  tank: 1,
  art: 0,
};

export const TERRAIN_CONCEAL_MULT: Record<TerrainType, number> = {
  0: 0.7,
  1: 0.85,
  2: 1.45,
  3: 1.25,
  4: 1.4,
  5: 0.75,
  6: 1.4,
  7: 0.9,
};

export const TERRAIN_ENTRENCH_BASE: Record<TerrainType, number> = {
  0: 0,
  1: 2,
  2: 4,
  3: 3,
  4: 2,
  5: 1,
  6: 2,
  7: 1,
};

export const CHASSIS_ENTRENCH_MULT: Record<UnitType, number> = {
  inf: 1.0,
  art: 0.5,
  tank: 0.25,
  recon: 0.25,
};

// ============================================================
// PropertyAsset Ownership Economy (Single Source of Truth)
// ============================================================

export const ASSET_UNITS_PER_LEGACY_LV1 = 10;
export const MAX_ASSET_UNITS = 1000;
export const RECYCLER_MAX_UNITS = 50;
export const ASSET_EXPAND_COOLDOWN_TURNS = 3;
export const STEEL_MILL_MIN_UNITS = 5;
export const SCALE_GROWTH_RATE = 0.5;
export const LOSS_DOWNSIZE_STEP = 10;
/** Grace period (turns after builtTurn) during which assets cannot be downsized or closed for losses. */
export const ASSET_LOSS_GRACE_TURNS = 8;
/** Max fraction of each private owner's investPool balance that loss_call may draw per turn. */
export const LOSS_CALL_MAX_POOL_SHARE_PER_TURN = 0.25;
/** Max consecutive operating losses funded by private investPool loss_call for non-protected assets. */
export const LOSS_CALL_MAX_STREAK = 5;
/** Energy ratio below which power plant construction/expansion takes priority over factory expansion. */
export const ENERGY_PRIORITY_RATIO_THRESHOLD = 0.95;
/** Minimum lastInputRatio required before steel_mill may be expanded. */
export const STEEL_MILL_EXPAND_MIN_INPUT_RATIO = 0.9;
/** Minimum turnsCover for iron/coal before steel_mill may be expanded. */
export const STEEL_RAW_DEFICIT_TURNS_COVER = 4;
/** Recent-turn window used to average steel consumption by construction and upgrades. */
export const STEEL_BUILD_DEMAND_HISTORY_TURNS = 5;
/** Tolerance (steel units/turn) for comparing sustainable steel_mill inflow with average build demand. */
export const STEEL_FLOW_DEFICIT_EPSILON = 0.05;
/** Minimal forecast steel build demand (units/turn) used to score a missing steel chain before history exists. */
export const STEEL_CHAIN_FORECAST_MIN_DEMAND = 1;
/** Price fraction of PRICE_MAX_MULT ceiling considered a severe goods deficit (bypasses steel_chain_priority). */
export const GOODS_CEILING_PRICE_RATIO = 0.95;
/** Minimum goods price vs base at which accumulated state goods surplus above reserve may be auto-sold during a deficit. */
export const GOODS_EMERGENCY_SALE_PRICE_MULT = 1.5;
export const INVEST_MIN_STEP_UNITS = 1;
export const INVEST_MAX_STEP_UNITS = 10;
/** Hard cap on idle investmentBufferCents, expressed in expansion step costs. */
export const INVEST_BUFFER_CAP_STEPS = 2;
/** Consecutive idle turns after which an unspent investmentBufferCents is returned to its owner(s). */
export const INVEST_BUFFER_IDLE_TIMEOUT_TURNS = 6;
/** Basis points representing 100% completion for staged asset constructions. */
export const ASSET_CONSTRUCTION_PROGRESS_BPS = 10_000;
/** Max simultaneously active private AI constructions per city (including pendingAssetOrders). */
export const MAX_ACTIVE_PRIVATE_CONSTRUCTIONS_PER_CITY = 2;
/** Consecutive turns without progress after which a private AI construction freezes (preserving progress). */
export const PRIVATE_CONSTRUCTION_STALL_FREEZE_TURNS = 12;
/** Consecutive turns a private AI construction may remain frozen_stalled/frozen_unprofitable before auto-cancel without refund. */
export const PRIVATE_CONSTRUCTION_FROZEN_AUTO_CANCEL_TURNS = 12;
/** Progress (basis points) below which a construction turn counts as stalled rather than resetting the stall counter. */
export const PRIVATE_CONSTRUCTION_PROGRESS_RESET_BPS = 200; // 2%
/** Turns of zero-input idleness before steel-chain loss protection is lifted. */
export const STEEL_CHAIN_IDLE_PROTECTION_TURNS = 2;
/** Consecutive zero-input turns after which an asset is automatically paused. */
export const ASSET_AUTO_PAUSE_IDLE_TURNS = 3;
/** Consecutive ready turns required before an auto-paused asset is resumed (hysteresis against flip-flop). */
export const ASSET_AUTO_RESUME_READY_TURNS = 2;
/** Minimum first installment share (basis points) required before private AI starts a staged construction (10%). */
export const PRIVATE_CONSTRUCTION_MIN_FIRST_INSTALLMENT_BPS = 1000;
/** Skip funding assets whose output stockpile is this many times above the city target. */
export const OVERPRODUCTION_STOCK_TARGET_MULT = 2;
export const PAYBACK_MAX_TURNS = 60;
export const PAYBACK_MIN_DIVIDEND_PER_UNIT_CENTS = 1;
export const DEFAULT_TAX_RATE_PCT = 0;
/** Per-turn road network upkeep per 1 road tier level, as a fraction of current worker wage per 1k workers. */
export const ROAD_UPKEEP_WORKER_WAGE_RATIO = 0.02;
export const DEFAULT_WAGE_CENTS_PER_1K_WORKERS = 1500; // 15 Cr per 1,000 workers
export const DEFAULT_SPECIALIST_WAGE_CENTS_PER_1K_SPECIALISTS = 2475; // 24.75 Cr per 1,000 specialists (1.65x worker baseline)
export const DEFAULT_PRIVATE_WAGE_CENTS_PER_1K_WORKERS = 1500; // 15 Cr per 1,000 workers (legacy private snapshot default)
export const MIN_WORKER_WAGE_CENTS_PER_1K = 500; // 5 Cr floor
export const MAX_WORKER_WAGE_CENTS_PER_1K = 20000; // 200 Cr cap
export const MIN_SPECIALIST_WAGE_CENTS_PER_1K = 500; // 5 Cr floor
export const MAX_SPECIALIST_WAGE_CENTS_PER_1K = 40000; // 400 Cr cap
export const WAGE_DEADZONE_PCT = 0.02; // ±2% net labor pressure deadzone before rates move
export const WAGE_MAX_STEP_PCT = 0.05; // dynamic wage adjustment cap per turn (5%)
export const WAGE_MAX_STEP_CENTS = 500; // dynamic wage adjustment absolute cap per turn (5 Cr)
export const WAGE_MANUAL_STEP_SMALL_CENTS = 100; // manual state wage step (1 Cr)
export const WAGE_MANUAL_STEP_LARGE_CENTS = 500; // manual state wage step (5 Cr)
export const LABOR_WAGE_SWITCH_CAP_PCT = 0.05; // max share of active workforce switching sector per turn due to wage gap (5%)
export const LABOR_WAGE_ELASTICITY = 2.0; // smooth exponent for % wage difference priority in labor allocation
export const LABOR_WAGE_WEIGHT_MIN = 0.15; // lower clamp for wage-based allocation weight (never 0%)
export const LABOR_WAGE_WEIGHT_MAX = 6.0; // upper clamp for wage-based allocation weight (never 100% monopoly)
/** Base subsistence (informal sector) income per 1,000 unemployed in integer cents (10 Cr / 1k). */
export const SUBSISTENCE_BASE_INCOME_CENTS_PER_1K = 1000;
/** Unemployed headcount accommodated per 1 remaining unit of ruins in the city region. */
export const SUBSISTENCE_CAPACITY_PER_RUIN_UNIT = 1;
/** Share of basic food/water minimum covered directly by each subsistence-covered unemployed person (0..1). */
export const SUBSISTENCE_SURVIVAL_COVERAGE = 0.6;
/** Share of free unemployed workers (beyond subsistence coverage) engaged in cottage/handicraft production. */
export const COTTAGE_FREE_UNEMPLOYED_LABOR_SHARE = 0.5;
/** Cottage/handicraft goods output per engaged worker per turn (lower than consumer_goods_factory labor efficiency). */
export const COTTAGE_GOODS_PER_WORKER = 0.004;
/** Iron consumed per 1 goods in cottage production (only one input route per turn: iron OR rare). */
export const COTTAGE_IRON_PER_GOODS = 0.25;
/** Rare resources consumed per 1 goods in cottage production (only one input route per turn: iron OR rare). */
export const COTTAGE_RARE_PER_GOODS = 0.12;
/** Synthetic fresh-output producer id prefix for assetless cottage output (routes sale proceeds to workers). */
export const COTTAGE_FRESH_ASSET_PREFIX = 'cottage:';
/** Share of market goods demand cottage production aims to cover when prices are above base. */
export const COTTAGE_GOODS_SCARCITY_TARGET_SHARE = 0.25;
/** Max small postpaid (credit) input purchase for cottage production when workers have no cash. */
export const COTTAGE_POSTPAID_MAX_CENTS = 2000;
export const TARGET_WORKING_BUFFER_TURNS = 1;
export const DEPLETION_COST_MULT_AT_ZERO = 1.5; // +150% expansion cost at 0% reserves
export const DEPLETION_ENERGY_MULT_AT_ZERO = 1.0; // +100% energy use at 0% reserves

export const PRICE_STEP_MAX_PCT = 0.05;
export const PRICE_STEP_MAX_CENTS = 5;

export interface SectorDef {
  sector: AssetSector;
  name: string;
  short: string;
  category: 'agriculture' | 'extractor' | 'scavenger' | 'energy' | 'logistics' | 'industry' | 'urban' | 'defense';
  priority: AssetPriority;
  isUrban: boolean;
  /** True for land/deposit/ruins sectors capped at 300..1000; false/null for urban sectors (no hex hardCap). */
  hasHexCap: boolean;
  depletable?: boolean;
  depositRequired?: RawResourceType;
  requiresForest?: boolean;
  requiresRuins?: boolean;
  requiresGlacier?: boolean;
  requiresWaterSource?: boolean;
  optimalUnits: number;
  starterUnits: number; // 10..20 units on opening a new hex
  setupCostCents: number; // expensive one-time hex opening cost
  baseUnitCostCents: number; // base cost per 1 unit on the U-curve
  distanceLogisticsFeeCentsPerHex: number;
  workersPerUnit: number; // integer workers required per 1 unit (10 units ≈ legacy lv1)
  energyNeedPerUnit: number;
  energyProdPerUnit: number;
  lisDemandPerUnit: number;
  lisGenPerUnit: number;
  outputResource: PhysicalResourceKey | null;
  outputPerUnit: number;
  /** Heat units supplied per unit per turn (urban heating service, no physical stockpile). */
  heatOutputPerUnit?: number;
  /** Direct forest hex timber consumed per unit per turn (wood_power / charcoal_kiln). */
  forestTimberPerUnit?: number;
  inputsPerUnit: Partial<Record<PhysicalResourceKey, number>>;
  /** Maintenance cost per unit per turn paid to citizens (repair labor/parts). */
  upkeepCentsPerUnit: number;
  /** Tariff revenue per unit per turn for non-market urban services (housing/health/safety/entertainment/logistics/storage). */
  serviceTariffCentsPerUnit?: number;
  /** Optional physical resource cost per 10 units for player opening/expansion. */
  steelPer10Units?: number;
  /** Optional electronics (hitech) cost per 10 units for player opening/expansion. */
  hitechPer10Units?: number;
  /** Housing capacity bonus per unit (only meaningful for `housing`). */
  housingCapacityPerUnit?: number;
  /** Optional link back to legacy icon/meta names. */
  iconKey: HexBuildingType | CityBuildingType;
}

export interface ClassStaffingMix {
  workers: number;
  specialists: number;
  elites: number;
}

/** Workforce class composition per sector (fractions sum to 1.0). */
export const DEFAULT_SECTOR_STAFFING: ClassStaffingMix = {
  workers: 0.78,
  specialists: 0.17,
  elites: 0.05,
};

export const SECTOR_STAFFING_OVERRIDES: Partial<Record<AssetSector, ClassStaffingMix>> = {
  farm: { workers: 0.88, specialists: 0.09, elites: 0.03 },
  water: { workers: 0.82, specialists: 0.14, elites: 0.04 },
  glacier_water: { workers: 0.76, specialists: 0.19, elites: 0.05 },
  wind_water: { workers: 0.80, specialists: 0.16, elites: 0.04 },
  iron: { workers: 0.84, specialists: 0.12, elites: 0.04 },
  coal: { workers: 0.84, specialists: 0.12, elites: 0.04 },
  oil: { workers: 0.74, specialists: 0.20, elites: 0.06 },
  rare: { workers: 0.68, specialists: 0.24, elites: 0.08 },
  uranium: { workers: 0.62, specialists: 0.28, elites: 0.10 },
  deep_extractor: { workers: 0.66, specialists: 0.25, elites: 0.09 },
  recycler: { workers: 0.82, specialists: 0.14, elites: 0.04 },
  wood_power: { workers: 0.78, specialists: 0.17, elites: 0.05 },
  charcoal_kiln: { workers: 0.85, specialists: 0.11, elites: 0.04 },
  coal_power: { workers: 0.74, specialists: 0.20, elites: 0.06 },
  solar_panel: { workers: 0.56, specialists: 0.34, elites: 0.10 },
  nuclear_plant: { workers: 0.38, specialists: 0.48, elites: 0.14 },
  steel_mill: { workers: 0.72, specialists: 0.21, elites: 0.07 },
  refinery: { workers: 0.65, specialists: 0.26, elites: 0.09 },
  biofuel_plant: { workers: 0.70, specialists: 0.22, elites: 0.08 },
  ammo_plant: { workers: 0.68, specialists: 0.24, elites: 0.08 },
  hitech_fab: { workers: 0.32, specialists: 0.52, elites: 0.16 },
  consumer_goods_factory: { workers: 0.72, specialists: 0.22, elites: 0.06 },
  truck_station: { workers: 0.78, specialists: 0.17, elites: 0.05 },
  depot: { workers: 0.74, specialists: 0.20, elites: 0.06 },
  city_logistics: { workers: 0.65, specialists: 0.27, elites: 0.08 },
  warehouse: { workers: 0.80, specialists: 0.16, elites: 0.04 },
  housing: { workers: 0.62, specialists: 0.30, elites: 0.08 },
  hospital: { workers: 0.35, specialists: 0.52, elites: 0.13 },
  security_hq: { workers: 0.58, specialists: 0.32, elites: 0.10 },
  entertainment_hub: { workers: 0.55, specialists: 0.33, elites: 0.12 },
  heating_plant: { workers: 0.68, specialists: 0.25, elites: 0.07 },
  outpost: { workers: 0.70, specialists: 0.22, elites: 0.08 },
};

export function getSectorStaffingMix(sector: AssetSector): ClassStaffingMix {
  return SECTOR_STAFFING_OVERRIDES[sector] ?? DEFAULT_SECTOR_STAFFING;
}

/** Relative wage multipliers per class (workers = 1.0 baseline). */
export const CLASS_WAGE_MULT: Record<'workers' | 'specialists' | 'elites', number> = {
  workers: 1.0,
  specialists: 1.65,
  elites: 2.8,
};

/** Differentiated per-1,000-headcount consumption multipliers relative to base pop demand. */
export const CLASS_BASKET_MULT: Record<
  'workers' | 'specialists' | 'elites',
  {
    food: number;
    water: number;
    heat: number;
    fuel: number;
    goodsPer1k: number;
    hitechPer1k: number;
    usesHousing: boolean;
    hospitalMult: number;
    securityMult: number;
    entertainmentMult: number;
    extraGoods: Array<{ resource: PhysicalResourceKey; weight: number }>;
  }
> = {
  workers: {
    food: 1.0,
    water: 1.0,
    heat: 1.0,
    fuel: 0.35,
    goodsPer1k: 0.2,
    hitechPer1k: 0,
    usesHousing: false,
    hospitalMult: 0.4,
    securityMult: 0.4,
    entertainmentMult: 0.3,
    extraGoods: [
      { resource: 'goods', weight: 0.45 },
      { resource: 'food', weight: 0.30 },
      { resource: 'water', weight: 0.10 },
      { resource: 'fuel', weight: 0.15 },
    ],
  },
  specialists: {
    food: 1.25,
    water: 1.25,
    heat: 1.2,
    fuel: 1.15,
    goodsPer1k: 0.45,
    hitechPer1k: 0.12,
    usesHousing: true,
    hospitalMult: 1.35,
    securityMult: 1.25,
    entertainmentMult: 1.4,
    extraGoods: [
      { resource: 'goods', weight: 0.45 },
      { resource: 'hitech', weight: 0.25 },
      { resource: 'fuel', weight: 0.15 },
      { resource: 'food', weight: 0.15 },
    ],
  },
  elites: {
    food: 2.6,
    water: 2.4,
    heat: 2.2,
    fuel: 3.0,
    goodsPer1k: 1.0,
    hitechPer1k: 0.45,
    usesHousing: false,
    hospitalMult: 3.2,
    securityMult: 3.0,
    entertainmentMult: 3.6,
    extraGoods: [
      { resource: 'goods', weight: 0.40 },
      { resource: 'hitech', weight: 0.25 },
      { resource: 'fuel', weight: 0.15 },
      { resource: 'rare', weight: 0.10 },
      { resource: 'food', weight: 0.10 },
    ],
  },
};

export const SOCIAL_CLASS_LABELS: Record<'workers' | 'specialists' | 'elites', string> = {
  workers: 'Рабочие',
  specialists: 'Специалисты',
  elites: 'Элиты',
};

export const OWNER_LABELS: Record<'state' | 'workers' | 'specialists' | 'elites', string> = {
  state: 'Гос.',
  workers: 'Раб.',
  specialists: 'Спец.',
  elites: 'Элит.',
};


export interface RecyclerUnitOutputs {
  steel: number;
  iron: number;
  fuel: number;
  rare: number;
  water: number;
  food: number;
  hitech: number;
  credits: number;
}

export const RECYCLER_PHYSICAL_KEYS = [
  'steel',
  'iron',
  'fuel',
  'rare',
  'water',
  'food',
  'hitech',
] as const;

/** Concrete per-unit, per-turn output of each resource from recycler (manually tunable). */
export const RECYCLER_OUTPUT_PER_UNIT: RecyclerUnitOutputs = {
  steel: 0.25,
  iron: 0.5,
  fuel: 0.55,
  rare: 0.18,
  water: 1.6,
  food: 0.07,
  hitech: 0.06,
  credits: 1.15,
};

/**
 * Ruin stockpile depletion per 1 produced unit of each resource.
 * 1.0 = 1:1 extraction; >1 depletes faster than produced; <1 stretches limited ruin stocks; 0 = non-depleting.
 */
export const RECYCLER_RUIN_DEPLETION_PER_OUTPUT: RecyclerUnitOutputs = {
  steel: 4.0,
  iron: 1.0,
  fuel: 1.0,
  rare: 1.0,
  water: 0.045,
  food: 1.0,
  hitech: 1.0,
  credits: 1.0,
};
/** Multiplier applied to base unit expansion cost in credits. */
export const ASSET_EXPAND_BASE_COST_MULT = 3;
/** Multiplier applied to initial hex/asset opening credit costs (setup, starter pack, logistics fee). */
export const ASSET_OPEN_COST_MULT = 1;
/** Multiplier applied to steel (and construction materials) when opening a new asset from scratch. */
export const ASSET_OPEN_STEEL_MULT = 2.5;
/** Target safety margin for pre-turn-1 full-chain starting economy balancing (+5%). */
export const STARTING_BALANCE_BUFFER_MULT = 1.05;
/** Hard iteration cap for the pre-turn-1 starting economy convergence loop. */
export const STARTING_BALANCE_MAX_ITERATIONS = 12;
/** Turns of produced physical goods seeded into city warehouses by the starting economy balance. */
export const STARTING_BALANCE_STOCK_TURNS = 5;
/** Starting consumer goods kept in the state warehouse reserve for each player faction. */
export const STARTING_STATE_GOODS_RESERVE = 20;
/** Moderate starting consumer goods seeded onto the private market so early turns do not instantly collapse. */
export const STARTING_PRIVATE_GOODS_STOCK = 20;
/** Whether to gift a free starter consumer_goods_factory on Turn 1 (disabled by default so private AI opens it). */
export const SEED_STARTING_CONSUMER_GOODS_FACTORY = false;
/** Survival-only starting bounds for player cities (food & water kept tight: 95%-110% of demand). */
export const STARTING_SURVIVAL_MIN_RATIO = 0.95;
export const STARTING_SURVIVAL_TARGET_RATIO = 1.02;
export const STARTING_SURVIVAL_MAX_RATIO = 1.1;

/** Forest hex timber reserves: edge ~5,000, average ~10,000, interior up to 3x (15,000). */
export const FOREST_BASE_TIMBER = 5000;
export const FOREST_INTERIOR_MAX_MULT = 3;
/** Per-turn forest regeneration as a fraction of forestMaxTimber (only when current > 0). */
export const FOREST_REGEN_PCT = 0.005;

export const SECTOR_DEFS: Record<AssetSector, SectorDef> = {
  // ---- Priority 1: Vital ----
  farm: {
    sector: 'farm',
    name: 'Агроферма',
    short: 'Фер',
    category: 'agriculture',
    priority: 1,
    isUrban: false,
    hasHexCap: true,
    optimalUnits: 120,
    starterUnits: 15,
    setupCostCents: 22000,
    baseUnitCostCents: 1800,
    distanceLogisticsFeeCentsPerHex: 5000,
    workersPerUnit: 225,
    energyNeedPerUnit: 0.2,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.9,
    lisGenPerUnit: 0,
    outputResource: 'food',
    outputPerUnit: 3.4,
    inputsPerUnit: { steel: 0.04, water: 0.4 },
    upkeepCentsPerUnit: 18,
    steelPer10Units: 100,
    iconKey: 'farm',
  },
  water: {
    sector: 'water',
    name: 'Водокачка',
    short: 'H2O',
    category: 'extractor',
    priority: 1,
    isUrban: false,
    hasHexCap: true,
    depletable: false,
    requiresWaterSource: true,
    optimalUnits: 100,
    starterUnits: 15,
    setupCostCents: 20000,
    baseUnitCostCents: 1700,
    distanceLogisticsFeeCentsPerHex: 4500,
    workersPerUnit: 210,
    energyNeedPerUnit: 0.2,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.7,
    lisGenPerUnit: 0,
    outputResource: 'water',
    outputPerUnit: 4.0,
    inputsPerUnit: { steel: 0.04 },
    upkeepCentsPerUnit: 16,
    steelPer10Units: 80,
    iconKey: 'water_pump',
  },
  glacier_water: {
    sector: 'glacier_water',
    name: 'Ледниковая водокачка',
    short: 'Лед',
    category: 'extractor',
    priority: 1,
    isUrban: false,
    hasHexCap: true,
    requiresGlacier: true,
    optimalUnits: 90,
    starterUnits: 15,
    setupCostCents: 24000,
    baseUnitCostCents: 1900,
    distanceLogisticsFeeCentsPerHex: 6000,
    workersPerUnit: 225,
    energyNeedPerUnit: 0.25,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.8,
    lisGenPerUnit: 0,
    outputResource: 'water',
    outputPerUnit: 3.8,
    inputsPerUnit: { steel: 0.04 },
    upkeepCentsPerUnit: 20,
    steelPer10Units: 100,
    iconKey: 'glacier_water_pump',
  },
  wind_water: {
    sector: 'wind_water',
    name: 'Ветроуловитель',
    short: 'Ветр',
    category: 'extractor',
    priority: 1,
    isUrban: false,
    hasHexCap: true,
    optimalUnits: 80,
    starterUnits: 12,
    setupCostCents: 18000,
    baseUnitCostCents: 1800,
    distanceLogisticsFeeCentsPerHex: 4000,
    workersPerUnit: 180,
    energyNeedPerUnit: 0.15,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.6,
    lisGenPerUnit: 0,
    outputResource: 'water',
    outputPerUnit: 2.5,
    inputsPerUnit: { steel: 0.04 },
    upkeepCentsPerUnit: 14,
    steelPer10Units: 80,
    iconKey: 'wind_catcher',
  },
  housing: {
    sector: 'housing',
    name: 'Жилой массив',
    short: 'Жил',
    category: 'urban',
    priority: 1,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 100,
    starterUnits: 2,
    setupCostCents: 0,
    baseUnitCostCents: 3200,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 60,
    energyNeedPerUnit: 0.35,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0,
    lisGenPerUnit: 0,
    outputResource: null,
    outputPerUnit: 0,
    inputsPerUnit: { goods: 0.04 },
    upkeepCentsPerUnit: 22,
    serviceTariffCentsPerUnit: 300,
    housingCapacityPerUnit: 2500,
    steelPer10Units: 240,
    iconKey: 'housing',
  },
  hospital: {
    sector: 'hospital',
    name: 'Госпиталь',
    short: 'Мед',
    category: 'urban',
    priority: 1,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 60,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 2400,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 188,
    energyNeedPerUnit: 0.2,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0,
    lisGenPerUnit: 0,
    outputResource: null,
    outputPerUnit: 0,
    inputsPerUnit: { goods: 0.04 },
    upkeepCentsPerUnit: 28,
    serviceTariffCentsPerUnit: 350,
    steelPer10Units: 120,
    iconKey: 'hospital',
  },
  security_hq: {
    sector: 'security_hq',
    name: 'Полиция',
    short: 'Без',
    category: 'urban',
    priority: 1,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 60,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 2200,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 188,
    energyNeedPerUnit: 0.1,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0,
    lisGenPerUnit: 0,
    outputResource: null,
    outputPerUnit: 0,
    inputsPerUnit: { goods: 0.04 },
    upkeepCentsPerUnit: 24,
    serviceTariffCentsPerUnit: 250,
    steelPer10Units: 120,
    iconKey: 'security_hq',
  },

  heating_plant: {
    sector: 'heating_plant',
    name: 'Теплоцентраль',
    short: 'Теп',
    category: 'urban',
    priority: 1,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 80,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 2600,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 105,
    energyNeedPerUnit: 0.25,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0,
    lisGenPerUnit: 0,
    outputResource: null,
    outputPerUnit: 0,
    heatOutputPerUnit: 0.45,
    inputsPerUnit: { goods: 0.05 },
    upkeepCentsPerUnit: 22,
    serviceTariffCentsPerUnit: 300,
    steelPer10Units: 180,
    iconKey: 'coal_power',
  },

  // ---- Priority 2: Energy & Logistics ----
  wood_power: {
    sector: 'wood_power',
    name: 'Дровяная ТЭС',
    short: 'ДТЭ',
    category: 'energy',
    priority: 2,
    isUrban: false,
    hasHexCap: false,
    requiresForest: true,
    optimalUnits: 90,
    starterUnits: 10,
    setupCostCents: 18000,
    baseUnitCostCents: 2000,
    distanceLogisticsFeeCentsPerHex: 4500,
    workersPerUnit: 150,
    energyNeedPerUnit: 0,
    energyProdPerUnit: 1.4,
    lisDemandPerUnit: 0.4,
    lisGenPerUnit: 0,
    outputResource: null,
    outputPerUnit: 0,
    forestTimberPerUnit: 0.65,
    inputsPerUnit: { steel: 0.04, water: 0.15 },
    upkeepCentsPerUnit: 20,
    serviceTariffCentsPerUnit: Math.round(ENERGY_TARIFF_PRICE * 100 * 1.4),
    steelPer10Units: 140,
    iconKey: 'wood_power',
  },
  coal_power: {
    sector: 'coal_power',
    name: 'Угольная ТЭС',
    short: 'ТЭС',
    category: 'energy',
    priority: 2,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 120,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 2600,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 165,
    energyNeedPerUnit: 0,
    energyProdPerUnit: 2.2,
    lisDemandPerUnit: 0.6,
    lisGenPerUnit: 0,
    outputResource: null,
    outputPerUnit: 0,
    inputsPerUnit: { steel: 0.04, coal: 0.75, water: 0.3 },
    upkeepCentsPerUnit: 24,
    serviceTariffCentsPerUnit: Math.round(ENERGY_TARIFF_PRICE * 100 * 2.2),
    steelPer10Units: 220,
    iconKey: 'coal_power',
  },
  nuclear_plant: {
    sector: 'nuclear_plant',
    name: 'Атомная станция',
    short: 'АЭС',
    category: 'energy',
    priority: 2,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 100,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 6000,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 195,
    energyNeedPerUnit: 0,
    energyProdPerUnit: 4.8,
    lisDemandPerUnit: 0.9,
    lisGenPerUnit: 0,
    outputResource: null,
    outputPerUnit: 0,
    inputsPerUnit: { steel: 0.04, uranium: 0.55, water: 1.1 },
    upkeepCentsPerUnit: 60,
    serviceTariffCentsPerUnit: Math.round(ENERGY_TARIFF_PRICE * 100 * 4.8),
    steelPer10Units: 480,
    iconKey: 'nuclear_plant',
  },
  solar_panel: {
    sector: 'solar_panel',
    name: 'Солнечные панели',
    short: 'СЭС',
    category: 'energy',
    priority: 2,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 120,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 5000,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 45,
    energyNeedPerUnit: 0,
    energyProdPerUnit: 0.95,
    lisDemandPerUnit: 0.3,
    lisGenPerUnit: 0,
    outputResource: null,
    outputPerUnit: 0,
    inputsPerUnit: { steel: 0.04 },
    upkeepCentsPerUnit: 12,
    serviceTariffCentsPerUnit: Math.round(ENERGY_TARIFF_PRICE * 100 * 0.95),
    steelPer10Units: 160,
    hitechPer10Units: 160,
    iconKey: 'solar_panel',
  },
  city_logistics: {
    sector: 'city_logistics',
    name: 'Логистический терминал',
    short: 'Тер',
    category: 'logistics',
    priority: 2,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 80,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 2400,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 188,
    energyNeedPerUnit: 0.1,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0,
    lisGenPerUnit: 8.5,
    outputResource: null,
    outputPerUnit: 0,
    inputsPerUnit: { goods: 0.05 },
    upkeepCentsPerUnit: 22,
    serviceTariffCentsPerUnit: Math.round(LOGISTICS_TARIFF_PRICE * 100 * 8.5),
    steelPer10Units: 160,
    iconKey: 'city_logistics',
  },
  warehouse: {
    sector: 'warehouse',
    name: 'Складской комплекс',
    short: 'Скл',
    category: 'logistics',
    priority: 2,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 80,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 1800,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 188,
    energyNeedPerUnit: 0.1,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0,
    lisGenPerUnit: 0,
    outputResource: null,
    outputPerUnit: 0,
    inputsPerUnit: { goods: 0.03 },
    upkeepCentsPerUnit: 18,
    serviceTariffCentsPerUnit: 240,
    steelPer10Units: 100,
    iconKey: 'warehouse',
  },
  truck_station: {
    sector: 'truck_station',
    name: 'Автобаза',
    short: 'Лог',
    category: 'logistics',
    priority: 2,
    isUrban: false,
    hasHexCap: false,
    optimalUnits: 100,
    starterUnits: 10,
    setupCostCents: 16000,
    baseUnitCostCents: 2300,
    distanceLogisticsFeeCentsPerHex: 4000,
    workersPerUnit: 165,
    energyNeedPerUnit: 0.2,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0,
    lisGenPerUnit: 9.5,
    outputResource: null,
    outputPerUnit: 0,
    inputsPerUnit: { steel: 0.04, fuel: 0.025 },
    upkeepCentsPerUnit: 22,
    serviceTariffCentsPerUnit: Math.round(LOGISTICS_TARIFF_PRICE * 100 * 9.5),
    steelPer10Units: 160,
    iconKey: 'truck_station',
  },
  depot: {
    sector: 'depot',
    name: 'Склад снабжения',
    short: 'Депо',
    category: 'logistics',
    priority: 2,
    isUrban: false,
    hasHexCap: false,
    optimalUnits: 80,
    starterUnits: 10,
    setupCostCents: 15000,
    baseUnitCostCents: 2000,
    distanceLogisticsFeeCentsPerHex: 3500,
    workersPerUnit: 150,
    energyNeedPerUnit: 0.1,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0,
    lisGenPerUnit: 4.0,
    outputResource: null,
    outputPerUnit: 0,
    inputsPerUnit: { steel: 0.04 },
    upkeepCentsPerUnit: 18,
    serviceTariffCentsPerUnit: Math.round(LOGISTICS_TARIFF_PRICE * 100 * 4.0),
    steelPer10Units: 120,
    iconKey: 'depot',
  },

  // ---- Priority 3: Raw extraction & scavenging ----
  charcoal_kiln: {
    sector: 'charcoal_kiln',
    name: 'Углежог',
    short: 'Угж',
    category: 'industry',
    priority: 3,
    isUrban: false,
    hasHexCap: false,
    requiresForest: true,
    optimalUnits: 80,
    starterUnits: 10,
    setupCostCents: 18000,
    baseUnitCostCents: 1800,
    distanceLogisticsFeeCentsPerHex: 4500,
    workersPerUnit: 210,
    energyNeedPerUnit: 0.05,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.7,
    lisGenPerUnit: 0,
    outputResource: 'coal',
    outputPerUnit: 2.2,
    forestTimberPerUnit: 1.2,
    inputsPerUnit: { steel: 0.04 },
    upkeepCentsPerUnit: 16,
    steelPer10Units: 80,
    iconKey: 'charcoal_kiln',
  },
  iron: {
    sector: 'iron',
    name: 'Железный рудник',
    short: 'Fe',
    category: 'extractor',
    priority: 3,
    isUrban: false,
    hasHexCap: true,
    depletable: true,
    depositRequired: 'iron',
    optimalUnits: 120,
    starterUnits: 15,
    setupCostCents: 26000,
    baseUnitCostCents: 2100,
    distanceLogisticsFeeCentsPerHex: 6500,
    workersPerUnit: 300,
    energyNeedPerUnit: 0.3,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.9,
    lisGenPerUnit: 0,
    outputResource: 'iron',
    outputPerUnit: 2.8,
    inputsPerUnit: { steel: 0.04 },
    upkeepCentsPerUnit: 24,
    steelPer10Units: 120,
    iconKey: 'iron_mine',
  },
  coal: {
    sector: 'coal',
    name: 'Угольная шахта',
    short: 'C',
    category: 'extractor',
    priority: 3,
    isUrban: false,
    hasHexCap: true,
    depletable: true,
    depositRequired: 'coal',
    optimalUnits: 120,
    starterUnits: 15,
    setupCostCents: 25000,
    baseUnitCostCents: 2100,
    distanceLogisticsFeeCentsPerHex: 6500,
    workersPerUnit: 300,
    energyNeedPerUnit: 0.22,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.85,
    lisGenPerUnit: 0,
    outputResource: 'coal',
    outputPerUnit: 3.4,
    inputsPerUnit: { steel: 0.04 },
    upkeepCentsPerUnit: 22,
    steelPer10Units: 120,
    iconKey: 'coal_mine',
  },
  oil: {
    sector: 'oil',
    name: 'Нефтяная вышка',
    short: 'Oil',
    category: 'extractor',
    priority: 3,
    isUrban: false,
    hasHexCap: true,
    depletable: true,
    depositRequired: 'oil',
    optimalUnits: 100,
    starterUnits: 12,
    setupCostCents: 32000,
    baseUnitCostCents: 2900,
    distanceLogisticsFeeCentsPerHex: 7500,
    workersPerUnit: 285,
    energyNeedPerUnit: 0.32,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 1.0,
    lisGenPerUnit: 0,
    outputResource: 'oil',
    outputPerUnit: 3.1,
    inputsPerUnit: { steel: 0.04 },
    upkeepCentsPerUnit: 30,
    steelPer10Units: 180,
    iconKey: 'oil_derrick',
  },
  rare: {
    sector: 'rare',
    name: 'Карьер редкозёмов',
    short: 'La',
    category: 'extractor',
    priority: 3,
    isUrban: false,
    hasHexCap: true,
    depletable: true,
    depositRequired: 'rare',
    optimalUnits: 80,
    starterUnits: 10,
    setupCostCents: 40000,
    baseUnitCostCents: 3800,
    distanceLogisticsFeeCentsPerHex: 9000,
    workersPerUnit: 315,
    energyNeedPerUnit: 0.4,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.9,
    lisGenPerUnit: 0,
    outputResource: 'rare',
    outputPerUnit: 2.0,
    inputsPerUnit: { steel: 0.04 },
    upkeepCentsPerUnit: 38,
    steelPer10Units: 240,
    iconKey: 'rare_mine',
  },
  uranium: {
    sector: 'uranium',
    name: 'Урановый рудник',
    short: 'U',
    category: 'extractor',
    priority: 3,
    isUrban: false,
    hasHexCap: true,
    depletable: true,
    depositRequired: 'uranium',
    optimalUnits: 70,
    starterUnits: 10,
    setupCostCents: 46000,
    baseUnitCostCents: 4600,
    distanceLogisticsFeeCentsPerHex: 10000,
    workersPerUnit: 330,
    energyNeedPerUnit: 0.5,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.9,
    lisGenPerUnit: 0,
    outputResource: 'uranium',
    outputPerUnit: 1.5,
    inputsPerUnit: { steel: 0.04 },
    upkeepCentsPerUnit: 45,
    steelPer10Units: 320,
    iconKey: 'uranium_mine',
  },
  deep_extractor: {
    sector: 'deep_extractor',
    name: 'Глубинный экстрактор',
    short: '∞',
    category: 'extractor',
    priority: 3,
    isUrban: false,
    hasHexCap: false,
    optimalUnits: 60,
    starterUnits: 10,
    setupCostCents: 90000,
    baseUnitCostCents: 12000,
    distanceLogisticsFeeCentsPerHex: 9000,
    workersPerUnit: 330,
    energyNeedPerUnit: 1.1,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 1.2,
    lisGenPerUnit: 0,
    outputResource: 'iron',
    outputPerUnit: 2.4,
    inputsPerUnit: { steel: 0.04 },
    upkeepCentsPerUnit: 90,
    steelPer10Units: 400,
    hitechPer10Units: 400,
    iconKey: 'deep_extractor',
  },
  recycler: {
    sector: 'recycler',
    name: 'Утилизаторы руин',
    short: 'Утл',
    category: 'scavenger',
    priority: 3,
    isUrban: false,
    hasHexCap: true,
    depletable: true,
    requiresRuins: true,
    optimalUnits: 60,
    starterUnits: 12,
    setupCostCents: 16000,
    baseUnitCostCents: 1600,
    distanceLogisticsFeeCentsPerHex: 4000,
    workersPerUnit: 225,
    energyNeedPerUnit: 0,
    energyProdPerUnit: 0.5,
    lisDemandPerUnit: 0.6,
    lisGenPerUnit: 0,
    outputResource: null,
    outputPerUnit: 3.0,
    heatOutputPerUnit: 0.45,
    inputsPerUnit: {},
    upkeepCentsPerUnit: 14,
    serviceTariffCentsPerUnit: 300,
    steelPer10Units: 40,
    iconKey: 'recycler',
  },

  // ---- Priority 4: Processing ----
  steel_mill: {
    sector: 'steel_mill',
    name: 'Сталелитейный завод',
    short: 'Стл',
    category: 'industry',
    priority: 4,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 110,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 3100,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 225,
    energyNeedPerUnit: 0.4,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.9,
    lisGenPerUnit: 0,
    outputResource: 'steel',
    outputPerUnit: 2.8,
    inputsPerUnit: { iron: 1.4, coal: 0.65 },
    upkeepCentsPerUnit: 32,
    steelPer10Units: 160,
    iconKey: 'steel_mill',
  },
  refinery: {
    sector: 'refinery',
    name: 'НПЗ',
    short: 'НПЗ',
    category: 'industry',
    priority: 4,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 100,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 3600,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 225,
    energyNeedPerUnit: 0.3,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.9,
    lisGenPerUnit: 0,
    outputResource: 'fuel',
    outputPerUnit: 3.0,
    inputsPerUnit: { steel: 0.04, oil: 1.5, water: 0.35 },
    upkeepCentsPerUnit: 35,
    steelPer10Units: 240,
    iconKey: 'refinery',
  },
  biofuel_plant: {
    sector: 'biofuel_plant',
    name: 'Биотопливный завод',
    short: 'Био',
    category: 'industry',
    priority: 4,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 80,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 2700,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 225,
    energyNeedPerUnit: 0.3,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.9,
    lisGenPerUnit: 0,
    outputResource: 'fuel',
    outputPerUnit: 2.0,
    inputsPerUnit: { steel: 0.04, food: 1.5 },
    upkeepCentsPerUnit: 25,
    steelPer10Units: 160,
    iconKey: 'biofuel_plant',
  },
  ammo_plant: {
    sector: 'ammo_plant',
    name: 'Оружейный завод',
    short: 'БП',
    category: 'industry',
    priority: 4,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 80,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 2900,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 225,
    energyNeedPerUnit: 0.3,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.9,
    lisGenPerUnit: 0,
    outputResource: 'ammo',
    outputPerUnit: 1.6,
    inputsPerUnit: { steel: 0.75 },
    upkeepCentsPerUnit: 26,
    steelPer10Units: 180,
    iconKey: 'ammo_plant',
  },
  hitech_fab: {
    sector: 'hitech_fab',
    name: 'Завод электроники',
    short: 'HT',
    category: 'industry',
    priority: 4,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 90,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 4200,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 188,
    energyNeedPerUnit: 0.4,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.9,
    lisGenPerUnit: 0,
    outputResource: 'hitech',
    outputPerUnit: 1.7,
    inputsPerUnit: { steel: 0.04, rare: 1.1, oil: 0.7 },
    upkeepCentsPerUnit: 40,
    steelPer10Units: 280,
    iconKey: 'hitech_fab',
  },
  consumer_goods_factory: {
    sector: 'consumer_goods_factory',
    name: 'Фабрика товаров',
    short: 'Тов',
    category: 'industry',
    priority: 4,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 90,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 2400,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 180,
    energyNeedPerUnit: 0.3,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.8,
    lisGenPerUnit: 0,
    outputResource: 'goods',
    outputPerUnit: 2.0,
    inputsPerUnit: { steel: 0.65 },
    upkeepCentsPerUnit: 22,
    steelPer10Units: 140,
    iconKey: 'consumer_goods_factory',
  },

  // ---- Priority 5: Services & Defense ----
  entertainment_hub: {
    sector: 'entertainment_hub',
    name: 'Культурный центр',
    short: 'Кул',
    category: 'urban',
    priority: 5,
    isUrban: true,
    hasHexCap: false,
    optimalUnits: 60,
    starterUnits: 10,
    setupCostCents: 0,
    baseUnitCostCents: 2000,
    distanceLogisticsFeeCentsPerHex: 0,
    workersPerUnit: 188,
    energyNeedPerUnit: 0.2,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0,
    lisGenPerUnit: 0,
    outputResource: null,
    outputPerUnit: 0,
    inputsPerUnit: { goods: 0.04 },
    upkeepCentsPerUnit: 20,
    serviceTariffCentsPerUnit: 280,
    steelPer10Units: 100,
    iconKey: 'entertainment_hub',
  },
  outpost: {
    sector: 'outpost',
    name: 'Пограничный форпост',
    short: 'Фрп',
    category: 'defense',
    priority: 5,
    isUrban: false,
    hasHexCap: false,
    optimalUnits: 30,
    starterUnits: 10,
    setupCostCents: 18000,
    baseUnitCostCents: 2000,
    distanceLogisticsFeeCentsPerHex: 3000,
    workersPerUnit: 120,
    energyNeedPerUnit: 0,
    energyProdPerUnit: 0,
    lisDemandPerUnit: 0.3,
    lisGenPerUnit: 0,
    outputResource: null,
    outputPerUnit: 0,
    inputsPerUnit: { steel: 0.04 },
    upkeepCentsPerUnit: 18,
    serviceTariffCentsPerUnit: 170,
    steelPer10Units: 100,
    iconKey: 'outpost',
  },
};

export const ASSET_SECTOR_LIST: AssetSector[] = Object.keys(SECTOR_DEFS) as AssetSector[];

/** Dynamic housing bonus from remaining ruins in a city region: 1 housing per 2 ruin units. */
export function computeRuinsHousingCapacityBonus(ruinsRemaining: number): number {
  if (!Number.isFinite(ruinsRemaining) || ruinsRemaining <= 0) return 0;
  return Math.floor(ruinsRemaining / CITY_HOUSING_RUINS_DIVISOR);
}

/** Base city housing + housing asset units + dynamic ruins bonus. */
export function computeCityHousingCap(housingUnits: number, ruinsRemaining: number): number {
  const units = Math.max(0, Math.trunc(Number.isFinite(housingUnits) ? housingUnits : 0));
  const perUnit = SECTOR_DEFS.housing.housingCapacityPerUnit ?? 2500;
  return Math.round(
    BASE_CITY_HOUSING_CAP + units * perUnit + computeRuinsHousingCapacityBonus(ruinsRemaining)
  );
}

/** Total remaining ruins units across all tiles belonging to a city region. */
export function computeCityRegionRuinsRemaining(
  state: Pick<GameState, 'tiles'>,
  city: Pick<City, 'id' | 'x' | 'y'>
): number {
  let total = 0;
  for (const tile of state.tiles) {
    if (tile.regionCityId !== city.id && !(tile.x === city.x && tile.y === city.y)) continue;
    const r = tile.ruins;
    if (!r) continue;
    total +=
      Math.max(0, r.credits ?? 0) +
      Math.max(0, r.steel ?? 0) +
      Math.max(0, r.iron ?? 0) +
      Math.max(0, r.fuel ?? 0) +
      Math.max(0, r.rare ?? 0) +
      Math.max(0, r.water ?? 0) +
      Math.max(0, r.food ?? 0) +
      Math.max(0, r.hitech ?? 0);
  }
  return total;
}

/**
 * Base per-turn spoilage rate as a fraction of on-hand stock.
 * Food spoils noticeably; metals/steel and all unlisted resources default to 0.
 */
export const RESOURCE_SPOILAGE_RATE_PER_TURN: Partial<Record<PhysicalResourceKey, number>> = {
  food: 0.05,
  iron: 0,
  steel: 0,
};

export const DEFAULT_SPOILAGE_MULTIPLIER = 1;

export function getBaseResourceSpoilageRate(resource: PhysicalResourceKey): number {
  if (resource === 'iron' || resource === 'steel') return 0;
  const rate = RESOURCE_SPOILAGE_RATE_PER_TURN[resource];
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : 0;
}

export const HEX_BUILDING_TO_SECTOR: Record<HexBuildingType, AssetSector> = {
  iron_mine: 'iron',
  water_pump: 'water',
  glacier_water_pump: 'glacier_water',
  wind_catcher: 'wind_water',
  rare_mine: 'rare',
  coal_mine: 'coal',
  oil_derrick: 'oil',
  uranium_mine: 'uranium',
  deep_extractor: 'deep_extractor',
  recycler: 'recycler',
  farm: 'farm',
  truck_station: 'truck_station',
  depot: 'depot',
  wood_power: 'wood_power',
  charcoal_kiln: 'charcoal_kiln',
  coal_power: 'coal_power',
  nuclear_plant: 'nuclear_plant',
  solar_panel: 'solar_panel',
  steel_mill: 'steel_mill',
  refinery: 'refinery',
  biofuel_plant: 'biofuel_plant',
  ammo_plant: 'ammo_plant',
  outpost: 'outpost',
};

export const CITY_BUILDING_TO_SECTOR: Record<CityBuildingType, AssetSector> = {
  housing: 'housing',
  hospital: 'hospital',
  security_hq: 'security_hq',
  entertainment_hub: 'entertainment_hub',
  city_logistics: 'city_logistics',
  warehouse: 'warehouse',
  hitech_fab: 'hitech_fab',
  consumer_goods_factory: 'consumer_goods_factory',
};

export function getSectorForHexBuilding(type: HexBuildingType): AssetSector {
  return HEX_BUILDING_TO_SECTOR[type];
}

export function getSectorForCityBuilding(type: CityBuildingType): AssetSector {
  return CITY_BUILDING_TO_SECTOR[type];
}

export type BuildingUiCategory =
  | 'extraction_agri'
  | 'energy_heating'
  | 'industry'
  | 'urban_infra'
  | 'logistics_defense';

export interface BuildingUiCategoryMeta {
  id: BuildingUiCategory;
  label: string;
  shortLabel: string;
}

export const BUILDING_UI_CATEGORIES: readonly BuildingUiCategoryMeta[] = [
  { id: 'extraction_agri', label: 'Добыча и сельское хозяйство', shortLabel: 'Добыча и С/Х' },
  { id: 'energy_heating', label: 'Энергетика и отопление', shortLabel: 'Энергия и тепло' },
  { id: 'industry', label: 'Промышленность', shortLabel: 'Промышленность' },
  { id: 'urban_infra', label: 'Городская инфраструктура', shortLabel: 'Инфраструктура' },
  { id: 'logistics_defense', label: 'Логистика и оборона', shortLabel: 'Логистика' },
] as const;

const SECTOR_UI_CATEGORY: Record<AssetSector, BuildingUiCategory> = {
  // Добыча и сельское хозяйство
  farm: 'extraction_agri',
  water: 'extraction_agri',
  glacier_water: 'extraction_agri',
  wind_water: 'extraction_agri',
  iron: 'extraction_agri',
  coal: 'extraction_agri',
  oil: 'extraction_agri',
  rare: 'extraction_agri',
  uranium: 'extraction_agri',
  deep_extractor: 'extraction_agri',
  recycler: 'extraction_agri',
  // Энергетика и отопление
  heating_plant: 'energy_heating',
  wood_power: 'energy_heating',
  coal_power: 'energy_heating',
  nuclear_plant: 'energy_heating',
  solar_panel: 'energy_heating',
  // Промышленность
  charcoal_kiln: 'industry',
  steel_mill: 'industry',
  refinery: 'industry',
  biofuel_plant: 'industry',
  ammo_plant: 'industry',
  hitech_fab: 'industry',
  consumer_goods_factory: 'industry',
  // Городская инфраструктура
  housing: 'urban_infra',
  hospital: 'urban_infra',
  security_hq: 'urban_infra',
  entertainment_hub: 'urban_infra',
  city_logistics: 'urban_infra',
  warehouse: 'urban_infra',
  // Логистика и оборона
  truck_station: 'logistics_defense',
  depot: 'logistics_defense',
  outpost: 'logistics_defense',
};

const SECTOR_UI_CATEGORY_RANK = new Map<BuildingUiCategory, number>(
  BUILDING_UI_CATEGORIES.map((c, i) => [c.id, i])
);

export function getSectorUiCategory(sector: AssetSector): BuildingUiCategory {
  return SECTOR_UI_CATEGORY[sector];
}

export function getCityBuildingUiCategory(building: CityBuildingType): BuildingUiCategory {
  return SECTOR_UI_CATEGORY[CITY_BUILDING_TO_SECTOR[building]];
}

export function getHexBuildingUiCategory(building: HexBuildingType): BuildingUiCategory {
  return SECTOR_UI_CATEGORY[HEX_BUILDING_TO_SECTOR[building]];
}

export function sortSectorsForUi(sectors: AssetSector[]): AssetSector[] {
  return [...sectors].sort((a, b) => {
    const ca = SECTOR_UI_CATEGORY_RANK.get(SECTOR_UI_CATEGORY[a]) ?? 99;
    const cb = SECTOR_UI_CATEGORY_RANK.get(SECTOR_UI_CATEGORY[b]) ?? 99;
    if (ca !== cb) return ca - cb;
    const da = SECTOR_DEFS[a];
    const db = SECTOR_DEFS[b];
    if (da.priority !== db.priority) return da.priority - db.priority;
    return da.name.localeCompare(db.name, 'ru');
  });
}

/** Integer-cent base market price for a physical resource. */
export function getBaseMarketPriceCents(resource: PhysicalResourceKey): number {
  return Math.max(1, Math.round(getResourceMarketPrice(getPhysicalResourceCategory(resource), resource) * 100));
}

export function getCityMarketPriceCents(
  city: Pick<City, 'marketPricesCents' | 'marketPrices'> | null | undefined,
  resource: PhysicalResourceKey
): number {
  const base = getBaseMarketPriceCents(resource);
  const raw = city?.marketPricesCents?.[resource];
  if (raw !== undefined && Number.isFinite(raw) && raw > 0) {
    const minC = Math.max(1, Math.round(base * PRICE_MIN_MULT));
    const maxC = Math.max(minC, Math.round(base * PRICE_MAX_MULT));
    return Math.min(maxC, Math.max(minC, Math.trunc(raw)));
  }
  const legacy = city?.marketPrices?.[resource];
  if (legacy !== undefined && Number.isFinite(legacy) && legacy > 0) {
    const minC = Math.max(1, Math.round(base * PRICE_MIN_MULT));
    const maxC = Math.max(minC, Math.round(base * PRICE_MAX_MULT));
    return Math.min(maxC, Math.max(minC, Math.round(legacy * 100)));
  }
  return base;
}

/** Soft-step dynamic integer-cent market price update. */
export function computeNextCityResourcePriceCents(params: {
  resource: PhysicalResourceKey;
  currentPriceCents: number;
  localProd: number;
  localCons: number;
  localStock: number;
  incomingStock?: number;
  avgCons?: number;
  tradeVol?: number;
  /** Unmet demand (deficit) recorded for this resource during the turn. */
  unmetDemand?: number;
}): {
  nextPriceCents: number;
  targetPriceCents: number;
  pressure: 'deficit' | 'surplus' | 'balanced';
} {
  const base = getBaseMarketPriceCents(params.resource);
  const minC = Math.max(1, Math.round(base * PRICE_MIN_MULT));
  const maxC = Math.max(minC, Math.round(base * PRICE_MAX_MULT));
  const current = Math.min(maxC, Math.max(minC, Math.trunc(params.currentPriceCents || base)));

  const incoming = params.incomingStock ?? 0;
  const avgCons = params.avgCons ?? 0;
  const deficit = Math.max(0, params.unmetDemand ?? 0);
  const effectiveCons = params.localCons + deficit;
  const noFlow = params.localProd <= 0.01 && effectiveCons <= 0.01;
  const frozen =
    (noFlow && incoming <= 0.01) ||
    (params.tradeVol !== undefined && params.tradeVol <= 0.01 && noFlow);

  if (frozen) {
    const diff = base - current;
    let delta = 0;
    if (diff !== 0) {
      const rawStep = Math.round(diff * PRICE_IDLE_REVERSION_PCT);
      delta = rawStep === 0 ? Math.sign(diff) : rawStep;
      const maxStep = Math.max(PRICE_STEP_MAX_CENTS, Math.round(current * PRICE_STEP_MAX_PCT));
      delta = Math.max(-maxStep, Math.min(maxStep, delta));
      if (Math.abs(delta) > Math.abs(diff)) delta = diff;
    }
    const nextPriceCents = Math.min(maxC, Math.max(minC, current + delta));
    return { nextPriceCents, targetPriceCents: base, pressure: 'balanced' };
  }

  const demandScale = Math.max(effectiveCons, avgCons, 2);
  const netFlow = params.localProd - effectiveCons;
  const flowRatio = Math.max(-1.5, Math.min(1.5, netFlow / demandScale));
  const flowPressure = -flowRatio * 0.45;
  const targetBuffer = 8;
  const coverTurns = (params.localStock + incoming * 0.5) / demandScale;
  const stockPressure =
    coverTurns < targetBuffer
      ? ((targetBuffer - coverTurns) / targetBuffer) * 0.55
      : -Math.min(1.3, (coverTurns - targetBuffer) / 20);
  const deficitPressure = deficit > 0.01 ? Math.min(1, deficit / demandScale) * 0.35 : 0;
  let pressureScore = flowPressure + stockPressure + deficitPressure;
  if (params.localProd <= 0.01 && deficit > 0.01 && coverTurns < 1) {
    pressureScore = Math.max(pressureScore, 0.25);
  }

  const targetPriceCents = Math.min(maxC, Math.max(minC, Math.round(base * Math.exp(pressureScore))));
  const maxStep = Math.max(PRICE_STEP_MAX_CENTS, Math.round(current * PRICE_STEP_MAX_PCT));
  const delta = Math.max(-maxStep, Math.min(maxStep, targetPriceCents - current));
  const nextPriceCents = Math.min(maxC, Math.max(minC, current + delta));

  const pressure: 'deficit' | 'surplus' | 'balanced' =
    pressureScore > 0.12 ? 'deficit' : pressureScore < -0.12 ? 'surplus' : 'balanced';

  return { nextPriceCents, targetPriceCents, pressure };
}

export const SERVICE_KEYS: readonly ServiceKey[] = [
  'energy',
  'logistics',
  'heat',
  'housing',
  'hospital',
  'security',
  'entertainment',
  'warehouse',
  'outpost',
] as const;

export const SERVICE_META: Record<ServiceKey, { name: string; unitLabel: string }> = {
  energy: { name: 'Энергия', unitLabel: 'ед.' },
  logistics: { name: 'Логистика', unitLabel: 'LIS' },
  heat: { name: 'Тепло', unitLabel: 'ед.' },
  housing: { name: 'Жильё', unitLabel: 'жильё' },
  hospital: { name: 'Медицина', unitLabel: 'усл.' },
  security: { name: 'Безопасность', unitLabel: 'усл.' },
  entertainment: { name: 'Досуг и культура', unitLabel: 'усл.' },
  warehouse: { name: 'Складские услуги', unitLabel: 'усл.' },
  outpost: { name: 'Охрана границ', unitLabel: 'усл.' },
};

export function getBaseServicePriceCents(service: ServiceKey): number {
  switch (service) {
    case 'energy':
      return Math.max(1, Math.round(ENERGY_TARIFF_PRICE * 100));
    case 'logistics':
      return Math.max(1, Math.round(LOGISTICS_TARIFF_PRICE * 100));
    case 'heat': {
      const def = SECTOR_DEFS.heating_plant;
      const heatOut = def.heatOutputPerUnit ?? 0.45;
      const tariff = def.serviceTariffCentsPerUnit ?? 300;
      return Math.max(1, Math.round(tariff / Math.max(0.01, heatOut)));
    }
    case 'housing':
      return Math.max(1, Math.round(SECTOR_DEFS.housing.serviceTariffCentsPerUnit ?? 240));
    case 'hospital':
      return Math.max(1, Math.round(SECTOR_DEFS.hospital.serviceTariffCentsPerUnit ?? 350));
    case 'security':
      return Math.max(1, Math.round(SECTOR_DEFS.security_hq.serviceTariffCentsPerUnit ?? 250));
    case 'entertainment':
      return Math.max(1, Math.round(SECTOR_DEFS.entertainment_hub.serviceTariffCentsPerUnit ?? 280));
    case 'warehouse':
      return Math.max(1, Math.round(SECTOR_DEFS.warehouse.serviceTariffCentsPerUnit ?? 240));
    case 'outpost':
      return Math.max(1, Math.round(SECTOR_DEFS.outpost.serviceTariffCentsPerUnit ?? 170));
  }
}

export function getSectorServiceKey(sector: AssetSector): ServiceKey | null {
  switch (sector) {
    case 'wood_power':
    case 'coal_power':
    case 'nuclear_plant':
    case 'solar_panel':
      return 'energy';
    case 'city_logistics':
    case 'truck_station':
    case 'depot':
      return 'logistics';
    case 'heating_plant':
    case 'recycler':
      return 'heat';
    case 'housing':
      return 'housing';
    case 'hospital':
      return 'hospital';
    case 'security_hq':
      return 'security';
    case 'entertainment_hub':
      return 'entertainment';
    case 'warehouse':
      return 'warehouse';
    case 'outpost':
      return 'outpost';
    default:
      return null;
  }
}

/** Integer-cent local dynamic service price for a city (defaults to base tariff). */
export function getCityServicePriceCents(
  city: Pick<City, 'servicePricesCents' | 'servicePrices'> | null | undefined,
  service: ServiceKey
): number {
  const base = getBaseServicePriceCents(service);
  const minC = Math.max(1, Math.round(base * PRICE_MIN_MULT));
  const maxC = Math.max(minC, Math.round(base * PRICE_MAX_MULT));
  const raw = city?.servicePricesCents?.[service];
  if (raw !== undefined && Number.isFinite(raw) && raw > 0) {
    return Math.min(maxC, Math.max(minC, Math.trunc(raw)));
  }
  const legacy = city?.servicePrices?.[service];
  if (legacy !== undefined && Number.isFinite(legacy) && legacy > 0) {
    return Math.min(maxC, Math.max(minC, Math.round(legacy * 100)));
  }
  return base;
}

/** Display-credit local dynamic service price for a city (defaults to base tariff). */
export function getCityServicePrice(
  city: Pick<City, 'servicePricesCents' | 'servicePrices'> | null | undefined,
  service: ServiceKey
): number {
  return Number((getCityServicePriceCents(city, service) / 100).toFixed(2));
}

/**
 * Soft-step dynamic integer-cent service price update.
 * Higher capacity relative to demand lowers price toward PRICE_MIN_MULT;
 * capacity shortfalls raise price toward PRICE_MAX_MULT.
 */
export function computeNextCityServicePriceCents(params: {
  service: ServiceKey;
  currentPriceCents: number;
  capacity: number;
  demand: number;
}): {
  nextPriceCents: number;
  targetPriceCents: number;
  pressure: 'deficit' | 'surplus' | 'balanced';
} {
  const base = getBaseServicePriceCents(params.service);
  const minC = Math.max(1, Math.round(base * PRICE_MIN_MULT));
  const maxC = Math.max(minC, Math.round(base * PRICE_MAX_MULT));
  const current = Math.min(maxC, Math.max(minC, Math.trunc(params.currentPriceCents || base)));

  const capacity = Math.max(0, Number.isFinite(params.capacity) ? params.capacity : 0);
  const demand = Math.max(0, Number.isFinite(params.demand) ? params.demand : 0);

  if (capacity <= 0.01 && demand <= 0.01) {
    const diff = base - current;
    let delta = 0;
    if (diff !== 0) {
      const rawStep = Math.round(diff * PRICE_IDLE_REVERSION_PCT);
      delta = rawStep === 0 ? Math.sign(diff) : rawStep;
      const maxStep = Math.max(PRICE_STEP_MAX_CENTS, Math.round(current * PRICE_STEP_MAX_PCT));
      delta = Math.max(-maxStep, Math.min(maxStep, delta));
      if (Math.abs(delta) > Math.abs(diff)) delta = diff;
    }
    const nextPriceCents = Math.min(maxC, Math.max(minC, current + delta));
    return { nextPriceCents, targetPriceCents: base, pressure: 'balanced' };
  }

  const demandScale = Math.max(demand, 1);
  const excessRatio = Math.max(-1.0, Math.min(2.0, (capacity - demand) / demandScale));
  // exp(-LN2 * excessRatio): 0 capacity -> 2.0x, balanced -> 1.0x, 2x capacity -> 0.5x
  const pressureScore = -excessRatio * Math.LN2;
  const targetPriceCents = Math.min(maxC, Math.max(minC, Math.round(base * Math.exp(pressureScore))));
  const maxStep = Math.max(PRICE_STEP_MAX_CENTS, Math.round(current * PRICE_STEP_MAX_PCT));
  const delta = Math.max(-maxStep, Math.min(maxStep, targetPriceCents - current));
  const nextPriceCents = Math.min(maxC, Math.max(minC, current + delta));

  const pressure: 'deficit' | 'surplus' | 'balanced' =
    pressureScore > 0.12 ? 'deficit' : pressureScore < -0.12 ? 'surplus' : 'balanced';

  return { nextPriceCents, targetPriceCents, pressure };
}

/**
 * Shared growth + depletion cost multiplier applied identically to credits and
 * construction materials (steel / electronics) as an asset scales up or depletes.
 */
export function assetCostScaleFactor(
  sector: AssetSector,
  currentUnits: number,
  reserveRatio = 1
): number {
  const def = SECTOR_DEFS[sector];
  const opt = Math.max(1, def.optimalUnits);
  const u = Math.max(0, Math.trunc(currentUnits));
  const r = u / opt;
  const growthFactor = 1 + SCALE_GROWTH_RATE * r + 0.5 * r * r;
  const clampedReserve = Math.max(0, Math.min(1, reserveRatio));
  const depletionFactor = def.depletable ? 1 + (1 - clampedReserve) * DEPLETION_COST_MULT_AT_ZERO : 1;
  return growthFactor * depletionFactor;
}

/**
 * Strictly increasing marginal unit expansion cost in integer cents.
 * Investments grow more expensive as an asset scales up, with quadratic congestion
 * above optimalUnits. For depletable mines/oil, cost also rises as reserves deplete.
 */
export function unitCostCents(
  sector: AssetSector,
  currentUnits: number,
  reserveRatio = 1,
  wageMult = 1
): number {
  const def = SECTOR_DEFS[sector];
  const safeMult = Number.isFinite(wageMult) && wageMult > 0 ? wageMult : 1;
  return Math.max(
    1,
    Math.round(
      def.baseUnitCostCents *
        ASSET_EXPAND_BASE_COST_MULT *
        assetCostScaleFactor(sector, currentUnits, reserveRatio) *
        safeMult
    )
  );
}

/** Exact total integer-cent cost to expand from `currentUnits` by `addUnits`. */
export function expansionRangeCostCents(
  sector: AssetSector,
  currentUnits: number,
  addUnits: number,
  reserveRatio = 1,
  wageMult = 1
): number {
  const count = Math.max(0, Math.trunc(addUnits));
  let total = 0;
  for (let i = 0; i < count; i++) {
    total += unitCostCents(sector, currentUnits + i, reserveRatio, wageMult);
  }
  return total;
}

/** Total integer-cent cost to open a new hex asset from scratch (always yields 1 asset). */
export function hexOpenTotalCostCents(
  sector: AssetSector,
  distFromCity: number,
  wageMult = 1
): { setupCents: number; starterPackCents: number; logisticsPenaltyCents: number; totalCents: number; starterUnits: number } {
  const def = SECTOR_DEFS[sector];
  const safeMult = Number.isFinite(wageMult) && wageMult > 0 ? wageMult : 1;
  const starterUnits = 1;
  const setupCents = Math.round(def.setupCostCents * safeMult * ASSET_OPEN_COST_MULT);
  const logisticsPenaltyCents = Math.round(
    Math.max(0, Math.trunc(distFromCity)) * def.distanceLogisticsFeeCentsPerHex * safeMult * ASSET_OPEN_COST_MULT
  );
  const starterPackCents = Math.round(expansionRangeCostCents(sector, 0, starterUnits, 1, safeMult) * ASSET_OPEN_COST_MULT);
  return {
    setupCents,
    starterPackCents,
    logisticsPenaltyCents,
    totalCents: setupCents + starterPackCents + logisticsPenaltyCents,
    starterUnits,
  };
}

export interface AssetMaterialCost {
  steel: number;
  hitech: number;
}

/**
 * Compute required physical materials (steel / electronics) to open or expand `units` of a sector.
 * Derived from `SECTOR_DEFS[sector].steelPer10Units` and `hitechPer10Units` and scaled by the exact same
 * growth & depletion multiplier as credits. Opening from scratch applies `ASSET_OPEN_STEEL_MULT`
 * (plus +20% foundation surcharge for non-urban hexes).
 */
export function computeAssetMaterialCost(
  sector: AssetSector,
  units: number,
  isOpening = false,
  currentUnits = 0,
  reserveRatio = 1
): AssetMaterialCost {
  const count = Math.max(0, Math.trunc(units));
  if (count <= 0) return { steel: 0, hitech: 0 };
  const def = SECTOR_DEFS[sector];
  const steelRate = Math.max(0, def.steelPer10Units ?? 0);
  const hitechRate = Math.max(0, def.hitechPer10Units ?? 0);
  if (steelRate <= 0 && hitechRate <= 0) return { steel: 0, hitech: 0 };
  const openMult = isOpening ? ASSET_OPEN_STEEL_MULT : 1.0;
  const foundationMult = isOpening && !def.isUrban ? 1.2 : 1.0;
  let scaledUnits = 0;
  for (let i = 0; i < count; i++) {
    scaledUnits += assetCostScaleFactor(sector, currentUnits + i, reserveRatio);
  }
  const steel = steelRate > 0 ? Math.max(1, Math.ceil((steelRate * scaledUnits * openMult * foundationMult) / 10)) : 0;
  const hitech = hitechRate > 0 ? Math.max(1, Math.ceil((hitechRate * scaledUnits * openMult * foundationMult) / 10)) : 0;
  return { steel, hitech };
}

/** Effective cost per starter unit to open a new hex (used for expansion vs new hex comparison). */
export function effectiveHexOpenCostPerUnitCents(
  sector: AssetSector,
  distFromCity: number
): number {
  const open = hexOpenTotalCostCents(sector, distFromCity);
  return Math.max(1, Math.round(open.totalCents / Math.max(1, open.starterUnits)));
}

/** Compare marginal expansion cost on an existing hex vs opening a new hex. */
export function compareExpandVsOpen(
  sector: AssetSector,
  currentUnits: number,
  reserveRatio: number,
  distNewHex: number
): {
  expandUnitCents: number;
  openEffectiveUnitCents: number;
  shouldOpenNewHex: boolean;
} {
  const expandUnitCents = unitCostCents(sector, currentUnits, reserveRatio);
  const openEffectiveUnitCents = effectiveHexOpenCostPerUnitCents(sector, distNewHex);
  return {
    expandUnitCents,
    openEffectiveUnitCents,
    shouldOpenNewHex: openEffectiveUnitCents < expandUnitCents,
  };
}

/** Energy consumption per 1 unit; rises smoothly as depletable reserves deplete. */
export function assetEnergyNeedPerUnit(sector: AssetSector, reserveRatio = 1): number {
  const def = SECTOR_DEFS[sector];
  if (def.energyNeedPerUnit <= 0) return 0;
  if (!def.depletable) return def.energyNeedPerUnit;
  const clamped = Math.max(0, Math.min(1, reserveRatio));
  return def.energyNeedPerUnit * (1 + (1 - clamped) * DEPLETION_ENERGY_MULT_AT_ZERO);
}

/**
 * Physical hardCap for hex assets (300..1000).
 * Returns null for urban sectors (constrained by workforce, energy, and logistics instead).
 */
export function computeHexHardCap(params: {
  sector: AssetSector;
  terrain: TerrainType;
  fertility?: number;
  onRiver?: boolean;
  onSea?: boolean;
  adjForests?: number;
  depositRichness?: 1 | 2 | 3;
  depositDifficulty?: 1 | 2 | 3;
  ruinsMaxTotal?: number;
}): number | null {
  const def = SECTOR_DEFS[params.sector];
  if (!def.hasHexCap) return null;

  const clampCap = (v: number) => Math.max(300, Math.min(MAX_ASSET_UNITS, Math.round(v)));

  switch (params.sector) {
    case 'farm': {
      const fert = params.fertility ?? TERRAIN_FERTILITY[params.terrain] ?? 0.3;
      const moistureBonus = params.onRiver ? 1.25 : params.onSea ? 1.08 : 1.0;
      return clampCap(300 + fert * 560 * moistureBonus);
    }
    case 'water': {
      if (params.onRiver) return clampCap(950);
      if (params.onSea) return clampCap(850);
      const rich = params.depositRichness ?? 2;
      return clampCap(320 + rich * 210);
    }
    case 'glacier_water':
      return clampCap(820);
    case 'wind_water':
      return clampCap(360);
    case 'iron':
    case 'coal':
    case 'oil':
    case 'rare':
    case 'uranium': {
      const rich = params.depositRichness ?? 2;
      const diff = params.depositDifficulty ?? 2;
      const base = rich === 3 ? 920 : rich === 2 ? 640 : 380;
      const diffAdj = diff === 1 ? 80 : diff === 3 ? -80 : 0;
      return clampCap(base + diffAdj);
    }
    case 'recycler':
      return RECYCLER_MAX_UNITS;
    default:
      return MAX_ASSET_UNITS;
  }
}

/** Effective max unit cap for an asset (always enforces RECYCLER_MAX_UNITS for recyclers, including older saves). */
export function getAssetHardCap(asset: { sector: AssetSector; hardCap: number | null }): number {
  if (asset.sector === 'recycler') {
    return Math.min(RECYCLER_MAX_UNITS, asset.hardCap ?? RECYCLER_MAX_UNITS);
  }
  return asset.hardCap ?? MAX_ASSET_UNITS;
}

/** Shared payback calculation used by simulation, UI preview, and AI. */
export function computeAssetPaybackTurns(
  unitCost: number,
  expectedDividendPerUnitCents: number
): number | null {
  if (expectedDividendPerUnitCents < PAYBACK_MIN_DIVIDEND_PER_UNIT_CENTS) {
    return null;
  }
  return Math.round(unitCost / expectedDividendPerUnitCents);
}


