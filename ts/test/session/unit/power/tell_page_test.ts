import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';

import { expect } from 'chai';

import { tellWhenItListens } from '../../../../mains/tell_page';

class MadeUpPage extends EventEmitter {
  public heard: Array<string> = [];
  public send(channel: string) {
    this.heard.push(channel);
  }
  public load() {
    this.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  }
}

describe('what the page must not miss', () => {
  let page: MadeUpPage;
  let tell: (channel: string) => void;

  beforeEach(() => {
    page = new MadeUpPage();
    tell = tellWhenItListens(page as any);
  });

  it('is told at once when the page listens', () => {
    page.load();
    page.emit('dom-ready');
    tell('end');
    expect(page.heard).to.deep.equal(['end']);
  });

  it('waits while the page is loading, and before that', () => {
    tell('end');
    page.load();
    tell('other');
    expect(page.heard).to.deep.equal([]);
    page.emit('dom-ready');
    expect(page.heard).to.deep.equal(['end', 'other']);
  });

  it('is told once, however often it was asked for meanwhile', () => {
    tell('end');
    tell('end');
    page.emit('dom-ready');
    page.load();
    page.emit('dom-ready');
    expect(page.heard).to.deep.equal(['end']);
  });

  it('waits again when the page is loaded anew', () => {
    page.emit('dom-ready');
    page.load();
    tell('end');
    expect(page.heard).to.deep.equal([]);
    page.emit('dom-ready');
    expect(page.heard).to.deep.equal(['end']);
  });

  it('does not wait for a frame in the page, or for a jump within it', () => {
    page.emit('dom-ready');
    page.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
    page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
    tell('end');
    expect(page.heard).to.deep.equal(['end']);
  });

  it('is how the program asks its page to end', () => {
    const root = path.resolve(__dirname, '../../../../../..'); // from app/, where the tests are run
    const main = fs.readFileSync(path.join(root, 'ts/mains/main_node.ts'), 'utf8');
    expect(main).to.not.include("send('get-ready-for-shutdown')");
    expect(main).to.include("tellMainPage?.('get-ready-for-shutdown')");
    // before the page is loaded, or its first "dom-ready" could be missed
    const watched = main.indexOf('tellMainPage = tellWhenItListens(mainWindow.webContents)');
    expect(watched).to.be.greaterThan(main.indexOf('mainWindow = new BrowserWindow('));
    expect(watched).to.be.lessThan(main.indexOf('mainWindow?.loadURL(urlToLoad)'));
  });
});
