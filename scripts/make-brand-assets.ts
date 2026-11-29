/**
 * Derives the building mark and app icons from the group's logo.
 * Run: npx tsx scripts/make-brand-assets.ts
 * Source: public/brand/ugff-logo.jpeg. Outputs: public/brand/ugff-mark.png,
 * app/icon.png, app/apple-icon.png, public/brand/icon-192.png, icon-512.png.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const root = process.cwd();
const logo = path.join(root, "public/brand/ugff-logo.jpeg");

// The building mark sits in the middle of the 500x500 logo (measured by eye).
const markBox = { left: 198, top: 200, width: 112, height: 120 };

const WHITE = { r: 255, g: 255, b: 255, alpha: 1 };

async function squareIcon(size: number, padding: number): Promise<Buffer> {
  const inner = size - padding * 2;
  const mark = await sharp(logo)
    .extract(markBox)
    .resize(inner, inner, { fit: "contain", background: WHITE })
    .png()
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background: WHITE } })
    .composite([{ input: mark, left: padding, top: padding }])
    .png()
    .toBuffer();
}

async function main() {
  mkdirSync(path.join(root, "public/brand"), { recursive: true });

  // Transparent-background mark for the top bar (28 px, shown at 2x).
  await sharp(logo)
    .extract(markBox)
    .resize(112, 120, { fit: "contain", background: WHITE })
    .png()
    .toFile(path.join(root, "public/brand/ugff-mark.png"));

  const outputs: [string, number, number][] = [
    ["public/brand/icon-192.png", 192, 24],
    ["public/brand/icon-512.png", 512, 64],
    ["app/icon.png", 512, 64],
    ["app/apple-icon.png", 180, 24],
  ];
  for (const [file, size, padding] of outputs) {
    await sharp(await squareIcon(size, padding)).toFile(path.join(root, file));
  }
  console.log("brand assets written");
}

main();
