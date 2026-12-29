import { spawnSync } from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';

import { expect } from 'chai';

import {
  ASK_ABOUT_SANDBOX_ARG,
  explainMissingSandbox,
  GO_ON_WITHOUT_SANDBOX,
} from '../../../../node/sandbox_question';
import { APP_NAME } from '../../../../shared/identity';

/**
 * The sandbox keeps a fault in the display of a message away from the rest of the computer. Session's
 * AppImage starts without it. Ours has to keep it, and to say so where the system does not allow it.
 */
describe('sandbox', () => {
  function findRoot(from: string): string {
    return fs.existsSync(path.join(from, 'build', 'installer.nsh'))
      ? from
      : findRoot(path.dirname(from));
  }
  const root = findRoot(__dirname);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  let folder: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-'));
  });

  afterEach(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });

  const script = (file: string, lines: string) =>
    fs.writeFileSync(file, `#!/bin/bash\n${lines}\n`, { mode: 0o755 });

  /** The launcher in a folder of its own, with a program that only notes how it was started. */
  function launch({
    allowed,
    answer = 0,
    args = [],
    env = {},
    through,
  }: {
    allowed: boolean;
    answer?: number;
    args?: Array<string>;
    env?: Record<string, string>;
    through?: string;
  }) {
    const starts = path.join(folder, 'starts');
    const tools = path.join(folder, 'tools');
    const program = path.join(folder, 'our, program');
    fs.mkdirSync(tools, { recursive: true });
    fs.rmSync(starts, { force: true });
    script(path.join(tools, 'unshare'), `exit ${allowed ? 0 : 1}`);
    fs.copyFileSync(path.join(root, 'build', 'launcher-script.sh'), program);
    fs.chmodSync(program, 0o755);
    script(
      `${program}-bin`,
      `{ printf '[%s]' "$@"; echo; } >> '${starts}'
for a in "$@"; do [ "$a" = ${ASK_ABOUT_SANDBOX_ARG} ] && exit ${answer}; done; exit 7`
    );
    let start = program;
    if (through) {
      start = path.join(folder, through);
      fs.symlinkSync(program, start);
    }
    const { status, stderr } = spawnSync(start, args, {
      env: { PATH: `${tools}:/usr/bin:/bin`, APPDIR: folder, ...env },
      encoding: 'utf8',
    });
    const lines = fs.existsSync(starts) ? fs.readFileSync(starts, 'utf8').trim().split('\n') : [];
    return { status, stderr, starts: lines };
  }

  describe('launcher', () => {
    before(function onlyLinux() {
      if (process.platform === 'win32') {
        this.skip(); // a script of the packages for Linux
      }
    });

    it('keeps the sandbox where the system allows it, and adds nothing', () => {
      const { starts, status } = launch({ allowed: true, args: ['--profile=a b', 'x'] });
      expect(starts).to.deep.equal(['[--profile=a b][x]']);
      expect(status).to.equal(7);
    });

    it('asks first where the system does not allow it, and starts nothing after a no', () => {
      const { starts, status, stderr } = launch({ allowed: false, answer: 0 });
      expect(starts).to.deep.equal([`[--no-sandbox][${ASK_ABOUT_SANDBOX_ARG}]`]);
      expect(status).to.equal(1);
      expect(stderr).to.contain('sandbox');
    });

    it('takes a question that could not be shown for a no', () => {
      [1, 127, 134].forEach(answer => {
        expect(launch({ allowed: false, answer }).starts).to.have.length(1);
      });
    });

    it('starts without the sandbox only after a yes', () => {
      const { starts } = launch({ allowed: false, answer: GO_ON_WITHOUT_SANDBOX, args: ['x'] });
      expect(starts).to.deep.equal([
        // the question needs them as well: they can say which kind of screen there is
        `[--no-sandbox][x][${ASK_ABOUT_SANDBOX_ARG}]`,
        '[--no-sandbox][x]',
      ]);
    });

    it('does not ask a person who has already decided', () => {
      expect(launch({ allowed: false, args: ['--no-sandbox', 'x'] }).starts).to.deep.equal([
        '[--no-sandbox][x]',
      ]);
      const env = { SESSION_BUT_BETTER_NO_SANDBOX: '1' };
      expect(launch({ allowed: false, env }).starts).to.deep.equal(['[--no-sandbox]']);
      // the wish is for a system that cannot; it takes nothing away where the system can
      expect(launch({ allowed: true, env }).starts).to.deep.equal(['[]']);
    });

    it('finds the program also through the link that the deb makes in /usr/bin', () => {
      expect(launch({ allowed: true, through: 'link' }).starts).to.have.length(1);
    });
  });

  describe('packages', () => {
    // eslint-disable-next-line global-require, import/no-dynamic-require, @typescript-eslint/no-var-requires
    const hook = require(path.join(root, 'build', 'afterPackHook.js'));

    /** The list as electron-builder hands it to the hook: it groups the names in it anew. */
    function asHandedOver(extraResources: Array<string | { from: string; to: string }>) {
      const builder = createRequire(require.resolve('electron-builder'));
      const { doMergeConfigs } = createRequire(builder.resolve('app-builder-lib'))(
        './util/config/config'
      );
      return doMergeConfigs([{ extraResources: structuredClone(extraResources) }]).extraResources;
    }

    async function pack(
      targets: Array<string>,
      electronPlatformName = 'linux',
      extraResources: Array<string | { from: string; to: string }> = [],
      native: Record<string, Buffer> = {}
    ) {
      const appOutDir = fs.mkdtempSync(path.join(folder, 'out-'));
      const put = (name: string, content: string) => {
        fs.mkdirSync(path.dirname(path.join(appOutDir, name)), { recursive: true });
        fs.writeFileSync(path.join(appOutDir, name), content);
      };
      Object.entries(native).forEach(([name, content]) => {
        put(`resources/${name}`, '');
        fs.writeFileSync(path.join(appOutDir, 'resources', name), content);
      });
      put('ours', 'the program');
      put('chrome-sandbox', 'the helper');
      put('resources/launcher-script.sh', 'the launcher');
      await hook({
        appOutDir,
        electronPlatformName,
        targets: targets.map(name => ({ name })),
        packager: {
          executableName: 'ours',
          config: {
            extraResources: asHandedOver(extraResources),
            mac: { minimumSystemVersion: '13.0.0' },
          },
          getResourcesDir: (folderOfAll: string) => path.join(folderOfAll, 'resources'),
        },
      });
      const read = (name: string) =>
        fs.existsSync(path.join(appOutDir, name))
          ? fs.readFileSync(path.join(appOutDir, name), 'utf8')
          : null;
      return { program: read('ours'), real: read('ours-bin'), helper: read('chrome-sandbox') };
    }

    ['linux', 'win32', 'darwin'].forEach(platform => {
      it(`are not finished when a file that goes beside the program is missing (${platform})`, async () => {
        const { extraResources } = JSON.parse(
          fs.readFileSync(path.join(root, 'package.json'), 'utf8')
        ).build;
        await pack(['deb'], platform, extraResources.slice(0, 1));
        let told = '';
        try {
          await pack(['deb'], platform, extraResources);
        } catch (e) {
          told = e.message;
        }
        expect(told).to.not.contain('launcher-script.sh');
        expect(told).to.contain('dynamic_assets/GeoLite2-Country.mmdb');
        expect(told).to.contain('dynamic_assets/service-nodes-cache.json');
      });
    });

    /** The head of a native Mac file, with one other command before the one that names the macOS. */
    function nativeFile(major: number, minor: number, command = 0x32) {
      const file = Buffer.alloc(32 + 16 + 24);
      file.writeUInt32LE(0xfeedfacf, 0);
      file.writeUInt32LE(2, 16);
      file.writeUInt32LE(0x1b, 32);
      file.writeUInt32LE(16, 36);
      file.writeUInt32LE(command, 48);
      file.writeUInt32LE(24, 52);
      file.writeUInt32LE(major * 65536 + minor * 256, command === 0x32 ? 60 : 56);
      return file;
    }

    function forSeveralProcessors(...parts: Array<Buffer>) {
      const head = Buffer.alloc(8 + parts.length * 20);
      head.writeUInt32BE(0xcafebabe, 0);
      head.writeUInt32BE(parts.length, 4);
      parts.forEach((part, i) => {
        const before = parts.slice(0, i).reduce((sum, each) => sum + each.length, 0);
        head.writeUInt32BE(head.length + before, 8 + i * 20 + 8);
        head.writeUInt32BE(part.length, 8 + i * 20 + 12);
      });
      return Buffer.concat([head, ...parts]);
    }

    async function refusal(native: Record<string, Buffer>, platform = 'darwin') {
      try {
        await pack(['dmg'], platform, [], native);
        return '';
      } catch (e) {
        return e.message as string;
      }
    }

    it('are not finished when a native file needs a newer macOS than they promise', async () => {
      const told = await refusal({
        'a/new.node': nativeFile(27, 2),
        'a/little-newer.dylib': nativeFile(13, 3),
        'a/same.node': nativeFile(13, 0),
        'a/older.dylib': nativeFile(10, 15, 0x24),
      });
      expect(told).to.contain('macOS 13.0.0');
      expect(told)
        .to.contain(path.normalize('a/new.node (27.2)'))
        .and.contain(path.normalize('a/little-newer.dylib (13.3)'));
      expect(told).to.not.contain('same').and.not.contain('older');
    });

    it('look at each processor in a native file, and refuse one that does not say', async () => {
      const both = forSeveralProcessors(nativeFile(11, 0), nativeFile(27, 2));
      expect(await refusal({ 'both.node': both })).to.contain('both.node (27.2)');
      const old = forSeveralProcessors(nativeFile(11, 0), nativeFile(13, 0));
      expect(await refusal({ 'both.node': old })).to.equal('');
      expect(await refusal({ 'silent.node': Buffer.from('nothing') })).to.contain('does not say');
    });

    it('ask that of no other system', async () => {
      expect(await refusal({ 'a/new.node': nativeFile(27, 2) }, 'linux')).to.equal('');
      expect(await refusal({ 'a/new.node': nativeFile(27, 2) }, 'win32')).to.equal('');
    });

    it('take the list of servers along, also where the files are copied without git', () => {
      const ignored = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split('\n');
      expect(ignored).to.not.include('service-nodes-cache.json');
    });

    it('are the same whether they are made in one call or in two', async () => {
      const expected = { program: 'the launcher', real: 'the program', helper: 'the helper' };
      expect(await pack(['appImage'])).to.deep.equal(expected);
      expect(await pack(['deb'])).to.deep.equal(expected);
      expect(await pack(['deb', 'appImage'])).to.deep.equal(expected);
    });

    it('are left alone for other systems', async () => {
      expect(await pack(['nsis'], 'win32')).to.include({ program: 'the program', real: null });
    });

    it('do not switch the sandbox off in the shortcut', () => {
      // without this setting electron-builder writes --no-sandbox into the AppImage's shortcut
      // (it takes an empty text for no setting, hence the blank)
      expect(pkg.build.appImage.executableArgs).to.deep.equal([' ']);
      expect(JSON.stringify(pkg.build)).to.not.contain('no-sandbox');
    });

    it('let the deb use user namespaces under the name the real program has', () => {
      const profile = fs.readFileSync(path.join(root, pkg.build.deb.appArmorProfile), 'utf8');
      expect(profile).to.contain(
        // eslint-disable-next-line no-template-curly-in-string
        '"/opt/${sanitizedProductName}/${executable}{,-bin}" flags=(unconfined)'
      );
      expect(profile).to.match(/^\s+userns,$/m);
    });
  });

  it('is explained in plain words, with the safe answer first', () => {
    const { message, detail, buttons, defaultId, cancelId } = explainMissingSandbox(APP_NAME);
    expect(message).to.contain(APP_NAME);
    expect(detail).to.contain('--no-sandbox');
    expect(buttons).to.have.length(2);
    expect([defaultId, cancelId]).to.deep.equal([0, 0]);
    expect(buttons[0]).to.equal('Quit');
  });
});
