import fs from 'fs';
import os from 'os';
import path from 'path';

import { expect } from 'chai';

/** A picture that was deleted here stayed in `app/` from an earlier build, and was packed from there. */
describe('files that were deleted', () => {
  function findRoot(from: string): string {
    return fs.existsSync(path.join(from, 'build', 'installer.nsh'))
      ? from
      : findRoot(path.dirname(from));
  }
  // eslint-disable-next-line global-require, import/no-dynamic-require, @typescript-eslint/no-var-requires
  const { removeDeleted } = require(path.join(findRoot(__dirname), 'build', 'removeDeleted.js'));
  let folder: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'deleted-files-'));
    ['src/images/ours/new.png', 'src/images/kept.svg', 'app/images/kept.svg'].forEach(put);
    ['app/images/old/mark.svg', 'app/images/old.png', 'app/ts/compiled.js'].forEach(put);
  });

  afterEach(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });

  function put(name: string) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), name);
  }

  const remove = (directories: Array<string>) =>
    removeDeleted(directories, path.join(folder, 'src'), path.join(folder, 'app'));

  it('leave the folder that is packed, and nothing else does', () => {
    expect(remove(['images']).sort()).to.deep.equal(
      ['images/old', 'images/old.png'].map(path.normalize)
    );
    expect(fs.readdirSync(path.join(folder, 'app/images'))).to.deep.equal(['kept.svg']);
    expect(fs.existsSync(path.join(folder, 'app/ts/compiled.js'))).to.equal(true);
    expect(fs.existsSync(path.join(folder, 'src/images/ours/new.png'))).to.equal(true);
  });

  it('are no trouble before the first build, and nothing is removed without a source', () => {
    expect(removeDeleted(['images'], path.join(folder, 'src'), path.join(folder, 'no'))).to.eql([]);
    expect(() =>
      removeDeleted(['images'], path.join(folder, 'no'), path.join(folder, 'app'))
    ).to.throw(/ENOENT/);
    expect(fs.existsSync(path.join(folder, 'app/images/kept.svg'))).to.equal(true);
  });
});
