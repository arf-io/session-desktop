import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

import SQL from '@signalapp/sqlcipher';
import { expect } from 'chai';
import Sinon from 'sinon';

import { start } from '../../../../node/config/base_config';
import {
  adoptCopies,
  copyEarlierAccounts,
  type CopyResult,
} from '../../../../node/config/copy_earlier_accounts';
import { explainResults } from '../../../../node/config/earlier_accounts';
import { checkDataFolder } from '../../../../node/config/folder_check';
import { keepLocks, KEPT_FOLDER, unlocker, whyNotUnlock } from '../../../../node/config/locked_key';
import {
  getSelectedAccount,
  resetAccountsModuleForTesting,
  userDataPathFor,
} from '../../../../node/config/profiles';
import { checkBeforeStart } from '../../../../node/config/start_check';
import { openCopiedDatabase } from '../../../../node/copied_database';
import { getDatabaseKey, type KeyConfig, type KeySealer } from '../../../../node/database_key';
import { APP_NAME } from '../../../../shared/identity';
import { restoreEnv } from '../../../test-utils/restoreEnv';

const VERSION = '1.19.2-better.1';
const GNOME = 'gnome_libsecret';
const MESSAGE = 'made up, and written before 1.18.5-better.1';

/** One entry of a keychain. It opens only what it has sealed itself. */
class StandInKeychain implements KeySealer {
  private readonly entry: string;
  constructor(entry: string) {
    this.entry = entry;
  }
  isEncryptionAvailable = () => true;
  getSelectedStorageBackend = () => GNOME;
  encryptString = (plainText: string) => Buffer.from(`${this.entry}:${plainText}`);
  decryptString = (encrypted: Buffer) => {
    const [entry, text] = encrypted.toString().split(':');
    if (entry !== this.entry) {
      throw new Error('sealed by another entry');
    }
    return text;
  };
}

/**
 * How v1.18.5-better.1 (8bf56d832) cost people their messages, played in the real order with a real
 * encrypted database, and what this version does with the folders that it left behind.
 */
