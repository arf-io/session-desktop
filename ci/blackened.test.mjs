import assert from 'node:assert/strict';
import { test } from 'node:test';

import { blackened } from './blackened.mjs';

test('no key and no account is left in a log', () => {
  const key = '0123456789abcdef'.repeat(4);
  assert.equal(
    blackened(`account 05${key}, key "${key.toUpperCase()}"\nend`),
    'account [blackened], key "[blackened]"\nend'
  );
});
test('the rest of a log stays as it is', () => {
  const line = '[17690:1229/014320.001719:ERROR:dbus/bus.cc:406] Failed, at 59534fff7';
  assert.equal(blackened(line), line);
});
