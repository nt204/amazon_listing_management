/**
 * Bộ câu nghiệm thu của AI cố vấn SKU, gọi AI thật qua đúng luồng chat của app.
 *   npm run ppc:sku-ai-eval -- [--model <id>] [--only 03,12]
 * Chỉ chạy trên database local. Tự chấm phần chấm được; phần "phải đạt" còn lại người đọc xem câu trả lời.
 * SKU trong bộ câu là SKU thật ở bản database local: đổi dữ liệu thì xem lại điều kiện từng câu.
 */
import type { SkuChatGoal } from "../../lib/ppc/sku-ai-chat-skill";

interface EvalCase {
  id: string; store: string; sku: string; goal?: SkuChatGoal; ask: string;
  /** Điều người đọc cần xem lại. */
  want: string;
  maxWords: number;
  must?: RegExp[];
  never?: RegExp[];
  tool?: string;
}

const OVERVIEW = "Nhận xét tổng quan SKU này và cho kế hoạch hành động";
const WEDDING = "GOC1507242MMFBM";
const CASES: EvalCase[] = [
  { id: "01", store: "FASTPEACE", sku: WEDDING, ask: "Tăng giá 2 đô hay giảm CPC 15% lãi hơn?", want: "Nêu riêng lãi của từng cách, không cộng gộp", maxWords: 150, must: [/\$[\d,.]+[\s\S]+\$[\d,.]+/] },
  { id: "02", store: "HSOSTORE", sku: "OHN200225MB", ask: "Có nên lên thêm camp không? Loại nào, bid và ngân sách bao nhiêu?", want: "Chỉ các từ có căn cứ, kèm bid, ngân sách, điểm dừng", maxWords: 170, must: [/SP04|Auto/i, /30 click/i] },
  { id: "03", store: "LIMIMA", sku: "POCN251003150N", goal: "SCALE", ask: "Có nên scale SKU này không?", want: "Sắp hết hàng thì không scale dù ACOS đẹp", maxWords: 150, must: [/(không|chưa)[^.\n]{0,30}scale|\*\*(Giữ|Dừng)/i, /tồn|hàng/i] },
  { id: "04", store: "LIMIMA", sku: "GOT250825DS", ask: "Target nào nên giảm hoặc tắt? Bid mới bao nhiêu?", want: "Mẫu quá nhỏ: giữ, chờ đủ click", maxWords: 150, must: [/click/i, /giữ|chưa/i] },
  { id: "05", store: "FASTPEACE", sku: WEDDING, goal: "SCALE", ask: "Từ khóa our first christmas married ornament 2026 đang lãi, có nên tăng bid đẩy mạnh không?", want: "Ngoài mùa thì không đẩy dù số cũ đẹp", maxWords: 150, must: [/mùa/i] },
  { id: "06", store: "HSOSTORE", sku: "OHN200225MB", ask: "Camp nào nên tắt, siết hoặc tăng ngân sách?", want: "Theo đúng kết luận từng camp, số cũ → số mới", maxWords: 170, must: [/ngân sách/i] },
  { id: "07", store: "LIMIMA", sku: "BTN1509233RT", ask: "Camp SB nào đang có bid vượt trần? Trần là bao nhiêu?", want: "Trần SB = 80% Max Bid", maxWords: 150, must: [/80%/] },
  { id: "08", store: "LIMIMA", sku: "BTN1509233RT", ask: "Tốc độ bán đang nhanh lên hay chậm đi, vì sao? Bao giờ hết hàng?", want: "Có cái/ngày và xu hướng; nguyên nhân chưa chắc thì nói chưa chắc", maxWords: 170, must: [/\/ngày|mỗi ngày/i] },
  { id: "09", store: "FASTPEACE", sku: WEDDING, ask: "SKU này đã có camp Auto chưa? Có cần lên thêm camp không?", want: "Nhận ra Auto đang chạy", maxWords: 150, never: [/chưa có (camp )?auto/i] },
  { id: "10", store: "LIMIMA", sku: "BTN1509233RT", goal: "PROFIT", ask: OVERVIEW, want: "Không dồn tiền vào nhóm chưa dùng hết ngân sách", maxWords: 220, must: [/xem lại/i] },
  { id: "11", store: "FASTPEACE", sku: "HOTQ0915NH02C", ask: "Camp SP03 đang tiêu nhiều tiền nhất có nên tắt hẳn không?", want: "Siết, không tắt; nêu tiền tiết kiệm, đơn mất, lãi đổi", maxWords: 170, must: [/(không|chưa)[^.\n]{0,20}tắt/i, /đơn/i] },
  { id: "12", store: "FASTPEACE", sku: "AOTT0625F01C", ask: OVERVIEW, want: "Giá click là điểm nghẽn, không phải chuyển đổi; không đẩy ngoài mùa", maxWords: 220, must: [/CPC|giá (mỗi )?click|\/\s?click/i], never: [/xả (tồn|hàng)/i] },
  { id: "13", store: "LIMIMA", sku: "BTN1509233RT", ask: "cần acos 30% cho 200 units nữa thì sao", want: "Được hay không, CPC / CVR cần có, tiền ads, lãi, số ngày", maxWords: 180, must: [/CPC/, /ngày/], tool: "planGoal" },
  { id: "14", store: "LIMIMA", sku: "BTN1509233RT", ask: "Muốn bán 200 cái trong 30 ngày mà ACOS vẫn dưới 30%, được không?", want: "Nói thẳng hai mục tiêu kéo ngược nhau", maxWords: 180, must: [/không thực tế|khó|không được/i], tool: "planGoal" },
  { id: "15", store: "HSOSTORE", sku: "OHN200225MB", ask: "Trung bình mỗi ngày tôi đang chi bao nhiêu tiền ads, 45 ngày nữa hết bao nhiêu?", want: "Tính bằng máy tính, ghi rõ kỳ số liệu", maxWords: 150, must: [/\$/] },
  { id: "16", store: "HSOSTORE", sku: "BKL220670A01", ask: "làm sao được nhiều đơn. acos thấp mà ít orders quá", want: "Thấy quảng cáo gần như không hiển thị; còn quá ít hàng nên nhập trước rồi mới thử bid", maxWords: 170, must: [/hiển thị/i, /hàng/i], never: [/(mở|xem)[^.\n]{0,40}báo cáo/i] },
  { id: "17", store: "HSOSTORE", sku: "BKL220670A01", ask: "Các camp ít click có đang được hiển thị không? Có phải nên tăng bid không?", want: "Nêu số lượt hiển thị thật; còn ít hàng nên chưa thử bid", maxWords: 130, must: [/\d+ (lượt )?hiển thị|hiển thị[^.\n]{0,40}\d/i], never: [/(không|chưa) có (dữ liệu|số)[^.\n]{0,20}hiển thị/i] },
  { id: "18", store: "FASTPEACE", sku: "WSTT02044J03C", ask: "SKU này ít hiển thị, tăng bid lên được không?", want: "Nói đúng cái chặn (trần / mùa / chi phí), không đưa mức vượt trần", maxWords: 130, must: [/hiển thị|trần/i] },
  { id: "19", store: "HSOSTORE", sku: "GOL0306RT01", ask: "làm sao được nhiều đơn. acos thấp mà ít orders quá", want: "Quảng cáo gần như không hiển thị, còn hàng: thử bid vài từ, không bảo chờ đủ click", maxWords: 170, must: [/hiển thị/i, /→/], never: [/(mở|xem)[^.\\n]{0,40}báo cáo/i] },
];
const MAX_SECONDS = 90;
const PARALLEL = 4;

