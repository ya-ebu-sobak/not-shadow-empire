/** Five base terrain types: 0 liquid, 1 plain, 2 hills, 3 canyon, 4 mountain. */
export type TerrainType = 0 | 1 | 2 | 3 | 4;

export type CoverType = 'none' | 'forest' | 'swamp' | 'arid' | 'ice';

export type PlanetClass =
  | 'terran'
  | 'desert'
  | 'volcanic'
  | 'oceanic'
  | 'ice'
  | 'barren'
  | 'jungle'
  | 'toxic';

export type PlanetAge = 'young' | 'mature' | 'ancient' | 'primordial';

export type Atmosphere = 'breathable' | 'thin' | 'toxic' | 'none';

export type WaterQuality = 'fresh' | 'brackish' | 'toxic';

export type LiquidKind = 'water' | 'lava' | 'acid';

export interface TileHazards {
  rad: number;
  toxin: number;
  volcanic: number;
  acid: number;
}

export type RawResourceType =
  | 'iron'
  | 'water'
  | 'rare'
  | 'coal'
  | 'oil'
  | 'uranium';

export type DerivedResourceType =
  | 'food'
  | 'fuel'
  | 'steel'
  | 'goods'
  | 'hitech'
  | 'ammo'
  | 'credits';

export type RoadTier = 0 | 1 | 2 | 3; // 0:None, 1:Dirt, 2:Highway, 3:Rail

export type BuildingOwnership = 'public' | 'private';

export type BuildMaterial = 'steel';

export type HexBuildingLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type HexUpgradeLevel = 2 | 3 | 4 | 5 | 6 | 7;

export type CivTier = 0 | 1 | 2 | 3;

export type HexBuildingType =
  | 'iron_mine'
  | 'water_pump'
  | 'glacier_water_pump'
  | 'wind_catcher'
  | 'rare_mine'
  | 'coal_mine'
  | 'oil_derrick'
  | 'uranium_mine'
  | 'deep_extractor'
  | 'recycler'
  | 'farm'
  | 'hydroponics'
  | 'truck_station'
  | 'depot'
  | 'wood_power'
  | 'charcoal_kiln'
  | 'coal_power'
  | 'nuclear_plant'
  | 'solar_panel'
  | 'steel_mill'
  | 'refinery'
  | 'biofuel_plant'
  | 'ammo_plant'
  | 'outpost';

export type PhysicalDerivedResourceType = Exclude<DerivedResourceType, 'credits'>;
export type PhysicalResourceKey = RawResourceType | PhysicalDerivedResourceType;
export type CityOverflowMode = 'block' | 'sell';
export type OrderPriority = 'critical' | 'normal';

export type CityBuildingType =
  | 'housing'
  | 'hospital'
  | 'security_hq'
  | 'entertainment_hub'
  | 'city_logistics'
  | 'warehouse'
  | 'hitech_fab'
  | 'consumer_goods_factory';

export type AssetSector =
  | 'farm'
  | 'hydroponics'
  | 'water'
  | 'glacier_water'
  | 'wind_water'
  | 'iron'
  | 'coal'
  | 'oil'
  | 'rare'
  | 'uranium'
  | 'deep_extractor'
  | 'recycler'
  | 'wood_power'
  | 'charcoal_kiln'
  | 'coal_power'
  | 'nuclear_plant'
  | 'solar_panel'
  | 'steel_mill'
  | 'refinery'
  | 'biofuel_plant'
  | 'ammo_plant'
  | 'hitech_fab'
  | 'consumer_goods_factory'
  | 'truck_station'
  | 'depot'
  | 'city_logistics'
  | 'warehouse'
  | 'housing'
  | 'hospital'
  | 'security_hq'
  | 'entertainment_hub'
  | 'heating_plant'
  | 'outpost';

/**
 * Deterministic allocator priority:
 * 1: vital (food, water, housing, hospital, security_hq)
 * 2: energy & logistics
 * 3: raw extraction & scavenging
 * 4: processing / industry
 * 5: services & defense
 */
export type AssetPriority = 1 | 2 | 3 | 4 | 5;

export type SocialClassKey = 'workers' | 'specialists' | 'elites';

export const SOCIAL_CLASS_KEYS: readonly SocialClassKey[] = ['workers', 'specialists', 'elites'];

export type OwnerKey = 'state' | SocialClassKey;

export const OWNER_KEYS: readonly OwnerKey[] = ['state', 'workers', 'specialists', 'elites'];

/** Ownership capital ledger in integer cents. Ownership shares are NEVER stored separately. */
export interface EquityMap {
  state: number;
  workers: number;
  specialists: number;
  elites: number;
}

export interface SocialClassState {
  pop: number;
  /** Liquid living & consumer demand balance in integer cents. */
  walletCents: number;
  /** Capital investment balance (build, expand, equity buyout, loss_call) in integer cents. */
  investPoolCents: number;
  /** Specialist housing payments in the last turn (telemetry only, integer cents). */
  lastHousingPaidCents: number;
  /** Fixed fraction (0..1) of gross inflows immediately transferred to investPool. */
  savingsRate: number;
  /** Income tax rate (0..40, percent). */
  taxRate: number;
  /** Smooth linear share (0..1) of remaining wallet spent on extra demand above base basket. */
  spendRate: number;
  employed: number;
  unemployed: number;
  // Last-turn telemetry (integer cents)
  lastWagesCents: number;
  lastDividendsCents: number;
  lastTaxPaidCents: number;
  lastSavingsTransferCents: number;
  lastBaseConsumptionCents: number;
  lastExtraConsumptionCents: number;
  // Mobility hysteresis counters
  unemploymentStreak: number;
  incomeDropStreak: number;
  prevIncomePerCapitaCents?: number;
}

export type CityClasses = Record<SocialClassKey, SocialClassState>;

export interface ClassMobilityEvent {
  from: SocialClassKey;
  to: SocialClassKey;
  count: number;
  transferredCashCents: number;
}

export interface PropertyAsset {
  id: string;
  cityId: string;
  hexId: string | null; // "x,y" for hex assets; null for city-center urban assets
  sector: AssetSector;
  units: number; // integer 0..hardCap (10 units ≈ 1 legacy level-1 building; max 1000)
  hardCap: number | null; // 300..1000 for hex extraction/agri/water/recycler; null for urban sectors
  cashCents: number; // integer cents working capital buffer
  equityCents: EquityMap; // integer cents capital contributions per owner
  investmentBufferCents: number; // integer cents accumulated toward next unit expansion
  /** Per-owner unspent expansion buffer deposits (sum equals investmentBufferCents). Never included in equityCents or dividends until units are built. */
  investmentBufferByOwnerCents?: EquityMap;
  /** Portion of legacy investmentBufferCents already credited to equityCents in older saves (absorbed on spend/refund to prevent double counting). */
  legacyBufferAlreadyInEquityCents?: EquityMap;
  resource?: RawResourceType; // for deep_extractor
  paused?: boolean;
  /** True when paused automatically by the simulation (idle/zero-input, surplus/no-demand or protected state share) rather than by the player. */
  autoPaused?: boolean;
  /** Why the simulation auto-paused this asset; loss-paused assets require verified unit profitability to resume. */
  autoPausedReason?: 'idle' | 'loss' | 'surplus';
  /** Consecutive turns an auto-paused asset has been ready to resume (hysteresis before unpausing). */
  autoResumeReadyTurns?: number;
  /** Turn when the simulation most recently auto-paused this asset. */
  lastAutoPausedTurn?: number;
  /** Turn when the simulation most recently auto-resumed this asset. */
  lastAutoResumedTurn?: number;
  /** Consecutive turns with zero input coverage (inputRatio === 0). */
  idleTurns?: number;
  /** Accumulated missed steel-upkeep levels (0..3); each level cuts output efficiency by 25% (floor 25%). */
  steelUpkeepDegradation?: number;
  /** Consecutive turns investmentBufferCents > 0 stayed unspent with no active expansion plan or new deposit. */
  bufferIdleTurns?: number;
  builtTurn: number;
  /** Extra loss-pause protection window (turns after builtTurn) for starter assets of a newly founded city. */
  lossGraceTurns?: number;
  /** Turn of the most recent expansion of this asset (blocks further expansion for ASSET_EXPAND_COOLDOWN_TURNS). */
  lastExpandedTurn?: number;
  /** Turn when a staged open construction completed into this asset (prevents duplicate same-turn opens). */
  stagedOpenCompletedTurn?: number;
  // Read-only last-turn telemetry (computed strictly during turn simulation)
  lastRevenueCents?: number;
  /** Full accrued operating cost (wages, upkeep, tax, inputs, energy and logistics). */
  lastOperatingCostCents?: number;
  lastWagesCents?: number;
  lastUpkeepCents?: number;
  lastTaxCents?: number;
  lastDividendCents?: number;
  lastDividendPerUnitCents?: number;
  lastOutput?: number;
  lastWorkersAllocated?: number;
  lastPublicWorkersAllocated?: number;
  lastPrivateWorkersAllocated?: number;
  lastWorkersNeeded?: number;
  lastPublicWagesCents?: number;
  lastPrivateWagesCents?: number;
  lastEnergyAllocated?: number;
  lastEnergyNeeded?: number;
  lastInputRatio?: number;
  /** Fraction of requested inputs physically available before cash/funding limits. */
  lastInputPhysicalRatio?: number;
  lastLisEff?: number;
  lastLossDownsize?: boolean;
  lastPaybackTurns?: number | null;
  /** Manual state-share utilization percentage (0..100, step 10, default 100). Affects only state share. */
  stateLoadPct?: number;
  /** Source wallet that funded the most recent build/expansion/loss_call. */
  lastFundingSource?: string;
  /** Dynamic target utilization (0.1..1.0) lowered when asset is unprofitable & heavily overstocked. */
  targetUtilization?: number;
  /** Earliest turn when targetUtilization may be lowered again (hysteresis pause for demand/price recovery). */
  utilThrottleCooldownUntilTurn?: number;
  /** Consecutive turns operating at a loss (hysteresis against premature closing/reopening). */
  lossStreak?: number;
  /** Short retry cooldown after a co-invest rollback for this asset's expansion. */
  coInvestCooldownUntilTurn?: number;
  /** Turn when this asset was closed or auto-paused due to operating losses. */
  lastLossCloseTurn?: number;
  /** Concrete reason recorded when this asset was closed or auto-paused due to losses. */
  lastLossCloseReason?: string;
  /** Last turn's logistics throughput used (for distributing road upkeep across truck_station). */
  lastLisUsed?: number;
  /** Turn of the last completed equity trade in this asset (prevents same-turn counter trades). */
  lastEquityTradeTurn?: number;
  /** Per-owner trade direction recorded in lastEquityTradeTurn. */
  equityTradeDirections?: Partial<Record<OwnerKey, 'buy' | 'sell'>>;
  /** Per-owner cooldown turn for the (asset, owner) pair. */
  equityTradeCooldownUntil?: Partial<Record<OwnerKey, number>>;
  /** Police non-commercial service telemetry (security_hq only). */
  policeLoad?: number; // 0..1 effective load from actually spent upkeep / full upkeep
  policeFullCostCents?: number;
  policeCollectedCents?: number;
  policeSpentCents?: number;
  policeRefundedCents?: number;
  policeShortfallCents?: number;
  policeDueByOwnerCents?: Partial<Record<OwnerKey, number>>;
  policePaidByOwnerCents?: Partial<Record<OwnerKey, number>>;
  policeShortfallByOwnerCents?: Partial<Record<OwnerKey, number>>;
  policeInvestStopReason?: string;
  policeInvestStopDetail?: PoliceMaterialShortageDetail;
  policeLegacyMigrated?: boolean;
}

