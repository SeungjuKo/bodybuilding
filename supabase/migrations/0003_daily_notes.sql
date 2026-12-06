-- 0003_daily_notes.sql — 하루 메모 · 컨디션 · 수면 · 신체 치수
-- 기존 daily_logs 에 칸만 추가합니다 (기존 기록은 그대로, 새 칸은 비어 있음).
-- 0002_multi_user.sql 다음에 Supabase SQL Editor에서 한 번만 실행하세요. 다시 실행해도 안전합니다.

alter table daily_logs
  add column if not exists memo text check (memo is null or length(memo) <= 2000),
  add column if not exists condition smallint check (condition is null or condition between 1 and 5),
  add column if not exists sleep_h numeric(3,1) check (sleep_h is null or (sleep_h >= 0 and sleep_h <= 24)),
  add column if not exists waist_cm numeric(4,1) check (waist_cm is null or (waist_cm > 0 and waist_cm < 300)),
  add column if not exists chest_cm numeric(4,1) check (chest_cm is null or (chest_cm > 0 and chest_cm < 300)),
  add column if not exists arm_cm numeric(4,1) check (arm_cm is null or (arm_cm > 0 and arm_cm < 300)),
  add column if not exists thigh_cm numeric(4,1) check (thigh_cm is null or (thigh_cm > 0 and thigh_cm < 300));

-- 앱이 새 칸을 바로 읽도록 API 스키마 캐시 갱신
notify pgrst, 'reload schema';
