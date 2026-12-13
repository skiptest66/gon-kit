// UserPromptSubmit + PostToolUse, main model only, every mode: the meter.
// Facts the model can't see on its own: context size against the person's limits (context.softTokens /
// hardTokens), cost, finished subagents, time. What to do about them is in ~/.agents/AGENTS.md, not here.
// After tool calls it is throttled (context grew by meter.everyTokens, or meter.everyMinutes passed) except when
// a limit is first passed; at each prompt it is always sent. The person is told once per limit, in their language (lib t()).
import { readInput, emit, loadConfig, currentContext, readState, writeState, meterLine, limitLevel, kTok, t } from '../lib.mjs';

const input = await readInput();
// Tool hooks also fire inside subagents (agent_id set). The meter is for the main model only.
if (input.agent_id) process.exit(0);
const event = input.hook_event_name === 'UserPromptSubmit' ? 'UserPromptSubmit' : 'PostToolUse';
const cfg = loadConfig();
const st = readState(input.session_id);
const ctx = currentContext(input);
const tokens = ctx?.tokens ?? 0;
const now = Date.now();
const level = limitLevel(tokens, cfg.context);
const RANK = { limit: 1, max: 2 };
// Rises past a limit not yet reported. After /compact the level drops, so a later crossing is reported again.
const crossed = level && (RANK[level] || 0) > (RANK[st.meterLevel] || 0);

if (event === 'PostToolUse') {
  const toolCalls = (st.toolCalls || 0) + 1;
  writeState(input.session_id, { toolCalls, startedAt: st.startedAt || now });
  const due =
    crossed || !st.meterAt || tokens - (st.meterTokens || 0) >= cfg.meter.everyTokens || now - st.meterAt >= cfg.meter.everyMinutes * 60_000;
  if (!due) process.exit(0);
}
// Nothing measured (no usage since start or since /compact): say nothing, and keep the reported level as it is.
if (!ctx) process.exit(0);

writeState(input.session_id, { meterAt: now, meterTokens: tokens, meterLevel: level });
const out = { hookSpecificOutput: { hookEventName: event, additionalContext: meterLine(input, ctx, cfg.context) } };
if (crossed) {
  out.systemMessage =
    level === 'max'
      ? t('gon: session at ~{tokens} tokens, past the {max} max. /wrap, then /clear.', { tokens: kTok(tokens), max: kTok(cfg.context.hardTokens) })
      : t('gon: session at ~{tokens} tokens, past the {limit} limit. /wrap once the work in hand is done.', { tokens: kTok(tokens), limit: kTok(cfg.context.softTokens) });
}
emit(out);
