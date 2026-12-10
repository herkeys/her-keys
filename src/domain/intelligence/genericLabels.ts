import type { SystemRole } from '../schemaPrimitives';

/**
 * LOCALLY GENERATED GENERIC LABELS (Phase III, WP8 · LI-S03).
 *
 * A model never receives anything she typed: no task, appointment, meal, record or goal title. Each fact is described by a label
 * chosen from this FIXED vocabulary using structured fields only (kind, area, scope, slot, record kind). Her own words stay on the
 * device (`RefMap.localLabels`) and are put back only when an answer is rendered for her.
 *
 * This replaces trying to scrub free text. Regex screens on the server remain as defence in depth but are NOT anonymisation:
 * names in other languages, diagnoses, schools, third parties and confidential details cannot be found reliably by pattern.
 * The server accepts ONLY these strings (`_shared/lifeIntelligence/contract.ts` keeps an identical copy; a test holds them equal).
 */

type Area = SystemRole | 'private' | 'none';

export const EVENT_LABELS: Readonly<Record<Area | 'child', string>> = {
  child: 'Child’s plan', kids: 'Kids appointment', home: 'Household appointment', money: 'Money appointment', meals: 'Meal plan',
  work: 'Work commitment', coparenting: 'Co-parenting commitment', wellbeing: 'Personal commitment', relationships: 'Personal commitment',
  private: 'Personal commitment', none: 'Appointment',
};
export const TASK_LABELS: Readonly<Record<Area | 'child', string>> = {
  child: 'Child’s task', kids: 'Kids task', home: 'Household task', money: 'Money task', meals: 'Meals task', work: 'Work task',
  coparenting: 'Co-parenting task', wellbeing: 'Personal task', relationships: 'Personal task', private: 'Personal task', none: 'Task',
};
export const MEAL_LABELS: Readonly<Record<string, string>> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack', unspecified: 'Meal', other: 'Meal' };
export const RECORD_LABELS: Readonly<Record<string, string>> = {
  document: 'Document', credential: 'Credential', policy: 'Policy', registration: 'Registration', reference: 'Reference', other: 'Record',
};
export const GOAL_LABEL = 'Goal';

const areaOf = (role: string | null, isPrivate: boolean): Area => (isPrivate ? 'private' : role !== null && role in EVENT_LABELS ? (role as SystemRole) : 'none');

export function eventLabel(role: string | null, isPrivate: boolean, aboutChild: boolean): string {
  return aboutChild && !isPrivate ? EVENT_LABELS.child : EVENT_LABELS[areaOf(role, isPrivate)];
}
export function taskLabel(role: string | null, isPrivate: boolean, aboutChild: boolean): string {
  return aboutChild && !isPrivate ? TASK_LABELS.child : TASK_LABELS[areaOf(role, isPrivate)];
}
export const mealLabel = (slot: string): string => MEAL_LABELS[slot] ?? 'Meal';
export const recordLabel = (kind: string): string => RECORD_LABELS[kind] ?? 'Record';

/** Every label a request may carry, per fact kind (person labels are the fixed relationship vocabulary). */
export const ALLOWED_LABELS: Readonly<Record<string, readonly string[]>> = {
  event: [...new Set(Object.values(EVENT_LABELS))],
  task: [...new Set(Object.values(TASK_LABELS))],
  meal: [...new Set(Object.values(MEAL_LABELS))],
  life_record: [...new Set(Object.values(RECORD_LABELS))],
  goal: [GOAL_LABEL],
  child: ['child'],
  external_event: ['Connected calendar event'],
  person: ['co-parent', 'partner', 'grandparent', 'caregiver', 'neighbor', 'contractor', 'friend', 'other'],
};
