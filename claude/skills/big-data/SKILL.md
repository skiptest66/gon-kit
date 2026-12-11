---
name: big-data
description: Use when building dashboards, summaries, reports or query APIs over large datasets (10^7–10^8 rows, grouped by quarter or year), when turning Excel tables, pivots or charts into live web views, or when designing an open API that lets users build their own dashboards and reports.
---
# Big data work

Pick the path, then read only that reference:
- Excel workbook → live web view: `references/excel-to-web.md`
- Dashboard, summary or report over large tables: `references/aggregation.md`
- Open API where users compose their own dashboards/reports: `references/query-api.md` (and aggregation.md for the storage side)

## Always
1. **Profile before designing.** Dispatch `data-prober` for schema, row counts, cardinalities and time range. Never guess column names or sizes.
2. **Aggregate in the engine.** The app and browser receive results, never raw rows. Budget: ≤5k points per chart series, ≤1k rows per table page.
3. **Set a latency budget and measure it.** Default dashboard query p95 < 1 s. Use `EXPLAIN ANALYZE` (DuckDB/Postgres) or `system.query_log` (ClickHouse) before and after a change.
4. **Golden numbers.** Every figure shown to users gets a test comparing it to a trusted value (an Excel cached value, or a reviewed SQL query on a fixed fixture).
5. **Keep raw data out of context.** Use LIMIT and aggregates in every exploratory query, and print ≤50 rows.

## Engine choice (default to the simplest that meets the budget)
| Situation | Use |
|---|---|
| Single service, ≤ ~1e9 rows in files, few concurrent users | DuckDB over Parquet (embedded) |
| Many concurrent dashboard users, continuous ingest, ≥1e8 rows | ClickHouse (MergeTree + rollups) |
| Data lives in Postgres and must stay there | Postgres rollup tables / materialized views; move heavy analytics out if p95 misses |

## Stack defaults
- Rust: `axum`; `duckdb` crate inside `tokio::task::spawn_blocking`; official `clickhouse` crate; `sqlx` for Postgres; Arrow (`arrow` crate) for large transfers.
- Node: Fastify with JSON-schema validation; `@duckdb/node-api`; `@clickhouse/client`.
- Frontend (React or Solid): ECharts for dashboards (line series `sampling: 'lttb'`), uPlot for dense time series, TanStack Table + Virtual for big tables.

## Excel inventory helper
`python3 ~/.claude/skills/big-data/scripts/xlsx_inventory.py FILE [--json] [--golden 12]` lists sheets, tables, pivots, charts with series ranges, formula stats and cached "golden" values. It uses the standard library only and never prints cell dumps.
