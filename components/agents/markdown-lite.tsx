import type { ReactNode } from "react";

function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  return trimmed.startsWith("/") || trimmed.startsWith("https://") || trimmed.startsWith("http://");
}

function isDownloadUrl(url: string): boolean {
  return (
    url.includes("/api/accounting/reconciliation-export") ||
    url.includes("download=1") ||
    /\.(csv|xlsx|png)(\?|$)/i.test(url)
  );
}

function renderInline(text: string): ReactNode[] {
  const pattern = /(!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*)/g;
  return text.split(pattern).map((part, idx) => {
    const imgMatch = part.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch && isSafeUrl(imgMatch[2])) {
      return (
        <a
          key={idx}
          href={imgMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="my-1.5 block overflow-hidden rounded-xl border border-slate-200 bg-slate-50"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imgMatch[2]} alt={imgMatch[1] || "Ảnh đối soát"} className="max-h-80 w-full object-contain" />
        </a>
      );
    }

    const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch && isSafeUrl(linkMatch[2])) {
      const href = linkMatch[2].trim();
      const download = isDownloadUrl(href);
      return (
        <a
          key={idx}
          href={href}
          {...(download ? { download: "" } : { target: "_blank", rel: "noopener noreferrer" })}
          className="font-semibold text-indigo-600 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-800"
        >
          {linkMatch[1]}
        </a>
      );
    }

    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-bold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }

    return <span key={idx}>{part}</span>;
  });
}

/** Markdown tối giản (tiêu đề, danh sách, in đậm, link, ảnh) đủ cho câu trả lời của AI — dùng chung cho các khung chat agent. */
export function MarkdownLite({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((item, idx) => <li key={idx}>{renderInline(item)}</li>);
    blocks.push(
      list.ordered ? (
        <ol key={blocks.length} start={list.start} className="list-decimal space-y-1 pl-5">
          {items}
        </ol>
      ) : (
        <ul key={blocks.length} className="list-disc space-y-1 pl-5">
          {items}
        </ul>
      ),
    );
    list = null;
  };

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trimEnd();
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      flush();
    } else if (heading) {
      flush();
      blocks.push(
        <h4 key={blocks.length} className="pt-1 text-[11px] font-black uppercase tracking-wider text-indigo-700">
          {renderInline(heading[1])}
        </h4>,
      );
    } else if (bullet || numbered) {
      const ordered = Boolean(numbered);
      if (list && list.ordered !== ordered) flush();
      // Danh sách có gạch đầu dòng xen giữa bị tách thành nhiều <ol>: giữ đúng số gốc.
      list ||= { ordered, start: Number(numbered?.[1] ?? 1), items: [] };
      list.items.push(bullet ? bullet[1] : numbered![2]);
    } else if (!line.trim()) {
      flush();
    } else {
      flush();
      blocks.push(<p key={blocks.length}>{renderInline(line)}</p>);
    }
  }
  flush();
  return <div className="space-y-2">{blocks}</div>;
}
