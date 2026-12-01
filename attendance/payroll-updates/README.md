# Attendance payroll confirmation

The backend computes payroll totals and saves an immutable report with its audit entry in one transaction. Stale reports and incomplete inputs cannot be confirmed. Duplicate confirmations return the saved report. Closed reports retain their original breakdown and reject later source edits that affect the closed period.

The frontend uses backend totals, refreshes after edits, shows review and confirmation status, and includes loan deductions in exports. Existing calculation policy is preserved. This records approval and does not transfer funds.

## Validation

Completed: 18 synthetic formula/API cases; generated-backend authentication/reporting/confirmation tests; PostgreSQL fixtures and assertions inside a rolled-back transaction; public-schema rollback rehearsal; two-session advisory-lock exclusion/release; and synthetic browser checks for edits, exports, closure, and saved history. TypeScript syntax was checked after type stripping. A strict Deno typecheck and full concurrent application stress test were not performed.

```sh
node attendance/payroll-updates/tests.mjs
node attendance/payroll-updates/backend-tests.mjs supabase/functions/manager-api/index.ts
node attendance/payroll-updates/browser-fixture.mjs /tmp/payroll-fixture.html
```

Use isolated fixtures or rolled-back transactions for database tests. Never confirm a real payroll as an automated test. The synthetic browser fixture auto-accepts its confirmation dialog; the production page requires a manager action.

## Release status

The database schema and self-contained manager backend were deployed on December 1, 2026. The deployed source matches the tested candidate. Business records were unchanged, no payroll was confirmed, anonymous payroll access is denied, and RLS is enabled. Frontend publication and the authenticated production smoke test remain pending; see the pull request for the latest release status.

Preserve the deployed source before replacing it. Deployment order is database schema, backend, then frontend. The generator can reproduce the backend from the preserved original; it must not overwrite that recovery input.

## Follow-up work

Previously unconfirmed inactive-employee history, attendance corrections, repayment-ledger design, and attendance-feed access need separate review. Do not infer missing attendance timestamps, change calculation policy, migrate loan balances, or run payments during this release.
