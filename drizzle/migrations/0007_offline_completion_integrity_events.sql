DO $$ DECLARE definition text; BEGIN SELECT pg_get_functiondef('public.deliver_offline_exam(uuid,text,uuid,jsonb,timestamptz,text,integer)'::regprocedure) INTO definition;
 definition:=replace(definition,'a.results_reset_at IS NOT NULL OR a.status','a.results_reset_at IS NOT NULL OR EXISTS(SELECT 1 FROM public.exam_rounds WHERE round=a.round AND archived_at IS NOT NULL) OR a.status');
 definition:=replace(definition,'ELSE
  SELECT * INTO qa', 'IF final_status=''submitted'' AND p_reason=''submitted'' AND (SELECT count(*) FROM jsonb_object_keys(p_answers))>=10 AND extract(epoch FROM (p_sealed-a.started_at))>=0 AND extract(epoch FROM (p_sealed-a.started_at))<(SELECT count(*)*15 FROM jsonb_object_keys(p_answers)) THEN
 INSERT INTO public.exam_events(kind,student_code,round,bank_id,message) VALUES(''rush'',p_code,a.round,a.bank_id,''Fast offline completion — review exam integrity''); END IF;
 ELSE
  SELECT * INTO qa');
 EXECUTE definition; END $$;