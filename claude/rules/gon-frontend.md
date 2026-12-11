---
paths:
  - "**/*.{tsx,jsx}"
---
# Frontend (gon-kit)
- React: derive values during render instead of syncing state with `useEffect`. No `useMemo`/`useCallback` without a measured reason.
- SolidJS: don't destructure props (it breaks reactivity); `createMemo` for derived values, `<For>` for lists.
- Big tables: server-side pagination/sorting plus virtualization (TanStack Table + Virtual). Charts: ≤ ~5k points per series, bucketed or downsampled on the server.
- Charts: ECharts for dashboards (`sampling: 'lttb'` on dense lines), uPlot for dense time series.
- One thin API client per backend. No per-component fetch wrappers.
