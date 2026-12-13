#!/usr/bin/env node
// gon: init a repo, check the setup, report usage before/after installing gon-kit.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  GON_HOME, CLAUDE_DIR, loadConfig, readMetrics, summarizeTranscript, addUsage, projectRoot, modelFamily,
} from '../lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES = path.join(HERE, '..', 'templates', 'project');
const [cmd, ...args] = process.argv.slice(2);
const exists = (p) => fs.existsSync(p);
const read = (p) => fs.readFileSync(p, 'utf8');
const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)));

// ───────────────────────────── init ─────────────────────────────
function cmdInit(args) {
  const force = args.includes('--force');
  const root = projectRoot(process.cwd());
  const units = detectUnits(root);
  const pm = units.find((u) => u.kind === 'node')?.pm;
  const done = [];

  const cmds = [];
  if (units.some((u) => u.kind === 'compose'))
    cmds.push('- Services: `docker compose up -d` (data lives in volumes: never `down -v` without asking)');
  for (const u of units) {
    const at = u.dir === '.' ? '' : ` (in \`${u.dir}/\`)`;
    if (u.kind === 'rust') cmds.push(`- Rust test one${at}: \`cargo test -p <crate> <name>\``);
    if (u.kind === 'node') {
      if (u.scripts.dev) cmds.push(`- Dev${at}: \`${u.pm} run dev\``);
      if (u.scripts.test) cmds.push(`- JS test${at}: \`${u.pm} run test\` (add the file path to run one)`);
    }
  }

  const agents = path.join(root, 'AGENTS.md');
  if (!exists(agents) || force) {
    const body = read(path.join(TEMPLATES, 'AGENTS.md'))
      .replace('{{name}}', path.basename(root))
      .replace('{{commands}}', cmds.join('\n') || '- <dev / test commands>');
    fs.writeFileSync(agents, body);
    done.push('AGENTS.md');
  }
  const claude = path.join(root, 'CLAUDE.md');
  if (exists(claude) && !/^@AGENTS\.md\s*$/m.test(read(claude))) {
    fs.appendFileSync(claude, '\n@AGENTS.md\n');
    done.push('CLAUDE.md (+ @AGENTS.md: CLAUDE.md có mặt thì Claude Code không tự đọc AGENTS.md)');
  }

  const verify = path.join(root, 'scripts', 'verify');
  if (!exists(verify) || force) {
    fs.mkdirSync(path.dirname(verify), { recursive: true });
    fs.writeFileSync(verify, verifyScript(units), { mode: 0o755 });
    done.push('scripts/verify');
  }

  const dot = path.join(root, '.agents');
  fs.mkdirSync(path.join(dot, 'plans'), { recursive: true });
  fs.mkdirSync(path.join(dot, 'decisions'), { recursive: true });
  const copies = [
    ['progress.md', path.join(dot, 'progress.md')],
    ['decision.md', path.join(dot, 'decisions', '0000-template.md')],
  ];
  for (const [src, dst] of copies) {
    if (!exists(dst)) {
      fs.copyFileSync(path.join(TEMPLATES, src), dst);
      done.push(path.relative(root, dst));
    }
  }
  if (!exists(path.join(dot, 'plans', '.gitkeep'))) fs.writeFileSync(path.join(dot, 'plans', '.gitkeep'), '');

  console.log(`Repo: ${root}`);
  console.log(`Phát hiện: ${units.map((u) => `${u.kind}${u.dir === '.' ? '' : ' @' + u.dir}${u.pm ? ' (' + u.pm + ')' : ''}`).join(', ') || 'không rõ stack'}`);
  console.log(done.length ? `Đã tạo/cập nhật:\n  ${done.join('\n  ')}` : 'Không có gì mới (dùng --force để ghi đè AGENTS.md và scripts/verify).');
  console.log('\nViệc của bạn: sửa phần "What this is" và "Map" trong AGENTS.md, chạy thử scripts/verify một lần.');
  if (pm === undefined && units.length === 0) console.log('scripts/verify chưa có bước nào: hãy thêm lệnh build/test.');
}

function detectUnits(root) {
  const units = [];
  if (['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml'].some((f) => exists(path.join(root, f))))
    units.push({ kind: 'compose', dir: '.' });
  const dirs = ['.'];
  for (const d of fs.readdirSync(root, { withFileTypes: true }))
    if (d.isDirectory() && !d.name.startsWith('.') && !['node_modules', 'target', 'dist', 'build', 'vendor'].includes(d.name))
      dirs.push(d.name);
  for (const dir of dirs) {
    const abs = path.join(root, dir);
    if (exists(path.join(abs, 'Cargo.toml')) && !(dir !== '.' && units.some((u) => u.kind === 'rust' && u.dir === '.')))
      units.push({ kind: 'rust', dir });
    if (exists(path.join(abs, 'package.json'))) {
      let scripts = {};
      try {
        scripts = JSON.parse(read(path.join(abs, 'package.json'))).scripts || {};
      } catch {}
      const lock = (f) => exists(path.join(abs, f)) || exists(path.join(root, f));
      const pm = lock('pnpm-lock.yaml') ? 'pnpm' : lock('bun.lock') || lock('bun.lockb') ? 'bun' : lock('yarn.lock') ? 'yarn' : 'npm';
      units.push({ kind: 'node', dir, pm, scripts });
    }
  }
  return units;
}

