# Life Intelligence Phase III · WP11 Experimental UIs and the disabled-path audit

December 10, 2026 · `feature/life-intelligence-phase3`. Local code only. Nothing here reaches a real household.

## 1. The disabled-path audit (WP2's shared Daily Load changes)

**Finding: the defect was real.** In Phase II, WP2 changed the shared Daily Load functions so that stored capacity settings and meal effort were read whenever they were present, **regardless of the presentation flag**. The flag hid the insight cards, but not this behaviour change. Today, Calendar, Premium review, the load tier, Tomorrow preview, the schedule context and the approval boundary all consumed it. A real household that had stored capacity or meal prep (for example through sync) would have seen different verdicts.

**Fix.** The only place personal capacity is now read for shared consumers is `src/domain/dailyLoadContext.ts`:

```ts
personalCapacityActive(state) = state.origin === 'demo' && EXPO_PUBLIC_HERKEYS_LIFE_INTELLIGENCE === '1'
sharedDailyLoadOptions(state, date)  // PRE_LIFE_INTELLIGENCE_OPTIONS ({}) unless active
sharedCapacityWindow(state)          // the built-in window unless active
```

Every shared consumer now calls these instead of `dailyLoadOptionsFor` / `capacityWindowFor`:
- `dailyLoadDecisions.ts`
- `loadTier.ts`
- `premium/dailyLoadReview.ts`
- `tomorrowPreview.ts`
- `calendar/model/projectCalendar.ts`
- `today/model/todayView.ts`
- `today/model/upcoming.ts`
- `store/ScheduleContext.tsx`
- `dailyLoadFor` itself

### Evidence

**`tests/life-intelligence/wp11DisabledPath.test.mjs` (8/8).**
- Takes a household with everything stored: a capacity window of 08:00–18:00 with a 15-minute buffer, a work window, a preferred load, weekday capacity, and meals with 90 min prep, 30 min cleanup and `effortSource` `user`.
- Requires the same results as the same household with nothing stored, for 9 consumers over 14 days. Four combinations are tested:
  - flag unset, real household
  - flag `"1"`, real household
  - flag `"0"`, real household
  - demo household, flag unset
- Requires equality with the literal pre-WP2 call.
- Requires that the enabled path *does* change verdicts, so the test cannot pass vacuously.
- Requires that nothing writes.
- Requires that the lab renders `null` with the flag unset at build time.

**`docs/life-intelligence/evidence/phase3-wp11-disabled-path.json`** is a differential against the **actual code** of each phase, using the same stored household with the flag unset, over 14 days:

| Code | Days matching Phase I (5ee6ba3, before WP2) |
|---|---|
| Phase II head (64fa144) | 13 of 14 (diverged on 1 day) |
| Phase III, disabled path | **14 of 14** |

### Disclosed test changes

**`tests/life-intelligence/wp2DataFoundation.test.mjs`** — certifies the *enabled* path.
- Sets the flag and wraps 14 calls in `on(state)`, i.e. origin `demo`.
- Without this, those tests would now be measuring the disabled path.
- No assertion was weakened; the expected values are unchanged.

**`tests/calendarValidation.test.mjs`** — narrows an allow-list, it does not expand one.
- Calendar's permitted structure imports go from `['capacityWindowFor','standingOf']` to `['standingOf']`.
- Calendar now gets the window only through `sharedCapacityWindow`.

## 2. The seven experimental surfaces

All seven live in `src/features/life-intelligence/LifeIntelligenceLab.tsx`, with the pure view model in `model/labView.ts`. The lab is mounted in Today directly after the WP5 insights card, i.e. after all of Today's own sections.

**Gating, checked twice:**
- `TodayLifeIntelligenceLab` returns `null` unless `LIFE_INTELLIGENCE_ON`, which is inlined at build time.
- `labAvailable(state, flag)` also requires `state.origin === 'demo'`, the fictional household.

A real household with the flag on renders nothing; a test covers this.

