import {
  PHYSICAL_RESOURCE_KEYS,
  createDefaultAutoTradeRules,
  getCityMarketPriceCents,
  getRoadBuildSpec,
} from '../../constants';
import { isTilePassable } from '../../terrainModel';
import { getPlanetBuildCostMult } from '../../planet/modifiers';
import {
  createEmptyPrivateStockpile,
  getPrivateStockpile,
  isAutoProcureEnabled,
  resolveCostWithProcurement,
} from '../../economy';
import { hexDistance } from '../../hexMath';
import {
  addResourceToCityWarehouse,
  ensureCityStocks,
  extractPhysicalCostMap,
  findLogisticsRoute,
  recordCityMarketTrade,
  refundAndCancelCargoShipment,
  syncFactionStockpilesFromCities,
} from '../../logistics';
import {
  ensureStateMoneyCents,
  fromCents,
  getWalletBalanceCents,
  refundBuilderWages,
  toCents,
  transfer,
  transferBuilderWages,
  type WalletRef,
} from '../../money';
import {
  PRIVATE_OWNER_ORDER,
  calcCostCents,
  fromStockUnits,
  getLiveOwnerKeys,
  getWarehouseQty,
  toStockUnits,
  tradeStockAtomic,
} from '../../warehouse';
import { getBuilderWageMultiplier, splitBuilderWageCents } from '../../wages';
import type {
  BuildMaterial,
  City,
  GameState,
  HexTile,
  OwnerKey,
  PhysicalResourceKey,
  ReservedMaterialsByOwner,
  ResourceCost,
  RoadTier,
  SocialClassKey,
} from '../../types';
export function validateBuildRoad(
  state: GameState,
  tile: HexTile,
  tier: RoadTier,
  faction: number,
  allowEngineerFrontier = false,
  material: BuildMaterial = 'steel',
  crossesRiver = false
): { ok: boolean; reason?: string } {
  if (!isTilePassable(tile)) {
    return { ok: false, reason: 'Непроходимый рельеф' };
  }
  if (tile.road >= tier) {
    return { ok: false, reason: 'Дорога этого или выше уровня уже есть' };
  }
  if (tile.roadProject && (tile.roadProject.targetRoad ?? 0) >= tier) {
    return { ok: false, reason: 'Дорога уже строится' };
  }
  if (tile.owner !== faction) {
    return { ok: false, reason: 'Дороги можно строить только на своей территории' };
  }
  void allowEngineerFrontier;
  const roadRegionCity = findRegionCityForTile(
    state,
    faction,
    tile.x,
    tile.y,
    tile.regionCityId ?? undefined
  );
  const spec = getRoadBuildSpec(
    tier,
    tier === 1 ? material : 'steel',
    getBuilderWageMultiplier(roadRegionCity) * getPlanetBuildCostMult(state),
    crossesRiver
  );
  const creditsNeed = spec.cost.derived?.credits ?? 0;
  if (getWalletBalanceCents(state, { kind: 'state', faction }) + 1e-6 < toCents(creditsNeed)) {
    return { ok: false, reason: 'Недостаточно кредитов для дороги' };
  }
  return { ok: true };
}

export function findRegionCityForTile(
  state: GameState,
  faction: number,
  x: number,
  y: number,
  preferredCityId?: string
) {
  if (preferredCityId) {
    const pref = state.cities.find((c) => c.id === preferredCityId && c.owner === faction);
    if (pref) return pref;
  }
  const tile = state.tiles[y * state.width + x];
  if (tile?.regionCityId) {
    const reg = state.cities.find((c) => c.id === tile.regionCityId && c.owner === faction);
    if (reg) return reg;
  }
  const owned = state.cities.filter((c) => c.owner === faction);
  if (owned.length === 0) return null;
  return owned.reduce((best, c) =>
    hexDistance(x, y, c.x, c.y, state.width) < hexDistance(x, y, best.x, best.y, state.width) ? c : best
  );
}

