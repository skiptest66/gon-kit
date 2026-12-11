---
name: run-plan
description: Execute the next unfinished session of a plan file with implementer subagents, review it, then stop at the session boundary.
disable-model-invocation: true
argument-hint: "[plan file]"
---
Run the next session of a plan. Plan file: $ARGUMENTS (if empty, use the newest file in `.agents/plans/` that has unchecked tasks).

You orchestrate. You don't write the code yourself.

1. Read the plan and `.agents/progress.md`. Take the **first session that has unchecked tasks**. Only that session.
2. Note the base commit: `git rev-parse HEAD`.
3. For each unchecked task, in order, dispatch the `implementer` agent with:
   - the task block verbatim (goal, files, done when, verify) plus the plan's Constraints line
   - model from the tag: `[haiku]` → `model: "haiku", effort: "medium"`; `[sonnet]` → no model parameter (the agent defaults to sonnet); `[opus]` → `model: "opus"` and put `#opus` plus the reason in the prompt
   Tasks that touch disjoint files may run in parallel, max 3 at once.
4. After each report:
   - `done`: run the task's verify command yourself. If it passes, tick the box in the plan and commit `T<n>: <goal>` (unless the project's AGENTS.md says not to commit).
   - `blocked` or `failed`: retry once with the error and a sharper instruction. If it fails again, stop the run, write the problem into `.agents/progress.md` and ask the user.
5. When the session's tasks are ticked: dispatch `reviewer` with the plan path and the range `<base>..HEAD`. Send only critical/important findings back to `implementer`, one round. Note minor findings in progress.md.
6. Update `.agents/progress.md` (overwrite, ≤30 lines). Report ≤10 lines: tasks done, verify result, review verdict, what's next.
7. **Stop.** Don't start the next session in this conversation, even if context looks fine, unless the user explicitly says to continue. Tell the user: `/wrap`, then `/clear` and `/run-plan` for the next session.
