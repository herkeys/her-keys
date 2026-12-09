// First: WebCrypto for S256 PKCE must exist before any module below creates a Supabase client (AE2E-D02).
import '../src/platform/installWebCrypto';
import { SplashScreen, Stack } from 'expo-router';
import { DeletionGate } from '../src/features/account/DeletionGate';
import * as NativeSplashScreen from 'expo-splash-screen';
import { useCallback, useEffect, type ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppearanceProvider, useTheme } from '../src/design/theme';
import { SystemChrome, ThemedNavigation } from '../src/design/theme/SystemChrome';
import { appearanceStorage } from '../src/platform/appearanceStorage';
import { canOpenScreen, isSettled, rootGuardFallback, type RootScreen } from '../src/domain/routeAccess';
import { activeAccountId } from '../src/domain/account/authState';
import { PremiumCheckoutAfterConsent } from '../src/monetization/PremiumCheckoutAfterConsent';
import { WelcomeAuthSettling } from '../src/features/account/WelcomeAuthFlow';
import { ConsentGate } from '../src/features/consent/ConsentFlow';
import { PremiumReaderBridge } from '../src/features/smart-inbox/PremiumReaderBridge';
import { PremiumStateProvider, usePremiumStateIfMounted } from '../src/monetization/PremiumStateProvider';
import { premiumLaunchState } from '../src/monetization/premiumLaunchState';
import { RevenueCatProvider, useEntitlement } from '../src/monetization/RevenueCatProvider';
import { accountRuntime, premiumAppVersion, premiumLedgerClient, premiumServerClient } from '../src/store/accountRuntimeInstance';
import { deletionRuntime } from '../src/store/deletionRuntimeInstance';
import { AccountProvider, useAccount } from '../src/store/AccountProvider';
import { AppStateProvider, useStoreSnapshot } from '../src/store/AppStateProvider';
import { appStore, internalTools } from '../src/store/appStoreInstance';
import { OnboardingProvider } from '../src/store/OnboardingContext';
import { isOnboardingComplete } from '../src/domain/onboarding';
import { OneMoveProvider } from '../src/store/OneMoveContext';
import { PremiumIntentProvider, usePremiumIntent } from '../src/store/PremiumIntentContext';
import { LocalNotificationProvider } from '../src/store/LocalNotificationProvider';
import { ScheduleProvider } from '../src/store/ScheduleContext';
import { TalkItOutProvider } from '../src/store/TalkItOutContext';

// Keep the launch screen up until household state has loaded.
SplashScreen.preventAutoHideAsync();
// The launch bridge: the native splash (charcoal + the gold brand mark) fades
// quickly into the warm interior instead of snapping. iOS honors the fade;
// Android's system splash performs its own crossfade.
NativeSplashScreen.setOptions({ duration: 250, fade: true });

export default function RootLayout() {
  useEffect(() => {
    if (__DEV__) console.info('[herkeys] root-mounted');
  }, []);

  return (
    <SafeAreaProvider>
      {/* HK-FE-UI-02-DM: the appearance provider is the OUTERMOST provider after safe areas, so Welcome, consent and every pre-auth screen
          are themed, and it owns nothing about accounts, households or purchases. */}
      <AppearanceProvider storage={appearanceStorage}>
      <SystemChrome />
      <ThemedNavigation>
      <RevenueCatProvider>
          <AppStateProvider store={appStore}>
            <LocalNotificationProvider>
              <DeletionGate>
              <AccountProvider>
                <PremiumIntentBridge>
                <PremiumStateBridge>
                  <RootNavigator />
                </PremiumStateBridge>
                </PremiumIntentBridge>
              </AccountProvider>
              </DeletionGate>
            </LocalNotificationProvider>
          </AppStateProvider>
      </RevenueCatProvider>
      </ThemedNavigation>
      </AppearanceProvider>
    </SafeAreaProvider>
  );
}

function PremiumIntentBridge({ children }: { children: ReactNode }) {
  const account = useAccount();
  return <PremiumIntentProvider accountId={activeAccountId(account.state)}>{children}</PremiumIntentProvider>;
}

