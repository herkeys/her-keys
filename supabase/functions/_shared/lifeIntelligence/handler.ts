// Life Intelligence (EXPERIMENTAL; Phase II WP3, hardened in Phase III WP8): the server handler for household-context reasoning.
// ERASABLE TypeScript, ports injected: Deno wires real auth/consent/provider in herkeys-life-reasoning/index.ts; Node tests inject fakes.
//
// Order, each step failing CLOSED before the next:
//   1. EXPERIMENTAL GATE (OD-LI-01, OD-LI-05): `synthetic_evaluation` mode AND an allow-listed synthetic account; otherwise refused
//      before consent or body is read.
//   2. CONSENT: the account's latest AI-processing receipt must be the current policy and granted. Withdrawal wins.
//   3. SPEND CONTROLS (WP8): no ceiling and no prices configured means no call — the spending limit must be ENFORCEABLE, not hoped for.
//   4. BOUNDED BODY (WP8): the body is read with a byte cap; an oversized body is refused while streaming, before any parsing.
//   5. REGISTERED SYNTHETIC CONTENT (WP8): an allow-listed account is not proof that the CONTENT is fictional. The SHA-256 of the
//      exact body must be one of the registered digests of the fictional evaluation set (generated from the repository's datasets).
//   6. STRICT REQUEST: `parseReasoningRequest` re-validates every field; labels must be the fixed generic vocabulary.
//   7. PROVIDER, under an atomic budget reservation (calls per account, calls in total, worst-case spend), a hard deadline enforced
//      HERE as well as in the adapter, and exceptions caught. The adapter may retry once, so a request reserves two calls.
//   8. HOSTILE ANSWER (`validateAnswer`). One violation rejects all of it.
// Nothing is stored. Logs carry booleans, counts, latency and token numbers only — never her words, labels or the answer.
import { ANSWER_JSON_SCHEMA, MAX_REQUEST_BYTES, SYSTEM_INSTRUCTION, parseReasoningRequest, validateAnswer } from './contract.ts';

export const PROVIDER_DEADLINE_MS = 12_000;
/** The handler's own backstop: the adapter's deadline plus a small margin for its last response read. */
export const HANDLER_DEADLINE_MS = PROVIDER_DEADLINE_MS + 500;
export const EXPERIMENT_MODE = 'synthetic_evaluation';
export const MAX_OUTPUT_TOKENS = 2200;
/** The Gemini adapter retries a failed attempt once; each request therefore reserves two billable calls. */
export const CALLS_PER_REQUEST = 2;

export type ProviderResult =
  | { ok: true; text: string; tokens: { input: number | null; output: number | null } }
  | { ok: false; kind: 'timeout' | 'rate_limited' | 'unavailable' | 'not_configured' };

export interface ReasoningProvider {
  configured(): boolean;
  extract(input: { system: string; user: string; schema: object; deadlineMs: number }): Promise<ProviderResult>;
}

export type ConsentState = 'granted' | 'not_granted' | 'unreadable';

export interface SpendControls {
  ceilingUsd: number;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
}

/**
 * Reservation-based evaluation budget. `reserve` must check and increment in one synchronous step (no await in between), so
 * concurrent requests cannot both pass a check that only one of them fits.
 */
export interface EvaluationBudget {
  reserve(accountId: string, calls: number, worstCaseUsd: number): boolean;
  settle(accountId: string, reservedUsd: number, actualUsd: number): void;
}

export class BodyTooLarge extends Error {}

export interface LifeReasoningDeps {
  mode: string | null;
  syntheticAccounts: ReadonlySet<string>;
  /** SHA-256 (hex) of every registered fictional evaluation request body. Empty set: nothing is accepted. */
  syntheticDigests: ReadonlySet<string>;
  consent(accountId: string): Promise<ConsentState>;
  provider: ReasoningProvider;
  budget: EvaluationBudget;
  spend: SpendControls | null;
  nowMs(): number;
  log(event: Record<string, unknown>): void;
  newRequestId(): string;
  /** Tests only: shorten the handler's backstop deadline. Production uses HANDLER_DEADLINE_MS. */
  deadlineMs?: number;
}