function verifyScript(units) {
  const steps = [];
  for (const u of units) {
    if (u.kind === 'rust') {
      steps.push(`step ${u.dir} cargo fmt --check`, `step ${u.dir} cargo clippy --all-targets --quiet -- -D warnings`, `step ${u.dir} cargo test --quiet`);
    }
    if (u.kind === 'node') {
      const s = u.scripts;
      const typecheck = ['typecheck', 'type-check', 'check-types', 'tsc'].find((n) => s[n]);
      if (s.lint) steps.push(`step ${u.dir} ${u.pm} run lint`);
      if (typecheck) steps.push(`step ${u.dir} ${u.pm} run ${typecheck}`);
      if (s.test) steps.push(`step ${u.dir} ${u.pm} run test`);
    }
  }
  if (!steps.length) steps.push('echo "scripts/verify chưa được cấu hình: thêm các bước build/lint/test vào đây"; exit 1');
  return `#!/usr/bin/env bash
# The one command an agent runs before saying "done". Keep it under ~2 minutes.
# Stops at the first failing step and prints only its last lines, to save context.
set -uo pipefail
cd "$(dirname "$0")/.."
# To run steps inside a container instead of the host, e.g.: RUN="docker compose exec -T app"
RUN="\${RUN:-}"
TAIL="\${VERIFY_TAIL:-60}"
step() {
  local dir="$1"; shift
  printf '▶ (%s) %s\\n' "$dir" "$*"
  local out
  if ! out=$(cd "$dir" && $RUN "$@" 2>&1); then
    printf '%s\\n' "$out" | tail -n "$TAIL"
    printf '✗ verify failed at: %s\\n' "$*"
    exit 1
  fi
}

${steps.join('\n')}
echo "✓ verify passed"
`;
}

