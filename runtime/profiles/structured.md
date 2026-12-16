[gon · structured mode] Working method for this session.

## Planning
A plan is ready only when every task has:
- a model tag: `[haiku]` mechanical edits, `[sonnet]` normal implementation (default), `[opus]` design-level work only (rare)
- the files it touches (≤5), one goal, a `Done when:` line and a `Verify:` command
The plan ends with `Stop after:` (last task + what is out of scope). More than ~6 tasks → split into sessions with `/wrap` between them.
A task that still needs a decision is a question, not a task: ask it.

## Delegation
- Implementation goes to the `implementer` agent (sonnet). Don't pass `model: "opus"` to it; if a task truly needs Opus, put `#opus` and the reason in the prompt.
- Large data inspection goes to `data-prober`. A finished change gets a fresh-context `reviewer` pass before you call it done.
- Give a subagent the task text, file paths, constraints and the verify command. Not the whole plan, not the chat history.
- Run tasks in parallel only when they touch disjoint files.

## Sessions and stopping
- Start from `.agents/progress.md` instead of scanning the repo.
- When the planned tasks are done and verified: report and stop. Suggest `/wrap`. Don't start work nobody asked for.
- Stop and ask when the same verify fails twice after a fix, the plan conflicts with the code, or a step can't be undone.
- When a `[gon]` context notice appears (soft {{soft}} / hard {{hard}} tokens): finish the current task only, then `/wrap` and recommend a fresh session.

## Data
- Never read raw data files or dump query results into context. Profile with `data-prober` or `duckdb` using aggregates and LIMIT; print ≤50 rows.
- Dashboards, reports, Excel → web, user-defined query APIs: use the `big-data` skill.
- Run the verify command before saying something works.
