# Her Keys Life Intelligence · Phase I audit

December 9, 2026 · branch `feature/life-intelligence-phase1`, based on the SDK 57 stable Build 5 candidate (`dbd0fb8`, code at `9f3cbac`). Build 4, both Build 5 candidates, and Production are unchanged.

This audit traces source code only. "Implemented" means a code path exists and is reached. "Documented intention" means a comment, ADR, or product document describes it but no runtime path uses it. Every row cites the file that decides it.

## 1. What the model actually sees today

Her Keys has **two** Gemini paths. Neither receives household records.

| Path | Code | What is sent | What comes back | Guards |
|---|---|---|---|---|
| Talk It Out | `supabase/functions/herkeys-ai/index.ts`, client `src/platform/herKeysAiClient.ts` | Conversation state (topic, stage, hypothesis, up to 8 evidence chips, pending question), up to 12 history lines, her message, selected chip id | 1–3 messages, next conversation state, chips | Server-side consent check (`ai-data-processing-initial-v1`); strict schema; stage and evidence transition rules; confidence capped at "possible"; URL and action-claim regex; no tools; deterministic "I don't know" turn; 12 s deadline |
| Smart Inbox (Premium) | `supabase/functions/smart-inbox-extract/index.ts`, `_shared/premium/smartInbox/contract.ts` | One note (≤4,000 chars), today's date, timezone, children and people as opaque refs (`c1`, `p2`) **with names**, active areas | Typed task/event/Needs Me proposals, ambiguities, unsupported reasons | Entitlement, consent, quota and cost cap checked before the call; output treated as hostile; nothing stored or logged |

The Talk It Out system instruction tells the model to "never claim knowledge of household records, calendars, money, children" — accurately, because it has none. Every observation Her Keys makes about a real day (overlaps, capacity, deadlines, handoffs) is computed on the device and never explained by the model.

The deterministic Talk It Out engine (`src/features/talk-it-out/engine.ts`) is a scripted topic tree. It is the fallback whenever the function is unavailable.

## 2. Module-by-module trace

Legend: **D** deterministic, **AI** model-assisted, **—** absent.

| Module | Collects | Authoritative store | Shares with | Reaches an LLM | Reasoning | Actions | Behaviour feeds back | Mental load |
|---|---|---|---|---|---|---|---|---|
| Talk It Out | Free text, chip answers | `discovery` (topic and answer ids only, never words) | Nothing downstream | Yes (conversation only) | AI with D fallback | None (no tools) | No | Reduces (conversation), but can't act on what she says |
| Life Inbox / capture | Free text → typed proposals | Tasks, events, Needs Me after her review (`capture/coordinator.ts`) | Every module via canonical rows | Smart Inbox only (Premium) | D local reader; AI extraction | Create after review | `interpretation` accepted/declined observations | Reduces |
| Today / Chief of Staff | — (reads) | — | — | No | D: `briefingFor`, `attentionFor`, `oneMoveForDay`, one Daily Load primary verdict (`features/today/model/todayView.ts`) | Approve move/drop/shorten/protect, complete | Action records and observations | Reduces, but shows **one** issue at a time |
| Daily Load | — (reads) | `actions` | Today, Calendar, One Move | No | D: overlaps, transition buffer, travel-aware gap, capacity pressure, overdue (`domain/dailyLoadIssues.ts`) | `recommendationActions.ts` | Declines recorded | Reduces |
| Calendar capacity | — | — | — | No | D: reuses Daily Load classification, records what it couldn't know (`features/calendar/model/capacity.ts`) | Event edits | — | Neutral |
| One Move | — | `oneMoves` | Today | No | D: smallest task on today's radar, then oldest Needs Me; withheld when the day is overloaded; blocked tasks excluded (`domain/oneMove.ts`) | Complete | `selected/withheld/completed` observations, evidence links | Reduces |
| Operating Profile | Onboarding goals, strengths, struggles | `onboarding` | Profile screen | No | D: fixed "possible" sentences (`features/onboarding/buildOperatingProfile.ts`) | — | **No** — never revised by behaviour | Neutral |
| Momentum (Premium) | — | — | Momentum section | No | D: friction from her own postponements, confidence promoted by independent sightings (`domain/premium/momentum/friction.ts`) | — | Reads observations | Reduces |
| Systems & routines | Name, steps, schedule, owner | `systems`, `systemSteps`, `recurrences` | Home, Kids | No | D | Editor | Run observations | Neutral; AI proposal contract is **types only** (`features/systems/ai/systemProposalTypes.ts`) |
| Kids | — (projection) | Child-subject events and tasks, responsibilities | Today, Co-parent | No | D: coverage, plan readiness, unknown facts (`features/kids/projection.ts`) | Delegate, complete | Responsibility observations | Reduces |
| Co-parenting | Handoffs, prep, money follow-ups | Co-parenting-category events and tasks, responsibilities | Kids, Calendar (read-only link) | No | D (`features/coparent/projection.ts`) | Handoff edits | Yes | Reduces |
| Money | Obligations and income as Task rows with a value facet | `tasks` (money category) | Today, One Move (inflow never offered; autopay pre-due suppressed) | No | D | Mark paid | Completion | Reduces |
| Meals | Planning records (date, slot) | `meals` | Today, Home | No | D | Add, archive, meal task | — | Neutral; **prep minutes are never written or read** |
| Home | Visits, tasks | tasks, events | Today | No | D, reads observations | Edits | Yes | Neutral |
| Work & career | Opportunities, next actions | `careerOpportunities`, dependencies | Today attention (`opportunity_follow_up`) | No | D | Edits | — | Neutral |
| People OS | Owner-private context per person | `personContexts`, `personTaskLinks` | People screens only | No | D | Follow-up tasks | — | Neutral |
| Life Admin | Records, dates, OCR on device | `lifeRecords`, `lifeRecordLinks` | Life hub | No (OCR is local) | D | Create task from record | — | Reduces; renewals never reach Today unless she made a task |
| Me / Rebuild | Focus areas and links | `rebuildFocuses`, `rebuildFocusLinks` | Rebuild screens | No | D, reads observations | Edits | Yes | Neutral |
| Google Calendar | Read-only events, on demand | Not stored (fetched by `calendar-data`) | Calendar panel only (`useGoogleCalendarBridge.ts`) | No | — | Connect/disconnect | — | **Adds**: shown beside, never counted in load or conflicts |
| Weather | Coarse forecast | Not stored | Today card only (`WeatherContextCard.tsx`) | No | — | — | — | Neutral; display only |

