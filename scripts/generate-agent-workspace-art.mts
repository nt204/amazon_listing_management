/**
 * Cozy Isometric Pixel Art Office Asset Generator
 * Generates unified 2:1 dimetric pixel art assets for Agent Workspace:
 *  - public/agent-workspace/office-room.webp   (616x388 tighter isometric office diorama)
 *  - public/agent-workspace/desks-sheet.webp   (11x2 sprite atlas of bespoke desks, idle + active glow)
 *  - public/agent-workspace/char-<id>.webp     (6x9 animated character sprite sheets, 68x68 per frame)
 *  - public/agent-workspace/portrait-<id>.webp (64x64 crisp bust portraits for detail drawer)
 *  - public/agent-workspace/ambient-sheet.webp (6x1 steam/ambient sparkle sprite strip)
 *
 * Run: npx tsx scripts/generate-agent-workspace-art.mts
 */

import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUTPUT_DIR = path.join(ROOT, "public", "agent-workspace");

// ---------------------------------------------------------------------------
// Palette & Color Helpers (Warm Light Wood + Crisp Blue-White + Lush Greens + Warm Pastels)
// ---------------------------------------------------------------------------
type RGBA = [number, number, number, number];

function hexToRgba(hex: string, alpha = 255): RGBA {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const a = clean.length === 8 ? parseInt(clean.slice(6, 8), 16) : alpha;
  return [r, g, b, a];
}

function clamp(v: number, lo = 0, hi = 255): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function shiftColor(hex: string, dr: number, dg: number, db: number): string {
  const [r, g, b] = hexToRgba(hex);
  const toHex = (n: number) => clamp(Math.round(n)).toString(16).padStart(2, "0");
  return `#${toHex(r + dr)}${toHex(g + dg)}${toHex(b + db)}`;
}

// Primary warm-navy ink outline (high contrast, softer than pure black)
const INK = "#1f2b3f";
const INK_SOFT = "#334561";
const WOOD_INK = "#6e4626";
const LEAF_INK = "#194832";

// ---------------------------------------------------------------------------
// Crisp Pixel Buffer Engine
// ---------------------------------------------------------------------------
class PixelCanvas {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
  }

  px(x: number, y: number, color: string, alpha = 255): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return;
    const [r, g, b, aRaw] = hexToRgba(color, alpha);
    const a = alpha === 255 ? aRaw : Math.round((aRaw * alpha) / 255);
    if (a <= 0) return;
    const idx = (iy * this.width + ix) * 4;
    if (a === 255 || this.data[idx + 3] === 0) {
      this.data[idx] = r;
      this.data[idx + 1] = g;
      this.data[idx + 2] = b;
      this.data[idx + 3] = a;
      return;
    }
    const srcA = a / 255;
    const dstA = this.data[idx + 3] / 255;
    const outA = srcA + dstA * (1 - srcA);
    this.data[idx] = Math.round((r * srcA + this.data[idx] * dstA * (1 - srcA)) / outA);
    this.data[idx + 1] = Math.round((g * srcA + this.data[idx + 1] * dstA * (1 - srcA)) / outA);
    this.data[idx + 2] = Math.round((b * srcA + this.data[idx + 2] * dstA * (1 - srcA)) / outA);
    this.data[idx + 3] = Math.round(outA * 255);
  }

  alphaAt(x: number, y: number): number {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return 0;
    return this.data[(iy * this.width + ix) * 4 + 3];
  }

  rect(x: number, y: number, w: number, h: number, fill: string, alpha = 255): void {
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    const x1 = Math.round(x + w);
    const y1 = Math.round(y + h);
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.px(px, py, fill, alpha);
      }
    }
  }

  rectOutline(x: number, y: number, w: number, h: number, stroke: string, alpha = 255): void {
    this.rect(x, y, w, 1, stroke, alpha);
    this.rect(x, y + h - 1, w, 1, stroke, alpha);
    this.rect(x, y, 1, h, stroke, alpha);
    this.rect(x + w - 1, y, 1, h, stroke, alpha);
  }

  line(x0: number, y0: number, x1: number, y1: number, color: string, alpha = 255): void {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx - dy;
    while (true) {
      this.px(ix0, iy0, color, alpha);
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        ix0 += sx;
      }
      if (e2 < dx) {
        err += dx;
        iy0 += sy;
      }
    }
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, fill: string, alpha = 255): void {
    const minX = Math.floor(cx - rx);
    const maxX = Math.ceil(cx + rx);
    const minY = Math.floor(cy - ry);
    const maxY = Math.ceil(cy + ry);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const nx = (x - cx) / rx;
        const ny = (y - cy) / ry;
        if (nx * nx + ny * ny <= 1.0) {
          this.px(x, y, fill, alpha);
        }
      }
    }
  }

  poly(points: Array<[number, number]>, fill: string, alpha = 255, outline?: string): void {
    if (points.length < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of points) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const yStart = Math.max(0, Math.floor(minY));
    const yEnd = Math.min(this.height - 1, Math.ceil(maxY));

    for (let y = yStart; y <= yEnd; y++) {
      const scanY = y + 0.5;
      const nodes: number[] = [];
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i];
        const [xj, yj] = points[j];
        if ((yi < scanY && yj >= scanY) || (yj < scanY && yi >= scanY)) {
          nodes.push(xi + ((scanY - yi) / (yj - yi)) * (xj - xi));
        }
      }
      nodes.sort((a, b) => a - b);
      for (let i = 0; i < nodes.length - 1; i += 2) {
        const x0 = Math.max(0, Math.ceil(nodes[i] - 0.5));
        const x1 = Math.min(this.width - 1, Math.floor(nodes[i + 1] - 0.5));
        for (let x = x0; x <= x1; x++) {
          this.px(x, y, fill, alpha);
        }
      }
    }
    if (outline) {
      for (let i = 0; i < points.length; i++) {
        const [x0, y0] = points[i];
        const [x1, y1] = points[(i + 1) % points.length];
        this.line(x0, y0, x1, y1, outline, alpha);
      }
    }
  }

  blit(src: PixelCanvas, dx: number, dy: number): void {
    const ox = Math.round(dx);
    const oy = Math.round(dy);
    for (let y = 0; y < src.height; y++) {
      const ty = oy + y;
      if (ty < 0 || ty >= this.height) continue;
      for (let x = 0; x < src.width; x++) {
        const tx = ox + x;
        if (tx < 0 || tx >= this.width) continue;
        const sIdx = (y * src.width + x) * 4;
        const sa = src.data[sIdx + 3];
        if (sa === 0) continue;
        const dIdx = (ty * this.width + tx) * 4;
        if (sa === 255 || this.data[dIdx + 3] === 0) {
          this.data[dIdx] = src.data[sIdx];
          this.data[dIdx + 1] = src.data[sIdx + 1];
          this.data[dIdx + 2] = src.data[sIdx + 2];
          this.data[dIdx + 3] = sa;
        } else {
          const a = sa / 255;
          const da = this.data[dIdx + 3] / 255;
          const outA = a + da * (1 - a);
          this.data[dIdx] = Math.round((src.data[sIdx] * a + this.data[dIdx] * da * (1 - a)) / outA);
          this.data[dIdx + 1] = Math.round((src.data[sIdx + 1] * a + this.data[dIdx + 1] * da * (1 - a)) / outA);
          this.data[dIdx + 2] = Math.round((src.data[sIdx + 2] * a + this.data[dIdx + 2] * da * (1 - a)) / outA);
          this.data[dIdx + 3] = Math.round(outA * 255);
        }
      }
    }
  }

  /** Add crisp 1px outer silhouette outline around opaque sprite pixels */
  addOutline(outlineColor: string, minAlpha = 200): void {
    const toStroke: Array<[number, number]> = [];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.alphaAt(x, y) >= minAlpha) continue;
        if (
          this.alphaAt(x - 1, y) >= minAlpha ||
          this.alphaAt(x + 1, y) >= minAlpha ||
          this.alphaAt(x, y - 1) >= minAlpha ||
          this.alphaAt(x, y + 1) >= minAlpha
        ) {
          toStroke.push([x, y]);
        }
      }
    }
    for (const [x, y] of toStroke) {
      this.px(x, y, outlineColor, 255);
    }
  }

  async saveWebp(filePath: string): Promise<void> {
    await sharp(Buffer.from(this.data), {
      raw: { width: this.width, height: this.height, channels: 4 },
    })
      .webp({ lossless: true, effort: 6 })
      .toFile(filePath);
  }

  async savePng(filePath: string): Promise<void> {
    await sharp(Buffer.from(this.data), {
      raw: { width: this.width, height: this.height, channels: 4 },
    })
      .png({ compressionLevel: 9 })
      .toFile(filePath);
  }
}

// ---------------------------------------------------------------------------
// True 2:1 Dimetric Isometric Projection Helpers
// ---------------------------------------------------------------------------
// +gx moves down-right (+2, +1), +gy moves down-left (-2, +1), +gz moves up (0, -1)
function iso(ox: number, oy: number, gx: number, gy: number, gz = 0): [number, number] {
  return [Math.round(ox + (gx - gy) * 2), Math.round(oy + (gx + gy) - gz)];
}

function isoQuad(
  c: PixelCanvas,
  ox: number,
  oy: number,
  pts: Array<[number, number, number]>,
  fill: string,
  alpha = 255,
  outline?: string,
): void {
  c.poly(
    pts.map(([x, y, z]) => iso(ox, oy, x, y, z)),
    fill,
    alpha,
    outline,
  );
}

interface IsoBoxStyle {
  top: string;
  left: string; // +gy face (down-left, warmer/lit)
  right: string; // +gx face (down-right, shaded)
  outline?: string;
  bevel?: string;
  alpha?: number;
}

function isoBox(
  c: PixelCanvas,
  ox: number,
  oy: number,
  gx: number,
  gy: number,
  gz: number,
  w: number, // size along gx
  d: number, // size along gy
  h: number, // height along gz
  s: IsoBoxStyle,
): void {
  const a = s.alpha ?? 255;
  // Left-front face (+gy = gy + d)
  isoQuad(
    c,
    ox,
    oy,
    [
      [gx, gy + d, gz],
      [gx + w, gy + d, gz],
      [gx + w, gy + d, gz + h],
      [gx, gy + d, gz + h],
    ],
    s.left,
    a,
  );
  // Right-front face (+gx = gx + w)
  isoQuad(
    c,
    ox,
    oy,
    [
      [gx + w, gy, gz],
      [gx + w, gy + d, gz],
      [gx + w, gy + d, gz + h],
      [gx + w, gy, gz + h],
    ],
    s.right,
    a,
  );
  // Top face (+gz = gz + h)
  isoQuad(
    c,
    ox,
    oy,
    [
      [gx, gy, gz + h],
      [gx + w, gy, gz + h],
      [gx + w, gy + d, gz + h],
      [gx, gy + d, gz + h],
    ],
    s.top,
    a,
  );

  if (s.bevel) {
    const pLeft = iso(ox, oy, gx, gy + d, gz + h);
    const pFront = iso(ox, oy, gx + w, gy + d, gz + h);
    const pRight = iso(ox, oy, gx + w, gy, gz + h);
    c.line(pLeft[0], pLeft[1], pFront[0], pFront[1], s.bevel, a);
    c.line(pFront[0], pFront[1], pRight[0], pRight[1], s.bevel, a);
  }

  if (s.outline) {
    const p001 = iso(ox, oy, gx, gy, gz + h);
    const p101 = iso(ox, oy, gx + w, gy, gz + h);
    const p111 = iso(ox, oy, gx + w, gy + d, gz + h);
    const p011 = iso(ox, oy, gx, gy + d, gz + h);
    const p100 = iso(ox, oy, gx + w, gy, gz);
    const p110 = iso(ox, oy, gx + w, gy + d, gz);
    const p010 = iso(ox, oy, gx, gy + d, gz);
    // Outer silhouette
    c.line(p001[0], p001[1], p101[0], p101[1], s.outline, a);
    c.line(p001[0], p001[1], p011[0], p011[1], s.outline, a);
    c.line(p011[0], p011[1], p010[0], p010[1], s.outline, a);
    c.line(p101[0], p101[1], p100[0], p100[1], s.outline, a);
    c.line(p010[0], p010[1], p110[0], p110[1], s.outline, a);
    c.line(p110[0], p110[1], p100[0], p100[1], s.outline, a);
    // Crisp interior front seam (subtle)
    const innerCol = shiftColor(s.right, -22, -20, -14);
    c.line(p111[0], p111[1], p110[0], p110[1], innerCol, Math.round(a * 0.8));
  }
}

function isoShadow(
  c: PixelCanvas,
  ox: number,
  oy: number,
  gx: number,
  gy: number,
  w: number,
  d: number,
  alpha = 46,
): void {
  isoQuad(
    c,
    ox,
    oy,
    [
      [gx, gy, 0],
      [gx + w, gy, 0],
      [gx + w, gy + d, 0],
      [gx, gy + d, 0],
    ],
    "#2d3e57",
    alpha,
  );
}

