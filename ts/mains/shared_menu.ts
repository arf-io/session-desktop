/* eslint-disable no-console */
import { dialog, type IpcMain } from 'electron';

import { APP_NAME } from '../shared/identity';
import { launchAccount } from '../node/config/account_process';
import {
  addSharedAccount,
  forgetAccount,
  isSharedAccount,
  listAccounts,
  SHARED_ACCOUNT_ID,
} from '../node/config/profiles';
import { explainSessionsFolder, isSessionsFolderOpen } from '../node/config/sessions_folder';
import { askAboutSharing, isSharedModeAvailable } from '../node/config/shared_session';

function isOn() {
  try {
    return listAccounts().some(isSharedAccount);
  } catch (e) {
    return false;
  }
}

/** Asks, and turns it on or off. Turning it on starts the shared account in a window of its own. */
async function change() {
  const on = isOn();
  const answer = dialog.showMessageBoxSync({
    type: 'question',
    title: APP_NAME,
    ...askAboutSharing(APP_NAME, on),
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (answer !== 0) {
    return;
  }
  if (on) {
    const { removed, reason } = forgetAccount(SHARED_ACCOUNT_ID);
    if (!removed) {
      dialog.showErrorBox(APP_NAME, reason ?? 'The change could not be saved.');
    }
    return;
  }
  if (!addSharedAccount()) {
    dialog.showErrorBox(APP_NAME, 'The change could not be saved.');
    return;
  }
  const launched = await launchAccount(SHARED_ACCOUNT_ID, false);
  if (!launched.ok) {
    dialog.showErrorBox(APP_NAME, `Could not start that account: ${launched.error}`);
  }
}

function sayWhyNot(why: 'delete' | 'password') {
  if (!isSessionsFolderOpen()) {
    return false;
  }
  dialog.showMessageBoxSync({
    type: 'info',
    title: APP_NAME,
    message: explainSessionsFolder[why](APP_NAME),
    buttons: ['OK'],
  });
  return true;
}

/** True when this window shows the messages of Session: then no password is set, and it was said why. */
export const refuseToSetPassword = () => sayWhyNot('password');

/** What the entry says, in the menu and in the list of accounts. English only TODO(l10n) */
function sharingState(platform: NodeJS.Platform) {
  const enabled = isSharedModeAvailable(platform);
  return {
    label: enabled ? 'Share with Session…' : 'Share with Session (not available yet)',
    enabled,
    checked: enabled && isOn(),
  };
}

/** The setting in the menu, which is there before anybody has signed in, but often hidden. */
export function sharedMenuItem(refresh: () => void, platform: NodeJS.Platform = process.platform) {
  return {
    ...sharingState(platform),
    type: 'checkbox' as const,
    click: () => {
      change()
        .catch(e => console.error('sharing with Session could not be changed', e?.message))
        .finally(refresh);
    },
  };
}

/** The same setting for the list of accounts. */
export function registerSharingIpc(
  ipc: Pick<IpcMain, 'handle'>,
  refresh: () => void = () => undefined
) {
  ipc.handle('sharing-state', async () => sharingState(process.platform));
  // asked before anything is deleted, also on the network, where Session would lose it too
  ipc.handle('refuse-to-delete', async () => sayWhyNot('delete'));
  ipc.handle('change-sharing', async () => {
    try {
      await change();
    } catch (e) {
      console.error('sharing with Session could not be changed', e?.message);
    }
    refresh();
  });
}
