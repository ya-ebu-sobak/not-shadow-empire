import { createRng } from '../hexMath';
import type {
  CoverType,
  HexTile,
  LiquidKind,
  PlanetClass,
  PlanetVisualTheme,
  ResolvedPlanet,
  TerrainType,
} from '../types';

/**
 * Deterministic procedural visual identity for a planet.
 *
 * The theme is a pure function of (planet passport, world seed, optional
 * aggregated deposit composition). It is computed once during world generation
 * and persisted in GameState.planetVisualTheme; renderers must only read the
 * stored theme and never re-resolve it from partial inputs.
 *
 * Baseline guarantee: the `terran` `moderate` archetype preset reproduces the
 * historical terrainRenderer / forest / river palette exactly. Seed chemistry
 * and climate still shift the resolved theme for each individual world, so two
 * terran seeds may look clearly different while staying in the same family.
 */

export type PlanetDepositSummary = Partial<
  Record<'iron' | 'coal' | 'oil' | 'rare' | 'uranium', number>
>;

export interface PlanetVisualPalette {
  terrainColors: Record<TerrainType, string>;
  coverColors: Record<'arid' | 'ice' | 'swamp', string>;
  waterShallow: string;
  waterDeep: string;
  waterShore: string;
  beach: string;
  snow: string;
  ice: string;
  rock: string;
  forest: PlanetVisualTheme['forest'];
  river: PlanetVisualTheme['river'];
  ruinsTint: string;
  lavaGlow: boolean;
  forestGround: string;
  forestUnderstory: string;
}

export interface PlanetVisualArchetypePreset extends PlanetVisualPalette {
  id: string;
  label: string;
}

export const TERRAN_MODERATE_PALETTE: PlanetVisualPalette = {
  terrainColors: {
    0: '#354F64',
    1: '#778B56',
    2: '#848F5B',
    3: '#6F6252',
    4: '#706764',
  },
  coverColors: {
    arid: '#CEAE74',
    ice: '#BCCCD2',
    swamp: '#4C5A45',
  },
  waterShallow: '#5C8A8A',
  waterDeep: '#2D4456',
  waterShore: '#A8C4BE',
  beach: '#CEBC8C',
  snow: '#E8ECEE',
  ice: '#BCCCD2',
  rock: '#89847E',
  forest: {
    coniferHue: 98,
    coniferSat: 24,
    coniferLight: 22,
    deciduousHue: 68,
    deciduousSat: 28,
    deciduousLight: 31,
  },
  river: {
    main: '#446476',
    shallow: '#3E5C6C',
    ice: '#5C7A8A',
  },
  ruinsTint: '#6E6C66',
  lavaGlow: false,
  forestGround: '#445639',
  forestUnderstory: '#46562F',
};

function palette(
  base: PlanetVisualPalette,
  overrides: Partial<PlanetVisualPalette>
): PlanetVisualPalette {
  return {
    ...base,
    ...overrides,
    terrainColors: { ...base.terrainColors, ...(overrides.terrainColors ?? {}) },
    coverColors: { ...base.coverColors, ...(overrides.coverColors ?? {}) },
    forest: { ...base.forest, ...(overrides.forest ?? {}) },
    river: { ...base.river, ...(overrides.river ?? {}) },
  };
}

function clonePalette(src: PlanetVisualPalette): PlanetVisualPalette {
  return palette(src, {});
}

// ---------------------------------------------------------------------------
// Color math (plain RGB/HSL strings only; worker-safe, no DOM/CSS)
// ---------------------------------------------------------------------------

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Hsl {
  h: number;
  s: number;
  l: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function wrapHue(h: number): number {
  return ((h % 360) + 360) % 360;
}

export function parseHexColor(hex: string): Rgb {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#808080';
  return {
    r: parseInt(clean.slice(1, 3), 16),
    g: parseInt(clean.slice(3, 5), 16),
    b: parseInt(clean.slice(5, 7), 16),
  };
}

function byteHex(value: number): string {
  return clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0');
}

export function rgbToHex(rgb: Rgb): string {
  return `#${byteHex(rgb.r)}${byteHex(rgb.g)}${byteHex(rgb.b)}`.toUpperCase();
}

export function rgbToHsl(rgb: Rgb): Hsl {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l: l * 100 };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return { h, s: s * 100, l: l * 100 };
}

