// made-up-home.mjs : what the tests of the finished program need in common: a home of its own with a made-up account of
// Session in it, the program started there, its windows, its pages and its pictures. The account is made by the program
// itself, without a network.
//
// XDOTOOL is the command for the mouse, in words divided by blanks. SCREEN_FILE is what Xvfb writes with -fbdir.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

import { ask, environment, pagesAt, pause } from './real-start.mjs';
import { reportsIn } from './start-often.mjs';

const PORT = 9333; // the network is our own, so nobody else has it
const NAME = 'Made Up';
export const MESSAGE = 'Made up, and written before the copy.';
export const FILE = path.join('attachments.noindex', 'aa', 'made-up');
/** What the program is started with to open Session's folder. */
export const SHARED = '--profile=shared-with-session';
export const SIGNED_IN = 'leftpane-section-container'; // only somebody with an account sees it

/** A picture of the screen: from X's own format (XWD, 32 bits for each point) to PNG. */
export function pngFrom(xwd) {
  const field = i => xwd.readUInt32BE(i * 4);
  const [headerSize, width, height, order, bits, lineSize, colours] = [0, 4, 5, 7, 11, 12, 19].map(
    field
  );
  if (bits !== 32) {
    throw new Error(`a screen with ${bits} bits for each point is not known here`);
  }
  const from = headerSize + colours * 12;
  const [red, green, blue] = order === 0 ? [2, 1, 0] : [1, 2, 3];
  const lines = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const point = from + y * lineSize + x * 4;
      const to = y * (width * 3 + 1) + 1 + x * 3;
      lines[to] = xwd[point + red];
      lines[to + 1] = xwd[point + green];
      lines[to + 2] = xwd[point + blue];
    }
  }
  const part = (name, content) => {
    const out = Buffer.alloc(content.length + 12);
    out.writeUInt32BE(content.length, 0);
    out.write(name, 4, 'latin1');
    content.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, content.length + 8)), content.length + 8);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    part('IHDR', header),
    part('IDAT', deflateSync(lines)),
    part('IEND', Buffer.alloc(0)),
  ]);
}

/** How many colours the screen shows: an empty window has a handful, one with words in it has many. */
export function coloursOnScreen() {
  const xwd = fs.readFileSync(process.env.SCREEN_FILE);
  const seen = new Set();
  const from = xwd.readUInt32BE(0) + xwd.readUInt32BE(19 * 4) * 12;
  for (let at = from; at + 4 <= xwd.length; at += 4) {
    seen.add(xwd.readUInt32BE(at));
  }
  return seen.size;
}

/** What a process and each of its threads is doing, for one that does not end. */
function stateOf(pid) {
  const of = name => {
    try {
      return fs.readFileSync(`/proc/${pid}/${name}`, 'utf8').replaceAll('\0', ' ').trim();
    } catch (e) {
      return `(${e.code})`;
    }
  };
  const status = of('status').match(/^(Name|State|PPid|Threads|ShdPnd|SigCgt):.*$/gm) ?? [];
  const threads = fs.existsSync(`/proc/${pid}/task`) ? fs.readdirSync(`/proc/${pid}/task`) : [];
  const doing = threads.map(id => {
    const state = of(`task/${id}/stat`).split(') ').at(-1)[0];
    return `${of(`task/${id}/comm`)}:${state}:${of(`task/${id}/wchan`)}`;
  });
  return `${pid} ${status.join(' ').replaceAll('\t', '')} ${of('cmdline').slice(0, 220)}\n    ${doing.join(', ')}`;
}

/** Whether this is the program itself, and none of its helpers: those have a "--type=". */
export function isProgram(pid) {
  const words = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
  return (
    // Session, and our edition 1.18.5-better.1, are called session-desktop
    /session-but-better-bin|\/opt\/Session\/session-desktop/.test(words) &&
    // the accounts that the program starts besides, from the menu or in the background, have no port of their own
    (words.includes(`--remote-debugging-port=${PORT}`) || words.includes('--profile=')) &&
    !words.includes('--type=')
  );
}

/** The processes that were started with this home, whoever started them: the program starts itself anew. */
export function processesOf(home) {
  return fs
    .readdirSync('/proc')
    .filter(name => /^\d+$/.test(name))
    .filter(pid => {
      try {
        // after it has started itself anew its HOME is not to be read there, but its words are
        return (
          fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`HOME=${home}`) ||
          isProgram(pid)
        );
      } catch (e) {
        return false; // no longer there
      }
    })
    .map(Number);
}

export async function until(what, seconds, look) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(300)) {
    const found = await look();
    if (found) {
      return found;
    }
  }
  throw new Error(`${what}: not in ${seconds} s`);
}

function xdotool(...words) {
  const [command, ...first] = process.env.XDOTOOL.split(' ');
  return execFileSync(command, [...first, ...words], { encoding: 'utf8', timeout: 10000 });
}

/** Every window that is shown, the small ones and open menus too. */
export function everyWindow() {
  try {
    return xdotool('search', '--onlyvisible', '--name', '').split('\n').filter(Boolean);
  } catch (e) {
    if (e.status !== 1) {
      throw e; // 1 is its way to say that there is none
    }
    return [];
  }
}

