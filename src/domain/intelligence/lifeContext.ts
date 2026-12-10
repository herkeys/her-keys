import type { ExternalCalendarEvent } from '../../external/types';
import { categoryWithRole } from '../categories';
import { isActiveResponsibility } from '../foundation/responsibility';
import { addDays, epochMsOf, logicalDateAt, wallClockMinutesAt, type LocalDate } from '../logicalDay';
import { projectStateDay } from '../projectDay';
import type { AppState, CalendarEvent, Task } from '../state';
import { dayCapacityFor, type ExternalBusyBlock } from './capacity';
import type { ContextFact, ContextPacket, Exclusions, IntentReading, OpaqueRef, RefMap, UnknownItem } from './types';

/**
 * SHARED LIFE CONTEXT — a bounded, typed, account-scoped PROJECTION over existing state.
 *
 * It creates no record and stores nothing. It reads one household's AppState (which is already the signed-in account's
 * own state: the store refuses another account's household) and selects only what the request's objective needs:
 *
 *   day_overload / general  the day's events, tasks, meals, the children and helpers they concern, live handoffs
 *   week_ahead              the same across seven days, plus deadlines falling inside them
 *   month_ahead             deadlines, renewals and review dates over thirty days; fixed events only
 *
 * MINIMISATION, by construction rather than by filtering a full dump:
 *   - Identifiers are opaque per-request refs (`e1`, `c2`). Database ids, names of children and helpers, birth dates,
 *     notes, locations, reference numbers, amounts, private person notes, career and rebuild records never enter.
 *   - A child's or helper's name inside a title is replaced by their ref, so "Maya dentist" becomes "[c1] dentist".
 *   - Wellbeing and relationship items keep their time but lose their label ("Personal commitment").
 *   - Life records appear only for month_ahead, labelled by their broad kind, and only when a date falls in range.
 *   - Connected-calendar events are read-only busy time with a generic label; one already linked to (or identical to)
 *     a Her Keys event is dropped so nothing is counted twice and nothing is duplicated.
 * Every label that remains is her own text and is therefore UNTRUSTED: the provider contract fences it as data.
 */

export const CONTEXT_CAPS = { events: 30, tasks: 30, meals: 14, responsibilities: 12, lifeRecords: 8, external: 20, goals: 5 } as const;

const PRIVATE_ROLES = new Set(['wellbeing', 'relationships']);

interface Builder {
  facts: ContextFact[];
  unknowns: UnknownItem[];
  exclusions: Exclusions;
  refs: RefMap;
  counters: Record<string, number>;
}

const PREFIX: Record<ContextFact['kind'], string> = {
  event: 'e', task: 't', meal: 'm', child: 'c', person: 'p', responsibility: 'r', life_record: 'l', external_event: 'x', goal: 'g',
};

function refFor(b: Builder, kind: ContextFact['kind'], canonicalKind: string, id: string, localLabel: string): OpaqueRef {
  const key = `${canonicalKind}:${id}`;
  const existing = b.refs.fromCanonical.get(key);
  if (existing) return existing;
  const prefix = PREFIX[kind];
  b.counters[prefix] = (b.counters[prefix] ?? 0) + 1;
  const ref = `${prefix}${b.counters[prefix]}`;
  b.refs.fromCanonical.set(key, ref);
  b.refs.toCanonical.set(ref, { kind: canonicalKind, id });
  b.refs.localLabels.set(ref, localLabel);
  return ref;
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replace any child or helper name inside her text with their opaque ref, and strip anything that is not plain text. */
function minimiseLabel(state: AppState, b: Builder, text: string): string {
  let out = text.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, ' ');
  for (const child of state.children) {
    const re = new RegExp(`\\b${escapeRegExp(child.displayName)}(?:'s|’s)?\\b`, 'gi');
    if (re.test(out)) out = out.replace(re, `[${refFor(b, 'child', 'child', child.id, child.displayName)}]`);
  }
  for (const person of state.people) {
    const re = new RegExp(`\\b${escapeRegExp(person.displayName)}(?:'s|’s)?\\b`, 'gi');
    if (re.test(out)) out = out.replace(re, `[${refFor(b, 'person', 'person', person.id, person.displayName)}]`);
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, 120);
}

