// update-file.mjs PACKAGE : prints the file by which installed copies of 1.18.5-better.1 find a new version, in the form of
// electron-updater: better.yml for the installer of Windows, better-linux.yml for the AppImage. There is none for the
// Mac, on purpose: that update cannot work, and the old program then sends people to Session's own download page.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const file = process.argv[2];
if (!/\.(exe|AppImage)$/.test(file)) {
  throw new Error('only for the installer of Windows and the AppImage');
}
const name = path.basename(file);
const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)));
if (!name.includes(version)) {
  throw new Error(`${name} is not version ${version}`);
}
const content = fs.readFileSync(file);
const sha512 = createHash('sha512').update(content).digest('base64');
console.log(`version: ${version}
files:
  - url: ${name}
    sha512: ${sha512}
    size: ${content.length}
path: ${name}
sha512: ${sha512}
releaseDate: '${new Date().toISOString()}'`);
