// real-start.mjs PROGRAM FOLDER : starts a finished program twice in a made-up home that holds a made-up folder of
// Session, on the screen that DISPLAY names, and leaves pictures and logs in FOLDER. Red when no window shows the first page, when the
// second start does not come up, when the program does not end, or when anything of Session's folder has changed.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SECONDS = 90;
const FIRST_PAGE = 'Create account';
export const pause = ms =>
  new Promise(resolve => {
    setTimeout(resolve, ms);
  });

/** Names, kind, rights, times and content of everything below a folder. */
export function digest(folder) {
  const hash = createHash('sha256');
  const names = fs.readdirSync(folder, { recursive: true }).map(String).sort();
  for (const name of ['.', ...names]) {
    const file = path.join(folder, name);
    const { mode, size, ino, mtimeMs, ctimeMs } = fs.lstatSync(file);
    hash.update([name, mode, size, ino, mtimeMs, ctimeMs, ''].join('\n'));
    if (fs.lstatSync(file).isFile()) {
      hash.update(fs.readFileSync(file));
    }
  }
  return hash.digest('hex');
}

/** The port of the program's own tools, from what it prints. */
export function portIn(text) {
  return /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(text)?.[1] ?? null;
}

/** The group and the state of a process, or null when it is gone. Only on Linux. */
function groupAndState(pid) {
  try {
    // the name of the program, in brackets, can hold anything; the state is the first field after it
    const [state, , group] = fs
      .readFileSync(`/proc/${pid}/stat`, 'utf8')
      .split(') ')
      .at(-1)
      .split(' ');
    return { state, group: Number(group) };
  } catch (e) {
    return null;
  }
}

/**
 * Whether anything of a group of processes is there. In a container nobody may collect what has ended: it stays in
 * the list as a "zombie" (Z) and can still be sent a signal, but it is not there any more.
 */
export function isThere(group) {
  try {
    process.kill(-group, 0);
  } catch (e) {
    return false;
  }
  if (process.platform !== 'linux') {
    return true;
  }
  return fs.readdirSync('/proc').some(pid => {
    const found = /^\d+$/.test(pid) && groupAndState(pid);
    return found && found.group === group && !['Z', 'X'].includes(found.state);
  });
}

/**
 * The process to end: the program itself. An AppImage starts it as a child and does not hand a signal on.
 * Its helpers have a "--type=" and end with it.
 */
function programIn(group) {
  const ours = fs.readdirSync('/proc').filter(pid => {
    try {
      // the name of the program, in brackets, can hold anything; the group is the third field after it
      const fields = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1).split(' ');
      const words = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
      return (
        Number(fields[2]) === group &&
        words[0].endsWith('session-but-better-bin') &&
        !words.some(word => word.startsWith('--type='))
      );
    } catch (e) {
      return false; // no process, or one that has just ended
    }
  });
  return ours.length ? Number(ours[0]) : group;
}

/** Asks one page of the program, and closes the line again. */
export async function ask(page, method, params = {}) {
  const line = new WebSocket(page.webSocketDebuggerUrl);
  try {
    return await new Promise((resolve, reject) => {
      const late = setTimeout(() => reject(new Error(`${method}: no answer`)), 10000);
      line.onerror = () => reject(new Error(`${method}: no line to the page`));
      line.onopen = () => line.send(JSON.stringify({ id: 1, method, params }));
      line.onmessage = ({ data }) => {
        const answer = JSON.parse(data);
        if (answer.id === 1) {
          clearTimeout(late);
          resolve(answer.result);
        }
      };
    });
  } finally {
    line.close();
  }
}

/** What a program gets that is started in a made-up home, and nothing else. */
export function environment(home) {
  return {
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_RUNTIME_DIR: path.join(home, 'run'),
    TMPDIR: path.join(home, 'tmp'),
    PATH: '/usr/bin:/bin',
    LANG: 'C.UTF-8',
    APPIMAGE_EXTRACT_AND_RUN: '1', // an AppImage is mounted otherwise, which not every machine allows
    ...(process.env.DISPLAY && { DISPLAY: process.env.DISPLAY }),
    ...(process.env.FONTCONFIG_PATH && { FONTCONFIG_PATH: process.env.FONTCONFIG_PATH }),
  };
}

