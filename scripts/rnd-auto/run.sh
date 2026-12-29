#!/bin/bash
# Một lượt AI R&D tự động cho một store, bằng Claude CLI, dừng ở bản nháp.
#   bash scripts/rnd-auto/run.sh STORE [--ban=dem] [--tu=nhap-2812] [--cap=150] [--quet] [--gui]
#   --quet  quét lại danh sách trước (không tốn AI)      --gui  gửi bản nháp lên app chờ duyệt khi xong
#   RND_AUTO_MODEL, RND_AUTO_EFFORT, RND_AUTO_USD (mức dừng, tính theo giá API), RND_AUTO_MINUTES
# Dừng giữa chừng (hết hạn mức, mất mạng): chạy lại đúng lệnh cũ, đợt đang dở được làm tiếp.
set -euo pipefail
cd "$(dirname "$0")/../.."
STORE="$(printf '%s' "${1:?Cần tên store}" | tr '[:lower:]' '[:upper:]')"; shift
[[ "$STORE" =~ ^[A-Z0-9_-]+$ ]] || { echo "Tên store không hợp lệ."; exit 1; }
BAN=dem; TU=(); CAP=150; QUET=; GUI=
for a in "$@"; do case "$a" in --ban=*) BAN="${a#*=}";; --tu=*) TU=(--tu="${a#*=}");; --cap=*) CAP="${a#*=}";; --quet) QUET=1;; --gui) GUI=1;; *) echo "Không hiểu cờ $a"; exit 1;; esac; done
[[ "$BAN" =~ ^[a-z0-9-]+$ ]] || { echo "Tên bản chỉ gồm chữ thường, số, gạch ngang."; exit 1; }
# Lịch chạy (launchd) không có PATH của shell đăng nhập
for p in "$HOME/.local/bin" "$HOME/.local/nodejs24/bin" /opt/homebrew/bin; do [ -d "$p" ] && PATH="$PATH:$p"; done; export PATH
DIR="output/rnd-store/$STORE/$BAN"; LOCK="output/rnd-store/_auto.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  P="$(cat "$LOCK/pid" 2>/dev/null || true)"
  if [ -n "$P" ] && kill -0 "$P" 2>/dev/null; then echo "Đang có lượt khác chạy (pid $P)."; exit 1; fi
fi
echo $$ > "$LOCK/pid"; trap 'rm -f "$LOCK/pid"; rmdir "$LOCK" 2>/dev/null || true' EXIT
T() { bash scripts/rnd-store.sh "$@" --store="$STORE" --ban="$BAN" </dev/null; }

T mo-ban ${TU[@]+"${TU[@]}"}
[ -z "$QUET" ] || T quet > "$DIR/quet.txt"
T lay-dot --cap="$CAP"
LOG="$DIR/chay-$(date +%Y%m%d-%H%M).jsonl"
echo "Bắt đầu $(date '+%H:%M'), nhật ký $LOG"
# Chạy sạch như tài khoản mới: không bộ nhớ riêng, không plugin, không MCP, không khoá API lẫn vào gói thuê bao.
set +e
sed -e "s/{{STORE}}/$STORE/g" -e "s/{{BAN}}/$BAN/g" scripts/rnd-auto/prompt.md |
env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT -u CLAUDE_CODE_SESSION_ID -u CLAUDE_CODE_CHILD_SESSION \
  -u CLAUDE_CODE_MESSAGING_SOCKET -u CLAUDE_CODE_MESSAGING_TOKEN -u CLAUDE_EFFORT \
  CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 RND_AUTO_STORE="$STORE" RND_AUTO_BAN="$BAN" BASH_DEFAULT_TIMEOUT_MS=300000 BASH_MAX_TIMEOUT_MS=600000 \
  perl -e 'alarm shift; exec @ARGV' "$((${RND_AUTO_MINUTES:-180} * 60))" \
  claude -p --model "${RND_AUTO_MODEL:-claude-opus-5-6}" --effort "${RND_AUTO_EFFORT:-high}" --max-budget-usd "${RND_AUTO_USD:-40}" \
  --setting-sources local --strict-mcp-config --permission-mode dontAsk --tools "Bash,Read,Write,Edit,Grep,Glob" \
  --allowedTools "Bash(bash scripts/rnd-auto/tool.sh *)" "Read" "Grep" "Glob" "Edit(/$DIR/**)" "Write(/$DIR/**)" \
  --disallowedTools "Read(.env*)" \
  --output-format stream-json --verbose > "$LOG"
CODE=$?
set -e
node -e '
const rows=require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean).flatMap(l=>{try{return [JSON.parse(l)]}catch{return []}});
const r=rows.findLast(x=>x.type==="result"); const calls=rows.filter(x=>x.type==="assistant").flatMap(x=>x.message.content).filter(c=>c.type==="tool_use").length;
if(!r){console.log("(!) Claude dừng giữa chừng, chưa có kết quả cuối. Đã gọi tool "+calls+" lần.");process.exit(0)}
const u=r.usage??{}; console.log(`Kết thúc: ${r.subtype}, ${Math.round(r.duration_ms/6e4)} phút, ${r.num_turns} bước, ${calls} lần gọi tool, quy ra giá API $${(r.total_cost_usd??0).toFixed(2)}, đọc mới ${u.input_tokens}+${u.cache_creation_input_tokens}, đọc lại ${u.cache_read_input_tokens}, viết ${u.output_tokens}, bị chặn quyền ${(r.permission_denials??[]).length}`);
console.log(r.result??"");' "$LOG"
T con-lai --limit=0 || true
[ $CODE -eq 0 ] || { echo "(!) Claude thoát mã $CODE."; exit $CODE; }
[ -z "$GUI" ] || { T soat; T nhap; }
