// Status line: mode · model · effort │ context used / window │ session cost │ 5h limit │ branch.
// Also snapshots context size, window and cost for the meter hook.
import fs from 'node:fs';
import path from 'node:path';
import { readInput, writeState, mode } from './lib.mjs';

const d = await readInput();
const cw = d.context_window || {};
const tokens = cw.total_input_tokens || 0;
const cost = d.cost?.total_cost_usd;

if (d.session_id) {
  writeState(d.session_id, {
    ...(tokens > 0 ? { ctx: { tokens, window: cw.context_window_size || null }, ctxAt: Date.now() } : {}),
    ...(cost != null ? { cost } : {}),
    model: d.model?.id,
    version: d.version,
  });
}

const c = (code, s) => `\x1b[${code}m${s}\x1b[0m`;
const k = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const win = cw.context_window_size || 0;
const ctxColor = !win ? 32 : tokens >= 0.8 * win ? 31 : tokens >= 0.5 * win ? 33 : 32;

const tag = mode() === 'native' ? c(36, 'native') : c(35, mode());
const parts = [`${tag} ${d.model?.display_name || '?'}${d.effort?.level ? ' ' + d.effort.level : ''}`];
parts.push(c(ctxColor, `ctx ${k(tokens)}`) + (win ? c(90, `/${k(win)}`) : ''));
if (cost != null) parts.push(`$${cost.toFixed(2)}`);
const five = d.rate_limits?.five_hour?.used_percentage;
if (five != null) parts.push(`5h ${Math.round(five)}%`);
const branch = gitBranch(d.workspace?.current_dir || d.cwd);
if (branch) parts.push(c(90, branch));
process.stdout.write(parts.join(c(90, ' │ ')));

function gitBranch(dir) {
  for (let cur = dir; cur; ) {
    try {
      const head = fs.readFileSync(path.join(cur, '.git', 'HEAD'), 'utf8').trim();
      return head.startsWith('ref: refs/heads/') ? head.slice(16) : head.slice(0, 7);
    } catch {}
    const up = path.dirname(cur);
    if (up === cur) return null;
    cur = up;
  }
  return null;
}
