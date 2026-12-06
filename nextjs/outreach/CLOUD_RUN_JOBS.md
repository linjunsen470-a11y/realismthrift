# RealismThrift Outreach Cloud Run Jobs (Reoon Verify + Scheduled Cold Email)

Minimal, duplicate-safe Cloud Run Jobs + Cloud Scheduler runtime that directly reuses `nextjs/lib/outreach/` against Supabase (`tjbeeackrjpojejxhnzq`) and Gmail (`jason@realismthriftglobal.com`), with zero public HTTP attack surface and no extra orchestration frameworks.

## Architecture & Files

| File | Purpose |
| :--- | :--- |
| `outreach/reoon.ts` | Reoon Email Verifier v1 client (`check-account-balance`, `verify?mode=power`, `create-bulk-verification-task`, `get-result-bulk-verification-task`) + deep Power Mode evaluator (`evaluateReoonResult`) mapping into `rt_leads.email_verification_status` (`valid`, `risky`, `invalid`, `unknown`). |
| `outreach/verify-emails.ts` | Cloud Run Jobs `realismthrift-reoon-verify` and `realismthrift-reoon-poll`. Verifies **150 untouched leads/day** (`not_checked` + `draft_status='not_started'` + `outreach_status='not_started'` + `do_not_contact=false`, prioritizing `opening_line IS NOT NULL`). Atomically pre-claims each batch in Supabase (`not_checked` -> `queued` with `claim:<uuid>`) before calling Reoon to prevent duplicate credit spend under at-least-once Scheduler delivery, writes results strictly by `rt_leads.id` (no unescaped `.ilike` wildcards), resumes pending `email_verification_job_id` tasks first, supports `REOON_POLL_ONLY=true`, and permanently suppresses `invalid`/`spamtrap`/`disposable`/`disabled` leads. |
| `outreach/scheduled-send.ts` | Cloud Run Job `realismthrift-outreach-send`. Reconciles `sending`/`send_unknown` before claiming new sends, enforces `Asia/Shanghai` **150/day** quota (`outreach_claim_send`), auto-creates fresh drafts from `rt_leads.opening_line` using the cleaned-up `template.ts` (with Gmail `in:sent` pre-check), enforces `rt_leads.email_verification_status='valid'` + `outreach_status='not_started'`, writes all `rt_leads` state strictly by primary key `id`, applies Gmail-Sent-verified 404 stale-draft recovery, and paces sends with **8–20s** random jitter. |
| `outreach/Dockerfile` | Multi-stage `node:24-slim` image built with `pnpm@12.18.0 --frozen-lockfile` (`job-package.json` + `job-pnpm-lock.yaml`), compiling `dist/scheduled-send.mjs` and `dist/verify-emails.mjs` via `esbuild` and pruning devDependencies so only the 4 runtime dependencies remain (`@supabase/supabase-js`, `drizzle-orm`, `mailparser`, `nodemailer`). |
| `outreach/job-package.json` & `job-pnpm-lock.yaml` | Minimal locked runtime manifest for reproducible container builds. |
| `outreach/cloudbuild.yaml` & `.gcloudignore` | Minimal Cloud Build submission (~150 KB upload context). |
| `outreach/env.verify.yaml`, `env.poll.yaml`, `env.send.yaml` | Non-sensitive default runtime environment configs (`DRY_RUN="true"` and `OUTREACH_SENDING_ENABLED="false"` by default). |

## Daily Schedule (Asia/Shanghai, \$0/mo GCP Free Tier)

