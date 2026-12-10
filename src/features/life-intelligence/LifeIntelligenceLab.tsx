import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText, Button, Card, ChipToggle, Tag } from '../../design/components';
import { spacing } from '../../design/tokens';
import { createThemedStyles, useTheme } from '../../design/theme';
import { applyDropProposal, approvalFor, type DropRefusal, type SessionBinding, type UndoHandle } from '../../domain/intelligence/approvals';
import { confirmWeekdayPattern, editWeekdayPattern, rejectWeekdayPattern, removeWeekdayPattern } from '../../domain/intelligence/patternStore';
import type { PatternCandidate } from '../../domain/intelligence/patterns';
import { applyApprovedProposal } from '../../domain/intelligence/proposals';
import { undoCapacityDrop } from '../../domain/intelligence/recovery';
import type { Proposal } from '../../domain/intelligence/types';
import { setMealEffort } from '../../domain/meals';
import type { AppState } from '../../domain/state';
import { setCapacity } from '../../domain/structure';
import { useAppStore, useHouseholdState } from '../../store/AppStateProvider';
import { LIFE_INTELLIGENCE_ON } from './LifeInsightsCard';
import {
  actionableFindings,
  capacityPanel,
  clock,
  dropPanel,
  labAvailable,
  mealPanel,
  oneMoveFromFindings,
  patternPanel,
  talkItOutArchitecture,
  type ActionableFinding,
  type CapacityPanel,
  type DropPanel,
  type MealRow,
  type PatternPanel,
  type TalkItOutArchitecture,
} from './model/labView';

/**
 * Life Intelligence LAB (EXPERIMENTAL, Phase III WP11). Renders NOTHING unless the build flag is on AND the household is the
 * fictional demo household. Every button is a transition the domain validates; nothing here writes state any other way, nothing
 * calls a model, and Today's own sections above it are unchanged and never wait on it.
 */
export function TodayLifeIntelligenceLab() {
  if (!LIFE_INTELLIGENCE_ON) return null;
  return <LiveLab />;
}

export interface LabView {
  capacity: CapacityPanel;
  meals: MealRow[];
  patterns: PatternPanel;
  drop: DropPanel;
  findings: ActionableFinding[];
  oneMove: ActionableFinding | null;
  talk: TalkItOutArchitecture;
}

export function labViewFor(state: AppState, today: string, nowMs: number, session: SessionBinding): LabView {
  const findings = actionableFindings(state, nowMs, today);
  return {
    capacity: capacityPanel(state, today),
    meals: mealPanel(state, today),
    patterns: patternPanel(state, today),
    drop: dropPanel(state, today, nowMs, session),
    findings,
    oneMove: oneMoveFromFindings(findings),
    talk: talkItOutArchitecture(state),
  };
}

export interface LabHandlers {
  shiftDay: (edge: 'start' | 'end', deltaMinutes: number) => void;
  setBuffer: (minutes: number) => void;
  setWeekdayCapacity: (weekday: number, minutes: number | null) => void;
  setMealMinutes: (mealId: string, field: 'prepMinutes' | 'cleanupMinutes', minutes: number | null) => void;
  linkPrepTask: (mealId: string, taskId: string | null) => void;
  confirmPattern: (c: PatternCandidate, minutes: number) => void;
  rejectPattern: (c: PatternCandidate) => void;
  editPattern: (weekday: number, minutes: number) => void;
  removePattern: (weekday: number) => void;
  letGo: (taskId: string) => void;
  undo: () => void;
  act: (finding: ActionableFinding, helperPersonId?: string) => void;
}

export interface LabMessages {
  dropNotice: string | null;
  undoAvailable: boolean;
  findingNotice: string | null;
}

