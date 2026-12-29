/* eslint-disable no-console */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import { DATA_FOLDER, SESSIONS_NAME } from '../../shared/identity';
import { type KeySealer, peekDatabaseKey } from '../database_key';
import { type EntryRefusal, whyNotAskKeyring, whyNotAskMacKeychain } from './keychain_entry';
import { appDataPath } from './profiles';

/**
 * The key that Session 1.19 has locked with the keychain, for the copy of an earlier account.
 *
 * Our edition 1.18.5-better.1 did not know the lock. It wrote a new, wrong key in clear beside the right,
 * locked one, and the next start of Session locks the wrong one over it. Until then the right one is still
 * there, and Session's entry in the keychain opens it. It is asked for only after the person has said yes,
 * and what it opens is a copy: nothing is ever written into Session's folder.
 *
 * GNOME's keyring and the Mac find the entry by the name of the program, which Electron reads once as it
 * starts. So this takes a process of its own, see `copy_start.ts`.
 */

/** Our own folder with the files that hold a locked key, as they were before anything else was done. */
export const KEPT_FOLDER = `${DATA_FOLDER}-kept-keys`;

const SETTINGS = 'config.json';
/** Windows only: here Electron keeps the key that locks the key of the database. */
const LOCAL_STATE = 'Local State';
const SECRET_SERVICE = 'gnome_libsecret';

export type UnlockRefusal = EntryRefusal | 'kde' | 'not-available';

/** The object in a JSON file, or an empty one. Never the parser's message: it can quote the text. */
function readObject(file: string): Record<string, any> {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
}

const settingsIn = (folder: string) => readObject(path.join(folder, SETTINGS));
const windowsLockIn = (folder: string): unknown =>
  readObject(path.join(folder, LOCAL_STATE)).os_crypt?.encrypted_key;

/** What the file says. An app password is the key itself, so then there is nothing to unlock. */
function lockedKeyIn(folder: string): string | null {
  const { encryptedKey, dbHasPassword } = settingsIn(folder);
  return typeof encryptedKey === 'string' && encryptedKey && dbHasPassword !== true
    ? encryptedKey
    : null;
}

/** Only `Session`: the folders of further accounts of our earlier edition were never locked. */
export function hasLockedKey(folders: Array<string>): boolean {
  return (
    folders.includes(SESSIONS_NAME) && lockedKeyIn(path.join(appDataPath(), SESSIONS_NAME)) !== null
  );
}

/** Whether our folder for the kept files is a folder of ours. Something else there is never written through. */
function checkKeptFolder(kept: string) {
  const info = fs.lstatSync(kept, { throwIfNoEntry: false });
  if (info && !info.isDirectory()) {
    throw new Error('the folder for the kept files is not a folder');
  }
}

