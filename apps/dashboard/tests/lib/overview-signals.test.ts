import { describe, expect, test } from "vitest";

import {
  deriveActionItems,
  deriveCommandStrip,
  THRESHOLDS,
  type OverviewSignalInput,
} from "../../app/lib/overview-signals";

type OverviewSignalOverrides = Omit<
  Partial<OverviewSignalInput>,
  "latency" | "totals"
> & {
  latency?: Partial<OverviewSignalInput["latency"]>;
  totals?: Partial<OverviewSignalInput["totals"]>;
};

function baseInput(over: OverviewSignalOverrides = {}): OverviewSignalInput {
  const base: OverviewSignalInput = {
    totals: {
      calls: 100,
      copilot_cost: 50,
      copilot_cost_calls: 100,
      aiu: 15_531,
      aiu_calls: 100,
    },
    cacheHitRatio: 0.8,
    inputTokens: 1_000_000,
    cacheReadTokens: 800_000,
    latency: { p50: 1_000, p90: 2_000, p99: 4_000, calls: 100 },
    traceErrors: 0,
    freshness: { lastSpanAt: "2026-06-06T00:00:00Z", secondsSinceLastSpan: 10, spansLast5m: 42 },
    revealActive: false,
  };

  return {
    ...base,
    ...over,
    totals: { ...base.totals, ...over.totals },
    latency: { ...base.latency, ...over.latency },
  };
}

describe("overview signals — command strip", () => {
  test("reports live ingest, full AIU metering, redacted content when healthy", () => {
    const strip = deriveCommandStrip(baseInput());
    expect(strip.ingest.state).toBe("live");
    expect(strip.metering.ok).toBe(true);
    expect(strip.metering.label).toBe("Fully metered");
    expect(strip.metering.detail).toContain("github.copilot.nano_aiu");
    expect(strip.reveal.revealed).toBe(false);
    expect(strip.warnings).toBe(0);
  });

  test("flags stale ingest and counts warnings", () => {
    const strip = deriveCommandStrip(
      baseInput({
        freshness: {
          lastSpanAt: "2026-06-05T00:00:00Z",
          secondsSinceLastSpan: THRESHOLDS.ingestStaleSec + 1,
          spansLast5m: 0,
        },
      }),
    );
    expect(strip.ingest.state).toBe("stale");
    expect(strip.warnings).toBeGreaterThanOrEqual(1);
  });

  test("nodata ingest when there is no last span", () => {
    const strip = deriveCommandStrip(
      baseInput({ freshness: { lastSpanAt: null, secondsSinceLastSpan: null, spansLast5m: 0 } }),
    );
    expect(strip.ingest.state).toBe("nodata");
  });

  test("surfaces unmetered AIU count in the metering cell", () => {
    const strip = deriveCommandStrip(baseInput({ totals: { aiu_calls: 97 } }));
    expect(strip.metering.ok).toBe(false);
    expect(strip.metering.label).toBe("3 unmetered");
  });
});

describe("overview signals — action queue", () => {
  test("healthy input produces no findings", () => {
    expect(deriveActionItems(baseInput())).toHaveLength(0);
  });

  test("low cache hit produces a warning with explicit numbers", () => {
    const items = deriveActionItems(baseInput({ cacheHitRatio: 0.2 }));
    const cache = items.find((i) => i.id === "cache-low");
    expect(cache?.severity).toBe("warning");
    expect(cache?.to).toBe("/cache");
    expect(cache?.evidence).toMatch(/%/);
  });

  test("cache hit between low and warn thresholds is info severity", () => {
    const items = deriveActionItems(baseInput({ cacheHitRatio: 0.4 }));
    expect(items.find((i) => i.id === "cache-low")?.severity).toBe("info");
  });

  test("unmetered AIU coverage yields a metered-spend undercount warning", () => {
    const items = deriveActionItems(baseInput({ totals: { aiu: 1_234.56, aiu_calls: 98 } }));
    const aiu = items.find((i) => i.id === "aiu-uncovered");
    expect(aiu?.severity).toBe("warning");
    expect(aiu?.evidence).toContain("github.copilot.nano_aiu");
    expect(aiu?.evidence).toContain("1,234.56");
  });

  test("does not flag AIU coverage when there are no calls", () => {
    const items = deriveActionItems(
      baseInput({
        totals: {
          calls: 0,
          copilot_cost: 0,
          copilot_cost_calls: 0,
          aiu: 0,
          aiu_calls: 0,
        },
      }),
    );
    expect(items.find((i) => i.id === "aiu-uncovered")).toBeUndefined();
  });

  test("high p99 latency is flagged", () => {
    const items = deriveActionItems(
      baseInput({ latency: { p50: 2_000, p90: 20_000, p99: 40_000, calls: 50 } }),
    );
    expect(items.find((i) => i.id === "latency-p99")?.severity).toBe("warning");
  });

  test("heavy tail is flagged as info when p99 is non-trivial but below the absolute cap", () => {
    const items = deriveActionItems(
      baseInput({ latency: { p50: 1_000, p90: 5_000, p99: 9_000, calls: 50 } }),
    );
    expect(items.find((i) => i.id === "latency-tail")?.severity).toBe("info");
  });

  test("no telemetry is critical", () => {
    const items = deriveActionItems(
      baseInput({ freshness: { lastSpanAt: null, secondsSinceLastSpan: null, spansLast5m: 0 } }),
    );
    expect(items[0]?.severity).toBe("critical");
    expect(items[0]?.id).toBe("ingest-nodata");
  });

  test("reveal-active appends an info finding", () => {
    const items = deriveActionItems(baseInput({ revealActive: true }));
    expect(items.find((i) => i.id === "reveal-active")?.severity).toBe("info");
  });

  test("items are sorted critical → warning → info", () => {
    const items = deriveActionItems(
      baseInput({
        totals: { aiu_calls: 99 }, // warning
        cacheHitRatio: 0.4, // info
        revealActive: true, // info
        freshness: { lastSpanAt: null, secondsSinceLastSpan: null, spansLast5m: 0 }, // critical
      }),
    );
    const severities = items.map((i) => i.severity);
    const rank = { critical: 0, warning: 1, info: 2, ok: 3 } as const;
    for (let i = 1; i < severities.length; i += 1) {
      expect(rank[severities[i]!]).toBeGreaterThanOrEqual(rank[severities[i - 1]!]);
    }
  });
});
