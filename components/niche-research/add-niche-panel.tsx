"use client";

// Khung "Thêm ngách" của Danh sách ngách: ghép nhiều ngách × nhiều phôi thành keyword (xem trước trước khi thêm),
// nhập keyword tự do, hoặc nạp cả từ điển. Ngách có thể là cả một nhóm của từ điển (vd ANIMALS/PETS).
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BookOpenTextIcon, IntersectIcon, PlusIcon, TextAaIcon, XIcon } from "@phosphor-icons/react";
import {
  WATCH_FREQUENCY_LABEL,
  buildWatchKeyword,
  normalizeWatchKeyword,
  type TaxonomyEntry,
  type WatchFrequency,
  type WatchItem,
} from "@/lib/niche-research/watch";
import { fbmKeyword } from "@/lib/niche-research/fbm-keyword";
import { SeedPanel } from "./market-overview";
import { loadProductTypes, resetProductTypesCache } from "./product-type-input";
import { HelpPopover, json, num, sendJson } from "./scan-ui";

const FREQUENCIES = Object.keys(WATCH_FREQUENCY_LABEL) as WatchFrequency[];
/** Nhóm quá rộng / ít giá trị (giống mặc định của Nạp từ điển) — không đưa vào gợi ý. */
const BROAD_GROUPS = ["U.S. CITIES", "NAMES", "IDEAS", "MUSIC"];
/** Ngách gõ tay chưa có trong từ điển → tự thêm vào nhóm này (dọn nhóm sau ở Quản lý quét → Từ điển). */
const NEW_NICHE_GROUP = "TỰ THÊM";
const CHUNK = 200; // API nhận tối đa 200 keyword mỗi lần
const PREVIEW_MAX = 60;
const post = (body: unknown) => sendJson("/api/niche-research/watch", body);

type NicheChip =
  | { kind: "niche"; niche: string; group: string | null }
  | { kind: "group"; group: string; count: number }
  | { kind: "all"; count: number };
type Suggestion = { key: string; label: string; hint?: string; pick: () => void };

const chipKey = (c: NicheChip) =>
  c.kind === "all" ? "all" : c.kind === "group" ? `g:${c.group}` : `n:${normalizeWatchKeyword(c.niche)}`;
/** Tách chuỗi dán vào theo dòng / dấu phẩy / dấu chấm phẩy. */
const splitInput = (raw: string) =>
  raw
    .split(/[\n,;]/)
    .map((s) => s.trim())
    .filter(Boolean);