| # | Surface | What it does | The only write path |
|---|---|---|---|
| 1 | Capacity settings | Day start and end (±30 min, at least 2 h), buffer 15/30/45/60, a lighter weekday, clear weekday limits; says whether the value is hers or the Her Keys default and which source decides today (WP9 precedence) | `setCapacity` |
| 2 | Meal prep and cleanup | Today's and tomorrow's meals: prep/cleanup +15, clear, link or unlink the task that *is* the prep; shows how Daily Load counts it | **new** `setMealEffort` (below) |
| 3 | Pattern review | Offered weekday patterns: keep 30/60 min free, or "not a pattern"; confirmed ones: less, more, stop using; flags "worth a second look" and when her own weekday limit overrides | `confirm/reject/edit/removeWeekdayPattern` |
| 4 | Drop approval and undo | Under capacity pressure, offers the eligible tasks; her tap approves exactly that bound proposal; one-tap Undo; refusals in plain words | `applyDropProposal` → `approveCapacityDropTask`; `undoCapacityDrop` → `undoCapacityDropTask` |
| 5 | Actionable findings | Cross-module findings (essential first), each with its action: ask a named person (she picks), write it down, already listed, or hers to decide | `applyApprovedProposal` |
| 6 | One Move from findings | "If you do one thing": the first actionable finding | same as 5 |
| 7 | Talk It Out architecture | The five stages and where each runs; a live redaction example from her household (as said / as it would be sent); provider not connected, consent not active | none, read-only |

**One Move (decision).** It is **not** a new durable entity. It is a selection over the findings already computed, recorded nowhere and recomputed on each render. The existing One Move in Today is untouched.

**Purity.**
- Transitions stay pure. The outcome message is set only after `store.commit` resolves, via `commitWith`, never inside the transition.
- The lab and its model contain no `fetch`, Supabase, storage, model or Edge Function call, and no `await`. A test scans for these.
- Today's synchronous rendering is unchanged.

### `setMealEffort(state, ctx, mealId, patch, expected?)` (`src/domain/meals.ts`)

**Minutes**
- Each value is omitted (unchanged), null (cleared), or an integer 0–240. The range matches the zod schema and the database constraint.
- Typed minutes set `effortSource: 'user'`; nothing is ever estimated. Clearing both minutes sets the source to null.

**Prep-task link** — the same rule the Migration A guard enforces:
- the task exists and is `open`
- its category is in this household
- its scope is not owner-private (`personal`, `professional`, `coparent-shared`)

**Refusals:** `not-found`, `archived`, `stale` (via the snapshot), `invalid-minutes`, `invalid-prep-task`.

Same entry, same id. A call that changes nothing returns the state unchanged.

### Render and behaviour tests on the real store

`tests/life-intelligence/wp11Lab.test.mjs` (10/10) runs in its own process, flag on.
- Both gates.
- A real household renders nothing.
- All seven headings render, and rendering changes nothing.
- **Drop and undo:** archive, then restore, with the state still valid.
- **Capacity:** "End earlier" becomes 21:30, and the label switches to "your setting".
- **Meals:** +15/+15 gives 15/15 with source `user`, and a personal task is never offered as a link.
- **`setMealEffort` refusals:** over 240, non-integer, personal task, missing task, another household; clearing resets the source.
- **Determinism:** One Move is one of the findings.
- **Redaction:** what would be sent never contains the child's name.
- **Source scan:** no network, storage, model or `await`; the lab mounts after the insights card.

**Test clock.** The test pins `Date.now` to the store's fixture clock. In the app, the lab and the store both read the device clock. Without the pin, the proposal would be issued at the real date and be correctly refused as expired.

**Honest scope.** These tests cover structure, copy, accessibility labels and behaviour through the store. Pixels, native layout and screen readers are WP13 native evidence.

## 3. Gaps

| Id | Gap | Class |
|---|---|---|
| LI-P3-15 | The lab is a developer surface: no design review, copy review or usability test; fixed step sizes (±30, +15) instead of free entry | DEFERRED (owner/design) |
| LI-P3-16 | The lab can link a meal to its prep task, but nothing yet suggests the link | DEFERRED |
| LI-P3-17 | Pattern confirmation offers two fixed amounts (30 / 60 minutes) | DEFERRED (design) |
| LI-P3-18 | Native rendering of the lab | NOT VERIFIED until WP13 |

## 4. Result

| Item | Status |
|---|---|
| WP2 shared-function isolation for existing users | **PASS** (defect found in Phase II and fixed; 14/14 differential) |
| Seven experimental surfaces, demo household only, off by default | **PASS** (source and render level) |
| No new write path; Gemini never executes | **PASS** |
| Today synchronous and AI-independent | **PASS** |
| Native evidence | NOT VERIFIED (WP13) |
