import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { arrangeVariationItems, mergedVariationParentSku, newVariationParentSku, skusInVariationSets, skuVariationPrefix } from "../lib/sku-variation";

const automationScript = join(process.cwd(), "scripts", "excel-automation.py");

test("maps template A values into shop B blank without copying shop A workbook metadata", () => {
  const directory = mkdtempSync(join(tmpdir(), "template-map-test-"));
  const source = join(directory, "shop-a.xlsx");
  const destination = join(directory, "shop-b.xlsx");
  const output = join(directory, "mapped-shop-b.xlsx");
  const listingPayload = join(directory, "listing.json");
  const standaloneOutput = join(directory, "standalone-output.xlsx");

  try {
    const fixtureScript = String.raw`
import sys
from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.worksheet.datavalidation import DataValidation

headers = [
    "contribution_sku",
    "product_type",
    "parentage_level[marketplace_id=ATVPDKIKX0DER]",
    "child_parent_sku_relationship[marketplace_id=ATVPDKIKX0DER].parent_sku",
    "item_name[marketplace_id=ATVPDKIKX0DER][language_tag=en_US]",
    "product_description[marketplace_id=ATVPDKIKX0DER][language_tag=en_US]",
    "generic_keyword[marketplace_id=ATVPDKIKX0DER][language_tag=en_US]",
    "main_product_image_locator",
    "bullet_point[marketplace_id=ATVPDKIKX0DER][language_tag=en_US][#1.value]",
    "bullet_point[marketplace_id=ATVPDKIKX0DER][language_tag=en_US][#2.value]",
    "bullet_point[marketplace_id=ATVPDKIKX0DER][language_tag=en_US][#3.value]",
    "bullet_point[marketplace_id=ATVPDKIKX0DER][language_tag=en_US][#4.value]",
    "bullet_point[marketplace_id=ATVPDKIKX0DER][language_tag=en_US][#5.value]",
    "brand[marketplace_id=ATVPDKIKX0DER]",
]

source_path, destination_path = sys.argv[1:3]

source = Workbook()
sheet = source.active
sheet.title = "Template"
sheet["A1"] = "settings=attributeRow=3&labelRow=2&dataRow=4&contributorId=amzn1.cr.o.SHOPA12345&primaryMarketplaceId=amzn1.mp.o.ATVPDKIKX0DER&templateIdentifier=template-shop-a&ptds=T1JOQU1FTlQ="
for column, header in enumerate(headers, 1):
    sheet.cell(2, column).value = f"Label {column}"
    sheet.cell(3, column).value = header
parent = ["SAMPLE_MAIN", "ornament", "Parent", "", "Source title", "Source description", "source terms", "", "One", "Two", "Three", "Four", "Five", "Brand A"]
child = ["SAMPLE", "ornament", "Child", "SAMPLE_MAIN", "Child title", "Child description", "child terms", "https://shop-a.example/image.jpg", "One", "Two", "Three", "Four", "Five", "Brand A"]
for column, value in enumerate(parent, 1):
    sheet.cell(4, column).value = value
for column, value in enumerate(child, 1):
    sheet.cell(5, column).value = value
sheet["E4"].comment = Comment("Shop A private note", "Shop A")
source.create_sheet("Shop A Metadata").sheet_state = "hidden"
source.properties.title = "SHOP A SECRET"
source.save(source_path)

destination = Workbook()
sheet = destination.active
sheet.title = "Template"
sheet["A1"] = "settings=attributeRow=3&labelRow=2&dataRow=4&contributorId=amzn1.cr.o.SHOPB67890&primaryMarketplaceId=amzn1.mp.o.ATVPDKIKX0DER&templateIdentifier=template-shop-b&ptds=T1JOQU1FTlQ="
destination_headers = list(reversed(headers))
for column, header in enumerate(destination_headers, 1):
    sheet.cell(2, column).value = f"Destination label {column}"
    sheet.cell(3, column).value = header
validation = DataValidation(type="list", formula1='"Parent,Child"')
sheet.add_data_validation(validation)
validation.add("L4:L100")
destination.create_sheet("Shop B Metadata").sheet_state = "hidden"
destination.properties.title = "SHOP B TOKEN"
destination.save(destination_path)
`;
    execFileSync("python3", ["-c", fixtureScript, source, destination], { stdio: "pipe" });

    const scan = JSON.parse(execFileSync(
      "python3",
      [automationScript, "scan_template", destination],
      { encoding: "utf8" },
    ));
    assert.equal(scan.contributor_id, "amzn1.cr.o.SHOPB67890");
    assert.equal(scan.shop_key, "SHOPB67890");
    assert.equal(scan.marketplace_id, "ATVPDKIKX0DER");
    assert.equal(scan.template_identifier, "template-shop-b");
    assert.equal(scan.product_type, "ORNAMENT");
    assert.equal(scan.phoi_name, "Ornament");

    const report = JSON.parse(execFileSync(
      "python3",
      [automationScript, "map_template", source, destination, output, "--brand", "Brand B"],
      { encoding: "utf8" },
    ));
    assert.equal(report.mapped_values, report.source_values);
    assert.equal(report.unmapped_columns.length, 0);

    const inspectScript = String.raw`
import json
import sys
from openpyxl import load_workbook

workbook = load_workbook(sys.argv[1], data_only=False)
sheet = workbook["Template"]
columns = {sheet.cell(3, column).value: column for column in range(1, sheet.max_column + 1)}
sku_column = columns["contribution_sku"]
title_column = columns["item_name[marketplace_id=ATVPDKIKX0DER][language_tag=en_US]"]
brand_column = columns["brand[marketplace_id=ATVPDKIKX0DER]"]
print(json.dumps({
    "title": workbook.properties.title,
    "sheets": workbook.sheetnames,
    "parent_sku": sheet.cell(4, sku_column).value,
    "child_sku": sheet.cell(5, sku_column).value,
    "child_title": sheet.cell(5, title_column).value,
    "parent_brand": sheet.cell(4, brand_column).value,
    "child_brand": sheet.cell(5, brand_column).value,
    "source_comment_copied": sheet.cell(4, title_column).comment is not None,
    "validation_count": len(sheet.data_validations.dataValidation),
}))
`;
    const result = JSON.parse(execFileSync("python3", ["-c", inspectScript, output], { encoding: "utf8" }));
    assert.equal(result.title, "SHOP B TOKEN");
    assert.deepEqual(result.sheets, ["Template", "Shop B Metadata"]);
    assert.equal(result.parent_sku, "SAMPLE_MAIN");
    assert.equal(result.child_sku, "SAMPLE");
    assert.equal(result.child_title, "Child title");
    assert.equal(result.parent_brand, "Brand B");
    assert.equal(result.child_brand, "Brand B");
    assert.equal(result.source_comment_copied, false);
    assert.equal(result.validation_count, 1);

    const inspection = JSON.parse(execFileSync(
      "python3",
      [automationScript, "inspect", output],
      { encoding: "utf8" },
    ));
    assert.equal(inspection.product_type, "ornament");
    assert.equal(inspection.main_sku, "SAMPLE");

    writeFileSync(listingPayload, JSON.stringify({ items: [{
      sku: "ORN-001",
      brand: "Brand B",
      image_urls: ["https://shop-b.example/main.jpg"],
      listing: {
        title: "Standalone ornament",
        description: "Standalone description",
        bullet_points: ["One", "Two", "Three", "Four", "Five"],
        backend_search_terms: "standalone ornament",
      },
    }] }));
    execFileSync("python3", [automationScript, "fill", output, listingPayload, standaloneOutput]);
    const standaloneResult = JSON.parse(execFileSync("python3", ["-c", String.raw`
import json
import sys
from openpyxl import load_workbook

workbook = load_workbook(sys.argv[1], data_only=False)
sheet = workbook["Template"]
columns = {sheet.cell(3, column).value: column for column in range(1, sheet.max_column + 1)}
print(json.dumps({
    "first_sku": sheet.cell(4, columns["contribution_sku"]).value,
    "second_sku": sheet.cell(5, columns["contribution_sku"]).value,
    "parentage": sheet.cell(4, columns["parentage_level[marketplace_id=ATVPDKIKX0DER]"]).value,
    "parent_sku": sheet.cell(4, columns["child_parent_sku_relationship[marketplace_id=ATVPDKIKX0DER].parent_sku"]).value,
}))
`, standaloneOutput], { encoding: "utf8" }));
    assert.equal(standaloneResult.first_sku, "ORN-001");
    assert.equal(standaloneResult.second_sku, null);
    assert.equal(standaloneResult.parentage, null);
    assert.equal(standaloneResult.parent_sku, null);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("reads Amazon settings split across several row 1 cells", () => {
  const directory = mkdtempSync(join(tmpdir(), "template-split-settings-test-"));
  const template = join(directory, "shirt.xlsx");
  try {
    // Mã shop bị cắt đôi giữa B1 và C1, labelRow/dataRow nằm ở ô sau — giống template SHIRT của Seller Central.
    execFileSync("python3", ["-c", String.raw`
import sys
from openpyxl import Workbook

workbook = Workbook()
sheet = workbook.active
sheet.title = "Template"
sheet["A1"] = "settings=attributeRow=3&attributeSettings=AAAA"
sheet["B1"] = "settings2=BBBB&contributorId=amzn1.cr.o.SHOP"
sheet["C1"] = "settings3=C12345&dataRow=4&labelRow=2&primaryMarketplaceId=amzn1.mp.o.ATVPDKIKX0DER&ptds=U0hJUlQ%3D"
headers = ["contribution_sku", "product_type", "item_name[marketplace_id=ATVPDKIKX0DER][language_tag=en_US]"]
for column, header in enumerate(headers, 1):
    sheet.cell(2, column).value = f"Label {column}"
    sheet.cell(3, column).value = header
workbook.save(sys.argv[1])
`, template], { stdio: "pipe" });
    const scan = JSON.parse(execFileSync("python3", [automationScript, "scan_template", template], { encoding: "utf8" }));
    assert.equal(scan.contributor_id, "amzn1.cr.o.SHOPC12345");
    assert.equal(scan.marketplace_id, "ATVPDKIKX0DER");
    assert.equal(scan.product_type, "SHIRT");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("prefilled product details are cleared from a template and a wrong shipping group stops the export", () => {
  const directory = mkdtempSync(join(tmpdir(), "template-prefilled-test-"));
  const template = join(directory, "prefilled.xlsx");
  const payload = join(directory, "payload.json");
  const prepared = join(directory, "prepared.xlsx");
  const run = (...args: string[]) => execFileSync("python3", [automationScript, ...args], { encoding: "utf8", stdio: "pipe" });
  try {
    execFileSync("python3", ["-c", String.raw`
import sys
from openpyxl import Workbook
from openpyxl.worksheet.datavalidation import DataValidation

workbook = Workbook()
sheet = workbook.active
sheet.title = "Template"
sheet["A1"] = "settings=attributeRow=3&labelRow=2&dataRow=4&contributorId=amzn1.cr.o.SHOPA&ptds=U0hJUlQ%3D"
m = "[marketplace_id=ATVPDKIKX0DER]"
cells = [
    ("contribution_sku#1.value", None), ("product_type#1.value", "SHIRT"), (f"item_name{m}#1.value", None),
    (f"product_description{m}#1.value", None), (f"generic_keyword{m}#1.value", None),
    *[(f"bullet_point{m}#{i}.value", None) for i in range(1, 6)],
    (f"theme{m}#1.value", "Playing Cards"), (f"shirt_size{m}#1.size", "8X-Large"), (f"shirt_size{m}#1.size_system", "US"),
    (f"care_instructions{m}#1.value", "Machine Washable"), (f"merchant_shipping_group{m}#1.value", "Standard"),
    (f"main_product_image_locator{m}#1.media_location", None), (f"brand{m}#1.value", None),
]
for column, (header, value) in enumerate(cells, 1):
    sheet.cell(2, column).value = header.split("[")[0]
    sheet.cell(3, column).value = header
    sheet.cell(4, column).value = value
options = DataValidation(type="list", formula1='"Standard,Expedited"')
sheet.add_data_validation(options)
options.add("O4:O100")
workbook.save(sys.argv[1])
`, template], { stdio: "pipe" });

    writeFileSync(payload, JSON.stringify({ clear_product_fields: true }));
    const scan = JSON.parse(run("scan_required_fields", template, payload)) as {
      prefilled_fields: Array<{ id: string; value: string; keep_by_default: boolean }>;
    };
    const cleared = scan.prefilled_fields.filter((field) => !field.keep_by_default);
    assert.deepEqual(cleared.map((field) => field.value), ["Playing Cards", "8X-Large"]);
    assert.deepEqual(
      scan.prefilled_fields.filter((field) => field.keep_by_default).map((field) => field.value),
      ["US", "Machine Washable", "Standard"],
    );

    const save = (fieldValues: Record<string, string>) => {
      writeFileSync(payload, JSON.stringify({ brand_name: "B", field_values: fieldValues, cleared_fields: cleared.map((field) => field.id) }));
      run("prepare_standalone", template, payload, prepared);
    };
    save({});
    const left = JSON.parse(run("scan_required_fields", prepared)) as typeof scan;
    assert.deepEqual(left.prefilled_fields.map((field) => field.value), ["US", "Machine Washable", "Standard"]);

    assert.throws(
      () => save({ "merchant_shipping_group[marketplace_id=ATVPDKIKX0DER]#1.value": "Old Shop Group" }),
      /Merchant Shipping Group "Old Shop Group"/,
    );

    // Nạp theo bảng giá trị phôi: nhóm ship mới hơn file vẫn lưu và xuất listing được.
    const newGroup = { "merchant_shipping_group[marketplace_id=ATVPDKIKX0DER]#1.value": "New Shop Group" };
    writeFileSync(payload, JSON.stringify({ brand_name: "B", field_values: newGroup, allow_missing: true }));
    assert.deepEqual(JSON.parse(run("prepare_standalone", template, payload, prepared)).missing_fields, []);
    writeFileSync(payload, JSON.stringify({ items: [{ sku: "AB1", brand: "B", listing: { title: "T", description: "D", bullet_points: ["1"], backend_search_terms: "k" } }] }));
    run("fill", prepared, payload, join(directory, "filled.xlsx"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a parent/child file is saved from its first child row and can be edited again without the file", () => {
  const directory = mkdtempSync(join(tmpdir(), "template-child-source-test-"));
  const template = join(directory, "family.xlsx");
  const payload = join(directory, "payload.json");
  const prepared = join(directory, "prepared.xlsx");
  const edited = join(directory, "edited.xlsx");
  type Scan = { prefilled_fields: Array<{ id: string; value: string; input_type: string; options: string[]; keep_by_default: boolean }> };
  const run = (...args: string[]) => execFileSync("python3", [automationScript, ...args], { encoding: "utf8", stdio: "pipe" });
  const values = (file: string) => Object.fromEntries(
    (JSON.parse(run("scan_required_fields", file)) as Scan).prefilled_fields.map((field) => [field.id.split("[")[0], field.value]),
  );
  const save = (source: string, target: string, fieldValues: Record<string, string>, clearedFields: string[]) => {
    writeFileSync(payload, JSON.stringify({ brand_name: "B", field_values: fieldValues, cleared_fields: clearedFields }));
    run("prepare_standalone", source, payload, target);
  };
  try {
    execFileSync("python3", ["-c", String.raw`
import sys
from openpyxl import Workbook
from openpyxl.worksheet.datavalidation import DataValidation

workbook = Workbook()
sheet = workbook.active
sheet.title = "Template"
sheet["A1"] = "settings=attributeRow=3&labelRow=2&dataRow=4&contributorId=amzn1.cr.o.SHOPA&ptds=U0hJUlQ%3D"
m = "[marketplace_id=ATVPDKIKX0DER]"
cells = [
    ("contribution_sku#1.value", "P1", "C1", "C2"), ("product_type#1.value", "SHIRT", "SHIRT", "SHIRT"),
    (f"parentage_level{m}#1.value", "Parent", "Child", "Child"),
    (f"child_parent_sku_relationship{m}#1.parent_sku", None, "P1", "P1"),
    (f"item_name{m}#1.value", "Parent", "One", "Two"), (f"product_description{m}#1.value", None, "One", "Two"),
    (f"generic_keyword{m}#1.value", None, None, None), *[(f"bullet_point{m}#{i}.value", None, None, None) for i in range(1, 6)],
    (f"main_product_image_locator{m}#1.media_location", None, None, None), (f"brand{m}#1.value", "B", "B", "B"),
    ("amzn1.volt.ca.product_id_type", None, "UPC", "UPC"), ("amzn1.volt.ca.product_id_value", None, "111", "222"),
    (f"main_offer_image_locator{m}#1.media_location", None, "https://old/1.jpg", None),
    (f"list_price{m}#1.value", None, 19.99, 24.99), (f"fit_type{m}#1.value", None, "Regular", "Slim"),
]
for column, (header, *rows) in enumerate(cells, 1):
    sheet.cell(2, column).value = header.split("[")[0]
    sheet.cell(3, column).value = header
    for row, value in enumerate(rows, 4):
        sheet.cell(row, column).value = value
options = DataValidation(type="list", formula1='"Regular,Slim"', showErrorMessage=True)
sheet.add_data_validation(options)
options.add("S4:S100")
suggestions = DataValidation(type="list", formula1='"Delete Offer"', showErrorMessage=False)
sheet.add_data_validation(suggestions)
suggestions.add("R4:R100")
workbook.save(sys.argv[1])
`, template], { stdio: "pipe" });

    const scan = JSON.parse(run("scan_required_fields", template)) as Scan;
    const dropped = scan.prefilled_fields.filter((field) => !field.keep_by_default);
    assert.deepEqual(dropped.map((field) => field.value), ["UPC", "111", "https://old/1.jpg"]);
    assert.deepEqual(scan.prefilled_fields.find((field) => field.value === "Regular")?.options, ["Regular", "Slim"]);

    assert.deepEqual(
      ["Regular", "19.99"].map((value) => scan.prefilled_fields.find((field) => field.value === value)?.input_type),
      ["select", "text"],
      "ô giá có danh sách gợi ý vẫn phải gõ được",
    );

    save(template, prepared, {}, dropped.map((field) => field.id));
    assert.deepEqual(values(prepared), { list_price: "19.99", fit_type: "Regular" });

    const id = (prefix: string) => scan.prefilled_fields.find((field) => field.id.startsWith(prefix))!.id;
    save(prepared, edited, { [id("list_price")]: "21.5" }, [id("fit_type")]);
    assert.deepEqual(values(edited), { list_price: "21.5" });
    const cellType = execFileSync("python3", ["-c",
      "import sys; from openpyxl import load_workbook; print(type(load_workbook(sys.argv[1])['Template']['R4'].value).__name__)",
      edited], { encoding: "utf8" }).trim();
    assert.equal(cellType, "float");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("an FBM template never asks for Color and writes the SKU of each row", () => {
  const directory = mkdtempSync(join(tmpdir(), "template-auto-color-test-"));
  const [template, payload, prepared, filled] = ["blank.xlsx", "payload.json", "prepared.xlsx", "filled.xlsx"].map((name) => join(directory, name));
  const run = (...args: string[]) => execFileSync("python3", [automationScript, ...args], { encoding: "utf8", stdio: "pipe" });
  const plain = join(directory, "plain.xlsx");
  type Scan = { required_fields: Array<{ label: string; optional: boolean }>; prefilled_fields: Array<{ label: string }> };
  const scan = (file: string, options: object) => {
    writeFileSync(payload, JSON.stringify({ include_setup_fields: true, show_existing_setup_fields: true, ...options }));
    return JSON.parse(run("scan_required_fields", file, payload)) as Scan;
  };
  try {
    const build = (file: string, colorMap: string) => execFileSync("python3", ["-c", String.raw`
import sys
from openpyxl import Workbook
from openpyxl.worksheet.datavalidation import DataValidation

workbook = Workbook()
sheet = workbook.active
sheet.title = "Template"
sheet["A1"] = "settings=attributeRow=3&labelRow=2&dataRow=4&contributorId=amzn1.cr.o.SHOPA&ptds=U0hJUlQ%3D"
m = "[marketplace_id=ATVPDKIKX0DER]"
cells = [
    ("contribution_sku#1.value", None), ("product_type#1.value", "SHIRT"), (f"item_name{m}#1.value", None),
    (f"product_description{m}#1.value", None), (f"generic_keyword{m}#1.value", None),
    *[(f"bullet_point{m}#{i}.value", None) for i in range(1, 6)],
    (f"color{m}#1.standardized_values#1", None), (f"color{m}#1.value", "Red"), (f"material{m}#1.value", None),
    (f"main_product_image_locator{m}#1.media_location", None), (f"brand{m}#1.value", None),
]
for column, (header, value) in enumerate(cells, 1):
    sheet.cell(2, column).value = header.split("[")[0]
    sheet.cell(3, column).value = header
    sheet.cell(4, column).value = value
colors = DataValidation(type="list", formula1=f'"{sys.argv[2]}"')
sheet.add_data_validation(colors)
colors.add("K4:K100")
workbook.save(sys.argv[1])
`, file, colorMap], { stdio: "pipe" });
    build(template, "Blue,Multicolor");
    build(plain, "Blue,Green");

    const labels = (result: Scan) => [...result.required_fields, ...result.prefilled_fields].map((field) => field.label);
    assert.ok(labels(scan(template, {})).includes("Color"), "FBA vẫn hỏi Color");
    const fbm = scan(template, { auto_color: true });
    assert.ok(!labels(fbm).some((label) => /color/i.test(label)), "FBM không hỏi Color");
    assert.ok(!labels(scan(plain, { auto_color: true })).some((label) => /color/i.test(label)), "Color Map không có Multicolor cũng không hỏi khi Amazon không đòi");
    assert.equal(fbm.required_fields.find((field) => field.label === "Material")?.optional, false);
    assert.equal(
      scan(template, { auto_color: true, saved_template: true }).required_fields.find((field) => field.label === "Material")?.optional, true,
      "template đã lưu thiếu Material vẫn sửa tiếp được",
    );

    writeFileSync(payload, JSON.stringify({ brand_name: "B", field_values: {}, auto_color: true }));
    run("prepare_standalone", template, payload, prepared);
    writeFileSync(payload, JSON.stringify({ items: ["TSTT1221VT06C", "HOTT1221VT01C"].map((sku) => ({
      sku, brand: "B", listing: { title: "T", description: "D", bullet_points: ["1"], backend_search_terms: "k" },
    })) }));
    run("fill", prepared, payload, filled);
    const rows = JSON.parse(execFileSync("python3", ["-c", String.raw`
import json, sys
from openpyxl import load_workbook
sheet = load_workbook(sys.argv[1])["Template"]
print(json.dumps([[sheet.cell(row, column).value for column in (1, 11, 12)] for row in (4, 5)]))
`, filled], { encoding: "utf8" }));
    assert.deepEqual(rows, [["TSTT1221VT06C", "Multicolor", "TSTT1221VT06C"], ["HOTT1221VT01C", "Multicolor", "HOTT1221VT01C"]]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a size list follows the chosen size class like Excel does", () => {
  const directory = mkdtempSync(join(tmpdir(), "template-dependent-options-test-"));
  const template = join(directory, "sizes.xlsx");
  const payload = join(directory, "payload.json");
  const size = "shirt_size[marketplace_id=ATVPDKIKX0DER]#1.size";
  const sizeClass = "shirt_size[marketplace_id=ATVPDKIKX0DER]#1.size_class";
  const scan = (fieldValues: Record<string, string>, clearedFields: string[] = []) => {
    writeFileSync(payload, JSON.stringify({ field_values: fieldValues, cleared_fields: clearedFields }));
    return JSON.parse(execFileSync("python3", [automationScript, "scan_required_fields", template, payload], { encoding: "utf8" })) as {
      dependent_options: Record<string, string[]>; option_controllers: string[];
    };
  };
  try {
    execFileSync("python3", ["-c", String.raw`
import sys
from openpyxl import Workbook
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.datavalidation import DataValidation

workbook = Workbook()
sheet = workbook.active
sheet.title = "Template"
sheet["A1"] = "settings=attributeRow=3&labelRow=2&dataRow=4&contributorId=amzn1.cr.o.SHOPA&ptds=U0hJUlQ%3D"
m = "[marketplace_id=ATVPDKIKX0DER]"
for column, (header, value) in enumerate([
    ("contribution_sku#1.value", None), ("product_type#1.value", "SHIRT"), (f"item_name{m}#1.value", None),
    (f"shirt_size{m}#1.size_class", "Alpha"), (f"shirt_size{m}#1.size", "Large"),
], 1):
    sheet.cell(2, column).value = header
    sheet.cell(3, column).value = header
    sheet.cell(4, column).value = value
lists = workbook.create_sheet("Dropdown Lists")
for row, values in enumerate([("Alpha", "Alpha", "Large", "32", "Large"), ("Numeric", "Numeric", None, None, "32")], 1):
    for column, value in enumerate(values, 1):
        lists.cell(row, column).value = value
base = "SHIRTshirt_sizemarketplace_idATVPDKIKX0DER1.size"
for name, cells in ((base + "_class.Alpha.size", "$C$1"), (base + "_class.Numeric.size", "$D$1"), (base, "$E$1:$E$2")):
    workbook.defined_names[name] = DefinedName(name, attr_text="'Dropdown Lists'!" + cells)
prefix = 'IF(ISNUMBER(VALUE(LEFT(B4,1))),"_","")&SUBSTITUTE(SUBSTITUTE(B4,"-","_")," ","")&'
narrow = prefix + '"shirt_sizemarketplace_idATVPDKIKX0DER1.size_class."&VLOOKUP(D4,\'Dropdown Lists\'!$A$1:$B$16000,2,FALSE)&".size"'
wide = prefix + '"shirt_sizemarketplace_idATVPDKIKX0DER1.size"'
sizes = DataValidation(type="list", showErrorMessage=True,
    formula1=f'IF(NOT(ISERROR(INDIRECT({narrow}))),INDIRECT({narrow}),INDIRECT({wide}))')
sheet.add_data_validation(sizes)
sizes.add("E4:E100")
workbook.save(sys.argv[1])
`, template], { stdio: "pipe" });
    assert.deepEqual(scan({}).option_controllers, [sizeClass]);
    assert.deepEqual(scan({}).dependent_options[size], ["Large"]);
    assert.deepEqual(scan({ [sizeClass]: "Numeric" }).dependent_options[size], ["32"]);
    assert.deepEqual(scan({}, [sizeClass]).dependent_options[size], ["Large", "32"], "chưa chọn Size Class thì hiện đủ");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a variation template groups cards by SKU prefix under one parent", () => {
  const directory = mkdtempSync(join(tmpdir(), "template-variation-test-"));
  const template = join(directory, "variation.xlsx");
  const payload = join(directory, "payload.json");
  const output = join(directory, "output.xlsx");
  const run = (...args: string[]) => execFileSync("python3", args, { encoding: "utf8", stdio: "pipe" });
  const fill = (theme: string, skus = ["TSTT1221VT07C", "HOTT1221VT01C", "TSTT1221VT06C"], parentSku?: string) => {
    const sets = skusInVariationSets(skus);
    const items = skus.map((sku) => ({
      sku, parent_sku: parentSku, new_parent_sku: newVariationParentSku(sku, skus), in_variation_set: sets.has(sku) || Boolean(parentSku) || theme === "SIZE", brand: "B", image_urls: [`https://x/${sku}.jpg`],
      listing: { title: `Title ${sku}`, description: "D", bullet_points: ["1", "2", "3", "4", "5"], backend_search_terms: "k" },
    }));
    writeFileSync(payload, JSON.stringify({
      items: theme ? arrangeVariationItems(items) : items,
      variation: theme ? { theme } : null,
    }));
    run(automationScript, "fill", template, payload, output);
    return JSON.parse(run("-c", String.raw`
import json, sys
from openpyxl import load_workbook
sheet = load_workbook(sys.argv[1])["Template"]
print(json.dumps([[cell.value or "" for cell in row[:12]] + [row[5].fill.fill_type or ""] for row in sheet.iter_rows(min_row=4, max_row=9)]))
`, output)) as string[][];
  };
  try {
    run("-c", String.raw`
import sys
from openpyxl import Workbook
from openpyxl.worksheet.datavalidation import DataValidation

workbook = Workbook()
sheet = workbook.active
sheet.title = "Template"
sheet["A1"] = "settings=attributeRow=3&labelRow=2&dataRow=4&contributorId=amzn1.cr.o.SHOPA&ptds=U0hJUlQ%3D"
m = "[marketplace_id=ATVPDKIKX0DER]"
cells = [
    ("contribution_sku#1.value", "STANDALONE_TEMPLATE"), (f"parentage_level{m}#1.value", None),
    (f"child_parent_sku_relationship{m}#1.parent_sku", None), ("variation_theme#1.name", None),
    (f"item_name{m}#1.value", "T"), (f"size{m}#1.value", "Large"), (f"list_price{m}#1.value", "19.99"),
    (f"color{m}#1.standardized_values#1", "Multicolor"), (f"color{m}#1.value", "Red"),
    (f"swatch_product_image_locator{m}#1.media_location", None), ("purchasable_offer#1.our_price", "14.99"),
    (f"model_number{m}#1.value", "Style"), ("product_type#1.value", "SHIRT"), (f"product_description{m}#1.value", "D"),
    (f"generic_keyword{m}#1.value", None), *[(f"bullet_point{m}#{i}.value", None) for i in range(1, 6)],
    (f"main_product_image_locator{m}#1.media_location", None), (f"brand{m}#1.value", "B"),
]
for column, (header, value) in enumerate(cells, 1):
    sheet.cell(2, column).value = header.split("[")[0]
    sheet.cell(3, column).value = header
    sheet.cell(4, column).value = value
themes = DataValidation(type="list", formula1='"STYLE,SIZE,COLOR,SIZE_NAME (Deprecated: Do Not Use)"', showErrorMessage=True)
sheet.add_data_validation(themes)
themes.add("D4:D100")
workbook.save(sys.argv[1])
`, template);

    const scan = JSON.parse(run(automationScript, "scan_required_fields", template)) as { variation_themes: string[] };
    assert.deepEqual(scan.variation_themes, ["COLOR", "SIZE"], "bỏ kiểu đã ngừng dùng và kiểu không có cột để điền");

    const child = (sku: string, parent: string) =>
      [sku, "Child", parent, "COLOR", `Title ${sku}`, "Large", "19.99", "Multicolor", sku, `https://x/${sku}.jpg`, "14.99", "Style", ""];
    const parent = (sku: string, first: string) =>
      [sku, "Parent", "", "COLOR", `Title ${first}`, "Large", "19.99", "Multicolor", sku, `https://x/${first}.jpg`, "", "Style_MAIN", ""];
    const ts = "TSTT1221VT06C_MAIN";
    assert.deepEqual(fill("COLOR").slice(0, 5), [
      parent(ts, "TSTT1221VT06C"), child("TSTT1221VT06C", ts), child("TSTT1221VT07C", ts),
      ["HOTT1221VT01C", "", "", "", "Title HOTT1221VT01C", "Large", "19.99", "Multicolor", "Red", "", "14.99", "Style", ""],
      Array(13).fill(""),
    ], "bộ có parent lấy nội dung của SKU nhỏ nhất, thẻ đứng một mình là listing lẻ");
    assert.deepEqual(fill("COLOR", ["TSTT1221VT07C", "TSTT1221VT06C"], "JGJUFKHGHG").slice(0, 3), [
      child("TSTT1221VT06C", "JGJUFKHGHG"), child("TSTT1221VT07C", "JGJUFKHGHG"), Array(13).fill(""),
    ], "gắn vào parent có sẵn thì không tạo dòng parent");
    const bySize = fill("SIZE", ["TSTT1221VT07C"]);
    assert.deepEqual([bySize[1][5], bySize[1][8], bySize[1][12]], ["", "TSTT1221VT07C", "solid"], "size không có trên thẻ thì để ô vàng, color của SKU con vẫn điền bằng SKU");
    const single = fill("");
    assert.deepEqual(single[0].slice(0, 6), ["TSTT1221VT07C", "", "", "", "Title TSTT1221VT07C", "Large"]);
    assert.deepEqual([single[0][8], single[0][9], single[3][0]], ["Red", "", ""], "không bật biến thể thì mỗi SKU một dòng");
    assert.throws(() => fill("STYLE"), /không hỗ trợ kiểu biến thể/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("apparel made outside the US gets Import Designation filled on child rows", () => {
  const directory = mkdtempSync(join(tmpdir(), "import-designation-test-"));
  const template = join(directory, "shirt.xlsx");
  const payload = join(directory, "payload.json");
  const output = join(directory, "output.xlsx");
  const run = (...args: string[]) => execFileSync("python3", args, { encoding: "utf8", stdio: "pipe" });
  const fill = (country: string, designation = "", options = "Imported,Made in the USA") => {
    run("-c", String.raw`
import sys
from openpyxl import Workbook
from openpyxl.worksheet.datavalidation import DataValidation

path, country, designation, options = sys.argv[1:]
workbook = Workbook()
sheet = workbook.active
sheet.title = "Template"
sheet["A1"] = "settings=attributeRow=3&labelRow=2&dataRow=4&contributorId=amzn1.cr.o.SHOPA&ptds=U0hJUlQ%3D"
m = "[marketplace_id=ATVPDKIKX0DER]"
cells = [
    ("contribution_sku#1.value", "STANDALONE_TEMPLATE"), (f"parentage_level{m}#1.value", None),
    (f"import_designation{m}#1.value", designation or None), (f"country_of_origin{m}#1.value", country or None),
    (f"child_parent_sku_relationship{m}#1.parent_sku", None), ("variation_theme#1.name", None),
    (f"color{m}#1.value", "Red"), ("product_type#1.value", "SHIRT"),
    (f"item_name{m}#1.value", "T"), (f"product_description{m}#1.value", "D"), (f"generic_keyword{m}#1.value", None),
    *[(f"bullet_point{m}#{i}.value", None) for i in range(1, 6)],
    (f"main_product_image_locator{m}#1.media_location", None), (f"brand{m}#1.value", "B"),
]
for column, (header, value) in enumerate(cells, 1):
    sheet.cell(2, column).value = header.split("[")[0]
    sheet.cell(3, column).value = header
    sheet.cell(4, column).value = value
if options:
    validation = DataValidation(type="list", formula1=f'"{options}"')
    sheet.add_data_validation(validation)
    validation.add("C4:C100")
workbook.save(path)
`, template, country, designation, options);
    const items = ["TSTT1221VT01C", "TSTT1221VT02C"].map((sku) => ({
      sku, new_parent_sku: newVariationParentSku(sku, ["TSTT1221VT01C", "TSTT1221VT02C"]), in_variation_set: true, brand: "B", image_urls: [],
      listing: { title: "T", description: "D", bullet_points: ["1", "2", "3", "4", "5"], backend_search_terms: "k" },
    }));
    writeFileSync(payload, JSON.stringify({ items: arrangeVariationItems(items), variation: { theme: "COLOR" } }));
    run(automationScript, "fill", template, payload, output);
    return JSON.parse(run("-c", String.raw`
import json, sys
from openpyxl import load_workbook
sheet = load_workbook(sys.argv[1])["Template"]
print(json.dumps([[sheet.cell(row, column).value or "" for column in (2, 3)] for row in range(4, 7)]))
`, output)) as string[][];
  };
  try {
    assert.deepEqual(fill("Vietnam"), [["Parent", ""], ["Child", "Imported"], ["Child", "Imported"]]);
    assert.deepEqual(fill("United States").map((row) => row[1]), ["", "", ""], "hàng Mỹ để người bán tự khai");
    assert.deepEqual(fill("").map((row) => row[1]), ["", "", ""], "chưa khai xuất xứ thì không đoán");
    assert.equal(fill("Vietnam", "Made in the USA or Imported")[1][1], "Made in the USA or Imported", "giữ giá trị đã chọn trên template");
    assert.equal(fill("Vietnam", "", "")[1][1], "", "loại hàng không dùng ô này thì bỏ qua");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("variation sets follow the FBM SKU convention", () => {
  assert.equal(skuVariationPrefix("TSTT1221VT06C"), "TSTT1221VT");
  assert.equal(skuVariationPrefix("Aott0625f03c"), "AOTT0625F");
  assert.equal(skuVariationPrefix("DCTT04286709C"), "DCTT042867", "mã ngách kết thúc bằng số");
  assert.equal(skuVariationPrefix("TSTT04256B010C"), skuVariationPrefix("TSTT04256B012C"));
  const batch = ["TSTT1221VT10C", "TSTT1221VT02C", "TSTT1221VT01C", "HOTT1221VT01C"];
  assert.equal(newVariationParentSku("TSTT1221VT10C", batch), "TSTT1221VT01C_MAIN");
  assert.equal(newVariationParentSku("TSTT1221VT12C", ["TSTT1221VT12C", "TSTT1221VT11C"]), "TSTT1221VT11C_MAIN", "làm thêm sau không trùng parent cũ");
  assert.equal(arrangeVariationItems([{ sku: "TSTT1221VT05C", in_variation_set: true }])[0].parent_sku, "TSTT1221VT_MAIN", "listing cũ giữ parent đã up");
  const mixed = ["TUMBLER20OZ", "HHHHH", "TUMBLER14OZ"];
  const mergedParent = mergedVariationParentSku(mixed);
  assert.equal(mergedParent, "HHHHH_MAIN");
  assert.equal(mergedVariationParentSku(["HHHHH"]), undefined, "một thẻ thì là listing lẻ");
  assert.deepEqual(
    arrangeVariationItems(mixed.map((sku) => ({ sku, in_variation_set: true, new_parent_sku: mergedParent })))
      .map((item) => [item.sku, item.parent_sku, item.creates_parent]),
    [["HHHHH", "HHHHH_MAIN", true], ["TUMBLER14OZ", "HHHHH_MAIN", true], ["TUMBLER20OZ", "HHHHH_MAIN", true]],
    "Gộp chung: SKU khác bộ vẫn chung một parent mới",
  );
  assert.equal(skuVariationPrefix("LOGO"), "LOGO", "SKU không theo quy ước thì đứng một mình");
});
