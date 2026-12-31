import {
  CIV_TIER_META,
  FOUND_CITY_STARTER_LOSS_GRACE_TURNS,
  SECTOR_DEFS,
  expansionRangeCostCents,
} from './constants';
import { ASSET_ENTRIES } from './catalog/assets';
import { getFoundCityEntry } from './catalog/foundCity';
import { CITY_BUILDING_TO_SECTOR } from './catalog/mappings';
import {
  allocateNextCityId,
  createCityRecord,
} from './cityInit';
import {
  computeFoundStarterCashCents,
  generateFoundCityName,
  resolveStarterPlacements,
  splitIntegerByLargestRemainder,
} from './foundCityEvaluation';
import {
  applyRoadEdgeDelta,
  ensureTotalRoadLevel,
  hexKey,
  setRoadEdgeTier,
} from './hexMath';
import { planFoundCityRoadConnections } from './roadNetwork';
import {
  addResourceToCityWarehouse,
  ensureCityStocks,
  reassignRegionsWithProtection,
  syncFactionStockpilesFromCities,
} from './logistics';
import {
  applyCityPopDelta,
  ensureCityClasses,
  ensureStateMoneyCents,
  syncCityPopFromClasses,
  transfer,
} from './money';
import { createPropertyAsset, evaluateAssetSite } from './propertyEconomy';
import { getWarehouseTotal, toStockUnits } from './warehouse';
import type {
  AssetSector,
  City,
  CityBuildingType,
  FoundCityProject,
  GameState,
  SocialClassKey,
} from './types';

const CLASS_KEYS: SocialClassKey[] = ['workers', 'specialists', 'elites'];

function transferStateToAssetCash(
  state: GameState,
  faction: number,
  assetId: string,
  amountCents: number
): number {
  if (amountCents <= 0) return 0;
  ensureStateMoneyCents(state);
  state.lastTransferLedger ??= [];
  return transfer(
    state,
    { kind: 'state', faction },
    { kind: 'asset', assetId },
    amountCents,
    'found_city_starter_cash',
    { capToAvailable: true, ledger: state.lastTransferLedger }
  );
}

function createStarterAsset(
  state: GameState,
  city: City,
  sector: AssetSector,
  units: number,
  hexId: string | null,
  x: number,
  y: number
): void {
  const entry = ASSET_ENTRIES[sector];
  if (!entry) return;
  const tile = hexId ? state.tiles[y * state.width + x] ?? null : null;
  const riverSet = new Set(state.riverEdges ?? []);
  const ev = evaluateAssetSite(state, city, sector, tile, riverSet);
  if (!ev.valid) return;
  const bookVal = expansionRangeCostCents(sector, 0, units, ev.reserveRatio);
  const asset = createPropertyAsset(state, {
    cityId: city.id,
    hexId,
    sector,
    units,
    hardCap: ev.hardCap,
    equityCents: { state: bookVal, workers: 0, specialists: 0, elites: 0 },
    cashCents: 0,
    lastFundingSource: 'found_city_starter',
    lossGraceTurns: FOUND_CITY_STARTER_LOSS_GRACE_TURNS,
  });
  const cashCents = computeFoundStarterCashCents(city, sector, units);
  transferStateToAssetCash(state, city.owner, asset.id, cashCents);
}

