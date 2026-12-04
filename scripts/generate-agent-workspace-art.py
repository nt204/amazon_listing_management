"""Draw the workspace raster assets. Run with Python 3 and Pillow."""
from pathlib import Path

from PIL import Image, ImageDraw

OUTPUT = Path(__file__).resolve().parents[1] / "public" / "agent-workspace"
INK = "#293b58"
# Clothing, shadow, hair, skin, silhouette, desk motif.
LOOKS = {
    "ledger": ("#55a995", "#328274", "#373458", "#e5a77d", "bun", "ledger"),
    "analyst": ("#507cc7", "#35528d", "#4e302d", "#c6855c", "part", "chart"),
    "autobid": ("#5c6bd0", "#454a99", "#263354", "#efb98e", "visor", "terminal"),
    "manualbid": ("#db9a51", "#aa653e", "#5c392e", "#d59a79", "crop", "sliders"),
    "negative": ("#bc657c", "#8a405c", "#422e4d", "#b97d63", "bob", "filter"),
    "salekw": ("#3fa59d", "#247774", "#59382c", "#e1a17b", "pony", "tag"),
    "newcamp": ("#4e8aba", "#356598", "#623b25", "#d08d62", "cap", "box"),
    "mockup": ("#ad78c8", "#794b98", "#693f56", "#f1b693", "waves", "swatch"),
    "listing": ("#e5846f", "#af524e", "#443451", "#d8936c", "long", "catalog"),
    "dashboard": ("#678caf", "#465d8a", "#54423d", "#ac7153", "glasses", "dashboard"),
    "general": ("#607bb5", "#3d5487", "#41364d", "#deb090", "part", "terminal"),
}


def canvas(w, h):
    image = Image.new("RGBA", (w, h))
    return image, ImageDraw.Draw(image)


def pixel_character(look, state, frame):
    main, shade, hair, skin, style, _ = look
    image, draw = canvas(48, 48)
    box, poly = draw.rectangle, draw.polygon
    head = -int(state == "done" and frame in (1, 2)) + int(state == "waiting" and frame == 2)
    # Legs and shoes use fixed contact points while the upper body moves.
    poly([(16, 31), (26, 31), (30, 36), (28, 43), (22, 43), (20, 39),
          (16, 41), (12, 39), (13, 34)], fill="#354e76", outline=INK)
    box((23, 40, 27, 42), "#4d6790")
    poly([(13, 39), (17, 40), (18, 43), (13, 44), (10, 43), (10, 41)], fill=INK)
    poly([(24, 42), (29, 43), (33, 45), (32, 46), (24, 46), (22, 45)], fill=INK)
    if style in ("pony", "long", "waves"):
        poly([(16, 10), (15, 16), (12, 20), (12, 25), (16, 27), (21, 23), (21, 12)], fill=hair)
        if style == "pony":
            box((11, 17, 15, 18), main)
    if style == "bun":
        poly([(15, 9), (13, 6), (14, 3), (19, 3), (21, 5), (20, 10)], fill=hair)
        box((15, 5, 17, 6), "#6c5274")
    poly([(17, 23), (22, 21), (28, 22), (32, 26), (31, 31), (29, 36),
          (22, 38), (15, 34), (14, 28)], fill=main, outline=INK)
    poly([(16, 28), (19, 29), (20, 33), (25, 35), (24, 37), (16, 34)], fill=shade)
    draw.line([(19, 26), (23, 30), (26, 27)], fill="#e7f4f7", width=2)
    box((23, 31, 24, 32), "#e7f4f7")
    box((24, 35, 27, 35), shade)
    box((22, 20 + head, 26, 25), skin)

    def face(points, color, outline=None):
        poly([(x, y + head) for x, y in points], fill=color, outline=outline)

    face([(17, 10), (21, 6), (28, 6), (33, 9), (34, 15), (36, 17), (34, 19),
          (33, 22), (29, 24), (23, 23), (18, 20), (16, 15)], skin, INK)
    face([(18, 13), (21, 13), (22, 19), (26, 22), (29, 23), (23, 22), (19, 20)], "#b47565")
    face([(15, 12), (17, 8), (21, 5), (28, 5), (31, 6), (34, 9), (34, 13),
          (31, 13), (28, 10), (25, 13), (22, 13), (21, 17), (18, 17), (17, 20), (15, 17)], hair)
    if style in ("bob", "long", "waves"):
        face([(16, 10), (20, 8), (20, 18), (17, 23), (14, 21), (14, 15)], hair)
        if style == "waves":
            face([(18, 9), (23, 6), (28, 6), (29, 8), (23, 8), (20, 11)], "#a47189")
    if style == "crop":
        face([(18, 8), (20, 6), (22, 7), (23, 5), (25, 6), (27, 4), (31, 6), (33, 9), (28, 9), (22, 12)], "#794938")
    if style in ("visor", "cap"):
        face([(16, 12), (17, 8), (20, 5), (29, 5), (33, 8), (34, 11), (40, 12), (37, 14), (29, 13), (24, 11)], shade, INK)
        face([(18, 9), (21, 6), (28, 6), (31, 9), (25, 9), (21, 11)], main)
        box((24, 7 + head, 26, 8 + head), "#d9eff3")
    box((29, 15 + head, 30, 15 + head + int(not (state == "idle" and frame == 3))), INK)
    box((32, 19 + head, 33, 19 + head), "#986062")
    if style in ("glasses", "bun"):
        draw.line([(24, 14 + head), (27, 14 + head), (27, 18 + head), (31, 18 + head),
                   (32, 14 + head), (35, 14 + head)], fill=INK)
        box((28, 15 + head, 29, 16 + head), "#d7f1f0")
    if style == "visor":
        draw.arc((17, 8 + head, 28, 20 + head), 102, 292, fill="#94d1e9", width=1)
        box((18, 15 + head, 21, 19 + head), "#7ea3da", outline=INK)
    if style in ("pony", "waves", "long"):
        box((21, 19 + head, 22, 20 + head), "#f4dc92")

    # Four poses per row. Keep the outline still during idle except for the blink.
    if state == "done" and frame:
        elbow, hand = (34, 22), (35, 16 if frame != 2 else 13)
    elif state == "typing":
        elbow, hand = (33, 31), (38 + frame % 2, 30 + frame % 2)
    elif state == "processing":
        elbow, hand = (33, 30), (39, 27 + frame % 2)
    elif state == "waiting":
        elbow, hand = (32, 33), (33, 24 + frame % 2)
    else:
        elbow, hand = (32, 33), (37, 32)
    draw.line([(28, 27), elbow, hand], fill=INK, width=6)
    draw.line([(28, 27), elbow], fill=main, width=4)
    draw.line([elbow, hand], fill=skin, width=3)
    draw.point(hand, "#f7c4a1")
    if state == "done" and frame in (1, 2, 3):
        x, y = 42, 9 - (frame % 2)
        draw.line([(x - 2, y), (x + 2, y)], fill="#40a58a")
        draw.line([(x, y - 2), (x, y + 2)], fill="#40a58a")
    return image


