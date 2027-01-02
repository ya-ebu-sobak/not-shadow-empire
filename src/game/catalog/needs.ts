import type { AgentCityView, AgentView } from '../ai/view';
import type { PhysicalResourceKey } from '../types';

export type NeedId =
  | 'food'
  | 'water'
  | 'energy'
  | 'heat'
  | 'housing'
  | 'health'
  | 'safety'
  | 'entertainment'
  | 'logistics'
  | 'storage'
  | 'steel'
  | 'goods'
  | 'fuel'
  | 'hitech'
  | 'ammo'
  | 'iron'
  | 'coal'
  | 'oil'
  | 'rare'
  | 'uranium'
  | 'connectivity'
  | 'expansion';

export type NeedTag = 'vital' | 'growth' | 'optional' | 'military' | 'infrastructure';

export interface NeedMeasure {
  current: number;
  target: number;
  deficit: number;
  /** Current / target clamped into [0, 1] when target > 0, otherwise 1. */
  ratio: number;
  unit?: string;
}

export interface NeedDef {
  id: NeedId;
  label: string;
  measure: (view: AgentView, city: AgentCityView) => NeedMeasure;
  urgency: (measure: NeedMeasure) => number;
  tags: NeedTag[];
  /** Catalog output keys that can contribute to this need (planner option index). */
  relatedOutputs: string[];
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.max(0, Math.min(1, v));
}

function fromCover(stock: number, supply: number, demand: number, coverTurns = 4): NeedMeasure {
  const target = Math.max(0, demand) * coverTurns;
  const sustainable = Math.max(0, supply - Math.max(0, demand));
  const projected = supportFor(stock, sustainable, coverTurns);
  const current = Math.max(0, stock + sustainable * coverTurns);
  const deficit = Math.max(0, target - current);
  void projected;
  return {
    current,
    target,
    deficit,
    ratio: target > 0 ? clamp01(current / target) : 1,
    unit: 'ед.',
  };
}

function supportFor(stock: number, sustainable: number, turns: number): number {
  return stock + sustainable * turns;
}

function ratioMeasure(current: number, target: number, unit?: string): NeedMeasure {
  const deficit = Math.max(0, target - current);
  return { current, target, deficit, ratio: target > 0 ? clamp01(current / target) : 1, unit };
}

function linearUrgency(weight: number, curve = 1): (m: NeedMeasure) => number {
  return (m) => {
    if (m.target <= 0) return 0;
    const shortage = m.deficit / Math.max(1, m.target);
    return weight * Math.pow(clamp01(1 - m.ratio), curve) * (0.5 + 0.5 * clamp01(shortage));
  };
}

function resourceNeed(
  id: NeedId,
  label: string,
  resource: PhysicalResourceKey,
  weight: number,
  tags: NeedTag[],
  coverTurns = 4
): NeedDef {
  return {
    id,
    label,
    tags,
    relatedOutputs: [resource],
    measure(_view, city) {
      const demand = city.balance.demand[resource] ?? 0;
      const supply = city.balance.supply[resource] ?? 0;
      const stock = city.stocks[resource]?.total ?? 0;
      return fromCover(stock, supply, demand, coverTurns);
    },
    urgency: linearUrgency(weight, 1),
  };
}

function serviceNeed(
  id: NeedId,
  label: string,
  current: number,
  target: number,
  weight: number,
  tags: NeedTag[],
  relatedOutputs: string[],
  unit?: string
): NeedDef {
  return {
    id,
    label,
    tags,
    relatedOutputs,
    measure: () => ratioMeasure(current, target, unit),
    urgency: linearUrgency(weight, 1),
  };
}

function cityServiceNeed(
  id: NeedId,
  label: string,
  selector: (city: AgentCityView) => number,
  target: number,
  weight: number,
  tags: NeedTag[],
  relatedOutputs: string[],
  unit?: string
): NeedDef {
  return {
    id,
    label,
    tags,
    relatedOutputs,
    measure: (_view, city) => ratioMeasure(selector(city), target, unit),
    urgency: linearUrgency(weight, 1),
  };
}

