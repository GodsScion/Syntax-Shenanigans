/**
 * Course progress: the pure rules behind /course. The page script owns the DOM and the file;
 * everything that decides a plan, a due date or what a log line means lives here, so
 * `npm test` can run it under plain Node.
 *
 * The only record is the learner's own log.csv, one line per attempt: `YYYY-MM-DD,<problem id>,<A|B|C|D>`.
 * Plan item ids: `p:<leetcode id>` a new problem, `r:<leetcode id>` a due review.
 */

export type Grade = 'A' | 'B' | 'C' | 'D';
export interface Row {
  d: string;
  id: string;
  g: Grade;
}
export interface CourseData {
  weeks: number;
  newByWeekday: number[];
  intervals: Record<Grade, number[]>;
  problems: { id: number }[];
  designDays: number[];
  design: { id: number; w: number }[];
  mocks: string[];
}
export interface DayPlan {
  /** Problems to log: `p:<id>` new, `r:<id>` review. */
  ids: string[];
  /** The day's design topic `d:<id>` and Saturday mock `m:<week>`: shown, never tracked, the log has no line for them. */
  extras: string[];
  off: boolean;
}

export const MINUTES = { p: 35, r: 10, d: 60, m: 90 } as const;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const GRADE_RE = /^[ABCD]$/;

/** Local calendar date as YYYY-MM-DD. */
export function iso(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** A real calendar day, not just the right shape (rejects 2026-02-31). */
export function isDay(value: unknown): value is string {
  return typeof value === 'string' && DAY_RE.test(value) && iso(parseDay(value)) === value;
}

export function addDays(day: string, n: number): string {
  const date = parseDay(day);
  date.setDate(date.getDate() + n);
  return iso(date);
}

/** Whole days between two dates; rounding absorbs the 23 or 25 hour DST days. */
export function daysBetween(from: string, to: string): number {
  return Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / 86_400_000);
}

/** 1-based course week for a day; 0 before the start. */
export function weekOf(start: string, day: string): number {
  const days = daysBetween(start, day);
  return days < 0 ? 0 : Math.floor(days / 7) + 1;
}

/**
 * The study day srs.py logs under: America/Los_Angeles wall clock, the day starting at 04:00.
 * Mirrors study_day(): subtract 4 h from the wall-clock time (not from the instant), keep its date.
 */
export function studyDay(now: Date = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    })
      .formatToParts(now)
      .map((p) => [p.type, Number(p.value)]),
  );
  const wall = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour - 4, parts.minute));
  return wall.toISOString().slice(0, 10);
}

/** Monday = 0 … Sunday = 6, matching the exporter's weekday lists. */
export function weekday(day: string): number {
  return (parseDay(day).getDay() + 6) % 7;
}


export interface ParsedLog {
  rows: Row[];
  /** Non-blank lines that are not `date,id,grade`; a header row on line 1 is not counted. */
  skipped: number;
}

/** Reads log.csv text (LF or CRLF, BOM, optional header); bad lines are skipped, never fatal. */
export function parseLog(text: string): ParsedLog {
  const rows: Row[] = [];
  let skipped = 0;
  text
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .forEach((line, i) => {
      if (line.trim() === '') {
        return;
      }
      const [d, id, g, ...extra] = line.split(',').map((cell) => cell.trim());
      if (isDay(d) && /^\d+$/.test(id ?? '') && GRADE_RE.test(g ?? '') && extra.length === 0) {
        rows.push({ d, id, g: g as Grade });
      } else if (i > 0 || isDay(d)) {
        skipped++;
      }
    });
  return { rows, skipped };
}

/** The text to append for one new attempt: keeps the file's own line ending and never touches existing lines. */
export function appendText(existing: string, row: Row): string {
  const eol = existing.match(/\r?\n/g)?.at(-1) ?? '\n';
  const lead = existing === '' || /\n$/.test(existing) ? '' : eol;
  return `${lead}${row.d},${row.id},${row.g}${eol}`;
}

/** Whether a typed problem id and grade can be logged. */
export function isLoggable(id: string, grade: string): boolean {
  return /^\d+$/.test(id) && GRADE_RE.test(grade);
}

export function byProblem(rows: Row[]): Map<string, Row[]> {
  const grouped = new Map<string, Row[]>();
  for (const row of rows) {
    grouped.set(row.id, [...(grouped.get(row.id) ?? []), row]);
  }
  return grouped;
}

/**
 * Next cold re-solve of one problem; undefined once retired. Same rule as the exporter's srs.py
 * due_date(): attempts in file order, the run of identical latest grades sets the step, so any
 * change of grade restarts the schedule at that grade's first interval.
 */
