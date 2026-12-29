import assert from 'node:assert/strict';
import { test } from 'node:test';

import { verdict } from './start-often.mjs';

const READY = '{"level":30,"msg":"app ready"}';

test('tells a start that is ready from one that crashed, ended or says nothing', () => {
  assert.equal(verdict(READY, '', 0), 'ready');
  assert.equal(verdict('', '', 0), 'silent');
  assert.equal(verdict('', 'SIGSEGV', 0), 'ended (SIGSEGV)');
  assert.equal(verdict('', '', 1), 'crashed');
});

test('a crash after "ready" is still a crash', () => {
  assert.equal(verdict(READY, '', 1), 'crashed');
});
