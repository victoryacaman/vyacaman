-- Additive manager mutation RPC. Apply only to the attendance project.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE OR REPLACE FUNCTION public.manager_apply_change(p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $body$
DECLARE
 member uuid; employee public.employees%ROWTYPE; changed jsonb; response jsonb;
 audit_action text; audit_metadata jsonb='{}'::jsonb; amount numeric; day date;
 target_table text; value_column text; response_key text; reason text; next_code bigint;
 pin_state jsonb; hours_val numeric;
BEGIN
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR p_action IS NULL OR p_action NOT IN
 ('set_daily_salary','set_overtime_rate','set_loan_amount','set_hire_date','set_employment_end_date','delete_employee','add_employee','change_pin',
  'set_quincena_exclusion','clear_quincena_exclusion','set_quincena_addition','set_ot_exclusion','clear_ot_exclusion') THEN
  RAISE EXCEPTION 'Acción o datos inválidos.' USING ERRCODE='P0001';
 END IF;
 -- Same transaction lock as payroll closure and source-table write guards.
 PERFORM pg_advisory_xact_lock(743821960::bigint);
 IF p_action IN ('add_employee','change_pin') THEN
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'pin_salt',pin_salt,'pin_hash',pin_hash) ORDER BY id),'[]'::jsonb)
   INTO pin_state FROM public.employees WHERE active;
  IF pin_state IS DISTINCT FROM p_data->'pinSnapshot' THEN
   RAISE EXCEPTION 'El personal cambió. Actualiza e intenta nuevamente.' USING ERRCODE='P0001';
  END IF;
  IF length(COALESCE(p_data->>'pin_salt',''))<>24 OR length(COALESCE(p_data->>'pin_hash',''))<>44 THEN
   RAISE EXCEPTION 'Datos de PIN inválidos.' USING ERRCODE='P0001';
  END IF;
 END IF;
 IF p_action<>'add_employee' THEN
  member=(p_data->>'employeeId')::uuid;
  SELECT * INTO employee FROM public.employees WHERE id=member FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Empleado no encontrado.' USING ERRCODE='P0001'; END IF;
 END IF;

 IF p_action IN ('set_daily_salary','set_overtime_rate','set_loan_amount') THEN
  amount=(p_data->>'amount')::numeric; day=(p_data->>'effectiveFrom')::date;
  IF amount IS NULL OR amount='NaN'::numeric OR amount<0 OR amount>1000000 OR day IS NULL
    OR (p_action<>'set_loan_amount' AND amount=0) THEN
   RAISE EXCEPTION 'Monto o fecha efectiva inválidos.' USING ERRCODE='P0001';
  END IF;
  CASE p_action
   WHEN 'set_daily_salary' THEN target_table='employee_daily_salary_rates';value_column='daily_salary';response_key='salaryRate';audit_action='SALARIO_DIARIO_ACTUALIZADO';
   WHEN 'set_overtime_rate' THEN target_table='employee_overtime_rates';value_column='overtime_rate';response_key='overtimeRate';audit_action='VALOR_HORA_EXTRA_ACTUALIZADO';
   WHEN 'set_loan_amount' THEN target_table='employee_loans';value_column='loan_amount';response_key='loan';audit_action='PRESTAMO_ACTUALIZADO';
  END CASE;
  EXECUTE format('INSERT INTO public.%I(employee_id,%I,effective_from,created_by) VALUES($1,$2,$3,''manager'') ON CONFLICT(employee_id,effective_from) DO UPDATE SET %I=EXCLUDED.%I,created_by=''manager'' RETURNING jsonb_build_object(''employee_id'',employee_id,%L,%I,''effective_from'',effective_from)',
    target_table,value_column,value_column,value_column,value_column,value_column) INTO changed USING member,amount,day;
  audit_metadata=jsonb_build_object(value_column,amount,'effective_from',day);

 ELSIF p_action IN ('set_quincena_exclusion','clear_quincena_exclusion','set_quincena_addition','set_ot_exclusion','clear_ot_exclusion') THEN
  day=(p_data->>'workDate')::date;reason=left(p_data->>'reason',500);
  IF day IS NULL THEN RAISE EXCEPTION 'Fecha inválida.' USING ERRCODE='P0001'; END IF;
  CASE p_action
   WHEN 'set_quincena_exclusion' THEN target_table='quincena_exclusions';response_key='exclusion';audit_action='ASISTENCIA_EXCLUIDA';
   WHEN 'clear_quincena_exclusion' THEN target_table='quincena_exclusions';audit_action='ASISTENCIA_EXCLUSION_REVERTIDA';
   WHEN 'set_quincena_addition' THEN target_table='quincena_additions';response_key='addition';audit_action='ASISTENCIA_AGREGADA';
   WHEN 'set_ot_exclusion' THEN target_table='quincena_ot_exclusions';response_key='otExclusion';audit_action='HORA_EXTRA_EXCLUIDA';
   WHEN 'clear_ot_exclusion' THEN target_table='quincena_ot_exclusions';audit_action='HORA_EXTRA_EXCLUSION_REVERTIDA';
  END CASE;
  IF p_action='set_quincena_addition' THEN
   IF day>(now() AT TIME ZONE 'America/Tegucigalpa')::date OR employee.hire_date IS NULL OR day<employee.hire_date OR (employee.employment_end_date IS NOT NULL AND day>employee.employment_end_date) THEN
    RAISE EXCEPTION 'La fecha debe estar entre el ingreso, el último día oficial y hoy.' USING ERRCODE='P0001';
   END IF;
   IF EXISTS(SELECT 1 FROM public.attendance_sessions WHERE employee_id=member AND work_date=day AND check_out IS NOT NULL) THEN
    RAISE EXCEPTION 'Ya existe un registro real para esta fecha.' USING ERRCODE='P0001';
   END IF;
  END IF;
  IF p_action IN ('clear_quincena_exclusion','clear_ot_exclusion') THEN
   EXECUTE format('DELETE FROM public.%I WHERE employee_id=$1 AND work_date=$2',target_table) USING member,day;
   audit_metadata=jsonb_build_object('work_date',day);
  ELSIF p_action='set_ot_exclusion' THEN
   -- NULL hours keeps the legacy meaning (force to zero); a number overrides to exactly that many hours.
   hours_val=NULLIF(p_data->>'hours','')::numeric;
   IF hours_val IS NOT NULL AND (hours_val<0 OR hours_val>24) THEN
    RAISE EXCEPTION 'Horas inválidas.' USING ERRCODE='P0001';
   END IF;
   EXECUTE format('INSERT INTO public.%I(employee_id,work_date,reason,hours,created_by) VALUES($1,$2,$3,$4,''manager'') ON CONFLICT(employee_id,work_date) DO UPDATE SET reason=EXCLUDED.reason,hours=EXCLUDED.hours,created_by=''manager'' RETURNING jsonb_build_object(''employee_id'',employee_id,''work_date'',work_date,''reason'',reason,''hours'',hours)',target_table)
    INTO changed USING member,day,reason,hours_val;
   audit_metadata=jsonb_build_object('work_date',day,'reason',reason,'hours',hours_val);
  ELSE
   EXECUTE format('INSERT INTO public.%I(employee_id,work_date,reason,created_by) VALUES($1,$2,$3,''manager'') ON CONFLICT(employee_id,work_date) DO UPDATE SET reason=EXCLUDED.reason,created_by=''manager'' RETURNING jsonb_build_object(''employee_id'',employee_id,''work_date'',work_date,''reason'',reason)',target_table)
    INTO changed USING member,day,reason;
   audit_metadata=jsonb_build_object('work_date',day,'reason',reason);
  END IF;

 ELSIF p_action='set_hire_date' THEN
  day=(p_data->>'hireDate')::date;
  IF day IS NULL THEN RAISE EXCEPTION 'Fecha de ingreso inválida.' USING ERRCODE='P0001'; END IF;
  IF employee.employment_end_date IS NOT NULL AND day>employee.employment_end_date THEN RAISE EXCEPTION 'El ingreso no puede ser posterior al último día oficial.' USING ERRCODE='P0001';END IF;
  UPDATE public.employees SET hire_date=day WHERE id=member RETURNING * INTO employee;
  audit_action='FECHA_INGRESO_ACTUALIZADA';audit_metadata=jsonb_build_object('hire_date',day);
 ELSIF p_action='set_employment_end_date' THEN
  day=NULLIF(p_data->>'endDate','')::date;
  IF day IS NOT NULL AND employee.hire_date IS NOT NULL AND day<employee.hire_date THEN RAISE EXCEPTION 'El último día oficial no puede ser anterior al ingreso.' USING ERRCODE='P0001';END IF;
  audit_metadata=jsonb_build_object('employment_end_date',day,'previous_employment_end_date',employee.employment_end_date);
  UPDATE public.employees SET employment_end_date=day WHERE id=member RETURNING * INTO employee;
  audit_action='FECHA_SALIDA_ACTUALIZADA';
 ELSIF p_action='delete_employee' THEN
  day=NULLIF(p_data->>'endDate','')::date;
  IF day IS NULL OR day>(now() AT TIME ZONE 'America/Tegucigalpa')::date OR (employee.hire_date IS NOT NULL AND day<employee.hire_date) THEN
   RAISE EXCEPTION 'Registra un último día oficial válido que no sea futuro antes de desactivar.' USING ERRCODE='P0001';
  END IF;
  UPDATE public.employees SET active=false,employment_end_date=day WHERE id=member RETURNING * INTO employee;
  audit_action='EMPLEADO_DESACTIVADO';audit_metadata=jsonb_build_object('employment_end_date',day);
 ELSIF p_action='change_pin' THEN
  IF NOT employee.active THEN RAISE EXCEPTION 'Empleado inactivo.' USING ERRCODE='P0001'; END IF;
  UPDATE public.employees SET pin_salt=p_data->>'pin_salt',pin_hash=p_data->>'pin_hash' WHERE id=member RETURNING * INTO employee;
  audit_action='PIN_ACTUALIZADO';
 ELSIF p_action='add_employee' THEN
  IF btrim(COALESCE(p_data->>'name',''))='' OR length(btrim(p_data->>'name'))>150 THEN RAISE EXCEPTION 'Nombre válido requerido.' USING ERRCODE='P0001'; END IF;
  day=(p_data->>'hireDate')::date;
  IF day IS NULL THEN RAISE EXCEPTION 'Fecha de ingreso requerida.' USING ERRCODE='P0001'; END IF;
  IF COALESCE(p_data->>'start','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR COALESCE(p_data->>'end','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR p_data->>'start'=p_data->>'end' THEN
   RAISE EXCEPTION 'Horario inválido.' USING ERRCODE='P0001';
  END IF;
  SELECT COALESCE(max(NULLIF(regexp_replace(employee_code,'[^0-9]','','g'),'')::bigint),0)+1 INTO next_code FROM public.employees;
  INSERT INTO public.employees(employee_code,name,pin_salt,pin_hash,schedule_start,schedule_end,hire_date)
   VALUES('E'||CASE WHEN next_code<1000 THEN lpad(next_code::text,3,'0') ELSE next_code::text END,btrim(p_data->>'name'),p_data->>'pin_salt',p_data->>'pin_hash',
    (p_data->>'start')::time,(p_data->>'end')::time,day)
   RETURNING * INTO employee;
  member=employee.id;audit_action='EMPLEADO_CREADO';audit_metadata=jsonb_build_object('pin_assigned',true,'hire_date',day,'schedule_start',employee.schedule_start,'schedule_end',employee.schedule_end);
 END IF;

 INSERT INTO public.audit_log(employee_id,action,actor,metadata) VALUES(member,audit_action,'manager',audit_metadata);
 response=jsonb_build_object('ok',true);
 IF p_action NOT IN ('clear_quincena_exclusion','clear_ot_exclusion') THEN
  -- Never return PIN salts or hashes, including for employee creation/updates.
  response=response||jsonb_build_object('employee',jsonb_build_object('id',employee.id,'employee_code',employee.employee_code,'name',employee.name,
   'schedule_start',employee.schedule_start,'schedule_end',employee.schedule_end,'active',employee.active,'hire_date',employee.hire_date,'employment_end_date',employee.employment_end_date));
 END IF;
 IF response_key IS NOT NULL THEN response=response||jsonb_build_object(response_key,changed); END IF;
 IF p_action='set_hire_date' THEN response=response||jsonb_build_object('hireDate',employee.hire_date); END IF;
 RETURN response;
END;
$body$;
REVOKE ALL ON FUNCTION public.manager_apply_change(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.manager_apply_change(text,jsonb) TO service_role;
COMMIT;
