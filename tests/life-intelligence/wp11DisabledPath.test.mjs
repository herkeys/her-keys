/**
 * Life Intelligence Phase III · WP11 — the DISABLED PATH for existing users (management direction).
 *
 * WP2 made the shared Daily Load consumers read her stored capacity profile and meal effort. The presentation flag alone did not
 * isolate that. Since WP11 every shared consumer reads `sharedDailyLoadOptions` / `sharedCapacityWindow`, which are the pre-WP2
 * inputs unless Life Intelligence is ACTIVE (fictional demo household AND flag "1").
 *
 * The household here is the populated demo household relabelled as a REAL one ("empty" origin) that has STORED settings: a
 * capacity window, a buffer, a work window, a preferred load, weekday capacity, and meal prep + cleanup minutes. Every shared
 * consumer must answer exactly as it does for the same household with nothing stored, and exactly as the pre-WP2 call did.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { materializeDemoState } from '../../src/data/seed/demoHousehold.ts';
import { dailyLoadFor, personalCapacityActive, sharedCapacityWindow, sharedDailyLoadOptions } from '../../src/domain/dailyLoadContext.ts';
import { todaysIssues } from '../../src/domain/dailyLoadDecisions.ts';
import { assessDailyLoadIssues } from '../../src/domain/dailyLoadIssues.ts';
import { issueDropProposal } from '../../src/domain/intelligence/approvals.ts';
import { loadTierForDay } from '../../src/domain/loadTier.ts';
import { addDays } from '../../src/domain/logicalDay.ts';
import { reviewDay, dayCapacity } from '../../src/domain/premium/dailyLoadReview.ts';
import { projectStateDay } from '../../src/domain/projectDay.ts';
import { setCapacity } from '../../src/domain/structure.ts';
import { tomorrowPreview } from '../../src/domain/tomorrowPreview.ts';
import { projectCalendarDay } from '../../src/features/calendar/model/projectCalendar.ts';
import { computeDailyLoad } from '../../src/features/daily-load/computeDailyLoad.ts';
import { upcomingSection } from '../../src/features/today/model/upcoming.ts';
import { DAY, NOW, TZ, makeCtx } from './scenarios.mjs';

const FLAG = 'EXPO_PUBLIC_HERKEYS_LIFE_INTELLIGENCE';
const withFlag = (value, fn) => {
  const before = process.env[FLAG];
  if (value === undefined) delete process.env[FLAG]; else process.env[FLAG] = value;
  try { return fn(); } finally { if (before === undefined) delete process.env[FLAG]; else process.env[FLAG] = before; }
};

/** A real household (origin "empty") with every WP2/WP9 setting stored. */
function storedHousehold() {
  const demo = materializeDemoState({ anchorDate: DAY, timeZone: TZ });
  let s = { ...demo, origin: 'empty' };
  s = setCapacity(s, makeCtx(), { dayStartMinutes: 8 * 60, dayEndMinutes: 18 * 60, transitionBufferMinutes: 15 });
  s = { ...s, capacity: { ...s.capacity, workStartMinutes: 9 * 60, workEndMinutes: 17 * 60, preferredDailyLoadMinutes: 240, weekdayCapacityMinutes: [120, 300, 300, 300, 300, 200, 120] } };
  s = { ...s, meals: s.meals.map((m) => ({ ...m, prepMinutes: 90, cleanupMinutes: 30, effortSource: 'user' })) };
  return s;
}
/** The same household with nothing stored: what the pre-WP2 code effectively saw (it never read these fields). */
const nothingStored = (s) => ({ ...s, capacity: null, meals: s.meals.map((m) => ({ ...m, prepMinutes: null, cleanupMinutes: null, effortSource: null })) });
/** The literal pre-WP2 call shape: no options at all. */
const preWp2Issues = (state, date) => {
  const day = projectStateDay(state, date);
  return assessDailyLoadIssues(day.events, day.tasks, computeDailyLoad(day.events, day.tasks));
};

