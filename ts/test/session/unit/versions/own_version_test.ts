import fs from 'fs';
import os from 'os';
import path from 'path';

import { expect } from 'chai';
import { gt, parse } from 'semver';

import packageJson from '../../../../../package.json';
import { checkDataFolder } from '../../../../node/config/folder_check';
import { resetAccountsModuleForTesting } from '../../../../node/config/profiles';
import { recordWrittenBy } from '../../../../node/config/start_check';
import { hasUpdateChannel } from '../../../../shared/identity';
import { isBetterVersion, releaseNotesUrl } from '../../../../shared/release_notes';

/** The version of Session this edition is built on */
const BASE = '1.19.2';

/**
 * Our own version is <version of Session>-better.<N>. semver sorts it BEFORE the plain version of
 * Session it is built on. That is what the comparisons in this program have to get along with.
 */
describe('our own version', () => {
  let folder: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'own-version-'));
    // it asks where Session's folder is, and must not depend on a test before it for that
    resetAccountsModuleForTesting(folder);
  });

  afterEach(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });

  const opens = (writtenBy: string, version: string) => {
    recordWrittenBy(folder, writtenBy);
    return checkDataFolder(folder, { mode: 'own', version });
  };

  it('is not the version of Session, and says on which one it is built', () => {
    expect(packageJson.version).to.not.equal(BASE);
    expect(isBetterVersion(packageJson.version)).to.equal(true);
    const { major, minor, patch } = parse(packageJson.version)!;
    expect(`${major}.${minor}.${patch}`).to.equal(BASE);
  });

  it('is newer than the edition before it', () => {
    expect(gt(packageJson.version, '1.18.5-better.1')).to.equal(true);
  });

  it('opens a folder that it or an older version of ours has written', () => {
    [packageJson.version, '1.18.5-better.7', '1.18.6-better.99'].forEach(writtenBy => {
      expect(opens(writtenBy, packageJson.version).ok, writtenBy).to.equal(true);
    });
    expect(opens('1.19.2-better.9', '1.19.2-better.10').ok).to.equal(true);
  });

  it('refuses a folder that a newer version of ours has written', () => {
    ['1.19.2-better.10', '1.19.3-better.1', '1.20.0-better.1'].forEach(writtenBy => {
      expect(opens(writtenBy, '1.19.2-better.9')).to.include({
        ok: false,
        refusal: 'written-by-newer',
      });
    });
  });

  it('refuses a folder of the test builds that still called themselves like Session', () => {
    // Nobody was given one of those. A plain version is newer to semver than every -better.N on it.
    expect(opens(BASE, packageJson.version)).to.include({ ok: false, refusal: 'written-by-newer' });
  });

  it('would take the release of Session it is built on for an update, so there must be no channel', () => {
    expect(gt(BASE, packageJson.version)).to.equal(true);
    expect(hasUpdateChannel()).to.equal(false);
  });

  it('links to release notes of ours, never to those of Session', () => {
    expect(releaseNotesUrl(packageJson.version)).to.equal(
      `https://github.com/arf-io/session-desktop/releases/tag/v${packageJson.version}`
    );
  });
});
