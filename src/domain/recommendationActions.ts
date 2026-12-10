import { decisionWindowFor, latestTransitionDecision, todaysIssues } from './dailyLoadDecisions';
import type { TransitionContext } from './context';
import type { CapacityPressureIssue } from './dailyLoadIssues';
import { addDays, epochMsOf, logicalDateAt, toInstant, wallClockMinutesAt, zonedTimeToEpochMs, type LocalDate } from './logicalDay';
import { dropWasUndone } from './intelligence/undoneDrops';
import { appendObservation, plannedDateOf } from './observations';
import type {
  ActionRecord,
  AppState,
  DropTaskAction,
  KeepCapacityPlanAction,
  MoveEventAction,
  ProtectItemAction,
  ShortenTaskAction,
} from './state';

/**
 * The mutations behind Build 3's recommendation taxonomy: MOVE (for a
 * flexible event, alongside the existing task move), DROP, SHORTEN and
 * PROTECT. DELEGATE and REPLACE are not implemented — there is no
 * delegate-target concept and no alternative-item catalog to offer, and
 * faking either would mean claiming an execution capability Her Keys doesn't
 * have.
 *
 * Every function here re-validates against a freshly computed verdict for the
 * CURRENT state before doing anything, exactly like `dailyLoadDecisions.ts` —
 * a stale screen can never move, drop or shorten something that is no longer
 * what Today is showing.
 */

const MINIMUM_TASK_MINUTES = 15;
const CAPACITY_ACTION_TYPES = new Set(['daily_load.drop_task', 'daily_load.shorten_task', 'daily_load.keep_capacity_plan']);

/** One capacity-pressure decision per logical day, independent of the timing gate — they are different issues. */
function latestCapacityDecision(state: AppState, date: LocalDate): ActionRecord | null {
  for (let index = state.actions.length - 1; index >= 0; index--) {
    const action = state.actions[index];
    if (action.logicalDate === date && CAPACITY_ACTION_TYPES.has(action.type)) return action;
  }
  return null;
}

/** The capacity verdict, but only while it is the one Today is showing. */
function liveCapacityPressure(state: AppState, ctx: TransitionContext) {
  const primary = todaysIssues(state, ctx.today).primary;
  return primary?.kind === 'capacity_pressure' ? primary : null;
}

/** Whether Her Keys can shorten a task by anything at all without going under the 15-minute floor. */
export function canShortenTask(durationMinutes: number): boolean {
  return durationMinutes > MINIMUM_TASK_MINUTES;
}

/**
 * Moves a FLEXIBLE event to the same time tomorrow, preserving its duration
 * exactly (DST-safe: the new start is computed from tomorrow's wall clock, not
 * by adding 24 hours). Only the event Today is offering qualifies: one that
 * would widen the transition the verdict names, or the flexible side of an
 * overlap with a fixed commitment. Shares the one-decision-per-day gate with
 * task moves and keeping the plan.
 */
export function approveMoveEvent(state: AppState, ctx: TransitionContext, eventId: string): AppState {
  if (latestTransitionDecision(state, ctx.today)) return state;

  const issues = todaysIssues(state, ctx.today);
  const window = decisionWindowFor(issues);
  const offered = issues.focus
    ? issues.focus.movableEventIds.includes(eventId)
    : issues.primary?.kind === 'overlap' && issues.primary.movableEventId === eventId;
  if (!window || !offered) return state;

  const event = state.events.find((e) => e.id === eventId);
  if (!event || event.status !== 'active' || event.commitment !== 'flexible') return state;

  const startMs = epochMsOf(event.startsAt);
  const endMs = epochMsOf(event.endsAt);
  const startMinutesOfDay = wallClockMinutesAt(startMs, state.user.timezone);
  const newStartMs = zonedTimeToEpochMs(addDays(ctx.today, 1), startMinutesOfDay, state.user.timezone);
  const newEndMs = newStartMs + (endMs - startMs);

  const after = { startsAt: toInstant(newStartMs), endsAt: toInstant(newEndMs) };
  const action: MoveEventAction = {
    id: ctx.createId('act'),
    type: 'daily_load.move_event',
    logicalDate: ctx.today,
    createdAt: toInstant(ctx.nowMs),
    actor: 'user',
    source: 'her_keys_recommendation',
    approval: 'approved',
    targetId: event.id,
    reason: {
      code: 'transition_buffer_shortfall',
      windowBeforeEventId: window.windowBeforeEventId,
      windowAfterEventId: window.windowAfterEventId,
      bufferMinutes: window.bufferMinutes,
      requiredBufferMinutes: window.requiredBufferMinutes,
    },
    before: { startsAt: event.startsAt, endsAt: event.endsAt },
    after,
    scope: 'personal',
  };

  const moved: AppState = {
    ...state,
    events: state.events.map((e) => (e.id === event.id ? { ...e, ...after, updatedAt: toInstant(ctx.nowMs) } : e)),
    actions: [...state.actions, action],
  };
  return appendObservation(moved, ctx, {
    about: { kind: 'event', id: event.id },
    outcome: 'rescheduled',
    plannedDate: logicalDateAt(startMs, state.user.timezone),
    toDate: logicalDateAt(newStartMs, state.user.timezone),
  });
}

