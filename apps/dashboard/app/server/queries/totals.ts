import { buildProjectionWhere } from "../filters";
import {
  CHAT_SPAN_SQL,
  DASHBOARD_SPANS_TABLE,
  queryDashboardSpans,
} from "./span_projection";
import type { Filters, TotalsRow } from "../../lib/types";

export async function getTotals(filters: Filters): Promise<TotalsRow> {
  const { where, params } = buildProjectionWhere(filters);
  // Token/cost KPIs use chat spans as the billable source of truth. invoke_agent
  // wrappers can repeat child chat token usage, but still carry session ids.
  const sql = `
    SELECT
      toUInt64(sumIf(input_tokens, ${CHAT_SPAN_SQL}))        AS input,
      toUInt64(sumIf(output_tokens, ${CHAT_SPAN_SQL}))       AS output,
      toUInt64(sumIf(cache_read_tokens, ${CHAT_SPAN_SQL}))   AS cache_read,
      toUInt64(sumIf(cache_create_tokens, ${CHAT_SPAN_SQL})) AS cache_create,
      toUInt64(countIf(${CHAT_SPAN_SQL})) AS calls,
      sumIf(copilot_cost, ${CHAT_SPAN_SQL}) AS copilot_cost,
      toUInt64(countIf(${CHAT_SPAN_SQL} AND copilot_cost_present = 1)) AS copilot_cost_calls,
      -- Metered AI Units: sum raw nano-AIU (UInt64, exact) and divide by 1e9 in
      -- JS. Chat-only, so agent wrappers don't double-count.
      toUInt64(sumIf(copilot_nano_aiu, ${CHAT_SPAN_SQL})) AS nano_aiu,
      toUInt64(countIf(${CHAT_SPAN_SQL} AND copilot_nano_aiu_present = 1)) AS aiu_calls,
      -- invoke_agent wrapper token sums (excluded from the chat-only totals) so
      -- the UI can reconcile the de-duplicated headline against the gross number.
      toUInt64(sumIf(input_tokens, startsWith(span_name, 'invoke_agent')))        AS agent_input,
      toUInt64(sumIf(output_tokens, startsWith(span_name, 'invoke_agent')))       AS agent_output,
      toUInt64(sumIf(cache_read_tokens, startsWith(span_name, 'invoke_agent')))   AS agent_cache_read,
      toUInt64(sumIf(cache_create_tokens, startsWith(span_name, 'invoke_agent'))) AS agent_cache_create,
      toUInt64(uniqExact(session_id)) AS sessions
    FROM ${DASHBOARD_SPANS_TABLE}
    ${where}
      ${where ? "AND" : "WHERE"} (${CHAT_SPAN_SQL} OR startsWith(span_name, 'invoke_agent'))
  `;
  const rows = await queryDashboardSpans<Record<string, string | number>>(sql, params);
  const r = rows[0] ?? {};
  return {
    input: Number(r.input ?? 0),
    output: Number(r.output ?? 0),
    cache_read: Number(r.cache_read ?? 0),
    cache_create: Number(r.cache_create ?? 0),
    calls: Number(r.calls ?? 0),
    sessions: Number(r.sessions ?? 0),
    copilot_cost: Number(r.copilot_cost ?? 0),
    copilot_cost_calls: Number(r.copilot_cost_calls ?? 0),
    aiu: Number(r.nano_aiu ?? 0) / 1e9,
    aiu_calls: Number(r.aiu_calls ?? 0),
    agent_input: Number(r.agent_input ?? 0),
    agent_output: Number(r.agent_output ?? 0),
    agent_cache_read: Number(r.agent_cache_read ?? 0),
    agent_cache_create: Number(r.agent_cache_create ?? 0),
  };
}
