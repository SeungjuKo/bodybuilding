# 보디빌딩 기록 웹앱

체중 · 식단 · 운동(부위·탑세트) 기록과 목표 관리를 위한 모바일 우선 웹앱 (Vite + React + TypeScript + Supabase).
여러 사람이 각자 계정으로 쓰고, 원하면 코치·친구에게 기록을 읽기 전용으로 공유하거나 그룹 챌린지를 할 수 있습니다.

운영(배포·메일·백업·알림) 체크리스트는 **[docs/OPERATIONS.md](docs/OPERATIONS.md)** 를 보세요.
AI 에이전트 팀(Claude Code·Codex·Antigravity) 규칙은 **[AGENTS.md](AGENTS.md)**, 구조는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), 조직도는 상위 폴더 `웹앱 개발/AI개발팀/`(실시간 http://localhost:8787).

## 실행

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # 계산 규칙 테스트 + 데이터베이스(RLS·공유·그룹·탈퇴) 테스트
npm run build
```

`npm test`의 DB 테스트는 PGlite(WASM PostgreSQL)로 `supabase/migrations/*.sql`을 순서대로 적용한 뒤
계정 간 격리, 공유 권한, 댓글 권한, 그룹 순위, 회원 탈퇴를 실제 SQL로 검사합니다. 별도 서버가 필요 없습니다.

## 저장 모드와 환경 파일

| 모드 | 조건 | 특징 |
|---|---|---|
| 로컬 | Supabase 값 없음 | 계정 없이 이 브라우저에만 저장. 설정에서 백업 내보내기/가져오기. |
| 클라우드 | `VITE_SUPABASE_URL`·`VITE_SUPABASE_ANON_KEY` 설정 | 이메일(·카카오) 로그인, 기기 간 동기화, 공유·그룹·알림. |

Vite는 명령에 따라 다른 파일을 읽습니다. 운영 데이터를 개발 중에 건드리지 않도록 나눠 두세요.

- `.env.development.local` → `npm run dev` 전용 (개발용 Supabase 프로젝트 권장, 없으면 로컬 모드)
- `.env.production.local` → `npm run build` 전용 (운영 프로젝트)
- 배포(Vercel)는 대시보드의 Environment Variables를 사용

변수 목록과 설명은 [.env.example](.env.example).

## 데이터베이스

- `supabase/migrations/0001_init.sql` — 최초 스키마 (단일 사용자 시절)
- `supabase/migrations/0002_multi_user.sql` — 여러 사용자용: 목표 종류(감량·유지·증량)·경로 방식, 날짜 제목/목표 체중 자동 계산,
  프로필(이름·시간대·동의·알림), 즐겨찾기 음식, 기록 공유·댓글, 그룹 챌린지, 푸시 구독, 오류 기록, 회원 탈퇴, 변경분 동기화용 `updated_at`
- `supabase/migrations/0003_daily_notes.sql` — 하루 메모·컨디션·수면, 신체 치수(허리·가슴·팔·허벅지) 칸 추가
- `supabase/migrations/0004_muscle_subparts.sql` — 운동 세부 부위(윗가슴·대퇴사두 등)와 완전휴식 추가, 그룹 순위에서 휴식일 제외
- `supabase/migrations/0005_amino_pool.sql` — 아미노풀(단백질 게이지) 5g 알림: `profiles.amino_notify`·`amino_alert_sent_for`. 발송은 `.github/workflows/amino.yml`(5분마다)

새 마이그레이션은 번호를 이어 붙여 만들고, 개발 프로젝트 → 테스트 → 운영 순서로 SQL Editor에서 실행합니다.

## 구조

- `src/domain/` — 날짜(사용자 시간대), 목표 체중 경로, 합계·마일리지·통계·회복·체중 추세·1RM·PR·음식 추천 계산.
  **모든 유도값은 `calc.ts` 한 곳에서만 계산** (`calc.test.ts`).
- `src/data/` — 저장소 인터페이스(`repo.ts`), 로컬/Supabase 구현, 스토어(저장 상태·버전 충돌·삭제 취소·저장 중 새로고침 경합 방지),
  공유·그룹 API(`cloud.ts`), 내보내기, 푸시, 오류 기록, 한국어 오류 문구.
- `src/pages/` — 홈, DAILY, WEEKLY, 탑세트, 목표, 체중 추세, 더보기, 설정, 공유, 그룹, 로그인·비밀번호 재설정, 개인정보 처리방침.
- `public/` — PWA 매니페스트·아이콘(`scripts/make-icons.mjs`로 생성)·알림용 서비스 워커.
- `scripts/send-reminders.mjs` — 기록 알림 발송 (GitHub Actions에서 매시간).
- `.github/workflows/` — CI(테스트·빌드), DB 백업(암호화), 알림.
- `supabase/email-templates/` — 한국어 인증 메일 템플릿.
