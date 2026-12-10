import { todaysIssues } from '../../../domain/dailyLoadDecisions';
import { mealWorkFor } from '../../../domain/dailyLoadContext';
import { issueDropProposal, type DropProposal, type SessionBinding } from '../../../domain/intelligence/approvals';
import { reasonAcrossModules } from '../../../domain/intelligence/crossModule';
import { horizonFor } from '../../../domain/intelligence/intent';
import { selectLifeContext } from '../../../domain/intelligence/lifeContext';
import { redactKnownNames, renderForDevice } from '../../../domain/intelligence/lifeReasoning';
import { ledgerFromPatterns, weekdayCapacitySource, type WeekdayCapacitySource } from '../../../domain/intelligence/patternStore';
import { candidatesToOffer, detectPatternCandidates, patternsNeedingReview, weekdayOf, type PatternCandidate } from '../../../domain/intelligence/patterns';
import type { Finding, Proposal, Severity } from '../../../domain/intelligence/types';
import { addDays, type LocalDate } from '../../../domain/logicalDay';
import type { AppState } from '../../../domain/state';
import { capacityWindowFor } from '../../../domain/structure';
import { FINDING_TITLES } from './lifeInsightsView';

/**
 * Life Intelligence LAB (EXPERIMENTAL, Phase III WP11): the seven experimental surfaces, as one pure view model.
 *
 *   1. capacity settings   2. meal prep and cleanup   3. pattern review   4. let a task go, and undo
 *   5. actionable findings 6. One Move from findings  7. how Talk It Out would work (architecture, no network)
 *
 * Deterministic and on-device: it calls no model, sends nothing and changes nothing. Every change the screen offers is a
 * transition the domain already validates (setCapacity, setMealEffort, the pattern store, the bound drop approval and undo,
 * applyApprovedProposal). It exists only for the FICTIONAL demo household with the experiment on (`labAvailable`).
 */

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** Both gates, checked again here: the build flag AND a fictional household. A real household never gets the lab. */
export function labAvailable(state: Pick<AppState, 'origin'>, flagOn: boolean): boolean {
  return flagOn && state.origin === 'demo';
}

