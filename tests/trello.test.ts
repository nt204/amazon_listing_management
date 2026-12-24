import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanGeneratedTitle } from "../lib/listing-sanitizer";
import {
  buildTrelloAiProductInformation,
  extractTrelloBoardId,
  filterPublicTrelloImageAttachments,
  formatRawTrelloKeywords,
  listingMockupIndexFromAttachmentName,
  parseTrelloCardTitle,
  fitKeywordPhrases,
  impliedPersonalization,
  mainKeywordFromPhrases,
  parseTrelloListingDescription,
  prioritizeTrelloCoverAttachment,
  selectMissingTrelloImageDerivatives,
  selectTrelloImageAttachments,
  selectTrelloAiImageAttachments,
  selectTrelloListingImageAttachments,
  trelloOperatorDescription,
  trelloProductLabels,
  selectLatestTrelloWorkbookAttachment,
  withStoredTrelloImagePreviews,
  type TrelloAttachment,
} from "../lib/trello";

test("parseTrelloCardTitle parses card title with underscore", () => {
  const result = parseTrelloCardTitle("3CVT0708COW01_Cowgirl 3D Card");
  assert.equal(result.sku, "3CVT0708COW01");
  assert.equal(result.itemName, "Cowgirl 3D Card");
});

test("parseTrelloCardTitle parses card title with dash", () => {
  const result = parseTrelloCardTitle("SKU12345 - Awesome Birthday Mug");
  assert.equal(result.sku, "SKU12345");
  assert.equal(result.itemName, "Awesome Birthday Mug");
});

test("parseTrelloCardTitle fallback when no delimiter", () => {
  const result = parseTrelloCardTitle("Cowgirl 3D Card Only");
  assert.equal(result.itemName, "Cowgirl 3D Card Only");
  assert.ok(result.sku.length > 0);
});

test("parseTrelloCardTitle splits SKU/Name and keeps a bare SKU out of the item name", () => {
  assert.deepEqual(parseTrelloCardTitle("SKU1/Bowling Tumbler"), { sku: "SKU1", itemName: "Bowling Tumbler" });
  assert.deepEqual(parseTrelloCardTitle("AOTT07284J02C/ Alabama - state"), { sku: "AOTT07284J02C", itemName: "Alabama - state" });
  for (const name of ["DCTT1222VT05C/", "DCTT1222VT05C", "DCTT1222VT05C/DCTT0509FD03C/", "DCTT1222VT05C/HFTQ03044J02C/HFTQ02274J01C/"]) {
    assert.deepEqual(parseTrelloCardTitle(name), { sku: "DCTT1222VT05C", itemName: "DCTT1222VT05C" });
  }
  assert.equal(parseTrelloCardTitle("Mug/Cup Set").itemName, "Mug/Cup Set");
  assert.equal(parseTrelloCardTitle("ABC123_Mug/Cup").sku, "ABC123");
});

test("keywords are read without a KW label only when the first line is clearly a keyword list", () => {
  assert.equal(formatRawTrelloKeywords("horse ornament; horse gifts; **barn decor**\nLưu ý: acrylic"), "horse ornament; horse gifts; barn decor;");
  assert.equal(formatRawTrelloKeywords("Material: wood; Size: 10 in; Color: red"), "");
  assert.equal(formatRawTrelloKeywords("Heart shaped, made of wood, for mom"), "");
});

test("the main keyword is the first phrase that names the product", () => {
  assert.equal(mainKeywordFromPhrases(["valentines day custom gifts", "personalized mug"]), "personalized mug");
  assert.equal(mainKeywordFromPhrases(["dog memorial gifts"]), "dog memorial gifts");
  assert.equal(mainKeywordFromPhrases([]), "");
});

test("a repeated KW label is not read as a keyword", () => {
  assert.equal(formatRawTrelloKeywords("kw: KW: book mug; photo mug"), "book mug; photo mug;");
  assert.equal(formatRawTrelloKeywords("KW: keychain; kw mug"), "keychain; kw mug;");
});

