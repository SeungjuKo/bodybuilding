# AGENTS.md — 헬스(보디빌딩 기록) 프로젝트 규칙

> **팀 공통 규칙은 상위 폴더 `웹앱 개발/AGENTS.md`** 에 있다(역할·브랜치·리뷰·비밀 금지·기록). 먼저 읽고 따른다.
> 이 파일은 이 앱만의 규칙이다. 충돌하면 이 파일이 우선. 조직도: http://localhost:8787

## 요약 (상위 파일을 못 읽을 때)
Claude=리드·DB·배포, Codex=기능·리뷰, Antigravity=UI·QA · 브랜치 `claude/`·`codex/`·`ag/` · 카드 하나=PR 하나 · 리뷰는 작성자와 다른 AI · main 직접 푸시 금지(리드 제외) · `.env*`·`.secrets/` 금지 · 마이그레이션 작성·실행은 리드만.

## 이 앱
보디빌딩 기록 모바일 웹앱. Vite 8 + React 19 + TypeScript + Supabase(RLS) + Vercel(**main 푸시 = 운영 배포**).
구조 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · 결정 [docs/DECISIONS.md](docs/DECISIONS.md) · 운영 [docs/OPERATIONS.md](docs/OPERATIONS.md).

## 폴더 담당
| 경로 | 주 담당 |
|---|---|
| `src/domain/` (계산 규칙·목록) | Codex (Claude 리뷰) |
| `src/data/` (저장소·스토어·동기화) | Claude |
| `src/pages/`, `src/components/`, `src/styles.css`, `src/styles/` | Antigravity (기능 로직은 Codex) |
| `supabase/migrations/`, `supabase/tests/` | Claude(리드만) |
| `public/`, `scripts/`, `.github/workflows/` | Claude |

## 검사
- `npm test` (단위 + PGlite DB 테스트), `npm run build` (tsc 포함). CI가 PR마다 실행.

## DB
- 새 마이그레이션은 `supabase/migrations/000N_이름.sql` 추가만, `if not exists`·`on conflict`로 다시 실행 안전, 끝에 `notify pgrst, 'reload schema';`.
- 운영 실행은 리드가 Supabase SQL Editor에서 → 그 다음 머지·배포.
- 브라우저용 값은 `VITE_*`만. 비밀 값은 GitHub Secrets·Supabase 대시보드에만.
