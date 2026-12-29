import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./pack.sh', import.meta.url));

/** Runs it with a stand-in for pnpm that says these things, one for each attempt; an empty one is a success. */
function pack(...says) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pack-'));
  try {
    says.forEach((text, i) => fs.writeFileSync(path.join(folder, `say${i + 1}`), text));
    const pnpm = `#!/bin/bash
echo "$*" >> '${folder}/calls'
said='${folder}'/say$(wc -l < '${folder}/calls' | tr -d ' ')
cat "$said"
[ ! -s "$said" ] || exit 7
`;
    fs.writeFileSync(path.join(folder, 'pnpm'), pnpm, { mode: 0o755 });
    const env = { ...process.env, PATH: `${folder}:${process.env.PATH}`, PACK_PAUSE: '0' };
    const { status } = spawnSync('bash', [SCRIPT, '--linux', 'deb'], { cwd: folder, env });
    const calls = fs.readFileSync(path.join(folder, 'calls'), 'utf8').trim().split('\n');
    return { status, calls };
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}
const CALL = 'build-release --linux deb';

test('packages that come at once are made once', () => {
  assert.deepEqual(pack(''), { status: 0, calls: [CALL] });
});

// as on the forge, 29 December 2026
test('a download that breaks off is tried again', () => {
  const broken = '⨯ read ETIMEDOUT  failedTask=build';
  assert.deepEqual(pack(broken, ''), { status: 0, calls: [CALL, CALL] });
  assert.deepEqual(pack(broken, broken, broken), { status: 7, calls: [CALL, CALL, CALL] });
});

test('every other fault is red at once', () => {
  assert.deepEqual(pack('⨯ not in the package: a file', ''), { status: 7, calls: [CALL] });
});
