/* eslint-disable no-console */
import fs from 'fs';
import path from 'path';

import sharp from 'sharp';

/**
 * Draws every picture of this program's own face from the numbers below: `pnpm build:icons`. The
 * pictures are kept in the repository, so a normal build does not need this. With a folder as argument
 * it draws them there instead; `make_icons_test.ts` compares those with the ones in the repository.
 *
 * A "B" whose stem runs out into the tail of a speech bubble. Upright strokes are fat, level strokes
 * are hairlines, as in the lettering of arf.io. Drawn for this program, not taken from a typeface.
 */
const ROOT = process.argv[2] || path.join(__dirname, '..');
const INK = '#1a130d';
const PAPER = '#faf3e3';
/** The mark stands in the middle of a square of this size */
const BOX = 68;
const HAIRLINE = 2.4;

/** Small pictures need thicker hairlines, or they vanish */
function mark(hairline = HAIRLINE) {
  const waist = 28;
  const n = (value: number) => Number(value.toFixed(2));
  const counter = (x: number, rx: number, top: number, bottom: number) =>
    `M25 ${n(top)}V${n(bottom)}H${x}A${rx} ${n((bottom - top) / 2)} 0 0 0 ${x} ${n(top)}Z`;
  return [
    `M13 5H34A15 11.5 0 0 1 34 ${waist}H37A18 13 0 0 1 37 54H25L13 63Z`,
    counter(32, 6, 5 + hairline, waist - hairline / 2),
    counter(35, 8, waist + hairline / 2, 54 - hairline),
  ].join('');
}

function svg(width: number, height: number, content: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${content}</svg>\n`;
}

function hairlineFor(pixels: number) {
  if (pixels <= 24) {
    return 5.4;
  }
  return pixels <= 48 ? 4 : HAIRLINE;
}

/** The mark on a tile, as the system shows it */
function tile(pixels: number) {
  const scale = pixels <= 24 ? 0.84 : 0.74;
  const edge = (BOX * (1 - scale)) / 2;
  return svg(
    BOX,
    BOX,
    `<rect width="${BOX}" height="${BOX}" rx="15" fill="${INK}"/><path transform="translate(${edge} ${edge}) scale(${scale})" d="${mark(hairlineFor(pixels))}" fill="${PAPER}"/>`
  );
}

const png = (pixels: number) =>
  sharp(Buffer.from(tile(pixels)), { density: (72 * pixels) / BOX })
    .resize(pixels, pixels)
    .png()
    .toBuffer();

/** One picture in an .ico: PNG for 256 pixels, a bitmap with an empty mask below that */
async function icoEntry(pixels: number) {
  if (pixels >= 256) {
    return png(pixels);
  }
  const rgba = await sharp(await png(pixels))
    .ensureAlpha()
    .raw()
    .toBuffer();
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(pixels, 4);
  header.writeInt32LE(pixels * 2, 8); // the picture and its mask
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const colours = Buffer.alloc(pixels * pixels * 4);
  for (let y = 0; y < pixels; y++) {
    for (let x = 0; x < pixels; x++) {
      const from = (y * pixels + x) * 4;
      const to = ((pixels - 1 - y) * pixels + x) * 4;
      colours[to] = rgba[from + 2];
      colours[to + 1] = rgba[from + 1];
      colours[to + 2] = rgba[from];
      colours[to + 3] = rgba[from + 3];
    }
  }
  return Buffer.concat([header, colours, Buffer.alloc(Math.ceil(pixels / 32) * 4 * pixels)]);
}

async function ico(sizes: Array<number>) {
  const pictures = await Promise.all(sizes.map(icoEntry));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  pictures.forEach((picture, i) => {
    const at = 6 + 16 * i;
    head[at] = sizes[i] % 256;
    head[at + 1] = sizes[i] % 256;
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(picture.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += picture.length;
  });
  return Buffer.concat([head, ...pictures]);
}

async function icns() {
  const kinds: Array<[string, number]> = [
    ['icp4', 16],
    ['icp5', 32],
    ['ic11', 32],
    ['ic12', 64],
    ['ic07', 128],
    ['ic08', 256],
    ['ic13', 256],
    ['ic09', 512],
    ['ic14', 512],
    ['ic10', 1024],
  ];
  const parts = await Promise.all(
    kinds.map(async ([kind, pixels]) => {
      const picture = await png(pixels);
      const head = Buffer.alloc(8);
      head.write(kind, 'latin1');
      head.writeUInt32BE(picture.length + 8, 4);
      return Buffer.concat([head, picture]);
    })
  );
  const head = Buffer.alloc(8);
  head.write('icns', 'latin1');
  head.writeUInt32BE(8 + parts.reduce((sum, part) => sum + part.length, 0), 4);
  return Buffer.concat([head, ...parts]);
}

/** The picture beside the first page of the Windows installer: a 24 bit bitmap */
async function sidebar(width: number, height: number) {
  const picture = svg(
    width,
    height,
    `<rect width="${width}" height="${height}" fill="${PAPER}"/><path transform="translate(-22 76) scale(3.1)" d="${mark()}" fill="${INK}"/>`
  );
  const rgb = await sharp(Buffer.from(picture)).removeAlpha().raw().toBuffer();
  const line = Math.ceil((width * 3) / 4) * 4;
  const bmp = Buffer.alloc(54 + line * height);
  bmp.write('BM', 'latin1');
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(width, 18);
  bmp.writeInt32LE(height, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  bmp.writeUInt32LE(line * height, 34);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 3;
      const to = 54 + (height - 1 - y) * line + x * 3;
      bmp[to] = rgb[from + 2];
      bmp[to + 1] = rgb[from + 1];
      bmp[to + 2] = rgb[from];
    }
  }
  return bmp;
}

/** The left side of the welcome window: the mark, larger than the window */
const hero = svg(
  1629,
  2160,
  `<rect width="1629" height="2160" fill="${INK}"/><path transform="translate(-260 -40) scale(35)" d="${mark(1.6)}" fill="${PAPER}"/>`
);

async function make() {
  const write = (file: string, content: Buffer | string) => {
    fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, file), content);
    console.log(file);
  };
  write('images/brand/mark.svg', svg(BOX, BOX, `<path d="${mark()}" fill="${INK}"/>`));
  write('images/brand/hero.svg', hero);
  write('images/brand/icon.png', await png(512));
  write('images/brand/icon_16.png', await png(16));
  write('images/brand/icon_32.png', await png(32));
  for (const pixels of [16, 32, 48, 64, 128, 256, 512, 1024]) {
    // eslint-disable-next-line no-await-in-loop
    write(`build/icons/${pixels}x${pixels}.png`, await png(pixels));
  }
  write('build/icon.ico', await ico([16, 24, 32, 48, 64, 128, 256]));
  write('build/icon-mac.icns', await icns());
  write('build/installer-sidebar.bmp', await sidebar(164, 314));
}

void make();
