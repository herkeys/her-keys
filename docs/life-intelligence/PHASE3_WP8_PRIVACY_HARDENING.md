# Life Intelligence Phase III · WP8 Privacy and server hardening

December 10, 2026 · `feature/life-intelligence-phase3` · no hosted deployment, no real household data, revised policy NOT activated

## 1. LI-S03 resolved: no user-written text in labels

**Finding (measured in WP7 evidence before this change).**
- In P18, the child event title "Juniper ADHD assessment at Maple Grove Elementary" was sent as "[c1] ADHD assessment at Maple Grove Elementary".
- "Payroll close" was also sent, so sentinel exposure was 4/10.
- Name replacement removed the child's name and left the diagnosis and the school in.

**Change: structured descriptions, not filtered free text.**
- Every fact label is now generated on the device from a **fixed vocabulary** (`src/domain/intelligence/genericLabels.ts`), using structured fields only. For example:

  | Kind | Labels |
  |---|---|
  | Event | "Child's plan", "Work commitment", "Household appointment", "Personal commitment" |
  | Task | "Money task", "Child's task" |
  | Meal | "Dinner" |
  | Life record | "Policy" |
  | Goal | "Goal" |
- Her words stay in `RefMap.localLabels`. They are used only to render answers on her device, and the user experience is unchanged.
- The server (`contract.ts` `ALLOWED_LABELS`) now **refuses any label outside that vocabulary**, for every fact kind. Phase II only fixed the labels for `child` and `external_event`. A test keeps the device and server vocabularies identical.
- Her typed message is the one free text left. Names Her Keys knows (her children and household people) are replaced locally with `[child]` or `[person]` before sending. This works for any script and for possessives (`redactKnownNames`).

**What regex screening is and is not.** The leak screens (amounts, long digit runs, e-mail, links, control characters) remain as defence in depth. **They are not anonymisation.** Her own message can still contain:
- names Her Keys doesn't know
- diagnoses
- schools
- third-party details
- other languages

That is why the consent scope below says her message is sent in her words.

**Test set:** `wp8Hardening.test.mjs`.

| Category | Examples |
|---|---|
| Medical | Chemotherapy (French), psychiatrist (German), paediatrician (Spanish), methadone, HIV test |
| School | Parent meeting (Chinese), IEP meeting, school names |
| Third parties | A neighbour's surgery |
| Confidential | Divorce mediation |
| Financial identifiers | A card number |
| Child diet | A celiac child's meal |

None of their words appear in the request. Every free-text label is refused by the server, including harmless ones like "Laundry".

**Re-measured:** sentinel exposure is now **0/10** on the Phase III set (was 4/10) and **0/31** on the Phase II held-out set. All requests are still accepted (20/20, 18/18), and accuracy is unchanged (`evidence/eval-phase3-*-wp8.json`).

## 2. Server hardening (`_shared/lifeIntelligence/handler.ts`, `herkeys-life-reasoning/index.ts`)

| Requirement | Before (Phase II) | Now | Test |
|---|---|---|---|
| Size before parsing | `req.text()` read the whole body, then the size was checked | `readBounded` refuses on a declared Content-Length, then **cancels the stream** as soon as the running total passes 24,000 bytes. 413 is returned before JSON parsing | ✔ (declared, streamed, handler) |
| Provider timeout | Adapter-only (12 s overall, ≤ 9 s per attempt) | Adapter, **plus** the handler's own backstop race (12.5 s). A hung provider still returns 504 | ✔ |
| Cancellation | The adapter's `AbortSignal.timeout` aborts fetch and body read | Unchanged (the shared adapter is Production code and is not modified). The backstop resolves the request even if an adapter never settles | ✔ (504 in < 2 s with a 50 ms backstop) |
| Provider exceptions | A throw reached the top-level catch (generic 503) | Synchronous throws and rejections become `ai_service_unavailable`. No error text is returned | ✔ |
| Budget concurrency | `count()` then `await`, then `record()`: two concurrent requests could both pass | Atomic synchronous `reserve()`. 10 concurrent requests against room for 3 give exactly 3 provider calls | ✔ |
| Retries | One count per request, although the adapter can call twice | Each request **reserves two calls** | ✔ |
| Spend limit | None (call counts only) | Worst-case cost (estimated input, 2,200 output tokens, ×2 attempts) is reserved before the call and settled after. Unknown token counts settle at the worst case. **No ceiling or no prices configured: refused before the body is read** | ✔ |
| Aggregate | Per-account only | Per-account **and** total-per-day ceilings | ✔ |
| Instance isolation | Unstated | **Documented limitation:** the budget is per instance (test shows two instances each allow their limit). The aggregate guarantee must come from a **provider-side spending cap on the evaluation key**. A shared counter would need a durable table and a third migration, which is not authorized | ✔ (limitation asserted) |
| Fictional content only | Account allow-list | Allow-list **and** the SHA-256 of the exact body must be a registered digest of the repository's fictional evaluation set (`LIFE_INTELLIGENCE_SYNTHETIC_DIGESTS`). A one-byte change is refused | ✔ |

