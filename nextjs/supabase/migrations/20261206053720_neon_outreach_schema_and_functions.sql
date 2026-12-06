-- Preserve Neon table names and public-schema API compatibility.
create table public.outreach_contacts (
  id uuid not null default gen_random_uuid(),
  email text not null,
  company text,
  country text,
  source text not null,
  eligibility_note text,
  marketing_status text not null default 'held',
  safety_block text,
  conversation_paused boolean not null default false,
  preference_version integer not null default 0,
  unsubscribe_token text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outreach_contacts_pkey primary key (id),
  constraint outreach_contact_email_normalized check (email = lower(trim(email))),
  constraint outreach_contact_status check (marketing_status in ('held','eligible','unsubscribed')),
  constraint outreach_contact_token_shape check (unsubscribe_token ~ '^[A-Za-z0-9_-]{43}$')
);

create unique index outreach_contacts_email_key on public.outreach_contacts(email);
create unique index outreach_contacts_unsubscribe_key on public.outreach_contacts(unsubscribe_token);

create table public.outreach_messages (
  id uuid not null default gen_random_uuid(),
  contact_id uuid not null,
  purpose text not null,
  sender text not null,
  draft_id text,
  gmail_message_id text,
  gmail_thread_id text,
  reply_to_message_id text,
  fingerprint text,
  status text not null default 'draft',
  send_day date,
  provider_message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outreach_messages_pkey primary key (id),
  constraint outreach_messages_contact_id_outreach_contacts_id_fk
    foreign key (contact_id) references public.outreach_contacts(id),
  constraint outreach_message_purpose
    check (purpose in ('cold_marketing','requested_reply','resubscribe_confirmation')),
  constraint outreach_message_status
    check (status in ('draft','sending','sent','send_unknown','failed','cancelled'))
);

create unique index outreach_draft_key on public.outreach_messages(sender,draft_id);
create unique index outreach_sent_key on public.outreach_messages(sender,gmail_message_id);
create index outreach_message_contact_index on public.outreach_messages(contact_id);
create index outreach_message_quota_index on public.outreach_messages(sender,send_day,status);

create table public.outreach_events (
  id uuid not null default gen_random_uuid(),
  contact_id uuid,
  message_id uuid,
  kind text not null,
  source text not null,
  provider_key text,
  rate_key text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint outreach_events_pkey primary key (id),
  constraint outreach_events_contact_id_outreach_contacts_id_fk
    foreign key (contact_id) references public.outreach_contacts(id),
  constraint outreach_events_message_id_outreach_messages_id_fk
    foreign key (message_id) references public.outreach_messages(id)
);

create unique index outreach_event_provider_key on public.outreach_events(provider_key);
create index outreach_event_contact_index on public.outreach_events(contact_id,created_at);
create index outreach_event_rate_index on public.outreach_events(kind,rate_key,created_at);

create table public.outreach_preference_tokens (
  id uuid not null default gen_random_uuid(),
  contact_id uuid not null,
  token_hash text not null,
  preference_version integer not null,
  confirmed_version integer,
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint outreach_preference_tokens_pkey primary key (id),
  constraint outreach_preference_tokens_contact_id_outreach_contacts_id_fk
    foreign key (contact_id) references public.outreach_contacts(id)
);

create unique index outreach_preference_token_key on public.outreach_preference_tokens(token_hash);
create index outreach_preference_contact_index on public.outreach_preference_tokens(contact_id);

alter table public.outreach_contacts enable row level security;
alter table public.outreach_messages enable row level security;
alter table public.outreach_events enable row level security;
alter table public.outreach_preference_tokens enable row level security;

revoke all on table public.outreach_contacts, public.outreach_messages,
  public.outreach_events, public.outreach_preference_tokens from public, anon, authenticated;
grant all on table public.outreach_contacts, public.outreach_messages,
  public.outreach_events, public.outreach_preference_tokens to service_role;


