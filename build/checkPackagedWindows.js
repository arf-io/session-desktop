/* eslint-disable no-console */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createRequire } = require('module');
const ts = require('typescript');

/**
 * Opens each finished deb and AppImage, without installing it, and looks for every window that the
 * program can open: its page, its preload, and the scripts and styles that those two name. A page has
 * to stand in several lists to get into a package, and the window for copying once stood in too few:
 * it worked for a developer and in no package.
 *
 * Which windows there are is read from the code, not from a list here. A window whose file cannot be
 * told from the code is a failure too, so that none is passed over in silence.
 *
 * electron-builder calls this when the packages are made (`afterAllArtifactBuild`). By hand:
 *   node build/checkPackagedWindows.js PACKAGE...
 */
const ROOT = path.join(__dirname, '..');

function sourceFiles(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const at = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'test' || entry.name === 'node_modules' ? [] : sourceFiles(at);
    }
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [at] : [];
  });
}

/** The file that stands right behind `getAppRootPath()` somewhere in `node`, also through a constant. */
function fileNamedIn(node, source, seen = new Set()) {
  let found;
  const visit = part => {
    if (found) {
      return;
    }
    if (ts.isCallExpression(part) && part.expression.getText(source) === 'getAppRootPath') {
      const beside = part.parent.arguments || part.parent.elements || [];
      const names = beside.slice(beside.indexOf(part) + 1);
      if (names.length && names.every(ts.isStringLiteralLike)) {
        found = names.map(name => name.text).join('/');
      }
      return;
    }
    if (ts.isIdentifier(part) && !seen.has(part.text)) {
      seen.add(part.text);
      const values = [];
      const look = other => {
        if (ts.isVariableDeclaration(other) && other.name.getText(source) === part.text) {
          values.push(other.initializer);
        }
        ts.forEachChild(other, look);
      };
      look(source);
      // two of the same name: which one is meant cannot be told here
      if (values.length === 1 && values[0]) {
        found = fileNamedIn(values[0], source, seen);
      }
      return;
    }
    ts.forEachChild(part, visit);
  };
  visit(node);
  return found;
}

/** Every page and preload that the code loads: `[{ kind, file, at }]`. Throws when it cannot tell. */
function windowsInCode(root = ROOT) {
  const windows = [];
  sourceFiles(path.join(root, 'ts')).forEach(name => {
    const text = fs.readFileSync(name, 'utf8');
    if (!/loadFile|loadURL|preload/.test(text)) {
      return;
    }
    const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
    const add = (kind, node, value) => {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const at = `${path.relative(root, name)}:${line}`;
      const file = value && fileNamedIn(value, source);
      if (!file) {
        throw new Error(`${at}: cannot tell from the code which file this window loads`);
      }
      windows.push({ kind, file, at });
    };
    const visit = node => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ['loadFile', 'loadURL'].includes(node.expression.name.text)
      ) {
        add('page', node, node.arguments[0]);
      }
      if (ts.isPropertyAssignment(node) && node.name.getText(source) === 'preload') {
        add('preload', node, node.initializer);
      }
      if (ts.isShorthandPropertyAssignment(node) && node.name.text === 'preload') {
        add('preload', node, node.name);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  });
  ['page', 'preload'].forEach(kind => {
    if (!windows.some(window => window.kind === kind)) {
      throw new Error(
        `no ${kind} of a window was found in the code: this check looks in the wrong place`
      );
    }
  });
  return windows;
}

/** What a page or a preload names of our own files: scripts, styles, and what it requires. */
function namedBy(file, text) {
  const required = [...text.matchAll(/\brequire\(\s*['"](\.[^'"]+)['"]\s*\)/g)].map(([, to]) => ({
    to,
    code: true,
  }));
  const tags = file.endsWith('.html')
    ? [
        ...text.matchAll(/<script\b[^>]*?\ssrc="([^"]+)"/g),
        ...text.matchAll(/<link\b[^>]*?\shref="([^"]+)"/g),
      ].map(([, to]) => ({ to, code: false }))
    : [];
  return [...required, ...tags]
    .filter(({ to }) => !/^[a-z]+:/i.test(to))
    .map(({ to, code }) => ({ to: path.posix.join(path.posix.dirname(file), to), code }));
}

