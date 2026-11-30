export interface AsyncTtlCacheState<T> {
  value?: T;
  expiresAt?: number;
  pending?: Promise<T>;
}

export async function cachedSingleFlight<T>(
  state: AsyncTtlCacheState<T>,
  ttlMs: number,
  loader: () => Promise<T>,
  now: () => number = Date.now,
): Promise<T> {
  if (state.value !== undefined && (state.expiresAt || 0) > now()) {
    return state.value;
  }
  if (state.pending) return state.pending;

  const pending = loader()
    .then((value) => {
      state.value = value;
      state.expiresAt = now() + Math.max(0, ttlMs);
      return value;
    })
    .finally(() => {
      if (state.pending === pending) state.pending = undefined;
    });
  state.pending = pending;
  return pending;
}

export class SingleFlightTimeoutError extends Error {
  constructor(key: string, timeoutMs: number) {
    super(`Quá ${Math.round(timeoutMs / 1000)} giây chưa tính xong (${key}) — thử lại.`);
    this.name = "SingleFlightTimeoutError";
  }
}

/**
 * Gộp các lượt gọi cùng key vào 1 lần chạy. timeoutMs: quá hạn thì mọi lượt đang chờ nhận lỗi và key được nhả ra để
 * lượt sau chạy lại từ đầu — 1 lần chạy bị kẹt (vd kết nối DB treo) không kéo theo mọi lượt sau chờ mãi.
 * Lần chạy cũ không bị huỷ (không huỷ được Promise), chỉ không ai chờ nó nữa.
 */
export async function keyedSingleFlight<T>(
  pendingByKey: Map<string, Promise<unknown>>,
  key: string,
  loader: () => Promise<T>,
  options: { timeoutMs?: number; onTimeout?: (key: string) => void } = {},
): Promise<T> {
  const existing = pendingByKey.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = () => {
    if (timer) clearTimeout(timer);
    if (pendingByKey.get(key) === pending) pendingByKey.delete(key);
  };
  const run = loader();
  const pending: Promise<T> = options.timeoutMs
    ? Promise.race([
        run,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            options.onTimeout?.(key);
            reject(new SingleFlightTimeoutError(key, options.timeoutMs!));
          }, options.timeoutMs);
          timer.unref?.();
        }),
      ]).finally(release)
    : run.finally(release);
  // Lần chạy cũ lỗi sau khi đã quá hạn: không ai chờ nữa, tránh unhandled rejection
  if (options.timeoutMs) run.catch(() => {});
  pendingByKey.set(key, pending);
  return pending;
}
