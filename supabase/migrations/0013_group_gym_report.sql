-- 0013_group_gym_report.sql — 헬스장·기구·그룹 신고 · 주인/방장 차단 시 자동 탈퇴 및 초대 차단
--  · public.content_reports (직접 읽기·쓰기 전면 차단, 함수로만 적재)
--  · content_report_ready, report_gym, report_gym_machine, report_group, block_gym_owner
--  · block_user / handle_user_block_shares (주인/방장 차단 시 헬스장·그룹 자동 탈퇴)
--  · peek_gym / join_gym (차단 관계 비회원에게 초대 코드 존재 은닉 및 재가입 차단)
--  · delete_my_account (0012 기준 + content_reports 정리)
begin;

-- ── 1. 헬스장·기구·그룹 신고 표 (직접 접근 전면 차단) ─────
create table if not exists public.content_reports (
  id uuid primary key default gen_random_uuid(),
  target_type text not null check (target_type in ('gym', 'gym_machine', 'group')),
  target_id uuid not null,
  gym_id uuid,
  group_id uuid,
  reported_user_id uuid not null references auth.users(id) on delete cascade,
  reporter_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  reason text not null check (reason in ('spam', 'harassment', 'hate', 'sexual', 'self_harm', 'other')),
  detail text not null default '' check (char_length(detail) <= 500),
  target_title text not null default '' check (char_length(target_title) <= 200),
  target_body text not null default '' check (char_length(target_body) <= 2500),
  created_at timestamptz not null default now(),
  check (reporter_id <> reported_user_id)
);

create unique index if not exists content_reports_reporter_target_uniq
  on public.content_reports (reporter_id, target_type, target_id);
create index if not exists content_reports_reporter_created_idx
  on public.content_reports (reporter_id, created_at desc);
create index if not exists content_reports_reported_user_idx
  on public.content_reports (reported_user_id);

alter table public.content_reports enable row level security;
revoke all on public.content_reports from public, anon, authenticated;

-- ── 2. 0013 기능 준비 여부 확인 함수 ───────────────────────
create or replace function public.content_report_ready()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null;
$$;

revoke execute on function public.content_report_ready() from public, anon;
grant execute on function public.content_report_ready() to authenticated;

-- ── 3. 신고 내부 저장 함수 (중복 1건 통합 · 하루 10건 제한) ─
create or replace function public._submit_content_report(
  p_target_type text,
  p_target_id uuid,
  p_gym_id uuid,
  p_group_id uuid,
  p_reported_user_id uuid,
  p_reason text,
  p_detail text,
  p_title text,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_detail text := trim(coalesce(p_detail, ''));
  v_existing_id uuid;
  v_daily_count integer;
  v_id uuid;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  if p_reason is null or p_reason not in ('spam', 'harassment', 'hate', 'sexual', 'self_harm', 'other') then
    raise exception 'invalid_reason';
  end if;

  if char_length(v_detail) > 500 then
    raise exception 'detail_too_long';
  end if;

  if p_reported_user_id = uid then
    raise exception 'cannot_report_self';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('content_report:' || uid::text, 0));

  select r.id into v_existing_id
  from public.content_reports r
  where r.reporter_id = uid
    and r.target_type = p_target_type
    and r.target_id = p_target_id;

  if v_existing_id is not null then
    return v_existing_id;
  end if;

  select count(*)::int into v_daily_count
  from public.content_reports r
  where r.reporter_id = uid
    and r.created_at >= now() - interval '1 day';

  if v_daily_count >= 10 then
    raise exception 'report_rate_limited';
  end if;

  insert into public.content_reports (
    target_type,
    target_id,
    gym_id,
    group_id,
    reported_user_id,
    reporter_id,
    reason,
    detail,
    target_title,
    target_body
  ) values (
    p_target_type,
    p_target_id,
    p_gym_id,
    p_group_id,
    p_reported_user_id,
    uid,
    p_reason,
    v_detail,
    left(coalesce(p_title, ''), 200),
    left(coalesce(p_body, ''), 2500)
  )
  on conflict (reporter_id, target_type, target_id) do nothing
  returning id into v_id;

  if v_id is null then
    select r.id into v_id
    from public.content_reports r
    where r.reporter_id = uid
      and r.target_type = p_target_type
      and r.target_id = p_target_id;
  end if;

  return v_id;
