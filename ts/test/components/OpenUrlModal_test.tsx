/* eslint-disable import/no-extraneous-dependencies */
import { expect } from 'chai';
import Sinon from 'sinon';

// first: from the source, the modal alone runs into a circle of imports between the messages
import { TestUtils } from '../test-utils';
import { OpenUrlModal } from '../../components/dialog/OpenUrlModal';
import { APP_URL } from '../../session/constants';
import { APP_NAME, DONATIONS_GO_TO_SESSION } from '../../shared/identity';
import { allowModals } from './modals';
import { renderComponent } from './renderComponent';

/** Our settings lead to Session's page for donations: nobody may think that the money is for us. */
describe('the question before a page is opened', () => {
  beforeEach(() => {
    TestUtils.stubWindowLog();
    TestUtils.stubI18n();
    allowModals();
  });

  afterEach(() => {
    Sinon.restore();
  });

  const textFor = (urlToOpen: string) => {
    const result = renderComponent(<OpenUrlModal urlToOpen={urlToOpen} />);
    const text = document.body.textContent ?? '';
    result.unmount();
    return text;
  };

  it('says for the donation page that the money goes to the makers of Session, not to us', () => {
    const text = textFor(APP_URL.DONATE);
    expect(text).to.contain(APP_URL.DONATE);
    expect(text).to.contain(DONATIONS_GO_TO_SESSION);
    expect(DONATIONS_GO_TO_SESSION).to.match(/go to the makers of Session\b.*\bnot to .*/);
    expect(DONATIONS_GO_TO_SESSION).to.contain(`not to the makers of ${APP_NAME}`);
  });

  it('says nothing of money for any other page', () => {
    expect(textFor('https://getsession.org/faq'))
      .to.contain('getsession.org/faq')
      .and.to.not.match(/donation/i);
  });
});
