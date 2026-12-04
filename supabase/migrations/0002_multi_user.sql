-- 0002_multi_user.sql — 여러 사용자 지원
--  · 목표 유형(감량·유지·증량)과 체중 경로 방식
--  · 날짜 제목·목표 체중·목표 연결을 계산값으로 전환 (예외값만 저장)
--  · 프로필(표시 이름·시간대·개인정보 동의·알림 시각), 즐겨찾는 음식
--  · 기록 공유(초대 링크)·코멘트, 그룹 챌린지 순위
--  · 알림 구독, 앱 오류 기록, 회원 탈퇴, 변경분 동기화용 updated_at
-- 0001_init.sql 다음에 Supabase SQL Editor에서 한 번만 실행하세요.

-- ── 목표 ───────────────────────────────────────────
alter table goals
  add column goal_type text not null default 'cut' check (goal_type in ('cut', 'maintain', 'bulk')),
  add column path_mode text not null default 'daily_delta' check (path_mode in ('daily_delta', 'reach_target'));

-- ── 일일 기록: 제목·목표 체중·목표 연결은 이제 계산값 ──
drop policy if exists own on daily_logs;
alter table daily_logs drop column goal_id;
alter table daily_logs rename column title to title_override;
alter table daily_logs rename column target_tenths to target_override_tenths;
alter table daily_logs
  alter column title_override drop not null,
  alter column target_override_tenths drop not null;
-- 지금까지 값은 모두 자동 생성값이므로 비운다 (이후 예외값만 저장)
update daily_logs set title_override = null, target_override_tenths = null;
create policy own on daily_logs for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from weeks w where w.id = week_id and w.user_id = (select auth.uid()))
  );

-- ── 변경분 동기화 ──────────────────────────────────
alter table weeks add column updated_at timestamptz not null default now();
alter table daily_muscles add column updated_at timestamptz not null default now();
alter table exercises add column updated_at timestamptz not null default now();
alter table top_sets add column updated_at timestamptz not null default now();
create trigger weeks_touch before update on weeks for each row execute function touch_updated_at();
create trigger daily_muscles_touch before update on daily_muscles for each row execute function touch_updated_at();
create trigger exercises_touch before update on exercises for each row execute function touch_updated_at();
create trigger top_sets_touch before update on top_sets for each row execute function touch_updated_at();
create index foods_user_updated on foods (user_id, updated_at);
create index daily_logs_user_updated on daily_logs (user_id, updated_at);

