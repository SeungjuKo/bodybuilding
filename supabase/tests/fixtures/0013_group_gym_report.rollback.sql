-- 0013_group_gym_report.sql 변경을 0012 상태로 되돌린다 (2회 실행 안전).
begin;

drop function if exists public.content_report_ready();
drop function if exists public.report_gym(uuid, text, text);
drop function if exists public.report_gym_machine(uuid, text, text);
drop function if exists public.report_group(uuid, text, text);
drop function if exists public.block_gym_owner(uuid);
drop function if exists public._submit_content_report(text, uuid, uuid, uuid, uuid, text, text, text, text);

drop table if exists public.content_reports;

-- 0007_report_and_block.sql 정의와 권한으로 복원
create or replace function public.handle_user_block_shares()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.shares
  where (owner_id = new.blocker_id and viewer_id = new.blocked_id)
     or (owner_id = new.blocked_id and viewer_id = new.blocker_id);
  return new;
end $$;

revoke all on function public.handle_user_block_shares() from public, anon, authenticated;

create or replace function public.block_user(p_target uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  if p_target = uid then
    raise exception 'cannot_block_self';
  end if;

  if p_target is null or not exists (select 1 from auth.users where id = p_target) then
    raise exception 'user_not_found';
  end if;

  insert into public.user_blocks (blocker_id, blocked_id)
  values (uid, p_target)
  on conflict (blocker_id, blocked_id) do nothing;

  delete from public.shares
  where (owner_id = uid and viewer_id = p_target)
     or (owner_id = p_target and viewer_id = uid);
end $$;

-- 0009_gyms.sql 정의와 권한으로 복원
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

-- 0012_hardening.sql 정의와 권한으로 복원
create or replace function public.delete_my_account() returns text
language plpgsql security definer set search_path = '' as $$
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
  delete from public.group_invite_attempts where user_id = uid;
  delete from public.gyms where owner_id = uid;
  delete from public.gym_members where user_id = uid;
  delete from public.push_subscriptions where user_id = uid;
  delete from public.foods where user_id = uid;
  delete from public.daily_muscles where user_id = uid;
  delete from public.daily_satisfaction where user_id = uid;
  delete from public.statue_starts where user_id = uid;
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

do $$
declare f text;
begin
  foreach f in array array[
    'public.block_user(uuid)',
    'public.peek_gym(text)',
    'public.join_gym(text)',
    'public.delete_my_account()'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';
