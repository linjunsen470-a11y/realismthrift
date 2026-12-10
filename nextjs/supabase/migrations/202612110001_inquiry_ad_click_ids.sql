-- Store validated ad click identifiers on inquiry rows for future offline conversion uploads
-- (Google Ads Enhanced Conversions for Leads / Offline Click Conversions and Meta CAPI CRM events).
-- Safe to apply before or after deploying application code: all columns are nullable,
-- existing RPC signatures remain unchanged, and existing RLS/grants/retention_until apply automatically.

alter table public.inquiries
  add column if not exists gclid text check (gclid is null or gclid ~ '^[A-Za-z0-9_-]{1,1024}$'),
  add column if not exists gbraid text check (gbraid is null or gbraid ~ '^[A-Za-z0-9_-]{1,1024}$'),
  add column if not exists wbraid text check (wbraid is null or wbraid ~ '^[A-Za-z0-9_-]{1,1024}$'),
  add column if not exists fbclid text check (fbclid is null or fbclid ~ '^[A-Za-z0-9_-]{1,1000}$'),
  add column if not exists fbc text check (
    fbc is null or (char_length(fbc) <= 1200 and fbc ~ '^fb\.[0-9]+\.[0-9]{13}\.[A-Za-z0-9_.-]+$')
  );