function concernsRef(state: AppState, b: Builder, subjectMemberId: string | null): OpaqueRef | null {
  if (subjectMemberId === null) return null;
  const child = state.children.find((c) => c.id === subjectMemberId);
  return child ? refFor(b, 'child', 'child', child.id, child.displayName) : null;
}

function isPrivateCategory(state: AppState, categoryId: string | null): boolean {
  if (categoryId === null) return false;
  const category = state.categories.find((c) => c.id === categoryId);
  return category?.systemRole != null && PRIVATE_ROLES.has(category.systemRole);
}

function labelFor(state: AppState, b: Builder, title: string, categoryId: string | null): string {
  if (isPrivateCategory(state, categoryId)) {
    b.exclusions.sensitiveFieldsWithheld += 1;
    return 'Personal commitment';
  }
  return minimiseLabel(state, b, title);
}

function roleOf(state: AppState, categoryId: string | null): string | null {
  if (categoryId === null) return null;
  return state.categories.find((c) => c.id === categoryId)?.systemRole ?? null;
}

function responsibilityAttributes(state: AppState, b: Builder, kind: 'task' | 'event', id: string, nowMs: number): { attrs: string[]; holder: OpaqueRef | null } {
  const r = state.responsibilities.find((x) => x.about.kind === kind && x.about.id === id && isActiveResponsibility(x));
  if (!r) return { attrs: [], holder: null };
  const attrs: string[] = [];
  let holder: OpaqueRef | null = null;
  if (r.responsibleKind === 'person' && r.responsiblePersonId) {
    const person = state.people.find((p) => p.id === r.responsiblePersonId);
    if (person) holder = refFor(b, 'person', 'person', person.id, person.displayName);
  }
  if (r.responsibleKind === 'self') attrs.push('handled_by:self');
  else {
    const overdueAck = r.state === 'requested' && r.ackDueAt !== null && Date.parse(r.ackDueAt) < nowMs;
    attrs.push(`handoff:${r.state}${overdueAck ? ':unanswered' : ''}`);
    if (holder) attrs.push(`helper:${holder}`);
    if (r.stillNeedsMe) attrs.push('still_needs_her');
  }
  return { attrs, holder };
}

function addEventFact(state: AppState, b: Builder, event: CalendarEvent, date: LocalDate, start: number, end: number, nowMs: number): void {
  const role = roleOf(state, event.categoryId);
  const ref = refFor(b, 'event', 'event', event.id, event.title);
  if (b.facts.some((f) => f.ref === ref && f.date === date)) return;
  const attrs: string[] = [];
  if (role) attrs.push(`area:${role}`);
  if (role === 'coparenting') attrs.push('handoff_event');
  if (event.travelMinutesBefore !== null) attrs.push(`travel_before:${event.travelMinutesBefore}`);
  if (event.travelMinutesAfter !== null) attrs.push(`travel_after:${event.travelMinutesAfter}`);
  if (event.preparationMinutes !== null) attrs.push(`prep:${event.preparationMinutes}`);
  if (event.location !== null && event.travelMinutesBefore === null) b.unknowns.push({ ref, code: 'travel_unknown' });
  if (event.location !== null || event.notes !== null) b.exclusions.sensitiveFieldsWithheld += 1;
  const resp = responsibilityAttributes(state, b, 'event', event.id, nowMs);
  attrs.push(...resp.attrs);
  b.facts.push({
    ref,
    kind: 'event',
    label: labelFor(state, b, event.title, event.categoryId),
    date,
    startMinutes: start,
    endMinutes: end,
    commitment: event.commitment,
    concerns: concernsRef(state, b, event.subjectMemberId),
    attributes: attrs,
    source: 'her_keys',
    confidence: 'established',
    asOf: event.updatedAt ?? event.createdAt,
  });
}