// ---------- Ô nhập dạng thẻ ----------
function ChipField({
  label,
  hint,
  chips,
  placeholder,
  draft,
  onDraft,
  onCommit,
  onBackspace,
  suggestions,
  ideas = [],
  onClear,
}: {
  label: string;
  hint?: ReactNode;
  chips: ReactNode;
  placeholder: string;
  draft: string;
  onDraft: (v: string) => void;
  /** Enter / dấu phẩy / dán nhiều dòng → thêm thẻ. */
  onCommit: (values: string[]) => void;
  onBackspace: () => void;
  suggestions: Suggestion[];
  /** Gợi ý nhanh hiện dưới ô khi chưa gõ gì. */
  ideas?: Suggestion[];
  onClear?: () => void;
}) {
  const [focused, setFocused] = useState(false);
  // -1 = chưa chọn gợi ý nào: Enter thêm đúng chữ đã gõ (trừ khi trùng tên một gợi ý)
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  // Bộ gõ tiếng Việt (Telex/VNI) giữ chữ cuối ở trạng thái "đang gõ dở": Enter lúc đó chỉ để chốt chữ.
  // Nếu thêm thẻ ngay, bộ gõ lại chèn chữ cuối vào ô → ra 2 thẻ ("đi câu" + "câu"). Nên đợi gõ xong mới thêm.
  const composing = useRef(false);
  const commitAfterCompose = useRef(false);
  // Chưa gõ gì → trượt ra gợi ý sẵn; đang gõ → gợi ý khớp chữ đã gõ
  const list = draft.trim() ? suggestions : ideas;
  const open = focused && list.length > 0;
  const activeIndex = Math.min(active, list.length - 1);

  return (
    <div className="relative flex min-w-0 flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold text-slate-700">{label}</span>
        <span className="flex items-center gap-2 text-[12px] text-slate-400">
          {hint}
          {onClear && (
            <button type="button" onClick={onClear} className="font-semibold text-[#2D8952] hover:underline">
              Xoá hết
            </button>
          )}
        </span>
      </div>
      <div
        onClick={() => inputRef.current?.focus()}
        className={`flex min-h-10 cursor-text flex-wrap items-center gap-1.5 rounded-lg border bg-white px-2 py-1.5 ${
          focused ? "border-[#2D8952] outline-3 outline-[#2D8952]/20" : "border-slate-300 hover:border-slate-400"
        }`}
      >
        {chips}
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => {
            const v = e.target.value;
            if (/[,;\n]/.test(v)) {
              onCommit(splitInput(v));
              onDraft("");
            } else {
              onDraft(v);
              setActive(-1);
            }
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (/[\n,;]/.test(text)) {
              e.preventDefault();
              onCommit(splitInput(draft + text));
              onDraft("");
            }
          }}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={(e) => {
            composing.current = false;
            if (commitAfterCompose.current) {
              commitAfterCompose.current = false;
              const value = e.currentTarget.value;
              // đợi React nhận chữ cuối của bộ gõ rồi mới thêm thẻ
              window.setTimeout(() => {
                if (value.trim()) onCommit([value]);
                onDraft("");
              }, 0);
            }
          }}
          onKeyDown={(e) => {
            if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) {
              if (e.key === "Enter") {
                e.preventDefault();
                commitAfterCompose.current = true;
              }
              return;
            }
            if (e.key === "ArrowDown" && open) {
              e.preventDefault();
              setActive((i) => Math.min(i + 1, list.length - 1));
            } else if (e.key === "ArrowUp" && open) {
              e.preventDefault();
              setActive((i) => Math.max(i - 1, -1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const exact = list.find((s) => s.label.toLowerCase() === draft.trim().toLowerCase());
              if (open && activeIndex >= 0) list[activeIndex].pick();
              else if (exact) exact.pick();
              else if (draft.trim()) onCommit([draft]);
              onDraft("");
            } else if (e.key === "Backspace" && !draft) {
              onBackspace();
            } else if (e.key === "Escape") {
              inputRef.current?.blur();
            }
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (draft.trim()) {
              onCommit([draft]);
              onDraft("");
            }
          }}
          placeholder={placeholder}
          className="h-7 min-w-32 flex-1 bg-transparent px-1 text-[14px] outline-none placeholder:text-slate-400"
        />
      </div>
      {open && (
        <ul className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {!draft.trim() && <li className="px-3 pb-1 pt-1.5 text-[12px] font-semibold text-slate-400">Gợi ý</li>}
          {list.map((s, i) => (
            <li key={s.key}>
              <button
                type="button"
                // mousedown: chọn trước khi ô nhập mất focus (blur sẽ thêm chữ đang gõ)
                onMouseDown={(e) => {
                  e.preventDefault();
                  s.pick();
                  onDraft("");
                }}
                onMouseEnter={() => setActive(i)}
                className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-[14px] ${i === activeIndex ? "bg-[#ECFDF5]" : ""}`}
              >
                <span className="truncate font-semibold text-slate-800">{s.label}</span>
                {s.hint && <span className="shrink-0 text-[12px] text-slate-400">{s.hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Chip({ children, tone = "blue", onRemove }: { children: ReactNode; tone?: "blue" | "slate"; onRemove: () => void }) {
  return (
    <span
      className={`inline-flex h-7 max-w-full items-center gap-1 rounded-md pl-2 pr-1 text-[13px] font-semibold ${
        tone === "blue" ? "bg-[#D1FAE5] text-[#1E40AF]" : "bg-slate-100 text-slate-700 ring-1 ring-slate-200"
      }`}
    >
      <span className="truncate">{children}</span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
        aria-label="Bỏ"
        className="rounded p-0.5 opacity-60 hover:bg-white/70 hover:opacity-100"
      >
        <XIcon size={12} weight="bold" />
      </button>
    </span>
  );
}

const ADD_HELP = [
  ["Ghép ngách × phôi", "Nhập một hoặc nhiều ngách và một hoặc nhiều phôi. Mỗi ngách ghép với mỗi phôi thành một keyword, vd 3 ngách × 2 phôi = 6 keyword. Xem trước danh sách ngay bên dưới trước khi thêm."],
  ["Cách nhập", "Gõ rồi Enter hoặc dấu phẩy để thành thẻ; dán nhiều dòng cũng tự tách. Bấm vào gợi ý (hoặc ↑ ↓ rồi Enter) để lấy đúng tên trong từ điển. Backspace khi ô trống để bỏ thẻ cuối."],
  ["Cả nhóm", "Gõ tên nhóm của từ điển (vd animals) rồi chọn “Cả nhóm …” để thêm mọi ngách trong nhóm."],
  ["Phôi để trống", "Keyword chỉ gồm tên ngách, không ghép phôi."],
  ["Keyword đã có", "Tô vàng trong phần xem trước. Thêm lại không tạo trùng; nếu ngách đó đang ẩn thì sẽ hiện lại."],
  ["Thêm & quét", "Thêm rồi đưa vào Hàng chờ quét ngay bên dưới: ngách người dùng thêm được quét trước mọi ngách quét lại định kỳ, thêm trước quét trước. Hàng chờ hiện vị trí, giờ dự kiến, tiến độ từng bước và báo khi xong."],
  ["Chỉ thêm", "Chỉ thêm vào danh sách theo dõi, máy quét quét theo lịch thường (không chen hàng)."],
  ["Keyword tự do", "Dán keyword đầy đủ, mỗi dòng một keyword, không ghép phôi."],
  ["Phủ 1 phôi", "Thêm cả từ điển ngách (trừ các nhóm bỏ chọn) ghép với một phôi để quét toàn bộ ngách cho phôi đó."],
] as const;

// ---------- Khung chính ----------
export function AddNichePanel({
  taxonomy,
  items,
  fbm = false,
  onAdded,
  onNotice,
  onQueued,
  modes = ["combo", "keywords", "seed"],
}: {
  taxonomy: TaxonomyEntry[];
  items: WatchItem[];
  /** Cách thêm được hiện (Ngách của tôi: ghép + keyword tự do; Quản lý quét → Danh sách ngách: Phủ 1 phôi). */
  modes?: ReadonlyArray<"combo" | "keywords" | "seed">;
  /** Quét FBM: keyword thành "personalized X", vẫn gắn ngách + phôi. */
  fbm?: boolean;
  /** Đã thêm xong: tải lại bảng. */
  onAdded: () => Promise<WatchItem[]>;
  onNotice: (tone: "ok" | "error", text: string) => void;
  /** Vừa đưa ngách vào Hàng chờ quét → tải lại hàng chờ. */
  onQueued?: () => void;
}) {
  const [mode, setMode] = useState<"combo" | "keywords" | "seed">(modes[0] ?? "combo");
  const [niches, setNiches] = useState<NicheChip[]>([]);
  const [nicheDraft, setNicheDraft] = useState("");
  const [types, setTypes] = useState<string[]>([]);
  const [typeDraft, setTypeDraft] = useState("");
  const [typeOptions, setTypeOptions] = useState<Array<{ name: string; skuCount: number; createdBy?: string }>>([]);
  const [bulkText, setBulkText] = useState("");
  const [frequency, setFrequency] = useState<WatchFrequency>("once");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadProductTypes().then((list) => !cancelled && setTypeOptions(list));
    return () => {
      cancelled = true;
    };
  }, []);

  // Từ điển: ngách → nhóm, nhóm → các ngách
  const { nicheGroup, groupNiches } = useMemo(() => {
    const nicheGroup = new Map<string, TaxonomyEntry>();
    const groupNiches = new Map<string, TaxonomyEntry[]>();
    for (const t of taxonomy) {
      const k = normalizeWatchKeyword(t.niche);
      if (!nicheGroup.has(k)) nicheGroup.set(k, t);
      const list = groupNiches.get(t.group) ?? [];
      list.push(t);
      groupNiches.set(t.group, list);
    }
    return { nicheGroup, groupNiches };
  }, [taxonomy]);

  const existingKeywords = useMemo(() => new Map(items.map((i) => [i.keyword, i])), [items]);

  function addNiches(values: string[]) {
    setNiches((cur) => {
      const seen = new Set(cur.map(chipKey));
      const next = [...cur];
      for (const v of values) {
        const n = v.trim();
        if (n.length < 2) continue;
        const taxo = nicheGroup.get(normalizeWatchKeyword(n));
        const chip: NicheChip = { kind: "niche", niche: taxo?.niche ?? n, group: taxo?.group ?? null };
        if (!seen.has(chipKey(chip))) {
          seen.add(chipKey(chip));
          next.push(chip);
        }
      }
      return next;
    });
  }
  function addChip(chip: NicheChip) {
    setNiches((cur) => (cur.some((c) => chipKey(c) === chipKey(chip)) ? cur : [...cur, chip]));
  }
  function addTypes(values: string[]) {
    setTypes((cur) => {
      const next = [...cur];
      for (const v of values) {
        const t = normalizeWatchKeyword(v);
        if (t && !next.includes(t)) next.push(t);
      }
      return next;
    });
  }

  const usableDictCount = useMemo(
    () => taxonomy.filter((t) => !BROAD_GROUPS.includes(t.group)).length,
    [taxonomy],
  );

  const nicheSuggestions = useMemo<Suggestion[]>(() => {
    const q = nicheDraft.trim().toLowerCase();
    if (q.length < 2) return [];
    const taken = new Set(niches.map(chipKey));
    const allOpt: Suggestion[] =
      !taken.has("all") && usableDictCount > 0 && ("tất cả".includes(q) || "tat ca".includes(q) || "all".includes(q))
        ? [
            {
              key: "all",
              label: "Tất cả ngách (từ điển)",
              hint: `${num(usableDictCount)} ngách`,
              pick: () => addChip({ kind: "all", count: usableDictCount }),
            },
          ]
        : [];
    const groups = Array.from(groupNiches.entries())
      .filter(([g]) => g.toLowerCase().includes(q) && !taken.has(`g:${g}`))
      .slice(0, 3)
      .map(([g, list]) => ({
        key: `g:${g}`,
        label: `Cả nhóm ${g}`,
        hint: `${num(list.length)} ngách`,
        pick: () => addChip({ kind: "group", group: g, count: list.length }),
      }));
    const seen = new Set<string>();
    const singles = taxonomy
      .filter((t) => t.niche.toLowerCase().includes(q))
      .filter((t) => {
        const k = normalizeWatchKeyword(t.niche);
        return !seen.has(k) && !taken.has(`n:${k}`) && seen.add(k);
      })
      .slice(0, 8)
      .map((t) => ({
        key: `n:${t.group}|${t.niche}`,
        label: t.niche,
        hint: t.group,
        pick: () => addChip({ kind: "niche", niche: t.niche, group: t.group }),
      }));
    return [...allOpt, ...groups, ...singles];
  }, [nicheDraft, niches, taxonomy, groupNiches, usableDictCount]);

  const typeSuggestions = useMemo<Suggestion[]>(() => {
    const q = typeDraft.trim().toLowerCase();
    if (!q) return [];
    return typeOptions
      .filter((o) => !types.includes(normalizeWatchKeyword(o.name)) && o.name.toLowerCase().includes(q))
      .slice(0, 10)
      .map((o) => ({
        key: o.name,
        label: o.name,
        hint: o.skuCount ? `${o.skuCount} SKU` : o.createdBy ? "tự thêm" : "bảng giá vốn",
        pick: () => addTypes([o.name]),
      }));
  }, [typeDraft, typeOptions, types]);

  // Gợi ý khi ô trống: vài nhóm lớn + vài ngách trong từ điển chưa có trong danh sách; phôi nhiều SKU nhất
  const nicheIdeas = useMemo<Suggestion[]>(() => {
    const taken = new Set(niches.map(chipKey));
    const usable = Array.from(groupNiches.entries()).filter(([g]) => !BROAD_GROUPS.includes(g));
    const groups = usable
      .filter(([g]) => !taken.has(`g:${g}`))
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 2)
      .map(([g, list]) => ({
        key: `g:${g}`,
        label: `Nhóm ${g}`,
        hint: `${num(list.length)} ngách`,
        pick: () => addChip({ kind: "group", group: g, count: list.length }),
      }));
    // Mỗi nhóm một ngách tên ngắn (không ngoặc, không số), chưa có trong danh sách với phôi đang chọn
    const firstType = types[0] ?? "";
    const singles: Suggestion[] = [];
    for (const [, list] of usable) {
      if (singles.length >= 5) break;
      const t = list.find((x) => {
        const k = normalizeWatchKeyword(x.niche);
        return (
          /^[a-z][a-z' -]{2,18}$/i.test(x.niche) &&
          !taken.has(`n:${k}`) &&
          !existingKeywords.has(buildWatchKeyword(x.niche, firstType))
        );
      });
      if (t) singles.push({ key: `n:${normalizeWatchKeyword(t.niche)}`, label: t.niche, hint: t.group, pick: () => addChip({ kind: "niche", niche: t.niche, group: t.group }) });
    }
    const allOpt: Suggestion[] =
      !taken.has("all") && usableDictCount > 0
        ? [
            {
              key: "all",
              label: "Tất cả ngách (từ điển)",
              hint: `${num(usableDictCount)} ngách`,
              pick: () => addChip({ kind: "all", count: usableDictCount }),
            },
          ]
        : [];
    return [...allOpt, ...singles, ...groups];
  }, [niches, groupNiches, types, existingKeywords, usableDictCount]);
  const typeIdeas = useMemo<Suggestion[]>(
    () =>
      typeOptions
        .filter((o) => !types.includes(normalizeWatchKeyword(o.name)))
        .slice(0, 5)
        .map((o) => ({ key: o.name, label: o.name, hint: o.skuCount ? `${o.skuCount} SKU` : undefined, pick: () => addTypes([o.name]) })),
    [typeOptions, types],
  );

  // Gộp cả chữ đang gõ dở (không bắt buộc phải nhấn Enter trước khi bấm Quét)
  const effectiveNiches = useMemo(() => {
    const raw = nicheDraft.trim();
    if (raw.length < 2) return niches;
    const taxo = nicheGroup.get(normalizeWatchKeyword(raw));
    const draftChip: NicheChip = { kind: "niche", niche: taxo?.niche ?? raw, group: taxo?.group ?? null };
    return niches.some((c) => chipKey(c) === chipKey(draftChip)) ? niches : [...niches, draftChip];
  }, [niches, nicheDraft, nicheGroup]);

  const effectiveTypes = useMemo(() => {
    const raw = normalizeWatchKeyword(typeDraft);
    if (raw.length < 2 || types.includes(raw)) return types;
    return [...types, raw];
  }, [types, typeDraft]);

  // Chỉ chọn Phôi (hoặc chọn "Tất cả ngách") → quét cả bộ từ điển ngách cho phôi đó
  const hasAllNiches = effectiveNiches.some((c) => c.kind === "all");
  const seedOnlyTypes =
    mode === "combo" &&
    effectiveTypes.length > 0 &&
    (effectiveNiches.length === 0 || hasAllNiches);

  // Mọi tổ hợp ngách × phôi (bỏ trùng). Không chọn phôi nào → keyword chính là ngách.
  const combos = useMemo(() => {
    const flat: Array<{ niche: string; group: string | null }> = [];
    for (const c of effectiveNiches) {
      if (c.kind === "all") continue;
      if (c.kind === "group") for (const t of groupNiches.get(c.group) ?? []) flat.push({ niche: t.niche, group: t.group });
      else flat.push({ niche: c.niche, group: c.group });
    }
    const out = new Map<string, { keyword: string; niche: string; group: string | null; productType: string | null }>();
    for (const n of flat) {
      for (const p of effectiveTypes.length ? effectiveTypes : [null]) {
        const base = buildWatchKeyword(n.niche, p ?? "");
        const keyword = fbm ? fbmKeyword(base) : base;
        if (base.length >= 3 && !out.has(keyword)) out.set(keyword, { keyword, niche: n.niche, group: n.group, productType: p });
      }
    }
    return Array.from(out.values());
  }, [effectiveNiches, effectiveTypes, groupNiches, fbm]);
  const comboNew = combos.filter((c) => !existingKeywords.has(c.keyword));

  const bulkKeywords = useMemo(
    () => Array.from(new Set(splitInput(bulkText).map(normalizeWatchKeyword).filter((k) => k.length >= 3))),
    [bulkText],
  );

  async function saveNewProductTypes(usedTypes: string[]) {
    const known = new Set(typeOptions.map((o) => normalizeWatchKeyword(o.name)));
    const newTypes = usedTypes.filter((t) => t && !known.has(t));
    if (newTypes.length === 0) return;
    try {
      await sendJson("/api/niche-research/dictionary", { productTypes: newTypes }, "POST");
      resetProductTypesCache();
      void loadProductTypes().then(setTypeOptions);
    } catch {
      // Không chặn luồng quét nếu lưu gợi ý từ điển thất bại
    }
  }

  async function submit(scanNow: boolean) {
    if (seedOnlyTypes) {
      setSaving(true);
      try {
        void saveNewProductTypes(effectiveTypes);
        let totalAdded = 0;
        let totalRequested = 0;
        for (const pt of effectiveTypes) {
          const res = await json<{ added: number; requested?: number }>(
            await post({
              seedTaxonomy: { productType: pt, excludeGroups: BROAD_GROUPS },
              frequency,
            }),
            "Không nạp được.",
          );
          totalAdded += res.added ?? 0;
          totalRequested += res.requested ?? 0;
        }
        await onAdded();
        onQueued?.();
        onNotice(
          "ok",
          `Đã nạp ${num(totalAdded)} ngách cho phôi "${effectiveTypes.join(", ")}", đưa ${num(totalRequested)} ngách chưa quét vào hàng chờ. Theo dõi tiến độ ở Ngách của tôi.`,
        );
        setTypes([]);
        setTypeDraft("");
      } catch (e) {
        onNotice("error", e instanceof Error ? e.message : String(e));
      } finally {
        setSaving(false);
      }
      return;
    }

    // Ngách chưa có trong từ điển → thêm vào từ điển (nhóm "TỰ THÊM") để lần sau có gợi ý và "Phủ 1 phôi" ghép được
    const newNiches = mode === "combo" ? Array.from(new Set(combos.filter((c) => !c.group).map((c) => c.niche))) : [];
    let newNicheGroup: string | null = null;
    if (newNiches.length > 0) {
      try {
        await sendJson("/api/niche-research/dictionary", { niches: { group: NEW_NICHE_GROUP, names: newNiches } }, "POST");
        newNicheGroup = NEW_NICHE_GROUP;
      } catch {
        // Không chặn luồng quét nếu lưu từ điển thất bại
      }
    }
    const payloads =
      mode === "combo"
        ? combos.map((c) =>
            c.productType
              ? { item: { niche: c.niche, group: c.group ?? newNicheGroup, productType: c.productType, fbm } }
              : { keyword: c.keyword },
          )
        : bulkKeywords.map((k) => ({ keyword: k }));
    const wanted = mode === "combo" ? combos.map((c) => c.keyword) : bulkKeywords;
    if (payloads.length === 0) return;
    setSaving(true);
    try {
      if (mode === "combo" && effectiveTypes.length > 0) {
        void saveNewProductTypes(effectiveTypes);
      }
      for (let i = 0; i < payloads.length; i += CHUNK) {
        const part = payloads.slice(i, i + CHUNK);
        await json(
          await post({
            items: part.flatMap((p) => ("item" in p && p.item ? [p.item] : [])),
            keywords: part.flatMap((p) => ("keyword" in p && p.keyword ? [p.keyword] : [])),
            frequency,
          }),
          "Không thêm được.",
        );
      }
      const fresh = await onAdded();
      // Giữ đúng thứ tự người dùng nhập (thêm trước quét trước)
      const byKeyword = new Map(fresh.map((i) => [i.keyword, i]));
      const added = wanted.flatMap((k) => (byKeyword.get(k) ? [byKeyword.get(k)!] : []));
      if (scanNow && added.length > 0) {
        // Đưa vào Hàng chờ quét (máy quét lấy ngách người dùng thêm trước, thêm trước quét trước)
        const { created, already } = await json<{ created: number; already: number }>(
          await sendJson("/api/niche-research/scan-requests", { ids: added.map((i) => i.id) }),
          "Đã thêm nhưng không đưa vào hàng chờ quét được.",
        );
        onQueued?.();
        onNotice(
          "ok",
          `Đã thêm ${num(added.length)} keyword vào hàng chờ quét${already ? ` (${num(already)} keyword đã có trong hàng)` : ""} — theo dõi tiến độ ở Ngách của tôi.`,
        );
        void created;
      } else {
        onNotice("ok", `Đã thêm ${num(added.length)} keyword.`);
      }
      if (mode === "combo") {
        setNiches([]);
        setNicheDraft("");
        setTypeDraft("");
      } else {
        setBulkText("");
      }
    } catch (e) {
      onNotice("error", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  const count = mode === "combo" ? combos.length : bulkKeywords.length;
  const newCount = mode === "combo" ? comboNew.length : bulkKeywords.filter((k) => !existingKeywords.has(k)).length;
  const canSubmit = seedOnlyTypes ? !fbm : count > 0;
  const scanLabel = seedOnlyTypes
    ? "Quét cả bộ ngách"
    : count > 1
      ? `Quét ${num(count)}`
      : "Quét ngay";

  return (
    <section aria-label="Thêm ngách" className="relative z-20 overflow-visible rounded-xl border border-[#BFDBFE] bg-white shadow-xs">
      <div className="flex flex-wrap items-center gap-3 rounded-t-xl border-b border-[#D1FAE5] bg-gradient-to-r from-[#ECFDF5] to-white px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="flex size-9 items-center justify-center rounded-lg bg-[#2D8952] text-white shadow-xs">
            <PlusIcon size={18} weight="bold" />
          </span>
          <div className="leading-tight">
            <h2 className="text-[15px] font-bold text-slate-900">Thêm ngách</h2>
            <p className="text-[12px] text-slate-500">Thêm keyword để máy quét theo dõi</p>
          </div>
        </div>
        <div className="flex rounded-lg bg-white p-0.5 text-[13px] font-semibold ring-1 ring-[#D1FAE5]" role="tablist">
          {(
            [
              ["combo", "Ghép ngách × phôi", IntersectIcon],
              ["keywords", "Keyword tự do", TextAaIcon],
              ["seed", "Phủ 1 phôi", BookOpenTextIcon],
            ] as const
          ).filter(([key]) => modes.includes(key)).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={mode === key}
              onClick={() => setMode(key)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors duration-150 ${
                mode === key ? "bg-[#2D8952] text-white shadow-xs" : "text-slate-600 hover:bg-[#ECFDF5] hover:text-[#236E41]"
              }`}
            >
              <Icon aria-hidden="true" size={15} weight={mode === key ? "bold" : "regular"} />
              {label}
            </button>
          ))}
        </div>
        <div className="ml-auto">
          <HelpPopover title="Thêm ngách" items={ADD_HELP} />
        </div>
      </div>

      {mode === "seed" ? (
        <SeedPanel onDone={() => void onAdded()} />
      ) : (
        <div className="space-y-3 px-4 py-3">
          {mode === "combo" ? (
            <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)_9rem]">
              <ChipField
                label="Ngách"
                hint={niches.length > 0 ? `${num(niches.length)} mục` : undefined}
                ideas={nicheIdeas}
                placeholder={niches.length ? "thêm ngách…" : "vd: fishing, nurse, pug…"}
                draft={nicheDraft}
                onDraft={setNicheDraft}
                onCommit={addNiches}
                onBackspace={() => setNiches((cur) => cur.slice(0, -1))}
                suggestions={nicheSuggestions}
                onClear={niches.length > 1 ? () => setNiches([]) : undefined}
                chips={niches.map((c) => (
                  <Chip key={chipKey(c)} tone={c.kind === "niche" ? "blue" : "slate"} onRemove={() => setNiches((cur) => cur.filter((x) => chipKey(x) !== chipKey(c)))}>
                    {c.kind === "all" ? (
                      <>
                        Tất cả ngách <span className="font-normal text-slate-500">· {num(c.count)}</span>
                      </>
                    ) : c.kind === "group" ? (
                      <>
                        Nhóm {c.group} <span className="font-normal text-slate-500">· {num(c.count)}</span>
                      </>
                    ) : (
                      c.niche
                    )}
                  </Chip>
                ))}
              />
              <ChipField
                label="Phôi"
                hint={types.length > 1 ? `${num(types.length)} phôi` : undefined}
                ideas={typeIdeas}
                placeholder={types.length ? "thêm phôi…" : "vd: ornament, mug…"}
                draft={typeDraft}
                onDraft={setTypeDraft}
                onCommit={addTypes}
                onBackspace={() => setTypes((cur) => cur.slice(0, -1))}
                suggestions={typeSuggestions}
                chips={types.map((t) => (
                  <Chip key={t} onRemove={() => setTypes((cur) => cur.filter((x) => x !== t))}>
                    {t}
                  </Chip>
                ))}
              />
              <FrequencyField value={frequency} onChange={setFrequency} />
            </div>
          ) : (
            <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_9rem]">
              <label className="flex min-w-0 flex-col gap-1">
                <span className="text-[13px] font-semibold text-slate-700">Keyword đầy đủ, mỗi dòng một keyword</span>
                <textarea
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  rows={4}
                  placeholder={"fishing ornament\nnurse mug\npug christmas ornament"}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px] hover:border-slate-400 focus-visible:border-[#2D8952] focus-visible:outline-3 focus-visible:outline-[#2D8952]/20"
                />
              </label>
              <FrequencyField value={frequency} onChange={setFrequency} />
            </div>
          )}

          {/* Xem trước + nút thêm */}
          <div
            className={`flex flex-wrap items-start gap-3 rounded-lg px-3 py-2.5 transition-colors duration-150 ${
              !canSubmit ? "border border-dashed border-slate-300 bg-slate-50/60" : "bg-emerald-50/70 ring-1 ring-emerald-200"
            }`}
          >
            <div className="min-w-0 flex-1">
              {seedOnlyTypes && fbm ? (
                <p className="py-1.5 text-[13px] text-slate-700">Quét FBM cần chọn ngách hoặc nhóm cụ thể, không quét cả từ điển.</p>
              ) : seedOnlyTypes ? (
                <p className="py-1 text-[13px] text-slate-700">
                  Sẽ quét <b>toàn bộ từ điển ngách</b> (trừ nhóm rộng) cho phôi:{" "}
                  <span className="font-semibold text-[#236E41]">{effectiveTypes.join(", ")}</span>
                </p>
              ) : count === 0 ? (
                <p className="py-1.5 text-[13px] text-slate-500">
                  {mode === "combo"
                    ? "Chọn Ngách, Phôi hoặc cả hai rồi bấm Quét ngay."
                    : "Dán keyword ở trên, mỗi dòng một keyword."}
                </p>
              ) : (
                <>
                  <p className="text-[13px] text-slate-700">
                    Sẽ thêm{" "}
                    <b className="rounded bg-emerald-600 px-1.5 py-0.5 text-[12px] font-bold tabular-nums text-white">{num(count)}</b>{" "}
                    keyword
                    {newCount < count && (
                      <span className="text-amber-700"> · {num(count - newCount)} đã có trong danh sách</span>
                    )}
                  </p>
                  {mode === "combo" && (
                    <div className="mt-1.5 flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                      {combos.slice(0, PREVIEW_MAX).map((c) => {
                        const had = existingKeywords.has(c.keyword);
                        return (
                          <span
                            key={c.keyword}
                            title={had ? "Đã có trong danh sách" : undefined}
                            className={`rounded px-1.5 py-0.5 text-[12px] font-medium ${
                              had ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200" : "bg-white text-slate-700 ring-1 ring-slate-200"
                            }`}
                          >
                            {c.keyword}
                          </span>
                        );
                      })}
                      {combos.length > PREVIEW_MAX && (
                        <span className="px-1.5 py-0.5 text-[12px] text-slate-500">và {num(combos.length - PREVIEW_MAX)} keyword nữa</span>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="flex shrink-0 gap-2">
              {!seedOnlyTypes && (
                <button
                  type="button"
                  disabled={!canSubmit || saving}
                  onClick={() => submit(false)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 font-semibold text-slate-800 hover:border-[#2D8952] hover:text-[#236E41] disabled:opacity-40"
                >
                  {saving ? "Đang lưu…" : "Chỉ lưu"}
                </button>
              )}
              <button
                type="button"
                disabled={!canSubmit || saving}
                onClick={() => submit(true)}
                title="Thêm rồi đưa vào Hàng chờ quét ngay"
                className="h-10 rounded-lg bg-[#2D8952] px-4 font-semibold text-white hover:bg-[#236E41] disabled:opacity-40"
              >
                {saving ? "Đang xử lý…" : scanLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function FrequencyField({ value, onChange }: { value: WatchFrequency; onChange: (v: WatchFrequency) => void }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[13px] font-semibold text-slate-700">Tần suất</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as WatchFrequency)}
        className="h-10 cursor-pointer rounded-lg border border-slate-300 bg-white px-2 text-[14px] hover:border-slate-400 focus-visible:border-[#2D8952] focus-visible:outline-3 focus-visible:outline-[#2D8952]/20"
      >
        {FREQUENCIES.map((f) => (
          <option key={f} value={f}>
            {WATCH_FREQUENCY_LABEL[f]}
          </option>
        ))}
      </select>
    </label>
  );
}