// ---------------------------------------------------------------------------
// Potted Plant Pixel Art Primitives (Lush 4-tone Botanical Greens)
// ---------------------------------------------------------------------------
function drawPottedPlant(
  c: PixelCanvas,
  cx: number,
  baseY: number,
  variant: "monstera" | "fig" | "snake" | "fern" | "mini",
  potStyle: "terracotta" | "ceramic" | "sage" = "terracotta",
): void {
  const potPal =
    potStyle === "terracotta"
      ? { rim: "#df8361", body: "#c66544", shade: "#98442a", ink: "#612c1c" }
      : potStyle === "sage"
        ? { rim: "#a9cbb7", body: "#7fa890", shade: "#5c836c", ink: "#355141" }
        : { rim: "#ffffff", body: "#e3ecf5", shade: "#b8cadc", ink: "#4c6682" };

  // Contact shadow
  const sw = variant === "mini" ? 4 : variant === "fern" ? 7 : 10;
  c.ellipse(cx, baseY + 1, sw, Math.max(2, Math.round(sw * 0.45)), "#283952", 52);

  if (variant === "mini") {
    c.rect(cx - 2, baseY - 4, 5, 5, potPal.body);
    c.rect(cx + 1, baseY - 4, 2, 5, potPal.shade);
    c.rect(cx - 3, baseY - 5, 7, 2, potPal.rim);
    c.rectOutline(cx - 3, baseY - 5, 7, 2, potPal.ink);
    // Cute succulent rosette
    c.ellipse(cx, baseY - 7, 3, 2, "#2f8556");
    c.px(cx - 2, baseY - 8, "#56b575");
    c.px(cx + 2, baseY - 8, "#56b575");
    c.px(cx, baseY - 9, "#89db8f");
    c.px(cx - 1, baseY - 7, "#89db8f");
    return;
  }

  // Pot body (tapered isometric cylinder)
  const potW = variant === "fern" ? 10 : 13;
  const potH = variant === "fern" ? 9 : 12;
  const half = Math.floor(potW / 2);
  c.poly(
    [
      [cx - half, baseY - potH],
      [cx + half, baseY - potH],
      [cx + half - 2, baseY],
      [cx - half + 2, baseY],
    ],
    potPal.body,
    255,
    potPal.ink,
  );
  c.poly(
    [
      [cx + 1, baseY - potH + 1],
      [cx + half - 1, baseY - potH + 1],
      [cx + half - 2, baseY - 1],
      [cx + 1, baseY - 1],
    ],
    potPal.shade,
  );
  // Pot rim + soil
  c.ellipse(cx, baseY - potH, half + 1, 3, potPal.rim);
  c.ellipse(cx, baseY - potH, half - 1, 2, "#593e2e");
  c.line(cx - half - 1, baseY - potH + 1, cx + half + 1, baseY - potH + 1, potPal.ink);

  const topY = baseY - potH - 1;

  if (variant === "snake") {
    // Tall upright sword leaves with pale lime edging
    const blades: Array<[number, number, number]> = [
      [-4, 18, -1],
      [-1, 23, 0],
      [2, 21, 1],
      [4, 15, 2],
      [-2, 14, -2],
    ];
    for (const [bx, bh, lean] of blades) {
      c.poly(
        [
          [cx + bx - 1, topY],
          [cx + bx + 1, topY],
          [cx + bx + lean, topY - bh],
        ],
        "#256f49",
        255,
        LEAF_INK,
      );
      c.line(cx + bx, topY - 2, cx + bx + lean, topY - bh + 2, "#6cc47a");
      c.px(cx + bx + lean, topY - bh + 1, "#b4e89c");
    }
    return;
  }

  if (variant === "fern") {
    // Fluffy hanging bush
    const puffs: Array<[number, number, number, number, string]> = [
      [0, -8, 9, 6, "#1f613f"],
      [-5, -5, 6, 4, "#2d8252"],
      [5, -5, 6, 4, "#256f46"],
      [0, -11, 7, 5, "#3fa163"],
      [-4, -10, 4, 3, "#67c47a"],
      [3, -12, 4, 3, "#8ad98d"],
    ];
    for (const [dx, dy, rx, ry, col] of puffs) {
      c.ellipse(cx + dx, topY + dy, rx, ry, col);
    }
    // Crisp foliage highlights
    for (const [dx, dy] of [
      [-6, -7],
      [-2, -13],
      [2, -14],
      [6, -7],
      [0, -9],
    ]) {
      c.px(cx + dx, topY + dy, "#b7eb9d");
    }
    return;
  }

  if (variant === "fig") {
    // Tall woody trunk + lush broad leaves
    c.line(cx, topY, cx, topY - 24, "#6f492e");
    c.line(cx + 1, topY, cx + 1, topY - 22, "#52341f");
    const leaves: Array<[number, number, number, number, string]> = [
      [-6, -15, 5, 4, "#1f6241"],
      [6, -14, 5, 4, "#1b5538"],
      [-8, -22, 6, 4, "#2c8051"],
      [7, -21, 6, 4, "#257046"],
      [0, -20, 6, 5, "#3a9a5e"],
      [-3, -27, 5, 4, "#4db36c"],
      [4, -27, 5, 4, "#3b985d"],
      [0, -31, 5, 4, "#77cf80"],
    ];
    for (const [dx, dy, rx, ry, col] of leaves) {
      c.ellipse(cx + dx, topY + dy, rx, ry, LEAF_INK);
      c.ellipse(cx + dx, topY + dy, rx - 1, ry - 1, col);
      c.px(cx + dx - 1, topY + dy - 1, "#a6e296");
    }
    return;
  }

  // Monstera deliciosa: broad iconic leaves fanning out
  const stems: Array<[number, number, number, number, string]> = [
    [-9, -11, 6, 5, "#236c45"],
    [9, -10, 6, 5, "#1d5b3b"],
    [-6, -19, 6, 5, "#36945a"],
    [7, -18, 6, 5, "#2b7f4d"],
    [0, -23, 7, 5, "#4ab06b"],
    [-1, -13, 6, 4, "#2f8652"],
  ];
  for (const [dx, dy] of stems) {
    c.line(cx, topY, cx + dx, topY + dy + 2, "#245c3c");
  }
  for (const [dx, dy, rx, ry, col] of stems) {
    c.ellipse(cx + dx, topY + dy, rx + 1, ry + 1, LEAF_INK);
    c.ellipse(cx + dx, topY + dy, rx, ry, col);
    // Sunlit top-left crescent + iconic split fenestration pixel
    c.ellipse(cx + dx - 1, topY + dy - 1, Math.max(2, rx - 2), Math.max(1, ry - 2), "#73cc7e");
    c.px(cx + dx - 2, topY + dy - 2, "#b5e79c");
    c.px(cx + dx + 2, topY + dy, LEAF_INK);
  }
}

// ---------------------------------------------------------------------------
// Unified Isometric Office Room Diorama (616 x 388 — tighter camera, less empty floor)
// ---------------------------------------------------------------------------
export const STAGE_W = 616;
export const STAGE_H = 388;
export const ROOM_OX = 308;
export const ROOM_OY = 94;
export const ROOM_SIZE = 140;
const WALL_H = 78;
const WALL_T = 6;
const SLAB_H = 13;

