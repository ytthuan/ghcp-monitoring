import { buildProjectionWhere, normalizeModelExpr } from "../filters";
import type { Filters, LatencyRow } from "../../lib/types";
import {
  CHAT_SPAN_SQL,
  DASHBOARD_SPANS_TABLE,
  queryDashboardSpans,
} from "./span_projection";

interface TtftRow {
  model: string;
  count: number | string;
  p50_ms: number | string | null;
  p90_ms: number | string | null;
  p99_ms: number | string | null;
}

/**
 * Per-model TTFT quantiles for the `/ttft` detail page, derived from the exact
 * `copilot_chat.time_to_first_token` span attribute (projected as `ttft_ms`).
 *
 * This is the same signal the overview tile reads, so the two surfaces stay
 * consistent. We deliberately do NOT use the `copilot_chat.time_to_first_token`
 * histogram metric: it is cumulative (awkward to window) and its coarse buckets
 * (first bucket spans 0–5 s) give far less accurate quantiles than the exact
 * per-call attribute, with no extra coverage when traces aren't sampled.
 *
 * Returns an empty array when no chat span in range carries the attribute — the
 * route renders an EmptyState.
 */
export async function getTtftByModel(filters: Filters): Promise<LatencyRow[]> {
  const { where, params } = buildProjectionWhere(filters);
  const whereAnd = where ? "AND" : "WHERE";
  const modelExpr = normalizeModelExpr(
    "coalesce(nullIf(response_model, ''), nullIf(request_model, ''), 'unknown')",
  );
  const sql = `
    SELECT
      ${modelExpr}             AS model,
      toUInt64(count())        AS count,
      quantile(0.50)(ttft_ms)  AS p50_ms,
      quantile(0.90)(ttft_ms)  AS p90_ms,
      quantile(0.99)(ttft_ms)  AS p99_ms
    FROM ${DASHBOARD_SPANS_TABLE}
    ${where}
      ${whereAnd} ${CHAT_SPAN_SQL}
      AND ttft_ms IS NOT NULL
    GROUP BY model
    ORDER BY count DESC
    LIMIT 25
  `;
  try {
    const rows = await queryDashboardSpans<TtftRow>(sql, params);
    return rows.map((r) => ({
      model: r.model || "unknown",
      p50_ms: Number(r.p50_ms ?? 0),
      p90_ms: Number(r.p90_ms ?? 0),
      p99_ms: Number(r.p99_ms ?? 0),
      count: Number(r.count ?? 0),
    }));
  } catch {
    return [];
  }
}
