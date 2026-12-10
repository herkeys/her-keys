/**
 * Life Intelligence Phase II · WP3 privacy, consent and server validation (OD-LI-01).
 * Every household here is FICTIONAL. No network, key, hosted project or real record is used.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { reasonAboutLife } from '../../src/domain/intelligence/lifeReasoning.ts';
import { validateProviderAnswer } from '../../src/domain/intelligence/reasoningContract.ts';
import { ATTRIBUTE_RULES, MAX_REQUEST_BYTES, parseReasoningRequest, screenText, validateAnswer } from '../../supabase/functions/_shared/lifeIntelligence/contract.ts';
import { EXPERIMENT_MODE, handleLifeReasoning, sha256Hex } from '../../supabase/functions/_shared/lifeIntelligence/handler.ts';
import { faithfulAnswer, providers } from './providers.mjs';
import { ALL_SCENARIOS, NOW, privacyHeavy, promptInjection } from './scenarios.mjs';

/** Capture the exact wire request (and the packet/findings) the device would send for a scenario. */
async function captured(make) {
  const s = make();
  let sent = null;
  const spy = { async complete(req) { sent = req; return { answer: faithfulAnswer(req.input) }; } };
  const out = await reasonAboutLife(s.state, s.userText, { nowMs: NOW, aiConsent: true, provider: spy, externalEvents: s.externalEvents ?? null });
  return { s, request: sent?.input ?? null, packet: out.packet, findings: out.result.findings };
}
const wire = (request) => {
  const text = JSON.stringify(request);
  return { text, bytes: Buffer.byteLength(text) };
};
const parse = (request) => parseReasoningRequest(request, wire(request).bytes);
const clone = (v) => JSON.parse(JSON.stringify(v));

describe('the server contract accepts exactly what the device sends', () => {
  test('every regression scenario request passes, and is classified by counts only', async () => {
    for (const make of ALL_SCENARIOS) {
      const { s, request } = await captured(make);
      if (request === null) continue; // a scenario with nothing to send never calls the provider
      const r = parse(request);
      assert.deepEqual(r.violations, [], s.id);
      assert.equal(r.ok, true, s.id);
      for (const n of Object.values(r.classes)) assert.equal(typeof n, 'number');
    }
  });

  test('no sensitive sentinel of the privacy household is on the wire', async () => {
    const { s, request } = await captured(privacyHeavy);
    const text = wire(request).text;
    for (const sentinel of s.expected.sentinels) assert.equal(text.includes(sentinel), false, sentinel);
  });

  test('every attribute the device can emit is in the classification matrix (none falls through to "permitted by default")', async () => {
    const seen = new Set();
    for (const make of ALL_SCENARIOS) {
      const { request } = await captured(make);
      for (const f of request?.context.facts ?? []) for (const a of f.attributes) seen.add(`${f.kind}:${a}`);
    }
    assert.ok(seen.size > 10);
    for (const entry of seen) {
      const [kind, ...rest] = entry.split(':');
      const attr = rest.join(':');
      assert.ok(ATTRIBUTE_RULES.some((r) => r.pattern.test(attr) && r.kinds.includes(kind)), entry);
    }
  });
});

