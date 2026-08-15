import { describe, expect, test } from "vitest";

import {
  buildProjectionWhere,
  invokeAgentParentJoin,
  resolvedAgentNameExpr,
  resolvedAgentNameFromParentExpr,
  resolvedRequestModelExpr,
  resolvedResponseModelExpr,
} from "../../app/server/filters";
import { FiltersSchema, type Filters } from "../../app/lib/types";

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

describe("resolved model / agent SQL", () => {
  test("fills an empty request or response model from the other side", () => {
    expect(resolvedRequestModelExpr()).toContain("nullIf(request_model, '')");
    expect(resolvedRequestModelExpr()).toContain("nullIf(response_model, '')");
    expect(resolvedRequestModelExpr()).toContain("^chat ");
    expect(resolvedResponseModelExpr()).toContain("nullIf(response_model, '')");
    expect(resolvedResponseModelExpr()).toContain("nullIf(request_model, '')");
  });

  test("inherits agent name from invoke_agent parent span", () => {
    expect(resolvedAgentNameExpr()).not.toMatch(/, ''\)$/);
    const expr = resolvedAgentNameFromParentExpr();
    expect(expr).toContain("agent_parent.agent_name");
    expect(expr).toContain("^invoke_agent ");
    expect(invokeAgentParentJoin("ghcp_dashboard_spans")).toContain(
      "LEFT JOIN",
    );
    expect(invokeAgentParentJoin("ghcp_dashboard_spans")).toContain(
      "parent_span_id",
    );
  });
});

describe("buildProjectionWhere — agents filter", () => {
  test("matches attribute, invoke_agent span name, and child chats", () => {
    const { where, params } = buildProjectionWhere(
      fixtureFilters({ agents: ["code-review", "bug-finder"] }),
    );

    expect(where).toContain("agent_name IN {agents:Array(String)}");
    expect(where).toContain("span_name IN {agent_spans:Array(String)}");
    expect(where).toContain("parent_span_id");
    expect(params).toMatchObject({
      agents: ["code-review", "bug-finder"],
      agent_spans: ["invoke_agent code-review", "invoke_agent bug-finder"],
    });
  });
});

describe("buildProjectionWhere — developers filter", () => {
  test("adds the developer IN clause and param when developers are set", () => {
    const { where, params } = buildProjectionWhere(
      fixtureFilters({ developers: ["alice", "bob"] }),
    );

    expect(where).toContain("developer IN {developers:Array(String)}");
    expect(params).toMatchObject({ developers: ["alice", "bob"] });
  });

  test("omits the developer clause when developers is empty", () => {
    const { where, params } = buildProjectionWhere(fixtureFilters({ developers: [] }));

    expect(where).not.toContain("developer IN");
    expect(params).not.toHaveProperty("developers");
  });
});
