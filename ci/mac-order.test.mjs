import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test("the order for the Mac does nothing on a computer that is not one of GitHub's", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-order-'));
  try {
    const out = path.join(home, 'seen');
    // what the runner of our own forge says too
    const env = { PATH: process.env.PATH, HOME: home, CI: 'true', GITHUB_ACTIONS: 'true' };
    const order = fileURLToPath(new URL('./mac-order.mjs', import.meta.url));
    const { status, stdout } = spawnSync(process.execPath, [order, 'a', 'b', 'c', out], {
      env,
      encoding: 'utf8',
    });
    assert.equal(status, 1);
    assert.match(stdout, /^RED: only for one of GitHub's Macs/);
    assert.deepEqual(fs.readdirSync(home), []);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
