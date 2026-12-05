/**
 * Course progress: the pure rules behind /course. The page script owns the DOM and storage;
 * everything that decides a plan, a due date or whether a file is valid lives here, so
 * `npm test` can run it under plain Node.
 *
 * Item ids: `p:<leetcode id>` problem, `d:<topic id>` design topic, `m:<week>` Saturday mock.
 * Plan-only ids: `r:<leetcode id>` a due review, `q:<topic id>` a design quiz.
 */

export type Grade = 'A' | 'B' | 'C' | 'D';
export interface Attempt {
  d: string;
  g?: Grade;
}
export interface Item {
  /** Day the item was first ticked done; its attempt in `hist` carries the same date. */
  done?: string;
  hist: Attempt[];
}
export interface DayLog {
  min?: number;
  note?: string;
  /** The plan as shown that day, frozen so later days can roll its leftovers forward. */
  plan?: string[];
}
export interface Progress {
  v: 1;
  start: string;
  items: Record<string, Item>;
  log: Record<string, DayLog>;
}
export interface CourseData {
  weeks: number;
  newByWeekday: number[];
  designDays: number[];
  intervals: Record<Grade, number[]>;
  mocks: string[];
  problems: { id: number; w: number }[];
  design: { id: number; w: number }[];
}
export interface DayPlan {
  ids: string[];
  off: boolean;
}

export const STORAGE_KEY = 'course-progress-v1';
export const MAX_IMPORT_BYTES = 1_000_000;
export const MAX_NOTE = 2000;
export const MAX_CARRY = 6;
export const MINUTES = { p: 35, r: 10, d: 60, q: 20, m: 90 } as const;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLAN_ID_RE = /^[prqdm]:\d+$/;
const ITEM_ID_RE = /^[pdm]:\d+$/;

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

/** Monday = 0 … Sunday = 6, matching the exporter's weekday lists. */
export function weekday(day: string): number {
  return (parseDay(day).getDay() + 6) % 7;
}

