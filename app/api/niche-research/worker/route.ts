// API cho máy quét từ xa (vd nceminipc): nhận việc → tự quét Amazon/SellerSprite/AI tại máy → gửi kết quả về đây.
// Chỉ xác thực bằng NICHE_SCANNER_TOKEN (không dùng tài khoản người dùng). Một route, chọn việc bằng "action":
//   claim    → nhận 1 ngách tới hạn (tôn trọng hạn mức 300 ngách/ngày và "mỗi team một lượt cùng lúc")
//   complete → gửi kết quả lượt đã nhận
//   fail     → báo lượt lỗi (máy quét tự dừng đêm nếu lỗi nặng)
//   token    → xin token SellerSprite của server (máy quét KHÔNG tự đăng nhập SellerSprite)
import { ApiError, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { authorizeScanner, recordScannerHeartbeat } from "@/lib/niche-research/scanner-auth";
import { claimRemoteRun, completeRun, failRun, getRemoteRun } from "@/lib/niche-research/store";
import type { NicheResearchRow } from "@/lib/niche-research/types";
import { WATCH_DAILY_LIMIT, WATCH_RUN_OPTIONS } from "@/lib/niche-research/watch";
import { countWatchRunsToday, listDueWatchItems } from "@/lib/niche-research/watch-store";
import { getSellerSpriteExtensionToken, refreshSellerSpriteExtensionToken } from "@/lib/sellersprite";

export const runtime = "nodejs";

/** Kết quả một ngách ~100 ASIN ≈ 200–400 KB; chặn trên để một request lỗi không làm đầy RAM server. */
const MAX_BODY_BYTES = 20_000_000;
const MAX_ROWS = 2_000;

interface WorkerBody {
  action?: string;
  runId?: string;
  rows?: unknown;
  progress?: unknown;
  log?: unknown;
  error?: unknown;
  expiredToken?: unknown;
}

const asLog = (value: unknown) =>
  Array.isArray(value) ? value.filter((l): l is string => typeof l === "string").map((l) => l.slice(0, 500)).slice(-60) : [];

function validRows(value: unknown): NicheResearchRow[] {
  if (!Array.isArray(value)) throw new ApiError("Thiếu danh sách ASIN.", 400);
  if (value.length > MAX_ROWS) throw new ApiError(`Quá nhiều ASIN (${value.length} > ${MAX_ROWS}).`, 400);
  for (const row of value) {
    const asin = (row as NicheResearchRow | null)?.hit?.asin;
    if (typeof asin !== "string" || !/^[A-Z0-9]{10}$/.test(asin)) throw new ApiError("Dữ liệu ASIN không hợp lệ.", 400);
  }
  return value as NicheResearchRow[];
}

export async function POST(request: Request) {
  try {
    const host = authorizeScanner(request);
    const body = (await readJsonBody(request, MAX_BODY_BYTES)) as WorkerBody;

    if (body.action === "claim") {
      const doneToday = await countWatchRunsToday();
      if (doneToday >= WATCH_DAILY_LIMIT) {
        await recordScannerHeartbeat(host, `Đủ hạn mức ${WATCH_DAILY_LIMIT} ngách hôm nay`);
        return Response.json({ status: "done", reason: "daily_limit", doneToday });
      }
      const [item] = await listDueWatchItems(1);
      if (!item) {
        await recordScannerHeartbeat(host, "Không còn ngách tới hạn");
        return Response.json({ status: "done", reason: "nothing_due", doneToday });
      }
      const options = { ...WATCH_RUN_OPTIONS, productType: item.productType ?? undefined };
      const claimed = await claimRemoteRun({ teamId: item.teamId, watchItemId: item.id, keyword: item.keyword, options });
      if ("busy" in claimed) {
        await recordScannerHeartbeat(host, `Chờ lượt "${claimed.busy}" chạy xong`);
        return Response.json({ status: "busy", keyword: claimed.busy });
      }
      await recordScannerHeartbeat(host, `Đang quét "${item.keyword}"`);
      return Response.json({ status: "job", runId: claimed.runId, keyword: item.keyword, options, doneToday });
    }

    if (body.action === "token") {
      // Chỉ làm mới khi máy quét báo đúng token đang dùng đã hỏng (tránh làm mới dồn dập)
      const expired = typeof body.expiredToken === "string" ? body.expiredToken : "";
      const token = expired ? await refreshSellerSpriteExtensionToken(expired) : await getSellerSpriteExtensionToken();
      return Response.json({ token });
    }

    const run = body.runId ? await getRemoteRun(String(body.runId)) : null;
    if (!run) throw new ApiError("Không tìm thấy lượt của máy quét.", 404);

    if (body.action === "complete") {
      const rows = validRows(body.rows);
      const progress = typeof body.progress === "string" ? body.progress.slice(0, 300) : `${rows.length} ASIN`;
      await completeRun(run.id, rows, progress, asLog(body.log), run.watch_item_id);
      await recordScannerHeartbeat(host, `Xong 1 ngách (${rows.length} ASIN)`);
      return Response.json({ ok: true });
    }

    if (body.action === "fail") {
      const message = typeof body.error === "string" && body.error ? body.error : "Máy quét báo lỗi không rõ.";
      await failRun(run.id, message, asLog(body.log), run.watch_item_id);
      await recordScannerHeartbeat(host, `Lỗi: ${message}`);
      return Response.json({ ok: true });
    }

    throw new ApiError("action không hợp lệ.", 400);
  } catch (error) {
    return routeErrorResponse(error, "Máy quét: xử lý thất bại.", 500);
  }
}
