import fs from 'fs';
import path from 'path';

import { expect } from 'chai';

import { createTemplate } from '../../../../node/menu';
import { APP_NAME } from '../../../../shared/identity';

type Entry = { label?: string; role?: string; submenu?: Array<Entry> };

const nothing = () => undefined;

function entriesOn(platform: NodeJS.Platform) {
  const template = createTemplate({
    platform,
    openReleaseNotes: nothing,
    openSupportPage: nothing,
    showAbout: nothing,
    saveDebugLog: nothing,
    showWindow: nothing,
  } as any) as Array<Entry>;
  const all = (entries: Array<Entry>): Array<Entry> =>
    entries.flatMap(entry => [entry, ...all(entry.submenu ?? [])]);
  return all(template);
}

describe('the menu', () => {
  (['linux', 'win32', 'darwin'] as const).forEach(platform => {
    it(`does not call this program Session on ${platform}`, () => {
      const wrong = entriesOn(platform)
        .map(({ label }) => label ?? '')
        .filter(label => label.replaceAll(APP_NAME, '').includes('Session'));
      expect(wrong).to.deep.equal([]);
    });

    it(`still has one entry to quit on ${platform}`, () => {
      const quit = entriesOn(platform).filter(({ role }) => role === 'quit');
      expect(quit.map(({ label }) => label)).to.deep.equal(['Quit']);
    });
  });

  it('does not say it at the tray either', () => {
    const root = path.resolve(__dirname, '../../../../../..'); // from app/, where the tests are run
    expect(fs.readFileSync(path.join(root, 'ts/node/tray_icon.ts'), 'utf8')).to.not.include(
      "tr('quit')"
    );
  });
});