function buildOfficeRoom(): PixelCanvas {
  const c = new PixelCanvas(STAGE_W, STAGE_H);
  const ox = ROOM_OX;
  const oy = ROOM_OY;
  const S = ROOM_SIZE;

  // 1. Soft atmospheric ambient drop shadow underneath the isometric diorama slab
  isoQuad(
    c,
    ox,
    oy + 19,
    [
      [2, 2, 0],
      [S + 2, 2, 0],
      [S + 2, S + 2, 0],
      [2, S + 2, 0],
    ],
    "#1c2f4a",
    22,
  );
  isoQuad(
    c,
    ox,
    oy + 15,
    [
      [1, 1, 0],
      [S + 1, 1, 0],
      [S + 1, S + 1, 0],
      [1, S + 1, 0],
    ],
    "#1c2f4a",
    34,
  );

  // 2. Cutaway Floor Slab (solid miniature diorama base)
  // Left front slab face (warm oak edge + deep navy plinth trim)
  isoQuad(
    c,
    ox,
    oy,
    [
      [0, S, 0],
      [S, S, 0],
      [S, S, -5],
      [0, S, -5],
    ],
    "#c99762",
  );
  isoQuad(
    c,
    ox,
    oy,
    [
      [0, S, -5],
      [S, S, -5],
      [S, S, -SLAB_H],
      [0, S, -SLAB_H],
    ],
    "#365073",
  );
  // Right front slab face (shaded walnut + dark navy plinth)
  isoQuad(
    c,
    ox,
    oy,
    [
      [S, 0, 0],
      [S, S, 0],
      [S, S, -5],
      [S, 0, -5],
    ],
    "#ab7a4a",
  );
  isoQuad(
    c,
    ox,
    oy,
    [
      [S, 0, -5],
      [S, S, -5],
      [S, S, -SLAB_H],
      [S, 0, -SLAB_H],
    ],
    "#243854",
  );

  // 3. Honey-Oak Hardwood Floor Planks
  isoQuad(
    c,
    ox,
    oy,
    [
      [0, 0, 0],
      [S, 0, 0],
      [S, S, 0],
      [0, S, 0],
    ],
    "#e5be89",
  );
  const woodShades = ["#ebca98", "#e4be86", "#ddb277", "#e8c490", "#d8ab6f"];
  const plankW = 6;
  for (let py = 0; py < S; py += plankW) {
    const h = Math.min(plankW, S - py);
    const offset = ((py / plankW) * 19) % 34;
    let px = 0;
    let seg = 0;
    while (px < S) {
      const len = seg === 0 ? Math.min(34 - offset + 12, S - px) : Math.min(32 + ((py + seg * 7) % 14), S - px);
      const shade = woodShades[(Math.floor(py / plankW) * 3 + seg * 2) % woodShades.length];
      isoQuad(
        c,
        ox,
        oy,
        [
          [px, py, 0],
          [px + len, py, 0],
          [px + len, py + h, 0],
          [px, py + h, 0],
        ],
        shade,
      );
      // Plank end joint seam
      if (px + len < S) {
        const a = iso(ox, oy, px + len, py, 0);
        const b = iso(ox, oy, px + len, py + h, 0);
        c.line(a[0], a[1], b[0], b[1], "#c4945c", 145);
      }
      px += len;
      seg++;
    }
    // Horizontal plank groove
    const pStart = iso(ox, oy, 0, py, 0);
    const pEnd = iso(ox, oy, S, py, 0);
    c.line(pStart[0], pStart[1], pEnd[0], pEnd[1], "#be8d55", 130);
  }

  // Crisp front wood edge highlight
  const fL = iso(ox, oy, 0, S, 0);
  const fB = iso(ox, oy, S, S, 0);
  const fR = iso(ox, oy, S, 0, 0);
  c.line(fL[0], fL[1], fB[0], fB[1], "#f6dfb8", 220);
  c.line(fB[0], fB[1], fR[0], fR[1], "#e4be8b", 200);

  // 4. Woven Zone Area Rugs (distinct cozy zones!)
  const drawRug = (
    gx: number,
    gy: number,
    w: number,
    d: number,
    base: string,
    inner: string,
    border: string,
    accent: string,
  ) => {
    // Subtle rug shadow
    isoShadow(c, ox, oy, gx + 1, gy + 1, w, d, 28);
    // Fringe ticks along gx edges
    for (let fy = gy + 2; fy < gy + d - 1; fy += 3) {
      const p1 = iso(ox, oy, gx - 2, fy, 0);
      const p2 = iso(ox, oy, gx, fy, 0);
      c.line(p1[0], p1[1], p2[0], p2[1], "#f6f2e8", 210);
      const p3 = iso(ox, oy, gx + w, fy, 0);
      const p4 = iso(ox, oy, gx + w + 2, fy, 0);
      c.line(p3[0], p3[1], p4[0], p4[1], "#f6f2e8", 210);
    }
    // Outer rug mat
    isoQuad(
      c,
      ox,
      oy,
      [
        [gx, gy, 0],
        [gx + w, gy, 0],
        [gx + w, gy + d, 0],
        [gx, gy + d, 0],
      ],
      base,
      255,
      border,
    );
    // Inner woven border
    isoQuad(
      c,
      ox,
      oy,
      [
        [gx + 3, gy + 3, 0],
        [gx + w - 3, gy + 3, 0],
        [gx + w - 3, gy + d - 3, 0],
        [gx + 3, gy + d - 3, 0],
      ],
      inner,
      255,
      accent,
    );
    // Subtle geometric weave stripes
    for (let sx = gx + 8; sx < gx + w - 6; sx += 10) {
      const a = iso(ox, oy, sx, gy + 4, 0);
      const b = iso(ox, oy, sx, gy + d - 4, 0);
      c.line(a[0], a[1], b[0], b[1], base, 95);
    }
  };

  // Cluster 1: Finance & Analytics (Warm Sage & Cream — central-north leader zone)
  drawRug(10, 18, 52, 66, "#c6decb", "#d8eadc", "#6f9c7c", "#97be9f");
  // Cluster 2: PPC Growth Pod (Coastal Slate-Blue & Ivory)
  drawRug(50, 12, 82, 62, "#c7dcf0", "#dbeafa", "#5e89b8", "#91b5dc");
  // Cluster 3: Creative & Listing Studio (Warm Peach-Terracotta & Cream)
  drawRug(20, 90, 66, 40, "#efd0be", "#f8e2d5", "#c87f5f", "#dfa286");
  // Cozy Lounge Area (Buttercream & Soft Olive)
  drawRug(90, 84, 42, 48, "#f0e2be", "#f8efd6", "#b29c60", "#d4c188");

  // 5. Back Walls (Blue & White Crisp Architecture with Cutaway Thickness)
  // Back-Left Wall (gx = 0, gy = 0..S) — lit warmer crisp white
  isoQuad(
    c,
    ox,
    oy,
    [
      [0, 0, 0],
      [0, S, 0],
      [0, S, WALL_H],
      [0, 0, WALL_H],
    ],
    "#f5f9fd",
  );
  // Lower wainscoting coastal blue band (left wall)
  isoQuad(
    c,
    ox,
    oy,
    [
      [0, 0, 0],
      [0, S, 0],
      [0, S, 24],
      [0, 0, 24],
    ],
    "#d4e5f7",
  );
  // Chair rail + oak baseboard (left wall)
  isoQuad(
    c,
    ox,
    oy,
    [
      [0, 0, 24],
      [0, S, 24],
      [0, S, 26],
      [0, 0, 26],
    ],
    "#ffffff",
  );
  isoQuad(
    c,
    ox,
    oy,
    [
      [0, 0, 0],
      [0, S, 0],
      [0, S, 5],
      [0, 0, 5],
    ],
    "#c99761",
  );

  // Back-Right Wall (gy = 0, gx = 0..S) — slightly cooler shaded blue-white for 3D depth
  isoQuad(
    c,
    ox,
    oy,
    [
      [0, 0, 0],
      [S, 0, 0],
      [S, 0, WALL_H],
      [0, 0, WALL_H],
    ],
    "#e6f0fa",
  );
  // Lower wainscoting (right wall)
  isoQuad(
    c,
    ox,
    oy,
    [
      [0, 0, 0],
      [S, 0, 0],
      [S, 0, 24],
      [0, 0, 24],
    ],
    "#bdd5ee",
  );
  // Chair rail + oak baseboard (right wall)
  isoQuad(
    c,
    ox,
    oy,
    [
      [0, 0, 24],
      [S, 0, 24],
      [S, 0, 26],
      [0, 0, 26],
    ],
    "#f2f8fe",
  );
  isoQuad(
    c,
    ox,
    oy,
    [
      [0, 0, 0],
      [S, 0, 0],
      [S, 0, 5],
      [0, 0, 5],
    ],
    "#b07f4d",
  );

  // Vertical corner crease line
  const cBot = iso(ox, oy, 0, 0, 0);
  const cTop = iso(ox, oy, 0, 0, WALL_H);
  c.line(cBot[0], cBot[1], cTop[0], cTop[1], "#9dbad8", 220);

  // Subtle vertical wood paneling ticks on wainscoting
  for (let gy = 8; gy < S; gy += 12) {
    const a = iso(ox, oy, 0, gy, 5);
    const b = iso(ox, oy, 0, gy, 24);
    c.line(a[0], a[1], b[0], b[1], "#bdd4ec", 150);
  }
  for (let gx = 8; gx < S; gx += 12) {
    const a = iso(ox, oy, gx, 0, 5);
    const b = iso(ox, oy, gx, 0, 24);
    c.line(a[0], a[1], b[0], b[1], "#a3c0df", 150);
  }

  // Cutaway Architectural Wall Caps & Side Ends (thick miniature diorama walls!)
  // Left wall top cap
  isoQuad(
    c,
    ox,
    oy,
    [
      [-WALL_T, -WALL_T, WALL_H],
      [0, 0, WALL_H],
      [0, S, WALL_H],
      [-WALL_T, S, WALL_H],
    ],
    "#39567d",
    255,
    INK,
  );
  // Right wall top cap
  isoQuad(
    c,
    ox,
    oy,
    [
      [-WALL_T, -WALL_T, WALL_H],
      [S, -WALL_T, WALL_H],
      [S, 0, WALL_H],
      [0, 0, WALL_H],
    ],
    "#2f496b",
    255,
    INK,
  );
  // Left wall front cutaway end-cap (at gy = S)
  isoQuad(
    c,
    ox,
    oy,
    [
      [-WALL_T, S, -SLAB_H],
      [0, S, -SLAB_H],
      [0, S, WALL_H],
      [-WALL_T, S, WALL_H],
    ],
    "#2d4466",
    255,
    INK,
  );
  // Right wall front cutaway end-cap (at gx = S)
  isoQuad(
    c,
    ox,
    oy,
    [
      [S, -WALL_T, -SLAB_H],
      [S, 0, -SLAB_H],
      [S, 0, WALL_H],
      [S, -WALL_T, WALL_H],
    ],
    "#1f314c",
    255,
    INK,
  );

  // Outer slab bottom crisp ink border
  const sbL = iso(ox, oy, 0, S, -SLAB_H);
  const sbB = iso(ox, oy, S, S, -SLAB_H);
  const sbR = iso(ox, oy, S, 0, -SLAB_H);
  c.line(sbL[0], sbL[1], sbB[0], sbB[1], INK);
  c.line(sbB[0], sbB[1], sbR[0], sbR[1], INK);
  const fBot0 = iso(ox, oy, S, S, 0);
  c.line(fBot0[0], fBot0[1], sbB[0], sbB[1], INK);

  // 6. Sunlit Panoramic Office Windows + Diagonal Golden Sunbeams
  const drawLeftWindow = (gy0: number, gy1: number) => {
    const z0 = 29;
    const z1 = 74;
    // Outer blue-white architectural frame
    isoQuad(
      c,
      ox,
      oy,
      [
        [0, gy0 - 2, z0 - 2],
        [0, gy1 + 2, z0 - 2],
        [0, gy1 + 2, z1 + 2],
        [0, gy0 - 2, z1 + 2],
      ],
      "#ffffff",
      255,
      "#6f95bd",
    );
    // Deep recess border
    isoQuad(
      c,
      ox,
      oy,
      [
        [0, gy0, z0],
        [0, gy1, z0],
        [0, gy1, z1],
        [0, gy0, z1],
      ],
      "#79c9f7",
      255,
      "#366396",
    );
    // Sky gradient bands
    isoQuad(
      c,
      ox,
      oy,
      [
        [0, gy0 + 1, z0 + 1],
        [0, gy1 - 1, z0 + 1],
        [0, gy1 - 1, z0 + 18],
        [0, gy0 + 1, z0 + 18],
      ],
      "#c8ecff",
    );
    isoQuad(
      c,
      ox,
      oy,
      [
        [0, gy0 + 1, z0 + 18],
        [0, gy1 - 1, z0 + 18],
        [0, gy1 - 1, z0 + 32],
        [0, gy0 + 1, z0 + 32],
      ],
      "#9ad9fb",
    );
    // Distant pastel skyline
    const bldgs = [
      [0.08, 0.22, 13],
      [0.24, 0.38, 19],
      [0.44, 0.6, 15],
      [0.64, 0.78, 22],
      [0.81, 0.93, 12],
    ];
    for (const [f0, f1, bh] of bldgs) {
      const a = gy0 + (gy1 - gy0) * f0;
      const b = gy0 + (gy1 - gy0) * f1;
      isoQuad(
        c,
        ox,
        oy,
        [
          [0, a, z0 + 1],
          [0, b, z0 + 1],
          [0, b, z0 + bh],
          [0, a, z0 + bh],
        ],
        "#92bee3",
      );
    }
    // Fluffy sunlit cloud
    const midY = (gy0 + gy1) / 2;
    const cl = iso(ox, oy, 0, midY - 4, z1 - 12);
    c.ellipse(cl[0], cl[1], 10, 4, "#ffffff", 230);
    c.ellipse(cl[0] + 8, cl[1] + 2, 7, 3, "#ffffff", 215);
    // Warm sunlit glass reflection strip
    isoQuad(
      c,
      ox,
      oy,
      [
        [0, gy0 + 5, z0 + 1],
        [0, gy0 + 12, z0 + 1],
        [0, gy0 + 18, z1 - 1],
        [0, gy0 + 11, z1 - 1],
      ],
      "#fffef2",
      85,
    );
    // Top venetian blind slats
    for (let bz = z1 - 2; bz >= z1 - 7; bz -= 2) {
      const p1 = iso(ox, oy, 0, gy0 + 1, bz);
      const p2 = iso(ox, oy, 0, gy1 - 1, bz);
      c.line(p1[0], p1[1], p2[0], p2[1], "#eef6fd", 230);
    }
    // Center mullion
    const m0 = iso(ox, oy, 0, midY, z0);
    const m1 = iso(ox, oy, 0, midY, z1);
    c.line(m0[0], m0[1], m1[0], m1[1], "#ffffff");
    c.line(m0[0] + 1, m0[1], m1[0] + 1, m1[1], "#5c88b8");
    // Oak protruding windowsill
    isoBox(c, ox, oy, 0, gy0 - 2, z0 - 3, 3, gy1 - gy0 + 4, 3, {
      top: "#f3d5a5",
      left: "#d8a870",
      right: "#b8864f",
      outline: WOOD_INK,
    });
    // Translucent warm golden sunlight beam cast onto the oak floor!
    isoQuad(
      c,
      ox,
      oy,
      [
        [1, gy0 + 2, 0],
        [36, gy0 + 10, 0],
        [36, gy1 + 8, 0],
        [1, gy1 - 2, 0],
      ],
      "#fff7cf",
      44,
    );
  };

  const drawRightWindow = (gx0: number, gx1: number) => {
    const z0 = 30;
    const z1 = 74;
    isoQuad(
      c,
      ox,
      oy,
      [
        [gx0 - 2, 0, z0 - 2],
        [gx1 + 2, 0, z0 - 2],
        [gx1 + 2, 0, z1 + 2],
        [gx0 - 2, 0, z1 + 2],
      ],
      "#f2f8fe",
      255,
      "#5d85b0",
    );
    isoQuad(
      c,
      ox,
      oy,
      [
        [gx0, 0, z0],
        [gx1, 0, z0],
        [gx1, 0, z1],
        [gx0, 0, z1],
      ],
      "#74c2f2",
      255,
      "#2e5989",
    );
    isoQuad(
      c,
      ox,
      oy,
      [
        [gx0 + 1, 0, z0 + 1],
        [gx1 - 1, 0, z0 + 1],
        [gx1 - 1, 0, z0 + 18],
        [gx0 + 1, 0, z0 + 18],
      ],
      "#bee6fd",
    );
    const midX = (gx0 + gx1) / 2;
    const cl = iso(ox, oy, midX + 3, 0, z1 - 14);
    c.ellipse(cl[0], cl[1], 11, 4, "#ffffff", 220);
    // Mullion
    const m0 = iso(ox, oy, midX, 0, z0);
    const m1 = iso(ox, oy, midX, 0, z1);
    c.line(m0[0], m0[1], m1[0], m1[1], "#eef6fd");
    c.line(m0[0] - 1, m0[1], m1[0] - 1, m1[1], "#4e79a8");
    // Oak windowsill
    isoBox(c, ox, oy, gx0 - 2, 0, z0 - 3, gx1 - gx0 + 4, 3, 3, {
      top: "#eccb97",
      left: "#cf9e65",
      right: "#ad7c47",
      outline: WOOD_INK,
    });
    // Soft sky-tinted floor reflection
    isoQuad(
      c,
      ox,
      oy,
      [
        [gx0 + 2, 1, 0],
        [gx1 - 2, 1, 0],
        [gx1 + 4, 26, 0],
        [gx0 + 8, 26, 0],
      ],
      "#fff9dc",
      34,
    );
  };

  drawLeftWindow(32, 68);
  drawLeftWindow(76, 108);
  drawRightWindow(34, 68);

  // Cute windowsill mini succulent on left window 1
  const sill1 = iso(ox, oy, 2, 61, 30);
  drawPottedPlant(c, sill1[0], sill1[1], "mini", "terracotta");
  const sill2 = iso(ox, oy, 41, 2, 31);
  drawPottedPlant(c, sill2[0], sill2[1], "mini", "ceramic");

  // 7. Tall Oak Bookshelf (back-left corner, gx=2..11, gy=4..28)
  isoShadow(c, ox, oy, 2, 4, 12, 26, 48);
  isoBox(c, ox, oy, 1, 4, 0, 10, 24, 52, {
    top: "#e8be88",
    left: "#d6a46b",
    right: "#b7824b",
    outline: WOOD_INK,
    bevel: "#f5d7aa",
  });
  // Recessed dark oak shelf bays facing +gx (right-front)
  const bookColors = ["#e07a5f", "#4ea89b", "#f2cc8f", "#5b7cfa", "#e5989b", "#6aa876", "#ffffff", "#8f7cc4"];
  for (let shelfIdx = 0; shelfIdx < 3; shelfIdx++) {
    const zBase = 8 + shelfIdx * 14;
    isoQuad(
      c,
      ox,
      oy,
      [
        [11, 6, zBase],
        [11, 26, zBase],
        [11, 26, zBase + 11],
        [11, 6, zBase + 11],
      ],
      "#7d5330",
    );
    // Colorful pixel books standing along the shelf
    let by = 7;
    let bi = shelfIdx * 3;
    while (by < 24) {
      const bw = 2 + (bi % 2);
      const bh = 7 + ((bi * 3) % 4);
      const col = bookColors[bi % bookColors.length];
      isoQuad(
        c,
        ox,
        oy,
        [
          [11, by, zBase + 1],
          [11, by + bw, zBase + 1],
          [11, by + bw, zBase + 1 + bh],
          [11, by, zBase + 1 + bh],
        ],
        col,
      );
      by += bw + 1;
      bi++;
    }
  }
  // Trailing vine pothos sitting on top of bookshelf!
  const topShelf = iso(ox, oy, 6, 12, 52);
  drawPottedPlant(c, topShelf[0], topShelf[1], "mini", "ceramic");
  // Trailing vine leaves hanging down front edge
  for (let vi = 0; vi < 6; vi++) {
    const vp = iso(ox, oy, 11, 8 + (vi % 2) * 2, 50 - vi * 4);
    c.ellipse(vp[0], vp[1], 2, 2, vi % 2 === 0 ? "#3c9a5e" : "#6cc77d");
  }

  // 8. Back-Right Wall Decor: Framed Analytics Chart + Printer Credenza (gx=12..32)
  isoQuad(
    c,
    ox,
    oy,
    [
      [11, 0, 34],
      [33, 0, 34],
      [33, 0, 62],
      [11, 0, 62],
    ],
    "#d4a46b",
    255,
    WOOD_INK,
  );
  isoQuad(
    c,
    ox,
    oy,
    [
      [13, 0, 36],
      [31, 0, 36],
      [31, 0, 60],
      [13, 0, 60],
    ],
    "#ffffff",
  );
  // Chart bars inside frame
  const chartBars: Array<[number, number, string]> = [
    [15, 7, "#5b9bd5"],
    [19, 11, "#4ea89b"],
    [23, 15, "#f0a957"],
    [27, 19, "#2d8a68"],
  ];
  for (const [bx, bh, col] of chartBars) {
    isoQuad(
      c,
      ox,
      oy,
      [
        [bx, 0, 38],
        [bx + 2.5, 0, 38],
        [bx + 2.5, 0, 38 + bh],
        [bx, 0, 38 + bh],
      ],
      col,
    );
  }
  // Compact white-and-oak Credenza below chart (gx=12..31, gy=1..10)
  isoShadow(c, ox, oy, 12, 1, 21, 11, 44);
  isoBox(c, ox, oy, 12, 1, 0, 19, 9, 18, {
    top: "#e8bf8b",
    left: "#f6fafe",
    right: "#d4e3f2",
    outline: INK_SOFT,
    bevel: "#f8e0b7",
  });
  // Cabinet door seam + knobs
  const cdA = iso(ox, oy, 21.5, 10, 2);
  const cdB = iso(ox, oy, 21.5, 10, 16);
  c.line(cdA[0], cdA[1], cdB[0], cdB[1], "#9db7d2");
  // Small printer on credenza
  isoBox(c, ox, oy, 15, 2, 18, 9, 6, 5, {
    top: "#ffffff",
    left: "#dde8f3",
    right: "#b7cbe0",
    outline: INK_SOFT,
  });
  const prLed = iso(ox, oy, 22, 8, 21);
  c.px(prLed[0], prLed[1], "#22c55e");

  // 9. PPC Sprint Whiteboard + Round Wall Clock (back-right wall, gx=74..108)
  isoQuad(
    c,
    ox,
    oy,
    [
      [74, 0, 31],
      [108, 0, 31],
      [108, 0, 64],
      [74, 0, 64],
    ],
    "#b8cde3",
    255,
    INK_SOFT,
  );
  isoQuad(
    c,
    ox,
    oy,
    [
      [76, 0, 33],
      [106, 0, 33],
      [106, 0, 62],
      [76, 0, 62],
    ],
    "#fbfdff",
  );
  // Pastel sticky notes on whiteboard
  const stickies: Array<[number, number, string]> = [
    [79, 52, "#fde08d"],
    [85, 52, "#f7a8a4"],
    [91, 52, "#a6e3c6"],
    [98, 52, "#a8d3fb"],
    [79, 44, "#a8d3fb"],
    [85, 44, "#fde08d"],
    [92, 44, "#f7a8a4"],
    [99, 43, "#a6e3c6"],
  ];
  for (const [sx, sz, col] of stickies) {
    isoQuad(
      c,
      ox,
      oy,
      [
        [sx, 0, sz],
        [sx + 4.2, 0, sz],
        [sx + 4.2, 0, sz + 5.5],
        [sx, 0, sz + 5.5],
      ],
      col,
    );
  }
  // Trend line sketched at bottom of whiteboard
  const wb1 = iso(ox, oy, 79, 0, 36);
  const wb2 = iso(ox, oy, 88, 0, 40);
  const wb3 = iso(ox, oy, 96, 0, 38);
  const wb4 = iso(ox, oy, 103, 0, 43);
  c.line(wb1[0], wb1[1], wb2[0], wb2[1], "#3b82f6");
  c.line(wb2[0], wb2[1], wb3[0], wb3[1], "#3b82f6");
  c.line(wb3[0], wb3[1], wb4[0], wb4[1], "#10b981");

  // Round Pixel Wall Clock (gx=118, gz=55)
  const clk = iso(ox, oy, 118, 0, 55);
  c.ellipse(clk[0], clk[1], 7, 8, INK_SOFT);
  c.ellipse(clk[0], clk[1], 6, 7, "#ffffff");
  c.ellipse(clk[0], clk[1], 5, 6, "#f4f9fe");
  c.line(clk[0], clk[1], clk[0], clk[1] - 4, INK);
  c.line(clk[0], clk[1], clk[0] + 3, clk[1] + 1, "#d96b4e");
  c.px(clk[0], clk[1], INK);

  // Storage Bookshelf / Plant Nook at far back-right corner (gx=112..126, gy=2..11)
  isoShadow(c, ox, oy, 112, 2, 16, 10, 42);
  isoBox(c, ox, oy, 112, 2, 0, 14, 9, 20, {
    top: "#e6bc86",
    left: "#f4f8fc",
    right: "#cedfee",
    outline: INK_SOFT,
    bevel: "#f7dfb6",
  });
  const rcA = iso(ox, oy, 119, 11, 2);
  const rcB = iso(ox, oy, 119, 11, 18);
  c.line(rcA[0], rcA[1], rcB[0], rcB[1], "#9db7d2");
  const rk1 = iso(ox, oy, 117, 11, 12);
  const rk2 = iso(ox, oy, 121, 11, 12);
  c.px(rk1[0], rk1[1], "#b5853b");
  c.px(rk2[0], rk2[1], "#b5853b");
  isoBox(c, ox, oy, 114, 3, 20, 6, 5, 5, {
    top: "#8ecae6",
    left: "#6ab3d8",
    right: "#4e94b8",
    outline: INK_SOFT,
  });
  const cabPlant = iso(ox, oy, 123, 6, 20);
  drawPottedPlant(c, cabPlant[0], cabPlant[1], "mini", "terracotta");
  const monPos = iso(ox, oy, 132, 9, 0);
  drawPottedPlant(c, monPos[0], monPos[1], "monstera", "terracotta");

  // 10. Coffee & Tea Pantry Bar (back-left wall near Creative Studio, gx=1..12, gy=112..133)
  isoShadow(c, ox, oy, 1, 112, 13, 23, 46);
  isoBox(c, ox, oy, 1, 112, 0, 11, 21, 20, {
    top: "#ebca97",
    left: "#d9a970",
    right: "#b98650",
    outline: WOOD_INK,
    bevel: "#f8e2ba",
  });
  const cbA = iso(ox, oy, 12, 122.5, 2);
  const cbB = iso(ox, oy, 12, 122.5, 18);
  c.line(cbA[0], cbA[1], cbB[0], cbB[1], "#8f6132");
  isoBox(c, ox, oy, 2, 114, 20, 7, 9, 10, {
    top: "#8ad1be",
    left: "#5bb39e",
    right: "#3e8d7b",
    outline: "#224d43",
    bevel: "#b2e6d8",
  });
  isoBox(c, ox, oy, 9, 116, 20, 2, 5, 2, {
    top: "#dbe7f2",
    left: "#b7c9db",
    right: "#8da4bd",
    outline: INK_SOFT,
  });
  const espCup = iso(ox, oy, 9.5, 118.5, 22);
  c.rect(espCup[0] - 2, espCup[1] - 3, 4, 4, "#ffffff");
  c.rectOutline(espCup[0] - 2, espCup[1] - 3, 4, 4, INK_SOFT);
  c.px(espCup[0] - 1, espCup[1] - 2, "#6f4122");
  const espLed = iso(ox, oy, 9, 115, 28);
  c.px(espLed[0], espLed[1], "#4ade80");
  const mug1 = iso(ox, oy, 6, 127, 21);
  c.rect(mug1[0] - 2, mug1[1] - 4, 4, 4, "#f4a58a");
  c.rectOutline(mug1[0] - 2, mug1[1] - 4, 4, 4, "#8a4230");
  c.rect(mug1[0] + 3, mug1[1] - 4, 4, 4, "#fde08d");
  c.rectOutline(mug1[0] + 3, mug1[1] - 4, 4, 4, "#8c6d23");
  const potMini = iso(ox, oy, 6, 130, 21);
  drawPottedPlant(c, potMini[0], potMini[1], "mini", "ceramic");
  isoQuad(
    c,
    ox,
    oy,
    [
      [0, 115, 38],
      [0, 130, 38],
      [0, 130, 58],
      [0, 115, 58],
    ],
    "#d8a86f",
    255,
    WOOD_INK,
  );
  isoQuad(
    c,
    ox,
    oy,
    [
      [0, 117, 40],
      [0, 128, 40],
      [0, 128, 56],
      [0, 117, 56],
    ],
    "#fbf8f0",
  );
  const artC = iso(ox, oy, 0, 122.5, 48);
  c.ellipse(artC[0], artC[1], 3, 5, "#4da66c");
  c.px(artC[0] - 1, artC[1] - 2, "#8ee095");
  c.line(artC[0], artC[1] + 2, artC[0], artC[1] + 6, "#2c7347");

  // Tall Fiddle-Leaf Fig between Finance & Creative along left wall
  const figPos = iso(ox, oy, 8, 83, 0);
  drawPottedPlant(c, figPos[0], figPos[1], "fig", "ceramic");

  // 11. Cozy Lounge Corner (Front-Right: Plush Sofa, Low Oak Coffee Table, Floor Lamp, Plants)
  const lampBase = iso(ox, oy, 126, 85, 0);
  c.ellipse(lampBase[0] - 4, lampBase[1] + 3, 22, 11, "#ffe596", 34);
  c.ellipse(lampBase[0], lampBase[1] + 1, 6, 3, "#253852", 52);
  c.ellipse(lampBase[0], lampBase[1], 5, 2, "#b5843c");
  c.line(lampBase[0], lampBase[1], lampBase[0], lampBase[1] - 34, "#c89b4f");
  c.line(lampBase[0] + 1, lampBase[1], lampBase[0] + 1, lampBase[1] - 34, "#8d6326");
  c.ellipse(lampBase[0], lampBase[1] - 34, 16, 12, "#ffe799", 50);
  c.ellipse(lampBase[0], lampBase[1] - 34, 10, 7, "#ffdf78", 80);
  c.poly(
    [
      [lampBase[0] - 5, lampBase[1] - 40],
      [lampBase[0] + 5, lampBase[1] - 40],
      [lampBase[0] + 8, lampBase[1] - 30],
      [lampBase[0] - 8, lampBase[1] - 30],
    ],
    "#fff1c2",
    255,
    "#9c7232",
  );
  c.rect(lampBase[0] - 5, lampBase[1] - 31, 11, 2, "#ffd166");

  // Low Honey-Oak Coffee Table (gx=98..111, gy=96..114)
  isoShadow(c, ox, oy, 99, 97, 13, 18, 44);
  for (const [lx, ly] of [
    [99, 97],
    [109, 97],
    [99, 112],
    [109, 112],
  ]) {
    isoBox(c, ox, oy, lx, ly, 0, 2, 2, 7, {
      top: "#d6a46b",
      left: "#bf8c54",
      right: "#9b6b3a",
    });
  }
  isoBox(c, ox, oy, 98, 96, 7, 13, 18, 3, {
    top: "#f0cf9b",
    left: "#d8a96f",
    right: "#b9864f",
    outline: WOOD_INK,
    bevel: "#fae4bd",
  });
  isoQuad(
    c,
    ox,
    oy,
    [
      [100.5, 99, 10],
      [107.5, 99, 10],
      [107.5, 105.5, 10],
      [100.5, 105.5, 10],
    ],
    "#ffffff",
    255,
    "#9eb5cc",
  );
  isoQuad(
    c,
    ox,
    oy,
    [
      [101.8, 100.2, 10],
      [104.8, 100.2, 10],
      [104.8, 104, 10],
      [101.8, 104, 10],
    ],
    "#71b7a8",
  );
  const cMug1 = iso(ox, oy, 103, 109, 10);
  c.rect(cMug1[0] - 2, cMug1[1] - 4, 4, 4, "#ffffff");
  c.rectOutline(cMug1[0] - 2, cMug1[1] - 4, 4, 4, INK_SOFT);
  c.px(cMug1[0] - 1, cMug1[1] - 3, "#8b5a34");
  const cMug2 = iso(ox, oy, 107, 108, 10);
  c.rect(cMug2[0] - 2, cMug2[1] - 4, 4, 4, "#f4b961");
  c.rectOutline(cMug2[0] - 2, cMug2[1] - 4, 4, 4, "#7a5320");

  // Plush 2-Seater Cozy Terracotta-Coral Sofa (gx=116..129, gy=91..121)
  isoShadow(c, ox, oy, 116, 91, 15, 32, 52);
  for (const [sx, sy] of [
    [117, 92],
    [127, 92],
    [117, 119],
    [127, 119],
  ]) {
    isoBox(c, ox, oy, sx, sy, 0, 2, 2, 3, {
      top: "#8c5c34",
      left: "#7a4e2a",
      right: "#5c391d",
    });
  }
  isoBox(c, ox, oy, 116, 91, 3, 13, 30, 9, {
    top: "#e68a73",
    left: "#d4735c",
    right: "#b55844",
    outline: "#6e3024",
    bevel: "#f4ab96",
  });
  const cDivA = iso(ox, oy, 116, 106, 12);
  const cDivB = iso(ox, oy, 125, 106, 12);
  c.line(cDivA[0], cDivA[1], cDivB[0], cDivB[1], "#b35542");
  isoBox(c, ox, oy, 124, 91, 11, 5, 30, 13, {
    top: "#ec9a84",
    left: "#d97b64",
    right: "#b85c47",
    outline: "#6e3024",
    bevel: "#f7b9a6",
  });
  isoBox(c, ox, oy, 116, 91, 11, 11, 4, 7, {
    top: "#ec9a84",
    left: "#d67760",
    right: "#b55844",
    outline: "#6e3024",
  });
  isoBox(c, ox, oy, 116, 117, 11, 11, 4, 7, {
    top: "#f7ebd2",
    left: "#e6d4b3",
    right: "#cbb692",
    outline: "#7a6646",
  });
  isoBox(c, ox, oy, 119, 96, 12, 5, 6, 7, {
    top: "#9ad1b4",
    left: "#7ab898",
    right: "#5d997b",
    outline: "#34614b",
  });
  isoBox(c, ox, oy, 119, 110, 12, 5, 6, 7, {
    top: "#fce7a9",
    left: "#ebd086",
    right: "#cfb267",
    outline: "#78622b",
  });

  // Cozy Lounge Snake Plant & Front-Left Fern (tucked neatly inside 140x140!)
  const snakePos = iso(ox, oy, 126, 126, 0);
  drawPottedPlant(c, snakePos[0], snakePos[1], "snake", "ceramic");
  const fernPos = iso(ox, oy, 14, 131, 0);
  drawPottedPlant(c, fernPos[0], fernPos[1], "fern", "sage");

  return c;
}

