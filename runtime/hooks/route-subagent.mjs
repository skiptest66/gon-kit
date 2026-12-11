// PreToolUse (Agent|Task): pick a sane model/effort for subagents and log every dispatch.
// - fillMissing: built-in agent types get a default model when Claude omits one
//   (otherwise they inherit the main session model, e.g. Opus xhigh).
// - cap: custom agents (implementer…) can't be raised above a tier unless the prompt has the override marker.
// - effortByModel: a subagent on a different model doesn't inherit session effort, so set it explicitly.
import { readInput, emit, loadConfig, logMetric } from '../lib.mjs';

const TIER = { haiku: 1, sonnet: 2, opus: 3, fable: 4 };
const input = await readInput();
const ti = input.tool_input || {};
const cfg = loadConfig().routing;
const type = typeof ti.subagent_type === 'string' ? ti.subagent_type : '';
const out = { ...ti };
const notes = [];

if (cfg.enabled !== false && type) {
  const fill = cfg.fillMissing?.[type];
  if (fill?.model && !out.model) {
    out.model = fill.model;
    notes.push(`model → ${fill.model} (default for ${type})`);
  }
  const cap = cfg.cap?.[type];
  const marker = cfg.overrideMarker || '#opus';
  const overridden = typeof ti.prompt === 'string' && ti.prompt.includes(marker);
  if (cap && out.model && (TIER[out.model] || 0) > (TIER[cap] || 0) && !overridden) {
    notes.push(`model ${out.model} → ${cap} (cap for ${type}; put ${marker} + reason in the prompt to override)`);
    out.model = cap;
  }
  // Only built-in types (in fillMissing) get effort from here; custom agents keep their frontmatter effort.
  if (fill && out.model && !out.effort) {
    const effort = fill.effort || cfg.effortByModel?.[out.model];
    if (effort) {
      out.effort = effort;
      notes.push(`effort → ${effort}`);
    }
  }
}

logMetric({
  event: 'dispatch',
  session: input.session_id,
  type: type || '(none)',
  requested: { model: ti.model || null, effort: ti.effort || null },
  final: { model: out.model || null, effort: out.effort || null },
  changed: notes.length > 0,
  background: !!ti.run_in_background,
});

if (notes.length) {
  emit({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      updatedInput: out,
      additionalContext: `[gon] ${type}: ${notes.join('; ')}`,
    },
  });
}
