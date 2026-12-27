create table public.fulcrum_workspace (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('chat','graph','health')),
  value jsonb not null,
  version bigint not null check (version > 0),
  primary key (owner_id, kind)
);
alter table public.fulcrum_workspace enable row level security;
revoke all on public.fulcrum_workspace from public, anon, authenticated;
grant select, insert, update on public.fulcrum_workspace to authenticated;
create policy workspace_owner on public.fulcrum_workspace for all to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

create function public.fulcrum_newer_version() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.version < old.version or (new.version = old.version and new.value <> old.value) then
    raise exception 'Workspace version conflict';
  end if;
  return new;
end;
$$;
create trigger fulcrum_version before update on public.fulcrum_workspace
  for each row execute function public.fulcrum_newer_version();

alter publication supabase_realtime add table public.fulcrum_workspace;

create table public.todos (title text not null);
alter table public.todos enable row level security;
revoke all on public.todos from public, anon, authenticated;
grant select on public.todos to anon, authenticated;
create policy read_sample on public.todos for select to anon, authenticated using (true);
insert into public.todos(title) values ('Verify Fulcrum workspace connectivity');