function LiveLab() {
  const store = useAppStore();
  const { state, today } = useHouseholdState();
  const [undoHandle, setUndoHandle] = useState<UndoHandle | null>(null);
  const [dropNotice, setDropNotice] = useState<string | null>(null);
  const [findingNotice, setFindingNotice] = useState<string | null>(null);
  const session: SessionBinding = { accountId: store.currentIdentity().binding?.accountId ?? null };
  const nowMs = Date.now();
  const available = labAvailable(state, LIFE_INTELLIGENCE_ON);
  const view = useMemo(() => (available ? labViewFor(state, today, nowMs, session) : null), [available, state, today, session.accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!view) return null;

  type Ctx = Parameters<Parameters<typeof store.commit>[0]>[1];
  const commit = (transition: (s: AppState, ctx: Ctx) => AppState) => void store.commit(transition);
  /** Runs a transition that also reports an outcome; the outcome is shown only after the commit resolves (transitions stay pure). */
  function commitWith<T>(run: (s: AppState, ctx: Ctx) => { state: AppState; outcome: T }, show: (outcome: T, saved: boolean) => void) {
    let outcome: T | undefined;
    void store.commit((s, ctx) => {
      const r = run(s, ctx);
      outcome = r.outcome;
      return r.state;
    }).then((saved) => {
      if (outcome !== undefined) show(outcome, saved);
    });
  }
  const handlers: LabHandlers = {
    shiftDay: (edge, delta) =>
      commit((s, ctx) => {
        const w = capacityPanel(s, ctx.today);
        const start = edge === 'start' ? w.dayStartMinutes + delta : w.dayStartMinutes;
        const end = edge === 'end' ? w.dayEndMinutes + delta : w.dayEndMinutes;
        return start >= 0 && end <= 1440 && end - start >= 120 ? setCapacity(s, ctx, { dayStartMinutes: start, dayEndMinutes: end }) : s;
      }),
    setBuffer: (minutes) => commit((s, ctx) => setCapacity(s, ctx, { transitionBufferMinutes: minutes })),
    setWeekdayCapacity: (weekday, minutes) =>
      commit((s, ctx) => {
        if (minutes === null) return setCapacity(s, ctx, { weekdayCapacityMinutes: null });
        const current = s.capacity?.weekdayCapacityMinutes ?? Array.from({ length: 7 }, () => capacityPanel(s, ctx.today).dayEndMinutes - capacityPanel(s, ctx.today).dayStartMinutes);
        return setCapacity(s, ctx, { weekdayCapacityMinutes: current.map((v, i) => (i === weekday ? Math.max(0, Math.min(1440, minutes)) : v)) });
      }),
    setMealMinutes: (mealId, field, minutes) => commit((s, ctx) => setMealEffort(s, ctx, mealId, { [field]: minutes }).state),
    linkPrepTask: (mealId, taskId) => commit((s, ctx) => setMealEffort(s, ctx, mealId, { prepTaskId: taskId }).state),
    confirmPattern: (c, minutes) => commit((s, ctx) => confirmWeekdayPattern(s, ctx, c, minutes)),
    rejectPattern: (c) => commit((s, ctx) => rejectWeekdayPattern(s, ctx, c)),
    editPattern: (weekday, minutes) => commit((s, ctx) => editWeekdayPattern(s, ctx, weekday, minutes)),
    removePattern: (weekday) => commit((s, ctx) => removeWeekdayPattern(s, ctx, weekday)),
    letGo: (taskId) => {
      const offer = view.drop.offers.find((o) => o.taskId === taskId);
      if (!offer) return;
      // Her tap IS the approval of exactly this proposal; the commit revalidates it against the state as it is then.
      commitWith(
        (s, ctx) => {
          const out = applyDropProposal(s, ctx, offer.proposal, approvalFor(offer.proposal), session);
          return { state: out.state, outcome: out };
        },
        (out, saved) => {
          if (out.status === 'applied' && saved) {
            setUndoHandle(out.undo);
            setDropNotice(`${offer.title} is off today's list. You can undo this.`);
          } else {
            setDropNotice(out.status === 'refused' ? refusalWords(out.reason) : out.status === 'already_applied' ? 'That is already done.' : 'Nothing changed.');
          }
        }
      );
    },
    undo: () => {
      if (!undoHandle) return;
      commitWith(
        (s, ctx) => {
          const out = undoCapacityDrop(s, ctx, undoHandle, session);
          return { state: out.state, outcome: out };
        },
        (out, saved) => {
          setUndoHandle(null);
          setDropNotice(out.status === 'undone' && saved ? 'Back on today’s list.' : 'That can’t be undone any more: it changed since.');
        }
      );
    },
    act: (finding, helperPersonId) => {
      const proposal: Proposal | null = finding.proposal;
      if (!proposal) return;
      commitWith(
        (s, ctx) => {
          const out = applyApprovedProposal(s, ctx, proposal, { approvedBy: 'user', helperPersonId });
          return { state: out.state, outcome: out.status };
        },
        (status, saved) =>
          setFindingNotice(
            status === 'applied' && saved ? 'Done.' : status === 'already_exists' ? 'That is already on your list.' : status === 'needs_her_decision' ? 'Choose who to ask.' : 'Nothing changed: the plan moved on since.'
          )
      );
    },
  };
  return <LifeIntelligenceLabBody view={view} handlers={handlers} messages={{ dropNotice, undoAvailable: undoHandle !== null, findingNotice }} />;
}

export function refusalWords(reason: DropRefusal): string {
  switch (reason) {
    case 'involves_another_member':
      return 'That one involves someone else, so Her Keys won’t let it go for you.';
    case 'important_responsibility':
      return 'That one is fixed or important, so Her Keys won’t let it go.';
    case 'conflicting_decision':
    case 'decision_reversed':
      return 'You already decided about today’s load. Nothing else changed.';
    case 'wrong_account':
    case 'wrong_household':
      return 'This was suggested for a different account. Nothing changed.';
    default:
      return 'The plan changed since this was suggested. Nothing changed.';
  }
}

/** Pure presentation; exported for render tests. */
export function LifeIntelligenceLabBody({ view, handlers, messages }: { view: LabView; handlers: LabHandlers; messages: LabMessages }) {
  const { color } = useTheme();
  const styles = useStyles();
  const muted = color.text.muted;
  const { capacity, meals, patterns, drop, findings, oneMove, talk } = view;
  return (
    <View style={styles.stack} testID="life-intelligence-lab">
      <Card tone="surface">
        <View accessibilityRole="header">
          <AppText variant="bodyStrong">Experimental: Life Intelligence lab</AppText>
        </View>
        <AppText variant="metadata" color={muted}>
          Demo household only. Every change here waits for your tap and can be changed back.
        </AppText>
      </Card>

      {/* 6. One Move from findings */}
      <Card tone="surface">
        <AppText variant="bodyStrong">If you do one thing</AppText>
        {oneMove ? (
          <View style={styles.block}>
            <AppText variant="body">{oneMove.title}</AppText>
            <AppText variant="metadata" color={muted}>{oneMove.text}</AppText>
            <FindingActionRow finding={oneMove} handlers={handlers} />
          </View>
        ) : (
          <AppText variant="metadata" color={muted}>Nothing needs a move from you right now.</AppText>
        )}
      </Card>

      {/* 5. Actionable findings */}
      <Card tone="surface">
        <AppText variant="bodyStrong">What Her Keys noticed</AppText>
        {findings.length === 0 ? <AppText variant="metadata" color={muted}>Nothing stands out this week.</AppText> : null}
        {findings.map((f) => (
          <View key={f.key} style={styles.block} accessible={false}>
            <View style={styles.row}>
              <AppText variant="body">{f.title}</AppText>
              <Tag label={f.severity} tone={f.severity === 'essential' ? 'attention' : 'neutral'} />
            </View>
            <AppText variant="metadata" color={muted}>{f.text}</AppText>
            <AppText variant="metadata" color={muted}>{f.why}</AppText>
            <FindingActionRow finding={f} handlers={handlers} />
          </View>
        ))}
        {messages.findingNotice ? <AppText variant="metadata" accessibilityLiveRegion="polite">{messages.findingNotice}</AppText> : null}
      </Card>

      {/* 4. Drop approval and undo */}
      <Card tone="surface">
        <AppText variant="bodyStrong">Let something go today</AppText>
        {drop.pressureMinutes === null ? (
          <AppText variant="metadata" color={muted}>Today fits. Nothing to let go.</AppText>
        ) : (
          <AppText variant="metadata" color={muted}>{`About ${drop.pressureMinutes} minutes more is planned than fits.`}</AppText>
        )}
        {drop.decidedToday ? <AppText variant="metadata" color={muted}>You already decided about today’s load.</AppText> : null}
        {!drop.decidedToday
          ? drop.offers.map((o) => (
              <View key={o.taskId} style={styles.row}>
                <AppText variant="body">{`${o.title} (${o.minutes} min)`}</AppText>
                <Button size="sm" variant="secondary" label="Let it go today" accessibilityHint={`Archives ${o.title}. You can undo it.`} onPress={() => handlers.letGo(o.taskId)} />
              </View>
            ))
          : null}
        {messages.dropNotice ? <AppText variant="metadata" accessibilityLiveRegion="polite">{messages.dropNotice}</AppText> : null}
        {messages.undoAvailable ? <Button size="sm" variant="ghost" label="Undo" onPress={handlers.undo} /> : null}
      </Card>

      {/* 1. Capacity settings */}
      <Card tone="surface">
        <AppText variant="bodyStrong">Your day</AppText>
        <AppText variant="metadata" color={muted}>
          {`${clock(capacity.dayStartMinutes)} to ${clock(capacity.dayEndMinutes)}, ${capacity.transitionBufferMinutes} minutes between things${capacity.isHerSetting ? ' (your setting)' : ' (Her Keys default)'}`}
        </AppText>
        <View style={styles.wrap}>
          <Button size="sm" variant="ghost" label="Start earlier" onPress={() => handlers.shiftDay('start', -30)} />
          <Button size="sm" variant="ghost" label="Start later" onPress={() => handlers.shiftDay('start', 30)} />
          <Button size="sm" variant="ghost" label="End earlier" onPress={() => handlers.shiftDay('end', -30)} />
          <Button size="sm" variant="ghost" label="End later" onPress={() => handlers.shiftDay('end', 30)} />
        </View>
        <View style={styles.wrap}>
          {[15, 30, 45, 60].map((b) => (
            <ChipToggle key={b} label={`${b} min between`} selected={capacity.transitionBufferMinutes === b} onPress={() => handlers.setBuffer(b)} />
          ))}
        </View>
        <AppText variant="metadata" color={muted}>
          {capacity.weekdayCapacityMinutes
            ? `${capacity.todayWeekday}: up to ${capacity.weekdayCapacityMinutes[['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].indexOf(capacity.todayWeekday)]} minutes (your number, it wins over any pattern)`
            : capacity.todaySource === 'confirmed_pattern'
              ? `${capacity.todayWeekday}: a pattern you confirmed keeps some room free`
              : `No weekday limit set`}
        </AppText>
        <View style={styles.wrap}>
          <Button size="sm" variant="ghost" label="Lighter today’s weekday" onPress={() => handlers.setWeekdayCapacity(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].indexOf(capacity.todayWeekday), Math.max(0, (capacity.weekdayCapacityMinutes?.[['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].indexOf(capacity.todayWeekday)] ?? capacity.dayEndMinutes - capacity.dayStartMinutes) - 60))} />
          {capacity.weekdayCapacityMinutes ? <Button size="sm" variant="ghost" label="Clear weekday limits" onPress={() => handlers.setWeekdayCapacity(0, null)} /> : null}
        </View>
      </Card>

      {/* 2. Meal prep and cleanup */}
      <Card tone="surface">
        <AppText variant="bodyStrong">Meal prep and cleanup</AppText>
        {meals.length === 0 ? <AppText variant="metadata" color={muted}>No meals planned today or tomorrow.</AppText> : null}
        {meals.map((m) => (
          <View key={m.mealId} style={styles.block}>
            <AppText variant="body">{`${m.dayLabel}: ${m.title}`}</AppText>
            <AppText variant="metadata" color={muted}>
              {`Prep ${m.prepMinutes ?? 'not entered'}${m.prepMinutes !== null ? ' min' : ''} · cleanup ${m.cleanupMinutes ?? 'not entered'}${m.cleanupMinutes !== null ? ' min' : ''} · ${m.counted}`}
            </AppText>
            <View style={styles.wrap}>
              <Button size="sm" variant="ghost" label="Prep +15" onPress={() => handlers.setMealMinutes(m.mealId, 'prepMinutes', Math.min(240, (m.prepMinutes ?? 0) + 15))} />
              <Button size="sm" variant="ghost" label="Cleanup +15" onPress={() => handlers.setMealMinutes(m.mealId, 'cleanupMinutes', Math.min(240, (m.cleanupMinutes ?? 0) + 15))} />
              <Button size="sm" variant="ghost" label="Clear" onPress={() => { handlers.setMealMinutes(m.mealId, 'prepMinutes', null); handlers.setMealMinutes(m.mealId, 'cleanupMinutes', null); }} />
            </View>
            {m.linkedTask ? (
              <View style={styles.row}>
                <AppText variant="metadata" color={muted}>{`Prepared by: ${m.linkedTask.title}`}</AppText>
                <Button size="sm" variant="ghost" label="Unlink" onPress={() => handlers.linkPrepTask(m.mealId, null)} />
              </View>
            ) : (
              <View style={styles.wrap}>
                {m.linkableTasks.map((t) => (
                  <ChipToggle key={t.id} label={`Prepared by ${t.title}`} selected={false} onPress={() => handlers.linkPrepTask(m.mealId, t.id)} />
                ))}
              </View>
            )}
          </View>
        ))}
      </Card>

      {/* 3. Pattern review */}
      <Card tone="surface">
        <AppText variant="bodyStrong">Patterns to review</AppText>
        {patterns.offered.length === 0 && patterns.confirmed.length === 0 ? (
          <AppText variant="metadata" color={muted}>Nothing repeats enough to mention.</AppText>
        ) : null}
        {patterns.offered.map((p) => (
          <View key={p.candidate.id} style={styles.block}>
            <AppText variant="body">{p.text}</AppText>
            {p.herWeekdaySetOverrides ? <AppText variant="metadata" color={muted}>{`Your own ${p.weekday} limit would still decide that day.`}</AppText> : null}
            <View style={styles.wrap}>
              <Button size="sm" variant="secondary" label="Keep 30 min free" onPress={() => handlers.confirmPattern(p.candidate, 30)} />
              <Button size="sm" variant="secondary" label="Keep 60 min free" onPress={() => handlers.confirmPattern(p.candidate, 60)} />
              <Button size="sm" variant="ghost" label="Not a pattern" onPress={() => handlers.rejectPattern(p.candidate)} />
            </View>
          </View>
        ))}
        {patterns.confirmed.map((c) => (
          <View key={c.weekday} style={styles.block}>
            <AppText variant="body">{`${c.weekdayName}: keep ${c.minutesKeptFree} minutes free`}</AppText>
            {c.needsReview ? <Tag label="Worth a second look" tone="attention" /> : null}
            {c.herWeekdaySetOverrides ? <AppText variant="metadata" color={muted}>Not applied: your own weekday limit decides that day.</AppText> : null}
            <View style={styles.wrap}>
              <Button size="sm" variant="ghost" label="Less" onPress={() => handlers.editPattern(c.weekday, Math.max(0, c.minutesKeptFree - 15))} />
              <Button size="sm" variant="ghost" label="More" onPress={() => handlers.editPattern(c.weekday, Math.min(240, c.minutesKeptFree + 15))} />
              <Button size="sm" variant="ghost" label="Stop using this" onPress={() => handlers.removePattern(c.weekday)} />
            </View>
          </View>
        ))}
      </Card>

      {/* 7. Talk It Out architecture */}
      <Card tone="surface">
        <AppText variant="bodyStrong">How Talk It Out would think</AppText>
        {talk.stages.map((s) => (
          <View key={s.name} style={styles.block}>
            <View style={styles.row}>
              <AppText variant="body">{s.name}</AppText>
              <Tag label={s.where} tone={s.where === 'on this phone' ? 'success' : 'neutral'} />
            </View>
            <AppText variant="metadata" color={muted}>{s.what}</AppText>
          </View>
        ))}
        {talk.redactionExample ? (
          <AppText variant="metadata" color={muted}>{`You say: “${talk.redactionExample.said}” · it would send: “${talk.redactionExample.sent}”`}</AppText>
        ) : null}
        <AppText variant="metadata" color={muted}>The server step is not connected, and the new consent is not active. Nothing leaves this phone.</AppText>
      </Card>
    </View>
  );
}

function FindingActionRow({ finding, handlers }: { finding: ActionableFinding; handlers: LabHandlers }) {
  const { color } = useTheme();
  const styles = useStyles();
  const a = finding.action;
  if (a.kind === 'none' || a.kind === 'already_listed') return <AppText variant="metadata" color={color.text.muted}>{a.label}</AppText>;
  if (a.kind === 'let_go') return <AppText variant="metadata" color={color.text.muted}>See “Let something go today” below.</AppText>;
  if (a.kind === 'ask_for_help') {
    return (
      <View style={styles.wrap}>
        {a.people.length === 0 ? <AppText variant="metadata" color={color.text.muted}>Add a person first.</AppText> : null}
        {a.people.map((p) => (
          <Button key={p.id} size="sm" variant="secondary" label={`Ask ${p.name}`} onPress={() => handlers.act(finding, p.id)} />
        ))}
      </View>
    );
  }
  return <Button size="sm" variant="secondary" label={a.label} onPress={() => handlers.act(finding)} />;
}

const useStyles = createThemedStyles(() =>
  StyleSheet.create({
    stack: { gap: spacing.md },
    block: { gap: spacing.xs, marginTop: spacing.sm },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, flexWrap: 'wrap' },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.xs },
  })
);
