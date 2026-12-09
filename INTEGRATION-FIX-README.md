# IIEV integration transport patch

Replace only the files in this ZIP at the project root. No database schema, routes, form UI, Wrangler bindings, or dependency versions were changed. The Sheets tab default remains `Website Enquries` (existing spelling), columns A:T and stable key column O remain unchanged. Both current and legacy Sheets clients use signed service-account OAuth assertions and native fetch. HTTP errors report status and safe machine-readable code without credentials or submitted data. No automatic retry of non-idempotent append requests was added.

Mail: configure `RESEND_API_KEY` as a Cloudflare runtime secret and verify the sender domain in Resend. Existing `EMAIL_FROM` is used; if a different verified sending domain is selected, update EMAIL_FROM in Wrangler and dashboard. SMTP remains the fallback when RESEND_API_KEY is absent. Resend accepts messages over HTTPS; acceptance is not proof of inbox delivery. The primary website notification path uses a stable per-reference/per-recipient idempotency key; provider retention is limited, so exactly-once delivery cannot be guaranteed. Existing mail flags and sheet leases remain unchanged. No Gmail app password is accepted as a Resend key. Existing incoming mail MX records must not be replaced.

## Verify

```
node --test scripts/test-integration-transports.cjs
node --test scripts/test-worker-scope.mjs
npm run lint && npm run typecheck && npm test
npm run cf:build && npm run cf:deploy
```

The transport tests use mocked HTTP and a generated RSA test key. They do not contact Google/Resend. Full application build, real integrations, and live delivery were not verified in this environment (dependencies and assets were not supplied).

Google: existing service-account JSON secret and spreadsheet ID are reused. Enable Sheets API and share spreadsheet with service account as Editor. If tab differs, configure GOOGLE_SHEETS_TAB with exact tab name in build/runtime as appropriate; do not create a duplicate tab blindly.

Retry existing pending website records using the existing authenticated GET `/api/internal/website-sync/` endpoint with `Authorization: Bearer <CRON_SECRET>`; it processes up to 8 per call. Older integration jobs have the separate `/api/jobs/run/` endpoint. Do not submit duplicates to recover pending delivery. Configure a trusted scheduler for the existing endpoints if automatic retries are required; this patch does not install one. Inspect actual response status, MongoDB flags, Google Sheets and mail provider delivery logs.
