-- 0012_hardening.sql 변경을 0011 상태로 되돌린다 (2회 실행 안전).
begin;

drop table if exists public.group_invite_attempts;
drop function if exists public.shared_profile(uuid);

-- 0002_multi_user.sql 정의와 권한으로 복원
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth_secret text, p_user_agent text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into push_subscriptions (user_id, endpoint, p256dh, auth_secret, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth_secret, left(p_user_agent, 400))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth_secret = excluded.auth_secret,
        user_agent = excluded.user_agent, created_at = now();
end $$;

create or replace function public.peek_group(p_code text)
returns table (group_id uuid, name text, member_count integer, already_member boolean)
language sql stable security definer set search_path = public as $$
  select g.id, g.name, (select count(*)::int from group_members m where m.group_id = g.id), is_group_member(g.id)
  from groups g where g.invite_code = p_code and auth.uid() is not null;
$$;

create or replace function public.join_group(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare gid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select id into gid from groups where invite_code = p_code;
  if gid is null then raise exception 'group_not_found'; end if;
  if (select count(*) from group_members where group_id = gid) >= 50 then raise exception 'group_full'; end if;
  insert into group_members (group_id, user_id) values (gid, auth.uid()) on conflict do nothing;
  return gid;
end $$;

-- 0011_statue_start.sql 정의와 권한으로 복원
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
    'public.save_push_subscription(text, text, text, text)',
    'public.peek_group(text)',
    'public.join_group(text)',
    'public.delete_my_account()'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';
