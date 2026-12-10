import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Khoá theo từng profile AdsPower (mỗi store một trình duyệt), dùng chung cho mọi crawler trên máy.
 *
 * Vì sao cần: startAdsPowerProfile thấy profile đang mở sẵn thì bám vào luôn; crawler kia xong việc đóng profile
 * → crawler này mất trình duyệt giữa chừng ("Target page, context or browser has been closed"), hoặc AdsPower từ chối
 * mở. 04/12/2026: crawler tồn FBA và AWD cùng chạy 4h00 mùng 4, đá nhau → mất file tồn ngày 30/11 của 5 store.
 *
 * Cách dùng: gọi acquireProfileLock trước khi mở profile, releaseProfileLock sau khi đóng. Crawler đến sau chờ tới
 * khi profile rảnh; store khác vẫn chạy song song được. Khoá của tiến trình đã chết tự gỡ.
 */
const LOCK_DIR = path.join(os.homedir(), "Library", "Application Support", "AmazonAccounting", "adspower-profile-locks");
const POLL_MS = 5000;

function lockPath(profileId: string): string {
  return path.join(LOCK_DIR, `${profileId.replace(/[^A-Za-z0-9_-]/g, "_")}.lock`);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err?.code === "EPERM";
  }
}

function readHolder(file: string): { pid: number; who: string; ageMs: number } | null {
  try {
    const [pidRaw, who] = fs.readFileSync(file, "utf8").split("\n");
    return { pid: Number(pidRaw), who: who || "?", ageMs: Date.now() - fs.statSync(file).mtimeMs };
  } catch {
    return null; // file vừa bị gỡ
  }
}

/** Chờ tới khi profile rảnh rồi giữ khoá. Gọi lại trong cùng tiến trình thì coi như đã giữ. */
export async function acquireProfileLock(profileId: string, who: string, maxWaitMs = 3 * 60 * 60 * 1000): Promise<void> {
  fs.mkdirSync(LOCK_DIR, { recursive: true });
  const file = lockPath(profileId);
  const started = Date.now();
  let lastLog = 0;
  for (;;) {
    try {
      const fd = fs.openSync(file, "wx", 0o600);
      fs.writeFileSync(fd, `${process.pid}\n${who}\n${new Date().toISOString()}\n`);
      fs.closeSync(fd);
      return;
    } catch (err: any) {
      if (err?.code !== "EEXIST") throw err;
    }
    const holder = readHolder(file);
    if (!holder) continue;
    if (holder.pid === process.pid) return;
    // pid trống: bên kia vừa tạo file nhưng chưa kịp ghi → đợi chút; để lâu (>30s) mới coi là rác
    const stale = holder.pid > 0 ? !isAlive(holder.pid) : holder.ageMs > 30_000;
    if (stale) {
      try { fs.unlinkSync(file); } catch {}
      continue;
    }
    if (Date.now() - started > maxWaitMs) {
      throw new Error(
        `Trình duyệt AdsPower ${profileId} đang bị ${holder.who} (PID ${holder.pid}) giữ quá ${Math.round(maxWaitMs / 60000)} phút`
      );
    }
    if (Date.now() - lastLog > 60_000) {
      console.log(`[AdsPower lock] Profile ${profileId} đang được ${holder.who} (PID ${holder.pid}) dùng → chờ tới lượt...`);
      lastLog = Date.now();
    }
    await new Promise((r) => setTimeout(r, holder.pid > 0 ? POLL_MS : 1000));
  }
}

/** Nhả khoá (chỉ khi tiến trình này đang giữ). */
export function releaseProfileLock(profileId: string): void {
  const file = lockPath(profileId);
  const holder = readHolder(file);
  if (holder && holder.pid === process.pid) {
    try { fs.unlinkSync(file); } catch {}
  }
}

/** Nhả mọi khoá profile tiến trình này còn giữ — lưới an toàn cho worker chạy lâu dài sau mỗi job. */
export function releaseAllProfileLocksOfThisProcess(): void {
  let files: string[] = [];
  try { files = fs.readdirSync(LOCK_DIR).filter((f) => f.endsWith(".lock")); } catch { return; }
  for (const f of files) {
    const file = path.join(LOCK_DIR, f);
    const holder = readHolder(file);
    if (holder && holder.pid === process.pid) {
      console.warn(`[AdsPower lock] Nhả khoá sót ${f} sau job`);
      try { fs.unlinkSync(file); } catch {}
    }
  }
}
