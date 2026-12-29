/* eslint-disable import/no-extraneous-dependencies */
import path from 'path';

import { act, fireEvent, type RenderResult } from '@testing-library/react';
import { expect } from 'chai';
import Sinon from 'sinon';

import { updateDeleteAccountModal } from '../../state/ducks/modalDialog';
import { ONLY_OUR_MESSAGES } from '../../shared/identity';
import { TestUtils } from '../test-utils';
import { loadWithStandIns } from '../test-utils/standIn';
import { allowModals } from './modals';
import { renderComponent } from './renderComponent';

const TS = path.join(__dirname, '..', '..');

describe('DeleteAccountModal', () => {
  let locally: Sinon.SinonStub;
  let everywhere: Sinon.SinonStub;
  let dispatched: Array<unknown>;
  let hasPro: boolean;
  let result: RenderResult;

  beforeEach(() => {
    TestUtils.stubWindowLog();
    TestUtils.stubI18n();
    allowModals();
    locally = Sinon.stub().resolves();
    everywhere = Sinon.stub().resolves();
    dispatched = [];
    hasPro = false;
    const { DeleteAccountModal } = loadWithStandIns<{
      DeleteAccountModal: () => React.JSX.Element;
    }>(path.join(TS, 'components', 'dialog', 'DeleteAccountModal'), {
      [path.join(TS, 'util', 'accountManager')]: {
        deleteAccountLocally: locally,
        deleteEverythingAndNetworkData: everywhere,
      },
      [path.join(TS, 'state', 'dispatch')]: {
        getAppDispatch: () => (action: unknown) => dispatched.push(action),
      },
      [path.join(TS, 'hooks', 'useHasPro')]: { useCurrentUserHasPro: () => hasPro },
    });
    result = renderComponent(<DeleteAccountModal />);
  });
  afterEach(() => {
    result.unmount();
    Sinon.restore();
  });

  const button = (which: 'ok' | 'cancel') => result.getByTestId(`session-confirm-${which}-button`);
  const click = (element: Element) =>
    act(async () => {
      fireEvent.click(element);
    });
  const deletions = () => [locally.callCount, everywhere.callCount];

  it('deletes nothing at the first click, and says that only our messages go', async () => {
    expect(result.queryByText(ONLY_OUR_MESSAGES.whatGoes)).to.equal(null);
    await click(button('ok'));

    expect(deletions()).to.deep.equal([0, 0]);
    expect(result.queryByText(ONLY_OUR_MESSAGES.whatGoes)).to.not.equal(null);

    await click(button('ok'));
    expect(deletions()).to.deep.equal([1, 0]);
  });

  it('says the same to somebody with Pro', async () => {
    hasPro = true;
    await click(button('ok'));
    expect(result.queryByText(ONLY_OUR_MESSAGES.whatGoes)).to.not.equal(null);
  });

  it('does not say it for the network, where the messages of Session go too', async () => {
    await click(result.getByTestId('input-device_and_network'));
    await click(button('ok'));

    expect(deletions()).to.deep.equal([0, 0]);
    expect(result.queryByText(ONLY_OUR_MESSAGES.whatGoes)).to.equal(null);

    await click(button('ok'));
    expect(deletions()).to.deep.equal([0, 1]);
  });

  it('deletes nothing after "Cancel", before and after the question', async () => {
    await click(button('cancel'));
    await click(button('ok'));
    await click(button('cancel'));

    expect(deletions()).to.deep.equal([0, 0]);
    expect(dispatched).to.deep.equal([
      updateDeleteAccountModal(null),
      updateDeleteAccountModal(null),
    ]);
  });

  it('deletes once however often it is clicked, and can be tried again after a failure', async () => {
    let fail: (e: Error) => void = () => undefined;
    locally.returns(
      new Promise((_resolve, reject) => {
        fail = reject;
      })
    );
    await click(button('ok'));
    await click(button('ok'));
    await click(button('ok'));
    expect(deletions()).to.deep.equal([1, 0]);
    await click(button('cancel'));
    expect(dispatched, 'closed while it deletes').to.deep.equal([]);

    await act(async () => fail(new Error('made up')));
    await click(button('ok'));
    expect(deletions()).to.deep.equal([2, 0]);
  });
});
