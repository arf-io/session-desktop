// windows-order.mjs OURS OFFICIAL OLD FOLDER : on a Windows computer that is thrown away afterwards. It uses the real
// %APPDATA%, so it refuses to run where a folder of Session or of ours is already there, and where CI is not set.
// The real programs, one after the other, with one made-up account and no network (a rule of the firewall for each):
//   OLD (1.18.5-better.1) makes the account, OFFICIAL (Session 1.19.2) locks its key, OLD writes a wrong one beside it,
//   OURS is asked to copy and to unlock, OFFICIAL starts once more, OURS starts once more.
// Red when the message is not to be read in ours at the end, or when ours has changed anything in Session's folder.
// What became of the official one is told: that is the fault of 1.18.5-better.1, seen with the real programs.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { blackened } from './blackened.mjs';
import { ask, digest, pagesAt, pause } from './real-start.mjs';

const PORT = 9333;
const MESSAGE = 'Made up, and written before the order was played.';
const [ours, official, old] = process.argv.slice(2, 5).map(file => path.resolve(file));
const out = path.resolve(process.argv[5]);
const session = path.join(process.env.APPDATA, 'Session');
const better = path.join(process.env.APPDATA, 'session-but-better');

/** Handed over encoded, so that no quote is lost on the way. An error in it is an error here. */
const powershell = script =>
  execFileSync(
    'powershell',
    [
      ...['-NoProfile', '-NonInteractive', '-Sta', '-EncodedCommand'],
      Buffer.from(
        `$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'\n${script}`,
        'utf16le'
      ).toString('base64'),
    ],
    { encoding: 'utf8', timeout: 60000 }
  ).trim();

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

