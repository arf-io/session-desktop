/* eslint-disable no-console */
import childProcess from 'child_process';

import { SESSIONS_NAME } from '../../shared/identity';

/**
 * Whether the keychain of this computer holds Session's entry, asked without Electron: that makes a new
 * entry when it asks for one that is missing. The answer names entries and never holds a secret.
 *
 * Electron (`key_storage_libsecret.cc`) searches by the attribute `application` alone, so this does too.
 * Compared for 40.0.0 and 45.7.0: the same lines. Chromium itself has dropped them, and Electron 45 keeps
 * them with its patch `revert_oscrypt_remove_sync_backend`. Its new asynchronous calls and its encryption
 * of cookies ask in another way and can make an entry, so neither is used here. `SearchItems` of the Secret Service opens no window and changes nothing:
 * https://specifications.freedesktop.org/secret-service/latest/
 */

export type EntryRefusal =
  | 'entry-missing'
  | 'entry-several'
  | 'entry-locked'
  | 'no-look-tool'
  | 'keyring-silent'
  | 'keyring-unclear';

/** Part of systemd. With its full path: nothing that lies elsewhere under this name is started. */
const TOOL = '/usr/bin/busctl';
const SERVICE_SECONDS = 5;
/** For the tool as a whole, should its own limit not hold. */
const TOOL_MILLISECONDS = 8000;
/**
 * A keyring that was there all the time was silent now and then (seen 25 December 2026, cause not known).
 * So a failure that came at once is asked about again. One that took its time is not: the person waits.
 */
const LOOKS = 3;
const PAUSE_MILLISECONDS = 250;
const AT_ONCE_MILLISECONDS = 2000;

const QUESTION = [
  '--user',
  '--json=short',
  `--timeout=${SERVICE_SECONDS}`,
  // a keyring that does not run is not started for this
  '--auto-start=no',
  'call',
  'org.freedesktop.secrets',
  '/org/freedesktop/secrets',
  'org.freedesktop.Secret.Service',
  'SearchItems',
  'a{ss}',
  '1',
  'application',
  SESSIONS_NAME,
];

function isListOfPaths(value: unknown): value is Array<string> {
  return Array.isArray(value) && value.every(v => typeof v === 'string' && v.startsWith('/'));
}

/** `{"type":"aoao","data":[[unlocked entries],[locked entries]]}`, or null for anything else. */
function readAnswer(text: string) {
  try {
    const answer = JSON.parse(text);
    const [unlocked, locked, ...rest] = answer.data;
    if (
      answer.type === 'aoao' &&
      isListOfPaths(unlocked) &&
      isListOfPaths(locked) &&
      rest.length === 0
    ) {
      return { unlocked: unlocked.length, locked: locked.length };
    }
  } catch (e) {
    // not the form that is expected
  }
  return null;
}

/** The tool's answer, or why there is none. It only reads, so it may be asked more than once. */
function askTool(): { answer: string } | { refusal: EntryRefusal } {
  const { DBUS_SESSION_BUS_ADDRESS, XDG_RUNTIME_DIR } = process.env;
  for (let look = 1; ; look++) {
    const began = Date.now();
    const { status, signal, stdout, stderr, error } = childProcess.spawnSync(TOOL, QUESTION, {
      encoding: 'utf8',
      // not our own environment: an AppImage points to its own libraries there
      env: { DBUS_SESSION_BUS_ADDRESS, XDG_RUNTIME_DIR, LANG: 'C' },
      killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: TOOL_MILLISECONDS,
    });
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT') {
      return { refusal: 'no-look-tool' };
    }
    if (!error && status === 0) {
      return { answer: stdout };
    }
    const took = Date.now() - began;
    const said = (stderr ?? '').trim().slice(0, 200);
    console.error(
      `the keyring did not answer, look ${look}: status ${status}, signal ${signal ?? 'none'}, error ${code ?? 'none'}, ${took} ms: ${said}`
    );
    if (look === LOOKS || code === 'ETIMEDOUT' || took >= AT_ONCE_MILLISECONDS) {
      return { refusal: 'keyring-silent' };
    }
    // there is no window yet that could stand still
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MILLISECONDS);
  }
}

/** Part of macOS. Without `-g` and `-w` it shows no secret, so the Mac asks the person nothing. */
const MAC_TOOL = '/usr/bin/security';
/** errSecItemNotFound, as the tool gives it back */
const MAC_NOT_FOUND = 44;

/**
 * The same for the Mac. Chromium makes a new entry only when it finds none (`keychain_password_mac.mm`); a
 * person who says no gets no new one. So it is enough to know that there is one.
 */
export function whyNotAskMacKeychain(): EntryRefusal | null {
  const { status, error } = childProcess.spawnSync(
    MAC_TOOL,
    ['find-generic-password', '-s', `${SESSIONS_NAME} Safe Storage`, '-a', SESSIONS_NAME],
    {
      env: { HOME: process.env.HOME, LANG: 'C' },
      killSignal: 'SIGKILL',
      stdio: 'ignore',
      timeout: TOOL_MILLISECONDS,
    }
  );
  if (!error && status === 0) {
    return null;
  }
  return !error && status === MAC_NOT_FOUND ? 'entry-missing' : 'keyring-silent';
}

/** Null when there is exactly one entry and it is not locked. Only then may Electron be asked. */
export function whyNotAskKeyring(): EntryRefusal | null {
  if (process.env.SECRET_SERVICE_BUS_NAME) {
    // libsecret, and so Electron, would ask that service and not the one that is asked here
    return 'keyring-unclear';
  }
  const asked = askTool();
  if ('refusal' in asked) {
    return asked.refusal;
  }
  const found = readAnswer(asked.answer);
  if (!found) {
    return 'keyring-unclear';
  }
  if (found.unlocked + found.locked > 1) {
    return 'entry-several';
  }
  if (found.locked) {
    return 'entry-locked';
  }
  return found.unlocked ? null : 'entry-missing';
}
