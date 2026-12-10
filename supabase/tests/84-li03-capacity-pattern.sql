-- LIFE INTELLIGENCE PHASE III · WP9 — Migration A (capacity, meal effort) and Migration B (pattern ledger), attacked as real roles
-- under real RLS. LOCAL ONLY. One transaction, rolled back: no rows and no change_log entries survive for the suites after it.
--   ua = owner of household A, ub = constructed second adult in A (helpers/10-fixtures.sql), uc = owner of household C.
\pset format unaligned
\pset tuples_only on

\set ua '11111111-1111-4111-8111-111111111111'
\set ub '22222222-2222-4222-8222-222222222222'
\set uc '33333333-3333-4333-8333-333333333333'

RESET ROLE;
SELECT hm.household_id AS hh_a FROM public.household_members hm WHERE hm.profile_id = :'ua' AND hm.role = 'owner' \gset
SELECT hm.household_id AS hh_c FROM public.household_members hm WHERE hm.profile_id = :'uc' AND hm.role = 'owner' \gset
SELECT id AS cat_meals FROM public.household_categories WHERE household_id = :'hh_a' AND local_id = 'cat-meals' \gset
SELECT id AS cat_meals_c FROM public.household_categories WHERE household_id = :'hh_c' AND local_id = 'cat-meals' \gset

BEGIN;

-- ---- 1. SHAPE ---------------------------------------------------------------------------------------------------------------
SELECT CASE WHEN (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
                   AND ((table_name = 'capacity_profiles' AND column_name IN ('work_start_minutes','work_end_minutes','preferred_daily_load_minutes','weekday_capacity_minutes'))
                     OR (table_name = 'meal_plan_entries' AND column_name IN ('cleanup_minutes','effort_source','prep_task_id'))
                     OR (table_name = 'patterns' AND column_name IN ('minutes_kept_free','decided_on','evidence_weeks','evidence_weeks_observed','review_status')))
                   AND is_nullable = 'YES' AND column_default IS NULL) = 12
            THEN 'PASS' ELSE 'FAIL' END || ' | li03: all twelve columns are nullable with no default (existing rows mean "not set")';
SELECT CASE WHEN (SELECT count(*) FROM pg_constraint WHERE contype = 'c' AND conname IN (
                   'capacity_profiles_work_window_check','capacity_profiles_preferred_load_check','capacity_profiles_weekday_capacity_check',
                   'meal_plan_entries_cleanup_minutes_check','meal_plan_entries_effort_source_check',
                   'patterns_kept_free_check','patterns_evidence_check','patterns_review_status_check')) = 8
             AND (SELECT count(*) FROM pg_constraint WHERE contype = 'f' AND conname = 'meal_plan_entries_prep_task_fkey') = 1
            THEN 'PASS' ELSE 'FAIL' END || ' | li03: eight CHECKs and the same-household prep-task foreign key exist under their names';
SELECT CASE WHEN herkeys_test.error_of('SELECT private.assert_app_schema_secured()') IS NULL
            THEN 'PASS' ELSE 'FAIL' END || ' | li03: the fail-closed schema assertion still passes';
SELECT CASE WHEN bool_and(has_column_privilege('authenticated', 'public.' || t, c, 'INSERT') AND has_column_privilege('authenticated', 'public.' || t, c, 'UPDATE')
                     AND NOT has_column_privilege('anon', 'public.' || t, c, 'SELECT') AND NOT has_column_privilege('anon', 'public.' || t, c, 'INSERT'))
            THEN 'PASS' ELSE 'FAIL' END || ' | li03: authenticated holds column-level INSERT/UPDATE on each new column; anon holds nothing'
FROM (VALUES ('capacity_profiles','work_start_minutes'),('capacity_profiles','work_end_minutes'),('capacity_profiles','preferred_daily_load_minutes'),
             ('capacity_profiles','weekday_capacity_minutes'),('meal_plan_entries','cleanup_minutes'),('meal_plan_entries','effort_source'),
             ('meal_plan_entries','prep_task_id'),('patterns','minutes_kept_free'),('patterns','decided_on'),('patterns','evidence_weeks'),
             ('patterns','evidence_weeks_observed'),('patterns','review_status')) AS g(t, c);
SELECT CASE WHEN (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public'
                   AND table_name IN ('capacity_profiles','meal_plan_entries','patterns') AND privilege_type IN ('DELETE','TRUNCATE')
                   AND grantee IN ('authenticated','anon')) = 0
            THEN 'PASS' ELSE 'FAIL' END || ' | li03: still no client DELETE or TRUNCATE on the three tables';
