"use client";

// Trang "Quản lý quét" (mục con của Nghiên cứu ngách): 2 tab Theo dõi (máy quét, nguồn dữ liệu, lịch sử,
// sắp quét) · Cấu hình · Từ điển (thêm ngách, thêm phôi). Tab đang mở do workspace giữ (?section=scanner|settings) để tải lại / Back vẫn đúng tab.
import { ScannerPage } from "./scanner-page";
import { ScannerSettingsPage } from "./scanner-settings-page";
import { DictionaryPage } from "./dictionary-page";
import { NrScanPage } from "./nr-scan-page";
import { PageTabs, pageCls } from "./scan-ui";

export type ScanAdminTab = "scanner" | "nrscan" | "settings" | "dictionary";

const TABS = [
  ["scanner", "Theo dõi"],
  ["nrscan", "New Releases"],
  ["settings", "Cấu hình"],
  ["dictionary", "Từ điển"],
] as const;

export function ScanAdmin({
  tab,
  onTabChange,
  onOpenRun,
}: {
  tab: ScanAdminTab;
  onTabChange: (tab: ScanAdminTab) => void;
  onOpenRun: (runId: string) => void;
}) {
  return (
    <div className={pageCls}>
      <div className="space-y-1 pt-2.5 sm:pt-3">
        <h1 className="text-[22px]/[28px] font-bold tracking-tight text-slate-950 sm:text-[27px]/[34px]">Quản lý quét</h1>
        <PageTabs label="Quản lý quét" value={tab} tabs={TABS} onChange={onTabChange} />
      </div>
      {tab === "scanner" ? (
        <ScannerPage embedded onOpenRun={onOpenRun} />
      ) : tab === "nrscan" ? (
        <NrScanPage />
      ) : tab === "dictionary" ? (
        <DictionaryPage />
      ) : (
        <ScannerSettingsPage embedded />
      )}
    </div>
  );
}
