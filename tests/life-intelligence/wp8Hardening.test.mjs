/**
 * Life Intelligence Phase III · WP8 privacy and server hardening. Fictional households only; no network.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { ALLOWED_LABELS as DEVICE_LABELS } from '../../src/domain/intelligence/genericLabels.ts';
import { reasonAboutLife } from '../../src/domain/intelligence/lifeReasoning.ts';
import { ALLOWED_LABELS as SERVER_LABELS, MAX_REQUEST_BYTES, parseReasoningRequest } from '../../supabase/functions/_shared/lifeIntelligence/contract.ts';
import {
  BodyTooLarge, CALLS_PER_REQUEST, EXPERIMENT_MODE, createMemoryBudget, handleLifeReasoning, readBounded, sha256Hex, spendControlsFrom,
} from '../../supabase/functions/_shared/lifeIntelligence/handler.ts';
import { faithfulAnswer } from './providers.mjs';
import { DAY, NOW, at, household } from './scenarios.mjs';

const today = { kind: 'day', date: DAY };
/** Titles a real household might type: medical, school, third parties, confidential, financial, several languages. */
const SENSITIVE = [
  ['Chimiothérapie à l’hôpital Necker', ['Chimioth', 'Necker', 'hôpital']],
  ['Termin beim Psychiater Dr. Weber', ['Psychiater', 'Weber']],
  ['Cita con el pediatra – Colegio San José', ['pediatra', 'Colegio', 'José']],
  ['家长会 北京第一小学', ['家长会', '北京']],
  ['IEP meeting at Lincoln Middle School', ['IEP', 'Lincoln', 'Middle School']],
  ['Divorce mediation — confidential', ['Divorce', 'mediation', 'confidential']],
  ['Pay Visa 4111 1111 1111 1111', ['4111', 'Visa']],
  ['Neighbour Raj’s ankle surgery pickup', ['Raj', 'surgery', 'ankle']],
  ['Methadone clinic', ['Methadone', 'clinic']],
  ['HIV test results', ['HIV']],
];

async function captureFor(state, text) {
  let sent = null;
  await reasonAboutLife(state, text, { nowMs: NOW, aiConsent: true, provider: { async complete(r) { sent = r.input; return { answer: faithfulAnswer(r.input) }; } } });
  return sent;
}

function sensitiveHousehold() {
  const h = household().child('kid', 'Juniper', '2017-07-07').person('oma', 'Oma Ingrid', 'grandparent');
  SENSITIVE.forEach(([title], i) => {
    if (i % 2 === 0) h.event(`e${i}`, { title, categoryId: i % 4 === 0 ? 'cat-kids' : 'cat-home', startsAt: at(8 + i), endsAt: at(8 + i, 30) });
    else h.task(`t${i}`, { title, categoryId: 'cat-home', durationMinutes: 20, plan: today });
  });
  h.meal('m', { date: DAY, title: 'Gluten-free dinner for Juniper (celiac)', categoryId: 'cat-meals', slot: 'dinner' }, 30);
  return h;
}

describe('LI-S03: no user-written title, name or identifier reaches a request', () => {
  test('every label is from the fixed generic vocabulary, and none of her words appear', async () => {
    const h = sensitiveHousehold();
    const sent = await captureFor(h.state, 'Is today too much?');
    for (const f of sent.context.facts) assert.ok(DEVICE_LABELS[f.kind].includes(f.untrustedLabel), `${f.kind}: ${f.untrustedLabel}`);
    const text = JSON.stringify(sent);
    for (const [, words] of SENSITIVE) for (const w of words) assert.ok(!text.includes(w), w);
    for (const w of ['Juniper', 'Ingrid', 'celiac', 'Gluten', '2017-07-07']) assert.ok(!text.includes(w), w);
    assert.equal(parseReasoningRequest(sent, Buffer.byteLength(text)).ok, true);
  });

  test('her own words are still shown to HER: the device keeps them for rendering', async () => {
    const h = sensitiveHousehold();
    const out = await reasonAboutLife(h.state, 'Is today too much?', { nowMs: NOW, aiConsent: false });
    assert.ok([...out.refs.localLabels.values()].includes('IEP meeting at Lincoln Middle School'));
  });

  test('names Her Keys knows are removed from her typed message (any script, possessive or not)', async () => {
    const sent = await captureFor(sensitiveHousehold().state, 'Can juniper’s pickup and Oma Ingrid’s visit both happen today?');
    assert.match(sent.untrustedUserMessage, /\[child\] pickup and \[person\] visit/);
    assert.ok(!/juniper|ingrid/i.test(sent.untrustedUserMessage));
  });

  test('the server refuses any label outside the vocabulary — even text a regex would pass', async () => {
    const base = await captureFor(household().task('t', { title: 'Laundry', categoryId: 'cat-home', durationMinutes: 30, plan: today }).state, 'Is today too much?');
    for (const [title] of [...SENSITIVE, ['Laundry'], ['Pick up Juniper']]) {
      const bad = structuredClone(base);
      bad.context.facts.find((f) => f.kind === 'task').untrustedLabel = title;
      const r = parseReasoningRequest(bad, Buffer.byteLength(JSON.stringify(bad)));
      assert.equal(r.ok, false, title);
      assert.ok(r.violations.includes('fact_label_task'), title);
    }
  });

  test('device and server vocabularies are identical', () => {
    assert.deepEqual(Object.fromEntries(Object.entries(DEVICE_LABELS).map(([k, v]) => [k, [...v].sort()])), Object.fromEntries(Object.entries(SERVER_LABELS).map(([k, v]) => [k, [...v].sort()])));
  });
});

