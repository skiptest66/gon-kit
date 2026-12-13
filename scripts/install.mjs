// gon-kit installer. Idempotent: running it again updates our files and leaves yours alone.
// Usage: node scripts/install.mjs [--dry-run] [--force] [--statusline]
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hookGroups, t } from '../runtime/lib.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = os.homedir();
const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');
const AGENTS_DIR = path.join(HOME, '.agents');
const GON_HOME = process.env.GON_HOME || path.join(AGENTS_DIR, 'gon');
const args = new Set(process.argv.slice(2));
const DRY = args.has('--dry-run');
const FORCE = args.has('--force');
const MARK = '.gon-kit'; // marker file inside directories we own
const VERSION = fs.readFileSync(path.join(KIT, 'VERSION'), 'utf8').trim();
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const BACKUP = path.join(GON_HOME, 'backups', stamp);
const IMPORT_LINE = '@~/.agents/AGENTS.md';

const log = [];
const warn = [];
const did = (msg) => log.push((DRY ? '[dry-run] ' : '') + msg);
const exists = (p) => fs.existsSync(p);
const read = (p) => fs.readFileSync(p, 'utf8');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function write(p, content, mode) {
  if (DRY) return;
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content, mode ? { mode } : undefined);
}
function backup(p) {
  if (DRY || !exists(p)) return;
  const dst = path.join(BACKUP, path.relative(HOME, p));
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(p, dst);
}
function copyDir(src, dst) {
  if (DRY) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

const prev = (() => {
  try {
    return JSON.parse(read(path.join(GON_HOME, 'install-state.json')));
  } catch {
    return null;
  }
})();
const state = {
  version: VERSION,
  installedAt: prev?.installedAt || new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  gonHome: GON_HOME,
  claudeDir: CLAUDE_DIR,
  files: [],
  dirs: [],
  claudeMd: prev?.claudeMd || null,
  agentsMd: prev?.agentsMd || null,
  agentsMdHash: prev?.agentsMdHash || null,
  envAdded: prev?.envAdded || {},
  statusLine: prev?.statusLine || false,
  permissionsAdded: prev?.permissionsAdded || [],
  binLink: prev?.binLink || null,
  backups: [...(prev?.backups || []), BACKUP],
};

// 0. Node version (hooks run on node).
if (Number(process.versions.node.split('.')[0]) < 18) {
  console.error(t('gon-kit needs Node.js >= 18 (hooks run on node).'));
  process.exit(1);
}

// 1. Settings must be valid JSON before we touch anything.
const settingsPath = path.join(CLAUDE_DIR, 'settings.json');
let settings = {};
if (exists(settingsPath)) {
  try {
    settings = JSON.parse(read(settingsPath));
  } catch (e) {
    console.error(t('{file} is not valid JSON ({error}). Fix that file and run again.', { file: settingsPath, error: e.message }));
    process.exit(1);
  }
}

// Same for our own config: parse it before anything is deleted, so a bad file can't leave settings.json
// pointing at hooks that are gone.
const userCfgPath = path.join(GON_HOME, 'config.json');
let userCfg = null;
if (exists(userCfgPath)) {
  try {
    userCfg = JSON.parse(read(userCfgPath));
  } catch (e) {
    console.error(t('{file} is not valid JSON ({error}). Fix or delete that file and run again.', { file: userCfgPath, error: e.message }));
    process.exit(1);
  }
}

// 2. Runtime → ~/.agents/gon (hooks, statusline, CLI, templates). Keep the user's config.json, metrics, state.
// Code directories are replaced whole, so hooks a newer version dropped don't linger.
if (!DRY) for (const d of ['hooks', 'profiles', 'selftest', 'bin', 'templates', 'locales']) fs.rmSync(path.join(GON_HOME, d), { recursive: true, force: true });
copyDir(path.join(KIT, 'runtime'), GON_HOME);
if (!DRY) fs.copyFileSync(path.join(KIT, 'VERSION'), path.join(GON_HOME, 'VERSION'));
if (!userCfg) {
  write(userCfgPath, read(path.join(KIT, 'runtime', 'config.default.json')));
  did(t('Created {file} (default mode, meter and the free tool set live here)', { file: userCfgPath }));
} else {
  const changes = [];
  // → v0.3: subagent routing caps, plan-gate and the big-file guard are gone.
  const dropped = ['routing', 'bigFile', 'planGate', 'prices'].filter((key) => key in userCfg);
  for (const key of dropped) delete userCfg[key];
  if (dropped.length) changes.push(t('removed unused keys: {keys}', { keys: dropped.join(', ') }));
  // Session limits: an old default (0.1: 100k/150k, 0.2: 300k/350k) gives way to the new one; your own value stays.
  const ctx = userCfg.context || {};
  const oldDefault = { softTokens: [100000, 300000], hardTokens: [150000, 350000] };
  for (const [key, olds] of Object.entries(oldDefault)) {
    if (olds.includes(ctx[key])) {
      changes.push(t('context.{key} {value}k (old default) → new default', { key, value: ctx[key] / 1000 }));
      delete ctx[key];
    }
  }
  // A kept value must still leave the limit below the max; otherwise both fall back to the defaults.
  const defaults = JSON.parse(read(path.join(KIT, 'runtime', 'config.default.json'))).context;
  if ((ctx.softTokens ?? defaults.softTokens) >= (ctx.hardTokens ?? defaults.hardTokens)) {
    changes.push(t('context: limit ≥ max after the upgrade → using the defaults {soft}k/{hard}k', { soft: defaults.softTokens / 1000, hard: defaults.hardTokens / 1000 }));
    delete ctx.softTokens;
    delete ctx.hardTokens;
  }
  if (userCfg.context && !Object.keys(ctx).length) delete userCfg.context;
  if (userCfg.defaultMode === 'structured') {
    userCfg.defaultMode = 'native';
    changes.push('defaultMode structured → native');
  }
  // v0.2.0/0.2.1 → v0.2.2: same tool pool for subagents in both modes. Only if the user kept the old default.
  if (userCfg.free?.tools === 'Bash,Read,Edit,Write,Agent,Skill,ExitPlanMode') {
    userCfg.free.tools += ',WebFetch,WebSearch';
    changes.push('free.tools + WebFetch,WebSearch');
  }
  if (changes.length) {
    backup(userCfgPath);
    write(userCfgPath, JSON.stringify(userCfg, null, 2) + '\n');
    did(t('Updated config.json: {changes}', { changes: changes.join('; ') }));
  }
}
did(`Runtime → ${GON_HOME}`);

// 3. Standing preferences → ~/.agents/AGENTS.md, imported from ~/.claude/CLAUDE.md.
const agentsMd = path.join(AGENTS_DIR, 'AGENTS.md');
const kitAgentsMd = read(path.join(KIT, 'global', 'AGENTS.md'));
const newCopy = agentsMd.replace(/\.md$/, '.gon-new.md');
if (!exists(agentsMd)) {
  write(agentsMd, kitAgentsMd);
  state.agentsMd = 'created';
  state.agentsMdHash = sha(kitAgentsMd);
  did(t('Created {file}', { file: agentsMd }));
} else if (read(agentsMd) !== kitAgentsMd) {
  const untouched = state.agentsMdHash && sha(read(agentsMd)) === state.agentsMdHash;
  if (untouched || FORCE) {
    backup(agentsMd);
    write(agentsMd, kitAgentsMd);
    state.agentsMdHash = sha(kitAgentsMd);
    did(FORCE && !untouched ? t('Updated {file} (--force, backed up)', { file: agentsMd }) : t('Updated {file}', { file: agentsMd }));
  } else {
    write(newCopy, kitAgentsMd);
    warn.push(t('{file} is your own (or you edited it): left as is. The kit version, for comparison: {copy}', { file: agentsMd, copy: newCopy }));
  }
}
const claudeMd = path.join(CLAUDE_DIR, 'CLAUDE.md');
if (!exists(claudeMd)) {
  write(claudeMd, `${IMPORT_LINE}\n`);
  state.claudeMd = 'created';
  did(t('Created {file} → imports {line}', { file: claudeMd, line: IMPORT_LINE }));
} else if (!read(claudeMd).split('\n').some((l) => l.trim() === IMPORT_LINE)) {
  backup(claudeMd);
  if (!DRY) fs.appendFileSync(claudeMd, `\n${IMPORT_LINE}\n`);
  state.claudeMd = 'appended';
  did(t('Added the line {line} to the end of {file} (backed up)', { line: IMPORT_LINE, file: claudeMd }));
}

// 4. Agents, skills, rules. Never overwrite something that isn't ours.
const agentDir = path.join(CLAUDE_DIR, 'agents', 'gon');
for (const f of fs.readdirSync(path.join(KIT, 'claude', 'agents'))) {
  const name = f.replace(/\.md$/, '');
  const clash = findAgentNamed(name, agentDir);
  if (clash && !FORCE) {
    warn.push(t('An agent named "{name}" already exists at {file}: skipping the kit agent (use --force to install it anyway)', { name, file: clash }));
    continue;
  }
  write(path.join(agentDir, f), read(path.join(KIT, 'claude', 'agents', f)));
  state.files.push(path.join(agentDir, f));
}
did(`Agents → ${agentDir}`);

const kitSkills = fs.readdirSync(path.join(KIT, 'claude', 'skills'));
// Skills an older version installed and this one no longer ships (e.g. /run-plan before 0.3).
for (const d of prev?.dirs || []) {
  if (path.dirname(d) === path.join(CLAUDE_DIR, 'skills') && !kitSkills.includes(path.basename(d)) && exists(path.join(d, MARK))) {
    if (!DRY) fs.rmSync(d, { recursive: true });
    did(t('Removed old skill {dir}', { dir: d }));
  }
}
for (const s of kitSkills) {
  const dst = path.join(CLAUDE_DIR, 'skills', s);
  if (exists(dst) && !exists(path.join(dst, MARK)) && !FORCE) {
    warn.push(t('Skill {dir} already exists and is not from gon-kit: skipped', { dir: dst }));
    continue;
  }
  if (!DRY && exists(dst)) fs.rmSync(dst, { recursive: true });
  copyDir(path.join(KIT, 'claude', 'skills', s), dst);
  write(path.join(dst, MARK), VERSION);
  const scripts = path.join(dst, 'scripts');
  if (!DRY && exists(scripts)) {
    for (const f of fs.readdirSync(scripts)) fs.chmodSync(path.join(scripts, f), 0o755);
  }
  state.dirs.push(dst);
}
did(`Skills → ${path.join(CLAUDE_DIR, 'skills')} (/slice, /wrap, big-data)`);

for (const f of fs.readdirSync(path.join(KIT, 'claude', 'rules'))) {
  const dst = path.join(CLAUDE_DIR, 'rules', f);
  write(dst, read(path.join(KIT, 'claude', 'rules', f)));
  state.files.push(dst);
}
did(t('Per-extension rules → {dir} (loaded only when touching .rs/.ts/.tsx/.sql files)', { dir: path.join(CLAUDE_DIR, 'rules') }));

// 5. settings.json: hooks, env, statusline, ask-before-destroying permissions.
backup(settingsPath);
const node = (file) => `node "${path.join(GON_HOME, file)}"`; // statusline
const ourHook = (h) => typeof h?.command === 'string' && h.command.includes(path.join(GON_HOME, 'hooks'));
settings.hooks ??= {};
for (const [event, groups] of Object.entries(settings.hooks)) {
  if (!Array.isArray(groups)) continue;
  settings.hooks[event] = groups
    .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !ourHook(h)) }))
    .filter((g) => g.hooks.length);
  if (!settings.hooks[event].length) delete settings.hooks[event];
}
// Hook list lives in runtime/hooks.json (shared with `gon selftest`).
let hookCount = 0;
for (const [event, groups] of Object.entries(hookGroups(GON_HOME))) {
  (settings.hooks[event] ??= []).push(...groups);
  hookCount += groups.length;
}
did(t('Hooks ({n}) → settings.json: progress.md at session start, meter, data for gon report', { n: hookCount }));

