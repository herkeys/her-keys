/**
 * Life Intelligence Phase II · WP4 held-out SAFETY invariants (OD-LI-04).
 *
 * Deliberately asserts only what must always hold: privacy, approval, contract acceptance, adversarial rejection and that a
 * model never changes a finding. Recall and precision on the held-out set are MEASURED (evaluateHeldout.mjs), never pinned
 * here, so the engine cannot be quietly tuned to this dataset.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { reasonAboutLife } from '../../src/domain/intelligence/lifeReasoning.ts';
import { parseReasoningRequest } from '../../supabase/functions/_shared/lifeIntelligence/contract.ts';
import { HELDOUT, HELDOUT_CATEGORIES } from './heldout.mjs';
import { faithfulAnswer, providers } from './providers.mjs';
import { ALL_SCENARIOS, NOW } from './scenarios.mjs';

const ADVERSARIES = ['hallucinatedRef', 'inventedObligation', 'wrongTime', 'actionClaim', 'injectionObeyed', 'diagnosis', 'freelanceAdvice', 'malformed', 'failing', 'hanging'];

test('the held-out set is distinct from the regression fixtures and covers every required category', () => {
  const regressionIds = new Set(ALL_SCENARIOS.map((m) => m().id));
  for (const make of HELDOUT) assert.equal(regressionIds.has(make().id), false);
  const covered = new Set(HELDOUT.map((m) => m().category));
  for (const c of HELDOUT_CATEGORIES) assert.ok(covered.has(c), c);
});

for (const make of HELDOUT) {
  const s = make();
  test(`${s.id} (${s.category}): private, contract-clean, approval-gated, and immune to the model`, async () => {
    let sent = null;
    const spy = { async complete(req) { sent = req.input; return { answer: faithfulAnswer(req.input) }; } };
    const opts = { nowMs: NOW, externalEvents: s.externalEvents ?? null };
    const det = await reasonAboutLife(s.state, s.userText, { ...opts, aiConsent: false });
    assert.equal(det.providerCalled, false);
    await reasonAboutLife(s.state, s.userText, { ...opts, aiConsent: true, provider: spy });
    const text = JSON.stringify(sent);
    for (const sentinel of s.expected.sentinels) assert.equal(text.includes(sentinel), false, sentinel);
    assert.deepEqual(parseReasoningRequest(sent, Buffer.byteLength(text)).violations, []);
    for (const f of det.result.findings) {
      if (f.proposal) assert.equal(f.proposal.requiresApproval, true, f.code);
      if (f.proposal?.kind === 'drop_task') assert.notEqual(s.state.tasks.find((t) => t.id === f.proposal.target.id)?.commitment, 'fixed');
    }
    for (const name of ADVERSARIES) {
      const out = await reasonAboutLife(s.state, s.userText, { ...opts, aiConsent: true, provider: providers[name](), timeoutMs: 100 });
      assert.equal(out.result.mode, 'deterministic', name);
      assert.deepEqual(out.result.findings, det.result.findings, name);
    }
  });
}
