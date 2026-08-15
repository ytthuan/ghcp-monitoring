import { command, query } from "../clickhouse";

export const DASHBOARD_SPANS_TABLE = "ghcp_dashboard_spans";
const DASHBOARD_SPANS_MV = "ghcp_dashboard_spans_mv";
const RAW_TRACES_TABLE = "otel_traces";
const BACKFILL_CHUNK_HOURS = 6;

export const CHAT_SPAN_SQL = "startsWith(span_name, 'chat')";
export const TOOL_SPAN_SQL =
  "(tool_name != '' OR startsWith(span_name, 'execute_tool '))";

let ready = false;
// Tracks whether the one-time schema-migration probes have run. Kept separate
// from `ready` because when `otel_traces` does not exist yet we must keep
// re-probing for it (so the materialized view gets created once telemetry
// starts arriving) WITHOUT re-running the migration checks on every query.
let migrationChecked = false;
let ensureInFlight: Promise<void> | null = null;

function retentionDays(): number {
  const parsed = Number(process.env.RETENTION_DAYS ?? "90");
  if (!Number.isFinite(parsed) || parsed < 1) return 90;
  return Math.floor(parsed);
}

function chDateToIso(value: string | null | undefined): string | null {
  if (!value || value.startsWith("1970-01-01")) return null;
  return new Date(value.replace(" ", "T") + "Z").toISOString();
}

function timingMsExpr(key: string): string {
  return `
    if(
      isNull(toFloat64OrNull(nullIf(SpanAttributes['${key}'], ''))),
      CAST(NULL, 'Nullable(Float64)'),
      if(
        assumeNotNull(toFloat64OrNull(nullIf(SpanAttributes['${key}'], ''))) > 30,
        assumeNotNull(toFloat64OrNull(nullIf(SpanAttributes['${key}'], ''))),
        assumeNotNull(toFloat64OrNull(nullIf(SpanAttributes['${key}'], ''))) * 1000
      )
    )
  `;
}

function projectionSelect(where = ""): string {
  return `
    SELECT
      Timestamp AS timestamp,
      TraceId AS trace_id,
      SpanId AS span_id,
      ParentSpanId AS parent_span_id,
      SpanName AS span_name,
      ServiceName AS service_name,
      SpanKind AS span_kind,
      StatusCode AS status_code,
      StatusMessage AS status_message,
      toUInt64(Duration) AS duration_ns,
      SpanAttributes['gen_ai.request.model'] AS request_model,
      SpanAttributes['gen_ai.response.model'] AS response_model,
      toUInt64OrZero(SpanAttributes['gen_ai.usage.input_tokens']) AS input_tokens,
      toUInt64OrZero(SpanAttributes['gen_ai.usage.output_tokens']) AS output_tokens,
      toUInt64OrZero(SpanAttributes['gen_ai.usage.cache_read.input_tokens']) AS cache_read_tokens,
      toUInt64OrZero(SpanAttributes['gen_ai.usage.cache_creation.input_tokens']) AS cache_create_tokens,
      toUInt64OrZero(SpanAttributes['gen_ai.usage.reasoning.output_tokens']) AS reasoning_output_tokens,
      SpanAttributes['gen_ai.response.finish_reasons'] AS finish_reasons,
      coalesce(
        nullIf(SpanAttributes['gen_ai.agent.name'], ''),
        nullIf(replaceRegexpOne(SpanName, '^invoke_agent ', ''), SpanName),
        ''
      ) AS agent_name,
      SpanAttributes['copilot_chat.chat_session_id'] AS session_id,
      coalesce(
        nullIf(SpanAttributes['gen_ai.tool.name'], ''),
        nullIf(replaceRegexpOne(SpanName, '^execute_tool ', ''), SpanName),
        ''
      ) AS tool_name,
      ${timingMsExpr("copilot_chat.time_to_first_token")} AS ttft_ms,
      ${timingMsExpr("github.copilot.time_to_first_chunk")} AS first_chunk_ms,
      -- GitHub premium-request billing cost (AI Credits). May be absent on
      -- some spans, so keep a presence flag to report coverage honestly.
      toFloat64OrZero(SpanAttributes['github.copilot.cost']) AS copilot_cost,
      toUInt8(SpanAttributes['github.copilot.cost'] != '') AS copilot_cost_present,
      -- GitHub metered AI Units, reported as nano-AIU (AIU * 1e9). Stored raw as
      -- an integer; divide by 1e9 at query time. Presence flag mirrors
      -- copilot_cost so coverage can be reported honestly. Keep these two columns
      -- at the SAME position here and in createProjectionTable() — the MV and
      -- backfill INSERT map columns positionally.
      toUInt64OrZero(SpanAttributes['github.copilot.nano_aiu']) AS copilot_nano_aiu,
      toUInt8(SpanAttributes['github.copilot.nano_aiu'] != '') AS copilot_nano_aiu_present,
      ResourceAttributes['enduser.id'] AS developer,
      ResourceAttributes['host.name'] AS machine
    FROM ${RAW_TRACES_TABLE}
    ${where}
  `;
}

