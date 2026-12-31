/**
 * Canvas vector definitions extracted verbatim from `icons/*.svg`.
 * Path data is kept unchanged; only the colour tokens are resolved at draw time.
 */

export interface IconTransform {
  translate?: readonly [number, number];
  scale?: number | readonly [number, number];
  /** Rotation in degrees around an optional pivot (defaults to the local origin). */
  rotate?: number;
  rotateAround?: readonly [number, number];
}

interface IconPaint {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  fillRule?: CanvasFillRule;
  lineCap?: CanvasLineCap;
  lineJoin?: CanvasLineJoin;
  dash?: readonly number[];
  /** Second transform applied after `transform` (used when nesting SVG groups). */
  nestedTransform?: IconTransform;
}

export interface IconPathShape extends IconPaint {
  kind: 'path';
  d: string;
  transform?: IconTransform;
}

export interface IconEllipseShape extends IconPaint {
  kind: 'ellipse';
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  transform?: IconTransform;
}

export interface IconCircleShape extends IconPaint {
  kind: 'circle';
  cx: number;
  cy: number;
  r: number;
  transform?: IconTransform;
}

export interface IconRectShape extends IconPaint {
  kind: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
  rx?: number;
  transform?: IconTransform;
}

export type IconShape = IconPathShape | IconEllipseShape | IconCircleShape | IconRectShape;

export interface IconViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DrawIconOptions {
  /** Resolves the SVG `currentColor` token. */
  currentColor?: string;
  /** Optional colour transform (faction recolouring, grayscale, etc.). */
  recolor?: (color: string) => string;
}

const pathCache = new Map<string, Path2D>();

function getPath(d: string): Path2D {
  let path = pathCache.get(d);
  if (!path) {
    path = new Path2D(d);
    pathCache.set(d, path);
  }
  return path;
}

function applyTransform(ctx: CanvasRenderingContext2D, transform: IconTransform | undefined): void {
  if (!transform) return;
  if (transform.translate) ctx.translate(transform.translate[0], transform.translate[1]);
  if (transform.scale !== undefined) {
    if (typeof transform.scale === 'number') ctx.scale(transform.scale, transform.scale);
    else ctx.scale(transform.scale[0], transform.scale[1]);
  }
  if (transform.rotate) {
    const pivot = transform.rotateAround;
    if (pivot) ctx.translate(pivot[0], pivot[1]);
    ctx.rotate((transform.rotate * Math.PI) / 180);
    if (pivot) ctx.translate(-pivot[0], -pivot[1]);
  }
}

function resolveColor(
  raw: string | undefined,
  options: DrawIconOptions
): string | undefined {
  if (!raw || raw === 'none') return undefined;
  const base = raw === 'currentColor' ? options.currentColor ?? '#f1ead8' : raw;
  return options.recolor ? options.recolor(base) : base;
}

function drawShape(
  ctx: CanvasRenderingContext2D,
  shape: IconShape,
  options: DrawIconOptions
): void {
  ctx.save();
  applyTransform(ctx, shape.transform);
  applyTransform(ctx, shape.nestedTransform);

  const fill = resolveColor(shape.fill, options);
  const stroke = resolveColor(shape.stroke, options);
  ctx.fillStyle = fill ?? 'transparent';
  ctx.strokeStyle = stroke ?? 'transparent';
  ctx.lineWidth = shape.strokeWidth ?? 1;
  ctx.lineCap = shape.lineCap ?? 'butt';
  ctx.lineJoin = shape.lineJoin ?? 'miter';
  ctx.setLineDash(shape.dash ? [...shape.dash] : []);

  switch (shape.kind) {
    case 'path': {
      const path = getPath(shape.d);
      if (fill) ctx.fill(path, shape.fillRule ?? 'nonzero');
      if (stroke) ctx.stroke(path);
      break;
    }
    case 'ellipse': {
      ctx.beginPath();
      ctx.ellipse(shape.cx, shape.cy, shape.rx, shape.ry, 0, 0, Math.PI * 2);
      if (fill) ctx.fill();
      if (stroke) ctx.stroke();
      break;
    }
    case 'circle': {
      ctx.beginPath();
      ctx.arc(shape.cx, shape.cy, shape.r, 0, Math.PI * 2);
      if (fill) ctx.fill();
      if (stroke) ctx.stroke();
      break;
    }
    case 'rect': {
      ctx.beginPath();
      if (shape.rx) {
        ctx.roundRect(shape.x, shape.y, shape.width, shape.height, shape.rx);
      } else {
        ctx.rect(shape.x, shape.y, shape.width, shape.height);
      }
      if (fill) ctx.fill();
      if (stroke) ctx.stroke();
      break;
    }
  }

  ctx.restore();
}

