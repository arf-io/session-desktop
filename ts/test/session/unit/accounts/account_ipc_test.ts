import fs from 'fs';
import os from 'os';
import path from 'path';

import { expect } from 'chai';
import type { IpcMain } from 'electron';
import Sinon from 'sinon';

import {
  registerAccountIpc,
  startBackgroundAccounts,
} from '../../../../node/config/account_process';
import {
  addAccount,
  listAccounts,
  resetAccountsModuleForTesting,
  setAccountRunInBackground,
  userDataPathFor,
} from '../../../../node/config/profiles';
import { restoreEnv } from '../../../test-utils/restoreEnv';

/** What the switcher's window can ask of the main process. No answer may be a rejection. */
describe('the account requests of a window', () => {
  let appData: string;
  let savedEnv: NodeJS.ProcessEnv;
  let savedArgv: Array<string>;
  let handlers: Map<string, (...args: Array<any>) => any>;
  let shown: number;

  const ask = (channel: string, ...args: Array<unknown>) => handlers.get(channel)?.({}, ...args);
  const registry = () => path.join(appData, 'session-but-better-accounts.json');
  /** a list that can be neither read nor written: a folder has its name */
  const spoilRegistry = () => {
    fs.rmSync(registry(), { force: true });
    fs.mkdirSync(registry());
  };

  beforeEach(() => {
    savedEnv = { ...process.env };
    savedArgv = process.argv;
    appData = fs.mkdtempSync(path.join(os.tmpdir(), 'account-ipc-'));
    process.argv = ['node', 'app'];
    process.env.NODE_ENV = 'production';
    // the program that is started for another account: it is not there, so nothing starts
    process.env.APPIMAGE = path.join(appData, 'not-there');
    delete process.env.NODE_APP_INSTANCE;
    delete process.env.SESSION_PROFILE;
    resetAccountsModuleForTesting(appData);
    handlers = new Map();
    shown = 0;
    registerAccountIpc(
      {
        handle: (channel: string, handler: (...args: Array<any>) => any) => {
          handlers.set(channel, handler);
        },
      } as unknown as IpcMain,
      () => {
        shown += 1;
      }
    );
  });

  afterEach(() => {
    Sinon.restore();
    restoreEnv(savedEnv);
    process.argv = savedArgv;
    fs.rmSync(appData, { recursive: true, force: true });
  });

  it('lists every account and marks the one of this window', () => {
    const added = addAccount('Work');

    const { currentId, accounts } = ask('get-accounts');

    expect(currentId).to.equal('default');
    expect(accounts.map((a: any) => [a.id, a.isCurrent])).to.deep.equal([
      ['default', true],
      [added.id, false],
    ]);
    expect(accounts[1]).to.include({ label: 'Work', isDefault: false });
  });

  it('answers with the reason when the list cannot be read', () => {
    ask('get-accounts');
    resetAccountsModuleForTesting(appData);
    spoilRegistry();

    const { accounts, error } = ask('get-accounts');

    expect(accounts).to.deep.equal([]);
    expect(error).to.be.a('string').and.not.equal('');
  });

  it('shows this window instead of starting this account again', async () => {
    expect(await ask('switch-account', 'default')).to.deep.equal({ ok: true });
    expect(shown).to.equal(1);
  });

  it('says why another account did not start', async () => {
    const { id } = addAccount();

    const result = await ask('switch-account', id);

    expect(result.ok).to.equal(false);
    expect(result.error).to.contain('ENOENT');
    expect(shown).to.equal(0);
  });

  it('keeps a new account that was saved but did not start', async () => {
    const result = await ask('add-account', 'Club');

    expect(result).to.include({ ok: true, label: 'Club' });
    expect(result.launchError).to.contain('ENOENT');
    expect(listAccounts().map(a => a.id)).to.include(result.id);
  });

  it('never gives out an account that was not saved', async () => {
    spoilRegistry();

    const result = await ask('add-account');

    expect(result.ok).to.equal(false);
    expect(result).to.not.have.property('id');
  });

  it('renames an account and keeps it in the background', () => {
    const { id } = addAccount('Old');

    expect(ask('rename-account', id, 'New')).to.equal(true);
    expect(ask('set-account-run-in-background', id, false)).to.equal(true);

    expect(listAccounts().find(a => a.id === id)).to.include({
      label: 'New',
      runInBackground: false,
    });
  });

  it('refuses to forget the account of this window, and leaves the folder of another', () => {
    const added = addAccount();
    const message = path.join(userDataPathFor(added), 'message');
    fs.mkdirSync(path.dirname(message), { recursive: true });
    fs.writeFileSync(message, 'made up');

    expect(ask('forget-account', 'default')).to.include({ removed: false, dataDir: null });
    expect(ask('forget-account', added.id)).to.include({
      removed: true,
      dataDir: userDataPathFor(added),
    });

    expect(listAccounts().map(a => a.id)).to.deep.equal(['default']);
    expect(fs.readFileSync(message, 'utf8')).to.equal('made up');
  });

  it('notes who is signed in only on the account of this window', () => {
    const added = addAccount();

    expect(
      ask('update-account-meta', { sessionId: `05${'a'.repeat(64)}`, displayName: 'Ada' })
    ).to.equal(true);

    const byId = new Map(listAccounts().map(a => [a.id, a]));
    expect(byId.get('default')).to.include({ displayName: 'Ada' });
    expect(byId.get(added.id)?.displayName ?? null).to.equal(null);
  });

  it('tells the folder of a known account only', () => {
    const added = addAccount();

    expect(ask('get-account-data-dir', added.id)).to.equal(userDataPathFor(added));
    expect(ask('get-account-data-dir', '../Session')).to.equal(null);
    resetAccountsModuleForTesting(appData);
    spoilRegistry();
    expect(ask('get-account-data-dir', added.id)).to.equal(null);
  });

  it('starts the background accounts one after the other, and no other account', async () => {
    const first = addAccount('First');
    const quiet = addAccount('Quiet');
    const second = addAccount('Second');
    setAccountRunInBackground(first.id, true);
    setAccountRunInBackground(quiet.id, false);
    setAccountRunInBackground(second.id, true);
    const log = Sinon.stub(console, 'log');
    Sinon.stub(console, 'error');
    const clock = Sinon.useFakeTimers({ toFake: ['setTimeout'] });
    const started = () =>
      log
        .getCalls()
        .map(call => String(call.args[0]))
        .filter(line => line.startsWith('accounts: launching'));

    startBackgroundAccounts();
    expect(started()).to.deep.equal([]);
    clock.tick(1500);
    expect(started()).to.deep.equal([`accounts: launching ${first.id} (background)`]);
    clock.tick(1500);
    clock.tick(60000);

    expect(started()).to.deep.equal([
      `accounts: launching ${first.id} (background)`,
      `accounts: launching ${second.id} (background)`,
    ]);
    clock.restore();
  });
});
