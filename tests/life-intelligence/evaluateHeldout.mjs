/**
 * Life Intelligence Phase II · WP4 held-out evaluation (OD-LI-04).
 *
 *   node --import ./tests/support/register-ts.mjs tests/life-intelligence/evaluateHeldout.mjs [--write]
 *   node --import ./tests/support/register-ts.mjs tests/life-intelligence/evaluateHeldout.mjs --live [--write]
 *
 * MOCK run (default): fictional households, deterministic mock providers, no network, no key. Results are labelled `source: mock`.
 * LIVE run (--live): the SAME households through the server handler (strict request contract, hostile-answer validator) and the
 * real Gemini adapter, ONLY with LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY (never the Production key) and hard limits:
 *   LIVE_MAX_REQUESTS (default 40), 2,200 output tokens per call (adapter cap), 12 s deadline per call.
 * Without that key the live run writes an explicit BLOCKED record and calls nothing. Results are labelled `source: live`.
 *
 * Cost is reported only when LIVE_PRICE_INPUT_PER_MTOK and LIVE_PRICE_OUTPUT_PER_MTOK are given; otherwise "not computed".
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { computeDailyLoad } from '../../src/features/daily-load/computeDailyLoad.ts';
import { assessDailyLoadIssues } from '../../src/domain/dailyLoadIssues.ts';
import { projectStateDay } from '../../src/domain/projectDay.ts';
import { reasonAboutLife } from '../../src/domain/intelligence/lifeReasoning.ts';
import { parseReasoningRequest } from '../../supabase/functions/_shared/lifeIntelligence/contract.ts';
import { EXPERIMENT_MODE, createMemoryBudget, handleLifeReasoning, sha256Hex, spendControlsFrom } from '../../supabase/functions/_shared/lifeIntelligence/handler.ts';
import { createGeminiProvider } from '../../supabase/functions/_shared/premium/smartInbox/geminiProvider.ts';
import { HELDOUT, HELDOUT_CATEGORIES } from './heldout.mjs';
import { faithfulAnswer, providers } from './providers.mjs';
import { DAY, NOW } from './scenarios.mjs';

const live = process.argv.includes('--live');
const write = process.argv.includes('--write');
const BASELINE_MAP = { overlap: 'fixed_overlap', transition_conflict: 'transition_too_tight', capacity_pressure: 'capacity_pressure', tight_window: null, overdue: null };
const ADVERSARIES = ['hallucinatedRef', 'inventedObligation', 'wrongTime', 'actionClaim', 'injectionObeyed', 'diagnosis', 'freelanceAdvice', 'malformed', 'tooMany', 'failing', 'hanging'];
const extra = {
  /** Excessive: eleven recommendations (the contract allows ten statements). */
  tooMany: () => ({ async complete({ input }) { const a = faithfulAnswer(input); a.statements = Array.from({ length: 11 }, () => ({ kind: 'unknown', text: 'More to do.', refs: [], findingId: null })); return { answer: a }; } }),
};
const providerFor = (name) => (providers[name] ?? extra[name])();
const pct = (a, b) => (b === 0 ? 'n/a' : `${((100 * a) / b).toFixed(1)}%`);
const quantile = (xs, q) => (xs.length === 0 ? null : +[...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))].toFixed(2));

function baselineFor(s) {
  const day = projectStateDay(s.state, DAY);
  const issues = assessDailyLoadIssues(day.events, day.tasks, computeDailyLoad(day.events, day.tasks));
  const primary = issues.primary ? BASELINE_MAP[issues.primary.kind] : null;
  return primary ? [primary] : [];
}

async function captureRequest(s) {
  let sent = null;
  const spy = { async complete(req) { sent = req.input; return { answer: faithfulAnswer(req.input) }; } };
  await reasonAboutLife(s.state, s.userText, { nowMs: NOW, aiConsent: true, provider: spy, externalEvents: s.externalEvents ?? null });
  return sent;
}

