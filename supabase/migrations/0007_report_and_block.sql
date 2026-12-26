-- 0007_report_and_block.sql — 댓글 신고 · 사용자 차단
--  · public.comment_reports (댓글 신고 내역, 신고 본인만 조회 가능)
--  · public.user_blocks (사용자 차단, 차단 즉시 shares 양방향 해제)
--  · report_comment, is_blocked_between, block_user, unblock_user, my_blocks
--  · can_view, can_comment, comments RLS, peek_share_invite, accept_share_invite,
--    group_member_list, group_leaderboard(0004 기준), delete_my_account 보강
-- 0006_food_eaten_at.sql 다음에 실행하세요. 다시 실행해도 100% 안전합니다.

-- ── 댓글 신고 ───────────────────────────────────────
create table if not exists public.comment_reports (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid references public.comments(id) on delete set null,
  comment_owner_id uuid not null references auth.users(id) on delete cascade,
  reported_user_id uuid not null references auth.users(id) on delete cascade,
  reporter_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  reason text not null check (reason in ('spam', 'harassment', 'hate', 'sexual', 'self_harm', 'other')),
  detail text not null default '' check (length(detail) <= 500),
  comment_excerpt text not null default '' check (length(comment_excerpt) <= 1000),
  created_at timestamptz not null default now(),
  check (reporter_id <> reported_user_id)
);

create unique index if not exists comment_reports_reporter_comment_uniq
  on public.comment_reports (reporter_id, comment_id)
  where comment_id is not null;
create index if not exists comment_reports_comment_id_idx
  on public.comment_reports (comment_id)
  where comment_id is not null;
create index if not exists comment_reports_reported_user_idx
  on public.comment_reports (reported_user_id);
create index if not exists comment_reports_comment_owner_idx
  on public.comment_reports (comment_owner_id);

alter table public.comment_reports enable row level security;

drop policy if exists comment_reports_select_own on public.comment_reports;
create policy comment_reports_select_own on public.comment_reports
  for select to authenticated
  using (reporter_id = (select auth.uid()));

revoke all on public.comment_reports from public, anon, authenticated;
grant select on public.comment_reports to authenticated;

