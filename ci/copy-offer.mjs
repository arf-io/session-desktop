// copy-offer.mjs PROGRAM FOLDER : answers the offer to copy an earlier account with "Copy", in a finished program and as
// a person does it, with the mouse. The account is made up: the program makes it, without a network, and then its folder
// gets the name of Session's, with a message and a file of it. Red when the program does not open with that same account
// after the copy, does not show the message, or has lost its file, or when anything of Session's folder has changed. Pictures of the whole screen lie in FOLDER.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { click, FILE, madeUpHome, MESSAGE, until, windows } from './made-up-home.mjs';
import { digest, pause } from './real-start.mjs';

async function main(program, out) {
  const made = madeUpHome(program, out, { name: 'copy-offer' });
  const { config, session, ours, picture, start, end, accountIn, messagesIn } = made;
  try {
    const { id } = await made.makeSessionsFolder();
    const before = digest(session);

    start();
    const [offer] = await until('the offer', 60, windows);
    await pause(1500);
    picture('1-offer');
    if (fs.existsSync(path.join(ours, 'sql'))) {
      throw new Error('something was copied before the answer');
    }
    click(offer, 0, 3); // Copy, Start without copying, Quit
    await until('the copy', 60, () => fs.existsSync(path.join(ours, 'config.json')));
    await pause(2000); // the small window that shows how far it is closes first
    const [result] = await until('the result', 60, windows);
    picture('2-result');
    click(result, 0, 2); // Start, Quit
    await made.showMessage(id);
    picture('3-started');
    await end();
    if (JSON.stringify(messagesIn(ours)) !== JSON.stringify([MESSAGE])) {
      throw new Error('the message is not in the copy as it was');
    }
    if (fs.readFileSync(path.join(ours, FILE), 'utf8') !== 'made up') {
      throw new Error('the file of the message is not as it was');
    }
    if (accountIn(ours).id !== id) {
      throw new Error('the copy holds another account');
    }
    console.log(
      'the program opened with the copied account, its message and its file; nobody had to sign in'
    );
    if (digest(session) !== before) {
      throw new Error("something in Session's folder has changed");
    }
    console.log("Session's folder: not changed");
    console.log(`in .config: ${fs.readdirSync(config).sort().join(', ')}`);
  } catch (e) {
    made.keepTraces();
    throw e;
  } finally {
    await made.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(path.resolve(process.argv[2]), process.argv[3]).catch(e => {
    console.error(`RED: ${e.message}`);
    process.exitCode = 1;
  });
}
