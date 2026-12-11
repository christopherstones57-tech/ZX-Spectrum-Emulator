// Tiny IndexedDB wrapper: boot ROMs, tapes, the games library and save states
// live on the device.

const DB_NAME = 'zx-spectrum';
const DB_VERSION = 2;

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error('This browser has no IndexedDB.')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('states')) db.createObjectStore('states', { keyPath: 'id' });
      // The library keeps each game's name and size apart from its bytes, so
      // listing a few hundred games does not read every tape into memory.
      if (!db.objectStoreNames.contains('games')) db.createObjectStore('games', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('gamedata')) db.createObjectStore('gamedata');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(storeName, mode, fn) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const store = t.objectStore(storeName);
    let req;
    try {
      req = fn(store);
    } catch (err) {
      reject(err);
      return;
    }
    let value;
    if (req) {
      req.onsuccess = () => { value = req.result; };
    }
    t.oncomplete = () => resolve(req ? value : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export function kvGet(key) {
  return tx('kv', 'readonly', (s) => s.get(key));
}

export function kvSet(key, value) {
  return tx('kv', 'readwrite', (s) => s.put(value, key));
}

export function kvDel(key) {
  return tx('kv', 'readwrite', (s) => s.delete(key));
}

export function listStates() {
  return tx('states', 'readonly', (s) => s.getAll()).then((items) => items || []);
}

export function putState(state) {
  return tx('states', 'readwrite', (s) => s.put(state));
}

export function deleteState(id) {
  return tx('states', 'readwrite', (s) => s.delete(id));
}

// ------------------------------------------------------------ games library
export function listGames() {
  return tx('games', 'readonly', (s) => s.getAll()).then((items) => items || []);
}

// The name, size and date go in one store and the bytes in another, both under
// the same id: a game is one write in a transaction that covers the two.
export function putGame(meta, bytes) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(['games', 'gamedata'], 'readwrite');
    t.objectStore('games').put(meta);
    t.objectStore('gamedata').put(bytes, meta.id);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export function getGameBytes(id) {
  return tx('gamedata', 'readonly', (s) => s.get(id));
}

export function deleteGame(id) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(['games', 'gamedata'], 'readwrite');
    t.objectStore('games').delete(id);
    t.objectStore('gamedata').delete(id);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

// Empty both stores in one transaction: a game has its name in one and its
// bytes in the other, and a half-cleared library would list games that are not
// there any more.
export function clearGames() {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(['games', 'gamedata'], 'readwrite');
    t.objectStore('games').clear();
    t.objectStore('gamedata').clear();
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}
