// SessionStart: give the new session its memory (handoff note + next plan task) instead of a repo scan.
// Structured mode also gets the working-method profile; free mode gets none.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readInput, emit, logMetric, writeState, readState, projectRoot, mode, loadConfig, kTok, LANGS, LANG_NAMES } from '../lib.mjs';

const input = await readInput();
if (input.source === 'compact') writeState(input.session_id, { compactedAt: Date.now() });
if (!readState(input.session_id).startedAt) writeState(input.session_id, { startedAt: Date.now() });

const root = projectRoot(input.cwd);
const parts = [];

const reply = process.env.GON_REPLY_LANG;
if (!input.agent_id && reply !== 'en' && LANGS.includes(reply))
  parts.push(`[gon] Reply language for this session: ${LANG_NAMES[reply]} (started with gon run --lang ${reply}). Code, identifiers, commit messages and code comments stay English.`);

if (mode() === 'structured' && !input.agent_id) {
  const { softTokens, hardTokens } = loadConfig().context;
  const profile = fileURLToPath(new URL('../profiles/structured.md', import.meta.url));
  parts.push(fs.readFileSync(profile, 'utf8').replace('{{soft}}', kTok(softTokens)).replace('{{hard}}', kTok(hardTokens)).trim());
}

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
