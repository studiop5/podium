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
  <https:/\/www.gnu.org/licenses/>.
**/


import { dialog, listen } from "./common.js";
import { escapeHtml } from "./file.js";
import { Score } from "./score.js";
export { SharedBuffer }

// -skip

class SharedBuffer {

  // List of podium tab ids, assigned starting from the end (popped off as tabs open).
  // Tab titles use these ids to distinguish multiple open tabs: "Podium (do)", "Podium (re)", etc.
  // Web/PWA tabs use parentheses: Podium (do). Extension tabs use square brackets: Podium [do].
  podIds = ["sf","pp","mp","mf","ff","ti","la","so","fa","mi","re","do"];

  constructor() {
    this.db = null;
    this.dbName = 'Podium';
    this.storeName = 'podium';
    this.dbKey = "pod-pb-pdf";
    this.layersKey = "pod-pb-layers";
    this.version = 1;
    this.score = null;
    this.layers = null; // cached layer name book, see getLayers
  }

  async init() {
    return new Promise((resolve, reject) => {
      let request = indexedDB.open(this.dbName, this.version);

      request.onerror = () => reject(request.error);

      request.onupgradeneeded = (event) => {
        let db = event.target.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName, { keyPath: 'id' });
        }
      };

      request.onsuccess = async () => { 
        this.db = request.result;
        window._podPb_ = this;
        // generate a unique id. We first look in the this.db for "pod-ids"...
        // If there and non-empty, it will be a truncated copy this.podIds:
        // we pop the last element and use it as our _podId_. If not there
        // or empty, then "roll over the pod-ids: use last element of this.podIds
        // as our ids, and store the rest in the db.
        let ids = [...this.podIds];
        window._podId_ = ids.pop();
        // Extension tabs use [brackets], web/PWA tabs use (parens), to distinguish them in the tab bar.
        let podTitle = (window.chrome && chrome.runtime?.id) ? id => `PODIUM [${id}]` : id => `PODIUM (${id})`;
        // set up storage listener now that _podId_ exists
        listen(window, 'storage', async (e) => {
          if (!e.newValue) return;
          // Only our own signal keys carry JSON; other code (e.g. file.js remembering
          // the last path opened per source) writes plain strings to localStorage under
          // other keys, which also fire 'storage' events we should just ignore.
          if (!["pod-id-taken", "pod-pgs-changed", "pod-pgs-clear", "pod-pgs-pop", "pod-id-check"].includes(e.key)) return;
          let data = JSON.parse(e.newValue);
          switch(e.key) { // interpret incoming signals
    
            case "pod-id-taken": // Chosen id in use, try another one.
              // When pod-id-taken is signalled, there must be 2 tabs for which data.podId == _podId_:
              // 1. tab that sent the signal: it won't get the signal, tabs can't signal themself.
              // 2. the tab trying to get an id.
              // All other tabs besides these 2 will get the signal, but only the tab trying to get an
              // id should process it...
              if(data.podId != _podId_) break; // then this is not the tab trying to get an id...
              if(ids.length == 0) // No return from this dialog...need to enforce this.
                dialog(`<em>Error: only ${this.podIds.length} PODIUM tabs can be open at the same time.</em><br>`, {});
              else {
                window._podId_ = ids.pop();
                this.signal("pod-id-check");
                document.title = podTitle(_podId_);
              }
              break;

            case "pod-pgs-changed": // Another tab has modified the shared buffer
              await this.score?.dispose();
              this.score = null;
              this.layers = null; // another tab may have copied: re-read the name book
              // announce() refreshes the import cell even when the buffer panel is closed.
              await this.announce();
              break;
    
            case "pod-pgs-clear": 
              this.pgClear();
              break;
    
            case "pod-pgs-pop": 
              this.pgPop();
              break;
    
            case "pod-id-check": // Check if the given podId is ours...if so, tell signaller to exit...
               if(data.podId == _podId_)
                 this.signal("pod-id-taken");
               break;
          }
        });

        // check for _podId_ in use
        this.signal("pod-id-check");
        document.title = podTitle(_podId_);
        _menu_.enableCells("page/import", (await this.getScore()).pgs.length > 0);
        resolve(_podId_);
      }
    });
  }

  async announce() {
    _menu_.enableCells("page/import", (await this.getScore()).pgs.length > 0);
    _body_.dispatchEvent(new CustomEvent("SHAREDBUFFER"));
  }

  signal(msg, data={}) {
    // Send given message to all other existing podium tabs through localStorage
    let payload = Object.assign({podId: _podId_, score: _score_?.name || '?', ts: Date.now()}, data);
    localStorage.setItem(msg, JSON.stringify(payload));
  }

  async getScore() {
    // @return Score constructed from shared buffer pdf (if available, else new, empty Score)
    if(this.score) return this.score; // cached
    let pdfData = (await this.get(this.dbKey))?.data;
    if(pdfData) this.score = await new Score().init("podPb",_podId_,_podId_,pdfData, false);
    else this.score = new Score();
    return this.score;
  }

  async getLayers() {
    // The buffer's "name book": the annotation-layer table entries for every layer
    // id it has seen copied into it.
    //
    // It has to live BESIDE the buffer's pdf rather than inside it. A score's
    // layer table travels in its pdf attachment, but that attachment is rebuilt
    // from the ACTIVE score's stash every time the buffer is re-serialized - and
    // at paste time the active score is the DESTINATION, not the source the pages
    // came from. Written into the pdf, the names would be overwritten with the
    // destination's own table just before the paste that needs them.
    //
    // It is a dictionary, not a mirror: entries are never removed when pages are
    // popped, because a stale entry costs nothing. Score.mergeLayers only creates
    // a layer for an id that the pasted marks actually carry.
    if (this.layers) return this.layers;
    this.layers = (await this.get(this.layersKey))?.data ?? [];
    return this.layers;
  }

  async putLayers(layers) {
    this.layers = layers;
    await this.put(this.layersKey, layers);
  }

  async pgClear() {
    await this.clear(this.dbKey);
    await this.clear(this.layersKey);
    await this.score?.dispose();
    this.score = null;
    this.layers = null;
    this.signal("pod-pgs-changed");
    await this.announce();
  }
 
  async pgCopy(pn) {
    // copy page @pn (or an array of pns) of _score_ to the end of the buffer
    try {
      let pgPdf = await _score_.toPdf("stamp", false, [pn].flat());
      let pbScore = await this.getScore();
      this.score = await pbScore.bindScore(pgPdf, pbScore.pgs.length + 1);
      await pbScore.dispose();
      await this.put(this.dbKey, await this.score.toPdf());
      // Remember the source score's layer names and levels. The marks themselves
      // travel tagged with their layer ids, but the table naming those ids is not
      // carried by the buffer's pdf (see getLayers). First writer wins: a score
      // that shares an id shares the name already recorded for it.
      let book = await this.getLayers();
      let seen = new Set(book.map((l) => l.id));
      for (let layer of _score_.layers) if (!seen.has(layer.id)) book.push({ ...layer });
      await this.putLayers(book);
      this.signal("pod-pgs-changed");
      this.announce();
      _menu_.enableCells("page/import", true);
    } catch (err) {
      if (err.cause === 'fileSrc' || err.message?.includes('catalog') || err.message?.includes('Invalid object')) {
        dialog("Unable to copy page:<br>" + escapeHtml(err.message).replace(/\n/g, "<br>"));
      } else throw err; 
    }
  }

  async pgPop() {
    this.score = await this.getScore();
    let len = this.score.pgs.length;
    if(len == 0) return;
    if(len == 1) return this.pgClear(); // Clear it instead: saved, an empty score would come back as a blank page.
    this.score.pgCut(len, false);
    await this.put(this.dbKey, await this.score.toPdf());
    this.signal("pod-pgs-changed");
    this.announce();
  }

  async contents() {
    // The buffer's pages, to be put into the active score: { pdfData, pgKnt, layers }.
    // Every way of taking pages out of the buffer (page Paste, and Page > Import in
    // layout.js) must come through here and hand layers to Score.bindScore: pdfData's
    // own attachment was just rebuilt from the active score's stash, i.e. the
    // DESTINATION's layer table, so it cannot name the layers the buffer's annotations
    // belong to (see getLayers).
    let pbScore = await this.getScore();
    return { pdfData: await pbScore.toPdf(), pgKnt: pbScore.pgs.length, layers: await this.getLayers() };
  }

  async pgPaste(pn) {
    let { pdfData, layers } = await this.contents();
    let mergedScore = await _score_.bindScore(pdfData, pn, 1, Infinity, true, layers);
    await mergedScore.activate();
  }

  // indexed database operations:

  async clear(id = 'pages') {
    return new Promise((resolve, reject) => {
      let tx = this.db.transaction([this.storeName], 'readwrite');
      let store = tx.objectStore(this.storeName);
      let request = store.delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async delete() { 
    await indexedDB.deleteDatabase(this.dbName);
  }

  async get(id) {
    return new Promise((resolve, reject) => {
      let tx = this.db.transaction([this.storeName], 'readonly');
      let store = tx.objectStore(this.storeName);
      let request = store.get(id);
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error);
    });
  }

  async put(id, data) {
    return new Promise((resolve, reject) => {
      let tx = this.db.transaction([this.storeName], 'readwrite');
      let store = tx.objectStore(this.storeName);
      let request = store.put({ id:id, data:data});
      request.onsuccess = () => resolve();
      request.onerror = () => {
        if (request.error.name === 'QuotaExceededError') 
          dialog("Paste buffer full. Clear some pages first.");
        reject(request.error);
      };
    });
  }

}


