import type { TransitionContext } from '../context';
import type { CapacityProfile } from '../foundation/structure';
import type { Pattern } from '../foundation/pattern';
import { toInstant, type LocalDate } from '../logicalDay';
import { confirmPattern as confirmRow, proposePattern, rejectPattern as rejectRow } from '../patterns';
import type { DailyLoadOptions } from '../dailyLoadIssues';
import type { AppState } from '../state';
import {
  PATTERN_WINDOW_DAYS,
  applyConfirmedPatterns,
  supportingObservationIds,
  weekdayOf,
  type PatternCandidate,
  type PatternDecision,
  type PatternLedger,
} from './patterns';

/**
 * THE DURABLE PATTERN LEDGER (Life Intelligence Phase III, WP9 Migration B).
 *
 * Her decisions about weekday patterns live on the EXISTING owner-private Pattern rows (and their EvidenceLinks to the observations
 * behind them), never in a second collection. A weekday-slip candidate is a `deferral` Pattern with that weekday:
 *
 *   confirm  → existing `confirmPattern` (only she establishes a pattern), plus her minutes, the day and the evidence she saw
 *   reject   → existing `rejectPattern`, plus the day and the evidence
 *   edit     → her minutes on a confirmed row; nothing else changes
 *   remove   → status `retired`: it stops influencing planning, stays as history, and may be offered again
 *   review   → `reviewStatus: 'needs_review'` when the evidence no longer supports a confirmed pattern; never silently changed
 *
 * The Phase II pure ledger (patterns.ts) is now a VIEW of these rows (`ledgerFromPatterns`), so every Phase II rule still applies
 * unchanged. All of this is owner-private, synced through the existing pattern sync kind, and deleted with her account.
 */

const SLIP_KIND = 'deferral' as const;
const idFor = (weekday: number) => `weekday_plans_slip:${weekday}`;

const isSlipRow = (p: Pattern) => p.kind === SLIP_KIND && p.weekday !== null && p.about === null && p.categoryId === null && p.timeBucket === null;

function liveSlipRow(state: AppState, weekday: number): Pattern | null {
  return state.patterns.find((p) => isSlipRow(p) && p.weekday === weekday && p.status !== 'retired') ?? null;
}

/** The Phase II ledger, read from durable rows. Only decided rows (confirmed or rejected, with a decision day) are decisions. */
export function ledgerFromPatterns(patterns: readonly Pattern[]): PatternLedger {
  const decisions: PatternDecision[] = [];
  for (const p of patterns) {
    if (!isSlipRow(p) || p.decidedOn === null) continue;
    if (p.status !== 'confirmed' && p.status !== 'rejected') continue;
    decisions.push({
      patternId: idFor(p.weekday as number),
      weekday: p.weekday as number,
      status: p.status,
      decidedAt: p.decidedOn,
      evidenceAtDecision: { weeks: p.evidenceWeeks ?? 0, weeksObserved: p.evidenceWeeksObserved ?? 0, lastDate: p.lastObservedOn },
      minutesKeptFree: p.status === 'confirmed' ? (p.minutesKeptFree ?? 0) : 0,
    });
  }
  return { decisions };
}

const clamp = (n: number) => Math.max(0, Math.min(240, Math.round(Number.isFinite(n) ? n : 0)));

function update(state: AppState, ctx: TransitionContext, id: string, change: Partial<Pattern>): AppState {
  const at = toInstant(ctx.nowMs);
  return { ...state, patterns: state.patterns.map((p) => (p.id === id ? { ...p, ...change, updatedAt: at } : p)) };
}

/** The candidate's row: the live one, or a new candidate standing on the observations that support it. */
function rowFor(state: AppState, ctx: TransitionContext, c: PatternCandidate): { state: AppState; id: string } | null {
  const live = liveSlipRow(state, c.weekday);
  if (live) return { state, id: live.id };
  const observationIds = supportingObservationIds(state, c.weekday, ctx.today);
  if (observationIds.length === 0) return null;
  const next = proposePattern(state, ctx, { kind: SLIP_KIND, weekday: c.weekday, observationIds, code: 'weekday_plans_slip' });
  const created = liveSlipRow(next, c.weekday);
  return created ? { state: next, id: created.id } : null;
}

const decisionFields = (c: PatternCandidate, today: LocalDate) => ({
  decidedOn: today,
  evidenceWeeks: c.evidence.weeks,
  evidenceWeeksObserved: c.evidence.weeksObserved,
  // firstObservedOn/lastObservedOn stay what the existing pattern transitions derived from the linked observations.
  reviewStatus: 'none' as const,
});