// ------------------------------------------------------------------------------------------------------- server ---
const ACCOUNT = 'synthetic-1';
const SPEND = { ceilingUsd: 5, inputUsdPerMTok: 0.5, outputUsdPerMTok: 3 };
async function validBody() {
  const sent = await captureFor(household().task('t', { title: 'Laundry', categoryId: 'cat-home', durationMinutes: 30, plan: today }).state, 'Is today too much?');
  return JSON.stringify(sent);
}
function deps(over = {}) {
  const calls = { provider: 0, body: 0 };
  const d = {
    mode: EXPERIMENT_MODE, syntheticAccounts: new Set([ACCOUNT]), syntheticDigests: new Set(), consent: async () => 'granted',
    provider: { configured: () => true, async extract({ user }) { calls.provider += 1; return { ok: true, text: JSON.stringify(faithfulAnswer(JSON.parse(user))), tokens: { input: 1000, output: 300 } }; } },
    budget: createMemoryBudget({ maxCallsPerAccountPerDay: 100, maxCallsTotalPerDay: 100, ceilingUsd: SPEND.ceilingUsd }),
    spend: SPEND, nowMs: () => NOW, log: () => {}, newRequestId: () => 'r', ...over,
  };
  return { d, calls };
}
const reader = (text, calls) => async (max) => { calls.body += 1; if (Buffer.byteLength(text) > max) throw new BodyTooLarge(); return text; };

describe('size: refused before parsing', () => {
  test('a declared Content-Length over the cap is refused without reading', async () => {
    const req = new Request('http://x', { method: 'POST', body: 'x'.repeat(10), headers: { 'content-length': String(MAX_REQUEST_BYTES + 1) } });
    await assert.rejects(readBounded(req, MAX_REQUEST_BYTES), BodyTooLarge);
  });

  test('a streamed body is cut off the moment it passes the cap, and the stream is cancelled', async () => {
    let pulled = 0;
    let cancelled = false;
    const stream = new ReadableStream({ pull(c) { pulled += 1; c.enqueue(new Uint8Array(8_000)); }, cancel() { cancelled = true; } });
    const req = new Request('http://x', { method: 'POST', body: stream, duplex: 'half' });
    await assert.rejects(readBounded(req, MAX_REQUEST_BYTES), BodyTooLarge);
    assert.ok(pulled <= 5 && cancelled);
    assert.equal(await readBounded(new Request('http://x', { method: 'POST', body: 'hello' }), 10), 'hello');
  });

  test('the handler answers 413 and never parses or calls the provider', async () => {
    const { d, calls } = deps();
    const res = await handleLifeReasoning(d, ACCOUNT, reader('{"a":"' + 'x'.repeat(MAX_REQUEST_BYTES) + '"}', calls));
    assert.deepEqual([res.status, res.body.reason, calls.provider], [413, 'too_large', 0]);
  });
});

describe('synthetic content: the account allow-list is not enough', () => {
  test('a valid request from an allow-listed account is refused unless its exact body is a registered fictional digest', async () => {
    const body = await validBody();
    const { d, calls } = deps();
    const refused = await handleLifeReasoning(d, ACCOUNT, reader(body, calls));
    assert.deepEqual([refused.status, refused.body.reason, calls.provider], [403, 'not_registered_synthetic_content', 0]);
    const ok = await handleLifeReasoning({ ...d, syntheticDigests: new Set([await sha256Hex(body)]) }, ACCOUNT, reader(body, calls));
    assert.equal(ok.status, 200);
    const altered = body.replace('"Household task"', '"Household task" ');
    const tampered = await handleLifeReasoning({ ...d, syntheticDigests: new Set([await sha256Hex(body)]) }, ACCOUNT, reader(altered, calls));
    assert.equal(tampered.status, 403);
  });
});

