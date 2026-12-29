-- 오늘 만족도는 운동 기록을 공유한 상대에게도 공개하지 않는다.
begin;

create table if not exists public.daily_satisfaction (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  local_date date not null,
  value smallint not null check (value between 0 and 100),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, local_date)
);

alter table public.daily_satisfaction enable row level security;
revoke all on public.daily_satisfaction from public, anon, authenticated;
grant select, insert, update, delete on public.daily_satisfaction to authenticated;

drop policy if exists own on public.daily_satisfaction;
create policy own on public.daily_satisfaction for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop trigger if exists daily_satisfaction_touch on public.daily_satisfaction;
create trigger daily_satisfaction_touch before update on public.daily_satisfaction
  for each row execute function public.touch_updated_at();

-- 인증 계정을 지울 권한이 없어도 본인 만족도는 삭제한다.
create or replace function public.delete_my_account() returns text
language plpgsql security definer set search_path = public as $$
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
  delete from public.gyms where owner_id = uid;
  delete from public.gym_members where user_id = uid;
  delete from public.push_subscriptions where user_id = uid;
  delete from public.foods where user_id = uid;
  delete from public.daily_muscles where user_id = uid;
  delete from public.daily_satisfaction where user_id = uid;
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
