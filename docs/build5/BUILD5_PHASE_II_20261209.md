# Her Keys Build 5 · Phase II

December 9, 2026

## Candidate provenance

GitHub confirmed the inherited tips. PR #69 was at `1a37bb3`, PR #70 at `831a15f`, and PR #71 at `6bc9106`. All three PRs were open drafts. The SDK 58 experiment was at `d3059d8`. Both Build 5 worktrees had clean Git status when the handoff began. Build 4's submission and the integration branch received no changes.

| Candidate | Pushed source commit | Changes |
|---|---|---|
| SDK 57 stable | [`9f3cbac`](https://github.com/herkeys/her-keys/commit/9f3cbacbb8c1fe8e28b5bd688cbad6fcd4bdea1d) | Measured viewport and pane width, constrained-layout regression, Calendar preview announcements on iOS |
| SDK 58 experiment | [`a452ba1`](https://github.com/herkeys/her-keys/commit/a452ba14539c43c41a3aac24b49a2c741e306bbc) | SDK 58 root routing and version-specific guards |

GitHub's integration gate succeeded on the inherited [foundation tip `1a37bb3`](https://github.com/herkeys/her-keys/actions/runs/48351837752) and [stack commit `85bd668`](https://github.com/herkeys/her-keys/actions/runs/48353424263). Claude's full SDK 57 suite (5,767 tests), Expo Doctor (21 checks), Android phone, tablet, and large-text captures, and iOS and Android JavaScript exports are inherited evidence. The original reports, screenshot evidence, and branch history are intact.

## SDK 58 routing

Expo Router 58 takes its initial navigation state from the incoming URL. It offers `unstable_settings.anchor` to deliberately insert a back destination under deep links. The root retains its `/` entry without inserting a static Welcome route under every deep link. Each of the 16 root screens still goes through its existing `Stack.Protected` guard. The locked Router 58.0.35 implementation accepts an internal href as `redirectTo` and replaces a rejected focused route. The existing access table chooses Welcome or onboarding resume, Today, or the account-conflict screen. The migration retains the hydration, session, deletion, and consent boundaries and the existing OAuth system-link handlers.

Coverage checks signed-out and binding states, unfinished and completed onboarding, degraded sessions, quarantined accounts, unsettled sessions, and the guard on every root route. Native navigation certification still requires testing Back and deep links, session restoration, account switching, OAuth callbacks, password recovery, and deletion and restoration against a running binary. A later Router patch should be checked for changes to the `redirectTo` contract.

The three dependency guards were updated for the actual Expo SDK 58 lines. Notifications remains pinned to a patch range on 58.1 and checks the installed lockfile. System UI and foreground location retain their version and architecture checks. [Expo Router SDK 58 migration](https://docs.expo.dev/router/migrate/sdk-57-to-58/)

### SDK 58 verification

- TypeScript passed. The focused routing and dependency suites passed 61/61.
- The isolated single-branch checkout matched the published commit and passed 5,768/5,768 in 1,143 suites. The first run in Claude's linked worktree had two Meals ancestry failures from the local SDK 57 sibling branch and one timing-budget failure under concurrent load. A clean branch and four test workers reproduced the CI branch arrangement and avoided that load. The original test assertions were kept.
- `npm ls --all`, Expo dependency validation, Expo Doctor 20/20, Expo config introspection, and autolinking validation passed. Android and iOS Hermes exports passed separately.
- Apple-platform autolinking resolved OCR, Apple Authentication, Web Browser, notifications, location, secure storage, and the image modules. Google Identity uses the Auth Session/Web Browser OAuth path. RevenueCat Purchases and Purchases UI resolve at 10.16.2. Android and iOS runtime testing are separate from package and plugin resolution.
- Local Android `assembleRelease` passed for x86_64 and generated a debug-signed APK. The first attempt stopped at SDK discovery. The retry set the installed SDK location and completed Gradle assembly. Native iOS compilation still needs an authorized macOS environment.
- On the Android phone emulator, the experiment's ordinary launch and a cold signed-out Today deep link both opened Welcome. Pixel Launcher and System UI application-not-responding dialogs interrupted the remaining route checks, including the nested Life link after a reboot. The captured dialogs belonged to the emulator's system components.
- GitHub showed zero workflow runs on the two new source SHAs. The existing hosted Linux workflow is available for an authorized run. The current record combines inherited hosted CI and new local tests.

## Layout and accessibility

| ID | Finding | Phase II disposition |
|---|---|---|
| B5-DEP-01 | SDK 57 dependency drift | Fixed in the inherited build at `c05a73c`. |
| B5-R01 | Centered dialog can overflow a short expanded window | Fixed in the inherited build at `1a37bb3`. The existing 700 pt dialog-height guard still applies. |
| M58-01 | SDK 58 dropped the root stack's dynamic initial-route prop | Fixed at source and covered by route-access tests on the experiment. Native Back and deep-link behavior remains a certification item. |
| B5-U01 | A 540 pt container inside a large iPad window can be offered a sidebar-sized split | Reproduced with layout events in the render harness. The split stacks in the 540 pt form-sheet case, expands at 900 pt, and preserves draft text and pane mount counts in both transitions. The screen measures its scroll viewport independently so a container that cannot fit both panes uses the readable width cap. Calendar's supplementary week is shown only when both panes fit. |
| B5-U02 | Native adaptive and accessibility behavior | Open. Actual orientation, multitasking, long content, keyboard overlays, modal resizing, accessibility text sizes, VoiceOver, keyboard navigation, and sidebar/tab continuity require the iOS matrix. |
| B5-U03 | Calendar preview changes were silent on iOS | The existing iOS helper now announces previews when opened, updated, or invalidated. The feature retains its visual traversal order and normal focus movement. Verify the announcement and keyboard traversal on iOS with a long day schedule. |
| B5-I01 through B5-I03 | Dialog animation, workspace cap accounting, Android subpixel rounding | Design observations. The measured-width decision now uses the inside of the workspace cap. |

The 452-test SDK 57 run covered adaptive layout, navigation options, Calendar, iOS source guards, and the shared announcement helper. TypeScript also passed. Tests simulate width, orientation, enlarged text, and a form-sheet resize. Native simulator and VoiceOver checks remain pending.

## Native certification and screenshot plan

Windows has the Android SDK and the inherited Build 5 emulator definitions. Local XcodeBuildMCP cannot start an iOS Simulator because `xcrun` is absent. The Expo account can list its existing iOS builds. Those records are store artifacts, and `eas simulator:availability` says hosted sessions are disabled. Current repository workflows target Linux. GitHub denied self-hosted runner and Actions policy inventory with HTTP 403. GitHub offers an Xcode 27.1 ARM runner image, but no eligible runner or no-charge allocation for this private project was verified. [Expo Simulator limitations](https://docs.expo.dev/eas/simulators/limitations/) · [GitHub Xcode 27 runner image](https://github.com/actions/runner-images/blob/main/images/macos/xcode-27-arm64-Readme.md)

A fresh disposable QA user was created through Staging signup, confirmed using its dedicated Resend inbox, then signed in and out through the Staging Auth API. The password is held in a Windows-user-encrypted local credential. API authentication evidence is separate from the Android in-app journey.

The SDK 57 x86_64 debug APK assembled and installed. Metro served the stable candidate against the verified EAS Staging configuration. On the emulator, Welcome, Continue Free, the account chooser, and the email/password form rendered. The existing-account login did not complete before Android system stalls interrupted the run. The API 36 image directory is incomplete and lacks its kernel. A fresh API 37 test emulator was created using the complete image, but ADB reported it offline during the available test window. Household binding, onboarding, tabs, AI interaction, task sync, offline use, account switching, and session continuity still need the authenticated device pass.

On an authorized macOS runner, build the isolated stable candidate with Xcode 26.6 and the experiment with the SDK 58 Xcode image. For EAS, use a separate internal Staging simulator profile extending `development` with `ios.simulator: true` and no auto-increment. A local simulator build can use the same Staging configuration. Record the candidate SHA, device type, runtime, and the result for each row of `BUILD5_RESPONSIVE_TEST_MATRIX.md`. Only exercise Duo folded/unfolded, hinge, and rail behavior when the actual device profile and APIs support it. [Expo's iOS Simulator build guide](https://docs.expo.dev/build-reference/simulators/) · [EAS build images](https://docs.expo.dev/build-reference/infrastructure/)

Apple currently requires a Dynamic Island medium-display iPhone screenshot and a 13-inch iPad screenshot for this iPad-supporting app. Use genuine running-app captures with synthetic Staging or approved demo data.

| Set | Accepted portrait pixels | Accepted landscape pixels |
|---|---|---|
| iPhone Dynamic Island medium display | 1179 × 2556 or 1206 × 2622 | 2556 × 1179 or 2622 × 1206 |
| iPhone Dynamic Island large display | 1260 × 2736, 1290 × 2796, or 1320 × 2868 | 2736 × 1260, 2796 × 1290, or 2868 × 1320 |
| 13-inch iPad | 2064 × 2752 or 2048 × 2732 | 2752 × 2064 or 2732 × 2048 |
| Duo outer and inner | 1398 × 2034 and 2007 × 2853 | 2034 × 1398 and 2853 × 2007 |

Apple lists April 2027 as the start of the Duo screenshot requirement for apps using the iOS 27.1 SDK or later. No new iOS captures or store uploads were made. The inherited Android screenshots and Android-rendered layout proxies are documented in their original evidence index. [Apple screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications)

## Expanded iPad feasibility

| Surface | Smallest viable change | Acceptance considerations |
|---|---|---|
| Household modules | Pilot list/detail in one module with existing screen components and record IDs. | Preserve deep links, compact Back, selection through resize, and drafts on account change. |
| Life Admin documents | Add a document list and detail pane using the same single-record actions. | Keep OCR and file previews within the selected household. Preserve unsaved edits and make the keyboard usable in a short window. |
| Calendar | Build on the existing supporting pane and keep actionable preview state beside Day view. | Verify reading order, announcements, focus continuity, and selection at large text sizes before moving controls. |
| Systems | Pair the current hub with a selected system on wide windows. | Retain stable route links and keep nested editor navigation predictable when the sidebar collapses. |
| Talk It Out | Prototype a panel limited to context the user explicitly accepted. | Define the privacy and consent boundary first. Reuse the existing transcript and composer; preserve input through mode changes. |

Keep these efforts on isolated branches. The shared workspace, tab/sidebar navigation, and measured pane primitives can support the work without replacing existing compact screens.

## RevenueCat configuration and integration

The Her Keys connector opened project `proj93809efe`. The iOS and Android app identifiers match the repository. The current `default` offering contains monthly and annual packages for both native stores, plus Test Store products. The application uses the `her_keys_plus` entitlement. Its product attachments include both Apple SKUs, both Play base plans, and the three Test Store products. The separate `homeos_pro` entitlement is attached only to Test Store products.

| Check | Result | Evidence |
|---|---|---|
| Google Play service account | **PASS** | RevenueCat reported valid subscription-purchase, in-app product catalog, and monetization API permissions. This clears the permission uncertainty in the prior handoff. The monthly and annual US base plans are active and both have an active one-month acquisition trial. |
| Apple In-App Purchase key | **PASS** | RevenueCat validated the key format and the permissions test. [RevenueCat In-App Purchase key](https://www.revenuecat.com/docs/service-credentials/itunesconnect-app-specific-shared-secret/in-app-purchase-key-configuration) |
| Apple monthly and annual catalog state | **BLOCKED** | Both RevenueCat store-state reads returned HTTP 422 for missing App Store Connect API credentials. This key is used for product and price reads. Apple price and introductory-offer eligibility remain unverified. [RevenueCat App Store Connect API key](https://www.revenuecat.com/docs/service-credentials/itunesconnect-app-specific-shared-secret/app-store-connect-api-key-configuration) |
| RC-PAYWALL · Published paywall | **FAIL** | Revision 12 still binds both legal actions to `example.com`, displays the unsupported video-content claim, and offers unverified web-checkout savings. Draft revision 14 binds the Her Keys legal PDFs, removes both claims from the rendered components, and uses store-bound offer pricing. Both draft PDF URLs returned HTTP 200 with PDF media types. Native interactive review and explicitly authorized publication remain pending. |
| Live server flags | **PASS** | Read-only queries confirm Premium is enabled and webhook processing is on in Staging and Production. Native checkout, Test Store checkout, and test fixtures are disabled in both. |
| Native public SDK key configuration | **PASS** | EAS development targets Staging and both keys match the exact RevenueCat Test Store key. EAS preview targets Staging and its iOS and Android keys match the exact App Store and Play Store app keys. The Android preview placeholder reported in October is resolved. |
| Webhook deployments | **PASS** | The RevenueCat destinations are active and scoped to Sandbox for Staging and Production for Production. Deployed webhook, gate, reconcile, and operations function files match between environments. The webhook bundle matches the candidate source. The recent ledger has two ignored Staging test receipts and zero Production receipts in the checked 30-day window. Signature delivery for a subscription lifecycle remains unverified. |
| Source regression | **PASS** | 416/416 SDK 57 tests passed for key selection, checkout gates, purchase and restore behavior, account identity, webhook intake, server projection, and related Premium contracts. |
| Native purchase and restore | **BLOCKED** | Store sandbox testers and native binaries are needed for entitlement fulfillment, restore across devices, purchase/account switching, signed lifecycle delivery, and trial renewal, expiry and revocation. |

The audit used read-only RevenueCat, store-credential validation, and Supabase reads. No checkout flags, keys, paywalls, products, entitlements, webhook settings, or deployments were changed.

## Phase II verdicts

| Check | Status | Evidence |
|---|---|---|
| BUILD5_SDK57_STABILITY | PASS | Inherited SDK 57 release gates plus new typecheck, 452 relevant tests, release identity, and a local Android debug assembly. |
| SDK58_AUTH_ROUTING | PASS | M58-01 source repair, route-access regression, and full suite. Ordinary launch and the signed-out Today deep link passed on Android. Remaining branches of the native routing matrix require device certification. |
| SDK58_DEPENDENCY_COMPATIBILITY | PASS | npm tree, Expo check, Doctor 20/20, Apple autolinking and native-config introspection, both mobile exports, and x86_64 Android build. Apple native runtime remains pending. |
| SDK58_NATIVE_COMPILATION | BLOCKED | Android x86_64 APK assembled locally. iOS needs an authorized macOS environment. |
| SDK58_FULL_REGRESSION | PASS | 5,768/5,768 in a single-branch checkout matching the published experiment. |
| BUILD5_CONTAINER_LAYOUT | PASS | Constrained form-sheet renderer case covering stacking, expansion, and draft preservation. Native constrained-window matrix is pending. |
| BUILD5_ACCESSIBILITY | NOT VERIFIED | iOS announcement and source coverage passed. VoiceOver, Dynamic Type, and keyboard focus require a native run. |
| BUILD5_IPAD_NATIVE | BLOCKED | Local Xcode unavailable. Hosted simulator access disabled, and no no-charge macOS runner was verified. |
| BUILD5_IPHONE_DUO | BLOCKED | Xcode 27.1 Device Hub and Duo runtime unavailable. |
| BUILD5_ANDROID_AUTHENTICATED_E2E | BLOCKED | Staging Auth API signup, confirmation, sign-in, and sign-out passed. Android app reached the email/password form. Emulator instability interrupted authenticated native testing. |
| BUILD5_SCREENSHOT_READINESS | BLOCKED | Accepted dimensions verified. Genuine iPhone and iPad app captures need the iOS environment. |
| BUILD5_SOURCE_READY | PASS | Stable candidate kept on SDK 57 with passing local source gates. SDK 58 has its own experimental revision and evidence. |
| BUILD5_RELEASE_READY | BLOCKED | Native iOS matrix, Android authenticated journey, and genuine store captures remain required. |
