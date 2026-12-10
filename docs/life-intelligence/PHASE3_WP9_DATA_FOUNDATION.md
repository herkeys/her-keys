# Life Intelligence Phase III · WP9 Durable data foundation

December 10, 2026 · `feature/life-intelligence-phase3`.

Scope of this work package:
- **Two additive migrations, applied to scratch local databases only.**
- No hosted Staging or Production migration.
- Not applied to the shared local default database.

## 1. Review first: the pattern ledger reuses Pattern and EvidenceLink

Build 4 already has a durable, owner-private, synced inference store:
- **`public.patterns`** holds a pattern's kind, weekday, time bucket and status (`candidate | confirmed | rejected | retired`). It records first and last observed dates. Provenance is pinned to `ai-inference`. Its rule is that a pattern is confirmed only when she establishes it.
- **`public.evidence_links`** links a pattern to the observations that support it. A link never changes once written.

The Phase II ledger (`intelligence/patterns.ts`) holds the same decision plus five details. A new collection would have been a second source of truth for one decision, so **Migration B extends `patterns`** instead.

| Phase II ledger | Durable home |
|---|---|
| decision confirmed / rejected / removed | `status` confirmed / rejected / **retired** (history kept, may be offered again) |
| she confirmed it | existing `confirmPattern`, which promotes confidence to `established` (only she can) |
| minutes kept free | `minutes_kept_free` (0–240; only on confirmed or retired) |
| decided on | `decided_on` |
| evidence at decision | `evidence_weeks` / `evidence_weeks_observed`, plus **`evidence_links`** to the observations |
| needs review | `review_status` (`needs_review` only on a confirmed pattern; NULL reads as `none`) |

`src/domain/intelligence/patternStore.ts` connects the two:
- `ledgerFromPatterns` turns durable rows into the Phase II ledger, so every Phase II rule (offering, re-offering, review, planning effect) applies unchanged.
- The write actions are `confirmWeekdayPattern`, `rejectWeekdayPattern`, `editWeekdayPattern`, `removeWeekdayPattern` and `flagPatternsForReview`.
- Each action goes through the existing `proposePattern`, `confirmPattern` and `rejectPattern` transitions.

## 2. Migration A: capacity and meal effort

File: `20261210090000_li03_capacity_meal_effort.sql`

| Table | Column | Rule | Meaning when NULL |
|---|---|---|---|
| `capacity_profiles` (owner-private) | `work_start_minutes`, `work_end_minutes` | both or neither; 0–1440; start < end | no working hours set |
| | `preferred_daily_load_minutes` | 0–1440 | no preference |
| | `weekday_capacity_minutes smallint[]` | exactly 7 values, no NULL element, 0–1440 each | no weekday preference |
| `meal_plan_entries` (household) | `cleanup_minutes` | 0–240 | not entered, never estimated |
| | `effort_source` | `user` or `estimate` | unknown or pre-WP9 |
| | `prep_task_id` | FK `(prep_task_id, household_id)` to `tasks`, `ON DELETE SET NULL (prep_task_id)`, plus a guard | no explicit preparation task |

**The prep-task guard** (`private.guard_meal_prep_task`, SECURITY INVOKER, not callable by clients):
- The task must be in the same household.
- It must not be owner-private (personal, professional or co-parent-shared), so a shared meal never points at someone's private item.
- It must be visible under the caller's own RLS.
- Her private task, another household's task and a task that doesn't exist all get the same error message.

**Explicit meal–task association (WP7 requirement, now durable).** `mealWorkFor`:
- Suppresses a meal's prep minutes only when its own `prepTaskId` names an open task that day. An unrelated Meals task never suppresses them.
- Counts cleanup minutes on their own. A prep task never covers cleanup.

**Review of whether explicit associations are required.** Yes. The Phase II rule ("any open Meals task that day covers every meal's prep") undercounted, as WP7 measured on P13. A single nullable link is the smallest association that is correct. It is one-to-one from the meal side, because a meal has one preparation.

## 3. Precedence: one source of truth per weekday

