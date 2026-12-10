/**
 * Phase II · WP2 — cross-module intelligence data foundation. Fictional households only.
 *
 * Proves: one Daily Load implementation takes the household's capacity profile (and nothing changes without one); meal
 * preparation she entered counts once; connected-calendar commitments are normalized and de-duplicated; read-only busy time
 * reduces availability without becoming an overlap; several deadlines together become one finding.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { computeDailyLoad, shortfallReason } from '../../src/features/daily-load/computeDailyLoad.ts';
import { assessDailyLoadIssues, capacityArithmetic } from '../../src/domain/dailyLoadIssues.ts';
import { dailyLoadFor, dailyLoadOptionsFor, mealWorkFor } from '../../src/domain/dailyLoadContext.ts';
import { todaysIssues } from '../../src/domain/dailyLoadDecisions.ts';
import { loadTierForBuffer, loadTierForBufferWith } from '../../src/domain/loadThresholds.ts';
import { loadTierForDay } from '../../src/domain/loadTier.ts';
import { addDays } from '../../src/domain/logicalDay.ts';
import { projectStateDay } from '../../src/domain/projectDay.ts';
import { setCapacity } from '../../src/domain/structure.ts';
import { dayCapacityFor } from '../../src/domain/intelligence/capacity.ts';
import { normalizeExternalCommitments } from '../../src/domain/intelligence/commitments.ts';
import { reasonAboutLife } from '../../src/domain/intelligence/lifeReasoning.ts';
import { materializeDemoState } from '../../src/data/seed/demoHousehold.ts';
import { DAY, NOW, TZ, at, household, irregularSchedule } from './scenarios.mjs';

// Phase III WP11 (disclosed): these tests certify the ENABLED path, which since WP11 is only the fictional demo household with
// the experimental flag on. Every shared-path call below runs on(state); the disabled path is certified in wp11DisabledPath.
process.env.EXPO_PUBLIC_HERKEYS_LIFE_INTELLIGENCE = '1';
const on = (state) => ({ ...state, origin: 'demo' });
const plannedToday = { kind: 'day', date: DAY };
const baseline = (state, date) => {
  const day = projectStateDay(state, date);
  return assessDailyLoadIssues(day.events, day.tasks, computeDailyLoad(day.events, day.tasks));
};

describe('WP2 — capacity profile is an input to the one Daily Load reasoning', () => {
  test('with no profile and no meal prep, every demo day is identical to the pre-Phase-II verdict (tier, primary, arithmetic)', () => {
    const demo = materializeDemoState({ anchorDate: DAY, timeZone: TZ });
    const plain = { ...demo, capacity: null, meals: demo.meals.map((m) => ({ ...m, prepMinutes: null })) };
    for (let i = -3; i <= 10; i++) {
      const date = addDays(DAY, i);
      const before = baseline(plain, date);
      const after = dailyLoadFor(on(plain), date).issues;
      assert.deepEqual(after, before, date);
      assert.equal(loadTierForDay(on(plain), date), before.tier, date);
    }
  });

  test('the tier helper is exactly the product rule at the default buffer', () => {
    for (let b = -30; b <= 120; b++) assert.equal(loadTierForBufferWith(b, 45), loadTierForBuffer(b), String(b));
  });

  test('her day window changes Today and the approval boundary the same way (one path)', () => {
    const h = household()
      .event('work', { title: 'Office', categoryId: 'cat-work', startsAt: at(9), endsAt: at(17) })
      .task('a', { title: 'Paint the fence', categoryId: 'cat-home', durationMinutes: 300, plan: plannedToday });
    assert.equal(todaysIssues(on(h.state), DAY).capacityPressure, null, 'default 06:00–22:00 leaves 480 minutes');
    const narrow = setCapacity(h.state, h.ctx, { dayStartMinutes: 7 * 60, dayEndMinutes: 19 * 60 });
    const issues = todaysIssues(on(narrow), DAY);
    assert.equal(issues.capacityPressure?.availableMinutes, 240);
    assert.equal(issues.capacityPressure?.pressureMinutes, 60);
    assert.equal(issues.capacityPressure?.largestTaskId, h.ids.a);
    assert.equal(dailyLoadFor(on(narrow), DAY).issues.tier, issues.tier);
  });

  test('a night-shift profile is open under her window and tight under the default', () => {
    assert.equal(todaysIssues(on(irregularSchedule({ withProfile: false }).state), DAY).tier, 'tight');
    assert.equal(todaysIssues(on(irregularSchedule({ withProfile: true }).state), DAY).tier, 'open');
  });

  test('her transition buffer is used and the copy names it as hers, never as a default', () => {
    const h = household()
      .event('a', { title: 'Meeting', categoryId: 'cat-work', startsAt: at(9), endsAt: at(10) })
      .event('b', { title: 'Pickup', categoryId: 'cat-kids', startsAt: at(10, 30), endsAt: at(11) });
    assert.equal(todaysIssues(on(h.state), DAY).tier, 'tight', '30 minutes against the default 45');
    const relaxed = setCapacity(h.state, h.ctx, { transitionBufferMinutes: 20 });
    assert.equal(todaysIssues(on(relaxed), DAY).tier, 'open');
    const careful = setCapacity(h.state, h.ctx, { transitionBufferMinutes: 60 });
    const issues = todaysIssues(on(careful), DAY);
    assert.equal(issues.transitionConflict?.requiredBufferMinutes, 60);
    assert.equal(dailyLoadOptionsFor(careful, DAY).bufferSource, 'her_setting');
    assert.match(shortfallReason(30, 60, 'her_setting'), /the 60 you set/);
    assert.match(shortfallReason(30), /45 Her Keys allows by default/);
  });
});

describe('WP2 — meal preparation and cleanup', () => {
  const heavy = () =>
    household()
      .event('work', { title: 'Work', categoryId: 'cat-work', startsAt: at(8), endsAt: at(20) })
      .task('a', { title: 'Tax forms', categoryId: 'cat-money', durationMinutes: 200, plan: plannedToday });

  test('prep she entered counts as demand and is never a drop candidate', () => {
    const plain = heavy();
    assert.equal(todaysIssues(on(plain.state), DAY).capacityPressure, null);
    const withMeal = plain.meal('m', { title: 'Lasagna', date: DAY, slot: 'dinner' }, 75);
    const pressure = todaysIssues(on(withMeal.state), DAY).capacityPressure;
    assert.equal(pressure?.neededMinutes, 275);
    assert.equal(pressure?.pressureMinutes, 35);
    assert.ok(pressure.candidates.every((c) => c.taskId !== withMeal.ids.m));
  });

  test('no prep entered: nothing is estimated', () => {
    const h = heavy().meal('m', { title: 'Tacos', date: DAY, slot: 'dinner' });
    assert.deepEqual(mealWorkFor(h.state, DAY), { minutes: 0, lines: [{ mealId: h.ids.m, prepMinutes: null, counted: 'not_entered', unlinkedMealTaskOnDay: false, cleanupMinutes: null }] }); // Phase III WP9: the line also reports cleanup (none entered)
  });

  // Phase III WP7 (management direction): an UNLINKED Meals task no longer hides every meal's prep — see wp7Refinement for that
  // case. No double counting still holds wherever the association is explicit: the linked task carries the work, once.
  test('no double counting: a Meals task LINKED to the meal carries the work, the meal prep is not added again', () => {
    const h = heavy()
      .meal('m', { title: 'Lasagna', date: DAY, slot: 'dinner' }, 75)
      .task('cook', { title: 'Make lasagna', categoryId: 'cat-meals', durationMinutes: 30, plan: plannedToday })
      .do((s, c, ids) => ({ ...s, meals: s.meals.map((m) => (m.id === ids.m ? { ...m, prepTaskId: ids.cook } : m)) }));
    const work = mealWorkFor(h.state, DAY);
    assert.equal(work.minutes, 0);
    assert.equal(work.lines[0].counted, 'covered_by_meal_task');
    assert.equal(todaysIssues(on(h.state), DAY).capacityPressure, null, '200 + 30 fits in 240');
  });

  test('archived meals and other days do not count', () => {
    const h = heavy().meal('m', { title: 'Soup', date: addDays(DAY, 1), slot: 'dinner' }, 90);
    assert.equal(mealWorkFor(h.state, DAY).minutes, 0);
    const archived = { ...h.state, meals: h.state.meals.map((m) => ({ ...m, date: DAY, status: 'archived' })) };
    assert.equal(mealWorkFor(archived, DAY).minutes, 0);
  });
});

describe('WP2 — one capacity arithmetic', () => {
  test('the intelligence layer and Daily Load compute the same numbers', () => {
    const h = household()
      .event('work', { title: 'Work', categoryId: 'cat-work', startsAt: at(8), endsAt: at(18) })
      .task('a', { title: 'Report', categoryId: 'cat-work', durationMinutes: 300, plan: plannedToday })
      .meal('m', { title: 'Stew', date: DAY, slot: 'dinner' }, 60);
    const day = projectStateDay(h.state, DAY);
    const shared = capacityArithmetic(day.events, day.tasks, dailyLoadOptionsFor(h.state, DAY));
    const intel = dayCapacityFor(h.state, DAY);
    assert.equal(intel.availableMinutes, shared.availableMinutes);
    assert.equal(intel.neededMinutes, shared.neededMinutes);
    assert.equal(intel.tier, todaysIssues(on(h.state), DAY).tier);
  });

  test('read-only busy time reduces availability and is never an overlap or a candidate', () => {
    const h = household()
      .event('work', { title: 'Work', categoryId: 'cat-work', startsAt: at(9), endsAt: at(12) })
      .task('a', { title: 'Errands', categoryId: 'cat-home', durationMinutes: 600, plan: plannedToday });
    const day = projectStateDay(h.state, DAY);
    const busy = [{ startMinutes: 11 * 60, endMinutes: 14 * 60 }];
    const without = capacityArithmetic(day.events, day.tasks, {});
    const withBusy = capacityArithmetic(day.events, day.tasks, { readOnlyBusy: busy });
    assert.equal(without.availableMinutes - withBusy.availableMinutes, 120, 'only the two hours not already covered by work');
    const issues = assessDailyLoadIssues(day.events, day.tasks, computeDailyLoad(day.events, day.tasks), { readOnlyBusy: busy });
    assert.equal(issues.overlaps.length, 0);
  });
});

describe('WP2 — calendar commitment normalization', () => {
  const ext = (id, title, startsAt, endsAt, extra = {}) => ({
    provider: 'google', readOnly: true, sourceCalendarId: extra.cal ?? 'work', sourceCalendarSummary: 'Work', sourceEventId: id, sourceUpdatedAt: null,
    lastSyncedAt: at(9), title, startsAt, startDate: null, endsAt, endDate: null, status: 'confirmed', transparency: 'opaque', visibility: null,
    location: null, htmlLink: null, eventType: 'default', ...extra,
  });
  const h = household().event('dinner', { title: 'Family dinner', categoryId: 'cat-home', startsAt: at(18), endsAt: at(19) });
  const state = { ...h.state, externalReferences: [{ externalObjectId: 'linked-1', linked: { kind: 'event', id: h.ids.dinner } }] };
  const horizon = { start: DAY, end: DAY };

  test('each kind of duplicate and non-busy event is excluded and counted', () => {
    const report = normalizeExternalCommitments(state, [
      ext('linked-1', 'Something else', at(7), at(8)),
      ext('same', '  family   DINNER ', at(18), at(19)),
      ext('a', 'Vendor sync', at(13), at(14)),
      ext('a2', 'Vendor sync', at(13), at(14), { cal: 'personal' }),
      ext('c', 'Cancelled thing', at(15), at(16), { status: 'cancelled' }),
      ext('f', 'Focus time', at(16), at(17), { transparency: 'transparent' }),
      ext('d', 'Holiday', null, null, { startDate: DAY, endDate: addDays(DAY, 1) }),
      ext('t', 'Tomorrow', at(9, 0, 17), at(10, 0, 17)),
    ], horizon);
    assert.deepEqual(report.commitments.map((c) => c.sourceEventId), ['a']);
    assert.equal(report.duplicateOfHerKeys, 2);
    assert.equal(report.duplicateAcrossCalendars, 1);
    assert.equal(report.cancelled, 1);
    assert.equal(report.free, 1);
    assert.equal(report.allDay, 1);
    assert.equal(report.outsideHorizon, 1);
  });

  test('an event past midnight is clipped to her day; order is deterministic', () => {
    const report = normalizeExternalCommitments(state, [ext('z', 'Late', at(23), at(1, 0, 17)), ext('b', 'Early', at(6), at(7))], horizon);
    assert.deepEqual(report.commitments.map((c) => [c.sourceEventId, c.startMinutes, c.endMinutes]), [['b', 360, 420], ['z', 1380, 1440]]);
  });

  test('the connected calendar never changes canonical state', async () => {
    const before = JSON.stringify(state);
    await reasonAboutLife(state, 'How is today?', { nowMs: NOW, aiConsent: false, externalEvents: [ext('a', 'Vendor sync', at(18, 30), at(19))] });
    assert.equal(JSON.stringify(state), before);
  });
});

describe('WP2 — several deadlines together', () => {
  test('three open tasks due within two days, one unplanned, give one cluster finding', async () => {
    const h = household()
      .task('a', { title: 'Renew library books', categoryId: 'cat-home', durationMinutes: 10, dueDate: '2026-09-18' })
      .task('b', { title: 'Send RSVP', categoryId: 'cat-home', durationMinutes: 10, dueDate: '2026-09-18' })
      .task('c', { title: 'Submit timesheet', categoryId: 'cat-work', durationMinutes: 15, dueDate: '2026-09-19' });
    const out = await reasonAboutLife(h.state, 'What does this week look like?', { nowMs: NOW, aiConsent: false });
    const clusters = out.result.findings.filter((f) => f.code === 'deadline_cluster');
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0].refs.length, 3);
    assert.equal(clusters[0].proposal?.kind, 'decide_yourself');
  });

  test('no cluster when every one already has time set aside, or when they are spread out', async () => {
    const planned = household()
      .task('a', { title: 'One', categoryId: 'cat-home', durationMinutes: 10, dueDate: '2026-09-18', plan: { kind: 'day', date: '2026-09-17' } })
      .task('b', { title: 'Two', categoryId: 'cat-home', durationMinutes: 10, dueDate: '2026-09-18', plan: { kind: 'day', date: '2026-09-17' } })
      .task('c', { title: 'Three', categoryId: 'cat-home', durationMinutes: 10, dueDate: '2026-09-19', plan: { kind: 'day', date: '2026-09-17' } });
    const spread = household()
      .task('a', { title: 'One', categoryId: 'cat-home', durationMinutes: 10, dueDate: '2026-09-17' })
      .task('b', { title: 'Two', categoryId: 'cat-home', durationMinutes: 10, dueDate: '2026-09-19' })
      .task('c', { title: 'Three', categoryId: 'cat-home', durationMinutes: 10, dueDate: '2026-09-21' });
    for (const h of [planned, spread]) {
      const out = await reasonAboutLife(h.state, 'What does this week look like?', { nowMs: NOW, aiConsent: false });
      assert.equal(out.result.findings.filter((f) => f.code === 'deadline_cluster').length, 0);
    }
  });
});