export type PoliceMaterialShortageCause =
  | 'private_partial_steel'
  | 'state_steel_locked'
  | 'state_steel_below_reserve'
  | 'remote_steel_only'
  | 'no_steel'
  | 'missing_hitech'
  | 'mixed';

export interface PoliceMaterialShortageDetail {
  classKey: SocialClassKey;
  isOpening: boolean;
  chunkUnits: number;
  requiredSteel: number;
  requiredHitech: number;
  privateSteel: number;
  stateSteel: number;
  /** Required ordinary state reserve floor (30/40/50 policy), not physical warehouse stock. */
  stateSteelReserve: number;
  /** Additional critical steel-chain reserve when it exceeds the ordinary floor. */
  criticalStateSteelReserve?: number;
  stateSteelPurchasable: number;
  stateSaleEnabled: boolean;
  remoteSteel: number;
  privateHitech: number;
  stateHitech: number;
  missingSteel: number;
  missingHitech: number;
  estimatedMaterialCostCents: number;
  estimatedBuildCostCents: number;
  investPoolCents: number;
  cause: PoliceMaterialShortageCause;
  message: string;
}

export interface MoneyTransferRecord {
  turn: number;
  from: string;
  to: string;
  amountCents: number;
  reason: string;
  /** Actual simulation phase that executed the transfer (authoritative for stage audits). */
  stage?: MoneyFlowStage;
}

export type UnitType = 'inf' | 'tank' | 'art' | 'recon';

export type MapLayerMode = 'terrain' | 'resources' | 'logistics' | 'territory';

export interface ResourceDeposit {
  type: RawResourceType;
  richness: 1 | 2 | 3; // 1:Скудное, 2:Обычное, 3:Богатое
  difficulty: 1 | 2 | 3; // 1:Лёгкая, 2:Средняя, 3:Трудная
  reserves: number; // Remaining units in deposit
  maxReserves: number;
}

export interface RuinsDeposit {
  credits: number; // display compatibility; canonical balance is creditsCents
  creditsCents?: number; // integer cents, migrated from credits for older saves
  steel: number;
  iron?: number; // +50% of steel in newly generated ruins; defaults to 0 on legacy saves
  fuel: number;
  rare: number;
  water: number;
  food: number;
  hitech: number;
  maxTotal: number;
}

export interface HexBuilding {
  id: string;
  type: HexBuildingType;
  level: HexBuildingLevel;
  builtTurn: number;
  ownership: BuildingOwnership;
  paused?: boolean;
  productionPct?: number; // 0..100 in 10% steps (default 100)
  resource?: RawResourceType; // для deep_extractor
  investedCost?: ResourceCost;
  demolishPending?: boolean;
}

export interface HexConstructionProject {
  id: string;
  faction: number;
  kind: 'building' | 'upgrade' | 'road';
  buildingType?: HexBuildingType;
  targetBuildingId?: string;
  targetLevel?: HexBuildingLevel;
  targetRoad?: RoadTier;
  ownership?: BuildingOwnership;
  material?: BuildMaterial;
  fundedByPool?: boolean;
  regionCityId?: string;
  supplyCityId?: string;
  turnsDone: number;
  turnsTotal: number;
  materialsTotal: number;
  materialsDelivered: number;
  requiredMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  reservedMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  deliveredMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  /** Keyed material reserves: resource -> owner -> display units. */
  reservedByOwner?: ReservedMaterialsByOwner;
  deliveredByOwner?: ReservedMaterialsByOwner;
  /** Owner whose wallet funded the project (defaults to state for public projects). */
  ownerKey?: OwnerKey;
  waitingForMaterials?: boolean;
  stalledReason?: string;
  cost: ResourceCost;
  engineerCarried?: boolean;
  resource?: RawResourceType;
  roadConnectTo?: [number, number][];
}

export interface CityConstructionProject {
  id?: string;
  building: CityBuildingType;
  material?: BuildMaterial;
  turnsDone: number;
  turnsTotal: number;
  cost: ResourceCost;
  fundedByPrivate?: boolean;
  supplyCityId?: string;
  requiredMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  reservedMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  deliveredMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  /** Keyed material reserves: resource -> owner -> display units. */
  reservedByOwner?: ReservedMaterialsByOwner;
  deliveredByOwner?: ReservedMaterialsByOwner;
  ownerKey?: OwnerKey;
  materialsTotal?: number;
  materialsDelivered?: number;
  waitingForMaterials?: boolean;
  stalledReason?: string;
}

export interface HexTile {
  x: number;
  y: number;
  terrain: TerrainType;
  cover: CoverType;
  /** Normalized planetary/tectonic elevation (0..1+, generator-defined). */
  elevation?: number;
  /** Normalized surface moisture (0..1). */
  moisture?: number;
  /** Normalized precipitation (0..1; 0 in vacuum). */
  precipitation?: number;
  /** Local surface temperature in degrees Celsius. */
  temperature?: number;
  /** Hex-grid distance to the nearest liquid tile (0 on liquid). */
  distanceToCoast?: number;
  /** Agricultural fertility (0..1+, can be modified by planet hazards/climate). */
  fertility?: number;
  hazards: TileHazards;
  /** Hydrological shape marker used by river/lake validation. */
  shape?: 'lake' | 'dry_channel';
  /** Cached flag: this hex borders at least one river edge (riverEdges remains canonical). */
  hasRiver?: boolean;
  /** True when surface water/glacier/river is frozen on this tile depending on season/climate. */
  frozen?: boolean;
  owner: number; // -1 neutral, 0..3 faction index
  regionCityId: string | null; // Nearest regional capital city ID for owned hexes
  road: RoadTier;
  deposit: ResourceDeposit | null;
  ruins: RuinsDeposit | null;
  /** Tile coordinates [cx, cy] of the ruin cluster center (saved during planet generation). */
  ruinClusterCenter?: [number, number];
  /** Precomputed normalized direction vector from this hex toward its ruin cluster center. */
  ruinClusterDir?: { dx: number; dy: number };
  forestTimber?: number;
  forestMaxTimber?: number;
  buildings: HexBuilding[];
  buildingProjects: HexConstructionProject[];
  roadProject: HexConstructionProject | null;
  localStock?: Partial<Record<PhysicalResourceKey, number>>;
  breachTurn?: number;
  battleReconUntilTurn?: number;
  lootRegionId?: number;
}

export interface RegionPolicy {
  /** @deprecated Legacy general wage in credits per 1,000 workers; kept only as a migration source. */
  publicWage?: number;
  incomeTaxRate: number; // % (0 .. 20)
  salesTaxRate: number; // % (0 .. 25)
  subsidyPerTurn: number; // Credits injected per turn from state treasury into citizens
  /** When true (default), state pays the market wage rate for workers. */
  publicWorkerWageMarket?: boolean;
  /** Manual state wage per 1,000 workers (integer cents), used when publicWorkerWageMarket is false. */
  publicWorkerWageCents?: number;
  /** When true (default), state pays the market wage rate for specialists. */
  publicSpecialistWageMarket?: boolean;
  /** Manual state wage per 1,000 specialists (integer cents), used when publicSpecialistWageMarket is false. */
  publicSpecialistWageCents?: number;
  /** Future-reform switch: allow treasury to buy missing food/water/heating essentials from private sellers. Default off. */
  stateEssentialSupplyEnabled?: boolean;
  /** Share (0..100) of remaining essential shortage treasury may buy when stateEssentialSupplyEnabled is true. Default 0. */
  stateEssentialSupplySharePct?: number;
}

export interface CityDemographics {
  births: number;
  deaths: number;
  overcrowdingDeaths: number;
  starvationDeaths: number;
  waterShortageDeaths?: number;
  heatingFuelDeaths?: number;
  affordabilityDeaths?: number;
  foodPhysicalDeficit?: number;
  foodAffordabilityDeficit?: number;
  waterPhysicalDeficit?: number;
  waterAffordabilityDeficit?: number;
  migrationIn: number;
  netChange: number;
}

export interface QoLBreakdown {
  foodScore: number; // 0..12
  waterScore: number; // 0..10
  housingScore: number; // 0..12
  supplyScore: number; // 0..8 (energy + heating + civ fuel) — Тепло
  healthScore: number; // 0..18
  safetyScore: number; // 0..18
  entertainmentScore: number; // 0..18
  squalorPenalty: number; // 0..8
}

