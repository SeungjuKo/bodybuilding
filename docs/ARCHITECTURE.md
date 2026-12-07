# 구조 한눈에 보기

> 수정 담당: 테크 리드. 새 폴더·새 테이블·새 외부 서비스가 생기면 갱신한다.

## 흐름
```
화면(src/pages, src/components)
   │  useStore()
   ▼
상태·동기화(src/data/store.tsx) ── 계산 규칙(src/domain/*.ts, 순수 함수 + 테스트)
   │  Repo 인터페이스(src/data/repo.ts)
   ├─ localRepo.ts   : Supabase 값이 없을 때, 브라우저 localStorage
   └─ supabaseRepo.ts: Supabase(Postgres + RLS), 변경분 동기화(updated_at)
```

## 폴더와 담당
| 경로 | 내용 | 주 담당 |
|---|---|---|
| `src/domain/` | 타입, 날짜, 계산 규칙(`calc.ts`), 근육·종목·머신 목록 | Codex (Claude 리뷰) |
| `src/data/` | 저장소 인터페이스, 로컬/클라우드 구현, 스토어, 푸시, 내보내기 | Claude |
| `src/pages/` | 라우트별 화면 (`App.tsx`에 라우트 표) | Antigravity / Codex |
| `src/components/` | 공용 화면 조각 (`ui.tsx`에 작은 공용 요소) | Antigravity |
| `src/styles.css` | 전체 스타일 한 파일 (CSS 변수 기준) | Antigravity |
| `supabase/migrations/` | 순서대로 적용되는 SQL (추가만) | Claude(리드) |
| `supabase/tests/db.test.ts` | PGlite로 마이그레이션 적용 후 RLS·공유·그룹·탈퇴 검사 | Claude |
| `public/` | 아이콘, manifest, 서비스워커 `sw.js` | Claude |
| `scripts/` | 아이콘 생성, 알림 발송(Actions에서 실행) | Claude |
| `.github/workflows/` | CI, DB 백업, 알림 | Claude(리드) |
| `team/` | 팀 조직도·기록·도구 (앱 빌드와 무관) | Claude(리드) |

## 데이터베이스 테이블 (요약)
`goals` · `weeks` · `daily_logs` · `foods` · `daily_muscles`(→`muscles` 코드표) · `exercises` · `top_sets` · `favorite_foods` · `profiles` · `comments` · `shares` · `groups`·`group_members`(+`group_leaderboard` 함수) · 푸시 구독 · 오류 기록.
모든 사용자 테이블은 RLS로 본인(+공유받은 사람 읽기)만 접근.

## 배포와 환경
- GitHub `main` 푸시 → Vercel 자동 빌드·배포. PR마다 Vercel 미리보기 주소가 생긴다.
- 브라우저용 값은 `VITE_*`만(`.env.example` 참고). 비밀 값은 GitHub Secrets·Supabase 대시보드에만.
- 운영 DB 마이그레이션은 Supabase SQL Editor에서 리드가 실행 → 그 다음 머지·배포.
- 매일 DB 백업(Actions, 암호화 아티팩트 30일).

## 검사
- `npm test`: `src/**/*.test.ts` 단위 테스트 + `supabase/tests/db.test.ts`(PGlite).
- `npm run build`: `tsc -b`(타입 검사) + Vite 빌드. CI가 PR마다 둘 다 실행.
