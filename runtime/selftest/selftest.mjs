// `gon selftest`: run YOUR Claude Code binary against a local fake API, in a throwaway HOME that mirrors
// the installed kit, and check that every gon mechanism really reaches the model. No account, no cost.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GON_HOME, CLAUDE_DIR, loadConfig, hookGroups } from '../lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME = path.join(HERE, '..');
const MAIN = 'SELFTEST-MAIN';
const SUB = 'SELFTEST-SUB';

export async function selftest({ verbose = false } = {}) {
  const claude = process.env.GON_CLAUDE_BIN || spawnSync('sh', ['-c', 'command -v claude'], { encoding: 'utf8' }).stdout.trim();
  if (!claude) return fail('Không tìm thấy `claude` trong PATH.');
  const version = spawnSync(claude, ['--version'], { encoding: 'utf8' }).stdout.trim();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gon-selftest-'));
  const home = path.join(tmp, 'home');
  const gh = path.join(home, '.agents', 'gon');
  const cd = path.join(home, '.claude');
  const proj = path.join(tmp, 'proj');
  const cfg = loadConfig();

  // Mirror the installed kit into the throwaway HOME (so real metrics/state are never touched).
  fs.cpSync(RUNTIME, gh, { recursive: true });
  fs.writeFileSync(path.join(gh, 'config.json'), JSON.stringify(cfg));
  for (const [src, dst] of [
    [path.join(CLAUDE_DIR, 'agents', 'gon'), path.join(cd, 'agents', 'gon')],
    [path.join(os.homedir(), '.agents', 'AGENTS.md'), path.join(home, '.agents', 'AGENTS.md')],
  ]) {
    if (fs.existsSync(src)) fs.cpSync(src, dst, { recursive: true });
  }
  fs.mkdirSync(cd, { recursive: true });
  fs.writeFileSync(path.join(cd, 'CLAUDE.md'), '@~/.agents/AGENTS.md\n');
  fs.writeFileSync(path.join(cd, 'settings.json'), JSON.stringify({
    hooks: hookGroups(gh, cfg),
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
    // 1. structured: profile, handoff note and standing preferences reach the model
    const s1 = await session('structured', { main: [[{ type: 'text', text: 'ok' }]] });
    const m1 = mains(s1.log)[0];
    check('structured: profile được nạp (SessionStart)', m1 && has(m1, '[gon · structured mode]'));
    check('progress.md được nạp đầu phiên', m1 && has(m1, 'selftest-progress-marker'));
    check('~/.agents/AGENTS.md được import qua CLAUDE.md', m1 && has(m1, 'Standing preferences'), fs.existsSync(path.join(home, '.agents', 'AGENTS.md')) ? '' : 'không có AGENTS.md');

    // 2. free: system prompt replaced, tools trimmed, no structured profile
    const s2 = await session('free', { main: [[{ type: 'text', text: 'ok' }]] });
    const m2 = mains(s2.log)[0];
    const allowed = new Set([...cfg.free.tools.split(','), 'DeferredToolPlaceholder']);
    const tools2 = (m2?.body.tools || []).map((t) => t.name);
    check('free: system prompt được thay', m2 && sysText(m2).includes('working with a person in their terminal'));
    check('free: bộ tool đúng free.tools', m2 && tools2.every((t) => allowed.has(t)), tools2.join(','));
    check('free: không có profile structured', m2 && !has(m2, '[gon · structured mode]'));
    const s2b = await session('bare', { main: [[{ type: 'text', text: 'ok' }]] });
    const m2b = mains(s2b.log)[0];
    const bareAllowed = new Set([...(cfg.free.bareTools || 'Bash,Agent').split(','), 'DeferredToolPlaceholder']);
    const toolsB = (m2b?.body.tools || []).map((t) => t.name);
    check('bare: chỉ còn free.bareTools', m2b && toolsB.every((t) => bareAllowed.has(t)), toolsB.join(','));
    if (m1 && m2 && m2b) check(`prefix call đầu: structured ${Math.round(size(m1) / 1000)}k ký tự · free ${Math.round(size(m2) / 1000)}k · bare ${Math.round(size(m2b) / 1000)}k`, size(m2b) <= size(m2) && size(m2) < size(m1));

    // 3. structured routing: built-in subagent gets sonnet/high, implementer is capped at sonnet
    const agent = (id, input) => ({ type: 'tool_use', id, name: 'Agent', input: { description: id, run_in_background: false, ...input } });
    const s3 = await session('structured', {
      main: [[agent('t1', { prompt: `${SUB} t1`, subagent_type: 'general-purpose' })], [agent('t2', { prompt: `${SUB} t2`, subagent_type: 'implementer', model: 'opus' })], [{ type: 'text', text: 'done' }]],
    });
    const sub3 = subs(s3.log);
    const gp = sub3.find((x) => has(x, `${SUB} t1`));
    const impl = sub3.find((x) => has(x, `${SUB} t2`));
    check('structured: general-purpose không ghi model → sonnet', gp && /sonnet/.test(gp.model), gp?.model);
    check('structured: effort của subagent = high', gp && gp.body.output_config?.effort === 'high', JSON.stringify(gp?.body.output_config));
    check('structured: implementer gọi opus → bị giới hạn sonnet', impl && /sonnet/.test(impl.model), impl?.model);

    // 4. free: meter after tool calls for the main model only; explicit opus kept
    const s4 = await session('free', {
      main: [[{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'echo selftest', description: 'echo' } }], [agent('t3', { prompt: `${SUB} t3`, subagent_type: 'implementer', model: 'opus' })], [{ type: 'text', text: 'done' }]],
      sub: [[{ type: 'tool_use', id: 'sb1', name: 'Bash', input: { command: 'echo sub', description: 'echo' } }], [{ type: 'text', text: 'sub done' }]],
    }, ['--allowedTools', 'Bash(echo *)', 'Agent']);
    const main4 = mains(s4.log);
    const sub4 = subs(s4.log);
    check('free: [meter] tới model chính sau tool call', main4.slice(1).some((x) => has(x, '[meter] context')));
    check('free: [meter] không lọt vào subagent', sub4.length > 0 && !sub4.some((x) => has(x, '[meter] context')), `${sub4.length} request subagent`);
    check('free: implementer gọi opus → giữ opus', sub4[0] && /opus/.test(sub4[0].model), sub4[0]?.model);

    // 5. structured: soft-limit notice on a resumed session past softTokens
    const first = await session('structured', { main: [[{ type: 'text', text: 'ok' }]], ctxBase: cfg.context.softTokens + 10_000 });
    const sid = first.out?.session_id;
    const s5 = sid ? await session('structured', { main: [[{ type: 'text', text: 'ok' }]], ctxBase: 0, prompt: 'again' }, ['--resume', sid]) : { log: [] };
    check(`structured: nhắc khi vượt ${Math.round(cfg.context.softTokens / 1000)}k (resume)`, mains(s5.log).some((x) => has(x, '[gon] Context is')));
  } finally {
    mock.kill();
    if (!verbose) fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`Claude Code ${version} · API giả tại localhost · HOME tạm${verbose ? `: ${tmp}` : ''}\n`);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail && !r.ok ? `  (${r.detail})` : ''}`);
  const bad = results.filter((r) => !r.ok).length;
  console.log(bad ? `\n${bad} kiểm tra hỏng: phiên bản Claude Code này có thể đã đổi định dạng hook. Chạy lại với --verbose để giữ thư mục tạm.` : '\nMọi cơ chế của gon hoạt động trên phiên bản Claude Code này.');
  return bad ? 1 : 0;
}

function fail(msg) {
  console.error(msg);
  return 2;
}
