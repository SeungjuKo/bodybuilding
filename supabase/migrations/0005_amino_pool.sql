-- 0005: 아미노풀(단백질 게이지) 알림
-- 남은 단백질이 5g이 되는 시각에 푸시 알림. 같은 시각에 대해 한 번만 보내도록 보낸 기준 시각을 기록한다.
-- 다시 실행해도 안전.
alter table profiles add column if not exists amino_notify boolean not null default true;
alter table profiles add column if not exists amino_alert_sent_for timestamptz;

comment on column profiles.amino_notify is '아미노풀 5g 알림 받기';
comment on column profiles.amino_alert_sent_for is '마지막으로 알림을 보낸 5g 도달 시각(중복 발송 방지, 서버 전용)';

-- 발송 스크립트가 최근 음식 기록을 빠르게 찾도록
create index if not exists foods_user_created on foods (user_id, created_at);

notify pgrst, 'reload schema';
