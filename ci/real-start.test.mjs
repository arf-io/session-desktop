import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { digest, isThere, portIn } from './real-start.mjs';

const folder = t => {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), 'digest-'));
  t.after(() => fs.rmSync(made, { recursive: true }));
  return made;
};

test('notices every kind of change in a folder, and reading is none', t => {
  const made = folder(t);
  fs.mkdirSync(path.join(made, 'sql'));
  const file = path.join(made, 'sql', 'db');
  fs.writeFileSync(file, 'one');
  const changes = [
    () => fs.writeFileSync(file, 'two'),
    () => fs.chmodSync(file, 0o600),
    () => fs.utimesSync(file, 1, 1),
    () => fs.writeFileSync(path.join(made, 'new'), ''),
    () => fs.symlinkSync('/nowhere', path.join(made, 'link')),
    () => fs.rmSync(path.join(made, 'new')),
  ];
  for (const change of changes) {
    const before = digest(made);
    fs.readFileSync(file);
    assert.equal(digest(made), before);
    change();
    assert.notEqual(digest(made), before, String(change));
  }
});

test('finds the port only where the program names it', () => {
  assert.equal(portIn('x\nDevTools listening on ws://127.0.0.1:4711/devtools/browser/a\n'), '4711');
  assert.equal(portIn('Session listening on 4711'), null);
});

test('is red for a program that ends at once, and for one that is not there', t => {
  const out = folder(t);
  const script = fileURLToPath(new URL('real-start.mjs', import.meta.url));
  for (const program of ['/usr/bin/true', '/nowhere/program']) {
    const { status, stderr } = spawnSync(process.execPath, [script, program, out], {
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.equal(status, 1);
    assert.match(stderr, /RED: first: ended before a window came/);
  }
});

test('sees what a wrapper leaves running, as an AppImage does', async t => {
  const wrapper = spawn('/bin/sh', ['-c', 'sleep 60 & exit 0'], {
    detached: true,
    stdio: 'ignore',
  });
  t.after(() => isThere(wrapper.pid) && process.kill(-wrapper.pid, 'SIGKILL'));
  await new Promise(resolve => {
    wrapper.once('exit', resolve);
  });
  assert.equal(isThere(wrapper.pid), true);
  process.kill(-wrapper.pid, 'SIGKILL');
  for (let i = 0; i < 40 && isThere(wrapper.pid); i++) {
    await new Promise(resolve => {
      setTimeout(resolve, 50);
    });
  }
  assert.equal(isThere(wrapper.pid), false);
});

test('a process that has ended and that nobody collects is not there', async t => {
  if (process.platform !== 'linux') {
    t.skip('only Linux has /proc');
    return;
  }
  // the inner one leads a group of its own and ends; the outer one has become "sleep", which collects nobody
  const outer = spawn('/bin/sh', ['-c', 'setsid /bin/sh -c "echo \\$\\$" & exec sleep 60'], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  t.after(() => outer.kill('SIGKILL'));
  const group = Number(await new Promise(resolve => outer.stdout.once('data', resolve)));
  await new Promise(resolve => {
    setTimeout(resolve, 500);
  });
  assert.equal(process.kill(-group, 0), true); // a signal still finds it
  assert.equal(isThere(group), false);
});
