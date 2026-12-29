import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

test('main asks for a check that only a pull into main starts', () => {
  const workflow = fs.readFileSync(
    new URL('../.forgejo/workflows/ci.yml', import.meta.url),
    'utf8'
  );
  assert.deepEqual(workflow.match(/(?<=\n {4}name: ).*/g), [
    "${{ github.base_ref == 'main' && 'Tests and coverage for main' || 'Tests and coverage' }}",
  ]);
});
