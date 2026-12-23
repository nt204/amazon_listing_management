/** Lỗi mới nhất của từng nguồn AI trong nhật ký một lượt quét, để nhật ký máy quét ghi đúng nguồn nào hỏng và vì sao. */
export function aiSourceErrors(log: string[] = []): string[] {
  const latest = new Map<string, string>();
  for (const line of log) {
    if (line.includes("API đã lỗi trước đó")) continue; // chỉ là câu nối từ API sang Codex, không phải lý do thật
    const match = /\b(API|Antigravity|Claude|Codex) (?:lỗi|hết hạn mức|đang tạm nghỉ).*/.exec(line);
    if (match) latest.set(match[1], match[0]);
  }
  return [...latest.values()];
}
