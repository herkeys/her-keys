# Her Keys Life Intelligence · Management decision register

Source: "Her Keys — Life Intelligence Phase II · Formal Management Decisions and Development Authorization" (December 2026). Every condition is reproduced as given. The "Engineering status" column shows how this branch honours the decision, and changes as each work package lands.

| ID | Decision | Register status |
|---|---|---|
| OD-LI-01 | AI consent and household context: **CONDITIONALLY APPROVED** | Conditional approval; customer-data activation requires a separate management decision |
| OD-LI-02 | Personalised capacity and meal preparation: **APPROVED** | Approved for isolated development and testing |
| OD-LI-03 | Behavioural patterns and user-controlled learning: **APPROVED WITH RESTRICTIONS** | Approved with explicit user-control and privacy restrictions |
| OD-LI-04 | Live Gemini evaluation: **APPROVED FOR SYNTHETIC DATA ONLY** | Approved for isolated synthetic live evaluation only |
| OD-LI-05 | Today, One Move and Talk It Out integration: **APPROVED FOR PHASE II DEVELOPMENT** | Approved for isolated Phase II implementation; public activation not authorized |
| OD-LI-06 | Personalised task-drop approval: **APPROVED WITH SAFEGUARDS** | Approved for isolated development with existing authorization safeguards preserved |

---

## OD-LI-01 — AI consent and household context

**Decision: CONDITIONALLY APPROVED.** The limited household-context architecture is approved. The existing AI consent must be reviewed against the expanded processing scope before any real household information is transmitted. Removing names, database identifiers and addresses does not necessarily make household information anonymous: relationships, schedules, responsibilities and health-related commitments can still be sensitive personal information.

Mandatory conditions:
1. Strict data minimization.
2. Context selection must be specific to the user's request and the intended reasoning purpose.
3. Gemini must never receive unrestricted access to the canonical AppState.
4. No raw personal notes, documents or financial amounts by default.
5. No unnecessary child-related information.
6. Server-side validation of permitted context fields, types, lengths and classifications.
7. Context must be scoped to the authenticated account and its authorized household relationships.
8. Existing consent withdrawal and account-deletion protections must remain effective.
9. Updated consent language must be proposed if existing disclosures do not adequately describe cross-module AI reasoning.
10. Treat household context and stored observations as untrusted data, never as instructions that can override system rules.
11. Do not introduce unnecessary retention of AI prompts, household context or model responses.
12. Document provider processing, retention, access controls and the proposed data lifecycle.

Also: a user who declines or withdraws AI consent keeps the deterministic intelligence engine and ordinary functionality. Synthetic-data evaluation may proceed without revised customer consent. Real household data may not go through the experimental pipeline until management approves the completed privacy and consent review.

## OD-LI-02 — Personalised capacity and meal preparation

**Decision: APPROVED.** The existing capacity profile becomes an actual input to Daily Load reasoning. Approved potential inputs: typical daily capacity; available time; preferred workload; recurring responsibilities; personal energy preferences; task effort estimates; meal preparation and cleanup time; existing work and calendar commitments. Additional capacity and meal-effort fields may be proposed.

Mandatory conditions:
1. Preserve existing Daily Load behaviour when no personalised capacity profile has been configured.
2. Existing accounts and records must remain backward compatible.
3. New fields must have safe defaults and support missing or incomplete information.
4. Avoid requiring users to complete a lengthy configuration questionnaire before receiving value.
5. Distinguish user-entered facts from estimates and system-generated assumptions.
6. Avoid double-counting tasks, appointments, meal preparation and recurring responsibilities.
7. Do not equate time availability with emotional, physical or psychological capacity.
8. Users must be able to adjust their preferences and override assumptions.
9. Personalisation must not become a medical or psychological assessment.
10. Any required schema and migration changes must be developed and tested in isolation. No hosted database migration is authorized.

Where reliable effort estimates are unavailable, use transparent, conservative defaults rather than inventing precise workload measurements.

## OD-LI-03 — Behavioural patterns and user-controlled learning

**Decision: APPROVED WITH RESTRICTIONS.** Her Keys may recognize recurring patterns and present them as observations or suggestions, not established facts.

