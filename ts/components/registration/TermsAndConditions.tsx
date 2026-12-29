import styled from 'styled-components';
import { SESSIONS_TERMS } from '../../shared/identity';
import { getAppDispatch } from '../../state/dispatch';
import { updateTermsOfServicePrivacyModal } from '../../state/onboarding/ducks/modals';

const StyledTermsAndConditions = styled.div`
  text-align: center;
  font-size: 12px;

  b {
    font-weight: bold;
  }

  &:hover {
    cursor: pointer;
  }
`;

export const TermsAndConditions = () => {
  const dispatch = getAppDispatch();

  return (
    <StyledTermsAndConditions
      onClick={() => dispatch(updateTermsOfServicePrivacyModal({ show: true }))}
      data-testid="open-url"
    >
      {SESSIONS_TERMS.agree} <b>{SESSIONS_TERMS.terms}</b> {SESSIONS_TERMS.and}{' '}
      <b>{SESSIONS_TERMS.privacy}</b>. {SESSIONS_TERMS.whose}
    </StyledTermsAndConditions>
  );
};
