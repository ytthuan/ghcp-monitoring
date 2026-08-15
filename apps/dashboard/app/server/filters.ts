/**
 * Translate route search-params filter state into a parameterized SQL fragment.
 * All user-controlled values are passed through ClickHouse query params — never
 * concatenated into the SQL string.
 */
import type { Filters } from "../lib/types";

export interface SqlFragment {
  where: string;
  params: Record<string, unknown>;
}

/**
 * Strips the Copilot internal `-1m-internal` (or `_1m-internal`) suffix from
 * a model name. Wrap this around any SQL expression that yields a model name,
 * so aggregations merge variants and display strings are clean.
 *
 * Mirror of `normalizeModelName` in `./pricing.ts` — keep the patterns in sync.
 */
export const MODEL_NORMALIZE_REGEX = "(?i)[-_]1m[-_]internal$";
export function normalizeModelExpr(expr: string): string {
  return `replaceRegexpOne(${expr}, '${MODEL_NORMALIZE_REGEX}', '')`;
}

/** Model suffix on `chat <model>` span names. No match → NULL. */
export function modelFromChatSpanExpr(spanCol = "span_name"): string {
  return `nullIf(replaceRegexpOne(${spanCol}, '^chat ', ''), ${spanCol})`;
}

/**
 * Request model, falling back to response model then `chat <model>` span name.
 * One known side is enough — never emit `unknown` when the other side is set.
 */
export function resolvedRequestModelExpr(
  req = "request_model",
  resp = "response_model",
  span = "span_name",
): string {
  return normalizeModelExpr(
    `coalesce(nullIf(${req}, ''), nullIf(${resp}, ''), ${modelFromChatSpanExpr(span)}, 'unknown')`,
  );
}

/**
 * Response model, falling back to request model then `chat <model>` span name.
 */
export function resolvedResponseModelExpr(
  req = "request_model",
  resp = "response_model",
  span = "span_name",
): string {
  return normalizeModelExpr(
    `coalesce(nullIf(${resp}, ''), nullIf(${req}, ''), ${modelFromChatSpanExpr(span)}, 'unknown')`,
  );
}

/** Single model identity: response, else request, else span name. */
export function resolvedModelExpr(
  req = "request_model",
  resp = "response_model",
  span = "span_name",
): string {
  return resolvedResponseModelExpr(req, resp, span);
}

/** Agent suffix on `invoke_agent <name>` span names. No match → NULL. */
export function agentFromInvokeSpanExpr(spanCol: string): string {
  return `nullIf(replaceRegexpOne(${spanCol}, '^invoke_agent ', ''), ${spanCol})`;
}

/** SDK wrapper stamped on chat spans — not a user-facing agent. */
export const INTERNAL_AGENT_NAMES = ["copilotLanguageModelWrapper"] as const;

export function isDisplayableAgentSql(expr: string): string {
  const blocked = INTERNAL_AGENT_NAMES.map((name) => `${expr} != '${name}'`).join(
    " AND ",
  );
  return `${expr} != '' AND ${blocked}`;
}

export function resolvedAgentNameExpr(
  agentCol = "agent_name",
  spanCol = "span_name",
): string {
  // No trailing '' — empty must stay NULL so an outer coalesce can inherit
  // from the parent invoke_agent span.
  return `coalesce(nullIf(${agentCol}, ''), ${agentFromInvokeSpanExpr(spanCol)})`;
}

/**
 * Chat spans almost never carry `gen_ai.agent.name`. Named subagents live on
 * the parent `invoke_agent <name>` span — inherit that before giving up.
 */
export function resolvedAgentNameFromParentExpr(
  parent = "agent_parent",
): string {
  return `coalesce(
      ${resolvedAgentNameExpr("agent_name", "span_name")},
      nullIf(${parent}.agent_name, ''),
      ${agentFromInvokeSpanExpr(`${parent}.span_name`)},
      ''
    )`;
}

export function invokeAgentParentJoin(
  table: string,
  parent = "agent_parent",
): string {
  return `LEFT JOIN (
      SELECT trace_id, span_id, agent_name, span_name
      FROM ${table}
      WHERE startsWith(span_name, 'invoke_agent')
    ) AS ${parent} ON ${parent}.trace_id = ${table}.trace_id AND ${parent}.span_id = ${table}.parent_span_id`;
}

function agentFilterClause(
  opts: {
    agentExpr: string;
    spanExpr: string;
    traceExpr: string;
    parentExpr: string;
    lookupFrom: string;
    lookupAgentExpr: string;
    lookupSpanExpr: string;
    lookupTraceExpr: string;
    lookupSpanIdExpr: string;
  },
): string {
  return `(
    ${opts.agentExpr} IN {agents:Array(String)}
    OR ${opts.spanExpr} IN {agent_spans:Array(String)}
    OR (${opts.traceExpr}, ${opts.parentExpr}) IN (
      SELECT ${opts.lookupTraceExpr}, ${opts.lookupSpanIdExpr}
      FROM ${opts.lookupFrom}
      WHERE ${opts.lookupAgentExpr} IN {agents:Array(String)}
         OR ${opts.lookupSpanExpr} IN {agent_spans:Array(String)}
    )
  )`;
}

