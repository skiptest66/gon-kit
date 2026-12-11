# Aggregation for dashboards and reports (1e7–1e8+ rows)

## Storage layout
- **Parquet + DuckDB:** partition by time (`COPY (...) TO 'facts' (FORMAT parquet, PARTITION_BY (year, month))`), read with `read_parquet('facts/**/*.parquet', hive_partitioning = true)`. Sort rows by the most common filter columns before writing, which makes row-group min/max pruning work.
- **ClickHouse:** `MergeTree` with `PARTITION BY toYYYYMM(ts)` and `ORDER BY (low-cardinality dims…, ts)`. Put the columns users filter on first in ORDER BY.
- **Postgres:** declarative partitioning by month for big append-only facts. A BRIN index on the time column is tiny and enough for range scans.

## Rollups: the main lever
Users ask for quarter and year. Don't scan 1e8 rows for that on every request.
1. Build a **daily rollup** keyed by `(day, dims…)` with **additive** measures only: `sum_x`, `count`, `sum_x2` (for variance) and so on.
2. Quarter and year come from the daily rollup: `date_trunc('quarter', day)` in DuckDB/Postgres, `toStartOfQuarter(day)` in ClickHouse. That is about 365× fewer rows than the facts.
3. **Non-additive measures:**
   - Average = `sum / count`, computed at read time. Never average averages.
   - Distinct counts can't be summed across days. Store mergeable sketches (ClickHouse `uniqState` in `AggregatingMergeTree`, read with `uniqMerge`) or compute from the base table with a time filter.
   - Percentiles: `quantilesTDigestState` / `quantilesTDigestMerge` in ClickHouse, or compute on the base with a time filter.
4. **Refresh incrementally** by partition. Recompute the last N days on each run to absorb late data. In ClickHouse use a materialized view `TO rollup_daily` on insert. In Postgres, a rollup table rebuilt per day beats `REFRESH MATERIALIZED VIEW` on a huge view (`CONCURRENTLY` needs a unique index and still recomputes everything).
5. **Aggregate awareness:** the query layer sends a request to the rollup when the requested grain is ≥ the rollup grain and every requested dimension exists in the rollup; otherwise to the base table.

## Query rules
- Select only needed columns; filter on partition and sort keys first; push `GROUP BY` into the engine.
- Every API query has a time range and a LIMIT, or a GROUP BY whose result size is bounded.
- Pagination: keyset (`WHERE (k1, k2) > ($1, $2) ORDER BY k1, k2 LIMIT n`), not `OFFSET` on large results.
- Top-N with "Other": compute the top N in SQL, then sum the rest in one more aggregate. Don't send everything to the client.
- Time series for charts: bucket so each series has ≤ ~2k points (`date_trunc` or `time_bucket`); downsample line charts with LTTB if needed.

## Serving
- Response shape: columnar, e.g. `{ "columns": [{"name","type"}], "data": [[...], ...], "meta": {"rows", "truncated", "source", "ms"} }`. For very large results, Arrow IPC.
- Cache by hash(normalized query + data version). Bump the data version when a refresh finishes, so the cache never serves stale numbers and never needs TTL guessing.
- Heavy exports: async job → file (CSV/Parquet) in object storage → link. Never stream 1e7 rows through the dashboard API.

## Measuring
- DuckDB: `EXPLAIN ANALYZE <query>`; `SET threads = …` for tests.
- Postgres: `EXPLAIN (ANALYZE, BUFFERS)`.
- ClickHouse: `system.query_log` (read_rows, read_bytes, query_duration_ms), `EXPLAIN indexes = 1`.
Record before/after numbers in the PR or decision file.
