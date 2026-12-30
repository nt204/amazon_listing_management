// Phôi của một ý dễ hay khó có: store đã làm, store khác trong công ty đã làm, hay chưa ai làm. Tính thuần: không DB, không AI.
import type { PhoiSource } from "./app-report";
import { tokens } from "./core";
import { phoiMarket } from "./scan";

export interface PhoiOwner { store: string; phoi: string }

/** "ceramic mug" và "11oz ceramic mug" là một phôi; "ceramic ornament" và "glass ornament" thì không, dù Amazon xếp chung một loại hàng. */
export function samePhoi(a: string, b: string): boolean {
  const [x, y] = [new Set(tokens(a)), new Set(tokens(b))];
  if (!x.size || !y.size) return false;
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  if (!Array.from(small).every((w) => big.has(w))) return false;
  // "candle" nằm trong "candle holder" nhưng là hai món
  return x.size === y.size || (phoiMarket(a) != null && phoiMarket(a) === phoiMarket(b));
}

export function phoiSource(phoi: string, store: string, owners: PhoiOwner[]): PhoiSource {
  const made = Array.from(new Set(owners.filter((o) => samePhoi(o.phoi, phoi)).map((o) => o.store)));
  if (made.includes(store)) return { level: 1 };
  return made.length ? { level: 2, stores: made.sort() } : { level: 3 };
}
