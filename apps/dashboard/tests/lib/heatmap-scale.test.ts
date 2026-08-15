import { describe, expect, test } from "vitest";

import {
  heatmapColor,
  heatmapCssGradient,
  heatmapDomain,
  heatmapLabelContrast,
  heatmapLegendStops,
  heatmapRatio,
  heatmapStopRgb,
} from "../../app/lib/heatmap-scale";

describe("heatmapDomain", () => {
  test("ignores zeros and non-finite values", () => {
    expect(heatmapDomain([0, 537_500, Number.NaN, 433_600_000, -1])).toEqual({
      min: 537_500,
      max: 433_600_000,
    });
  });

  test("returns null when nothing is occupied", () => {
    expect(heatmapDomain([])).toBeNull();
    expect(heatmapDomain([0, 0])).toBeNull();
  });
});

describe("heatmapRatio", () => {
  test("maps the occupied floor to 0 and the peak to 1", () => {
    expect(heatmapRatio(537_500, 537_500, 433_600_000)).toBe(0);
    expect(heatmapRatio(433_600_000, 537_500, 433_600_000)).toBe(1);
  });

  test("places mid-range values strictly between the ends", () => {
    const mid = heatmapRatio(30_000_000, 537_500, 433_600_000);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });

  test("does not divide by zero when min equals max", () => {
    expect(heatmapRatio(12_000, 12_000, 12_000)).toBe(1);
    expect(heatmapRatio(0, 12_000, 12_000)).toBe(0);
  });
});

describe("heatmapColor", () => {
  test("low and high token volumes get distinct hues, not one-hue opacity", () => {
    const low = heatmapStopRgb(
      heatmapRatio(537_500, 537_500, 433_600_000),
      "dark",
    );
    const high = heatmapStopRgb(
      heatmapRatio(433_600_000, 537_500, 433_600_000),
      "dark",
    );
    expect(low).not.toEqual(high);
    expect(low.b).toBeGreaterThan(low.r);
    expect(high.r).toBeGreaterThan(high.b);
  });

  test("picks the higher-contrast label color at the ends and the mid stop", () => {
    const cold = heatmapColor(0, "dark");
    const mid = heatmapColor(0.5, "dark");
    const hot = heatmapColor(1, "dark");
    expect(cold.fg).toBe("hsl(0 0% 100%)");
    expect(mid.fg).toBe("hsl(0 0% 7%)");
    expect(hot.fg).toBe("hsl(0 0% 100%)");
    expect(cold.bg).not.toBe(hot.bg);
  });

  test("label contrast stays WCAG-AA across the ramp in both themes", () => {
    for (const theme of ["dark", "light"] as const) {
      for (let i = 0; i <= 20; i += 1) {
        const ratio = i / 20;
        expect(
          heatmapLabelContrast(ratio, theme),
          `${theme} ratio ${ratio}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("heatmapLegendStops", () => {
  test("are monotonic across the same log domain", () => {
    const stops = heatmapLegendStops(537_500, 433_600_000);
    expect(stops).toHaveLength(5);
    expect(stops[0]?.tokens).toBeCloseTo(537_500, 0);
    expect(stops[4]?.tokens).toBeCloseTo(433_600_000, 0);
    for (let i = 1; i < stops.length; i += 1) {
      expect(stops[i]!.tokens).toBeGreaterThan(stops[i - 1]!.tokens);
      expect(stops[i]!.ratio).toBeGreaterThan(stops[i - 1]!.ratio);
    }
  });

  test("collapses to one stop when min equals max", () => {
    expect(heatmapLegendStops(8_000_000, 8_000_000, 3)).toEqual([
      { ratio: 1, tokens: 8_000_000 },
    ]);
  });
});

describe("heatmapCssGradient", () => {
  test("emits a left-to-right cool-to-hot CSS gradient", () => {
    const css = heatmapCssGradient("dark");
    expect(css.startsWith("linear-gradient(to right,")).toBe(true);
    expect(css).toMatch(/rgb\(\d+ \d+ \d+\)/);
  });
});
