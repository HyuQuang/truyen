/* ==========================================================================
   HYU MULTIVERSE — UNLIMITED INDEXEDDB KV STORAGE ENGINE
   - Breaks past Chrome's 5 MB localStorage QuotaExceededError wall permanently
   - Stores large datasets (AI Story Scan Cache, Quick Index, Repo Video Lists)
     durably in IndexedDB (hundreds of MB capacity, ~10ms async hydration)
   - Frees localStorage so critical small configs (API keys, quota, logs, favs)
     NEVER fail to persist!
   ========================================================================== */
(function () {
  const DB_NAME = 'hyu_multiverse_db_v1';
  const DB_VERSION = 1;
  const STORE_NAME = 'kv';

  let dbPromise = null;
  let openFailed = false;

  function isAvailable() {
    return typeof indexedDB !== 'undefined' && !openFailed;
  }

  function openDb() {
    if (!isAvailable()) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (ev) => {
          const db = ev.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            try { db.close(); } catch (e) {}
            dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          openFailed = true;
          dbPromise = null;
          resolve(null);
        };
        req.onblocked = () => {
          resolve(null);
        };
      } catch (e) {
        openFailed = true;
        dbPromise = null;
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function get(key) {
    const db = await openDb();
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(undefined);
      } catch (e) {
        resolve(undefined);
      }
    });
  }

  async function set(key, value) {
    const db = await openDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(value, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (e) {
        resolve(false);
      }
    });
  }

  async function del(key) {
    const db = await openDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (e) {
        resolve(false);
      }
    });
  }

  async function setMany(entries) {
    if (!Array.isArray(entries) || entries.length === 0) return true;
    const db = await openDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const [k, v] of entries) {
          if (k) store.put(v, k);
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (e) {
        resolve(false);
      }
    });
  }

  async function delMany(keys) {
    if (!Array.isArray(keys) || keys.length === 0) return true;
    const db = await openDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const k of keys) {
          if (k) store.delete(k);
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (e) {
        resolve(false);
      }
    });
  }

  async function getAllByPrefix(prefix) {
    const db = await openDb();
    if (!db) return {};
    return new Promise((resolve) => {
      const out = {};
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const range = typeof IDBKeyRange !== 'undefined'
          ? IDBKeyRange.bound(prefix, prefix + '\uffff', false, false)
          : null;
        const req = store.openCursor(range);
        req.onsuccess = (ev) => {
          const cursor = ev.target.result;
          if (cursor) {
            const k = String(cursor.key || '');
            if (k.startsWith(prefix)) {
              out[k.slice(prefix.length)] = cursor.value;
            }
            cursor.continue();
          } else {
            resolve(out);
          }
        };
        req.onerror = () => resolve(out);
      } catch (e) {
        resolve(out);
      }
    });
  }

  function getLocalStorageApproxBytes() {
    let totalChars = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || '';
        const v = localStorage.getItem(k) || '';
        totalChars += k.length + v.length;
      }
    } catch (e) {}
    return totalChars * 2;
  }

  function safeLocalStorageSet(key, strVal) {
    try {
      localStorage.setItem(key, strVal);
      return { ok: true, quotaExceeded: false };
    } catch (e) {
      const isQuota = Boolean(
        e && (
          e.name === 'QuotaExceededError'
          || e.name === 'NS_ERROR_DOM_QUOTA_REACHED'
          || e.code === 22
          || e.code === 1014
          || /quota/i.test(String(e.message || ''))
        )
      );
      return { ok: false, quotaExceeded: isQuota, error: e };
    }
  }

  window.HyuIdbStore = {
    isAvailable,
    get,
    set,
    del,
    setMany,
    delMany,
    getAllByPrefix,
    getLocalStorageApproxBytes,
    safeLocalStorageSet
  };
})();