export function payBuilderWages(
  state: GameState,
  faction: number,
  x: number,
  y: number,
  credits: number,
  preferredCityId?: string,
  reason = 'builder_wages'
): string | undefined {
  const city = findRegionCityForTile(state, faction, x, y, preferredCityId);
  if (!city) return undefined;
  const amountCents = toCents(credits);
  if (amountCents > 0) {
    ensureStateMoneyCents(state);
    state.lastTransferLedger ??= [];
    transferBuilderWages(
      state,
      city,
      { kind: 'state', faction },
      amountCents,
      reason,
      { capToAvailable: true, ledger: state.lastTransferLedger }
    );
  }
  return city.id;
}

export function ensurePrivateMarketFields(state: GameState): void {
  if (!state.privateStockpiles) {
    state.privateStockpiles = state.players.map(() => createEmptyPrivateStockpile());
  }
  if (!state.autoProcurePrivate) {
    state.autoProcurePrivate = state.players.map(() => true);
  }
  if (!state.autoProcureEnergy) {
    state.autoProcureEnergy = state.players.map(() => true);
  }
  if (!state.autoProcureLogistics) {
    state.autoProcureLogistics = state.players.map(() => true);
  }
  if (!state.autoTradeRules) {
    state.autoTradeRules = state.players.map((p) => createDefaultAutoTradeRules(p?.isAI));
  }
  for (let i = 0; i < state.players.length; i++) {
    if (!state.privateStockpiles[i]) state.privateStockpiles[i] = createEmptyPrivateStockpile();
    if (state.autoProcurePrivate[i] === undefined) state.autoProcurePrivate[i] = true;
    if (state.autoProcureEnergy[i] === undefined) state.autoProcureEnergy[i] = true;
    if (state.autoProcureLogistics[i] === undefined) state.autoProcureLogistics[i] = true;
    if (!state.autoTradeRules[i]) {
      state.autoTradeRules[i] = createDefaultAutoTradeRules(state.players[i]?.isAI);
    }
  }
}

