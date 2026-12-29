-- 되돌리면 이 변경으로 생긴 헬스장과 기구, 가입 자료가 삭제된다.
begin;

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

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

drop table if exists public.gym_machines;
drop table if exists public.gym_members;
drop table if exists public.gyms;

drop function if exists public.check_gym_machine_limit();
drop function if exists public.prepare_gym_machine();
drop function if exists public.remove_gym_member(uuid, uuid);
drop function if exists public.leave_gym(uuid);
drop function if exists public.gym_overview();
drop function if exists public.regenerate_gym_code(uuid);
drop function if exists public.gym_invite_code(uuid);
drop function if exists public.join_gym(text);
drop function if exists public.peek_gym(text);
drop function if exists public.create_gym(text);
drop function if exists public.is_gym_owner(uuid);
drop function if exists public.is_gym_member(uuid);

commit;

notify pgrst, 'reload schema';