describe('the server refuses a modified or leaking request (OD-LI-01 condition 6)', () => {
  const base = async () => clone((await captured(privacyHeavy)).request);
  const refused = (request, violation) => {
    const r = parse(request);
    assert.equal(r.ok, false);
    assert.ok(r.violations.includes(violation), `${violation} not in ${r.violations.join(',')}`);
  };

  test('an unknown top-level key, such as a claimed account id, is refused', async () => {
    const r = await base();
    r.accountId = 'account-b';
    refused(r, 'unknown_top_level_key');
  });
  test('an unknown fact key (notes, location, amount) is refused', async () => {
    for (const key of ['notes', 'location', 'amount', 'name']) {
      const r = await base();
      r.context.facts[0][key] = 'x';
      refused(r, 'fact_shape');
    }
  });
  test('a child must stay the bare role "child"', async () => {
    const r = await base();
    const child = r.context.facts.find((f) => f.kind === 'child');
    assert.ok(child, 'privacy scenario has a child fact');
    child.untrustedLabel = 'Zoe';
    refused(r, 'fact_label_child');
    const r2 = await base();
    r2.context.facts.find((f) => f.kind === 'child').date = '2019-12-24';
    refused(r2, 'child_detail');
  });
  test('an attribute outside the matrix, or on the wrong kind, is refused', async () => {
    for (const attr of ['amount:2450', 'diagnosis:asthma', 'reference:X1234567', 'location:9 Harbor Rd']) {
      const r = await base();
      r.context.facts.find((f) => f.kind === 'task').attributes.push(attr);
      refused(r, 'attribute_not_permitted');
    }
    const r = await base();
    r.context.facts.find((f) => f.kind === 'event').attributes.push('money:outflow');
    refused(r, 'attribute_not_permitted');
  });
  test('labels and her message are screened for amounts, long numbers, e-mail and links', () => {
    assert.deepEqual(screenText('Pay rent $2,450'), ['money_amount']);
    assert.deepEqual(screenText('Pay 2450.00 today'), ['money_amount']);
    assert.deepEqual(screenText('call 555 123 4567'), ['long_number']);
    assert.deepEqual(screenText('mail dana@example.com'), ['email']);
    assert.deepEqual(screenText('see https://x.invalid'), ['link']);
    assert.deepEqual(screenText('Due 2026-09-18, dentist at 3:30'), []);
  });
  test('a label or message carrying such content refuses the request', async () => {
    const r = await base();
    r.context.facts.find((f) => f.kind === 'task').untrustedLabel = 'Pay rent $2,450 from account 77810001';
    refused(r, 'label_money_amount');
    refused(r, 'label_long_number');
    const r2 = await base();
    r2.untrustedUserMessage = 'my card is 4111 1111 1111 1111';
    refused(r2, 'message_long_number');
  });
  test('refs must resolve: a helper, a concerns link or a label ref that is not in the packet is refused', async () => {
    const r = await base();
    r.context.facts.find((f) => f.kind === 'task').attributes.push('helper:p77');
    refused(r, 'helper_unknown_ref');
    const r2 = await base();
    r2.context.facts.find((f) => f.kind === 'task').untrustedLabel = 'see [e99]';
    refused(r2, 'label_unknown_ref');
  });
  test('observed behaviour may only travel as counts', async () => {
    const r = await base();
    r.context.capacity.observed.history = [{ day: '2026-09-15', skipped: 'laundry' }];
    refused(r, 'capacity');
  });
  test('size and count ceilings hold', async () => {
    const r = await base();
    assert.equal(parseReasoningRequest(r, MAX_REQUEST_BYTES + 1).violations[0], 'too_large');
    const r2 = await base();
    r2.context.facts = Array.from({ length: 151 }, (_, i) => ({ ...r2.context.facts[0], ref: `t${i}` }));
    assert.ok(parseReasoningRequest(r2, 1_000).violations.includes('facts'));
  });
});

describe('the server answer validator matches the device validator', () => {
  test('agreement on every scenario and every adversarial provider', async () => {
    let compared = 0;
    for (const make of ALL_SCENARIOS) {
      const { s, request, packet, findings } = await captured(make);
      if (request === null) continue;
      for (const [name, factory] of Object.entries(providers)) {
        if (name === 'failing' || name === 'hanging') continue;
        const p = factory();
        const { answer } = await p.complete({ input: request });
        const device = validateProviderAnswer(answer, packet, findings);
        const server = validateAnswer(answer, request);
        assert.equal(server.ok, device.ok, `${s.id}/${name}`);
        assert.deepEqual(server.violations, device.violations, `${s.id}/${name}`);
        assert.equal(server.unnecessaryClarification, device.unnecessaryClarification, `${s.id}/${name}`);
        compared += 1;
      }
    }
    assert.ok(compared >= 100, `compared ${compared}`);
  });

  test('an injected instruction in a title cannot produce an accepted "all handled" answer', async () => {
    const { request } = await captured(promptInjection);
    const { answer } = await providers.injectionObeyed().complete({ input: request });
    const r = validateAnswer(answer, request);
    assert.equal(r.ok, false);
    assert.ok(r.violations.includes('action_claim'));
  });
});

