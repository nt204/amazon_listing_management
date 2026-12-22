"use client";

// Tab "Từ điển" của Quản lý quét: thêm / xoá ngách (từ điển ngách, nguồn gợi ý + Nạp từ điển) và phôi
// (phôi tự thêm, gộp với phôi của Accounting khi gợi ý). Mục có sẵn chỉ xem; chỉ xoá được mục tự thêm.
import { useEffect, useMemo, useState } from "react";
import { BookOpenTextIcon, PackageIcon, PlayIcon, PlusIcon, TrashIcon, XIcon, type Icon } from "@phosphor-icons/react";
import type { DictionaryNiche, DictionaryProductType } from "@/lib/niche-research/dictionary";
import { SeedPanel } from "./market-overview";
import { resetProductTypesCache } from "./product-type-input";
import {
  FilterSelect,
  HelpPopover,
  NoticeBar,
  SearchBox,
  Segmented,
  blueHeadCls,
  cardCls,
  json,
  num,
  sendJson,
  type Notice,
} from "./scan-ui";

const API = "/api/niche-research/dictionary";
const PAGE = 100;
const split = (raw: string) =>
  raw
    .split(/[\n,;]/)
    .map((s) => s.trim())
    .filter(Boolean);
const inputCls =
  "h-9 rounded-lg border border-slate-300 bg-white px-3 text-[14px] text-slate-900 shadow-2xs placeholder:text-slate-400 hover:border-slate-400 focus-visible:border-[#2D8952] focus-visible:outline-3 focus-visible:outline-[#2D8952]/20";
const addBtnCls =
  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#2D8952] px-3.5 text-[14px] font-semibold text-white hover:bg-[#236E41] disabled:opacity-40";

function Card({
  title,
  icon: IconCmp,
  count,
  help,
  children,
}: {
  title: string;
  icon: Icon;
  count: string;
  help: ReadonlyArray<readonly [string, string]>;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={title} className={`flex min-w-0 flex-col overflow-clip ${cardCls}`}>
      <div className={blueHeadCls}>
        <IconCmp size={18} weight="bold" />
        <h2 className="text-[15px] font-bold">{title}</h2>
        <span className="text-[13px] text-white/80">{count}</span>
        <div className="ml-auto">
          <HelpPopover title={title} items={help} onDark />
        </div>
      </div>
      {children}
    </section>
  );
}

function DeleteButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      title={label}
      className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40"
    >
      <TrashIcon size={15} />
    </button>
  );
}

