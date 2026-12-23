import type { City, GameState, MoneyTransferRecord, NeutralCityArmy } from './types';
import {
  CENTS_PER_CREDIT,
  applyCityPopDelta,
  ensureCityClasses,
  fromCents,
  getWalletBalanceCents,
  syncCityLegacyMirrors,
  transfer,
} from './money';

/**
 * Abstract, city-bound private militia. It deliberately is not a player/raider
 * Unit: it cannot claim territory or borrow another city's logistics network.
 * All monetary flows strictly use integer-cent transfer(privatePool -> citizens).
 */
const FOOD_PER_1000 = 1.8;
const AMMO_PER_1000 = 0.025;
const WAGE_CENTS_PER_1000 = 150; // 1.5 Cr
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

function takePrivateDerived(city: City, resource: 'food' | 'ammo', amount: number): number {
  const available = Math.max(0, city.privateStock?.derived?.[resource] ?? 0);
  const taken = Math.min(available, Math.max(0, amount));
  city.privateStock.derived[resource] = Number((available - taken).toFixed(2));
  return taken;
}

/**
 * One upkeep/recruitment pass per neutral-world turn. The militia is paid from
 * the city's private pool strictly to its citizens via transfer() — zero external sinks.
 */
export function advanceNeutralCityArmies(
  cities: City[],
  onAudit?: (record: MoneyTransferRecord) => void,
  state?: GameState,
  ledger?: MoneyTransferRecord[]
): void {
  if (state?.config.noEnemies) return;
  for (const city of cities) {
    if (city.owner !== -1 || !city.privateEco || !city.privateStock?.derived) continue;
    const army = ensureArmy(city);
    const classes = ensureCityClasses(city);
    const workersPop = Math.max(0, Math.floor(classes.workers.pop));
    const pop = Math.max(0, Math.floor(city.pop));
    const workers = Math.max(0, city.privateEco?.availableWorkers ?? workersPop * 0.2);

    const poolRef = { kind: 'investPool' as const, cityId: city.id, classKey: 'elites' as const };
    const workersWalletRef = { kind: 'classWallet' as const, cityId: city.id, classKey: 'workers' as const };

    const getPoolCents = () =>
      state
        ? getWalletBalanceCents(state, poolRef)
        : Math.max(0, Math.trunc(classes.elites.investPoolCents ?? 0));

    const doTransfer = (amountCents: number, reason: string): number => {
      const req = Math.max(0, Math.trunc(amountCents));
      if (req === 0) return 0;
      if (state) {
        const paid = transfer(state, poolRef, workersWalletRef, req, reason, {
          capToAvailable: true,
          ledger: onAudit ? undefined : ledger,
        });
        if (paid > 0 && onAudit) {
          onAudit({ turn: state.turn, from: `investPool:elites:${city.id}`, to: `wallet:workers:${city.id}`, amountCents: paid, reason });
        }
        return paid;
      }
      const paid = Math.min(req, Math.max(0, Math.trunc(classes.elites.investPoolCents ?? 0)));
      classes.elites.investPoolCents = Math.trunc(classes.elites.investPoolCents ?? 0) - paid;
      classes.workers.walletCents = Math.trunc(classes.workers.walletCents ?? 0) + paid;
      syncCityLegacyMirrors(city);
      if (paid > 0 && onAudit) onAudit({ turn: 0, from: `investPool:elites:${city.id}`, to: `wallet:workers:${city.id}`, amountCents: paid, reason });
      else if (paid > 0 && ledger) ledger.push({ turn: 0, from: `investPool:elites:${city.id}`, to: `wallet:workers:${city.id}`, amountCents: paid, reason });
      return paid;
    };


    // Wealth and available labour determine the sustainable garrison size.
    const wealthFactor = Math.min(1, getPoolCents() / 120000);
    const labourCap = workers * 0.25;
    const populationCap = pop * 0.035;
    army.targetPersonnel = Math.floor(
      Math.max(0, Math.min(populationCap, labourCap, pop * (0.006 + wealthFactor * 0.024)))
    );

    const ammoStock = Math.max(0, city.privateStock.derived.ammo ?? 0);
    const steelStock = Math.max(0, city.privateStock.derived.steel ?? 0);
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
      city.privateStock.derived.steel = Number((steelStock - ARTISANAL_AMMO_STEEL_COST).toFixed(2));
      city.privateStock.derived.ammo = Number((ammoStock + ARTISANAL_AMMO_OUTPUT).toFixed(2));
      doTransfer(ARTISANAL_AMMO_COST_CENTS, 'militia_artisanal_ammo');
    }

    const foodNeed = (army.personnel / 1000) * FOOD_PER_1000;
    const ammoNeed = (army.personnel / 1000) * AMMO_PER_1000;
    const foodTaken = takePrivateDerived(city, 'food', foodNeed);
    const ammoTaken = takePrivateDerived(city, 'ammo', ammoNeed);
    army.lastFoodUse = foodTaken;
    army.lastAmmoUse = ammoTaken;

    const wagesDueCents = Math.round((army.personnel * WAGE_CENTS_PER_1000) / 1000);
    const wagePaidCents = doTransfer(wagesDueCents, 'militia_wages');
    army.lastWages = fromCents(wagePaidCents);
    const fullyPaid = wagesDueCents <= 1 || wagePaidCents >= Math.floor(wagesDueCents * 0.95);
    const fullySupplied =
      (foodNeed <= 0.01 || foodTaken >= foodNeed * 0.95) &&
      (ammoNeed <= 0.01 || ammoTaken >= ammoNeed * 0.75);

    army.unpaidTurns = fullyPaid ? 0 : army.unpaidTurns + 1;
    army.shortageTurns = fullySupplied ? 0 : army.shortageTurns + 1;

    // Grow slowly, only when the private pool and physical inputs can pay for it.
    const room = Math.max(0, army.targetPersonnel - army.personnel);
    const recruit = Math.floor(Math.min(MAX_GROWTH_PER_TURN, room, workersPop, workers * 0.08));
    if (fullyPaid && fullySupplied && recruit >= 1) {
      const reqCents = recruit * RECRUIT_CENTS_PER_PERSON;
      const ammo = recruit * RECRUIT_AMMO_PER_PERSON;
      const steel = recruit * RECRUIT_STEEL_PER_PERSON;
      const hasInputs =
        getPoolCents() >= reqCents &&
        (city.privateStock.derived.ammo ?? 0) >= ammo &&
        (city.privateStock.derived.steel ?? 0) >= steel;
      if (hasInputs) {
        doTransfer(reqCents, 'militia_recruit');
        city.privateStock.derived.ammo = Number((city.privateStock.derived.ammo - ammo).toFixed(2));
        city.privateStock.derived.steel = Number((city.privateStock.derived.steel - steel).toFixed(2));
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