export function confirmWeekdayPattern(state: AppState, ctx: TransitionContext, c: PatternCandidate, minutesKeptFree: number): AppState {
  const row = rowFor(state, ctx, c);
  if (!row) return state;
  let next = row.state;
  const current = next.patterns.find((p) => p.id === row.id) as Pattern;
  if (current.status === 'rejected') next = update(next, ctx, row.id, { status: 'candidate' }); // a new decision after new evidence
  next = confirmRow(next, ctx, row.id);
  if (next.patterns.find((p) => p.id === row.id)?.status !== 'confirmed') return state;
  return update(next, ctx, row.id, { ...decisionFields(c, ctx.today), minutesKeptFree: clamp(minutesKeptFree) });
}

export function rejectWeekdayPattern(state: AppState, ctx: TransitionContext, c: PatternCandidate): AppState {
  const row = rowFor(state, ctx, c);
  if (!row) return state;
  const next = rejectRow(row.state, ctx, row.id);
  return update(next, ctx, row.id, { ...decisionFields(c, ctx.today), minutesKeptFree: null });
}

/** Edit what a confirmed pattern does. An edit never confirms anything on her behalf. */
export function editWeekdayPattern(state: AppState, ctx: TransitionContext, weekday: number, minutesKeptFree: number): AppState {
  const row = liveSlipRow(state, weekday);
  if (!row || row.status !== 'confirmed') return state;
  return update(state, ctx, row.id, { minutesKeptFree: clamp(minutesKeptFree) });
}

/** Remove her decision: retired, kept as history, no longer planning input; the weekday may be offered again. */
export function removeWeekdayPattern(state: AppState, ctx: TransitionContext, weekday: number): AppState {
  const row = liveSlipRow(state, weekday);
  if (!row) return state;
  return update(state, ctx, row.id, { status: 'retired', reviewStatus: 'none', decidedOn: ctx.today });
}

/** Flag (never change) confirmed patterns the current evidence no longer supports, and clear the flag where it does again. */
export function flagPatternsForReview(state: AppState, ctx: TransitionContext, candidates: readonly PatternCandidate[]): AppState {
  let next = state;
  for (const p of state.patterns) {
    if (!isSlipRow(p) || p.status !== 'confirmed') continue;
    const wanted = candidates.some((c) => c.weekday === p.weekday) ? 'none' : 'needs_review';
    if ((p.reviewStatus ?? 'none') !== wanted) next = update(next, ctx, p.id, { reviewStatus: wanted });
  }
  return next;
}

// ---------------------------------------------------------------------------------------------------------- precedence ---

export type WeekdayCapacitySource = 'her_weekday_capacity' | 'confirmed_pattern' | 'none';

/**
 * ONE answer per weekday, so the two durable stores never compete (WP9):
 *
 *   1. Her explicit weekday capacity (CapacityProfile.weekdayCapacityMinutes) is the source of truth for any weekday she set.
 *      She said how big that day is; a pattern never overrides her number.
 *   2. Otherwise, a confirmed weekday pattern keeps the room she chose free that weekday (Phase II rule, unchanged).
 *   3. Otherwise, nothing: the day window alone.
 *
 * Nothing is copied from one store into the other, so synchronization cannot make them disagree: each syncs as its own owner-private
 * row and the answer is recomputed on every device. A confirmed pattern on a weekday she has set stays visible in review, marked
 * as not applied, so she can see why.
 */
export function weekdayCapacitySource(capacity: Pick<CapacityProfile, 'weekdayCapacityMinutes'> | null, ledger: PatternLedger, date: LocalDate): WeekdayCapacitySource {
  if (capacity?.weekdayCapacityMinutes) return 'her_weekday_capacity';
  const weekday = weekdayOf(date);
  return ledger.decisions.some((d) => d.status === 'confirmed' && d.weekday === weekday && d.minutesKeptFree > 0) ? 'confirmed_pattern' : 'none';
}

export function applyWeekdayCapacity(options: DailyLoadOptions, capacity: Pick<CapacityProfile, 'weekdayCapacityMinutes'> | null, ledger: PatternLedger, date: LocalDate): DailyLoadOptions {
  const source = weekdayCapacitySource(capacity, ledger, date);
  if (source === 'confirmed_pattern') return applyConfirmedPatterns(options, ledger, date);
  if (source !== 'her_weekday_capacity' || !options.window || !capacity?.weekdayCapacityMinutes) return options;
  const w = options.window;
  const minutes = capacity.weekdayCapacityMinutes[weekdayOf(date)];
  // Her number shortens the day from its end; it never lengthens the window she set, and a zero-capacity day keeps one minute so
  // the window stays a valid range (nothing fits in it).
  const end = Math.min(w.dayEndMinutes, w.dayStartMinutes + Math.max(1, minutes));
  return end === w.dayEndMinutes ? options : { ...options, window: { ...w, dayEndMinutes: end } };
}

export { PATTERN_WINDOW_DAYS };
