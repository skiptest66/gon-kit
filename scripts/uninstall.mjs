// gon-kit uninstaller. Removes only what install-state.json says we added.
// Usage: node scripts/uninstall.mjs [--purge]   (--purge also deletes metrics, backups, config)
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const GON_HOME = process.env.GON_HOME || path.join(HOME, '.agents', 'gon');
const PURGE = process.argv.includes('--purge');
const IMPORT_LINE = '@~/.agents/AGENTS.md';
const read = (p) => fs.readFileSync(p, 'utf8');
const exists = (p) => fs.existsSync(p);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const done = [];

let state;
try {
  state = JSON.parse(read(path.join(GON_HOME, 'install-state.json')));
} catch {
  console.error(`Không thấy ${path.join(GON_HOME, 'install-state.json')}: không biết đã cài gì, dừng lại.`);
  process.exit(1);
}
const CLAUDE_DIR = state.claudeDir;

// settings.json
const settingsPath = path.join(CLAUDE_DIR, 'settings.json');
if (exists(settingsPath)) {
  const s = JSON.parse(read(settingsPath));
  const ours = (h) => typeof h?.command === 'string' && h.command.includes(GON_HOME);
  for (const [event, groups] of Object.entries(s.hooks || {})) {
    if (!Array.isArray(groups)) continue;
    s.hooks[event] = groups.map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !ours(h)) })).filter((g) => g.hooks.length);
    if (!s.hooks[event].length) delete s.hooks[event];
  }
  if (s.hooks && !Object.keys(s.hooks).length) delete s.hooks;
  for (const [k, v] of Object.entries(state.envAdded || {})) if (s.env?.[k] === v) delete s.env[k];
  if (s.env && !Object.keys(s.env).length) delete s.env;
  if (ours(s.statusLine)) delete s.statusLine;
  if (Array.isArray(s.permissions?.ask)) {
    s.permissions.ask = s.permissions.ask.filter((r) => !(state.permissionsAdded || []).includes(r));
    if (!s.permissions.ask.length) delete s.permissions.ask;
    if (!Object.keys(s.permissions).length) delete s.permissions;
  }
  fs.writeFileSync(settingsPath, JSON.stringify(s, null, 2) + '\n');
  done.push(`Gỡ hook/env/statusline/permissions của gon khỏi ${settingsPath}`);
}

// CLAUDE.md import line
const claudeMd = path.join(CLAUDE_DIR, 'CLAUDE.md');
if (exists(claudeMd)) {
  const text = read(claudeMd);
  const suffix = `\n${IMPORT_LINE}\n`;
  const rest = text.endsWith(suffix)
    ? text.slice(0, -suffix.length)
    : text.split('\n').filter((l) => l.trim() !== IMPORT_LINE).join('\n');
  if (state.claudeMd === 'created' && !rest.trim()) fs.rmSync(claudeMd);
  else fs.writeFileSync(claudeMd, rest);
  done.push(`Gỡ ${IMPORT_LINE} khỏi ${claudeMd}`);
}

// ~/.agents/AGENTS.md: delete only if we created it and nobody edited it.
const agentsMd = path.join(HOME, '.agents', 'AGENTS.md');
if (state.agentsMd === 'created' && exists(agentsMd)) {
  if (sha(read(agentsMd)) === state.agentsMdHash) {
    fs.rmSync(agentsMd);
    done.push(`Xoá ${agentsMd}`);
  } else done.push(`Giữ ${agentsMd} (bạn đã sửa)`);
}
fs.rmSync(path.join(HOME, '.agents', 'AGENTS.gon-new.md'), { force: true });

for (const f of state.files || []) fs.rmSync(f, { force: true });
for (const d of state.dirs || []) if (exists(path.join(d, '.gon-kit'))) fs.rmSync(d, { recursive: true, force: true });
const agentDir = path.join(CLAUDE_DIR, 'agents', 'gon');
if (exists(agentDir) && !fs.readdirSync(agentDir).length) fs.rmdirSync(agentDir);
done.push('Xoá agents, skills, rules của gon');

if (state.binLink) {
  const st = fs.lstatSync(state.binLink, { throwIfNoEntry: false });
  if (st?.isSymbolicLink() && fs.readlinkSync(state.binLink).startsWith(GON_HOME)) fs.unlinkSync(state.binLink);
}

if (PURGE) {
  fs.rmSync(GON_HOME, { recursive: true, force: true });
  done.push(`Xoá ${GON_HOME} (metrics, backup, config)`);
} else {
  for (const p of ['hooks', 'bin', 'templates', 'profiles', 'selftest', 'hooks.json', 'lib.mjs', 'statusline.mjs', 'state', 'install-state.json', 'config.default.json', 'VERSION'])
    fs.rmSync(path.join(GON_HOME, p), { recursive: true, force: true });
  done.push(`Giữ lại ${GON_HOME}: metrics.jsonl, bench/, config.json, backups/ (xoá hẳn: --purge)`);
}
const agentsDir = path.join(HOME, '.agents');
if (exists(agentsDir) && !fs.readdirSync(agentsDir).length) fs.rmdirSync(agentsDir);

for (const d of done) console.log('  ✓ ' + d);
console.log('\nĐã gỡ gon-kit. Khởi động lại Claude Code.');
