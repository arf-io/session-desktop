import packageJson from '../../package.json';

/**
 * Who this program is, in one place. It stands beside Session and must never be taken for it: not by
 * the system, not by an installer, not by the keychain.
 *
 * The name people see is `productName` in `package.json`; Electron also takes the name of the
 * keychain entry from there. `identity_test.ts` compares everything that has to repeat a name (the
 * package settings, the installer, the window titles) with this file.
 */
export const APP_NAME: string = packageJson.productName;

/**
 * The folder with the messages, and the beginning of the name of everything we keep beside it.
 * Not taken from the program's name on purpose: that may still change, and people's messages have to
 * be found afterwards. Never change this without moving the data.
 */
export const DATA_FOLDER = 'session-but-better';

/** The program we stand beside: the name of its folder, and of its entry in GNOME's keyring. */
export const SESSIONS_NAME = 'Session';

/** The same as `build.appId` in `package.json`, which is not in the packaged `package.json`. */
export const APP_ID = 'io.arf.session-but-better';

/**
 * Whether there is a place of our own to get updates from. There is none yet. Session's updater asks
 * Session's file server which version is the newest, so it stays off until we have our own answer.
 */
export function hasUpdateChannel(): boolean {
  return false;
}

/** The work this program is built on. Whose it is stands in the About window. English only TODO(l10n) */
export const BUILT_ON = {
  text: `${APP_NAME} is Session Desktop, made by the Session Technology Foundation and its contributors, with changes by ARF. It is an independent edition, not a product of the makers of Session. Licence: GPL-3.0. Session's source:`,
  source: 'https://github.com/session-foundation/session-desktop',
};

/**
 * The terms and the privacy policy are Session's: its makers publish them on their own site. Session's
 * text for the welcome window calls them "our", in every language, and here that would mean us.
 * English only TODO(l10n)
 */
export const SESSIONS_TERMS = {
  agree: `${APP_NAME} uses the service of Session. By using it, you agree to`,
  terms: "Session's Terms of Service",
  and: 'and',
  privacy: "Session's Privacy Policy",
  whose: `Both come from the makers of Session, the Session Technology Foundation, not from the makers of ${APP_NAME}.`,
  termsUrl: 'https://getsession.org/terms-of-service',
  privacyUrl: 'https://getsession.org/privacy-policy',
};

/**
 * Session's texts beside these entries of the help page send people with a fault to the makers of
 * Session. A fault of this program is not theirs. There is no public place for reports of our own yet,
 * so none is named. English only TODO(l10n)
 */
export const FAULTS_ARE_OURS = {
  logs: `Save this file to find out what went wrong. ${APP_NAME} is an edition of its own and its faults are ours, not Session's. Please do not report them to Session.`,
  feedback: `A survey of the makers of Session, about Session. Please do not report faults of ${APP_NAME} there. They are ours, not Session's.`,
  support: `The help articles of Session. Please do not report faults of ${APP_NAME} there. They are ours, not Session's.`,
};

/** Session's page for donations is reached from our settings too. English only TODO(l10n) */
export const DONATIONS_GO_TO_SESSION = `Donations on this page go to the makers of Session, the Session Technology Foundation, not to the makers of ${APP_NAME}.`;

/** English only: the texts of `ts/localization` belong to Session. TODO(l10n) */
export const NO_UPDATE_CHANNEL_TEXT = `${APP_NAME} does not update itself yet and does not look for new versions. A new version has to be installed by hand.`;

/**
 * Whose messages are meant when ours do not open, or are to be cleared. Session's texts for this say
 * "Session" and mean the program itself. Here that would send people to the other program, which can
 * destroy the key to its own messages after our earlier edition was used. English only TODO(l10n)
 */
export const ONLY_OUR_MESSAGES = {
  doNotOpen: `The messages in ${APP_NAME} could not be opened.\n\n"Export Logs" saves a file that helps to find out why. Before you clear anything, quit and make a copy of the folder "${DATA_FOLDER}".`,
  whatGoes: `Only the messages of this account in ${APP_NAME} are deleted from this computer. Session's folder is not touched.`,
  whatIsLost:
    'Your account can only be restored with your recovery password. Without it, your account will be lost.',
};
