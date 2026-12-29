begin;

create table if not exists public.gyms (
  id uuid primary key default gen_random_uuid(),
  name text not null constraint gym_invalid_name check (
    name = regexp_replace(name, '^[[:space:]]+|[[:space:]]+$', '', 'g') and char_length(name) between 1 and 40
  ),
  owner_id uuid not null references auth.users on delete cascade,
  invite_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
    check (invite_code ~ '^[0-9a-f]{12}$'),
  created_at timestamptz not null default now(),
  -- 오래된 트랜잭션 스냅샷에서도 한 계정이 열 곳을 넘을 수 없다.
  owner_slot smallint not null check (owner_slot between 1 and 10),
  constraint gym_owner_limit unique (owner_id, owner_slot)
);

create table if not exists public.gym_members (
  gym_id uuid not null references public.gyms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (gym_id, user_id)
);
create index if not exists gym_members_user on public.gym_members (user_id);

create table if not exists public.gym_machines (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms on delete cascade,
  brand_id text,
  machine_id text,
  name text not null constraint gym_machine_invalid_name check (name ~ '[^[:space:]]' and char_length(name) <= 60),
  muscle_group text,
  label text not null default '' constraint gym_machine_label_too_long check (char_length(label) <= 20),
  guide text not null default '' constraint gym_machine_guide_too_long check (char_length(guide) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists gym_machines_gym on public.gym_machines (gym_id);
create unique index if not exists gym_machine_duplicate
  on public.gym_machines (gym_id, machine_id, label) where machine_id is not null;

create or replace function public.is_gym_member(p_gym uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.gym_members where gym_id = p_gym and user_id = auth.uid());
$$;

create or replace function public.is_gym_owner(p_gym uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.gyms where id = p_gym and owner_id = auth.uid());
$$;

create or replace function public.create_gym(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  gid uuid;
  free_slot smallint;
  gym_name text := regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if gym_name is null or char_length(gym_name) not between 1 and 40 then
    raise exception 'gym_invalid_name';
  end if;
  -- 새 헬스장끼리도 같은 계정의 생성 요청은 차례로 처리한다.
  perform pg_advisory_xact_lock(hashtextextended('create_gym:' || uid::text, 0));
  select s.slot into free_slot from generate_series(1, 10) s(slot)
    where not exists (select 1 from public.gyms where owner_id = uid and owner_slot = s.slot)
    order by s.slot limit 1;
  if free_slot is null then raise exception 'gym_owner_limit'; end if;
  insert into public.gyms (name, owner_id, owner_slot) values (gym_name, uid, free_slot) returning id into gid;
  insert into public.gym_members (gym_id, user_id) values (gid, uid);
  return gid;
end $$;

create or replace function public.peek_gym(p_code text)
returns table (name text, machine_count integer, already_member boolean)
language sql stable security definer set search_path = '' as $$
  select g.name, (select count(*)::int from public.gym_machines m where m.gym_id = g.id),
         public.is_gym_member(g.id)
  from public.gyms g where g.invite_code = p_code and auth.uid() is not null;
$$;

create or replace function public.join_gym(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  gid uuid;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  -- 헬스장 행을 갱신해 코드 교체와 가입을 직렬화하고, 오래된 스냅샷의 동시 쓰기도 막는다.
  update public.gyms g set name = g.name where g.invite_code = p_code returning g.id into gid;
  if gid is null then raise exception 'gym_not_found'; end if;
  if public.is_gym_member(gid) then return gid; end if;
  if (select count(*) from public.gym_members where gym_id = gid) >= 500 then
    raise exception 'gym_member_limit';
  end if;
  insert into public.gym_members (gym_id, user_id) values (gid, uid);
  return gid;
end $$;

create or replace function public.gym_invite_code(p_gym uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare code text;
begin
  select invite_code into code from public.gyms where id = p_gym and owner_id = auth.uid();
  if code is null then raise exception 'not_gym_owner'; end if;
  return code;
end $$;

create or replace function public.regenerate_gym_code(p_gym uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  previous_code text;
  next_code text;
begin
  select invite_code into previous_code from public.gyms
    where id = p_gym and owner_id = auth.uid() for update;
  if previous_code is null then raise exception 'not_gym_owner'; end if;
  loop
    next_code := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
    exit when next_code <> previous_code;
  end loop;
  update public.gyms set invite_code = next_code where id = p_gym;
  return next_code;
end $$;

create or replace function public.gym_overview()
returns table (gym_id uuid, name text, machine_count integer, member_count integer, is_owner boolean)
language sql stable security definer set search_path = '' as $$
  select g.id, g.name,
    (select count(*)::int from public.gym_machines m where m.gym_id = g.id),
    (select count(*)::int from public.gym_members m where m.gym_id = g.id),
    g.owner_id = mine.user_id
  from public.gym_members mine join public.gyms g on g.id = mine.gym_id
  where mine.user_id = auth.uid()
  order by g.created_at, g.id;
$$;

create or replace function public.leave_gym(p_gym uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if public.is_gym_owner(p_gym) then raise exception 'gym_owner_cannot_leave'; end if;
  delete from public.gym_members where gym_id = p_gym and user_id = uid;
end $$;

-- 주인은 대상 ID를 이미 아는 경우에만 내보낼 수 있다. 멤버 여부는 돌려주지 않는다.
create or replace function public.remove_gym_member(p_gym uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_gym_owner(p_gym) then raise exception 'not_gym_owner'; end if;
  if p_user = auth.uid() then raise exception 'gym_owner_cannot_leave'; end if;
  delete from public.gym_members where gym_id = p_gym and user_id = p_user;
end $$;

create or replace function public.prepare_gym_machine() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.gym_id is distinct from old.gym_id then
    raise exception 'gym_machine_cannot_move';
  end if;
  new.label := coalesce(btrim(new.label), '');
  return new;
end $$;

create or replace function public.check_gym_machine_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare gid uuid;
begin
  -- 권한 검사를 통과한 일괄 입력을 세고 헬스장마다 같은 순서로 행을 잠근다.
  for gid in select distinct incoming.gym_id from inserted_gym_machines incoming order by 1 loop
    update public.gyms g set name = g.name where g.id = gid;
    if (select count(*) from public.gym_machines m where m.gym_id = gid) > 500 then
      raise exception 'gym_machine_limit';
    end if;
  end loop;
  return null;
end $$;

drop trigger if exists gym_machine_prepare on public.gym_machines;
create trigger gym_machine_prepare before insert or update on public.gym_machines
  for each row execute function public.prepare_gym_machine();
drop trigger if exists gym_machine_touch on public.gym_machines;
create trigger gym_machine_touch before update on public.gym_machines
  for each row execute function public.touch_updated_at();
drop trigger if exists gym_machine_limit on public.gym_machines;
create trigger gym_machine_limit after insert on public.gym_machines
  referencing new table as inserted_gym_machines for each statement
  execute function public.check_gym_machine_limit();

alter table public.gyms enable row level security;
alter table public.gym_members enable row level security;
alter table public.gym_machines enable row level security;

drop policy if exists gyms_read on public.gyms;
create policy gyms_read on public.gyms for select to authenticated using (public.is_gym_member(id));
drop policy if exists gyms_update on public.gyms;
create policy gyms_update on public.gyms for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists gyms_delete on public.gyms;
create policy gyms_delete on public.gyms for delete to authenticated using (owner_id = (select auth.uid()));

drop policy if exists gym_members_read on public.gym_members;
create policy gym_members_read on public.gym_members for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists gym_members_leave on public.gym_members;
create policy gym_members_leave on public.gym_members for delete to authenticated
  using (user_id = (select auth.uid()) and not public.is_gym_owner(gym_id));

drop policy if exists gym_machines_read on public.gym_machines;
create policy gym_machines_read on public.gym_machines for select to authenticated
  using (public.is_gym_member(gym_id));
drop policy if exists gym_machines_insert on public.gym_machines;
create policy gym_machines_insert on public.gym_machines for insert to authenticated
  with check (public.is_gym_owner(gym_id));
drop policy if exists gym_machines_update on public.gym_machines;
create policy gym_machines_update on public.gym_machines for update to authenticated
  using (public.is_gym_owner(gym_id)) with check (public.is_gym_owner(gym_id));
drop policy if exists gym_machines_delete on public.gym_machines;
create policy gym_machines_delete on public.gym_machines for delete to authenticated
  using (public.is_gym_owner(gym_id));

revoke all on public.gyms, public.gym_members, public.gym_machines from public, anon, authenticated;
grant select (id, name, created_at), update (name), delete on public.gyms to authenticated;
grant select, delete on public.gym_members to authenticated;
grant select, delete, insert (gym_id, brand_id, machine_id, name, muscle_group, label, guide),
  update (brand_id, machine_id, name, muscle_group, label, guide) on public.gym_machines to authenticated;

revoke execute on function public.is_gym_member(uuid), public.is_gym_owner(uuid),
  public.create_gym(text), public.peek_gym(text), public.join_gym(text), public.gym_invite_code(uuid),
  public.regenerate_gym_code(uuid), public.gym_overview(), public.leave_gym(uuid),
  public.remove_gym_member(uuid, uuid) from public, anon;
grant execute on function public.is_gym_member(uuid), public.is_gym_owner(uuid),
  public.create_gym(text), public.peek_gym(text), public.join_gym(text), public.gym_invite_code(uuid),
  public.regenerate_gym_code(uuid), public.gym_overview(), public.leave_gym(uuid),
  public.remove_gym_member(uuid, uuid) to authenticated;
revoke execute on function public.prepare_gym_machine(), public.check_gym_machine_limit()
  from public, anon, authenticated;

create or replace function public.delete_my_account() returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not authenticated'; end if;
  delete from public.machine_photo_viewers where user_id = uid;
  delete from public.comment_reports where reporter_id = uid or reported_user_id = uid or comment_owner_id = uid;
  delete from public.user_blocks where blocker_id = uid or blocked_id = uid;
  delete from public.comments where owner_id = uid or author_id = uid;
  delete from public.shares where owner_id = uid or viewer_id = uid;
  delete from public.share_invites where owner_id = uid;
  delete from public.groups where owner_id = uid;
  delete from public.group_members where user_id = uid;
  delete from public.gyms where owner_id = uid;
  delete from public.gym_members where user_id = uid;
  delete from public.push_subscriptions where user_id = uid;
  delete from public.foods where user_id = uid;
  delete from public.daily_muscles where user_id = uid;
  delete from public.daily_logs where user_id = uid;
  delete from public.weeks where user_id = uid;
  delete from public.top_sets where user_id = uid;
  delete from public.exercises where user_id = uid;
  delete from public.goals where user_id = uid;
  delete from public.favorite_foods where user_id = uid;
  delete from public.profiles where user_id = uid;
  delete from public.client_errors where user_id = uid;
  begin
    delete from auth.users where id = uid;
    return 'deleted';
  exception when insufficient_privilege then
    return 'data_deleted';
  end;
end $$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

commit;

notify pgrst, 'reload schema';