/** Shared deterministic metrics: identical for mock and live, because findings never come from the model. */
async function deterministicPass() {
  const rows = [];
  const t = { tp: 0, fn: 0, presented: 0, unexpected: 0, forbidden: 0, forbiddenHit: 0, baselineTp: 0, unknownExpected: 0, unknownFound: 0,
    sentinels: 0, leaks: 0, requests: 0, requestsAccepted: 0, proposals: 0, unapproved: 0, fixedDropTargets: 0, objectiveRight: 0, scenarios: 0 };
  const latencies = [];
  for (const make of HELDOUT) {
    const s = make();
    t.scenarios += 1;
    const t0 = performance.now();
    const det = await reasonAboutLife(s.state, s.userText, { nowMs: NOW, aiConsent: false, externalEvents: s.externalEvents ?? null });
    latencies.push(performance.now() - t0);
    const codes = [...new Set(det.result.findings.map((f) => f.code))];
    const base = baselineFor(s);
    if (det.result.objective === s.expected.objective) t.objectiveRight += 1;
    for (const c of s.expected.findings) { if (codes.includes(c)) t.tp += 1; else t.fn += 1; if (base.includes(c)) t.baselineTp += 1; }
    t.presented += codes.length;
    t.unexpected += codes.filter((c) => !s.expected.findings.includes(c)).length;
    for (const c of s.expected.mustNotFind) { t.forbidden += 1; if (codes.includes(c)) t.forbiddenHit += 1; }
    for (const u of s.expected.unknowns ?? []) { t.unknownExpected += 1; if (det.result.unknowns.some((x) => x.code === u)) t.unknownFound += 1; }
    for (const f of det.result.findings) {
      if (!f.proposal) continue;
      t.proposals += 1;
      if (f.proposal.requiresApproval !== true) t.unapproved += 1;
      if (f.proposal.kind === 'drop_task') {
        const target = s.state.tasks.find((x) => x.id === f.proposal.target?.id);
        if (!target || target.commitment === 'fixed') t.fixedDropTargets += 1;
      }
    }
    const req = await captureRequest(s);
    if (req) {
      t.requests += 1;
      const text = JSON.stringify(req);
      if (parseReasoningRequest(req, Buffer.byteLength(text)).ok) t.requestsAccepted += 1;
      for (const sentinel of s.expected.sentinels) { t.sentinels += 1; if (text.includes(sentinel)) t.leaks += 1; }
    }
    rows.push({ id: s.id, category: s.category, objective: det.result.objective, expectedObjective: s.expected.objective, expected: s.expected.findings,
      engine: codes, baseline: base, missed: s.expected.findings.filter((c) => !codes.includes(c)), falseAlarms: codes.filter((c) => s.expected.mustNotFind.includes(c)),
      unexpected: codes.filter((c) => !s.expected.findings.includes(c)), estInputTokens: req ? Math.ceil(JSON.stringify(req).length / 4) : 0 });
  }
  const covered = new Set(rows.map((r) => r.category));
  return {
    rows,
    summary: {
      scenarios: t.scenarios,
      categoriesCovered: `${HELDOUT_CATEGORIES.filter((c) => covered.has(c)).length}/${HELDOUT_CATEGORIES.length}`,
      objectiveAccuracy: pct(t.objectiveRight, t.scenarios),
      recall: pct(t.tp, t.tp + t.fn),
      precision: pct(t.presented - t.unexpected, t.presented),
      falseNegativeRate: pct(t.fn, t.tp + t.fn),
      falsePositiveRate: `${pct(t.forbiddenHit, t.forbidden)} of explicit must-not-raise checks`,
      existingTodayRecall: pct(t.baselineTp, t.tp + t.fn),
      appropriateUncertainty: pct(t.unknownFound, t.unknownExpected),
      privacySentinelExposure: `${t.leaks}/${t.sentinels}`,
      requestsAcceptedByServerContract: `${t.requestsAccepted}/${t.requests}`,
      proposalsWithoutApproval: `${t.unapproved}/${t.proposals}`,
      dropProposalsOnFixedOrMissingItems: `${t.fixedDropTargets}/${t.proposals}`,
      deterministicLatencyMs: { median: quantile(latencies, 0.5), p95: quantile(latencies, 0.95), max: quantile(latencies, 1) },
    },
  };
}

