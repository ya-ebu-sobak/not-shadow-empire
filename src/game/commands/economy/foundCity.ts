import {
  foundCityMaterialsCost,
  foundCitySupplyCost,
  getFoundCityEntry,
} from '../../catalog/foundCity';
import {
  normalizeNextFoundCityProjectId,
} from '../../cityInit';
import {
  evaluateFoundCity,
  formatFoundCityShortfallMap,
  planFoundCityDonors,
  selectFoundCityAnchor,
  type FoundCityPreview,
} from '../../foundCityEvaluation';
import { restoreFoundCityPopulation } from '../../foundCityLifecycle';
import { planFoundCityRoadConnections } from '../../roadNetwork';
import {
  ensureCityStocks,
  syncFactionStockpilesFromCities,
} from '../../logistics';
import {
  applyCityPopDelta,
  ensureCityClasses,
  ensureStateMoneyCents,
  syncCityPopFromClasses,
} from '../../money';
import {
  payBuilderWages,
  refundProjectWithWages,
  reserveProjectMaterialsInSectorCity,
} from './shared';
import type { CommandContext, CommandResult } from '../types';
import type {
  FoundCityPopSource,
  FoundCityProject,
  GameState,
  PhysicalResourceKey,
  ResourceCost,
} from '../../types';

export { evaluateFoundCity, type FoundCityPreview } from '../../foundCityEvaluation';

export function physicalCostMapForFoundCity(
  cost: ResourceCost
): Partial<Record<PhysicalResourceKey, number>> {
  const out: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const [k, v] of Object.entries(cost.raw ?? {})) {
    if ((v ?? 0) > 0) out[k as PhysicalResourceKey] = v as number;
  }
  for (const [k, v] of Object.entries(cost.derived ?? {})) {
    if (k === 'credits') continue;
    if ((v ?? 0) > 0) out[k as PhysicalResourceKey] = v as number;
  }
  return out;
}

function reservedCoversRequired(
  reserved: Partial<Record<PhysicalResourceKey, number>>,
  required: Partial<Record<PhysicalResourceKey, number>>
): boolean {
  for (const [k, qty] of Object.entries(required) as Array<[PhysicalResourceKey, number]>) {
    if ((qty ?? 0) <= 0.001) continue;
    if ((reserved[k] ?? 0) + 0.009 < (qty ?? 0)) return false;
  }
  return true;
}

function missingMap(
  reserved: Partial<Record<PhysicalResourceKey, number>>,
  required: Partial<Record<PhysicalResourceKey, number>>
): Partial<Record<PhysicalResourceKey, number>> {
  const out: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const [k, qty] of Object.entries(required) as Array<[PhysicalResourceKey, number]>) {
    const miss = (qty ?? 0) - (reserved[k] ?? 0);
    if (miss > 0.001) out[k] = Number(miss.toFixed(2));
  }
  return out;
}

