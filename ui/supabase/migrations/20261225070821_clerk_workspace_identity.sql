-- Preserve UUID subjects through the cutover and accept Clerk's string IDs.
drop policy workspace_owner on public.fulcrum_workspace;
alter table public.fulcrum_workspace
  drop constraint fulcrum_workspace_owner_id_fkey,
  alter column owner_id drop default;
alter table public.fulcrum_workspace
  alter column owner_id type text using owner_id::text,
  alter column owner_id set default (auth.jwt() ->> 'sub');
create policy workspace_owner on public.fulcrum_workspace for all to authenticated
  using ((select auth.jwt() ->> 'sub') = owner_id)
  with check ((select auth.jwt() ->> 'sub') = owner_id);
