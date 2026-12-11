---
paths:
  - "**/*.{ts,tsx,js,jsx,mjs,cjs}"
---
# TypeScript / JavaScript (gon-kit)
- Use the package manager the lockfile says: `pnpm-lock.yaml` → pnpm, `bun.lock`/`bun.lockb` → bun, `yarn.lock` → yarn, else npm.
- Validate external input once at the edge (JSON schema, zod or valibot), then trust the types. No `any`.
- Don't wrap fetch, DB or SDK clients in classes that only forward calls.
- Large payloads: streams or async iterators. Never `JSON.stringify` 1e6+ rows; aggregate first.
