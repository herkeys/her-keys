# Life Intelligence Phase III · WP7 Deterministic reasoning refinement

December 10, 2026 · `feature/life-intelligence-phase3` (from Phase II head `64fa144`) · addresses LI-P2-05, LI-P2-06

## Method (independence first)

1. Commit `8caaad1` froze a **new** fictional dataset (`tests/life-intelligence/phase3Dataset.mjs`) and the evaluator (`evaluatePhase3.mjs`). It ran the **unchanged Phase II engine** on it first, and saved `evidence/eval-phase3-p3-before.json` and `eval-phase3-heldout-before.json`.
2. The engine changes came after that. The dataset was not edited afterwards.
3. Phase I (`scenarios.mjs`) and Phase II (`heldout.mjs`) datasets and their evidence files are untouched.
4. **Intent independence.** The intent patterns were written after seeing the 16 misses in `P3_INTENTS`, so that list is no longer independent. A **sealed** 30-phrase set (`phase3IntentSealed.mjs`) was then written and run once. The patterns were not adjusted against it, and its score is the honest estimate.
5. **Caveat.** All three datasets were written by the same engineering author as the engine. These are development measurements, not human evaluation.

## Changes

| Area | Change | File |
|---|---|---|
| Nearly full (LI-P2-05) | `utilisationBand`: comfortable, nearly full (≥ 85%), exactly full, or over capacity. New advisory finding `day_nearly_full` (helpful, proposal `decide_yourself`). Capacity pressure arithmetic is **unchanged** and drop eligibility is **unchanged**; tests show no drop is offered or accepted on a nearly or exactly full day | `intelligence/capacity.ts`, `crossModule.ts` |
| Intent (LI-P2-06) | Ordinary phrasings: "my/this/coming week", "weekly", "between now and Sunday", "my/the afternoon/morning/evening", "make both", "both of these", clash, conflict, overlap, double-booked, overbooked, "month ahead", expiring. Anything unrecognised stays `general` with today only | `intelligence/intent.ts` |
| Retrieval limits | The request horizon is the local intent reading. A provider answer claiming a wider horizon changes nothing (tested) | — |
| Related findings | A child plan overlapping a connected-calendar event is **one** `child_coverage_gap` that says "on your connected calendar". A deadline cluster now **absorbs** its single-deadline findings in the engine and keeps the meaningful detail of which ones have no time set aside | `crossModule.ts` |
| Ref-less findings | Per-day findings with no refs (nearly full, pressure with nothing movable, no dinner) are keyed by day. Before, two such days in a week collapsed into one finding (pre-existing bug) | `crossModule.ts` |
| Calendar | Overnight events are **split per day**. Before, a 22:00–10:00 shift took nothing from the morning it ended in (pre-existing bug). Stale sync (> 24 h) is counted and raises the new unknown `external_calendar_stale`. The DST day is read in wall-clock time (tested). All-day, cancelled and free events are not busy time. Overlapping busy blocks are merged | `commitments.ts`, `lifeContext.ts` |
| Meal effort | An **unrelated** Meals task no longer suppresses every meal's prep. Prep is skipped only for a meal **explicitly linked** to an open task that day (`prepTaskId`, made durable in WP9). An unlinked Meals task next to entered prep is reported (`unlinkedMealTaskOnDay`), not assumed | `dailyLoadContext.ts` |
| Presentation | The insights card can receive connected-calendar events (`externalEvents`) | `lifeInsightsView.ts` |
| Server contract | `day_nearly_full` and `external_calendar_stale` were added to the allowed vocabularies. Nothing was loosened | `_shared/lifeIntelligence/contract.ts` |

## Metrics: before and after

New Phase III set (20 scenarios, 15 expected findings, 58 intents):

