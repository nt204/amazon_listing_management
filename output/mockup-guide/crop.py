import json
from pathlib import Path

from PIL import Image

root = Path(__file__).parent
for step, expected, extra_top, extra_bottom in [
    ("settings", [1, 2, 3, 4], 45, 100),
    ("run", [1, 2, 3], 75, 30),
]:
    folder = root / step
    manifest = json.loads((folder / "manifest.json").read_text())
    assert sorted(entry["number"] for entry in manifest["boxes"]) == expected
    assert all((folder / "verify" / f"box_{n}.png").exists() for n in expected)
    image = Image.open(folder / manifest["image"])
    rects = [entry[key] for entry in manifest["boxes"] for key in ("box", "badge")]
    left = max(0, min(rect[0] for rect in rects) - 28)
    right = min(image.width, max(rect[2] for rect in rects) + 28)
    top = max(0, min(rect[1] for rect in rects) - extra_top)
    bottom = min(image.height, max(rect[3] for rect in rects) + extra_bottom)
    image.crop((left, top, right, bottom)).save(folder / "crop.png")
