# 운영 체크리스트

다른 사람들과 함께 쓰기 전에 아래를 순서대로 확인하세요. ✅ 표시는 코드에 이미 들어 있는 것, ☐는 대시보드에서 직접 해야 하는 것입니다.

## 1. 데이터베이스 마이그레이션 (가장 먼저)

☐ Supabase 대시보드 → SQL Editor → `supabase/migrations/0002_multi_user.sql` 전체를 붙여 넣고 실행
  - 기존 기록은 보존됩니다. 날짜 제목·목표 체중은 저장값 대신 목표에서 자동 계산하도록 바뀝니다.
  - 새 앱 코드는 이 마이그레이션이 적용된 DB에서만 동작합니다. **반드시 실행한 뒤에 배포하세요.**

☐ 이어서 `supabase/migrations/0003_daily_notes.sql` 실행 (하루 메모·컨디션·수면·신체 치수 칸 추가, 다시 실행해도 안전)
☐ 이어서 `supabase/migrations/0004_muscle_subparts.sql` 실행 (세부 부위·완전휴식, 실행 전에는 앱에서 세부 부위·휴식 버튼이 숨겨짐, 다시 실행해도 안전)
☐ 이어서 `supabase/migrations/0005_amino_pool.sql` 실행 (아미노풀 5g 알림 설정 칸, 다시 실행해도 안전)
☐ 실행 후 Database → Tables에서 `profiles`, `favorite_foods`, `shares`, `groups` 등이 생겼는지 확인

## 2. 인증(Auth) 설정

☐ Authentication → URL Configuration
  - Site URL: `https://bodybuilding-chi.vercel.app`
  - Redirect URLs: `https://bodybuilding-chi.vercel.app/**`, `http://localhost:5173/**`
☐ Authentication → Emails → **SMTP Settings**: 외부 SMTP 연결 (필수)
  - 기본 메일 서버는 프로젝트 팀원 주소로만, 시간당 소수만 보냅니다. 다른 사람은 가입 메일을 못 받습니다.
  - 예: Resend(무료 하루 100통), Brevo, Amazon SES. 보내는 주소의 도메인 인증(SPF/DKIM)을 마치세요.
  - SMTP 연결 후 Authentication → Rate Limits에서 시간당 메일 수를 필요에 맞게 올리세요.
☐ Authentication → Emails → Templates: `supabase/email-templates/`의 파일 내용을 각 템플릿에 붙여 넣기 (제목은 파일 첫 줄 주석 참고)
☐ Authentication → Providers → Email: “Confirm email” 켜 두기, 비밀번호 최소 길이 8
✅ 앱 화면: 가입·로그인·비밀번호 재설정(`/reset-password`)·한국어 오류 문구·가입 시 개인정보 동의

### 가입 제한 (지인끼리만 쓸 때)
☐ Authentication → Providers → Email → “Allow new users to sign up” 끄기 + Vercel에 `VITE_SIGNUP=off`
  - 이후 사람 추가는 Authentication → Users → Invite user (초대 메일 템플릿 사용)
  - 앱 변수만 바꾸면 화면에서 숨겨질 뿐 API로는 가입할 수 있으니 반드시 대시보드에서도 끄세요.

### 봇 가입 방지 (공개 가입일 때)
☐ Cloudflare Turnstile 사이트 생성 → secret 키를 Supabase Authentication → Attack Protection(Bot Protection)에 등록
☐ 사이트 키를 Vercel `VITE_TURNSTILE_SITE_KEY`에 등록 → 재배포 (둘 다 해야 동작, 한쪽만 하면 로그인 실패)

### 카카오 로그인 (선택)
☐ Kakao Developers 앱 생성 → 카카오 로그인 활성화, Redirect URI에 `https://ixxgpmibjqfdbortniin.supabase.co/auth/v1/callback`
☐ 동의 항목에서 이메일(account_email) 설정 (비즈 앱 전환이 필요할 수 있음)
☐ Supabase Authentication → Providers → Kakao에 REST API 키·Client Secret 입력
☐ Vercel `VITE_AUTH_KAKAO=on` → 재배포

## 3. Vercel 환경변수

| 이름 | 값 | 비고 |
|---|---|---|
| `VITE_SUPABASE_URL` | 프로젝트 URL | 등록됨 |
| `VITE_SUPABASE_ANON_KEY` | publishable 키 | 등록됨 |
| `VITE_VAPID_PUBLIC_KEY` | `.secrets/vapid.json`의 publicKey | 알림용 |
| `VITE_CONTACT_EMAIL` | 개인정보 문의 메일 | 처리방침에 표시 |
| `VITE_SIGNUP` | `off` (선택) | 가입 숨김 |
| `VITE_AUTH_KAKAO` | `on` (선택) | 카카오 버튼 |
| `VITE_TURNSTILE_SITE_KEY` | 사이트 키 (선택) | 봇 확인 |

