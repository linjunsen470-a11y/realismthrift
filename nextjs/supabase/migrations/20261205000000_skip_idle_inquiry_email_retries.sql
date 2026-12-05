-- Skip idle HTTP callbacks to Vercel when no inquiry email jobs are due for
-- retry or awaiting 23-hour retry-window expiry cleanup.
-- Fresh installations configure the retry job after enabling Supabase Cron.
do $$
declare
  v_command text := $cmd$
do $retry$
begin
  if exists (
    select 1
    from public.inquiry_email_jobs j
    where (
      (
        j.status in ('queued', 'failed')
        and j.attempt_count < 5
        and j.next_attempt_at <= now()
        and j.created_at >= now() - interval '23 hours'
      )
      or (
        j.status = 'processing'
        and j.attempt_count <= 5
        and j.locked_until <= now()
        and j.created_at >= now() - interval '23 hours'
      )
      or (
        j.status in ('queued', 'failed')
        and j.created_at < now() - interval '23 hours'
        and j.resend_email_id is null
      )
      or (
        j.status = 'processing'
        and j.created_at < now() - interval '23 hours'
        and j.locked_until < now()
        and j.resend_email_id is null
      )
    )
  ) then
    perform net.http_post(
      url := (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'inquiry_retry_url'
      ),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'inquiry_retry_secret'
        )
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 10000
    );
  end if;
end;
$retry$;
$cmd$;
begin
  if to_regclass('cron.job') is not null then
    perform cron.alter_job(jobid, schedule := '*/15 * * * *', command := v_command)
    from cron.job
    where jobname = 'retry-inquiry-emails'
      and database = current_database();
  end if;
end;
$$;
