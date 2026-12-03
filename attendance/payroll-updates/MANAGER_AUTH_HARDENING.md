# Manager authentication logging

The manager API must successfully record each successful or failed authentication attempt before returning protected data or invoking a mutation. A failed security-log insert returns the existing generic server error and stops the request. Throttle-read failure also stops the request. Cleanup of old security attempts remains maintenance rather than a substitute for recording the current attempt.

The shared manager/feed bucket, 15-minute window, five-failure threshold, PBKDF parameters and credential format are unchanged. No manager credential is rotated or saved in browser storage by this update.

Run `node attendance/payroll-updates/manager-auth-tests.mjs` and the existing backend/mutation/feed checks. Tests use synthetic credentials and database responses; no actual credential guessing or employee mutation is required.