CREATE OR REPLACE FUNCTION public.outreach_apply_unsubscribe(p_contact uuid, p_source text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE c outreach_contacts; pending boolean;
BEGIN
  SELECT * INTO c FROM outreach_contacts WHERE id=p_contact FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT EXISTS(SELECT 1 FROM outreach_preference_tokens WHERE contact_id=c.id AND used_at IS NULL AND revoked_at IS NULL) INTO pending;
  IF c.marketing_status <> 'unsubscribed' OR pending THEN
    UPDATE outreach_contacts SET marketing_status='unsubscribed', preference_version=preference_version+1, updated_at=now() WHERE id=c.id;
    UPDATE outreach_preference_tokens SET revoked_at=now() WHERE contact_id=c.id AND used_at IS NULL AND revoked_at IS NULL;
    UPDATE outreach_messages SET status='cancelled', updated_at=now() WHERE contact_id=c.id AND purpose='cold_marketing' AND status='draft';
    INSERT INTO outreach_events(contact_id,kind,source) VALUES(c.id,'unsubscribe',p_source);
  END IF;
END $function$
;
ALTER FUNCTION public.outreach_apply_unsubscribe(uuid,text) SET search_path = public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.outreach_apply_unsubscribe(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_apply_unsubscribe(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.outreach_attach_draft(p_message uuid, p_draft text)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF p_draft !~ '^[A-Za-z0-9_-]{1,200}$' THEN RAISE EXCEPTION 'invalid_draft'; END IF;
  UPDATE outreach_messages SET draft_id=p_draft,updated_at=now() WHERE id=p_message AND status='draft' AND draft_id IS NULL AND purpose IN ('cold_marketing','requested_reply');
  RETURN FOUND;
END $function$
;
ALTER FUNCTION public.outreach_attach_draft(uuid,text) SET search_path = public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.outreach_attach_draft(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_attach_draft(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.outreach_claim_send(p_message uuid, p_fingerprint text, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE m outreach_messages; c outreach_contacts; today date := timezone('Asia/Shanghai',now())::date;
BEGIN
  SELECT * INTO m FROM outreach_messages WHERE id=p_message;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','invalid'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('outreach-quota:'||m.sender||':'||today,0));
  SELECT * INTO c FROM outreach_contacts WHERE id=m.contact_id FOR UPDATE;
  SELECT * INTO m FROM outreach_messages WHERE id=p_message FOR UPDATE;
  IF m.status='sent' THEN RETURN jsonb_build_object('status','sent','message_id',m.gmail_message_id,'thread_id',m.gmail_thread_id); END IF;
  IF m.status<>'draft' OR m.draft_id IS NULL OR m.purpose='resubscribe_confirmation' THEN RETURN jsonb_build_object('status','not_sendable'); END IF;
  IF c.safety_block IS NOT NULL OR c.preference_version<>p_version THEN RETURN jsonb_build_object('status','blocked'); END IF;
  IF m.purpose='cold_marketing' THEN
    IF c.marketing_status NOT IN ('held','eligible') OR c.conversation_paused THEN RETURN jsonb_build_object('status','blocked'); END IF;
    IF (SELECT count(*) FROM outreach_messages WHERE sender=m.sender AND send_day=today AND purpose='cold_marketing' AND status IN ('sending','sent','send_unknown')) >= 50 THEN
      RETURN jsonb_build_object('status','daily_limit');
    END IF;
  ELSIF m.reply_to_message_id IS NULL THEN RETURN jsonb_build_object('status','blocked');
  END IF;
  UPDATE outreach_messages SET status='sending',send_day=today,fingerprint=p_fingerprint,updated_at=now() WHERE id=m.id;
  INSERT INTO outreach_events(contact_id,message_id,kind,source,details) VALUES(c.id,m.id,'send_approved','operator',jsonb_build_object('fingerprint',p_fingerprint));
  RETURN jsonb_build_object('status','claimed');
END $function$
;
ALTER FUNCTION public.outreach_claim_send(uuid,text,integer) SET search_path = public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.outreach_claim_send(uuid,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_claim_send(uuid,text,integer) TO service_role;

CREATE OR REPLACE FUNCTION public.outreach_claim_send(p_message uuid, p_fingerprint text, p_version integer, p_gmail_ids jsonb, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE m outreach_messages; c outreach_contacts; today date := timezone('Asia/Shanghai',now())::date; used integer;
BEGIN
  IF p_day IS DISTINCT FROM today OR jsonb_typeof(p_gmail_ids) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('status','quota_snapshot_stale'); END IF;
  SELECT * INTO m FROM outreach_messages WHERE id=p_message;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','invalid'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('outreach-quota:'||m.sender||':'||today,0));
  SELECT * INTO c FROM outreach_contacts WHERE id=m.contact_id FOR UPDATE;
  SELECT * INTO m FROM outreach_messages WHERE id=p_message FOR UPDATE;
  IF m.status='sent' THEN RETURN jsonb_build_object('status','sent','message_id',m.gmail_message_id,'thread_id',m.gmail_thread_id); END IF;
  IF m.status<>'draft' OR m.draft_id IS NULL OR m.purpose='resubscribe_confirmation' THEN RETURN jsonb_build_object('status','not_sendable'); END IF;
  IF c.safety_block IS NOT NULL OR c.preference_version<>p_version THEN RETURN jsonb_build_object('status','blocked'); END IF;
  IF m.purpose='cold_marketing' THEN
    IF c.marketing_status NOT IN ('held','eligible') OR c.conversation_paused THEN RETURN jsonb_build_object('status','blocked'); END IF;
    SELECT count(DISTINCT value) INTO used FROM jsonb_array_elements_text(p_gmail_ids);
    SELECT used+count(*) INTO used FROM outreach_messages WHERE sender=m.sender AND send_day=today AND purpose='cold_marketing' AND status IN ('sending','sent','send_unknown')
      AND (gmail_message_id IS NULL OR NOT p_gmail_ids ? gmail_message_id);
    IF used >= 50 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;
  ELSIF m.reply_to_message_id IS NULL THEN RETURN jsonb_build_object('status','blocked');
  END IF;
  UPDATE outreach_messages SET status='sending',send_day=today,fingerprint=p_fingerprint,updated_at=now() WHERE id=m.id;
  INSERT INTO outreach_events(contact_id,message_id,kind,source,details) VALUES(c.id,m.id,'send_approved','operator',jsonb_build_object('fingerprint',p_fingerprint,'mailbox_snapshot_day',p_day));
  RETURN jsonb_build_object('status','claimed');
END $function$
;
ALTER FUNCTION public.outreach_claim_send(uuid,text,integer,jsonb,date) SET search_path = public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.outreach_claim_send(uuid,text,integer,jsonb,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_claim_send(uuid,text,integer,jsonb,date) TO service_role;

CREATE OR REPLACE FUNCTION public.outreach_confirm_resubscribe(p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE t outreach_preference_tokens; c outreach_contacts; state jsonb;
BEGIN
  SELECT * INTO t FROM outreach_preference_tokens WHERE token_hash=p_hash;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','invalid'); END IF;
  -- All preference operations lock the contact before modifying its tokens.
  SELECT * INTO c FROM outreach_contacts WHERE id=t.contact_id FOR UPDATE;
  SELECT * INTO t FROM outreach_preference_tokens WHERE id=t.id FOR UPDATE;
  state := outreach_preview_confirmation(p_hash);
  IF state->>'status'<>'ready' THEN RETURN state-'email'; END IF;
  UPDATE outreach_contacts SET marketing_status='eligible',preference_version=preference_version+1,updated_at=now() WHERE id=c.id;
  UPDATE outreach_preference_tokens SET used_at=now(),confirmed_version=c.preference_version+1 WHERE id=t.id;
  UPDATE outreach_preference_tokens SET revoked_at=now() WHERE contact_id=c.id AND id<>t.id AND used_at IS NULL AND revoked_at IS NULL;
  INSERT INTO outreach_events(contact_id,kind,source,details) VALUES(c.id,'confirm_resubscribe','website',jsonb_build_object('token_id',t.id,'consent_text','I''d like to receive wholesale product updates from RealismThrift. I can unsubscribe at any time.'));
  RETURN jsonb_build_object('status','confirmed');
END $function$
;
ALTER FUNCTION public.outreach_confirm_resubscribe(text) SET search_path = public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.outreach_confirm_resubscribe(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_confirm_resubscribe(text) TO service_role;

CREATE OR REPLACE FUNCTION public.outreach_import_contact(p_email text, p_source text, p_company text DEFAULT NULL::text, p_country text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
AS $function$
DECLARE contact uuid;
BEGIN
  IF length(trim(p_email))>254 OR trim(p_email) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' OR nullif(trim(p_source),'') IS NULL THEN RAISE EXCEPTION 'invalid_contact'; END IF;
  INSERT INTO outreach_contacts(email,source,company,country,unsubscribe_token)
    VALUES(lower(trim(p_email)),p_source,p_company,p_country,rtrim(translate(encode(gen_random_bytes(32),'base64'),'+/','-_'),'='))
    ON CONFLICT(email) DO UPDATE SET company=coalesce(EXCLUDED.company,outreach_contacts.company),country=coalesce(EXCLUDED.country,outreach_contacts.country),updated_at=now()
    RETURNING id INTO contact;
  INSERT INTO outreach_events(contact_id,kind,source,details) VALUES(contact,'contact_imported','operator',jsonb_build_object('source',p_source));
  RETURN contact;
END $function$
;
ALTER FUNCTION public.outreach_import_contact(text,text,text,text) SET search_path = public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.outreach_import_contact(text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_import_contact(text,text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.outreach_import_existing_draft(p_contact uuid, p_draft text, p_fingerprint text, p_thread text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE c outreach_contacts; m outreach_messages;
BEGIN
  IF p_draft !~ '^[A-Za-z0-9_-]{1,200}$' OR p_fingerprint !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'invalid_draft'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('outreach-draft:'||p_draft,0));
  SELECT * INTO c FROM outreach_contacts WHERE id=p_contact FOR UPDATE;
  IF NOT FOUND OR c.safety_block IS NOT NULL OR c.marketing_status NOT IN ('held','eligible') OR c.conversation_paused THEN RAISE EXCEPTION 'marketing_not_eligible'; END IF;
  SELECT * INTO m FROM outreach_messages WHERE sender='jason@realismthriftglobal.com' AND draft_id=p_draft;
  IF FOUND THEN
    IF m.contact_id<>c.id OR m.purpose<>'cold_marketing' THEN RAISE EXCEPTION 'draft_already_registered'; END IF;
    RETURN jsonb_build_object('outreach_id',m.id,'status',m.status);
  END IF;
  INSERT INTO outreach_messages(contact_id,purpose,sender,draft_id,gmail_thread_id,fingerprint)
    VALUES(c.id,'cold_marketing','jason@realismthriftglobal.com',p_draft,p_thread,p_fingerprint) RETURNING * INTO m;
  INSERT INTO outreach_events(contact_id,message_id,kind,source,details) VALUES(c.id,m.id,'existing_draft_imported','operator',jsonb_build_object('draft_id',p_draft,'fingerprint',p_fingerprint));
  RETURN jsonb_build_object('outreach_id',m.id,'status',m.status);
END $function$
;
ALTER FUNCTION public.outreach_import_existing_draft(uuid,text,text,text) SET search_path = public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.outreach_import_existing_draft(uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_import_existing_draft(uuid,text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.outreach_prepare_message(p_contact uuid, p_purpose text DEFAULT 'cold_marketing'::text, p_reply_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE c outreach_contacts; message uuid;
BEGIN
  SELECT * INTO c FROM outreach_contacts WHERE id=p_contact FOR UPDATE;
  IF NOT FOUND OR c.safety_block IS NOT NULL THEN RAISE EXCEPTION 'contact_blocked'; END IF;
  IF p_purpose='cold_marketing' THEN
    IF c.marketing_status NOT IN ('held','eligible') OR c.conversation_paused THEN RAISE EXCEPTION 'marketing_not_eligible'; END IF;
  ELSIF p_purpose='requested_reply' THEN
    IF p_reply_id IS NULL OR NOT EXISTS(SELECT 1 FROM outreach_events WHERE contact_id=c.id AND kind='reply' AND provider_key='jason@realismthriftglobal.com:'||p_reply_id) THEN RAISE EXCEPTION 'reply_request_missing'; END IF;
  ELSE RAISE EXCEPTION 'invalid_purpose'; END IF;
  INSERT INTO outreach_messages(contact_id,purpose,sender,reply_to_message_id) VALUES(c.id,p_purpose,'jason@realismthriftglobal.com',p_reply_id) RETURNING id INTO message;
  RETURN jsonb_build_object('outreach_id',message,'email',c.email,'unsubscribe_token',c.unsubscribe_token);
END $function$
;
ALTER FUNCTION public.outreach_prepare_message(uuid,text,text) SET search_path = public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.outreach_prepare_message(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_prepare_message(uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.outreach_preview_confirmation(p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE t outreach_preference_tokens; c outreach_contacts;
BEGIN
  SELECT * INTO t FROM outreach_preference_tokens WHERE token_hash=p_hash;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','invalid'); END IF;
  SELECT * INTO c FROM outreach_contacts WHERE id=t.contact_id;
  IF c.safety_block IS NOT NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
  IF t.used_at IS NOT NULL AND t.confirmed_version=c.preference_version AND c.marketing_status='eligible' THEN
    RETURN jsonb_build_object('status','already_confirmed');
  END IF;
  IF t.revoked_at IS NOT NULL OR t.used_at IS NOT NULL OR t.preference_version<>c.preference_version THEN
    RETURN jsonb_build_object('status','changed');
  END IF;
  IF t.expires_at<=now() THEN RETURN jsonb_build_object('status','expired'); END IF;
  RETURN jsonb_build_object('status','ready','email',c.email);
END $function$
;
ALTER FUNCTION public.outreach_preview_confirmation(text) SET search_path = public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.outreach_preview_confirmation(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_preview_confirmation(text) TO service_role;

CREATE OR REPLACE FUNCTION public.outreach_record_inbound(p_contact uuid, p_provider_key text, p_kind text, p_details jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE c outreach_contacts;
BEGIN
  IF p_kind NOT IN ('reply','auto_reply','unsubscribe','hard_bounce','complaint') THEN RAISE EXCEPTION 'invalid_inbound_kind'; END IF;
  SELECT * INTO c FROM outreach_contacts WHERE id=p_contact FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown_contact'; END IF;
  INSERT INTO outreach_events(contact_id,kind,source,provider_key,details) VALUES(c.id,p_kind,'gmail',p_provider_key,p_details) ON CONFLICT(provider_key) DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_kind='unsubscribe' THEN PERFORM outreach_apply_unsubscribe(c.id,'gmail');
  ELSIF p_kind IN ('hard_bounce','complaint') THEN
    UPDATE outreach_contacts SET safety_block=p_kind,preference_version=preference_version+1,updated_at=now() WHERE id=c.id;
    UPDATE outreach_preference_tokens SET revoked_at=now() WHERE contact_id=c.id AND used_at IS NULL AND revoked_at IS NULL;
    UPDATE outreach_messages SET status='cancelled',updated_at=now() WHERE contact_id=c.id AND purpose='cold_marketing' AND status='draft';
  ELSIF p_kind='reply' THEN
    UPDATE outreach_contacts SET conversation_paused=true,updated_at=now() WHERE id=c.id;
  END IF;
END $function$
;
ALTER FUNCTION public.outreach_record_inbound(uuid,text,text,jsonb) SET search_path = public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.outreach_record_inbound(uuid,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_record_inbound(uuid,text,text,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.outreach_request_resubscribe(p_email text, p_email_key text, p_ip_key text, p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE c outreach_contacts; message uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('outreach-ip:'||p_ip_key,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('outreach-email:'||p_email_key,0));
  IF (SELECT count(*) FROM outreach_events WHERE kind='request_ip' AND rate_key=p_ip_key AND created_at>now()-interval '10 minutes') >= 5 THEN
    RETURN jsonb_build_object('status','rate_limited');
  END IF;
  INSERT INTO outreach_events(kind,source,rate_key) VALUES('request_ip','website',p_ip_key);
  IF EXISTS(SELECT 1 FROM outreach_events WHERE kind='request_email' AND rate_key=p_email_key AND created_at>now()-interval '1 hour') THEN
    RETURN jsonb_build_object('status','accepted');
  END IF;
  INSERT INTO outreach_events(kind,source,rate_key) VALUES('request_email','website',p_email_key);
  SELECT * INTO c FROM outreach_contacts WHERE email=p_email FOR UPDATE;
  IF NOT FOUND OR c.safety_block IS NOT NULL THEN RETURN jsonb_build_object('status','accepted'); END IF;
  UPDATE outreach_preference_tokens SET revoked_at=now() WHERE contact_id=c.id AND used_at IS NULL AND revoked_at IS NULL;
  INSERT INTO outreach_preference_tokens(contact_id,token_hash,preference_version,expires_at)
    VALUES(c.id,p_hash,c.preference_version,now()+interval '24 hours');
  INSERT INTO outreach_messages(contact_id,purpose,sender,status)
    VALUES(c.id,'resubscribe_confirmation','sales@realismthrift.com','sending') RETURNING id INTO message;
  INSERT INTO outreach_events(contact_id,message_id,kind,source,details)
    VALUES(c.id,message,'request_resubscribe','website',jsonb_build_object('consent_text', 'I''d like to receive wholesale product updates from RealismThrift. I can unsubscribe at any time.'));
  RETURN jsonb_build_object('status','accepted','email',c.email,'message_id',message);
END $function$
;
ALTER FUNCTION public.outreach_request_resubscribe(text,text,text,text) SET search_path = public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.outreach_request_resubscribe(text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_request_resubscribe(text,text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.outreach_review_contact(p_contact uuid, p_note text)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF nullif(trim(p_note),'') IS NULL THEN RAISE EXCEPTION 'eligibility_note_required'; END IF;
  PERFORM 1 FROM outreach_contacts WHERE id=p_contact FOR UPDATE;
  UPDATE outreach_contacts SET marketing_status='eligible',eligibility_note=p_note,updated_at=now()
    WHERE id=p_contact AND marketing_status<>'unsubscribed' AND safety_block IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO outreach_events(contact_id,kind,source,details) VALUES(p_contact,'eligibility_reviewed','operator',jsonb_build_object('note',p_note));
  RETURN true;
END $function$
;
ALTER FUNCTION public.outreach_review_contact(uuid,text) SET search_path = public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.outreach_review_contact(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_review_contact(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.outreach_unsubscribe(p_token text, p_source text)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
DECLARE contact uuid;
BEGIN
  SELECT id INTO contact FROM outreach_contacts WHERE unsubscribe_token=p_token;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM outreach_apply_unsubscribe(contact,p_source);
  RETURN true;
END $function$
;
ALTER FUNCTION public.outreach_unsubscribe(text,text) SET search_path = public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.outreach_unsubscribe(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outreach_unsubscribe(text,text) TO service_role;
