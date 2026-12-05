/**
 * Course progress: the pure rules behind /course, shared by the page script.
 *
 * Everything lives in the learner's browser under one versioned localStorage key.
 * Item ids: `p:<leetcode id>` problem, `d:<topic id>` design topic, `m:<week>` mock.
 */
import course from '../data/course.json';

export type Grade = 'A' | 'B' | 'C';
export interface Attempt {
  d: string;
  g?: Grade;
}
export interface Item {
  done?: string;
  hist: Attempt[];
}
export interface DayLog {
  min?: number;
  note?: string;
  plan?: string[];
}
export interface Progress {
  v: 1;
  start: string;
  items: Record<string, Item>;
  log: Record<string, DayLog>;
}

export const STORAGE_KEY = 'course-progress-v1';
export const MINUTES = { new: 35, review: 10, design: 60, mock: 90, quiz: 20 };
const RANK: Record<Grade, number> = { A: 3, B: 2, C: 1 };
const INTERVALS = course.intervals as Record<Grade, number[]>;

/** Local calendar date as YYYY-MM-DD. */
export function iso(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(day: string, n: number): string {
  const date = parseDay(day);
  date.setDate(date.getDate() + n);
  return iso(date);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / 86_400_000);
}

/** 1-based course week for a day; 0 before the start. */
export function weekOf(start: string, day: string): number {
  const days = daysBetween(start, day);
  return days < 0 ? 0 : Math.floor(days / 7) + 1;
}

/** Monday = 0 … Sunday = 6, matching the generator's weekday lists. */
export function weekday(day: string): number {
  return (parseDay(day).getDay() + 6) % 7;
}

export function emptyProgress(today: string): Progress {
  return { v: 1, start: today, items: {}, log: {} };
}

/** Accepts only the shape this version writes, so a bad import never half-applies. */
export function isProgress(value: unknown): value is Progress {
  const p = value as Progress;
  const dayRe = /^\d{4}-\d{2}-\d{2}$/;
  return (
    !!p &&
    p.v === 1 &&
    typeof p.start === 'string' &&
    dayRe.test(p.start) &&
    typeof p.items === 'object' &&
    p.items !== null &&
    typeof p.log === 'object' &&
    p.log !== null &&
    Object.values(p.items).every((item) => Array.isArray(item?.hist))
  );
}

/**
 * Next cold re-solve for a graded problem, or undefined when ungraded or retired.
 * The step advances on each attempt that holds or raises the grade and restarts on a drop.
 */
export function dueDate(item: Item | undefined): string | undefined {
  const graded = (item?.hist ?? []).filter((a) => a.g);
  if (graded.length === 0) {
    return undefined;
  }
  let step = 0;
  for (let i = 1; i < graded.length; i++) {
    step = RANK[graded[i].g!] < RANK[graded[i - 1].g!] ? 0 : step + 1;
  }
  const last = graded[graded.length - 1];
  const gaps = INTERVALS[last.g!];
  return step < gaps.length ? addDays(last.d, gaps[step]) : undefined;
}

/** Days in a row, ending today or yesterday, with any logged activity. */
export function streak(p: Progress, today: string): number {
  const active = activeDays(p);
  let day = active.has(today) ? today : addDays(today, -1);
  let count = 0;
  while (active.has(day)) {
    count++;
    day = addDays(day, -1);
  }
  return count;
}

export function activeDays(p: Progress): Set<string> {
  const days = new Set<string>();
  for (const item of Object.values(p.items)) {
    for (const a of item.hist) {
      days.add(a.d);
    }
    if (item.done) {
      days.add(item.done);
    }
  }
  for (const [day, log] of Object.entries(p.log)) {
    if ((log.min ?? 0) > 0) {
      days.add(day);
    }
  }
  return days;
}

/** Items finished (first done or a logged review) on a given day. */
export function doneOn(p: Progress, day: string): string[] {
  return Object.entries(p.items)
    .filter(([, item]) => item.done === day || item.hist.some((a) => a.d === day))
    .map(([id]) => id);
}
