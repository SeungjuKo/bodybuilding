-- 보디빌딩 기록 웹앱 스키마 (Supabase SQL Editor에서 한 번 실행)
-- 모든 테이블은 user_id = auth.uid() 로 분리되고, 쓰기 시 부모 행 소유권도 검사한다.

create extension if not exists btree_gist;

-- ── 목표 ───────────────────────────────────────────
create table if not exists goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  link_start date not null,
  stats_start date not null,
  end_date date not null,
  target_kg numeric(5,1) not null,
  kcal_budget integer not null default 2000,
  weight_base_date date not null,
  base_weight_tenths integer not null,
  daily_delta_tenths integer not null default -1,
  memo text not null default '',
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (link_start <= end_date and stats_start <= end_date),
  -- 동일 사용자 목표 적용 기간 중첩 방지
  exclude using gist (user_id with =, daterange(link_start, end_date, '[]') with &&)
);

-- ── 주 ─────────────────────────────────────────────
create table if not exists weeks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  monday date not null check (extract(isodow from monday) = 1),
  unique (user_id, monday)
);

-- ── 일일 기록 ──────────────────────────────────────
create table if not exists daily_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  local_date date not null,
  title text not null,
  week_id uuid not null references weeks on delete restrict,
  goal_id uuid references goals on delete set null,
  target_tenths integer not null,
  measured_kg numeric(5,1) check (measured_kg is null or measured_kg > 0),
  cardio_kcal integer not null default 0 check (cardio_kcal >= 0),
  legacy_kcal numeric(7,1),
  legacy_protein_g numeric(6,1),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, local_date)
);

-- ── 음식 ───────────────────────────────────────────
create table if not exists foods (
  id uuid primary key, -- 클라이언트 요청 UUID (재시도 시 1건만 반영)
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  daily_id uuid not null references daily_logs on delete cascade,
  name text not null check (length(trim(name)) > 0),
  kcal numeric(7,1) not null check (kcal >= 0),
  protein_g numeric(6,1) not null check (protein_g >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1
);

-- ── 운동 부위 ──────────────────────────────────────
create table if not exists muscles (
  code text primary key,
  label text not null,
  stat_group text not null
);
insert into muscles (code, label, stat_group) values
  ('chest','가슴','chest'),('back','등','back'),('lats','광배','back'),('upper_back','등상부','back'),
  ('legs','하체','legs'),('shoulders','어깨','shoulders'),('front_delt','전면삼각근','shoulders'),
  ('side_delt','측면삼각근','shoulders'),('rear_delt','후면삼각근','shoulders'),('biceps','이두','biceps'),
  ('triceps','삼두','triceps'),('abs','복부','abs'),('abs_core','복근','abs')
on conflict (code) do nothing;

create table if not exists daily_muscles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  daily_id uuid not null references daily_logs on delete cascade,
  muscle_code text not null references muscles,
  unique (daily_id, muscle_code)
);

-- ── 탑세트 ─────────────────────────────────────────
create table if not exists exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  muscle_group text not null,
  subpart text,
  equipment_variant text,
  load_basis text not null check (load_basis in ('total','per_side')),
  archived boolean not null default false
);

create table if not exists top_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  exercise_id uuid not null references exercises on delete restrict,
  local_date date not null,
  load_kg numeric(6,2) not null check (load_kg >= 0),
  reps integer not null check (reps > 0),
  load_note text,
  memo text,
  version integer not null default 1,
  created_at timestamptz not null default now()
);

create index if not exists daily_logs_user_date on daily_logs (user_id, local_date);
create index if not exists foods_daily on foods (daily_id);
create index if not exists top_sets_ex_date on top_sets (exercise_id, local_date);

-- ── RLS ────────────────────────────────────────────
alter table goals enable row level security;
alter table weeks enable row level security;
alter table daily_logs enable row level security;
alter table foods enable row level security;
alter table daily_muscles enable row level security;
alter table exercises enable row level security;
alter table top_sets enable row level security;
alter table muscles enable row level security;

drop policy if exists muscles_read on muscles;
create policy muscles_read on muscles for select to authenticated using (true);

