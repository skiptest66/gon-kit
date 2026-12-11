# Open query API for user-built dashboards and reports

Goal: users compose their own charts, summaries and reports without writing SQL, and can't hurt the database.

## 1. Semantic layer (config, versioned)
For each dataset, define:
- **source**: base table plus optional rollups (with their grain and dimensions)
- **dimensions**: `id`, label, SQL expression, type (`string | number | time | bool`); for time, the allowed grains (`day, week, month, quarter, year`)
- **measures**: `id`, label, aggregate expression (`sum(amount)`, `sum(amount)/nullif(sum(qty),0)`), format, additive or not
- **filters allowed**, the **default time range**, the **max time range** without async
- **row-level security**: a predicate template filled from the caller's claims (e.g. `tenant_id = :tenant`)

Users only refer to ids. Identifiers in the SQL come from this config, never from the request.

## 2. Query DSL (JSON)
```json
{
  "dataset": "sales",
  "measures": ["revenue", "orders"],
  "dimensions": ["region"],
  "time": { "dimension": "order_date", "grain": "quarter", "from": "2024-01-01", "to": "2025-12-31" },
  "filters": [{ "field": "channel", "op": "in", "value": ["web", "app"] }],
  "sort": [{ "field": "revenue", "dir": "desc" }],
  "limit": 100
}
```
Ops: `eq, neq, in, not_in, gt, gte, lt, lte, between, contains, is_null`. Values always bound as parameters.

## 3. Compile, don't concatenate
validate against the semantic layer → choose source (rollup if grain and dims fit) → build SQL with a small builder that emits only whitelisted identifiers and `$n` parameters → add the RLS predicate → add LIMIT.
Unit-test the compiler with snapshot tests (DSL in, SQL + params out). That's where bugs and injections hide.

## 4. Guards
- Caps: ≤4 dimensions, ≤10 measures, limit ≤5k, a time range required on fact tables.
- Cost check before running: estimated rows from `EXPLAIN`. Above a threshold → reject with a clear message or switch to async.
- Statement timeout per query (e.g. 10 s), and a per-user concurrency limit.
- Async path: `POST /queries` → `202 {id}`; `GET /queries/{id}` → status/result; results cached by query hash + data version.

## 5. Endpoints
- `GET /datasets`, `GET /datasets/{id}`: metadata the builder UI needs (dimensions, measures, grains, filter options)
- `GET /datasets/{id}/values/{dimension}?q=`: filter suggestions, limited and cached
- `POST /query`: run the DSL; the response carries `meta.source` (rollup/base), `meta.ms`, `meta.truncated`
- `/dashboards` CRUD: a dashboard is a list of widgets; a widget is `{query, chart: {type, x, series, options}}`. Store the dataset version used.
- `/reports`: scheduled dashboard snapshots or exports (async jobs)
- Sharing: owner, viewers, and a public token that still applies RLS

## 6. Implementation notes
- Rust: `axum` + `serde` (DSL types as enums, so invalid ops fail to deserialize), the builder returns `(String, Vec<Param>)`; `sqlx` / `clickhouse` / `duckdb` (in `spawn_blocking`).
- Node: Fastify JSON schema for the DSL; same builder idea; `@clickhouse/client` query params or `@duckdb/node-api` prepared statements.
- Build this thin layer first. Reach for a full semantic-layer product (e.g. Cube) only when the DSL truly isn't enough.
