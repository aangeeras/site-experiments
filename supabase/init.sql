-- site-experiments: complete fresh-start database build.
-- Run once on a new Supabase project (SQL editor, or psql "$SUPABASE_DB_URL" -f supabase/init.sql).
-- Idempotent where Postgres allows it.
--
-- Access model: the signed-in team can READ everything (RLS select policies).
-- Every WRITE goes through server routes using the service-role key, so the
-- approval rules below can't be bypassed from the browser.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- ICPs offered as choices after a page is captured. Seed rows are placeholders
-- until the real list is supplied; edit freely (the app reads this table).
-- ---------------------------------------------------------------------------
create table if not exists public.icps (
  id          text primary key,
  name        text not null,
  description text not null,
  pains       text[] not null default '{}',
  goals       text[] not null default '{}',
  sort        int  not null default 0,
  active      boolean not null default true
);

-- Buyers named in the master prompt's company context: sales/marketing/growth
-- leaders and ops teams in high-lead-volume businesses. Edit freely.
insert into public.icps (id, name, description, pains, goals, sort) values
  ('growth-lending', 'Sales / growth leader, lending',
   'Sales, marketing or growth leader at a lender (bank, NBFC, fintech) in India handling high inbound lead volume across languages.',
   array['Leads go cold before a telecaller calls back','Missed calls during campaign spikes','Inconsistent qualification across agents','Language barriers with regional borrowers'],
   array['More qualified pipeline','Faster speed-to-lead','Lower cost per qualified lead','Reps freed from cold leads'], 1),
  ('growth-insurance', 'Sales / growth leader, insurance',
   'Sales, marketing or growth leader at an insurer or insurance distributor in India with high-volume policy enquiries.',
   array['Leads go cold before a call back','Missed calls at volume','Inconsistent qualification','Compliance risk on calls'],
   array['More qualified pipeline','Faster speed-to-lead','Lower cost per qualified lead','Advisors talk only to ready buyers'], 2),
  ('growth-real-estate', 'Sales / growth leader, real estate',
   'Sales or marketing head at an Indian real-estate developer or broker running project-launch campaigns.',
   array['Campaign spikes swamp the sales team','Leads go cold before a site-visit call','Unqualified site visits'],
   array['More site visits booked with qualified buyers','Faster speed-to-lead','Lower cost per qualified lead'], 3),
  ('growth-education', 'Admissions / growth leader, education',
   'Admissions, marketing or growth leader at an Indian education provider (ed-tech, university, coaching) with seasonal enquiry peaks.',
   array['Enquiry backlog during admission season','Counsellors spend time on ineligible leads','Language barriers'],
   array['More counselling sessions with eligible students','Faster speed-to-lead','Lower cost per enrolment'], 4),
  ('growth-healthcare', 'Patient acquisition lead, healthcare',
   'Marketing or patient-acquisition lead at an Indian hospital, clinic chain or diagnostics business.',
   array['Missed calls and slow callbacks','Front-desk overload','Appointment no-shows'],
   array['More appointments booked','Faster response to enquiries','Front desk freed for in-person patients'], 5),
  ('ops-contact-centre', 'Ops / contact-centre lead',
   'Operations or contact-centre leader at a high-lead-volume Indian business (lending, insurance, real estate, education, healthcare) responsible for calling capacity and quality.',
   array['Telecaller attrition and training cost','Missed calls at volume','Inconsistent scripts and QA','DND / TRAI compliance'],
   array['Scale calling without adding headcount','Consistent qualification and QA','Compliant calling','Lower cost per call'], 6)
on conflict (id) do nothing;
-- Earlier placeholder ICPs are kept for old experiments but no longer offered.
update public.icps set active = false where id like 'placeholder-%';

