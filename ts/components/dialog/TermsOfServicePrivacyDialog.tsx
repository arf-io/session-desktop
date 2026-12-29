import { shell } from 'electron';
import { SESSIONS_TERMS } from '../../shared/identity';
import { getAppDispatch } from '../../state/dispatch';
import { updateTermsOfServicePrivacyModal } from '../../state/onboarding/ducks/modals';
import { SessionButton, SessionButtonType } from '../basic/SessionButton';
import {
  ModalBasicHeader,
  ModalActionsContainer,
  SessionWrapperModal,
} from '../SessionWrapperModal';
import { tr } from '../../localization/localeTools';
import { ModalDescription } from './shared/ModalDescriptionContainer';
import { ModalFlexContainer } from './shared/ModalFlexContainer';

export type TermsOfServicePrivacyDialogProps = {
  show: boolean;
};

export function TermsOfServicePrivacyDialog(props: TermsOfServicePrivacyDialogProps) {
  const { show } = props;

  const dispatch = getAppDispatch();

  const onClose = () => {
    dispatch(updateTermsOfServicePrivacyModal(null));
  };

  if (!show) {
    return null;
  }

  return (
    <SessionWrapperModal
      modalId="confirmModal"
      headerChildren={<ModalBasicHeader title={tr('urlOpen')} showExitIcon={true} />}
      onClose={onClose}
      buttonChildren={
        <ModalActionsContainer buttonType={SessionButtonType.Simple}>
          <SessionButton
            ariaLabel={'Terms of service button'}
            text={SESSIONS_TERMS.terms}
            buttonType={SessionButtonType.Simple}
            onClick={() => {
              void shell.openExternal(SESSIONS_TERMS.termsUrl);
            }}
            dataTestId="terms-of-service-button"
          />
          <SessionButton
            ariaLabel={'Privacy policy button'}
            text={SESSIONS_TERMS.privacy}
            buttonType={SessionButtonType.Simple}
            onClick={() => {
              void shell.openExternal(SESSIONS_TERMS.privacyUrl);
            }}
            dataTestId="privacy-policy-button"
          />
        </ModalActionsContainer>
      }
    >
      <ModalFlexContainer>
        <ModalDescription
          dataTestId="modal-description"
          localizerProps={{
            token: 'urlOpenBrowser',
          }}
        />
      </ModalFlexContainer>
    </SessionWrapperModal>
  );
}
