const fs = require('fs');
const path = require('path');

/**
 * Removes from `to` what is no longer in `from`, below the given folders, and returns their names.
 * Only for folders that are copied as they are: anything a build makes in them would go as well.
 */
function removeDeleted(directories, from, to) {
  const removed = [];
  const look = relative => {
    const source = new Set(fs.readdirSync(path.join(from, relative)));
    fs.readdirSync(path.join(to, relative), { withFileTypes: true }).forEach(entry => {
      const name = path.join(relative, entry.name);
      if (!source.has(entry.name)) {
        fs.rmSync(path.join(to, name), { recursive: true, force: true });
        removed.push(name);
      } else if (entry.isDirectory()) {
        look(name);
      }
    });
  };
  directories.filter(directory => fs.existsSync(path.join(to, directory))).forEach(look);
  return removed;
}

module.exports = { removeDeleted };
