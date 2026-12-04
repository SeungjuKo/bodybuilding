# 보디빌딩 기록 웹앱

`prd.md` 사양을 구현한 모바일 우선 개인 기록 앱 (Vite + React + TypeScript).

## 실행

```bash
npm install
npm run dev        # http://localhost:5173 (같은 Wi‑Fi의 아이폰에서는 Network 주소로 접속)
npm test           # 도메인 규칙 검수 테스트 (A01~A08, A12)
npm run build
```

## 저장 모드

| 모드 | 조건 | 특징 |
|---|---|---|
| 로컬 | `.env` 없음 (기본) | 계정 없이 이 브라우저에만 저장. 목표 화면에서 백업 내보내기/가져오기. |
| Supabase | `.env`에 URL·anon key 설정 | 이메일 로그인, 아이폰·맥 동기화, RLS로 계정 간 접근 차단. |

### Supabase 설정
1. Supabase 프로젝트 생성 → SQL Editor에서 `supabase/schema.sql` 실행.
2. `.env.example`을 `.env`로 복사하고 Project URL과 anon key 입력.
3. `npm run dev` 재시작 → 가입/로그인. 첫 로그인 시 기본 목표(2027년 체중 70kg)와 오늘~+10일 행이 생성됩니다.
4. Vercel 배포 시 같은 두 환경변수를 등록하고, SPA 라우팅을 위해 모든 경로를 `index.html`로 rewrite 하세요.

## 구조

- `src/domain/` — 날짜(서울 기준), 목표 체중 경로, 합계·적립·통계·회복·성장곡선 계산. **모든 유도값은 `calc.ts` 한 곳에서만 계산.**
- `src/data/` — 저장소 인터페이스, 로컬/Supabase 구현, 저장 상태·버전 충돌·삭제 취소를 다루는 스토어.
- `src/pages/` — 홈, DAILY 목록/상세, WEEKLY, 목표, 탑세트.
- `supabase/schema.sql` — 테이블, 제약, RLS, `ensure_days` / `ensure_daily_window` 함수.

## 아직 하지 않은 것
- 노션 데이터 이전 스크립트 (PRD 6장). 스키마의 `legacy_kcal`/`legacy_protein_g`와 화면의 ‘이관’ 표시는 준비되어 있음.
- 후속 범위: 자주 먹는 음식, 오프라인 쓰기, 홈 화면 설치(PWA), 복수 목표 비교.