export function drawIconShapes(
  ctx: CanvasRenderingContext2D,
  shapes: readonly IconShape[],
  options: DrawIconOptions = {}
): void {
  for (const shape of shapes) {
    drawShape(ctx, shape, options);
  }
}

/**
 * Draws an SVG icon centred at (cx, cy), scaled uniformly to fit `size` px.
 */
export function drawSquareIcon(
  ctx: CanvasRenderingContext2D,
  shapes: readonly IconShape[],
  viewBox: IconViewBox,
  cx: number,
  cy: number,
  size: number,
  options: DrawIconOptions = {}
): void {
  const k = size / Math.max(viewBox.width, viewBox.height);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(k, k);
  ctx.translate(
    -(viewBox.x + viewBox.width / 2),
    -(viewBox.y + viewBox.height / 2)
  );
  drawIconShapes(ctx, shapes, options);
  ctx.restore();
}

/** Converts a #RRGGBB colour to a luminance-preserving gray tone. */
export function grayscaleHexColor(color: string): string {
  const match = /^#([0-9a-fA-F]{6})$/.exec(color.trim());
  if (!match) return color;
  const value = match[1];
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  const luma = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
  return `rgb(${luma}, ${luma}, ${luma})`;
}

/**
 * Recolours an SVG palette: keys are source colours from the SVG file; any
 * colour not present in the map is preserved.
 */
export function paletteRecolor(map: Record<string, string>): (color: string) => string {
  const normalized = new Map<string, string>();
  for (const [from, to] of Object.entries(map)) {
    normalized.set(from.toLowerCase(), to);
  }
  return (color: string) => normalized.get(color.toLowerCase()) ?? color;
}

// ---------------------------------------------------------------------------
// Building / construction families (viewBox 0 0 24 24)
// ---------------------------------------------------------------------------

const BUILDING_FARM: IconShape[] = [
  {
    kind: 'path',
    d: 'M11 3h2v18h-2zM4 6l6 3v3L4 9zM20 6l-6 3v3l6-3zM4 12l6 3v3l-6-3zM20 12l-6 3v3l6-3z',
    fill: 'currentColor',
    fillRule: 'evenodd',
  },
];

const BUILDING_WOOD: IconShape[] = [
  {
    kind: 'path',
    d: 'M12 2l7 9h-4l5 7H4l5-7H5zM10 18h4v4h-4z',
    fill: 'currentColor',
    fillRule: 'evenodd',
  },
];

const BUILDING_MINE: IconShape[] = [
  {
    kind: 'path',
    d: 'M2 22L12.8 11.2',
    fill: 'currentColor',
    stroke: 'currentColor',
    strokeWidth: 2.4,
    lineJoin: 'round',
  },
  {
    kind: 'path',
    d: 'M16.5 4L20 7.5L16.5 11L13 7.5Z',
    fill: 'currentColor',
    stroke: 'currentColor',
    strokeWidth: 1.4,
    lineJoin: 'round',
  },
  {
    kind: 'path',
    d: 'M13.6 5.400C11 3.200 8.500 2 4.500 1.400C9.500 0 14 1 16.200 2.800ZM18.600 10.400C20.800 13 22 15.500 22.600 19.500C24 14.500 23 10 21.200 7.800Z',
    fill: 'currentColor',
    stroke: 'none',
    lineJoin: 'round',
  },
];

