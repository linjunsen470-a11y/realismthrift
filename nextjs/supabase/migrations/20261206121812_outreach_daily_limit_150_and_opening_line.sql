-- Add personalized opening paragraph column to rt_leads and raise daily cold marketing quota from 50 to 150.

alter table public.rt_leads
  add column if not exists opening_line text;

comment on column public.rt_leads.opening_line is
  'Personalized first paragraph for cold outreach emails. When NULL, draft generators fall back to the default opening sentence.';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'rt_leads_opening_line_length_check'
      and conrelid = 'public.rt_leads'::regclass
  ) then
    alter table public.rt_leads
      add constraint rt_leads_opening_line_length_check
      check (opening_line is null or (length(btrim(opening_line)) > 0 and length(opening_line) <= 1000));
  end if;
end $$;

create or replace function public.outreach_claim_send(p_message uuid, p_fingerprint text, p_version integer)
 returns jsonb
 language plpgsql
 set search_path to 'public', 'extensions', 'pg_temp'
as $function$
declare m outreach_messages; c outreach_contacts; today date := timezone('Asia/Shanghai',now())::date;
begin
  select * into m from outreach_messages where id=p_message;
  if not found then return jsonb_build_object('status','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended('outreach-quota:'||m.sender||':'||today,0));
  select * into c from outreach_contacts where id=m.contact_id for update;
  select * into m from outreach_messages where id=p_message for update;
  if m.status='sent' then return jsonb_build_object('status','sent','message_id',m.gmail_message_id,'thread_id',m.gmail_thread_id); end if;
  if m.status<>'draft' or m.draft_id is null or m.purpose='resubscribe_confirmation' then return jsonb_build_object('status','not_sendable'); end if;
  if c.safety_block is not null or c.preference_version<>p_version then return jsonb_build_object('status','blocked'); end if;
  if m.purpose='cold_marketing' then
    if c.marketing_status not in ('held','eligible') or c.conversation_paused then return jsonb_build_object('status','blocked'); end if;
    if (select count(*) from outreach_messages where sender=m.sender and send_day=today and purpose='cold_marketing' and status in ('sending','sent','send_unknown')) >= 150 then
      return jsonb_build_object('status','daily_limit');
    end if;
  elsif m.reply_to_message_id is null then return jsonb_build_object('status','blocked');
  end if;
  update outreach_messages set status='sending',send_day=today,fingerprint=p_fingerprint,updated_at=now() where id=m.id;
  insert into outreach_events(contact_id,message_id,kind,source,details) values(c.id,m.id,'send_approved','operator',jsonb_build_object('fingerprint',p_fingerprint));
  return jsonb_build_object('status','claimed');
end $function$;

create or replace function public.outreach_claim_send(p_message uuid, p_fingerprint text, p_version integer, p_gmail_ids jsonb, p_day date)
 returns jsonb
 language plpgsql
 set search_path to 'public', 'extensions', 'pg_temp'
as $function$
declare m outreach_messages; c outreach_contacts; today date := timezone('Asia/Shanghai',now())::date; used integer;
begin
  if p_day is distinct from today or jsonb_typeof(p_gmail_ids) is distinct from 'array' then return jsonb_build_object('status','quota_snapshot_stale'); end if;
  select * into m from outreach_messages where id=p_message;
  if not found then return jsonb_build_object('status','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended('outreach-quota:'||m.sender||':'||today,0));
  select * into c from outreach_contacts where id=m.contact_id for update;
  select * into m from outreach_messages where id=p_message for update;
  if m.status='sent' then return jsonb_build_object('status','sent','message_id',m.gmail_message_id,'thread_id',m.gmail_thread_id); end if;
  if m.status<>'draft' or m.draft_id is null or m.purpose='resubscribe_confirmation' then return jsonb_build_object('status','not_sendable'); end if;
  if c.safety_block is not null or c.preference_version<>p_version then return jsonb_build_object('status','blocked'); end if;
  if m.purpose='cold_marketing' then
    if c.marketing_status not in ('held','eligible') or c.conversation_paused then return jsonb_build_object('status','blocked'); end if;
    select count(distinct value) into used from jsonb_array_elements_text(p_gmail_ids);
    select used+count(*) into used from outreach_messages where sender=m.sender and send_day=today and purpose='cold_marketing' and status in ('sending','sent','send_unknown')
      and (gmail_message_id is null or not p_gmail_ids ? gmail_message_id);
    if used >= 150 then return jsonb_build_object('status','daily_limit'); end if;
  elsif m.reply_to_message_id is null then return jsonb_build_object('status','blocked');
  end if;
  update outreach_messages set status='sending',send_day=today,fingerprint=p_fingerprint,updated_at=now() where id=m.id;
  insert into outreach_events(contact_id,message_id,kind,source,details) values(c.id,m.id,'send_approved','operator',jsonb_build_object('fingerprint',p_fingerprint,'mailbox_snapshot_day',p_day));
  return jsonb_build_object('status','claimed');
end $function$;
