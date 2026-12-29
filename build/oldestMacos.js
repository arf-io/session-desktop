const { readFileSync, readdirSync } = require('fs');
const path = require('path');

const THIN = 0xfeedfacf; // one processor, 64 bits
const FAT = 0xcafebabe; // several processors in one file
const BUILD_VERSION = 0x32;
const VERSION_MIN_MACOSX = 0x24;

function versionIn(number) {
  return [number >>> 16, (number >>> 8) & 0xff];
}

function oldestInPart(file) {
  if (file.length < 32 || file.readUInt32LE(0) !== THIN) {
    return null;
  }
  let at = 32;
  for (let left = file.readUInt32LE(16); left > 0; left--) {
    const command = file.readUInt32LE(at);
    if (command === BUILD_VERSION) {
      return versionIn(file.readUInt32LE(at + 12));
    }
    if (command === VERSION_MIN_MACOSX) {
      return versionIn(file.readUInt32LE(at + 8));
    }
    at += file.readUInt32LE(at + 4);
  }
  return null;
}

const isNewer = ([a, b], [c, d]) => a > c || (a === c && b > d);

/** The oldest macOS that a native file says it is built for, as [13, 0]. Null when it says nothing. */
function oldestMacos(file) {
  if (file.length < 8 || file.readUInt32BE(0) !== FAT) {
    return oldestInPart(file);
  }
  const parts = Array.from({ length: file.readUInt32BE(4) }, (_, i) => {
    const start = file.readUInt32BE(8 + i * 20 + 8);
    return oldestInPart(file.subarray(start, start + file.readUInt32BE(8 + i * 20 + 12)));
  }).filter(Boolean);
  return parts.reduce((newest, part) => (newest && !isNewer(part, newest) ? newest : part), null);
}

/** The native files below a folder that need a newer macOS than the package promises, or do not say which. */
function tooNewFor(folder, promised) {
  const [major, minor = 0] = promised.split('.').map(Number);
  return readdirSync(folder, { recursive: true })
    .map(String)
    .filter(name => /\.(node|dylib)$/.test(name))
    .sort()
    .flatMap(name => {
      const oldest = oldestMacos(readFileSync(path.join(folder, name)));
      return oldest && !isNewer(oldest, [major, minor])
        ? []
        : [`${name} (${oldest ? oldest.join('.') : 'does not say'})`];
    });
}

module.exports = { oldestMacos, tooNewFor };
