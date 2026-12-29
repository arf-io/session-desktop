import fs from 'fs';
import os from 'os';
import path from 'path';

import SQL from '@signalapp/sqlcipher';
import { expect } from 'chai';
import Sinon from 'sinon';

import {
  adoptCopies,
  type CopyHelpers,
  copyEarlierAccounts,
  folderInUse,
  removeHalfCopies,
  WORK_FOLDER,
} from '../../../../node/config/copy_earlier_accounts';
import {
  listAccounts,
  resetAccountsModuleForTesting,
  userDataPathFor,
} from '../../../../node/config/profiles';
import { hasNoAccount, noteWhetherEmpty } from '../../../../node/config/empty_account';
import { checkBeforeStart } from '../../../../node/config/start_check';
import { openCopiedDatabase } from '../../../../node/copied_database';
import { DATA_FOLDER } from '../../../../shared/identity';
import { restoreEnv } from '../../../test-utils/restoreEnv';

const VERSION = '1.19.2-better.1';
const KEY = 'ab'.repeat(32);
const WRONG_KEY = 'cd'.repeat(32);
const PASSWORD = 'made up, not hex';
const FIRST = 'Session';
const ADDED = 'Session-acct-aaaaaaaaaaaa';
const LOCKED = { encryptedKey: 'bWFkZS11cA==', encryptedKeyBackend: 'gnome_libsecret' };