describe('provider deadline, cancellation and exceptions', () => {
  const ready = async () => { const body = await validBody(); return { body, digests: new Set([await sha256Hex(body)]) }; };

  test('a provider that never answers is cut off by the handler’s own deadline (504)', async () => {
    const { body, digests } = await ready();
    const { d, calls } = deps({ syntheticDigests: digests, deadlineMs: 50, provider: { configured: () => true, extract: () => new Promise(() => {}) } });
    const t0 = Date.now();
    const res = await handleLifeReasoning(d, ACCOUNT, reader(body, calls));
    assert.equal(res.status, 504);
    assert.ok(Date.now() - t0 < 2_000);
  });

  for (const [label, extract] of [['throws synchronously', () => { throw new Error('boom'); }], ['rejects', async () => { throw new Error('boom'); }]]) {
    test(`a provider that ${label} yields 503 and no detail`, async () => {
      const { body, digests } = await ready();
      const { d, calls } = deps({ syntheticDigests: digests, provider: { configured: () => true, extract } });
      const res = await handleLifeReasoning(d, ACCOUNT, reader(body, calls));
      assert.deepEqual([res.status, res.body.reason], [503, 'ai_service_unavailable']);
      assert.ok(!JSON.stringify(res.body).includes('boom'));
    });
  }
});

describe('budget: atomic, spend-capped, fail-closed', () => {
  test('ten concurrent requests against room for three: exactly three reach the provider', async () => {
    const body = await validBody();
    const { d, calls } = deps({
      syntheticDigests: new Set([await sha256Hex(body)]),
      budget: createMemoryBudget({ maxCallsPerAccountPerDay: 3 * CALLS_PER_REQUEST, maxCallsTotalPerDay: 100, ceilingUsd: 100 }),
    });
    const statuses = await Promise.all(Array.from({ length: 10 }, () => handleLifeReasoning(d, ACCOUNT, reader(body, calls)).then((r) => r.status)));
    assert.equal(statuses.filter((s) => s === 200).length, 3);
    assert.equal(statuses.filter((s) => s === 429).length, 7);
    assert.equal(calls.provider, 3);
  });

  test('the worst-case spend is reserved before the call; a tiny ceiling refuses before the provider', async () => {
    const body = await validBody();
    const { d, calls } = deps({ syntheticDigests: new Set([await sha256Hex(body)]), budget: createMemoryBudget({ maxCallsPerAccountPerDay: 100, maxCallsTotalPerDay: 100, ceilingUsd: 0.001 }) });
    const res = await handleLifeReasoning(d, ACCOUNT, reader(body, calls));
    assert.deepEqual([res.status, calls.provider], [429, 0]);
  });

  test('settling returns the unused reservation; unknown token counts settle at the worst case', () => {
    const b = createMemoryBudget({ maxCallsPerAccountPerDay: 10, maxCallsTotalPerDay: 10, ceilingUsd: 1 });
    assert.equal(b.reserve('a', 2, 0.4), true);
    b.settle('a', 0.4, 0.01);
    assert.ok(Math.abs(b.snapshot().spentUsd - 0.01) < 1e-9);
    assert.equal(b.reserve('a', 2, 0.4), true);
    b.settle('a', 0.4, 0.4);
    assert.ok(Math.abs(b.snapshot().spentUsd - 0.41) < 1e-9);
  });

  test('the total-per-day ceiling holds across accounts', () => {
    const b = createMemoryBudget({ maxCallsPerAccountPerDay: 10, maxCallsTotalPerDay: 4, ceilingUsd: 10 });
    assert.deepEqual([b.reserve('a', 2, 0), b.reserve('b', 2, 0), b.reserve('c', 2, 0)], [true, true, false]);
  });

  test('instance isolation (documented limitation): each instance has its own memory budget', () => {
    const one = createMemoryBudget({ maxCallsPerAccountPerDay: 2, maxCallsTotalPerDay: 2, ceilingUsd: 1 });
    const two = createMemoryBudget({ maxCallsPerAccountPerDay: 2, maxCallsTotalPerDay: 2, ceilingUsd: 1 });
    assert.deepEqual([one.reserve('a', 2, 0.1), two.reserve('a', 2, 0.1)], [true, true]);
  });

  test('no spend controls: refused before the body is even read', async () => {
    const { d, calls } = deps({ spend: null });
    const res = await handleLifeReasoning(d, ACCOUNT, reader(await validBody(), calls));
    assert.deepEqual([res.status, res.body.reason, calls.body, calls.provider], [503, 'spend_controls_not_configured', 0, 0]);
    assert.equal(spendControlsFrom('5', '', '3'), null);
    assert.equal(spendControlsFrom('0', '1', '3'), null);
    assert.deepEqual(spendControlsFrom('5', '0.5', '3'), SPEND);
  });

  test('the deployed function wires the hardened ports (no plain req.text(), no unbounded budget)', () => {
    const src = readFileSync('supabase/functions/herkeys-life-reasoning/index.ts', 'utf8');
    assert.match(src, /readBounded\(req, maxBytes\)/);
    assert.doesNotMatch(src, /req\.text\(\)/);
    assert.match(src, /syntheticDigests: list\('LIFE_INTELLIGENCE_SYNTHETIC_DIGESTS'\)/);
    assert.match(src, /LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY/);
    assert.doesNotMatch(src, /Deno\.env\.get\('GEMINI_API_KEY'\)/);
  });
});
