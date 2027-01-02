import { createRng } from '../hexMath';
import type {
  Atmosphere,
  CoverType,
  LiquidKind,
  PlanetAge,
  PlanetClampedField,
  PlanetClass,
  PlanetConfig,
  PlanetReport,
  ResolvedPlanet,
  WaterQuality,
} from '../types';

/**
 * Planetary passport: class presets, deterministic RNG streams, and physics /
 * climate conflict resolution.
 *
 * Everything in this module is pure and deterministic. The same PlanetConfig
 * always resolves to the exact same ResolvedPlanet and clampedFields list.
 */

export const PLANET_CLASSES: readonly PlanetClass[] = [
  'terran',
  'desert',
  'volcanic',
  'oceanic',
  'ice',
  'barren',
  'jungle',
  'toxic',
];

export const PLANET_AGES: readonly PlanetAge[] = ['young', 'mature', 'ancient', 'primordial'];
export const ATMOSPHERES: readonly Atmosphere[] = ['breathable', 'thin', 'toxic', 'none'];
export const WATER_QUALITIES: readonly WaterQuality[] = ['fresh', 'brackish', 'toxic'];

export interface PlanetClassPreset {
  label: string;
  planetAgeWeights: Record<PlanetAge, number>;
  moisture: [number, number];
  precipitation: [number, number];
  gravity: [number, number];
  solarOutput: [number, number];
  /** Axial tilt in degrees. Zero / near-zero means one season. */
  axialTilt: [number, number];
  atmosphereWeights: Record<Atmosphere, number>;
  rhl: [number, number];
  bhl: [number, number];
  waterQualityWeights: Record<WaterQuality, number>;
  /** Preferred cover layer distribution (weights, not required to sum to 1). */
  coverWeights: Record<CoverType, number>;
  /** Dominant covers derived from coverWeights (highest first, nonzero only). */
  dominantCovers: readonly CoverType[];
  hazardBias: {
    rad: [number, number];
    toxin: [number, number];
    volcanic: [number, number];
    acid: [number, number];
    exposure: [number, number];
  };
  liquidKind: LiquidKind;
  baseTemperatureC: [number, number];
  /** Multiplier for seasonal temperature amplitude (continental climate). */
  seasonalityScale: number;
}

function sortDominantCovers(weights: Record<CoverType, number>): CoverType[] {
  return (['forest', 'swamp', 'arid', 'ice', 'none'] as CoverType[])
    .filter((cover) => (weights[cover] ?? 0) > 0)
    .sort((a, b) => (weights[b] ?? 0) - (weights[a] ?? 0) || a.localeCompare(b));
}

const COVER_WEIGHTS_TERRAN: Record<CoverType, number> = {
  none: 0.4,
  forest: 0.35,
  swamp: 0.05,
  arid: 0.1,
  ice: 0.1,
};
const COVER_WEIGHTS_DESERT: Record<CoverType, number> = {
  none: 0.25,
  forest: 0.02,
  swamp: 0,
  arid: 0.7,
  ice: 0.03,
};
const COVER_WEIGHTS_VOLCANIC: Record<CoverType, number> = {
  none: 0.7,
  forest: 0.02,
  swamp: 0.03,
  arid: 0.2,
  ice: 0.05,
};
const COVER_WEIGHTS_OCEANIC: Record<CoverType, number> = {
  none: 0.25,
  forest: 0.35,
  swamp: 0.3,
  arid: 0.05,
  ice: 0.05,
};
const COVER_WEIGHTS_ICE: Record<CoverType, number> = {
  none: 0.25,
  forest: 0.05,
  swamp: 0,
  arid: 0.05,
  ice: 0.65,
};
const COVER_WEIGHTS_BARREN: Record<CoverType, number> = {
  none: 0.8,
  forest: 0,
  swamp: 0,
  arid: 0.15,
  ice: 0.05,
};
const COVER_WEIGHTS_JUNGLE: Record<CoverType, number> = {
  none: 0.1,
  forest: 0.55,
  swamp: 0.3,
  arid: 0.05,
  ice: 0,
};
const COVER_WEIGHTS_TOXIC: Record<CoverType, number> = {
  none: 0.25,
  forest: 0.08,
  swamp: 0.35,
  arid: 0.3,
  ice: 0.02,
};

