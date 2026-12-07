# AGENTS.md — 웹앱개발팀 공통 규칙 (Claude Code · Codex · Antigravity)

> 수정 담당: 테크 리드(Claude). 세 AI가 모두 이 파일을 먼저 읽는다. `CLAUDE.md`·`GEMINI.md`는 이 파일을 가리키기만 한다.
> 조직도 화면: `team/조직도/웹앱개발팀_조직도.html` (갱신: `python3 team/tools/build_org.py`)

## 1. 이 앱
보디빌딩 기록 모바일 웹앱. Vite 8 + React 19 + TypeScript + Supabase(RLS) + Vercel(main 푸시 = 운영 배포).
구조는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), 지난 결정은 [docs/DECISIONS.md](docs/DECISIONS.md), 운영 체크리스트는 [docs/OPERATIONS.md](docs/OPERATIONS.md).
사용자 문구·주석·커밋 메시지는 **한국어**로 쓴다.

## 2. 조직과 역할
| 자리 | 누가 | 하는 일 | 하지 않는 일 |
|---|---|---|---|
| 대표 (PO) | 사람 | 요청·우선순위·최종 승인 | — |
| 테크 리드·PM·DevOps | Claude Code 메인 세션 | 카드 나누기, 머지, 배포 확인, **운영 DB 마이그레이션(유일)**, 문서·기록 갱신 | 자기 PR을 자기가 리뷰 |
| 백엔드·데이터 | Claude Code | `supabase/` SQL·RLS·PGlite 테스트, `src/data/` 저장 계층 | — |
| 기능 개발·테스트 | Codex | 카드 단위 기능 구현과 vitest 테스트 | 마이그레이션 작성·실행, main 직접 푸시 |
| 코드 리뷰어 | Codex | Claude·Antigravity가 쓴 PR 리뷰 | 자기가 쓴 PR 리뷰 |
| UI·스타일 | Antigravity | `src/components/`·`src/pages/` 화면, `src/styles.css` | DB·`src/data/` 변경 |
| 브라우저 QA | Antigravity | Vercel 미리보기에서 375px·데스크톱 확인, 스크린샷 | 코드 수정(발견만 보고) |
| CI | GitHub Actions | `npm test`(단위+DB), `npm run build`(tsc 포함) | — |

**리뷰는 작성자와 다른 회사 AI가 한다.** Codex 작성 → Claude 리뷰 · Claude/Antigravity 작성 → Codex 리뷰.

## 3. 일하는 순서
1. 대표 요청 → 리드가 GitHub 이슈(작업 카드)로 나눈다. 카드마다: 완료 조건, **건드릴 파일**, 담당 AI, 마이그레이션 여부.
2. 담당 AI는 자기 브랜치에서만 일한다: `claude/<카드>` · `codex/<카드>` · `ag/<카드>`. 카드 하나 = PR 하나.
3. 끝나면 PR(템플릿 채우기) → CI 초록불 + Vercel 미리보기 주소.
4. 교차 리뷰 → (화면 변경이면) 브라우저 QA → 대표 승인.
5. 리드가 머지 → 마이그레이션이 있으면 리드가 운영 DB에 먼저 실행 → 배포 확인 → `team/기록/` 갱신.
- 리뷰·QA에서 '막음'이 나오면 작성자에게 되돌린다. 같은 문제 2번 반복이면 대표에게 보고.

## 4. 반드시 지킬 것
1. **main에 직접 푸시 금지**(리드 제외). 같은 파일을 두 AI가 동시에 고치지 않는다 — 카드의 '건드릴 파일' 밖은 손대지 않는다.
2. **비밀 금지**: `.env*`(단 `.env.example` 제외), `.secrets/`, service_role/secret 키, VAPID 비공개 키, DB 비밀번호를 읽어서 출력하거나 커밋하거나 외부 AI에 보내지 않는다. 브라우저에 들어가는 `VITE_*` 값만 공개 가능.
3. **DB**: 새 마이그레이션은 `supabase/migrations/000N_이름.sql`로 추가만(기존 파일 수정 금지), 다시 실행해도 안전하게(`if not exists`, `on conflict`). 마지막에 `notify pgrst, 'reload schema';`. 운영 DB 실행은 리드만.
4. **배포는 main 머지 = 운영 반영**이다. 미완성 기능은 머지하지 않는다.
5. 끝내기 전에 `npm test`와 `npm run build`를 통과시킨다. 실패를 숨기지 않는다.
6. 설치(새 npm 패키지), 결제, 외부 서비스 설정 변경, 데이터 삭제는 하지 않는다 — 필요하면 멈추고 보고.
7. 모바일 우선: 375px 폭, 한 손 조작, 글자·버튼 크기는 기존 `styles.css` 변수를 따른다.

## 5. 끝나면 기록
`team/기록/재개메모.md` 맨 아래 표에 `날짜 | 담당 AI | 한 일 | 결과 경로(브랜치·PR) | 남은 일` 한 줄.
한도가 끝나 넘길 때는 `team/기록/인계_템플릿.md`를 복사해 `인계_<카드>.md`로 채운다.

## 6. 한도와 대타
사용률 75% 이상 '주의'면 큰 일은 대타에게, 90% 이상 '중지'면 모든 일을 대타에게. 지금 누가 맡을지는 `python3 team/tools/route.py`.
대타가 맡아도 "리뷰는 작성자와 다른 AI" 원칙은 지킨다.