export function applyProcurementCost(
  state: GameState,
  faction: number,
  cost: ResourceCost,
  x: number,
  y: number,
  preferredCityId?: string
): ReturnType<typeof resolveCostWithProcurement> | null {
  ensurePrivateMarketFields(state);
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  for (const c of ownedCities) ensureCityStocks(c);
  syncFactionStockpilesFromCities(state, faction);

  const privStock = getPrivateStockpile(state, faction);
  const autoProc = isAutoProcureEnabled(state, faction);
  const anchorCity = findRegionCityForTile(state, faction, x, y, preferredCityId);
  const proc = resolveCostWithProcurement(state.stockpiles[faction], privStock, cost, autoProc, anchorCity);
  if (!proc.affordable) return null;

  const orderedCities = [...ownedCities].sort((a, b) => {
    if (anchorCity && a.id === anchorCity.id) return -1;
    if (anchorCity && b.id === anchorCity.id) return 1;
    const ra = anchorCity ? findLogisticsRoute(state, [a.x, a.y], [anchorCity.x, anchorCity.y], faction) : null;
    const rb = anchorCity ? findLogisticsRoute(state, [b.x, b.y], [anchorCity.x, anchorCity.y], faction) : null;
    if (ra && !rb) return -1;
    if (!ra && rb) return 1;
    if (ra && rb && ra.turns !== rb.turns) return ra.turns - rb.turns;
    return hexDistance(x, y, a.x, a.y, state.width) - hexDistance(x, y, b.x, b.y, state.width);
  });

  interface PlannedSlice {
    city: City;
    resource: PhysicalResourceKey;
    sellerKey: OwnerKey;
    units: number;
    priceCents: number;
    costCents: number;
  }
  const statePlan: PlannedSlice[] = [];
  const privatePlan: PlannedSlice[] = [];

  const planFromKeys = (
    target: PlannedSlice[],
    city: City,
    resource: PhysicalResourceKey,
    remaining: number,
    keys: OwnerKey[]
  ): number => {
    const priceCents = getCityMarketPriceCents(city, resource);
    for (const sellerKey of keys) {
      if (remaining <= 0) break;
      const avail = getWarehouseQty(city, resource, sellerKey);
      const take = Math.min(avail, remaining);
      if (take <= 0) continue;
      target.push({
        city,
        resource,
        sellerKey,
        units: take,
        priceCents,
        costCents: calcCostCents(take, priceCents),
      });
      remaining -= take;
    }
    return remaining;
  };

  const publicMatMap = extractPhysicalCostMap(proc.stateCost);
  for (const r of PHYSICAL_RESOURCE_KEYS) {
    let remUnits = toStockUnits(publicMatMap[r] ?? 0);
    if (remUnits <= 0) continue;
    for (const c of orderedCities) {
      if (remUnits <= 0) break;
      remUnits = planFromKeys(statePlan, c, r, remUnits, ['state']);
    }
    if (remUnits > 0) return null;
  }

  const privateMatMap = extractPhysicalCostMap(proc.privateCost);
  for (const r of PHYSICAL_RESOURCE_KEYS) {
    let remUnits = toStockUnits(privateMatMap[r] ?? 0);
    if (remUnits <= 0) continue;
    for (const c of orderedCities) {
      if (remUnits <= 0) break;
      const privateKeys = PRIVATE_OWNER_ORDER.filter(
        (k): k is SocialClassKey => getLiveOwnerKeys(c, { includeState: false, state }).includes(k)
      );
      remUnits = planFromKeys(privatePlan, c, r, remUnits, privateKeys);
    }
    if (remUnits > 0) return null;
  }

  const baseCredits = cost.derived?.credits ?? 0;
  const baseCents = toCents(baseCredits);
  const plannedPrivateCents = privatePlan.reduce((sum, slice) => sum + slice.costCents, 0);
  const totalCents = baseCents + plannedPrivateCents;
  ensureStateMoneyCents(state);
  if (getWalletBalanceCents(state, { kind: 'state', faction }) < totalCents) {
    return null;
  }

  state.lastTransferLedger ??= [];
  const stateWallet: WalletRef = { kind: 'state', faction };

  // State-owned materials are consumed through internal settlements (treasury -> treasury, no money moves).
  for (const slice of statePlan) {
    tradeStockAtomic(state, {
      cityId: slice.city.id,
      resource: slice.resource,
      qtyUnitsFixed: slice.units,
      sellerKey: 'state',
      buyerWallet: stateWallet,
      consume: true,
      unitPriceCents: slice.priceCents,
      reason: `b2g_procure_state:${slice.resource}`,
      ledger: state.lastTransferLedger,
    });
  }

  let actualPrivateBuyCents = 0;
  for (const slice of privatePlan) {
    const res = tradeStockAtomic(state, {
      cityId: slice.city.id,
      resource: slice.resource,
      qtyUnitsFixed: slice.units,
      sellerKey: slice.sellerKey,
      buyerWallet: stateWallet,
      consume: true,
      unitPriceCents: slice.priceCents,
      reason: 'b2g_procure',
      ledger: state.lastTransferLedger,
    });
    if (res.movedUnits <= 0) continue;
    actualPrivateBuyCents += res.paidCents;
    const paidCredits = fromCents(res.paidCents);
    slice.city.privateEco.lastStateSalesRevenue = Number(
      ((slice.city.privateEco.lastStateSalesRevenue ?? 0) + paidCredits).toFixed(2)
    );
    const movedDisplay = fromStockUnits(res.movedUnits);
    recordCityMarketTrade(slice.city, slice.resource, 'private', 'sell', movedDisplay, paidCredits);
    recordCityMarketTrade(slice.city, slice.resource, 'public', 'buy', movedDisplay, paidCredits);
  }

  // Note: baseCredits are transferred separately by the caller via payBuilderWages()
  // so every cent moves strictly from treasury to citizens (no silent destruction/creation).
  syncFactionStockpilesFromCities(state, faction);
  return {
    ...proc,
    procurementCredits: fromCents(actualPrivateBuyCents),
    totalStateCredits: fromCents(baseCents + actualPrivateBuyCents),
  };
}

