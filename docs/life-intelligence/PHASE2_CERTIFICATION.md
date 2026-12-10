# Life Intelligence Phase II · Certification report

December 10, 2026 · branch `feature/life-intelligence-phase2` · draft PR herkeys/her-keys#73 (base `feature/life-intelligence-phase1`, not merged) · code head `69c0461`

**Overall verdict: Phase II development is COMPLETE for isolated development. It is NOT production-ready.** Live Gemini evaluation is BLOCKED, and device evidence is NOT VERIFIED. Nothing was deployed. No hosted service, Production secret, store submission, RevenueCat configuration or PR #72 was touched.

## The 14 certification items

| # | Item | Verdict | Evidence |
|---|---|---|---|
| 1 | Implementation report | **PASS** | One report per work package: `PHASE2_WP1_BASELINE_CERTIFICATION.md` … `PHASE2_WP6_LEARNING_ACTIONS.md`, with one commit each (`7be9ffe`, `c6e213f`, `9f00a9b`, `8c777ea`, `060e7e2`, `69c0461`) |
| 2 | Architecture specification | **PASS** | `LIFE_INTELLIGENCE_ARCHITECTURE.md` §7, "Phase II as built" |
| 3 | Privacy specification | **PASS** | `PHASE2_WP3_PRIVACY_CONSENT.md`: classification matrix, leak screens, retention, server gate; 33 tests |
| 4 | Consent comparison | **PASS** (document); shipping **DEFERRED** | WP3 compares existing and proposed text. The proposed v2 disclosure is not shipped and needs management and legal sign-off (LI-S02) |
| 5 | Synthetic dataset and results | **PASS** | `heldout.mjs` covers 18 fictional households in 12 categories. Results: recall 54.5%, precision 75%, 0% false alarms, 0/31 sentinels, 198/198 adversarial answers rejected. The engine was not tuned to the set |
| 6 | Live Gemini results | **BLOCKED** | No isolated evaluation key exists (`LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY` is unset). Production credentials were not substituted. Harness is ready: `evaluateHeldout.mjs --live`, ceiling 40 requests |
| 7 | Full regression | **PASS** | Clean single-branch clone at `69c0461`: **5930 / 5930**. In the shared worktree the result is 5928 / 5930; the two failures are only the local-only G ancestry finding (see 8) |
| 8 | TypeScript and boundary scan | **PASS** | `tsc --noEmit` clean in both checkouts. The scan reports `RESULT: PASS` in the clean clone; G fires only in the shared checkout, where sibling branches are local refs |
| 9 | GitHub CI on the exact final commit | **PASS** (code head) | Her Keys V2 Integration Gate run 48533480312, `workflow_dispatch` on `69c0461…`: success. This report is a docs-only commit after it; the gate is re-dispatched on that commit, and its result is recorded in PR #73 |
| 10 | UI and adaptive-layout verification | **NOT VERIFIED** on device | Render tests pass: wp5Surfaces 12/12, wp5Enabled 5/5, and Today, Talk It Out and adaptive suites 724/724 across phone, tablet and Duo metrics. No emulator, pixel or screen-reader pass was run; iOS needs a Mac (LI-P2-09) |
| 11 | Approval-boundary and account-isolation evidence | **PASS** (local) | WP6: 20 tests for approval, stale, duplicate, conflict, importance, another-member and no-write-path. WP3: the server gate refuses non-synthetic accounts before consent or body are read. The existing RLS and sync suites are unchanged and passing. The hosted RLS check is not re-run (nothing deployed) |
| 12 | Roadmap and gap register | **PASS** | `LIFE_INTELLIGENCE_ROADMAP.md`, "Phase II roadmap and gap register" |
| 13 | Migration and deployment requirements | **PASS** (documented) | No migration was written or applied. Requirements are listed below |
| 14 | Production activation prerequisites | **PASS** (documented); activation **NOT AUTHORIZED** | See below |

## Disclosures management must see

1. **Two existing guard tests were edited, both additively and each with a stated reason.**
   - `tests/calendarValidation.test.mjs` (WP2): its allow-lists gained `loadTierForBufferWith`, `DailyLoadOptions` and `capacityWindowFor`. These are read-only foundation names that the Calendar now consumes so it uses the same personalised capacity. No forbidden name was allowed and no assertion was removed. It is still a widening of a guard, so it is listed here.
   - `tests/localNotificationArchitecture.test.mjs` (WP3): `herkeys-life-reasoning` was added to `REVIEWED_FUNCTIONS` after review. It has no notification path.
2. **A new approval path exists in the domain.** `approveCapacityDropTask` sits beside Today's `approveDropTask`, in the same module, and writes the same record. It is reachable only through the WP6 lifecycle, and no screen calls it yet.
3. **Evaluation honesty.** Recall is 54.5%. The misses are documented as product decisions (LI-P2-05, the "nearly full" threshold) and intent-phrasing gaps (LI-P2-06). They were not tuned away.
4. **The experimental Edge Function is in source and `config.toml` but has not been deployed.** It refuses every account unless `LIFE_INTELLIGENCE_MODE=synthetic_evaluation` is set and the account is listed as synthetic.

## Migration and deployment requirements (before any activation)

| Requirement | Why | Gate |
|---|---|---|
| Additive migration: capacity fields (cleanup, preferred load, weekday) | LI-P2-02 | Owner approval; fingerprint update; local first |
| Additive migration: owner-private pattern ledger, RLS, sync kind, default grants stripped | LI-P2-11 | Owner approval |
| Deploy `herkeys-life-reasoning` to Staging only, with evaluation key and provider-side spending cap | LI-P2-08, LI-S04 | Management |
| Consent v2 disclosure and a new policy version | LI-S02 | Management and legal |

## Production activation prerequisites (none authorized)

1. A live synthetic evaluation on Staging, reviewed and accepted.
2. Consent v2 shipped, with receipts re-collected before any cross-module packet leaves a device.
3. The migrations above applied, with the hosted RLS suite re-run.
4. A device, pixel and screen-reader pass on iOS, Android, iPad and Duo.
5. A separate management decision for any real-household cohort (OD-LI-01, OD-LI-05). Today the client flag requires demo data and the server gate requires a synthetic account.
6. Product decisions on LI-P2-05, LI-P2-12 and LI-P2-13.

## Unchanged and out of scope

- RevenueCat items remain deferred and are not blockers; the subscription regression tests pass.
- Build 5 native certification is kept separate.
- PR #72 is still a draft targeting the Build 5 branch.
