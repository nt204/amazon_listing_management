import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { parseUiTheme, UI_THEME_ASSETS, UI_THEME_SCHEDULE, uiThemeForDate } from "../lib/ui-theme";

const at = (vn: string) => uiThemeForDate(new Date(`${vn}+07:00`));

test("đổi theme đúng ngày theo giờ Việt Nam", () => {
  assert.equal(at("2026-12-26T10:00:00"), "christmas");
  assert.equal(at("2027-01-01T23:59:59"), "christmas");
  assert.equal(at("2027-01-02T00:00:00"), "default");
  assert.equal(at("2027-01-15T23:59:59"), "default");
  assert.equal(at("2027-01-16T00:00:00"), "tet");
  assert.equal(at("2027-02-06T08:00:00"), "tet");
  assert.equal(at("2027-02-21T23:59:59"), "tet");
  assert.equal(at("2027-02-22T00:00:00"), "default");
});

test("lịch theme: ngày hợp lệ, không chồng nhau", () => {
  const sorted = [...UI_THEME_SCHEDULE].sort((a, b) => a.from.localeCompare(b.from));
  sorted.forEach((s, i) => {
    assert.ok(s.from <= s.to, `${s.theme}: từ ${s.from} tới ${s.to}`);
    if (i) assert.ok(sorted[i - 1].to < s.from, `${s.theme} chồng lên ${sorted[i - 1].theme}`);
  });
});

test("mọi ảnh theme đều có file, Tết đủ ảnh như Noel", () => {
  for (const [theme, assets] of Object.entries(UI_THEME_ASSETS)) {
    for (const [slot, asset] of Object.entries(assets)) {
      assert.ok(existsSync(`public${asset.src.split("?")[0]}`), `${theme}.${slot}: thiếu ${asset.src}`);
    }
  }
  assert.deepEqual(Object.keys(UI_THEME_ASSETS.tet).sort(), Object.keys(UI_THEME_ASSETS.christmas).sort());
});

test("ảnh nền theme gọi từ globals.css đều có file", () => {
  const urls = [...readFileSync("app/globals.css", "utf8").matchAll(/url\("(\/themes\/[^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(urls.length > 0);
  for (const url of urls) assert.ok(existsSync(`public${url}`), `thiếu ${url}`);
});

test("chỉ nhận tên theme có thật", () => {
  assert.equal(parseUiTheme("tet"), "tet");
  assert.equal(parseUiTheme("<script>"), null);
  assert.equal(parseUiTheme(null), null);
});
