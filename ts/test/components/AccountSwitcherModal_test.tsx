/* eslint-disable import/no-extraneous-dependencies */
import path from 'path';

import { act, fireEvent, waitFor, type RenderResult } from '@testing-library/react';
import { expect } from 'chai';
import { toast } from 'react-toastify';
import Sinon from 'sinon';

import type { AccountSummary } from '../../util/accounts';
import { TestUtils } from '../test-utils';
import { loadWithStandIns } from '../test-utils/standIn';
import { allowModals } from './modals';
import { renderComponent } from './renderComponent';

const TS = path.join(__dirname, '..', '..');
const ME = `05${'a'.repeat(64)}`;

function account(id: string, more: Partial<AccountSummary> = {}): AccountSummary {
  return {
    id,
    label: id,
    displayName: null,
    sessionId: null,
    isDefault: false,
    runInBackground: true,
    lastUsedAt: 0,
    isCurrent: false,
    ...more,
  };
}

describe('AccountSwitcherModal', () => {
  /** what the main process answers, by the name of the request */
  let answers: Record<string, any>;
  let asked: Array<Array<unknown>>;
  let accounts: typeof import('../../util/accounts');
  let Modal: () => React.JSX.Element;
  let errors: Sinon.SinonStub;
  let infos: Sinon.SinonStub;

  beforeEach(() => {
    TestUtils.stubWindowLog();
    TestUtils.stubI18n();
    allowModals();
    asked = [];
    answers = {
      'get-accounts': {
        currentId: 'default',
        accounts: [
          account('default', { label: 'Home', isDefault: true, isCurrent: true, sessionId: ME }),
          account('work', { label: 'Work' }),
        ],
      },
      'rename-account': true,
      'set-account-run-in-background': true,
      'switch-account': { ok: true },
      'add-account': { ok: true, id: 'new', label: 'Account 3' },
      'forget-account': { removed: true, dataDir: '/made/up/folder' },
      'update-account-meta': true,
      'sharing-state': { label: 'Share with Session…', enabled: true, checked: false },
      'change-sharing': undefined,
    };
    const ipcRenderer = {
      invoke: async (channel: string, ...args: Array<unknown>) => {
        asked.push([channel, ...args]);
        if (answers[channel] instanceof Error) {
          throw answers[channel];
        }
        return answers[channel];
      },
    };
    accounts = loadWithStandIns(path.join(TS, 'util', 'accounts'), { electron: { ipcRenderer } });
    Modal = loadWithStandIns<{ AccountSwitcherModal: () => React.JSX.Element }>(
      path.join(TS, 'components', 'dialog', 'AccountSwitcherModal'),
      { [path.join(TS, 'util', 'accounts')]: accounts }
    ).AccountSwitcherModal;
    errors = Sinon.stub(toast, 'error');
    infos = Sinon.stub(toast, 'info');
  });

  afterEach(() => {
    Sinon.restore();
  });

  const said = (stub: Sinon.SinonStub) => stub.getCalls().map(c => c.args[0].props.description);
  const requests = (channel: string) => asked.filter(a => a[0] === channel);

  async function open(): Promise<RenderResult> {
    const result = renderComponent(<Modal />);
    await waitFor(() => expect(requests('get-accounts')).to.have.length(1));
    await act(async () => undefined);
    return result;
  }
  const rowOf = (result: RenderResult, name: string) =>
    result.getByText(name).closest('[role="button"]') as HTMLElement;
  async function click(element: Element) {
    await act(async () => {
      fireEvent.click(element);
    });
  }

  it('shows every account, whose window this is, and who has not signed in', async () => {
    const result = await open();

    expect(rowOf(result, 'Home').textContent)
      .to.contain('This window')
      .and.contain('05aaaaaa…aaaaaa');
    expect(rowOf(result, 'Work').textContent)
      .to.contain('Not signed in yet')
      .and.not.contain('This window');
    result.unmount();
  });

  it('switches to another account by mouse and by key, never to the one of this window', async () => {
    const result = await open();

    await click(rowOf(result, 'Home'));
    expect(requests('switch-account')).to.deep.equal([]);
    await click(rowOf(result, 'Work'));
    await act(async () => {
      fireEvent.keyDown(rowOf(result, 'Work'), { key: 'Enter' });
      fireEvent.keyDown(rowOf(result, 'Work'), { key: 'x' });
    });

    expect(requests('switch-account')).to.deep.equal([
      ['switch-account', 'work'],
      ['switch-account', 'work'],
    ]);
    result.unmount();
  });

  it('asks the main process to change the sharing with Session, and reads the list again', async () => {
    const result = await open();

    await click(result.getByText('Share with Session…'));

    expect(requests('change-sharing')).to.have.length(1);
    expect(requests('get-accounts')).to.have.length(2);
    result.unmount();
  });

  it('shows on the Mac that sharing is not available yet, and asks nothing', async () => {
    const label = 'Share with Session (not available yet)';
    answers['sharing-state'] = { label, enabled: false, checked: false };
    const result = await open();

    await click(result.getByText(label));

    expect(requests('change-sharing')).to.have.length(0);
    result.unmount();
  });

  it('says why an account did not start', async () => {
    answers['switch-account'] = { ok: false, error: 'no such file' };
    const result = await open();

    await click(rowOf(result, 'Work'));

    expect(said(errors)).to.deep.equal(['Could not start that account: no such file']);
    result.unmount();
  });

  it('renames with Enter, not with Escape, and not to nothing', async () => {
    const result = await open();
    const typeName = async (name: string, key: string) => {
      await click(result.getAllByLabelText('Rename')[1]);
      const input = result.container.ownerDocument.querySelector(
        'input[aria-label="Rename"]'
      ) as HTMLInputElement;
      await act(async () => {
        fireEvent.change(input, { target: { value: name } });
      });
      await act(async () => {
        fireEvent.keyDown(input, { key });
      });
    };

    await typeName('Thrown away', 'Escape');
    await typeName('   ', 'Enter');
    expect(requests('rename-account')).to.deep.equal([]);
    await typeName('  Club ', 'Enter');

    expect(requests('rename-account')).to.deep.equal([['rename-account', 'work', 'Club']]);
    expect(requests('switch-account')).to.deep.equal([]);
    result.unmount();
  });

  it('says so when a change could not be saved', async () => {
    answers['set-account-run-in-background'] = false;
    const result = await open();

    await click(rowOf(result, 'Work').querySelector('input[type="checkbox"]') as Element);

    expect(requests('set-account-run-in-background')).to.deep.equal([
      ['set-account-run-in-background', 'work', false],
    ]);
    expect(said(errors)).to.deep.equal(['Could not save the change to the account list.']);
    result.unmount();
  });

  it('offers to forget only an added account, and tells where its messages stay', async () => {
    const result = await open();
    const forget = result.getAllByLabelText('Remove from this list');
    expect(forget).to.have.length(1);

    await click(forget[0]);

    expect(requests('forget-account')).to.deep.equal([['forget-account', 'work']]);
    expect(said(infos)[0]).to.contain('still on disk at /made/up/folder');
    result.unmount();
  });

  it('never offers to forget the first account, also from the window of another', async () => {
    answers['get-accounts'].accounts = [
      account('default', { label: 'Home', isDefault: true }),
      account('work', { label: 'Work', isCurrent: true }),
    ];
    const result = await open();

    expect(result.queryAllByLabelText('Remove from this list')).to.have.length(0);
    result.unmount();
  });

  it('gives the reason when an account cannot be forgotten', async () => {
    answers['forget-account'] = { removed: false, dataDir: null, reason: 'still running' };
    const result = await open();

    await click(result.getByLabelText('Remove from this list'));

    expect(said(errors)).to.deep.equal(['still running']);
    expect(infos.notCalled).to.equal(true);
    result.unmount();
  });

  it('adds an account, looks at the list again, and reports both ways it can fail', async () => {
    const result = await open();
    const add = result.getByText('Add account');

    await click(add);
    expect(errors.notCalled).to.equal(true);
    expect(requests('get-accounts')).to.have.length(2);
    answers['add-account'] = { ok: false, error: 'disk full' };
    await click(add);
    answers['add-account'] = { ok: true, id: 'x', label: 'x', launchError: 'gone' };
    await click(add);

    expect(said(errors)).to.deep.equal([
      'Could not add an account: disk full',
      'Could not start that account: gone',
    ]);
    result.unmount();
  });

  it('says that the list could not be read, and still opens', async () => {
    answers['get-accounts'] = { currentId: 'default', accounts: [], error: 'not readable' };
    const first = await open();
    expect(said(errors)).to.deep.equal(['not readable']);
    first.unmount();

    asked = [];
    answers['get-accounts'] = new Error('no answer');
    const second = await open();
    expect(second.getByText('Add account')).to.not.equal(null);
    second.unmount();
  });

  it('reports who is signed in once, and again only when that changes', () => {
    const before = window.inboxStore;
    let user: Record<string, string> = {};
    let changed: () => void = () => undefined;
    window.inboxStore = {
      getState: () => ({ user }),
      subscribe: (listener: () => void) => {
        changed = listener;
      },
    } as any;
    try {
      accounts.startReportingAccountIdentity();
      expect(asked).to.deep.equal([]);
      user = { ourNumber: ME };
      changed();
      changed();
      user = { ourNumber: ME, ourDisplayNameInProfile: 'Ada' };
      changed();
    } finally {
      window.inboxStore = before;
    }

    expect(asked).to.deep.equal([
      ['update-account-meta', { sessionId: ME, displayName: undefined }],
      ['update-account-meta', { sessionId: ME, displayName: 'Ada' }],
    ]);
  });
});
