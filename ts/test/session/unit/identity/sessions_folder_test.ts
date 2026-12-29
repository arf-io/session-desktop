import fs from 'fs';
import os from 'os';
import path from 'path';

import { expect } from 'chai';
import Sinon from 'sinon';

import { noteSessionsFolderOpen } from '../../../../node/config/sessions_folder';
import { loadWithStandIns } from '../../../test-utils/standIn';

const NODE = path.join(__dirname, '..', '..', '..', '..', 'node');
const KEY = 'ab'.repeat(32);

/** The real functions that delete, with a real database in a made-up folder. */
describe('what deletes everything', () => {
  let folder: string;
  let sqlNode: typeof import('../../../../node/sql').sqlNode;
  const database = () => path.join(folder, 'sql', 'db.sqlite');

  beforeEach(async () => {
    (['log', 'info', 'warn', 'error'] as const).forEach(name => Sinon.stub(console, name));
    const electron = { app: { on: () => undefined }, BrowserWindow: { getAllWindows: () => [] } };
    ({ sqlNode } = loadWithStandIns<typeof import('../../../../node/sql')>(
      path.join(NODE, 'sql'),
      { electron },
      [path.join(NODE, 'dbVacuumManager')]
    ));
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'theirs-'));
    await sqlNode.initializeSql({ configDir: folder, key: KEY });
    sqlNode.createOrUpdateItem({ id: 'number_id', value: 'made up' });
  });
  afterEach(() => {
    noteSessionsFolderOpen(false);
    sqlNode.close();
    Sinon.restore();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it('refuses in the folder of Session, and leaves everything there', () => {
    noteSessionsFolderOpen();
    expect(() => sqlNode.removeAll()).to.throw('not in the folder of Session');
    expect(sqlNode.getItemById('number_id')?.value).to.equal('made up');
    sqlNode.close();
    expect(() => sqlNode.removeDB(folder)).to.throw('not in the folder of Session');
    expect(fs.existsSync(database())).to.equal(true);
  });

  it('works as before in a folder of our own', () => {
    sqlNode.removeAll();
    expect(sqlNode.getItemById('number_id')).to.equal(null);
    sqlNode.close();
    sqlNode.removeDB(folder);
    expect(fs.existsSync(database())).to.equal(false);
  });
});
