// end-often.mjs FOLDER TIMES PROGRAM : starts the program in the background TIMES times, each time in a new made-up home, and
// asks it to end a moment after it has made its window, each time a little later. AT_ONCE (4) run side by side. A computer
// that is shut down does the same. With VANISH=1 the folder of the program is deleted at that moment, as an AppImage without
// FUSE does it to the other accounts when the first one ends. Red when one takes longer than SECONDS (12); then its page is asked what it is doing.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { isProgram } from './made-up-home.mjs';
import { ask, environment, pause } from './real-start.mjs';
import { reportsIn } from './start-often.mjs';

const SECONDS = Number(process.env.SECONDS ?? 12);
const STEP = 40;

/** One process, and not only its remains. */
const isAlive = pid => {
  try {
    return !/^[ZX]/.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1));
  } catch (e) {
    return false;
  }
};

/** Only the program of this home: others run beside it, and `processesOf` gives those too. */
const programIn = home =>
  fs
    .readdirSync('/proc')
    .filter(name => /^\d+$/.test(name))
    .filter(pid => {
      try {
        const words = fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0');
        return words.includes(`HOME=${home}`) && isProgram(pid);
      } catch (e) {
        return false; // no longer there
      }
    });

async function pagesNow(port) {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/json`, {
      signal: AbortSignal.timeout(3000),
    });
    return await answer.json();
  } catch (e) {
    return [{ type: 'none', url: e.message }];
  }
}

async function whatItDoes(port) {
  const told = [];
  for (const page of await pagesNow(port)) {
    told.push(`${page.type} ${page.url.slice(-60)}`);
    if (page.webSocketDebuggerUrl) {
      const expression = `JSON.stringify({ state: document.readyState, shutdown: typeof window.Events?.shutdown, scripts: performance.getEntriesByType('resource').length })`;
      const answer = await Promise.race([
        ask(page, 'Runtime.evaluate', { expression }).catch(e => ({ failed: e.message })),
        pause(5000).then(() => 'the page does not answer'),
      ]);
      told.push(`  ${JSON.stringify(answer?.result?.value ?? answer)}`);
    }
  }
  return told.join('\n');
}

async function once(original, out, i, port) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'end-often-'));
  ['run', 'tmp', '.config'].forEach(name => fs.mkdirSync(path.join(home, name), { mode: 0o700 }));
  let program = original;
  let folder;
  if (process.env.VANISH) {
    // hard links: the same files under a second name, at once and without room
    folder = path.resolve('release', `vanish-${i}`);
    execFileSync('cp', ['-al', path.dirname(original), folder]);
    program = path.join(folder, path.basename(original));
  }
  const log = path.join(home, 'log');
  const into = fs.openSync(log, 'w');
  const text = () => fs.readFileSync(log, 'utf8');
  const args = ['--no-sandbox', '--ozone-platform=x11', '--password-store=basic', '--disable-gpu'];
  const child = spawn(
    program,
    [...args, `--remote-debugging-port=${port}`, '--profile=default', '--session-background'],
    {
      cwd: home,
      stdio: ['ignore', into, into],
      env: environment(home),
    }
  );
  let ended = '';
  child.once('exit', (code, signal) => {
    ended = `it has ended: code ${code}, signal ${signal}`;
  });
  child.once('error', e => console.log(`not started: ${e.message}`));
  for (let n = 0; n < 1200 && !text().includes('Initializing BrowserWindow'); n++) {
    await pause(50);
  }
  const after = (i % 20) * STEP;
  await pause(after);
  // it is looked for until it is there: right after its start it can have another name for a moment
  let main = [];
  for (let n = 0; n < 40 && !main.length; n++) {
    main = programIn(home);
    await pause(main.length ? 0 : 50);
  }
  const began = Date.now();
  main.forEach(pid => process.kill(pid, 'SIGTERM'));
  if (folder) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
  while (main.some(isAlive) && Date.now() - began < SECONDS * 1000) {
    await pause(50);
  }
  const took = Date.now() - began;
  const hung = !main.length || main.some(isAlive);
  if (hung) {
    process.exitCode = 1;
    console.log(
      `RED ${i}: asked ${after} ms after its window (${main.length} processes), still there after ${took} ms`
    );
    if (main.length) {
      console.log(await whatItDoes(port));
    } else {
      const reports = reportsIn(home);
      const window = text().includes('Initializing BrowserWindow');
      console.log(
        `${ended || 'it has not ended'}; window: ${window}; crash reports: ${reports.length}`
      );
      console.log(text().slice(-1500));
      reports.forEach((report, n) =>
        fs.copyFileSync(path.join(home, report), path.join(out, `end-${i}-${n}.dmp`))
      );
    }
    fs.copyFileSync(log, path.join(out, `end-${i}.log`));
    main.filter(isAlive).forEach(pid => process.kill(pid, 'SIGKILL'));
    await pause(1000);
  }
  fs.closeSync(into);
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return { after, took, hung };
}

const [out, times, program] = process.argv.slice(2);
const results = [];
let begun = 0;
await Promise.all(
  Array.from({ length: Number(process.env.AT_ONCE ?? 4) }, async (_, worker) => {
    while (begun < Number(times)) {
      begun += 1;
      results.push(await once(path.resolve(program), out, begun, 9400 + worker));
    }
  })
);
const slow = results.filter(({ hung }) => hung);
console.log(
  `${results.length} ends, ${slow.length} hung (${slow.map(({ after }) => after).join()}), the slowest other took ${Math.max(0, ...results.filter(({ hung }) => !hung).map(({ took }) => took))} ms`
);