/**
 * Eight planet-class presets.
 *
 * `terran` is the neutral baseline: gravity 1g, solar output 1, zero tilt
 * (1 season), breathable atmosphere, zero radiation/biological hazard, fresh
 * water, and no class-driven hazard exposure. This keeps all terran baseline
 * multipliers at exactly 1 for existing balance expectations.
 */
export const PLANET_CLASS_PRESETS: Record<PlanetClass, PlanetClassPreset> = {
  terran: {
    label: 'Терранская',
    planetAgeWeights: { young: 0, mature: 1, ancient: 0, primordial: 0 },
    moisture: [0.5, 0.5],
    precipitation: [0.5, 0.5],
    gravity: [1, 1],
    solarOutput: [1, 1],
    axialTilt: [0, 0],
    atmosphereWeights: { breathable: 1, thin: 0, toxic: 0, none: 0 },
    rhl: [0, 0],
    bhl: [0, 0],
    waterQualityWeights: { fresh: 1, brackish: 0, toxic: 0 },
    coverWeights: COVER_WEIGHTS_TERRAN,
    dominantCovers: sortDominantCovers(COVER_WEIGHTS_TERRAN),
    hazardBias: {
      rad: [0, 0],
      toxin: [0, 0],
      volcanic: [0, 0],
      acid: [0, 0],
      exposure: [1, 1],
    },
    liquidKind: 'water',
    baseTemperatureC: [14, 14],
    seasonalityScale: 1,
  },
  desert: {
    label: 'Пустынная',
    planetAgeWeights: { young: 0.15, mature: 0.5, ancient: 0.25, primordial: 0.1 },
    moisture: [0.05, 0.2],
    precipitation: [0.02, 0.12],
    gravity: [0.75, 1.25],
    solarOutput: [1.15, 1.55],
    axialTilt: [10, 30],
    atmosphereWeights: { breathable: 0, thin: 0.65, toxic: 0.15, none: 0.2 },
    rhl: [0.1, 0.35],
    bhl: [0, 0.08],
    waterQualityWeights: { fresh: 0.7, brackish: 0.25, toxic: 0.05 },
    coverWeights: COVER_WEIGHTS_DESERT,
    dominantCovers: sortDominantCovers(COVER_WEIGHTS_DESERT),
    hazardBias: {
      rad: [0.05, 0.25],
      toxin: [0, 0.05],
      volcanic: [0, 0.05],
      acid: [0, 0.03],
      exposure: [1.05, 1.25],
    },
    liquidKind: 'water',
    baseTemperatureC: [26, 38],
    seasonalityScale: 1.2,
  },
  volcanic: {
    label: 'Вулканическая',
    planetAgeWeights: { young: 0.55, mature: 0.3, ancient: 0.1, primordial: 0.05 },
    moisture: [0.08, 0.25],
    precipitation: [0.05, 0.2],
    gravity: [0.9, 1.5],
    solarOutput: [0.65, 1],
    axialTilt: [0, 12],
    atmosphereWeights: { breathable: 0, thin: 0.15, toxic: 0.55, none: 0.3 },
    rhl: [0.35, 0.75],
    bhl: [0.05, 0.2],
    waterQualityWeights: { fresh: 0.15, brackish: 0.35, toxic: 0.5 },
    coverWeights: COVER_WEIGHTS_VOLCANIC,
    dominantCovers: sortDominantCovers(COVER_WEIGHTS_VOLCANIC),
    hazardBias: {
      rad: [0.1, 0.4],
      toxin: [0.1, 0.3],
      volcanic: [0.35, 0.8],
      acid: [0.1, 0.35],
      exposure: [1.35, 1.7],
    },
    liquidKind: 'lava',
    baseTemperatureC: [32, 55],
    seasonalityScale: 0.8,
  },
  oceanic: {
    label: 'Океаническая',
    planetAgeWeights: { young: 0.15, mature: 0.5, ancient: 0.3, primordial: 0.05 },
    moisture: [0.75, 0.95],
    precipitation: [0.65, 0.9],
    gravity: [0.85, 1.2],
    solarOutput: [0.85, 1.1],
    axialTilt: [12, 32],
    atmosphereWeights: { breathable: 0, thin: 0.45, toxic: 0.35, none: 0.2 },
    rhl: [0, 0.12],
    bhl: [0.05, 0.25],
    waterQualityWeights: { fresh: 0.35, brackish: 0.4, toxic: 0.25 },
    coverWeights: COVER_WEIGHTS_OCEANIC,
    dominantCovers: sortDominantCovers(COVER_WEIGHTS_OCEANIC),
    hazardBias: {
      rad: [0, 0.1],
      toxin: [0.05, 0.25],
      volcanic: [0, 0.05],
      acid: [0.05, 0.2],
      exposure: [1.02, 1.18],
    },
    liquidKind: 'water',
    baseTemperatureC: [8, 18],
    seasonalityScale: 0.7,
  },
  ice: {
    label: 'Ледяная',
    planetAgeWeights: { young: 0.1, mature: 0.4, ancient: 0.4, primordial: 0.1 },
    moisture: [0.15, 0.35],
    precipitation: [0.2, 0.45],
    gravity: [0.55, 0.95],
    solarOutput: [0.65, 0.95],
    axialTilt: [8, 28],
    atmosphereWeights: { breathable: 0, thin: 0.7, toxic: 0.05, none: 0.25 },
    rhl: [0.08, 0.3],
    bhl: [0, 0.1],
    waterQualityWeights: { fresh: 0.85, brackish: 0.15, toxic: 0 },
    coverWeights: COVER_WEIGHTS_ICE,
    dominantCovers: sortDominantCovers(COVER_WEIGHTS_ICE),
    hazardBias: {
      rad: [0.05, 0.2],
      toxin: [0, 0.05],
      volcanic: [0, 0.08],
      acid: [0, 0.05],
      exposure: [1.05, 1.25],
    },
    liquidKind: 'water',
    baseTemperatureC: [-28, -8],
    seasonalityScale: 1.2,
  },
  barren: {
    label: 'Безжизненная',
    planetAgeWeights: { young: 0.1, mature: 0.35, ancient: 0.45, primordial: 0.1 },
    moisture: [0.02, 0.12],
    precipitation: [0, 0.06],
    gravity: [0.35, 0.9],
    solarOutput: [1.05, 1.45],
    axialTilt: [0, 15],
    atmosphereWeights: { breathable: 0, thin: 0.3, toxic: 0, none: 0.7 },
    rhl: [0.35, 0.8],
    bhl: [0, 0.08],
    waterQualityWeights: { fresh: 0.3, brackish: 0.35, toxic: 0.35 },
    coverWeights: COVER_WEIGHTS_BARREN,
    dominantCovers: sortDominantCovers(COVER_WEIGHTS_BARREN),
    hazardBias: {
      rad: [0.15, 0.45],
      toxin: [0, 0.06],
      volcanic: [0.02, 0.15],
      acid: [0, 0.04],
      exposure: [1.1, 1.35],
    },
    liquidKind: 'water',
    baseTemperatureC: [-15, 30],
    seasonalityScale: 1.4,
  },
  jungle: {
    label: 'Джунгли',
    planetAgeWeights: { young: 0.2, mature: 0.55, ancient: 0.2, primordial: 0.05 },
    moisture: [0.7, 0.95],
    precipitation: [0.65, 0.9],
    gravity: [0.9, 1.35],
    solarOutput: [0.85, 1.05],
    axialTilt: [5, 25],
    atmosphereWeights: { breathable: 0, thin: 0.5, toxic: 0.35, none: 0.15 },
    rhl: [0, 0.1],
    bhl: [0.35, 0.7],
    waterQualityWeights: { fresh: 0.55, brackish: 0.35, toxic: 0.1 },
    coverWeights: COVER_WEIGHTS_JUNGLE,
    dominantCovers: sortDominantCovers(COVER_WEIGHTS_JUNGLE),
    hazardBias: {
      rad: [0, 0.08],
      toxin: [0.3, 0.65],
      volcanic: [0, 0.05],
      acid: [0.1, 0.3],
      exposure: [1.08, 1.35],
    },
    liquidKind: 'water',
    baseTemperatureC: [20, 29],
    seasonalityScale: 0.6,
  },
  toxic: {
    label: 'Токсичная',
    planetAgeWeights: { young: 0.25, mature: 0.35, ancient: 0.25, primordial: 0.15 },
    moisture: [0.35, 0.65],
    precipitation: [0.3, 0.6],
    gravity: [0.8, 1.4],
    solarOutput: [0.7, 1.05],
    axialTilt: [5, 20],
    atmosphereWeights: { breathable: 0, thin: 0.1, toxic: 0.85, none: 0.05 },
    rhl: [0.2, 0.5],
    bhl: [0.55, 0.9],
    waterQualityWeights: { fresh: 0.05, brackish: 0.25, toxic: 0.7 },
    coverWeights: COVER_WEIGHTS_TOXIC,
    dominantCovers: sortDominantCovers(COVER_WEIGHTS_TOXIC),
    hazardBias: {
      rad: [0.1, 0.3],
      toxin: [0.45, 0.85],
      volcanic: [0, 0.15],
      acid: [0.4, 0.75],
      exposure: [1.4, 1.8],
    },
    liquidKind: 'acid',
    baseTemperatureC: [12, 32],
    seasonalityScale: 0.9,
  },
};

