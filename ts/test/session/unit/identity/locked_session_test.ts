import fs from 'fs';
import os from 'os';
import path from 'path';

import { expect } from 'chai';

import { getDatabaseKey, type KeyConfig, type KeySealer } from '../../../../node/database_key';
import { start } from '../../../../node/config/base_config';
import type { CopyOutcome } from '../../../../node/config/copy_earlier_accounts';
import {
  explainResults,
  findEarlierAccounts,
  offerEarlierAccounts,
} from '../../../../node/config/earlier_accounts';
import {
  getSelectedAccount,
  resetAccountsModuleForTesting,
  userDataPathFor,
} from '../../../../node/config/profiles';
import { checkBeforeStart } from '../../../../node/config/start_check';
import { APP_NAME, DATA_FOLDER } from '../../../../shared/identity';
import { restoreEnv } from '../../../test-utils/restoreEnv';

const VERSION = '1.19.2';
const SESSIONS_KEY = 'ab'.repeat(32);
const ADDED = ['Session-acct-aaaaaaaaaaaa', 'Session-acct-bbbbbbbbbbbb'];

/** One entry of a keychain: it opens only what it sealed itself, and notes what it was given. */
class StandInKeychain implements KeySealer {
  public asked: Array<string> = [];
  private readonly entry: string;

  constructor(entry: string) {
    this.entry = entry;
  }

  isEncryptionAvailable() {
    return true;
  }

  getSelectedStorageBackend() {
    return 'gnome_libsecret';
  }

  encryptString(plainText: string) {
    return Buffer.from(`${this.entry}:${plainText}`);
  }

  decryptString(encrypted: Buffer) {
    const text = encrypted.toString();
    this.asked.push(text);
    if (!text.startsWith(`${this.entry}:`)) {
      throw new Error('sealed by another entry');
    }
    return text.slice(this.entry.length + 1);
  }
}

/**
 * The case in which 1.18.5-better.1 cost people their messages: Session 1.19 has locked the key in
 * its folder, and there are further accounts of our earlier edition beside it.
 */
