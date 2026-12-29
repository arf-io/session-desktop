import { powerMonitor, powerSaveBlocker } from 'electron';

import { startIdleInhibitor, stopIdleInhibitor } from './idle_inhibitor';

let electronBlockerId: number | null = null;

function preventAppSuspensionElectron() {
  if (electronBlockerId) {
    // if the power save blocker is already running, do not attempt to lock it again.
    return;
  }
  electronBlockerId = powerSaveBlocker.start('prevent-app-suspension');
}

powerMonitor.on('resume', () => {
  startAppSuspensionBlocker();
});

export function startAppSuspensionBlocker(): void {
  if (process.env.SESSION_ALLOW_APP_SUSPENSION) {
    console.log('SESSION_ALLOW_APP_SUSPENSION is set, so we do not prevent app suspension');
    return;
  }
  if (process.platform !== 'linux') {
    preventAppSuspensionElectron();
    return;
  }

  // Without systemd-inhibit (Flatpak sandbox etc.) Electron does it
  startIdleInhibitor(preventAppSuspensionElectron);
}

export function stopAppSuspensionBlocker(): void {
  stopIdleInhibitor();

  if (electronBlockerId !== null) {
    powerSaveBlocker.stop(electronBlockerId);
    electronBlockerId = null;
  }
}
