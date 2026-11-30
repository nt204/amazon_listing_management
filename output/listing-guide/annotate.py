import json
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

root = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent
capture = json.loads((root / "overview-dom.json").read_text())
image = Image.open(root / "overview-raw.png").convert("RGB")
draw = ImageDraw.Draw(image)
font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial Bold.ttf", 15)
red = "#c31723"
boxes = []
scale = capture["scale"]
for group in capture["groups"]:
    assert 1 <= len(group) <= 5
    for entry in group:
        rect = entry["rect"]
        x, y, w, h = [rect[name] * scale for name in ("x", "y", "width", "height")]
        padding = 3 * scale
        box = (
            math.floor(x - padding), math.floor(y - padding),
            math.ceil(x + w + padding), math.ceil(y + h + padding),
        )
        assert 0 <= box[0] < box[2] < image.width and 0 <= box[1] < box[3] < image.height
        boxes.append({**entry, "box": box})

badges = []
def intersects(a, b):
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]

for entry in sorted(boxes, key=lambda entry: entry["number"]):
    x1, y1, x2, y2 = entry["box"]
    draw.rounded_rectangle(entry["box"], radius=7, outline=red, width=3)
    badge = None
    positions = {
        "above-left": (x1 + 4, y1 - 25), "above-right": (x2 - 27, y1 - 25),
        "below-left": (x1 + 4, y2 + 3), "below-right": (x2 - 27, y2 + 3),
        "left": (x1 - 25, (y1 + y2 - 22) // 2),
        "right": (x2 + 3, (y1 + y2 - 22) // 2),
    }
    preferred = entry.get("badgeSide", "above-left")
    for x, y in [positions[preferred], *(pos for side, pos in positions.items() if side != preferred)]:
        candidate = (x, y, x + 22, y + 22)
        if 0 <= x and 0 <= y and x + 22 < image.width and y + 22 < image.height:
            if not any(intersects(candidate, other) for other in [*(b["box"] for b in boxes), *badges]):
                badge = candidate
                break
    assert badge is not None, f"No unobstructed badge for {entry['number']}"
    badges.append(badge)
    entry["badge"] = badge
    draw.ellipse(badge, fill=red)
    draw.text((badge[0] + 11, badge[1] + 11), str(entry["number"]), font=font, anchor="mm", fill="white")

verification = root / "verify"
verification.mkdir(exist_ok=True)
for entry in boxes:
    x1, y1, x2, y2 = entry["box"]
    a, b, c, d = entry["badge"]
    image.crop((max(0, min(x1, a) - 6), max(0, min(y1, b) - 6),
                min(image.width, max(x2, c) + 6), min(image.height, max(y2, d) + 6))).save(
        verification / f"box_{entry['number']}.png")

image.save(root / "01-tong-quan.png")
(root / "manifest.json").write_text(json.dumps({"image": "01-tong-quan.png", "boxes": boxes}, ensure_ascii=False, indent=2))
