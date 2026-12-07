CREATE TABLE public.offline_exam_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 attempt_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('exam','quiz')),
 student_code text NOT NULL, session_token uuid NOT NULL, deadline_at timestamptz NOT NULL,
 issued_at timestamptz NOT NULL DEFAULT now(), received_at timestamptz, sealed_at timestamptz,
 answers jsonb, reason text, violations integer,
 UNIQUE(attempt_id,kind)
);
GRANT ALL ON public.offline_exam_receipts TO service_role;
REVOKE ALL ON public.offline_exam_receipts FROM PUBLIC,anon,authenticated;
ALTER TABLE public.offline_exam_receipts ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.deliver_offline_exam(p_receipt uuid,p_code text,p_token uuid,p_answers jsonb,p_sealed timestamptz,p_reason text,p_violations integer) RETURNS text LANGUAGE plpgsql SET search_path=public AS $$
DECLARE r public.offline_exam_receipts; a public.exam_attempts; qa public.quiz_attempts; b public.question_banks; q public.class_quizzes; earned integer; possible integer; v integer; final_status text;
BEGIN
 SELECT * INTO r FROM public.offline_exam_receipts WHERE id=p_receipt AND student_code=p_code AND session_token=p_token FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.registered_students WHERE student_code=p_code AND session_token=p_token AND face_verified) THEN RAISE EXCEPTION 'Please sign in again on your authorized device'; END IF;
 IF r.received_at IS NOT NULL THEN RETURN r.reason; END IF;
 IF p_reason NOT IN ('submitted','timeup','blocked') OR p_sealed<r.issued_at-interval '1 minute' OR p_sealed>r.deadline_at+interval '5 seconds' OR p_sealed>now()+interval '1 minute' OR p_violations<0 OR p_violations>100 THEN RAISE EXCEPTION 'Invalid offline completion'; END IF;
 IF r.kind='exam' THEN
  SELECT * INTO a FROM public.exam_attempts WHERE id=r.attempt_id AND student_code=p_code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attempt no longer exists'; END IF;
  SELECT * INTO b FROM public.question_banks WHERE id=a.bank_id;
  IF a.deadline_at IS DISTINCT FROM r.deadline_at OR a.results_reset_at IS NOT NULL OR a.status='blocked' OR a.paused_at IS NOT NULL OR a.practice OR EXISTS(SELECT 1 FROM public.exam_settings WHERE id=1 AND results_published) OR (a.status='submitted' AND a.submitted_at<a.deadline_at) THEN RAISE EXCEPTION 'Staff review required; offline answers remain on this device'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_each_text(p_answers) e WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(b.questions) x WHERE x->>'id'=e.key) OR e.value NOT IN ('0','1','2','3')) THEN RAISE EXCEPTION 'Invalid answers'; END IF;
  v:=greatest(a.violations,p_violations); final_status:=CASE WHEN v>=3 OR p_reason='blocked' THEN 'blocked' ELSE 'submitted' END;
  SELECT COALESCE(sum(CASE WHEN (p_answers->>(x->>'id'))::integer=(x->>'answer')::integer OR (x->>'id')=ANY(a.bonus_questions) THEN (x->>'marks')::integer ELSE 0 END),0),COALESCE(sum((x->>'marks')::integer),0) INTO earned,possible FROM jsonb_array_elements(b.questions) x;
  UPDATE public.exam_attempts SET answers=p_answers,status=final_status,score=earned,total=possible,violations=v,submitted_at=p_sealed,paused_at=NULL,pause_reason=NULL WHERE id=a.id;
  INSERT INTO public.round_results(round,student_code,subject,score_pct) VALUES(a.round,a.student_code,b.subject,CASE WHEN possible>0 THEN round(earned*100.0/possible) ELSE 0 END) ON CONFLICT(round,student_code,subject) DO UPDATE SET score_pct=EXCLUDED.score_pct,updated_at=now();
  INSERT INTO public.exam_events(kind,student_code,round,bank_id,message) VALUES(CASE WHEN final_status='blocked' THEN 'blocked' ELSE 'connection' END,p_code,a.round,a.bank_id,'Offline completion received; '+0::text);
 ELSE
  SELECT * INTO qa FROM public.quiz_attempts WHERE id=r.attempt_id AND student_code=p_code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attempt no longer exists'; END IF;
  SELECT * INTO q FROM public.class_quizzes WHERE id=qa.quiz_id;
  IF qa.deadline_at IS DISTINCT FROM r.deadline_at OR qa.status='blocked' OR q.results_released OR (q.closed_at IS NOT NULL AND q.closed_at<qa.deadline_at) OR (qa.status='submitted' AND qa.submitted_at<qa.deadline_at) THEN RAISE EXCEPTION 'Staff review required; offline answers remain on this device'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_each_text(p_answers) e WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(q.questions) x WHERE x->>'id'=e.key) OR e.value NOT IN ('0','1','2','3')) THEN RAISE EXCEPTION 'Invalid answers'; END IF;
  v:=greatest(qa.violations,p_violations); final_status:=CASE WHEN v>=3 OR p_reason='blocked' THEN 'blocked' ELSE 'submitted' END;
  SELECT COALESCE(sum(CASE WHEN (p_answers->>(x->>'id'))::integer=(x->>'answer')::integer OR (x->>'id')=ANY(q.bonus_questions) THEN (x->>'marks')::integer ELSE 0 END),0),COALESCE(sum((x->>'marks')::integer),0) INTO earned,possible FROM jsonb_array_elements(q.questions) x;
  UPDATE public.quiz_attempts SET answers=p_answers,status=final_status,score=earned,total=possible,violations=v,submitted_at=p_sealed,blocked_at=CASE WHEN final_status='blocked' THEN p_sealed ELSE NULL END WHERE id=qa.id;
 END IF;
 UPDATE public.offline_exam_receipts SET received_at=now(),sealed_at=p_sealed,answers=p_answers,reason=final_status,violations=v WHERE id=r.id;
 RETURN final_status;
END; $$;
REVOKE ALL ON FUNCTION public.deliver_offline_exam(uuid,text,uuid,jsonb,timestamptz,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.deliver_offline_exam(uuid,text,uuid,jsonb,timestamptz,text,integer) TO service_role;