// ---------------------------------------------------------------------------
// Agent Visual Design Registry (10 Distinct Agents + General Fallback)
// ---------------------------------------------------------------------------
export interface AgentArtSpec {
  id: string;
  facing: "se" | "sw";
  // Character styling
  skin: string;
  skinShade: string;
  hair: string;
  hairLight: string;
  hairStyle:
    | "bun"
    | "sidepart"
    | "curly"
    | "headphones"
    | "spiky"
    | "bob"
    | "ponytail"
    | "cap"
    | "beret"
    | "longclip";
  glasses?: "round" | "rect";
  outfitTop: string;
  outfitShade: string;
  outfitAccent: string;
  outfitKind:
    | "cardigan"
    | "blazer"
    | "vest"
    | "hoodie"
    | "shirt"
    | "sweater"
    | "bomber"
    | "denim"
    | "apron"
    | "turtleneck";
  pants: string;
  chairColor: string;
  chairShade: string;
  mugColor: string;
  // Desk & props styling
  deskWood: "oak" | "birch" | "whiteoak" | "walnut";
  deskStyle: "l_corner" | "exec_dual" | "clean_wide" | "tech_dual" | "studio" | "compact" | "drafting";
  screenMotif:
    | "ledger"
    | "chart"
    | "dashboard"
    | "autobid"
    | "sliders"
    | "filter"
    | "tags"
    | "launch"
    | "mockup"
    | "listing"
    | "terminal";
  accentColor: string;
  propKind:
    | "ledgers_lamp"
    | "easel_reports"
    | "sticky_binder"
    | "bot_rgb"
    | "dial_lamp"
    | "shredder_stamp"
    | "cork_succulent"
    | "boxes_flag"
    | "tablet_swatches"
    | "catalog_lamp"
    | "notebook";
}

export const AGENT_SPECS: AgentArtSpec[] = [
  {
    id: "ledger",
    facing: "se",
    skin: "#f0be99",
    skinShade: "#d49873",
    hair: "#362b3d",
    hairLight: "#574863",
    hairStyle: "bun",
    glasses: "round",
    outfitTop: "#499e85",
    outfitShade: "#2f7864",
    outfitAccent: "#fdf4e3",
    outfitKind: "cardigan",
    pants: "#2f435e",
    chairColor: "#53799e",
    chairShade: "#39597a",
    mugColor: "#f6f2e8",
    deskWood: "oak",
    deskStyle: "l_corner",
    screenMotif: "ledger",
    accentColor: "#38a17d",
    propKind: "ledgers_lamp",
  },
  {
    id: "analyst",
    facing: "se",
    skin: "#d89c74",
    skinShade: "#b87954",
    hair: "#4d2f24",
    hairLight: "#734b3b",
    hairStyle: "sidepart",
    outfitTop: "#385b8f",
    outfitShade: "#253e66",
    outfitAccent: "#d4ecff",
    outfitKind: "blazer",
    pants: "#69778c",
    chairColor: "#3a4d6b",
    chairShade: "#26364f",
    mugColor: "#3d7ab5",
    deskWood: "walnut",
    deskStyle: "exec_dual",
    screenMotif: "chart",
    accentColor: "#3b82f6",
    propKind: "easel_reports",
  },
  {
    id: "dashboard",
    facing: "sw",
    skin: "#c68963",
    skinShade: "#a26846",
    hair: "#2d262b",
    hairLight: "#4c424a",
    hairStyle: "curly",
    glasses: "rect",
    outfitTop: "#5c9bd1",
    outfitShade: "#3d72a6",
    outfitAccent: "#ffffff",
    outfitKind: "vest",
    pants: "#3c4c63",
    chairColor: "#4f8b89",
    chairShade: "#356665",
    mugColor: "#f5cf64",
    deskWood: "whiteoak",
    deskStyle: "clean_wide",
    screenMotif: "dashboard",
    accentColor: "#0ea5e9",
    propKind: "sticky_binder",
  },
  {
    id: "autobid",
    facing: "sw",
    skin: "#f3c7a2",
    skinShade: "#d7a07a",
    hair: "#25304a",
    hairLight: "#3f5075",
    hairStyle: "headphones",
    outfitTop: "#5b6be0",
    outfitShade: "#3d48b0",
    outfitAccent: "#e4ecff",
    outfitKind: "hoodie",
    pants: "#2d3952",
    chairColor: "#414f75",
    chairShade: "#2c3654",
    mugColor: "#63b3ed",
    deskWood: "birch",
    deskStyle: "tech_dual",
    screenMotif: "autobid",
    accentColor: "#6366f1",
    propKind: "bot_rgb",
  },
  {
    id: "manualbid",
    facing: "sw",
    skin: "#e3ab84",
    skinShade: "#c48862",
    hair: "#593827",
    hairLight: "#80553e",
    hairStyle: "spiky",
    outfitTop: "#e29d48",
    outfitShade: "#b5742c",
    outfitAccent: "#fff8eb",
    outfitKind: "shirt",
    pants: "#3a4b61",
    chairColor: "#b5694c",
    chairShade: "#8c4a32",
    mugColor: "#f3b165",
    deskWood: "oak",
    deskStyle: "studio",
    screenMotif: "sliders",
    accentColor: "#f59e0b",
    propKind: "dial_lamp",
  },
  {
    id: "negative",
    facing: "sw",
    skin: "#f1c29e",
    skinShade: "#d39c76",
    hair: "#422742",
    hairLight: "#664066",
    hairStyle: "bob",
    outfitTop: "#d4657d",
    outfitShade: "#a34259",
    outfitAccent: "#fff0f3",
    outfitKind: "sweater",
    pants: "#333f59",
    chairColor: "#a85c71",
    chairShade: "#7d3d50",
    mugColor: "#f7a8b8",
    deskWood: "whiteoak",
    deskStyle: "compact",
    screenMotif: "filter",
    accentColor: "#e11d48",
    propKind: "shredder_stamp",
  },
  {
    id: "salekw",
    facing: "se",
    skin: "#ebb892",
    skinShade: "#cc916b",
    hair: "#7a3e28",
    hairLight: "#a65b3f",
    hairStyle: "ponytail",
    outfitTop: "#3ca69a",
    outfitShade: "#277b73",
    outfitAccent: "#fef5d4",
    outfitKind: "bomber",
    pants: "#384b66",
    chairColor: "#488f87",
    chairShade: "#306962",
    mugColor: "#7dd6c2",
    deskWood: "birch",
    deskStyle: "studio",
    screenMotif: "tags",
    accentColor: "#14b8a6",
    propKind: "cork_succulent",
  },
  {
    id: "newcamp",
    facing: "se",
    skin: "#dca27b",
    skinShade: "#ba7e59",
    hair: "#4f3222",
    hairLight: "#734c36",
    hairStyle: "cap",
    outfitTop: "#4984c4",
    outfitShade: "#315f94",
    outfitAccent: "#ffd7ba",
    outfitKind: "denim",
    pants: "#475569",
    chairColor: "#4b74a8",
    chairShade: "#33537d",
    mugColor: "#ffffff",
    deskWood: "oak",
    deskStyle: "studio",
    screenMotif: "launch",
    accentColor: "#2563eb",
    propKind: "boxes_flag",
  },
  {
    id: "mockup",
    facing: "se",
    skin: "#f6c9a8",
    skinShade: "#d9a27e",
    hair: "#593b5c",
    hairLight: "#825b85",
    hairStyle: "beret",
    outfitTop: "#9f7ac9",
    outfitShade: "#7552a1",
    outfitAccent: "#fff6ec",
    outfitKind: "apron",
    pants: "#3f4661",
    chairColor: "#856ca8",
    chairShade: "#5f4980",
    mugColor: "#e6967a",
    deskWood: "birch",
    deskStyle: "drafting",
    screenMotif: "mockup",
    accentColor: "#9333ea",
    propKind: "tablet_swatches",
  },
  {
    id: "listing",
    facing: "se",
    skin: "#e9b58e",
    skinShade: "#ca8e67",
    hair: "#3c2e42",
    hairLight: "#604b69",
    hairStyle: "longclip",
    outfitTop: "#e67f67",
    outfitShade: "#ba5945",
    outfitAccent: "#fff7ed",
    outfitKind: "turtleneck",
    pants: "#3a4961",
    chairColor: "#c9745d",
    chairShade: "#99513e",
    mugColor: "#faebc8",
    deskWood: "oak",
    deskStyle: "clean_wide",
    screenMotif: "listing",
    accentColor: "#ea580c",
    propKind: "catalog_lamp",
  },
  {
    id: "general",
    facing: "se",
    skin: "#e7b692",
    skinShade: "#c7906b",
    hair: "#3c3547",
    hairLight: "#5c536b",
    hairStyle: "sidepart",
    outfitTop: "#5a7ec2",
    outfitShade: "#3e5c94",
    outfitAccent: "#eef6ff",
    outfitKind: "shirt",
    pants: "#384b66",
    chairColor: "#507099",
    chairShade: "#375173",
    mugColor: "#f5f0e4",
    deskWood: "whiteoak",
    deskStyle: "compact",
    screenMotif: "terminal",
    accentColor: "#3b82f6",
    propKind: "notebook",
  },
];

