// Run: node --test test/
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
const GON = tmp('gon-home-');

function run(script, input, env = {}) {
  const r = spawnSync('node', [path.join(RT, script)], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, GON_HOME: GON, GON_LANG: 'en', ...env },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}
const metrics = () => fs.readFileSync(path.join(GON, 'metrics.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

function transcript(dir, entries) {
  const f = path.join(dir, 'session.jsonl');
  fs.writeFileSync(f, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return f;
}
const asst = (id, model, ctx, out = 100, extra = {}) => ({
  type: 'assistant',
  timestamp: new Date(Date.now() - 1000).toISOString(),
  message: { id, model, usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: ctx - 10, output_tokens: out } },
  ...extra,
});

// ── route-subagent ──
const dispatch = (tool_input, session = 's-route') => run('hooks/route-subagent.mjs', { session_id: session, tool_name: 'Agent', tool_input });

test('general-purpose without model → sonnet + high effort, other fields kept', () => {
  const out = dispatch({ subagent_type: 'general-purpose', description: 'd', prompt: 'do T1' });
  assert.deepEqual(out.hookSpecificOutput.updatedInput, { subagent_type: 'general-purpose', description: 'd', prompt: 'do T1', model: 'sonnet', effort: 'high' });
  assert.equal(out.hookSpecificOutput.permissionDecision, undefined);
});

test('explicit opus on general-purpose is respected, effort set to medium', () => {
  const out = dispatch({ subagent_type: 'general-purpose', prompt: 'final review', model: 'opus' });
  assert.equal(out.hookSpecificOutput.updatedInput.model, 'opus');
  assert.equal(out.hookSpecificOutput.updatedInput.effort, 'medium');
});

test('implementer capped to sonnet unless #opus', () => {
  assert.equal(dispatch({ subagent_type: 'implementer', prompt: 'x', model: 'opus' }).hookSpecificOutput.updatedInput.model, 'sonnet');
  assert.equal(dispatch({ subagent_type: 'implementer', prompt: 'x #opus: tricky concurrency', model: 'opus' }), null);
  assert.equal(dispatch({ subagent_type: 'implementer', prompt: 'x' }), null, 'frontmatter decides');
  assert.equal(dispatch({ subagent_type: 'implementer', prompt: 'x', model: 'haiku' }), null, 'lower tier allowed');
});

test('Explore gets sonnet/medium; unknown or missing type untouched', () => {
  assert.deepEqual(
    { m: dispatch({ subagent_type: 'Explore', prompt: 'find' }).hookSpecificOutput.updatedInput.model },
    { m: 'sonnet' },
  );
  assert.equal(dispatch({ subagent_type: 'my-agent', prompt: 'x' }), null);
  assert.equal(dispatch({ prompt: 'fork?' }), null);
  const last = metrics().filter((m) => m.event === 'dispatch').at(-1);
  assert.equal(last.type, '(none)');
});

// ── guard-bigfile ──
test('big raw data is blocked, slices and pipes are not', () => {
  const dir = tmp('gon-data-');
  fs.writeFileSync(path.join(dir, 'big.csv'), Buffer.alloc(6 * 1024 * 1024, 'a'));
  fs.writeFileSync(path.join(dir, 'small.csv'), 'a,b\n1,2\n');
  fs.writeFileSync(path.join(dir, 'tiny.xlsx'), 'PK');
  const g = (tool_name, tool_input) => run('hooks/guard-bigfile.mjs', { session_id: 's', cwd: dir, tool_name, tool_input });
  assert.equal(g('Read', { file_path: path.join(dir, 'big.csv') }).hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(g('Read', { file_path: path.join(dir, 'big.csv'), limit: 100 }), null);
  assert.equal(g('Read', { file_path: path.join(dir, 'small.csv') }), null);
  assert.match(g('Read', { file_path: 'tiny.xlsx' }).hookSpecificOutput.permissionDecisionReason, /xlsx_inventory/);
  assert.equal(g('Bash', { command: 'cat big.csv' }).hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(g('Bash', { command: 'ls && cat "big.csv"' }).hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(g('Bash', { command: 'cat big.csv | wc -l' }), null);
  assert.equal(g('Bash', { command: 'cargo test' }), null);
});

// ── context-nudge ──
test('nudge: soft then hard, user message once per level', () => {
  const dir = tmp('gon-tr-');
  const s = 's-nudge';
  let f = transcript(dir, [{ type: 'user', message: { content: 'hi' } }, asst('m1', 'claude-opus-5-5', 50_000)]);
  assert.equal(run('hooks/context-nudge.mjs', { session_id: s, transcript_path: f }), null);
  f = transcript(dir, [asst('m1', 'claude-opus-5-5', 50_000), asst('m2', 'claude-opus-5-5', 320_000)]);
  const a = run('hooks/context-nudge.mjs', { session_id: s, transcript_path: f });
  assert.match(a.hookSpecificOutput.additionalContext, /soft limit/);
  assert.ok(a.systemMessage);
  const b = run('hooks/context-nudge.mjs', { session_id: s, transcript_path: f });
  assert.ok(b.hookSpecificOutput.additionalContext);
  assert.equal(b.systemMessage, undefined, 'user is told once');
  f = transcript(dir, [asst('m3', 'claude-opus-5-5', 360_000)]);
  const c = run('hooks/context-nudge.mjs', { session_id: s, transcript_path: f });
  assert.match(c.hookSpecificOutput.additionalContext, /hard limit/);
  assert.ok(c.systemMessage);
  // a sidechain entry must not count as main context
  f = transcript(dir, [asst('m4', 'claude-opus-5-5', 20_000), asst('m5', 'claude-sonnet-5-5', 390_000, 1, { isSidechain: true })]);
  assert.equal(run('hooks/context-nudge.mjs', { session_id: 's-side', transcript_path: f }), null);
});

test('nudge ignores pre-compaction usage', () => {
  const dir = tmp('gon-tr-');
  const s = 's-compact';
  const f = transcript(dir, [asst('m1', 'claude-opus-5-5', 370_000)]);
  run('hooks/session-start.mjs', { session_id: s, source: 'compact', cwd: dir });
  assert.equal(run('hooks/context-nudge.mjs', { session_id: s, transcript_path: f }), null);
});

// ── statusline ──
test('statusline prints context and kit version, and feeds the nudge hook', () => {
  fs.writeFileSync(path.join(GON, 'VERSION'), '9.8.7\n');
  const r = spawnSync('node', [path.join(RT, 'statusline.mjs')], {
    input: JSON.stringify({
      session_id: 's-sl', model: { id: 'claude-opus-5-5', display_name: 'Opus' }, effort: { level: 'xhigh' },
      context_window: { total_input_tokens: 330_000, context_window_size: 1_000_000 }, cost: { total_cost_usd: 1.234 },
      rate_limits: { five_hour: { used_percentage: 23.5 } }, workspace: { current_dir: KIT },
    }),
    encoding: 'utf8',
    env: { ...process.env, GON_HOME: GON },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Opus xhigh/);
  assert.match(r.stdout, /ctx 330k/);
  assert.match(r.stdout, /\/350k/);
  assert.match(r.stdout, /struct/);
  assert.match(r.stdout, /\$1\.23/);
  assert.match(r.stdout, /gon 9\.8\.7/);
  const out = run('hooks/context-nudge.mjs', { session_id: 's-sl' });
  assert.match(out.hookSpecificOutput.additionalContext, /330k/);
});

// ── session-start ──
test('session start injects progress and next plan task', () => {
  const repo = tmp('gon-repo-');
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, '.agents', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.agents', 'progress.md'), '# Progress\nNext step: T3');
  fs.writeFileSync(path.join(repo, '.agents', 'plans', '2026-12-06-x.md'), '- [x] T1 a\n- [ ] T2 [sonnet] build rollup\n');
  fs.mkdirSync(path.join(repo, 'src'));
  const out = run('hooks/session-start.mjs', { session_id: 's-start', source: 'startup', cwd: path.join(repo, 'src') });
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.match(ctx, /Next step: T3/);
  assert.match(ctx, /T2 \[sonnet\] build rollup/);
  assert.match(ctx, /structured mode/, 'structured gets the working-method profile');
  assert.match(ctx, /soft 300k \/ hard 350k/);
  const empty = run('hooks/session-start.mjs', { session_id: 's-empty', source: 'startup', cwd: tmp('gon-none-') });
  assert.match(empty.hookSpecificOutput.additionalContext, /structured mode/);
  assert.equal(run('hooks/session-start.mjs', { session_id: 's-empty-free', source: 'startup', cwd: tmp('gon-none-') }, { GON_MODE: 'free' }), null, 'free mode: no method injected');
  assert.equal(run('hooks/session-start.mjs', { session_id: 's-empty-native', source: 'startup', cwd: tmp('gon-none-') }, { GON_MODE: 'native' }), null, 'native mode: no method injected');
});

test('session start announces the reply language of gon run --lang, for the main session only', () => {
  const start = (extra, env) => run('hooks/session-start.mjs', { session_id: 's-reply', source: 'startup', cwd: tmp('gon-none-'), ...extra }, env);
  const line = /Reply language for this session: Vietnamese \(started with gon run --lang vi\)\. Code, identifiers, commit messages and code comments stay English\./;
  assert.match(start({}, { GON_REPLY_LANG: 'vi' }).hookSpecificOutput.additionalContext, line, 'structured');
  assert.match(start({}, { GON_REPLY_LANG: 'vi', GON_MODE: 'free' }).hookSpecificOutput.additionalContext, line, 'free');
  assert.equal(start({ agent_id: 'sub1' }, { GON_REPLY_LANG: 'vi' }), null, 'not for subagents');
  assert.equal(start({}, { GON_REPLY_LANG: 'en', GON_MODE: 'free' }), null, 'English is the default: nothing to say');
  assert.equal(start({}, { GON_REPLY_LANG: 'xx', GON_MODE: 'free' }), null, 'unknown code ignored');
  assert.equal(start({}, { GON_REPLY_LANG: '', GON_MODE: 'free' }), null, 'unset');
});

// ── plan-gate ──
test('plan gate denies once, then lets the revised plan through', () => {
  const first = run('hooks/plan-gate.mjs', { session_id: 's-plan', tool_name: 'ExitPlanMode', tool_input: {} });
  assert.equal(first.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(run('hooks/plan-gate.mjs', { session_id: 's-plan', tool_name: 'ExitPlanMode', tool_input: {} }), null);
  assert.equal(run('hooks/plan-gate.mjs', { session_id: 's-plan-native', tool_name: 'ExitPlanMode', tool_input: {} }, { GON_MODE: 'native' }), null, 'native: no gate');
});

// ── metrics hooks ──
test('session-end and subagent-stop log usage by model (dedup by message id)', () => {
  const dir = tmp('gon-tr-');
  const f = transcript(dir, [
    { type: 'user', timestamp: '2026-12-06T01:00:00Z', message: { content: 'build it' } },
    asst('a1', 'claude-opus-5-5', 30_000, 10),
    asst('a1', 'claude-opus-5-5', 30_000, 400),
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } },
    asst('a2', 'claude-opus-5-5', 45_000, 200),
  ]);
  run('hooks/session-end.mjs', { session_id: 's-end', reason: 'other', transcript_path: f });
  const end = metrics().filter((m) => m.event === 'session_end').at(-1);
  assert.equal(end.peak, 45_000);
  assert.equal(end.prompts, 1);
  assert.equal(end.main.opus.calls, 2);
  assert.equal(end.main.opus.output, 600);

  const sub = transcript(tmp('gon-sub-'), [asst('b1', 'claude-sonnet-5-5', 8_000, 50, { isSidechain: true })]);
  run('hooks/subagent-stop.mjs', { session_id: 's-end', agent_type: 'implementer', agent_id: 'x', agent_transcript_path: sub });
  const s = metrics().filter((m) => m.event === 'subagent').at(-1);
  assert.equal(s.usage.sonnet.calls, 1);
  assert.equal(s.type, 'implementer');
});
