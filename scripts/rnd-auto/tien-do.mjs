// Bảng tiến độ AI R&D: store nào, đã mấy đợt, từng đợt giữ mấy ý, còn bao nhiêu cặp. Chỉ đọc file trên máy.
//   node scripts/rnd-auto/tien-do.mjs   → in ra và ghi output/rnd-store/_nhat-ky/tien-do.md
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = "output/rnd-store", LOGS = join(ROOT, "_nhat-ky");
const json = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
const vn = (d) => new Date(d).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const logs = readdirSync(LOGS).filter((f) => f.endsWith(".log")).map((f) => join(LOGS, f)).sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs)
  .flatMap((f) => readFileSync(f, "utf8").split("\n"));
const lastNumber = (store, re) => logs.filter((l) => l.startsWith(`${store}: `)).map((l) => l.match(re)?.[1]).filter(Boolean).at(-1) ?? "chưa rõ";

const summary = [], detail = [];
for (const store of ["MALFIRST", "LIMIMA", "EKASPEEK", "BOZSPACER", "WARMSTOREY", "FASTPEACE-FBA", "FASTPEACE-FBM"]) {
  const dir = join(ROOT, store, "dem"), done = join(dir, "xong");
  const batches = (existsSync(done) ? readdirSync(done) : []).filter((f) => /^\d{8}T\d{4}-dot\.json$/.test(f)).sort();
  let ideas = 0;
  batches.forEach((file, i) => {
    const at = file.slice(0, 13), batch = json(join(done, file)), saved = json(join(done, `${at}-ideas.json`));
    const kept = saved?.ideas?.length ?? 0;
    ideas += kept;
    const end = `${at.slice(0, 4)}-${at.slice(4, 6)}-${at.slice(6, 8)}T${at.slice(9, 11)}:${at.slice(11, 13)}:00Z`;
    detail.push(`| ${store} | ${i + 1} | ${batch?.at ? vn(batch.at) : "?"} | ${vn(end)} | ${batch?.pairs?.length ?? "?"} | ${kept} | ${saved?.later?.length ?? "?"} |`);
  });
  const now = json(join(dir, "dot.json"));
  summary.push(`| ${store} | ${batches.length} | ${now ? `đợt ${batches.length + 1}, ${now.pairs.length} cặp, từ ${vn(now.at)}` : "—"} | ${ideas} | ${lastNumber(store, /Ngoài đợt này còn ([\d.,]+) cặp/)} | ${lastNumber(store, /toàn bộ còn ([\d.,]+) cặp nhóm tốt/)} |`);
}
const text = `# Tiến độ AI R&D, cập nhật ${vn(Date.now())}

Chạy tiếp: \`bash scripts/rnd-auto/vong.sh SỐ_VÒNG\` (store đã xong vòng đó được bỏ qua, đợt dở được làm tiếp).

| Store | Đợt đã xong | Đợt đang dở | Ý đã giữ | Cặp còn lại ngoài đợt gần nhất | Cặp nhóm tốt chưa xét khi mở đợt gần nhất |
|---|---|---|---|---|---|
${summary.join("\n")}

## Từng đợt

| Store | Đợt | Bắt đầu | Gửi lên app | Số cặp xét | Ý giữ | Để sau |
|---|---|---|---|---|---|---|
${detail.join("\n")}
`;
writeFileSync(join(LOGS, "tien-do.md"), text);
console.log(text);