/** Whether the live capacity verdict offers this task — the largest, or any other flexible, not-due-today task on today's list. */
function isOfferedCapacityTask(pressure: CapacityPressureIssue, taskId: string): boolean {
  return pressure.candidates.some((candidate) => candidate.taskId === taskId);
}

/**
 * What approving each option for one candidate would honestly do to today's shortfall. Drop frees the whole task;
 * shorten frees only what the 15-minute floor allows. `stillOver*` is what would remain — it is not zero for a smaller
 * task, and the card says so rather than implying a single change fixes the day.
 */
export interface CapacityRelief {
  dropFreesMinutes: number;
  stillOverAfterDrop: number;
  canShorten: boolean;
  shortenToMinutes: number;
  shortenFreesMinutes: number;
  stillOverAfterShorten: number;
}

export function capacityReliefFor(pressureMinutes: number, durationMinutes: number): CapacityRelief {
  const shortenToMinutes = Math.max(MINIMUM_TASK_MINUTES, durationMinutes - pressureMinutes);
  const canShorten = canShortenTask(durationMinutes) && shortenToMinutes < durationMinutes;
  const shortenFreesMinutes = canShorten ? durationMinutes - shortenToMinutes : 0;
  return {
    dropFreesMinutes: durationMinutes,
    stillOverAfterDrop: Math.max(0, pressureMinutes - durationMinutes),
    canShorten,
    shortenToMinutes: canShorten ? shortenToMinutes : durationMinutes,
    shortenFreesMinutes,
    stillOverAfterShorten: Math.max(0, pressureMinutes - shortenFreesMinutes),
  };
}

/** Archives a task the live capacity-pressure verdict offers — never an arbitrary other task, and never one that is fixed, due today, or no longer open. */
export function approveDropTask(state: AppState, ctx: TransitionContext, taskId: string): AppState {
  if (latestCapacityDecision(state, ctx.today)) return state;

  const pressure = liveCapacityPressure(state, ctx);
  if (!pressure || !isOfferedCapacityTask(pressure, taskId)) return state;
  return dropOfferedTask(state, ctx, taskId, pressure);
}

/**
 * Life Intelligence Phase II (OD-LI-06): the SAME drop — same action record, observation, archive (never delete) and sync —
 * eligible whenever today's capacity pressure EXISTS and offers this task, even while another issue (an overlap, a tight
 * change-over) is the verdict Today shows first. Every other guard is identical: one capacity decision per day, an offered
 * candidate (flexible, not overdue), an open task. Callers revalidate first (intelligence/approvals.ts); this re-checks anyway.
 *
 * Phase III WP10: the essential protections live HERE, in the mutation boundary, not only in the caller. Whatever a caller
 * passed, this refuses (returns the same state) for a task that is not this household's, a fixed or high/critical-consequence
 * commitment, a child's item, a co-parent-shared item, or one handed to someone else. Today's own `approveDropTask` is unchanged.
 */
export function approveCapacityDropTask(state: AppState, ctx: TransitionContext, taskId: string): AppState {
  if (latestCapacityDecision(state, ctx.today)) return state;
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task || capacityDropRefusal(state, task) !== null) return state;
  const pressure = todaysIssues(state, ctx.today).capacityPressure;
  if (!pressure || !isOfferedCapacityTask(pressure, taskId)) return state;
  return dropOfferedTask(state, ctx, taskId, pressure);
}

/**
 * Phase III WP10: one-tap UNDO of a capacity drop, as a mutation beside the drop itself. It puts the task back from archived
 * to open (an ordinary task update the existing sync carries) and records "keep my plan" naming that task, the way
 * `undoRecommendedMove` records an undone move: the history keeps both and the day's one capacity decision stays made.
 *
 * It refuses (returns the same state) unless the drop is today's, not already undone, and the task is EXACTLY as the drop
 * left it: still archived and not written since (any later edit, here or synced from another device, changes updatedAt),
 * and still something a capacity drop may touch (not since handed to someone, made a child's or shared).
 */
