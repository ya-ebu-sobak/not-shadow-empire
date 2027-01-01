import { getTileFertility } from '../terrainModel';
import type {
  City,
  GameState,
  HexTile,
  PlanetClass,
  ResolvedPlanet,
} from '../types';

/**
 * Planet-driven economic and unit modifiers.
 *
 * All functions are pure and derive their result from the saved planetary
 * passport (`GameState.planet`) and current season index. When a legacy test
 * state has no planet field the neutral terran baseline (all multipliers = 1)
 * is used so existing balance expectations stay intact.
 */

export const TERRAN_BASELINE_PLANET: ResolvedPlanet = {
  planetClass: 'terran',
  planetAge: 'mature',
  gravity: 1,
  solarOutput: 1,
  axialTilt: 0,
  atmosphere: 'breathable',
  rhl: 0,
  bhl: 0,
  hazardExposure: 1,
  seasons: 1,
  moisture: 0.5,
  precipitation: 0.5,
  waterQuality: 'fresh',
  baseTemperatureC: 14,
  seasonTemperatures: [14],
  liquidKind: 'water',
  solarEfficiency: 1,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function getPlanetOrBaseline(
  state: Pick<GameState, 'planet'> | null | undefined
): ResolvedPlanet {
  const planet = state?.planet;
  if (!planet) return TERRAN_BASELINE_PLANET;
  const baseTemperatureC = finiteOr(planet.baseTemperatureC, 14);
  return {
    ...TERRAN_BASELINE_PLANET,
    ...planet,
    planetClass: planet.planetClass ?? 'terran',
    planetAge: planet.planetAge ?? 'mature',
    gravity: finiteOr(planet.gravity, 1),
    solarOutput: finiteOr(planet.solarOutput, 1),
    axialTilt: finiteOr(planet.axialTilt, 0),
    atmosphere: planet.atmosphere ?? 'breathable',
    rhl: finiteOr(planet.rhl, 0),
    bhl: finiteOr(planet.bhl, 0),
    hazardExposure: finiteOr(planet.hazardExposure, 1),
    seasons: Math.max(1, Math.trunc(finiteOr(planet.seasons, 1))),
    moisture: finiteOr(planet.moisture, 0.5),
    precipitation: finiteOr(planet.precipitation, 0.5),
    waterQuality: planet.waterQuality ?? 'fresh',
    baseTemperatureC,
    seasonTemperatures:
      Array.isArray(planet.seasonTemperatures) && planet.seasonTemperatures.length > 0
        ? planet.seasonTemperatures
        : [baseTemperatureC],
    liquidKind: planet.liquidKind ?? 'water',
    solarEfficiency: finiteOr(planet.solarEfficiency, 1),
  };
}

export function getCurrentSeasonTemperature(planet: ResolvedPlanet, seasonIndex = 0): number {
  const temps =
    Array.isArray(planet.seasonTemperatures) && planet.seasonTemperatures.length > 0
      ? planet.seasonTemperatures
      : [planet.baseTemperatureC];
  const count = Math.max(1, temps.length);
  const idx = ((Math.trunc(finiteOr(seasonIndex, 0)) % count) + count) % count;
  return finiteOr(temps[idx], finiteOr(planet.baseTemperatureC, 14));
}

export function getSolarEfficiency(planet?: ResolvedPlanet | null): number {
  if (!planet) return 1;
  if (typeof planet.solarEfficiency === 'number' && Number.isFinite(planet.solarEfficiency)) {
    return clamp(planet.solarEfficiency, 0.05, 3);
  }
  const atmosphere = planet.atmosphere ?? 'breathable';
  const transmission =
    atmosphere === 'toxic'
      ? 0.55
      : atmosphere === 'thin'
        ? 0.95
        : atmosphere === 'none'
          ? 0.8
          : 1;
  let mult = transmission;
  if (planet.planetClass === 'volcanic') mult *= 0.62;
  else if (planet.planetClass === 'toxic') mult *= 0.78;
  else if (planet.planetClass === 'barren') mult *= 0.92;
  const bhl = finiteOr(planet.bhl, 0);
  mult *= 1 - Math.min(0.3, Math.max(0, bhl - 0.35) * 0.35);
  const cap =
    atmosphere === 'toxic' || planet.planetClass === 'volcanic' || planet.planetClass === 'toxic'
      ? 0.75
      : 1.15;
  return clamp(Math.min(finiteOr(planet.solarOutput, 1) * mult, cap), 0.05, 3);
}

export function getWaterQualityMult(planet?: ResolvedPlanet | null): number {
  const quality = planet?.waterQuality ?? 'fresh';
  if (quality === 'brackish') return 0.75;
  if (quality === 'toxic') return 0.4;
  return 1;
}

/** Water quality applied to open-air farms: toxic water blocks them completely. */
export function getOpenFarmWaterQualityMult(planet?: ResolvedPlanet | null): number {
  const quality = planet?.waterQuality ?? 'fresh';
  if (quality === 'brackish') return 0.75;
  if (quality === 'toxic') return 0;
  return 1;
}

/**
 * Open-air farm environment multiplier.
 *
 * Includes tile fertility, season temperature, planetary rhl/bhl and tile
 * hazards, and water quality. On the terran baseline (plain tile, 14 °C, no
 * hazards, fresh water) this is exactly 1. Closed hydroponics ignores it.
 */
export function getOpenFarmMultiplier(
  state: Pick<GameState, 'planet' | 'seasonIndex'> & Partial<Pick<GameState, 'tiles'>>,
  tile: Pick<HexTile, 'terrain' | 'cover' | 'fertility' | 'hazards' | 'frozen'> | null | undefined
): number {
  if (!tile) return 0;
  const planet = getPlanetOrBaseline(state);
  const fertility = getTileFertility(tile as HexTile);
  if (fertility <= 0) return 0;

  const seasonTempC = getCurrentSeasonTemperature(planet, state.seasonIndex ?? 0);
  let seasonFactor = 1;
  if (seasonTempC < 0) {
    // Freezing winters cut open-field production smoothly.
    seasonFactor *= clamp(1 + seasonTempC / 30, 0.1, 1);
  } else if (seasonTempC > 38) {
    seasonFactor *= clamp(1 - (seasonTempC - 38) / 45, 0.35, 1);
  }

  const hazards = tile.hazards ?? { rad: 0, toxin: 0, volcanic: 0, acid: 0 };
  const hazardPenalty =
    Math.max(0, finiteOr(planet.rhl, 0)) * 0.3 +
    Math.max(0, finiteOr(planet.bhl, 0)) * 0.35 +
    Math.max(0, hazards.rad ?? 0) * 0.35 +
    Math.max(0, hazards.toxin ?? 0) * 0.3 +
    Math.max(0, hazards.acid ?? 0) * 0.3 +
    Math.max(0, hazards.volcanic ?? 0) * 0.2;
  const hazardFactor = clamp(1 - hazardPenalty, 0.1, 1);

  const waterFactor = getOpenFarmWaterQualityMult(planet);
  if (waterFactor <= 0) return 0;

  return Math.max(0, fertility * seasonFactor * hazardFactor * waterFactor);
}

/**
 * Seasonal + latitude heat demand multiplier for a city.
 * Terran baseline (latitude formula in legacy tests, 14 °C, one season) is
 * unchanged from the historical `0.75 + latitude * 0.35`.
 */
export function getHeatDemandMult(
  state: Pick<GameState, 'planet' | 'seasonIndex' | 'height'>,
  city: Pick<City, 'y'>
): number {
  const height = state.height ?? 1;
  const latitude =
    height > 1 ? Math.abs((city.y / (height - 1)) * 2 - 1) : 0;
  const base = 0.75 + latitude * 0.35;
  if (!state.planet) return base;
  const planet = getPlanetOrBaseline(state);
  const seasonTempC = getCurrentSeasonTemperature(planet, state.seasonIndex ?? 0);
  const temperatureFactor = clamp(1 + (14 - seasonTempC) / 25, 0.35, 2.0);
  return base * temperatureFactor;
}

export function getGravityBuildCostMult(planet?: ResolvedPlanet | null): number {
  if (!planet) return 1;
  const gravity = finiteOr(planet.gravity, 1);
  return clamp(1 + (gravity - 1) * 0.4, 0.5, 2.2);
}

export function getHazardBuildCostMult(planet?: ResolvedPlanet | null): number {
  if (!planet) return 1;
  return clamp(Math.max(1, finiteOr(planet.hazardExposure, 1)), 1, 2.5);
}

/** Combined credit-labor construction surcharge (gravity × hazard exposure). */
export function getBuildCostMult(planet?: ResolvedPlanet | null): number {
  if (!planet) return 1;
  return getGravityBuildCostMult(planet) * getHazardBuildCostMult(planet);
}

export function getPlanetBuildCostMult(
  state: Pick<GameState, 'planet'> | null | undefined
): number {
  return getBuildCostMult(state?.planet ?? null);
}

export function getUnitGravityMobilityMult(planet?: ResolvedPlanet | null): number {
  if (!planet) return 1;
  const gravity = Math.max(0.05, finiteOr(planet.gravity, 1));
  return clamp(Math.pow(gravity, -0.5), 0.55, 1.8);
}

/** Wind catcher / atmospheric condenser efficiency by atmosphere and class. */
export function getWindCatcherMult(planet?: ResolvedPlanet | null): number {
  if (!planet) return 1;
  if (planet.atmosphere === 'none') return 0;
  let mult = 1;
  if (planet.atmosphere === 'thin') mult *= 0.75;
  else if (planet.atmosphere === 'toxic') mult *= 0.35;
  if (planet.planetClass === 'volcanic') mult *= 0.5;
  return clamp(mult, 0, 1);
}

export function isBreathableAtmosphere(planetClass: PlanetClass): boolean {
  return planetClass === 'terran';
}

/** True when open surface liquid/river water is physically usable as a water source. */
export function hasUsableSurfaceWater(planet?: ResolvedPlanet | null): boolean {
  if (!planet) return true;
  if (planet.atmosphere === 'none') return false;
  return planet.liquidKind === 'water';
}
