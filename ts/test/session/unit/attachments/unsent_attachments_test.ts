import fs from 'fs';
import os from 'os';
import path from 'path';

import SQLite from '@signalapp/sqlcipher';
import { expect } from 'chai';
import Sinon from 'sinon';

import type { MessageAttributes } from '../../../../models/messageType';
import { loadWithStandIns } from '../../../test-utils/standIn';

const SQL = path.join(__dirname, '..', '..', '..', '..', 'node', 'sql');
const VACUUM = path.join(path.dirname(SQL), 'dbVacuumManager');
const KEY = 'ab'.repeat(32);
const US = `05${'ab12'.repeat(16)}`;

/**
 * At every start the files that no message names are deleted, here and in Session. Session looks only at
 * messages with the mark `hasAttachments`, and sets that when the files are uploaded, so one that failed
 * before (no network) has none there. We set it when the message is saved.
 */
describe('the files of messages when unused attachments are removed', () => {
  let folder: string;
  let sqlNode: typeof import('../../../../node/sql').sqlNode;

  const made = (id: string, more: object) =>
    ({
      id,
      conversationId: US,
      source: US,
      type: 'outgoing',
      direction: 'outgoing',
      sent_at: 1,
      received_at: 1,
      unread: 0,
      expirationType: 'unknown',
      expireTimer: 0,
      ...more,
    }) as unknown as MessageAttributes;
  const message = (id: string, more: object) => sqlNode.saveMessage(made(id, more));
  /** A second look at the database, past our own code. */
  function inDatabase<T>(use: (db: InstanceType<typeof SQLite>) => T): T {
    const db = new SQLite(path.join(folder, 'sql', 'db.sqlite'));
    try {
      db.pragma(`key = "x'${KEY}'"`);
      return use(db);
    } finally {
      db.close();
    }
  }
  const forgetTheMarks = () =>
    inDatabase(db => db.exec('UPDATE messages SET hasAttachments = NULL WHERE hasAttachments = 1'));
  /** The messages whose files Session 1.19.2 keeps: the condition of its `removeKnownAttachments`. */
  const keptBySession = () =>
    inDatabase(db =>
      db
        .prepare('SELECT id FROM messages WHERE hasAttachments = 1 ORDER BY id')
        .all<{ id: string }>()
        .map(({ id }) => id)
    );
  const unused = (...files: Array<string>) => sqlNode.removeKnownAttachments(files);

  beforeEach(async () => {
    (['log', 'info', 'warn', 'error'] as const).forEach(name => Sinon.stub(console, name));
    const electron = { app: { on: () => undefined }, BrowserWindow: { getAllWindows: () => [] } };
    ({ sqlNode } = loadWithStandIns<typeof import('../../../../node/sql')>(SQL, { electron }, [
      VACUUM,
    ]));
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'unsent-'));
    await sqlNode.initializeSql({ configDir: folder, key: KEY });
  });
  afterEach(() => {
    sqlNode.close();
    Sinon.restore();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it('keeps the picture, thumbnail and preview of a message that was never sent', () => {
    message('a', {
      errors: 'Network is not available',
      attachments: [{ path: 'aa/picture', thumbnail: { path: 'bb/small' } }],
    });
    message('b', { body: 'a link', preview: [{ image: { path: 'cc/preview' } }] });
    expect(unused('aa/picture', 'bb/small', 'cc/preview')).to.deep.equal([]);
    // and in Session, when the same messages are opened there
    expect(keptBySession()).to.deep.equal(['a', 'b']);
    // saved by Session, or by us before we set the mark
    forgetTheMarks();
    expect(keptBySession()).to.deep.equal([]);
    expect(unused('aa/picture', 'bb/small', 'cc/preview')).to.deep.equal([]);
  });

  it('marks nothing without a file, and never overrules a mark that is there', () => {
    message('a', { body: 'only words' });
    message('b', { attachments: [{ pending: true }] });
    message('c', { hasAttachments: 0, attachments: [{ path: 'aa/removed' }] });
    expect(keptBySession()).to.deep.equal([]);
  });

  it('keeps the files of a sent message, and finds the ones that nobody uses', () => {
    message('a', { hasAttachments: 1, attachments: [{ path: 'aa/sent' }] });
    message('b', { body: 'only words, and no "path": "dd/nobody"' });
    message('c', { hasAttachments: 0, body: 'sent words' });
    expect(unused('aa/sent', 'dd/nobody')).to.deep.equal(['dd/nobody']);
  });

  it('looks at all of them, also when there are more than it reads at once', () => {
    const ids = Array.from({ length: 1001 }, (_, i) => `id-${String(i).padStart(4, '0')}`);
    // together: one by one, each waits for the disk
    sqlNode.saveMessages(ids.map(id => made(id, { attachments: [{ path: `aa/${id}` }] })));
    forgetTheMarks();
    message('sent', { hasAttachments: 1, attachments: [{ path: 'aa/sent' }] });
    expect(unused('aa/sent', 'dd/nobody', ...ids.map(id => `aa/${id}`))).to.deep.equal([
      'dd/nobody',
    ]);
  });
});