const BUILDING_WATER: IconShape[] = [
  {
    kind: 'path',
    d: 'M12 2l6 10v5l-3 4H9l-3-4v-5zM9 14h6v2H9z',
    fill: 'currentColor',
    fillRule: 'evenodd',
  },
];

const BUILDING_POWER: IconShape[] = [
  {
    kind: 'path',
    d: 'M14 2L5 14h6l-2 8 10-13h-6z',
    fill: 'currentColor',
    fillRule: 'evenodd',
  },
];

const BUILDING_FACTORY: IconShape[] = [
  {
    kind: 'path',
    d: 'M2 21V11l6 4v-4l6 4V3h5l2 18zM6 17v2h3v-2zM13 17v2h3v-2z',
    fill: 'currentColor',
    fillRule: 'evenodd',
  },
];

const BUILDING_HOME: IconShape[] = [
  {
    kind: 'path',
    d: 'M2 11l10-7 10 7v10H2zM6 13v3h4v-3zM14 13v3h4v-3z',
    fill: 'currentColor',
    fillRule: 'evenodd',
  },
];

const BUILDING_LOG: IconShape[] = [
  {
    kind: 'path',
    d: 'M3 4h18v16H3zM5 8v10l5-5zM19 8v10l-5-5zM7 6l5 5 5-5zM7 18h10l-5-5z',
    fill: 'currentColor',
    fillRule: 'evenodd',
  },
];

const BUILDING_RUIN: IconShape[] = [
  {
    kind: 'path',
    d: 'M-8 7H8M-6 7V-6L-4 -4L-2.5 -5V0L0 2M6 7V-1L4 -2L3 1L1 0M-4 7V3H-2V7M2 7L4 4L5.5 5',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    lineCap: 'round',
    lineJoin: 'round',
    transform: { translate: [12, 12], scale: 1.35 },
  },
];

export const BUILDING_FAMILY_SHAPES: Record<string, readonly IconShape[]> = {
  farm: BUILDING_FARM,
  wood: BUILDING_WOOD,
  mine: BUILDING_MINE,
  water: BUILDING_WATER,
  power: BUILDING_POWER,
  factory: BUILDING_FACTORY,
  home: BUILDING_HOME,
  log: BUILDING_LOG,
  ruin: BUILDING_RUIN,
};

const CONSTRUCTION_FRAME: IconShape = {
  kind: 'path',
  d: 'M0 0h48v48H0z',
  fill: '#12161a',
  stroke: 'currentColor',
  strokeWidth: 3,
  dash: [8, 4],
};

function buildConstructionShapes(glyph: readonly IconShape[]): IconShape[] {
  return [
    CONSTRUCTION_FRAME,
    ...glyph.map((shape) => ({
      ...shape,
      transform: { translate: [9, 9] as const, scale: 1.25 },
      nestedTransform: shape.transform,
    })),
  ];
}

export const CONSTRUCTION_SHAPES: Record<string, readonly IconShape[]> = {
  farm: buildConstructionShapes(BUILDING_FARM),
  wood: buildConstructionShapes(BUILDING_WOOD),
  mine: buildConstructionShapes(BUILDING_MINE),
  water: buildConstructionShapes(BUILDING_WATER),
  power: buildConstructionShapes(BUILDING_POWER),
  factory: buildConstructionShapes(BUILDING_FACTORY),
  home: buildConstructionShapes(BUILDING_HOME),
  log: buildConstructionShapes(BUILDING_LOG),
  ruin: buildConstructionShapes(BUILDING_RUIN),
};

export const BUILDING_ICON_VIEWBOX: IconViewBox = { x: 0, y: 0, width: 24, height: 24 };
export const CONSTRUCTION_ICON_VIEWBOX: IconViewBox = { x: -2, y: -2, width: 52, height: 52 };

// ---------------------------------------------------------------------------
// Raw resource icons (viewBox 0 0 24 24)
// ---------------------------------------------------------------------------

