-- Store validated ad click identifiers on inquiry rows for future offline conversion uploads
-- (Google Ads Enhanced Conversions for Leads / Offline Click Conversions and Meta CAPI CRM events).
-- Apply this migration before deploying click-ID persistence code so newly submitted inquiries retain
-- attribution immediately; all columns are nullable and existing RPC signatures remain unchanged,
-- and existing RLS, service_role grants, and 24-month retention_until cleanup apply automatically.

alter table public.inquiries
  add column if not exists gclid text check (
    gclid is null or (char_length(gclid) between 1 and 1024 and gclid ~ '^[A-Za-z0-9_-]+$')
  ),
  add column if not exists gbraid text check (
    gbraid is null or (char_length(gbraid) between 1 and 1024 and gbraid ~ '^[A-Za-z0-9_-]+$')
  ),
  add column if not exists wbraid text check (
    wbraid is null or (char_length(wbraid) between 1 and 1024 and wbraid ~ '^[A-Za-z0-9_-]+$')
  ),
  add column if not exists fbclid text check (
    fbclid is null or (char_length(fbclid) between 1 and 1000 and fbclid ~ '^[A-Za-z0-9_-]+$')
  ),
  add column if not exists fbc text check (
    fbc is null or (char_length(fbc) <= 1200 and fbc ~ '^fb\.[0-9]+\.[0-9]{13}\.[A-Za-z0-9_.-]+$')
  );
