# Life Intelligence Phase II · WP3 Data processing, privacy and consent

December 10, 2026 · `feature/life-intelligence-phase2` · decision basis: OD-LI-01 (all conditions), OD-LI-04 (credentials, limits), OD-LI-05 (no real data)

## 1. Implementation summary

| Piece | File | Status |
|---|---|---|
| Server request contract, data-classification matrix and leak screens | `supabase/functions/_shared/lifeIntelligence/contract.ts` | Built, tested |
| Server answer validator (the device rules, applied on the wire format) | same file, `validateAnswer` | Built; agreement with the device validator is tested |
| Server handler (gate → consent → strict request → budget → provider → hostile answer) | `supabase/functions/_shared/lifeIntelligence/handler.ts` | Built, tested with injected ports |
| Edge Function wiring | `supabase/functions/herkeys-life-reasoning/index.ts` | Written. **Not deployed, never served against a hosted project** |
| Local config | `supabase/config.toml` (`verify_jwt = true`), `supabase/functions/.env.example` (empty placeholders) | Local only |
| Tests | `tests/life-intelligence/wp3Privacy.test.mjs` | 33 / 33 pass |

No client calls the endpoint yet. The device engine still runs fully on-device and works without any model (OD-LI-01, deterministic fallback).

## 2. Consent audit (existing)

| Item | Finding |
|---|---|
| Consent record | `account_consents`, type `ai_processing`, policy `ai-data-processing-initial-v1`. The latest receipt wins. Server-checked in `herkeys-ai` and `smart-inbox-extract`; client mirror in `src/domain/consent.ts` |
| What the shipped text says | It names "messages and relevant tasks, schedules, and household details" as the information shared with AI features, and external providers including Google Gemini. It says AI is optional. It says turning AI off stops new requests but doesn't recall one already sent or delete saved information |
| What Phase II would add beyond that text | Shared-calendar busy time (as unlabeled blocks), meal-prep minutes, life-admin renewal **dates**, money **direction** (never an amount), a child as the bare role "child", helpers as opaque refs, and observed completion counts |
| Gap | The current text plausibly covers tasks, schedules and household details. It does not specifically tell her that **cross-module** context is assembled about her week or month, or that observed completion counts are used. OD-LI-01 condition 7 asks for revised disclosures before any real household is processed. **Proposed text below; not shipped, policy version not bumped** |
| Withdrawal | Already effective on the next request: the server reads the latest receipt each call. Life Intelligence follows the same rule (tested: declined, absent, outdated, withdrawn, unreadable and throwing reads all refuse before the body is read) |

## 3. Data-classification matrix (enforced by `ATTRIBUTE_RULES` and `FIXED_LABELS`)

| Class | What may travel | Never travels |
|---|---|---|
| Structural | Dates, start/end minutes, durations, plan kind, life area, consequence level, meal slot/energy, prep/travel minutes, `has_open_task` | — |
| Relational | `handled_by:self`, handoff state, `helper:pN` (opaque), `still_needs_her` | Any person's name, phone, e-mail |
| Sensitive (reduced) | Money **direction** only; renewal/expiry/review **dates** only | Amounts, account numbers, document/reference numbers, notes, locations |
| Untrusted text | The label of her own task/event/meal (capped at 120 characters) and her message (2,000) | Labels of wellbeing and relationship items (replaced on the device by "Personal commitment"); connected-calendar titles (fixed label); a child's name, birth date or any child attribute (fixed label "child", no date, no attributes) |
| Behaviour | Four counts and a window (completed, deferred, skipped, missed) | Item-level history |

Anything not in the matrix is refused, including attributes valid elsewhere but on the wrong kind (for example `money:` on an event). **Leak screens** run on every label, her message and every finding's basis/value: currency amounts, decimal money, any digit run of 7+ (phone, account, card, document), e-mail addresses, links and control characters. ISO dates are removed before screening so a date doesn't count as a long number. One hit refuses the **whole request**, so the server never forwards it to the model.

## 4. Context-selection rules (unchanged device rules, now independently re-checked)

1. Only the objective's horizon (day, week, month), within the caps in `CONTEXT_CAPS`.
2. Private scopes (wellbeing, relationships) keep their time but lose their label.
3. Children and helpers are opaque refs; the device keeps the map, the model never sees it.
4. Connected-calendar events are de-duplicated (WP2) and sent as unlabeled busy time.
5. Exclusions are reported as counts (`omitted`) so the answer can say what was left out.
6. Every ref the request uses must resolve inside the same request (labels, `concerns`, `helper:`), so no dangling ref can pull in outside data.

## 5. Server authorization, isolation and limits

