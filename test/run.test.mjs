// The launcher (native / free / bare) and the A/B bench, against a fake `claude`. Run: node --test test/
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
const GON = tmp('gon-run-home-');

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
const free = process.env.GON_MODE !== 'native';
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

test('gon run free replaces the system prompt and trims tools; native passes through', () => {
  const stub = stubClaude();
  const env = { GON_CLAUDE_BIN: stub.bin, STUB_LOG: stub.log, CLAUDE_CONFIG_DIR: stub.claudeDir };
  const cwd = tmp('gon-proj-');
  assert.equal(gon(['run', 'free', 'fix the quarterly rollup'], env, cwd).status, 0);
  assert.equal(gon(['run', 'native', '--resume'], env, cwd).status, 0);
  assert.equal(gon(['run', '--resume'], env, cwd).status, 0);
  assert.equal(gon(['run', 'bare'], env, cwd).status, 0);
  const [free, native, dflt, bare] = fs.readFileSync(stub.log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(free.mode, 'free');
  assert.equal(free.args[0], 'fix the quarterly rollup', 'user prompt first, before list-valued flags');
  const prompt = free.args[free.args.indexOf('--system-prompt') + 1];
  assert.match(prompt, new RegExp(cwd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(prompt, /\[meter\]/);
  assert.doesNotMatch(prompt, /\{\{|budget/);
  assert.ok(prompt.split(/\s+/).length < 300, 'runtime description stays short');
  assert.equal(free.args[free.args.indexOf('--tools') + 1], 'Bash,Read,Edit,Write,Agent,Skill,ExitPlanMode,WebFetch,WebSearch,AskUserQuestion');
  assert.deepEqual(native.args, ['--resume']);
  assert.equal(native.mode, 'native');
  assert.deepEqual(dflt, { ...native }, 'default mode is native');
  assert.equal(bare.mode, 'bare');
  assert.equal(bare.args[bare.args.indexOf('--tools') + 1], 'Bash,Agent');
  assert.match(bare.args[bare.args.indexOf('--system-prompt') + 1], /Tools: Bash, Agent\./);
  assert.doesNotMatch(bare.args[bare.args.indexOf('--system-prompt') + 1], /Skill loads/, 'only tools it has are described');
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
  assert.match(r.stdout, /native\s+verify 2\/2 · \$0\.900/);
  assert.match(r.stdout, /free\s+verify 0\/2 · \$0\.500/);

  const calls = fs.readFileSync(stub.log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(calls.map((c) => c.mode), ['native', 'free', 'free', 'native'], 'order alternates');
  assert.ok(calls.every((c) => c.bench === '1' && c.cwd !== repo && c.args.includes('--model')));
  assert.ok(calls.filter((c) => c.mode === 'free').every((c) => c.args.includes('--system-prompt')));

  const benchDir = path.join(GON, 'bench');
  const rows = fs.readFileSync(path.join(benchDir, fs.readdirSync(benchDir)[0]), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const s = rows.find((x) => x.mode === 'native');
  const f = rows.find((x) => x.mode === 'free');
  assert.deepEqual(s.diff, { added: 10, removed: 0, files: 1 });
  assert.deepEqual(f.diff, { added: 3, removed: 0, files: 1 });
  assert.equal(s.prefix, 15005);
  assert.equal(f.prefix, 3005);
  assert.equal(s.peak, 40005);
  assert.equal(s.sub.sonnet.calls, 1);
  assert.equal(g('worktree', 'list').stdout.trim().split('\n').length, 1, 'worktrees cleaned up');
});

test('gon bench refuses an unknown mode before touching the repo', () => {
  const repo = tmp('gon-bench-mode-');
  spawnSync('git', ['init', '-q'], { cwd: repo });
  const r = gon(['bench', 'x', '--modes', 'native,structured'], {}, repo);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /unknown mode: structured/);
  assert.equal(spawnSync('git', ['worktree', 'list'], { cwd: repo, encoding: 'utf8' }).stdout.trim().split('\n').length, 1);
});