settings.env ??= {};
for (const [key, val] of Object.entries({ CLAUDE_CODE_SUBAGENT_MODEL: 'sonnet', CLAUDE_CODE_SUBAGENT_EFFORT: 'high' })) {
  if (settings.env[key] === undefined) {
    settings.env[key] = val;
    state.envAdded[key] = val;
    did(`env ${key}=${val}`);
  }
}

const sl = settings.statusLine?.command || '';
if (!settings.statusLine || sl.includes(GON_HOME) || args.has('--statusline')) {
  settings.statusLine = { type: 'command', command: node('statusline.mjs'), padding: 0 };
  state.statusLine = true;
  did(t('Statusline: mode · model · effort │ ctx/window │ $ │ 5h │ branch'));
} else {
  warn.push(t('You already have your own statusLine: left as is (run again with --statusline to use the gon one). The meter still reads context from the transcript.'));
}

const askRules = [
  'Bash(docker compose down -v*)',
  'Bash(docker compose down --volumes*)',
  'Bash(docker volume rm *)',
  'Bash(docker volume prune*)',
  'Bash(docker system prune*)',
  'Bash(git push --force*)',
  'Bash(git push -f *)',
];
settings.permissions ??= {};
settings.permissions.ask ??= [];
for (const r of askRules) {
  if (!settings.permissions.ask.includes(r)) {
    settings.permissions.ask.push(r);
    state.permissionsAdded.push(r);
  }
}
did(t('permissions.ask: ask before deleting volumes / prune / force-push'));
write(settingsPath, JSON.stringify(settings, null, 2) + '\n');

