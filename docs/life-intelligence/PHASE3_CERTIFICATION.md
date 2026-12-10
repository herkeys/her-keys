# Life Intelligence Phase III · Certification report

December 10, 2026 · `feature/life-intelligence-phase3`, branched from the accepted Phase II head `64fa144`.

This is an isolated development milestone. **Nothing is merged, deployed, migrated on a hosted project, or active for a real household.** PRs #72 and #73, the Phase I and Phase II branches, and the baseline tag are untouched.

## Commits (one per work package)

| Commit | Work package |
|---|---|
| `8caaad1` | Independent Phase III dataset, frozen before any engine change |
| `027760b` | WP7 Deterministic reasoning refinement |
| `54c3818` | WP8 Privacy and server hardening |
| `81e105f` | WP9 Durable data foundation (two additive local migrations) |
| `5f961c8` | WP10 Approval and recovery |
| `bc2d1ff` | WP11 Experimental UIs and disabled-path isolation |
| `99a4f27` | WP12 Live Gemini evaluation (BLOCKED) |
| `d81f3fb` | WP13 Boundary-test correction found by the clean-checkout run |
| this commit | WP13 Certification, architecture section, registers |

## Certification items

| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | Implementation report | **PASS** | `PHASE3_WP7` … `PHASE3_WP12` |
| 2 | Architecture and data-processing spec | **PASS** | `LIFE_INTELLIGENCE_ARCHITECTURE.md` §8 |
| 3 | Consent proposal (explicit scope; not published or activated) | **PASS** (proposal); activation NOT AUTHORIZED | `PHASE3_WP8` §4 |
| 4 | Migrations and their evidence | **PASS** locally. Real-database suite 84: 32/32. Populated-upgrade test: 7/7. Upgrade equals fresh install; fingerprint 5934 → 5983 facts, removed 0. Hosted: NOT AUTHORIZED | `PHASE3_WP9`, `supabase/tools/baselines/li03-local-fingerprint.json` |
| 5 | Dataset and before/after metrics | **PASS** (deterministic). Phase III set: exact recall 53.3% → 100%, precision 100%. Held-out: relationship recall 63.6% → 72.7%, precision 100%. Sentinels 4/10 → **0/10**, and 0/31 | `PHASE3_WP7`, `PHASE3_WP8`, `evidence/eval-phase3-*` |
| 6 | Live Gemini evaluation | **BLOCKED**: evaluation credential unavailable; $5 ceiling pending approval; 0 requests; nothing substituted | `PHASE3_WP12`, `evidence/eval-phase3-live.json` |
| 7 | Approval and recovery certification | **PASS**. Boundary refusals; bound proposals; one-tap undo. Mutants removing the guard or the "edited since" check are killed | `PHASE3_WP10` |
| 8 | Disabled-path behaviour for existing users | **PASS**. A defect existed at the Phase II head; it is fixed. Differential against the real Phase I code: 14/14 days | `PHASE3_WP11` §1, `evidence/phase3-wp11-disabled-path.json` |
| 9 | Seven experimental UIs, demo household only, off by default | **PASS** at source and render level (10/10 and 8/8) | `PHASE3_WP11` §2 |
| 10 | Native evidence | **NOT VERIFIED** (see disclosure D3) | — |
| 11 | Clean-checkout full regression and tsc | **PASS** after `d81f3fb`. Fresh clone of `99a4f27`: `npm ci` ok, tsc clean, 6025/6027; the 2 failures were the boundary test (D1). With `d81f3fb`: boundary 13/13, scan PASS, check G none | below |
| 12 | Migration, security, privacy and RLS (database harness) | **PASS, no regression.** 1734/1744. The same 10 failures occur at the Phase II head (1709/1719, identical names). Phase III adds 25 checks, all passing | LI-P3-11 |
| 13 | Subscription tests preserved (RevenueCat untouched) | **PASS**: in the full suite, no RevenueCat or checkout change | — |
| 14 | Guard changes reviewed (WP2 calendar vocabulary, WP3 notification registration) | **PASS**: no new mutation, notification or data-access path (below) | — |
| 15 | Exact-commit CI ("Her Keys V2 Integration Gate") | recorded in the draft PR | PR body |
| 16 | Release restrictions honoured | **PASS** | below |

## Guard changes: exact scope reviewed

| Guard | Addition | Why it adds no path |
|---|---|---|
| `tests/calendarValidation.test.mjs` foundation vocabulary | `loadTierForBufferWith`, `DailyLoadOptions` | a pure function (the same tier rule against a given buffer, identical at the default) and a type |
| `tests/calendarValidation.test.mjs` structure imports | `capacityWindowFor` (Phase II) | **removed again in WP11**: Calendar now reads the gated `sharedCapacityWindow`. The allow-list is back to `['standingOf']`, narrower than Phase II |
| `tests/localNotificationArchitecture.test.mjs` | `herkeys-life-reasoning` | not deployed. Its only database access is one `select` on the caller's own `account_consents` row; one validated provider call. No push token, schedule, OS notification, storage or write |
| `tests/meals/boundary.test.mjs` (WP13) | three WP9 meal fields named in the exact list | the list stays exact; the scan already accepted the lane's declared `mealFields` |
| `tests/meals/sync.test.mjs` (WP9) | three meal push columns | each asserted null for an untouched meal; documented in `PHASE3_WP9` |

