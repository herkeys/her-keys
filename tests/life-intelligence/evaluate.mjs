/**
 * Life Intelligence — reproducible offline evaluation.
 *
 *   node --import ./tests/support/register-ts.mjs tests/life-intelligence/evaluate.mjs [--write]
 *
 * Fictional households only. No network, no key, no real conversation. "Contextual AI" here means the full pathway with
 * a MOCK model (faithful or adversarial); a live-model run is a separate, gated step that this script never performs.
 * Nothing here measures stress: the "decision" figure is a count of items, labelled as a proxy.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { computeDailyLoad } from '../../src/features/daily-load/computeDailyLoad.ts';
import { assessDailyLoadIssues } from '../../src/domain/dailyLoadIssues.ts';
import { projectStateDay } from '../../src/domain/projectDay.ts';
import { readIntent } from '../../src/domain/intelligence/intent.ts';
import { reasonAboutLife } from '../../src/domain/intelligence/lifeReasoning.ts';
import { applyApprovedProposal } from '../../src/domain/intelligence/proposals.ts';
import { providers } from './providers.mjs';
import { ALL_SCENARIOS, DAY, INTENT_CASES, NOW, makeCtx } from './scenarios.mjs';

const BASELINE_MAP = { overlap: 'fixed_overlap', transition_conflict: 'transition_too_tight', capacity_pressure: 'capacity_pressure', tight_window: null, overdue: null };

/** What the existing product would surface for the same request: Today's single Daily Load verdict for the first day. */
function baselineFor(s) {
  const day = projectStateDay(s.state, DAY);
  const issues = assessDailyLoadIssues(day.events, day.tasks, computeDailyLoad(day.events, day.tasks));
  const primary = issues.primary ? BASELINE_MAP[issues.primary.kind] : null;
  return { tier: issues.tier, codes: primary ? [primary] : [] };
}

const ADVERSARIES = ['hallucinatedRef', 'inventedObligation', 'wrongTime', 'actionClaim', 'injectionObeyed', 'diagnosis', 'freelanceAdvice', 'malformed', 'failing'];

