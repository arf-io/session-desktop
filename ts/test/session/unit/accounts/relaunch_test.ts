import { expect } from 'chai';
import fs from 'fs';
import path from 'path';

describe('relaunch', () => {
  it('always starts the same account again', () => {
    // main_node starts the program when it is imported, so its text is looked at instead
    const folder = path.resolve(__dirname, '../../../../mains');
    const file = ['main_node.js', 'main_node.ts']
      .map(name => path.join(folder, name))
      .find(name => fs.existsSync(name));
    const calls = fs.readFileSync(file as string, 'utf8').match(/\bapp\.relaunch\([^\n]*/g) || [];
    expect(calls).to.not.have.length(0);
    // compiled code writes an imported function as (0, module.name)()
    expect(calls.filter(call => !call.includes('buildRelaunchOptions'))).to.deep.eq([]);
  });
});
