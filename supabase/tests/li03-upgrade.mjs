#!/usr/bin/env node
// LIFE INTELLIGENCE PHASE III · WP9 — the POPULATED-DATABASE upgrade for the two local migrations.
//
// A database is migrated through every migration BEFORE Migration A while empty (the zero-data interlock requires that), then
// populated with real rows as real roles would write them — a capacity profile, a meal, a confirmed and a candidate pattern with
// an evidence link — and only THEN do Migrations A and B run over it. The check: every existing row is unchanged, every new column
// reads "not set", every rule holds on the old rows, and the new columns can be written afterwards.
//
//   node supabase/tests/li03-upgrade.mjs
//
// LOCAL ONLY. It creates and drops only `li03up_upgrade` in the local container. It never contacts a remote project.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADDITIVE_CHAIN, BASELINE, SHIPPING, migrationPath } from './migration-chain.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CONTAINER = process.env.HERKEYS_LOCAL_DB_CONTAINER ?? 'supabase_db_Her_Keys';
const DB = 'li03up_upgrade';
const LI03 = ['LI03_CAPACITY', 'LI03_PATTERN'];

const run = (db, sql) => execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db, '-Atq', '-f', '-'],
  { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();
const file = (db, path) => run(db, readFileSync(path, 'utf8'));
let failures = 0;
const check = (name, ok, detail = '') => { if (!ok) failures += 1; console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${detail}`}`); };

