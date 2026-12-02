# Attendance notification access

The attendance feed accepts POST requests with the existing manager code in the JSON body. It authenticates before reading employee events and shares the manager API's failed-attempt bucket. Responses are marked no-store and return only event name, action, and time. Credentials are not accepted in URLs.

The dashboard starts locked. Use the attendance panel's notification controls to connect. The credential exists only in memory; disconnect, workstation lockdown, or page reload requires signing in again. Disconnect removes attendance messages from the activity log and stops polling. The employee kiosk and the manager page retain their existing login flows.

Deploy the protected backend before publishing the dashboard update. Older dashboard tabs stop receiving events until refreshed; never restore anonymous feed access to make an old tab work. Preserve the deployed source before replacing it.

Validation:

```sh
node attendance/payroll-updates/feed-tests.mjs
node attendance/payroll-updates/tests.mjs
node attendance/payroll-updates/backend-tests.mjs supabase/functions/manager-api/index.ts
```

The feed tests cover anonymous/malformed/wrong-code access, shared throttling, minimal responses, Honduras date boundaries, cursor validation, private-error handling, client polling, disconnect, and late-response cancellation. The browser fixture uses synthetic events and a synthetic credential; it does not contact Supabase.

For a browser fixture, run `node attendance/payroll-updates/feed-browser-fixture.mjs OUTPUT_HTML` and serve it together with `/attendance/feed-client.js`. Confirm no initial feed requests, rejected login without names, authorized events, and removal on disconnect.

No payroll approvals, salary changes, credential changes, or attendance mutations are part of this update.