/** The windows that a person sees, or null. Nobody but the program has one on this screen; the tiny ones are GTK's own. */
export function windows() {
  // 1280 is the screen itself
  const seen = everyWindow().filter(window => {
    try {
      const { width } = sizeOf(window);
      return width > 200 && width < 1280;
    } catch (e) {
      if (e.status !== 1) {
        throw e;
      }
      return false; // it was closed since it was found
    }
  });
  return seen.length ? seen : null;
}

function sizeOf(window) {
  const told = xdotool('getwindowgeometry', '--shell', window);
  const [width, height] = ['WIDTH', 'HEIGHT'].map(name =>
    Number(new RegExp(`^${name}=(\\d+)$`, 'm').exec(told)[1])
  );
  return { width, height };
}

/** Clicks one of the buttons, which lie side by side along the bottom of a window of the system, all as wide. */
export function click(window, button, buttons) {
  const { width, height } = sizeOf(window);
  clickAt(window, Math.round((width * (button + 0.5)) / buttons), height - 17);
}

/** Moves a window out of the screen, so that it is not in the way of another one. */
export function putAside(window) {
  xdotool('windowmove', '--sync', window, '1290', '910');
}

/**
 * Gives a window the keyboard, as a window manager does when a question has been answered. There is none on this
 * screen, and the menu of a window without it does not open.
 */
export function focus(window) {
  xdotool('windowfocus', '--sync', window);
}

/** Clicks a point of a window, counted from its upper left corner. */
export function clickAt(window, x, y) {
  xdotool('mousemove', '--window', window, String(x), String(y));
  xdotool('click', '1');
}

/**
 * NAME is for the folder. HOW counts anew at each start: the keychain that Electron is told to take, and what the
 * program gets in its environment besides.
 */
