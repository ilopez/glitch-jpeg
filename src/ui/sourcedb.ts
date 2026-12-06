// Source images persisted in IndexedDB (localStorage is far too small for photos).
// Sources are content-addressed, so the same image is stored once no matter how many
// batches or favourites refer to it.

export interface StoredSource { id: string; name: string; note?: string; bytes: Uint8Array; added: string }

const DB = "glitch-jpeg";
const STORE = "sources";

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then((d) => new Promise<T>((res, rej) => {
    const req = fn(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  }));
}

/** Content hash (two FNV-1a 32-bit lanes). Works without crypto.subtle, which needs https/localhost. */
export function sourceId(bytes: Uint8Array): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ bytes.length;
  for (let i = 0; i < bytes.length; i++) {
    a = Math.imul(a ^ bytes[i], 0x01000193);
    b = Math.imul(b ^ bytes[i] ^ (i & 255), 0x01000193);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/** Store (or re-store under its latest name) a source image. */
export async function putSource(s: Omit<StoredSource, "added">): Promise<void> {
  await tx("readwrite", (st) => st.put({ ...s, added: new Date().toISOString() }));
  cache.delete(s.id);
}

const cache = new Map<string, Promise<StoredSource | undefined>>();
export function getSource(id: string): Promise<StoredSource | undefined> {
  if (!cache.has(id)) cache.set(id, tx("readonly", (st) => st.get(id) as IDBRequest<StoredSource | undefined>).catch(() => undefined));
  return cache.get(id)!.then((v) => { if (!v) cache.delete(id); return v; });
}
