// start-often.mjs FOLDER TIMES PROGRAM... : starts each program TIMES times, each time in a new made-up home, until it says
// that it is ready, AT_ONCE (4) side by side so that the machine is busy, and counts what came of it. One start in many that crashes is not seen by a single test. Logs and
// crash reports of the bad ones lie in FOLDER. Red when there is a bad one.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { environment, isThere, pause } from './real-start.mjs';

const SECONDS = 40;

/** What a start came to, from what it printed, how it ended and how many crash reports it left. */
export function verdict(text, ended, reports) {
  if (reports) {
    return 'crashed';
  }
  if (text.includes('"msg":"app ready"')) {
    return 'ready';
  }
  return ended ? `ended (${ended})` : 'silent';
}

export const reportsIn = home =>
  fs
    .readdirSync(home, { recursive: true })
    .map(String)
    .filter(name => name.endsWith('.dmp'));

async function once(program, port) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'start-often-'));
  ['run', 'tmp', '.config'].forEach(name => fs.mkdirSync(path.join(home, name), { mode: 0o700 }));
  const log = path.join(home, 'log');
  const into = fs.openSync(log, 'w');
  const args = [
    '--no-sandbox', // inside a namespace of our own there is no second one
    '--ozone-platform=x11',
    '--password-store=basic',
    '--disable-gpu',
    `--remote-debugging-port=${port}`,
  ];
  const child = spawn(program, args, {
    cwd: home,
    detached: true,
    stdio: ['ignore', into, into],
    env: environment(home),
  });
  let ended = '';
  child.once('exit', (code, signal) => {
    ended = signal ?? `code ${code}`;
  });
  child.once('error', e => {
    ended = e.message;
  });
  const now = () => verdict(fs.readFileSync(log, 'utf8'), ended, reportsIn(home).length);
  for (let i = 0; i < SECONDS * 5 && now() === 'silent'; i++) {
    await pause(200);
  }
  await pause(1000); // a report is written after the crash
  const result = now();
  if (child.pid && isThere(child.pid)) {
    process.kill(-child.pid, 'SIGKILL');
    for (let i = 0; i < 40 && isThere(child.pid); i++) {
      await pause(100);
    }
  }
  fs.closeSync(into);
  return { home, log, result };
}

async function main(out, times, programs) {
  for (const program of programs) {
    const counts = {};
    let begun = 0;
    const oneAfterAnother = async (_, worker) => {
      while (begun < times) {
        begun += 1;
        await count(begun, begun % 2 ? 0 : 9333 + worker);
      }
    };
    const count = async (i, port) => {
      const { home, log, result } = await once(path.resolve(program), port);
      const kind = `${result}, port ${port ? 'given' : 'free'}`;
      counts[kind] = (counts[kind] ?? 0) + 1;
      if (result !== 'ready') {
        process.exitCode = 1;
        const name = path.join(out, `${path.extname(program).slice(1) || 'deb'}-${i}`);
        fs.copyFileSync(log, `${name}.log`);
        reportsIn(home).forEach((report, n) =>
          fs.copyFileSync(path.join(home, report), `${name}-${n}.dmp`)
        );
      }
      fs.rmSync(home, { recursive: true, force: true });
    };
    await Promise.all(Array.from({ length: Number(process.env.AT_ONCE ?? 4) }, oneAfterAnother));
    console.log(`${path.basename(program)}: ${JSON.stringify(counts)}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv[2], Number(process.argv[3]), process.argv.slice(4));
}
