# Life Intelligence Phase II · WP2 Cross-module intelligence data foundation

December 10, 2026 · `feature/life-intelligence-phase2` · decision basis: OD-LI-02, OD-LI-05 (calendar), OD-LI-01 (minimisation unchanged)

## Implementation summary

| Area | What changed |
|---|---|
| Capacity profile integration | The stored `CapacityProfile` (day window, transition buffer) is now an **input to the one Daily Load reasoning** through optional `DailyLoadOptions`. `dailyLoadOptionsFor(state, date)` in `src/domain/dailyLoadContext.ts` is the single builder. Today, the approval boundary (`todaysIssues`), the day tier, tomorrow's preview, the upcoming item, the Premium review, the schedule card and Calendar (classification, open windows, narrow transitions) all read it. |
| One implementation | `capacityArithmetic` in `dailyLoadIssues.ts` is the only available/needed calculation. Premium review's private copy and the Phase I intelligence copy were replaced by it, and `intelligence/capacity.ts` now delegates to `assessDailyLoadIssues`. |
| Copy | When the buffer is hers, the reason says "the 60 you set", never "by default". |
| Meal preparation | Minutes she entered on an active meal count as household work (demand, never a drop candidate). Nothing is estimated. **No double counting**: when an open Meals task is on that day's list, the meal's prep isn't added again (meal tasks aren't linked to meals, so the work is counted once, as the task). Each meal's treatment is reported (`counted`, `not_entered`, `covered_by_meal_task`). |
| Calendar commitment normalization | `intelligence/commitments.ts`: connected-calendar events become read-only busy time once. Excluded and counted: linked to a Her Keys event, same start and title as a Her Keys event (case and spacing ignored), the same event in two connected calendars, cancelled, free (transparent), all-day or untimed, outside the horizon. Past-midnight events are clipped to her day. |
| Read-only busy time | `DailyLoadOptions.readOnlyBusy` reduces available minutes and is never an overlap, a candidate or a canonical event. Only the intelligence layer passes it, and only when a calendar is connected. |
| Cross-module relationships | New finding `deadline_cluster`: three or more open tasks due inside two consecutive days within the week, at least one with no time set aside. One finding for the cluster, decision left to her. |
| Responsibility attribution | Unchanged from Phase I and still deterministic: child events carry `handled_by:self`, a handoff state, the helper's ref, or nothing; nothing recorded plus a conflict is a `child_coverage_gap`. |
| Missing data | Default durations, missing travel, meal prep not entered, default capacity and no connected calendar stay explicit unknowns. |

## Data-model change inventory

**No durable schema, table, sync kind, migration or stored field was added or changed in WP2.** All inputs already existed (`CapacityProfile` since Build 4, `MealPlanEntry.prepMinutes` since Build 4, `externalReferences`).

Proposed for a later, separately approved migration (OD-LI-02 permits proposing them; condition 10 forbids hosted migration). Every field would be additive, nullable and default to "not set":

| Proposed field | On | Type | Why | Default behaviour when null |
|---|---|---|---|---|
| `cleanupMinutes` | `MealPlanEntry` (meal facets) | int 0–240, nullable | Cleanup is approved input; no field exists today | Not counted; reported as unknown |
| `effortSource` | `MealPlanEntry` | `'user' \| 'estimate'`, nullable | Distinguish her number from an estimate (condition 5) | Treated as her number only when she entered it |
| `workStartMinutes`, `workEndMinutes` | `CapacityProfile` | int, nullable | Working hours as a capacity input | Work events only |
| `preferredDailyLoadMinutes` | `CapacityProfile` | int 0–960, nullable | "Preferred workload" without a questionnaire | Window arithmetic only |
| `lowerCapacityWeekdays` | `CapacityProfile` | int[] (0–6), nullable | Target of confirmed patterns (OD-LI-03, WP6) | No weekday adjustment |