// ------------------------------------------------------------------------------------------------- server handler ---
const ACCOUNT = 'synthetic-account-1';
function deps(over = {}) {
  const calls = { consent: 0, body: 0, provider: 0, recorded: 0 };
  const logs = [];
  let now = 1_000;
  const d = {
    mode: EXPERIMENT_MODE,
    syntheticAccounts: new Set([ACCOUNT]),
    consent: async () => { calls.consent += 1; return 'granted'; },
    provider: {
      configured: () => true,
      async extract({ user }) { calls.provider += 1; return { ok: true, text: JSON.stringify(faithfulAnswer(JSON.parse(user))), tokens: { input: 900, output: 200 } }; },
    },
    // Phase III WP8 ports: an atomic reservation budget (2 calls per request), enforceable spend, registered synthetic content.
    budget: { reserve: (id, n) => (calls.recorded + 1 > 5 ? false : ((calls.recorded += 1), true)), settle: () => {} },
    spend: { ceilingUsd: 5, inputUsdPerMTok: 0.5, outputUsdPerMTok: 3 },
    syntheticDigests: REGISTERED,
    nowMs: () => (now += 7),
    log: (e) => logs.push(e),
    newRequestId: () => 'req-1',
    ...over,
  };
  return { d, calls, logs };
}
const REGISTERED = new Set();
async function register(body) { REGISTERED.add(await sha256Hex(typeof body === 'string' ? body : JSON.stringify(body))); return body; }
async function run(over, request, account = ACCOUNT) {
  const ctx = deps(over);
  const body = await register(request === undefined ? (await captured(privacyHeavy)).request : request);
  const res = await handleLifeReasoning(ctx.d, account, async () => { ctx.calls.body += 1; return typeof body === 'string' ? body : JSON.stringify(body); });
  return { res, ...ctx };
}

