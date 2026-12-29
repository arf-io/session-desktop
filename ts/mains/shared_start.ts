/* eslint-disable no-console */
import fs from 'fs';

import { app, dialog, safeStorage } from 'electron';

import { APP_NAME, SESSIONS_NAME } from '../shared/identity';
import { buildRelaunchOptions } from '../node/config/account_process';
import { removeWorkFolder } from '../node/config/copy_earlier_accounts';
import { keepLocks } from '../node/config/locked_key';
import {
  BACKGROUND_ARG,
  getSelectedAccount,
  isBackgroundLaunch,
  isSharedAccount,
  sessionsFolder,
} from '../node/config/profiles';
import {
  CHECKING_FOLDER,
  explainSharedRefusal,
  lookAtSessionsFolder,
  lookBeforeUse,
  lookForSessionsEntry,
  MESSAGES_NOT_CHANGED,
  prepareCheckingFolder,
  SHARED_CHECKED_PREFIX,
  type SharedLook,
  tryKeyOnCopy,
  weHaveItOpen,
} from '../node/config/shared_session';
import { refuseToStart } from './refuse';
import { takeSessionsName } from './sessions_name';

function refuse(verdict: Extract<SharedLook, { ok: false }>) {
  // nobody asked for the window of an account that starts in the background
  const text = isBackgroundLaunch() ? null : explainSharedRefusal(verdict.refusal, APP_NAME);
  void refuseToStart(text, `${verdict.refusal} (${verdict.detail})`);
}

/** The first of the two starts: in a folder of our own, on a copy. It ends the process. */
async function check(seen: Extract<SharedLook, { ok: true }>, version: string) {
  const folder = prepareCheckingFolder();
  if (!folder) {
    refuse({ ok: false, refusal: 'checking-link', detail: 'the folder for the check is a link' });
    return;
  }
  app.setPath('userData', folder);
  if (!app.requestSingleInstanceLock()) {
    console.log("Session's folder is being checked already");
    app.exit(0);
    return;
  }
  takeSessionsName();
  await app.whenReady();
  // Only now: it loads SQLite
  // eslint-disable-next-line global-require, @typescript-eslint/no-var-requires
  const { layoutOfCopy, NEWEST_SCHEMA_VERSION } = require('../node/copied_database');
  const verdict = await tryKeyOnCopy(seen, {
    version,
    sealer: safeStorage,
    layoutOf: layoutOfCopy,
    newestLayout: NEWEST_SCHEMA_VERSION,
  });
  if (verdict.ok) {
    const { args, execPath } = buildRelaunchOptions();
    const background = isBackgroundLaunch() ? [BACKGROUND_ARG] : [];
    app.relaunch({
      args: [...args, ...background, `${SHARED_CHECKED_PREFIX}${verdict.marks}`],
      execPath,
    });
  } else {
    console.error(`not sharing: ${verdict.refusal} (${verdict.detail})`);
    if (!isBackgroundLaunch()) {
      dialog.showMessageBoxSync({
        type: 'error',
        title: APP_NAME,
        message: explainSharedRefusal(verdict.refusal, APP_NAME),
        buttons: ['OK'],
      });
    }
  }
  app.releaseSingleInstanceLock();
  removeWorkFolder(CHECKING_FOLDER);
  app.exit(verdict.ok ? 0 : 1);
}

/** Whether the program may be loaded now with Session's folder. If not, this has seen to the rest. */
export function mayOpenSessionsFolder(version: string): boolean {
  if (weHaveItOpen()) {
    app.setPath('userData', fs.realpathSync(sessionsFolder()));
    if (app.requestSingleInstanceLock()) {
      app.releaseSingleInstanceLock(); // it ended just now
    }
    app.exit(0);
    return false;
  }
  const seen = lookAtSessionsFolder(version);
  if (!seen.ok) {
    refuse(seen);
    return false;
  }
  const checked = process.argv.find(arg => arg.startsWith(SHARED_CHECKED_PREFIX));
  if (checked && checked.slice(SHARED_CHECKED_PREFIX.length) !== seen.marks) {
    refuse({ ok: false, refusal: 'changed', detail: 'the files changed after the check' });
    return false;
  }
  const noEntry = lookForSessionsEntry();
  if (noEntry) {
    refuse(noEntry);
    return false;
  }
  if (!checked) {
    check(seen, version).catch(e => {
      console.error('the check of the folder of Session failed', e?.code ?? e?.name);
      app.exit(1);
    });
    return false;
  }
  try {
    // from here on this program writes into Session's folder, as Session does
    keepLocks([SESSIONS_NAME]);
  } catch (e) {
    refuse({ ok: false, refusal: 'failed', detail: `the locked key was not kept: ${e?.code}` });
    return false;
  }
  takeSessionsName();
  return true;
}

/**
 * Directly before the program itself uses the key for the first time. Electron asks its keychain once in
 * each process, so one look is enough. If it is false, the program is ending.
 */
export function mayAskForTheKey(): boolean {
  const no = isSharedAccount(getSelectedAccount()) ? lookBeforeUse(safeStorage) : null;
  if (!no) {
    return true;
  }
  console.error(`not sharing: ${no.refusal} (${no.detail})`);
  if (!isBackgroundLaunch()) {
    dialog.showMessageBoxSync({
      type: 'error',
      title: APP_NAME,
      message: explainSharedRefusal(no.refusal, APP_NAME, MESSAGES_NOT_CHANGED),
      buttons: ['OK'],
    });
  }
  app.exit(1);
  return false;
}
