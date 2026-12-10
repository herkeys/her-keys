import type { TransitionContext } from '../context';
import { todaysIssues } from '../dailyLoadDecisions';
import type { LocalDate } from '../logicalDay';
import { approveCapacityDropTask, capacityDropRefusal, type CapacityDropRefusal } from '../recommendationActions';
import type { AppState } from '../state';
import { dropActionFor, dropWasUndone } from './undoneDrops';

/**
 * PERSONALISED TASK-DROP APPROVAL (OD-LI-06), Phase II WP6, hardened in Phase III WP10.
 *
 * A drop proposal is a small deterministic SNAPSHOT of what she was shown, BOUND to who she was and where: the signed-in
 * account (null when none), her user and household, the task, the logical day, and the task's state (open, last edited at).
 * It holds no model text. Before anything happens it is revalidated against live state, and only then handed to the EXISTING
 * mutation boundary (`approveCapacityDropTask`), which independently refuses anything it must never drop. There is no other
 * write path, and no model ever calls any of this: a model's text can at most become a proposal SHE then approves.
 *
 * An approval is not proof of authorization. It only says she tapped THIS proposal (its key). Every other condition of the
 * authorization contract (account, household, day, state, eligibility, the day's one capacity decision) is checked here, and
 * the protections are checked again at the boundary.
 */

export const PROPOSAL_TTL_MS = 30 * 60_000;

/** Who is signed in now. `accountId` null = no signed-in account (local-only or the demo household). */
export interface SessionBinding {
  accountId: string | null;
}

export interface DropProposal {
  kind: 'drop_task';
  accountId: string | null;
  userId: string;
  householdId: string;
  taskId: string;
  logicalDate: LocalDate;
  /** The task as she saw it: open, last edited at (null if never edited). Any later edit makes the proposal stale. */
  taskStatus: 'open';
  taskUpdatedAt: string | null;
  issuedAtMs: number;
}

/** What her tap produces: an approval of ONE proposal, by its key. Never a default, never a model output. */
export interface DropApproval {
  approvedBy: 'user';
  proposalKey: string;
}

export type DropRefusal =
  | 'not_approved'
  | 'approval_mismatch'
  | 'wrong_account'
  | 'wrong_household'
  | 'expired'
  | 'wrong_day'
  | 'task_missing'
  | 'task_not_open'
  | 'changed_since_proposed'
  | 'involves_another_member'
  | 'important_responsibility'
  | 'not_this_household'
  | 'no_capacity_conflict'
  | 'not_offered'
  | 'conflicting_decision'
  | 'decision_reversed'
  | 'refused_by_boundary';

/** What a one-tap undo needs: the drop it reverses, bound to the same account, user and household. */
export interface UndoHandle {
  actionId: string;
  taskId: string;
  logicalDate: LocalDate;
  accountId: string | null;
  userId: string;
  householdId: string;
}

export type DropOutcome =
  | { status: 'applied'; state: AppState; undo: UndoHandle }
  | { status: 'already_applied'; state: AppState }
  | { status: 'refused'; reason: DropRefusal; state: AppState };

/** The key an approval names. Every bound field is in it, so an approval of one proposal never approves an altered one. */
export function proposalKeyOf(p: DropProposal): string {
  return [p.kind, p.accountId ?? '-', p.userId, p.householdId, p.taskId, p.logicalDate, p.taskStatus, p.taskUpdatedAt ?? '-', String(p.issuedAtMs)].join('|');
}

export function approvalFor(p: DropProposal): DropApproval {
  return { approvedBy: 'user', proposalKey: proposalKeyOf(p) };
}

/** Maps the boundary's own reason to the refusal she is told. */
export function refusalFromBoundary(reason: CapacityDropRefusal): DropRefusal {
  switch (reason) {
    case 'child':
    case 'shared':
    case 'delegated':
      return 'involves_another_member';
    case 'fixed':
    case 'high_consequence':
      return 'important_responsibility';
    case 'unauthorized':
      return 'not_this_household';
  }
}

