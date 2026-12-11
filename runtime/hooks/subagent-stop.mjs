// SubagentStop: record which model each subagent actually ran on and what it cost in tokens.
import { readInput, logMetric, summarizeTranscript, expandHome, addUsage, mode } from '../lib.mjs';

const input = await readInput();
const file = expandHome(input.agent_transcript_path);
if (file) {
  try {
    const s = await summarizeTranscript(file);
    logMetric({
      event: 'subagent',
      mode: mode(),
      session: input.session_id,
      type: input.agent_type || '',
      id: input.agent_id,
      usage: addUsage(addUsage({}, s.main), s.side),
    });
  } catch {
    // transcript not there yet / unreadable: skip
  }
}
