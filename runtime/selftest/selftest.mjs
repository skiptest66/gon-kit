// `gon selftest`: run YOUR Claude Code binary against a local fake API, in a throwaway HOME that mirrors
// the installed kit, and check that every gon mechanism really reaches the model. No account, no cost.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GON_HOME, CLAUDE_DIR, loadConfig, hookGroups, t } from '../lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME = path.join(HERE, '..');
const MAIN = 'SELFTEST-MAIN';
const SUB = 'SELFTEST-SUB';

export async function selftest({ verbose = false } = {}) {
  const claude = process.env.GON_CLAUDE_BIN || spawnSync('sh', ['-c', 'command -v claude'], { encoding: 'utf8' }).stdout.trim();
  if (!claude) return fail(t('`claude` not found in PATH.'));
  const version = spawnSync(claude, ['--version'], { encoding: 'utf8' }).stdout.trim();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gon-selftest-'));
  const home = path.join(tmp, 'home');
  const gh = path.join(home, '.agents', 'gon');
  const cd = path.join(home, '.claude');
  const proj = path.join(tmp, 'proj');
  const cfg = loadConfig();

  // Mirror the installed kit into the throwaway HOME (so real metrics/state are never touched).
  fs.cpSync(RUNTIME, gh, { recursive: true });
  // Meter unthrottled here, so a short scripted session shows every line it would send.
  fs.writeFileSync(path.join(gh, 'config.json'), JSON.stringify({ ...cfg, meter: { everyTokens: 0, everyMinutes: 0 } }));
  for (const [src, dst] of [
    [path.join(CLAUDE_DIR, 'agents', 'gon'), path.join(cd, 'agents', 'gon')],
    [path.join(os.homedir(), '.agents', 'AGENTS.md'), path.join(home, '.agents', 'AGENTS.md')],
  ]) {
    if (fs.existsSync(src)) fs.cpSync(src, dst, { recursive: true });
  }
  fs.mkdirSync(cd, { recursive: true });
  fs.writeFileSync(path.join(cd, 'CLAUDE.md'), '@~/.agents/AGENTS.md\n');
  fs.writeFileSync(path.join(cd, 'settings.json'), JSON.stringify({
    hooks: hookGroups(gh),
    env: { CLAUDE_CODE_SUBAGENT_MODEL: 'sonnet', CLAUDE_CODE_SUBAGENT_EFFORT: 'high' },
  }));
  fs.mkdirSync(path.join(proj, '.agents'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.agents', 'progress.md'), '# Progress\nNext step: selftest-progress-marker\n');
  spawnSync('git', ['init', '-q'], { cwd: proj });

  const mock = spawn(process.execPath, [path.join(HERE, 'mock-api.mjs')], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise((ok, no) => {
    mock.stdout.on('data', (d) => {
      const m = String(d).match(/PORT (\d+)/);
      if (m) ok(Number(m[1]));
    });
    setTimeout(() => no(new Error('mock API did not start')), 5000);
  });
  const api = `http://127.0.0.1:${port}`;
  const control = async (p, body) => (await fetch(api + p, body ? { method: 'POST', body: JSON.stringify(body) } : {})).json();

  async function session(mode, plan, args = []) {
    await control('/__script', plan);
    const launcher = path.join(gh, 'bin', 'gon.mjs');
    const env = {
      PATH: process.env.PATH, HOME: home, TERM: 'dumb', LANG: process.env.LANG || 'C.UTF-8',
      ANTHROPIC_BASE_URL: api, ANTHROPIC_API_KEY: 'sk-ant-selftest', GON_CLAUDE_BIN: claude,
      DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    };
    const r = spawnSync(process.execPath, [launcher, 'run', mode, '-p', `${MAIN} ${plan.prompt || 'go'}`, '--model', 'opus', '--output-format', 'json', ...args], {
      cwd: proj, env, encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out = (r.stdout || '').trim().split('\n').reverse().map((l) => { try { return JSON.parse(l); } catch { return null; } }).find(Boolean);
    return { out, log: await control('/__log'), stderr: r.stderr };
  }

  const results = [];
  const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail });
  const mains = (log) => log.filter((x) => x.kind === 'main');
  const subs = (log) => log.filter((x) => x.kind === 'sub');
  const has = (x, s) => JSON.stringify(x.body.messages).includes(s);
  const sysText = (x) => (Array.isArray(x.body.system) ? x.body.system.map((b) => b.text || '').join('\n') : x.body.system || '');
  const size = (x) => JSON.stringify(x.body).length;

  try {
    // 1. native (plain `claude`): Claude Code's own prompt, plus memory and standing preferences; no method injected
    const s1 = await session('native', { main: [[{ type: 'text', text: 'ok' }]] });
    const m1 = mains(s1.log)[0];
    check(t('native: Claude Code system prompt kept as is'), m1 && !sysText(m1).includes('working with a person in their terminal') && sysText(m1).length > 3000, t('{n} chars', { n: m1 ? sysText(m1).length : 0 }));
    check(t('progress.md is loaded at session start'), m1 && has(m1, 'selftest-progress-marker'));
    check(t('~/.agents/AGENTS.md is imported via CLAUDE.md'), m1 && has(m1, 'Standing preferences'), fs.existsSync(path.join(home, '.agents', 'AGENTS.md')) ? '' : t('no AGENTS.md'));
    check(t('native: no process injected (profile/plan-gate/stop reminders)'), m1 && !has(m1, 'structured mode') && !has(m1, 'plan-gate') && !has(m1, '[gon] Context is'));

    // 2. free / bare: system prompt replaced, tools trimmed
    const s2 = await session('free', { main: [[{ type: 'text', text: 'ok' }]] });
    const m2 = mains(s2.log)[0];
    const allowed = new Set([...cfg.free.tools.split(','), 'DeferredToolPlaceholder']);
    const tools2 = (m2?.body.tools || []).map((tool) => tool.name);
    check(t('free: system prompt replaced'), m2 && sysText(m2).includes('working with a person in their terminal'));
    check(t('free: tool set matches free.tools'), m2 && tools2.every((tool) => allowed.has(tool)), tools2.join(','));
    const s2b = await session('bare', { main: [[{ type: 'text', text: 'ok' }]] });
    const m2b = mains(s2b.log)[0];
    const bareAllowed = new Set([...(cfg.free.bareTools || 'Bash,Agent').split(','), 'DeferredToolPlaceholder']);
    const toolsB = (m2b?.body.tools || []).map((tool) => tool.name);
    check(t('bare: only free.bareTools left'), m2b && toolsB.every((tool) => bareAllowed.has(tool)), toolsB.join(','));
    if (m1 && m2 && m2b) check(t('first call prefix: native {native}k chars · free {free}k · bare {bare}k', { native: Math.round(size(m1) / 1000), free: Math.round(size(m2) / 1000), bare: Math.round(size(m2b) / 1000) }), size(m2b) <= size(m2) && size(m2) < size(m1));

    // 3. native subagents: built-in without model → sonnet/high (env); an explicit choice is kept (no cap);
    //    meter after tool calls reaches the main model only and counts finished subagents by model.
    const agent = (id, input) => ({ type: 'tool_use', id, name: 'Agent', input: { description: id, run_in_background: false, ...input } });
    const s3 = await session('native', {
      main: [
        [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'echo selftest', description: 'echo' } }],
        [agent('t1', { prompt: `${SUB} t1`, subagent_type: 'general-purpose' })],
        [agent('t2', { prompt: `${SUB} t2`, subagent_type: 'implementer', model: 'opus' })],
        [{ type: 'text', text: 'done' }],
      ],
      sub: [[{ type: 'tool_use', id: 'sb1', name: 'Bash', input: { command: 'echo sub', description: 'echo' } }], [{ type: 'text', text: 'sub done' }], [{ type: 'text', text: 'impl done' }]],
    }, ['--allowedTools', 'Bash(echo *)', 'Agent']);
    const main3 = mains(s3.log);
    const sub3 = subs(s3.log);
    const gp = sub3.find((x) => has(x, `${SUB} t1`));
    const impl = sub3.find((x) => has(x, `${SUB} t2`));
    check(t('built-in subagent without a model → sonnet'), gp && /sonnet/.test(gp.model), gp?.model);
    check(t('subagent effort = high'), gp && gp.body.output_config?.effort === 'high', JSON.stringify(gp?.body.output_config));
    check(t('implementer called with opus → opus kept (no cap)'), impl && /opus/.test(impl.model), impl?.model);
    check(t('native: [meter] reaches the main model after a tool call'), main3.slice(1).some((x) => has(x, '[meter] context')));
    check(t('[meter] does not leak into subagents'), sub3.length > 0 && !sub3.some((x) => has(x, '[meter] context')), t('{n} subagent requests', { n: sub3.length }));
    check(t('[meter] counts finished subagents by model'), main3.some((x) => has(x, 'subagents done 1 (sonnet 1)')));

    // 4. free gets the same meter
    const s4 = await session('free', {
      main: [[{ type: 'tool_use', id: 'b2', name: 'Bash', input: { command: 'echo selftest', description: 'echo' } }], [{ type: 'text', text: 'done' }]],
    }, ['--allowedTools', 'Bash(echo *)']);
    check(t('free: [meter] reaches the main model after a tool call'), mains(s4.log).slice(1).some((x) => has(x, '[meter] context')));

    // 5. prompt-time meter on a resumed session past the max: reports it as a fact; the rule lives in AGENTS.md
    const first = await session('native', { main: [[{ type: 'text', text: 'ok' }]], ctxBase: cfg.context.hardTokens + 10_000 });
    const sid = first.out?.session_id;
    const s5 = sid ? await session('native', { main: [[{ type: 'text', text: 'ok' }]], ctxBase: 0, prompt: 'again' }, ['--resume', sid]) : { log: [] };
    const m5 = mains(s5.log);
    check(t('prompt-time meter (resume, past the {max}k max): reports "past max"', { max: Math.round(cfg.context.hardTokens / 1000) }), m5.some((x) => has(x, 'past max)')) && !m5.some((x) => has(x, '[gon] Context is')));
    check(t('the session-length rule is in the AGENTS.md the model gets'), m5.some((x) => has(x, 'Session length')));
  } finally {
    mock.kill();
    if (!verbose) fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log((verbose ? t('Claude Code {version} · fake API at localhost · temporary HOME: {tmp}', { version, tmp }) : t('Claude Code {version} · fake API at localhost · temporary HOME', { version })) + '\n');
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail && !r.ok ? `  (${r.detail})` : ''}`);
  const bad = results.filter((r) => !r.ok).length;
  console.log(bad ? t('\n{n} checks failed: this Claude Code version may have changed the hook format. Run again with --verbose to keep the temp directory.', { n: bad }) : t('\nEvery gon mechanism works on this Claude Code version.'));
  return bad ? 1 : 0;
}

function fail(msg) {
  console.error(msg);
  return 2;
}
