IIEV — Cloudflare request lifecycle patch
========================================
Based on iiev-current-production.tar.gz. This ZIP is a patch, NOT a full website.
Extract into the existing iiev-website project folder, retaining all paths.
Back up your existing project/affected files first. Do not delete public, .dev.vars,
.env files, node_modules, or any files not listed in this ZIP. Do not commit secrets.

What changed
------------
* Cloudflare custom entrypoint wraps OpenNext fetch in a request-specific ALS scope.
  Existing DOQueueHandler is re-exported; existing R2/ISR migration is preserved.
* Mongoose connection per invocation, lazily opened and destroyed after the response
  stream and registered background tasks complete. A request-local connection uses
  up to two pooled sockets; normal Node development/tests/seed retain default model
  and connection behavior. No database schema, index specification, or collection name changes.
* Model factory resolves existing Mongoose models against the current connection.
  Legacy direct WebsiteLead / WebsiteDraft models are also routed through this factory.
* Removed cross-request pending redirect/PDF asset promises and SMTP socket pooling;
  Sheets JWT clients are scoped per invocation in Workers.
* SmartForm now posts drafts to the existing /api/forms/draft/ route rather than the
  nonexistent autosave endpoint. Static English dial-country labels/order reduce
  server/browser Intl differences, one possible hydration mismatch source.
* Added dependency-free request lifecycle tests, a real MongoDB regression test in
  the existing Vitest suite, and a read-only production health checker.

Required preflight (Git Bash, project root)
----------------------------------------
  node --test scripts/test-worker-scope.mjs
  npm run lint && npm run typecheck && npm test

Existing dependencies, package.json and package-lock.json are unchanged. The
original archive does not include node_modules, public assets, local env files,
or all untracked config. Do not replace the original project with this ZIP.
This environment verified four independent Node tests and TypeScript syntax /
transpilation, not full semantic typechecking, real MongoDB tests, OpenNext build,
Cloudflare staging or live end-to-end forms. The new MongoDB regression test must
pass locally before deployment. 53 Vitest tests are expected if the previous 52
are still present; the four standalone Node tests are separate.

Runtime secrets (Cloudflare Dashboard)
--------------------------------------
Keep MONGODB_URI, RECAPTCHA_SECRET_KEY, GOOGLE_SERVICE_ACCOUNT_BASE64 and SMTP_PASS
as encrypted runtime secrets. APP_SECRET is required for admin sessions and badge
access links; APP_ENCRYPTION_KEY (32 bytes, base64) is required for encrypted badge
and MFA data; CRON_SECRET (at least 32 characters) authorizes the two job endpoints.
Restore the original stable values if any existed. Do not replace an encryption
key for existing ciphertext. Rotate exposed integration credentials. Verify the
SMTP_USER and EMAIL_FROM identity/authorized send-as alias; the supplied values
use different mailboxes and this patch intentionally preserves them.

Build/deploy (Git Bash)
----------------------
  export NEXT_PUBLIC_RECAPTCHA_SITE_KEY="6Ld7YUIuAAAAADCAuwE6qB6mZJYto5xKyY-0I1XK"
  export NEXT_PUBLIC_SITE_URL="https://www.iievshow.com"
  export SITE_ENV=production
  export ALLOW_INDEXING=true
  npm run cf:build && npm run cf:deploy

The custom-worker.mjs file imports the newly generated .open-next/worker.js;
therefore do not run plain npm run build or deploy an old generated bundle.
No no_handle_cross_request_promise_resolution workaround flag should remain.
Retain the existing DOQueueHandler migration tag; don't create a duplicate migration.

Production verification (after deployment)
------------------------------------------
  node scripts/verify-worker-health.mjs
  npx wrangler tail iiev-website --format pretty

Health test issues 20 sequential + 10 concurrent GET requests (5 at a time),
requires HTTP 200, ok=true, and checks.db=ok. It doesn't prove form delivery.
Test one clearly marked contact submission and verify saved MongoDB record,
Google Sheets row, and both organiser emails. Then test visitor, stall and other
forms, admin login and badges, stale-page ISR revalidation, and browser hydration.
Check the existing external scheduler for /api/internal/website-sync/ and
/api/jobs/run/; this patch does not install a duplicate cron. Health checks only
report integration configuration, not live delivery. No public POSTs are automated.

Automatic Cloudflare Workers Builds
----------------------------------
  Build command: npm run cf:build
  Deploy command: npm run cf:deploy
  Production branch: main
  Root: repository root
Set the four exported build variables above in Cloudflare Build variables (runtime
secrets are separate). Review the diff and push only intended files after testing.
If deploy or health fails, stop, capture the latest safe error category and build
output. Revert changed files or restore the known previous Worker version through
Cloudflare Deployments if necessary (the older version had intermittent DB errors).

Technical basis:
https://developers.cloudflare.com/workers/databases/third-party-integrations/mongodb/
https://opennext.js.org/cloudflare/howtos/custom-worker
