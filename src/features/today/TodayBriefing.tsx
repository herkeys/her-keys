import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { AccountEntry } from '../account/AccountEntry';
import { DailyLoadCard } from '../daily-load/DailyLoadCard';
import { PremiumDailyLoadEntry } from '../daily-load/premium/PremiumDailyLoadEntry';
import { LoadMeter } from '../daily-load/LoadMeter';
import { LifeStatusSummary } from '../life/LifeStatusSummary';
import { TodayLifeInsights } from '../life-intelligence/LifeInsightsCard';
import { TodayLifeIntelligenceLab } from '../life-intelligence/LifeIntelligenceLab';
import { PremiumMomentumSection } from '../momentum/premium/PremiumMomentumSection';
import { OneMoveCard } from '../one-move/OneMoveCard';
import { useOneMove } from '../../store/OneMoveContext';
import { TalkItOutEntry } from '../talk-it-out/TalkItOutEntry';
import { FirstStepCard } from '../onboarding/FirstStepCard';
import { FadeIn } from '../../design/components';
import { AdaptiveSplit } from '../../design/adaptive';
import { spacing } from '../../design/tokens';
import { HandledLedger } from './HandledLedger';
import type { SectionKey, TodayReady, TodayView } from './model';
import { NeedsMeChip } from './NeedsMeChip';
import { TodayAttention } from './TodayAttention';
import { TodayHandled } from './TodayHandled';
import { useTodayActions, type TodayActions } from './useTodayActions';
import { TimelineList } from './TimelineList';
import { TodayDisclosure } from './TodayDisclosure';
import { TodayHeader } from './TodayHeader';
import { TodayList } from './TodayList';
import { TodayMatters } from './TodayMatters';
import { TodayStateNotice } from './TodayStateNotice';
import { PersistenceNotice } from './PersistenceNotice';
import { SyncNotice } from './SyncNotice';
import { TomorrowReminderCard } from './TomorrowReminderCard';
import { WeatherContextCard } from './WeatherContextCard';

/**
 * The Today screen body: one projection, rendered in the order the projection composed.
 *
 * There is no layout logic here that is not in the view model. Which sections exist, their
 * order and their level (primary or secondary) were decided by `buildTodayView`; this maps
 * each to its component and nothing else. A section the day has nothing to say about is not
 * in the composition, so it is not rendered — there are no empty boxes.
 */
export function TodayBriefing({ view }: { view: TodayView }) {
  // Completing today's move is an existing store action; the hook is called before any early return.
  const { complete } = useOneMove();
  const actions = useTodayActions();

  if (view.availability === 'unknown') return <TodayStateNotice kind="unknown" />;

  if (view.availability === 'unavailable') {
    return (
      <View>
        <PersistenceNotice />
        <TodayStateNotice kind="unavailable" recoveryReason={view.recoveryReason} />
      </View>
    );
  }

  // Build 5: one composition, two layouts. On a compact or medium window this is the single column it always was, in the same
  // order. When the window holds two panes, the briefing (load, weather and the composed sections, including One Move and the
  // Daily Load decision) is the main column and tomorrow, momentum and Talk It Out sit in a restrained supporting column. Nothing
  // is added for the extra space and nothing remounts when the window changes (`AdaptiveSplit`).
  return (
    <AdaptiveSplit
      lead={
        <TodayHeader view={view}>
          <PersistenceNotice />
          <SyncNotice />
          <AccountEntry />
        </TodayHeader>
      }
      primary={
        <>
          {view.load ? <LoadMeter load={view.load} note={view.capacityNote} /> : null}
          <WeatherContextCard />
          {view.composition.map(({ key }, index) => {
            const section = renderSection(key, view, complete, actions);
            // Sections settle in with a short stagger rather than appearing at once;
            // capped so a long day never feels delayed. Honors Reduce Motion.
            return section ? (
              <FadeIn key={key} delay={Math.min(index, 4) * 40} style={styles.block}>
                {section}
              </FadeIn>
            ) : null;
          })}
          {/* Life Intelligence (EXPERIMENTAL, off by default; never in a real household): after Today's own sections, never instead of them. */}
          <TodayLifeInsights oneMoveKey={oneMoveKeyOf(view)} />
          <TodayLifeIntelligenceLab />
        </>
      }
      secondary={
        <>
          <TomorrowReminderCard />
          <PremiumMomentumSection />
          <TalkItOutEntry />
        </>
      }
    />
  );
}

