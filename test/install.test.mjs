// End-to-end: install into a fake HOME that already has user config, reinstall, uninstall, compare.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sh(cmd, args, home, extraEnv = {}) {
  const env = { ...process.env, HOME: home, PATH: process.env.PATH, GON_LANG: 'en', ...extraEnv };
  delete env.GON_HOME;
  delete env.CLAUDE_CONFIG_DIR;
  const r = spawnSync(cmd, args, { encoding: 'utf8', env, cwd: KIT });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout;
}

test('install → reinstall → uninstall leaves user config as it was', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gon-fakehome-'));
  const claude = path.join(home, '.claude');
  fs.mkdirSync(claude);
  const userSettings = {
    model: 'opus',
    env: { FOO: '1' },
    statusLine: { type: 'command', command: '~/my-status.sh' },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }] },
    permissions: { allow: ['Bash(cargo test*)'] },
    enabledPlugins: { 'superpowers@superpowers-marketplace': true },
  };
  fs.writeFileSync(path.join(claude, 'settings.json'), JSON.stringify(userSettings, null, 2));
  fs.writeFileSync(path.join(claude, 'CLAUDE.md'), '# my rules\n- be brief\n');
  fs.mkdirSync(path.join(claude, 'skills', 'wrap'), { recursive: true });
  fs.writeFileSync(path.join(claude, 'skills', 'wrap', 'SKILL.md'), '---\nname: wrap\ndescription: mine\n---\n');

  const dry = sh('bash', ['install.sh', '--dry-run'], home);
  assert.match(dry, /dry-run/);
  assert.equal(fs.readFileSync(path.join(claude, 'CLAUDE.md'), 'utf8'), '# my rules\n- be brief\n', 'dry-run writes nothing');

  const out = sh('bash', ['install.sh'], home);
  assert.match(out, /your own statusLine/);
  assert.match(out, /Skill .*wrap already exists and is not from gon-kit/);
  const s = JSON.parse(fs.readFileSync(path.join(claude, 'settings.json'), 'utf8'));
  assert.equal(s.statusLine.command, '~/my-status.sh', 'user statusline kept');
  assert.equal(s.env.FOO, '1');
  assert.equal(s.env.CLAUDE_CODE_SUBAGENT_MODEL, 'sonnet');
  assert.deepEqual(s.hooks.PreToolUse, userSettings.hooks.PreToolUse, 'gon adds no PreToolUse hook: nothing is blocked or rewritten');
  assert.ok(s.hooks.SessionEnd && s.hooks.SubagentStop && s.hooks.UserPromptSubmit && s.hooks.SessionStart && s.hooks.PostToolUse);
  assert.match(s.hooks.PostToolUse[0].hooks[0].command, /^node ".*meter\.mjs"$/);
  assert.ok(s.permissions.ask.includes('Bash(docker volume rm *)'));
  assert.match(fs.readFileSync(path.join(claude, 'CLAUDE.md'), 'utf8'), /@~\/\.agents\/AGENTS\.md/);
  assert.ok(fs.existsSync(path.join(home, '.agents', 'AGENTS.md')));
  assert.ok(fs.existsSync(path.join(claude, 'agents', 'gon', 'implementer.md')));
  assert.ok(fs.existsSync(path.join(claude, 'skills', 'big-data', 'scripts', 'xlsx_inventory.py')));
  assert.equal(fs.readFileSync(path.join(claude, 'skills', 'wrap', 'SKILL.md'), 'utf8').includes('mine'), true, 'user skill kept');
  assert.ok(fs.existsSync(path.join(claude, 'rules', 'gon-rust.md')));
  assert.ok(fs.lstatSync(path.join(home, '.local', 'bin', 'gon')).isSymbolicLink());

  // Reinstall is idempotent.
  sh('bash', ['install.sh'], home);
  const s2 = JSON.parse(fs.readFileSync(path.join(claude, 'settings.json'), 'utf8'));
  assert.deepEqual(s2, s);
  assert.equal(fs.readFileSync(path.join(claude, 'CLAUDE.md'), 'utf8').match(/@~\/\.agents/g).length, 1);

  // gon doctor runs against the installed copy.
  const doc = sh(path.join(home, '.local', 'bin', 'gon'), ['doctor'], home);
  assert.match(doc, /5\/5 gon hooks/);
  assert.match(doc, /TOTAL/);

  sh('bash', ['uninstall.sh'], home);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(claude, 'settings.json'), 'utf8')), userSettings);
  assert.equal(fs.readFileSync(path.join(claude, 'CLAUDE.md'), 'utf8'), '# my rules\n- be brief\n');
  assert.ok(!fs.existsSync(path.join(claude, 'agents', 'gon')));
  assert.ok(!fs.existsSync(path.join(claude, 'skills', 'big-data')));
  assert.ok(fs.existsSync(path.join(claude, 'skills', 'wrap', 'SKILL.md')), 'user skill survives uninstall');
  assert.ok(!fs.existsSync(path.join(home, '.agents', 'AGENTS.md')));
  assert.ok(!fs.existsSync(path.join(home, '.local', 'bin', 'gon')));
});