No security, privacy, schema-validation or AI-response-validation assertion was removed or weakened.

## Disclosures management must see

**D1. A test failure was masked from WP9 to WP13.**
- From `81e105f`, the boundary test BV still expected only Feature 08's two meal fields.
- In shared checkouts it failed together with the ancestry finding (G), which always fails there, so it was read as "G only" in WP9 to WP12.
- The clean clone exposed it; `d81f3fb` fixes it.
- Lesson: certify only from a clean checkout on the branch.

**D2. A Phase II defect, fixed.**
- At the Phase II head, stored capacity and meal effort changed Today, Calendar and Premium verdicts for a real household even with the flag off.
- It diverged from Phase I on 1 of 14 days.
- Fixed in WP11, and certified by test and by the code-level differential.

**D3. Native evidence was not executed.**
- The host had 0.7 GB of 15.6 GB RAM free; the rest is held by applications outside this work.
- A cold release Gradle build (about 25 min) plus a 3 GB emulator cannot run in that.
- The recipe is ready: the core harness, a release APK with no EAS, and `herkeys://x?screen=tab:today` with `EXPO_PUBLIC_HERKEYS_LIFE_INTELLIGENCE=1` and the demo data mode.
- No EAS build of any kind was started.

**D4. Live Gemini is BLOCKED** (item 6). No mock number is presented as a model result.

**D5. All three datasets share an author with the engine** (LI-P3-01). A human-written evaluation is still needed.

## Release restrictions honoured

| Restriction | Status |
|---|---|
| PR #72 and #73 | not merged |
| Release branches | nothing merged into any |
| Edge Functions | none deployed |
| Hosted migrations | none applied |
| Live Supabase projects | not modified |
| Production credentials | not modified |
| Customer data | none transmitted |
| Revised consent policy | not activated |
| App Store / Google Play submissions | not modified |
| EAS | no build started |
| RevenueCat | commercial functionality not activated |

The shared Gemini adapter (`_shared/premium/smartInbox/geminiProvider.ts`) is unchanged.

## Production prerequisites (none authorized)

1. **Hosted migrations A and B.** Apply them before any client sends the new columns; release order is migration first. Owner approval required (LI-P3-08).
2. **The `ai_life_context` consent type** needs its own migration (LI-P3-07). The revised consent copy needs legal review before publication.
3. **Provider terms.** Retention, training and the DPA for any key used with real households must be verified (LI-P3-06).
4. **Live evaluation.** Run it with an isolated evaluation key and an approved ceiling before any real-household activation (LI-P3-19).
5. **Edge Function deployment** of `herkeys-life-reasoning`, with mode, limits and the key in function secrets only. Still not for real households until items 2–4.
6. **Today's own drop and high-consequence tasks.** The owner decides whether Today adopts the WP10 guard (LI-P3-12).
7. **Design.** Design and copy review, plus usability, for the lab surfaces before any customer exposure (LI-P3-15..17).
8. **Native evidence** on Android and iOS/iPad (LI-P3-18, D3); iOS needs a macOS host.
9. **Human-written evaluation set** (LI-P3-01).

## Gap register (Phase III)

| Id | Gap | Class |
|---|---|---|
| LI-P3-01 | Datasets share an author with the engine | DEFERRED (human evaluation) |
| LI-P3-02 | Same event, different titles in two calendars | DEFERRED (linking resolves) |
| LI-P3-03 | All-day "out of office" not read as unavailability | DEFERRED (product) |
| LI-P3-04 | Phase II held-out labels encode the pre-decision definition | Documented |
| LI-P3-05 | Typed message can contain unknown names and sensitive details | DEFERRED (disclosed in proposed copy) |
| LI-P3-06 | Provider retention, training and DPA | NOT VERIFIED |
| LI-P3-07 | `ai_life_context` consent type migration | DEFERRED |
| LI-P3-08 | Hosted migration of A and B | NOT AUTHORIZED |
| LI-P3-09 | Not applied to the shared local database | By design |
| LI-P3-10 | Meal-link guard checks only at write time | Documented |
| LI-P3-11 | 10 harness failures, identical at the Phase II head | Pre-existing, not Life Intelligence |
| LI-P3-12 | Today's drop does not use the WP10 guard | DEFERRED to owner |
| LI-P3-13 | Account id comes from the caller's session | Documented |
| LI-P3-14 | Undo is same-day only | By design |
| LI-P3-15 | The lab is a developer surface | DEFERRED (design) |
| LI-P3-16 | No suggestion of the meal prep link | DEFERRED |
| LI-P3-17 | Two fixed pattern amounts | DEFERRED (design) |
| LI-P3-18 | Native rendering of the lab | NOT VERIFIED |
| LI-P3-19 | Live Gemini evaluation | BLOCKED |
| LI-P3-20 | The BV failure masked by G from WP9 to WP12 | Closed (`d81f3fb`) |
