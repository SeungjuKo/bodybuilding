-- 시작 몸 설정은 사용자당 1회만 저장하며, 저장 후 수정·삭제와 타인 열람을 모두 막는다.
begin;

create table if not exists public.statue_starts (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  start_date date not null,
  chest smallint not null check (chest between 0 and 100),
  back smallint not null check (back between 0 and 100),
  legs smallint not null check (legs between 0 and 100),
  shoulders smallint not null check (shoulders between 0 and 100),
  biceps smallint not null check (biceps between 0 and 100),
  triceps smallint not null check (triceps between 0 and 100),
  abs smallint not null check (abs between 0 and 100),
  created_at timestamptz not null default now()
);

alter table public.statue_starts enable row level security;
revoke all on public.statue_starts from public, anon, authenticated;
grant select on public.statue_starts to authenticated;
grant insert (user_id, start_date, chest, back, legs, shoulders, biceps, triceps, abs)
  on public.statue_starts to authenticated;

drop policy if exists own_select on public.statue_starts;
create policy own_select on public.statue_starts for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists own_insert on public.statue_starts;
create policy own_insert on public.statue_starts for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and start_date between ((now() at time zone 'UTC')::date - 1) and ((now() at time zone 'UTC')::date + 1)
  );

-- 인증 계정을 지울 권한이 없어도 본인 시작 몸 설정은 삭제한다.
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
