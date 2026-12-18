#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLIST_NAME="com.amazon.brandasset.crawler.plist"
TARGET_DIR="$HOME/Library/LaunchAgents"
TARGET_PLIST="$TARGET_DIR/$PLIST_NAME"
mkdir -p "$TARGET_DIR"

echo "CÀI LỊCH TẢI BRAND ASSET (video SB05) MỖI NGÀY 06:00"
chmod +x "$SCRIPT_DIR/run_brand_assets_daily.sh"
launchctl unload "$TARGET_PLIST" 2>/dev/null || true

cat <<PLIST > "$TARGET_PLIST"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.amazon.brandasset.crawler</string>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/bash</string>
        <string>$SCRIPT_DIR/run_brand_assets_daily.sh</string>
    </array>
    <key>StartCalendarInterval</key>
    <dict>
        <key>Hour</key>
        <integer>6</integer>
        <key>Minute</key>
        <integer>0</integer>
    </dict>
    <key>ProcessType</key>
    <string>Background</string>
    <key>LowPriorityIO</key>
    <true/>
    <key>StandardOutPath</key>
    <string>$HOME/Library/Logs/mac-brand-assets.log</string>
    <key>StandardErrorPath</key>
    <string>$HOME/Library/Logs/mac-brand-assets.log</string>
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

launchctl load "$TARGET_PLIST"
echo "✅ Xong. Log: $HOME/Library/Logs/mac-brand-assets.log"
echo "Chạy thử 1 store ngay: $SCRIPT_DIR/run_brand_assets_daily.sh --store=HSOSTORE"