export function reserveProjectMaterialsInSectorCity(
  state: GameState,
  faction: number,
  cost: ResourceCost,
  x: number,
  y: number,
  preferredCityId?: string,
  onSite = false
): {
  ok: boolean;
  supplyCityId?: string;
  requiredMaterials: Partial<Record<PhysicalResourceKey, number>>;
  reservedMaterials: Partial<Record<PhysicalResourceKey, number>>;
  reservedByOwner: ReservedMaterialsByOwner;
  deliveredMaterials: Partial<Record<PhysicalResourceKey, number>>;
  procurementCredits: number;
} {
  ensurePrivateMarketFields(state);
  ensureStateMoneyCents(state);
  const supplyCity = findRegionCityForTile(state, faction, x, y, preferredCityId);
  if (supplyCity) ensureCityStocks(supplyCity);
  const baseCredits = cost.derived?.credits ?? 0;
  const baseCents = toCents(baseCredits);
  if (getWalletBalanceCents(state, { kind: 'state', faction }) < baseCents) {
    return {
      ok: false,
      requiredMaterials: {},
      reservedMaterials: {},
      reservedByOwner: {},
      deliveredMaterials: {},
      procurementCredits: 0,
    };
  }

  const reqMap = extractPhysicalCostMap(cost);
  const reserved: Partial<Record<PhysicalResourceKey, number>> = {};
  const reservedByOwner: ReservedMaterialsByOwner = {};
  let procurementCents = 0;
  const autoProc = isAutoProcureEnabled(state, faction);
  state.lastTransferLedger ??= [];
  const stateWallet: WalletRef = { kind: 'state', faction };

  const recordReserve = (r: PhysicalResourceKey, ownerKey: OwnerKey, displayQty: number) => {
    if (displayQty <= 0) return;
    reserved[r] = Number(((reserved[r] ?? 0) + displayQty).toFixed(2));
    if (!reservedByOwner[r]) reservedByOwner[r] = {};
    reservedByOwner[r]![ownerKey] = Number(((reservedByOwner[r]![ownerKey] ?? 0) + displayQty).toFixed(2));
  };

  if (supplyCity) {
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      const req = reqMap[r] ?? 0;
      if (req <= 0.001) continue;
      let remainingUnits = toStockUnits(req);
      const priceCents = getCityMarketPriceCents(supplyCity, r);

      const stateTake = Math.min(getWarehouseQty(supplyCity, r, 'state'), remainingUnits);
      if (stateTake > 0) {
        const res = tradeStockAtomic(state, {
          cityId: supplyCity.id,
          resource: r,
          qtyUnitsFixed: stateTake,
          sellerKey: 'state',
          buyerWallet: stateWallet,
          consume: true,
          unitPriceCents: priceCents,
          reason: `b2g_project_reserve:${r}:state`,
          ledger: state.lastTransferLedger,
        });
        if (res.movedUnits > 0) {
          recordReserve(r, 'state', fromStockUnits(res.movedUnits));
          remainingUnits -= res.movedUnits;
        }
      }

      if (remainingUnits > 0 && autoProc) {
        const privateKeys = PRIVATE_OWNER_ORDER.filter(
          (k): k is SocialClassKey => getLiveOwnerKeys(supplyCity, { includeState: false, state }).includes(k)
        );
        for (const sellerKey of privateKeys) {
          if (remainingUnits <= 0) break;
          const avail = getWarehouseQty(supplyCity, r, sellerKey);
          if (avail <= 0) continue;
          const budget = Math.max(
            0,
            getWalletBalanceCents(state, stateWallet) - baseCents - procurementCents
          );
          if (budget <= 0) break;
          const res = tradeStockAtomic(state, {
            cityId: supplyCity.id,
            resource: r,
            qtyUnitsFixed: Math.min(avail, remainingUnits),
            sellerKey,
            buyerWallet: stateWallet,
            consume: true,
            unitPriceCents: priceCents,
            reason: `b2g_project_procure:${r}:${sellerKey}`,
            ledger: state.lastTransferLedger,
            maxBuyerSpendCents: budget,
          });
          if (res.movedUnits <= 0) continue;
          remainingUnits -= res.movedUnits;
          procurementCents += res.paidCents;
          recordReserve(r, sellerKey, fromStockUnits(res.movedUnits));
          const paidCredits = fromCents(res.paidCents);
          if (paidCredits > 0) {
            supplyCity.privateEco.lastStateSalesRevenue = Number(
              ((supplyCity.privateEco.lastStateSalesRevenue ?? 0) + paidCredits).toFixed(2)
            );
            recordCityMarketTrade(supplyCity, r, 'private', 'sell', fromStockUnits(res.movedUnits), paidCredits);
            recordCityMarketTrade(supplyCity, r, 'public', 'buy', fromStockUnits(res.movedUnits), paidCredits);
          }
        }
      }
    }
  }

  // Note: baseCredits are transferred separately by the caller via payBuilderWages()
  const delivered: Partial<Record<PhysicalResourceKey, number>> = onSite ? { ...reserved } : {};
  syncFactionStockpilesFromCities(state, faction);
  return {
    ok: true,
    supplyCityId: supplyCity?.id,
    requiredMaterials: reqMap,
    reservedMaterials: reserved,
    reservedByOwner,
    deliveredMaterials: delivered,
    procurementCredits: fromCents(procurementCents),
  };
}

