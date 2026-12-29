import fs from 'fs';
import path from 'path';

import { DATA_FOLDER } from '../../shared/identity';
import type { CopiedLayout } from '../copied_database';
import { type KeySealer, peekDatabaseKey } from '../database_key';
import { folderInUse } from './copy_earlier_accounts';
import { findEarlierAccounts } from './earlier_accounts';
import { checkDataFolder, type FolderRefusal } from './folder_check';
import { type EntryRefusal, whyNotAskKeyring } from './keychain_entry';
import { appDataPath, sessionsFolder, sharedProcessRecord } from './profiles';

/**
 * The shared mode: this program opens the folder of Session, because the person turned that on. This
 * file decides whether it may. Nothing here writes into Session's folder.
 *
 * 1. `lookAtSessionsFolder` looks at the files, and `lookForSessionsEntry` whether the keychain holds the
 *    entry of Session. Electron is not asked: it makes a new entry when there is none.
 * 2. `tryKeyOnCopy` runs in a process whose data folder is `CHECKING_FOLDER`, one of our own. There the
 *    key is asked for and a copy of the database is opened with it.
 * 3. A new process looks again and opens Session's folder only when the files are still those that were
 *    checked. It has to be a new one: Electron settles its keychain entry and its data folder once.
 *
 * Why not simply try it in Session's folder: Electron writes there as it starts, and on Windows it
 * replaces the key in `Local State` when it cannot open it. Then Session's messages are lost.
 */

/** Our own folder while checking: Electron's data folder, and so its lock, and the copy. */
export const CHECKING_FOLDER = `${DATA_FOLDER}-checking`;

/** For the second start: the files that were checked. Good for this one start, never passed on. */
export { SHARED_CHECKED_PREFIX } from './profiles';

export type SharedRefusal =
  | FolderRefusal
  | EntryRefusal
  | 'kde'
  | 'not-available'
  | 'no-session'
  | 'link'
  | 'checking-link'
  | 'in-use'
  | 'app-password'
  | 'key-not-locked'
  | 'newer'
  | 'older'
  | 'damaged'
  | 'no-room'
  | 'changed'
  | 'failed';

export type SharedLook =
  | { ok: true; marks: string; settings: Record<string, unknown> }
  | { ok: false; refusal: SharedRefusal; detail: string };

export type SharedHelpers = {
  version: string;
  sealer: KeySealer;
  layoutOf: (file: string, key: string) => CopiedLayout;
  newestLayout: number;
  platform?: NodeJS.Platform;
  freeSpace?: (folder: string) => Promise<number>;
};

const DATABASE = path.join('sql', 'db.sqlite');
/** The database, and what SQLite may have left beside it after a crash. */
const DATABASE_FILES = [DATABASE, `${DATABASE}-wal`, `${DATABASE}-journal`];
const SETTINGS = 'config.json';
/** Windows only: here Electron keeps the key that locks the key of the database. */
const LOCAL_STATE = 'Local State';
const SPARE_ROOM = 64 * 1024 * 1024;

class Refused extends Error {
  constructor(
    public readonly refusal: SharedRefusal,
    detail: string
  ) {
    super(detail);
  }
}

function asRefusal(e: any): SharedLook {
  if (e instanceof Refused) {
    return { ok: false, refusal: e.refusal, detail: e.message };
  }
  const full = e?.code === 'ENOSPC' || e?.code === 'EDQUOT';
  return {
    ok: false,
    refusal: full ? 'no-room' : 'failed',
    detail: `unexpected: ${e?.code ?? e?.name}`,
  };
}

export function isSharedModeAvailable(platform: NodeJS.Platform = process.platform) {
  return platform === 'linux' || platform === 'win32';
}

function checkedFiles(platform: NodeJS.Platform) {
  return [SETTINGS, ...DATABASE_FILES, ...(platform === 'win32' ? [LOCAL_STATE] : [])];
}

/** One mark for each file, which changes when the file does. No content and no name is in it. */
function marksOf(folder: string, platform: NodeJS.Platform) {
  const sql = fs.lstatSync(path.join(folder, 'sql'), { throwIfNoEntry: false });
  if (sql && !sql.isDirectory()) {
    throw new Refused('link', 'the folder of the database is a link');
  }
  return checkedFiles(platform)
    .map(name => {
      const info = fs.lstatSync(path.join(folder, name), { throwIfNoEntry: false });
      if (info && !info.isFile()) {
        throw new Refused('link', 'a file is a link');
      }
      return info ? [info.ino, info.size, info.mtimeMs, info.ctimeMs].join('-') : 'none';
    })
    .join('_');
}