Two durable rows could otherwise both describe a weekday: her `weekdayCapacityMinutes`, and a confirmed weekday pattern's `minutesKeptFree`. The rule, in `weekdayCapacitySource` and `applyWeekdayCapacity`:

1. **Her explicit weekday capacity wins outright** on any weekday she set. A pattern never overrides her number and is not also applied on top of it.
2. Otherwise, a **confirmed** weekday pattern keeps the room she chose free (the Phase II arithmetic, unchanged).
3. Otherwise, nothing applies: only the day window.

**Synchronization.** Nothing is copied between the two stores:
- Confirming a pattern never writes capacity.
- Setting capacity never edits a pattern. Both are tested.
- Each store syncs as its own owner-private row, and every device computes the answer itself, so the two cannot disagree after sync.
- Her weekday number can shorten the day window but never lengthens it. A zero-capacity day leaves no room.
- A confirmed pattern on a weekday she has set remains visible for review, marked as not applied (WP11).

**Daily Load is not affected by this work package.** `dailyLoadOptionsFor` does not read the new fields (tested). WP11 decides which caller applies the precedence, and only behind the experimental flag.

## 4. Additive and backward compatible

| Requirement | Evidence |
|---|---|
| Additive only | Columns, CHECKs, one FK, one index, one guard function and its trigger, and column-level grants. No DROP, ALTER COLUMN, RENAME or data rewrite. The fingerprint shows **0 facts removed** |
| Safe nullable defaults | All 12 columns are nullable with no default (`review_status` was NOT NULL DEFAULT `'none'` in the first draft; see §7) |
| Shipped migrations unchanged | Generator `--check`: "foundation SQL is up to date". `specAsCreated` removes the new columns. `migrationChain`: every earlier migration is byte-identical |
| Least privilege | Column-level INSERT/UPDATE only. No DELETE or TRUNCATE. anon holds nothing. The guard is not executable by clients |
| RLS, account and household isolation | Existing policies apply unchanged. Suite 84 shows that a same-household adult can neither read nor update her capacity or patterns, and another household sees nothing |
| Change log and sync | No new table, so there is no change-log or `sync_push` re-declaration. Suite 84 shows the existing log records meal and pattern edits. Node tests round-trip every new column through `toCloudRow` and `applyCloudRow` |
| Replay | A row from before the migration applies as "not set". Applying it twice is idempotent. Persisted pre-WP9 state still validates |
| Conflict | An older client's UPDATE names only Build 4 columns (`specAsCreated(...).updatable`), so it can never overwrite the new values. A row synced to or from an older client cannot hold an invalid value |
| Account deletion and retention | Capacity and patterns cascade with the profile (unchanged). Deleting a task clears only the meal's link; the meal and its household remain (suite 84) |
| Populated upgrade | `supabase/tests/li03-upgrade.mjs`: rows existing before the upgrade are byte-identical (values, revision, `updated_at`). The migrations write **no** change-log entries. New columns read "not set". All 9 rules are validated. The old rows accept new values afterwards |
| Migration chain | Registered as `LI03_CAPACITY` and `LI03_PATTERN`, LF-pinned in `.gitattributes`. The fixed `POST_CERT_CHAIN` list in `migrationChain.test.mjs` gained the two entries, and nothing else changed |

## 5. Schema fingerprint (`supabase/tools/li03-fingerprint.mjs`, `baselines/li03-local-fingerprint.json`)

| | Facts | Digest |
|---|---|---|
| Scratch database, chain before LI03 | 5,934 | `27d2dc44e6eb0e729a6e2eece9b0440b` |
| Scratch database, whole chain | 5,983 | `8db90abc9553250cdebd58facc421b25` |
| Migration A delta | +31 (7 columns, 6 constraints, 1 function, 1 index, 14 column privileges, 1 function privilege, 1 trigger) | removed 0 |
| Migration B delta | +18 (5 columns, 3 constraints, 10 column privileges) | removed 0 |
| Upgrade path equals a fresh install | **yes**, fact for fact | |

