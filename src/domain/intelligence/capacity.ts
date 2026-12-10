import { assessDailyLoadIssues, capacityArithmetic, type DailyLoadOptions } from '../dailyLoadIssues';
import { computeDailyLoad } from '../../features/daily-load/computeDailyLoad';
import { mealWorkFor } from '../dailyLoadContext';
import { addDays, type LocalDate } from '../logicalDay';
import { projectStateDay } from '../projectDay';
import type { AppState } from '../state';
import { capacityWindowFor } from '../structure';
import type { CalendarEventItem, TaskItem } from '../../types';
import type { CapacitySummary, CapacityWindowBasis } from './types';

/**
 * PERSONALIZED CAPACITY (backward-compatible).
 *
 * The household's stored CapacityProfile (ADR-025) has existed since Build 4, and `capacityWindowFor` resolves it —
 * but Daily Load still reads the module constants (06:00–22:00, 45-minute buffer), so a setting she saved changes
 * nothing. This is the same classification, parameterised by HER window and buffer:
 *
 *   - With no override, every number and every tier equals `assessDailyLoadIssues` (tested day by day).
 *   - The tight threshold scales with her buffer in the product's existing ratio (23 of 45).
 *   - Meal preparation she entered (`MealPlanEntry.prepMinutes`) is household work and counts as demand, once (see
 *     `mealWorkFor`). A meal with no prep entered is reported as unknown — never assumed.
 *   - Phase II: every number is computed by the one Daily Load implementation; this module only adds read-only busy time.
 *   - Busy time from a connected calendar can be passed in as read-only blocks. They reduce available time; they are
 *     never copied into canonical events.
 *   - Observed outcomes are COUNTED and shown as evidence. They never silently change a number: changing her capacity is
 *     her decision.
 *
 * Nothing here is a judgement about her. Scheduling pressure is arithmetic about a day, not a statement about a person.
 */

export interface ExternalBusyBlock {
  startMinutes: number;
  endMinutes: number;
}

export function windowBasisFor(state: Pick<AppState, 'capacity'>): CapacityWindowBasis {
  const window = capacityWindowFor(state);
  const c = state.capacity;
  const userSet: CapacityWindowBasis['userSet'] = [];
  if (c?.dayStartMinutes != null) userSet.push('dayStart');
  if (c?.dayEndMinutes != null) userSet.push('dayEnd');
  if (c?.transitionBufferMinutes != null) userSet.push('transitionBuffer');
  return { ...window, userSet };
}

export interface DayCapacityInput {
  events: CalendarEventItem[];
  tasks: TaskItem[];
  mealPrepMinutes: number;
  externalBusy: ExternalBusyBlock[];
}

export interface DayCapacity extends CapacitySummary {
  /** The transition behind `tightestBufferMinutes`, as canonical event ids. */
  tightest: { beforeEventId: string; afterEventId: string; travelMinutesUsed: number } | null;
  overlapCount: number;
}

/**
 * Phase II (WP2): no second implementation. Every number here comes from the one Daily Load reasoning
 * (`assessDailyLoadIssues` + `capacityArithmetic`) with the household's options from `dailyLoadOptionsFor`, plus read-only
 * busy time from a connected calendar when there is one.
 */
export function assessDayCapacity(input: DayCapacityInput, window: CapacityWindowBasis, observed: CapacitySummary['observed'], options: DailyLoadOptions = {}): DayCapacity {
  const { events, tasks } = input;
  const merged: DailyLoadOptions = {
    ...options,
    window: { dayStartMinutes: window.dayStartMinutes, dayEndMinutes: window.dayEndMinutes, transitionBufferMinutes: window.transitionBufferMinutes },
    householdWorkMinutes: input.mealPrepMinutes,
    readOnlyBusy: input.externalBusy,
  };
  const assessment = computeDailyLoad(events, tasks);
  const issues = assessDailyLoadIssues(events, tasks, assessment, merged);
  const { availableMinutes, neededMinutes } = capacityArithmetic(events, tasks, merged);

  let tightest: DayCapacity['tightest'] = null;
  let tightestBuffer: number | null = null;
  if (issues.transitionConflict) {
    tightest = { beforeEventId: issues.transitionConflict.beforeEventId, afterEventId: issues.transitionConflict.afterEventId, travelMinutesUsed: issues.transitionConflict.travelMinutesUsed };
    tightestBuffer = issues.transitionConflict.bufferMinutes;
  } else if (assessment.gap) {
    tightest = { beforeEventId: assessment.gap.beforeEventId, afterEventId: assessment.gap.afterEventId, travelMinutesUsed: 0 };
    tightestBuffer = assessment.bufferMinutes;
  }

  return {
    window,
    availableMinutes,
    neededMinutes,
    pressureMinutes: neededMinutes - availableMinutes,
    tightestBufferMinutes: tightestBuffer,
    tier: issues.tier,
    observed,
    tightest,
    overlapCount: issues.overlaps.length,
  };
}

/** Counts of what she actually did with tasks over the recent window — evidence, not a verdict. */
export function observedTaskOutcomes(state: Pick<AppState, 'observations'>, today: LocalDate, windowDays = 28): CapacitySummary['observed'] {
  const since = addDays(today, -windowDays);
  const counts = { completed: 0, deferred: 0, skipped: 0, missed: 0, windowDays };
  for (const o of state.observations) {
    if (o.about.kind !== 'task' || o.logicalDate < since || o.logicalDate > today) continue;
    if (o.outcome === 'completed') counts.completed += 1;
    else if (o.outcome === 'deferred') counts.deferred += 1;
    else if (o.outcome === 'skipped') counts.skipped += 1;
    else if (o.outcome === 'missed') counts.missed += 1;
  }
  return counts;
}

/** Her day, her capacity. Meal prep is the sum she entered for active meals on that date. */
/**
 * Phase III (WP7, LI-P2-05): how full a day is, as an ADVISORY band. Capacity pressure keeps its original definition (needed >
 * available); this never changes it and never makes anything eligible to drop. 85% is the experimental "nearly full" threshold.
 */
export const NEARLY_FULL_RATIO = 0.85;
export type UtilisationBand = 'comfortable' | 'nearly_full' | 'exactly_full' | 'over_capacity';
export function utilisationBand(neededMinutes: number, availableMinutes: number): UtilisationBand {
  if (neededMinutes > availableMinutes) return 'over_capacity';
  if (neededMinutes <= 0) return 'comfortable';
  if (neededMinutes === availableMinutes) return 'exactly_full';
  return neededMinutes >= NEARLY_FULL_RATIO * availableMinutes ? 'nearly_full' : 'comfortable';
}

export function dayCapacityFor(state: AppState, date: LocalDate, externalBusy: ExternalBusyBlock[] = []): DayCapacity {
  const day = projectStateDay(state, date);
  // Counted once: a meal's prep is not added when a Meals task already covers that day (dailyLoadContext.mealWorkFor).
  const mealPrepMinutes = mealWorkFor(state, date).minutes;
  return assessDayCapacity(
    { events: day.events, tasks: day.tasks, mealPrepMinutes, externalBusy },
    windowBasisFor(state),
    observedTaskOutcomes(state, date)
  );
}
