import path from 'path';

/**
 * Loads a module anew with stand-ins for some of the modules it asks for, and puts everything back.
 * Outside Electron `require('electron')` gives only a path, and some of our modules act while they are
 * being loaded, so a stub that comes afterwards is too late for them.
 *
 * `standIns`: full path of a module (or a package's name) and what it is to give.
 */
export function loadWithStandIns<T>(
  modulePath: string,
  standIns: Record<string, unknown>,
  alsoAnew: Array<string> = []
): T {
  const resolved = require.resolve(modulePath);
  const anew = [resolved, ...alsoAnew.map(name => require.resolve(name))];
  const replaced = Object.entries(standIns).map(
    ([name, exports]) => [require.resolve(name), exports] as const
  );
  const touched = [...anew, ...replaced.map(([name]) => name)];
  const before = touched.map(name => [name, require.cache[name]] as const);
  try {
    anew.forEach(name => delete require.cache[name]);
    replaced.forEach(([name, exports]) => {
      require.cache[name] = {
        id: name,
        filename: name,
        path: path.dirname(name),
        loaded: true,
        children: [],
        paths: [],
        exports,
      } as unknown as NodeJS.Module;
    });
    // eslint-disable-next-line global-require, import/no-dynamic-require, @typescript-eslint/no-var-requires
    return require(resolved) as T;
  } finally {
    before.forEach(([name, module]) => {
      if (module) {
        require.cache[name] = module;
      } else {
        delete require.cache[name];
      }
    });
  }
}
