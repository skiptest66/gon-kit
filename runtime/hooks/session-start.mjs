// SessionStart: hand the new session its handoff note instead of letting it scan the repo.
import fs from 'node:fs';
import path from 'node:path';
import { readInput, emit, logMetric, writeState, projectRoot } from '../lib.mjs';

const input = await readInput();
if (input.source === 'compact') writeState(input.session_id, { compactedAt: Date.now() });

const root = projectRoot(input.cwd);
const parts = [];

const progress = path.join(root, '.agents', 'progress.md');
if (fs.existsSync(progress)) {
  const lines = fs.readFileSync(progress, 'utf8').split('\n');
  const body = lines.slice(0, 40).join('\n').trim();
  if (body) parts.push(`[gon] .agents/progress.md (handoff from the last session):\n${body}${lines.length > 40 ? '\n…(truncated)' : ''}`);
}

const plansDir = path.join(root, '.agents', 'plans');
if (fs.existsSync(plansDir)) {
  const plans = fs
    .readdirSync(plansDir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => ({ f, t: fs.statSync(path.join(plansDir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const { f } of plans) {
    const next = fs.readFileSync(path.join(plansDir, f), 'utf8').split('\n').find((l) => /^\s*-\s\[ \]/.test(l));
    if (next) {
      parts.push(`[gon] Active plan: .agents/plans/${f}. Next unchecked: ${next.trim()}`);
      break;
    }
  }
}

logMetric({ event: 'session_start', session: input.session_id, source: input.source, cwd: root });
if (parts.length) emit({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: parts.join('\n\n') } });