function picture(title) {
  try {
    powershell(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing
      $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds
      $p=New-Object System.Drawing.Bitmap $b.Width,$b.Height
      [System.Drawing.Graphics]::FromImage($p).CopyFromScreen(0,0,0,0,$p.Size)
      $p.Save('${path.join(out, `${title}.png`)}')`);
  } catch (e) {
    console.log(`no picture of ${title}`);
  }
}

/** Presses a button of a window of the system, by the word on it, only in windows of OURS. What was seen there is told
 * when there is no such button. */
async function press(name) {
  let seen = '';
  await until(`the button "${name}"`, 90, () => {
    try {
      seen = powershell(PRESS.replace('NAME', name).replace('PROGRAM', ours));
    } catch (e) {
      seen = `${e.message}\n${e.stderr ?? ''}`;
    }
    return seen.startsWith('pressed');
  }).catch(e => {
    throw new Error(`${e.message}; seen: ${seen.slice(0, 3000)}`);
  });
  console.log(`   pressed "${name}"`);
}
const PRESS = String.raw`
Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Win {
  delegate bool Each(IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, Each e, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint p);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr w, uint m, IntPtr a, IntPtr b);
  public static string Text(IntPtr w) { var s = new StringBuilder(512); GetWindowText(w, s, 512); return s.ToString().Replace("&", ""); }
  public static string Class(IntPtr w) { var s = new StringBuilder(256); GetClassName(w, s, 256); return s.ToString(); }
  public static List<IntPtr> Of(uint[] programs) {
    var found = new List<IntPtr>();
    EnumWindows((w, l) => { uint p; GetWindowThreadProcessId(w, out p); if (Array.IndexOf(programs, p) >= 0 && IsWindowVisible(w)) found.Add(w); return true; }, IntPtr.Zero);
    return found;
  }
  public static List<IntPtr> In(IntPtr w) {
    var found = new List<IntPtr>(); EnumChildWindows(w, (c, l) => { found.Add(c); return true; }, IntPtr.Zero); return found;
  }
}
'@
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$told = @()
$programs = [uint32[]]@(Get-Process | Where-Object { $_.Path -eq 'PROGRAM' } | ForEach-Object { $_.Id })
foreach ($window in [Win]::Of($programs)) {
  $told += "window '$([Win]::Text($window))' $([Win]::Class($window))"
  foreach ($part in [Win]::In($window)) {
    $told += "  part '$([Win]::Text($part))' $([Win]::Class($part))"
    if ([Win]::Class($part) -eq 'Button' -and [Win]::Text($part) -eq 'NAME') {
      [void][Win]::PostMessage($part, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
      'pressed'; exit
    }
  }
  # a window that draws its buttons itself has them only for screen readers
  if ([Win]::Class($window) -ne '#32770') { continue }
  $all = [System.Windows.Automation.AutomationElement]::FromHandle($window).FindAll('Descendants', [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($one in $all) {
    $told += "  read '$($one.Current.Name)' $($one.Current.ControlType.ProgrammaticName)"
    $way = $null
    if ($one.Current.Name -eq 'NAME' -and $one.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$way)) {
      $way.Invoke(); 'pressed for screen readers'; exit
    }
  }
}
"$($programs.Count) processes"
$told
`;

const start = (program, name) => {
  const log = fs.openSync(path.join(out, `${name}.log`), 'a');
  const child = spawn(program, [`--remote-debugging-port=${PORT}`, '--disable-gpu'], {
    stdio: ['ignore', log, log],
  });
  child.once('error', e => console.log(`${name} not started: ${e.message}`));
};
/** At once: only our own three programs, by where they lie. */
const end = async () => {
  await pause(2000);
  for (const program of [ours, official, old]) {
    powershell(
      `Get-Process | Where-Object {$_.Path -eq '${program}'} | Stop-Process -Force -ErrorAction SilentlyContinue`
    );
  }
  await pause(2000);
};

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
const clickPart = async what =>
  ask(await shown(what), 'Runtime.evaluate', {
    expression: `document.querySelector('[data-testid="${what}"]').click()`,
  });

const settingsIn = folder => {
  try {
    return JSON.parse(fs.readFileSync(path.join(folder, 'config.json'), 'utf8'));
  } catch (e) {
    return {};
  }
};
const state = () => {
  const { key, encryptedKey } = settingsIn(session);
  return `${key ? 'one key in clear' : 'none in clear'}, ${encryptedKey ? 'one locked' : 'none locked'}`;
};

function writeMessage() {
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

async function main() {
  if (process.platform !== 'win32' || !process.env.CI) {
    throw new Error('only for a Windows computer that is thrown away afterwards');
  }
  if ([session, better].some(folder => fs.existsSync(folder))) {
    throw new Error('there is a folder of Session or of ours already');
  }
  fs.mkdirSync(out, { recursive: true });
  for (const [i, program] of [ours, official, old].entries()) {
    powershell(
      `New-NetFirewallRule -DisplayName 'order-${i}' -Direction Outbound -Program '${program}' -Action Block | Out-Null`
    );
  }

  start(old, 'old');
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
  await end();
  const id = writeMessage();
  console.log(`1. the old edition made an account: ${state()}`);

  start(official, 'official');
  await showMessage(id);
  await end();
  console.log(`2. Session 1.19.2 shows the message: ${state()}`);
  const locked = settingsIn(session).encryptedKey;
  if (!locked || settingsIn(session).key) {
    throw new Error('Session has not locked its key');
  }

  start(old, 'old');
  await until('the wrong key', 60, () => settingsIn(session).key);
  await pause(3000);
  picture('3-old-edition');
  await end();
  console.log(`3. the old edition once more: ${state()}`);
  if (settingsIn(session).encryptedKey !== locked) {
    throw new Error('the locked key is not as it was');
  }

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
  if (digest(session) !== before) {
    throw new Error("ours has changed something in Session's folder");
  }
  const mine = settingsIn(better);
  // it is ended a few seconds after its first start: the lock may not be on the disk yet, so the key has to be there too
  if (!mine.key) {
    throw new Error('our own key is locked before its lock has lasted');
  }
  console.log("4. RESCUED: ours shows the message, and Session's folder is as it was");

  start(official, 'official');
  const opens = await until('the wrong key to be locked', 60, () => !settingsIn(session).key)
    .then(() => pause(5000))
    .then(() => settingsIn(session).encryptedKey === locked);
  picture('5-official-afterwards');
  await end();
  console.log(
    `5. Session 1.19.2 once more: ${opens ? 'the key is as it was' : 'IT HAS LOCKED THE WRONG KEY OVER THE RIGHT ONE'}`
  );

  start(ours, 'ours');
  await showMessage(id);
  await end();
  // what the copying left, because Electron still had files open in it
  if (fs.existsSync(`${better}-copying`)) {
    throw new Error('a half copy is still there after the next start');
  }
  console.log('6. ours once more: the message is still there');

  // from the start on that finds the lock of an earlier one, the key is kept only locked. That lock is written late, so it gets time
  for (let i = 1; ; i++) {
    start(ours, 'ours');
    await showMessage(id);
    await pause(20000);
    await end();
    const { key, encryptedKey } = settingsIn(better);
    console.log(
      `7. start ${i} after it: ${key ? 'the key is still in clear too' : 'the key is only locked'}`
    );
    if (!key && encryptedKey) {
      break;
    }
    if (i === 3) {
      throw new Error('our own key never comes to be locked');
    }
  }
  start(ours, 'ours');
  await showMessage(id);
  await end();
  console.log('8. ours with its key locked: the message is still there');
}

await main()
  .catch(async e => {
    console.log(blackened(`RED: ${e.message}`));
    process.exitCode = 1;
    await end().catch(() => undefined);
  })
  .finally(() => {
    for (const name of fs.existsSync(out) ? fs.readdirSync(out) : []) {
      if (name.endsWith('.log')) {
        const log = path.join(out, name);
        fs.writeFileSync(log, blackened(fs.readFileSync(log, 'utf8')));
      }
    }
  });
