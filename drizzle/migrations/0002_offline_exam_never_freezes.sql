CREATE OR REPLACE FUNCTION public.pause_disconnected_attempts(p_grace_sec integer) RETURNS integer LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 -- Unlimited offline mode: silent devices keep their personal deadline and are never paused for lost connection.
 RETURN 0;
END; $$;
REVOKE ALL ON FUNCTION public.pause_disconnected_attempts(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pause_disconnected_attempts(integer) TO service_role;