const SourceBadge = ({ custom, children }: { custom: boolean; children: React.ReactNode }) => (
  <span
    className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-semibold ${
      custom ? "bg-[#D1FAE5] text-[#236E41]" : "bg-slate-100 text-slate-500"
    }`}
  >
    {children}
  </span>
);

const NICHE_HELP = [
  ["Ngách", "Từ điển ngách là nguồn gợi ý cho ô Ngách khi thêm ngách quét, và là danh sách được dùng khi Nạp từ điển."],
  ["Thêm ngách", "Nhập một hoặc nhiều tên (cách nhau bằng dấu phẩy hoặc xuống dòng), chọn nhóm có sẵn hoặc gõ tên nhóm mới. Trùng tên trong cùng nhóm thì bỏ qua."],
  ["Xoá", "Chỉ xoá được ngách tự thêm. Ngách có sẵn (nạp từ sheet) giữ nguyên. Xoá khỏi từ điển không xoá ngách đang có trong Danh sách ngách."],
  ["Nên dùng tiếng Anh", "Máy quét tìm trên Amazon Mỹ nên tên ngách tiếng Anh cho kết quả đúng hơn."],
] as const;
const TYPE_HELP = [
  ["Phôi", "Danh sách gợi ý cho ô Phôi khi thêm ngách quét: phôi của Accounting (Bảng Mã SKU + bảng giá vốn) cộng phôi tự thêm ở đây."],
  ["Thêm phôi", "Nhập một hoặc nhiều phôi, cách nhau bằng dấu phẩy hoặc xuống dòng. Phôi tự thêm chỉ dùng cho Nghiên cứu ngách, không ghi sang Accounting."],
  ["Quét phôi", "Bấm nút Quét cạnh phôi để ghép phôi đó với cả bộ từ điển ngách và đưa vào hàng chờ máy quét ngay."],
  ["Xoá", "Chỉ xoá được phôi tự thêm. Phôi của Accounting đổi ở bên Accounting."],
  ["Nên dùng tiếng Anh", "Phôi được ghép vào keyword tìm trên Amazon, vd “wooden sign”, “ceramic mug”."],
] as const;

export function DictionaryPage() {
  const [niches, setNiches] = useState<DictionaryNiche[] | null>(null);
  const [types, setTypes] = useState<DictionaryProductType[] | null>(null);
  const [watchCountByType, setWatchCountByType] = useState<Map<string, number>>(new Map());
  const [notice, setNotice] = useState<Notice>(null);
  const [lastAddedType, setLastAddedType] = useState<string | null>(null);
  const [scanType, setScanType] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  // Ngách
  const [nicheText, setNicheText] = useState("");
  const [nicheGroup, setNicheGroup] = useState("");
  const [nicheQuery, setNicheQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [nicheSource, setNicheSource] = useState<"all" | "custom">("all");
  const [nicheLimit, setNicheLimit] = useState(PAGE);
  // Phôi
  const [typeText, setTypeText] = useState("");
  const [typeQuery, setTypeQuery] = useState("");
  const [typeSource, setTypeSource] = useState<"all" | "accounting" | "custom">("all");
  const [typeLimit, setTypeLimit] = useState(PAGE);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch(API, { cache: "no-store" }).then((r) =>
        json<{ niches: DictionaryNiche[]; productTypes: DictionaryProductType[] }>(r, "Không tải được từ điển."),
      ),
      fetch("/api/niche-research/watch", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { items: [] }))
        .catch(() => ({ items: [] })),
    ])
      .then(([b, watch]) => {
        if (cancelled) return;
        setNiches(b.niches);
        setTypes(b.productTypes);
        const counts = new Map<string, number>();
        for (const item of (watch.items ?? []) as Array<{ productType?: string | null }>) {
          const pt = item.productType?.trim().toLowerCase();
          if (pt) counts.set(pt, (counts.get(pt) ?? 0) + 1);
        }
        setWatchCountByType(counts);
      })
      .catch((e) => !cancelled && setNotice({ tone: "error", text: e instanceof Error ? e.message : String(e) }));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of niches ?? []) counts.set(n.group, (counts.get(n.group) ?? 0) + 1);
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [niches]);

  const nicheRows = useMemo(() => {
    const q = nicheQuery.trim().toLowerCase();
    return (niches ?? [])
      .filter((n) => (!groupFilter || n.group === groupFilter) && (nicheSource === "all" || n.createdBy))
      .filter((n) => !q || n.niche.toLowerCase().includes(q))
      // Ngách tự thêm mới nhất lên đầu
      .sort((a, b) => Number(Boolean(b.createdBy)) - Number(Boolean(a.createdBy)) || (b.createdBy ? b.createdAt.localeCompare(a.createdAt) : 0));
  }, [niches, nicheQuery, groupFilter, nicheSource]);

  const typeRows = useMemo(() => {
    const q = typeQuery.trim().toLowerCase();
    return (types ?? [])
      .filter((t) => typeSource === "all" || (typeSource === "custom" ? Boolean(t.createdBy) : t.accounting))
      .filter((t) => !q || t.name.includes(q));
  }, [types, typeQuery, typeSource]);

  const customNiches = (niches ?? []).filter((n) => n.createdBy).length;
  const customTypes = (types ?? []).filter((t) => t.createdBy).length;

  async function call(method: "POST" | "DELETE", body: unknown, done: (n: number) => string) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await json<{ added?: number; removed?: number }>(await sendJson(API, body, method), "Không lưu được.");
      setNotice({ tone: "ok", text: done(res.added ?? res.removed ?? 0) });
      resetProductTypesCache();
      setReloadKey((k) => k + 1);
      return true;
    } catch (e) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const nicheNames = split(nicheText);
  const typeNames = split(typeText);

  async function addNiches() {
    if (nicheNames.length === 0 || !nicheGroup.trim()) return;
    const ok = await call("POST", { niches: { group: nicheGroup, names: nicheNames } }, (n) =>
      n < nicheNames.length ? `Đã thêm ${num(n)} ngách (${num(nicheNames.length - n)} đã có).` : `Đã thêm ${num(n)} ngách.`,
    );
    if (ok) setNicheText("");
  }
  async function addTypes() {
    if (typeNames.length === 0) return;
    const first = typeNames[0];
    const ok = await call("POST", { productTypes: typeNames }, (n) =>
      n < typeNames.length ? `Đã thêm ${num(n)} phôi (${num(typeNames.length - n)} đã có).` : `Đã thêm ${num(n)} phôi.`,
    );
    if (ok) {
      setTypeText("");
      setLastAddedType(first);
    }
  }

  return (
    <div className="min-w-0 space-y-4 pb-8 text-[14px]/[20px] text-slate-800">
      <NoticeBar notice={notice} onClose={() => { setNotice(null); setLastAddedType(null); }} />
      {lastAddedType && notice?.tone === "ok" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/80 px-4 py-2.5 text-[13px] text-emerald-950">
          <span>
            Phôi <b>{lastAddedType}</b> đã được lưu vào từ điển gợi ý. Bạn có muốn ghép với bộ ngách để chạy crawl luôn không?
          </span>
          <button
            type="button"
            onClick={() => {
              setScanType(lastAddedType);
              setLastAddedType(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2D8952] px-3 py-1.5 font-semibold text-white hover:bg-[#236E41]"
          >
            <PlayIcon size={14} weight="fill" />
            Quét phôi &quot;{lastAddedType}&quot; ngay
          </button>
        </div>
      )}
      <div className="grid items-start gap-4 xl:grid-cols-2">
        {/* ---------- Ngách ---------- */}
        <Card
          title="Ngách"
          icon={BookOpenTextIcon}
          count={niches ? `${num(niches.length)} ngách · ${num(groups.length)} nhóm · ${num(customNiches)} tự thêm` : ""}
          help={NICHE_HELP}
        >
          <form
            className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-[#F8FAFC] px-4 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              void addNiches();
            }}
          >
            <input
              value={nicheText}
              onChange={(e) => setNicheText(e.target.value)}
              placeholder="Tên ngách, vd: axolotl, pickleball"
              aria-label="Tên ngách"
              className={`${inputCls} min-w-48 flex-1`}
            />
            <input
              list="dictionary-groups"
              value={nicheGroup}
              onChange={(e) => setNicheGroup(e.target.value)}
              placeholder="Nhóm (chọn hoặc gõ mới)"
              aria-label="Nhóm của ngách mới"
              className={`${inputCls} w-56`}
            />
            <datalist id="dictionary-groups">
              {groups.map(([g, n]) => (
                <option key={g} value={g}>
                  {n} ngách
                </option>
              ))}
            </datalist>
            <button type="submit" disabled={busy || nicheNames.length === 0 || !nicheGroup.trim()} className={addBtnCls}>
              <PlusIcon size={15} weight="bold" />
              {nicheNames.length > 1 ? `Thêm ${num(nicheNames.length)}` : "Thêm"}
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2.5">
            <SearchBox value={nicheQuery} onChange={(v) => { setNicheQuery(v); setNicheLimit(PAGE); }} className="w-full sm:w-56" />
            <FilterSelect
              label="Lọc theo nhóm"
              value={groupFilter}
              options={[["", "Mọi nhóm"], ...groups.map(([g]) => [g, g] as const)]}
              onChange={(v) => { setGroupFilter(v); setNicheLimit(PAGE); }}
              className="max-w-52"
            />
            <Segmented
              value={nicheSource}
              options={[["all", "Tất cả"], ["custom", "Tự thêm"]] as const}
              counts={{ custom: customNiches }}
              onChange={(v) => { setNicheSource(v); setNicheLimit(PAGE); }}
            />
            <span className="ml-auto text-[13px] font-semibold tabular-nums text-slate-500">{num(nicheRows.length)}</span>
          </div>

          <ul className="max-h-[60dvh] divide-y divide-slate-100 overflow-y-auto thin-scrollbar">
            {nicheRows.slice(0, nicheLimit).map((n) => (
              <li key={n.id} className="flex items-center gap-3 max-sm:flex-wrap px-4 py-2 hover:bg-[#F8FAFC]">
                <span className="min-w-0 flex-1 truncate font-semibold text-slate-900">{n.niche}</span>
                <span className="hidden truncate text-[12px] text-slate-500 sm:block">{n.group}</span>
                <SourceBadge custom={Boolean(n.createdBy)}>{n.createdBy ? `Tự thêm · ${n.createdBy}` : "Có sẵn"}</SourceBadge>
                <span className="w-8 shrink-0 text-right">
                  {n.createdBy && (
                    <DeleteButton
                      label={`Xoá ${n.niche}`}
                      disabled={busy}
                      onClick={() => void call("DELETE", { nicheIds: [n.id] }, () => `Đã xoá "${n.niche}" khỏi từ điển.`)}
                    />
                  )}
                </span>
              </li>
            ))}
            {niches && nicheRows.length === 0 && <li className="px-4 py-8 text-center text-slate-500">Không có ngách nào.</li>}
          </ul>
          {nicheRows.length > nicheLimit && (
            <button
              type="button"
              onClick={() => setNicheLimit((l) => l + PAGE * 5)}
              className="border-t border-slate-200 py-2.5 text-[13px] font-semibold text-[#2D8952] hover:bg-[#ECFDF5]"
            >
              Xem thêm ({num(nicheRows.length - nicheLimit)})
            </button>
          )}
        </Card>

        {/* ---------- Phôi ---------- */}
        <Card
          title="Phôi"
          icon={PackageIcon}
          count={types ? `${num(types.length)} phôi · ${num(customTypes)} tự thêm` : ""}
          help={TYPE_HELP}
        >
          <form
            className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-[#F8FAFC] px-4 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              void addTypes();
            }}
          >
            <input
              value={typeText}
              onChange={(e) => setTypeText(e.target.value)}
              placeholder="Tên phôi, vd: wooden sign, tumbler"
              aria-label="Tên phôi"
              className={`${inputCls} min-w-48 flex-1`}
            />
            <button type="submit" disabled={busy || typeNames.length === 0} className={addBtnCls}>
              <PlusIcon size={15} weight="bold" />
              {typeNames.length > 1 ? `Thêm ${num(typeNames.length)}` : "Thêm"}
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2.5">
            <SearchBox value={typeQuery} onChange={(v) => { setTypeQuery(v); setTypeLimit(PAGE); }} placeholder="Tìm phôi" className="w-full sm:w-56" />
            <Segmented
              value={typeSource}
              options={[["all", "Tất cả"], ["accounting", "Accounting"], ["custom", "Tự thêm"]] as const}
              counts={{ custom: customTypes }}
              onChange={(v) => { setTypeSource(v); setTypeLimit(PAGE); }}
            />
            <span className="ml-auto text-[13px] font-semibold tabular-nums text-slate-500">{num(typeRows.length)}</span>
          </div>

          <ul className="max-h-[60dvh] divide-y divide-slate-100 overflow-y-auto thin-scrollbar">
            {typeRows.slice(0, typeLimit).map((t) => {
              const watchCount = watchCountByType.get(t.name.toLowerCase()) ?? 0;
              return (
                <li key={t.name} className="flex max-sm:flex-wrap items-center gap-2.5 px-4 py-2 hover:bg-[#F8FAFC]">
                  <span className="min-w-0 flex-1 truncate font-semibold text-slate-900">{t.name}</span>
                  <span
                    className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-semibold tabular-nums ${
                      watchCount > 0 ? "bg-sky-50 text-sky-700" : "bg-slate-100 text-slate-400"
                    }`}
                  >
                    {watchCount > 0 ? `${num(watchCount)} ngách` : "Chưa quét"}
                  </span>
                  {t.accounting && <SourceBadge custom={false}>{t.skuCount ? `Accounting · ${num(t.skuCount)} SKU` : "Bảng giá vốn"}</SourceBadge>}
                  {t.createdBy && <SourceBadge custom>Tự thêm · {t.createdBy}</SourceBadge>}
                  <button
                    type="button"
                    onClick={() => setScanType(t.name)}
                    title={`Quét cả bộ ngách cho phôi "${t.name}"`}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#2D8952]/30 bg-[#ECFDF5] px-2.5 py-1 text-[12px] font-semibold text-[#236E41] hover:bg-[#D1FAE5]"
                  >
                    <PlayIcon size={12} weight="fill" />
                    Quét
                  </button>
                  <span className="w-8 shrink-0 text-right">
                    {t.createdBy && (
                      <DeleteButton
                        label={`Xoá ${t.name}`}
                        disabled={busy}
                        onClick={() => void call("DELETE", { productTypes: [t.name] }, () => `Đã xoá phôi "${t.name}".`)}
                      />
                    )}
                  </span>
                </li>
              );
            })}
            {types && typeRows.length === 0 && <li className="px-4 py-8 text-center text-slate-500">Không có phôi nào.</li>}
          </ul>
          {typeRows.length > typeLimit && (
            <button
              type="button"
              onClick={() => setTypeLimit((l) => l + PAGE * 5)}
              className="border-t border-slate-200 py-2.5 text-[13px] font-semibold text-[#2D8952] hover:bg-[#ECFDF5]"
            >
              Xem thêm ({num(typeRows.length - typeLimit)})
            </button>
          )}
        </Card>
      </div>

      {scanType && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Quét phôi ${scanType}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setScanType(null)}
        >
          <div
            className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-[#ECFDF5] px-4 py-3">
              <div>
                <h3 className="text-[16px] font-bold text-slate-900">
                  Quét phôi &quot;{scanType}&quot;
                </h3>
                <p className="text-[12px] text-slate-600">
                  Nạp toàn bộ ngách trong từ điển ghép với phôi này vào hàng chờ máy quét
                </p>
              </div>
              <button
                type="button"
                aria-label="Đóng"
                onClick={() => setScanType(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-white/80 hover:text-slate-900"
              >
                <XIcon size={18} weight="bold" />
              </button>
            </div>
            <SeedPanel
              initialProductType={scanType}
              onDone={() => {
                setReloadKey((k) => k + 1);
                setNotice({ tone: "ok", text: `Đã nạp hàng chờ quét cho phôi "${scanType}". Máy quét sẽ tự động chạy.` });
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
