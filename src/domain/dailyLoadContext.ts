import { computeDailyLoad } from '../features/daily-load/computeDailyLoad';
import type { DailyLoadAssessment } from '../types';
import { assessDailyLoadIssues, type DailyLoadIssues, type DailyLoadOptions } from './dailyLoadIssues';
import { logicalDateAt, type LocalDate } from './logicalDay';
import { projectStateDay } from './projectDay';
import type { AppState, MealPlanEntry, Task } from './state';
import { capacityWindowFor } from './structure';

/**
 * WP2 / OD-LI-02. The ONE place Daily Load learns about the household: its capacity profile and the household work she entered
 * that is not a task. Every consumer of Daily Load that has canonical state (Today, the approval boundaries, the tier, the
 * preview, Premium review, Calendar) builds its options here, so there is one reasoning path, not one per screen.
 *
 *   - No capacity profile, no meal prep entered: the options are empty in effect, and every verdict is what it was before.
 *   - Meal preparation counts only when SHE entered minutes on the meal. Nothing is estimated.
 *   - No double counting: a meal's prep is NOT added when an open Meals task is already on that day's list. Meal tasks are not
 *     linked to meals (meals.ts), so Her Keys cannot know whether that task IS the prep; it counts the work once, as the task.
 *   - Cleanup time has no field. It is not invented (see the data-model change inventory for the proposed field).
 */

const isMealsCategory = (state: Pick<AppState, 'categories'>, categoryId: string): boolean =>
  state.categories.some((category) => category.id === categoryId && category.systemRole === 'meals');

function onDay(task: Task, date: LocalDate, timeZone: string): boolean {
  if (task.dueDate === date) return true;
  if (task.plan.kind === 'day') return task.plan.date === date;
  if (task.plan.kind === 'timed') return logicalDateAt(Date.parse(task.plan.startsAt), timeZone) === date;
  return false;
}

export interface MealWorkLine {
  mealId: string;
  prepMinutes: number | null;
  /** Why the meal's minutes were or were not counted. */
  counted: 'counted' | 'not_entered' | 'covered_by_meal_task';
}

/** The meal work on a day and how each meal was treated. Pure and deterministic. */
export function mealWorkFor(state: AppState, date: LocalDate): { minutes: number; lines: MealWorkLine[] } {
  const meals = state.meals.filter((meal: MealPlanEntry) => meal.date === date && meal.status === 'active');
  if (meals.length === 0) return { minutes: 0, lines: [] };
  const mealTaskOnDay = state.tasks.some(
    (task) => task.status === 'open' && isMealsCategory(state, task.categoryId) && onDay(task, date, state.user.timezone)
  );
  let minutes = 0;
  const lines = meals.map((meal): MealWorkLine => {
    const prep = meal.prepMinutes ?? null;
    if (prep === null || prep <= 0) return { mealId: meal.id, prepMinutes: prep, counted: 'not_entered' };
    if (mealTaskOnDay) return { mealId: meal.id, prepMinutes: prep, counted: 'covered_by_meal_task' };
    minutes += prep;
    return { mealId: meal.id, prepMinutes: prep, counted: 'counted' };
  });
  return { minutes, lines };
}

export function dailyLoadOptionsFor(state: AppState, date: LocalDate): DailyLoadOptions {
  return {
    window: capacityWindowFor(state),
    bufferSource: state.capacity?.transitionBufferMinutes != null ? 'her_setting' : 'default',
    householdWorkMinutes: mealWorkFor(state, date).minutes,
  };
}

/** Daily Load for one logical day of canonical state, with the household's own capacity. */
export function dailyLoadFor(state: AppState, date: LocalDate): { day: ReturnType<typeof projectStateDay>; assessment: DailyLoadAssessment; issues: DailyLoadIssues } {
  const day = projectStateDay(state, date);
  const assessment = computeDailyLoad(day.events, day.tasks);
  return { day, assessment, issues: assessDailyLoadIssues(day.events, day.tasks, assessment, dailyLoadOptionsFor(state, date)) };
}
