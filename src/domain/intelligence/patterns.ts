import { undoneDropObservationIds } from './undoneDrops';
import type { AppState } from '../state';
import type { LocalDate } from '../logicalDay';
import type { DailyLoadOptions } from '../dailyLoadIssues';

/**
 * USER-CONTROLLED PATTERNS (OD-LI-03), Phase II WP6.
 *
 * Detection is local, deterministic and narrow: one kind of pattern about HER OWN planned tasks — that plans on a given weekday
 * repeatedly do not happen. Nothing about a child, nothing in her private areas (wellbeing, relationships), no diagnosis, no
 * characterisation of her: a pattern is about the schedule, phrased as an observation she can confirm, edit, reject or remove.
 *
 *  - A CANDIDATE is computed from the bounded observation log on demand. It is never stored and never changes planning.
 *  - Only a pattern she CONFIRMS may influence planning, and only as she set it (minutes of room to keep free that weekday).
 *  - A REJECTED pattern stays hidden until materially new evidence arrives (two more qualifying weeks, all after she said no).
 *  - A confirmed pattern the evidence no longer supports is flagged for her review (circumstances changed); it is not silently kept
 *    or silently removed.
 *
 * The ledger is a plain bounded value. Phase III WP9 stores it durably on the EXISTING Pattern rows (patternStore.ts); this module
 * stays the pure arithmetic.
 */

export const PATTERN_WINDOW_DAYS = 56;
export const MIN_WEEKS = 3;
export const MAX_LEDGER = 20;
const NOT_DONE = new Set(['deferred', 'skipped', 'missed']);
const DONE = new Set(['completed']);
const PRIVATE_ROLES = new Set(['wellbeing', 'relationships']);
const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

export interface PatternEvidence {
  /** Distinct weeks in which most of that weekday's planned tasks did not happen. */
  weeks: number;
  /** Distinct weeks with any outcome on that weekday. */
  weeksObserved: number;
  lastDate: LocalDate;
}

export interface PatternCandidate {
  id: string;
  kind: 'weekday_plans_slip';
  weekday: number;
  evidence: PatternEvidence;
  /** An observation about the schedule, never about her. */
  text: string;
}

export interface PatternDecision {
  patternId: string;
  weekday: number;
  status: 'confirmed' | 'rejected';
  decidedAt: LocalDate;
  evidenceAtDecision: PatternEvidence;
  /** For a confirmed pattern: how many minutes of room she wants kept free that weekday (she sets it; 0–240). */
  minutesKeptFree: number;
}

export interface PatternLedger {
  decisions: PatternDecision[];
}

export const emptyLedger = (): PatternLedger => ({ decisions: [] });

const dayNumber = (d: LocalDate) => Math.floor(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000);
const weekdayOf = (d: LocalDate) => (dayNumber(d) + 4) % 7; // 1970-01-01 was a Thursday
const weekOf = (d: LocalDate) => Math.floor((dayNumber(d) + 3) / 7);

function roleOfTask(state: AppState, taskId: string): string | null {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return null;
  return state.categories.find((c) => c.id === task.categoryId)?.systemRole ?? null;
}

/** The observations detection may use: her own tasks' outcomes in the window, never a child's, another person's or a private area's. */
function* eligibleObservations(state: AppState, today: LocalDate) {
  const start = dayNumber(today) - PATTERN_WINDOW_DAYS;
  // Phase III WP10: a drop she undid is not evidence that she lets that day's work go.
  const undone = undoneDropObservationIds(state);
  for (const o of state.observations) {
    if (o.about.kind !== 'task' || (!NOT_DONE.has(o.outcome) && !DONE.has(o.outcome))) continue;
    if (undone.has(o.id)) continue;
    const date = o.plannedDate ?? o.logicalDate;
    if (dayNumber(date) < start || dayNumber(date) >= dayNumber(today)) continue;
    const task = state.tasks.find((t) => t.id === o.about.id);
    if (!task || task.scope === 'child' || task.scope === 'coparent-shared') continue; // no profile of a child or another person
    if (PRIVATE_ROLES.has(roleOfTask(state, task.id) ?? '')) continue; // nothing inferred from her private areas
    yield { o, date };
  }
}

/** Phase III WP9: the not-done observations behind a weekday candidate — what its durable EvidenceLinks point at. */
export function supportingObservationIds(state: AppState, weekday: number, today: LocalDate): string[] {
  return [...eligibleObservations(state, today)].filter(({ o, date }) => NOT_DONE.has(o.outcome) && weekdayOf(date) === weekday).map(({ o }) => o.id);
}

export { weekdayOf };

