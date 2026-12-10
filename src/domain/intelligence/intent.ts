import { addDays, type LocalDate } from '../logicalDay';
import type { Horizon, IntentReading, ReasoningObjective } from './types';

/**
 * DETERMINISTIC INTENT READING.
 *
 * The objective decides what context is retrieved, so it must never depend on the model: a request is read
 * locally first, and only the facts that objective needs are ever selected. The model may later explain or
 * clarify, but it cannot widen the retrieval. Cues are plain lowercase phrases; nothing is inferred from tone.
 */
const normalize = (text: string): string =>
  text.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

const MONTH = [/\bthis month\b/, /\bnext month\b/, /\bnext (?:few|couple of) weeks\b/, /\b30 days\b/, /\bcoming up\b.*\b(?:month|weeks)\b/, /\bdeadlines?\b/, /\brenew(?:al|als)?\b/];
const WEEK = [/\bthis week\b/, /\bnext week\b/, /\bweek ahead\b/, /\bthe week\b/, /\b7 days\b/, /\bweekend\b/];
const TODAY = [/\btoday\b/, /\btonight\b/, /\bthis (?:morning|afternoon|evening)\b/, /\bright now\b/, /\bmy day\b/, /\btomorrow\b/];
const OVERLOAD = [
  /\boverwhelm/, /\btoo much\b/, /\bdrowning\b/, /\bcant (?:do|handle|manage|fit)\b/, /\bso much\b/, /\bswamped\b/, /\bbusy\b/,
  /\bhow (?:do|will|can) i (?:get|fit|make)\b/, /\bwhat can (?:i )?(?:drop|skip|move|let go)\b/, /\bsimplif/, /\bpacked\b/, /\bcrazy\b/,
  /\bhectic\b/, /\bimpossible\b/, /\bstressed\b/, /\bbehind\b/, /\bjuggl/,
];

const first = (patterns: RegExp[], text: string): RegExp | null => patterns.find((p) => p.test(text)) ?? null;

export function horizonFor(objective: ReasoningObjective, today: LocalDate, tomorrowAsked = false): Horizon {
  if (objective === 'month_ahead') return { start: today, end: addDays(today, 29), days: 30 };
  if (objective === 'week_ahead') return { start: today, end: addDays(today, 6), days: 7 };
  const day = tomorrowAsked ? addDays(today, 1) : today;
  return { start: day, end: day, days: 1 };
}

export function readIntent(userText: string, today: LocalDate): IntentReading {
  const text = normalize(userText);
  const tomorrowAsked = /\btomorrow\b/.test(text) && !/\btoday\b/.test(text);

  const month = first(MONTH, text);
  if (month) return { objective: 'month_ahead', horizon: horizonFor('month_ahead', today), cue: `month:${month.source}` };
  const week = first(WEEK, text);
  if (week) return { objective: 'week_ahead', horizon: horizonFor('week_ahead', today), cue: `week:${week.source}` };

  const overload = first(OVERLOAD, text);
  const day = first(TODAY, text);
  if (overload || day) {
    return { objective: 'day_overload', horizon: horizonFor('day_overload', today, tomorrowAsked), cue: `day:${(overload ?? day)!.source}` };
  }
  // Nothing recognisable: look at today only. Defaulting small is the privacy-preserving choice.
  return { objective: 'general', horizon: horizonFor('general', today), cue: 'none' };
}
