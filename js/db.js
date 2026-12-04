// Kleine IndexedDB-Hülle – alle Daten bleiben lokal im Browser
const DB_NAME = 'reisekosten';
const VERSION = 1;
let dbp;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const rq = indexedDB.open(DB_NAME, VERSION);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      if (!db.objectStoreNames.contains('trips')) db.createObjectStore('trips', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('receipts')) {
        const s = db.createObjectStore('receipts', { keyPath: 'id' });
        s.createIndex('tripId', 'tripId');
      }
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
  return dbp;
}

const wrap = (rq) => new Promise((res, rej) => { rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
async function store(name, mode = 'readonly') { return (await open()).transaction(name, mode).objectStore(name); }

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const db = {
  all: async (name) => wrap((await store(name)).getAll()),
  get: async (name, key) => wrap((await store(name)).get(key)),
  put: async (name, val, key) => wrap((await store(name, 'readwrite')).put(val, key)),
  del: async (name, key) => wrap((await store(name, 'readwrite')).delete(key)),
  clear: async (name) => wrap((await store(name, 'readwrite')).clear()),
  byTrip: async (tripId) => wrap((await store('receipts')).index('tripId').getAll(tripId)),
};

export async function requestPersist() {
  try { if (navigator.storage?.persist) return await navigator.storage.persist(); } catch { /* egal */ }
  return false;
}
