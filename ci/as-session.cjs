// as-session.cjs lock|opens CONFIG SCRATCH : plays Session 1.19 with the key of its messages, inside an Electron of its own.
// "lock" puts the key in CONFIG under the lock of the keychain, as Session does. "opens" unlocks it again and says whether
// it is KEY, which comes in the environment. The key is made up. SCRATCH is a folder for Electron's own files.
const fs = require('fs');
const { app, safeStorage } = require('electron');

const [what, file, scratch] = process.argv.slice(-3);
app.setName('Session');
app.setPath('userData', scratch);
app.whenReady().then(() => {
  let code = 1;
  try {
    const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (what === 'lock') {
      settings.encryptedKey = safeStorage.encryptString(settings.key).toString('base64');
      settings.encryptedKeyBackend = safeStorage.getSelectedStorageBackend();
      delete settings.key;
      fs.writeFileSync(file, JSON.stringify(settings));
      console.log(`as Session: locked with ${settings.encryptedKeyBackend}`);
      code = 0;
    } else {
      const key = safeStorage.decryptString(Buffer.from(settings.encryptedKey, 'base64'));
      const same = key === process.env.KEY;
      console.log(`as Session: ${same ? 'the key is the same' : 'ANOTHER KEY'}`);
      code = same ? 0 : 1;
    }
  } catch (e) {
    console.log(`as Session: failed: ${e.message}`);
  }
  app.exit(code);
});