// ---------------------------------------------------------------------------
// Deterministic RNG streams
// ---------------------------------------------------------------------------

export const PLANET_RNG_STREAM_NAMES = [
  'passport',
  'terrain',
  'hydrology',
  'resources',
  'cover',
  'hazards',
] as const;

export type PlanetRngStreamName = (typeof PLANET_RNG_STREAM_NAMES)[number];

const STREAM_SALTS: Record<PlanetRngStreamName, number> = {
  passport: 0x1b873593,
  terrain: 0xcc9e2d51,
  hydrology: 0x9e3779b1,
  resources: 0x85ebca6b,
  cover: 0xc2b2ae35,
  hazards: 0x27d4eb2f,
};

function mixSeed(seed: number, salt: number): number {
  let h = (seed ^ salt) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Returns an independent deterministic RNG stream derived from `seed`. */
export function getPlanetRngStream(seed: number, stream: PlanetRngStreamName): () => number {
  return createRng(mixSeed(seed, STREAM_SALTS[stream]));
}

/** Returns all six independent deterministic planet-generation streams. */
export function createPlanetRngStreams(seed: number): Record<PlanetRngStreamName, () => number> {
  return {
    passport: getPlanetRngStream(seed, 'passport'),
    terrain: getPlanetRngStream(seed, 'terrain'),
    hydrology: getPlanetRngStream(seed, 'hydrology'),
    resources: getPlanetRngStream(seed, 'resources'),
    cover: getPlanetRngStream(seed, 'cover'),
    hazards: getPlanetRngStream(seed, 'hazards'),
  };
}

/**
 * Sub-stream for a single passport field so overriding one field never shifts
 * unrelated derived values for the same seed.
 */
function passportFieldRng(seed: number, field: string): () => number {
  const streamSeed = mixSeed(seed, STREAM_SALTS.passport);
  return createRng(mixSeed(streamSeed, hashString(field)));
}

// ---------------------------------------------------------------------------
// Resolution helpers
// ---------------------------------------------------------------------------

export const MIN_GRAVITY = 0.2;
export const MAX_GRAVITY = 2.5;
export const MIN_SOLAR_OUTPUT = 0.2;
export const MAX_SOLAR_OUTPUT = 2.5;
export const MAX_AXIAL_TILT = 45;
export const LOW_GRAVITY_BREATHABLE_LIMIT = 0.6;
export const HIGH_GRAVITY_RIDGE_LIMIT = 1.6;
export const EXTREME_HEAT_TEMPERATURE_C = 35;
export const EXTREME_HEAT_PRECIPITATION_MAX = 0.02;

const ATMOSPHERE_SOLAR_TRANSMISSION: Record<Atmosphere, number> = {
  breathable: 1,
  thin: 0.95,
  toxic: 0.55,
  none: 0.8,
};

const ATMOSPHERE_TEMPERATURE_DELTA: Record<Atmosphere, number> = {
  breathable: 0,
  thin: -2,
  toxic: 4,
  none: -6,
};

const ATMOSPHERE_SEASON_SWING_MULT: Record<Atmosphere, number> = {
  breathable: 1,
  thin: 1.15,
  toxic: 0.75,
  none: 1.3,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round(value: number, decimals = 3): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function sampleRange(rng: () => number, range: [number, number]): number {
  return range[0] + (range[1] - range[0]) * rng();
}

function pickWeighted<T extends string>(rng: () => number, weights: Record<T, number>): T {
  const entries = Object.entries(weights) as [T, number][];
  const total = entries.reduce((sum, [, weight]) => sum + Math.max(0, weight), 0);
  if (total <= 0) return entries[0][0];
  let roll = rng() * total;
  for (const [key, weight] of entries) {
    roll -= Math.max(0, weight);
    if (roll < 0) return key;
  }
  return entries[entries.length - 1][0];
}

function makeClampedFieldsRecorder() {
  const clampedFields: PlanetClampedField[] = [];
  return {
    clampedFields,
    record(field: string, from: PlanetClampedField['from'], to: PlanetClampedField['to'], reason: string) {
      if (from === to) return;
      clampedFields.push({ field, from, to, reason });
    },
  };
}

function computeSeasonCountFromTilt(axialTilt: number): number {
  if (axialTilt < 3) return 1;
  if (axialTilt < 10) return 2;
  if (axialTilt < 20) return 3;
  return 4;
}

function computeSolarEfficiencyRaw(
  solarOutput: number,
  atmosphere: Atmosphere,
  planetClass: PlanetClass,
  bhl: number
): { raw: number; value: number; capped: boolean } {
  let mult = ATMOSPHERE_SOLAR_TRANSMISSION[atmosphere] ?? 1;
  if (planetClass === 'volcanic') mult *= 0.62;
  else if (planetClass === 'toxic') mult *= 0.78;
  else if (planetClass === 'barren') mult *= 0.92;
  // Dense biological/chemical haze / volcanic veil further dims sunlight.
  mult *= 1 - Math.min(0.3, Math.max(0, bhl - 0.35) * 0.35);
  const raw = solarOutput * mult;
  const cap =
    atmosphere === 'toxic' || planetClass === 'volcanic' || planetClass === 'toxic' ? 0.75 : 1.15;
  const cappedValue = Math.min(raw, cap);
  const value = clamp(round(cappedValue, 3), 0.05, MAX_SOLAR_OUTPUT);
  return { raw: round(raw, 3), value, capped: raw > cap };
}

function computeSeasonTemperatures(
  baseTemperatureC: number,
  axialTilt: number,
  seasons: number,
  seasonalityScale: number,
  atmosphere: Atmosphere
): number[] {
  if (seasons <= 1) return [round(baseTemperatureC, 1)];
  const normalizedTilt = clamp(axialTilt / MAX_AXIAL_TILT, 0, 1);
  const amplitude =
    normalizedTilt * 18 * seasonalityScale * (ATMOSPHERE_SEASON_SWING_MULT[atmosphere] ?? 1);
  return Array.from({ length: seasons }, (_, index) =>
    round(baseTemperatureC + amplitude * Math.cos((2 * Math.PI * index) / seasons), 1)
  );
}

function computeBaseTemperatureC(
  preset: PlanetClassPreset,
  solarOutput: number,
  atmosphere: Atmosphere,
  rng: () => number
): number {
  const baseSample = sampleRange(rng, preset.baseTemperatureC);
  const solarDelta = (solarOutput - 1) * 8;
  const atmosphereDelta = ATMOSPHERE_TEMPERATURE_DELTA[atmosphere] ?? 0;
  return round(clamp(baseSample + solarDelta + atmosphereDelta, -80, 90), 1);
}

// ---------------------------------------------------------------------------
// Physics / climate conflict resolution
// ---------------------------------------------------------------------------

export interface PhysicsConflictOptions {
  /** Set when the user explicitly picked atmosphere; respects deliberate overrides. */
  atmosphereExplicit?: boolean;
  /** Reserved hook for special scenario flags that allow unusual combinations. */
  allowLowGravityBreathable?: boolean;
}

/**
 * Resolves physically contradictory passport fields and reports every edit in
 * `clampedFields`. Pure: returns a new ResolvedPlanet and never mutates input.
 */
export function resolvePhysicsConflicts(
  planet: ResolvedPlanet,
  options: PhysicsConflictOptions = {}
): { planet: ResolvedPlanet; clampedFields: PlanetClampedField[] } {
  const next: ResolvedPlanet = {
    ...planet,
    seasonTemperatures: [...planet.seasonTemperatures],
  };
  const { clampedFields, record } = makeClampedFieldsRecorder();

  // Low gravity cannot retain a dense breathable atmosphere (unless explicitly
  // overridden by the user or allowed by a special flag).
  if (
    next.gravity < LOW_GRAVITY_BREATHABLE_LIMIT &&
    next.atmosphere === 'breathable' &&
    !options.atmosphereExplicit &&
    !options.allowLowGravityBreathable
  ) {
    record(
      'atmosphere',
      'breathable',
      'thin',
      'Низкая гравитация не удерживает плотную дыхательную атмосферу'
    );
    next.atmosphere = 'thin';
  }

  // Vacuum: no precipitation and no non-fresh open water.
  if (next.atmosphere === 'none') {
    if (next.precipitation !== 0) {
      record('precipitation', next.precipitation, 0, 'В вакууме нет осадков');
      next.precipitation = 0;
    }
    if (next.waterQuality !== 'fresh') {
      record('waterQuality', next.waterQuality, 'fresh', 'В вакууме нет открытой воды');
      next.waterQuality = 'fresh';
    }
  }

  // Extreme heat + dryness: precipitation collapses to a minimum.
  if (
    next.baseTemperatureC >= EXTREME_HEAT_TEMPERATURE_C &&
    (next.precipitation <= 0.2 || next.moisture <= 0.2) &&
    next.precipitation > EXTREME_HEAT_PRECIPITATION_MAX
  ) {
    record(
      'precipitation',
      next.precipitation,
      EXTREME_HEAT_PRECIPITATION_MAX,
      'Экстремальная жара и сухость: осадков почти нет'
    );
    next.precipitation = EXTREME_HEAT_PRECIPITATION_MAX;
  }

  // Toxic atmosphere / volcanic veil always cuts solar efficiency, even when
  // the raw solar output is very high.
  const computedSolar = computeSolarEfficiencyRaw(
    next.solarOutput,
    next.atmosphere,
    next.planetClass,
    next.bhl
  );
  if (computedSolar.capped) {
    record(
      'solarEfficiency',
      computedSolar.raw,
      computedSolar.value,
      'Токсичная атмосфера или вулканическая завеса режет выработку солнечных панелей'
    );
  }
  next.solarEfficiency = computedSolar.value;

  return { planet: next, clampedFields };
}

// ---------------------------------------------------------------------------
// Public resolver
// ---------------------------------------------------------------------------

export interface ResolvedPlanetConfig {
  planet: ResolvedPlanet;
  clampedFields: PlanetReport['clampedFields'];
}

/**
 * Resolves a PlanetConfig into the full deterministic planetary passport.
 *
 * Explicit overrides are respected (then range-clamped with an audit record);
 * unspecified fields are derived from the class preset + seed.
 */
export function resolvePlanetConfig(config: PlanetConfig): ResolvedPlanetConfig {
  const planetClass: PlanetClass =
    config.planetClass && PLANET_CLASS_PRESETS[config.planetClass]
      ? config.planetClass
      : 'terran';
  const preset = PLANET_CLASS_PRESETS[planetClass];
  const { clampedFields, record } = makeClampedFieldsRecorder();

  // Planet age
  let planetAge: PlanetAge;
  if (config.planetAge !== undefined) {
    planetAge = config.planetAge;
  } else {
    planetAge = pickWeighted(
      passportFieldRng(config.seed, 'planetAge'),
      preset.planetAgeWeights
    );
  }

  // Gravity (key axis)
  let gravity: number;
  const gravityRng = passportFieldRng(config.seed, 'gravity');
  if (config.gravity !== undefined && Number.isFinite(config.gravity)) {
    const raw = config.gravity;
    gravity = round(clamp(raw, MIN_GRAVITY, MAX_GRAVITY), 2);
    record(
      'gravity',
      raw,
      gravity,
      `Гравитация вне диапазона ${MIN_GRAVITY}..${MAX_GRAVITY} g`
    );
  } else {
    gravity = round(sampleRange(gravityRng, preset.gravity), 2);
  }

  // Solar output (key axis)
  let solarOutput: number;
  const solarRng = passportFieldRng(config.seed, 'solarOutput');
  if (config.solarOutput !== undefined && Number.isFinite(config.solarOutput)) {
    const raw = config.solarOutput;
    solarOutput = round(clamp(raw, MIN_SOLAR_OUTPUT, MAX_SOLAR_OUTPUT), 3);
    record(
      'solarOutput',
      raw,
      solarOutput,
      `Излучение солнца вне диапазона ${MIN_SOLAR_OUTPUT}..${MAX_SOLAR_OUTPUT}`
    );
  } else {
    solarOutput = round(sampleRange(solarRng, preset.solarOutput), 3);
  }

  // Axial tilt (key axis)
  let axialTilt: number;
  const tiltRng = passportFieldRng(config.seed, 'axialTilt');
  if (config.axialTilt !== undefined && Number.isFinite(config.axialTilt)) {
    const raw = config.axialTilt;
    axialTilt = round(clamp(raw, 0, MAX_AXIAL_TILT), 1);
    record('axialTilt', raw, axialTilt, `Наклон оси вне диапазона 0..${MAX_AXIAL_TILT}°`);
  } else {
    axialTilt = round(sampleRange(tiltRng, preset.axialTilt), 1);
  }

  // Atmosphere: preset weighted random unless explicitly overridden.
  const atmosphereExplicit = config.atmosphere !== undefined;
  let atmosphere: Atmosphere;
  if (atmosphereExplicit && config.atmosphere) {
    atmosphere = config.atmosphere;
  } else {
    atmosphere = pickWeighted(
      passportFieldRng(config.seed, 'atmosphere'),
      preset.atmosphereWeights
    );
  }
  if (
    gravity < LOW_GRAVITY_BREATHABLE_LIMIT &&
    atmosphere === 'breathable' &&
    !atmosphereExplicit
  ) {
    record(
      'atmosphere',
      'breathable',
      'thin',
      'Низкая гравитация не удерживает плотную дыхательную атмосферу'
    );
    atmosphere = 'thin';
  }

  // Radiation / biological hazard levels.
  const rhlRng = passportFieldRng(config.seed, 'rhl');
  let rhl: number;
  if (config.rhl !== undefined && Number.isFinite(config.rhl)) {
    const raw = config.rhl;
    rhl = round(clamp(raw, 0, 1), 3);
    record('rhl', raw, rhl, 'Уровень радиации вне диапазона 0..1');
  } else {
    rhl = round(sampleRange(rhlRng, preset.rhl), 3);
  }

  const bhlRng = passportFieldRng(config.seed, 'bhl');
  let bhl: number;
  if (config.bhl !== undefined && Number.isFinite(config.bhl)) {
    const raw = config.bhl;
    bhl = round(clamp(raw, 0, 1), 3);
    record('bhl', raw, bhl, 'Уровень биологической/химической опасности вне диапазона 0..1');
  } else {
    bhl = round(sampleRange(bhlRng, preset.bhl), 3);
  }

  // Water quality.
  let waterQuality: WaterQuality;
  if (config.waterQuality !== undefined) {
    waterQuality = config.waterQuality;
  } else {
    waterQuality = pickWeighted(
      passportFieldRng(config.seed, 'waterQuality'),
      preset.waterQualityWeights
    );
  }
  if (atmosphere === 'none' && waterQuality !== 'fresh') {
    record('waterQuality', waterQuality, 'fresh', 'В вакууме нет открытой воды');
    waterQuality = 'fresh';
  }

  // Moisture / precipitation (explicit overrides, then legacy climate slider,
  // otherwise class preset + seed).
  const moistureRng = passportFieldRng(config.seed, 'moisture');
  let moisture: number;
  if (config.moisture !== undefined && Number.isFinite(config.moisture)) {
    const raw = config.moisture;
    moisture = round(clamp(raw, 0, 1), 3);
    record('moisture', raw, moisture, 'Влажность вне диапазона 0..1');
  } else {
    moisture = round(sampleRange(moistureRng, preset.moisture), 3);
  }

  const precipitationRng = passportFieldRng(config.seed, 'precipitation');
  let precipitation: number;
  if (config.precipitation !== undefined && Number.isFinite(config.precipitation)) {
    const raw = config.precipitation;
    precipitation = round(clamp(raw, 0, 1), 3);
    record('precipitation', raw, precipitation, 'Осадки вне диапазона 0..1');
  } else {
    precipitation = round(sampleRange(precipitationRng, preset.precipitation), 3);
  }

  // Legacy climate override slider: only 0 (dry) and 2 (wet) push the preset
  // moisture/precipitation bands; 1 is the neutral default.
  if (config.climate === 0) {
    if (config.moisture === undefined) moisture = Math.min(moisture, 0.3);
    if (config.precipitation === undefined) precipitation = Math.min(precipitation, 0.3);
  } else if (config.climate === 2) {
    if (config.moisture === undefined) moisture = Math.max(moisture, 0.7);
    if (config.precipitation === undefined) precipitation = Math.max(precipitation, 0.7);
  }
  moisture = round(clamp(moisture, 0, 1), 3);
  precipitation = round(clamp(precipitation, 0, 1), 3);

  if (atmosphere === 'none' && precipitation !== 0) {
    record('precipitation', precipitation, 0, 'В вакууме нет осадков');
    precipitation = 0;
  }

  // Base temperature.
  const baseTemperatureC = computeBaseTemperatureC(
    preset,
    solarOutput,
    atmosphere,
    passportFieldRng(config.seed, 'baseTemperature')
  );

  // Seasons and seasonal temperatures.
  let seasons: number;
  if (config.seasons !== undefined && Number.isFinite(config.seasons)) {
    const raw = config.seasons;
    seasons = Math.round(clamp(raw, 1, 4));
    record('seasons', raw, seasons, 'Число сезонов вне диапазона 1..4');
  } else {
    seasons = computeSeasonCountFromTilt(axialTilt);
  }
  // A changed season count must never exceed the available season slots.
  seasons = Math.max(1, Math.min(4, seasons));

  const seasonTemperatures = computeSeasonTemperatures(
    baseTemperatureC,
    axialTilt,
    seasons,
    preset.seasonalityScale,
    atmosphere
  );

  const liquidKind: LiquidKind = preset.liquidKind;

  // Hazard exposure: class predisposition + rhl/bhl pressure.
  const exposureSample = sampleRange(
    passportFieldRng(config.seed, 'hazardExposure'),
    preset.hazardBias.exposure
  );
  const hazardExposure = round(
    clamp(exposureSample + Math.max(0, rhl - 0.5) * 0.15 + Math.max(0, bhl - 0.5) * 0.2, 1, 2.5),
    3
  );

  const solarComputed = computeSolarEfficiencyRaw(
    solarOutput,
    atmosphere,
    planetClass,
    bhl
  );
  if (solarComputed.capped) {
    record(
      'solarEfficiency',
      solarComputed.raw,
      solarComputed.value,
      'Токсичная атмосфера или вулканическая завеса режет выработку солнечных панелей'
    );
  }

  const preliminary: ResolvedPlanet = {
    planetClass,
    planetAge,
    gravity,
    solarOutput,
    axialTilt,
    atmosphere,
    rhl,
    bhl,
    hazardExposure,
    seasons,
    moisture,
    precipitation,
    waterQuality,
    baseTemperatureC,
    seasonTemperatures,
    liquidKind,
    solarEfficiency: solarComputed.value,
  };

  const conflictResult = resolvePhysicsConflicts(preliminary, {
    atmosphereExplicit,
  });

  // Physics conflict pass recalculates solar efficiency from the final
  // atmosphere and may clamp vacuum/heat fields; merge any new records that
  // were not already captured above.
  for (const entry of conflictResult.clampedFields) {
    const duplicate = clampedFields.some(
      (existing) =>
        existing.field === entry.field &&
        existing.from === entry.from &&
        existing.to === entry.to
    );
    if (!duplicate) clampedFields.push(entry);
  }

  // If the conflict pass changed solar efficiency (e.g. breathable -> thin),
  // keep the final value without double-recording the atmospheric cap reason.
  const finalPlanet = conflictResult.planet;

  return { planet: finalPlanet, clampedFields };
}
