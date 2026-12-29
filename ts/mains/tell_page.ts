import type { WebContents } from 'electron';

type Page = Pick<WebContents, 'send'> & {
  on(event: 'dom-ready', listener: () => void): unknown;
  on(
    event: 'did-start-navigation',
    listener: (details: { isMainFrame: boolean; isSameDocument: boolean }) => void
  ): unknown;
};

/**
 * Tells the page of a window something that it must not miss. Electron does not keep a message for a page
 * that is still loading: it is lost. That made the program wait a whole minute for an answer when it was
 * asked to end while it was starting, for example because the computer was shut down. Here the message
 * waits until the page listens, also when the page is loaded anew. To be called before the page is loaded.
 */
export function tellWhenItListens(page: Page): (channel: string) => void {
  let listens = false;
  const waiting = new Set<string>();

  page.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) {
      listens = false;
    }
  });
  // the preload script, which listens, has run by then
  page.on('dom-ready', () => {
    listens = true;
    const channels = [...waiting];
    waiting.clear();
    channels.forEach(channel => page.send(channel));
  });

  return channel => {
    if (listens) {
      page.send(channel);
    } else {
      waiting.add(channel);
    }
  };
}