do $$
declare t text;
begin
  foreach t in array array['goals','weeks','exercises'] loop
    execute format('drop policy if exists own on %I', t);
    execute format('create policy own on %I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;

drop policy if exists own on daily_logs;
create policy own on daily_logs for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from weeks w where w.id = week_id and w.user_id = auth.uid())
    and (goal_id is null or exists (select 1 from goals g where g.id = goal_id and g.user_id = auth.uid()))
  );

drop policy if exists own on foods;
create policy own on foods for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from daily_logs d where d.id = daily_id and d.user_id = auth.uid()));

drop policy if exists own on daily_muscles;
create policy own on daily_muscles for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from daily_logs d where d.id = daily_id and d.user_id = auth.uid()));

drop policy if exists own on top_sets;
create policy own on top_sets for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from exercises e where e.id = exercise_id and e.user_id = auth.uid()));

-- updated_at 자동 갱신
create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists foods_touch on foods;
create trigger foods_touch before update on foods for each row execute function touch_updated_at();
drop trigger if exists daily_touch on daily_logs;
create trigger daily_touch before update on daily_logs for each row execute function touch_updated_at();
drop trigger if exists goals_touch on goals;
create trigger goals_touch before update on goals for each row execute function touch_updated_at();

-- ── 날짜 행 준비 ───────────────────────────────────
-- 누락된 날짜·주만 만들고 기존 값은 보존. 동시 실행에도 UNIQUE + ON CONFLICT 로 날짜·주가 각각 하나.
create or replace function ensure_days(p_from date, p_to date)
returns integer language plpgsql security invoker as $$
declare
  uid uuid := auth.uid();
  d date;
  wk uuid;
  lg goals;
  tg goals;
  dl text;
  n integer := 0;
  wd text[] := array['일','월','화','수','목','금','토'];
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if p_to - p_from > 400 then raise exception 'range too large'; end if;
  for d in select generate_series(p_from, p_to, interval '1 day')::date loop
    insert into weeks (user_id, monday) values (uid, d - (extract(isodow from d)::int - 1))
      on conflict (user_id, monday) do nothing;
    select id into wk from weeks where user_id = uid and monday = d - (extract(isodow from d)::int - 1);

    select * into lg from goals where user_id = uid and d between link_start and end_date limit 1;
    tg := lg;
    if tg.id is null then
      select * into tg from goals where user_id = uid and link_start <= d order by link_start desc limit 1;
    end if;
    if tg.id is null then
      select * into tg from goals where user_id = uid order by link_start limit 1;
    end if;

    if tg.id is null then dl := '';
    elsif tg.end_date - d > 0 then dl := '[D-' || (tg.end_date - d) || ']';
    elsif tg.end_date = d then dl := '[D-Day]';
    else dl := '[D+' || (d - tg.end_date) || ']';
    end if;

    insert into daily_logs (user_id, local_date, title, week_id, goal_id, target_tenths)
    values (
      uid, d,
      extract(month from d)::int || '/' || extract(day from d)::int || '(' || wd[extract(dow from d)::int + 1] || ')' || dl,
      wk, lg.id,
      coalesce(tg.base_weight_tenths + tg.daily_delta_tenths * (d - tg.weight_base_date), 0)
    )
    on conflict (user_id, local_date) do nothing;
    if found then n := n + 1; end if;

    -- 누락된 관계만 보완
    update daily_logs set goal_id = lg.id
      where user_id = uid and local_date = d and goal_id is null and lg.id is not null;
  end loop;
  return n;
end $$;

-- 서버에서 서울 오늘을 판정해 오늘 ~ +10일 확보
create or replace function ensure_daily_window()
returns integer language sql security invoker as $$
  select ensure_days((now() at time zone 'Asia/Seoul')::date, (now() at time zone 'Asia/Seoul')::date + 10);
$$;

grant execute on function ensure_days(date, date) to authenticated;
grant execute on function ensure_daily_window() to authenticated;

-- 로그인 사용자에게 테이블 권한 부여 (실제 행 접근은 위 RLS 정책이 제한)
grant usage on schema public to authenticated;
grant select, insert, update, delete on goals, weeks, daily_logs, foods, daily_muscles, exercises, top_sets to authenticated;
grant select on muscles to authenticated;
