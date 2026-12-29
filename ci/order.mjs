// order.mjs OURS FOLDER OFFICIAL OLD : the published programs themselves, one after the other, with one made-up account, a real
// keyring of GNOME and no network.
//   OLD (1.18.5-better.1) makes the account, OFFICIAL (Session 1.19.2) locks its key, OLD writes a wrong one beside it,
//   OURS is asked to copy and to unlock, OFFICIAL starts once more, OURS starts once more.
// Red when the message is not to be read in ours each time, or when ours has changed anything in Session's folder.
// The published programs may crash as they start: they are on Electron 40, which does that now and then on Linux. Each has
// three attempts, and a crash is told. Ours has one.
// It is red too when the old edition does no harm here: then this shows nothing.
import fs from 'node:fs';
import path from 'node:path';

import { click, madeUpHome, until, windows } from './made-up-home.mjs';
import { madeUpKeyring, STORE } from './made-up-keyring.mjs';
import { digest, pause } from './real-start.mjs';
import { reportsIn } from './start-often.mjs';

async function main(program, out, official, old) {
  const how = { store: STORE, env: {} };
  const made = madeUpHome(program, out, { name: 'order', how });
  const { home, session, ours, picture, start, startProgram, end, kill } = made;
  const keyring = madeUpKeyring(home, out);
  const settings = (folder = session) =>
    JSON.parse(fs.readFileSync(path.join(folder, 'config.json'), 'utf8'));
  const state = () => {
    const { key, encryptedKey } = settings();
    return `${key ? 'one key in clear' : 'none in clear'}, ${encryptedKey ? 'one locked' : 'none locked'}`;
  };
  const startPublished = async which => {
    for (let attempt = 1; ; attempt++) {
      const before = reportsIn(home).length;
      startProgram(which);
      const crashed = () => reportsIn(home).length > before;
      await until('a window or a crash', 90, () => crashed() || windows());
      await pause(1000);
      if (!crashed()) {
        return;
      }
      console.log(
        `${which === old ? 'the old edition' : 'Session'} crashed as it started, attempt ${attempt}`
      );
      await kill();
      must(attempt < 3, 'a published program does not start here');
    }
  };
  const must = (right, what) => {
    if (!right) {
      throw new Error(what);
    }
  };
  try {
    ['run', 'tmp', '.config'].forEach(each => fs.mkdirSync(path.join(home, each), { mode: 0o700 }));
    await keyring.start();
    how.env.DBUS_SESSION_BUS_ADDRESS = keyring.bus;

    await startPublished(old);
    await made.makeAccount();
    await end();
    const { id } = made.accountIn(session);
    made.writeMessage(session, id);
    console.log(`1. the old edition made an account: ${state()}`);

    await startPublished(official);
    await made.showMessage(id);
    picture('2-official');
    await end();
    console.log(`2. Session 1.19.2 shows the message: ${state()}`);
    const locked = settings().encryptedKey;
    must(locked && !settings().key, 'Session has not locked its key');

    await startPublished(old);
    await until('the wrong key', 60, () => settings().key);
    await pause(4000);
    picture('3-old-edition');
    await kill();
    console.log(`3. the old edition once more: ${state()}`);
    must(settings().encryptedKey === locked, 'the locked key is not as it was');

    const before = digest(session);
    const entry = JSON.stringify(keyring.entries());
    start();
    const next = (what, seen) =>
      until(what, 90, () => windows()?.find(window => !seen.includes(window)));
    const offer = await next('the offer', []);
    await pause(1500);
    picture('4-offer');
    click(offer, 0, 3); // Copy, Start without copying, Quit
    const question = await next('the question whether to unlock', [offer]);
    await pause(1500);
    picture('4-unlock');
    click(question, 0, 3); // Unlock and copy, Copy without unlocking, Quit
    await until('the copy', 90, () => fs.existsSync(path.join(ours, 'sql')));
    await pause(3000); // the small window that shows how far it is closes first
    const [result] = await until('the result', 60, windows);
    picture('4-result');
    click(result, 0, 2); // Start, Quit
    await made.showMessage(id);
    picture('4-rescued');
    await end();
    must(digest(session) === before, "ours has changed something in Session's folder");
    must(JSON.stringify(keyring.entries()) === entry, "ours has changed Session's entry");
    must(!settings(ours).key && settings(ours).encryptedKey, 'our own key is not locked');
    console.log("4. RESCUED: ours shows the message, and Session's folder is as it was");

    await startPublished(official);
    await until('the end of the right key', 60, () => !settings().key);
    await pause(4000);
    picture('5-official-afterwards');
    await kill();
    must(settings().encryptedKey !== locked, 'the old edition has done no harm here');
    console.log('5. Session 1.19.2 once more: IT HAS LOCKED THE WRONG KEY OVER THE RIGHT ONE');

    start();
    await made.showMessage(id);
    picture('6-ours-afterwards');
    await end();
    console.log('6. ours once more: the message is still there');
  } catch (e) {
    made.keepTraces();
    throw e;
  } finally {
    await made.close();
    await keyring.close();
  }
}

const [program, out, official, old] = process.argv.slice(2);
await main(path.resolve(program), out, path.resolve(official), path.resolve(old)).catch(e => {
  console.error(`RED: ${e.message}`);
  process.exitCode = 1;
});