test('fresh machine: install creates CLAUDE.md and uninstall --purge removes everything', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gon-fresh-'));
  sh('bash', ['install.sh'], home);
  const claude = path.join(home, '.claude');
  assert.equal(fs.readFileSync(path.join(claude, 'CLAUDE.md'), 'utf8'), '@~/.agents/AGENTS.md\n');
  const s = JSON.parse(fs.readFileSync(path.join(claude, 'settings.json'), 'utf8'));
  assert.match(s.statusLine.command, /statusline\.mjs/);
  sh('bash', ['uninstall.sh', '--purge'], home);
  assert.ok(!fs.existsSync(path.join(claude, 'CLAUDE.md')));
  assert.ok(!fs.existsSync(path.join(home, '.agents')));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(claude, 'settings.json'), 'utf8')), {});
});

test('upgrade from 0.2: old hooks, /run-plan and retired config keys are cleaned up', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gon-upgrade-'));
  const claude = path.join(home, '.claude');
  const gonHome = path.join(home, '.agents', 'gon');
  const oldHook = (file, gate) => ({ type: 'command', command: `${gate}node "${path.join(gonHome, 'hooks', file)}"`, timeout: 5 });
  fs.mkdirSync(path.join(gonHome, 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(gonHome, 'hooks', 'plan-gate.mjs'), '');
  fs.mkdirSync(path.join(claude, 'skills', 'run-plan'), { recursive: true });
  fs.writeFileSync(path.join(claude, 'skills', 'run-plan', 'SKILL.md'), '---\nname: run-plan\n---\n');
  fs.writeFileSync(path.join(claude, 'skills', 'run-plan', '.gon-kit'), '0.2.2');
  fs.writeFileSync(path.join(claude, 'settings.json'), JSON.stringify({
    hooks: {
      PreToolUse: [
        { matcher: 'ExitPlanMode', hooks: [oldHook('plan-gate.mjs', 'test "$GON_MODE" = free || ')] },
        { matcher: 'Read|Bash', hooks: [oldHook('guard-bigfile.mjs', '')] },
      ],
      PostToolUse: [{ hooks: [oldHook('meter.mjs', 'test "$GON_MODE" = free && ')] }],
    },
  }));
  fs.writeFileSync(path.join(gonHome, 'config.json'), JSON.stringify({ defaultMode: 'structured', context: { softTokens: 250000, hardTokens: 350000 }, planGate: { enabled: true }, meter: { everyTokens: 5000 } }));
  fs.writeFileSync(path.join(gonHome, 'install-state.json'), JSON.stringify({ version: '0.2.2', installedAt: '2026-12-01T00:00:00Z', claudeDir: claude, dirs: [path.join(claude, 'skills', 'run-plan')] }));

  const out = sh('bash', ['install.sh'], home);
  assert.match(out, /Removed old skill/);
  const s = JSON.parse(fs.readFileSync(path.join(claude, 'settings.json'), 'utf8'));
  assert.equal(s.hooks.PreToolUse, undefined, 'plan-gate and big-file guard are gone');
  assert.equal(s.hooks.PostToolUse.length, 1);
  assert.ok(!fs.existsSync(path.join(claude, 'skills', 'run-plan')));
  assert.ok(!fs.existsSync(path.join(gonHome, 'hooks', 'plan-gate.mjs')));
  const cfg = JSON.parse(fs.readFileSync(path.join(gonHome, 'config.json'), 'utf8'));
  assert.deepEqual(cfg, { defaultMode: 'native', context: { softTokens: 250000 }, meter: { everyTokens: 5000 } }, 'retired keys and old defaults dropped, user tuning kept');
  assert.equal(JSON.parse(fs.readFileSync(path.join(gonHome, 'install-state.json'), 'utf8')).installedAt, '2026-12-01T00:00:00Z', 'report keeps the first install date');
});

test('a broken config.json stops the installer before anything is removed', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gon-badcfg-'));
  const gonHome = path.join(home, '.agents', 'gon');
  fs.mkdirSync(path.join(gonHome, 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(gonHome, 'hooks', 'plan-gate.mjs'), '// old');
  fs.writeFileSync(path.join(gonHome, 'config.json'), '{ not json');
  const env = { ...process.env, HOME: home, GON_LANG: 'en' };
  delete env.GON_HOME;
  delete env.CLAUDE_CONFIG_DIR;
  const r = spawnSync('bash', ['install.sh'], { cwd: KIT, env, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /config\.json is not valid JSON/);
  assert.ok(fs.existsSync(path.join(gonHome, 'hooks', 'plan-gate.mjs')), 'old hooks left in place');
});

test('upgrade keeps your own limits, but never a limit at or above the max', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gon-limits-'));
  const gonHome = path.join(home, '.agents', 'gon');
  fs.mkdirSync(gonHome, { recursive: true });
  fs.writeFileSync(path.join(gonHome, 'config.json'), JSON.stringify({ context: { softTokens: 100000, hardTokens: 200000 } }));
  sh('bash', ['install.sh'], home);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(gonHome, 'config.json'), 'utf8')), {}, '0.1 soft default would land above a custom 200k max: both reset');
});
