// mac-order.mjs OURS OFFICIAL OLD FOLDER : on one of GitHub's Macs, which is thrown away afterwards. It uses the real folders of
// the person who is logged in and changes which keychain is asked, so it refuses to run anywhere else.
// Each program is the .app. One after the other, with one made-up account and no network (Apple's sandbox-exec):
//   OURS starts alone, OLD (1.18.5-better.1) makes an account, OURS copies it, that is what most people have;
//   then as on the other systems: OFFICIAL (Session 1.19.2) locks its key, OLD writes a wrong one beside it, OURS is asked to
//   copy and to unlock, OFFICIAL starts once more, OURS starts once more.
// The keychain is made up, and Session's entry in it lets every program in without a question. So this does not show the
// question of the Mac whether ours may use that entry, nor what happens when somebody says no.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { blackened } from './blackened.mjs';
import { pagesOf, settingsIn, stateOf, writeMessage } from './order-parts.mjs';
import { digest, pagesAt, pause } from './real-start.mjs';

const PORT = 9333;
const [ours, official, old] = process.argv.slice(2, 5).map(file => path.resolve(file));
const out = path.resolve(process.argv[5] ?? '.');
const folders = path.join(os.homedir(), 'Library', 'Application Support');
const session = path.join(folders, 'Session');
const better = path.join(folders, 'session-but-better');
const KEYCHAIN = 'order.keychain-db';
const KEYCHAIN_PASSWORD = 'made up';

const run = (program, ...args) =>
  execFileSync(program, args, { encoding: 'utf8', timeout: 60000 }).trim();

function picture(title) {
  try {
    run('screencapture', '-x', path.join(out, `${title}.png`));
  } catch (e) {
    console.log(`no picture of ${title}`);
  }
}

async function until(what, seconds, look) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(500)) {
    const found = await look();
    if (found) {
      return found;
    }
  }
  picture('red');
  throw new Error(`${what}: not in ${seconds} s`);
}

/** The program itself, without its helpers: only of the three that we start, by where they lie. */
const processesOf = app =>
  run('ps', '-axww', '-o', 'pid=,command=')
    .split('\n')
    .map(line => /^\s*(\d+) (.*)$/.exec(line))
    .filter(found => found?.[2].startsWith(`${app}/Contents/MacOS/`))
    .map(found => Number(found[1]));

const NO_NETWORK =
  '(version 1)(allow default)(deny network-outbound (remote ip))(allow network-outbound (remote ip "localhost:*"))';

/** A sandbox inside a sandbox is refused by the Mac, so without the network there is no sandbox of the program's own. */
const start = (app, name, { alone } = {}) => {
  const log = fs.openSync(path.join(out, `${name}.log`), 'a');
  const [program] = fs.readdirSync(path.join(app, 'Contents', 'MacOS'));
  const words = [path.join(app, 'Contents', 'MacOS', program), `--remote-debugging-port=${PORT}`];
  const [command, ...args] = alone
    ? words
    : ['sandbox-exec', '-p', NO_NETWORK, ...words, '--no-sandbox'];
  const child = spawn(command, args, { stdio: ['ignore', log, log] });
  child.once('error', e => console.log(`${name} not started: ${e.message}`));
  child.once('exit', (code, signal) => console.log(`   ${name} ended: ${signal ?? code}`));
};

/** Asked first, as when somebody quits; forced when that takes too long. */
const end = async () => {
  await pause(2000);
  const all = () => [ours, official, old].flatMap(processesOf);
  const send = signal =>
    all().forEach(pid => {
      try {
        process.kill(pid, signal);
      } catch (e) {
        // it has just ended
      }
    });
  send('SIGTERM');
  for (let i = 0; i < 30 && all().length; i++) {
    await pause(500);
  }
  if (all().length) {
    console.log('   it did not end in 15 s and was forced to');
    send('SIGKILL');
  }
  await pause(2000);
};

