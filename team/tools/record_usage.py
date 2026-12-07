#!/usr/bin/env python3
"""사용량 기록: team/조직도/사용량.json의 한 엔진 값을 바꾼다 (Codex는 자동이라 필요 없음).

사용: python3 team/tools/record_usage.py <claude|anti> "라벨=사용%@초기화시각" ...
예:   python3 team/tools/record_usage.py claude "5시간=87@2026-12-07T03:39:59Z" "주간 · 전체 모델=88@2026-12-07T16:59:59Z"
      python3 team/tools/record_usage.py anti "Gemini 5시간=6@2026-12-06T16:49Z" "Claude·GPT 주간=50@"
- 넘긴 라벨만 바꾸고, 나머지 창은 그대로 둔다. checked는 지금 시각.
"""
import datetime, json, re, sys
from pathlib import Path

PATH = Path(__file__).resolve().parent.parent / "조직도" / "사용량.json"


def main(argv):
    if len(argv) < 2 or argv[0] not in ("claude", "anti"):
        print(__doc__); return 2
    eng, items = argv[0], argv[1:]
    data = json.loads(PATH.read_text(encoding="utf-8")) if PATH.exists() else {}
    e = data.setdefault(eng, {"source": "", "checked": "", "windows": []})
    wins = {w["label"]: w for w in e.get("windows", [])}
    order = [w["label"] for w in e.get("windows", [])]
    for it in items:
        m = re.fullmatch(r"(.+?)=(\d{1,3})@(.*)", it.strip())
        if not m:
            print(f"형식 오류: {it}  (라벨=사용%@초기화시각)"); return 2
        label, used, reset = m.group(1).strip(), int(m.group(2)), m.group(3).strip()
        if label not in wins:
            order.append(label)
        wins[label] = {"label": label, "used": used, "resets_at": reset}
    e["windows"] = [wins[l] for l in order]
    e["checked"] = datetime.datetime.now().astimezone().isoformat(timespec="minutes")
    PATH.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{eng} 사용량 기록: " + ", ".join(f"{w['label']} {w['used']}%" for w in e["windows"]))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