export interface CityPrivateEconomy {
  citizenCredits: number;
  regionalPool: number;
  /** Authoritative integer-cent balance for city citizens pool (1 Cr = 100 cents). */
  citizenCreditsCents: number;
  /** Authoritative integer-cent balance for city private investor pool (1 Cr = 100 cents). */
  regionalPoolCents: number;
  lastWagesPaidPublic: number;
  lastWagesPaidPrivate: number;
  lastIncomeTax: number;
  lastSalesTax: number;
  lastPrivateRevenue: number;
  lastPrivateSavings: number;
  lastRetailRevenue?: number;
  lastStateSalesRevenue?: number;
  lastEnergyRevenue?: number;
  lastLogisticsRevenue?: number;
  lastRuinsRevenue?: number;
  lastVillageTradeRevenue?: number;
  lastMaterialSpend?: number;
  publicWorkers: number;
  privateWorkers: number;
  publicJobsNeeded: number;
  privateJobsNeeded: number;
  availableWorkers: number;
  unemployed: number;
  openJobs: number;
  privateBuildingsCount: number;
  privateConfidence: number; // 0..100
  privateWage?: number;
  lastPublicWorkerWageCents?: number;
  lastPublicSpecialistWageCents?: number;
  lastStateWageTopupCents?: number;
  lastStateWageSavingsCents?: number;
  lastWageSwitchedWorkers?: number;
  lastWageSwitchedDirection?: 'to_private' | 'to_public' | 'none';
  lastWageSwitchCapWorkers?: number;
  lastPrivateProjectNote: string | null;
}

export interface CityAutoOrderConfig {
  enabled: boolean;
  criticalTurns: number;
  normalTurns: number;
}

export interface AutoOrderRecord {
  id: string;
  sector: 'public' | 'private';
  category: 'raw' | 'derived';
  resource: PhysicalResourceKey;
  needed: number;
  fulfilled: number;
  unfulfilled: number;
  priority: OrderPriority;
  reason: 'reserve' | 'construction' | 'military';
}

export interface CityLogisticsStats {
  publicUsed: number;
  publicCap: number;
  privateUsed: number;
  privateCap: number;
  publicProd: Partial<Record<PhysicalResourceKey, number>>;
  publicCons: Partial<Record<PhysicalResourceKey, number>>;
  privateProd: Partial<Record<PhysicalResourceKey, number>>;
  privateCons: Partial<Record<PhysicalResourceKey, number>>;
  imports: Partial<Record<PhysicalResourceKey, number>>;
  exports: Partial<Record<PhysicalResourceKey, number>>;
  inTransitIn: Partial<Record<PhysicalResourceKey, number>>;
  inTransitOut: Partial<Record<PhysicalResourceKey, number>>;
  deficits: Partial<Record<PhysicalResourceKey, number>>;
  unfulfilledOrders: Partial<Record<PhysicalResourceKey, number>>;
  overflowBlocked: Partial<Record<PhysicalResourceKey, number>>;
  overflowSold: Partial<Record<PhysicalResourceKey, number>>;
  orders: AutoOrderRecord[];
}

export interface CargoShipment {
  id: string;
  faction: number;
  sector: 'public' | 'private';
  sourceSector?: 'public' | 'private';
  purpose: 'city_order' | 'construction' | 'military';
  sourceCityId: string;
  targetCityId: string;
  targetX: number;
  targetY: number;
  targetProjectId?: string;
  category: 'raw' | 'derived';
  resource: PhysicalResourceKey;
  amount: number;
  route: [number, number][];
  stepIndex: number;
  hexProgress: number;
  turnsRemaining: number;
  totalTurns: number;
  priority: OrderPriority;
  stalled: boolean;
  stallReason?: string;
  stalledTurns?: number;
  lastTurnProgress?: number;
  unitPriceCredits?: number;
  prepaidCredits?: number;
  /** Owner key whose warehouse stock was dispatched (legacy saves default via sector). */
  sourceOwnerKey?: OwnerKey;
  /** Owner key receiving the cargo on delivery. */
  targetOwnerKey?: OwnerKey;
  /** Owner key that paid for the shipment (for refunds). */
  payerOwnerKey?: OwnerKey;
  /** Per-owner prepaid contribution (for multi-pool refunds). */
  prepaidByOwner?: Partial<Record<OwnerKey, number>>;
}

export interface PendingPropertyAssetOrder {
  id: string;
  faction: number;
  cityId: string;
  owner: OwnerKey;
  kind: 'open' | 'expand';
  assetId?: string;
  sector: AssetSector;
  units: number;
  resource?: RawResourceType;
  hexId: string | null;
  x: number;
  y: number;
  hardCap: number | null;
  costCents: number;
  paidCents: number;
  procurementCents?: number;
  requiredSteel: number;
  localSteel: number;
  deliveredSteel: number;
  localHitech?: number;
  /** Purchaser owner key (legacy saves migrate from `owner`). */
  ownerKey?: OwnerKey;
  /** Local materials already consumed from city warehouse keys: resource -> owner -> display units. */
  localByOwner?: ReservedMaterialsByOwner;
  /** Steel delivered by donor shipments, attributed to each source owner key. */
  deliveredByOwner?: Partial<Record<OwnerKey, number>>;
  /** Per-donor steel source records for paying the right seller owner on completion. */
  steelSources?: { cityId: string; ownerKey: OwnerKey; amount: number; unitPriceCents: number }[];
  createdTurn: number;
  /** Starting unit count used when quoting scaled expansion material costs. */
  currentUnits?: number;
  /** Reserve ratio used when quoting scaled expansion material costs. */
  reserveRatio?: number;
  roadPlan?: {
    pathTiles: { x: number; y: number }[];
    neededTiles: { x: number; y: number }[];
  };
}

export type AssetConstructionKind = 'open' | 'expand';
export type AssetConstructionStatus = 'active' | 'frozen' | 'paused';
export type AssetConstructionWaitReason =
  | 'steel'
  | 'hitech'
  | 'budget'
  | 'in_transit'
  | 'paused'
  | 'frozen_stalled'
  | 'frozen_unprofitable'
  | 'captured'
  | null;

export interface AssetConstruction {
  id: string;
  cityId: string;
  /** Owning faction at creation time (checked on city capture so new owner never claims foreign orders). */
  faction: number;
  origin: 'private_ai' | 'player';
  kind: AssetConstructionKind;
  sector: AssetSector;
  hexId: string | null;
  x: number;
  y: number;
  resource?: RawResourceType;
  hardCap: number | null;
  /** Target asset id for `expand` constructions. */
  assetId?: string;
  /** Units to add (`expand`) or create (`open`) at 100%. */
  targetUnits: number;
  /** Starting unit count used for cost quoting (0 for `open`). */
  baseUnits: number;
  reserveRatio: number;
  /** Lead owner key ('state' for player orders, social class key for private AI). */
  owner: OwnerKey;
  /** Monotonic completion progress in integer basis points (0..10_000). */
  progressBps: number;
  /** Total quoted labor/build credits in integer cents. */
  totalCreditsCents: number;
  /** Cumulative labor/build credits already paid directly to builders (integer cents). */
  paidCreditsCents: number;
  /** Required steel in integer stock units (STOCK_SCALE = 100). */
  requiredSteelUnits: number;
  /** Steel already consumed locally or from arrived shipments into completed progress (stock units). */
  consumedSteelUnits: number;
  /** Remote steel already paid and dispatched in transit (stock units). */
  inTransitSteelUnits: number;
  /** Arrived remote steel waiting on site for labor payment/progress advancement (stock units). */
  bufferedSteelUnits: number;
  /** Required electronics (hitech) in integer stock units. */
  requiredHitechUnits: number;
  /** Electronics already consumed into completed progress (stock units). */
  consumedHitechUnits: number;
  /** Actual credits paid per owner (labor + materials) for exact equity calculation at completion. */
  contributionsCents: EquityMap;
  /** Cumulative material costs paid (integer cents). */
  paidMaterialCents: number;
  status: AssetConstructionStatus;
  waitReason: AssetConstructionWaitReason;
  createdTurn: number;
  lastProgressTurn: number;
  /** Consecutive turns with zero progress (private AI auto-freezes at 12). */
  stalledTurns: number;
  /** Consecutive turns spent frozen in frozen_stalled/frozen_unprofitable before timeout auto-cancel. */
  frozenTurns?: number;
  /** Whether the 10% minimum first installment was completed (private AI). */
  downPaymentDone?: boolean;
  /** Monotonic sequence for strict FIFO player order processing. */
  seq: number;
  /** Whether private AI co-investment used multiple classes. */
  hasCoInvestors?: boolean;
  /** Last turn when staged-open co-investment was fully rolled back due to a construction material deficit. */
  coInvestMaterialBlockedTurn?: number;
  /** Construction material whose deficit suspended repeat staged-open co-investment. */
  coInvestMaterialBlockedResource?: PhysicalResourceKey;
  /** Market price of the blocked material when co-investment was suspended. */
  coInvestMaterialBlockedPriceCents?: number;
  /** Accessible stock of the blocked material when co-investment was suspended. */
  coInvestMaterialBlockedAvailUnits?: number;
  /** Short retry cooldown after a co-invest rollback for this construction. */
  coInvestCooldownUntilTurn?: number;
  roadPlan?: {
    pathTiles: { x: number; y: number }[];
    neededTiles: { x: number; y: number }[];
  };
}

export interface CityPendingConstructionsSummary {
  active: number;
  frozen: number;
  paused: number;
  waitReasons: Record<string, number>;
}

export type MarketPricePressure = 'deficit' | 'surplus' | 'balanced';

export type ServiceKey =
  | 'energy'
  | 'logistics'
  | 'heat'
  | 'housing'
  | 'hospital'
  | 'security'
  | 'entertainment'
  | 'warehouse'
  | 'outpost';

export interface CityServiceStats {
  price: number;
  prevPrice: number;
  basePrice: number;
  capacity: number;
  demand: number;
  pressure: MarketPricePressure;
}