`VITE_`로 시작하는 값은 브라우저에 그대로 공개됩니다. **service_role / secret 키, VAPID 비공개 키는 절대 여기에 넣지 마세요.**
값을 바꾼 뒤에는 Deployments → Redeploy 해야 반영됩니다.

## 4. GitHub 저장소

☐ 저장소를 **Private**로 전환 (Settings → General → Danger Zone) — 백업·운영 설정이 남에게 보이지 않도록
☐ Settings → Secrets and variables → Actions에 등록:

| Secret | 용도 | 값 위치 |
|---|---|---|
| `SUPABASE_DB_URL` | 백업 | Supabase → Connect → **Session pooler** 연결 문자열 (비밀번호 포함). GitHub 러너는 IPv6가 없어 Direct 연결은 실패합니다 |
| `BACKUP_PASSPHRASE` | 백업 암호화 | 직접 만든 긴 암호. 잃어버리면 백업을 못 엽니다 |
| `SUPABASE_URL` | 알림 | 프로젝트 URL |
| `SUPABASE_SERVICE_ROLE_KEY` | 알림 | Supabase → Project Settings → API Keys의 secret/service_role 키 |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | 알림 | `.secrets/vapid.json` (git에 올라가지 않는 파일) |
| `VAPID_SUBJECT` | 알림 | `mailto:운영자메일` |

Secrets가 없으면 백업·알림 워크플로는 아무것도 하지 않고 성공으로 끝납니다.

✅ `ci.yml` — 푸시·PR마다 테스트와 빌드
✅ `backup.yml` — 매일 03:30(KST) 역할·스키마·데이터 덤프 → AES256 암호화 → 아티팩트 30일 보관
✅ `reminders.yml` — 매시간 5분, 사용자가 정한 시각에 그날 체중/식단이 비어 있으면 알림

### 백업 복원
1. Actions → DB backup → 실행 기록 → 아티팩트 다운로드
2. `gpg -d backup-YYYYMMDD.tgz.gpg > backup.tgz && tar xzf backup.tgz`
3. 새(또는 개발) 프로젝트에 `psql "$DB_URL" -f backup/roles.sql -f backup/schema.sql -f backup/data.sql`
분기마다 한 번은 개발 프로젝트에 실제로 복원해 보세요.

## 5. 개발/운영 분리

☐ 개발용 Supabase 프로젝트를 하나 더 만들고 `0001`, `0002` 마이그레이션 실행
☐ 로컬 `.env.development.local`에 개발 프로젝트 값 → `npm run dev`는 개발 DB만 사용
✅ 운영 값은 `.env.production.local`(로컬 빌드)과 Vercel 환경변수에만
☐ Vercel Preview 배포에도 개발 프로젝트 값을 쓰려면 Environment Variables에서 Preview 범위를 따로 지정

## 6. 무료 플랜 주의

- Supabase 무료 프로젝트는 **1주일간 요청이 없으면 일시 정지**됩니다. 사용자가 있으면 문제없지만, 쉬는 기간엔 대시보드에서 Restore 하세요.
- 무료 플랜은 자동 백업이 없습니다 → 위 `backup.yml`을 꼭 켜세요. Pro($25/월)는 매일 백업 7일 보관.
- DB 500MB, 월 MAU 5만 이내면 충분합니다.

## 7. 모니터링

- 앱 오류는 `client_errors` 테이블에 쌓입니다 (Table Editor에서 확인, 사용자 기록 값은 포함하지 않음).
  가끔 `delete from client_errors where created_at < now() - interval '90 days';` 로 정리하세요.
- 회원 탈퇴 시 기록은 즉시 지워지고, 로그인 계정 삭제 권한이 없으면 화면에 “운영자가 삭제” 안내가 나옵니다.
  그때는 Authentication → Users에서 기록이 없는 계정을 지우세요.

## 8. 배포 순서 요약

1. 개발 프로젝트에서 마이그레이션 → `npm test` → 화면 확인
2. 운영 SQL Editor에서 같은 마이그레이션
3. `git push` → Vercel 자동 배포
4. 운영 주소에서 로그인·오늘 기록 저장·새로고침 확인
