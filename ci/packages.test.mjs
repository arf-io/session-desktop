import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const { build } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

// A list of our own takes the place of the one that electron-builder would write, it does not add to it.
// Without GTK the program does not start, without libsecret the key of the messages is not locked with GNOME's keyring.
test('the deb names everything that electron-builder would name by itself', () => {
  const byItself = [
    'libgtk-3-0',
    'libnotify4',
    'libnss3',
    'libxss1',
    'libxtst6',
    'xdg-utils',
    'libatspi2.0-0',
    'libuuid1',
    'libsecret-1-0',
  ];
  assert.deepEqual(
    byItself.filter(name => !build.deb.depends.includes(name)),
    []
  );
});

// Chromium loads it as it opens the screen and stops without a word where it is missing. Nothing links with it, so no tool
// finds it. On Debian 13 it comes along with GTK, on a bare Debian 12 it does not.
test('the deb names the library that the program loads as it starts', () => {
  assert.ok(build.deb.depends.includes('libx11-xcb1'));
});
