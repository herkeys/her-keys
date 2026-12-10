-- HER KEYS — LIFE INTELLIGENCE PHASE III · WP9 MIGRATION A: capacity and meal effort (additive; LOCAL VALIDATION ONLY)
--
-- Authorized for the LOCAL database only. It is NOT applied to hosted Staging or Production; that needs a separate owner decision.
-- Follows 20261118042005_premium_deactivated_denial.sql and edits no earlier migration.
--
--   public.capacity_profiles (owner-private, one row per person) gains:
--     work_start_minutes, work_end_minutes   her working hours (both or neither)
--     preferred_daily_load_minutes          how much planned work she prefers in a day
--     weekday_capacity_minutes              her explicit capacity per weekday, index 1 = Sunday … 7 = Saturday, all seven or none.
--                                           The ONE store of a weekday capacity she set herself. A confirmed weekday pattern
--                                           (Migration B) applies only on a weekday she has NOT set here: precedence is computed on
--                                           the device (src/domain/intelligence/patternStore.ts), never copied between rows.
--
--   public.meal_plan_entries (household-shared) gains:
--     cleanup_minutes    cleanup minutes she entered (0–240). Null: not entered, never estimated.
--     effort_source      'user' | 'estimate': whose number the prep/cleanup minutes are.
--     prep_task_id       the ONE task that is this meal's preparation. The explicit association WP7 requires: an unrelated Meals
--                        task on the same day never suppresses a meal's prep minutes; only this link does.
--
--   Every new column is NULLABLE with no default. Every existing row means exactly what it meant before ("not set"), nothing is
--   rewritten, and INSERTs that omit the columns keep working. The rules hold only when a value is present.
--
--   prep_task_id is guarded (private.guard_meal_prep_task, SECURITY INVOKER): the task must be in the SAME household and must NOT be
--   an owner-private task (personal, professional or co-parent-shared) — a shared meal never points at someone's private item —
--   and it must be visible to the caller
--   under the caller's own RLS. Every way the link can be wrong answers with the same words. A deleted task clears only the link.
--
--   No new table, so no change-log or sync_push re-declaration: both tables are already logged and pushable. SELECT is table-level,
--   so the new columns are readable by exactly the rows a member can already read. INSERT and UPDATE are column-level grants.
--   Account deletion: capacity_profiles cascades with the profile (unchanged); a meal's link to a deleted task is set to NULL.
--
-- ROLLBACK (documented, not automated): drop the columns, the guard trigger and function. The values written meanwhile are lost.
-- RELEASE ORDER: before any client that sends these columns, or those pushes fail with 42703 and stall as validation failures.
-- LINE ENDINGS: LF (.gitattributes).

BEGIN;

-- ============================================================================
-- 1. capacity_profiles
-- ============================================================================

ALTER TABLE public.capacity_profiles
  ADD COLUMN work_start_minutes integer,
  ADD COLUMN work_end_minutes integer,
  ADD COLUMN preferred_daily_load_minutes integer,
  ADD COLUMN weekday_capacity_minutes smallint[];

ALTER TABLE public.capacity_profiles ADD CONSTRAINT capacity_profiles_work_window_check CHECK ((work_start_minutes IS NULL) = (work_end_minutes IS NULL) AND (work_start_minutes IS NULL OR (work_start_minutes >= 0 AND work_end_minutes <= 1440 AND work_start_minutes < work_end_minutes)));
ALTER TABLE public.capacity_profiles ADD CONSTRAINT capacity_profiles_preferred_load_check CHECK (preferred_daily_load_minutes IS NULL OR (preferred_daily_load_minutes >= 0 AND preferred_daily_load_minutes <= 1440));
ALTER TABLE public.capacity_profiles ADD CONSTRAINT capacity_profiles_weekday_capacity_check CHECK (weekday_capacity_minutes IS NULL OR (cardinality(weekday_capacity_minutes) = 7 AND array_position(weekday_capacity_minutes, NULL) IS NULL AND 0 <= ALL (weekday_capacity_minutes) AND 1440 >= ALL (weekday_capacity_minutes)));

GRANT INSERT (work_start_minutes, work_end_minutes, preferred_daily_load_minutes, weekday_capacity_minutes)
  ON public.capacity_profiles TO authenticated;
GRANT UPDATE (work_start_minutes, work_end_minutes, preferred_daily_load_minutes, weekday_capacity_minutes)
  ON public.capacity_profiles TO authenticated;

-- ============================================================================
-- 2. meal_plan_entries
-- ============================================================================

ALTER TABLE public.meal_plan_entries
  ADD COLUMN cleanup_minutes integer,
  ADD COLUMN effort_source text,
  ADD COLUMN prep_task_id uuid;

ALTER TABLE public.meal_plan_entries ADD CONSTRAINT meal_plan_entries_cleanup_minutes_check
  CHECK (cleanup_minutes IS NULL OR (cleanup_minutes >= 0 AND cleanup_minutes <= 240));
ALTER TABLE public.meal_plan_entries ADD CONSTRAINT meal_plan_entries_effort_source_check
  CHECK (effort_source IS NULL OR effort_source = ANY (ARRAY['user'::text, 'estimate'::text]));
-- Same household by construction; a deleted task clears the link only (never the meal, never its household).
ALTER TABLE public.meal_plan_entries ADD CONSTRAINT meal_plan_entries_prep_task_fkey
  FOREIGN KEY (prep_task_id, household_id) REFERENCES public.tasks(id, household_id) ON DELETE SET NULL (prep_task_id);
CREATE INDEX meal_plan_entries_prep_task_idx ON public.meal_plan_entries (prep_task_id) WHERE prep_task_id IS NOT NULL;

CREATE FUNCTION private.guard_meal_prep_task()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO ''
AS $fn$
BEGIN
  IF new.prep_task_id IS NULL OR (tg_op = 'UPDATE' AND new.prep_task_id IS NOT DISTINCT FROM old.prep_task_id) THEN
    RETURN new;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.tasks t
     WHERE t.id = new.prep_task_id
       AND t.household_id = new.household_id
       AND t.owner_profile_id IS NULL
  ) THEN
    RAISE EXCEPTION 'meal_plan_entries: that task cannot be this meal''s preparation' USING errcode = '42501';
  END IF;
  RETURN new;
END;
$fn$;

REVOKE ALL ON FUNCTION private.guard_meal_prep_task() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER meal_plan_entries_prep_task_guard BEFORE INSERT OR UPDATE OF prep_task_id ON public.meal_plan_entries
  FOR EACH ROW EXECUTE FUNCTION private.guard_meal_prep_task();

GRANT INSERT (cleanup_minutes, effort_source, prep_task_id) ON public.meal_plan_entries TO authenticated;
GRANT UPDATE (cleanup_minutes, effort_source, prep_task_id) ON public.meal_plan_entries TO authenticated;

SELECT private.assert_app_schema_secured();

COMMIT;
