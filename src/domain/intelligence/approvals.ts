import type { TransitionContext } from '../context';
import { todaysIssues } from '../dailyLoadDecisions';
import type { LocalDate } from '../logicalDay';
import { approveCapacityDropTask } from '../recommendationActions';
import type { AppState } from '../state';

/**
 * PERSONALISED TASK-DROP APPROVAL (OD-LI-06), Phase II WP6.
 *
 * A drop proposal is a small deterministic SNAPSHOT of what she was shown (which task, on which day, as it was then). It holds
 * no model text and no state. Before anything happens it is revalidated against live state, and only then handed to the
 * EXISTING mutation boundary (`approveCapacityDropTask` in recommendationActions), which archives — never deletes — and writes
 * the same action record and observation as Today's own drop. There is no other write path.
 */

export const PROPOSAL_TTL_MS = 30 * 60_000;
const NOT_DONE_HANDOFF: ReadonlySet<string> = new Set(['requested', 'acknowledged', 'accepted']);

export interface DropProposal {
  kind: 'drop_task';
  taskId: string;
  logicalDate: LocalDate;
  /** The task as she saw it (its updatedAt, null if never edited); any later edit makes the proposal stale. */
  taskUpdatedAt: string | null;
  issuedAtMs: number;
}

export type DropRefusal =
  | 'not_approved'
  | 'expired'
  | 'wrong_day'
  | 'task_missing'
  | 'task_not_open'
  | 'changed_since_proposed'
  | 'involves_another_member'
  | 'important_responsibility'
  | 'no_capacity_conflict'
  | 'not_offered'
  | 'conflicting_decision'
  | 'refused_by_boundary';

export type DropOutcome =
  | { status: 'applied'; state: AppState }
  | { status: 'already_applied'; state: AppState }
  | { status: 'refused'; reason: DropRefusal; state: AppState };

/** Issue a proposal for a task Today's capacity check currently offers. Returns null when there is nothing honest to offer. */
export function issueDropProposal(state: AppState, today: LocalDate, taskId: string, nowMs: number): DropProposal | null {
  const pressure = todaysIssues(state, today).capacityPressure;
  const task = state.tasks.find((t) => t.id === taskId);
  if (!pressure || !task || !pressure.candidates.some((c) => c.taskId === taskId)) return null;
  if (refusalForTask(state, task) !== null) return null;
  return { kind: 'drop_task', taskId, logicalDate: today, taskUpdatedAt: task.updatedAt, issuedAtMs: nowMs };
}

function refusalForTask(state: AppState, task: AppState['tasks'][number]): DropRefusal | null {
  // Never someone else's commitment, never silently (cond. 13): a child's or a co-parent-shared task, or one handed to a person.
  if (task.scope === 'child' || task.scope === 'coparent-shared') return 'involves_another_member';
  const handedOff = state.responsibilities.some(
    (r) => r.about.kind === 'task' && r.about.id === task.id && r.responsibleKind !== 'self' && NOT_DONE_HANDOFF.has(r.state)
  );
  if (handedOff) return 'involves_another_member';
  // Never an important responsibility just to improve a capacity number (cond. 12).
  if (task.commitment === 'fixed' || task.consequence === 'high') return 'important_responsibility';
  return null;
}

export function revalidateDrop(state: AppState, today: LocalDate, nowMs: number, p: DropProposal): DropRefusal | null {
  if (nowMs - p.issuedAtMs > PROPOSAL_TTL_MS || nowMs < p.issuedAtMs) return 'expired';
  if (p.logicalDate !== today) return 'wrong_day';
  const task = state.tasks.find((t) => t.id === p.taskId);
  if (!task) return 'task_missing';
  if (task.status !== 'open') return 'task_not_open';
  if (task.updatedAt !== p.taskUpdatedAt) return 'changed_since_proposed';
  const forTask = refusalForTask(state, task);
  if (forTask) return forTask;
  const pressure = todaysIssues(state, today).capacityPressure;
  if (!pressure) return 'no_capacity_conflict';
  if (!pressure.candidates.some((c) => c.taskId === p.taskId)) return 'not_offered';
  return null;
}

/**
 * Apply ONLY with her approval (a value she produced by acting; never a default, never a model output). Idempotent: the
 * same approved drop twice changes nothing the second time. A different capacity decision already made today (another
 * drop, a shorten, "keep my plan") conflicts: it is refused so she decides again with the current picture.
 */
export function applyDropProposal(state: AppState, ctx: TransitionContext, p: DropProposal, approval: { approvedBy: 'user' } | null): DropOutcome {
  if (approval === null || approval.approvedBy !== 'user') return { status: 'refused', reason: 'not_approved', state };
  const today = ctx.today;
  const done = state.actions.some((a) => a.type === 'daily_load.drop_task' && a.logicalDate === today && a.targetId === p.taskId);
  if (done) return { status: 'already_applied', state };
  const decidedToday = state.actions.some(
    (a) => a.logicalDate === today && (a.type === 'daily_load.drop_task' || a.type === 'daily_load.shorten_task' || a.type === 'daily_load.keep_capacity_plan')
  );
  if (decidedToday) return { status: 'refused', reason: 'conflicting_decision', state };
  const refusal = revalidateDrop(state, today, ctx.nowMs, p);
  if (refusal) return { status: 'refused', reason: refusal, state };
  const next = approveCapacityDropTask(state, ctx, p.taskId);
  return next === state ? { status: 'refused', reason: 'refused_by_boundary', state } : { status: 'applied', state: next };
}
