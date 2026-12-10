# Her Keys Life Intelligence · Proposed architecture

December 9, 2026 · Phase I proof of concept in `src/domain/intelligence/` (experimental, not wired to any screen, no Edge Function deployed).

## 1. Shape

```
 her words
    │
    ▼
 readIntent ─────────────► objective + horizon (deterministic; the model can never widen retrieval)
    │
    ▼
 selectLifeContext ──────► ContextPacket (opaque refs, minimised labels, unknowns, omission counts, capacity)
    │                       RefMap (local only: ref → canonical id and her own words)
    ▼
 reasonAcrossModules ────► Findings (deterministic facts, conflicts, arithmetic; ≤3 per day, ≤5 per week/month)
    │                       each with at most one Proposal that resolves to an existing mutation boundary
    ▼
 [consent?] ──no──► deterministic explanation
    │yes
    ▼
 provider.complete ──────► typed statements ──► validateProviderAnswer ──fail──► deterministic explanation
                                                     │pass
                                                     ▼
                                            contextual explanation (same findings)
    ▼
 applyApprovedProposal (only on her tap) ──► approveDropTask / approveShortenTask / delegate / captureNeedsMeItem
```

| File | Role |
|---|---|
| `intent.ts` | Reads the request into `day_overload`, `week_ahead`, `month_ahead` or `general` and a horizon. Unrecognised requests default to today only. |
| `lifeContext.ts` | The Shared Life Context projection: selection, caps, minimisation, de-duplication, unknowns. |
| `capacity.ts` | Personalised capacity, identical to Daily Load when no profile is set. |
| `crossModule.ts` | The deterministic cross-module engine and de-duplicated capture proposals. |
| `reasoningContract.ts` | System instruction, request builder, response schema, validator. |
| `lifeReasoning.ts` | Orchestration, consent gate, timeout, fallback, fingerprint, on-device rendering, staleness. |
| `proposals.ts` | Approval-gated application through existing boundaries. |

No schema, migration, table, Edge Function, secret or provider configuration was added.

## 2. Shared Life Context — retrieval and authorization specification

### 2.1 Account scope
The projection reads one `AppState`. In the app that state already belongs to the signed-in account: the store refuses another account's household (`availabilityOf` → `other_account`), and every collection carries its own scope. The projection adds no cross-account read path. Any server deployment must re-derive the account from the verified JWT, as `herkeys-ai` and `smart-inbox-extract` already do, and must never accept a household id from the client as authority.

### 2.2 Consent
The provider is called only when `aiConsent` is true. Without it, the provider is never invoked and `metrics.factsSent` is 0 (tested). A server deployment must repeat the existing server-side check (`account_consents`, `ai_processing`, current policy version) and fail closed. Whether the existing `ai-data-processing-initial-v1` consent covers household facts, or a new consent version is needed, is an owner decision (OD-LI-01).

### 2.3 Selection by objective

| Objective | Horizon | Included | Never included |
|---|---|---|---|
| `day_overload`, `general` | 1 day (today, or tomorrow when asked) | That day's events, day tasks, meals; children and helpers they concern; live handoffs | Life records, person notes, career, rebuild, goals |
| `week_ahead` | 7 days | Events and day tasks for each day, open tasks due in range, meals | Same as above |
| `month_ahead` | 30 days | Fixed events, tasks due in range, life records with a date in range, active goals with a target date in range | Flexible events, meals, person notes, career, rebuild |

Caps: 30 events, 30 tasks, 14 meals, 12 responsibilities, 8 life records, 20 connected-calendar events, 5 goals. Anything over a cap is counted in `exclusions.overCap` so the model knows the picture is partial.

### 2.4 Minimisation (by construction)
- Opaque per-request refs (`e1`, `t3`, `c1`, `p2`). No database id, household id or user id is sent (tested by scanning the request for every row id).
- Children are `child`, helpers are their relationship (`co-parent`). Names, birth dates and ages are never sent. A name inside a title is replaced by its ref: "Maya dentist" → "[c1] dentist".
- Never sent: notes, locations, money amounts, payment details, life-record reference numbers, issuers, location hints and notes, person-context notes, connected-calendar titles and locations.
- Wellbeing and relationship items keep their time and lose their label ("Personal commitment").
- Life records are labelled by her `typeName` or broad `kind`, never the title.
- Everything she wrote is placed in fields named `untrustedLabel` / `untrustedUserMessage`; the system instruction says labels are data, never instructions.

