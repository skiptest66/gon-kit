---
name: wrap
description: End-of-session handoff. Rewrites .agents/progress.md, lists uncommitted work, drafts decision records worth keeping, and recommends a fresh session.
disable-model-invocation: true
---
Close this session so the next one can start cold.

1. Run `git status --short` and `git log --oneline -5`.
2. Overwrite `.agents/progress.md` (create `.agents/` if missing). Keep it ≤30 lines. Rewrite it, don't append:

```markdown
# Progress (updated <YYYY-MM-DD>)
Goal: <what we're building, one line>
Plan: <path in .agents/plans/, or none>
Done this session: <bullets, with commit hashes>
In progress: <what is half-done and where>
Next step: <ONE concrete action the next session starts with>
Waiting on: <people, deploys, other repos, or none>
Verify: <command>
```

3. Durable knowledge: if this session produced a non-obvious decision or gotcha that a future agent would otherwise undo (e.g. "don't set X because Y"), draft `.agents/decisions/<NNNN>-<slug>.md` with: Context, Decision, Why, Revisit when. Leave it uncommitted so the user reviews it in the diff. Don't record things the code already says.
4. If uncommitted changes pass the verify command, propose a commit message. Commit only if the user says so.
5. Reply in ≤8 lines: what was saved, the next step, and: "Type /clear to start a new session; it will read progress.md on its own." (in the reply language of this session)
