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

// ── meter ──
const ctxFile = (dir, ctx, extra = {}) => transcript(dir, [asst(`m${ctx}`, 'claude-opus-5-5', ctx, 10, extra)]);

test('meter after tool calls: every mode, throttled, facts only', () => {
  const dir = tmp('gon-tr-');
  const s = 's-meter';
  const first = run('hooks/meter.mjs', { session_id: s, hook_event_name: 'PostToolUse', transcript_path: ctxFile(dir, 50_000) });
  assert.match(first.hookSpecificOutput.additionalContext, /^\[meter\] context 50k \(limit 350k, max 400k\) · 0 min · 1 tool calls$/);
  assert.equal(first.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.equal(run('hooks/meter.mjs', { session_id: s, hook_event_name: 'PostToolUse', transcript_path: ctxFile(dir, 65_000) }), null, '+15k: quiet');
  const grown = run('hooks/meter.mjs', { session_id: s, hook_event_name: 'PostToolUse', transcript_path: ctxFile(dir, 71_000) }, { GON_MODE: 'free' });
  assert.match(grown.hookSpecificOutput.additionalContext, /context 71k .*3 tool calls/);
  assert.doesNotMatch(grown.hookSpecificOutput.additionalContext, /finish|wrap|stop|don't|past/i);
  assert.equal(grown.systemMessage, undefined);
});

test('passing the limit and the max: reported at once, the person told once per level, reset after compact', () => {
  const dir = tmp('gon-tr-');
  const s = 's-limit';
  const post = (ctx) => run('hooks/meter.mjs', { session_id: s, hook_event_name: 'PostToolUse', transcript_path: ctxFile(dir, ctx) });
  post(340_000);
  const soft = post(351_000);
  assert.match(soft.hookSpecificOutput.additionalContext, /context 351k \(limit 350k, max 400k: past limit\)/, '+11k but crossing the limit is never throttled');
  assert.match(soft.systemMessage, /past the 350k limit/);
  assert.equal(post(352_000), null, 'same level: throttled again');
  const hard = post(401_000);
  assert.match(hard.hookSpecificOutput.additionalContext, /past max\)/);
  assert.match(hard.systemMessage, /past the 400k max/);
  const prompt = run('hooks/meter.mjs', { session_id: s, hook_event_name: 'UserPromptSubmit', transcript_path: ctxFile(dir, 402_000) });
  assert.equal(prompt.systemMessage, undefined, 'told once');
  run('hooks/session-start.mjs', { session_id: s, source: 'compact', cwd: dir });
  assert.equal(post(380_000), null, 'pre-compaction usage: nothing measured, nothing said');
  const later = { timestamp: new Date(Date.now() + 60_000).toISOString() }; // usage written after the compaction
  const again = run('hooks/meter.mjs', { session_id: s, hook_event_name: 'PostToolUse', transcript_path: ctxFile(dir, 355_000, later) });
  assert.match(again.systemMessage, /past the 350k limit/, 'a new crossing after /compact is reported again');
});

test('meter at each prompt: the model gets facts, never an order, however large the context', () => {
  const dir = tmp('gon-tr-');
  assert.equal(run('hooks/meter.mjs', { session_id: 's-p0', hook_event_name: 'UserPromptSubmit' }), null, 'nothing known yet: silent');
  const out = run('hooks/meter.mjs', { session_id: 's-p1', hook_event_name: 'UserPromptSubmit', transcript_path: ctxFile(dir, 900_000) });
  assert.equal(out.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.match(out.hookSpecificOutput.additionalContext, /^\[meter\] context 900k \(limit 350k, max 400k: past max\)/);
  assert.doesNotMatch(out.hookSpecificOutput.additionalContext, /wrap|finish|stop|clear/i, 'what to do is in AGENTS.md');
  assert.match(out.systemMessage, /past the 400k max/, 'the person is told');
  assert.equal(run('hooks/meter.mjs', { session_id: 's-p1', hook_event_name: 'UserPromptSubmit', transcript_path: ctxFile(dir, 900_000) }).hookSpecificOutput.hookEventName, 'UserPromptSubmit', 'not throttled at prompts');
});

test('meter: subagents get none, sidechain usage and pre-compaction usage do not count', () => {
  const dir = tmp('gon-tr-');
  assert.equal(run('hooks/meter.mjs', { session_id: 's-sub', hook_event_name: 'PostToolUse', transcript_path: ctxFile(dir, 80_000), agent_id: 'a1' }), null);
  assert.ok(!fs.existsSync(path.join(GON, 'state', 's-sub.json')), 'subagent tool calls are not counted');
  const side = transcript(dir, [asst('m4', 'claude-opus-5-5', 20_000), asst('m5', 'claude-sonnet-5-5', 390_000, 1, { isSidechain: true })]);
  assert.match(run('hooks/meter.mjs', { session_id: 's-side', hook_event_name: 'UserPromptSubmit', transcript_path: side }).hookSpecificOutput.additionalContext, /context 20k/);
  const old = ctxFile(dir, 370_000);
  run('hooks/session-start.mjs', { session_id: 's-compact', source: 'compact', cwd: dir });
  assert.equal(run('hooks/meter.mjs', { session_id: 's-compact', hook_event_name: 'UserPromptSubmit', transcript_path: old }), null);
});

// ── statusline ──
test('statusline shows mode, context of window, cost, kit version; the meter reuses its snapshot', () => {
  fs.writeFileSync(path.join(GON, 'VERSION'), '9.8.7\n');
  const r = spawnSync('node', [path.join(RT, 'statusline.mjs')], {
    input: JSON.stringify({
      session_id: 's-sl', model: { id: 'claude-opus-5-5', display_name: 'Opus' }, effort: { level: 'xhigh' },
      context_window: { total_input_tokens: 330_000, context_window_size: 1_000_000 }, cost: { total_cost_usd: 1.234 },
      rate_limits: { five_hour: { used_percentage: 23.5 } }, workspace: { current_dir: KIT },
    }),
    encoding: 'utf8',
    env: { ...process.env, GON_HOME: GON, GON_LANG: 'en' },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /native.*Opus xhigh/);
  assert.match(r.stdout, /ctx 330k.*\/350k/);
  assert.match(r.stdout, /\$1\.23/);
  assert.match(r.stdout, /gon 9\.8\.7/);
  const out = run('hooks/meter.mjs', { session_id: 's-sl', hook_event_name: 'UserPromptSubmit' });
  assert.match(out.hookSpecificOutput.additionalContext, /context 330k of 1M \(limit 350k, max 400k\) · cost \$1\.23/);
});

// ── session-start ──
test('session start injects progress and next plan task, and nothing else', () => {
  const repo = tmp('gon-repo-');
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, '.agents', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.agents', 'progress.md'), '# Progress\nNext step: T3');
  fs.writeFileSync(path.join(repo, '.agents', 'plans', '2026-12-06-x.md'), '- [x] T1 a\n- [ ] T2 build rollup\n');
  fs.mkdirSync(path.join(repo, 'src'));
  const out = run('hooks/session-start.mjs', { session_id: 's-start', source: 'startup', cwd: path.join(repo, 'src') });
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.match(ctx, /Next step: T3/);
  assert.match(ctx, /Next unchecked: - \[ \] T2 build rollup/);
  assert.equal(run('hooks/session-start.mjs', { session_id: 's-empty', source: 'startup', cwd: tmp('gon-none-') }), null, 'no memory: nothing injected');
  assert.equal(run('hooks/session-start.mjs', { session_id: 's-agent', source: 'startup', cwd: repo, agent_id: 'a1' }), null);
  assert.equal(metrics().filter((m) => m.event === 'session_start' && m.session === 's-start')[0].mode, 'native');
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
  run('hooks/subagent-stop.mjs', { session_id: 's-end', agent_type: 'general-purpose', agent_id: 'y', agent_transcript_path: sub });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(GON, 'state', 's-end.json'), 'utf8')).subagents, { sonnet: 2 }, 'meter counts finished subagents by model');
});

