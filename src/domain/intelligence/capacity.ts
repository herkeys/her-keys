import { detectOverlaps } from '../dailyLoadIssues';
import { listTransitionGaps } from '../../features/daily-load/computeDailyLoad';
import { addDays, type LocalDate } from '../logicalDay';
import { projectStateDay } from '../projectDay';
import type { AppState } from '../state';
import { capacityWindowFor, DEFAULT_CAPACITY } from '../structure';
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
 *   - Meal preparation she entered (`MealPlanEntry.prepMinutes`) is household work and counts as demand. A meal with no
 *     prep entered is reported as unknown — never assumed.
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

/** The product's 23/45 ratio, applied to her buffer. Equal to the baseline when her buffer is the default. */
export function tightMinimumFor(requiredBuffer: number): number {
  return Math.round((requiredBuffer * 23) / DEFAULT_CAPACITY.transitionBufferMinutes);
}

export function tierForBuffer(buffer: number, required: number): 'open' | 'tight' | 'overloaded' {
  if (buffer >= required) return 'open';
  if (buffer >= tightMinimumFor(required)) return 'tight';
  return 'overloaded';
}

function coveredMinutes(intervals: Array<[number, number]>, start: number, end: number): number {
  const clipped = intervals
    .map(([from, to]): [number, number] => [Math.max(from, start), Math.min(to, end)])
    .filter(([from, to]) => to > from)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cursor = start;
  for (const [from, to] of clipped) {
    const segmentStart = Math.max(from, cursor);
    if (to > segmentStart) {
      total += to - segmentStart;
      cursor = to;
    }
  }
  return total;
}

const travelFootprint = (before: CalendarEventItem, after: CalendarEventItem): number =>
  (before.travelMinutesAfter ?? 0) + (after.travelMinutesBefore ?? 0) + (after.preparationMinutes ?? 0);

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

export function assessDayCapacity(input: DayCapacityInput, window: CapacityWindowBasis, observed: CapacitySummary['observed']): DayCapacity {
  const { events, tasks } = input;
  const required = window.transitionBufferMinutes;

  // Transitions: the raw tightest read, then a travel-aware read that only counts when her own entered travel pushes a
  // transition into overloaded — the same two reads as `detectTransitionIssues`, against her buffer.
  let tightest: DayCapacity['tightest'] = null;
  let tightestBuffer: number | null = null;
  let transitionTier: 'open' | 'tight' | 'overloaded' = 'open';
  const gaps = listTransitionGaps(events, tasks);
  for (const gap of gaps) {
    if (tightestBuffer === null || gap.bufferMinutes < tightestBuffer) {
      tightestBuffer = gap.bufferMinutes;
      tightest = { beforeEventId: gap.before.id, afterEventId: gap.after.id, travelMinutesUsed: 0 };
    }
  }
  if (tightestBuffer !== null) transitionTier = tierForBuffer(tightestBuffer, required);
  if (transitionTier !== 'overloaded') {
    let worst: { buffer: number; before: string; after: string; travel: number } | null = null;
    for (const gap of gaps) {
      const travel = travelFootprint(gap.before, gap.after);
      if (travel <= 0 || tierForBuffer(gap.bufferMinutes, required) === 'overloaded') continue;
      const buffer = gap.bufferMinutes - travel;
      if (tierForBuffer(buffer, required) !== 'overloaded') continue;
      if (!worst || buffer < worst.buffer) worst = { buffer, before: gap.before.id, after: gap.after.id, travel };
    }
    if (worst) {
      transitionTier = 'overloaded';
      tightestBuffer = worst.buffer;
      tightest = { beforeEventId: worst.before, afterEventId: worst.after, travelMinutesUsed: worst.travel };
    }
  }

  const intervals: Array<[number, number]> = [
    ...events.map((e): [number, number] => [e.startMinutes, e.endMinutes]),
    ...input.externalBusy.map((b): [number, number] => [b.startMinutes, b.endMinutes]),
  ];
  const scheduled = coveredMinutes(intervals, window.dayStartMinutes, window.dayEndMinutes);
  const margin = events.reduce((sum, e) => sum + (e.travelMinutesBefore ?? 0) + (e.travelMinutesAfter ?? 0) + (e.preparationMinutes ?? 0), 0);
  const availableMinutes = Math.max(0, window.dayEndMinutes - window.dayStartMinutes - scheduled - margin);
  const neededMinutes = tasks.filter((t) => t.daysOverdue === 0).reduce((sum, t) => sum + t.durationMinutes, 0) + input.mealPrepMinutes;
  const pressureMinutes = neededMinutes - availableMinutes;

  const overlapCount = detectOverlaps(events).length;
  const tier: CapacitySummary['tier'] =
    overlapCount > 0 || transitionTier === 'overloaded' || pressureMinutes > 0 ? 'overloaded' : transitionTier === 'tight' ? 'tight' : 'open';

  return {
    window,
    availableMinutes,
    neededMinutes,
    pressureMinutes,
    tightestBufferMinutes: tightestBuffer,
    tier,
    observed,
    tightest,
    overlapCount,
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
export function dayCapacityFor(state: AppState, date: LocalDate, externalBusy: ExternalBusyBlock[] = []): DayCapacity {
  const day = projectStateDay(state, date);
  const mealPrepMinutes = state.meals
    .filter((m) => m.status === 'active' && m.date === date && m.prepMinutes !== null)
    .reduce((sum, m) => sum + (m.prepMinutes ?? 0), 0);
  return assessDayCapacity(
    { events: day.events, tasks: day.tasks, mealPrepMinutes, externalBusy },
    windowBasisFor(state),
    observedTaskOutcomes(state, date)
  );
}