describe('first start beside a Session whose key is locked', () => {
  let appData: string;
  let savedArgv: Array<string>;
  let savedEnv: NodeJS.ProcessEnv;
  let sessions: StandInKeychain;
  let ours: StandInKeychain;

  function write(name: string, content: string) {
    const file = path.join(appData, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  /** Rights, both times of change and content of all that is not ours. The time of a folder shows a file that came and went. */
  function theirs() {
    const out: Record<string, string> = {};
    const walk = (relative: string) => {
      const full = path.join(appData, relative);
      const stat = fs.lstatSync(full);
      const facts = `${stat.mode} ${stat.mtimeMs} ${stat.ctimeMs}`;
      if (stat.isDirectory()) {
        out[relative] = `folder ${facts}`;
        fs.readdirSync(full).forEach(name => walk(path.join(relative, name)));
      } else {
        out[relative] = `${facts} ${fs.readFileSync(full, 'base64')}`;
      }
    };
    fs.readdirSync(appData)
      .filter(name => !name.startsWith(DATA_FOLDER))
      .forEach(walk);
    return out;
  }

  const configOf = (folder: string) =>
    start('user', path.join(folder, 'config.json')) as unknown as KeyConfig;

  /** What the program does up to the open database, in the same order. */
  function firstStart() {
    const verdict = checkBeforeStart(VERSION);
    if (!verdict.ok) {
      throw new Error(`refused: ${verdict.refusal}`);
    }
    const folder = userDataPathFor(getSelectedAccount());
    fs.mkdirSync(folder, { recursive: true });
    const { databaseExists } = verdict;
    const deps = { config: configOf(folder), sealer: ours, platform: 'linux' as const };
    return { folder, databaseExists, key: getDatabaseKey(deps, { databaseExists }) };
  }

  beforeEach(() => {
    appData = fs.mkdtempSync(path.join(os.tmpdir(), 'locked-session-'));
    savedArgv = process.argv;
    savedEnv = { ...process.env };
    process.argv = ['node', 'app'];
    process.env.NODE_ENV = 'production';
    delete process.env.NODE_APP_INSTANCE;
    delete process.env.SESSION_PROFILE;
    sessions = new StandInKeychain('Session');
    ours = new StandInKeychain(APP_NAME);
    write(
      'Session/config.json',
      JSON.stringify({
        encryptedKey: sessions.encryptString(SESSIONS_KEY).toString('base64'),
        encryptedKeyBackend: 'gnome_libsecret',
      })
    );
    write('Session/sql/db.sqlite', 'made-up database');
    ADDED.forEach((name, i) => {
      write(`${name}/config.json`, JSON.stringify({ key: `${i}c`.repeat(32) }));
      write(`${name}/sql/db.sqlite`, `made-up database ${i}`);
    });
    write('Session-accounts.json', '{"version":1,"activeId":"aaaaaaaaaaaa","accounts":[]}');
    resetAccountsModuleForTesting(appData);
  });

  afterEach(() => {
    process.argv = savedArgv;
    restoreEnv(savedEnv);
    fs.rmSync(appData, { recursive: true, force: true });
  });

  it('starts in our folder with a new key of our own and leaves theirs byte for byte', () => {
    const before = theirs();
    const { folder, databaseExists, key } = firstStart();

    expect(folder).to.equal(path.join(appData, DATA_FOLDER));
    expect(databaseExists).to.equal(false);
    expect(key)
      .to.match(/^[0-9a-f]{64}$/)
      .and.not.equal(SESSIONS_KEY);
    const stored = JSON.parse(fs.readFileSync(path.join(folder, 'config.json'), 'utf8'));
    expect(stored).to.have.keys(['encryptedKey', 'encryptedKeyBackend']);
    expect(theirs()).to.deep.equal(before);
  });

  it('never hands the locked key of Session to a keychain', () => {
    firstStart();
    expect(ours.asked).to.have.length(1);
    expect(ours.asked[0].startsWith(`${APP_NAME}:`)).to.equal(true);
    expect(sessions.asked).to.deep.equal([]);
  });

  it('loses nothing: Session still gets its key, and we get ours at the next start', () => {
    const { folder, key } = firstStart();

    const session = {
      config: configOf(path.join(appData, 'Session')),
      sealer: sessions,
      platform: 'linux' as const,
    };
    expect(getDatabaseKey(session, { databaseExists: true })).to.equal(SESSIONS_KEY);

    fs.mkdirSync(path.join(folder, 'sql'));
    fs.writeFileSync(path.join(folder, 'sql', 'db.sqlite'), 'ours');
    resetAccountsModuleForTesting(appData);
    const second = firstStart();
    expect(second.databaseExists).to.equal(true);
    expect(second.key).to.equal(key);
  });

  it('tells about each account that was found, and changes nothing by looking', () => {
    const before = theirs();
    const found = findEarlierAccounts();
    expect(found).to.deep.equal({ session: true, added: ADDED, earlierEdition: true });

    const text = offerEarlierAccounts(found, APP_NAME);
    ['Session', ...ADDED].forEach(name => {
      expect(text?.detail.split(`Folder "${name}":`)).to.have.length(2);
    });
    expect(text?.message).to.match(/^Copy .*\?$/);
    expect(text?.detail).to.contain('Nothing in them is changed, moved or deleted');
    // the person has to know this before the yes
    expect(text?.detail).to.contain('twice').and.to.contain('delete');
    expect(theirs()).to.deep.equal(before);
  });

  /**
   * After the earlier edition has written a wrong key, the next start of Session locks it over the
   * right one. We cannot know whether that happened, so nobody may be sent to Session unwarned.
   */
  [
    { session: true, added: [], earlierEdition: true },
    { session: false, added: ADDED, earlierEdition: true },
    { session: true, added: ADDED, earlierEdition: true },
  ].forEach(found => {
    it(`sends nobody to Session, and says to copy first (${JSON.stringify(found)})`, () => {
      const detail = offerEarlierAccounts(found, APP_NAME)?.detail ?? '';
      expect(detail).to.not.match(/you can (go on )?open|with Session\b|you use in Session/i);
      // before everything else in the window
      expect(detail.split('\n\n')[0]).to.match(
        /make a copy .* before you open or uninstall Session/
      );
      expect(detail.includes('Session does not show this account')).to.equal(!!found.added.length);
    });
  });

  /** The list can have been deleted, or the folder came from another computer without it. */
  it('without a sign: the same advice in one sentence, at the end of the window', () => {
    const found = { session: true, added: [], earlierEdition: false };
    const parts = offerEarlierAccounts(found, APP_NAME)?.detail.split('\n\n') ?? [];
    const speaking = parts.filter(part => /make a copy/.test(part));
    expect(speaking).to.deep.equal(parts.slice(-1));
    expect(speaking[0])
      .to.match(
        /^If you have ever used .*1\.18\.5-better\.1.* make a copy .* before you open or uninstall Session/
      )
      .and.to.contain('unreadable for good')
      .and.to.not.match(/\bkeys?\b/i);
    expect(speaking[0].match(/\.( |$)/g)).to.have.length(1);
    expect(parts.join(' ')).to.not.match(
      /you can (go on )?open|with Session\b|you use in Session/i
    );
  });

  it('with a sign: the advice is at the top, and only there', () => {
    const found = { session: true, added: ADDED, earlierEdition: true };
    const parts = offerEarlierAccounts(found, APP_NAME)?.detail.split('\n\n') ?? [];
    expect(parts.filter(part => /make a copy/.test(part))).to.deep.equal(parts.slice(0, 1));
    expect(parts[0]).to.match(/^Have you ever started the earlier edition 1\.18\.5-better\.1/);
  });

  describe('the sign that the earlier edition was started here', () => {
    const only = (...names: Array<string>) => {
      fs.readdirSync(appData).forEach(name =>
        fs.rmSync(path.join(appData, name), { recursive: true })
      );
      names.forEach(name => write(`${name}/config.json`, '{}'));
    };
    const warned = () => {
      const detail = offerEarlierAccounts(findEarlierAccounts(), APP_NAME)?.detail;
      expect(detail).to.contain('Folder "Session":');
      // at the top; without a sign the advice is the last sentence
      return /make a copy .* before you open/.test(detail?.split('\n\n')[0] ?? '');
    };

    it('is not there: Session alone, and our own files, bring no warning at the top', () => {
      only('Session', 'Session-development');
      write(`${DATA_FOLDER}-accounts.json`, '{}');
      expect(warned()).to.equal(false);
    });

    it('is its list of accounts, which it wrote at every start, or an account added in it', () => {
      only('Session');
      write('Session-accounts.json', '{}');
      expect(warned()).to.equal(true);
      only('Session', ADDED[0]);
      expect(warned()).to.equal(true);
    });

    [
      'Session-accounts.json.lock',
      'Session-accounts.json.1-0badc0de.tmp',
      'Session-accounts.json.corrupt-20261126',
      'Session-accounts-development.json',
      'Session-acct-renamed-by-somebody',
    ].forEach(name => {
      it(`not sure, so it warns: only ${name} is left`, () => {
        only('Session');
        write(name, '');
        expect(warned()).to.equal(true);
      });
    });

    it('not sure, so it warns: the folder is a link, and its neighbours are elsewhere', () => {
      only('elsewhere');
      fs.symlinkSync(path.join(appData, 'elsewhere'), path.join(appData, 'Session'), 'junction');
      expect(warned()).to.equal(true);
    });
  });

  const OUTCOMES: Array<CopyOutcome> = [
    'copied',
    'in-use',
    'link',
    'no-data',
    'unreadable',
    'newer',
    'key-locked',
    'key-damaged',
    'key-missing',
    'does-not-open',
    'no-password',
    'no-room',
    'stopped',
    'failed',
  ];

  it('says for each account what happened, in words of its own for each case', () => {
    const texts = OUTCOMES.map(outcome =>
      explainResults([{ folder: 'Session', outcome }], APP_NAME)
        .detail.split('\n\n')
        .find(part => part.startsWith('Folder "Session":'))
    );
    expect(new Set(texts).size).to.equal(OUTCOMES.length);
    texts.slice(1).forEach(text => expect(text).to.contain('Not copied, because'));

    const mixed = explainResults(
      [
        { folder: 'Session', outcome: 'key-locked' },
        { folder: ADDED[0], outcome: 'copied' },
      ],
      APP_NAME
    );
    expect(mixed.message).to.equal('1 of 2 accounts were copied.');
    expect(mixed.detail).to.contain('Folder "Session": Not copied');
    expect(mixed.detail).to.contain(`Folder "${ADDED[0]}": Copied`);
  });

  it('names a way for a locked key, and sends nobody with a damaged one to Session', () => {
    const detail = (outcome: CopyOutcome) =>
      explainResults([{ folder: 'Session', outcome }], APP_NAME).detail;
    expect(detail('key-locked')).to.contain('Export Backup').and.to.contain('recovery password');
    expect(detail('key-damaged')).to.contain('do not open it with Session');
    expect(detail('key-damaged')).to.contain('recovery password').and.to.not.contain('Backup');
    ['key-locked', 'key-damaged'].forEach(outcome =>
      expect(detail(outcome as CopyOutcome)).to.match(/make a copy .* before you open/)
    );
  });

  it('warns before any advice to open Session, and only with the sign or when the state is unclear', () => {
    const detail = (outcome: CopyOutcome, earlierEdition?: boolean) =>
      explainResults([{ folder: 'Session', outcome }], APP_NAME, earlierEdition).detail;
    const warning = /make a copy .* before you open/;
    [true, undefined].forEach(sign => {
      expect(detail('key-locked', sign).split('\n\n')[0]).to.match(warning);
    });
    expect(detail('key-locked', false)).to.contain('Export Backup').and.to.not.match(warning);
    // what the earlier edition leaves behind, whether or not its list is still there
    (['key-damaged', 'does-not-open'] as const).forEach(outcome => {
      expect(detail(outcome, false).split('\n\n')[0], outcome).to.match(warning);
    });
    expect(detail('copied', true)).to.not.match(warning);
  });

  it('sends nobody to Session while any of the folders is in the damaged state', () => {
    const locked = { folder: 'Session', outcome: 'key-locked' as const };
    [
      { folder: ADDED[0], outcome: 'key-damaged' as const },
      { folder: ADDED[0], outcome: 'no-room' as const, twoKeys: true as const },
    ].forEach(other => {
      const { detail } = explainResults([locked, other], APP_NAME, false);
      expect(detail).to.not.contain('Export Backup').and.to.not.contain('If Session still opens');
      expect(detail.split('\n\n')[0]).to.match(/make a copy .* before you open/);
    });
  });

  it('says that a right password can fail too, and which file can keep a folder locked', () => {
    const detail = (outcome: CopyOutcome) =>
      explainResults([{ folder: 'Session', outcome }], APP_NAME, false).detail;
    expect(detail('no-password'))
      .to.contain('may be damaged')
      .and.to.contain('Keep the old folder');
    expect(detail('in-use')).to.contain('"SingletonLock"');
  });

  it('speaks of messages, not of keys', () => {
    const texts = [
      offerEarlierAccounts({ session: true, added: ADDED, earlierEdition: true }, APP_NAME)?.detail,
      ...OUTCOMES.map(
        outcome => explainResults([{ folder: 'Session', outcome }], APP_NAME, true).detail
      ),
    ];
    texts.forEach(text => expect(text).to.not.match(/\bkeys?\b/i));
    expect(texts[0]).to.contain('Otherwise your old messages can become unreadable for good.');
  });

  it('says nothing when there is nothing: files, other names and our own folders do not count', () => {
    fs.readdirSync(appData).forEach(name =>
      fs.rmSync(path.join(appData, name), { recursive: true })
    );
    write('Session-accounts.json', '{}');
    write('Session-development/config.json', '{}');
    write('Session-acct-not-one-of-ours/config.json', '{}');
    write(`${DATA_FOLDER}/config.json`, '{}');
    write(`${DATA_FOLDER}-acct-aaaaaaaaaaaa/config.json`, '{}');
    const found = findEarlierAccounts();
    expect(found).to.include({ session: false }).and.to.deep.include({ added: [] });
    expect(offerEarlierAccounts(found, APP_NAME)).to.equal(null);

    resetAccountsModuleForTesting(path.join(appData, 'not-there'));
    expect(offerEarlierAccounts(findEarlierAccounts(), APP_NAME)).to.equal(null);
  });
});
