/* eslint-disable no-await-in-loop */
/* eslint-disable no-console */
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { DATA_FOLDER } from '../../shared/identity';
import type { CopiedDatabase } from '../copied_database';
import { hasNoAccount } from './empty_account';
import { checkDataFolder, KNOWN_SETTINGS } from './folder_check';
import {
  addAccount,
  appDataPath,
  forgetAccount,
  isPidAlive,
  listAccounts,
  userDataPathFor,
} from './profiles';

/**
 * Copies accounts of Session, and of our edition 1.18.5-better.1, into folders of our own.
 *
 * - The old folder is only read, as plain files. Session's code for the key and SQLite both write
 *   into a folder that they open, so they only ever see the copy.
 * - A copy is made in `WORK_FOLDER` and moved into place when its database opens. Nothing looks for
 *   accounts in there, so half a copy is never taken for one.
 * - No keychain is asked unless the person has said yes to that: then `unlock` is there, and gives the
 *   key that Session has locked (`locked_key.ts`). It is only tried on the copy.
 */

/** Our own folder while copying: Electron's data folder, and so its lock, and the half copies. */
export const WORK_FOLDER = `${DATA_FOLDER}-copying`;

export type CopyOutcome =
  | 'copied'
  | 'in-use'
  | 'link'
  | 'no-data'
  | 'unreadable'
  | 'newer'
  | 'key-locked'
  | 'key-damaged'
  | 'key-missing'
  | 'does-not-open'
  | 'no-password'
  | 'no-room'
  | 'stopped'
  | 'failed';

/** `twoKeys`: not copied, whatever the reason, and in the state where the next start of Session does harm. */
/** `rescued`: copied with the locked key, while a wrong one lies beside it that the next start of Session locks over it. */
export type CopyResult = {
  folder: string;
  outcome: CopyOutcome;
  twoKeys?: true;
  rescued?: true;
};
/** `half`: a whole copy that opens, but is not in its place yet. */
export type ReadyCopy = { folder: string; half: string; rescued?: true };

export type CopyHelpers = {
  version: string;
  openDatabase: (file: string, key: string) => CopiedDatabase;
  /** The app password, or null when the person does not give one. */
  askPassword: (folder: string, again: boolean) => Promise<string | null>;
  onProgress: (folder: string, copied: number, total: number) => void;
  stopped: () => boolean;
  freeSpace?: (folder: string) => Promise<number>;
  /** The keys that Session has locked in this folder. Only there when the person wants them to be unlocked. */
  unlock?: (folder: string) => Array<string>;
};

const DATABASE = path.join('sql', 'db.sqlite');
/** The database, and what SQLite may have left beside it after a crash. `-shm` is made anew. */
const DATABASE_FILES = [DATABASE, `${DATABASE}-wal`, `${DATABASE}-journal`];
const ATTACHMENTS = 'attachments.noindex';
const PLAIN_KEY = /^[0-9a-f]{64}$/i;
/** Where a key may stand in the settings. Only one that was proven gets into the copy. */
const KEY_SETTINGS = ['key', 'encryptedKey', 'encryptedKeyBackend'];
/** For the opening of the copy and the first start with it */
const SPARE_ROOM = 64 * 1024 * 1024;

class NotCopied extends Error {
  constructor(public readonly outcome: CopyOutcome) {
    super(outcome);
  }
}

const isAbsent = (e: any) => e?.code === 'ENOENT';

/**
 * Whether a program has this data folder open. Only reads. In doubt the answer is yes: a process with
 * the noted number may be another one by now, or the lock may come from another computer.
 */
export function folderInUse(folder: string, platform: NodeJS.Platform = process.platform) {
  if (platform === 'win32') {
    // Chromium's lock on Windows; the system removes it when the program ends, however it ends
    return fs.existsSync(path.join(folder, 'lockfile')) || ourProcessIn(folder);
  }
  let target: string;
  try {
    target = fs.readlinkSync(path.join(folder, 'SingletonLock'));
  } catch (e) {
    return isAbsent(e) ? ourProcessIn(folder) : true;
  }
  const [, host, pid] = /^(.*)-(\d+)$/.exec(target) ?? [];
  return host !== os.hostname() || isPidAlive(Number(pid)) || ourProcessIn(folder);
}