function addTaskFact(state: AppState, b: Builder, task: Task, date: LocalDate | null, startMinutes: number | null, nowMs: number): void {
  const ref = refFor(b, 'task', 'task', task.id, task.title);
  if (b.facts.some((f) => f.ref === ref)) return;
  const role = roleOf(state, task.categoryId);
  const attrs: string[] = [`minutes:${task.durationMinutes}`, `plan:${task.plan.kind}`];
  if (role) attrs.push(`area:${role}`);
  if (task.dueDate !== null) attrs.push(`due:${task.dueDate}`);
  if (role === 'money' && task.value !== null) attrs.push(`money:${task.value.direction}`);
  if (task.value !== null) b.exclusions.sensitiveFieldsWithheld += 1;
  if (task.notes !== null) b.exclusions.sensitiveFieldsWithheld += 1;
  if (task.consequence !== null) attrs.push(`consequence:${task.consequence}`);
  if (task.durationSource === 'default') b.unknowns.push({ ref, code: 'duration_default' });
  else if (task.durationSource === null) b.unknowns.push({ ref, code: 'duration_unknown_origin' });
  attrs.push(...responsibilityAttributes(state, b, 'task', task.id, nowMs).attrs);
  b.facts.push({
    ref,
    kind: 'task',
    label: labelFor(state, b, task.title, task.categoryId),
    date,
    startMinutes,
    endMinutes: startMinutes === null ? null : startMinutes + task.durationMinutes,
    commitment: task.commitment,
    concerns: concernsRef(state, b, task.subjectMemberId),
    attributes: attrs,
    source: 'her_keys',
    confidence: 'established',
    asOf: task.updatedAt ?? task.createdAt,
  });
}

