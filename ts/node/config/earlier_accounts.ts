import fs from 'fs';

import type { CopyOutcome, CopyResult } from './copy_earlier_accounts';
import { appDataPath } from './profiles';

/**
 * The accounts of Session, and of our edition 1.18.5-better.1, that lie beside our folder. This
 * edition has a folder of its own, so somebody who comes from there would start with an empty program
 * and think that their messages are gone. They are told, and offered a copy.
 *
 * Here only the names in the folder above are read. Nothing in Session's folders is opened or listed
 * before the person has said yes; `copy_earlier_accounts.ts` does it then, and only reads.
 */
export type EarlierAccounts = {
  /** `Session`: used by Session, and by the first account of our earlier edition */
  session: boolean;
  /** `Session-acct-<id>`: made by our earlier edition only. Session does not open these. */
  added: Array<string>;
  /**
   * Whether our earlier edition may have been started here. It wrote `Session-accounts.json` beside
   * the folders at every start, before it opened one, and Session never does. Where a name leaves a
   * doubt this is true: a warning too many costs a moment, one too few can cost the messages.
   */
  earlierEdition: boolean;
};

const SESSION_FOLDER = 'Session';
/** 12 hex characters: what our earlier edition gave its accounts. */
const ADDED_FOLDER = /^Session-acct-[0-9a-f]{12}$/;
/** Its list, also what is left of one (a lock, half a list, a damaged one), and any folder like its own. */
const OF_EARLIER_EDITION = /^Session-acc(ounts|t-)/;

/** Never throws, never writes. */
export function findEarlierAccounts(): EarlierAccounts {
  let folders: Array<string> = [];
  let earlierEdition = false;
  try {
    const entries = fs.readdirSync(appDataPath(), { withFileTypes: true });
    earlierEdition = entries.some(
      entry =>
        OF_EARLIER_EDITION.test(entry.name) ||
        // it lay somewhere else, and with it perhaps the list
        (entry.name === SESSION_FOLDER && entry.isSymbolicLink())
    );
    folders = entries
      // somebody may have moved a folder to another disk and left a link
      .filter(entry => entry.isDirectory() || entry.isSymbolicLink())
      .map(entry => entry.name);
  } catch (e) {
    // not there, or not to be listed: then there is nothing we could name
  }
  return {
    session: folders.includes(SESSION_FOLDER),
    added: folders.filter(name => ADDED_FOLDER.test(name)).sort(),
    earlierEdition,
  };
}

/** The buttons of the offer. Leaving it with Escape, or by closing it, is "Quit". It comes until there is an account. */
export const OFFER_BUTTONS = ['Copy', 'Start without copying', 'Quit'];
export const OFFER_COPY = 0;
export const OFFER_START = 1;
export const OFFER_QUIT = 2;

const EDITION = 'the earlier edition 1.18.5-better.1';
const KEEP_FIRST =
  'Have you ever started the earlier edition 1.18.5-better.1 on this computer? Then make a copy of the whole folders named below before you open or uninstall Session or that edition again. Otherwise your old messages can become unreadable for good.';
/** Without a sign, at the end: the list may have been deleted, or the folder came from elsewhere without it. */
const KEEP_FIRST_IF_EVER =
  'If you have ever used the earlier edition 1.18.5-better.1, on this computer or on the one that this folder came from, make a copy of the whole folder before you open or uninstall Session or that edition again, because otherwise your old messages can become unreadable for good.';

/**
 * What the person reads at the first start, or null when there is nothing to offer. It must not send
 * anybody to Session: where our earlier edition has written its wrong key, the next start of Session
 * locks that one over the right one. Whether it has cannot be told before the person's yes, so the
 * warning comes first wherever that edition may have been started, and last where nothing speaks for it.
 */
export function offerEarlierAccounts(
  { session, added, earlierEdition }: EarlierAccounts,
  appName: string
): { message: string; detail: string } | null {
  if (!session && !added.length) {
    return null;
  }
  const accounts = [
    ...(session
      ? [`Folder "${SESSION_FOLDER}": an account of Session, or the first account of ${EDITION}.`]
      : []),
    ...added.map(
      name =>
        `Folder "${name}": an account added in ${EDITION}. Session does not show this account.`
    ),
  ];
  return {
    message: `Copy your earlier messages into ${appName}?`,
    detail: [
      ...(earlierEdition ? [KEEP_FIRST] : []),
      `This was found on your computer. ${appName} has a folder of its own and does not use these:`,
      ...accounts,
      'A copy only reads them. Nothing in them is changed, moved or deleted. Please quit Session and the earlier edition first.',
      'After a copy the same account is on this computer twice, like on two linked devices. Both receive your messages and tell you about them. What you change or delete in one, such as a contact, a group or a message for all your devices, can change in the other too. What you delete only on this device stays in the other. To remove your messages from this computer, delete them in both.',
      `If you start without copying, ${appName} is empty. It asks again at the next start, as long as there is no account in it. If you quit, it asks next time too.`,
      ...(earlierEdition ? [] : [KEEP_FIRST_IF_EVER]),
    ].join('\n\n'),
  };
}

