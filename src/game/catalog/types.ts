import type {
  AssetPriority,
  AssetSector,
  CityBuildingType,
  CivTier,
  HexBuildingType,
  PhysicalResourceKey,
  RawResourceType,
  ServiceKey,
  TerrainType,
} from '../types';

/** Optional planet traits reserved for catalog placement requirements. */
export type PlanetTraitId = string;

export type AssetTag =
  | 'vital'
  | 'growth'
  | 'optional'
  | 'export'
  | 'military'
  | 'service'
  | 'infrastructure'
  | 'extraction'
  | 'processing'
  | 'energy'
  | 'logistics'
  | 'urban'
  | 'defense'
  | 'recycling';

export type OutputKey =
  | PhysicalResourceKey
  | ServiceKey
  | 'health'
  | 'safety'
  | 'entertainment'
  | 'storage'
  | 'logisticsCapacity'
  | 'employment'
  | 'defense';

export type RequirementSpec =
  | { kind: 'deposit'; resource: RawResourceType }
  | { kind: 'terrain'; anyOf: TerrainType[] }
  | { kind: 'adjacentWater' }
  | { kind: 'adjacentGlacier' }
  | { kind: 'waterSource' }
  | { kind: 'fertileLand' }
  | { kind: 'ruins' }
  | { kind: 'forestTimber' }
  | { kind: 'planetTrait'; trait: PlanetTraitId }
  | { kind: 'tech'; id: string }
  | { kind: 'civTier'; min: CivTier }
  | { kind: 'cityFlag'; flag: 'river' | 'coastal' | 'capital' | 'hasRuins' }
  | { kind: 'urbanCenter' }
  | { kind: 'nonUrban' }
  | { kind: 'ownedByFaction' }
  | { kind: 'noSettlement' }
  | { kind: 'minDistanceFromCity'; distance: number };

export type EffectId =
  | 'ruinRecycling'
  | 'forestTimberFuel'
  | 'forestTimberCoal'
  | 'renewableEnergy'
  | 'fuelEnergyPlant'
  | 'nuclearEnergyPlant'
  | 'depositExtraction'
  | 'deepExtraction'
  | 'fertileAgriculture'
  | 'closedAgriculture'
  | 'waterExtraction'
  | 'urbanHeating'
  | 'policeService'
  | 'healthService'
  | 'entertainmentService'
  | 'housingCapacity'
  | 'logisticsHub'
  | 'storageBonus'
  | 'defenseOutpost'
  | 'consumerGoodsFactory'
  | 'hitechFactory'
  | 'cityBuilding';

export interface EffectSpec {
  id: EffectId;
  params?: Record<string, number | string | boolean>;
}

export interface AssetCosts {
  setupCents: number;
  unitCostCents: number;
  logisticsFeeCentsPerHex: number;
  buildTurns?: number;
  /** Physical material cost per 10 units for player open/expand. */
  steelPer10?: number;
  hitechPer10?: number;
  /** Legacy private-pool preview cost. */
  privatePoolCost?: number;
}

export interface AssetCaps {
  maxUnits: number | null;
  optimalUnits: number;
  starterUnits: number;
  hasHexCap: boolean;
  depletable?: boolean;
}

export interface AssetIO {
  inputsPerUnit: Partial<Record<PhysicalResourceKey, number>>;
  outputsPerUnit: Partial<Record<OutputKey, number>>;
  workersPerUnit: number;
  staffingMix?: { workers: number; specialists: number; elites: number };
  energyNeedPerUnit: number;
  energyProdPerUnit: number;
  lisDemandPerUnit: number;
  lisGenPerUnit: number;
  upkeepCentsPerUnit: number;
  forestTimberPerUnit?: number;
}

