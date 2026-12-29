import path from 'path';

import { expect } from 'chai';
import Sinon from 'sinon';

import type * as StartupError from '../../../../node/database_startup_error';
import { noteSessionsFolderOpen } from '../../../../node/config/sessions_folder';
import { APP_NAME, DATA_FOLDER } from '../../../../shared/identity';
import { loadWithStandIns } from '../../../test-utils/standIn';

const NODE = path.join(__dirname, '..', '..', '..', '..', 'node');
/** "Session" as the name of the other program, once our own name and folder are taken out. */
const namesSession = (text: string) =>
  /\bSession\b/.test(text.split(APP_NAME).join('').split(DATA_FOLDER).join(''));

describe('the window for messages of ours that do not open', () => {
  let boxes: Array<Record<string, any>>;

  /** `press`: what the person clicks, by the words on the button. */
  async function ask(press: Array<string>, canRetry = false) {
    const { askAfterDatabaseStartupError } = loadWithStandIns<typeof StartupError>(
      path.join(NODE, 'database_startup_error'),
      {
        electron: {
          app: { getVersion: () => '1' },
          dialog: {
            showMessageBox: async (box: Record<string, any>) => {
              boxes.push(box);
              return { response: box.buttons.indexOf(press.shift()) };
            },
          },
        },
      }
    );
    return askAfterDatabaseStartupError({
      error: new Error('made up'),
      canRetry,
      canEnterPassword: false,
    });
  }

  beforeEach(() => {
    boxes = [];
    Sinon.stub(console, 'error');
  });
  afterEach(() => {
    noteSessionsFolderOpen(false);
    Sinon.restore();
  });

  it('names our program and never sends anybody to Session', async () => {
    expect(await ask(['Quit'])).to.equal('quit');
    const [{ title, message, detail, buttons }] = boxes;
    expect(title).to.equal(APP_NAME);
    expect(detail).to.contain(APP_NAME).and.to.contain('made up');
    expect(detail).to.contain(`make a copy of the folder "${DATA_FOLDER}"`);
    [message, detail, ...buttons].forEach(text => {
      expect(namesSession(text), text).to.equal(false);
      expect(text).to.not.match(/reinstall/i);
    });
  });

  it('says before the deletion that only our messages go', async () => {
    expect(await ask(['Clear Device', 'Clear'])).to.equal('clear');
    expect(boxes).to.have.length(2);
    expect(boxes[1].detail).to.contain(`Only the messages of this account in ${APP_NAME}`);
    expect(boxes[1].detail).to.contain("Session's folder is not touched");
    expect(boxes[1].detail).to.contain('recovery password');
    expect(boxes[1].buttons[boxes[1].defaultId]).to.equal('Cancel');
  });

  it('deletes nothing after "Cancel", or when a window is closed', async () => {
    expect(await ask(['Clear Device', 'Cancel', 'Quit'])).to.equal('quit');
    expect(boxes).to.have.length(3);
    expect(await ask(['no such button'])).to.equal('quit');
  });

  it('never offers to clear the messages of Session, and says to copy them first', async () => {
    noteSessionsFolderOpen();
    expect(await ask(['Clear Device'])).to.equal('quit');
    expect(boxes[0].buttons).to.deep.equal(['Export Logs', 'Quit']);
    expect(boxes[0].detail).to.contain('Before you open Session, copy its whole folder');
  });

  it('offers to try again only where that can help', async () => {
    expect(await ask(['Retry'], true)).to.equal('retry');
    await ask(['Quit']);
    expect(boxes[1].buttons).to.not.contain('Retry');
  });
});
