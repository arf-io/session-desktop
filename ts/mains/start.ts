/* eslint-disable import/first */
/* eslint-disable no-console */

/**
 * Where the program starts (`main` in `package.json`). It looks at the data folder first and loads
 * the program itself, `main_node`, only when that folder may be opened: `main_node` takes the lock,
 * starts the crash reporter and writes settings while it is being loaded, so it cannot be stopped
 * half-way.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

import { configDotenv } from 'dotenv';
import { app, dialog } from 'electron';

// The same two steps in the same order as in main_node: both decide which folder is used.
configDotenv({ path: '.env' });
import '../node/config';

import packageJson from '../../package.json';
import { APP_NAME, DATA_FOLDER } from '../shared/identity';
import {
  folderInUse,
  removeHalfCopies,
  removeWorkFolder,
  workFolderLeadsElsewhere,
} from '../node/config/copy_earlier_accounts';
import { findEarlierAccounts } from '../node/config/earlier_accounts';
import { hasNoAccount } from '../node/config/empty_account';
import { explainRefusal } from '../node/config/folder_check';
import {
  getSelectedAccount,
  isBackgroundLaunch,
  isSharedAccount,
  listAccounts,
  peekSelectedAccount,
  userDataPathFor,
} from '../node/config/profiles';
import { noteSessionsFolderOpen } from '../node/config/sessions_folder';
import { CHECKING_FOLDER } from '../node/config/shared_session';
import { checkBeforeStart } from '../node/config/start_check';
import { offerCopy, WITHOUT_COPY_ARG } from './copy_start';
import { refuseToStart, removeTemporary } from './refuse';
import { mayOpenSessionsFolder } from './shared_start';
import {
  ASK_ABOUT_SANDBOX_ARG,
  explainMissingSandbox,
  GO_ON_WITHOUT_SANDBOX,
} from '../node/sandbox_question';

/**
 * `build/launcher-script.sh` starts the program like this where the system does not allow the sandbox:
 * one question, no web content, nothing of ours read or written. The answer is the exit code.
 */
async function askAboutSandbox() {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), `${DATA_FOLDER}-question-`));
  app.setPath('userData', temporary);
  await app.whenReady();
  const answer = dialog.showMessageBoxSync({
    type: 'warning',
    title: APP_NAME,
    ...explainMissingSandbox(APP_NAME),
  });
  removeTemporary(temporary);
  app.exit(answer === 1 ? GO_ON_WITHOUT_SANDBOX : 0);
}

/** No account in any folder of ours, and our program is not open: then a copy may be offered. */
function isStillEmpty() {
  const selected = getSelectedAccount();
  return (
    selected.isDefault &&
    listAccounts()
      .filter(account => !isSharedAccount(account))
      .every(account => hasNoAccount(userDataPathFor(account))) &&
    !folderInUse(userDataPathFor(selected))
  );
}

function loadProgram() {
  // eslint-disable-next-line global-require, @typescript-eslint/no-var-requires
  require('./main_node');
}

function start() {
  removeWorkFolder(CHECKING_FOLDER);
  // the second look settles the account of this process, as `user_config.ts` will find it
  if (isSharedAccount(peekSelectedAccount()) && isSharedAccount(getSelectedAccount())) {
    if (mayOpenSessionsFolder(packageJson.version)) {
      noteSessionsFolderOpen();
      loadProgram();
    }
    return;
  }
  const verdict = checkBeforeStart(packageJson.version);
  if (!verdict.ok) {
    void refuseToStart(
      explainRefusal(verdict.refusal, APP_NAME),
      `${verdict.refusal} (${verdict.detail})`
    );
    return;
  }
  removeHalfCopies();
  if (!isBackgroundLaunch() && !process.argv.includes(WITHOUT_COPY_ARG) && isStillEmpty()) {
    const earlier = findEarlierAccounts();
    if (earlier.session || earlier.added.length) {
      if (workFolderLeadsElsewhere()) {
        void refuseToStart(
          explainRefusal('leads-elsewhere', APP_NAME),
          'leads-elsewhere (the folder for copying is a link)'
        );
        return;
      }
      // before `main_node`, which makes a database; it ends with a new start of the program
      void offerCopy(earlier, packageJson.version);
      return;
    }
  }
  loadProgram();
}

if (process.argv.includes(ASK_ABOUT_SANDBOX_ARG)) {
  void askAboutSandbox();
} else {
  start();
}
