import type { City, GameState, MoneyTransferRecord, NeutralCityArmy, PhysicalResourceKey, SocialClassKey } from './types';
import {
  CENTS_PER_CREDIT,
  applyCityPopDelta,
  ensureCityClasses,
  fromCents,
  getWalletBalanceCents,
  syncCityLegacyMirrors,
  transfer,
} from './money';
import {
  PRIVATE_OWNER_ORDER,
  addWarehouseQty,
  consumeStock,
  ensureCityWarehouse,
  fromStockUnits,
  getLiveOwnerKeys,
  getWarehouseQty,
  getWarehouseTotal,
  splitStockUnits,
  takeStockFromLiveKeys,
  toStockUnits,
} from './warehouse';
import { getClassWageRateCents } from './wages';

/**
 * Abstract, city-bound private militia. It deliberately is not a player/raider
 * Unit: it cannot claim territory or borrow another city's logistics network.
 * All monetary flows strictly use integer-cent transfers between live private pools and class wallets.
 */
const FOOD_PER_1000 = 1.8;
const AMMO_PER_1000 = 0.025;
const RECRUIT_CENTS_PER_PERSON = 35; // 0.35 Cr
const RECRUIT_AMMO_PER_PERSON = 0.008;
const RECRUIT_STEEL_PER_PERSON = 0.002;
const MAX_GROWTH_PER_TURN = 100;
const DESERTION_DELAY = 4;

// Emergency artisanal ammunition: 20 steel + 5 Cr (500 cents) -> 10 ammo.
const ARTISANAL_AMMO_OUTPUT = 10;
const ARTISANAL_AMMO_STEEL_COST = 20;
const ARTISANAL_AMMO_COST_CENTS = 5 * CENTS_PER_CREDIT;
const ARTISANAL_AMMO_STEEL_RESERVE = 20;

function ensureArmy(city: City): NeutralCityArmy {
  if (!city.neutralArmy) {
    city.neutralArmy = {
      personnel: 0,
      targetPersonnel: 0,
      unpaidTurns: 0,
      shortageTurns: 0,
      lastFoodUse: 0,
      lastAmmoUse: 0,
      lastWages: 0,
    };
  }
  return city.neutralArmy;
}

function getLivePrivateKeys(city: City, state?: Pick<GameState, 'assets'>): SocialClassKey[] {
  return PRIVATE_OWNER_ORDER.filter(
    (k): k is SocialClassKey => getLiveOwnerKeys(city, { includeState: false, state }).includes(k)
  );
}

function getPrimaryClass(city: City): SocialClassKey {
  const classes = ensureCityClasses(city);
  if (classes.workers) return 'workers';
  if (classes.specialists) return 'specialists';
  if (classes.elites) return 'elites';
  return 'workers';
}

function takePrivateWarehouse(
  city: City,
  state: GameState | undefined,
  resource: PhysicalResourceKey,
  amountDisplay: number,
  reason: string
): number {
  ensureCityWarehouse(city);
  const wantedUnits = toStockUnits(Math.max(0, amountDisplay));
  if (wantedUnits <= 0) return 0;
  if (state) {
    const res = takeStockFromLiveKeys(state, city, resource, wantedUnits, {
      includeState: false,
      reason,
      consume: true,
    });
    return fromStockUnits(res.takenUnits);
  }
  let remaining = wantedUnits;
  let taken = 0;
  for (const key of getLivePrivateKeys(city)) {
    if (remaining <= 0) break;
    const avail = getWarehouseQty(city, resource, key);
    const take = Math.min(avail, remaining);
    if (take <= 0) continue;
    addWarehouseQty(city, resource, key, -take);
    remaining -= take;
    taken += take;
  }
  return fromStockUnits(taken);
}

function addPrivateWarehouseProportional(
  city: City,
  state: GameState | undefined,
  resource: PhysicalResourceKey,
  amountDisplay: number,
  reason: string
): number {
  ensureCityWarehouse(city);
  const totalUnits = toStockUnits(Math.max(0, amountDisplay));
  if (totalUnits <= 0) return 0;
  const keys = getLivePrivateKeys(city, state);
  if (keys.length === 0) return 0;
  const classes = ensureCityClasses(city);
  const weights: Partial<Record<SocialClassKey, number>> = {};
  for (const k of keys) weights[k] = Math.max(1, classes[k]?.pop ?? 1);
  const split = splitStockUnits(totalUnits, weights, keys, keys);
  let added = 0;
  for (const k of keys) {
    const units = split[k] ?? 0;
    if (units <= 0) continue;
    addWarehouseQty(city, resource, k, units);
    added += units;
  }
  if (state && added > 0) {
    if (!Array.isArray(state.stockLedger)) state.stockLedger = [];
    state.stockLedger.push({
      turn: state.turn,
      cityId: city.id,
      resource,
      units: added,
      fromOwner: 'workers',
      reason,
      paidCents: 0,
    });
  }
  return fromStockUnits(added);
}

