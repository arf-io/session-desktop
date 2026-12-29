import fs from 'fs';
import os from 'os';
import path from 'path';

import { expect } from 'chai';

import { WRITTEN_BY_FILE } from '../../../../node/config/folder_check';
import {
  addAccount,
  forgetAccount,
  getSelectedAccount,
  listAccounts,
  markAccountUsed,
  PROFILE_ARG_PREFIX,
  recordAccountProcess,
  renameAccount,
  resetAccountsModuleForTesting,
  userDataPathFor,
} from '../../../../node/config/profiles';
import {
  checkBeforeStart,
  foreignFolders,
  recordWrittenBy,
} from '../../../../node/config/start_check';
import { DATA_FOLDER } from '../../../../shared/identity';
import { restoreEnv } from '../../../test-utils/restoreEnv';

const VERSION = '1.19.2-better.1';
const OLD_ACCOUNT = 'aaaaaaaaaaaa';

/** Everything of Session, and of our old edition, that can lie beside our folder. */
const THEIRS: Record<string, string> = {
  'Session/config.json': '{"encryptedKey":"bG9ja2Vk","encryptedKeyBackend":"gnome_libsecret"}',
  'Session/sql/db.sqlite': 'made-up database',
  'Session/Local State': '{"os_crypt":{}}',
  [`Session-acct-${OLD_ACCOUNT}/config.json`]: '{"key":"made-up"}',
  [`Session-acct-${OLD_ACCOUNT}/sql/db.sqlite`]: 'another made-up database',
  'Session-development/config.json': '{}',
  'Session-accounts.json': JSON.stringify({
    version: 1,
    activeId: OLD_ACCOUNT,
    accounts: [{ id: OLD_ACCOUNT, label: 'Old', isDefault: false }],
  }),
  'Session-accounts.json.1-0badc0de.tmp': '{ half',
};