export interface LifeReasoningResponse {
  status: number;
  body: Record<string, unknown>;
}

const unavailable = (status: number, reason: string, requestId: string): LifeReasoningResponse => ({ status, body: { status: 'unavailable', reason, requestId } });

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const usd = (s: SpendControls, input: number, output: number) => (input * s.inputUsdPerMTok + output * s.outputUsdPerMTok) / 1e6;

export function spendControlsFrom(ceiling: string | undefined, inPrice: string | undefined, outPrice: string | undefined): SpendControls | null {
  const [c, i, o] = [ceiling, inPrice, outPrice].map((v) => (v === undefined || v.trim() === '' ? NaN : Number(v)));
  return [c, i, o].every((n) => Number.isFinite(n) && n > 0) ? { ceilingUsd: c, inputUsdPerMTok: i, outputUsdPerMTok: o } : null;
}

/** In-memory budget for one instance: calls per account per UTC day, calls in total per day, and worst-case spend. */
export function createMemoryBudget(
  limits: { maxCallsPerAccountPerDay: number; maxCallsTotalPerDay: number; ceilingUsd: number },
  nowMs: () => number = Date.now
): EvaluationBudget & { snapshot(): { calls: number; spentUsd: number } } {
  const perAccount = new Map<string, number>();
  let day = '';
  let total = 0;
  let spentUsd = 0;
  const roll = () => {
    const today = new Date(nowMs()).toISOString().slice(0, 10);
    if (today !== day) { day = today; perAccount.clear(); total = 0; } // calls reset daily; spend never resets within a process
  };
  return {
    reserve(accountId, calls, worstCaseUsd) {
      roll();
      const mine = perAccount.get(accountId) ?? 0;
      if (mine + calls > limits.maxCallsPerAccountPerDay || total + calls > limits.maxCallsTotalPerDay || spentUsd + worstCaseUsd > limits.ceilingUsd) return false;
      perAccount.set(accountId, mine + calls);
      total += calls;
      spentUsd += worstCaseUsd;
      return true;
    },
    settle(_accountId, reservedUsd, actualUsd) {
      spentUsd += Math.min(actualUsd, reservedUsd) - reservedUsd;
    },
    snapshot: () => ({ calls: total, spentUsd }),
  };
}

/** Read a request body without ever holding more than `maxBytes` + one chunk: refused by declared length, then while streaming. */
export async function readBounded(req: Request, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get('content-length') ?? 'NaN');
  if (Number.isFinite(declared) && declared > maxBytes) throw new BodyTooLarge();
  if (req.body === null) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { await reader.cancel(); throw new BodyTooLarge(); }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder('utf-8', { fatal: true }).decode(all);
}

