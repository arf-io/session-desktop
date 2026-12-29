/* eslint-disable import/no-extraneous-dependencies */
import { act, fireEvent, render, waitFor, type RenderResult } from '@testing-library/react';
import { expect } from 'chai';
import { toast } from 'react-toastify';
import Sinon from 'sinon';

import { SessionPasswordPrompt } from '../../components/SessionPasswordPrompt';
import { tr } from '../../localization/localeTools';
import { ONLY_OUR_MESSAGES } from '../../shared/identity';
import { TestUtils } from '../test-utils';
import { allowModals } from './modals';

/** The window that asks for the app password. It has a store of its own, and no account yet. */
describe('SessionPasswordPrompt', () => {
  let login: Sinon.SinonStub;
  let clear: Sinon.SinonStub;
  let errors: Sinon.SinonStub;
  let result: RenderResult;

  beforeEach(() => {
    TestUtils.stubWindowLog();
    TestUtils.stubI18n();
    allowModals();
    login = Sinon.stub().rejects(new Error('Invalid password'));
    clear = Sinon.stub();
    TestUtils.stubWindow('onLogin', login);
    TestUtils.stubWindow('clearLocalData', clear);
    errors = Sinon.stub(toast, 'error');
    result = render(<SessionPasswordPrompt />);
  });
  afterEach(() => {
    result.unmount();
    Sinon.restore();
  });

  const click = (text: string) =>
    act(async () => {
      fireEvent.click(result.getByText(text));
    });
  const type = (value: string) =>
    act(async () => {
      fireEvent.change(result.getByTestId('password-input'), { target: { value } });
    });
  const failOnce = async () => {
    await click(tr('done'));
    await waitFor(() => expect(result.queryByTestId('password-input')).to.not.equal(null), {
      timeout: 3000,
    });
  };

  it('hands on the password as it was typed, spaces too', async () => {
    login.resolves();
    await type(' made up ');
    await click(tr('done'));
    await waitFor(() => expect(login.args).to.deep.equal([[' made up ']]));
    expect(errors.callCount).to.equal(0);
  });

  it('offers to clear the messages only after three wrong ones, and says whose go', async () => {
    await failOnce();
    await failOnce();
    expect(login.callCount).to.equal(2);
    expect(result.queryByText(tr('clearDevice'))).to.equal(null);
    await failOnce();
    expect(errors.callCount).to.equal(3);

    await click(tr('clearDevice'));
    expect(clear.callCount).to.equal(0);
    expect(result.queryByText(ONLY_OUR_MESSAGES.whatGoes)).to.not.equal(null);

    await click(tr('cancel'));
    expect(clear.callCount).to.equal(0);
    expect(result.queryByText(ONLY_OUR_MESSAGES.whatGoes)).to.equal(null);
  });
});
