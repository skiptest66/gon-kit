// SessionEnd: one summary line per session for `gon report`.
import { readInput, logMetric, summarizeTranscript, expandHome, readState, mode } from '../lib.mjs';

const input = await readInput();
const file = expandHome(input.transcript_path);
const st = readState(input.session_id);
let summary = {};
if (file) {
  try {
    const s = await summarizeTranscript(file);
    summary = { firstCtx: s.firstCtx, peak: s.peak, prompts: s.prompts, first: s.first, last: s.last, main: s.main, side: s.side };
  } catch {}
}
logMetric({ event: 'session_end', session: input.session_id, mode: mode(), reason: input.reason, costUsd: st.cost ?? null, ...summary });