/** What each account of ours, and of our earlier edition, notes in its folder while it runs. */
function ourProcessIn(folder: string) {
  try {
    const file = path.join(folder, 'session-account.pid');
    return isPidAlive(JSON.parse(fs.readFileSync(file, 'utf8'))?.pid);
  } catch (e) {
    return false;
  }
}

type Found = { files: Array<{ name: string; size: number }>; size: number; marks: string };

/** The files that belong to the account, and marks that show whether anything has changed. */
async function lookAt(source: string): Promise<Found> {
  const found: Found = { files: [], size: 0, marks: '' };
  const look = async (name: string) => {
    let info: fs.Stats;
    try {
      info = await fs.promises.lstat(path.join(source, name));
    } catch (e) {
      if (isAbsent(e)) {
        return;
      }
      throw e;
    }
    found.marks += `${name} ${info.ino} ${info.size} ${info.mtimeMs} ${info.ctimeMs}\n`;
    if (info.isDirectory()) {
      const names = name === 'sql' ? [] : await fs.promises.readdir(path.join(source, name));
      for (const child of names.sort()) {
        await look(path.join(name, child));
      }
    } else if (info.isFile()) {
      found.files.push({ name, size: info.size });
      found.size += info.size;
    } else {
      throw new NotCopied('link');
    }
  };
  for (const name of ['config.json', 'sql', ...DATABASE_FILES, ATTACHMENTS]) {
    await look(name);
  }
  return found;
}

function checkIsPlainFolder(source: string) {
  const info = fs.lstatSync(source, { throwIfNoEntry: false });
  if (!info) {
    throw new NotCopied('no-data');
  }
  const place = path.join(fs.realpathSync(path.dirname(source)), path.basename(source));
  if (!info.isDirectory() || fs.realpathSync(source) !== place) {
    throw new NotCopied('link');
  }
}

/** What the folder says about its key, before anything is copied. */
function checkSettings(source: string, version: string, mayUnlock: boolean) {
  const verdict = checkDataFolder(source, { mode: 'own', version, onlyToCopy: true });
  if (!verdict.ok) {
    const newer = verdict.refusal === 'settings-unknown' || verdict.refusal === 'written-by-newer';
    throw new NotCopied(newer ? 'newer' : 'unreadable');
  }
  if (!verdict.databaseExists) {
    throw new NotCopied('no-data');
  }
  if (!verdict.hasPassword && verdict.key === 'locked' && !mayUnlock) {
    throw new NotCopied('key-locked');
  }
  if (!verdict.hasPassword && verdict.key === 'none') {
    throw new NotCopied('key-missing');
  }
  return verdict;
}

/**
 * A clear key beside a locked one, which our earlier edition leaves. Looked at on its own, because the
 * copy can fail for another reason before it gets there, and the person has to be warned all the same.
 */
function twoKeysIn(folder: string): { twoKeys?: true } {
  try {
    const file = path.join(appDataPath(), folder, 'config.json');
    const { key, encryptedKey, dbHasPassword } = JSON.parse(fs.readFileSync(file, 'utf8'));
    return key && encryptedKey && dbHasPassword !== true ? { twoKeys: true } : {};
  } catch (e) {
    return {};
  }
}