/** What is missing in a package. `read(file)` gives the content, or undefined when it is not there. */
function missingInPackage(windows, read) {
  const missing = new Set();
  windows.forEach(({ kind, file, at }) => {
    const content = read(file);
    if (!content?.length) {
      missing.add(`${file} (${kind}, ${at})`);
      return;
    }
    namedBy(file, content.toString('utf8')).forEach(({ to, code }) => {
      const places = code ? [to, `${to}.js`, `${to}/index.js`] : [to];
      if (!places.some(place => read(place)?.length)) {
        missing.add(`${to} (named by ${file})`);
      }
    });
  });
  return [...missing];
}

/** The library that electron-builder itself packs with. */
function asarLibrary() {
  const builder = createRequire(require.resolve('electron-builder'));
  return createRequire(builder.resolve('app-builder-lib'))('@electron/asar');
}

function readerOf(archive) {
  const asar = asarLibrary();
  return file => {
    try {
      return asar.extractFile(archive, path.normalize(file));
    } catch (e) {
      return undefined;
    }
  };
}

function findArchives(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const at = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      return findArchives(at);
    }
    return entry.name === 'app.asar' ? [at] : [];
  });
}

/** Unpacks into `folder`. Returns false for a kind of package that this cannot open. */
function unpack(file, folder) {
  if (file.endsWith('.deb')) {
    execFileSync('dpkg-deb', ['-x', file, folder]);
    return true;
  }
  if (file.endsWith('.AppImage')) {
    execFileSync(file, ['--appimage-extract', 'resources/app.asar*'], {
      cwd: folder,
      stdio: 'ignore',
    });
    return true;
  }
  return false;
}

/** What is missing in one finished package, or null when it is of a kind that cannot be opened here. */
function checkPackage(file, windows) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'packaged-windows-'));
  try {
    if (!unpack(path.resolve(file), folder)) {
      return null;
    }
    const archives = findArchives(folder);
    if (archives.length !== 1) {
      return [`the program itself: ${archives.length} app.asar found`];
    }
    return missingInPackage(windows, readerOf(archives[0]));
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** Checks each package. One with a gap goes to `onGap`, and at the end this throws. */
function checkPackages(files, windows, { check = checkPackage, onGap = () => undefined } = {}) {
  const gaps = [];
  files.forEach(file => {
    const name = path.basename(file);
    const missing = check(file, windows);
    if (!missing) {
      if (!/\.(blockmap|yml)$/.test(name)) {
        console.warn(`windows NOT CHECKED, this kind of package cannot be opened here: ${name}`);
      }
    } else if (missing.length) {
      gaps.push(`${name} lacks:\n  ${missing.join('\n  ')}`);
      onGap(file);
    } else {
      console.log(`windows: ${windows.length} pages and preloads are in ${name}`);
    }
  });
  if (gaps.length) {
    throw new Error(`a window of the program is not in the package\n${gaps.join('\n')}`);
  }
}

/** For electron-builder. A package with a gap loses its name, so that nobody takes it for a finished one. */
module.exports = async function afterAllArtifactBuild({ artifactPaths }) {
  checkPackages(artifactPaths, windowsInCode(), {
    onGap: file => fs.renameSync(file, `${file}.INCOMPLETE`),
  });
  return [];
};
Object.assign(module.exports, { checkPackage, checkPackages, missingInPackage, windowsInCode });

if (require.main === module) {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.error('use: node build/checkPackagedWindows.js PACKAGE...');
    process.exit(2);
  }
  try {
    checkPackages(files, windowsInCode());
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
