import {
  DEFAULT_AUTO_INVEST_SHARE_PCT,
  TRADABLE_RESOURCE_KEYS,
  createDefaultStateAutoInvestConfig,
  getCityMarketPriceCents,
} from '../../constants';
import {
  ensureCityStocks,
  getWarehouseFreeUnits,
  recordCityMarketTrade,
  refundAndCancelCargoShipment,
  syncFactionStockpilesFromCities,
} from '../../logistics';
import {
  ensureCityClasses,
  ensureStateMoneyCents,
  fromCents,
  getWalletBalanceCents,
  toCents,
  transfer,
  type WalletRef,
} from '../../money';
import { cancelPendingAssetSteelOrder } from '../../propertyEconomy';
import {
  PRIVATE_OWNER_ORDER,
  fromStockUnits,
  getLiveOwnerKeys,
  getWarehouseQty,
  maxAffordableStockUnits,
  toStockUnits,
  tradeStockAcrossOwners,
  tradeStockAtomic,
} from '../../warehouse';
import { clampSpecialistWageCents, clampWorkerWageCents, ensureCityWageRates } from '../../wages';
import type { GameAction, GameState, PhysicalResourceKey, SocialClassKey } from '../../types';
import type { CommandResult } from '../types';
import { ensurePrivateMarketFields } from './shared';

type A<T extends GameAction['type']> = Extract<GameAction, { type: T }>;
const clone = (state: GameState): GameState => structuredClone(state);

export function handleUpdateRegionPolicy(
  state: GameState,
  faction: number,
  action: A<'UPDATE_REGION_POLICY'>
): CommandResult {
  const next = clone(state);
  const city = next.cities.find((c) => c.id === action.cityId);
  if (!city || city.owner !== faction) return { ok: false, state, reason: 'Город не принадлежит фракции' };
  ensureCityWageRates(city);
  const { publicWage: _ignoredLegacyWage, ...policyPatch } = action.patch;
  void _ignoredLegacyWage;
  if (policyPatch.subsidyPerTurn !== undefined) {
    if (!Number.isFinite(policyPatch.subsidyPerTurn)) return { ok: false, state, reason: 'Некорректная субсидия' };
    policyPatch.subsidyPerTurn = Math.max(0, Math.min(100, Math.round(policyPatch.subsidyPerTurn)));
  }
  if (policyPatch.publicWorkerWageMarket === false && policyPatch.publicWorkerWageCents === undefined) {
    policyPatch.publicWorkerWageCents = city.workerWageCents;
  } else if (policyPatch.publicWorkerWageMarket === true) {
    policyPatch.publicWorkerWageCents = city.workerWageCents;
  } else if (policyPatch.publicWorkerWageCents !== undefined) {
    if (!Number.isFinite(policyPatch.publicWorkerWageCents)) return { ok: false, state, reason: 'Некорректная зарплата' };
    policyPatch.publicWorkerWageCents = clampWorkerWageCents(policyPatch.publicWorkerWageCents);
  }
  if (policyPatch.publicSpecialistWageMarket === false && policyPatch.publicSpecialistWageCents === undefined) {
    policyPatch.publicSpecialistWageCents = city.specialistWageCents;
  } else if (policyPatch.publicSpecialistWageMarket === true) {
    policyPatch.publicSpecialistWageCents = city.specialistWageCents;
  } else if (policyPatch.publicSpecialistWageCents !== undefined) {
    if (!Number.isFinite(policyPatch.publicSpecialistWageCents)) return { ok: false, state, reason: 'Некорректная зарплата' };
    policyPatch.publicSpecialistWageCents = clampSpecialistWageCents(policyPatch.publicSpecialistWageCents);
  }
  if (policyPatch.incomeTaxRate !== undefined) {
    if (!Number.isFinite(policyPatch.incomeTaxRate)) return { ok: false, state, reason: 'Некорректный налог' };
    policyPatch.incomeTaxRate = Math.max(0, Math.min(20, Math.round(policyPatch.incomeTaxRate)));
  }
  if (policyPatch.salesTaxRate !== undefined) {
    if (!Number.isFinite(policyPatch.salesTaxRate)) return { ok: false, state, reason: 'Некорректный налог' };
    policyPatch.salesTaxRate = Math.max(0, Math.min(25, Math.round(policyPatch.salesTaxRate)));
  }
  if (policyPatch.stateEssentialSupplyEnabled !== undefined) {
    policyPatch.stateEssentialSupplyEnabled = Boolean(policyPatch.stateEssentialSupplyEnabled);
  }
  if (policyPatch.stateEssentialSupplySharePct !== undefined) {
    if (!Number.isFinite(policyPatch.stateEssentialSupplySharePct)) return { ok: false, state, reason: 'Некорректная доля' };
    policyPatch.stateEssentialSupplySharePct = Math.max(
      0,
      Math.min(100, Math.round(policyPatch.stateEssentialSupplySharePct))
    );
  }
  city.policy = { ...city.policy, ...policyPatch };
  if (policyPatch.incomeTaxRate !== undefined) {
    const classes = ensureCityClasses(city);
    for (const ck of ['workers', 'specialists', 'elites'] as SocialClassKey[]) {
      if (classes[ck]) classes[ck].taxRate = policyPatch.incomeTaxRate;
    }
  }
  ensureCityWageRates(city);
  return { ok: true, state: next };
}

