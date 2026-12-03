# Employment dates and historical payroll

Each employee record has one employment window: official hire date through official last day, both inclusive. An active record without an end date is ongoing. A former employee with verified dates is included in overlapping draft periods even when inactive today. Paid weekends, holidays, manual days and regular attendance are limited to this window. Existing overtime and full recurring-deduction formulas are preserved; deductions are not prorated or converted into debt balances.

Inactive records without a last day remain unresolved whenever their unknown window could overlap the requested period, including periods without observed punches. They are excluded from provisional amounts and block confirmation. This is deliberately conservative: absence of a punch is not proof that no weekend/holiday pay was due. A known end before a period excludes that record even if its old hire date is missing. Future hires are excluded from earlier periods. Unknown dates must be verified by the business; the migration does not infer or backfill them.

Original attendance is retained. Nonexcluded records outside known employment dates are flagged and excluded from pay. The manager can correct an official date or explicitly exclude an erroneous day; no checkout timestamp is fabricated. Names never merge employee identities. Rehires should retain a separate employment record rather than rewriting a completed interval.

Personnel management can show active, inactive or all records and save/clear an official last day. Clearing a former employee's last day returns it to unresolved review. Saving an end date preserves the active flag, but attendance writes are limited to recorded employment dates. Deactivation requires a nonfuture official last day and disables access immediately. The person must complete their final checkout before the manager deactivates them.

End dates are included in the report fingerprint. Confirmation requires the new employment-policy version, preventing an older backend from approving a report after the migration. Existing confirmed snapshots are returned before recalculation/version checks and remain immutable.

Release sequence: inspect unchanged deployed definitions, rehearse the generated SQL in an unexposed synthetic schema with rollback, rehearse real-schema definitions with rollback, then apply `employment-dates.sql` plus the updated manager/attendance mutation functions in one guarded transaction. Deploy the self-contained manager API before publishing the manager page. Reload existing pages. Do not update actual employee dates or confirm payroll as a deployment test.

The generator now layers employment policy onto the atomic manager builder. Run all CI checks and `build-atomic-rehearsal.mjs`; the generated rehearsal must end in ROLLBACK. SQL integration and deployment remain pending while the workspace/database UI connection is unavailable.