A migration would follow the established additive pattern: new nullable columns on `meal_plan_entries` and `capacity_profiles` with CHECK constraints, column-level grants, `foundationSpecs` sync entries and a fingerprint update, tested only against the local database. **None of this is written or applied in WP2.**

## Automated test results

| Suite | Result |
|---|---|
| `tests/life-intelligence/wp2DataFoundation.test.mjs` (new, 16 tests) | 16 / 16 pass |
| Phase I suite `lifeIntelligence.test.mjs` | 53 / 53 pass |
| `npx tsc --noEmit -p .` | Clean |
| Full repository suite in this worktree (before the guard update) | 5,837 / 5,841. Two genuine Calendar guard failures (fixed below) and the local-only boundary finding G |
| Calendar guards + boundary scan after the guard update | Calendar guards pass. Boundary scan: B, C, D, E, F, H clear; only G remains, which fires because `feature/build5-…` and `feature/life-intelligence-phase1` exist in this checkout as ancestors of HEAD |

**Guard update, stated plainly.** `tests/calendarValidation.test.mjs` holds Calendar to foundation vocabulary and to read-only imports. WP2 adds three read-only foundation names to its allow-lists (`loadTierForBufferWith`, `DailyLoadOptions`, `capacityWindowFor`), each with a comment giving the reason. No assertion was removed or loosened beyond those names, and they weren't routed through another module to dodge the scan.

## Backward-compatibility evidence

- On every demo-household day from −3 to +10, with no profile and no meal prep, `dailyLoadFor(...).issues` deep-equals the pre-Phase-II `assessDailyLoadIssues` output (primary, tier, overlaps, transitions, pressure, overdue, focus), and the shared tier matches.
- `loadTierForBufferWith(b, 45) === loadTierForBuffer(b)` for every buffer from −30 to 120.
- No screen sets a capacity profile yet (`setCapacity` has no UI caller), so existing users see no change until they choose to set one.

## Security and privacy findings

- Nothing new reaches the model: busy time from a connected calendar is still labelled generically, its title and location never leave the device, and locations are counted as withheld.
- Normalization is pure and never writes canonical state (tested).
- Read-only busy time can't become a drop or move candidate.

## Architecture decisions

- **AD-P2-01:** capacity personalisation is an optional parameter of the existing Daily Load functions, not a parallel engine.
- **AD-P2-02:** `dailyLoadContext.ts` is the only place that turns canonical state into Daily Load options.
- **AD-P2-03:** meal prep is counted once, and a Meals task on the same day wins, because the two can't be linked truthfully yet.

## Updated gap register (WP2 rows)

| ID | Gap | Status |
|---|---|---|
| LI-G03 | Meal prep never read | **Closed in reasoning.** Still no screen writes it (Meals UI field, WP5 candidate) |
| LI-G05 | Capacity profile never read | **Closed.** Every state-aware Daily Load reader uses it |
| LI-G06 | Connected calendar ignored by load and conflicts | **Closed in the intelligence layer** (normalized, read-only busy time). Today's single verdict still excludes it until WP5 decides presentation |
| LI-P2-01 | No UI to set or override the capacity profile (OD-LI-02 condition 8) | Open: WP5 |
| LI-P2-02 | Cleanup time and preferred workload have no field | Open: proposed fields above; owner migration approval needed |
| LI-P2-03 | `loadTierOf(assessment)` and Calendar `geometry.ts` gap tiers have no state, so they still use the default buffer | Open, low: both are display helpers. The verdict, approvals and Calendar classification are personalised |
| LI-P2-04 | Meal tasks can't be linked to meals | Open: the counted-once rule is conservative; a truthful link needs a data-model decision |

## Remaining limitations

- Personalisation covers the day window and transition buffer only; energy, preferred workload and weekday adjustments need the proposed fields.
- Calendar normalization treats identical title and start as the same commitment. A renamed or shifted copy is not detected.

## Future management decisions

- Approve the proposed additive fields and a local-only migration (cleanup, effort source, working hours, preferred load, lower-capacity weekdays).
