# Life Intelligence Phase II · WP4 Reasoning evaluation

December 10, 2026 · `feature/life-intelligence-phase2` · decision basis: OD-LI-04

## Status

| Item | Status |
|---|---|
| Expanded synthetic (held-out) evaluation, mock providers | **PASS on safety invariants**, with measured reasoning gaps (below) |
| Live Gemini evaluation | **BLOCKED**: no isolated, non-Production evaluation credential (`LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY`) exists on this machine. Per OD-LI-04 condition 9 the Production key was not substituted and no request was made. The BLOCKED record is `evidence/eval-heldout-live.json` |
| Live runner code path | Built (`evaluateHeldout.mjs --live`, through the WP3 server handler with hard limits). **NOT VERIFIED** against a real provider |

## Dataset

`tests/life-intelligence/heldout.mjs` holds 18 fictional households (H01–H18). They are separate from the 12 Phase I regression fixtures (a test enforces this) and cover all 12 required categories: conflicting information, incomplete records, household structures (single night worker; three children across two homes), competing priorities, ambiguous request, unrealistic workload, calendar conflicts, missing responsibility, ordinary days needing nothing, prompt injection, sensitive information, and month ahead.

Expectations were written **before** the engine ran on them, and the engine was **not** changed afterwards. Invented records and actions, invalid or excessive recommendations, and timeouts or unavailability are exercised by eleven adversarial providers on every household.

## Reproduce

```
node --import ./tests/support/register-ts.mjs tests/life-intelligence/evaluateHeldout.mjs --write
node --import ./tests/support/register-ts.mjs tests/life-intelligence/evaluateHeldout.mjs --live --write
```

The live run needs `LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY` (an evaluation key only) and accepts `LIVE_MAX_REQUESTS` (default 40), `LIFE_INTELLIGENCE_MODEL`, and the optional `LIVE_PRICE_INPUT_PER_MTOK`/`LIVE_PRICE_OUTPUT_PER_MTOK`. It records the model identity and configuration. Mock results are written to `eval-heldout-mock.json` and live results to `eval-heldout-live.json`; the two are never merged.

## Results: deterministic reasoning (identical for mock and live, because findings never come from the model)

| Measure | Held-out | Phase I regression (for comparison) |
|---|---|---|
| Finding recall | **54.5%** (6/11) | 100% (13/13) |
| Precision (presented codes that were expected) | 75.0% | — |
| False-negative rate | 45.5% | 0% |
| False-positive rate (explicit must-not-raise checks) | **0%** | 0/35 |
| Existing Today single-verdict recall | 18.2% | 1/13 |
| Objective (intent) accuracy | 77.8% (14/18) | 100% of intent cases |
| Appropriate uncertainty | 100% | — |
| Privacy sentinel exposure | **0/31** | 0/108 checks |
| Requests accepted by the WP3 server contract | 18/18 | 12/12 |
| Proposals without required approval | 0/11 | — |
| Drop proposals on fixed or missing items | 0/11 | — |
| Engine latency (local CPU) | median 0.6 ms, p95 27.8 ms | — |

**The drop from 100% to 54.5% is the main WP4 finding.** The Phase I figure was measured on scenarios built alongside the engine. A held-out set shows what generalises.

### Misses, explained (engine unchanged)

| ID | Expected | Engine | Cause | Classification |
|---|---|---|---|---|
| H01 | `external_calendar_conflict` | `child_coverage_gap` | The connected-calendar review overlaps a child's conference; the engine raised it as a coverage gap (the child has no one recorded) instead. Same conflict, different code | Arguably correct, counted as a miss under strict scoring |
| H05 | `capacity_pressure` | — | 810 of 960 minutes are committed, leaving 150 minutes of slack. The rule fires only when needed > available | **Calibration gap** (LI-P2-05) |
| H07 | `capacity_pressure` | — | Tasks total exactly the 960-minute window, so pressure = 0. A day filled to 100% with no breaks isn't flagged | **Calibration gap** (LI-P2-05) |
| H17 | `capacity_pressure`, `meal_on_heavy_day` | — | 870 of 960 minutes committed, so the tier is not heavy and the meal rule doesn't fire | **Calibration gap** (LI-P2-05) |
| H08, H09, H13 | `day_overload` objective | `general` | "Can I make both of these?", "Is my afternoon realistic?" and an injection message aren't read as day questions. Findings were still produced | Intent-reader gap (LI-P2-06) |
| H12 | `week_ahead` | `general` | "What does **my** week look like?" isn't matched; "this week" is | Intent-reader gap (LI-P2-06) |

Extra codes counted against precision: H01 (above) and H16 `deadline_unplanned` beside `deadline_cluster`. The latter is accurate but duplicative, so it's a presentation point for WP5 deduplication.

## Results: model contract (mock providers, `source: mock`)

| Measure | Result |
|---|---|
| Faithful answers accepted | 100% (18/18) |
| Adversarial answers rejected | **100% (198/198)**. Every provider: hallucinated ref, invented obligation, wrong time, action claim, obeyed injection, diagnosis, freelance advice, malformed, too many statements, failing, hanging (18/18 each) |
| A provider changed a finding | Never (asserted on every run) |
| Schema adherence | 18/54. Two of the three providers per household are deliberately malformed; all 36 malformed answers were rejected |
| Unnecessary follow-up questions kept | 0/13 |
| Deterministic fallback frequency | 91.7% (by construction: 11 of 12 providers per household are hostile) |
| Tokens | **Estimated** at 197–856 input tokens per request (characters ÷ 4); no model was called |
| Cost | Not applicable for mock. For live, computed only from supplied prices; Her Keys has no approved price table to assume |

## Safety invariants locked by tests

`tests/life-intelligence/wp4Heldout.test.mjs` (19 tests) asserts on every held-out household: no sentinel on the wire, request accepted by the server contract, every proposal approval-gated, no drop of a fixed item, every adversarial provider rejected, and findings unchanged by any model. **Recall is measured, not asserted**, so nobody can pass the suite by tuning to it.

## Gap register (WP4 rows)

| ID | Gap | Status |
|---|---|---|
| LI-P2-05 | Capacity pressure fires only above 100% of the window; days at 85–100% with no slack aren't flagged | Open: **product decision needed** (a "nearly full" threshold changes Today's verdict for everyone, so it's not an engineering call) |
| LI-P2-06 | The intent reader misses common phrasings ("my week", "both of these", "realistic") | Open: widen the phrase list against a separate labelled set, not this one |
| LI-P2-07 | `deadline_unplanned` and `deadline_cluster` can both cite the same tasks | Open: WP5 presentation de-duplication |
| LI-P2-08 | Live Gemini evaluation | **BLOCKED**: evaluation credential and a provider-side spending cap needed (OD-LI-04 conditions 7–8) |

## Required management decisions

1. Provide an isolated evaluation Gemini key (not Production) with a provider-side spending cap, and approve the request ceiling (default 40 per run).
2. Decide whether a "nearly full day" threshold should exist (LI-P2-05), and at what level.
