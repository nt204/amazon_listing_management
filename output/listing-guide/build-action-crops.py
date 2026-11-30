import json
import subprocess
import sys
from pathlib import Path

from PIL import Image

annotator = Path(__file__).with_name("annotate.py")
dialogs = {
    "config-board": (690, 345),
    "config-lists": (690, 410),
    "brand-form": (690, 445),
    "template-form": (870, 535),
    "history-downloads": (940, 440),
    "preset-form": (690, 435),
    "upload-form": (750, 490),
    "queue-download": (740, 490),
}
for root in map(Path, sys.argv[1:]):
    for capture in sorted(root.glob("*/overview-dom.json")):
        folder = capture.parent
        subprocess.run([sys.executable, str(annotator), str(folder)], check=True)
        manifest = json.loads((folder / "manifest.json").read_text())
        specs = json.loads(capture.read_text())
        assert [box["number"] for box in manifest["boxes"]] == list(range(1, len(manifest["boxes"]) + 1))
        assert all((folder / "verify" / f"box_{box['number']}.png").is_file() for box in manifest["boxes"])
        margins = specs["crop"]
        image = Image.open(folder / manifest["image"])
        boxes = [box[key] for box in manifest["boxes"] for key in ("box", "badge")]
        rect = (
            max(0, min(r[0] for r in boxes) - margins.get("left", 30)),
            max(0, min(r[1] for r in boxes) - margins.get("top", 30)),
            min(image.width, max(r[2] for r in boxes) + margins.get("right", 30)),
            min(image.height, max(r[3] for r in boxes) + margins.get("bottom", 30)),
        )
        name = folder.name
        if name in dialogs:
            width, height = dialogs[name]
            center_x = image.width // 2
            center_y = image.height // 2
            rect = (
                max(0, min(rect[0], center_x - width // 2)),
                max(0, min(rect[1], center_y - height // 2)),
                min(image.width, max(rect[2], center_x + width // 2)),
                min(image.height, max(rect[3], center_y + height // 2)),
            )
        else:
            # Retain the sidebar and neighbouring controls as landmarks.
            # Result rows farther down the viewport keep the whole width and
            # enough height to show their containing cards.
            y2 = max(box[3] for box in boxes)
            if name in {"preview", "batch-select", "queue-entry", "new-export", "sale-pick", "new-keyword"} and y2 > 325:
                top = max(0, min(box[1] for box in boxes) - 190)
                bottom = min(image.height, max(y2 + 200, top + 385))
            else:
                top = 0
                bottom = min(image.height, max(325, y2 + 90))
            if name == "download":
                bottom = min(image.height, 460)
            rect = (0, top, image.width, bottom)
        image.crop(rect).save(folder / "crop.png")