test("extractTrelloBoardId extracts shortLink from full Trello board URL", () => {
  assert.equal(extractTrelloBoardId("https://trello.com/b/UaCRcUxZ/test-project"), "UaCRcUxZ");
  assert.equal(extractTrelloBoardId("https://trello.com/b/UaCRcUxZ"), "UaCRcUxZ");
  assert.equal(extractTrelloBoardId("https://trello.com/b/UaCRcUxZ/"), "UaCRcUxZ");
  assert.equal(extractTrelloBoardId("UaCRcUxZ"), "UaCRcUxZ");
  assert.equal(extractTrelloBoardId("hcmdsBOh"), "hcmdsBOh");
});

test("cleanGeneratedTitle removes generic for Gift Buyers filler", () => {
  const dirty = "Limima Hanging Ornament, Glass Ornament Cowgirl 3D for Gift Buyers, Detailed 3D Pop-Up Design Craftsmanship, Standard 1 Card";
  const cleaned = cleanGeneratedTitle(dirty);
  assert.equal(cleaned, "Limima Hanging Ornament, Glass Ornament Cowgirl 3D, Detailed 3D Pop-Up Design Craftsmanship, Standard 1 Card");
});

test("formatRawTrelloKeywords only lowercases phrases and uses semicolon separators", () => {
  const rawDesc = "Generic keywords: Cowgirl Pop Up Card, Father's Day Gift, Cowgirl Pop Up Card";
  const formatted = formatRawTrelloKeywords(rawDesc);
  assert.equal(formatted, "cowgirl pop up card; father's day gift; cowgirl pop up card;");
});

test("listing description supplies English material, dimensions, and generic keyword phrases", () => {
  const parsed = parseTrelloListingDescription([
    "Material: Natural birch wood; Finish: matte",
    'Dimensions: 3.5" x 3.2" x 0.15"',
    "Generic Keywords: monster truck ornament, personalized truck gift",
    "boys holiday decor",
    "Color: Orange",
  ].join("\n"));

  assert.equal(parsed.material, "Natural birch wood");
  assert.equal(parsed.sizeCapacity, '3.5" x 3.2" x 0.15"');
  assert.deepEqual(parsed.genericKeywords, [
    "monster truck ornament",
    "personalized truck gift",
    "boys holiday decor",
  ]);
  assert.equal(
    parsed.formattedGenericKeywords,
    "monster truck ornament; personalized truck gift; boys holiday decor;",
  );
});

test("listing description supports Vietnamese material and size labels without template defaults", () => {
  const parsed = parseTrelloListingDescription([
    "Chất liệu: Kính",
    "Kích thước: 24cm x 20cm",
    "Generic keywords: cat mouse pad; funny orange cat gift",
  ].join("\n"));

  assert.equal(parsed.material, "Kính");
  assert.equal(parsed.sizeCapacity, "24cm x 20cm");
  assert.deepEqual(parsed.genericKeywords, [
    "cat mouse pad",
    "funny orange cat gift",
  ]);

  const missing = parseTrelloListingDescription("Kích thước: 4 x 4 inches");
  assert.equal(missing.material, "");
});

test("generic keywords stop before bullet-prefixed Trello description labels", () => {
  const parsed = parseTrelloListingDescription([
    "• Generic keywords: Paris Glass Ornament, Paris souvenir gift",
    "• Tên chiến dịch / sản phẩm: Glass Ornament Paris France",
    "• Niche (thị trường ngách): Paris France",
    "• Đối tượng khách hàng: Paris France",
    "• Top KW ranking:",
  ].join("\n"));

  assert.deepEqual(parsed.genericKeywords, [
    "Paris Glass Ornament",
    "Paris souvenir gift",
  ]);
  assert.equal(
    parsed.formattedGenericKeywords,
    "paris glass ornament; paris souvenir gift;",
  );
});

test("generic keyword phrases from a Trello description keep duplicate phrases", () => {
  const parsed = parseTrelloListingDescription(
    "Generic keywords: Cat Lover Gift, CAT LOVER GIFT; Cat Decor",
  );

  assert.deepEqual(parsed.genericKeywords, [
    "Cat Lover Gift",
    "CAT LOVER GIFT",
    "Cat Decor",
  ]);
  assert.equal(
    parsed.formattedGenericKeywords,
    "cat lover gift; cat lover gift; cat decor;",
  );
});