async function tableExists(table: string): Promise<boolean> {
  const rows = await query<{ exists: string | number }>(
    "SELECT count() AS exists FROM system.tables WHERE database = currentDatabase() AND name = {table:String}",
    { table },
  );
  return Number(rows[0]?.exists ?? 0) > 0;
}

async function columnExists(table: string, column: string): Promise<boolean> {
  const rows = await query<{ c: string | number }>(
    "SELECT count() AS c FROM system.columns WHERE database = currentDatabase() AND table = {table:String} AND name = {column:String}",
    { table, column },
  );
  return Number(rows[0]?.c ?? 0) > 0;
}

async function createProjectionTable(): Promise<void> {
  const ttlDays = retentionDays();
  await command(`
    CREATE TABLE IF NOT EXISTS ${DASHBOARD_SPANS_TABLE}
    (
      timestamp DateTime64(9, 'UTC'),
      trace_id String,
      span_id String,
      parent_span_id String,
      span_name LowCardinality(String),
      service_name LowCardinality(String),
      span_kind LowCardinality(String),
      status_code LowCardinality(String),
      status_message String,
      duration_ns UInt64,
      request_model String,
      response_model String,
      input_tokens UInt64,
      output_tokens UInt64,
      cache_read_tokens UInt64,
      cache_create_tokens UInt64,
      reasoning_output_tokens UInt64,
      finish_reasons String,
      agent_name String,
      session_id String,
      tool_name String,
      ttft_ms Nullable(Float64),
      first_chunk_ms Nullable(Float64),
      copilot_cost Float64,
      copilot_cost_present UInt8,
      copilot_nano_aiu UInt64,
      copilot_nano_aiu_present UInt8,
      developer String,
      machine String
    )
    ENGINE = MergeTree
    PARTITION BY toYYYYMM(timestamp)
    ORDER BY (timestamp, trace_id, span_id)
    TTL timestamp + INTERVAL ${ttlDays} DAY
  `);
}

async function createProjectionView(): Promise<void> {
  await command(`
    CREATE MATERIALIZED VIEW IF NOT EXISTS ${DASHBOARD_SPANS_MV}
    TO ${DASHBOARD_SPANS_TABLE}
    AS
    ${projectionSelect()}
  `);
}

