const path = require('path');
const { existsSync } = require('fs');
const { rename } = require('fs/promises');
const { tooNewFor } = require('./oldestMacos');

/**
 * electron-builder leaves out a file of `extraResources` that is not there, without a word. Without the
 * list of servers the program cannot connect when the first servers do not answer.
 */
function refuseGaps({ appOutDir, packager }) {
  const missing = packager.config.extraResources
    // electron-builder has put the plain names together into one "filter"
    .flatMap(({ to, filter }) => (to ? [to] : filter))
    .filter(name => !existsSync(path.join(packager.getResourcesDir(appOutDir), name)));
  if (missing.length) {
    throw new Error(`not in the package: ${missing.join(', ')}`);
  }
}

/**
 * A native file that is compiled here is made for the macOS of this computer, unless the build is told
 * otherwise. The package would then promise an older macOS than the program can run on.
 */
function refuseNewerMacos({ appOutDir, electronPlatformName, packager }) {
  if (electronPlatformName !== 'darwin') {
    return;
  }
  const promised = packager.config.mac.minimumSystemVersion;
  const tooNew = tooNewFor(packager.getResourcesDir(appOutDir), promised);
  if (tooNew.length) {
    throw new Error(`the package promises macOS ${promised}, but not these: ${tooNew.join(', ')}`);
  }
}

/**
 * Puts the launcher in front of the program, for every Linux package. electron-builder calls this once
 * for the folder that all packages of one call are made from, so nothing here may depend on the kind
 * of package: the launcher finds that out when it is started. `chrome-sandbox` stays for the deb.
 */
module.exports = async function afterPack(context) {
  refuseGaps(context);
  refuseNewerMacos(context);
  if (context.electronPlatformName !== 'linux') {
    return;
  }
  const program = path.join(context.appOutDir, context.packager.executableName);
  await rename(program, `${program}-bin`);
  await rename(path.join(context.appOutDir, 'resources', 'launcher-script.sh'), program);
};