// ---------------------------------------------------------------------------
// Bespoke Isometric Desk Renderer (96 x 80 per cell, Row 0 idle / Row 1 active)
// ---------------------------------------------------------------------------
export const DESK_CELL_W = 96;
export const DESK_CELL_H = 80;

const WOOD_PALETTES = {
  oak: { top: "#ecc68e", left: "#d6a568", right: "#b8844b", leg: "#8f6132", bevel: "#f7dfb6", ink: WOOD_INK },
  birch: { top: "#f2d8ae", left: "#dec090", right: "#c4a16e", leg: "#9c7b4d", bevel: "#fbf0d8", ink: "#785a35" },
  whiteoak: { top: "#f9fcff", left: "#dce8f5", right: "#bdd1e6", leg: "#c99862", bevel: "#ffffff", ink: INK_SOFT },
  walnut: { top: "#c79263", left: "#a87346", right: "#875731", leg: "#5c3a1e", bevel: "#dfb083", ink: "#4d2f18" },
};

function drawDeskCell(spec: AgentArtSpec, active: boolean): PixelCanvas {
  const c = new PixelCanvas(DESK_CELL_W, DESK_CELL_H);
  const ox = 48;
  const oy = 46;
  const wp = WOOD_PALETTES[spec.deskWood];
  const se = spec.facing === "se";

  // Helper to transform local desk coords for SE vs SW orientation
  // In SE: desk runs along gy (-13..13), depth gx (2..15). Character sits at gx=-7, gy=0.
  // In SW: desk runs along gx (-13..13), depth gy (2..15). Character sits at gx=0, gy=-7.
  const box = (
    a: number, // depth axis (away from character)
    b: number, // width axis (along desk length)
    gz: number,
    da: number,
    db: number,
    h: number,
    style: IsoBoxStyle,
  ) => {
    if (se) {
      isoBox(c, ox, oy, a, b, gz, da, db, h, style);
    } else {
      isoBox(c, ox, oy, b, a, gz, db, da, h, style);
    }
  };

  const quad = (
    pts: Array<[number, number, number]>,
    fill: string,
    alpha = 255,
    outline?: string,
  ) => {
    isoQuad(
      c,
      ox,
      oy,
      pts.map(([a, b, z]) => (se ? [a, b, z] : [b, a, z])),
      fill,
      alpha,
      outline,
    );
  };

  const pt = (a: number, b: number, z: number): [number, number] =>
    se ? iso(ox, oy, a, b, z) : iso(ox, oy, b, a, z);

  // Desk dimensions vary slightly by style for natural diversity!
  const deskLen = spec.deskStyle === "exec_dual" || spec.deskStyle === "l_corner" ? 27 : spec.deskStyle === "compact" ? 22 : 25;
  const halfLen = Math.floor(deskLen / 2);
  const deskDepth = spec.deskStyle === "drafting" ? 14 : 13;
  const deskH = 14;

  // Soft floor shadow under desk + chair zone
  if (se) {
    isoShadow(c, ox, oy, -12, -halfLen, deskDepth + 15, deskLen + 2, 42);
  } else {
    isoShadow(c, ox, oy, -halfLen, -12, deskLen + 2, deskDepth + 15, 42);
  }

  // Desk legs & side pedestal drawers
  // Back-end leg
  box(3, -halfLen + 1, 0, deskDepth - 2, 2, deskH - 2, {
    top: wp.left,
    left: wp.leg,
    right: shiftColor(wp.leg, -18, -16, -12),
    outline: wp.ink,
  });
  // Front-end pedestal (2 drawers!)
  const pedColor =
    spec.deskWood === "whiteoak"
      ? { top: "#eef5fc", left: "#e2edf8", right: "#c4d7eb", outline: INK_SOFT }
      : { top: wp.top, left: wp.left, right: wp.right, outline: wp.ink };
  box(3, halfLen - 7, 0, deskDepth - 2, 6, deskH - 2, pedColor);
  // Drawer pulls
  const dp1 = pt(deskDepth + 1, halfLen - 4, 8);
  const dp2 = pt(deskDepth + 1, halfLen - 4, 4);
  c.rect(dp1[0] - 1, dp1[1], 3, 1, INK_SOFT);
  c.rect(dp2[0] - 1, dp2[1], 3, 1, INK_SOFT);

  // L-corner side wing for accounting ledger desk!
  if (spec.deskStyle === "l_corner") {
    box(-7, halfLen - 6, 0, 10, 6, deskH - 2, {
      top: wp.top,
      left: wp.left,
      right: wp.right,
      outline: wp.ink,
    });
    box(-8, halfLen - 6, deskH - 2, 11, 7, 3, {
      top: wp.top,
      left: wp.left,
      right: wp.right,
      outline: wp.ink,
      bevel: wp.bevel,
    });
  }

  // Main Desk Tabletop
  box(2, -halfLen, deskH - 2, deskDepth, deskLen, 3, {
    top: wp.top,
    left: wp.left,
    right: wp.right,
    outline: wp.ink,
    bevel: wp.bevel,
  });

  // Subtle colored desk mat / mouse pad under keyboard
  quad(
    [
      [3.5, -6, deskH + 1],
      [9.5, -6, deskH + 1],
      [9.5, 5, deskH + 1],
      [3.5, 5, deskH + 1],
    ],
    shiftColor(spec.accentColor, 40, 40, 40),
    120,
  );

  // Keyboard (crisp pixel keys)
  quad(
    [
      [4.5, -4, deskH + 1],
      [7.8, -4, deskH + 1],
      [7.8, 3.5, deskH + 1],
      [4.5, 3.5, deskH + 1],
    ],
    spec.deskStyle === "tech_dual" ? "#2e3c54" : "#eef4fa",
    255,
    INK_SOFT,
  );
  // Keyboard key dots (RGB glow on autobid!)
  for (let k = -3; k <= 2; k += 2) {
    const kp = pt(6, k, deskH + 1);
    c.px(kp[0], kp[1], spec.deskStyle === "tech_dual" && active ? "#67e8f9" : "#7c95b0");
  }

  // Active monitor light glow pool on desk surface!
  if (active) {
    quad(
      [
        [4, -8, deskH + 1],
        [13, -8, deskH + 1],
        [13, 6, deskH + 1],
        [4, 6, deskH + 1],
      ],
      "#b6ecff",
      72,
    );
  }

  // Helper to draw an angled isometric monitor on the far side of the desk
  const drawMonitor = (bStart: number, bLen: number, h: number, motif: string) => {
    const midB = bStart + bLen / 2;
    // Stand base + neck
    box(10.5, midB - 2, deskH + 1, 3, 4, 1, {
      top: "#7c92ad",
      left: "#5c728c",
      right: "#435870",
      outline: INK,
    });
    box(11.5, midB - 0.8, deskH + 2, 1.5, 1.6, 3, {
      top: "#687e99",
      left: "#4f647d",
      right: "#3b4e66",
    });
    // Monitor casing
    box(10.5, bStart, deskH + 4, 2.2, bLen, h, {
      top: "#4e6480",
      left: "#394d66",
      right: "#27384d",
      outline: INK,
    });
    // Screen face (facing the agent side -a, visible cleanly in iso projection!)
    // Actually in iso view, the viewer sees the +a / back of monitor OR if monitor is placed slightly toward back (-b) angled along a, viewer sees the SCREEN FACE!
    // Wait: let's place the monitor along the upper-far corner so its glowing screen faces BOTH the agent AND the viewer!
    const scrBg = active ? "#1d3b5c" : "#253952";
    const scrGlow = active ? "#7ef2e2" : "#6bb6e6";
    // Draw screen glow strip along front bezel edge + visible inner screen if angled
    quad(
      [
        [10.2, bStart + 1, deskH + 5],
        [10.2, bStart + bLen - 1, deskH + 5],
        [10.2, bStart + bLen - 1, deskH + 4 + h - 1],
        [10.2, bStart + 1, deskH + 4 + h - 1],
      ],
      scrBg,
    );
    // Tiny visible UI graphic pixels on top/side bezel + screen
    const s0 = pt(10.2, bStart + 2, deskH + 7);
    const s1 = pt(10.2, bStart + bLen - 2, deskH + 7);
    const s2 = pt(10.2, bStart + 2, deskH + 10);
    const s3 = pt(10.2, bStart + bLen - 3, deskH + 10);
    c.line(s0[0], s0[1], s1[0], s1[1], motif === "filter" ? "#fb7185" : scrGlow);
    c.line(s2[0], s2[1], s3[0], s3[1], active ? "#fde047" : spec.accentColor);
    if (active) {
      // Soft screen halo
      const halo = pt(10, midB, deskH + 4 + h / 2);
      c.ellipse(halo[0], halo[1], 7, 5, "#93e5ff", 42);
    }
  };

  // Better Isometric Monitor that faces the VIEWER + AGENT (mounted along the far-upper desk corner!)
  const drawVisibleMonitor = (aStart: number, aLen: number, bPos: number, h: number, motif: string) => {
    const midA = aStart + aLen / 2;
    // Stand
    box(midA - 2, bPos - 1, deskH + 1, 4, 3, 1, {
      top: "#8098b3",
      left: "#5e7691",
      right: "#445a73",
      outline: INK,
    });
    box(midA - 0.8, bPos, deskH + 2, 1.6, 1.5, 3, {
      top: "#6b829e",
      left: "#4f6580",
      right: "#3c5069",
    });
    // Monitor body (faces +b = toward the viewer/front!)
    box(aStart, bPos, deskH + 4, aLen, 2.2, h, {
      top: "#556e8c",
      left: "#384e69",
      right: "#27384d",
      outline: INK,
    });
    // Glowing front screen facing viewer!
    const screenFill = active ? "#183857" : "#243a54";
    quad(
      [
        [aStart + 1, bPos + 2.3, deskH + 5],
        [aStart + aLen - 1, bPos + 2.3, deskH + 5],
        [aStart + aLen - 1, bPos + 2.3, deskH + 3 + h],
        [aStart + 1, bPos + 2.3, deskH + 3 + h],
      ],
      screenFill,
    );

    // Role-specific crisp pixel screen UI!
    const hi1 = active ? "#7ef5df" : "#7cc8f5";
    const hi2 = active ? "#fde068" : spec.accentColor;
    if (motif === "chart" || motif === "dashboard" || motif === "sliders") {
      // Rising pixel bar chart / sliders
      const bars = [3, 6, 4, 8];
      bars.forEach((bh, idx) => {
        const bx = aStart + 1.8 + idx * 1.9;
        const p0 = pt(bx, bPos + 2.4, deskH + 6);
        const p1 = pt(bx, bPos + 2.4, deskH + 6 + Math.min(bh, h - 4));
        c.line(p0[0], p0[1], p1[0], p1[1], idx === 3 ? hi2 : hi1);
      });
    } else if (motif === "filter") {
      // Coral funnel icon
      const f1 = pt(aStart + 2, bPos + 2.4, deskH + h + 1);
      const f2 = pt(aStart + aLen - 2, bPos + 2.4, deskH + h + 1);
      const f3 = pt(midA, bPos + 2.4, deskH + 6);
      c.line(f1[0], f1[1], f2[0], f2[1], "#fb7185");
      c.line(f1[0], f1[1], f3[0], f3[1], "#fda4af");
      c.line(f2[0], f2[1], f3[0], f3[1], "#fda4af");
    } else if (motif === "mockup" || motif === "listing" || motif === "launch") {
      // Product card + text lines
      quad(
        [
          [aStart + 1.5, bPos + 2.4, deskH + 6.5],
          [aStart + 4.8, bPos + 2.4, deskH + 6.5],
          [aStart + 4.8, bPos + 2.4, deskH + 3 + h - 1.5],
          [aStart + 1.5, bPos + 2.4, deskH + 3 + h - 1.5],
        ],
        hi2,
      );
      for (let r = 0; r < 3; r++) {
        const l0 = pt(aStart + 5.6, bPos + 2.4, deskH + 7 + r * 2);
        const l1 = pt(aStart + aLen - 1.6, bPos + 2.4, deskH + 7 + r * 2);
        c.line(l0[0], l0[1], l1[0], l1[1], hi1);
      }
    } else {
      // Ledger / autobid / tags code & data rows
      for (let r = 0; r < 3; r++) {
        const l0 = pt(aStart + 1.6, bPos + 2.4, deskH + 6.5 + r * 2.2);
        const l1 = pt(aStart + aLen - (r === 1 ? 3 : 1.6), bPos + 2.4, deskH + 6.5 + r * 2.2);
        c.line(l0[0], l0[1], l1[0], l1[1], r === 1 ? hi2 : hi1);
      }
    }

    if (active) {
      const center = pt(midA, bPos + 3, deskH + 4 + h / 2);
      c.ellipse(center[0], center[1], 8, 5, "#8ce8ff", 38);
    }
  };

  // Monitor configurations per desk style (both dual-monitor wings sit along upper edge!)
  if (spec.deskStyle === "exec_dual") {
    drawVisibleMonitor(3.0, 7.2, -halfLen + 1.5, 10, spec.screenMotif);
    drawMonitor(-halfLen + 4.5, 7.2, 10, "terminal");
  } else if (spec.deskStyle === "tech_dual") {
    drawVisibleMonitor(3.0, 7.5, -halfLen + 1.5, 10, spec.screenMotif);
    // Vertical secondary code/rules monitor tucked cleanly at back-right corner!
    drawMonitor(-halfLen + 5.5, 5.2, 13, "autobid");
  } else if (spec.deskStyle === "clean_wide" || spec.deskStyle === "drafting") {
    drawVisibleMonitor(3.5, 10.5, -halfLen + 1.5, 11, spec.screenMotif);
  } else {
    drawVisibleMonitor(4.5, 9.5, -halfLen + 1.5, 10, spec.screenMotif);
  }

  // Bespoke Role-Specific Desk Props (front-right corner of desk, always clearly readable!)
  const pB = halfLen - 5.5;
  switch (spec.propKind) {
    case "ledgers_lamp": {
      // Stacked emerald & cream accounting ledgers
      box(6, pB - 2, deskH + 1, 6, 5, 2, { top: "#3f9c7f", left: "#2d7a62", right: "#215c4a", outline: INK });
      box(6.5, pB - 1.5, deskH + 3, 5.5, 4.5, 2, { top: "#f5ebd6", left: "#ddd0b4", right: "#bfb093", outline: INK_SOFT });
      // Brass banker's desk lamp on L-wing!
      const lp = pt(-3, halfLen - 2.5, deskH + 1);
      c.rect(lp[0] - 2, lp[1] - 1, 5, 2, "#b58636");
      c.line(lp[0], lp[1] - 1, lp[0], lp[1] - 8, "#cfa04e");
      if (active) c.ellipse(lp[0], lp[1] - 8, 7, 5, "#ffe484", 72);
      c.rect(lp[0] - 3, lp[1] - 10, 7, 3, "#2d8a63");
      c.rectOutline(lp[0] - 3, lp[1] - 10, 7, 3, "#1b4d38");
      c.rect(lp[0] - 2, lp[1] - 7, 5, 1, "#ffe896");
      break;
    }
    case "easel_reports": {
      // Stack of crisp analytics reports + coffee tumbler
      box(7, pB - 1, deskH + 1, 5, 4, 2, { top: "#ffffff", left: "#dbe7f4", right: "#b8cce0", outline: INK_SOFT });
      const tum = pt(5, pB + 3, deskH + 1);
      c.rect(tum[0] - 1, tum[1] - 5, 3, 5, "#3b76b8");
      c.rect(tum[0] - 1, tum[1] - 6, 3, 1, "#d9e8f6");
      // Mini tabletop KPI easel card
      box(10, pB + 1, deskH + 1, 2.5, 4, 6, { top: "#ffffff", left: "#edf6ff", right: "#c4daf0", outline: INK_SOFT });
      const ec = pt(10.5, pB + 3, deskH + 4);
      c.line(ec[0] - 1, ec[1] + 1, ec[0] + 1, ec[1] - 1, "#22c55e");
      break;
    }
    case "sticky_binder": {
      // Blue guide binder + yellow sticky-note stand
      box(7, pB - 1, deskH + 1, 6, 4.5, 2.5, { top: "#5ca0d6", left: "#3e7cb0", right: "#2d5f8a", outline: INK });
      const sn = pt(11, pB + 3, deskH + 1);
      c.rect(sn[0] - 2, sn[1] - 5, 5, 5, "#fde068");
      c.rectOutline(sn[0] - 2, sn[1] - 5, 5, 5, "#a68526");
      c.px(sn[0], sn[1] - 3, "#d97706");
      break;
    }
    case "bot_rgb": {
      // Mini pixel robot figurine + energy mug
      const bot = pt(10, pB + 1, deskH + 1);
      c.rect(bot[0] - 2, bot[1] - 6, 5, 4, "#94a3b8");
      c.rectOutline(bot[0] - 2, bot[1] - 6, 5, 4, INK);
      c.px(bot[0] - 1, bot[1] - 4, active ? "#38bdf8" : "#60a5fa");
      c.px(bot[0] + 1, bot[1] - 4, active ? "#38bdf8" : "#60a5fa");
      c.rect(bot[0] - 1, bot[1] - 2, 3, 2, "#6366f1");
      c.px(bot[0], bot[1] - 7, "#fbbf24");
      break;
    }
    case "dial_lamp": {
      // Physical precision bid-dial pad + warm studio desk lamp
      box(6, pB - 2, deskH + 1, 4.5, 4.5, 1.5, { top: "#475569", left: "#334155", right: "#1e293b", outline: INK });
      const dl = pt(8, pB, deskH + 3);
      c.ellipse(dl[0], dl[1], 2, 1, "#f59e0b");
      // Warm amber gooseneck lamp
      const lp = pt(11, pB + 2.5, deskH + 1);
      c.rect(lp[0] - 2, lp[1] - 1, 4, 2, "#596a80");
      c.line(lp[0], lp[1] - 1, lp[0] - 2, lp[1] - 9, "#70849e");
      if (active) c.ellipse(lp[0] - 3, lp[1] - 9, 7, 5, "#ffe58f", 72);
      c.rect(lp[0] - 5, lp[1] - 11, 5, 3, "#e6a049");
      c.rectOutline(lp[0] - 5, lp[1] - 11, 5, 3, "#7a4e1a");
      break;
    }
    case "shredder_stamp": {
      // Mini desk filter/inbox tray + red stamp
      box(7, pB - 1, deskH + 1, 5, 5, 3.5, { top: "#f1f5f9", left: "#cbd5e1", right: "#94a3b8", outline: INK_SOFT });
      const st = pt(6, pB + 3, deskH + 1);
      c.rect(st[0] - 2, st[1] - 2, 4, 2, "#e11d48");
      c.rect(st[0] - 1, st[1] - 5, 2, 3, "#8b5a34");
      break;
    }
    case "cork_succulent": {
      // Mini potted succulent + yellow star tag stand
      const sp = pt(9, pB + 1.5, deskH + 1);
      drawPottedPlant(c, sp[0], sp[1], "mini", "terracotta");
      const tg = pt(6, pB - 1.5, deskH + 1);
      c.rect(tg[0] - 2, tg[1] - 5, 4, 4, "#facc15");
      c.rectOutline(tg[0] - 2, tg[1] - 5, 4, 4, "#a16207");
      break;
    }
    case "boxes_flag": {
      // Stacked mini Amazon cardboard launch boxes + tiny blue launch pennant!
      box(7.5, pB - 1, deskH + 1, 5.5, 5.5, 4.5, { top: "#e5ba86", left: "#ce9d66", right: "#ae7c48", outline: WOOD_INK });
      box(8.2, pB - 0.5, deskH + 5.5, 4, 4, 3.2, { top: "#ecc696", left: "#d4a570", right: "#b58551", outline: WOOD_INK });
      const fl = pt(10, pB + 1.5, deskH + 9);
      c.line(fl[0], fl[1], fl[0], fl[1] - 6, INK_SOFT);
      c.poly([[fl[0], fl[1] - 6], [fl[0] + 5, fl[1] - 4], [fl[0], fl[1] - 2]], "#3b82f6");
      break;
    }
    case "tablet_swatches": {
      // Pen drawing tablet + stylus + colorful Pantone swatch fan!
      quad(
        [
          [5, pB - 3, deskH + 1],
          [11, pB - 3, deskH + 1],
          [11, pB + 2.5, deskH + 1],
          [5, pB + 2.5, deskH + 1],
        ],
        "#2d3748",
        255,
        INK,
      );
      quad(
        [
          [6, pB - 2, deskH + 1],
          [10, pB - 2, deskH + 1],
          [10, pB + 1.5, deskH + 1],
          [6, pB + 1.5, deskH + 1],
        ],
        active ? "#c084fc" : "#a78bfa",
      );
      // Swatch chips
      const sw = pt(11, pB + 3.5, deskH + 1);
      c.rect(sw[0] - 2, sw[1] - 3, 2, 3, "#f472b6");
      c.rect(sw[0], sw[1] - 4, 2, 4, "#fbbf24");
      c.rect(sw[0] + 2, sw[1] - 3, 2, 3, "#34d399");
      break;
    }
    case "catalog_lamp": {
      // Stack of product catalogs + warm brass lamp + tiny bud vase
      box(6.5, pB - 2, deskH + 1, 5.5, 4.5, 2.5, { top: "#f08a73", left: "#cf6852", right: "#a84c39", outline: "#63281d" });
      const lp = pt(11, pB + 2, deskH + 1);
      c.rect(lp[0] - 2, lp[1] - 1, 4, 2, "#b58636");
      c.line(lp[0], lp[1] - 1, lp[0] - 1, lp[1] - 9, "#cfa04e");
      if (active) c.ellipse(lp[0] - 2, lp[1] - 9, 7, 5, "#ffe596", 72);
      c.rect(lp[0] - 4, lp[1] - 11, 5, 3, "#fde6a2");
      c.rectOutline(lp[0] - 4, lp[1] - 11, 5, 3, "#8a6627");
      const vs = pt(5, pB + 3, deskH + 1);
      c.rect(vs[0] - 1, vs[1] - 3, 3, 3, "#ffffff");
      c.px(vs[0], vs[1] - 4, "#4ade80");
      c.px(vs[0], vs[1] - 5, "#fb7185");
      break;
    }
    default: {
      box(7, pB - 1, deskH + 1, 5, 4.5, 2, { top: "#93c5fd", left: "#60a5fa", right: "#3b82f6", outline: INK });
      break;
    }
  }

  return c;
}