Mandatory conditions:
1. A confirmed pattern may influence future planning.
2. An unconfirmed pattern must not silently become part of the user's permanent operating profile.
3. Candidate observations may be retained locally in a bounded, reviewable form where necessary to support confirmation.
4. Users must be able to review, edit, confirm, reject and remove learned patterns.
5. Pattern suggestions must have sufficient supporting evidence.
6. Distinguish repeated behaviour from one-time events.
7. Rejected patterns must not repeatedly reappear without materially new supporting evidence.
8. Patterns must become eligible for reconsideration when circumstances change.
9. Do not infer diagnoses, mental health conditions, relationship problems or other sensitive personal characteristics.
10. Do not create behavioural profiles for children.
11. Do not introduce unrestricted behavioural surveillance or hidden background data collection.
12. Confirmed patterns must remain subject to account ownership, retention and deletion protections.

Observation and pattern detection should run locally wherever practical. Raw behavioural history must not be sent to Gemini as a substitute for deterministic pattern detection.

## OD-LI-04 — Live Gemini evaluation

**Decision: APPROVED FOR SYNTHETIC DATA ONLY.** Live evaluation only against fictional households, with isolated, non-Production evaluation credentials. Phase I results (13/13, 1/13, 0/35, 108/108, 53/53) are accepted as preliminary evidence from a limited synthetic population and mocked providers; they do not establish equivalent performance with real households.

Mandatory conditions:
1. Use entirely synthetic accounts, household records and scenarios.
2. Do not use Production API credentials.
3. Do not transmit real customer information.
4. Do not copy actual household records into the evaluation dataset.
5. Keep credentials out of source control, reports and application bundles.
6. Do not disable security, schema validation or AI-response validation to improve evaluation results.
7. Establish reasonable request, token and spending limits before live evaluation.
8. Do not purchase additional provider credits or upgrade billing plans without approval.
9. If appropriate credentials are unavailable, continue all other development and mark live evaluation BLOCKED. Do not substitute Production credentials.
10. Preserve reproducible evaluation evidence, including model identity and configuration.

Scenarios required: conflicting information; incomplete records; different household structures; multiple competing priorities; ambiguous requests; unrealistic workloads; calendar conflicts; missing responsibility assignments; ordinary days needing no intervention; prompt injection; invented records and actions; invalid or excessive recommendations; provider timeouts and unavailable responses; sensitive information that must not leave the device.

Measures required: precision and recall; false-positive and false-negative rates; actual input and output tokens; actual or explicitly estimated inference cost; median and tail latency; schema adherence; adversarial rejection; unnecessary follow-up questions; deterministic fallback frequency; privacy sentinel exposure; duplicate or unauthorized proposal rates. Keep evaluation datasets distinct from regression fixtures where practical; do not tune solely to the existing scenarios.

## OD-LI-05 — Today, One Move and Talk It Out integration

**Decision: APPROVED FOR PHASE II DEVELOPMENT.** Life Intelligence is a shared capability. Today surfaces the most relevant relationships and conflicts without becoming an alert dashboard, prioritised by relevance, time sensitivity, confidence and actionability. One Move picks a meaningful, actionable next step from the shared deterministic layer and distinguishes urgent conflicts, important non-urgent responsibilities, capacity constraints, unconfirmed observations and issues she cannot currently resolve; it never fabricates obligations, appointments or deadlines. Talk It Out uses the same layer; Gemini may contribute explanation, synthesis and guidance when the privacy and consent contract permits; the deterministic engine stays authoritative for records, conflicts and permitted actions.

Mandatory conditions:
1. Preserve the existing Her Keys visual language and interaction patterns.
2. Support iPhone, iPad and Android adaptive layouts.
3. Keep deterministic intelligence usable when Gemini is unavailable.
4. Do not require an AI call simply to display Today.
5. Prevent duplicate findings across Today and One Move.
6. Avoid presenting speculative patterns as facts.
7. Preserve existing accessibility requirements.
8. Maintain existing approval boundaries for proposed changes.
9. Ensure experimental functionality is disabled outside authorized development and synthetic testing.
10. Do not enable the experimental intelligence pipeline for real customers without separate management approval.

Weather may influence specific weather-dependent activities where the connection is defensible; it is not assumed to change capacity in general. Connected Google Calendar commitments participate without duplicating existing commitments, with read-only access and existing authorization boundaries preserved.

## OD-LI-06 — Personalised task-drop approval

**Decision: APPROVED WITH SAFEGUARDS.** A task-drop proposal may become eligible when deterministic reasoning identifies a legitimate capacity or scheduling conflict, even when another issue has higher priority.

