-- Shazli Aslam — AI LeadPilot
-- PostgreSQL schema (Supabase). Mirrors the SQLAlchemy-style model set used by the API.
-- Apply to a fresh project, then enable RLS on every table.

create extension if not exists "pgcrypto";

create table if not exists users (
  id uuid primary key,
  email text,
  name text,
  role text default 'member',
  created_at timestamptz default now(),
  last_login_at timestamptz
);

create table if not exists sources (
  id serial primary key,
  slug text not null,
  name text not null,
  kind text,
  requires_key boolean default false,
  key_label text,
  docs_url text,
  enabled boolean default true,
  config jsonb default '{}'::jsonb,
  notes text,
  last_run_at timestamptz,
  last_status text,
  last_message text,
  last_http_status integer,
  last_url text,
  total_leads integer default 0,
  created_at timestamptz default now()
);

create table if not exists discovery_profiles (
  id serial primary key,
  name text not null,
  industry text,
  category text,
  keywords jsonb default '[]'::jsonb,
  country text,
  state text,
  city text,
  radius_km integer default 10,
  size text,
  include_criteria jsonb default '[]'::jsonb,
  exclude_criteria jsonb default '[]'::jsonb,
  daily_limit integer default 20,
  sources jsonb default '[]'::jsonb,
  enabled boolean default true,
  last_run_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists leads (
  id uuid primary key default gen_random_uuid(),
  company_name text not null,
  normalized_name text,
  domain text,
  website text,
  industry text,
  category text,
  country text,
  state text,
  city text,
  address text,
  postal_code text,
  phone text,
  size text,
  employee_count integer,
  description text,
  services jsonb default '[]'::jsonb,
  keywords jsonb default '[]'::jsonb,
  source_slug text,
  source_name text,
  source_url text,
  external_id text,
  source_refs jsonb default '[]'::jsonb,
  profile_id integer,
  status text default 'new',
  stage text default 'discovered',
  score integer,
  tier text,
  email text,
  email_status text,
  contact_name text,
  contact_title text,
  dedupe_key text,
  notes text,
  latitude double precision,
  longitude double precision,
  discovered_at timestamptz default now(),
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  last_contacted_at timestamptz,
  converted_at timestamptz,
  owner_id uuid
);

create table if not exists contacts (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  name text,
  title text,
  role text,
  email text,
  email_status text default 'unverified',
  email_valid boolean,
  is_decision_maker boolean default false,
  phone text,
  linkedin_url text,
  source_url text,
  found_at timestamptz default now(),
  created_at timestamptz default now()
);

create table if not exists research (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  website_url text,
  status text,
  http_status integer,
  title text,
  meta_description text,
  about_text text,
  emails jsonb default '[]'::jsonb,
  phones jsonb default '[]'::jsonb,
  socials jsonb default '[]'::jsonb,
  services jsonb default '[]'::jsonb,
  decision_makers jsonb default '[]'::jsonb,
  tech_signals jsonb default '{}'::jsonb,
  pages jsonb default '[]'::jsonb,
  robots_allowed boolean,
  message text,
  fetched_at timestamptz default now(),
  created_at timestamptz default now()
);

create table if not exists scores (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  engine text,
  model text,
  score integer,
  tier text,
  reasons jsonb default '[]'::jsonb,
  opportunity text,
  recommended_service text,
  angle text,
  disqualifiers jsonb default '[]'::jsonb,
  criteria jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);

create table if not exists email_accounts (
  id uuid primary key default gen_random_uuid(),
  name text,
  type text default 'smtp',
  from_name text,
  from_email text,
  smtp_host text,
  smtp_port integer,
  smtp_secure boolean default false,
  username text,
  password_enc text,
  oauth_enc text,
  imap_host text,
  imap_port integer,
  imap_username text,
  imap_password_enc text,
  daily_limit integer default 25,
  sent_today integer default 0,
  sent_today_date text,
  window_start text default '09:00',
  window_end text default '17:00',
  timezone text default 'America/New_York',
  min_interval_seconds integer default 180,
  is_default boolean default false,
  active boolean default true,
  last_error text,
  last_synced_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  status text default 'draft',
  sender_account_id uuid,
  service_offer text,
  target_industry text,
  target_country text,
  daily_limit integer default 25,
  interval_seconds integer default 180,
  window_start text default '09:00',
  window_end text default '17:00',
  timezone text default 'America/New_York',
  followup_days jsonb default '[0,4,9,15]'::jsonb,
  approval_required boolean default true,
  autonomous boolean default false,
  autonomous_activated_at timestamptz,
  created_at timestamptz default now(),
  started_at timestamptz,
  updated_at timestamptz default now()
);

create table if not exists campaign_leads (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  lead_id uuid not null references leads(id) on delete cascade,
  status text default 'pending',
  current_step integer default 0,
  next_action_at timestamptz,
  last_sent_at timestamptz,
  replied boolean default false,
  replied_at timestamptz,
  bounced boolean default false,
  unsubscribed boolean default false,
  created_at timestamptz default now()
);

create table if not exists generated_emails (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  campaign_id uuid,
  contact_id uuid,
  variation integer default 1,
  kind text default 'initial',
  subject text,
  body text,
  engine text,
  model text,
  status text default 'draft',
  dedupe_key text,
  evidence jsonb default '{}'::jsonb,
  approved_by uuid,
  approved_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists send_queue (
  id uuid primary key default gen_random_uuid(),
  email_id uuid not null references generated_emails(id) on delete cascade,
  campaign_id uuid,
  lead_id uuid,
  contact_id uuid,
  account_id uuid,
  to_email text,
  subject text,
  body text,
  scheduled_at timestamptz default now(),
  status text default 'queued',
  attempts integer default 0,
  last_error text,
  sent_at timestamptz,
  message_id text,
  created_at timestamptz default now()
);

create table if not exists send_logs (
  id uuid primary key default gen_random_uuid(),
  queue_id uuid,
  email_id uuid,
  account_id uuid,
  campaign_id uuid,
  lead_id uuid,
  to_email text,
  subject text,
  status text,
  provider text,
  message_id text,
  response text,
  error text,
  created_at timestamptz default now()
);

create table if not exists replies (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid,
  campaign_id uuid,
  email_id uuid,
  account_id uuid,
  from_email text,
  from_name text,
  to_email text,
  subject text,
  body text,
  message_id text,
  in_reply_to text,
  received_at timestamptz default now(),
  classification text default 'other',
  confidence numeric,
  handled boolean default false,
  handled_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists followup_sequences (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid,
  name text,
  steps jsonb default '[]'::jsonb,
  active boolean default true,
  created_at timestamptz default now()
);

create table if not exists followup_logs (
  id uuid primary key default gen_random_uuid(),
  sequence_id uuid references followup_sequences(id) on delete set null,
  campaign_id uuid,
  campaign_lead_id uuid,
  lead_id uuid,
  email_id uuid,
  step_index integer,
  day_offset integer,
  scheduled_at timestamptz,
  status text default 'scheduled',
  cancel_reason text,
  sent_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists suppression (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  domain text,
  reason text,
  source text,
  created_at timestamptz default now()
);

create table if not exists automation_settings (
  id serial primary key,
  user_id uuid,
  enabled boolean default false,
  paused boolean default false,
  daily_time text default '09:00',
  timezone text default 'America/New_York',
  max_leads_per_day integer default 50,
  qualification_threshold integer default 60,
  hot_threshold integer default 80,
  cold_threshold integer default 35,
  generate_emails boolean default true,
  approval_mode text default 'approval',
  autonomous_activated_at timestamptz,
  send_interval_seconds integer default 180,
  daily_send_limit integer default 25,
  followup_enabled boolean default true,
  followup_days jsonb default '[0,4,9,15]'::jsonb,
  reply_sync_enabled boolean default true,
  sender_name text default 'Shazli Aslam',
  sender_title text,
  sender_company text,
  sender_email text,
  services text,
  value_proposition text,
  signature text,
  physical_address text,
  qualification_criteria jsonb default '{}'::jsonb,
  last_tick_at timestamptz,
  last_daily_run_date text,
  updated_at timestamptz default now(),
  created_at timestamptz default now()
);

create table if not exists automation_runs (
  id uuid primary key default gen_random_uuid(),
  run_type text,
  trigger text,
  status text default 'running',
  started_at timestamptz default now(),
  finished_at timestamptz,
  summary text,
  steps jsonb default '[]'::jsonb,
  leads_found integer default 0,
  leads_deduped integer default 0,
  leads_processed integer default 0,
  emails_generated integer default 0,
  emails_sent integer default 0,
  errors jsonb default '[]'::jsonb,
  created_at timestamptz default now()
);

create table if not exists activity_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  lead_id uuid,
  entity_type text,
  entity_id text,
  action text,
  detail text,
  meta jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);

create table if not exists integrations (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  provider text,
  name text,
  model text,
  base_url text,
  api_key_enc text,
  client_id text,
  client_secret_enc text,
  tokens_enc text,
  config jsonb default '{}'::jsonb,
  active boolean default true,
  last_error text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Uniqueness is enforced in the application (deduplication + duplicate prevention).
-- Add these indexes if you want database-level guarantees:
-- create unique index if not exists leads_dedupe_key_idx on leads (dedupe_key);
-- create unique index if not exists suppression_email_idx on suppression (email);
-- create unique index if not exists generated_emails_dedupe_idx on generated_emails (dedupe_key);

-- Lock the public REST API down. All app traffic uses the service role through
-- authenticated API routes, which bypasses RLS.
do $$
declare t text;
begin
  foreach t in array array['users','sources','discovery_profiles','leads','contacts','research','scores',
    'email_accounts','campaigns','campaign_leads','generated_emails','send_queue','send_logs','replies',
    'followup_sequences','followup_logs','suppression','automation_settings','automation_runs',
    'activity_logs','integrations']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists service_role_only on %I', t);
    execute format('create policy service_role_only on %I for all using (false)', t);
  end loop;
end $$;