# Life Intelligence Phase III · WP10 Approval and recovery certification

December 10, 2026 · `feature/life-intelligence-phase3`. Local code only. Nothing is wired to a screen in WP10; WP11 exposes it behind the off-by-default demo flag.

## 1. Protections moved into the mutation boundary

`approveCapacityDropTask` (`src/domain/recommendationActions.ts`) now refuses on its own, by returning the unchanged state, any task for which `capacityDropRefusal` gives a reason:

| Refusal | Condition (facts on the task and household only) |
|---|---|
| `unauthorized` | the task's category is missing or belongs to another household |
| `child` | scope `child`, or `subjectMemberId` names one of her children |
| `shared` | scope `coparent-shared` |
| `delegated` | a live hand-off: a responsibility held by someone other than her in `owned`, `requested`, `acknowledged` or `accepted` |
| `fixed` | commitment `fixed` |
| `high_consequence` | consequence `high` or `critical` |

The proposal issuer, the revalidator and the undo all use the same single definition. The capacity check itself **offers** at least five of the eight test variants, so the boundary guard is load-bearing. A mutant that removes it fails the suite.

**Today is unchanged.** `approveDropTask` (Today's own drop) does not call the new guard; a test asserts this against the source, and its outcomes match the earlier behaviour.

**Gap LI-P3-12 (recorded, not changed).** Today's existing drop can still archive a flexible task whose consequence is high, because Today's behaviour may not change in this phase. The owner decides whether Today should adopt the same guard.

## 2. Binding and the authorization contract

A `DropProposal` carries six bindings:
- `accountId`: the signed-in account, null when none
- `userId`
- `householdId`
- `taskId`
- `logicalDate`
- `taskStatus` and `taskUpdatedAt`, together with `issuedAtMs`

An approval is `{ approvedBy: 'user', proposalKey }`: it approves **one** proposal by a key covering every binding. It is not treated as authorization. `applyDropProposal(state, ctx, proposal, approval, session)` checks the following in order, then the boundary checks again:

1. The approval is hers (`not_approved`).
2. The approval is for this exact proposal (`approval_mismatch`, so an altered proposal is refused).
3. The account and user signed in now match the proposal (`wrong_account`, which covers account switching and signing out), and so does the household (`wrong_household`).
4. The drop has not already been made: same proposal applied twice gives `already_applied`; a drop she has since undone gives `decision_reversed`, so a replayed approval never re-drops.
5. No other capacity decision has been made today (`conflicting_decision`, which covers concurrent approvals).
6. Revalidation: `expired` (30 minutes), `wrong_day`, `task_missing`, `task_not_open`, `changed_since_proposed`, a protected kind (mapped from the boundary's reason), `no_capacity_conflict`, `not_offered`.
7. The boundary itself (`refused_by_boundary`).

A forged but self-consistent proposal with a matching approval is still refused (test: high-consequence task gives `important_responsibility`).

**No model execution.**
- No model ever calls the approval or recovery modules; they contain no provider, fetch or Supabase reference (tested).
- `lifeReasoning.ts` references none of the mutation functions (tested).
- A model's text can at most become a proposal that she then approves.

## 3. One-tap undo

The mutation is `undoCapacityDropTask` in `recommendationActions.ts`, beside the drop, written in the style of `undoRecommendedMove`.

**What it does**
- The task returns from `archived` to `open`; only `status` and `updatedAt` change (tested). The existing task sync carries this as an ordinary update.
- It records `daily_load.keep_capacity_plan` naming the task. The history keeps both decisions, and the day's one capacity decision stays made.

**The caller layer.** `intelligence/recovery.ts` writes nothing itself (a source-level test now covers it, `undoneDrops.ts`, and `approvals.ts`). It checks the binding, explains a refusal truthfully, and calls the boundary, which checks again on its own.

| Refused | Why |
|---|---|
| `wrong_account`, `wrong_household` | the undo handle was issued in a different account, user or household |
| `not_today`, `no_such_drop`, `already_undone` | a stale or repeated one-tap control |
| `changed_since_drop` | any write after the drop (here, or synced from another device) changed `updatedAt`, so the newer value wins |
| `involves_another_member`, `not_this_household` | since the drop the task was handed to someone, made a child's, made shared, or moved out of the household |

**Learning stays honest.** The drop's `skipped` observation is append-only history, so it stays. Pattern detection excludes observations whose drop was undone (`undoneDropObservationIds`). A drop she kept still counts.

## 4. Evidence

| Check | Result |
|---|---|
| `wp10Approval.test.mjs` (new) | 21/21 |
| Mutant: boundary guard removed | caught (1 test fails) |
| Mutant: undo's "edited since" check removed, in both layers | caught (2 tests fail) |
| Life Intelligence suites plus related Daily Load, Today and recommendation suites | 370/370 |
| `tsc --noEmit` | clean |
| Boundary scan | only G (shared checkout) |

**Existing tests changed (disclosed)**

`tests/life-intelligence/wp6Actions.test.mjs`:
- Calls pass a session and use `approvalFor(p)`.
- The two forged proposals carry binding fields.
- The import assertion still requires the boundary import, now alongside the shared eligibility check.
- The no-write-path assertion is **extended** to `recovery.ts` and `undoneDrops.ts`, and also forbids `status: 'open'`.
- No assertion was removed.

`tests/life-intelligence/wp7Refinement.test.mjs`: one call passes a session.

## 5. Gaps

| ID | Item | Status |
|---|---|---|
| LI-P3-12 | Today's own drop does not use the new guard (high-consequence flexible tasks) | DEFERRED to owner; Today unchanged by mandate |
| LI-P3-13 | The account id comes from the caller's session; the domain state holds no account id | Documented; WP11 passes the runtime's account |
| LI-P3-14 | Undo is same-day only | By design (matches move undo) |
