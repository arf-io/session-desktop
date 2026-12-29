// parts.mjs [PART...] : the compiled test files of the named parts of parts.json, or of all.
// "reads" is written by hand and only says today what a part is about. Nothing is skipped because of it:
// the tests load large pieces of the program, so the lists have to come from the imports first.
import { readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PARTS = JSON.parse(readFileSync(new URL('parts.json', import.meta.url), 'utf8'));

export function testFiles(root = 'ts/test') {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && /_test\.tsx?$/.test(entry.name))
    .map(entry => `${entry.parentPath}/${entry.name}`)
    .sort();
}

/** The names of the parts that claim a test file. It must be exactly one. */
export function partsOf(file, parts = PARTS) {
  return Object.keys(parts).filter(name =>
    parts[name].tests.some(folder => file.startsWith(folder))
  );
}

export function select(names, files, parts = PARTS) {
  const unknown = names.filter(name => !(name in parts));
  if (unknown.length) {
    throw new Error(`no such part: ${unknown.join(', ')}`);
  }
  const lost = files.filter(file => partsOf(file, parts).length !== 1);
  if (lost.length) {
    throw new Error(`not in exactly one part of ci/parts.json: ${lost.join(', ')}`);
  }
  return names.length ? files.filter(file => names.includes(partsOf(file, parts)[0])) : files;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = select(process.argv.slice(2), testFiles());
  console.log(files.map(file => `app/${file.replace(/\.tsx?$/, '.js')}`).join('\n'));
}