describe('folders that 1.18.5-better.1 left behind', () => {
  let appData: string;
  let savedArgv: Array<string>;
  let savedEnv: NodeJS.ProcessEnv;
  const sessions = new StandInKeychain('Session');
  const ours = new StandInKeychain(APP_NAME);

  const at = (...parts: Array<string>) => path.join(appData, ...parts);
  const settingsOf = (folder: string) =>
    JSON.parse(fs.readFileSync(at(folder, 'config.json'), 'utf8'));
  const configOf = (folder: string) =>
    start('user', path.join(folder, 'config.json')) as unknown as KeyConfig;

  function messageWith(folder: string, key: string): string | null {
    const db = new SQL(path.join(folder, 'sql', 'db.sqlite'));
    try {
      db.pragma(`key = "x'${key}'"`);
      return db.prepare('SELECT body FROM messages').all<{ body: string }>()[0].body;
    } catch (e) {
      return null; // "Database Error"
    } finally {
      db.close();
    }
  }

  /** Session 1.19.2: its own function for the key, which we use unchanged. */
  function startSession() {
    const folder = at('Session');
    const deps = { config: configOf(folder), sealer: sessions, platform: 'linux' as const };
    return messageWith(folder, getDatabaseKey(deps, { databaseExists: true }));
  }

  /** ts/mains/main_node.ts, lines 873 to 884 of 8bf56d832, word for word but for the note in the log. */
  function startOldEdition() {
    const userConfig = configOf(at('Session'));
    let key = userConfig.get('key');
    if (!key) {
      key = crypto.randomBytes(32).toString('hex');
      userConfig.set('key', key as string);
    }
    return messageWith(at('Session'), key as string);
  }

  const copy = async (unlock: boolean): Promise<Array<CopyResult>> =>
    adoptCopies(
      await copyEarlierAccounts(['Session'], {
        version: VERSION,
        openDatabase: openCopiedDatabase,
        askPassword: async () => null,
        onProgress: () => undefined,
        stopped: () => false,
        freeSpace: async () => Number.MAX_SAFE_INTEGER,
        unlock: unlock ? unlocker(sessions, 'linux') : undefined,
      })
    );

  /** This version, up to the open database, in the same order as the program. */
  function startOurs() {
    const verdict = checkBeforeStart(VERSION);
    if (!verdict.ok) {
      throw new Error(`refused: ${verdict.refusal}`);
    }
    const folder = userDataPathFor(getSelectedAccount());
    const deps = { config: configOf(folder), sealer: ours, platform: 'linux' as const };
    return messageWith(folder, getDatabaseKey(deps, { databaseExists: verdict.databaseExists }));
  }

  /** Content and both times of change of everything in Session's folder. */
  const digest = (folder = at('Session')): Array<string> =>
    fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
      const file = path.join(folder, entry.name);
      const { mtimeMs, ctimeMs } = fs.statSync(file);
      return entry.isDirectory()
        ? [`${file} ${mtimeMs}`, ...digest(file)]
        : [`${file} ${mtimeMs} ${ctimeMs} ${fs.readFileSync(file, 'base64')}`];
    });

  beforeEach(() => {
    Sinon.stub(console, 'log');
    appData = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'old-edition-')));
    savedArgv = process.argv;
    savedEnv = { ...process.env };
    process.argv = ['node', 'app'];
    process.env.NODE_ENV = 'production';
    delete process.env.NODE_APP_INSTANCE;
    delete process.env.SESSION_PROFILE;
    resetAccountsModuleForTesting(appData);

    // a folder as it was before 1.19: the key in clear
    const key = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(at('Session', 'sql'), { recursive: true });
    fs.writeFileSync(at('Session', 'config.json'), JSON.stringify({ key }));
    const db = new SQL(at('Session', 'sql', 'db.sqlite'));
    db.pragma(`key = "x'${key}'"`);
    db.exec('CREATE TABLE loki_schema(version INTEGER); INSERT INTO loki_schema VALUES (1);');
    db.exec('CREATE TABLE messages(body TEXT);');
    db.prepare('INSERT INTO messages VALUES ($body)').run({ body: MESSAGE });
    db.close();
  });

  afterEach(() => {
    Sinon.restore();
    process.argv = savedArgv;
    restoreEnv(savedEnv);
    fs.rmSync(appData, { recursive: true, force: true });
  });

  describe('Session, then an edition of ours, then Session again', () => {
    it('with 1.18.5-better.1 the messages are lost: this is the fault', () => {
      expect(startSession()).to.equal(MESSAGE);
      expect(startOldEdition()).to.equal(null);
      expect(startSession()).to.equal(null);
      // and for good: the right key is nowhere in the folder any more
      expect(Object.keys(settingsOf('Session')).sort()).to.deep.equal([
        'encryptedKey',
        'encryptedKeyBackend',
      ]);
    });

    [true, false].forEach(unlock => {
      it(`with this version they open in both (${unlock ? 'copied with the locked key' : 'not unlocked'})`, async () => {
        expect(startSession()).to.equal(MESSAGE);
        const before = digest();
        const [{ outcome }] = await copy(unlock);
        expect(outcome).to.equal(unlock ? 'copied' : 'key-locked');
        expect(digest()).to.deep.equal(before);
        if (unlock) {
          expect(startOurs()).to.equal(MESSAGE);
        }
        expect(startSession()).to.equal(MESSAGE);
        if (unlock) {
          resetAccountsModuleForTesting(appData);
          expect(startOurs()).to.equal(MESSAGE);
        }
      });
    });

    it('shared mode: goes on only with the key that is locked, and never beside a second one', () => {
      startSession();
      const look = () =>
        checkDataFolder(at('Session'), {
          mode: 'shared',
          version: VERSION,
          canReadLockedKey: () => true,
        });
      const before = digest();
      expect(look()).to.include({ ok: true, key: 'locked' });
      expect(digest()).to.deep.equal(before);
      startOldEdition();
      expect(look()).to.include({ ok: false, refusal: 'key-unclear' });
    });
  });

  describe('coming from 1.18.5-better.1', () => {
    it('Session was never there or is old, the key is in clear: copied without a question more', async () => {
      expect(startOldEdition()).to.equal(MESSAGE);
      const before = digest();
      expect(await copy(false)).to.deep.equal([{ folder: 'Session', outcome: 'copied' }]);
      expect(startOurs()).to.equal(MESSAGE);
      expect(digest()).to.deep.equal(before);
    });

    it('RESCUE: a wrong key beside the right, locked one: finds the right one and opens the messages', async () => {
      startSession();
      startOldEdition();
      const before = digest();

      const results = await copy(true);
      expect(results).to.deep.equal([{ folder: 'Session', outcome: 'copied', rescued: true }]);
      expect(startOurs()).to.equal(MESSAGE);
      expect(digest()).to.deep.equal(before);

      // Session destroys its own key at its next start. Ours has the messages all the same.
      expect(startSession()).to.equal(null);
      resetAccountsModuleForTesting(appData);
      expect(startOurs()).to.equal(MESSAGE);

      const { detail } = explainResults(results, APP_NAME);
      expect(detail)
        .to.contain('do not open Session')
        .and.to.not.match(/\bkeys?\b/i);
    });

    it('without the word of the person no keychain is asked, and nothing is copied', async () => {
      startSession();
      startOldEdition();
      const asked = Sinon.spy(sessions, 'decryptString');
      expect(await copy(false)).to.deep.equal([
        { folder: 'Session', outcome: 'key-damaged', twoKeys: true },
      ]);
      expect(asked.callCount).to.equal(0);
    });

    it('Session was opened once more: the right key is gone, it says so and makes none', async () => {
      startSession();
      startOldEdition();
      startSession();
      const before = digest();
      expect(await copy(true)).to.deep.equal([{ folder: 'Session', outcome: 'does-not-open' }]);
      expect(digest()).to.deep.equal(before);
    });

    it('unless we kept the locked key before: then it still opens', async () => {
      startSession();
      startOldEdition();
      keepLocks(['Session']);
      startSession();
      expect((await copy(true))[0].outcome).to.equal('copied');
      expect(startOurs()).to.equal(MESSAGE);
    });
  });

  describe('the files with the locked key', () => {
    it('are kept word for word, once for each lock, readable for the person only', () => {
      startSession();
      startOldEdition();
      fs.writeFileSync(at('Session', 'Local State'), '{"os_crypt":{"encrypted_key":"made up"}}');
      const before = digest();
      keepLocks(['Session']);
      keepLocks(['Session', 'Session-acct-not-there']);
      const kept = fs.readdirSync(at(KEPT_FOLDER));
      expect(kept).to.have.length(1);
      ['config.json', 'Local State'].forEach(name =>
        expect(fs.readFileSync(at(KEPT_FOLDER, kept[0], name))).to.deep.equal(
          fs.readFileSync(at('Session', name))
        )
      );
      if (process.platform !== 'win32') {
        expect(fs.statSync(at(KEPT_FOLDER)).mode % 0o1000).to.equal(0o700);
        expect(fs.statSync(at(KEPT_FOLDER, kept[0], 'config.json')).mode % 0o1000).to.equal(0o600);
      }
      expect(digest()).to.deep.equal(before);
    });

    it('a key that lies in clear is not kept: a second readable one would only do harm', () => {
      keepLocks(['Session']);
      expect(fs.existsSync(at(KEPT_FOLDER))).to.equal(false);
    });

    it('nothing is written through a link', function linkTest() {
      if (process.platform === 'win32') {
        this.skip();
      }
      startSession();
      fs.mkdirSync(at('elsewhere'));
      fs.symlinkSync(at('elsewhere'), at(KEPT_FOLDER));
      expect(() => keepLocks(['Session'])).to.throw();
      expect(fs.readdirSync(at('elsewhere'))).to.deep.equal([]);
    });
  });

  describe('whether the keychain may be asked', () => {
    const lockedWith = (encryptedKeyBackend?: string) =>
      fs.writeFileSync(
        at('Session', 'config.json'),
        JSON.stringify({ encryptedKey: 'bWFkZQ==', encryptedKeyBackend })
      );

    it('KDE: no, its wallet cannot be asked without opening it', () => {
      lockedWith('kwallet6');
      expect(whyNotUnlock('linux')).to.equal('kde');
    });

    it('Linux, another keychain or none noted: no', () => {
      lockedWith('something');
      expect(whyNotUnlock('linux')).to.equal('keyring-unclear');
      lockedWith();
      expect(whyNotUnlock('linux')).to.equal('keyring-unclear');
    });

    it('Windows: only with the lock that lies beside the settings', () => {
      lockedWith();
      expect(whyNotUnlock('win32')).to.equal('entry-missing');
      fs.writeFileSync(at('Session', 'Local State'), '{"os_crypt":{"encrypted_key":"made up"}}');
      expect(whyNotUnlock('win32')).to.equal(null);
    });
  });
});
