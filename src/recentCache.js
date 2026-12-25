// +skip

/**
  Copyright 2025 Glendon Diener

  This file is part of Podium.

  Podium is free software: you can redistribute it and/or modify it
  under the terms of the GNU Affero General Public License as
  published by the Free Software Foundation, either version 3 of the
  License, or (at your option) any later version.

  Podium is distributed in the hope that it will be useful, but
  WITHOUT ANY WARRANTY; without even the implied warranty of
  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
  Affero General Public License for more details.

  You should have received a copy of the GNU Affero General Public
  License along with Podium. If not, see
  <https://www.gnu.org/licenses/>.
**/

export { RecentCache };

// -skip

/**
class RecentCache
  A client-side cache of the bytes of recently opened scores, so the "Recent"
  tab can open a file without re-showing the browser's file picker (which
  cannot pre-select a file) — on every platform, including Android and Apple,
  where the File System Access API does not exist.

  Storage is IndexedDB in its own database ("PodiumRecent"), deliberately
  *not* the "Podium" database SharedBuffer uses for the import buffer:
  SharedBuffer keeps a version-1 connection open in every tab (up to 12), and
  an IndexedDB version upgrade is blocked while connections at older versions
  remain open. A separate database also survives app updates untouched (the
  service worker only manages Cache Storage).

  Two object stores, both keyed by the recent-list entry's id:

    files:   { id, bytes, name, size, lastModified, source, cachedAt }
    handles: { id, handle }  // FileSystemFileHandle; desktop Chromium only

  Every method is failure-tolerant: if IndexedDB is unavailable (private
  browsing, blocked storage, vanished quota), calls resolve to null/false and
  the app falls back to today's picker/live-download behavior. A cache miss is
  never an error.
**/

class RecentCache {
  // Files larger than this are opened normally but not cached: the Recent
  // list is capped at 20 entries, and typical scores are a few hundred KB,
  // so the cache stays small without a total-budget eviction scheme.
  static MAX_CACHE_FILE = 25 * 1024 * 1024;

  static dbName = "PodiumRecent";
  static dbVersion = 1;
  static filesStore = "files";
  static handlesStore = "handles";

  static _db = null;      // the open database, once opened
  static _opening = null; // in-flight open promise, so tabs/flows share one open

