import type { TransitionContext } from '../context';
import { capacityDropRefusal, undoCapacityDropTask } from '../recommendationActions';
import type { AppState, DropTaskAction } from '../state';
import { bindingRefusal, refusalFromBoundary, type DropRefusal, type SessionBinding, type UndoHandle } from './approvals';
import { dropWasUndone } from './undoneDrops';

/**
 * ONE-TAP UNDO of a personalised capacity drop (Phase III WP10).
 *
 * This module writes nothing itself. It checks that the undo belongs to the account, user and household signed in NOW
 * (account switching), says truthfully why an undo is refused, and hands the undo to the existing mutation boundary
 * (`undoCapacityDropTask` in recommendationActions), which re-checks everything it needs on its own.
 *
 * Refused rather than overwrite anything newer or anyone else's:
 *   - another account, user or household than the drop's;
 *   - a drop from another day, or one already undone;
 *   - a task edited since the drop (here or on another device: any later write changes its updatedAt), or no longer archived;
 *   - a task that has since become a child's, co-parent-shared or handed to someone, or that is no longer this household's.
 */
export type UndoRefusal =
  | Extract<DropRefusal, 'wrong_account' | 'wrong_household' | 'involves_another_member' | 'not_this_household' | 'refused_by_boundary'>
  | 'no_such_drop'
  | 'not_today'
  | 'already_undone'
  | 'task_missing'
  | 'changed_since_drop';

export type UndoOutcome = { status: 'undone'; state: AppState } | { status: 'refused'; reason: UndoRefusal; state: AppState };

export function undoRefusal(state: AppState, today: string, handle: UndoHandle, session: SessionBinding): UndoRefusal | null {
  const bound = bindingRefusal(state, session, handle);
  if (bound) return bound;
  const action = state.actions.find((a): a is DropTaskAction => a.id === handle.actionId && a.type === 'daily_load.drop_task');
  if (!action || action.targetId !== handle.taskId || action.logicalDate !== handle.logicalDate) return 'no_such_drop';
  if (action.logicalDate !== today) return 'not_today';
  if (dropWasUndone(state, action)) return 'already_undone';
  const task = state.tasks.find((t) => t.id === action.targetId);
  if (!task) return 'task_missing';
  if (task.status !== 'archived' || task.updatedAt !== action.createdAt) return 'changed_since_drop';
  const forTask = capacityDropRefusal(state, task);
  // This path never drops a fixed or important task; if it is one now, she changed it, which the updatedAt check catches.
  if (forTask === 'fixed' || forTask === 'high_consequence') return 'changed_since_drop';
  if (forTask) return refusalFromBoundary(forTask) as UndoRefusal;
  return null;
}

export function undoCapacityDrop(state: AppState, ctx: TransitionContext, handle: UndoHandle, session: SessionBinding): UndoOutcome {
  const refusal = undoRefusal(state, ctx.today, handle, session);
  if (refusal) return { status: 'refused', reason: refusal, state };
  const next = undoCapacityDropTask(state, ctx, handle.actionId);
  return next === state ? { status: 'refused', reason: 'refused_by_boundary', state } : { status: 'undone', state: next };
}