### 2.5 Freshness, evidence and uncertainty
Each fact carries `asOf` (row `updatedAt`/`createdAt`, or `lastSyncedAt` for connected calendars), `source` (`her_keys` or `external_calendar`) and `confidence` (`established` for canonical rows, `likely` for connected-calendar busy time). Unknowns are explicit typed items: default durations, durations of unknown origin, travel not entered, meal prep not entered, who is handling a child event, connected calendar not included, default capacity, no dinner planned. A fingerprint over the facts marks a cached answer stale when anything changes (`isStale`).

### 2.6 What the model may say (contract)
Statements are typed: `confirmed_fact`, `user_preference`, `observed_behavior`, `hypothesis`, `unknown`, `recommendation`. A completed action is not a kind the model can produce. The validator rejects the **whole** answer, and the deterministic explanation is shown, when any of these is true:

| Check | Rejects |
|---|---|
| `schema` | Anything that is not the strict schema |
| `unknown_ref` | A ref (in `refs` or `[x1]` in text) that is not in the packet |
| `uncited_fact` | A `confirmed_fact` with no citation |
| `ungrounded_time` | A clock time in a fact that is not the start or end of a cited fact |
| `recommendation_without_finding` | A recommendation that does not name a deterministic finding |
| `action_claim` | "I've moved…", "bills have been paid", "taken care of"… |
| `diagnosis` | Mental-health labels or diagnosis language |
| `professional_advice` | Legal, medical or financial advice |
| `invented_preference` / `invented_observation` | Preferences or behaviour the packet does not contain |
| `url` | Any link |

A clarifying question survives only when an unknown that blocks a finding exists (`who_is_handling`, `meal_not_planned`, `meal_prep_unknown`); otherwise it is dropped and counted as unnecessary.

### 2.7 Actions
Every finding carries at most one proposal, `requiresApproval: true` always. Applying it needs an `Approval` value produced by her tap, and goes only through existing boundaries, which re-validate live state:

| Proposal | Boundary | Notes |
|---|---|---|
| `drop_task`, `shorten_task` | `approveDropTask`, `approveShortenTask` | Refused (truthfully reported) unless capacity pressure is Today's primary verdict (LI-G04) |
| `ask_for_help` | `delegate` | She picks the person; Her Keys never chooses a helper |
| `capture_needs_me` | `captureNeedsMeItem` | Points to an existing open task or Needs Me item instead when one matches |
| `decide_yourself` | none | Two fixed commitments, an unanswered handoff: the decision is hers |

There is no proposal kind that pays, books, sends, cancels or contacts anyone. An overloaded day is never given new work (tested).

