/* eslint-disable no-console */
import fs from 'fs';
import path from 'path';

import { sessionsFolder } from './profiles';

/**
 * Whether an account folder of ours is still empty, for the offer to copy earlier accounts. The start
 * has to know it before the database can be opened, so the process that has it open leaves a mark.
 *
 * The mark says "empty" and not "has an account": a mark that is lost or was never written then only
 * costs the offer. The other way round, a real account would pass for an empty one.
 */
export const EMPTY_MARK = 'no-account-yet';

/** What `createAccount` in `accountManager.ts` writes; `identityKey` comes first. */
export const ACCOUNT_ITEMS: ReadonlyArray<string> = ['identityKey', 'mnemonic', 'number_id'];

/** Never throws, never writes. In doubt there is an account. */
export function hasNoAccount(folder: string): boolean {
  try {
    const itself = fs.statSync(folder, { throwIfNoEntry: false });
    if (itself && !itself.isDirectory()) {
      return false; // Windows says of a file in the place of the folder that nothing is in it
    }
    if (!fs.lstatSync(path.join(folder, 'sql', 'db.sqlite'), { throwIfNoEntry: false })) {
      return true;
    }
    return fs.lstatSync(path.join(folder, EMPTY_MARK)).isFile();
  } catch (e) {
    return false;
  }
}

/** Throws when the mark stays: an account must not begin in a folder that is marked as empty. */
export function removeEmptyMark(folder: string) {
  fs.rmSync(path.join(folder, EMPTY_MARK), { force: true });
}

/** To be called when the database is open. */
export function noteWhetherEmpty(folder: string, isEmpty: boolean) {
  if (folder === sessionsFolder()) {
    return; // the shared mode: Session's folder gets no mark of ours
  }
  if (!isEmpty) {
    removeEmptyMark(folder);
    return;
  }
  try {
    fs.writeFileSync(path.join(folder, EMPTY_MARK), '', { mode: 0o600 });
  } catch (e) {
    console.error('could not note that there is no account yet', e?.code);
  }
}

/** To be called before anything is stored in the table of items. */
export function beforeItemIsWritten(folder: string, item: unknown) {
  if (typeof item === 'string' && ACCOUNT_ITEMS.includes(item)) {
    removeEmptyMark(folder);
  }
}
