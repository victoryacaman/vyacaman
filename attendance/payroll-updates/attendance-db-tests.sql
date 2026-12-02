-- Runs only in the isolated rehearsal schema; outer transaction rolls back.
ALTER TABLE public.audit_log ADD COLUMN event_id uuid;
INSERT INTO public.employees(id,employee_code,name,schedule_start,schedule_end,hire_date)
 VALUES('00000000-0000-0000-0000-000000000002','CLOCKTEST','Synthetic clock employee','06:00','12:00','1999-01-01');
SET LOCAL ROLE service_role;
DO $attendance_tests$
DECLARE e uuid='00000000-0000-0000-0000-000000000002'; a jsonb; b jsonb; n bigint; original timestamptz;
BEGIN
 BEGIN
  PERFORM public.attendance_apply_action(e,'clock_out');RAISE EXCEPTION 'Checkout without entry accepted';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT LIKE 'Primero debes registrar tu entrada%' THEN RAISE;END IF;END;
 a=public.attendance_apply_action(e,'clock_in');b=public.attendance_apply_action(e,'clock_in');
 IF a->>'time' IS DISTINCT FROM b->>'time' OR (b->>'alreadyRegistered')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'Repeated checkin changed timestamp'; END IF;
 a=public.attendance_apply_action(e,'clock_out');b=public.attendance_apply_action(e,'clock_out');
 IF a->>'time' IS DISTINCT FROM b->>'time' OR (b->>'alreadyRegistered')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'Repeated checkout changed timestamp'; END IF;
 SELECT count(*) INTO n FROM public.attendance_sessions WHERE employee_id=e;
 IF n<>1 THEN RAISE EXCEPTION 'Attendance duplicated'; END IF;
 IF (SELECT count(*) FROM public.audit_log WHERE employee_id=e)<>2 THEN RAISE EXCEPTION 'Duplicate audit from repeated request'; END IF;
 a=public.attendance_apply_action(e,'extra_in');b=public.attendance_apply_action(e,'extra_in');
 IF a->>'time' IS DISTINCT FROM b->>'time' OR (b->>'alreadyRegistered')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'Extra entry duplicated'; END IF;
 a=public.attendance_apply_action(e,'extra_out');
 IF a->>'hours' IS NULL OR (SELECT count(*) FROM public.audit_log WHERE employee_id=e)<>4 THEN RAISE EXCEPTION 'Extra response or audit mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM public.audit_log WHERE employee_id=e AND event_id IS NULL) THEN RAISE EXCEPTION 'Attendance audit missing event reference'; END IF;
 UPDATE public.employees SET active=false WHERE id=e;
 BEGIN
  PERFORM public.attendance_apply_action(e,'clock_in');RAISE EXCEPTION 'Inactive employee write accepted';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT LIKE 'Empleado inactivo%' THEN RAISE;END IF;END;
 UPDATE public.employees SET active=true WHERE id=e;
END;
$attendance_tests$;
SET LOCAL ROLE postgres;
INSERT INTO public.employees(id,employee_code,name,schedule_start,schedule_end,hire_date)
 VALUES('00000000-0000-0000-0000-000000000003','FAILTEST','Synthetic audit failure employee','06:00','12:00','1999-01-01');
CREATE FUNCTION public.reject_attendance_audit() RETURNS trigger LANGUAGE plpgsql AS $fail$
BEGIN IF NEW.employee_id='00000000-0000-0000-0000-000000000003'::uuid THEN RAISE EXCEPTION 'SYNTHETIC_ATTENDANCE_AUDIT_FAILURE' USING ERRCODE='P0001';END IF;RETURN NEW;END;
$fail$;
CREATE TRIGGER synthetic_attendance_audit_failure BEFORE INSERT ON public.audit_log FOR EACH ROW EXECUTE FUNCTION public.reject_attendance_audit();
SET LOCAL ROLE service_role;
DO $attendance_rollback$
DECLARE e uuid='00000000-0000-0000-0000-000000000003'; operation text; old_att jsonb; old_extra jsonb; old_audit jsonb;
BEGIN
 FOREACH operation IN ARRAY ARRAY['clock_in','extra_in','clock_out','extra_out'] LOOP
  IF operation='clock_out' THEN INSERT INTO public.attendance_sessions(employee_id,work_date,check_in) VALUES(e,(now() AT TIME ZONE 'America/Tegucigalpa')::date,now());END IF;
  IF operation='extra_out' THEN INSERT INTO public.extra_sessions(employee_id,work_date,check_in) VALUES(e,(now() AT TIME ZONE 'America/Tegucigalpa')::date,now());END IF;
  SELECT jsonb_agg(to_jsonb(t) ORDER BY id) INTO old_att FROM public.attendance_sessions t;
  SELECT jsonb_agg(to_jsonb(t) ORDER BY id) INTO old_extra FROM public.extra_sessions t;
  SELECT jsonb_agg(to_jsonb(t) ORDER BY id) INTO old_audit FROM public.audit_log t;
  BEGIN
   PERFORM public.attendance_apply_action(e,operation);RAISE EXCEPTION 'Audit failure did not roll back attendance';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'SYNTHETIC_ATTENDANCE_AUDIT_FAILURE' THEN RAISE;END IF;END;
  IF (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.attendance_sessions t) IS DISTINCT FROM old_att
   OR (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.extra_sessions t) IS DISTINCT FROM old_extra
   OR (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.audit_log t) IS DISTINCT FROM old_audit THEN RAISE EXCEPTION 'Partial attendance after audit failure';END IF;
 END LOOP;
END;
$attendance_rollback$;
SET LOCAL ROLE postgres;
-- Also verify attendance cannot change a confirmed current period.
INSERT INTO public.payroll_periods(start_date,end_date,source_fingerprint,report)
 SELECT d,d,'synthetic',jsonb_build_object('startDate',d::text,'endDate',d::text,'employees',jsonb_build_array(jsonb_build_object('id','00000000-0000-0000-0000-000000000003')))
 FROM (SELECT (now() AT TIME ZONE 'America/Tegucigalpa')::date AS d) dates;
SET LOCAL ROLE service_role;
DO $closed_attendance$ BEGIN
 BEGIN PERFORM public.attendance_apply_action('00000000-0000-0000-0000-000000000003','clock_out');RAISE EXCEPTION 'Closed attendance update accepted';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT LIKE '%quincena confirmada%' THEN RAISE;END IF;END;
END;$closed_attendance$;
SET LOCAL ROLE anon;
DO $anon$ BEGIN BEGIN PERFORM public.attendance_apply_action('00000000-0000-0000-0000-000000000002','clock_in');RAISE EXCEPTION 'Anonymous attendance RPC access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;END;$anon$;
SET LOCAL ROLE authenticated;
DO $auth$ BEGIN BEGIN PERFORM public.attendance_apply_action('00000000-0000-0000-0000-000000000002','clock_in');RAISE EXCEPTION 'Authenticated attendance RPC access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;END;$auth$;
SET LOCAL ROLE postgres;
SELECT 'ATTENDANCE_DATABASE_CHECKS_PASSED' AS result;
