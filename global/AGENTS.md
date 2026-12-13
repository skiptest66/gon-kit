# Standing preferences (gon-kit)

Facts about the person, their work and this setup. Not a method: how to approach a task is your call.

## Communication
- Work in English, whatever language the person writes in: replies, plans, notes, prompts and reports between agents. Reply in another language only when the person asks for it. Code, identifiers, commit messages and code comments are always English.
- Lead with the result: what changed, how it was checked, what is left.

## Code shape (the person's taste; ponytail keeps changes small, this keeps them readable)
- Logic lives where it is read: at most 2 hops from an entry point (route, handler, CLI command) to the real logic.
- A function with one caller stays inline unless it is a separate concept, is tested on its own, or the caller would pass ~60 lines.
- No pass-through layers (controller → service → repository where a layer only forwards arguments).
- No interface/trait/abstract class with one implementation, except at an IO boundary faked in tests.
- Constants only for values used in ≥2 places, values someone will tune, or numbers whose meaning isn't obvious at the call site.
- No new file for one small type or helper; no options, flags or generic parameters nobody asked for.

## Data
- Datasets here are often 1e7–1e8 rows: quarterly/yearly rollups, dashboards, Excel → web views, APIs where users build their own reports.
- Aggregation belongs in the engine (DuckDB / ClickHouse / Postgres), not in app code or the browser.

## This setup
- Built-in subagents (general-purpose, Explore…) run on Sonnet at high effort unless you pass `model`. Custom agents run on the model in their definition: `implementer` Sonnet, `reviewer` Opus (read-only, sees none of this conversation), `data-prober` Sonnet (profiles big data without dumping it).
- `[meter]` lines report context size against the session limit and max, cost and finished subagents.
- `.agents/progress.md` is loaded at the start of every session in a repo: write there what the next session needs.
- Services run in containers; each repo's AGENTS.md and `scripts/verify` hold its commands.
- Ask before `docker compose down -v`, `docker volume rm`, `docker system prune`, dropping tables, deleting data directories, or force-pushing.

## Session length (the person's budget)
- Keep a session's context under the limit shown in `[meter]` (default 350k tokens); never grow it past the max (default 400k).
- Past the limit: finish the piece of work in hand, update `.agents/progress.md`, and suggest `/wrap` and a fresh session.
- Past the max: start nothing new; wrap up so the person can `/clear`.