function readObject(file: string): Record<string, any> {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    // not the parser's message: it can quote the text
    return {};
  }
}

/** As Electron names it. Every other keychain is refused, because it cannot be asked first. */
const SECRET_SERVICE = 'gnome_libsecret';

/** What the files say about the lock. The keychain is not asked. */
function checkLock(folder: string, settings: Record<string, unknown>, platform: NodeJS.Platform) {
  if (platform === 'win32') {
    const lock = readObject(path.join(folder, LOCAL_STATE)).os_crypt?.encrypted_key;
    if (typeof lock !== 'string' || !lock) {
      throw new Refused('key-not-readable', 'Local State holds no key');
    }
    return;
  }
  const backend = settings.encryptedKeyBackend;
  if (typeof backend !== 'string' || !backend || backend === 'basic_text') {
    throw new Refused('key-not-readable', 'the keychain that locked the key is not noted');
  }
  if (backend.startsWith('kwallet')) {
    throw new Refused('kde', 'the wallet of KDE cannot be asked without opening it');
  }
  if (backend !== SECRET_SERVICE) {
    throw new Refused('key-not-readable', 'the key was locked with a keychain that is not known');
  }
}

function look(version: string, platform: NodeJS.Platform): SharedLook {
  if (!isSharedModeAvailable(platform)) {
    throw new Refused('not-available', `not available on ${platform}`);
  }
  const folder = sessionsFolder();
  const info = fs.lstatSync(folder, { throwIfNoEntry: false });
  if (!info) {
    throw new Refused('no-session', 'there is no folder of Session');
  }
  const place = path.join(fs.realpathSync(path.dirname(folder)), path.basename(folder));
  if (!info.isDirectory() || fs.realpathSync(folder) !== place) {
    throw new Refused('link', 'the folder of Session is a link');
  }
  const ofEarlierEdition = findEarlierAccounts().added.map(name => path.join(appDataPath(), name));
  if ([folder, ...ofEarlierEdition].some(name => folderInUse(name, platform))) {
    throw new Refused('in-use', 'Session or the earlier edition is running');
  }
  const marks = marksOf(folder, platform);
  // whether the locked key can be read is found out later, on a copy
  const verdict = checkDataFolder(folder, {
    mode: 'shared',
    version,
    canReadLockedKey: () => true,
  });
  if (!verdict.ok) {
    return verdict;
  }
  if (verdict.hasPassword) {
    throw new Refused('app-password', 'an app password is set');
  }
  if (verdict.key !== 'locked') {
    throw new Refused('key-not-locked', 'Session has not locked its key yet');
  }
  const settings = readObject(path.join(folder, SETTINGS));
  checkLock(folder, settings, platform);
  return { ok: true, marks, settings };
}

/** Never throws, never writes, asks no keychain. */
export function lookAtSessionsFolder(
  version: string,
  platform: NodeJS.Platform = process.platform
): SharedLook {
  try {
    return look(version, platform);
  } catch (e) {
    return asRefusal(e);
  }
}

/**
 * Whether Electron may be asked for the key now. On Windows `lookAtSessionsFolder` has seen it already: it
 * lies in a file there. To be called before Electron is ready, and again directly before the first use.
 */
export function lookForSessionsEntry(
  platform: NodeJS.Platform = process.platform
): Extract<SharedLook, { ok: false }> | null {
  const refusal = platform === 'linux' ? whyNotAskKeyring() : null;
  return refusal && { ok: false, refusal, detail: 'Electron was not asked for the key' };
}

/** The same for a process that is about to use the key, where the keychain in use is known too. */
export function lookBeforeUse(sealer: KeySealer, platform: NodeJS.Platform = process.platform) {
  if (platform === 'linux' && sealer.getSelectedStorageBackend() !== SECRET_SERVICE) {
    const detail = 'the key was locked with another keychain';
    return { ok: false, refusal: 'key-not-readable', detail } as const;
  }
  return lookForSessionsEntry(platform);
}

/**
 * Whether it is our own program that has Session's folder open. Then a new start only has to bring that
 * window forward. In doubt no: then the start is refused because the folder is in use.
 */
