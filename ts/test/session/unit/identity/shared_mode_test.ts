/* eslint-disable no-await-in-loop */
import childProcess from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';
import Module from 'module';
import os from 'os';
import path from 'path';

import SQL from '@signalapp/sqlcipher';
import { expect } from 'chai';
import Sinon from 'sinon';

import packageJson from '../../../../../package.json';
import { buildAccountLaunch, buildRelaunchOptions } from '../../../../node/config/account_process';
import { noteWhetherEmpty } from '../../../../node/config/empty_account';
import {
  addSharedAccount,
  clearAccountProcessRecord,
  forgetAccount,
  isSharedAccount,
  listAccounts,
  markAccountUsed,
  readRegistry,
  recordAccountProcess,
  resetAccountsModuleForTesting,
  SHARED_ACCOUNT_ID,
  SHARED_CHECKED_PREFIX,
  userDataPathFor,
} from '../../../../node/config/profiles';
import {
  CHECKING_FOLDER,
  askAboutSharing,
  explainSharedRefusal,
  isSharedModeAvailable,
  type SharedRefusal,
} from '../../../../node/config/shared_session';
import {
  isSessionsFolderOpen,
  noteSessionsFolderOpen,
} from '../../../../node/config/sessions_folder';
import { recordWrittenBy } from '../../../../node/config/start_check';
import { NEWEST_SCHEMA_VERSION } from '../../../../node/copied_database';
import { createTemplate } from '../../../../node/menu';
import { keyDatabase } from '../../../../node/migration/signalMigrations';
import { APP_NAME, DATA_FOLDER } from '../../../../shared/identity';
import { loadWithStandIns } from '../../../test-utils/standIn';
import { restoreEnv } from '../../../test-utils/restoreEnv';

const MAINS = path.join(__dirname, '..', '..', '..', '..', 'mains');
const KEY = 'ab'.repeat(32);
const WRONG_KEY = 'cd'.repeat(32);
const GNOME = 'gnome_libsecret';

/**
 * The shared mode, from the real `start.ts` on. Electron is a stand-in that does the harm the real one
 * does (read in its source): it writes into its data folder as it starts, on Windows it replaces a key in
 * `Local State` that it cannot open, and it makes a new entry in the keychain when there is none.
 */
