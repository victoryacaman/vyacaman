-- ISOLATED EMPTY POSTGRESQL 17 TEST DATABASE ONLY. NOT PRODUCTION.
-- Existing Supabase roles make this fixture fail immediately.
BEGIN;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
CREATE TABLE public.employees(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),employee_code text,name text,schedule_start time,schedule_end time,active boolean DEFAULT true,hire_date date);
CREATE TABLE public.audit_log(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,employee_id uuid,action text,event_id uuid,actor text NOT NULL DEFAULT 'employee',metadata jsonb NOT NULL DEFAULT '{}'::jsonb,occurred_at timestamptz DEFAULT now());
CREATE TABLE public.attendance_sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),employee_id uuid REFERENCES public.employees(id),work_date date,check_in timestamptz,check_out timestamptz,created_at timestamptz DEFAULT now());
CREATE TABLE public.extra_sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),employee_id uuid REFERENCES public.employees(id),work_date date,check_in timestamptz,check_out timestamptz,created_at timestamptz DEFAULT now());
CREATE TABLE public.employee_daily_salary_rates(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),employee_id uuid REFERENCES public.employees(id),daily_salary numeric,effective_from date,created_at timestamptz DEFAULT now(),created_by text);
CREATE TABLE public.employee_overtime_rates(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),employee_id uuid REFERENCES public.employees(id),overtime_rate numeric,effective_from date,created_at timestamptz DEFAULT now(),created_by text);
CREATE TABLE public.employee_loans(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),employee_id uuid REFERENCES public.employees(id),loan_amount numeric,effective_from date,created_at timestamptz DEFAULT now(),created_by text);
CREATE TABLE public.honduras_holidays(date date PRIMARY KEY,name text,created_at timestamptz DEFAULT now());
CREATE TABLE public.quincena_exclusions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),employee_id uuid REFERENCES public.employees(id),work_date date,reason text,created_by text,created_at timestamptz DEFAULT now());
CREATE TABLE public.quincena_additions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),employee_id uuid REFERENCES public.employees(id),work_date date,reason text,created_by text,created_at timestamptz DEFAULT now());
CREATE TABLE public.quincena_ot_exclusions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),employee_id uuid REFERENCES public.employees(id),work_date date,reason text,created_by text,created_at timestamptz DEFAULT now());
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.extra_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_daily_salary_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_overtime_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_loans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.honduras_holidays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quincena_exclusions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quincena_additions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quincena_ot_exclusions ENABLE ROW LEVEL SECURITY;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
INSERT INTO public.employees(id,employee_code,name,schedule_start,schedule_end,hire_date)
VALUES('00000000-0000-0000-0000-000000000001','TEST','Synthetic test employee','06:00','12:00','1999-01-01');
INSERT INTO public.employee_daily_salary_rates(employee_id,daily_salary,effective_from)
VALUES('00000000-0000-0000-0000-000000000001',100,'1999-01-01');
INSERT INTO public.attendance_sessions(employee_id,work_date,check_in,check_out)
VALUES('00000000-0000-0000-0000-000000000001','2000-01-03','2000-01-03T12:00:00Z','2000-01-03T18:00:00Z');
COMMIT;
