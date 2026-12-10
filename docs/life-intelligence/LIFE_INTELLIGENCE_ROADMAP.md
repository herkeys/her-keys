# Her Keys Life Intelligence · Prioritized roadmap and open decisions

December 9, 2026 · branch `feature/life-intelligence-phase1`

## Status, stated plainly

The Phase I proof of concept is **experimental**. It runs only in tests and the offline evaluation. No screen calls it, no Edge Function serves it, and no model has been called with household data. Nothing here is production-ready.

## Roadmap

Ordered by mental-load reduction per unit of risk. Each phase is releasable on its own and keeps the deterministic path as the floor.

| # | Phase | What ships | Depends on | Risk |
|---|---|---|---|---|
| 1 | **Deterministic cross-module findings on Today** | Up to 3 findings under the existing Daily Load card (child coverage, unanswered handoff, heavy-day meal), device-only, no model | OD-LI-05 (presentation) | Low: no data leaves the device |
| 2 | **Personalised capacity on** | Daily Load reads her capacity profile; Settings shows the window and buffer she already can store | LI-G04 boundary update (approve against the personalised verdict) | Low, backward-compatible |
| 3 | **Meal prep minutes** | A prep-time field in Meals; heavy-day meal finding uses it | OD-LI-02 | Low |
| 4 | **Connected calendar as busy time** | Google events count toward load and conflicts, read-only, de-duplicated | None beyond existing connection | Medium: correctness of de-duplication |
| 5 | **Week and month planning views** | "This week" and "next 30 days" with deadlines, renewals, dependencies; captures go through Needs Me | Phase 1 | Low |
| 6 | **Contextual explanation (model)** | `herkeys-life-reasoning` Edge Function: JWT, consent, minimised packet, strict validation, deterministic fallback, no storage | OD-LI-01, OD-LI-04, security review | Medium-high: first time household facts reach a model |
| 7 | **Evolving Operating Profile** | Momentum friction proposed as candidate patterns she confirms or rejects; evidence shown; expiry | OD-LI-03 | Medium: persisted inference |
| 8 | **Systems × delegation reliability** | Responsibility outcome history informs "ask Dana again?" | Phase 7 | Medium |
| 9 | **Weather on outdoor events** | One attribute on events she marks outdoor | Phase 1 | Low |

## Owner decisions

OD-LI-01 to OD-LI-06 were decided in the Phase II authorization. See `DECISION_REGISTER.md` for each decision and all its conditions. The table below is the original Phase I wording of the questions.

| ID | Decision | Why it's yours |
|---|---|---|
| OD-LI-01 | Does the current AI consent (`ai-data-processing-initial-v1`) cover household facts in the minimised form, or is a new consent version and disclosure needed? | Consent scope and privacy promise |
| OD-LI-02 | Add nullable capacity fields (working hours, recovery after long blocks, protected evenings) and a Meals prep field? | New durable semantics |
| OD-LI-03 | Let Her Keys write candidate patterns from observed behaviour? | Persisted inference about her |
| OD-LI-04 | Approve a gated live evaluation with a non-production key against the fictional households only? | Cost and provider use |
| OD-LI-05 | Where findings appear on Today, and the cap (3 proposed) | Product presentation |
| OD-LI-06 | Should the capacity boundary (`approveDropTask`) accept the personalised verdict? Today it only accepts when capacity pressure is Today's single primary issue (LI-G04) | Changes an existing approval boundary |

## Deferred and incomplete register

These are recorded as **incomplete by management direction**, not as defects and not as blockers for Build 5 or this initiative.