export function detectPatternCandidates(state: AppState, today: LocalDate): PatternCandidate[] {
  const perDay = new Map<string, { notDone: number; done: number; weekday: number; week: number; date: LocalDate }>();
  for (const { o, date } of eligibleObservations(state, today)) {
    const entry = perDay.get(date) ?? { notDone: 0, done: 0, weekday: weekdayOf(date), week: weekOf(date), date };
    if (NOT_DONE.has(o.outcome)) entry.notDone += 1;
    else entry.done += 1;
    perDay.set(date, entry);
  }
  const byWeekday = new Map<number, { weeks: Set<number>; observed: Set<number>; last: LocalDate }>();
  for (const e of perDay.values()) {
    const w = byWeekday.get(e.weekday) ?? { weeks: new Set<number>(), observed: new Set<number>(), last: e.date };
    w.observed.add(e.week);
    if (e.notDone >= 1 && e.notDone >= e.done) w.weeks.add(e.week);
    if (e.date > w.last) w.last = e.date;
    byWeekday.set(e.weekday, w);
  }
  const out: PatternCandidate[] = [];
  for (const [weekday, w] of [...byWeekday.entries()].sort((a, b) => a[0] - b[0])) {
    // Repeated, not one-time: at least three distinct weeks, and most of the weeks seen.
    if (w.weeks.size < MIN_WEEKS || w.weeks.size * 5 < w.observed.size * 3) continue;
    out.push({
      id: `weekday_plans_slip:${weekday}`,
      kind: 'weekday_plans_slip',
      weekday,
      evidence: { weeks: w.weeks.size, weeksObserved: w.observed.size, lastDate: w.last },
      text: `On ${WEEKDAYS[weekday]}, planned tasks often haven’t happened (${w.weeks.size} of the last ${w.observed.size} weeks). Would keeping more room free that day help?`,
    });
  }
  return out;
}

const decisionOf = (ledger: PatternLedger, id: string) => ledger.decisions.find((d) => d.patternId === id) ?? null;
const without = (ledger: PatternLedger, id: string): PatternDecision[] => ledger.decisions.filter((d) => d.patternId !== id);
const bounded = (decisions: PatternDecision[]): PatternLedger => ({ decisions: decisions.slice(-MAX_LEDGER) });
const clampMinutes = (m: number) => Math.max(0, Math.min(240, Math.round(m)));

/** What to show her: candidates she has not decided, plus rejected ones with materially new evidence since she said no. */
export function candidatesToOffer(ledger: PatternLedger, candidates: readonly PatternCandidate[]): PatternCandidate[] {
  return candidates.filter((c) => {
    const d = decisionOf(ledger, c.id);
    if (!d) return true;
    if (d.status === 'confirmed') return false;
    return c.evidence.weeks >= d.evidenceAtDecision.weeks + 2 && c.evidence.lastDate > d.decidedAt;
  });
}

export function confirmPattern(ledger: PatternLedger, c: PatternCandidate, today: LocalDate, minutesKeptFree: number): PatternLedger {
  return bounded([...without(ledger, c.id), { patternId: c.id, weekday: c.weekday, status: 'confirmed', decidedAt: today, evidenceAtDecision: c.evidence, minutesKeptFree: clampMinutes(minutesKeptFree) }]);
}

export function rejectPattern(ledger: PatternLedger, c: PatternCandidate, today: LocalDate): PatternLedger {
  return bounded([...without(ledger, c.id), { patternId: c.id, weekday: c.weekday, status: 'rejected', decidedAt: today, evidenceAtDecision: c.evidence, minutesKeptFree: 0 }]);
}

/** Edit what a confirmed pattern does. Anything else is unchanged (an edit never confirms a pattern on her behalf). */
export function editPattern(ledger: PatternLedger, patternId: string, minutesKeptFree: number): PatternLedger {
  return { decisions: ledger.decisions.map((d) => (d.patternId === patternId && d.status === 'confirmed' ? { ...d, minutesKeptFree: clampMinutes(minutesKeptFree) } : d)) };
}

/** Remove her decision entirely: a confirmed pattern stops influencing planning; a rejected one may be offered again. */
export function removePattern(ledger: PatternLedger, patternId: string): PatternLedger {
  return { decisions: without(ledger, patternId) };
}

/** Confirmed patterns the current evidence no longer supports: shown to her for review, never silently changed. */
export function patternsNeedingReview(ledger: PatternLedger, candidates: readonly PatternCandidate[]): PatternDecision[] {
  return ledger.decisions.filter((d) => d.status === 'confirmed' && !candidates.some((c) => c.id === d.patternId));
}

/** Only CONFIRMED patterns influence planning, and only by the room she chose to keep free on that weekday. */
export function applyConfirmedPatterns(options: DailyLoadOptions, ledger: PatternLedger, date: LocalDate): DailyLoadOptions {
  const weekday = weekdayOf(date);
  const minutes = ledger.decisions.filter((d) => d.status === 'confirmed' && d.weekday === weekday).reduce((n, d) => n + d.minutesKeptFree, 0);
  if (minutes === 0 || !options.window) return options;
  const w = options.window;
  const end = Math.max(w.dayStartMinutes + 60, w.dayEndMinutes - minutes);
  return { ...options, window: { ...w, dayEndMinutes: end } };
}
