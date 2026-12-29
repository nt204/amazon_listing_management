"use client";

import { CheckCircleIcon, PaperPlaneTiltIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";
import type { TelegramBotView } from "@/lib/telegram-bot-admin";
import { GROUP_NOTICES, TELEGRAM_NOTICES, type NoticeChoices, type TelegramNotice } from "@/lib/telegram-notices";

const HEADER_TONE: Record<TelegramBotView["id"], string> = {
  action: "border-indigo-200 bg-indigo-100 text-indigo-950",
  progress: "border-sky-200 bg-sky-100 text-sky-950",
};
const INPUT_CLASS =
  "h-11 min-w-0 rounded-lg border border-slate-300 bg-white px-3.5 text-base text-slate-900 outline-none placeholder:text-slate-600 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100";
const BUTTON_CLASS =
  "inline-flex h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-5 text-base font-bold text-slate-900 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";

type Run = (method: "PUT" | "POST" | "PATCH" | "DELETE", body: object, done: string) => Promise<boolean>;

function Switch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-8 w-14 shrink-0 cursor-pointer rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-wait ${on ? "bg-emerald-600" : "bg-slate-400"}`}
    >
      <span className={`absolute left-1 top-1 h-6 w-6 rounded-full bg-white shadow-sm transition-transform ${on ? "translate-x-6" : ""}`} />
    </button>
  );
}

interface NoticeRow {
  key: string;
  name: string;
  detail: string;
  warning?: string;
  notices: NoticeChoices;
  onToggle: (notice: TelegramNotice, on: boolean) => void;
  onRemove?: () => void;
}

/** Dòng = người / nhóm nhận, cột = loại tin. Tích là lưu ngay. */
function NoticeTable({ columns, rows, busy, empty }: { columns: TelegramNotice[]; rows: NoticeRow[]; busy: boolean; empty: string }) {
  const removable = rows.some((row) => row.onRemove);
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className={`w-full border-collapse text-base text-slate-900 ${columns.length > 2 ? "min-w-[680px]" : ""}`}>
        <thead>
          <tr className="border-b border-slate-200 bg-slate-100 text-left">
            <th scope="col" className="px-5 py-4 font-bold">Người nhận</th>
            {columns.map((column) => (
              <th key={column.id} scope="col" className="px-4 py-4 text-center font-bold">
                {column.label}
                <span className="mt-0.5 block text-sm font-medium text-slate-700">{column.desc}</span>
              </th>
            ))}
            {removable ? <th scope="col"><span className="sr-only">Gỡ</span></th> : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {rows.length === 0 ? (
            <tr><td colSpan={columns.length + 1} className="px-5 py-8 text-center text-slate-700">{empty}</td></tr>
          ) : null}
          {rows.map((row) => (
            <tr key={row.key} className="hover:bg-slate-50">
              <th scope="row" className="px-5 py-4 text-left font-bold">
                {row.name}
                <span className="mt-0.5 block text-sm font-medium text-slate-700">{row.detail}</span>
                {row.warning ? <span className="mt-0.5 block text-sm font-bold text-amber-800">{row.warning}</span> : null}
              </th>
              {columns.map((column) => {
                const on = Boolean(row.notices[column.id]);
                return (
                  <td key={column.id} className="p-0 text-center">
                    <label className="flex min-h-16 cursor-pointer items-center justify-center">
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={busy}
                        aria-label={`${row.name} nhận ${column.label}`}
                        onChange={() => row.onToggle(column, !on)}
                        className="h-6 w-6 cursor-pointer rounded accent-indigo-600"
                      />
                    </label>
                  </td>
                );
              })}
              {removable ? (
                <td className="px-4 text-right">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={row.onRemove}
                    className="cursor-pointer rounded-lg px-4 py-2.5 text-base font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                  >
                    Gỡ
                  </button>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BotSection({ bot, busy, run }: { bot: TelegramBotView; busy: boolean; run: Run }) {
  const [token, setToken] = useState("");
  const [chatId, setChatId] = useState(bot.chatId);
  const [topicId, setTopicId] = useState(bot.topicId);
  const placeChanged = chatId.trim() !== bot.chatId || topicId.trim() !== bot.topicId;

  const saveToken = async () => {
    const warning = bot.id === "action" ? " Mọi người phải mở bot mới và bấm Start thì mới nhận được tin." : "";
    if (!window.confirm(`Đổi token bot ${bot.label}?${warning}`)) return;
    if (await run("PUT", { id: bot.id, token: token.trim() }, "Đã đổi token.")) setToken("");
  };

  const rows: NoticeRow[] = bot.id === "action"
    ? bot.people.map((person) => ({
        key: person.actorId,
        name: person.name,
        detail: person.telegram ? `${person.email} · Telegram: ${person.telegram}` : person.email,
        warning: person.enabled ? undefined : "Đã gõ /stop, không nhận tin nào",
        notices: person.notices,
        onToggle: (notice, on) =>
          void run("PATCH", { actorId: person.actorId, notice: notice.id, on }, `${person.name}: ${on ? "nhận" : "không nhận"} ${notice.label}.`),
        onRemove: () => {
          if (window.confirm(`Gỡ ${person.name} khỏi bot? Muốn nhận lại phải kết nối lại Telegram.`)) {
            void run("DELETE", { actorId: person.actorId }, `Đã gỡ ${person.name}.`);
          }
        },
      }))
    : bot.chatId
      ? [{
          key: "group",
          name: "Chat của bot",
          detail: `Chat ID ${bot.chatId}${bot.topicId ? ` · Topic ${bot.topicId}` : ""}`,
          notices: bot.group,
          onToggle: (notice, on) => void run("PATCH", { notice: notice.id, on }, `Chat của bot: ${on ? "nhận" : "không nhận"} ${notice.label}.`),
        }]
      : [];

  return (
    <section aria-labelledby={`bot-${bot.id}`} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className={`flex items-center justify-between gap-4 border-b px-6 py-4 ${HEADER_TONE[bot.id]}`}>
        <h2 id={`bot-${bot.id}`} className="min-w-0 truncate text-xl font-extrabold">
          {bot.label}
          {bot.username ? <span className="text-base font-semibold"> · @{bot.username}</span> : null}
        </h2>
        <div className="flex shrink-0 items-center gap-3 text-base font-bold">
          {bot.enabled ? "Đang bật" : "Đang tắt"}
          <Switch
            on={bot.enabled}
            label={`Bật bot ${bot.label}`}
            disabled={busy}
            onChange={(on) => void run("PUT", { id: bot.id, enabled: on }, `${on ? "Đã bật" : "Đã tắt"} ${bot.label}.`)}
          />
        </div>
      </div>

      <div className="space-y-6 p-6">
        {bot.error ? <p className="text-base font-bold text-rose-700">{bot.error}</p> : null}

        <NoticeTable
          columns={bot.id === "action" ? TELEGRAM_NOTICES : GROUP_NOTICES}
          rows={rows}
          busy={busy}
          empty={bot.id === "action" ? "Chưa có ai kết nối bot." : "Chưa có Chat ID."}
        />

        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="flex min-w-64 flex-1 items-end gap-2.5">
            <label className="min-w-0 flex-1 text-base font-bold text-slate-900">
              Token
              <input
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder={bot.tokenHint || "Dán token từ BotFather"}
                autoComplete="off"
                spellCheck={false}
                className={`${INPUT_CLASS} mt-2 w-full font-medium`}
              />
            </label>
            <button type="button" disabled={busy || !token.trim()} onClick={() => void saveToken()} className={BUTTON_CLASS}>Đổi</button>
          </div>
          {bot.id === "progress" ? (
            <div className="flex min-w-64 flex-1 items-end gap-2.5">
              <label className="min-w-0 flex-1 text-base font-bold text-slate-900">
                Chat ID
                <input value={chatId} onChange={(event) => setChatId(event.target.value)} className={`${INPUT_CLASS} mt-2 w-full font-medium`} />
              </label>
              <label className="w-28 text-base font-bold text-slate-900">
                Topic
                <input value={topicId} onChange={(event) => setTopicId(event.target.value)} className={`${INPUT_CLASS} mt-2 w-full font-medium`} />
              </label>
              <button
                type="button"
                disabled={busy || !placeChanged}
                onClick={() => void run("PUT", { id: bot.id, chatId: chatId.trim(), topicId: topicId.trim() }, "Đã lưu nơi nhận.")}
                className={BUTTON_CLASS}
              >
                Lưu
              </button>
            </div>
          ) : null}
          <button
            type="button"
            disabled={busy || !bot.enabled}
            onClick={() => void run("POST", { id: bot.id }, "Đã gửi tin thử.")}
            className={BUTTON_CLASS}
          >
            <PaperPlaneTiltIcon size={18} weight="bold" /> Gửi thử
          </button>
        </div>
      </div>
    </section>
  );
}

/** Cài đặt → Bot Telegram: từng bot một khối, chọn ai nhận tin nào. API chặn người không phải admin. */
export function TelegramBotsPanel() {
  const [bots, setBots] = useState<TelegramBotView[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const request = useCallback(async (init?: RequestInit) => {
    const response = await fetch("/api/settings/telegram", { cache: "no-store", ...init });
    const body = (await response.json().catch(() => ({}))) as { bots?: TelegramBotView[]; error?: string };
    if (!response.ok) throw new Error(body.error || "Có lỗi, thử lại.");
    if (body.bots) setBots(body.bots);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      request().catch((error: Error) => setNotice({ ok: false, text: error.message }));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [request]);

  const run: Run = async (method, body, done) => {
    setBusy(true);
    try {
      await request({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      setNotice({ ok: true, text: done });
      return true;
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : "Có lỗi, thử lại." });
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div role="status" className="min-h-7">
        {notice ? (
          <p className={`flex items-center gap-2 text-base font-bold ${notice.ok ? "text-emerald-800" : "text-rose-700"}`}>
            {notice.ok ? <CheckCircleIcon size={20} weight="fill" /> : <WarningCircleIcon size={20} weight="fill" />}
            {notice.text}
          </p>
        ) : null}
      </div>
      {bots
        ? bots.map((bot) => <BotSection key={`${bot.id}:${bot.chatId}:${bot.topicId}`} bot={bot} busy={busy} run={run} />)
        : notice ? null : <p className="py-16 text-center text-base font-medium text-slate-700">Đang tải...</p>}
    </div>
  );
}
