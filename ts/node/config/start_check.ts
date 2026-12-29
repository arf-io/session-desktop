/* eslint-disable no-console */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import { DATA_FOLDER } from '../../shared/identity';
import { checkDataFolder, WRITTEN_BY_FILE, type FolderVerdict } from './folder_check';
import {
  type AccountEntry,
  appDataPath,
  getSelectedAccount,
  peekSelectedAccount,
  sessionsFolder,
  userDataPathFor,
} from './profiles';

/**
 * The folders of Session, and of our edition 1.18.5-better.1, which used Session's names: `Session`,
 * `Session-development`, `Session-acct-<id>` and so on. Ours must never lead into one of them.
 */
export function foreignFolders(): Array<string> {
  const appData = appDataPath();
  let names: Array<string> = [];
  try {
    names = fs.readdirSync(appData);
  } catch (e) {
    // not there yet, or not to be listed: the one name we know is checked all the same
  }
  const foreign = names.filter(name => {
    const lower = name.toLowerCase();
    return (
      lower.startsWith('session-') && lower !== DATA_FOLDER && !lower.startsWith(`${DATA_FOLDER}-`)
    );
  });
  return ['Session', ...foreign].map(name => path.join(appData, name));
}

function checkFolderOf(account: AccountEntry, version: string): FolderVerdict {
  return checkDataFolder(userDataPathFor(account), {
    mode: 'own',
    version,
    foreignFolders: foreignFolders(),
  });
}

/**
 * Whether this process may open the data folder of its account. Called before anything is written:
 * the first look reads the list of accounts without making or repairing it. Only when that folder is
 * good is the account settled for good; should that give another account than the first look did (a
 * damaged list was repaired, or another process changed it), its folder is looked at as well.
 */
export function checkBeforeStart(version: string): FolderVerdict {
  const expected = peekSelectedAccount();
  const verdict = checkFolderOf(expected, version);
  if (!verdict.ok) {
    return verdict;
  }
  const account = getSelectedAccount();
  return account.id === expected.id ? verdict : checkFolderOf(account, version);
}

/**
 * Notes in our own folder which version opened it last, so that an older one can refuse it. Call it
 * only while holding the folder's single instance lock, and before the database is opened.
 */
export function recordWrittenBy(folder: string, version: string) {
  if (folder === sessionsFolder()) {
    return; // the shared mode: Session's folder gets no note of ours
  }
  const file = path.join(folder, WRITTEN_BY_FILE);
  const tmp = `${file}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ version }), 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    console.error('could not note the version in the data folder', e?.code);
  }
}
