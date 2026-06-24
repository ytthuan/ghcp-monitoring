import { describe, expect, test, vi } from "vitest";

import { FiltersSchema, type Filters } from "../../app/lib/types";

vi.mock("../../app/server/queries/span_projection", async () => {
  const actual = await vi.importActual<
    typeof import("../../app/server/queries/span_projection")
  >("../../app/server/queries/span_projection");
  return {
    ...actual,
    queryDashboardSpans: vi.fn(async () => [
      { model: "gpt-4o-mini", count: 39, p50_ms: 3006, p90_ms: 10411, p99_ms: 31000 },
      { model: "", count: 5, p50_ms: 400, p90_ms: 600, p99_ms: 900 },
    ]),
  };
});

function fixtureFilters(overrides: Partial<Filters> = {}): Filters {
  return FiltersSchema.parse({
    range: "24h",
    models: [],
    agents: [],
    granularity: "1h",
    ...overrides,
  });
}

describe("getTtftByModel", () => {
  test("maps span rows to LatencyRow and reads exact ttft_ms over chat spans", async () => {
    const { getTtftByModel } = await import("../../app/server/queries/ttft");
    const { queryDashboardSpans } = await import(
      "../../app/server/queries/span_projection"
    );
    const querySpans = vi.mocked(queryDashboardSpans);
    querySpans.mockClear();

    const rows = await getTtftByModel(fixtureFilters());

    expect(rows).toEqual([
      { model: "gpt-4o-mini", p50_ms: 3006, p90_ms: 10411, p99_ms: 31000, count: 39 },
      { model: "unknown", p50_ms: 400, p90_ms: 600, p99_ms: 900, count: 5 },
    ]);

    const sql = String(querySpans.mock.calls[0]?.[0] ?? "");
    expect(sql).toContain("quantile(0.90)(ttft_ms)");
    expect(sql).toContain("ttft_ms IS NOT NULL");
    expect(sql).toContain("startsWith(span_name, 'chat')");
    expect(sql).toContain("GROUP BY model");
  });

  test("passes custom range bounds through as query params", async () => {
    const { getTtftByModel } = await import("../../app/server/queries/ttft");
    const { queryDashboardSpans } = await import(
      "../../app/server/queries/span_projection"
    );
    const querySpans = vi.mocked(queryDashboardSpans);
    querySpans.mockClear();

    await getTtftByModel(
      fixtureFilters({
        range: "custom",
        from: "2026-05-10T09:50:00Z",
        to: "2026-05-10T10:30:00Z",
      }),
    );

    const params = querySpans.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(params.from).toBe("2026-05-10T09:50:00Z");
    expect(params.to).toBe("2026-05-10T10:30:00Z");
  });
});