export interface AssetEntry {
  id: AssetSector;
  name: string;
  short: string;
  category:
    | 'agriculture'
    | 'extractor'
    | 'scavenger'
    | 'energy'
    | 'logistics'
    | 'industry'
    | 'urban'
    | 'defense';
  tags: AssetTag[];
  priority: AssetPriority;
  isUrban: boolean;
  serviceKey: ServiceKey | null;
  placement: RequirementSpec[];
  requirements: RequirementSpec[];
  costs: AssetCosts;
  caps: AssetCaps;
  io: AssetIO;
  effects: EffectSpec[];
  serviceTariffCentsPerUnit?: number;
  /** Legacy output metadata kept for exact compatibility with SectorDef. */
  outputResource: PhysicalResourceKey | null;
  outputPerUnit: number;
  /** Legacy icon/building mapping. */
  iconKey: HexBuildingType | CityBuildingType;
  buildingKind: 'hex' | 'city' | null;
  buildingType: HexBuildingType | CityBuildingType | null;
}

/**
 * Legacy view of a catalog entry. It is derived from AssetEntry and kept as a
 * compatibility projection for existing engine/UI call sites during migration.
 */
export interface SectorDef {
  sector: AssetSector;
  name: string;
  short: string;
  category: AssetEntry['category'];
  priority: AssetPriority;
  isUrban: boolean;
  hasHexCap: boolean;
  depletable?: boolean;
  depositRequired?: RawResourceType;
  requiresForest?: boolean;
  requiresRuins?: boolean;
  requiresGlacier?: boolean;
  requiresWaterSource?: boolean;
  optimalUnits: number;
  starterUnits: number;
  setupCostCents: number;
  baseUnitCostCents: number;
  distanceLogisticsFeeCentsPerHex: number;
  workersPerUnit: number;
  energyNeedPerUnit: number;
  energyProdPerUnit: number;
  lisDemandPerUnit: number;
  lisGenPerUnit: number;
  outputResource: PhysicalResourceKey | null;
  outputPerUnit: number;
  heatOutputPerUnit?: number;
  forestTimberPerUnit?: number;
  inputsPerUnit: Partial<Record<PhysicalResourceKey, number>>;
  upkeepCentsPerUnit: number;
  serviceTariffCentsPerUnit?: number;
  steelPer10Units?: number;
  hitechPer10Units?: number;
  housingCapacityPerUnit?: number;
  iconKey: HexBuildingType | CityBuildingType;
  staffingMix?: { workers: number; specialists: number; elites: number };
  tags: AssetTag[];
  effects: EffectSpec[];
  placement: RequirementSpec[];
  requirements: RequirementSpec[];
  serviceKey: ServiceKey | null;
  outputsPerUnit: Partial<Record<OutputKey, number>>;
}

export interface HexBuildingDef {
  name: string;
  short: string;
  category: 'extractor' | 'synth' | 'scavenger' | 'agriculture' | 'logistics' | 'industry' | 'defense';
  description: string;
  depositRequired?: RawResourceType;
  requiresForest?: boolean;
  requiresRuins?: boolean;
  buildTurns: number;
  cost: import('../types').ResourceCost;
  energyNeed: number;
  energyProd?: number;
  lisDemand: number;
  lisGen?: number;
  baseOutput: number;
  techLock?: string;
}

export interface CityBuildingDef {
  name: string;
  description: string;
  buildTurns: number;
  cost: import('../types').ResourceCost;
  energyNeed: number;
  energyProd?: number;
}

export interface FoundCityStarterAssetSpec {
  sector: AssetSector;
  units: number;
  /** Search radius inside the new city region (0 = city tile only). */
  searchRadius?: number;
  /** Optional starter assets only produce a warning when no suitable site exists. */
  optional?: boolean;
}

export interface FoundCityEntry {
  id: string;
  name: string;
  requirements: RequirementSpec[];
  costs: {
    creditsCents: number;
    materials: Partial<Record<PhysicalResourceKey, number>>;
    buildTurns: number;
  };
  population: {
    required: number;
    minDonorPop: number;
    minDonorWorkers: number;
  };
  bootstrap: {
    supplyTurns: number;
    suppliesPer1kPopPerTurn: Partial<Record<PhysicalResourceKey, number>>;
    allowanceTurns: number;
    allowanceCentsPerTurn: number;
    essentialSupplySharePct: number;
  };
  starter: {
    buildings?: Partial<Record<CityBuildingType, number>>;
    assets?: FoundCityStarterAssetSpec[];
  };
}