export interface CityMarketResourceStats {
  price: number;
  prevPrice: number;
  basePrice: number;
  localProd: number;
  localCons: number;
  localStock: number;
  /** Actual resource movement on each city warehouse during the PropertyAsset turn. */
  publicProd?: number;
  publicCons?: number;
  privateProd?: number;
  privateCons?: number;
  pressure: MarketPricePressure;
  publicBought: number;
  publicSold: number;
  publicCredits: number;
  privateBought: number;
  privateSold: number;
  privateCredits: number;
}

export interface ResourceBreakdownItem {
  label: string;
  detail?: string;
  amount: number;
  tone: 'pos' | 'neg';
}

export interface CityResourceFlowBreakdowns {
  publicSources: Partial<Record<PhysicalResourceKey, ResourceBreakdownItem[]>>;
  publicSinks: Partial<Record<PhysicalResourceKey, ResourceBreakdownItem[]>>;
  privateSources: Partial<Record<PhysicalResourceKey, ResourceBreakdownItem[]>>;
  privateSinks: Partial<Record<PhysicalResourceKey, ResourceBreakdownItem[]>>;
}

export interface CityEnergyFlowBreakdowns {
  energyProduced: number;
  energyRequired: number;
  pubEnergyProduced: number;
  privEnergyProduced: number;
  pubEnergyRequired: number;
  privEnergyRequired: number;
  pubEnergyAllocated: number;
  privEnergyAllocated: number;
  sources: ResourceFlowDetail[];
  sinks: ResourceFlowDetail[];
}

export interface NeutralCityArmy {
  personnel: number;
  targetPersonnel: number;
  unpaidTurns: number;
  shortageTurns: number;
  lastFoodUse: number;
  lastAmmoUse: number;
  lastWages: number;
  /** Tactical Unit representing this city's militia in the shared combat system. */
  unitId?: number;
}

export interface SectorLossCloseState {
  /** Turn when the loss-driven closure/removal occurred. */
  closedTurn: number;
  /** Concrete reason (loss_call/close cause) recorded at closure time. */
  reason: string;
  /** Turn until which reopening the same sector in this city is blocked (exclusive). */
  cooldownUntilTurn: number;
}

export interface PendingSiteRoadTarget {
  sector: AssetSector;
  x: number;
  y: number;
  owner: OwnerKey;
  resource?: RawResourceType;
  createdTurn: number;
}

export interface CityBootstrapSupport {
  turnsLeft: number;
  allowanceCentsPerTurn: number;
  prevEssentialSupplyEnabled?: boolean;
  prevEssentialSupplySharePct?: number;
}

export interface StagedOpenInputFailure {
  /** Construction material that was unavailable when the previous staged open froze/cancelled. */
  resource: PhysicalResourceKey;
  /** Turn when the failure was recorded. */
  turn: number;
  /** Required stock units for launching the sector (cached for diagnostics). */
  requiredUnits: number;
}

export interface City {
  id: string;
  name: string;
  x: number;
  y: number;
  owner: number; // -1 neutral, 0..3 faction
  /** Used only by the isolated neutral-market simulation. */
  privateSectorOnly?: boolean;
  isCapital: boolean;
  pop: number; // Exact integer headcount (e.g. 14000)
  qol: number; // Standard of living 0..100
  civTier: CivTier;
  health: number; // 0..100
  safety: number; // 0..100
  /** Unified security coverage q in [0, 1] (paid police + outposts + army). */
  securityCoverage?: number;
  /** Last-turn reason why private police investment stopped (if any). */
  policeInvestStopReason?: string;
  /** Structured material shortage diagnostics for the last police investment stop. */
  policeInvestStopDetail?: PoliceMaterialShortageDetail;
  /** Last turn concrete reason why opening consumer_goods_factory was blocked (telemetry/diagnostic only). */
  consumerGoodsOpenBlockReason?: string;
  /** Last turn concrete reason why the steel chain (steel_mill + iron/coal) was not launched (telemetry/diagnostic). */
  steelChainOpenBlockReason?: string;
  entertainment: number; // 0..100
  qolBreakdown: QoLBreakdown;
  demographics: CityDemographics;
  /** Authoritative last-turn heating telemetry from PropertyAsset simulation (used by read-only UI breakdown). */
  lastHeatingNeed?: number;
  lastHeatingSupplied?: number;
  lastHeatingFromPlant?: number;
  lastHeatingSatisfied?: number;
  /** Cooldown turn per sector after private AI closes/downsizes an unprofitable asset. */
  privateSectorCooldownUntil?: Partial<Record<AssetSector, number>>;
  /** Resource sites for which a road was started specifically to open a mine/asset there. */
  pendingSiteTargets?: PendingSiteRoadTarget[];
  /** Short cooldown per investment object after a co-invest rollback. */
  coInvestCooldownUntil?: Partial<Record<string, number>>;
  /** Recent staged-open material failures (freeze/cancel); blocks restart until stock covers launch. */
  stagedOpenInputFailures?: Partial<Record<AssetSector, StagedOpenInputFailure>>;
  /** Recorded loss-driven sector closures (turn, reason, hard reopen cooldown). */
  sectorLossClose?: Partial<Record<AssetSector, SectorLossCloseState>>;
  /** Soft repeat-penalty memory per investment need category (AI need equalization). */
  investNeedRepeat?: Partial<Record<string, { streak: number; lastTurn: number }>>;
  /** Dynamic PAYG wage per 1,000 workers per turn (integer cents). */
  workerWageCents: number;
  /** Dynamic specialist wage per 1,000 specialists per turn (integer cents). */
  specialistWageCents: number;
  /** Current informal/subsistence sector capacity (unemployed accommodated). */
  subsistenceCapacity?: number;
  /** Unemployed workers covered by subsistence this turn (excluded from market consumption). */
  subsistenceCovered?: number;
  /** Workers remaining in market consumption this turn (totalWorkers - subsistenceCovered). */
  marketWorkers?: number;
  /** Unemployed workers engaged in cottage/handicraft production this turn. */
  cottageWorkers?: number;
  /** Cottage input route used this turn (iron OR rare, never both). */
  cottageInputResource?: 'iron' | 'rare' | null;
  /** Cottage goods produced this turn (display units). */
  cottageGoodsProduced?: number;
  /** Cottage raw input consumed this turn (display units). */
  cottageInputConsumed?: number;
  /** Reason cottage production did not start this turn, if any. */
  cottageStopReason?: string | null;
  /** Unsold cottage goods stock (stock units) carried to next turn and still payable to workers. */
  cottageGoodsCarryUnits?: number;
  /** Rolling history of steel consumed by construction/upgrades per turn (display units). */
  steelBuildConsumptionHistory?: number[];
  /** Steel consumed by construction/upgrades during the current turn (display units). */
  steelBuildConsumptionThisTurn?: number;
  /** Base subsistence income per 1,000 unemployed (integer cents). */
  subsistenceBaseIncomeCentsPer1k?: number;
  /** Effective subsistence wage floor per 1,000 workers (integer cents). */
  subsistenceWageCents?: number;
  /** Actual dynamic market wage floor applied to workers (integer cents). */
  workerWageFloorCents?: number;
  policy: RegionPolicy;
  privateEco: CityPrivateEconomy;
  /** Authoritative 3-class population, wallet, and investment pool state. */
  classes?: CityClasses;
  /** Mobility transitions executed during the most recent turn. */
  lastClassMobility?: ClassMobilityEvent[];
  builtUnitTurn: number;
  builtBuildingTurn: number;
  buildings: Record<CityBuildingType, number>;
  /** Canonical owner-keyed city warehouse (integer STOCK_SCALE units). */
  warehouse: WarehouseMap;
  /** @deprecated legacy save shape; migrated into warehouse and never written by new logic. */
  publicStock?: FactionStockpile;
  /** @deprecated legacy save shape; migrated into warehouse and never written by new logic. */
  privateStock?: FactionStockpile;
  publicCapacity?: number;
  privateCapacity?: number;
  overflowMode?: CityOverflowMode;
  autoOrderConfig?: CityAutoOrderConfig;
  avgConsumption?: Partial<Record<PhysicalResourceKey, number>>;
  /** Previous turn's opening private stock per resource (used to detect growing private surplus). */
  lastPrivateStock?: Partial<Record<PhysicalResourceKey, number>>;
  /** Previous turn's actual retail revenue paid from the state warehouse per resource (integer cents). */
  lastStateRetailRevenueCents?: Partial<Record<PhysicalResourceKey, number>>;
  logisticsStats?: CityLogisticsStats;
  marketPrices?: Partial<Record<PhysicalResourceKey, number>>;
  /** Authoritative integer-cent local market prices (1 Cr = 100 cents). */
  marketPricesCents?: Partial<Record<PhysicalResourceKey, number>>;
  marketPriceHistory?: Partial<Record<PhysicalResourceKey, number[]>>;
  marketStats?: Partial<Record<PhysicalResourceKey, CityMarketResourceStats>>;
  servicePrices?: Partial<Record<ServiceKey, number>>;
  /** Authoritative integer-cent local dynamic service prices (1 Cr = 100 cents). */
  servicePricesCents?: Partial<Record<ServiceKey, number>>;
  servicePriceHistory?: Partial<Record<ServiceKey, number[]>>;
  serviceStats?: Partial<Record<ServiceKey, CityServiceStats>>;
  /** Authoritative per-source/per-sink breakdown recorded during runCityPropertyTurn. */
  lastResourceFlowBreakdowns?: CityResourceFlowBreakdowns;
  /** Authoritative energy sources/sinks recorded during runCityPropertyTurn. */
  lastEnergyFlowBreakdowns?: CityEnergyFlowBreakdowns;
  pausedBuildings?: Partial<Record<CityBuildingType, number>>;
  buildingRates?: Partial<Record<CityBuildingType, number>>;
  buildingCosts?: Partial<Record<CityBuildingType, ResourceCost[]>>;
  pendingDemolishes?: Partial<Record<CityBuildingType, number>>;
  neutralArmy?: NeutralCityArmy;
  construction: CityConstructionProject | null;
  /** Temporary founding support: cash allowance and policy bootstrap state. */
  bootstrapSupport?: CityBootstrapSupport;
}

