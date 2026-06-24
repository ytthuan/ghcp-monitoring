import { buildProjectionWhere } from "../filters";
import {
  CHAT_SPAN_SQL,
  DASHBOARD_SPANS_TABLE,
  queryDashboardSpans,
} from "./span_projection";
import type { DeveloperRow, Filters } from "../../lib/types";

export async function getByDeveloper(filters: Filters): Promise<DeveloperRow[]> {
  const { where, params } = buildProjectionWhere(filters);
  const sql = `
    SELECT
      coalesce(nullIf(developer, ''), '(unattributed)') AS developer,
      toUInt64(uniqExactIf(machine, machine != '')) AS machines,
      toUInt64(count()) AS calls,
      toUInt64(sum(input_tokens))  AS input,
      toUInt64(sum(output_tokens)) AS output
    FROM ${DASHBOARD_SPANS_TABLE}
    ${where}
      ${where ? "AND" : "WHERE"} (${CHAT_SPAN_SQL} OR startsWith(span_name, 'invoke_agent'))
    GROUP BY developer
    ORDER BY input + output DESC
    LIMIT 50
  `;
  const rows = await queryDashboardSpans<Record<string, string | number>>(sql, params);
  return rows.map((r) => ({
    developer: String(r.developer),
    machines: Number(r.machines ?? 0),
    calls: Number(r.calls ?? 0),
    input: Number(r.input ?? 0),
    output: Number(r.output ?? 0),
  }));
}
