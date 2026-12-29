import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { submodules } from './submodules.mjs';

const git = (...args) =>
  execFileSync('git', ['-C', fileURLToPath(new URL('..', import.meta.url)), ...args], {
    encoding: 'utf8',
  }).trim();

// Otherwise the package for Windows would be made of other texts and pictures than those for Linux and the Mac.
test('the checkpoint fetches the submodules at the commits that stand here', t => {
  const here = git('ls-files', '--stage')
    .split('\n')
    .filter(line => line.startsWith('160000 '))
    .map(line => [line.split('\t')[1], line.split(' ')[1]]);
  if (!here.length) {
    t.skip('this is a checkpoint, it has none');
    return;
  }
  const named = Object.entries(submodules());
  assert.deepEqual(
    Object.fromEntries(named.map(([name, { commit }]) => [name, commit])),
    Object.fromEntries(here)
  );
  for (const [name, { url }] of named) {
    assert.equal(url, git('config', '--file', '.gitmodules', `submodule.${name}.url`));
  }
});
