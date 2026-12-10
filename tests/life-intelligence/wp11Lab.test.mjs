/**
 * Life Intelligence Phase III · WP11 — the experimental lab with the experiment ON (its own process: the flag is read at load).
 *
 * On the REAL store: the seven surfaces render for the fictional demo household; every button goes through a validated domain
 * transition; a real household sees nothing even with the flag on. Honest scope: structure, copy, accessibility and behaviour
 * through the store. Pixels and native layout are WP13 native evidence, not this file.
 */
process.env.EXPO_PUBLIC_HERKEYS_LIFE_INTELLIGENCE = '1';
process.env.EXPO_PUBLIC_HERKEYS_DATA_MODE = 'demo';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import TestRenderer from 'react-test-renderer';
import { after, describe, test } from 'node:test';

const { TodayLifeIntelligenceLab, labViewFor } = await import('../../src/features/life-intelligence/LifeIntelligenceLab.tsx');
const { labAvailable, talkItOutArchitecture, mealPanel, oneMoveFromFindings, actionableFindings } = await import('../../src/features/life-intelligence/model/labView.ts');
const { AppStateProvider } = await import('../../src/store/AppStateProvider.tsx');
const { createAppStateRepository } = await import('../../src/persistence/appStateRepository.ts');
const { createMemoryStorage } = await import('../../src/persistence/storageAdapter.ts');
const { createAppStore } = await import('../../src/state/appStore.ts');
const { render } = await import('../support/render.tsx');
const { setMealEffort, addMeal } = await import('../../src/domain/meals.ts');
const { validateAppState } = await import('../../src/domain/state.ts');
const { materializeDemoState } = await import('../../src/data/seed/demoHousehold.ts');
const { DAY, NOW, TZ, at, household, makeCtx } = await import('./scenarios.mjs');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// In the app the lab and the store read the SAME device clock (Date.now). This store is pinned to the fixture day, so the device
// clock is pinned to the same moment; otherwise a proposal would be issued at the real date and correctly refused as expired.
Date.now = () => NOW;
const mounted = [];
after(async () => {
  await TestRenderer.act(async () => { for (const r of mounted.splice(0)) r.unmount(); });
});