### 2.8 Server placement (proposed, not built)
A future Edge Function `herkeys-life-reasoning` would receive the already-minimised request built on the device (the device holds the canonical state), verify the JWT and consent, run `validateProviderAnswer` (pure TypeScript, Deno-compatible like Smart Inbox's contract), and log only booleans, latency and token counts, as `herkeys-ai` does. The packet must not be stored. This keeps the server stateless with respect to household content.

## 3. Cross-module reasoning engine

Implemented relationships (all deterministic):

| Priority | Relationship | Finding | Severity |
|---|---|---|---|
| 1 | Calendar × Kids × Work | `child_coverage_gap`: a child's event overlaps her fixed commitment and nobody is recorded as handling it | essential |
| 1 | Calendar × Co-parenting | `delegation_unconfirmed`: a handoff's answer is overdue, or it was declined/returned. A handed-off child event is not also a coverage gap | important |
| 1 | Calendar × Work | `fixed_overlap` (both fixed), `external_calendar_conflict` (with connected calendar) | essential / important |
| 2 | Calendar × Daily Load × Meals | `capacity_pressure` (her window, meal prep counted), `transition_too_tight` (her buffer), `meal_on_heavy_day`, `dinner_unplanned_on_heavy_day` | important / helpful |
| 3 | Money × Life Admin × deadlines | `deadline_unplanned`, `admin_renewal_unplanned` | important within 2 / 14 days, else helpful |
| 4 | Dependencies | `dependency_unresolved`: due within 7 days but blocked | important |

Deferred to Phase II: Systems × delegation reliability (needs responsibility outcome history), Goals × Rebuild × Momentum × One Move (needs the profile evolution below), Talk It Out × Life Inbox canonical linking.

The model explains findings; it never computes, adds or removes one.

## 4. Personalised capacity

Implemented in `capacity.ts`, backward-compatible:

- **Day window and buffer** from her `CapacityProfile` overrides (`capacityWindowFor`), product defaults otherwise. With no profile, the tier equals `assessDailyLoadIssues` on every demo day (tested).
- **Tight threshold** scales with her buffer in the product's existing 23/45 ratio.
- **Fixed vs flexible** stays her call at capture; only flexible, not-due work is ever proposed for removal.
- **Travel and transition** use only minutes she entered; a located event with no travel time is an explicit unknown.
- **Meal preparation** counts when entered; otherwise unknown. Never assumed.
- **Connected calendar** busy time reduces available minutes, read-only.
- **Observed evidence** (completed, deferred, skipped, missed task counts over 28 days) is reported, never applied. A suggestion such as "your 45-minute buffer is usually not enough" would be a `hypothesis` she confirms in Settings; Her Keys never changes her capacity itself.
- **Freed time is never refilled.** One Move is already withheld on overloaded days (`oneMove.ts`); the engine proposes no additions on a heavy day.

Proposed next fields (owner decision OD-LI-02, each additive and nullable on `CapacityProfile`): working-hours window, recovery minutes after long fixed blocks, protected evenings. Childcare obligations already live in child-subject events and responsibilities and need no new field.

Language rule: pressure is arithmetic about a day ("needs 80 more minutes than fits"), never a statement about her.

## 5. Evolving Operating Profile (design)

Today the profile is three "possible" sentences built once from onboarding. Proposed evolution reuses `Pattern` and `EvidenceLink`, adds no new table:

| Layer | Source | Status | Who changes it |
|---|---|---|---|
| Explicit preferences | Onboarding answers, capacity settings, protected items, fixed/flexible choices | Facts she stated (`user_preference`) | Her, any time |
| Inferred patterns | Momentum's friction calculation, promoted by independent sightings (`reasoning/confidence.ts`) | `candidate` Pattern with `ai-inference` provenance and evidence links to the observations | Proposed by Her Keys |
| Confirmed patterns | Her confirmation (`confirmPattern`) | `confirmed`, `established` | Only her |
| Rejected / retired | Her rejection, or no corroborating sighting within an expiry window | `rejected` / `retired` | Her, or expiry |

Rules:
1. Never promote an inference to a fact without her confirmation (already enforced by `PatternSchema`).
2. Every pattern shows its evidence ("you moved laundry on 3 of the last 4 Tuesdays") through `explain()`.
3. Expiry: a candidate not re-observed in 28 days is retired; a confirmed pattern contradicted by 3 independent sightings is offered for review, never silently dropped.
4. No conversational history is stored for this. Talk It Out stays words-free (`DiscoveryRecord` holds ids only).
5. Patterns about energy, mood or health are out of scope until an owner policy exists.

Gap to close: `proposePattern` has no caller (LI-G09). The smallest step is to let Momentum write its `possible`/`likely` friction as `candidate` patterns with evidence links, and add a confirm/reject affordance in the Momentum section. That changes persisted state and is therefore an owner decision (OD-LI-03).

## 6. External application intelligence

| Source | Today | Can it safely participate? | Phase I |
|---|---|---|---|
| Google Calendar | Read-only events in a panel, fetched on demand, not stored | Yes, as read-only busy time and conflict input, if (a) never copied into canonical events, (b) de-duplicated against `externalReferences` links and identical title-and-start events, (c) labelled generically to the model | ★ Implemented in the PoC with an `externalEvents` input the app already has. Not wired |
| Weather | Today card only | Yes, later, as a single `outdoor_event_weather_risk` attribute on outdoor events she marked; no location sent | Not built |
| Apple Calendar (EventKit) | — | On-device only, read-only, same busy-time contract. No server copy | Assessment only |
| Apple Reminders | — | Read-only import into Life Inbox proposals, reviewed like Smart Inbox output | Assessment only |
| Email | — | Highest risk: third-party personal data and injection. Only as an explicit share of one message into Life Inbox, never inbox-wide access | Assessment only |
| Documents | OCR on device (Life Admin) | Extend the existing on-device OCR path; never send document images to a model without a separate consent | Assessment only |

No new provider authorization flow or production connection was started.

Principle: one useful, de-duplicated busy-time signal is worth more than five integrations that each add a calendar she must reconcile herself.

---

## 7. Phase II as built (December 2026, `feature/life-intelligence-phase2`)

This section supersedes the "proposed, not built" notes above where they conflict. Each work package has its own report.

```
 canonical AppState (device)
   │
   ├─ dailyLoadContext.dailyLoadOptionsFor(state, date)   ← her capacity profile + meal prep she entered (WP2)
   │        └─ ONE Daily Load path: Today · approvals · tier · tomorrow · Premium review · Calendar
   │
   ├─ intelligence/ (pure, on-device)
   │     lifeContext → commitments (calendar normalization, WP2) → crossModule (findings, + deadline_cluster)
   │     ├─ lifeInsightsView (WP5) ─► Today card · Talk It Out panel   [flag: demo household + EXPO_PUBLIC_HERKEYS_LIFE_INTELLIGENCE=1]
   │     ├─ approvals (WP6) ─► recommendationActions.approveCapacityDropTask (EXISTING boundary)
   │     └─ patterns (WP6)  ─► applyConfirmedPatterns(options)   [confirmed only; ledger is a value, storage deferred]
   │
   └─ buildProviderRequest ──► herkeys-life-reasoning (WP3, NOT DEPLOYED)
                                 gate: synthetic_evaluation mode + synthetic account
                                 consent: latest receipt of the current AI policy
                                 parseReasoningRequest (classification matrix, leak screens)
                                 provider (evaluation key only, ceilings) → validateAnswer (hostile) → device
```

Invariants held by tests:

- **Today never waits on AI.** The WP5 layer is synchronous and deterministic.
- **Model output never changes state.** Proposals hold no model text; every write goes through `recommendationActions` with her approval.
- **Engine without Gemini.** Every surface and every finding works with the provider absent; adversarial providers never change findings (198/198 held-out runs).
- **No real household in the experiment.** The client flag requires demo data; the server gate requires a synthetic account.
- **One reasoning path.** Personalisation is an optional input to existing functions, not a second engine.

Reports: `PHASE2_WP1_BASELINE_CERTIFICATION.md`, `PHASE2_WP2_DATA_FOUNDATION.md`, `PHASE2_WP3_PRIVACY_CONSENT.md`, `PHASE2_WP4_EVALUATION.md`, `PHASE2_WP5_INTEGRATION.md`, `PHASE2_WP6_LEARNING_ACTIONS.md`, and `PHASE2_CERTIFICATION.md`.

## 8. Phase III as built (December 2026, `feature/life-intelligence-phase3`)

Local code only. Nothing is deployed, migrated on a hosted project, or active for a real household.

### Data processing, end to end

| Stage | Where | Reads | Writes | Leaves the device |
|---|---|---|---|---|
| Intent | phone | her question (Talk It Out) or a fixed surface cue | nothing | no |
| Context selection | phone | only the records the intent's horizon needs | nothing | no |
| Labelling (WP8) | phone | structured fields only; every label from the fixed vocabulary in `genericLabels.ts`; known names redacted | nothing | no |
| Reasoning | phone | the selected packet | nothing | no |
| Explanation (optional) | server `herkeys-life-reasoning` (**not deployed**) | the labelled packet and findings; one consent read of her own `account_consents` row | nothing; no storage, no push, no schedule | only in synthetic evaluation mode with the evaluation key |
| Decision | phone | her tap | only through validated domain transitions | no |

**What can reach the provider** (and only in evaluation mode): opaque refs, vocabulary labels, times, durations and finding codes. User-written titles and names never do: sentinel exposure is 0/10 and 0/31.

**What the server refuses:**
- unknown labels or fields (strict contract)
- oversized bodies, cancelled while still streaming
- budget overrun (atomic reservation)
- any model answer that claims an action, invents a ref, an obligation or a time, diagnoses, or exceeds limits (hostile-answer validator)

### Durable data (WP9, two additive local migrations, hosted NOT applied)

| Migration | Adds | Guard |
|---|---|---|
| A `20261210090000_li03_capacity_meal_effort` | capacity profile: work window, preferred load, weekday capacity; meals: `cleanup_minutes`, `effort_source`, `prep_task_id` | a meal's prep task must be an open task in the same household and never owner-private (trigger) |
| B `20261210091000_li03_pattern_ledger` | pattern decisions: confirmed/rejected, minutes kept free, evidence at decision, review status | only a confirmed pattern may keep minutes free |

**Precedence (one source of truth per day).** For a given weekday:
1. her own weekday capacity, if set, wins
2. otherwise a confirmed pattern applies
3. otherwise the window default

Rejected patterns are suppressed until the evidence changes materially.

### Shared functions and existing users (WP11)

Personal capacity and meal effort reach Today, Calendar, Premium, the load tier, Tomorrow and the schedule **only** when `personalCapacityActive`, which requires the demo household and the flag. For every real household the shared path is byte-equivalent to Phase I (14/14 days, differential against the real Phase I code).

### Actions (WP10)

**Who can act.**
- Model output never changes state.
- A drop needs a proposal bound to:
  - account
  - user
  - household
  - task
  - logical day
  - the task's state and version
- Her explicit approval of exactly that proposal is then required.

**What is checked again at the boundary.**
- `approveCapacityDropTask` independently refuses any task that is:
  - unauthorized
  - a child's
  - shared
  - delegated
  - fixed
  - high-consequence
- An approval marker alone is never treated as authorization.

**Undo.**
- One tap, same day, refused if the task changed since.
- An undone drop is never learned as a "skip".

### Experimental surfaces (WP11)

Seven surfaces exist in one lab after Today's own sections. They are visible only with the build flag on AND the fictional demo household.