export function emptyProgress(today: string): Progress {
  return { v: 1, start: today, items: {}, log: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAttempt(value: unknown): value is Attempt {
  return isRecord(value) && isDay(value.d) && (value.g === undefined || (typeof value.g === 'string' && /^[ABCD]$/.test(value.g)));
}

function isItem(value: unknown): value is Item {
  return isRecord(value) && (value.done === undefined || isDay(value.done)) && Array.isArray(value.hist) && value.hist.every(isAttempt);
}

function isDayLog(value: unknown): value is DayLog {
  if (!isRecord(value)) {
    return false;
  }
  const { min, note, plan } = value;
  return (
    (min === undefined || (typeof min === 'number' && Number.isFinite(min) && min >= 0 && min <= 1440)) &&
    (note === undefined || (typeof note === 'string' && note.length <= MAX_NOTE)) &&
    (plan === undefined || (Array.isArray(plan) && plan.every((id) => typeof id === 'string' && PLAN_ID_RE.test(id))))
  );
}

/** Accepts only the exact shape this version writes, so a bad file or stored value never half-applies. */
export function isProgress(value: unknown): value is Progress {
  return (
    isRecord(value) &&
    value.v === 1 &&
    isDay(value.start) &&
    isRecord(value.items) &&
    Object.entries(value.items).every(([id, item]) => ITEM_ID_RE.test(id) && isItem(item)) &&
    isRecord(value.log) &&
    Object.entries(value.log).every(([day, log]) => isDay(day) && isDayLog(log))
  );
}

/**
 * Next cold re-solve for a done, graded problem; undefined when not done, ungraded or retired.
 * Same rule as the exporter's srs.py: the run of identical latest grades sets the step, so any
 * change of grade restarts the schedule at that grade's first interval.
 */
export function dueDate(item: Item | undefined, intervals: Record<Grade, number[]>): string | undefined {
  if (!item?.done) {
    return undefined;
  }
  const graded = item.hist.filter((a) => a.g).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  if (graded.length === 0) {
    return undefined;
  }
  const last = graded[graded.length - 1];
  let run = 0;
  for (let i = graded.length - 1; i >= 0 && graded[i].g === last.g; i--) {
    run++;
  }
  const gaps = intervals[last.g!];
  return run <= gaps.length ? addDays(last.d, gaps[run - 1]) : undefined;
}

/** Ticks an item done on `day` with one attempt; a re-tick never adds a second one. */
export function markDone(p: Progress, id: string, day: string, grade?: Grade): void {
  const item = (p.items[id] ??= { hist: [] });
  if (item.done) {
    return;
  }
  item.done = day;
  if (!item.hist.some((a) => a.d === day)) {
    item.hist.push(grade ? { d: day, g: grade } : { d: day });
  }
}

/** Unticks an item and removes the attempt its tick recorded. */
export function unmarkDone(p: Progress, id: string): void {
  const item = p.items[id];
  if (!item?.done) {
    return;
  }
  item.hist = item.hist.filter((a) => a.d !== item.done);
  delete item.done;
}

/** Sets the grade of the attempt made on `day` (the done day when omitted). */
export function regrade(p: Progress, id: string, grade: Grade | undefined, day?: string): void {
  const item = p.items[id];
  const target = day ?? item?.done;
  const attempt = item?.hist.find((a) => a.d === target);
  if (attempt) {
    if (grade) {
      attempt.g = grade;
    } else {
      delete attempt.g;
    }
  }
}

/** Records a review (or quiz) on `day`, replacing that day's grade if one is already logged. */
export function logReview(p: Progress, id: string, day: string, grade?: Grade): void {
  const item = (p.items[id] ??= { hist: [] });
  const existing = item.hist.find((a) => a.d === day);
  if (existing) {
    regrade(p, id, grade, day);
  } else {
    item.hist.push(grade ? { d: day, g: grade } : { d: day });
  }
}

export function unlogReview(p: Progress, id: string, day: string): void {
  const item = p.items[id];
  if (item && item.done !== day) {
    item.hist = item.hist.filter((a) => a.d !== day);
  }
}

/** Plan id -> the stored item it acts on. */
export function target(id: string): string {
  return id[0] === 'r' ? `p:${id.slice(2)}` : id[0] === 'q' ? `d:${id.slice(2)}` : id;
}

/** Whether a plan id was done on `day`: reviews and quizzes need an attempt that day. */
export function planDone(p: Progress, id: string, day: string): boolean {
  const item = p.items[target(id)];
  if (id[0] === 'r' || id[0] === 'q') {
    return !!item?.hist.some((a) => a.d === day && item.done !== day);
  }
  return !!item?.done;
}

/** Sundays alternate, by course week: odd weeks are reviews and quizzes, even weeks are off. */
export function isOffDay(p: Progress, day: string): boolean {
  return weekday(day) === 6 && weekOf(p.start, day) % 2 === 0;
}

/**
 * The day's plan. A frozen plan wins; otherwise it is derived from the weekday rule:
 * leftovers of the last frozen day first (at most MAX_CARRY, oldest first), the weekday's
 * new problems, due reviews, the design topic or quizzes, and the Saturday mock.
 */
export function planFor(data: CourseData, p: Progress, day: string): DayPlan {
  const off = isOffDay(p, day);
  const frozen = p.log[day]?.plan;
  if (frozen) {
    return { ids: frozen, off: off && frozen.length === 0 };
  }
  if (off) {
    return { ids: [], off: true };
  }
  const wd = weekday(day);
  const isDone = (id: string) => !!p.items[id]?.done && p.items[id].done! < day;
  const previous = Object.keys(p.log)
    .filter((d) => d < day && p.log[d].plan)
    .sort()
    .at(-1);
  const carry = (previous ? p.log[previous].plan! : [])
    .filter((id) => !'rq'.includes(id[0]) && !isDone(id))
    .slice(0, MAX_CARRY);
  const reviews = data.problems
    .filter((q) => {
      const due = dueDate(p.items[`p:${q.id}`], data.intervals);
      return due !== undefined && due <= day && p.items[`p:${q.id}`].done !== day;
    })
    .map((q) => `r:${q.id}`);
  const newCount = Math.max(data.newByWeekday[wd] - (reviews.length > 6 ? 1 : 0), 0);
  const fresh = data.problems
    .map((q) => `p:${q.id}`)
    .filter((id) => !isDone(id) && !carry.includes(id))
    .slice(0, newCount);
  const ids = [...carry, ...fresh, ...reviews];
  if (data.designDays.includes(wd) && !carry.some((id) => id[0] === 'd')) {
    const next = data.design.find((t) => !isDone(`d:${t.id}`));
    if (next) {
      ids.push(`d:${next.id}`);
    }
  }
  if (wd === 4 || wd === 6) {
    for (const t of data.design) {
      const done = p.items[`d:${t.id}`]?.done;
      if (done && done >= addDays(day, -7) && done <= addDays(day, -4)) {
        ids.push(`q:${t.id}`);
      }
    }
  }
  const week = weekOf(p.start, day);
  if (wd === 5 && week >= 1 && week <= data.weeks && !isDone(`m:${week}`) && !carry.includes(`m:${week}`)) {
    ids.push(`m:${week}`);
  }
  return { ids, off: false };
}

export function minutesOf(ids: string[]): number {
  return ids.reduce((sum, id) => sum + MINUTES[id[0] as keyof typeof MINUTES], 0);
}

export function activeDays(p: Progress): Set<string> {
  const days = new Set<string>();
  for (const item of Object.values(p.items)) {
    for (const a of item.hist) {
      days.add(a.d);
    }
  }
  for (const [day, log] of Object.entries(p.log)) {
    if ((log.min ?? 0) > 0) {
      days.add(day);
    }
  }
  return days;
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

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Items with an attempt logged on a given day. */
export function doneOn(p: Progress, day: string): string[] {
  return Object.entries(p.items)
    .filter(([, item]) => item.hist.some((a) => a.d === day))
    .map(([id]) => id);
}
