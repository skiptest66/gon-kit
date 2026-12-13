// gon-kit shared helpers. Node >= 18, no dependencies.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

export const GON_HOME = process.env.GON_HOME || path.join(os.homedir(), '.agents', 'gon');
export const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const STATE_DIR = path.join(GON_HOME, 'state');
const METRICS = path.join(GON_HOME, 'metrics.jsonl');
const DEFAULTS = JSON.parse(fs.readFileSync(new URL('./config.default.json', import.meta.url), 'utf8'));

export function loadConfig() {
  try {
    return merge(DEFAULTS, JSON.parse(fs.readFileSync(path.join(GON_HOME, 'config.json'), 'utf8')));
  } catch {
    return DEFAULTS;
  }
}

function merge(base, over) {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = merge(base[k], v);
  return out;
}
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

// Language of gon's own output to the person (CLI, installer, notices), never of what the model reads.
// Standard CLI order: GON_LANG, then `lang` in config.json, then the POSIX locale (LANGUAGE, LC_ALL, LC_MESSAGES,
// LANG, as gettext reads them), then English. Messages are gettext-style: the English text is the key, and
// locales/<lang>.json maps it to a translation; a missing one falls back to English.
export const LANGS = ['en', 'vi'];
export function lang(env = process.env, configured = loadConfig().lang) {
  const pick = (v) => (v || '').split(':').map((s) => s.slice(0, 2).toLowerCase()).find((l) => LANGS.includes(l));
  const set = env.GON_LANG || configured;
  if (set && set !== 'auto') return pick(set) || 'en';
  const locale = env.LC_ALL || env.LC_MESSAGES || env.LANG;
  if (!locale || /^(C|POSIX)\b/.test(locale)) return 'en'; // gettext ignores LANGUAGE under the C locale
  return pick(env.LANGUAGE) || pick(locale) || 'en';
}
let catalog;
export const t = (msg, vars = {}) => {
  if (!catalog) {
    const l = lang();
    try {
      catalog = l === 'en' ? {} : JSON.parse(fs.readFileSync(new URL(`./locales/${l}.json`, import.meta.url), 'utf8'));
    } catch {
      catalog = {};
    }
  }
  return (catalog[msg] ?? msg).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
};

// `gon run free|bare` sets GON_MODE; a plain `claude` session (or `gon run native`) is native.
export const mode = () => (['free', 'bare'].includes(process.env.GON_MODE) ? process.env.GON_MODE : 'native');

export const kTok = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

// Which of the person's session limits (context.softTokens / hardTokens) the context has passed.
export const limitLevel = (tokens, { softTokens, hardTokens }) => (tokens >= hardTokens ? 'max' : tokens >= softTokens ? 'limit' : null);

// FreeHand-style meter: facts the model can't see on its own, including where the person's limits are.
export function meterLine(input, ctx, limits) {
  const st = readState(input.session_id);
  const lvl = ctx ? limitLevel(ctx.tokens, limits) : null;
  const parts = [
    `context ${ctx ? kTok(ctx.tokens) : '?'}${ctx?.window ? ` of ${kTok(ctx.window)}` : ''}` +
      ` (limit ${kTok(limits.softTokens)}, max ${kTok(limits.hardTokens)}${lvl ? `: past ${lvl}` : ''})`,
  ];
  if (st.cost != null) parts.push(`cost $${Number(st.cost).toFixed(2)}`);
  const subs = Object.entries(st.subagents || {});
  if (subs.length) parts.push(`subagents done ${subs.reduce((n, [, c]) => n + c, 0)} (${subs.map(([m, c]) => `${m} ${c}`).join(', ')})`);
  if (st.startedAt) parts.push(`${Math.max(0, Math.round((Date.now() - st.startedAt) / 60000))} min`);
  if (st.toolCalls) parts.push(`${st.toolCalls} tool calls`);
  return `[meter] ${parts.join(' · ')}`;
}

export async function readInput() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

export const emit = (obj) => process.stdout.write(JSON.stringify(obj));

export function logMetric(rec) {
  try {
    fs.mkdirSync(GON_HOME, { recursive: true });
    fs.appendFileSync(METRICS, JSON.stringify({ ts: new Date().toISOString(), ...rec }) + '\n');
  } catch {
    // metrics must never break a hook
  }
}

export function readMetrics() {
  try {
    return fs.readFileSync(METRICS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

const stateFile = (sessionId) => path.join(STATE_DIR, String(sessionId || 'none').replace(/[^\w-]/g, '_') + '.json');

export function readState(sessionId) {
  try {
    return JSON.parse(fs.readFileSync(stateFile(sessionId), 'utf8'));
  } catch {
    return {};
  }
}

export function writeState(sessionId, patch) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(stateFile(sessionId), JSON.stringify({ ...readState(sessionId), ...patch }));
  } catch {}
}

export const expandHome = (p) => (p && p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);

// Tokens the model saw on one API call = everything that was in its context window.
export const contextOf = (u) =>
  (u?.input_tokens || 0) + (u?.cache_creation_input_tokens || 0) + (u?.cache_read_input_tokens || 0);

// Last main-thread context size from the transcript tail (transcript format is not a public API: be tolerant).
export function lastContextFromTranscript(file, notBefore = 0, maxBytes = 1 << 20) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - maxBytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"usage"')) continue;
      let e;
      try {
        e = JSON.parse(lines[i]);
      } catch {
        continue;
      }
      if (e.type !== 'assistant' || e.isSidechain || !e.message?.usage) continue;
      if (notBefore && e.timestamp && Date.parse(e.timestamp) < notBefore) return null;
      return contextOf(e.message.usage);
    }
  } catch {
    // unreadable transcript → unknown
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  return null;
}