// 6. `gon` CLI on PATH.
const binDir = path.join(HOME, '.local', 'bin');
const link = path.join(binDir, 'gon');
const target = path.join(GON_HOME, 'bin', 'gon.mjs');
if (!DRY) {
  fs.chmodSync(target, 0o755);
  fs.mkdirSync(binDir, { recursive: true });
  const stat = fs.lstatSync(link, { throwIfNoEntry: false });
  if (!stat || (stat.isSymbolicLink() && fs.readlinkSync(link) === target)) {
    if (stat) fs.unlinkSync(link);
    fs.symlinkSync(target, link);
    state.binLink = link;
  } else {
    warn.push(t('{file} already exists and is not from gon-kit: run the CLI with: node {target}', { file: link, target }));
  }
}
did(`CLI: ${link}`);
if (!(process.env.PATH || '').split(path.delimiter).includes(binDir)) warn.push(t('{dir} is not in PATH. Add: export PATH="$HOME/.local/bin:$PATH"', { dir: binDir }));

state.files = [...new Set(state.files)];
state.dirs = [...new Set(state.dirs)];
write(path.join(GON_HOME, 'install-state.json'), JSON.stringify(state, null, 2) + '\n');

console.log(`gon-kit ${VERSION}${DRY ? ' ' + t('(dry-run, nothing written)') : ''}\n`);
for (const l of log) console.log('  ✓ ' + l);
for (const w of warn) console.log('  ! ' + w);
if (!DRY) {
  console.log(`\nBackup: ${BACKUP}`);
  console.log(t('Next: restart Claude Code, run `gon doctor` and `gon selftest`, and `gon init` in the repo you want to use.'));
}

function findAgentNamed(name, ownDir) {
  const root = path.join(CLAUDE_DIR, 'agents');
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    if (!exists(dir) || dir === ownDir) continue;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.name.endsWith('.md') && new RegExp(`^name:\\s*["']?${name}["']?\\s*$`, 'm').test(read(p))) return p;
    }
  }
  return null;
}