/** Premium's server view follows the bound account: it exists only for one, and is dropped the moment it changes. */
function PremiumStateBridge({ children }: { children: ReactNode }) {
  const account = useAccount();
  return (
    <PremiumStateProvider client={premiumServerClient} accountState={account.state} ledger={premiumLedgerClient} appVersion={premiumAppVersion} isAccountCurrent={premiumAccountIsCurrent}>
      <PremiumReaderBridge>{children}</PremiumReaderBridge>
    </PremiumStateProvider>
  );
}

function premiumAccountIsCurrent(accountId: string, householdId: string): boolean {
  const current = accountRuntime.getState();
  return deletionRuntime.getSnapshot().kind === 'active' && current.kind === 'accountBound'
    && current.session.accountId === accountId && current.householdId === householdId;
}

/**
 * The routing authority. Every root screen is declared inside its own guard
 * from the access table, so a link can't reach the audit or the app without an
 * account, the app before onboarding is finished, or onboarding after it — and
 * a device holding another account's household opens nothing but the conflict
 * screen.
 */
function RootNavigator() {
  const { colors } = useTheme();
  const snapshot = useStoreSnapshot();
  const account = useAccount();
  const { refresh: refreshPremium, presentPaywall } = useEntitlement();
  const premiumIntent = usePremiumIntent();
  const premiumState = usePremiumStateIfMounted();
  const premiumReleaseReady = premiumLaunchState(premiumState?.snapshot.manifest ?? null).ready;
  // The welcome tree only records an intent to take Premium. Checkout is presented by `PremiumCheckoutAfterConsent` below, and
  // only for a bound account after consent. There is no purchase before an account exists, so nothing is ever transferred.
  const presentWelcomeCheckout = useCallback(
    async () => premiumReleaseReady && await premiumState?.canOfferPurchase?.() === true
      ? presentPaywall('welcome_premium')
      : { kind: 'unavailable' } as const,
    [presentPaywall, premiumReleaseReady, premiumState],
  );
  // Recheck the store's canonical entitlement when a Supabase session is
  // activated or signed out. The runtime identifies the RevenueCat UUID
  // before publishing a bound account.
  useEffect(() => {
    if (account.settled && (account.state.kind === 'accountBound' || account.state.kind === 'unauthenticated')) {
      void refreshPremium();
    }
  }, [account.settled, account.state.kind, refreshPremium]);
  const settled = isSettled(snapshot.status);

  useEffect(() => {
    if (!settled) return;
    SplashScreen.hide();
    if (__DEV__) console.info('[herkeys] navigator-ready');
  }, [settled]);

  // No navigator until state has loaded. The navigation container holds on to
  // the launch URL until one mounts, so a deep link waits through hydration and
  // is then checked against the guards — nothing is decided, or shown, early.
  if (!settled || !snapshot.state) return null;

  // The household has loaded but the stored session is still being resolved. Account state is not an answer yet, so
  // there is still no navigator: a returning account must not see Welcome, and nobody may see the audit or the app, for
  // however long the restore takes. The launch URL keeps waiting, exactly as it does through hydration.
  if (!account.settled) return <WelcomeAuthSettling />;

  const access = {
    status: snapshot.status,
    onboarding: snapshot.state.onboarding,
    internalTools,
    account: account.state,
    accountSettled: account.settled,
  };
  const allow = (screen: RootScreen) => canOpenScreen(screen, access);
  const fallback = rootGuardFallback(access);

  const guardedNavigator = (
    <OnboardingProvider>
      <ScheduleProvider>
        <OneMoveProvider>
          <TalkItOutProvider>
            <Stack
              screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}
            >
              <Stack.Protected guard={allow('index')} redirectTo={fallback}>
                <Stack.Screen name="index" />
              </Stack.Protected>
              <Stack.Protected guard={allow('onboarding/goals')} redirectTo={fallback}>
                <Stack.Screen name="onboarding/goals" />
              </Stack.Protected>
              <Stack.Protected guard={allow('onboarding/strengths')} redirectTo={fallback}>
                <Stack.Screen name="onboarding/strengths" />
              </Stack.Protected>
              <Stack.Protected guard={allow('onboarding/struggles')} redirectTo={fallback}>
                <Stack.Screen name="onboarding/struggles" />
              </Stack.Protected>
              <Stack.Protected guard={allow('onboarding/talk-it-out')} redirectTo={fallback}>
                <Stack.Screen name="onboarding/talk-it-out" />
              </Stack.Protected>
              <Stack.Protected guard={allow('onboarding/profile')} redirectTo={fallback}>
                <Stack.Screen name="onboarding/profile" />
              </Stack.Protected>
              <Stack.Protected guard={allow('onboarding/plus')} redirectTo={fallback}>
                <Stack.Screen name="onboarding/plus" />
              </Stack.Protected>
              <Stack.Protected guard={allow('(app)')} redirectTo={fallback}>
                <Stack.Screen name="(app)" />
              </Stack.Protected>
              <Stack.Protected guard={allow('talk-it-out')} redirectTo={fallback}>
                <Stack.Screen name="talk-it-out" options={{ presentation: 'modal', headerShown: true, title: 'Talk It Out' }} />
              </Stack.Protected>
              <Stack.Protected guard={allow('event-editor')} redirectTo={fallback}>
                <Stack.Screen name="event-editor" options={{ presentation: 'modal', headerShown: true, title: 'Event' }} />
              </Stack.Protected>
              <Stack.Protected guard={allow('task-editor')} redirectTo={fallback}>
                <Stack.Screen name="task-editor" options={{ presentation: 'modal', headerShown: true, title: 'Task' }} />
              </Stack.Protected>
              <Stack.Protected guard={allow('opportunity-editor')} redirectTo={fallback}>
                <Stack.Screen name="opportunity-editor" options={{ presentation: 'modal', headerShown: true, title: 'Opportunity' }} />
              </Stack.Protected>
              <Stack.Protected guard={allow('dev-tools')} redirectTo={fallback}>
                <Stack.Screen name="dev-tools" options={{ headerShown: true, title: 'Internal tools' }} />
              </Stack.Protected>
              <Stack.Protected guard={allow('gallery')} redirectTo={fallback}>
                <Stack.Screen name="gallery" options={{ headerShown: true, title: 'Design gallery' }} />
              </Stack.Protected>
              <Stack.Protected guard={allow('sign-in')} redirectTo={fallback}>
                <Stack.Screen name="sign-in" options={{ presentation: 'modal', headerShown: true, title: 'Your account' }} />
              </Stack.Protected>
              <Stack.Protected guard={allow('account-conflict')} redirectTo={fallback}>
                <Stack.Screen name="account-conflict" />
              </Stack.Protected>
            </Stack>
          </TalkItOutProvider>
        </OneMoveProvider>
      </ScheduleProvider>
    </OnboardingProvider>
  );

  // A new user's Premium intent is acted on here and only here: inside the consent gate (so it does not exist until the
  // mandatory consent is complete) and around the navigator (so it never blocks the app). It does nothing for an account that is
  // not bound or for anyone who did not choose Premium.
  const afterConsent = (
    <PremiumCheckoutAfterConsent
      accountBound={account.state.kind === 'accountBound'}
      deferred={!isOnboardingComplete(snapshot.state.onboarding)}
      choice={premiumIntent.choice}
      present={presentWelcomeCheckout}
      onSettled={premiumIntent.clear}
    >
      {guardedNavigator}
    </PremiumCheckoutAfterConsent>
  );

  // Mandatory consent is fail closed for every bound account, including an unset local build flag.
  // No protected navigator or checkout mounts before the account's receipts are verified.
  if (account.state.kind === 'accountBound') {
    return <ConsentGate session={account.state.session}>{afterConsent}</ConsentGate>;
  }
  return afterConsent;
}
