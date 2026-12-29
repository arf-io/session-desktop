/* global document, window */
/* eslint-disable @typescript-eslint/no-var-requires */

const { ipcRenderer } = require('electron');

// The page has no script of its own: this fills it, and gives nothing to the page.
window.addEventListener('DOMContentLoaded', () => {
  const byId = id => document.getElementById(id);
  const answer = password => {
    byId('form').hidden = true;
    byId('password').value = '';
    ipcRenderer.send('copy-window-answer', password);
  };
  byId('form').addEventListener('submit', event => {
    event.preventDefault();
    answer(byId('password').value);
  });
  byId('skip').addEventListener('click', () => answer(null));

  ipcRenderer.on('copy-window-show', (_event, { title, text, password, progress }) => {
    byId('title').textContent = title;
    byId('text').textContent = text;
    byId('form').hidden = !password;
    byId('progress').hidden = !!password;
    byId('progress').value = progress || 0;
    if (password) {
      byId('password').focus();
    }
  });
});
