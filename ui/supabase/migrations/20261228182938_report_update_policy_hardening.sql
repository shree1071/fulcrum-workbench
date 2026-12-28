drop policy if exists fulcrum_reports_workspace_update on public.fulcrum_reports;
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
    and (
      owner_id = (select auth.jwt() ->> 'sub')
      or coalesce((select auth.jwt() ->> 'org_role'), (select auth.jwt() -> 'o' ->> 'rol')) = 'org:admin'
    )
  );

drop policy if exists fulcrum_reports_files_update on storage.objects;
create policy fulcrum_reports_files_update on storage.objects
  for update to authenticated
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
  )
  with check (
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