// ───────────────────────────── doctor ─────────────────────────────
function cmdDoctor() {
  const say = (ok, msg) => console.log(`${ok === true ? '✓' : ok === false ? '✗' : '!'} ${msg}`);
  const major = Number(process.versions.node.split('.')[0]);
  say(major >= 18, `Node ${process.versions.node}${major < 18 ? ' (cần >= 18)' : ''}`);

  const v = spawnSync('claude', ['--version'], { encoding: 'utf8' });
  const ver = (v.stdout || '').match(/(\d+)\.(\d+)\.(\d+)/);
  if (!ver) say(null, 'Không chạy được `claude --version`');
  else {
    const [maj, min, pat] = ver.slice(1).map(Number);
    const atLeast = (a, b, c) => maj > a || (maj === a && (min > b || (min === b && pat >= c)));
    say(atLeast(2, 1, 292), `Claude Code ${ver[0]}${atLeast(2, 1, 292) ? '' : ': cần >= 2.1.292 để hook đặt được effort cho subagent'}`);
  }

  const state = readJson(path.join(GON_HOME, 'install-state.json'));
  say(!!state, state ? `gon-kit ${state.version} cài lúc ${state.installedAt}` : 'Chưa thấy install-state.json (chưa cài?)');

  const claudeMd = path.join(CLAUDE_DIR, 'CLAUDE.md');
  say(exists(claudeMd) && read(claudeMd).includes('@~/.agents/AGENTS.md'), `${claudeMd} import @~/.agents/AGENTS.md`);

  const settings = readJson(path.join(CLAUDE_DIR, 'settings.json')) || {};
  const ours = JSON.stringify(settings.hooks || {}).split(path.join(GON_HOME, 'hooks')).length - 1;
  const cfgNow = loadConfig();
  const expected = cfgNow.bigFile.enabled ? 8 : 7;
  say(ours >= expected, `${ours}/${expected} hook của gon trong settings.json${cfgNow.bigFile.enabled ? '' : ' (chặn file lớn đang tắt)'}`);
  say(true, `Mode mặc định của \`gon run\`: ${cfgNow.defaultMode} · ngưỡng context ${k(cfgNow.context.softTokens)}/${k(cfgNow.context.hardTokens)} · free tools: ${cfgNow.free.tools}`);
  const sl = settings.statusLine?.command || '';
  say(sl.includes(GON_HOME) ? true : null, sl.includes(GON_HOME) ? 'Statusline của gon' : 'Statusline khác: hook nhắc context sẽ đọc transcript thay thế');
  say(!!settings.env?.CLAUDE_CODE_SUBAGENT_MODEL, `CLAUDE_CODE_SUBAGENT_MODEL=${settings.env?.CLAUDE_CODE_SUBAGENT_MODEL || '(chưa đặt)'}`);

  for (const a of ['implementer', 'reviewer', 'data-prober'])
    say(exists(path.join(CLAUDE_DIR, 'agents', 'gon', `${a}.md`)), `agent ${a}`);
  for (const s of ['big-data', 'slice', 'run-plan', 'wrap'])
    say(exists(path.join(CLAUDE_DIR, 'skills', s, 'SKILL.md')), `skill /${s}`);
  say(!!which('duckdb') || null, which('duckdb') ? 'duckdb CLI' : 'Chưa có duckdb CLI (khuyến nghị cho data-prober)');
  say(!!which('python3') || null, which('python3') ? 'python3' : 'Chưa có python3 (cần cho xlsx_inventory.py)');

  // What every session pays before you type anything.
  console.log('\nƯớc lượng phần luôn nạp mỗi phiên (≈ ký tự/3.5):');
  const root = projectRoot(process.cwd());
  const rows = [];
  rows.push(['~/.claude/CLAUDE.md + import', withImports(claudeMd)]);
  rows.push(['~/.claude/rules không có paths', listFiles(path.join(CLAUDE_DIR, 'rules'), (f) => f.endsWith('.md'))
    .filter((f) => !/^---[\s\S]*?\bpaths:/m.test(read(f))).reduce((n, f) => n + read(f).length, 0)]);
  const projMd = ['CLAUDE.md', '.claude/CLAUDE.md'].map((f) => path.join(root, f)).find(exists);
  rows.push([`repo: ${projMd ? path.relative(root, projMd) : 'AGENTS.md'}`, withImports(projMd || path.join(root, 'AGENTS.md'))]);
  const skills = [
    ...listFiles(path.join(CLAUDE_DIR, 'skills'), (f) => path.basename(f) === 'SKILL.md', 2),
    ...listFiles(path.join(CLAUDE_DIR, 'plugins'), (f) => path.basename(f) === 'SKILL.md', 8),
    ...listFiles(path.join(root, '.claude', 'skills'), (f) => path.basename(f) === 'SKILL.md', 2),
  ];
  const listed = skills.map(frontmatter).filter((fm) => fm['disable-model-invocation'] !== 'true');
  rows.push([`mô tả ${listed.length} skill (trên ${skills.length})`, listed.reduce((n, fm) => n + Math.min(1536, (fm.description || '').length + (fm.when_to_use || '').length) + (fm.name || '').length + 4, 0)]);
  const agentFiles = [
    ...listFiles(path.join(CLAUDE_DIR, 'agents'), (f) => f.endsWith('.md'), 3),
    ...listFiles(path.join(root, '.claude', 'agents'), (f) => f.endsWith('.md'), 3),
    ...listFiles(path.join(CLAUDE_DIR, 'plugins'), (f) => f.endsWith('.md') && f.includes(`${path.sep}agents${path.sep}`), 8),
  ];
  rows.push([`mô tả ${agentFiles.length} subagent`, agentFiles.map(frontmatter).reduce((n, fm) => n + (fm.description || '').length + (fm.name || '').length + 4, 0)]);
  let total = 0;
  for (const [label, chars] of rows) {
    const t = Math.round(chars / 3.5);
    total += t;
    console.log(`  ${label.padEnd(38)} ~${k(t)} token`);
  }
  console.log(`  ${'TỔNG (chưa tính system prompt + tool)'.padEnd(38)} ~${k(total)} token`);

  const cj = readJson(path.join(os.homedir(), '.claude.json')) || {};
  const userMcp = Object.keys(cj.mcpServers || {});
  const projMcp = Object.keys(cj.projects?.[root]?.mcpServers || {});
  const fileMcp = Object.keys(readJson(path.join(root, '.mcp.json'))?.mcpServers || {});
  const mcp = [...new Set([...userMcp, ...projMcp, ...fileMcp])];
  say(mcp.length <= 3 ? true : null, `MCP server cho repo này: ${mcp.length}${mcp.length ? ' (' + mcp.join(', ') + ')' : ''}${mcp.length > 3 ? ': mỗi server thêm mô tả tool vào context, chỉ bật cái cần' : ''}`);
}

function withImports(file, depth = 0) {
  if (!file || !exists(file) || depth > 4) return 0;
  const text = read(file);
  let n = text.length;
  for (const m of text.matchAll(/^@(\S+)\s*$/gm)) {
    const target = m[1].startsWith('~/') ? path.join(os.homedir(), m[1].slice(2)) : path.resolve(path.dirname(file), m[1]);
    n += withImports(target, depth + 1);
  }
  return n;
}

