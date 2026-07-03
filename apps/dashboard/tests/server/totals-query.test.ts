import { describe, expect, test, vi } from "vitest";

import { FiltersSchema, type Filters } from "../../app/lib/types";

vi.mock("../../app/server/queries/span_projection", async () => {
  const actual = await vi.importActual<typeof import("../../app/server/queries/span_projection")>(
    "../../app/server/queries/span_projection",
  );
  return {
    ...actual,
    queryDashboardSpans: vi.fn(async () => [
      {
        input: 1_000,
        output: 500,
        cache_read: 200,
        cache_create: 20,
        calls: 4,
        sessions: 2,
        copilot_cost: 12.5,
        copilot_cost_calls: 3,
        nano_aiu: 12_345_678_901,
        aiu_calls: 3,
        agent_input: 900,
        agent_output: 450,
        agent_cache_read: 120,
        agent_cache_create: 12,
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

describe("clickhouse totals query", () => {
  test("maps metered AI Units and keeps chat token totals separate from agent wrappers", async () => {
    const { getTotals } = await import("../../app/server/queries/totals");
    const { queryDashboardSpans } = await import("../../app/server/queries/span_projection");
    const querySpans = vi.mocked(queryDashboardSpans);
    querySpans.mockClear();

    const totals = await getTotals(fixtureFilters());

    expect(totals).toMatchObject({
      input: 1_000,
      output: 500,
      cache_read: 200,
      cache_create: 20,
      calls: 4,
      sessions: 2,
      copilot_cost: 12.5,
      copilot_cost_calls: 3,
      aiu_calls: 3,
      agent_input: 900,
      agent_output: 450,
      agent_cache_read: 120,
      agent_cache_create: 12,
    });
    expect(totals.aiu).toBeCloseTo(12.345678901);

    expect(querySpans).toHaveBeenCalledTimes(1);
    const sql = String(querySpans.mock.calls[0]?.[0] ?? "");
    expect(sql).toContain("sumIf(input_tokens, startsWith(span_name, 'chat'))");
    expect(sql).toContain("sumIf(output_tokens, startsWith(span_name, 'chat'))");
    expect(sql).toContain("sumIf(cache_read_tokens, startsWith(span_name, 'chat'))");
    expect(sql).toContain("sumIf(cache_create_tokens, startsWith(span_name, 'chat'))");
    expect(sql).toContain("sumIf(copilot_nano_aiu, startsWith(span_name, 'chat'))");
    expect(sql).toContain("copilot_nano_aiu_present = 1");
    expect(sql).toContain("AS nano_aiu");
    expect(sql).toContain("sumIf(input_tokens, startsWith(span_name, 'invoke_agent'))");
    expect(sql).toContain("sumIf(output_tokens, startsWith(span_name, 'invoke_agent'))");
    expect(sql).toContain("sumIf(cache_read_tokens, startsWith(span_name, 'invoke_agent'))");
    expect(sql).toContain("sumIf(cache_create_tokens, startsWith(span_name, 'invoke_agent'))");
    expect(sql).toContain("(startsWith(span_name, 'chat') OR startsWith(span_name, 'invoke_agent'))");
  });
});