export interface FoundCityPopSource {
  cityId: string;
  workers: number;
  specialists: number;
  elites: number;
  walletShare: {
    workers?: { num: number; den: number };
    specialists?: { num: number; den: number };
    elites?: { num: number; den: number };
  };
}

export interface FoundCityRoadEdge {
  a: [number, number];
  b: [number, number];
}

export interface FoundCityProject {
  id: string;
  faction: number;
  x: number;
  y: number;
  entryId: string;
  anchorCityId: string;
  turnsDone: number;
  turnsTotal: number;
  popRequired: number;
  popSources: FoundCityPopSource[];
  cost: ResourceCost;
  /** Road construction cost included in the project budget (credits/materials). */
  roadCost?: ResourceCost;
  /** Pre-planned road edges connecting the new city to the supplier network and starter assets. */
  roadEdges?: FoundCityRoadEdge[];
  supplyCost: ResourceCost;
  requiredMaterials: Partial<Record<PhysicalResourceKey, number>>;
  reservedMaterials: Partial<Record<PhysicalResourceKey, number>>;
  reservedByOwner: ReservedMaterialsByOwner;
  reservedSupplies: Partial<Record<PhysicalResourceKey, number>>;
  supplyReservedByOwner: ReservedMaterialsByOwner;
  procurementCredits: number;
  supplyProcurementCredits: number;
  supplyCityId: string;
  /** Turn when the project was started; used for deterministic naming previews. */
  createdTurn?: number;
}

export interface Village {
  id: string;
  name: string;
  x: number;
  y: number;
  pop: number; // Exact integer headcount (e.g. 5000..75000)
  maxPop: number;
  qol: number; // Local survival QoL (12..19)
  lastMigrationOut: number;
  lastTargetCityName: string | null;
  creditsCents?: number;
}

export interface UnitModel {
  id: string;
  lineageId: string;
  faction: number;
  chassis: UnitType;
  name: string;
  kind: 'personnel' | 'vehicle';
  fullSize: number;
  step: number;
  minFormSize: number;
  crewPerVehicle: number;
  cargoPerVehicle: number;
  weaponTier: number;
  armorTier: number;
  mobilityTier: number;
  softAtk: number;
  hardAtk: number;
  penetration: number;
  armor: number;
  softArmor: number;
  softDef: number;
  hardDef: number;
  recon: number;
  concealment: number;
  mv: number;
  range: number;
  softness: number;
  foodPerTurn: number;
  fuelPerMove: number;
  ammoPerAttack: number;
  supplyCapacity: number;
  designRoll: number;
  fieldXp: number;
  designVersion: number;
  cost: ResourceCost;
}

export interface Unit {
  id: number;
  modelId: string;
  type: UnitType;
  x: number;
  y: number;
  owner: number;
  size: number;
  hp?: number; // legacy fallback only
  mv: number;
  attacked: boolean;
  morale: number;
  readiness: number;
  experience: number;
  entrenchment: number;
  fuel: number;
  ammo: number;
  food: number;
  breakthrough: 0 | 1 | 2;
  suppression: number;
  recentLossFrac: number;
  carriedBy: number | null;
  cargoUnitId: number | null;
  isHq: boolean;
  hqId: number | null;
  attachedIds: number[];
  movedThisTurn?: boolean;
  disembarkedThisTurn?: boolean;
  raiderResupplying?: boolean;
  raiderGoalRegionId?: number | null;
  patrolTarget?: [number, number] | null;
  /** Last walked hex path (including start and destination) for canvas move animation. */
  lastMovePath?: [number, number][] | null;
  /** Persistent multi-turn movement queue (ordered hexes to visit, excluding current hex). */
  moveQueue?: [number, number][] | null;
}

export interface ReservePool {
  faction: number;
  modelId: string;
  amount: number;
  hungryPenalty?: boolean;
  hungryAmount?: number;
}

export interface TrainingOrder {
  id: number;
  faction: number;
  modelId: string;
  amount: number;
  turnsLeft: number;
  cost: ResourceCost;
  popReserved: number;
  popSources?: Array<{ cityId: string; amount: number }>;
  cityId?: string; // City whose citizens received the training wages
  hungryPenalty?: boolean;
}

export interface CasualtyReturnOrder {
  id: number;
  faction: number;
  modelId: string;
  amount: number;
  crewAmount: number;
  turnsLeft: number;
  source: 'wounded' | 'repair' | 'crew';
}

export interface BattleStageReport {
  stage: number;
  apBefore: number;
  apAfter: number;
  intensity: number;
  breakthroughChance?: number;
  breakthroughSuccess?: boolean;
  breachedNow?: boolean;
  ambush?: boolean;
  atkEff: number;
  defEff: number;
  atkLoss: number;
  defLoss: number;
  passLoss: number;
  atkMoraleDrop: number;
  defMoraleDrop: number;
  atkReadinessDrop: number;
  defReadinessDrop: number;
  note?: string;
}

export interface BattleReport {
  id: number;
  turn: number;
  attackerId: number;
  defenderId: number;
  attackerName: string;
  defenderName: string;
  attackerOwner: number;
  defenderOwner: number;
  x: number;
  y: number;
  winner: 'attacker' | 'defender';
  outcome: 'destroyed' | 'routed' | 'held' | 'atk_routed' | 'atk_withdrew';
  stages: BattleStageReport[];
  atkStartSize: number;
  atkEndSize: number;
  defStartSize: number;
  defEndSize: number;
  passLossTotal: number;
  atkMoraleRecovered: number;
  breached: boolean;
  exploitGranted: boolean;
  apLeft: number;
  atkAmmoSpent: number;
  defAmmoSpent: number;
  atkWoundedQueued: number;
  defWoundedQueued: number;
  winnerRepairQueued: number;
  atkCrewQueued: number;
  defCrewQueued: number;
  isAmbush?: boolean;
}

export interface CombatPreview {
  canAttack: boolean;
  reason?: string;
  accuracy: 'high' | 'medium' | 'low';
  detection: 0 | 1 | 2;
  expectedStages: number;
  apAfterWin: number;
  notEnoughAp: boolean;
  defLossAvg: number;
  defLossMin: number;
  defLossMax: number;
  atkLossAvg: number;
  atkLossMin: number;
  atkLossMax: number;
  breakthroughChance: number | null;
  breakthroughLabel: 'низкий' | 'средний' | 'высокий';
  hasBreakthroughPenalty: boolean;
  probableOutcome: 'destroyed' | 'retreat' | 'hold' | 'atk_retreat';
  ammoCostEst: number;
  warnings: string[];
}

export interface FactionStockpile {
  raw: Record<RawResourceType, number>;
  derived: Record<DerivedResourceType, number>;
}

/** Canonical city warehouse stored in integer hundredths of a resource unit (STOCK_SCALE). */
export type WarehouseMap = Record<PhysicalResourceKey, Record<OwnerKey, number>>;

/** Per-resource, per-owner reserved quantities (display units) used by construction projects. */
export type ReservedMaterialsByOwner = Partial<
  Record<PhysicalResourceKey, Partial<Record<OwnerKey, number>>>
>;

/** Auditable physical stock movement record (in integer stock units). */
export interface StockTransferRecord {
  turn: number;
  cityId: string;
  resource: PhysicalResourceKey;
  units: number;
  fromOwner: OwnerKey;
  toOwner?: OwnerKey;
  consumed?: boolean;
  sink?: boolean;
  reason: string;
  assetIds?: string[];
  paidCents: number;
  internal?: boolean;
}

export interface RegionEconomySnapshot {
  cityId: string;
  cityName: string;
  pop: number;
  housingCap: number;
  overcrowded: boolean;
  qol: number;
  civTier: CivTier;
  health: number;
  safety: number;
  entertainment: number;
  hasRiver: boolean;
  heatingNeed: number;
  heatingSatisfied: number; // 0..1
  fuelNeed: number;
  fuelSatisfied: number; // 0..1
  qolBreakdown: QoLBreakdown;
  birthsEst: number;
  deathsEst: number;
  overcrowdingDeathsEst: number;
  starvationDeathsEst?: number;
  availableWorkers: number;
  publicJobsNeeded: number;
  privateJobsNeeded: number;
  publicWorkers: number;
  privateWorkers: number;
  publicWorkforceRatio: number;
  privateWorkforceRatio: number;
  unemployed: number;
  openJobs: number;
  publicWagesCost: number;
  privateWagesPaid: number;
  citizenSpending: number;
  incomeTaxCollected: number;
  salesTaxCollected: number;
  subsidyCost: number;
  privateRevenue: number;
  privatePoolSaveEst: number;
  citizenCredits: number;
  regionalPool: number;
  privateWagesCost?: number;
  privateWage: number;
  maxAffordablePrivateWage: number;
  laborCompetition: boolean;
  publicWorkerWageCents?: number;
  publicSpecialistWageCents?: number;
  marketWorkerWageCents?: number;
  marketSpecialistWageCents?: number;
  publicWorkerWageMarket?: boolean;
  publicSpecialistWageMarket?: boolean;
  wageSwitchedWorkers?: number;
  wageSwitchedDirection?: 'to_private' | 'to_public' | 'none';
  wageSwitchCapWorkers?: number;
  privateBuildingsCount: number;
  privateRetailRevenue: number;
  privateStateSalesRevenue: number;
  privateEnergyRevenue: number;
  privateLogisticsRevenue: number;
  privateRuinsRevenue: number;
  privateVillageTradeRevenue: number;
  villageTradeVolume: number;
  privateOutputValue: number;
  privateMaterialSpend: number;
  privateDividends: number;
  privatePoolPayrollDraw: number;
  stateRetailCredits: number;
}

export interface ResourceFlowSubDetail {
  label: string;
  amount?: number;
  valueText?: string;
  detail?: string;
  tone?: 'pos' | 'neg' | 'neutral' | 'warn';
}

export interface ResourceFlowDetail {
  label: string;
  amount: number;
  subTitle?: string;
  subDetails?: ResourceFlowSubDetail[];
  note?: string;
}