describe('the shared mode: Session and this program with one folder', () => {
  let appData: string;
  let savedArgv: Array<string>;
  let savedEnv: NodeJS.ProcessEnv;
  let savedPlatform: PropertyDescriptor;
  let app: EventEmitter & Record<string, any>;
  let events: Array<string>;
  let boxes: Array<Record<string, any>>;
  /** entries of the keychain by the name of the program, and what each one locks with */
  let keychain: Map<string, string>;
  let backend: string;
  let asked: Array<string>;
  let nameAtReady: string;
  let nameWhenLoaded: string | undefined;
  let onReady: () => void;
  /** what the system answers when it is asked for Session's entry; without it, what the keychain holds */
  let answers: Array<object>;
  let looked: Array<{ file: string; args: Array<string>; options: any }>;
  let order: Array<string>;

  const inSession = (name: string) => path.join(appData, 'Session', name);
  const write = (name: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(appData, name)), { recursive: true });
    fs.writeFileSync(path.join(appData, name), content);
  };
  const setPlatform = (value: string) =>
    Object.defineProperty(process, 'platform', { ...savedPlatform, value });

  /** Names, kind, content, size, rights, and both times of change. */
  const digest = (folder: string) => {
    const out: Array<string> = [];
    const walk = (name: string) => {
      const file = path.join(folder, name);
      const info = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!info) {
        return;
      }
      const content = info.isFile() ? fs.readFileSync(file).toString('hex') : '';
      const { mode, size, ino, mtimeMs, ctimeMs } = info;
      out.push([name, mode, size, ino, mtimeMs, ctimeMs, content].join('|'));
      if (info.isDirectory()) {
        fs.readdirSync(file)
          .sort()
          .forEach(child => walk(path.join(name, child)));
      }
    };
    walk('');
    return out;
  };

  const makeDatabase = (key: string, layout: number) => {
    fs.mkdirSync(inSession('sql'), { recursive: true });
    const db = new SQL(inSession('sql/db.sqlite'));
    keyDatabase(db, key);
    db.exec('CREATE TABLE loki_schema(id INTEGER PRIMARY KEY, version INTEGER);');
    db.exec(`INSERT INTO loki_schema(version) VALUES (${layout});`);
    db.close();
  };
  const lock = (key: string, entry = 'of session') =>
    Buffer.from(`${entry}:${key}`).toString('base64');
  const settings = (value: object) => write('Session/config.json', JSON.stringify(value));

  /** A made-up folder as Session leaves it once it has locked its key. */
  const makeSession = ({ key = KEY, layout = NEWEST_SCHEMA_VERSION } = {}) => {
    makeDatabase(KEY, layout);
    settings({ encryptedKey: lock(key), encryptedKeyBackend: GNOME });
    write('Session/Local State', '{"os_crypt":{"encrypted_key":"of session"}}');
    keychain.set('Session', 'of session');
  };

  const entryInUse = () => {
    if (process.platform === 'win32') {
      const state = JSON.parse(fs.readFileSync(path.join(app.userData, 'Local State'), 'utf8'));
      return state.os_crypt.encrypted_key;
    }
    if (!keychain.has(nameAtReady)) {
      keychain.set(nameAtReady, 'a new one');
    }
    return keychain.get(nameAtReady);
  };
  /** The form in which `busctl` answered beside a real GNOME keyring, 2026-12-25. */
  const found = (unlocked: number, locked = 0) => {
    const paths = (count: number, from: number) =>
      Array.from(
        { length: count },
        (_, i) => `/org/freedesktop/secrets/collection/login/${from + i}`
      );
    const data = [paths(unlocked, 1), paths(locked, 1 + unlocked)];
    return { status: 0, stdout: `${JSON.stringify({ type: 'aoao', data })}\n`, stderr: '' };
  };
  const says = (stdout: string) => ({ status: 0, stdout, stderr: '' });
  const failsWith = (code: string) => ({
    status: null,
    stdout: null,
    stderr: null,
    error: Object.assign(new Error(code), { code }),
  });
  const NO_SERVICE = {
    status: 1,
    stdout: '',
    stderr: 'Call failed: Name "org.freedesktop.secrets" does not exist\n',
  };

  const safeStorage = {
    getSelectedStorageBackend: () => backend,
    isEncryptionAvailable: () => {
      asked.push('available');
      order.push('electron');
      return !!entryInUse();
    },
    decryptString: (locked: Buffer) => {
      asked.push('decrypt');
      const [entry, key] = locked.toString().split(':');
      if (entry !== entryInUse()) {
        throw new Error('cannot be opened');
      }
      return key;
    },
    encryptString: () => {
      throw new Error('nothing is to be locked in a check');
    },
  };

  const settled = async () => {
    for (let i = 0; i < 400 && !events.some(e => e.startsWith('exit') || e === 'loaded'); i++) {
      await new Promise(resolve => {
        setTimeout(resolve, 5);
      });
    }
  };

  /** One start of the program for the shared account. */
  const run = async (...args: Array<string>) => {
    process.argv = ['node', 'app', `--profile=${SHARED_ACCOUNT_ID}`, ...args];
    resetAccountsModuleForTesting(appData);
    events = [];
    boxes = [];
    asked = [];
    nameWhenLoaded = undefined;
    app.name = APP_NAME;
    app.userData = '';
    app.removeAllListeners();
    // the program itself is not loaded: being asked for is what counts
    const load = (Module as any)._load;
    (Module as any)._load = function loadExceptMain(request: string, ...rest: Array<unknown>) {
      if (request === './main_node') {
        events.push('loaded');
        nameWhenLoaded = app.name;
        return {};
      }
      return load.call(this, request, ...rest);
    };
    loadWithStandIns(
      path.join(MAINS, 'start'),
      {
        electron: {
          app,
          safeStorage,
          dialog: {
            showMessageBoxSync: (box: Record<string, any>) => {
              boxes.push(box);
              return 0;
            },
          },
          ipcMain: new EventEmitter(),
          BrowserWindow: EventEmitter,
        },
      },
      ['copy_start', 'shared_start', 'refuse', 'sessions_name'].map(name => path.join(MAINS, name))
    );
    (Module as any)._load = load;
    await settled();
  };

  const relaunchArgs = (): Array<string> =>
    JSON.parse(events.find(e => e.startsWith('relaunch '))?.slice('relaunch '.length) ?? '[]');
  const checkedArg = () => relaunchArgs().find(arg => arg.startsWith(SHARED_CHECKED_PREFIX)) ?? '';

  const expectRefusal = async (refusal: SharedRefusal, ...args: Array<string>) => {
    const before = digest(path.join(appData, 'Session'));
    await run(...args);
    expect(boxes.map(box => box.message)).to.deep.equal([explainSharedRefusal(refusal, APP_NAME)]);
    expect(events.at(-1)).to.equal('exit 1');
    expect(relaunchArgs()).to.deep.equal([]);
    expect(events).to.not.include('loaded');
    expect(events).to.not.include(`setPath ${path.join(appData, 'Session')}`);
    expect(digest(path.join(appData, 'Session'))).to.deep.equal(before);
    expect(fs.existsSync(path.join(appData, CHECKING_FOLDER))).to.equal(false);
  };

  beforeEach(() => {
    // on a Mac the folder for temporary files is itself behind a link
    appData = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shared-')));
    savedArgv = process.argv;
    savedEnv = { ...process.env };
    savedPlatform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor;
    process.env.NODE_ENV = 'production';
    delete process.env.NODE_APP_INSTANCE;
    delete process.env.SESSION_PROFILE;
    resetAccountsModuleForTesting(appData);
    setPlatform('linux');
    keychain = new Map([['Somebody else', 'of somebody else']]);
    backend = GNOME;
    nameAtReady = '';
    onReady = () => undefined;
    answers = [];
    asked = [];
    looked = [];
    order = [];
    // no test may start a program: only this one question is answered
    Sinon.stub(childProcess, 'spawnSync').callsFake(((file: string, args: any, options: any) => {
      if (!file.endsWith('/busctl')) {
        throw new Error(`a test wanted to start ${file}`);
      }
      looked.push({ file, args, options });
      order.push('look');
      return answers.shift() ?? found(keychain.has('Session') ? 1 : 0);
    }) as any);
    let isReady = false;
    app = Object.assign(new EventEmitter(), {
      name: APP_NAME,
      userData: '',
      setName: (name: string) => {
        app.name = name;
      },
      setPath: (_name: string, folder: string) => {
        events.push(`setPath ${folder}`);
        app.userData = folder;
        isReady = false;
      },
      whenReady: async () => {
        if (!isReady) {
          isReady = true;
          order.push('ready');
          nameAtReady = app.name;
          fs.writeFileSync(path.join(app.userData, 'Preferences'), 'of Electron');
          const state = path.join(app.userData, 'Local State');
          if (
            process.platform === 'win32' &&
            !(fs.existsSync(state) && fs.readFileSync(state, 'utf8').includes('of session'))
          ) {
            fs.writeFileSync(state, '{"os_crypt":{"encrypted_key":"a new one"}}');
          }
          app.emit('ready');
          onReady();
        }
      },
      requestSingleInstanceLock: () => true,
      releaseSingleInstanceLock: () => undefined,
      relaunch: ({ args }: { args: Array<string> }) =>
        events.push(`relaunch ${JSON.stringify(args)}`),
      exit: (code: number) => events.push(`exit ${code}`),
    });
    Sinon.stub(console, 'log');
    Sinon.stub(console, 'error');
    expect(addSharedAccount()).to.equal(true);
  });

  afterEach(() => {
    noteSessionsFolderOpen(false);
    Sinon.restore();
    Object.defineProperty(process, 'platform', savedPlatform);
    process.argv = savedArgv;
    restoreEnv(savedEnv);
    fs.rmSync(appData, { recursive: true, force: true });
  });

  describe('the setting', () => {
    it('is off by default, and turning it on moves no account of ours', () => {
      fs.rmSync(path.join(appData, `${DATA_FOLDER}-accounts.json`));
      expect(listAccounts().some(isSharedAccount)).to.equal(false);

      expect(addSharedAccount()).to.equal(true);
      expect(addSharedAccount()).to.equal(true);

      expect(listAccounts().map(userDataPathFor)).to.deep.equal([
        path.join(appData, DATA_FOLDER),
        path.join(appData, 'Session'),
      ]);
      expect(listAccounts()[1].runInBackground).to.equal(false);
    });

    it('never becomes the account that opens by itself', () => {
      expect(markAccountUsed(SHARED_ACCOUNT_ID)).to.equal(true);
      expect(readRegistry().activeId).to.equal('default');
    });

    const withDialog = (answer: number, spawned: Array<Array<string>>) => {
      const shown: Array<any> = [];
      const handlers: Record<string, () => Promise<any>> = {};
      const shared = loadWithStandIns<any>(path.join(MAINS, 'shared_menu'), {
        electron: {
          dialog: {
            showMessageBoxSync: (box: any) => shown.push(box) && answer,
            showErrorBox: (_title: string, text: string) => shown.push(text),
          },
        },
        [path.join(MAINS, '..', 'node', 'config', 'account_process')]: {
          launchAccount: async (...args: Array<string>) => {
            spawned.push(args);
            return { ok: false, error: 'made up' };
          },
        },
      });
      shared.registerSharingIpc({
        handle: (name: string, handler: () => Promise<any>) => {
          handlers[name] = handler;
        },
      });
      return { shown, handlers, refuseToSetPassword: shared.refuseToSetPassword };
    };

    it('changes only after a yes, and turning it on starts that account', async () => {
      forgetAccount(SHARED_ACCOUNT_ID);
      const spawned: Array<Array<string>> = [];
      const no = withDialog(1, spawned);
      await no.handlers['change-sharing']();
      expect(no.shown[0].message).to.equal('Share the messages of Session?');
      expect(listAccounts().some(isSharedAccount)).to.equal(false);

      const yes = withDialog(0, spawned);
      expect((await yes.handlers['sharing-state']()).checked).to.equal(false);
      await yes.handlers['change-sharing']();
      expect(listAccounts().some(isSharedAccount)).to.equal(true);
      expect(spawned).to.deep.equal([[SHARED_ACCOUNT_ID, false]]);
      expect(yes.shown[1]).to.contain('made up');

      await no.handlers['change-sharing']();
      expect(no.shown[1].message).to.equal('Stop sharing with Session?');
      expect((await yes.handlers['sharing-state']()).checked).to.equal(true);
      await yes.handlers['change-sharing']();
      expect(listAccounts().some(isSharedAccount)).to.equal(false);
    });

    it('deletes nothing and sets no password in the window that shows the messages of Session', async () => {
      const { shown, handlers, refuseToSetPassword } = withDialog(0, []);
      expect(await handlers['refuse-to-delete']()).to.equal(false);
      expect(refuseToSetPassword()).to.equal(false);
      expect(shown).to.deep.equal([]);
      noteSessionsFolderOpen();
      expect(await handlers['refuse-to-delete']()).to.equal(true);
      expect(refuseToSetPassword()).to.equal(true);
      expect(shown[0].message).to.contain('These messages belong to Session');
      expect(shown[1].message).to.contain('app password');
    });

    it('cannot be turned off while the shared account is open, and says why', async () => {
      recordAccountProcess(listAccounts()[1]);
      const { shown, handlers } = withDialog(0, []);
      await handlers['change-sharing']();
      expect(shown[1]).to.contain('still running');
      expect(listAccounts().some(isSharedAccount)).to.equal(true);
    });

    it('says on Windows, before the yes, that nobody has tried it there, and what to copy first', () => {
      const words = (platform: NodeJS.Platform, isOn = false) =>
        askAboutSharing(APP_NAME, isOn, platform).detail;
      expect(words('win32')).to.contain('not been tried on Windows');
      expect(words('win32')).to.contain(`"${path.join(appData, 'Session')}"`);
      expect(words('linux')).to.not.contain('Windows');
      expect(words('win32', true)).to.not.contain('tried');
    });

    it('is turned off without touching the folder of Session', () => {
      makeSession();
      const before = digest(path.join(appData, 'Session'));
      expect(forgetAccount(SHARED_ACCOUNT_ID).removed).to.equal(true);
      expect(listAccounts().some(isSharedAccount)).to.equal(false);
      expect(digest(path.join(appData, 'Session'))).to.deep.equal(before);
    });

    it('stands in the menu on every system, and on the Mac as not available yet', () => {
      const labels = (platform: string) => {
        const { sharedMenuItem } = loadWithStandIns<any>(path.join(MAINS, 'shared_menu'), {
          electron: { dialog: {} },
        });
        const nothing = () => undefined;
        const template: Array<any> = createTemplate({
          openReleaseNotes: nothing,
          openSupportPage: nothing,
          showAbout: nothing,
          saveDebugLog: nothing,
          showWindow: nothing,
          platform,
          sharedMode: sharedMenuItem(nothing, platform),
        });
        return template[0].submenu.find((item: any) => item.label?.startsWith('Share with'));
      };
      expect(labels('linux')).to.include({ enabled: true, checked: true });
      expect(labels('win32')).to.include({ enabled: true, checked: true });
      expect(labels('darwin')).to.include({
        label: 'Share with Session (not available yet)',
        enabled: false,
        checked: false,
      });
      expect(isSharedModeAvailable('darwin')).to.equal(false);
    });
  });

  describe('a folder that fits', () => {
    ['linux', 'win32'].forEach(platform => {
      it(`is checked in our own folder and opened by the next start (${platform})`, async () => {
        setPlatform(platform);
        makeSession();
        const before = digest(path.join(appData, 'Session'));

        await run('--session-background');
        expect(events[0]).to.equal(`setPath ${path.join(appData, CHECKING_FOLDER)}`);
        expect(events.at(-1)).to.equal('exit 0');
        expect(events).to.not.include('loaded');
        expect(relaunchArgs()).to.include('--session-background');
        expect(digest(path.join(appData, 'Session'))).to.deep.equal(before);
        expect(fs.existsSync(path.join(appData, CHECKING_FOLDER))).to.equal(false);
        expect(nameAtReady).to.equal(platform === 'linux' ? 'Session' : APP_NAME);

        expect(isSessionsFolderOpen()).to.equal(false);
        await run(checkedArg());
        expect(events).to.deep.equal(['loaded']);
        // from here on nothing deletes in there as a whole
        expect(isSessionsFolderOpen()).to.equal(true);
        expect(nameWhenLoaded).to.equal(platform === 'linux' ? 'Session' : APP_NAME);
        app.emit('ready');
        expect(app.name).to.equal(APP_NAME);
      });
    });

    it('the leave is good for one start and for the files that were checked', async () => {
      makeSession();
      await run();
      const checked = checkedArg();
      expect(checked).to.have.length.greaterThan(SHARED_CHECKED_PREFIX.length);

      const facts = { argv: ['app', checked], execPath: 'app', env: {} };
      expect(buildRelaunchOptions(SHARED_ACCOUNT_ID, facts).args.join()).to.not.include(checked);
      expect(buildAccountLaunch('default', false, facts).args.join()).to.not.include(checked);

      settings({ encryptedKey: lock(KEY), encryptedKeyBackend: GNOME, startInTray: true });
      await expectRefusal('changed', checked);
    });

    it('brings the window forward when our own program has it open already', async () => {
      makeSession();
      recordAccountProcess(listAccounts()[1]);
      fs.symlinkSync(`${os.hostname()}-${process.pid}`, inSession('SingletonLock'));
      app.requestSingleInstanceLock = () => {
        events.push('handed over');
        return false;
      };
      await run();
      expect(events).to.deep.equal([
        `setPath ${path.join(appData, 'Session')}`,
        'handed over',
        'exit 0',
      ]);
    });

    it('gets no file of ours', () => {
      makeSession();
      const before = digest(path.join(appData, 'Session'));
      const [, shared] = listAccounts();
      recordAccountProcess(shared);
      recordWrittenBy(userDataPathFor(shared), '1.0.0');
      noteWhetherEmpty(userDataPathFor(shared), true);
      expect(digest(path.join(appData, 'Session'))).to.deep.equal(before);
      expect(forgetAccount(SHARED_ACCOUNT_ID).removed).to.equal(false);
      clearAccountProcessRecord(shared);
      expect(forgetAccount(SHARED_ACCOUNT_ID).removed).to.equal(true);
    });
  });

  describe('the three traps', () => {
    it('trap 1, Windows: a key that cannot be opened is replaced in our folder only', async () => {
      setPlatform('win32');
      makeSession();
      write('Session/Local State', '{"os_crypt":{"encrypted_key":"of another user"}}');
      await expectRefusal('key-not-readable');
      expect(asked).to.include('decrypt');
      expect(fs.readFileSync(inSession('Local State'), 'utf8')).to.include('of another user');
    });

    it('trap 1, Windows: without a key in Local State nothing is even tried', async () => {
      setPlatform('win32');
      makeSession();
      write('Session/Local State', '{}');
      await expectRefusal('key-not-readable');
      expect(asked).to.deep.equal([]);
      fs.rmSync(inSession('Local State'));
      await expectRefusal('key-not-readable');
      expect(asked).to.deep.equal([]);
    });

    it('trap 2: a key that is not locked yet makes no entry in the keychain', async () => {
      makeSession();
      keychain.delete('Session');
      settings({ key: KEY });
      await expectRefusal('key-not-locked');
      expect(asked).to.deep.equal([]);
      expect([...keychain.keys()]).to.deep.equal(['Somebody else']);
    });

    it('trap 2: a key locked with another keychain makes no entry in this one', async () => {
      makeSession();
      keychain.delete('Session');
      answers = [found(1)]; // it is in the other one
      backend = 'kwallet6';
      await expectRefusal('key-not-readable');
      expect(asked).to.deep.equal([]);
      expect([...keychain.keys()]).to.deep.equal(['Somebody else']);
    });

    it('trap 3: what Electron writes as it starts goes into our folder, removed afterwards', async () => {
      makeSession({ key: WRONG_KEY });
      let written: Array<string> = [];
      onReady = () => {
        written = fs.readdirSync(path.join(appData, CHECKING_FOLDER));
      };
      await expectRefusal('key-not-readable');
      expect(written).to.include('Preferences');
    });
  });

  describe('looks for the entry of Session before Electron asks for it', () => {
    it('was compared with the way this very Electron asks', () => {
      // At a new number first compare key_storage_libsecret.cc, as keychain_entry.ts says. Asked in another
      // way, Electron could make a new entry, and Session would lose the key to its messages.
      expect(packageJson.devDependencies.electron).to.match(/^45\./);
    });

    const expectNotAsked = async (refusal: string, answer?: object, looks = 1) => {
      const before = JSON.stringify([...keychain]);
      answers = answer ? Array(looks).fill(answer) : [];
      asked = [];
      looked = [];
      await expectRefusal(refusal as SharedRefusal);
      expect(asked, 'Electron was asked').to.deep.equal([]);
      expect(JSON.stringify([...keychain])).to.equal(before);
      expect(looked).to.have.length(looks);
      expect(boxes[0].message).to.not.equal(explainSharedRefusal('failed', APP_NAME));
    };

    it('missing: Electron is not asked, and no entry is made', async () => {
      makeSession();
      keychain.delete('Session');
      await expectNotAsked('entry-missing');
      expect([...keychain.keys()]).to.deep.equal(['Somebody else']);
      expect(boxes[0].message).to.contain('do not open Session');
    });

    it('several: nobody can say which one fits', async () => {
      makeSession();
      await expectNotAsked('entry-several', found(2));
      await expectNotAsked('entry-several', found(1, 1));
      await expectNotAsked('entry-several', found(0, 2));
    });

    it('locked: says that the keyring has to be unlocked', async () => {
      makeSession();
      await expectNotAsked('entry-locked', found(0, 1));
      expect(boxes[0].message).to.contain('unlock');
    });

    it('no service, no tool, no answer in time', async () => {
      makeSession();
      await expectNotAsked('keyring-silent', NO_SERVICE, 3);
      await expectNotAsked('no-look-tool', failsWith('ENOENT'));
      expect(boxes[0].message).to.contain('busctl');
      await expectNotAsked('keyring-silent', failsWith('ETIMEDOUT'));
      await expectNotAsked('keyring-silent', { status: null, signal: 'SIGKILL', stdout: '' }, 3);
      await expectNotAsked('keyring-silent', failsWith('EAGAIN'), 3);
    });

    // seen with the real package, 25 December 2026: silent once, though the keyring was there all the time
    [1, 2].forEach(times => {
      it(`silent for a moment (${times}): asks again and goes on`, async () => {
        makeSession();
        answers = Array(times).fill(NO_SERVICE);
        await run();
        expect(boxes).to.deep.equal([]);
        expect(checkedArg()).to.not.equal('');
        expect(looked).to.have.length(2 + times);
      });
    });

    it('silent for a moment, and then locked: the last answer counts', async () => {
      makeSession();
      answers = [NO_SERVICE, found(0, 1)];
      await expectRefusal('entry-locked');
      expect(asked).to.deep.equal([]);
      expect(looked).to.have.length(2);
    });

    it('a slow answer is not waited for again', async () => {
      makeSession();
      const now = Date.now();
      const clock = Sinon.stub(Date, 'now');
      clock.callsFake(() => now + looked.length * 5000);
      try {
        await expectNotAsked('keyring-silent', NO_SERVICE);
      } finally {
        clock.restore();
      }
    });

    it('notes what the tool said, for whoever looks for the cause', async () => {
      makeSession();
      await expectNotAsked('keyring-silent', NO_SERVICE, 3);
      const noted = (console.error as Sinon.SinonStub).args.map(args => args.join(' ')).join('\n');
      expect(noted).to.contain('status 1').and.to.contain('does not exist');
      await expectNotAsked('keyring-silent', failsWith('ETIMEDOUT'));
      expect((console.error as Sinon.SinonStub).args.flat().join('\n')).to.contain('ETIMEDOUT');
    });

    it('an answer that is not understood', async () => {
      makeSession();
      const nonsense = [
        '',
        'nonsense',
        'null',
        '[]',
        '{"type":"aoao"}',
        '{"type":"aoao","data":[["/a"]]}',
        '{"type":"aoao","data":[["/a"],[],[]]}',
        '{"type":"aoao","data":[["/a"],"/b"]}',
        '{"type":"aoao","data":[[1],[]]}',
        '{"type":"aoao","data":[["a"],[]]}',
        '{"type":"ao","data":[["/a"],[]]}',
      ];
      for (const text of nonsense) {
        await expectNotAsked('keyring-unclear', says(text));
      }
    });

    it('a keyring that the environment moves elsewhere is not asked', async () => {
      makeSession();
      process.env.SECRET_SERVICE_BUS_NAME = 'org.example.other';
      await expectRefusal('keyring-unclear' as SharedRefusal);
      expect(asked).to.deep.equal([]);
      expect(looked).to.deep.equal([]);
    });

    ['kwallet', 'kwallet5', 'kwallet6'].forEach(wallet => {
      it(`KDE: the wallet cannot be asked without opening it, so it is not asked (${wallet})`, async () => {
        makeSession();
        backend = wallet;
        settings({ encryptedKey: lock(KEY), encryptedKeyBackend: wallet });
        await expectRefusal('kde' as SharedRefusal);
        expect(asked).to.deep.equal([]);
        expect(looked).to.deep.equal([]);
        expect(boxes[0].message).to.contain('KDE');
      });
    });

    it('asks with the full path, fixed words, a time limit and nothing of the folder', async () => {
      makeSession();
      process.env.LD_LIBRARY_PATH = '/somewhere';
      process.env.DBUS_SESSION_BUS_ADDRESS = 'unix:path=/made/up';
      await run();
      expect(looked).to.have.length(2);
      const { file, args, options } = looked[0];
      expect(file).to.equal('/usr/bin/busctl');
      expect(args).to.include('--auto-start=no');
      expect(args.slice(args.indexOf('call'))).to.deep.equal([
        'call',
        'org.freedesktop.secrets',
        '/org/freedesktop/secrets',
        'org.freedesktop.Secret.Service',
        'SearchItems',
        'a{ss}',
        '1',
        'application',
        'Session',
      ]);
      expect(options.shell ?? false).to.equal(false);
      expect(options.timeout).to.be.within(1000, 10000);
      expect(options.killSignal).to.equal('SIGKILL');
      expect(options.env).to.include({ DBUS_SESSION_BUS_ADDRESS: 'unix:path=/made/up', LANG: 'C' });
      expect(options.env).to.not.have.property('LD_LIBRARY_PATH');
    });

    it('looks before Electron is ready, and again directly before the first use', async () => {
      makeSession();
      await run();
      expect(order.slice(0, 4)).to.deep.equal(['look', 'ready', 'look', 'electron']);
    });

    it('an entry that vanishes during the check is not made anew', async () => {
      makeSession();
      onReady = () => keychain.delete('Session');
      await run();
      expect(boxes[0]?.message).to.equal(
        explainSharedRefusal('entry-missing' as SharedRefusal, APP_NAME)
      );
      expect(asked).to.deep.equal([]);
      expect(keychain.has('Session')).to.equal(false);
      expect(relaunchArgs()).to.deep.equal([]);
    });

    it('the second start looks too, before it takes the folder', async () => {
      makeSession();
      await run();
      const checked = checkedArg();
      keychain.delete('Session');
      await expectRefusal('entry-missing' as SharedRefusal, checked);
      expect(asked).to.deep.equal([]);
      expect(keychain.has('Session')).to.equal(false);
    });

    it('Windows: no other program is started, the file of Session is looked at', async () => {
      setPlatform('win32');
      makeSession();
      await run();
      expect(events.at(-1)).to.equal('exit 0');
      expect(looked).to.deep.equal([]);
    });

    const lastLook = (account: string) => {
      process.argv = ['node', 'app', `--profile=${account}`];
      resetAccountsModuleForTesting(appData);
      events = [];
      boxes = [];
      const { mayAskForTheKey } = loadWithStandIns<any>(path.join(MAINS, 'shared_start'), {
        electron: {
          app,
          safeStorage,
          dialog: { showMessageBoxSync: (box: Record<string, any>) => boxes.push(box) },
        },
      });
      return mayAskForTheKey();
    };

    it('the program itself looks once more, and ends instead of asking', () => {
      makeSession();
      expect(lastLook(SHARED_ACCOUNT_ID)).to.equal(true);
      expect(boxes).to.deep.equal([]);

      keychain.delete('Session');
      expect(lastLook(SHARED_ACCOUNT_ID)).to.equal(false);
      expect(events).to.deep.equal(['exit 1']);
      // Electron has the folder by then, so this sentence would not be true any more
      expect(boxes[0].message).to.not.contain("Nothing in Session's folder was changed");
      expect(asked).to.deep.equal([]);

      keychain.set('Session', 'of session');
      backend = 'kwallet6';
      expect(lastLook(SHARED_ACCOUNT_ID)).to.equal(false);
    });

    it('an account of our own is not held up by it', () => {
      expect(lastLook('default')).to.equal(true);
      expect(looked).to.deep.equal([]);
    });
  });

  describe('refuses and changes nothing', () => {
    it('when Session runs, or the earlier edition', async () => {
      makeSession();
      fs.symlinkSync(`${os.hostname()}-${process.pid}`, inSession('SingletonLock'));
      await expectRefusal('in-use');
      expect(asked).to.deep.equal([]);
      fs.rmSync(inSession('SingletonLock'));
      write('Session-acct-aaaaaaaaaaaa/session-account.pid', JSON.stringify({ pid: process.pid }));
      await expectRefusal('in-use');
    });

    it('when the key is not the one of the database', async () => {
      makeSession({ key: WRONG_KEY });
      await expectRefusal('key-not-readable');
    });

    it('when the keychain does not give the key', async () => {
      makeSession();
      keychain.set('Session', 'another one');
      await expectRefusal('key-not-readable');
    });

    it('when the data comes from a newer Session, or from an older one', async () => {
      makeSession({ layout: NEWEST_SCHEMA_VERSION + 1 });
      await expectRefusal('newer');
      fs.rmSync(path.join(appData, 'Session'), { recursive: true });
      makeSession({ layout: NEWEST_SCHEMA_VERSION - 1 });
      await expectRefusal('older');
    });

    it('when a setting is there that only a newer Session can know', async () => {
      makeSession();
      settings({ encryptedKey: lock(KEY), encryptedKeyBackend: GNOME, fromTheFuture: 1 });
      await expectRefusal('settings-unknown');
    });

    it('when an app password is set, or two things could be the key', async () => {
      makeSession();
      settings({ dbHasPassword: true });
      await expectRefusal('app-password');
      settings({ key: KEY, encryptedKey: lock(KEY), encryptedKeyBackend: GNOME });
      await expectRefusal('key-unclear');
    });

    it('when the folder is missing, empty or a link', async () => {
      await expectRefusal('no-session');
      fs.mkdirSync(path.join(appData, 'Session'));
      await expectRefusal('database-not-found');
      makeSession();
      fs.renameSync(path.join(appData, 'Session'), path.join(appData, 'elsewhere'));
      fs.symlinkSync(path.join(appData, 'elsewhere'), path.join(appData, 'Session'));
      await expectRefusal('link');
    });

    it('when Session starts, or changes something, while the copy is checked', async () => {
      makeSession();
      onReady = () => fs.symlinkSync(`${os.hostname()}-${process.pid}`, inSession('SingletonLock'));
      await run();
      expect(boxes[0]?.message).to.equal(explainSharedRefusal('in-use', APP_NAME));
      expect(relaunchArgs()).to.deep.equal([]);
      fs.rmSync(inSession('SingletonLock'));
      onReady = () => fs.appendFileSync(inSession('config.json'), ' ');
      await run();
      expect(boxes[0]?.message).to.equal(explainSharedRefusal('changed', APP_NAME));
      expect(relaunchArgs()).to.deep.equal([]);
    });

    it('when a page of the database is damaged, before anything of Session is opened', async () => {
      makeSession();
      const db = new SQL(inSession('sql/db.sqlite'));
      keyDatabase(db, KEY);
      db.exec('CREATE TABLE messages(body TEXT);');
      const insert = db.prepare('INSERT INTO messages VALUES ($body)');
      db.exec('BEGIN'); // together: one by one, each waits for the disk
      for (let i = 0; i < 200; i++) {
        insert.run({ body: 'made up '.repeat(50) });
      }
      db.exec('COMMIT');
      db.close();
      const file = fs.openSync(inSession('sql/db.sqlite'), 'r+');
      fs.writeSync(file, Buffer.alloc(64, 7), 0, 64, fs.fstatSync(file).size - 4096 * 2 + 100);
      fs.closeSync(file);
      await expectRefusal('damaged');
      expect(boxes[0].message).to.contain('choose Quit, not Clear Device');
    });

    it('when there is no room for the copy', async () => {
      makeSession();
      Sinon.stub(fs.promises, 'statfs').resolves({ bavail: 1, bsize: 4096 } as any);
      await expectRefusal('no-room');
      expect(asked).to.deep.equal([]);
    });

    it('on the Mac', async () => {
      makeSession();
      setPlatform('darwin');
      await expectRefusal('not-available');
      expect(asked).to.deep.equal([]);
    });

    it('when our folder for the check is a link: nothing is written where it leads', async () => {
      makeSession();
      fs.symlinkSync(path.join(appData, 'Session'), path.join(appData, CHECKING_FOLDER));
      const before = digest(path.join(appData, 'Session'));
      await run();
      expect(boxes.map(box => box.message)).to.deep.equal([
        explainSharedRefusal('checking-link', APP_NAME),
      ]);
      expect(events.at(-1)).to.equal('exit 1');
      expect(asked).to.deep.equal([]);
      expect(digest(path.join(appData, 'Session'))).to.deep.equal(before);
    });

    it('without a window when it was started in the background', async () => {
      makeSession({ key: WRONG_KEY });
      await run('--session-background');
      expect(boxes).to.deep.equal([]);
      expect(events.at(-1)).to.equal('exit 1');
    });
  });

  describe('what a person reads when it is refused', () => {
    // a record and not a list: a refusal that is added later does not compile until it stands here
    const EVERY: Record<SharedRefusal, true> = {
      'folder-unreadable': true,
      'folder-of-another-program': true,
      'leads-elsewhere': true,
      'settings-unreadable': true,
      'settings-unknown': true,
      'written-by-newer': true,
      'database-not-found': true,
      'key-missing': true,
      'key-not-readable': true,
      'key-unclear': true,
      'entry-missing': true,
      'entry-several': true,
      'entry-locked': true,
      'no-look-tool': true,
      'keyring-silent': true,
      'keyring-unclear': true,
      kde: true,
      'not-available': true,
      'no-session': true,
      link: true,
      'checking-link': true,
      'in-use': true,
      'app-password': true,
      'key-not-locked': true,
      newer: true,
      older: true,
      'no-room': true,
      changed: true,
      damaged: true,
      failed: true,
    };
    const COPY = 'copy the whole folder';

    (Object.keys(EVERY) as Array<SharedRefusal>).forEach(refusal => {
      it(`never sends anybody to Session before the folder is copied (${refusal})`, () => {
        const text = explainSharedRefusal(refusal, APP_NAME);
        const opens = text.search(/(?<!not )\b(open|update) (it|Session|the newest Session)\b/i);
        if (opens >= 0) {
          expect(text).to.contain(COPY).and.to.contain(path.join(appData, 'Session'));
        }
        expect(text).to.not.contain('that Session itself still opens');
      });
    });

    it('says for two keys what destroys the right one, and what to do first', () => {
      const text = explainSharedRefusal('key-unclear', APP_NAME);
      expect(text)
        .to.contain('do not open Session or the earlier edition now')
        .and.to.contain(COPY);
      expect(text).to.not.match(/try again/);
    });

    it('warns of "Clear Device" where Session may show a database error', () => {
      (['key-missing', 'key-not-readable'] as const).forEach(refusal =>
        expect(explainSharedRefusal(refusal, APP_NAME)).to.contain('choose Quit, not Clear Device')
      );
    });
  });
});