const RESOURCE_COAL: IconShape[] = [
  {
    kind: 'path',
    d: 'M3 20L4 14L8 11L10 5L15 4L18 10L21 13L20 20Z',
    fill: '#101113',
  },
  {
    kind: 'path',
    d: 'M3.4 17.6Q6 15.5 8.5 17T14 16.5T20.3 16.8L20 20H3Z',
    fill: '#ffc61c',
  },
  {
    kind: 'path',
    d: 'M8 11l4 3-1 2.5M12 14l6-4',
    fill: 'none',
    stroke: '#6d747c',
    strokeWidth: 1,
    lineJoin: 'round',
  },
  {
    kind: 'path',
    d: 'M3 20L4 14L8 11L10 5L15 4L18 10L21 13L20 20Z',
    fill: 'none',
    stroke: '#aeb4bb',
    strokeWidth: 1.3,
    lineJoin: 'round',
  },
];

const RESOURCE_IRON: IconShape[] = [
  {
    kind: 'path',
    d: 'M3 11L8 6H21L16 11Z',
    fill: '#b9c2cb',
    stroke: '#14181d',
    strokeWidth: 1.2,
    lineJoin: 'round',
  },
  {
    kind: 'path',
    d: 'M3 11H16L18 19H1Z',
    fill: '#a3adb7',
    stroke: '#14181d',
    strokeWidth: 1.2,
    lineJoin: 'round',
  },
  {
    kind: 'path',
    d: 'M16 11L21 6L23 14L18 19Z',
    fill: '#8d97a2',
    stroke: '#14181d',
    strokeWidth: 1.2,
    lineJoin: 'round',
  },
];

const RESOURCE_OIL: IconShape[] = [
  {
    kind: 'path',
    d: 'M12 2C12 2 4.5 11 4.5 15a7.5 7.5 0 0 0 15 0C19.5 11 12 2 12 2Z',
    fill: '#14100c',
    stroke: '#e8dcc0',
    strokeWidth: 1.8,
    lineJoin: 'round',
  },
];

const RESOURCE_RARE: IconShape[] = [
  {
    kind: 'path',
    d: 'M3 11L8 6H21L16 11Z',
    fill: '#ff9d3a',
    stroke: '#14181d',
    strokeWidth: 1.2,
    lineJoin: 'round',
  },
  {
    kind: 'path',
    d: 'M3 11H16L18 19H1Z',
    fill: '#ee8a2a',
    stroke: '#14181d',
    strokeWidth: 1.2,
    lineJoin: 'round',
  },
  {
    kind: 'path',
    d: 'M16 11L21 6L23 14L18 19Z',
    fill: '#d3761c',
    stroke: '#14181d',
    strokeWidth: 1.2,
    lineJoin: 'round',
  },
];

const RESOURCE_URANIUM: IconShape[] = [0, 60, 120].flatMap((angle) => [
  {
    kind: 'ellipse' as const,
    cx: 12,
    cy: 12,
    rx: 11,
    ry: 4.2,
    fill: 'none',
    stroke: '#14181d',
    strokeWidth: 3.6,
    transform: { rotate: angle, rotateAround: [12, 12] as const },
  },
  {
    kind: 'ellipse' as const,
    cx: 12,
    cy: 12,
    rx: 11,
    ry: 4.2,
    fill: 'none',
    stroke: '#b5d63d',
    strokeWidth: 1.8,
    transform: { rotate: angle, rotateAround: [12, 12] as const },
  },
]);
RESOURCE_URANIUM.push({
  kind: 'circle',
  cx: 12,
  cy: 12,
  r: 3,
  fill: '#b5d63d',
  stroke: '#14181d',
});

const RESOURCE_WATER: IconShape[] = [
  {
    kind: 'path',
    d: 'M12 2C12 2 4.5 11 4.5 15a7.5 7.5 0 0 0 15 0C19.5 11 12 2 12 2Z',
    fill: '#45a9e6',
    stroke: '#14181d',
    strokeWidth: 1.6,
    lineJoin: 'round',
  },
];

