import type { ExternalCalendarEvent } from '../../external/types';
import { epochMsOf, logicalDateAt, wallClockMinutesAt, type LocalDate } from '../logicalDay';
import type { AppState } from '../state';

/**
 * WP2 calendar commitment normalization. A connected calendar participates in reasoning as READ-ONLY busy time, once:
 *
 *   - never copied into canonical events, never moved, never proposed for change;
 *   - de-duplicated against her own events: a linked external reference (`externalReferences`), or the same start and title
 *     (case and spacing ignored);
 *   - de-duplicated across connected calendars: the same start and title seen in two calendars is one commitment;
 *   - cancelled and "free" (transparent) events are not busy time; all-day events carry no time and are counted, not used;
 *   - an event that runs past midnight is clipped to her logical day (her timezone), as Daily Load clips its own window.
 *
 * Pure and deterministic: the same inputs give the same commitments in the same order (start, then source id).
 */

export interface NormalizedCommitment {
  sourceEventId: string;
  date: LocalDate;
  startMinutes: number;
  endMinutes: number;
  /** Her words; kept on the device for rendering only. */
  title: string;
  hasLocation: boolean;
  lastSyncedAt: string;
}

export interface NormalizationReport {
  commitments: NormalizedCommitment[];
  duplicateOfHerKeys: number;
  duplicateAcrossCalendars: number;
  cancelled: number;
  free: number;
  allDay: number;
  outsideHorizon: number;
}

const normTitle = (title: string): string => title.trim().replace(/\s+/g, ' ').toLowerCase();

export function normalizeExternalCommitments(
  state: Pick<AppState, 'events' | 'externalReferences' | 'user'>,
  external: readonly ExternalCalendarEvent[],
  horizon: { start: LocalDate; end: LocalDate }
): NormalizationReport {
  const tz = state.user.timezone;
  const report: NormalizationReport = { commitments: [], duplicateOfHerKeys: 0, duplicateAcrossCalendars: 0, cancelled: 0, free: 0, allDay: 0, outsideHorizon: 0 };
  const linked = new Set(
    state.externalReferences.filter((r) => r.linked !== null && r.linked.kind === 'event').map((r) => r.externalObjectId)
  );
  const canonical = new Set(
    state.events.filter((e) => e.status === 'active').map((e) => `${epochMsOf(e.startsAt)}|${normTitle(e.title)}`)
  );
  const seen = new Set<string>();

  const ordered = [...external].sort(
    (a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? '') || a.sourceEventId.localeCompare(b.sourceEventId)
  );
  for (const x of ordered) {
    if (x.status === 'cancelled') { report.cancelled += 1; continue; }
    if (x.transparency === 'transparent') { report.free += 1; continue; }
    if (x.startsAt === null || x.endsAt === null) { report.allDay += 1; continue; }
    const start = Date.parse(x.startsAt);
    const end = Date.parse(x.endsAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) { report.allDay += 1; continue; }
    const date = logicalDateAt(start, tz);
    if (date < horizon.start || date > horizon.end) { report.outsideHorizon += 1; continue; }
    const key = `${start}|${normTitle(x.title)}`;
    if (linked.has(x.sourceEventId) || canonical.has(key)) { report.duplicateOfHerKeys += 1; continue; }
    if (seen.has(key)) { report.duplicateAcrossCalendars += 1; continue; }
    seen.add(key);
    report.commitments.push({
      sourceEventId: x.sourceEventId,
      date,
      startMinutes: wallClockMinutesAt(start, tz),
      endMinutes: logicalDateAt(end, tz) === date ? wallClockMinutesAt(end, tz) : 24 * 60,
      title: x.title,
      hasLocation: x.location !== null && x.location.trim() !== '',
      lastSyncedAt: x.lastSyncedAt,
    });
  }
  return report;
}