## 3. Shared primitives that already exist

The foundation is richer than the product uses. These are canonical and reusable without new authoritative records:

- **Typed references and dependencies** (`foundation/typedRef.ts`, `structure.ts`): `requires`, `part_of`, `alternative_to` across domains, with cycle refusal and `isBlocked`.
- **Responsibilities** (`foundation/responsibility.ts`): who holds what, request/acknowledge/accept/decline/return, `ackDueAt`, `stillNeedsMe`.
- **Behaviour observations** (`foundation/observation.ts`): append-only typed outcomes per kind.
- **Patterns and evidence links** (`foundation/pattern.ts`): candidate → confirmed (only by her) → rejected/retired, confidence as provenance.
- **Capacity profile** (`structure.ts`): per-household day window and transition buffer overrides.
- **Provenance and confidence** (`foundation/provenance.ts`, `reasoning/confidence.ts`): producer, artifact lineage, promotion rule.
- **Cross-domain related set** (`reasoning/related.ts`) and **briefing inputs** (`reasoning/briefing.ts`).
- **Attention reasons** (`reasoning/attention.ts`): deadline, risk, conflict, capacity overload, approval, unacknowledged delegation, external change, Needs Me, opportunity follow-up.
- **Intents, decisions, executions, outcomes** (`foundation/authorization.ts`): an approval ledger with no autonomous executor wired.

## 4. Cross-module integration matrix

✔ implemented and reached · ◐ partial · ✖ missing · ★ implemented in this Phase I proof of concept (not wired to screens)

