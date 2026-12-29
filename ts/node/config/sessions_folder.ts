/**
 * Whether this process has the folder of Session open, which only the shared mode does. What is there is
 * Session's: messages may be written and deleted one by one, as Session does, but nothing of it is removed,
 * replaced or locked anew as a whole, on no path, also after an error.
 *
 * The functions that would do it ask here themselves, so that a button that is forgotten does no harm.
 * `start.ts` says it once, before the program is loaded. It is never taken back in a process.
 */
let open = false;

export function noteSessionsFolderOpen(value = true) {
  open = value;
}

export function isSessionsFolderOpen() {
  return open;
}

export function refuseInSessionsFolder(what: string) {
  if (open) {
    throw new Error(`${what}: not in the folder of Session`);
  }
}

/** What the person reads. English only TODO(l10n) */
export const explainSessionsFolder = {
  delete: (appName: string) =>
    `These messages belong to Session, which uses them too. ${appName} does not delete them as a whole. If you want that, choose "Clear Data" in Session itself. If you only want them gone from ${appName}, switch off "Share with Session…" in the list of accounts.`,
  password: (appName: string) =>
    `${appName} cannot set an app password for messages that it shares with Session: it could not open them any more at the next start.`,
  doNotOpen: (appName: string) =>
    `${appName} could not open the messages of Session.\n\n"Export Logs" saves a file that helps to find out why. Before you open Session, copy its whole folder to a safe place. If Session shows a database error too, choose Quit there, not Clear Device.`,
};
