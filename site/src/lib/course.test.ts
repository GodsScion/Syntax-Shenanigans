// npm test: node --test, Node's own type stripping, no dependency.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  appendText,
  dueDate,
  dueOn,
  parseLog,
  planFor,
  startOf,
  studyDay,
  streak,
  type CourseData,
  type Row,
} from './course.ts';

// Tests of behaviour removed with the localStorage store, and what covers each now:
//  - validation rejects every malformed field: parseLog tests below (bad lines skipped, header, BOM); no stored JSON to validate.
//  - re-tick adds no duplicate, uncheck removes the done attempt, regrade edits the done day: dropped, the log is append-only.
//  - grade D is valid, comes back next day, and any grade change restarts: 'a change of grade restarts the schedule, D included'.
//  - carry-over is capped, oldest first: dropped, an unfinished new problem stays first by itself ('plan: new problems in course order').
//  - Sundays alternate between off and reviews plus quizzes: 'Sundays alternate between reviews and off'; quizzes need no log row.
//  - past unopened days are planned from the weekday rule: every day is now planned from the log, see 'plan:' and the history tables.

const intervals = { A: [14, 60], B: [7, 30], C: [2, 7, 30], D: [1, 3, 7, 30] };
const data: CourseData = {
  weeks: 3,
  newByWeekday: [2, 1, 2, 1, 1, 3, 0],
  intervals,
  problems: Array.from({ length: 30 }, (_, i) => ({ id: i + 1 })),
  designDays: [1, 3],
  design: Array.from({ length: 6 }, (_, i) => ({ id: i, w: Math.floor(i / 2) + 1 })),
  mocks: ['m1', 'm2', 'm3'],
};
const MON = '2027-01-04';
const row = (d: string, id: number, g: Row['g']): Row => ({ d, id: String(id), g });

test('parses LF, CRLF, mixed endings, a BOM and a trailing blank line', () => {
  const text = '﻿2030-03-04,704,B\r\n2030-03-05,1,A\n2030-03-06,2,C\r\n\r\n';
  assert.deepEqual(parseLog(text), {
    rows: [row('2030-03-04', 704, 'B'), row('2030-03-05', 1, 'A'), row('2030-03-06', 2, 'C')],
    skipped: 0,
  });
});

test('a header row is ignored, other bad lines are counted', () => {
  const { rows, skipped } = parseLog('date,problem,grade\n2030-03-04,704,B\n2026-02-31,5,A\n2030-03-04,5,E\nnonsense\n');
  assert.equal(rows.length, 1);
  assert.equal(skipped, 3);
  assert.deepEqual(parseLog('2030-03-04,704\n'), { rows: [], skipped: 1 });
});

test('an empty file has no rows and no complaints', () => {
  assert.deepEqual(parseLog(''), { rows: [], skipped: 0 });
  assert.deepEqual(parseLog('\r\n'), { rows: [], skipped: 0 });
});

test('append keeps the file line ending and never edits existing text', () => {
  const next = row('2030-03-11', 704, 'B');
  assert.equal(appendText('', next), '2030-03-11,704,B\n');
  assert.equal(appendText('2030-03-04,1,A\n', next), '2030-03-11,704,B\n');
  assert.equal(appendText('2030-03-04,1,A\r\n', next), '2030-03-11,704,B\r\n');
  assert.equal(appendText('2030-03-04,1,A\r\n2030-03-05,2,A', next), '\r\n2030-03-11,704,B\r\n', 'no trailing newline: finish the last line first');
  assert.equal(appendText('a\r\nb\nc\r\n', next), '2030-03-11,704,B\r\n', 'mixed endings: follow the last one');
});

test('due dates count calendar days across DST and retire after the last step', () => {
  const rows = [row('2027-03-10', 1, 'B')]; // US DST starts 2027-03-14
  assert.equal(dueDate(rows, intervals), '2027-03-17');
  rows.push(row('2027-03-17', 1, 'B'));
  assert.equal(dueDate(rows, intervals), '2027-04-16');
  rows.push(row('2027-04-16', 1, 'B'));
  assert.equal(dueDate(rows, intervals), undefined, 'B has two steps');
});

test('a change of grade restarts the schedule, D included', () => {
  const rows = [row(MON, 1, 'D'), row(addDays(MON, 1), 1, 'D'), row(addDays(MON, 4), 1, 'D')];
  assert.equal(dueDate(rows, intervals), addDays(MON, 11));
  rows.push(row(addDays(MON, 11), 1, 'C'));
  assert.equal(dueDate(rows, intervals), addDays(MON, 13), 'D to C restarts at C');
  rows.push(row(addDays(MON, 13), 1, 'D'));
  assert.equal(dueDate(rows, intervals), addDays(MON, 14), 'C to D restarts');
});

test('logging the same problem twice on one day counts as two steps, as srs.py does', () => {
  assert.equal(dueDate([row(MON, 1, 'C'), row(MON, 1, 'C')], intervals), addDays(MON, 7));
});