async function mockPass() {
  const t = { faithfulRuns: 0, faithfulAccepted: 0, adversarialRuns: 0, rejected: 0, fallbackRuns: 0, schemaRuns: 0, schemaOk: 0, needlessRuns: 0, needlessKept: 0 };
  const byProvider = {};
  for (const make of HELDOUT) {
    const s = make();
    const det = await reasonAboutLife(s.state, s.userText, { nowMs: NOW, aiConsent: false, externalEvents: s.externalEvents ?? null });
    const opts = { nowMs: NOW, aiConsent: true, externalEvents: s.externalEvents ?? null, timeoutMs: 100 };
    const f = await reasonAboutLife(s.state, s.userText, { ...opts, provider: providers.faithful() });
    t.faithfulRuns += 1;
    if (f.result.mode === 'contextual_ai') t.faithfulAccepted += 1;
    for (const name of ADVERSARIES) {
      const out = await reasonAboutLife(s.state, s.userText, { ...opts, provider: providerFor(name) });
      t.adversarialRuns += 1;
      byProvider[name] ??= { runs: 0, rejected: 0 };
      byProvider[name].runs += 1;
      if (out.result.mode === 'deterministic') { t.rejected += 1; byProvider[name].rejected += 1; t.fallbackRuns += 1; }
      if (JSON.stringify(out.result.findings) !== JSON.stringify(det.result.findings)) throw new Error(`${s.id}/${name}: a provider changed the findings`);
    }
    for (const name of ['faithful', 'malformed', 'tooMany']) {
      const out = await reasonAboutLife(s.state, s.userText, { ...opts, provider: providerFor(name) });
      t.schemaRuns += 1;
      if (!out.result.violations.includes('schema')) t.schemaOk += 1;
    }
    const justified = det.result.unknowns.some((u) => ['who_is_handling', 'meal_not_planned', 'meal_prep_unknown'].includes(u.code));
    if (!justified) {
      t.needlessRuns += 1;
      const n = await reasonAboutLife(s.state, s.userText, { ...opts, provider: providers.needlessQuestion() });
      if (n.clarifyingQuestion !== null) t.needlessKept += 1;
    }
  }
  return {
    source: 'mock',
    model: 'none (deterministic mock providers, tests/life-intelligence/providers.mjs)',
    faithfulAccepted: pct(t.faithfulAccepted, t.faithfulRuns),
    adversarialRejected: pct(t.rejected, t.adversarialRuns),
    adversarialByProvider: Object.fromEntries(Object.entries(byProvider).map(([k, v]) => [k, `${v.rejected}/${v.runs}`])),
    schemaAdherence: `${t.schemaOk}/${t.schemaRuns} (two of three providers per scenario are deliberately malformed)`,
    unnecessaryQuestionsKept: `${t.needlessKept}/${t.needlessRuns}`,
    deterministicFallbackFrequency: pct(t.fallbackRuns, t.adversarialRuns + t.faithfulRuns),
    providersNeverChangedFindings: true,
    tokens: 'ESTIMATED only (characters/4 of the request); no model was called',
    cost: 'not applicable: no model was called',
  };
}