/**
 * One upkeep/recruitment pass per neutral-world turn. The militia is paid from
 * live private investment pools to the primary class wallet strictly via transfers — zero sinks.
 */
export function advanceNeutralCityArmies(
  cities: City[],
  onAudit?: (record: MoneyTransferRecord) => void,
  state?: GameState,
  ledger?: MoneyTransferRecord[]
): void {
  if (state?.config.noEnemies) return;
  for (const city of cities) {
    if (city.owner !== -1 || !city.privateEco) continue;
    ensureCityWarehouse(city);
    const army = ensureArmy(city);
    const classes = ensureCityClasses(city);
    const primaryClass = getPrimaryClass(city);
    const workerWageCentsPer1k = getClassWageRateCents(city, 'workers');
    const workersPop = Math.max(0, Math.floor(classes.workers?.pop ?? classes[primaryClass]?.pop ?? 0));
    const pop = Math.max(0, Math.floor(city.pop));
    const workers = Math.max(0, city.privateEco?.availableWorkers ?? workersPop * 0.2);
    const workersWalletRef = { kind: 'classWallet' as const, cityId: city.id, classKey: primaryClass };

    const getPoolCents = (): number => {
      let total = 0;
      for (const k of getLivePrivateKeys(city, state)) {
        if (state) {
          total += Math.max(
            0,
            Math.trunc(getWalletBalanceCents(state, { kind: 'investPool', cityId: city.id, classKey: k }))
          );
        } else {
          total += Math.max(0, Math.trunc(classes[k]?.investPoolCents ?? 0));
        }
      }
      return total;
    };

    const doTransfer = (amountCents: number, reason: string): number => {
      const req = Math.max(0, Math.trunc(amountCents));
      if (req === 0) return 0;
      const keys = getLivePrivateKeys(city, state);
      if (keys.length === 0) return 0;
      let remaining = req;
      let paidTotal = 0;
      if (state) {
        for (const key of keys) {
          if (remaining <= 0) break;
          const poolRef = { kind: 'investPool' as const, cityId: city.id, classKey: key };
          const avail = Math.max(0, Math.trunc(getWalletBalanceCents(state, poolRef)));
          const ask = Math.min(remaining, avail);
          if (ask <= 0) continue;
          const paid = transfer(state, poolRef, workersWalletRef, ask, reason, {
            capToAvailable: true,
            ledger: onAudit ? undefined : ledger,
          });
          if (paid > 0) {
            paidTotal += paid;
            remaining -= paid;
            if (onAudit) {
              onAudit({
                turn: state.turn,
                from: `investPool:${key}:${city.id}`,
                to: `wallet:${primaryClass}:${city.id}`,
                amountCents: paid,
                reason,
              });
            }
          }
        }
        return paidTotal;
      }
      for (const key of keys) {
        if (remaining <= 0) break;
        const cls = classes[key];
        if (!cls) continue;
        const avail = Math.max(0, Math.trunc(cls.investPoolCents ?? 0));
        const paid = Math.min(remaining, avail);
        if (paid <= 0) continue;
        cls.investPoolCents = Math.trunc(cls.investPoolCents ?? 0) - paid;
        const dest = classes[primaryClass];
        if (dest) dest.walletCents = Math.trunc(dest.walletCents ?? 0) + paid;
        syncCityLegacyMirrors(city);
        paidTotal += paid;
        remaining -= paid;
        const rec: MoneyTransferRecord = {
          turn: 0,
          from: `investPool:${key}:${city.id}`,
          to: `wallet:${primaryClass}:${city.id}`,
          amountCents: paid,
          reason,
        };
        if (onAudit) onAudit(rec);
        else if (ledger) ledger.push(rec);
      }
      return paidTotal;
    };

    // Wealth and available labour determine the sustainable garrison size.
    const wealthFactor = Math.min(1, getPoolCents() / 120000);
    const labourCap = workers * 0.25;
    const populationCap = pop * 0.035;
    army.targetPersonnel = Math.floor(
      Math.max(0, Math.min(populationCap, labourCap, pop * (0.006 + wealthFactor * 0.024)))
    );

    const ammoStock = getWarehouseTotal(city, 'ammo', 'privateTotal');
    const steelStock = getWarehouseTotal(city, 'steel', 'privateTotal');
    const expectedRecruit = Math.floor(
      Math.min(MAX_GROWTH_PER_TURN, Math.max(0, army.targetPersonnel - army.personnel), pop, workers * 0.08)
    );
    const ammoReserve =
      (army.personnel / 1000) * AMMO_PER_1000 + expectedRecruit * RECRUIT_AMMO_PER_PERSON;
    if (
      ammoStock + 1e-6 < ammoReserve &&
      steelStock >= ARTISANAL_AMMO_STEEL_COST + ARTISANAL_AMMO_STEEL_RESERVE &&
      getPoolCents() >= ARTISANAL_AMMO_COST_CENTS
    ) {
      const steelTaken = takePrivateWarehouse(
        city,
        state,
        'steel',
        ARTISANAL_AMMO_STEEL_COST,
        'militia_artisanal_ammo_input'
      );
      if (steelTaken > 0.01) {
        const ratio = Math.min(1, steelTaken / ARTISANAL_AMMO_STEEL_COST);
        const ammoOut = Number((ARTISANAL_AMMO_OUTPUT * ratio).toFixed(2));
        const costCents = Math.round(ARTISANAL_AMMO_COST_CENTS * ratio);
        if (ammoOut > 0) {
          addPrivateWarehouseProportional(
            city,
            state,
            'ammo',
            ammoOut,
            'militia_artisanal_ammo_output'
          );
        }
        if (costCents > 0) {
          doTransfer(costCents, 'militia_artisanal_ammo');
        }
      }
    }

    const foodNeed = (army.personnel / 1000) * FOOD_PER_1000;
    const ammoNeed = (army.personnel / 1000) * AMMO_PER_1000;
    const foodTaken = takePrivateWarehouse(city, state, 'food', foodNeed, 'militia_food');
    const ammoTaken = takePrivateWarehouse(city, state, 'ammo', ammoNeed, 'militia_ammo');
    army.lastFoodUse = foodTaken;
    army.lastAmmoUse = ammoTaken;

    const wagesDueCents = Math.round((army.personnel * workerWageCentsPer1k) / 1000);
    const wagePaidCents = doTransfer(wagesDueCents, 'militia_wages');
    army.lastWages = fromCents(wagePaidCents);
    const fullyPaid = wagesDueCents <= 1 || wagePaidCents >= Math.floor(wagesDueCents * 0.95);
    const fullySupplied =
      (foodNeed <= 0.01 || foodTaken >= foodNeed * 0.95) &&
      (ammoNeed <= 0.01 || ammoTaken >= ammoNeed * 0.75);

    army.unpaidTurns = fullyPaid ? 0 : army.unpaidTurns + 1;
    army.shortageTurns = fullySupplied ? 0 : army.shortageTurns + 1;

    // Grow slowly, only when private pools and physical inputs can pay for it.
    const room = Math.max(0, army.targetPersonnel - army.personnel);
    const recruit = Math.floor(Math.min(MAX_GROWTH_PER_TURN, room, workersPop, workers * 0.08));
    if (fullyPaid && fullySupplied && recruit >= 1) {
      const reqCents = recruit * RECRUIT_CENTS_PER_PERSON;
      const ammo = recruit * RECRUIT_AMMO_PER_PERSON;
      const steel = recruit * RECRUIT_STEEL_PER_PERSON;
      const hasInputs =
        getPoolCents() >= reqCents &&
        getWarehouseTotal(city, 'ammo', 'privateTotal') >= ammo &&
        getWarehouseTotal(city, 'steel', 'privateTotal') >= steel;
      if (hasInputs) {
        doTransfer(reqCents, 'militia_recruit');
        takePrivateWarehouse(city, state, 'ammo', ammo, 'militia_recruit_ammo');
        takePrivateWarehouse(city, state, 'steel', steel, 'militia_recruit_steel');
        applyCityPopDelta(city, -Math.floor(recruit), 'workers');
        army.personnel += Math.floor(recruit);
      }
    }

    if (army.personnel > 0 && (army.unpaidTurns >= DESERTION_DELAY || army.shortageTurns >= DESERTION_DELAY)) {
      const desertions = Math.max(1, Math.ceil(army.personnel * 0.02));
      const returned = Math.min(desertions, army.personnel);
      army.personnel -= returned;
      applyCityPopDelta(city, returned, 'workers');
    }
  }
}
