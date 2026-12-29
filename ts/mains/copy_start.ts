/* eslint-disable no-console */
import fs from 'fs';
import path from 'path';

import { app, BrowserWindow, dialog, ipcMain, safeStorage } from 'electron';

import { APP_NAME } from '../shared/identity';
import { buildRelaunchOptions } from '../node/config/account_process';
import {
  adoptCopies,
  copyEarlierAccounts,
  removeHalfCopies,
  WORK_FOLDER,
} from '../node/config/copy_earlier_accounts';
import {
  type EarlierAccounts,
  explainResults,
  OFFER_BUTTONS,
  OFFER_COPY,
  OFFER_QUIT,
  OFFER_START,
  offerEarlierAccounts,
} from '../node/config/earlier_accounts';
import {
  askToUnlock,
  bringLock,
  explainNotUnlocked,
  hasLockedKey,
  keepLocks,
  UNLOCK_BUTTONS,
  UNLOCK_QUIT,
  UNLOCK_YES,
  unlocker,
  type UnlockRefusal,
  whyNotUnlock,
} from '../node/config/locked_key';
import { appDataPath } from '../node/config/profiles';
import { getAppRootPath } from '../node/getRootPath';
import { takeSessionsName } from './sessions_name';

/** For the start right after the offer, so that it does not come twice in a row. */
export const WITHOUT_COPY_ARG = '--session-without-copy';
/** For the start that copies with Session's entry in the keychain, after the person has said yes to both. */
export const UNLOCK_COPY_ARG = '--session-unlock-copy';

const foldersOf = ({ session, added }: EarlierAccounts) => [
  ...(session ? ['Session'] : []),
  ...added,
];

/** One small window: how far the copy is, and the field for an app password. English only TODO(l10n) */
function openCopyWindow() {
  let closed = false;
  let answer: ((password: string | null) => void) | undefined;
  const window = new BrowserWindow({
    width: 460,
    height: 260,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    title: APP_NAME,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(getAppRootPath(), 'copy_window_preload.js'),
    },
  });
  const settle = (password: string | null) => {
    const waiting = answer;
    answer = undefined;
    waiting?.(password);
  };
  const onAnswer = (event: Electron.IpcMainEvent, password: unknown) => {
    if (!closed && event.sender === window.webContents) {
      settle(typeof password === 'string' ? password : null);
    }
  };
  ipcMain.on('copy-window-answer', onAnswer);
  window.on('closed', () => {
    closed = true;
    ipcMain.removeListener('copy-window-answer', onAnswer);
    settle(null);
  });
  const show = (state: object) => {
    if (!closed) {
      window.webContents.send('copy-window-show', state);
    }
  };
  return {
    loaded: window.loadFile(path.join(getAppRootPath(), 'copy_window.html')),
    isClosed: () => closed,
    close: () => !closed && window.destroy(),
    askPassword: async (folder: string, again: boolean) => {
      if (closed) {
        return null;
      }
      return new Promise<string | null>(resolve => {
        answer = resolve;
        show({
          title: `Folder "${folder}" has an app password`,
          text: again
            ? 'That password does not open these messages. Please try again. If you are sure that it is right, the messages may be damaged. Then close this window and keep the old folder.'
            : 'Please type the app password of this account. It opens the copy and is not stored.',
          password: true,
        });
      });
    },
    onProgress: (folder: string, copied: number, total: number) =>
      show({
        title: `Copying the folder "${folder}"`,
        text: 'Closing this window stops the copying. Your earlier messages stay as they are.',
        progress: total ? copied / total : 1,
      }),
  };
}

async function copy(folders: Array<string>, version: string, unlock: boolean) {
  // Only now: it loads SQLite
  // eslint-disable-next-line global-require, @typescript-eslint/no-var-requires
  const { openCopiedDatabase } = require('../node/copied_database');
  const window = openCopyWindow();
  try {
    await window.loaded;
    const copies = await copyEarlierAccounts(folders, {
      version,
      openDatabase: openCopiedDatabase,
      askPassword: window.askPassword,
      onProgress: window.onProgress,
      stopped: window.isClosed,
      ...(unlock ? { unlock: unlocker(safeStorage) } : {}),
    });
    return adoptCopies(copies);
  } finally {
    window.close();
  }
}

type Next = 'start' | 'quit' | 'unlock';

