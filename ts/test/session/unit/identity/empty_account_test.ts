import fs from 'fs';
import os from 'os';
import path from 'path';

import { expect } from 'chai';
import Sinon from 'sinon';

import {
  beforeItemIsWritten,
  EMPTY_MARK,
  hasNoAccount,
  noteWhetherEmpty,
} from '../../../../node/config/empty_account';
import { resetAccountsModuleForTesting } from '../../../../node/config/profiles';
import { loadWithStandIns } from '../../../test-utils/standIn';

const NODE = path.join(__dirname, '..', '..', '..', '..', 'node');

describe('the mark of an account of ours that is still empty', () => {
  let folder: string;
  const mark = () => path.join(folder, EMPTY_MARK);

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-account-'));
    resetAccountsModuleForTesting(folder);
    fs.mkdirSync(path.join(folder, 'sql'));
    fs.writeFileSync(path.join(folder, 'sql', 'db.sqlite'), 'made up');
  });
  afterEach(() => {
    Sinon.restore();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it('a database without the mark counts as an account, no database as none', () => {
    expect(hasNoAccount(folder)).to.equal(false);
    fs.rmSync(path.join(folder, 'sql'), { recursive: true });
    expect(hasNoAccount(folder)).to.equal(true);
    expect(hasNoAccount(path.join(folder, 'not there'))).to.equal(true);
  });

  it('is there while the database is empty, and goes when it is not', () => {
    noteWhetherEmpty(folder, true);
    noteWhetherEmpty(folder, true);
    expect(hasNoAccount(folder)).to.equal(true);
    noteWhetherEmpty(folder, false);
    noteWhetherEmpty(folder, false);
    expect(hasNoAccount(folder)).to.equal(false);
  });

  it('goes before the first thing of an account is written, and stays for a mere setting', () => {
    noteWhetherEmpty(folder, true);
    beforeItemIsWritten(folder, 'theme-setting');
    beforeItemIsWritten(folder, undefined);
    expect(hasNoAccount(folder)).to.equal(true);
    for (const item of ['identityKey', 'mnemonic', 'number_id']) {
      noteWhetherEmpty(folder, true);
      beforeItemIsWritten(folder, item);
      expect(hasNoAccount(folder), item).to.equal(false);
    }
  });

  it('the window cannot store an account while the mark is there', async () => {
    const markedAtWriting: Record<string, boolean> = {};
    const channels: Record<string, (...args: Array<unknown>) => Promise<void>> = {};
    const { initializeSqlChannel } = loadWithStandIns<{ initializeSqlChannel: () => void }>(
      path.join(NODE, 'sql_channel'),
      {
        electron: {
          app: { getPath: () => folder },
          ipcMain: {
            on: (name: string, listener: (typeof channels)[string]) => {
              channels[name] = listener;
            },
          },
        },
        [path.join(NODE, 'sql')]: {
          sqlNode: {
            createOrUpdateItem: ({ id }: { id: string }) => {
              markedAtWriting[id] = fs.existsSync(mark());
            },
          },
        },
        [path.join(NODE, 'config', 'user_config')]: {},
        [path.join(NODE, 'config', 'ephemeral_config')]: {},
      }
    );
    noteWhetherEmpty(folder, true);
    initializeSqlChannel();
    const event = { sender: { send: Sinon.stub() } };
    await channels['sql-channel'](event, 1, 'createOrUpdateItem', { id: 'theme-setting' });
    await channels['sql-channel'](event, 2, 'createOrUpdateItem', { id: 'identityKey' });
    expect(markedAtWriting).to.deep.equal({ 'theme-setting': true, identityKey: false });
  });

  it('a mark that cannot be removed stops the writing of an account', () => {
    fs.mkdirSync(path.join(mark(), 'in the way'), { recursive: true });
    expect(() => beforeItemIsWritten(folder, 'identityKey')).to.throw();
    expect(hasNoAccount(folder)).to.equal(false);
  });

  it('a mark that cannot be written leaves the folder counted as an account', () => {
    fs.rmSync(folder, { recursive: true });
    fs.writeFileSync(folder, 'not a folder');
    expect(() => noteWhetherEmpty(folder, true)).to.not.throw();
    expect(hasNoAccount(folder)).to.equal(false);
  });
});
