# Excel workbook → live web view

## 1. Inventory (never read the workbook into context)
```bash
python3 ~/.claude/skills/big-data/scripts/xlsx_inventory.py report.xlsx --golden 12
```
You get: sheets and used ranges, Excel Tables with columns, defined names, pivot tables (source range, row/column/value fields), charts (type, title, series ranges), formula counts with top functions, and golden cells (formula + cached value).
For data profiling of a sheet: `data-prober`, or `duckdb -c "INSTALL excel; LOAD excel; SUMMARIZE FROM read_xlsx('report.xlsx', sheet='Data')"`.

## 2. Classify the workbook
- **Data workbook** (the sheets ARE the data): convert once to Parquet and serve from DuckDB/ClickHouse.
  `COPY (FROM read_xlsx('f.xlsx', sheet='Data')) TO 'data.parquet' (FORMAT parquet);`
- **Report workbook** (sheets pull from a database export): rebuild the queries against the real source. Don't import the export.

## 3. Map each artifact
| Excel | Web |
|---|---|
| Table / data range | dataset (columns, types) |
| Calculated column | dimension or measure expression in SQL |
| SUMIFS / COUNTIFS / AVERAGEIFS block | one aggregate query: the criteria become GROUP BY or filters |
| Pivot table | query DSL: rows → dimensions, columns → a second dimension or pivot in the client, values → measures with their aggregation |
| Chart | chart spec: type, x = category range column, series = value ranges → measures |
| Named input cell (rate, target) | a parameter in config or a user input, not a constant in code |
| VLOOKUP / XLOOKUP into a mapping sheet | a dimension table and a join |

Write the mapping as a table in the plan before coding. Each row becomes a task or part of one.

## 4. Golden tests
Use the golden cells from the inventory (cached values of SUM/SUBTOTAL/SUMIFS/pivot totals). For each, assert the API returns the same number within rounding (state the tolerance, e.g. 0.005). If Excel and SQL disagree, find out why before "fixing" either one (hidden filters, manual overrides, text-typed numbers, dates stored as serials, rounding at each step vs at the end).

## 5. Live view
- Backend: the query API (see query-api.md), or fixed endpoints per widget if the set of views is small and stable.
- Frontend: ECharts or uPlot fed by columnar JSON. A table view uses server-side pagination and sorting.
- Freshness: the data version changes after each load → the client polls `/version` or listens on SSE and refetches. Show "updated at".
- Excel quirks to preserve on purpose: number formats, the fiscal quarter definition, the sort order of categories, totals rows.
