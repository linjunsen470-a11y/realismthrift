-- One row records an outbound click, never a confirmed lead.
begin;
create table public.whatsapp_clicks (
  reference text primary key check (reference ~ '^(GAD|META|WEB)-[2-9A-HJ-NP-Z]{12}$'),
  clicked_at timestamptz not null default now(),
  source text not null,
  placement text not null check (placement in ('floating','inquiry_error','inquiry_form','footer','header','page_content')),
  landing_path text,
  page_path text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_id text,
  utm_term text,
  utm_content text,
  gad_campaignid text,
  gclid text,
  gbraid text,
  wbraid text,
  fbclid text
);
alter table public.whatsapp_clicks enable row level security;
revoke all on public.whatsapp_clicks from public, anon, authenticated, service_role;
grant insert, select on public.whatsapp_clicks to service_role;
create index whatsapp_clicks_clicked_at_idx on public.whatsapp_clicks (clicked_at desc);
commit;
