-- COMERSA project bzesypxndifsycgxtpad only. Proposed; not applied.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE TABLE public.payroll_periods(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 start_date date NOT NULL,end_date date NOT NULL,
 confirmed_at timestamptz NOT NULL DEFAULT now(),confirmed_by text NOT NULL DEFAULT 'manager',
 source_fingerprint text NOT NULL,report jsonb NOT NULL,
 UNIQUE(start_date,end_date),
 CHECK(start_date<=end_date AND end_date-start_date<16),
 CHECK(report->>'startDate'=start_date::text AND report->>'endDate'=end_date::text)
);
ALTER TABLE public.payroll_periods ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payroll_periods FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON public.payroll_periods TO service_role;
CREATE FUNCTION public.payroll_source_fingerprint(p_start date,p_end date)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $sql$
 SELECT md5(jsonb_build_object(
 'employees',(SELECT jsonb_agg(jsonb_build_object('id',id,'employee_code',employee_code,'name',name,'schedule_start',schedule_start,'schedule_end',schedule_end,'active',active,'hire_date',hire_date) ORDER BY id) FROM public.employees),
 'attendance_sessions',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.attendance_sessions a WHERE work_date BETWEEN p_start AND p_end),
 'extra_sessions',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.extra_sessions a WHERE work_date BETWEEN p_start AND p_end),
 'quincena_exclusions',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.quincena_exclusions a WHERE work_date BETWEEN p_start AND p_end),
 'quincena_additions',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.quincena_additions a WHERE work_date BETWEEN p_start AND p_end),
 'quincena_ot_exclusions',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.quincena_ot_exclusions a WHERE work_date BETWEEN p_start AND p_end),
 'employee_daily_salary_rates',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.employee_daily_salary_rates a WHERE effective_from<=p_end),
 'employee_overtime_rates',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.employee_overtime_rates a WHERE effective_from<=p_end),
 'employee_loans',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.employee_loans a WHERE effective_from<=p_end),
 'honduras_holidays',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.date) FROM public.honduras_holidays a WHERE date BETWEEN p_start AND p_end)
 )::text);
