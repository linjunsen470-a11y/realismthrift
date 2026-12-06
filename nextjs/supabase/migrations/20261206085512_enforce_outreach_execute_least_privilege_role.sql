-- Enforce outreach_execute boundaries with real PostgreSQL role privileges
-- (defense-in-depth beneath the SQL allowlist). Running SECURITY DEFINER as
-- the dedicated least-privilege role outreach_sql_executor de-escalates
-- service_role down to SELECT/INSERT/UPDATE on the 4 outreach_* tables and
-- EXECUTE on the 13 outreach_* business functions only (no DELETE, no access
-- to inquiries/rt_leads/auth/storage/vault, and RESET ROLE is impossible).
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'outreach_sql_executor') then
    create role outreach_sql_executor nologin nobypassrls;
  end if;
  execute format('grant outreach_sql_executor to %I', current_user);
end
$$;

grant usage on schema public to outreach_sql_executor;
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'extensions') then
    execute 'grant usage on schema extensions to outreach_sql_executor';
  end if;
end
$$;

revoke all on all tables in schema public from outreach_sql_executor;
grant select, insert, update on table
  public.outreach_contacts,
  public.outreach_messages,
  public.outreach_events,
  public.outreach_preference_tokens
to outreach_sql_executor;

grant execute on function
  public.outreach_apply_unsubscribe(uuid, text),
  public.outreach_attach_draft(uuid, text),
  public.outreach_claim_send(uuid, text, integer),
  public.outreach_claim_send(uuid, text, integer, jsonb, date),
  public.outreach_confirm_resubscribe(text),
  public.outreach_import_contact(text, text, text, text),
  public.outreach_import_existing_draft(uuid, text, text, text),
  public.outreach_prepare_message(uuid, text, text),
  public.outreach_preview_confirmation(text),
  public.outreach_record_inbound(uuid, text, text, jsonb),
  public.outreach_request_resubscribe(text, text, text, text),
  public.outreach_review_contact(uuid, text),
  public.outreach_unsubscribe(text, text)
to outreach_sql_executor;

-- Scoped RLS policies for outreach_sql_executor only (anon and authenticated
-- remain denied via both zero table privileges and zero RLS policies; no DELETE).
drop policy if exists outreach_executor_select on public.outreach_contacts;
drop policy if exists outreach_executor_insert on public.outreach_contacts;
drop policy if exists outreach_executor_update on public.outreach_contacts;
create policy outreach_executor_select on public.outreach_contacts for select to outreach_sql_executor using (true);
create policy outreach_executor_insert on public.outreach_contacts for insert to outreach_sql_executor with check (true);
create policy outreach_executor_update on public.outreach_contacts for update to outreach_sql_executor using (true) with check (true);

drop policy if exists outreach_executor_select on public.outreach_messages;
drop policy if exists outreach_executor_insert on public.outreach_messages;
drop policy if exists outreach_executor_update on public.outreach_messages;
create policy outreach_executor_select on public.outreach_messages for select to outreach_sql_executor using (true);
create policy outreach_executor_insert on public.outreach_messages for insert to outreach_sql_executor with check (true);
create policy outreach_executor_update on public.outreach_messages for update to outreach_sql_executor using (true) with check (true);

drop policy if exists outreach_executor_select on public.outreach_events;
drop policy if exists outreach_executor_insert on public.outreach_events;
drop policy if exists outreach_executor_update on public.outreach_events;
create policy outreach_executor_select on public.outreach_events for select to outreach_sql_executor using (true);
create policy outreach_executor_insert on public.outreach_events for insert to outreach_sql_executor with check (true);
create policy outreach_executor_update on public.outreach_events for update to outreach_sql_executor using (true) with check (true);

drop policy if exists outreach_executor_select on public.outreach_preference_tokens;
drop policy if exists outreach_executor_insert on public.outreach_preference_tokens;
drop policy if exists outreach_executor_update on public.outreach_preference_tokens;
create policy outreach_executor_select on public.outreach_preference_tokens for select to outreach_sql_executor using (true);
create policy outreach_executor_insert on public.outreach_preference_tokens for insert to outreach_sql_executor with check (true);
create policy outreach_executor_update on public.outreach_preference_tokens for update to outreach_sql_executor using (true) with check (true);

-- Switch outreach_execute ownership to outreach_sql_executor with SECURITY DEFINER
-- so calls from service_role execute strictly with outreach_sql_executor privileges.
grant create on schema public to outreach_sql_executor;
alter function public.outreach_execute(text, jsonb) owner to outreach_sql_executor;
revoke create on schema public from outreach_sql_executor;
alter function public.outreach_execute(text, jsonb) security definer;
revoke all on function public.outreach_execute(text, jsonb) from public, anon, authenticated, outreach_sql_executor;
grant execute on function public.outreach_execute(text, jsonb) to service_role;
