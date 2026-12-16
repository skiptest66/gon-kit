// UserPromptSubmit.
// Structured: past the soft/hard limit, tell Claude what to do (and the person, once per level).
// Free and native: give Claude the meter (facts only) and let it decide.
import { readInput, emit, loadConfig, logMetric, t, currentContext, readState, writeState, mode, meterLine, kTok } from '../lib.mjs';

const input = await readInput();
const cfg = loadConfig();
const ctx = currentContext(input);

if (mode() !== 'structured') {
  if (ctx) emit({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: meterLine(input, ctx, cfg) } });
  process.exit(0);
}

if (!ctx) process.exit(0);
const { softTokens, hardTokens } = cfg.context;
const level = ctx.tokens >= hardTokens ? 'hard' : ctx.tokens >= softTokens ? 'soft' : null;
if (!level) process.exit(0);

const text =
  level === 'hard'
    ? `[gon] Context is ~${kTok(ctx.tokens)} tokens (hard limit ${kTok(hardTokens)}). Don't start new work. ` +
      `Answer this message, then do the /wrap steps (rewrite .agents/progress.md) and tell the user to /clear.`
    : `[gon] Context is ~${kTok(ctx.tokens)} tokens (soft limit ${kTok(softTokens)}). Finish only the current task; ` +
      `don't start the next one in this session. Then suggest /wrap and a fresh session.`;

const st = readState(input.session_id);
const shown = st.nudged || {};
const out = { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } };
if (!shown[level]) {
  out.systemMessage =
    level === 'hard'
      ? t('gon: session at ~{tokens} tokens. /wrap, then /clear right after this reply.', { tokens: kTok(ctx.tokens) })
      : t('gon: session at ~{tokens} tokens. Once the work in hand is done, /wrap and open a new session.', { tokens: kTok(ctx.tokens) });
  writeState(input.session_id, { nudged: { ...shown, [level]: Date.now() } });
  logMetric({ event: 'nudge', session: input.session_id, level, tokens: ctx.tokens, source: ctx.source });
}
emit(out);