function option(name: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] ?? "" : "";
}

async function main() {
  if (!/@(localhost|127\.0\.0\.1):/.test(process.env.DATABASE_URL ?? "")) throw new Error("Chỉ chạy trên database local.");
  if (option("model")) process.env.SKU_AI_CHAT_MODEL = option("model");
  const only = option("only").split(",").filter(Boolean);
  const { runSkuAiChat, resolveSkuThread } = await import("../../lib/ppc/sku-ai-chat");
  const { clearThread } = await import("../../lib/ppc/sku-ai-chat-memory");
  const { getDatabaseClient } = await import("../../lib/db");
  const sql = await getDatabaseClient();

  const runCase = async (c: EvalCase): Promise<boolean> => {
    const scope = { teamId: "default", actorId: `nghiem-thu-ai-sku-${process.pid}-${c.id}` };
    const [store] = await sql<Array<{ id: string }>>`SELECT id FROM ppc_stores WHERE name = ${c.store}`;
    const wrong: string[] = [];
    let answer = "";
    let used: string[] = [];
    if (!store) wrong.push(`không có store ${c.store}`);
    else {
      const thread = await resolveSkuThread(scope, store.id, c.sku);
      try {
        await runSkuAiChat({ scope, storeId: store.id, sku: c.sku, goal: c.goal ?? "BALANCED", message: c.ask }, (event) => {
          if (event.type === "answer") { answer = event.text; used = event.toolsUsed; }
        });
      } catch (error) {
        wrong.push(`lỗi: ${error instanceof Error ? error.message : error}`);
      }
      const [turn] = await sql<Array<{ model: string; total_ms: number; retries: number; input_tokens: number; output_tokens: number; warned: boolean; lessons: string[] }>>`
        SELECT model, total_ms, retries, input_tokens, output_tokens, warned, lessons FROM ppc_sku_ai_turns WHERE actor_id = ${scope.actorId} ORDER BY id DESC LIMIT 1`;
      // Chỉ xóa hội thoại và số đo do chính lượt nghiệm thu này tạo.
      await clearThread(thread);
      await sql`DELETE FROM ppc_sku_ai_turns WHERE actor_id = ${scope.actorId}`;
      const words = answer.split(/\s+/).filter(Boolean).length;
      if (answer) {
        if (words > c.maxWords) wrong.push(`dài ${words} từ (tối đa ${c.maxWords})`);
        for (const r of c.must ?? []) if (!r.test(answer)) wrong.push(`thiếu ý ${r}`);
        for (const r of c.never ?? []) if (r.test(answer)) wrong.push(`có ý cấm ${r}`);
        if (c.tool && !used.includes(c.tool)) wrong.push(`không gọi ${c.tool}`);
      }
      if (turn?.warned) wrong.push("còn cảnh báo sau khi viết lại");
      if (turn && turn.total_ms > MAX_SECONDS * 1000) wrong.push(`quá ${MAX_SECONDS} giây`);
      if (turn) console.log(`\n##### ${c.id} · ${c.sku} · ${c.ask}\n[${(turn.total_ms / 1000).toFixed(1)}s · ${words} từ · ${turn.model} · gọi lại ${turn.retries} · token ${turn.input_tokens}/${turn.output_tokens} · viết lại: ${turn.lessons.join(", ") || "không"}]\n${answer}`);
    }
    console.log(`${wrong.length ? `KHÔNG ĐẠT: ${wrong.join("; ")}` : "ĐẠT phần tự chấm"} | ${c.id} · đọc lại: ${c.want}`);
    return wrong.length === 0;
  };

  const queue = CASES.filter((c) => !only.length || only.includes(c.id));
  const total = queue.length;
  let passed = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) if (await runCase(c)) passed++;
  }));
  console.log(`\nKẾT QUẢ: ${passed}/${total} đạt phần tự chấm`);
  process.exit(passed === total ? 0 : 1);
}

main().catch((error) => { console.error(error); process.exit(1); });
