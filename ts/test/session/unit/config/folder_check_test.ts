import { expect } from 'chai';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

import {
  checkDataFolder,
  explainRefusal,
  KNOWN_SETTINGS,
  WRITTEN_BY_FILE,
  type FolderCheckOptions,
  type FolderRefusal,
} from '../../../../node/config/folder_check';

const VERSION = '1.19.2';
const CLEAR_KEY = 'ab'.repeat(32);
const LOCKED_KEY = Buffer.from('a made-up locked key').toString('base64');
const own: FolderCheckOptions = { mode: 'own', version: VERSION };
const shared: FolderCheckOptions = {
  mode: 'shared',
  version: VERSION,
  canReadLockedKey: () => true,
};

/** Every file and folder under `root` with its content, size, times and mode. */
function snapshot(root: string): Record<string, string> {
  const seen: Record<string, string> = {};
  const walk = (at: string) => {
    const stat = fs.lstatSync(at);
    const content = stat.isFile()
      ? crypto.createHash('sha256').update(fs.readFileSync(at)).digest('hex')
      : '';
    seen[path.relative(root, at)] = `${stat.mode} ${stat.mtimeMs} ${content}`;
    if (stat.isDirectory()) {
      fs.readdirSync(at).forEach(name => walk(path.join(at, name)));
    }
  };
  walk(root);
  return seen;
}

/** What 1.18.5-better.1 did at its start (`getDefaultSQLKey` in its main_node.ts). */
function startOf1185better1(folder: string) {
  const file = path.join(folder, 'config.json');
  const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!settings.key) {
    settings.key = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(file, JSON.stringify(settings));
  }
}

