create table public.fulcrum_reports (
  id text primary key,
  workspace_id text not null,
  owner_id text not null default (auth.jwt() ->> 'sub'),
  title text not null check (length(trim(title)) between 1 and 180),
  file_name text not null check (length(trim(file_name)) between 1 and 255),
  storage_path text not null unique,
  content_type text not null check (content_type = 'application/pdf'),
  file_size bigint not null check (file_size between 1 and 20971520),
  report_type text not null check (report_type in ('uploaded', 'postmortem')),
  incident_id text,
  created_at timestamptz not null default now()
);

alter table public.fulcrum_reports enable row level security;
revoke all on public.fulcrum_reports from public, anon, authenticated;
grant select, insert, update, delete on public.fulcrum_reports to authenticated;

create policy fulcrum_reports_workspace_read on public.fulcrum_reports
  for select to authenticated
  using (
    workspace_id = coalesce(
      (select auth.jwt() ->> 'org_id'),
      (select auth.jwt() -> 'o' ->> 'id'),
      (select auth.jwt() ->> 'sub')
    )
  );

create policy fulcrum_reports_workspace_insert on public.fulcrum_reports
  for insert to authenticated
  with check (
    workspace_id = coalesce(
      (select auth.jwt() ->> 'org_id'),
      (select auth.jwt() -> 'o' ->> 'id'),
      (select auth.jwt() ->> 'sub')
    )
    and owner_id = (select auth.jwt() ->> 'sub')
  );

create policy fulcrum_reports_workspace_update on public.fulcrum_reports
  for update to authenticated
  using (
    workspace_id = coalesce(
      (select auth.jwt() ->> 'org_id'),
      (select auth.jwt() -> 'o' ->> 'id'),
      (select auth.jwt() ->> 'sub')
    )
    and (
      owner_id = (select auth.jwt() ->> 'sub')
      or coalesce((select auth.jwt() ->> 'org_role'), (select auth.jwt() -> 'o' ->> 'rol')) = 'org:admin'
    )
  )
  with check (
    workspace_id = coalesce(
      (select auth.jwt() ->> 'org_id'),
      (select auth.jwt() -> 'o' ->> 'id'),
      (select auth.jwt() ->> 'sub')
    )
  );

create policy fulcrum_reports_workspace_delete on public.fulcrum_reports
  for delete to authenticated
  using (
    workspace_id = coalesce(
      (select auth.jwt() ->> 'org_id'),
      (select auth.jwt() -> 'o' ->> 'id'),
      (select auth.jwt() ->> 'sub')
    )
    and (
      owner_id = (select auth.jwt() ->> 'sub')
      or coalesce((select auth.jwt() ->> 'org_role'), (select auth.jwt() -> 'o' ->> 'rol')) = 'org:admin'
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fulcrum-reports', 'fulcrum-reports', false, 20971520, array['application/pdf'])
on conflict (id) do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy fulcrum_reports_files_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'fulcrum-reports'
    and (storage.foldername(name))[1] = coalesce(
      (select auth.jwt() ->> 'org_id'),
      (select auth.jwt() -> 'o' ->> 'id'),
      (select auth.jwt() ->> 'sub')
    )
  );

create policy fulcrum_reports_files_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'fulcrum-reports'
    and (storage.foldername(name))[1] = coalesce(
      (select auth.jwt() ->> 'org_id'),
      (select auth.jwt() -> 'o' ->> 'id'),
      (select auth.jwt() ->> 'sub')
    )
  );

create policy fulcrum_reports_files_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'fulcrum-reports'
    and (storage.foldername(name))[1] = coalesce(
      (select auth.jwt() ->> 'org_id'),
      (select auth.jwt() -> 'o' ->> 'id'),
      (select auth.jwt() ->> 'sub')
    )
  )
  with check (
    bucket_id = 'fulcrum-reports'
    and (storage.foldername(name))[1] = coalesce(
      (select auth.jwt() ->> 'org_id'),
      (select auth.jwt() -> 'o' ->> 'id'),
      (select auth.jwt() ->> 'sub')
    )
  );

create policy fulcrum_reports_files_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'fulcrum-reports'
    and (storage.foldername(name))[1] = coalesce(
      (select auth.jwt() ->> 'org_id'),
      (select auth.jwt() -> 'o' ->> 'id'),
      (select auth.jwt() ->> 'sub')
    )
    and (
      owner_id = (select auth.jwt() ->> 'sub')
      or coalesce((select auth.jwt() ->> 'org_role'), (select auth.jwt() -> 'o' ->> 'rol')) = 'org:admin'
    )
  );
