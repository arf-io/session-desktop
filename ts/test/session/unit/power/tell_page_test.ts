import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';

import { expect } from 'chai';
import Sinon from 'sinon';

import { PAGE_LISTENS, tellWhenItListens } from '../../../../mains/tell_page';

class MadeUpPage extends EventEmitter {
  public heard: Array<string> = [];
  public send(channel: string) {
    this.heard.push(channel);
  }
  /** what our preload script sends once it listens */
  public says(channel = PAGE_LISTENS) {
    this.emit('ipc-message', {}, channel);
  }
  public load() {
    this.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  }
}

describe('what the page must not miss', () => {
  let page: MadeUpPage;
  let tell: ReturnType<typeof tellWhenItListens>;

  beforeEach(() => {
    page = new MadeUpPage();
    tell = tellWhenItListens(page as any);
  });

  it('is told at once when the page listens', () => {
    page.load();
    page.says();
    tell('end');
    expect(page.heard).to.deep.equal(['end']);
  });

  it('waits while the page is loading, and before that', () => {
    tell('end');
    page.load();
    tell('other');
    expect(page.heard).to.deep.equal([]);
    page.says();
    expect(page.heard).to.deep.equal(['end', 'other']);
  });

  it('is told once, however often it was asked for meanwhile', () => {
    tell('end');
    tell('end');
    page.says();
    page.load();
    page.says();
    expect(page.heard).to.deep.equal(['end']);
  });

  it('waits again when the page is loaded anew', () => {
    page.says();
    page.load();
    tell('end');
    expect(page.heard).to.deep.equal([]);
    page.says();
    expect(page.heard).to.deep.equal(['end']);
  });

  it('does not wait for a frame in the page, or for a jump within it', () => {
    page.says();
    page.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
    page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
    tell('end');
    expect(page.heard).to.deep.equal(['end']);
  });

  describe('when the page never comes to listen', () => {
    let clock: Sinon.SinonFakeTimers;
    const gaveUp = Sinon.stub();

    beforeEach(() => {
      gaveUp.reset();
      clock = Sinon.useFakeTimers();
    });
    afterEach(() => clock.restore());

    it('says so after the time that it was given, and tells the page nothing any more', () => {
      page.load();
      tell('end', { within: 5000, orElse: gaveUp });
      clock.tick(4999);
      expect(gaveUp.callCount).to.equal(0);
      clock.tick(1);
      expect(gaveUp.callCount).to.equal(1);
      page.says();
      expect(page.heard).to.deep.equal([]);
    });

    it('does not give up on a page that listens in time, or already', () => {
      tell('end', { within: 5000, orElse: gaveUp });
      clock.tick(4000);
      page.says();
      tell('other', { within: 5000, orElse: gaveUp });
      clock.tick(60000);
      expect(page.heard).to.deep.equal(['end', 'other']);
      expect(gaveUp.callCount).to.equal(0);
    });

    /** Seen on 28 December 2026: the files of the program were gone, and an empty page was there and "ready". */
    it('is not taken in by a page that is loaded without our script', () => {
      page.load();
      page.emit('dom-ready');
      page.emit('did-finish-load');
      page.says('something else');
      tell('end', { within: 5000, orElse: gaveUp });
      clock.tick(5000);
      expect(page.heard).to.deep.equal([]);
      expect(gaveUp.callCount).to.equal(1);
    });

    it('counts a page whose process is gone as one that does not listen', () => {
      page.says();
      page.emit('render-process-gone');
      tell('end', { within: 5000, orElse: gaveUp });
      clock.tick(5000);
      expect(page.heard).to.deep.equal([]);
      expect(gaveUp.callCount).to.equal(1);
    });
  });

  it('is said by the preload script, after it has begun to listen', () => {
    const preload = fs.readFileSync(
      path.resolve(__dirname, '../../../../../../preload.js'),
      'utf8'
    );
    const listens = preload.indexOf("ipc.on('get-ready-for-shutdown'");
    expect(listens).to.be.greaterThan(0);
    expect(preload.indexOf(`ipc.send('${PAGE_LISTENS}')`)).to.be.greaterThan(listens);
  });

  it('is how the program asks its page to end', () => {
    const root = path.resolve(__dirname, '../../../../../..'); // from app/, where the tests are run
    const main = fs.readFileSync(path.join(root, 'ts/mains/main_node.ts'), 'utf8');
    expect(main).to.not.include("send('get-ready-for-shutdown')");
    expect(main).to.include("tellMainPage?.('get-ready-for-shutdown', {");
    // before the page is loaded, or its first "dom-ready" could be missed
    const watched = main.indexOf('tellMainPage = tellWhenItListens(mainWindow.webContents)');
    expect(watched).to.be.greaterThan(main.indexOf('mainWindow = new BrowserWindow('));
    expect(watched).to.be.lessThan(main.indexOf('mainWindow?.loadURL(urlToLoad)'));
  });
});
