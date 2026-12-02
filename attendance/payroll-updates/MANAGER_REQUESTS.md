# Manager request reliability

Changing the selected month or quincena immediately clears the previous report and disables export, print and confirmation until the selected report is generated. Superseded report reads are aborted and older responses are ignored. Payroll writes invalidate any pending report read.

Logout aborts pending requests, clears personnel/payroll/history data and PIN inputs, and prevents delayed responses from reopening the application. The manager credential is held only in memory and cleared from the login field after successful authorization.

Only one manager change can be submitted at a time. Period selectors and write controls are disabled while it is in progress. Requests time out after 30 seconds. Interrupted writes warn the manager to refresh and verify the result before submitting again; no write is retried automatically.

Daily-control polling runs every 20 seconds, pauses when the document is hidden or another section is selected, and never overlaps a dashboard request. Failed refreshes keep the current view and show that it represents the last successful query. The global refresh button now refreshes history when history is selected.

Validation: `node attendance/payroll-updates/manager-ui-tests.mjs` covers controlled out-of-order responses, cancellation, logout, period invalidation, duplicate submissions, timeout/network errors, login retry, confirmation display, and polling. All requests and employee records in these tests are synthetic. The existing local browser fixture additionally verifies actual DOM controls, salary-save refresh, matching CSV totals and logout. Existing payroll/backend/mutation/feed checks remain in CI.

This frontend update does not change the database, payroll formulas or stored business records. Already-open pages need to be reloaded to receive the update.