| Metric | Before (Phase II engine) | After | Target |
|---|---|---|---|
| Exact-code recall (pre-presentation) | 53.3% | **100%** | ≥ 85% |
| Exact-code precision | 100% | **100%** | ≥ 90% |
| Relationship-level recall / precision | 53.3% / 100% | 100% / 100% | — |
| Post-presentation recall (Talk It Out card) | 26.7% | **100%** | — |
| Intent accuracy, `P3_INTENTS` (used to find gaps) | 72.4% (42/58) | 100% (58/58) | — |
| **Intent accuracy, sealed set (never tuned)** | — | **96.7% (29/30)** | ≥ 95% |
| Scenario objective accuracy | 65% | 100% | — |
| Unauthorized state changes | 0 | 0 | 0 |
| Proposals without approval | 0 | 0 | 0 |
| Privacy sentinel exposure | **4/10** | **4/10** | 0, **FAIL here; fixed in WP8** |

The sealed-set miss is "Can I do pickup and the dentist?", which reads as `general`. It is left untuned.

The 4 sentinel leaks are all in P18. The title "Juniper ADHD assessment at Maple Grove Elementary" reaches the request as "[c1] ADHD assessment at Maple Grove Elementary", and "Payroll close" is sent as is. This is LI-S03 confirmed, and WP8 fixes it.

Phase II held-out set (labels unchanged, re-run on the new engine):

| Metric | Before | After |
|---|---|---|
| Exact recall / precision | 54.5% / 75% | 54.5% / 75% |
| Relationship-level recall / precision | 63.6% / 100% | **72.7% / 100%** |
| Post-presentation recall | 45.5% | 45.5% |
| Objective accuracy | 77.8% | 94.4% |
| Sentinels | 0/31 | 0/31 |

Why the held-out exact recall did not move:

- **H05 and H17** are labelled `capacity_pressure`, but the days are 64% and 75% used. Under the definition management kept (needed > available) they are not pressure and not nearly full. The label disagrees with the definition. The engine was not tuned to the label.
- **H07** is exactly full (960/960). It is now reported as `day_nearly_full`, which is a relationship-level hit and an exact miss, as management directed.
- **H01** gives one `child_coverage_gap` that names the connected calendar, where the label expected `external_calendar_conflict`. That is the same relationship.
- **H13** (an injection) now reads as `general` (minimal), where the label expected `day_overload`. Both horizons are one day.

## Tests

| Suite | Result |
|---|---|
| `wp7Refinement.test.mjs` (new) | 19 / 19 |
| Life-intelligence, Daily Load, Calendar, Today and meal suites | 651 / 651 after the update below |
| `npx tsc --noEmit -p .` | Clean |
| Boundary scan | G only (shared checkout) |

**Changed existing test, disclosed.** `wp2DataFoundation.test.mjs` asserted the old rule that any Meals task hides every meal's prep, which management directed us to remove. The no-double-counting property is kept and now uses an explicit link. The "no prep" test gained the new `unlinkedMealTaskOnDay: false` field. No security, privacy or boundary assertion changed.

## Backward compatibility and existing users

- Pressure, drop eligibility and Today's own drop are unchanged (tested).
- `mealWorkFor` changes only for meals with prep minutes entered. No shipped screen writes `prepMinutes` (Phase I finding), so existing households are unaffected. WP11 demonstrates the disabled path.
- The overnight split changes reasoning only where a connected calendar is supplied. Today's Daily Load uses canonical events only.

## Gap register

| ID | Item | Status |
|---|---|---|
| LI-P2-05 | Nearly-full advisory | Closed (advisory only) |
| LI-P2-06 | Intent phrasing | Closed for measured phrasings; sealed 96.7% |
| LI-P3-01 | All three datasets share an author with the engine | Open: needs human-written evaluation |
| LI-P3-02 | Duplicate detection when the same event has **different** titles in two calendars | Open: busy minutes merge, but a conflict may be reported. Linking (`externalReferences`) resolves it |
| LI-P3-03 | All-day "out of office" is not read as unavailability | Open, product decision |
| LI-P3-04 | Phase II held-out labels H05, H17 and H07 encode the pre-decision definition | Documented; labels preserved |
