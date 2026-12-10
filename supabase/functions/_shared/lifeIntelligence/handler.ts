// Life Intelligence (EXPERIMENTAL, Phase II WP3): the server handler for household-context reasoning.
// ERASABLE TypeScript, ports injected: Deno wires real auth/consent/provider in herkeys-life-reasoning/index.ts; Node tests inject fakes.
//
// Order, each step failing CLOSED before the next:
//   1. EXPERIMENTAL GATE (OD-LI-01, OD-LI-05 cond. 9/10): the deployment must be in `synthetic_evaluation` mode AND the verified
//      account must be on the synthetic-evaluation allow-list. Every other account is refused before its body is even read, so no
//      real household context can reach a model through this pipeline, whatever a client sends.
//   2. CONSENT (cond. 8): the account's latest AI-processing receipt must be the current policy and granted. Withdrawal wins.
//   3. STRICT REQUEST (cond. 6): `parseReasoningRequest` re-validates every field, type, length and classification.
//   4. PROVIDER, with a hard deadline and spending ceilings (OD-LI-04 cond. 7). Unconfigured, busy or slow: the device falls back.
//   5. HOSTILE ANSWER (`validateAnswer`). One violation rejects all of it.
// Nothing is stored. Logs carry booleans, counts, latency and token numbers only — never her words, labels or the answer (cond. 11).

import { ANSWER_JSON_SCHEMA, SYSTEM_INSTRUCTION, parseReasoningRequest, validateAnswer } from './contract.ts';

export const PROVIDER_DEADLINE_MS = 12_000;
export const EXPERIMENT_MODE = 'synthetic_evaluation';

export type ProviderResult =
  | { ok: true; text: string; tokens: { input: number | null; output: number | null } }
  | { ok: false; kind: 'timeout' | 'rate_limited' | 'unavailable' | 'not_configured' };

export interface ReasoningProvider {
  configured(): boolean;
  extract(input: { system: string; user: string; schema: object; deadlineMs: number }): Promise<ProviderResult>;
}

export type ConsentState = 'granted' | 'not_granted' | 'unreadable';

export interface LifeReasoningDeps {
  /** `LIFE_INTELLIGENCE_MODE`. Anything but `synthetic_evaluation` disables the endpoint. */
  mode: string | null;
  /** `LIFE_INTELLIGENCE_SYNTHETIC_ACCOUNT_IDS`: verified account ids of fictional evaluation households. */
  syntheticAccounts: ReadonlySet<string>;
  consent(accountId: string): Promise<ConsentState>;
  provider: ReasoningProvider;
  /** Per-account request ceiling for the current UTC day; `count` is read-only, `record` is called only for a provider call. */
  budget: { count(accountId: string): Promise<number>; record(accountId: string): Promise<void>; maxPerDay: number };
  nowMs(): number;
  log(event: Record<string, unknown>): void;
  newRequestId(): string;
}

export interface LifeReasoningResponse {
  status: number;
  body: Record<string, unknown>;
}

const unavailable = (status: number, reason: string, requestId: string): LifeReasoningResponse => ({ status, body: { status: 'unavailable', reason, requestId } });

export async function handleLifeReasoning(deps: LifeReasoningDeps, accountId: string, readBody: () => Promise<string>): Promise<LifeReasoningResponse> {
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

  let text: string;
  try {
    text = await readBody();
  } catch {
    return { status: 400, body: { status: 'invalid_request', reason: 'unreadable', requestId } };
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { status: 400, body: { status: 'invalid_request', reason: 'not_json', requestId } };
  }
  const parsed = parseReasoningRequest(body, new TextEncoder().encode(text).length);
  if (!parsed.ok) {
    log({ outcome: 'invalid_request', violations: parsed.violations, providerInvoked: false });
    return { status: 400, body: { status: 'invalid_request', violations: parsed.violations, requestId } };
  }

  if (!deps.provider.configured()) {
    log({ outcome: 'not_configured', providerInvoked: false });
    return unavailable(503, 'ai_service_not_configured', requestId);
  }
  if ((await deps.budget.count(accountId)) >= deps.budget.maxPerDay) {
    log({ outcome: 'budget_exhausted', providerInvoked: false });
    return unavailable(429, 'evaluation_budget_exhausted', requestId);
  }

  await deps.budget.record(accountId);
  const result = await deps.provider.extract({ system: SYSTEM_INSTRUCTION, user: JSON.stringify(body), schema: ANSWER_JSON_SCHEMA, deadlineMs: PROVIDER_DEADLINE_MS });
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