These are scratch-database numbers. A bare `CREATE DATABASE` lacks 7 Supabase-init privilege facts that the shared default database has. The deltas transfer to any database holding the earlier chain.

## 6. Test results

| Suite | Result |
|---|---|
| `supabase/tests/84-li03-capacity-pattern.sql`, real PostgreSQL 17 with real roles and JWT claims | 32/32 checks (including environment checks) |
| `supabase/tests/li03-upgrade.mjs` (populated upgrade) | 7/7 |
| Full backend harness, with WP9 | 1,735/1,745 |
| Full backend harness at `54c3818` (before WP9, same command) | 1,709/1,719 |
| The 10 harness failures | **Identical in both runs** (pre-existing post-certification pins on table counts, server-table policies and token-column names). WP9 adds 26 checks and all of them pass |
| `wp9Migrations.test.mjs` (new) | 20/20 |
| Life-intelligence suites, plus `migrationChain` and `foundationSpecs` | 289/289 |
| Full app suite (`tests/**/*.test.mjs`, 5,988 tests) | first run: 14 failed. 12 were older tests that deep-compare exact meal shapes or the exact meal column list; fixed as disclosed below (affected files re-run: 89/89 and 4 files green). The other 2 are the boundary scan's G and ancestry checks (shared checkout only; verified in the clean clone at certification) |
| `tsc --noEmit` | clean |
| Boundary scan | only G (sibling ancestry in a shared checkout; verified in the clean clone at certification) |

**Existing files changed, disclosed:**

| File | Change |
|---|---|
| `tests/migrationChain.test.mjs` | Two entries added to the fixed post-certification list |
| `tests/life-intelligence/wp2DataFoundation.test.mjs` | The "no prep" line also reports `cleanupMinutes: null` |
| `scripts-dev/meals-boundary-scan.cjs` | The lane registers its two migrations (the mechanism other lanes use) and **one new lane property, `mealFields`**. Guard B now requires exactly `slot`, `status` plus fields a lane names, and still fails on any other field. **This expands an allow-list; its justification is the authorized Migration A** |
| `tests/support/legacyShapes.mjs` | `V4_ROW_ADDITIONS.meals` declares the three fields. This is the registry Feature 08 used for `slot`/`status`; the "honestly unknown" check on each one still applies |
| `tests/support/richHousehold.mjs`, `tests/foundationAcceptance.test.mjs`, `tests/foundationAcceptance3.test.mjs`, `tests/meals/mealPlanEntry.test.mjs` | One meal literal each gains the three fields as null. No assertion changed |
| `tests/meals/sync.test.mjs` | **Allow-list expansion, documented:** the exact meal push column list names `cleanup_minutes`, `effort_source` and `prep_task_id`. None holds free text. Three new assertions require each to be null for a meal that never set it. The title-leak check is unchanged |
| `src/domain/sync/foundationSpecs.ts` | New `COLUMN_EXTENSIONS` mechanism, the scalar-column twin of the existing `REF_EXTENSIONS` |

## 7. Defect found and fixed during WP9

The first draft made `patterns.review_status` NOT NULL DEFAULT `'none'`. A Node replay test showed the problem: a pattern row from before Migration B applies on the device as `''`, which the local schema refuses. A device would then hold invalid state, and a later push could fail. The column is now nullable like the others, with NULL meaning "none", and the test asserts the replayed state validates.

## 8. Gaps

| ID | Item | Status |
|---|---|---|
| LI-P3-08 | Hosted migration of A and B | **NOT AUTHORIZED.** Release order: migrations before any client sends the columns |
| LI-P3-09 | Applying the migrations to the shared local default database | Not done on purpose (other sessions share it). Evidence uses scratch databases only |
| LI-P3-10 | A task whose scope later becomes owner-private keeps an existing meal link | Documented. The guard checks only when the link is written |
| LI-P3-11 | 10 pre-existing backend harness failures at the Phase II head | Pre-existing, identical before and after; not caused by Life Intelligence. Recorded for the owner |
