# Build 5 development continuation — 2026-12-09

**Scope:** the Build 5 stack (PR #69 → #70 → #71) on Expo SDK 57, plus an isolated Expo SDK 58 experiment.
**Context:** Apple is reviewing Build 4. Nothing here touches it.
**Host:** Windows 11. There is no macOS, Xcode, iOS Simulator, iPad or iPhone Duo on this host. Every iOS-native row is therefore **BLOCKED**, not passed.

## 1. Provenance

| Item | Value |
|---|---|
| Integration baseline (unchanged, not merged into) | `integration/v2-autonomous-upgrade-20261112` @ `5ed5b30` |
| Build 4 (frozen) | EAS `19da0220`, source `ef229eb`. Not built, not modified, not resubmitted. `app.json` and `eas.json` are byte-identical to `5ed5b30` at every Build 5 tip. |
| PR #69 `build5/01-responsive-foundation` | `967724d` → **`1a37bb3`** (`c05a73c` dependency repair, `1a37bb3` B5-R01 repair) |
| PR #70 `build5/02-adaptive-navigation-ipad` | `b9b9cee` → **`831a15f`** (merges PR #69's two commits) |
| PR #71 `feature/build5-ipad-iphone-duo-adaptive` | `92f4d4f` → **`85bd668`** (merges PR #70), then this documentation commit |
| SDK 58 experiment | `experiment/build5-sdk58` off `8d03d81`, worktree `C:\Users\jsmit\Her-Keys-B5-SDK58`. No PR. Not merged anywhere (§6). |

The stack was reconciled by **merging** each lower branch into the next, not by rebasing, so no published SHA was rewritten and no force-push happened.

## 2. Dependency repair (PR #69)

PR #69's CI (run `45232132363`, 2026-11-23) failed only at `npx expo install --check`, on seven in-SDK patch drifts. By today Expo also expected `expo` 57.0.34, so **eight** packages move. All are patch releases inside SDK 57:

| Package | Before | After |
|---|---|---|
| expo | ~57.0.33 | ~57.0.34 |
| expo-constants | ~57.0.24 | ~57.0.25 |
| expo-image-manipulator | ~57.0.22 | ~57.0.23 |
| expo-image-picker | ~57.0.21 | ~57.0.22 |
| expo-location | ~57.0.23 | ~57.0.24 |
| expo-notifications | ~57.0.25 | ~57.0.26 |
| expo-router | ~57.0.31 | ~57.0.32 |
| expo-splash-screen | ~57.0.11 | ~57.0.12 |

- The lockfile was regenerated with npm **10.9.4**, CI's npm (local npm 11 drops a nested worklets entry). `npm@10 ci --dry-run` passes.
- `expo-modules-core` stays a single copy (57.0.26).
- No major SDK change, and no `app.json` / `eas.json` / plugin change.

## 3. Gates (commands and actual results)

| Gate | Where | Result |
|---|---|---|
| `npx expo install --check` | PR #69 head | PASS ("Dependencies are up to date") |
| `npx expo-doctor` | PR #69 head | **PASS 21/21.** This was 1 failure on 2026-11-23. |
| `npm run typecheck` | PR #69 head and stack tip | PASS (0 errors) |
| `npm run verify:release-identity` | PR #69 head | PASS (`RELEASE_IDENTITY=PASS`, versionCode 2, iOS build 2) |
| `expo config --type public` / `introspect` | PR #69 head | PASS |
| CI focused set (onboarding, Premium, migration chain, Meals boundary, Daily Load, consent, welcome/auth) | PR #69 head, local | 127/129. The 2 failures are finding G: the scan sees this machine's local `feature/build5-*` branch as a sibling. They are local-only and pass in CI. |
| Full suite `npm test` | stack tip `8d03d81` | **5767 / 5767**, 1143 suites |
| Build 5 + iPad suites | `1a37bb3` (with B5-R01) | 66 / 66 (+4 B5-R01 tests). The old behaviour fails the new tests (mutant check). |
| iOS export | stack tip | PASS (`index-891e5fea….hbc`) |
| Android export | stack tip | PASS (`index-6f0c4741….hbc`) |
| **CI, PR #69 exact head** | `c05a73c` | **PASS**, run `48344861826` |
| **CI, PR #69 exact head** | `1a37bb3` | **PASS**, run `48351837752` |
| **CI, stack tip (workflow_dispatch)** | `85bd668` | **PASS**, run `48353424263` |

## 4. Independent code review of the stack

The review read every changed file in the stack (24 files and the tests), plus the vendored React Navigation bottom-tabs inside `expo-router` 57.0.32.

**Verified safe:**
- **Navigation state survives a resize.**
  - `BottomTabView` keeps the screens container keyed `"screens"`. The tab bar element is keyed `"tabbar"` and moves between the leading slot and the trailing slot.
  - Switching between bottom bar and sidebar therefore reorders keyed siblings and does not remount any tab's stack.
  - `tabBarPosition` is read from the focused route's options. Every route gets the same value.
- **`AdaptiveSplit` never remounts its panes.**
  - The element types are identical in every layout. The panes are keyed children of one container, and the stacked order only reorders those keys.
  - Draft state survives: the Life quick-add sits in the lead, and Calendar keeps its preview, view and date above the split.
- **Hooks are unconditional** at every call site (`ConsentGate`, `Screen`, `Sheet`, `ai.tsx`, `talk-it-out.tsx`).
- **Compact order is the order before Build 5** on Today, Life, Systems and Calendar (`stackedOrder="secondaryFirst"` on Calendar). Android confirms this byte-for-byte in its accessibility order (§5).
- **No test was weakened.** `tests/ios/ipadSupport.test.mjs` moved from the `isPad` predicate to the window class, with more cases, not fewer.

**Confirmed defect, repaired:** B5-R01 (§7).

**Unverified risks and improvements:** §7.

## 5. Native evidence

### 5.1 Android (PASS)

- **Build.** Local release APK from the stack tip (`8d03d81`): `expo prebuild -p android` (gitignored output) and `gradlew assembleRelease -PreactNativeArchitectures=x86_64`, 24 m 41 s, debug-signed. It was never uploaded.
- **Devices.** Two fresh AVDs made for this run, both API 37 with the software GPU:
  - `HerKeys_B5_Phone`: 1080 × 2400 @ 420 dpi
  - `HerKeys_B5_Tablet`: 2560 × 1600 @ 320 dpi, which is 1280 × 800 dp
- **Real app (empty mode, no Staging env).** It cold-starts to Welcome, then the Premium explainer, then account choice. Captures: `phone-01..03`.
  - The tab screens need a bound account, and this host has no Staging auth configured. Signing in was not attempted.
- **Real screens, real demo household.** These use the repository's own core evidence harness (`scripts-dev/ui02-evidence/core`), compiled into the release APK twice from the same native build:
  - **base:** `app/` and `src/` from `5ed5b30`
  - **b5:** the stack tip
- **Bundle provenance.** The Build 5-only string `adaptive-split-panes-row` appears 1× in the b5 bundle and 0× in the base bundle. The bundle SHA-1s differ (`af3a7a97…` vs `b3fa14ad…`).

Accessibility-tree comparison (uiautomator) covers every node that carries text or a content description: its label, role, clickability, bounds, and traversal order.

| Device / setting | Today | Life | Calendar | Systems |
|---|---|---|---|---|
| Phone, 1.0× text | identical; max shift **1 px** (0.38 dp) | identical; max shift **1 px** | identical, 0 px | identical, 0 px |
| Tablet 1280×800 dp, 1.0× | identical, 0 px | identical, 0 px | identical, 0 px | identical, 0 px |
| Tablet, font scale 1.3 | identical, 0 px | — | identical, 0 px | — |

- Traversal order is identical on all four phone screens.
- The 1 px phone shift comes from Yoga rounding at 2.625 px/dp inside the new layout-only wrapper views. It is sub-dp and not visible.
- The Android tablet stays compact: bottom tab bar, one column. This matches the PC-B5-01 / EX-B5-01 policy.

### 5.2 iOS-layout proxy (informational, NOT iOS evidence)

`tablet-proxy-ios-expanded-*` comes from a throwaway build of the harness with `ADAPTIVE_PLATFORMS` temporarily set to `['ios','android']`. That change was reverted and never committed.
- **What it shows:** Yoga rendering the expanded two-pane compositions with real pixels.
  - Today: the briefing, with Talk It Out beside it.
  - Calendar: the schedule, with the week beside it.
  - Life: Where things stand, with Just for you beside it.
  - Systems: the hub, with the Premium card beside it.
- **What it does not show:** the sidebar. The harness's `expo-router` stub draws sidebar options as a bottom bar, which explains the clipped labels at the bottom left. The real app uses the vendored `BottomTabView` with `tabBarPosition:'left'`.
- **Width caveat:** the panes are wider here than on an iPad, because no 240 pt sidebar takes room.

### 5.3 iOS / iPadOS / iPhone Duo (BLOCKED)

Nothing iOS-native was run. The following were not exercised:
- Simulator orientation, Split View, Slide Over, Stage Manager
- Dynamic Type, VoiceOver, external keyboard
- form persistence across rotation
- modal presentation

They need macOS with Xcode 26.6 for SDK 57 (Xcode 27.1 Device Hub for the Duo). The exact matrix is in `BUILD5_RESPONSIVE_TEST_MATRIX.md`.

## 6. Expo SDK 58 experiment

Branch `experiment/build5-sdk58`, isolated worktree, not merged. Sources: the SDK 58 release post (2026-10-15) and the v58 docs (versions table, native tabs, expo-hinge). The "Supporting iPhone Duo" guide URL now returns 404, so its content comes second-hand through the release post.

| Check | Result |
|---|---|
| Resolved versions | expo 58.1.2, react-native 0.88.2, react 19.3.0, expo-router 58.0.35, reanimated 4.7.1, worklets 0.13.0, safe-area-context 5.11.1, screens 4.31.0. Every `expo-*` package is on its 58 line. |
| Upgrade path | `npm install expo@^58` + `expo install --fix` **fails in place** with ERESOLVE: the old lockfile keeps `@expo/ui@57` nested under `expo-router@57`, while `expo-router@58` peer-requires `@expo/ui@^58.1.1`. Fix: regenerate the lockfile from `package.json`. Then `react-test-renderer@^19.2.3` floats to 19.3.1, which needs React ≥ 19.3.1 against SDK 58's 19.3.0. Fix: pin `react-test-renderer` 19.3.0 and `@types/react` ~19.3.0. |
| `expo install --check` / `npm ls` | up to date, no invalid peers |
| Expo Doctor | **20/20** |
| Typecheck | 12 errors → 1 after two mechanical fixes: <br>• RN 0.88 host components are function components, so refs use `ComponentRef<typeof View>` (`TalkItOutView`). <br>• `ColorValue` now admits `null` (`TabIcon`). <br>**Remaining blocker, M58-01:** expo-router 58's `Stack` no longer accepts `initialRouteName`. `app/_layout.tsx` sets it dynamically on the guarded root stack (`allow('index') ? 'index' : undefined`). This is the auth/onboarding gate, so it needs the SDK 57→58 router migration guide and the welcome/auth/route-access tests. It is not a mechanical fix. |
| iOS / Android export | **PASS / PASS** (Metro + Hermes on RN 0.88) |
| Focused suites (Build 5, iPad, welcome/auth, consent) | **119 / 119** |
| Full suite | see §6.1 |
| OCR (`expo-ocr-kit` 0.1.4) | Peer deps `expo:*`. Its Swift/Kotlin modules use `AsyncFunction` and `Coroutine`, which still exist in expo-modules-core 58.2.1. That is source-level only. **No native compile was run: NOT VERIFIED.** |
| RevenueCat 10.16.2 | Peer `react-native >= 0.73` is satisfied. Not exercised; owner direction keeps it out of scope and never a blocker. |
| Supabase 2.120.0, Apple / Google auth (58.0.3 / 58.0.20) | Peers satisfied. JS suites pass. Not exercised natively. |
| Native tabs / iPad sidebar | `expo-router/native-tabs` is stable in SDK 58. `preferredPlacement="sidebar"` needs Xcode 27 and iOS 27. Limits: tab bar height cannot be measured (`Screen` assumes 68 pt today), every tab renders eagerly, and Android allows at most 5 tabs (Her Keys has exactly 5). Not a drop-in for the JS `Tabs`. |
| Duo hinge | `expo-hinge` ~58.0.2: `getHinge` / `useHinge` / `addHingeListener` return `{ angle, status }` or `null` (non-foldable, iOS < 27.1, or not built with Xcode 27.1). Android 11+ foldables report `unknown` when the window does not span the fold. Not installed in the experiment. |
| iOS 27 behaviour | SDK 58 adopts the scene life cycle. On iOS 27, `requireFullScreen` no longer opts out of resizing, and orientation locks are a preference. Her Keys' `orientation: "portrait"` can therefore no longer keep an iPhone out of landscape, which makes OD-B5-01 (iPhone landscape) reachable. |

**Verdict:** SDK 58 is **feasible, not certified**.
- Blocking items before any adoption: M58-01 (root stack `initialRouteName`), a native development build on both platforms (OCR native compile, auth), and the native-tabs design decision.
- Milestone A stays on SDK 57.

### 6.1 SDK 58 full suite

`npm test` on the experiment: **5762 / 5767** (1143 suites). No behavioural test failed. The 5 failures:
- **3 governance pins that a real migration must update deliberately:**
  - `expo-system-ui` "installed at the SDK 57 version"
  - the `expo-notifications` native module "locked at `~57.0.x`"
  - `expo-location` "stays on the SDK 57 line"
- **2 Meals boundary findings G (BV, BM).** They are local-only: the experiment branch shares history with the local `feature/build5-*` branch. CI never sees that branch.

## 7. Defect register (prioritized)

| ID | Class | Priority | Finding | Status |
|---|---|---|---|---|
| B5-DEP-01 | Confirmed defect | P1 (CI red) | Eight SDK 57 patch drifts failed `expo install --check` on PR #69 | **Fixed** `c05a73c`; CI green |
| B5-R01 | Confirmed defect | P2 | **Dialog sheet overflow on wide but short windows.** <br>• Expanded windows always showed `Sheet` as a vertically centered dialog. A card taller than its window (a 600 pt form body + 40 card + 48 margin) overflows both edges. On the iPhone Duo inner landscape (951×669) or a short Stage Manager window, the title and the Save/Cancel row leave the screen, and the bottom of the scroll area can never be brought back. <br>• **Fix:** the dialog now needs ≥ 700 pt of usable height. Otherwise it is the bottom sheet that every compact phone already gets. <br>• A guard test keeps every fixed sheet body ≤ 600 pt. Android is unaffected. | **Fixed** `1a37bb3`; CI green |
| M58-01 | Confirmed (SDK 58 only) | P1 for SDK 58 | expo-router 58 `Stack` drops `initialRouteName`. The guarded root stack depends on it. | Open, on the experiment branch only |
| B5-U01 | Unverified risk | P2 | `useWindowDimensions` reports the **window**, not the container. A `Screen workspace` or `AdaptiveSplit` inside an iPad form-sheet modal would size its panes for the full window. No such use exists today (only the tab screens opt in), but nothing prevents it. | Document; consider a container-measured variant before any modal adopts `workspace` |
| B5-U02 | Unverified risk | P2 | Every iOS-native behaviour (§5.3): sidebar VoiceOver order, external-keyboard focus through the sidebar, Large Content Viewer, keyboard over a centered dialog form on iPad, rotation with a focused `TextInput` | BLOCKED on macOS |
| B5-U03 | Unverified risk | P3 | In two-pane Calendar, a newly opened preview appears at the top of the secondary pane, after the whole day schedule in VoiceOver order, and is not announced. The compact layout also does not announce it, so this is pre-existing, but two panes move it further from the control that opened it. | Improvement: announce the preview or move focus to it (both layouts) |
| B5-I01 | Improvement | P3 | `Sheet` keeps `animationType="slide"` in dialog mode, so a centered card slides up from the bottom edge. `fade` would match the dialog idiom. | Optional |
| B5-I02 | Improvement | P4 | `contentWidth` assumes the 1120 cap applies inside the 20 pt margins, but `maxWidth` on the scroll content includes its padding. This makes the two-pane math 40 pt optimistic on windows wider than 1160 pt. Every listed iPad keeps a primary pane ≥ 553 pt, so no layout changes. | Optional |
| B5-I03 | Improvement | P4 | 1 px Yoga rounding shift on two Android phone screens, caused by layout-only wrappers. Sub-dp and invisible. | No action |

## 8. Workstream verdicts

```
BUILD5_DEPENDENCIES:        PASS
BUILD5_RESPONSIVE_LAYOUT:   PASS (source, unit, CI, Android-rendered proxy); iOS-native NOT VERIFIED
BUILD5_IPAD_NATIVE:         BLOCKED (no macOS / Xcode / iPad on this host)
BUILD5_IPHONE_DUO:          BLOCKED (needs Xcode 27.1 Device Hub; Duo-native APIs need SDK 58 = experiment only)
BUILD5_ACCESSIBILITY:       NOT VERIFIED (Android tree/order/label parity PASS; VoiceOver, Dynamic Type, keyboard on iOS not run)
BUILD5_ANDROID_REGRESSION:  PASS (phone + tablet + 1.3x text, real screens, identical labels/order/clickability)
BUILD5_FULL_TEST_SUITE:     PASS (5767/5767 local at the tip; CI green at 1a37bb3 and 85bd668)
BUILD5_SOURCE_READY:        PASS
BUILD5_RELEASE_READY:       FAIL — pending iOS-native certification (B5-U02) and owner review; no store build made
```

## 9. Evidence index

- `docs/build5/evidence/android-20261209/`:
  - `phone-01..03`: the real app's welcome tree
  - `{phone,tablet}-{base,b5}-tab-*`: before and after captures
  - `tablet-fs130-*`: 1.3× text
  - `tablet-proxy-ios-expanded-*`: §5.2, proxy only
- CI runs: `48344861826`, `48351837752`, `48353424263` (herkeys/her-keys).
- Recipes: §5.1 and `scripts-dev/ui02-evidence/README.md`. For a stale launch, a capture taken right after `install -r` can show the previous screen ("intent delivered to the top-most instance"). Retake it after a force-stop.
