import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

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
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