SELECT CASE WHEN NOT has_function_privilege('authenticated', 'private.guard_meal_prep_task()', 'EXECUTE')
             AND NOT (SELECT prosecdef FROM pg_proc WHERE proname = 'guard_meal_prep_task')
            THEN 'PASS' ELSE 'FAIL' END || ' | li03: the prep-task guard is SECURITY INVOKER and not callable by a client';

-- ---- 2. CAPACITY (owner-private) ---------------------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111"}';
SELECT CASE WHEN herkeys_test.ins('capacity_profiles', jsonb_build_object('household_id', :'hh_a', 'profile_id', :'ua', 'local_id', 'capacity',
              'work_start_minutes', 540, 'work_end_minutes', 1020, 'preferred_daily_load_minutes', 420,
              'weekday_capacity_minutes', '{300,480,480,480,480,360,240}'::smallint[])) IS NULL
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 capacity: working hours, a preferred load and seven weekday capacities are accepted';
SELECT CASE WHEN count(*) FILTER (WHERE herkeys_test.ins('capacity_profiles', jsonb_build_object('household_id', :'hh_a', 'profile_id', :'ua',
              'local_id', 'capacity') || v.extra) LIKE '23514%' || v.rule || '%') = 7
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 capacity: half a work window, an inverted window, six weekdays, a NULL weekday, 1441 minutes, a negative and an oversized load are refused by name'
FROM (VALUES (jsonb_build_object('work_start_minutes', 540), 'work_window_check'),
             (jsonb_build_object('work_start_minutes', 900, 'work_end_minutes', 600), 'work_window_check'),
             (jsonb_build_object('weekday_capacity_minutes', '{1,2,3,4,5,6}'::smallint[]), 'weekday_capacity_check'),
             (jsonb_build_object('weekday_capacity_minutes', '{1,2,3,NULL,5,6,7}'::smallint[]), 'weekday_capacity_check'),
             (jsonb_build_object('weekday_capacity_minutes', '{1,2,3,1441,5,6,7}'::smallint[]), 'weekday_capacity_check'),
             (jsonb_build_object('preferred_daily_load_minutes', -1), 'preferred_load_check'),
             (jsonb_build_object('preferred_daily_load_minutes', 1441), 'preferred_load_check')) AS v(extra, rule);
SET LOCAL request.jwt.claims = '{"sub":"22222222-2222-4222-8222-222222222222"}';
SELECT CASE WHEN (SELECT count(*) FROM public.capacity_profiles WHERE profile_id = :'ua') = 0
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 capacity: a same-household adult cannot read her capacity preferences';
UPDATE public.capacity_profiles SET weekday_capacity_minutes = '{0,0,0,0,0,0,0}' WHERE profile_id = :'ua';
SET LOCAL request.jwt.claims = '{"sub":"33333333-3333-4333-8333-333333333333"}';
SELECT CASE WHEN (SELECT count(*) FROM public.capacity_profiles WHERE profile_id = :'ua') = 0
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 capacity: another household cannot read it either';
RESET ROLE;
SELECT CASE WHEN (SELECT weekday_capacity_minutes::text FROM public.capacity_profiles WHERE profile_id = :'ua') = '{300,480,480,480,480,360,240}'
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 capacity: the same-household adult''s UPDATE touched nothing';

-- ---- 3. MEAL EFFORT AND THE EXPLICIT PREP ASSOCIATION -----------------------------------------------------------------------
INSERT INTO public.tasks (household_id, local_id, title, category_id, duration_minutes, commitment, plan_kind, status, scope, producer, origin_created_at, origin_updated_at)
VALUES (:'hh_a', 'li03-prep', 'Prep', :'cat_meals', 30, 'flexible', 'unplanned', 'open', 'household', 'user-action', now(), now()),
       (:'hh_c', 'li03-prep-c', 'Prep', :'cat_meals_c', 30, 'flexible', 'unplanned', 'open', 'household', 'user-action', now(), now());
