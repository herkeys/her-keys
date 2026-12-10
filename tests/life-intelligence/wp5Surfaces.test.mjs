/**
 * Life Intelligence Phase II · WP5 shared surface (OD-LI-05), with the experiment OFF (the default build configuration).
 *
 * Proves: the flag is off by default and can never be on in a real household; with it off, Today and Talk It Out render
 * nothing new and call nothing; the shared model de-duplicates against Today's own Daily Load decision and One Move, is
 * deterministic, calls no model and changes no state. The flag-ON render path is in wp5Enabled.test.mjs (its own process,
 * because the flag is read once at module load, as Expo inlines it).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { describe, test } from 'node:test';

import { lifeIntelligenceEnabled } from '../../src/config/lifeIntelligence.ts';
import { LIFE_INTELLIGENCE_ON, LifeInsightsCard, TalkItOutLifeInsights, TodayLifeInsights } from '../../src/features/life-intelligence/LifeInsightsCard.tsx';
import { MAX_INSIGHTS, lifeInsightsFor } from '../../src/features/life-intelligence/model/lifeInsightsView.ts';
import { render } from '../support/render.tsx';
import { HELDOUT } from './heldout.mjs';
import { ALL_SCENARIOS, DAY, NOW } from './scenarios.mjs';

const byId = (list, id) => list.map((m) => m()).find((s) => s.id === id);
const read = (p) => readFileSync(p, 'utf8');

describe('the experiment is off by default and never on for a real household', () => {
  test('the gate', () => {
    assert.equal(lifeIntelligenceEnabled('demo', undefined), false);
    assert.equal(lifeIntelligenceEnabled('demo', '0'), false);
    assert.equal(lifeIntelligenceEnabled('demo', 'true'), false);
    assert.equal(lifeIntelligenceEnabled('empty', '1'), false, 'a real household never sees it, whatever the variable says');
    assert.equal(lifeIntelligenceEnabled('demo', '1'), true);
  });
  test('this build is off, and both surfaces render nothing (no hook, no store, no reasoning)', async () => {
    assert.equal(LIFE_INTELLIGENCE_ON, false);
    // Rendered with NO store provider: if either touched the store or reasoned, it would throw.
    for (const el of [React.createElement(TodayLifeInsights, { oneMoveKey: null }), React.createElement(TalkItOutLifeInsights)]) {
      const r = await render(el);
      assert.equal(r.toJSON(), null);
      r.unmount();
    }
  });
});

describe('placement leaves the existing screens intact', () => {
  test('Today: after its own composed sections, inside the primary column, before tomorrow/momentum/Talk It Out', () => {
    const src = read('src/features/today/TodayBriefing.tsx');
    const at = (t) => src.indexOf(t);
    assert.ok(at('view.composition.map') < at('<TodayLifeInsights') && at('<TodayLifeInsights') < at('secondary={'));
    assert.ok(at('<TodayLifeInsights') < at('<TomorrowReminderCard'));
  });
  test('Talk It Out: one line added above the unchanged conversation; the contract and engine are untouched', () => {
    const src = read('src/features/talk-it-out/TalkItOutView.tsx');
    assert.ok(src.indexOf('<TalkItOutLifeInsights />') < src.indexOf('{messages.map('));
    for (const f of ['src/features/talk-it-out/engine.ts', 'src/features/talk-it-out/providerContract.ts']) assert.equal(read(f).includes('life-intelligence'), false, f);
  });
  test('the shared layer is presentation only: no network, storage, store writes or provider', () => {
    for (const f of ['src/features/life-intelligence/model/lifeInsightsView.ts', 'src/features/life-intelligence/LifeInsightsCard.tsx']) {
      const src = read(f);
      assert.doesNotMatch(src, /fetch\(|AsyncStorage|SecureStore|supabase|commit\(|dispatch\(|reasonAboutLife|\bprovider\b|complete\(/i, f);
    }
  });
});

describe('one shared model, de-duplicated', () => {
  test('a bunched deadline is said once, as the cluster (LI-P2-07)', () => {
    const s = byId(HELDOUT, 'H16');
    const section = lifeInsightsFor(s.state, NOW, DAY, { surface: 'talk' });
    const codes = section.items.map((i) => i.code);
    assert.ok(codes.includes('deadline_cluster'));
    assert.equal(codes.includes('deadline_unplanned'), false);
  });
  test('Today leaves today-only load findings to the Daily Load decision; Talk It Out still explains them', () => {
    const s = byId(HELDOUT, 'H08'); // two fixed plans overlap today
    assert.equal(lifeInsightsFor(s.state, NOW, DAY, { surface: 'today' }), null);
    assert.ok(lifeInsightsFor(s.state, NOW, DAY, { surface: 'talk' }).items.some((i) => i.code === 'fixed_overlap'));
  });
  test('whatever One Move already names is not repeated', () => {
    const s = byId(HELDOUT, 'H10'); // child coverage gap on the physio appointment
    const all = lifeInsightsFor(s.state, NOW, DAY, { surface: 'today' });
    assert.ok(all.items.some((i) => i.code === 'child_coverage_gap'));
    const physio = s.state.events.find((e) => e.title === 'Eli physio');
    const without = lifeInsightsFor(s.state, NOW, DAY, { surface: 'today', oneMoveKey: `event:${physio.id}` });
    assert.equal(without?.items.some((i) => i.code === 'child_coverage_gap') ?? false, false);
  });
  test('bounded, essential first, the rest counted', () => {
    for (const make of [...ALL_SCENARIOS, ...HELDOUT]) {
      const s = make();
      const section = lifeInsightsFor(s.state, NOW, DAY, { surface: 'talk' });
      if (!section) continue;
      assert.ok(section.items.length <= MAX_INSIGHTS);
      const ranks = section.items.map((i) => ({ essential: 0, important: 1, helpful: 2 })[i.severity]);
      assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), s.id);
    }
  });
  test('deterministic and read-only: same state, same answer; the state is not changed', () => {
    for (const make of [...ALL_SCENARIOS, ...HELDOUT]) {
      const s = make();
      const before = JSON.stringify(s.state);
      const a = lifeInsightsFor(s.state, NOW, DAY, { surface: 'today' });
      const b = lifeInsightsFor(s.state, NOW, DAY, { surface: 'today' });
      assert.deepEqual(a, b, s.id);
      assert.equal(JSON.stringify(s.state), before, s.id);
    }
  });
  test('she sees her own words on her own device (refs rendered), and an empty household shows nothing', () => {
    const s = byId(HELDOUT, 'H10');
    const text = JSON.stringify(lifeInsightsFor(s.state, NOW, DAY, { surface: 'talk' }));
    assert.match(text, /Eli physio/);
    assert.doesNotMatch(text, /\[[a-z]\d{1,3}\]/);
    assert.equal(lifeInsightsFor(byId(ALL_SCENARIOS, 'S11').state, NOW, DAY, { surface: 'today' }), null);
  });
});

describe('presentation and accessibility', () => {
  const section = {
    surface: 'today', heading: 'Across your week', moreCount: 2,
    items: [{ key: 'k1', code: 'child_coverage_gap', severity: 'essential', title: 'A child’s plan has no one on it', text: 'Eli physio overlaps Workshop.', why: 'Settling who takes it helps.' }],
  };
  test('a header, one accessible element per insight that reads all of it, the rest counted, and no buttons', async () => {
    const r = await render(React.createElement(LifeInsightsCard, { section }));
    const root = r.root;
    assert.equal(root.findAll((n) => n.props?.accessibilityRole === 'header').length >= 1, true);
    const rows = root.findAll((n) => n.type === 'View' && n.props?.accessible === true);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].props.accessibilityLabel, 'A child’s plan has no one on it. Eli physio overlaps Workshop. Settling who takes it helps.');
    const text = root.findAllByType('Text').map((t) => [].concat(t.props.children).join('')).join(' | ');
    assert.match(text, /and 2 more/);
    assert.match(text, /Nothing here changes on its own/);
    assert.equal(root.findAllByType('Pressable').length, 0, 'it explains; it changes nothing');
    r.unmount();
  });
});
