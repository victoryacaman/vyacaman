# COMERSA payroll confirmation update — draft

Target: Panel de Asistencia, project `bzesypxndifsycgxtpad`. Current manager page: https://victoryacaman.github.io/vyacaman/attendance/gerente/ .

## Applied security work (December 1, 2026)

- The two command-center views now use security_invoker and deny anon/authenticated direct access; service_role access and view definitions were preserved.
- Public execution of the rls_auto_enable event-trigger function was revoked. Anonymous command_center_tasks access and the unrestricted policy were removed. That table had no rows; the current manager page does not use it.
- The critical/warning Advisor Center filters showed no findings after verification. This is not a complete penetration test. The live attendance-feed endpoint intentionally exposes employee name/action/time according to the existing notes, and still needs a separate access review.
- No employee attendance, salary, loan, or payment rows were changed. The legacy unused command-center feeds are restricted; the real manager API reads base tables and was preserved.

## Proposed behavior in this draft

The manager API calculates totals itself, records an immutable report and audit entry in one database transaction, rejects stale reports and missing-data issues, and returns saved reports when a confirmed period is requested again. Repeat confirmation is idempotent. Changes to attendance/rates affecting a closed period are rejected by database guards. This records payroll approval; it does not transfer money.

The frontend shows confirmation status and review issues, requires an explicit close action, uses the saved breakdown, disables edits for closed reports, and exports the loan deduction in CSV/planilla. CSV text cells that look like spreadsheet formulas are neutralized.

Overtime and loan calculation policy is copied from the current frontend. The one-hour overtime rule, four-hour trigger, per-day HE exclusions, recurring latest loan amount, and existing paid-weekend/holiday logic remain. No real checkout times or loan balances are invented. Existing unconfirmed historical reports still use the old active-employee selection: snapshots protect confirmed history going forward, but cannot reconstruct past payrolls that were never saved. That historical eligibility problem needs employment dates and business review separately.

## Validation and deployment gate

18 synthetic formula/API cases passed in the agent JavaScript runtime, plus source syntax and route-patcher checks. The reproducible Node test file is included. SQL execution, locking/concurrency tests, generated Edge Function validation, manager-login checks, and end-to-end confirmation are NOT yet complete because the computer/Supabase browser connection became unavailable. This branch must stay draft and unmerged until those checks pass.

1. Restore the computer session and preserve the deployed manager-api source. A recovery copy was downloaded before the disconnection.
2. Run `node attendance/payroll-updates/tests.mjs`.
3. In an isolated PostgreSQL 17 database, apply `schema-fixture.sql`, then `schema.sql`, then `schema-tests.sql`. Test concurrent source changes vs confirmation in two sessions as well. This SQL is an implementation draft, not approved test evidence.
4. Generate a candidate backend from the deployed original: `node attendance/payroll-updates/build-manager-api.mjs ORIGINAL_INDEX_TS OUTPUT_INDEX_TS`. The script refuses an unexpected baseline and preserves the recovery input. Review its exact diff, validate TypeScript/Deno, and test the auth and mutation routes with mocks.
5. Recheck the production schema/source, apply the reviewed schema using a reversible rehearsal, deploy the generated manager-api, then publish the frontend. Until the backend supports snapshots, the new frontend disables confirmation instead of falling back to audit-only confirmation.
6. Recheck security, login, normal attendance, unchanged business data, reporting, stale-report rejection, duplicate confirmation, historical snapshot reads, and closed-period guards. Use synthetic transactions or an isolated environment; do not confirm a real employee payroll as an agent test.

Do not delete the abandoned extra_sessions records, change holiday dates, reinterpret overtime, migrate loan balances, or run actual payments as part of this change. These need separate business-specific work.