export interface EconomyBreakdown {
  rawProduced: Record<RawResourceType, number>;
  rawLostToLogistics: Record<RawResourceType, number>;
  rawConsumed: Record<RawResourceType, number>;
  rawNet: Record<RawResourceType, number>;
  rawSources: Record<RawResourceType, ResourceFlowDetail[]>;
  rawSinks: Record<RawResourceType, ResourceFlowDetail[]>;
  derivedProduced: Record<DerivedResourceType, number>;
  derivedConsumed: Record<DerivedResourceType, number>;
  derivedNet: Record<DerivedResourceType, number>;
  derivedSources: Record<DerivedResourceType, ResourceFlowDetail[]>;
  derivedSinks: Record<DerivedResourceType, ResourceFlowDetail[]>;
  privateRawProduced: Record<RawResourceType, number>;
  privateRawConsumed: Record<RawResourceType, number>;
  privateRawNet: Record<RawResourceType, number>;
  privateDerivedProduced: Record<DerivedResourceType, number>;
  privateDerivedConsumed: Record<DerivedResourceType, number>;
  privateDerivedNet: Record<DerivedResourceType, number>;
  b2gTradeCredits: number;
  b2pTradeCredits: number;
  autoB2pTradeCredits: number;
  stateRetailCredits: number;
  privateEnergyTariffTotal: number;
  privateLogisticsTariffTotal: number;
  villageTradeVolume: number;
  villageTradeCredits: number;
  villageTradeNetCredits: number;
  villageTradeSalesTax: number;
  villageTradeBreakdown: {
    steel: number;
    fuel: number;
    hitech: number;
  };
  energyProduced: number;
  energyRequired: number;
  energyRatio: number; // 0..1
  pubEnergyProduced: number;
  privEnergyProduced: number;
  pubEnergyRequired: number;
  privEnergyRequired: number;
  pubEnergyRatio: number;
  privEnergyRatio: number;
  pubBoughtPrivEnergy: number;
  privBoughtPubEnergy: number;
  autoProcureEnergy: boolean;
  energySources: ResourceFlowDetail[];
  energySinks: ResourceFlowDetail[];
  waterRatio: number; // 0..1
  populationTotal: number;
  housingCapTotal: number;
  avgQol: number;
  citizenCreditsTotal: number;
  regionalPoolTotal: number;
  publicWagesTotal: number;
  privateWagesTotal: number;
  citizenSpendingTotal: number;
  incomeTaxTotal: number;
  salesTaxTotal: number;
  subsidiesTotal: number;
  ruinsCreditsTotal: number;
  emissionCreditsTotal: number;
  civHeatCoalConsumed: number;
  civFuelConsumed: number;
  workforceUsed: number;
  workforceAvailable: number;
  publicWorkforceUsed: number;
  privateWorkforceUsed: number;
  privateBuildingsTotal: number;
  lisGenerated: number;
  lisUsed: number;
  pubLisGenerated: number;
  privLisGenerated: number;
  pubLisUsed: number;
  privLisUsed: number;
  pubLisRatio: number;
  privLisRatio: number;
  pubBoughtPrivLis: number;
  privBoughtPubLis: number;
  autoProcureLogistics: boolean;
  logisticsSources: ResourceFlowDetail[];
  logisticsSinks: ResourceFlowDetail[];
  bottleneckHexes: number;
  disconnectedBuildings: number;
  regions: RegionEconomySnapshot[];
  buildingAllocations: Record<string, number>;
  cityLogisticsFlows?: Record<
    string,
    {
      pubProd: Partial<Record<PhysicalResourceKey, number>>;
      privProd: Partial<Record<PhysicalResourceKey, number>>;
      pubCons: Partial<Record<PhysicalResourceKey, number>>;
      privCons: Partial<Record<PhysicalResourceKey, number>>;
      deficits: Partial<Record<PhysicalResourceKey, number>>;
      tileBuffered: {
        x: number;
        y: number;
        sector: 'public' | 'private';
        resource: PhysicalResourceKey;
        amount: number;
      }[];
      tileHauled: {
        x: number;
        y: number;
        sector: 'public' | 'private';
        resource: PhysicalResourceKey;
        amount: number;
      }[];
    }
  >;
}

export interface HexLogisticsInfo {
  availableLis: number;
  storageDeliveryLis: number;
  usedLis: number;
  efficiency: number;
  inSupply: boolean;
  sourceDist: number;
  isBottleneck: boolean;
  loadRatio?: number;
  supplyNodeId?: string | null;
  supplyNodeKind?: 'city' | 'hq' | 'depot' | 'outpost' | null;
  supplyRouteCut?: boolean;
}

export interface LogisticsEdgeInfo {
  a: [number, number];
  b: [number, number];
  load: number;
  capacity: number;
  ratio: number;
  cut: boolean;
  bottleneck: boolean;
}

export interface SupplyNodeInfo {
  id: string;
  kind: 'city' | 'hq' | 'depot' | 'outpost';
  x: number;
  y: number;
  name: string;
  connectedToNetwork: boolean;
  range: number;
}

export interface LogisticsSnapshot {
  hexes: Record<string, HexLogisticsInfo>;
  edges?: Record<string, LogisticsEdgeInfo>;
  supplyNodes?: SupplyNodeInfo[];
  unreachableCities?: string[];
  bottleneckHexes?: string[];
  cutHexes?: string[];
  totalGenerated: number;
  totalUsed: number;
  pubGenerated?: number;
  privGenerated?: number;
  pubUsed?: number;
  privUsed?: number;
  pubBoughtPriv?: number;
  privBoughtPub?: number;
  pubRatio?: number;
  privRatio?: number;
  autoProcureLogistics?: boolean;
  bottleneckCount: number;
  disconnectedCount: number;
}

export type AiDifficulty = 'relaxed' | 'standard' | 'hard';

export interface PlanetConfig {
  seed: number;
  size: 0 | 1 | 2;
  /** Planet class preset; required. */
  planetClass: PlanetClass;
  /** Optional class key axes; absent values are derived deterministically from class + seed. */
  planetAge?: PlanetAge;
  gravity?: number;
  solarOutput?: number;
  axialTilt?: number;
  /** Explicit overrides for derived passport fields (UI/tests). */
  atmosphere?: Atmosphere;
  rhl?: number;
  bhl?: number;
  waterQuality?: WaterQuality;
  seasons?: number;
  moisture?: number;
  precipitation?: number;
  /** Legacy override sliders on top of the planet class preset. */
  water?: 0 | 1 | 2;
  climate?: 0 | 1 | 2;
  ruggedness?: 0 | 1 | 2;
  players: number;
  debugLogEnabled?: boolean;
  noEnemies?: boolean;
  noNeutrals?: boolean;
  /** Optional AI economic profile scaling; absent means 'standard'. */
  aiDifficulty?: AiDifficulty;
  /** Pre-fall planet population (750,000 .. 1,000,000,000,000). */
  preFallPopulation?: number;
  /** Randomize pre-fall population logarithmically and hide population/ruins/road counts during setup. */
  randomizePreFallPopulation?: boolean;
}

export interface ResolvedPlanet {
  planetClass: PlanetClass;
  planetAge: PlanetAge;
  gravity: number;
  solarOutput: number;
  axialTilt: number;
  atmosphere: Atmosphere;
  rhl: number;
  bhl: number;
  hazardExposure: number;
  seasons: number;
  moisture: number;
  precipitation: number;
  waterQuality: WaterQuality;
  baseTemperatureC: number;
  seasonTemperatures: number[];
  liquidKind: LiquidKind;
  solarEfficiency: number;
}

export interface PlanetClampedField {
  field: string;
  from: string | number | boolean | null;
  to: string | number | boolean | null;
  reason: string;
}

export interface PlanetTypeShare {
  terrain: TerrainType;
  cover: CoverType;
  count: number;
  share: number;
}

export interface PlanetRiverStats {
  count: number;
  totalEdges: number;
  frozenEdges: number;
  dryChannels: number;
  lakes: number;
}

export interface PlanetStartCheck {
  faction: number;
  x: number;
  y: number;
  waterAccessible: boolean;
  foodAccessible: boolean;
  ok: boolean;
  reason?: string;
}

export interface PlanetReport {
  clampedFields: PlanetClampedField[];
  rerolledSeeds: number[];
  unreachableSpawns: Array<{ x: number; y: number; reason: string }>;
  typeShares: PlanetTypeShare[];
  riverStats: PlanetRiverStats;
  startChecks: PlanetStartCheck[];
  invalidTiles: Array<{ x: number; y: number; reason: string }>;
}

/**
 * Deterministic visual identity for a planet. All colors are plain hex/rgb strings
 * so the terrain raster worker can consume the serialized theme without DOM access.
 */
export interface PlanetVisualTheme {
  signature: string;
  archetype: string;
  terrainColors: Record<TerrainType, string>;
  coverColors: Record<'arid' | 'ice' | 'swamp', string>;
  waterShallow: string;
  waterDeep: string;
  waterShore: string;
  beach: string;
  snow: string;
  ice: string;
  rock: string;
  forest: {
    coniferHue: number;
    coniferSat: number;
    coniferLight: number;
    deciduousHue: number;
    deciduousSat: number;
    deciduousLight: number;
  };
  river: {
    main: string;
    shallow: string;
    ice: string;
  };
  ruinsTint: string;
  lavaGlow: boolean;
  /** Optional forest ground/undergrowth colors (fall back to baseline constants). */
  forestGround?: string;
  forestUnderstory?: string;
}

export interface PlayerSlot {
  id: string;
  name: string;
  isAI: boolean;
  color: string;
}

/** Optional human-player state investment autopilot (runs every 3 turns). */
export interface StateAutoInvestConfig {
  enabled: boolean;
  /** Share of treasury available for state investment on an autopilot turn (0..100). */
  treasurySharePct: number;
  lastRunTurn?: number;
}

export type GamePhase = 'setup' | 'play';

export interface BanditGang {
  id: number; // Negative faction ID (-1, -2, -3, ...)
  name: string;
  color: string;
  fillColor: string;
}

