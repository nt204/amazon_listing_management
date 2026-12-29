#!/bin/bash
set -e

LABEL="com.amazon.h10.cookie"
TARGET_PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

if [ -f "$TARGET_PLIST" ]; then
  launchctl unload "$TARGET_PLIST" 2>/dev/null || true
  rm -f "$TARGET_PLIST"
  echo "=> Đã dừng và gỡ dịch vụ cookie H10."
else
  echo "=> Không tìm thấy dịch vụ cookie H10."
fi
