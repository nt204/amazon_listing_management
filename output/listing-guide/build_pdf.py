import io
import json
from pathlib import Path

import fitz
from PIL import Image, ImageChops

root = Path(__file__).parent
docs = root.parent.parent / "docs"
manifest = json.loads((root / "manifest.json").read_text())
assert sorted(box["number"] for box in manifest["boxes"]) == list(range(1, 8))
assert all((root / "verify" / f"box_{n}.png").exists() for n in range(1, 8))

with fitz.open(docs / "HUONG_DAN_LISTING.pdf") as original:
    old_image = Image.open(docs / "images/listing/01-tong-quan.png").convert("RGB")
    matching_xrefs = []
    for info in original[0].get_image_info(xrefs=True):
        embedded = Image.open(io.BytesIO(original.extract_image(info["xref"])["image"])).convert("RGB")
        if embedded.size == old_image.size and not ImageChops.difference(embedded, old_image).getbbox():
            matching_xrefs.append(info["xref"])
    assert len(matching_xrefs) == 1
    original[0].replace_image(matching_xrefs[0], filename=str(root / manifest["image"]))
    original.save(root / "HUONG_DAN_LISTING_KHUNG_RONG.pdf")

with fitz.open(root / "HUONG_DAN_LISTING_KHUNG_RONG.pdf") as pdf:
    assert len(pdf) == 3
    pdf[0].get_pixmap(matrix=fitz.Matrix(1.5, 1.5)).save(root / "page-1-verify.png")
