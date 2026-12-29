import { useEffect } from 'react';
import styled from 'styled-components';
import { Provider } from 'react-redux';
import { shell } from 'electron';
import { SessionTheme } from '../themes/SessionTheme';
import { switchThemeTo } from '../themes/switchTheme';
import { SessionToastContainer } from './SessionToastContainer';
import { Flex } from './basic/Flex';
import { themeStore } from '../state/theme/store';
import { SessionButton, SessionButtonColor, SessionButtonType } from './basic/SessionButton';
import { Localizer } from './basic/Localizer';
import { CopyToClipboardButton } from './buttons';
import { tr } from '../localization/localeTools';
import { releaseNotesUrl } from '../shared/release_notes';
import { APP_NAME, BUILT_ON, SESSIONS_TERMS } from '../shared/identity';
import { SessionIcon } from './icon';

const StyledContent = styled(Flex)`
  background-color: var(--background-primary-color);
  color: var(--text-primary-color);
  text-align: center;

  font-family: var(--font-default);
  font-size: var(--font-size-sm);
  height: 100%;
  width: 100%;
  overflow: auto;

  a {
    color: var(--text-primary-color);
  }

  .session-button {
    font-size: var(--font-size-sm);
    font-weight: 400;
    min-height: var(--font-size-sm);
    height: var(--font-size-sm);
    font-size: var(--font-size-sm);
    margin-bottom: var(--margins-sm);
  }
`;

const StyledAppName = styled.div`
  color: var(--text-primary-color);
  font-size: 26px;
  font-weight: 700;
  margin: var(--margins-sm) 0;
`;

const StyledBuiltOn = styled.p`
  max-width: 440px;
  margin: 0 var(--margins-lg) var(--margins-lg);
  text-align: center;
`;

export const AboutView = () => {
  // Add debugging metadata - environment if not production, app instance name
  const environmentStates = [];

  if (window.getEnvironment() !== 'production') {
    environmentStates.push(window.getEnvironment());
  }

  if (window.getAppInstance()) {
    environmentStates.push(window.getAppInstance());
  }

  const version = window.getVersion();
  const versionInfo = tr('updateVersion', { version });
  const systemInfo = tr('systemInformationDesktop', {
    information: window.getOSRelease(),
  });
  const commitInfo = tr('commitHashDesktop', {
    hash: window.getCommitHash() || tr('unknown'),
  });
  useEffect(() => {
    if (window.theme) {
      void switchThemeTo({
        theme: window.theme,
        usePrimaryColor: true,
      });
    }
  }, []);

  return (
    <Provider store={themeStore}>
      <SessionTheme>
        <SessionToastContainer />
        <StyledContent
          $container={true}
          $flexDirection={'column'}
          $justifyContent={'center'}
          $alignItems={'center'}
        >
          <SessionIcon iconType="brand" iconSize={120} iconColor="var(--text-primary-color)" />
          <StyledAppName>{APP_NAME}</StyledAppName>
          <StyledBuiltOn>
            {BUILT_ON.text} <a href={BUILT_ON.source}>{BUILT_ON.source}</a>
          </StyledBuiltOn>
          <CopyToClipboardButton
            className="version"
            text={versionInfo}
            buttonType={SessionButtonType.Simple}
            buttonColor={SessionButtonColor.TextPrimary}
          />
          <SessionButton
            buttonType={SessionButtonType.Simple}
            margin="0 0 var(--margins-lg) 0"
            style={{ textDecoration: 'underline' }}
            onClick={() => {
              void shell.openExternal(releaseNotesUrl(version));
            }}
          >
            <Localizer token="updateReleaseNotes" />
          </SessionButton>
          <CopyToClipboardButton
            className="os"
            text={systemInfo}
            buttonType={SessionButtonType.Simple}
            buttonColor={SessionButtonColor.TextPrimary}
          />
          <CopyToClipboardButton
            className="commitHash"
            text={commitInfo}
            buttonType={SessionButtonType.Simple}
            buttonColor={SessionButtonColor.TextPrimary}
          />
          {environmentStates.length ? (
            <CopyToClipboardButton
              className="environment"
              text={environmentStates.join(' - ')}
              buttonType={SessionButtonType.Simple}
              buttonColor={SessionButtonColor.TextPrimary}
            />
          ) : null}
          <a href="https://getsession.org" style={{ margin: '0 0 var(--margins-lg) 0' }}>
            https://getsession.org
          </a>
          <a className="privacy" href={SESSIONS_TERMS.privacyUrl}>
            {SESSIONS_TERMS.privacy}
          </a>
          <a className="privacy" href={SESSIONS_TERMS.termsUrl}>
            {SESSIONS_TERMS.terms}
          </a>
        </StyledContent>
      </SessionTheme>
    </Provider>
  );
};