export function completeFoundCityProject(
  state: GameState,
  project: FoundCityProject
): City | null {
  const entry = getFoundCityEntry(project.entryId);
  if (!entry) return null;
  const faction = project.faction;
  if (faction < 0 || faction >= (state.players?.length ?? 0)) return null;

  const classTotals = { workers: 0, specialists: 0, elites: 0 };
  for (const src of project.popSources ?? []) {
    classTotals.workers += Math.max(0, Math.round(src.workers ?? 0));
    classTotals.specialists += Math.max(0, Math.round(src.specialists ?? 0));
    classTotals.elites += Math.max(0, Math.round(src.elites ?? 0));
  }
  const totalPop = classTotals.workers + classTotals.specialists + classTotals.elites;

  const cityId = allocateNextCityId(state);
  const name = generateFoundCityName(
    state.config.seed,
    project.createdTurn ?? state.turn,
    faction,
    project.id
  );
  const city = createCityRecord({
    id: cityId,
    name,
    x: project.x,
    y: project.y,
    owner: faction,
    isCapital: false,
    pop: totalPop,
    classes: classTotals,
  });
  city.autoOrderConfig = { enabled: true, criticalTurns: 4, normalTurns: 2 };
  const prevEssentialSupplyEnabled = Boolean(city.policy.stateEssentialSupplyEnabled);
  const prevEssentialSupplySharePct = Number(city.policy.stateEssentialSupplySharePct ?? 0);
  if (entry.bootstrap.allowanceTurns > 0) {
    city.bootstrapSupport = {
      turnsLeft: entry.bootstrap.allowanceTurns,
      allowanceCentsPerTurn: entry.bootstrap.allowanceCentsPerTurn,
      prevEssentialSupplyEnabled,
      prevEssentialSupplySharePct,
    };
    if (entry.bootstrap.essentialSupplySharePct > 0) {
      city.policy.stateEssentialSupplyEnabled = true;
      city.policy.stateEssentialSupplySharePct = entry.bootstrap.essentialSupplySharePct;
    }
  }

  state.cities.push(city);
  ensureCityStocks(city);
  ensureStateMoneyCents(state);
  state.lastTransferLedger ??= [];

  // Move proportional donor class-wallet shares into the new city's class wallets.
  const newClasses = ensureCityClasses(city);
  for (const src of project.popSources ?? []) {
    const donor = state.cities.find((c) => c.id === src.cityId);
    if (!donor) continue;
    const donorClasses = ensureCityClasses(donor);
    for (const classKey of CLASS_KEYS) {
      const share = src.walletShare?.[classKey];
      if (!share || share.num <= 0 || share.den <= 0) continue;
      const currentWallet = Math.max(0, Math.trunc(donorClasses[classKey]?.walletCents ?? 0));
      const walletTake = Math.min(
        currentWallet,
        Math.floor((currentWallet * share.num) / share.den)
      );
      if (walletTake <= 0) continue;
      transfer(
        state,
        { kind: 'classWallet', cityId: donor.id, classKey },
        { kind: 'classWallet', cityId: city.id, classKey },
        walletTake,
        'found_city_resettle',
        { ledger: state.lastTransferLedger }
      );
    }
  }
  void newClasses;

  // Assign regions before placing starter assets so their region lookup matches preview.
  reassignRegionsWithProtection(state, city.id);

  // Move reserved physical supplies into the new city state warehouse.
  ensureCityStocks(city);
  for (const [r, qty] of Object.entries(project.reservedSupplies ?? {}) as Array<
    [keyof typeof city.warehouse, number]
  >) {
    const units = toStockUnits(qty ?? 0);
    if (units > 0) {
      addResourceToCityWarehouse(state, city, 'state', r, units, true);
    }
  }

  const regionTiles: Array<[number, number]> = [];
  for (const t of state.tiles) {
    if (t.regionCityId === city.id) regionTiles.push([t.x, t.y]);
  }
  const placements = resolveStarterPlacements(
    state,
    faction,
    project.x,
    project.y,
    entry,
    regionTiles
  );
  for (const p of placements) {
    if (!p.ok) continue;
    const ae = ASSET_ENTRIES[p.sector];
    if (!ae) continue;
    if (ae.isUrban) {
      createStarterAsset(state, city, p.sector, p.units, null, p.x ?? city.x, p.y ?? city.y);
    } else {
      const tx = p.x ?? city.x;
      const ty = p.y ?? city.y;
      createStarterAsset(state, city, p.sector, p.units, hexKey(tx, ty), tx, ty);
    }
  }

  // Build the planned road edges immediately so the city and all starter assets
  // are physically attached to the logistics network on the very first turn.
  {
    const plannedEdges =
      project.roadEdges && project.roadEdges.length > 0
        ? project.roadEdges
        : planFoundCityRoadConnections(
            state,
            faction,
            city.x,
            city.y,
            placements
              .filter((p) => p.ok && p.x !== undefined && p.y !== undefined)
              .map((p) => ({ x: p.x as number, y: p.y as number })),
            { excludeCityIds: [city.id] }
          ).edges;
    if (!state.roadEdges) state.roadEdges = {};
    ensureTotalRoadLevel(state);
    for (const edge of plannedEdges) {
      const [ax, ay] = edge.a;
      const [bx, by] = edge.b;
      const delta = setRoadEdgeTier(state.roadEdges, ax, ay, bx, by, 1);
      applyRoadEdgeDelta(state, delta);
      const ta = state.tiles[ay * state.width + ax];
      const tb = state.tiles[by * state.width + bx];
      if (ta) ta.road = Math.max(ta.road, 1) as 1 | 2 | 3;
      if (tb) tb.road = Math.max(tb.road, 1) as 1 | 2 | 3;
    }
  }

  // Starter heating fuel stock: guarantee enough coal (and a small fuel buffer)
  // for the first turns so the new city never reports heatingFuelDeaths on turn 1.
  {
    const turns = Math.max(1, Math.trunc(entry.bootstrap.supplyTurns ?? 5));
    const tMeta = CIV_TIER_META[0];
    const latitude = state.height > 1 ? Math.abs((city.y / (state.height - 1)) * 2 - 1) : 0;
    const climateHeatMult = 0.75 + latitude * 0.35;
    const heatPerTurn = (city.pop / 1000) * tMeta.heatPer1k * climateHeatMult;
    const targetCoal = Math.max(5, Math.ceil((heatPerTurn / 2) * turns) + 2);
    const coalHave = getWarehouseTotal(city, 'coal', 'total');
    if (coalHave < targetCoal) {
      addResourceToCityWarehouse(
        state,
        city,
        'state',
        'coal',
        toStockUnits(targetCoal - coalHave),
        true
      );
    }
    const targetFuel = 5;
    const fuelHave = getWarehouseTotal(city, 'fuel', 'total');
    if (fuelHave < targetFuel) {
      addResourceToCityWarehouse(
        state,
        city,
        'state',
        'fuel',
        toStockUnits(targetFuel - fuelHave),
        true
      );
    }
  }

  // Starter city buildings become legacy mirror counts plus urban property assets.
  for (const [bKey, rawCount] of Object.entries(entry.starter.buildings ?? {}) as Array<
    [CityBuildingType, number]
  >) {
    const count = Math.max(0, Math.trunc(rawCount ?? 0));
    if (count <= 0) continue;
    city.buildings[bKey] = (city.buildings[bKey] ?? 0) + count;
    const sector = CITY_BUILDING_TO_SECTOR[bKey];
    if (!sector) continue;
    const def = SECTOR_DEFS[sector];
    if (!def) continue;
    const units = Math.max(1, count * Math.max(1, def.starterUnits));
    createStarterAsset(state, city, sector, units, null, city.x, city.y);
  }

  state.foundCityProjects = (state.foundCityProjects ?? []).filter((p) => p.id !== project.id);
  syncFactionStockpilesFromCities(state, faction);
  state.log.push(`Основан город ${city.name} (${project.x}, ${project.y})`);
  state.log = state.log.slice(-10);
  return city;
}

