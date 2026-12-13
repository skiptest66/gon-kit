// PreToolUse (Read|Bash), opt-in (bigFile.enabled): redirect raw data reads to duckdb / data-prober.
// Off by default since 0.3: Claude Code already refuses Read over 256 KB and binary files, and stores large
// Bash output in a file with a short preview, so this hook only adds the duckdb hint.
// Free mode leaves this call to the main model; subagents (Sonnet/Haiku) keep the guard in both modes.
import fs from 'node:fs';
import path from 'node:path';
import { readInput, emit, loadConfig, logMetric, mode } from '../lib.mjs';

const input = await readInput();
const cfg = loadConfig().bigFile;
if (!cfg.enabled || (mode() === 'free' && !input.agent_id)) process.exit(0);
const ti = input.tool_input || {};
const cwd = input.cwd || process.cwd();
const maxBytes = cfg.maxMB * 1024 * 1024;

function check(file) {
  const abs = path.resolve(cwd, file);
  const ext = path.extname(abs).toLowerCase();
  const binary = cfg.binaryExtensions.includes(ext);
  if (!binary && !cfg.textExtensions.includes(ext)) return null;
  let size;
  try {
    size = fs.statSync(abs).size;
  } catch {
    return null;
  }
  if (!binary && size <= maxBytes) return null;
  return { abs, ext, mb: (size / 1048576).toFixed(1), binary };
}

function deny(hit) {
  const q = hit.abs.replace(/'/g, "''");
  const how =
    hit.ext === '.xlsx' || hit.ext === '.xlsm'
      ? `python3 ~/.claude/skills/big-data/scripts/xlsx_inventory.py '${hit.abs}'  (structure), or duckdb: INSTALL excel; LOAD excel; SUMMARIZE FROM read_xlsx('${q}')`
      : `duckdb -c "SUMMARIZE SELECT * FROM '${q}'"  or  duckdb -c "FROM '${q}' LIMIT 20"`;
  logMetric({ event: 'guard', session: input.session_id, tool: input.tool_name, file: hit.abs, mb: Number(hit.mb) });
  emit({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason:
        `[gon] ${path.basename(hit.abs)} is ${hit.binary ? 'a binary data file' : 'raw data'} (${hit.mb} MB). ` +
        `Don't load it into context. Delegate to the data-prober agent, or run: ${how}.` +
        (hit.binary ? '' : ` To look at a slice, use Read with limit ≤ ${cfg.allowReadLimit}.`),
    },
  });
}

if (input.tool_name === 'Read' && ti.file_path) {
  const hit = check(ti.file_path);
  const smallSlice = ti.limit && ti.limit <= cfg.allowReadLimit;
  if (hit && (hit.binary || !smallSlice)) deny(hit);
} else if (input.tool_name === 'Bash' && typeof ti.command === 'string') {
  // Only plain dumps: `cat big.csv`, not `cat big.csv | wc -l`.
  for (const segment of ti.command.split(/&&|\|\||;/)) {
    const m = segment.match(/^\s*(?:cat|bat|less|more|nl)\s+([^|<>]+)$/);
    if (!m) continue;
    const files = m[1].split(/\s+/).filter((a) => a && !a.startsWith('-')).map((a) => a.replace(/^['"]|['"]$/g, ''));
    const hit = files.map(check).find(Boolean);
    if (hit) {
      deny(hit);
      break;
    }
  }
}
