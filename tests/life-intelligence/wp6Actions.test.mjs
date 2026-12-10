/**
 * Life Intelligence Phase II · WP6 user-controlled learning and actions (OD-LI-03, OD-LI-06). Fictional households only.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { todaysIssues } from '../../src/domain/dailyLoadDecisions.ts';
import { dailyLoadOptionsFor } from '../../src/domain/dailyLoadContext.ts';
import { assessDailyLoadIssues } from '../../src/domain/dailyLoadIssues.ts';
import { computeDailyLoad } from '../../src/features/daily-load/computeDailyLoad.ts';
import { projectStateDay } from '../../src/domain/projectDay.ts';
import { PROPOSAL_TTL_MS, applyDropProposal, approvalFor, issueDropProposal, revalidateDrop } from '../../src/domain/intelligence/approvals.ts';
import {
  MAX_LEDGER, applyConfirmedPatterns, candidatesToOffer, confirmPattern, detectPatternCandidates, editPattern, emptyLedger,
  patternsNeedingReview, rejectPattern, removePattern,
} from '../../src/domain/intelligence/patterns.ts';
import { appendObservation } from '../../src/domain/observations.ts';
import { approveDropTask, keepCapacityPlan } from '../../src/domain/recommendationActions.ts';
import { delegate } from '../../src/domain/responsibility.ts';
import { completeTask, updateTask } from '../../src/domain/tasks.ts';
import { DAY, at, household, makeCtx, NOW } from './scenarios.mjs';

const today = { kind: 'day', date: DAY };
// Phase III WP10: a proposal is bound to the signed-in account (none here) and approved by its key.
const SESSION = { accountId: null };
const bindingOf = (state) => ({ accountId: null, userId: state.user.id, householdId: state.household.id, taskStatus: 'open' });

/** An overlap is the verdict Today shows first, AND there is genuine capacity pressure underneath it. */
function overlapAndPressure() {
  return household()
    .person('dana', 'Dana')
    .event('a', { title: 'Client review', categoryId: 'cat-work', startsAt: at(9), endsAt: at(11) })
    .event('b', { title: 'Site walk', categoryId: 'cat-work', startsAt: at(10), endsAt: at(12) })
    .task('fence', { title: 'Paint fence', categoryId: 'cat-home', durationMinutes: 300, plan: today })
    .task('pantry', { title: 'Reorganize pantry', categoryId: 'cat-home', durationMinutes: 300, plan: today })
    .task('shelf', { title: 'Build shelf', categoryId: 'cat-home', durationMinutes: 240, plan: today })
    .task('filing', { title: 'Quarterly filing', categoryId: 'cat-money', durationMinutes: 60, plan: today, commitment: 'fixed', dueDate: DAY });
}