test("generic keywords support alternate English and Vietnamese labels", () => {
  const cases = [
    ["Generic Keywords = Cat Gift, CAT GIFT", "cat gift; cat gift;"],
    ["Search terms - Cat Lover Gift | Pet Decor", "cat lover gift; pet decor;"],
    ["Từ khóa: Quà Tặng Mèo; Trang Trí Thú Cưng", "quà tặng mèo; trang trí thú cưng;"],
    ["Từ khoá = Quà Tặng Chó", "quà tặng chó;"],
    ["Tu khoa tim kiem: Cat Dad Mug", "cat dad mug;"],
  ] as const;

  for (const [description, expected] of cases) {
    assert.equal(
      parseTrelloListingDescription(description).formattedGenericKeywords,
      expected,
    );
  }
});

test("generic keywords stop before prose that is not keyword-like", () => {
  const parsed = parseTrelloListingDescription([
    "Generic keywords: cat gift, pet decor",
    "This product description continues on the next line.",
  ].join("\n"));

  assert.equal(parsed.formattedGenericKeywords, "cat gift; pet decor;");
});

test("generic keywords preserve phrase text and punctuation while lowercasing", () => {
  const parsed = parseTrelloListingDescription(
    "Generic keywords: Pizza for You, Love Pizza; With Cheese! TRI, 3x12",
  );

  assert.equal(
    parsed.formattedGenericKeywords,
    "pizza for you; love pizza; with cheese! tri; 3x12;",
  );
});

test("material supports Trello bullets and common material labels", () => {
  const cases = [
    ["• Chất liệu: Kính", "Kính"],
    ["- Vật liệu = Acrylic", "Acrylic"],
    ["Material Type - Ceramic", "Ceramic"],
    ["Made of natural birch wood", "natural birch wood"],
    ["Made from: stainless steel", "stainless steel"],
    ["Thành phần chất liệu: 100% cotton", "100% cotton"],
  ] as const;

  for (const [description, expected] of cases) {
    assert.equal(parseTrelloListingDescription(description).material, expected);
  }
});

test("Trello AI product facts never inherit Amazon template metadata", () => {
  const description = parseTrelloListingDescription([
    "Chất liệu: Kính",
    'Kích thước: 3.1" x 3.1" x 0.15"',
    "Color: Blue",
    "Package contents: Ribbon",
  ].join("\n"));

  assert.deepEqual(buildTrelloAiProductInformation(description), {
    material: "Kính",
    size_capacity: '3.1" x 3.1" x 0.15"',
    color: "",
    package_contents: "",
    features: [],
    personalization: "",
    care_instructions: "",
    country_of_origin: "",
  });
});

const attachment = (overrides: Partial<TrelloAttachment>): TrelloAttachment => ({
  id: "attachment-1",
  name: "mockup.jpg",
  url: "https://trello.com/1/cards/card-current/attachments/attachment-1/download/mockup.jpg",
  mimeType: "image/jpeg",
  bytes: 100,
  isUpload: true,
  ...overrides,
});

test("selectTrelloImageAttachments keeps only uploaded images from the current card", () => {
  const current = attachment({});
  const linkedOldProduct = attachment({
    id: "attachment-old",
    url: "https://trello.com/1/cards/card-old/attachments/attachment-old/download/old.png",
    isUpload: false,
  });
  const spreadsheet = attachment({
    name: "listing.xlsx",
    mimeType: "application/vnd.ms-excel",
    url: "https://trello.com/listing.xlsx",
  });

  assert.deepEqual(
    selectTrelloImageAttachments({ id: "card-current", attachments: [linkedOldProduct, spreadsheet, current] }),
    [current],
  );
});

test("listing images contain one main image and at most six numbered mockups", () => {
  const main = attachment({ id: "main", name: "Full Design.png" });
  const unrelated = attachment({ id: "reference", name: "Reference photo.jpg" });
  const mockups = Array.from({ length: 8 }, (_, offset) => {
    const index = offset + 2;
    return attachment({
      id: `mockup-${index}`,
      name: `Mockup${index}_Scene.jpg`,
      date: `2026-08-${String(index).padStart(2, "0")}T12:00:00.000Z`,
    });
  });
  const oldMockup2 = attachment({
    id: "old-mockup-2",
    name: "Mockup2_Old.jpg",
    date: "2026-07-02T12:00:00.000Z",
  });

  assert.deepEqual(
    selectTrelloListingImageAttachments({
      id: "card-current",
      attachments: [mockups[5], unrelated, oldMockup2, mockups[0], main, ...mockups.slice(1, 5), ...mockups.slice(6)],
    }).map((item) => item.id),
    ["main", "mockup-2", "mockup-3", "mockup-4", "mockup-5", "mockup-6", "mockup-7"],
  );
});

