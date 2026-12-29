import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';

import { expect } from 'chai';

import { icons } from '../../../../components/icon/Icons';
import { APP_NAME, BUILT_ON } from '../../../../shared/identity';

/** SHA-256 of every picture in Session 1.19.2 that shows its mark or its name. None may come back. */
const PICTURES_OF_SESSION = [
  'f7b85170cd54ed11136a80e039ba02b5ff689690e7021f7b0344064fe3f20fcc', // images/session/brand.svg
  'c1d2599bcfa254766dcc08c3a7671591acf91f3660ec0733bd3e7f8d3793187f', // images/session/session-text.svg
  'ce8aa0c4f495251785f5ec2730e69121a613e6edf33282a0fe73cf5a03943376', // images/session/session_icon.png
  '294707383453f21ac884cd2b236a5044ee7b90b5a9ab86a0de47fe791f8bc76a', // images/session/session_icon.svg
  '14e389be9cffa9c4753876bb212845e78c602b98ecccdc34539d7d09438fcaa8', // images/session/session_icon_16.png
  'e54f14c96510775d3e6cc1da00fae39a58bbc542f151953c9965d18f6bb8eb5b', // images/session/session_icon_32.png
  '0a2a22bc94601b94c1a026c7dec37f77b2a9c1cdd9c50b27fd10b79688d093ed', // images/hero.png
  '807677827236ff8f5a9d2f241f38d89e0312769c70337145426825e8f4fe5332', // build/icon.ico
  '22292fc37a8c34f63fffbba59059aa4587becc0882e90fd8ba659b6cd6118d79', // build/icon-linux.icns
  'e1794bf1f8341a95a5ddc6959ea553e358fa7296a2014cfb7da0699237bbd5bc', // build/icon-mac.icns
  '7e5ae78e581690e2b80f999362065bf7fc404356d29588280831d704e98fd6d2', // build/icons/icon_1024x1024.png
  'db34e11243a7ea6e4f72b0d00c30260be92e1e320274e8a28a6d6d72db60c750', // build/icons/icon_128x128.png
  'c5dec55841950a5da53e8937c942df3ac68ff36a8e95937bc029936a07fc16b5', // build/icons/icon_16x16.png
  'f8ae5d5f5e7e61732b644c79b5e5b69d02e791fd965b0284d3e9bb2ed327753e', // build/icons/icon_256x256.png
  '1a31df4a9e40978e88fd0ed0b6a07b2d1f38e101e23247b58077e7bb5396211d', // build/icons/icon_32x32.png
  '4b2f13c52a77674773c046f5dada347dec3086ff66db1b5aacfb570353bba308', // build/icons/icon_48x48.png
  'd85abe3a5393f76046031e4ddd8df42ed191de3c5b7e6670ea906e6382c3dc44', // build/icons/icon_512x512.png
  '0bfb24040d60fcf9e9eaea86b103b00359e07bfa71ff44a8193d049f93edd9f6', // build/icons/icon_64x64.png
  '2202d3ab0b49bad617bc74dfc47ab8d679ac07e7966602e2503ca2eda86fab5b', // build/installer-sidebar.bmp
  '541472b47c284689d05440334035eda0265973592146de7bc858ad8bac05e562', // build/session_icon_source_1024px.png
];

/** The first strokes of Session's mark and lettering, as its icon component drew them */
const STROKES_OF_SESSION = ['m25.08 17.26-6.21-3.4', 'm27.35 20.56-6.52-4.03', 'M0 68h26c-1 7'];