async function storeWith(state) {
  const repository = createAppStateRepository({ storage: createMemoryStorage({}), appVersion: '1.0.0-test', now: () => NOW, quarantineCorruptState: true });
  const store = createAppStore({ repository, mode: 'empty', now: () => NOW, timeZone: () => TZ });
  await store.hydrate();
  await store.commit(() => state);
  await store.flush();
  return store;
}
const textOf = (node) => node.findAllByType('Text').map((t) => [].concat(t.props.children).join('')).join(' | ');
const press = async (r, label) => {
  const button = r.root.findAll((n) => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function')[0];
  assert.ok(button, `no control labelled ${label}`);
  await TestRenderer.act(async () => { button.props.onPress(); });
  await TestRenderer.act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};
const today = { kind: 'day', date: DAY };

/** The fictional demo household shape (origin demo), overloaded today, with a meal and a helper. */
function demoDay() {
  const h = household()
    .person('dana', 'Dana')
    .child('maya', 'Maya', '2017-03-02')
    .task('fence', { title: 'Paint fence', categoryId: 'cat-home', durationMinutes: 500, plan: today })
    .task('pantry', { title: 'Reorganize pantry', categoryId: 'cat-home', durationMinutes: 500, plan: today })
    .task('cook', { title: 'Make lasagna', categoryId: 'cat-meals', durationMinutes: 30, plan: today })
    .task('private', { title: 'Journal', categoryId: 'cat-wellbeing', durationMinutes: 20, plan: today });
  const withMeal = addMeal(h.state, h.ctx, { title: 'Lasagna', date: DAY, slot: 'dinner' });
  return { ...h, state: { ...withMeal.state, origin: 'demo' }, mealId: withMeal.id };
}

describe('WP11 · gates', () => {
  test('the lab needs BOTH the flag and the fictional household', () => {
    assert.equal(labAvailable({ origin: 'demo' }, true), true);
    assert.equal(labAvailable({ origin: 'empty' }, true), false);
    assert.equal(labAvailable({ origin: 'demo' }, false), false);
  });

  test('a REAL household with the flag on renders nothing', async () => {
    const d = demoDay();
    const store = await storeWith({ ...d.state, origin: 'empty' });
    const r = await render(React.createElement(AppStateProvider, { store }, React.createElement(TodayLifeIntelligenceLab)));
    mounted.push(r);
    assert.equal(r.toJSON(), null);
  });
});

describe('WP11 · the seven surfaces on the real store', () => {
  test('all seven render for the demo household; rendering changes nothing', async () => {
    const d = demoDay();
    const store = await storeWith(d.state);
    const before = JSON.stringify(store.getSnapshot().state);
    const r = await render(React.createElement(AppStateProvider, { store }, React.createElement(TodayLifeIntelligenceLab)));
    mounted.push(r);
    const text = textOf(r.root);
    for (const heading of ['Experimental: Life Intelligence lab', 'If you do one thing', 'What Her Keys noticed', 'Let something go today', 'Your day', 'Meal prep and cleanup', 'Patterns to review', 'How Talk It Out would think']) {
      assert.match(text, new RegExp(heading), heading);
    }
    assert.match(text, /Nothing leaves this phone/);
    const sent = text.match(/it would send: “([^”]*)”/);
    assert.ok(sent, 'the redaction example is shown');
    assert.doesNotMatch(sent[1], /Maya/, 'what would be sent never carries her child’s name');
    assert.equal(JSON.stringify(store.getSnapshot().state), before);
  });

  test('4 · let a task go, then undo it, through the bound approval and the boundary', async () => {
    const d = demoDay();
    const store = await storeWith(d.state);
    const r = await render(React.createElement(AppStateProvider, { store }, React.createElement(TodayLifeIntelligenceLab)));
    mounted.push(r);
    const offer = r.root.findAll((n) => typeof n.props.accessibilityLabel === 'string' && n.props.accessibilityLabel === 'Let it go today')[0];
    assert.ok(offer, 'an offer is shown');
    await TestRenderer.act(async () => { offer.props.onPress(); });
    await TestRenderer.act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const dropped = store.getSnapshot().state.tasks.filter((t) => t.status === 'archived');
    assert.equal(dropped.length, 1);
    assert.match(textOf(r.root), /You can undo this/);
    await press(r, 'Undo');
    assert.equal(store.getSnapshot().state.tasks.filter((t) => t.status === 'archived').length, 0);
    assert.match(textOf(r.root), /Back on today’s list/);
    assert.equal(validateAppState(store.getSnapshot().state).ok, true);
  });

  test('1 · capacity settings change only through setCapacity, and say whose setting it is', async () => {
    const d = demoDay();
    const store = await storeWith(d.state);
    const r = await render(React.createElement(AppStateProvider, { store }, React.createElement(TodayLifeIntelligenceLab)));
    mounted.push(r);
    assert.match(textOf(r.root), /Her Keys default/);
    await press(r, 'End earlier');
    const c = store.getSnapshot().state.capacity;
    assert.equal(c.dayEndMinutes, 22 * 60 - 30);
    assert.match(textOf(r.root), /your setting/);
  });

  test('2 · meal prep and cleanup are hers, typed, never estimated; the link is to a household task only', async () => {
    const d = demoDay();
    const store = await storeWith(d.state);
    const r = await render(React.createElement(AppStateProvider, { store }, React.createElement(TodayLifeIntelligenceLab)));
    mounted.push(r);
    assert.match(textOf(r.root), /Prep not entered/);
    await press(r, 'Prep +15');
    await press(r, 'Cleanup +15');
    const meal = store.getSnapshot().state.meals.find((m) => m.id === d.mealId);
    assert.deepEqual([meal.prepMinutes, meal.cleanupMinutes, meal.effortSource], [15, 15, 'user']);
    const chips = r.root.findAll((n) => n.props.accessibilityRole === 'button' && /Prepared by/.test(textOf(n)) && typeof n.props.onPress === 'function');
    assert.ok(chips.every((c) => !/Journal/.test(textOf(c))), 'a personal task is never offered as a meal’s prep');
  });
});

describe('WP11 · setMealEffort (the meal transition the lab uses)', () => {
  test('rules match the database guard', () => {
    const d = demoDay();
    const ctx = makeCtx();
    const ok = setMealEffort(d.state, ctx, d.mealId, { prepMinutes: 45, prepTaskId: d.ids.cook });
    assert.equal(ok.refusal, null);
    assert.equal(validateAppState(ok.state).ok, true);
    assert.equal(setMealEffort(d.state, ctx, d.mealId, { prepMinutes: 241 }).refusal, 'invalid-minutes');
    assert.equal(setMealEffort(d.state, ctx, d.mealId, { cleanupMinutes: 2.5 }).refusal, 'invalid-minutes');
    assert.equal(setMealEffort(d.state, ctx, d.mealId, { prepTaskId: d.ids.private }).refusal, 'invalid-prep-task', 'personal');
    assert.equal(setMealEffort(d.state, ctx, d.mealId, { prepTaskId: 'missing' }).refusal, 'invalid-prep-task');
    const foreign = { ...d.state, categories: d.state.categories.map((c) => (c.id === 'cat-meals' ? { ...c, householdId: 'other' } : c)) };
    assert.equal(setMealEffort(foreign, ctx, d.mealId, { prepTaskId: d.ids.cook }).refusal, 'invalid-prep-task', 'another household');
    const cleared = setMealEffort(ok.state, ctx, d.mealId, { prepMinutes: null, cleanupMinutes: null });
    assert.equal(cleared.state.meals.find((m) => m.id === d.mealId).effortSource, null);
  });
});

describe('WP11 · findings, One Move and Talk It Out are deterministic and on-device', () => {
  test('One Move is one of the actionable findings, never a new record', () => {
    const d = demoDay();
    const findings = actionableFindings(d.state, NOW, DAY);
    const move = oneMoveFromFindings(findings);
    if (move) assert.ok(findings.includes(move));
    assert.equal(JSON.stringify(labViewFor(d.state, DAY, NOW, { accountId: null })), JSON.stringify(labViewFor(d.state, DAY, NOW, { accountId: null })), 'deterministic');
  });

  test('the Talk It Out view redacts known names in what would be sent, and sends nothing', () => {
    const d = demoDay();
    const t = talkItOutArchitecture(d.state);
    assert.match(t.redactionExample.said, /Maya/);
    assert.doesNotMatch(t.redactionExample.sent, /Maya/);
    assert.equal(t.providerConnected, false);
    assert.equal(t.consentActive, false);
  });

  test('no model, no network, no storage in the lab; Today stays synchronous', () => {
    for (const f of ['src/features/life-intelligence/LifeIntelligenceLab.tsx', 'src/features/life-intelligence/model/labView.ts']) {
      const src = readFileSync(f, 'utf8');
      assert.doesNotMatch(src, /fetch\(|supabase|AsyncStorage|gemini|herkeys-life-reasoning|await /i, f);
    }
    const today = readFileSync('src/features/today/TodayBriefing.tsx', 'utf8');
    assert.match(today, /<TodayLifeInsights oneMoveKey=\{oneMoveKeyOf\(view\)\} \/>\s*<TodayLifeIntelligenceLab \/>/, 'after Today’s own sections');
    assert.ok(mealPanel(demoDay().state, DAY).length >= 1);
  });
});

void at;
void materializeDemoState;