test("listing workbook mockups accept only MK or Mockup filename prefixes", () => {
  const cover = attachment({ id: "cover", name: "Product Hero.png" });
  const mk1 = attachment({ id: "mk-1", name: "MK1_Lifestyle.png" });
  const mockup2 = attachment({ id: "mockup-2", name: "Mockup2_Dimensions.png" });
  const unrelated = attachment({ id: "unrelated", name: "Reference 3.png" });
  const embeddedMk = attachment({ id: "embedded-mk", name: "SKU_MK3.png" });

  assert.equal(listingMockupIndexFromAttachmentName(mk1.name), 1);
  assert.equal(listingMockupIndexFromAttachmentName(mockup2.name), 2);
  assert.equal(listingMockupIndexFromAttachmentName("mk6.jpg"), 6);
  assert.equal(listingMockupIndexFromAttachmentName(embeddedMk.name), null);
  assert.deepEqual(
    selectTrelloListingImageAttachments({
      id: "card-current",
      idAttachmentCover: cover.id,
      attachments: [unrelated, mockup2, cover, embeddedMk, mk1],
    }).map((item) => item.id),
    ["cover", "mk-1", "mockup-2"],
  );
});

test("Mockup1 becomes the main image when the source artwork is unavailable", () => {
  const mockup1 = attachment({ id: "mockup-1", name: "Mockup1_Main.jpg" });
  const mockup2 = attachment({ id: "mockup-2", name: "Mockup2_Dimensions.jpg" });

  assert.deepEqual(
    selectTrelloListingImageAttachments({
      id: "card-current",
      attachments: [mockup2, mockup1],
    }).map((item) => item.id),
    ["mockup-1", "mockup-2"],
  );
});

test("the Trello Make cover attachment takes priority over filename conventions", () => {
  const fullDesign = attachment({ id: "full-design", name: "Full Design.png" });
  const cover = attachment({ id: "chosen-cover", name: "Mockup3_Lifestyle.jpg" });
  const mockup1 = attachment({ id: "mockup-1", name: "Mockup1_Main.jpg" });
  const mockup2 = attachment({ id: "mockup-2", name: "Mockup2_Dimensions.jpg" });

  assert.deepEqual(
    selectTrelloListingImageAttachments({
      id: "card-current",
      idAttachmentCover: cover.id,
      attachments: [fullDesign, mockup1, mockup2, cover],
    }).map((item) => item.id),
    ["chosen-cover", "mockup-1", "mockup-2"],
  );
});

test("the Trello Make cover attachment is displayed first without mutating API order", () => {
  const first = attachment({ id: "first", name: "First upload.png" });
  const cover = attachment({ id: "cover", name: "Chosen cover.png" });
  const last = attachment({ id: "last", name: "Last upload.png" });
  const apiOrder = [first, cover, last];

  assert.deepEqual(
    prioritizeTrelloCoverAttachment(apiOrder, cover.id).map((item) => item.id),
    ["cover", "first", "last"],
  );
  assert.deepEqual(apiOrder.map((item) => item.id), ["first", "cover", "last"]);
});

test("an unavailable or non-image Trello cover falls back to the source artwork", () => {
  const fullDesign = attachment({ id: "full-design", name: "Full Design.png" });
  const spreadsheet = attachment({
    id: "spreadsheet-cover",
    name: "listing.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    url: "https://trello.com/listing.xlsx",
  });

  assert.deepEqual(
    selectTrelloListingImageAttachments({
      id: "card-current",
      idAttachmentCover: spreadsheet.id,
      attachments: [spreadsheet, fullDesign],
    }).map((item) => item.id),
    ["full-design"],
  );
});

