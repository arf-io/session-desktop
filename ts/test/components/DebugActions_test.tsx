/* eslint-disable import/no-extraneous-dependencies */
import { expect } from 'chai';
import Sinon from 'sinon';

import { DebugActions } from '../../components/dialog/debug/components';
import { TestUtils } from '../test-utils';
import { renderComponent } from './renderComponent';

describe('the actions of the debug window', () => {
  afterEach(() => {
    Sinon.restore();
  });

  it("do not look for our commit in Session's repository, where it does not exist", () => {
    TestUtils.stubWindowLog();
    TestUtils.stubI18n();
    TestUtils.stubWindow('getCommitHash', () => 'a'.repeat(40));

    const result = renderComponent(<DebugActions />);

    expect(result.queryByText('Exit Debug Mode')).to.not.equal(null);
    expect(result.queryByText('Go to commit')).to.equal(null);
    result.unmount();
  });
});