const DATES = Array.from({ length: 14 }, (_, i) => addDays(DAY, i - 3));
const consumers = {
  todaysIssues: (s, d) => todaysIssues(s, d),
  dailyLoadFor: (s, d) => dailyLoadFor(s, d).issues,
  loadTierForDay: (s, d) => loadTierForDay(s, d),
  premiumDayCapacity: (s, d) => dayCapacity(s, d),
  premiumReview: (s, d) => reviewDay(s, d),
  tomorrowPreview: (s, d) => tomorrowPreview(s, makeCtx(NOW, d)),
  upcoming: (s, d) => upcomingSection(s, NOW, d),
  calendar: (s, d) => projectCalendarDay({ state: s, date: d, today: DAY, nowMs: NOW }),
  dropOffer: (s, d) => s.tasks.map((t) => issueDropProposal(s, d, t.id, NOW, { accountId: null }) !== null),
};

describe('WP11 · disabled path: an existing household with stored capacity settings and meal effort', () => {
  for (const [label, flag, origin] of [
    ['flag unset, real household', undefined, 'empty'],
    ['flag "1" but a REAL household (never active)', '1', 'empty'],
    ['flag "0", real household', '0', 'empty'],
    ['demo household but flag unset', undefined, 'demo'],
  ]) {
    test(`${label}: every shared consumer equals "nothing stored" on 14 days`, () => {
      withFlag(flag, () => {
        const stored = { ...storedHousehold(), origin };
        const plain = nothingStored(stored);
        assert.equal(personalCapacityActive(stored), false);
        assert.deepEqual(sharedDailyLoadOptions(stored, DAY), {});
        assert.deepEqual(sharedCapacityWindow(stored), sharedCapacityWindow(plain));
        for (const [name, f] of Object.entries(consumers)) {
          for (const d of DATES) assert.deepEqual(f(stored, d), f(plain, d), `${name} ${d}`);
        }
      });
    });
  }

  test('and equals the literal pre-WP2 call (no options) for Today, the boundary and the tier', () => {
    withFlag(undefined, () => {
      const stored = storedHousehold();
      for (const d of DATES) {
        const before = preWp2Issues(stored, d);
        assert.deepEqual(todaysIssues(stored, d), before, d);
        assert.deepEqual(dailyLoadFor(stored, d).issues, before, d);
        assert.equal(loadTierForDay(stored, d), before.tier, d);
      }
    });
  });

  test('the stored settings are real inputs: the ENABLED path (demo + flag) does change verdicts, so the equality above is not vacuous', () => {
    withFlag('1', () => {
      const stored = { ...storedHousehold(), origin: 'demo' };
      const plain = nothingStored(stored);
      assert.equal(personalCapacityActive(stored), true);
      const differing = DATES.filter((d) => JSON.stringify(todaysIssues(stored, d)) !== JSON.stringify(todaysIssues(plain, d)));
      assert.ok(differing.length > 0, 'no day changed under the enabled path');
      assert.notDeepEqual(sharedCapacityWindow(stored), sharedCapacityWindow(plain));
    });
  });

  test('nothing in the disabled path writes: the stored settings survive untouched', () => {
    withFlag(undefined, () => {
      const stored = storedHousehold();
      const snapshot = JSON.stringify(stored);
      for (const f of Object.values(consumers)) for (const d of DATES.slice(0, 3)) f(stored, d);
      assert.equal(JSON.stringify(stored), snapshot);
    });
  });
});

describe('WP11 · the lab with the experiment OFF (the default)', () => {
  test('flag unset at build: the lab component renders nothing and computes nothing', async () => {
    const React = (await import('react')).default;
    const TestRenderer = (await import('react-test-renderer')).default;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const { LIFE_INTELLIGENCE_ON } = await import('../../src/features/life-intelligence/LifeInsightsCard.tsx');
    const { TodayLifeIntelligenceLab } = await import('../../src/features/life-intelligence/LifeIntelligenceLab.tsx');
    assert.equal(LIFE_INTELLIGENCE_ON, false);
    let r;
    // No AppStateProvider at all: if the lab tried to read the store it would throw. Off means it never gets that far.
    await TestRenderer.act(async () => { r = TestRenderer.create(React.createElement(TodayLifeIntelligenceLab)); });
    assert.equal(r.toJSON(), null);
    await TestRenderer.act(async () => r.unmount());
  });
});
