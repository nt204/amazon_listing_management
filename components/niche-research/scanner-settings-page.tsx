"use client";

// Trang "Cài đặt" (mục con của Nghiên cứu ngách): chỉnh máy quét ngay trên web — tạm dừng, hạn mức, khung giờ,
// ngân sách AI, số trang quét và bộ lọc giữ ASIN. Server áp dụng từ lượt tới (không cần cài lại máy quét).
import { useEffect, useState, type ReactNode } from "react";
import { FunnelIcon, MagnifyingGlassIcon, PowerIcon, type Icon } from "@phosphor-icons/react";
import type { ScannerSettings } from "@/lib/niche-research/scanner-settings";
import { HelpPopover, NoticeBar, PageHeader, json, sendJson, type Notice } from "./scan-ui";

const HOURS = Array.from({ length: 24 }, (_, h) => h);


function Section({
  title,
  icon: IconCmp,
  summary,
  help,
  children,
}: {
  title: string;
  icon: Icon;
  /** Tóm tắt giá trị hiện tại, vd "500 ngách/ngày · cả ngày". */
  summary?: ReactNode;
  help: ReadonlyArray<readonly [string, ReactNode]>;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-2xs">
      <header className={`flex items-center gap-3 rounded-t-xl px-4 py-3 text-white bg-[#2D8952]`}>
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/15">
          <IconCmp size={18} weight="bold" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px]/[20px] font-bold">{title}</h2>
          {summary && <p className="truncate text-[12px]/[16px] text-white/80">{summary}</p>}
        </div>
        <HelpPopover title={title} items={help} onDark />
      </header>
      <div className="divide-y divide-slate-100">{children}</div>
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5">
      <p className="min-w-0 font-semibold text-slate-800">{label}</p>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}

/** Công tắc kèm chữ trạng thái có màu. */
function Toggle({ checked, onChange, label, on = "Bật", off = "Tắt" }: { checked: boolean; onChange: (v: boolean) => void; label: string; on?: string; off?: string }) {
  return (
    <>
      <span className={`text-[13px] font-semibold ${checked ? "text-[#236E41]" : "text-slate-400"}`}>{checked ? on : off}</span>
      <Switch checked={checked} onChange={onChange} label={label} />
    </>
  );
}

const hourText = (h: number) => `${String(h).padStart(2, "0")}:00`;

