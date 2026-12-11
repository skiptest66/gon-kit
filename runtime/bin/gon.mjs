#!/usr/bin/env node
// gon: init a repo, check the setup, report usage before/after installing gon-kit.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  GON_HOME, CLAUDE_DIR, loadConfig, readMetrics, summarizeTranscript, addUsage, projectRoot,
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
  const ours = JSON.stringify(settings.hooks || {}).split(JSON.stringify(path.join(GON_HOME, 'hooks')).slice(1, -1)).length - 1;
  say(ours >= 7, `${ours}/7 hook của gon trong settings.json`);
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
  const windows = installed
    ? [{ label: 'Trước khi cài', from: installed - span, to: installed }, { label: 'Sau khi cài', from: installed, to: Infinity }]
    : [{ label: `${days} ngày qua`, from: now - span, to: now }];

  const files = listFiles(path.join(CLAUDE_DIR, 'projects'), (f) => f.endsWith('.jsonl'), 4).map((f) => ({
    f,
    mtime: fs.statSync(f).mtimeMs,
    sub: path.basename(f).startsWith('agent-') || path.basename(path.dirname(f)) === 'subagents',
  }));
  const metrics = readMetrics();
  const results = [];
  for (const w of windows) {
    const inWin = files.filter((x) => x.mtime >= w.from && x.mtime < w.to);
    process.stderr.write(`${w.label}: đọc ${inWin.length} transcript…\n`);
    const r = { label: w.label, sessions: 0, peaks: [], prompts: [], main: {}, sub: {} };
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
      r.prompts.push(s.prompts);
      addUsage(r.main, s.main);
    }
    const ms = metrics.filter((m) => Date.parse(m.ts) >= w.from && Date.parse(m.ts) < w.to);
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
    ['Prompt/phiên: trung vị', (r) => pct(r.prompts, 50)],
    ['Main: lượt gọi theo model', (r) => fmtModels(r.main, 'calls')],
    ['Main: output token', (r) => fmtModels(r.main, 'output')],
    ['Subagent: lượt gọi theo model', (r) => fmtModels(r.sub, 'calls')],
    ['Subagent: % lượt gọi trên opus', (r) => share(r.sub, 'opus')],
    ['Subagent: output token', (r) => fmtModels(r.sub, 'output')],
  ];
  if (cfg.prices) rows.push(['Ước tính USD (giá trong config)', (r) => '$' + (cost(r.main, cfg.prices) + cost(r.sub, cfg.prices)).toFixed(2)]);
  const w0 = 32;
  const colW = 30;
  console.log('\n' + ''.padEnd(w0) + results.map((r) => r.label.padEnd(colW)).join(''));
  for (const [label, f] of rows) console.log(label.padEnd(w0) + results.map((r) => String(f(r)).padEnd(colW)).join(''));

  const after = results[results.length - 1];
  if (installed && after.hooks.dispatch + after.hooks.nudgeSoft + after.hooks.guard + after.hooks.planGate > 0) {
    const h = after.hooks;
    console.log(`\nHook (sau khi cài):
  Subagent được gọi: ${h.dispatch}, hook sửa model/effort: ${h.changed}; model cuối: ${Object.entries(h.finalModels).map(([m, n]) => `${m} ${n}`).join(', ')}
  Nhắc context: soft ${h.nudgeSoft}, hard ${h.nudgeHard} · plan-gate: ${h.planGate} · chặn đọc file lớn: ${h.guard}`);
  }
  console.log('\nGhi chú: "Trước" lấy theo thời điểm sửa transcript; số phiên ít thì đừng vội kết luận.');
}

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

// ───────────────────────────── config ─────────────────────────────
function cmdConfig() {
  console.log(`GON_HOME:   ${GON_HOME}\nCLAUDE_DIR: ${CLAUDE_DIR}\nSửa:       ${path.join(GON_HOME, 'config.json')}\n`);
  console.log(JSON.stringify(loadConfig(), null, 2));
}

// Dispatch last, so every const above is initialized before a command runs.
const commands = { init: cmdInit, doctor: cmdDoctor, report: cmdReport, config: cmdConfig };
if (!commands[cmd]) {
  console.log(`gon: công cụ đi kèm gon-kit

  gon init [--force]          tạo AGENTS.md, scripts/verify, .agents/ cho repo hiện tại
  gon doctor                  kiểm tra cài đặt + ước lượng token luôn nạp mỗi phiên
  gon report [--days 14]      so sánh phiên trước/sau khi cài (đọc transcript + metrics)
  gon config                  in đường dẫn và cấu hình đang dùng`);
  process.exit(cmd ? 1 : 0);
}
await commands[cmd](args);
