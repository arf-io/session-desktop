import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PARTS, partsOf, select, testFiles } from './parts.mjs';

const TWO = { a: { tests: ['ts/test/a/'] }, b: { tests: ['ts/test/b/'] } };

test('every test file of the program is in exactly one part', () => {
  const files = testFiles();
  assert.ok(files.length > 100);
  assert.deepEqual(select([], files), files);
  const each = Object.keys(PARTS).flatMap(name => select([name], files));
  assert.deepEqual(each.sort(), files);
});

test('every folder that a part names holds a test', () => {
  const files = testFiles();
  Object.values(PARTS).forEach(({ tests }) =>
    tests.forEach(folder =>
      assert.ok(
        files.some(file => file.startsWith(folder)),
        folder
      )
    )
  );
});

test('gives only the tests of the parts that are named', () => {
  const files = ['ts/test/a/one_test.ts', 'ts/test/b/two_test.ts'];
  assert.deepEqual(select(['b'], files, TWO), ['ts/test/b/two_test.ts']);
});

test('refuses a part that is not there, and a test that no part or two parts claim', () => {
  assert.throws(() => select(['c'], [], TWO), /no such part: c/);
  assert.throws(() => select([], ['ts/test/new/x_test.ts'], TWO), /exactly one part.*new/);
  const twice = { ...TWO, c: { tests: ['ts/test/'] } };
  assert.deepEqual(partsOf('ts/test/a/x_test.ts', twice), ['a', 'c']);
  assert.throws(() => select(['a'], ['ts/test/a/x_test.ts'], twice), /exactly one part/);
});
