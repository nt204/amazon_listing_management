// Giả lập quy trình KPI hằng tháng trên dữ liệu thật — CHỈ chạy trên DB kpi_sim (dựng bằng scripts/kpi-usecase-sim.sh).
//   1. Mùng 3 team đánh giá SKU test (Tháng đánh giá = tháng trước) → 3 tháng cũ có bị đổi không?
//   2. Xoá kế hoạch tháng này, team nhập lại từng SKU trên app → nhóm / doanh thu có đúng không, có chốt giá & chi phí không?
//   3. Sau khi lập kế hoạch → 3 tháng cũ có bị đổi không?
//   4. Kế toán sửa phí Amazon / giá vốn trong Bảng mã → mục tiêu tháng này có bị đổi không?
// Thoát mã 1 nếu có bước sai.
import { getDatabaseClient } from "@/lib/db";
import { getKpi, setKpiTarget } from "@/lib/accounting/kpi-db";
import { summarizeKpi, skuTarget, type KpiSummaryInput } from "@/lib/accounting/lark-insights-calc";
import { shiftPeriod, targetGroupOf } from "@/lib/accounting/kpi-calc";

const today = new Date().toISOString().slice(0, 7);
const PLAN = process.env.KPI_SIM_PLAN ?? today; // tháng lập kế hoạch
const EVAL = shiftPeriod(PLAN, -1); // tháng có số liệu được đánh giá
const OLD = [shiftPeriod(PLAN, -3), shiftPeriod(PLAN, -2), EVAL];
let failed = 0;
const ok = (cond: boolean, msg: string) => {
  if (!cond) failed++;
  console.log(`  ${cond ? "✅" : "❌"} ${msg}`);
};
const f0 = (v?: number | null) => (v == null ? "—" : Math.round(v).toLocaleString("en-US"));

