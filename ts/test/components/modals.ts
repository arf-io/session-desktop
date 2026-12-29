import Sinon from 'sinon';

/**
 * What a browser has and jsdom does not give us by itself; `SessionWrapperModal` cannot be shown
 * without it. Call `Sinon.restore()` afterwards.
 */
export function allowModals() {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '');
    };
  }
  if (typeof globalThis.MutationObserver === 'undefined') {
    globalThis.MutationObserver = window.MutationObserver;
  }
  // jsdom has no layout, so the focus trap takes every button for a hidden one
  Sinon.stub(Element.prototype, 'getClientRects').returns([{}] as unknown as DOMRectList);
}
