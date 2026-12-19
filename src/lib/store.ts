// Saved data lives in the browser (IndexedDB), one set per signed-in student,
// so the app needs no database server. Data stays on this device.
import { createStore, get, set } from "idb-keyval";

type Collection = "designs" | "materials" | "papers" | "attempts" | "prints";

let store: ReturnType<typeof createStore> | undefined;
let owner = "anonymous";

export function setOwner(uid: string | null) {
  owner = uid ?? "anonymous";
}

function db() {
  store ??= createStore("ai-exam-coach", "data");
  return store;
}

const key = (c: Collection) => `${owner}:${c}`;

// In-memory fallback when IndexedDB is unavailable (private mode, SSR).
const memory = new Map<string, unknown>();

export async function readAll<T extends { id: string }>(c: Collection): Promise<T[]> {
  if (typeof indexedDB === "undefined") return (memory.get(key(c)) as T[]) ?? [];
  try {
    return ((await get<T[]>(key(c), db())) ?? []).map((x) => x);
  } catch {
    return (memory.get(key(c)) as T[]) ?? [];
  }
}

async function writeAll<T>(c: Collection, items: T[]) {
  memory.set(key(c), items);
  if (typeof indexedDB === "undefined") return;
  try {
    await set(key(c), items, db());
  } catch {
    /* memory copy still works for this session */
  }
}

// Serialise writes per collection so concurrent updates don't overwrite each other.
const queues = new Map<string, Promise<unknown>>();
function serial<R>(c: Collection, fn: () => Promise<R>): Promise<R> {
  const k = key(c);
  const next = (queues.get(k) ?? Promise.resolve()).then(fn, fn);
  queues.set(
    k,
    next.catch(() => {}),
  );
  return next;
}

export async function getOne<T extends { id: string }>(
  c: Collection,
  id: string,
): Promise<T | undefined> {
  return (await readAll<T>(c)).find((x) => x.id === id);
}

/** Inserts or merges `patch` into the item with this id; newest first. */
export function upsert<T extends { id: string }>(
  c: Collection,
  item: Partial<T> & { id: string },
): Promise<T> {
  return serial(c, async () => {
    const all = await readAll<T>(c);
    const i = all.findIndex((x) => x.id === item.id);
    let saved: T;
    if (i >= 0) {
      saved = { ...all[i]!, ...item };
      all[i] = saved;
    } else {
      saved = item as T;
      all.unshift(saved);
    }
    await writeAll(c, all);
    return saved;
  });
}

export function remove(c: Collection, id: string): Promise<void> {
  return serial(c, async () => {
    await writeAll(
      c,
      (await readAll<{ id: string }>(c)).filter((x) => x.id !== id),
    );
  });
}

export const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().replace(/-/g, "")
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
