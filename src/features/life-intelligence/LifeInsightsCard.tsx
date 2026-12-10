import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { lifeIntelligenceEnabled } from '../../config/lifeIntelligence';
import { resolveDataMode } from '../../config/dataMode';
import { AppText, Card } from '../../design/components';
import { spacing } from '../../design/tokens';
import { createThemedStyles, useTheme } from '../../design/theme';
import { useHouseholdState } from '../../store/AppStateProvider';
import { lifeInsightsFor, type LifeInsight, type LifeInsightsSection } from './model/lifeInsightsView';

// Read by their full names so Expo inlines them at build time. Off unless "1" AND the fictional demo household (OD-LI-05).
const configuredFlag = process.env.EXPO_PUBLIC_HERKEYS_LIFE_INTELLIGENCE;
const configuredMode = process.env.EXPO_PUBLIC_HERKEYS_DATA_MODE;
export const LIFE_INTELLIGENCE_ON = lifeIntelligenceEnabled(resolveDataMode(configuredMode, typeof __DEV__ !== 'undefined' && __DEV__), configuredFlag);

/**
 * Life Intelligence (EXPERIMENTAL): what Her Keys notices across her week, from her own records, on her device. It explains;
 * it has no buttons that change anything (every change still goes through the existing approval paths). With the experiment
 * off — the default, and always in a real household — this renders nothing and calls nothing.
 */
export function TodayLifeInsights({ oneMoveKey }: { oneMoveKey: string | null }) {
  if (!LIFE_INTELLIGENCE_ON) return null;
  return <LiveInsights surface="today" oneMoveKey={oneMoveKey} />;
}

export function TalkItOutLifeInsights() {
  if (!LIFE_INTELLIGENCE_ON) return null;
  return <LiveInsights surface="talk" oneMoveKey={null} />;
}

function LiveInsights({ surface, oneMoveKey }: { surface: 'today' | 'talk'; oneMoveKey: string | null }) {
  const { state, today } = useHouseholdState();
  const section = useMemo(() => lifeInsightsFor(state, Date.now(), today, { surface, oneMoveKey }), [state, today, surface, oneMoveKey]);
  return section ? <LifeInsightsCard section={section} /> : null;
}

/** Pure presentation of one section; exported for render tests. */
export function LifeInsightsCard({ section }: { section: LifeInsightsSection }) {
  const { color } = useTheme();
  const styles = useStyles();
  return (
    <Card tone="surface">
      <View accessibilityRole="header">
        <AppText variant="bodyStrong">{section.heading}</AppText>
      </View>
      <AppText variant="metadata" color={color.text.muted} style={styles.note}>
        From your own plans. Nothing here changes on its own.
      </AppText>
      <View style={styles.list}>
        {section.items.map((item) => (
          <InsightRow key={item.key} item={item} />
        ))}
      </View>
      {section.moreCount > 0 ? (
        <AppText variant="metadata" color={color.text.muted} style={styles.more}>
          {`and ${section.moreCount} more`}
        </AppText>
      ) : null}
    </Card>
  );
}

function InsightRow({ item }: { item: LifeInsight }) {
  const { color } = useTheme();
  const styles = useStyles();
  return (
    <View accessible accessibilityLabel={`${item.title}. ${item.text} ${item.why}`} style={styles.row}>
      <AppText variant="body">{item.title}</AppText>
      <AppText variant="metadata" color={color.text.muted}>
        {item.text}
      </AppText>
      <AppText variant="metadata" color={color.text.muted}>
        {item.why}
      </AppText>
    </View>
  );
}

const useStyles = createThemedStyles(() =>
  StyleSheet.create({
    note: { marginTop: spacing.xs },
    list: { marginTop: spacing.md, gap: spacing.md },
    row: { gap: spacing.xs },
    more: { marginTop: spacing.md },
  })
);