| From ↓ / To → | Calendar | Daily Load | Kids | Co-parent | Work | Meals | Money | Life Admin | Talk It Out / LLM |
|---|---|---|---|---|---|---|---|---|---|
| **Calendar** | — | ✔ events, travel, prep | ✔ child subject | ✔ handoff events | ◐ category only | ✖ | ✖ | ✖ | ★ bounded facts |
| **Daily Load** | ✔ | — | ✖ no child-coverage reading ★ | ✖ ★ | ✖ ★ | ✖ prep ignored ★ | ✖ | ✖ | ★ explained by model |
| **Kids** | ✔ | ✖ ★ | — | ✔ | ✖ ★ coverage vs work | ✖ | ◐ | ◐ subject on records | ★ refs only, never names |
| **Co-parent** | ✔ | ✖ | ✔ | — | ✖ | ✖ | ✔ follow-ups | ✖ | ★ unanswered handoff |
| **Meals** | ✖ | ✖ ★ prep counted when entered | ✖ | ✖ | ✖ | — | ✖ | ✖ | ★ heavy-day meal |
| **Money** | ✖ | ◐ as tasks | ✖ | ✔ | ✖ | ✖ | — | ✖ | ★ due, never amounts |
| **Life Admin** | ✖ | ✖ | ◐ | ✖ | ✖ | ✖ | ✖ | — | ★ renewal without task |
| **Systems** | ◐ recurrence | ✖ | ✔ | ◐ | ✖ | ✖ | ✖ | ✖ | ✖ |
| **Goals / Rebuild / Momentum** | ✖ | ✖ | ✖ | ✖ | ✖ | ✖ | ✖ | ✖ | ✖ (Phase II) |
| **Google Calendar** | ◐ shown beside | ✖ ★ busy time | ✖ ★ | ✖ | ✖ ★ | ✖ | ✖ | ✖ | ★ read-only, deduplicated |
| **Weather** | ✖ | ✖ | ✖ | ✖ | ✖ | ✖ | ✖ | ✖ | ✖ (deferred, §Roadmap) |
| **Observations** | — | ✖ (counts shown ★, never applied) | ✔ | ✔ | — | — | — | — | ★ counts only |

## 5. Ranked intelligence gap register

Ranked by mental-load impact, then by how much existing structure already supports a fix.

| Rank | ID | Gap | Evidence | Phase I disposition |
|---|---|---|---|---|
| 1 | LI-G01 | The LLM never sees any household fact, so it cannot explain her actual day | `herkeys-ai/index.ts` `providerInput` | ★ Separate contextual pathway with a bounded, minimised packet and a stricter contract |
| 2 | LI-G02 | Today surfaces exactly one Daily Load verdict; a child's appointment inside a work block reads as a generic fixed overlap | `dailyLoadIssues.ts` primary ordering | ★ Cross-module findings (coverage gap, handoff, meal, deadline), capped at 3 per day |
| 3 | LI-G03 | Meal preparation (`prepMinutes`) is synced but never written by any screen or read by any calculation | `foundation/commitment.ts`, grep for writers | ★ Counted when entered, reported as unknown otherwise. Writing it needs a Meals UI field (owner decision) |
| 4 | LI-G04 | The capacity approval boundary accepts a drop only while capacity pressure is Today's single primary verdict | `recommendationActions.ts` `liveCapacityPressure` | Documented and tested. The PoC reports `refused_by_boundary` instead of bypassing it |
| 5 | LI-G05 | The stored capacity profile is never read: everyone gets 06:00–22:00 and 45 minutes | `structure.ts` `capacityWindowFor` has no caller | ★ Personalised capacity, identical to the baseline when unset |
| 6 | LI-G06 | Connected Google Calendar events never count toward load or conflicts | `useGoogleCalendarBridge.ts` | ★ Read-only busy time, deduplicated against linked and identical events |
| 7 | LI-G07 | Life Admin renewals reach Today only if she already made a task | `attention.ts` has no life-record reason | ★ 30-day renewal finding with a de-duplicated capture proposal |
| 8 | LI-G08 | The Operating Profile never changes after onboarding | `buildOperatingProfile.ts` | Design in the architecture document §5 |
| 9 | LI-G09 | `proposePattern` has no caller; Momentum's friction is recomputed and never offered for confirmation | `patterns.ts`, `momentum/friction.ts` | Design §5 |
| 10 | LI-G10 | The Systems AI contract is types only | `systemProposalTypes.ts` | Out of Phase I |
| 11 | LI-G11 | Weather is display-only | `WeatherContextCard.tsx` | Roadmap |
| 12 | LI-G12 | Talk It Out starter chips cannot reach Gemini (inherited finding F1) | `validRequestSemantics` | Unchanged; the new pathway doesn't depend on chips |

## 6. Does each module reduce or add work?

Most modules reduce work locally but leave the joining to her: Kids knows who's covering a pickup, Calendar knows she's in a meeting, Meals knows lasagna is planned, but no surface says *"the dentist is inside your work block, nobody is taking Maya, and lasagna needs 75 minutes on a day that's already full."* That joining is the cognitive work the Life Intelligence layer takes on. Google Calendar currently **adds** work: she must compare two calendars herself.
