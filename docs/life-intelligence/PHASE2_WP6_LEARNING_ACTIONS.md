# Life Intelligence Phase II · WP6 User-controlled learning and actions

December 10, 2026 · `feature/life-intelligence-phase2` · decision basis: OD-LI-03, OD-LI-06

## Implementation summary

| Piece | File | What it does |
|---|---|---|
| Drop in the existing boundary | `src/domain/recommendationActions.ts`: `approveCapacityDropTask` | The **same** drop as Today's (same `daily_load.drop_task` record, `skipped` observation, archive and sync), eligible while capacity pressure **exists** under another primary issue (OD-LI-06). `approveDropTask` is unchanged; both share one private `dropOfferedTask` |
| Proposal lifecycle | `src/domain/intelligence/approvals.ts` | `issueDropProposal` → `revalidateDrop` → `applyDropProposal`. A proposal is a deterministic snapshot (task, day, `updatedAt`, issue time) with no model text |
| Confirmed patterns | `src/domain/intelligence/patterns.ts` | Local detection of one narrow pattern (plans on a weekday repeatedly not happening). Confirm, edit, reject and remove. Rejected patterns are suppressed until new evidence; confirmed ones are reviewed when the evidence fades. Only confirmed patterns influence planning |

## OD-LI-06 conditions → evidence (`tests/life-intelligence/wp6Actions.test.mjs`)

| # | Condition | How | Test |
|---|---|---|---|
| 1 | Explicit approval | `approval.approvedBy === 'user'` or refused; `null`, `gemini` and `system` are refused | ✔ |
| 2 | Task still exists | `task_missing`, `task_not_open` | ✔ |
| 3 | Correct account and household scope | Local state is the signed-in account's household. `child` and `coparent-shared` scope refused; server sync enforces account scope as today | ✔ (local), unchanged sync |
| 4 | Revalidated immediately before execution | `applyDropProposal` revalidates, then the boundary re-checks again | ✔ |
| 5 | Drop ≠ delete | Archived; task count unchanged | ✔ |
| 6 | Stale rejected | Edited since proposed, expired (30 min), another day | ✔ |
| 7 | Duplicates idempotent | Second identical approval → `already_applied`, state reference unchanged | ✔ |
| 8 | Conflicts need renewed confirmation | Any other capacity decision today → `conflicting_decision` | ✔ |
| 9 | Shared responsibilities respect roles | A task handed to a person (requested, acknowledged or accepted) → `involves_another_member` | ✔ |
| 10 | Gemini never modifies state | No model text in a proposal; approval must be the user's; a forged proposal goes through the same revalidation | ✔ |
| 11 | Existing boundaries intact | Writes only via `recommendationActions`; static test forbids direct writes in `approvals.ts`. Calendar mutation guard unchanged | ✔ |
| 12 | Never drop important responsibilities for a score | Fixed or high-consequence tasks are never offered; a forged proposal → `important_responsibility` | ✔ |
| 13 | No silent change to another member's commitments | Child, co-parent-shared and handed-off tasks refused | ✔ |
| 14 | Preserve recovery | Archive semantics and the action record's `before`/`after` are preserved exactly as Today's drop. **Pre-existing:** no one-tap undo exists for a drop (only for moves); see LI-P2-12 | Preserved, not extended |

Today's existing drop still acts **only** while pressure is the verdict Today shows (tested). The new eligibility is reachable only through the WP6 lifecycle.

## OD-LI-03 conditions → evidence

| # | Condition | How |
|---|---|---|
| 1 | Confirmed may influence planning | `applyConfirmedPatterns` keeps her chosen minutes free on that weekday. A test shows it turning a 900-minute day from no pressure into 60 minutes of pressure |
| 2 | Unconfirmed never silently becomes profile | Candidates are computed on demand and never stored; an empty ledger leaves options deep-equal |
| 3 | Bounded, reviewable retention | Ledger capped at 20 decisions, plain value |
| 4 | Review, edit, confirm, reject, remove | All five tested |
| 5 | Sufficient evidence | ≥ 3 distinct weeks within 56 days, and at least 60% of the weeks observed |
| 6 | Repeated vs one-time | Two weeks → no candidate |
| 7 | No reappearing after rejection | Hidden until ≥ 2 more qualifying weeks, all after the rejection (+1 week stays hidden) |
| 8 | Reconsideration when circumstances change | Confirmed but unsupported → `patternsNeedingReview` (not silently kept or dropped); removing a decision makes it eligible again |
| 9 | No sensitive inference | Phrased about the schedule; test forbids diagnostic and judgemental words; wellbeing and relationship tasks excluded |
| 10 | No child profiles | Child and co-parent-shared tasks excluded |
| 11 | No hidden surveillance | Uses only the existing bounded observation log (`MAX_LOCAL_OBSERVATIONS`); collects nothing new |
| 12 | Ownership, retention, deletion | Derived from the account's own local state; deleted with it. Durable ledger storage NOT BUILT (below) |

Patterns never reach a model. The packet carries four observation counts only (WP3).

## Test results

| Suite | Result |
|---|---|
| `wp6Actions.test.mjs` | 20 / 20 |
| `npx tsc --noEmit -p .` | Clean |
| Full regression | See the certification report (run on the final commit) |

## Limitations and deferred items

| ID | Item | Status |
|---|---|---|
| LI-P2-11 | **Durable storage of the pattern ledger** | **DEFERRED.** It needs a new durable collection, an additive migration, RLS, sync kind and fingerprint, which is an owner decision. The domain is complete and tested as a value |
| LI-P2-12 | One-tap undo of a drop | Pre-existing gap (moves have undo, drops don't). Not added, to avoid a new write path without a decision |
| LI-P2-13 | No screen yet offers the personalised drop or the pattern review | DEFERRED to a UI decision. The WP5 card deliberately has no buttons |
| LI-P2-14 | Household-scope check is local (one household per device state); server-side account scope is the existing sync's | Documented; unchanged |

## Required management decisions

1. Approve a durable, owner-private pattern ledger (additive migration), or keep patterns session-only.
2. Approve the UI that would offer the personalised drop and pattern review (WP5 card actions).
3. Decide whether a drop should gain a one-tap undo like moves.