/** Copies and tells for each account. */
async function copyAndTell(
  earlier: EarlierAccounts,
  version: string,
  { unlock, notUnlocked }: { unlock: boolean; notUnlocked?: UnlockRefusal | null }
): Promise<Next> {
  const results = await copy(foldersOf(earlier), version, unlock);
  const all = results.every(({ outcome }) => outcome === 'copied');
  const why = notUnlocked ? explainNotUnlocked(notUnlocked, APP_NAME) : undefined;
  const go = dialog.showMessageBoxSync({
    type: all ? 'info' : 'warning',
    title: APP_NAME,
    ...explainResults(results, APP_NAME, earlier.earlierEdition, why),
    buttons: ['Start', 'Quit'],
    defaultId: all ? 0 : 1,
    cancelId: 1,
    noLink: true,
  });
  return go === 0 ? 'start' : 'quit';
}

/** Asks, and copies if the answer is yes. A locked key takes a second question and another process. */
async function askAndCopy(earlier: EarlierAccounts, version: string): Promise<Next> {
  const offer = offerEarlierAccounts(earlier, APP_NAME);
  if (!offer) {
    return 'start';
  }
  const answer = dialog.showMessageBoxSync({
    type: 'question',
    title: APP_NAME,
    ...offer,
    buttons: OFFER_BUTTONS,
    defaultId: OFFER_QUIT,
    cancelId: OFFER_QUIT,
    noLink: true,
  });
  if (answer !== OFFER_COPY) {
    return answer === OFFER_START ? 'start' : 'quit';
  }
  const folders = foldersOf(earlier);
  keepLocks(folders);
  if (!hasLockedKey(folders)) {
    return copyAndTell(earlier, version, { unlock: false });
  }
  const notUnlocked = whyNotUnlock();
  if (!notUnlocked) {
    const unlock = dialog.showMessageBoxSync({
      type: 'question',
      title: APP_NAME,
      ...askToUnlock(APP_NAME),
      buttons: UNLOCK_BUTTONS,
      defaultId: UNLOCK_YES,
      cancelId: UNLOCK_QUIT,
      noLink: true,
    });
    if (unlock === UNLOCK_YES || unlock === UNLOCK_QUIT) {
      return unlock === UNLOCK_YES ? 'unlock' : 'quit';
    }
  }
  return copyAndTell(earlier, version, { unlock: false, notUnlocked });
}

/** Gives this process Session's entry in the keychain, or says why not. Before Electron is ready. */
function prepareToUnlock(work: string): UnlockRefusal | null {
  const refusal = whyNotUnlock();
  if (refusal) {
    return refusal;
  }
  try {
    bringLock(work);
  } catch (e) {
    console.error('the lock of Session could not be copied', e?.code);
    return 'entry-missing';
  }
  takeSessionsName();
  return null;
}

/**
 * The offer to copy earlier accounts. It comes before the program itself is loaded, in a data folder
 * of its own: Electron's lock lies there, so two starts cannot copy at the same time. It ends the
 * process, and starts the program anew unless the person wants to quit. With `UNLOCK_COPY_ARG` the person has
 * answered already, and this process has Session's entry in the keychain; it looks again whether there is one.
 */
export async function offerCopy(earlier: EarlierAccounts, version: string) {
  const answered = process.argv.includes(UNLOCK_COPY_ARG);
  const work = path.join(appDataPath(), WORK_FOLDER);
  fs.mkdirSync(work, { recursive: true, mode: 0o700 });
  app.setPath('userData', work);
  if (!app.requestSingleInstanceLock()) {
    console.log('the offer to copy earlier accounts is open already');
    app.exit(0);
    return;
  }
  // closing the small window must not end the program before the person has read the result
  app.on('window-all-closed', () => undefined);
  // all of this before Electron is ready, and nothing that waits in between
  const notUnlocked = answered ? prepareToUnlock(work) : null;
  await app.whenReady();
  let next: Next = 'quit';
  try {
    next = answered
      ? await copyAndTell(earlier, version, { unlock: !notUnlocked, notUnlocked })
      : await askAndCopy(earlier, version);
  } catch (e) {
    console.error('the offer to copy earlier accounts failed', e?.code ?? e?.name);
    dialog.showErrorBox(
      APP_NAME,
      'Your earlier messages could not be copied. They are unchanged. Please start the program again.'
    );
  }
  if (next !== 'quit') {
    const { args, execPath } = buildRelaunchOptions();
    const more = next === 'unlock' ? UNLOCK_COPY_ARG : WITHOUT_COPY_ARG;
    app.relaunch({ args: [...args.filter(arg => arg !== UNLOCK_COPY_ARG), more], execPath });
  }
  app.releaseSingleInstanceLock();
  removeHalfCopies();
  app.exit(0);
}
