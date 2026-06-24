import { describe, expect, test } from "vitest";

import { buildProjectionWhere } from "../../app/server/filters";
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
