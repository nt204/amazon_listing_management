"use client";

// Admin: AI (CheapKeyAI) — đã dùng / còn lại của tài khoản và từng key đang cấu hình.
import { useCallback, useEffect, useState } from "react";
import { ArrowsClockwise, Robot, WarningCircle } from "@phosphor-icons/react";
import type { AiUsageReport } from "@/lib/admin/cheapkeyai-usage";

/** Dưới mức này thì báo đỏ: AI của Listing, Mockup, Nghiên cứu ngách có thể dừng khi hết tiền. */
const LOW_BALANCE = 5;

const money = (value: number | null | undefined) =>
  value == null ? "—" : `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function AiUsagePanel() {
  const [report, setReport] = useState<AiUsageReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/ai-usage", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Không tải được số dư CheapKeyAI.");
      setReport(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/ai-usage", { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || "Không tải được số dư CheapKeyAI.");
        if (!cancelled) setReport(body);
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, []);

  const low = report?.account != null && report.account.remaining < LOW_BALANCE;

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-violet-50 text-violet-700">
            <Robot size={19} weight="fill" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-slate-900">AI · CheapKeyAI</h2>
            <p className="mt-0.5 text-[13px] font-medium text-slate-500">
              Đã dùng / còn lại của tài khoản và từng key
              {report && ` · cập nhật ${new Date(report.checkedAt).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <ArrowsClockwise size={14} className={loading ? "animate-spin" : ""} /> Làm mới
        </button>
      </div>

      <div className="space-y-4 px-4 py-4 sm:px-5">
        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p>}

        {report?.account && (
          <div className="grid grid-cols-2 gap-3 sm:max-w-md">
            <div className={`rounded-xl border px-4 py-3 ${low ? "border-rose-200 bg-rose-50" : "border-slate-200"}`}>
              <div className="text-[13px] font-bold text-slate-500">Còn lại</div>
              <div className={`text-xl font-extrabold tabular-nums ${low ? "text-rose-700" : "text-emerald-700"}`}>
                {money(report.account.remaining)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 px-4 py-3">
              <div className="text-[13px] font-bold text-slate-500">Đã dùng</div>
              <div className="text-xl font-extrabold tabular-nums text-slate-900">{money(report.account.used)}</div>
            </div>
          </div>
        )}
        {low && (
          <p className="flex items-center gap-1.5 text-sm font-semibold text-rose-700">
            <WarningCircle size={15} weight="fill" /> Số dư dưới {money(LOW_BALANCE)} — nạp thêm trên cheapkeyai.shop để AI
            (Listing, Mockup, Nghiên cứu ngách) không bị dừng.
          </p>
        )}

        {report && report.keys.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-slate-50 text-left font-bold text-slate-600">
                <tr>
                  <th className="px-3 py-2">Key</th>
                  <th className="px-3 py-2">Biến cấu hình</th>
                  <th className="px-3 py-2 text-right">Đã dùng</th>
                  <th className="px-3 py-2 text-right">Còn lại</th>
                  <th className="px-3 py-2">Hạn dùng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.keys.map((k) => (
                  <tr key={k.masked + k.envNames.join()}>
                    <td className="px-3 py-2">
                      <div className="font-bold text-slate-900">{k.keyName ?? "—"}</div>
                      <div className="font-mono text-[13px] text-slate-400">{k.masked}</div>
                    </td>
                    <td className="px-3 py-2 font-mono text-[13px] text-slate-500">{k.envNames.join(", ")}</td>
                    {k.error ? (
                      <td colSpan={3} className="px-3 py-2 font-semibold text-rose-700">
                        Lỗi: {k.error}
                      </td>
                    ) : (
                      <>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-slate-900">{money(k.used)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                          {k.unlimited ? "dùng chung số dư" : money(k.remaining)}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {k.expiresAt ? new Date(k.expiresAt).toLocaleDateString("vi-VN") : "không hết hạn"}
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {report && report.keys.length === 0 && (
          <p className="text-sm text-slate-500">Chưa cấu hình key CheapKeyAI nào (biến CHEAPKEYAI_*API_KEY).</p>
        )}
      </div>
    </section>
  );
}
