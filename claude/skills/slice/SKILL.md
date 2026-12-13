---
name: slice
description: Turn a goal or spec into a plan file that the work can resume from across sessions.
disable-model-invocation: true
argument-hint: "[goal, or path to a spec]"
---
Plan this so the work survives `/clear` and fresh sessions: $ARGUMENTS

Write `.agents/plans/<YYYY-MM-DD>-<slug>.md`. A new session is told the first unchecked `- [ ]` line of the newest plan, so:
- Use one `- [ ]` checkbox per step, in the order you mean to do them, and tick it when the step is done.
- Make each step understandable without this conversation: what changes, where, and how you'll know it works.
- Put the goal, what is out of scope, and constraints that aren't in the code (data sizes, latency budgets, API contracts) at the top.
- If an answer from the person would change the design, ask before writing the plan.

Everything else is your call: how big the steps are, which ones you delegate and to which model, whether to group them into sessions, and whether a fresh `reviewer` should read the plan before you start. A second opinion pays off when the plan rests on claims about code or engines you haven't checked.

When the file is written, give the person its path and a short summary, then wait for their go-ahead.
