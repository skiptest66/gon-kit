// SessionStart: give the new session its memory (handoff note + next plan task) instead of a repo scan.
// Memory only: how to work is left to the model.
import fs from 'node:fs';
import path from 'node:path';
import { readInput, emit, logMetric, writeState, readState, projectRoot, mode } from '../lib.mjs';

const input = await readInput();
// After a compaction the meter starts over: old readings and limit levels no longer describe the context.
if (input.source === 'compact') writeState(input.session_id, { compactedAt: Date.now(), meterLevel: null, meterTokens: 0 });
if (!readState(input.session_id).startedAt) writeState(input.session_id, { startedAt: Date.now() });
if (input.agent_id) process.exit(0);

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

logMetric({ event: 'session_start', session: input.session_id, source: input.source, mode: mode(), bench: !!process.env.GON_BENCH, cwd: root });
if (parts.length) emit({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: parts.join('\n\n') } });
