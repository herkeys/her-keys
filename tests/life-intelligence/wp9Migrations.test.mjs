/**
 * Life Intelligence Phase III · WP9 durable data foundation: the two LOCAL additive migrations, held to the manifest, the sync
 * engine, replay of rows written before them, the durable pattern ledger and the one precedence rule. No network, no database
 * (the real-PostgreSQL half is supabase/tests/84-li03-capacity-pattern.sql and supabase/tests/li03-upgrade.mjs).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { appendObservation } from '../../src/domain/observations.ts';
import { setCapacity } from '../../src/domain/structure.ts';
import { validateAppState } from '../../src/domain/state.ts';
import { mealWorkFor, dailyLoadOptionsFor } from '../../src/domain/dailyLoadContext.ts';
import { detectPatternCandidates, candidatesToOffer, patternsNeedingReview } from '../../src/domain/intelligence/patterns.ts';
import {
  applyWeekdayCapacity, confirmWeekdayPattern, editWeekdayPattern, flagPatternsForReview, ledgerFromPatterns, rejectWeekdayPattern,
  removeWeekdayPattern, weekdayCapacitySource,
} from '../../src/domain/intelligence/patternStore.ts';
import { COLUMN_EXTENSIONS, LI03_CAPACITY_CHECKS, LI03_PATTERN_CHECKS, specAsCreated, specOf } from '../../src/domain/sync/foundationSpecs.ts';
import { toCloudRow } from '../../src/domain/sync/projection.ts';
import { applyCloudRow } from '../../src/domain/sync/apply.ts';
import { UPDATABLE_COLUMNS, emptyNamespace } from '../../src/domain/sync/syncTypes.ts';
import { DAY, household } from './scenarios.mjs';

const sql = (file) => readFileSync(`supabase/migrations/${file}`, 'utf8');
const TABLE = { capacity: 'capacity_profiles', pattern: 'patterns' };
const CHECKS = { capacity: LI03_CAPACITY_CHECKS, pattern: LI03_PATTERN_CHECKS };

describe('the migrations are exactly what the manifest says, and the shipped migration is untouched', () => {
  for (const ext of COLUMN_EXTENSIONS) {
    test(`${ext.migration}: every column, rule and grant of ${TABLE[ext.kind]}`, () => {
      const text = sql(ext.migration);
      const t = TABLE[ext.kind];
      for (const c of ext.columns) assert.match(text, new RegExp(`ADD COLUMN ${c} `), c);
      for (const [name, body] of CHECKS[ext.kind]) assert.ok(text.includes(`ADD CONSTRAINT ${t}_${name} CHECK (${body});`), name);
      for (const verb of ['INSERT', 'UPDATE']) {
        const grant = text.match(new RegExp(`GRANT ${verb} \\(([^)]*)\\)\\s+ON public\\.${t} TO authenticated`));
        assert.ok(grant, `${verb} grant`);
        assert.deepEqual(grant[1].split(',').map((s) => s.trim()).sort(), [...ext.columns].sort());
      }
      assert.match(text, /^BEGIN;$/m);
      assert.match(text, /SELECT private\.assert_app_schema_secured\(\);\s+COMMIT;\s*$/);
      assert.doesNotMatch(text, /DROP |ALTER COLUMN|RENAME|DELETE FROM|UPDATE public\./, 'additive only: nothing dropped, altered, renamed or rewritten');
      assert.ok(!text.includes('\r'), 'LF');
    });
  }

  test('the spec as CREATED has none of the new columns, so the shipping migration is never regenerated', () => {
    for (const ext of COLUMN_EXTENSIONS) {
      const created = specAsCreated(specOf(ext.kind));
      const cols = created.fields.filter((f) => 'col' in f).map((f) => f.col);
      for (const c of ext.columns) assert.ok(!cols.includes(c) && !created.updatable.includes(c), c);
      for (const c of ext.columns) assert.ok(UPDATABLE_COLUMNS[ext.kind].includes(c), `sync updates ${c}`);
    }
  });

  test('Migration A: meal columns are nullable, guarded, and never DEFAULT a value', () => {
    const text = sql('20261210090000_li03_capacity_meal_effort.sql');
    for (const c of ['cleanup_minutes integer', 'effort_source text', 'prep_task_id uuid']) assert.match(text, new RegExp(`ADD COLUMN ${c}[,;]\\n`));
    assert.doesNotMatch(text, /DEFAULT/);
    assert.match(text, /owner_profile_id IS NULL/);
    assert.match(text, /ON DELETE SET NULL \(prep_task_id\)/);
    for (const c of ['cleanup_minutes', 'effort_source', 'prep_task_id']) assert.ok(UPDATABLE_COLUMNS.meal.includes(c), c);
  });
});

// ------------------------------------------------------------------------------------------------------------- sync ---
const NS = emptyNamespace({ accountId: '00000000-0000-4000-8000-0000000000a1', householdId: '00000000-0000-4000-8000-0000000000b1', deviceId: '00000000-0000-4000-8000-0000000000d1' });
const ctxFor = (ns) => ({ householdId: ns.householdId, profileId: ns.accountId, namespace: ns });
const CAT = '00000000-0000-4000-8000-0000000000c1';
const TASK = '00000000-0000-4000-8000-0000000000e1';
const resolve = (map) => (cloud) => map[cloud] ?? null;

describe('sync: the new columns travel, and rows written before them replay unchanged', () => {
  test('capacity round-trips work hours, preferred load and seven weekday capacities', () => {
    const h = household().do((s, c) => setCapacity(s, c, { workStartMinutes: 540, workEndMinutes: 1020, preferredDailyLoadMinutes: 420, weekdayCapacityMinutes: [300, 480, 480, 480, 480, 360, 240] }));
    const row = toCloudRow(h.state, ctxFor(NS), 'capacity', 'capacity');
    assert.deepEqual([row.work_start_minutes, row.work_end_minutes, row.preferred_daily_load_minutes, row.weekday_capacity_minutes], [540, 1020, 420, [300, 480, 480, 480, 480, 360, 240]]);
    const back = applyCloudRow({ ...h.state, capacity: null }, 'capacity', 'capacity', row, resolve({}));
    assert.deepEqual(back.capacity.weekdayCapacityMinutes, [300, 480, 480, 480, 480, 360, 240]);
    assert.equal(back.capacity.preferredDailyLoadMinutes, 420);
    assert.equal(validateAppState(back).ok, true);
  });

  test('a capacity row from before Migration A (no new columns) applies as "not set", and replaying it twice is idempotent', () => {
    const h = household().do((s, c) => setCapacity(s, c, { dayStartMinutes: 420 }));
    const row = toCloudRow(h.state, ctxFor(NS), 'capacity', 'capacity');
    for (const c of ['work_start_minutes', 'work_end_minutes', 'preferred_daily_load_minutes', 'weekday_capacity_minutes']) delete row[c];
    const once = applyCloudRow(h.state, 'capacity', 'capacity', row, resolve({}));
    const twice = applyCloudRow(once, 'capacity', 'capacity', row, resolve({}));
    assert.deepEqual(twice.capacity, once.capacity);
    assert.deepEqual([once.capacity.workStartMinutes, once.capacity.weekdayCapacityMinutes, once.capacity.dayStartMinutes], [null, null, 420]);
    assert.equal(validateAppState(once).ok, true);
  });

  test('state persisted before WP9 (no new keys anywhere) still validates and reads as "not set"', () => {
    const h = household().do((s, c) => setCapacity(s, c, { dayStartMinutes: 420 })).meal('m', { title: 'Dinner', date: DAY, slot: 'dinner' }, 30);
    const old = structuredClone(h.state);
    for (const k of ['workStartMinutes', 'workEndMinutes', 'preferredDailyLoadMinutes', 'weekdayCapacityMinutes']) delete old.capacity[k];
    for (const m of old.meals) for (const k of ['cleanupMinutes', 'effortSource', 'prepTaskId']) delete m[k];
    const v = validateAppState(old);
    assert.equal(v.ok, true);
    assert.deepEqual([v.state.capacity.weekdayCapacityMinutes, v.state.meals[0].prepTaskId, v.state.meals[0].cleanupMinutes], [null, null, null]);
  });

  test('a meal pushes its cleanup, effort source and prep task (as the task’s cloud id); it waits until the task has one', () => {
    const h = household().task('prep', { title: 'Prep', categoryId: 'cat-meals', durationMinutes: 30 }).meal('m', { title: 'Dinner', date: DAY, slot: 'dinner' }, 45);
    const state = { ...h.state, meals: h.state.meals.map((m) => ({ ...m, cleanupMinutes: 20, effortSource: 'user', prepTaskId: h.ids.prep })) };
    const catId = state.meals[0].categoryId;
    const unmapped = { ...NS, mappings: { [`category:${catId}`]: { kind: 'category', localId: catId, cloudId: CAT, revision: 1 } } };
    assert.throws(() => toCloudRow(state, ctxFor(unmapped), 'meal', h.ids.m), /prep task/);
    const mapped = { ...unmapped, mappings: { ...unmapped.mappings, [`task:${h.ids.prep}`]: { kind: 'task', localId: h.ids.prep, cloudId: TASK, revision: 1 } } };
    const row = toCloudRow(state, ctxFor(mapped), 'meal', h.ids.m);
    assert.deepEqual([row.cleanup_minutes, row.effort_source, row.prep_task_id], [20, 'user', TASK]);
    const back = applyCloudRow(h.state, 'meal', h.ids.m, row, resolve({ [TASK]: h.ids.prep, [CAT]: catId }));
    const meal = back.meals.find((m) => m.id === h.ids.m);
    assert.deepEqual([meal.cleanupMinutes, meal.effortSource, meal.prepTaskId], [20, 'user', h.ids.prep]);
    const legacy = { ...row };
    delete legacy.cleanup_minutes; delete legacy.effort_source; delete legacy.prep_task_id;
    const replay = applyCloudRow(back, 'meal', h.ids.m, legacy, resolve({ [CAT]: catId })).meals.find((m) => m.id === h.ids.m);
    assert.deepEqual([replay.cleanupMinutes, replay.effortSource, replay.prepTaskId], [null, null, null]);
  });

  test('conflict: an older client’s UPDATE names only Build 4 columns, so it can never overwrite the new ones', () => {
    for (const ext of COLUMN_EXTENSIONS) {
      const older = specAsCreated(specOf(ext.kind)).updatable;
      for (const c of ext.columns) assert.ok(!older.includes(c), `${ext.kind}.${c}`);
    }
  });
});

// ----------------------------------------------------------------------------------------------------- meal effort ---
describe('meal effort: cleanup counts on its own; only an explicit link covers prep', () => {
  test('cleanup minutes she entered are household work, prep or not', () => {
    const h = household().meal('m', { title: 'Dinner', date: DAY, slot: 'dinner' }, 45);
    const state = { ...h.state, meals: h.state.meals.map((m) => ({ ...m, cleanupMinutes: 20, effortSource: 'user' })) };
    assert.equal(mealWorkFor(state, DAY).minutes, 65);
    assert.equal(mealWorkFor(state, DAY).lines[0].cleanupMinutes, 20);
  });

  test('a linked open prep task covers the prep, never the cleanup; an unrelated Meals task covers nothing', () => {
    const h = household()
      .task('prep', { title: 'Prep', categoryId: 'cat-meals', durationMinutes: 30, plan: { kind: 'day', date: DAY } })
      .task('other', { title: 'Shopping', categoryId: 'cat-meals', durationMinutes: 30, plan: { kind: 'day', date: DAY } })
      .meal('m', { title: 'Dinner', date: DAY, slot: 'dinner' }, 45);
    const linked = { ...h.state, meals: h.state.meals.map((m) => ({ ...m, cleanupMinutes: 15, prepTaskId: h.ids.prep })) };
    assert.equal(mealWorkFor(linked, DAY).minutes, 15);
    assert.equal(mealWorkFor(linked, DAY).lines[0].counted, 'covered_by_meal_task');
    const unlinked = { ...h.state, meals: h.state.meals.map((m) => ({ ...m, cleanupMinutes: 15 })) };
    assert.equal(mealWorkFor(unlinked, DAY).minutes, 60);
    assert.equal(mealWorkFor(unlinked, DAY).lines[0].unlinkedMealTaskOnDay, true);
  });
});

// ------------------------------------------------------------------------------------------------- pattern ledger ---
const WEDNESDAYS = ['2026-08-19', '2026-08-26', '2026-09-02', '2026-09-09'];
function slipping() {
  const h = household();
  WEDNESDAYS.forEach((d, i) => h.task(`t${i}`, { title: `Chore ${i}`, categoryId: 'cat-home', durationMinutes: 30, plan: { kind: 'day', date: d } }));
  return h.do((s, c, ids) => WEDNESDAYS.reduce((st, d, i) => appendObservation(st, c, { about: { kind: 'task', id: ids[`t${i}`] }, outcome: 'skipped', plannedDate: d }), s));
}

describe('the pattern ledger is durable on the EXISTING Pattern rows, with evidence links, and stays hers', () => {
  test('confirm: one owner-private deferral Pattern, established by her, with her minutes, the day and the evidence she saw', () => {
    const h = slipping();
    const [c] = detectPatternCandidates(h.state, DAY);
    const s = confirmWeekdayPattern(h.state, h.ctx, c, 45);
    assert.equal(s.patterns.length, 1);
    const p = s.patterns[0];
    assert.deepEqual([p.kind, p.weekday, p.status, p.provenance.confidence, p.minutesKeptFree, p.decidedOn, p.evidenceWeeks, p.scope],
      ['deferral', 3, 'confirmed', 'established', 45, DAY, 4, 'personal']);
    const links = s.evidenceLinks.filter((l) => l.for.kind === 'pattern' && l.for.id === p.id);
    assert.equal(links.length, 4);
    assert.ok(links.every((l) => l.support.kind === 'observation'));
    assert.equal(validateAppState(s).ok, true);
    assert.deepEqual(ledgerFromPatterns(s.patterns).decisions.map((d) => [d.patternId, d.status, d.minutesKeptFree]), [['weekday_plans_slip:3', 'confirmed', 45]]);
    assert.equal(candidatesToOffer(ledgerFromPatterns(s.patterns), [c]).length, 0);
  });

  test('reject keeps it hidden until materially new evidence; edit changes only her minutes; remove retires it', () => {
    const h = slipping();
    const [c] = detectPatternCandidates(h.state, DAY);
    const rejected = rejectWeekdayPattern(h.state, h.ctx, c);
    assert.equal(rejected.patterns[0].status, 'rejected');
    assert.equal(rejected.patterns[0].minutesKeptFree, null);
    assert.equal(candidatesToOffer(ledgerFromPatterns(rejected.patterns), [c]).length, 0);
    assert.equal(editWeekdayPattern(rejected, h.ctx, 3, 90), rejected, 'an edit never confirms on her behalf');

    const confirmed = confirmWeekdayPattern(h.state, h.ctx, c, 30);
    const edited = editWeekdayPattern(confirmed, h.ctx, 3, 90);
    assert.deepEqual([edited.patterns[0].status, edited.patterns[0].minutesKeptFree], ['confirmed', 90]);
    const removed = removeWeekdayPattern(edited, h.ctx, 3);
    assert.equal(removed.patterns[0].status, 'retired');
    assert.equal(ledgerFromPatterns(removed.patterns).decisions.length, 0, 'retired: no longer planning input');
    assert.equal(candidatesToOffer(ledgerFromPatterns(removed.patterns), [c]).length, 1, 'and may be offered again');
    assert.equal(validateAppState(removed).ok, true);
  });

  test('review: unsupported confirmed patterns are flagged, never changed; supported again clears the flag', () => {
    const h = slipping();
    const [c] = detectPatternCandidates(h.state, DAY);
    const confirmed = confirmWeekdayPattern(h.state, h.ctx, c, 30);
    const flagged = flagPatternsForReview(confirmed, h.ctx, []);
    assert.deepEqual([flagged.patterns[0].reviewStatus, flagged.patterns[0].status, flagged.patterns[0].minutesKeptFree], ['needs_review', 'confirmed', 30]);
    assert.equal(patternsNeedingReview(ledgerFromPatterns(flagged.patterns), []).length, 1);
    assert.equal(flagPatternsForReview(flagged, h.ctx, [c]).patterns[0].reviewStatus, 'none');
  });

  test('the durable row survives a sync round trip with every ledger field', () => {
    const h = slipping();
    const [c] = detectPatternCandidates(h.state, DAY);
    const s = confirmWeekdayPattern(h.state, h.ctx, c, 30);
    const p = s.patterns[0];
    const row = toCloudRow(s, ctxFor(NS), 'pattern', p.id);
    assert.deepEqual([row.minutes_kept_free, row.decided_on, row.evidence_weeks, row.evidence_weeks_observed, row.review_status], [30, DAY, 4, 4, 'none']);
    const back = applyCloudRow({ ...s, patterns: [] }, 'pattern', p.id, row, resolve({})).patterns[0];
    assert.deepEqual([back.minutesKeptFree, back.decidedOn, back.evidenceWeeks, back.reviewStatus], [30, DAY, 4, 'none']);
    const legacy = { ...row };
    for (const k of ['minutes_kept_free', 'decided_on', 'evidence_weeks', 'evidence_weeks_observed', 'review_status']) delete legacy[k];
    const old = applyCloudRow({ ...s, patterns: [] }, 'pattern', p.id, { ...legacy, status: 'candidate', confidence: 'possible' }, resolve({})).patterns[0];
    assert.deepEqual([old.minutesKeptFree, old.decidedOn, old.reviewStatus], [null, null, null], 'a row from before Migration B: every ledger field "not set"');
    assert.equal(validateAppState({ ...s, patterns: [old], evidenceLinks: [] }).ok, true);
  });
});

// ----------------------------------------------------------------------------------------------------- precedence ---
describe('precedence: one answer per weekday, never two competing sources of truth', () => {
  const WED = '2026-09-16';
  const ledger = { decisions: [{ patternId: 'weekday_plans_slip:3', weekday: 3, status: 'confirmed', decidedAt: WED, evidenceAtDecision: { weeks: 4, weeksObserved: 4, lastDate: WED }, minutesKeptFree: 60 }] };
  const options = { window: { dayStartMinutes: 360, dayEndMinutes: 1320, transitionBufferMinutes: 15 } };

  test('her explicit weekday capacity wins outright; the confirmed pattern is not also applied', () => {
    const capacity = { weekdayCapacityMinutes: [600, 600, 600, 480, 600, 600, 600] };
    assert.equal(weekdayCapacitySource(capacity, ledger, WED), 'her_weekday_capacity');
    assert.equal(applyWeekdayCapacity(options, capacity, ledger, WED).window.dayEndMinutes, 360 + 480);
  });

  test('without her weekday setting, the confirmed pattern keeps its room (Phase II rule unchanged)', () => {
    assert.equal(weekdayCapacitySource(null, ledger, WED), 'confirmed_pattern');
    assert.equal(applyWeekdayCapacity(options, null, ledger, WED).window.dayEndMinutes, 1320 - 60);
    assert.equal(weekdayCapacitySource(null, ledger, '2026-09-17'), 'none');
    assert.deepEqual(applyWeekdayCapacity(options, null, ledger, '2026-09-17'), options);
  });

  test('her weekday number never LENGTHENS the window she set, and zero leaves no room', () => {
    assert.deepEqual(applyWeekdayCapacity(options, { weekdayCapacityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440] }, ledger, WED), options);
    assert.equal(applyWeekdayCapacity(options, { weekdayCapacityMinutes: [0, 0, 0, 0, 0, 0, 0] }, ledger, WED).window.dayEndMinutes, 361);
  });

  test('nothing is copied between the stores: confirming a pattern never writes her capacity, and setting capacity never edits a pattern', () => {
    const h = slipping();
    const [c] = detectPatternCandidates(h.state, DAY);
    const s = confirmWeekdayPattern(h.state, h.ctx, c, 30);
    assert.equal(s.capacity, h.state.capacity);
    const t = setCapacity(s, h.ctx, { weekdayCapacityMinutes: [600, 600, 600, 480, 600, 600, 600] });
    assert.deepEqual(t.patterns, s.patterns);
  });

  test('Daily Load options are unchanged by WP9 data unless a caller applies the precedence (WP11 gates the caller)', () => {
    const h = household().do((s, c) => setCapacity(s, c, { weekdayCapacityMinutes: [60, 60, 60, 60, 60, 60, 60] }));
    assert.equal(dailyLoadOptionsFor(h.state, DAY).window.dayEndMinutes, 1320);
  });
});
