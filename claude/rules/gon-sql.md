---
paths:
  - "**/*.sql"
---
# SQL (gon-kit)
- Filter on partition and sort keys first; select only the columns you need.
- Quarter/year reports read from daily rollups (`date_trunc('quarter', day)` / `toStartOfQuarter(day)`), not from raw facts.
- Every query behind an API has a time range and a LIMIT, or a GROUP BY with bounded output.
- Never sum distinct counts or average averages across periods.
- Check the plan (`EXPLAIN ANALYZE`, or `system.query_log` in ClickHouse) before adding indexes, projections or materialized views.