export const RESOURCE_SHAPES: Record<string, readonly IconShape[]> = {
  iron: RESOURCE_IRON,
  water: RESOURCE_WATER,
  coal: RESOURCE_COAL,
  oil: RESOURCE_OIL,
  rare: RESOURCE_RARE,
  uranium: RESOURCE_URANIUM,
};

export const RESOURCE_ICON_VIEWBOX: IconViewBox = { x: 0, y: 0, width: 24, height: 24 };

// ---------------------------------------------------------------------------
// City / status icons (viewBox 40 40 and 42 42)
// ---------------------------------------------------------------------------

const CITY_FRAME_D: Record<'city' | 'capital' | 'building' | 'cutoff', string> = {
  city: 'M2 2h29l7 7v29h-36z',
  capital: 'M2 2h29l7 7v29h-36z',
  building: 'M2 2h29l7 7v29H2z',
  cutoff: 'M0 0h40v40H0z',
};

function cityFrame(shape: 'city' | 'capital' | 'building' | 'cutoff'): IconShape {
  switch (shape) {
    case 'building':
      return {
        kind: 'path',
        d: CITY_FRAME_D.building,
        fill: '#12161a',
        stroke: 'currentColor',
        strokeWidth: 3,
        dash: [8, 4],
      };
    case 'cutoff':
      return {
        kind: 'path',
        d: CITY_FRAME_D.cutoff,
        fill: '#12161a',
        stroke: 'currentColor',
        strokeWidth: 2,
      };
    default:
      return {
        kind: 'path',
        d: CITY_FRAME_D.city,
        fill: '#12161a',
        stroke: 'currentColor',
        strokeWidth: 3,
      };
  }
}

export const CITY_ICON_SHAPES: IconShape[] = [
  cityFrame('city'),
  {
    kind: 'path',
    d: 'M9 30v-12h6v-8h10v8h6v12z',
    fill: '#f1ead8',
  },
];

export const CAPITAL_ICON_SHAPES: IconShape[] = [
  cityFrame('capital'),
  {
    kind: 'path',
    d: 'M20 9l3 8h8l-6 5 2 9-7-5-7 5 2-9-6-5h8z',
    fill: '#f1ead8',
  },
];

export const CITY_BUILDING_ICON_SHAPES: IconShape[] = [
  cityFrame('building'),
  {
    kind: 'path',
    d: 'M9 30V18h6v-8h10v8h6v12z',
    fill: 'currentColor',
  },
];

export const CUT_OFF_ICON_SHAPES: IconShape[] = [
  cityFrame('cutoff'),
  {
    kind: 'path',
    d: 'M3 27l12-7M25 16l12-7',
    stroke: '#f1ead8',
    strokeWidth: 9,
  },
  {
    kind: 'path',
    d: 'M17 5l5 9-6 4 6 7-3 10',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 3,
  },
];

export const CITY_ICON_VIEWBOX: IconViewBox = { x: 0, y: 0, width: 40, height: 40 };
export const CUT_OFF_ICON_VIEWBOX: IconViewBox = { x: -1, y: -1, width: 42, height: 42 };

// ---------------------------------------------------------------------------
// NATO unit branch glyphs (viewBox 36 24, card frame intentionally excluded)
// ---------------------------------------------------------------------------

export const UNIT_GLYPH_SHAPES: Record<string, readonly IconShape[]> = {
  inf: [
    {
      kind: 'path',
      d: 'M1 1L35 23M35 1L1 23',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.6,
    },
  ],
  tank: [
    {
      kind: 'rect',
      x: 8,
      y: 7,
      width: 20,
      height: 10,
      rx: 5,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.6,
    },
  ],
  art: [
    {
      kind: 'circle',
      cx: 18,
      cy: 12,
      r: 4,
      fill: 'currentColor',
    },
  ],
  recon: [
    {
      kind: 'path',
      d: 'M1 23L35 1',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.6,
    },
  ],
};

export const UNIT_GLYPH_VIEWBOX: IconViewBox = { x: 0, y: 0, width: 36, height: 24 };