1. **`realismthrift-reoon-verify-schedule`** (`0 2 * * *`, `Asia/Shanghai`): Invokes `realismthrift-reoon-verify` to atomically claim and submit up to **150** fresh leads to Reoon Bulk Power Mode, save `email_verification_job_id`, and poll until complete.
2. **`realismthrift-reoon-poll-schedule`** (`45 2 * * *`, `Asia/Shanghai`): Invokes the dedicated `realismthrift-reoon-poll` job (`REOON_POLL_ONLY=true` baked into job env, plain `roles/run.invoker`, no `:run` overrides required) to harvest any slow bulk task without ever submitting a second batch.
3. **`realismthrift-outreach-send-schedule`** (`0 9,13,17 * * *`, `Asia/Shanghai`): Invokes `realismthrift-outreach-send` across 3 batches × max `50` sends/batch = **150/day hard cap**. With `OUTREACH_JOB_BATCH_HOURS="9/13/17"`, each batch dynamically spreads available ready `valid` leads evenly across the remaining batches of the day (`ceil(pool / remainingBatches)` capped at `50`) so later batches avoid empty runs on lower-yield Reoon days, with `8–20s` random inter-send jitter (`tasks=1`, `max-retries=0`, `task-timeout=1800s`).

## Secret Manager & IAM Bindings (Project `canvas-verve-481408-g0`, Region `us-west1`)

Runtime identity `outreach-job-runner@canvas-verve-481408-g0.iam.gserviceaccount.com` holds `roles/secretmanager.secretAccessor` only on these 5 secrets:

| Secret Name | Env Var | Used By |
| :--- | :--- | :--- |
| `outreach-reoon-api-key` | `REOON_EMAIL_VERIFY_API_KEY` | Verify / Poll Jobs (+ optional on-demand check in Send Job) |
| `outreach-supabase-secret-key` | `SUPABASE_SECRET_KEY` | All 3 Jobs |
| `outreach-google-client-id` | `OUTREACH_GOOGLE_CLIENT_ID` | Send Job |
| `outreach-google-client-secret` | `OUTREACH_GOOGLE_CLIENT_SECRET` | Send Job |
| `outreach-credential-key` | `OUTREACH_CREDENTIAL_KEY` | Send Job (decrypts `gmail_connected` in `outreach_events`) |

Scheduler identity `outreach-scheduler-invoker@canvas-verve-481408-g0.iam.gserviceaccount.com` holds least-privilege `roles/run.invoker` only on `realismthrift-reoon-verify`, `realismthrift-reoon-poll`, and `realismthrift-outreach-send` (no `run.jobs.runWithOverrides` or `roles/run.developer` required).

## Reoon Result Classification

- `safe`, `valid`, `role_account` (when `REOON_ALLOW_ROLE_ACCOUNT=true` and no negative Power Mode flags) → `valid` (eligible to draft & send).
- `catch_all`, `inbox_full` (including `role_account` with `is_catch_all=true` or `has_inbox_full=true`) → `risky` (blocked from auto-send by default).
- `invalid`, `disabled`, `disposable`, `temporary`, `spamtrap` (or `is_spamtrap`/`is_disposable`/`is_disabled`/`is_deliverable=false`/`mx_accepts_mail=false`) → `invalid` + permanent suppression (`do_not_contact=true`, `outreach_status='suppressed'`, `draft_status='blocked'` where allowed by CHECK constraints).
- `unknown` → `unknown` (blocked from auto-send; credits refunded by Reoon).

## Production Cutover Checklist

1. **Merge & cut over PR #24 first** (`codex/migrate-outreach-to-supabase`) so production `/email-preferences` and `/api/email-preferences/one-click` write to Supabase. During cutover, reconcile the `2026-12-07` 30-email live batch in Supabase alongside any pending Neon unsubscribes, do-not-contact updates, or in-flight sends.
2. Confirm `OUTREACH_RFC8058_VERIFIED=true` after verifying Google DKIM coverage of `List-Unsubscribe` and `List-Unsubscribe-Post` on a received test email and testing one-click unsubscribe against production.
3. Switch the 3 Cloud Run Jobs from `DRY_RUN=true` to live production env (`OUTREACH_TEST_RECIPIENTS=""`, `DRY_RUN=false`, and `OUTREACH_SENDING_ENABLED=true`, `OUTREACH_RFC8058_VERIFIED=true` on `realismthrift-outreach-send`). For conservative warmup, start with `OUTREACH_JOB_MAX_PER_RUN=10` (50/day) before raising to `30` (150/day).
4. Resume the 3 Cloud Scheduler jobs (`realismthrift-reoon-verify-schedule`, `realismthrift-reoon-poll-schedule`, `realismthrift-outreach-send-schedule`).
