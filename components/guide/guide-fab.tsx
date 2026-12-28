"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CaretLeftIcon, CaretRightIcon, ChatCircleDotsIcon, XIcon } from "@phosphor-icons/react";
import { ThemeImage, useUiThemeAssets } from "@/components/ui-theme";

// Nút tròn mở trợ lý hướng dẫn — kéo thả được, kiểu "nút nổi" của điện thoại:
// - Kéo đi đâu cũng được; thả ra thì dạt vào mép trái / phải gần nhất, giữ độ cao.
// - Kéo ra sát mép màn hình rồi thả → thu vào mép (chỉ còn mẩu nhỏ); bấm hoặc kéo mẩu đó ra là hiện lại.
// - Bấm (không kéo) = mở / đóng khung chat.
// - Vị trí lưu theo tài khoản (/api/settings/ui-preferences → guideFab), dùng chung mọi màn có trợ lý.

export interface GuideFabPosition {
  side: "left" | "right";
  /** Tâm nút theo chiều cao màn hình, 0 = trên cùng, 1 = dưới cùng */
  y: number;
  tucked: boolean;
}

const SIZE = 60;
const MARGIN = 16;
/** Phần còn thò ra khi thu vào mép */
const TUCK_VISIBLE = 20;
/** Thả trong khoảng này tính từ mép màn hình = thu vào */
const TUCK_ZONE = 24;
/** Di chuyển dưới ngưỡng này coi là bấm, không phải kéo */
const DRAG_THRESHOLD = 5;
const DEFAULT_POS: GuideFabPosition = { side: "right", y: 1, tucked: false };

// Tải 1 lần mỗi phiên trình duyệt cho mọi màn (không gọi API mỗi lần đổi tab)
let savedPromise: Promise<GuideFabPosition | null> | null = null;
function loadSaved(): Promise<GuideFabPosition | null> {
  savedPromise ??= fetch("/api/settings/ui-preferences", { cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => (data?.preferences?.guideFab as GuideFabPosition | null) ?? null)
    .catch(() => null);
  return savedPromise;
}
function save(pos: GuideFabPosition) {
  savedPromise = Promise.resolve(pos);
  fetch("/api/settings/ui-preferences", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ guideFab: pos }),
  }).catch(() => { });
}

/** Toạ độ đỉnh nút (px) từ tâm theo tỉ lệ, kẹp trong màn hình */
function topOf(y: number) {
  const h = typeof window === "undefined" ? 800 : window.innerHeight;
  return Math.min(h - SIZE - MARGIN, Math.max(MARGIN, y * h - SIZE / 2));
}

