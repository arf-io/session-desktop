/* eslint-disable no-console */
import fs from 'fs';
import os from 'os';
import path from 'path';

import { app, dialog } from 'electron';

import { APP_NAME, DATA_FOLDER } from '../shared/identity';

/** To be called before `app.exit()`, which ends the program without telling any listener. */
export function removeTemporary(folder: string) {
  try {
    fs.rmSync(folder, { recursive: true, force: true });
  } catch (e) {
    // it holds only Electron's own files, and the system clears it
  }
}

/**
 * Electron has to be running to show a window, and it writes into its data folder when it starts. So
 * for this it gets an empty temporary one, which is removed again. Without a text it just ends.
 */
export async function refuseToStart(text: string | null, reason: string) {
  console.error(`not starting: ${reason}`);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), `${DATA_FOLDER}-refused-`));
  app.setPath('userData', temporary);
  if (text !== null) {
    await app.whenReady();
    dialog.showMessageBoxSync({ type: 'error', title: APP_NAME, message: text, buttons: ['OK'] });
  }
  removeTemporary(temporary);
  app.exit(1);
}
