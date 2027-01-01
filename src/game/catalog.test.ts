import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ASSET_ENTRIES,
  ASSET_ENTRY_LIST,
  CITY_BUILDING_DEFS,
  CITY_BUILDING_TO_SECTOR,
  HEX_BUILDING_DEFS,
  HEX_BUILDING_TO_SECTOR,
  NEED_DEFS,
  NEED_IDS,
  REQUIREMENT_REGISTRY,
  getAssetEntry,
  hasEffect,
  evaluateRequirements,
} from './catalog';
import {
  ASSET_SECTOR_LIST,
  PHYSICAL_RESOURCE_KEYS,
  SECTOR_DEFS,
  SERVICE_KEYS,
  getSectorServiceKey,
} from './constants';
import type { AssetEntry, RequirementSpec } from './catalog';
import type { AssetSector } from './types';

test('catalog exhaustively covers every sector and derives legacy maps', () => {
  assert.deepEqual(
    Object.keys(ASSET_ENTRIES).sort(),
    [...ASSET_SECTOR_LIST].sort()
  );
  assert.deepEqual(
    Object.keys(SECTOR_DEFS).sort(),
    Object.keys(ASSET_ENTRIES).sort()
  );
  assert.equal(ASSET_ENTRY_LIST.length, ASSET_SECTOR_LIST.length);

  for (const sector of ASSET_SECTOR_LIST) {
    const entry = ASSET_ENTRIES[sector];
    const def = SECTOR_DEFS[sector];
    assert.equal(entry.id, sector);
    assert.equal(def.sector, sector);
    assert.equal(def.name, entry.name);
    assert.equal(def.optimalUnits, entry.caps.optimalUnits);
    assert.equal(def.starterUnits, entry.caps.starterUnits);
    assert.equal(def.setupCostCents, entry.costs.setupCents);
    assert.equal(def.baseUnitCostCents, entry.costs.unitCostCents);
    assert.equal(def.workersPerUnit, entry.io.workersPerUnit);
    assert.equal(def.energyNeedPerUnit, entry.io.energyNeedPerUnit);
    assert.equal(def.upkeepCentsPerUnit, entry.io.upkeepCentsPerUnit);
    assert.equal(def.outputResource, entry.outputResource);
    assert.equal(def.outputPerUnit, entry.outputPerUnit);
    assert.equal(def.serviceKey, getSectorServiceKey(sector));
    assert.ok(Array.isArray(entry.tags));
    assert.ok(Array.isArray(entry.placement));
    assert.ok(Array.isArray(entry.effects));
    assert.ok(entry.io.staffingMix);
    if (entry.isUrban) {
      assert.ok(entry.placement.some((p) => p.kind === 'urbanCenter'));
    }
  }

  // Legacy facts that must not drift during catalog migration.
  assert.equal(SECTOR_DEFS.recycler.outputPerUnit, 3);
  assert.equal(SECTOR_DEFS.housing.housingCapacityPerUnit, 2500);
  assert.equal(SECTOR_DEFS.heating_plant.iconKey, 'coal_power');
  assert.equal(SECTOR_DEFS.wood_power.serviceTariffCentsPerUnit, 448);
  assert.equal(SECTOR_DEFS.coal_power.serviceTariffCentsPerUnit, 704);
  assert.equal(SECTOR_DEFS.city_logistics.serviceTariffCentsPerUnit, 510);
  assert.equal(getSectorServiceKey('recycler'), 'heat');
  assert.equal(getSectorServiceKey('farm'), null);
});

test('catalog references only valid resources, effects, requirements and needs', () => {
  const physical = new Set<string>(PHYSICAL_RESOURCE_KEYS);
  const services = new Set<string>(SERVICE_KEYS);
  const extraOutputs = new Set(['health', 'safety', 'entertainment', 'storage', 'logisticsCapacity', 'employment', 'defense']);

  for (const entry of ASSET_ENTRY_LIST) {
    for (const key of Object.keys(entry.io.inputsPerUnit)) {
      assert.ok(physical.has(key), `${entry.id} has invalid input ${key}`);
      assert.ok((entry.io.inputsPerUnit[key as keyof typeof entry.io.inputsPerUnit] ?? 0) >= 0);
    }
    for (const key of Object.keys(entry.io.outputsPerUnit)) {
      assert.ok(
        physical.has(key) || services.has(key) || extraOutputs.has(key),
        `${entry.id} has invalid output ${key}`
      );
    }
    assert.ok(entry.placement.length > 0, `${entry.id} must declare placement`);
    for (const spec of [...entry.placement, ...entry.requirements]) {
      assert.ok(REQUIREMENT_REGISTRY[spec.kind], `${entry.id} uses unknown requirement ${spec.kind}`);
    }
    for (const effect of entry.effects) {
      assert.equal(typeof effect.id, 'string');
      assert.ok(effect.id.length > 0);
    }
    assert.ok(entry.costs.setupCents >= 0);
    assert.ok(entry.costs.unitCostCents >= 0);
    assert.ok(entry.io.upkeepCentsPerUnit >= 0);
  }

  for (const hexType of Object.keys(HEX_BUILDING_DEFS)) {
    assert.ok(HEX_BUILDING_TO_SECTOR[hexType as keyof typeof HEX_BUILDING_TO_SECTOR]);
  }
  for (const cityType of Object.keys(CITY_BUILDING_DEFS)) {
    assert.ok(CITY_BUILDING_TO_SECTOR[cityType as keyof typeof CITY_BUILDING_TO_SECTOR]);
  }
  assert.equal(
    Object.keys(HEX_BUILDING_TO_SECTOR).length,
    Object.keys(HEX_BUILDING_DEFS).length
  );
  assert.equal(
    Object.keys(CITY_BUILDING_TO_SECTOR).length,
    Object.keys(CITY_BUILDING_DEFS).length
  );

  for (const needId of NEED_IDS) {
    const def = NEED_DEFS[needId];
    assert.equal(def.id, needId);
    assert.ok(typeof def.measure === 'function');
    assert.ok(typeof def.urgency === 'function');
    assert.ok(Array.isArray(def.tags));
    assert.ok(Array.isArray(def.relatedOutputs));
  }
});

