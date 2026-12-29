import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { expect } from 'chai';

/** The pictures in the repository are made by `pnpm build:icons`. Nobody may change one by hand. */
describe('the pictures of our own face', () => {
  function findRoot(from: string): string {
    return fs.existsSync(path.join(from, 'build', 'installer.nsh'))
      ? from
      : findRoot(path.dirname(from));
  }
  const root = findRoot(__dirname);
  let folder: string;
  let made: Array<string>;

  before(function makeAll() {
    this.timeout(60000);
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'icons-'));
    execFileSync(
      process.execPath,
      ['--import', 'tsx', path.join(root, 'build', 'makeIcons.ts'), folder],
      { cwd: root, stdio: 'pipe' }
    );
    made = fs
      .readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .filter(name => fs.statSync(path.join(folder, name)).isFile());
  });

  after(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it('are the ones that the numbers in makeIcons.ts give', function compare() {
    if (process.platform === 'win32') {
      this.skip(); // a few small ones are rounded in another way there; they are made on Linux or a Mac
    }
    expect(made).to.have.length(16);
    const different = made.filter(
      file =>
        !fs.readFileSync(path.join(folder, file)).equals(fs.readFileSync(path.join(root, file)))
    );
    expect(different).to.deep.equal([]);
  });

  it('are all of the size their name says', () => {
    const sized = made.flatMap(file => {
      const size = /[_/\\](\d+)(?:x\d+)?\.png$/.exec(file);
      return size ? [[file, Number(size[1])] as const] : [];
    });
    expect(sized).to.have.length(10);
    sized.forEach(([file, size]) => {
      const png = fs.readFileSync(path.join(folder, file));
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], file).to.deep.equal([size, size]);
    });
  });

  it('give Windows every size it asks for', () => {
    const ico = fs.readFileSync(path.join(folder, 'build', 'icon.ico'));
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + 16 * i] || 256);
    expect(sizes).to.deep.equal([16, 24, 32, 48, 64, 128, 256]);
  });
});
