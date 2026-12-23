// Quy tắc rút từ prompt các phôi team đã chỉnh qua dùng thật (rút một lần ngày 23/12/2026, đã gộp ý trùng).
// Có bài học mới thì thêm một dòng ở đây; không cho AI tự thêm.

export const TEAM_MOCKUP_RULES = [
  "All blanks: treat the printed artwork as one locked flat texture. Never redraw, retype, recolor, simplify, move or resize any part of it.",
  "All blanks: lock the exact silhouette, proportions, edges, holes and thickness of Image 1. Never regularize or convert it into another object.",
  "All blanks: show exactly the number of products requested, no duplicate or miniature copies. State the count.",
  "Colour variants: read body, handle, lid, ribbon or interior colour from Image 1; never name a default colour.",
  "Main image: pure #FFFFFF, whole product visible and uncropped, no props, hands, text or badges, soft contact shadow only.",
  "Size infographic: use only supplied data, one unit, no conversion, measure the product body only, lines and labels outside the artwork, no extra measurements.",
  "Feature or detail image: never invent claims such as dishwasher safe, shatterproof, waterproof or coatings. Label only what is visible or supplied.",
  "Packaging: never invent a box, insert or accessory, and never imply that decorative wrapping is included.",
  "Lifestyle and gifting: tell the image model to read the artwork first and adapt people, props and setting to it. If the theme is unclear, use a neutral scene. Never hard-code a relationship, season or occasion.",
  "Lifestyle: do not recreate as real props the objects already illustrated in the artwork. Keep props few and never covering the print.",
  "People: state the exact number of people, correct hands and natural fingers. In gift scenes only the giver touches the product; fingers stay off the artwork.",
  "Scale: keep true real-world size next to hands and furniture.",
  "Macro: move the camera closer instead of enlarging the artwork, and show a real cropped section of the original print.",
  "Transparent glass or acrylic: colourless and clear, the new scene shows through unprinted areas, no white backing, haze or tint. Highlights stay on the edge.",
  "Flat printed products (glass, acrylic, metal, wood): the print stays flat, never embossed, engraved, layered or raised unless it truly is.",
  "Thin flat products: keep the face toward the camera, avoid steep side angles that distort the print.",
  "Wraparound drinkware: show only the part of the print visible from the camera, never compress the whole wrap onto the front. Keep the body profile (straight or tapered) as in Image 1.",
  "Drinkware: stand upright on its base with the print readable; no top-down view that hides the print.",
  "Two-sided or multi-part products: map each side or part explicitly, never swap, mirror or merge them.",
  "Hanging products: hang straight down from their own ribbon or cord, hands touch only the ribbon or cord.",
  "Added text: only where the image needs it (size, features, one short gift line), short, correctly spelled and clearly separate from the printed artwork.",
] as const;