export function madeUpHome(program, out, { name, how = { store: 'basic', env: {} } }) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
  const config = path.join(home, '.config');
  const session = path.join(config, 'Session');
  const ours = path.join(config, 'session-but-better');
  const log = fs.openSync(path.join(out, 'program.log'), 'a');
  const picture = title =>
    fs.writeFileSync(
      path.join(out, `${title}.png`),
      pngFrom(fs.readFileSync(process.env.SCREEN_FILE))
    );
  /** Any of the programs, in this home. */
  const startProgram = (which, ...more) => {
    const args = [
      '--no-sandbox', // inside a namespace of our own there is no second one
      '--ozone-platform=x11',
      `--password-store=${how.store}`,
      '--disable-gpu',
      `--remote-debugging-port=${PORT}`,
      ...more,
    ];
    const child = spawn(which, args, {
      cwd: home,
      stdio: ['ignore', log, log],
      env: { ...environment(home), ...how.env },
    });
    child.once('error', e => console.error(`not started: ${e.message}`));
  };
  const start = (...more) => startProgram(program, ...more);
  const end = async () => {
    // each is asked once. One that is only just starting in the background, as an AppImage does that still unpacks
    // itself, is asked when it is there.
    const asked = new Map();
    const askThem = () => {
      const there = processesOf(home);
      for (const pid of there) {
        try {
          if (!asked.has(pid) && isProgram(pid)) {
            process.kill(pid, 'SIGTERM');
            asked.set(pid, Date.now());
          }
        } catch (e) {
          // ended by itself meanwhile
        }
      }
      return !there.length;
    };
    await until('the end of the program', 20, askThem).catch(e => {
      const left = processesOf(home);
      // one that hangs while it ends has no words and no HOME any more: only its children lead to it
      const parents = left.map(pid => {
        const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
        return Number(/^PPid:\s*(\d+)$/m.exec(status)[1]);
      });
      for (const pid of new Set([...left, ...parents.filter(parent => parent > 1)])) {
        const since = asked.has(pid) ? `asked ${Date.now() - asked.get(pid)} ms ago` : 'not asked';
        console.error(`left, ${since}: ${stateOf(pid)}`);
      }
      throw e;
    });
  };
  /** The page that has this part, when it is there. */
  const shown = (what, seconds = 90) =>
    until(what, seconds, async () => {
      for (const page of await pagesAt(PORT)) {
        const expression = `!!document.querySelector('[data-testid="${what}"]:not([disabled])')`;
        const answer = await ask(page, 'Runtime.evaluate', { expression }).catch(() => null);
        if (answer?.result?.value) {
          return page;
        }
      }
      return null;
    });
  const press = async what => {
    const expression = `document.querySelector('[data-testid="${what}"]').click()`;
    await ask(await shown(what), 'Runtime.evaluate', { expression });
  };
  const makeAccount = async () => {
    await shown('create-account-button');
    await pause(1000); // it empties its database first
    await press('create-account-button');
    const page = await shown('display-name-input');
    const expression = 'document.querySelector(\'[data-testid="display-name-input"]\').focus()';
    await ask(page, 'Runtime.evaluate', { expression });
    await ask(page, 'Input.insertText', { text: NAME });
    await pause(500);
    await press('continue-button');
    await shown(SIGNED_IN);
    await pause(2000);
  };
  const databaseIn = (folder, known) => {
    const SQL = createRequire(path.resolve('package.json'))('@signalapp/sqlcipher').default;
    const key = known ?? JSON.parse(fs.readFileSync(path.join(folder, 'config.json'), 'utf8')).key;
    const db = new SQL(path.join(folder, 'sql', 'db.sqlite'));
    db.pragma(`key = "x'${key}'"`);
    return { db, key };
  };
  /** Whose account it is and what it is called, from the database itself. */
  const accountIn = folder => {
    const { db, key } = databaseIn(folder);
    try {
      const found = db.prepare("SELECT json FROM items WHERE id = 'number_id'").get();
      const id = found && JSON.parse(found.json).value.split('.')[0];
      const own = id && db.prepare('SELECT * FROM conversations WHERE id = $id').get({ id });
      if (!own || !JSON.stringify(own).includes(NAME)) {
        throw new Error(`there is no account called ${NAME} in ${path.basename(folder)}`);
      }
      return { key, id };
    } finally {
      db.close();
    }
  };
  /** A message to oneself with a file, as the program stores one. */
  const writeMessage = (folder, id) => {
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
      hasAttachments: 1,
      hasFileAttachments: 1,
    };
    const file = { contentType: 'application/octet-stream', fileName: 'made-up.bin', size: 7 };
    const json = JSON.stringify({ ...row, attachments: [{ ...file, path: 'aa/made-up' }] });
    const columns = Object.keys({ ...row, json });
    const { db } = databaseIn(folder);
    try {
      const values = columns.map(name => `$${name}`).join();
      db.prepare(`INSERT INTO messages (${columns.join()}) VALUES (${values})`).run({
        ...row,
        json,
      });
    } finally {
      db.close();
    }
    fs.mkdirSync(path.dirname(path.join(folder, FILE)), { recursive: true });
    fs.writeFileSync(path.join(folder, FILE), 'made up');
  };
  const messagesIn = (folder, known) => {
    const { db } = databaseIn(folder, known);
    try {
      return db
        .prepare('SELECT body FROM messages')
        .all()
        .map(({ body }) => body);
    } finally {
      db.close();
    }
  };
  /** Makes an account and puts it where Session has its own, with a message and a file. Nothing of ours is left. */
  const makeSessionsFolder = async () => {
    ['run', 'tmp', '.config'].forEach(each => fs.mkdirSync(path.join(home, each), { mode: 0o700 }));
    start();
    await makeAccount();
    await end();
    const { key, id } = accountIn(ours);
    fs.mkdirSync(session, { mode: 0o700 });
    fs.renameSync(path.join(ours, 'sql'), path.join(session, 'sql'));
    fs.writeFileSync(path.join(session, 'config.json'), JSON.stringify({ key }));
    writeMessage(session, id);
    fs.readdirSync(config)
      .filter(each => each !== 'Session')
      .forEach(each => fs.rmSync(path.join(config, each), { recursive: true }));
    console.log('made an account and put it where Session has its own');
    return { key, id };
  };
  /** Opens the conversation, and waits until the message can be read. */
  const showMessage = async id => {
    const page = await shown(SIGNED_IN);
    await pause(1500);
    const chat = JSON.stringify({ conversationKey: id, messageId: null });
    await ask(page, 'Runtime.evaluate', {
      expression: `window.openConversationWithMessages(${chat})`,
      awaitPromise: true,
    });
    await until('the message on the screen', 20, async () => {
      const expression = `document.body.innerText.includes(${JSON.stringify(MESSAGE)})`;
      return (await ask(page, 'Runtime.evaluate', { expression })).result?.value;
    });
    await pause(1000);
  };
  /** Keeps what can tell why it went wrong. */
  const keepTraces = () => {
    try {
      picture('red');
    } catch (none) {
      console.error(`no picture: ${none.message}`);
    }
    for (const [title, folder] of Object.entries({ own: ours, session })) {
      const logs = path.join(folder, 'logs');
      const names = fs.existsSync(logs) ? fs.readdirSync(logs) : [];
      names.forEach(each =>
        fs.copyFileSync(path.join(logs, each), path.join(out, `${title}-${each}`))
      );
    }
    reportsIn(home).forEach((report, i) =>
      fs.copyFileSync(path.join(home, report), path.join(out, `crash-${i}.dmp`))
    );
  };
  /** At once, for a program that only shows an error and waits for an answer. */
  const kill = async () => {
    for (const pid of processesOf(home)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch (e) {
        // ended by itself meanwhile
      }
    }
    await pause(500);
  };
  const close = async () => {
    await kill();
    fs.closeSync(log);
    fs.rmSync(home, { recursive: true, force: true });
  };
  return {
    home,
    config,
    session,
    ours,
    picture,
    start,
    startProgram,
    end,
    kill,
    makeAccount,
    writeMessage,
    shown,
    makeSessionsFolder,
    showMessage,
    accountIn,
    messagesIn,
    keepTraces,
    close,
  };
}