test("AI sees MK0 and MK1 instead of the mockup whose personalization was erased", () => {
  const blanked = attachment({ id: "blanked", name: "mockup custom.png " });
  const mk0 = attachment({ id: "mk0", name: "mk0.png" });
  const mk1 = attachment({ id: "mk1", name: "mk1.png" });
  const select = (attachments: TrelloAttachment[], idAttachmentCover?: string) =>
    selectTrelloAiImageAttachments({ id: "card-current", idAttachmentCover, attachments }).map((item) => item.id);

  assert.deepEqual(select([blanked, mk1, mk0], "blanked"), ["mk0", "mk1"]);
  assert.deepEqual(select([mk0, blanked], "blanked"), ["mk0"]);
  assert.deepEqual(select([blanked], "blanked"), ["blanked"]);
  assert.deepEqual(select([]), []);
  // Thẻ không theo kiểu MK0: vẫn một ảnh chính như trước.
  const cover = attachment({ id: "cover", name: "Hero.png" });
  assert.deepEqual(select([mk1, cover], "cover"), ["cover"]);
});

test("product labels keep product, occasion and theme but drop workflow labels", () => {
  const labels = ["1 điểm", "Acrylic Ornament", "Christmas", "Hobbies Test", "Đã Listing", "FBM", "Kwanzaa ", "", "Christmas"];
  assert.deepEqual(trelloProductLabels({ labels: labels.map((name) => ({ name })) }), ["Acrylic Ornament", "Christmas", "Kwanzaa"]);
  assert.deepEqual(trelloProductLabels({}), []);
});

test("text filled in by bots is not sent back to the AI as product notes", () => {
  const notes = "KW: book mug\nLưu ý: đây là book mug\ncustom: tên, năm";
  const log = "### Mockup custom\n- **Thời điểm:** 2026\n- **Nguồn:** mk0.png";
  assert.equal(trelloOperatorDescription(`${notes}\n//////\nAUTO_TITLE: Old title\nAUTO_DES: Old copy\nBULLET_1: Old\nAUTO_GENKEY: old\nTHE_END\n\n---\n\n${log}`), notes);
  assert.equal(trelloOperatorDescription(`${notes}\nAUTO_TITLE: Old\nBULLET_1: Old`), notes);
  assert.equal(trelloOperatorDescription(`AUTO_TITLE: \nTHE_END\n${notes}`), notes);
  assert.equal(trelloOperatorDescription("Chất liệu: gỗ\n\nSize: 10 in"), "Chất liệu: gỗ\n\nSize: 10 in");
});

test("without a custom line only options named by the keywords are stated", () => {
  assert.match(impliedPersonalization("personalized mug; custom photo cup"), /can personalize: photo\. /);
  assert.match(impliedPersonalization("custom family name ornament with year"), /can personalize: name, date or year\. /);
  assert.match(impliedPersonalization("personalized shirt; new years party"), /name no option/);
  const fbm = impliedPersonalization("personalized photo shirt", "FBM");
  assert.match(fbm, /can personalize: photo\. .*name, date, or year printed on the design is a sample/);
  assert.doesNotMatch(fbm, /no other option/);
});

test("the Thông tin custom line is read as personalization options", () => {
  assert.equal(parseTrelloListingDescription("KW: a mug\nThông tin custom: 2 tên, năm").personalization, "2 tên, năm");
  assert.equal(parseTrelloListingDescription("KW: custom mug; custom name mug").personalization, "");
  assert.equal(parseTrelloListingDescription("Lưu ý: đây là mug\ncustom: tên, năm\n//////").personalization, "tên, năm");
  assert.equal(parseTrelloListingDescription("Lưu ý: đây là mug\ncustom:\n//////\nAUTO_TITLE:").personalization, "");
});

test("filterPublicTrelloImageAttachments rejects missing or non-image URLs", async () => {
  const valid = attachment({ id: "valid", url: "https://example.test/valid.jpg" });
  const missing = attachment({ id: "missing", url: "https://example.test/missing.jpg" });
  const html = attachment({ id: "html", url: "https://example.test/page.jpg" });
  const fakeFetch = async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("missing")) return new Response("missing", { status: 404 });
    if (url.includes("page")) {
      return new Response("page", { status: 200, headers: { "content-type": "text/html" } });
    }
    return new Response("image", { status: 200, headers: { "content-type": "image/jpeg" } });
  };

  assert.deepEqual(await filterPublicTrelloImageAttachments([valid, missing, html], fakeFetch), [valid]);
});

