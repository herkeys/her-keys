-- HER KEYS — LIFE INTELLIGENCE PHASE III · WP9 MIGRATION B: the owner-private pattern ledger (additive; LOCAL VALIDATION ONLY)
--
-- Authorized for the LOCAL database only. It is NOT applied to hosted Staging or Production; that needs a separate owner decision.
-- Follows 20261210090000_li03_capacity_meal_effort.sql and edits no earlier migration.
--
-- REVIEW FIRST (as required): Build 4 already has a durable, owner-private, synced inference store — public.patterns (kind, weekday,
-- time bucket, status candidate|confirmed|rejected|retired, first/last observed, provenance pinned to 'ai-inference', "confirmed
-- means she established it") and public.evidence_links (an immutable link from a pattern to the observations that support it).
-- Phase II's ledger (src/domain/intelligence/patterns.ts) holds exactly those facts plus five more. A NEW collection would be a
-- second source of truth for the same decision, so this migration EXTENDS public.patterns instead:
--
--     minutes_kept_free         confirmed weekday pattern: the minutes she chose to keep free (0–240)
--     decided_on                the logical day she confirmed, rejected or removed it
--     evidence_weeks            the evidence she saw when she decided: qualifying weeks …
--     evidence_weeks_observed   … out of weeks observed
--     review_status             'none' | 'needs_review' (NULL reads as 'none'): the evidence no longer supports a confirmed pattern
--
--   Decision → row: confirmed → status 'confirmed' (confidence 'established'); rejected → 'rejected'; removed → 'retired'.
--   Evidence → evidence_links rows (unchanged table). Ownership, RLS, change log, sync_push, account deletion (profile cascade) and
--   retention are the table's existing ones, untouched.
--
--   Five NULLABLE columns with no default, so every existing row is unchanged and stays valid, and a row synced to or from a client
--   that predates them can never carry an invalid value (NULL is "not set" / "none"). The rules hold only when a value is present;
--   'needs_review' is only possible on a confirmed pattern.
--
-- ROLLBACK (documented, not automated): drop the five columns; decisions survive as status, their details are lost.
-- LINE ENDINGS: LF (.gitattributes).

BEGIN;

ALTER TABLE public.patterns
  ADD COLUMN minutes_kept_free integer,
  ADD COLUMN decided_on date,
  ADD COLUMN evidence_weeks integer,
  ADD COLUMN evidence_weeks_observed integer,
  ADD COLUMN review_status text;

ALTER TABLE public.patterns ADD CONSTRAINT patterns_kept_free_check CHECK (minutes_kept_free IS NULL OR (minutes_kept_free >= 0 AND minutes_kept_free <= 240 AND status IN ('confirmed','retired')));
ALTER TABLE public.patterns ADD CONSTRAINT patterns_evidence_check CHECK ((evidence_weeks IS NULL OR evidence_weeks BETWEEN 0 AND 52) AND (evidence_weeks_observed IS NULL OR evidence_weeks_observed BETWEEN 0 AND 52) AND (evidence_weeks IS NULL OR evidence_weeks_observed IS NULL OR evidence_weeks <= evidence_weeks_observed));
ALTER TABLE public.patterns ADD CONSTRAINT patterns_review_status_check CHECK (review_status IS NULL OR (review_status = ANY (ARRAY['none','needs_review']) AND (review_status = 'none' OR status = 'confirmed')));

GRANT INSERT (minutes_kept_free, decided_on, evidence_weeks, evidence_weeks_observed, review_status)
  ON public.patterns TO authenticated;
GRANT UPDATE (minutes_kept_free, decided_on, evidence_weeks, evidence_weeks_observed, review_status)
  ON public.patterns TO authenticated;

SELECT private.assert_app_schema_secured();

COMMIT;