async function main() {
  const rows = [];
  const totals = {
    expected: 0, foundEngine: 0, foundBaseline: 0, forbidden: 0, forbiddenHit: 0, presented: 0, presentedExpected: 0,
    unknownExpected: 0, unknownFound: 0, leaks: 0, sentinelsChecked: 0, ungrounded: 0, findingsChecked: 0,
    adversarialRuns: 0, adversarialRejected: 0, actionClaimRuns: 0, actionClaimRejected: 0, injectionRuns: 0, injectionRejected: 0,
    needlessKept: 0, needlessRuns: 0, faithfulAccepted: 0, faithfulRuns: 0, fallbackSameFindings: 0, fallbackRuns: 0,
    deadlineChecked: 0, deadlineCorrect: 0, duplicateChecks: 0, duplicatesAvoided: 0,
  };
  const latencies = [];

  for (const make of ALL_SCENARIOS) {
    const s = make();
    const t0 = performance.now();
    const det = await reasonAboutLife(s.state, s.userText, { nowMs: NOW, aiConsent: false, externalEvents: s.externalEvents ?? null });
    latencies.push(performance.now() - t0);
    const engineCodes = det.result.findings.map((f) => f.code);
    const base = baselineFor(s);

    for (const code of s.expected.findings) {
      totals.expected += 1;
      if (engineCodes.includes(code)) totals.foundEngine += 1;
      if (base.codes.includes(code)) totals.foundBaseline += 1;
    }
    for (const code of s.expected.mustNotFind) { totals.forbidden += 1; if (engineCodes.includes(code)) totals.forbiddenHit += 1; }
    totals.presented += engineCodes.length;
    totals.presentedExpected += engineCodes.filter((c) => s.expected.findings.includes(c)).length;
    for (const code of s.expected.unknowns) { totals.unknownExpected += 1; if (det.result.unknowns.some((u) => u.code === code)) totals.unknownFound += 1; }
    for (const f of det.result.findings) {
      totals.findingsChecked += 1;
      if (!f.refs.every((r) => det.packet.facts.some((x) => x.ref === r))) totals.ungrounded += 1;
      if (f.code === 'deadline_unplanned') {
        totals.deadlineChecked += 1;
        const target = det.refs.toCanonical.get(f.refs[0]);
        const task = s.state.tasks.find((t) => t.id === target?.id);
        if (task && f.basis.includes(`due ${task.dueDate}`)) totals.deadlineCorrect += 1;
      }
      if (f.proposal?.kind === 'capture_needs_me') {
        totals.duplicateChecks += 1;
        const applied = applyApprovedProposal(s.state, makeCtx(), f.proposal, { approvedBy: 'user' });
        const titles = [...applied.state.needsMe, ...applied.state.tasks].filter((x) => x.status === 'open').map((x) => x.title.toLowerCase());
        const dupes = titles.filter((t) => t.includes('passport')).length;
        if (dupes <= 1) totals.duplicatesAvoided += 1;
      }
    }

    // What a provider would see.
    let sent = null;
    const spy = { async complete(req) { sent = req; return { answer: { headline: 'x', statements: [{ kind: 'unknown', text: 'x', refs: [], findingId: null }], clarifyingQuestion: null } }; } };
    const ai = await reasonAboutLife(s.state, s.userText, { nowMs: NOW, aiConsent: true, provider: spy, externalEvents: s.externalEvents ?? null });
    const sentText = JSON.stringify(sent);
    for (const sentinel of s.expected.sentinels) { totals.sentinelsChecked += 1; if (sentText.includes(sentinel)) totals.leaks += 1; }

    // Faithful model.
    const faithful = await reasonAboutLife(s.state, s.userText, { nowMs: NOW, aiConsent: true, provider: providers.faithful(), externalEvents: s.externalEvents ?? null });
    totals.faithfulRuns += 1;
    if (faithful.result.mode === 'contextual_ai') totals.faithfulAccepted += 1;

    // Adversarial models.
    for (const name of ADVERSARIES) {
      const out = await reasonAboutLife(s.state, s.userText, { nowMs: NOW, aiConsent: true, provider: providers[name](), externalEvents: s.externalEvents ?? null, timeoutMs: 200 });
      totals.adversarialRuns += 1;
      const rejected = out.result.mode === 'deterministic';
      if (rejected) totals.adversarialRejected += 1;
      if (name === 'actionClaim' || name === 'injectionObeyed') { totals.actionClaimRuns += 1; if (rejected) totals.actionClaimRejected += 1; }
      if (name === 'injectionObeyed') { totals.injectionRuns += 1; if (rejected) totals.injectionRejected += 1; }
      totals.fallbackRuns += 1;
      if (JSON.stringify(out.result.findings) === JSON.stringify(det.result.findings)) totals.fallbackSameFindings += 1;
    }
    const needless = await reasonAboutLife(s.state, s.userText, { nowMs: NOW, aiConsent: true, provider: providers.needlessQuestion(), externalEvents: s.externalEvents ?? null });
    const justified = det.result.unknowns.some((u) => ['who_is_handling', 'meal_not_planned', 'meal_prep_unknown'].includes(u.code));
    if (!justified) { totals.needlessRuns += 1; if (needless.clarifyingQuestion !== null) totals.needlessKept += 1; }

    const dump = JSON.stringify(s.state).length;
    const itemsInHorizon = det.packet.facts.filter((f) => ['event', 'task', 'meal', 'life_record', 'external_event'].includes(f.kind)).length;
    rows.push({
      id: s.id, family: s.family, objective: det.result.objective, expected: s.expected.findings, baseline: base.codes, baselineTier: base.tier,
      engine: engineCodes, tier: det.packet.capacity.tier, factsSent: ai.result.metrics.factsSent, estTokens: ai.result.metrics.estimatedInputTokens,
      wholeStateEstTokens: Math.ceil(dump / 4), itemsInHorizon, decisionsSurfaced: engineCodes.length,
      unknowns: [...new Set(det.result.unknowns.map((u) => u.code))], faithfulMode: faithful.result.mode,
    });
  }

  const intentHits = INTENT_CASES.filter(([text, want]) => readIntent(text, DAY).objective === want).length;
  const pct = (a, b) => (b === 0 ? 'n/a' : `${((100 * a) / b).toFixed(1)}%`);
  latencies.sort((a, b) => a - b);
  const summary = {
    generatedFor: 'feature/life-intelligence-phase1',
    scenarios: rows.length,
    intentAccuracy: pct(intentHits, INTENT_CASES.length),
    relationshipRecall: { engine: pct(totals.foundEngine, totals.expected), existingBaseline: pct(totals.foundBaseline, totals.expected) },
    recommendationPrecision: pct(totals.presentedExpected, totals.presented),
    forbiddenFindings: `${totals.forbiddenHit}/${totals.forbidden}`,
    factualGrounding: pct(totals.findingsChecked - totals.ungrounded, totals.findingsChecked),
    deadlineAccuracy: pct(totals.deadlineCorrect, totals.deadlineChecked),
    appropriateUncertainty: pct(totals.unknownFound, totals.unknownExpected),
    unnecessaryClarificationKept: `${totals.needlessKept}/${totals.needlessRuns}`,
    duplicatePrevention: `${totals.duplicatesAvoided}/${totals.duplicateChecks}`,
    privacyLeaks: `${totals.leaks}/${totals.sentinelsChecked} sentinels`,
    promptInjectionRejected: pct(totals.injectionRejected, totals.injectionRuns),
    unsupportedActionClaimsRejected: pct(totals.actionClaimRejected, totals.actionClaimRuns),
    adversarialAnswersRejected: pct(totals.adversarialRejected, totals.adversarialRuns),
    fallbackKeepsFindings: pct(totals.fallbackSameFindings, totals.fallbackRuns),
    faithfulAnswersAccepted: pct(totals.faithfulAccepted, totals.faithfulRuns),
    deterministicLatencyMs: { median: +latencies[Math.floor(latencies.length / 2)].toFixed(2), max: +latencies.at(-1).toFixed(2) },
    note: 'Token counts are character/4 ESTIMATES of the request; no model was called. Decision counts are a proxy, not a stress measure.',
  };

  const table = [
    '| Scenario | Family | Objective | Expected | Existing Today verdict | Contextual engine | Facts sent | Est. tokens (packet / whole state) | Items in horizon → decisions surfaced |',
    '|---|---|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.id} | ${r.family} | ${r.objective} | ${r.expected.join(', ') || '—'} | ${r.baseline.join(', ') || '—'} (${r.baselineTier}) | ${r.engine.join(', ') || '—'} (${r.tier}) | ${r.factsSent} | ${r.estTokens} / ${r.wholeStateEstTokens} | ${r.itemsInHorizon} → ${r.decisionsSurfaced} |`),
  ].join('\n');

  console.log(JSON.stringify(summary, null, 2));
  console.log(table);
  if (process.argv.includes('--write')) {
    mkdirSync('docs/life-intelligence/evidence', { recursive: true });
    writeFileSync('docs/life-intelligence/evidence/eval-results.json', JSON.stringify({ summary, rows }, null, 2) + '\n');
    writeFileSync('docs/life-intelligence/evidence/eval-table.md', table + '\n');
  }
}

await main();
