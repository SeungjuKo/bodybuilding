-- 0008_machine_photos.rollback.sql — 0008 되돌리기
-- 주의: supabase/migrations/ 가 아닌 supabase/rollback/ 에 보관합니다.
-- 순서: 저장함 정책 제거 -> 버킷 비우기/삭제 -> delete_my_account() 0007 복원 -> 새 테이블 제거

-- ── 1. 저장함 정책 · 객체 · 버킷 제거 ────────────────
drop policy if exists machine_photos_select_authenticated on storage.objects;
delete from storage.objects where bucket_id = 'machine-photos';
delete from storage.buckets where id = 'machine-photos';

-- ── 2. delete_my_account() 0007 상태로 복원 ────────
create or replace function public.delete_my_account() returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not authenticated'; end if;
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

-- ── 3. 0008 추가 테이블 제거 ─────────────────────────
drop table if exists public.machine_photo_viewers;
drop table if exists public.machine_photo_brands;

notify pgrst, 'reload schema';