export function weHaveItOpen(platform: NodeJS.Platform = process.platform) {
  const pid = sharedProcessRecord();
  if (!pid) {
    return false;
  }
  const folder = sessionsFolder();
  if (platform === 'win32') {
    return fs.existsSync(path.join(folder, 'lockfile'));
  }
  try {
    return fs.readlinkSync(path.join(folder, 'SingletonLock')).endsWith(`-${pid}`);
  } catch (e) {
    return false;
  }
}

/**
 * Makes the folder for the check. To be called before Electron is ready: on Windows it reads its key
 * from `Local State` as it starts, so a copy of Session's has to lie there by then. Null when the folder
 * is a link, and then nothing was written.
 */
export function prepareCheckingFolder(platform: NodeJS.Platform = process.platform): string | null {
  const folder = path.join(appDataPath(), CHECKING_FOLDER);
  if (fs.lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink()) {
    return null; // Electron would write where it leads, and that can be the folder of Session
  }
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (platform === 'win32') {
    fs.copyFileSync(path.join(sessionsFolder(), LOCAL_STATE), path.join(folder, LOCAL_STATE));
  }
  return folder;
}

async function freeSpaceAt(folder: string) {
  const { bavail, bsize } = await fs.promises.statfs(folder);
  return bavail * bsize;
}

async function tryKey(
  seen: { marks: string; settings: Record<string, unknown> },
  copy: string,
  { version, sealer, layoutOf, newestLayout, platform = process.platform, freeSpace }: SharedHelpers
): Promise<SharedLook> {
  const source = sessionsFolder();
  const files = DATABASE_FILES.filter(name => fs.existsSync(path.join(source, name)));
  const size = files.reduce((sum, name) => sum + fs.statSync(path.join(source, name)).size, 0);
  const room = await (freeSpace ?? freeSpaceAt)(path.dirname(copy));
  if (room < size + SPARE_ROOM) {
    throw new Refused('no-room', 'not enough room for a copy of the database');
  }
  // Nothing may come between this and the question for the key.
  const no = lookBeforeUse(sealer, platform);
  if (no) {
    return no;
  }
  // Session's own code reads the key. It gets the settings as they were seen and cannot write any.
  const key = peekDatabaseKey({
    config: { get: name => seen.settings[name], set: () => undefined, unset: () => undefined },
    sealer,
    platform,
  });
  if (!key) {
    throw new Refused('key-not-readable', 'the key is locked and cannot be read');
  }
  await fs.promises.mkdir(path.join(copy, 'sql'), { recursive: true, mode: 0o700 });
  for (const name of files) {
    // a clone where the file system can do that: it takes no time and no room
    // eslint-disable-next-line no-await-in-loop
    await fs.promises.copyFile(
      path.join(source, name),
      path.join(copy, name),
      fs.constants.COPYFILE_FICLONE
    );
  }
  const layout = layoutOf(path.join(copy, DATABASE), key);
  if (layout === 'wrong-key') {
    throw new Refused('key-not-readable', 'the key does not open the database');
  }
  if (layout === 'damaged') {
    throw new Refused('damaged', 'the copy of the database is not whole');
  }
  if (layout > newestLayout) {
    throw new Refused('newer', `layout ${layout}, this version knows ${newestLayout}`);
  }
  // We would change it, and a Session of that age might no longer open it.
  if (layout < newestLayout) {
    throw new Refused('older', `layout ${layout}, this version needs ${newestLayout}`);
  }
  const again = lookAtSessionsFolder(version, platform);
  if (again.ok && again.marks !== seen.marks) {
    throw new Refused('changed', 'the files changed during the check');
  }
  return again;
}

