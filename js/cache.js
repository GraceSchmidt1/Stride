// Tiny IndexedDB key-value cache. Used to keep Strava data between visits so the
// app stays under Strava's rate limits (100 requests / 15 min, 1000 / day).
// Every call fails soft: if IndexedDB is unavailable (e.g. some private-browsing
// modes), reads return undefined and writes are skipped.

const DB_NAME = 'stride';
const STORE   = 'kv';

let dbPromise;

function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
  return dbPromise;
}

async function run(mode, fn) {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[Stride] cache unavailable:', err);
    return undefined;
  }
}

export const cacheGet   = key        => run('readonly',  s => s.get(key));
export const cacheSet   = (key, val) => run('readwrite', s => s.put(val, key));
export const cacheDelete = key       => run('readwrite', s => s.delete(key));
export const cacheClear = ()         => run('readwrite', s => s.clear());
