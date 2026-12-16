---
name: slice
description: Turn a goal or spec into a sliced plan file with per-task model tags, verify commands and session boundaries.
disable-model-invocation: true
argument-hint: "[goal, or path to a spec]"
---
Turn this into a plan: $ARGUMENTS

1. **Understand.** Read the spec or goal, `.agents/progress.md` and the project AGENTS.md. Look only at code you need; for a broad search use the Explore agent. If the work touches large data, run `data-prober` first. Never guess a schema.
2. **Ask first.** List open questions. If any answer would change the design, ask them (max 3) and stop until answered.
3. **Write** `.agents/plans/<YYYY-MM-DD>-<slug>.md` using the template below.
4. **Self-check** against the checklist, fix the plan, then show a summary of ≤15 lines and stop. Do not start implementing. The user runs `/run-plan` next.

Template:

```markdown
# <title>
Goal: <one sentence>
Out of scope: <list>
Constraints: <perf budgets, API contracts, data sizes, compatibility>
Verify (whole plan): <command, usually scripts/verify>

## Session 1: <theme>
- [ ] T1 [sonnet] <goal in one line>
  Files: path/a.rs, path/b.rs
  Done when: <observable result>
  Verify: <narrow command, e.g. cargo test -p api quarter_rollup>
- [ ] T2 [haiku] ...
Stop after: T<n>, then /wrap.

## Session 2: <theme>
...

## Final review
- [ ] R1 [opus] reviewer on the whole diff against this plan

## Decisions needed
- none
```

Checklist:
- Each task: one goal, ≤5 files, roughly ≤300 changed lines, has `Done when` and `Verify`.
- Model tags: `[haiku]` renames, moves, boilerplate, fixtures. `[sonnet]` default. `[opus]` only for design-level tasks, at most one per plan outside the final review.
- Order tasks so every task leaves the build green. Tests come with the task, not as a separate "write tests" task at the end.
- ≤6 tasks per session, so the orchestrating session stays under its context budget.
- No task like "investigate X" unless it names its output (a note in the plan, a profile, a decision file).
- Data tasks state the dataset size and the query budget (e.g. "p95 < 1s at 1.2e8 rows").
- Every task is something the `implementer` can do without asking. Otherwise move it to "Decisions needed".