const RANGE_TO_SECONDS: Record<string, number> = {
  "1h": 3_600,
  "6h": 21_600,
  "24h": 86_400,
  "7d": 604_800,
  "30d": 2_592_000,
};

/**
 * Build a WHERE fragment for `otel_traces` queries.
 *
 * @param tsColumn name of the timestamp column (default `Timestamp`).
 * @param attrColumn name of the attributes map column (default `SpanAttributes`).
 */
export function buildWhere(
  filters: Filters,
  opts: { tsColumn?: string; attrColumn?: string } = {},
): SqlFragment {
  const ts = opts.tsColumn ?? "Timestamp";
  const attr = opts.attrColumn ?? "SpanAttributes";
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};

  if (filters.range === "custom" && filters.from && filters.to) {
    clauses.push(`${ts} BETWEEN parseDateTime64BestEffort({from:String}) AND parseDateTime64BestEffort({to:String})`);
    params.from = filters.from;
    params.to = filters.to;
  } else {
    const seconds = RANGE_TO_SECONDS[filters.range] ?? RANGE_TO_SECONDS["24h"]!;
    clauses.push(`${ts} >= now() - INTERVAL {seconds:UInt32} SECOND`);
    params.seconds = seconds;
  }

  if (filters.models.length > 0) {
    clauses.push(
      `(${normalizeModelExpr(`${attr}['gen_ai.request.model']`)} IN {models:Array(String)} OR ${normalizeModelExpr(`${attr}['gen_ai.response.model']`)} IN {models:Array(String)})`,
    );
    params.models = filters.models;
  }

  if (filters.agents.length > 0) {
    params.agents = filters.agents;
    params.agent_spans = filters.agents.map((name) => `invoke_agent ${name}`);
    clauses.push(
      agentFilterClause({
        agentExpr: `${attr}['gen_ai.agent.name']`,
        spanExpr: "SpanName",
        traceExpr: "TraceId",
        parentExpr: "ParentSpanId",
        lookupFrom: "otel_traces",
        lookupAgentExpr: `${attr}['gen_ai.agent.name']`,
        lookupSpanExpr: "SpanName",
        lookupTraceExpr: "TraceId",
        lookupSpanIdExpr: "SpanId",
      }),
    );
  }

  return {
    where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "",
    params,
  };
}

export function buildProjectionWhere(
  filters: Filters,
  opts: { tsColumn?: string } = {},
): SqlFragment {
  const ts = opts.tsColumn ?? "timestamp";
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};

  if (filters.range === "custom" && filters.from && filters.to) {
    clauses.push(`${ts} BETWEEN parseDateTime64BestEffort({from:String}) AND parseDateTime64BestEffort({to:String})`);
    params.from = filters.from;
    params.to = filters.to;
  } else {
    const seconds = RANGE_TO_SECONDS[filters.range] ?? RANGE_TO_SECONDS["24h"]!;
    clauses.push(`${ts} >= now() - INTERVAL {seconds:UInt32} SECOND`);
    params.seconds = seconds;
  }

  if (filters.models.length > 0) {
    clauses.push(
      `(${normalizeModelExpr("request_model")} IN {models:Array(String)} OR ${normalizeModelExpr("response_model")} IN {models:Array(String)})`,
    );
    params.models = filters.models;
  }

  if (filters.agents.length > 0) {
    params.agents = filters.agents;
    params.agent_spans = filters.agents.map((name) => `invoke_agent ${name}`);
    clauses.push(
      agentFilterClause({
        agentExpr: "agent_name",
        spanExpr: "span_name",
        traceExpr: "trace_id",
        parentExpr: "parent_span_id",
        lookupFrom: "ghcp_dashboard_spans",
        lookupAgentExpr: "agent_name",
        lookupSpanExpr: "span_name",
        lookupTraceExpr: "trace_id",
        lookupSpanIdExpr: "span_id",
      }),
    );
  }

  if (filters.developers.length > 0) {
    clauses.push("developer IN {developers:Array(String)}");
    params.developers = filters.developers;
  }

  return {
    where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "",
    params,
  };
}

/**
 * Map UI granularity to a ClickHouse `toStartOf*` expression for a column name.
 */
export function bucketExpr(
  granularity: Filters["granularity"],
  column = "Timestamp",
): string {
  switch (granularity) {
    case "5m":
      return `toStartOfInterval(${column}, INTERVAL 5 MINUTE)`;
    case "1d":
      return `toStartOfDay(${column})`;
    case "1h":
    default:
      return `toStartOfHour(${column})`;
  }
}