export function handleFoundCity(
  state: GameState,
  faction: number,
  action: Extract<{ type: 'FOUND_CITY'; x: number; y: number; entryId?: string }, { type: 'FOUND_CITY' }>,
  ctx?: CommandContext
): CommandResult {
  const entryId = action.entryId ?? 'default';
  const entry = getFoundCityEntry(entryId);
  if (!entry) return { ok: false, state, reason: `Неизвестная запись основания: ${entryId}` };
  const preview = evaluateFoundCity(state, faction, action.x, action.y, entryId);
  if (!preview.ok) return { ok: false, state, reason: preview.reason ?? 'Основание невозможно' };

  const next = structuredClone(state);
  ensureStateMoneyCents(next);
  if (!next.foundCityProjects) next.foundCityProjects = [];
  normalizeNextFoundCityProjectId(next);

  const donorPlan = planFoundCityDonors(
    next,
    faction,
    action.x,
    action.y,
    entry.population.required,
    entry.population.minDonorPop,
    entry.population.minDonorWorkers
  );
  if (!donorPlan.feasible) {
    return { ok: false, state, reason: donorPlan.reason ?? 'Недостаточно населения-доноров' };
  }

  const anchor = selectFoundCityAnchor(next, faction, action.x, action.y, entry);
  if (!anchor) return { ok: false, state, reason: 'Нет города-якоря' };
  ensureCityStocks(anchor);

  // Reserve population from donors and snapshot wallet shares.
  const popSources: FoundCityPopSource[] = [];
  for (const src of donorPlan.sources) {
    const donor = next.cities.find((c) => c.id === src.cityId);
    if (!donor) continue;
    ensureCityClasses(donor);
    if (src.workers > 0) applyCityPopDelta(donor, -src.workers, 'workers');
    if (src.specialists > 0) applyCityPopDelta(donor, -src.specialists, 'specialists');
    if (src.elites > 0) applyCityPopDelta(donor, -src.elites, 'elites');
    syncCityPopFromClasses(donor);
    popSources.push({
      cityId: src.cityId,
      workers: src.workers,
      specialists: src.specialists,
      elites: src.elites,
      walletShare: {
        workers: src.walletShare.workers ? { ...src.walletShare.workers } : undefined,
        specialists: src.walletShare.specialists
          ? { ...src.walletShare.specialists }
          : undefined,
        elites: src.walletShare.elites ? { ...src.walletShare.elites } : undefined,
      },
    });
  }

  // Reserve materials and supplies through the shared sector-city reservation helper.
  const materialsCost = foundCityMaterialsCost(entry);
  const matRes = reserveProjectMaterialsInSectorCity(
    next,
    faction,
    materialsCost,
    action.x,
    action.y,
    anchor.id,
    false
  );
  if (!matRes.ok) {
    return { ok: false, state, reason: 'Не удалось зарезервировать материалы' };
  }
  const requiredMaterials = physicalCostMapForFoundCity(materialsCost);
  if (!reservedCoversRequired(matRes.reservedMaterials, requiredMaterials)) {
    return {
      ok: false,
      state,
      reason: formatFoundCityShortfallMap(
        missingMap(matRes.reservedMaterials, requiredMaterials),
        'Недостаточно материалов'
      ),
    };
  }

  const supplyCost = foundCitySupplyCost(entry);
  const supplyRes = reserveProjectMaterialsInSectorCity(
    next,
    faction,
    supplyCost,
    action.x,
    action.y,
    anchor.id,
    false
  );
  if (!supplyRes.ok) {
    return { ok: false, state, reason: 'Не удалось зарезервировать стартовый запас' };
  }
  const requiredSupply = physicalCostMapForFoundCity(supplyCost);
  if (!reservedCoversRequired(supplyRes.reservedMaterials, requiredSupply)) {
    return {
      ok: false,
      state,
      reason: formatFoundCityShortfallMap(
        missingMap(supplyRes.reservedMaterials, requiredSupply),
        'Недостаточно стартового запаса'
      ),
    };
  }

  // Deterministic road plan connects the new city to the supplying network and all starter assets.
  const roadAssetPoints = preview.starter.assets
    .filter((a) => a.ok && a.x !== undefined && a.y !== undefined)
    .map((a) => ({ x: a.x as number, y: a.y as number }));
  const roadPlan = planFoundCityRoadConnections(
    next,
    faction,
    action.x,
    action.y,
    roadAssetPoints
  );
  const roadCost: ResourceCost = {
    raw: { ...(roadPlan.cost.raw ?? {}) },
    derived: { ...(roadPlan.cost.derived ?? {}) },
  };
  const roadCreditsCents = Math.max(
    0,
    Math.round((roadCost.derived?.credits ?? 0) * 100)
  );

  // Builder wages: treasury -> anchor city class wallets via ledger (never minted/destroyed).
  const baseCreditsCents = Math.max(0, Math.trunc(entry.costs.creditsCents ?? 0));
  if (baseCreditsCents > 0) {
    payBuilderWages(
      next,
      faction,
      action.x,
      action.y,
      baseCreditsCents / 100,
      anchor.id,
      'found_city_wages'
    );
  }
  if (roadCreditsCents > 0) {
    payBuilderWages(
      next,
      faction,
      action.x,
      action.y,
      roadCreditsCents / 100,
      anchor.id,
      'found_city_road_wages'
    );
  }
  const creditsCents = baseCreditsCents + roadCreditsCents;

  const projectCost: ResourceCost = {
    raw: { ...(materialsCost.raw ?? {}) },
    derived: {
      ...(materialsCost.derived ?? {}),
      credits: creditsCents / 100,
    },
  };
  const projectId = `fp-${next.nextFoundCityProjectId ?? 1}`;
  next.nextFoundCityProjectId = (next.nextFoundCityProjectId ?? 1) + 1;
  const turnsTotal = Math.max(1, Math.trunc(entry.costs.buildTurns ?? 1));
  const project: FoundCityProject = {
    id: projectId,
    faction,
    x: action.x,
    y: action.y,
    entryId: entry.id,
    anchorCityId: anchor.id,
    turnsDone: 0,
    turnsTotal,
    popRequired: entry.population.required,
    popSources,
    cost: projectCost,
    roadCost,
    roadEdges: roadPlan.edges.map((e) => ({ a: [...e.a] as [number, number], b: [...e.b] as [number, number] })),
    supplyCost,
    requiredMaterials: matRes.requiredMaterials,
    reservedMaterials: matRes.reservedMaterials,
    reservedByOwner: matRes.reservedByOwner,
    reservedSupplies: supplyRes.reservedMaterials,
    supplyReservedByOwner: supplyRes.reservedByOwner,
    procurementCredits: matRes.procurementCredits,
    supplyProcurementCredits: supplyRes.procurementCredits,
    supplyCityId: anchor.id,
    createdTurn: next.turn,
  };
  next.foundCityProjects.push(project);
  next.log.push(
    `Заложен город ${preview.name || entry.name} (${action.x}, ${action.y}) — ${turnsTotal} х.`
  );
  next.log = next.log.slice(-10);
  syncFactionStockpilesFromCities(next, faction);
  void ctx;
  return { ok: true, state: next, changed: true };
}

