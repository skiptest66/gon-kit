# Global rules (gon-kit)

## Communication
- Reply in Vietnamese. Code, identifiers, commit messages and code comments stay in English.
- Lead with the result. Final reports ≤10 lines: what changed, how it was verified, what is left.

## Code shape
Check these before finishing any change (ponytail keeps changes small; these keep them readable):
- Logic lives where it is read. From an entry point (route, handler, CLI command) to the real logic: at most 2 hops.
- Don't extract a function with one caller unless it is a separate concept, is tested on its own, or the caller would pass ~60 lines.
- No pass-through layers. A controller → service → repository chain where a layer only forwards arguments gets collapsed.
- No interface/trait/abstract class with one implementation, except at an IO boundary you must fake in tests.
- Constants only for values used in ≥2 places, values someone will tune, or numbers whose meaning isn't obvious at the call site.
- No new file for one small type or helper. A file that reads top to bottom beats five tiny files.
- No options, config flags or generic parameters nobody asked for.

## Planning
A plan is ready only when every task has:
- a model tag: `[haiku]` mechanical edits, `[sonnet]` normal implementation (default), `[opus]` design-level work only (rare)
- the files it touches (≤5), one goal, a `Done when:` line and a `Verify:` command
The plan ends with `Stop after:` (last task + what is out of scope). More than ~6 tasks → split into sessions with `/wrap` between them.
A task that still needs a decision is a question, not a task: ask it.

## Delegation
- Implementation goes to the `implementer` agent (sonnet). Don't pass `model: "opus"` to it; if a task truly needs Opus, put `#opus` and the reason in the prompt.
- Inspecting large data goes to `data-prober`. A finished change gets a fresh-context `reviewer` pass before you call it done.
- Give a subagent the task text, file paths, constraints and the verify command. Not the whole plan, not the chat history.
- Run tasks in parallel only when they touch disjoint files.

## Sessions and stopping
- At session start, use `.agents/progress.md` (a hook injects it) instead of scanning the repo.
- When the planned tasks are done and verified: report and stop. Suggest `/wrap`. Don't start work nobody asked for.
- Stop and ask when the same verify fails twice after a fix, the plan conflicts with the code, or a step can't be undone.
- When a `[gon]` context notice appears: finish the current task only, then `/wrap` and recommend a fresh session.

## Data (often 10^7–10^8 rows)
- Never read raw data files or dump query results into context. Profile with `data-prober` or `duckdb` using aggregates and LIMIT; print ≤50 rows.
- Aggregate in the engine (DuckDB / ClickHouse / Postgres), never in app code or the browser.
- Dashboards, reports, Excel → web, user-defined query APIs: use the `big-data` skill.

## Environment
- Services run in containers. Use the commands in the project's AGENTS.md and `scripts/verify`; don't install global packages on the host.
- Ask before `docker compose down -v`, `docker volume rm`, `docker system prune`, dropping tables, deleting data directories, or force-pushing.
- Run the verify command before saying something works.