export function undoCapacityDropTask(state: AppState, ctx: TransitionContext, actionId: string): AppState {
  const action = state.actions.find((a): a is DropTaskAction => a.id === actionId && a.type === 'daily_load.drop_task');
  if (!action || action.logicalDate !== ctx.today || dropWasUndone(state, action)) return state;
  const task = state.tasks.find((t) => t.id === action.targetId);
  if (!task || task.status !== 'archived' || task.updatedAt !== action.createdAt) return state;
  if (capacityDropRefusal(state, task) !== null) return state;
  const now = toInstant(ctx.nowMs);
  const kept: KeepCapacityPlanAction = {
    id: ctx.createId('act'),
    type: 'daily_load.keep_capacity_plan',
    logicalDate: ctx.today,
    createdAt: now,
    actor: 'user',
    source: 'her_keys_recommendation',
    approval: 'declined',
    targetId: null,
    reason: { ...action.reason, consideredTaskId: action.targetId },
    scope: 'personal',
  };
  return {
    ...state,
    tasks: state.tasks.map((t) => (t.id === action.targetId ? { ...t, status: 'open', updatedAt: now } : t)),
    actions: [...state.actions, kept],
  };
}

export type CapacityDropRefusal = 'unauthorized' | 'child' | 'shared' | 'delegated' | 'fixed' | 'high_consequence';
/** A hand-off that is still live: someone other than her holds it, or has been asked to. */
const LIVE_HANDOFF: ReadonlySet<string> = new Set(['owned', 'requested', 'acknowledged', 'accepted']);

/**
 * Why a personalised capacity drop may NEVER touch this task, or null. The one definition the boundary, the proposal and
 * the undo all use. Checks only facts on the task and its household, never what a caller or a model claims about it.
 */
export function capacityDropRefusal(state: AppState, task: AppState['tasks'][number]): CapacityDropRefusal | null {
  const category = state.categories.find((c) => c.id === task.categoryId);
  if (!category || category.householdId !== state.household.id) return 'unauthorized';
  if (task.scope === 'child' || (task.subjectMemberId !== null && state.children.some((c) => c.id === task.subjectMemberId))) return 'child';
  if (task.scope === 'coparent-shared') return 'shared';
  const handedOff = state.responsibilities.some(
    (r) => r.about.kind === 'task' && r.about.id === task.id && r.responsibleKind !== 'self' && LIVE_HANDOFF.has(r.state)
  );
  if (handedOff) return 'delegated';
  if (task.commitment === 'fixed') return 'fixed';
  if (task.consequence === 'high' || task.consequence === 'critical') return 'high_consequence';
  return null;
}

function dropOfferedTask(state: AppState, ctx: TransitionContext, taskId: string, pressure: CapacityPressureIssue): AppState {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task || task.status !== 'open') return state;

  const action: DropTaskAction = {
    id: ctx.createId('act'),
    type: 'daily_load.drop_task',
    logicalDate: ctx.today,
    createdAt: toInstant(ctx.nowMs),
    actor: 'user',
    source: 'her_keys_recommendation',
    approval: 'approved',
    targetId: task.id,
    // `totalFlexibleNeededMinutes` keeps its stored name; it holds today's whole task demand (see `detectCapacityPressure`).
    reason: { code: 'capacity_pressure', totalAvailableMinutes: pressure.availableMinutes, totalFlexibleNeededMinutes: pressure.neededMinutes, shortfallMinutes: pressure.pressureMinutes },
    before: { status: 'open' },
    after: { status: 'archived' },
    scope: 'personal',
  };

  const dropped: AppState = {
    ...state,
    tasks: state.tasks.map((t) => (t.id === taskId ? { ...t, status: 'archived', updatedAt: toInstant(ctx.nowMs) } : t)),
    actions: [...state.actions, action],
  };
  return appendObservation(dropped, ctx, {
    about: { kind: 'task', id: taskId },
    outcome: 'skipped',
    plannedDate: plannedDateOf(task, state.user.timezone),
  });
}