export const pagesAt = async port =>
  fetch(`http://127.0.0.1:${port}/json/list`).then(
    async answer => (await answer.json()).filter(page => page.type === 'page'),
    () => []
  );

const textOf = async page => {
  const expression = 'document.title + "\\n" + (document.body?.innerText ?? "")';
  const answer = await ask(page, 'Runtime.evaluate', { expression }).catch(() => null);
  return answer?.result?.value ?? '';
};

async function start(program, home, out, name) {
  const log = path.join(out, `${name}.log`);
  const into = fs.openSync(log, 'w');
  const args = [
    '--no-sandbox', // inside a namespace of our own there is no second one
    '--ozone-platform=x11',
    '--password-store=basic',
    '--disable-gpu',
    '--remote-debugging-port=0',
    '--session-without-copy', // the offer is a window of the system, which cannot be read this way
  ];
  const child = spawn(program, args, {
    cwd: home,
    detached: true, // a group of its own, so that all of it can be found again
    stdio: ['ignore', into, into],
    env: environment(home),
  });
  let ended = null;
  const end = new Promise(resolve => {
    child.once('error', e => resolve((ended = `not started: ${e.message}`)));
    child.once('exit', (code, signal) => resolve((ended = `code ${code}, signal ${signal}`)));
  });
  const began = Date.now();
  let seen = '';
  try {
    while (Date.now() - began < SECONDS * 1000) {
      if (ended) {
        throw new Error(`${name}: ended before a window came (${ended})`);
      }
      const port = portIn(fs.readFileSync(log, 'utf8'));
      for (const page of port ? await pagesAt(port) : []) {
        seen = (await textOf(page)) || seen;
        if (seen.includes(FIRST_PAGE)) {
          const picture = await ask(page, 'Page.captureScreenshot', { format: 'png' });
          fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(picture.data, 'base64'));
          console.log(`${name}: first page after ${Date.now() - began} ms`);
          console.log(seen.replace(/^/gm, '  | '));
          return;
        }
      }
      await pause(500);
    }
    throw new Error(`${name}: no first page in ${SECONDS} s. Last text: ${JSON.stringify(seen)}`);
  } finally {
    if (child.pid) {
      if (!ended) {
        process.kill(programIn(child.pid), 'SIGTERM');
      }
      for (let i = 0; i < 80 && isThere(child.pid); i++) {
        await pause(250);
      }
      if (isThere(child.pid)) {
        process.kill(-child.pid, 'SIGKILL');
        console.error(`${name}: DID NOT END when asked to`);
        process.exitCode = 1;
      }
    }
    await end;
    fs.closeSync(into);
  }
}

async function main(program, out) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'real-start-'));
  const session = path.join(home, '.config', 'Session');
  try {
    ['run', 'tmp', '.config/Session/sql'].forEach(name =>
      fs.mkdirSync(path.join(home, name), { recursive: true, mode: 0o700 })
    );
    fs.writeFileSync(path.join(session, 'config.json'), '{"key":"made up"}');
    fs.writeFileSync(path.join(session, 'sql', 'db.sqlite'), 'made up');
    const before = digest(session);
    await start(path.resolve(program), home, out, 'first');
    await start(path.resolve(program), home, out, 'second');
    if (digest(session) !== before) {
      throw new Error("something in Session's folder has changed");
    }
    console.log("Session's folder: not changed");
    console.log(`in .config: ${fs.readdirSync(path.join(home, '.config')).sort().join(', ')}`);
    if (!fs.existsSync(path.join(home, '.config', 'session-but-better', 'sql', 'db.sqlite'))) {
      throw new Error('there is no database in our own folder');
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv[2], process.argv[3]).catch(e => {
    console.error(`RED: ${e.message}`);
    process.exitCode = 1;
  });
}
