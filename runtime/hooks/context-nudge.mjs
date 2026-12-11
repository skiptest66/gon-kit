// UserPromptSubmit: tell Claude (and once, the user) when the session is getting long.
import { readInput, emit, loadConfig, logMetric, currentContext, readState, writeState } from '../lib.mjs';

const input = await readInput();
const cfg = loadConfig().context;
const ctx = currentContext(input);
if (!ctx) process.exit(0);

const k = (n) => `${Math.round(n / 1000)}k`;
const level = ctx.tokens >= cfg.hardTokens ? 'hard' : ctx.tokens >= cfg.softTokens ? 'soft' : null;
if (!level) process.exit(0);

const text =
  level === 'hard'
    ? `[gon] Context is ~${k(ctx.tokens)} tokens (hard limit ${k(cfg.hardTokens)}). Don't start new work. ` +
      `Answer this message, then do the /wrap steps (rewrite .agents/progress.md) and tell the user to /clear.`
    : `[gon] Context is ~${k(ctx.tokens)} tokens (soft limit ${k(cfg.softTokens)}). Finish only the current task; ` +
      `don't start the next one in this session. Then suggest /wrap and a fresh session.`;

const st = readState(input.session_id);
const shown = st.nudged || {};
const out = { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } };
if (!shown[level]) {
  out.systemMessage =
    level === 'hard'
      ? `gon: phiên đã ~${k(ctx.tokens)} token. Nên /wrap rồi /clear ngay sau câu này.`
      : `gon: phiên đã ~${k(ctx.tokens)} token. Xong việc đang làm thì /wrap và mở phiên mới.`;
  writeState(input.session_id, { nudged: { ...shown, [level]: Date.now() } });
  logMetric({ event: 'nudge', session: input.session_id, level, tokens: ctx.tokens, source: ctx.source });
}
emit(out);
