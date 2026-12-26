"use client";

// Trang "Quản lý quét" (mục con của Nghiên cứu ngách): 2 tab Theo dõi (máy quét, nguồn dữ liệu, lịch sử,
// sắp quét) · Cấu hình · Từ điển (thêm ngách, thêm phôi). Tab đang mở do workspace giữ (?section=scanner|settings) để tải lại / Back vẫn đúng tab.
import { ScannerPage } from "./scanner-page";
import { ScannerSettingsPage } from "./scanner-settings-page";
import { DictionaryPage } from "./dictionary-page";
import { NrScanPage } from "./nr-scan-page";
import { ScanManager } from "./scan-manager";
import { NicheChristmasShell, PageTabs, pageCls } from "./scan-ui";

export type ScanAdminTab = "scanner" | "list" | "nrscan" | "settings" | "dictionary";

const TABS = [
  ["scanner", "Theo dõi"],
  ["list", "Danh sách ngách"],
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
    <NicheChristmasShell>
    <div className={pageCls}>
      <div className="px-1 pb-7 pt-0 text-white plain:pb-3! plain:text-slate-900 sm:px-0 sm:pb-12 sm:pt-0 min-[1500px]:pb-[82px]">
        <h1 className="text-[22px]/[28px] font-bold tracking-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.65)] plain:text-slate-900 plain:drop-shadow-none sm:text-[27px]/[34px]">Quản lý quét</h1>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white px-4 pt-1 shadow-xs">
        <PageTabs label="Quản lý quét" value={tab} tabs={TABS} onChange={onTabChange} />
      </div>
      {tab === "scanner" ? (
        <ScannerPage embedded onOpenRun={onOpenRun} onOpenDictionary={() => onTabChange("dictionary")} />
      ) : tab === "list" ? (
        <ScanManager embedded onOpenRun={onOpenRun} />
      ) : tab === "nrscan" ? (
        <NrScanPage />
      ) : tab === "dictionary" ? (
        <DictionaryPage />
      ) : (
        <ScannerSettingsPage embedded />
      )}
    </div>
    </NicheChristmasShell>
  );
}
