#!/usr/bin/env python3
"""웹앱개발팀 조직도 화면 자동 갱신.

읽는 파일(읽기만):
  team/기록/진행표.md · 결재대장.md · 결정대기.md · 재개메모.md
  team/조직도/조직.json · 캐릭터.json · 사용량.json · 대체규칙.json · _template.html
  ~/.codex/sessions (Codex 사용량 자동)
쓰는 파일: team/조직도/웹앱개발팀_조직도.html (덮어씀, 생성물)

사용: python3 team/tools/build_org.py   (어디서 실행해도 됨)
"""
import json, re, sys, datetime
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))

TEAM = Path(__file__).resolve().parent.parent          # team
ROOT = TEAM.parent                                     # 저장소 루트
ORG = TEAM / "조직도"
LOGS = TEAM / "기록"


def table_rows(path):
    """마크다운 파일의 첫 번째 표 → (머리행, 본문행 목록). 파일이 없으면 빈 표."""
    if not path.exists():
        return [], []
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if s.startswith("|") and s.endswith("|"):
            cells = [c.strip() for c in s[1:-1].split("|")]
            if all(re.fullmatch(r":?-{2,}:?", c) for c in cells if c):
                continue
            rows.append(cells)
        elif rows:
            break  # 첫 표만
    return (rows[0], rows[1:]) if rows else ([], [])


def last_table_rows(path, n):
    """파일 마지막 표의 끝 n행 (재개메모의 작업 기록)."""
    if not path.exists():
        return []
    rows, cur = [], []
    for line in path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if s.startswith("|") and s.endswith("|"):
            cells = [c.strip() for c in s[1:-1].split("|")]
            if not all(re.fullmatch(r":?-{2,}:?", c) for c in cells if c):
                cur.append(cells)
        elif cur:
            rows, cur = cur, []
    if cur:
        rows = cur
    body = rows[1:]
    return [r[:3] if len(r) >= 3 else r + [""] * (3 - len(r)) for r in body[-n:]][::-1]


def codex_usage():
    """Codex CLI 기록(~/.codex/sessions)의 가장 최근 rate_limits → 사용량 창."""
    base = Path.home() / ".codex" / "sessions"
    files = sorted(base.glob("*/*/*/*.jsonl"), key=lambda f: f.stat().st_mtime, reverse=True)[:5] if base.exists() else []
    for f in files:
        last = None
        for line in f.read_text(encoding="utf-8", errors="ignore").splitlines():
            if '"rate_limits"' in line:
                last = line
        if not last:
            continue
        try:
            obj = json.loads(last)
        except json.JSONDecodeError:
            continue
        def find(o):
            if isinstance(o, dict):
                if "rate_limits" in o and isinstance(o["rate_limits"], dict):
                    return o["rate_limits"]
                for v in o.values():
                    r = find(v)
                    if r: return r
            elif isinstance(o, list):
                for v in o:
                    r = find(v)
                    if r: return r
        rl = find(obj)
        if not rl:
            continue
        win = []
        for key in ("primary", "secondary"):
            w = rl.get(key) or {}
            if "used_percent" in w:
                mins = w.get("window_minutes") or 0
                label = "5시간" if mins == 300 else "주간" if mins == 10080 else f"{mins // 60}시간"
                ra = w.get("resets_at")
                win.append({"label": label, "used": round(w["used_percent"]),
                            "resets_at": datetime.datetime.fromtimestamp(ra, datetime.timezone.utc).isoformat() if ra else ""})
        checked = datetime.datetime.fromtimestamp(f.stat().st_mtime).astimezone().isoformat(timespec="minutes")
        return {"source": "Codex CLI 마지막 실행 기록(자동)", "checked": checked, "windows": win}
    return {"source": "Codex 기록 없음", "checked": "", "windows": []}


def build_data():
    head, body = table_rows(LOGS / "진행표.md")
    progress = []
    for r in body:
        if not r or not r[0]:
            continue
        r = r + [""] * (len(head) - len(r))
        progress.append({"name": r[0], "cells": r[1:len(head) - 1], "note": r[len(head) - 1]})

    khead, kbody = table_rows(LOGS / "결재대장.md")
    idx = {h: i for i, h in enumerate(khead)}
    def col(r, name):
        i = idx.get(name)
        return r[i] if i is not None and i < len(r) else ""
    approvals = [{"no": col(r, "번호"), "date": col(r, "날짜"), "what": col(r, "무엇을"), "result": col(r, "결과")}
                 for r in kbody if col(r, "번호")]

    decisions = []
    dpath = LOGS / "결정대기.md"
    if dpath.exists():
        for line in dpath.read_text(encoding="utf-8").splitlines():
            m = re.match(r"\s*-\s*\[( |x|X)\]\s*(.+)", line)
            if m:
                decisions.append({"done": m.group(1).lower() == "x", "text": m.group(2).strip()})

    upath = ORG / "사용량.json"
    usage = json.loads(upath.read_text(encoding="utf-8")) if upath.exists() else {}
    usage["codex"] = codex_usage()

    data = {
        "usage": usage,
        "built": datetime.datetime.now().strftime("%Y-%m-%d %H:%M"),
        "org": json.loads((ORG / "조직.json").read_text(encoding="utf-8")),
        "chars": json.loads((ORG / "캐릭터.json").read_text(encoding="utf-8")),
        "cols": head or ["작업"],
        "progress": progress,
        "approvals": approvals,
        "decisions": decisions,
        "log": last_table_rows(LOGS / "재개메모.md", 6),
    }
    try:
        import route as _route
        _rule, _u = _route.load()
        data["routing"] = _route.route(_rule, _u)
    except Exception as e:  # 규칙 파일이 없거나 깨져도 화면은 만든다
        data["routing"] = []
    return data


def render(data):
    tpl = (ORG / "_template.html").read_text(encoding="utf-8")
    js = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    return tpl.replace("__DATA__", js)


def main():
    data = build_data()
    out = ORG / "웹앱개발팀_조직도.html"
    out.write_text(render(data), encoding="utf-8")
    pend = sum(not d["done"] for d in data["decisions"])
    print(f"조직도 갱신 {data['built']} · 진행표 {len(data['progress'])}행 · 결재 {len(data['approvals'])}건 · 결정 대기 {pend}건 → {out}")

if __name__ == "__main__":
    sys.exit(main())
