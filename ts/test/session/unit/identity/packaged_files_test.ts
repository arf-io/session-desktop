import fs from 'fs';
import path from 'path';

import { expect } from 'chai';

/** The folder with the sources, from the TypeScript as well as from the compiled tests. */
function findRoot(from: string): string {
  return fs.existsSync(path.join(from, 'build', 'buildConfig.ts'))
    ? from
    : findRoot(path.dirname(from));
}

/**
 * A page or preload has to stand in two lists: `buildConfig.ts` copies it into `app`, and `package.json`
 * takes it from there into the package. If one is missing, it works for a developer and in no package.
 */
describe('the files that the main process loads from the root of the program', () => {
  const root = findRoot(__dirname);
  const read = (...file: Array<string>) => fs.readFileSync(path.join(root, ...file), 'utf8');
  const loaded = fs
    .readdirSync(path.join(root, 'ts', 'mains'))
    .filter(name => /\.tsx?$/.test(name))
    .flatMap(name => [
      ...read('ts', 'mains', name).matchAll(/getAppRootPath\(\), '([\w-]+\.(?:html|js))'/g),
    ])
    .map(([, file]) => file);

  it('are found by this test', () => {
    expect(loaded).to.include.members([
      'password_preload.js',
      'about.html',
      'copy_window.html',
      'copy_window_preload.js',
    ]);
  });

  it('are copied by the build and taken into the package', () => {
    const [, copied] = /filesToCopy: \[([^\]]*)\]/.exec(read('build', 'buildConfig.ts')) ?? [];
    const packaged: Array<string> = JSON.parse(read('package.json')).build.files;
    loaded.forEach(file => {
      expect(copied, 'buildConfig.ts').to.contain(`'${file}'`);
      expect(
        packaged.includes(file) || (/\.html$/.test(file) && packaged.includes('*.html')),
        file
      ).to.equal(true);
    });
  });
});