type Data = Awaited<ReturnType<typeof getKpi>>;
function view(d: Data) {
  const { report } = summarizeKpi(d as unknown as KpiSummaryInput);
  const groups: Record<string, string> = {};
  const targets: Record<string, number> = {};
  for (const s of d.skus) {
    groups[s.sku] = `${targetGroupOf(s, "cur")}/${targetGroupOf(s, "next")}`;
    targets[s.sku] = skuTarget(s as never, "cur", d.targetFormula)?.revenue ?? 0;
  }
  return { report, groups, targets, profit: d.skus.reduce((a, s) => a + (skuTarget(s as never, "cur", d.targetFormula)?.profit ?? 0), 0) };
}
function diff(a: unknown, b: unknown, path = "", out: string[] = []): string[] {
  if (typeof a === "number" || typeof b === "number") {
    const x = typeof a === "number" ? a : null, y = typeof b === "number" ? b : null;
    if (x == null || y == null ? x !== y : Math.abs(x - y) > 0.01 + 1e-6 * Math.abs(x)) out.push(`${path}: ${x} → ${y}`);
    return out;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff((a as never)[k], (b as never)[k], path ? `${path}.${k}` : k, out);
    return out;
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${path}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
  return out;
}
const notNextCol = (x: string) => !/\.(tNextDev|tNextTest|tNextGrowth):/.test(x);

async function main() {
  const sql = await getDatabaseClient();
  const [{ db }] = await sql<{ db: string }[]>`select current_database() as db`;
  if (db !== "kpi_sim") throw new Error(`DB đang là "${db}" — script này chỉ chạy trên kpi_sim`);
  const stores = await sql<{ id: string; name: string }[]>`
    select s.id, s.name from stores s
    where exists (select 1 from accounting_kpi_targets t where t.store_id = s.id and t.period in ${sql([PLAN, EVAL])})
    order by s.name`;
  const ids = stores.map((s) => s.id);
  console.log(`Giả lập: đánh giá SKU tháng ${EVAL}, lập kế hoạch ${PLAN}, kiểm tra tháng cũ ${OLD.join(", ")} · store: ${stores.map((s) => s.name).join(", ")}`);
  const snapOld = async () => {
    const r: Record<string, ReturnType<typeof view>> = {};
    for (const s of stores) for (const p of OLD) r[`${s.name} ${p}`] = view(await getKpi(s.id, p, { refresh: true }));
    return r;
  };
  const snapPlan = async () => {
    const r: Record<string, ReturnType<typeof view>> = {};
    for (const s of stores) r[s.name] = view(await getKpi(s.id, PLAN, { refresh: true }));
    return r;
  };

  // ── 1. Đánh giá SKU mùng 3
  const evaluated = await sql<{ store_id: string; sku: string; status: string }[]>`
    select store_id, sku, status from accounting_sku_master
    where deleted_at is null and store_id in ${sql(ids)} and thang_danh_gia::text like ${EVAL + "%"}
      and lower(trim(status)) in ('phát triển', 'hủy', 'huỷ')`;
  console.log(`\n1) Đánh giá ${evaluated.length} SKU có Tháng đánh giá ${EVAL} (trước đó coi như còn Test)`);
  for (const e of evaluated) await sql`update accounting_sku_master set status = 'Test' where store_id = ${e.store_id} and sku = ${e.sku}`;
  const s0 = await snapOld();
  for (const e of evaluated) await sql`update accounting_sku_master set status = ${e.status} where store_id = ${e.store_id} and sku = ${e.sku}`;
  const s1 = await snapOld();
  for (const k of Object.keys(s0)) {
    const d = diff(s0[k].report, s1[k].report).filter(notNextCol);
    const g = Object.keys(s0[k].groups).filter((x) => s0[k].groups[x].split("/")[0] !== s1[k].groups[x]?.split("/")[0]);
    ok(d.length === 0 && g.length === 0, `${k}: báo cáo ${d.length ? `ĐỔI ${d.length} ô (${d.slice(0, 3).join("; ")})` : "giữ nguyên"}` +
      ` · nhóm SKU ${g.length ? `ĐỔI ${g.length} (${g.slice(0, 3).join(", ")})` : "giữ nguyên"}`);
  }

  // ── 2. Lập kế hoạch tháng này trên app
  const before = await snapPlan();
  const saved = await sql<{ store_id: string; sku: string; units: number | null; tacos: number | null; price: number | null; storage_fee: number | null }[]>`
    select store_id, sku, units::float8 units, tacos::float8 tacos, price::float8 price, storage_fee::float8 storage_fee
    from accounting_kpi_targets where period = ${PLAN} and store_id in ${sql(ids)}
      and (units is not null or tacos is not null or price is not null or storage_fee is not null)`;
  // Dòng leader gõ tay số tiền trên sheet (sheet_metrics): nhập lại trên app thì tính theo công thức → khác là đúng
  const typed = new Set((await sql<{ sku: string }[]>`
    select sku from accounting_kpi_targets where period = ${PLAN} and store_id in ${sql(ids)} and sheet_metrics is not null`).map((x) => x.sku));
  await sql`delete from accounting_kpi_targets where period = ${PLAN} and store_id in ${sql(ids)}`;
  await sql`delete from accounting_kpi_team_targets where period = ${PLAN} and store_id in ${sql(ids)}`;
  for (const r of saved) {
    const patch: Record<string, number> = {};
    for (const k of ["units", "tacos", "price", "storage_fee"] as const) if (r[k] != null) patch[k] = r[k] as number;
    await setKpiTarget(r.store_id, PLAN, r.sku, patch, "kpi-usecase-sim");
  }
  const after = await snapPlan();
  const [lock] = await sql<{ n: number; p: number; b: number; a: number }[]>`
    select count(*)::int n, count(price)::int p, count(basecost_unit)::int b, count(amazon_fee_unit)::int a
    from accounting_kpi_targets where period = ${PLAN} and store_id in ${sql(ids)}`;
  console.log(`\n2) Xoá kế hoạch ${PLAN}, nhập lại ${saved.length} SKU trên app · đã chốt giá ${lock.p}/${lock.n}, giá vốn ${lock.b}/${lock.n}, phí Amazon ${lock.a}/${lock.n}`);
  for (const s of stores) {
    const b = before[s.name], a = after[s.name];
    const g = diff(b.groups, a.groups);
    const rev = Object.keys(b.targets).filter((k) => !typed.has(k) && Math.abs((b.targets[k] ?? 0) - (a.targets[k] ?? 0)) >= 1);
    const typedHere = Object.keys(b.targets).filter((k) => typed.has(k));
    if (typedHere.length) console.log(`  ℹ️  ${s.name}: ${typedHere.join(", ")} — số gõ tay trên sheet, nhập lại trên app tính theo công thức`);
    ok(g.length === 0, `${s.name}: nhóm WIN/TEST của SKU ${g.length ? `ĐỔI ${g.length}` : "đúng"}`);
    ok(rev.length === 0, `${s.name}: doanh thu mục tiêu từng SKU ${rev.length ? `KHÁC ${rev.length} SKU (${rev.slice(0, 3).join(", ")})` : "giữ nguyên"}` +
      ` · LN mục tiêu ${f0(b.profit)} → ${f0(a.profit)} (giá vốn / phí Amazon của app)`);
  }

  // ── 3. Tháng cũ sau khi lập kế hoạch
  const s2 = await snapOld();
  console.log(`\n3) Sau khi lập kế hoạch ${PLAN}: tháng cũ có đổi không? (bỏ qua cột "Mục tiêu tháng sau" của ${EVAL})`);
  for (const k of Object.keys(s1)) {
    const d = diff(s1[k].report, s2[k].report).filter((x) => (k.endsWith(EVAL) ? notNextCol(x) : true));
    ok(d.length === 0, `${k}: ${d.length ? `ĐỔI ${d.length} ô (${d.slice(0, 3).join("; ")})` : "giữ nguyên"}`);
  }

  // ── 4. Sửa Bảng mã sau khi đã lập
  await sql`update accounting_sku_master set amazon_fee = amazon_fee + 1 where store_id in ${sql(ids)} and amazon_fee is not null`;
  await sql`update accounting_monthly_base_cost set basecost_thang = basecost_thang + 1 where store_id in ${sql(ids)} and basecost_thang > 0`;
  await sql`update accounting_sku_master set custom_fields = jsonb_set(coalesce(custom_fields, '{}'), '{price}', '99') where store_id in ${sql(ids)}`;
  const edited = await snapPlan();
  console.log(`\n4) Sửa Bảng mã: phí Amazon +$1, giá vốn +$1, giá bán = $99 → mục tiêu ${PLAN} có đổi không?`);
  for (const s of stores) {
    const d = diff(after[s.name].report, edited[s.name].report).filter((x) => /\.(tCur|tCurTest):/.test(x));
    ok(d.length === 0, `${s.name}: mục tiêu ${d.length ? `ĐỔI ${d.length} ô (${d.slice(0, 3).join("; ")})` : "giữ nguyên"}`);
  }

  console.log(failed ? `\n❌ ${failed} kiểm tra SAI` : "\n✅ Tất cả use case đúng");
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