/** Issue a proposal for a task Today's capacity check currently offers. Returns null when there is nothing honest to offer. */
export function issueDropProposal(state: AppState, today: LocalDate, taskId: string, nowMs: number, session: SessionBinding): DropProposal | null {
  const pressure = todaysIssues(state, today).capacityPressure;
  const task = state.tasks.find((t) => t.id === taskId);
  if (!pressure || !task || task.status !== 'open' || !pressure.candidates.some((c) => c.taskId === taskId)) return null;
  if (capacityDropRefusal(state, task) !== null) return null;
  return {
    kind: 'drop_task',
    accountId: session.accountId,
    userId: state.user.id,
    householdId: state.household.id,
    taskId,
    logicalDate: today,
    taskStatus: 'open',
    taskUpdatedAt: task.updatedAt,
    issuedAtMs: nowMs,
  };
}

/** The account, user and household something was issued in must be the ones signed in now. */
export function bindingRefusal(
  state: AppState,
  session: SessionBinding,
  bound: { accountId: string | null; userId: string; householdId: string }
): 'wrong_account' | 'wrong_household' | null {
  if (bound.accountId !== session.accountId || bound.userId !== state.user.id) return 'wrong_account';
  if (bound.householdId !== state.household.id) return 'wrong_household';
  return null;
}

export function revalidateDrop(state: AppState, today: LocalDate, nowMs: number, p: DropProposal): DropRefusal | null {
  if (nowMs - p.issuedAtMs > PROPOSAL_TTL_MS || nowMs < p.issuedAtMs) return 'expired';
  if (p.logicalDate !== today) return 'wrong_day';
  const task = state.tasks.find((t) => t.id === p.taskId);
  if (!task) return 'task_missing';
  if (task.status !== 'open') return 'task_not_open';
  if (task.updatedAt !== p.taskUpdatedAt) return 'changed_since_proposed';
  const forTask = capacityDropRefusal(state, task);
  if (forTask) return refusalFromBoundary(forTask);
  const pressure = todaysIssues(state, today).capacityPressure;
  if (!pressure) return 'no_capacity_conflict';
  if (!pressure.candidates.some((c) => c.taskId === p.taskId)) return 'not_offered';
  return null;
}

/**
 * Apply ONLY with her approval of THIS proposal, in the account and household it was issued in. Idempotent: the same approved
 * drop twice changes nothing the second time, and a drop she has since undone is never re-applied by a replayed approval.
 * A different capacity decision already made today (another drop, a shorten, "keep my plan") conflicts: it is refused so she
 * decides again with the current picture.
 */
export function applyDropProposal(
  state: AppState,
  ctx: TransitionContext,
  p: DropProposal,
  approval: DropApproval | null,
  session: SessionBinding
): DropOutcome {
  if (approval === null || approval.approvedBy !== 'user') return { status: 'refused', reason: 'not_approved', state };
  if (approval.proposalKey !== proposalKeyOf(p)) return { status: 'refused', reason: 'approval_mismatch', state };
  const bound = bindingRefusal(state, session, p);
  if (bound) return { status: 'refused', reason: bound, state };
  const today = ctx.today;
  const done = dropActionFor(state, today, p.taskId);
  if (done) return dropWasUndone(state, done) ? { status: 'refused', reason: 'decision_reversed', state } : { status: 'already_applied', state };
  const decidedToday = state.actions.some(
    (a) => a.logicalDate === today && (a.type === 'daily_load.drop_task' || a.type === 'daily_load.shorten_task' || a.type === 'daily_load.keep_capacity_plan')
  );
  if (decidedToday) return { status: 'refused', reason: 'conflicting_decision', state };
  const refusal = revalidateDrop(state, today, ctx.nowMs, p);
  if (refusal) return { status: 'refused', reason: refusal, state };
  const next = approveCapacityDropTask(state, ctx, p.taskId);
  const action = next === state ? null : dropActionFor(next, today, p.taskId);
  if (!action) return { status: 'refused', reason: 'refused_by_boundary', state };
  return {
    status: 'applied',
    state: next,
    undo: { actionId: action.id, taskId: p.taskId, logicalDate: today, accountId: p.accountId, userId: p.userId, householdId: p.householdId },
  };
}
