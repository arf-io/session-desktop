import { type ChildProcess, spawn } from 'child_process';

import packageJson from '../../package.json';

let inhibitor: ChildProcess | null = null;

/**
 * Keeps a Linux computer from going idle, with systemd's own tool. One at a time, also when this is
 * called again after a sleep. The tool holds the lock for as long as `cat` runs, and `cat` runs until our
 * end of its input is closed: the system does that whenever we end, also after a crash. `sleep infinity`
 * would go on without us, and the computer would not idle again before the next login.
 */
export function startIdleInhibitor(onMissing: () => void) {
  if (inhibitor) {
    return;
  }
  const started = spawn(
    'systemd-inhibit',
    [
      '--what=idle',
      `--who=${packageJson.productName}`,
      `--why=Keeping ${packageJson.name} running`,
      '--mode=block',
      'cat',
    ],
    { stdio: ['pipe', 'ignore', 'ignore'], detached: false }
  );
  inhibitor = started;
  const forget = () => {
    if (inhibitor === started) {
      inhibitor = null;
    }
  };
  started.on('error', () => {
    forget();
    onMissing();
  });
  started.on('exit', forget);
}

export function stopIdleInhibitor() {
  // closing its input ends `cat`, and with it the tool. A signal would end only the tool.
  inhibitor?.stdin?.end();
  inhibitor = null;
}
