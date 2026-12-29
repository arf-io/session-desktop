/**
 * Puts the environment back as it was, in place. `process.env = saved` would leave a plain object there:
 * what later tests change in it does not reach the system, and on Linux a program is then still looked for
 * in the PATH from before.
 */
export function restoreEnv(saved: NodeJS.ProcessEnv) {
  Object.keys(process.env)
    .filter(name => !(name in saved))
    .forEach(name => delete process.env[name]);
  Object.assign(process.env, saved);
}
