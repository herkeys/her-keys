import type { ExternalCalendarEvent } from '../../../external/types';
import { horizonFor } from '../../../domain/intelligence/intent';
import { selectLifeContext } from '../../../domain/intelligence/lifeContext';
import { reasonAcrossModules } from '../../../domain/intelligence/crossModule';
import { renderForDevice } from '../../../domain/intelligence/lifeReasoning';
import type { Finding, FindingCode, RefMap, Severity } from '../../../domain/intelligence/types';
import type { AppState } from '../../../domain/state';
import type { LocalDate } from '../../../domain/logicalDay';

/**
 * Life Intelligence (EXPERIMENTAL, Phase II WP5): the ONE shared presentation of cross-module findings, used by Today and by
 * Talk It Out. Deterministic and on-device: it calls no model, sends nothing and changes nothing. Today never waits on AI.
 *
 * De-duplication (OD-LI-05):
 *  - Today already speaks for TODAY's load through the Daily Load decision, so an overlap, a tight change-over or capacity
 *    pressure that is only about today is left to it.
 *  - Whatever One Move already asks her to do is not repeated.
 *  - A deadline that is part of a bunched cluster is said once, as the cluster.
 *  - At most three, essential first; the rest are counted, never hidden silently.
 */

export const MAX_INSIGHTS = 3;

const TODAY_OWNED: ReadonlySet<FindingCode> = new Set(['fixed_overlap', 'transition_too_tight', 'capacity_pressure']);
const RANK: Record<Severity, number> = { essential: 0, important: 1, helpful: 2 };

export const FINDING_TITLES: Record<FindingCode, string> = {
  fixed_overlap: 'Two fixed plans overlap',
  child_coverage_gap: 'A child’s plan has no one on it',
  delegation_unconfirmed: 'Still waiting on an answer',
  transition_too_tight: 'A tight change-over',
  capacity_pressure: 'More is planned than fits',
  meal_on_heavy_day: 'A big dinner on a full day',
  dinner_unplanned_on_heavy_day: 'No dinner plan on a full day',
  deadline_unplanned: 'A deadline with no time set aside',
  admin_renewal_unplanned: 'A renewal is coming up',
  dependency_unresolved: 'One thing is waiting on another',
  external_calendar_conflict: 'Your other calendar overlaps',
  deadline_cluster: 'Deadlines are bunching up',
  day_nearly_full: 'The day is nearly full',
};

export interface LifeInsight {
  key: string;
  code: FindingCode;
  severity: Severity;
  title: string;
  /** The deterministic reason, in her own words (refs rendered on the device). */
  text: string;
  /** What acting on it would do for her. */
  why: string;
}

export interface LifeInsightsSection {
  surface: 'today' | 'talk';
  heading: string;
  items: LifeInsight[];
  moreCount: number;
}

export interface LifeInsightsOptions {
  surface: 'today' | 'talk';
  /** `${kind}:${id}` of the item One Move already names, so it is not said twice. */
  oneMoveKey?: string | null;
  /** Events the app already fetched from a connected calendar (read-only). Without them the card says nothing about other calendars. */
  externalEvents?: readonly ExternalCalendarEvent[] | null;
}

function datesOf(f: Finding, packetFacts: ReadonlyArray<{ ref: string; date: string | null }>): string[] {
  return f.refs.map((r) => packetFacts.find((x) => x.ref === r)?.date ?? null).filter((d): d is string => d !== null);
}

/** `today` is the household's logical day, exactly as Today computes it (passed in, never recomputed here). */
export function lifeInsightsFor(state: AppState, nowMs: number, today: LocalDate, options: LifeInsightsOptions): LifeInsightsSection | null {
  const intent = { objective: 'week_ahead' as const, horizon: horizonFor('week_ahead', today), cue: `surface:${options.surface}` };
  const { packet, refs } = selectLifeContext(state, intent, { nowMs, externalEvents: options.externalEvents ?? null });
  const { findings } = reasonAcrossModules(state, packet, refs);

  const clustered = new Set(findings.filter((f) => f.code === 'deadline_cluster').flatMap((f) => f.refs));
  const kept = findings.filter((f) => {
    if (f.code === 'deadline_unplanned' && f.refs.some((r) => clustered.has(r))) return false;
    if (options.surface === 'today' && TODAY_OWNED.has(f.code)) {
      const dates = datesOf(f, packet.facts);
      if (dates.length > 0 && dates.every((d) => d === today)) return false;
    }
    if (options.oneMoveKey && f.refs.some((r) => canonicalKey(refs, r) === options.oneMoveKey)) return false;
    return true;
  });
  if (kept.length === 0) return null;

  const ordered = [...kept].sort((a, b) => RANK[a.severity] - RANK[b.severity]);
  const items = ordered.slice(0, MAX_INSIGHTS).map((f) => ({
    key: f.id,
    code: f.code,
    severity: f.severity,
    title: FINDING_TITLES[f.code],
    text: renderForDevice(f.basis, refs),
    why: renderForDevice(f.value, refs),
  }));
  return {
    surface: options.surface,
    heading: options.surface === 'today' ? 'Across your week' : 'Looking across your week',
    items,
    moreCount: ordered.length - items.length,
  };
}

function canonicalKey(refs: RefMap, ref: string): string | null {
  const c = refs.toCanonical.get(ref);
  return c ? `${c.kind}:${c.id}` : null;
}
