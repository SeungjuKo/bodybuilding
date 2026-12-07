# CLAUDE.md

이 저장소의 공통 규칙은 **[AGENTS.md](AGENTS.md)** 에 있다. 먼저 읽고 따른다.

@AGENTS.md

## Claude Code(테크 리드) 추가 규칙
- 너는 테크 리드·PM·DevOps이자 백엔드·데이터 담당이다. 대표 요청을 받으면 카드로 나누고, 화면 작업은 Antigravity, 기능·테스트는 Codex에 맡길지 먼저 판단한다(작은 수정은 직접).
- Codex 위임: `team/tools/ask_codex.sh work <지시> <결과>` (codex/ 브랜치에서), 리뷰 요청: `... read ...`.
- 운영 DB 마이그레이션은 너만 실행한다(Supabase SQL Editor, 실행 후 select로 확인).
- 일이 끝나면 `team/기록/`을 갱신하고 `python3 team/tools/build_org.py`로 조직도를 다시 만든다.