// ---------------------------------------------------------------------------
// Expressive Chibi Isometric Character Sprite Sheet (6 frames x 9 rows, 66x66 — ~18% larger)
// ---------------------------------------------------------------------------
export const CHAR_CELL = 66;
export const CHAR_FRAMES = 6;
export const CHAR_ROWS = 9;
// Row indices:
// 0: idle-blink   (gentle breathing + natural blink)
// 1: idle-coffee  (lifts signature mug, sips with rising steam, lowers)
// 2: idle-swivel  (swivels playfully left & right in ergonomic office chair)
// 3: idle-stretch (raises both arms high overhead in a cozy stretch)
// 4: typing       (energetic alternating hands typing + subtle screen light)
// 5: processing   (leans in inspecting data + floating pixel bar/spark)
// 6: talking      (head tilt + hand gesture + animated pixel speech bubble)
// 7: done         (happy celebratory bounce + fist pump + emerald/gold star)
// 8: error        (concerned droop + crisp coral ! pixel bubble)

type AnimRow =
  | "idle-blink"
  | "idle-coffee"
  | "idle-swivel"
  | "idle-stretch"
  | "typing"
  | "processing"
  | "talking"
  | "done"
  | "error";

const ANIM_ROWS: AnimRow[] = [
  "idle-blink",
  "idle-coffee",
  "idle-swivel",
  "idle-stretch",
  "typing",
  "processing",
  "talking",
  "done",
  "error",
];