/** Shortens an offered task by exactly the shortfall the verdict reports, never below a 15-minute floor. */
export function approveShortenTask(state: AppState, ctx: TransitionContext, taskId: string): AppState {
  if (latestCapacityDecision(state, ctx.today)) return state;

  const pressure = liveCapacityPressure(state, ctx);
  if (!pressure || !isOfferedCapacityTask(pressure, taskId)) return state;

  const task = state.tasks.find((t) => t.id === taskId);
  if (!task || task.status !== 'open') return state;

  const shortenedMinutes = Math.max(MINIMUM_TASK_MINUTES, task.durationMinutes - pressure.pressureMinutes);
  if (shortenedMinutes >= task.durationMinutes) return state;

  const action: ShortenTaskAction = {
    id: ctx.createId('act'),
    type: 'daily_load.shorten_task',
    logicalDate: ctx.today,
    createdAt: toInstant(ctx.nowMs),
    actor: 'user',
    source: 'her_keys_recommendation',
    approval: 'approved',
    targetId: task.id,
    reason: { code: 'capacity_pressure', totalAvailableMinutes: pressure.availableMinutes, totalFlexibleNeededMinutes: pressure.neededMinutes, shortfallMinutes: pressure.pressureMinutes },
    before: { durationMinutes: task.durationMinutes },
    after: { durationMinutes: shortenedMinutes },
    scope: 'personal',
  };

  return {
    ...state,
    tasks: state.tasks.map((t) => (t.id === taskId ? { ...t, durationMinutes: shortenedMinutes, durationSource: 'inferred' as const, updatedAt: toInstant(ctx.nowMs) } : t)),
    actions: [...state.actions, action],
  };
}

/** Declining changes no facts, but is still her decision for the day, so it's recorded — and it stops today's capacity verdict from being re-offered. */
export function keepCapacityPlan(state: AppState, ctx: TransitionContext): AppState {
  if (latestCapacityDecision(state, ctx.today)) return state;

  const pressure = liveCapacityPressure(state, ctx);
  if (!pressure) return state;

  const action: KeepCapacityPlanAction = {
    id: ctx.createId('act'),
    type: 'daily_load.keep_capacity_plan',
    logicalDate: ctx.today,
    createdAt: toInstant(ctx.nowMs),
    actor: 'user',
    source: 'her_keys_recommendation',
    approval: 'declined',
    targetId: null,
    reason: {
      code: 'capacity_pressure',
      totalAvailableMinutes: pressure.availableMinutes,
      totalFlexibleNeededMinutes: pressure.neededMinutes,
      shortfallMinutes: pressure.pressureMinutes,
      consideredTaskId: pressure.largestTaskId,
    },
    scope: 'personal',
  };

  return { ...state, actions: [...state.actions, action] };
}

/**
 * PROTECT: converts a flexible task or event to fixed, so Her Keys never
 * again suggests moving, shortening or dropping it. Reversible only by
 * editing the item directly — there is no "unprotect" action, matching how
 * commitment is set anywhere else. A no-op if it's already fixed.
 */
export function approveProtectItem(
  state: AppState,
  ctx: TransitionContext,
  target: { targetType: 'task'; targetId: string } | { targetType: 'event'; targetId: string }
): AppState {
  const now = toInstant(ctx.nowMs);

  if (target.targetType === 'task') {
    const task = state.tasks.find((t) => t.id === target.targetId);
    if (!task || task.commitment !== 'flexible') return state;
    const action: ProtectItemAction = {
      id: ctx.createId('act'),
      type: 'daily_load.protect_item',
      logicalDate: ctx.today,
      createdAt: now,
      actor: 'user',
      source: 'her_keys_recommendation',
      approval: 'approved',
      targetType: 'task',
      targetId: task.id,
      reason: { code: 'user_requested_protection' },
      before: { commitment: 'flexible' },
      after: { commitment: 'fixed' },
      scope: 'personal',
    };
    return {
      ...state,
      tasks: state.tasks.map((t) => (t.id === task.id ? { ...t, commitment: 'fixed', updatedAt: now } : t)),
      actions: [...state.actions, action],
    };
  }

  const event = state.events.find((e) => e.id === target.targetId);
  if (!event || event.commitment !== 'flexible') return state;
  const action: ProtectItemAction = {
    id: ctx.createId('act'),
    type: 'daily_load.protect_item',
    logicalDate: ctx.today,
    createdAt: now,
    actor: 'user',
    source: 'her_keys_recommendation',
    approval: 'approved',
    targetType: 'event',
    targetId: event.id,
    reason: { code: 'user_requested_protection' },
    before: { commitment: 'flexible' },
    after: { commitment: 'fixed' },
    scope: 'personal',
  };
  return {
    ...state,
    events: state.events.map((e) => (e.id === event.id ? { ...e, commitment: 'fixed', updatedAt: now } : e)),
    actions: [...state.actions, action],
  };
}