INSERT INTO public.tasks (household_id, local_id, title, category_id, duration_minutes, commitment, plan_kind, status, scope, owner_profile_id, producer, origin_created_at, origin_updated_at)
VALUES (:'hh_a', 'li03-private', 'Private', :'cat_meals', 30, 'flexible', 'unplanned', 'open', 'personal', :'ua', 'user-action', now(), now());
SELECT id AS task_h FROM public.tasks WHERE household_id = :'hh_a' AND local_id = 'li03-prep' \gset
SELECT id AS task_p FROM public.tasks WHERE household_id = :'hh_a' AND local_id = 'li03-private' \gset
SELECT id AS task_c FROM public.tasks WHERE household_id = :'hh_c' AND local_id = 'li03-prep-c' \gset

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111"}';
SELECT CASE WHEN herkeys_test.ins('meal_plan_entries', jsonb_build_object('household_id', :'hh_a', 'local_id', 'li03-meal', 'meal_date', '2026-12-10',
              'title', 'Dinner', 'category_id', :'cat_meals', 'scope', 'household', 'prep_minutes', 45, 'cleanup_minutes', 20,
              'effort_source', 'user', 'prep_task_id', :'task_h')) IS NULL
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 meal: prep and cleanup minutes, their source and a household prep task are accepted';
SELECT CASE WHEN count(*) FILTER (WHERE herkeys_test.ins('meal_plan_entries', jsonb_build_object('household_id', :'hh_a', 'local_id', 'li03-bad-' || v.n,
              'meal_date', '2026-12-10', 'title', 'x', 'category_id', :'cat_meals', 'scope', 'household', 'prep_task_id', v.task))
              = '42501 meal_plan_entries: that task cannot be this meal''s preparation') = 3
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 meal: her private task, another household''s task and a task that does not exist are refused in the SAME words'
FROM (VALUES (1, :'task_p'::uuid), (2, :'task_c'::uuid), (3, gen_random_uuid())) AS v(n, task);
SELECT CASE WHEN herkeys_test.ins('meal_plan_entries', jsonb_build_object('household_id', :'hh_a', 'local_id', 'li03-cl', 'meal_date', '2026-12-10',
              'title', 'x', 'category_id', :'cat_meals', 'scope', 'household', 'cleanup_minutes', 241)) LIKE '23514%meal_plan_entries_cleanup_minutes_check%'
             AND herkeys_test.ins('meal_plan_entries', jsonb_build_object('household_id', :'hh_a', 'local_id', 'li03-src', 'meal_date', '2026-12-10',
              'title', 'x', 'category_id', :'cat_meals', 'scope', 'household', 'effort_source', 'guess')) LIKE '23514%meal_plan_entries_effort_source_check%'
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 meal: 241 cleanup minutes and an unknown effort source are refused by name';
SELECT CASE WHEN herkeys_test.error_of(format('UPDATE public.meal_plan_entries SET prep_task_id = %L WHERE local_id = %L', :'task_p', 'li03-meal'))
                 = '42501 meal_plan_entries: that task cannot be this meal''s preparation'
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 meal: re-pointing the link at a private task by UPDATE is refused too';
SET LOCAL request.jwt.claims = '{"sub":"22222222-2222-4222-8222-222222222222"}';
SELECT CASE WHEN (SELECT cleanup_minutes = 20 AND effort_source = 'user' AND prep_task_id = :'task_h' FROM public.meal_plan_entries WHERE local_id = 'li03-meal')
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 meal: a same-household adult sees the shared meal''s effort and its household prep task';
SET LOCAL request.jwt.claims = '{"sub":"33333333-3333-4333-8333-333333333333"}';
SELECT CASE WHEN (SELECT count(*) FROM public.meal_plan_entries WHERE local_id = 'li03-meal') = 0
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 meal: another household sees nothing';
RESET ROLE;
SELECT CASE WHEN (SELECT count(*) FROM public.change_log WHERE entity_table = 'meal_plan_entries' AND op = 'upsert'
                   AND entity_id = (SELECT id FROM public.meal_plan_entries WHERE local_id = 'li03-meal')) >= 1
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 meal: the existing change log records the meal (sync carries the new columns unchanged)';
DELETE FROM public.meal_plan_entries WHERE household_id = :'hh_a' AND local_id <> 'li03-meal' AND local_id LIKE 'li03-%';
DELETE FROM public.tasks WHERE id = :'task_h';
SELECT CASE WHEN (SELECT prep_task_id IS NULL AND household_id = :'hh_a' AND cleanup_minutes = 20 FROM public.meal_plan_entries WHERE local_id = 'li03-meal')
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 meal: deleting the task (account deletion, retention) clears ONLY the link; the meal and its household stay';