export function GuideFab({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { botIcon } = useUiThemeAssets();
  const [mounted, setMounted] = useState(false);
  const [pos, setPos] = useState<GuideFabPosition>(DEFAULT_POS);
  /** Đang kéo: vị trí tự do theo con trỏ (px) */
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const start = useRef<{ px: number; py: number; ox: number; oy: number; moved: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const [, setViewport] = useState(0);

  useEffect(() => {
    setMounted(true);
    let alive = true;
    void loadSaved().then((p) => {
      if (alive && p) setPos(p);
    });
    // Đổi cỡ cửa sổ: vẽ lại để độ cao kẹp đúng màn hình mới
    const onResize = () => setViewport((n) => n + 1);
    window.addEventListener("resize", onResize);
    return () => {
      alive = false;
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    start.current = { px: e.clientX, py: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const s = start.current;
    if (!s) return;
    if (!s.moved && Math.hypot(e.clientX - s.px, e.clientY - s.py) < DRAG_THRESHOLD) return;
    s.moved = true;
    setDrag({ x: e.clientX - s.ox, y: e.clientY - s.oy });
  };

  const finish = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>, cancelled = false) => {
      const s = start.current;
      start.current = null;
      if (!s) return;
      if (!s.moved) {
        setDrag(null);
        if (cancelled) return;
        // Bấm vào mẩu đang thu: kéo ra; bấm nút thường: mở / đóng chat
        if (pos.tucked) {
          const next = { ...pos, tucked: false };
          setPos(next);
          save(next);
        } else onToggle();
        return;
      }
      const w = window.innerWidth;
      const h = window.innerHeight;
      const next: GuideFabPosition = {
        side: e.clientX < w / 2 ? "left" : "right",
        y: Math.min(1, Math.max(0, e.clientY / h)),
        tucked: e.clientX <= TUCK_ZONE || e.clientX >= w - TUCK_ZONE,
      };
      setDrag(null);
      setPos(next);
      save(next);
    },
    [pos, onToggle],
  );

  const tucked = pos.tucked && !drag;
  const top = drag ? drag.y : topOf(pos.y);
  // Cỡ nút theo px (html font-size 13px nên h-12 / w-12 chỉ ra 39px, lệch phép tính thu vào mép)
  const box = { width: `${SIZE}px`, height: `${SIZE}px` };
  const style: React.CSSProperties = drag
    ? { ...box, left: drag.x, top, transition: "none" }
    : pos.side === "left"
      ? { ...box, left: tucked ? TUCK_VISIBLE - SIZE : MARGIN, top }
      : { ...box, right: tucked ? TUCK_VISIBLE - SIZE : MARGIN, top };
  const label = tucked ? "Kéo ra trợ lý hướng dẫn" : open ? "Đóng trợ lý hướng dẫn" : "Mở trợ lý hướng dẫn";

  if (!mounted) return null;

  return (
    <button
      ref={btn}
      type="button"
      data-tour-ignore
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finish(e)}
      onPointerCancel={(e) => finish(e, true)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (pos.tucked) {
            const next = { ...pos, tucked: false };
            setPos(next);
            save(next);
          } else onToggle();
        }
      }}
      aria-label={label}
      title={tucked ? "Bấm hoặc kéo ra để hiện trợ lý" : "Trợ lý hướng dẫn sử dụng (thử nghiệm) — kéo để đổi chỗ, kéo sát mép để thu vào"}
      style={style}
      className={`fixed z-[61] flex touch-none select-none items-center justify-center transition-[left,right,top,opacity,transform] duration-200 ${open || tucked || !botIcon
          ? "rounded-full bg-indigo-600 text-white shadow-lg shadow-indigo-600/30 hover:bg-indigo-700"
          : "bg-transparent hover:scale-105"
        } ${drag ? "cursor-grabbing scale-105" : tucked ? "cursor-pointer opacity-70 hover:opacity-100" : "cursor-grab active:scale-95"
        }`}
    >
      {tucked ? (
        // Mẩu thò ra ở mép: mũi tên chỉ vào trong màn hình
        <span className={`absolute ${pos.side === "left" ? "right-0.5" : "left-0.5"}`}>
          {pos.side === "left" ? <CaretRightIcon size={14} weight="bold" /> : <CaretLeftIcon size={14} weight="bold" />}
        </span>
      ) : open ? (
        <XIcon size={22} weight="bold" />
      ) : (
        <>
          <ThemeImage
            slot="botIcon"
            className="pointer-events-none h-full w-full object-contain drop-shadow-[0_4px_10px_rgba(79,70,229,0.35)] tet:drop-shadow-[0_3px_6px_rgba(146,84,0,0.35)]"
          />
          {!botIcon && <ChatCircleDotsIcon size={28} weight="fill" />}
        </>
      )}
      {!open && !tucked && (
        <span
          className={`pointer-events-none absolute -top-1.5 rounded-full bg-amber-400 px-1.5 py-px text-[9px] font-black uppercase tracking-wide text-amber-950 shadow tet:bg-red-700 tet:text-amber-100 ${pos.side === "left" && !drag ? "-right-2" : "-left-2"
            }`}
        >
          Beta
        </span>
      )}
    </button>
  );
}
