// What the orders with the published programs do alike on Windows and on a Mac: with the pages of a program, through its own
// tools, and with the files of a made-up account.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { ask, pagesAt, pause } from './real-start.mjs';

export const MESSAGE = 'Made up, and written before the order was played.';

export const settingsIn = folder => {
  try {
    return JSON.parse(fs.readFileSync(path.join(folder, 'config.json'), 'utf8'));
  } catch (e) {
    return {};
  }
};
/** Which keys are in the settings of a folder, without a key. */
export const stateOf = folder => {
  const { key, encryptedKey } = settingsIn(folder);
  return `${key ? 'one key in clear' : 'none in clear'}, ${encryptedKey ? 'one locked' : 'none locked'}`;
};

/** One message in the only account of a folder whose key is in clear. No program may run. Gives the account's id. */
export function writeMessage(session) {
  const SQL = createRequire(path.resolve('package.json'))('@signalapp/sqlcipher').default;
  const db = new SQL(path.join(session, 'sql', 'db.sqlite'));
  try {
    db.pragma(`key = "x'${settingsIn(session).key}'"`);
    const id = JSON.parse(
      db.prepare("SELECT json FROM items WHERE id = 'number_id'").get().json
    ).value.split('.')[0];
    const now = Date.now();
    const row = {
      id: '11111111-1111-4111-8111-111111111111',
      body: MESSAGE,
      conversationId: id,
      source: id,
      type: 'outgoing',
      sent: 1,
      sent_at: now,
      received_at: now,
      unread: 0,
    };
    const all = { ...row, json: JSON.stringify(row) };
    const names = Object.keys(all);
    db.prepare(
      `INSERT INTO messages (${names.join()}) VALUES (${names.map(name => `$${name}`).join()})`
    ).run(all);
    return id;
  } finally {
    db.close();
  }
}

/** `until(what, seconds, look)` waits, and is red after that. */
export function pagesOf(port, until) {
  const shown = (what, seconds = 90) =>
    until(what, seconds, async () => {
      for (const page of await pagesAt(port)) {
        const expression = `!!document.querySelector('[data-testid="${what}"]:not([disabled])')`;
        const answer = await ask(page, 'Runtime.evaluate', { expression }).catch(() => null);
        if (answer?.result?.value) {
          return page;
        }
      }
      return null;
    });
  const clickPart = async what =>
    ask(await shown(what), 'Runtime.evaluate', {
      expression: `document.querySelector('[data-testid="${what}"]').click()`,
    });

  async function showMessage(id, seconds = 90) {
    const page = await shown('leftpane-section-container', seconds);
    await pause(2000);
    const chat = JSON.stringify({ conversationKey: id, messageId: null });
    await ask(page, 'Runtime.evaluate', {
      expression: `window.openConversationWithMessages(${chat})`,
      awaitPromise: true,
    });
    await until('the message on the screen', 20, async () => {
      const expression = `document.body.innerText.includes(${JSON.stringify(MESSAGE)})`;
      return (await ask(page, 'Runtime.evaluate', { expression })).result?.value;
    });
  }

  /** With the program open on its first page. */
  async function makeAccount() {
    await shown('create-account-button');
    await pause(1500);
    await clickPart('create-account-button');
    const page = await shown('display-name-input');
    await ask(page, 'Runtime.evaluate', {
      expression: 'document.querySelector(\'[data-testid="display-name-input"]\').focus()',
    });
    await ask(page, 'Input.insertText', { text: 'Made Up' });
    await pause(500);
    await clickPart('continue-button');
    await shown('leftpane-section-container');
  }
  return { shown, clickPart, showMessage, makeAccount };
}
