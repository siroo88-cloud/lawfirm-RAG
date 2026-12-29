-- =============================================================================
-- Caseleaf AI — Fresh Supabase Database Setup Script (SETUP.sql)
-- Run this once in Supabase Dashboard -> SQL Editor -> New query.
-- Safe to re-run: uses IF NOT EXISTS / DROP POLICY IF EXISTS guards.
-- =============================================================================

-- 1. Required extensions
create extension if not exists "pgcrypto";
create extension if not exists "vector";

-- 2. Profiles (synced to auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role text not null default 'lawyer' check (role in ('lawyer', 'student', 'researcher', 'admin')),
  preferred_language text not null default 'en' check (preferred_language in ('en', 'hi', 'hinglish')),
  selected_model text not null default 'gemini-helium',
  use_local_search_only boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Auto-create profile row when a user registers via Supabase Auth
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email, ''), '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3. Cases (matters) and strict membership
create table if not exists public.cases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  matter_number text not null default '',
  jurisdiction text not null default 'India',
  court_or_forum text not null default '',
  description text not null default '',
  status text not null default 'active' check (status in ('active', 'archived')),
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.case_members (
  case_id uuid not null references public.cases(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  member_role text not null default 'editor' check (member_role in ('owner', 'editor', 'viewer')),
  added_at timestamptz not null default now(),
  primary key (case_id, user_id)
);

-- Helper: check whether current auth user is a member of a case
create or replace function public.is_case_member(target_case_id uuid)
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select exists (
    select 1 from public.case_members cm
    where cm.case_id = target_case_id
      and cm.user_id = auth.uid()
  );
$$;

create or replace function public.is_case_editor(target_case_id uuid)
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select exists (
    select 1 from public.case_members cm
    where cm.case_id = target_case_id
      and cm.user_id = auth.uid()
      and cm.member_role in ('owner', 'editor')
  );
$$;

-- Automatically add case owner to case_members
create or replace function public.handle_new_case()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.case_members (case_id, user_id, member_role)
  values (new.id, new.owner_id, 'owner')
  on conflict (case_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_case_created on public.cases;
create trigger on_case_created
  after insert on public.cases
  for each row execute function public.handle_new_case();

-- 4. Documents, versions, and chunks (with pgvector + full-text search)
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id) on delete cascade,
  title text not null,
  file_name text not null,
  mime_type text not null,
  byte_size bigint not null default 0,
  sha256_hash text not null default '',
  doc_type text not null default 'case_record'
    check (doc_type in ('agreement', 'legislation', 'judgment', 'case_record', 'web_snapshot', 'media_transcript', 'spreadsheet', 'note')),
  collection_name text not null default 'General',
  tags text[] not null default '{}',
  jurisdiction text not null default 'India',
  document_date date,
  source_url text,
  storage_path text not null,
  active_version integer not null default 1,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'ocr_review', 'ready', 'failed', 'deleted')),
  error_message text,
  review_flags jsonb not null default '[]'::jsonb,
  selected_by_default boolean not null default true,
  is_duplicate_of uuid references public.documents(id) on delete set null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  version_number integer not null,
  storage_path text not null,
  sha256_hash text not null default '',
  change_note text not null default 'Initial upload',
  approved boolean not null default true,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  raw_page_count integer not null default 0,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (document_id, version_number)
);

-- Separate raw extraction (offsets, coordinates, OCR quality) from cleaned text
create table if not exists public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  version_number integer not null default 1,
  case_id uuid not null references public.cases(id) on delete cascade,
  chunk_index integer not null,
  page_number integer not null default 1,
  section_label text not null default '',
  clause_ref text not null default '',
  evidence_kind text not null default 'fact'
    check (evidence_kind in ('obligation', 'finding', 'allegation', 'exception', 'proviso', 'proposal', 'optional_service', 'target', 'fact')),
  raw_text text not null,
  clean_text text not null,
  start_offset integer not null default 0,
  end_offset integer not null default 0,
  timestamp_start_sec numeric,
  timestamp_end_sec numeric,
  bbox jsonb, -- optional { x, y, width, height } normalized 0..1 on scanned pages
  ocr_used boolean not null default false,
  ocr_confidence numeric,
  review_flags jsonb not null default '[]'::jsonb,
  embedding vector(768),
  fts tsvector generated always as (to_tsvector('english', coalesce(section_label, '') || ' ' || coalesce(clean_text, ''))) stored,
  created_at timestamptz not null default now()
);