function drawCharacterFrame(spec: AgentArtSpec, anim: AnimRow, frame: number): PixelCanvas {
  const c = new PixelCanvas(CHAR_CELL, CHAR_CELL);
  const dir = spec.facing === "se" ? 1 : -1; // +1 faces down-right, -1 faces down-left

  // Center anchor of seated character inside 66x66 cell (~18% larger chibi silhouette)
  const cx = 33;
  const seatY = 47;

  // Per-animation body/head/swivel offsets
  let headDy = 0;
  let headDx = 0;
  let bodyDy = 0;
  let swivelShift = 0; // -2..+2 chair swivel rotation cue
  let eyes: "open" | "blink" | "happy" | "focused" | "worried" = "open";
  let mouth: "smile" | "sip" | "talk" | "open" | "flat" = "smile";

  if (anim === "idle-blink") {
    bodyDy = frame === 2 || frame === 3 ? 1 : 0;
    headDy = bodyDy;
    if (frame === 4) eyes = "blink";
  } else if (anim === "idle-coffee") {
    if (frame === 2 || frame === 3) {
      headDy = -1;
      eyes = "happy";
      mouth = "sip";
    } else if (frame === 4) {
      eyes = "happy";
    }
  } else if (anim === "idle-swivel") {
    const seq = [0, -2, -3, 0, 2, 1];
    swivelShift = seq[frame] * dir;
    headDx = Math.round(swivelShift * 0.7);
  } else if (anim === "idle-stretch") {
    if (frame === 1 || frame === 4) {
      headDy = -1;
      bodyDy = -1;
    } else if (frame === 2 || frame === 3) {
      headDy = -2;
      bodyDy = -1;
      eyes = "happy";
      mouth = "open";
    }
  } else if (anim === "typing") {
    headDx = dir;
    headDy = frame % 2 === 0 ? 1 : 0;
    bodyDy = 1;
    eyes = "focused";
    mouth = "flat";
  } else if (anim === "processing") {
    headDx = dir;
    headDy = frame === 2 || frame === 3 ? 1 : 0;
    eyes = "focused";
    mouth = "flat";
  } else if (anim === "talking") {
    headDy = frame % 2 === 0 ? 0 : -1;
    mouth = frame % 2 === 1 ? "talk" : "smile";
  } else if (anim === "done") {
    const bounce = [0, -2, -3, -2, -1, 0];
    headDy = bounce[frame];
    bodyDy = Math.round(bounce[frame] * 0.6);
    eyes = frame >= 1 && frame <= 4 ? "happy" : "open";
    mouth = frame >= 1 && frame <= 4 ? "open" : "smile";
  } else if (anim === "error") {
    headDy = frame % 2 === 0 ? 1 : 2;
    bodyDy = 1;
    eyes = "worried";
    mouth = "flat";
  }

  // ---- 1. Office Swivel Chair (base, wheels, backrest behind character) ----
  // Floor shadow
  c.ellipse(cx, seatY + 10, 10, 4, "#24354f", 54);
  // 5-star caster legs
  c.line(cx, seatY + 5, cx, seatY + 9, INK);
  c.line(cx - 6, seatY + 10, cx + 6, seatY + 10, INK);
  c.line(cx - 4, seatY + 8, cx + 4, seatY + 11, INK_SOFT);
  c.px(cx - 6, seatY + 11, "#1e293b");
  c.px(cx + 6, seatY + 11, "#1e293b");
  c.px(cx, seatY + 11, "#1e293b");

  // Chair backrest (sits behind character on -dir side, shifts when swiveling! Taller executive back for analyst)
  const isLeader = spec.id === "analyst";
  const backX = cx - dir * 7 + Math.round(swivelShift * 0.6);
  const backH = isLeader ? 17 : 14;
  const backTopY = seatY - (isLeader ? 16 : 13) + bodyDy;
  c.rect(backX - 5, backTopY, 10, backH, spec.chairColor);
  c.rect(backX - 5 + (dir > 0 ? 0 : 7), backTopY, 3, backH, spec.chairShade);
  c.rect(backX - 4, backTopY - 1, 8, 2, shiftColor(spec.chairColor, 20, 20, 20));
  c.rectOutline(backX - 5, backTopY, 10, backH, INK);

  // Chair seat cushion
  c.ellipse(cx + Math.round(swivelShift * 0.4), seatY + 3, 9, 4, spec.chairShade);
  c.ellipse(cx + Math.round(swivelShift * 0.4), seatY + 2, 8, 3, spec.chairColor);

  // ---- 2. Seated Legs & Shoes ----
  const legX = cx + dir * 2 + Math.round(swivelShift * 0.5);
  c.rect(legX - 5, seatY - 1 + bodyDy, 10, 5, spec.pants);
  c.rect(legX + dir * 2 - 2, seatY + 2 + bodyDy, 6, 6, shiftColor(spec.pants, -14, -14, -12));
  c.rect(legX + dir * 3 - 2, seatY + 7 + bodyDy, 6, 3, "#26334a");
  c.px(legX + dir * 4, seatY + 7 + bodyDy, "#4e6282");

  // ---- 3. Back Hair Layer (for long, ponytail, bob, waves, bun) ----
  const headCx = cx + headDx + Math.round(swivelShift * 0.4);
  const headCy = seatY - 18 + headDy;

  if (spec.hairStyle === "longclip" || spec.hairStyle === "beret") {
    c.ellipse(headCx - dir * 3, headCy + 4, 7, 9, spec.hair);
    c.ellipse(headCx + dir * 2, headCy + 5, 6, 7, spec.hair);
  } else if (spec.hairStyle === "ponytail") {
    const bounceY = anim === "done" || anim === "typing" ? (frame % 2) : 0;
    c.ellipse(headCx - dir * 8, headCy - 2 + bounceY, 4.5, 5.5, spec.hair);
    c.ellipse(headCx - dir * 9, headCy + 2 + bounceY, 3.5, 4.5, spec.hair);
    c.rect(headCx - dir * 6 - 1, headCy - 4 + bounceY, 3, 2, "#8ee6ce");
  } else if (spec.hairStyle === "bun") {
    c.ellipse(headCx - dir * 2, headCy - 10, 4.5, 3.5, spec.hair);
    c.px(headCx - dir * 2, headCy - 11, spec.hairLight);
    c.rect(headCx - dir * 2 - 2, headCy - 8, 5, 1, "#f2d28b");
  }

  // ---- 4. Torso & Bespoke Outfit ----
  const torsoY = seatY - 10 + bodyDy;
  const torsoX = cx + Math.round(swivelShift * 0.4);
  c.ellipse(torsoX, torsoY + 4, 8, 6.5, spec.outfitTop);
  c.rect(torsoX - 7, torsoY + 1, 4, 7, spec.outfitShade);
  c.rect(torsoX - 6, torsoY + 7, 12, 3, spec.outfitShade);

  // Outfit-specific details
  if (spec.outfitKind === "blazer" || spec.outfitKind === "cardigan" || spec.outfitKind === "vest") {
    // Crisp shirt V-neck / collar
    c.poly(
      [
        [torsoX + dir * 1 - 2, torsoY - 1],
        [torsoX + dir * 1 + 2, torsoY - 1],
        [torsoX + dir * 1, torsoY + 5],
      ],
      spec.outfitAccent,
    );
    if (spec.outfitKind === "blazer") {
      // Little tie!
      c.line(torsoX + dir * 1, torsoY + 1, torsoX + dir * 1, torsoY + 6, "#e06d53");
    }
    if (spec.outfitKind === "vest") {
      // Lanyard pop
      c.px(torsoX + dir * 2, torsoY + 5, "#e07a5f");
    }
  } else if (spec.outfitKind === "hoodie") {
    // Hoodie drawstrings + collar rim
    c.rect(torsoX - 3, torsoY - 1, 7, 2, spec.outfitShade);
    c.line(torsoX + dir * 1 - 1, torsoY + 1, torsoX + dir * 1 - 1, torsoY + 4, spec.outfitAccent);
    c.line(torsoX + dir * 1 + 1, torsoY + 1, torsoX + dir * 1 + 1, torsoY + 4, spec.outfitAccent);
  } else if (spec.outfitKind === "apron") {
    // Artist cream apron bib & straps
    c.rect(torsoX - 3 + dir, torsoY + 1, 6, 7, spec.outfitAccent);
    c.px(torsoX - 2 + dir, torsoY, spec.outfitAccent);
    c.px(torsoX + 2 + dir, torsoY, spec.outfitAccent);
  } else if (spec.outfitKind === "denim" || spec.outfitKind === "bomber") {
    // Open jacket front showing bright inner tee
    c.rect(torsoX + dir * 1 - 1, torsoY, 3, 7, spec.outfitAccent);
  } else {
    // Cozy collar
    c.rect(torsoX - 2 + dir, torsoY - 1, 5, 2, spec.outfitAccent);
  }

  // ---- 5. Far Arm (behind/side) ----
  const drawArm = (
    sx: number,
    sy: number,
    ex: number,
    ey: number,
    sleeveCol: string,
    handCol: string,
  ) => {
    const mx = Math.round((sx + ex) / 2);
    const my = Math.round((sy + ey) / 2);
    // Sleeve segment
    for (let o = -1; o <= 1; o++) {
      c.line(sx, sy + o, mx, my + o, sleeveCol);
    }
    // Forearm / hand
    c.line(mx, my, ex, ey, handCol);
    c.line(mx, my + 1, ex, ey + 1, handCol);
    c.rect(ex - 1, ey - 1, 3, 3, handCol);
  };

  // Neck
  c.rect(headCx - 2, headCy + 5, 4, 3, spec.skinShade);

  // ---- 6. Expressive Chibi Head (3/4 Front View, enlarged ~18% for clear faces!) ----
  c.ellipse(headCx, headCy, 8.2, 7.2, spec.skin);
  c.ellipse(headCx - dir * 2, headCy + 3, 6, 3.5, spec.skinShade);
  c.ellipse(headCx + dir * 1, headCy - 1, 6.5, 5.5, spec.skin);

  // Cute pastel blush cheeks!
  c.px(headCx + dir * 5, headCy + 2, "#f0998d");
  c.px(headCx - dir * 1, headCy + 2, "#f0998d");

  // Eyes (positioned in 3/4 view toward `dir`)
  const eyeY = headCy;
  const eyeNearX = headCx + dir * 4;
  const eyeFarX = headCx + dir * 0;

  if (eyes === "blink") {
    c.line(eyeNearX - 1, eyeY + 1, eyeNearX + 1, eyeY + 1, INK);
    c.line(eyeFarX - 1, eyeY + 1, eyeFarX + 1, eyeY + 1, INK);
  } else if (eyes === "happy") {
    // Cheerful curved ^ ^ eyes
    c.px(eyeNearX - 1, eyeY + 1, INK);
    c.px(eyeNearX, eyeY, INK);
    c.px(eyeNearX + 1, eyeY + 1, INK);
    c.px(eyeFarX - 1, eyeY + 1, INK);
    c.px(eyeFarX, eyeY, INK);
    c.px(eyeFarX + 1, eyeY + 1, INK);
  } else if (eyes === "worried") {
    c.rect(eyeNearX, eyeY, 2, 2, INK);
    c.rect(eyeFarX, eyeY, 2, 2, INK);
    c.line(eyeNearX - 1, eyeY - 2, eyeNearX + 1, eyeY - 1, INK_SOFT);
    c.line(eyeFarX - 1, eyeY - 1, eyeFarX + 1, eyeY - 2, INK_SOFT);
  } else {
    // Expressive 2x2 eyes with 1px white sparkle glint!
    c.rect(eyeNearX, eyeY - 1, 2, 2, INK);
    c.rect(eyeFarX, eyeY - 1, 2, 2, INK);
    c.px(eyeNearX, eyeY - 1, "#ffffff");
    c.px(eyeFarX, eyeY - 1, "#ffffff");
    if (eyes === "focused") {
      // Determined brows
      c.line(eyeNearX - 1, eyeY - 2, eyeNearX + 1, eyeY - 2, spec.hair);
      c.line(eyeFarX - 1, eyeY - 2, eyeFarX + 1, eyeY - 2, spec.hair);
    }
  }

  // Mouth
  const mouthX = headCx + dir * 2;
  const mouthY = headCy + 3;
  if (mouth === "open") {
    c.rect(mouthX, mouthY, 2, 2, "#c75d5d");
  } else if (mouth === "talk") {
    c.rect(mouthX, mouthY, 2, 1, "#b85656");
  } else if (mouth === "sip") {
    c.px(mouthX + dir, mouthY, "#a35555");
  } else if (mouth === "smile") {
    c.px(mouthX, mouthY, "#a8615c");
    c.px(mouthX + dir, mouthY, "#a8615c");
  } else {
    c.px(mouthX, mouthY, "#9c635f");
  }

  // Glasses (crisp frames around eyes, never covering pupils!)
  if (spec.glasses === "round") {
    c.rectOutline(eyeNearX - 1, eyeY - 2, 4, 4, "#c99638");
    c.rectOutline(eyeFarX - 1, eyeY - 2, 4, 4, "#c99638");
    c.px(headCx + dir * 2, eyeY - 1, "#c99638");
  } else if (spec.glasses === "rect") {
    c.rectOutline(eyeNearX - 1, eyeY - 2, 4, 4, "#7ea4cc");
    c.rectOutline(eyeFarX - 1, eyeY - 2, 4, 4, "#7ea4cc");
    c.px(headCx + dir * 2, eyeY - 1, "#7ea4cc");
  }

  // ---- 7. Front Hair & Headwear (10 Completely Distinct Silhouettes, keeping eyes crisp!) ----
  // Base hair crown (lifted cleanly above eyebrows so eyes always sparkle!)
  c.ellipse(headCx - dir * 1, headCy - 5.5, 7.5, 3.8, spec.hair);
  // Side temple lock behind ear (never covers eyes)
  c.rect(headCx - dir * 6 - 1, headCy - 5, 3, 7, spec.hair);
  // Hair specular shine pixels
  c.line(headCx - 3, headCy - 7, headCx + 2, headCy - 7, spec.hairLight);

  if (spec.hairStyle === "sidepart") {
    c.poly(
      [
        [headCx - 5, headCy - 7],
        [headCx + 5, headCy - 6],
        [headCx + dir * 4, headCy - 3],
        [headCx - dir * 2, headCy - 4],
      ],
      spec.hair,
    );
    c.px(headCx + dir * 2, headCy - 7, spec.hairLight);
  } else if (spec.hairStyle === "curly") {
    for (const [dx, dy] of [
      [-5, -7],
      [-2, -9],
      [2, -9],
      [5, -7],
      [-6, -4],
    ]) {
      c.ellipse(headCx + dx, headCy + dy, 3, 2.5, spec.hair);
      c.px(headCx + dx, headCy + dy - 1, spec.hairLight);
    }
  } else if (spec.hairStyle === "spiky") {
    for (const [dx, dy] of [
      [-5, -9],
      [-1, -11],
      [3, -10],
      [6, -7],
    ]) {
      c.poly(
        [
          [headCx + dx - 2, headCy - 5],
          [headCx + dx + 2, headCy - 5],
          [headCx + dx, headCy + dy],
        ],
        spec.hair,
      );
    }
    c.px(headCx - 1, headCy - 9, spec.hairLight);
  } else if (spec.hairStyle === "bob") {
    c.rect(headCx - dir * 7, headCy - 4, 3, 10, spec.hair);
    c.rect(headCx + dir * 6 - 1, headCy - 5, 2, 7, spec.hair);
    c.line(headCx - 4, headCy - 4, headCx + 4, headCy - 4, spec.hair);
  } else if (spec.hairStyle === "longclip") {
    c.rect(headCx - dir * 7, headCy - 4, 3, 12, spec.hair);
    // Golden hair clip!
    c.rect(headCx - dir * 3, headCy - 5, 3, 1, "#facc15");
  } else if (spec.hairStyle === "headphones") {
    // Sleek studio over-ear headphones band + glowing cyan earcup!
    c.line(headCx - 6, headCy - 6, headCx - 4, headCy - 10, "#3b82f6");
    c.line(headCx - 4, headCy - 10, headCx + 4, headCy - 10, "#3b82f6");
    c.line(headCx + 4, headCy - 10, headCx + 6, headCy - 6, "#3b82f6");
    c.rect(headCx - dir * 6 - 1, headCy - 2, 4, 5, "#1e293b");
    c.rect(headCx - dir * 6, headCy - 1, 2, 3, "#60a5fa");
  } else if (spec.hairStyle === "cap") {
    // Royal-blue baseball cap with brim!
    c.ellipse(headCx, headCy - 7, 7.5, 3.8, "#2d68b8");
    c.ellipse(headCx, headCy - 8, 5, 2.2, "#4c89db");
    // Cap brim facing forward
    c.rect(headCx + dir * 1 - (dir < 0 ? 7 : 0), headCy - 5, 9, 2, "#1f4e8f");
    c.px(headCx + dir * 2, headCy - 8, "#ffffff"); // mini cap emblem
  } else if (spec.hairStyle === "beret") {
    // Cozy pastel artist beret tilted stylishly!
    c.ellipse(headCx - dir * 2, headCy - 8, 8, 3.5, "#d9778c");
    c.ellipse(headCx - dir * 2, headCy - 9, 5, 2, "#f09fb0");
    c.px(headCx - dir * 3, headCy - 12, "#a84f64"); // beret stem
  }

  // ---- 8. Animated Arms, Hands & Action Props ----
  const shX = torsoX - dir * 3;
  const shY = torsoY + 1;
  const farShX = torsoX + dir * 5;
  const farShY = torsoY + 1;

  if (anim === "idle-stretch") {
    // Both arms raised high overhead in a cozy V-stretch (direction-aware, never crosses face!)
    const lift = frame === 0 || frame === 5 ? 2 : frame === 1 || frame === 4 ? -6 : -11;
    drawArm(shX, shY, headCx - dir * 8, headCy + lift, spec.outfitTop, spec.skin);
    drawArm(farShX, farShY, headCx + dir * 8, headCy + lift, spec.outfitShade, spec.skin);
  } else if (anim === "idle-coffee") {
    // Resting off-hand + animated coffee-drinking hand with steam!
    drawArm(farShX, farShY, torsoX + dir * 7, torsoY + 5, spec.outfitShade, spec.skin);
    const mugLift = [6, 1, -3, -3, 1, 6][frame];
    const handX = torsoX + dir * 6;
    const handY = torsoY + mugLift;
    drawArm(shX, shY, handX, handY, spec.outfitTop, spec.skin);
    // Cute ceramic mug in hand!
    const mx = handX + dir * 2;
    const my = handY - 2;
    c.rect(mx - 2, my - 2, 5, 5, spec.mugColor);
    c.rectOutline(mx - 2, my - 2, 5, 5, INK);
    c.px(mx, my - 1, "#7c4a27"); // coffee inside
    // Rising steam wisps during sip!
    if (frame >= 1 && frame <= 4) {
      const sy = my - 4 - (frame % 2);
      c.px(mx, sy, "#ffffff", 220);
      c.px(mx + 1, sy - 2, "#ffffff", 170);
      c.px(mx - 1, sy - 3, "#ffffff", 120);
    }
  } else if (anim === "typing") {
    // Fast alternating typing hands reaching toward keyboard!
    const lOff = frame % 2 === 0 ? -1 : 1;
    const rOff = frame % 2 === 0 ? 1 : -1;
    drawArm(farShX, farShY, torsoX + dir * 10, torsoY + 4 + rOff, spec.outfitShade, spec.skin);
    drawArm(shX, shY, torsoX + dir * 8, torsoY + 6 + lOff, spec.outfitTop, spec.skin);
    // Subtle cyan monitor light glint on glasses/forehead
    if (frame % 2 === 0) {
      c.px(headCx + dir * 5, headCy - 1, "#bae6fd", 170);
    }
  } else if (anim === "processing") {
    // One hand on chin thinking / other pointing toward data!
    drawArm(shX, shY, headCx + dir * 3, headCy + 4, spec.outfitTop, spec.skin);
    drawArm(farShX, farShY, torsoX + dir * 10, torsoY + 3 + (frame % 2), spec.outfitShade, spec.skin);
    // Floating pixel data-bars / analytics spark above!
    const bx = headCx + dir * 10;
    const by = headCy - 8;
    c.rect(bx - 4, by - 4, 9, 8, "#ffffff", 235);
    c.rectOutline(bx - 4, by - 4, 9, 8, "#2563eb");
    const h1 = 2 + (frame % 3);
    const h2 = 2 + ((frame + 1) % 3);
    const h3 = 2 + ((frame + 2) % 3);
    c.rect(bx - 2, by + 2 - h1, 1, h1, "#3b82f6");
    c.rect(bx, by + 2 - h2, 1, h2, "#10b981");
    c.rect(bx + 2, by + 2 - h3, 1, h3, "#f59e0b");
  } else if (anim === "talking") {
    // Gesturing hand + animated pixel speech bubble (`• • •`)
    const gest = [0, -3, -2, -4, -1, 0][frame];
    drawArm(shX, shY, torsoX + dir * 8, torsoY + 3 + gest, spec.outfitTop, spec.skin);
    drawArm(farShX, farShY, torsoX + dir * 7, torsoY + 6, spec.outfitShade, spec.skin);
    // Crisp pixel speech bubble above head!
    const bx = headCx + dir * 10;
    const by = headCy - 10;
    c.rect(bx - 6, by - 4, 13, 8, "#ffffff", 245);
    c.rectOutline(bx - 6, by - 4, 13, 8, "#2c4a70");
    // Speech tail
    c.px(bx - dir * 3, by + 4, "#ffffff");
    c.px(bx - dir * 4, by + 5, "#2c4a70");
    // Animated 3 bouncing pixel dots!
    for (let d = 0; d < 3; d++) {
      const dotLift = frame % 3 === d ? -1 : 0;
      c.rect(bx - 3 + d * 3, by + dotLift, 2, 2, frame % 3 === d ? "#2563eb" : "#94a3b8");
    }
  } else if (anim === "done") {
    // Celebratory fist pump + crisp emerald/gold pixel star!
    const raise = frame >= 1 && frame <= 4 ? -9 : 2;
    drawArm(shX, shY, torsoX + dir * 8, torsoY + raise, spec.outfitTop, spec.skin);
    drawArm(farShX, farShY, torsoX + dir * 6, torsoY + 5, spec.outfitShade, spec.skin);
    if (frame >= 1 && frame <= 4) {
      const sx = headCx + dir * 11;
      const sy = headCy - 10 - (frame % 2);
      c.line(sx - 3, sy, sx + 3, sy, "#10b981");
      c.line(sx, sy - 3, sx, sy + 3, "#10b981");
      c.px(sx, sy, "#fef08a");
      c.px(sx - 5, sy + 3, "#facc15");
    }
  } else if (anim === "error") {
    drawArm(shX, shY, torsoX + dir * 6, torsoY + 6, spec.outfitTop, spec.skin);
    drawArm(farShX, farShY, torsoX + dir * 5, torsoY + 6, spec.outfitShade, spec.skin);
    // Pixel coral alert bubble `!`
    const bx = headCx + dir * 10;
    const by = headCy - 10;
    c.rect(bx - 4, by - 5, 9, 9, "#fff1f2", 245);
    c.rectOutline(bx - 4, by - 5, 9, 9, "#be123c");
    c.rect(bx, by - 3, 1, 3, "#be123c");
    c.px(bx, by + 2, "#be123c");
  } else {
    // Relaxed seated idle-blink or idle-swivel arms
    drawArm(farShX, farShY, torsoX + dir * 7, torsoY + 6, spec.outfitShade, spec.skin);
    drawArm(shX, shY, torsoX + dir * 6, torsoY + 7, spec.outfitTop, spec.skin);
  }

  // Crisp 1px selective outer outline around entire character sprite!
  c.addOutline(INK, 210);
  return c;
}

