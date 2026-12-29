import fs from 'fs';
import path from 'path';

import { expect } from 'chai';

import {
  APP_ID,
  APP_NAME,
  DATA_FOLDER,
  hasUpdateChannel,
  NO_UPDATE_CHANNEL_TEXT,
} from '../../../../shared/identity';

/**
 * Our program must not be mistaken for Session by the system or by an installer. The old settings
 * let the Windows uninstaller remove `%APPDATA%\Session`, which is Session's own data.
 */
describe('identity', () => {
  function findRoot(from: string): string {
    return fs.existsSync(path.join(from, 'build', 'installer.nsh'))
      ? from
      : findRoot(path.dirname(from));
  }
  const root = findRoot(__dirname);
  const read = (...parts: Array<string>) => fs.readFileSync(path.join(root, ...parts), 'utf8');
  const pkg = JSON.parse(read('package.json'));
  const build = pkg.build;
  /** without the comments: those may speak about Session */
  const installer = read('build', 'installer.nsh').replace(/^\s*;.*$/gm, '');

  const SESSIONS_NAMES = ['session', 'session-desktop', 'com.loki-project.messenger-desktop'];

  it('has no name that is one of Session', () => {
    const ours = [APP_NAME, APP_ID, DATA_FOLDER, pkg.name, pkg.productName, build.appId];
    ours.forEach(name => {
      expect(name).to.be.a('string').that.is.not.empty;
      expect(SESSIONS_NAMES).to.not.include(name.toLowerCase());
    });
  });

  it('says the same in the package settings and in the program', () => {
    expect(build.appId).to.equal(APP_ID);
    expect(pkg.productName).to.equal(APP_NAME);
    // the window's class, which ties it to its entry in the menu and so to its picture
    expect(pkg.desktopName).to.equal(`${pkg.name}.desktop`);
  });

  it('sets no second name that could differ from these', () => {
    ['productName', 'executableName'].forEach(setting => {
      expect(build).to.not.have.property(setting);
      ['win', 'mac', 'linux', 'nsis', 'deb', 'rpm'].forEach(target => {
        if (target !== 'linux' || setting !== 'executableName') {
          expect(build[target]).to.not.have.property(setting);
        }
      });
    });
    // said for Linux, because electron-builder makes no AppImage from a name with a comma
    expect(build.linux.executableName).to.equal(pkg.name);
    expect(build.linux.executableName).to.match(/^[\p{L}\p{N}._\- ()]+$/u);
  });

  it('starts with the check of the data folder, not with the program itself', () => {
    expect(pkg.main).to.equal('ts/mains/start.js');
  });

  it('never lets the uninstaller remove data', () => {
    expect(build.nsis.deleteAppDataOnUninstall).to.equal(false);
    expect(installer).to.not.match(/\bRMDir\b/i);
    installer
      .split('\n')
      .filter(line => line.includes('$APPDATA'))
      // read once, to refuse that place for the program
      .forEach(line => expect(line.trim()).to.equal('StrCpy $R8 "$APPDATA\\"'));
  });

  it('refuses to put the program where the messages are, with a window and without one', () => {
    const macro = (name: string) =>
      installer.match(new RegExp(`!macro ${name}\\b[^]*?!macroend`))?.[0] ?? '';
    const refusal = macro('refusePlaceOfMessages');
    // the messages of the person, also when the program is installed for everybody
    expect(refusal).to.match(/SetShellVarContext current\s+StrCpy \$R8 "\$APPDATA/);
    expect(refusal).to.match(/MessageBox [^\n]*\/SD IDOK\s+SetErrorLevel 2\s+Quit/);
    expect(macro('customInit')).to.contain('!insertmacro refusePlaceOfMessages "$INSTDIR"');
    expect(macro('customPageAfterChangeDir').match(/refusePlaceOfMessages/g)).to.have.length(2);
  });

  it('names no shortcut or program of Session in the installer', () => {
    expect(installer).to.not.match(/Session\.(lnk|exe)/i);
    const shortcuts = installer.match(/\$SMSTARTUP\\[^"]+/g);
    // the installer's own placeholder, not one of JavaScript
    // eslint-disable-next-line no-template-curly-in-string
    const ours = '$SMSTARTUP\\${PRODUCT_FILENAME}.lnk';
    expect(shortcuts).to.deep.equal([ours, ours]);
  });

  it('starts the renamed program from the AppImage launcher whatever its name is', () => {
    expect(read('build', 'launcher-script.sh')).to.not.contain('session-desktop');
  });

  it('does not sign or publish in the name of Session', () => {
    expect(JSON.stringify(build)).to.not.match(/Session Technology|Session Foundation"/);
    expect(pkg.author.name).to.not.match(/session/i);
    expect(build.linux.maintainer).to.not.match(/session/i);
    expect(build.linux.vendor).to.not.match(/session/i);
  });

  it('asks for the camera and the microphone under its own name', () => {
    const { NSCameraUsageDescription, NSMicrophoneUsageDescription } = build.mac.extendInfo;
    [NSCameraUsageDescription, NSMicrophoneUsageDescription].forEach(text => {
      expect(text).to.match(new RegExp(`^${APP_NAME} `));
    });
  });

  it('gives its name to the main window', () => {
    expect(read('background.html')).to.contain(`<title>${APP_NAME}</title>`);
  });

  it('has no updates, puts no update address in the package, and says so', () => {
    expect(hasUpdateChannel()).to.equal(false);
    // left out, electron-builder would take the address from `repository`
    expect(build.publish).to.equal(null);
    expect(NO_UPDATE_CHANNEL_TEXT).to.contain(APP_NAME);
  });
});