describe('OD-LI-06: a drop is offered when capacity pressure exists, even if another issue speaks first', () => {
  test('the fixture: an overlap is primary, and pressure exists beneath it', () => {
    const h = overlapAndPressure();
    const issues = todaysIssues(h.state, DAY);
    assert.equal(issues.primary.kind, 'overlap');
    assert.ok(issues.capacityPressure && issues.capacityPressure.pressureMinutes > 0);
  });

  test('Today’s own drop is unchanged: it still only acts while pressure is the verdict shown', () => {
    const h = overlapAndPressure();
    const ctx = makeCtx();
    assert.equal(approveDropTask(h.state, ctx, h.ids.fence), h.state);
  });

  test('approved, revalidated, applied through the existing boundary: archived (not deleted), recorded, observed', () => {
    const h = overlapAndPressure();
    const ctx = makeCtx();
    const p = issueDropProposal(h.state, DAY, h.ids.fence, NOW, SESSION);
    assert.ok(p);
    const out = applyDropProposal(h.state, ctx, p, approvalFor(p), SESSION);
    assert.equal(out.status, 'applied');
    const task = out.state.tasks.find((t) => t.id === h.ids.fence);
    assert.equal(task.status, 'archived');
    assert.equal(out.state.tasks.length, h.state.tasks.length, 'nothing is deleted');
    const action = out.state.actions.at(-1);
    assert.deepEqual([action.type, action.actor, action.approval, action.targetId], ['daily_load.drop_task', 'user', 'approved', h.ids.fence]);
    assert.equal(out.state.observations.at(-1).outcome, 'skipped');
  });

  test('idempotent: the same approval twice changes nothing the second time', () => {
    const h = overlapAndPressure();
    const ctx = makeCtx();
    const p = issueDropProposal(h.state, DAY, h.ids.fence, NOW, SESSION);
    const first = applyDropProposal(h.state, ctx, p, approvalFor(p), SESSION);
    const second = applyDropProposal(first.state, ctx, p, approvalFor(p), SESSION);
    assert.equal(second.status, 'already_applied');
    assert.equal(second.state, first.state);
  });

  test('a second, different capacity decision on the same day conflicts and needs her to decide again', () => {
    const h = overlapAndPressure();
    const ctx = makeCtx();
    const p1 = issueDropProposal(h.state, DAY, h.ids.fence, NOW, SESSION);
    const p2 = issueDropProposal(h.state, DAY, h.ids.pantry, NOW, SESSION);
    const first = applyDropProposal(h.state, ctx, p1, approvalFor(p1), SESSION);
    const second = applyDropProposal(first.state, ctx, p2, approvalFor(p2), SESSION);
    assert.deepEqual([second.status, second.reason], ['refused', 'conflicting_decision']);
    const kept = keepCapacityPlan(h.state, ctx);
    if (kept !== h.state) assert.equal(applyDropProposal(kept, ctx, p1, approvalFor(p1), SESSION).reason, 'conflicting_decision');
  });

  test('never without her approval; an approval that is not hers (e.g. a model) is refused', () => {
    const h = overlapAndPressure();
    const p = issueDropProposal(h.state, DAY, h.ids.fence, NOW, SESSION);
    for (const a of [null, { approvedBy: 'gemini' }, { approvedBy: 'system' }]) {
      const out = applyDropProposal(h.state, makeCtx(), p, a, SESSION);
      assert.deepEqual([out.status, out.reason, out.state], ['refused', 'not_approved', h.state]);
    }
  });

  test('stale proposals are rejected: edited task, expired, another day', () => {
    const h = overlapAndPressure();
    const ctx = makeCtx();
    const p = issueDropProposal(h.state, DAY, h.ids.fence, NOW, SESSION);
    const edited = updateTask(h.state, makeCtx(NOW + 60_000), h.ids.fence, { title: 'Paint the fence white' });
    assert.equal(applyDropProposal(edited, ctx, p, approvalFor(p), SESSION).reason, 'changed_since_proposed');
    assert.equal(applyDropProposal(h.state, makeCtx(NOW + PROPOSAL_TTL_MS + 1), p, approvalFor(p), SESSION).reason, 'expired');
    assert.equal(applyDropProposal(h.state, makeCtx(NOW, '2026-09-17'), p, approvalFor(p), SESSION).reason, 'wrong_day');
  });

  test('the task must still exist and be open', () => {
    const h = overlapAndPressure();
    const p = issueDropProposal(h.state, DAY, h.ids.fence, NOW, SESSION);
    const gone = { ...h.state, tasks: h.state.tasks.filter((t) => t.id !== h.ids.fence) };
    assert.equal(revalidateDrop(gone, DAY, NOW, p), 'task_missing');
    const done = completeTask(h.state, makeCtx(), h.ids.fence);
    assert.equal(revalidateDrop(done, DAY, NOW, p), 'task_not_open');
  });

  test('never an important responsibility, never something handed to another person', () => {
    const h = overlapAndPressure();
    assert.equal(issueDropProposal(h.state, DAY, h.ids.filing, NOW, SESSION), null, 'a fixed task is never offered');
    const forged = { kind: 'drop_task', ...bindingOf(h.state), taskId: h.ids.filing, logicalDate: DAY, taskUpdatedAt: h.state.tasks.find((t) => t.id === h.ids.filing).updatedAt, issuedAtMs: NOW };
    assert.equal(applyDropProposal(h.state, makeCtx(), forged, approvalFor(forged), SESSION).reason, 'important_responsibility');
    const handed = delegate(h.state, makeCtx(), { about: { kind: 'task', id: h.ids.pantry }, to: { kind: 'person', id: h.ids.dana } });
    assert.equal(issueDropProposal(handed, DAY, h.ids.pantry, NOW, SESSION), null);
    const p = issueDropProposal(h.state, DAY, h.ids.pantry, NOW, SESSION);
    assert.equal(applyDropProposal(handed, makeCtx(), p, approvalFor(p), SESSION).reason, 'involves_another_member');
  });

  test('a proposal for a task the capacity check does not offer, or on a day with no conflict, does nothing', () => {
    const calm = household().task('t', { title: 'Water plants', categoryId: 'cat-home', durationMinutes: 10, plan: today });
    const forged = { kind: 'drop_task', ...bindingOf(calm.state), taskId: calm.ids.t, logicalDate: DAY, taskUpdatedAt: calm.state.tasks[0].updatedAt, issuedAtMs: NOW };
    const out = applyDropProposal(calm.state, makeCtx(), forged, approvalFor(forged), SESSION);
    assert.deepEqual([out.reason, out.state], ['no_capacity_conflict', calm.state]);
  });

  test('no alternative write path: approvals.ts writes nothing itself and reaches state only through the existing boundary', () => {
    const src = readFileSync('src/domain/intelligence/approvals.ts', 'utf8');
    assert.doesNotMatch(src, /tasks:\s*state\.tasks|actions:\s*\[|\.\.\.state,|status:\s*'archived'/);
    // Phase III WP10: approvals.ts also imports the boundary's own eligibility check; the boundary import is still required,
    // and the same no-write check now also covers the undo (recovery.ts) and undoneDrops.ts.
    assert.match(src, /import \{ approveCapacityDropTask,[^}]*\} from '\.\.\/recommendationActions'/);
    for (const f of ['src/domain/intelligence/recovery.ts', 'src/domain/intelligence/undoneDrops.ts']) {
      assert.doesNotMatch(readFileSync(f, 'utf8'), /tasks:\s*state\.tasks|actions:\s*\[|\.\.\.state,|status:\s*'(?:archived|open)'/, f);
    }
    for (const f of ['src/domain/intelligence/approvals.ts', 'src/domain/intelligence/patterns.ts', 'src/domain/intelligence/recovery.ts', 'src/domain/intelligence/undoneDrops.ts']) assert.doesNotMatch(readFileSync(f, 'utf8'), /fetch\(|supabase|AsyncStorage|gemini/i, f);
  });
});

// --------------------------------------------------------------------------------------------------------- patterns ---
const WEDNESDAYS = ['2026-08-19', '2026-08-26', '2026-09-02', '2026-09-09'];
function withHistory({ dates = WEDNESDAYS, outcome = 'skipped', categoryId = 'cat-home', scope } = {}) {
  const h = household();
  dates.forEach((d, i) => h.task(`t${i}`, { title: `Chore ${i}`, categoryId, durationMinutes: 30, plan: { kind: 'day', date: d }, ...(scope ? { scope } : {}) }));
  return h.do((s, c, ids) => dates.reduce((st, d, i) => appendObservation(st, c, { about: { kind: 'task', id: ids[`t${i}`] }, outcome, plannedDate: d }), s));
}

describe('OD-LI-03: patterns are local, evidenced, hers to decide, and never about a child or her private life', () => {
  test('repeated (3+ weeks) becomes a candidate; a one- or two-off does not', () => {
    const c = detectPatternCandidates(withHistory().state, DAY);
    assert.equal(c.length, 1);
    assert.equal(c[0].weekday, 3);
    assert.equal(c[0].evidence.weeks, 4);
    assert.equal(detectPatternCandidates(withHistory({ dates: WEDNESDAYS.slice(0, 2) }).state, DAY).length, 0);
    assert.equal(detectPatternCandidates(withHistory({ outcome: 'completed' }).state, DAY).length, 0);
  });

  test('no profile of a child or a co-parent, nothing inferred from wellbeing or relationships', () => {
    assert.equal(detectPatternCandidates(withHistory({ scope: 'child' }).state, DAY).length, 0);
    assert.equal(detectPatternCandidates(withHistory({ categoryId: 'cat-wellbeing' }).state, DAY).length, 0);
    assert.equal(detectPatternCandidates(withHistory({ categoryId: 'cat-relationships' }).state, DAY).length, 0);
  });

  test('phrased about the schedule, never about her', () => {
    const [c] = detectPatternCandidates(withHistory().state, DAY);
    assert.match(c.text, /Wednesdays/);
    assert.doesNotMatch(c.text, /depress|anxi|burn|lazy|struggl|fail|you are|you’re|diagnos|disorder/i);
  });

  test('an unconfirmed candidate changes nothing; a confirmed one changes only her chosen room on that weekday', () => {
    const h = withHistory();
    const [c] = detectPatternCandidates(h.state, DAY);
    const base = dailyLoadOptionsFor(h.state, DAY);
    assert.deepEqual(applyConfirmedPatterns(base, emptyLedger(), DAY), base);
    const ledger = confirmPattern(emptyLedger(), c, DAY, 90);
    assert.equal(applyConfirmedPatterns(base, ledger, DAY).window.dayEndMinutes, base.window.dayEndMinutes - 90);
    const thursday = dailyLoadOptionsFor(h.state, '2026-09-17');
    assert.deepEqual(applyConfirmedPatterns(thursday, ledger, '2026-09-17'), thursday);
  });

  test('a confirmed pattern can move a real verdict (it influences planning, as she chose)', () => {
    const h = household().task('big', { title: 'Deep clean', categoryId: 'cat-home', durationMinutes: 900, plan: today });
    const day = projectStateDay(h.state, DAY);
    const base = dailyLoadOptionsFor(h.state, DAY);
    const before = assessDailyLoadIssues(day.events, day.tasks, computeDailyLoad(day.events, day.tasks), base);
    const [c] = detectPatternCandidates(withHistory().state, DAY);
    const after = assessDailyLoadIssues(day.events, day.tasks, computeDailyLoad(day.events, day.tasks), applyConfirmedPatterns(base, confirmPattern(emptyLedger(), c, DAY, 120), DAY));
    assert.equal(before.capacityPressure, null);
    assert.ok(after.capacityPressure && after.capacityPressure.pressureMinutes === 60);
  });

  test('confirm hides it; edit changes only a confirmed pattern; remove undoes her decision', () => {
    const [c] = detectPatternCandidates(withHistory().state, DAY);
    let ledger = confirmPattern(emptyLedger(), c, DAY, 60);
    assert.deepEqual(candidatesToOffer(ledger, [c]), []);
    ledger = editPattern(ledger, c.id, 30);
    assert.equal(ledger.decisions[0].minutesKeptFree, 30);
    assert.equal(editPattern(rejectPattern(emptyLedger(), c, DAY), c.id, 30).decisions[0].minutesKeptFree, 0);
    ledger = removePattern(ledger, c.id);
    assert.deepEqual(ledger.decisions, []);
    assert.deepEqual(candidatesToOffer(ledger, [c]), [c]);
  });

  test('a rejected pattern stays away until materially new evidence arrives after the rejection', () => {
    const [c] = detectPatternCandidates(withHistory().state, DAY);
    const ledger = rejectPattern(emptyLedger(), c, DAY);
    assert.deepEqual(candidatesToOffer(ledger, [c]), []);
    const oneMore = { ...c, evidence: { ...c.evidence, weeks: c.evidence.weeks + 1, lastDate: '2026-09-23' } };
    assert.deepEqual(candidatesToOffer(ledger, [oneMore]), []);
    const material = { ...c, evidence: { ...c.evidence, weeks: c.evidence.weeks + 2, lastDate: '2026-09-30' } };
    assert.deepEqual(candidatesToOffer(ledger, [material]), [material]);
  });

  test('circumstances change: a confirmed pattern the evidence no longer supports is flagged for her review, not silently kept or dropped', () => {
    const [c] = detectPatternCandidates(withHistory().state, DAY);
    const ledger = confirmPattern(emptyLedger(), c, DAY, 60);
    assert.deepEqual(patternsNeedingReview(ledger, [c]), []);
    assert.equal(patternsNeedingReview(ledger, []).length, 1);
    assert.equal(ledger.decisions.length, 1);
  });

  test('the ledger is bounded', () => {
    let ledger = emptyLedger();
    for (let i = 0; i < MAX_LEDGER + 5; i += 1) ledger = rejectPattern(ledger, { id: `p${i}`, weekday: i % 7, evidence: { weeks: 3, weeksObserved: 3, lastDate: DAY } }, DAY);
    assert.equal(ledger.decisions.length, MAX_LEDGER);
  });
});