function frontmatter(file) {
  const m = read(file).match(/^---\n([\s\S]*?)\n---/);
  const out = {};
  if (!m) return out;
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

function listFiles(dir, pred, maxDepth = 3, depth = 0) {
  if (!exists(dir) || depth > maxDepth) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && e.name !== 'node_modules' && !e.name.startsWith('.')) out.push(...listFiles(p, pred, maxDepth, depth + 1));
    else if (e.isFile() && pred(p)) out.push(p);
  }
  return out;
}

const which = (bin) => spawnSync('sh', ['-c', `command -v ${bin}`], { encoding: 'utf8' }).stdout.trim();
function readJson(p) {
  try {
    return JSON.parse(read(p));
  } catch {
    return null;
  }
}

// ───────────────────────────── report ─────────────────────────────
async function cmdReport(args) {
  const days = Number(args[args.indexOf('--days') + 1]) || 14;
  const asJson = args.includes('--json');
  const cfg = loadConfig();
  const state = readJson(path.join(GON_HOME, 'install-state.json'));
  const installed = state?.installedAt ? Date.parse(state.installedAt) : null;
  const now = Date.now();
  const span = days * 86_400_000;
  const metrics = readMetrics();
  // Which gon mode each session ran in (from SessionStart); bench runs are left out of the report.
  const sessionMode = new Map();
  const benchSessions = new Set();
  for (const m of metrics) {
    if (m.event !== 'session_start' || !m.session) continue;
    if (m.bench) benchSessions.add(m.session);
    if (!sessionMode.has(m.session)) sessionMode.set(m.session, m.mode || 'structured');
  }
  const windows = installed
    ? [
        { label: 'Trước khi cài', from: installed - span, to: installed },
        { label: 'Sau · structured', from: installed, to: Infinity, mode: 'structured' },
        { label: 'Sau · free', from: installed, to: Infinity, mode: 'free' },
      ]
    : [{ label: `${days} ngày qua`, from: now - span, to: now }];

  const files = listFiles(path.join(CLAUDE_DIR, 'projects'), (f) => f.endsWith('.jsonl'), 4).map((f) => {
    const sub = path.basename(f).startsWith('agent-') || path.basename(path.dirname(f)) === 'subagents';
    const session = sub ? path.basename(path.dirname(path.dirname(f))) : path.basename(f, '.jsonl');
    return { f, sub, session, mtime: fs.statSync(f).mtimeMs, mode: sessionMode.get(session) || 'structured' };
  });
  const results = [];
  for (const w of windows) {
    const inWin = files.filter((x) => x.mtime >= w.from && x.mtime < w.to && !benchSessions.has(x.session) && (!w.mode || x.mode === w.mode));
    if (w.mode === 'free' && !inWin.length) continue;
    process.stderr.write(`${w.label}: đọc ${inWin.length} transcript…\n`);
    const r = { label: w.label, sessions: 0, peaks: [], prefixes: [], prompts: [], costs: [], added: 0, removed: 0, main: {}, sub: {} };
    for (const x of inWin) {
      let s;
      try {
        s = await summarizeTranscript(x.f);
      } catch {
        continue;
      }
      if (x.sub) {
        addUsage(r.sub, s.main);
        addUsage(r.sub, s.side);
        continue;
      }
      addUsage(r.sub, s.side);
      if (!Object.keys(s.main).length) continue;
      r.sessions++;
      r.peaks.push(s.peak);
      if (s.firstCtx) r.prefixes.push(s.firstCtx);
      r.prompts.push(s.prompts);
      if (s.cost?.usd != null) r.costs.push(s.cost.usd);
      r.added += s.cost?.linesAdded || 0;
      r.removed += s.cost?.linesRemoved || 0;
      addUsage(r.main, s.main);
    }
    const ms = metrics.filter(
      (m) => Date.parse(m.ts) >= w.from && Date.parse(m.ts) < w.to && !benchSessions.has(m.session) &&
        (!w.mode || (m.mode || sessionMode.get(m.session) || 'structured') === w.mode),
    );
    r.hooks = {
      dispatch: ms.filter((m) => m.event === 'dispatch').length,
      changed: ms.filter((m) => m.event === 'dispatch' && m.changed).length,
      finalModels: countBy(ms.filter((m) => m.event === 'dispatch'), (m) => m.final?.model || 'mặc định của agent'),
      nudgeSoft: ms.filter((m) => m.event === 'nudge' && m.level === 'soft').length,
      nudgeHard: ms.filter((m) => m.event === 'nudge' && m.level === 'hard').length,
      planGate: ms.filter((m) => m.event === 'plan-gate').length,
      guard: ms.filter((m) => m.event === 'guard').length,
    };
    results.push(r);
  }
  if (asJson) return console.log(JSON.stringify(results, null, 1));

  const soft = cfg.context.softTokens;
  const rows = [
    ['Số phiên', (r) => r.sessions],
    ['Context đỉnh: trung vị', (r) => k(pct(r.peaks, 50))],
    ['Context đỉnh: p90', (r) => k(pct(r.peaks, 90))],
    [`% phiên vượt ${k(soft)}`, (r) => (r.sessions ? Math.round((100 * r.peaks.filter((p) => p >= soft).length) / r.sessions) + '%' : '-')],
    ['Call đầu tiên (prefix): trung vị', (r) => k(pct(r.prefixes, 50))],
    ['Prompt/phiên: trung vị', (r) => pct(r.prompts, 50)],
    ['Main: lượt gọi theo model', (r) => fmtModels(r.main, 'calls')],
    ['Main: output token', (r) => fmtModels(r.main, 'output')],
    ['Subagent: lượt gọi theo model', (r) => fmtModels(r.sub, 'calls')],
    ['Subagent: % lượt gọi trên opus', (r) => share(r.sub, 'opus')],
    ['Subagent: output token', (r) => fmtModels(r.sub, 'output')],
  ];
  rows.push(['Chi phí (Claude Code ghi): tổng', (r) => (r.costs.length ? usd(r.costs.reduce((a, b) => a + b, 0)) : '-')]);
  rows.push(['Chi phí/phiên: trung vị', (r) => (r.costs.length ? usd(pct(r.costs, 50)) : '-')]);
  rows.push(['Dòng +/− qua Edit/Write', (r) => (r.sessions ? `+${r.added}/−${r.removed}` : '-')]);
  if (cfg.prices) rows.push(['Ước tính USD (giá trong config)', (r) => '$' + (cost(r.main, cfg.prices) + cost(r.sub, cfg.prices)).toFixed(2)]);
  const w0 = 35;
  const colW = 30;
  console.log('\n' + ''.padEnd(w0) + results.map((r) => r.label.padEnd(colW)).join(''));
  for (const [label, f] of rows) console.log(label.padEnd(w0) + results.map((r) => String(r.sessions ? f(r) : '-').padEnd(colW)).join(''));

  for (const r of results.slice(installed ? 1 : 0)) {
    const h = r.hooks;
    if (!installed || h.dispatch + h.nudgeSoft + h.guard + h.planGate === 0) continue;
    console.log(`\nHook (${r.label}):
  Subagent được gọi: ${h.dispatch}, hook sửa model/effort: ${h.changed}; model cuối: ${Object.entries(h.finalModels).map(([m, n]) => `${m} ${n}`).join(', ')}
  Nhắc context: soft ${h.nudgeSoft}, hard ${h.nudgeHard} · plan-gate: ${h.planGate} · chặn đọc file lớn: ${h.guard}`);
  }
  console.log('\nGhi chú: "Trước" lấy theo thời điểm sửa transcript; phiên bench không tính. Số phiên ít thì đừng vội kết luận; so sánh có kiểm soát: gon bench.');
}