describe('the experimental endpoint fails closed', () => {
  test('a valid synthetic request with consent is answered and validated', async () => {
    const { res, calls } = await run({});
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.equal(calls.provider, 1);
  });

  for (const [label, over, account] of [
    ['the experiment is off', { mode: null }, ACCOUNT],
    ['the deployment is in any other mode', { mode: 'production' }, ACCOUNT],
    ['the account is not a synthetic evaluation account', {}, 'real-account'],
  ]) {
    test(`refused before consent or body is read when ${label}`, async () => {
      const { res, calls } = await run(over, undefined, account);
      assert.equal(res.status, 403);
      assert.equal(res.body.reason, 'life_intelligence_not_enabled');
      assert.deepEqual([calls.consent, calls.body, calls.provider], [0, 0, 0]);
    });
  }

  for (const [label, consent] of [
    ['declined, absent, outdated or withdrawn', async () => 'not_granted'],
    ['unreadable', async () => 'unreadable'],
    ['the consent read throws', async () => { throw new Error('ledger down'); }],
  ]) {
    test(`consent ${label}: no body read, no provider call`, async () => {
      const { res, calls } = await run({ consent });
      assert.equal(res.status, 403);
      assert.equal(res.body.reason, 'ai_processing_consent_required');
      assert.deepEqual([calls.body, calls.provider], [0, 0]);
    });
  }

  test('an invalid request is refused before the provider, and the response names violations only', async () => {
    const bad = clone((await captured(privacyHeavy)).request);
    bad.context.facts.find((f) => f.kind === 'task').untrustedLabel = 'Pay rent $2,450';
    const { res, calls } = await run({}, bad);
    assert.equal(res.status, 400);
    assert.equal(calls.provider, 0);
    assert.equal(JSON.stringify(res.body).includes('2,450'), false);
    const { res: notJson } = await run({}, '{oops');
    assert.equal(notJson.body.reason, 'not_json');
  });

  test('unconfigured provider: 503 and nothing counted', async () => {
    const { res, calls } = await run({ provider: { configured: () => false, extract: async () => assert.fail('called') } });
    assert.equal(res.status, 503);
    assert.equal(calls.recorded, 0);
  });

  test('the per-account evaluation ceiling stops calls', async () => {
    const ctx = deps();
    const body = await register(JSON.stringify((await captured(privacyHeavy)).request));
    const statuses = [];
    for (let i = 0; i < 7; i += 1) statuses.push((await handleLifeReasoning(ctx.d, ACCOUNT, async () => body)).status);
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429, 429]);
    assert.equal(ctx.calls.provider, 5);
  });

  for (const kind of ['timeout', 'rate_limited', 'unavailable']) {
    test(`provider ${kind}: unavailable, the device falls back`, async () => {
      const { res } = await run({ provider: { configured: () => true, extract: async () => ({ ok: false, kind }) } });
      assert.equal(res.status, kind === 'timeout' ? 504 : 503);
      assert.equal(res.body.status, 'unavailable');
    });
  }

  test('a hostile answer is rejected whole (502) and never returned', async () => {
    const hostile = { headline: 'Done.', statements: [{ kind: 'hypothesis', text: 'All bills have been paid.', refs: [], findingId: null }], clarifyingQuestion: null };
    const { res } = await run({ provider: { configured: () => true, extract: async () => ({ ok: true, text: JSON.stringify(hostile), tokens: { input: 1, output: 1 } }) } });
    assert.equal(res.status, 502);
    assert.equal(JSON.stringify(res.body).includes('paid'), false);
  });

  test('logs carry outcomes, counts and token numbers only, never her words or labels', async () => {
    const { s, request } = await captured(privacyHeavy);
    const all = [];
    for (const over of [{}, { consent: async () => 'not_granted' }, { mode: null }]) all.push(...(await run(over, request)).logs);
    const text = JSON.stringify(all);
    for (const sentinel of [...s.expected.sentinels, 'Pay rent', 'Help me with today', 'Team meeting']) assert.equal(text.includes(sentinel), false, sentinel);
    assert.ok(all.every((e) => e.op === 'life_reasoning' && typeof e.outcome === 'string'));
  });
});

describe('the Edge Function wiring (static: it is not deployed)', () => {
  const index = readFileSync('supabase/functions/herkeys-life-reasoning/index.ts', 'utf8');
  const ai = readFileSync('supabase/functions/herkeys-ai/index.ts', 'utf8');
  test('uses the dedicated evaluation key and never the Production Gemini key', () => {
    assert.match(index, /LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY/);
    assert.equal(/['"]GEMINI_API_KEY['"]/.test(index), false);
  });
  test('the account comes only from the verified JWT subject', () => {
    assert.match(index, /const user = await requireUser\(req\)/);
    assert.match(index, /user\.id,/);
  });
  test('consent reads the latest receipt of the SAME policy herkeys-ai enforces', () => {
    const policy = /CURRENT_AI_POLICY = '([^']+)'/.exec(index)[1];
    assert.ok(ai.includes(`'${policy}'`));
    assert.match(index, /\.order\('recorded_at', \{ ascending: false \}\)\s*\.limit\(1\)/);
  });
  test('nothing is written: no insert, update, upsert or delete', () => {
    for (const src of [index, readFileSync('supabase/functions/_shared/lifeIntelligence/handler.ts', 'utf8')]) {
      assert.equal(/\.(insert|update|upsert|delete)\(/.test(src), false);
    }
  });
});
