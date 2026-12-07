-- ============================================================
-- Meridian Social AI — Supabase schema for cloud sync
-- Paste this into the Supabase SQL editor (Project -> SQL Editor).
-- Tables match the local SQLite entities that the sync engine queues:
--   facebook_pages, leads, published_posts
-- Sensitive columns (encrypted_* tokens, password_hash, secret_token)
-- are intentionally omitted: the sync engine strips them before upload.
-- ============================================================

-- facebook_pages (synced subset)
create table if not exists public.facebook_pages (
  id text primary key,
  workspace_id text not null,
  connection_id text,
  meta_page_id text not null,
  page_name text not null,
  category text not null default 'General',
  description text default '',
  picture_url text,
  followers_count integer not null default 0,
  connection_status text not null default 'CONNECTED'
    check (connection_status in ('CONNECTED','EXPIRING_SOON','TOKEN_EXPIRED','PERMISSION_WARNING','DISCONNECTED','PAUSED')),
  health_score integer not null default 100,
  auto_publish_enabled integer not null default 0,
  auto_reply_enabled integer not null default 1,
  research_enabled integer not null default 1,
  lead_capture_enabled integer not null default 1,
  emergency_paused integer not null default 0,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  owner_user_id text,
  granted_tasks_json text not null default '[]',
  is_enabled integer not null default 1,
  last_error text not null default '',
  autopilot_enabled integer not null default 0,
  autopilot_capabilities_json text not null default '{"analysis":true,"trendResearch":true,"contentGeneration":true,"imageGeneration":true,"qualityCheck":true,"scheduling":true,"publishing":true,"commentManagement":true,"leadDetection":true,"performanceAnalysis":true}',
  unique (workspace_id, meta_page_id)
);

-- leads
create table if not exists public.leads (
  id text primary key,
  workspace_id text not null,
  page_id text not null,
  conversation_id text,
  lead_name text not null,
  external_lead_ref text,
  source_channel text not null
    check (source_channel in ('COMMENT','MESSAGE','LEAD_AD','MANUAL')),
  customer_interest text not null,
  lead_category text not null
    check (lead_category in ('Interested','High intent','Price inquiry','Product inquiry','Service inquiry','Availability inquiry','Follow-up required','Converted','Not interested')),
  priority text not null default 'medium'
    check (priority in ('urgent','high','medium','low')),
  status text not null default 'NEW'
    check (status in ('NEW','CONTACTED','QUALIFIED','CONVERTED','ARCHIVED')),
  follow_up_notes text default '',
  last_interaction_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  lead_score integer not null default 50,
  attribution_type text not null default 'NONE',
  attributed_content_id text,
  attributed_campaign_id text,
  contact_attempts integer not null default 0,
  next_follow_up_at timestamptz,
  suggested_follow_up_message text default ''
);

-- published_posts
create table if not exists public.published_posts (
  id text primary key,
  workspace_id text not null,
  page_id text not null,
  content_id text not null,
  meta_post_id text,
  permalink_url text,
  publish_mode text not null
    check (publish_mode = 'LIVE_META'),
  status text not null
    check (status in ('PUBLISHED','FAILED','RETRY_PENDING')),
  idempotency_key text not null unique,
  attempts integer not null default 1,
  error_message text,
  published_at timestamptz,
  created_at timestamptz not null default now()
);

-- generated_content
create table if not exists public.generated_content (
  id text primary key,
  workspace_id text not null,
  page_id text not null,
  topic_id text,
  headline text not null,
  body_text text not null,
  word_count integer not null default 0,
  short_caption text not null default '',
  hashtags_json text not null default '[]',
  call_to_action text not null default '',
  thumbnail_concept text not null default '',
  image_prompt text not null default '',
  source_references_json text not null default '[]',
  content_category text not null default 'General',
  recommended_publish_time timestamptz,
  language text not null default 'English',
  tone text not null default 'Informative',
  confidence_score real not null default 85,
  sensitivity_flags_json text not null default '[]',
  requires_approval integer not null default 1,
  approval_reason text default '',
  lifecycle_status text not null default 'DRAFT'
    check (lifecycle_status in ('DRAFT','REVIEW','APPROVED','AUTO_APPROVED','SCHEDULED','PUBLISHING','PUBLISHED','FAILED','REJECTED','CANCELLED','RETRY_PENDING')),
  scheduled_for timestamptz,
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  risk_classification text not null default 'MEDIUM'
    check (risk_classification in ('LOW','MEDIUM','HIGH'))
);

-- conversations
create table if not exists public.conversations (
  id text primary key,
  workspace_id text not null,
  page_id text not null,
  meta_thread_id text not null,
  participant_name text not null default 'Facebook User',
  participant_meta_id text,
  context_summary text not null default '',
  topic_tag text default '',
  status text not null default 'OPEN'
    check (status in ('OPEN','ESCALATED','RESOLVED','PAUSED')),
  escalation_reason text,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (page_id, meta_thread_id)
);

-- comments
create table if not exists public.comments (
  id text primary key,
  workspace_id text not null,
  page_id text not null,
  conversation_id text not null,
  published_post_id text,
  meta_comment_id text not null,
  parent_meta_comment_id text,
  author_name text not null default 'Facebook User',
  author_meta_id text,
  message text not null,
  intent text default '',
  sentiment text default 'neutral',
  language text default 'English',
  topic text default '',
  needs_reply integer not null default 1,
  is_buying_intent integer not null default 0,
  requires_human_escalation integer not null default 0,
  escalation_category text,
  is_spam integer not null default 0,
  reply_status text not null default 'PENDING'
    check (reply_status in ('PENDING','REPLIED','ESCALATED','IGNORED','SKIPPED_DUPLICATE')),
  received_at timestamptz not null default now(),
  unique (page_id, meta_comment_id)
);

-- Keep updated_at fresh (optional but recommended)
create or replace function public.touch_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists facebook_pages_touch on public.facebook_pages;
create trigger facebook_pages_touch
  before update on public.facebook_pages
  for each row execute function public.touch_updated_at();

drop trigger if exists leads_touch on public.leads;
create trigger leads_touch
  before update on public.leads
  for each row execute function public.touch_updated_at();

drop trigger if exists generated_content_touch on public.generated_content;
create trigger generated_content_touch
  before update on public.generated_content
  for each row execute function public.touch_updated_at();

-- Row Level Security: enable so anon clients can't read; service_role (used by sync) bypasses RLS.
alter table public.facebook_pages enable row level security;
alter table public.leads enable row level security;
alter table public.published_posts enable row level security;
alter table public.generated_content enable row level security;
alter table public.conversations enable row level security;
alter table public.comments enable row level security;

-- ============================================================
-- Required Supabase settings:
--   Project Settings -> API -> service_role key  (server-side only)
--   .env:
--     SUPABASE_URL=https://<project-ref>.supabase.co
--     SUPABASE_KEY=<service_role key>   (or SUPABASE_SERVICE_ROLE_KEY)
-- The sync engine POSTs/PATCHes/DELETEs to /rest/v1/{table_name}
-- using the columns above, so keep column names in sync with local DB.
-- ============================================================
