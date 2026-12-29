import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { expect } from 'chai';

import { startIdleInhibitor, stopIdleInhibitor } from '../../../../node/idle_inhibitor';

/** With a stand-in for systemd-inhibit that notes its number and runs what it is given, as the real one does. */
describe('the helper that keeps the computer awake', () => {
  let folder: string;
  let savedPath: string | undefined;

  /** In a container nobody may collect what has ended: it still takes a signal, but its state is "zombie". */
  const hasEnded = (pid: string) =>
    process.platform === 'linux' &&
    /^[ZX]/.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1) ?? '');
  const alive = () =>
    fs.readdirSync(folder).filter(name => {
      try {
        process.kill(Number(name), 0);
        return /^\d+$/.test(name) && !hasEnded(name);
      } catch (e) {
        return false;
      }
    });
  const until = async (look: () => boolean) => {
    for (let i = 0; i < 100 && !look(); i++) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise(resolve => {
        setTimeout(resolve, 50);
      });
    }
    return look();
  };

  before(function onlyWithShell() {
    if (process.platform === 'win32') {
      this.skip();
    }
  });
  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'inhibitor-'));
    // numbers: the tool's own, and that of the command it runs beside itself
    const tool = [
      '#!/bin/sh',
      `: > "${folder}/$$"`,
      // eslint-disable-next-line no-template-curly-in-string
      'while [ "${1#--}" != "$1" ]; do shift; done',
      `sh -c ': > "$0/$$"; exec "$@"' "${folder}" "$@"`,
    ];
    fs.writeFileSync(path.join(folder, 'systemd-inhibit'), tool.join('\n'), { mode: 0o755 });
    savedPath = process.env.PATH;
    process.env.PATH = `${folder}:${savedPath}`;
  });
  afterEach(() => {
    stopIdleInhibitor();
    process.env.PATH = savedPath;
    alive().forEach(pid => process.kill(Number(pid), 'SIGKILL'));
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it('is there once, also when the computer wakes up again and again', async () => {
    startIdleInhibitor(() => undefined);
    expect(await until(() => alive().length === 2)).to.equal(true);
    startIdleInhibitor(() => undefined);
    startIdleInhibitor(() => undefined);
    // time enough for a second one to show itself
    await new Promise(resolve => {
      setTimeout(resolve, 1000);
    });
    expect(alive()).to.have.length(2);
  }).timeout(10000);

  it('ends whole when it is stopped, and can be started again', async () => {
    startIdleInhibitor(() => undefined);
    expect(await until(() => alive().length === 2)).to.equal(true);
    stopIdleInhibitor();
    expect(await until(() => alive().length === 0)).to.equal(true);
    startIdleInhibitor(() => undefined);
    expect(await until(() => alive().length === 2)).to.equal(true);
  });

  it('ends with the program, also when that is killed', async () => {
    const root = path.resolve(__dirname, '../../../../..');
    const file = path.join(root, 'ts', 'node', 'idle_inhibitor');
    const program = spawn(
      process.execPath,
      [
        ...process.execArgv,
        '-e',
        `require(${JSON.stringify(file)}).startIdleInhibitor(() => {}); setInterval(() => {}, 1000);`,
      ],
      { cwd: root, stdio: 'ignore' }
    );
    try {
      expect(await until(() => alive().length === 2)).to.equal(true);
    } finally {
      program.kill('SIGKILL');
    }
    expect(await until(() => alive().length === 0)).to.equal(true);
  });

  it('says so when the system does not have the tool', async () => {
    process.env.PATH = '/nowhere';
    let missing = 0;
    startIdleInhibitor(() => {
      missing += 1;
    });
    expect(await until(() => missing === 1)).to.equal(true);
  });
});