/** Never throws. Only for a process whose data folder is `CHECKING_FOLDER`, once Electron is ready. */
export async function tryKeyOnCopy(
  seen: { marks: string; settings: Record<string, unknown> },
  helpers: SharedHelpers
): Promise<SharedLook> {
  const copy = path.join(appDataPath(), CHECKING_FOLDER, 'copy');
  try {
    return await tryKey(seen, copy, helpers);
  } catch (e) {
    return asRefusal(e);
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
}

const NOTHING_CHANGED = "Nothing in Session's folder was changed.";
/** When Electron has begun to use Session's folder: it has written files of its own there. */
export const MESSAGES_NOT_CHANGED = 'The messages of Session were not changed.';

/** What the person reads. English only TODO(l10n) */
export function explainSharedRefusal(
  refusal: SharedRefusal,
  appName: string,
  whatStayed = NOTHING_CHANGED
): string {
  // The next start of Session can lock a wrong key over the right one: no advice to open it without this.
  const copyFirst = `copy the whole folder "${sessionsFolder()}" to a safe place`;
  const why = (() => {
    switch (refusal) {
      case 'not-available':
        return `Sharing with Session is not available yet on this system.`;
      case 'no-session':
      case 'database-not-found':
        return `${appName} did not find messages of Session on this computer.`;
      case 'link':
        return `The folder of Session, or a file in it, is a link to another place. ${appName} does not open it.`;
      case 'checking-link':
        return `The folder "${CHECKING_FOLDER}", in which ${appName} checks a copy, is a link to another place. Please remove the link and try again.`;
      case 'in-use':
        return `Session is running, or an earlier edition of ${appName} is. Please quit it and try again. Only one program at a time can have the messages open.`;
      case 'app-password':
        return `Session is protected with an app password. ${appName} cannot share such messages yet.`;
      case 'key-not-locked':
        return `Session has not protected its messages with this computer's password store yet. The newest Session does that when it is opened. Before you open it, quit all these programs and ${copyFirst}.`;
      case 'entry-missing':
        return `This computer's password store (the keyring) has no entry of Session any more. Without it the messages stay locked. If you have a backup of the keyring, please do not open Session before you have brought it back: Session would make a new entry that does not fit.`;
      case 'entry-several':
        return `This computer's password store (the keyring) has more than one entry of Session, and ${appName} cannot tell which one fits.`;
      case 'entry-locked':
        return `This computer's password store (the keyring) is locked. Please unlock it and try again. Usually it is unlocked when you log in with your password.`;
      case 'no-look-tool':
        return `${appName} cannot look into this computer's password store (the keyring), because the program "busctl" is missing. It is a part of systemd.`;
      case 'keyring-silent':
        return `This computer's password store (the keyring) does not answer. Please log out and in again, and try once more.`;
      case 'keyring-unclear':
        return `${appName} did not understand the answer of this computer's password store (the keyring).`;
      case 'kde':
        return `Sharing with Session is not available yet with the wallet of KDE. ${appName} cannot look into it without opening it.`;
      case 'newer':
      case 'written-by-newer':
      case 'settings-unknown':
        return `The messages were saved by a Session that is newer than this version of ${appName}. Please look for a newer version of ${appName}.`;
      case 'older':
        return `The messages were saved by an older Session. Please ${copyFirst}. Then update Session, open it once, quit it, and try again.`;
      case 'damaged':
        return `The messages of Session are damaged, so ${appName} does not open them. Please ${copyFirst}. If Session shows a database error, choose Quit, not Clear Device.`;
      case 'no-room':
        return `There is not enough free space to check a copy of the messages first.`;
      case 'changed':
        return `Session's folder changed while ${appName} was looking at it. Please try again.`;
      case 'key-unclear':
        return `Session's settings hold two keys, and only one can be right. Please do not open Session or the earlier edition now: that can destroy the right key. First quit both and ${copyFirst}.`;
      case 'key-missing':
      case 'key-not-readable':
        return `${appName} cannot read the key to Session's messages. If your keyring is locked, unlock it and try again. Before you open Session, ${copyFirst}. If Session shows a database error, choose Quit, not Clear Device.`;
      default:
        return `${appName} could not check the messages of Session.`;
    }
  })();
  return `${why} ${whatStayed}`;
}

/** What the person reads before they turn it on or off. English only TODO(l10n) */
export function askAboutSharing(
  appName: string,
  isOn: boolean,
  platform: NodeJS.Platform = process.platform
) {
  const untried =
    platform === 'win32'
      ? [
          `This has not been tried on Windows yet, only on Linux. Before you turn it on, quit Session and copy its whole folder "${sessionsFolder()}" to a safe place.`,
        ]
      : [];
  return isOn
    ? {
        message: 'Stop sharing with Session?',
        detail: `${appName} then no longer opens the messages of Session. They stay where they are, and Session keeps them.`,
        buttons: ['Stop sharing', 'Cancel'],
      }
    : {
        message: 'Share the messages of Session?',
        detail: [
          ...untried,
          `${appName} then opens the folder of Session as one more account: the same messages, in both programs. Your own accounts here stay as they are.`,
          `It also writes into that folder, as Session does. What you delete here is gone in Session too.`,
          `Only one of the two programs can have it open at a time, so please quit Session first. Before each start ${appName} checks a copy, and it does not open Session's folder if the check fails. Please make a backup in Session first.`,
        ].join('\n\n'),
        buttons: ['Share', 'Cancel'],
      };
}