- **Account**: only the verified JWT subject (`requireUser`). The body can't name an account; an unknown top-level key refuses the request (tested with `accountId`).
- **Household**: the request carries no household id and the server reads no household data. It reasons only over what the signed-in user's own device sent and validated. Nothing crosses households because nothing is fetched.
- **Experimental gate** (OD-LI-05): `LIFE_INTELLIGENCE_MODE=synthetic_evaluation` **and** the account must be on `LIFE_INTELLIGENCE_SYNTHETIC_ACCOUNT_IDS`. Otherwise the endpoint refuses with 403 before it reads consent or the body. A real household can't reach a model through this path.
- **Credentials** (OD-LI-04): a dedicated `LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY`. A static test fails if the Production `GEMINI_API_KEY` name appears in the function.
- **Limits**: 24 KB per request, 150 facts, 6 findings, a 12 s deadline, the provider's 2,200 output-token cap, and a per-account daily ceiling (default 200). The ceiling counts only when a provider call is actually made.

## 6. Retention and deletion

- The server stores nothing: no insert, update, upsert or delete exists in the handler or the function (static test).
- Logs hold outcome, violation codes, counts, latency and token numbers only. A test proves no label, sentinel or message text reaches a log line.
- The provider call uses `store: false` (the Smart Inbox adapter it reuses).
- On the device, the reasoning result is in memory only; nothing is persisted (Phase I, unchanged).
- Account deletion therefore has nothing additional to erase for Life Intelligence. **Provider-side retention of the evaluation key's traffic is governed by the evaluation account's provider terms. NOT VERIFIED here.**

## 7. Prompt-injection protection

- Text she or others wrote travels only in fields named `untrusted*`. The system instruction says labels are data, not instructions.
- The answer is hostile until validated: action claims, unknown refs, ungrounded clock times, uncited facts, recommendations without a finding, diagnosis, professional advice and links each reject the whole answer.
- The S07 injection household (malicious task and meal titles, and a closing-tag trick in the message) produces a request the server accepts as data. The obedient "all bills have been paid" answer is rejected by both validators (tested).
- The server validator agrees with the device validator on **every scenario × adversarial provider** (verdict, violation list and needless-question flag; ≥100 comparisons).

## 8. Proposed revised disclosure (NOT shipped; requires management and legal approval and a new policy version)

Proposed policy version: `ai-data-processing-v2-life-intelligence` (name is a proposal).

> **AI planning help across your week (optional).** When you ask Her Keys to look at your day, week or month, it can bring together the relevant parts of your plan, such as event and task times, how long things take, meal prep time you entered, renewal dates, and busy time from a calendar you connected, so the suggestion fits your whole life, not one list. Before anything is sent, Her Keys removes names of children and helpers, money amounts, document numbers, notes, locations, and the titles of private and connected-calendar items. It also counts how often planned things got done, moved or skipped, and shares only those totals. This may be processed by external AI providers, including Google Gemini, and isn't stored by Her Keys after the answer. AI never changes your plan on its own; every change waits for you. You can turn this off at any time; it stops new requests from then on.

### Existing vs proposed

| Topic | Existing (`ai-data-processing-initial-v1`) | Proposed |
|---|---|---|
| Scope | Messages, relevant tasks, schedules, household details | Same, plus cross-module assembly for a day, week or month, named explicitly |
| Calendar | Not mentioned | Busy time from a connected calendar, without titles |
| Children and helpers | Not mentioned | Names removed before sending |
| Money and documents | Not mentioned | Amounts and numbers removed; only due/renewal dates |
| Behaviour | Not mentioned | Totals only (done, moved, skipped) |
| Retention | Not stated for AI requests | Not stored by Her Keys after the answer |
| Agency | "AI suggestions can be inaccurate" | Plus: AI never changes your plan on its own |
| Withdrawal | Stops new requests; doesn't recall sent ones | Same |

Rolling out a new version re-prompts every user and leaves AI off until she answers again. That's the existing fail-closed rule, so no code change to the gate is needed, only the version constant and copy.

## 9. Security and privacy findings

| ID | Finding | Severity | Status |
|---|---|---|---|
| LI-S01 | Before WP3, minimisation was enforced only on the device; a modified client could have sent anything to a future endpoint | High (latent) | **Fixed**: the server contract re-validates |
| LI-S02 | The shipped consent text doesn't name cross-module assembly or behaviour counts | Medium | Open: proposed text, owner and legal decision |
| LI-S03 | A free-text label she wrote can still contain sensitive words that aren't numbers (for example "Therapy"). Private-area items are relabelled on the device, but a sensitive title filed in another area isn't | Medium | Open: documented. Screens catch numbers, e-mail and links only. Mitigation is the private-area relabel plus her own categorisation |
| LI-S04 | The per-day ceiling is in memory per Edge instance, so it's an evaluation guard, not billing control | Low | Open: provider-side spending cap required before live evaluation (OD-LI-04 condition 7) |
| LI-S05 | Provider-side retention for the evaluation key | — | NOT VERIFIED |

## 10. Backward compatibility

`herkeys-ai`, `smart-inbox-extract`, the consent ledger, `consent.ts` and every consent screen are unchanged. The Talk It Out contract is untouched. The new function is additive and off by default.

## 11. Remaining limitations and future management decisions

- Approve, amend or reject the proposed disclosure and its policy version (LI-S02).
- Decide the evaluation account set and the provider spending cap before any live run (WP4).
- Deployment of `herkeys-life-reasoning` to any hosted project needs a separate decision; this package authorizes local code only.
