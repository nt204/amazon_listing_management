#!/bin/bash
# Cài dịch vụ tự thay cookie Helium 10 khi hết hạn (chạy nền, tự bật lại khi Mac khởi động).
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LABEL="com.amazon.h10.cookie"
TARGET_DIR="$HOME/Library/LaunchAgents"
TARGET_PLIST="$TARGET_DIR/$LABEL.plist"

mkdir -p "$TARGET_DIR" "$HOME/Library/Logs"
chmod +x "$SCRIPT_DIR/start_h10_cookie_service.sh" 2>/dev/null || true

echo "============================================================"
echo "CÀI ĐẶT DỊCH VỤ TỰ THAY COOKIE HELIUM 10"
echo "============================================================"

echo "[1/3] Gỡ bỏ worker cũ (nếu có)..."
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || launchctl unload "$TARGET_PLIST" 2>/dev/null || true
sleep 1

echo "[2/3] Tạo file dịch vụ tại $TARGET_PLIST..."
cat <<PLIST > "$TARGET_PLIST"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>

    <key>ProgramArguments</key>
    <array>
        <string>/bin/bash</string>
        <string>$SCRIPT_DIR/start_h10_cookie_service.sh</string>
    </array>

    <!-- Luôn chạy nền: canh cookie H10 và nhận lượt bấm Thử lại từ server; tự bật lại nếu bị tắt -->
    <key>KeepAlive</key>
    <true/>
    <key>RunAtLoad</key>
    <true/>
    <key>ThrottleInterval</key>
    <integer>60</integer>

    <key>StandardOutPath</key>
    <string>$HOME/Library/Logs/mac-h10-cookie.log</string>
    <key>StandardErrorPath</key>
    <string>$HOME/Library/Logs/mac-h10-cookie.log</string>

    <key>WorkingDirectory</key>
    <string>$SCRIPT_DIR</string>

    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin</string>
        <key>HOME</key>
        <string>$HOME</string>
    </dict>
</dict>
</plist>
PLIST

echo "[3/3] Kích hoạt dịch vụ..."
launchctl load -w "$TARGET_PLIST"

echo ""
echo "=> ĐÃ CÀI ĐẶT THÀNH CÔNG! Dịch vụ đang chạy nền."
echo "Xem log: tail -f ~/Library/Logs/mac-h10-cookie.log"
echo "============================================================"
