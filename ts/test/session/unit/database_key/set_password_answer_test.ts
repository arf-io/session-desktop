import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

import { expect } from 'chai';

/**
 * The settings take what `window.setPassword` gives for the new hash and store it. So a failure must not
 * arrive as a value: then the page said "set", and the text of the error was stored as the hash.
 */
describe('the answer to setting an app password', () => {
  // compiled, this file lies in app/, which has a pnpm-lock.yaml too but none of the TypeScript
  const findRoot = (from: string): string =>
    fs.existsSync(path.join(from, 'ts', 'mains', 'main_node.ts'))
      ? from
      : findRoot(path.dirname(from));
  const read = (...parts: Array<string>) =>
    fs.readFileSync(path.join(findRoot(__dirname), ...parts), 'utf8');

  /** The real function of `preload.js`, which as a whole runs only in a window. */
  function setPassword(answer: Array<unknown>): Promise<unknown> {
    const code = /^window\.setPassword = [^]*?^ {2}\}\);$/m.exec(read('preload.js'))?.[0];
    const ipc = Object.assign(new EventEmitter(), {
      send: () => ipc.emit('set-password-response', {}, ...answer),
    });
    const window: { setPassword?: (a: string, b: null) => Promise<unknown> } = {};
    vm.runInNewContext(code ?? '', { window, ipc, Promise, Error });
    return window.setPassword!('made up', null);
  }

  it('gives the new hash, or nothing after a removal', async () => {
    expect(await setPassword(['a hash'])).to.equal('a hash');
    expect(await setPassword([undefined])).to.equal(undefined);
  });

  it('fails when it failed, and gives no value that could be stored', async () => {
    let stored: unknown = 'nothing';
    let told = '';
    try {
      stored = await setPassword([undefined, 'Failed to set password']);
    } catch (e) {
      told = e.message;
    }
    expect(told).to.equal('Failed to set password');
    expect(stored).to.equal('nothing');
  });

  it('never sends an error text in the place of the hash', () => {
    const handler = /ipc\.on\('set-password'[^]*?^\}\);$/m.exec(
      read('ts', 'mains', 'main_node.ts')
    );
    expect(handler?.[0]).to.match(/sendFailure\(tr\(/);
    expect(handler?.[0]).to.not.match(/sendResponse\(tr\(/);
  });
});
