/**
 * Life Intelligence Phase II · WP5 with the experiment ON, as an internal demo build would be configured.
 * Its own process: the flag is read once at module load (Expo inlines it), so the env is set BEFORE the import.
 *
 * Honest scope (tests/support/rn-stub.tsx): structure, copy, accessibility and behaviour on the real store. Pixels, native
 * layout and VoiceOver/TalkBack themselves are NOT verified here (no device run in this package).
 */
process.env.EXPO_PUBLIC_HERKEYS_LIFE_INTELLIGENCE = '1';
process.env.EXPO_PUBLIC_HERKEYS_DATA_MODE = 'demo';

import assert from 'node:assert/strict';
import React from 'react';
import TestRenderer from 'react-test-renderer';
import { after, test } from 'node:test';

const { LIFE_INTELLIGENCE_ON, TodayLifeInsights, TalkItOutLifeInsights } = await import('../../src/features/life-intelligence/LifeInsightsCard.tsx');
const { AppStateProvider } = await import('../../src/store/AppStateProvider.tsx');
const { createAppStateRepository } = await import('../../src/persistence/appStateRepository.ts');
const { createMemoryStorage } = await import('../../src/persistence/storageAdapter.ts');
const { createAppStore } = await import('../../src/state/appStore.ts');
const { render } = await import('../support/render.tsx');
const { windowMetrics } = await import('../support/rn-stub.tsx');
const { HELDOUT } = await import('./heldout.mjs');
const { NOW, TZ } = await import('./scenarios.mjs');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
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
const textOf = (r) => r.root.findAllByType('Text').map((t) => [].concat(t.props.children).join('')).join(' | ');
const h = (id) => HELDOUT.map((m) => m()).find((s) => s.id === id);

test('the demo build turns it on', () => {
  assert.equal(LIFE_INTELLIGENCE_ON, true);
});

test('Today shows her week from her own records, and nothing that changes anything', async () => {
  const s = h('H10');
  const store = await storeWith(s.state);
  const before = JSON.stringify(store.getSnapshot?.() ?? null);
  const r = await render(React.createElement(AppStateProvider, { store }, React.createElement(TodayLifeInsights, { oneMoveKey: null })));
  mounted.push(r);
  const text = textOf(r);
  assert.match(text, /Across your week/);
  assert.match(text, /A child’s plan has no one on it/);
  assert.match(text, /Eli physio/);
  assert.equal(r.root.findAllByType('Pressable').length, 0);
  assert.equal(JSON.stringify(store.getSnapshot?.() ?? null), before, 'rendering changed nothing');
});

test('Talk It Out shows the same layer, including what Today leaves to the Daily Load decision', async () => {
  const store = await storeWith(h('H08').state);
  const r = await render(React.createElement(AppStateProvider, { store }, React.createElement(TalkItOutLifeInsights)));
  mounted.push(r);
  assert.match(textOf(r), /Looking across your week[\s\S]*Two fixed plans overlap/);
  const today = await render(React.createElement(AppStateProvider, { store }, React.createElement(TodayLifeInsights, { oneMoveKey: null })));
  mounted.push(today);
  assert.equal(today.toJSON(), null, 'Today does not repeat a today-only overlap the Daily Load decision already shows');
});

test('a calm household shows nothing at all (no empty box)', async () => {
  const store = await storeWith(h('H11').state);
  const r = await render(React.createElement(AppStateProvider, { store }, React.createElement(TodayLifeInsights, { oneMoveKey: null })));
  mounted.push(r);
  assert.equal(r.toJSON(), null);
});

test('adaptive: the same content and labels on a phone, an iPad two-pane window and at 200% text', async () => {
  const store = await storeWith(h('H16').state);
  const seen = [];
  for (const metrics of [{ width: 390, height: 844, fontScale: 1 }, { width: 1194, height: 834, fontScale: 1 }, { width: 390, height: 844, fontScale: 2 }]) {
    Object.assign(windowMetrics, metrics);
    const r = await render(React.createElement(AppStateProvider, { store }, React.createElement(TalkItOutLifeInsights)));
    mounted.push(r);
    const labels = r.root.findAll((n) => n.type === 'View' && n.props?.accessible === true).map((n) => n.props.accessibilityLabel);
    assert.ok(labels.length >= 1 && labels.every((l) => typeof l === 'string' && l.length > 10));
    seen.push(JSON.stringify([textOf(r), labels]));
  }
  Object.assign(windowMetrics, { width: 390, height: 844, scale: 3, fontScale: 1 });
  assert.equal(new Set(seen).size, 1, 'nothing is dropped or reordered by window size or text size');
});
