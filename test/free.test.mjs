// Free mode (FreeHand-style) hooks, the launcher, and the A/B bench. Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RT = path.join(KIT, 'runtime');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const GON = tmp('gon-free-home-');
const FREE = { GON_MODE: 'free' };

function run(script, input, env = {}) {
  const r = spawnSync('node', [path.join(RT, script)], {
    input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, GON_HOME: GON, GON_LANG: 'en', ...env },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}
function transcript(dir, ctx) {
  const f = path.join(dir, 'session.jsonl');
  const e = { type: 'assistant', timestamp: new Date().toISOString(), message: { id: `m${ctx}`, model: 'claude-opus-5-5', usage: { input_tokens: 0, cache_read_input_tokens: ctx, output_tokens: 10 } } };
  fs.writeFileSync(f, JSON.stringify(e) + '\n');
  return f;
}

test('free: subagent defaults only fill gaps; no caps, explicit choices untouched', () => {
  const d = (tool_input) => run('hooks/route-subagent.mjs', { session_id: 'f-route', tool_name: 'Agent', tool_input }, FREE);
  assert.deepEqual(
    { m: d({ subagent_type: 'general-purpose', prompt: 'x' }).hookSpecificOutput.updatedInput.model },
    { m: 'sonnet' },
  );
  assert.equal(d({ subagent_type: 'general-purpose', prompt: 'x', model: 'opus' }), null, 'explicit opus kept, effort left to the model');
  assert.equal(d({ subagent_type: 'implementer', prompt: 'x', model: 'opus' }), null, 'no cap in free mode');
  const st = JSON.parse(fs.readFileSync(path.join(GON, 'state', 'f-route.json'), 'utf8'));
  assert.deepEqual(st.subagents, { sonnet: 1, opus: 2 });
});

test('free: no big-file guard or plan gate for the main model; subagents keep the guard', () => {
  const dir = tmp('gon-free-data-');
  fs.writeFileSync(path.join(dir, 'big.csv'), Buffer.alloc(6 * 1024 * 1024, 'a'));
  const read = { session_id: 'f', cwd: dir, tool_name: 'Read', tool_input: { file_path: 'big.csv' } };
  assert.equal(run('hooks/guard-bigfile.mjs', read, FREE), null);
  const sub = run('hooks/guard-bigfile.mjs', { ...read, agent_id: 'a1', agent_type: 'implementer' }, FREE);
  assert.equal(sub.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(run('hooks/plan-gate.mjs', { session_id: 'f-plan', tool_name: 'ExitPlanMode', tool_input: {} }, FREE), null);
});

test('subagents: no meter lines, no structured profile', () => {
  const dir = tmp('gon-free-tr-');
  const f = transcript(dir, 80_000);
  const s = 'f-sub';
  assert.equal(run('hooks/meter.mjs', { session_id: s, transcript_path: f, agent_id: 'a1', agent_type: 'implementer' }, FREE), null);
  assert.ok(!fs.existsSync(path.join(GON, 'state', `${s}.json`)), 'subagent tool calls are not counted');
  assert.equal(run('hooks/session-start.mjs', { session_id: 's-agent', source: 'startup', cwd: dir, agent_id: 'a1' }), null);
});

test('free: prompt-time meter is facts only', () => {
  const f = transcript(tmp('gon-free-tr-'), 320_000);
  const out = run('hooks/context-nudge.mjs', { session_id: 'f-nudge', transcript_path: f }, FREE);
  const text = out.hookSpecificOutput.additionalContext;
  assert.match(text, /^\[meter\] context 320k \(budget 350k\)/);
  assert.doesNotMatch(text, /finish|wrap|stop|don't/i, 'no instruction in free mode');
  assert.equal(out.systemMessage, undefined);
  const native = run('hooks/context-nudge.mjs', { session_id: 'n-nudge', transcript_path: f }, { GON_MODE: 'native' });
  assert.match(native.hookSpecificOutput.additionalContext, /^\[meter\] context 320k/, 'native gets the meter, not the nudge');
});

test('meter after tool calls: free only, throttled, reports cost and subagents', () => {
  const dir = tmp('gon-free-tr-');
  const s = 'f-meter';
  assert.equal(run('hooks/meter.mjs', { session_id: s, transcript_path: transcript(dir, 50_000) }), null, 'structured: silent');
  // statusline snapshot supplies cost; a dispatch supplies the subagent count
  spawnSync('node', [path.join(RT, 'statusline.mjs')], {
    input: JSON.stringify({ session_id: s, cost: { total_cost_usd: 2.5 }, context_window: { total_input_tokens: 0 } }),
    env: { ...process.env, GON_HOME: GON, ...FREE },
  });
  run('hooks/route-subagent.mjs', { session_id: s, tool_name: 'Agent', tool_input: { subagent_type: 'general-purpose', prompt: 'x' } }, FREE);

  const first = run('hooks/meter.mjs', { session_id: s, transcript_path: transcript(dir, 50_000) }, FREE);
  assert.match(first.hookSpecificOutput.additionalContext, /context 50k \(budget 350k\) · cost \$2\.50 · subagents 1 \(sonnet 1\)/);
  assert.equal(run('hooks/meter.mjs', { session_id: s, transcript_path: transcript(dir, 55_000) }, FREE), null, '+5k: quiet');
  const grown = run('hooks/meter.mjs', { session_id: s, transcript_path: transcript(dir, 61_000) }, FREE);
  assert.match(grown.hookSpecificOutput.additionalContext, /context 61k/);
  assert.match(grown.hookSpecificOutput.additionalContext, /3 tool calls/, "structured calls are not counted");
  assert.equal(grown.hookSpecificOutput.hookEventName, 'PostToolUse');
});

// ── launcher and bench, with a fake `claude` ──
function stubClaude() {
  const dir = tmp('gon-stub-');
  const bin = path.join(dir, 'claude.cjs');
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ args, mode: process.env.GON_MODE, bench: process.env.GON_BENCH, cwd: process.cwd() }) + '\\n');
if (!args.includes('-p')) process.exit(0);
const free = process.env.GON_MODE === 'free';
fs.writeFileSync('out.txt', Array.from({ length: free ? 3 : 10 }, (_, i) => 'line' + i).join('\\n') + '\\n');
const sid = crypto.randomUUID();
const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', '-tmp-stub');
fs.mkdirSync(path.join(dir, sid, 'subagents'), { recursive: true });
const u = (c, o) => ({ input_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: c, output_tokens: o });
const a = (id, c, o, side) => JSON.stringify({ type: 'assistant', isSidechain: !!side, message: { id, model: side ? 'claude-sonnet-5-5' : 'claude-opus-5-5', usage: u(c, o) } });
fs.writeFileSync(path.join(dir, sid + '.jsonl'), [a('a', free ? 3000 : 15000, 50), a('b', 40000, 200)].join('\\n') + '\\n');
fs.writeFileSync(path.join(dir, sid, 'subagents', 'agent-1.jsonl'), a('c', 9000, 300, true) + '\\n');
console.log(JSON.stringify({ type: 'result', is_error: false, total_cost_usd: free ? 0.5 : 0.9, duration_ms: 60000, num_turns: 7, session_id: sid }));
`,
    { mode: 0o755 },
  );
  return { bin, log: path.join(dir, 'calls.jsonl'), claudeDir: tmp('gon-stub-claude-') };
}
const gon = (args, env, cwd) =>
  spawnSync('node', [path.join(RT, 'bin', 'gon.mjs'), ...args], { cwd, encoding: 'utf8', env: { ...process.env, GON_HOME: GON, GON_LANG: 'en', ...env } });

test('gon run free replaces the system prompt and trims tools; structured passes through', () => {
  const stub = stubClaude();
  const env = { GON_CLAUDE_BIN: stub.bin, STUB_LOG: stub.log, CLAUDE_CONFIG_DIR: stub.claudeDir };
  const cwd = tmp('gon-proj-');
  assert.equal(gon(['run', 'free', 'fix the quarterly rollup'], env, cwd).status, 0);
  assert.equal(gon(['run', 'structured', '--resume'], env, cwd).status, 0);
  const [free, structured] = fs.readFileSync(stub.log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(free.mode, 'free');
  assert.equal(free.args[0], 'fix the quarterly rollup', 'user prompt first, before list-valued flags');
  const prompt = free.args[free.args.indexOf('--system-prompt') + 1];
  assert.match(prompt, new RegExp(cwd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(prompt, /budget \(350k tokens\)|context budget \(350k tokens\)/);
  assert.doesNotMatch(prompt, /\{\{/);
  assert.ok(prompt.split(/\s+/).length < 300, 'runtime description stays short');
  assert.equal(free.args[free.args.indexOf('--tools') + 1], 'Bash,Read,Edit,Write,Agent,Skill,ExitPlanMode,WebFetch,WebSearch');
  assert.deepEqual(structured.args, ['--resume']);
  assert.equal(structured.mode, 'structured');
});

test('gon bench runs each mode in its own worktree and records cost, diff, verify, context', () => {
  const stub = stubClaude();
  const repo = tmp('gon-bench-repo-');
  const g = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' });
  g('init', '-q');
  g('config', 'user.email', 't@t');
  g('config', 'user.name', 't');
  fs.mkdirSync(path.join(repo, 'scripts'));
  fs.writeFileSync(path.join(repo, 'scripts', 'verify'), '#!/usr/bin/env bash\ntest $(wc -l < out.txt) -ge 5\n', { mode: 0o755 });
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
  g('add', '-A');
  g('commit', '-qm', 'init');

  const env = { GON_CLAUDE_BIN: stub.bin, STUB_LOG: stub.log, CLAUDE_CONFIG_DIR: stub.claudeDir };
  const r = gon(['bench', 'write out.txt', '--runs', '2', '--model', 'opus'], env, repo);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /structured\s+verify 2\/2 · \$0\.90/);
  assert.match(r.stdout, /free\s+verify 0\/2 · \$0\.50/);

  const calls = fs.readFileSync(stub.log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(calls.map((c) => c.mode), ['structured', 'free', 'free', 'structured'], 'order alternates');
  assert.ok(calls.every((c) => c.bench === '1' && c.cwd !== repo && c.args.includes('--model')));
  assert.ok(calls.filter((c) => c.mode === 'free').every((c) => c.args.includes('--system-prompt')));

  const benchDir = path.join(GON, 'bench');
  const rows = fs.readFileSync(path.join(benchDir, fs.readdirSync(benchDir)[0]), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const s = rows.find((x) => x.mode === 'structured');
  const f = rows.find((x) => x.mode === 'free');
  assert.deepEqual(s.diff, { added: 10, removed: 0, files: 1 });
  assert.deepEqual(f.diff, { added: 3, removed: 0, files: 1 });
  assert.equal(s.prefix, 15005);
  assert.equal(f.prefix, 3005);
  assert.equal(s.peak, 40005);
  assert.equal(s.sub.sonnet.calls, 1);
  assert.equal(g('worktree', 'list').stdout.trim().split('\n').length, 1, 'worktrees cleaned up');
});

test('gon run --lang sets the reply language for the child and strips the flag', () => {
  // The child is node itself (not the stub): a shebang script can't be spawned on Windows.
  const show = 'console.log(JSON.stringify({ args: process.argv.slice(1), reply: process.env.GON_REPLY_LANG, lang: process.env.GON_LANG }))';
  const env = { GON_CLAUDE_BIN: process.execPath, GON_LANG: 'en' };
  const r = gon(['run', 'native', '--lang', 'vi', '-e', show, 'a b'], env, tmp('gon-proj-'));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { args: ['a b'], reply: 'vi', lang: 'vi' });
  const plain = JSON.parse(gon(['run', 'native', '-e', show], { ...env, GON_REPLY_LANG: '' }, tmp('gon-proj-')).stdout);
  assert.equal(plain.reply, '', 'no flag, no reply language');
  const bad = gon(['run', 'native', '--lang', 'xx', '-e', show], env, tmp('gon-proj-'));
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Unknown language: xx \(available: en, vi\)/);
});
