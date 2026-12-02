-- Service-only attendance transaction; first timestamps and audit commit together.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE OR REPLACE FUNCTION public.attendance_apply_action(p_employee_id uuid,p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $body$
DECLARE
 employee public.employees%ROWTYPE; regular public.attendance_sessions%ROWTYPE; extra public.extra_sessions%ROWTYPE;
 stamp timestamptz; day date; event uuid; event_action text; event_time timestamptz; repeated boolean=false;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('clock_in','clock_out','extra_in','extra_out') THEN
  RAISE EXCEPTION 'Acción inválida.' USING ERRCODE='P0001';
 END IF;
 PERFORM pg_advisory_xact_lock(743821960::bigint);
 SELECT * INTO employee FROM public.employees WHERE id=p_employee_id FOR UPDATE;
 IF NOT FOUND OR NOT employee.active THEN RAISE EXCEPTION 'Empleado inactivo o no encontrado.' USING ERRCODE='P0001'; END IF;
 stamp=clock_timestamp();day=(stamp AT TIME ZONE 'America/Tegucigalpa')::date;
 IF employee.hire_date IS NOT NULL AND day<employee.hire_date THEN RAISE EXCEPTION 'La fecha oficial de ingreso aún no ha llegado.' USING ERRCODE='P0001';END IF;
 IF employee.employment_end_date IS NOT NULL AND day>employee.employment_end_date THEN RAISE EXCEPTION 'La fecha actual es posterior al último día oficial registrado.' USING ERRCODE='P0001';END IF;
 IF p_action IN ('clock_in','clock_out') THEN
  SELECT * INTO regular FROM public.attendance_sessions WHERE employee_id=p_employee_id AND work_date=day FOR UPDATE;
  IF p_action='clock_in' THEN
   event_action='ENTRADA';
   IF regular.id IS NULL THEN
    INSERT INTO public.attendance_sessions(employee_id,work_date,check_in) VALUES(p_employee_id,day,stamp) RETURNING * INTO regular;
   ELSE repeated=true; END IF;
   event_time=regular.check_in;
  ELSE
   event_action='SALIDA';
   IF regular.id IS NULL THEN RAISE EXCEPTION 'Primero debes registrar tu entrada.' USING ERRCODE='P0001'; END IF;
   IF regular.check_out IS NULL THEN
    UPDATE public.attendance_sessions SET check_out=stamp WHERE id=regular.id AND check_out IS NULL RETURNING * INTO regular;
   ELSE repeated=true; END IF;
   event_time=regular.check_out;
  END IF;
  event=regular.id;
 ELSE
  SELECT * INTO extra FROM public.extra_sessions WHERE employee_id=p_employee_id AND check_out IS NULL ORDER BY check_in DESC LIMIT 1 FOR UPDATE;
  IF p_action='extra_in' THEN
   event_action='ENTRADA_EXTRA';
   IF extra.id IS NULL THEN
    INSERT INTO public.extra_sessions(employee_id,work_date,check_in) VALUES(p_employee_id,day,stamp) RETURNING * INTO extra;
   ELSE repeated=true; END IF;
   event_time=extra.check_in;
  ELSE
   event_action='SALIDA_EXTRA';
   IF extra.id IS NULL THEN RAISE EXCEPTION 'Primero debes registrar una entrada extra.' USING ERRCODE='P0001'; END IF;
   UPDATE public.extra_sessions SET check_out=stamp WHERE id=extra.id AND check_out IS NULL RETURNING * INTO extra;
   event_time=extra.check_out;
  END IF;
  event=extra.id;
 END IF;
 IF NOT repeated THEN
  INSERT INTO public.audit_log(employee_id,action,event_id) VALUES(p_employee_id,event_action,event);
 END IF;
 RETURN jsonb_build_object('ok',true,'name',employee.name,'action',replace(event_action,'_',' '),'time',event_time,'alreadyRegistered',repeated)
  ||CASE WHEN p_action='extra_out' THEN jsonb_build_object('hours',round(extract(epoch FROM (extra.check_out-extra.check_in))/3600,2)) ELSE '{}'::jsonb END;
END;
$body$;
REVOKE ALL ON FUNCTION public.attendance_apply_action(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.attendance_apply_action(uuid,text) TO service_role;
COMMIT;
