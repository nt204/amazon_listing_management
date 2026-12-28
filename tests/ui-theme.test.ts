import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { parseUiTheme, uiDayNumber, uiSceneFor, uiSceneSrc, UI_THEME_ASSETS, UI_THEME_SCENES, UI_THEME_SCHEDULE, uiThemeForDate, type UiTheme } from "../lib/ui-theme";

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
      for (const src of [asset.src, ...(asset.byDay ?? [])]) {
        assert.ok(existsSync(`public${src.split("?")[0]}`), `${theme}.${slot}: thiếu ${src}`);
      }
    }
  }
  assert.deepEqual(Object.keys(UI_THEME_ASSETS.tet).sort(), Object.keys(UI_THEME_ASSETS.christmas).sort());
});

test("cảnh theo tab: đủ file, tab cạnh nhau khác cảnh, sang ngày đổi cảnh, banner không trùng thanh trên", () => {
  for (const [theme, scenes] of Object.entries(UI_THEME_SCENES)) {
    for (const scene of scenes) {
      for (const file of [scene, `${scene}-wide`, `strip-${scene}`]) {
        const src = uiSceneSrc(theme as UiTheme, file);
        assert.ok(existsSync(`public${src}`), `thiếu ${src}`);
      }
    }
  }
  const day = uiDayNumber(new Date("2027-01-20T09:00:00+07:00"));
  const niche = ["explore", "newreleases", "requests", "stores", "favorites", "rnd", "scanner"].map((k) => uiSceneFor("tet", `niche/${k}`, day));
  assert.equal(new Set(niche).size, niche.length);
  assert.notEqual(uiSceneFor("tet", "ppc/targets", day), uiSceneFor("tet", "ppc/campaigns", day));
  assert.notEqual(uiSceneFor("tet", "ppc/targets", day), uiSceneFor("tet", "ppc/targets", day + 1));
  assert.notEqual(uiSceneFor("tet", "niche/rnd", day), uiSceneFor("tet", "niche/rnd", day, 4));
  assert.equal(uiSceneFor("christmas", "niche/rnd", day), null);
});

test("số ngày đổi lúc nửa đêm giờ Việt Nam", () => {
  const at = (vn: string) => uiDayNumber(new Date(`${vn}+07:00`));
  assert.equal(at("2027-01-20T00:00:00"), at("2027-01-20T23:59:59"));
  assert.equal(at("2027-01-21T00:00:00"), at("2027-01-20T23:59:59") + 1);
});

test("chỉ nhận tên theme có thật", () => {
  assert.equal(parseUiTheme("tet"), "tet");
  assert.equal(parseUiTheme("<script>"), null);
  assert.equal(parseUiTheme(null), null);
});
