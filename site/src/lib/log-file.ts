/**
 * The learner's log.csv on disk. Chrome and Edge can hand the page a file handle that it keeps (in
 * IndexedDB) and writes to in place; other browsers can only read a picked file, so the page keeps
 * the text in memory and offers it for download. Pure parsing and line rules live in course.ts.
 */
import { appendText, type Row } from './course.ts';

interface PermissionHandle extends FileSystemFileHandle {
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
}
type Picker = (options: object) => Promise<PermissionHandle[]>;

const DB = 'course-log';
const STORE = 'handles';
const KEY = 'log.csv';

/** True where the browser can keep a file handle and write to the file (Chrome, Edge). */
export const canWriteInPlace = typeof window !== 'undefined' && 'showOpenFilePicker' in window;

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const opening = indexedDB.open(DB, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
  return (await request(opening)).transaction(STORE, mode).objectStore(STORE);
}

/** The handle remembered from an earlier visit, if any. */
export async function savedHandle(): Promise<PermissionHandle | undefined> {
  return request((await store('readonly')).get(KEY));
}

/** Asks for log.csv and remembers it; undefined when the learner cancels the dialog. */
export async function pickHandle(): Promise<PermissionHandle | undefined> {
  const pick = (window as unknown as { showOpenFilePicker: Picker }).showOpenFilePicker;
  try {
    const [handle] = await pick({ types: [{ description: 'Practice log', accept: { 'text/csv': ['.csv'] } }], multiple: false });
    await request((await store('readwrite')).put(handle, KEY));
    return handle;
  } catch (error) {
    if ((error as Error).name === 'AbortError') {
      return undefined;
    }
    throw error;
  }
}

/** Current permission; with `ask` it shows the browser prompt, which needs a click. */
export function permission(handle: PermissionHandle, ask: boolean): Promise<PermissionState> {
  const options = { mode: 'readwrite' } as const;
  return ask ? handle.requestPermission(options) : handle.queryPermission(options);
}

export async function readText(handle: FileSystemFileHandle): Promise<string> {
  return (await handle.getFile()).text();
}

/** Appends one line at the end of the file; every existing byte stays as it is. */
export async function appendRow(handle: FileSystemFileHandle, row: Row): Promise<void> {
  const file = await handle.getFile();
  const line = appendText(await file.text(), row);
  const writer = await handle.createWritable({ keepExistingData: true });
  try {
    await writer.write({ type: 'write', position: file.size, data: line });
    await writer.close();
  } catch (error) {
    await writer.abort();
    throw error;
  }
}
