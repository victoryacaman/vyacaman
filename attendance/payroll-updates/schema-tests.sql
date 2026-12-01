-- Run after schema-fixture.sql and schema.sql in the ISOLATED TEST DATABASE.
BEGIN;
DO $test$
BEGIN
 IF has_table_privilege('anon','public.payroll_periods','SELECT,INSERT,UPDATE,DELETE')
 OR has_function_privilege('anon','public.confirm_payroll_snapshot(date,date,jsonb)','EXECUTE')
 OR has_function_privilege('authenticated','public.payroll_source_fingerprint(date,date)','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected public access'; END IF;
END;
$test$;
SET LOCAL ROLE service_role;
DO $test$
DECLARE report jsonb; first_result jsonb; second_result jsonb; blocked boolean;
BEGIN
 report=jsonb_build_object('ok',true,'startDate','2000-01-01','endDate','2000-01-15',
  'payrollVersion','comersa-v1-preserved','sourceFingerprint',public.payroll_source_fingerprint('2000-01-01','2000-01-15'),
  'employees',jsonb_build_array(jsonb_build_object('id','00000000-0000-0000-0000-000000000001','name','Synthetic test employee')),
  'employeeTotals',jsonb_build_array(jsonb_build_object('employee_id','00000000-0000-0000-0000-000000000001','total',100)),
  'issues','[]'::jsonb,'summary',jsonb_build_object('employeeCount',1,'totalDays',1,'totalPay',100));
 first_result=public.confirm_payroll_snapshot('2000-01-01','2000-01-15',report);
 second_result=public.confirm_payroll_snapshot('2000-01-01','2000-01-15',report);
 IF first_result->>'id' IS DISTINCT FROM second_result->>'id' OR NOT (second_result->>'alreadyConfirmed')::boolean THEN RAISE EXCEPTION 'Idempotency failure'; END IF;
 IF (SELECT count(*) FROM public.payroll_periods)<>1 OR (SELECT count(*) FROM public.audit_log WHERE action='QUINCENA_CONFIRMADA')<>1 THEN RAISE EXCEPTION 'Duplicate snapshot/audit'; END IF;
 UPDATE public.employees SET active=false WHERE id='00000000-0000-0000-0000-000000000001';
 IF (SELECT p.report->'summary'->>'totalPay' FROM public.payroll_periods p WHERE start_date='2000-01-01')<>'100' THEN RAISE EXCEPTION 'History changed after deactivation'; END IF;
 blocked=false;
 BEGIN UPDATE public.attendance_sessions SET check_out=check_out+interval '1 minute' WHERE work_date='2000-01-03';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN blocked=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Closed attendance changed'; END IF;
 blocked=false;
 BEGIN UPDATE public.employee_daily_salary_rates SET daily_salary=101 WHERE employee_id='00000000-0000-0000-0000-000000000001';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN blocked=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Closed salary history changed'; END IF;
 blocked=false;
 BEGIN INSERT INTO public.honduras_holidays(date,name)VALUES('2000-01-10','Synthetic');
 EXCEPTION WHEN SQLSTATE 'P0001' THEN blocked=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Closed calendar changed'; END IF;
 report=jsonb_set(jsonb_set(jsonb_set(report,'{startDate}','"2000-02-01"'),'{endDate}','"2000-02-15"'),'{sourceFingerprint}','"stale"');
 blocked=false;
 BEGIN PERFORM public.confirm_payroll_snapshot('2000-02-01','2000-02-15',report);
 EXCEPTION WHEN SQLSTATE 'P0001' THEN blocked=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Stale data confirmed'; END IF;
END;
$test$;
SET LOCAL ROLE postgres;
DO $test$
DECLARE blocked boolean=false;
BEGIN
 BEGIN UPDATE public.payroll_periods SET confirmed_by='edited';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN blocked=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Snapshot mutated'; END IF;
END;
$test$;
SELECT 'SYNTHETIC_PAYROLL_DATABASE_CHECKS_PASSED' AS result;
ROLLBACK;
