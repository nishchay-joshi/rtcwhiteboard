import type { Doc } from "../core/types";

const DB = "whiteboard";
const TABLE = "docs";
const KEY = "current";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(TABLE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TABLE, mode);
    const req = fn(tx.objectStore(TABLE));
    tx.oncomplete = () => { db.close(); resolve(req.result); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
  });
}

export const loadDoc = () => run<Doc | undefined>("readonly", (s) => s.get(KEY));
export const saveDoc = (doc: Doc) => run("readwrite", (s) => s.put(doc, KEY));
