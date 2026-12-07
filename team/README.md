# team/ — AI 웹앱개발팀 운영 폴더

앱 빌드와 무관한 팀 운영 파일입니다. 규칙은 저장소 루트의 [AGENTS.md](../AGENTS.md).

| 경로 | 내용 |
|---|---|
| `조직도/웹앱개발팀_조직도.html` | 조직도 화면(사무실·조직도·업무 흐름·직원 소개·결재함·진행표). 브라우저로 열기 |
| `조직도/*.json` | 조직·직원·한도 대타 규칙·사용량(리드가 갱신) |
| `기록/` | 진행표 · 결재대장 · 결정대기 · 재개메모 · 인계 템플릿 |
| `tools/build_org.py` | 기록·JSON을 읽어 조직도 HTML 다시 만들기 |
| `tools/route.py` | 지금 한도 기준으로 공정마다 맡을 AI |
| `tools/org_server.py` | **실시간 조직도** — http://localhost:8787 , 기록·사용량이 바뀌면 20초 안에 화면이 스스로 새로 고침 |
| `tools/autostart.sh` | 실시간 서버를 맥 로그인 때마다 자동 실행 `on`/`off`/`status` (지금 켜져 있음, 로그 `~/Library/Logs/team-org-server.log`) |
| `tools/record_usage.py` | Claude·Antigravity 사용량 기록 (Codex는 `~/.codex/sessions`에서 자동) |
| `tools/ask_codex.sh` | Codex에 카드·리뷰 맡기기 (`work`는 `codex/` 브랜치에서만) |

```bash
python3 team/tools/org_server.py      # 실시간 화면
python3 team/tools/build_org.py
python3 team/tools/route.py
```
