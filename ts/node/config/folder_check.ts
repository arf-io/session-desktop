import fs from 'fs';
import path from 'path';

import { gt, valid } from 'semver';

import { KEY_SETTINGS } from '../database_key';

/**
 * Looks at a data folder before anything of this program touches it, and says whether it may be
 * opened. It only reads. It must run before `app.setPath('userData')`, the single instance lock, the
 * crash reporter and the configs, because all of those write.
 *
 * Why it exists: our edition 1.18.5-better.1 opened a folder that Session 1.19 had written. Session
 * had locked the database key in the keychain, our edition found no key it knew, took that for a
 * first start and stored a new one; Session then locked that wrong key over the right one. The
 * version of the database does not show this, it is the same in both. What lies in the folder does.
 *
 * When in doubt the answer is a refusal: that costs somebody a start, the other costs messages.
 */

/** `own`: a folder only this program uses. `shared`: Session's folder, opened because the person asked. */
export type FolderMode = 'own' | 'shared';

export type KeyState = 'none' | 'clear' | 'locked' | 'both';

export type FolderRefusal =
  | 'folder-unreadable'
  | 'folder-of-another-program'
  | 'leads-elsewhere'
  | 'settings-unreadable'
  | 'settings-unknown'
  | 'written-by-newer'
  | 'database-not-found'
  | 'key-missing'
  | 'key-not-readable'
  | 'key-unclear';

export type FolderVerdict =
  | { ok: true; databaseExists: boolean; hasPassword: boolean; key: KeyState }
  | { ok: false; refusal: FolderRefusal; detail: string };

export type FolderCheckOptions = {
  mode: FolderMode;
  /** the version of this program */
  version: string;
  /** `own` only: folders of other programs, which ours must not turn out to be, or to lie in */
  foreignFolders?: Array<string>;
  /** The folder is only read, to be copied. Then a second name of its database does no harm. */
  onlyToCopy?: boolean;
  /**
   * `shared` only: whether the locked key can be read. It has to find out without writing into the
   * folder. Without it a locked key counts as not readable.
   */
  canReadLockedKey?: (lockedKey: string) => boolean;
};

const SETTINGS_FILE = 'config.json';
/** Written by us, and only into a folder of our own: Session records no version outside its database. */
export const WRITTEN_BY_FILE = 'written-by.json';

/**
 * Every name that Session or our edition has ever stored in `config.json`. A name that is not here
 * was put there by a program that knows something we don't. `folder_check_test.ts` fails when the
 * code starts to use a name that is missing here.
 */
export const KNOWN_SETTINGS: ReadonlySet<string> = new Set([
  ...KEY_SETTINGS,
  'dbHasPassword',
  'autoUpdate',
  'callMediaPermissions',
  'mediaPermissions',
  'opengroupPruning',
  'startInTray',
  // no longer used, but still there in folders of long ago
  'autoStart',
  'passHash',
  'passwordSet',
  'window',
]);

class Refused extends Error {
  constructor(
    public readonly refusal: FolderRefusal,
    detail: string
  ) {
    super(detail);
  }
}

function isAbsent(e: any) {
  return e?.code === 'ENOENT';
}

