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
        resolved_agent: "code-review",
        input: 100,
        output: 20,
        calls: 4,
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

describe("getByAgent", () => {
  test("attributes chat tokens to the parent invoke_agent and drops unlabeled rows", async () => {
    const { getByAgent } = await import("../../app/server/queries/by_agent");
    const { queryDashboardSpans } = await import(
      "../../app/server/queries/span_projection"
    );
    const querySpans = vi.mocked(queryDashboardSpans);
    querySpans.mockClear();

    const rows = await getByAgent(fixtureFilters());
    expect(rows).toEqual([
      { agent_name: "code-review", input: 100, output: 20, calls: 4 },
    ]);

    const sql = String(querySpans.mock.calls[0]?.[0] ?? "");
    expect(sql).toContain("LEFT JOIN");
    expect(sql).toContain("agent_parent");
    expect(sql).toContain("HAVING");
    expect(sql).toContain("resolved_agent != ''");
    expect(sql).toContain("copilotLanguageModelWrapper");
    expect(sql).toContain("startsWith(span_name, 'chat')");
    expect(sql).not.toContain("'unknown'");
  });
});
