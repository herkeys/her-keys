import { addDays, daysBetween, type LocalDate } from '../logicalDay';
import type { AppState } from '../state';
import { isBlocked } from '../structure';
import { dayCapacityFor, utilisationBand, type DayCapacity } from './capacity';
import { externalBusyFor } from './lifeContext';
import type { ContextFact, ContextPacket, Finding, FindingCode, OpaqueRef, Proposal, RefMap, Severity, UnknownItem } from './types';

/**
 * CROSS-MODULE REASONING ENGINE — deterministic.
 *
 * Calculations and factual conflicts are decided HERE, never by the model: overlaps, coverage gaps, capacity arithmetic,
 * deadlines, renewals, blocked work and unanswered handoffs. Each finding stands only on facts that are in the packet
 * (its `refs`), says why in plain words built from those facts, and carries at most one proposal that resolves to a
 * canonical row through an EXISTING mutation boundary — or to a decision she makes herself.
 *
 * Restraint is a feature: at most three findings for a day and five for a week or a month, ranked essential first.
 * Newly free time is never filled with anything; the only proposals that change her plan take work away.
 */

const LIMIT: Record<ContextPacket['objective'], number> = { day_overload: 3, general: 3, week_ahead: 5, month_ahead: 5 };
const SEVERITY_RANK: Record<Severity, number> = { essential: 0, important: 1, helpful: 2 };
const MEAL_HEAVY_PREP_MINUTES = 45;

const attr = (f: ContextFact, key: string): string | null => {
  const hit = f.attributes.find((a) => a.startsWith(`${key}:`));
  return hit === undefined ? null : hit.slice(key.length + 1);
};
const has = (f: ContextFact, token: string): boolean => f.attributes.includes(token);
const timed = (f: ContextFact): f is ContextFact & { startMinutes: number; endMinutes: number } => f.startMinutes !== null && f.endMinutes !== null;
const overlap = (a: ContextFact, b: ContextFact): number =>
  timed(a) && timed(b) && a.date === b.date ? Math.min(a.endMinutes, b.endMinutes) - Math.max(a.startMinutes, b.startMinutes) : 0;