export function hslToRgb(hsl: Hsl): Rgb {
  const h = wrapHue(hsl.h) / 360;
  const s = clamp(hsl.s, 0, 100) / 100;
  const l = clamp(hsl.l, 0, 100) / 100;
  if (s === 0) {
    const v = l * 255;
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hueToRgb = (t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return {
    r: hueToRgb(h + 1 / 3) * 255,
    g: hueToRgb(h) * 255,
    b: hueToRgb(h - 1 / 3) * 255,
  };
}

export function adjustColor(
  hex: string,
  delta: { hue?: number; sat?: number; light?: number }
): string {
  const hsl = rgbToHsl(parseHexColor(hex));
  return rgbToHex(
    hslToRgb({
      h: wrapHue(hsl.h + (delta.hue ?? 0)),
      s: clamp(hsl.s + (delta.sat ?? 0), 0, 100),
      l: clamp(hsl.l + (delta.light ?? 0), 0, 100),
    })
  );
}

export function mixColors(a: string, b: string, t: number): string {
  const ca = parseHexColor(a);
  const cb = parseHexColor(b);
  const w = clamp(t, 0, 1);
  return rgbToHex({
    r: ca.r + (cb.r - ca.r) * w,
    g: ca.g + (cb.g - ca.g) * w,
    b: ca.b + (cb.b - ca.b) * w,
  });
}

function shiftHueToward(hex: string, targetHue: number, amount: number): string {
  const hsl = rgbToHsl(parseHexColor(hex));
  let diff = wrapHue(targetHue) - hsl.h;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return rgbToHex(hslToRgb({ ...hsl, h: wrapHue(hsl.h + diff * amount) }));
}

// ---------------------------------------------------------------------------
// Archetype presets
// ---------------------------------------------------------------------------

function makeTerranArchetypes(): PlanetVisualArchetypePreset[] {
  const moderate = clonePalette(TERRAN_MODERATE_PALETTE);
  const steppe = palette(moderate, {
    terrainColors: {
      0: '#3A5868',
      1: '#918F5F',
      2: '#988B62',
      3: '#806A52',
      4: '#7C7668',
    },
    coverColors: { arid: '#C9B078', ice: '#C2D0D2', swamp: '#5A6147' },
    waterShallow: '#6B9794',
    waterDeep: '#35556A',
    waterShore: '#B4CCC4',
    beach: '#D4C294',
    forest: {
      coniferHue: 104,
      coniferSat: 22,
      coniferLight: 23,
      deciduousHue: 62,
      deciduousSat: 30,
      deciduousLight: 34,
    },
    river: { main: '#4C6A74', shallow: '#46606A', ice: '#64808A' },
    forestGround: '#55583A',
    forestUnderstory: '#565B36',
  });
  const redsoil = palette(moderate, {
    terrainColors: {
      0: '#3B4C5A',
      1: '#8C6C57',
      2: '#93725A',
      3: '#795241',
      4: '#786A62',
    },
    coverColors: { arid: '#D0A173', ice: '#C2CED4', swamp: '#575442' },
    waterShallow: '#6B8E92',
    waterDeep: '#314B5C',
    waterShore: '#B5C8C2',
    beach: '#D2A87E',
    forest: {
      coniferHue: 112,
      coniferSat: 24,
      coniferLight: 21,
      deciduousHue: 42,
      deciduousSat: 32,
      deciduousLight: 33,
    },
    river: { main: '#56707A', shallow: '#4A626C', ice: '#65808C' },
    forestGround: '#57473A',
    forestUnderstory: '#554536',
    ruinsTint: '#776B62',
  });
  const marsh = palette(moderate, {
    terrainColors: {
      0: '#2F4A55',
      1: '#5E7354',
      2: '#65775A',
      3: '#5A5947',
      4: '#5E645E',
    },
    coverColors: { arid: '#B0A878', ice: '#B9C9CE', swamp: '#3F5040' },
    waterShallow: '#4E7C78',
    waterDeep: '#243F4C',
    waterShore: '#9CBAB0',
    beach: '#B9AE84',
    forest: {
      coniferHue: 118,
      coniferSat: 27,
      coniferLight: 19,
      deciduousHue: 92,
      deciduousSat: 32,
      deciduousLight: 27,
    },
    river: { main: '#3C5B66', shallow: '#37535F', ice: '#55727F' },
    forestGround: '#394B35',
    forestUnderstory: '#3C4D31',
    ruinsTint: '#62665E',
  });
  const boreal = palette(moderate, {
    terrainColors: {
      0: '#334C5B',
      1: '#6A7D5F',
      2: '#748269',
      3: '#656158',
      4: '#6B6D6E',
    },
    coverColors: { arid: '#B8A984', ice: '#C8D9E0', swamp: '#46564A' },
    waterShallow: '#5F8B92',
    waterDeep: '#2B4557',
    waterShore: '#B5D0D2',
    beach: '#C9BC9A',
    snow: '#EEF3F6',
    ice: '#C2D4DC',
    rock: '#858588',
    forest: {
      coniferHue: 146,
      coniferSat: 26,
      coniferLight: 20,
      deciduousHue: 42,
      deciduousSat: 34,
      deciduousLight: 33,
    },
    river: { main: '#466678', shallow: '#405E6E', ice: '#6A8898' },
    forestGround: '#3F5144',
    forestUnderstory: '#405140',
  });
  return [
    { id: 'moderate', label: 'Умеренный', ...moderate },
    { id: 'steppe', label: 'Степной', ...steppe },
    { id: 'redsoil', label: 'Краснозёмный', ...redsoil },
    { id: 'marsh', label: 'Болотный', ...marsh },
    { id: 'boreal', label: 'Бореальный', ...boreal },
  ];
}

function makeDesertArchetypes(): PlanetVisualArchetypePreset[] {
  const dune = palette(clonePalette(TERRAN_MODERATE_PALETTE), {
    terrainColors: {
      0: '#3F5D6B',
      1: '#C2A66C',
      2: '#B69663',
      3: '#916F4F',
      4: '#927E6C',
    },
    coverColors: { arid: '#D9BE86', ice: '#C6D0D4', swamp: '#6E6C50' },
    waterShallow: '#6C9C98',
    waterDeep: '#355C6E',
    waterShore: '#B4CCC3',
    beach: '#DCC690',
    snow: '#ECEFF0',
    ice: '#C0CCD0',
    rock: '#9A8874',
    forest: {
      coniferHue: 84,
      coniferSat: 20,
      coniferLight: 24,
      deciduousHue: 56,
      deciduousSat: 28,
      deciduousLight: 33,
    },
    river: { main: '#4C6A72', shallow: '#46616A', ice: '#647E88' },
    ruinsTint: '#84786A',
    forestGround: '#6A6645',
    forestUnderstory: '#6E6748',
  });
  const ochre = palette(dune, {
    terrainColors: {
      0: '#3B5663',
      1: '#B98D5F',
      2: '#AC7F57',
      3: '#805843',
      4: '#89705F',
    },
    coverColors: { arid: '#D5AB7B', ice: '#C3CDD0', swamp: '#6A5E46' },
    waterShallow: '#66928F',
    waterDeep: '#315367',
    beach: '#D9B488',
    rock: '#917664',
    ruinsTint: '#847063',
  });
  const basaltSands = palette(dune, {
    terrainColors: {
      0: '#344B55',
      1: '#8B8068',
      2: '#7E735F',
      3: '#5E5248',
      4: '#5A5552',
    },
    coverColors: { arid: '#B6A47F', ice: '#BCC6CA', swamp: '#4C4D44' },
    waterShallow: '#5D8288',
    waterDeep: '#2B4453',
    beach: '#B7A582',
    rock: '#6A645E',
    ruinsTint: '#69645F',
  });
  return [
    { id: 'dune', label: 'Дюны', ...dune },
    { id: 'ochre', label: 'Охра', ...ochre },
    { id: 'basalt_sands', label: 'Базальтовые пески', ...basaltSands },
  ];
}

function makeVolcanicArchetypes(): PlanetVisualArchetypePreset[] {
  const base = clonePalette(TERRAN_MODERATE_PALETTE);
  const basalt = palette(base, {
    terrainColors: {
      0: '#5A2418',
      1: '#4E4945',
      2: '#5A514B',
      3: '#3D3532',
      4: '#3B3839',
    },
    coverColors: { arid: '#8B715F', ice: '#A7A9AB', swamp: '#3F3B37' },
    waterShallow: '#F08A3C',
    waterDeep: '#7A2014',
    waterShore: '#FFD08A',
    beach: '#5B4A3E',
    snow: '#C8CACC',
    ice: '#9DA1A4',
    rock: '#494542',
    forest: {
      coniferHue: 92,
      coniferSat: 16,
      coniferLight: 18,
      deciduousHue: 30,
      deciduousSat: 20,
      deciduousLight: 25,
    },
    river: { main: '#F26A24', shallow: '#FFB25A', ice: '#6A3C30' },
    ruinsTint: '#5F5A55',
    lavaGlow: true,
    forestGround: '#3F3B32',
    forestUnderstory: '#423B31',
  });
  const ash = palette(basalt, {
    terrainColors: {
      0: '#4A2018',
      1: '#6A6661',
      2: '#726D66',
      3: '#4F4945',
      4: '#565453',
    },
    coverColors: { arid: '#9C8D7C', ice: '#B7B9BA', swamp: '#514E49' },
    waterShallow: '#E5A255',
    waterDeep: '#6E2A1D',
    beach: '#74695E',
    rock: '#64615D',
    ruinsTint: '#6A6762',
    forestGround: '#504D45',
  });
  const caldera = palette(basalt, {
    terrainColors: {
      0: '#6A1F12',
      1: '#463B37',
      2: '#52423C',
      3: '#332824',
      4: '#352D2E',
    },
    coverColors: { arid: '#826052', ice: '#A2A4A6', swamp: '#38302D' },
    waterShallow: '#FF8A34',
    waterDeep: '#8F1D0F',
    waterShore: '#FFD9A0',
    rock: '#3D3431',
    river: { main: '#FF5E1E', shallow: '#FFC067', ice: '#63382E' },
    forestGround: '#342B27',
  });
  return [
    { id: 'basalt', label: 'Базальт', ...basalt },
    { id: 'ash', label: 'Пепел', ...ash },
    { id: 'caldera', label: 'Кальдера', ...caldera },
  ];
}

function makeOceanicArchetypes(): PlanetVisualArchetypePreset[] {
  const deep = palette(clonePalette(TERRAN_MODERATE_PALETTE), {
    terrainColors: {
      0: '#2F5E72',
      1: '#5F8168',
      2: '#67846F',
      3: '#5B635B',
      4: '#647073',
    },
    coverColors: { arid: '#B8AB7C', ice: '#C0D2D8', swamp: '#3E5A4C' },
    waterShallow: '#4EA6B5',
    waterDeep: '#1E4C6B',
    waterShore: '#A7D8D8',
    beach: '#C8C39A',
    rock: '#7B8485',
    forest: {
      coniferHue: 136,
      coniferSat: 30,
      coniferLight: 21,
      deciduousHue: 106,
      deciduousSat: 34,
      deciduousLight: 31,
    },
    river: { main: '#356A7E', shallow: '#2F5E72', ice: '#5F8A9A' },
    forestGround: '#375348',
    forestUnderstory: '#3A5747',
  });
  const turquoise = palette(deep, {
    terrainColors: {
      0: '#2E7180',
      1: '#638A72',
      2: '#6B8E79',
      3: '#596A63',
      4: '#64777A',
    },
    waterShallow: '#57C3C2',
    waterDeep: '#24708E',
    waterShore: '#B7E8E2',
    beach: '#D3CFAB',
    rock: '#7F8E8E',
    river: { main: '#3B8190', shallow: '#337482', ice: '#70A0AA' },
  });
  const storm = palette(deep, {
    terrainColors: {
      0: '#2B4555',
      1: '#566B61',
      2: '#5D6E68',
      3: '#4E5653',
      4: '#586063',
    },
    coverColors: { arid: '#A6A080', ice: '#B6C5CA', swamp: '#3B4D45' },
    waterShallow: '#56818C',
    waterDeep: '#223B52',
    waterShore: '#9BB3BA',
    beach: '#B4AE94',
    rock: '#747B7D',
    river: { main: '#3D5C6C', shallow: '#375362', ice: '#688594' },
  });
  return [
    { id: 'deep', label: 'Глубокий океан', ...deep },
    { id: 'turquoise', label: 'Бирюза', ...turquoise },
    { id: 'storm', label: 'Штормовой', ...storm },
  ];
}

function makeIceArchetypes(): PlanetVisualArchetypePreset[] {
  const glacier = palette(clonePalette(TERRAN_MODERATE_PALETTE), {
    terrainColors: {
      0: '#5B7E93',
      1: '#C3D1D6',
      2: '#B2C2C8',
      3: '#8799A1',
      4: '#96A8B0',
    },
    coverColors: { arid: '#B8B5A9', ice: '#D8E7EC', swamp: '#7C9195' },
    waterShallow: '#9FC6D7',
    waterDeep: '#3E6E8C',
    waterShore: '#E3F1F5',
    beach: '#D5D5CD',
    snow: '#F0F6F9',
    ice: '#D2E3EA',
    rock: '#8D9AA1',
    forest: {
      coniferHue: 158,
      coniferSat: 22,
      coniferLight: 28,
      deciduousHue: 132,
      deciduousSat: 20,
      deciduousLight: 38,
    },
    river: { main: '#5D8A9E', shallow: '#7CA3B4', ice: '#A8C9D6' },
    ruinsTint: '#89969C',
    forestGround: '#7F9595',
    forestUnderstory: '#829797',
  });
  const tundra = palette(glacier, {
    terrainColors: {
      0: '#5A7883',
      1: '#9DA192',
      2: '#909486',
      3: '#747973',
      4: '#7F8482',
    },
    coverColors: { arid: '#B1AA96', ice: '#C9DADF', swamp: '#6F7D72' },
    waterShallow: '#8BB0B8',
    waterDeep: '#3C6270',
    waterShore: '#D4E5E6',
    beach: '#C2BEAE',
    snow: '#E8EFF0',
    ice: '#C2D5DA',
    rock: '#848A87',
    forest: {
      coniferHue: 148,
      coniferSat: 20,
      coniferLight: 24,
      deciduousHue: 58,
      deciduousSat: 24,
      deciduousLight: 34,
    },
    forestGround: '#6B7468',
    forestUnderstory: '#6E7769',
  });
  const frost = palette(glacier, {
    terrainColors: {
      0: '#50728F',
      1: '#AFBFCE',
      2: '#9FB0C0',
      3: '#79899B',
      4: '#8898AA',
    },
    coverColors: { arid: '#AEAFB1', ice: '#D5E6F1', swamp: '#748A9A' },
    waterShallow: '#8FBBDB',
    waterDeep: '#345F88',
    waterShore: '#DCEBF7',
    beach: '#C9CDD4',
    snow: '#F2F7FC',
    ice: '#D3E2EF',
    rock: '#8794A7',
    ruinsTint: '#8792A1',
  });
  return [
    { id: 'glacier', label: 'Ледник', ...glacier },
    { id: 'tundra', label: 'Тундра', ...tundra },
    { id: 'frost', label: 'Мороз', ...frost },
  ];
}

function makeBarrenArchetypes(): PlanetVisualArchetypePreset[] {
  const regolith = palette(clonePalette(TERRAN_MODERATE_PALETTE), {
    terrainColors: {
      0: '#455A68',
      1: '#8A8882',
      2: '#7E7B75',
      3: '#6E6A66',
      4: '#777573',
    },
    coverColors: { arid: '#A7A28F', ice: '#BCC4C8', swamp: '#66655C' },
    waterShallow: '#6E8C93',
    waterDeep: '#3A5564',
    waterShore: '#AABAC0',
    beach: '#B7B2A0',
    snow: '#E2E6E8',
    ice: '#B8C2C6',
    rock: '#77736F',
    forest: {
      coniferHue: 110,
      coniferSat: 12,
      coniferLight: 22,
      deciduousHue: 80,
      deciduousSat: 14,
      deciduousLight: 30,
    },
    river: { main: '#4B626B', shallow: '#445A63', ice: '#647B84' },
    ruinsTint: '#76736E',
    forestGround: '#5E5E55',
    forestUnderstory: '#626258',
  });
  const pale = palette(regolith, {
    terrainColors: {
      0: '#4A5D68',
      1: '#A4A093',
      2: '#989486',
      3: '#858077',
      4: '#8D8A83',
    },
    coverColors: { arid: '#BDB6A2', ice: '#C5CDD0', swamp: '#7D7B6F' },
    waterShallow: '#7A9499',
    waterDeep: '#435B68',
    beach: '#C6C0AC',
    rock: '#918D84',
  });
  const iron = palette(regolith, {
    terrainColors: {
      0: '#43545E',
      1: '#86756B',
      2: '#7B6B61',
      3: '#65554D',
      4: '#70645E',
    },
    coverColors: { arid: '#A68D7B', ice: '#BAC1C4', swamp: '#665A53' },
    waterShallow: '#6B858C',
    waterDeep: '#394F5C',
    beach: '#AE9B88',
    rock: '#766860',
    ruinsTint: '#776B63',
  });
  return [
    { id: 'regolith', label: 'Реголит', ...regolith },
    { id: 'pale', label: 'Бледная пыль', ...pale },
    { id: 'iron', label: 'Железистая пыль', ...iron },
  ];
}

function makeJungleArchetypes(): PlanetVisualArchetypePreset[] {
  const verdant = palette(clonePalette(TERRAN_MODERATE_PALETTE), {
    terrainColors: {
      0: '#31565E',
      1: '#4E7A4B',
      2: '#577F53',
      3: '#5B6248',
      4: '#5E6D5D',
    },
    coverColors: { arid: '#A9A36B', ice: '#B8C8C8', swamp: '#35513F' },
    waterShallow: '#4F9488',
    waterDeep: '#234A52',
    waterShore: '#A4CFC1',
    beach: '#BDB686',
    rock: '#747C6C',
    forest: {
      coniferHue: 142,
      coniferSat: 34,
      coniferLight: 19,
      deciduousHue: 112,
      deciduousSat: 38,
      deciduousLight: 27,
    },
    river: { main: '#39656C', shallow: '#335C63', ice: '#588188' },
    forestGround: '#375239',
    forestUnderstory: '#3A5535',
  });
  const emerald = palette(verdant, {
    terrainColors: {
      0: '#2F5B62',
      1: '#4F8755',
      2: '#588B5C',
      3: '#5D6A4C',
      4: '#617460',
    },
    coverColors: { arid: '#ABB072', ice: '#BDCDCB', swamp: '#375943' },
    waterShallow: '#50A393',
    waterDeep: '#1F535B',
    waterShore: '#ADE0CE',
    beach: '#C4C08C',
    rock: '#788571',
    forest: {
      coniferHue: 148,
      coniferSat: 36,
      coniferLight: 20,
      deciduousHue: 124,
      deciduousSat: 40,
      deciduousLight: 29,
    },
    river: { main: '#3A6E72', shallow: '#346468', ice: '#5C8A8E' },
  });
  const moss = palette(verdant, {
    terrainColors: {
      0: '#324E56',
      1: '#566B4F',
      2: '#5D7155',
      3: '#5B5B49',
      4: '#5E655B',
    },
    coverColors: { arid: '#9C9A70', ice: '#AFBFBF', swamp: '#394C3E' },
    waterShallow: '#58867F',
    waterDeep: '#28464E',
    waterShore: '#A6C5B9',
    beach: '#AFA886',
    rock: '#747A70',
    forest: {
      coniferHue: 132,
      coniferSat: 28,
      coniferLight: 18,
      deciduousHue: 96,
      deciduousSat: 31,
      deciduousLight: 25,
    },
    river: { main: '#416369', shallow: '#3A585E', ice: '#5F7C82' },
    forestGround: '#3A4B39',
    forestUnderstory: '#3D4E38',
  });
  return [
    { id: 'verdant', label: 'Зелёные заросли', ...verdant },
    { id: 'emerald', label: 'Изумрудные', ...emerald },
    { id: 'moss', label: 'Мшистые', ...moss },
  ];
}

function makeToxicArchetypes(): PlanetVisualArchetypePreset[] {
  const sulfur = palette(clonePalette(TERRAN_MODERATE_PALETTE), {
    terrainColors: {
      0: '#5B5A24',
      1: '#8A8A4A',
      2: '#918D52',
      3: '#756747',
      4: '#776F66',
    },
    coverColors: { arid: '#B7AE67', ice: '#BCC6B8', swamp: '#555C3E' },
    waterShallow: '#A6C45A',
    waterDeep: '#4E5A22',
    waterShore: '#D4E48E',
    beach: '#B0AA72',
    snow: '#E3E7DC',
    ice: '#BCC6B4',
    rock: '#807A6C',
    forest: {
      coniferHue: 86,
      coniferSat: 32,
      coniferLight: 22,
      deciduousHue: 72,
      deciduousSat: 36,
      deciduousLight: 30,
    },
    river: { main: '#7E8E3E', shallow: '#6E7C36', ice: '#A4B078' },
    ruinsTint: '#777463',
    forestGround: '#585A38',
    forestUnderstory: '#5B5D38',
  });
  const violet = palette(sulfur, {
    terrainColors: {
      0: '#4B3F5C',
      1: '#796E86',
      2: '#837891',
      3: '#665A70',
      4: '#6E6578',
    },
    coverColors: { arid: '#A693A6', ice: '#C4C4D0', swamp: '#4B4058' },
    waterShallow: '#A76BC3',
    waterDeep: '#4A2A64',
    waterShore: '#D8B4EA',
    beach: '#A291A6',
    rock: '#756D7E',
    forest: {
      coniferHue: 282,
      coniferSat: 26,
      coniferLight: 23,
      deciduousHue: 318,
      deciduousSat: 30,
      deciduousLight: 31,
    },
    river: { main: '#7D5794', shallow: '#6C4B80', ice: '#A28CB4' },
    ruinsTint: '#766A7E',
    forestGround: '#51465B',
    forestUnderstory: '#54485D',
  });
  const acid = palette(sulfur, {
    terrainColors: {
      0: '#465326',
      1: '#748245',
      2: '#7C874D',
      3: '#635E45',
      4: '#6C6B60',
    },
    coverColors: { arid: '#B3AE62', ice: '#C0CDB2', swamp: '#4B573A' },
    waterShallow: '#C2D44C',
    waterDeep: '#56651C',
    waterShore: '#E8F29A',
    beach: '#ABA96E',
    forest: {
      coniferHue: 78,
      coniferSat: 34,
      coniferLight: 23,
      deciduousHue: 58,
      deciduousSat: 38,
      deciduousLight: 32,
    },
    river: { main: '#8B9B34', shallow: '#7A8830', ice: '#B1BC70' },
    forestGround: '#545B34',
    forestUnderstory: '#575E35',
  });
  return [
    { id: 'sulfur', label: 'Серная', ...sulfur },
    { id: 'violet', label: 'Фиолетовая', ...violet },
    { id: 'acid', label: 'Кислотная', ...acid },
  ];
}

export const PLANET_VISUAL_ARCHETYPES: Record<
  PlanetClass,
  readonly PlanetVisualArchetypePreset[]
> = {
  terran: makeTerranArchetypes(),
  desert: makeDesertArchetypes(),
  volcanic: makeVolcanicArchetypes(),
  oceanic: makeOceanicArchetypes(),
  ice: makeIceArchetypes(),
  barren: makeBarrenArchetypes(),
  jungle: makeJungleArchetypes(),
  toxic: makeToxicArchetypes(),
};

// ---------------------------------------------------------------------------
// Deterministic seed streams and archetype selection
// ---------------------------------------------------------------------------

function mixSeed(seed: number, salt: number): number {
  let h = (seed ^ salt) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function selectArchetype(
  planet: ResolvedPlanet,
  seed: number
): PlanetVisualArchetypePreset {
  const list = PLANET_VISUAL_ARCHETYPES[planet.planetClass] ?? PLANET_VISUAL_ARCHETYPES.terran;
  const rng = createRng(mixSeed(seed, 0x7f4a7c15));
  if (list.length === 1) return list[0];

  const roll = rng();
  if (planet.planetClass === 'terran') {
    const ids = list.map((a) => a.id);
    const of = (id: string): number => Math.max(0, ids.indexOf(id));
    const moist = planet.moisture;
    const cold = planet.baseTemperatureC;
    const dry = Math.min(planet.moisture, planet.precipitation);
    if (cold <= 2) return list[of('boreal')];
    if (moist >= 0.72) return list[of('marsh')];
    if (dry <= 0.24) return list[of(cold >= 22 ? 'redsoil' : 'steppe')];
    if (roll < 0.55) return list[of('moderate')];
    if (roll < 0.7) return list[of('steppe')];
    if (roll < 0.82) return list[of('redsoil')];
    if (roll < 0.92) return list[of('marsh')];
    return list[of('boreal')];
  }
  const index = Math.floor(roll * list.length) % list.length;
  return list[index] ?? list[0];
}

// ---------------------------------------------------------------------------
// Hidden surface chemistry + climate/class corrections
// ---------------------------------------------------------------------------

interface SoilChemistry {
  hue: number;
  sat: number;
  light: number;
  waterHue: number;
  waterSat: number;
  waterLight: number;
  waterMurk: number;
  floraHue: number;
  floraSat: number;
  floraLight: number;
}

function chooseSurfaceChemistry(
  planet: ResolvedPlanet,
  seed: number,
  deposits?: PlanetDepositSummary
): SoilChemistry {
  const rng = createRng(mixSeed(seed, 0x2f6e2b1d));
  const minerals = ['ferric', 'cupric', 'sulfurous', 'carbonaceous', 'saline', 'siliceous'];
  const mineral = minerals[Math.floor(rng() * minerals.length) % minerals.length];

  // Chemistry ranges deliberately wide enough to make same-class seeds visibly
  // different while staying inside the class family.
  const soilHue = (rng() * 2 - 1) * 14;
  const soilSat = (rng() * 2 - 1) * 10;
  const soilLight = (rng() * 2 - 1) * 7;
  const waterHue = (rng() * 2 - 1) * 34;
  const waterSat = (rng() * 2 - 1) * 16;
  const waterLight = (rng() * 2 - 1) * 9;
  const waterMurk = rng() * 0.32;
  const floraHue = (rng() * 2 - 1) * 28;
  const floraSat = (rng() * 2 - 1) * 14;
  const floraLight = (rng() * 2 - 1) * 7;

  let hue = soilHue;
  let sat = soilSat;
  let light = soilLight;
  let wHue = waterHue;
  let wSat = waterSat;
  let wLight = waterLight;

  switch (mineral) {
    case 'ferric':
      hue += 12;
      sat += 8;
      light -= 3;
      wHue -= 8;
      break;
    case 'cupric':
      hue -= 22;
      sat += 6;
      wHue += 18;
      wSat += 6;
      break;
    case 'sulfurous':
      hue += 24;
      sat += 5;
      light += 4;
      wHue += 12;
      break;
    case 'carbonaceous':
      hue -= 5;
      sat -= 8;
      light -= 12;
      wSat -= 4;
      break;
    case 'saline':
      hue -= 8;
      sat -= 12;
      light += 9;
      wLight += 4;
      break;
    case 'siliceous':
      hue += 6;
      sat -= 6;
      light += 5;
      break;
  }

  // Existing deposit composition gently biases the purely visual soil chemistry.
  if (deposits) {
    const iron = Math.max(0, deposits.iron ?? 0);
    const coal = Math.max(0, deposits.coal ?? 0);
    const oil = Math.max(0, deposits.oil ?? 0);
    const rare = Math.max(0, deposits.rare ?? 0);
    const uranium = Math.max(0, deposits.uranium ?? 0);
    const total = iron + coal + oil + rare + uranium;
    if (total > 0) {
      const k = Math.min(1, total / 12);
      const w = (v: number) => (v / total) * k;
      hue += w(iron) * 18 + w(rare) * -24 + w(uranium) * 34 + w(oil) * -10;
      sat += w(iron) * 6 + w(coal) * -5 + w(rare) * 8;
      light += w(coal) * -10 + w(oil) * -6 + w(uranium) * 4;
      wHue += w(oil) * -12 + w(uranium) * 22 + w(rare) * 14;
      wSat += w(rare) * 10 + w(coal) * -4;
      wLight += w(coal) * -5;
    }
  }

  // Small independent climate-driven chemistry drift.
  const wetBias = (planet.moisture - 0.5) * 10;
  const heatBias = (planet.baseTemperatureC - 14) * 0.25;
  return {
    hue,
    sat,
    light,
    waterHue: wHue,
    waterSat: wSat,
    waterLight: wLight,
    waterMurk,
    floraHue,
    floraSat,
    floraLight: floraLight - wetBias * 0.1 + heatBias * 0.05,
  };
}

function applyPaletteChemistry(
  src: PlanetVisualPalette,
  chem: SoilChemistry,
  planet: ResolvedPlanet
): PlanetVisualPalette {
  const out = clonePalette(src);
  const soilShift = { hue: chem.hue, sat: chem.sat, light: chem.light };
  const terrainNames: TerrainType[] = [1, 2, 3, 4];
  for (const t of terrainNames) {
    out.terrainColors[t] = adjustColor(out.terrainColors[t], soilShift);
  }
  out.coverColors.arid = adjustColor(out.coverColors.arid, soilShift);
  out.coverColors.swamp = adjustColor(out.coverColors.swamp, {
    hue: chem.hue * 0.45,
    sat: chem.sat * 0.5,
    light: chem.light * 0.5,
  });
  out.rock = adjustColor(out.rock, soilShift);
  out.beach = adjustColor(out.beach, {
    hue: chem.hue * 0.5,
    sat: chem.sat * 0.4,
    light: chem.light * 0.4,
  });
  out.ruinsTint = adjustColor(out.ruinsTint, {
    hue: chem.hue * 0.3,
    sat: chem.sat * 0.2,
    light: chem.light * 0.4,
  });

  // Water palette: seed chemistry + quality + liquid kind.
  let waterShallow = adjustColor(out.waterShallow, {
    hue: chem.waterHue,
    sat: chem.waterSat,
    light: chem.waterLight,
  });
  let waterDeep = adjustColor(out.waterDeep, {
    hue: chem.waterHue * 0.8,
    sat: chem.waterSat * 0.8,
    light: chem.waterLight * 0.6,
  });
  let waterShore = adjustColor(out.waterShore, {
    hue: chem.waterHue * 0.45,
    sat: chem.waterSat * 0.6,
    light: chem.waterLight * 0.5,
  });

  // Slight turbidity/murkiness blend.
  const murkTarget = planet.waterQuality === 'toxic' ? '#6F7440' : '#7B8276';
  waterShallow = mixColors(waterShallow, murkTarget, chem.waterMurk * 0.45);
  waterDeep = mixColors(waterDeep, adjustColor(murkTarget, { light: -22 }), chem.waterMurk * 0.35);
  waterShore = mixColors(waterShore, '#C4C8B8', chem.waterMurk * 0.25);

  if (planet.waterQuality === 'brackish') {
    waterShallow = shiftHueToward(waterShallow, 62, 0.18);
    waterDeep = shiftHueToward(waterDeep, 72, 0.14);
    waterShallow = adjustColor(waterShallow, { sat: -8, light: -2 });
  } else if (planet.waterQuality === 'toxic') {
    const toxicHue = planet.planetClass === 'toxic' ? 78 : 86;
    waterShallow = shiftHueToward(waterShallow, toxicHue, 0.42);
    waterDeep = shiftHueToward(waterDeep, toxicHue - 14, 0.36);
    waterShallow = adjustColor(waterShallow, { sat: 8, light: -3 });
    waterShore = adjustColor(waterShore, { sat: 4 });
  }

  // Flora palette: seed chemistry + moisture/temperature.
  const moisture = clamp(planet.moisture, 0, 1);
  const cold = planet.baseTemperatureC < 3;
  const floraHueShift = chem.floraHue + (cold ? 28 : 0) - (moisture - 0.5) * 9;
  const floraSatShift = chem.floraSat + (moisture - 0.5) * 10;
  const floraLightShift = chem.floraLight - (moisture - 0.5) * 8;
  out.forest = {
    ...out.forest,
    coniferHue: Math.round(wrapHue(out.forest.coniferHue + floraHueShift + (cold ? 16 : 0))),
    coniferSat: Math.round(clamp(out.forest.coniferSat + floraSatShift, 8, 62)),
    coniferLight: Math.round(clamp(out.forest.coniferLight + floraLightShift, 10, 58)),
    deciduousHue: Math.round(wrapHue(out.forest.deciduousHue + floraHueShift)),
    deciduousSat: Math.round(clamp(out.forest.deciduousSat + floraSatShift, 8, 66)),
    deciduousLight: Math.round(clamp(out.forest.deciduousLight + floraLightShift, 12, 62)),
  };
  out.forestGround = adjustColor(out.forestGround, {
    hue: floraHueShift * 0.7,
    sat: floraSatShift * 0.6,
    light: floraLightShift * 0.7,
  });
  out.forestUnderstory = adjustColor(out.forestUnderstory, {
    hue: floraHueShift * 0.8,
    sat: floraSatShift * 0.7,
    light: floraLightShift * 0.7,
  });

  // Climate shifts on ground colors and water temperature.
  const dry = clamp(1 - Math.max(planet.moisture, planet.precipitation), 0, 1);
  if (dry > 0.45) {
    const k = (dry - 0.45) * 0.55;
    for (const t of terrainNames) {
      out.terrainColors[t] = shiftHueToward(out.terrainColors[t], 46, k * 0.25);
      out.terrainColors[t] = adjustColor(out.terrainColors[t], {
        sat: -6 * k,
        light: 4 * k,
      });
    }
    waterShallow = adjustColor(waterShallow, { sat: -8 * k, light: 5 * k });
    waterDeep = adjustColor(waterDeep, { sat: -5 * k, light: 3 * k });
  } else if (moisture > 0.62) {
    const k = (moisture - 0.62) * 0.7;
    for (const t of terrainNames) {
      out.terrainColors[t] = adjustColor(out.terrainColors[t], {
        sat: 7 * k,
        light: -5 * k,
      });
    }
  }

  if (planet.baseTemperatureC > 32) {
    const k = clamp((planet.baseTemperatureC - 32) / 35, 0, 1);
    for (const t of terrainNames) {
      out.terrainColors[t] = shiftHueToward(out.terrainColors[t], 32, k * 0.22);
      out.terrainColors[t] = adjustColor(out.terrainColors[t], { sat: 5 * k });
    }
    waterShallow = adjustColor(waterShallow, { sat: 5 * k });
  }

  if (planet.baseTemperatureC < 0) {
    const k = clamp(-planet.baseTemperatureC / 35, 0, 1);
    waterShallow = mixColors(waterShallow, out.ice, 0.28 + k * 0.42);
    waterDeep = mixColors(waterDeep, adjustColor(out.ice, { light: -24 }), 0.18 + k * 0.32);
    waterShore = mixColors(waterShore, out.snow, 0.35 + k * 0.25);
    out.snow = adjustColor(out.snow, { hue: -4, sat: 2, light: 1 * k });
  }

  out.waterShallow = waterShallow;
  out.waterDeep = waterDeep;
  out.waterShore = waterShore;

  // Hazard presence nudges ground/water hue without hard visual stereotyping.
  const hazards = ['rad', 'toxin', 'volcanic', 'acid'] as const;
  let hazardSum = 0;
  let hazardHue = 0;
  for (const h of hazards) {
    const value =
      h === 'rad'
        ? planet.rhl
        : h === 'toxin'
          ? planet.bhl
          : planet.planetClass === 'volcanic' && h === 'volcanic'
            ? 0.5
            : planet.waterQuality === 'toxic' && h === 'acid'
              ? 0.4
              : 0;
    if (value <= 0) continue;
    hazardSum += value;
    hazardHue +=
      h === 'rad' ? 58 : h === 'toxin' ? 290 : h === 'volcanic' ? 12 : 82;
  }
  if (hazardSum > 0) {
    const avgHue = hazardHue / Math.max(0.001, hazardSum);
    const k = Math.min(0.22, hazardSum * 0.14);
    out.terrainColors[1] = shiftHueToward(out.terrainColors[1], avgHue, k * 0.35);
    out.terrainColors[2] = shiftHueToward(out.terrainColors[2], avgHue, k * 0.35);
    out.coverColors.swamp = shiftHueToward(out.coverColors.swamp, avgHue, k * 0.3);
    waterShallow = shiftHueToward(waterShallow, avgHue, k * 0.25);
    out.waterShallow = waterShallow;
  }

  // Liquid kind overrides open liquid + river colors.
  const liquidKind: LiquidKind = planet.liquidKind ?? 'water';
  if (liquidKind === 'lava') {
    out.waterShallow = adjustColor('#F08A3C', { hue: chem.waterHue * 0.35, sat: chem.waterSat * 0.3, light: chem.waterLight * 0.25 });
    out.waterDeep = adjustColor('#7A2014', { hue: chem.waterHue * 0.25, sat: chem.waterSat * 0.25, light: chem.waterLight * 0.2 });
    out.waterShore = adjustColor('#FFD08A', { hue: chem.waterHue * 0.2, sat: chem.waterSat * 0.2 });
    out.beach = adjustColor(out.beach, { hue: -18, sat: -18, light: -22 });
    out.river = {
      main: adjustColor('#F26A24', { hue: chem.waterHue * 0.25, sat: chem.waterSat * 0.2 }),
      shallow: adjustColor('#FFB25A', { hue: chem.waterHue * 0.2, sat: chem.waterSat * 0.2 }),
      ice: adjustColor('#6A3C30', { hue: chem.waterHue * 0.1 }),
    };
    out.lavaGlow = true;
  } else if (liquidKind === 'acid') {
    out.waterShallow = adjustColor('#A6C45A', { hue: chem.waterHue * 0.5, sat: chem.waterSat * 0.5, light: chem.waterLight * 0.4 });
    out.waterDeep = adjustColor('#4E5A22', { hue: chem.waterHue * 0.4, sat: chem.waterSat * 0.4, light: chem.waterLight * 0.3 });
    out.waterShore = adjustColor('#D4E48E', { hue: chem.waterHue * 0.35, sat: chem.waterSat * 0.35 });
    out.beach = adjustColor(out.beach, { hue: 14, sat: -8, light: -8 });
    out.river = {
      main: adjustColor('#7E8E3E', { hue: chem.waterHue * 0.35, sat: chem.waterSat * 0.3 }),
      shallow: adjustColor('#6E7C36', { hue: chem.waterHue * 0.3, sat: chem.waterSat * 0.3 }),
      ice: adjustColor('#A4B078', { hue: chem.waterHue * 0.2 }),
    };
    out.lavaGlow = false;
  } else {
    // Water rivers follow the class water family and seed tint.
    out.river = {
      main: adjustColor(out.river.main, {
        hue: chem.waterHue * 0.35,
        sat: chem.waterSat * 0.4,
        light: chem.waterLight * 0.35,
      }),
      shallow: adjustColor(out.river.shallow, {
        hue: chem.waterHue * 0.35,
        sat: chem.waterSat * 0.4,
        light: chem.waterLight * 0.35,
      }),
      ice: planet.baseTemperatureC < 0
        ? mixColors(out.river.ice, out.snow, 0.25)
        : adjustColor(out.river.ice, {
            hue: chem.waterHue * 0.25,
            sat: chem.waterSat * 0.3,
            light: chem.waterLight * 0.3,
          }),
    };
    if (planet.waterQuality !== 'fresh') {
      const target = planet.waterQuality === 'toxic' ? 82 : 66;
      out.river.main = shiftHueToward(out.river.main, target, 0.22);
      out.river.shallow = shiftHueToward(out.river.shallow, target, 0.22);
    }
  }

  // Keep terrainColors[0] consistent with liquid family for UI swatches.
  out.terrainColors[0] = out.waterDeep;
  return out;
}

function computeThemeSignature(
  planet: ResolvedPlanet,
  seed: number,
  archetype: string,
  body: PlanetVisualPalette
): string {
  const payload = JSON.stringify({
    cls: planet.planetClass,
    arch: archetype,
    seed: seed >>> 0,
    colors: body,
  });
  let h = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${planet.planetClass || 'terran'}-${archetype}-${seed >>> 0}-${h.toString(16).padStart(8, '0')}`;
}

/**
 * Resolves the deterministic visual identity of a planet.
 *
 * Layers: class preset -> seed-selected archetype -> hidden surface chemistry
 * (separate seed stream, optionally nudged by deposit composition) ->
 * climate/water/liquid corrections.
 */
export function resolvePlanetVisualTheme(
  planet: ResolvedPlanet,
  seed: number,
  depositSummary?: PlanetDepositSummary
): PlanetVisualTheme {
  const safeSeed = seed >>> 0;
  const archetype = selectArchetype(planet, safeSeed);
  const base = palette(archetype, {});
  const chemistry = chooseSurfaceChemistry(planet, safeSeed, depositSummary);
  const body = applyPaletteChemistry(base, chemistry, planet);
  const signature = computeThemeSignature(planet, safeSeed, archetype.id, body);
  return {
    signature,
    archetype: archetype.id,
    terrainColors: { ...body.terrainColors },
    coverColors: { ...body.coverColors },
    waterShallow: body.waterShallow,
    waterDeep: body.waterDeep,
    waterShore: body.waterShore,
    beach: body.beach,
    snow: body.snow,
    ice: body.ice,
    rock: body.rock,
    forest: { ...body.forest },
    river: { ...body.river },
    ruinsTint: body.ruinsTint,
    lavaGlow: body.lavaGlow,
    forestGround: body.forestGround,
    forestUnderstory: body.forestUnderstory,
  };
}

/** Aggregates existing world deposits into a compact visual chemistry input. */
export function summarizePlanetDeposits(
  tiles: ReadonlyArray<Pick<HexTile, 'deposit'>>
): PlanetDepositSummary {
  const out: Required<PlanetDepositSummary> = {
    iron: 0,
    coal: 0,
    oil: 0,
    rare: 0,
    uranium: 0,
  };
  for (const tile of tiles) {
    const type = tile.deposit?.type;
    if (type && type in out) {
      out[type as keyof PlanetDepositSummary] += 1;
    }
  }
  return out;
}

/** Validates that every color field in a theme is a plain #RRGGBB string. */
export function isValidPlanetVisualTheme(theme: PlanetVisualTheme): boolean {
  const hexOk = (value: unknown): boolean =>
    typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
  const terrainValues = Object.values(theme.terrainColors ?? {});
  const coverValues = Object.values(theme.coverColors ?? {});
  const colors = [
    ...terrainValues,
    ...coverValues,
    theme.waterShallow,
    theme.waterDeep,
    theme.waterShore,
    theme.beach,
    theme.snow,
    theme.ice,
    theme.rock,
    theme.river?.main,
    theme.river?.shallow,
    theme.river?.ice,
    theme.ruinsTint,
  ];
  if (!hexOk(theme.river?.main)) return false;
  if (theme.forestGround !== undefined && !hexOk(theme.forestGround)) return false;
  if (theme.forestUnderstory !== undefined && !hexOk(theme.forestUnderstory)) return false;
  const f = theme.forest;
  if (!f || !Number.isFinite(f.coniferHue) || !Number.isFinite(f.deciduousHue)) return false;
  return colors.every(hexOk);
}

/** Exports the palette used by the benchmark terran "moderate" archetype. */
export function getTerranModeratePalette(): PlanetVisualPalette {
  return clonePalette(TERRAN_MODERATE_PALETTE);
}

export type { CoverType };