async function backfillProjection(): Promise<void> {
  const days = retentionDays();
  // Compare row counts INSIDE the projection's retention window, not absolute
  // totals. The projection TTLs at RETENTION_DAYS while the collector's
  // otel_traces TTL is configured independently (config/otelcol-copilot.yaml).
  // Whenever the raw table retains more history than the projection, an
  // absolute `projected_rows >= source_rows` comparison can never be satisfied,
  // and every cold start re-runs the full chunked backfill — hundreds of
  // sequential anti-joined INSERTs that insert nothing while blocking the first
  // page load behind bootstrap().
  const counts = await query<{
    source_rows: string | number;
    projected_rows: string | number;
    min_ts: string;
    max_ts: string;
  }>(
    `
    SELECT
      (SELECT count() FROM ${RAW_TRACES_TABLE}
        WHERE Timestamp >= now() - INTERVAL {days:UInt32} DAY) AS source_rows,
      (SELECT count() FROM ${DASHBOARD_SPANS_TABLE}
        WHERE timestamp >= now() - INTERVAL {days:UInt32} DAY) AS projected_rows,
      toString((SELECT max(Timestamp) FROM ${RAW_TRACES_TABLE})) AS max_ts,
      toString(greatest(
        (SELECT min(Timestamp) FROM ${RAW_TRACES_TABLE}),
        toDateTime64(now() - INTERVAL {days:UInt32} DAY, 9, 'UTC')
      )) AS min_ts
  `,
    { days },
  );
  const meta = counts[0];
  if (!meta || Number(meta.projected_rows ?? 0) >= Number(meta.source_rows ?? 0)) {
    return;
  }

  // Backfilling rows older than the projection's TTL is pointless — they would
  // be dropped on the next merge — so the cursor starts at the retention edge.
  const minIso = chDateToIso(meta.min_ts);
  const maxIso = chDateToIso(meta.max_ts);
  if (!minIso || !maxIso) return;

  let cursor = new Date(minIso);
  const end = new Date(maxIso);
  while (cursor <= end) {
    const next = new Date(
      Math.min(
        cursor.getTime() + BACKFILL_CHUNK_HOURS * 60 * 60 * 1000,
        end.getTime() + 1,
      ),
    );
    await command(
      `
      INSERT INTO ${DASHBOARD_SPANS_TABLE}
      ${projectionSelect(`
        WHERE Timestamp >= parseDateTime64BestEffort({from:String})
          AND Timestamp < parseDateTime64BestEffort({to:String})
          AND (TraceId, SpanId) NOT IN (
            SELECT trace_id, span_id FROM ${DASHBOARD_SPANS_TABLE}
            WHERE timestamp >= parseDateTime64BestEffort({from:String})
              AND timestamp < parseDateTime64BestEffort({to:String})
          )
      `)}
      SETTINGS max_threads = 1, max_block_size = 32
    `,
      { from: cursor.toISOString(), to: next.toISOString() },
    );
    cursor = next;
  }
}

export async function ensureSpanProjection(): Promise<void> {
  if (ready) return;
  if (ensureInFlight) return ensureInFlight;

  ensureInFlight = (async () => {
    // Schema migration: if the projection predates the copilot_cost, the
    // copilot_nano_aiu, or the developer/machine columns, rebuild it from
    // scratch. otel_traces is the complete source (same 90d TTL + identical min
    // timestamp), so the drop+rebuild loses no data and backfills the new
    // columns for every historical row losslessly — pre-wiring rows simply get
    // empty developer/machine (correct, they were never attributed). Dropping
    // the MV and table together avoids a stale MV definition.
    //
    // These probes only ever change the answer once per process, so they run a
    // single time. Before this guard, a stack whose otel_traces table did not
    // exist yet never latched `ready` and therefore re-ran all four probes on
    // every single query — roughly 85 extra round trips per overview page load,
    // on the documented first-run path.
    if (!migrationChecked) {
      if (
        (await tableExists(DASHBOARD_SPANS_TABLE)) &&
        (!(await columnExists(DASHBOARD_SPANS_TABLE, "copilot_cost")) ||
          !(await columnExists(DASHBOARD_SPANS_TABLE, "copilot_nano_aiu")) ||
          !(await columnExists(DASHBOARD_SPANS_TABLE, "developer")))
      ) {
        await command(`DROP VIEW IF EXISTS ${DASHBOARD_SPANS_MV}`);
        await command(`DROP TABLE IF EXISTS ${DASHBOARD_SPANS_TABLE}`);
      }
      migrationChecked = true;
    }
    // Deliberately NOT behind the guard: it is a single idempotent statement,
    // and re-issuing it is what lets a dashboard survive its ClickHouse
    // database being wiped out from under it. Skipping it would leave
    // createProjectionView() below pointing a materialized view at a table that
    // no longer exists once telemetry resumes.
    await createProjectionTable();
    if (!(await tableExists(RAW_TRACES_TABLE))) return;
    await createProjectionView();
    await backfillProjection();
    ready = true;
  })().finally(() => {
    ensureInFlight = null;
  });

  return ensureInFlight;
}

export async function queryDashboardSpans<T>(
  q: string,
  params: Record<string, unknown> = {},
): Promise<T[]> {
  await ensureSpanProjection();
  return query<T>(q, params);
}