// ---------------------------------------------------------------------------
// Crisp 64x64 Pixel Bust Portrait Generator (for Detail Drawer Header)
// ---------------------------------------------------------------------------
export const PORTRAIT_SIZE = 64;

function drawPortrait(spec: AgentArtSpec): PixelCanvas {
  const c = new PixelCanvas(PORTRAIT_SIZE, PORTRAIT_SIZE);
  // Soft studio gradient backdrop tinted to agent's role color
  const bgTop = shiftColor(spec.accentColor, 140, 140, 140);
  const bgBot = shiftColor(spec.accentColor, 105, 110, 118);
  c.rect(0, 0, 64, 34, bgTop);
  c.rect(0, 34, 64, 30, bgBot);
  c.ellipse(32, 28, 22, 20, "#ffffff", 95);

  const cx = 32;
  const cy = 30;

  // Back hair layer
  if (spec.hairStyle === "longclip" || spec.hairStyle === "beret") {
    c.ellipse(cx - 10, cy + 10, 9, 14, spec.hair);
    c.ellipse(cx + 10, cy + 10, 9, 14, spec.hair);
  } else if (spec.hairStyle === "ponytail") {
    c.ellipse(cx - 14, cy - 2, 6, 10, spec.hair);
    c.rect(cx - 12, cy - 8, 4, 3, "#8ee6ce");
  } else if (spec.hairStyle === "bun") {
    c.ellipse(cx, cy - 17, 7, 5, spec.hair);
    c.rect(cx - 4, cy - 15, 8, 1, "#f2d28b");
  }

  // Shoulders & Outfit
  c.ellipse(cx, 58, 19, 13, spec.outfitTop);
  c.ellipse(cx - 10, 60, 10, 10, spec.outfitShade);
  if (spec.outfitKind === "blazer" || spec.outfitKind === "cardigan" || spec.outfitKind === "vest") {
    c.poly([[cx - 6, 46], [cx + 6, 46], [cx, 58]], spec.outfitAccent);
    if (spec.outfitKind === "blazer") {
      c.rect(cx - 1, 48, 3, 12, "#e06d53");
      // Gold leader lapel pin for Business Analyst
      if (spec.id === "analyst") {
        c.rect(cx + 8, 52, 3, 3, "#facc15");
      }
    }
  } else if (spec.outfitKind === "apron") {
    c.rect(cx - 8, 48, 16, 16, spec.outfitAccent);
  } else if (spec.outfitKind === "hoodie") {
    c.rect(cx - 6, 46, 12, 4, spec.outfitShade);
    c.line(cx - 3, 49, cx - 3, 57, spec.outfitAccent);
    c.line(cx + 3, 49, cx + 3, 57, spec.outfitAccent);
  } else {
    c.rect(cx - 6, 45, 12, 4, spec.outfitAccent);
  }

  // Neck
  c.rect(cx - 4, 41, 8, 7, spec.skinShade);

  // Expressive Head
  c.ellipse(cx, cy, 13.5, 12.5, spec.skin);
  c.ellipse(cx, cy + 6, 11, 6, spec.skinShade);
  c.ellipse(cx, cy - 1, 12, 10.5, spec.skin);

  // Ears
  c.ellipse(cx - 13, cy + 1, 2.5, 3.5, spec.skinShade);
  c.ellipse(cx + 13, cy + 1, 2.5, 3.5, spec.skinShade);

  // Rosy cheeks
  c.ellipse(cx - 8, cy + 4, 2.5, 1.5, "#f0998d", 170);
  c.ellipse(cx + 8, cy + 4, 2.5, 1.5, "#f0998d", 170);

  // Eyes with crisp white catchlights
  c.rect(cx - 7, cy - 1, 3, 3, INK);
  c.rect(cx + 4, cy - 1, 3, 3, INK);
  c.px(cx - 7, cy - 1, "#ffffff");
  c.px(cx + 4, cy - 1, "#ffffff");
  // Eyebrows
  c.line(cx - 8, cy - 4, cx - 4, cy - 4, spec.hair);
  c.line(cx + 4, cy - 4, cx + 8, cy - 4, spec.hair);

  // Friendly smile
  c.line(cx - 2, cy + 6, cx + 2, cy + 6, "#a8615c");
  c.px(cx - 3, cy + 5, "#a8615c");
  c.px(cx + 3, cy + 5, "#a8615c");

  // Glasses
  if (spec.glasses === "round") {
    c.rectOutline(cx - 9, cy - 3, 7, 7, "#c99638");
    c.rectOutline(cx + 2, cy - 3, 7, 7, "#c99638");
    c.line(cx - 2, cy, cx + 2, cy, "#c99638");
  } else if (spec.glasses === "rect") {
    c.rectOutline(cx - 9, cy - 3, 7, 6, "#3b5270");
    c.rectOutline(cx + 2, cy - 3, 7, 6, "#3b5270");
    c.line(cx - 2, cy, cx + 2, cy, "#3b5270");
  }

  // Front Hair & Headwear
  c.ellipse(cx, cy - 10, 13.5, 6.5, spec.hair);
  c.rect(cx - 13, cy - 10, 4, 10, spec.hair);
  c.rect(cx + 10, cy - 10, 4, 10, spec.hair);
  c.line(cx - 6, cy - 13, cx + 5, cy - 13, spec.hairLight);

  if (spec.hairStyle === "curly") {
    for (const [dx, dy] of [[-9, -12], [-4, -15], [3, -15], [9, -12]]) {
      c.ellipse(cx + dx, cy + dy, 5, 4, spec.hair);
      c.px(cx + dx, cy + dy - 2, spec.hairLight);
    }
  } else if (spec.hairStyle === "spiky") {
    for (const [dx, dy] of [[-8, -16], [-2, -20], [5, -18], [10, -13]]) {
      c.poly([[cx + dx - 3, cy - 10], [cx + dx + 3, cy - 10], [cx + dx, cy + dy]], spec.hair);
    }
  } else if (spec.hairStyle === "bob" || spec.hairStyle === "longclip") {
    c.rect(cx - 14, cy - 8, 4, 18, spec.hair);
    c.rect(cx + 10, cy - 8, 4, 18, spec.hair);
    if (spec.hairStyle === "longclip") c.rect(cx - 9, cy - 9, 5, 2, "#facc15");
  } else if (spec.hairStyle === "headphones") {
    c.line(cx - 12, cy - 10, cx - 8, cy - 17, "#3b82f6");
    c.line(cx - 8, cy - 17, cx + 8, cy - 17, "#3b82f6");
    c.line(cx + 8, cy - 17, cx + 12, cy - 10, "#3b82f6");
    c.rect(cx - 16, cy - 4, 5, 9, "#1e293b");
    c.rect(cx + 11, cy - 4, 5, 9, "#1e293b");
    c.rect(cx - 15, cy - 2, 3, 5, "#60a5fa");
    c.rect(cx + 12, cy - 2, 3, 5, "#60a5fa");
  } else if (spec.hairStyle === "cap") {
    c.ellipse(cx, cy - 12, 13, 6, "#2d68b8");
    c.rect(cx - 10, cy - 10, 22, 3, "#1f4e8f");
    c.rect(cx - 1, cy - 14, 3, 2, "#ffffff");
  } else if (spec.hairStyle === "beret") {
    c.ellipse(cx - 2, cy - 13, 14, 6, "#d9778c");
    c.ellipse(cx - 2, cy - 15, 9, 3, "#f09fb0");
    c.rect(cx - 3, cy - 20, 2, 3, "#a84f64");
  }

  c.addOutline(INK, 220);
  return c;
}

// ---------------------------------------------------------------------------
// Ambient Office Sprite Strip (Steam Wisps for Coffee Bar & Lounge Table)
// ---------------------------------------------------------------------------
function buildAmbientSheet(): PixelCanvas {
  const frames = 6;
  const fw = 24;
  const fh = 24;
  const sheet = new PixelCanvas(fw * frames, fh);
  for (let f = 0; f < frames; f++) {
    const ox = f * fw + 12;
    const baseY = 20;
    for (let s = 0; s < 3; s++) {
      const phase = (f + s * 2) % frames;
      const y = baseY - phase * 3;
      const x = ox + Math.round(Math.sin((phase / frames) * Math.PI * 2 + s) * 2) + (s - 1) * 3;
      const alpha = Math.max(0, 210 - phase * 34);
      if (alpha > 20) {
        sheet.px(x, y, "#ffffff", alpha);
        sheet.px(x, y - 1, "#fffaf0", Math.round(alpha * 0.75));
      }
    }
  }
  return sheet;
}

// ---------------------------------------------------------------------------
// Main Build Runner + Composite Visual QA Preview
// ---------------------------------------------------------------------------
async function main(): Promise<void> {
  await fs.mkdir(OUTPUT_DIR, { recursive: true });

  // Remove stale legacy art files so public/agent-workspace stays spotless
  const existing = await fs.readdir(OUTPUT_DIR).catch(() => []);
  for (const file of existing) {
    if (file.endsWith("-desk.webp") || file.endsWith("-sprite.webp") || file === "office.webp") {
      await fs.unlink(path.join(OUTPUT_DIR, file)).catch(() => undefined);
    }
  }

  // 1. Unified Isometric Office Room
  const room = buildOfficeRoom();
  await room.saveWebp(path.join(OUTPUT_DIR, "office-room.webp"));

  // 2. Desks Sprite Sheet Atlas (11 columns x 2 rows: Row 0 idle, Row 1 active glow)
  const desksSheet = new PixelCanvas(DESK_CELL_W * AGENT_SPECS.length, DESK_CELL_H * 2);
  AGENT_SPECS.forEach((spec, col) => {
    desksSheet.blit(drawDeskCell(spec, false), col * DESK_CELL_W, 0);
    desksSheet.blit(drawDeskCell(spec, true), col * DESK_CELL_W, DESK_CELL_H);
  });
  await desksSheet.saveWebp(path.join(OUTPUT_DIR, "desks-sheet.webp"));

  // 3. Individual Character Sprite Sheets (6 frames x 9 animation rows)
  const charSamples = new Map<string, PixelCanvas>();
  for (const spec of AGENT_SPECS) {
    const sheet = new PixelCanvas(CHAR_CELL * CHAR_FRAMES, CHAR_CELL * CHAR_ROWS);
    ANIM_ROWS.forEach((anim, row) => {
      for (let frame = 0; frame < CHAR_FRAMES; frame++) {
        const frameImg = drawCharacterFrame(spec, anim, frame);
        sheet.blit(frameImg, frame * CHAR_CELL, row * CHAR_CELL);
        if (row === 0 && frame === 0) charSamples.set(spec.id, frameImg);
      }
    });
    await sheet.saveWebp(path.join(OUTPUT_DIR, `char-${spec.id}.webp`));
    await drawPortrait(spec).saveWebp(path.join(OUTPUT_DIR, `portrait-${spec.id}.webp`));
  }

  // 4. Ambient Coffee Steam Sprite Strip
  const ambient = buildAmbientSheet();
  await ambient.saveWebp(path.join(OUTPUT_DIR, "ambient-sheet.webp"));

  // 5. Optional 2x upscaled QA preview (pass --preview to export into scratch/)
  if (!process.argv.includes("--preview")) {
    console.log("Generated Cozy Isometric Pixel Art assets in", OUTPUT_DIR);
    return;
  }

  const preview = new PixelCanvas(STAGE_W, STAGE_H);
  preview.rect(0, 0, STAGE_W, STAGE_H, "#eaf2fb");
  preview.blit(room, 0, 0);

  // Station placements (exact same coordinates used in agent-workspace.tsx!)
  const placements: Array<{ id: string; gx: number; gy: number; demoAnim?: AnimRow; demoFrame?: number }> = [
    // Cluster 1: Finance & Analytics (Sage rug, prominent central-north leader zone)
    { id: "analyst", gx: 22, gy: 28, demoAnim: "processing", demoFrame: 2 },
    { id: "ledger", gx: 17, gy: 60, demoAnim: "idle-coffee", demoFrame: 2 },
    { id: "dashboard", gx: 46, gy: 70, demoAnim: "idle-blink", demoFrame: 0 },
    // Cluster 2: PPC Growth Pod (Coastal slate-blue rug, staggered 2-row island)
    { id: "autobid", gx: 58, gy: 20, demoAnim: "typing", demoFrame: 1 },
    { id: "manualbid", gx: 90, gy: 20, demoAnim: "idle-stretch", demoFrame: 2 },
    { id: "negative", gx: 118, gy: 32, demoAnim: "idle-swivel", demoFrame: 2 },
    { id: "salekw", gx: 72, gy: 62, demoAnim: "talking", demoFrame: 1 },
    { id: "newcamp", gx: 102, gy: 66, demoAnim: "done", demoFrame: 2 },
    // Cluster 3: Creative & Listing Studio (Peach-terracotta rug, south-west sunlit nook)
    { id: "mockup", gx: 32, gy: 104, demoAnim: "typing", demoFrame: 0 },
    { id: "listing", gx: 64, gy: 108, demoAnim: "idle-coffee", demoFrame: 3 },
  ];

  // Depth sort by screen Y (painter's algorithm)
  const sorted = placements
    .map((p) => {
      const [sx, sy] = iso(ROOM_OX, ROOM_OY, p.gx, p.gy, 0);
      return { ...p, sx, sy };
    })
    .sort((a, b) => a.sy - b.sy);

  for (const p of sorted) {
    const spec = AGENT_SPECS.find((s) => s.id === p.id)!;
    const isActiveDemo = p.demoAnim === "typing" || p.demoAnim === "processing" || p.demoAnim === "talking";
    const deskImg = drawDeskCell(spec, isActiveDemo);
    const charImg = drawCharacterFrame(spec, p.demoAnim ?? "idle-blink", p.demoFrame ?? 0);
    const deskX = p.sx - 48;
    const deskY = p.sy - 46;
    const charOffsetX = spec.facing === "se" ? -11 : 11;
    const charOffsetY = -12;
    preview.blit(charImg, p.sx - 33 + charOffsetX, p.sy - 44 + charOffsetY);
    preview.blit(deskImg, deskX, deskY);
  }

  const qaDir = path.join(ROOT, "scratch");
  await fs.mkdir(qaDir, { recursive: true });
  await sharp(Buffer.from(preview.data), {
    raw: { width: STAGE_W, height: STAGE_H, channels: 4 },
  })
    .resize(STAGE_W * 2, STAGE_H * 2, { kernel: sharp.kernel.nearest })
    .png()
    .toFile(path.join(qaDir, "workspace-preview-2x.png"));

  // Also export a 2x zoom sheet of all 10 characters (row 0, 1, 3, 4, 6, 7) for crisp visual inspection
  const showcase = new PixelCanvas(CHAR_CELL * 10, CHAR_CELL * 4);
  showcase.rect(0, 0, showcase.width, showcase.height, "#eef4fa");
  const sampleAnims: Array<[AnimRow, number]> = [
    ["idle-blink", 0],
    ["idle-coffee", 2],
    ["idle-stretch", 2],
    ["typing", 1],
  ];
  AGENT_SPECS.slice(0, 10).forEach((spec, i) => {
    sampleAnims.forEach(([anim, fr], r) => {
      showcase.blit(drawCharacterFrame(spec, anim, fr), i * CHAR_CELL, r * CHAR_CELL);
    });
  });
  await sharp(Buffer.from(showcase.data), {
    raw: { width: showcase.width, height: showcase.height, channels: 4 },
  })
    .resize(showcase.width * 2, showcase.height * 2, { kernel: sharp.kernel.nearest })
    .png()
    .toFile(path.join(qaDir, "workspace-chars-2x.png"));

  console.log("Generated Cozy Isometric Pixel Art assets in", OUTPUT_DIR);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