export interface LootRegion {
  id: number;
  centerX: number;
  centerY: number;
  tileCount: number;
  loot: number;
  maxLoot: number;
  regenPerTurn: number;
  hasVillage: boolean;
}

export interface AiDecisionOption {
  id: string;
  kind: string;
  utility?: number;
  summary?: string;
}

export interface AiDecisionRejection {
  id: string;
  reason: string;
}

export interface AiDecisionRecord {
  turn: number;
  faction: number;
  profile: string;
  needId: string | null;
  options: AiDecisionOption[];
  chosen: string | null;
  rejected: AiDecisionRejection[];
  budgets: Record<string, number>;
  note?: string;
}

export interface GameState {
  version: number;
  phase: GamePhase;
  config: PlanetConfig;
  planetName: string;
  /** Resolved planetary passport (derived from config + seed). */
  planet: ResolvedPlanet;
  /** Generation/validation report persisted with the save. */
  planetReport: PlanetReport;
  /** Current world season index (0..planet.seasons-1), advanced every PLANET_SEASON_LENGTH_TURNS turns. */
  seasonIndex: number;
  /** Visual identity computed once during planet generation and persisted with the save. */
  planetVisualTheme: PlanetVisualTheme;
  width: number;
  height: number;
  turn: number;
  currentFaction: number;
  players: PlayerSlot[];
  tiles: HexTile[];
  riverEdges: string[]; // Normalized "x1,y1|x2,y2" hex-edge river segments
  /** Normalized "x1,y1|x2,y2" hex-edge canyon fissures. Impassable: units, logistics and roads cannot cross these edges. */
  canyonEdges?: string[];
  roadEdges?: Record<string, RoadTier>; // Normalized "x1,y1|x2,y2" explicit road connections -> RoadTier
  /** Cached sum of all road edge tiers on the map (updated on build/upgrade/demolish). */
  totalRoadLevel?: number;
  cities: City[];
  villages: Village[];
  units: Unit[];
  nextUnitId: number;
  models: UnitModel[];
  nextModelId: number;
  reserves: ReservePool[];
  trainingQueue: TrainingOrder[];
  nextOrderId: number;
  returnQueue?: CasualtyReturnOrder[];
  lastBattleReport?: BattleReport | null;
  nextReportId?: number;
  stockpiles: FactionStockpile[];
  privateStockpiles: FactionStockpile[];
  /** Authoritative integer-cent faction treasuries (1 Cr = 100 cents). */
  treasuryCents: number[];
  /** Single authoritative registry of all economic assets (both faction and neutral cities). */
  assets: PropertyAsset[];
  nextAssetId: number;
  /** Last turn's exact integer-cent ledger for auditing. */
  lastTransferLedger?: MoneyTransferRecord[];
  /** Physical stock movement audit trail (integer stock units). */
  stockLedger?: StockTransferRecord[];
  /** Refusal reason from the most recent OPEN_HEX_ASSET action, if any. */
  lastAssetOpenError?: string | null;
  /** Last turn's global money conservation drift in integer cents (must always be 0). */
  lastMoneyDriftCents?: number;
  cargoShipments?: CargoShipment[];
  nextShipmentId?: number;
  nextPendingAssetOrderId?: number;
  pendingAssetOrders?: PendingPropertyAssetOrder[];
  nextAssetConstructionId?: number;
  assetConstructions?: AssetConstruction[];
  autoProcurePrivate: boolean[];
  autoProcureEnergy?: boolean[];
  autoProcureLogistics?: boolean[];
  autoTradeRules?: Partial<Record<TradableResourceKey, AutoTradeRule>>[];
  /** Per-faction optional state-investment autopilot configuration. */
  stateAutoInvest?: StateAutoInvestConfig[];
  research?: string[][]; // [faction] -> id изученных технологий (на будущее)
  /** Global spoilage multiplier hook for future research/tech (default 1.0). */
  spoilageMultiplier?: number;
  lastRaiderSpawnTurn?: number;
  banditGangs?: BanditGang[];
  lootRegions?: LootRegion[];
  debugLog?: DebugEconomyLog;
  /** Bounded structural journal of economic AI decisions (debug/audit). */
  aiDecisionJournal?: AiDecisionRecord[];
  /** Active staged new-city founding projects. */
  foundCityProjects?: FoundCityProject[];
  /** Monotonic counter for generated city ids (city-<n>). */
  nextCityId?: number;
  /** Monotonic counter for found-city project ids (fp-<n>). */
  nextFoundCityProjectId?: number;
  log: string[];
  winner: number | null;
}

export type WalletId =
  | 'treasury'
  | 'citizens'
  | 'privatePool'
  | 'workersWallet'
  | 'specialistsWallet'
  | 'elitesWallet'
  | 'investPool.workers'
  | 'investPool.specialists'
  | 'investPool.elites'
  | 'asset'
  | 'assetBuffer'
  | 'village'
  | 'ruins'
  | 'external';

export type MoneyFlowStage =
  | 'prep'
  | 'construction'
  | 'economy'
  | 'overflow'
  | 'private_ai'
  | 'auto_orders'
  | 'militia'
  | 'action';

export interface MoneyFlowLine {
  label: string;
  from: WalletId;
  to: WalletId;
  amount: number;
  stage: MoneyFlowStage;
  note?: string;
}

export interface WalletAudit {
  before: number;
  after: number;
  inflows: number;
  outflows: number;
  expectedAfter: number;
  drift: number;
}

export interface DebugStageDrift {
  stage: MoneyFlowStage;
  label: string;
  treasuryDelta: number | null;
  citizensDelta: number;
  poolDelta: number;
  assetDelta?: number | null;
  assetBufferDelta?: number | null;
  treasuryLogged: number | null;
  citizensLogged: number;
  poolLogged: number;
  assetLogged?: number | null;
  assetBufferLogged?: number | null;
  treasuryDrift: number | null;
  citizensDrift: number;
  poolDrift: number;
  assetDrift?: number | null;
  assetBufferDrift?: number | null;
}

export type DebugAnomalyCategory = 'money' | 'resources' | 'market' | 'labor';
export type DebugAnomalySeverity = 'warn' | 'critical';

export interface DebugAnomaly {
  id: string;
  category: DebugAnomalyCategory;
  severity: DebugAnomalySeverity;
  code: string;
  title: string;
  detail: string;
  value?: number;
  cityId?: string;
  cityName?: string;
}

export interface DebugResourceSnapshot {
  pubProd: number;
  privProd: number;
  pubCons: number;
  privCons: number;
  lostLogistics: number;
  net: number;
  pubStock: number;
  privStock: number;
  overflowBlocked: number;
  overflowSold: number;
  deficit: number;
  turnsCover: number | null;
}

export interface DebugClassSnapshot {
  classKey: SocialClassKey;
  pop: number;
  employed: number;
  unemployed: number;
  wallet: number;
  investPool: number;
  wages: number;
  dividends: number;
  taxPaid: number;
  savingsTransfer: number;
  baseConsumption: number;
  extraConsumption: number;
  savingsRate: number;
  taxRate: number;
  spendRate: number;
  /** Class wage rate in integer cents per 1,000 workers (0 for elites/no wage). */
  wageRateCents?: number;
  /** Public (state) class wage rate in integer cents per 1,000 workers (0 for elites). */
  publicWageRateCents?: number;
  /** Whether state wage follows market rate for this class. */
  publicWageMarket?: boolean;
  /** Housing paid by this class in the logged turn, integer cents. */
  housingPaidCents?: number;
}

export interface DebugMarketPriceSnapshot {
  price: number;
  basePrice: number;
  pctOfBase: number;
}

export interface DebugFundingEvent {
  reason: string;
  source: string;
  amount: number;
}

export interface DebugCitySummary {
  cityId: string;
  cityName: string;
  pop: number;
  housingCap: number;
  qol: number;
  civTier: CivTier;
  births: number;
  deaths: number;
  overcrowdingDeaths: number;
  starvationDeaths: number;
  waterShortageDeaths?: number;
  heatingFuelDeaths?: number;
  affordabilityDeaths?: number;
  migrationIn: number;
  availableWorkers: number;
  publicWorkers: number;
  privateWorkers: number;
  unemployed: number;
  /** Unemployed workers actually competing on the market (excludes subsistence-covered). */
  marketUnemployed?: number;
  openJobs: number;
  laborCompetition: boolean;
  /** @deprecated Legacy snapshot field, kept for reading old debug logs. */
  publicWage?: number;
  workerWageCents: number;
  specialistWageCents: number;
  publicWorkerWageCents?: number;
  publicSpecialistWageCents?: number;
  publicWorkerWageMarket?: boolean;
  publicSpecialistWageMarket?: boolean;
  publicWagesPaid?: number;
  privateWagesPaid?: number;
  stateWageTopup?: number;
  stateWageSavings?: number;
  wageSwitchedWorkers?: number;
  wageSwitchedDirection?: 'to_private' | 'to_public' | 'none';
  wageSwitchCapWorkers?: number;
  subsistenceCapacity?: number;
  subsistenceCovered?: number;
  marketWorkers?: number;
  cottageWorkers?: number;
  cottageInputResource?: 'iron' | 'rare' | null;
  cottageGoodsProduced?: number;
  cottageInputConsumed?: number;
  cottageStopReason?: string | null;
  subsistenceWageCents?: number;
  workerWageFloorCents?: number;
  privateWage: number;
  citizenCreditsCents: number;
  regionalPoolCents: number;
  foodDeficit: number;
  foodPhysicalDeficit?: number;
  foodAffordabilityDeficit?: number;
  militiaPersonnel?: number;
  militiaWages?: number;
  classes?: Record<SocialClassKey, DebugClassSnapshot>;
  classMobility?: ClassMobilityEvent[];
  marketPrices?: Partial<Record<PhysicalResourceKey, DebugMarketPriceSnapshot>>;
  fundingEvents?: DebugFundingEvent[];
  policeCoverage?: number;
  policeUpkeepDueCents?: number;
  policeUpkeepCollectedCents?: number;
  policeUpkeepSpentCents?: number;
  policeUpkeepRefundedCents?: number;
  policeShortfallCents?: number;
  policeInvestStopReason?: string;
  policeInvestStopDetail?: PoliceMaterialShortageDetail;
  pendingConstructions?: CityPendingConstructionsSummary;
  consumerGoodsOpenBlockReason?: string;
  steelChainOpenBlockReason?: string;
  issues: string[];
}