def station(look):
    main, shade, _, _, _, motif = look
    image, draw = canvas(124, 92)
    poly, box, line = draw.polygon, draw.rectangle, draw.line
    # Isometric floor and edge.
    poly([(2, 62), (62, 33), (122, 62), (122, 66), (62, 91), (2, 66)], "#a6bfdb")
    poly([(2, 62), (62, 33), (122, 62), (62, 87)], "#eaf4fc", "#b3cee6")
    for offset in range(1, 5):
        dx, dy = offset * 12, offset * 5
        line([(2 + dx, 62 - dy), (62 + dx, 87 - dy)], "#cadef1")
        line([(62 - dx, 33 + dy), (122 - dx, 62 + dy)], "#cadef1")
    poly([(15, 65), (62, 44), (104, 65), (60, 82)], "#d0e3f3")
    # Chair back, seat and wheels.
    poly([(29, 57), (45, 52), (51, 57), (51, 70), (43, 77), (30, 72)], "#4b6791", INK)
    poly([(28, 48), (39, 44), (45, 47), (44, 61), (37, 64), (28, 60)], "#7499ca", INK)
    line([(34, 50), (35, 58)], "#9bbbde", 2)
    line([(39, 71), (39, 76), (33, 77)], INK, 2)
    line([(39, 76), (45, 77)], INK, 2)
    # Pearl laminate, indigo side faces and a two-drawer pedestal.
    poly([(55, 54), (104, 31), (104, 51), (55, 75)], "#9db8d5", INK)
    poly([(34, 44), (55, 54), (55, 75), (34, 66)], "#d9e8f5", INK)
    poly([(31, 43), (82, 19), (108, 31), (108, 35), (56, 60), (31, 48)], "#9cb7d4", INK)
    poly([(31, 43), (82, 19), (108, 31), (56, 56)], "#fcfdff", INK)
    line([(34, 43), (56, 53), (104, 31)], "#d3e3f2")
    poly([(86, 47), (102, 40), (102, 55), (86, 63)], "#e1ecf7", INK)
    line([(87, 54), (101, 47)], "#9fb7ce")
    line([(93, 51), (96, 50)], "#5b799a")
    line([(93, 57), (96, 56)], "#5b799a")
    # Monitor rotated toward the agent. Screen glyphs identify the desk.
    poly([(62, 37), (75, 32), (87, 37), (74, 43)], "#7895b6", INK)
    box((73, 30, 76, 36), "#45668a")
    poly([(65, 14), (85, 6), (89, 9), (89, 28), (69, 36), (65, 33)], "#527299", INK)
    poly([(66, 14), (85, 7), (85, 26), (66, 34)], "#e3f5fc", INK)
    poly([(68, 16), (83, 10), (83, 24), (68, 30)], "#243e60")
    if motif in ("chart", "dashboard", "sliders"):
        for x, height in ((71, 4), (74, 8), (77, 5), (80, 12)):
            line([(x, 28 - (x - 71) // 2), (x, 28 - (x - 71) // 2 - height)], main, 2)
    elif motif == "filter":
        line([(70, 17), (81, 13), (77, 20), (77, 24)], "#f2adbb", 1)
        line([(70, 17), (75, 21), (75, 25)], "#f2adbb", 1)
    elif motif in ("swatch", "catalog", "box"):
        poly([(70, 20), (75, 17), (75, 25), (70, 27)], main)
        poly([(77, 17), (81, 15), (81, 21), (77, 23)], "#f2c998")
    else:
        for y, width in ((19, 9), (22, 5), (25, 10)):
            line([(70, y), (70 + width, y - width // 3)], "#8fceeb" if y != 22 else main)
    poly([(50, 43), (62, 38), (70, 42), (58, 48)], "#e6eff7", "#8faac5")
    for x in range(53, 66, 3):
        draw.point((x, 44 - (x - 53) // 3), "#607d9f")
    # Personalized prop in front of the monitor.
    if motif in ("ledger", "tag", "catalog", "swatch"):
        poly([(82, 42), (92, 37), (100, 41), (90, 46)], shade, INK)
        poly([(82, 39), (92, 34), (100, 38), (90, 43)], main, INK)
        line([(87, 40), (94, 37)], "#eef8ff")
    elif motif == "box":
        poly([(85, 35), (93, 31), (100, 35), (100, 41), (92, 45), (85, 41)], "#c29260", INK)
        poly([(85, 35), (93, 31), (100, 35), (92, 39)], "#eac399", INK)
        line([(90, 34), (97, 38)], "#fff1bf")
    else:
        box((94, 35, 99, 41), main, INK)
        box((95, 34, 98, 35), "#dcecf1")
        line([(99, 37), (101, 37), (101, 39), (99, 39)], shade)
    return image


def office_windows():
    image, draw = canvas(660, 92)
    box, poly, line = draw.rectangle, draw.polygon, draw.line
    box((0, 0, 659, 71), "#ecf6ff")
    box((0, 62, 659, 71), "#d6e7f8")
    line([(0, 61), (659, 61)], "#b8d5eb")
    for x, width in ((22, 130), (170, 130), (361, 130), (509, 130)):
        box((x, 10, x + width, 54), "#a9c5e1")
        box((x + 2, 11, x + width - 2, 50), "#f9fdff")
        box((x + 5, 14, x + width - 5, 47), "#b9ddf5")
        for offset, tall in ((9, 10), (18, 16), (29, 12), (48, 22), (59, 15), (82, 18), (97, 12), (111, 16)):
            box((x + offset, 47 - tall, x + offset + 7, 47), "#9cc5e4")
        poly([(x + 20, 14), (x + 38, 14), (x + 22, 47), (x + 8, 47)], "#d7effc")
        poly([(x + 70, 14), (x + 77, 14), (x + 63, 47), (x + 56, 47)], "#d7effc")
        box((x + 64, 12, x + 66, 49), "#f5fcff")
        box((x - 2, 51, x + width + 2, 54), "#c8ddf1")
    # Built-in cabinet and small plant at the center of the office.
    box((313, 34, 345, 69), "#8eafd0", INK)
    box((315, 34, 345, 64), "#edf7ff", "#6f96bc")
    line([(329, 35), (329, 63)], "#9ab9d7")
    box((326, 47, 327, 50), "#789dbd")
    box((332, 47, 333, 50), "#789dbd")
    poly([(322, 25), (334, 25), (331, 34), (325, 34)], "#a6c7de", "#648eaf")
    poly([(328, 25), (321, 22), (320, 17), (325, 18), (327, 22), (329, 13),
          (333, 12), (334, 17), (332, 21), (337, 18), (341, 19), (337, 24)], "#6ca799")
    for x in range(-24, 684, 24):
        poly([(x, 72), (x + 24, 72), (x + 38, 79), (x + 14, 79)], "#e1effb", "#d2e5f7")
        poly([(x + 14, 79), (x + 38, 79), (x + 52, 86), (x + 28, 86)], "#e9f4fd", "#d7e9f8")
    return image


OUTPUT.mkdir(parents=True, exist_ok=True)
for name, look in LOOKS.items():
    sheet, _ = canvas(192, 240)
    for row, state in enumerate(("idle", "waiting", "processing", "typing", "done")):
        for frame in range(4):
            sheet.paste(pixel_character(look, state, frame), (frame * 48, row * 48))
    sheet.save(OUTPUT / f"{name}-sprite.webp", lossless=True)
    station(look).save(OUTPUT / f"{name}-desk.webp", lossless=True)
office_windows().save(OUTPUT / "office.webp", lossless=True)
