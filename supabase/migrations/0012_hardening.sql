-- 0012_hardening.sql — 푸시 구독 탈취 방지 · 그룹 초대 실패 제한 및 차단 은닉 · 공유 프로필 최소화 · search_path 고정
begin;

-- ── 1. 푸시 구독 저장 강화 ─────────────────────────────
create or replace function public.save_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth_secret text,
  p_user_agent text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  existing public.push_subscriptions;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  if p_endpoint is null
     or left(p_endpoint, 8) <> 'https://'
     or char_length(p_endpoint) <= 8
     or char_length(p_endpoint) > 2048 then
    raise exception 'invalid_push_endpoint';
  end if;

  if nullif(p_p256dh, '') is null or nullif(p_auth_secret, '') is null then
    raise exception 'invalid_push_keys';
  end if;

  loop
    select * into existing
    from public.push_subscriptions
    where endpoint = p_endpoint
    for update;

    if found then
      if existing.user_id = uid then
        update public.push_subscriptions
        set p256dh = p_p256dh,
            auth_secret = p_auth_secret,
            user_agent = left(p_user_agent, 400),
            created_at = now()
        where id = existing.id;
        return;
      elsif existing.p256dh = p_p256dh and existing.auth_secret = p_auth_secret then
        update public.push_subscriptions
        set user_id = uid,
            user_agent = left(p_user_agent, 400),
            created_at = now()
        where id = existing.id;
        return;
      else
        raise exception 'push_subscription_conflict';
      end if;
    end if;

    begin
      insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_secret, user_agent)
      values (uid, p_endpoint, p_p256dh, p_auth_secret, left(p_user_agent, 400));
      return;
    exception when unique_violation then
      -- 동시 삽입 충돌 시 잠금 재조회로 소유권·키를 검증한다.
    end;
  end loop;
end $$;

revoke execute on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

-- ── 2. 그룹 초대 실패 추적 표 (직접 접근 전면 차단) ───────
create table if not exists public.group_invite_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index if not exists group_invite_attempts_user_attempted_idx
  on public.group_invite_attempts (user_id, attempted_at desc);

alter table public.group_invite_attempts enable row level security;
revoke all on public.group_invite_attempts from public, anon, authenticated;

-- ── 3. 그룹 초대 확인 · 가입 강화 (차단 은닉 + 실패 제한) ──
create or replace function public.peek_group(p_code text)
returns table (group_id uuid, name text, member_count integer, already_member boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  fail_count integer;
  v_group_id uuid;
  v_name text;
  v_owner_id uuid;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('group_invite_attempt:' || uid::text, 0));

  select count(*)::int into fail_count
  from public.group_invite_attempts
  where user_id = uid
    and attempted_at >= now() - interval '10 minutes';

  if fail_count >= 20 then
    raise exception 'group_rate_limited';
  end if;

  select g.id, g.name, g.owner_id
  into v_group_id, v_name, v_owner_id
  from public.groups g
  where g.invite_code = p_code;

  if not found or (not public.is_group_member(v_group_id) and public.is_blocked_between(uid, v_owner_id)) then
    delete from public.group_invite_attempts
    where user_id = uid
      and attempted_at < now() - interval '10 minutes';
    insert into public.group_invite_attempts (user_id)
    values (uid);
    return;
  end if;

  return query
    select
      v_group_id,
      v_name,
      (select count(*)::int from public.group_members m where m.group_id = v_group_id),
      public.is_group_member(v_group_id);
end $$;

revoke execute on function public.peek_group(text) from public, anon;
grant execute on function public.peek_group(text) to authenticated;

create or replace function public.join_group(p_code text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  fail_count integer;
  gid uuid;
  owner_uid uuid;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('group_invite_attempt:' || uid::text, 0));

  select count(*)::int into fail_count
  from public.group_invite_attempts
  where user_id = uid
    and attempted_at >= now() - interval '10 minutes';

  if fail_count >= 20 then
    raise exception 'group_rate_limited';
  end if;

  select g.id, g.owner_id
  into gid, owner_uid
  from public.groups g
  where g.invite_code = p_code
  for update;

  if gid is null or (not public.is_group_member(gid) and public.is_blocked_between(uid, owner_uid)) then
    delete from public.group_invite_attempts
    where user_id = uid
      and attempted_at < now() - interval '10 minutes';
    insert into public.group_invite_attempts (user_id)
    values (uid);
    return null;
  end if;

  if public.is_group_member(gid) then
    return gid;
  end if;

  if (select count(*) from public.group_members where group_id = gid) >= 50 then
    raise exception 'group_full';
  end if;

  insert into public.group_members (group_id, user_id)
  values (gid, uid)
  on conflict do nothing;

  return gid;
end $$;

revoke execute on function public.join_group(text) from public, anon;
grant execute on function public.join_group(text) to authenticated;

-- ── 4. 공유 프로필 최소 열람 (표시 이름 · 시간대만) ──────
create or replace function public.shared_profile(p_owner uuid)
returns table (display_name text, time_zone text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.display_name, p.time_zone
  from public.profiles p
  where p.user_id = p_owner
    and auth.uid() is not null
    and public.can_view(p_owner);
$$;

revoke execute on function public.shared_profile(uuid) from public, anon;
grant execute on function public.shared_profile(uuid) to authenticated;

-- ── 5. 회원 탈퇴 보강 (0011 기준 + group_invite_attempts 정리 + search_path = '') ──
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

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

commit;

notify pgrst, 'reload schema';
