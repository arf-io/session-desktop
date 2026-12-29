import childProcess from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';

import SQL from '@signalapp/sqlcipher';
import { expect } from 'chai';
import Sinon from 'sinon';

import { noteWhetherEmpty } from '../../../../node/config/empty_account';
import {
  addAccount,
  resetAccountsModuleForTesting,
  userDataPathFor,
} from '../../../../node/config/profiles';
import { ASK_ABOUT_SANDBOX_ARG, GO_ON_WITHOUT_SANDBOX } from '../../../../node/sandbox_question';
import { APP_NAME, DATA_FOLDER } from '../../../../shared/identity';
import { loadWithStandIns } from '../../../test-utils/standIn';
import { restoreEnv } from '../../../test-utils/restoreEnv';

const MAINS = path.join(__dirname, '..', '..', '..', '..', 'mains');

/** The real `start.ts`, run as Electron runs it. Only Electron and the program behind it are stand-ins. */
describe('the start of the program (start.ts)', () => {
  let appData: string;
  let savedArgv: Array<string>;
  let savedEnv: NodeJS.ProcessEnv;
  let app: EventEmitter & Record<string, any>;
  let events: Array<string>;
  let boxes: Array<Record<string, any>>;
  let answer: number;
  let answers: Array<number>;
  let windows: Array<Record<string, any>>;
  let ipc: EventEmitter;
  let temporary: string | undefined;
  /** what the system says when it is asked for Session's entry: the real keychain of nobody is asked */
  let entry: { status: number; stdout: string };
  let names: Array<string>;

  const write = (name: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(appData, name)), { recursive: true });
    fs.writeFileSync(path.join(appData, name), content);
  };

  /** The small window of the copy. `type` is what the person does when it asks for the password. */
  class StandInWindow extends EventEmitter {
    static type: (window: StandInWindow) => void = () => undefined;
    shown: Array<Record<string, any>> = [];
    webContents = {
      send: (_channel: string, state: Record<string, any>) => {
        this.shown.push(state);
        if (state.password) {
          setImmediate(() => StandInWindow.type(this));
        }
      },
    };
    constructor(public options: Record<string, any>) {
      super();
      windows.push(this);
    }
    loadFile = async () => undefined;
    destroy = () => this.emit('closed');
  }

  const run = async (waitFor = '') => {
    const mainNode = path.join(MAINS, 'main_node');
    const standInForMain = {};
    Object.defineProperty(standInForMain, '__esModule', { value: true });
    loadWithStandIns(
      path.join(MAINS, 'start'),
      {
        electron: {
          app,
          dialog: {
            showMessageBoxSync: (box: Record<string, any>) => {
              events.push('box');
              boxes.push(box);
              return answers.shift() ?? answer;
            },
            showErrorBox: () => events.push('error box'),
          },
          ipcMain: ipc,
          BrowserWindow: StandInWindow,
          safeStorage: {
            isEncryptionAvailable: () => true,
            getSelectedStorageBackend: () => 'gnome_libsecret',
            // one entry for each name, as in a keychain; Electron reads the name as it starts
            decryptString: (locked: Buffer) => {
              const [name, key] = locked.toString().split(':');
              if (name !== names.at(-2)) {
                throw new Error('another entry');
              }
              return key;
            },
          },
        },
        [mainNode]: standInForMain,
      },
      ['copy_start', 'refuse', 'sessions_name', 'shared_start'].map(name => path.join(MAINS, name))
    );
    for (let i = 0; i < 400 && waitFor && !events.some(event => event.startsWith(waitFor)); i++) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise(resolve => {
        setTimeout(resolve, 5);
      });
    }
    await new Promise(resolve => {
      setImmediate(resolve);
    });
  };

  beforeEach(() => {
    appData = fs.mkdtempSync(path.join(os.tmpdir(), 'start-'));
    savedArgv = process.argv;
    savedEnv = { ...process.env };
    process.argv = ['node', 'app'];
    process.env.NODE_ENV = 'production';
    delete process.env.NODE_APP_INSTANCE;
    delete process.env.SESSION_PROFILE;
    resetAccountsModuleForTesting(appData);
    events = [];
    boxes = [];
    answer = 0;
    answers = [];
    windows = [];
    ipc = new EventEmitter();
    temporary = undefined;
    names = [APP_NAME];
    entry = { status: 44, stdout: '' };
    Sinon.stub(childProcess, 'spawnSync').callsFake((() => entry) as any);
    app = Object.assign(new EventEmitter(), {
      setPath: (_name: string, folder: string) => {
        events.push('setPath');
        temporary = folder;
      },
      setName: (name: string) => names.push(name),
      whenReady: async () => {
        app.emit('ready');
      },
      requestSingleInstanceLock: () => true,
      releaseSingleInstanceLock: () => undefined,
      relaunch: ({ args }: { args: Array<string> }) => events.push(`relaunch ${args.join(' ')}`),
      exit: (code: number) => events.push(`exit ${code}`),
    });
    Sinon.stub(console, 'log');
    Sinon.stub(console, 'error');
  });

  afterEach(() => {
    Sinon.restore();
    process.argv = savedArgv;
    restoreEnv(savedEnv);
    fs.rmSync(appData, { recursive: true, force: true });
  });

  it('refuses a folder of a newer version: says so in an empty folder, removes that and ends', async () => {
    write(`${DATA_FOLDER}/written-by.json`, JSON.stringify({ version: '99.0.0' }));
    write(`${DATA_FOLDER}/sql/db.sqlite`, 'made up');

    await run();

    expect(events).to.deep.equal(['setPath', 'box', 'exit 1']);
    expect(boxes[0]).to.include({ type: 'error', title: APP_NAME });
    expect(boxes[0].message).to.contain('newer version').and.to.contain('Nothing was changed');
    expect(temporary).to.not.contain(appData);
    expect(fs.existsSync(temporary as string)).to.equal(false);
    expect(fs.readdirSync(path.join(appData, DATA_FOLDER)).sort()).to.deep.equal([
      'sql',
      'written-by.json',
    ]);
  });

  it('goes on without a word when nothing earlier lies there', async () => {
    await run();
    app.emit('ready');

    expect(events).to.deep.equal([]);
  });

  const RELAUNCH = 'relaunch app --profile=default --session-without-copy';
  const PASSWORD = 'made up, not hex';

  function makeEarlierAccount(settings: object, key: string) {
    write('Session/config.json', JSON.stringify(settings));
    fs.mkdirSync(path.join(appData, 'Session', 'sql'));
    const db = new SQL(path.join(appData, 'Session', 'sql', 'db.sqlite'));
    db.pragma(`key = ${key}`);
    db.exec('CREATE TABLE loki_schema(version INTEGER); INSERT INTO loki_schema VALUES (1);');
    db.close();
  }
  const ours = () => path.join(appData, DATA_FOLDER, 'sql', 'db.sqlite');

  it('offers a copy; for "no" it copies nothing and starts, and that start does not ask', async () => {
    makeEarlierAccount({ key: 'ab'.repeat(32) }, `"x'${'ab'.repeat(32)}'"`);
    answers = [1];
    await run('exit');

    expect(events).to.deep.equal(['setPath', 'box', RELAUNCH, 'exit 0']);
    expect(boxes[0]).to.include({ type: 'question', title: APP_NAME, defaultId: 2, cancelId: 2 });
    expect(windows).to.have.length(0);
    expect(fs.readdirSync(appData).sort()).to.deep.equal([
      'Session',
      `${DATA_FOLDER}-accounts.json`,
    ]);

    events = [];
    process.argv = ['node', 'app', '--session-without-copy'];
    await run();
    expect(events).to.deep.equal([]);
  });

  it('after "no" the offer comes again while our first account is empty, and can be taken', async () => {
    makeEarlierAccount({ key: 'ab'.repeat(32) }, `"x'${'ab'.repeat(32)}'"`);
    // what the start without a copy leaves: a database of ours without an account
    write(`${DATA_FOLDER}/sql/db.sqlite`, 'ours, empty');
    noteWhetherEmpty(path.join(appData, DATA_FOLDER), true);
    answers = [0, 0];
    await run('exit');

    expect(boxes[0].detail).to.contain('asks again at the next start, as long as');
    expect(boxes[1].message).to.equal('Your account was copied.');

    events = [];
    process.argv = ['node', 'app'];
    await run();
    expect(events).to.deep.equal([]);
  });

  it('once an account exists in ours, in the first or in another one, the offer stays away', async () => {
    write('Session/config.json', '{}');
    write(`${DATA_FOLDER}/sql/db.sqlite`, 'made up');
    noteWhetherEmpty(path.join(appData, DATA_FOLDER), true);
    const other = path.join(userDataPathFor(addAccount()), 'sql');
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, 'db.sqlite'), 'made up');
    await run();
    expect(events).to.deep.equal([]);

    fs.rmSync(other, { recursive: true });
    noteWhetherEmpty(path.join(appData, DATA_FOLDER), false);
    await run();
    expect(events).to.deep.equal([]);
  });

  it('does not ask while our program runs with its empty first account', async () => {
    write('Session/config.json', '{}');
    write(`${DATA_FOLDER}/session-account.pid`, JSON.stringify({ pid: process.pid }));
    await run();
    expect(events).to.deep.equal([]);
  });

  it('removes what a copy left that was ended halfway, whatever the start does then', async () => {
    write(`${DATA_FOLDER}-copying/half-0123456789ab/sql/db.sqlite`, 'half');
    write(`${DATA_FOLDER}/sql/db.sqlite`, 'made up');
    await run();
    expect(fs.readdirSync(appData)).to.not.include(`${DATA_FOLDER}-copying`);
    expect(fs.existsSync(ours())).to.equal(true);
  });

  it('does not even ask when our folder for copying is a link: nothing is written through it', async function linkTest() {
    if (process.platform === 'win32') {
      this.skip(); // links need a special right there
    }
    write('Session/config.json', '{}');
    fs.symlinkSync(path.join(appData, 'Session'), path.join(appData, `${DATA_FOLDER}-copying`));
    const { mtimeMs, ctimeMs } = fs.statSync(path.join(appData, 'Session'));
    answer = 2;
    await run('exit');
    expect(events).to.deep.equal(['setPath', 'box', 'exit 1']);
    expect(boxes[0].message).to.contain('leads to another place');
    expect(fs.readdirSync(path.join(appData, 'Session'))).to.deep.equal(['config.json']);
    expect(fs.statSync(path.join(appData, 'Session'))).to.include({ mtimeMs, ctimeMs });
  });

  it('for "quit" it ends without a new start, so the question comes again', async () => {
    write('Session/config.json', '{}');
    answers = [2];
    await run('exit');
    expect(events).to.deep.equal(['setPath', 'box', 'exit 0']);
  });

  it('for "yes" it copies, tells and starts', async () => {
    makeEarlierAccount({ key: 'ab'.repeat(32) }, `"x'${'ab'.repeat(32)}'"`);
    answers = [0, 0];
    await run('exit');

    expect(events).to.deep.equal(['setPath', 'box', 'box', RELAUNCH, 'exit 0']);
    expect(boxes[1].message).to.equal('Your account was copied.');
    expect(fs.existsSync(ours())).to.equal(true);
    expect(fs.existsSync(temporary as string)).to.equal(false);
    expect(windows[0].options.webPreferences).to.include({
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    });
  });

  it('warns about the earlier edition in both windows, but only where it left a sign', async () => {
    makeEarlierAccount({ encryptedKey: 'bWFkZS11cA==' }, `"x'${'ab'.repeat(32)}'"`);
    const first = (box: Record<string, any>) => box.detail.split('\n\n')[0];
    answers = [0, 1];
    await run('exit');
    expect(boxes).to.have.length(2);
    expect(boxes[1].message).to.equal('Nothing was copied.');
    boxes.forEach(box => expect(box.detail).to.not.contain('make a copy of the whole folders'));

    write('Session-accounts.json', '{}');
    events = [];
    boxes = [];
    answers = [0, 1];
    await run('exit');
    expect(boxes).to.have.length(2);
    boxes.forEach(box => expect(first(box)).to.contain('make a copy of the whole folders'));
  });

  describe('messages that Session has locked', () => {
    const KEY = 'ab'.repeat(32);
    const UNLOCK = 'relaunch app --profile=default --session-unlock-copy';
    let savedPlatform: PropertyDescriptor;

    beforeEach(() => {
      savedPlatform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor;
      Object.defineProperty(process, 'platform', { ...savedPlatform, value: 'linux' });
      // as 1.18.5-better.1 leaves it: a wrong key in clear beside the right, locked one
      const encryptedKey = Buffer.from(`Session:${KEY}`).toString('base64');
      const encryptedKeyBackend = 'gnome_libsecret';
      makeEarlierAccount(
        { key: 'cd'.repeat(32), encryptedKey, encryptedKeyBackend },
        `"x'${KEY}'"`
      );
      entry = { status: 0, stdout: '{"type":"aoao","data":[["/made/up"],[]]}' };
    });
    afterEach(() => {
      Object.defineProperty(process, 'platform', savedPlatform);
    });

    it('asks a second time, and the next start copies them with the name of Session', async () => {
      const settings = fs.readFileSync(path.join(appData, 'Session', 'config.json'), 'utf8');
      answers = [0, 0];
      await run('exit');
      expect(events).to.deep.equal(['setPath', 'box', 'box', UNLOCK, 'exit 0']);
      expect(boxes[1].message).to.equal('Unlock the messages of Session for the copy?');
      expect(names).to.deep.equal([APP_NAME]);
      expect(fs.existsSync(ours())).to.equal(false);
      // the files with the locked key are safe before anything else happens
      expect(fs.readdirSync(path.join(appData, `${DATA_FOLDER}-kept-keys`))).to.have.length(1);

      events = [];
      boxes = [];
      answers = [0];
      process.argv = ['node', 'app', '--session-unlock-copy'];
      await run('exit');
      expect(events).to.deep.equal(['setPath', 'box', RELAUNCH, 'exit 0']);
      expect(names).to.deep.equal([APP_NAME, 'Session', APP_NAME]);
      expect(boxes[0].message).to.equal('Your account was copied.');
      expect(boxes[0].detail).to.contain('do not open Session before');
      expect(fs.existsSync(ours())).to.equal(true);
      expect(fs.readFileSync(path.join(appData, 'Session', 'config.json'), 'utf8')).to.equal(
        settings
      );
    });

    it('"Copy without unlocking" asks no keychain, "Quit" copies nothing', async () => {
      answers = [0, 1, 1];
      await run('exit');
      expect(boxes[2].message).to.equal('Nothing was copied.');
      expect(names).to.deep.equal([APP_NAME]);

      events = [];
      answers = [0, 2];
      await run('exit');
      expect(events).to.deep.equal(['setPath', 'box', 'box', 'exit 0']);
      expect(fs.existsSync(ours())).to.equal(false);
    });

    it('without an entry of Session it does not ask for one, and says why', async () => {
      entry = { status: 0, stdout: '{"type":"aoao","data":[[],[]]}' };
      answers = [0, 1];
      await run('exit');
      expect(boxes).to.have.length(2);
      expect(boxes[1].detail).to.contain('has no entry of Session');

      // it vanished between the yes and the next start
      boxes = [];
      events = [];
      answers = [1];
      process.argv = ['node', 'app', '--session-unlock-copy'];
      await run('exit');
      expect(names).to.deep.equal([APP_NAME]);
      expect(boxes[0].detail).to.contain('has no entry of Session');
    });
  });

  it('takes the app password from its own window only, and asks again after a wrong one', async () => {
    makeEarlierAccount({ dbHasPassword: true }, `'${PASSWORD}'`);
    answers = [0, 0];
    const typed = ['wrong', PASSWORD];
    StandInWindow.type = window => {
      ipc.emit('copy-window-answer', { sender: 'somebody else' }, PASSWORD);
      ipc.emit('copy-window-answer', { sender: window.webContents }, typed.shift());
    };
    await run('exit');

    const questions = windows[0].shown.filter(({ password }: any) => password);
    expect(questions).to.have.length(2);
    expect(questions[0].text).to.not.contain('damaged');
    expect(questions[1].text).to.contain('may be damaged').and.to.contain('keep the old folder');
    expect(boxes[1].message).to.equal('Your account was copied.');
    expect(ipc.listenerCount('copy-window-answer')).to.equal(0);
    expect(JSON.stringify([boxes, windows[0].shown])).to.not.contain(PASSWORD);
  });

  it('stops when the small window is closed, and leaves nothing', async () => {
    makeEarlierAccount({ dbHasPassword: true }, `'${PASSWORD}'`);
    answers = [0, 1];
    StandInWindow.type = window => window.destroy();
    await run('exit');

    expect(events).to.deep.equal(['setPath', 'box', 'box', 'exit 0']);
    expect(boxes[1].message).to.equal('Nothing was copied.');
    expect(boxes[1].detail).to.contain('was stopped');
    expect(fs.existsSync(ours())).to.equal(false);
  });

  it('a second start while the offer is open ends without a word', async () => {
    write('Session/config.json', '{}');
    app.requestSingleInstanceLock = () => false;
    await run('exit');
    expect(events).to.deep.equal(['setPath', 'exit 0']);
  });

  it('does not tell again when there is a database of ours', async () => {
    write('Session/config.json', '{}');
    write(`${DATA_FOLDER}/sql/db.sqlite`, 'made up');

    await run();
    app.emit('ready');

    expect(boxes).to.have.length(0);
  });

  it('does not tell in a start in the background, where nobody looks', async () => {
    write('Session/config.json', '{}');
    process.argv = ['node', 'app', '--session-background'];

    await run();
    app.emit('ready');

    expect(boxes).to.have.length(0);
  });

  async function askedAndAnswered(button: number, code: number) {
    process.argv = ['node', 'app', ASK_ABOUT_SANDBOX_ARG];
    answer = button;

    await run();

    expect(events).to.deep.equal(['setPath', 'box', `exit ${code}`]);
    expect(boxes[0].type).to.equal('warning');
    expect(fs.existsSync(temporary as string)).to.equal(false);
    expect(fs.readdirSync(appData)).to.deep.equal([]);
  }

  it('asks about the sandbox and starts nothing for "Quit", touching nothing', async () => {
    await askedAndAnswered(0, 0);
  });

  it('asks about the sandbox and goes on only for the other button, touching nothing', async () => {
    await askedAndAnswered(1, GO_ON_WITHOUT_SANDBOX);
  });
});