function datesOf(start: LocalDate, end: LocalDate): LocalDate[] {
  const out: LocalDate[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

export interface SelectOptions {
  nowMs: number;
  /** Events the app already fetched from a connected calendar. Read-only; never written anywhere. */
  externalEvents?: readonly ExternalCalendarEvent[] | null;
}

export interface SelectedContext {
  packet: ContextPacket;
  refs: RefMap;
}

export function selectLifeContext(state: AppState, intent: IntentReading, options: SelectOptions): SelectedContext {
  const tz = state.user.timezone;
  const today = logicalDateAt(options.nowMs, tz);
  const b: Builder = {
    facts: [],
    unknowns: [],
    exclusions: { outsideHorizon: 0, overCap: 0, privateScope: 0, sensitiveFieldsWithheld: 0, duplicateExternal: 0 },
    refs: { toCanonical: new Map(), fromCanonical: new Map(), localLabels: new Map() },
    counters: {},
  };
  const { horizon, objective } = intent;
  const dates = datesOf(horizon.start, horizon.end);
  const monthMode = objective === 'month_ahead';
  const eventById = new Map(state.events.map((e) => [e.id, e]));
  const taskById = new Map(state.tasks.map((t) => [t.id, t]));

  // --- events and day tasks, in date order, capped
  let eventCount = 0;
  let taskCount = 0;
  for (const date of dates) {
    const day = projectStateDay(state, date);
    for (const item of [...day.events].sort((a, c) => a.startMinutes - c.startMinutes || a.id.localeCompare(c.id))) {
      const event = eventById.get(item.id);
      if (!event) continue;
      if (monthMode && event.commitment !== 'fixed') continue;
      if (eventCount >= CONTEXT_CAPS.events) { b.exclusions.overCap += 1; continue; }
      const before = b.facts.length;
      addEventFact(state, b, event, date, item.startMinutes, item.endMinutes, options.nowMs);
      if (b.facts.length > before) eventCount += 1;
    }
    if (monthMode) continue;
    for (const item of day.tasks) {
      const task = taskById.get(item.id);
      if (!task) continue;
      if (taskCount >= CONTEXT_CAPS.tasks) { b.exclusions.overCap += 1; continue; }
      const before = b.facts.length;
      addTaskFact(state, b, task, date, item.scheduledStartMinutes ?? null, options.nowMs);
      if (b.facts.length > before) taskCount += 1;
    }
  }

  // --- deadlines inside the horizon (week and month): open tasks due in range, nearest first
  if (objective === 'week_ahead' || monthMode) {
    const due = state.tasks
      .filter((t) => t.status === 'open' && t.dueDate !== null && t.dueDate >= horizon.start && t.dueDate <= horizon.end)
      .sort((a, c) => (a.dueDate! < c.dueDate! ? -1 : a.dueDate! > c.dueDate! ? 1 : a.id.localeCompare(c.id)));
    for (const task of due) {
      if (taskCount >= CONTEXT_CAPS.tasks) { b.exclusions.overCap += 1; continue; }
      const before = b.facts.length;
      addTaskFact(state, b, task, task.dueDate, null, options.nowMs);
      if (b.facts.length > before) taskCount += 1;
    }
  }

  // --- meals: planned dinners and other meals on the horizon's days (not for month: too granular)
  if (!monthMode) {
    const meals = state.meals
      .filter((m) => m.status === 'active' && m.date >= horizon.start && m.date <= horizon.end)
      .sort((a, c) => (a.date < c.date ? -1 : a.date > c.date ? 1 : a.id.localeCompare(c.id)));
    for (const meal of meals.slice(0, CONTEXT_CAPS.meals)) {
      const ref = refFor(b, 'meal', 'meal', meal.id, meal.title);
      const attrs = [`slot:${meal.slot}`];
      if (meal.prepMinutes !== null) attrs.push(`prep:${meal.prepMinutes}`);
      else b.unknowns.push({ ref, code: 'meal_prep_unknown' });
      if (meal.energyDemand !== null) attrs.push(`energy:${meal.energyDemand}`);
      b.facts.push({
        ref, kind: 'meal', label: minimiseLabel(state, b, meal.title), date: meal.date, startMinutes: null, endMinutes: null,
        commitment: null, concerns: null, attributes: attrs, source: 'her_keys', confidence: 'established', asOf: null,
      });
    }
    b.exclusions.overCap += Math.max(0, meals.length - CONTEXT_CAPS.meals);
  }

  // --- life records: month only, by broad kind, only when one of its dates is in range
  if (monthMode) {
    const records = state.lifeRecords
      .filter((r) => r.status === 'active')
      .map((r) => ({ r, date: [r.renewBy, r.expiresOn, r.reviewOn].filter((d): d is string => d !== null && d >= horizon.start && d <= horizon.end).sort()[0] ?? null }))
      .filter((x) => x.date !== null)
      .sort((a, c) => (a.date! < c.date! ? -1 : 1));
    for (const { r, date } of records.slice(0, CONTEXT_CAPS.lifeRecords)) {
      const ref = refFor(b, 'life_record', 'lifeRecord', r.id, r.title);
      const attrs: string[] = [];
      if (r.renewBy !== null) attrs.push(`renew_by:${r.renewBy}`);
      if (r.expiresOn !== null) attrs.push(`expires:${r.expiresOn}`);
      if (r.reviewOn !== null) attrs.push(`review_on:${r.reviewOn}`);
      const linked = state.lifeRecordLinks.some((l) => l.lifeRecordId === r.id && taskById.get(l.taskId)?.status === 'open');
      attrs.push(linked ? 'has_open_task' : 'no_open_task');
      b.exclusions.sensitiveFieldsWithheld += [r.referenceNumber, r.note, r.locationHint, r.issuerName].filter((v) => v !== null).length;
      b.facts.push({
        ref, kind: 'life_record', label: r.typeName !== null ? minimiseLabel(state, b, r.typeName) : r.kind, date, startMinutes: null, endMinutes: null,
        commitment: null, concerns: concernsRef(state, b, r.subjectMemberId), attributes: attrs, source: 'her_keys', confidence: 'established', asOf: r.updatedAt,
      });
    }
    b.exclusions.overCap += Math.max(0, records.length - CONTEXT_CAPS.lifeRecords);
    for (const goal of state.goals.filter((g) => g.status === 'active' && g.targetDate !== null && g.targetDate >= horizon.start && g.targetDate <= horizon.end).slice(0, CONTEXT_CAPS.goals)) {
      const ref = refFor(b, 'goal', 'goal', goal.id, goal.title);
      b.facts.push({
        ref, kind: 'goal', label: labelFor(state, b, goal.title, goal.categoryId), date: goal.targetDate, startMinutes: null, endMinutes: null,
        commitment: null, concerns: null, attributes: ['target_date'], source: 'her_keys', confidence: 'established', asOf: goal.updatedAt,
      });
    }
  } else {
    b.exclusions.privateScope += state.lifeRecords.length + state.personContexts.length + state.rebuildFocuses.length + state.careerOpportunities.length;
  }

  // --- connected calendar: read-only busy time, deduplicated against Her Keys events
  const external = options.externalEvents ?? null;
  if (external === null) {
    if (!monthMode) b.unknowns.push({ ref: null, code: 'external_calendar_unavailable' });
  } else {
    const linkedIds = new Set(state.externalReferences.filter((r) => r.linked !== null && r.linked.kind === 'event').map((r) => r.externalObjectId));
    let externalCount = 0;
    for (const x of external) {
      if (x.startsAt === null || x.endsAt === null || x.status === 'cancelled' || x.transparency === 'transparent') continue;
      const start = Date.parse(x.startsAt);
      const end = Date.parse(x.endsAt);
      const date = logicalDateAt(start, tz);
      if (date < horizon.start || date > horizon.end) { b.exclusions.outsideHorizon += 1; continue; }
      const sameAsCanonical = state.events.some(
        (e) => e.status === 'active' && epochMsOf(e.startsAt) === start && e.title.trim().toLowerCase() === x.title.trim().toLowerCase()
      );
      if (linkedIds.has(x.sourceEventId) || sameAsCanonical) { b.exclusions.duplicateExternal += 1; continue; }
      if (externalCount >= CONTEXT_CAPS.external) { b.exclusions.overCap += 1; continue; }
      externalCount += 1;
      if (x.location !== null) b.exclusions.sensitiveFieldsWithheld += 1;
      const ref = refFor(b, 'external_event', 'external', x.sourceEventId, x.title);
      b.facts.push({
        ref, kind: 'external_event', label: 'Connected calendar event', date,
        startMinutes: wallClockMinutesAt(start, tz), endMinutes: logicalDateAt(end, tz) === date ? wallClockMinutesAt(end, tz) : 24 * 60,
        commitment: 'fixed', concerns: null, attributes: ['read_only'], source: 'external_calendar', confidence: 'likely', asOf: x.lastSyncedAt,
      });
    }
  }

  // --- the children and helpers the selected facts mention, as bare refs: a role, never a name, age or note
  for (const [ref, target] of b.refs.toCanonical) {
    if (target.kind === 'child') {
      b.facts.push({ ref, kind: 'child', label: 'child', date: null, startMinutes: null, endMinutes: null, commitment: null, concerns: null, attributes: [], source: 'her_keys', confidence: 'established', asOf: null });
    } else if (target.kind === 'person') {
      const person = state.people.find((p) => p.id === target.id);
      b.facts.push({
        ref, kind: 'person', label: person?.relationship ?? 'other', date: null, startMinutes: null, endMinutes: null, commitment: null, concerns: null,
        attributes: person?.status === 'active' ? ['active'] : ['archived'], source: 'her_keys', confidence: 'established', asOf: null,
      });
    }
  }

  const firstDay = dates[0];
  const capacity = dayCapacityFor(state, firstDay, externalBusyFor(b.facts, firstDay));
  if (capacity.window.userSet.length === 0) b.unknowns.push({ ref: null, code: 'capacity_default' });

  const packet: ContextPacket = {
    version: 'life-context-v1',
    objective,
    horizon,
    today,
    facts: b.facts,
    unknowns: b.unknowns,
    exclusions: b.exclusions,
    capacity: {
      window: capacity.window,
      availableMinutes: capacity.availableMinutes,
      neededMinutes: capacity.neededMinutes,
      pressureMinutes: capacity.pressureMinutes,
      tightestBufferMinutes: capacity.tightestBufferMinutes,
      tier: capacity.tier,
      observed: capacity.observed,
    },
  };
  return { packet, refs: b.refs };
}

export function externalBusyFor(facts: readonly ContextFact[], date: LocalDate): ExternalBusyBlock[] {
  return facts
    .filter((f) => f.kind === 'external_event' && f.date === date && f.startMinutes !== null && f.endMinutes !== null)
    .map((f) => ({ startMinutes: f.startMinutes!, endMinutes: f.endMinutes! }));
}

/** Money is only ever identified by its category role; never by an amount. Exposed for the cross-module engine. */
export const moneyCategoryIdOf = (state: AppState): string | null => categoryWithRole(state, 'money')?.id ?? null;
