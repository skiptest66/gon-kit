// Real Claude Code against a local fake API (no account, no cost). Skipped when `claude` is not installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hasClaude = !!spawnSync('sh', ['-c', 'command -v claude'], { encoding: 'utf8' }).stdout.trim();

test('gon selftest passes on the installed Claude Code', { skip: !hasClaude && 'claude not in PATH', timeout: 180_000 }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gon-selftest-home-'));
  const env = { ...process.env, HOME: home, GON_LANG: 'en' };
  delete env.GON_HOME;
  delete env.CLAUDE_CONFIG_DIR;
  delete env.CLAUDECODE;
  assert.equal(spawnSync('bash', ['install.sh'], { cwd: KIT, env, encoding: 'utf8' }).status, 0);
  const r = spawnSync(path.join(home, '.local', 'bin', 'gon'), ['selftest'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /✗/);
});