function syncToDisk(file: string) {
  const fd = fs.openSync(file, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** Returns whether it took the locked key although another one lies beside it. */
async function copyOne(folder: string, half: string, helpers: CopyHelpers): Promise<boolean> {
  const { version, openDatabase, askPassword, onProgress, stopped, unlock } = helpers;
  const source = path.join(appDataPath(), folder);
  checkIsPlainFolder(source);
  const before = await lookAt(source);
  const { hasPassword, key } = checkSettings(source, version, !!unlock);
  const settings = JSON.parse(await fs.promises.readFile(path.join(source, 'config.json'), 'utf8'));

  const freeSpace =
    helpers.freeSpace ??
    (async (where: string) => {
      const { bavail, bsize } = await fs.promises.statfs(where);
      return bavail * bsize;
    });
  if ((await freeSpace(path.dirname(half))) < before.size + SPARE_ROOM) {
    throw new NotCopied('no-room');
  }

  let copied = 0;
  const copyFiles = async (files: Found['files']) => {
    for (const { name, size } of files) {
      if (stopped()) {
        throw new NotCopied('stopped');
      }
      const target = path.join(half, name);
      await fs.promises.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      await fs.promises.copyFile(path.join(source, name), target, fs.constants.COPYFILE_EXCL);
      await fs.promises.chmod(target, 0o600);
      syncToDisk(target);
      copied += size;
      onProgress(folder, copied, before.size);
    }
  };
  const open = (secret: string) => {
    const answer = openDatabase(path.join(half, DATABASE), secret);
    if (answer === 'newer') {
      throw new NotCopied('newer');
    }
    if (answer === 'damaged') {
      throw new NotCopied('does-not-open');
    }
    return answer === 'opens';
  };

  // The database first, so that nobody waits for the attachments and then hears that it was for nothing
  await copyFiles(before.files.filter(({ name }) => DATABASE_FILES.includes(name)));
  const kept = Object.fromEntries(
    Object.entries(settings).filter(
      ([name]) => KNOWN_SETTINGS.has(name) && !KEY_SETTINGS.includes(name)
    )
  );
  let rescued = false;
  if (hasPassword) {
    for (let again = false; ; again = true) {
      const password = await askPassword(folder, again);
      if (password === null) {
        throw new NotCopied(stopped() ? 'stopped' : 'no-password');
      }
      if (password && open(password)) {
        break;
      }
    }
  } else if (PLAIN_KEY.test(settings.key) && open(settings.key)) {
    // In clear, as it was. Our first start locks it with our own entry, where there is a keychain.
    kept.key = settings.key;
  } else {
    const unlocked = unlock?.(folder) ?? [];
    const right = unlocked.find(open);
    if (!right) {
      const notUnlocked = key === 'locked' && !unlocked.length;
      const other = notUnlocked ? 'key-locked' : 'does-not-open';
      throw new NotCopied(key === 'both' ? 'key-damaged' : other);
    }
    kept.key = right;
    rescued = key === 'both';
  }
  await copyFiles(before.files.filter(({ name }) => name.startsWith(ATTACHMENTS)));
  const config = path.join(half, 'config.json');
  await fs.promises.writeFile(config, JSON.stringify(kept, null, '  '), { mode: 0o600 });
  syncToDisk(config);

  if (stopped()) {
    throw new NotCopied('stopped');
  }
  if (folderInUse(source) || (await lookAt(source)).marks !== before.marks) {
    throw new NotCopied('in-use');
  }
  return rescued;
}

function removeHalf(half: string) {
  try {
    fs.rmSync(half, { recursive: true, force: true });
  } catch (e) {
    console.error('could not remove a half copy, the next start tries again', e?.code);
  }
}

/**
 * Makes the copies, one after the other. Never throws. Nothing is in its place yet: `adoptCopies` does
 * that at the end, so that a stop on the way leaves everything as it was and the offer comes again.
 */
export async function copyEarlierAccounts(
  folders: Array<string>,
  helpers: CopyHelpers
): Promise<Array<CopyResult | ReadyCopy>> {
  const work = path.join(appDataPath(), WORK_FOLDER);
  if (folders.some(folder => folderInUse(path.join(appDataPath(), folder)))) {
    return folders.map(folder => ({ folder, outcome: 'in-use' as const, ...twoKeysIn(folder) }));
  }
  const results: Array<CopyResult | ReadyCopy> = [];
  for (const folder of folders) {
    const half = path.join(work, `half-${crypto.randomBytes(6).toString('hex')}`);
    try {
      await fs.promises.mkdir(half, { recursive: true, mode: 0o700 });
      const rescued = await copyOne(folder, half, helpers);
      results.push({ folder, half, ...(rescued ? { rescued } : {}) });
    } catch (e) {
      removeHalf(half);
      const full = e?.code === 'ENOSPC' || e?.code === 'EDQUOT';
      const refused = e?.code === 'EACCES' || e?.code === 'EPERM';
      const other = full ? 'no-room' : refused ? 'unreadable' : 'failed';
      const outcome = e instanceof NotCopied ? e.outcome : other;
      console.log(`earlier account not copied: ${outcome} ${e?.code ?? ''}`);
      results.push({ folder, outcome, ...twoKeysIn(folder) });
    }
  }
  if (!helpers.stopped()) {
    return results;
  }
  return results.map(result => {
    if ('outcome' in result) {
      return result;
    }
    removeHalf(result.half);
    return { folder: result.folder, outcome: 'stopped', ...twoKeysIn(result.folder) };
  });
}

/** Moves a copy to the place of our first account. A folder there without an account is put aside and kept. */
function moveToFirst(half: string, place: string) {
  if (!hasNoAccount(place) || folderInUse(place)) {
    throw new Error('the first account is in use');
  }
  const aside = `${place}-before-copy-${crypto.randomBytes(4).toString('hex')}`;
  const isThere = fs.existsSync(place);
  if (isThere) {
    fs.renameSync(place, aside);
  }
  try {
    fs.renameSync(half, place);
  } catch (e) {
    if (isThere) {
      fs.renameSync(aside, place);
    }
    throw e;
  }
}

/**
 * Takes the copies into use. The first one becomes our first account, so that nobody has to start
 * with an empty one; it is moved last, because the offer comes until there is an account in our folders.
 */
export function adoptCopies(copies: Array<CopyResult | ReadyCopy>): Array<CopyResult> {
  const first = copies.find(copy => 'half' in copy);
  const adopt = (copy: CopyResult | ReadyCopy): CopyResult => {
    if ('outcome' in copy) {
      return copy;
    }
    let added: string | undefined;
    try {
      if (copy === first) {
        const place = listAccounts().find(({ isDefault }) => isDefault);
        if (!place) {
          throw new Error('there is no first account');
        }
        moveToFirst(copy.half, userDataPathFor(place));
      } else {
        const account = addAccount();
        added = account.id;
        fs.renameSync(copy.half, userDataPathFor(account));
      }
      const { folder, rescued } = copy;
      return { folder, outcome: 'copied', ...(rescued ? { rescued } : {}) };
    } catch (e) {
      console.error('a copy could not be taken into use', e?.code ?? e?.name);
      if (added) {
        forgetAccount(added);
      }
      removeHalf(copy.half);
      return { folder: copy.folder, outcome: 'failed', ...twoKeysIn(copy.folder) };
    }
  };
  const others = new Map(copies.filter(copy => copy !== first).map(copy => [copy, adopt(copy)]));
  return copies.map(copy => others.get(copy) ?? adopt(copy));
}

/** Whether our folder for copying is a link: then even the offer would write where it leads. */
export function workFolderLeadsElsewhere() {
  const work = path.join(appDataPath(), WORK_FOLDER);
  return !!fs.lstatSync(work, { throwIfNoEntry: false })?.isSymbolicLink();
}

/** What a process left that was ended halfway. Only for a work folder of our own, never a link. */
export function removeWorkFolder(name: string) {
  const work = path.join(appDataPath(), name);
  try {
    if (fs.lstatSync(work).isDirectory() && !folderInUse(work)) {
      fs.rmSync(work, { recursive: true, force: true });
    }
  } catch (e) {
    if (!isAbsent(e)) {
      console.error('could not remove a half copy, the next start tries again', e?.code);
    }
  }
}

/** At each start: what a copy left that was ended halfway. */
export function removeHalfCopies() {
  removeWorkFolder(WORK_FOLDER);
}
