// submodules.mjs : fetches the two submodules at their commits, from Session's own public repositories. The checkpoint on
// GitHub is one commit of files that were read whole, so it has no submodules; ci/submodules.json says what belongs there.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const submodules = () =>
  JSON.parse(fs.readFileSync(new URL('./submodules.json', import.meta.url), 'utf8'));

function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  for (const [name, { url, commit }] of Object.entries(submodules())) {
    const folder = path.join(root, name);
    if (fs.existsSync(folder) && fs.readdirSync(folder).length) {
      console.log(`${name} is there already`);
      continue;
    }
    fs.mkdirSync(folder, { recursive: true });
    const git = (...args) =>
      execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim();
    git('init', '--quiet');
    git('fetch', '--quiet', '--depth=1', url, commit);
    git('checkout', '--quiet', '--detach', commit);
    if (git('rev-parse', 'HEAD') !== commit) {
      throw new Error(`${name} is not at ${commit}`);
    }
    console.log(`${name} at ${commit}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
