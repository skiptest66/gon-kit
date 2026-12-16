// PostToolUse, free mode only: the FreeHand-style meter after tool calls.
// Emitted when context grew by meter.everyTokens, every meter.everyMinutes, and once when the budget is crossed,
// so the line costs a few hundred tokens per session instead of one per tool call.
import { readInput, emit, loadConfig, currentContext, readState, writeState, mode, meterLine } from '../lib.mjs';

if (mode() === 'structured') process.exit(0);
const input = await readInput();
// Tool hooks also fire inside subagents (agent_id set). The meter is for the main model only.
if (input.agent_id) process.exit(0);
const cfg = loadConfig();
const st = readState(input.session_id);
const toolCalls = (st.toolCalls || 0) + 1;
writeState(input.session_id, { toolCalls, startedAt: st.startedAt || Date.now() });

const ctx = currentContext(input);
const now = Date.now();
const tokens = ctx?.tokens ?? 0;
const overBudget = tokens >= cfg.context.hardTokens;
const due =
  !st.meterAt ||
  tokens - (st.meterTokens || 0) >= cfg.meter.everyTokens ||
  now - st.meterAt >= cfg.meter.everyMinutes * 60_000 ||
  (overBudget && !st.meterOverBudget);
if (!due) process.exit(0);

writeState(input.session_id, { meterAt: now, meterTokens: tokens, meterOverBudget: overBudget });
emit({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: meterLine(input, ctx, cfg) } });
