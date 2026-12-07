#!/bin/zsh
# Codex(ChatGPT 구독 로그인)에게 카드 맡기기
# 사용: team/tools/ask_codex.sh <read|work> <지시파일> <결과파일>
#   read : 읽기 전용(파일 수정 불가). 교차 리뷰·의견용
#   work : 저장소 안에서 파일 쓰기·명령 실행 가능. 반드시 codex/ 브랜치에서만 (main이면 거부)
# 지시 앞에 AGENTS.md를 붙여 보낸다. 실패해도 자동 재시도하지 않는다.
# .env*·.secrets/ 내용은 지시 파일에 절대 넣지 않는다.
set -u
HERE="${0:A:h}"; TEAM="${HERE:h}"; ROOT="${TEAM:h}"
mode="${1:-}"; prompt="${2:-}"; out="${3:-}"
[[ -f "$prompt" && -n "$out" ]] || { echo "사용: ask_codex.sh <read|work> <지시파일> <결과파일>"; exit 2; }
branch="$(git -C "$ROOT" branch --show-current)"
case "$mode" in
  read) sandbox=(-s read-only -C "$ROOT") ;;
  work)
    [[ "$branch" == codex/* ]] || { echo "work는 codex/ 브랜치에서만. 지금: $branch  →  git switch -c codex/<카드이름>"; exit 2; }
    sandbox=(-s workspace-write -C "$ROOT") ;;
  *) echo "mode는 read 또는 work"; exit 2 ;;
esac
{ cat "$ROOT/AGENTS.md"; echo; echo "===== 현재 브랜치: $branch ====="; echo "===== 작업 지시 ====="; cat "$prompt"; } \
  | codex exec "${sandbox[@]}" - > "$out" 2> "${out}.log"
rc=$?
echo "codex 종료코드 $rc · 결과 $out ($(wc -c < "$out" | tr -d ' ') bytes) · 로그 ${out}.log"
grep -iE "usage limit|rate limit|quota|login|unauthorized" "${out}.log" | head -3
exit $rc
