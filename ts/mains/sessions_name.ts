import { app } from 'electron';

import { APP_NAME, SESSIONS_NAME } from '../shared/identity';

/**
 * In GNOME's keyring and in the Mac's keychain the entry is found by the program's name, and Electron reads
 * that name once, just before it is ready. So the program is called "Session" until then and has its own
 * name again before there is a window, a notification or a menu. On Windows the lock lies in a file.
 */
export function takeSessionsName() {
  if (process.platform === 'linux' || process.platform === 'darwin') {
    app.setName(SESSIONS_NAME);
    app.once('ready', () => app.setName(APP_NAME));
  }
}
