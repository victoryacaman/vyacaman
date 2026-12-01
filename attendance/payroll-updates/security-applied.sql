-- Record of changes APPLIED to COMERSA on 2026-12-01. No payroll-row updates.
BEGIN;
SET LOCAL lock_timeout='3s';
ALTER VIEW public.command_center_activity SET (security_invoker=true);
ALTER VIEW public.command_center_stats SET (security_invoker=true);
REVOKE ALL PRIVILEGES ON public.command_center_activity,public.command_center_stats FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC,anon,authenticated;
REVOKE ALL PRIVILEGES ON public.command_center_tasks FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS command_center_tasks_all_anon ON public.command_center_tasks;
COMMIT;
-- Both view definitions and service_role grants were preserved. The task table was empty.
-- Original view/task ACL: {postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}
-- Original view reloptions: NULL. Original function ACL: {=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
-- Do not automatically restore anonymous grants: that would reopen the exposure.
