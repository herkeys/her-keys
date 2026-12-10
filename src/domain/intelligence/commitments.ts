import type { ExternalCalendarEvent } from '../../external/types';
import { addDays, epochMsOf, logicalDateAt, wallClockMinutesAt, type LocalDate } from '../logicalDay';
import type { AppState } from '../state';

/**
 * WP2 calendar commitment normalization. A connected calendar participates in reasoning as READ-ONLY busy time, once:
 *
 *   - never copied into canonical events, never moved, never proposed for change;
 *   - de-duplicated against her own events: a linked external reference (`externalReferences`), or the same start and title
 *     (case and spacing ignored);
 *   - de-duplicated across connected calendars: the same start and title seen in two calendars is one commitment;
 *   - cancelled and "free" (transparent) events are not busy time; all-day events carry no time and are counted, not used;
 *   - an event that runs past midnight is split into one segment per logical day it touches (Phase III, WP7: it used to be
 *     clipped to its first day, so an overnight shift took no time from the morning it ended in); times are her wall clock in
 *     her timezone, so a daylight-saving day is read as she lives it;
 *   - events not synced for over a day still count, but are reported as stale so the uncertainty can be said out loud.
 *
 * Pure and deterministic: the same inputs give the same commitments in the same order (start, then source id).
 */

export interface NormalizedCommitment {
  sourceEventId: string;
  /** Unique per segment: the source id, plus `@date` for the later days of an event that crosses midnight. */
  segmentKey: string;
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
  /** Busy events whose last sync is older than STALE_AFTER_MS (counted once per event). */
  stale: number;
}

export const STALE_AFTER_MS = 24 * 3_600_000;

const normTitle = (title: string): string => title.trim().replace(/\s+/g, ' ').toLowerCase();

export function normalizeExternalCommitments(
  state: Pick<AppState, 'events' | 'externalReferences' | 'user'>,
  external: readonly ExternalCalendarEvent[],
  horizon: { start: LocalDate; end: LocalDate },
  nowMs: number | null = null
): NormalizationReport {
  const tz = state.user.timezone;
  const report: NormalizationReport = { commitments: [], duplicateOfHerKeys: 0, duplicateAcrossCalendars: 0, cancelled: 0, free: 0, allDay: 0, outsideHorizon: 0, stale: 0 };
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
    const firstDate = logicalDateAt(start, tz);
    const lastDate = logicalDateAt(end - 1, tz);
    if (lastDate < horizon.start || firstDate > horizon.end) { report.outsideHorizon += 1; continue; }
    const key = `${start}|${normTitle(x.title)}`;
    if (linked.has(x.sourceEventId) || canonical.has(key)) { report.duplicateOfHerKeys += 1; continue; }
    if (seen.has(key)) { report.duplicateAcrossCalendars += 1; continue; }
    seen.add(key);
    const synced = Date.parse(x.lastSyncedAt);
    if (nowMs !== null && Number.isFinite(synced) && nowMs - synced > STALE_AFTER_MS) report.stale += 1;
    for (let date = firstDate; date <= lastDate; date = addDays(date, 1)) {
      if (date < horizon.start || date > horizon.end) continue;
      report.commitments.push({
        sourceEventId: x.sourceEventId,
        segmentKey: date === firstDate ? x.sourceEventId : `${x.sourceEventId}@${date}`,
        date,
        startMinutes: date === firstDate ? wallClockMinutesAt(start, tz) : 0,
        endMinutes: date === lastDate ? wallClockMinutesAt(end, tz) || 24 * 60 : 24 * 60,
        title: x.title,
        hasLocation: x.location !== null && x.location.trim() !== '',
        lastSyncedAt: x.lastSyncedAt,
      });
    }
  }
  report.commitments.sort((a, b) => a.date.localeCompare(b.date) || a.startMinutes - b.startMinutes || a.segmentKey.localeCompare(b.segmentKey));
  return report;
}