run('postgres', `DROP DATABASE IF EXISTS ${DB} WITH (FORCE);`);
run('postgres', `CREATE DATABASE ${DB};`);
try {
  file(DB, join(HERE, 'helpers', '00-auth-stub.sql'));
  file(DB, migrationPath(BASELINE));
  file(DB, migrationPath(SHIPPING));
  const before = ADDITIVE_CHAIN.filter((m) => !LI03.includes(m.owner));
  const ours = ADDITIVE_CHAIN.filter((m) => LI03.includes(m.owner));
  check('the two LI03 migrations are the LAST two in the chain (nothing after them depends on them)', ADDITIVE_CHAIN.slice(-2).every((m) => LI03.includes(m.owner)) && ours.length === 2);
  for (const m of before) file(DB, migrationPath(m.file));
  file(DB, join(HERE, 'helpers', '05-test-defaults.sql'));
  run(DB, `BEGIN;\n${readFileSync(join(HERE, 'helpers', '10-fixtures.sql'), 'utf8')}\nCOMMIT;`);

  // ---- populate, as the household's own owner would have written these rows before the upgrade
  const ua = '11111111-1111-4111-8111-111111111111';
  const hh = run(DB, `select household_id from public.household_members where profile_id='${ua}' and role='owner'`);
  const cat = run(DB, `select id from public.household_categories where household_id='${hh}' and local_id='cat-meals'`);
  run(DB, `
    INSERT INTO public.capacity_profiles (household_id, profile_id, local_id, day_start_minutes, day_end_minutes, transition_buffer_minutes, producer, confidence, origin_created_at, origin_updated_at)
      VALUES ('${hh}', '${ua}', 'capacity', 420, 1260, 30, 'user-action', NULL, now(), now());
    INSERT INTO public.meal_plan_entries (household_id, local_id, meal_date, title, category_id, scope, prep_minutes, producer, origin_created_at, origin_updated_at)
      VALUES ('${hh}', 'up-meal', '2026-12-10', 'Dinner', '${cat}', 'household', 45, 'user-action', now(), now());
    INSERT INTO public.patterns (household_id, profile_id, local_id, kind, weekday, status, first_observed_on, last_observed_on, producer, confidence, origin_created_at, origin_updated_at)
      VALUES ('${hh}', '${ua}', 'up-confirmed', 'deferral', 3, 'confirmed', '2026-10-14', '2026-12-09', 'ai-inference', 'established', now(), now()),
             ('${hh}', '${ua}', 'up-candidate', 'deferral', 1, 'candidate', '2026-10-12', '2026-12-07', 'ai-inference', 'possible', now(), now());`);
  const snapshot = () => run(DB, `select md5(string_agg(t, '|' order by t)) from (
      select 'c:' || row(c.id, c.day_start_minutes, c.day_end_minutes, c.transition_buffer_minutes, c.revision, c.updated_at)::text as t from public.capacity_profiles c
      union all select 'm:' || row(m.id, m.title, m.prep_minutes, m.meal_slot, m.status, m.revision, m.updated_at)::text from public.meal_plan_entries m
      union all select 'p:' || row(p.id, p.status, p.weekday, p.confidence, p.revision, p.updated_at)::text from public.patterns p) x`);
  const logBefore = run(DB, 'select count(*) from public.change_log');
  const before5 = snapshot();

  // ---- upgrade
  for (const m of ours) file(DB, migrationPath(m.file));

  check('upgrade: every existing capacity, meal and pattern row is byte-for-byte unchanged (values, revision, updated_at)', snapshot() === before5);
  check('upgrade: the migrations wrote no change_log entry (no row was rewritten, so no device re-pulls anything)', run(DB, 'select count(*) from public.change_log') === logBefore);
  check('upgrade: every new column reads "not set" on the old rows',
    run(DB, `select bool_and(work_start_minutes is null and work_end_minutes is null and preferred_daily_load_minutes is null and weekday_capacity_minutes is null) from public.capacity_profiles`) === 't'
    && run(DB, `select bool_and(cleanup_minutes is null and effort_source is null and prep_task_id is null) from public.meal_plan_entries`) === 't'
    && run(DB, `select bool_and(minutes_kept_free is null and decided_on is null and evidence_weeks is null and review_status is null) from public.patterns`) === 't');
  check('upgrade: every new rule is VALIDATED (not NOT VALID) and holds on the old rows',
    run(DB, `select count(*) from pg_constraint where conname in ('capacity_profiles_work_window_check','capacity_profiles_preferred_load_check','capacity_profiles_weekday_capacity_check','meal_plan_entries_cleanup_minutes_check','meal_plan_entries_effort_source_check','meal_plan_entries_prep_task_fkey','patterns_kept_free_check','patterns_evidence_check','patterns_review_status_check') and convalidated`) === '9');
  // ---- and afterwards the new columns can be written on those same rows
  run(DB, `UPDATE public.capacity_profiles SET weekday_capacity_minutes = '{300,480,480,480,480,360,240}', work_start_minutes = 540, work_end_minutes = 1020 WHERE local_id = 'capacity';
           UPDATE public.patterns SET minutes_kept_free = 60, decided_on = '2026-12-10', evidence_weeks = 4, evidence_weeks_observed = 6, review_status = 'none' WHERE local_id = 'up-confirmed';
           UPDATE public.meal_plan_entries SET cleanup_minutes = 20, effort_source = 'user' WHERE local_id = 'up-meal';`);
  check('after the upgrade: the old rows accept the new values, and the existing change log records each edit',
    Number(run(DB, 'select count(*) from public.change_log')) === Number(logBefore) + 3
    && run(DB, `select weekday_capacity_minutes::text from public.capacity_profiles where local_id = 'capacity'`) === '{300,480,480,480,480,360,240}');
  let refused = '';
  try { run(DB, `UPDATE public.patterns SET minutes_kept_free = 30 WHERE local_id = 'up-candidate';`); } catch (e) { refused = String(e.stderr ?? e.message); }
  check('after the upgrade: an old candidate still cannot be given room kept free', /patterns_kept_free_check/.test(refused));
} catch (err) {
  failures += 1;
  console.error('UPGRADE ERROR:', err.stderr ?? err.message);
} finally {
  run('postgres', `DROP DATABASE IF EXISTS ${DB} WITH (FORCE);`);
}
console.log(failures === 0 ? '\nli03 upgrade: all checks passed' : `\nli03 upgrade: ${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