describe('start check: our folder beside the one of Session', () => {
  let appData: string;
  let savedArgv: Array<string>;
  let savedEnv: NodeJS.ProcessEnv;

  function write(name: string, content: string) {
    const file = path.join(appData, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  /** name, kind, time of change and content of everything whose first part passes the filter */
  function picture(filter: (first: string) => boolean) {
    const out: Record<string, string> = {};
    const walk = (relative: string) => {
      const full = path.join(appData, relative);
      const stat = fs.lstatSync(full);
      if (stat.isDirectory()) {
        out[relative] = 'folder';
        fs.readdirSync(full).forEach(name => walk(path.join(relative, name)));
      } else if (stat.isSymbolicLink()) {
        out[relative] = `link ${fs.readlinkSync(full)}`;
      } else {
        out[relative] = `${stat.mtimeMs} ${fs.readFileSync(full, 'base64')}`;
      }
    };
    fs.readdirSync(appData).filter(filter).forEach(walk);
    return out;
  }
  const isOurs = (name: string) => name.startsWith(DATA_FOLDER);
  const theirs = () => picture(name => !isOurs(name));
  const everything = () => picture(() => true);
  const freshProcess = () => resetAccountsModuleForTesting(appData);
  const ourRegistry = () => path.join(appData, `${DATA_FOLDER}-accounts.json`);

  beforeEach(() => {
    appData = fs.mkdtempSync(path.join(os.tmpdir(), 'start-check-'));
    savedArgv = process.argv;
    savedEnv = { ...process.env };
    process.argv = ['node', 'app'];
    process.env.NODE_ENV = 'production';
    delete process.env.NODE_APP_INSTANCE;
    delete process.env.SESSION_PROFILE;
    Object.entries(THEIRS).forEach(([name, content]) => write(name, content));
    freshProcess();
  });

  afterEach(() => {
    process.argv = savedArgv;
    restoreEnv(savedEnv);
    fs.rmSync(appData, { recursive: true, force: true });
  });

  it('starts in a folder of its own, and not with an account of the old edition', () => {
    const before = theirs();
    expect(checkBeforeStart(VERSION)).to.include({ ok: true, databaseExists: false });
    expect(userDataPathFor(getSelectedAccount())).to.equal(path.join(appData, DATA_FOLDER));
    expect(listAccounts().map(a => a.id)).to.deep.equal(['default']);
    expect(theirs()).to.deep.equal(before);
  });

  it('leaves everything of Session as it is, whatever is done with accounts', () => {
    const before = theirs();
    checkBeforeStart(VERSION);
    recordAccountProcess();
    recordWrittenBy(userDataPathFor(getSelectedAccount()), VERSION);
    const added = addAccount('Second');
    fs.mkdirSync(userDataPathFor(added));
    renameAccount(added.id, 'Renamed');
    markAccountUsed(added.id);
    expect(forgetAccount(added.id).removed).to.equal(true);
    // a stale lock and a damaged list: both are cleared up, which removes and rewrites files
    fs.mkdirSync(`${ourRegistry()}.lock`);
    fs.writeFileSync(
      path.join(`${ourRegistry()}.lock`, 'owner'),
      JSON.stringify({ pid: 2 ** 30, at: 0, token: 'x' })
    );
    fs.writeFileSync(ourRegistry(), '{ torn');
    freshProcess();
    expect(checkBeforeStart(VERSION).ok).to.equal(true);
    expect(listAccounts().map(a => a.id)).to.deep.equal(['default', added.id]);
    expect(theirs()).to.deep.equal(before);
  });

  it('still uses its own folder when the list of accounts cannot be read', () => {
    const before = theirs();
    fs.mkdirSync(ourRegistry()); // a folder in its place: neither readable nor replaceable
    expect(checkBeforeStart(VERSION).ok).to.equal(true);
    expect(userDataPathFor(getSelectedAccount())).to.equal(path.join(appData, DATA_FOLDER));
    expect(theirs()).to.deep.equal(before);
  });

  it('writes nothing at all when it refuses', () => {
    write(`${DATA_FOLDER}/${WRITTEN_BY_FILE}`, '{"version":"1.20.0"}');
    const before = everything();
    expect(checkBeforeStart(VERSION)).to.include({ ok: false, refusal: 'written-by-newer' });
    expect(everything()).to.deep.equal(before);
  });

  it('checks the folder of the account that was asked for', () => {
    const added = addAccount();
    write(`${DATA_FOLDER}-acct-${added.id}/config.json`, '{"somethingNew":1}');
    freshProcess();
    expect(checkBeforeStart(VERSION).ok).to.equal(true);
    freshProcess();
    process.argv = ['node', 'app', `${PROFILE_ARG_PREFIX}${added.id}`];
    expect(checkBeforeStart(VERSION)).to.include({ ok: false, refusal: 'settings-unknown' });
  });

  it('checks the folder it will open when a damaged list was repaired', () => {
    const added = addAccount();
    write(`${DATA_FOLDER}-acct-${added.id}/config.json`, '{"somethingNew":1}');
    fs.writeFileSync(ourRegistry(), '{ torn');
    freshProcess();
    process.argv = ['node', 'app', `${PROFILE_ARG_PREFIX}${added.id}`];
    expect(checkBeforeStart(VERSION)).to.include({ ok: false, refusal: 'settings-unknown' });
    expect(getSelectedAccount().id).to.equal(added.id);
  });

  ['Session', `Session-acct-${OLD_ACCOUNT}`, 'Session-development'].forEach(target => {
    it(`refuses when our folder leads to ${target}`, function linkTest() {
      if (process.platform === 'win32') {
        this.skip(); // links need a special right there
      }
      fs.symlinkSync(path.join(appData, target), path.join(appData, DATA_FOLDER));
      const before = everything();
      expect(checkBeforeStart(VERSION)).to.include({
        ok: false,
        refusal: 'folder-of-another-program',
      });
      expect(everything()).to.deep.equal(before);
    });
  });

  it('does not take its own folders for foreign ones', () => {
    fs.mkdirSync(path.join(appData, DATA_FOLDER));
    fs.mkdirSync(path.join(appData, `${DATA_FOLDER}-acct-bbbbbbbbbbbb`));
    const foreign = foreignFolders().map(folder => path.basename(folder));
    expect(foreign).to.include.members([
      'Session',
      'Session-development',
      `Session-acct-${OLD_ACCOUNT}`,
    ]);
    expect(foreign.filter(isOurs)).to.deep.equal([]);
  });

  it('knows the folder of Session also before it exists', () => {
    fs.rmSync(path.join(appData, 'Session'), { recursive: true });
    expect(foreignFolders()).to.include(path.join(appData, 'Session'));
  });

  it('notes the version so that an older one refuses, and leaves no half file', () => {
    const folder = path.join(appData, DATA_FOLDER);
    recordWrittenBy(folder, '1.19.3');
    expect(fs.readdirSync(folder)).to.deep.equal([WRITTEN_BY_FILE]);
    expect(checkBeforeStart('1.19.3').ok).to.equal(true);
    freshProcess();
    expect(checkBeforeStart(VERSION)).to.include({ ok: false, refusal: 'written-by-newer' });
  });
});