export function dueDate(attempts: Row[], intervals: Record<Grade, number[]>): string | undefined {
  const last = attempts[attempts.length - 1];
  let run = 0;
  for (let i = attempts.length - 1; i >= 0 && attempts[i].g === last.g; i--) {
    run++;
  }
  const gaps = intervals[last.g];
  return run <= gaps.length ? addDays(last.d, gaps[run - 1]) : undefined;
}

/** Day of the first logged attempt: the course starts when the learner does. */
export function startOf(rows: Row[], today: string): string {
  return rows.reduce((first, r) => (r.d < first ? r.d : first), today);
}

/** Sundays alternate, by course week: odd weeks are reviews, even weeks are off. */
export function isOffDay(start: string, day: string): boolean {
  return weekday(day) === 6 && weekOf(start, day) % 2 === 0;
}

/** Problem ids due a re-solve on `day`, from attempts before it, oldest due first (srs.py order). */
export function dueOn(rows: Row[], intervals: Record<Grade, number[]>, day: string): string[] {
  const due: [string, string][] = [];
  for (const [id, attempts] of byProblem(rows.filter((r) => r.d < day))) {
    const when = dueDate(attempts, intervals);
    if (when !== undefined && when <= day) {
      due.push([when, id]);
    }
  }
  return due.sort().map(([, id]) => id);
}

/** The design topic for a design day: the course week's topics in order, Tuesday's first. */
function designFor(data: CourseData, day: string, start: string): string[] {
  const slot = data.designDays.indexOf(weekday(day));
  const topic = slot < 0 ? undefined : data.design.filter((t) => t.w === weekOf(start, day))[slot];
  return topic ? [`d:${topic.id}`] : [];
}

/** Saturday's mock for the course week. */
function mockFor(data: CourseData, day: string, start: string): string[] {
  const week = weekOf(start, day);
  return weekday(day) === 5 && week >= 1 && week <= data.weeks ? [`m:${week}`] : [];
}

/**
 * The day's plan, derived from the log alone: new problems in course order that had no attempt before
 * that day (so an unfinished one stays first), then the due reviews; alternate Sundays are off.
 */
export function planFor(data: CourseData, rows: Row[], day: string, start: string): DayPlan {
  if (isOffDay(start, day)) {
    return { ids: [], extras: [], off: true };
  }
  const seen = new Set(rows.filter((r) => r.d < day).map((r) => r.id));
  const reviews = dueOn(rows, data.intervals, day);
  const newCount = Math.max(data.newByWeekday[weekday(day)] - (reviews.length > 6 ? 1 : 0), 0);
  const fresh = data.problems.filter((q) => !seen.has(String(q.id))).slice(0, newCount);
  return {
    ids: [...fresh.map((q) => `p:${q.id}`), ...reviews.map((id) => `r:${id}`)],
    extras: [...designFor(data, day, start), ...mockFor(data, day, start)],
    off: false,
  };
}

/** Whether a plan item has an attempt logged on `day`. */
export function planDone(rows: Row[], id: string, day: string): boolean {
  return rows.some((r) => r.d === day && r.id === id.slice(2));
}

/** Problem ids with an attempt on a given day, once each. */
export function doneOn(rows: Row[], day: string): string[] {
  return [...new Set(rows.filter((r) => r.d === day).map((r) => r.id))];
}

export function minutesOf(ids: string[]): number {
  return ids.reduce((sum, id) => sum + MINUTES[id[0] as keyof typeof MINUTES], 0);
}

export const PASSES_PER_MONTH = 2;

/**
 * Logged days in a row, ending today or yesterday. A missed Sunday never breaks it;
 * other missed days use a pass, PASSES_PER_MONTH per calendar month.
 */
export function streak(rows: Row[], today: string): { days: number; passesLeft: number } {
  const active = new Set(rows.map((r) => r.d));
  const first = [...active].sort()[0];
  const used = new Map<string, number>();
  let day = active.has(today) ? today : addDays(today, -1);
  let days = 0;
  while (first && day >= first) {
    const month = day.slice(0, 7);
    if (active.has(day)) {
      days++;
    } else if (weekday(day) !== 6) {
      if ((used.get(month) ?? 0) >= PASSES_PER_MONTH) {
        break;
      }
      used.set(month, (used.get(month) ?? 0) + 1);
    }
    day = addDays(day, -1);
  }
  return { days, passesLeft: PASSES_PER_MONTH - (used.get(today.slice(0, 7)) ?? 0) };
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
