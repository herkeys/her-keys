import type { LocalDate } from '../logicalDay';
import type { AppState, DropTaskAction } from '../state';

/**
 * Phase III WP10: which capacity drops she has undone. An undo is recorded the way Today records an undone move: the SAME
 * day's one capacity decision is followed by "keep my plan" naming that task. Nothing else can put a keep-plan after a drop
 * on one day (one capacity decision per day), so the pair is unambiguous.
 *
 * Kept free of other domain imports so pattern detection can use it without an import cycle.
 */
export function dropWasUndone(state: Pick<AppState, 'actions'>, drop: DropTaskAction): boolean {
  const index = state.actions.indexOf(drop);
  return state.actions.some(
    (a, position) =>
      position > index && a.type === 'daily_load.keep_capacity_plan' && a.logicalDate === drop.logicalDate && a.reason.consideredTaskId === drop.targetId
  );
}

export function dropActionFor(state: Pick<AppState, 'actions'>, logicalDate: LocalDate, taskId: string): DropTaskAction | null {
  for (let i = state.actions.length - 1; i >= 0; i--) {
    const a = state.actions[i];
    if (a.type === 'daily_load.drop_task' && a.logicalDate === logicalDate && a.targetId === taskId) return a;
  }
  return null;
}

/**
 * The "skipped" observations a drop wrote and she then undid. Observations are append-only history, so they stay; pattern
 * detection simply does not count them, because she did not in the end let that task go.
 */
export function undoneDropObservationIds(state: Pick<AppState, 'actions' | 'observations'>): Set<string> {
  const ids = new Set<string>();
  for (const a of state.actions) {
    if (a.type !== 'daily_load.drop_task' || !dropWasUndone(state, a)) continue;
    for (const o of state.observations) {
      if (o.about.kind === 'task' && o.about.id === a.targetId && o.outcome === 'skipped' && o.occurredAt === a.createdAt) ids.add(o.id);
    }
  }
  return ids;
}