describe('folder_check', () => {
  let appData: string;
  let folder: string;

  beforeEach(() => {
    appData = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-check-'));
    folder = path.join(appData, 'data');
  });

  afterEach(() => {
    fs.rmSync(appData, { recursive: true, force: true });
  });

  function make({ settings, database = true }: { settings?: unknown; database?: boolean }) {
    fs.mkdirSync(path.join(folder, 'sql'), { recursive: true });
    if (settings !== undefined) {
      const text = typeof settings === 'string' ? settings : JSON.stringify(settings);
      fs.writeFileSync(path.join(folder, 'config.json'), text);
    }
    if (database) {
      fs.writeFileSync(path.join(folder, 'sql', 'db.sqlite'), 'not a real database');
    }
  }

  /** The verdict, after making sure that finding it out changed nothing anywhere. */
  function verdict(options: FolderCheckOptions) {
    const before = snapshot(appData);
    const result = checkDataFolder(folder, options);
    expect(snapshot(appData)).to.deep.eq(before);
    return result;
  }

  function expectRefusal(options: FolderCheckOptions, refusal: FolderRefusal) {
    const result = verdict(options);
    expect(result.ok ? 'opened' : result.refusal).to.eq(refusal);
  }

  describe('the fault of 1.18.5-better.1', () => {
    beforeEach(() => make({ settings: { encryptedKey: LOCKED_KEY, mediaPermissions: true } }));

    it('the old start writes a second key beside the locked one', () => {
      startOf1185better1(folder);
      const settings = JSON.parse(fs.readFileSync(path.join(folder, 'config.json'), 'utf8'));
      expect(settings.key).to.match(/^[0-9a-f]{64}$/);
      expect(settings.encryptedKey).to.eq(LOCKED_KEY);
    });

    it('is stopped before it writes: a database whose key is only locked', () => {
      const before = snapshot(appData);
      if (checkDataFolder(folder, { mode: 'shared', version: VERSION }).ok) {
        startOf1185better1(folder);
      }
      expect(snapshot(appData)).to.deep.eq(before);
    });

    it('refuses the folder that it left behind, with both keys', () => {
      startOf1185better1(folder);
      expectRefusal(shared, 'key-unclear');
    });
  });

  describe('in a folder of our own', () => {
    it('opens where there is nothing yet, and makes nothing', () => {
      const result = verdict(own);
      expect(result).to.deep.eq({
        ok: true,
        databaseExists: false,
        hasPassword: false,
        key: 'none',
      });
      expect(fs.existsSync(folder)).to.eq(false);
    });

    it('opens with every state of the key, and says which it is', () => {
      const states = [
        [{ key: CLEAR_KEY }, 'clear'],
        [{ encryptedKey: LOCKED_KEY, encryptedKeyBackend: 'made-up' }, 'locked'],
        [{ key: CLEAR_KEY, encryptedKey: LOCKED_KEY }, 'both'],
        [{ dbHasPassword: true }, 'none'],
      ] as const;
      states.forEach(([settings, key]) => {
        make({ settings });
        const result = verdict(own);
        expect(result.ok && result.key).to.eq(key);
      });
    });

    it('opens after a first start that was cut short: a key and no database', () => {
      make({ settings: { key: CLEAR_KEY }, database: false });
      expect(verdict(own).ok).to.eq(true);
    });

    it('refuses the folder of another program, by name, through a link, and inside it', () => {
      make({ settings: { key: CLEAR_KEY } });
      const real = folder;
      const options = { ...own, foreignFolders: [real] };
      expectRefusal(options, 'folder-of-another-program');

      folder = path.join(appData, 'link');
      fs.symlinkSync(real, folder, 'junction');
      expectRefusal(options, 'folder-of-another-program');

      folder = path.join(appData, 'link', 'not', 'there', 'yet');
      expectRefusal(options, 'folder-of-another-program');
    });

    ['config.json', 'ephemeral.json', 'attachments.noindex', 'sql', 'sql/db.sqlite'].forEach(
      name => {
        it(`refuses when ${name} in it is a link, wherever that leads`, function linkTest() {
          if (process.platform === 'win32') {
            this.skip(); // links need a special right there
          }
          make({ settings: { key: CLEAR_KEY } });
          const target = path.join(appData, 'elsewhere');
          const place = path.join(folder, name);
          if (fs.existsSync(place)) {
            fs.renameSync(place, target);
          } else {
            fs.mkdirSync(target);
          }
          fs.symlinkSync(target, place);
          expectRefusal(own, 'leads-elsewhere');
          // what it leads to may be gone: the link alone is enough
          fs.rmSync(target, { recursive: true });
          expectRefusal(own, 'leads-elsewhere');
        });
      }
    );

    ['', '-wal', '-shm', '-journal'].forEach(end => {
      it(`refuses a database file with a second name elsewhere (db.sqlite${end})`, () => {
        make({ settings: { key: CLEAR_KEY } });
        const file = path.join(folder, 'sql', `db.sqlite${end}`);
        fs.writeFileSync(file, 'made up');
        expect(verdict(own).ok).to.eq(true);
        fs.linkSync(file, path.join(appData, 'second-name'));
        expectRefusal(own, 'leads-elsewhere');
        expect(verdict({ ...own, onlyToCopy: true }).ok).to.eq(true);
      });
    });

    it('is not misled by a neighbour with a similar name, there or not', () => {
      make({ settings: { key: CLEAR_KEY } });
      const foreignFolders = [`${folder}-other`, path.join(folder, 'inside'), `${folder}.`];
      expect(verdict({ ...own, foreignFolders }).ok).to.eq(true);
    });
  });

  describe("in Session's folder", () => {
    it('opens with a key in clear, a locked key that can be read, or a password', () => {
      const good = [{ key: CLEAR_KEY }, { encryptedKey: LOCKED_KEY }, { dbHasPassword: true }];
      good.forEach(settings => {
        make({ settings });
        expect(verdict(shared).ok).to.eq(true);
      });
    });

    it('asks about the very key that lies there', () => {
      make({ settings: { encryptedKey: LOCKED_KEY } });
      const asked: Array<string> = [];
      verdict({ ...shared, canReadLockedKey: key => asked.push(key) > 0 });
      expect(asked).to.deep.eq([LOCKED_KEY]);
    });

    it('refuses a locked key that cannot be read, or when asking fails', () => {
      make({ settings: { encryptedKey: LOCKED_KEY } });
      expectRefusal({ ...shared, canReadLockedKey: () => false }, 'key-not-readable');
      expectRefusal({ ...shared, canReadLockedKey: undefined }, 'key-not-readable');
      const canReadLockedKey = () => {
        throw new Error('the keychain is closed');
      };
      expectRefusal({ ...shared, canReadLockedKey }, 'key-not-readable');
    });

    it('refuses a locked key that is not text', () => {
      make({ settings: { encryptedKey: { now: 'something else' } } });
      expectRefusal(shared, 'key-not-readable');
    });

    it('refuses a database without a key', () => {
      make({ settings: {} });
      expectRefusal(shared, 'key-missing');
      fs.rmSync(path.join(folder, 'config.json'));
      expectRefusal(shared, 'key-missing');
    });

    it('refuses a password together with a key', () => {
      make({ settings: { dbHasPassword: true, key: CLEAR_KEY } });
      expectRefusal(shared, 'key-unclear');
    });

    it('refuses where there is no database: never the first to write there', () => {
      expectRefusal(shared, 'database-not-found');
      make({ settings: { key: CLEAR_KEY }, database: false });
      expectRefusal(shared, 'database-not-found');
    });
  });

  describe('written by something newer', () => {
    [own, shared].forEach(options => {
      it(`refuses what it does not understand (${options.mode})`, () => {
        make({ settings: { key: CLEAR_KEY, keyKeptElsewhere: true } });
        expectRefusal(options, 'settings-unknown');
        make({ settings: { key: CLEAR_KEY, dbHasPassword: 'passkey' } });
        expectRefusal(options, 'settings-unknown');
      });

      it(`refuses settings that are damaged (${options.mode})`, () => {
        for (const settings of ['', '{"key": "ab', 'null', '[]', '7']) {
          make({ settings });
          expectRefusal(options, 'settings-unreadable');
        }
      });

      it(`refuses a database under another name (${options.mode})`, () => {
        make({ settings: { key: CLEAR_KEY }, database: false });
        fs.writeFileSync(path.join(folder, 'sql', 'db2.sqlite'), 'moved');
        expectRefusal(options, 'database-not-found');
      });

      it(`goes by the recorded version (${options.mode})`, () => {
        make({ settings: { key: CLEAR_KEY } });
        const record = (text: string) => fs.writeFileSync(path.join(folder, WRITTEN_BY_FILE), text);
        record('{"version":"1.19.1"}');
        expect(verdict(options).ok).to.eq(true);
        record('{"version":"1.19.2"}');
        expect(verdict(options).ok).to.eq(true);
        record('{"version":"1.20.0"}');
        expectRefusal(options, 'written-by-newer');
        record('{"version":"soon"}');
        expectRefusal(options, 'settings-unreadable');
        record('{}');
        expectRefusal(options, 'settings-unreadable');
      });
    });
  });

  it('never gives away the key in what it says', () => {
    make({ settings: `{"key": "${CLEAR_KEY}" oops` });
    expect(JSON.stringify(verdict(own))).to.not.contain(CLEAR_KEY.slice(0, 8));
    make({ settings: { [CLEAR_KEY]: 1 } });
    expect(JSON.stringify(verdict(own))).to.not.contain(CLEAR_KEY.slice(0, 8));
  });

  it('has a sentence for every refusal, which names the program and says that nothing changed', () => {
    const all: Array<FolderRefusal> = [
      'folder-unreadable',
      'folder-of-another-program',
      'leads-elsewhere',
      'settings-unreadable',
      'settings-unknown',
      'written-by-newer',
      'database-not-found',
      'key-missing',
      'key-not-readable',
      'key-unclear',
    ];
    all.forEach(refusal => {
      expect(explainRefusal(refusal, 'Our Name'))
        .to.contain('Our Name')
        .and.to.contain('Nothing was changed.');
    });
  });

  it('knows every setting that the program itself stores', () => {
    // Runs from app/ts/test or ts/test: the compiled code or the source, whichever is there.
    const root = path.resolve(__dirname, '../../../../');
    const used = new Set<string>();
    const walk = (at: string) => {
      fs.readdirSync(at, { withFileTypes: true }).forEach(entry => {
        const full = path.join(at, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'test' && entry.name !== 'localization') {
            walk(full);
          }
        } else if (/\.(js|ts|tsx)$/.test(entry.name)) {
          const text = fs.readFileSync(full, 'utf8');
          for (const match of text.matchAll(/userConfig\.(?:get|set)\(\s*['"]([^'"]+)['"]/g)) {
            used.add(match[1]);
          }
          if (/database_key\.(js|ts)$/.test(entry.name)) {
            // by what is stored, not by how it is called: a name was overlooked that way once
            for (const [, name] of text.matchAll(/config\.(?:get|set)\(([A-Z_]+)/g)) {
              const value = text.match(new RegExp(`const ${name} = ['"](\\w+)['"]`));
              expect(value, name).to.not.equal(null);
              used.add(value![1]);
            }
          }
        }
      });
    };
    walk(root);
    expect([...used]).to.include.members([
      ...['dbHasPassword', 'key', 'encryptedKey', 'encryptedKeyBackend', 'keyLockProbe'],
      'autoUpdate',
    ]);
    expect([...used].filter(name => !KNOWN_SETTINGS.has(name))).to.deep.eq([]);
  });
});