/** The object in a JSON file, or null when there is no such file. */
function readJsonObject(file: string): Record<string, unknown> | null {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (isAbsent(e)) {
      return null;
    }
    throw new Refused('settings-unreadable', `${path.basename(file)} cannot be read (${e?.code})`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    // not the parser's message: it can quote the text, and the text can hold the key
    throw new Refused('settings-unreadable', `${path.basename(file)} is damaged`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Refused('settings-unreadable', `${path.basename(file)} is damaged`);
  }
  return parsed as Record<string, unknown>;
}

function namesIn(folder: string): Array<string> {
  try {
    return fs.readdirSync(folder);
  } catch (e) {
    if (isAbsent(e)) {
      return [];
    }
    throw new Refused(
      'folder-unreadable',
      `${path.basename(folder)} cannot be listed (${e?.code})`
    );
  }
}

/** The real place of a path, also when its last parts do not exist yet. */
function realPlace(target: string): string {
  try {
    return fs.realpathSync.native(target);
  } catch (e) {
    const parent = path.dirname(target);
    if (!isAbsent(e) || parent === target) {
      throw new Refused('folder-unreadable', `the folder cannot be found out (${e?.code})`);
    }
    return path.join(realPlace(parent), path.basename(target));
  }
}

/** `C` is `c` on Windows and usually on macOS. Taking two names for one only ever refuses more. */
function comparable(target: string) {
  return realPlace(target).toLowerCase();
}

function isSameOrInside(folder: string, other: string) {
  const relative = path.relative(comparable(other), comparable(folder));
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

/**
 * What this program writes into, or deletes as a whole. A start removes attachments that the database
 * does not name, and "Clear Device" removes all of them: through a link that would be somebody else's.
 */
const OURS_TO_CHANGE = [SETTINGS_FILE, 'ephemeral.json', 'attachments.noindex', 'sql'];
const DATABASE_FILES = ['db.sqlite', 'db.sqlite-wal', 'db.sqlite-shm', 'db.sqlite-journal'].map(
  name => path.join('sql', name)
);

function checkNothingLeadsElsewhere(folder: string) {
  // `sql` before what lies in it
  [...OURS_TO_CHANGE, ...DATABASE_FILES].forEach(name => {
    let info: fs.Stats;
    try {
      info = fs.lstatSync(path.join(folder, name));
    } catch (e) {
      if (isAbsent(e)) {
        return;
      }
      throw new Refused('folder-unreadable', `${name} cannot be looked at (${e?.code})`);
    }
    if (info.isSymbolicLink()) {
      throw new Refused('leads-elsewhere', `${name} is a link`);
    }
    if (DATABASE_FILES.includes(name) && info.nlink > 1) {
      throw new Refused('leads-elsewhere', `${name} has a second name elsewhere`);
    }
  });
}

function isFilled(value: unknown) {
  return value !== undefined && value !== null && value !== '';
}

function keyStateOf(settings: Record<string, unknown>): KeyState {
  const clear = isFilled(settings.key);
  const locked = isFilled(settings.encryptedKey);
  if (clear && locked) {
    return 'both';
  }
  if (clear) {
    return 'clear';
  }
  return locked ? 'locked' : 'none';
}

function checkWrittenBy(folder: string, version: string) {
  const record = readJsonObject(path.join(folder, WRITTEN_BY_FILE));
  if (!record) {
    return;
  }
  const writtenBy = record.version;
  if (typeof writtenBy !== 'string' || !valid(writtenBy) || !valid(version)) {
    throw new Refused('settings-unreadable', `${WRITTEN_BY_FILE} is damaged`);
  }
  if (gt(writtenBy, version)) {
    throw new Refused('written-by-newer', `written by ${writtenBy}, this is ${version}`);
  }
}

/**
 * In Session's folder the key has to be readable before anything is written. In a folder of our own
 * this is left to Session's code (`database_key.ts`): it never makes a new key where a database or a
 * locked key is, and it offers a retry, the password or a backup, which a refusal here would hide.
 */
function checkKeyOfSharedFolder(
  settings: Record<string, unknown>,
  { hasPassword, key }: { hasPassword: boolean; key: KeyState },
  canReadLockedKey: FolderCheckOptions['canReadLockedKey']
) {
  if (key === 'both' || (hasPassword && key !== 'none')) {
    throw new Refused('key-unclear', 'more than one thing could be the key');
  }
  if (hasPassword) {
    return;
  }
  if (key === 'none') {
    throw new Refused('key-missing', 'there is a database, but no key for it');
  }
  if (key === 'locked') {
    const locked = settings.encryptedKey;
    let readable = false;
    try {
      readable = typeof locked === 'string' && !!canReadLockedKey && canReadLockedKey(locked);
    } catch (e) {
      readable = false;
    }
    if (!readable) {
      throw new Refused('key-not-readable', 'the key is locked and cannot be read');
    }
  }
}

function check(folder: string, options: FolderCheckOptions): FolderVerdict {
  const { mode, version, foreignFolders = [], canReadLockedKey } = options;

  if (mode === 'own' && foreignFolders.some(foreign => isSameOrInside(folder, foreign))) {
    throw new Refused('folder-of-another-program', 'this folder belongs to another program');
  }

  namesIn(folder); // refuses a folder that is there but cannot be listed
  if (mode === 'own' && !options.onlyToCopy) {
    checkNothingLeadsElsewhere(folder);
  }
  checkWrittenBy(folder, version);

  const settings = readJsonObject(path.join(folder, SETTINGS_FILE)) ?? {};
  // the number and not the names: a name we don't know may say something it should not
  const unknown = Object.keys(settings).filter(name => !KNOWN_SETTINGS.has(name));
  if (unknown.length) {
    throw new Refused(
      'settings-unknown',
      `${unknown.length} setting(s) this version does not know`
    );
  }
  if (isFilled(settings.dbHasPassword) && typeof settings.dbHasPassword !== 'boolean') {
    throw new Refused('settings-unknown', 'a setting has a value this version does not know');
  }

  const key = keyStateOf(settings);
  const hasPassword = settings.dbHasPassword === true;
  const inDatabaseFolder = namesIn(path.join(folder, 'sql'));
  const databaseExists = inDatabaseFolder.includes('db.sqlite');

  if (!databaseExists) {
    // Something else is where the database should be: it may have moved to a name we don't know.
    if (inDatabaseFolder.length) {
      throw new Refused('database-not-found', 'there is data, but not the database we know');
    }
    // In a folder of our own a first start that was cut short leaves a key and no database.
    if (mode === 'shared') {
      throw new Refused('database-not-found', 'there is no database');
    }
  } else if (mode === 'shared') {
    checkKeyOfSharedFolder(settings, { hasPassword, key }, canReadLockedKey);
  }

  return { ok: true, databaseExists, hasPassword, key };
}

/** Never throws, never writes. */
export function checkDataFolder(folder: string, options: FolderCheckOptions): FolderVerdict {
  try {
    return check(folder, options);
  } catch (e) {
    if (e instanceof Refused) {
      return { ok: false, refusal: e.refusal, detail: e.message };
    }
    return { ok: false, refusal: 'folder-unreadable', detail: `unexpected: ${e?.code ?? e?.name}` };
  }
}

const NOTHING_CHANGED = 'Nothing was changed.';

/** What the person reads. `appName` is the name of this program. */
export function explainRefusal(refusal: FolderRefusal, appName: string): string {
  switch (refusal) {
    case 'written-by-newer':
      return `Your messages were last opened with a newer version of ${appName}. Please install that version or a later one. ${NOTHING_CHANGED}`;
    case 'settings-unknown':
      return `These messages were saved by a program that is newer than this version of ${appName}. Please look for a newer version of ${appName}. ${NOTHING_CHANGED}`;
    case 'folder-of-another-program':
      return `The folder of ${appName} leads to the folder of another program, so ${appName} does not open it. ${NOTHING_CHANGED}`;
    case 'leads-elsewhere':
      return `Something in the folders of ${appName} leads to another place: a link, or a file that has a second name elsewhere. ${appName} could change or delete what lies there, so it does not start. Please put a copy in its place, or remove the link. ${NOTHING_CHANGED}`;
    case 'settings-unreadable':
    case 'folder-unreadable':
      return `${appName} cannot read the files in its folder. They may be damaged, or you may not have permission to read them. ${NOTHING_CHANGED}`;
    case 'database-not-found':
      return `${appName} did not find messages in the place where it looks for them. ${NOTHING_CHANGED}`;
    case 'key-missing':
    case 'key-not-readable':
    case 'key-unclear':
    default:
      return `${appName} cannot read the key to these messages, so it does not open them. Please open them with the program you used last. ${NOTHING_CHANGED}`;
  }
}
