# Atomic manager edits

Manager edits use one service-only, security-invoker database function. Each change and its manager audit entry either commit together or roll back together. Existing payroll-period write guards remain in force, using the same transaction advisory lock as payroll closure.

The RPC covers salary and overtime rates, recurring deductions, hire dates, deactivation, employee creation, PIN assignment, manual paid days, and day/overtime exclusions. Browser response fields are preserved. PIN hashes and salts are never returned or stored in audit metadata. PIN assignment rechecks the validated active-employee snapshot inside the transaction to reject concurrent changes.

Validation commands:

```sh
node attendance/payroll-updates/tests.mjs
node attendance/payroll-updates/backend-tests.mjs supabase/functions/manager-api/index.ts
node attendance/payroll-updates/mutation-tests.mjs supabase/functions/manager-api/index.ts
node attendance/payroll-updates/feed-tests.mjs
node attendance/payroll-updates/build-atomic-rehearsal.mjs OUTPUT_SQL
```

The generated SQL rehearsal creates only an unexposed synthetic schema and ends in ROLLBACK. It checks all mutation types, response fields, stale PIN validation, anonymous denial, closed-period rejection, and forced audit failure with no partial business edits. Do not run the fixture or assertion files directly against production tables.

Release order: run the rollback-only SQL rehearsal, rehearse the function definition with rollback against the real schema, apply `manager-mutations.sql`, then deploy the tested self-contained manager backend. Do not test mutations on actual employees. Keep a copy of the pre-atomic backend; the generator requires a separate input and output.

This update does not change payroll formulas, infer employment dates, rotate employee PINs, confirm payroll, or alter business records during deployment.