function balanceNeed(
  id: NeedId,
  label: string,
  key: 'energy' | 'heat' | 'logistics',
  weight: number,
  tags: NeedTag[],
  relatedOutputs: string[]
): NeedDef {
  return {
    id,
    label,
    tags,
    relatedOutputs,
    measure(_view, city) {
      const demand = city.balance.demand[key] ?? 0;
      const supply = city.balance.supply[key] ?? 0;
      const deficit = Math.max(0, demand - supply);
      const ratio = demand > 0 ? clamp01(supply / demand) : 1;
      return { current: supply, target: demand, deficit, ratio, unit: 'ед.' };
    },
    urgency: linearUrgency(weight, 1),
  };
}

export const NEED_DEFS: Record<NeedId, NeedDef> = {
  food: resourceNeed('food', 'Продовольствие', 'food', 1.35, ['vital'], 5),
  water: resourceNeed('water', 'Вода', 'water', 1.3, ['vital'], 5),
  energy: balanceNeed('energy', 'Энергия', 'energy', 1.15, ['vital'], ['energy']),
  heat: balanceNeed('heat', 'Тепло', 'heat', 1.1, ['vital'], ['heat']),
  housing: {
    id: 'housing',
    label: 'Жильё',
    tags: ['vital', 'growth'],
    relatedOutputs: ['housing'],
    measure(_view, city) {
      const specPop = city.classes?.specialists?.pop ?? 0;
      const target = Math.max(1, Math.ceil(specPop * 1.05));
      return ratioMeasure(city.housingCap, target, 'чел.');
    },
    urgency: linearUrgency(1.1, 1),
  },
  health: cityServiceNeed(
    'health',
    'Здравоохранение',
    (c) => c.health,
    60,
    0.8,
    ['vital', 'optional'],
    ['health', 'hospital'],
    'усл.'
  ),
  safety: cityServiceNeed(
    'safety',
    'Безопасность',
    (c) => (c.securityCoverage !== undefined ? c.securityCoverage * 100 : c.safety),
    70,
    0.9,
    ['vital'],
    ['safety', 'security', 'defense'],
    'усл.'
  ),
  entertainment: cityServiceNeed(
    'entertainment',
    'Досуг и культура',
    (c) => c.entertainment,
    50,
    0.45,
    ['optional'],
    ['entertainment'],
    'усл.'
  ),
  logistics: balanceNeed(
    'logistics',
    'Логистика',
    'logistics',
    1.0,
    ['infrastructure', 'growth'],
    ['logistics', 'logisticsCapacity']
  ),
  storage: {
    id: 'storage',
    label: 'Складские мощности',
    tags: ['infrastructure', 'growth'],
    relatedOutputs: ['storage'],
    measure(_view, city) {
      const capacity = Math.max(0, city.publicCapacity) + Math.max(0, city.privateCapacity);
      const used = Object.values(city.stocks).reduce((sum, s) => sum + (s?.total ?? 0), 0);
      const target = Math.max(1, capacity);
      return ratioMeasure(Math.max(0, target - used), target, 'ед.');
    },
    urgency: linearUrgency(0.6, 1),
  },
  steel: resourceNeed('steel', 'Сталь и конструкции', 'steel', 1.05, ['growth', 'infrastructure'], 4),
  goods: resourceNeed('goods', 'Потребительские товары', 'goods', 0.95, ['growth'], 4),
  fuel: resourceNeed('fuel', 'Топливо', 'fuel', 0.9, ['growth'], 4),
  hitech: resourceNeed('hitech', 'Электроника Hi-Tech', 'hitech', 0.7, ['growth'], 3),
  ammo: resourceNeed('ammo', 'Боеприпасы', 'ammo', 0.75, ['military'], 3),
  iron: resourceNeed('iron', 'Железо', 'iron', 0.85, ['growth'], 4),
  coal: resourceNeed('coal', 'Уголь', 'coal', 0.85, ['growth'], 4),
  oil: resourceNeed('oil', 'Нефть', 'oil', 0.7, ['growth'], 4),
  rare: resourceNeed('rare', 'Редкоземельные', 'rare', 0.6, ['growth'], 3),
  uranium: resourceNeed('uranium', 'Уран', 'uranium', 0.5, ['growth'], 3),
  connectivity: {
    id: 'connectivity',
    label: 'Дорожная связность активов',
    tags: ['infrastructure', 'growth'],
    relatedOutputs: [],
    measure(_view, city) {
      const total = Math.max(0, city.connectivity?.totalAssets ?? 0);
      const disconnected = Math.max(0, city.connectivity?.disconnectedAssets ?? 0);
      const connected = Math.max(0, total - disconnected);
      const target = total;
      const deficit = disconnected;
      return {
        current: connected,
        target,
        deficit,
        ratio: target > 0 ? clamp01(connected / target) : 1,
        unit: 'ед.',
      };
    },
    urgency: linearUrgency(0.95, 1),
  },
  expansion: {
    id: 'expansion',
    label: 'Экспансия / новый экономический узел',
    tags: ['growth', 'optional'],
    relatedOutputs: [],
    measure(view, city) {
      const cityCount = Math.max(1, view.cities.length);
      const housingCap = Math.max(1, city.housingCap);
      const totalPop = Math.max(0, city.pop);
      const overCap = Math.max(0, totalPop - housingCap);
      const crowdRatio = Math.max(0, totalPop / housingCap - 1);
      const workersPop = Math.max(0, city.classes?.workers?.pop ?? 0);
      const workersUnemployed = Math.max(0, city.classes?.workers?.unemployed ?? 0);
      const unemploymentRate = workersPop > 0 ? workersUnemployed / workersPop : 0;
      const lowHousingScore =
        (city.qolBreakdown.housingScore ?? 0) < 3 ? totalPop * 0.05 : 0;
      const cityCountDamping = 1 / Math.sqrt(cityCount);
      const pressure = Math.max(
        0,
        (overCap + Math.max(0, crowdRatio - 0.25) * totalPop * 0.25) * cityCountDamping +
          Math.max(0, unemploymentRate - 0.12) * totalPop * 0.35 +
          lowHousingScore
      );
      const target = Math.max(1, totalPop);
      const current = Math.max(0, target - pressure);
      const deficit = Math.max(0, target - current);
      return {
        current,
        target,
        deficit,
        ratio: clamp01(current / target),
        unit: 'чел.',
      };
    },
    urgency: (m) => {
      if (m.target <= 0 || m.deficit <= 0) return 0;
      const share = clamp01(m.deficit / Math.max(1, m.target));
      return 0.35 + 0.95 * Math.min(1, share * 2.5);
    },
  },
};

