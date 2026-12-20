import type { City, GameState, MoneyTransferRecord, NeutralCityArmy } from './types';
import { CENTS_PER_CREDIT, fromCents, getWalletBalanceCents, transfer } from './money';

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
  for (const city of cities) {
    if (city.owner !== -1 || !city.privateEco || !city.privateStock?.derived) continue;
    const army = ensureArmy(city);
    const pop = Math.max(0, Math.floor(city.pop));
    const workers = Math.max(0, city.privateEco?.availableWorkers ?? pop * 0.2);

    const poolRef = { kind: 'privatePool' as const, cityId: city.id };
    const citizensRef = { kind: 'citizens' as const, cityId: city.id };

    const getPoolCents = () =>
      state
        ? getWalletBalanceCents(state, poolRef)
        : Math.max(0, Math.trunc(city.privateEco.regionalPoolCents ?? 0));

    const doTransfer = (amountCents: number, reason: string): number => {
      const req = Math.max(0, Math.trunc(amountCents));
      if (req === 0) return 0;
      if (state) {
        const paid = transfer(state, poolRef, citizensRef, req, reason, {
          capToAvailable: true,
          ledger: onAudit ? undefined : ledger,
        });
        if (paid > 0 && onAudit) {
          onAudit({ turn: state.turn, from: `privatePool:${city.id}`, to: `citizens:${city.id}`, amountCents: paid, reason });
        }
        return paid;
      }
      const paid = Math.min(req, Math.max(0, Math.trunc(city.privateEco.regionalPoolCents ?? 0)));
      if (paid > 0 && onAudit) onAudit({ turn: state?.turn ?? 0, from: `privatePool:${city.id}`, to: `citizens:${city.id}`, amountCents: paid, reason });
      else if (paid > 0 && ledger) ledger.push({ turn: state?.turn ?? 0, from: `privatePool:${city.id}`, to: `citizens:${city.id}`, amountCents: paid, reason });
      city.privateEco.regionalPoolCents = Math.trunc(city.privateEco.regionalPoolCents ?? 0) - paid;
      city.privateEco.citizenCreditsCents = Math.trunc(city.privateEco.citizenCreditsCents ?? 0) + paid;
      city.privateEco.regionalPool = fromCents(city.privateEco.regionalPoolCents);
      city.privateEco.citizenCredits = fromCents(city.privateEco.citizenCreditsCents);
      return paid;
    };

    let artisanalAmmoCents = 0;
    let recruitCents = 0;
    let steelUsed = 0;
    let recruited = 0;
    let deserted = 0;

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
      artisanalAmmoCents = doTransfer(ARTISANAL_AMMO_COST_CENTS, 'militia_artisanal_ammo');
      steelUsed += ARTISANAL_AMMO_STEEL_COST;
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
    const recruit = Math.floor(Math.min(MAX_GROWTH_PER_TURN, room, pop, workers * 0.08));
    let totalAmmoUsed = ammoTaken;
    if (fullyPaid && fullySupplied && recruit >= 1) {
      const reqCents = recruit * RECRUIT_CENTS_PER_PERSON;
      const ammo = recruit * RECRUIT_AMMO_PER_PERSON;
      const steel = recruit * RECRUIT_STEEL_PER_PERSON;
      const hasInputs =
        getPoolCents() >= reqCents &&
        (city.privateStock.derived.ammo ?? 0) >= ammo &&
        (city.privateStock.derived.steel ?? 0) >= steel;
      if (hasInputs) {
        recruitCents = doTransfer(reqCents, 'militia_recruit');
        city.privateStock.derived.ammo = Number((city.privateStock.derived.ammo - ammo).toFixed(2));
        city.privateStock.derived.steel = Number((city.privateStock.derived.steel - steel).toFixed(2));
        city.pop = Math.max(0, city.pop - Math.floor(recruit));
        army.personnel += Math.floor(recruit);
        steelUsed += steel;
        totalAmmoUsed += ammo;
        recruited = Math.floor(recruit);
      }
    }

    if (army.personnel > 0 && (army.unpaidTurns >= DESERTION_DELAY || army.shortageTurns >= DESERTION_DELAY)) {
      const desertions = Math.max(1, Math.ceil(army.personnel * 0.02));
      const returned = Math.min(desertions, army.personnel);
      army.personnel -= returned;
      city.pop += returned;
      deserted = returned;
    }


  }
}
