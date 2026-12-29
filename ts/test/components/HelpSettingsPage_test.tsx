/* eslint-disable import/no-extraneous-dependencies */
import { expect } from 'chai';
import Sinon from 'sinon';

import { HelpSettingsPage } from '../../components/dialog/user-settings/pages/HelpSettingsPage';
import { APP_NAME } from '../../shared/identity';
import { TestUtils } from '../test-utils';
import { allowModals } from './modals';
import { findByDataTestId, renderComponent } from './renderComponent';

/** Whoever has trouble with this program must not take it to the makers of Session. */
describe('the help page', () => {
  beforeEach(() => {
    TestUtils.stubWindowLog();
    TestUtils.stubI18n();
    allowModals();
  });

  afterEach(() => {
    Sinon.restore();
  });

  for (const id of ['export-logs', 'feedback', 'support']) {
    it(`says beside "${id}" that faults of this edition are not Session's`, () => {
      const result = renderComponent(<HelpSettingsPage userSettingsPage="help" />);
      const text = findByDataTestId(result, `${id}-settings-sub-text` as any).textContent ?? '';

      expect(text).to.contain(APP_NAME);
      expect(text).to.match(/not\b.*\bSession/);
      expect(text).to.not.contain('Session developers');
      expect(text).to.not.contain('open a ticket');
      result.unmount();
    });
  }

  it("still shows Session's own texts beside the other links", () => {
    const result = renderComponent(<HelpSettingsPage userSettingsPage="help" />);

    expect(findByDataTestId(result, 'faq-settings-sub-text' as any).textContent).to.equal(
      'Check the Session FAQ for answers to common questions.'
    );
    result.unmount();
  });
});