-- ── 사용자 차단 ─────────────────────────────────────
create table if not exists public.user_blocks (
  blocker_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create index if not exists user_blocks_blocked_blocker_idx
  on public.user_blocks (blocked_id, blocker_id);

alter table public.user_blocks enable row level security;

drop policy if exists user_blocks_select_own on public.user_blocks;
create policy user_blocks_select_own on public.user_blocks
  for select to authenticated
  using (blocker_id = (select auth.uid()));

drop policy if exists user_blocks_insert_own on public.user_blocks;
create policy user_blocks_insert_own on public.user_blocks
  for insert to authenticated
  with check (blocker_id = (select auth.uid()));

drop policy if exists user_blocks_delete_own on public.user_blocks;
create policy user_blocks_delete_own on public.user_blocks
  for delete to authenticated
  using (blocker_id = (select auth.uid()));

revoke all on public.user_blocks from public, anon, authenticated;
grant select, insert, delete on public.user_blocks to authenticated;

-- 차단 생성 즉시 양방향 공유 끊기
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

drop trigger if exists user_blocks_cut_shares on public.user_blocks;
create trigger user_blocks_cut_shares
  after insert on public.user_blocks
  for each row
  execute function public.handle_user_block_shares();

-- ── 차단 / 신고 함수 ────────────────────────────────
-- 양방향 차단 여부 (authenticated 역할은 본인이 포함된 쌍만 조회 가능)
create or replace function public.is_blocked_between(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    p_a is not null
    and p_b is not null
    and (
      coalesce(current_setting('role', true), '') <> 'authenticated'
      or p_a = auth.uid()
      or p_b = auth.uid()
    )
    and exists (
      select 1
      from public.user_blocks b
      where (b.blocker_id = p_a and b.blocked_id = p_b)
         or (b.blocker_id = p_b and b.blocked_id = p_a)
    );
$$;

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

create or replace function public.unblock_user(p_target uuid)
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

  delete from public.user_blocks
  where blocker_id = uid and blocked_id = p_target;
end $$;

create or replace function public.my_blocks()
returns table (blocked_id uuid, display_name text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  return query
    select b.blocked_id,
           coalesce(nullif(p.display_name, ''), '이름 없음'),
           b.created_at
    from public.user_blocks b
    left join public.profiles p on p.user_id = b.blocked_id
    where b.blocker_id = uid
    order by b.created_at desc;
end $$;

-- ── 기존 공유 · 댓글 · 초대 · 그룹 · 탈퇴 보강 ────────
create or replace function public.can_view(p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select
    auth.uid() is not null
    and exists (
      select 1 from public.shares
      where owner_id = p_owner and viewer_id = auth.uid()
    )
    and not public.is_blocked_between(auth.uid(), p_owner);
$$;

create or replace function public.can_comment(p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select
    auth.uid() is not null
    and exists (
      select 1 from public.shares
      where owner_id = p_owner and viewer_id = auth.uid() and can_comment
    )
    and not public.is_blocked_between(auth.uid(), p_owner);
$$;

drop policy if exists comments_read on public.comments;
create policy comments_read on public.comments for select to authenticated
  using (
    (
      owner_id = (select auth.uid())
      or author_id = (select auth.uid())
      or public.can_view(owner_id)
    )
    and not public.is_blocked_between((select auth.uid()), author_id)
    and not public.is_blocked_between((select auth.uid()), owner_id)
  );

drop policy if exists comments_insert on public.comments;
create policy comments_insert on public.comments for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and (owner_id = (select auth.uid()) or public.can_comment(owner_id))
    and not public.is_blocked_between((select auth.uid()), owner_id)
  );

create or replace function public.report_comment(
  p_comment_id uuid,
  p_reason text,
  p_detail text default ''
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  c public.comments;
  v_detail text := trim(coalesce(p_detail, ''));
  v_id uuid;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  if p_reason is null or p_reason not in ('spam', 'harassment', 'hate', 'sexual', 'self_harm', 'other') then
    raise exception 'invalid_reason';
  end if;

  if length(v_detail) > 500 then
    raise exception 'detail_too_long';
  end if;

  select * into c from public.comments where id = p_comment_id;
  if c.id is null then
    raise exception 'comment_not_found';
  end if;

  if c.author_id = uid then
    raise exception 'cannot_report_self';
  end if;

  if not (
    (c.owner_id = uid or public.can_view(c.owner_id))
    and not public.is_blocked_between(uid, c.author_id)
    and not public.is_blocked_between(uid, c.owner_id)
  ) then
    raise exception 'comment_not_found';
  end if;

  if exists (
    select 1 from public.comment_reports
    where reporter_id = uid and comment_id = p_comment_id
  ) then
    raise exception 'already_reported';
  end if;

  begin
    insert into public.comment_reports (
      comment_id,
      comment_owner_id,
      reported_user_id,
      reporter_id,
      reason,
      detail,
      comment_excerpt
    ) values (
      c.id,
      c.owner_id,
      c.author_id,
      uid,
      p_reason,
      v_detail,
      left(c.body, 1000)
    )
    returning id into v_id;
  exception when unique_violation then
    raise exception 'already_reported';
  end;

  return v_id;
end $$;

create or replace function public.peek_share_invite(p_token text)
returns table (owner_name text, can_comment boolean, expired boolean, is_self boolean)
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(p.display_name, ''), '이름 없음'), i.can_comment, i.expires_at < now(), i.owner_id = auth.uid()
  from public.share_invites i left join public.profiles p on p.user_id = i.owner_id
  where i.token = p_token
    and auth.uid() is not null
    and not public.is_blocked_between(i.owner_id, auth.uid());
$$;

create or replace function public.accept_share_invite(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare inv public.share_invites;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select * into inv from public.share_invites where token = p_token for update;
  if inv.token is null then raise exception 'invite_not_found'; end if;
  if inv.expires_at < now() then raise exception 'invite_expired'; end if;
  if inv.owner_id = auth.uid() then raise exception 'invite_self'; end if;
  if public.is_blocked_between(inv.owner_id, auth.uid()) then raise exception 'blocked_user'; end if;
  insert into public.shares (owner_id, viewer_id, can_comment) values (inv.owner_id, auth.uid(), inv.can_comment)
    on conflict (owner_id, viewer_id) do update set can_comment = excluded.can_comment;
  delete from public.share_invites where token = p_token;
  return inv.owner_id;
end $$;

create or replace function public.group_member_list(p_group uuid)
returns table (user_id uuid, display_name text, joined_at timestamptz, is_owner boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_group_member(p_group) then raise exception 'not_a_member'; end if;
  return query
    select m.user_id,
           case
             when exists (
               select 1 from public.user_blocks b
               where b.blocker_id = auth.uid() and b.blocked_id = m.user_id
             ) then '차단한 사용자'
             else coalesce(nullif(p.display_name, ''), '이름 없음')
           end,
           m.joined_at,
           g.owner_id = m.user_id
    from public.group_members m
    join public.groups g on g.id = m.group_id
    left join public.profiles p on p.user_id = m.user_id
    where m.group_id = p_group
    order by m.joined_at;
end $$;

-- 0004_muscle_subparts.sql 의 dm.muscle_code <> 'rest' 최신 본문 기준 유지 + 차단한 사람 이름 가리기
create or replace function public.group_leaderboard(p_group uuid, p_from date, p_to date)
returns table (user_id uuid, display_name text, food_days integer, workout_days integer, weigh_days integer, cardio_kcal bigint, mileage numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_group_member(p_group) then raise exception 'not_a_member'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'invalid range'; end if;
  return query
  with m as (
    select gm.user_id,
           case
             when exists (
               select 1 from public.user_blocks b
               where b.blocker_id = auth.uid() and b.blocked_id = gm.user_id
             ) then '차단한 사용자'
             else coalesce(nullif(p.display_name, ''), '이름 없음')
           end as display_name,
           (now() at time zone coalesce(p.time_zone, 'Asia/Seoul'))::date as today
    from public.group_members gm left join public.profiles p on p.user_id = gm.user_id
    where gm.group_id = p_group
  ),
  days as (
    select m.user_id, d.id as daily_id, d.local_date, d.measured_kg, d.cardio_kcal, d.legacy_kcal
    from m join public.daily_logs d on d.user_id = m.user_id
    where d.local_date between p_from and least(p_to, m.today)
  ),
  food as (
    select f.daily_id, sum(f.kcal) as kcal from public.foods f join days on days.daily_id = f.daily_id group by f.daily_id
  ),
  worked as (
    select distinct dm.daily_id from public.daily_muscles dm join days on days.daily_id = dm.daily_id
    where dm.muscle_code <> 'rest'
  ),
  per_day as (
    select days.user_id, days.local_date, days.measured_kg, days.cardio_kcal,
           coalesce(food.kcal, days.legacy_kcal) as kcal,
           food.kcal is not null as has_food,
           worked.daily_id is not null as did_work,
           g.goal_type, g.kcal_budget,
           (g.id is not null and days.local_date >= g.stats_start) as in_stats
    from days
    left join food on food.daily_id = days.daily_id
    left join worked on worked.daily_id = days.daily_id
    left join public.goals g on g.user_id = days.user_id and days.local_date between g.link_start and g.end_date
  )
  select m.user_id, m.display_name,
    (count(*) filter (where pd.has_food))::int,
    (count(*) filter (where pd.did_work))::int,
    (count(*) filter (where pd.measured_kg is not null))::int,
    coalesce(sum(pd.cardio_kcal), 0)::bigint,
    coalesce(sum(case when pd.in_stats and pd.kcal is not null then
      case pd.goal_type
        when 'bulk' then pd.kcal - pd.cardio_kcal - pd.kcal_budget
        when 'maintain' then -abs(pd.kcal_budget - pd.kcal + pd.cardio_kcal)
        else pd.kcal_budget - pd.kcal + pd.cardio_kcal
      end end), 0)
  from m left join per_day pd on pd.user_id = m.user_id
  group by m.user_id, m.display_name;
end $$;

create or replace function public.delete_my_account() returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not authenticated'; end if;
  delete from public.comment_reports where reporter_id = uid or reported_user_id = uid or comment_owner_id = uid;
  delete from public.user_blocks where blocker_id = uid or blocked_id = uid;
  delete from public.comments where owner_id = uid or author_id = uid;
  delete from public.shares where owner_id = uid or viewer_id = uid;
  delete from public.share_invites where owner_id = uid;
  delete from public.groups where owner_id = uid;
  delete from public.group_members where user_id = uid;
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

-- ── 실행 권한 ───────────────────────────────────────
revoke all on function public.handle_user_block_shares() from public, anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'public.is_blocked_between(uuid, uuid)',
    'public.block_user(uuid)',
    'public.unblock_user(uuid)',
    'public.my_blocks()',
    'public.report_comment(uuid, text, text)',
    'public.can_view(uuid)',
    'public.can_comment(uuid)',
    'public.peek_share_invite(text)',
    'public.accept_share_invite(text)',
    'public.group_member_list(uuid)',
    'public.group_leaderboard(uuid, date, date)',
    'public.delete_my_account()'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
