-- 0008_machine_photos.sql — 머신 사진 비공개 저장함 및 브랜드·미리보기 허용 제어
--  · 비공개 버킷 storage.buckets('machine-photos', public=false, 1MB, image/webp)
--  · public.machine_photo_viewers (사전 확인 허용 사용자 명단, 본인 존재 여부만 조회 가능)
--  · public.machine_photo_brands (12개 머신 브랜드 공개 승인 상태, 기본값 false)
--  · storage.objects 읽기 정책 (명단 사용자 전체 / 비명단 로그인 사용자는 approved=true 브랜드만)
--  · public.delete_my_account() 보강 (machine_photo_viewers 선행 정리)
-- 0007_report_and_block.sql 다음에 실행하세요. 다시 실행해도 100% 안전합니다.

-- ── 비공개 머신 사진 저장함 ──────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('machine-photos', 'machine-photos', false, 1048576, array['image/webp'])
on conflict (id) do update
  set name = excluded.name,
      public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ── 미리 보기 허용 명단 ──────────────────────────────
-- 앱에서는 본인 포함 여부만 조회 가능하며, 추가·수정·삭제는 운영 대시보드/SQL에서만 수행한다.
create table if not exists public.machine_photo_viewers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.machine_photo_viewers enable row level security;

drop policy if exists machine_photo_viewers_select_own on public.machine_photo_viewers;
create policy machine_photo_viewers_select_own on public.machine_photo_viewers
  for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.machine_photo_viewers from public, anon, authenticated;
grant select on public.machine_photo_viewers to authenticated;

-- ── 공개 승인 브랜드 목록 ────────────────────────────
create table if not exists public.machine_photo_brands (
  brand_id text primary key,
  approved boolean not null default false,
  updated_at timestamptz not null default now()
);

drop trigger if exists machine_photo_brands_touch on public.machine_photo_brands;
create trigger machine_photo_brands_touch
  before update on public.machine_photo_brands
  for each row execute function public.touch_updated_at();

alter table public.machine_photo_brands enable row level security;

drop policy if exists machine_photo_brands_select_authenticated on public.machine_photo_brands;
create policy machine_photo_brands_select_authenticated on public.machine_photo_brands
  for select to authenticated
  using (true);

revoke all on public.machine_photo_brands from public, anon, authenticated;
grant select on public.machine_photo_brands to authenticated;

insert into public.machine_photo_brands (brand_id) values
  ('hammer'),
  ('lifefitness'),
  ('technogym'),
  ('cybex'),
  ('matrix'),
  ('panatta'),
  ('gym80'),
  ('nautilus'),
  ('precor'),
  ('arsenal'),
  ('newtech'),
  ('drax')
on conflict (brand_id) do nothing;

-- ── 저장함 객체 읽기 정책 (쓰기 정책 없음) ──────────
drop policy if exists machine_photos_select_authenticated on storage.objects;
create policy machine_photos_select_authenticated on storage.objects
  for select to authenticated
  using (
    bucket_id = 'machine-photos'
    and position('/' in name) > 1
    and (
      exists (
        select 1
        from public.machine_photo_viewers v
        where v.user_id = (select auth.uid())
      )
      or exists (
        select 1
        from public.machine_photo_brands b
        where b.approved = true
          and b.brand_id = split_part(name, '/', 1)
      )
    )
  );

-- ── 회원 탈퇴 보강 (0007 기준 + machine_photo_viewers 정리) ──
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

notify pgrst, 'reload schema';
