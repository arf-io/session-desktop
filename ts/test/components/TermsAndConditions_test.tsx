/* eslint-disable import/no-extraneous-dependencies */
import { fireEvent } from '@testing-library/react';
import { expect } from 'chai';
import Sinon from 'sinon';

import { TermsOfServicePrivacyDialog } from '../../components/dialog/TermsOfServicePrivacyDialog';
import { TermsAndConditions } from '../../components/registration/TermsAndConditions';
import { APP_NAME, SESSIONS_TERMS } from '../../shared/identity';
import { updateTermsOfServicePrivacyModal } from '../../state/onboarding/ducks/modals';
import { themeStore } from '../../state/theme/store';
import { TestUtils } from '../test-utils';
import { allowModals } from './modals';
import { findByDataTestId, renderComponent } from './renderComponent';

/** Words with which a program speaks of itself. The terms are not from us. */
const SPEAKS_OF_ITSELF = /\b(we|us|our|ours)\b/i;

describe('the terms on the welcome window', () => {
  beforeEach(() => {
    TestUtils.stubWindowLog();
    TestUtils.stubI18n();
    allowModals();
  });

  afterEach(() => {
    Sinon.restore();
  });

  it('says that they are those of the makers of Session, and never "our"', () => {
    const result = renderComponent(<TermsAndConditions />);
    const text = result.container.textContent ?? '';

    expect(text).to.contain('Session Technology Foundation');
    expect(text).to.contain('Terms of Service');
    expect(text).to.contain('Privacy Policy');
    expect(text).to.contain(APP_NAME);
    expect(text).to.not.match(SPEAKS_OF_ITSELF);
    result.unmount();
  });

  it('still opens the question which of the two to read', () => {
    const dispatch = Sinon.stub(themeStore, 'dispatch');
    const result = renderComponent(<TermsAndConditions />);

    fireEvent.click(findByDataTestId(result, 'open-url' as any));

    expect(
      dispatch.calledWithExactly(updateTermsOfServicePrivacyModal({ show: true }) as any)
    ).to.equal(true);
    result.unmount();
  });

  it('names Session on both buttons', () => {
    const result = renderComponent(<TermsOfServicePrivacyDialog show={true} />);
    const labelOf = (id: string) => findByDataTestId(result, id as any).textContent;

    expect(labelOf('terms-of-service-button')).to.equal("Session's Terms of Service");
    expect(labelOf('privacy-policy-button')).to.equal("Session's Privacy Policy");
    result.unmount();
  });

  it('leads to the pages of Session', () => {
    expect(new URL(SESSIONS_TERMS.termsUrl).host).to.equal('getsession.org');
    expect(new URL(SESSIONS_TERMS.privacyUrl).host).to.equal('getsession.org');
  });
});