/** For each account: what happened, and what the person can do. */
function explainOutcome(outcome: CopyOutcome, appName: string, mayOpenSession: boolean): string {
  const recovery = `With its recovery password you can use this account in ${appName}, without the messages stored only in this folder.`;
  switch (outcome) {
    case 'copied':
      return 'Copied. The old folder is still there, unchanged.';
    case 'in-use':
      return 'Not copied, because Session or the earlier edition is running or was used meanwhile. Please quit it and try again. If none is running, restart the computer. If that does not help and the folder came from another computer, the file "SingletonLock" in it was left there: move it out of the folder and try again.';
    case 'link':
      return 'Not copied, because the folder, or a part of it, leads to another place.';
    case 'no-data':
      return 'Not copied, because there are no messages in it.';
    case 'unreadable':
      return `Not copied, because its files cannot be read. They may be damaged, or you may not have permission to read them. ${recovery}`;
    case 'newer':
      return `Not copied, because a program newer than this version of ${appName} has used it. Please look for a newer version of ${appName}.`;
    case 'key-locked':
      return `Not copied, because Session has locked these messages so that only Session can open them. ${
        mayOpenSession
          ? `If Session still opens them: set an app password there and choose "Export Backup" in its settings, then choose "Restore Backup" in an empty account of ${appName}. `
          : ''
      }${recovery}`;
    case 'key-damaged':
      return `Not copied, because this folder is damaged in a way that the earlier edition can cause, and its messages do not open. Please do not open it with Session or the earlier edition: that can make them unreadable for good. Keep a copy of the whole folder. ${recovery}`;
    case 'key-missing':
      return `Not copied, because something that is needed to open these messages is not in it. ${recovery}`;
    case 'does-not-open':
      return `Not copied, because the messages cannot be opened with what lies in this folder, or are damaged. ${recovery}`;
    case 'no-password':
      return 'Not copied, because no app password was given that opens these messages. If you are sure that yours is right, the messages may be damaged. Keep the old folder.';
    case 'no-room':
      return 'Not copied, because there is not enough free space on the disk. Please make room and try again.';
    case 'stopped':
      return 'Not copied, because the copying was stopped.';
    case 'failed':
    default:
      return 'Not copied, because something went wrong. The old folder is unchanged.';
  }
}

/** The next start of Session makes the old folder unreadable. The person has to know it before that. */
const RESCUED =
  'Copied. The old folder is still there, unchanged, but the earlier edition has damaged it: the next start of Session makes the messages in it unreadable for good. So please do not open Session before you have seen your old messages here, and keep a copy of the old folder.';

/** After these the earlier edition may have been at work, also when nothing else is left of it. */
const UNCLEAR: ReadonlyArray<CopyOutcome> = ['key-damaged', 'does-not-open'];

export function explainResults(
  results: Array<CopyResult>,
  appName: string,
  earlierEdition: boolean = true,
  /** why locked messages could not be unlocked, if that is so */
  notUnlocked?: string
) {
  const copied = results.filter(({ outcome }) => outcome === 'copied').length;
  const rest = results.length - copied;
  const all = results.length === 1 ? 'Your account was copied.' : 'Your accounts were copied.';
  const some = `${copied} of ${results.length} accounts were copied.`;
  // one window must not say "do not open Session" for one folder and send the person there for another
  const damaged =
    results.some(({ outcome, twoKeys }) => outcome === 'key-damaged' || twoKeys) ||
    results.some(({ rescued }) => rescued);
  const parts = results.map(
    ({ folder, outcome, rescued }) =>
      `Folder "${folder}": ${rescued ? RESCUED : explainOutcome(outcome, appName, !damaged)}`
  );
  if (rest) {
    if (notUnlocked) {
      parts.push(notUnlocked);
    }
    // first of all: the advice for an account can be to open Session
    if (earlierEdition || damaged || results.some(({ outcome }) => UNCLEAR.includes(outcome))) {
      parts.unshift(KEEP_FIRST);
    }
    parts.push(
      copied
        ? `${appName} does not ask again. The folders that were not copied stay as they are.`
        : `If you start, ${appName} is empty. It asks again at the next start, as long as there is no account in it.`
    );
  }
  return {
    message: rest ? (copied ? some : 'Nothing was copied.') : all,
    detail: parts.join('\n\n'),
  };
}
