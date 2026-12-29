import assert from 'node:assert/strict';
import { test } from 'node:test';

import { changedLines, codeLines, isProgram, measure } from './changed-lines.mjs';

const DIFF = `--- a/ts/a.ts
+++ b/ts/a.ts
@@ -1,0 +2,2 @@ x
+one();
+two();
@@ -9 +10 @@
+three();
--- a/ts/gone.ts
+++ /dev/null
@@ -1,3 +0,0 @@
`;
const statement = (line, times) => ({
  statementMap: { 0: { start: { line }, end: { line } } },
  s: { 0: times },
});

test('reads the changed lines, and none of a file that is gone', () => {
  assert.deepEqual(changedLines(DIFF), { 'ts/a.ts': [2, 3, 10] });
});

test('counts code, not comments, blank lines or lone brackets', () => {
  assert.deepEqual([...codeLines('a();\n\n// b\n/* c\nd */\n});\n{/* e */}\nf();')], [1, 8]);
});

test('counts the program and not its tests or types', () => {
  assert.deepEqual(
    ['ts/a.ts', 'ts/b.tsx', 'ts/test/a_test.ts', 'ts/c.d.ts', 'ci/x.mjs'].map(isProgram),
    [true, true, false, false, false]
  );
});

test('a line that did not run, and a file that no test loads, count against it', () => {
  const read = () => 'x();\n'.repeat(10);
  const row = coverage => measure(DIFF, coverage, read, '/r')[0];
  assert.deepEqual(row({ '/r/ts/a.ts': statement(3, 1) }), {
    file: 'ts/a.ts',
    hit: 1,
    all: 3,
    loaded: true,
  });
  assert.equal(row({ '/r/ts/a.ts': statement(3, 0) }).hit, 0);
  assert.deepEqual(row({}), { file: 'ts/a.ts', hit: 0, all: 3, loaded: false });
});