export function advanceFoundCityProjects(state: GameState, faction: number): void {
  const projects = state.foundCityProjects ?? [];
  if (projects.length === 0) return;
  const remaining: FoundCityProject[] = [];
  for (const project of projects) {
    if (project.faction !== faction) {
      remaining.push(project);
      continue;
    }
    project.turnsDone = Math.max(0, Math.floor(project.turnsDone ?? 0)) + 1;
    if (project.turnsDone >= Math.max(1, project.turnsTotal)) {
      completeFoundCityProject(state, project);
    } else {
      remaining.push(project);
    }
  }
  state.foundCityProjects = remaining;
  syncFactionStockpilesFromCities(state, faction);
}

export function applyFoundCityBootstrapSupport(state: GameState, faction: number): void {
  const cities = state.cities.filter((c) => c.owner === faction);
  for (const city of cities) {
    const support = city.bootstrapSupport;
    if (!support || support.turnsLeft <= 0) continue;
    ensureStateMoneyCents(state);
    const classes = ensureCityClasses(city);
    state.lastTransferLedger ??= [];
    const treasury = Math.max(0, Math.trunc(state.treasuryCents?.[faction] ?? 0));
    const payCents = Math.min(
      Math.max(0, Math.trunc(support.allowanceCentsPerTurn ?? 0)),
      treasury
    );
    if (payCents > 0) {
      const weights = {
        workers: classes.workers?.pop ?? 0,
        specialists: classes.specialists?.pop ?? 0,
        elites: classes.elites?.pop ?? 0,
      };
      const split = splitIntegerByLargestRemainder(payCents, weights);
      for (const classKey of CLASS_KEYS) {
        const amount = split[classKey];
        if (amount <= 0) continue;
        transfer(
          state,
          { kind: 'state', faction },
          { kind: 'classWallet', cityId: city.id, classKey },
          amount,
          'found_city_allowance',
          { ledger: state.lastTransferLedger }
        );
      }
    }
    support.turnsLeft -= 1;
    if (support.turnsLeft <= 0) {
      city.policy.stateEssentialSupplyEnabled = support.prevEssentialSupplyEnabled ?? false;
      city.policy.stateEssentialSupplySharePct = support.prevEssentialSupplySharePct ?? 0;
      delete city.bootstrapSupport;
    }
  }
}

/** Restore reserved population to donors on cancellation. */
export function restoreFoundCityPopulation(state: GameState, project: FoundCityProject): void {
  for (const src of project.popSources ?? []) {
    const donor = state.cities.find((c) => c.id === src.cityId);
    if (!donor) continue;
    ensureCityClasses(donor);
    if (src.workers > 0) applyCityPopDelta(donor, src.workers, 'workers');
    if (src.specialists > 0) applyCityPopDelta(donor, src.specialists, 'specialists');
    if (src.elites > 0) applyCityPopDelta(donor, src.elites, 'elites');
    syncCityPopFromClasses(donor);
  }
}