test("selectLatestTrelloWorkbookAttachment returns the newest generated Excel file", () => {
  const older = attachment({
    id: "excel-old",
    name: "listing.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    date: "2026-08-11T04:57:55.045Z",
  });
  const newest = attachment({
    id: "excel-new",
    name: "listing.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    date: "2026-08-11T06:57:24.419Z",
  });

  assert.equal(selectLatestTrelloWorkbookAttachment([older, newest]), newest);
});

test("stored Trello derivatives override display URLs without replacing the master", () => {
  const master = attachment({
    previewUrl: "https://trello.test/native-preview.jpg",
    thumbnailUrl: "https://trello.test/native-thumbnail.jpg",
  });
  const [card] = withStoredTrelloImagePreviews(
    [
      {
        id: "card-current",
        name: "SKU_Product",
        desc: "",
        idList: "list-1",
        url: "https://trello.test/card-current",
        badges: { attachments: 1 },
        attachments: [master],
      },
    ],
    [
      {
        cardId: "card-current",
        attachmentId: master.id,
        variant: "preview",
        sha256: "a".repeat(64),
      },
      {
        cardId: "card-current",
        attachmentId: master.id,
        variant: "thumbnail",
        sha256: "b".repeat(64),
      },
    ],
  );

  assert.equal(card.attachments?.[0].url, master.url);
  assert.match(card.attachments?.[0].previewUrl || "", /\/preview\?v=a{16}$/);
  assert.match(card.attachments?.[0].thumbnailUrl || "", /\/thumbnail\?v=b{16}$/);
});

test("missing Trello derivatives use same-origin lazy-cache URLs", () => {
  const master = attachment({
    id: "attachment missing",
    previewUrl: "https://trello.com/native-preview.jpg",
    thumbnailUrl: "https://trello.com/native-thumbnail.jpg",
  });
  const [card] = withStoredTrelloImagePreviews(
    [
      {
        id: "card-current",
        name: "SKU_Product",
        desc: "",
        idList: "list-1",
        url: "https://trello.test/card-current",
        badges: { attachments: 1 },
        attachments: [master],
      },
    ],
    [],
  );

  assert.equal(card.attachments?.[0].url, master.url);
  assert.equal(
    card.attachments?.[0].previewUrl,
    "/api/trello/cards/card-current/attachments/attachment%20missing/preview",
  );
  assert.equal(
    card.attachments?.[0].thumbnailUrl,
    "/api/trello/cards/card-current/attachments/attachment%20missing/thumbnail",
  );
});

test("preview scan selects only images missing at least one derivative", () => {
  const master = attachment({ id: "master" });
  const complete = attachment({
    id: "complete",
    url: "https://trello.com/1/cards/card-current/attachments/complete/download/complete.jpg",
  });
  const card = {
    id: "card-current",
    name: "SKU_Product",
    desc: "",
    idList: "list-1",
    url: "https://trello.test/card-current",
    badges: { attachments: 2 },
    attachments: [master, complete],
  };
  const missing = selectMissingTrelloImageDerivatives(
    [card],
    [
      {
        cardId: card.id,
        attachmentId: master.id,
        variant: "preview",
        sha256: "a".repeat(64),
      },
      {
        cardId: card.id,
        attachmentId: complete.id,
        variant: "preview",
        sha256: "b".repeat(64),
      },
      {
        cardId: card.id,
        attachmentId: complete.id,
        variant: "thumbnail",
        sha256: "c".repeat(64),
      },
    ],
  );

  assert.deepEqual(
    missing.map((item) => item.attachment.id),
    [master.id],
  );
});

