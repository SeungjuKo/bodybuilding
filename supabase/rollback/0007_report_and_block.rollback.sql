-- 0007_report_and_block.rollback.sql — 0007 되돌리기
-- 주의: supabase/migrations/ 가 아닌 supabase/rollback/ 에 보관합니다.
-- 순서: 정책/기존 함수 복원(0002·0004) -> 새 함수/트리거 제거 -> 새 테이블 제거

-- ── 1. 기존 정책 복원 (0002 기준) ───────────────────
drop policy if exists comments_read on public.comments;
create policy comments_read on public.comments for select to authenticated
  using (owner_id = (select auth.uid()) or author_id = (select auth.uid()) or public.can_view(owner_id));

drop policy if exists comments_insert on public.comments;
create policy comments_insert on public.comments for insert to authenticated
  with check (author_id = (select auth.uid()) and (owner_id = (select auth.uid()) or public.can_comment(owner_id)));

-- ── 2. 기존 함수 복원 (0002 · 0004 기준) ────────────
create or replace function public.can_view(p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shares where owner_id = p_owner and viewer_id = auth.uid());
$$;

create or replace function public.can_comment(p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shares where owner_id = p_owner and viewer_id = auth.uid() and can_comment);
$$;

create or replace function public.peek_share_invite(p_token text)
returns table (owner_name text, can_comment boolean, expired boolean, is_self boolean)
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(p.display_name, ''), '이름 없음'), i.can_comment, i.expires_at < now(), i.owner_id = auth.uid()
  from public.share_invites i left join public.profiles p on p.user_id = i.owner_id
  where i.token = p_token and auth.uid() is not null;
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
    select m.user_id, coalesce(nullif(p.display_name, ''), '이름 없음'), m.joined_at, g.owner_id = m.user_id
    from public.group_members m
    join public.groups g on g.id = m.group_id
    left join public.profiles p on p.user_id = m.user_id
    where m.group_id = p_group
    order by m.joined_at;
end $$;

create or replace function public.group_leaderboard(p_group uuid, p_from date, p_to date)
returns table (user_id uuid, display_name text, food_days integer, workout_days integer, weigh_days integer, cardio_kcal bigint, mileage numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_group_member(p_group) then raise exception 'not_a_member'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'invalid range'; end if;
  return query
  with m as (
    select gm.user_id, coalesce(nullif(p.display_name, ''), '이름 없음') as display_name,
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

do $$
declare f text;
begin
  foreach f in array array[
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

-- ── 3. 0007 추가 함수 · 트리거 · 테이블 제거 ─────────
drop function if exists public.report_comment(uuid, text, text);
drop function if exists public.block_user(uuid);
drop function if exists public.unblock_user(uuid);
drop function if exists public.my_blocks();
drop function if exists public.is_blocked_between(uuid, uuid);

drop trigger if exists user_blocks_cut_shares on public.user_blocks;
drop function if exists public.handle_user_block_shares();

drop table if exists public.comment_reports;
drop table if exists public.user_blocks;

notify pgrst, 'reload schema';