| Item | Status | Direction |
|---|---|---|
| RevenueCat reconnection | Incomplete, not pursued | Management considers the existing RevenueCat architecture and integration substantially complete. No reconnection work in Build 5 |
| RevenueCat expansion and additional configuration | Incomplete, out of scope | Removed from Build 5. Products, offerings, entitlements, SDK keys, webhook integrations and subscription architecture are preserved unchanged |
| App Store Connect catalog API credential in RevenueCat | Incomplete, optional | An optional configuration improvement, not evidence of a disconnected or defective integration |
| Paywall revision 14 | Held | Preserved for separate management review. Not modified |
| Native purchase certification | Incomplete, separate track | Handled separately from Build 5 and from this initiative |
| Commercial activation | Incomplete, separate track | Handled separately |
| Subscription pricing, trials, checkout availability, Production configuration | Unchanged | Not modified by this work |
| Subscription regression tests | Active | Kept in normal cross-platform testing; they ran unchanged in this branch's full suite |

Also outside this assignment: App Store Connect and Google Play submissions, and store certification.

## What was not done in Phase I

- No screen, navigation or copy change.
- No Edge Function, migration, table, secret or provider configuration.
- No live model call.
- Operating Profile evolution, Systems × delegation, Goals/Rebuild/Momentum × One Move and Talk It Out × Life Inbox linking are designed or deferred, not built.
- Weather and non-Google external sources are assessed only.

---

## Phase II roadmap and gap register (December 2026)

| ID | Gap | Status | Next step / owner |
|---|---|---|---|
| LI-G03 | Meal prep never read | Closed in reasoning (WP2) | Meals UI field: product |
| LI-G04 | Approved drop only when pressure is primary | **Closed** (WP6, OD-LI-06) | UI to offer it: product |
| LI-G05 | Capacity profile never read | Closed (WP2) | — |
| LI-G06 | Connected calendar ignored | Closed in the intelligence layer (WP2) | — |
| LI-S01 | Device-only minimisation | Closed: server gate (WP3) | — |
| LI-S02 | Consent text doesn't name cross-module assembly | Open | Management and legal: proposed text in WP3 |
| LI-S03 | Sensitive words in a non-private label | Open | Product: categorisation guidance |
| LI-S04 | Evaluation ceiling is per instance | Open | Provider-side spending cap before live runs |
| LI-P2-01 | No capacity-profile UI | Open | Product |
| LI-P2-02 | Cleanup, preferred load and weekday fields don't exist | Open | Owner: additive migration approval |
| LI-P2-03 | Display-only tier helpers use the default buffer | Open, low | Engineering |
| LI-P2-04 | Meal tasks can't be linked to meals | Open | Data-model decision |
| LI-P2-05 | Pressure only above 100%; "nearly full" days not flagged | Open | **Product decision** (affects Today for everyone) |
| LI-P2-06 | Intent phrasing misses | Open | Engineering, against a separate labelled set |
| LI-P2-07 | Cluster and single-deadline duplicates | Closed (WP5) | — |
| LI-P2-08 | Live Gemini evaluation | **BLOCKED** | Evaluation key and spending cap |
| LI-P2-09 | Device, pixel and screen-reader evidence for the card | NOT VERIFIED | Device pass (iOS needs a Mac) |
| LI-P2-10 | Card explains, has no actions | By design | UI decision (with LI-P2-13) |
| LI-P2-11 | Durable pattern ledger | DEFERRED | Owner: migration approval |
| LI-P2-12 | No one-tap undo of a drop | Pre-existing | Product decision |
| LI-P2-13 | No screen offers personalised drop or pattern review | DEFERRED | UI decision |
| LI-P2-14 | Household scope check is local; server account scope is the existing sync's | Documented | — |

### Proposed sequence after Phase II

1. Management: consent text (LI-S02), evaluation key (LI-P2-08), "nearly full" threshold (LI-P2-05).
2. Live synthetic evaluation, then an intent-reader pass against a new labelled set.
3. Additive migration: capacity fields, pattern ledger (LI-P2-02, LI-P2-11), local first.
4. UI for drop, pattern review and capacity settings (LI-P2-01, LI-P2-13), behind the same demo-only flag.
5. Device pass for the card and the new UI (LI-P2-09).
6. Only then a separate decision on any real-household cohort (OD-LI-01, OD-LI-05).