function clock(minutes: number): string {
  const h24 = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${((h24 + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h24 >= 12 ? 'PM' : 'AM'}`;
}

function canonical(refs: RefMap, ref: OpaqueRef): { kind: string; id: string } | null {
  return refs.toCanonical.get(ref) ?? null;
}

function finding(code: FindingCode, severity: Severity, refs: OpaqueRef[], basis: string, value: string, proposal: Proposal | null, day?: LocalDate): Finding {
  // A per-day finding with no refs (a nearly full day, pressure with nothing movable, no dinner) is keyed by its day, so two
  // such days in one week stay two findings instead of collapsing into one (Phase III, WP7).
  return { id: `${code}:${[...refs].sort().join('+')}${refs.length === 0 && day ? day : ''}`, code, severity, refs, basis, value, proposal };
}

const decide = (target: Proposal['target']): Proposal => ({ kind: 'decide_yourself', target, newTitle: null, existingMatch: null, requiresApproval: true });

const normalizeTitle = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** A capture is proposed only when nothing open already says the same thing; otherwise the proposal points at that row. */
export function captureOrExisting(state: AppState, title: string): Proposal {
  const wanted = normalizeTitle(title);
  const words = new Set(wanted.split(' ').filter((w) => w.length > 2));
  const similar = (other: string): boolean => {
    const theirs = normalizeTitle(other);
    if (theirs === wanted) return true;
    const shared = theirs.split(' ').filter((w) => w.length > 2 && words.has(w)).length;
    return words.size > 0 && shared / words.size >= 0.6;
  };
  const task = state.tasks.find((t) => t.status === 'open' && similar(t.title));
  if (task) return { kind: 'capture_needs_me', target: null, newTitle: null, existingMatch: { kind: 'task', id: task.id }, requiresApproval: true };
  const item = state.needsMe.find((n) => n.status === 'open' && similar(n.title));
  if (item) return { kind: 'capture_needs_me', target: null, newTitle: null, existingMatch: { kind: 'needsMe', id: item.id }, requiresApproval: true };
  return { kind: 'capture_needs_me', target: null, newTitle: title.slice(0, 200), existingMatch: null, requiresApproval: true };
}

export interface CrossModuleOutput {
  findings: Finding[];
  essential: OpaqueRef[];
  flexible: OpaqueRef[];
  unknowns: UnknownItem[];
  dayCapacity: Map<LocalDate, DayCapacity>;
}

export function reasonAcrossModules(state: AppState, packet: ContextPacket, refs: RefMap): CrossModuleOutput {
  const all: Finding[] = [];
  const unknowns: UnknownItem[] = [];
  const facts = packet.facts;
  const { horizon } = packet;
  const timedFacts = facts.filter((f) => (f.kind === 'event' || f.kind === 'external_event') && timed(f));

  // Per-day capacity, for day and week objectives. A month is about dates, not minutes.
  const dayCapacity = new Map<LocalDate, DayCapacity>();
  if (packet.objective !== 'month_ahead') {
    for (let d = horizon.start; d <= horizon.end; d = addDays(d, 1)) dayCapacity.set(d, dayCapacityFor(state, d, externalBusyFor(facts, d)));
  }

  // 1. Calendar × Kids × Work × Co-parenting — overlaps and coverage.
  for (let i = 0; i < timedFacts.length; i++) {
    for (let j = i + 1; j < timedFacts.length; j++) {
      const a = timedFacts[i];
      const b = timedFacts[j];
      const minutes = overlap(a, b);
      if (minutes <= 0) continue;
      const childSide = a.concerns?.startsWith('c') ? a : b.concerns?.startsWith('c') ? b : null;
      const other = childSide === a ? b : a;
      // Handed to someone else (asked, acknowledged or accepted): the overlap is only real if the handoff fails, and the
      // handoff's own finding says so. She said she is handling it herself: it is an ordinary fixed overlap below.
      const handedOff = childSide !== null && childSide.attributes.some((x) => /^handoff:(?:requested|acknowledged|accepted)\b/.test(x));
      const selfHandled = childSide !== null && childSide.attributes.includes('handled_by:self');
      if (handedOff && other.commitment === 'fixed') continue;
      if (childSide && other.commitment === 'fixed' && !selfHandled && other.concerns !== childSide.concerns) {
        unknowns.push({ ref: childSide.ref, code: 'who_is_handling' });
        const target = canonical(refs, childSide.ref);
        const helpers = state.people.filter((p) => p.status === 'active');
        all.push(
          finding(
            'child_coverage_gap',
            'essential',
            [childSide.ref, other.ref, childSide.concerns!],
            `[${childSide.ref}] for [${childSide.concerns}] (${clock(childSide.startMinutes!)}) overlaps [${other.ref}] (${clock(other.startMinutes!)}–${clock(other.endMinutes!)})${other.source === 'external_calendar' ? ' on your connected calendar' : ''} by ${minutes} minutes, and nobody is recorded as handling it.`,
            'Settling who takes it removes the biggest open question from the day.',
            helpers.length > 0 && target?.kind === 'event'
              ? { kind: 'ask_for_help', target: { kind: 'event', id: target.id }, newTitle: null, existingMatch: null, requiresApproval: true }
              : decide(target?.kind === 'event' ? { kind: 'event', id: target.id } : null)
          )
        );
        continue;
      }
      if (a.commitment === 'fixed' && b.commitment === 'fixed') {
        const external = a.source === 'external_calendar' || b.source === 'external_calendar';
        all.push(
          finding(
            external ? 'external_calendar_conflict' : 'fixed_overlap',
            external ? 'important' : 'essential',
            [a.ref, b.ref],
            `[${a.ref}] and [${b.ref}] are both fixed and overlap by ${minutes} minutes on ${a.date}.`,
            'Two fixed commitments cannot both happen as planned; deciding early avoids a scramble.',
            decide(null)
          )
        );
      }
    }
  }

  // 1b. Handoffs that are not settled.
  for (const f of facts) {
    const handoff = attr(f, 'handoff');
    if (handoff === null) continue;
    if (handoff === 'requested:unanswered' || handoff === 'declined' || handoff === 'returned') {
      const target = canonical(refs, f.ref);
      all.push(
        finding(
          'delegation_unconfirmed',
          'important',
          [f.ref, ...(attr(f, 'helper') ? [attr(f, 'helper')!] : [])],
          handoff === 'requested:unanswered'
            ? `[${f.ref}] was handed to ${attr(f, 'helper') ? `[${attr(f, 'helper')}]` : 'someone'}, and the answer is overdue.`
            : `[${f.ref}] came back to you (${handoff}).`,
          'Knowing whether it is covered matters more than anything else about it.',
          decide(target && (target.kind === 'task' || target.kind === 'event') ? { kind: target.kind, id: target.id } : null)
        )
      );
    }
  }

  // 2. Calendar × Daily Load × Meals — per day.
  for (const [date, cap] of dayCapacity) {
    if (cap.tightest && cap.tightestBufferMinutes !== null && cap.tier === 'overloaded' && cap.overlapCount === 0) {
      const before = refs.fromCanonical.get(`event:${cap.tightest.beforeEventId}`);
      const after = refs.fromCanonical.get(`event:${cap.tightest.afterEventId}`);
      if (before && after && cap.tightestBufferMinutes < cap.window.transitionBufferMinutes && cap.pressureMinutes <= 0) {
        all.push(
          finding(
            'transition_too_tight',
            'important',
            [before, after],
            `Between [${before}] and [${after}] there are ${cap.tightestBufferMinutes} minutes${cap.tightest.travelMinutesUsed > 0 ? ` after the ${cap.tightest.travelMinutesUsed} minutes of travel and preparation you entered` : ''}; your buffer is ${cap.window.transitionBufferMinutes}.`,
            'A realistic gap is what keeps one late finish from making everything after it late.',
            decide(null)
          )
        );
      }
    }
    if (cap.pressureMinutes > 0) {
      const dayTasks = facts.filter((f) => f.kind === 'task' && f.date === date);
      const candidates = dayTasks
        .filter((f) => f.commitment === 'flexible' && !(attr(f, 'due') !== null && attr(f, 'due')! <= date))
        .map((f) => ({ f, minutes: Number(attr(f, 'minutes') ?? 0) }))
        .filter((x) => x.minutes > 0)
        .sort((x, y) => y.minutes - x.minutes || x.f.ref.localeCompare(y.f.ref));
      const largest = candidates[0] ?? null;
      const target = largest ? canonical(refs, largest.f.ref) : null;
      all.push(
        finding(
          'capacity_pressure',
          'important',
          largest ? [largest.f.ref] : [],
          `On ${date} the planned work needs ${cap.neededMinutes} minutes and the open time left is ${cap.availableMinutes} minutes — ${cap.pressureMinutes} minutes more than fits${cap.window.userSet.length > 0 ? ' in the day you set' : ''}.${largest ? ` [${largest.f.ref}] is flexible and not due that day.` : ' Nothing on the list is both flexible and not due, so this is for you to decide.'}`,
          largest ? `Letting [${largest.f.ref}] go frees ${largest.minutes} minutes without touching anything fixed.` : 'Seeing the gap honestly is the first step to a manageable day.',
          largest && target?.kind === 'task'
            ? { kind: 'drop_task', target: { kind: 'task', id: target.id }, newTitle: null, existingMatch: null, requiresApproval: true }
            : decide(null),
          date
        )
      );
    }
    // Phase III (WP7): nearly or exactly full is ADVISORY — no proposal, no change to pressure or to what may be dropped.
    const band = utilisationBand(cap.neededMinutes, cap.availableMinutes);
    if (cap.pressureMinutes <= 0 && (band === 'nearly_full' || band === 'exactly_full')) {
      const percent = Math.round((100 * cap.neededMinutes) / cap.availableMinutes);
      all.push(
        finding(
          'day_nearly_full',
          'helpful',
          [],
          band === 'exactly_full'
            ? `On ${date} the planned work needs ${cap.neededMinutes} minutes and exactly that much open time is left — no minutes to spare.`
            : `On ${date} the planned work needs ${cap.neededMinutes} of the ${cap.availableMinutes} open minutes (${percent}%), leaving ${cap.availableMinutes - cap.neededMinutes} to spare.`,
          'Knowing there is little slack helps you protect it; nothing needs to change unless something new comes up.',
          decide(null),
          date
        )
      );
    }
    if (cap.tier === 'overloaded') {
      const meals = facts.filter((f) => f.kind === 'meal' && f.date === date);
      for (const meal of meals) {
        const prep = Number(attr(meal, 'prep') ?? 0);
        if (prep >= MEAL_HEAVY_PREP_MINUTES) {
          const target = canonical(refs, meal.ref);
          all.push(
            finding(
              'meal_on_heavy_day',
              'helpful',
              [meal.ref],
              `[${meal.ref}] needs ${prep} minutes of preparation on a day that is already over capacity.`,
              'A simpler meal that night is one fewer thing competing for the evening.',
              decide(target ? { kind: 'meal', id: target.id } : null)
            )
          );
        }
      }
      const usesMeals = state.meals.some((m) => m.status === 'active');
      const dinner = meals.some((m) => has(m, 'slot:dinner'));
      if (usesMeals && !dinner && (packet.objective === 'day_overload' || packet.objective === 'general')) {
        unknowns.push({ ref: null, code: 'meal_not_planned' });
        all.push(
          finding(
            'dinner_unplanned_on_heavy_day',
            'helpful',
            [],
            `No dinner is planned for ${date}, and the day is already over capacity.`,
            'Deciding dinner now, while it is easy, saves a decision at the most tired point of the day.',
            decide(null),
            date
          )
        );
      }
    }
  }

  // 3. Money × Life Admin × deadlines.
  if (packet.objective === 'week_ahead' || packet.objective === 'month_ahead') {
    for (const f of facts.filter((x) => x.kind === 'task')) {
      const due = attr(f, 'due');
      if (due === null || due < horizon.start || due > horizon.end) continue;
      const planned = attr(f, 'plan') !== 'unplanned';
      const daysLeft = daysBetween(packet.today, due);
      const heavy = dayCapacity.get(due)?.tier === 'overloaded';
      if (planned && !heavy) continue;
      if (daysLeft > 7 && !heavy) continue;
      all.push(
        finding(
          'deadline_unplanned',
          daysLeft <= 2 ? 'important' : 'helpful',
          [f.ref],
          `[${f.ref}] is due ${due} (${daysLeft} day${daysLeft === 1 ? '' : 's'} away)${planned ? ', and that day is already over capacity' : ' and has no time set aside'}.${attr(f, 'area') === 'money' ? ' It is a money item.' : ''}`,
          'Choosing when it happens now means it is not a surprise later.',
          decide(null)
        )
      );
    }
    for (const f of facts.filter((x) => x.kind === 'life_record' && has(x, 'no_open_task'))) {
      const date = f.date!;
      const daysLeft = daysBetween(packet.today, date);
      const local = refs.localLabels.get(f.ref) ?? f.label;
      all.push(
        finding(
          'admin_renewal_unplanned',
          daysLeft <= 14 ? 'important' : 'helpful',
          [f.ref],
          `[${f.ref}] has a date on ${date} (${daysLeft} days away) and no open task for it.`,
          'Renewals are easy early and expensive late.',
          captureOrExisting(state, `Renew ${local}`)
        )
      );
    }
  }

  // 3b. Several deadlines landing together (OD-LI-05): three or more open tasks due inside two consecutive days within the
  // next week, at least one with no time set aside. One finding for the cluster, not one per task.
  if (packet.objective === 'week_ahead' || packet.objective === 'month_ahead') {
    const due = facts
      .filter((x) => x.kind === 'task' && attr(x, 'due') !== null)
      .map((x) => ({ f: x, due: attr(x, 'due')! }))
      .filter((x) => x.due >= horizon.start && daysBetween(packet.today, x.due) <= 7)
      .sort((a, b) => a.due.localeCompare(b.due) || a.f.ref.localeCompare(b.f.ref));
    for (let i = 0; i < due.length; i++) {
      const until = addDays(due[i].due, 1);
      const group = due.filter((x) => x.due >= due[i].due && x.due <= until);
      if (group.length < 3 || !group.some((x) => attr(x.f, 'plan') === 'unplanned')) continue;
      const refsInGroup = group.slice(0, 6).map((x) => x.f.ref);
      // One finding for related facts (Phase III, WP7): the cluster absorbs the single-deadline findings of its members and keeps
      // their meaningful detail — which ones still have no time set aside — instead of saying each deadline twice.
      const unplannedInGroup = group.filter((x) => attr(x.f, 'plan') === 'unplanned').map((x) => x.f.ref);
      for (let k = all.length - 1; k >= 0; k--) if (all[k].code === 'deadline_unplanned' && refsInGroup.includes(all[k].refs[0])) all.splice(k, 1);
      all.push(
        finding(
          'deadline_cluster',
          'important',
          refsInGroup,
          `${group.length} things are due between ${due[i].due} and ${until}: ${refsInGroup.map((r) => `[${r}]`).join(', ')}; ${unplannedInGroup.map((r) => `[${r}]`).join(', ')} ${unplannedInGroup.length === 1 ? 'has' : 'have'} no time set aside.`,
          'Seeing them together now leaves room to choose the order, instead of meeting them all at once.',
          decide(null)
        )
      );
      break;
    }
  }

  // 4. Dependencies: due soon but still waiting on something.
  for (const f of facts.filter((x) => x.kind === 'task')) {
    const target = canonical(refs, f.ref);
    if (!target || !isBlocked(state, { kind: 'task', id: target.id })) continue;
    const due = attr(f, 'due');
    if (due !== null && daysBetween(packet.today, due) > 7) continue;
    all.push(
      finding(
        'dependency_unresolved',
        'important',
        [f.ref],
        `[${f.ref}]${due ? ` is due ${due} but` : ''} is still waiting on something it requires.`,
        'Unblocking the first step is the only way the rest can move.',
        decide({ kind: 'task', id: target.id })
      )
    );
  }

  // Rank, de-duplicate by id, and keep only the few that matter.
  const seen = new Set<string>();
  const ranked = all
    .filter((f) => (seen.has(f.id) ? false : (seen.add(f.id), true)))
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.id.localeCompare(b.id))
    .slice(0, LIMIT[packet.objective]);

  const firstDay = horizon.start;
  const essential: OpaqueRef[] = [];
  const flexible: OpaqueRef[] = [];
  for (const f of facts) {
    if (f.date !== firstDay || (f.kind !== 'event' && f.kind !== 'task' && f.kind !== 'external_event')) continue;
    const due = attr(f, 'due');
    if (f.commitment === 'fixed' || (due !== null && due <= firstDay)) essential.push(f.ref);
    else flexible.push(f.ref);
  }

  return { findings: ranked, essential, flexible, unknowns, dayCapacity };
}
