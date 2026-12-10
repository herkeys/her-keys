import { router } from 'expo-router';
import { Fragment, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { AppText, Button, ConfidenceBadge, InlineNotice, Overline, WhyThis } from '../../design/components';
import { radius, sizing, spacing, type as typeScale } from '../../design/tokens';
import { createThemedStyles, useTheme } from '../../design/theme';
import { useTalkItOut } from '../../store/TalkItOutContext';
import type { TalkItOutMessage, TalkItOutStage } from '../../types';
import { CaptureGroup } from './capture/CaptureCards';
import { copy } from './capture/copy';
import { recordRouteOf } from './capture/recordRoute';
import { AiReportPanel } from '../ai-safety/AiReportPanel';
import { TalkItOutLifeInsights } from '../life-intelligence/LifeInsightsCard';

/**
 * A capture in the conversation. "Decide later" folds it away and leaves it in the Life Inbox; it is never
 * dropped and never treated as decided.
 */
function CaptureEntry({ captureId }: { captureId: string }) {
  const styles = useStyles();
  const [parked, setParked] = useState(false);
  if (!parked) return <CaptureGroup captureId={captureId} onLater={() => setParked(true)} onOpenRecord={(target) => router.push(recordRouteOf(target))} />;
  return (
    <View style={styles.parked}>
      <InlineNotice tone="waiting" title={copy.capture.parked} />
      <View style={styles.parkedActions}>
        <Button label={copy.capture.reopen} variant="secondary" size="sm" onPress={() => setParked(false)} />
        <Button label={copy.capture.openInbox} variant="ghost" size="sm" onPress={() => router.push('/life/inbox')} />
      </View>
    </View>
  );
}

export function TalkItOutView({ showHeader = false }: { showHeader?: boolean }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { messages, quickReplies, captures, isThinking, householdRevision, serviceNotice, canRetry, retryLastTurn, canRestart, sendMessage, selectQuickReply, restart } = useTalkItOut();
  const [draft, setDraft] = useState('');
  // What she had typed under one household is not handed to the next one: an account change or a reset lets it go.
  const lastRevisionRef = useRef(householdRevision);
  useEffect(() => {
    if (lastRevisionRef.current === householdRevision) return;
    lastRevisionRef.current = householdRevision;
    setDraft('');
  }, [householdRevision]);
  const [reportedMessage, setReportedMessage] = useState<string | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const frameRef = useRef<View>(null);
  const [screenTop, setScreenTop] = useState(0);

  async function handleSend() {
    const words = draft;
    setDraft('');
    // If nothing could be saved, her words go back where she can send them again.
    // `busy` too: an earlier message is still being read, so this one was not taken and must not vanish.
    const result = await sendMessage(words);
    if (result === 'not-saved' || result === 'busy') setDraft((current) => (current.length === 0 ? words : `${words}\n${current}`));
  }

  // KeyboardAvoidingView compares the keyboard's position on screen with its
  // own position inside its parent, so it has to be told how far down the
  // screen it starts — below the modal header, or below the status bar on the
  // tab. Without that the composer stays under the Android keyboard.
  function measureScreenTop() {
    frameRef.current?.measure((_x, _y, _width, _height, _pageX, pageY) => setScreenTop(pageY));
  }

  return (
    <View ref={frameRef} style={styles.container} onLayout={measureScreenTop}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : screenTop}
      >
        <ScrollView
          ref={scrollRef}
          style={styles.messages}
          contentContainerStyle={styles.messagesContent}
          showsVerticalScrollIndicator={false}
          // A reply can be taller than the viewport, so keep the newest turn in view.
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
        >
          {showHeader && (
            <View style={styles.header}>
              <AppText variant="display">Talk it out</AppText>
            </View>
          )}

          {/* Life Intelligence (EXPERIMENTAL, off by default): a deterministic look across her week. The conversation below is unchanged. */}
          <TalkItOutLifeInsights />

          {messages.map((message, index) => (
            <Fragment key={message.id}>
              <Bubble message={message} previous={messages[index - 1]} onReport={(id) => setReportedMessage(id)} />
              {reportedMessage === message.id && <AiReportPanel key={message.id} messageId={message.id} onClose={() => setReportedMessage(null)} />}
              {captures
                .filter((c) => c.afterMessageId === message.id)
                .map((c) => (
                  <CaptureEntry key={c.captureId} captureId={c.captureId} />
                ))}
            </Fragment>
          ))}

          {isThinking && (
            <View style={styles.thinking}>
              <AppText variant="statusLabel" color={colors.textTertiary}>
                {copy.ai.thinking}
              </AppText>
            </View>
          )}

          {quickReplies.length > 0 && (
            <View style={styles.quickReplies}>
              {quickReplies.map((option) => (
                <Button
                  key={option.id}
                  label={option.label}
                  variant="secondary"
                  size="sm"
                  onPress={() => selectQuickReply(option)}
                  disabled={isThinking}
                  style={styles.quickReply}
                />
              ))}
            </View>
          )}
        </ScrollView>

        <View style={styles.composerWrap}>
          {serviceNotice && (
            <View style={styles.serviceNotice}>
              <InlineNotice tone="waiting" title={serviceNotice} />
              {canRetry && (
                <Button
                  label={copy.ai.retry}
                  variant="ghost"
                  size="sm"
                  onPress={retryLastTurn}
                  disabled={isThinking}
                  style={styles.retryButton}
                />
              )}
            </View>
          )}

          {canRestart && (
            <View style={styles.restartRow}>
              <Button label={copy.composer.startOver} variant="ghost" size="sm" onPress={restart} disabled={isThinking} />
            </View>
          )}

          {/* No Voice control: there is no working transcription, and a control that does nothing is not shown (voice: DEFERRED). */}
          <View style={styles.composer}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder={quickReplies.length > 0 ? copy.composer.placeholderAnswer : copy.composer.placeholderFirst}
              placeholderTextColor={colors.textTertiary}
              style={[typeScale.body, styles.input]}
              multiline
              accessibilityLabel={copy.composer.accessibilityLabel}
            />
            <Button label={copy.composer.send} size="sm" onPress={handleSend} disabled={!draft.trim() || isThinking} />
          </View>

          <AppText variant="statusLabel" color={colors.textTertiary} style={styles.disclaimer}>
            {copy.composer.disclaimer}
          </AppText>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const stageLabels: Partial<Record<TalkItOutStage, string>> = {
  hypothesis: 'A theory',
  refinement: 'What that changes',
  clarify: 'One question',
  result: 'What I think is happening',
  'next-step': 'One move',
};

function Bubble({ message, previous, onReport }: { message: TalkItOutMessage; previous?: TalkItOutMessage; onReport: (id: string) => void }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const isUser = message.speaker === 'user';
  // Tight spacing inside one turn, generous spacing between turns.
  const continuesTurn = previous?.speaker === message.speaker;

  // Rebuilt after a relaunch from the option she chose — shown as her answer, never as words she typed.
  if (message.recalled) {
    return (
      <View style={[styles.row, styles.rowUser, continuesTurn ? styles.rowTight : styles.rowSpaced]}>
        <View style={styles.recalled}>
          <Overline style={styles.stage}>{message.recalled === 'topic' ? 'Your topic' : 'Your answer'}</Overline>
          <AppText variant="body" color={colors.textSecondary}>
            {message.text}
          </AppText>
        </View>
      </View>
    );
  }

  const label = message.stage ? stageLabels[message.stage] : undefined;
  // clarify / next-step are the decisive interaction moments of the
  // conversation, so they carry the clay accent; a theory or a finding stays
  // quiet ink — the label text, not a color, says it is still an inference.
  const emphasized = message.stage === 'clarify' || message.stage === 'next-step';
  const labelColor = emphasized ? colors.accent : colors.textTertiary;

  return (
    <View style={[styles.row, isUser ? styles.rowUser : null, continuesTurn ? styles.rowTight : styles.rowSpaced]}>
      <View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleHerKeys]}>
        {label && (
          <Overline color={labelColor} style={styles.stage}>
            {label}
          </Overline>
        )}

        <AppText variant={emphasized ? 'sectionTitle' : 'body'} color={colors.textPrimary}>
          {message.text}
        </AppText>

        {message.confidence && (
          <View style={styles.confidence}>
            <ConfidenceBadge level={message.confidence} />
          </View>
        )}

        {message.evidence && message.evidence.length > 0 && <WhyThis reasons={message.evidence} style={styles.evidence} />}

        {!isUser && <Button label="Report response" size="sm" variant="ghost"
          accessibilityHint="Report a problem with this Her Keys response" onPress={() => onReport(message.id)} />}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles(({ colors }) => StyleSheet.create({
  container: { flex: 1 },
  messages: { flex: 1 },
  messagesContent: { paddingHorizontal: spacing.xl, paddingTop: spacing.xl, paddingBottom: spacing.xl },
  header: { marginBottom: spacing.xxl },
  row: { flexDirection: 'row' },
  rowUser: { justifyContent: 'flex-end' },
  rowSpaced: { marginTop: spacing.xl },
  rowTight: { marginTop: spacing.sm },
  bubble: { maxWidth: '88%', paddingHorizontal: spacing.lg, paddingVertical: spacing.lg, borderRadius: radius.md },
  bubbleHerKeys: {
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
  },
  bubbleUser: { backgroundColor: colors.accentSoft },
  recalled: { maxWidth: '88%', alignItems: 'flex-end', paddingHorizontal: spacing.lg },
  stage: { marginBottom: spacing.sm },
  confidence: { marginTop: spacing.md },
  evidence: {
    marginTop: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
  },
  thinking: { marginTop: spacing.lg, paddingHorizontal: spacing.sm },
  quickReplies: { flexDirection: 'row', flexWrap: 'wrap', marginTop: spacing.lg, gap: spacing.sm },
  quickReply: { paddingHorizontal: spacing.lg },
  serviceNotice: { marginBottom: spacing.sm },
  retryButton: { alignSelf: 'flex-start', marginTop: spacing.xs },
  composerWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },
  restartRow: { alignItems: 'flex-end', marginBottom: spacing.xs },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  parked: { marginTop: spacing.md },
  parkedActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  input: {
    flex: 1,
    minHeight: sizing.minTouchTarget,
    maxHeight: 110,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.textPrimary,
  },
  disclaimer: { marginTop: spacing.sm },
}));