function oneMoveKeyOf(view: TodayReady): string | null {
  const move = view.oneMove;
  return move?.status === 'selected' && move.targetType !== null && move.targetId !== null ? `${move.targetType}:${move.targetId}` : null;
}

function renderSection(key: SectionKey, view: TodayReady, completeOneMove: () => Promise<boolean>, actions: TodayActions) {
  switch (key) {
    case 'sparse':
      if (!view.sparse) return null;
      // A household with nothing in it gets ONE chosen first step (HK-V2UP-D); its own notice is the fallback.
      return view.sparse.kind === 'never_entered' ? (
        <FirstStepCard>
          <TodayStateNotice kind={view.sparse.kind} entry={view.sparse.entry} />
        </FirstStepCard>
      ) : (
        <TodayStateNotice kind={view.sparse.kind} entry={view.sparse.entry} />
      );
    case 'decision':
      // The Free Daily Load speaks first and is unchanged; Her Keys Premium's review sits beneath it, only where the day needs it.
      return (
        <>
          <DailyLoadCard />
          <PremiumDailyLoadEntry />
        </>
      );
    case 'matters':
      return view.matters ? <TodayMatters section={view.matters} /> : null;
    case 'oneMove':
      return view.oneMove ? <OneMoveCard section={view.oneMove} onComplete={completeOneMove} /> : null;
    case 'upcoming':
      return view.upcoming ? (
        <TodayList
          title="Coming up"
          rows={[
            {
              key: 'upcoming',
              text: view.upcoming.statement,
              source: view.upcoming.source,
              onPress: view.upcoming.route ? () => router.push(view.upcoming!.route!) : undefined,
              hint: view.upcoming.route ? 'Opens the thing to do first' : undefined,
            },
          ]}
        />
      ) : null;
    case 'canWait':
      return view.canWait ? (
        <TodayList
          title="Can wait today"
          rows={view.canWait.items.map((item) => ({ key: item.ref.id, text: item.title, onPress: () => router.push(item.route), hint: 'Opens it so you can check or change it' }))}
          moreRows={view.canWait.moreItems.map((item) => ({ key: item.ref.id, text: item.title, onPress: () => router.push(item.route), hint: 'Opens it so you can check or change it' }))}
        />
      ) : null;
    case 'onYourMind':
      return view.onYourMind ? <NeedsMeChip onYourMind={view.onYourMind} /> : null;
    case 'approved':
      return <HandledLedger />;
    case 'everything':
      return (
        <TodayDisclosure title="Everything today" summary={String(view.everythingCount)}>
          <TimelineList />
        </TodayDisclosure>
      );
    case 'alsoChecked':
      return <LifeStatusSummary />;
    case 'attention':
      return view.attention ? <TodayAttention section={view.attention} onTakeBack={actions.takeBack} onDecide={actions.decide} busy={actions.busy} note={actions.note} /> : null;
    case 'waiting':
      return view.waiting ? (
        <TodayList
          title="Waiting"
          rows={view.waiting.rows.map((row) => ({ key: row.key, text: row.statement, meta: row.changedToday }))}
          moreRows={view.waiting.moreRows.map((row) => ({ key: row.key, text: row.statement, meta: row.changedToday }))}
        />
      ) : null;
    case 'handled':
      return view.handled ? <TodayHandled section={view.handled} /> : null;
  }
}

const styles = StyleSheet.create({
  block: { marginBottom: spacing.xxl },
});
