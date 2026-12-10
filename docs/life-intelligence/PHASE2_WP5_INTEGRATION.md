# Life Intelligence Phase II · WP5 Application integration

December 10, 2026 · `feature/life-intelligence-phase2` · decision basis: OD-LI-05 (approved for isolated Phase II development; public activation not authorized)

## Implementation summary

| Piece | File | What it does |
|---|---|---|
| Flag | `src/config/lifeIntelligence.ts` | On only when `EXPO_PUBLIC_HERKEYS_LIFE_INTELLIGENCE=1` **and** the app holds the fictional demo household. An `empty` (real-person) build can never turn it on, whatever the variable says |
| Shared layer | `src/features/life-intelligence/model/lifeInsightsView.ts` | One deterministic, on-device presentation of the cross-module findings for the week. Calls no model, sends nothing, changes nothing |
| Card | `src/features/life-intelligence/LifeInsightsCard.tsx` | `TodayLifeInsights`, `TalkItOutLifeInsights` and the pure `LifeInsightsCard`. Each returns `null` before any hook when the flag is off |
| Today | `TodayBriefing.tsx` (+1 element) | After Today's own composed sections, in the primary column. Never replaces a section |
| One Move | (no change to One Move) | The item One Move names is excluded from the insights, so it's never said twice. One Move's selection, storage and completion are untouched |
| Talk It Out | `TalkItOutView.tsx` (+1 element) | A deterministic "Looking across your week" panel above the conversation. The Talk It Out engine, provider contract and messages are untouched (static test) |

**Today never waits on AI.** The layer is synchronous and deterministic; no provider is reachable from it (static test).

### De-duplication rules

1. Today already speaks for **today's** load through the Daily Load decision. An overlap, a tight change-over or capacity pressure that is only about today is left to it. Talk It Out still explains it.
2. Whatever **One Move** names is not repeated.
3. A deadline inside a **bunched cluster** is said once, as the cluster. This closes LI-P2-07 for presentation.
4. At most **three**, essential first; the rest are counted ("and 2 more"), never silently dropped.

## Automated test results

| Suite | Result |
|---|---|
| `wp5Surfaces.test.mjs` (flag off: gate, null render without a store, placement, read-only, de-duplication, ordering, determinism, accessibility) | 12 / 12 |
| `wp5Enabled.test.mjs` (flag on, separate process, real store: Today, Talk It Out, calm household, phone/iPad/200% text) | 5 / 5 |
| Existing Today, Talk It Out and Build 5 adaptive suites (`v2up.integration.today`, `v2up.today`, `build5/*`, `today/*`, `talkItOut*`) | **724 / 724**, unchanged |
| `npx tsc --noEmit -p .` | Clean |

## Behaviour with the experiment disabled (the default)

- `LIFE_INTELLIGENCE_ON === false` in every test and default build. Both surfaces render `null` **without touching the store**: a test renders them with no store provider at all and nothing throws.
- The real Today screen (rendered in `v2up.integration.today`) and Talk It Out UI suites pass unchanged.
- The Build 5 composition-order guard (header → load → weather → sections → tomorrow → momentum → Talk It Out) passes. The card sits inside the sections block, before the secondary column.

## Adaptive layout and accessibility

| Check | Result |
|---|---|
| Phone (390×844), iPad two-pane (1194×834), 200% text | Same content, same order, same labels (render test) |
| Header semantics | The heading is an `accessibilityRole="header"` element |
| Screen reader | Each insight is **one** accessible element whose label reads its title, reason and value in order |
| No action controls | The card has no buttons; it explains and changes nothing |
| Design system | Existing `Card`, `AppText` variants, theme colours and spacing tokens only; no new colours or sizes |
| Pixels, native layout, VoiceOver/TalkBack on a device | **NOT VERIFIED**. No device or simulator run in this package (Windows host; no iOS tooling) |

## Security and privacy findings

- No new data leaves the device: the layer is local and deterministic.
- A real household can't reach the experiment (flag gate plus the WP3 server gate).
- Labels are rendered from her own records on her own device only, the same as the Phase I `renderForDevice`.

## Gap register (WP5 rows)

| ID | Gap | Status |
|---|---|---|
| LI-P2-07 | Cluster and single-deadline duplicates | **Closed** in presentation |
| LI-P2-09 | No device or simulator evidence for the card (pixels, screen readers) | NOT VERIFIED: needs a device pass |
| LI-P2-10 | The card explains but offers no action; acting still goes through the existing editors and approvals | By design in WP5; approval-gated actions are WP6 |
| LI-P2-01 | No capacity-profile UI | Open (unchanged): a settings surface is a separate product decision |

## Architecture decisions

- **AD-P2-04:** one shared presentation model for every surface, so Today and Talk It Out can't disagree.
- **AD-P2-05:** the flag is a build-time constant gated on data mode, so there's no runtime toggle a real household could reach.

## Required management decisions

- Whether any non-demo cohort (an internal staff build with real data) may ever see the card. Today's gate says no; changing it needs a decision under OD-LI-05.
