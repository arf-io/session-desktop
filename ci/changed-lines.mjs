// changed-lines.mjs DIFF COVERAGE GOAL : how many of the lines that a diff changes were run by the tests.
// A changed file that no test loads counts as not run at all. Tests, types and comments do not count.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** File to the numbers of its changed lines, from `git diff -U0`. */
export function changedLines(diff) {
  const changed = {};
  let file = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      file = line === '+++ /dev/null' ? null : line.slice(6);
    }
    const [, from, count = '1'] = /^@@ .* \+(\d+)(?:,(\d+))? @@/.exec(line) ?? [];
    if (from && file) {
      changed[file] ??= [];
      for (let i = 0; i < Number(count); i++) {
        changed[file].push(Number(from) + i);
      }
    }
  }
  return changed;
}

export const isProgram = file =>
  /^ts\/.*\.tsx?$/.test(file) && !file.startsWith('ts/test/') && !file.endsWith('.d.ts');

/** The numbers of the lines that hold code: no blank ones, no comments, no lone brackets. */
export function codeLines(source) {
  const out = new Set();
  let inComment = false;
  source.split('\n').forEach((text, i) => {
    const line = text.trim();
    if (line.startsWith('/*') || line.startsWith('{/*')) {
      inComment = true;
    }
    if (line && !inComment && !line.startsWith('//') && !/^[\])};,(]+$/.test(line)) {
      out.add(i + 1);
    }
    if (inComment && line.includes('*/')) {
      inComment = false;
    }
  });
  return out;
}

export function measure(diff, coverage, read, root) {
  return Object.entries(changedLines(diff))
    .filter(([file]) => isProgram(file))
    .map(([file, lines]) => {
      const code = codeLines(read(file));
      const known = coverage[path.join(root, file)];
      const run = new Set();
      Object.entries(known?.statementMap ?? {}).forEach(([i, { start, end }]) => {
        for (let n = start.line; n <= end.line && known.s[i] > 0; n++) {
          run.add(n);
        }
      });
      const counted = lines.filter(n => code.has(n));
      const hit = counted.filter(n => run.has(n)).length;
      return { file, hit, all: counted.length, loaded: !!known };
    })
    .filter(({ all }) => all > 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [diff, report, goal] = process.argv.slice(2);
  const coverage = JSON.parse(readFileSync(report, 'utf8'));
  const rows = measure(
    readFileSync(diff, 'utf8'),
    coverage,
    file => readFileSync(file, 'utf8'),
    process.cwd()
  ).sort((a, b) => b.all - b.hit - (a.all - a.hit));
  rows.forEach(({ file, hit, all, loaded }) =>
    console.log(`${`${hit}/${all}`.padStart(11)}  ${file}${loaded ? '' : '  (no test loads it)'}`)
  );
  const all = rows.reduce((sum, row) => sum + row.all, 0);
  const hit = rows.reduce((sum, row) => sum + row.hit, 0);
  const percent = all ? (100 * hit) / all : 100;
  console.log(
    `changed lines that were run: ${hit} of ${all}, ${percent.toFixed(1)} % (goal ${goal} %)`
  );
  process.exit(percent >= Number(goal) ? 0 : 1);
}