async function withDeadline(work: Promise<ProviderResult>, ms: number): Promise<ProviderResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<ProviderResult>((resolve) => { timer = setTimeout(() => resolve({ ok: false, kind: 'timeout' }), ms); });
  try {
    return await Promise.race([work.catch((): ProviderResult => ({ ok: false, kind: 'unavailable' })), late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function handleLifeReasoning(deps: LifeReasoningDeps, accountId: string, readBody: (maxBytes: number) => Promise<string>): Promise<LifeReasoningResponse> {
  const requestId = deps.newRequestId();
  const started = deps.nowMs();
  const log = (event: Record<string, unknown>) => deps.log({ op: 'life_reasoning', requestId, latencyMs: deps.nowMs() - started, ...event });

  if (deps.mode !== EXPERIMENT_MODE || !deps.syntheticAccounts.has(accountId)) {
    log({ outcome: 'not_enabled', providerInvoked: false });
    return unavailable(403, 'life_intelligence_not_enabled', requestId);
  }

  let consent: ConsentState;
  try {
    consent = await deps.consent(accountId);
  } catch {
    consent = 'unreadable';
  }
  if (consent !== 'granted') {
    log({ outcome: 'consent_required', providerInvoked: false });
    return unavailable(403, 'ai_processing_consent_required', requestId);
  }

  if (deps.spend === null) {
    log({ outcome: 'spend_controls_not_configured', providerInvoked: false });
    return unavailable(503, 'spend_controls_not_configured', requestId);
  }

  let text: string;
  try {
    text = await readBody(MAX_REQUEST_BYTES);
  } catch (error) {
    if (error instanceof BodyTooLarge) {
      log({ outcome: 'too_large', providerInvoked: false });
      return { status: 413, body: { status: 'invalid_request', reason: 'too_large', requestId } };
    }
    return { status: 400, body: { status: 'invalid_request', reason: 'unreadable', requestId } };
  }
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > MAX_REQUEST_BYTES) return { status: 413, body: { status: 'invalid_request', reason: 'too_large', requestId } };

  if (!deps.syntheticDigests.has(await sha256Hex(text))) {
    log({ outcome: 'unregistered_content', providerInvoked: false });
    return unavailable(403, 'not_registered_synthetic_content', requestId);
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { status: 400, body: { status: 'invalid_request', reason: 'not_json', requestId } };
  }
  const parsed = parseReasoningRequest(body, bytes);
  if (!parsed.ok) {
    log({ outcome: 'invalid_request', violations: parsed.violations, providerInvoked: false });
    return { status: 400, body: { status: 'invalid_request', violations: parsed.violations, requestId } };
  }

  if (!deps.provider.configured()) {
    log({ outcome: 'not_configured', providerInvoked: false });
    return unavailable(503, 'ai_service_not_configured', requestId);
  }
  const user = JSON.stringify(body);
  const inputEstimate = Math.ceil((user.length + SYSTEM_INSTRUCTION.length + JSON.stringify(ANSWER_JSON_SCHEMA).length) / 3);
  const worstCaseUsd = CALLS_PER_REQUEST * usd(deps.spend, inputEstimate, MAX_OUTPUT_TOKENS);
  if (!deps.budget.reserve(accountId, CALLS_PER_REQUEST, worstCaseUsd)) {
    log({ outcome: 'budget_exhausted', providerInvoked: false });
    return unavailable(429, 'evaluation_budget_exhausted', requestId);
  }

  let work: Promise<ProviderResult>;
  try {
    work = deps.provider.extract({ system: SYSTEM_INSTRUCTION, user, schema: ANSWER_JSON_SCHEMA, deadlineMs: PROVIDER_DEADLINE_MS });
  } catch {
    work = Promise.resolve({ ok: false, kind: 'unavailable' });
  }
  const result = await withDeadline(work, deps.deadlineMs ?? HANDLER_DEADLINE_MS);
  // Unknown token counts settle at the worst case: the ceiling never relies on a number the provider did not give.
  const actual = result.ok && result.tokens.input !== null && result.tokens.output !== null ? usd(deps.spend, result.tokens.input, result.tokens.output) : worstCaseUsd;
  deps.budget.settle(accountId, worstCaseUsd, actual);
  if (!result.ok) {
    log({ outcome: `provider_${result.kind}`, providerInvoked: true });
    return unavailable(result.kind === 'timeout' ? 504 : 503, `ai_service_${result.kind}`, requestId);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(result.text);
  } catch {
    raw = null;
  }
  const checked = validateAnswer(raw, body as Record<string, unknown>);
  if (!checked.ok) {
    log({ outcome: 'answer_rejected', violations: checked.violations, providerInvoked: true, tokens: result.tokens });
    return unavailable(502, 'ai_response_invalid', requestId);
  }
  log({ outcome: 'ok', providerInvoked: true, tokens: result.tokens, classes: parsed.classes, unnecessaryClarification: checked.unnecessaryClarification });
  return { status: 200, body: { status: 'ok', answer: checked.answer, requestId, meta: { tokens: result.tokens, latencyMs: deps.nowMs() - started } } };
}
