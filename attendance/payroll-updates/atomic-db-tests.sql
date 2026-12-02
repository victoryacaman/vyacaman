-- Synthetic isolated schema only. The wrapper rolls back every row and object.
CREATE FUNCTION public.test_mutation_state() RETURNS jsonb LANGUAGE sql AS $test$
 SELECT jsonb_build_object(
  'employees',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.employees t),
  'salary',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.employee_daily_salary_rates t),
  'overtime',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.employee_overtime_rates t),
  'loans',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.employee_loans t),
  'exclusions',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.quincena_exclusions t),
  'additions',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.quincena_additions t),
  'ot_exclusions',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.quincena_ot_exclusions t),
  'audit',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.audit_log t));
$test$;
SET LOCAL ROLE service_role;
DO $tests$
DECLARE e uuid='00000000-0000-0000-0000-000000000001'; result jsonb; snap jsonb; new_id uuid; old_state jsonb; n bigint;
BEGIN
 result=public.manager_apply_change('set_daily_salary',jsonb_build_object('employeeId',e,'amount',150,'effectiveFrom','2000-01-01'));
 IF result->'salaryRate'->>'daily_salary'<>'150' THEN RAISE EXCEPTION 'Salary response mismatch'; END IF;
 result=public.manager_apply_change('set_daily_salary',jsonb_build_object('employeeId',e,'amount',155,'effectiveFrom','2000-01-01'));
 IF (SELECT count(*) FROM public.employee_daily_salary_rates WHERE employee_id=e AND effective_from='2000-01-01')<>1 THEN RAISE EXCEPTION 'Upsert duplicated salary'; END IF;
 result=public.manager_apply_change('set_overtime_rate',jsonb_build_object('employeeId',e,'amount',300,'effectiveFrom','2000-01-01'));
 IF result->'overtimeRate'->>'overtime_rate'<>'300' THEN RAISE EXCEPTION 'Overtime response mismatch'; END IF;
 result=public.manager_apply_change('set_loan_amount',jsonb_build_object('employeeId',e,'amount',0,'effectiveFrom','2000-01-01'));
 IF result->'loan'->>'loan_amount'<>'0' THEN RAISE EXCEPTION 'Zero deduction rejected'; END IF;
 result=public.manager_apply_change('set_hire_date',jsonb_build_object('employeeId',e,'hireDate','1999-01-02'));
 IF result->>'hireDate'<>'1999-01-02' THEN RAISE EXCEPTION 'Hire date response mismatch'; END IF;
 PERFORM public.manager_apply_change('set_quincena_exclusion',jsonb_build_object('employeeId',e,'workDate','2000-01-04','reason','Synthetic'));
 PERFORM public.manager_apply_change('clear_quincena_exclusion',jsonb_build_object('employeeId',e,'workDate','2000-01-04'));
 PERFORM public.manager_apply_change('set_quincena_addition',jsonb_build_object('employeeId',e,'workDate','2000-01-04','reason','Synthetic'));
 PERFORM public.manager_apply_change('set_ot_exclusion',jsonb_build_object('employeeId',e,'workDate','2000-01-04'));
 PERFORM public.manager_apply_change('clear_ot_exclusion',jsonb_build_object('employeeId',e,'workDate','2000-01-04'));
 SELECT jsonb_agg(jsonb_build_object('id',id,'pin_salt',pin_salt,'pin_hash',pin_hash) ORDER BY id) INTO snap FROM public.employees WHERE active;
 result=public.manager_apply_change('change_pin',jsonb_build_object('employeeId',e,'pin_salt',repeat('s',24),'pin_hash',repeat('h',44),'pinSnapshot',snap));
 IF result->'employee' ? 'pin_salt' OR result->'employee' ? 'pin_hash' THEN RAISE EXCEPTION 'Private PIN fields returned'; END IF;
 old_state=public.test_mutation_state();
 BEGIN
  PERFORM public.manager_apply_change('change_pin',jsonb_build_object('employeeId',e,'pin_salt',repeat('s',24),'pin_hash',repeat('x',44),'pinSnapshot',snap));
  RAISE EXCEPTION 'Stale PIN validation accepted';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM NOT LIKE 'El personal cambió.%' THEN RAISE; END IF;
 END;
 IF public.test_mutation_state() IS DISTINCT FROM old_state THEN RAISE EXCEPTION 'Stale PIN modified data'; END IF;
 SELECT jsonb_agg(jsonb_build_object('id',id,'pin_salt',pin_salt,'pin_hash',pin_hash) ORDER BY id) INTO snap FROM public.employees WHERE active;
 result=public.manager_apply_change('add_employee',jsonb_build_object('name','Synthetic new employee','hireDate','1999-01-01','start','06:00','end','12:00','pin_salt',repeat('s',24),'pin_hash',repeat('n',44),'pinSnapshot',snap));
 new_id=(result->'employee'->>'id')::uuid;
 IF result->'employee' ? 'pin_hash' OR result->'employee'->>'employee_code'<>'E001' OR result->'employee'->>'hire_date'<>'1999-01-01' THEN RAISE EXCEPTION 'New employee response mismatch'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.audit_log WHERE employee_id=new_id AND metadata->>'hire_date'='1999-01-01') THEN RAISE EXCEPTION 'Hire date missing from creation audit';END IF;
 PERFORM public.manager_apply_change('delete_employee',jsonb_build_object('employeeId',new_id,'endDate','1999-01-10'));
 IF (SELECT active FROM public.employees WHERE id=new_id) THEN RAISE EXCEPTION 'Deactivation failed'; END IF;
 SELECT count(*) INTO n FROM public.audit_log;
 IF n<>13 THEN RAISE EXCEPTION 'Expected one audit per successful edit: got %',n; END IF;
 IF EXISTS(SELECT 1 FROM public.audit_log WHERE metadata ? 'pin_salt' OR metadata ? 'pin_hash' OR metadata ? 'pinSnapshot') THEN RAISE EXCEPTION 'PIN material leaked into audit'; END IF;
 old_state=public.test_mutation_state();
 BEGIN
  PERFORM public.manager_apply_change('set_quincena_addition',jsonb_build_object('employeeId',e,'workDate','2000-01-03'));
  RAISE EXCEPTION 'Manual day accepted despite complete attendance';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM NOT LIKE 'Ya existe un registro real%' THEN RAISE; END IF;
 END;
 IF public.test_mutation_state() IS DISTINCT FROM old_state THEN RAISE EXCEPTION 'Rejected addition modified data'; END IF;