const usd = (n) => (n == null ? '?' : '$' + (n < 1 ? n.toFixed(3) : n.toFixed(2)));
const countBy = (xs, f) => xs.reduce((o, x) => ((o[f(x)] = (o[f(x)] || 0) + 1), o), {});
function pct(xs, p) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}
const fmtModels = (u, f) => Object.entries(u).sort((a, b) => b[1][f] - a[1][f]).map(([m, t]) => `${m} ${k(t[f])}`).join(' · ') || '-';
function share(u, fam) {
  const all = Object.values(u).reduce((n, t) => n + t.calls, 0);
  return all ? Math.round((100 * (u[fam]?.calls || 0)) / all) + '%' : '-';
}
function cost(u, prices) {
  let usd = 0;
  for (const [m, t] of Object.entries(u)) {
    const p = prices[m];
    if (!p) continue;
    usd += (t.input * (p.input || 0) + t.cacheRead * (p.cacheRead || 0) + t.cacheWrite * (p.cacheWrite || 0) + t.output * (p.output || 0)) / 1e6;
  }
  return usd;
}

// ───────────────────────────── run / mode ─────────────────────────────
// free: Claude Code's system prompt is replaced by a ~200-word runtime description and the tool set is trimmed.
// structured: plain Claude Code plus gon's working-method profile (injected by the SessionStart hook).
// bare: free with the smallest tool set (free.bareTools, default Bash,Agent), closest to FreeHand's single shell.
// Lets a bench separate the effect of the short prompt from the effect of fewer tools.
function launchSpec(m, extraArgs, cwd, cfg) {
  const env = { ...process.env, GON_MODE: m === 'bare' ? 'free' : m };
  if (m !== 'free' && m !== 'bare') return { claudeArgs: extraArgs, env };
  const tools = m === 'bare' ? cfg.free.bareTools || 'Bash,Agent' : cfg.free.tools;
  // --system-prompt replaces the whole default prompt, including its cwd/env/git sections, so we fill those in.
  const prompt = read(path.join(HERE, '..', 'profiles', 'free-system.md'))
    .replace('{{cwd}}', cwd)
    .replace('{{platform}}', `${os.platform()} ${os.release()}`)
    .replace('{{date}}', new Date().toISOString().slice(0, 10))
    .replace('{{tools}}', tools.split(',').join(', '))
    .replace('{{toolNotes}}', toolNotes(tools.split(',')))
    .replace('{{budget}}', k(cfg.context.hardTokens));
  // User args first, our flags last: `--tools <tools...>` is variadic and would swallow a positional prompt after it.
  return { claudeArgs: [...extraArgs, '--system-prompt', prompt, '--tools', tools], env };
}

