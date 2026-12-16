// PreToolUse (Agent|Task): subagent model/effort defaults, and a count the meter can show.
// Both modes: a built-in agent type with no model gets a cheap default (otherwise it inherits the
//   main session's model, e.g. Opus xhigh). Explicit choices are kept.
// Structured mode only: caps for custom agents (implementer…) unless the prompt has the override marker,
//   and an explicit effort for any filled-in or explicit model (session effort doesn't carry over).
import { readInput, emit, loadConfig, logMetric, mode, readState, writeState } from '../lib.mjs';

const TIER = { haiku: 1, sonnet: 2, opus: 3, fable: 4 };
const input = await readInput();
const ti = input.tool_input || {};
const cfg = loadConfig().routing;
const handsOff = mode() !== 'structured'; // free and native
const type = typeof ti.subagent_type === 'string' ? ti.subagent_type : '';
const out = { ...ti };
const notes = [];

if (cfg.enabled !== false && type) {
  const fill = cfg.fillMissing?.[type];
  let filled = false;
  if (fill?.model && !out.model) {
    out.model = fill.model;
    filled = true;
    notes.push(`model → ${fill.model} (default for ${type})`);
  }
  const cap = handsOff ? null : cfg.cap?.[type];
  const marker = cfg.overrideMarker || '#opus';
  const overridden = typeof ti.prompt === 'string' && ti.prompt.includes(marker);
  if (cap && out.model && (TIER[out.model] || 0) > (TIER[cap] || 0) && !overridden) {
    notes.push(`model ${out.model} → ${cap} (cap for ${type}; put ${marker} + reason in the prompt to override)`);
    out.model = cap;
  }
  // Built-in types only; custom agents keep their frontmatter effort. In free and native only when we chose the model.
  if (fill && out.model && !out.effort && (filled || !handsOff)) {
    const effort = fill.effort || cfg.effortByModel?.[out.model];
    if (effort) {
      out.effort = effort;
      notes.push(`effort → ${effort}`);
    }
  }
}

const label = out.model || 'agent default';
const st = readState(input.session_id);
writeState(input.session_id, { subagents: { ...(st.subagents || {}), [label]: (st.subagents?.[label] || 0) + 1 } });
logMetric({
  event: 'dispatch',
  session: input.session_id,
  mode: mode(),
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