END;
$tests$;

SET LOCAL ROLE postgres;
INSERT INTO public.quincena_exclusions(employee_id,work_date) VALUES('00000000-0000-0000-0000-000000000001','2000-01-04');
INSERT INTO public.quincena_ot_exclusions(employee_id,work_date) VALUES('00000000-0000-0000-0000-000000000001','2000-01-04');
CREATE FUNCTION public.test_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $fail$
BEGIN RAISE EXCEPTION 'SYNTHETIC_AUDIT_FAILURE' USING ERRCODE='P0001'; END;
$fail$;
CREATE TRIGGER synthetic_audit_failure BEFORE INSERT ON public.audit_log FOR EACH ROW EXECUTE FUNCTION public.test_reject_audit();
SET LOCAL ROLE service_role;
DO $rollback_tests$
DECLARE e uuid='00000000-0000-0000-0000-000000000001'; operation text; payload jsonb; old_state jsonb; snap jsonb;
BEGIN
 FOREACH operation IN ARRAY ARRAY['set_daily_salary','set_overtime_rate','set_loan_amount','set_hire_date','set_employment_end_date','delete_employee','add_employee','change_pin','set_quincena_exclusion','clear_quincena_exclusion','set_quincena_addition','set_ot_exclusion','clear_ot_exclusion'] LOOP
  SELECT jsonb_agg(jsonb_build_object('id',id,'pin_salt',pin_salt,'pin_hash',pin_hash) ORDER BY id) INTO snap FROM public.employees WHERE active;
  payload=jsonb_build_object('employeeId',e,'amount',222,'effectiveFrom','2000-01-01','workDate','2000-01-04','hireDate','1999-01-03','endDate','1999-12-31',
   'name','Synthetic failure employee','start','06:00','end','12:00','pin_salt',repeat('s',24),'pin_hash',repeat('z',44),'pinSnapshot',snap);
  old_state=public.test_mutation_state();
  BEGIN
   PERFORM public.manager_apply_change(operation,payload);
   RAISE EXCEPTION 'Audit failure did not abort %',operation;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
   IF SQLERRM<>'SYNTHETIC_AUDIT_FAILURE' THEN RAISE; END IF;
  END;
  IF public.test_mutation_state() IS DISTINCT FROM old_state THEN RAISE EXCEPTION 'Audit failure left partial edit: %',operation; END IF;
 END LOOP;
END;
$rollback_tests$;
SET LOCAL ROLE postgres;
DROP TRIGGER synthetic_audit_failure ON public.audit_log;
INSERT INTO public.payroll_periods(start_date,end_date,source_fingerprint,report)
 VALUES('2000-01-01','2000-01-15','synthetic',jsonb_build_object('startDate','2000-01-01','endDate','2000-01-15','employees',jsonb_build_array(jsonb_build_object('id','00000000-0000-0000-0000-000000000001'))));
SET LOCAL ROLE service_role;
DO $closed_tests$
DECLARE old_state jsonb=public.test_mutation_state();
BEGIN
 BEGIN
  PERFORM public.manager_apply_change('set_daily_salary','{"employeeId":"00000000-0000-0000-0000-000000000001","amount":333,"effectiveFrom":"2000-01-01"}'::jsonb);
  RAISE EXCEPTION 'Closed period change accepted';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM NOT LIKE '%quincena confirmada%' THEN RAISE; END IF;
 END;
 IF public.test_mutation_state() IS DISTINCT FROM old_state THEN RAISE EXCEPTION 'Closed guard left partial edit'; END IF;
END;
$closed_tests$;
SET LOCAL ROLE anon;
DO $anon_test$ BEGIN
 BEGIN PERFORM public.manager_apply_change('delete_employee','{}'::jsonb);RAISE EXCEPTION 'Anonymous mutation access';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END; $anon_test$;
SET LOCAL ROLE authenticated;
DO $authenticated_test$ BEGIN
 BEGIN PERFORM public.manager_apply_change('delete_employee','{}'::jsonb);RAISE EXCEPTION 'Authenticated mutation access';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END; $authenticated_test$;
SET LOCAL ROLE postgres;
SELECT 'ATOMIC_MANAGER_DATABASE_CHECKS_PASSED' AS result;
