// made-up-keyring.mjs : a real keyring of GNOME on a bus of its own, for the tests of the finished programs. It is empty at
// first, open, and gone afterwards. Nothing of the person whose computer this is takes part.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { processesOf, until } from './made-up-home.mjs';
import { environment, pause } from './real-start.mjs';

export const STORE = 'gnome-libsecret';
const SECRETS = 'org.freedesktop.secrets';

export function madeUpKeyring(home, out) {
  // the bus and the keyring have a home beside the program's, so that they do not count as a part of it
  const other = `${home}-keyring`;
  const others = { ...environment(other), XDG_RUNTIME_DIR: path.join(other, 'run') };
  const bus = `unix:path=${path.join(other, 'run', 'bus')}`;
  const log = fs.openSync(path.join(out, 'keyring.log'), 'a');
  const startOther = (command, args, more = {}, words = '') => {
    const child = spawn(command, args, {
      stdio: ['pipe', log, log],
      env: { ...others, ...more },
    });
    child.once('error', e => console.error(`not started: ${e.message}`));
    child.stdin.on('error', () => undefined);
    child.stdin.end(words);
  };
  const call = (...words) => {
    const args = ['--user', '--json=short', '--timeout=5', '--auto-start=no', 'call', SECRETS];
    const { status, stdout, stderr } = spawnSync('/usr/bin/busctl', [...args, ...words], {
      encoding: 'utf8',
      env: { DBUS_SESSION_BUS_ADDRESS: bus, LANG: 'C' },
    });
    if (status !== 0) {
      throw new Error(`the keyring did not answer: ${stderr.trim()}`);
    }
    return stdout;
  };
  /** The entries of one program: those that are open, and those under lock. */
  const entries = (name = 'Session') => {
    const search = ['/org/freedesktop/secrets', 'org.freedesktop.Secret.Service', 'SearchItems'];
    for (let look = 1; ; look++) {
      try {
        return JSON.parse(call(...search, 'a{ss}', '1', 'application', name)).data;
      } catch (e) {
        // the keyring of GNOME fails for a moment now and then; the program asks three times too
        if (look === 3) {
          throw e;
        }
        console.log(`look ${look}: ${e.message}`);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
      }
    }
  };
  const start = async () => {
    ['', 'run', 'tmp', '.config'].forEach(each =>
      fs.mkdirSync(path.join(other, each), { recursive: true, mode: 0o700 })
    );
    startOther('dbus-daemon', ['--session', '--nofork', '--nopidfile', `--address=${bus}`]);
    await until('the bus', 10, () => fs.existsSync(path.join(other, 'run', 'bus')));
    const keyring = ['--foreground', '--unlock', '--components=secrets'];
    startOther('gnome-keyring-daemon', keyring, { DBUS_SESSION_BUS_ADDRESS: bus }, 'made up');
    await until('the keyring', 10, () => {
      try {
        return entries();
      } catch (e) {
        return null;
      }
    });
  };
  const close = async () => {
    for (const pid of processesOf(other)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch (e) {
        // ended by itself meanwhile
      }
    }
    fs.closeSync(log);
    await pause(300);
    fs.rmSync(other, { recursive: true, force: true });
  };
  return { other, others, bus, call, entries, start, close };
}
