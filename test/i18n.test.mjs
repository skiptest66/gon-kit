// gon speaks the person's language (en / vi); the model always gets English. Catalogs must stay in sync with the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { lang, LANGS } from '../runtime/lib.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RT = path.join(KIT, 'runtime');

function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? sources(p) : /\.(mjs|sh)$/.test(e.name) ? [p] : [];
  });
}
const files = [...sources(RT), ...sources(path.join(KIT, 'scripts')), path.join(KIT, 'install.sh'), path.join(KIT, 'uninstall.sh')];
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

test('every t() message has a translation in each catalog, and no catalog entry is stale', () => {
  const ids = new Set();
  for (const f of files.filter((f) => f.endsWith('.mjs'))) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\bt\(\s*([^\s)])/g))
      assert.ok(`'\``.includes(m[1]), `${path.relative(KIT, f)}: t() takes a string literal, so catalogs can be checked`);
    for (const m of src.matchAll(/\bt\(\s*('(?:[^'\\]|\\.)*'|`(?:[^`\\$]|\\.)*`)/g)) ids.add(Function(`return ${m[1]}`)());
  }
  assert.ok(ids.size > 50, `found ${ids.size} messages`);
  for (const l of LANGS.filter((l) => l !== 'en')) {
    const cat = JSON.parse(fs.readFileSync(path.join(RT, 'locales', `${l}.json`), 'utf8'));
    const missing = [...ids].filter((id) => !(id in cat));
    const stale = Object.keys(cat).filter((id) => !ids.has(id));
    assert.deepEqual(missing, [], `${l}.json misses these`);
    assert.deepEqual(stale, [], `${l}.json has entries no code uses`);
    for (const id of ids) assert.equal(placeholders(cat[id]), placeholders(id), `${l}.json: placeholders differ for "${id}"`);
  }
});

test('no Vietnamese text outside the catalogs: person-facing text goes through t()', () => {
  const vi = /[ăâđêôơưĂÂĐÊÔƠƯàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/;
  for (const f of files) {
    const bad = fs.readFileSync(f, 'utf8').split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => vi.test(l));
    // install.sh runs before node is known to exist, so it carries its one message in both languages.
    if (f.endsWith('install.sh')) assert.ok(bad.length <= 1, `${path.relative(KIT, f)}: ${bad.map(([n]) => n)}`);
    else assert.deepEqual(bad, [], path.relative(KIT, f));
  }
});

test('language: GON_LANG, then config, then the POSIX locale, then English', () => {
  assert.equal(lang({}, undefined), 'en', 'nothing set');
  assert.equal(lang({ LANG: 'vi_VN.UTF-8' }, 'auto'), 'vi');
  assert.equal(lang({ LANG: 'de_DE.UTF-8' }, 'auto'), 'en', 'unsupported locale');
  assert.equal(lang({ LANG: 'vi_VN.UTF-8', LC_MESSAGES: 'en_US.UTF-8' }, 'auto'), 'en', 'LC_MESSAGES over LANG');
  assert.equal(lang({ LC_ALL: 'vi_VN.UTF-8', LC_MESSAGES: 'en_US.UTF-8' }, 'auto'), 'vi', 'LC_ALL over LC_MESSAGES');
  assert.equal(lang({ LANG: 'en_US.UTF-8', LANGUAGE: 'fr:vi:en' }, 'auto'), 'vi', 'first supported entry of LANGUAGE');
  assert.equal(lang({ LANG: 'C.UTF-8', LANGUAGE: 'vi' }, 'auto'), 'en', 'LANGUAGE ignored under the C locale');
  assert.equal(lang({ LANG: 'en_US.UTF-8' }, 'vi'), 'vi', 'config over locale');
  assert.equal(lang({ LANG: 'vi_VN.UTF-8', GON_LANG: 'en' }, 'vi'), 'en', 'GON_LANG over everything');
  assert.equal(lang({}, 'fr'), 'en', 'unknown setting');
});

test('gon lang sets the language in config.json; output and the meter notice follow it', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gon-i18n-'));
  const env = { ...process.env, GON_HOME: home, LANG: 'en_US.UTF-8' };
  delete env.GON_LANG;
  delete env.LC_ALL;
  delete env.LC_MESSAGES;
  delete env.LANGUAGE;
  const gon = (...a) => spawnSync('node', [path.join(RT, 'bin', 'gon.mjs'), ...a], { encoding: 'utf8', env });
  assert.match(gon().stdout, /companion CLI/);
  assert.match(gon('lang').stdout, /\ben\b/);
  gon('lang', 'vi');
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).lang, 'vi');
  assert.match(gon().stdout, /công cụ đi kèm/);
  assert.equal(gon('lang', 'xx').status, 1, 'unknown language is refused');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gon-i18n-tr-'));
  const tr = path.join(dir, 't.jsonl');
  const usage = { input_tokens: 900_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 10 };
  fs.writeFileSync(tr, JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'm1', model: 'claude-opus-5-5', usage } }) + '\n');
  const meter = spawnSync('node', [path.join(RT, 'hooks', 'meter.mjs')], {
    input: JSON.stringify({ session_id: 'i18n', hook_event_name: 'UserPromptSubmit', transcript_path: tr }), encoding: 'utf8', env,
  });
  const out = JSON.parse(meter.stdout);
  assert.match(out.systemMessage, /mức trần/, 'the person is told in their language');
  assert.match(out.hookSpecificOutput.additionalContext, /^\[meter\] context 900k/, 'the model is told in English');
});