create index if not exists idx_document_chunks_case_doc on public.document_chunks(case_id, document_id, version_number);
create index if not exists idx_document_chunks_fts on public.document_chunks using gin(fts);
create index if not exists idx_document_chunks_embedding on public.document_chunks using ivfflat (embedding vector_cosine_ops) with (lists = 100);
create index if not exists idx_documents_case_status on public.documents(case_id, status);
create index if not exists idx_documents_hash on public.documents(case_id, sha256_hash);

-- 5. Persistent resumable ingestion jobs
create table if not exists public.ingest_jobs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  version_number integer not null default 1,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'retrying', 'completed', 'failed', 'cancelled')),
  total_batches integer not null default 1,
  completed_batches integer not null default 0,
  progress_pct integer not null default 0 check (progress_pct between 0 and 100),
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  last_error text,
  checkpoint jsonb not null default '{}'::jsonb,
  next_run_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 6. Chats, messages, verified citations, saved answers
create table if not exists public.chats (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New Research',
  selected_document_ids uuid[] not null default '{}',
  research_mode text not null default 'chat'
    check (research_mode in ('chat', 'agreement_review', 'legal_risks', 'student_explainer', 'timeline', 'opposing_arguments', 'template')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.chats(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  language text not null default 'en',
  model_used text,
  generation_mode text not null default 'gemini' check (generation_mode in ('gemini', 'local_search', 'system')),
  citations jsonb not null default '[]'::jsonb,
  gaps jsonb not null default '[]'::jsonb,
  omitted_claims_count integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.saved_answers (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id uuid references public.messages(id) on delete set null,
  title text not null,
  content text not null,
  citations jsonb not null default '[]'::jsonb,
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);

-- 7. Authorised website sources & snapshots
create table if not exists public.web_sources (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  url text not null,
  source_kind text not null default 'page' check (source_kind in ('page', 'sitemap')),
  title text not null default '',
  refresh_schedule text not null default 'manual' check (refresh_schedule in ('manual', 'daily', 'weekly', 'monthly')),
  approved boolean not null default false,
  last_fetched_at timestamptz,
  last_hash text,
  last_diff_summary text,
  linked_document_id uuid references public.documents(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'active', 'blocked', 'error')),
  error_message text,
  created_at timestamptz not null default now()
);

create table if not exists public.web_snapshots (
  id uuid primary key default gen_random_uuid(),
  web_source_id uuid not null references public.web_sources(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  content_hash text not null,
  storage_path text not null,
  excerpt text not null default '',
  approved boolean not null default false,
  fetched_at timestamptz not null default now()
);

-- 8. Custom research templates
create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  case_id uuid references public.cases(id) on delete cascade,
  title text not null,
  category text not null default 'general',
  prompt_body text not null,
  created_at timestamptz not null default now()
);

-- 9. Row-Level Security (RLS) on every table
alter table public.profiles enable row level security;
alter table public.cases enable row level security;
alter table public.case_members enable row level security;
alter table public.documents enable row level security;
alter table public.document_versions enable row level security;
alter table public.document_chunks enable row level security;
alter table public.ingest_jobs enable row level security;
alter table public.chats enable row level security;
alter table public.messages enable row level security;
alter table public.saved_answers enable row level security;
alter table public.web_sources enable row level security;
alter table public.web_snapshots enable row level security;
alter table public.templates enable row level security;

-- Profiles: self only
drop policy if exists "profiles_self_select" on public.profiles;
create policy "profiles_self_select" on public.profiles for select using (id = auth.uid());
drop policy if exists "profiles_self_update" on public.profiles;
create policy "profiles_self_update" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

-- Cases: member read, owner update/delete, authenticated create
drop policy if exists "cases_member_select" on public.cases;
create policy "cases_member_select" on public.cases for select using (public.is_case_member(id));
drop policy if exists "cases_owner_insert" on public.cases;
create policy "cases_owner_insert" on public.cases for insert with check (owner_id = auth.uid());
drop policy if exists "cases_owner_update" on public.cases;
create policy "cases_owner_update" on public.cases for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists "cases_owner_delete" on public.cases;
create policy "cases_owner_delete" on public.cases for delete using (owner_id = auth.uid());

-- Case members: members can view, case owner manages membership
drop policy if exists "case_members_select" on public.case_members;
create policy "case_members_select" on public.case_members for select using (public.is_case_member(case_id));
drop policy if exists "case_members_owner_all" on public.case_members;
create policy "case_members_owner_all" on public.case_members for all
  using (exists (select 1 from public.cases c where c.id = case_id and c.owner_id = auth.uid()))
  with check (exists (select 1 from public.cases c where c.id = case_id and c.owner_id = auth.uid()));

-- Documents, versions, chunks, jobs: strict case membership (deleted excluded on select where appropriate)
drop policy if exists "documents_member_select" on public.documents;
create policy "documents_member_select" on public.documents for select using (public.is_case_member(case_id) and status <> 'deleted');
drop policy if exists "documents_editor_insert" on public.documents;
create policy "documents_editor_insert" on public.documents for insert with check (public.is_case_editor(case_id) and uploaded_by = auth.uid());
drop policy if exists "documents_editor_update" on public.documents;
create policy "documents_editor_update" on public.documents for update using (public.is_case_editor(case_id));
drop policy if exists "documents_editor_delete" on public.documents;
create policy "documents_editor_delete" on public.documents for delete using (public.is_case_editor(case_id));

drop policy if exists "doc_versions_member_select" on public.document_versions;
create policy "doc_versions_member_select" on public.document_versions for select using (public.is_case_member(case_id));
drop policy if exists "doc_versions_editor_write" on public.document_versions;
create policy "doc_versions_editor_write" on public.document_versions for all using (public.is_case_editor(case_id)) with check (public.is_case_editor(case_id));

drop policy if exists "chunks_member_select" on public.document_chunks;
create policy "chunks_member_select" on public.document_chunks for select
  using (
    public.is_case_member(case_id)
    and exists (
      select 1 from public.documents d
      where d.id = document_id and d.status = 'ready'
    )
  );
drop policy if exists "chunks_editor_write" on public.document_chunks;
create policy "chunks_editor_write" on public.document_chunks for all using (public.is_case_editor(case_id)) with check (public.is_case_editor(case_id));

drop policy if exists "jobs_member_select" on public.ingest_jobs;
create policy "jobs_member_select" on public.ingest_jobs for select using (public.is_case_member(case_id));
drop policy if exists "jobs_editor_write" on public.ingest_jobs;
create policy "jobs_editor_write" on public.ingest_jobs for all using (public.is_case_editor(case_id)) with check (public.is_case_editor(case_id));

-- Chats, messages, saved answers: case member + owning user
drop policy if exists "chats_owner_member" on public.chats;
create policy "chats_owner_member" on public.chats for all
  using (public.is_case_member(case_id) and user_id = auth.uid())
  with check (public.is_case_member(case_id) and user_id = auth.uid());

drop policy if exists "messages_owner_member" on public.messages;
create policy "messages_owner_member" on public.messages for all
  using (public.is_case_member(case_id) and user_id = auth.uid())
  with check (public.is_case_member(case_id) and user_id = auth.uid());

drop policy if exists "saved_answers_owner_member" on public.saved_answers;
create policy "saved_answers_owner_member" on public.saved_answers for all
  using (public.is_case_member(case_id) and user_id = auth.uid())
  with check (public.is_case_member(case_id) and user_id = auth.uid());

-- Web sources & snapshots
drop policy if exists "web_sources_member_select" on public.web_sources;
create policy "web_sources_member_select" on public.web_sources for select using (public.is_case_member(case_id));
drop policy if exists "web_sources_editor_write" on public.web_sources;
create policy "web_sources_editor_write" on public.web_sources for all using (public.is_case_editor(case_id)) with check (public.is_case_editor(case_id));

drop policy if exists "web_snapshots_member_select" on public.web_snapshots;
create policy "web_snapshots_member_select" on public.web_snapshots for select using (public.is_case_member(case_id));
drop policy if exists "web_snapshots_editor_write" on public.web_snapshots;
create policy "web_snapshots_editor_write" on public.web_snapshots for all using (public.is_case_editor(case_id)) with check (public.is_case_editor(case_id));

-- Templates
drop policy if exists "templates_owner" on public.templates;
create policy "templates_owner" on public.templates for all
  using (user_id = auth.uid() and (case_id is null or public.is_case_member(case_id)))
  with check (user_id = auth.uid() and (case_id is null or public.is_case_member(case_id)));

-- 10. Private Storage Buckets & Policies
-- Storage object keys MUST start with "<case_id>/" so policies enforce case membership.
insert into storage.buckets (id, name, public)
values
  ('case-documents', 'case-documents', false),
  ('case-exports', 'case-exports', false),
  ('web-snapshots', 'web-snapshots', false)
on conflict (id) do update set public = false;

drop policy if exists "case_storage_select" on storage.objects;
create policy "case_storage_select" on storage.objects for select
  using (
    bucket_id in ('case-documents', 'case-exports', 'web-snapshots')
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and public.is_case_member(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "case_storage_insert" on storage.objects;
create policy "case_storage_insert" on storage.objects for insert
  with check (
    bucket_id in ('case-documents', 'case-exports', 'web-snapshots')
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and public.is_case_editor(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "case_storage_delete" on storage.objects;
create policy "case_storage_delete" on storage.objects for delete
  using (
    bucket_id in ('case-documents', 'case-exports', 'web-snapshots')
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and public.is_case_editor(((storage.foldername(name))[1])::uuid)
  );

-- 11. Hybrid vector + full-text retrieval RPC (filtered by membership, case, selected sources, jurisdiction & date)
create or replace function public.match_document_chunks(
  p_case_id uuid,
  p_query_text text,
  p_query_embedding vector(768) default null,
  p_document_ids uuid[] default null,
  p_jurisdiction text default null,
  p_date_from date default null,
  p_date_to date default null,
  p_match_count integer default 12
)
returns table (
  chunk_id uuid,
  document_id uuid,
  document_title text,
  version_number integer,
  page_number integer,
  section_label text,
  clause_ref text,
  evidence_kind text,
  clean_text text,
  start_offset integer,
  end_offset integer,
  bbox jsonb,
  timestamp_start_sec numeric,
  timestamp_end_sec numeric,
  ocr_used boolean,
  review_flags jsonb,
  score double precision
)
language plpgsql
stable
security invoker
as $$
begin
  if not public.is_case_member(p_case_id) then
    raise exception 'Access denied to this case';
  end if;

  return query
  with eligible as (
    select c.*, d.title as doc_title
    from public.document_chunks c
    join public.documents d on d.id = c.document_id and d.active_version = c.version_number
    where c.case_id = p_case_id
      and d.status = 'ready'
      and (p_document_ids is null or cardinality(p_document_ids) = 0 or d.id = any(p_document_ids))
      and (p_jurisdiction is null or p_jurisdiction = '' or d.jurisdiction ilike '%' || p_jurisdiction || '%')
      and (p_date_from is null or d.document_date is null or d.document_date >= p_date_from)
      and (p_date_to is null or d.document_date is null or d.document_date <= p_date_to)
  ),
  scored as (
    select
      e.*,
      case
        when p_query_embedding is not null and e.embedding is not null
          then 1 - (e.embedding <=> p_query_embedding)
        else 0.0
      end as vec_score,
      case
        when p_query_text <> ''
          then ts_rank_cd(e.fts, plainto_tsquery('english', p_query_text))
        else 0.0
      end as kw_score
    from eligible e
  )
  select
    s.id,
    s.document_id,
    s.doc_title,
    s.version_number,
    s.page_number,
    s.section_label,
    s.clause_ref,
    s.evidence_kind,
    s.clean_text,
    s.start_offset,
    s.end_offset,
    s.bbox,
    s.timestamp_start_sec,
    s.timestamp_end_sec,
    s.ocr_used,
    s.review_flags,
    (coalesce(s.vec_score, 0) * 0.65 + least(coalesce(s.kw_score, 0), 1.0) * 0.35)::double precision as score
  from scored s
  order by score desc, s.page_number asc, s.chunk_index asc
  limit greatest(1, least(p_match_count, 40));
end;
$$;
