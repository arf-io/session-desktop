// share.mjs PROGRAM FOLDER UNPACKED : the shared mode in a finished program, with a real keyring of GNOME on a bus of its own.
// The mode is turned on in the menu with the mouse, after a "Cancel" that must change nothing, and turned off there at the end.
// A made-up Session, whose key lies under the lock of that keyring, is opened in place. Red when its message cannot be
// read, when Session could not open it afterwards, or when the keyring has another entry than before. Then the entry is
// taken away: now the program must refuse, change nothing, and above all make no new entry, which would not fit.
// With SHARES=20 the good case is started that many times in a row, for faults that are rare.
// UNPACKED is the folder of the unpacked deb: its Electron plays Session (as-session.cjs).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  click,
  clickAt,
  coloursOnScreen,
  everyWindow,
  FILE,
  focus,
  isProgram,
  madeUpHome,
  MESSAGE,
  processesOf,
  putAside,
  SHARED,
  until,
  windows,
} from './made-up-home.mjs';
import { madeUpKeyring, STORE } from './made-up-keyring.mjs';
import { digest, pause } from './real-start.mjs';

async function main(program, out, unpacked) {
  const how = { store: 'basic', env: {} }; // the account is made before there is a keyring
  const made = madeUpHome(program, out, { name: 'share', how });
  const { home, config, session, ours, picture, start, end, messagesIn } = made;
  const keyring = madeUpKeyring(home, out);
  const { other, others, bus, call, entries } = keyring;
  const asSession = (what, key = '') => {
    const folder = path.resolve('release/as-session');
    if (!fs.existsSync(folder)) {
      execFileSync('cp', ['-al', unpacked, folder]);
      fs.rmSync(path.join(folder, 'resources', 'app.asar'));
      fs.mkdirSync(path.join(folder, 'resources', 'app'));
      fs.copyFileSync('ci/as-session.cjs', path.join(folder, 'resources', 'app', 'main.cjs'));
      const about = JSON.stringify({ name: 'as-session', version: '1.0.0', main: 'main.cjs' });
      fs.writeFileSync(path.join(folder, 'resources', 'app', 'package.json'), about);
    }
    const args = [
      '--no-sandbox',
      '--ozone-platform=x11',
      '--disable-gpu',
      `--password-store=${STORE}`,
    ];
    const words = [what, path.join(session, 'config.json'), path.join(other, 'scratch')];
    const { status, stdout } = spawnSync(
      path.join(folder, 'session-but-better-bin'),
      [...args, ...words],
      {
        encoding: 'utf8',
        timeout: 40000,
        env: { ...others, DBUS_SESSION_BUS_ADDRESS: bus, KEY: key },
      }
    );
    const said = stdout.split('\n').filter(line => line.startsWith('as Session'));
    console.log(said.join('\n'));
    if (status !== 0) {
      throw new Error('Session could not use its key');
    }
  };
  const isOn = () => {
    const file = path.join(config, 'session-but-better-accounts.json');
    const { accounts = [] } = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    return accounts.some(({ id }) => id === 'shared-with-session');
  };
  /** Starts our own account, in which nobody is yet: it offers to copy Session's each time, and that is turned down. */
  const startEmpty = async title => {
    start();
    const [offer] = await until('the offer to copy', 60, windows);
    await pause(1500);
    picture(title);
    click(offer, 1, 3); // Copy, Start without copying, Quit
    await made.shown('create-account-button');
    await pause(2000);
  };
  /** Opens the menu "File", takes its first entry, and gives the window with the question. */
  const askInMenu = async title => {
    const before = windows();
    const [main] = before;
    focus(main);
    const all = everyWindow();
    let clicks = 0;
    await until('the menu', 20, async () => {
      clickAt(main, 20, 12);
      clicks++;
      await pause(1000);
      return everyWindow().some(window => !all.includes(window));
    });
    const menu = everyWindow().filter(window => !all.includes(window));
    console.log(`${title}: the menu was open after ${clicks} click(s)`);
    picture(`${title}-menu`);
    clickAt(main, 60, 42);
    const isNew = window => !before.includes(window) && !menu.includes(window);
    const question = await until('the question', 20, () => windows()?.find(isNew));
    await pause(1000);
    picture(`${title}-question`);
    return question;
  };
  /** Whether a program of ours has the database of Session open. */
  const hasSessionOpen = () =>
    processesOf(home)
      .filter(isProgram)
      .some(pid => {
        const files = `/proc/${pid}/fd`;
        return fs.readdirSync(files).some(each => {
          try {
            return (
              fs.readlinkSync(path.join(files, each)) === path.join(session, 'sql', 'db.sqlite')
            );
          } catch (e) {
            return false; // closed meanwhile
          }
        });
      });
  const settings = () => JSON.parse(fs.readFileSync(path.join(session, 'config.json'), 'utf8'));
  try {
    await keyring.start();

    const { key, id } = await made.makeSessionsFolder();
    how.env.DBUS_SESSION_BUS_ADDRESS = bus;
    how.store = STORE;
    asSession('lock');
    const locked = settings();
    const entry = JSON.stringify(entries());
    if (entries()[0].length !== 1 || entries()[1].length !== 0 || locked.key) {
      throw new Error('the made-up Session is not as a real one');
    }
    const untouched = digest(session);
    await startEmpty('0-offer');
    click(await askInMenu('0-cancel'), 1, 2); // Share, Cancel
    await pause(2000);
    if (isOn() || digest(session) !== untouched) {
      throw new Error('"Cancel" has changed something');
    }
    const alone = windows();
    click(await askInMenu('0-share'), 0, 2);
    await until("Session's messages in a window of their own", 60, () => {
      const another = windows()?.some(window => !alone.includes(window));
      return isOn() && another && hasSessionOpen();
    });
    // without a port nobody can ask that window what it shows, but it is the only one on the screen
    putAside(alone[0]);
    await until('something in that window', 60, () => coloursOnScreen() > 400).catch(e => {
      picture('0-shared-from-the-menu');
      throw new Error(`${e.message}, only ${coloursOnScreen()} colours`);
    });
    await pause(3000);
    picture('0-shared-from-the-menu');
    console.log(`${coloursOnScreen()} colours on the screen`);
    await end();
    console.log('turned on in the menu, it opened the account of Session in a window of its own');

    const times = Number(process.env.SHARES || 1);
    let slowest = 0;
    for (let i = 1; i < times; i++) {
      const began = Date.now();
      start(SHARED);
      await made.showMessage(id).catch(e => {
        throw new Error(`shared start ${i} of ${times}: ${e.message}`);
      });
      slowest = Math.max(slowest, Date.now() - began);
      await end();
    }
    if (times > 1) {
      console.log(`${times - 1} shared starts before this one, the slowest took ${slowest} ms`);
    }
    start(SHARED);
    await made.showMessage(id);
    picture('1-shared');
    if (!fs.readdirSync(session).includes('SingletonLock')) {
      throw new Error("it is not Session's own folder that is open");
    }
    await end();
    if (JSON.stringify(entries()) !== entry) {
      throw new Error('the keyring has changed');
    }
    const after = settings();
    if (after.key || after.encryptedKey !== locked.encryptedKey) {
      throw new Error("Session's key is not as it was");
    }
    asSession('opens', key);
    if (JSON.stringify(messagesIn(session, key)) !== JSON.stringify([MESSAGE])) {
      throw new Error('the message is not as it was');
    }
    if (fs.readFileSync(path.join(session, FILE), 'utf8') !== 'made up') {
      throw new Error('the file of the message is not as it was');
    }
    if (fs.existsSync(path.join(ours, FILE))) {
      throw new Error('something was copied into our own folder');
    }
    console.log(
      "the message was read in Session's own folder, and Session still has its key, its message and its file"
    );

    call(entries()[0][0], 'org.freedesktop.Secret.Item', 'Delete');
    const before = digest(session);
    start(SHARED);
    const [refusal] = await until('the refusal', 60, windows);
    await pause(1500);
    picture('2-refused');
    click(refusal, 0, 1);
    await until('the end after the refusal', 20, () => !processesOf(home).length);
    if (entries().flat().length) {
      throw new Error('IT MADE A NEW ENTRY, and Session would lose its key');
    }
    if (digest(session) !== before) {
      throw new Error("something in Session's folder has changed after the refusal");
    }
    console.log('without the entry it refused, changed nothing and made no entry');

    // that it offers the copy again says that our own account still has nobody in it
    await startEmpty('3-offer');
    click(await askInMenu('3-stop'), 0, 2); // Stop sharing, Cancel
    await until('the end of the sharing', 10, () => !isOn());
    await end();
    if (digest(session) !== before) {
      throw new Error("something in Session's folder has changed when it was turned off");
    }
    console.log("turned off in the menu, and Session's folder is as it was");
  } catch (e) {
    made.keepTraces();
    throw e;
  } finally {
    await made.close();
    await keyring.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [program, out, unpacked] = process.argv.slice(2);
  await main(path.resolve(program), out, path.resolve(unpacked)).catch(e => {
    console.error(`RED: ${e.message}`);
    process.exitCode = 1;
  });
}