describe('our own face', () => {
  function findRoot(from: string): string {
    return fs.existsSync(path.join(from, 'build', 'installer.nsh'))
      ? from
      : findRoot(path.dirname(from));
  }
  const root = findRoot(__dirname);
  const read = (file: string) => fs.readFileSync(path.join(root, file));
  const filesBelow = (folder: string): Array<string> =>
    fs.readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap(entry => {
      const name = path.join(folder, entry.name);
      return entry.isDirectory() ? filesBelow(name) : [name];
    });
  const sizeOfPng = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];

  it('ships no picture with the mark or the name of Session', () => {
    const left = [...filesBelow('images'), ...filesBelow('build')].filter(file =>
      PICTURES_OF_SESSION.includes(createHash('sha256').update(read(file)).digest('hex'))
    );
    expect(left).to.deep.equal([]);
  });

  it('draws no mark of Session itself', () => {
    const drawn = Object.values(icons).flatMap(icon => icon.path);
    STROKES_OF_SESSION.forEach(stroke => {
      expect(drawn.filter(one => one.startsWith(stroke))).to.deep.equal([]);
    });
  });

  it('asks for no picture of Session, and every picture it asks for is there', () => {
    const sources = filesBelow('ts').filter(
      file => /\.tsx?$/.test(file) && !file.startsWith(path.join('ts', 'test'))
    );
    const asked = [...sources, 'background.html', 'password.html', 'about.html'].flatMap(file =>
      [
        ...read(file)
          .toString()
          .matchAll(/['"(](images\/[\w./-]+)['")]/g),
      ].map(found => found[1])
    );
    expect(asked).to.include('images/brand/icon.png');
    asked.forEach(picture => {
      expect(picture).to.not.match(/^images\/session\//);
      expect(fs.existsSync(path.join(root, picture)), picture).to.equal(true);
    });
  });

  it('has the pictures for the tray, whose path is put together at run time', () => {
    const tray = read('ts/node/tray_icon.ts').toString();
    const [, folder] = /'images', '(\w+)', iconFile/.exec(tray) ?? [];
    expect(folder).to.equal('brand');
    const names = [...tray.matchAll(/'(\w+\.png)'/g)].map(found => found[1]);
    expect(names).to.have.length(2);
    names.forEach(name => {
      expect(fs.existsSync(path.join(root, 'images', folder, name)), name).to.equal(true);
    });
  });

  it('shows the same mark in the program, while it loads and in the picture file', () => {
    const [, mark] = /<path d="([^"]+)"/.exec(read('images/brand/mark.svg').toString()) ?? [];
    expect(mark).to.be.a('string').that.is.not.empty;
    expect(icons.brand.path).to.equal(mark);
    ['background.html', 'password.html'].forEach(page => {
      const html = read(page).toString();
      expect(html).to.contain(`d="${mark}"`);
      expect(html).to.match(new RegExp(`class="session-text-logo">${APP_NAME}<`));
    });
  });

  it('has the icon of the program in every size its name says', () => {
    const pngs = filesBelow(path.join('build', 'icons'));
    expect(pngs).to.have.length(8);
    pngs.forEach(file => {
      const [, width, height] = /[/\\](\d+)x(\d+)\.png$/.exec(file) ?? [];
      expect(sizeOfPng(read(file)), file).to.deep.equal([Number(width), Number(height)]);
    });
    expect(sizeOfPng(read('images/brand/icon_16.png'))).to.deep.equal([16, 16]);
    expect(sizeOfPng(read('images/brand/icon_32.png'))).to.deep.equal([32, 32]);
  });

  it('has whole icon files for Windows, Mac and Linux', () => {
    const ico = read('build/icon.ico');
    const inIco = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
      const at = 6 + 16 * i;
      expect(ico.readUInt32LE(at + 12) + ico.readUInt32LE(at + 8)).to.be.at.most(ico.length);
      return ico[at] || 256;
    });
    expect(inIco).to.include.members([16, 32, 48, 256]);
    const icns = read('build/icon-mac.icns');
    expect(icns.toString('latin1', 0, 4)).to.equal('icns');
    expect(icns.readUInt32BE(4)).to.equal(icns.length);
    // electron-builder passes over every other name in the folder for Linux, without a word
    fs.readdirSync(path.join(root, 'build', 'icons')).forEach(name =>
      expect(name).to.match(/^\d+x\d+\.png$/)
    );
  });

  it('names Session, its makers and its licence as what it is built on', () => {
    expect(BUILT_ON.text).to.match(/Session Desktop/);
    expect(BUILT_ON.text).to.match(/Session Technology Foundation/);
    expect(BUILT_ON.text).to.match(/GPL-3\.0/);
    expect(BUILT_ON.text).to.match(/not a product of/);
    expect(BUILT_ON.source).to.equal('https://github.com/session-foundation/session-desktop');
    const about = read('ts/components/AboutView.tsx').toString();
    expect(about).to.contain('{BUILT_ON.text}').and.to.contain('{BUILT_ON.source}');
  });
});