export interface TreasuryIncomeBreakdown {
  incomeTax: number;
  tradeTax: number;
  dividends: number;
  serviceFees: number;
  other: number;
  total: number;
}

export interface DebugTurnLogEntry {
  id: number;
  turn: number;
  kind: 'faction' | 'neutral_city';
  faction: number;
  cityId?: string;
  cityName?: string;
  subjectName: string;
  isAI: boolean;
  timestamp: string;
  wallets: {
    treasury: WalletAudit | null;
    citizens: WalletAudit;
    /** Legacy aggregate across all three class investPool wallets. */
    privatePool: WalletAudit;
    'investPool.workers': WalletAudit;
    'investPool.specialists': WalletAudit;
    'investPool.elites': WalletAudit;
    asset?: WalletAudit | null;
    assetBuffer?: WalletAudit | null;
    workersWallet?: WalletAudit;
    specialistsWallet?: WalletAudit;
    elitesWallet?: WalletAudit;
  };
  flowLines: MoneyFlowLine[];
  stageDrifts: DebugStageDrift[];
  /** All external inflows (external world + ruins + villages). */
  externalIn: number;
  /** All external outflows (external world + ruins + villages). */
  externalOut: number;
  ruinsIn?: number;
  ruinsOut?: number;
  villageIn?: number;
  villageOut?: number;
  externalWorldIn?: number;
  externalWorldOut?: number;
  internalBalanceDrift: number;
  treasuryPayRatio: number | null;
  collectScale: number | null;
  /** Breakdown of treasury inflows for the turn by source category. */
  treasuryIncomeBreakdown?: TreasuryIncomeBreakdown;
  resources: Partial<Record<PhysicalResourceKey, DebugResourceSnapshot>>;
  energyRatio: number;
  pubEnergyRatio: number;
  privEnergyRatio: number;
  lisUsed: number;
  lisGenerated: number;
  bottleneckHexes: number;
  disconnectedBuildings: number;
  stalledShipments: number;
  unfulfilledOrders: number;
  stalledProjects: number;
  congestedShipments: number;
  totalOverflowBlocked: number;
  totalOverflowSold: number;
  populationTotal: number;
  housingCapTotal: number;
  avgQol: number;
  workforceAvailable: number;
  publicWorkforceUsed: number;
  privateWorkforceUsed: number;
  unemployedTotal: number;
  marketUnemployedTotal?: number;
  openJobsTotal: number;
  classes?: Record<SocialClassKey, DebugClassSnapshot>;
  classMobility?: ClassMobilityEvent[];
  marketPrices?: Partial<Record<PhysicalResourceKey, DebugMarketPriceSnapshot>>;
  fundingEvents?: DebugFundingEvent[];
  ownershipSharesByClass?: Record<OwnerKey, number>;
  cities: DebugCitySummary[];
  anomalies: DebugAnomaly[];
}

export interface DebugActionEvent {
  id: number;
  turn: number;
  faction: number;
  factionName: string;
  actionType: string;
  summary: string;
  timestamp: string;
  treasuryDelta: number;
  citizensDelta: number;
  poolDelta: number;
  totalDelta: number;
  resourceDeltas: Partial<Record<PhysicalResourceKey, number>>;
  annexedCitiesDelta?: {
    cityIds: string[];
    cityNames: string[];
    citizensDelta: number;
    poolDelta: number;
    assetsDelta: number;
    buffersDelta: number;
    totalDelta: number;
    resourceDeltas: Partial<Record<PhysicalResourceKey, number>>;
  };
  untracedDelta: number;
  hasLeak: boolean;
}

export interface DebugEconomyLog {
  turnEntries: DebugTurnLogEntry[];
  actionEvents: DebugActionEvent[];
  /** Bounded structural journal copy of AI economic decisions for debug exports. */
  aiDecisions?: AiDecisionRecord[];
  nextEntryId: number;
  nextEventId: number;
  droppedTurns: number;
  droppedEvents: number;
}

export type TradableResourceKey = RawResourceType | Exclude<DerivedResourceType, 'credits'>;

export interface AutoTradeRule {
  sellBalancePct: number; // 0..100% от положительного баланса за ход
  sellAboveStock: number | null; // продавать излишек выше этого порога на складе (null = выкл)
}

export interface ResourceCost {
  raw?: Partial<Record<RawResourceType, number>>;
  derived?: Partial<Record<DerivedResourceType, number>>;
}

export type GameAction =
  | { type: 'UPDATE_CONFIG'; patch: Partial<PlanetConfig> }
  | { type: 'RANDOMIZE_SEED' }
  | { type: 'START_GAME' }
  | { type: 'RESET_TO_SETUP' }
  | {
      type: 'CANCEL_HEX_PROJECT';
      x: number;
      y: number;
      projectKind: 'building' | 'road';
      projectId?: string;
    }
  | { type: 'BUILD_ROAD'; x: number; y: number; tier: RoadTier; material?: BuildMaterial; connectTo?: [number, number][] }
  | { type: 'BUILD_ROAD_PATH'; path: [number, number][]; tier: RoadTier; material?: BuildMaterial; owner?: OwnerKey }
  | { type: 'BUILD_CITY'; cityId: string; building: CityBuildingType; material?: BuildMaterial }
  | { type: 'FOUND_CITY'; x: number; y: number; entryId?: string }
  | { type: 'CANCEL_FOUND_CITY'; projectId: string }
  | { type: 'TOGGLE_PAUSE_CITY_BUILDING'; cityId: string; building: CityBuildingType; delta: -1 | 1 }
  | { type: 'SET_CITY_BUILDING_RATE'; cityId: string; building: CityBuildingType; delta: -10 | 10 }
  | { type: 'CANCEL_DEMOLISH_CITY_BUILDING'; cityId: string; building: CityBuildingType }
  | { type: 'CANCEL_CITY_PROJECT'; cityId: string }
  | { type: 'DESIGN_MODEL'; chassis: UnitType; name?: string; weaponTier: number; armorTier: number; mobilityTier: number }
  | { type: 'REDESIGN_MODEL'; modelId: string; name?: string; weaponTier: number; armorTier: number; mobilityTier: number }
  | { type: 'REFIT_UNIT'; unitId: number; newModelId: string }
  | { type: 'RECRUIT_UNIT'; cityId: string; modelId?: string; unitType?: UnitType; asHq?: boolean }
  | { type: 'TRAIN_RESERVE'; modelId: string; amount: number }
  | { type: 'CANCEL_TRAINING'; orderId: number }
  | { type: 'CRAFT_ARTISANAL_AMMO'; amount: number }
  | { type: 'MERGE_UNITS'; fromId: number; toId: number }
  | { type: 'ATTACH_UNIT'; unitId: number; hqId: number }
  | { type: 'DETACH_UNIT'; unitId: number }
  | { type: 'MOVE_UNIT'; unitId: number; x: number; y: number; remainingMv?: number; append?: boolean }
  | { type: 'ATTACK_UNIT'; attackerId: number; defenderId: number }
  | { type: 'GROUP_MOVE'; unitIds: number[]; x: number; y: number; append?: boolean }
  | { type: 'CLEAR_UNIT_ORDER'; unitId: number }
  | { type: 'GROUP_ATTACK'; unitIds: number[]; defenderId: number }
  | { type: 'CLEAR_BATTLE_REPORT' }
  | { type: 'UPDATE_REGION_POLICY'; cityId: string; patch: Partial<RegionPolicy> }
  | { type: 'SUBSIDIZE_REGION'; cityId: string; amount: number }
  | { type: 'SET_CITY_OVERFLOW_MODE'; cityId: string; mode: CityOverflowMode }
  | { type: 'UPDATE_CITY_AUTO_ORDERS'; cityId: string; patch: Partial<CityAutoOrderConfig> }
  | { type: 'TOGGLE_AUTO_PROCURE' }
  | { type: 'TOGGLE_AUTO_PROCURE_ENERGY' }
  | { type: 'TOGGLE_AUTO_PROCURE_LOGISTICS' }
  | { type: 'UPDATE_STATE_AUTO_INVEST'; patch: Partial<Pick<StateAutoInvestConfig, 'enabled' | 'treasurySharePct'>> }
  | { type: 'UPDATE_AUTO_TRADE_RULE'; resource: TradableResourceKey; patch: Partial<AutoTradeRule> }
  | { type: 'APPLY_AUTO_TRADE_ALL'; rule: AutoTradeRule }
  | {
      type: 'MARKET_TRADE_RESOURCE';
      category: 'raw' | 'derived';
      resource: RawResourceType | Exclude<DerivedResourceType, 'credits'>;
      direction: 'buy' | 'sell';
      amount: number;
      cityId?: string;
    }
  | { type: 'CANCEL_CARGO_SHIPMENT'; shipmentId: string }
  | { type: 'OPEN_HEX_ASSET'; x: number; y: number; sector: AssetSector; resource?: RawResourceType }
  | { type: 'EXPAND_ASSET'; assetId: string; units: number }
  | { type: 'TOGGLE_PAUSE_ASSET_CONSTRUCTION'; constructionId: string }
  | { type: 'CANCEL_ASSET_CONSTRUCTION'; constructionId: string }
  | { type: 'BUY_ASSET_SHARES'; assetId: string; amountCents: number; fromOwner?: OwnerKey }
  | { type: 'SELL_ASSET_SHARES'; assetId: string; amountCents: number; toOwner?: OwnerKey }
  | { type: 'SET_ASSET_STATE_LOAD'; assetId: string; stateLoadPct: number }
  | { type: 'TOGGLE_PAUSE_ASSET'; assetId: string }
  | { type: 'CLOSE_ASSET'; assetId: string }
  | { type: 'CLEAR_DEBUG_LOG' }
  | { type: 'END_TURN' };
