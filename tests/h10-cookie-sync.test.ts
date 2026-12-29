import assert from "node:assert/strict";
import test from "node:test";
import {
  canAutoTry,
  cookieFileName,
  countAutoTry,
  extractDriveFileId,
  findCookieLink,
  FRESH_COOKIE_MS,
  hasHelium10Cookies,
  markAlive,
  MAX_AUTO_ATTEMPTS,
  NEW_STATE,
  shouldAlert,
} from "../mac-crawler/h10_cookie_core";
import { buildH10RetryData, H10_RETRY_TTL_MS, parseH10RetryData } from "../lib/helium10-cookie-retry";

const NOW = Date.parse("2026-12-29T08:00:00Z");
const FILE_A = "FAKE_drive_file_id-AAAAAAAAAAAAAA";
const FILE_B = "FAKE_drive_file_id-BBBBBBBBBBBBBB";

const rels = (extra = "") => `<Relationships>
<Relationship Id="rId1" Type="x/hyperlink" Target="https://docs.google.com/document/d/FAKE_doc_id/edit" TargetMode="External"/>
<Relationship Id="rId2" Type="x/hyperlink" Target="https://drive.google.com/file/d/${FILE_A}/view?usp=sharing&amp;x=1" TargetMode="External"/>${extra}</Relationships>`;
const sheet = (links: string) =>
  `<worksheet><c r="D6" s="1" t="s"><v>0</v></c><c r="D7" s="2" t="s"><v>1</v></c><hyperlinks>${links}</hyperlinks></worksheet>`;
const sharedStrings = `<sst><si><t>Cookie tải ở đây</t></si><si><r><t>helium10 &amp; </t></r><r><t xml:space="preserve">29-12.json </t></r></si></sst>`;

test("nút Thử lại dùng được đúng 3 tiếng, dữ liệu lạ bị bỏ qua", () => {
  const data = buildH10RetryData("xray", NOW);
  assert.ok(data.length <= 64, "Telegram giới hạn callback_data 64 byte");
  assert.deepEqual(parseH10RetryData(data, NOW + H10_RETRY_TTL_MS), { account: "xray", expired: false });
  assert.deepEqual(parseH10RetryData(data, NOW + H10_RETRY_TTL_MS + 1000), { account: "xray", expired: true });
  assert.equal(parseH10RetryData("adc:1", NOW), null);
  assert.equal(parseH10RetryData("h10retry:single:1", NOW), null);
});

test("lấy link Drive và tên file ở ô D7", () => {
  const found = findCookieLink(
    { sheet: sheet('<hyperlink r:id="rId1" ref="C7"/><hyperlink r:id="rId2" ref="D7"/>'), rels: rels(), sharedStrings },
    "D7",
  );
  assert.deepEqual(found, { cell: "D7", fileId: FILE_A, label: "helium10 & 29-12.json" });
});

test("bên bán dời ô: chỉ nhận khi cả sheet có một file Drive", () => {
  const moved = '<hyperlink ref="E9" r:id="rId2"/>';
  assert.equal(findCookieLink({ sheet: sheet(moved), rels: rels() }, "D7")?.fileId, FILE_A);
  const two = rels(`<Relationship Id="rId3" Target="https://drive.google.com/open?id=${FILE_B}"/>`);
  assert.equal(findCookieLink({ sheet: sheet(`${moved}<hyperlink ref="E10" r:id="rId3"/>`), rels: two }, "D7"), null);
  assert.equal(findCookieLink({ sheet: "<worksheet/>", rels: "" }, "D7"), null);
});

test("chỉ nhận link thuộc drive.google.com", () => {
  assert.equal(extractDriveFileId(`https://drive.google.com/open?id=${FILE_B}`), FILE_B);
  assert.equal(extractDriveFileId(`https://evil.example/?u=https://drive.google.com/file/d/${FILE_A}/view`), null);
});

test("chỉ nhận file có cookie Helium 10", () => {
  const cookie = { name: "sid", value: "abc", domain: ".helium10.com" };
  assert.equal(hasHelium10Cookies(JSON.stringify({ url: "x", cookies: [cookie] })), true);
  assert.equal(hasHelium10Cookies(JSON.stringify([cookie, { ...cookie, name: "g", domain: ".google.com" }])), true);
  assert.equal(hasHelium10Cookies(JSON.stringify([{ ...cookie, domain: "nothelium10.com" }])), false);
  assert.equal(hasHelium10Cookies("<html>"), false);
  assert.equal(hasHelium10Cookies("null"), false);
});

test("cookie hỏng mãi: thử âm thầm, chỉ nhắn 1 tin khi hết lượt rồi dừng hẳn", () => {
  let state = NEW_STATE;
  let messages = 0;
  const tries: number[] = [];
  for (let now = NOW; now < NOW + 60 * 24 * 3600_000; now += 15 * 60_000) {
    if (!canAutoTry(state, now)) continue;
    state = countAutoTry(state, now);
    tries.push(now);
    if (shouldAlert(state, false)) {
      messages += 1;
      state = { ...state, alerted: true };
    }
  }
  assert.equal(tries.length, MAX_AUTO_ATTEMPTS);
  assert.equal(messages, 1);
  assert.equal(state.nextAutoAt, null);
  assert.ok(tries.at(-1)! - tries[0] < 4 * 24 * 3600_000);
});

test("cookie sống lại ổn định thì mở đợt mới; vừa nạp thì giữ bộ đếm", () => {
  const stopped = { attempts: MAX_AUTO_ATTEMPTS, nextAutoAt: null, alerted: true, lastSyncAt: NOW };
  assert.equal(canAutoTry(markAlive(stopped, NOW + FRESH_COOKIE_MS / 2), NOW + FRESH_COOKIE_MS / 2), false);
  const later = NOW + FRESH_COOKIE_MS + 1;
  assert.deepEqual(markAlive(stopped, later), { ...NEW_STATE, lastSyncAt: NOW });
  assert.equal(canAutoTry(markAlive(stopped, later), later), true);
});

test("bấm nút mà vẫn lỗi thì luôn có tin trả lời", () => {
  assert.equal(shouldAlert({ attempts: 2, nextAutoAt: NOW, alerted: true }, false), false);
  assert.equal(shouldAlert({ attempts: 2, nextAutoAt: NOW, alerted: true }, true), true);
});

test("tên file cất trong Downloads gọn và không thoát ra thư mục khác", () => {
  assert.equal(cookieFileName("H10 crawl chính", "helium10diamon   _29-12-2026.json"), "H10 crawl chính - helium10diamon _29-12-2026.json");
  assert.equal(cookieFileName("H10", "../../a:b.json").includes("/"), false);
  assert.equal(cookieFileName("H10", ""), "H10 - cookie.json");
});