-- ── 프로필 ─────────────────────────────────────────
create table profiles (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  display_name text not null default '' check (length(display_name) <= 30),
  time_zone text not null default 'Asia/Seoul',
  privacy_accepted_at timestamptz,
  reminder_weight_hour smallint check (reminder_weight_hour between 0 and 23),
  reminder_food_hour smallint check (reminder_food_hour between 0 and 23),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function validate_time_zone() returns trigger language plpgsql as $$
begin
  begin
    perform now() at time zone new.time_zone;
  exception when others then
    raise exception 'invalid time zone: %', new.time_zone using errcode = '22023';
  end;
  return new;
end $$;
create trigger profiles_time_zone before insert or update on profiles for each row execute function validate_time_zone();
create trigger profiles_touch before update on profiles for each row execute function touch_updated_at();

-- 로그인 사용자 시간대의 오늘
create or replace function user_today() returns date language sql stable as $$
  select (now() at time zone coalesce((select time_zone from profiles where user_id = auth.uid()), 'Asia/Seoul'))::date;
$$;

-- ── 날짜 행 준비 (제목·목표는 앱에서 계산) ─────────────
create or replace function ensure_days(p_from date, p_to date)
returns integer language plpgsql security invoker as $$
declare
  uid uuid := auth.uid();
  d date;
  wk uuid;
  n integer := 0;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'invalid range'; end if;
  for d in select generate_series(p_from, p_to, interval '1 day')::date loop
    insert into weeks (user_id, monday) values (uid, d - (extract(isodow from d)::int - 1))
      on conflict (user_id, monday) do nothing;
    select id into wk from weeks where user_id = uid and monday = d - (extract(isodow from d)::int - 1);
    insert into daily_logs (user_id, local_date, week_id) values (uid, d, wk)
      on conflict (user_id, local_date) do nothing;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;

create or replace function ensure_daily_window() returns integer language sql security invoker as $$
  select ensure_days(user_today(), user_today() + 10);
$$;

-- ── 즐겨찾는 음식 ──────────────────────────────────
create table favorite_foods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (length(trim(name)) > 0),
  kcal numeric(7,1) not null check (kcal >= 0),
  protein_g numeric(6,1) not null check (protein_g >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger favorite_foods_touch before update on favorite_foods for each row execute function touch_updated_at();

-- ── 기록 공유 ──────────────────────────────────────
create table share_invites (
  token text primary key default replace(gen_random_uuid()::text, '-', ''),
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  can_comment boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days'
);

create table shares (
  owner_id uuid not null references auth.users on delete cascade,
  viewer_id uuid not null references auth.users on delete cascade,
  can_comment boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (owner_id, viewer_id),
  check (owner_id <> viewer_id)
);
create index shares_viewer on shares (viewer_id);

create or replace function can_view(p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from shares where owner_id = p_owner and viewer_id = auth.uid());
$$;

create or replace function can_comment(p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from shares where owner_id = p_owner and viewer_id = auth.uid() and can_comment);
$$;

create or replace function peek_share_invite(p_token text)
returns table (owner_name text, can_comment boolean, expired boolean, is_self boolean)
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(p.display_name, ''), '이름 없음'), i.can_comment, i.expires_at < now(), i.owner_id = auth.uid()
  from share_invites i left join profiles p on p.user_id = i.owner_id
  where i.token = p_token and auth.uid() is not null;
$$;

create or replace function accept_share_invite(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare inv share_invites;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select * into inv from share_invites where token = p_token for update;
  if inv.token is null then raise exception 'invite_not_found'; end if;
  if inv.expires_at < now() then raise exception 'invite_expired'; end if;
  if inv.owner_id = auth.uid() then raise exception 'invite_self'; end if;
  insert into shares (owner_id, viewer_id, can_comment) values (inv.owner_id, auth.uid(), inv.can_comment)
    on conflict (owner_id, viewer_id) do update set can_comment = excluded.can_comment;
  delete from share_invites where token = p_token;
  return inv.owner_id;
end $$;

-- 나와 공유 관계인 사람들의 표시 이름
create or replace function my_peers()
returns table (user_id uuid, display_name text, i_share boolean, shares_with_me boolean, can_comment_on_me boolean, i_can_comment boolean)
language sql stable security definer set search_path = public as $$
  with rel as (
    select s.viewer_id as uid, true as i_share, false as shares_with_me, s.can_comment as can_comment_on_me, false as i_can_comment
      from shares s where s.owner_id = auth.uid()
    union all
    select s.owner_id, false, true, false, s.can_comment
      from shares s where s.viewer_id = auth.uid()
  )
  select r.uid, coalesce(nullif(max(p.display_name), ''), '이름 없음'),
         bool_or(r.i_share), bool_or(r.shares_with_me), bool_or(r.can_comment_on_me), bool_or(r.i_can_comment)
  from rel r left join profiles p on p.user_id = r.uid
  group by r.uid;
$$;

-- ── 코멘트 ─────────────────────────────────────────
create table comments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users on delete cascade,
  author_id uuid not null default auth.uid() references auth.users on delete cascade,
  author_name text not null default '',
  local_date date not null,
  body text not null check (length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index comments_owner_date on comments (owner_id, local_date);

create or replace function set_comment_author() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.author_id := auth.uid();
  select coalesce(nullif(display_name, ''), '이름 없음') into new.author_name from profiles where user_id = new.author_id;
  if new.author_name is null then new.author_name := '이름 없음'; end if;
  return new;
end $$;
create trigger comments_author before insert on comments for each row execute function set_comment_author();

-- ── 그룹 챌린지 ────────────────────────────────────
create table groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 40),
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  invite_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  created_at timestamptz not null default now()
);

create table group_members (
  group_id uuid not null references groups on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user on group_members (user_id);

create or replace function is_group_member(p_group uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where group_id = p_group and user_id = auth.uid());
$$;

create or replace function create_group(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare gid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into groups (name, owner_id) values (trim(p_name), auth.uid()) returning id into gid;
  insert into group_members (group_id, user_id) values (gid, auth.uid());
  return gid;
end $$;

create or replace function peek_group(p_code text)
returns table (group_id uuid, name text, member_count integer, already_member boolean)
language sql stable security definer set search_path = public as $$
  select g.id, g.name, (select count(*)::int from group_members m where m.group_id = g.id), is_group_member(g.id)
  from groups g where g.invite_code = p_code and auth.uid() is not null;
$$;

create or replace function join_group(p_code text) returns uuid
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

create or replace function regenerate_group_code(p_group uuid) returns text
language plpgsql security definer set search_path = public as $$
declare code text;
begin
  update groups set invite_code = substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
    where id = p_group and owner_id = auth.uid() returning invite_code into code;
  if code is null then raise exception 'not_group_owner'; end if;
  return code;
end $$;

create or replace function group_member_list(p_group uuid)
returns table (user_id uuid, display_name text, joined_at timestamptz, is_owner boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not is_group_member(p_group) then raise exception 'not_a_member'; end if;
  return query
    select m.user_id, coalesce(nullif(p.display_name, ''), '이름 없음'), m.joined_at, g.owner_id = m.user_id
    from group_members m
    join groups g on g.id = m.group_id
    left join profiles p on p.user_id = m.user_id
    where m.group_id = p_group
    order by m.joined_at;
end $$;

-- 그룹 순위: 멤버별 기록 요약만 공개 (체중·식단 상세는 공개하지 않음)
-- 마일리지 점수는 src/domain/calc.ts 의 mileageValue 와 같은 규칙 (감량: 덜 먹을수록, 증량: 더 먹을수록, 유지: 목표에 가까울수록 높음)
create or replace function group_leaderboard(p_group uuid, p_from date, p_to date)
returns table (user_id uuid, display_name text, food_days integer, workout_days integer, weigh_days integer, cardio_kcal bigint, mileage numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not is_group_member(p_group) then raise exception 'not_a_member'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'invalid range'; end if;
  return query
  with m as (
    select gm.user_id, coalesce(nullif(p.display_name, ''), '이름 없음') as display_name,
           (now() at time zone coalesce(p.time_zone, 'Asia/Seoul'))::date as today
    from group_members gm left join profiles p on p.user_id = gm.user_id
    where gm.group_id = p_group
  ),
  days as (
    select m.user_id, d.id as daily_id, d.local_date, d.measured_kg, d.cardio_kcal, d.legacy_kcal
    from m join daily_logs d on d.user_id = m.user_id
    where d.local_date between p_from and least(p_to, m.today)
  ),
  food as (
    select f.daily_id, sum(f.kcal) as kcal from foods f join days on days.daily_id = f.daily_id group by f.daily_id
  ),
  worked as (
    select distinct dm.daily_id from daily_muscles dm join days on days.daily_id = dm.daily_id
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
    left join goals g on g.user_id = days.user_id and days.local_date between g.link_start and g.end_date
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

-- ── 알림 구독 ──────────────────────────────────────
create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_secret text not null,
  user_agent text,
  created_at timestamptz not null default now()
);

-- 같은 브라우저가 다른 계정으로 다시 구독하면 소유자를 바꾼다
create or replace function save_push_subscription(p_endpoint text, p_p256dh text, p_auth_secret text, p_user_agent text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into push_subscriptions (user_id, endpoint, p256dh, auth_secret, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth_secret, left(p_user_agent, 400))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth_secret = excluded.auth_secret,
        user_agent = excluded.user_agent, created_at = now();
end $$;

-- ── 앱 오류 기록 (운영자만 대시보드에서 조회) ────────────
create table client_errors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid default auth.uid() references auth.users on delete set null,
  message text not null check (length(message) <= 2000),
  stack text check (length(stack) <= 8000),
  path text check (length(path) <= 300),
  user_agent text check (length(user_agent) <= 400),
  app_version text check (length(app_version) <= 64),
  created_at timestamptz not null default now()
);

-- ── 회원 탈퇴 ──────────────────────────────────────
create or replace function delete_my_account() returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not authenticated'; end if;
  delete from comments where owner_id = uid or author_id = uid;
  delete from shares where owner_id = uid or viewer_id = uid;
  delete from share_invites where owner_id = uid;
  delete from groups where owner_id = uid;
  delete from group_members where user_id = uid;
  delete from push_subscriptions where user_id = uid;
  delete from foods where user_id = uid;
  delete from daily_muscles where user_id = uid;
  delete from daily_logs where user_id = uid;
  delete from weeks where user_id = uid;
  delete from top_sets where user_id = uid;
  delete from exercises where user_id = uid;
  delete from goals where user_id = uid;
  delete from favorite_foods where user_id = uid;
  delete from profiles where user_id = uid;
  delete from client_errors where user_id = uid;
  begin
    delete from auth.users where id = uid;
    return 'deleted';
  exception when insufficient_privilege then
    -- 기록은 모두 지워졌고, 로그인 계정(이메일)은 운영자가 대시보드에서 삭제해야 한다
    return 'data_deleted';
  end;
end $$;

-- ── RLS ────────────────────────────────────────────
alter table profiles enable row level security;
alter table favorite_foods enable row level security;
alter table share_invites enable row level security;
alter table shares enable row level security;
alter table comments enable row level security;
alter table groups enable row level security;
alter table group_members enable row level security;
alter table push_subscriptions enable row level security;
alter table client_errors enable row level security;

create policy own on profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own on favorite_foods for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own on share_invites for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy own on push_subscriptions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy insert_own on client_errors for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy shares_read on shares for select to authenticated
  using (owner_id = (select auth.uid()) or viewer_id = (select auth.uid()));
create policy shares_update on shares for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy shares_delete on shares for delete to authenticated
  using (owner_id = (select auth.uid()) or viewer_id = (select auth.uid()));

create policy comments_read on comments for select to authenticated
  using (owner_id = (select auth.uid()) or author_id = (select auth.uid()) or can_view(owner_id));
create policy comments_insert on comments for insert to authenticated
  with check (author_id = (select auth.uid()) and (owner_id = (select auth.uid()) or can_comment(owner_id)));
create policy comments_delete on comments for delete to authenticated
  using (author_id = (select auth.uid()) or owner_id = (select auth.uid()));

create policy groups_read on groups for select to authenticated using (is_group_member(id));
create policy groups_update on groups for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy groups_delete on groups for delete to authenticated using (owner_id = (select auth.uid()));

create policy members_read on group_members for select to authenticated using (is_group_member(group_id));
create policy members_delete on group_members for delete to authenticated
  using (user_id = (select auth.uid())
         or exists (select 1 from groups g where g.id = group_id and g.owner_id = (select auth.uid())));

-- 공유받은 사람은 공유한 사람의 기록을 읽기만 할 수 있다
create policy shared_read on goals for select to authenticated using (can_view(user_id));
create policy shared_read on weeks for select to authenticated using (can_view(user_id));
create policy shared_read on daily_logs for select to authenticated using (can_view(user_id));
create policy shared_read on foods for select to authenticated using (can_view(user_id));
create policy shared_read on daily_muscles for select to authenticated using (can_view(user_id));
create policy shared_read on exercises for select to authenticated using (can_view(user_id));
create policy shared_read on top_sets for select to authenticated using (can_view(user_id));
create policy shared_read on profiles for select to authenticated using (can_view(user_id));

-- ── 권한 ───────────────────────────────────────────
-- Supabase 기본 권한(테이블 전체)을 거두고 필요한 것만 다시 준다
revoke all on profiles, favorite_foods, share_invites, shares, comments, groups, group_members, push_subscriptions, client_errors
  from anon, authenticated;
grant select, insert, update, delete on profiles, favorite_foods, push_subscriptions to authenticated;
grant select, insert, delete on share_invites to authenticated;
grant select, delete on shares to authenticated;
grant update (can_comment) on shares to authenticated;
grant select, insert, delete on comments to authenticated;
grant select, delete on groups to authenticated;
grant update (name) on groups to authenticated;
grant select, delete on group_members to authenticated;
grant insert on client_errors to authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'user_today()', 'ensure_days(date, date)', 'ensure_daily_window()',
    'can_view(uuid)', 'can_comment(uuid)', 'peek_share_invite(text)', 'accept_share_invite(text)', 'my_peers()',
    'is_group_member(uuid)', 'create_group(text)', 'peek_group(text)', 'join_group(text)',
    'regenerate_group_code(uuid)', 'group_member_list(uuid)', 'group_leaderboard(uuid, date, date)',
    'save_push_subscription(text, text, text, text)', 'delete_my_account()'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
