DO $test_scope$ BEGIN
 IF (SELECT n.nspname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.oid='public.employees'::regclass)='public' THEN
  RAISE EXCEPTION 'Synthetic tests must run only in the generated isolated rehearsal schema.';
 END IF;
END;$test_scope$;
-- Isolated rollback-only fixture. Never run assertions against actual employees.
SET LOCAL ROLE postgres;
INSERT INTO public.employees(id,employee_code,name,schedule_start,schedule_end,hire_date)
 VALUES('00000000-0000-0000-0000-000000000004','DATETEST','Synthetic employment dates','06:00','12:00','1999-01-01');
SET LOCAL ROLE service_role;
DO $employment$
DECLARE e uuid='00000000-0000-0000-0000-000000000004'; d date=(now() AT TIME ZONE 'America/Tegucigalpa')::date; a jsonb; original jsonb; before_fp text;
BEGIN
 before_fp=public.payroll_source_fingerprint('1900-01-01','2999-12-31');
 a=public.manager_apply_change('set_employment_end_date',jsonb_build_object('employeeId',e,'endDate',d));
 IF a->'employee'->>'employment_end_date' IS DISTINCT FROM d::text THEN RAISE EXCEPTION 'End date missing from response';END IF;
 IF public.payroll_source_fingerprint('1900-01-01','2999-12-31') IS NOT DISTINCT FROM before_fp THEN RAISE EXCEPTION 'Fingerprint ignores employment end date';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.audit_log WHERE employee_id=e AND action='FECHA_SALIDA_ACTUALIZADA' AND metadata->>'employment_end_date'=d::text) THEN RAISE EXCEPTION 'End date audit missing';END IF;
 original=public.test_mutation_state();
 BEGIN
  PERFORM public.manager_apply_change('set_hire_date',jsonb_build_object('employeeId',e,'hireDate',d+1));RAISE EXCEPTION 'Hire after end accepted';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT LIKE 'El ingreso no puede%' THEN RAISE;END IF;END;
 BEGIN
  PERFORM public.manager_apply_change('set_employment_end_date',jsonb_build_object('employeeId',e,'endDate','1998-12-31'));RAISE EXCEPTION 'End before hire accepted';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT LIKE 'El último día oficial no puede%' THEN RAISE;END IF;END;
 IF public.test_mutation_state() IS DISTINCT FROM original THEN RAISE EXCEPTION 'Invalid employment edit modified data';END IF;
 a=public.attendance_apply_action(e,'clock_in');a=public.attendance_apply_action(e,'clock_out');
 IF NOT EXISTS(SELECT 1 FROM public.attendance_sessions WHERE employee_id=e AND work_date=d AND check_out IS NOT NULL) THEN RAISE EXCEPTION 'Inclusive last day rejected';END IF;
 PERFORM public.manager_apply_change('set_employment_end_date',jsonb_build_object('employeeId',e,'endDate',d-3));
 BEGIN
  PERFORM public.attendance_apply_action(e,'clock_in');RAISE EXCEPTION 'Attendance after end accepted';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT LIKE 'La fecha actual es posterior%' THEN RAISE;END IF;END;
 BEGIN
  PERFORM public.manager_apply_change('set_quincena_addition',jsonb_build_object('employeeId',e,'workDate',d-2));RAISE EXCEPTION 'Manual addition after end accepted';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT LIKE 'La fecha debe estar entre%' THEN RAISE;END IF;END;
 a=public.manager_apply_change('set_employment_end_date',jsonb_build_object('employeeId',e,'endDate',NULL));
 IF a->'employee'->>'employment_end_date' IS NOT NULL THEN RAISE EXCEPTION 'Explicit date clear rejected';END IF;
 BEGIN
  PERFORM public.manager_apply_change('delete_employee',jsonb_build_object('employeeId',e));RAISE EXCEPTION 'Undated deactivation accepted';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT LIKE 'Registra un último día oficial válido%' THEN RAISE;END IF;END;
 a=public.manager_apply_change('delete_employee',jsonb_build_object('employeeId',e,'endDate',d));
 IF (a->'employee'->>'active')::boolean IS NOT FALSE OR a->'employee'->>'employment_end_date' IS DISTINCT FROM d::text THEN RAISE EXCEPTION 'Dated deactivation mismatch';END IF;
 BEGIN
  PERFORM public.confirm_payroll_snapshot('2000-01-16','2000-01-31',jsonb_build_object('startDate','2000-01-16','endDate','2000-01-31','payrollVersion','comersa-v1-preserved','issues','[]'::jsonb,'employeeTotals','[{}]'::jsonb,'sourceFingerprint',public.payroll_source_fingerprint('2000-01-16','2000-01-31')));
  RAISE EXCEPTION 'Unversioned employment report accepted';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM NOT LIKE 'El reporte requiere revisión%' THEN RAISE;END IF;END;
 a=public.confirm_payroll_snapshot('2000-01-16','2000-01-31',jsonb_build_object('startDate','2000-01-16','endDate','2000-01-31','payrollVersion','comersa-v1-preserved','employmentVersion','employment-dates-v1','issues','[]'::jsonb,'employeeTotals','[{}]'::jsonb,'sourceFingerprint',public.payroll_source_fingerprint('2000-01-16','2000-01-31')));
 IF (a->>'alreadyConfirmed')::boolean IS NOT FALSE OR a->'report'->>'employmentVersion' IS DISTINCT FROM 'employment-dates-v1' THEN RAISE EXCEPTION 'Versioned confirmation failed';END IF;
 original=a->'report';
 a=public.confirm_payroll_snapshot('2000-01-16','2000-01-31','{}'::jsonb);
 IF (a->>'alreadyConfirmed')::boolean IS NOT TRUE OR a->'report' IS DISTINCT FROM original THEN RAISE EXCEPTION 'Repeated confirmation changed snapshot';END IF;
 SELECT report INTO original FROM public.payroll_periods WHERE start_date='2000-01-01' AND end_date='2000-01-15';
 a=public.confirm_payroll_snapshot('2000-01-01','2000-01-15','{}'::jsonb);
 IF (a->>'alreadyConfirmed')::boolean IS NOT TRUE OR a->'report' IS DISTINCT FROM original THEN RAISE EXCEPTION 'Legacy confirmed snapshot changed';END IF;
END;$employment$;
SET LOCAL ROLE postgres;
SELECT 'EMPLOYMENT_DATE_DATABASE_CHECKS_PASSED' AS result;
