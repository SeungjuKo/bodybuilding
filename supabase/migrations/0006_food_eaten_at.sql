-- 0006: 음식 먹은 시각 (기록이 밀려도 실제 먹은 시각으로 아미노풀·AMPK/mTOR 계산)
-- 비어 있으면 created_at(기록한 시각)을 먹은 시각으로 본다.
alter table foods add column if not exists eaten_at timestamptz;
comment on column foods.eaten_at is '먹은 시각(사용자가 정함). null이면 created_at';
create index if not exists foods_user_eaten on foods (user_id, eaten_at);

notify pgrst, 'reload schema';
