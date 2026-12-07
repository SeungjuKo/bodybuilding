#!/bin/zsh
# 조직도 실시간 서버를 맥 로그인 때마다 자동 실행 (launchd)
# 사용: team/tools/autostart.sh on | off | status
# macOS가 바탕화면 폴더의 파이썬 직접 실행을 막아서 Node 포장(org_server.mjs)으로 띄운다.
set -u
HERE="${0:A:h}"; ROOT="${HERE:h:h}"
LABEL=com.headteam.org-server; PL=~/Library/LaunchAgents/$LABEL.plist; LOG=~/Library/Logs/team-org-server.log
NODE="$(command -v node || echo /usr/local/bin/node)"
case "${1:-status}" in
  on)
    mkdir -p ~/Library/LaunchAgents ~/Library/Logs
    cat > "$PL" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$HERE/org_server.mjs</string><string>8787</string></array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$LOG</string><key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
PLIST
    launchctl bootout gui/$(id -u)/$LABEL 2>/dev/null
    launchctl bootstrap gui/$(id -u) "$PL" && echo "켜짐 → http://localhost:8787" ;;
  off)
    launchctl bootout gui/$(id -u)/$LABEL 2>/dev/null; rm -f "$PL"; echo "꺼짐(자동 실행 해제)" ;;
  status)
    launchctl print gui/$(id -u)/$LABEL 2>/dev/null | grep -m1 "state =" || echo "자동 실행 꺼져 있음"
    tail -3 "$LOG" 2>/dev/null ;;
esac