const HELP_RUN = [
  ["Máy quét chạy", "Tắt thì máy quét không nhận ngách mới; lượt đang chạy vẫn chạy cho xong. Giống nút Tạm dừng ở tab Theo dõi."],
  ["Hạn mức mỗi ngày", "Số ngách tối đa được quét trong một ngày (giờ Việt Nam). Đủ hạn mức thì máy nghỉ tới hôm sau."],
  ["Tối đa mỗi giờ", "Tổng số ngách mọi luồng được nhận trong 60 phút. Các luồng dùng chung một tài khoản SellerSprite — quét dồn quá nhiều thì SellerSprite chặn vài giờ. Khi SellerSprite chặn, máy tự nghỉ (1 giờ, chặn tiếp thì lâu hơn) rồi quét lại các ngách bị chặn. 0 = không giới hạn."],
  ["Khung giờ nhận ngách", "Máy chỉ nhận ngách mới trong khoảng giờ này (giờ Việt Nam). Giờ bắt đầu trùng giờ kết thúc nghĩa là cả ngày. Có thể qua nửa đêm, vd 22:00 → 06:00."],
  ["Ngân sách AI mỗi ngày", "Chi phí AI phân loại sản phẩm tối đa trong một ngày. Hết ngân sách thì dừng tới hôm sau. 0 = không giới hạn."],
] as const;
const HELP_PAGES = [
  ["Trang search “liên quan”", "Số trang kết quả Amazon (sắp xếp mặc định) đọc cho mỗi ngách. Nhiều trang thì được nhiều ASIN hơn nhưng mỗi lượt lâu hơn."],
  ["Trang search “mới nhất”", "Số trang kết quả sắp xếp theo hàng mới về, để bắt ASIN mới lên kệ. 0 = bỏ qua."],
] as const;
const HELP_KEEP = [
  ["Doanh thu tối thiểu", "ASIN có doanh thu ước tính mỗi tháng thấp hơn mức này thì bỏ, không lưu."],
  ["Giữ hàng chưa có số bán", "Giữ cả hàng POD không có nhãn “bought” và SellerSprite không có số. Cột bán hiện “–”, không cộng vào tổng. Tắt đi thì quét nhanh hơn nhưng mất nhiều sản phẩm."],
  ["Đánh giá tối thiểu khi không có bought và số bán", "Sản phẩm có nhãn “bought” hoặc SellerSprite có số bán luôn được xét tiếp. Không có cả hai thì phải có từ chừng này đánh giá. Số càng nhỏ càng giữ được nhiều hàng mới. 0 = không lọc."],
  ["Giá tối thiểu", "ASIN có giá thấp hơn mức này thì bỏ. 0 = không lọc theo giá."],
  ["Chỉ hàng POD", "Chỉ giữ sản phẩm in theo yêu cầu (POD), bỏ hàng sản xuất sẵn số lượng lớn."],
  ["Phải có design", "Chỉ giữ sản phẩm có design: câu chữ (quote), text hoặc hình vẽ (art). Bỏ hàng trơn."],
] as const;

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-[24px] w-[44px] shrink-0 rounded-full transition-colors ${checked ? "bg-[#2D8952]" : "bg-slate-300"}`}
    >
      <span
        className={`absolute left-[2px] top-[2px] size-[20px] rounded-full bg-white shadow transition-transform ${checked ? "translate-x-[20px]" : "translate-x-0"}`}
      />
    </button>
  );
}

function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  suffix,
  prefix,
  label,
}: {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  prefix?: string;
  label: string;
}) {
  return (
    <label className="flex items-center gap-1.5 text-slate-600">
      {prefix}
      <input
        type="number"
        aria-label={label}
        value={Number.isFinite(value) ? value : ""}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
        className="h-9 w-24 rounded-lg border border-slate-300 bg-[#F8FAFC] px-2 text-right font-semibold tabular-nums text-slate-900 hover:border-slate-400 focus-visible:border-[#2D8952] focus-visible:bg-white focus-visible:outline-3 focus-visible:outline-[#2D8952]/20"
      />
      {suffix && <span className="text-[13px]">{suffix}</span>}
    </label>
  );
}

const selectCls =
  "h-9 cursor-pointer rounded-lg border border-slate-300 bg-[#F8FAFC] px-2 font-semibold tabular-nums text-slate-900 hover:border-slate-400 focus-visible:border-[#2D8952] focus-visible:outline-3 focus-visible:outline-[#2D8952]/20";

export function ScannerSettingsPage({ embedded = false }: { embedded?: boolean }) {
  const [saved, setSaved] = useState<ScannerSettings | null>(null);
  const [defaults, setDefaults] = useState<ScannerSettings | null>(null);
  const [form, setForm] = useState<ScannerSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/niche-research/scanner", { cache: "no-store" })
      .then((r) => json<{ settings: ScannerSettings; defaults: ScannerSettings }>(r, "Không tải được cài đặt."))
      .then((body) => {
        if (cancelled) return;
        setSaved(body.settings);
        setForm(body.settings);
        setDefaults(body.defaults);
      })
      .catch((e) => !cancelled && setNotice({ tone: "error", text: e instanceof Error ? e.message : String(e) }));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const set = <K extends keyof ScannerSettings>(key: K, value: ScannerSettings[K]) =>
    setForm((cur) => (cur ? { ...cur, [key]: value } : cur));
  const dirty = Boolean(form && saved && JSON.stringify(form) !== JSON.stringify(saved));
  const isDefault = Boolean(form && defaults && JSON.stringify(form) === JSON.stringify(defaults));

  async function save() {
    if (!form) return;
    setSaving(true);
    setNotice(null);
    try {
      const body = await json<{ settings: ScannerSettings }>(
        await sendJson("/api/niche-research/scanner", { settings: form }, "PUT"),
        "Không lưu được cài đặt.",
      );
      setSaved(body.settings);
      setForm(body.settings);
      setNotice({ tone: "ok", text: "Đã lưu — áp dụng từ lượt quét tới." });
    } catch (e) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="w-full min-w-0 max-w-[1100px] space-y-4 pb-8 text-[14px]/[20px] text-slate-800">
      {!embedded && <PageHeader title="Cài đặt" onReload={() => setReloadKey((k) => k + 1)} />}
      <NoticeBar notice={notice} onClose={() => setNotice(null)} />

      {form && (
        <>
          <div className="space-y-4">
          <Section
            title="Vận hành"
            icon={PowerIcon}
            help={HELP_RUN}
            summary={
              form.paused
                ? "Đang tạm dừng"
                : `${form.dailyLimit} ngách/ngày${form.hourlyLimit ? ` · tối đa ${form.hourlyLimit}/giờ` : ""} · ${form.startHour === form.endHour ? "cả ngày" : `${hourText(form.startHour)}–${hourText(form.endHour)}`}`
            }
          >
            <Row label="Máy quét chạy">
              <Toggle checked={!form.paused} onChange={(on) => set("paused", !on)} label="Máy quét chạy" on="Đang chạy" off="Tạm dừng" />
            </Row>
            <Row label="Hạn mức mỗi ngày">
              <NumberInput label="Hạn mức mỗi ngày" value={form.dailyLimit} min={0} max={2000} onChange={(v) => set("dailyLimit", v)} suffix="ngách" />
            </Row>
            <Row label="Tối đa mỗi giờ (mọi luồng)">
              <NumberInput
                label="Tối đa mỗi giờ"
                value={form.hourlyLimit}
                min={0}
                max={500}
                onChange={(v) => set("hourlyLimit", v)}
                suffix="ngách · 0 = không giới hạn"
              />
            </Row>
            <Row label="Nghỉ giữa 2 lượt gọi SellerSprite">
              <NumberInput
                label="Nghỉ giữa 2 lượt gọi SellerSprite"
                value={form.ssIntervalSec}
                min={0}
                max={60}
                onChange={(v) => set("ssIntervalSec", v)}
                suffix="giây · cộng mọi luồng — gọi dồn thì SellerSprite chặn"
              />
            </Row>
            <Row label="Khung giờ nhận ngách">
              <select aria-label="Từ giờ" value={form.startHour} onChange={(e) => set("startHour", Number(e.target.value))} className={selectCls}>
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {hourText(h)}
                  </option>
                ))}
              </select>
              <span className="text-slate-400">→</span>
              <select aria-label="Đến giờ" value={form.endHour} onChange={(e) => set("endHour", Number(e.target.value))} className={selectCls}>
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {hourText(h)}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="Ngân sách AI mỗi ngày">
              <NumberInput
                label="Ngân sách AI mỗi ngày"
                value={form.aiDailyBudgetUsd}
                min={0}
                max={1000}
                step={0.5}
                prefix="$"
                onChange={(v) => set("aiDailyBudgetUsd", v)}
              />
            </Row>
          </Section>

          <Section
            title="Mỗi lượt quét"
            icon={MagnifyingGlassIcon}
            help={HELP_PAGES}
            summary={`${form.relevancePages} + ${form.newestPages} trang · yêu cầu cá nhân: ${form.requestRelevancePages} + ${form.requestNewestPages} trang`}
          >
            <Row label="Trang search “liên quan”">
              <NumberInput label="Trang liên quan" value={form.relevancePages} min={1} max={10} onChange={(v) => set("relevancePages", v)} suffix="trang" />
            </Row>
            <Row label="Trang search “mới nhất”">
              <NumberInput label="Trang mới nhất" value={form.newestPages} min={0} max={5} onChange={(v) => set("newestPages", v)} suffix="trang" />
            </Row>
            <Row label="Yêu cầu cá nhân — “liên quan”">
              <NumberInput label="Yêu cầu cá nhân liên quan" value={form.requestRelevancePages} min={1} max={10} onChange={(v) => set("requestRelevancePages", v)} suffix="trang" />
            </Row>
            <Row label="Yêu cầu cá nhân — “mới nhất”">
              <NumberInput label="Yêu cầu cá nhân mới nhất" value={form.requestNewestPages} min={0} max={5} onChange={(v) => set("requestNewestPages", v)} suffix="trang" />
            </Row>
          </Section>

          <Section
            title="Giữ ASIN"
            icon={FunnelIcon}
            help={HELP_KEEP}
            summary={[`≥ $${form.minRevenue}/tháng`, form.keepNoSales ? "cả hàng chưa có số bán" : null, form.minReviewsNoBought ? `bought, có số bán hoặc ≥ ${form.minReviewsNoBought} đánh giá` : null, form.minPrice ? `giá ≥ $${form.minPrice}` : null, form.podOnly ? "POD" : null, form.requireDesign ? "có design" : null]
              .filter(Boolean)
              .join(" · ")}
          >
            <Row label="Doanh thu tối thiểu">
              <NumberInput label="Doanh thu tối thiểu" value={form.minRevenue} min={0} max={100000} prefix="$" suffix="/tháng" onChange={(v) => set("minRevenue", v)} />
            </Row>
            <Row label="Giữ hàng chưa có số bán">
              <Toggle checked={form.keepNoSales} onChange={(v) => set("keepNoSales", v)} label="Giữ hàng chưa có số bán" />
            </Row>
            <Row label="Đánh giá tối thiểu khi không có “bought” và số bán">
              <NumberInput label="Đánh giá tối thiểu khi không có bought và số bán" value={form.minReviewsNoBought} min={0} max={1000} suffix="đánh giá · 0 = không lọc" onChange={(v) => set("minReviewsNoBought", v)} />
            </Row>
            <Row label="Giá tối thiểu">
              <NumberInput label="Giá tối thiểu" value={form.minPrice} min={0} max={1000} step={0.5} prefix="$" onChange={(v) => set("minPrice", v)} />
            </Row>
            <Row label="Chỉ hàng POD">
              <Toggle checked={form.podOnly} onChange={(v) => set("podOnly", v)} label="Chỉ hàng POD" />
            </Row>
            <Row label="Phải có design">
              <Toggle checked={form.requireDesign} onChange={(v) => set("requireDesign", v)} label="Phải có design" />
            </Row>
          </Section>
          </div>

          <div className="sticky -bottom-3 z-10 flex items-center justify-end gap-2 rounded-lg border border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:-bottom-4 md:-bottom-6">
            {dirty && <span className="mr-auto text-[13px] font-semibold text-amber-700">Có thay đổi chưa lưu</span>}
            <button
              type="button"
              disabled={isDefault || !defaults}
              onClick={() => defaults && setForm(defaults)}
              className="h-10 rounded-lg px-3 font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-40"
            >
              Về mặc định
            </button>
            <button
              type="button"
              disabled={!dirty || saving}
              onClick={() => saved && setForm(saved)}
              className="h-10 rounded-lg border border-slate-300 bg-white px-4 font-semibold hover:bg-slate-50 disabled:opacity-40"
            >
              Huỷ
            </button>
            <button
              type="button"
              disabled={!dirty || saving}
              onClick={save}
              className="h-10 rounded-lg bg-[#2D8952] px-5 font-semibold text-white hover:bg-[#236E41] disabled:opacity-40"
            >
              {saving ? "Đang lưu…" : "Lưu"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
