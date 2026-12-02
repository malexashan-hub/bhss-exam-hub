ALTER TABLE public.registered_students ADD COLUMN IF NOT EXISTS device_binding_reset_at timestamptz;
COMMENT ON COLUMN public.registered_students.device_binding_reset_at IS 'IT Admin cleared this student''s device binding; a device bound before this time no longer blocks other sign-ins.';
ALTER TABLE public.exam_settings ADD COLUMN IF NOT EXISTS traffic_paused boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.exam_settings.traffic_paused IS 'Master traffic gate: true tells student devices to stop polling and buffer answers locally.';

CREATE OR REPLACE FUNCTION public.server_metrics() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_catalog AS $$
 SELECT jsonb_build_object(
  'started_at', pg_postmaster_start_time(),
  'xact_commit', (SELECT sum(xact_commit) FROM pg_stat_database),
  'xact_rollback', (SELECT sum(xact_rollback) FROM pg_stat_database),
  'connections', (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()),
  'active', (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND state = 'active'),
  'max_connections', current_setting('max_connections')::int
 )
$$;
REVOKE ALL ON FUNCTION public.server_metrics() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.server_metrics() TO service_role;

CREATE INDEX IF NOT EXISTS exam_attempts_bank_idx ON public.exam_attempts(bank_id);
CREATE INDEX IF NOT EXISTS exam_attempts_student_idx ON public.exam_attempts(student_code);
CREATE INDEX IF NOT EXISTS exam_settings_social_bank_idx ON public.exam_settings(social_bank_id);
CREATE INDEX IF NOT EXISTS question_banks_teacher_idx ON public.question_banks(teacher_id);
CREATE INDEX IF NOT EXISTS quiz_attempts_student_idx ON public.quiz_attempts(student_code);
CREATE INDEX IF NOT EXISTS registered_students_ping_idx ON public.registered_students(last_ping_at DESC);