// Describe only the tools this session really has.
function toolNotes(tools) {
  const notes = {
    Bash: 'Bash takes a timeout you choose and can run long jobs in the background.',
    Agent: 'Agent starts a subagent in its own context that returns a summary; built-in subagents run on Sonnet unless you pass a model, custom ones on the model in their definition.',
    Skill: 'Skill loads a knowledge pack from the list you are given.',
  };
  return tools.filter((t) => notes[t]).map((t) => ' ' + notes[t]).join('');
}

const claudeBin = () => process.env.GON_CLAUDE_BIN || 'claude';

function cmdRun(args) {
  const cfg = loadConfig();
  const rest = [...args];
  const m = ['free', 'structured', 'bare'].includes(rest[0]) ? rest.shift() : cfg.defaultMode || 'structured';
  if (rest[0] === '--') rest.shift();
  const { claudeArgs, env } = launchSpec(m, rest, process.cwd(), cfg);
  const child = spawn(claudeBin(), claudeArgs, { stdio: 'inherit', env });
  // Ctrl+C belongs to Claude Code (it interrupts a turn); the launcher just waits.
  for (const sig of ['SIGINT', 'SIGQUIT']) process.on(sig, () => {});
  child.on('error', (e) => {
    console.error(`Không chạy được ${claudeBin()}: ${e.message}`);
    process.exit(127);
  });
  return new Promise(() => child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0))));
}

function cmdMode(args) {
  const file = path.join(GON_HOME, 'config.json');
  const user = readJson(file) || {};
  if (args[0] === 'free' || args[0] === 'structured') {
    user.defaultMode = args[0];
    fs.mkdirSync(GON_HOME, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(user, null, 2) + '\n');
  }
  const m = loadConfig().defaultMode;
  console.log(`Mode mặc định của \`gon run\`: ${m}
  gon run                 → ${m}
  gon run free [args]     → system prompt ~240 từ, tool gọn, meter; không plan-gate/nhắc/chặn
  gon run structured      → Claude Code đầy đủ + profile structured (plan-gate, nhắc ${k(loadConfig().context.softTokens)}/${k(loadConfig().context.hardTokens)}, chặn file lớn)
  claude (gõ thẳng)       → structured
Đổi mặc định: gon mode free | gon mode structured`);
}

// ───────────────────────────── bench ─────────────────────────────
function parseOpts(args, flags = []) {
  const o = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) o._.push(a);
    else if (flags.includes(a.slice(2))) o[a.slice(2)] = true;
    else o[a.slice(2)] = args[++i];
  }
  return o;
}

const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });

