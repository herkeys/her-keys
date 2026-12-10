import type { ExternalCalendarEvent } from '../../external/types';
import type { AppState } from '../state';
import { reasonAcrossModules } from './crossModule';
import { readIntent } from './intent';
import { selectLifeContext } from './lifeContext';
import { buildProviderRequest, LIFE_REASONING_SYSTEM_INSTRUCTION, validateProviderAnswer } from './reasoningContract';
import type { ContextPacket, Finding, ReasoningResult, RefMap, Statement, UnknownItem } from './types';

/**
 * LIFE REASONING — the proof-of-concept entry point.
 *
 *   her words ──► deterministic intent ──► bounded context ──► deterministic findings ──► (consented) model explanation
 *                                                                        │                         │ rejected / unavailable
 *                                                                        └──────── deterministic explanation ◄──┘
 *
 * The findings are ALWAYS the deterministic ones; the model can only explain them. Without AI consent the provider is
 * never called and nothing leaves the device. Nothing here writes state: proposals are applied only by
 * `applyApprovedProposal`, and only with her approval.
 */

export interface LifeReasoningProvider {
  /** Returns the model's JSON (already parsed) plus token usage when the provider reports it. */
  complete(request: { system: string; input: Record<string, unknown> }): Promise<{ answer: unknown; usage?: { input?: number; output?: number } }>;
}

export interface ReasonOptions {
  nowMs: number;
  /** Her current, affirmative AI Data Processing consent. Server-side re-verification still applies in any real deployment. */
  aiConsent: boolean;
  provider?: LifeReasoningProvider | null;
  externalEvents?: readonly ExternalCalendarEvent[] | null;
  timeoutMs?: number;
  /** Monotonic clock for latency; defaults to Date.now. */
  clock?: () => number;
}

