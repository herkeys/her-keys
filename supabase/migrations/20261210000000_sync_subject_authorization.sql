-- Restore the retryable authentication error before checking deletion state.
-- Reuse the installed definitions to retain defaults, execution mode, ownership and ACLs.
DO $migration$
DECLARE
  target regprocedure;
  original_body text;
  definition text;
  inactive_guard constant text := $guard$IF NOT private.account_is_active(auth.uid()) THEN RAISE EXCEPTION 'account_deactivated' USING ERRCODE='42501'; END IF;$guard$;
  subject_guard constant text := $guard$IF auth.uid() IS NULL THEN
   RAISE EXCEPTION 'authentication_required' USING ERRCODE='28000';
 END IF;
 $guard$;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
             AND proname = 'add_household_child' AND strpos(prosrc, inactive_guard) > 0) THEN
    RAISE EXCEPTION 'Unexpected legacy child RPC requires review';
  END IF;
  -- sync_pull already requires a subject in its household-context initializer.
  FOREACH target IN ARRAY ARRAY[
    'public.bootstrap_account(uuid,text,uuid)'::regprocedure,
    'public.claim_local_household(uuid,text,jsonb,uuid)'::regprocedure,
    'public.sync_push(text,uuid,jsonb)'::regprocedure
  ] LOOP
    SELECT prosrc, pg_get_functiondef(oid) INTO STRICT original_body, definition
      FROM pg_proc WHERE oid = target;
    IF cardinality(string_to_array(original_body, inactive_guard)) <> 2
       OR split_part(original_body, inactive_guard, 1) !~ 'BEGIN[[:space:]]*$' THEN
      RAISE EXCEPTION 'Unexpected deletion guard in %', target;
    END IF;
    EXECUTE replace(definition, original_body, replace(original_body, inactive_guard, subject_guard || inactive_guard));
  END LOOP;
END
$migration$;