export function refundProjectWithWages(
  state: GameState,
  faction: number,
  cost: ResourceCost,
  turnsDone: number,
  turnsTotal: number,
  x: number,
  y: number,
  regionCityId?: string,
  opts?: {
    projectId?: string;
    reservedMaterials?: Partial<Record<PhysicalResourceKey, number>>;
    reservedByOwner?: ReservedMaterialsByOwner;
    ownerKey?: OwnerKey;
  }
): void {
  const city =
    findRegionCityForTile(state, faction, x, y, regionCityId) ??
    state.cities.find((c) => c.owner === faction);
  const unspentShare = turnsDone <= 0 ? 1 : Math.max(0, 1 - turnsDone / Math.max(1, turnsTotal));

  // Cancel any in-transit cargo shipments for this project and refund prepaid credits + cargo to source
  if (opts?.projectId && state.cargoShipments?.length) {
    const kept = [];
    for (const s of state.cargoShipments) {
      if (s.faction === faction && s.targetProjectId === opts.projectId) {
        refundAndCancelCargoShipment(state, s, city ?? undefined);
      } else {
        kept.push(s);
      }
    }
    state.cargoShipments = kept;
  }

  const defaultOwner: OwnerKey = opts?.ownerKey ?? 'state';
  const matSource = opts?.reservedMaterials ?? extractPhysicalCostMap(cost);
  if (city) {
    ensureCityStocks(city);
    const perOwner: ReservedMaterialsByOwner = {};
    if (opts?.reservedByOwner && Object.keys(opts.reservedByOwner).length > 0) {
      for (const [r, byOwner] of Object.entries(opts.reservedByOwner) as Array<
        [PhysicalResourceKey, Partial<Record<OwnerKey, number>>]
      >) {
        perOwner[r] = { ...(byOwner ?? {}) };
      }
    } else {
      for (const r of PHYSICAL_RESOURCE_KEYS) {
        const qty = matSource[r] ?? 0;
        if (qty > 0.001) perOwner[r] = { [defaultOwner]: qty };
      }
    }
    for (const [r, byOwner] of Object.entries(perOwner) as Array<
      [PhysicalResourceKey, Partial<Record<OwnerKey, number>>]
    >) {
      for (const [ownerKey, qty] of Object.entries(byOwner ?? {}) as Array<[OwnerKey, number]>) {
        const amt = Number(((qty ?? 0) * unspentShare).toFixed(2));
        if (amt <= 0.01) continue;
        const units = toStockUnits(amt);
        if (units > 0) addResourceToCityWarehouse(state, city, ownerKey, r, units, true);
      }
    }
  }

  const credits = cost.derived?.credits ?? 0;
  if (credits > 0 && city) {
    ensureStateMoneyCents(state);
    state.lastTransferLedger ??= [];
    const totalRefund = toCents(credits * unspentShare);
    const { workersCents, specialistsCents } = splitBuilderWageCents(totalRefund);
    refundBuilderWages(
      state,
      city,
      { kind: 'state', faction },
      { paidCents: totalRefund, workersPaidCents: workersCents, specialistsPaidCents: specialistsCents },
      'project_refund_wages',
      { ledger: state.lastTransferLedger }
    );
  }
  syncFactionStockpilesFromCities(state, faction);
}

