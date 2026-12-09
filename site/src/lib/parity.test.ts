// Parity with the owner's srs.py: due dates from course.ts must equal srs.py's due_date() on a synthetic fixture.
// sample-due.json was produced once with:
//   python3 scripts/srs_due_dates.py ../interview-prep/srs.py src/lib/fixtures/sample-log.csv
// The test also re-runs that command when srs.py is next to this repo (or at $SRS_PY), so drift in srs.py fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { byProblem, dueDate, parseLog } from './course.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const intervals = { A: [14, 60], B: [7, 30], C: [2, 7, 30], D: [1, 3, 7, 30] };
const fixture = here('./fixtures/sample-log.csv');
const srsPath = process.env.SRS_PY ?? here('../../../../interview-prep/srs.py');

function ours(): Record<string, string | null> {
  const { rows, skipped } = parseLog(readFileSync(fixture, 'utf8'));
  assert.equal(skipped, 0);
  return Object.fromEntries([...byProblem(rows)].sort().map(([id, e]) => [id, dueDate(e, intervals) ?? null]));
}

test('due dates equal the committed srs.py output', () => {
  assert.deepEqual(ours(), JSON.parse(readFileSync(here('./fixtures/sample-due.json'), 'utf8')));
});

test('due dates equal a live run of srs.py', { skip: !existsSync(srsPath) && 'srs.py not found' }, () => {
  const run = spawnSync('python3', ['-I', here('../../scripts/srs_due_dates.py'), srsPath, fixture], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(ours(), JSON.parse(run.stdout));
});
