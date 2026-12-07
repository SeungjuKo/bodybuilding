-- 0004_muscle_subparts.sql — 운동 부위 세부 항목 · 완전휴식
-- 부위 목록(muscles)에 세부 부위와 '완전휴식'을 더하고 이름을 다듬습니다. 기존 기록은 그대로입니다.
-- 0003_daily_notes.sql 다음에 Supabase SQL Editor에서 한 번만 실행하세요. 다시 실행해도 안전합니다.

insert into muscles (code, label, stat_group) values
  ('upper_chest', '윗가슴', 'chest'),
  ('mid_chest', '중간가슴', 'chest'),
  ('lower_chest', '아랫가슴', 'chest'),
  ('quads', '대퇴사두', 'legs'),
  ('hamstrings', '대퇴이두', 'legs'),
  ('adductors', '내전근', 'legs'),
  ('glutes', '대둔근', 'legs'),
  ('abductors', '외전근', 'legs'),
  ('rest', '완전휴식', 'rest')
on conflict (code) do update set label = excluded.label, stat_group = excluded.stat_group;

-- 이름 정리: 어깨 세부는 '○○어깨', 복근은 복부와 같은 항목으로
update muscles set label = '등 상부' where code = 'upper_back';
update muscles set label = '전면어깨' where code = 'front_delt';
update muscles set label = '측면어깨' where code = 'side_delt';
update muscles set label = '후면어깨' where code = 'rear_delt';
update muscles set label = '복부' where code = 'abs_core';

-- 그룹 순위의 '운동한 날'에서 완전휴식은 빼기 (나머지는 0002와 같음)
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

notify pgrst, 'reload schema';