-- ---- 4. THE PATTERN LEDGER ON THE EXISTING patterns TABLE ------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111"}';
SELECT CASE WHEN herkeys_test.ins('patterns', jsonb_build_object('household_id', :'hh_a', 'profile_id', :'ua', 'local_id', 'li03-pat', 'kind', 'deferral',
              'weekday', 3, 'status', 'confirmed', 'first_observed_on', DATE '2026-10-14', 'last_observed_on', DATE '2026-12-09',
              'producer', 'ai-inference', 'confidence', 'established', 'minutes_kept_free', 60, 'decided_on', DATE '2026-12-10',
              'evidence_weeks', 4, 'evidence_weeks_observed', 6)) IS NULL
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 pattern: a confirmed weekday pattern with her minutes, decision day and evidence is accepted';
SELECT CASE WHEN herkeys_test.ins('patterns', jsonb_build_object('household_id', :'hh_a', 'profile_id', :'ua', 'local_id', 'li03-pat2', 'kind', 'deferral',
              'weekday', 1, 'status', 'rejected', 'first_observed_on', DATE '2026-10-14', 'last_observed_on', DATE '2026-12-09',
              'producer', 'ai-inference', 'confidence', 'possible', 'decided_on', DATE '2026-12-10', 'evidence_weeks', 3, 'evidence_weeks_observed', 3)) IS NULL
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 pattern: a rejected pattern keeps its decision day and evidence';
SELECT CASE WHEN count(*) FILTER (WHERE herkeys_test.ins('patterns', jsonb_build_object('household_id', :'hh_a', 'profile_id', :'ua', 'local_id', 'li03-bad-' || v.n,
              'kind', 'deferral', 'weekday', 2, 'first_observed_on', DATE '2026-10-14', 'last_observed_on', DATE '2026-12-09', 'producer', 'ai-inference') || v.extra)
              LIKE '23514%' || v.rule || '%') = 5
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 pattern: room kept free on a candidate, 241 minutes, 7 of 5 weeks, 53 weeks and needs_review on a rejected pattern are refused by name'
FROM (VALUES (1, jsonb_build_object('status', 'candidate', 'confidence', 'possible', 'minutes_kept_free', 30), 'kept_free_check'),
             (2, jsonb_build_object('status', 'confirmed', 'confidence', 'established', 'minutes_kept_free', 241), 'kept_free_check'),
             (3, jsonb_build_object('status', 'candidate', 'confidence', 'possible', 'evidence_weeks', 7, 'evidence_weeks_observed', 5), 'evidence_check'),
             (4, jsonb_build_object('status', 'candidate', 'confidence', 'possible', 'evidence_weeks_observed', 53), 'evidence_check'),
             (5, jsonb_build_object('status', 'rejected', 'confidence', 'possible', 'review_status', 'needs_review'), 'review_status_check')) AS v(n, extra, rule);
UPDATE public.patterns SET review_status = 'needs_review' WHERE local_id = 'li03-pat';
UPDATE public.patterns SET status = 'retired', review_status = 'none', decided_on = DATE '2026-12-11' WHERE local_id = 'li03-pat';
SELECT CASE WHEN (SELECT status = 'retired' AND minutes_kept_free = 60 AND decided_on = DATE '2026-12-11' FROM public.patterns WHERE local_id = 'li03-pat')
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 pattern: she flags, then removes (retires) it; the decision and its minutes remain as history';
SET LOCAL request.jwt.claims = '{"sub":"22222222-2222-4222-8222-222222222222"}';
SELECT CASE WHEN (SELECT count(*) FROM public.patterns WHERE local_id LIKE 'li03-%') = 0
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 pattern: a same-household adult cannot read her pattern decisions (owner-private)';
UPDATE public.patterns SET status = 'rejected' WHERE local_id = 'li03-pat';
RESET ROLE;
SELECT CASE WHEN (SELECT status FROM public.patterns WHERE local_id = 'li03-pat') = 'retired'
             AND (SELECT count(*) FROM public.change_log WHERE entity_table = 'patterns' AND op = 'upsert'
                   AND entity_id = (SELECT id FROM public.patterns WHERE local_id = 'li03-pat')) >= 1
            THEN 'PASS' ELSE 'FAIL' END || ' | li03 pattern: another adult''s UPDATE changed nothing, and the existing change log carries her decisions';

ROLLBACK;