$sql$;
REVOKE ALL ON FUNCTION public.payroll_source_fingerprint(date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.payroll_source_fingerprint(date,date) TO service_role;

CREATE FUNCTION public.payroll_write_lock() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $sql$
BEGIN
 PERFORM pg_advisory_xact_lock(743821960::bigint);
 RETURN NULL;
END;
$sql$;
REVOKE ALL ON FUNCTION public.payroll_write_lock() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.payroll_closed_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $sql$
DECLARE item jsonb; affected date; member uuid; record_date text;
BEGIN
 IF TG_TABLE_NAME='payroll_periods' THEN
  RAISE EXCEPTION 'La quincena confirmada es inmutable; se requiere un ajuste separado.' USING ERRCODE='P0001';
 END IF;
 FOR item IN SELECT x FROM jsonb_array_elements(
  CASE WHEN TG_OP='INSERT' THEN jsonb_build_array(to_jsonb(NEW))
       WHEN TG_OP='DELETE' THEN jsonb_build_array(to_jsonb(OLD))
       ELSE jsonb_build_array(to_jsonb(OLD),to_jsonb(NEW)) END) x
 LOOP
  IF item ? 'effective_from' THEN
   affected=(item->>'effective_from')::date; member=(item->>'employee_id')::uuid;
   IF EXISTS(SELECT 1 FROM public.payroll_periods p WHERE p.end_date>=affected
    AND p.report->'employees' @> jsonb_build_array(jsonb_build_object('id',member))) THEN
    RAISE EXCEPTION 'El cambio afecta una quincena confirmada; se requiere un ajuste separado.' USING ERRCODE='P0001';
   END IF;
  ELSE
   record_date=COALESCE(item->>'work_date',item->>'date');
   IF record_date IS NOT NULL AND EXISTS(SELECT 1 FROM public.payroll_periods p WHERE record_date::date BETWEEN p.start_date AND p.end_date) THEN
    RAISE EXCEPTION 'La fecha pertenece a una quincena confirmada; se requiere un ajuste separado.' USING ERRCODE='P0001';
   END IF;
  END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$sql$;
REVOKE ALL ON FUNCTION public.payroll_closed_guard() FROM PUBLIC,anon,authenticated;
DO $triggers$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['employees','attendance_sessions','extra_sessions','employee_daily_salary_rates','employee_overtime_rates','employee_loans','honduras_holidays','quincena_exclusions','quincena_additions','quincena_ot_exclusions'] LOOP
  EXECUTE format('CREATE TRIGGER payroll_write_lock BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.payroll_write_lock()',t);
  IF t<>'employees' THEN
   EXECUTE format('CREATE TRIGGER payroll_closed_guard BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.payroll_closed_guard()',t);
  END IF;
 END LOOP;
END;
$triggers$;
CREATE TRIGGER payroll_period_immutable BEFORE UPDATE OR DELETE ON public.payroll_periods
 FOR EACH ROW EXECUTE FUNCTION public.payroll_closed_guard();

CREATE FUNCTION public.confirm_payroll_snapshot(p_start date,p_end date,p_report jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $sql$
DECLARE existing public.payroll_periods%ROWTYPE; saved public.payroll_periods%ROWTYPE; fingerprint text; canonical_end date;
BEGIN
 PERFORM pg_advisory_xact_lock(743821960::bigint);
 SELECT * INTO existing FROM public.payroll_periods WHERE start_date=p_start AND end_date=p_end;
 IF FOUND THEN RETURN jsonb_build_object('ok',true,'alreadyConfirmed',true,'id',existing.id,'confirmedAt',existing.confirmed_at,'report',existing.report); END IF;
 canonical_end=CASE WHEN extract(day FROM p_start)=1 THEN (date_trunc('month',p_start)+interval '14 days')::date ELSE (date_trunc('month',p_start)+interval '1 month - 1 day')::date END;
 IF extract(day FROM p_start) NOT IN (1,16) OR p_end<>canonical_end OR p_end>=(now() AT TIME ZONE 'America/Tegucigalpa')::date THEN
  RAISE EXCEPTION 'Solo se pueden confirmar quincenas completas que ya finalizaron.' USING ERRCODE='P0001';
 END IF;
 IF p_report->>'startDate' IS DISTINCT FROM p_start::text OR p_report->>'endDate' IS DISTINCT FROM p_end::text
  OR p_report->>'payrollVersion' IS DISTINCT FROM 'comersa-v1-preserved'
  OR jsonb_typeof(p_report->'issues') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_report->'issues')<>0
  OR jsonb_typeof(p_report->'employeeTotals') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_report->'employeeTotals')=0 THEN
  RAISE EXCEPTION 'El reporte requiere revisión antes de confirmar.' USING ERRCODE='P0001';
 END IF;
 fingerprint=public.payroll_source_fingerprint(p_start,p_end);
 IF fingerprint IS DISTINCT FROM p_report->>'sourceFingerprint' THEN
  RAISE EXCEPTION 'Los datos cambiaron. Genera y revisa el reporte nuevamente.' USING ERRCODE='P0001';
 END IF;
 INSERT INTO public.payroll_periods(start_date,end_date,source_fingerprint,report)
 VALUES(p_start,p_end,fingerprint,p_report) RETURNING * INTO saved;
 INSERT INTO public.audit_log(action,actor,metadata) VALUES('QUINCENA_CONFIRMADA','manager',
  jsonb_build_object('startDate',p_start,'endDate',p_end,'periodId',saved.id,'employeeCount',p_report->'summary'->'employeeCount','totalDays',p_report->'summary'->'totalDays','totalPay',p_report->'summary'->'totalPay','payrollVersion',p_report->>'payrollVersion'));
 RETURN jsonb_build_object('ok',true,'alreadyConfirmed',false,'id',saved.id,'confirmedAt',saved.confirmed_at,'report',saved.report);
END;
$sql$;
REVOKE ALL ON FUNCTION public.confirm_payroll_snapshot(date,date,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_payroll_snapshot(date,date,jsonb) TO service_role;
COMMIT;
