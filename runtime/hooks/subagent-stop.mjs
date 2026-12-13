// SubagentStop: record which model each subagent actually ran on and what it used, for `gon report`,
// and count finished subagents by model for the meter.
import { readInput, logMetric, summarizeTranscript, expandHome, addUsage, mode, readState, writeState } from '../lib.mjs';

const input = await readInput();
const file = expandHome(input.agent_transcript_path);
if (file) {
  try {
    const s = await summarizeTranscript(file);
    const usage = addUsage(addUsage({}, s.main), s.side);
    logMetric({ event: 'subagent', mode: mode(), session: input.session_id, type: input.agent_type || '', id: input.agent_id, usage });
    // The subagent's own model: rank its main calls only (side calls, e.g. a haiku helper, can outnumber them).
    const model = Object.entries(Object.keys(s.main).length ? s.main : usage).sort((a, b) => b[1].calls - a[1].calls)[0]?.[0];
    if (model) {
      // Read-modify-write without a lock: subagents finishing at the same moment can lose a count. Fine for a meter;
      // `gon report` reads metrics.jsonl, which is append-only.
      const subs = readState(input.session_id).subagents || {};
      writeState(input.session_id, { subagents: { ...subs, [model]: (subs[model] || 0) + 1 } });
    }
  } catch {
    // transcript not there yet / unreadable: skip
  }
}