test('catalog-driven builders read effects for urban/service assets', () => {
  const housing = ASSET_ENTRIES.housing;
  assert.ok(hasEffect(housing, 'housingCapacity'));
  assert.equal(housing.io.outputsPerUnit.housing, 1);
  assert.equal(housing.io.outputsPerUnit.storage, undefined);

  for (const id of ['warehouse', 'city_logistics', 'depot'] as AssetSector[]) {
    const entry = ASSET_ENTRIES[id];
    assert.ok(hasEffect(entry, 'storageBonus'));
    assert.ok((entry.io.outputsPerUnit.storage ?? 0) > 0);
  }

  const hospital = ASSET_ENTRIES.hospital;
  assert.ok(hasEffect(hospital, 'healthService'));
  assert.ok((hospital.io.outputsPerUnit.health ?? 0) > 0);
});

test('requirement registry evaluates typed predicates consistently', () => {
  const tile: any = {
    x: 2,
    y: 2,
    terrain: 1,
    cover: 'forest',
    deposit: { type: 'iron', richness: 2, difficulty: 2, reserves: 100, maxReserves: 100 },
    ruins: { credits: 0, steel: 10, fuel: 0, rare: 0, water: 0, food: 0, hitech: 0, maxTotal: 10 },
    forestTimber: 100,
    forestMaxTimber: 100,
    owner: 0,
    regionCityId: null,
    road: 0,
    buildings: [],
    buildingProjects: [],
    roadProject: null,
  };
  const ctx = {
    state: { tiles: [tile], width: 1, height: 1, riverEdges: [] },
    city: { x: 2, y: 2, civTier: 1, owner: 0 },
    tile,
    riverSet: new Set<string>(),
  } as any;

  const okSpecs: RequirementSpec[] = [
    { kind: 'deposit', resource: 'iron' },
    { kind: 'terrain', anyOf: [1] },
    { kind: 'forestTimber' },
    { kind: 'ruins' },
    { kind: 'civTier', min: 1 },
  ];
  assert.equal(evaluateRequirements(okSpecs, ctx).ok, true);
  assert.equal(evaluateRequirements([{ kind: 'deposit', resource: 'coal' }], ctx).ok, false);
  assert.equal(evaluateRequirements([{ kind: 'terrain', anyOf: [4] }], ctx).ok, false);
  assert.equal(evaluateRequirements([{ kind: 'civTier', min: 3 }], ctx).ok, false);
});

test('a synthetic catalog entry works through generic catalog lookups and effects', () => {
  // Simulates adding a new asset entry at runtime without touching AI/engine code.
  const synthetic: AssetEntry = {
    ...ASSET_ENTRIES.farm,
    id: 'synthetic_greenhouse' as AssetSector,
    name: 'Синтетическая теплица',
    tags: ['vital', 'growth'],
    placement: [{ kind: 'fertileLand' }],
    effects: [{ id: 'fertileAgriculture', params: { capBase: 300, capFertility: 560 } }],
    io: {
      ...ASSET_ENTRIES.farm.io,
      outputsPerUnit: { food: 5 },
    },
  };
  (ASSET_ENTRIES as Record<string, AssetEntry>).synthetic_greenhouse = synthetic;
  try {
    assert.equal(getAssetEntry('synthetic_greenhouse' as AssetSector).name, 'Синтетическая теплица');
    assert.ok(hasEffect(synthetic, 'fertileAgriculture'));
    assert.equal(synthetic.io.outputsPerUnit.food, 5);
    const ctx = {
      tile: { terrain: 1, x: 0, y: 0 } as any,
      city: { x: 0, y: 0, civTier: 0, owner: 0 },
    } as any;
    assert.equal(evaluateRequirements(synthetic.placement, ctx).ok, true);
  } finally {
    delete (ASSET_ENTRIES as Record<string, AssetEntry>).synthetic_greenhouse;
  }
});