/** Presses a button of a window of OURS, by the word on it. What was seen there is told when there is no such button. */
async function press(name) {
  let seen = '';
  await until(`the button "${name}"`, 90, () => {
    for (const pid of processesOf(ours)) {
      try {
        seen = run(
          'osascript',
          '-e',
          `tell application "System Events"
            set told to ""
            repeat with p in (every process whose unix id is ${pid})
              repeat with w in windows of p
                repeat with part in (entire contents of w)
                  set told to told & (role of part) & " " & (name of part as text) & linefeed
                  if role of part is "AXButton" and name of part is "${name}" then
                    click part
                    return "pressed"
                  end if
                end repeat
              end repeat
            end repeat
            return "seen: " & told
          end tell`
        );
      } catch (e) {
        seen = `${e.stderr || e.message}`;
      }
      if (seen === 'pressed') {
        return true;
      }
    }
    return false;
  }).catch(e => {
    throw new Error(`${e.message}; ${seen.slice(0, 2000)}`);
  });
  console.log(`   pressed "${name}"`);
}

const { shown, showMessage, makeAccount } = pagesOf(PORT, until);
const must = (right, what) => {
  if (!right) {
    throw new Error(what);
  }
};

/** What the Mac lets into an entry: for a program without a certificate the hash of its code, else who has signed it. */
function nameForKeychain(app) {
  const said = execFileSync('sh', ['-c', 'codesign -dvvv "$0" 2>&1', app], { encoding: 'utf8' });
  const team = /^TeamIdentifier=(\w+)$/m.exec(said)?.[1];
  return team ? `teamid:${team}` : `cdhash:${/^CDHash=(\w+)$/m.exec(said)[1]}`;
}

/** A keychain of our own, open, with Session's entry as Electron names it, for every program and without a question. */
function madeUpKeychain() {
  run('security', 'create-keychain', '-p', KEYCHAIN_PASSWORD, KEYCHAIN);
  run('security', 'set-keychain-settings', KEYCHAIN);
  run('security', 'unlock-keychain', '-p', KEYCHAIN_PASSWORD, KEYCHAIN);
  run('security', 'list-keychains', '-d', 'user', '-s', KEYCHAIN);
  run('security', 'default-keychain', '-d', 'user', '-s', KEYCHAIN);
  const entry = ['-s', 'Session Safe Storage', '-a', 'Session'];
  const secret = randomBytes(16).toString('base64');
  run('security', 'add-generic-password', ...entry, '-A', '-w', secret, KEYCHAIN);
  const programs = [ours, official, old].map(nameForKeychain);
  const who = ['apple-tool:', 'apple:', 'unsigned:', ...programs].join();
  const password = ['-k', KEYCHAIN_PASSWORD];
  run(
    'security',
    'set-generic-password-partition-list',
    '-S',
    who,
    ...entry,
    ...password,
    KEYCHAIN
  );
}
/** The names of the entries, never what is in them. */
const entries = () =>
  [...run('security', 'dump-keychain', KEYCHAIN).matchAll(/"svce"<blob>="([^"]*)"/g)]
    .map(([, name]) => name)
    .sort()
    .join(', ');

/** Copies the folders away, so that the second order starts as on a new Mac. */
const putAside = name => {
  fs.mkdirSync(path.join(out, '..', 'aside', name), { recursive: true });
  for (const folder of fs.readdirSync(folders).filter(each => /^session/i.test(each))) {
    fs.renameSync(path.join(folders, folder), path.join(out, '..', 'aside', name, folder));
  }
};

/** Red here says nothing about the messages, only that the program does not come up as it is. */
async function alone() {
  start(ours, 'ours-alone', { alone: true });
  await shown('create-account-button');
  picture('0-ours-alone');
  await end();
  console.log('0. ours starts by itself and shows its first page');
  putAside('alone');
}

