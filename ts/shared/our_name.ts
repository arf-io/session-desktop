import {
  enSimpleNoArgs,
  enSimpleWithArgs,
  translationsSimpleNoArgs,
  translationsSimpleWithArgs,
} from '../localization/generated/locales';
import { APP_NAME } from './identity';

/**
 * The texts of Session that say "Session" and mean the program somebody is looking at. Here that is this
 * program. All others stay as they are: most speak of the service, the network, the account or the help
 * of Session, and those are Session's. A new text is not in this list before somebody has read it.
 */
export const TEXTS_ABOUT_THIS_PROGRAM: ReadonlyArray<string> = [
  'backupDesktopOnly',
  'backupExportDescription',
  'backupExportPageDescription',
  'callsScreenRecordingPermissionDescription',
  'changePasswordModalDescription',
  'enterPasswordTooltip',
  'giphyWarningDescription',
  'linkPreviewsFirstDescription',
  'messageUnsupported',
  'messageUnsupportedBanner',
  'notificationsGenericOnly',
  'onboardingBackAccountCreation',
  'onboardingBackLoadAccount',
  'onboardingBubbleWelcomeToSession',
  'passwordChangeShortDescription',
  'passwordRemoveShortDescription',
  'passwordSetShortDescription',
  'permissionsKeepInSystemTrayDescription',
  'permissionsMicrophoneAccessRequiredDesktop',
  'removePasswordModalDescription',
  'secureAccountPasswordKeychainDescription',
  'setPasswordModalDescription',
  'settingsRestartDescription',
];

/**
 * The name, unless Latin letters go on before or after it: "Sessions" is another word. Letters of another
 * script are the rest of the sentence, because Japanese or Thai, for example, have no blanks between words.
 */
const SESSION = /(?<![\p{Script=Latin}\p{N}_])Session(?: Desktop)?(?![\p{Script=Latin}\p{N}_])/gu;

export function withOurName(text: string): string {
  // so that a text that has our name already does not get it twice
  return text
    .split(APP_NAME)
    .map(part => part.replace(SESSION, APP_NAME))
    .join(APP_NAME);
}

type Texts = Record<string, string | undefined>;

/**
 * Puts our name into those texts, in every language. The texts themselves lie in a repository of Session,
 * where nothing is changed. To be called where a process sets up its language.
 */
export function putOurNameIntoTexts() {
  const all = [
    enSimpleNoArgs,
    enSimpleWithArgs,
    ...Object.values(translationsSimpleNoArgs),
    ...Object.values(translationsSimpleWithArgs),
  ] as unknown as Array<Texts>;
  all.forEach(texts => {
    TEXTS_ABOUT_THIS_PROGRAM.forEach(token => {
      const text = texts[token];
      if (text) {
        // eslint-disable-next-line no-param-reassign
        texts[token] = withOurName(text);
      }
    });
  });
}
