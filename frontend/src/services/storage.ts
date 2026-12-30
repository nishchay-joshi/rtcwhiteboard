import type { Doc } from "../core/types";

/**
 * Before there were accounts, one board lived in the browser's IndexedDB.
 * This only exists to move it to the server.
 */
function store<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("whiteboard", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("docs");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("docs", mode);
      const request = fn(tx.objectStore("docs"));
      tx.oncomplete = () => { open.result.close(); resolve(request.result); };
      tx.onerror = tx.onabort = () => { open.result.close(); reject(tx.error); };
    };
  });
}

/** The old board, if there is something on it. */
export async function localBoard(): Promise<Doc | null> {
  const doc = await store<Doc | undefined>("readonly", (s) => s.get("current")).catch(() => undefined);
  return doc && Object.values(doc.elements).some((list) => list.length) ? doc : null;
}

/** Once uploaded: kept under another name, so nothing is ever thrown away. */
export async function retireLocalBoard(doc: Doc) {
  await store("readwrite", (s) => s.put(doc, `uploaded-${Date.now()}`));
  await store("readwrite", (s) => s.delete("current"));
}