export function handleSubsidizeRegion(
  state: GameState,
  faction: number,
  action: A<'SUBSIDIZE_REGION'>
): CommandResult {
  const next = clone(state);
  const city = next.cities.find((c) => c.id === action.cityId);
  if (!city || city.owner !== faction || action.amount <= 0) return { ok: false, state, reason: 'Некорректная субсидия' };
  ensureStateMoneyCents(next);
  const amountCents = toCents(action.amount);
  if (amountCents <= 0 || getWalletBalanceCents(next, { kind: 'state', faction }) < amountCents) {
    return { ok: false, state, reason: 'Недостаточно средств' };
  }
  next.lastTransferLedger ??= [];
  const paidCents = transfer(
    next,
    { kind: 'state', faction },
    { kind: 'citizens', cityId: city.id },
    amountCents,
    'subsidy_region',
    { capToAvailable: true, ledger: next.lastTransferLedger }
  );
  if (paidCents <= 0) return { ok: false, state, reason: 'Субсидия не проведена' };
  city.privateEco.privateConfidence = Math.min(95, city.privateEco.privateConfidence + 3);
  syncFactionStockpilesFromCities(next, faction);
  next.log.push(`${city.name}: выплачена субсидия гражданам +${fromCents(paidCents).toFixed(1)} Кред`);
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleSetCityOverflowMode(
  state: GameState,
  faction: number,
  action: A<'SET_CITY_OVERFLOW_MODE'>
): CommandResult {
  const next = clone(state);
  const city = next.cities.find((c) => c.id === action.cityId);
  if (!city || city.owner !== faction) return { ok: false, state, reason: 'Город не принадлежит фракции' };
  ensureCityStocks(city);
  city.overflowMode = action.mode;
  next.log.push(
    `${city.name}: режим переполнения склада — ${action.mode === 'sell' ? 'Автосбыт излишков' : 'Блокировка приёма'}`
  );
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleUpdateCityAutoOrders(
  state: GameState,
  faction: number,
  action: A<'UPDATE_CITY_AUTO_ORDERS'>
): CommandResult {
  const next = clone(state);
  const city = next.cities.find((c) => c.id === action.cityId);
  if (!city || city.owner !== faction) return { ok: false, state, reason: 'Город не принадлежит фракции' };
  ensureCityStocks(city);
  const prev = city.autoOrderConfig ?? { enabled: true, criticalTurns: 3, normalTurns: 2 };
  city.autoOrderConfig = {
    enabled: action.patch.enabled ?? prev.enabled,
    criticalTurns: Math.max(1, Math.min(8, Math.round(action.patch.criticalTurns ?? prev.criticalTurns))),
    normalTurns: Math.max(1, Math.min(8, Math.round(action.patch.normalTurns ?? prev.normalTurns))),
  };
  return { ok: true, state: next };
}

export function handleToggleAutoProcure(
  state: GameState,
  faction: number,
  kind: 'private' | 'energy' | 'logistics'
): CommandResult {
  const next = clone(state);
  ensurePrivateMarketFields(next);
  if (kind === 'private') {
    next.autoProcurePrivate[faction] = !next.autoProcurePrivate[faction];
    next.log.push(
      next.autoProcurePrivate[faction]
        ? 'Автозакупка дефицита на частном рынке включена'
        : 'Автозакупка дефицита на частном рынке отключена'
    );
  } else if (kind === 'energy') {
    next.autoProcureEnergy![faction] = !next.autoProcureEnergy![faction];
    next.log.push(
      next.autoProcureEnergy![faction]
        ? 'Автозакупка частной энергии государством включена'
        : 'Автозакупка частной энергии государством отключена'
    );
  } else {
    next.autoProcureLogistics![faction] = !next.autoProcureLogistics![faction];
    next.log.push(
      next.autoProcureLogistics![faction]
        ? 'Автозакупка частной логистики государством включена'
        : 'Автозакупка частной логистики государством отключена'
    );
  }
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleUpdateStateAutoInvest(
  state: GameState,
  faction: number,
  action: A<'UPDATE_STATE_AUTO_INVEST'>
): CommandResult {
  const next = clone(state);
  ensurePrivateMarketFields(next);
  if (!next.stateAutoInvest) {
    next.stateAutoInvest = next.players.map((p) => createDefaultStateAutoInvestConfig(p?.isAI));
  }
  const prev =
    next.stateAutoInvest[faction] ??
    createDefaultStateAutoInvestConfig(next.players[faction]?.isAI);
  const pct = action.patch.treasurySharePct ?? prev.treasurySharePct;
  next.stateAutoInvest[faction] = {
    ...prev,
    enabled: action.patch.enabled ?? prev.enabled,
    treasurySharePct: Number.isFinite(pct)
      ? Math.max(0, Math.min(100, Math.round(pct)))
      : DEFAULT_AUTO_INVEST_SHARE_PCT,
  };
  next.log.push(
    next.stateAutoInvest[faction].enabled
      ? `Автоинвест государства включён (${next.stateAutoInvest[faction].treasurySharePct}% казны каждые 3 хода)`
      : 'Автоинвест государства отключён'
  );
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleUpdateAutoTradeRule(
  state: GameState,
  faction: number,
  action: A<'UPDATE_AUTO_TRADE_RULE'>
): CommandResult {
  const next = clone(state);
  ensurePrivateMarketFields(next);
  const rules = next.autoTradeRules![faction];
  const prev = rules[action.resource] ?? { sellBalancePct: 0, sellAboveStock: null };
  const rawBal = action.patch.sellBalancePct ?? prev.sellBalancePct;
  const sellBalancePct = Number.isFinite(rawBal) ? Math.max(0, Math.min(100, Math.round(rawBal))) : 0;
  const rawStock =
    action.patch.sellAboveStock !== undefined ? action.patch.sellAboveStock : prev.sellAboveStock;
  const sellAboveStock =
    rawStock === null || rawStock === undefined || !Number.isFinite(rawStock)
      ? null
      : Math.max(0, Math.round(rawStock));
  if (sellBalancePct === 0 && sellAboveStock === null) {
    delete rules[action.resource];
  } else {
    rules[action.resource] = { sellBalancePct, sellAboveStock };
  }
  return { ok: true, state: next };
}

export function handleApplyAutoTradeAll(
  state: GameState,
  faction: number,
  action: A<'APPLY_AUTO_TRADE_ALL'>
): CommandResult {
  const next = clone(state);
  ensurePrivateMarketFields(next);
  const rules = next.autoTradeRules![faction];
  const sellBalancePct = Number.isFinite(action.rule.sellBalancePct)
    ? Math.max(0, Math.min(100, Math.round(action.rule.sellBalancePct)))
    : 0;
  const sellAboveStock =
    action.rule.sellAboveStock === null ||
    action.rule.sellAboveStock === undefined ||
    !Number.isFinite(action.rule.sellAboveStock)
      ? null
      : Math.max(0, Math.round(action.rule.sellAboveStock));
  for (const k of TRADABLE_RESOURCE_KEYS) {
    if (sellBalancePct === 0 && sellAboveStock === null) {
      delete rules[k];
    } else {
      rules[k] = { sellBalancePct, sellAboveStock };
    }
  }
  next.log.push(
    sellBalancePct === 0 && sellAboveStock === null
      ? 'Продажа из госсклада сброшена'
      : `Продажа из госсклада (для всех ресурсов): ${sellBalancePct}% баланса${
          sellAboveStock !== null ? `, склад > ${sellAboveStock}` : ''
        }`
  );
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleMarketTradeResource(
  state: GameState,
  faction: number,
  action: A<'MARKET_TRADE_RESOURCE'>
): CommandResult {
  const next = clone(state);
  ensurePrivateMarketFields(next);
  ensureStateMoneyCents(next);
  if (action.amount <= 0) return { ok: false, state, reason: 'Некорректный объём' };
  const ownedCities = next.cities.filter((c) => c.owner === faction);
  if (ownedCities.length === 0) return { ok: false, state, reason: 'Нет городов' };
  for (const c of ownedCities) ensureCityStocks(c);
  syncFactionStockpilesFromCities(next, faction);

  const resKey = action.resource as PhysicalResourceKey;
  const prefCity = action.cityId ? ownedCities.find((c) => c.id === action.cityId) : undefined;
  if (action.cityId && !prefCity) return { ok: false, state, reason: 'Город не найден' };

  const targetCities = prefCity
    ? [prefCity]
    : [...ownedCities].sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.pop - a.pop);
  next.lastTransferLedger ??= [];
  const stateWallet: WalletRef = { kind: 'state', faction };
  let remainingUnits = toStockUnits(action.amount);

  if (action.direction === 'buy') {
    let totalUnits = 0;
    let totalCents = 0;
    for (const c of targetCities) {
      if (remainingUnits <= 0) break;
      const priceCents = getCityMarketPriceCents(c, resKey);
      const stateFreeUnits = getWarehouseFreeUnits(next, c, 'state', resKey);
      if (stateFreeUnits <= 0) continue;
      const affordableUnits = maxAffordableStockUnits(getWalletBalanceCents(next, stateWallet), priceCents);
      const askUnits = Math.min(remainingUnits, stateFreeUnits, affordableUnits);
      if (askUnits <= 0) continue;
      const privateKeys = PRIVATE_OWNER_ORDER.filter(
        (k): k is SocialClassKey => getLiveOwnerKeys(c, { includeState: false, state: next }).includes(k)
      );
      if (privateKeys.length === 0) continue;
      const trade = tradeStockAcrossOwners(next, {
        cityId: c.id,
        resource: resKey,
        qtyUnitsFixed: askUnits,
        buyerWallet: stateWallet,
        buyerKey: 'state',
        consume: false,
        unitPriceCents: priceCents,
        reason: 'market_buy',
        ledger: next.lastTransferLedger,
        sellerOrder: privateKeys,
      });
      if (trade.movedUnits <= 0) continue;
      for (const slice of trade.slices) {
        const sliceDisplay = fromStockUnits(slice.movedUnits);
        const sliceCredits = fromCents(slice.paidCents);
        recordCityMarketTrade(c, resKey, 'public', 'buy', sliceDisplay, sliceCredits);
        recordCityMarketTrade(c, resKey, 'private', 'sell', sliceDisplay, sliceCredits);
        c.privateEco.lastStateSalesRevenue = Number(
          ((c.privateEco.lastStateSalesRevenue ?? 0) + sliceCredits).toFixed(2)
        );
      }
      totalUnits += trade.movedUnits;
      totalCents += trade.paidCents;
      remainingUnits -= trade.movedUnits;
    }
    if (totalUnits <= 0) return { ok: false, state, reason: 'Сделка не состоялась' };
    syncFactionStockpilesFromCities(next, faction);
    const totalQty = fromStockUnits(totalUnits);
    const totalCredits = fromCents(totalCents);
    const avgPrice = totalQty > 0 ? totalCredits / totalQty : 0;
    next.log.push(
      `Госзакупка${prefCity ? ` (${prefCity.name})` : ''}: +${totalQty.toFixed(1)} за ${totalCredits.toFixed(1)} Кр (${avgPrice.toFixed(2)} Кр/ед)`
    );
    next.log = next.log.slice(-10);
    return { ok: true, state: next };
  }

  let totalUnits = 0;
  let totalCents = 0;
  for (const c of targetCities) {
    if (remainingUnits <= 0) break;
    const priceCents = getCityMarketPriceCents(c, resKey);
    const stateAvailUnits = getWarehouseQty(c, resKey, 'state');
    const privateFreeUnits = getWarehouseFreeUnits(next, c, 'workers', resKey);
    const askUnits = Math.min(remainingUnits, stateAvailUnits, privateFreeUnits);
    if (askUnits <= 0) continue;
    const buyers = PRIVATE_OWNER_ORDER.filter(
      (k): k is SocialClassKey => getLiveOwnerKeys(c, { includeState: false, state: next }).includes(k)
    );
    let cityRemaining = askUnits;
    for (const buyerKey of buyers) {
      if (cityRemaining <= 0) break;
      const buyerWallet: WalletRef = { kind: 'investPool', cityId: c.id, classKey: buyerKey };
      if (getWalletBalanceCents(next, buyerWallet) <= 0) continue;
      const res = tradeStockAtomic(next, {
        cityId: c.id,
        resource: resKey,
        qtyUnitsFixed: cityRemaining,
        sellerKey: 'state',
        buyerWallet,
        buyerKey,
        consume: false,
        unitPriceCents: priceCents,
        reason: 'market_sell',
        ledger: next.lastTransferLedger,
      });
      if (res.movedUnits <= 0) continue;
      cityRemaining -= res.movedUnits;
      totalUnits += res.movedUnits;
      totalCents += res.paidCents;
      remainingUnits -= res.movedUnits;
      const movedDisplay = fromStockUnits(res.movedUnits);
      const paidCredits = fromCents(res.paidCents);
      recordCityMarketTrade(c, resKey, 'public', 'sell', movedDisplay, paidCredits);
      recordCityMarketTrade(c, resKey, 'private', 'buy', movedDisplay, paidCredits);
    }
  }
  if (totalUnits <= 0) return { ok: false, state, reason: 'Сделка не состоялась' };
  syncFactionStockpilesFromCities(next, faction);
  const totalQty = fromStockUnits(totalUnits);
  const totalCredits = fromCents(totalCents);
  const avgPrice = totalQty > 0 ? totalCredits / totalQty : 0;
  next.log.push(
    `Продажа частн. рынку${prefCity ? ` (${prefCity.name})` : ''}: −${totalQty.toFixed(1)} за +${totalCredits.toFixed(1)} Кр (${avgPrice.toFixed(2)} Кр/ед)`
  );
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}

export function handleCancelCargoShipment(
  state: GameState,
  faction: number,
  action: A<'CANCEL_CARGO_SHIPMENT'>
): CommandResult {
  const next = clone(state);
  const shipments = next.cargoShipments ?? [];
  const idx = shipments.findIndex((s) => s.id === action.shipmentId && s.faction === faction);
  if (idx < 0) return { ok: false, state, reason: 'Рейс не найден' };
  const target = shipments[idx];
  const assetOrderId = target.purpose === 'construction' && target.targetProjectId?.startsWith('asset-order-')
    ? target.targetProjectId
    : undefined;
  let refundedCredits = 0;
  let returnedAmount = 0;
  if (assetOrderId) {
    returnedAmount = cancelPendingAssetSteelOrder(next, assetOrderId, 'Заказ межгородской стали отменён');
  } else {
    const refund = refundAndCancelCargoShipment(next, target);
    refundedCredits = refund.refundedCredits;
    returnedAmount = refund.returnedAmount;
    next.cargoShipments = shipments.filter((_, i) => i !== idx);
  }
  syncFactionStockpilesFromCities(next, faction);
  const refundNote = refundedCredits > 0.01 ? `, возврат ${refundedCredits.toFixed(1)} Кр` : '';
  next.log.push(`Рейс отменён: возвращено ${returnedAmount.toFixed(1)} ед. ${target.resource}${refundNote}`);
  next.log = next.log.slice(-10);
  return { ok: true, state: next };
}