New environment placeholders (empty, in `.env.example`): `LIFE_INTELLIGENCE_SYNTHETIC_DIGESTS`, `LIFE_INTELLIGENCE_SPEND_CEILING_USD`, `LIFE_INTELLIGENCE_PRICE_INPUT_PER_MTOK`, `LIFE_INTELLIGENCE_PRICE_OUTPUT_PER_MTOK`, `LIFE_INTELLIGENCE_MAX_REQUESTS_TOTAL_PER_DAY`. **Nothing was deployed.**

## 3. Provider retention and data processing (before any real-household activation)

| Item | Status |
|---|---|
| The request asks the provider not to store the interaction (`store: false`) | In code |
| Provider-side retention, abuse-monitoring logs, training use, region and sub-processors for the **evaluation** key's account and tier | **NOT VERIFIED.** It needs the provider's current terms for the specific account and plan, reviewed by legal. Engineering cannot verify this from the repository |
| A data-processing agreement covering household data | **NOT VERIFIED.** Prerequisite for any real-household activation |
| The paid vs free tier distinction (free tiers may permit training use) | **NOT VERIFIED.** The evaluation key's tier must be confirmed before any live run, even with fictional data |

## 4. Revised consent proposal (explicit scope design; NOT published or activated)

**Design: two receipts, both required, either one withdraws.**

| Scope | Covers | Existing? |
|---|---|---|
| `ai_processing` (`ai-data-processing-initial-v1`) | Talk It Out and Smart Inbox: her message plus relevant items | Existing. **Unchanged** |
| `ai_life_context` (proposed `ai-life-context-v1`) | Assembling a cross-module **structural** packet for a day, week or month: times, durations, areas, prep and travel minutes, renewal dates, connected-calendar busy time without titles, outcome totals | **New, opt-in, off by default** |

Rules:

- Life Intelligence calls the server only when **both** latest receipts are granted and current. Withdrawing either one stops the next request. The server reads both on every call, using the existing fail-closed pattern.
- No existing receipt is converted or assumed. Everyone starts with `ai_life_context` absent, so the feature is off.
- Declining `ai_life_context` changes nothing else. Talk It Out keeps working as it does today, and the deterministic insights on her device keep working without any AI.
- The withdrawal, history and account-deletion behaviour of `account_consents` is reused unchanged. No new table is needed: `consent_type` gains a value, which is a small additive change but still a migration, so it is **DEFERRED** beyond the two authorized migrations.

**Proposed copy** (it corrects the Phase II draft, which said titles of *private* items were removed; now **all** titles are):

> **AI planning help across your week (optional).** When you ask Her Keys about your day, week or month, it can describe your plan to an AI provider so the answer fits your whole life: when things happen, how long they take, which area of life they belong to, meal prep time you entered, renewal dates, and busy time from a calendar you connected. It does **not** send the titles you gave anything, names, notes, places, money amounts or document numbers; those stay on your phone. Your question itself is sent as you typed it, with the names of your children and household people replaced, so avoid typing details you would not want shared. It also sends totals of how often planned things were done, moved or skipped. This is processed by Google Gemini and is not stored by Her Keys afterwards. AI never changes your plan; every change waits for you. You can turn this off at any time, and it stops from your next request.

| Topic | Existing `ai-data-processing-initial-v1` | Phase II draft | Phase III proposal |
|---|---|---|---|
| Separate opt-in for cross-module context | No | No (one combined text) | **Yes** (`ai_life_context`) |
| Titles | Sent | Private and calendar titles removed | **All titles removed (enforced by the server)** |
| Her message | Sent | Sent | Sent, known names replaced, **disclosed** |
| Children and helpers | Not mentioned | Names removed | Names removed from facts and from her message |
| Withdrawal | Stops new requests | Same | Same, per scope |
| Provider retention | Not stated | "Not stored by Her Keys" | Same, plus provider terms required before activation (§3) |

## 5. Tests and results

| Suite | Result |
|---|---|
| `wp8Hardening.test.mjs` (new) | 19 / 19 |
| Life-intelligence suites, plus `localNotificationArchitecture` | 183 / 183 |
| `tsc --noEmit` | Clean |

**Existing tests changed, disclosed. Each change is a strengthening or a port change, and no assertion was removed.**

| File | Change |
|---|---|
| `wp3Privacy.test.mjs` | Handler dependencies use the new budget, spend and digest ports, and every body sent is registered. Same assertions, same expected statuses |
| `lifeIntelligence.test.mjs` | Private items now carry "Personal task" or "Personal commitment" depending on kind |
| `evaluateHeldout.mjs` | `--live` now needs spend controls, or it reports BLOCKED |

## 6. Gap register

| ID | Item | Status |
|---|---|---|
| LI-S03 | Sensitive words inside permitted labels | **Closed** (labels never carry her text, and the server enforces it) |
| LI-S04 | Per-instance ceiling | Mitigated: atomic, spend-capped, two calls reserved. The aggregate still needs a provider-side cap. **Open** for activation |
| LI-P3-05 | Her typed message can contain unknown names and sensitive details | Open. Disclosed in the proposed copy |
| LI-P3-06 | Provider retention, training and DPA for the evaluation and any production key | **NOT VERIFIED** |
| LI-P3-07 | `ai_life_context` consent type needs a migration | DEFERRED (outside the two authorized migrations) |
