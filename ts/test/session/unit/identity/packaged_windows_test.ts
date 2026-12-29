import fs from 'fs';
import os from 'os';
import path from 'path';

import { expect } from 'chai';
import { omit } from 'lodash';
import Sinon from 'sinon';

/** The folder with the sources, from the TypeScript as well as from the compiled tests. */
function findRoot(from: string): string {
  return fs.existsSync(path.join(from, 'build', 'buildConfig.ts'))
    ? from
    : findRoot(path.dirname(from));
}

type Window = { kind: string; file: string; at: string };

describe('the check that every window is in the finished packages', () => {
  const root = findRoot(__dirname);
  // eslint-disable-next-line global-require, import/no-dynamic-require, @typescript-eslint/no-var-requires
  const check = require(path.join(root, 'build', 'checkPackagedWindows.js'));
  let folder: string;

  const code = (text: string, name = 'ts/mains/made_up.ts') => {
    const file = path.join(folder, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const windows = (): Array<Window> => check.windowsInCode(folder);
  const missing = (files: Record<string, string>) =>
    check.missingInPackage(windows(), (file: string) =>
      files[file] === undefined ? undefined : Buffer.from(files[file])
    );

  const ONE_WINDOW = `
    const w = new BrowserWindow({ webPreferences: { preload: path.join(getAppRootPath(), 'a_preload.js') } });
    w.loadFile(path.join(getAppRootPath(), 'a.html'));`;
  const WHOLE = {
    'a.html': `<link href="a.css" rel="stylesheet" /><script>require('./ts/a_start.js');</script>`,
    'a_preload.js': `require('electron'); require('./ts/util'); require('./ts/shared');`,
    'a.css': 'a {}',
    'ts/a_start.js': '1',
    'ts/util.js': '1',
    'ts/shared/index.js': '1',
  };

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'packaged-windows-test-'));
    fs.mkdirSync(path.join(folder, 'ts'));
  });
  afterEach(() => {
    Sinon.restore();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it('finds the four windows of this program in the code', () => {
    const found: Array<Window> = check.windowsInCode();
    const files = (kind: string) => found.filter(w => w.kind === kind).map(w => w.file);
    expect(files('page')).to.include.members([
      'about.html',
      'background.html',
      'copy_window.html',
      'password.html',
    ]);
    expect(files('preload')).to.include.members([
      'about_preload.js',
      'copy_window_preload.js',
      'password_preload.js',
      'preload.js',
    ]);
  });

  it('finds a window through a constant, and passes over tests and comments', () => {
    code(`
      // w.loadURL(somewhere)
      const address = prepareURL([getAppRootPath(), 'b.html'], { theme });
      w?.loadURL(address);
      const options = { preload: path.join(getAppRootPath(), 'pre', 'b.js') };`);
    code('w.loadFile(anything)', 'ts/test/made_up_test.ts');
    expect(windows().map(w => w.file)).to.have.members(['b.html', 'pre/b.js']);
  });

  [
    ['a page from elsewhere', `${ONE_WINDOW} w.loadURL(givenByTheCaller);`],
    ['a preload without a value', `${ONE_WINDOW} const o = { preload };`],
    [
      'a name that is only put together',
      `${ONE_WINDOW} w.loadFile(join(getAppRootPath(), n + '.html'));`,
    ],
    [
      'one of two constants of the same name',
      `${ONE_WINDOW} function f() { const u = join(getAppRootPath(), 'a.html'); }
       function g(o) { const u = o.page; w.loadURL(u); }`,
    ],
  ].forEach(([what, text]) => {
    it(`fails when it cannot tell which file a window loads: ${what}`, () => {
      code(text);
      expect(windows).to.throw(/made_up\.ts:\d+: cannot tell/);
    });
  });

  it('fails when it finds no window at all, or no preload', () => {
    code('export const nothing = 1;');
    expect(windows).to.throw('no page of a window was found');
    code(`w.loadFile(path.join(getAppRootPath(), 'a.html'));`);
    expect(windows).to.throw('no preload of a window was found');
  });

  it('is content with a whole package, and names each file that is not there or empty', () => {
    code(ONE_WINDOW);
    expect(missing(WHOLE)).to.deep.equal([]);
    Object.keys(WHOLE).forEach(file => {
      const found = missing(omit(WHOLE, file));
      expect(found, file).to.have.length(1);
      expect(found[0]).to.contain(file.replace(/(\/index)?\.js$/, ''));
      expect(missing({ ...WHOLE, [file]: '' }), `${file} empty`).to.have.length(1);
    });
  });

  it('is asked by electron-builder when the packages are made', () => {
    const { build } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(build.afterAllArtifactBuild).to.equal('build/checkPackagedWindows.js');
  });

  it('stops the making of packages, looks at all of them, and tells which it cannot open', () => {
    const warn = Sinon.stub(console, 'warn');
    Sinon.stub(console, 'log');
    const looked: Array<string> = [];
    const onGap = Sinon.stub();
    const answers: Record<string, Array<string> | null> = {
      'one.deb': ['a.html'],
      'two.AppImage': [],
      'three.dmg': null,
    };
    const options = {
      onGap,
      check: (file: string) => {
        looked.push(file);
        return answers[file];
      },
    };
    expect(() => check.checkPackages(Object.keys(answers), [], options)).to.throw(
      /one\.deb lacks:\s+a\.html/
    );
    expect(looked).to.deep.equal(Object.keys(answers));
    expect(onGap.args).to.deep.equal([['one.deb']]);
    expect(warn.args.join()).to.contain('three.dmg');
    expect(() => check.checkPackages(['two.AppImage'], [], options)).to.not.throw();
  });

  it('takes the name from a package with a gap', async function gap() {
    if (process.platform === 'win32') {
      this.skip(); // Windows starts no AppImage
    }
    // a package that has no program in it, which every system can open
    const made = path.join(folder, 'made.AppImage');
    fs.writeFileSync(made, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    let error: Error | undefined;
    await check({ artifactPaths: [made] }).catch((e: Error) => {
      error = e;
    });
    expect(error?.message).to.contain('0 app.asar found');
    expect(fs.readdirSync(folder))
      .to.include('made.AppImage.INCOMPLETE')
      .and.not.include('made.AppImage');
  });
});
