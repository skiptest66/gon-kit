// Status line: model · effort │ context used vs gon limits │ session cost │ 5h limit │ branch │ gon-kit version.
// Also snapshots context size for the context-nudge hook.
import fs from 'node:fs';
import path from 'node:path';
import { readInput, loadConfig, writeState, mode, GON_HOME } from './lib.mjs';

const d = await readInput();
const cfg = loadConfig().context;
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
const k = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const ctxColor = tokens >= cfg.hardTokens ? 31 : tokens >= cfg.softTokens ? 33 : 32;

const tag = { free: c(35, 'free'), native: c(34, 'native'), structured: c(36, 'struct') }[mode()];
const parts = [`${tag} ${d.model?.display_name || '?'}${d.effort?.level ? ' ' + d.effort.level : ''}`];
parts.push(c(ctxColor, `ctx ${k(tokens)}`) + c(90, `/${k(cfg.hardTokens)}`));
if (cost != null) parts.push(`$${cost.toFixed(2)}`);
const five = d.rate_limits?.five_hour?.used_percentage;
if (five != null) parts.push(`5h ${Math.round(five)}%`);
const branch = gitBranch(d.workspace?.current_dir || d.cwd);
if (branch) parts.push(c(90, branch));
let kitVersion = null;
try { kitVersion = fs.readFileSync(path.join(GON_HOME, 'VERSION'), 'utf8').trim(); } catch {} // installer copies VERSION into GON_HOME
if (kitVersion) parts.push(c(90, `gon ${kitVersion}`));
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
