"use client";

// Ô nhập "Phôi" có gợi ý từ danh sách phôi của Accounting (Bảng Mã SKU + bảng giá vốn), phôi nhiều SKU trước.
// Vẫn gõ được phôi khác ngoài danh sách.
import { useEffect, useId, useState } from "react";

let cache: Promise<Array<{ name: string; skuCount: number; createdBy?: string }>> | null = null;

/** Gọi sau khi thêm / xoá phôi ở trang Từ điển để lần sau tải lại danh sách. */
export function resetProductTypesCache() {
  cache = null;
}

export function loadProductTypes() {
  cache ??= fetch("/api/niche-research/watch?productTypes=1", { cache: "no-store" })
    .then((res) => (res.ok ? res.json() : { productTypes: [] }))
    .then((body: { productTypes?: Array<{ name: string; skuCount: number; createdBy?: string }> }) => body.productTypes ?? [])
    .catch(() => {
      cache = null; // lỗi mạng → lần sau thử lại
      return [];
    });
  return cache;
}

export function ProductTypeInput({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const listId = useId();
  const [options, setOptions] = useState<Array<{ name: string; skuCount: number; createdBy?: string }>>([]);

  useEffect(() => {
    let cancelled = false;
    void loadProductTypes().then((list) => !cancelled && setOptions(list));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <input
        list={listId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="chọn hoặc gõ phôi"
        title="Gợi ý lấy từ danh sách phôi của Accounting"
        className={className}
      />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o.name} value={o.name}>
            {o.skuCount ? `${o.skuCount} SKU` : o.createdBy ? "tự thêm" : "bảng giá vốn"}
          </option>
        ))}
      </datalist>
    </>
  );
}
