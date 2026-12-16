// What makes the dashboard an installable app (docs/pwa.md), written into dist/ after the
// Vite build and page-lib.mjs:
//  - icons/: KOS's face on the dark tile at the sizes the platforms ask for (any, maskable,
//    and Apple's 180 px touch icon), drawn here from the face the dashboard animates;
//  - manifest.webmanifest, its colours KOS's own tokens;
//  - offline.html, what an installed app shows when KOS can't be reached;
//  - sw.js, the service worker, with this build's version and the files it starts with.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

import { COLOURS, EYE_PILL, EYE_DOT_R, KOS_SEED, LIGHT_COLOURS, eyeAt, lookOf, outline, smoothPolygon } from "@kos/shared";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

// —— icons ——

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const kos = lookOf(KOS_SEED);
const body = smoothPolygon(outline(kos.shape), 16);
const eyes = ["l", "r"].map((side) => eyeAt(side, kos.shape));

/** Whether a point of the face's 100-unit box is on an eye. */
function onEye(x, y) {
  for (const e of eyes) {
    const dx = x - e.x;
    const dy = y - e.y;
    if (kos.eyes === "round") {
      if (dx * dx + dy * dy <= EYE_DOT_R * EYE_DOT_R) return true;
      continue;
    }
    // A pill: a rectangle with its ends rounded by r.
    const hw = EYE_PILL.w / 2 - EYE_PILL.r;
    const hh = EYE_PILL.h / 2 - EYE_PILL.r;
    const qx = Math.max(Math.abs(dx) - hw, 0);
    const qy = Math.max(Math.abs(dy) - hh, 0);
    if (qx * qx + qy * qy <= EYE_PILL.r * EYE_PILL.r) return true;
  }
  return false;
}

/** Where the face's outline crosses a line across it, left to right. */
function crossings(y) {
  const xs = [];
  for (let i = 0; i < body.length; i++) {
    const [x1, y1] = body[i];
    const [x2, y2] = body[(i + 1) % body.length];
    if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
  }
  return xs.sort((a, b) => a - b);
}

/** The icon, `size` square: the dark tile edge to edge, the face `face` of its width, 4x4 samples a pixel. */
function draw(size, face) {
  const S = 4;
  const tile = rgb(COLOURS.bg);
  const fill = rgb(kos.fill);
  const ink = rgb(kos.ink);
  const scale = (size * face) / 100;
  const ox = size / 2 - 50 * scale;
  const oy = size / 2 - 50 * scale;
  const px = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) {
    const cover = new Float32Array(size);
    const eyeCover = new Float32Array(size);
    for (let sy = 0; sy < S; sy++) {
      const fy = (y + (sy + 0.5) / S - oy) / scale;
      const xs = crossings(fy);
      for (let x = 0; x < size; x++) {
        for (let sx = 0; sx < S; sx++) {
          const fx = (x + (sx + 0.5) / S - ox) / scale;
          let inside = false;
          for (const c of xs) if (c <= fx) inside = !inside;
          if (!inside) continue;
          if (onEye(fx, fy)) eyeCover[x] += 1;
          else cover[x] += 1;
        }
      }
    }
    for (let x = 0; x < size; x++) {
      const a = cover[x] / (S * S);
      const e = eyeCover[x] / (S * S);
      // A touch lighter at the top, as the toolbar icon is.
      const lift = 0.12 * (1 - (y + 0.5) / size);
      for (let c = 0; c < 3; c++) {
        const lit = fill[c] + (255 - fill[c]) * lift;
        px[(y * size + x) * 3 + c] = Math.round(tile[c] * (1 - a - e) + lit * a + ink[c] * e);
      }
    }
  }
  return png(size, px);
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (type, data) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length);
  head.write(type, 4, "ascii");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
  return Buffer.concat([head, data, tail]);
};
/** An opaque RGB PNG: Apple draws a transparent touch icon on black. */
function png(size, px) {
  const rows = [];
  for (let y = 0; y < size; y++) rows.push(Buffer.concat([Buffer.from([0]), px.subarray(y * size * 3, (y + 1) * size * 3)]));
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.writeUInt8(8, 8);
  header.writeUInt8(2, 9);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

const ICONS = [
  { file: "icon-192.png", size: 192, face: 0.95 },
  { file: "icon-512.png", size: 512, face: 0.95 },
  // Maskable: the face inside the middle 80% circle any mask keeps.
  { file: "maskable-512.png", size: 512, face: 0.7 },
  { file: "apple-touch-icon.png", size: 180, face: 0.9 },
];
mkdirSync(join(dist, "icons"), { recursive: true });
for (const icon of ICONS) writeFileSync(join(dist, "icons", icon.file), draw(icon.size, icon.face));

// —— the manifest ——

const manifest = {
  id: "/",
  name: "KOS",
  short_name: "KOS",
  description: "Your KOS: chats, asks, calendar and files.",
  start_url: "/#/chats",
  scope: "/",
  display: "standalone",
  orientation: "any",
  // The manifest takes one colour; KOS opens dark unless told otherwise, and the page sets its bar to the palette drawn.
  theme_color: COLOURS.bg,
  background_color: COLOURS.bg,
  icons: [
    { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
};
writeFileSync(join(dist, "manifest.webmanifest"), `${JSON.stringify(manifest, null, 2)}\n`);

// —— the offline page ——

const offline = readFileSync(join(root, "sw", "offline.html"), "utf8")
  .replaceAll("{{dark-bg}}", COLOURS.bg)
  .replaceAll("{{dark-text}}", COLOURS.text)
  .replaceAll("{{dark-muted}}", COLOURS.muted)
  .replaceAll("{{light-bg}}", LIGHT_COLOURS.bg)
  .replaceAll("{{light-text}}", LIGHT_COLOURS.text)
  .replaceAll("{{light-muted}}", LIGHT_COLOURS.muted)
  .replaceAll("{{accent}}", COLOURS.accent);
if (/\{\{[a-z-]+\}\}/.test(offline)) throw new Error("offline.html names a colour pwa.mjs does not fill");
writeFileSync(join(dist, "offline.html"), offline);

// —— the service worker ——

// What the page needs to start (its entry script, sheet and preloads) and the shell's own files.
const page = readFileSync(join(dist, "index.html"), "utf8");
const entry = [...new Set([...page.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))];
const precache = [...entry, "/offline.html", ...ICONS.map((i) => `/icons/${i.file}`)];
// The version is the build's: every fingerprinted name and the offline page.
const version = createHash("sha256")
  .update(readdirSync(join(dist, "assets")).sort().join("\n"))
  .update(offline)
  .digest("hex")
  .slice(0, 12);
await build({
  entryPoints: [join(root, "sw", "worker.ts")],
  outfile: join(dist, "sw.js"),
  bundle: true,
  format: "iife",
  minify: true,
  target: "chrome120",
  define: { __KOS_SHELL__: JSON.stringify({ version, precache }) },
  logLevel: "warning",
});