/** FNV-1a, 32-bit: a fingerprint of the facts, not a security hash. */
function fingerprintOf(packet: ContextPacket): string {
  const text = JSON.stringify({ h: packet.horizon, f: packet.facts.map((f) => [f.ref, f.label, f.date, f.startMinutes, f.endMinutes, f.commitment, f.attributes]), c: packet.capacity });
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Phase III (WP8): her typed message is the one free text a provider still sees (she asked the question). Names Her Keys knows —
 * her children and the people in her household — are replaced locally before it leaves the device. This is NOT anonymisation:
 * other names, diagnoses or details she types are still her words, which is why the consent scope must say so (WP8 doc).
 */
export function redactKnownNames(state: AppState, text: string): string {
  const names = [
    ...state.children.map((c) => ({ name: c.displayName, as: '[child]' })),
    ...state.people.map((p) => ({ name: p.displayName, as: '[person]' })),
  ].filter((n) => n.name.trim().length >= 2).sort((a, b) => b.name.length - a.name.length);
  let out = text;
  for (const { name, as } of names) {
    const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\const UNKNOWN_TEXT: Record<');
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?:'s|’s)?(?![\\p{L}\\p{N}])`, 'giu'), as);
  }
  return out;
}

const UNKNOWN_TEXT: Record<UnknownItem['code'], string> = {
  duration_default: 'How long [REF] takes was never entered, so a 15-minute planning default is used.',
  duration_unknown_origin: 'Where the length of [REF] came from is not recorded.',
  travel_unknown: '[REF] has a location but no travel time entered.',
  meal_prep_unknown: 'How long [REF] takes to prepare is not known.',
  who_is_handling: 'Who is handling [REF] is not recorded.',
  external_calendar_unavailable: 'Your connected calendar was not included, so other commitments may be missing.',
  external_calendar_stale: 'Your connected calendar has not synced for over a day, so its events may have changed.',
  capacity_default: 'Her Keys is using its default day (6 AM–10 PM, 45-minute gaps) because you have not set your own.',
  meal_not_planned: 'No dinner is planned for that day.',
};

function deterministicStatements(packet: ContextPacket, findings: Finding[], unknowns: UnknownItem[]): { headline: string; statements: Statement[] } {
  const cap = packet.capacity;
  const statements: Statement[] = [];
  const firstDay = packet.horizon.start;
  if (packet.objective === 'day_overload' || packet.objective === 'general') {
    statements.push({
      kind: cap.window.userSet.length > 0 ? 'user_preference' : 'confirmed_fact',
      text: `${firstDay}: ${cap.neededMinutes} minutes of planned work against ${cap.availableMinutes} open minutes${cap.window.userSet.length > 0 ? ' in the day you set' : ''}.`,
      refs: [],
      findingId: null,
    });
  }
  for (const f of findings) statements.push({ kind: 'recommendation', text: `${f.basis} ${f.value}`, refs: f.refs, findingId: f.id });
  const seen = new Set<string>();
  for (const u of unknowns) {
    const key = `${u.code}:${u.ref ?? ''}`;
    if (seen.has(key) || statements.length >= 10) continue;
    seen.add(key);
    statements.push({ kind: 'unknown', text: UNKNOWN_TEXT[u.code].replace('[REF]', u.ref ? `[${u.ref}]` : 'it'), refs: u.ref ? [u.ref] : [], findingId: null });
  }
  const tierWord = { open: 'manageable', tight: 'tight', overloaded: 'more than fits' }[cap.tier];
  const headline =
    findings.length === 0
      ? packet.objective === 'month_ahead' || packet.objective === 'week_ahead'
        ? 'Nothing in this period needs a decision from you right now.'
        : `Today looks ${tierWord}, and nothing needs a decision right now.`
      : `${findings.length === 1 ? 'One thing' : `${findings.length} things`} would make ${packet.objective === 'week_ahead' ? 'this week' : packet.objective === 'month_ahead' ? 'this month' : 'today'} easier.`;
  return { headline, statements };
}

export interface LifeReasoningOutput {
  result: ReasoningResult;
  /** Local only — needed to render [refs] and to apply a proposal. Never sent anywhere. */
  refs: RefMap;
  packet: ContextPacket;
  clarifyingQuestion: string | null;
  unnecessaryClarification: boolean;
  providerCalled: boolean;
  usage: { input?: number; output?: number } | null;
}

export async function reasonAboutLife(state: AppState, userText: string, options: ReasonOptions): Promise<LifeReasoningOutput> {
  const clock = options.clock ?? Date.now;
  const started = clock();
  const { packet, refs } = selectLifeContext(state, readIntent(userText, logicalToday(state, options.nowMs)), {
    nowMs: options.nowMs,
    externalEvents: options.externalEvents ?? null,
  });
  const cross = reasonAcrossModules(state, packet, refs);
  const unknowns = dedupeUnknowns([...packet.unknowns, ...cross.unknowns]);
  const fullPacket: ContextPacket = { ...packet, unknowns };
  const fingerprint = fingerprintOf(fullPacket);
  const request = buildProviderRequest(fullPacket, cross.findings, redactKnownNames(state, userText));
  const packetChars = JSON.stringify(request).length + LIFE_REASONING_SYSTEM_INSTRUCTION.length;

  const base = (mode: ReasoningResult['mode'], fallbackReason: ReasoningResult['fallbackReason'], violations: string[], headline: string, statements: Statement[]): ReasoningResult => ({
    mode,
    fallbackReason,
    violations,
    objective: packet.objective,
    horizon: packet.horizon,
    headline,
    statements,
    findings: cross.findings,
    essential: cross.essential,
    flexible: cross.flexible,
    unknowns,
    fingerprint,
    metrics: {
      factsSent: mode === 'contextual_ai' ? packet.facts.length : 0,
      packetChars: mode === 'contextual_ai' ? packetChars : 0,
      estimatedInputTokens: mode === 'contextual_ai' ? Math.ceil(packetChars / 4) : 0,
      latencyMs: Math.max(0, clock() - started),
    },
  });
  const fallback = (reason: ReasoningResult['fallbackReason'], violations: string[] = [], providerCalled = false): LifeReasoningOutput => {
    const d = deterministicStatements(fullPacket, cross.findings, unknowns);
    return { result: base('deterministic', reason, violations, d.headline, d.statements), refs, packet: fullPacket, clarifyingQuestion: null, unnecessaryClarification: false, providerCalled, usage: null };
  };

  if (!options.aiConsent) return fallback('consent_required');
  if (!options.provider) return fallback('no_provider');

  let response: Awaited<ReturnType<LifeReasoningProvider['complete']>>;
  try {
    response = await withTimeout(options.provider.complete({ system: LIFE_REASONING_SYSTEM_INSTRUCTION, input: request }), options.timeoutMs ?? 12_000);
  } catch (error) {
    return fallback(error instanceof TimeoutError ? 'provider_timeout' : 'provider_error', [], true);
  }
  const checked = validateProviderAnswer(response.answer, fullPacket, cross.findings);
  if (!checked.ok) return fallback('contract_violation', checked.violations, true);
  return {
    result: base('contextual_ai', null, [], checked.headline, checked.statements),
    refs,
    packet: fullPacket,
    clarifyingQuestion: checked.clarifyingQuestion,
    unnecessaryClarification: checked.unnecessaryClarification,
    providerCalled: true,
    usage: response.usage ?? null,
  };
}

function logicalToday(state: AppState, nowMs: number): string {
  // Delegates to the household's own timezone, the same way every Today surface does.
  return new Intl.DateTimeFormat('en-CA', { timeZone: state.user.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs));
}

function dedupeUnknowns(items: UnknownItem[]): UnknownItem[] {
  const seen = new Set<string>();
  return items.filter((u) => {
    const key = `${u.code}:${u.ref ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

class TimeoutError extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError('provider_timeout')), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); }
    );
  });
}

/** Render a statement for HER screen: refs become her own words. Runs on-device only. */
export function renderForDevice(text: string, refs: RefMap): string {
  return text.replace(/\[([a-z][0-9]{1,3})\]/g, (whole, ref: string) => refs.localLabels.get(ref) ?? whole);
}

/** A cached answer is stale once the facts behind it change. */
export function isStale(state: AppState, userText: string, nowMs: number, previous: ReasoningResult): boolean {
  const { packet, refs } = selectLifeContext(state, readIntent(userText, logicalToday(state, nowMs)), { nowMs });
  const cross = reasonAcrossModules(state, packet, refs);
  return fingerprintOf({ ...packet, unknowns: dedupeUnknowns([...packet.unknowns, ...cross.unknowns]) }) !== previous.fingerprint;
}