export const clock = (minutes: number): string => {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const suffix = h < 12 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12}${suffix}` : `${h12}:${String(m).padStart(2, '0')}${suffix}`;
};

// ------------------------------------------------------------------------------------------------------------------ 1
export interface CapacityPanel {
  dayStartMinutes: number;
  dayEndMinutes: number;
  transitionBufferMinutes: number;
  isHerSetting: boolean;
  workWindow: { startMinutes: number; endMinutes: number } | null;
  preferredDailyLoadMinutes: number | null;
  weekdayCapacityMinutes: number[] | null;
  /** Which source decides today's weekday limit (WP9 precedence). */
  todaySource: WeekdayCapacitySource;
  todayWeekday: string;
}

export function capacityPanel(state: AppState, today: LocalDate): CapacityPanel {
  const w = capacityWindowFor(state);
  const c = state.capacity;
  return {
    ...w,
    isHerSetting: c !== null,
    workWindow: c?.workStartMinutes != null && c.workEndMinutes != null ? { startMinutes: c.workStartMinutes, endMinutes: c.workEndMinutes } : null,
    preferredDailyLoadMinutes: c?.preferredDailyLoadMinutes ?? null,
    weekdayCapacityMinutes: c?.weekdayCapacityMinutes ?? null,
    todaySource: weekdayCapacitySource(c, ledgerFromPatterns(state.patterns), today),
    todayWeekday: WEEKDAY_NAMES[weekdayOf(today)],
  };
}

// ------------------------------------------------------------------------------------------------------------------ 2
export interface MealRow {
  mealId: string;
  title: string;
  date: LocalDate;
  dayLabel: 'Today' | 'Tomorrow';
  prepMinutes: number | null;
  cleanupMinutes: number | null;
  linkedTask: { id: string; title: string } | null;
  /** Open household tasks that day she could link as this meal's preparation. */
  linkableTasks: Array<{ id: string; title: string }>;
  /** How Daily Load counts this meal's prep (only shown; computed by the one shared function). */
  counted: string;
}

const OWNER_PRIVATE = new Set(['personal', 'professional', 'coparent-shared']);

export function mealPanel(state: AppState, today: LocalDate): MealRow[] {
  const rows: MealRow[] = [];
  for (const [date, dayLabel] of [[today, 'Today'], [addDays(today, 1), 'Tomorrow']] as const) {
    const work = mealWorkFor(state, date);
    for (const meal of state.meals.filter((m) => m.date === date && m.status === 'active')) {
      const linked = meal.prepTaskId ? state.tasks.find((t) => t.id === meal.prepTaskId) ?? null : null;
      const line = work.lines.find((l) => l.mealId === meal.id);
      rows.push({
        mealId: meal.id,
        title: meal.title,
        date,
        dayLabel,
        prepMinutes: meal.prepMinutes,
        cleanupMinutes: meal.cleanupMinutes,
        linkedTask: linked ? { id: linked.id, title: linked.title } : null,
        linkableTasks: state.tasks
          .filter((t) => t.status === 'open' && !OWNER_PRIVATE.has(t.scope) && (t.dueDate === date || (t.plan.kind === 'day' && t.plan.date === date)))
          .map((t) => ({ id: t.id, title: t.title })),
        counted:
          line?.counted === 'counted'
            ? 'Counted in your day'
            : line?.counted === 'covered_by_meal_task'
              ? 'Counted once, as the linked task'
              : 'No prep time entered, nothing is guessed',
      });
    }
  }
  return rows;
}

// ------------------------------------------------------------------------------------------------------------------ 3
export interface PatternPanel {
  offered: Array<{ candidate: PatternCandidate; weekday: string; text: string; herWeekdaySetOverrides: boolean }>;
  confirmed: Array<{ weekday: number; weekdayName: string; minutesKeptFree: number; needsReview: boolean; herWeekdaySetOverrides: boolean }>;
  rejectedCount: number;
}

export function patternPanel(state: AppState, today: LocalDate): PatternPanel {
  const ledger = ledgerFromPatterns(state.patterns);
  const candidates = detectPatternCandidates(state, today);
  const review = new Set(patternsNeedingReview(ledger, candidates).map((d) => d.weekday));
  const herSet = (weekday: number) => state.capacity?.weekdayCapacityMinutes != null && state.capacity.weekdayCapacityMinutes[weekday] !== undefined;
  return {
    offered: candidatesToOffer(ledger, candidates).map((c) => ({ candidate: c, weekday: WEEKDAY_NAMES[c.weekday], text: c.text, herWeekdaySetOverrides: herSet(c.weekday) })),
    confirmed: ledger.decisions
      .filter((d) => d.status === 'confirmed')
      .map((d) => ({ weekday: d.weekday, weekdayName: WEEKDAY_NAMES[d.weekday], minutesKeptFree: d.minutesKeptFree, needsReview: review.has(d.weekday), herWeekdaySetOverrides: herSet(d.weekday) })),
    rejectedCount: ledger.decisions.filter((d) => d.status === 'rejected').length,
  };
}

// ------------------------------------------------------------------------------------------------------------------ 4
export interface DropPanel {
  pressureMinutes: number | null;
  offers: Array<{ taskId: string; title: string; minutes: number; proposal: DropProposal }>;
  decidedToday: boolean;
}

export function dropPanel(state: AppState, today: LocalDate, nowMs: number, session: SessionBinding): DropPanel {
  const pressure = todaysIssues(state, today).capacityPressure;
  const decidedToday = state.actions.some(
    (a) => a.logicalDate === today && (a.type === 'daily_load.drop_task' || a.type === 'daily_load.shorten_task' || a.type === 'daily_load.keep_capacity_plan')
  );
  if (!pressure) return { pressureMinutes: null, offers: [], decidedToday };
  const offers = pressure.candidates.flatMap((c) => {
    const proposal = issueDropProposal(state, today, c.taskId, nowMs, session);
    const task = state.tasks.find((t) => t.id === c.taskId);
    return proposal && task ? [{ taskId: task.id, title: task.title, minutes: task.durationMinutes, proposal }] : [];
  });
  return { pressureMinutes: pressure.pressureMinutes, offers, decidedToday };
}

// ---------------------------------------------------------------------------------------------------------------- 5–6
export type FindingAction =
  | { kind: 'let_go'; label: string }
  | { kind: 'ask_for_help'; label: string; people: Array<{ id: string; name: string }> }
  | { kind: 'write_down'; label: string }
  | { kind: 'already_listed'; label: string }
  | { kind: 'none'; label: string };

export interface ActionableFinding {
  key: string;
  severity: Severity;
  title: string;
  text: string;
  why: string;
  proposal: Proposal | null;
  action: FindingAction;
}

const RANK: Record<Severity, number> = { essential: 0, important: 1, helpful: 2 };

function actionFor(state: AppState, f: Finding): FindingAction {
  const p = f.proposal;
  if (!p || p.kind === 'decide_yourself') return { kind: 'none', label: 'Yours to decide; nothing changes here' };
  if (p.kind === 'drop_task' || p.kind === 'shorten_task') return { kind: 'let_go', label: 'See what could go today' };
  if (p.kind === 'ask_for_help') return { kind: 'ask_for_help', label: 'Ask someone', people: state.people.map((x) => ({ id: x.id, name: x.displayName })) };
  if (p.existingMatch) return { kind: 'already_listed', label: 'Already on your list' };
  return { kind: 'write_down', label: 'Write it down' };
}

export function actionableFindings(state: AppState, nowMs: number, today: LocalDate): ActionableFinding[] {
  const intent = { objective: 'week_ahead' as const, horizon: horizonFor('week_ahead', today), cue: 'surface:lab' };
  const { packet, refs } = selectLifeContext(state, intent, { nowMs, externalEvents: null });
  const { findings } = reasonAcrossModules(state, packet, refs);
  return [...findings]
    .sort((a, b) => RANK[a.severity] - RANK[b.severity])
    .map((f) => ({
      key: f.id,
      severity: f.severity,
      title: FINDING_TITLES[f.code],
      text: renderForDevice(f.basis, refs),
      why: renderForDevice(f.value, refs),
      proposal: f.proposal,
      action: actionFor(state, f),
    }));
}

/** One Move from findings: the single most important finding she could act on. Never a new record; just which one first. */
export function oneMoveFromFindings(findings: readonly ActionableFinding[]): ActionableFinding | null {
  return findings.find((f) => f.action.kind !== 'none' && f.action.kind !== 'already_listed') ?? null;
}

// ------------------------------------------------------------------------------------------------------------------ 7
export interface TalkItOutArchitecture {
  stages: Array<{ name: string; where: 'on this phone' | 'server (not connected)'; what: string }>;
  redactionExample: { said: string; sent: string } | null;
  providerConnected: false;
  consentActive: false;
}

/** How Talk It Out would reason, shown as it would run, with a live redaction example from her own household. Sends nothing. */
export function talkItOutArchitecture(state: AppState): TalkItOutArchitecture {
  const child = state.children[0]?.displayName ?? null;
  const said = child ? `Can ${child} get to practice on Thursday if I work late?` : null;
  return {
    stages: [
      { name: 'Understand', where: 'on this phone', what: 'Works out what you are asking about, from fixed patterns. No model.' },
      { name: 'Select', where: 'on this phone', what: 'Picks only the plans that question needs. Names become generic labels.' },
      { name: 'Reason', where: 'on this phone', what: 'Finds overlaps, gaps and full days from your own records.' },
      { name: 'Explain', where: 'server (not connected)', what: 'Would turn those findings into plain words. Its answer is checked and never acts.' },
      { name: 'You decide', where: 'on this phone', what: 'Anything that would change your plans waits for your tap.' },
    ],
    redactionExample: said ? { said, sent: redactKnownNames(state, said) } : null,
    providerConnected: false,
    consentActive: false,
  };
}
