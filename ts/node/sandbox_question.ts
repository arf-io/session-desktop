/** `build/launcher-script.sh` starts the program with this only to ask the question below. */
export const ASK_ABOUT_SANDBOX_ARG = '--ask-about-sandbox';

/** What that start ends with when the person wants to go on. Every other end is a no. */
export const GO_ON_WITHOUT_SANDBOX = 10;

/** English only, like the other texts of ours. TODO(l10n) */
export function explainMissingSandbox(appName: string) {
  return {
    message: `This system does not let ${appName} protect itself.`,
    detail: `Normally ${appName} shows messages, pictures and links in a closed-off part of the program, a sandbox, so that a harmful one cannot reach your files. This system does not allow that at the moment.

You can start without this protection. It is safer to quit and to allow user namespaces on this system first, or to use the deb package.

You will be asked at every start. To stop that, start the program with --no-sandbox.`,
    buttons: ['Quit', 'Start without protection'],
    defaultId: 0,
    cancelId: 0,
  };
}
