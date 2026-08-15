export type HeatTheme = "light" | "dark";

export interface HeatDomain {
  min: number;
  max: number;
}

export interface HeatColor {
  bg: string;
  fg: string;
}

export interface HeatLegendStop {
  ratio: number;
  tokens: number;
}

interface Hsl {
  h: number;
  s: number;
  l: number;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

// Sequential cool → hot. Interpolated in RGB so the teal→yellow span
// does not sweep through HSL green.
const DARK_STOPS: readonly Hsl[] = [
  { h: 210, s: 50, l: 18 },
  { h: 190, s: 70, l: 38 },
  { h: 50, s: 90, l: 55 },
  { h: 28, s: 90, l: 36 },
  { h: 0, s: 78, l: 38 },
];

const LIGHT_STOPS: readonly Hsl[] = [
  { h: 210, s: 45, l: 82 },
  { h: 190, s: 55, l: 44 },
  { h: 50, s: 90, l: 50 },
  { h: 28, s: 88, l: 38 },
  { h: 0, s: 75, l: 40 },
];

// Near-black / white — mid-luminance oranges only clear 4.5:1 against
// true extremes, not the softer card foreground tokens.
const FG_DARK_CSS = "hsl(0 0% 7%)";
const FG_LIGHT_CSS = "hsl(0 0% 100%)";
const FG_DARK_RGB: Rgb = hslToRgb({ h: 0, s: 0, l: 7 });
const FG_LIGHT_RGB: Rgb = hslToRgb({ h: 0, s: 0, l: 100 });

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  if (n <= 0) return 0;
  if (n >= 1) return 1;
  return n;
}

function hslToRgb({ h, s, l }: Hsl): Rgb {
  const sat = s / 100;
  const light = l / 100;
  const chroma = (1 - Math.abs(2 * light - 1)) * sat;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = chroma * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) {
    r = chroma;
    g = x;
  } else if (hp < 2) {
    r = x;
    g = chroma;
  } else if (hp < 3) {
    g = chroma;
    b = x;
  } else if (hp < 4) {
    g = x;
    b = chroma;
  } else if (hp < 5) {
    r = x;
    b = chroma;
  } else {
    r = chroma;
    b = x;
  }
  const m = light - chroma / 2;
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
  };
}

function stopsFor(theme: HeatTheme): readonly Hsl[] {
  return theme === "light" ? LIGHT_STOPS : DARK_STOPS;
}

function lerpRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return {
    r: Math.round(a.r + (b.r - a.r) * t),
    g: Math.round(a.g + (b.g - a.g) * t),
    b: Math.round(a.b + (b.b - a.b) * t),
  };
}

export function heatmapStopRgb(ratio: number, theme: HeatTheme): Rgb {
  const stops = stopsFor(theme);
  const last = stops.length - 1;
  const t = clamp01(ratio) * last;
  const i = Math.min(last - 1, Math.floor(t));
  const f = t - i;
  return lerpRgb(hslToRgb(stops[i]!), hslToRgb(stops[i + 1]!), f);
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance({ r, g, b }: Rgb): number {
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

function cssRgb({ r, g, b }: Rgb): string {
  return `rgb(${r} ${g} ${b})`;
}

/**
 * Occupied-cell domain. Zeros and non-finite values are ignored so empty
 * hours never pull the floor to 0 (which would flatten a log scale).
 */
export function heatmapDomain(totals: number[]): HeatDomain | null {
  let min = Infinity;
  let max = -Infinity;
  for (const total of totals) {
    if (!Number.isFinite(total) || total <= 0) continue;
    if (total < min) min = total;
    if (total > max) max = total;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return { min, max };
}

/**
 * Log-scaled position of `total` inside `[min, max]`. A single occupied
 * value maps to the hot end so a one-cell grid is not painted as "cold".
 */
export function heatmapRatio(total: number, min: number, max: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  if (!(max > min)) return 1;
  const lo = Math.log1p(min);
  const hi = Math.log1p(max);
  return clamp01((Math.log1p(total) - lo) / (hi - lo));
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * RGB lerp between yellow and orange crosses the mid-luminance dead band
 * where neither near-black nor white hits 4.5:1. Nudge brightness toward
 * the nearer passing side so every painted cell stays WCAG-AA.
 */
function ensureContrast(rgb: Rgb): { rgb: Rgb; fgCss: string } {
  const darkC = contrastRatio(rgb, FG_DARK_RGB);
  const lightC = contrastRatio(rgb, FG_LIGHT_RGB);
  if (darkC >= 4.5 || lightC >= 4.5) {
    return {
      rgb,
      fgCss: darkC >= lightC ? FG_DARK_CSS : FG_LIGHT_CSS,
    };
  }
  const towardBlack = lightC >= darkC;
  const fg = towardBlack ? FG_LIGHT_RGB : FG_DARK_RGB;
  const fgCss = towardBlack ? FG_LIGHT_CSS : FG_DARK_CSS;
  let { r, g, b } = rgb;
  for (let i = 0; i < 32; i += 1) {
    if (towardBlack) {
      r = Math.max(0, r - 5);
      g = Math.max(0, g - 5);
      b = Math.max(0, b - 5);
    } else {
      r = Math.min(255, r + 5);
      g = Math.min(255, g + 5);
      b = Math.min(255, b + 5);
    }
    if (contrastRatio({ r, g, b }, fg) >= 4.5) break;
  }
  return { rgb: { r, g, b }, fgCss };
}

export function heatmapColor(ratio: number, theme: HeatTheme): HeatColor {
  const { rgb, fgCss } = ensureContrast(heatmapStopRgb(ratio, theme));
  return { bg: cssRgb(rgb), fg: fgCss };
}

/** WCAG contrast of the chosen cell label against the ramp at `ratio`. */
export function heatmapLabelContrast(ratio: number, theme: HeatTheme): number {
  const { rgb, fgCss } = ensureContrast(heatmapStopRgb(ratio, theme));
  const fg = fgCss === FG_DARK_CSS ? FG_DARK_RGB : FG_LIGHT_RGB;
  return contrastRatio(rgb, fg);
}

export function heatmapLegendStops(
  min: number,
  max: number,
  count = 5,
): HeatLegendStop[] {
  if (!(max > min)) {
    return [{ ratio: 1, tokens: max }];
  }
  const n = Math.max(2, Math.floor(count));
  const stops: HeatLegendStop[] = [];
  for (let i = 0; i < n; i += 1) {
    const ratio = i / (n - 1);
    stops.push({
      ratio,
      tokens: Math.expm1(
        Math.log1p(min) + ratio * (Math.log1p(max) - Math.log1p(min)),
      ),
    });
  }
  return stops;
}

export function heatmapCssGradient(theme: HeatTheme): string {
  const stops = stopsFor(theme);
  const parts = stops.map((stop, i) => {
    const pct = (i / (stops.length - 1)) * 100;
    return `${cssRgb(hslToRgb(stop))} ${pct.toFixed(1)}%`;
  });
  return `linear-gradient(to right, ${parts.join(", ")})`;
}
