import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';

import { pngFrom } from './made-up-home.mjs';

/** Two points beside each other and two below, with room at the end of each line, and one colour in the table. */
function screen(order, bits = 32) {
  const [header, table, lineSize] = [104, 12, 12];
  const xwd = Buffer.alloc(header + table + lineSize * 2, 0xee);
  const fields = { 0: header, 4: 2, 5: 2, 7: order, 11: bits, 12: lineSize, 19: 1 };
  Object.entries(fields).forEach(([i, value]) => xwd.writeUInt32BE(value, i * 4));
  [0x010203, 0x040506, 0x070809, 0x0a0b0c].forEach((colour, i) => {
    const at = header + table + Math.floor(i / 2) * lineSize + (i % 2) * 4;
    xwd[order === 0 ? 'writeUInt32LE' : 'writeUInt32BE'](colour, at);
  });
  return xwd;
}

test('makes a picture of the screen with the right colours, in both orders of the bytes', () => {
  for (const order of [0, 1]) {
    const png = pngFrom(screen(order));
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [2, 2]);
    const size = png.readUInt32BE(33);
    assert.equal(png.subarray(37, 41).toString(), 'IDAT');
    assert.deepEqual(
      [...inflateSync(png.subarray(41, 41 + size))],
      [0, 1, 2, 3, 4, 5, 6, 0, 7, 8, 9, 10, 11, 12]
    );
  }
});

test('says so when the screen has another depth', () => {
  assert.throws(() => pngFrom(screen(0, 16)), /16 bits/);
});