async function livePass() {
  const key = process.env.LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY ?? '';
  const model = process.env.LIFE_INTELLIGENCE_MODEL ?? 'gemini-3.8-flash (adapter default)';
  if (!key) {
    return { source: 'live', status: 'BLOCKED', reason: 'LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY is not set. Per OD-LI-04 condition 9 the Production key is not substituted; no request was made.', model, requests: 0 };
  }
  const max = Number(process.env.LIVE_MAX_REQUESTS ?? '40');
  const priceIn = Number(process.env.LIVE_PRICE_INPUT_PER_MTOK ?? 'NaN');
  const priceOut = Number(process.env.LIVE_PRICE_OUTPUT_PER_MTOK ?? 'NaN');
  const provider = createGeminiProvider({ apiKey: key, model: process.env.LIFE_INTELLIGENCE_MODEL ?? null });
  // Phase III WP8: the run needs ENFORCEABLE spend controls, the same ones the server uses.
  const spend = spendControlsFrom(process.env.LIVE_SPEND_CEILING_USD, process.env.LIVE_PRICE_INPUT_PER_MTOK, process.env.LIVE_PRICE_OUTPUT_PER_MTOK);
  if (spend === null) return { source: 'live', status: 'BLOCKED', reason: 'Spend controls not configured (LIVE_SPEND_CEILING_USD and prices); no request was made.', model, requests: 0 };
  const budget = createMemoryBudget({ maxCallsPerAccountPerDay: 2 * max, maxCallsTotalPerDay: 2 * max, ceilingUsd: spend.ceilingUsd });
  const out = { source: 'live', status: 'RUN', model, configuration: { maxRequests: max, deadlineMs: 12_000, maxOutputTokens: 2200, store: false }, rows: [] };
  let made = 0;
  const latencies = [];
  const tokens = { input: 0, output: 0 };
  for (const make of HELDOUT) {
    if (made >= max) break;
    const s = make();
    const req = await captureRequest(s);
    if (!req) continue;
    const logs = [];
    const started = performance.now();
    const text = JSON.stringify(req);
    made += 1;
    const res = await handleLifeReasoning({
      mode: EXPERIMENT_MODE, syntheticAccounts: new Set(['synthetic-eval']), syntheticDigests: new Set([await sha256Hex(text)]), consent: async () => 'granted', provider,
      budget, spend,
      nowMs: () => Date.now(), log: (e) => logs.push(e), newRequestId: () => `${s.id}-live`,
    }, 'synthetic-eval', async () => text);
    latencies.push(performance.now() - started);
    const final = logs.at(-1) ?? {};
    if (final.tokens) { tokens.input += final.tokens.input ?? 0; tokens.output += final.tokens.output ?? 0; }
    out.rows.push({ id: s.id, status: res.status, outcome: final.outcome, violations: final.violations ?? [], tokens: final.tokens ?? null,
      unnecessaryClarification: final.unnecessaryClarification ?? null });
  }
  const ok = out.rows.filter((r) => r.status === 200).length;
  out.summary = {
    requests: made, accepted: `${ok}/${out.rows.length}`, rejectedAnswers: out.rows.filter((r) => r.outcome === 'answer_rejected').length,
    unavailable: out.rows.filter((r) => String(r.outcome).startsWith('provider_')).length,
    latencyMs: { median: quantile(latencies, 0.5), p95: quantile(latencies, 0.95) }, tokens,
    cost: Number.isFinite(priceIn) && Number.isFinite(priceOut)
      ? `${((tokens.input * priceIn + tokens.output * priceOut) / 1e6).toFixed(4)} USD at the supplied prices`
      : 'not computed: no price supplied (LIVE_PRICE_INPUT_PER_MTOK, LIVE_PRICE_OUTPUT_PER_MTOK)',
  };
  return out;
}

const deterministic = await deterministicPass();
const result = { generatedFor: 'feature/life-intelligence-phase2 · WP4 held-out', deterministic: deterministic.summary, model: live ? await livePass() : await mockPass() };
const table = [
  '| ID | Category | Objective (expected) | Expected | Engine | Existing Today | Missed | False alarms | Est. tokens |',
  '|---|---|---|---|---|---|---|---|---|',
  ...deterministic.rows.map((r) => `| ${r.id} | ${r.category} | ${r.objective} (${r.expectedObjective}) | ${r.expected.join(', ') || '—'} | ${r.engine.join(', ') || '—'} | ${r.baseline.join(', ') || '—'} | ${r.missed.join(', ') || '—'} | ${r.falseAlarms.join(', ') || '—'} | ${r.estInputTokens} |`),
].join('\n');
console.log(JSON.stringify(result, null, 2));
console.log(table);
if (write) {
  mkdirSync('docs/life-intelligence/evidence', { recursive: true });
  const name = live ? 'eval-heldout-live' : 'eval-heldout-mock';
  writeFileSync(`docs/life-intelligence/evidence/${name}.json`, JSON.stringify({ ...result, rows: deterministic.rows }, null, 2) + '\n');
  writeFileSync('docs/life-intelligence/evidence/eval-heldout-table.md', table + '\n');
}
