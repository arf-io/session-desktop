import type { WebContents } from 'electron';

type Page = Pick<WebContents, 'send'> & {
  on(event: 'render-process-gone', listener: () => void): unknown;
  on(event: 'ipc-message', listener: (event: unknown, channel: string) => void): unknown;
  on(
    event: 'did-start-navigation',
    listener: (details: { isMainFrame: boolean; isSameDocument: boolean }) => void
  ): unknown;
};

/**
 * What `preload.js` sends as soon as it listens. That a page is loaded does not say so: when the files of the
 * program are gone, because an AppImage without FUSE has deleted them, an empty page is loaded in its place.
 */
export const PAGE_LISTENS = 'page-listens';

/**
 * Tells the page of a window something that it must not miss. Electron does not keep a message for a page
 * that is still loading: it is lost. That made the program wait a whole minute for an answer when it was
 * asked to end while it was starting, for example because the computer was shut down. Here the message
 * waits until the page listens, also when the page is loaded anew. To be called before the page is loaded.
 *
 * A page may also never come to listen. With `patience` the message is
 * then dropped after `within` milliseconds, and `orElse` is called.
 */
export function tellWhenItListens(
  page: Page
): (channel: string, patience?: { within: number; orElse: () => void }) => void {
  let listens = false;
  const waiting = new Set<string>();

  page.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) {
      listens = false;
    }
  });
  page.on('render-process-gone', () => {
    listens = false;
  });
  page.on('ipc-message', (_event, said) => {
    if (said !== PAGE_LISTENS) {
      return;
    }
    listens = true;
    const channels = [...waiting];
    waiting.clear();
    channels.forEach(channel => page.send(channel));
  });

  return (channel, patience) => {
    if (listens) {
      page.send(channel);
      return;
    }
    waiting.add(channel);
    if (patience) {
      setTimeout(() => {
        if (waiting.delete(channel)) {
          patience.orElse();
        }
      }, patience.within);
    }
  };
}
