import type { AssetSector } from '../types';
export interface ClassStaffingMix {
  workers: number;
  specialists: number;
  elites: number;
}

/** Workforce class composition per sector (fractions sum to 1.0). */
export const DEFAULT_SECTOR_STAFFING: ClassStaffingMix = {
  workers: 0.78,
  specialists: 0.17,
  elites: 0.05,
};

export const SECTOR_STAFFING_OVERRIDES: Partial<Record<AssetSector, ClassStaffingMix>> = {
  farm: { workers: 0.88, specialists: 0.09, elites: 0.03 },
  hydroponics: { workers: 0.58, specialists: 0.34, elites: 0.08 },
  water: { workers: 0.82, specialists: 0.14, elites: 0.04 },
  glacier_water: { workers: 0.76, specialists: 0.19, elites: 0.05 },
  wind_water: { workers: 0.80, specialists: 0.16, elites: 0.04 },
  iron: { workers: 0.84, specialists: 0.12, elites: 0.04 },
  coal: { workers: 0.84, specialists: 0.12, elites: 0.04 },
  oil: { workers: 0.74, specialists: 0.20, elites: 0.06 },
  rare: { workers: 0.68, specialists: 0.24, elites: 0.08 },
  uranium: { workers: 0.62, specialists: 0.28, elites: 0.10 },
  deep_extractor: { workers: 0.66, specialists: 0.25, elites: 0.09 },
  recycler: { workers: 0.82, specialists: 0.14, elites: 0.04 },
  wood_power: { workers: 0.78, specialists: 0.17, elites: 0.05 },
  charcoal_kiln: { workers: 0.85, specialists: 0.11, elites: 0.04 },
  coal_power: { workers: 0.74, specialists: 0.20, elites: 0.06 },
  solar_panel: { workers: 0.56, specialists: 0.34, elites: 0.10 },
  nuclear_plant: { workers: 0.38, specialists: 0.48, elites: 0.14 },
  steel_mill: { workers: 0.72, specialists: 0.21, elites: 0.07 },
  refinery: { workers: 0.65, specialists: 0.26, elites: 0.09 },
  biofuel_plant: { workers: 0.70, specialists: 0.22, elites: 0.08 },
  ammo_plant: { workers: 0.68, specialists: 0.24, elites: 0.08 },
  hitech_fab: { workers: 0.32, specialists: 0.52, elites: 0.16 },
  consumer_goods_factory: { workers: 0.72, specialists: 0.22, elites: 0.06 },
  truck_station: { workers: 0.78, specialists: 0.17, elites: 0.05 },
  depot: { workers: 0.74, specialists: 0.20, elites: 0.06 },
  city_logistics: { workers: 0.65, specialists: 0.27, elites: 0.08 },
  warehouse: { workers: 0.80, specialists: 0.16, elites: 0.04 },
  housing: { workers: 0.62, specialists: 0.30, elites: 0.08 },
  hospital: { workers: 0.35, specialists: 0.52, elites: 0.13 },
  security_hq: { workers: 0.58, specialists: 0.32, elites: 0.10 },
  entertainment_hub: { workers: 0.55, specialists: 0.33, elites: 0.12 },
  heating_plant: { workers: 0.68, specialists: 0.25, elites: 0.07 },
  outpost: { workers: 0.70, specialists: 0.22, elites: 0.08 },
};

export function getSectorStaffingMix(sector: AssetSector): ClassStaffingMix {
  return SECTOR_STAFFING_OVERRIDES[sector] ?? DEFAULT_SECTOR_STAFFING;
}

