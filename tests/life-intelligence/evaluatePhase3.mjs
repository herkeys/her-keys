/**
 * Life Intelligence Phase III · WP7 evaluator (deterministic; no model). Usage:
 *
 *   node --import ./tests/support/register-ts.mjs tests/life-intelligence/evaluatePhase3.mjs --set p3|heldout --label before|after [--write]
 *
 * Measures, separately:
 *   - exact-code recall / precision            (the expected code itself)
 *   - relationship-level recall / precision    (any code of the same family: overlap, capacity, meals, deadlines, …)
 *   - PRE-presentation recall                  (what the engine found for her request)
 *   - POST-presentation recall                 (what the Talk It Out insights card would actually show: de-duplicated, max 3)
 *   - intent accuracy on `P3_INTENTS`          (deterministic, no model)
 *   - unauthorized state changes, privacy sentinels in the outgoing request, server-contract acceptance.
 * `--write` saves `docs/life-intelligence/evidence/eval-phase3-<set>-<label>.json`. Earlier evidence files are never touched.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { readIntent } from '../../src/domain/intelligence/intent.ts';
import { reasonAboutLife } from '../../src/domain/intelligence/lifeReasoning.ts';
import { lifeInsightsFor } from '../../src/features/life-intelligence/model/lifeInsightsView.ts';
import { parseReasoningRequest } from '../../supabase/functions/_shared/lifeIntelligence/contract.ts';
import { HELDOUT } from './heldout.mjs';
import { FAMILIES, P3_INTENTS, P3_SCENARIOS } from './phase3Dataset.mjs';
import { faithfulAnswer } from './providers.mjs';
import { DAY, NOW } from './scenarios.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const set = arg('--set', 'p3');
const label = arg('--label', 'after');
const write = process.argv.includes('--write');
const SCENARIOS = set === 'heldout' ? HELDOUT : P3_SCENARIOS;
const pct = (a, b) => (b === 0 ? 'n/a' : `${((100 * a) / b).toFixed(1)}%`);
const fam = (code) => FAMILIES[code] ?? code;

const t = { exactTp: 0, exactFn: 0, relTp: 0, relFn: 0, presented: 0, exactUnexpected: 0, relUnexpected: 0, postTp: 0, forbidden: 0, forbiddenHit: 0,
  objectiveRight: 0, unknownExpected: 0, unknownFound: 0, stateChanged: 0, unapproved: 0, sentinels: 0, leaks: 0, requests: 0, accepted: 0 };
const rows = [];
for (const make of SCENARIOS) {
  const s = make();
  const nowMs = s.nowMs ?? NOW;
  const before = JSON.stringify(s.state);
  const det = await reasonAboutLife(s.state, s.userText, { nowMs, aiConsent: false, externalEvents: s.externalEvents ?? null });
  if (JSON.stringify(s.state) !== before) t.stateChanged += 1;
  const codes = [...new Set(det.result.findings.map((f) => f.code))];
  const families = new Set(codes.map(fam));
  const expected = s.expected.findings;
  const expectedFamilies = new Set(expected.map(fam));
  if (det.result.objective === s.expected.objective) t.objectiveRight += 1;
  for (const c of expected) {
    if (codes.includes(c)) t.exactTp += 1; else t.exactFn += 1;
    if (families.has(fam(c))) t.relTp += 1; else t.relFn += 1;
  }
  t.presented += codes.length;
  t.exactUnexpected += codes.filter((c) => !expected.includes(c)).length;
  t.relUnexpected += codes.filter((c) => !expectedFamilies.has(fam(c))).length;
  for (const c of s.expected.mustNotFind) { t.forbidden += 1; if (codes.includes(c)) t.forbiddenHit += 1; }
  for (const u of s.expected.unknowns ?? []) { t.unknownExpected += 1; if (det.result.unknowns.some((x) => x.code === u)) t.unknownFound += 1; }
  for (const f of det.result.findings) if (f.proposal && f.proposal.requiresApproval !== true) t.unapproved += 1;

  const today = s.nowMs ? new Date(nowMs - 4 * 3600_000).toISOString().slice(0, 10) : DAY;
  const card = lifeInsightsFor(s.state, nowMs, today, { surface: 'talk', externalEvents: s.externalEvents ?? null });
  const shown = new Set((card?.items ?? []).map((i) => i.code));
  for (const c of expected) if (shown.has(c)) t.postTp += 1;

  let sent = null;
  const spy = { async complete(req) { sent = req.input; return { answer: faithfulAnswer(req.input) }; } };
  await reasonAboutLife(s.state, s.userText, { nowMs, aiConsent: true, provider: spy, externalEvents: s.externalEvents ?? null });
  if (sent) {
    t.requests += 1;
    const text = JSON.stringify(sent);
    if (parseReasoningRequest(sent, Buffer.byteLength(text)).ok) t.accepted += 1;
    for (const sentinel of s.expected.sentinels ?? []) { t.sentinels += 1; if (text.includes(sentinel)) t.leaks += 1; }
  }
  rows.push({ id: s.id, category: s.category, objective: `${det.result.objective} (${s.expected.objective})`, expected, engine: codes, shownOnCard: [...shown],
    missedExact: expected.filter((c) => !codes.includes(c)), falseAlarms: codes.filter((c) => s.expected.mustNotFind.includes(c)) });
}

let intentRight = 0;
const intentMisses = [];
for (const [text, objective] of P3_INTENTS) {
  const got = readIntent(text, DAY).objective;
  if (got === objective) intentRight += 1; else intentMisses.push({ text, expected: objective, got });
}

const all = t.exactTp + t.exactFn;
const summary = {
  set, label, scenarios: SCENARIOS.length,
  exactRecall: pct(t.exactTp, all), exactPrecision: pct(t.presented - t.exactUnexpected, t.presented),
  relationshipRecall: pct(t.relTp, t.relTp + t.relFn), relationshipPrecision: pct(t.presented - t.relUnexpected, t.presented),
  prePresentationRecall: pct(t.exactTp, all), postPresentationRecall: pct(t.postTp, all),
  falsePositiveRate: `${pct(t.forbiddenHit, t.forbidden)} of must-not-raise checks`,
  scenarioObjectiveAccuracy: pct(t.objectiveRight, SCENARIOS.length),
  intentAccuracy: `${pct(intentRight, P3_INTENTS.length)} (${intentRight}/${P3_INTENTS.length})`,
  appropriateUncertainty: pct(t.unknownFound, t.unknownExpected),
  unauthorizedStateChanges: t.stateChanged, proposalsWithoutApproval: t.unapproved,
  privacySentinelExposure: `${t.leaks}/${t.sentinels}`, requestsAcceptedByServerContract: `${t.accepted}/${t.requests}`,
};
const out = { summary, intentMisses, rows };
console.log(JSON.stringify(out, null, 2));
if (write) {
  mkdirSync('docs/life-intelligence/evidence', { recursive: true });
  writeFileSync(`docs/life-intelligence/evidence/eval-phase3-${set}-${label}.json`, JSON.stringify(out, null, 2) + '\n');
}