export const NEED_IDS = Object.keys(NEED_DEFS) as NeedId[];
export const NEED_LIST: NeedDef[] = NEED_IDS.map((id) => NEED_DEFS[id]);

export function measureNeed(needId: NeedId, view: AgentView, city: AgentCityView): NeedMeasure {
  return NEED_DEFS[needId].measure(view, city);
}

/** Identifies the food/vital-stock need without hardcoding catalog names in AI modules. */
export function isFoodNeed(needId: NeedId): boolean {
  return needId === 'food';
}

/** Identifies the water/vital-stock need without hardcoding catalog names in AI modules. */
export function isWaterNeed(needId: NeedId): boolean {
  return needId === 'water';
}

/**
 * Vital needs that must be prioritized when mortality from unaffordable baskets
 * or missing heating fuel is being recorded in a city. Kept in the catalog layer
 * so AI modules do not hardcode need/resource names.
 */
export function getCrisisVitalNeedIds(signals: {
  affordabilityDeaths?: number;
  heatingFuelDeaths?: number;
  starvationDeaths?: number;
  waterShortageDeaths?: number;
}): Set<NeedId> {
  const ids = new Set<NeedId>();
  if ((signals.heatingFuelDeaths ?? 0) > 0) {
    // City heating is supplied by heat plants / coal, not liquid vehicle fuel.
    ids.add('heat');
    ids.add('energy');
    ids.add('coal');
  }
  if ((signals.affordabilityDeaths ?? 0) > 0) {
    ids.add('food');
    ids.add('water');
    ids.add('heat');
    ids.add('fuel');
    ids.add('energy');
  }
  if ((signals.starvationDeaths ?? 0) > 0) ids.add('food');
  if ((signals.waterShortageDeaths ?? 0) > 0) ids.add('water');
  return ids;
}
