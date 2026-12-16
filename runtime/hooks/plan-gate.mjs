// PreToolUse (ExitPlanMode): one forced self-check before a plan is shown for approval.
// The first ExitPlanMode in a cooldown window is denied with a checklist; Claude revises and calls it again.
// Structured mode only: free and native leave planning entirely to the model.
import { readInput, emit, loadConfig, logMetric, readState, writeState, mode } from '../lib.mjs';

const input = await readInput();
const cfg = loadConfig().planGate;
if (!cfg.enabled || mode() !== 'structured') process.exit(0);

const st = readState(input.session_id);
if (Date.now() - (st.planGateAt || 0) < cfg.cooldownMinutes * 60_000) process.exit(0);

writeState(input.session_id, { planGateAt: Date.now() });
logMetric({ event: 'plan-gate', session: input.session_id });
emit({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: [
      '[gon plan-gate] Before presenting, check the plan and fix what is missing, then call ExitPlanMode again:',
      '1. Every task has a model tag: [haiku] mechanical, [sonnet] default, [opus] design-level only.',
      '2. Every task lists its files (≤5), one goal, a "Done when:" line and a "Verify:" command.',
      '3. The plan ends with "Stop after:" and what is out of scope.',
      '4. More than ~6 tasks → split into sessions, with /wrap between them.',
      '5. Open decisions are listed as questions, not hidden inside tasks.',
      '6. Execution will dispatch tasks to the implementer agent; say so in the plan.',
      'If it already satisfies all six, call ExitPlanMode again unchanged.',
    ].join('\n'),
  },
});