async function cmdBench(args) {
  const o = parseOpts(args, ['keep', 'yolo']);
  if (o.yolo && process.getuid?.() === 0) {
    console.error('--yolo không chạy được khi là root: Claude Code từ chối bypassPermissions dưới root. Chạy bench bằng user thường (trong container/VM), hoặc dùng --allow.');
    process.exit(1);
  }
  const taskArg = o._.join(' ');
  if (!taskArg) {
    console.log(`gon bench <task.md | "mô tả việc"> [tuỳ chọn]
  --modes structured,free   các mode so sánh (mặc định cả hai; thêm bare = free chỉ với Bash,Agent)
  --runs 3                  số lần mỗi mode (xen kẽ thứ tự; mặc định 1)
  --model opus --effort xhigh   giống nhau cho mọi mode
  --allow "Bash(cargo *),Bash(pnpm *)"   lệnh được chạy không cần hỏi (-p không hỏi được)
  --yolo                    bypassPermissions: chỉ dùng trong container/VM
  --setup "pnpm install"    chạy trong mỗi worktree trước khi agent bắt đầu (không tính giờ)
  --verify "scripts/verify" lệnh chấm đúng/sai sau khi agent xong (mặc định scripts/verify nếu có)
  --budget 5                --max-budget-usd mỗi lần chạy
  --timeout 60              phút tối đa mỗi lần chạy
  --keep                    giữ lại các worktree để xem diff`);
    return;
  }
  const task = exists(taskArg) ? read(taskArg) : taskArg;
  const top = git(process.cwd(), 'rev-parse', '--show-toplevel');
  if (top.status !== 0) throw new Error('gon bench cần chạy trong một git repo');
  const root = top.stdout.trim();
  const base = git(root, 'rev-parse', 'HEAD').stdout.trim();
  if (git(root, 'status', '--porcelain').stdout.trim())
    console.error('! Có thay đổi chưa commit: worktree chỉ lấy HEAD, các thay đổi đó không có trong bench.');
  const cfg = loadConfig();
  const modes = (o.modes || 'structured,free').split(',').map((s) => s.trim()).filter(Boolean);
  const runs = Math.max(1, Number(o.runs) || 1);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.join(os.tmpdir(), `gon-bench-${stamp}`);
  fs.mkdirSync(outDir, { recursive: true });
  const verifyCmd = o.verify || (exists(path.join(root, 'scripts', 'verify')) ? 'scripts/verify' : null);
  const results = [];

  for (let i = 1; i <= runs; i++) {
    const order = i % 2 ? modes : [...modes].reverse(); // alternate who goes first
    for (const m of order) {
      const wt = path.join(outDir, `${m}-${i}`);
      const add = git(root, 'worktree', 'add', '--detach', wt, base);
      if (add.status !== 0) throw new Error(`git worktree add lỗi: ${add.stderr}`);
      if (o.setup) spawnSync('bash', ['-lc', o.setup], { cwd: wt, stdio: 'ignore' });
      const extra = ['-p', task, '--output-format', 'json', '--permission-mode', o.yolo ? 'bypassPermissions' : o['permission-mode'] || 'acceptEdits'];
      if (o.model) extra.push('--model', o.model);
      if (o.effort) extra.push('--effort', o.effort);
      if (o.budget) extra.push('--max-budget-usd', String(o.budget));
      if (o.allow) extra.push('--allowedTools', o.allow);
      const { claudeArgs, env } = launchSpec(m, extra, wt, cfg);
      env.GON_BENCH = '1';
      process.stderr.write(`▶ ${m} #${i} …`);
      const t0 = Date.now();
      const r = spawnSync(claudeBin(), claudeArgs, {
        // stdin closed: `claude -p` otherwise waits 3 s for piped input on every run.
        cwd: wt, env, encoding: 'utf8', maxBuffer: 64 << 20, timeout: (Number(o.timeout) || 60) * 60_000, stdio: ['ignore', 'pipe', 'pipe'],
      });
      const wall = Date.now() - t0;
      fs.writeFileSync(path.join(outDir, `${m}-${i}.stderr.log`), r.stderr || '');
      const res = lastJson(r.stdout);
      const tr = res?.session_id ? await sessionStats(res.session_id) : null;
      const verify = verifyCmd ? runVerify(wt, verifyCmd) : null;
      const diff = diffStats(wt, base);
      const row = {
        mode: m, run: i, exit: r.status, timedOut: r.error?.code === 'ETIMEDOUT', isError: res?.is_error ?? !res,
        costUsd: res?.total_cost_usd ?? null, ms: res?.duration_ms ?? wall, turns: res?.num_turns ?? null,
        costByModel: Object.fromEntries(Object.entries(res?.modelUsage || {}).map(([m, u]) => [modelFamily(m), u.costUSD ?? 0])),
        session: res?.session_id ?? null, peak: tr?.peak ?? null, prefix: tr?.firstCtx ?? null, sub: tr?.sub ?? {},
        verify, diff,
      };
      results.push(row);
      process.stderr.write(` ${verify ? (verify.pass ? 'verify ✓' : 'verify ✗') : ''} ${usd(row.costUsd)} ${(row.ms / 60000).toFixed(1)}m\n`);
      if (!o.keep) git(root, 'worktree', 'remove', '--force', wt);
    }
  }
  if (!o.keep) git(root, 'worktree', 'prune');

  const benchDir = path.join(GON_HOME, 'bench');
  fs.mkdirSync(benchDir, { recursive: true });
  const record = path.join(benchDir, `${stamp}.jsonl`);
  const head = { task: task.slice(0, 200), base, model: o.model || null, effort: o.effort || null, verifyCmd };
  fs.writeFileSync(record, results.map((r) => JSON.stringify({ ...head, ...r })).join('\n') + '\n');

  const cols = [
    ['mode', (r) => r.mode], ['#', (r) => r.run], ['verify', (r) => (r.verify ? (r.verify.pass ? '✓' : '✗') : '-')],
    ['$', (r) => usd(r.costUsd)], ['phút', (r) => (r.ms / 60000).toFixed(1)],
    ['turns', (r) => r.turns ?? '?'], ['ctx đỉnh', (r) => (r.peak ? k(r.peak) : '?')], ['prefix', (r) => (r.prefix ? k(r.prefix) : '?')],
    ['+/-', (r) => `+${r.diff.added}/-${r.diff.removed}`], ['file', (r) => r.diff.files],
    ['subagent', (r) => fmtModels(r.sub, 'calls')],
    ['$ theo model', (r) => Object.entries(r.costByModel || {}).map(([m, c]) => `${m} ${usd(c)}`).join(' · ') || '-'],
  ];
  const widths = [11, 3, 7, 8, 6, 6, 9, 7, 13, 5, 22, 30];
  console.log('\n' + cols.map(([h], j) => String(h).padEnd(widths[j])).join(''));
  for (const r of results) console.log(cols.map(([, f], j) => String(f(r)).padEnd(widths[j])).join(''));

  console.log('\nTrung bình theo mode:');
  for (const m of modes) {
    const rs = results.filter((r) => r.mode === m);
    const mean = (f) => rs.reduce((n, r) => n + (f(r) || 0), 0) / rs.length;
    const passed = rs.filter((r) => r.verify?.pass).length;
    console.log(`  ${m.padEnd(11)} verify ${verifyCmd ? `${passed}/${rs.length}` : '-'} · ${usd(mean((r) => r.costUsd))} · ${(mean((r) => r.ms) / 60000).toFixed(1)} phút · ctx đỉnh ${k(mean((r) => r.peak))} · +${Math.round(mean((r) => r.diff.added))}/-${Math.round(mean((r) => r.diff.removed))} dòng`);
  }
  console.log(`\nKết quả: ${record}${o.keep ? `\nWorktree: ${outDir}` : ''}`);
  if (runs < 3) console.log('Ít lần chạy: chênh lệch nhỏ có thể chỉ là nhiễu. Nên ≥3 lần mỗi mode trên vài việc tiêu biểu.');
}