end $$;

revoke execute on function public._submit_content_report(text, uuid, uuid, uuid, uuid, text, text, text, text)
  from public, anon, authenticated;

-- ── 4. 헬스장 · 기구 · 그룹 신고 함수 ──────────────────────
create or replace function public.report_gym(
  p_gym_id uuid,
  p_reason text,
  p_detail text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_detail text := trim(coalesce(p_detail, ''));
  v_owner_id uuid;
  v_name text;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  if p_reason is null or p_reason not in ('spam', 'harassment', 'hate', 'sexual', 'self_harm', 'other') then
    raise exception 'invalid_reason';
  end if;

  if char_length(v_detail) > 500 then
    raise exception 'detail_too_long';
  end if;

  select g.owner_id, g.name
  into v_owner_id, v_name
  from public.gyms g
  where g.id = p_gym_id;

  if not found or not public.is_gym_member(p_gym_id) then
    raise exception 'gym_not_found';
  end if;

  if v_owner_id = uid then
    raise exception 'cannot_report_self';
  end if;

  return public._submit_content_report(
    'gym',
    p_gym_id,
    p_gym_id,
    null,
    v_owner_id,
    p_reason,
    v_detail,
    v_name,
    ''
  );
end $$;

create or replace function public.report_gym_machine(
  p_machine_id uuid,
  p_reason text,
  p_detail text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_detail text := trim(coalesce(p_detail, ''));
  v_gym_id uuid;
  v_owner_id uuid;
  v_name text;
  v_label text;
  v_guide text;
  v_body text;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  if p_reason is null or p_reason not in ('spam', 'harassment', 'hate', 'sexual', 'self_harm', 'other') then
    raise exception 'invalid_reason';
  end if;

  if char_length(v_detail) > 500 then
    raise exception 'detail_too_long';
  end if;

  select m.gym_id, g.owner_id, m.name, m.label, m.guide
  into v_gym_id, v_owner_id, v_name, v_label, v_guide
  from public.gym_machines m
  join public.gyms g on g.id = m.gym_id
  where m.id = p_machine_id;

  if not found or not public.is_gym_member(v_gym_id) then
    raise exception 'gym_machine_not_found';
  end if;

  if v_owner_id = uid then
    raise exception 'cannot_report_self';
  end if;

  v_body := concat_ws(E'\n', nullif(v_label, ''), nullif(v_guide, ''));

  return public._submit_content_report(
    'gym_machine',
    p_machine_id,
    v_gym_id,
    null,
    v_owner_id,
    p_reason,
    v_detail,
    v_name,
    v_body
  );
end $$;

create or replace function public.report_group(
  p_group_id uuid,
  p_reason text,
  p_detail text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_detail text := trim(coalesce(p_detail, ''));
  v_owner_id uuid;
  v_name text;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  if p_reason is null or p_reason not in ('spam', 'harassment', 'hate', 'sexual', 'self_harm', 'other') then
    raise exception 'invalid_reason';
  end if;

  if char_length(v_detail) > 500 then
    raise exception 'detail_too_long';
  end if;

  select g.owner_id, g.name
  into v_owner_id, v_name
  from public.groups g
  where g.id = p_group_id;

  if not found or not public.is_group_member(p_group_id) then
    raise exception 'group_not_found';
  end if;

  if v_owner_id = uid then
    raise exception 'cannot_report_self';
  end if;

  return public._submit_content_report(
    'group',
    p_group_id,
    null,
    p_group_id,
    v_owner_id,
    p_reason,
    v_detail,
    v_name,
    ''
  );
end $$;

revoke execute on function public.report_gym(uuid, text, text),
  public.report_gym_machine(uuid, text, text),
  public.report_group(uuid, text, text) from public, anon;
grant execute on function public.report_gym(uuid, text, text),
  public.report_gym_machine(uuid, text, text),
  public.report_group(uuid, text, text) to authenticated;

-- ── 5. 주인/방장 차단 시 헬스장·그룹 자동 탈퇴 ───────────
create or replace function public.handle_user_block_shares()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.shares
  where (owner_id = new.blocker_id and viewer_id = new.blocked_id)
     or (owner_id = new.blocked_id and viewer_id = new.blocker_id);

  delete from public.gym_members gm
  using public.gyms g
  where gm.gym_id = g.id
    and gm.user_id = new.blocker_id
    and g.owner_id = new.blocked_id;

  delete from public.group_members gm
  using public.groups g
  where gm.group_id = g.id
    and gm.user_id = new.blocker_id
    and g.owner_id = new.blocked_id;

  return new;
end $$;

revoke all on function public.handle_user_block_shares() from public, anon, authenticated;

create or replace function public.block_user(p_target uuid)
returns void
language plpgsql
security definer
set search_path = ''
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

  delete from public.gym_members gm
  using public.gyms g
  where gm.gym_id = g.id
    and gm.user_id = uid
    and g.owner_id = p_target;

  delete from public.group_members gm
  using public.groups g
  where gm.group_id = g.id
    and gm.user_id = uid
    and g.owner_id = p_target;
end $$;

-- 헬스장 회원이 주인 ID를 알지 못해도 주인을 차단하고 나갈 수 있는 함수
create or replace function public.block_gym_owner(p_gym_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_owner_id uuid;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  if p_gym_id is null or not public.is_gym_member(p_gym_id) then
    raise exception 'gym_not_found';
  end if;

  select g.owner_id into v_owner_id
  from public.gyms g
  where g.id = p_gym_id;

  if v_owner_id is null then
    raise exception 'gym_not_found';
  end if;

  if v_owner_id = uid then
    raise exception 'cannot_block_self';
  end if;

  insert into public.user_blocks (blocker_id, blocked_id)
  values (uid, v_owner_id)
  on conflict (blocker_id, blocked_id) do nothing;

  delete from public.shares
  where (owner_id = uid and viewer_id = v_owner_id)
     or (owner_id = v_owner_id and viewer_id = uid);

  delete from public.gym_members gm
  using public.gyms g
  where gm.gym_id = g.id
    and gm.user_id = uid
    and g.owner_id = v_owner_id;

  delete from public.group_members gm
  using public.groups g
  where gm.group_id = g.id
    and gm.user_id = uid
    and g.owner_id = v_owner_id;
end $$;

revoke execute on function public.block_user(uuid), public.block_gym_owner(uuid) from public, anon;
grant execute on function public.block_user(uuid), public.block_gym_owner(uuid) to authenticated;

-- ── 6. 헬스장 초대 확인 · 가입 강화 (차단 은닉 및 재가입 차단) ──
create or replace function public.peek_gym(p_code text)
returns table (name text, machine_count integer, already_member boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  v_gym_id uuid;
  v_name text;
  v_owner_id uuid;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  select g.id, g.name, g.owner_id
  into v_gym_id, v_name, v_owner_id
  from public.gyms g
  where g.invite_code = p_code;

  if not found or (not public.is_gym_member(v_gym_id) and public.is_blocked_between(uid, v_owner_id)) then
    return;
  end if;

  return query
    select
      v_name,
      (select count(*)::int from public.gym_machines m where m.gym_id = v_gym_id),
      public.is_gym_member(v_gym_id);
end $$;

create or replace function public.join_gym(p_code text) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  gid uuid;
  v_owner_id uuid;
begin
  if uid is null then raise exception 'not authenticated'; end if;

  -- 헬스장 행을 잠가 코드 교체와 가입을 직렬화한다.
  select g.id, g.owner_id
  into gid, v_owner_id
  from public.gyms g
  where g.invite_code = p_code
  for update;

  if gid is null or (not public.is_gym_member(gid) and public.is_blocked_between(uid, v_owner_id)) then
    raise exception 'gym_not_found';
  end if;

  if public.is_gym_member(gid) then return gid; end if;

  if (select count(*) from public.gym_members where gym_id = gid) >= 500 then
    raise exception 'gym_member_limit';
  end if;

  insert into public.gym_members (gym_id, user_id) values (gid, uid) on conflict do nothing;
  return gid;
end $$;

revoke execute on function public.peek_gym(text), public.join_gym(text) from public, anon;
grant execute on function public.peek_gym(text), public.join_gym(text) to authenticated;

-- ── 7. 회원 탈퇴 보강 (0012 기준 + content_reports 정리) ──
create or replace function public.delete_my_account() returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not authenticated'; end if;
  delete from public.machine_photo_viewers where user_id = uid;
  delete from public.content_reports where reporter_id = uid or reported_user_id = uid;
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