// Current context size: statusline snapshot if fresh, else transcript tail.
export function currentContext(input) {
  const st = readState(input.session_id);
  if (st.ctx?.tokens > 0 && Date.now() - (st.ctxAt || 0) < 2 * 60_000 && (st.ctxAt || 0) > (st.compactedAt || 0)) {
    return { tokens: st.ctx.tokens, window: st.ctx.window || null, source: 'statusline' };
  }
  const tokens = input.transcript_path
    ? lastContextFromTranscript(expandHome(input.transcript_path), st.compactedAt || 0)
    : null;
  return tokens == null ? null : { tokens, window: st.ctx?.window || null, source: 'transcript' };
}

export function modelFamily(id = '') {
  const m = String(id).toLowerCase();
  for (const f of ['fable', 'opus', 'sonnet', 'haiku']) if (m.includes(f)) return f;
  return m || 'unknown';
}

const isHumanPrompt = (e) => {
  if (e.isMeta || e.isSidechain) return false;
  const c = e.message?.content;
  if (typeof c === 'string') return !c.startsWith('<command-') && !c.startsWith('<local-command');
  return Array.isArray(c) && c.some((b) => b.type === 'text') && !c.some((b) => b.type === 'tool_result');
};

// Usage per model for one transcript file. Streaming entries can repeat a message id: last one wins.
export async function summarizeTranscript(file) {
  const main = new Map();
  const side = new Map();
  let prompts = 0;
  let first = null;
  let last = null;
  let peak = 0;
  let firstCtx = null; // context of the first main call ≈ system prompt + tools + instructions + first message
  let cost = null;
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.timestamp) {
      first ??= e.timestamp;
      last = e.timestamp;
    }
    if (e.type === 'user' && isHumanPrompt(e)) prompts++;
    // Claude Code writes a running cost-state entry (cost incl. subagents, lines changed by Edit/Write). Last one wins.
    if (e.type === 'cost-state') {
      cost = {
        usd: e.totalCostUSD ?? null,
        linesAdded: e.totalLinesAdded ?? 0,
        linesRemoved: e.totalLinesRemoved ?? 0,
        // Summed per family: two opus versions in one session must not overwrite each other.
        byModel: Object.entries(e.modelUsage || {}).reduce((o, [m, u]) => ((o[modelFamily(m)] = (o[modelFamily(m)] || 0) + (u.costUSD ?? 0)), o), {}),
      };
    }
    const msg = e.message;
    if (e.type !== 'assistant' || !msg?.usage || msg.model === '<synthetic>') continue;
    const id = msg.id || e.requestId || e.uuid;
    (e.isSidechain ? side : main).set(id, { model: msg.model, usage: msg.usage });
    if (!e.isSidechain) {
      peak = Math.max(peak, contextOf(msg.usage));
      firstCtx ??= contextOf(msg.usage);
    }
  }
  return { main: byModel(main), side: byModel(side), prompts, first, last, peak, firstCtx, cost };
}

function byModel(map) {
  const out = {};
  for (const { model, usage: u } of map.values()) {
    const k = modelFamily(model);
    const t = (out[k] ??= { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
    t.calls++;
    t.input += u.input_tokens || 0;
    t.cacheRead += u.cache_read_input_tokens || 0;
    t.cacheWrite += u.cache_creation_input_tokens || 0;
    t.output += u.output_tokens || 0;
  }
  return out;
}

export function addUsage(into, from) {
  for (const [k, v] of Object.entries(from || {})) {
    const t = (into[k] ??= { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
    for (const f of Object.keys(t)) t[f] += v[f] || 0;
  }
  return into;
}

// Walk up from dir to the git root (or filesystem root).
export function projectRoot(dir) {
  let d = path.resolve(dir || process.cwd());
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d);
    if (up === d) return path.resolve(dir || process.cwd());
    d = up;
  }
}

// settings.json hook groups for this kit, from hooks.json. Used by the installer and `gon selftest`.
export function hookGroups(gonHome) {
  const spec = JSON.parse(fs.readFileSync(new URL('./hooks.json', import.meta.url), 'utf8'));
  const out = {};
  for (const h of spec) {
    const command = `node "${path.join(gonHome, 'hooks', h.file)}"`;
    (out[h.event] ??= []).push({ ...(h.matcher ? { matcher: h.matcher } : {}), hooks: [{ type: 'command', command, timeout: h.timeout }] });
  }
  return out;
}