function copyToDisk(from: string, to: string) {
  fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(to, 0o600);
  const fd = fs.openSync(to, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Keeps a copy of the files that hold a locked key, once for each lock. If Session locks a wrong key over
 * the right one afterwards, the right one is still here. It is as locked as it was: without the keychain
 * of this computer nobody can use it. A key that lies in clear is not kept, because Session will lock it,
 * and a second, readable one would undo that. Throws when it cannot be done.
 */
export function keepLocks(folders: Array<string>) {
  const kept = path.join(appDataPath(), KEPT_FOLDER);
  for (const folder of folders) {
    const source = path.join(appDataPath(), folder);
    const locked = lockedKeyIn(source);
    if (locked) {
      const lock = crypto
        .createHash('sha256')
        .update(`${locked} ${windowsLockIn(source) ?? ''}`)
        .digest('hex')
        .slice(0, 16);
      const place = path.join(kept, `${folder}-${lock}`);
      checkKeptFolder(kept);
      if (!fs.existsSync(place)) {
        const half = `${place}.${process.pid}.half`;
        fs.mkdirSync(half, { recursive: true, mode: 0o700 });
        try {
          [SETTINGS, LOCAL_STATE]
            .filter(name => fs.existsSync(path.join(source, name)))
            .forEach(name => copyToDisk(path.join(source, name), path.join(half, name)));
          fs.renameSync(half, place);
        } catch (e) {
          fs.rmSync(half, { recursive: true, force: true });
          throw e;
        }
      }
    }
  }
}

/** The locked keys that were kept of Session's folder, except the one that is there now. */
function keptLockedKeys(): Array<string> {
  const kept = path.join(appDataPath(), KEPT_FOLDER);
  const isOne = new RegExp(`^${SESSIONS_NAME}-[0-9a-f]{16}$`);
  try {
    checkKeptFolder(kept);
    return fs
      .readdirSync(kept)
      .filter(name => isOne.test(name))
      .map(name => lockedKeyIn(path.join(kept, name)))
      .filter((key): key is string => key !== null);
  } catch (e) {
    return [];
  }
}

/**
 * Why the keychain is not asked, or null. Asking for an entry that is missing would make a new one, which
 * does not fit, so the system is asked first whether it is there. Nothing is written, no secret is read.
 */
export function whyNotUnlock(platform: NodeJS.Platform = process.platform): UnlockRefusal | null {
  const session = path.join(appDataPath(), SESSIONS_NAME);
  switch (platform) {
    case 'linux': {
      const backend = settingsIn(session).encryptedKeyBackend;
      if (typeof backend === 'string' && backend.startsWith('kwallet')) {
        return 'kde';
      }
      return backend === SECRET_SERVICE ? whyNotAskKeyring() : 'keyring-unclear';
    }
    case 'win32': {
      const lock = windowsLockIn(session);
      return typeof lock === 'string' && lock ? null : 'entry-missing';
    }
    case 'darwin':
      return whyNotAskMacKeychain();
    default:
      return 'not-available';
  }
}

/** On Windows Electron reads the lock from its own data folder as it starts: a copy has to lie there by then. */
export function bringLock(work: string, platform: NodeJS.Platform = process.platform) {
  if (platform === 'win32') {
    fs.copyFileSync(
      path.join(appDataPath(), SESSIONS_NAME, LOCAL_STATE),
      path.join(work, LOCAL_STATE)
    );
  }
}

/**
 * For the copy: gives the keys that may open the database of a folder, the one that is there first. Only
 * for a process that has Session's name in the keychain. It cannot write a setting, not even by mistake.
 */
export function unlocker(sealer: KeySealer, platform: NodeJS.Platform = process.platform) {
  return (folder: string): Array<string> => {
    if (folder !== SESSIONS_NAME) {
      return [];
    }
    if (platform === 'linux' && sealer.getSelectedStorageBackend() !== SECRET_SERVICE) {
      console.error('the key was locked with another keychain');
      return [];
    }
    const now = lockedKeyIn(path.join(appDataPath(), folder));
    const locked = new Set([...(now ? [now] : []), ...keptLockedKeys()]);
    const keys = [...locked].map(encryptedKey =>
      peekDatabaseKey({
        config: {
          get: name => (name === 'encryptedKey' ? encryptedKey : undefined),
          set: () => undefined,
          unset: () => undefined,
        },
        sealer,
        platform,
      })
    );
    return keys.filter((key): key is string => key !== undefined);
  };
}

export const UNLOCK_BUTTONS = ['Unlock and copy', 'Copy without unlocking', 'Quit'];
export const UNLOCK_YES = 0;
export const UNLOCK_QUIT = 2;

/** What the person reads before the keychain is asked. English only TODO(l10n) */
export function askToUnlock(appName: string, platform: NodeJS.Platform = process.platform) {
  const store =
    platform === 'darwin' ? "your Mac's keychain" : "this computer's store for passwords";
  const how: Partial<Record<NodeJS.Platform, string>> = {
    darwin: `Your Mac may then ask whether ${appName} may use "${SESSIONS_NAME} Safe Storage". That is this step. Type the password of your Mac and choose "Allow". If you choose "Deny", nothing is copied from this folder.`,
  };
  const untried =
    platform === 'linux'
      ? []
      : [
          'This step has not been tried on this kind of computer yet. If it fails, nothing is lost: your old folder stays as it is.',
        ];
  return {
    message: 'Unlock the messages of Session for the copy?',
    detail: [
      `Session has locked the messages in the folder "${SESSIONS_NAME}" with ${store}. ${appName} can ask for them to be unlocked, once, and only to make the copy. This also helps when an earlier edition has damaged this folder so that Session shows "Database Error".`,
      ...(how[platform] ? [how[platform]] : []),
      "Nothing in Session's folder is changed.",
      ...untried,
    ].join('\n\n'),
  };
}

/** Why a locked folder cannot be unlocked here, for the end of the result. English only TODO(l10n) */
export function explainNotUnlocked(refusal: UnlockRefusal, appName: string): string {
  const store = "this computer's store for passwords (the keyring)";
  switch (refusal) {
    case 'entry-locked':
      return `The messages of Session could not be unlocked, because ${store} is locked. Please unlock it and start ${appName} again.`;
    case 'entry-missing':
      return `The messages of Session could not be unlocked, because this computer has no entry of Session in its store for passwords any more. If you have a backup of that store, bring it back before you open Session.`;
    case 'entry-several':
      return `The messages of Session could not be unlocked, because ${store} has more than one entry of Session.`;
    case 'kde':
      return `${appName} cannot unlock messages that Session has locked with the wallet of KDE yet.`;
    case 'no-look-tool':
      return `The messages of Session could not be unlocked, because the program "busctl" is missing. It is a part of systemd.`;
    case 'not-available':
      return `${appName} cannot unlock the messages of Session on this system.`;
    case 'keyring-silent':
    case 'keyring-unclear':
    default:
      return `The messages of Session could not be unlocked, because ${store} gave no clear answer. Please log out and in again, and start ${appName} once more.`;
  }
}
