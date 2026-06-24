import { describe, expect, test, vi } from "vitest";

import { FiltersSchema, type Filters } from "../../app/lib/types";

// Stub queryDashboardSpans so we can capture the generated SQL + params and
// return fixture rows without hitting ClickHouse. Mirrors calls-query.test.ts.
vi.mock("../../app/server/queries/span_projection", async () => {
  const actual = await vi.importActual<typeof import("../../app/server/queries/span_projection")>(
    "../../app/server/queries/span_projection",
  );
  return {
    ...actual,
    queryDashboardSpans: vi.fn(async () => [
      { developer: "alice", machines: 2, calls: 10, input: 1000, output: 500 },
      { developer: "(unattributed)", machines: 0, calls: 3, input: 120, output: 40 },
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

describe("clickhouse by-developer query", () => {
  test("maps rows to typed DeveloperRow and builds the aggregation SQL", async () => {
    const { getByDeveloper } = await import("../../app/server/queries/by_developer");
    const { queryDashboardSpans } = await import("../../app/server/queries/span_projection");
    const querySpans = vi.mocked(queryDashboardSpans);
    querySpans.mockClear();

    const rows = await getByDeveloper(fixtureFilters());

    expect(rows).toEqual([
      { developer: "alice", machines: 2, calls: 10, input: 1000, output: 500 },
      { developer: "(unattributed)", machines: 0, calls: 3, input: 120, output: 40 },
    ]);
    // Numbers stay numbers; the synthetic row passes through.
    for (const r of rows) {
      expect(typeof r.developer).toBe("string");
      expect(typeof r.machines).toBe("number");
      expect(typeof r.calls).toBe("number");
      expect(typeof r.input).toBe("number");
      expect(typeof r.output).toBe("number");
    }
    expect(rows[1]?.developer).toBe("(unattributed)");

    expect(querySpans).toHaveBeenCalledTimes(1);
    const sql = String(querySpans.mock.calls[0]?.[0] ?? "");
    expect(sql).toContain("coalesce(nullIf(developer, ''), '(unattributed)') AS developer");
    expect(sql).toContain("uniqExactIf(machine, machine != '')");
    expect(sql).toContain("GROUP BY developer");
    // chat / invoke_agent span filter is appended.
    expect(sql).toContain("startsWith(span_name, 'chat')");
    expect(sql).toContain("startsWith(span_name, 'invoke_agent')");
  });

  test("applies the developer filter clause + param when developers are set", async () => {
    const { getByDeveloper } = await import("../../app/server/queries/by_developer");
    const { queryDashboardSpans } = await import("../../app/server/queries/span_projection");
    const querySpans = vi.mocked(queryDashboardSpans);
    querySpans.mockClear();

    await getByDeveloper(fixtureFilters({ developers: ["alice"] }));

    expect(querySpans).toHaveBeenCalledTimes(1);
    const sql = String(querySpans.mock.calls[0]?.[0] ?? "");
    expect(sql).toContain("developer IN {developers:Array(String)}");

    const params = querySpans.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(params).toMatchObject({ developers: ["alice"] });
  });
});
