#!/usr/bin/env python3
"""한도 기반 업무 배정: 공정마다 지금 맡길 AI를 고른다.
사용: python3 team/tools/route.py [공정이름]   (없으면 전체 표)
읽기: team/조직도/사용량.json(+Codex 기록 자동), team/조직도/대체규칙.json"""
import json, sys, datetime as dt
from pathlib import Path
TEAM = Path(__file__).resolve().parent.parent
ORG = TEAM / "조직도"
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_org import codex_usage

def load():
    rule = json.loads((ORG / "대체규칙.json").read_text(encoding="utf-8"))
    u = json.loads((ORG / "사용량.json").read_text(encoding="utf-8"))
    u["codex"] = codex_usage()
    return rule, u

def pool_state(pool, rule, u):
    p = rule["풀"][pool]; e = u.get(p["엔진"], {})
    wins = [w for w in e.get("windows", []) if any(k in w["label"] for k in p["창"])]
    now = dt.datetime.now(dt.timezone.utc)
    # 초기화 시각이 지난 창은 0%로 본다
    used = [0 if (w.get("resets_at") and dt.datetime.fromisoformat(w["resets_at"].replace("Z", "+00:00")) <= now) else w["used"] for w in wins]
    if not wins:
        return None, "측정 불가"
    stale = True
    if e.get("checked"):
        stale = (now - dt.datetime.fromisoformat(e["checked"])).total_seconds() > rule["유효시간"] * 3600
    return max(used), ("갱신 필요" if stale else "")

def level(v, rule):
    if v is None: return "주의"
    return "중지" if v >= rule["중지"] else "주의" if v >= rule["주의"] else "여유"

def route(rule, u):
    out = []
    for g in rule["공정"]:
        cands = [g["주"]] + g["대타"]; info = []
        for c in cands:
            v, note = pool_state(c, rule, u)
            lv = level(v, rule) if not note else ("주의" if level(v, rule) == "여유" else level(v, rule))
            info.append((c, v, lv, note))
        pick = next((i for i in info if i[2] == "여유"), None) or next((i for i in info if i[2] == "주의"), None)
        out.append({"공정": g["공정"], "주": g["주"], "배정": pick[0] if pick else None,
                    "대타중": bool(pick and pick[0] != g["주"]),
                    "방법": g["방법"].get(pick[0], "") if pick else "모든 후보 중지 수준 — 대표 보고 후 대기",
                    "후보": [{"풀": c, "사용": v, "수준": lv, "비고": n} for c, v, lv, n in info]})
    return out

if __name__ == "__main__":
    rule, u = load(); r = route(rule, u)
    if len(sys.argv) > 1:
        r = [x for x in r if sys.argv[1] in x["공정"]]
    for x in r:
        cand = ", ".join(f"{c['풀']} {c['사용'] if c['사용'] is not None else '?'}% {c['수준']}{'·'+c['비고'] if c['비고'] else ''}" for c in x["후보"])
        print(f"{x['공정']}: {x['배정'] or '없음'}{' (대타)' if x['대타중'] else ''} → {x['방법']}  [{cand}]")