test("moveTrelloCard sends pos 'top' to place moved card at the top of target column", async () => {
  const originalFetch = globalThis.fetch;
  let requestBody: Record<string, unknown> | null = null;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (init?.body) {
      requestBody = JSON.parse(init.body as string);
    }
    return new Response(JSON.stringify({ id: "card-123", idList: "list-target", pos: 1024 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const { moveTrelloCard } = await import("../lib/trello");
    await moveTrelloCard("card-123", "list-target", "key", "token");
    assert.deepEqual(requestBody, { idList: "list-target", pos: "top" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("KW and Keywords labels on Trello cards are read as generic keywords", () => {
  const phrases = "bowling stainless steel tumbler; bowling tumblers; bowling tumbler; bowling water tumbler; bowling tumblers for men and women; personalized bowling tumbler; bowling christmas tumbler";
  for (const label of ["KW", "kw", "Kws", "Keyword", "Keywords", "Key words"]) {
    const parsed = parseTrelloListingDescription(`${label}: ${phrases}.\n//////\nAUTO_TITLE:\nTHE_END`);
    assert.equal(parsed.genericKeywords.length, 7, label);
    assert.equal(parsed.formattedGenericKeywords, `${phrases};`, label);
  }
});

test("card keywords drop whole trailing phrases to fit the Amazon byte limit", () => {
  assert.equal(fitKeywordPhrases("cat gift; pet decor; cat mug;", 20), "cat gift; pet decor;");
  assert.equal(fitKeywordPhrases("cat gift; pet decor;", 249), "cat gift; pet decor;");
  assert.equal(fitKeywordPhrases("", 249), "");
});

test("the workbook replaces an erased cover with MK0 and keeps every numbered mockup", () => {
  const blanked = attachment({ id: "blanked", name: "mockup custom.png" });
  const files = ["mk0.png", "mk1.png", "mk2.png", "mk3.png", "image.png"].map((name) =>
    attachment({ id: name.replace(".png", ""), name }));
  const select = (attachments: TrelloAttachment[], idAttachmentCover?: string) =>
    selectTrelloListingImageAttachments({ id: "card-current", idAttachmentCover, attachments }).map((item) => item.id);

  assert.deepEqual(select([blanked, ...files], "blanked"), ["mk0", "mk1", "mk2", "mk3"]);
  assert.deepEqual(select([blanked, ...files], "mk2"), ["mk2", "mk1", "mk3"], "bìa thường vẫn được tôn trọng");
  assert.deepEqual(select([blanked], "blanked"), ["blanked"]);
});

test("parseTrelloCardTitle splits a SKU followed only by a space", () => {
  assert.deepEqual(parseTrelloCardTitle("GOC30092401FFBM Family Ornament"), { sku: "GOC30092401FFBM", itemName: "Family Ornament" });
  assert.deepEqual(parseTrelloCardTitle("TSL257291T Teacher Sweatshirt - Back To School"), {
    sku: "TSL257291T", itemName: "Teacher Sweatshirt - Back To School",
  });
  assert.deepEqual(parseTrelloCardTitle("SKU12345 - Awesome Mug"), { sku: "SKU12345", itemName: "Awesome Mug" });
});

test("FBM listings only use images named mk0, mk1, mk2...", () => {
  const image = (id: string, name: string, date = "2026-11-04T00:00:00Z") =>
    ({ id, name, date, url: `https://trello.com/1/cards/card-current/attachments/${id}/download/x.png`, mimeType: "image/png", bytes: 1, isUpload: true });
  const card = {
    id: "card-current",
    idAttachmentCover: "custom",
    attachments: [
      image("custom", "mockup custom.png"), image("other", "image.png"), image("sub", "mk0.1.jpg"),
      image("mk10", "mk10.png"), image("mk1", "MK1"), image("mk0", "mk0.png"),
      image("mk0-new", "mk0.png", "2026-12-01T00:00:00Z"), image("mk2", "mk2.jpg"),
    ],
  };
  const ids = (items: { id: string }[]) => items.map((item) => item.id);
  assert.deepEqual(ids(selectTrelloListingImageAttachments(card, "FBM")), ["mk0-new", "mk1", "mk2", "mk10"]);
  assert.deepEqual(ids(selectTrelloListingImageAttachments({ ...card, idAttachmentCover: "mk2" }, "FBM"))[0], "mk0-new", "không theo ảnh bìa");
  assert.deepEqual(ids(selectTrelloAiImageAttachments(card, "FBM")), ["mk0-new", "mk1"]);
  assert.deepEqual(selectTrelloListingImageAttachments({ ...card, attachments: [image("other", "image.png")] }, "FBM"), []);
});
