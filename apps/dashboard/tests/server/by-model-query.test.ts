import { describe, expect, test, vi } from "vitest";

import { FiltersSchema, type Filters } from "../../app/lib/types";

vi.mock("../../app/server/queries/span_projection", async () => {
  const actual = await vi.importActual<
    typeof import("../../app/server/queries/span_projection")
  >("../../app/server/queries/span_projection");
  return {
    ...actual,
    queryDashboardSpans: vi.fn(async () => [
      {
        request_model: "claude-opus-5",
        response_model: "claude-opus-5",
        input: 10,
        output: 4,
        cache_read: 1,
        cache_create: 0,
        calls: 3,
        total_duration_ns: 1_000,
        nano_aiu: 0,
        copilot_cost: 0,
      },
    ]),
  };
});

function fixtureFilters(overrides: Partial<Filters> = {}) {
  return FiltersSchema.parse({
    range: "custom",
    from: "2026-05-10T09:50:00Z",
    to: "2026-05-10T10:30:00Z",
    models: [],
    agents: [],
    developers: [],
    granularity: "1h",
    ...overrides,
  });
}

describe("getByModel", () => {
  test("falls back across request/response model and drops leftover unknown pairs", async () => {
    const { getByModel } = await import("../../app/server/queries/by_model");
    const { queryDashboardSpans } = await import(
      "../../app/server/queries/span_projection"
    );
    const querySpans = vi.mocked(queryDashboardSpans);
    querySpans.mockClear();

    const rows = await getByModel(fixtureFilters());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.request_model).toBe("claude-opus-5");

    const sql = String(querySpans.mock.calls[0]?.[0] ?? "");
    expect(sql).toContain("nullIf(request_model, '')");
    expect(sql).toContain("nullIf(response_model, '')");
    expect(sql).toContain("HAVING request_model != 'unknown' OR response_model != 'unknown'");
  });
});
