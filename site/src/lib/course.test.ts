// npm test: node --test, Node's own type stripping, no dependency.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  dueDate,
  emptyProgress,
  isProgress,
  markDone,
  minutesOf,
  planFor,
  regrade,
  unmarkDone,
  MAX_CARRY,
  type CourseData,
} from './course.ts';

const intervals = { A: [14, 60], B: [7, 30], C: [2, 7, 30], D: [1, 3, 7, 30] };
const data: CourseData = {
  weeks: 3,
  newByWeekday: [2, 1, 2, 1, 1, 3, 0],
  designDays: [1, 3],
  intervals,
  mocks: ['m1', 'm2', 'm3'],
  problems: Array.from({ length: 30 }, (_, i) => ({ id: i + 1, w: Math.floor(i / 10) + 1 })),
  design: Array.from({ length: 6 }, (_, i) => ({ id: i, w: Math.floor(i / 2) + 1 })),
};
const MON = '2027-01-04';

test('validation rejects every malformed field', () => {
  const good = emptyProgress(MON);
  assert.ok(isProgress(good));
  const bad = [
    { ...good, start: '2027-02-31' },
    { ...good, v: 2 },
    { ...good, items: { 'x:1': { hist: [] } } },
    { ...good, items: { 'p:1': { hist: [{ d: MON, g: 'E' }] } } },
    { ...good, items: { 'p:1': { done: 'soon', hist: [] } } },
    { ...good, log: { [MON]: { plan: ['p:1', 'z:2'] } } },
    { ...good, log: { [MON]: { min: 1441 } } },
    { ...good, log: { [MON]: { min: Number.NaN } } },
    { ...good, log: { [MON]: { note: 'x'.repeat(2001) } } },
    { ...good, log: { notaday: {} } },
    null,
    [],
  ];
  for (const value of bad) {
    assert.equal(isProgress(value), false, JSON.stringify(value));
  }
});

test('re-tick adds no duplicate, uncheck removes the done attempt, regrade edits the done day', () => {
  const p = emptyProgress(MON);
  markDone(p, 'p:1', MON, 'B');
  markDone(p, 'p:1', MON, 'B');
  assert.equal(p.items['p:1'].hist.length, 1);
  p.items['p:1'].hist.push({ d: addDays(MON, 7), g: 'A' });
  regrade(p, 'p:1', 'C');
  assert.deepEqual(p.items['p:1'].hist, [{ d: MON, g: 'C' }, { d: addDays(MON, 7), g: 'A' }]);
  unmarkDone(p, 'p:1');
  assert.deepEqual(p.items['p:1'].hist, [{ d: addDays(MON, 7), g: 'A' }]);
  assert.equal(dueDate(p.items['p:1'], intervals), undefined, 'not done: no review');
});

test('due dates count calendar days across DST', () => {
  const p = emptyProgress('2027-03-01');
  markDone(p, 'p:1', '2027-03-10', 'B'); // US DST starts 2027-03-14
  assert.equal(dueDate(p.items['p:1'], intervals), '2027-03-17');
  p.items['p:1'].hist.push({ d: '2027-03-17', g: 'B' });
  assert.equal(dueDate(p.items['p:1'], intervals), '2027-04-16');
  p.items['p:1'].hist.push({ d: '2027-04-16', g: 'C' });
  assert.equal(dueDate(p.items['p:1'], intervals), '2027-04-18', 'a change restarts the schedule');
});

test('grade D is valid, comes back next day, and any grade change restarts', () => {
  const p = emptyProgress(MON);
  markDone(p, 'p:1', MON, 'D');
  assert.ok(isProgress(p));
  assert.equal(dueDate(p.items['p:1'], intervals), addDays(MON, 1));
  p.items['p:1'].hist.push({ d: addDays(MON, 1), g: 'D' }, { d: addDays(MON, 4), g: 'D' });
  assert.equal(dueDate(p.items['p:1'], intervals), addDays(MON, 11));
  p.items['p:1'].hist.push({ d: addDays(MON, 11), g: 'C' });
  assert.equal(dueDate(p.items['p:1'], intervals), addDays(MON, 13), 'D to C restarts at C');
  p.items['p:1'].hist.push({ d: addDays(MON, 13), g: 'D' });
  assert.equal(dueDate(p.items['p:1'], intervals), addDays(MON, 14), 'C to D restarts');
});

test('carry-over is capped, oldest first', () => {
  const p = emptyProgress(MON);
  const old = Array.from({ length: 9 }, (_, i) => `p:${i + 1}`);
  p.log[MON] = { plan: old };
  const tue = planFor(data, p, addDays(MON, 1));
  assert.deepEqual(tue.ids.slice(0, MAX_CARRY), old.slice(0, MAX_CARRY));
  assert.equal(tue.ids.filter((id) => id.startsWith('p:')).length, MAX_CARRY + 1);
});

test('Sundays alternate between off and reviews plus quizzes', () => {
  const p = emptyProgress(MON);
  const sun1 = addDays(MON, 6);
  const sun2 = addDays(MON, 13);
  markDone(p, 'p:1', addDays(MON, -1), 'C');
  markDone(p, 'd:0', addDays(MON, 1));
  const first = planFor(data, p, sun1);
  assert.equal(first.off, false);
  assert.ok(first.ids.includes('r:1') && first.ids.includes('q:0'));
  assert.ok(!first.ids.some((id) => id.startsWith('p:')), 'no new problems on Sunday');
  assert.deepEqual(planFor(data, p, sun2), { ids: [], off: true });
});

test('past unopened days are planned from the weekday rule', () => {
  const p = emptyProgress(MON);
  const tue = planFor(data, p, addDays(MON, 1));
  assert.deepEqual(tue.ids, ['p:1', 'd:0']);
  assert.equal(minutesOf(tue.ids), 95);
  const sat = planFor(data, p, addDays(MON, 5));
  assert.deepEqual(sat.ids, ['p:1', 'p:2', 'p:3', 'm:1']);
});