function lastJson(text = '') {
  for (const line of text.trim().split('\n').reverse()) {
    try {
      const v = JSON.parse(line);
      if (v && typeof v === 'object') return v;
    } catch {}
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function sessionStats(session) {
  const files = listFiles(path.join(CLAUDE_DIR, 'projects'), (f) => f.endsWith('.jsonl') && f.includes(session), 4);
  const mainFile = files.find((f) => path.basename(f) === `${session}.jsonl`);
  if (!mainFile) return null;
  const s = await summarizeTranscript(mainFile);
  const sub = addUsage({}, s.side);
  for (const f of files.filter((f) => f !== mainFile)) {
    const t = await summarizeTranscript(f);
    addUsage(sub, t.main);
    addUsage(sub, t.side);
  }
  return { peak: s.peak, firstCtx: s.firstCtx, sub };
}

function runVerify(wt, cmd) {
  const t0 = Date.now();
  const r = spawnSync('bash', ['-lc', cmd], { cwd: wt, encoding: 'utf8', timeout: 20 * 60_000, maxBuffer: 64 << 20 });
  return { pass: r.status === 0, seconds: Math.round((Date.now() - t0) / 1000), tail: (r.stdout + r.stderr).trim().split('\n').slice(-5).join('\n') };
}

function diffStats(wt, base) {
  git(wt, 'add', '-A', '-N');
  const out = git(wt, 'diff', '--numstat', base).stdout.trim();
  let added = 0;
  let removed = 0;
  let files = 0;
  for (const line of out ? out.split('\n') : []) {
    const [a, d] = line.split('\t');
    files++;
    added += Number(a) || 0;
    removed += Number(d) || 0;
  }
  return { added, removed, files };
}

// ───────────────────────────── config ─────────────────────────────
function cmdConfig() {
  console.log(`GON_HOME:   ${GON_HOME}\nCLAUDE_DIR: ${CLAUDE_DIR}\nSửa:       ${path.join(GON_HOME, 'config.json')}\n`);
  console.log(JSON.stringify(loadConfig(), null, 2));
}

// Dispatch last, so every const above is initialized before a command runs.
async function cmdSelftest(args) {
  const { selftest } = await import('../selftest/selftest.mjs');
  process.exitCode = await selftest({ verbose: args.includes('--verbose') });
}

const commands = { init: cmdInit, doctor: cmdDoctor, report: cmdReport, config: cmdConfig, run: cmdRun, mode: cmdMode, bench: cmdBench, selftest: cmdSelftest };
if (!commands[cmd]) {
  console.log(`gon: công cụ đi kèm gon-kit

  gon run [free|structured|bare] [args]     mở Claude Code theo mode (mặc định: gon mode)
  gon mode [free|structured]                xem / đổi mode mặc định của gon run
  gon bench <task> [--runs 3 ...]           A/B: chạy cùng một việc ở mỗi mode trên worktree riêng
  gon selftest [--verbose]                  chạy Claude Code thật với API giả: kiểm tra hook/meter/routing, không tốn quota
  gon init [--force]                        tạo AGENTS.md, scripts/verify, .agents/ cho repo hiện tại
  gon doctor                                kiểm tra cài đặt + ước lượng token luôn nạp mỗi phiên
  gon report [--days 14]                    phiên trước/sau khi cài, tách theo mode
  gon config                                in đường dẫn và cấu hình đang dùng`);
  process.exit(cmd ? 1 : 0);
}
await commands[cmd](args);