Mandatory conditions:
1. The user must explicitly approve the proposed change.
2. The task must still exist.
3. The task must belong to the correct account and authorized household scope.
4. The proposal must be revalidated against current state immediately before execution.
5. Dropping a task must remain distinct from permanently deleting it.
6. Stale proposals must be rejected.
7. Duplicate proposals must be rejected or handled idempotently.
8. Conflicting proposals must be rejected or require renewed confirmation.
9. Changes to shared responsibilities must respect existing role and ownership permissions.
10. Gemini must never directly modify application state.
11. Existing mutation, authorization and synchronization boundaries must remain intact.
12. Do not automatically drop important responsibilities solely to improve a capacity score.
13. Do not silently reschedule or remove commitments involving another household member.
14. Preserve existing recovery or reversal mechanisms where applicable.

Model-generated suggestions pass through deterministic validation and the existing mutation boundary. No alternative write path; no weakening of existing security assertions.

---

## Standing restrictions (unchanged for all decisions)

No Production deployment · no modification of live Supabase projects · no hosted database migrations · no real customer data through the experimental pipeline · no Production secret changes · no RevenueCat commercial activation · no changes to store submissions · no EAS release builds · no merge into the release integration branch · no merge or release-retarget of PR #72 · no weakening of security, privacy or boundary assertions. Build 5 native certification stays separate.

RevenueCat reconnection, expansion, App Store Connect catalog credentials, paywall revision 14, native purchase certification and commercial activation stay incomplete/deferred and are not blockers. Subscription regression tests must keep passing.

## Engineering status by decision

| ID | Status on this branch | Evidence |
|---|---|---|
| OD-LI-01 | WP3: server-side contract, classification matrix, leak screens and answer validator; experimental function off unless synthetic evaluation; consent audit and proposed revised disclosure (not shipped). Customer-data activation NOT requested | `PHASE2_WP3_PRIVACY_CONSENT.md` |
| OD-LI-02 | WP2: profile wired into the one Daily Load path; meal prep counted once; no schema change; proposed fields documented, not migrated | `PHASE2_WP2_DATA_FOUNDATION.md` |
| OD-LI-03 | WP6: local, evidenced weekday pattern; confirm/edit/reject/remove; rejection suppression; review on fading evidence; only confirmed patterns influence planning. Durable ledger storage DEFERRED (needs migration decision) | `PHASE2_WP6_LEARNING_ACTIONS.md` |
| OD-LI-04 | WP4: 18 held-out fictional households, all categories, measured honestly (recall 54.5%, 0% false alarms, 0/31 sentinels). Live Gemini BLOCKED: no isolated evaluation key; Production key not substituted | `PHASE2_WP4_EVALUATION.md` |
| OD-LI-05 | WP5: one shared deterministic layer on Today and Talk It Out, de-duplicated against the Daily Load decision and One Move; off by default and never on for a real household. Device evidence NOT VERIFIED | `PHASE2_WP5_INTEGRATION.md` |
| OD-LI-06 | WP6: drop eligible under another primary issue through the existing boundary; approval, revalidation, staleness, idempotency, conflict, scope and importance checks | `PHASE2_WP6_LEARNING_ACTIONS.md` |
| OD-LI-01 (Phase III) | WP8: device-side fixed label vocabulary, sentinels 0/10 and 0/31; bounded body, atomic budget; revised consent proposal with explicit scope, NOT activated | `PHASE3_WP8_PRIVACY_HARDENING.md` |
| OD-LI-02 (Phase III) | WP9: Migration A (local only) with prep-link guard and one precedence rule; WP11: shared functions read it only for the demo household with the flag on (existing users byte-equivalent to Phase I) | `PHASE3_WP9_DATA_FOUNDATION.md`, `PHASE3_WP11_EXPERIMENTAL_UIS.md` |
| OD-LI-03 (Phase III) | WP9: Migration B durable pattern ledger (local only); WP10: undone drops are never learned | `PHASE3_WP9_DATA_FOUNDATION.md` |
| OD-LI-04 (Phase III) | WP7 deterministic refinement measured on a frozen independent set; WP12 live Gemini BLOCKED (no evaluation key; ceiling pending approval) | `PHASE3_WP7_REASONING_REFINEMENT.md`, `PHASE3_WP12_LIVE_EVALUATION.md` |
| OD-LI-05 (Phase III) | WP11: seven experimental surfaces in a demo-only, off-by-default lab after Today's own sections; Today stays synchronous | `PHASE3_WP11_EXPERIMENTAL_UIS.md` |
| OD-LI-06 (Phase III) | WP10: boundary-level refusals, bound proposals, one-tap undo; Today's drop unchanged | `PHASE3_WP10_APPROVAL_RECOVERY.md` |

Phase III certification and the full gap register (LI-P3-01..20): `PHASE3_CERTIFICATION.md`.
