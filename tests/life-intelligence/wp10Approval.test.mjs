/**
 * Life Intelligence Phase III · WP10 approval and recovery certification. Fictional households only.
 *
 * 1. The mutation boundary (`approveCapacityDropTask`) refuses, ON ITS OWN, everything a capacity drop must never touch,
 *    even when the capacity check offers the task and no caller filtered it.
 * 2. Today's own drop (`approveDropTask`) is unchanged.
 * 3. A proposal is bound to account, user, household, task, logical day and task state; an approval is bound to ONE
 *    proposal by its key and is not, on its own, proof of authorization.
 * 4. One-tap undo restores through the same state and sync, and refuses anything newer or anyone else's.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { todaysIssues } from '../../src/domain/dailyLoadDecisions.ts';
import { PROPOSAL_TTL_MS, applyDropProposal, approvalFor, issueDropProposal, proposalKeyOf } from '../../src/domain/intelligence/approvals.ts';
import { detectPatternCandidates, emptyLedger } from '../../src/domain/intelligence/patterns.ts';
import { undoCapacityDrop } from '../../src/domain/intelligence/recovery.ts';
import { undoneDropObservationIds } from '../../src/domain/intelligence/undoneDrops.ts';
import { approveCapacityDropTask, approveDropTask, capacityDropRefusal, undoCapacityDropTask } from '../../src/domain/recommendationActions.ts';
import { delegate } from '../../src/domain/responsibility.ts';
import { validateAppState } from '../../src/domain/state.ts';
import { updateTask } from '../../src/domain/tasks.ts';
import { DAY, at, household, makeCtx, NOW } from './scenarios.mjs';

const today = { kind: 'day', date: DAY };
const ACCOUNT_A = { accountId: 'acct-a' };
const ACCOUNT_B = { accountId: 'acct-b' };

/** An overlap is primary; capacity pressure exists underneath and offers every flexible task. */
function overlapAndPressure() {
  return household()
    .person('dana', 'Dana')
    .child('maya', 'Maya', '2017-03-02')
    .event('a', { title: 'Client review', categoryId: 'cat-work', startsAt: at(9), endsAt: at(11) })
    .event('b', { title: 'Site walk', categoryId: 'cat-work', startsAt: at(10), endsAt: at(12) })
    .task('fence', { title: 'Paint fence', categoryId: 'cat-home', durationMinutes: 300, plan: today })
    .task('pantry', { title: 'Reorganize pantry', categoryId: 'cat-home', durationMinutes: 300, plan: today })
    .task('shelf', { title: 'Build shelf', categoryId: 'cat-home', durationMinutes: 240, plan: today });
}
/** Capacity pressure is the verdict Today shows (no overlap), so Today's own drop acts. */
function pressureOnly() {
  return household()
    .task('fence', { title: 'Paint fence', categoryId: 'cat-home', durationMinutes: 400, plan: today })
    .task('pantry', { title: 'Reorganize pantry', categoryId: 'cat-home', durationMinutes: 400, plan: today })
    .task('shelf', { title: 'Build shelf', categoryId: 'cat-home', durationMinutes: 400, plan: today });
}
/** makeCtx restarts its id counter per context; a second write in the same test needs ids of its own, as a real device has. */
const laterCtx = (nowMs, today = DAY) => ({ ...makeCtx(nowMs, today), createId: (prefix) => `${prefix}-later-${nowMs}` });
const withTask = (state, id, patch) => ({ ...state, tasks: state.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
const offered = (state, id) => (todaysIssues(state, DAY).capacityPressure?.candidates ?? []).some((c) => c.taskId === id);

/** Every kind the boundary must refuse, made from an otherwise droppable task. */
function forbiddenVariants(h) {
  const id = h.ids.fence;
  const foreignCategory = { ...h.state, categories: h.state.categories.map((c) => (c.id === 'cat-home' ? { ...c, householdId: 'another-household' } : c)) };
  return [
    ['child (scope)', withTask(h.state, id, { scope: 'child' }), 'child'],
    ['child (subject member)', withTask(h.state, id, { subjectMemberId: h.ids.maya }), 'child'],
    ['co-parent shared', withTask(h.state, id, { scope: 'coparent-shared' }), 'shared'],
    ['delegated', delegate(h.state, makeCtx(), { about: { kind: 'task', id }, to: { kind: 'person', id: h.ids.dana } }), 'delegated'],
    ['fixed', withTask(h.state, id, { commitment: 'fixed' }), 'fixed'],
    ['high consequence', withTask(h.state, id, { consequence: 'high' }), 'high_consequence'],
    ['critical consequence', withTask(h.state, id, { consequence: 'critical' }), 'high_consequence'],
    ['another household', foreignCategory, 'unauthorized'],
  ];
}

describe('WP10 · the mutation boundary refuses on its own', () => {
  test('approveCapacityDropTask refuses every protected kind, whatever the caller did', () => {
    const h = overlapAndPressure();
    let offeredButRefused = 0;
    for (const [label, state, reason] of forbiddenVariants(h)) {
      assert.equal(capacityDropRefusal(state, state.tasks.find((t) => t.id === h.ids.fence)), reason, label);
      assert.equal(approveCapacityDropTask(state, makeCtx(), h.ids.fence), state, `${label}: the boundary dropped it`);
      if (offered(state, h.ids.fence)) offeredButRefused += 1;
    }
    // The guard is load-bearing: the capacity check itself OFFERS most of these, so only the boundary stops them.
    assert.ok(offeredButRefused >= 5, `only ${offeredButRefused} variants were offered by the capacity check`);
  });

  test('an ordinary flexible household task is still dropped by the boundary (no over-refusal)', () => {
    const h = overlapAndPressure();
    const next = approveCapacityDropTask(h.state, makeCtx(), h.ids.fence);
    assert.notEqual(next, h.state);
    assert.equal(next.tasks.find((t) => t.id === h.ids.fence).status, 'archived');
  });

  test("Today's own drop is unchanged: same states in, same states out, including the variants the new path refuses", () => {
    const h = pressureOnly();
    const id = h.ids.fence;
    const ctx = makeCtx();
    const plain = approveDropTask(h.state, ctx, id);
    assert.equal(plain.tasks.find((t) => t.id === id).status, 'archived');
    // A high-consequence flexible task: Today's existing path behaves exactly as before WP10 (it is NOT routed through the new guard).
    const high = withTask(h.state, id, { consequence: 'high' });
    assert.equal(approveDropTask(high, ctx, id).tasks.find((t) => t.id === id).status, offered(high, id) ? 'archived' : 'open');
    const src = readFileSync('src/domain/recommendationActions.ts', 'utf8');
    const today = src.slice(src.indexOf('export function approveDropTask'), src.indexOf('/**', src.indexOf('export function approveDropTask')));
    assert.doesNotMatch(today, /capacityDropRefusal/, "Today's drop must not change");
  });
});

describe('WP10 · binding: account, user, household, task, day, state', () => {
  const setup = () => {
    const h = overlapAndPressure();
    const p = issueDropProposal(h.state, DAY, h.ids.fence, NOW, ACCOUNT_A);
    assert.ok(p);
    return { h, p };
  };

  test('the proposal names every binding, and its key covers each one', () => {
    const { h, p } = setup();
    assert.deepEqual([p.accountId, p.userId, p.householdId, p.taskId, p.logicalDate, p.taskStatus], ['acct-a', h.state.user.id, h.state.household.id, h.ids.fence, DAY, 'open']);
    for (const field of ['accountId', 'userId', 'householdId', 'taskId', 'logicalDate', 'taskUpdatedAt', 'issuedAtMs']) {
      assert.notEqual(proposalKeyOf({ ...p, [field]: 'altered' }), proposalKeyOf(p), field);
    }
  });

  test('account switching: an approval issued under one account is refused under another, or when signed out', () => {
    const { h, p } = setup();
    for (const session of [ACCOUNT_B, { accountId: null }]) {
      const out = applyDropProposal(h.state, makeCtx(), p, approvalFor(p), session);
      assert.deepEqual([out.status, out.reason, out.state], ['refused', 'wrong_account', h.state]);
    }
  });

  test('another user or household on this device is refused', () => {
    const { h, p } = setup();
    const otherUser = { ...h.state, user: { ...h.state.user, id: 'user-other' } };
    assert.equal(applyDropProposal(otherUser, makeCtx(), p, approvalFor(p), ACCOUNT_A).reason, 'wrong_account');
    const otherHousehold = { ...h.state, household: { ...h.state.household, id: 'household-other' } };
    assert.equal(applyDropProposal(otherHousehold, makeCtx(), p, approvalFor(p), ACCOUNT_A).reason, 'wrong_household');
  });

  test('an altered proposal is refused: the approval was for a different key', () => {
    const { h, p } = setup();
    const approval = approvalFor(p);
    const altered = { ...p, taskId: h.ids.pantry };
    const out = applyDropProposal(h.state, makeCtx(), altered, approval, ACCOUNT_A);
    assert.deepEqual([out.reason, out.state], ['approval_mismatch', h.state]);
  });

  test('an approval marker alone is not authorization: a self-consistent forged proposal is still refused by revalidation and the boundary', () => {
    const { h } = setup();
    const state = withTask(h.state, h.ids.fence, { consequence: 'high' });
    const forged = { kind: 'drop_task', accountId: 'acct-a', userId: state.user.id, householdId: state.household.id, taskId: h.ids.fence, logicalDate: DAY, taskStatus: 'open', taskUpdatedAt: state.tasks.find((t) => t.id === h.ids.fence).updatedAt, issuedAtMs: NOW };
    const out = applyDropProposal(state, makeCtx(), forged, approvalFor(forged), ACCOUNT_A);
    assert.deepEqual([out.status, out.reason, out.state], ['refused', 'important_responsibility', state]);
  });

  test('stale: edited task, expired, another day, task no longer open', () => {
    const { h, p } = setup();
    const a = approvalFor(p);
    const edited = updateTask(h.state, makeCtx(NOW + 60_000), h.ids.fence, { title: 'Paint the fence white' });
    assert.equal(applyDropProposal(edited, makeCtx(), p, a, ACCOUNT_A).reason, 'changed_since_proposed');
    assert.equal(applyDropProposal(h.state, makeCtx(NOW + PROPOSAL_TTL_MS + 1), p, a, ACCOUNT_A).reason, 'expired');
    assert.equal(applyDropProposal(h.state, makeCtx(NOW, '2026-09-17'), p, a, ACCOUNT_A).reason, 'wrong_day');
  });

  test('duplicate: the same approval twice is applied once', () => {
    const { h, p } = setup();
    const first = applyDropProposal(h.state, makeCtx(), p, approvalFor(p), ACCOUNT_A);
    assert.equal(first.status, 'applied');
    const second = applyDropProposal(first.state, makeCtx(), p, approvalFor(p), ACCOUNT_A);
    assert.deepEqual([second.status, second.state], ['already_applied', first.state]);
  });

  test('concurrent: two proposals approved against the same starting state; the second to land conflicts', () => {
    const { h, p } = setup();
    const q = issueDropProposal(h.state, DAY, h.ids.pantry, NOW, ACCOUNT_A);
    const first = applyDropProposal(h.state, makeCtx(), p, approvalFor(p), ACCOUNT_A);
    const second = applyDropProposal(first.state, makeCtx(), q, approvalFor(q), ACCOUNT_A);
    assert.deepEqual([second.status, second.reason], ['refused', 'conflicting_decision']);
    assert.equal(second.state.tasks.filter((t) => t.status === 'archived').length, 1);
  });
});

describe('WP10 · one-tap undo', () => {
  const dropped = () => {
    const h = overlapAndPressure();
    const p = issueDropProposal(h.state, DAY, h.ids.fence, NOW, ACCOUNT_A);
    const out = applyDropProposal(h.state, makeCtx(), p, approvalFor(p), ACCOUNT_A);
    assert.equal(out.status, 'applied');
    return { h, p, out };
  };

  test('undo restores the task through the same state, records "keep my plan", deletes nothing, and stays valid', () => {
    const { h, out } = dropped();
    const undone = undoCapacityDrop(out.state, laterCtx(NOW + 5_000), out.undo, ACCOUNT_A);
    assert.equal(undone.status, 'undone');
    const task = undone.state.tasks.find((t) => t.id === h.ids.fence);
    assert.equal(task.status, 'open');
    assert.equal(undone.state.tasks.length, h.state.tasks.length);
    const last = undone.state.actions.at(-1);
    assert.deepEqual([last.type, last.approval, last.reason.consideredTaskId], ['daily_load.keep_capacity_plan', 'declined', h.ids.fence]);
    assert.ok(undone.state.actions.some((a) => a.type === 'daily_load.drop_task'), 'the history keeps the drop');
    assert.equal(validateAppState(undone.state).ok, true);
  });

  test('undo twice: the second is refused, and a replayed approval cannot drop it again', () => {
    const { p, out } = dropped();
    const once = undoCapacityDrop(out.state, laterCtx(NOW + 5_000), out.undo, ACCOUNT_A);
    const twice = undoCapacityDrop(once.state, laterCtx(NOW + 6_000), out.undo, ACCOUNT_A);
    assert.deepEqual([twice.reason, twice.state], ['already_undone', once.state]);
    const replay = applyDropProposal(once.state, laterCtx(NOW + 7_000), p, approvalFor(p), ACCOUNT_A);
    assert.deepEqual([replay.status, replay.reason, replay.state], ['refused', 'decision_reversed', once.state]);
  });

  test('account switching: an undo handle from another account, user or household is refused', () => {
    const { out } = dropped();
    assert.equal(undoCapacityDrop(out.state, laterCtx(NOW), out.undo, ACCOUNT_B).reason, 'wrong_account');
    const otherHousehold = { ...out.state, household: { ...out.state.household, id: 'household-other' } };
    assert.equal(undoCapacityDrop(otherHousehold, laterCtx(NOW), out.undo, ACCOUNT_A).reason, 'wrong_household');
  });

  test('a later edit wins: a task written after the drop (here or synced from another device) is not overwritten', () => {
    const { h, out } = dropped();
    const later = withTask(out.state, h.ids.fence, { title: 'Paint fence (renamed elsewhere)', updatedAt: new Date(NOW + 60_000).toISOString() });
    const res = undoCapacityDrop(later, laterCtx(NOW + 90_000), out.undo, ACCOUNT_A);
    assert.deepEqual([res.reason, res.state], ['changed_since_drop', later]);
  });

  test('ownership and shared responsibilities win: a task handed to someone, made a child\'s or shared since, is not restored', () => {
    const { h, out } = dropped();
    const handed = delegate(out.state, makeCtx(NOW + 30_000), { about: { kind: 'task', id: h.ids.fence }, to: { kind: 'person', id: h.ids.dana } });
    assert.equal(undoCapacityDrop(handed, laterCtx(NOW + 40_000), out.undo, ACCOUNT_A).reason, 'involves_another_member');
    const shared = withTask(out.state, h.ids.fence, { scope: 'coparent-shared' });
    assert.equal(undoCapacityDrop(shared, laterCtx(NOW + 40_000), out.undo, ACCOUNT_A).reason, 'involves_another_member');
  });

  test('only today: yesterday\'s drop is not undone by a stale one-tap control', () => {
    const { out } = dropped();
    assert.equal(undoCapacityDrop(out.state, laterCtx(NOW, '2026-09-17'), out.undo, ACCOUNT_A).reason, 'not_today');
  });

  test('the boundary undo re-checks on its own (called directly, it still refuses a changed task)', () => {
    const { h, out } = dropped();
    const later = withTask(out.state, h.ids.fence, { updatedAt: new Date(NOW + 60_000).toISOString() });
    assert.equal(undoCapacityDropTask(later, laterCtx(NOW + 90_000), out.undo.actionId), later);
    const shared = withTask(out.state, h.ids.fence, { scope: 'child' });
    assert.equal(undoCapacityDropTask(shared, laterCtx(NOW + 90_000), out.undo.actionId), shared);
  });

  test('an undone drop is not evidence for a weekday pattern', () => {
    const { out } = dropped();
    const undone = undoCapacityDrop(out.state, laterCtx(NOW + 5_000), out.undo, ACCOUNT_A);
    const skipped = out.state.observations.at(-1);
    assert.equal(skipped.outcome, 'skipped');
    assert.ok(undoneDropObservationIds(undone.state).has(skipped.id));
    assert.equal(undoneDropObservationIds(out.state).has(skipped.id), false, 'a drop she kept still counts');
    // Detection runs on the undone state without counting it (smoke: no throw, and no candidate can cite it).
    const candidates = detectPatternCandidates(undone.state, '2026-09-23', emptyLedger());
    for (const c of candidates) assert.ok(!(c.observationIds ?? []).includes(skipped.id));
  });

  test('the undo travels by the existing sync: only an ordinary task status change and an action record', async () => {
    const { toCloudRow } = await import('../../src/domain/sync/projection.ts');
    assert.equal(typeof toCloudRow, 'function');
    const { h, out } = dropped();
    const undone = undoCapacityDrop(out.state, laterCtx(NOW + 5_000), out.undo, ACCOUNT_A);
    const changedTasks = undone.state.tasks.filter((t, i) => t !== out.state.tasks[i]);
    assert.deepEqual(changedTasks.map((t) => t.id), [h.ids.fence]);
    const before = out.state.tasks.find((t) => t.id === h.ids.fence);
    const after = changedTasks[0];
    const diff = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k])).sort();
    assert.deepEqual(diff, ['status', 'updatedAt']);
    assert.equal(undone.state.actions.length, out.state.actions.length + 1);
  });

  test('no model path: nothing in the approval or recovery modules can be reached from a provider answer', () => {
    for (const f of ['src/domain/intelligence/approvals.ts', 'src/domain/intelligence/recovery.ts', 'src/domain/intelligence/undoneDrops.ts']) {
      const src = readFileSync(f, 'utf8');
      assert.doesNotMatch(src, /lifeReasoning|reasoningContract|ProviderAnswer|fetch\(|supabase/i, f);
    }
    const reasoning = readFileSync('src/domain/intelligence/lifeReasoning.ts', 'utf8');
    assert.doesNotMatch(reasoning, /approveCapacityDropTask|applyDropProposal|undoCapacityDrop|archiveTask/);
  });
});