  static newId() {
    // A unique id for a recent-list entry: crypto.randomUUID where available
    // (secure contexts), else a random hex string.
    if (window.crypto?.randomUUID) return crypto.randomUUID();
    let bytes = crypto.getRandomValues(new Uint8Array(16));
    return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  static _open() {
    // Lazily open (and memoize) the database. Resolves to null if IndexedDB is
    // unavailable or the open fails: callers treat null as "no cache".
    if (RecentCache._db) return Promise.resolve(RecentCache._db);
    if (RecentCache._opening) return RecentCache._opening;
    if (!window.indexedDB) return Promise.resolve(null);
    RecentCache._opening = new Promise((resolve) => {
      let request;
      try { request = indexedDB.open(RecentCache.dbName, RecentCache.dbVersion); }
      catch { return resolve(null); }
      request.onupgradeneeded = () => {
        let db = request.result;
        if (!db.objectStoreNames.contains(RecentCache.filesStore))
          db.createObjectStore(RecentCache.filesStore, { keyPath: "id" });
        if (!db.objectStoreNames.contains(RecentCache.handlesStore))
          db.createObjectStore(RecentCache.handlesStore, { keyPath: "id" });
      };
      request.onsuccess = () => {
        RecentCache._db = request.result;
        RecentCache._opening = null;
        resolve(RecentCache._db);
      };
      request.onerror = () => { RecentCache._opening = null; resolve(null); };
      // Another tab is mid-upgrade of a future version: our open completes when it
      // does; until then, cache operations simply resolve to their no-cache values.
    });
    return RecentCache._opening;
  }

  static put(id, bytes, meta = {}) {
    // Cache @bytes (an ArrayBuffer) for recent entry @id, with @meta
    // {name, size, lastModified, source}. Resolves true iff stored. Files over
    // MAX_CACHE_FILE are not cached. On quota exhaustion the oldest cached file
    // is evicted and the write retried once.
    if (!id || !bytes || bytes.byteLength > RecentCache.MAX_CACHE_FILE) return Promise.resolve(false);
    let record = {
      id: id,
      bytes: bytes,
      name: meta.name || "",
      size: meta.size || bytes.byteLength,
      lastModified: meta.lastModified || 0,
      source: meta.source || "",
      cachedAt: Date.now(),
    };
    return RecentCache._putRecord(record).then((ok) => {
      if (ok) return true;
      return RecentCache._evictOldest().then(() => RecentCache._putRecord(record));
    });
  }

  static get(id) {
    // Resolves to the cached record {id, bytes, name, size, lastModified, source,
    // cachedAt} for @id, or null if there is none (or the cache is unavailable).
    return new Promise(async (resolve) => {
      let db = await RecentCache._open();
      if (!db || !id) return resolve(null);
      let tx;
      try { tx = db.transaction([RecentCache.filesStore], "readonly"); }
      catch { return resolve(null); }
      let request = tx.objectStore(RecentCache.filesStore).get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => resolve(null);
    });
  }

  static deleteEntry(id) {
    // Remove every trace of @id: cached bytes and (desktop) file handle. Never
    // throws or rejects: safe to call fire-and-forget (Score.visit's removal
    // path is synchronous).
    return new Promise(async (resolve) => {
      let db = await RecentCache._open();
      if (!db || !id) return resolve();
      let tx;
      try { tx = db.transaction([RecentCache.filesStore, RecentCache.handlesStore], "readwrite"); }
      catch { return resolve(); }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
      try {
        tx.objectStore(RecentCache.filesStore).delete(id);
        tx.objectStore(RecentCache.handlesStore).delete(id);
      } catch { resolve(); }
    });
  }

  static clearAll() {
    // Empty both stores (the "Clear Recent" menu action). Never rejects.
    return new Promise(async (resolve) => {
      let db = await RecentCache._open();
      if (!db) return resolve();
      let tx;
      try { tx = db.transaction([RecentCache.filesStore, RecentCache.handlesStore], "readwrite"); }
      catch { return resolve(); }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
      try {
        tx.objectStore(RecentCache.filesStore).clear();
        tx.objectStore(RecentCache.handlesStore).clear();
      } catch { resolve(); }
    });
  }

  static putHandle(id, handle) {
    // Remember a FileSystemFileHandle for @id (desktop Chromium), so a later
    // open can read the live file instead of the cache or the picker. Resolves
    // true iff stored. Handles are only storable in IndexedDB.
    if (!id || !handle) return Promise.resolve(false);
    return new Promise(async (resolve) => {
      let db = await RecentCache._open();
      if (!db) return resolve(false);
      let tx;
      try { tx = db.transaction([RecentCache.handlesStore], "readwrite"); }
      catch { return resolve(false); }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
      try { tx.objectStore(RecentCache.handlesStore).put({ id: id, handle: handle }); }
      catch { resolve(false); }
    });
  }

  static getHandle(id) {
    // Resolves to the FileSystemFileHandle stored for @id, or null.
    return new Promise(async (resolve) => {
      let db = await RecentCache._open();
      if (!db || !id) return resolve(null);
      let tx;
      try { tx = db.transaction([RecentCache.handlesStore], "readonly"); }
      catch { return resolve(null); }
      let request = tx.objectStore(RecentCache.handlesStore).get(id);
      request.onsuccess = () => resolve(request.result?.handle || null);
      request.onerror = () => resolve(null);
    });
  }

  static setCachedFlag(id, cached) {
    // Maintain the "cached" flag of recent-list entry @id. The list lives in
    // localStorage (synchronous, so the Recent tab can badge rows without
    // awaits); the IDB record is the source of truth for bytes, and the flag
    // self-heals: an open that misses its record clears the flag.
    if (!id) return;
    try {
      let recent = JSON.parse(localStorage.getItem("recent") || "[]");
      let entry = recent.find((e) => e.id === id);
      if (!entry || !!entry.cached === !!cached) return;
      entry.cached = !!cached;
      localStorage.setItem("recent", JSON.stringify(recent));
    } catch { /* storage unavailable: the flag is only a hint */ }
  }

  // -- internals ----------------------------------------------------------

  static _putRecord(record) {
    return new Promise(async (resolve) => {
      let db = await RecentCache._open();
      if (!db) return resolve(false);
      let tx;
      try { tx = db.transaction([RecentCache.filesStore], "readwrite"); }
      catch { return resolve(false); }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false); // includes QuotaExceededError: put() retries after evicting
      tx.onabort = () => resolve(false);
      try { tx.objectStore(RecentCache.filesStore).put(record); }
      catch { resolve(false); }
    });
  }

  static _evictOldest() {
    // Delete the record with the oldest cachedAt. Resolves true if one was removed.
    return new Promise(async (resolve) => {
      let db = await RecentCache._open();
      if (!db) return resolve(false);
      let removed = false, done = false;
      let finish = (v) => { if (!done) { done = true; resolve(v); } };
      let tx;
      try { tx = db.transaction([RecentCache.filesStore], "readwrite"); }
      catch { return finish(false); }
      tx.oncomplete = () => finish(removed);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
      let store = tx.objectStore(RecentCache.filesStore);
      let oldestKey = null, oldestAt = Infinity;
      let request = store.openCursor();
      request.onsuccess = (e) => {
        let cursor = e.target.result;
        if (!cursor) {
          // Cursor exhausted: issuing the delete here keeps the transaction alive;
          // tx.oncomplete resolves with the outcome.
          if (oldestKey !== null) { removed = true; store.delete(oldestKey); }
          return;
        }
        let at = cursor.value?.cachedAt;
        if (typeof at === "number" && at < oldestAt) { oldestAt = at; oldestKey = cursor.key; }
        cursor.continue();
      };
      request.onerror = () => finish(false);
    });
  }
}