async function keyInClear() {
  start(old, 'old');
  await makeAccount();
  await end();
  const id = writeMessage(session);
  console.log(`1. the old edition made an account: ${stateOf(session)}`);
  const before = digest(session);
  start(ours, 'ours');
  await until('the offer', 90, () => pagesAt(PORT));
  await pause(5000);
  picture('1-offer');
  await press('Copy');
  await press('Start');
  await showMessage(id);
  picture('1-copied');
  await end();
  must(digest(session) === before, "ours has changed something in Session's folder");
  const { key, encryptedKey } = settingsIn(better);
  must(!key && encryptedKey, 'our own key is not locked');
  console.log(`   COPIED: ours shows the message. In the keychain: ${entries()}`);
  start(ours, 'ours');
  await showMessage(id);
  await end();
  console.log('   ours once more, with its key locked: the message is still there');
  // the account stays for the second order, ours begins anew
  fs.rmSync(better, { recursive: true });
  for (const each of fs
    .readdirSync(folders)
    .filter(name => name.startsWith('session-but-better'))) {
    fs.rmSync(path.join(folders, each), { recursive: true });
  }
  return id;
}

async function rescue(id) {
  start(official, 'official');
  await showMessage(id);
  await end();
  console.log(`2. Session 1.19.2 shows the message: ${stateOf(session)}`);
  const locked = settingsIn(session).encryptedKey;
  must(locked && !settingsIn(session).key, 'Session has not locked its key');

  start(old, 'old');
  await until('the wrong key', 60, () => settingsIn(session).key);
  await pause(3000);
  picture('3-old-edition');
  await end();
  console.log(`3. the old edition once more: ${stateOf(session)}`);
  must(settingsIn(session).encryptedKey === locked, 'the locked key is not as it was');

  const before = digest(session);
  start(ours, 'ours');
  await until('the offer', 90, () => pagesAt(PORT));
  await pause(5000);
  picture('4-offer');
  await press('Copy');
  await pause(3000);
  picture('4-unlock');
  await press('Unlock and copy');
  await press('Start');
  await showMessage(id);
  picture('4-rescued');
  await end();
  must(digest(session) === before, "ours has changed something in Session's folder");
  console.log("4. RESCUED: ours shows the message, and Session's folder is as it was");

  start(official, 'official');
  await until('the end of the right key', 60, () => !settingsIn(session).key);
  await pause(5000);
  picture('5-official-afterwards');
  await end();
  const kept = settingsIn(session).encryptedKey === locked;
  console.log(
    `5. Session 1.19.2 once more: ${kept ? 'the key is as it was' : 'IT HAS LOCKED THE WRONG KEY OVER THE RIGHT ONE'}`
  );

  start(ours, 'ours');
  await showMessage(id);
  picture('6-ours-afterwards');
  await end();
  must(!fs.existsSync(`${better}-copying`), 'a half copy is still there after the next start');
  console.log('6. ours once more: the message is still there');
}

async function main() {
  // the forge's runner on our own Mac says CI and GITHUB_ACTIONS too, but not this
  if (process.platform !== 'darwin' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') {
    throw new Error("only for one of GitHub's Macs, which is thrown away afterwards");
  }
  if (fs.readdirSync(folders).some(name => /^session/i.test(name))) {
    throw new Error('there is a folder of Session or of ours already');
  }
  fs.mkdirSync(out, { recursive: true });
  madeUpKeychain();
  await alone();
  await rescue(await keyInClear());
}

await main()
  .catch(async e => {
    console.log(blackened(`RED: ${e.message}`));
    process.exitCode = 1;
    if (process.env.RUNNER_ENVIRONMENT === 'github-hosted') {
      await end().catch(() => undefined);
    }
  })
  .finally(() => {
    for (const name of fs.existsSync(out) ? fs.readdirSync(out) : []) {
      if (name.endsWith('.log')) {
        const log = path.join(out, name);
        fs.writeFileSync(log, blackened(fs.readFileSync(log, 'utf8')));
      }
    }
  });