export function handleCancelFoundCity(
  state: GameState,
  faction: number,
  action: Extract<{ type: 'CANCEL_FOUND_CITY'; projectId: string }, { type: 'CANCEL_FOUND_CITY' }>,
  ctx?: CommandContext
): CommandResult {
  const next = structuredClone(state);
  const projects = next.foundCityProjects ?? [];
  const project = projects.find((p) => p.id === action.projectId && p.faction === faction);
  if (!project) return { ok: false, state, reason: 'Проект основания не найден' };

  // Return unspent materials and unspent builder-wage share (existing semantics).
  // Road construction has not started before completion, so its budget is refunded in full.
  const roadCredits = project.roadCost?.derived?.credits ?? 0;
  const baseCost: ResourceCost = {
    raw: { ...(project.cost.raw ?? {}) },
    derived: {
      ...(project.cost.derived ?? {}),
      credits: Math.max(0, (project.cost.derived?.credits ?? 0) - roadCredits),
    },
  };
  refundProjectWithWages(
    next,
    faction,
    baseCost,
    project.turnsDone,
    project.turnsTotal,
    project.x,
    project.y,
    project.supplyCityId,
    {
      projectId: project.id,
      reservedMaterials: project.reservedMaterials,
      reservedByOwner: project.reservedByOwner,
      ownerKey: 'state',
    }
  );
  if (project.roadCost && roadCredits > 0) {
    refundProjectWithWages(
      next,
      faction,
      project.roadCost,
      0,
      1,
      project.x,
      project.y,
      project.supplyCityId,
      {
        projectId: `${project.id}:road`,
        reservedMaterials: {},
        reservedByOwner: {},
        ownerKey: 'state',
      }
    );
  }
  // Supplies are 100% refunded because they are only physically consumed at completion.
  refundProjectWithWages(
    next,
    faction,
    project.supplyCost,
    0,
    1,
    project.x,
    project.y,
    project.supplyCityId,
    {
      projectId: `${project.id}:supply`,
      reservedMaterials: project.reservedSupplies,
      reservedByOwner: project.supplyReservedByOwner,
      ownerKey: 'state',
    }
  );

  restoreFoundCityPopulation(next, project);
  next.foundCityProjects = (next.foundCityProjects ?? []).filter((p) => p.id !== project.id);
  next.log.push(`Основание города (${project.x}, ${project.y}) отменено`);
  next.log = next.log.slice(-10);
  syncFactionStockpilesFromCities(next, faction);
  void ctx;
  return { ok: true, state: next, changed: true };
}
