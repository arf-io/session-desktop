import path from 'path';

import { app } from 'electron';

import { start } from './base_config';
import { getSelectedAccount, userDataPathFor } from './profiles';

/**
 * Which account this process runs, and therefore which data directory it uses. See
 * `./profiles.ts`: Session keeps one account per data directory, so every account is a separate
 * process with its own database, its own polling and its own notifications.
 *
 * Always set, also for the first account: Electron's own answer would follow the program's name and
 * `--user-data-dir`, and then `start_check.ts` would have looked at another folder than we open.
 */
const selectedAccount = getSelectedAccount();
app.setPath('userData', userDataPathFor(selectedAccount));

// eslint-disable-next-line no-console
console.log(`userData: ${app.getPath('userData')} (account ${selectedAccount.id})`);

const userDataPath = app.getPath('userData');
const targetPath = path.join(userDataPath, 'config.json');

export const userConfig = start('user', targetPath);

export type UserConfig = typeof userConfig;
