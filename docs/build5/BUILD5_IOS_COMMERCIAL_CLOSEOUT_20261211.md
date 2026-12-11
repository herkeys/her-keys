# Build 5 commercial closeout and iOS acceptance

December 11, 2026 · HK-IOS-B5-COMMERCIAL-CLOSEOUT

## A. Executive verdict

**HOLD — PRODUCTION COMMERCIAL CONFIGURATION REQUIRED.** Gates A and C **PASS** at source level. Gate B **BLOCKED**. Gates E and F **NOT TESTED**. The targeted review identified no remaining confirmed P0/P1 source defect. Two confirmed hosted blockers prevent a commercial launch: Production checkout is off and the live paywall contains incorrect disclosures. Management owns both changes. StoreKit, the signed IPA and reviewer access remain open.

| Provenance | Value |
|---|---|
| Certified baseline and verified remote integration tip at start | `41e9b8164cb4f2213f92c6a0d559ac6f8dfaa1b5` (PR #75) |
| Exact tested application source | `a7c29529dac39d087e638e0fec0d5492a7f3d8c4` |
| Closeout branch | `repair/build5-ios-commercial-closeout` |
| Corrected source and fixture candidate | `e84df8ff5655c286b911cf118af1ea9478baff8a` |
| Final review head | The documentation-only child of the corrected candidate, on [draft PR #76](https://github.com/herkeys/her-keys/pull/76). |

## B. Commercial correction register

| Original finding and cause | Correction | Verification |
|---|---|---|
| Welcome Premium offer retained copy from the earlier free-release decision | `src/features/welcome/copy.ts` uses the approved benefits, Explore Premium, Continue Free and the account-first eligibility disclosure. No pricing or purchase control is introduced. | **PASS**. Render and journey tests retain both decisions, verify the approved disclosure, disallow price or trial promises and disallow direct purchase SDK wiring in Welcome. |
| Premium Home described the tools as still being prepared when availability was unconfirmed | `src/monetization/premiumHomeCopy.ts` gives a neutral availability prompt. | **PASS**. Both conditions still have distinct coverage, and the unavailable condition still omits claims that all three tools are available. |

## C. Production commercial readiness

| Check | Result | Evidence or management action |
|---|---|---|
| Daily Load | **PASS** for release flags and fixture coverage | `daily_load_premium` is available. Fixtures cover scheduling pressure, proposal approval, undo/recovery, household and tier boundaries. |
| Smart Inbox | **PASS** for release flags and fixture coverage | `smart_inbox_extract` is available and requires AI consent. Client, UI and server fixtures cover note extraction, review, quotas, provider failure and isolation. Live provider inference **NOT TESTED**. |
| Momentum | **PASS** for release flags and fixture coverage | `momentum_report` is available. Fixtures cover recorded inputs, empty data, access and isolation. |
| Native purchase readiness | **BLOCKED** | Read-only SQL on `npykvnxnehlsdlbumzwk` confirmed all three are enabled, released, general, owner-approved and off kill switch. `premium_enabled=true` and `webhook_processing=true`, but `public.premium_runtime_config.checkout_enabled=false`. After the live paywall and store products are accepted, management must enable this switch on the Production singleton and verify readiness for an approved active account. Leave Test Store off in Production. |
| Live RevenueCat offering and paywall | **FAIL** | Read-only RevenueCat API confirmed `default` is current and has paywall `pw9aa8edf9bdb34338`, published revision 12 and draft revision 15. The live English configuration references placeholder Privacy and Terms destinations (example.com) and a video-content claim. Draft 15 points to the in-app legal PDFs and the old video string is unreferenced in its active component tree. Management must review and publish the approved configuration and confirm the SDK resolves it before opening checkout. |
| Native catalog and disclosures | **NOT TESTED** on StoreKit | Management verified Apple `monthly` and `yearly`, US $9.99/month and $79.99/year and one calendar month free for eligible subscribers in the shared group. Verify both products resolve, with localized prices, annual total, first charge and renewal terms, and that ineligible or unsupported storefronts receive no offer promise. Earlier Apple metadata gaps remain management-owned and final product status/attachment is unverified here. |
| Account binding and free access | **PASS** in source and mocks | Welcome records intent. The bound household, saved consent and onboarding sequencing precede presentation. Active account state, identity changes, deletion holds and a fresh server readiness check are enforced. Free remains reachable after dismissal, errors and unavailable products. |
| Entitlement reconciliation and Premium access | **PASS** in source and mocks | Native priced offering and `her_keys_plus` are connected to account-scoped RevenueCat operations. Presentation is bounded by account identity and missing products return an unavailable state. Purchase/restore prompts verification before Premium access. Server projection, expiry, refund/revocation, grace, billing issues, switch/sign-out and deletion boundaries have targeted fixture coverage. Deployed `premium-gate`, `premium-reconcile` and `smart-inbox-extract` are active. Live webhook delivery and provider credentials are **NOT TESTED**. |
| AI consent | **PASS** in source and mocks | Affirmative access and refusal/withdrawal are covered. No paid inference or customer data was used. |
| App legal destinations | **PASS** for reachability. Management review of consistency remains open. | The Welcome and consent surfaces use the Production Storage Privacy and Terms PDFs, which responded HTTP 200 and matched the supplied PDFs by SHA-256. Website Privacy, Terms, deletion, recovery and support returned HTTP 200. The PDFs cover native billing, store cancellation/refunds, consent, AI processing, deletion and retention. They still use “Her Keys+” and carry a publication-draft footer. Confirm the PDFs remain the approved in-app versions and align that labeling. The Terms require the first paid billing date in the applicable purchase interface. Verify it on StoreKit. Live paywall legal links fail separately as noted above. |

## D. Targeted regression results

Windows, Node 24.14.0, freshly installed locked dependencies using `npm ci --offline --no-audit --no-fund`. Test selection included 75 existing files covering Welcome, Premium sequences and feature logic, account deletion, consent, entitlement, iOS and release identity. The paid-provider evaluation and standalone database suites were excluded. Local fixture databases were used by selected tests.

| Command or check | Result |
|---|---|
| `npm run typecheck` | **PASS** |
| `npm run verify:release-identity` | **PASS**, resolved identity. Strict promotion provenance remains a pre-build requirement on the approved integration branch. |
| `node --import ./tests/support/register-ts.mjs --import ./tests/support/register-jsx.mjs --test --test-concurrency=4 $focused` | **PASS**, 1,089/1,089 in 137 suites. Select matching top-level Welcome, Premium, consent, release identity and deletion-gate tests plus the `premium`, `premiumDomain`, `premiumHome`, `premiumFinalConfig`, `ios` and `accountDeletion` test folders. Exclusions: `smartInboxEval`, `subscriptionPeriodDatabase`, `consentDatabaseGovernance` and `accountDeletion/database`. |
| `node node_modules/expo/bin/cli export --platform ios --max-workers 3 --output-dir .commercial-ios-export` | **PASS**, local Hermes JavaScript export with Production selectors and URL, offline, dotenv disabled and no injected hosted SDK keys. HBC SHA-256 `52cbe905f225a85bf4183456dadbbda9ec89e9549c7d6210a0d33d8eded9e2bd`. Production key selection and compiled initializer rely on the prior credentialed baseline export until the IPA check. |
| `git diff --check` | **PASS** |

In `welcomeAuthShell.test.mjs`, the old release prohibition is replaced by account-first and conditional-offer assertions plus exact action labels and AI-consent text. The existing no-price/no-purchase assertions remain and now also reject month/day trial promises. In `v2up.premiumHomeFreeCopy.test.mjs`, the old launch wording expectation is replaced by the neutral availability statement and its absence when released.

Inherited only at PR #75: 5,776 application tests, 1,728 scratch-database checks, Expo Doctor 21/21, exact-commit CI and Production RLS 68/68. The December 10 Build 4 audit and Build 5 prebuild certification carry the previous Meals, affirmative consent, router decoder, iOS privacy, iPad and Production configuration dispositions. The targeted iOS suite retested pertinent source guards. The correction changes strings and tests only. There was no shared Android behavior or billing configuration change. Android physical verification **NOT TESTED**.

### Final CI correction

[Run 48813287700](https://github.com/herkeys/her-keys/actions/runs/48813287700) reported 5,773 passing tests and three failures. The no-provider, explicit-Light, and manual-Light-on-Dark comparisons all read the same `welcome/premium` entry in `tests/design-system/fixtures/light-baseline.json`. The first mismatch was the old description at `$.children.0.children.2.children.3.children.0`. The fixture also retained three old benefit strings, the button label and accessibility label, and the old disclosure.

The fixture correction replaced only those seven string values with the approved onboarding copy. A structural comparison against the previous JSON confirmed exactly seven differences under that entry. The test code, layout, styles and appearance checks stayed intact. Related fixtures contained no remaining instance of the obsolete copy.

- **PASS**, 6/6 directly affected checks via `node --import ./tests/support/register-ts.mjs --import ./tests/support/register-jsx.mjs --test tests/design-system/lightRegression.test.mjs`.
- **PASS**, 306/306 design-system checks with the same loader options and `--test "tests/design-system/**/*.test.mjs"`.
- **PASS**, 5,776/5,776 application tests and Expo Doctor 21/21 in the source-only GitHub workflow dispatched on exact fixture commit `e84df8ff5655c286b911cf118af1ea9478baff8a`. [Run 48818378816](https://github.com/herkeys/her-keys/actions/runs/48818378816)

EAS build authorization remains withheld.

## E. iOS release handoff

Use the tested source above as the proposed application content. Verify the exact approved integration commit and tree after separately authorized promotion and run strict preflight on that branch. Production profile is `production` with Production environment, remote versioning and automatic increment. Expected identity is `com.herkeys.app`, version `1.0.0`, Production Supabase `npykvnxnehlsdlbumzwk`, native iOS RevenueCat app `app55f51de583` in `proj93809efe`, offering `default`, entitlement `her_keys_plus`. Reconfirm actual next remote build number and App Store Connect's highest build before allocating one.

Before authorization, close Gate B, confirm current public Production environment inputs, run strict source identity preflight and verify CI for the proposed integration commit. Preserve the prior disabled Expo Updates disposition and current SDK 57, Apple sign-in, authenticated OAuth return, in-app deletion and Apple credential revocation implementation. Verify the selected image uses Xcode 26 and the iOS 26 SDK or newer and the deployment target satisfies the current Apple floor. [Apple submission requirements](https://developer.apple.com/support/upcoming-requirements/?id=02032026a)

For separately authorized Production generation only:

```powershell
eas env:exec production 'npm run release:preflight'
if ($LASTEXITCODE -ne 0) { throw 'Release preflight failed' }
eas build --platform ios --profile production --clear-cache --non-interactive
```

Before TestFlight acceptance, record the exact SHA, build ID, checksum, signing identity/profile and version/build number. Inspect the IPA's active Supabase initializer and public-key fingerprint, absence of Staging endpoints/privileged credentials, native RevenueCat key selection, updates state, sign-in entitlements and callback schemes, privacy-manifest reasons in the app and frameworks, declarations for camera/photos/location and encryption, device families, deployment SDK/target and iPad supported orientations.

Physical acceptance remains **NOT TESTED**. Exercise iPhone and iPad layout/orientation, independent reviewer access, Apple sign-in, AI choice, deletion/recovery and confirmed Apple revocation. Exercise both StoreKit plans, trial eligibility and no-offer states, cancellation, failures, pending confirmation, restore, account isolation, expiry/refunds and billing grace. Confirm revised paywall links, disclosures and first-paid billing date in context. Prepare private subscription-review screenshots, demonstration video and first-version subscription attachment. The commercial copy changes preserve the existing layout. No exact comparison with the live public screenshot set was verified.