/** Everything here is made up: real encrypted databases, but no account of anybody. */
describe('the copy of earlier accounts', () => {
  let appData: string;
  let savedArgv: Array<string>;
  let savedEnv: NodeJS.ProcessEnv;
  let asked: Array<{ folder: string; again: boolean }>;
  let answers: Array<string | null>;

  const at = (...parts: Array<string>) => path.join(appData, ...parts);

  function write(name: string, content: string) {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), content);
  }

  /** `leaveWal`: as after a crash, with the newest message only in the write-ahead file. */
  function makeAccount(
    folder: string,
    settings: object,
    { key = KEY, schema = 1, leaveWal = false } = {}
  ) {
    write(`${folder}/config.json`, JSON.stringify(settings));
    write(`${folder}/attachments.noindex/ab/one`, `attachment of ${folder}`);
    write(`${folder}/logs/log.log`, 'not to be copied');
    fs.mkdirSync(at(folder, 'sql'), { recursive: true });
    const made = at('making.sqlite');
    const db = new SQL(made);
    db.pragma(key === PASSWORD ? `key = '${key}'` : `key = "x'${key}'"`);
    db.pragma('journal_mode = WAL');
    db.exec('CREATE TABLE loki_schema(version INTEGER); CREATE TABLE messages(body TEXT);');
    db.exec(
      `INSERT INTO loki_schema VALUES (${schema}); INSERT INTO messages VALUES ('${folder}')`
    );
    if (!leaveWal) {
      db.close();
    }
    fs.copyFileSync(made, at(folder, 'sql/db.sqlite'));
    if (leaveWal) {
      fs.copyFileSync(`${made}-wal`, at(folder, 'sql/db.sqlite-wal'));
      db.close();
    }
    fs.rmSync(made);
  }

  /** Names, content, size, rights and both times of change of all that is not ours. */
  function theirs() {
    const out: Record<string, string> = {};
    const walk = (relative: string) => {
      const stat = fs.lstatSync(at(relative));
      const facts = `${stat.ino} ${stat.mode} ${stat.nlink} ${stat.mtimeMs} ${stat.ctimeMs}`;
      if (stat.isDirectory()) {
        out[relative] = facts;
        fs.readdirSync(at(relative)).forEach(name => walk(path.join(relative, name)));
      } else {
        const content = stat.isSymbolicLink()
          ? fs.readlinkSync(at(relative))
          : fs.readFileSync(at(relative), 'base64');
        out[relative] = `${facts} ${stat.size} ${content}`;
      }
    };
    fs.readdirSync(appData)
      .filter(name => !name.startsWith(DATA_FOLDER))
      .forEach(walk);
    return out;
  }

  const helpers = (more: Partial<CopyHelpers> = {}): CopyHelpers => ({
    version: VERSION,
    openDatabase: openCopiedDatabase,
    askPassword: async (folder, again) => {
      asked.push({ folder, again });
      return answers.shift() ?? null;
    },
    onProgress: () => undefined,
    stopped: () => false,
    freeSpace: async () => Number.MAX_SAFE_INTEGER,
    ...more,
  });

  /** The whole way: copy, take into use. Gives what the person is told, by folder. */
  async function copy(folders: Array<string>, more: Partial<CopyHelpers> = {}) {
    const results = adoptCopies(await copyEarlierAccounts(folders, helpers(more)));
    return Object.fromEntries(results.map(({ folder, outcome }) => [folder, outcome]));
  }

  function messagesIn(folder: string, key = KEY) {
    const db = new SQL(path.join(folder, 'sql', 'db.sqlite'));
    try {
      db.pragma(key === PASSWORD ? `key = '${key}'` : `key = "x'${key}'"`);
      return db.prepare('SELECT body FROM messages').all<{ body: string }>()[0].body;
    } finally {
      db.close();
    }
  }

  const settingsIn = (folder: string) =>
    JSON.parse(fs.readFileSync(path.join(folder, 'config.json'), 'utf8'));

  /** Ours: no account taken into use, no half copy left. */
  function expectNothingOfOurs() {
    expect(fs.existsSync(at(DATA_FOLDER))).to.equal(false);
    expect(listAccounts().map(({ id }) => id)).to.deep.equal(['default']);
    const left = fs.existsSync(at(WORK_FOLDER)) ? fs.readdirSync(at(WORK_FOLDER)) : [];
    expect(left).to.deep.equal([]);
  }

  beforeEach(() => {
    appData = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'copy-earlier-')));
    savedArgv = process.argv;
    savedEnv = { ...process.env };
    process.argv = ['node', 'app'];
    process.env.NODE_ENV = 'production';
    delete process.env.NODE_APP_INSTANCE;
    delete process.env.SESSION_PROFILE;
    resetAccountsModuleForTesting(appData);
    asked = [];
    answers = [];
  });

  afterEach(() => {
    Sinon.restore();
    process.argv = savedArgv;
    restoreEnv(savedEnv);
    fs.rmSync(appData, { recursive: true, force: true });
  });

  it('readable key: messages and attachments are ours, theirs stays the same', async () => {
    makeAccount(FIRST, { key: KEY, startInTray: true });
    const before = theirs();

    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'copied' });

    expect(theirs()).to.deep.equal(before);
    expect(messagesIn(at(DATA_FOLDER))).to.equal(FIRST);
    expect(fs.readFileSync(at(DATA_FOLDER, 'attachments.noindex/ab/one'), 'utf8')).to.contain(
      FIRST
    );
    expect(settingsIn(at(DATA_FOLDER))).to.deep.equal({ key: KEY, startInTray: true });
    expect(fs.readdirSync(at(DATA_FOLDER)).sort()).to.deep.equal([
      'attachments.noindex',
      'config.json',
      'sql',
    ]);
    if (process.platform !== 'win32') {
      expect(fs.statSync(at(DATA_FOLDER)).mode % 0o1000).to.equal(0o700);
      expect(fs.statSync(at(DATA_FOLDER, 'config.json')).mode % 0o1000).to.equal(0o600);
    }
    expect(checkBeforeStart(VERSION)).to.include({ ok: true, databaseExists: true, key: 'clear' });
  });

  it('takes along what lies only in the write-ahead file, also after a wrong password', async () => {
    makeAccount(FIRST, { dbHasPassword: true }, { key: PASSWORD, leaveWal: true });
    const before = theirs();
    answers = ['wrong one', PASSWORD];

    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'copied' });

    expect(theirs()).to.deep.equal(before);
    expect(messagesIn(at(DATA_FOLDER), PASSWORD)).to.equal(FIRST);
  });

  it('app password: asks again after a wrong one, and keeps no key', async () => {
    makeAccount(FIRST, { dbHasPassword: true, ...LOCKED }, { key: PASSWORD });
    answers = ['wrong one', PASSWORD];

    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'copied' });

    expect(asked).to.deep.equal([
      { folder: FIRST, again: false },
      { folder: FIRST, again: true },
    ]);
    expect(settingsIn(at(DATA_FOLDER))).to.deep.equal({ dbHasPassword: true });
  });

  it('app password: copies nothing when the right one is not given', async () => {
    makeAccount(FIRST, { dbHasPassword: true }, { key: PASSWORD });
    const before = theirs();
    answers = ['wrong one', null];

    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'no-password' });

    expect(theirs()).to.deep.equal(before);
    expectNothingOfOurs();
  });

  it('key locked by Session: opens and copies nothing', async () => {
    makeAccount(FIRST, LOCKED);
    const before = theirs();
    const openDatabase = Sinon.fake(openCopiedDatabase);

    expect(await copy([FIRST], { openDatabase })).to.deep.equal({ [FIRST]: 'key-locked' });

    expect(openDatabase.callCount).to.equal(0);
    expect(theirs()).to.deep.equal(before);
    expectNothingOfOurs();
  });

  // On KDE all programs of this kind share one entry, so ours could open it. It must not try.
  it('key locked in the wallet of KDE: does not try it either', async () => {
    makeAccount(FIRST, { ...LOCKED, encryptedKeyBackend: 'kwallet6' });
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'key-locked' });
    expectNothingOfOurs();
  });

  it('damaged state, a wrong clear key beside the locked one: copies nothing', async () => {
    makeAccount(FIRST, { key: WRONG_KEY, ...LOCKED });
    const before = theirs();

    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'key-damaged' });

    expect(theirs()).to.deep.equal(before);
    expectNothingOfOurs();
  });

  it('damaged state, and the copy fails for another reason first: the state is told all the same', async () => {
    makeAccount(FIRST, { key: WRONG_KEY, ...LOCKED, ofTheFuture: 1 });
    makeAccount(ADDED, { key: WRONG_KEY, ...LOCKED });
    const before = theirs();
    const freeSpace = async () => 0;
    expect(await copyEarlierAccounts([FIRST, ADDED], helpers({ freeSpace }))).to.deep.equal([
      { folder: FIRST, outcome: 'newer', twoKeys: true },
      { folder: ADDED, outcome: 'no-room', twoKeys: true },
    ]);
    write(`${FIRST}/session-account.pid`, JSON.stringify({ pid: process.pid }));
    expect(await copyEarlierAccounts([FIRST], helpers())).to.deep.equal([
      { folder: FIRST, outcome: 'in-use', twoKeys: true },
    ]);
    fs.rmSync(at(FIRST, 'session-account.pid'));
    // the same again, only the folder's own time has moved by our made-up mark
    const files = (all: Record<string, string>) => ({ ...all, [FIRST]: '' });
    expect(files(theirs())).to.deep.equal(files(before));
  });

  it('one key, or an app password, is not that state', async () => {
    makeAccount(FIRST, { key: KEY });
    makeAccount(ADDED, { dbHasPassword: true, key: KEY, ...LOCKED }, { key: PASSWORD });
    const freeSpace = async () => 0;
    expect(await copyEarlierAccounts([FIRST, ADDED], helpers({ freeSpace }))).to.deep.equal([
      { folder: FIRST, outcome: 'no-room' },
      { folder: ADDED, outcome: 'no-room' },
    ]);
  });

  it('both keys, and the clear one opens it: copied, without the locked one', async () => {
    makeAccount(FIRST, { key: KEY, ...LOCKED });
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'copied' });
    expect(settingsIn(at(DATA_FOLDER))).to.deep.equal({ key: KEY });
  });

  it('says which it is when there is no data, no key, a wrong key or a newer program', async () => {
    fs.mkdirSync(at(FIRST));
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'no-data' });
    makeAccount(FIRST, {});
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'key-missing' });
    makeAccount(FIRST, { key: WRONG_KEY });
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'does-not-open' });
    makeAccount(FIRST, { key: KEY, somethingNew: 1 });
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'newer' });
    makeAccount(FIRST, { key: KEY }, { schema: 9999 });
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'newer' });
    write(`${FIRST}/config.json`, '{"key":');
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'unreadable' });
    expectNothingOfOurs();
  });

  it('a database that is damaged inside is not taken into use', async () => {
    makeAccount(FIRST, { key: KEY });
    const file = at(FIRST, 'sql/db.sqlite');
    const bytes = fs.readFileSync(file);
    bytes.fill(7, bytes.length - 2000, bytes.length - 1000);
    fs.writeFileSync(file, bytes);
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'does-not-open' });
    expectNothingOfOurs();
  });

  it('not enough room: found out before, or on the way', async () => {
    makeAccount(FIRST, { key: KEY });
    const before = theirs();
    expect(await copy([FIRST], { freeSpace: async () => 1000 })).to.deep.equal({
      [FIRST]: 'no-room',
    });
    expectNothingOfOurs();

    const full = Object.assign(new Error('full'), { code: 'ENOSPC' });
    Sinon.stub(fs.promises, 'copyFile').rejects(full);
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'no-room' });
    expect(theirs()).to.deep.equal(before);
    expectNothingOfOurs();
  });

  it('broken off halfway: only our half copy goes, and nothing is taken into use', async () => {
    makeAccount(FIRST, { key: KEY });
    makeAccount(ADDED, { key: KEY });
    const before = theirs();
    let steps = 0;
    const stopped = () => {
      steps += 1;
      return steps > 5;
    };
    expect(await copy([FIRST, ADDED], { stopped })).to.deep.equal({
      [FIRST]: 'stopped',
      [ADDED]: 'stopped',
    });
    expect(theirs()).to.deep.equal(before);
    expectNothingOfOurs();
  });

  it('program ended halfway: the next start removes our half copy and nothing else', async () => {
    makeAccount(FIRST, { key: KEY });
    write(`${WORK_FOLDER}/half-0123456789ab/sql/db.sqlite`, 'half');
    write(`${WORK_FOLDER}/Preferences`, 'of Electron');
    write('session-but-better-notes/mine', 'of the person');
    const before = theirs();

    expect(checkBeforeStart(VERSION)).to.include({ ok: true, databaseExists: false });
    expect(listAccounts()).to.have.length(1);
    removeHalfCopies();

    expect(fs.existsSync(at(WORK_FOLDER))).to.equal(false);
    expect(fs.existsSync(at('session-but-better-notes/mine'))).to.equal(true);
    expect(theirs()).to.deep.equal(before);
  });

  it('leaves the half copy of a copy that still runs, and never follows a link', () => {
    write(`${WORK_FOLDER}/half-0123456789ab/a`, 'half');
    write(`${WORK_FOLDER}/session-account.pid`, JSON.stringify({ pid: process.pid }));
    removeHalfCopies();
    expect(fs.existsSync(at(WORK_FOLDER, 'half-0123456789ab/a'))).to.equal(true);
    fs.rmSync(at(WORK_FOLDER, 'session-account.pid'));
    removeHalfCopies();
    expect(fs.existsSync(at(WORK_FOLDER))).to.equal(false);

    write('elsewhere/a', 'of the person');
    fs.symlinkSync(at('elsewhere'), at(WORK_FOLDER));
    removeHalfCopies();
    expect(fs.existsSync(at('elsewhere/a'))).to.equal(true);
    expect(fs.readlinkSync(at(WORK_FOLDER))).to.equal(at('elsewhere'));
  });

  it('a file that changes while it is copied: the copy is not used', async () => {
    makeAccount(FIRST, { key: KEY });
    const onProgress = () => fs.appendFileSync(at(FIRST, 'attachments.noindex/ab/one'), 'more');
    expect(await copy([FIRST], { onProgress })).to.deep.equal({ [FIRST]: 'in-use' });
    expectNothingOfOurs();
  });

  it('copies nothing at all while one of them runs', async () => {
    makeAccount(FIRST, { key: KEY });
    makeAccount(ADDED, { key: KEY });
    write(`${ADDED}/session-account.pid`, JSON.stringify({ pid: process.pid }));
    expect(await copy([FIRST, ADDED])).to.deep.equal({ [FIRST]: 'in-use', [ADDED]: 'in-use' });
    expectNothingOfOurs();
  });

  it('sees that a program runs by what it leaves in its folder', () => {
    fs.mkdirSync(at(FIRST));
    const lock = at(FIRST, 'SingletonLock');
    const is = (target: string) => {
      fs.rmSync(lock, { force: true });
      fs.symlinkSync(target, lock);
      return folderInUse(at(FIRST), 'linux');
    };
    expect(folderInUse(at(FIRST), 'linux')).to.equal(false);
    expect(is(`${os.hostname()}-${process.pid}`)).to.equal(true);
    expect(is(`${os.hostname()}-999999999`)).to.equal(false);
    // the computer has another name now, or the folder is used from another one: in doubt, yes
    expect(is('another-computer-999999999')).to.equal(true);
    expect(is('no number')).to.equal(true);

    expect(folderInUse(at(FIRST), 'win32')).to.equal(false);
    write(`${FIRST}/lockfile`, '');
    expect(folderInUse(at(FIRST), 'win32')).to.equal(true);
  });

  it('refuses a folder that is a link, and one with a link inside', async () => {
    makeAccount('elsewhere', { key: KEY });
    fs.symlinkSync(at('elsewhere'), at(FIRST));
    makeAccount(ADDED, { key: KEY });
    fs.rmSync(at(ADDED, 'attachments.noindex'), { recursive: true });
    fs.symlinkSync(at('elsewhere/attachments.noindex'), at(ADDED, 'attachments.noindex'));
    const before = theirs();
    expect(await copy([FIRST, ADDED])).to.deep.equal({ [FIRST]: 'link', [ADDED]: 'link' });
    expect(theirs()).to.deep.equal(before);
    expectNothingOfOurs();
  });

  it('a database with a second name elsewhere is copied into a file of its own', async () => {
    makeAccount(FIRST, { key: KEY });
    fs.linkSync(at(FIRST, 'sql/db.sqlite'), at('second-name'));
    const before = theirs();
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'copied' });
    expect(fs.statSync(at(DATA_FOLDER, 'sql/db.sqlite')).nlink).to.equal(1);
    expect(theirs()).to.deep.equal(before);
  });

  it('two accounts, one can be copied and one cannot: each is told, the good one comes first', async () => {
    makeAccount(FIRST, LOCKED);
    makeAccount(ADDED, { key: KEY });
    const before = theirs();
    expect(await copy([FIRST, ADDED])).to.deep.equal({ [FIRST]: 'key-locked', [ADDED]: 'copied' });
    expect(theirs()).to.deep.equal(before);
    expect(messagesIn(at(DATA_FOLDER))).to.equal(ADDED);
    expect(listAccounts()).to.have.length(1);
  });

  it('several accounts get a folder and an entry in the list each', async () => {
    makeAccount(FIRST, { key: KEY });
    makeAccount(ADDED, { key: KEY });
    expect(await copy([FIRST, ADDED])).to.deep.equal({ [FIRST]: 'copied', [ADDED]: 'copied' });
    const folders = listAccounts().map(userDataPathFor);
    expect(folders).to.have.length(2);
    expect(folders.map(folder => messagesIn(folder))).to.deep.equal([FIRST, ADDED]);
  });

  it('puts an empty folder of a first start that was cut short aside, and keeps it', async () => {
    makeAccount(FIRST, { key: KEY });
    write(`${DATA_FOLDER}/config.json`, JSON.stringify({ key: WRONG_KEY }));
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'copied' });
    expect(messagesIn(at(DATA_FOLDER))).to.equal(FIRST);
    const aside = fs.readdirSync(appData).filter(name => name.includes('-before-copy-'));
    expect(aside).to.have.length(1);
    expect(settingsIn(at(aside[0]))).to.deep.equal({ key: WRONG_KEY });
  });

  it('never replaces a folder of ours that has a database', async () => {
    makeAccount(FIRST, { key: KEY });
    write(`${DATA_FOLDER}/sql/db.sqlite`, 'ours');
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'failed' });
    expect(fs.readFileSync(at(DATA_FOLDER, 'sql/db.sqlite'), 'utf8')).to.equal('ours');
    expect(fs.readdirSync(at(WORK_FOLDER))).to.deep.equal([]);
  });

  it('puts our first account aside when it is marked as empty, and keeps it', async () => {
    makeAccount(FIRST, { key: KEY });
    write(`${DATA_FOLDER}/sql/db.sqlite`, 'ours, empty');
    noteWhetherEmpty(at(DATA_FOLDER), true);
    expect(await copy([FIRST])).to.deep.equal({ [FIRST]: 'copied' });
    expect(messagesIn(at(DATA_FOLDER))).to.equal(FIRST);
    // the copy holds an account, also before its first window
    expect(hasNoAccount(at(DATA_FOLDER))).to.equal(false);
    const [aside] = fs.readdirSync(appData).filter(name => name.includes('-before-copy-'));
    expect(fs.readFileSync(at(aside, 'sql/db.sqlite'), 'utf8')).to.equal('ours, empty');
  });

  it('a copy that cannot be taken into use leaves no entry in the list', async () => {
    makeAccount(FIRST, { key: KEY });
    makeAccount(ADDED, { key: KEY });
    const rename = fs.renameSync;
    Sinon.stub(fs, 'renameSync').callsFake((from, to) => {
      if (String(to).includes('-acct-')) {
        throw new Error('made up');
      }
      rename(from, to);
    });
    expect(await copy([FIRST, ADDED])).to.deep.equal({ [FIRST]: 'copied', [ADDED]: 'failed' });
    expect(listAccounts()).to.have.length(1);
  });
});