-- ---------------------------------------------------------------------------
-- Experiments. One row per workflow run. `pending_step` + `lease_until` form
-- the portable job queue: whichever driver (in-process on Railway, Cloudflare
-- Queue on Workers) calls advance() claims the lease atomically.
-- ---------------------------------------------------------------------------
create table if not exists public.experiments (
  id                  uuid primary key default gen_random_uuid(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  created_by          uuid,
  title               text,
  input_kind          text not null check (input_kind in ('url','html','text','image')),
  input_ref           text,            -- URL or uploaded filename
  status              text not null default 'capturing' check (status in (
                        'capturing','needs_input','assessing','generating','verifying',
                        'awaiting_approval','rejected','active','completed',
                        'rollout_pending','rolled_out','rollout_rejected','failed')),
  pending_step        text,            -- next step for the job driver, null = idle
  lease_until         timestamptz,
  attempts            int not null default 0,
  error               text,
  detected            jsonb,           -- CTAs + page facts found at capture, offered as choices
  icp_id              text references public.icps(id),
  intended_action     text,            -- e.g. 'Click "Book a demo"'
  primary_cta_id      text,            -- block id of the CTA that counts as a conversion
  assessment          jsonb,           -- scorecard + improvements + hypothesis
  decision_rule       jsonb,           -- pre-registered metric + rule (part of the approval hash)
  current_revision_id uuid,
  rollout_arm         text check (rollout_arm in ('A','B')),
  findings            jsonb,           -- LLM narrative over code-computed stats
  teardown_request    jsonb            -- the master prompt's <teardown_request> fields
);
alter table public.experiments add column if not exists teardown_request jsonb;
create index if not exists experiments_created_at_idx on public.experiments (created_at desc);
create index if not exists experiments_pending_idx on public.experiments (pending_step, lease_until) where pending_step is not null;

create table if not exists public.page_snapshots (
  id             uuid primary key default gen_random_uuid(),
  experiment_id  uuid not null references public.experiments(id) on delete cascade,
  html           text not null,        -- baseline page with data-xp-id on every block
  blocks         jsonb not null,
  sha256         text not null,
  source_note    text,                 -- e.g. 'Reconstructed from screenshot'
  image_data_url text,                 -- original screenshot for image inputs
  created_at     timestamptz not null default now()
);
create unique index if not exists page_snapshots_experiment_uidx on public.page_snapshots (experiment_id);

create table if not exists public.variant_revisions (
  id               uuid primary key default gen_random_uuid(),
  experiment_id    uuid not null references public.experiments(id) on delete cascade,
  rev_no           int  not null,
  feedback         text,               -- reviewer notes that produced this revision
  changes          jsonb not null,
  variant_html     text not null,
  content_hash     text not null,      -- sha256(baseline sha + changes + decision rule)
  claim_check      jsonb,
  functional_check jsonb,
  projection       jsonb,
  created_at       timestamptz not null default now(),
  unique (experiment_id, rev_no)
);

create table if not exists public.approvals (
  id            uuid primary key default gen_random_uuid(),
  experiment_id uuid not null references public.experiments(id) on delete cascade,
  revision_id   uuid not null references public.variant_revisions(id) on delete cascade,
  kind          text not null check (kind in ('activate','rollout')),
  content_hash  text not null,
  decision      text not null check (decision in ('approved','rejected','revision_requested')),
  approver      uuid,
  note          text,
  created_at    timestamptz not null default now()
);
create index if not exists approvals_experiment_idx on public.approvals (experiment_id, created_at desc);

-- Visitor assignment and events. source separates real traffic, synthetic
-- simulation, and the functional check so they never mix in analysis.
create table if not exists public.assignments (
  experiment_id uuid not null references public.experiments(id) on delete cascade,
  visitor_id    text not null,
  arm           text not null check (arm in ('A','B')),
  source        text not null check (source in ('real','synthetic','check')),
  scenario      text,
  created_at    timestamptz not null default now(),
  primary key (experiment_id, visitor_id)
);

create table if not exists public.events (
  id            bigserial primary key,
  experiment_id uuid not null references public.experiments(id) on delete cascade,
  visitor_id    text not null,
  arm           text not null check (arm in ('A','B')),
  type          text not null check (type in ('exposure','conversion')),
  source        text not null check (source in ('real','synthetic','check')),
  scenario      text,
  created_at    timestamptz not null default now(),
  unique (experiment_id, visitor_id, type)
);
create index if not exists events_rollup_idx on public.events (experiment_id, source, scenario, arm, type);

-- How far visitors read and where they act (secondary metrics; the verdict uses
-- events): one row per visitor per section reached, and per button kind clicked
-- in a section. Sections are the page's main headings, numbered top to bottom.
create table if not exists public.engagement (
  id            bigserial primary key,
  experiment_id uuid not null references public.experiments(id) on delete cascade,
  visitor_id    text not null,
  arm           text not null check (arm in ('A','B')),
  source        text not null check (source in ('real','synthetic','check')),
  scenario      text,
  kind          text not null check (kind in ('section','click')),
  section       int  not null,
  label         text not null default '',
  cta_kind      text not null default '' check (cta_kind in ('','platform','sales')),
  created_at    timestamptz not null default now(),
  unique (experiment_id, visitor_id, kind, section, cta_kind)
);
create or replace view public.engagement_counts
with (security_invoker = true) as
select experiment_id, source, coalesce(scenario, '') as scenario, arm, kind, section, cta_kind,
       max(label) as label, count(distinct visitor_id) as visitors
from public.engagement
group by experiment_id, source, coalesce(scenario, ''), arm, kind, section, cta_kind;

-- Per-arm counts by source/scenario, used by the report.
create or replace view public.experiment_counts
with (security_invoker = true) as
select experiment_id, source, coalesce(scenario, '') as scenario, arm,
       count(*) filter (where type = 'exposure')   as exposures,
       count(*) filter (where type = 'conversion') as conversions
from public.events
group by experiment_id, source, coalesce(scenario, ''), arm;

-- Every yes/no decision the workflow makes, with each layer's output, so a
-- decision can be audited (and Jev evaluated) after the fact.
create table if not exists public.decision_audits (
  id            uuid primary key default gen_random_uuid(),
  experiment_id uuid references public.experiments(id) on delete cascade,
  revision_id   uuid references public.variant_revisions(id) on delete cascade,
  decision      text not null,          -- 'D1_claims_supported' | 'D3_report_faithful' | ...
  input         jsonb not null,
  rules         jsonb,
  llm           jsonb,
  jev           jsonb,                  -- {mode:'live'|'mock', p_yes, generation_id, ...}
  final         text not null,          -- 'yes' | 'no' | 'needs_human'
  expected      text,                   -- set only for eval runs
  run_label     text,                   -- eval run name; null for production decisions
  created_at    timestamptz not null default now()
);
create index if not exists decision_audits_run_idx on public.decision_audits (run_label, created_at desc);

-- ---------------------------------------------------------------------------
-- Approval guards, enforced in the database.
-- ---------------------------------------------------------------------------
create or replace function public.activate_experiment(p_experiment_id uuid)
returns void
language plpgsql
as $$
declare
  v_exp  public.experiments%rowtype;
  v_rev  public.variant_revisions%rowtype;
  v_ok   boolean;
begin
  select * into v_exp from public.experiments where id = p_experiment_id for update;
  if not found then raise exception 'experiment not found'; end if;
  if v_exp.status <> 'awaiting_approval' then
    raise exception 'experiment is %, not awaiting_approval', v_exp.status;
  end if;
  select * into v_rev from public.variant_revisions where id = v_exp.current_revision_id;
  if not found then raise exception 'no current revision'; end if;
  if coalesce((v_rev.functional_check->>'passed')::boolean, false) is not true then
    raise exception 'functional check has not passed for revision %', v_rev.rev_no;
  end if;
  select exists (
    select 1 from public.approvals a
    where a.experiment_id = v_exp.id
      and a.revision_id   = v_rev.id
      and a.kind          = 'activate'
      and a.decision      = 'approved'
      and a.content_hash  = v_rev.content_hash
  ) into v_ok;
  if not v_ok then
    raise exception 'no approval matches the current content hash';
  end if;
  update public.experiments set status = 'active', updated_at = now() where id = v_exp.id;
end;
$$;

create or replace function public.rollout_experiment(p_experiment_id uuid, p_arm text)
returns void
language plpgsql
as $$
declare
  v_exp public.experiments%rowtype;
  v_rev public.variant_revisions%rowtype;
  v_ok  boolean;
begin
  select * into v_exp from public.experiments where id = p_experiment_id for update;
  if not found then raise exception 'experiment not found'; end if;
  if v_exp.status <> 'rollout_pending' then
    raise exception 'experiment is %, not rollout_pending', v_exp.status;
  end if;
  select * into v_rev from public.variant_revisions where id = v_exp.current_revision_id;
  select exists (
    select 1 from public.approvals a
    where a.experiment_id = v_exp.id and a.revision_id = v_rev.id
      and a.kind = 'rollout' and a.decision = 'approved'
      and a.content_hash = v_rev.content_hash || ':' || p_arm
  ) into v_ok;
  if not v_ok then raise exception 'no rollout approval for arm %', p_arm; end if;
  update public.experiments set status = 'rolled_out', rollout_arm = p_arm, updated_at = now()
   where id = v_exp.id;
end;
$$;

revoke all on function public.activate_experiment(uuid) from public, anon, authenticated;
revoke all on function public.rollout_experiment(uuid, text) from public, anon, authenticated;
grant execute on function public.activate_experiment(uuid) to service_role;
grant execute on function public.rollout_experiment(uuid, text) to service_role;

-- Atomic job claim for the portable driver. Returns the step to run, or null.
create or replace function public.claim_step(p_experiment_id uuid, p_lease_seconds int)
returns text
language plpgsql
as $$
declare v_step text;
begin
  update public.experiments
     set lease_until = now() + make_interval(secs => p_lease_seconds),
         attempts = attempts + 1, updated_at = now()
   where id = p_experiment_id
     and pending_step is not null
     and (lease_until is null or lease_until < now())
  returning pending_step into v_step;
  return v_step;
end;
$$;
revoke all on function public.claim_step(uuid, int) from public, anon, authenticated;
grant execute on function public.claim_step(uuid, int) to service_role;

-- ---------------------------------------------------------------------------
-- RLS: signed-in users read; only the service role writes.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['icps','experiments','page_snapshots','variant_revisions',
                           'approvals','assignments','events','decision_audits','engagement'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "team read" on public.%I', t);
    execute format('create policy "team read" on public.%I for select to authenticated using (true)', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant select on public.experiment_counts to authenticated, service_role;
grant usage, select on sequence public.events_id_seq to service_role;
grant select on public.engagement_counts to authenticated, service_role;
grant usage, select on sequence public.engagement_id_seq to service_role;
