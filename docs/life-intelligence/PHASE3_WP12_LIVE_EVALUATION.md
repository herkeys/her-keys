# Life Intelligence Phase III · WP12 Live Gemini evaluation

December 10, 2026 · `feature/life-intelligence-phase3`.

## Result: BLOCKED

The authorized credential `LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY` is not available. It is absent from:
- this process's environment
- the Windows User scope
- the Windows Machine scope

Only presence was checked; no value was read or printed.

As instructed, nothing was substituted:
- no Production or Staging key
- no other provider
- no credits purchased, no paid billing enabled, no plan upgraded

The run made **0 requests**. Evidence: `docs/life-intelligence/evidence/eval-phase3-live.json`, produced by

```
node --import ./tests/support/register-ts.mjs tests/life-intelligence/evaluateHeldout.mjs --live
```

## The controls are in place and enforced before any request

| Authorized limit | Where it is enforced | State |
|---|---|---|
| Synthetic accounts and households only | the live pass sends only the held-out fictional households, under the `synthetic-eval` account, whose request digests are allow-listed in `handleLifeReasoning` | ready |
| At most 40 requests | `LIVE_MAX_REQUESTS`, default 40; the loop stops at the limit | ready |
| Concurrency at most 2 | the loop is sequential (concurrency 1) | ready |
| 2,200 output tokens | `MAX_OUTPUT_TOKENS` in the handler, plus the adapter's `max_output_tokens` | ready |
| 12 s deadline | `PROVIDER_DEADLINE_MS = 12_000` | ready |
| $5 ceiling (pending approval) | `spendControlsFrom(LIVE_SPEND_CEILING_USD, prices)` and the shared budget. **Without a configured ceiling and prices the run refuses with BLOCKED and makes no request**, even when a key is present | ready; the ceiling value awaits approval |
| No Production key | the harness reads only `LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY` | ready |
| Validation never relaxed | every answer passes through the same server contract and hostile-answer validator as the Edge Function | ready |

## Real and mock results stay separate

| Kind | Files |
|---|---|
| Real provider | `eval-phase3-live.json` only (here: BLOCKED, 0 requests) |
| Deterministic and mock | `eval-phase3-heldout-*.json`, `eval-phase3-p3-*.json` |

No mock number is reported as a model result. The Phase II files (`eval-heldout-live.json`, `eval-heldout-mock.json`) were not overwritten.

## To unblock (owner)

1. Provide an evaluation-only Gemini key as `LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY` in the run environment, never in source, reports or bundles.
2. Approve the $5 ceiling, and supply `LIVE_SPEND_CEILING_USD=5` with `LIVE_PRICE_INPUT_PER_MTOK` / `LIVE_PRICE_OUTPUT_PER_MTOK` taken from the provider's current price list.
3. Run the command above with `--live --write`.

The command records latency, tokens, cost at the supplied prices, validation outcomes and violations, labelled `source: live`.

| Id | Gap | Class |
|---|---|---|
| LI-P3-19 | Live Gemini evaluation not run: evaluation credential unavailable; ceiling pending approval | BLOCKED |