test('plan: new problems in course order, an unfinished one stays first, reviews follow', () => {
  const tue = addDays(MON, 1);
  assert.deepEqual(planFor(data, [], tue, MON).ids, ['p:1']);
  const rows = [row(MON, 1, 'C'), row(MON, 2, 'A')];
  assert.deepEqual(planFor(data, rows, tue, MON).ids, ['p:3'], 'logged problems leave the new list');
  assert.deepEqual(planFor(data, rows, addDays(MON, 2), MON).ids, ['p:3', 'p:4', 'r:1'], '1 is due 2 days after C');
  assert.deepEqual(planFor(data, [...rows, row(tue, 3, 'B')], tue, MON).ids, ['p:3'], 'a problem logged today stays planned, so today shows it done');
});

test('a backlog of more than 6 reviews takes one new slot', () => {
  const rows = Array.from({ length: 7 }, (_, i) => row(MON, 20 + i, 'D'));
  const tue = planFor(data, rows, addDays(MON, 1), MON);
  assert.equal(tue.ids.length, 7, 'Tuesday has 1 new, none left after the backlog cut');
  assert.deepEqual(dueOn(rows, intervals, addDays(MON, 1)), rows.map((r) => r.id));
});

test('Sundays alternate between reviews and off', () => {
  const rows = [row(addDays(MON, -1), 1, 'C')];
  const first = planFor(data, rows, addDays(MON, 6), MON);
  assert.equal(first.off, false);
  assert.deepEqual(first.ids, ['r:1']);
  assert.deepEqual(planFor(data, rows, addDays(MON, 13), MON), { ids: [], extras: [], off: true });
});

test('start is the first logged day, streak ends today or yesterday', () => {
  const rows = [row('2027-01-02', 1, 'A'), row('2027-01-03', 2, 'A'), row('2027-01-05', 3, 'A')];
  assert.equal(startOf(rows, MON), '2027-01-02');
  assert.equal(startOf([], MON), MON);
  assert.deepEqual(streak(rows, '2027-01-05'), { days: 3, passesLeft: 1 }, 'Jan 4 missed: one pass');
  assert.deepEqual(streak(rows, '2027-01-04'), { days: 2, passesLeft: 2 }, 'today not logged yet: counts back from yesterday');
  assert.deepEqual(streak([], '2027-01-07'), { days: 0, passesLeft: 2 });
});

test('a missed Sunday is free; a third missed weekday in a month breaks the streak', () => {
  // 2027-01-10 is a Sunday.
  const days = ['2027-01-08', '2027-01-09', '2027-01-11'];
  assert.deepEqual(streak(days.map((d, i) => row(d, i, 'A')), '2027-01-11'), { days: 3, passesLeft: 2 });
  const gappy = ['2027-01-04', '2027-01-06', '2027-01-08', '2027-01-12', '2027-01-13'].map((d, i) => row(d, i, 'A'));
  // Missed Jan 11 (pass 1), Jan 10 Sunday free, Jan 9 Sat (pass 2), Jan 7 Thu: no pass left.
  assert.deepEqual(streak(gappy, '2027-01-13'), { days: 3, passesLeft: 0 });
});

test('design topic on Tuesday and Thursday, mock on Saturday, from the course week', () => {
  assert.deepEqual(planFor(data, [], MON, MON).extras, []);
  assert.deepEqual(planFor(data, [], addDays(MON, 1), MON).extras, ['d:0']);
  assert.deepEqual(planFor(data, [], addDays(MON, 3), MON).extras, ['d:1']);
  assert.deepEqual(planFor(data, [], addDays(MON, 5), MON).extras, ['m:1']);
  assert.deepEqual(planFor(data, [], addDays(MON, 8), MON).extras, ['d:2'], 'week 2 Tuesday');
  assert.deepEqual(planFor(data, [], addDays(MON, 5 + 21), MON).extras, [], 'no mock after the last week');
});

test('study day is the Los Angeles day starting at 04:00, as srs.py study_day()', () => {
  assert.equal(studyDay(new Date('2026-12-08T11:59:00Z')), '2026-12-07', '03:59 PST is still yesterday');
  assert.equal(studyDay(new Date('2026-12-08T12:00:00Z')), '2026-12-08', '04:00 PST starts the day');
  assert.equal(studyDay(new Date('2027-07-08T10:59:00Z')), '2027-07-07', '03:59 PDT');
  assert.equal(studyDay(new Date('2027-07-08T11:00:00Z')), '2027-07-08', '04:00 PDT');
  assert.equal(studyDay(new Date('2026-12-08T07:30:00Z')), '2026-12-07', 'Tokyo afternoon is LA night');
  assert.equal(studyDay(new Date('2027-03-14T11:30:00Z')), '2027-03-14', 'spring-forward day, 04:30 PDT (matches srs.py)');
  assert.equal(studyDay(new Date('2027-11-07T10:30:00Z')), '2027-11-06', 'fall-back day, 02:30 PST (matches srs.py)');
});
