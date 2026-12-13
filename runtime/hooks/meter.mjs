// UserPromptSubmit + PostToolUse, main model only, every mode: the meter.
// Facts the model can't see on its own (context size, cost, subagents, time), never an instruction.
// After tool calls it is throttled (context grew by meter.everyTokens, or meter.everyMinutes passed),
// so it costs a few hundred tokens per session; at each prompt it is always sent.
import { readInput, emit, loadConfig, currentContext, readState, writeState, meterLine } from '../lib.mjs';

const input = await readInput();
// Tool hooks also fire inside subagents (agent_id set). The meter is for the main model only.
if (input.agent_id) process.exit(0);
const event = input.hook_event_name === 'UserPromptSubmit' ? 'UserPromptSubmit' : 'PostToolUse';
const cfg = loadConfig().meter;
const st = readState(input.session_id);
const ctx = currentContext(input);
const tokens = ctx?.tokens ?? 0;
const now = Date.now();

if (event === 'PostToolUse') {
  const toolCalls = (st.toolCalls || 0) + 1;
  writeState(input.session_id, { toolCalls, startedAt: st.startedAt || now });
  const due = !st.meterAt || tokens - (st.meterTokens || 0) >= cfg.everyTokens || now - st.meterAt >= cfg.everyMinutes * 60_000;
  if (!due) process.exit(0);
} else if (!ctx) process.exit(0);

writeState(input.session_id, { meterAt: now, meterTokens: tokens });
emit({ hookSpecificOutput: { hookEventName: event, additionalContext: meterLine(input, ctx) } });