test('transcript summary reads Claude Code cost-state (cost incl. subagents, lines changed)', async () => {
  const { summarizeTranscript } = await import(path.join(RT, 'lib.mjs'));
  const dir = tmp('gon-cost-');
  const f = transcript(dir, [
    asst('c1', 'claude-opus-5-5', 20_000),
    { type: 'cost-state', totalCostUSD: 0.1, totalLinesAdded: 3, totalLinesRemoved: 1, modelUsage: {} },
    asst('c2', 'claude-opus-5-5', 30_000),
    { type: 'cost-state', totalCostUSD: 0.25, totalLinesAdded: 12, totalLinesRemoved: 4, modelUsage: { 'claude-opus-5-5': { costUSD: 0.2 }, 'claude-sonnet-5-5': { costUSD: 0.05 } } },
  ]);
  const s = await summarizeTranscript(f);
  assert.deepEqual(s.cost, { usd: 0.25, linesAdded: 12, linesRemoved: 4, byModel: { opus: 0.2, sonnet: 0.05 } });
  const two = await summarizeTranscript(transcript(tmp('gon-cost2-'), [
    { type: 'cost-state', totalCostUSD: 0.3, modelUsage: { 'claude-opus-4-8': { costUSD: 0.1 }, 'claude-opus-5-5': { costUSD: 0.2 } } },
  ]));
  assert.equal(two.cost.byModel.opus.toFixed(2), '0.30', 'two versions of one family are summed');
  assert.equal(s.firstCtx, 20_000);
});
